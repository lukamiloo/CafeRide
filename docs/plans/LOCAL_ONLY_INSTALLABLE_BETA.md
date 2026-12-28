# Local-only installable beta & update infrastructure — implementation plan

**Status:** **In progress** — saved 2026-12-27; packaging execution steps 1–5 are
implemented and verified locally on Linux on branch `electronPackaging`, step 6
macOS bundle/dmg configuration, Bluetooth permissions, staging/CI checks and docs are
implemented with Linux-host verification, and step 7 Windows NSIS configuration, host
guard, `icon.ico` and backend/DLL staging seam are implemented and unit-tested with
Linux-host verification (see `docs/PACKAGING.md` and `docs/ARCHITECTURE.md`
§3.6–§3.12). macOS runtime/clean-machine/real-BLE/TCC/DMG validation, clean-machine
Linux/real-BLE acceptance, the Windows C++ Winsock port/actual `.exe`/NSIS
installer/runtime/CI validation and the update/signing addendum remain
planned/unverified.
**Scope:** Package CafeRide as a double-clickable local-only beta installer with a
cloud-upgradeable configuration seam, then add an `electron-updater` release feed
and update pipeline. Includes the original packaging plan and the update
infrastructure addendum.

---

# Plan: Local-Only Installable Beta (Cloud-Upgradeable)

## Goal

Ship a double-clickable CafeRide installer for a beta user that:

- Needs **no Node, CMake, terminal, or source checkout**.
- Bundles the Electron app, renderer, C++ backend, and SimpleBLE runtime libraries.
- Works fully offline: Free Ride, Pixel Trail, Workouts, HUD, local History, guest
  Rider/Gear/Appearance, Settings.
- Shows existing honest “accounts/Friends/Strava aren’t configured” states when
  cloud features are absent.
- Keeps all current cloud integration seams intact so hosted accounts, friends,
  sync, and Strava can be enabled later through configuration/server deployment —
  not an app rewrite.

**Non-goals for this beta:** hosted accounts, friends/leaderboards, Strava Edge
Functions, code signing/notarization, auto-update, public account lifecycle.

---

## 1. Build and package foundation

### Add packaging pipeline

- Add **electron-builder** (or Electron Forge) to `clients/desktop`.
  - Linux: AppImage + `.deb` first.
  - macOS: `.app`/`.dmg` next (arm64/x64 builds or universal).
  - Windows: NSIS installer later.
- Configure files/resources:
  - Renderer `dist/` inside app or `extraResources`.
  - `dist-electron/` main/preloads.
  - C++ `caferide-backend` binary in `extraResources` with platform-specific
    subfolder.
  - SimpleBLE shared libraries/plugins in `extraResources/lib`.
  - App icons and product metadata.
- Add root scripts:
  - `npm run package:linux`, `package:mac`, `package:win`
  - `npm run package:dir` for fast unpacked builds during development.

### Make SimpleBLE reproducible on build machines

- Add a build script / pinned source version for SimpleBLE 1.4.0:
  - Build/install into a local prefix or vendor-built artifacts per platform/arch.
  - Link/copy needed runtime libraries with proper RPATH (`@loader_path` on macOS,
    `$ORIGIN` on Linux, DLL sibling on Windows).
- Include third-party notices/license text in the packaged app
  (`THIRD_PARTY_NOTICES` + About/licenses surface); SimpleBLE BUSL terms must travel
  with distributed binaries.

### Packaging acceptance

- Unpacked packaged app starts with no source repo present.
- Renderer and HUD load from packaged files.
- Backend binary and SimpleBLE libs resolve via relative paths.
- `ldd`/`otool -L`/Dependency Walker show no missing dependencies on clean machines.

---

## 2. Backend lifecycle in Electron

Currently `dev.sh` starts the backend; packaged Electron must own it.

### Add a backend process manager

Create a dedicated main-process module, e.g.
`clients/desktop/electron/backend-process.ts`:

