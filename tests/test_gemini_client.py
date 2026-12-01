"""Tests verifying working Nexus gateway routing, capability gating, and Gemini v1beta compatibility."""
from __future__ import annotations

import base64
import io
import json
import struct
import wave
from pathlib import Path

import httpx
import pytest

from backend.config import get_settings
from backend.database import session_scope
from backend.models import Report
from backend.nexus_client import _CAPABILITY_AVAILABILITY, NexusClient
from backend.services.dispatch import approve_assignment
from backend.services.duplicates import detect_duplicates
from backend.services.matcher import run_resource_matching
from backend.services.normalizer import process_report
from backend.services.summaries import build_situation_summary


def _make_wav_bytes() -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(struct.pack("<" + "h" * 800, *([0] * 800)))
    return buf.getvalue()


@pytest.fixture(autouse=True)
def _clear_cap_cache():
    _CAPABILITY_AVAILABILITY.clear()
    yield
    _CAPABILITY_AVAILABILITY.clear()


def test_default_nexus_model_ids_and_paths(monkeypatch: pytest.MonkeyPatch):
    for key in (
        "NEXUS_BASE_URL",
        "NEXUS_API_KEY",
        "GEMINI_API_KEY",
        "NEXUS_MODEL_VISION",
        "NEXUS_MODEL_STT",
        "NEXUS_MODEL_NORMALIZE",
        "NEXUS_MODEL_EMBEDDINGS",
        "NEXUS_MODEL_DUPLICATE",
        "NEXUS_MODEL_DISPATCH",
        "NEXUS_MODEL_SUMMARY",
        "NEXUS_MODEL_TTS",
        "RESCUEGRID_DB_PATH",
        "RESCUEGRID_DATA_DIR",
        "RESCUEGRID_MEDIA_DIR",
        "RESCUEGRID_PROBES_TIMEOUT_SECONDS",
    ):
        monkeypatch.delenv(key, raising=False)

    s = get_settings()
    assert s.nexus_base_url == "https://nexusapi.navigatelabs.ai"
    assert s.model_map == {
        "vision": "gemma-4-e2b",
        "stt": "whisper-1",
        "normalize": "claude-haiku-5-5",
        "embeddings": "text-embedding-3-small",
        "duplicate": "gemma-4-e2b",
        "dispatch": "claude-haiku-5-5",
        "summary": "claude-haiku-5-5",
        "tts": "polly-standard",
    }
    assert s.db_path.name == "rescuegrid.db"
    assert s.data_dir.name == "data"
    assert s.media_dir.parts[-2:] == ("data", "media")
    assert s.probe_timeout_seconds == 10.0


