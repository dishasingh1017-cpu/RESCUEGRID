"""Database reset, resource seeding, and synthetic 40-report ingestion helpers."""
from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from backend.config import get_settings
from backend.models import (
    Assignment,
    AuditLog,
    DuplicateCandidate,
    Incident,
    ReassignmentSuggestion,
    Report,
    Resource,
    utcnow,
)
from backend.nexus_client import NexusClient
from backend.services.audit import record_audit
from backend.services.duplicates import detect_duplicates
from backend.services.matcher import evaluate_unfulfilled_needs
from backend.services.normalizer import process_report
from backend.services.priority import compute_priority


def reset_database(db: Session, *, actor: str = "system") -> Dict[str, Any]:
    """Wipe operational tables and re-seed resources from data/resources.json."""
    db.query(ReassignmentSuggestion).delete()
    db.query(Assignment).delete()
    db.query(DuplicateCandidate).delete()
    db.query(Incident).delete()
    db.query(Report).delete()
    db.query(Resource).delete()
    db.query(AuditLog).delete()
    db.flush()

    settings = get_settings()
    resources_raw = json.loads((settings.data_dir / "resources.json").read_text(encoding="utf-8"))
    for r in resources_raw:
        db.add(
            Resource(
                id=r["id"],
                type=r["type"],
                name=r["name"],
                capacity=int(r["capacity"]),
                base_location=r["base_location"],
                lat=float(r["lat"]),
                lng=float(r["lng"]),
                status=r["status"],
                current_assignment_id=r.get("current_assignment_id"),
            )
        )
    db.flush()

    # Create a real backing incident & approved assignment for pre-dispatched tanker_03
    tanker_03 = db.query(Resource).filter(Resource.id == "tanker_03").first()
    if tanker_03 and tanker_03.status == "DISPATCHED":
        seed_time = datetime(2026, 11, 30, 5, 30, 0, tzinfo=timezone.utc)
        seed_inc = Incident(
            id="inc_seed_tanker_03",
            report_ids=[],
            summary="Prior-shift drinking water distribution at Ward 13 Station Para relief camp.",
            location_text="Ward 13 - Station Para",
            lat=12.9460,
            lng=77.5910,
            location_confidence="APPROXIMATE",
            ward="Ward 13",
            landmark="Ward 13 - Station Para",
            affected_count=25,
            affected_count_known=True,
            vulnerable_groups=[],
            needs=["drinking_water"],
            life_threat=False,
            hazard_indicators=[],
            urgency_evidence=[{"field": "source", "quote": "Prior shift handover water supply"}],
            no_water_hours=14.0,
            first_reported_at=seed_time,
            last_updated_at=seed_time,
            status="DISPATCHED",
            flags=[],
        )
        s, t, b = compute_priority(seed_inc, now=seed_time)
        seed_inc.priority_score = s
        seed_inc.priority_tier = t
        seed_inc.priority_breakdown = b
        db.add(seed_inc)
        db.flush()

        asg_id = tanker_03.current_assignment_id or "preassigned_seed_01"
        db.add(
            Assignment(
                id=asg_id,
                incident_id=seed_inc.id,
                resource_id=tanker_03.id,
                active_resource_lock=tanker_03.id,
                status="APPROVED",
                rationale="Pre-shift approved water tanker deployment to Ward 13 relief camp.",
                evidence=[{"field": "source", "quote": "Prior shift handover water supply"}],
                assumptions=[],
                approved_by="Shift Lead (Prior Shift)",
                approved_at=seed_time,
                dispatched_at=seed_time,
                briefing_script="Water Tanker WT-103: Continue drinking water distribution at Ward 13 Station Para.",
            )
        )
        tanker_03.current_assignment_id = asg_id
        db.flush()

    record_audit(
        db,
        actor=actor,
        action_type="DEMO_RESET",
        entity_type="system",
        output_summary=f"Reset database and seeded {len(resources_raw)} resources",
    )
    db.commit()
    return {"resources_seeded": len(resources_raw)}


def load_synthetic_reports_json() -> List[Dict[str, Any]]:
    settings = get_settings()
    return json.loads((settings.data_dir / "reports.json").read_text(encoding="utf-8"))


def ingest_synthetic_reports(
    db: Session,
    *,
    limit: Optional[int] = None,
    nexus_client: Optional[NexusClient] = None,
    actor: str = "seed",
) -> Dict[str, Any]:
    """Ingest synthetic reports from data/reports.json that are not yet in DB."""
    client = nexus_client or NexusClient()
    raw_reports = load_synthetic_reports_json()
    existing_ids = {row[0] for row in db.query(Report.id).all()}

    pending = [r for r in raw_reports if r["id"] not in existing_ids]
    if limit is not None:
        pending = pending[:limit]

    created_incidents: List[str] = []
    for raw in pending:
        rec_at = datetime.fromisoformat(raw["received_at"].replace("Z", "+00:00"))
        rep = Report(
            id=raw["id"],
            received_at=rec_at,
            channel=raw["channel"],
            raw_text=raw.get("raw_text") or "",
            media_path=raw.get("media_path"),
            transcript=raw.get("transcript"),
            source_name=raw.get("source_name"),
            source_contact=raw.get("source_contact"),
            status="NEW",
        )
        db.add(rep)
        db.flush()
        inc = process_report(db, rep, nexus_client=client, actor=actor)
        evaluate_unfulfilled_needs(db, inc)
        created_incidents.append(inc.id)

    dups = detect_duplicates(db, nexus_client=client, actor=actor)
    db.commit()
    ingested_ids = existing_ids | {r["id"] for r in pending}
    ingested_demo_count = sum(1 for r in raw_reports if r["id"] in ingested_ids)
    return {
        "reports_ingested": len(pending),
        "incidents_created": len(created_incidents),
        "duplicate_candidates_found": len(dups),
        "last_incident_id": created_incidents[-1] if created_incidents else None,
        "total_demo_reports": len(raw_reports),
        "ingested_demo_reports": ingested_demo_count,
    }
