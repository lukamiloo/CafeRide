#!/usr/bin/env bash
#
# CafeRide full-launch runner.
#
# One command brings up the entire app end to end:
#   1. install JS deps (npm workspaces) if needed
#   2. build the C++ server + run its unit tests
#   3. typecheck the renderer (dashboard + HUD)
#   4. build the renderer and the desktop shell (Electron main process)
#   5. start the backend and the renderer dev server
#   6. launch the desktop app (dashboard window + pop-out HUD)
#   7. run the protocol smoke test (isolated mock backend)
#   8. stay running until the app closes, then tear everything down
#      (exits non-zero if the smoke test reported failures)
#
# Usage:
#   ./scripts/dev.sh                          # real BLE backend, full launch
#   BACKEND_ARGS="--mock" ./scripts/dev.sh    # demo data (no trainer needed)
#   SMOKE=0 ./scripts/dev.sh                  # skip the smoke test
#   DESKTOP=0 ./scripts/dev.sh                # server + renderer dev only
#   WITH_SUPABASE=1 ./scripts/dev.sh          # also enable local Supabase accounts
#   BACKEND_PORT=9002 FRONTEND_PORT=5173 ./scripts/dev.sh
#
# Cloud accounts (optional):
#   WITH_SUPABASE=1 reads API_URL + ANON_KEY from `npx supabase@latest status`
#   and exports CAFERIDE_SUPABASE_URL / CAFERIDE_SUPABASE_ANON_KEY for the
#   desktop app. The local stack must already be running (`npx supabase@latest
#   start`); this script never starts or modifies it. Without the flag the app
#   runs local-only (Account tab shows "not configured"). To point at another
#   server instead, export manually before launching:
#     CAFERIDE_SUPABASE_URL=https://api.example.com \
#     CAFERIDE_SUPABASE_ANON_KEY=<publishable/anon key> ./scripts/dev.sh
#   Optional: CAFERIDE_SUPABASE_GOOGLE_ENABLED=1, CAFERIDE_SUPABASE_REDIRECT_URL.
#
# Ctrl+C, or closing the desktop app's main window, stops everything.
#
# Note: the desktop app receives the backend address through
# CAFERIDE_BACKEND_WS_URL (passed to Electron below) and does not spawn a
# second backend. A plain browser dashboard still defaults to :9002, so keep
# BACKEND_PORT=9002 if you open the Vite URL directly.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BACKEND_PORT="${BACKEND_PORT:-9002}"
FRONTEND_PORT="${FRONTEND_PORT:-5173}"
BACKEND_ARGS="${BACKEND_ARGS:-}"
RUN_SMOKE="${SMOKE:-1}"
RUN_DESKTOP="${DESKTOP:-1}"
SMOKE_FAILED=0

BACKEND_PID=""
FRONTEND_PID=""
DESKTOP_PID=""
SMOKE_BACKEND_PID=""
DESKTOP_LOG="${TMPDIR:-/tmp}/caferide-desktop.log"

# Electron binary path differs by platform.
electron_bin() {
    if [[ -d "$ROOT/node_modules/electron/dist/Electron.app" ]]; then
        echo "$ROOT/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
    else
        echo "$ROOT/node_modules/electron/dist/electron"
    fi
}

cleanup() {
    for pid in "$SMOKE_BACKEND_PID" "$DESKTOP_PID" "$FRONTEND_PID" "$BACKEND_PID"; do
        if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
            kill "$pid" 2>/dev/null || true
            wait "$pid" 2>/dev/null || true
        fi
    done

    # Kill the actual Electron app (npx may not propagate the signal) and any
    # stray Vite child holding the dev-server port.
    if [[ -n "$DESKTOP_PID" ]] && command -v pkill >/dev/null 2>&1; then
        pkill -f "$ROOT/node_modules/electron/dist" 2>/dev/null || true
    fi
    if command -v lsof >/dev/null 2>&1; then
        lsof -tiTCP:"$FRONTEND_PORT" -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null || true
    fi
}
trap cleanup EXIT INT TERM HUP

# ---- Protocol codegen freshness -------------------------------------------

echo "==> Checking generated protocol files"
node "$ROOT/scripts/gen_protocol.mjs" --check

# ---- 0. Preflight ---------------------------------------------------------

if [[ "$BACKEND_PORT" != "9002" ]]; then
    echo "note: desktop app will use ws://localhost:$BACKEND_PORT; plain browser dev defaults to :9002" >&2
