# CafeRide Desktop Packaging

This document covers the desktop packaging foundation and Electron backend
lifecycle in `clients/desktop`. The longer-term product and update roadmap lives in
[`plans/LOCAL_ONLY_INSTALLABLE_BETA.md`](plans/LOCAL_ONLY_INSTALLABLE_BETA.md).

## Current scope (Steps 1–2 — packaging foundation + backend lifecycle)

Implemented in **Step 1**:

- `electron-builder` configuration in `clients/desktop/package.json` (`build` field).
- Linux targets configured as **AppImage** and `deb`; macOS `dmg` and Windows `nsis`
  targets are placeholders for later platform work.
- The built Electron main/preload scripts (`dist-electron/`) and production
  dependencies are packed into `resources/app.asar`.
- The built renderer (`clients/renderer/dist`, dashboard + HUD) is copied to
  `resources/renderer/dist` via `extraResources`.
- Packaged `app.isPackaged` paths resolve through `rendererDistDir()` in
  `clients/desktop/electron/renderer-assets.ts`:
  - packaged: `<process.resourcesPath>/renderer/dist`
  - development/file build: `clients/renderer/dist` relative to `dist-electron`
  - `CAFERIDE_DASHBOARD_URL` / `CAFERIDE_HUD_URL` env overrides are unchanged.
- Product metadata: product name `CafeRide`, app id `app.caferide.desktop`, Linux
  executable `caferide`, and a 512×512 icon at `clients/desktop/resources/icon.png`.
- Root convenience scripts (`package:dir`, `package:linux`, `package:mac`,
  `package:win`) and matching scripts in `clients/desktop/package.json`.
- Unpacked output directory `clients/desktop/release/` is gitignored.

Implemented in **Step 2**:

- A dedicated main-process backend manager in
  `clients/desktop/electron/backend-process.ts` (Electron-free, with pure planning
  helpers in `backend-config.ts`, `backend-contract.ts` and rotating log in
  `backend-log.ts`).
- **Packaged backend resolution** uses
  `<process.resourcesPath>/backend/<process.platform>/caferide-backend`
  (`caferide-backend.exe` on `win32`). `<process.resourcesPath>/lib` is the optional
  SimpleBLE runtime library directory; when it exists it is prepended to
  `LD_LIBRARY_PATH` (Linux), `DYLD_LIBRARY_PATH` (macOS) or `PATH` (Windows).
  `CAFERIDE_BACKEND_BIN` overrides the binary path.
- **Dynamic port + runtime WebSocket address:** packaged managed backends reserve a
  free localhost port (or use `CAFERIDE_BACKEND_PORT` when explicitly pinned with
  preflight conflict detection). Main injects `ws://127.0.0.1:<port>` through the
  narrow, validated preload bridge (`window.caferide.backend` /
  `window.caferideHud.backend`), so the dashboard and pop-out HUD no longer assume a
  hardcoded port. Plain browser dev keeps the `ws://<location.hostname>:9002`
  fallback.
- **Development compatibility:** `./scripts/dev.sh` still starts the backend itself
  and now passes `CAFERIDE_BACKEND_WS_URL="ws://localhost:$BACKEND_PORT"` to Electron,
  so dev Electron attaches to the existing backend (`external` mode) without
  double-spawning one. Plain non-packaged Electron with no env defaults to
  `ws://localhost:9002` (`CAFERIDE_BACKEND_PORT` overrides the port).
  `CAFERIDE_BACKEND_SPAWN=1` opts into managing the dev build
  (`<repo>/build/bin/caferide-backend`) with a dynamic port.
- **Spawn environment:** explicit `HOME`, `CAFERIDE_WORKOUTS_FILE` (default
  `~/.caferide/workouts`), optional bundled library paths, and
  `CAFERIDE_BACKEND_ARGS` (e.g. `--mock` for tests). Existing
  `CAFERIDE_WORKOUTS_FILE` overrides are preserved. The backend inherits non-secret
  parent environment variables for normal OS runtime operation.
- **Readiness + status UI:** main waits for the managed backend's WebSocket port to
  accept connections and broadcasts status (`starting`, `ready`, `restarting`,
  `error`) to all windows. The dashboard shows a quiet startup/restarting banner and
  maps fatal failures to clear user-facing messages (missing binary, non-executable
  binary, missing library, port conflict, crashed repeatedly) instead of raw stderr
  or a blank window.
