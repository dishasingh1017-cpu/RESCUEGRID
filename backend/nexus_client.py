"""Isolated AI inference client module (`backend/nexus_client.py`).

All AI inference (vision, speech-to-text, text normalization, embeddings,
duplicate judgement, dispatch explanations, situation summaries, and TTS)
routes EXCLUSIVELY through this module via plain `httpx` REST calls.

Supports:
1. Google Gemini API (`v1beta` REST endpoints when `NEXUS_BASE_URL` points to
   `generativelanguage.googleapis.com` — the default — using `NEXUS_API_KEY` or
   `GEMINI_API_KEY` via the `x-goog-api-key` header).
2. Any custom OpenAI-compatible Nexus gateway when `NEXUS_BASE_URL` is pointed
   to another endpoint.

If no API key is configured or an endpoint/model is unavailable, methods return
`None` (never faking AI outputs) so callers fall back gracefully and surface
clear capability warnings.
"""
from __future__ import annotations

import base64
import io
import json
import mimetypes
import struct
import time
import wave
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Set, Tuple

import httpx

from backend.config import get_settings

# Tracks probed/observed availability per (base_url, capability, model) so
# known-broken or unsupported models are never called repeatedly at runtime.
_CAPABILITY_AVAILABILITY: Dict[Tuple[str, str, str], bool] = {}


@dataclass
class ModelProbeResult:
    capability: str
    model: str
    available: bool
    status: str  # available | unavailable | unconfigured
    latency_ms: Optional[int] = None
    reason: Optional[str] = None

    def to_dict(self) -> Dict[str, Any]:
        return {
            "capability": self.capability,
            "model": self.model,
            "available": self.available,
            "status": self.status,
            "latency_ms": self.latency_ms,
            "reason": self.reason,
        }


# Minimal 1x1 transparent PNG for vision probe
_PROBE_PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII="
)


def _build_silent_wav() -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(16000)
        wf.writeframes(struct.pack("<" + "h" * 1600, *([0] * 1600)))
    return buf.getvalue()


_PROBE_WAV_BYTES = _build_silent_wav()

_VISION_RESPONSE_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "visible_water_depth": {
            "type": "STRING",
            "enum": ["ankle", "knee", "waist", "above_head", "none", "unknown"],
        },
        "blocked_road": {"type": "STRING", "enum": ["yes", "no", "unknown"]},
        "people_visible": {"type": "STRING", "enum": ["yes", "no", "unknown"]},
        "rooftop_stranded": {"type": "STRING", "enum": ["yes", "no", "unknown"]},
        "structural_damage": {"type": "STRING", "enum": ["yes", "no", "unknown"]},
        "visible_hazards": {"type": "ARRAY", "items": {"type": "STRING"}},
        "scene_description": {"type": "STRING"},
    },
    "required": [
        "visible_water_depth",
        "blocked_road",
        "people_visible",
        "rooftop_stranded",
        "structural_damage",
        "visible_hazards",
        "scene_description",
    ],
}

_NORMALIZE_RESPONSE_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "summary": {"type": "STRING"},
        "location_text": {"type": "STRING", "nullable": True},
        "ward": {"type": "STRING", "nullable": True},
        "landmark": {"type": "STRING", "nullable": True},
        "affected_count": {"type": "INTEGER", "nullable": True},
        "vulnerable_groups": {"type": "ARRAY", "items": {"type": "STRING"}},
        "needs": {"type": "ARRAY", "items": {"type": "STRING"}},
        "hazard_indicators": {"type": "ARRAY", "items": {"type": "STRING"}},
        "life_threat": {"type": "BOOLEAN"},
        "no_water_hours": {"type": "NUMBER", "nullable": True},
        "time_reference": {"type": "STRING", "nullable": True},
        "evidence": {
            "type": "ARRAY",
            "items": {
                "type": "OBJECT",
                "properties": {
                    "field": {"type": "STRING"},
                    "quote": {"type": "STRING"},
                },
                "required": ["field", "quote"],
            },
        },
    },
    "required": [
        "summary",
        "vulnerable_groups",
        "needs",
        "hazard_indicators",
        "life_threat",
        "evidence",
    ],
}

