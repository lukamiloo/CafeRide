#!/usr/bin/env bash
#
# CafeRide end-to-end runner: builds the C++ server, runs its unit tests,
# typechecks the web client, launches both together, and verifies the whole
# pipeline with the protocol smoke test. Ctrl+C stops everything.
#
# Usage:
#   ./scripts/dev.sh                          # real BLE backend + full verification
#   BACKEND_ARGS="--mock" ./scripts/dev.sh    # demo data
#   SMOKE=0 ./scripts/dev.sh                  # skip the smoke test
#   BACKEND_PORT=9002 FRONTEND_PORT=5173 ./scripts/dev.sh
#   BACKEND_ARGS="--device Hammer --hr Polar" ./scripts/dev.sh
#
# Note: the web client currently hardcodes the backend port (9002) in
# clients/web/src/main.ts. If you change BACKEND_PORT, update WS_URL there too.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_PORT="${BACKEND_PORT:-9002}"
FRONTEND_PORT="${FRONTEND_PORT:-5173}"
BACKEND_ARGS="${BACKEND_ARGS:-}"
RUN_SMOKE="${SMOKE:-1}"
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
    echo "warning: backend on :$BACKEND_PORT, but the web client connects to :9002" >&2
    echo "         (update WS_URL in clients/web/src/main.ts to match)" >&2
fi

if lsof -nP -iTCP:"$BACKEND_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "error: port $BACKEND_PORT is already in use (backend already running?)" >&2
    exit 1
fi

# 1. Build the C++ server.
echo "==> Building server"
cmake -S "$ROOT" -B "$ROOT/build" >/dev/null
cmake --build "$ROOT/build" -j

# 1.5 Run the unit tests (protocol + BLE parsers) — no hardware needed.
echo "==> Running unit tests"
(cd "$ROOT/build" && ctest --output-on-failure)

# 2. Typecheck the web client so TS errors surface before the server starts.
echo "==> Typechecking web client"
(cd "$ROOT/clients/web" && npx tsc --noEmit)

# 3. Start the backend.
echo "==> Starting backend on :$BACKEND_PORT"
if [[ "$BACKEND_ARGS" == *--mock* ]]; then
    echo "    sensor source: mock"
else
    echo "    sensor source: real BLE (BACKEND_ARGS=--mock for demo data)"
fi
# Intentional word splitting: BACKEND_ARGS is a user-supplied argument list.
# shellcheck disable=SC2206
EXTRA_ARGS=( $BACKEND_ARGS )
# The ${arr[@]+"${arr[@]}"} guard keeps bash 3.2 (macOS) happy under `set -u`:
# an empty array otherwise expands as "unbound variable".
"$ROOT/build/bin/caferide-backend" "$BACKEND_PORT" "${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}" &
BACKEND_PID=$!

# Fail fast if the backend could not bind.
sleep 0.5
if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    echo "error: backend failed to start" >&2
    exit 1
fi

# 4. Install web client dependencies if needed, then start Vite.
if [[ ! -d "$ROOT/clients/web/node_modules" ]]; then
    echo "==> Installing web client dependencies"
    (cd "$ROOT/clients/web" && npm install --no-audit --no-fund)
fi

echo "==> Starting web client on :$FRONTEND_PORT"
echo "    Open http://localhost:$FRONTEND_PORT  (Ctrl+C stops everything)"

cd "$ROOT/clients/web"
npm run dev -- --port "$FRONTEND_PORT" --strictPort &
FRONTEND_PID=$!

# 5. Verify the full pipeline: wait for the backend to accept connections,
#    then exercise every wire feature with the protocol smoke test.
if [[ "$RUN_SMOKE" == "1" ]]; then
    echo "==> Running end-to-end protocol smoke test"
    for _ in $(seq 1 30); do
        if lsof -nP -iTCP:"$BACKEND_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
            break
        fi
        sleep 0.2
    done
    # A failing smoke test is reported but does not kill the servers, so you
    # can still inspect the UI manually. (Against real BLE it exercises real
    # ERG/switch if the trainer is awake.)
    if node "$ROOT/scripts/protocol_smoke.mjs" "ws://127.0.0.1:$BACKEND_PORT"; then
        echo "==> Smoke test passed"
    else
        echo "==> Smoke test reported failures (servers still running)" >&2
    fi
fi

wait "$FRONTEND_PID"
