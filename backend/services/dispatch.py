"""Dispatch approval, 409 safety guard, field team briefings, and TTS audio generation."""
from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from backend.config import ROOT_DIR
from backend.models import (
    Assignment,
    Incident,
    ReassignmentSuggestion,
    Resource,
    utcnow,
)
from backend.nexus_client import NexusClient
from backend.services.audit import record_audit
from backend.services.matcher import evaluate_unfulfilled_needs, run_resource_matching


def _build_briefing_script(
    incident: Incident,
    resource: Resource,
    assignment: Assignment,
    nexus_client: NexusClient,
    db: Session,
) -> str:
    source_contact = "Control Room Desk"
    # Retrieve first report contact if present
    from backend.models import Report

    if incident.report_ids:
        rep = db.query(Report).filter(Report.id == incident.report_ids[0]).first()
        if rep and (rep.source_name or rep.source_contact):
            source_contact = f"{rep.source_name or 'Caller'} ({rep.source_contact or 'no phone'})"

    count_str = f"{incident.affected_count} people" if incident.affected_count_known else "unknown headcount"
    hazards_str = ", ".join(incident.hazard_indicators or []) or "none reported"
    needs_str = ", ".join(incident.needs or []) or "general assistance"
    caveats = ", ".join(assignment.assumptions or []) or "none"

    deterministic_script = (
        f"Briefing for {resource.name}. Priority {incident.priority_tier}. "
        f"Proceed to {incident.ward or ''} {incident.location_text or 'reported site'}. "
        f"Target: {count_str}. Needs: {needs_str}. Hazards: {hazards_str}. "
        f"Reporter contact: {source_contact}. Caveats: {caveats}."
    )

    if nexus_client.is_configured:
        prompt = (
            "Write a clear, calm 45-second spoken radio briefing script for a disaster response field team. "
            "Include ONLY these facts (do not invent any details): location, headcount, needs, hazards, "
            "assigned unit, caller contact, and caveats.\n\n"
            f"Facts:\n{deterministic_script}"
        )
        ai_script = nexus_client.generate_text_summary(prompt, max_tokens=260)
        if ai_script:
            record_audit(
                db,
                actor="system",
                action_type="AI_BRIEFING_SCRIPT",
                entity_type="assignment",
                entity_id=assignment.id,
                model=nexus_client.settings.model_summary,
                purpose="field_briefing_script",
                input_data=deterministic_script,
                output_summary=ai_script[:200],
            )
            return ai_script.strip()

    return deterministic_script


def approve_assignment(
    db: Session,
    assignment_id: str,
    coordinator_name: str,
    *,
    auto_dispatch: bool = True,
    nexus_client: Optional[NexusClient] = None,
) -> Assignment:
    """Explicit coordinator approval of a RECOMMENDED assignment.

    After approval only, generates the field-team briefing script and TTS audio.
    """
    client = nexus_client or NexusClient()
    asg = db.query(Assignment).filter(Assignment.id == assignment_id).first()
    if not asg:
        raise HTTPException(status_code=404, detail="Assignment not found")
    if asg.status == "REJECTED":
        raise HTTPException(status_code=409, detail="Cannot approve a rejected assignment")
    if asg.status == "COMPLETED":
        raise HTTPException(status_code=409, detail="Assignment is already completed")

    inc = db.query(Incident).filter(Incident.id == asg.incident_id).first()
    res = db.query(Resource).filter(Resource.id == asg.resource_id).first()
    if not inc or not res:
        raise HTTPException(status_code=404, detail="Associated incident or resource not found")

    if asg.status == "APPROVED":
        if auto_dispatch and not asg.dispatched_at:
            asg.dispatched_at = utcnow()
            res.status = "DISPATCHED"
            inc.status = "DISPATCHED"
            db.flush()
        return asg

    now = utcnow()
    asg.status = "APPROVED"
    asg.approved_by = coordinator_name
    asg.approved_at = now
    if auto_dispatch:
        asg.dispatched_at = now
        res.status = "DISPATCHED"
        inc.status = "DISPATCHED"

    # Generate field-team briefing script + TTS audio ONLY after coordinator approval
    script = _build_briefing_script(inc, res, asg, client, db)
    asg.briefing_script = script

    audio_bytes = client.synthesize_speech(script)
    if audio_bytes:
        client.settings.media_dir.mkdir(parents=True, exist_ok=True)
        ext = "wav" if audio_bytes[:4] == b"RIFF" else "mp3"
        audio_file = client.settings.media_dir / f"briefing_{asg.id}.{ext}"
        audio_file.write_bytes(audio_bytes)
        asg.briefing_audio_path = f"data/media/briefing_{asg.id}.{ext}"
        record_audit(
            db,
            actor="system",
            action_type="AI_TTS_CALL",
            entity_type="assignment",
            entity_id=asg.id,
            model=client.settings.model_tts,
            purpose="field_briefing_audio",
            input_data=script,
            output_summary=f"Generated {asg.briefing_audio_path}",
        )
    else:
        asg.briefing_audio_path = None

    db.flush()
    evaluate_unfulfilled_needs(db, inc)

    record_audit(
        db,
        actor=coordinator_name,
        action_type="ASSIGNMENT_APPROVED" + ("_AND_DISPATCHED" if auto_dispatch else ""),
        entity_type="assignment",
        entity_id=asg.id,
        output_summary=f"{coordinator_name} approved {res.id} for {inc.id}",
        details={"incident_id": inc.id, "resource_id": res.id, "auto_dispatch": auto_dispatch},
    )
    return asg


