# CafeRide Desktop Packaging

This document covers the desktop packaging foundation, Electron backend lifecycle,
bundled backend/SimpleBLE staging, macOS bundle/dmg configuration, Windows NSIS
configuration/DLL staging seam and packaged smoke verification in `clients/desktop`.
The longer-term product and update roadmap lives in
[`plans/LOCAL_ONLY_INSTALLABLE_BETA.md`](plans/LOCAL_ONLY_INSTALLABLE_BETA.md).

## Current scope (Steps 1–7 — packaging foundation, backend lifecycle, bundled backend, runtime config, packaged smoke tests, macOS bundle/dmg configuration, Windows NSIS configuration)

Implemented in **Step 1**:

- `electron-builder` configuration in `clients/desktop/package.json` (`build` field).
- Linux targets configured as **AppImage** and `deb`; macOS `dmg` was a placeholder in
  Step 1 and is configured in Step 6 below; Windows `nsis` was a placeholder in Step 1
  and is configured in Step 7 below (config/DLL staging only; the C++ backend still
  needs its Windows socket port before a real Windows `.exe` can be built).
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
- Unpacked output directory `bin/release/` is gitignored.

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

Implemented in **Step 3**:

- **Packaged backend build/staging:** `scripts/build_packaged_backend.mjs` configures
  and builds `caferide-backend` in a separate Release tree
  (`build/packaged-backend/`), runs `--help` to verify the binary reports its real
  BLE support, and stages it at the gitignored
  `clients/desktop/staging/backend/<process.platform>/caferide-backend[.exe]`.
  electron-builder copies `staging/backend` to `resources/backend` via
  `extraResources`. Root `package:prepare` and root/desktop `package:dir` /
  `package:linux` / `package:mac` / `package:win` run the staging step
  (`npm run package:backend` exposes it directly).
- **SimpleBLE reproducibility:** the build uses the installed SimpleBLE config
  package when present (`SimpleBLE 1.4.0` is installed under `/usr/local` on this
  machine as a static `libsimpleble.a`; see below) or a local prefix supplied with
  `SIMPLEBLE_PREFIX`. `scripts/bootstrap_simpleble.sh` builds/installs pinned
  upstream `v1.4.0` (commit `53625c90ff922256baf1a1081b9dcee263390298`) into a
  local prefix without touching `/usr/local`. When SimpleBLE is absent, staging
  prints an explicit warning and builds a mock-only backend (CI relies on this);
  `CAFERIDE_REQUIRE_SIMPLEBLE=1` makes absence a hard failure instead.
  `CAFERIDE_DISABLE_SIMPLEBLE=1` opts into mock-only locally to reproduce CI.
- **Relative linking / runtime libraries:** the packaged backend is linked with
  Linux `RUNPATH` `$ORIGIN/../../lib` (macOS `@loader_path/../../lib`; Windows uses
  sibling DLL resolution plus the `resources/lib` entry that Electron main
  prepends to `PATH`). That resolves `resources/lib` two levels above
  `resources/backend/<platform>`. `extraResources` copies `staging/lib` to
  `resources/lib`; the staging script only populates it with shared SimpleBLE-family
  libraries actually present in the binary's dynamic dependencies (`ldd` on Linux,
  `otool -L` on macOS), so it never stages placeholder libs.
- **Static SimpleBLE today:** the local SimpleBLE 1.4.0 install is static
  (`libsimpleble.a`, no `.so` files or plugins), so the current Linux package
  deliberately ships **no** SimpleBLE runtime libraries and `resources/lib` is
  absent/empty. The backend's remaining dynamic dependencies are system libraries
  (`libdbus-1.so.3` used by SimpleBLE/BlueZ, `libcrypto.so.3` for the WebSocket
  handshake, plus C/C++ runtime and transitive dbus libs). `ldd` on the packaged
  binary shows no missing entries on the build host.
- **Third-party notices:** `clients/desktop/resources/THIRD_PARTY_NOTICES.txt`
  includes SimpleBLE 1.4.0's BUSL-1.1 license text plus the vendored `{fmt}`,
  `kvn` and Nanopb notices (Step 6 adds the OpenSSL 3 Apache-2.0 notice for macOS
  bundles that include `libcrypto`), and is copied to
  `resources/THIRD_PARTY_NOTICES.txt` by `extraResources`. Electron/Chromium notices
  remain generated beside the executable by electron-builder.

Implemented in **Step 4**:

- **Single runtime config module:** `clients/desktop/electron/app-config.ts`
  (Electron-free; Node `fs`/`path` only for reading the bundled JSON resource) is
  the one config seam for the main process. Packaged builds read
  `<process.resourcesPath>/app-config.json`; the shipped
  `clients/desktop/resources/app-config.json` is copied to `resources/app-config.json`
  via electron-builder `extraResources`. Its defaults are local-only:
  `features: { accounts: false, friends: false, strava: false }`, `supabaseUrl: null`,
  `supabaseAnonKey: null`, `googleEnabled: false`, `stravaClientId: null`. Optional
  `supabaseRedirectUrl` / `stravaRedirectUrl` fields are supported and normalized.
- **Precedence:** built-in local-only defaults → bundled `app-config.json`
  (packaged builds, or an explicit `CAFERIDE_APP_CONFIG_FILE` override for
  dev/E2E) → environment overrides. Dev without `CAFERIDE_APP_CONFIG_FILE` remains
  env-driven exactly as before (`WITH_SUPABASE=1` / manual `CAFERIDE_SUPABASE_*`
  still configure accounts). Setting Supabase credentials via env enables
  `accounts` + `friends`; setting `CAFERIDE_STRAVA_CLIENT_ID` enables `strava`
  (so packaged E2E exports keep working). Explicit `CAFERIDE_FEATURE_ACCOUNTS`,
  `CAFERIDE_FEATURE_FRIENDS` and `CAFERIDE_FEATURE_STRAVA` flags are applied last
  and win. Friends and Strava depend on accounts and are forced off when accounts
  is disabled.
- **Validation & secrets:** URL, anon-key, Strava client-id and redirect values are
  validated by the existing `auth-config.ts` / `strava-config.ts` helpers
  (`normalizeAuthUrl`, `classifyAnonKey`, `parseRedirectOverride`,
  `normalizeStravaClientId`). `service_role` JWTs, `sb_secret_…` keys, secret-shaped
  config fields and unrelated secret-shaped env vars (`*SERVICE_ROLE*`, `*SECRET*`,
  `*PASSWORD*`, `*TOKEN*`) are rejected/ignored and never copied into the resolved
  config or `effectiveEnv`. Diagnostics only log reason codes/phrases (e.g.
  `service_role_key`, `invalid_url`) — never values. A missing/malformed file falls
  back safely to local-only env/default resolution.
- **Service gating:** main passes the resolved `effectiveEnv` to the auth and Strava
  runtimes; disabled features omit their credentials/client id from that env so
  `AuthService`, sync/profile/gear cloud sync, `SocialService` and `StravaService`
  stay safely unavailable over IPC without refactoring their logic. `SocialService` /
  `social-runtime.ts` take a `featureEnabled`/`friendsEnabled` gate (main passes
  `appConfig.features.friends`); disabled friends return a typed `disabled` result and
  the Friends/Leaderboard/Privacy views show an honest “turned off in this build”
  state. Packaged default startup shows the existing honest local-only Account,
  Friends and Strava states; local SQLite, preferences, workout files and
  `~/.caferide` paths are untouched.
- **Future cloud enablement:** flip `features` and fill validated values in
  `resources/app-config.json` (or supply the documented env overrides) for a hosted
  Supabase/Strava deployment — no service/refactor code changes. Never place a
  service-role key or Strava client secret in `app-config.json`; those stay on the
  server/Edge Functions.

Implemented in **Step 5**:

- **Repeatable packaged smoke test:** `scripts/package_smoke.mjs` (root
  `npm run package:smoke`) builds or reuses the unpacked Linux app (`--skip-build`;
  `--app <executable>` points at another packaged layout such as an extracted `.deb` or
  AppImage) and launches it with fully isolated temp data: temp `HOME`, `XDG_*`, `TMPDIR`,
  `--user-data-dir`, `CAFERIDE_DB_FILE`, `CAFERIDE_WORKOUTS_FILE`,
  `CAFERIDE_BACKEND_LOG_FILE` and `CAFERIDE_BACKEND_ARGS=--mock`. Inherited
  `CAFERIDE_*`/Supabase overrides are stripped so the packaged local-only config runs,
  and the script refuses to use the real home directory as temp `HOME`. On headless
  Linux it starts a private `Xvfb` automatically when `DISPLAY`/`WAYLAND_DISPLAY` is
  unset (CI installs `xvfb`); otherwise it fails with setup guidance. The test harness
  passes `--no-sandbox --disable-gpu --disable-dev-shm-usage` for ad-hoc/headless runs.
- **What the smoke test verifies (29 checks):** through CDP with renderer console
  collection it checks that the packaged renderer loads from
  `resources/renderer/dist/index.html` via `file:`, the bundled backend spawns from
  `resources/backend/linux/caferide-backend` on a dynamic loopback port with `--mock`
  and reaches `Ready · 5 sensors`, the backend log records spawn/readiness/clean stop
  with no failures, no backend error banner appears, and dashboard reduced-motion CSS
  applies. It records a ride through `window.caferide.activities`, checks list/stats
  and the Bike Locker History UI, opens the pop-out HUD, verifies packaged
  `hud.html` loading, cached snapshot replay (size, progress line, elapsed, incline,
  gradient map), the HUD backend bridge, live IPC preferences/incline/ride-state
  updates, reduced-motion CSS and clean hide, and asserts both renderer consoles are
  error-free. Closing the dashboard window must exit Electron cleanly, stop the backend
  and leave no isolated processes; a relaunch on the same temp data must spawn a fresh
  managed backend, retain the ride in IPC + History UI, keep the console clean and quit
  cleanly again (two clean managed lifecycles in the backend log).
- **Guaranteed cleanup:** a `finally` path plus SIGINT/SIGTERM handling closes CDP
  sockets, terminates leftover isolated processes/process groups, stops private Xvfb
  and removes the temp tree even on failure (verified with launch-failure and SIGINT
  probes); diagnostic excerpts are printed before cleanup on failure.
- **CI:** the existing Ubuntu job (`Build & test (Ubuntu)`, check names unchanged)
  installs `xvfb` + Electron runtime libraries and, after the existing unpacked
  packaging smoke, runs `npm run package:smoke -- --skip-build`. CI has no SimpleBLE,
  so it exercises the mock-only backend package with `CAFERIDE_BACKEND_ARGS=--mock`.
- **Linux beta acceptance:** locally verified unpacked, extracted `.deb` and extracted
  AppImage layout/runtime smoke (all 29/29 checks), local-only `app-config.json`,
  SimpleBLE-enabled packaged backend `--help`, no renderer console errors, history
  persistence, HUD and clean quit. Exact commands/results and remaining unverified
  items are recorded in the Step 5 verification notes below.

Implemented in **Step 6** (macOS bundle/dmg configuration + Bluetooth permissions):

- **electron-builder macOS product config:** `clients/desktop` builds an ad-hoc signed
  `CafeRide.app` / `CafeRide-<version>[-arm64].dmg` (`mac.target: ["dmg"]`,
  `category: public.app-category.healthcare-fitness`, icon `icon.icns`). The beta
  explicitly uses `identity: "-"` (ad-hoc, no Apple Developer ID), `hardenedRuntime:
  false` and `notarize: false`; Developer ID signing and notarization stay deferred to
  the post-beta release/signing work. Root/desktop scripts `package:mac`,
  `package:mac:arm64` and `package:mac:x64` build the host architecture by default or
  an explicit Electron/backend arch (`--arm64` / `--x64`; the staged backend must
  match the target arch, so build on a matching Mac or with matching SimpleBLE/OpenSSL
  cross-arch prerequisites).
- **Real `.icns` icon:** `clients/desktop/resources/icon.icns` is a valid multi-size
  Apple icon container generated from the 512×512 `icon.png` (TOC entries for
  128/256/512 plus 16@2x–256@2x). Linux keeps using `icon.png`. Regenerate the `.icns`
  when `icon.png` changes (e.g. Pillow `Image.open("icon.png").save("icon.icns",
  format="ICNS", append_images=...)` or macOS `sips`/`iconutil`); no build-time icon
  conversion is required.
- **Bluetooth permissions (both layers):**
  - Electron app `Info.plist` gets `NSBluetoothAlwaysUsageDescription` and
    `NSBluetoothPeripheralUsageDescription` via electron-builder `mac.extendInfo`.
  - The C++ backend keeps its own embedded `server/Info.plist`
    (`CFBundleIdentifier com.caferide.backend` + the same two Bluetooth descriptions).
    `server/CMakeLists.txt` now embeds that plist via `-sectcreate __TEXT __info_plist`
    on every Apple build (including mock-only packages), not only when SimpleBLE is
    present. No App Sandbox/entitlements are used for the unsandboxed beta.