- **Logging:** backend stdout/stderr and main lifecycle lines append to
  `<userData>/logs/backend.log` (override: `CAFERIDE_BACKEND_LOG_FILE`), rotating at
  1 MiB keeping three backups.
- **Restart policy:** unexpected crashes restart with capped exponential backoff
  (500 ms → 1 s → 2 s, max 3 attempts; the counter resets after 30 s of ready
  runtime). Repeated crashes or fatal binary/library failures stop retrying and show
  the error banner.
- **Single instance + clean quit:** `app.requestSingleInstanceLock()` makes a second
  launch focus the existing window without spawning another backend. Quitting sends
  `SIGTERM`, escalates to `SIGKILL` after 3 s, and has synchronous exit/signal
  fallbacks so no orphan backend remains.

Not implemented in this step (owned by later plan steps):

- Bundling `caferide-backend` and SimpleBLE runtime libraries into `extraResources`,
  third-party notices/licensing, and installing/linking SimpleBLE reproducibly.
  Until Step 3 adds the `extraResources` entry and builds the bundled binary, an
  unpacked packaged app intentionally shows the clear missing-backend error banner.
- Packaged runtime configuration / local-only feature flags (Step 4).
- `electron-updater`, release feed, signing/notarization, or installer publishing.
- Windows/macOS runtime verification; those targets are config-only stubs so far.

## Prerequisites

- Node.js 22+ and npm 10+ (repo uses npm workspaces from the root).
- A desktop Linux machine (X11/Wayland) for packaging and launching; CI verifies the
  unpacked layout only. Locally, launching the unprivileged `linux-unpacked/caferide`
  binary on a machine without a setuid `chrome-sandbox` requires `--no-sandbox` for
  ad-hoc development runs (AppImage/installer sandbox behaviour is tracked in later
  packaging work).
- Network access on first run: `electron-builder` downloads the Electron distribution
  if it is not already cached, and `npm ci`/`npm install` installs workspace deps.
  Electron is pinned to an exact version (`45.7.0`) in `clients/desktop/package.json`
  because `electron-builder` requires an exact Electron version.
- `npm install` from the repository root has been run (workspace layout).
- Building AppImage/`.deb` installers (not just `--dir`) may require additional
  system packaging tools/libraries depending on the distro; `package:dir` needs no
  installer tooling.

## Commands

Run from the repository root unless noted:

```sh
# Build renderer + desktop only (no packaging)
npm run package:prepare

# Unpacked packaged app for the current platform (fast development spike)
npm run package:dir

# Platform installers
npm run package:linux   # AppImage + .deb (Linux host)
npm run package:mac     # dmg (macOS host; config stub for now)
npm run package:win     # NSIS (Windows host; config stub for now)
```

The root scripts build `clients/renderer/dist` and `clients/desktop/dist-electron`,
then invoke `electron-builder` in `clients/desktop`. Workspace equivalents are also
available:

```sh
cd clients/desktop
npm run build
npm run package:dir
npm run package:linux
npm run package:mac
npm run package:win
```

### Runtime env overrides

| Variable | Purpose |
| --- | --- |
| `CAFERIDE_BACKEND_WS_URL` | Attach to an already-running backend (external mode); used by `dev.sh` and E2E. Validated `ws://`/`wss://` URL. |
| `CAFERIDE_BACKEND_PORT` | Plain-dev external port (default `9002`) or a pinned managed port (preflight conflict checked). |
| `CAFERIDE_BACKEND_SPAWN=1` | Opt into managing `<repo>/build/bin/caferide-backend` in non-packaged Electron. |
| `CAFERIDE_BACKEND_BIN` | Explicit backend executable path override. |
| `CAFERIDE_BACKEND_ARGS` | Extra backend CLI arguments, e.g. `--mock` for dev/test runs. |
| `CAFERIDE_BACKEND_LIB_DIR` | Override the bundled SimpleBLE runtime library directory. |
| `CAFERIDE_WORKOUTS_FILE` | Workout library file passed to the backend. |
| `CAFERIDE_BACKEND_LOG_FILE` | Override the rotating backend log path. |
| `CAFERIDE_DASHBOARD_URL` / `CAFERIDE_HUD_URL` | Existing dev renderer URL overrides. |