def dispatch_assignment(
    db: Session,
    assignment_id: str,
    coordinator_name: str,
) -> Assignment:
    """SAFETY INVARIANT #1:
    Rejects ANY dispatch call without an explicit coordinator approval record (HTTP 409).
    """
    asg = db.query(Assignment).filter(Assignment.id == assignment_id).first()
    if not asg:
        raise HTTPException(status_code=404, detail="Assignment not found")

    if asg.status != "APPROVED" or not asg.approved_by or not asg.approved_at:
        record_audit(
            db,
            actor=coordinator_name,
            action_type="DISPATCH_BLOCKED_UNAPPROVED",
            entity_type="assignment",
            entity_id=asg.id,
            output_summary=f"Blocked dispatch attempt on {asg.status} assignment {asg.id} (HTTP 409)",
        )
        db.commit()
        raise HTTPException(
            status_code=409,
            detail="Dispatch blocked: explicit coordinator approval record is required (Invariant #1).",
        )

    res = db.query(Resource).filter(Resource.id == asg.resource_id).first()
    inc = db.query(Incident).filter(Incident.id == asg.incident_id).first()
    asg.dispatched_at = utcnow()
    if res:
        res.status = "DISPATCHED"
    if inc:
        inc.status = "DISPATCHED"
    db.flush()

    record_audit(
        db,
        actor=coordinator_name,
        action_type="ASSIGNMENT_DISPATCHED",
        entity_type="assignment",
        entity_id=asg.id,
        output_summary=f"Dispatched {asg.resource_id} to {asg.incident_id}",
    )
    return asg


def reject_assignment(
    db: Session,
    assignment_id: str,
    coordinator_name: str,
) -> Assignment:
    asg = db.query(Assignment).filter(Assignment.id == assignment_id).first()
    if not asg:
        raise HTTPException(status_code=404, detail="Assignment not found")
    if asg.status == "COMPLETED":
        raise HTTPException(status_code=409, detail="Assignment already completed")

    res = db.query(Resource).filter(Resource.id == asg.resource_id).first()
    inc = db.query(Incident).filter(Incident.id == asg.incident_id).first()

    asg.status = "REJECTED"
    asg.active_resource_lock = None  # Releases DB-level unique lock
    if res:
        res.status = "AVAILABLE"
        res.current_assignment_id = None
    if inc and inc.status == "DISPATCH_RECOMMENDED":
        inc.status = "CONFIRMED"

    db.flush()
    if inc:
        evaluate_unfulfilled_needs(db, inc)

    record_audit(
        db,
        actor=coordinator_name,
        action_type="ASSIGNMENT_REJECTED",
        entity_type="assignment",
        entity_id=asg.id,
        output_summary=f"{coordinator_name} rejected {asg.resource_id} for {asg.incident_id}",
    )
    return asg


def complete_assignment(
    db: Session,
    assignment_id: str,
    actor: str,
) -> Assignment:
    asg = db.query(Assignment).filter(Assignment.id == assignment_id).first()
    if not asg:
        raise HTTPException(status_code=404, detail="Assignment not found")
    if asg.status != "APPROVED":
        raise HTTPException(status_code=409, detail="Only approved/dispatched assignments can be completed")

    res = db.query(Resource).filter(Resource.id == asg.resource_id).first()
    inc = db.query(Incident).filter(Incident.id == asg.incident_id).first()

    asg.status = "COMPLETED"
    asg.active_resource_lock = None
    if res:
        res.status = "AVAILABLE"
        res.current_assignment_id = None
    if inc:
        inc.status = "RESOLVED"
        inc.unfulfilled_reason = None
        inc.flags = [f for f in (inc.flags or []) if f != "UNFULFILLED_NEED"]

    db.flush()
    record_audit(
        db,
        actor=actor,
        action_type="ASSIGNMENT_COMPLETED",
        entity_type="assignment",
        entity_id=asg.id,
        output_summary=f"Completed assignment {asg.id}; {asg.resource_id} returned to AVAILABLE",
    )
    return asg


def approve_reassignment_suggestion(
    db: Session,
    suggestion_id: str,
    coordinator_name: str,
    *,
    nexus_client: Optional[NexusClient] = None,
) -> Dict[str, Any]:
    sug = db.query(ReassignmentSuggestion).filter(ReassignmentSuggestion.id == suggestion_id).first()
    if not sug:
        raise HTTPException(status_code=404, detail="Reassignment suggestion not found")
    if sug.status != "PENDING":
        raise HTTPException(status_code=409, detail=f"Suggestion already {sug.status}")

    rel_asg = db.query(Assignment).filter(Assignment.id == sug.release_assignment_id).first()
    if not rel_asg or rel_asg.status not in ("RECOMMENDED", "APPROVED"):
        sug.status = "REJECTED"
        sug.decided_by = coordinator_name
        sug.decided_at = utcnow()
        db.flush()
        raise HTTPException(
            status_code=409,
            detail="Preemption suggestion is no longer valid because the target assignment is already closed.",
        )

    # Release the lower-priority assignment explicitly approved by coordinator
    reject_assignment(db, sug.release_assignment_id, coordinator_name)
    sug.status = "APPROVED"
    sug.decided_by = coordinator_name
    sug.decided_at = utcnow()
    db.flush()

    record_audit(
        db,
        actor=coordinator_name,
        action_type="REASSIGNMENT_APPROVED",
        entity_type="reassignment_suggestion",
        entity_id=sug.id,
        output_summary=f"Coordinator approved releasing {sug.release_assignment_id} for {sug.target_incident_id}",
    )

    match_result = run_resource_matching(db, nexus_client=nexus_client, actor=coordinator_name)
    return {"suggestion_id": sug.id, "status": "APPROVED", "match_result": match_result}