- Resolve backend binary from `process.resourcesPath` (or dev `build/bin`).
- Pick a backend port:
  - Preferred: dynamic free port, passed to renderer through a narrow bridge/env
    rather than hardcoded `9002`.
  - Minimum fallback: default `9002` with preflight conflict detection and clear
    error UI.
- Spawn with explicit env:
  - `CAFERIDE_WORKOUTS_FILE`, prefs path, platform user-data paths where needed.
  - `LD_LIBRARY_PATH`/`DYLD_LIBRARY_PATH` only if needed for bundled SimpleBLE libs.
- Wait for WebSocket readiness before/while loading the dashboard; expose connection
  status if startup is slow.
- Pipe stdout/stderr to a rotating log under app data; never surface raw stack
  traces to users.
- Restart with capped backoff on unexpected crash; show a user-facing error after
  repeated failures.
- Terminate cleanly on app quit; ensure no orphan backend processes on
  macOS/Windows/Linux.
- Enforce `app.requestSingleInstanceLock()` so a second launch doesn’t create a
  second backend/DB writer.

### Renderer connection seam

- Replace build-time `WS_URL`/hardcoded `9002` assumption with a runtime backend
  address supplied by preload/main.
- Plain browser dev can keep current default.

### Acceptance

- Launching app starts backend automatically and data streams.
- Quitting app kills backend; restarting app works.
- Launching a second instance focuses the first, does not spawn another backend.
- Missing backend binary/library shows a clear error, not a blank window.

---

## 3. Runtime configuration and upgrade seams

Add a single app config module, e.g. `clients/desktop/electron/app-config.ts`,
resolved in main and injected as needed:

- Default packaged config:

  ```json
  {
    "features": {
      "accounts": false,
      "friends": false,
      "strava": false
    },
    "supabaseUrl": null,
    "supabaseAnonKey": null,
    "googleEnabled": false,
    "stravaClientId": null
  }
  ```

- Keep env-var overrides for dev/E2E (`WITH_SUPABASE=1`, etc.).
- Packaged builds can read a bundled config resource (`resources/app-config.json`)
  or compile-time defaults; never include `service_role`/secret keys.
- Services continue to disable themselves cleanly when config is off, preserving
  current local-only UI states.
- Future cloud enablement = build/deploy new config values + hosted backend; no
  refactor of auth/sync/social/Strava services.
- Keep existing local SQLite, preferences, and `~/.caferide` paths working; add a
  central path resolver only if needed for future migration, with env overrides
  preserved.

### Acceptance

- Local beta config starts with accounts/friends/Strava disabled and all local
  features fully functional.
- Switching on config against the local Supabase stack in a packaged/dev build
  enables existing account flows without code changes.
- No secret material exists in renderer/preload or packaged config.

---

## 4. Platform-specific beta work

### Linux

- AppImage + `.deb` builds.
- Bundle backend + SimpleBLE `.so`; verify Wayland/X11 and external-monitor restore
  fix.
- Verify BLE permissions through BlueZ/D-Bus as a normal user (no root).
- Note AppImage sandbox behavior on newer Ubuntu; verify launch without requiring
  `--no-sandbox`.
- Desktop entry, icons, uninstall behavior.

### macOS

> **Status (2026-12-27):** packaging configuration, icon `.icns`, ad-hoc beta signing
> policy, both Bluetooth Info.plist layers, relocatable backend/dylib staging,
> `DYLD_LIBRARY_PATH` seam and macOS CI layout validation are implemented (Step 6);
> runtime/clean-Mac hardware/Gatekeeper/TCC checks and Developer ID/notarization remain
> open because the implementation host is Linux.

- `.app` + `.dmg` for arm64 (and x64 or universal if needed).
- Add `NSBluetoothAlwaysUsageDescription` to Electron app `Info.plist`; keep
  backend’s embedded `server/Info.plist`.
- Bundle SimpleBLE dylibs with `@rpath`/`@loader_path`.
- For unsigned beta: ad-hoc sign or document right-click Open/Gatekeeper; defer
  Developer ID + notarization to later release.
