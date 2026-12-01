"""Audit logging helper for recording all state changes, AI calls, and coordinator actions."""
from __future__ import annotations

import hashlib
import json
from typing import Any, Optional

from sqlalchemy.orm import Session

from backend.models import AuditLog, utcnow


def compute_input_hash(data: Any) -> str:
    """Compute a stable SHA-256 digest of an AI call input."""
    if isinstance(data, bytes):
        raw = data
    elif isinstance(data, str):
        raw = data.encode("utf-8")
    else:
        raw = json.dumps(data, sort_keys=True, default=str).encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def record_audit(
    db: Session,
    *,
    actor: str,
    action_type: str,
    entity_type: str,
    entity_id: Optional[str] = None,
    model: Optional[str] = None,
    purpose: Optional[str] = None,
    input_data: Any = None,
    output_summary: Optional[str] = None,
    details: Optional[dict[str, Any]] = None,
) -> AuditLog:
    """Append an immutable audit log entry inside the active DB session."""
    entry = AuditLog(
        timestamp=utcnow(),
        actor=actor,
        action_type=action_type,
        entity_type=entity_type,
        entity_id=entity_id,
        model=model,
        purpose=purpose,
        input_hash=compute_input_hash(input_data) if input_data is not None else None,
        output_summary=output_summary,
        details_json=details,
    )
    db.add(entry)
    db.flush()
    return entry
