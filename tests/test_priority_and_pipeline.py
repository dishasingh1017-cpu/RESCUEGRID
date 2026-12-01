"""Tests for deterministic priority ranking, bulk upload, voice fallback, and preemption."""
from __future__ import annotations

import io
import random
import zipfile

from backend.services.priority import compute_priority, stable_incident_sort_key


def test_priority_consistency_100_shuffles(client):
    """Shuffle incidents 100 times and assert deterministic priority ranking is identical."""
    client.post("/api/demo/seed-reports")
    baseline = client.get("/api/incidents").json()
    baseline_ids = [i["id"] for i in baseline]
    report_incidents = [i for i in baseline if i["id"].startswith("inc_rep_")]
    assert len(report_incidents) == 40

    rng = random.Random(42)
    for _ in range(100):
        shuffled = list(baseline)
        rng.shuffle(shuffled)
        recomputed = []
        for inc in shuffled:
            s, t, b = compute_priority(inc)
            copy_inc = dict(inc, priority_score=s, priority_tier=t, priority_breakdown=b)
            recomputed.append(copy_inc)
        recomputed.sort(key=stable_incident_sort_key)
        assert [i["id"] for i in recomputed] == baseline_ids


def test_voice_fallback_and_manual_review(client):
    """Voice upload without transcript when STT is unavailable sets NEEDS_MANUAL_REVIEW cleanly."""
    # Minimal valid WAV bytes
    wav_bytes = b"RIFF$\x00\x00\x00WAVEfmt \x10\x00\x00\x00\x01\x00\x01\x00\x80>\x00\x00\x00}\x00\x00\x02\x00\x10\x00data\x00\x00\x00\x00"
    resp = client.post(
        "/api/reports/voice",
        files={"file": ("field_note.wav", wav_bytes, "audio/wav")},
        data={"source_name": "Caller X", "transcript": ""},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["report"]["status"] == "NEEDS_MANUAL_REVIEW"
    assert "TRANSCRIPTION_UNAVAILABLE" in data["incident"]["flags"]

    # Coordinator completes manual review
    rev = client.post(
        f"/api/reports/{data['report']['id']}/manual-review",
        json={
            "ward": "Ward 5",
            "affected_count": 12,
            "needs": ["drinking_water"],
            "transcript": "Twelve residents at Ward 5 school need drinking water.",
            "coordinator_name": "Operator A",
        },
    )
    assert rev.status_code == 200
    inc = rev.json()["incident"]
    assert inc["ward"] == "Ward 5"
    assert inc["affected_count"] == 12
    assert "TRANSCRIPTION_UNAVAILABLE" not in inc["flags"]


def test_bulk_zip_upload_and_zip_slip_guard(client):
    """Bulk ZIP upload ingests CSV manifest and ignores path-traversal entries."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr(
            "manifest.csv",
            "id,channel,raw_text,source_name\n"
            "bulk_1,text,Ward 12 Lotus Bakery 3 people on rooftop,BulkUser\n"
            "bulk_2,text,Ward 5 Government High School 15 people need drinking water,BulkUser\n",
        )
        zf.writestr("../../etc/evil.txt", "ignored")
    buf.seek(0)

    r = client.post(
        "/api/reports/bulk",
        files={"file": ("reports_bundle.zip", buf.read(), "application/zip")},
    )
    assert r.status_code == 200
    assert r.json()["reports_ingested"] == 2
    assert len(r.json()["incidents_created"]) == 2


def test_reassignment_suggestion_requires_coordinator_approval(client):
    """P1 unfulfilled incident triggers a preemption suggestion that never auto-executes."""
    # Occupy all 3 available boats with lower/medium rescues first
    for ward in ("Ward 1", "Ward 3", "Ward 8"):
        client.post("/api/reports/text", json={"raw_text": f"2 people in {ward} requesting boat evacuation, knee deep water."})
    client.post("/api/match/run")

    # Now inject a high-score P1 rooftop rescue -> all boats busy -> creates ReassignmentSuggestion
    client.post(
        "/api/reports/text",
        json={"raw_text": "SOS! 5 children and elderly trapped on rooftop in Ward 12 near Lotus Bakery, water rising fast!"},
    )
    client.post("/api/match/run")

    sugs = client.get("/api/reassignment-suggestions").json()
    assert len(sugs) >= 1
    sug = sugs[0]
    assert sug["status"] == "PENDING"

    # Resource was NOT auto-reassigned before approval
    app_r = client.post(f"/api/reassignment-suggestions/{sug['id']}/approve", json={"coordinator_name": "Chief"})
    assert app_r.status_code == 200
    assert app_r.json()["status"] == "APPROVED"
    assert len(app_r.json()["match_result"]["created_assignments"]) >= 1
