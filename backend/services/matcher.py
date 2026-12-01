"""Deterministic rule-based Resource Matching engine.

Mapping:
  rescue / evacuation -> boat
  drinking_water      -> water_tanker
  medical             -> medical_team

SAFETY INVARIANTS ENFORCED HERE:
- #1: Matching creates RECOMMENDED assignments only (never auto-dispatches).
- #4: One resource -> at most one open incident (enforced transactionally AND
      via SQLite UNIQUE constraint on assignments.active_resource_lock).
- #5: UNCLEAR locations cannot be auto-matched (flagged LOCATION_UNCLEAR).
- #6: When 0 resources are available, creates UNFULFILLED_NEED flag + reason
      immediately (never silently queues; never assigns UNAVAILABLE/MAINTENANCE).
- Preemption: NEVER auto-reassigns. Emits ReassignmentSuggestion requiring
  explicit coordinator approval.
"""
from __future__ import annotations

import math
import threading
import uuid
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from backend.models import (
    Assignment,
    Incident,
    ReassignmentSuggestion,
    Resource,
    utcnow,
)
from backend.nexus_client import NexusClient
from backend.services.audit import record_audit
from backend.services.priority import stable_incident_sort_key

_MATCH_LOCK = threading.Lock()


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.atan2(math.sqrt(a), math.sqrt(1 - a))


def required_resource_types(needs: List[str]) -> List[str]:
    types: List[str] = []
    need_set = set(needs or [])
    if "rescue" in need_set or "evacuation" in need_set:
        types.append("boat")
    if "drinking_water" in need_set:
        types.append("water_tanker")
    if "medical" in need_set:
        types.append("medical_team")
    return types


def _deterministic_rationale(
    incident: Incident,
    resource: Resource,
    dist_km: float,
    assumptions: List[str],
) -> str:
    quotes = [e.get("quote", "") for e in (incident.urgency_evidence or [])[:2] if e.get("quote")]
    quote_str = "; ".join(f'"{q}"' for q in quotes) if quotes else "direct incident report"
    gap_str = f" Caveats: {', '.join(assumptions)}." if assumptions else ""
    return (
        f"Assigned {resource.name} ({resource.type}, capacity {resource.capacity}) to {incident.ward or incident.location_text} "
        f"at {dist_km:.2f} km from {resource.base_location}. Priority {incident.priority_tier} (score {incident.priority_score}). "
        f"Evidence: {quote_str}.{gap_str}"
    )


def evaluate_unfulfilled_needs(db: Session, incident: Incident) -> None:
    """Update UNFULFILLED_NEED flag/reason on an incident when required resources are unavailable."""
    req_types = required_resource_types(incident.needs or [])
    if not req_types:
        return

    open_assignments = (
        db.query(Assignment, Resource)
        .join(Resource, Assignment.resource_id == Resource.id)
        .filter(
            Assignment.incident_id == incident.id,
            Assignment.status.in_(["RECOMMENDED", "APPROVED"]),
        )
        .all()
    )
    covered_types = {res.type for _, res in open_assignments}

    missing_reasons: List[str] = []
    for rtype in req_types:
        if rtype in covered_types:
            continue
        total_of_type = db.query(Resource).filter(Resource.type == rtype).count()
        avail_of_type = db.query(Resource).filter(Resource.type == rtype, Resource.status == "AVAILABLE").count()
        if avail_of_type == 0:
            label = rtype.replace("_", " ") + "s"
            missing_reasons.append(f"0 of {total_of_type} {label} available")

    flags = list(incident.flags or [])
    if missing_reasons:
        if "UNFULFILLED_NEED" not in flags:
            flags.append("UNFULFILLED_NEED")
        incident.unfulfilled_reason = "; ".join(missing_reasons)
    else:
        flags = [f for f in flags if f != "UNFULFILLED_NEED"]
        incident.unfulfilled_reason = None
    incident.flags = flags


