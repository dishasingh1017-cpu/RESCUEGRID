"""Local gazetteer resolver.

SAFETY INVARIANT #3:
Coordinates are NEVER invented by an AI model. All automatic lat/lng
assignments come exclusively from `data/gazetteer.json` via exact or fuzzy
matching, or from explicit coordinator manual input.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from difflib import SequenceMatcher
from functools import lru_cache
from typing import List, Optional

from backend.config import get_settings


@dataclass
class GazetteerMatch:
    gazetteer_id: str
    name: str
    ward: str
    lat: float
    lng: float
    confidence: str  # EXACT | APPROXIMATE
    matched_term: str
    score: float


@lru_cache(maxsize=1)
def load_gazetteer() -> List[dict]:
    settings = get_settings()
    path = settings.data_dir / "gazetteer.json"
    return json.loads(path.read_text(encoding="utf-8"))


def _clean_text(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9\s]", " ", s.lower())).strip()


# Common ward misspellings / word forms normalized before fuzzy matching
_WARD_TYPO_RE = re.compile(
    r"\b(?:ward|wrad|wrd|w)\s*[-:]?\s*(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twelv|thirteen|fourteen|fifteen|sixteen)\b",
    re.IGNORECASE,
)

_WORD_TO_NUM = {
    "one": "1",
    "two": "2",
    "three": "3",
    "four": "4",
    "five": "5",
    "six": "6",
    "seven": "7",
    "eight": "8",
    "nine": "9",
    "ten": "10",
    "eleven": "11",
    "twelve": "12",
    "twelv": "12",
    "thirteen": "13",
    "fourteen": "14",
    "fifteen": "15",
    "sixteen": "16",
}


def extract_canonical_ward(text: str) -> Optional[str]:
    m = _WARD_TYPO_RE.search(text or "")
    if not m:
        return None
    raw_num = m.group(1).lower()
    num = _WORD_TO_NUM.get(raw_num, raw_num)
    return f"Ward {num}"


def resolve_location(
    *,
    raw_text: str = "",
    location_text: Optional[str] = None,
    ward: Optional[str] = None,
    landmark: Optional[str] = None,
) -> Optional[GazetteerMatch]:
    """Resolve text/extracted fields against local gazetteer.json.

    Returns None when no trustworthy match exists so caller sets
    location_confidence = 'UNCLEAR' and lat = lng = None.
    """
    entries = load_gazetteer()
    candidates_text = " | ".join(filter(None, [landmark, location_text, ward, raw_text]))
    if not candidates_text.strip():
        return None

    cleaned_full = _clean_text(candidates_text)
    canonical_ward = extract_canonical_ward(candidates_text)

    # 1. Exact alias / landmark / school / hospital match first (highest precision)
    best_landmark: Optional[GazetteerMatch] = None
    for entry in entries:
        # If text explicitly specifies a ward (e.g. "Ward 1"), never match a landmark from a different ward
        if canonical_ward and entry["ward"].lower() != canonical_ward.lower():
            continue
        aliases = [entry["name"]] + entry.get("aliases", [])
        # Prefer specific landmarks/schools/hospitals over generic ward entries
        specificity_bonus = 0.15 if entry["type"] != "ward" else 0.0
        for alias in aliases:
            alias_clean = _clean_text(alias)
            if not alias_clean:
                continue
            # Word-boundary substring match
            if re.search(rf"\b{re.escape(alias_clean)}\b", cleaned_full):
                is_exact = entry["type"] != "ward" or canonical_ward == entry["ward"]
                score = min(1.0, (0.95 if is_exact else 0.85) + specificity_bonus)
                cand = GazetteerMatch(
                    gazetteer_id=entry["id"],
                    name=entry["name"],
                    ward=entry["ward"],
                    lat=float(entry["lat"]),
                    lng=float(entry["lng"]),
                    confidence="EXACT" if entry["type"] != "ward" else "APPROXIMATE",
                    matched_term=alias,
                    score=score,
                )
                if best_landmark is None or cand.score > best_landmark.score:
                    best_landmark = cand

    if best_landmark is not None:
        return best_landmark

    # 2. Canonical ward match (handles "Wrad 12", "Ward twelve", "W12", etc.)
    if canonical_ward:
        for entry in entries:
            if entry["ward"].lower() == canonical_ward.lower():
                return GazetteerMatch(
                    gazetteer_id=entry["id"],
                    name=entry["name"],
                    ward=entry["ward"],
                    lat=float(entry["lat"]),
                    lng=float(entry["lng"]),
                    confidence="APPROXIMATE",
                    matched_term=canonical_ward,
                    score=0.88,
                )

    # 3. Fuzzy match only on explicit location_text / landmark (NOT whole raw_text to avoid false positives on "old bridge")
    focus = _clean_text(" ".join(filter(None, [landmark, location_text])))
    if focus and len(focus) >= 5:
        best_fuzzy: Optional[GazetteerMatch] = None
        for entry in entries:
            for alias in [entry["name"]] + entry.get("aliases", []):
                alias_clean = _clean_text(alias)
                if len(alias_clean) < 5:
                    continue
                ratio = SequenceMatcher(None, focus, alias_clean).ratio()
                if ratio >= 0.82 and (best_fuzzy is None or ratio > best_fuzzy.score):
                    best_fuzzy = GazetteerMatch(
                        gazetteer_id=entry["id"],
                        name=entry["name"],
                        ward=entry["ward"],
                        lat=float(entry["lat"]),
                        lng=float(entry["lng"]),
                        confidence="APPROXIMATE",
                        matched_term=alias,
                        score=ratio,
                    )
        if best_fuzzy is not None:
            return best_fuzzy

    return None
