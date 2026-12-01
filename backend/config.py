"""Configuration management for RescueGrid.

All AI gateway endpoints, API keys, and per-capability model names are read
from environment variables (.env) so models can be swapped without code edits.
"""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Dict

import yaml
from dotenv import load_dotenv

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

DEFAULT_NEXUS_BASE_URL = "https://nexusapi.navigatelabs.ai"
DEFAULT_GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta"


class Settings:
    """Runtime settings loaded from environment variables."""

    def __init__(self) -> None:
        raw_base = os.getenv("NEXUS_BASE_URL", "").strip().rstrip("/")
        raw_nexus_key = os.getenv("NEXUS_API_KEY", "").strip()
        raw_gemini_key = os.getenv("GEMINI_API_KEY", "").strip()

        self.gemini_api_key: str = raw_gemini_key
        self.gateway_base_url: str = raw_base
        self.gateway_api_key: str = raw_nexus_key

        if raw_base and "generativelanguage.googleapis.com" in raw_base.lower():
            self.nexus_base_url: str = raw_base
            self.nexus_api_key: str = raw_gemini_key or raw_nexus_key
        elif raw_base or raw_nexus_key:
            self.nexus_base_url = raw_base or DEFAULT_NEXUS_BASE_URL
            self.nexus_api_key = raw_nexus_key
        elif raw_gemini_key:
            self.nexus_base_url = DEFAULT_GEMINI_BASE_URL
            self.nexus_api_key = raw_gemini_key
        else:
            self.nexus_base_url = DEFAULT_NEXUS_BASE_URL
            self.nexus_api_key = ""

        self.probe_timeout_seconds: float = float(
            os.getenv("RESCUEGRID_PROBES_TIMEOUT_SECONDS")
            or os.getenv("RESCUEGRID_PROBES_TIMEOUT")
            or "10.0"
        )
        self.request_timeout_seconds: float = float(
            os.getenv("RESCUEGRID_REQUEST_TIMEOUT_SECONDS", "30.0")
        )

        # Verified working Nexus model defaults per capability (overridable via env)
        is_gemini_direct = "generativelanguage.googleapis.com" in self.nexus_base_url.lower()
        non_nexus_models = {
            "gemini-4-hydrogen",
            "gemini-3.5-transcribe",
            "gemini-embedding-2",
            "gemini-3.8-flash-lite-tts",
        }

        def _resolve_model(env_var: str, default_model: str) -> str:
            val = os.getenv(env_var, "").strip() or default_model
            if not is_gemini_direct and val in non_nexus_models:
                return default_model
            return val

        self.model_vision: str = _resolve_model("NEXUS_MODEL_VISION", "gemma-4-e2b")
        self.model_stt: str = _resolve_model("NEXUS_MODEL_STT", "whisper-1")
        self.model_normalize: str = _resolve_model("NEXUS_MODEL_NORMALIZE", "claude-haiku-5-5")
        self.model_embeddings: str = _resolve_model("NEXUS_MODEL_EMBEDDINGS", "text-embedding-3-small")
        self.model_duplicate: str = _resolve_model("NEXUS_MODEL_DUPLICATE", "gemma-4-e2b")
        self.model_dispatch: str = _resolve_model("NEXUS_MODEL_DISPATCH", "claude-haiku-5-5")
        self.model_summary: str = _resolve_model("NEXUS_MODEL_SUMMARY", "claude-haiku-5-5")
        self.model_tts: str = _resolve_model("NEXUS_MODEL_TTS", "polly-standard")

        # Storage paths
        db_rel = os.getenv("RESCUEGRID_DB_PATH", "data/rescuegrid.db")
        data_rel = os.getenv("RESCUEGRID_DATA_DIR", "data")
        media_rel = os.getenv("RESCUEGRID_MEDIA_DIR", "data/media")

        self.db_path: Path = self._resolve_path(db_rel)
        self.data_dir: Path = self._resolve_path(data_rel)
        self.media_dir: Path = self._resolve_path(media_rel)
        self.priority_rules_path: Path = ROOT_DIR / "priority_rules.yaml"

    @staticmethod
    def _resolve_path(raw: str) -> Path:
        p = Path(raw)
        return p if p.is_absolute() else (ROOT_DIR / p)

    @property
    def model_map(self) -> Dict[str, str]:
        return {
            "vision": self.model_vision,
            "stt": self.model_stt,
            "normalize": self.model_normalize,
            "embeddings": self.model_embeddings,
            "duplicate": self.model_duplicate,
            "dispatch": self.model_dispatch,
            "summary": self.model_summary,
            "tts": self.model_tts,
        }


def get_settings() -> Settings:
    """Return fresh settings instance (reads current env vars for testability)."""
    return Settings()


@lru_cache(maxsize=1)
def load_priority_rules() -> dict:
    """Load deterministic scoring rules from priority_rules.yaml."""
    settings = get_settings()
    with open(settings.priority_rules_path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)
