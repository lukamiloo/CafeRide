# CafeRide Desktop Packaging

This document covers the desktop packaging foundation in `clients/desktop`. The
longer-term product and update roadmap lives in
[`plans/LOCAL_ONLY_INSTALLABLE_BETA.md`](plans/LOCAL_ONLY_INSTALLABLE_BETA.md).

## Current scope (Step 1 — packaging foundation / Linux unpacked spike)

Implemented:

- `electron-builder` configuration in `clients/desktop/package.json` (`build` field).
- Linux targets configured as **AppImage** and **deb**; macOS `dmg` and Windows `nsis`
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

Not implemented in this step (owned by later plan steps):

- Backend process manager, automatic backend spawn/restart, runtime backend port.
- Bundling `caferide-backend`, SimpleBLE runtime libraries, or third-party notices.
- Packaged runtime configuration / local-only feature flags.
- `electron-updater`, release feed, signing/notarization, or installer publishing.
- Windows/macOS runtime verification; those targets are config-only stubs so far.

## Prerequisites

- Node.js 22+ and npm 10+ (repo uses npm workspaces from the root).
- A desktop Linux machine (X11/Wayland) for packaging and launching; the current
  `package:dir` flow was verified headlessly for layout/paths only.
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

## Unpacked output layout (Linux, `package:dir`)

```text
clients/desktop/release/linux-unpacked/
├── caferide                       # Electron executable (executableName)
├── resources/
│   ├── app.asar                   # dist-electron/main.js, preloads, package.json, prod deps
│   └── renderer/
│       └── dist/
│           ├── index.html         # dashboard
│           ├── hud.html           # pop-out HUD
│           └── assets/            # hashed JS/CSS referenced with relative ./ paths
└── ...
```

`clients/renderer/dist` is built by Vite with `base: "./"` so the `file://` load in
packaged Electron resolves relative assets correctly.

## Development workflow compatibility

- `./scripts/dev.sh` and `cd clients/desktop && npm run build` are unchanged.
- In development (`app.isPackaged === false`), windows keep loading the Vite dev
  server / local `clients/renderer/dist` paths as before.
- In packaged builds (`package:dir`), the dashboard and HUD load from
  `resources/renderer/dist`. Starting the backend automatically is a later step; until
  then a packaged build launched without a separately running backend will load the
  UI but its WebSocket telemetry connection will not be established.

## Verification

```sh
cd clients/renderer
npx tsc --noEmit && npm test && npm run build

cd ../desktop
npm run build

cd ../..
npm run package:dir
# Check resources/renderer/dist/{index.html,hud.html} and resources/app.asar
```

CI (`.github/workflows/ci.yml`, Ubuntu job) runs `npm run package:dir` and checks the
unpacked output contains the executable, renderer entry pages and `app.asar`.

Locally on Linux (2026-12-27), `npm run package:dir` produced
`release/linux-unpacked/` with `caferide` (no missing `ldd` libraries), `app.asar`
(`dist-electron/main.js` + production deps), and `resources/renderer/dist/{index.html,hud.html}`.
`npm run package:linux` also built `CafeRide-0.1.0.AppImage` and
`caferide-desktop_0.1.0_amd64.deb`. Graphical launch was not verified in this headless
environment; layout/path resolution was verified from the packaged files.
