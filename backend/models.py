"""SQLAlchemy ORM models for RescueGrid."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
)

from backend.database import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Report(Base):
    __tablename__ = "reports"

    id = Column(String(64), primary_key=True)
    received_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    channel = Column(String(16), nullable=False)  # text | image | voice
    raw_text = Column(Text, nullable=True)
    media_path = Column(String(512), nullable=True)
    transcript = Column(Text, nullable=True)
    source_name = Column(String(128), nullable=True)
    source_contact = Column(String(128), nullable=True)
    status = Column(String(32), nullable=False, default="NEW")  # NEW | NORMALIZED | NEEDS_MANUAL_REVIEW
    vision_observations = Column(JSON, nullable=True)
    extraction_json = Column(JSON, nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)


class Incident(Base):
    __tablename__ = "incidents"

    id = Column(String(64), primary_key=True)
    report_ids = Column(JSON, nullable=False, default=list)
    summary = Column(Text, nullable=False, default="")
    location_text = Column(String(256), nullable=True)
    lat = Column(Float, nullable=True)
    lng = Column(Float, nullable=True)
    location_confidence = Column(String(16), nullable=False, default="UNCLEAR")  # EXACT | APPROXIMATE | UNCLEAR
    ward = Column(String(64), nullable=True)
    landmark = Column(String(128), nullable=True)
    affected_count = Column(Integer, nullable=True)
    affected_count_known = Column(Boolean, nullable=False, default=False)
    vulnerable_groups = Column(JSON, nullable=False, default=list)
    needs = Column(JSON, nullable=False, default=list)
    life_threat = Column(Boolean, nullable=False, default=False)
    hazard_indicators = Column(JSON, nullable=False, default=list)
    urgency_evidence = Column(JSON, nullable=False, default=list)
    no_water_hours = Column(Float, nullable=True)
    first_reported_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    last_updated_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    status = Column(String(32), nullable=False, default="NEW", index=True)  # NEW | CONFIRMED | DISPATCH_RECOMMENDED | DISPATCHED | RESOLVED
    priority_score = Column(Integer, nullable=False, default=0)
    priority_tier = Column(String(24), nullable=False, default="P4-LOW")
    priority_breakdown = Column(JSON, nullable=False, default=dict)
    flags = Column(JSON, nullable=False, default=list)
    unfulfilled_reason = Column(Text, nullable=True)
    merge_history = Column(JSON, nullable=False, default=list)


class DuplicateCandidate(Base):
    __tablename__ = "duplicate_candidates"

    id = Column(String(64), primary_key=True)
    incident_a = Column(String(64), ForeignKey("incidents.id"), nullable=False)
    incident_b = Column(String(64), ForeignKey("incidents.id"), nullable=False)
    rule_score = Column(Float, nullable=False, default=0.0)
    semantic_score = Column(Float, nullable=True)
    reasons = Column(JSON, nullable=False, default=list)
    llm_reasoning = Column(Text, nullable=True)
    status = Column(String(32), nullable=False, default="PENDING", index=True)  # PENDING | CONFIRMED_DUPLICATE | REJECTED
    decided_by = Column(String(128), nullable=True)
    decided_at = Column(DateTime(timezone=True), nullable=True)


class Resource(Base):
    __tablename__ = "resources"

    id = Column(String(64), primary_key=True)
    type = Column(String(32), nullable=False)  # boat | water_tanker | medical_team
    name = Column(String(128), nullable=False)
    capacity = Column(Integer, nullable=False, default=1)
    base_location = Column(String(128), nullable=False)
    lat = Column(Float, nullable=False)
    lng = Column(Float, nullable=False)
    status = Column(String(24), nullable=False, default="AVAILABLE")  # AVAILABLE | RESERVED | DISPATCHED | UNAVAILABLE | MAINTENANCE
    current_assignment_id = Column(String(64), nullable=True)


class Assignment(Base):
    __tablename__ = "assignments"

    id = Column(String(64), primary_key=True)
    incident_id = Column(String(64), ForeignKey("incidents.id"), nullable=False, index=True)
    resource_id = Column(String(64), ForeignKey("resources.id"), nullable=False, index=True)
    # DB-level invariant: non-NULL only while open (RECOMMENDED or APPROVED), enforcing at most 1 open assignment per resource.
    active_resource_lock = Column(String(64), nullable=True, unique=True)
    status = Column(String(24), nullable=False, default="RECOMMENDED", index=True)  # RECOMMENDED | APPROVED | REJECTED | COMPLETED
    rationale = Column(Text, nullable=False, default="")
    evidence = Column(JSON, nullable=False, default=list)
    assumptions = Column(JSON, nullable=False, default=list)
    approved_by = Column(String(128), nullable=True)
    approved_at = Column(DateTime(timezone=True), nullable=True)
    dispatched_at = Column(DateTime(timezone=True), nullable=True)
    briefing_script = Column(Text, nullable=True)
    briefing_audio_path = Column(String(512), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)


class ReassignmentSuggestion(Base):
    __tablename__ = "reassignment_suggestions"

    id = Column(String(64), primary_key=True)
    target_incident_id = Column(String(64), ForeignKey("incidents.id"), nullable=False)
    release_assignment_id = Column(String(64), ForeignKey("assignments.id"), nullable=False)
    resource_id = Column(String(64), ForeignKey("resources.id"), nullable=False)
    trade_off_summary = Column(Text, nullable=False)
    status = Column(String(24), nullable=False, default="PENDING", index=True)  # PENDING | APPROVED | REJECTED
    decided_by = Column(String(128), nullable=True)
    decided_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)


class AuditLog(Base):
    __tablename__ = "audit_log"

    id = Column(Integer, primary_key=True, autoincrement=True)
    timestamp = Column(DateTime(timezone=True), nullable=False, default=utcnow)
    actor = Column(String(128), nullable=False, default="system")
    action_type = Column(String(64), nullable=False)
    entity_type = Column(String(64), nullable=False)
    entity_id = Column(String(64), nullable=True)
    model = Column(String(128), nullable=True)
    purpose = Column(String(128), nullable=True)
    input_hash = Column(String(64), nullable=True)
    output_summary = Column(Text, nullable=True)
    details_json = Column(JSON, nullable=True)
