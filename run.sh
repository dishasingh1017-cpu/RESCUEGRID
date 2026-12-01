#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [[ -f ".env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source ".env"
  set +a
fi

echo "[RescueGrid] Generating synthetic placeholder media if missing..."
python3 scripts/generate_placeholder_media.py >/dev/null

echo "[RescueGrid] Initializing SQLite database and seeding resources..."
python3 - <<'PY'
from backend.database import init_db, session_scope
from backend.models import Resource
from backend.services.seeder import reset_database

init_db()
with session_scope() as db:
    if db.query(Resource).count() == 0:
        reset_database(db, actor="run.sh")
print("[RescueGrid] Database ready.")
PY

echo "[RescueGrid] Starting FastAPI backend on :8010 and Express/Vite frontend on :3000..."
python3 -m uvicorn backend.main:app --host 0.0.0.0 --port 8010 &
BACKEND_PID=$!

cleanup() {
  if kill -0 "$BACKEND_PID" 2>/dev/null; then
    kill "$BACKEND_PID" 2>/dev/null || true
  fi
}
trap cleanup EXIT INT TERM

for _ in $(seq 1 40); do
  if python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8010/api/health', timeout=1)" 2>/dev/null; then
    break
  fi
  sleep 0.25
done

npx tsx server.ts --port 3000
