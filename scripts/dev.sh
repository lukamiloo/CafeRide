#!/usr/bin/env bash
#
# CafeRide dev runner: builds the C++ backend, then starts the backend and the
# Vite frontend together. Ctrl+C stops both.
#
# Usage:
#   ./scripts/dev.sh
#   BACKEND_PORT=9002 FRONTEND_PORT=5173 ./scripts/dev.sh
#
# Note: the frontend currently hardcodes the backend port (9002) in
# frontend/src/main.ts. If you change BACKEND_PORT, update WS_URL there too.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_PORT="${BACKEND_PORT:-9002}"
FRONTEND_PORT="${FRONTEND_PORT:-5173}"
BACKEND_PID=""
FRONTEND_PID=""

cleanup() {
    for pid in "$FRONTEND_PID" "$BACKEND_PID"; do
        if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
            kill "$pid" 2>/dev/null || true
            wait "$pid" 2>/dev/null || true
        fi
    done

    # npm can leave its vite child behind when the script is killed directly;
    # make sure nothing is still holding the dev-server port.
    if command -v lsof >/dev/null 2>&1; then
        lsof -tiTCP:"$FRONTEND_PORT" -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null || true
    fi
}
trap cleanup EXIT INT TERM HUP

if [[ "$BACKEND_PORT" != "9002" ]]; then
    echo "warning: backend on :$BACKEND_PORT, but the frontend connects to :9002" >&2
    echo "         (update WS_URL in frontend/src/main.ts to match)" >&2
fi

if lsof -nP -iTCP:"$BACKEND_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "error: port $BACKEND_PORT is already in use (backend already running?)" >&2
    exit 1
fi

echo "==> Building backend"
cmake -S "$ROOT" -B "$ROOT/build" >/dev/null
cmake --build "$ROOT/build" -j

echo "==> Starting backend on :$BACKEND_PORT"
"$ROOT/build/bin/caferide-backend" "$BACKEND_PORT" &
BACKEND_PID=$!

# Fail fast if the backend could not bind.
sleep 0.5
if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    echo "error: backend failed to start" >&2
    exit 1
fi

if [[ ! -d "$ROOT/frontend/node_modules" ]]; then
    echo "==> Installing frontend dependencies"
    (cd "$ROOT/frontend" && npm install --no-audit --no-fund)
fi

echo "==> Starting frontend on :$FRONTEND_PORT"
echo "    Open http://localhost:$FRONTEND_PORT  (Ctrl+C stops both)"

cd "$ROOT/frontend"
npm run dev -- --port "$FRONTEND_PORT" --strictPort &
FRONTEND_PID=$!
wait "$FRONTEND_PID"