_DUPLICATE_RESPONSE_SCHEMA: Dict[str, Any] = {
    "type": "OBJECT",
    "properties": {
        "same_incident": {"type": "BOOLEAN"},
        "confidence": {"type": "NUMBER"},
        "reasoning": {"type": "STRING"},
    },
    "required": ["same_incident", "confidence", "reasoning"],
}


def _parse_json_response(raw: Optional[str]) -> Optional[Dict[str, Any]]:
    if not raw:
        return None
    txt = raw.strip()
    if txt.startswith("```"):
        lines = txt.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        txt = "\n".join(lines).strip()
    try:
        parsed = json.loads(txt)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


def _audio_mime(path: Path) -> str:
    ext = path.suffix.lower()
    mapping = {
        ".wav": "audio/wav",
        ".mp3": "audio/mp3",
        ".mpeg": "audio/mpeg",
        ".webm": "audio/webm",
        ".ogg": "audio/ogg",
        ".m4a": "audio/mp4",
        ".flac": "audio/flac",
        ".aac": "audio/aac",
    }
    if ext in mapping:
        return mapping[ext]
    mime, _ = mimetypes.guess_type(str(path))
    if mime == "audio/x-wav":
        return "audio/wav"
    return mime or "audio/wav"


def _image_mime(path: Path) -> str:
    mime, _ = mimetypes.guess_type(str(path))
    return mime or "image/png"


