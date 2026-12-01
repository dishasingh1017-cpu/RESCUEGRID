"""Multimodal report normalization pipeline.

Combines:
1. Vision analysis (`NEXUS_MODEL_VISION`) for image reports (strict JSON, no guessing).
2. Speech-to-text (`NEXUS_MODEL_STT`) for voice reports without pre-supplied transcript.
3. Structured LLM normalization (`NEXUS_MODEL_NORMALIZE`) validated via Pydantic v2
   with 1 automatic retry and `NEEDS_MANUAL_REVIEW` fallback.
4. Deterministic regex/keyword + Hinglish extractor running alongside the LLM.
   Union of life-threat signals always wins.
5. Local gazetteer resolution (`data/gazetteer.json`) — coordinates are NEVER
   invented by AI.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional

from pydantic import ValidationError
from sqlalchemy.orm import Session

from backend.config import ROOT_DIR, load_priority_rules
from backend.models import Incident, Report, utcnow
from backend.nexus_client import NexusClient
from backend.schemas import (
    ALLOWED_HAZARDS,
    ALLOWED_NEEDS,
    ALLOWED_VULNERABLE_GROUPS,
    EvidenceQuote,
    NormalizedReportSchema,
    VisionObservationSchema,
)
from backend.services.audit import record_audit
from backend.services.gazetteer import extract_canonical_ward, resolve_location
from backend.services.priority import compute_priority

_WORD_NUMBERS = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
    "thirteen": 13,
    "fourteen": 14,
    "fifteen": 15,
    "sixteen": 16,
    "seventeen": 17,
    "eighteen": 18,
    "nineteen": 19,
    "twenty": 20,
    "thirty": 30,
    "forty": 40,
    "fifty": 50,
}


@dataclass
class DeterministicExtraction:
    location_text: Optional[str] = None
    ward: Optional[str] = None
    landmark: Optional[str] = None
    affected_count: Optional[int] = None
    vulnerable_groups: List[str] = field(default_factory=list)
    needs: List[str] = field(default_factory=list)
    hazard_indicators: List[str] = field(default_factory=list)
    life_threat: bool = False
    no_water_hours: Optional[float] = None
    evidence: List[EvidenceQuote] = field(default_factory=list)


def _find_quote(text: str, pattern: str) -> str:
    m = re.search(pattern, text, re.IGNORECASE)
    if not m:
        return text[:120]
    start = max(0, m.start() - 25)
    end = min(len(text), m.end() + 35)
    return text[start:end].strip()


def _parse_num_token(tok: str) -> Optional[int]:
    t = tok.strip().lower()
    if t.isdigit():
        return int(t)
    return _WORD_NUMBERS.get(t)


def deterministic_extract(text: str, report_id: Optional[str] = None) -> DeterministicExtraction:
    """Pure deterministic regex + keyword + Hinglish extractor."""
    res = DeterministicExtraction()
    if not text or not text.strip():
        return res

    lower = text.lower()
    res.ward = extract_canonical_ward(text)

    # Strip non-person numeric tokens before extracting affected_count
    cleaned_for_count = re.sub(
        r"\b(?:ward|wrad|wrd|w)\s*[-:]?\s*\d{1,2}\b", " ", text, flags=re.IGNORECASE
    )
    cleaned_for_count = re.sub(
        r"\bages?\s+\d+(?:\s+and\s+\d+)?\b", " ", cleaned_for_count, flags=re.IGNORECASE
    )
    cleaned_for_count = re.sub(
        r"\b\d+(?:\.\d+)?\s*hours?\b", " ", cleaned_for_count, flags=re.IGNORECASE
    )
    cleaned_for_count = re.sub(
        r"\b\d+\s*(?:food\s+packets?|packets?|step|steps)\b", " ", cleaned_for_count, flags=re.IGNORECASE
    )
    cleaned_for_count = re.sub(r"\b\d+(?:st|nd|rd|th)\b", " ", cleaned_for_count, flags=re.IGNORECASE)

    num_pat = r"(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty)"

    count_patterns = [
        rf"family\s+of\s+{num_pat}",
        rf"\b{num_pat}\s+(?:people|persons|members|residents|evacuees|patients|commuters|passengers|citizens|logon|log|buzurg)\b",
        rf"\b{num_pat}\s+(?:man|woman|lady|patient|person)\b",
    ]
    for pat in count_patterns:
        m = re.search(pat, cleaned_for_count, re.IGNORECASE)
        if m:
            val = _parse_num_token(m.group(1))
            if val is not None and val > 0:
                res.affected_count = val
                res.evidence.append(
                    EvidenceQuote(
                        field="affected_count",
                        quote=m.group(0).strip(),
                        source_report_id=report_id,
                    )
                )
                break

    if res.affected_count is None:
        if re.search(r"\b(?:elderly\s+couple|old\s+couple)\b", lower):
            res.affected_count = 2
            res.evidence.append(
                EvidenceQuote(
                    field="affected_count",
                    quote=_find_quote(text, r"couple"),
                    source_report_id=report_id,
                )
            )
        elif "diabetic patient" in lower and "pregnant" in lower:
            res.affected_count = 2
            res.evidence.append(
                EvidenceQuote(
                    field="affected_count",
                    quote=_find_quote(text, r"diabetic.*pregnant"),
                    source_report_id=report_id,
                )
            )

    # Vulnerable groups
    vuln_rules = [
        ("children", r"\b(?:kids?|child|children|baby|infant|bachon|bacha)\b"),
        ("elderly", r"\b(?:elderly|old\s+couple|old\s+citizens?|grandmother|grandfather|buzurg|elder)\b"),
        ("disabled", r"\b(?:disabled|wheelchair|handicapped)\b"),
        ("pregnant", r"\b(?:pregnant|labour|maternity)\b"),
        ("injured", r"\b(?:injured|bleeding|fracture|wound)\b"),
    ]
    for grp, pat in vuln_rules:
        if re.search(pat, lower):
            res.vulnerable_groups.append(grp)
            res.evidence.append(
                EvidenceQuote(
                    field="vulnerable_groups",
                    quote=_find_quote(text, pat),
                    source_report_id=report_id,
                )
            )

    # Hazards
    hazard_rules = [
        ("rooftop", r"\b(?:rooftop|roof\s+terrace|on\s+roof|chhat)\b"),
        ("trapped", r"\b(?:trapped|stuck|phase\s+hain|phas\s+gaye|clinging\s+to|holding\s+onto\s+tree)\b"),
        ("rising_water", r"\b(?:rising\s+fast|water\s+(?:is\s+)?rising|rising\s+up|water\s+entering)\b"),
        ("swept_away", r"\b(?:swept\s+away|washed\s+away)\b"),
        ("drowning", r"\b(?:drowning|swept\s+away|washed\s+away)\b"),
        ("electrocution_risk", r"\b(?:electrocution|sparking\s+electric|electric\s+wires?\s+fell|bijli\s+ka\s+tar)\b"),
        ("structural_collapse", r"\b(?:wall\s+collapse|roof\s+collapse|collapsed)\b"),
        ("medical_emergency", r"\b(?:insulin|dialysis|in\s+labour|head\s+bleeding|critical\s+condition)\b"),
        ("blocked_road", r"\b(?:blocking\s+ambulance|blocking\s+vehicles|road\s+cuts\s+off|completely\s+submerged)\b"),
        ("no_power", r"\b(?:no\s+power|light\s+nahi\s+hai|cut\s+power)\b"),
    ]
    for hz, pat in hazard_rules:
        if re.search(pat, lower):
            if hz not in res.hazard_indicators:
                res.hazard_indicators.append(hz)
            res.evidence.append(
                EvidenceQuote(
                    field="hazard_indicators",
                    quote=_find_quote(text, pat),
                    source_report_id=report_id,
                )
            )

    # Needs
    need_rules = [
        ("rescue", r"\b(?:boat|rescue|rooftop|trapped|stuck|swept\s+away|drowning|electric\s+wires?\s+fell|sparking\s+electric|bijli\s+ka\s+tar|madad|send\s+help|water\s+entering)\b|help!"),
        ("drinking_water", r"\b(?:drinking\s+water|water\s+tanker|peene\s+ka\s+pani|saf\s+pani|tap\s+water|no\s+water|pani\s+nahi)\b"),
        ("medical", r"\b(?:medical|insulin|dialysis|bleeding|injured|doctor|ors\s+packets|fever|pregnant|labour)\b"),
        ("food", r"\b(?:food|rations|khana|doodh|milk)\b"),
        ("shelter", r"\b(?:shelter|tarpaulins?|blankets|mats|sheltering|staying|veranda)\b"),
        ("evacuation", r"\b(?:evacuat(?:e|ion)|blocking\s+ambulance|blocking\s+vehicles|waiting\s+hall)\b"),
    ]
    for nd, pat in need_rules:
        if re.search(pat, lower):
            if nd not in res.needs:
                res.needs.append(nd)
            res.evidence.append(
                EvidenceQuote(
                    field="needs",
                    quote=_find_quote(text, pat),
                    source_report_id=report_id,
                )
            )

    # Drinking water outage duration
    m_hrs = re.search(r"(\d+(?:\.\d+)?)\s*hours?", lower)
    if m_hrs and "drinking_water" in res.needs:
        res.no_water_hours = float(m_hrs.group(1))
    elif "drinking_water" in res.needs and re.search(r"\b(?:yesterday\s+night|kal\s+shaam|kal\s+raat)\b", lower):
        res.no_water_hours = 14.0

    # Union of life-threat signals
    rules = load_priority_rules()
    lt_hazards = set(rules.get("life_threat_hazards", []))
    res.life_threat = bool(set(res.hazard_indicators) & lt_hazards)

    # Extract explicit vague or named location phrase for transparency
    loc_m = re.search(
        r"\b(?:near\s+[^,.!]+|at\s+[^,.!]+|in\s+ward\s+\d+[^,.!]*|behind\s+[^,.!]+|outside\s+my\s+house)\b",
        text,
        re.IGNORECASE,
    )
    if loc_m:
        res.location_text = loc_m.group(0).strip()

    return res


def process_report(
    db: Session,
    report: Report,
    *,
    nexus_client: Optional[NexusClient] = None,
    actor: str = "pipeline",
) -> Incident:
    """Normalize a report (text/image/voice), resolve location via gazetteer,
    create an Incident, compute deterministic priority, and write audit logs.
    """
    client = nexus_client or NexusClient()
    flags: List[str] = []

    # 1. Multimodal pre-processing
    vision_obs: Optional[VisionObservationSchema] = None
    if report.channel == "image" and report.media_path:
        media_abs = ROOT_DIR / report.media_path if not Path(report.media_path).is_absolute() else Path(report.media_path)
        raw_vision = client.analyze_image(media_abs, caption=report.raw_text or "")
        if raw_vision is not None:
            try:
                vision_obs = VisionObservationSchema.model_validate(raw_vision)
                report.vision_observations = vision_obs.model_dump()
                record_audit(
                    db,
                    actor=actor,
                    action_type="AI_VISION_CALL",
                    entity_type="report",
                    entity_id=report.id,
                    model=client.settings.model_vision,
                    purpose="image_understanding",
                    input_data=str(report.media_path),
                    output_summary=vision_obs.scene_description,
                    details=vision_obs.model_dump(),
                )
            except ValidationError as exc:
                flags.append("VISION_SCHEMA_INVALID")
                record_audit(
                    db,
                    actor=actor,
                    action_type="AI_SCHEMA_FAILURE",
                    entity_type="report",
                    entity_id=report.id,
                    model=client.settings.model_vision,
                    purpose="image_understanding",
                    input_data=str(report.media_path),
                    output_summary=str(exc),
                )
        else:
            flags.append("VISION_UNAVAILABLE")
            report.vision_observations = VisionObservationSchema(
                scene_description="Vision model unavailable — manual photo inspection required"
            ).model_dump()

    if report.channel == "voice":
        if not (report.transcript and report.transcript.strip()) and report.media_path:
            media_abs = ROOT_DIR / report.media_path if not Path(report.media_path).is_absolute() else Path(report.media_path)
            transcript = client.transcribe_audio(media_abs)
            if transcript:
                report.transcript = transcript
                record_audit(
                    db,
                    actor=actor,
                    action_type="AI_STT_CALL",
                    entity_type="report",
                    entity_id=report.id,
                    model=client.settings.model_stt,
                    purpose="audio_transcription",
                    input_data=str(report.media_path),
                    output_summary=transcript[:200],
                )
            else:
                flags.append("TRANSCRIPTION_UNAVAILABLE")
                report.status = "NEEDS_MANUAL_REVIEW"

    # Combine available text content
    combined_parts = []
    if report.raw_text and report.raw_text.strip():
        combined_parts.append(report.raw_text.strip())
    if report.transcript and report.transcript.strip():
        combined_parts.append(report.transcript.strip())
    if vision_obs and vision_obs.scene_description and vision_obs.scene_description != "unknown":
        combined_parts.append(f"Visual observation: {vision_obs.scene_description}")

    combined_text = "\n".join(combined_parts).strip()

    # 2. Deterministic extractor (always runs alongside LLM)
    det = deterministic_extract(combined_text, report_id=report.id)

    # Fold structured vision observations into deterministic hazards/needs
    if vision_obs:
        if vision_obs.rooftop_stranded == "yes" and "rooftop" not in det.hazard_indicators:
            det.hazard_indicators.append("rooftop")
            det.life_threat = True
        if vision_obs.blocked_road == "yes" and "blocked_road" not in det.hazard_indicators:
            det.hazard_indicators.append("blocked_road")
        for vh in vision_obs.visible_hazards:
            norm_vh = vh.strip().lower().replace(" ", "_")
            if norm_vh in ALLOWED_HAZARDS and norm_vh not in det.hazard_indicators:
                det.hazard_indicators.append(norm_vh)

    if report.channel == "image" and not combined_text:
        # Photo with zero caption and offline vision: conservatively flag for rescue review, location UNCLEAR
        if not det.needs:
            det.needs.append("rescue")

    # 3. LLM normalization via NEXUS_MODEL_NORMALIZE (with 1 retry on Pydantic failure)
    llm_norm: Optional[NormalizedReportSchema] = None
    if combined_text and client.is_configured:
        raw_json = client.normalize_report_text(combined_text)
        if raw_json is not None:
            try:
                llm_norm = NormalizedReportSchema.model_validate(raw_json)
            except ValidationError as first_err:
                retry_json = client.normalize_report_text(combined_text, retry_hint=str(first_err))
                if retry_json is not None:
                    try:
                        llm_norm = NormalizedReportSchema.model_validate(retry_json)
                    except ValidationError as second_err:
                        report.status = "NEEDS_MANUAL_REVIEW"
                        flags.append("NEEDS_MANUAL_REVIEW")
                        record_audit(
                            db,
                            actor=actor,
                            action_type="AI_NORMALIZE_FAILED",
                            entity_type="report",
                            entity_id=report.id,
                            model=client.settings.model_normalize,
                            purpose="report_normalization",
                            input_data=combined_text,
                            output_summary=f"Schema validation failed after retry: {second_err}",
                        )
                else:
                    report.status = "NEEDS_MANUAL_REVIEW"
                    flags.append("NEEDS_MANUAL_REVIEW")
        if llm_norm is not None:
            record_audit(
                db,
                actor=actor,
                action_type="AI_NORMALIZE_CALL",
                entity_type="report",
                entity_id=report.id,
                model=client.settings.model_normalize,
                purpose="report_normalization",
                input_data=combined_text,
                output_summary=llm_norm.summary,
                details=llm_norm.model_dump(),
            )
    elif not client.is_configured and report.status != "NEEDS_MANUAL_REVIEW":
        flags.append("AI_UNCONFIGURED_RULE_EXTRACTION")

    # 4. Merge LLM + deterministic signals (union of life-threat wins)
    rules = load_priority_rules()
    lt_hazards = set(rules.get("life_threat_hazards", []))

    merged_hazards = list(dict.fromkeys((llm_norm.hazard_indicators if llm_norm else []) + det.hazard_indicators))
    merged_hazards = [h for h in merged_hazards if h in ALLOWED_HAZARDS]
    merged_needs = list(dict.fromkeys((llm_norm.needs if llm_norm else []) + det.needs))
    merged_needs = [n for n in merged_needs if n in ALLOWED_NEEDS]
    merged_vulns = list(dict.fromkeys((llm_norm.vulnerable_groups if llm_norm else []) + det.vulnerable_groups))
    merged_vulns = [v for v in merged_vulns if v in ALLOWED_VULNERABLE_GROUPS]

    life_threat = bool(det.life_threat) or bool(llm_norm and llm_norm.life_threat) or bool(set(merged_hazards) & lt_hazards)

    affected_count = llm_norm.affected_count if (llm_norm and llm_norm.affected_count is not None) else det.affected_count
    affected_count_known = affected_count is not None
    if not affected_count_known:
        flags.append("COUNT_UNKNOWN")

    no_water_hours = llm_norm.no_water_hours if (llm_norm and llm_norm.no_water_hours is not None) else det.no_water_hours

    # Evidence quotes
    evidence_list = [e.model_dump() for e in det.evidence]
    if llm_norm:
        for e in llm_norm.evidence:
            d = e.model_dump()
            d["source_report_id"] = report.id
            evidence_list.append(d)
    if not evidence_list and combined_text:
        evidence_list.append({"field": "source", "quote": combined_text[:140], "source_report_id": report.id})

    # 5. Gazetteer-only coordinate lookup (Safety Invariant #3)
    loc_text = (llm_norm.location_text if llm_norm else None) or det.location_text
    ward_text = (llm_norm.ward if llm_norm else None) or det.ward
    if ward_text and ward_text.strip().isdigit():
        ward_text = f"Ward {ward_text.strip()}"
    landmark_text = llm_norm.landmark if llm_norm else det.landmark

    gaz_match = resolve_location(
        raw_text=combined_text,
        location_text=loc_text,
        ward=ward_text,
        landmark=landmark_text,
    )

    if gaz_match:
        lat: Optional[float] = gaz_match.lat
        lng: Optional[float] = gaz_match.lng
        location_confidence = gaz_match.confidence
        resolved_ward = gaz_match.ward
        resolved_landmark = gaz_match.name
        resolved_loc_text = loc_text or gaz_match.name
    else:
        lat = None
        lng = None
        location_confidence = "UNCLEAR"
        resolved_ward = None
        resolved_landmark = None
        resolved_loc_text = loc_text or ("Unlocated photo report" if report.channel == "image" else "Location not specified")
        flags.append("LOCATION_UNCLEAR")

    if report.status != "NEEDS_MANUAL_REVIEW":
        report.status = "NORMALIZED"

    summary = (
        llm_norm.summary
        if (llm_norm and llm_norm.summary)
        else (combined_text[:180] if combined_text else f"{report.channel.title()} report ({report.id}) awaiting inspection")
    )

    report.extraction_json = {
        "summary": summary,
        "location_text": resolved_loc_text,
        "ward": resolved_ward,
        "landmark": resolved_landmark,
        "affected_count": affected_count,
        "vulnerable_groups": merged_vulns,
        "needs": merged_needs,
        "hazard_indicators": merged_hazards,
        "life_threat": life_threat,
        "no_water_hours": no_water_hours,
        "location_confidence": location_confidence,
        "evidence": evidence_list,
    }

    # 6. Create Incident record and compute deterministic priority
    inc_id = f"inc_{report.id}"
    incident = Incident(
        id=inc_id,
        report_ids=[report.id],
        summary=summary,
        location_text=resolved_loc_text,
        lat=lat,
        lng=lng,
        location_confidence=location_confidence,
        ward=resolved_ward,
        landmark=resolved_landmark,
        affected_count=affected_count,
        affected_count_known=affected_count_known,
        vulnerable_groups=merged_vulns,
        needs=merged_needs,
        life_threat=life_threat,
        hazard_indicators=merged_hazards,
        urgency_evidence=evidence_list,
        no_water_hours=no_water_hours,
        first_reported_at=report.received_at,
        last_updated_at=report.received_at,
        status="NEW",
        flags=list(dict.fromkeys(flags)),
    )
    score, tier, breakdown = compute_priority(incident, now=report.received_at)
    incident.priority_score = score
    incident.priority_tier = tier
    incident.priority_breakdown = breakdown

    db.add(incident)
    db.flush()

    record_audit(
        db,
        actor=actor,
        action_type="INCIDENT_CREATED",
        entity_type="incident",
        entity_id=incident.id,
        output_summary=f"Created {incident.id} ({tier}, score={score}, loc={location_confidence})",
        details={"report_id": report.id, "flags": incident.flags},
    )
    return incident
