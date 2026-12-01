"""SQLite database initialization and session management."""
from __future__ import annotations

from contextlib import contextmanager
from pathlib import Path
from typing import Generator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from backend.config import get_settings


class Base(DeclarativeBase):
    pass


_engine = None
_SessionLocal = None
_current_db_url = None


def get_database_url() -> str:
    settings = get_settings()
    settings.db_path.parent.mkdir(parents=True, exist_ok=True)
    return f"sqlite:///{settings.db_path}"


def get_engine(db_url: str | None = None):
    global _engine, _SessionLocal, _current_db_url
    target_url = db_url or get_database_url()
    if _engine is not None and _current_db_url == target_url:
        return _engine

    connect_args = {"check_same_thread": False, "timeout": 15}
    _engine = create_engine(target_url, connect_args=connect_args, future=True)

    @event.listens_for(_engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL;")
        cursor.execute("PRAGMA foreign_keys=ON;")
        cursor.execute("PRAGMA busy_timeout=5000;")
        cursor.close()

    _SessionLocal = sessionmaker(bind=_engine, autoflush=False, autocommit=False, future=True)
    _current_db_url = target_url
    return _engine


def init_db(db_url: str | None = None) -> None:
    """Create all tables if they do not exist."""
    import backend.models  # noqa: F401

    engine = get_engine(db_url)
    Base.metadata.create_all(bind=engine)


def reset_engine() -> None:
    """Dispose current engine (used by tests and database resets)."""
    global _engine, _SessionLocal, _current_db_url
    if _engine is not None:
        _engine.dispose()
    _engine = None
    _SessionLocal = None
    _current_db_url = None


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency yielding a SQLAlchemy session."""
    if _SessionLocal is None:
        init_db()
    assert _SessionLocal is not None
    db = _SessionLocal()
    try:
        yield db
    finally:
        db.close()


@contextmanager
def session_scope() -> Generator[Session, None, None]:
    """Context manager for standalone scripts and background jobs."""
    if _SessionLocal is None:
        init_db()
    assert _SessionLocal is not None
    db = _SessionLocal()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