- Hardware smoke test on a real Mac with a trainer/HR strap.

### Windows (follow-up beta)

> **Status (2026-12-27):** Windows configuration/DLL staging seam is implemented
> (Step 7): NSIS assisted per-user config + `CafeRide-Setup-<version>.exe`, real
> multi-size `icon.ico`, host guard for `package:win`, PE import parsing/copying of
> non-system DLLs into `resources/lib` (with the existing `PATH` discovery seam),
> firewall-prompt/SmartScreen docs and cross-platform unit tests. Building/running
> on Windows is still blocked by the C++ backend's POSIX sockets; the actual Windows
> `.exe`, NSIS installer, clean-machine DLL/runtime checks, firewall prompt, WinRT
> BLE and a Windows CI packaging job remain unverified/follow-up.

- NSIS installer, backend `.exe`, SimpleBLE/WinRT DLLs, firewall prompt behavior
  for local WebSocket.
- Defer code signing/SmartScreen until release.

---

## 5. Verification and test strategy

### Automated

- Existing unit/renderer/desktop tests continue passing.
- Add tests for:
  - Backend binary path resolution per platform.
  - Backend process start/stop/restart and port selection.
  - Config feature flags and disabled cloud states.
  - Runtime backend URL passed to renderer.
- Add packaged smoke test script — **implemented** as `scripts/package_smoke.mjs`
  (`npm run package:smoke`; see `docs/PACKAGING.md` Step 5):
  - Build unpacked app, launch with temp `HOME`/`--user-data-dir`, mock or no
    hardware, verify backend spawns, WS connects, history saves, HUD works, quit
    leaves no processes.

### Manual acceptance matrix

- Fresh install on clean Linux/macOS machines (no Node/CMake/lib installs).
- No console errors in packaged app.
- BLE device scan/connect/ERG with real trainer/HR hardware (mock is not sufficient
  for release claim).
- Local history persistence across restart.
- Pop-out HUD, custom titlebar, fullscreen, reduced-motion.
- Uninstall/upgrade preserves or clearly handles local data.

---

## 6. Future upgrade path (not in beta)

When ready to enable cloud later:

1. Host Supabase publicly with domain/TLS, apply migrations `0001`–`0004`, SMTP,
   backups/monitoring.
2. Flip packaged config to the hosted URL + public anon key; enable
   accounts/friends features.
3. Deploy Strava Edge Functions + worker and configure real Strava API
   credentials; enable Strava feature/client ID.
4. Add Apple/Windows code signing, notarization, CI matrix builds, auto-update feed.
5. Add missing public-account lifecycle features: password reset, email change,
   account deletion/export, privacy docs.
6. Optionally move local data under OS-native userData paths via a migration-safe
   path module and add remote config/update channel.

---

## 7. Suggested execution order

1. **Packaging spike (Linux):** electron-builder unpacked build loading bundled
   renderer/HUD.
2. **Backend process manager + runtime port:** auto-spawn, logs, restart,
   single-instance, clean quit.
3. **Bundle backend + SimpleBLE on Linux:** AppImage/deb, clean-machine test.
4. **Config module + local-only feature flags:** packaged beta defaults, env dev
   overrides.
5. **Packaged smoke tests + Linux beta acceptance — implemented locally
   (2026-12-27):** `scripts/package_smoke.mjs`/CI Xvfb smoke + unpacked/deb/AppImage
   layout and extracted runtime checks; clean-machine and real-BLE checks stay open.
6. **macOS bundle/dmg + Bluetooth permissions + clean-machine check — config/staging/CI
   implemented locally on Linux (2026-12-27):** ad-hoc `dmg` config + `icon.icns`,
   `package:mac[:arm64|x64]`, Electron/backend Bluetooth Info.plist keys, relocatable
   `@loader_path`/`@rpath` dylib staging, macOS CI unpacked `.app` validation and docs;
   actual Mac `.app`/DMG/Gatekeeper/TCC/clean-machine/real-BLE checks remain open.
