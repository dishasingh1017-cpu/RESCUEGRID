# RescueGrid — AI-Powered Disaster Relief Coordination Console

RescueGrid is an emergency control-room assistant designed for flood and storm response. It ingests multimodal field reports (text messages, flood photos, voice recordings, and bulk CSV/ZIP manifests), normalizes them into structured incident records, detects likely duplicates without auto-merging, ranks incidents via a transparent deterministic priority engine, and matches available boats, water tankers, and medical teams with human-in-the-loop dispatch approval.

## Architecture Overview

```mermaid
flowchart TD
    IN[Multimodal Intake: Text / Photo / Voice / Bulk ZIP] --> NEXUS[backend/nexus_client.py<br/>Plain httpx OpenAI-compatible Gateway]
    IN --> DET[Deterministic Regex + Hinglish Extractor]
    NEXUS -->|Strict Pydantic v2 + 1 Retry| NORM[Normalization & Evidence Quotes]
    DET -->|Union of Life-Threat Signals| NORM
    NORM --> GAZ[Local Gazetteer Lookup<br/>data/gazetteer.json]
    GAZ -->|UNCLEAR -> No Coordinates| TRAY[Unlocated Incidents Tray]
    GAZ -->|Exact/Approx Coords| PRI[Deterministic Priority Engine<br/>priority_rules.yaml]
    TRAY --> PRI
    PRI --> DUP[Duplicate Detection<br/>Stage A Rules + Stage B Embeddings/Judge]
    DUP -->|PENDING Only - Coordinator Confirms| DB[(SQLite + Unique Active Resource Lock)]
    DB --> MATCH[Rule-Based Resource Matcher<br/>Haversine + Capacity Fit]
    MATCH -->|0 Available| ALERT[Persistent P1 Red Alert + Preemption Suggestion]
    MATCH -->|RECOMMENDED| DISP[Coordinator Approval Gate<br/>HTTP 409 Without Approval]
    DISP -->|Approved| BRIEF[Briefing Script + TTS Audio]
    BRIEF --> FIELD[/field Mobile Response Team View]
```

## AI Gateway & Nexus Configuration

All AI inference routes **exclusively** through `backend/nexus_client.py` using plain `httpx` (no third-party AI SDKs are imported anywhere). By default, `NEXUS_BASE_URL` targets `https://nexusapi.navigatelabs.ai` (OpenAI-compatible REST gateway) using `NEXUS_API_KEY`, and also supports Google Gemini `v1beta` REST when `NEXUS_BASE_URL` points to `https://generativelanguage.googleapis.com/v1beta`.

Verified working Nexus model mapping:

| Capability | Env Variable | Working Nexus Model | Endpoint |
| :--- | :--- | :--- | :--- |
| Image understanding | `NEXUS_MODEL_VISION` | `gemma-4-e2b` | `POST /chat/completions` |
| Speech-to-text | `NEXUS_MODEL_STT` | `whisper-1` | `POST /audio/transcriptions` |
| Report normalization | `NEXUS_MODEL_NORMALIZE` | `gpt-6-luna` | `POST /chat/completions` |
| Embeddings | `NEXUS_MODEL_EMBEDDINGS` | `text-embedding-3-small` | `POST /embeddings` |
| Duplicate judgement | `NEXUS_MODEL_DUPLICATE` | `gemma-4-e2b` | `POST /chat/completions` |
| Dispatch explanation | `NEXUS_MODEL_DISPATCH` | `claude-haiku-5-5` | `POST /chat/completions` |
| Summaries & briefings | `NEXUS_MODEL_SUMMARY` | `nova-micro` | `POST /chat/completions` |
| Text-to-speech | `NEXUS_MODEL_TTS` | `polly-standard` | `POST /audio/speech` |

### Graceful Degradation (Zero Faked AI Outputs)
On startup, `GET /api/health/models` inspects `/models` and probes each configured capability. Whenever `NEXUS_API_KEY` is unconfigured or a model probe fails (e.g. `402`/`403`/unlisted):
- The console displays an explicit capability degradation banner listing the offline models.
- Unavailable models are skipped cleanly at runtime so deterministic regex/Hinglish extraction and local gazetteer matching remain active.
- Photo/voice reports without AI vision/STT surface an inline **Manual Fallback Annotation** form alongside the `<img>` and `<audio>` players so operators can review and annotate directly.
- Never fabricates LLM responses or synthetic coordinates.

## Safety Invariants (Code + Tests)

1. **Approval Gate (`HTTP 409`)**: `POST /api/assignments/{id}/dispatch` strictly rejects any dispatch without a persisted coordinator approval record (`approved_by`, `approved_at`).
2. **Non-Downgradeable P1 Life Threats**: A `life_threat=True` incident is locked to `P1-CRITICAL` regardless of missing counts, unclear location, or AI output (verified with a Hypothesis property-based test).
3. **Zero Invented Coordinates**: Lat/lng coordinates come strictly from `data/gazetteer.json` or explicit coordinator input; vague locations receive `location_confidence=UNCLEAR` and are held in the Unlocated Incidents Tray.
4. **No Double-Assignment**: Enforced via SQLite `UNIQUE(active_resource_lock)` on `assignments` plus transactional savepoints and a multi-threaded concurrency test.
5. **Explicit Flagging**: `LOCATION_UNCLEAR`, `COUNT_UNKNOWN`, `UNFULFILLED_NEED`, `DUPLICATE_PENDING`, and `MAINTENANCE` resources are surfaced prominently.
6. **No Silent Queuing**: When `0` resources of a needed type are available, `UNFULFILLED_NEED` is raised immediately with a persistent top red alert strip and optional coordinator-approved preemption suggestion.
7. **Human-Confirmed Deduplication**: Duplicate candidates start `PENDING` (with side-by-side comparison and unmerge support) and never auto-merge; cross-ward false-positive traps are blocked.
8. **Schema Validation & Audit Trail**: LLM JSON outputs are validated with Pydantic v2 (1 automatic retry, then `NEEDS_MANUAL_REVIEW`), and all AI calls and coordinator actions are written to `audit_log`.

## Quick Start

1. Copy `.env.example` to `.env` and optionally populate `NEXUS_BASE_URL` and `NEXUS_API_KEY`:
   ```bash
   cp .env.example .env
   ```
2. Install dependencies (if not already installed):
   ```bash
   python3 -m pip install -r backend/requirements.txt
   npm install
   ```
3. Launch both backend (port `8010`) and frontend/proxy (port `3000`) and seed initial resources:
   ```bash
   chmod +x run.sh
   ./run.sh
   ```
4. Open `http://localhost:3000` (Coordinator Console) and `http://localhost:3000/field` (Field Team Mobile View).

### Single-Command Demo State Reset
```bash
curl -X POST http://localhost:3000/api/demo/reset
```
Or click **Reset Demo** in the console toolbar.

### Running Tests & Evaluation
```bash
python3 -m pytest -v
python3 evaluate.py
```