def _maybe_create_reassignment_suggestion(
    db: Session,
    target_incident: Incident,
    rtype: str,
) -> Optional[ReassignmentSuggestion]:
    """If a P1 incident lacks a resource, suggest releasing a lower-priority assignment (requires approval)."""
    if target_incident.priority_tier != "P1-CRITICAL":
        return None

    existing = (
        db.query(ReassignmentSuggestion)
        .filter(
            ReassignmentSuggestion.target_incident_id == target_incident.id,
            ReassignmentSuggestion.status == "PENDING",
        )
        .first()
    )
    if existing:
        return existing

    # Find open assignments for this resource type on lower-priority incidents
    candidates = (
        db.query(Assignment, Resource, Incident)
        .join(Resource, Assignment.resource_id == Resource.id)
        .join(Incident, Assignment.incident_id == Incident.id)
        .filter(
            Resource.type == rtype,
            Assignment.status.in_(["RECOMMENDED", "APPROVED"]),
            Incident.id != target_incident.id,
        )
        .all()
    )
    # Only suggest releasing from non-P1 or lower-score incidents
    releasable = [
        (asg, res, inc)
        for asg, res, inc in candidates
        if (inc.priority_tier != "P1-CRITICAL") or (inc.priority_score < target_incident.priority_score)
    ]
    if not releasable:
        return None

    # Pick lowest priority incident first
    releasable.sort(key=lambda tup: (tup[2].priority_tier == "P1-CRITICAL", tup[2].priority_score))
    rel_asg, rel_res, rel_inc = releasable[0]

    summary = (
        f"Suggest releasing {rel_res.name} from {rel_inc.id} ({rel_inc.priority_tier}, score {rel_inc.priority_score}, "
        f"{rel_inc.ward or rel_inc.location_text}) to cover unfulfilled {target_incident.priority_tier} incident "
        f"{target_incident.id} ({target_incident.ward or target_incident.location_text}). "
        f"Trade-off: {rel_inc.id} ({rel_inc.summary[:80]}) will become unfulfilled until another {rtype} frees up."
    )
    sug = ReassignmentSuggestion(
        id=f"reass_{uuid.uuid4().hex[:10]}",
        target_incident_id=target_incident.id,
        release_assignment_id=rel_asg.id,
        resource_id=rel_res.id,
        trade_off_summary=summary,
        status="PENDING",
    )
    db.add(sug)
    db.flush()
    return sug


def run_resource_matching(
    db: Session,
    *,
    nexus_client: Optional[NexusClient] = None,
    actor: str = "matcher",
) -> Dict[str, Any]:
    """Match active located incidents in deterministic priority order to AVAILABLE resources."""
    with _MATCH_LOCK:
        return _run_resource_matching_locked(db, nexus_client=nexus_client, actor=actor)