7. **Windows installer — config/staging implemented locally on Linux (2026-12-27):**
   NSIS per-user assisted installer config/artifact naming, real `icon.ico`, host
   guard, Windows `.exe`/PE DLL staging seam with `resources/lib`/`PATH` discovery,
   firewall/SmartScreen docs and pure unit tests; actual Windows `.exe`/NSIS build,
   installer/runtime/clean-machine/firewall/WinRT checks, Windows CI packaging and
   code signing remain open (the C++ backend still needs its Winsock port).
8. **Post-beta:** signing, CI, auto-update, hosted Supabase/Strava enablement.

### Rough effort

- Linux local-only packaged beta: **2–4 focused days**.
- macOS local-only packaged beta: **1–2 days** (plus hardware testing/signing
  setup later).
- Windows beta: **1–2 days**.
- Cloud/Strava enablement later: **1–2 weeks** depending on hosting/domain/
  credentials.

The key design rule throughout: **local beta and cloud mode share the same
services/config seam** — packaging only changes how binaries/config are delivered,
not the account/sync architecture.

---

# Plan Addendum: Update Infrastructure & Ongoing Development

## Goal

Keep normal dev iteration as-is (`./scripts/dev.sh`), ship packaged beta builds from
versioned releases, and let installed apps check for, download, and install updates
from a static HTTPS update feed.

During the next couple of weeks, you can develop and package locally without
exposing a public update server. The same updater code path should be testable
against a local/private feed first, then simply pointed at a hosted feed when
testers arrive.

---

## 1. Update architecture

Use **`electron-updater`** in `clients/desktop`:

- Update checks run **only in packaged builds** (`app.isPackaged`), never in
  `dev.sh`/dev Electron.
- Add an update controller in Electron main (`update-runtime.ts`,
  `update-config.ts`):
  - Reads update feed URL/channel from app config.
  - Checks on startup (delayed/background) and periodically (e.g. every 4–6 hours).
  - Downloads updates in the background.
  - Shows a small “Update ready — Restart now / Later” prompt; never force-restart.
  - If a workout or Free Ride is active, defer restart until the ride ends or the
    user chooses Later.
- Do not block app startup or backend startup on update checks; offline/failed
  checks are silent and retry later.
- On quit/install:
  - Let `before-quit` finish existing cleanup: stop backend child process, close
    SQLite store, dispose HUD/sync services.
  - Preserve `~/.caferide` data; auto-update replaces app resources only.
- Keep update config separate from cloud/account config so update checks can work
  even when accounts are disabled.
- On macOS, updater requires a properly signed/notarized app for reliable
  auto-update; plan for Apple Developer ID before Mac testers. Linux AppImage
  supports self-update; `.deb`/`.rpm` may require manual install or a small
  wrapper/notify path. Windows NSIS works, with signing recommended to avoid
  SmartScreen friction.

## 2. Release feed and hosting

Use a **static HTTPS feed** rather than private GitHub API updates:

- Recommended: Cloudflare R2 / S3-compatible bucket behind a domain
  (e.g. `https://updates.caferide.app/`), or any static host.
- Layout:

  ```text
  /beta/
    latest-linux.yml
    latest-mac.yml
    latest.yml
    CafeRide-<version>-linux.AppImage
    CafeRide-<version>-mac.dmg / .zip
    CafeRide-Setup-<version>.exe
    *.blockmap
    checksums.txt
  /stable/
    ...
  ```

- Electron-builder generates the `latest*.yml` manifests and blockmaps; upload
  artifacts + manifests with a release script.
- Version channels:
  - `beta` channel for testers/local devices.
  - `stable` channel later.
  - Keep previous two or three builds/artifacts for rollback/reinstall.
- Do not embed secrets in the app; the feed is public HTTPS. Signing keys stay only
  in release CI/local secret storage.