fi

if lsof -nP -iTCP:"$BACKEND_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
    echo "error: port $BACKEND_PORT is already in use (backend already running?)" >&2
    exit 1
fi

if [[ ! -d "$ROOT/node_modules" ]]; then
    echo "==> Installing JS dependencies"
    (cd "$ROOT" && npm install --no-audit --no-fund)
fi

# ---- 0b. Local Supabase auth (optional) -----------------------------------

if [[ -n "${WITH_SUPABASE:-}" && "${WITH_SUPABASE}" != "0" ]]; then
    if [[ "${WITH_SUPABASE}" != "1" ]]; then
        echo "error: WITH_SUPABASE only accepts 1 (got '$WITH_SUPABASE')." >&2
        echo "       Use WITH_SUPABASE=1 ./scripts/dev.sh with the local Supabase stack already running." >&2
        exit 1
    fi
    echo "==> Configuring local Supabase accounts"
    if ! SUPABASE_ENV_OUTPUT="$(node "$ROOT/scripts/supabase-local-env.mjs")"; then
        echo "error: could not configure local Supabase accounts (see message above)." >&2
        echo "       Start the stack first: npx supabase@latest start" >&2
        echo "       then rerun: WITH_SUPABASE=1 ./scripts/dev.sh" >&2
        exit 1
    fi
    # shellcheck disable=SC2086
    eval "$SUPABASE_ENV_OUTPUT"
    echo "    Auth server: $CAFERIDE_SUPABASE_URL (local CLI stack)"
    if [[ "${CAFERIDE_SUPABASE_GOOGLE_ENABLED:-}" == "1" ]]; then
        echo "    Google sign-in: enabled via CAFERIDE_SUPABASE_GOOGLE_ENABLED=1"
    fi
fi

# npm 11 blocks postinstall scripts, so the Electron binary may be missing.
if [[ "$RUN_DESKTOP" == "1" ]] && [[ ! -x "$(electron_bin)" ]]; then
    echo "==> Installing Electron binary"
    (cd "$ROOT" && node node_modules/electron/install.js)
    if [[ -d "$ROOT/node_modules/electron/dist/Electron.app" ]]; then
        xattr -dr com.apple.quarantine "$ROOT/node_modules/electron/dist/Electron.app" 2>/dev/null || true
    fi
fi

# ---- 1. Server ------------------------------------------------------------

echo "==> Building server"
cmake -S "$ROOT" -B "$ROOT/build" >/dev/null
cmake --build "$ROOT/build" -j

echo "==> Running unit tests"
(cd "$ROOT/build" && ctest --output-on-failure)

# ---- 2. Renderer ----------------------------------------------------------

echo "==> Typechecking renderer"
(cd "$ROOT/clients/renderer" && npx tsc --noEmit)

echo "==> Running renderer unit tests"
(cd "$ROOT/clients/renderer" && npm test)

# ---- 3. Desktop app -------------------------------------------------------

if [[ "$RUN_DESKTOP" == "1" ]]; then
    echo "==> Building renderer"
    (cd "$ROOT/clients/renderer" && npm run build)
    echo "==> Building desktop shell"
    (cd "$ROOT/clients/desktop" && npm run build)
fi

# ---- 4. Backend -----------------------------------------------------------

echo "==> Starting backend on :$BACKEND_PORT"
if [[ "$BACKEND_ARGS" == *--mock* ]]; then
    echo "    sensor source: mock"
else
    echo "    sensor source: real BLE (BACKEND_ARGS=--mock for demo data)"
fi
# Intentional word splitting: BACKEND_ARGS is a user-supplied argument list.
# shellcheck disable=SC2206
EXTRA_ARGS=( $BACKEND_ARGS )
# The ${arr[@]+"${arr[@]}"} guard keeps bash 3.2 (macOS) happy under `set -u`.
"$ROOT/build/bin/caferide-backend" "$BACKEND_PORT" "${EXTRA_ARGS[@]+"${EXTRA_ARGS[@]}"}" &
BACKEND_PID=$!

sleep 0.5
if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    echo "error: backend failed to start" >&2
    exit 1
fi

# ---- 5. Renderer dev server (the desktop dashboard window loads this) -----

echo "==> Starting renderer dev server on :$FRONTEND_PORT"
cd "$ROOT/clients/renderer"
npm run dev -- --port "$FRONTEND_PORT" --strictPort &
FRONTEND_PID=$!
cd "$ROOT"

