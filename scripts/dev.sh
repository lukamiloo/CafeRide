#!/usr/bin/env bash
#
# CafeRide end-to-end runner: builds the C++ server, runs its unit tests,
# typechecks the web client, builds + launches the Electron desktop app (main
# window + pop-out HUD), and verifies the pipeline with the protocol smoke
# test. Ctrl+C stops everything.
#
# Usage:
#   ./scripts/dev.sh                          # real BLE backend + full verification
#   BACKEND_ARGS="--mock" ./scripts/dev.sh    # demo data
#   SMOKE=0 ./scripts/dev.sh                  # skip the smoke test
#   DESKTOP=0 ./scripts/dev.sh                # skip the desktop app
#   BACKEND_PORT=9002 FRONTEND_PORT=5173 ./scripts/dev.sh
#
# Note: the web client hardcodes the backend port (9002) in
# clients/web/src/main.ts. If you change BACKEND_PORT, update WS_URL there too.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_PORT="${BACKEND_PORT:-9002}"
FRONTEND_PORT="${FRONTEND_PORT:-5173}"
BACKEND_ARGS="${BACKEND_ARGS:-}"
RUN_SMOKE="${SMOKE:-1}"
RUN_DESKTOP="${DESKTOP:-1}"
BACKEND_PID=""
FRONTEND_PID=""
DESKTOP_PID=""

cleanup() {
    for pid in "$DESKTOP_PID" "$FRONTEND_PID" "$BACKEND_PID"; do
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

# 0. Install JS dependencies (npm workspaces: web + desktop + shared core).
if [[ ! -d "$ROOT/node_modules" ]]; then
    echo "==> Installing JS dependencies"
    (cd "$ROOT" && npm install --no-audit --no-fund)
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

# 3. Build the desktop app (Electron main process + HUD renderer).
if [[ "$RUN_DESKTOP" == "1" ]]; then
    echo "==> Building desktop app"
    (cd "$ROOT/clients/desktop" && npm run build)
fi

# 4. Start the backend.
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

# 5. Start the web client (the desktop main window loads it from :$FRONTEND_PORT).
echo "==> Starting web client on :$FRONTEND_PORT"
echo "    Open http://localhost:$FRONTEND_PORT  (Ctrl+C stops everything)"

cd "$ROOT/clients/web"
npm run dev -- --port "$FRONTEND_PORT" --strictPort &
FRONTEND_PID=$!

# Wait for the web dev server to actually listen before launching the desktop
# app, otherwise the main window races it and shows ERR_CONNECTION_REFUSED.
for _ in $(seq 1 50); do
    if lsof -nP -iTCP:"$FRONTEND_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
        break
    fi
    sleep 0.2
done

# 6. Launch the desktop app (dashboard window + pop-out HUD).
if [[ "$RUN_DESKTOP" == "1" ]]; then
    if [[ -d "$ROOT/node_modules/electron/dist/Electron.app" ]] || [[ -x "$ROOT/node_modules/.bin/electron" ]]; then
        echo "==> Launching desktop app"
        DESKTOP_LOG="${TMPDIR:-/tmp}/caferide-desktop.log"
        cd "$ROOT/clients/desktop"
        npx electron . >"$DESKTOP_LOG" 2>&1 &
        DESKTOP_PID=$!
        cd "$ROOT"
    else
        echo "==> Skipping desktop app (electron binary missing)"
        echo "    Fix: node node_modules/electron/install.js"
    fi
fi

# 7. Verify the full pipeline: wait for the backend to accept connections,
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

# 8. Keep running until the desktop app closes (or the backend/web client
#    exits); the EXIT trap then tears the rest down. Closing the desktop app's
#    main window quits Electron, which this loop detects, shutting down the
#    backend and web client too.
echo "==> Running (close the desktop app or press Ctrl+C to stop)"
while true; do
    if [[ -n "$DESKTOP_PID" ]] && ! kill -0 "$DESKTOP_PID" 2>/dev/null; then
        echo "==> Desktop app closed; shutting down"
        break
    fi
    if [[ -n "$BACKEND_PID" ]] && ! kill -0 "$BACKEND_PID" 2>/dev/null; then
        echo "==> Backend exited; shutting down"
        break
    fi
    if [[ -n "$FRONTEND_PID" ]] && ! kill -0 "$FRONTEND_PID" 2>/dev/null; then
        echo "==> Web client exited; shutting down"
        break
    fi
    sleep 1
done