def _run_resource_matching_locked(
    db: Session,
    *,
    nexus_client: Optional[NexusClient] = None,
    actor: str = "matcher",
) -> Dict[str, Any]:
    client = nexus_client or NexusClient()

    active_incidents = (
        db.query(Incident)
        .filter(Incident.status.notin_(["RESOLVED", "MERGED"]))
        .all()
    )
    active_incidents.sort(key=stable_incident_sort_key)

    created_assignments: List[str] = []
    unlocated_skipped: List[str] = []
    unfulfilled_incidents: List[Dict[str, Any]] = []
    suggestions_created: List[str] = []

    for inc in active_incidents:
        req_types = required_resource_types(inc.needs or [])
        if not req_types:
            continue

        # Invariant #5: UNCLEAR locations cannot be auto-matched
        if inc.location_confidence == "UNCLEAR" or inc.lat is None or inc.lng is None:
            flags = list(inc.flags or [])
            if "LOCATION_UNCLEAR" not in flags:
                flags.append("LOCATION_UNCLEAR")
            inc.flags = flags
            unlocated_skipped.append(inc.id)
            continue

        # Already covered resource types for this incident
        existing_open = (
            db.query(Assignment, Resource)
            .join(Resource, Assignment.resource_id == Resource.id)
            .filter(
                Assignment.incident_id == inc.id,
                Assignment.status.in_(["RECOMMENDED", "APPROVED"]),
            )
            .all()
        )
        covered_types = {res.type for _, res in existing_open}

        for rtype in req_types:
            if rtype in covered_types:
                continue

            avail_resources = (
                db.query(Resource)
                .filter(Resource.type == rtype, Resource.status == "AVAILABLE")
                .all()
            )
            if not avail_resources:
                # Never silently queue; explicitly flag UNFULFILLED_NEED
                evaluate_unfulfilled_needs(db, inc)
                unfulfilled_incidents.append(
                    {
                        "incident_id": inc.id,
                        "priority_tier": inc.priority_tier,
                        "resource_type": rtype,
                        "reason": inc.unfulfilled_reason,
                    }
                )
                sug = _maybe_create_reassignment_suggestion(db, inc, rtype)
                if sug:
                    suggestions_created.append(sug.id)
                continue

            # Rank by: distance asc, capacity fit (sufficient >= affected_count first), lowest id
            affected = inc.affected_count if inc.affected_count_known and inc.affected_count else 1

            def _cand_key(res: Resource) -> Tuple[float, int, str]:
                dist = haversine_km(inc.lat, inc.lng, res.lat, res.lng)
                cap_shortfall = 0 if res.capacity >= affected else 1
                return (round(dist, 4), cap_shortfall, res.id)

            avail_resources.sort(key=_cand_key)
            chosen = avail_resources[0]
            dist_km = haversine_km(inc.lat, inc.lng, chosen.lat, chosen.lng)

            assumptions: List[str] = []
            if not inc.affected_count_known:
                assumptions.append("COUNT_UNKNOWN: affected headcount unconfirmed; capacity fit is estimated")
            elif chosen.capacity < affected:
                assumptions.append(
                    f"PARTIAL_CAPACITY: {chosen.name} capacity ({chosen.capacity}) < affected ({affected}); multiple trips or support needed"
                )
            if inc.location_confidence == "APPROXIMATE":
                assumptions.append("Location resolved to ward/area centroid (APPROXIMATE)")

            det_rationale = _deterministic_rationale(inc, chosen, dist_km, assumptions)
            rationale = det_rationale

            # LLM explanation only (NEXUS_MODEL_DISPATCH), cannot change assigned resource
            if client.is_configured:
                context = (
                    f"Incident: {inc.id} | Tier: {inc.priority_tier} (score {inc.priority_score}) | "
                    f"Location: {inc.location_text} ({inc.location_confidence}) | "
                    f"Affected: {inc.affected_count if inc.affected_count_known else 'UNKNOWN'} | "
                    f"Needs: {inc.needs} | Hazards: {inc.hazard_indicators}\n"
                    f"Assigned Resource: {chosen.name} ({chosen.type}, cap={chosen.capacity}, dist={dist_km:.2f} km)\n"
                    f"Assumptions/Gaps: {assumptions}\n"
                    f"Evidence quotes: {inc.urgency_evidence[:4]}"
                )
                ai_rationale = client.explain_dispatch(context)
                if ai_rationale:
                    rationale = ai_rationale.strip()
                    record_audit(
                        db,
                        actor=actor,
                        action_type="AI_DISPATCH_EXPLAIN",
                        entity_type="assignment",
                        model=client.settings.model_dispatch,
                        purpose="dispatch_explanation",
                        input_data=context,
                        output_summary=rationale[:240],
                    )

            asg_id = f"asg_{uuid.uuid4().hex[:10]}"
            assignment = Assignment(
                id=asg_id,
                incident_id=inc.id,
                resource_id=chosen.id,
                active_resource_lock=chosen.id,  # Enforces DB-level UNIQUE active resource lock
                status="RECOMMENDED",
                rationale=rationale,
                evidence=inc.urgency_evidence or [],
                assumptions=assumptions,
            )

            try:
                with db.begin_nested():
                    # Re-verify resource status inside savepoint
                    fresh_res = (
                        db.query(Resource)
                        .filter(Resource.id == chosen.id, Resource.status == "AVAILABLE")
                        .first()
                    )
                    if not fresh_res:
                        continue
                    db.add(assignment)
                    db.flush()
                    fresh_res.status = "RESERVED"
                    fresh_res.current_assignment_id = asg_id
                    if inc.status in ("NEW", "CONFIRMED"):
                        inc.status = "DISPATCH_RECOMMENDED"
                    db.flush()
            except IntegrityError:
                # Unique constraint prevented double assignment under race
                continue

            created_assignments.append(asg_id)
            covered_types.add(rtype)
            evaluate_unfulfilled_needs(db, inc)

            record_audit(
                db,
                actor=actor,
                action_type="ASSIGNMENT_RECOMMENDED",
                entity_type="assignment",
                entity_id=asg_id,
                output_summary=f"Recommended {chosen.id} for {inc.id} ({dist_km:.2f} km)",
                details={"incident_id": inc.id, "resource_id": chosen.id, "assumptions": assumptions},
            )

    db.flush()
    return {
        "created_assignments": created_assignments,
        "unlocated_skipped": unlocated_skipped,
        "unfulfilled_incidents": unfulfilled_incidents,
        "reassignment_suggestions": suggestions_created,
    }