## Unpacked output layout (Linux, `package:dir`)

```text
clients/desktop/release/linux-unpacked/
├── caferide                       # Electron executable (executableName)
├── resources/
│   ├── app.asar                   # dist-electron/main.js, preloads, package.json, prod deps
│   ├── renderer/
│   │   └── dist/
│   │       ├── index.html         # dashboard
│   │       ├── hud.html           # pop-out HUD
│   │       └── assets/            # hashed JS/CSS referenced with relative ./ paths
│   └── backend/                   # populated by Step 3 packaging (not yet bundled)
│       └── linux/
│           └── caferide-backend   # process.platform subfolder: linux / darwin / win32
└── ...
```

Step 3 will bundle `caferide-backend` into
`resources/backend/<process.platform>/caferide-backend[.exe]` and SimpleBLE runtime
libraries into `resources/lib`. The backend manager already resolves that layout and
the library path seam; it does not yet add the electron-builder `extraResources`
entries.

`clients/renderer/dist` is built by Vite with `base: "./"` so the `file://` load in
packaged Electron resolves relative assets correctly.

## Development workflow compatibility

- `./scripts/dev.sh` and `cd clients/desktop && npm run build` remain the dev entry
  points. `dev.sh` starts the backend on `BACKEND_PORT` (default `9002`), exports
  `CAFERIDE_BACKEND_WS_URL` to Electron, and Electron attaches externally without
  spawning another backend.
- In development (`app.isPackaged === false`), windows keep loading the Vite dev
  server / local `clients/renderer/dist` paths as before. Without an env override
  Electron points at `ws://localhost:9002` (the historical browser default).
- In packaged builds (`package:dir`), the dashboard and HUD load from
  `resources/renderer/dist`; Electron starts the bundled backend automatically when
  Step 3 provides it. Without a bundled binary, the app still loads its full UI and
  shows a clear “sensor service is missing” banner instead of a blank window.

## Verification

```sh
cd clients/renderer
npx tsc --noEmit && npm test && npm run build

cd ../desktop
npm run build

cd ../..
npm run package:prepare && npm run package:dir
# Check resources/renderer/dist/{index.html,hud.html}, resources/app.asar and
# dist-electron/backend-*.js inside app.asar
```

CI (`.github/workflows/ci.yml`, Ubuntu job) runs `npm run package:dir` and checks the
unpacked output contains the executable, renderer entry pages and `app.asar`.
Backend lifecycle/pure logic is covered by renderer Vitest specs
(`backend-config.test.ts`, `backend-log.test.ts`, `backend-url.test.ts`,
`backend-status.test.ts`) that CI runs without Electron or BLE hardware.

### Verification notes (Steps 1–2, 2026-12-27)

- Locally on Linux: renderer `npx tsc --noEmit`, `npm test` (102 files / 1,155
  tests), `npm run build`; desktop `npm run build`; root `npm run package:prepare`
  and `npm run package:dir`.
- Packaged layout: `release/linux-unpacked/` has `caferide` (no missing `ldd`
  libraries), `app.asar` with `dist-electron/{main,preload,preload-hud,backend-*}.js`
  and production deps, and `resources/renderer/dist/{index.html,hud.html}`.
- Packaged runtime checks on Linux (`--no-sandbox`, isolated temp `HOME` /
  `--user-data-dir`, `CAFERIDE_BACKEND_ARGS=--mock`):
  - Without a bundled backend, the dashboard loads and shows the missing-sensor-
    service error banner (`role="alert"`) and writes the failure to
    `<userData>/logs/backend.log` (no blank window).
  - With `build/bin/caferide-backend` temporarily copied to
    `resources/backend/linux/caferide-backend` for verification, Electron spawned
    the backend on a dynamic loopback port, the dashboard reached “Ready · 5 sensors”
    over WebSocket, a second launch exited immediately without adding a backend,
    killing the backend process triggered the 500 ms restart and returned to ready,
    and `SIGTERM` quit shut the backend down cleanly with no orphan process. The
    temporary copied binary was removed afterward.
- Not verified in Step 2: real backend/SimpleBLE libraries bundled in the package
  (Step 3), macOS/Windows runtime, AppImage/.deb runtime on a clean machine, and
  real BLE trainer/HR hardware.