## 3. Versioning and release pipeline

- Single app version source (root/desktop `package.json`), e.g. `0.2.0-beta.1`; tag
  releases `v0.2.0-beta.1`.
- Add scripts:
  - `npm run release:build` — build backend, renderer, desktop, package installers.
  - `npm run release:checksums` — SHA-256 checksums.
  - `npm run release:publish` — upload artifacts + manifests to feed (rclone/AWS
    CLI/script; never commit artifacts).
- Add a release checklist:
  1. Update version + `Latest updates`/release notes.
  2. Run protocol check, C++ tests, renderer tests/build, desktop build.
  3. Build platform artifacts.
  4. Sign/notarize when certificates exist.
  5. Generate checksums; upload all artifacts and manifests to the channel folder.
  6. Smoke-test an older installed build updates to the new version.
- Add a CI workflow later (GitHub Actions or self-hosted):
  - Matrix jobs for Linux/macOS/Windows.
  - Install deps, build SimpleBLE/backend, run tests, package.
  - Publish artifacts using repository secrets; keep a manual approval gate for
    stable releases.
- Keep local manual builds possible from a single script; CI is an acceleration,
  not a requirement for the earliest local beta.

## 4. Local update-testing workflow

No testers needed yet — run the real updater against a local static feed:

1. Build version `0.2.0-beta.1`, package/install it locally.
2. Run a local HTTPS/HTTP feed (dev override URL allowed only for local testing),
   publish `0.2.0-beta.1` manifest/artifacts.
3. Bump to `0.2.0-beta.2`, build/upload to the same local feed.
4. Launch installed beta 1; verify it detects beta 2, downloads, prompts, restarts
   cleanly, stops the old backend, and preserves local rides/settings/account-session
   files.
5. Test offline check, failed download, “Later” during a ride, and rollback/reinstall
   behavior.

Use an explicit `CAFERIDE_UPDATE_URL`/config override for local testing; production
packaged builds default to the hosted HTTPS feed.

## 5. Important safety and compatibility rules

- **Database migrations:** local SQLite schema migrations must remain versioned and
  tested. Since older app versions refuse to open a newer schema, don’t expect
  automatic downgrade to work; keep backups and test upgrade paths. Consider a
  pre-migration DB backup in `~/.caferide/backups` for beta safety.
- **Backend/resources:** each update ships matching Electron app + backend binary +
  SimpleBLE libs as one artifact; never update renderer against an old backend.
- **Feed immutability:** never overwrite an existing version’s artifact; publish new
  patch versions instead. Republishing a manifest for rollback should be deliberate
  and tested.
- **Signing:** Apple Developer ID + notarization before macOS testers; Windows code
  signing before wider beta if possible. Linux AppImage checksums and HTTPS feed are
  the minimum.
- **Licensing:** include SimpleBLE/third-party notices in every packaged artifact
  and update.
- **Update UI:** respect reduced motion, accessible button labels, and never
  interrupt an active ride or unsubmitted `End & Save`.

## 6. Rollout sequence

1. **Now — local dev:** add updater config/controller, versioning, local feed test
   (no hosted feed required).
2. **Local packaged beta:** build/install locally; verify update from local feed;
   keep `./scripts/dev.sh` unchanged.
3. **Private tester beta:** stand up HTTPS feed + manual publish script; add beta
   channel; get Apple/Windows signing in place before distributing to those
   platforms.
4. **CI/release automation:** matrix builds, automated uploads, checksums, rollback
   procedure.
5. **Cloud features later:** hosted Supabase/Strava config can ship in a new app
   build/update once deployed; updater already handles delivery.

### Extra effort estimate

- Updater integration + local feed test: **1–2 days**.
- Hosted static feed + publish scripts + release checklist: **~1 day**.
- CI matrix + signing/notarization automation: **2–4 days** plus certificate/Apple
  account setup time.
- Total update infrastructure: roughly **4–7 focused days**, independent of the
  packaging and cloud work in the main beta plan.