- **macOS backend staging seam (`scripts/build_packaged_backend.mjs`):** the built
  backend is staged at `staging/backend/darwin/caferide-backend` and copied by
  `extraResources` into `CafeRide.app/Contents/Resources/backend/darwin/`. The script
  resolves `otool -L` dependencies via `@loader_path`/`@executable_path`/`@rpath`
  (`otool -l` LC_RPATH + prefix search dirs), copies every non-Apple dynamic
  dependency (SimpleBLE-family dylibs and e.g. Homebrew OpenSSL's `libcrypto`) into
  `staging/lib` → `Contents/Resources/lib`, rewrites backend references to
  `@loader_path/../../lib/<lib>` and dylib-to-dylib references to `@loader_path/<lib>`,
  sets dylib IDs to `@rpath/<lib>`, ensures the backend LC_RPATH
  `@loader_path/../../lib`, and verifies no non-system absolute dependency remains.
  Pure parsing/resolution helpers live in `scripts/packaged_backend_deps.mjs` and are
  unit-tested in `clients/renderer/tests/app/packaged-backend-deps.test.ts`. Electron's
  backend manager resolves `<resources>/backend/darwin/caferide-backend` and prepends
  `<resources>/lib` to `DYLD_LIBRARY_PATH` (belt-and-braces beyond `@loader_path`);
  dyld `Library not loaded` failures map to the `library_missing` banner.
- **`scripts/bootstrap_simpleble.sh` macOS notes:** the pinned SimpleBLE 1.4.0 static
  build works with Xcode Command Line Tools (CoreBluetooth/IOBluetooth/IOKit
  frameworks) and does not need pkg-config or D-Bus headers on macOS; OpenSSL for the
  backend still comes from Homebrew (`OPENSSL_ROOT_DIR="$(brew --prefix openssl@3)"`)
  or another CMake-findable install.
- **macOS CI validation:** the existing required job `TypeScript & desktop (macOS)`
  keeps its name and now also runs `npm run package:dir` with the mock-only backend
  (`CAFERIDE_DISABLE_SIMPLEBLE=1`, Homebrew OpenSSL, ad-hoc `CSC_FOR_PULL_REQUEST=true`
  so PR builds still sign with no secrets). It asserts the unpacked `.app` executable,
  `app.asar` entries, renderer entry pages, `resources/app-config.json` local-only
  defaults/no secrets, `THIRD_PARTY_NOTICES.txt`, valid `icon.icns`, app `Info.plist`
  bundle id/category/Bluetooth strings, backend embedded Bluetooth keys, mock-only
  `--help`, no build-machine dylib paths in `otool -L`, and the
  `@loader_path/../../lib` LC_RPATH.
- **Unverified on the Linux implementation host:** actual macOS `.app`/`.dmg` launch
  and Gatekeeper behavior, clean-Mac missing-library check, real BLE hardware/TCC
  Bluetooth prompt, `package:mac` DMG creation, and Developer ID signing/notarization.
  `docs/PACKAGING.md` and the plan status record these as open macOS validation items.

Implemented in **Step 7** (Windows NSIS configuration + Windows backend/DLL staging
seam — config/staging only on this Linux host):

- **electron-builder Windows product config:** `clients/desktop` targets `nsis` with
  `CafeRide-Setup-${version}.exe` (`nsis.artifactName`), executable `CafeRide.exe`,
  app id/product name/copyright metadata from `package.json`, `requestedExecutionLevel:
  "asInvoker"` (no admin/UAC prompt for normal use) and `signAndEditExecutable: true`
  so icon/version metadata is embedded even though the beta is unsigned. The local
  beta explicitly disables signing (`signExecutable: false`, `forceCodeSigning: false`);
  code signing, timestamping and SmartScreen reputation stay deferred to the post-beta
  release/signing work.
- **Per-user assisted NSIS installer:** `nsis.oneClick: false`, `perMachine: false`,
  `selectPerMachineByDefault: false`, `allowElevation: true`,
  `allowToChangeInstallationDirectory: true`, desktop + Start Menu shortcuts
  (`CafeRide`), `runAfterFinish: true`, `installerIcon`/`uninstallerIcon` `icon.ico`,
  and `deleteAppDataOnUninstall: false` so uninstall/reinstall keeps the local profile
  and `~/.caferide` ride data. The default per-user install (`%LocalAppData%\Programs`)
  avoids UAC unless the user chooses the all-users mode; the uninstaller is registered
  in Windows Settings → Apps.
- **Real `.ico` icon:** `clients/desktop/resources/icon.ico` is a valid multi-size
  Windows icon generated from the 512×512 `icon.png` (16/24/32/48/64/128 DIB frames +
  256px PNG frame). Linux keeps `icon.png` and macOS keeps `icon.icns`. Regenerate the
  `.ico` when `icon.png` changes; no build-time icon conversion is required.
- **Host guard:** `scripts/check_packaging_host.mjs` makes root/desktop `package:win`
  fail immediately on non-Windows hosts with a clear message instead of letting
  electron-builder cross-package a Linux/macOS backend into a Windows app.
- **Windows backend/DLL staging seam (`scripts/build_packaged_backend.mjs`):** the
  `.exe` binary name/layout (`staging/backend/win32/caferide-backend.exe` →
  `resources/backend/win32/`) and PE dependency staging are wired. On Windows the
  script parses the PE import and delay-import tables directly in JS
  (`parsePeImportDllNames`), skips Windows system DLLs/API sets, resolves non-system
  DLLs (SimpleBLE/OpenSSL and MSVC runtime when found) from the binary directory,
  `SIMPLEBLE_PREFIX`/`OPENSSL_ROOT_DIR` `bin`/`lib`, `VCToolsRedistDir`, `PATH` and
  `CAFERIDE_PACKAGED_DLL_DIRS`, copies them flat into `staging/lib` →
  `resources/lib`, fails on unresolved non-system dependencies or name collisions,
  and verifies every staged import is present (MSVC runtime imports fall back to a
  clear warning about the system VC++ redistributable). Electron's backend manager
  already prepends `<resources>/lib` to `PATH` for `win32`; that is the DLL discovery
  seam (Windows has no `$ORIGIN` RPATH). Pure helpers live in
  `scripts/packaged_backend_deps.mjs` and are unit-tested in
  `clients/renderer/tests/app/packaged-backend-deps.test.ts`.
- **Known Windows backend blocker:** `server/src/ws_server.cpp` still uses POSIX
  sockets/`unistd.h`/`poll()` (and `prefs.cpp` uses POSIX `stat`), so the C++ backend
  has not been ported to Winsock yet. Accordingly `build_packaged_backend.mjs` fails
  early on `win32` with an explicit “Windows backend build is not available yet …
  POSIX sockets” message; the NSIS config and DLL staging seam are ready for that
  follow-up port, but no Windows `.exe` or installer has been built or verified.
- **Firewall prompt behavior (documented, unverified on Windows):** `ws_server.cpp`
  currently binds `0.0.0.0:<port>`, so Windows Defender Firewall may show an inbound
  security-alert prompt for `caferide-backend.exe` on first launch (allow on Private
  networks only if prompted). Loopback traffic to `127.0.0.1` is not filtered by
  Windows Firewall, so denying/cancelling the prompt does not break the local app; the
  follow-up Windows backend port should bind the listen socket to loopback only to
  avoid the prompt and LAN exposure. Electron itself talks only to
  `ws://127.0.0.1:<port>`.
- **Unsigned beta + SmartScreen:** because the installer/app are unsigned, Windows
  SmartScreen may show “Windows protected your PC” on a downloaded installer
  (`More info` → `Run anyway`) and Microsoft Defender may warn on an unrecognized
  publisher; locally copied builds are not marked. Code signing/SmartScreen reputation
  are deferred as documented; no certificate or secret is configured in the repo.
- **CI & validation:** Windows packaging configuration/icon/scripts/PE-parsing/
  dependency helpers are covered by cross-platform Vitest specs
  (`windows-packaging-config.test.ts`, `packaged-backend-deps.test.ts`), so they run in
  the existing Ubuntu/macOS jobs without changing required check names. A native
  Windows build/NSIS CI job is intentionally not added in this step (it needs a
  deterministic Visual Studio/OpenSSL/SimpleBLE setup and the backend port first);
  Windows CI packaging validation remains a follow-up. Existing Ubuntu/macOS jobs
  continue to package and smoke-test Linux/macOS unchanged.
- **Unverified on the Linux implementation host:** building a Windows backend `.exe`
  (blocked by the POSIX socket port), actual NSIS installer creation on Windows,
  install/upgrade/uninstall behavior, shortcuts/Start Menu entries, DLL discovery via
  `PATH` on a clean Windows machine, Windows Defender Firewall prompt behavior and
  real BLE hardware/WinRT. `docs/PACKAGING.md` and the plan status record these as
  open Windows validation items.

Not implemented or fully verified in this step (owned by later plan steps):

- `electron-updater`, release feed, Developer ID/Windows code signing or installer
  publishing.
- Clean-machine Linux validation (no system dependencies, FUSE for direct AppImage
  launch, setuid sandbox without `--no-sandbox`), real BLE trainer/HR hardware
  validation, macOS runtime/clean-machine/DMG validation, and Windows runtime/installer
  validation (the C++ backend still needs a Winsock port before a Windows `.exe` can
  build).

## Prerequisites

- Node.js 22+ and npm 10+ (repo uses npm workspaces from the root).
- A desktop Linux machine (X11/Wayland) or an installed `Xvfb` for packaging and
  launching; CI verifies the unpacked layout and runs the packaged runtime smoke under
  a private `Xvfb` with the mock backend. Locally, launching the unprivileged
  `linux-unpacked/caferide` binary on a machine without a setuid `chrome-sandbox`
  requires `--no-sandbox` for ad-hoc development runs (the smoke script passes it;
  AppImage/installer sandbox behaviour is tracked in later packaging work). Direct
  AppImage execution also needs FUSE (`libfuse.so.2`/`fusermount`), which is absent on
  this host; `--appimage-extract` works and the extracted app runs via the smoke test.
- Network access on first run: `electron-builder` downloads the Electron distribution
  if it is not already cached, and `npm ci`/`npm install` installs workspace deps.
  Electron is pinned to an exact version (`45.7.0`) in `clients/desktop/package.json`
  because `electron-builder` requires an exact Electron version.
- `npm install` from the repository root has been run (workspace layout).
- Building the backend requires CMake ≥ 3.20, a C++23 compiler and OpenSSL
  development headers (`libssl-dev` on Debian/Ubuntu).
- SimpleBLE is optional at build time. When present (CMake config package), the
  packaged backend enables real BLE; when absent, staging warns and packages a
  mock-only backend. The checked-in reproducible setup is pinned to **SimpleBLE
  1.4.0**: either install it (the local machine has static `libsimpleble.a` under
  `/usr/local`) or run `./scripts/bootstrap_simpleble.sh`, which clones tag
  `v1.4.0`, verifies commit `53625c90ff922256baf1a1081b9dcee263390298`, builds a
  static Release install into `.cache/simpleble/1.4.0` (gitignored) and requires
  network only when cloning. The bootstrap needs `git`, CMake ≥ 3.21, `pkg-config`
  and D-Bus headers (`libdbus-1-dev` on Debian/Ubuntu); pass the result with
  `SIMPLEBLE_PREFIX="$PWD/.cache/simpleble/1.4.0" npm run package:prepare`.
  (The docs previously said 1.4.1; the actual local install and `simpleble.pc`
  report 1.4.0.)
- Building AppImage/`.deb` installers (not just `--dir`) may require additional
  system packaging tools/libraries depending on the distro; `package:dir` needs no
  installer tooling.
- **macOS host prerequisites:** a Mac (Apple Silicon or Intel) with Node 22+, npm 10+,
  Xcode Command Line Tools (clang, `otool`, `install_name_tool`, `codesign`, `plutil`,
  `hdiutil` for DMG), CMake ≥ 3.20 and OpenSSL development files (`brew install
  openssl@3`; export `OPENSSL_ROOT_DIR="$(brew --prefix openssl@3)"`). SimpleBLE is
  optional exactly as on Linux: `./scripts/bootstrap_simpleble.sh` installs the pinned
  static 1.4.0 build into `.cache/simpleble/1.4.0` using CoreBluetooth/IOBluetooth/IOKit
  (no `pkg-config`/D-Bus needed), then pass `SIMPLEBLE_PREFIX="$PWD/.cache/simpleble/1.4.0"`;
  without it staging warns and packages a mock-only backend. Build the backend for the
  same architecture as the desired `.app`/`.dmg` (`package:mac:arm64` / `package:mac:x64`
  on that architecture; there is no universal backend build yet). DMG creation itself
  requires macOS (`package:dir` only unpacks the `.app`).
- **Windows host prerequisites (follow-up; not yet runnable):** a Windows 10/11 x64
  (or arm64 matching the target) host with Node 22+, npm 10+, CMake ≥ 3.20, Visual
  Studio Build Tools with the MSVC C++ workload and Windows SDK, and OpenSSL
  development files (`OPENSSL_ROOT_DIR`/`SIMPLEBLE_PREFIX` as needed). SimpleBLE
  1.4.0 is optional exactly as on Linux/macOS (`CAFERIDE_DISABLE_SIMPLEBLE=1` gives
  the mock-only build); `scripts/bootstrap_simpleble.sh` is a bash script and needs
  Git Bash/WSL or a separate SimpleBLE install on native Windows. NSIS tooling is
  downloaded by electron-builder, and `--win` output runs only on Windows because of
  the host guard. The C++ backend's Winsock port is still outstanding
  (`ws_server.cpp` is POSIX-only), so `package:win` will stop with a clear message
  until that port lands.

## Commands

### Interactive helper

`scripts/build.sh` asks which build you want, installs JS dependencies with
`npm ci` when `node_modules` is missing, lets you choose the SimpleBLE mode for
packaged builds, then runs the matching command:

```sh
./scripts/build.sh
```

On Linux the menu offers unpacked build, AppImage + `.deb` installers, packaged
runtime smoke test, build-only preparation, cleaning generated packaging output,
and quit. macOS offers unpacked `.app`, `.dmg` (host/arm64/x64), build-only and
clean; Windows offers unpacked, NSIS (once the backend Windows port is ready) and
build-only. Cleaning asks for confirmation and removes only generated packaging
output (`bin/release`, `clients/desktop/staging`,
`build/packaged-backend`).

### Direct commands

Run from the repository root unless noted:

```sh
# Optional: build/install pinned SimpleBLE 1.4.0 into .cache/simpleble/1.4.0
./scripts/bootstrap_simpleble.sh

# Stage only the packaged backend (Release build -> clients/desktop/staging)
npm run package:backend

# Build staged backend + renderer + desktop (no packaging)
npm run package:prepare

# Unpacked packaged app for the current platform (fast development spike)
npm run package:dir

# Automated packaged runtime smoke (builds package:dir first)
npm run package:smoke
npm run package:smoke -- --skip-build          # reuse existing unpacked build
npm run package:smoke -- --skip-build --app /path/to/caferide  # extracted deb/AppImage binary

# Platform installers
npm run package:linux        # AppImage + .deb (Linux host)
npm run package:mac          # dmg for host arch (macOS host; ad-hoc signed beta)
npm run package:mac:arm64    # arm64 dmg (needs matching arm64 backend build host)
npm run package:mac:x64      # x64 dmg (needs matching x64 backend build host)
npm run package:win          # NSIS CafeRide-Setup-<version>.exe (Windows host; see Windows notes)
```

The root scripts stage the backend (`clients/desktop/staging/backend` and optional
`staging/lib`), build `clients/renderer/dist` and `clients/desktop/dist-electron`,
then invoke `electron-builder` in `clients/desktop`. Workspace equivalents are also
available and include the backend staging step:

```sh
cd clients/desktop
npm run build
npm run package:backend
npm run package:dir
npm run package:linux
npm run package:mac
npm run package:mac:arm64
npm run package:mac:x64
npm run package:win
```

### Packaged smoke test (`scripts/package_smoke.mjs`)

`npm run package:smoke` runs `package:dir` unless `--skip-build` is passed, then
launches the packaged executable in an isolated temp environment and drives it over
the Chrome DevTools Protocol. It never touches `~/.caferide`, the user's Electron
profile or the real workout/DB files, and always cleans up temp data and processes on
success, failure or SIGINT/SIGTERM. `--app <executable>` runs the same checks against
an extracted `.deb` (`opt/CafeRide/caferide`), extracted AppImage
(`squashfs-root/caferide`) or AppImage build. On a headless host with `Xvfb` installed
it starts a private display automatically; without a display or `Xvfb` it exits with
clear setup guidance.

### Staging & SimpleBLE environment variables

| Variable | Purpose |
| --- | --- |
| `SIMPLEBLE_PREFIX` | Point CMake at a local SimpleBLE prefix (e.g. `.cache/simpleble/1.4.0`). |
| `CAFERIDE_REQUIRE_SIMPLEBLE=1` | Fail the packaged backend build instead of falling back to mock-only when SimpleBLE is missing. |
| `CAFERIDE_DISABLE_SIMPLEBLE=1` | Force a mock-only packaged build (useful for reproducing CI on a SimpleBLE host). |
| `CAFERIDE_PACKAGED_BACKEND_BUILD_DIR` | Override the Release CMake build directory (default `build/packaged-backend`). |
| `CAFERIDE_BUILD_JOBS` | Parallel build jobs for the staged backend. |
| `CAFERIDE_PACKAGED_DLL_DIRS` | (Windows staging) Extra `;`-separated directories searched for non-system DLLs before copying them to `resources/lib`. |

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

### App config & cloud env overrides

Packaged builds read `<resources>/app-config.json` (shipped local-only defaults). Dev
stays env-driven; set `CAFERIDE_APP_CONFIG_FILE` to test a JSON config file in dev or
to point packaged E2E at a temporary config file. Cloud env vars override bundled
config values in both dev and packaged builds; setting Supabase credentials via env
implicitly enables `accounts` + `friends`, and a Strava client id enables `strava`.
Explicit feature flags are applied last.

| Variable | Purpose |
| --- | --- |
| `CAFERIDE_APP_CONFIG_FILE` | Optional path to an app-config JSON file (dev/E2E override; packaged default is `<resources>/app-config.json`). |
| `CAFERIDE_SUPABASE_URL` | Account server origin (`https://…` or loopback `http://127.0.0.1:…`/`http://localhost:…`). |
| `CAFERIDE_SUPABASE_ANON_KEY` | Publishable `sb_publishable_…` key or legacy `role: "anon"` JWT; `service_role`/`sb_secret_…` values are rejected. |
| `CAFERIDE_SUPABASE_GOOGLE_ENABLED` | `1`/`true` enables **Continue with Google** (server provider must also be enabled). |
| `CAFERIDE_SUPABASE_REDIRECT_URL` | Optional pinned loopback auth redirect (`http://127.0.0.1:<port>/callback`). |
| `CAFERIDE_STRAVA_CLIENT_ID` | Public numeric Strava app id; enables Strava upload when accounts are configured. |
| `CAFERIDE_STRAVA_REDIRECT_URL` | Optional pinned loopback Strava callback. |
| `CAFERIDE_FEATURE_ACCOUNTS` | Explicit `1`/`0` override for the accounts feature flag (wins over file/config/env credentials). |
| `CAFERIDE_FEATURE_FRIENDS` | Explicit `1`/`0` override for Friends/leaderboards (requires accounts). |
| `CAFERIDE_FEATURE_STRAVA` | Explicit `1`/`0` override for Strava upload (requires accounts). |

Future hosted cloud enablement example (`resources/app-config.json`):

```json
{
  "features": { "accounts": true, "friends": true, "strava": true },
  "supabaseUrl": "https://api.caferide.example",
  "supabaseAnonKey": "sb_publishable_…",
  "googleEnabled": false,
  "stravaClientId": "12345"
}
```

## Unpacked output layout (Linux, `package:dir`)

```text
bin/release/linux-unpacked/
├── caferide                       # Electron executable (executableName)
├── LICENSE.electron.txt           # generated by electron-builder
├── LICENSES.chromium.html         # generated by electron-builder
├── resources/
│   ├── app.asar                   # dist-electron/main.js, preloads, app-config.js, package.json, prod deps
│   ├── app-config.json            # runtime config (local-only defaults; validated by app-config.ts)
│   ├── THIRD_PARTY_NOTICES.txt    # CafeRide backend/SimpleBLE notices (Step 3)
│   ├── renderer/
│   │   └── dist/
│   │       ├── index.html         # dashboard
│   │       ├── hud.html           # pop-out HUD
│   │       └── assets/            # hashed JS/CSS referenced with relative ./ paths
│   ├── backend/
│   │   └── linux/
│   │       └── caferide-backend   # staged Release binary (process.platform: linux / darwin / win32)
│   └── lib/                       # only when shared SimpleBLE-family libs are needed
└── ...
```

The current local SimpleBLE install is static, so `resources/lib` is not created in
the Linux package; the backend's `RUNPATH` (`$ORIGIN/../../lib`) is ready if a future
shared SimpleBLE build stages libraries there. When a shared SimpleBLE build is
used, `staging/lib` copies those `.so` files (matching the names from `ldd`) into
`resources/lib` and Electron's backend manager also prepends that directory to
`LD_LIBRARY_PATH` as a belt-and-braces measure.

### Windows layout, installer options and firewall behavior

```text
bin/release/win-unpacked/
├── CafeRide.exe                   # Electron executable (executableName)
├── resources/
│   ├── app.asar
│   ├── app-config.json
│   ├── THIRD_PARTY_NOTICES.txt
│   ├── renderer/dist/{index.html,hud.html,assets/}
│   ├── backend/win32/caferide-backend.exe   # staged Release binary (once Winsock port lands)
│   └── lib/                       # staged non-system DLLs (SimpleBLE/OpenSSL/MSVC runtime)
└── ...

bin/release/CafeRide-Setup-<version>.exe   # NSIS installer (Windows host)
```

- **Installer:** assisted per-user installer (`oneClick: false`, `perMachine: false`,
  `selectPerMachineByDefault: false`, `allowElevation: true`,
  `allowToChangeInstallationDirectory: true`), desktop + Start Menu shortcuts, uninstall
  entry in Settings → Apps, `runAfterFinish: true`. `deleteAppDataOnUninstall: false`
  preserves local profile/ride data; the C++ backend's `~/.caferide` data is never
  modified by the installer. `requestedExecutionLevel: "asInvoker"` avoids UAC for
  the installed app.
- **DLL discovery:** when `resources/lib` exists, Electron main prepends it to `PATH`
  for the backend child process (the Windows counterpart of `LD_LIBRARY_PATH` /
  `DYLD_LIBRARY_PATH`); Windows has no RPATH equivalent, so all non-system DLLs are
  copied flat into `staging/lib` → `resources/lib` and verified by re-parsing the
  staged PE imports. Missing DLLs surface the same `library_missing` dashboard banner
  (`DLL load failed` / missing entry point detection in `backend-config.ts`).
- **Firewall prompt:** the backend currently listens on `0.0.0.0:<dynamic port>`
  (`ws_server.cpp`), so the first launch on Windows may trigger a Windows Defender
  Firewall inbound prompt for `caferide-backend.exe`. Allow Private networks if
  prompted; cancelling/denying is also fine because the dashboard/HUD only connect
  over loopback `ws://127.0.0.1:<port>` and Windows Firewall does not block loopback
  traffic. This behavior is documented from the source binding and is **unverified**
  on a real Windows machine; the follow-up Windows port should bind loopback only to
  avoid the prompt and LAN exposure.
- **Signing/SmartScreen:** the beta is unsigned (`signExecutable: false`,
  `forceCodeSigning: false`) while keeping `signAndEditExecutable: true` for
  icon/version metadata. SmartScreen may require **More info → Run anyway** on a
  downloaded `CafeRide-Setup-<version>.exe`; code signing/timestamping is deferred.
- **Current blocker:** the C++ backend still uses POSIX sockets/includes
  (`server/src/ws_server.cpp`, `prefs.cpp`), so `build_packaged_backend.mjs` stops on
  Windows with a clear “Windows backend build is not available yet … POSIX sockets”
  error. The NSIS config and Windows staging seam are implemented and unit-tested,
  but no Windows `.exe`/installer has been produced on this Linux host.

### macOS layout, ad-hoc signing and Bluetooth permissions

```text
bin/release/mac[-arm64]/CafeRide.app/Contents/
├── Info.plist                     # CFBundleIdentifier app.caferide.desktop + Bluetooth usage descriptions
├── MacOS/CafeRide                 # Electron executable
├── Frameworks/                    # Electron framework/helpers (signed ad-hoc)
└── Resources/
    ├── app.asar
    ├── app-config.json
    ├── icon.icns                  # valid multi-size icon generated from resources/icon.png
    ├── THIRD_PARTY_NOTICES.txt
    ├── renderer/dist/{index.html,hud.html,assets/}
    ├── backend/darwin/caferide-backend   # embeds server/Info.plist (__TEXT,__info_plist)
    └── lib/                       # bundled non-Apple dylibs when needed (@loader_path seam)
```

`npm run package:mac` produces the DMG (`CafeRide-<version>[-arm64].dmg`) on macOS;
`package:dir` produces only the unpacked `.app` (`mac` on x64, `mac-arm64` on arm64
with electron-builder's default naming). The beta build is **ad-hoc signed**, not
Developer ID signed or notarized:

- `mac.identity: "-"`, `mac.hardenedRuntime: false`, `mac.notarize: false` in
  `clients/desktop/package.json`. Ad-hoc signing keeps the modified Electron bundle
  and bundled backend/SimpleBLE dylibs loadable on Apple Silicon without an Apple
  Developer account; hardened runtime is disabled because the beta has no notarized
  Developer ID/entitlements setup. `CSC_FOR_PULL_REQUEST=true` is only used in CI so
  ad-hoc signing also runs on PR builds (no certificates or secrets are involved).
- **Gatekeeper:** a DMG/app downloaded from the network is quarantined. For the local
  unsigned/ad-hoc beta, right-click → **Open** (or System Settings → Privacy &
  Security → **Open Anyway**) on first launch, or clear quarantine with
  `xattr -dr com.apple.quarantine /Applications/CafeRide.app`. Builds copied locally
  from `bin/release/` are not quarantined. Developer ID signing + notarization is deferred
  to the post-beta release/signing work; later builds can override signing via
  electron-builder CLI flags (e.g. `-c.mac.identity="$CSC_NAME"` and
  `-c.mac.hardenedRuntime=true`) or config changes, with Apple notarization env vars
  once credentials exist.
- **Bluetooth permission strings:** the Electron app gets
  `NSBluetoothAlwaysUsageDescription` and `NSBluetoothPeripheralUsageDescription`
  through `mac.extendInfo` (same copy as the backend). The bundled backend executable
  embeds `server/Info.plist` with its own bundle id `com.caferide.backend` and both
  keys; `server/CMakeLists.txt` now adds `-sectcreate __TEXT __info_plist` on all Apple
  builds even when SimpleBLE is absent. No App Sandbox/`com.apple.security.device.bluetooth`
  entitlement is needed for this unsandboxed local beta.
- **Relocatable dylibs:** on macOS `scripts/build_packaged_backend.mjs` copies every
  non-Apple dynamic dependency of the backend (SimpleBLE-family dylibs and e.g.
  Homebrew OpenSSL's `libcrypto`) into `staging/lib` → `Contents/Resources/lib`,
  rewrites the backend's references to `@loader_path/../../lib/<name>` and bundled
  dylibs' references to `@loader_path/<name>`, sets their IDs to `@rpath/<name>`,
  ensures the backend LC_RPATH `@loader_path/../../lib`, and fails if any non-system
  dependency is unresolved or still absolute after staging. Static SimpleBLE/OpenSSL
  links stage nothing. The Electron backend manager also prepends
  `Contents/Resources/lib` to `DYLD_LIBRARY_PATH` when that directory exists, and
  dyld "Library not loaded" failures map to the `library_missing` banner.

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
  `resources/renderer/dist`; Electron starts the bundled backend automatically from
  `resources/backend/<process.platform>/caferide-backend[.exe]` (real BLE when
  SimpleBLE was available at build time, mock-only otherwise). If the binary is
  missing, the app still loads its full UI and shows a clear “sensor service is
  missing” banner instead of a blank window.
- Runtime config stays local-only in packaged builds unless `resources/app-config.json`
  is customized or cloud env overrides are supplied. Dev is env-driven; the shipped
  `resources/app-config.json` is not read in development unless
  `CAFERIDE_APP_CONFIG_FILE` points at a file. In both modes local SQLite, preferences
  and `~/.caferide` data paths are unchanged.

## Verification

```sh
cd clients/renderer
npx tsc --noEmit && npm test && npm run build

cd ../desktop
npm run build

cd ../..
npm run package:prepare && npm run package:dir
npm run package:smoke -- --skip-build
# Check resources/renderer/dist/{index.html,hud.html}, resources/app.asar,
# resources/app-config.json, resources/backend/<platform>/caferide-backend,
# resources/THIRD_PARTY_NOTICES.txt and dist-electron/{app-config,backend-*}.js
# inside app.asar.
cat bin/release/linux-unpacked/resources/app-config.json
bin/release/linux-unpacked/resources/backend/linux/caferide-backend --help
#     should report "BLE support: SimpleBLE (real BLE enabled)" when built with
#     SimpleBLE, or "mock-only" for a mock-only package.
ldd bin/release/linux-unpacked/resources/backend/linux/caferide-backend
readelf -d bin/release/linux-unpacked/resources/backend/linux/caferide-backend | grep -E 'RPATH|RUNPATH'
```

CI (`.github/workflows/ci.yml`, Ubuntu job) has no SimpleBLE, so staging logs the
mock-only warning and packages a mock-only backend; CI runs `npm run package:dir` and
checks the unpacked output contains the executable, renderer entry pages, `app.asar`
(including `app-config.js`), `resources/app-config.json` with the local-only defaults
and no secret material, `resources/backend/linux/caferide-backend` (executable,
`--help` reports mock-only), and `resources/THIRD_PARTY_NOTICES.txt`. The same job then
runs `npm run package:smoke -- --skip-build` under `Xvfb` to verify the packaged
runtime with the mock backend. Backend lifecycle/pure logic and app-config
parsing/gating are covered by renderer Vitest specs (`backend-config.test.ts`,
`backend-log.test.ts`, `backend-url.test.ts`, `backend-status.test.ts`,
`app-config.test.ts`) that CI runs without Electron or BLE hardware.

The macOS job (`TypeScript & desktop (macOS)`, check name unchanged) does not have
SimpleBLE either and runs `npm run package:dir` with `CAFERIDE_DISABLE_SIMPLEBLE=1`,
Homebrew OpenSSL (`OPENSSL_ROOT_DIR`) and ad-hoc signing enabled for PR builds. It
asserts the unpacked `CafeRide.app` executable, `app.asar` entries, renderer pages,
app-config defaults/no secrets, `THIRD_PARTY_NOTICES.txt`, valid `icon.icns`, app
`Info.plist` bundle id/category/Bluetooth keys, backend embedded Bluetooth keys,
mock-only `--help`, no `/opt/homebrew` or `/usr/local` dylib references in
`otool -L`, and the `@loader_path/../../lib` LC_RPATH. This validates the macOS
packaging layout/configuration without launching the GUI or building a DMG in CI.
The new configuration/staging pure helpers are also checked on Linux via
`clients/renderer/tests/app/macos-packaging-config.test.ts` and
`packaged-backend-deps.test.ts`.

Windows packaging configuration and the Windows dependency helpers are covered by
`clients/renderer/tests/app/windows-packaging-config.test.ts` and the PE import
parsing/classification tests in `packaged-backend-deps.test.ts`, which run as part of
the existing Ubuntu/macOS `npm test` steps (job names unchanged). No native Windows
packaging job is added in this step: hosted runners would need a deterministic
Visual Studio/OpenSSL/SimpleBLE toolchain and the backend's Winsock port first, so
Windows CI packaging validation remains a follow-up.

### GitHub Actions release builds

`.github/workflows/release-build.yml` builds downloadable installers on GitHub
runners. It runs from **Actions → Release Builds → Run workflow** (manual) and on
`v*` tag pushes. Workflow-dispatch builds upload artifacts to the Actions run; tag
builds also publish the artifacts and SHA-256 checksums to a GitHub Release
(prerelease when the tag contains `-`).

- **Linux job (`ubuntu-latest`):** installs CMake/OpenSSL/D-Bus build deps, runs
  `npm ci`, builds the pinned SimpleBLE 1.4.0 source with
  `./scripts/bootstrap_simpleble.sh`, then runs `npm run package:linux` with
  `SIMPLEBLE_PREFIX=.cache/simpleble/1.4.0` and
  `CAFERIDE_REQUIRE_SIMPLEBLE=1`. Verifies the staged backend reports SimpleBLE,
  writes `SHA256SUMS-linux.txt`, and uploads `.AppImage` + `.deb`.
- **macOS job (`macos-latest`):** builds SimpleBLE from the same pinned source,
  ensures Homebrew OpenSSL (`OPENSSL_ROOT_DIR`) is available, runs
  `npm run package:mac` with `CAFERIDE_REQUIRE_SIMPLEBLE=1` and ad-hoc signing, and
  uploads the host-architecture `.dmg` + `SHA256SUMS-macos.txt`. Apple Developer ID
  signing/notarization and clean-Mac validation remain deferred.
- **Windows:** not included yet; the C++ backend still needs its Winsock port and a
  deterministic Windows build toolchain before a Windows job can produce an installer.
- **Trigger requirements:** `workflow_dispatch` only works once this workflow file is
  on the repository default branch (`staging`), so merge the workflow there first;
  push a `v*` tag only after the release branch is approved. Artifact retention is
  14 days; publish/tag builds create a GitHub Release.
- **Unverified until first Actions run:** the first Linux/macOS workflow run has not
  executed on GitHub-hosted runners from this Linux workspace; check its logs before
  distributing artifacts more widely.

Optional macOS verification on a Mac host:

```sh
npm run package:prepare && npm run package:dir   # or package:mac for the DMG
APP="$(find bin/release -maxdepth 2 -name CafeRide.app -print -quit)"
plutil -p "$APP/Contents/Info.plist" | grep -i bluetooth
"$APP/Contents/Resources/backend/darwin/caferide-backend" --help
otool -L "$APP/Contents/Resources/backend/darwin/caferide-backend"
otool -l "$APP/Contents/Resources/backend/darwin/caferide-backend" \
  | grep -A3 "cmd LC_RPATH"
codesign --verify --deep --strict "$APP"   # ad-hoc signature check
```

Optional Windows verification on a Windows host (after the Winsock backend port
lands; none of this has been run on the Linux implementation host):

```powershell
npm run package:prepare && npm run package:dir   # win-unpacked, no installer
Get-Item bin/release/CafeRide-Setup-*.exe
# After install: %LOCALAPPDATA%\Programs\CafeRide\CafeRide.exe
# Check resources\backend\win32\caferide-backend.exe --help and resources\lib\*.dll,
# confirm shortcuts/Start Menu/uninstall entry, local history persistence across
# upgrade/uninstall/reinstall, and the Windows Firewall prompt behavior above.
```

### Verification notes (Steps 1–2, 2026-12-27)

- Locally on Linux: renderer `npx tsc --noEmit`, `npm test` (102 files / 1,155
  tests), `npm run build`; desktop `npm run build`; root `npm run package:prepare`
  and `npm run package:dir`.
- Packaged layout: `bin/release/linux-unpacked/` has `caferide` (no missing `ldd`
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

### Verification notes (Step 3, 2026-12-27)

- Local SimpleBLE state verified: `/usr/local` provides SimpleBLE 1.4.0 (CMake
  config version and `simpleble.pc` both 1.4.0) as a **static** `libsimpleble.a`
  built for Linux + Dongl with `DBus1`/`Threads` link dependencies; there are no
  SimpleBLE `.so` files or plugins to bundle.
- `npm run package:backend` built the Release backend with
  `SimpleBLE found: real BLE source enabled`; the staged/packaged binary reports
  `BLE support: SimpleBLE (real BLE enabled)`, is executable, has `RUNPATH`
  `$ORIGIN/../../lib`, and `ldd` resolves all dependencies on this host
  (`libcrypto.so.3`, `libdbus-1.so.3`, C/C++ runtime, transitive dbus libs). No
  `resources/lib` directory is emitted because none is required for static
  SimpleBLE.
- `./scripts/bootstrap_simpleble.sh` was run end-to-end: it cloned `v1.4.0` at
  the pinned commit, built/installed static `libsimpleble.a` into
  `.cache/simpleble/1.4.0`, and staging with `SIMPLEBLE_PREFIX=.cache/simpleble/1.4.0`
  produced a SimpleBLE-enabled backend.
- Mock-only fallback verified with `CAFERIDE_DISABLE_SIMPLEBLE=1`: staging warns,
  builds a backend reporting `BLE support: mock-only (SimpleBLE not found at build
  time)`, emits no runtime libs, and `CAFERIDE_REQUIRE_SIMPLEBLE=1` fails clearly
  with setup guidance. Real staging was restored afterward for the final package.
- `npm run package:dir` and `npm run package:linux` unpacked layout contains
  `resources/backend/linux/caferide-backend` and
  `resources/THIRD_PARTY_NOTICES.txt`; direct invocation of the packaged backend
  with temp `HOME`/`CAFERIDE_WORKOUTS_FILE` passes the protocol smoke test, and the
  packaged Electron launcher starts the bundled backend successfully.
- Not verified in Step 3: clean-machine Linux installs without system
  `libdbus-1`/`libcrypto`, real BLE trainer/HR hardware (mock only in this
  environment), AppImage/.deb runtime smoke on a clean machine, and macOS/Windows
  runtime (config stubs only; `@loader_path` and DLL notes are documented but not
  exercised).

### Verification notes (Step 4, 2026-12-27)

- Local verification: `npm run protocol:check`; renderer `npx tsc --noEmit`,
  `npm test` (103 files / 1,175 tests), `npm run build`; desktop `npm run build`;
  root `npm run package:prepare` and `npm run package:dir`.
- Packaged layout verified: `bin/release/linux-unpacked/resources/app-config.json`
  contains the exact local-only defaults (all features false, Supabase/Strava fields
  null/false, no `service_role`/`sb_secret_` text), and `app.asar` includes
  `dist-electron/app-config.js`.
- Packaged Electron runtime checks on Linux (`--no-sandbox`, isolated temp `HOME` /
  `--user-data-dir`, `CAFERIDE_BACKEND_ARGS=--mock`, CDP bridge inspection):
  - **Local-only defaults (no env):** `window.caferide.auth.getState()` →
    `unavailable`/`configured:false` with all providers off; `social.getState()`
    → `configured:false`; `strava.getState()` → `unavailable`/`configured:false`.
    The Bike Locker Account tab shows the existing “Cloud accounts aren't configured
    in this build” local-only panel and Friends shows the local-only unavailable
    state, with only generic main-process logs.
  - **Env override:** launching the packaged app with
    `CAFERIDE_SUPABASE_URL=http://127.0.0.1:54321`, a publishable test key,
    `CAFERIDE_SUPABASE_GOOGLE_ENABLED=1` and `CAFERIDE_STRAVA_CLIENT_ID=12345`
    enabled the packaged services (`auth` `signed_out`/`configured:true`, providers
    password/magic-link/Google on; `social` `configured:true`; `strava`
    `signed_out`/`configured:true`), confirming env overrides work for packaged E2E
    without editing the bundled file.
  - **Feature gate:** adding `CAFERIDE_FEATURE_FRIENDS=0` kept accounts configured
    while `social.getState()` stayed `configured:false` and main logged the generic
    “friends are disabled in the app config” reason.
  - **Config-file enablement:** launching the packaged app with
    `CAFERIDE_APP_CONFIG_FILE` pointing at a local-only JSON file with all three
    features on, a loopback URL, publishable key, `googleEnabled: true` and a numeric
    Strava client id enabled `auth` (providers on), `social` and `strava` configured
    without code changes.
- Unit coverage: `clients/renderer/tests/app/app-config.test.ts` (packaged defaults,
  file parsing/merging, dev/packaged env overrides, service-role/secret rejection,
  secret-field/env stripping, feature gating, local path preservation, no-secret
  diagnostics), plus `social-service.test.ts`/`friends-view.test.ts` disabled-state
  tests.
- Not verified in Step 4: a live sign-in/account flow against a running Supabase stack
  from the packaged binary (services were verified as configured/unconfigured via
  bridge state, and sign-in flows remain covered by existing renderer/Electron E2E
  tests in dev), real hosted Supabase/Strava enablement, macOS/Windows packaged
  runtime, and real BLE hardware.

### Verification notes (Step 5, 2026-12-27)

- **Checks run:** `npm run protocol:check`; `node --check scripts/package_smoke.mjs`;
  `bash -n scripts/dev.sh`; renderer `npx tsc --noEmit`, `npm test` (103 files / 1,175
  tests passed) and `npm run build`; desktop `npm run build`; root
  `npm run package:prepare`, `npm run package:dir`, `npm run package:smoke`,
  `npm run package:smoke -- --skip-build` (repeated runs) and `npm run package:linux`.
- **Packaged unpacked runtime (`npm run package:smoke`, also `--skip-build`):**
  **29/29 checks passed** on Linux against the SimpleBLE-enabled packaged backend
  launched with `CAFERIDE_BACKEND_ARGS=--mock` and isolated temp HOME/XDG/user-data/DB/
  workouts/backend-log:
  - packaged `resources/renderer/dist/index.html` loaded via `file:`; bundled
    `resources/backend/linux/caferide-backend` spawned on a dynamic loopback port,
    logged readiness/no failures and ran as the only backend process; dashboard
    reached `Ready · 5 sensors` over WebSocket with no backend error banner.
  - dashboard and HUD `prefers-reduced-motion` emulation reported matching media query
    with zero transition duration / no animation; both renderer consoles collected
    zero errors via CDP (dashboard before/after restart, HUD after reload).
  - `window.caferide.activities.record` created a 12.5 km / 1,800 s ride in the temp
    SQLite DB, list/stats included it and Bike Locker History rendered “London Trail”;
    after closing the window, relaunching on the same temp data spawned a fresh
    managed backend on a new dynamic port and retained the ride in IPC + History UI.
  - pop-out HUD loaded packaged `resources/renderer/dist/hud.html` via `file:`,
    replayed cached compact prefs/progress/elapsed/incline/gradient state, reported the
    same backend bridge URL, accepted live IPC preference/incline/ride-state updates
    (size, progress line, elapsed, gradient map title) and hid cleanly.
  - closing the dashboard window exited both Electron runs with code 0, left zero
    isolated backend/Electron processes, and the backend log recorded two clean
    ready/stop lifecycles.
  - cleanup verified with a launch-failure probe (`--app /bin/false`, exit 1) and a
    mid-run SIGINT probe (exit 1): no `/tmp/caferide-pkg-smoke-*` dirs or matching
    processes remained.
- **Installer layouts (`npm run package:linux`):** produced
  `bin/release/CafeRide-0.1.0.AppImage` (124 MiB) and
  `bin/release/caferide-desktop_0.1.0_amd64.deb` (99 MiB, `Depends:
  libgtk-3-0, libnotify4, libnss3, libxss1, libxtst6, xdg-utils, libatspi2.0-0,
  libuuid1, libsecret-1-0`, desktop entry `caferide.desktop` + 512×512
  `caferide.png`). AppImage `--appimage-extract` and `dpkg-deb -x` both contain
  `resources/{app.asar,app-config.json,THIRD_PARTY_NOTICES.txt,renderer/dist/index.html,
  renderer/dist/hud.html,backend/linux/caferide-backend}`; `app-config.json` has the
  local-only defaults and the packaged backend `--help` reports
  `BLE support: SimpleBLE (real BLE enabled)`. Running
  `node scripts/package_smoke.mjs --skip-build --app <deb-extracted>/opt/CafeRide/caferide`
  and `--app <appimage-extracted>/squashfs-root/caferide` each passed **29/29 checks**.
- **Unverified / limitations:** physical BLE trainer/HR hardware (all runtime checks
  use `--mock`; SimpleBLE is only exercised by the binary/`--help` build); clean-machine
  Linux install without system libraries (`libdbus-1.so.3`, `libcrypto.so.3`) or without
  `Xvfb`; direct AppImage launch on this host (blocked by missing `libfuse.so.2` —
  `--appimage-extract` + extracted runtime worked); AppImage launch without
  `--no-sandbox` (the extracted/unpacked `chrome-sandbox` is not root-owned mode 4755,
  so it aborts with the SUID helper error); macOS/Windows packaged runtime; code
  signing/notarization and `electron-updater`/release feed (not implemented yet).

### Verification notes (Step 6, 2026-12-27 — Linux host; macOS runtime unverified)

- **Checks run on Linux:** `npm run protocol:check`; `node --check
  scripts/build_packaged_backend.mjs`; `node --check scripts/packaged_backend_deps.mjs`;
  `bash -n scripts/bootstrap_simpleble.sh`; YAML/JSON parse checks for
  `.github/workflows/ci.yml`, root and desktop `package.json`; renderer
  `npx tsc --noEmit`, `npm test` (105 files / 1,187 tests passed, including new
  `packaged-backend-deps.test.ts`, `macos-packaging-config.test.ts` and the added
  macOS packaged-config env test in `backend-config.test.ts`) and `npm run build`;
  desktop `npm run build`; root `npm run package:dir`; root
  `npm run package:smoke -- --skip-build`.
- **Linux regression:** `npm run package:dir` still stages the SimpleBLE-enabled
  Linux backend (`runtime libs: none`), emits the unpacked Linux app, and
  `npm run package:smoke -- --skip-build` passed **29/29 checks** against the packaged
  backend (isolated temp home/data, dynamic loopback backend, packaged renderer/HUD,
  history persistence, clean quits).
- **macOS configuration checks available without a Mac:** the unit tests assert
  `mac.target`/category/ad-hoc `identity`/`hardenedRuntime`/`notarize`, the
  `package:mac[:arm64|x64]` scripts, valid `icon.icns` header/TOC and 512×512 source
  PNG, matching Bluetooth strings in `mac.extendInfo` and `server/Info.plist`,
  `__info_plist` embedding outside the SimpleBLE conditional, the unchanged
  `TypeScript & desktop (macOS)` CI job name and the `otool -L/-l/-D` parse/resolve
  logic (`@loader_path`, `@executable_path`, `@rpath`, absolute paths, search dirs).
  The actual electron-builder macOS `.app`/DMG build and CI mac step were not run on
  this Linux host.
- **Unverified (must be done on a real Mac):** `npm run package:dir`/`package:mac`
  producing and launching `CafeRide.app`/DMG; ad-hoc signing success and Gatekeeper
  first-launch/quarantine behavior; TCC Bluetooth permission prompt and real
  trainer/HR BLE (`--mock` is not hardware validation); clean-Mac resolution of
  bundled `resources/lib` dylibs and `otool -L` verification; arm64/x64 cross-arch
  backend builds (requires matching-arch SimpleBLE/OpenSSL); and Developer ID
  signing/notarization (deferred).

### Verification notes (Step 7, 2026-12-27 — Linux host; Windows runtime/installer unverified)

- **Checks run on Linux:** YAML/JSON parse checks for `.github/workflows/ci.yml`,
  root and desktop `package.json`; `node --check scripts/build_packaged_backend.mjs`,
  `node --check scripts/packaged_backend_deps.mjs`,
  `node --check scripts/check_packaging_host.mjs`; `node
  scripts/check_packaging_host.mjs win32` fails on Linux with the clear host-guard
  message; renderer `npx tsc --noEmit`, `npm test` (106 files / 1,198 tests passed,
  including new Windows config, host-guard, PE-import parser and DLL classification/
  search tests) and `npm run build`; desktop `npm run build`; root
  `npm run protocol:check`,
  `npm run package:dir` and `npm run package:smoke -- --skip-build` (Linux regression
  still succeeds).
- **Windows config checks available without Windows:** unit tests assert the NSIS
  target/artifact name/assisted per-user options/shortcuts/icons/unsigned settings,
  `.exe` metadata/copyright and app id, unchanged Linux/macOS target config, valid
  multi-size `icon.ico` frames (DIB <256, PNG 256) generated from the 512×512 PNG,
  root/desktop host guards, and the build script's Windows staging seam/blocker
  wording. Pure tests cover PE32+ import + delay-import parsing, dumpbin/objdump
  import-output parsers, Windows system/API-set/MSVC-runtime DLL classification (case-insensitive),
  DLL resolution beside the referencing file then search dirs, and deduplicated
  Windows search-dir construction from prefixes/PATH/extras. The PE parser was also
  spot-checked against real PE files already present in `node_modules`
  (`electron-winstaller/vendor/Setup.exe`, `wix.dll`, `7z-x64.exe`) and matched
  `objdump -p` regular imports while also reading delay imports.
- **Linux regression:** `npm run package:dir` still stages the SimpleBLE-enabled
  Linux backend and emits the unpacked Linux app; `npm run package:smoke --
  --skip-build` passed 29/29 checks.
- **Unverified (must be done on a Windows host after the backend Winsock port):**
  compiling `caferide-backend.exe` (blocked today by POSIX sockets in
  `ws_server.cpp`/`prefs.cpp` and the explicit build guard), resolving/copying real
  Windows SimpleBLE/OpenSSL DLLs and MSVC runtime on a clean machine, electron-builder
  `--win`/NSIS installer creation, install/upgrade/uninstall/shortcut behavior,
  `PATH`-based `resources/lib` DLL discovery at runtime, Windows Defender Firewall
  prompt behavior, real BLE/WinRT hardware, Windows CI packaging job, and code
  signing/SmartScreen reputation (deferred).
