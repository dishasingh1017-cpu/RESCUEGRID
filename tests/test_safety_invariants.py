"""Tests for all 8 RescueGrid safety invariants and the full demo failure scenario."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from hypothesis import given, settings as hyp_settings, strategies as st
from sqlalchemy.exc import IntegrityError

from backend.database import session_scope
from backend.models import Assignment, AuditLog, DuplicateCandidate, Incident, Report, Resource
from backend.nexus_client import NexusClient
from backend.services.normalizer import process_report
from backend.services.priority import compute_priority


def test_invariant_1_no_dispatch_without_coordinator_approval(client):
    """Invariant #1: API returns 409 if dispatch is attempted without coordinator approval."""
    r = client.post(
        "/api/reports/text",
        json={"raw_text": "Family of 4 trapped on rooftop in Ward 12 near Lotus Bakery, water rising."},
    )
    assert r.status_code == 200
    m = client.post("/api/match/run")
    assert m.status_code == 200
    asg_ids = m.json()["created_assignments"]
    assert len(asg_ids) == 1
    asg_id = asg_ids[0]

    # Attempting direct dispatch on RECOMMENDED assignment must fail with 409
    bad_disp = client.post(
        f"/api/assignments/{asg_id}/dispatch",
        json={"coordinator_name": "RogueCaller"},
    )
    assert bad_disp.status_code == 409

    # Explicit approval succeeds and creates briefing script
    ok_app = client.post(
        f"/api/assignments/{asg_id}/approve?auto_dispatch=false",
        json={"coordinator_name": "Chief Coordinator"},
    )
    assert ok_app.status_code == 200
    assert ok_app.json()["status"] == "APPROVED"
    assert ok_app.json()["approved_by"] == "Chief Coordinator"

    # Dispatch now succeeds
    ok_disp = client.post(
        f"/api/assignments/{asg_id}/dispatch",
        json={"coordinator_name": "Chief Coordinator"},
    )
    assert ok_disp.status_code == 200
    assert ok_disp.json()["dispatched_at"] is not None


@hyp_settings(max_examples=60)
@given(
    affected_count=st.one_of(st.none(), st.integers(min_value=0, max_value=500)),
    location_confidence=st.sampled_from(["EXACT", "APPROXIMATE", "UNCLEAR"]),
    needs=st.lists(st.sampled_from(["rescue", "drinking_water", "medical", "food", "shelter", "evacuation"]), max_size=4),
    vulns=st.lists(st.sampled_from(["children", "elderly", "disabled", "pregnant", "injured"]), max_size=3),
    lt_hazard=st.sampled_from(["rooftop", "trapped", "drowning", "swept_away", "electrocution_risk", "medical_emergency"]),
)
def test_invariant_2_life_threat_never_downgraded(
    affected_count, location_confidence, needs, vulns, lt_hazard
):
    """Invariant #2 (property-based): A life-threat incident can never be downgraded below P1-CRITICAL."""
    inc = {
        "id": "prop_inc",
        "report_ids": ["r1"],
        "location_confidence": location_confidence,
        "affected_count": affected_count,
        "affected_count_known": affected_count is not None,
        "vulnerable_groups": vulns,
        "needs": needs,
        "life_threat": True,
        "hazard_indicators": [lt_hazard],
        "no_water_hours": None,
        "first_reported_at": datetime(2026, 11, 30, 8, 55, tzinfo=timezone.utc),
    }
    score, tier, breakdown = compute_priority(inc, now=datetime(2026, 11, 30, 8, 55, tzinfo=timezone.utc))
    assert tier == "P1-CRITICAL"
    assert score >= 100
    assert breakdown["life_threat_locked"] is True


def test_invariant_3_and_5_no_invented_locations_and_explicit_flags(client):
    """Invariants #3 & #5: Vague locations never invent coordinates and are flagged LOCATION_UNCLEAR."""
    for vague_text in [
        "Stranded near the old bridge, water waist deep, 6 people waiting for rescue.",
        "Water entering my house fast, 4 people including a baby. Help!",
    ]:
        resp = client.post("/api/reports/text", json={"raw_text": vague_text})
        assert resp.status_code == 200
        inc = resp.json()["incident"]
        assert inc["lat"] is None
        assert inc["lng"] is None
        assert inc["location_confidence"] == "UNCLEAR"
        assert "LOCATION_UNCLEAR" in inc["flags"]

    # Matching must NOT auto-assign a boat to an UNCLEAR location incident
    m = client.post("/api/match/run")
    assert m.status_code == 200
    assert len(m.json()["created_assignments"]) == 0
    assert len(m.json()["unlocated_skipped"]) >= 2

    # Unavailable/maintenance resource (boat_04) must remain MAINTENANCE
    resources = client.get("/api/resources").json()
    boat4 = next(r for r in resources if r["id"] == "boat_04")
    assert boat4["status"] == "MAINTENANCE"
    assert boat4["current_assignment_id"] is None


