"""Deterministic Priority Engine (NO LLM).

Pure Python scoring function `compute_priority(incident, now=None)` that
produces identical scores, tiers, and full transparent breakdowns for the
same input, plus a stable tie-break ordering key.

SAFETY INVARIANT #2:
A life-threat incident (tier P1-CRITICAL) can NEVER be downgraded by any rule,
AI output, or missing data.
"""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from backend.config import load_priority_rules


def _as_dict(incident: Any) -> Dict[str, Any]:
    if isinstance(incident, dict):
        return incident
    return {
        "id": getattr(incident, "id", ""),
        "report_ids": getattr(incident, "report_ids", []) or [],
        "location_confidence": getattr(incident, "location_confidence", "UNCLEAR"),
        "affected_count": getattr(incident, "affected_count", None),
        "affected_count_known": getattr(incident, "affected_count_known", False),
        "vulnerable_groups": getattr(incident, "vulnerable_groups", []) or [],
        "needs": getattr(incident, "needs", []) or [],
        "life_threat": bool(getattr(incident, "life_threat", False)),
        "hazard_indicators": getattr(incident, "hazard_indicators", []) or [],
        "no_water_hours": getattr(incident, "no_water_hours", None),
        "first_reported_at": getattr(incident, "first_reported_at", None),
    }


def compute_priority(
    incident: Any,
    now: Optional[datetime] = None,
) -> Tuple[int, str, Dict[str, Any]]:
    """Compute (priority_score, priority_tier, priority_breakdown) deterministically."""
    rules = load_priority_rules()
    w = rules["weights"]
    tiers = rules["tiers"]
    lt_hazards = set(rules.get("life_threat_hazards", []))

    inc = _as_dict(incident)
    hazards = list(dict.fromkeys(inc.get("hazard_indicators") or []))
    needs = list(dict.fromkeys(inc.get("needs") or []))
    vulns = list(dict.fromkeys(inc.get("vulnerable_groups") or []))
    report_ids = list(dict.fromkeys(inc.get("report_ids") or []))

    # Life threat invariant: true if explicitly marked OR any life-threat hazard present
    is_life_threat = bool(inc.get("life_threat")) or bool(set(hazards) & lt_hazards)

    components: List[Dict[str, Any]] = []
    score = 0

    if is_life_threat:
        pts = int(w["life_threat"])
        score += pts
        components.append(
            {
                "rule": "life_threat",
                "label": "Confirmed or indicated life threat",
                "points": pts,
            }
        )

    if "rooftop" in hazards or "trapped" in hazards:
        pts = int(w["rooftop_or_trapped"])
        score += pts
        components.append(
            {
                "rule": "rooftop_or_trapped",
                "label": "Stranded on rooftop or physically trapped",
                "points": pts,
            }
        )

    if "rising_water" in hazards:
        pts = int(w["rising_water"])
        score += pts
        components.append(
            {
                "rule": "rising_water",
                "label": "Active rising floodwater reported",
                "points": pts,
            }
        )

    if vulns:
        raw_v = len(vulns) * int(w["vulnerable_group_each"])
        pts = min(int(w["vulnerable_group_cap"]), raw_v)
        score += pts
        components.append(
            {
                "rule": "vulnerable_groups",
                "label": f"Vulnerable groups ({', '.join(vulns)})",
                "points": pts,
            }
        )

    count = inc.get("affected_count")
    count_known = bool(inc.get("affected_count_known")) and count is not None
    if count_known:
        pts = 0
        for band in w["affected_count_bands"]:
            if int(band["min"]) <= int(count) <= int(band["max"]):
                pts = int(band["points"])
                break
        score += pts
        components.append(
            {
                "rule": "affected_count_banded",
                "label": f"Affected count ({count} people)",
                "points": pts,
            }
        )
    else:
        pts = int(w["affected_count_unknown_neutral"])
        score += pts
        components.append(
            {
                "rule": "affected_count_unknown",
                "label": "Affected count unknown (neutral default + COUNT_UNKNOWN flag)",
                "points": pts,
            }
        )

    if "medical" in needs:
        pts = int(w["medical_need"])
        score += pts
        components.append(
            {
                "rule": "medical_need",
                "label": "Medical intervention required",
                "points": pts,
            }
        )

    no_water_hours = inc.get("no_water_hours")
    if "drinking_water" in needs and no_water_hours is not None and float(no_water_hours) > 12.0:
        pts = int(w["drinking_water_no_supply_12h"])
        score += pts
        components.append(
            {
                "rule": "drinking_water_prolonged",
                "label": f"No drinking water for {no_water_hours:g}h (>12h)",
                "points": pts,
            }
        )

    # Waiting time bonus (+1 per 10 min since first report, capped at 30)
    ref_now = now or datetime.now(timezone.utc)
    if ref_now.tzinfo is None:
        ref_now = ref_now.replace(tzinfo=timezone.utc)
    first_at = inc.get("first_reported_at")
    if isinstance(first_at, str):
        first_at = datetime.fromisoformat(first_at.replace("Z", "+00:00"))
    if isinstance(first_at, datetime):
        if first_at.tzinfo is None:
            first_at = first_at.replace(tzinfo=timezone.utc)
        elapsed_min = max(0.0, (ref_now - first_at).total_seconds() / 60.0)
        raw_wait = int(elapsed_min // 10) * int(w["waiting_time_per_10min"])
        pts = min(int(w["waiting_time_cap"]), raw_wait)
        if pts > 0:
            score += pts
            components.append(
                {
                    "rule": "waiting_time",
                    "label": f"Waiting time ({int(elapsed_min)}m since first report)",
                    "points": pts,
                }
            )

    # Corroboration bonus (+5 per additional independent source, capped at 15)
    extra_sources = max(0, len(report_ids) - 1)
    if extra_sources > 0:
        pts = min(int(w["corroboration_cap"]), extra_sources * int(w["corroboration_per_extra_source"]))
        score += pts
        components.append(
            {
                "rule": "corroboration",
                "label": f"Multi-source corroboration ({len(report_ids)} reports)",
                "points": pts,
            }
        )

    # Tier determination — P1 invariant: life_threat can NEVER be downgraded
    if is_life_threat or score >= int(tiers["p1_threshold"]):
        tier = "P1-CRITICAL"
    elif score >= int(tiers["p2_threshold"]):
        tier = "P2-HIGH"
    elif score >= int(tiers["p3_threshold"]):
        tier = "P3-MEDIUM"
    else:
        tier = "P4-LOW"

    breakdown = {
        "total_score": score,
        "tier": tier,
        "life_threat_locked": is_life_threat,
        "location_penalty_applied": False,  # Missing/unclear location NEVER lowers priority
        "components": components,
    }
    return score, tier, breakdown


def stable_incident_sort_key(incident: Any) -> Tuple[int, int, str, str]:
    """Stable deterministic ranking key:
    score desc, life_threat desc, first_reported_at asc, incident id asc.
    """
    score = int(getattr(incident, "priority_score", 0) if not isinstance(incident, dict) else incident.get("priority_score", 0))
    lt = bool(getattr(incident, "life_threat", False) if not isinstance(incident, dict) else incident.get("life_threat", False))
    first_at = getattr(incident, "first_reported_at", None) if not isinstance(incident, dict) else incident.get("first_reported_at")
    if isinstance(first_at, datetime):
        first_str = first_at.astimezone(timezone.utc).isoformat()
    else:
        first_str = str(first_at or "")
    inc_id = str(getattr(incident, "id", "") if not isinstance(incident, dict) else incident.get("id", ""))
    return (-score, 0 if lt else 1, first_str, inc_id)
