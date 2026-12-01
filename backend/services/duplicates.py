"""Two-stage Duplicate Detection & Coordinator-Confirmed Merge/Unmerge.

Stage A (Deterministic Rules):
  Candidate pairs share ward OR landmark OR haversine distance < 300m,
  occur within a 90-minute window, AND have overlapping needs.

Stage B (Semantic):
  Uses `NEXUS_MODEL_EMBEDDINGS` cosine similarity when available (or local
  normalized token cosine similarity when Nexus embeddings is offline),
  plus optional `NEXUS_MODEL_DUPLICATE` LLM judgement.
  CRITICAL: Different verified wards >300m apart are NEVER paired (false-positive guard).
  Unclear-location reports can still be linked semantically, flagged `location unverified`.

SAFETY INVARIANT #7:
NEVER auto-merges. Outputs PENDING candidates requiring explicit coordinator confirmation.
"""
from __future__ import annotations

import math
import re
from collections import Counter
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from pydantic import ValidationError
from sqlalchemy.orm import Session

from backend.models import DuplicateCandidate, Incident, utcnow
from backend.nexus_client import NexusClient
from backend.schemas import DuplicateJudgementSchema
from backend.services.audit import record_audit
from backend.services.priority import compute_priority


def haversine_meters(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def _cosine(v1: List[float], v2: List[float]) -> float:
    dot = sum(a * b for a, b in zip(v1, v2))
    n1 = math.sqrt(sum(a * a for a in v1))
    n2 = math.sqrt(sum(b * b for b in v2))
    if n1 == 0 or n2 == 0:
        return 0.0
    return dot / (n1 * n2)


def _token_cosine(t1: str, t2: str) -> float:
    toks1 = Counter(re.findall(r"[a-z0-9]+", t1.lower()))
    toks2 = Counter(re.findall(r"[a-z0-9]+", t2.lower()))
    if not toks1 or not toks2:
        return 0.0
    common = set(toks1) & set(toks2)
    dot = sum(toks1[k] * toks2[k] for k in common)
    n1 = math.sqrt(sum(v * v for v in toks1.values()))
    n2 = math.sqrt(sum(v * v for v in toks2.values()))
    return dot / (n1 * n2) if n1 and n2 else 0.0


def _ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def _sync_duplicate_flags(db: Session) -> None:
    """Keep DUPLICATE_PENDING flags synced with PENDING DuplicateCandidate rows."""
    pending = db.query(DuplicateCandidate).filter(DuplicateCandidate.status == "PENDING").all()
    pending_ids = set()
    for c in pending:
        pending_ids.add(c.incident_a)
        pending_ids.add(c.incident_b)

    incidents = db.query(Incident).filter(Incident.status != "MERGED").all()
    for inc in incidents:
        flags = list(inc.flags or [])
        if inc.id in pending_ids:
            if "DUPLICATE_PENDING" not in flags:
                flags.append("DUPLICATE_PENDING")
        else:
            flags = [f for f in flags if f != "DUPLICATE_PENDING"]
        inc.flags = flags
    db.flush()


def detect_duplicates(
    db: Session,
    *,
    nexus_client: Optional[NexusClient] = None,
    actor: str = "pipeline",
) -> List[DuplicateCandidate]:
    """Run Stage A rules + Stage B semantic similarity across active incidents."""
    client = nexus_client or NexusClient()
    incidents = (
        db.query(Incident)
        .filter(Incident.status.notin_(["MERGED", "RESOLVED"]))
        .order_by(Incident.first_reported_at.asc(), Incident.id.asc())
        .all()
    )
    if len(incidents) < 2:
        return []

    # Pre-fetch embeddings in a single batch if Nexus embeddings model is configured
    summaries = [f"{inc.ward or ''} {inc.landmark or ''} {inc.summary}" for inc in incidents]
    embeddings: Optional[List[List[float]]] = None
    if client.is_configured:
        embeddings = client.embed_texts(summaries)
        if embeddings is not None:
            record_audit(
                db,
                actor=actor,
                action_type="AI_EMBEDDINGS_CALL",
                entity_type="duplicate_scan",
                model=client.settings.model_embeddings,
                purpose="duplicate_similarity",
                input_data=f"{len(summaries)} incident summaries",
                output_summary=f"Computed {len(embeddings)} embeddings",
            )

    existing_pairs = set()
    for c in db.query(DuplicateCandidate).all():
        existing_pairs.add(tuple(sorted((c.incident_a, c.incident_b))))

    created: List[DuplicateCandidate] = []

    for i in range(len(incidents)):
        for j in range(i + 1, len(incidents)):
            a, b = incidents[i], incidents[j]
            if a.id.startswith("inc_seed_") or b.id.startswith("inc_seed_"):
                continue
            pair_key = tuple(sorted((a.id, b.id)))
            if pair_key in existing_pairs:
                continue

            # Guard: two known different wards >300m apart cannot be duplicates (prevents Ward 3 vs Ward 14 trap)
            if a.ward and b.ward and a.ward != b.ward:
                if a.lat is not None and a.lng is not None and b.lat is not None and b.lng is not None:
                    if haversine_meters(a.lat, a.lng, b.lat, b.lng) >= 300.0:
                        continue
                else:
                    continue

            # Guard: two distinct specific landmarks in the same ward >300m apart
            if (
                a.landmark
                and b.landmark
                and a.landmark != b.landmark
                and a.lat is not None
                and b.lat is not None
                and haversine_meters(a.lat, a.lng, b.lat, b.lng) >= 300.0
            ):
                continue

            # 90-minute window check
            dt_min = abs((_ensure_utc(a.first_reported_at) - _ensure_utc(b.first_reported_at)).total_seconds()) / 60.0
            if dt_min > 90.0:
                continue

            # Overlapping needs check
            needs_a, needs_b = set(a.needs or []), set(b.needs or [])
            shared_needs = sorted(needs_a & needs_b)
            if not shared_needs:
                continue

            # Stage A: Rule match (same ward OR same landmark OR distance < 300m)
            reasons: List[str] = []
            rule_score = 0.0
            geo_match = False

            if a.ward and b.ward and a.ward == b.ward:
                geo_match = True
                rule_score += 0.40
                reasons.append(f"Same ward ({a.ward})")

            if a.landmark and b.landmark and a.landmark == b.landmark:
                geo_match = True
                rule_score += 0.25
                reasons.append(f"Same landmark ({a.landmark})")

            if a.lat is not None and a.lng is not None and b.lat is not None and b.lng is not None:
                dist_m = haversine_meters(a.lat, a.lng, b.lat, b.lng)
                if dist_m < 300.0:
                    geo_match = True
                    rule_score += 0.25
                    reasons.append(f"Within {int(dist_m)}m (<300m)")

            # Stage B: Semantic score
            if embeddings is not None:
                sem_score = round(float(_cosine(embeddings[i], embeddings[j])), 4)
            else:
                sem_score = round(float(_token_cosine(a.summary, b.summary)), 4)

            unclear_involved = (a.location_confidence == "UNCLEAR") or (b.location_confidence == "UNCLEAR")

            # Candidate qualification:
            # Either Stage A geo match + shared needs + time window
            # OR Stage B semantic link for unclear-location report above high threshold (flagged "location unverified")
            qualifies = False
            if geo_match:
                rule_score += min(0.20, 0.10 * len(shared_needs))
                rule_score += max(0.0, 0.15 * (1.0 - dt_min / 90.0))
                reasons.append(f"Overlapping needs ({', '.join(shared_needs)})")
                reasons.append(f"Within {int(dt_min)}m of each other (<=90m window)")
                if a.affected_count and b.affected_count and a.affected_count == b.affected_count:
                    rule_score += 0.10
                    reasons.append(f"Matching affected count ({a.affected_count})")
                qualifies = True
            elif unclear_involved and sem_score >= 0.62:
                rule_score = round(0.35 + 0.1 * len(shared_needs), 3)
                reasons.append(f"Semantic similarity ({sem_score:.2f}) with overlapping needs ({', '.join(shared_needs)})")
                reasons.append("location unverified")
                qualifies = True

            if not qualifies:
                continue

            llm_reasoning: Optional[str] = None
            if client.is_configured and (sem_score >= 0.65 or rule_score >= 0.55):
                raw_judge = client.judge_duplicate(
                    f"[{a.ward or 'Unclear'}] {a.summary} (needs={a.needs}, count={a.affected_count})",
                    f"[{b.ward or 'Unclear'}] {b.summary} (needs={b.needs}, count={b.affected_count})",
                )
                if raw_judge:
                    try:
                        parsed = DuplicateJudgementSchema.model_validate(raw_judge)
                        llm_reasoning = parsed.reasoning
                        record_audit(
                            db,
                            actor=actor,
                            action_type="AI_DUPLICATE_JUDGE",
                            entity_type="duplicate_candidate",
                            model=client.settings.model_duplicate,
                            purpose="duplicate_judgement",
                            input_data=f"{a.id}|{b.id}",
                            output_summary=f"same={parsed.same_incident} ({parsed.confidence:.2f}): {parsed.reasoning}",
                        )
                    except ValidationError:
                        llm_reasoning = None

            cand = DuplicateCandidate(
                id=f"dup_{a.id}_{b.id}",
                incident_a=a.id,
                incident_b=b.id,
                rule_score=round(min(1.0, rule_score), 3),
                semantic_score=sem_score,
                reasons=reasons,
                llm_reasoning=llm_reasoning,
                status="PENDING",
            )
            db.add(cand)
            created.append(cand)
            existing_pairs.add(pair_key)

    db.flush()
    _sync_duplicate_flags(db)
    return created


def confirm_duplicate(
    db: Session,
    candidate_id: str,
    coordinator_name: str,
) -> Dict[str, Any]:
    """Coordinator confirms a PENDING duplicate candidate -> merges incident_b into incident_a."""
    cand = db.query(DuplicateCandidate).filter(DuplicateCandidate.id == candidate_id).first()
    if not cand:
        raise ValueError(f"Duplicate candidate {candidate_id} not found")
    if cand.status != "PENDING":
        raise ValueError(f"Candidate {candidate_id} is already {cand.status}")

    inc_a = db.query(Incident).filter(Incident.id == cand.incident_a).first()
    inc_b = db.query(Incident).filter(Incident.id == cand.incident_b).first()
    if not inc_a or not inc_b:
        raise ValueError("Incident record missing for duplicate candidate")
    if inc_a.status == "MERGED" or inc_b.status == "MERGED":
        raise ValueError("One of the incidents is already merged")

    # Keep the higher-priority (or earlier) incident as primary
    primary, secondary = (inc_a, inc_b)
    if (inc_b.priority_score, not inc_a.life_threat) > (inc_a.priority_score, not inc_b.life_threat):
        primary, secondary = inc_b, inc_a

    # Snapshot both states before merge for full unmerge support
    snapshot = {
        "candidate_id": cand.id,
        "merged_at": utcnow().isoformat(),
        "merged_by": coordinator_name,
        "secondary_id": secondary.id,
        "primary_before": {
            "report_ids": list(primary.report_ids or []),
            "summary": primary.summary,
            "affected_count": primary.affected_count,
            "affected_count_known": primary.affected_count_known,
            "vulnerable_groups": list(primary.vulnerable_groups or []),
            "needs": list(primary.needs or []),
            "life_threat": bool(primary.life_threat),
            "hazard_indicators": list(primary.hazard_indicators or []),
            "urgency_evidence": list(primary.urgency_evidence or []),
            "no_water_hours": primary.no_water_hours,
            "first_reported_at": _ensure_utc(primary.first_reported_at).isoformat(),
            "last_updated_at": _ensure_utc(primary.last_updated_at).isoformat(),
            "flags": list(primary.flags or []),
        },
        "secondary_status_before": secondary.status,
    }

    # Merge fields
    primary.report_ids = list(dict.fromkeys((primary.report_ids or []) + (secondary.report_ids or [])))
    primary.needs = list(dict.fromkeys((primary.needs or []) + (secondary.needs or [])))
    primary.hazard_indicators = list(dict.fromkeys((primary.hazard_indicators or []) + (secondary.hazard_indicators or [])))
    primary.vulnerable_groups = list(dict.fromkeys((primary.vulnerable_groups or []) + (secondary.vulnerable_groups or [])))
    primary.urgency_evidence = list(primary.urgency_evidence or []) + list(secondary.urgency_evidence or [])

    # Max of known affected counts
    counts = [c for c in (primary.affected_count, secondary.affected_count) if c is not None]
    if counts:
        primary.affected_count = max(counts)
        primary.affected_count_known = True

    # Life threat = logical OR (never downgraded)
    primary.life_threat = bool(primary.life_threat) or bool(secondary.life_threat)

    hrs = [h for h in (primary.no_water_hours, secondary.no_water_hours) if h is not None]
    if hrs:
        primary.no_water_hours = max(hrs)

    primary.first_reported_at = min(_ensure_utc(primary.first_reported_at), _ensure_utc(secondary.first_reported_at))
    primary.last_updated_at = max(_ensure_utc(primary.last_updated_at), _ensure_utc(secondary.last_updated_at))

    # Location upgrade if primary was unclear and secondary had a gazetteer match
    if primary.location_confidence == "UNCLEAR" and secondary.location_confidence != "UNCLEAR":
        primary.lat = secondary.lat
        primary.lng = secondary.lng
        primary.ward = secondary.ward
        primary.landmark = secondary.landmark
        primary.location_text = secondary.location_text
        primary.location_confidence = secondary.location_confidence

    new_flags = [f for f in (primary.flags or []) if f != "COUNT_UNKNOWN" or not primary.affected_count_known]
    if primary.location_confidence != "UNCLEAR":
        new_flags = [f for f in new_flags if f != "LOCATION_UNCLEAR"]
    primary.flags = list(dict.fromkeys(new_flags))

    history = list(primary.merge_history or [])
    history.append(snapshot)
    primary.merge_history = history

    # Recompute deterministic priority (corroboration bonus increases!)
    score, tier, breakdown = compute_priority(primary, now=primary.last_updated_at)
    primary.priority_score = score
    primary.priority_tier = tier
    primary.priority_breakdown = breakdown

    # Mark secondary as MERGED and update candidate
    secondary.status = "MERGED"
    cand.status = "CONFIRMED_DUPLICATE"
    cand.decided_by = coordinator_name
    cand.decided_at = utcnow()

    # Re-point any other PENDING candidates referencing secondary to primary (or close self-loops)
    other_pending = (
        db.query(DuplicateCandidate)
        .filter(
            DuplicateCandidate.status == "PENDING",
            (DuplicateCandidate.incident_a == secondary.id) | (DuplicateCandidate.incident_b == secondary.id),
        )
        .all()
    )
    for op in other_pending:
        if op.incident_a == secondary.id:
            op.incident_a = primary.id
        if op.incident_b == secondary.id:
            op.incident_b = primary.id
        if op.incident_a == op.incident_b:
            op.status = "CONFIRMED_DUPLICATE"
            op.decided_by = coordinator_name
            op.decided_at = utcnow()

    db.flush()
    _sync_duplicate_flags(db)

    record_audit(
        db,
        actor=coordinator_name,
        action_type="DUPLICATE_CONFIRMED_MERGE",
        entity_type="incident",
        entity_id=primary.id,
        output_summary=f"Merged {secondary.id} into {primary.id} (candidate {cand.id}). New score={score} ({tier})",
        details={"candidate_id": cand.id, "primary_id": primary.id, "secondary_id": secondary.id},
    )
    return {"primary_id": primary.id, "secondary_id": secondary.id, "candidate_id": cand.id}


def reject_duplicate(
    db: Session,
    candidate_id: str,
    coordinator_name: str,
) -> DuplicateCandidate:
    cand = db.query(DuplicateCandidate).filter(DuplicateCandidate.id == candidate_id).first()
    if not cand:
        raise ValueError(f"Duplicate candidate {candidate_id} not found")
    cand.status = "REJECTED"
    cand.decided_by = coordinator_name
    cand.decided_at = utcnow()
    db.flush()
    _sync_duplicate_flags(db)
    record_audit(
        db,
        actor=coordinator_name,
        action_type="DUPLICATE_REJECTED",
        entity_type="duplicate_candidate",
        entity_id=cand.id,
        output_summary=f"Rejected duplicate link between {cand.incident_a} and {cand.incident_b}",
    )
    return cand


def unmerge_incident(
    db: Session,
    primary_id: str,
    secondary_id: str,
    coordinator_name: str,
) -> Dict[str, Any]:
    """Undo a previously confirmed duplicate merge cleanly."""
    primary = db.query(Incident).filter(Incident.id == primary_id).first()
    secondary = db.query(Incident).filter(Incident.id == secondary_id).first()
    if not primary or not secondary:
        raise ValueError("Incident not found for unmerge")

    history = list(primary.merge_history or [])
    snap_idx = None
    for idx in range(len(history) - 1, -1, -1):
        if history[idx].get("secondary_id") == secondary_id:
            snap_idx = idx
            break
    if snap_idx is None:
        raise ValueError(f"No merge record found for {secondary_id} inside {primary_id}")

    snap = history.pop(snap_idx)
    before = snap["primary_before"]

    primary.report_ids = before["report_ids"]
    primary.summary = before["summary"]
    primary.affected_count = before["affected_count"]
    primary.affected_count_known = before["affected_count_known"]
    primary.vulnerable_groups = before["vulnerable_groups"]
    primary.needs = before["needs"]
    primary.life_threat = before["life_threat"]
    primary.hazard_indicators = before["hazard_indicators"]
    primary.urgency_evidence = before["urgency_evidence"]
    primary.no_water_hours = before["no_water_hours"]
    primary.first_reported_at = datetime.fromisoformat(before["first_reported_at"])
    primary.last_updated_at = datetime.fromisoformat(before["last_updated_at"])
    primary.flags = before["flags"]
    primary.merge_history = history

    secondary.status = snap.get("secondary_status_before", "NEW")

    for inc in (primary, secondary):
        s, t, b = compute_priority(inc, now=inc.last_updated_at)
        inc.priority_score = s
        inc.priority_tier = t
        inc.priority_breakdown = b

    cand = db.query(DuplicateCandidate).filter(DuplicateCandidate.id == snap["candidate_id"]).first()
    if cand:
        cand.status = "REJECTED"
        cand.decided_by = coordinator_name
        cand.decided_at = utcnow()

    db.flush()
    _sync_duplicate_flags(db)

    record_audit(
        db,
        actor=coordinator_name,
        action_type="DUPLICATE_UNMERGED",
        entity_type="incident",
        entity_id=primary.id,
        output_summary=f"Unmerged {secondary.id} from {primary.id}",
        details={"primary_id": primary.id, "secondary_id": secondary.id},
    )
    return {"primary_id": primary.id, "restored_id": secondary.id}