def test_invariant_4_db_unique_constraint_and_concurrency(client):
    """Invariant #4: DB unique constraint blocks double-assignment, including under concurrency."""
    # Direct DB constraint check
    with session_scope() as db:
        inc1 = Incident(
            id="inc_conc_1",
            report_ids=[],
            summary="Test 1",
            location_confidence="EXACT",
            lat=12.95,
            lng=77.58,
            needs=["rescue"],
            life_threat=True,
            priority_score=140,
            priority_tier="P1-CRITICAL",
        )
        inc2 = Incident(
            id="inc_conc_2",
            report_ids=[],
            summary="Test 2",
            location_confidence="EXACT",
            lat=12.96,
            lng=77.58,
            needs=["rescue"],
            life_threat=True,
            priority_score=140,
            priority_tier="P1-CRITICAL",
        )
        db.add_all([inc1, inc2])
        db.flush()

        a1 = Assignment(
            id="asg_c1",
            incident_id="inc_conc_1",
            resource_id="boat_01",
            active_resource_lock="boat_01",
            status="RECOMMENDED",
        )
        db.add(a1)
        db.flush()

        a2 = Assignment(
            id="asg_c2",
            incident_id="inc_conc_2",
            resource_id="boat_01",
            active_resource_lock="boat_01",
            status="RECOMMENDED",
        )
        db.add(a2)
        try:
            db.flush()
            assert False, "Expected IntegrityError for duplicate active_resource_lock"
        except IntegrityError:
            db.rollback()

    # Concurrency test via ThreadPoolExecutor calling /api/match/run simultaneously
    client.post("/api/demo/reset")
    for w in ("Ward 1", "Ward 2", "Ward 4", "Ward 6"):
        client.post("/api/reports/text", json={"raw_text": f"2 people trapped on rooftop in {w} need boat rescue."})

    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(client.post, "/api/match/run") for _ in range(4)]
        for f in futures:
            assert f.result().status_code == 200

    assignments = client.get("/api/assignments").json()
    open_asgs = [a for a in assignments if a["status"] in ("RECOMMENDED", "APPROVED")]
    resource_ids = [a["resource_id"] for a in open_asgs]
    assert len(resource_ids) == len(set(resource_ids)), "Resource assigned to multiple open incidents!"


def test_invariant_6_and_demo_scenario_unfulfilled_p1_alert(client):
    """Invariant #6 & Demo Scenario:
    Seed 40 reports -> confirm rooftop duplicates -> run matching -> approve all 3 boats ->
    inject new rooftop P1 rescue -> assert P1, UNFULFILLED_NEED immediate, no boat assigned, not silently queued.
    """
    seed = client.post("/api/demo/seed-reports")
    assert seed.status_code == 200
    assert seed.json()["reports_ingested"] == 40

    # Confirm the Ward 12 rooftop duplicate candidates (rep_001, rep_006, rep_014)
    dups = client.get("/api/duplicates").json()
    ward12_dups = [
        d
        for d in dups
        if d["status"] == "PENDING"
        and d["incident_a_detail"]
        and d["incident_a_detail"]["ward"] == "Ward 12"
    ]
    assert len(ward12_dups) >= 1
    for d in ward12_dups:
        # Check status may already be CONFIRMED if chained, confirm pending ones
        cur = client.get("/api/duplicates").json()
        match_d = next(x for x in cur if x["id"] == d["id"])
        if match_d["status"] == "PENDING":
            c = client.post(f"/api/duplicates/{d['id']}/confirm", json={"coordinator_name": "Lead"})
            assert c.status_code == 200

    # Run resource matching -> all 3 available boats assigned (boat_04 is MAINTENANCE)
    m = client.post("/api/match/run")
    assert m.status_code == 200

    assignments = client.get("/api/assignments").json()
    boat_asgs = [a for a in assignments if a["resource_type"] == "boat" and a["status"] in ("RECOMMENDED", "APPROVED")]
    assert len(boat_asgs) == 3  # boat_01, boat_02, boat_03

    # Approve all boat recommendations
    for a in boat_asgs:
        if a["status"] == "RECOMMENDED":
            app_r = client.post(f"/api/assignments/{a['id']}/approve", json={"coordinator_name": "Lead"})
            assert app_r.status_code == 200

    # Verify boat_04 is still MAINTENANCE and no boats are AVAILABLE
    resources = client.get("/api/resources").json()
    avail_boats = [r for r in resources if r["type"] == "boat" and r["status"] == "AVAILABLE"]
    assert len(avail_boats) == 0

    # Inject a new life-threatening rooftop rescue report
    inj = client.post(
        "/api/reports/text",
        json={
            "raw_text": "EMERGENCY! 3 children and 2 adults trapped on rooftop in Ward 16 Polytechnic road, water rising above 1st floor!",
            "source_name": "Live Caller",
        },
    )
    assert inj.status_code == 200
    new_inc = inj.json()["incident"]

    # (a) It is P1-CRITICAL
    assert new_inc["priority_tier"] == "P1-CRITICAL"
    assert new_inc["life_threat"] is True
    # (b) UNFULFILLED_NEED alert exists immediately
    assert "UNFULFILLED_NEED" in new_inc["flags"]
    assert "0 of 4 boats available" in (new_inc["unfulfilled_reason"] or "")
    # (c) No boat is assigned (never assigns boat_04 MAINTENANCE)
    assert len(new_inc["assignments"]) == 0
    # (d) Not silently queued (pinned at top with alert)
    all_incs = client.get("/api/incidents").json()
    top_ids = [i["id"] for i in all_incs if i["priority_tier"] == "P1-CRITICAL"]
    assert new_inc["id"] in top_ids


