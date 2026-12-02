"""RescueGrid FastAPI application entry point."""
from __future__ import annotations

import csv
import io
import json
import uuid
import zipfile
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session

from backend.config import ROOT_DIR, get_settings
from backend.database import get_db, init_db, session_scope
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
from backend.schemas import (
    ApprovalIn,
    DuplicateDecisionIn,
    IncidentResolveIn,
    ManualLocationUpdate,
    ManualReportReviewIn,
    ResourceStatusUpdateIn,
    TextReportIn,
)
from backend.services.audit import record_audit
from backend.services.dispatch import (
    approve_assignment,
    approve_reassignment_suggestion,
    complete_assignment,
    dispatch_assignment,
    reject_assignment,
)
from backend.services.duplicates import (
    confirm_duplicate,
    detect_duplicates,
    reject_duplicate,
    unmerge_incident,
)
from backend.services.gazetteer import load_gazetteer
from backend.services.matcher import evaluate_unfulfilled_needs, run_resource_matching
from backend.services.normalizer import process_report
from backend.services.priority import compute_priority, stable_incident_sort_key
from backend.services.seeder import ingest_synthetic_reports, reset_database
from backend.services.summaries import build_situation_summary

import time as _time

_MODEL_HEALTH_CACHE: Optional[Dict[str, Any]] = None
_MODEL_HEALTH_TS: float = 0.0


@asynccontextmanager
async def lifespan(app: FastAPI):
    global _MODEL_HEALTH_CACHE, _MODEL_HEALTH_TS
    init_db()
    with session_scope() as db:
        if db.query(Resource).count() == 0:
            reset_database(db, actor="startup")
    _MODEL_HEALTH_CACHE = NexusClient().probe_models()
    _MODEL_HEALTH_TS = _time.monotonic()
    yield


app = FastAPI(
    title="RescueGrid Emergency Control Room API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://0.0.0.0:3000",
    ],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

_settings = get_settings()
_settings.media_dir.mkdir(parents=True, exist_ok=True)
app.mount("/media", StaticFiles(directory=str(_settings.media_dir)), name="media")


_ALLOWED_MEDIA_EXTENSIONS = {
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".gif",
    ".wav",
    ".mp3",
    ".ogg",
    ".m4a",
    ".webm",
}
_MAX_UPLOAD_BYTES = 20 * 1024 * 1024  # 20 MB per media file
_MAX_BULK_BYTES = 50 * 1024 * 1024  # 50 MB per bulk archive


def _safe_save_upload(filename: str, content: bytes) -> str:
    """Save uploaded media safely inside RESCUEGRID_MEDIA_DIR (prevents path traversal & unsafe types)."""
    if len(content) > _MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 20 MB limit")
    media_dir = get_settings().media_dir.resolve()
    media_dir.mkdir(parents=True, exist_ok=True)
    ext = Path(filename or "upload.bin").suffix.lower()[:12]
    if ext not in _ALLOWED_MEDIA_EXTENSIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported media file type '{ext or 'none'}'. Allowed: {', '.join(sorted(_ALLOWED_MEDIA_EXTENSIONS))}",
        )
    safe_name = f"upload_{uuid.uuid4().hex[:12]}{ext}"
    target = (media_dir / safe_name).resolve()
    if not target.is_relative_to(media_dir):
        raise HTTPException(status_code=400, detail="Invalid file path")
    target.write_bytes(content)
    return f"data/media/{safe_name}"


def _media_url(media_path: Optional[str]) -> Optional[str]:
    if not media_path:
        return None
    name = Path(media_path).name
    return f"/media/{name}"


def _serialize_report(r: Report) -> Dict[str, Any]:
    return {
        "id": r.id,
        "received_at": r.received_at.isoformat() if r.received_at else None,
        "channel": r.channel,
        "raw_text": r.raw_text,
        "media_path": r.media_path,
        "media_url": _media_url(r.media_path),
        "transcript": r.transcript,
        "source_name": r.source_name,
        "source_contact": r.source_contact,
        "status": r.status,
        "vision_observations": r.vision_observations,
        "extraction_json": r.extraction_json,
    }


