"""Pydantic v2 schemas for strict validation of AI outputs and API payloads."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator


ChannelType = Literal["text", "image", "voice"]
LocationConfidence = Literal["EXACT", "APPROXIMATE", "UNCLEAR"]
IncidentStatus = Literal["NEW", "CONFIRMED", "DISPATCH_RECOMMENDED", "DISPATCHED", "RESOLVED"]
PriorityTier = Literal["P1-CRITICAL", "P2-HIGH", "P3-MEDIUM", "P4-LOW"]

ALLOWED_VULNERABLE_GROUPS = {"children", "elderly", "disabled", "pregnant", "injured"}
ALLOWED_NEEDS = {"rescue", "drinking_water", "medical", "food", "shelter", "evacuation"}
ALLOWED_HAZARDS = {
    "rising_water",
    "rooftop",
    "trapped",
    "electrocution_risk",
    "swept_away",
    "no_power",
    "drowning",
    "structural_collapse",
    "blocked_road",
    "medical_emergency",
}


class EvidenceQuote(BaseModel):
    field: str
    quote: str
    source_report_id: Optional[str] = None


class VisionObservationSchema(BaseModel):
    """Strict schema for vision model image understanding."""
    model_config = ConfigDict(extra="forbid")

    visible_water_depth: Literal["ankle", "knee", "waist", "above_head", "none", "unknown"] = "unknown"
    blocked_road: Literal["yes", "no", "unknown"] = "unknown"
    people_visible: Literal["yes", "no", "unknown"] = "unknown"
    rooftop_stranded: Literal["yes", "no", "unknown"] = "unknown"
    structural_damage: Literal["yes", "no", "unknown"] = "unknown"
    visible_hazards: List[str] = Field(default_factory=list)
    scene_description: str = "unknown"


class NormalizedReportSchema(BaseModel):
    """Strict schema for LLM report normalization (NEXUS_MODEL_NORMALIZE).

    The LLM must NEVER invent coordinates, locations, or counts. If unstated,
    fields must be null and accompanied by empty/quoted evidence.
    """
    model_config = ConfigDict(extra="forbid")

    summary: str
    location_text: Optional[str] = None
    ward: Optional[str] = None
    landmark: Optional[str] = None
    affected_count: Optional[int] = Field(default=None, ge=0, le=100000)
    vulnerable_groups: List[str] = Field(default_factory=list)
    needs: List[str] = Field(default_factory=list)
    hazard_indicators: List[str] = Field(default_factory=list)
    life_threat: bool = False
    no_water_hours: Optional[float] = Field(default=None, ge=0, le=1000)
    time_reference: Optional[str] = None
    evidence: List[EvidenceQuote] = Field(default_factory=list)

    @field_validator("vulnerable_groups")
    @classmethod
    def filter_vulnerable(cls, v: List[str]) -> List[str]:
        return [x for x in v if x in ALLOWED_VULNERABLE_GROUPS]

    @field_validator("needs")
    @classmethod
    def filter_needs(cls, v: List[str]) -> List[str]:
        return [x for x in v if x in ALLOWED_NEEDS]


class DuplicateJudgementSchema(BaseModel):
    model_config = ConfigDict(extra="forbid")

    same_incident: bool
    confidence: float = Field(ge=0.0, le=1.0)
    reasoning: str


class TextReportIn(BaseModel):
    raw_text: str = Field(min_length=1, max_length=4000)
    source_name: Optional[str] = Field(default=None, max_length=128)
    source_contact: Optional[str] = Field(default=None, max_length=128)
    received_at: Optional[datetime] = None


class ManualLocationUpdate(BaseModel):
    location_text: Optional[str] = Field(default=None, max_length=256)
    ward: Optional[str] = Field(default=None, max_length=64)
    landmark: Optional[str] = Field(default=None, max_length=128)
    lat: float = Field(ge=-90.0, le=90.0)
    lng: float = Field(ge=-180.0, le=180.0)
    coordinator_name: str = Field(default="Coordinator", min_length=1, max_length=128)


class ManualReportReviewIn(BaseModel):
    location_text: Optional[str] = Field(default=None, max_length=256)
    ward: Optional[str] = Field(default=None, max_length=64)
    landmark: Optional[str] = Field(default=None, max_length=128)
    affected_count: Optional[int] = Field(default=None, ge=0, le=100000)
    vulnerable_groups: List[str] = Field(default_factory=list)
    needs: List[str] = Field(default_factory=list)
    hazard_indicators: List[str] = Field(default_factory=list)
    life_threat: Optional[bool] = None
    transcript: Optional[str] = None
    notes: Optional[str] = None
    coordinator_name: str = Field(default="Coordinator", min_length=1, max_length=128)


class DuplicateDecisionIn(BaseModel):
    coordinator_name: str = Field(default="Coordinator", min_length=1, max_length=128)


class ApprovalIn(BaseModel):
    coordinator_name: str = Field(default="Coordinator", min_length=1, max_length=128)


class ResourceStatusUpdateIn(BaseModel):
    status: Literal["AVAILABLE", "RESERVED", "DISPATCHED", "UNAVAILABLE", "MAINTENANCE"]
    coordinator_name: str = Field(default="Coordinator", min_length=1, max_length=128)


class IncidentResolveIn(BaseModel):
    coordinator_name: str = Field(default="Coordinator", min_length=1, max_length=128)
    resolution_note: Optional[str] = None
