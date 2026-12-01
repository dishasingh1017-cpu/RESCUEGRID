"""Situation Summary & Shift-Handover generator (with optional TTS audio)."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from sqlalchemy.orm import Session

from backend.models import Assignment, DuplicateCandidate, Incident, Report, Resource, utcnow
from backend.nexus_client import NexusClient
from backend.services.audit import record_audit


def _ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def build_situation_summary(
    db: Session,
    *,
    handover: bool = False,
    with_audio: bool = False,
    nexus_client: Optional[NexusClient] = None,
    actor: str = "coordinator",
) -> Dict[str, Any]:
    client = nexus_client or NexusClient()

    incidents = db.query(Incident).filter(Incident.status != "MERGED").all()
    resources = db.query(Resource).all()
    pending_dups = db.query(DuplicateCandidate).filter(DuplicateCandidate.status == "PENDING").count()
    open_assignments = db.query(Assignment).filter(Assignment.status.in_(["RECOMMENDED", "APPROVED"])).all()

    tier_counts = {"P1-CRITICAL": 0, "P2-HIGH": 0, "P3-MEDIUM": 0, "P4-LOW": 0}
    unfulfilled: List[Dict[str, Any]] = []
    unlocated: List[Dict[str, Any]] = []

    for inc in incidents:
        if inc.status == "RESOLVED":
            continue
        tier_counts[inc.priority_tier] = tier_counts.get(inc.priority_tier, 0) + 1
        flags = inc.flags or []
        if "UNFULFILLED_NEED" in flags:
            unfulfilled.append(
                {
                    "id": inc.id,
                    "tier": inc.priority_tier,
                    "location": inc.ward or inc.location_text,
                    "reason": inc.unfulfilled_reason,
                }
            )
        if inc.location_confidence == "UNCLEAR":
            unlocated.append(
                {
                    "id": inc.id,
                    "tier": inc.priority_tier,
                    "location_text": inc.location_text,
                    "summary": inc.summary[:100],
                }
            )

    res_stats: Dict[str, Dict[str, int]] = {}
    for r in resources:
        bucket = res_stats.setdefault(r.type, {"total": 0, "available": 0, "reserved": 0, "dispatched": 0, "unavailable": 0})
        bucket["total"] += 1
        if r.status == "AVAILABLE":
            bucket["available"] += 1
        elif r.status == "RESERVED":
            bucket["reserved"] += 1
        elif r.status == "DISPATCHED":
            bucket["dispatched"] += 1
        else:
            bucket["unavailable"] += 1

    # 24-hour incoming P1/P2/P3 report trends from real DB reports joined to incident tier
    report_to_tier: Dict[str, str] = {}
    for inc in incidents:
        for rid in (inc.report_ids or []):
            report_to_tier[rid] = inc.priority_tier

    reports = db.query(Report).all()
    dated_reports = [_ensure_utc(r.received_at) for r in reports if r.received_at is not None]
    anchor_dt = max(dated_reports) if dated_reports else _ensure_utc(utcnow())
    anchor_hour = anchor_dt.replace(minute=0, second=0, microsecond=0)
    start_hour = anchor_hour - timedelta(hours=23)

    trends_24h: List[Dict[str, Any]] = []
    for h_offset in range(24):
        b_dt = start_hour + timedelta(hours=h_offset)
        trends_24h.append(
            {
                "hour": b_dt.strftime("%H:%M"),
                "timestamp": b_dt.isoformat(),
                "P1": 0,
                "P2": 0,
                "P3": 0,
                "total": 0,
            }
        )

    for r in reports:
        if r.received_at is None:
            continue
        r_hour = _ensure_utc(r.received_at).replace(minute=0, second=0, microsecond=0)
        idx = int((r_hour - start_hour).total_seconds() // 3600)
        if 0 <= idx < 24:
            tier = report_to_tier.get(r.id, "")
            if tier == "P1-CRITICAL":
                trends_24h[idx]["P1"] += 1
            elif tier == "P2-HIGH":
                trends_24h[idx]["P2"] += 1
            elif tier == "P3-MEDIUM":
                trends_24h[idx]["P3"] += 1
            trends_24h[idx]["total"] = trends_24h[idx]["P1"] + trends_24h[idx]["P2"] + trends_24h[idx]["P3"]

    trends_window_label = (
        f"24h ending {anchor_hour.strftime('%b %d %H:%M UTC')}"
        if dated_reports
        else "Last 24h (no incoming reports yet)"
    )

    metrics = {
        "active_incidents": sum(tier_counts.values()),
        "resolved_incidents": sum(1 for i in incidents if i.status == "RESOLVED"),
        "tiers": tier_counts,
        "unfulfilled_count": len(unfulfilled),
        "unfulfilled_incidents": unfulfilled,
        "unlocated_count": len(unlocated),
        "unlocated_incidents": unlocated,
        "pending_duplicates": pending_dups,
        "recommended_assignments": sum(1 for a in open_assignments if a.status == "RECOMMENDED"),
        "approved_dispatched": sum(1 for a in open_assignments if a.status == "APPROVED"),
        "resources": res_stats,
        "trends_24h": trends_24h,
        "trends_window_label": trends_window_label,
    }

    mode_label = "Shift Handover Briefing" if handover else "Current Situation Summary"
    deterministic_prose = (
        f"{mode_label}: {metrics['active_incidents']} active incidents "
        f"(P1-CRITICAL: {tier_counts['P1-CRITICAL']}, P2-HIGH: {tier_counts['P2-HIGH']}, "
        f"P3-MEDIUM: {tier_counts['P3-MEDIUM']}, P4-LOW: {tier_counts['P4-LOW']}). "
        f"Unfulfilled resource needs: {len(unfulfilled)}. "
        f"Unclear-location incidents awaiting verification: {len(unlocated)}. "
        f"Pending duplicate reviews: {pending_dups}. "
        f"Active dispatches approved: {metrics['approved_dispatched']}, "
        f"awaiting coordinator approval: {metrics['recommended_assignments']}."
    )
    if unfulfilled:
        top_unf = "; ".join(f"{u['id']} ({u['tier']} at {u['location']}: {u['reason']})" for u in unfulfilled[:4])
        deterministic_prose += f" CRITICAL ALERTS: {top_unf}."

    narrative = deterministic_prose
    ai_generated = False
    if client.is_configured:
        prompt = (
            f"Write a concise, factual {mode_label.lower()} for an emergency control room coordinator "
            f"using ONLY the verified metrics below. Highlight unfulfilled P1 incidents, unclear locations, "
            f"pending duplicate confirmations, and resource bottlenecks.\n\nMetrics:\n{metrics}"
        )
        ai_text = client.generate_text_summary(prompt, max_tokens=450)
        if ai_text:
            narrative = ai_text.strip()
            ai_generated = True
            record_audit(
                db,
                actor=actor,
                action_type="AI_SITUATION_SUMMARY",
                entity_type="summary",
                model=client.settings.model_summary,
                purpose="shift_handover" if handover else "situation_summary",
                input_data=metrics,
                output_summary=narrative[:240],
            )

    audio_url: Optional[str] = None
    if with_audio:
        audio_bytes = client.synthesize_speech(narrative)
        if audio_bytes:
            client.settings.media_dir.mkdir(parents=True, exist_ok=True)
            ext = "wav" if audio_bytes[:4] == b"RIFF" else "mp3"
            stem = "handover_latest" if handover else "summary_latest"
            fname = f"{stem}.{ext}"
            out_path = client.settings.media_dir / fname
            out_path.write_bytes(audio_bytes)
            audio_url = f"/media/{fname}"
            record_audit(
                db,
                actor=actor,
                action_type="AI_TTS_CALL",
                entity_type="summary",
                model=client.settings.model_tts,
                purpose="summary_audio",
                input_data=narrative,
                output_summary=f"Generated {audio_url}",
            )

    return {
        "mode": "handover" if handover else "situation",
        "ai_generated": ai_generated,
        "model_summary": client.settings.model_summary,
        "model_tts": client.settings.model_tts,
        "narrative": narrative,
        "audio_url": audio_url,
        "audio_available": audio_url is not None,
        "metrics": metrics,
    }