def _serialize_assignment(a: Assignment, res: Optional[Resource] = None, inc: Optional[Incident] = None) -> Dict[str, Any]:
    return {
        "id": a.id,
        "incident_id": a.incident_id,
        "resource_id": a.resource_id,
        "resource_name": res.name if res else None,
        "resource_type": res.type if res else None,
        "resource_capacity": res.capacity if res else None,
        "resource_base": res.base_location if res else None,
        "status": a.status,
        "rationale": a.rationale,
        "evidence": a.evidence or [],
        "assumptions": a.assumptions or [],
        "approved_by": a.approved_by,
        "approved_at": a.approved_at.isoformat() if a.approved_at else None,
        "dispatched_at": a.dispatched_at.isoformat() if a.dispatched_at else None,
        "briefing_script": a.briefing_script,
        "briefing_audio_url": _media_url(a.briefing_audio_path),
        "incident_summary": inc.summary if inc else None,
        "incident_location": (inc.ward or inc.location_text) if inc else None,
        "incident_lat": inc.lat if inc else None,
        "incident_lng": inc.lng if inc else None,
        "incident_tier": inc.priority_tier if inc else None,
        "incident_affected_count": inc.affected_count if inc else None,
        "incident_needs": inc.needs if inc else [],
        "incident_hazards": inc.hazard_indicators if inc else [],
    }


def _serialize_incidents_batch(db: Session, incidents: List[Incident]) -> List[Dict[str, Any]]:
    """Batch-load reports and assignments for a list of incidents to avoid N+1 queries."""
    if not incidents:
        return []

    all_report_ids: List[str] = []
    inc_ids: List[str] = []
    for inc in incidents:
        inc_ids.append(inc.id)
        if inc.report_ids:
            all_report_ids.extend(inc.report_ids)

    reports_by_id: Dict[str, Report] = {}
    if all_report_ids:
        for r in db.query(Report).filter(Report.id.in_(set(all_report_ids))).all():
            reports_by_id[r.id] = r

    assignments_by_inc: Dict[str, List[tuple[Assignment, Resource]]] = {iid: [] for iid in inc_ids}
    asg_rows = (
        db.query(Assignment, Resource)
        .join(Resource, Assignment.resource_id == Resource.id)
        .filter(Assignment.incident_id.in_(inc_ids))
        .order_by(Assignment.created_at.desc())
        .all()
    )
    for a, r in asg_rows:
        assignments_by_inc.setdefault(a.incident_id, []).append((a, r))

    out: List[Dict[str, Any]] = []
    for inc in incidents:
        reports = [
            _serialize_report(reports_by_id[rid])
            for rid in (inc.report_ids or [])
            if rid in reports_by_id
        ]
        assignments = [
            _serialize_assignment(a, r, inc)
            for a, r in assignments_by_inc.get(inc.id, [])
        ]
        out.append(
            {
                "id": inc.id,
                "report_ids": inc.report_ids or [],
                "reports": reports,
                "summary": inc.summary,
                "location_text": inc.location_text,
                "lat": inc.lat,
                "lng": inc.lng,
                "location_confidence": inc.location_confidence,
                "ward": inc.ward,
                "landmark": inc.landmark,
                "affected_count": inc.affected_count,
                "affected_count_known": inc.affected_count_known,
                "vulnerable_groups": inc.vulnerable_groups or [],
                "needs": inc.needs or [],
                "life_threat": bool(inc.life_threat),
                "hazard_indicators": inc.hazard_indicators or [],
                "urgency_evidence": inc.urgency_evidence or [],
                "no_water_hours": inc.no_water_hours,
                "first_reported_at": inc.first_reported_at.isoformat() if inc.first_reported_at else None,
                "last_updated_at": inc.last_updated_at.isoformat() if inc.last_updated_at else None,
                "status": inc.status,
                "priority_score": inc.priority_score,
                "priority_tier": inc.priority_tier,
                "priority_breakdown": inc.priority_breakdown or {},
                "flags": inc.flags or [],
                "unfulfilled_reason": inc.unfulfilled_reason,
                "merge_history": inc.merge_history or [],
                "assignments": assignments,
            }
        )
    return out


def _serialize_incident(db: Session, inc: Incident) -> Dict[str, Any]:
    return _serialize_incidents_batch(db, [inc])[0]


@app.get("/api/health")
def health() -> Dict[str, str]:
    return {"status": "ok", "service": "RescueGrid"}