def test_nexus_working_models_and_broken_model_gating(client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("NEXUS_BASE_URL", "https://nexusapi.navigatelabs.ai")
    monkeypatch.setenv("NEXUS_API_KEY", "test-nexus-key")
    monkeypatch.setenv("NEXUS_MODEL_VISION", "gemma-4-e2b")
    monkeypatch.setenv("NEXUS_MODEL_STT", "whisper-1")
    monkeypatch.setenv("NEXUS_MODEL_NORMALIZE", "gpt-6-luna")
    monkeypatch.setenv("NEXUS_MODEL_EMBEDDINGS", "text-embedding-3-small")
    # Simulate one unsupported/credit-blocked model alongside working ones
    monkeypatch.setenv("NEXUS_MODEL_DUPLICATE", "gemini-3.1-flash-lite")
    monkeypatch.setenv("NEXUS_MODEL_DISPATCH", "claude-haiku-5-5")
    monkeypatch.setenv("NEXUS_MODEL_SUMMARY", "nova-micro")
    monkeypatch.setenv("NEXUS_MODEL_TTS", "polly-standard")

    called_models: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("authorization") == "Bearer test-nexus-key"
        path = request.url.path
        if request.method == "GET" and path.endswith("/models"):
            return httpx.Response(
                200,
                json={
                    "data": [
                        {"id": "gemma-4-e2b"},
                        {"id": "whisper-1"},
                        {"id": "gpt-6-luna"},
                        {"id": "text-embedding-3-small"},
                        {"id": "gemini-3.1-flash-lite"},
                        {"id": "claude-haiku-5-5"},
                        {"id": "nova-micro"},
                        {"id": "polly-standard"},
                    ]
                },
            )
        if path.endswith("/chat/completions"):
            body = json.loads(request.content.decode("utf-8"))
            model = body["model"]
            called_models.append(model)
            if model == "gemini-3.1-flash-lite":
                return httpx.Response(402, json={"error": {"message": "Prepayment credits insufficient"}})
            return httpx.Response(200, json={"choices": [{"message": {"content": "OK"}}]})
        if path.endswith("/embeddings"):
            body = json.loads(request.content.decode("utf-8"))
            called_models.append(body["model"])
            return httpx.Response(200, json={"data": [{"index": 0, "embedding": [0.1, 0.2]}]})
        if path.endswith("/audio/transcriptions"):
            called_models.append("whisper-1")
            return httpx.Response(200, json={"text": "Ward 5 school needs water"})
        if path.endswith("/audio/speech"):
            body = json.loads(request.content.decode("utf-8"))
            called_models.append(body["model"])
            return httpx.Response(200, content=b"ID3testmp3audio")
        return httpx.Response(404)

    transport = httpx.MockTransport(handler)
    real_client_cls = httpx.Client

    def mock_client(*args, **kwargs):
        kwargs["transport"] = transport
        return real_client_cls(*args, **kwargs)

    monkeypatch.setattr(httpx, "Client", mock_client)

    nx = NexusClient()
    health = nx.probe_models()
    by_cap = {m["capability"]: m for m in health["models"]}

    assert by_cap["vision"]["available"] is True
    assert by_cap["stt"]["available"] is True
    assert by_cap["normalize"]["available"] is True
    assert by_cap["embeddings"]["available"] is True
    assert by_cap["dispatch"]["available"] is True
    assert by_cap["summary"]["available"] is True
    assert by_cap["tts"]["available"] is True
    assert by_cap["duplicate"]["available"] is False
    assert "402" in (by_cap["duplicate"]["reason"] or "")

    # Blocked model must NOT be called at runtime after probe marked it unavailable
    calls_before = len(called_models)
    assert nx.judge_duplicate("A", "B") is None
    assert len(called_models) == calls_before


def test_all_8_gemini_capabilities_probe_and_pipeline(client, tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-gemini-key")
    monkeypatch.setenv("NEXUS_BASE_URL", "https://generativelanguage.googleapis.com/v1beta")
    monkeypatch.setenv("NEXUS_MODEL_VISION", "gemini-4-hydrogen")
    monkeypatch.setenv("NEXUS_MODEL_STT", "gemini-3.5-transcribe")
    monkeypatch.setenv("NEXUS_MODEL_NORMALIZE", "gemini-4-hydrogen")
    monkeypatch.setenv("NEXUS_MODEL_EMBEDDINGS", "gemini-embedding-2")
    monkeypatch.setenv("NEXUS_MODEL_DUPLICATE", "gemini-3.1-flash-lite")
    monkeypatch.setenv("NEXUS_MODEL_DISPATCH", "gemini-4-hydrogen")
    monkeypatch.setenv("NEXUS_MODEL_SUMMARY", "gemini-4-hydrogen")
    monkeypatch.setenv("NEXUS_MODEL_TTS", "gemini-3.8-flash-lite-tts")

    wav_bytes = _make_wav_bytes()

    def handler(request: httpx.Request) -> httpx.Response:
        assert request.headers.get("x-goog-api-key") == "test-gemini-key"
        body = json.loads(request.content.decode("utf-8"))
        path = request.url.path

        gen_cfg = body.get("generationConfig", {})
        if "gemini-4-" in path:
            for forbidden in ("temperature", "topP", "topK", "candidateCount"):
                assert forbidden not in gen_cfg

        if path.endswith("gemini-embedding-2:embedContent"):
            return httpx.Response(200, json={"embedding": {"values": [0.1, 0.2, 0.3]}})

        if path.endswith("gemini-embedding-2:batchEmbedContents"):
            n = len(body["requests"])
            return httpx.Response(
                200,
                json={"embeddings": [{"values": [0.9, 0.1, 0.0]} for _ in range(n)]},
            )

        if path.endswith("gemini-3.8-flash-lite-tts:generateContent"):
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {
                                        "inlineData": {
                                            "mimeType": "audio/wav",
                                            "data": base64.b64encode(wav_bytes).decode("ascii"),
                                        }
                                    }
                                ]
                            }
                        }
                    ]
                },
            )

        if path.endswith("gemini-3.5-transcribe:generateContent"):
            return httpx.Response(
                200,
                json={
                    "candidates": [
                        {
                            "content": {
                                "parts": [
                                    {"text": "Ward 12 Lotus Bakery, 4 people trapped on rooftop, water rising."}
                                ]
                            }
                        }
                    ]
                },
            )

        if path.endswith("gemini-3.1-flash-lite:generateContent"):
            if gen_cfg.get("responseMimeType") == "application/json":
                txt = json.dumps({"same_incident": True, "confidence": 0.92, "reasoning": "Same Ward 12 rooftop."})
            else:
                txt = "OK"
            return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": txt}]}}]})

        if path.endswith("gemini-4-hydrogen:generateContent"):
            parts = (body.get("contents") or [{}])[0].get("parts") or []
            has_img = any(isinstance(p, dict) and "inlineData" in p for p in parts)
            if has_img and gen_cfg.get("responseMimeType") == "application/json":
                txt = json.dumps(
                    {
                        "visible_water_depth": "waist",
                        "blocked_road": "yes",
                        "people_visible": "yes",
                        "rooftop_stranded": "no",
                        "structural_damage": "no",
                        "visible_hazards": ["blocked_road"],
                        "scene_description": "Waist-deep floodwater blocking street.",
                    }
                )
            elif gen_cfg.get("responseMimeType") == "application/json":
                txt = json.dumps(
                    {
                        "summary": "4 people trapped on rooftop at Ward 12 Lotus Bakery.",
                        "location_text": "Ward 12 Lotus Bakery",
                        "ward": "Ward 12",
                        "landmark": "Lotus Bakery",
                        "affected_count": 4,
                        "vulnerable_groups": [],
                        "needs": ["rescue"],
                        "hazard_indicators": ["rooftop", "trapped", "rising_water"],
                        "life_threat": True,
                        "no_water_hours": None,
                        "time_reference": None,
                        "evidence": [{"field": "needs", "quote": "trapped on rooftop"}],
                    }
                )
            else:
                txt = "Verified Gemini response for coordination."
            return httpx.Response(200, json={"candidates": [{"content": {"parts": [{"text": txt}]}}]})

        return httpx.Response(404, json={"error": {"message": f"Unexpected path {path}"}})

    transport = httpx.MockTransport(handler)
    real_client_cls = httpx.Client

    def mock_client(*args, **kwargs):
        kwargs["transport"] = transport
        return real_client_cls(*args, **kwargs)

    monkeypatch.setattr(httpx, "Client", mock_client)

    nx = NexusClient()
    health = nx.probe_models()
    assert health["configured"] is True
    assert health["all_available"] is True
    assert all(m["available"] for m in health["models"])

    img_file = tmp_path / "flood.png"
    img_file.write_bytes(base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="))
    wav_file = tmp_path / "call.wav"
    wav_file.write_bytes(wav_bytes)

    with session_scope() as db:
        rep_img = Report(id="rep_g_img", channel="image", raw_text="Ward 8 Main Market Road", media_path=str(img_file), status="NEW")
        rep_voice = Report(id="rep_g_voice", channel="voice", raw_text="", media_path=str(wav_file), status="NEW")
        rep_dup = Report(id="rep_g_dup", channel="text", raw_text="Ward 12 Lotus Bakery 4 trapped on roof", status="NEW")
        db.add_all([rep_img, rep_voice, rep_dup])
        db.flush()

        inc_img = process_report(db, rep_img, nexus_client=nx)
        inc_voice = process_report(db, rep_voice, nexus_client=nx)
        process_report(db, rep_dup, nexus_client=nx)

        assert rep_img.vision_observations["visible_water_depth"] == "waist"
        assert rep_voice.transcript == "Ward 12 Lotus Bakery, 4 people trapped on rooftop, water rising."
        assert inc_voice.ward == "Ward 12"
        assert inc_voice.life_threat is True
        assert inc_img.location_confidence in ("EXACT", "APPROXIMATE")

        cands = detect_duplicates(db, nexus_client=nx)
        assert len(cands) >= 1
        assert any(c.llm_reasoning for c in cands)

        match_res = run_resource_matching(db, nexus_client=nx)
        assert len(match_res["created_assignments"]) >= 1
        asg_id = match_res["created_assignments"][0]
        asg = approve_assignment(db, asg_id, "Chief", nexus_client=nx)
        assert asg.briefing_audio_path and asg.briefing_audio_path.endswith(".wav")

        summary = build_situation_summary(db, with_audio=True, nexus_client=nx)
        assert summary["ai_generated"] is True
        assert summary["audio_available"] is True
        assert summary["audio_url"] and summary["audio_url"].endswith(".wav")
        db.commit()