class NexusClient:
    """Plain-httpx client supporting OpenAI-compatible Nexus gateways and Google Gemini v1beta REST."""

    def __init__(self) -> None:
        self.settings = get_settings()

    @property
    def is_configured(self) -> bool:
        return bool(self.settings.nexus_base_url and self.settings.nexus_api_key)

    @property
    def is_gemini_mode(self) -> bool:
        base = self.settings.nexus_base_url.lower()
        return "generativelanguage.googleapis.com" in base and "/openai" not in base

    def _cap_key(self, capability: str, model: str) -> Tuple[str, str, str]:
        return (self.settings.nexus_base_url, capability, model)

    def _is_capability_blocked(self, capability: str, model: str) -> bool:
        return _CAPABILITY_AVAILABILITY.get(self._cap_key(capability, model)) is False

    def _mark_capability(self, capability: str, model: str, available: bool) -> None:
        _CAPABILITY_AVAILABILITY[self._cap_key(capability, model)] = available

    def _headers(self) -> Dict[str, str]:
        if self.is_gemini_mode:
            return {
                "x-goog-api-key": self.settings.nexus_api_key,
                "User-Agent": "aistudio-build",
            }
        return {
            "Authorization": f"Bearer {self.settings.nexus_api_key}",
            "User-Agent": "aistudio-build",
        }

    @staticmethod
    def _extract_gemini_text(data: Dict[str, Any]) -> Optional[str]:
        candidates = data.get("candidates") or []
        if not candidates:
            return None
        parts = (candidates[0].get("content") or {}).get("parts") or []
        texts = [
            p["text"]
            for p in parts
            if isinstance(p, dict) and isinstance(p.get("text"), str) and not p.get("thought")
        ]
        joined = "".join(texts).strip()
        return joined or None

    def _gemini_generate_content(
        self,
        *,
        model: str,
        contents: List[Dict[str, Any]],
        system_instruction: Optional[str] = None,
        response_mime_type: Optional[str] = None,
        response_schema: Optional[Dict[str, Any]] = None,
        thinking_level: Optional[str] = None,
        timeout: Optional[float] = None,
    ) -> Optional[str]:
        if not self.is_configured:
            return None
        url = f"{self.settings.nexus_base_url}/models/{model}:generateContent"
        payload: Dict[str, Any] = {"contents": contents}
        if system_instruction:
            payload["systemInstruction"] = {"parts": [{"text": system_instruction}]}

        gen_cfg: Dict[str, Any] = {}
        if response_mime_type:
            gen_cfg["responseMimeType"] = response_mime_type
        if response_schema:
            gen_cfg["responseSchema"] = response_schema
        if thinking_level and (model.startswith("gemini-4-") or model.startswith("gemini-3.1-")):
            gen_cfg["thinkingConfig"] = {"thinkingLevel": thinking_level}
        if gen_cfg:
            payload["generationConfig"] = gen_cfg

        headers = {**self._headers(), "Content-Type": "application/json"}
        for attempt in range(2):
            try:
                with httpx.Client(timeout=timeout or self.settings.request_timeout_seconds) as client:
                    resp = client.post(url, headers=headers, json=payload)
                    if resp.status_code in (429, 503) and attempt == 0:
                        time.sleep(0.5)
                        continue
                    resp.raise_for_status()
                    return self._extract_gemini_text(resp.json())
            except httpx.TimeoutException:
                if attempt == 0:
                    time.sleep(0.4)
                    continue
                return None
            except Exception:
                return None
        return None

    def _chat_completion(
        self,
        *,
        capability: str,
        model: str,
        messages: List[Dict[str, Any]],
        response_format_json: bool = False,
        max_tokens: int = 1200,
        timeout: Optional[float] = None,
    ) -> Optional[str]:
        if not self.is_configured or self._is_capability_blocked(capability, model):
            return None
        url = f"{self.settings.nexus_base_url}/chat/completions"
        payload: Dict[str, Any] = {
            "model": model,
            "messages": messages,
            "temperature": 0.0,
            "max_tokens": max_tokens,
        }
        if response_format_json:
            payload["response_format"] = {"type": "json_object"}

        for attempt in range(2):
            try:
                with httpx.Client(timeout=timeout or self.settings.request_timeout_seconds) as client:
                    resp = client.post(
                        url,
                        headers={**self._headers(), "Content-Type": "application/json"},
                        json=payload,
                    )
                    if resp.status_code in (402, 403, 404):
                        self._mark_capability(capability, model, False)
                        return None
                    if resp.status_code in (429, 503) and attempt == 0:
                        time.sleep(0.8)
                        continue
                    resp.raise_for_status()
                    data = resp.json()
                    content = data["choices"][0]["message"].get("content")
                    return content if isinstance(content, str) and content.strip() else None
            except httpx.TimeoutException:
                if attempt == 0:
                    time.sleep(0.4)
                    continue
                return None
            except Exception:
                return None
        return None

    def _fetch_gateway_model_ids(self, timeout: float) -> Optional[Set[str]]:
        if self.is_gemini_mode:
            return None
        try:
            with httpx.Client(timeout=timeout) as client:
                r = client.get(f"{self.settings.nexus_base_url}/models", headers=self._headers())
                if r.status_code == 200:
                    data = r.json().get("data") or []
                    ids = {str(item.get("id")) for item in data if isinstance(item, dict) and item.get("id")}
                    return ids or None
        except Exception:
            pass
        return None

    def probe_models(self) -> Dict[str, Any]:
        """Probe every configured model capability at startup/on-demand."""
        model_map = self.settings.model_map
        if not self.is_configured:
            results = [
                ModelProbeResult(
                    capability=cap,
                    model=model,
                    available=False,
                    status="unconfigured",
                    reason="NEXUS_API_KEY (or GEMINI_API_KEY) is not set; deterministic/manual fallbacks active.",
                ).to_dict()
                for cap, model in model_map.items()
            ]
            return {
                "configured": False,
                "all_available": False,
                "models": results,
            }

        t_out = self.settings.probe_timeout_seconds
        listed_models = self._fetch_gateway_model_ids(t_out)

        def _probe_one(cap: str, model: str) -> Dict[str, Any]:
            started = time.perf_counter()
            if listed_models is not None and model not in listed_models:
                self._mark_capability(cap, model, False)
                return ModelProbeResult(
                    capability=cap,
                    model=model,
                    available=False,
                    status="unavailable",
                    latency_ms=int((time.perf_counter() - started) * 1000),
                    reason=f"Model '{model}' is not offered by Nexus /models; fallback active.",
                ).to_dict()

            ok = False
            permanent_failure = False
            reason: Optional[str] = None
            for attempt in range(2):
                try:
                    with httpx.Client(timeout=t_out) as client:
                        if self.is_gemini_mode:
                            ok = self._probe_gemini_capability(client, cap, model)
                        else:
                            ok = self._probe_openai_capability(client, cap, model)
                    reason = None if ok else f"Empty response from model '{model}'"
                    break
                except httpx.HTTPStatusError as exc:
                    code = exc.response.status_code
                    if code in (429, 503) and attempt == 0:
                        time.sleep(1.0)
                        continue
                    ok = False
                    if code in (402, 403, 404):
                        permanent_failure = True
                    if code == 402:
                        reason = f"402 Payment Required / insufficient credits on Nexus for '{model}'"
                    elif code == 429:
                        reason = f"429 Rate limit exceeded on Nexus for '{model}'"
                    else:
                        reason = str(exc)[:180]
                    break
                except httpx.TimeoutException as exc:
                    if attempt == 0:
                        time.sleep(0.3)
                        continue
                    ok = False
                    reason = str(exc)[:180]
                    break
                except Exception as exc:
                    ok = False
                    reason = str(exc)[:180]
                    break

            if ok:
                self._mark_capability(cap, model, True)
            elif permanent_failure:
                self._mark_capability(cap, model, False)
            elapsed = int((time.perf_counter() - started) * 1000)
            return ModelProbeResult(
                capability=cap,
                model=model,
                available=ok,
                status="available" if ok else "unavailable",
                latency_ms=elapsed,
                reason=reason,
            ).to_dict()

        chat_caps = {"vision", "normalize", "duplicate", "dispatch", "summary"}
        primary_probe_items: List[Tuple[str, str]] = []
        seen_chat_models: Dict[str, str] = {}
        reused_from: Dict[str, str] = {}

        for cap, model in model_map.items():
            if cap in chat_caps and model in seen_chat_models:
                # If vision is also using the same model, prefer probing vision (image+text) first
                if cap == "vision":
                    prev_cap = seen_chat_models[model]
                    reused_from[prev_cap] = model
                    primary_probe_items = [(c, m) for c, m in primary_probe_items if c != prev_cap]
                    seen_chat_models[model] = cap
                    primary_probe_items.append((cap, model))
                else:
                    reused_from[cap] = model
            else:
                if cap in chat_caps:
                    seen_chat_models[model] = cap
                primary_probe_items.append((cap, model))

        with ThreadPoolExecutor(max_workers=max(1, len(primary_probe_items))) as pool:
            probed_list = list(pool.map(lambda item: _probe_one(item[0], item[1]), primary_probe_items))

        by_cap = {item["capability"]: item for item in probed_list}
        results: List[Dict[str, Any]] = []
        for cap, model in model_map.items():
            if cap in by_cap:
                results.append(by_cap[cap])
            else:
                src_cap = seen_chat_models[model]
                src = by_cap[src_cap]
                self._mark_capability(cap, model, src["available"])
                results.append(
                    ModelProbeResult(
                        capability=cap,
                        model=model,
                        available=src["available"],
                        status=src["status"],
                        latency_ms=src["latency_ms"],
                        reason=src["reason"],
                    ).to_dict()
                )

        return {
            "configured": True,
            "all_available": all(r["available"] for r in results),
            "models": results,
        }

    def _probe_gemini_capability(self, client: httpx.Client, cap: str, model: str) -> bool:
        headers = {**self._headers(), "Content-Type": "application/json"}
        if cap in ("normalize", "duplicate", "dispatch", "summary"):
            body: Dict[str, Any] = {
                "contents": [{"role": "user", "parts": [{"text": "Reply OK"}]}],
            }
            if model.startswith("gemini-4-") or model.startswith("gemini-3.1-"):
                body["generationConfig"] = {"thinkingConfig": {"thinkingLevel": "LOW"}}
            r = client.post(f"{self.settings.nexus_base_url}/models/{model}:generateContent", headers=headers, json=body)
            r.raise_for_status()
            return True
        if cap == "vision":
            b64 = base64.b64encode(_PROBE_PNG_BYTES).decode("ascii")
            body = {
                "contents": [
                    {
                        "role": "user",
                        "parts": [
                            {"inlineData": {"mimeType": "image/png", "data": b64}},
                            {"text": "Reply OK"},
                        ],
                    }
                ],
                "generationConfig": {"thinkingConfig": {"thinkingLevel": "LOW"}},
            }
            r = client.post(f"{self.settings.nexus_base_url}/models/{model}:generateContent", headers=headers, json=body)
            r.raise_for_status()
            return True
        if cap == "embeddings":
            r = client.post(
                f"{self.settings.nexus_base_url}/models/{model}:embedContent",
                headers=headers,
                json={"content": {"parts": [{"text": "probe"}]}},
            )
            r.raise_for_status()
            return True
        if cap == "stt":
            b64 = base64.b64encode(_PROBE_WAV_BYTES).decode("ascii")
            body = {
                "contents": [
                    {
                        "role": "user",
                        "parts": [
                            {"inlineData": {"mimeType": "audio/wav", "data": b64}},
                            {"text": "Transcribe this audio."},
                        ],
                    }
                ]
            }
            r = client.post(f"{self.settings.nexus_base_url}/models/{model}:generateContent", headers=headers, json=body)
            r.raise_for_status()
            return True
        if cap == "tts":
            body = {
                "contents": [{"role": "user", "parts": [{"text": "Ready."}]}],
                "generationConfig": {
                    "responseModalities": ["AUDIO"],
                    "speechConfig": {
                        "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": "Kore"}}
                    },
                },
            }
            r = client.post(f"{self.settings.nexus_base_url}/models/{model}:generateContent", headers=headers, json=body)
            r.raise_for_status()
            return True
        return False

    def _probe_openai_capability(self, client: httpx.Client, cap: str, model: str) -> bool:
        base = self.settings.nexus_base_url
        headers = self._headers()
        if cap in ("normalize", "duplicate", "dispatch", "summary"):
            r = client.post(
                f"{base}/chat/completions",
                headers={**headers, "Content-Type": "application/json"},
                json={"model": model, "messages": [{"role": "user", "content": "Reply with OK"}], "max_tokens": 1000},
            )
            r.raise_for_status()
            content = ((r.json().get("choices") or [{}])[0].get("message") or {}).get("content")
            return bool(isinstance(content, str) and content.strip())
        if cap == "vision":
            b64 = base64.b64encode(_PROBE_PNG_BYTES).decode("ascii")
            r = client.post(
                f"{base}/chat/completions",
                headers={**headers, "Content-Type": "application/json"},
                json={
                    "model": model,
                    "messages": [
                        {
                            "role": "user",
                            "content": [
                                {"type": "text", "text": "Reply OK"},
                                {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{b64}"}},
                            ],
                        }
                    ],
                    "max_tokens": 600,
                },
            )
            r.raise_for_status()
            content = ((r.json().get("choices") or [{}])[0].get("message") or {}).get("content")
            return bool(isinstance(content, str) and content.strip())
        if cap == "embeddings":
            r = client.post(
                f"{base}/embeddings",
                headers={**headers, "Content-Type": "application/json"},
                json={"model": model, "input": "probe"},
            )
            r.raise_for_status()
            return True
        if cap == "stt":
            r = client.post(
                f"{base}/audio/transcriptions",
                headers=headers,
                data={"model": model},
                files={"file": ("probe.wav", _PROBE_WAV_BYTES, "audio/wav")},
            )
            r.raise_for_status()
            return True
        if cap == "tts":
            r = client.post(
                f"{base}/audio/speech",
                headers={**headers, "Content-Type": "application/json"},
                json={"model": model, "input": "Ready.", "voice": "alloy"},
            )
            r.raise_for_status()
            return True
        return False

    def analyze_image(self, image_path: Path, caption: str = "") -> Optional[Dict[str, Any]]:
        """Run strict JSON flood observation on an uploaded photo via NEXUS_MODEL_VISION."""
        model = self.settings.model_vision
        if not self.is_configured or self._is_capability_blocked("vision", model) or not image_path.exists():
            return None

        mime = _image_mime(image_path)
        b64 = base64.b64encode(image_path.read_bytes()).decode("ascii")
        prompt = (
            "Analyze this disaster field photo ONLY for what is visibly present. "
            "Never guess location or numbers not shown. Respond strictly in JSON with keys: "
            "visible_water_depth (ankle|knee|waist|above_head|none|unknown), "
            "blocked_road (yes|no|unknown), people_visible (yes|no|unknown), "
            "rooftop_stranded (yes|no|unknown), structural_damage (yes|no|unknown), "
            "visible_hazards (list of strings), scene_description (short factual sentence or 'unknown')."
        )
        if caption:
            prompt += f"\nReporter caption (context only): {caption}"

        if self.is_gemini_mode:
            raw = self._gemini_generate_content(
                model=model,
                contents=[
                    {
                        "role": "user",
                        "parts": [
                            {"inlineData": {"mimeType": mime, "data": b64}},
                            {"text": prompt},
                        ],
                    }
                ],
                response_mime_type="application/json",
                response_schema=_VISION_RESPONSE_SCHEMA,
                thinking_level="LOW",
            )
        else:
            raw = self._chat_completion(
                capability="vision",
                model=model,
                messages=[
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": prompt},
                            {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}},
                        ],
                    }
                ],
                response_format_json=True,
                max_tokens=600,
            )
        return _parse_json_response(raw)

    def transcribe_audio(self, audio_path: Path) -> Optional[str]:
        """Transcribe audio via NEXUS_MODEL_STT (`whisper-1` on Nexus or Gemini STT)."""
        model = self.settings.model_stt
        if not self.is_configured or self._is_capability_blocked("stt", model) or not audio_path.exists():
            return None
        mime = _audio_mime(audio_path)

        if self.is_gemini_mode:
            b64 = base64.b64encode(audio_path.read_bytes()).decode("ascii")
            text = self._gemini_generate_content(
                model=model,
                contents=[
                    {
                        "role": "user",
                        "parts": [
                            {"inlineData": {"mimeType": mime, "data": b64}},
                            {
                                "text": (
                                    "Transcribe the spoken emergency report in this audio recording verbatim. "
                                    "Preserve ward numbers, landmark names, person counts, and needs accurately. "
                                    "Output only the spoken transcript."
                                )
                            },
                        ],
                    }
                ],
            )
            return text.strip() if text and text.strip() else None

        url = f"{self.settings.nexus_base_url}/audio/transcriptions"
        try:
            with httpx.Client(timeout=self.settings.request_timeout_seconds) as client:
                resp = client.post(
                    url,
                    headers=self._headers(),
                    data={"model": model},
                    files={"file": (audio_path.name, audio_path.read_bytes(), mime)},
                )
                if resp.status_code in (402, 403, 404):
                    self._mark_capability("stt", model, False)
                    return None
                resp.raise_for_status()
                data = resp.json()
                text = data.get("text")
                return text.strip() if isinstance(text, str) and text.strip() else None
        except Exception:
            return None

    def normalize_report_text(self, text: str, retry_hint: Optional[str] = None) -> Optional[Dict[str, Any]]:
        """Extract structured incident JSON from text/transcript via NEXUS_MODEL_NORMALIZE."""
        model = self.settings.model_normalize
        if not self.is_configured or self._is_capability_blocked("normalize", model):
            return None
        system_msg = (
            "You extract structured disaster relief facts from incoming emergency reports. "
            "CRITICAL RULES:\n"
            "1. NEVER invent a location, ward, landmark, or affected person count. If unstated, output null.\n"
            "2. Allowed vulnerable_groups: children, elderly, disabled, pregnant, injured.\n"
            "3. Allowed needs: rescue, drinking_water, medical, food, shelter, evacuation.\n"
            "4. Allowed hazard_indicators: rising_water, rooftop, trapped, electrocution_risk, swept_away, no_power, drowning, structural_collapse, blocked_road, medical_emergency.\n"
            "5. Every extracted field MUST include a verbatim quote in `evidence`: [{\"field\": \"...\", \"quote\": \"...\"}].\n"
            "6. Return strictly valid JSON with keys: summary, location_text, ward, landmark, affected_count, vulnerable_groups, needs, hazard_indicators, life_threat, no_water_hours, time_reference, evidence."
        )
        if retry_hint:
            system_msg += f"\nPrevious output failed validation: {retry_hint}. Fix the JSON strictly."

        if self.is_gemini_mode:
            raw = self._gemini_generate_content(
                model=model,
                system_instruction=system_msg,
                contents=[{"role": "user", "parts": [{"text": text}]}],
                response_mime_type="application/json",
                response_schema=_NORMALIZE_RESPONSE_SCHEMA,
                thinking_level="LOW",
            )
        else:
            raw = self._chat_completion(
                capability="normalize",
                model=model,
                messages=[
                    {"role": "system", "content": system_msg},
                    {"role": "user", "content": text},
                ],
                response_format_json=True,
                max_tokens=1200,
            )
        return _parse_json_response(raw)

    def embed_texts(self, texts: List[str]) -> Optional[List[List[float]]]:
        """Compute embeddings via NEXUS_MODEL_EMBEDDINGS (`text-embedding-3-small` on Nexus)."""
        model = self.settings.model_embeddings
        if not self.is_configured or self._is_capability_blocked("embeddings", model) or not texts:
            return None

        if self.is_gemini_mode:
            url = f"{self.settings.nexus_base_url}/models/{model}:batchEmbedContents"
            all_vecs: List[List[float]] = []
            try:
                with httpx.Client(timeout=self.settings.request_timeout_seconds) as client:
                    for i in range(0, len(texts), 100):
                        chunk = texts[i : i + 100]
                        requests = [
                            {
                                "model": f"models/{model}",
                                "content": {"parts": [{"text": t}]},
                            }
                            for t in chunk
                        ]
                        resp = client.post(
                            url,
                            headers={**self._headers(), "Content-Type": "application/json"},
                            json={"requests": requests},
                        )
                        resp.raise_for_status()
                        data = resp.json()
                        vecs = [item["values"] for item in data["embeddings"]]
                        all_vecs.extend(vecs)
                return all_vecs if len(all_vecs) == len(texts) else None
            except Exception:
                return None

        url = f"{self.settings.nexus_base_url}/embeddings"
        try:
            with httpx.Client(timeout=self.settings.request_timeout_seconds) as client:
                resp = client.post(
                    url,
                    headers={**self._headers(), "Content-Type": "application/json"},
                    json={"model": model, "input": texts},
                )
                if resp.status_code in (402, 403, 404):
                    self._mark_capability("embeddings", model, False)
                    return None
                resp.raise_for_status()
                data = resp.json()
                items = sorted(data["data"], key=lambda x: x["index"])
                return [item["embedding"] for item in items]
        except Exception:
            return None

    def judge_duplicate(self, incident_a_summary: str, incident_b_summary: str) -> Optional[Dict[str, Any]]:
        """Ask NEXUS_MODEL_DUPLICATE whether two incident summaries describe the same real-world incident."""
        model = self.settings.model_duplicate
        if not self.is_configured or self._is_capability_blocked("duplicate", model):
            return None
        prompt = (
            "Compare these two emergency incident records. Determine if they describe the exact same "
            "physical incident (same location/ward and same group/event). Different wards far apart are NOT duplicates.\n"
            "Respond strictly in JSON: {\"same_incident\": bool, \"confidence\": float (0..1), \"reasoning\": string}.\n\n"
            f"Incident A:\n{incident_a_summary}\n\nIncident B:\n{incident_b_summary}"
        )
        if self.is_gemini_mode:
            raw = self._gemini_generate_content(
                model=model,
                contents=[{"role": "user", "parts": [{"text": prompt}]}],
                response_mime_type="application/json",
                response_schema=_DUPLICATE_RESPONSE_SCHEMA,
            )
        else:
            raw = self._chat_completion(
                capability="duplicate",
                model=model,
                messages=[{"role": "user", "content": prompt}],
                response_format_json=True,
                max_tokens=800,
            )
        return _parse_json_response(raw)

    def explain_dispatch(self, dispatch_context: str) -> Optional[str]:
        """Generate human-readable dispatch rationale via NEXUS_MODEL_DISPATCH (cannot alter assignments)."""
        model = self.settings.model_dispatch
        if not self.is_configured or self._is_capability_blocked("dispatch", model):
            return None
        prompt = (
            "Write a concise, factual 3-sentence dispatch rationale for the control-room coordinator "
            "based ONLY on the deterministic allocation provided below. Cite verbatim evidence quotes, "
            "explicitly note assumptions, and highlight any data gaps (such as unknown count or partial capacity). "
            "Do not suggest changing the assigned resource.\n\n"
            f"{dispatch_context}"
        )
        if self.is_gemini_mode:
            return self._gemini_generate_content(
                model=model,
                contents=[{"role": "user", "parts": [{"text": prompt}]}],
                thinking_level="LOW",
            )
        return self._chat_completion(
            capability="dispatch",
            model=model,
            messages=[{"role": "user", "content": prompt}],
            max_tokens=1500,
        )

    def generate_text_summary(self, prompt: str, max_tokens: int = 800) -> Optional[str]:
        """Generate field briefing script or situation/handover summary via NEXUS_MODEL_SUMMARY."""
        model = self.settings.model_summary
        if not self.is_configured or self._is_capability_blocked("summary", model):
            return None
        if self.is_gemini_mode:
            return self._gemini_generate_content(
                model=model,
                contents=[{"role": "user", "parts": [{"text": prompt}]}],
                thinking_level="LOW",
            )
        return self._chat_completion(
            capability="summary",
            model=model,
            messages=[{"role": "user", "content": prompt}],
            max_tokens=max(max_tokens, 800),
        )

    def synthesize_speech(self, text: str) -> Optional[bytes]:
        """Synthesize briefing or summary audio via NEXUS_MODEL_TTS (`polly-standard` on Nexus)."""
        model = self.settings.model_tts
        if not self.is_configured or self._is_capability_blocked("tts", model) or not text.strip():
            return None

        if self.is_gemini_mode:
            url = f"{self.settings.nexus_base_url}/models/{model}:generateContent"
            payload = {
                "contents": [
                    {
                        "role": "user",
                        "parts": [
                            {
                                "text": text[:3000],
                                "speechMetadata": {"style": "Clear, calm emergency control room announcer"},
                            }
                        ],
                    }
                ],
                "generationConfig": {
                    "responseModalities": ["AUDIO"],
                    "speechConfig": {
                        "voiceConfig": {
                            "prebuiltVoiceConfig": {"voiceName": "Kore"}
                        }
                    },
                },
            }
            try:
                with httpx.Client(timeout=self.settings.request_timeout_seconds) as client:
                    resp = client.post(
                        url,
                        headers={**self._headers(), "Content-Type": "application/json"},
                        json=payload,
                    )
                    resp.raise_for_status()
                    data = resp.json()
                    parts = ((data.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
                    for part in parts:
                        inline = part.get("inlineData") if isinstance(part, dict) else None
                        if inline and inline.get("data"):
                            return base64.b64decode(inline["data"])
                return None
            except Exception:
                return None

        url = f"{self.settings.nexus_base_url}/audio/speech"
        try:
            with httpx.Client(timeout=self.settings.request_timeout_seconds) as client:
                resp = client.post(
                    url,
                    headers={**self._headers(), "Content-Type": "application/json"},
                    json={
                        "model": model,
                        "input": text[:3000],
                        "voice": "alloy",
                        "response_format": "mp3",
                    },
                )
                if resp.status_code in (402, 403, 404):
                    self._mark_capability("tts", model, False)
                    return None
                resp.raise_for_status()
                return resp.content if resp.content else None
        except Exception:
            return None