@app.get("/api/health/models")
def health_models(refresh: bool = Query(default=False)) -> Dict[str, Any]:
    global _MODEL_HEALTH_CACHE, _MODEL_HEALTH_TS
    had_rate_limit = bool(
        _MODEL_HEALTH_CACHE
        and any("429" in (m.get("reason") or "") for m in (_MODEL_HEALTH_CACHE.get("models") or []))
    )
    stale_rate_limit = had_rate_limit and (_time.monotonic() - _MODEL_HEALTH_TS > 65.0)
    if refresh or _MODEL_HEALTH_CACHE is None or stale_rate_limit:
        _MODEL_HEALTH_CACHE = NexusClient().probe_models()
        _MODEL_HEALTH_TS = _time.monotonic()
    return _MODEL_HEALTH_CACHE


@app.get("/api/gazetteer")
def get_gazetteer() -> List[Dict[str, Any]]:
    return load_gazetteer()


# ---------------- Multimodal Report Intake ----------------

@app.post("/api/reports/text")
def intake_text_report(payload: TextReportIn, db: Session = Depends(get_db)) -> Dict[str, Any]:
    rep_id = f"rep_{uuid.uuid4().hex[:8]}"
    rep = Report(
        id=rep_id,
        received_at=payload.received_at or utcnow(),
        channel="text",
        raw_text=payload.raw_text,
        source_name=payload.source_name or "Field Reporter",
        source_contact=payload.source_contact,
        status="NEW",
    )
    db.add(rep)
    db.flush()

    inc = process_report(db, rep, actor="coordinator")
    evaluate_unfulfilled_needs(db, inc)
    detect_duplicates(db, actor="pipeline")
    db.commit()
    db.refresh(inc)
    return {"report": _serialize_report(rep), "incident": _serialize_incident(db, inc)}


