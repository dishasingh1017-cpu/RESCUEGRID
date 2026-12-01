"""Pytest fixtures providing isolated temporary SQLite databases per test."""
from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.database import init_db, reset_engine, session_scope  # noqa: E402
from backend.main import app  # noqa: E402
from backend.services.seeder import reset_database  # noqa: E402


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test_rescuegrid.db"
    media_dir = tmp_path / "media"
    media_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("RESCUEGRID_DB_PATH", str(db_file))
    monkeypatch.setenv("RESCUEGRID_MEDIA_DIR", str(media_dir))
    monkeypatch.setenv("NEXUS_BASE_URL", "")
    monkeypatch.setenv("NEXUS_API_KEY", "")
    monkeypatch.setenv("GEMINI_API_KEY", "")
    reset_engine()
    init_db(f"sqlite:///{db_file}")
    with session_scope() as db:
        reset_database(db, actor="pytest")

    with TestClient(app) as tc:
        yield tc

    reset_engine()