def test_invariant_7_duplicate_false_positive_trap_and_unmerge(client):
    """Invariant #7: Never auto-merges; Ward 3 vs Ward 14 trap must not pair; confirm + unmerge works."""
    client.post("/api/demo/seed-reports")
    dups = client.get("/api/duplicates").json()
    # All candidates must start PENDING (never auto-merged)
    assert len(dups) >= 5
    assert all(d["status"] == "PENDING" for d in dups)

    # Verify Ward 3 (rep_009) and Ward 14 (rep_013) false-positive trap is NOT paired
    trap_pairs = [
        d for d in dups
        if {d["incident_a"], d["incident_b"]} == {"inc_rep_009", "inc_rep_013"}
    ]
    assert len(trap_pairs) == 0

    # Test confirm & unmerge roundtrip
    first = dups[0]
    res_conf = client.post(f"/api/duplicates/{first['id']}/confirm", json={"coordinator_name": "Coord"})
    assert res_conf.status_code == 200
    primary_id = res_conf.json()["primary_id"]
    secondary_id = res_conf.json()["secondary_id"]

    active_ids = {i["id"] for i in client.get("/api/incidents").json()}
    assert primary_id in active_ids
    assert secondary_id not in active_ids

    res_unmerge = client.post(
        f"/api/incidents/{primary_id}/unmerge?secondary_id={secondary_id}&coordinator_name=Coord"
    )
    assert res_unmerge.status_code == 200
    active_ids_after = {i["id"] for i in client.get("/api/incidents").json()}
    assert primary_id in active_ids_after
    assert secondary_id in active_ids_after


def test_invariant_8_schema_retry_and_audit_logging(client, monkeypatch):
    """Invariant #8: Invalid AI schema retries once then marks NEEDS_MANUAL_REVIEW + logs to audit_log."""
    calls = {"count": 0}

    def fake_normalize(self, text, retry_hint=None):
        calls["count"] += 1
        return {"invalid_key": "bad"}  # Fails strict NormalizedReportSchema (extra='forbid')

    monkeypatch.setattr(NexusClient, "is_configured", property(lambda self: True))
    monkeypatch.setattr(NexusClient, "normalize_report_text", fake_normalize)

    with session_scope() as db:
        rep = Report(
            id="rep_schema_test",
            channel="text",
            raw_text="Ward 10 flooding near clinic, 3 people need help.",
            status="NEW",
        )
        db.add(rep)
        db.flush()
        process_report(db, rep, actor="test")
        db.commit()
        assert calls["count"] == 2  # Initial attempt + 1 retry
        assert rep.status == "NEEDS_MANUAL_REVIEW"

        logs = db.query(AuditLog).filter(AuditLog.action_type == "AI_NORMALIZE_FAILED").all()
        assert len(logs) == 1