@app.post("/api/reports/image")
async def intake_image_report(
    file: UploadFile = File(...),
    caption: str = Form(default=""),
    source_name: str = Form(default="Field Photo"),
    source_contact: str = Form(default=""),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty image upload")
    rel_path = _safe_save_upload(file.filename or "photo.png", content)

    rep_id = f"rep_{uuid.uuid4().hex[:8]}"
    rep = Report(
        id=rep_id,
        received_at=utcnow(),
        channel="image",
        raw_text=caption,
        media_path=rel_path,
        source_name=source_name,
        source_contact=source_contact or None,
        status="NEW",
    )
    db.add(rep)
    db.flush()

    inc = process_report(db, rep, actor="coordinator")
    evaluate_unfulfilled_needs(db, inc)
    detect_duplicates(db, actor="pipeline")
    db.commit()
    db.refresh(inc)
    return {"report": _serialize_report(rep), "incident": _serialize_incident(db, inc)}


@app.post("/api/reports/voice")
async def intake_voice_report(
    file: UploadFile = File(...),
    transcript: str = Form(default=""),
    source_name: str = Form(default="Voice Caller"),
    source_contact: str = Form(default=""),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty audio upload")
    rel_path = _safe_save_upload(file.filename or "voice.wav", content)

    rep_id = f"rep_{uuid.uuid4().hex[:8]}"
    rep = Report(
        id=rep_id,
        received_at=utcnow(),
        channel="voice",
        raw_text="",
        media_path=rel_path,
        transcript=transcript.strip() or None,
        source_name=source_name,
        source_contact=source_contact or None,
        status="NEW",
    )
    db.add(rep)
    db.flush()

    inc = process_report(db, rep, actor="coordinator")
    evaluate_unfulfilled_needs(db, inc)
    detect_duplicates(db, actor="pipeline")
    db.commit()
    db.refresh(inc)
    return {"report": _serialize_report(rep), "incident": _serialize_incident(db, inc)}


@app.post("/api/reports/bulk")
async def intake_bulk_reports(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Accept a ZIP archive (manifest.csv or reports.json + media) or standalone CSV manifest."""
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="Empty bulk upload")
    if len(content) > _MAX_BULK_BYTES:
        raise HTTPException(status_code=413, detail="Bulk upload exceeds 50 MB limit")

    fname = (file.filename or "").lower()
    records: List[Dict[str, Any]] = []
    media_map: Dict[str, str] = {}

    try:
        if fname.endswith(".zip") or zipfile.is_zipfile(io.BytesIO(content)):
            with zipfile.ZipFile(io.BytesIO(content)) as zf:
                for member in zf.infolist():
                    if member.is_dir():
                        continue
                    base = Path(member.filename).name
                    if base.startswith(".") or ".." in Path(member.filename).parts:
                        continue
                    data = zf.read(member.filename)
                    if base.lower() == "reports.json":
                        loaded = json.loads(data.decode("utf-8"))
                        if not isinstance(loaded, list):
                            raise ValueError("reports.json must contain a JSON array")
                        records.extend(loaded)
                    elif base.lower().endswith(".csv"):
                        reader = csv.DictReader(io.StringIO(data.decode("utf-8")))
                        records.extend(list(reader))
                    else:
                        saved = _safe_save_upload(base, data)
                        media_map[base] = saved
                        media_map[member.filename] = saved
        elif fname.endswith(".csv"):
            reader = csv.DictReader(io.StringIO(content.decode("utf-8")))
            records.extend(list(reader))
        elif fname.endswith(".json"):
            loaded = json.loads(content.decode("utf-8"))
            if not isinstance(loaded, list):
                raise ValueError("JSON manifest must contain an array of reports")
            records.extend(loaded)
        else:
            raise HTTPException(status_code=400, detail="Upload must be a .zip, .csv, or .json manifest")
    except HTTPException:
        raise
    except (zipfile.BadZipFile, UnicodeDecodeError, json.JSONDecodeError, csv.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail=f"Malformed bulk manifest: {exc}")

    created_ids: List[str] = []
    for row in records:
        rep_id = row.get("id") or f"rep_{uuid.uuid4().hex[:8]}"
        if db.query(Report).filter(Report.id == rep_id).first():
            rep_id = f"{rep_id}_{uuid.uuid4().hex[:4]}"
        raw_media = row.get("media_path") or row.get("media_file")
        resolved_media = media_map.get(str(raw_media), raw_media) if raw_media else None
        rec_raw = row.get("received_at")
        try:
            rec_dt = datetime.fromisoformat(rec_raw.replace("Z", "+00:00")) if rec_raw else utcnow()
        except ValueError:
            raise HTTPException(status_code=400, detail=f"Invalid received_at timestamp: {rec_raw}")

        rep = Report(
            id=rep_id,
            received_at=rec_dt,
            channel=row.get("channel") or "text",
            raw_text=row.get("raw_text") or "",
            media_path=resolved_media,
            transcript=row.get("transcript") or None,
            source_name=row.get("source_name") or "Bulk Manifest",
            source_contact=row.get("source_contact") or None,
            status="NEW",
        )
        db.add(rep)
        db.flush()
        inc = process_report(db, rep, actor="bulk_upload")
        evaluate_unfulfilled_needs(db, inc)
        created_ids.append(inc.id)

    dups = detect_duplicates(db, actor="bulk_upload")
    db.commit()
    return {
        "reports_ingested": len(records),
        "incidents_created": created_ids,
        "duplicate_candidates_found": len(dups),
    }


@app.post("/api/reports/{report_id}/manual-review")
def submit_manual_review(
    report_id: str,
    payload: ManualReportReviewIn,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Fallback manual annotation form when AI vision/STT/normalization is unavailable."""
    rep = db.query(Report).filter(Report.id == report_id).first()
    if not rep:
        raise HTTPException(status_code=404, detail="Report not found")

    if payload.transcript is not None:
        rep.transcript = payload.transcript
    rep.status = "NORMALIZED"

    inc = db.query(Incident).filter(Incident.id == f"inc_{rep.id}").first()
    if not inc:
        # Look up any incident containing this report
        for cand_inc in db.query(Incident).filter(Incident.status != "MERGED").all():
            if rep.id in (cand_inc.report_ids or []):
                inc = cand_inc
                break

    if inc:
        if payload.ward is not None:
            inc.ward = payload.ward
        if payload.landmark is not None:
            inc.landmark = payload.landmark
        if payload.location_text is not None:
            inc.location_text = payload.location_text
        if payload.affected_count is not None:
            inc.affected_count = payload.affected_count
            inc.affected_count_known = True
        if payload.vulnerable_groups:
            inc.vulnerable_groups = list(dict.fromkeys((inc.vulnerable_groups or []) + payload.vulnerable_groups))
        if payload.needs:
            inc.needs = list(dict.fromkeys((inc.needs or []) + payload.needs))
        if payload.hazard_indicators:
            inc.hazard_indicators = list(dict.fromkeys((inc.hazard_indicators or []) + payload.hazard_indicators))
        if payload.life_threat is True:
            inc.life_threat = True  # Never downgraded automatically

        # Re-resolve gazetteer if ward/location updated
        from backend.services.gazetteer import resolve_location

        gm = resolve_location(
            raw_text=f"{inc.ward or ''} {inc.landmark or ''} {inc.location_text or ''}",
            location_text=inc.location_text,
            ward=inc.ward,
            landmark=inc.landmark,
        )
        if gm:
            inc.lat = gm.lat
            inc.lng = gm.lng
            inc.ward = gm.ward
            inc.landmark = gm.name
            inc.location_confidence = gm.confidence
            inc.flags = [f for f in (inc.flags or []) if f != "LOCATION_UNCLEAR"]

        inc.flags = [
            f
            for f in (inc.flags or [])
            if f not in ("NEEDS_MANUAL_REVIEW", "TRANSCRIPTION_UNAVAILABLE", "VISION_UNAVAILABLE")
            and (f != "COUNT_UNKNOWN" or not inc.affected_count_known)
        ]
        if payload.notes:
            ev = list(inc.urgency_evidence or [])
            ev.append({"field": "coordinator_review", "quote": payload.notes, "source_report_id": rep.id})
            inc.urgency_evidence = ev
            inc.summary = f"{inc.summary} | Note: {payload.notes}"

        s, t, b = compute_priority(inc, now=inc.last_updated_at)
        inc.priority_score = s
        inc.priority_tier = t
        inc.priority_breakdown = b
        evaluate_unfulfilled_needs(db, inc)

    record_audit(
        db,
        actor=payload.coordinator_name,
        action_type="MANUAL_REPORT_REVIEW",
        entity_type="report",
        entity_id=rep.id,
        output_summary="Coordinator completed manual fallback review",
    )
    detect_duplicates(db, actor=payload.coordinator_name)
    db.commit()
    return {"status": "ok", "incident": _serialize_incident(db, inc) if inc else None}


# ---------------- Demo Seed / Replay / Reset ----------------

@app.post("/api/demo/seed-reports")
def demo_seed_reports(
    limit: Optional[int] = Query(default=None),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    return ingest_synthetic_reports(db, limit=limit, actor="demo_seed")


@app.post("/api/demo/replay-next")
def demo_replay_next(db: Session = Depends(get_db)) -> Dict[str, Any]:
    return ingest_synthetic_reports(db, limit=1, actor="live_replay")


@app.post("/api/demo/reset")
def demo_reset(db: Session = Depends(get_db)) -> Dict[str, Any]:
    return reset_database(db, actor="coordinator")


# ---------------- Incidents ----------------

@app.get("/api/incidents")
def list_incidents(db: Session = Depends(get_db)) -> List[Dict[str, Any]]:
    rows = db.query(Incident).filter(Incident.status != "MERGED").all()
    rows.sort(key=stable_incident_sort_key)
    return _serialize_incidents_batch(db, rows)


@app.get("/api/incidents/{incident_id}")
def get_incident(incident_id: str, db: Session = Depends(get_db)) -> Dict[str, Any]:
    inc = db.query(Incident).filter(Incident.id == incident_id, Incident.status != "MERGED").first()
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")
    return _serialize_incident(db, inc)


@app.post("/api/incidents/{incident_id}/location")
def update_incident_location(
    incident_id: str,
    payload: ManualLocationUpdate,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    """Coordinator manually verifies/assigns coordinates (Invariant #3)."""
    inc = db.query(Incident).filter(Incident.id == incident_id, Incident.status != "MERGED").first()
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")

    inc.lat = payload.lat
    inc.lng = payload.lng
    if payload.ward is not None:
        inc.ward = payload.ward
    if payload.landmark is not None:
        inc.landmark = payload.landmark
    if payload.location_text is not None:
        inc.location_text = payload.location_text
    inc.location_confidence = "EXACT"
    inc.flags = [f for f in (inc.flags or []) if f != "LOCATION_UNCLEAR"]
    inc.last_updated_at = utcnow()

    evaluate_unfulfilled_needs(db, inc)
    record_audit(
        db,
        actor=payload.coordinator_name,
        action_type="LOCATION_VERIFIED_BY_COORDINATOR",
        entity_type="incident",
        entity_id=inc.id,
        output_summary=f"Set coordinates ({payload.lat:.4f}, {payload.lng:.4f}) for {inc.id}",
    )
    db.commit()
    return _serialize_incident(db, inc)


@app.post("/api/incidents/{incident_id}/resolve")
def resolve_incident(
    incident_id: str,
    payload: IncidentResolveIn,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    inc = db.query(Incident).filter(Incident.id == incident_id, Incident.status != "MERGED").first()
    if not inc:
        raise HTTPException(status_code=404, detail="Incident not found")

    inc.status = "RESOLVED"
    inc.unfulfilled_reason = None
    inc.flags = [f for f in (inc.flags or []) if f != "UNFULFILLED_NEED"]
    inc.last_updated_at = utcnow()

    # Complete any open assignments on this incident
    open_asgs = (
        db.query(Assignment)
        .filter(Assignment.incident_id == inc.id, Assignment.status.in_(["RECOMMENDED", "APPROVED"]))
        .all()
    )
    for asg in open_asgs:
        asg.status = "COMPLETED"
        asg.active_resource_lock = None
        res = db.query(Resource).filter(Resource.id == asg.resource_id).first()
        if res:
            res.status = "AVAILABLE"
            res.current_assignment_id = None

    # Dismiss pending preemption suggestions & duplicate candidates involving this resolved incident
    closed_asg_ids = [a.id for a in open_asgs]
    pending_sugs = (
        db.query(ReassignmentSuggestion)
        .filter(ReassignmentSuggestion.status == "PENDING")
        .all()
    )
    for sug in pending_sugs:
        if sug.target_incident_id == inc.id or sug.release_assignment_id in closed_asg_ids:
            sug.status = "REJECTED"
            sug.decided_by = payload.coordinator_name
            sug.decided_at = utcnow()

    pending_dups = (
        db.query(DuplicateCandidate)
        .filter(
            DuplicateCandidate.status == "PENDING",
            (DuplicateCandidate.incident_a == inc.id) | (DuplicateCandidate.incident_b == inc.id),
        )
        .all()
    )
    for cand in pending_dups:
        cand.status = "REJECTED"
        cand.decided_by = payload.coordinator_name
        cand.decided_at = utcnow()
    if pending_dups:
        inc.flags = [f for f in (inc.flags or []) if f != "DUPLICATE_PENDING"]

    record_audit(
        db,
        actor=payload.coordinator_name,
        action_type="INCIDENT_RESOLVED",
        entity_type="incident",
        entity_id=inc.id,
        output_summary=payload.resolution_note or f"Resolved {inc.id}",
    )
    db.commit()
    return _serialize_incident(db, inc)


# ---------------- Duplicates ----------------

@app.get("/api/duplicates")
def list_duplicates(db: Session = Depends(get_db)) -> List[Dict[str, Any]]:
    cands = db.query(DuplicateCandidate).order_by(DuplicateCandidate.rule_score.desc()).all()
    inc_ids = {c.incident_a for c in cands} | {c.incident_b for c in cands}
    inc_map: Dict[str, Dict[str, Any]] = {}
    if inc_ids:
        inc_rows = db.query(Incident).filter(Incident.id.in_(inc_ids)).all()
        for item in _serialize_incidents_batch(db, inc_rows):
            inc_map[item["id"]] = item

    out = []
    for c in cands:
        out.append(
            {
                "id": c.id,
                "incident_a": c.incident_a,
                "incident_b": c.incident_b,
                "rule_score": c.rule_score,
                "semantic_score": c.semantic_score,
                "reasons": c.reasons or [],
                "llm_reasoning": c.llm_reasoning,
                "status": c.status,
                "decided_by": c.decided_by,
                "decided_at": c.decided_at.isoformat() if c.decided_at else None,
                "incident_a_detail": inc_map.get(c.incident_a),
                "incident_b_detail": inc_map.get(c.incident_b),
            }
        )
    return out


@app.post("/api/duplicates/scan")
def scan_duplicates(db: Session = Depends(get_db)) -> Dict[str, Any]:
    created = detect_duplicates(db, actor="coordinator")
    db.commit()
    return {"created_count": len(created), "candidate_ids": [c.id for c in created]}


@app.post("/api/duplicates/{candidate_id}/confirm")
def api_confirm_duplicate(
    candidate_id: str,
    payload: DuplicateDecisionIn,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        res = confirm_duplicate(db, candidate_id, payload.coordinator_name)
        db.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/duplicates/{candidate_id}/reject")
def api_reject_duplicate(
    candidate_id: str,
    payload: DuplicateDecisionIn,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        cand = reject_duplicate(db, candidate_id, payload.coordinator_name)
        db.commit()
        return {"id": cand.id, "status": cand.status}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/incidents/{incident_id}/unmerge")
def api_unmerge_incident(
    incident_id: str,
    secondary_id: str = Query(...),
    coordinator_name: str = Query(default="Coordinator"),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    try:
        res = unmerge_incident(db, incident_id, secondary_id, coordinator_name)
        db.commit()
        return res
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


# ---------------- Resources, Matching & Dispatch ----------------

@app.get("/api/resources")
def list_resources(db: Session = Depends(get_db)) -> List[Dict[str, Any]]:
    rows = db.query(Resource).order_by(Resource.type.asc(), Resource.id.asc()).all()
    out = []
    for r in rows:
        asg = None
        if r.current_assignment_id:
            asg_row = db.query(Assignment).filter(Assignment.id == r.current_assignment_id).first()
            if asg_row:
                inc = db.query(Incident).filter(Incident.id == asg_row.incident_id).first()
                asg = _serialize_assignment(asg_row, r, inc)
        out.append(
            {
                "id": r.id,
                "type": r.type,
                "name": r.name,
                "capacity": r.capacity,
                "base_location": r.base_location,
                "lat": r.lat,
                "lng": r.lng,
                "status": r.status,
                "current_assignment_id": r.current_assignment_id,
                "current_assignment": asg,
            }
        )
    return out


@app.patch("/api/resources/{resource_id}/status")
def update_resource_status(
    resource_id: str,
    payload: ResourceStatusUpdateIn,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    res = db.query(Resource).filter(Resource.id == resource_id).first()
    if not res:
        raise HTTPException(status_code=404, detail="Resource not found")

    if res.current_assignment_id and payload.status in ("AVAILABLE", "MAINTENANCE", "UNAVAILABLE"):
        open_asg = (
            db.query(Assignment)
            .filter(Assignment.id == res.current_assignment_id, Assignment.status.in_(["RECOMMENDED", "APPROVED"]))
            .first()
        )
        if open_asg:
            raise HTTPException(
                status_code=409,
                detail="Release or complete the active assignment before manually changing resource status.",
            )

    prev = res.status
    res.status = payload.status
    record_audit(
        db,
        actor=payload.coordinator_name,
        action_type="RESOURCE_STATUS_UPDATED",
        entity_type="resource",
        entity_id=res.id,
        output_summary=f"{res.id} status changed {prev} -> {payload.status}",
    )
    db.commit()
    return {"id": res.id, "status": res.status}


@app.post("/api/match/run")
def api_run_matching(db: Session = Depends(get_db)) -> Dict[str, Any]:
    result = run_resource_matching(db, actor="coordinator")
    db.commit()
    return result


@app.get("/api/assignments")
def list_assignments(
    resource_id: Optional[str] = Query(default=None),
    status: Optional[str] = Query(default=None),
    db: Session = Depends(get_db),
) -> List[Dict[str, Any]]:
    q = db.query(Assignment, Resource, Incident).join(
        Resource, Assignment.resource_id == Resource.id
    ).join(Incident, Assignment.incident_id == Incident.id)
    if resource_id:
        q = q.filter(Assignment.resource_id == resource_id)
    if status:
        q = q.filter(Assignment.status == status)
    rows = q.order_by(Assignment.created_at.desc()).all()
    return [_serialize_assignment(a, r, inc) for a, r, inc in rows]


@app.post("/api/assignments/{assignment_id}/approve")
def api_approve_assignment(
    assignment_id: str,
    payload: ApprovalIn,
    auto_dispatch: bool = Query(default=True),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    asg = approve_assignment(db, assignment_id, payload.coordinator_name, auto_dispatch=auto_dispatch)
    db.commit()
    res = db.query(Resource).filter(Resource.id == asg.resource_id).first()
    inc = db.query(Incident).filter(Incident.id == asg.incident_id).first()
    return _serialize_assignment(asg, res, inc)


@app.post("/api/assignments/{assignment_id}/dispatch")
def api_dispatch_assignment(
    assignment_id: str,
    payload: ApprovalIn,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    asg = dispatch_assignment(db, assignment_id, payload.coordinator_name)
    db.commit()
    res = db.query(Resource).filter(Resource.id == asg.resource_id).first()
    inc = db.query(Incident).filter(Incident.id == asg.incident_id).first()
    return _serialize_assignment(asg, res, inc)


@app.post("/api/assignments/{assignment_id}/reject")
def api_reject_assignment(
    assignment_id: str,
    payload: ApprovalIn,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    asg = reject_assignment(db, assignment_id, payload.coordinator_name)
    db.commit()
    res = db.query(Resource).filter(Resource.id == asg.resource_id).first()
    inc = db.query(Incident).filter(Incident.id == asg.incident_id).first()
    return _serialize_assignment(asg, res, inc)


@app.post("/api/assignments/{assignment_id}/complete")
def api_complete_assignment(
    assignment_id: str,
    payload: ApprovalIn,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    asg = complete_assignment(db, assignment_id, payload.coordinator_name)
    db.commit()
    res = db.query(Resource).filter(Resource.id == asg.resource_id).first()
    inc = db.query(Incident).filter(Incident.id == asg.incident_id).first()
    return _serialize_assignment(asg, res, inc)


@app.get("/api/reassignment-suggestions")
def list_reassignment_suggestions(db: Session = Depends(get_db)) -> List[Dict[str, Any]]:
    rows = (
        db.query(ReassignmentSuggestion)
        .filter(ReassignmentSuggestion.status == "PENDING")
        .order_by(ReassignmentSuggestion.created_at.desc())
        .all()
    )
    return [
        {
            "id": s.id,
            "target_incident_id": s.target_incident_id,
            "release_assignment_id": s.release_assignment_id,
            "resource_id": s.resource_id,
            "trade_off_summary": s.trade_off_summary,
            "status": s.status,
            "created_at": s.created_at.isoformat() if s.created_at else None,
        }
        for s in rows
    ]


@app.post("/api/reassignment-suggestions/{suggestion_id}/approve")
def api_approve_reassignment(
    suggestion_id: str,
    payload: ApprovalIn,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    res = approve_reassignment_suggestion(db, suggestion_id, payload.coordinator_name)
    db.commit()
    return res


@app.post("/api/reassignment-suggestions/{suggestion_id}/reject")
def api_reject_reassignment(
    suggestion_id: str,
    payload: ApprovalIn,
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    sug = db.query(ReassignmentSuggestion).filter(ReassignmentSuggestion.id == suggestion_id).first()
    if not sug:
        raise HTTPException(status_code=404, detail="Suggestion not found")
    sug.status = "REJECTED"
    sug.decided_by = payload.coordinator_name
    sug.decided_at = utcnow()
    record_audit(
        db,
        actor=payload.coordinator_name,
        action_type="REASSIGNMENT_REJECTED",
        entity_type="reassignment_suggestion",
        entity_id=sug.id,
        output_summary=f"Rejected preemption suggestion {sug.id}",
    )
    db.commit()
    return {"id": sug.id, "status": sug.status}


# ---------------- Summaries & Audit Log ----------------

@app.get("/api/summary")
def get_situation_summary(
    handover: bool = Query(default=False),
    with_audio: bool = Query(default=False),
    db: Session = Depends(get_db),
) -> Dict[str, Any]:
    res = build_situation_summary(db, handover=handover, with_audio=with_audio)
    db.commit()
    return res


@app.get("/api/audit-log")
def get_audit_log(
    limit: int = Query(default=150, ge=1, le=500),
    db: Session = Depends(get_db),
) -> List[Dict[str, Any]]:
    rows = db.query(AuditLog).order_by(AuditLog.id.desc()).limit(limit).all()
    return [
        {
            "id": r.id,
            "timestamp": r.timestamp.isoformat() if r.timestamp else None,
            "actor": r.actor,
            "action_type": r.action_type,
            "entity_type": r.entity_type,
            "entity_id": r.entity_id,
            "model": r.model,
            "purpose": r.purpose,
            "input_hash": r.input_hash,
            "output_summary": r.output_summary,
            "details_json": r.details_json,
        }
        for r in rows
    ]