# Wait for Vite to listen before the desktop window points at it (avoids the
# ERR_CONNECTION_REFUSED race on the dashboard).
for _ in $(seq 1 50); do
    if lsof -nP -iTCP:"$FRONTEND_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
        break
    fi
    sleep 0.2
done

# ---- 6. Desktop app -------------------------------------------------------

if [[ "$RUN_DESKTOP" == "1" ]]; then
    if [[ -x "$(electron_bin)" ]]; then
        echo "==> Launching desktop app"
        (
            cd "$ROOT/clients/desktop"
            exec env CAFERIDE_DASHBOARD_URL="http://localhost:$FRONTEND_PORT" \
                CAFERIDE_BACKEND_WS_URL="ws://localhost:$BACKEND_PORT" \
                npx electron .
        ) >"$DESKTOP_LOG" 2>&1 &
        DESKTOP_PID=$!
    else
        echo "==> Skipping desktop app (Electron binary missing)" >&2
        echo "    Fix: node node_modules/electron/install.js" >&2
    fi
fi

# ---- 7. Smoke test --------------------------------------------------------

if [[ "$RUN_SMOKE" == "1" ]]; then
    echo "==> Running end-to-end protocol smoke test (isolated mock backend)"
    # The smoke test switches sensors (trainer + companion independence),
    # drives ERG and starts/removes a short test workout. Run it against a
    # throwaway mock backend on its own port and temporary workout library so
    # it never touches the live app backend / real trainer (no sensor
    # reconnect, no ERG changes, no test workout appearing in the UI) and
    # never mutates ~/.caferide/workouts.
    SMOKE_PORT="${SMOKE_PORT:-}"
    if [[ -z "$SMOKE_PORT" ]]; then
        for p in $(seq 19002 19020); do
            if ! lsof -nP -iTCP:"$p" -sTCP:LISTEN >/dev/null 2>&1; then
                SMOKE_PORT="$p"
                break
            fi
        done
    fi
    if [[ -z "$SMOKE_PORT" ]]; then
        echo "==> Skipping smoke test (no free port found)" >&2
    else
        SMOKE_LIB="$(mktemp "${TMPDIR:-/tmp}/caferide-smoke-workouts.XXXXXX")"
        rm -f "$SMOKE_LIB" # let the backend seed presets into a fresh file
        CAFERIDE_WORKOUTS_FILE="$SMOKE_LIB" \
            "$ROOT/build/bin/caferide-backend" "$SMOKE_PORT" --mock >/dev/null 2>&1 &
        SMOKE_BACKEND_PID=$!
        for _ in $(seq 1 30); do
            if lsof -nP -iTCP:"$SMOKE_PORT" -sTCP:LISTEN >/dev/null 2>&1; then
                break
            fi
            sleep 0.2
        done
        if node "$ROOT/scripts/protocol_smoke.mjs" "ws://127.0.0.1:$SMOKE_PORT"; then
            echo "==> Smoke test passed"
        else
            echo "==> Smoke test reported failures" >&2
            SMOKE_FAILED=1
        fi
        kill "$SMOKE_BACKEND_PID" 2>/dev/null || true
        wait "$SMOKE_BACKEND_PID" 2>/dev/null || true
        SMOKE_BACKEND_PID=""
        rm -f "$SMOKE_LIB"
    fi
fi

# ---- 8. Stay up until the app closes --------------------------------------
echo "==> CafeRide is running."
echo "    Dashboard: http://localhost:$FRONTEND_PORT"
echo "    Backend:   ws://localhost:$BACKEND_PORT"
[[ -n "$DESKTOP_PID" ]] && echo "    Desktop log: $DESKTOP_LOG"
echo "    Close the desktop app (or Ctrl+C) to stop everything."

while true; do
    if [[ -n "$DESKTOP_PID" ]] && ! kill -0 "$DESKTOP_PID" 2>/dev/null; then
        echo "==> Desktop app closed; shutting down"
        break
    fi
    if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
        echo "==> Backend exited; shutting down"
        break
    fi
    if ! kill -0 "$FRONTEND_PID" 2>/dev/null; then
        echo "==> Web client exited; shutting down"
        break
    fi
    sleep 1
done

if [[ "$SMOKE_FAILED" == "1" ]]; then
    echo "==> Smoke test failed" >&2
    exit 1
fi
