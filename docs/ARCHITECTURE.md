# CafeRide — Architecture & Plan

CafeRide is an OS-agnostic cycling-trainer tracking app (Zwift-style): a **C++ backend**
that polls BLE sensors and a **TypeScript frontend** that renders live stats. The two
communicate over a **binary protocol on a WebSocket**, chosen for low latency and a
tiny on-the-wire footprint.

---

## 1. Goals & constraints

| Goal | Why it matters |
|------|----------------|
| Low latency, "little to no lag" | Real-time power/cadence/HR graphs must update as you pedal |
| Lightweight updates | Streaming raw sensor deltas, not re-sending whole state each frame |
| OS-agnostic | Backend must run on macOS, Linux, (and ideally Windows) without code changes |
| Decoupled server/clients | Any number of clients (web dashboard, mobile, smart display) can subscribe |

### Why WebSocket + binary structs (not MQTT / gRPC-Web)

- **MQTT** — great for fan-out to many consumers and "last known value" via a broker,
  but adds a broker dependency, TCP head-of-line blocking, and JSON/parse overhead.
  Overkill for a single-machine trainer→dashboard link.
- **gRPC-Web** — strong typing and throughput, but needs a transcoder/proxy and is
  heavier to stand up.
- **WebSocket + binary structs** — direct, connection-oriented, no broker, and a binary
  frame is the smallest possible payload. This is the recommended transport.

> If CafeRide later scales to many clients / mobile apps, a broker (MQTT) or a
> pub/sub layer can be added *behind* the same binary protocol.

---

## 2. High-level architecture

```
┌─────────────────────────────┐        ┌──────────────────────────────┐
│      C++ Backend             │        │     TypeScript Frontend       │
│                         │  WS    │                          │
│  ┌─────────────────────┐   │ binary │  ┌──────────────────────┐   │
│  │  Sensor Poller       │   │ frames │  │  WS Client            │   │
│  │  (BLE transport)     │◄──┼───────┼─►│  DataView parser       │   │
│  └─────────┬───────────┘   │        │  └──────────┬───────────┘   │
│            │                │        │             │                │
│  ┌─────────▼───────────┐   │        │  ┌──────────▼───────────┐   │
│  │  Binary Encoder       │   │        │  │  Live Graph / UI      │   │
│  │  (little-endian)      │   │        │  └──────────────────────┘   │
│  └───────────────────────┘   │        │                              │
└─────────────────────────────┘        └──────────────────────────────┘
```

- **Backend** owns the BLE connections, polls each sensor on a fixed tick, encodes the
  latest values into binary frames, and broadcasts them to every connected client.
  Sensor reads come from a cache filled by BLE notifications on a separate thread, so the
  poll loop never blocks on Bluetooth (§5).
- **Frontend** connects, decodes frames with a `DataView`, and updates the graphs.

---

## 3. Repository layout

```
CafeRide/
├── docs/                    ← ARCHITECTURE.md (this file), protocol.md, PACKAGING.md, plans/
├── protocol/
│   └── spec.json            ← canonical machine-readable wire constants (source for codegen)
├── README.md
├── CMakeLists.txt           ← top-level build + test registration
├── bin/
│   └── release/             ← generated electron-builder output (gitignored)
├── server/                  ← C++ backend (the single service)
│   ├── CMakeLists.txt
│   ├── Info.plist           ← macOS Bluetooth usage description
│   ├── include/
│   │   ├── protocol.hpp       ← binary frame builders (uses generated constants)
│   │   ├── protocol_generated.hpp ← AUTO-GENERATED wire constants (do not edit)
│   │   ├── protocol_reader.hpp ← bounds-checked ByteReader + frame/header parser
│   │   ├── ws_server.hpp      ← minimal RFC 6455 WebSocket server
│   │   ├── sensors.hpp        ← SensorSource interface + mock + shared channel list
│   │   ├── trainer_control.hpp ← TrainerControl capability interface
│   │   ├── device_switcher.hpp ← DeviceSwitcher capability interface
│   │   ├── ble_source.hpp     ← SimpleBLE source factory / config
│   │   ├── ble_parsers.hpp    ← pure FTMS/CPS/HR parsers (unit-tested)
│   │   ├── ble_control.hpp    ← FTMS control-point state machine (unit-testable)
│   │   ├── backend.hpp        ← Backend owner: source + resolved capabilities
│   │   ├── cli.hpp            ← CliOptions (parsed command line)
│   │   ├── session.hpp        ← Session: owns backend, poll + broadcast loop
│   │   └── application.hpp    ← Application: wires server + session, runs the loop
│   ├── src/                   ← one .cpp per header above
│   └── tests/
│       └── unit_tests.cpp     ← protocol + parser unit tests (no hardware)
├── clients/
│   ├── renderer/            ← Vite + TypeScript UI (dashboard + HUD)
│   │   ├── index.html         ← dashboard entry (root div + src/main.ts)
│   │   ├── hud.html           ← pop-out HUD entry (src/hud-main.ts)
│   │   ├── vite.config.ts     ← multi-page build (index + hud)
│   │   ├── tests/             ← Vitest specs mirroring src/ (app/, game/pixel-trail/, biomes/)
│   │   └── src/               ← source modules (no test files)
│   │       ├── main.ts, hud-main.ts ← bootstraps
│   │       ├── app/           ← store, telemetry wiring, router, formatters
│   │       ├── components/    ← modal, metric card, power profile
│   │       ├── screens/       ← home, ride, workouts, settings, bike-locker, hud
│   │       └── styles/        ← tokens (theme) + per-screen CSS
│   └── desktop/             ← Electron shell (main process, preloads, windows)
│       ├── electron/          ← TS main/preload/window modules (incl. app-config.ts)
│       └── resources/         ← packaging build resources (icon, app-config.json, notices)
├── packages/
│   └── core/                ← @caferide/core (protocol, TelemetryClient, effort palette)
│       └── src/
│           ├── protocol.ts          ← decoder / encoders (re-exports generated constants)
│           └── protocol.generated.ts ← AUTO-GENERATED wire constants (do not edit)
├── tools/
│   └── spike/               ← Phase 2a throwaway SimpleBLE probe
│       ├── ble_spike.cpp
│       ├── Info.plist
│       └── CMakeLists.txt
└── scripts/
    ├── gen_protocol.mjs     ← generates C++/TS constants from protocol/spec.json
    ├── dev.sh               ← protocol check + build + test + run the whole stack
    ├── build.sh             ← interactive packaging build menu
    ├── protocol_smoke.mjs   ← end-to-end protocol smoke test (loads protocol/spec.json)
    ├── package_smoke.mjs    ← isolated Linux packaged-app runtime smoke (CDP + mock backend)
    ├── build_packaged_backend.mjs ← Release backend build + electron-builder staging
    └── bootstrap_simpleble.sh ← pinned SimpleBLE 1.4.0 local install for packaging
```

---

### 3.1 Desktop shell, local ride history & IPC (2026-12-26)

- **Ownership:** the Electron main process (`clients/desktop/electron/local-store.ts`)
  is the only writer of local ride history. It uses Node's built-in `node:sqlite`
  (`DatabaseSync`, loaded via `process.getBuiltinModule`), avoiding native addon
  rebuild/packaging. The DB defaults to `~/.caferide/caferide.db` and is overridable
  with `CAFERIDE_DB_FILE`. Each open enables WAL, foreign keys and a 5 s busy timeout;
  versioned migrations (`schema_migrations` + `PRAGMA user_version`) create
  `activities`, `gear`, `rider_profiles` and `sync_queue`.
- **Capture path (renderer):** `RideScreen` feeds pure `RideSummaryAccumulator`
  (`app/ride-summary.ts`) and `RideCaptureController` (`app/ride-capture.ts`) from live
  samples, workout transitions and Free Ride route progress (`FreeRideFlow` /
  `PixelTrail`). One UUID is generated per ride session; natural completions save once,
  End & Save records unfinished rides, Exit without saving / Stop / idle discard, and
  Free Ride “Loop forever” resumes the same activity id. `summary_json` stores
  provenance (`kind`, `completed`, `distanceSource`, `elevationSource`); absent sensor
  metrics stay `null`.
- **IPC boundary:** `activity-contract.ts` holds shared types, channel names and
  payload sanitizers; `preload.ts` exposes promise-based
  `window.caferide.activities.{record,list,get,stats}` via `ipcRenderer.invoke` with
  literal channel names; `main.ts` registers `ipcMain.handle` handlers backed by
  `ActivityService`, which lazily opens the store and converts validation/storage/open
  failures into typed `{ ok: false, error }` results (it never rejects or throws into the
  ride flow). Plain browser dev has no bridge and capture saves are silent no-ops.
- **Pop-out HUD overlay controls:** `app/hud-overlay.ts` owns pure HUD opacity
  normalization/root application (`--hud-opacity`, `data-hud-opacity`,
  `data-hud-click-through`); `HudScreen` applies each existing `hud:preferences` JSON
  payload live while the HUD window body stays transparent. `app/hud-auto-open.ts` +
  `HudLauncher` auto-open once per Free Ride/workout session without focus stealing,
  suppress after manual hide, and reset on idle/finish/new session. On the main side,
  `hud-layout.ts` `parseHudPreferences` reads `clickThrough`; `HudSession` (with an
  injectable window factory for tests) applies `HudWindow`/`Window.setClickThrough`
  (`setIgnoreMouseEvents`) on creation, reopen and live preferences updates, and the
  dashboard Settings switch turns it off to regain control. No new IPC channels or
  protocol fields; details in `docs/GRAPHICS_SETTINGS.md`.
- **Display-sleep prevention on rides:** `power-contract.ts` owns the narrow
  `power:ride-active` channel, `preventSleepDuringRides` default/normalizer and
  guards; `preload.ts` exposes `window.caferide.setRideActive(active)` with a
  literal channel `power:ride-active` (the HUD preload does not report
  activity). `RideScreen` reports active only for a riding Free Ride or a
  running/paused workout (pure `app/display-sleep.ts`), deduping transitions and
  reporting `false` on startup/dispose; renderer boot forwards stored
  preferences through the existing `hud:preferences` JSON
  (`syncPreferencesToMain`). Main `power-runtime.ts` + pure `power-save.ts`
  (`DisplaySleepController`) wrap Electron `powerSaveBlocker` so at most one
  `prevent-display-sleep` blocker runs only while the preference is enabled and
  a ride/workout is active; `main.ts` applies preference JSON on
  `hud:preferences`/`hud:show`, resets activity on renderer reload/crash
  (`MainWindow.onRendererReset`), window close, and disposes on `before-quit`/
  teardown. Works with the pop-out HUD closed; no backend/protocol changes.
- **Schema & sync readiness:** versioned SQLite migrations now reach v5 — v2 adds
  activity `origin`/`cloud_updated_at`/`synced_at`/`claimed_at` for cloud merge and
  account claiming, v3 adds gear `brand`/`model`/`color`/owner/provenance/`deleted_at`
  plus per-owner single-default and gear-link indexes, v4 adds owner-scoped
  `rider_profiles` (rider details, visibility/leaderboard opt-out, versioned appearance
  JSON, provenance/claim metadata), and v5 adds account-scoped social caches
  (`friends_cache`, `friend_requests_cache`, `blocked_users_cache`, `leaderboard_cache`,
  `social_cache_meta`). `sync_queue` carries activity, gear and profile work with
  attempts/backoff/tags; `gear` reads derive mileage/ride count from linked same-owner
  rides. Local persistence stays complete and offline-first even when cloud auth/sync
  are unavailable. See `docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17 for the decision log,
  verification and open questions.

### 3.2 Bike Locker / History UI (2026-12-26 → Gear 2026-12-27)

- **Shell:** `screens/bike-locker.ts` is registered in `main.ts` as the `bike-locker`
  route (Home card, third in row 1; Settings and Friends are centered together on row 2
  at the same card width). Sections come from `LOCKER_SECTIONS`
  (`screens/bike-locker/sections.ts`) — **History** (default), **Rider**, **Gear**,
  **Appearance** and **Account** are registry entries (no dead tabs). The header pill
  reflects auth state; selection is preserved across visits.
- **History data flow:** `bike-locker/history-data.ts` calls
  `window.caferide.activities.list({ limit, offset })` (200 per page, newest first, up
  to 1,000 rides) and `stats()` in parallel through the Step 1 preload bridge; missing
  bridge → unavailable card, `{ ok: false }`/thrown list failures → error card, stats
  failure alone is non-fatal. Refresh runs on screen entry, on the manual Refresh button,
  on throttled window focus and when a background sync pass finishes; History also adds a
  sync strip + Sync now and resolves linked gear names in expanded ride details via the
  local gear bridge. No Supabase client or tokens are involved in the renderer.
- **Gear:** `bike-locker/gear-model.ts` owns pure display/draft/validation/sync-strip
  helpers; `gear-view.ts` renders the Gear tab (loading/unavailable/error/empty/list,
  add/edit/validation, set default, retire/reactivate, inline-confirmed delete, unit-aware
  mileage/ride counts, account-scope reload, sync strip + Sync now) through
  `window.caferide.gear`. Details live in `docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17 Step 6.
- **Pure model & view:** `history-model.ts` owns calendar-day period windows (7 days =
  today + previous 6 local days; 30 days = today + previous 29; All time = every ride),
  duration-weighted summaries, unit-aware formatting, ride-card/detail view models and
  chart buckets (7/30 daily bars; All time 12 seven-day bars ending today).
  `history-chart.ts` computes pure geometry and renders dependency-free SVG sized to the
  slot width; `history-view.ts` updates only the affected sections on period/unit
  changes, keeps expanded cards, and renders user data via `textContent`.
- **Rider & Appearance:** `rider-model.ts` + `rider-view.ts` buffer a validated draft
  (name, units, weight 30–250 kg / 66.1–551.2 lb, FTP 50–600 W, default visibility,
  leaderboard opt-out) and save it through the existing `app/preferences.ts` store
  (`updatePreferences`), so Settings, Home, HUD and History stay in sync through
  `onPreferencesChange`; signed-in Rider shows the read-only `@handle` and a profile sync
  strip. `appearance-model.ts`/`appearance-view.ts` edit the versioned rider/bike colour
  document (palette swatches + hex inputs, inline validation, live pixel preview,
  Reset/Discard/Save, profile sync strip) through the same preferences store; the game
  renderer (`drawCadeRider`/`drawScene`/`drawHudCadeScene`) applies saved colours live in
  Free Ride, game-mode workouts, the pop-out HUD and trail previews. Details live in
  `docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17 Steps 3 & 7.

### 3.3 Cloud accounts, ride sync & Bike Locker gear sync (2026-12-26 → 2026-12-27)

- **Auth (main only):** `auth-service.ts` wraps `@supabase/supabase-js` with PKCE,
  encrypted `safeStorage` session storage (`~/.caferide/auth-session.enc`), loopback
  callback flows (email/password, magic link, gated Google) and projects only an
  `AuthState` to `window.caferide.auth`; tokens/keys never enter preload or renderer.
- **Ride sync:** `sync-service.ts` (Electron-free, injected local store/cloud client/clock)
  uploads pending rides through `sync_queue` with exponential backoff, downloads/merges
  own cloud summaries into SQLite, claims guest rides on sign-in, and scopes reads/writes
  per account; `sync-runtime.ts` wires status/Sync now IPC, auth changes, ride/gear
  triggers, focus/poll/retry timers; `sync-client.ts`/`sync-mapping.ts` isolate Supabase
  queries and pure mapping/merge/classification rules.
- **Profile + appearance sync:** `profile-service.ts`/`profile-runtime.ts` expose
  validated, owner-scoped local profile reads/saves over `window.caferide.profile`
  (`profile:get-state|save|changed`); `app/profile-client.ts` mirrors preferences
  (rider fields, visibility/opt-out, appearance) and hydrates Settings/Home/HUD/History/
  game live. `sync-service.ts` runs profile upload/download before gear and rides:
  owner-scoped `profiles` UPDATE / own-row SELECT via RLS, `decideProfileMerge` LWW with
  dirty-local-wins, one-time guest-edit claim, retry/backoff through `sync_queue`, and
  `pendingProfileCount`/`failedProfileCount` in `SyncStatus`; `auth-service.ts` keeps the
  Account/header profile projection aligned.
- **Gear sync:** `gear-service.ts`/`gear-runtime.ts` lazily open the same SQLite DB and
  expose validated, owner-scoped local gear CRUD over `window.caferide.gear`
  (`gear:list|save|remove|set-default`). Cloud sync rides the same pass: gear deletes/
  upserts run first (upsert `is_default:false`, then `set_default_gear` RPC), then
  paginated gear download/merge + cloud-delete reconciliation, then ride uploads whose
  `gear_id` exists in cloud, best-effort gear `mileage_m` snapshots, then ride download/
  merge; first gear upload backfills synced rides' gear links. Activity gear links are
  ownership-checked locally (explicit input sanitization, merge/mileage owner filter) and
  by cloud `activities_guard_gear_owner` + RLS. New rides inherit the viewer-scope default
  gear in `ActivityService`.
- **Friends, leaderboards & privacy (Step 8):** `social-service.ts`/`social-client.ts`/
  `social-runtime.ts` (Electron main) call `list_friends`, `list_friend_requests`,
  `list_blocked_users`, `send_friend_request`, `respond_friend_request`, `remove_friend`,
  `block_user`, `unblock_user` and `friend_leaderboard` through the authenticated
  Supabase client, map errors to fixed messages, and cache projected lists/leaderboards
  in SQLite v5 per account (stale-while-revalidate). `preload.ts` exposes narrow typed
  `window.caferide.social` channels; `screens/friends.ts` + `screens/friends/*` render
  the top-level Friends / Leaderboards / Privacy tabs, and privacy edits flow through
  the Step 7 preferences/profile sync path; profile saves/uploads/merges invalidate
  leaderboard caches immediately. Additive cloud migration `0004_social_blocks.sql`
  adds `list_blocked_users()` and `friendship_id` on `list_friends()`.
- **Strava upload-only (Step 9):** main-process `strava-service.ts` (Electron-free,
  injectable clock/client/loopback/store) + `strava-runtime.ts`/`strava-client.ts`/
  `strava-contract.ts`/`strava-config.ts` project connection metadata via
  `list_external_connections()`, own link rows via RLS and upload state over
  `window.caferide.strava` (`strava:get-state|refresh|connect|cancel-connect|disconnect|
  upload|retry|changed`); only the public `CAFERIDE_STRAVA_CLIENT_ID` + optional loopback
  redirect live in desktop config. OAuth opens the system browser with a random state
  to the loopback callback, and main passes the one-time code to the server-side
  `strava-connect` Edge Function; tokens are AES-256-GCM encrypted/refreshed and used
  only in the Edge Function scaffold (`supabase/functions/strava-*`, service role +
  server env; not provisioned locally/in compose). Local SQLite migration v6 adds
  account-scoped `external_uploads` for idempotent retry/backoff/status; `RideScreen`
  calls the post-ride Upload/Skip prompt only after `activities:record` succeeds and
  only while a Strava connection is active (no prompt on discard, sign-out,
  unconfigured or disconnected; once per saved activity UUID). Account manages
  Connect/Reconnect/Disconnect/Retry and History shows per-ride upload status/actions;
  uploads are summary-only `POST /activities` with explicit visibility mapping and
  unique `(activity_id, provider)` link/job idempotency (no cloud migration, no
  GPX/streams/import/TrainingPeaks implementation).
- **Docs & limits:** full rules, backoff/limits, account isolation and verification live
  in `docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17 Steps 4–9, `docs/SUPABASE_SELF_HOSTING.md`
  §11 and `supabase/functions/README.md`. Real BLE hardware is not involved; raw streams
  remain future steps, cross-device social updates arrive on refresh/focus (no realtime
  push), and Step 9 Edge Functions are a tested scaffold without live Strava/network
  verification.

### 3.4 Linux/Windows window chrome (2026-12-27)

- **Framing:** `MainWindow` keeps the native frame (and macOS traffic lights) on
  `darwin`, but is frameless on Linux and Windows so the renderer can draw a consistent
  titlebar with the usual **Minimize**, **Maximize/Restore** and **Close** controls.
- **IPC contract:** `clients/desktop/electron/window-contract.ts` owns
  `WINDOW_CHANNELS` (`window:minimize`, `window:toggle-maximize`, `window:close`,
  `window:get-state`, `window:state-changed`), `WindowControlState` and
  `CaferideWindowControlsBridge`. `preload.ts` exposes `platform` and
  `windowControls` on `window.caferide`; `main.ts` handles the three actions against
  the sender window and returns maximize/fullscreen state. `Window` forwards
  maximize/unmaximize and fullscreen events as `window:state-changed`.
- **Renderer:** `clients/renderer/src/app/window-chrome.ts` mounts a fixed, draggable
  `.window-titlebar` only when `platform` is `linux` or `win32` (macOS and plain
  browser dev are unchanged). The bar reserves `--window-titlebar-height` for page
  content, full-viewport Free Ride/game-mode stages, dialogs and sticky navigation so
  controls are never covered; fullscreen collapses the reserved band and hides the
  bar. Double-clicking the bar toggles maximize, and the maximize icon/label switches
  to Restore. Styling lives in `styles/window-titlebar.css`; tests in
  `tests/app/window-chrome.test.ts`.
- **Linux/Wayland mixed-DPI restore workaround:** Chromium's fractional-scale Wayland
  path can desync a maximized frameless window restored on a second monitor with a
  different DPI: the renderer stays at the maximized size minus CSD insets and frame
  callbacks/input stall until the window is maximized again. `main.ts` merges
  `WaylandFractionalScaleV1` into Chromium's `--disable-features` on `linux` only
  through the pure `window-platform.ts` helper (existing switches are preserved and
  `darwin`/`win32` are untouched), keeping native Wayland with integer scale factors
  and responsive maximize/restore. macOS keeps its native frame and traffic lights;
  Electron 45/Chromium 156 has a separate upstream AppKit external-display drag/zoom
  regression (`electron/electron#55518`, not present in Electron 44/Chromium 152)
  outside app code, and the dashboard never invokes custom maximize APIs on macOS.

### 3.5 Friends, leaderboards & privacy screen (2026-12-27)

- **Navigation:** Home's fifth card (`#screen-friends`) sits centered beside Settings on
  the second row of the Home arcade menu and opens a top-level Friends screen with
  registry-driven **Friends**, **Leaderboards** and **Privacy** tabs (keyboard tabs,
  preserved selection, auth pill,
  refresh on entry/tab switch/throttled focus). `router.ts` registers `"friends"` beside
  `"bike-locker"`; Bike Locker remains the personal hub.
- **Main-only data path:** `social-contract.ts` (pure projected types + validators +
  typed bridge), `social-service.ts` (Electron-free RPC calls, fixed error mapping,
  generation guards, account-scoped cache), `social-client.ts` (Supabase `rpc()` adapter),
  `social-runtime.ts` (IPC handlers + auth forwarding) and SQLite migration v5
  (`friends_cache`, `friend_requests_cache`, `blocked_users_cache`, `leaderboard_cache`,
  `social_cache_meta`) keep all social data/tokens in Electron main. Renderer only uses
  `window.caferide.social` (`social:get-state|refresh|get-leaderboard|refresh-leaderboard|
  send-request|respond-request|remove-friend|block-user|unblock-user|changed`).
- **Privacy & consistency:** default visibility (Friends/Private/Public) and leaderboard
  opt-out edit the shared preferences store, save through `window.caferide.profile` and
  run a main sync pass so cloud `profiles` and leaderboard rules update immediately
  (server-enforced `leaderboard_opt_out`, profile/activity visibility and block
  exclusions); Settings/Rider/Account/header stay live and Account shows profile
  visibility. Sign-out/DOM clearing/account-scoped cache prevent cross-account leakage;
  signed-out/unavailable states never fake social actions. Explicit Step 8 details/tests
  live in `docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17.

### 3.6 Desktop packaging foundation (2026-12-27)

- **Tooling:** `clients/desktop` uses `electron-builder` (configured in the
  `package.json` `build` field) with `productName` `CafeRide`, app id
  `app.caferide.desktop`, and an icon in `clients/desktop/resources/icon.png`.
  Electron is pinned to exact version `45.7.0` for reproducible packaging.
- **Linux packaging spike:** `npm run package:dir` builds renderer + desktop and emits
  an unpacked app at `bin/release/linux-unpacked/` (gitignored) with the
  executable `caferide`. `npm run package:linux` is configured for AppImage + `.deb`;
  macOS (`dmg`) is configured in Step 6 (§3.11) and Windows (`nsis`) in Step 7
  (§3.12).
- **Contents & load paths:** `dist-electron/` + production dependencies go into
  `resources/app.asar`; `clients/renderer/dist` (dashboard `index.html` + `hud.html`)
  is copied to `resources/renderer/dist` via `extraResources`.
  `clients/desktop/electron/renderer-assets.ts` resolves renderer assets from
  `process.resourcesPath` when `app.isPackaged` and from the source-tree relative path
  in development, so packaged windows load files via `file://` without touching the
  dev server flow.
- **Scope:** this step is packaging foundation only; backend process management,
  bundled `caferide-backend`/SimpleBLE libraries (Steps 2–3, §3.7–3.8), packaged
  runtime config/feature flags (Step 4, §3.9), packaged smoke tests/Linux beta
  acceptance (Step 5, §3.10), macOS bundle/dmg configuration (Step 6, §3.11) and
  Windows NSIS/DLL-staging configuration (Step 7, §3.12) were added next, while
  updater, Developer ID/Windows signing and Windows/macOS runtime verification
  remain subsequent plan steps. See [`PACKAGING.md`](PACKAGING.md) for commands,
  prerequisites and output layout.

### 3.7 Electron backend lifecycle & runtime connection seam (2026-12-27)

- **Manager & pure helpers:** `clients/desktop/electron/backend-process.ts` owns the
  managed C++ backend child process; `backend-config.ts` holds pure path/config/port/
  env/backoff/classification helpers, `backend-contract.ts` the typed preload bridge
  and state guards, and `backend-log.ts` a rotating log under
  `<userData>/logs/backend.log` (1 MiB × 3 backups, override
  `CAFERIDE_BACKEND_LOG_FILE`). None of these modules import Electron, so the pure
  logic is unit-tested from `clients/renderer/tests/app/backend-*.test.ts`.
- **Packaged vs dev resolution:** packaged builds resolve
  `<process.resourcesPath>/backend/<process.platform>/caferide-backend` (`.exe` on
  Windows) and prepend an existing `<process.resourcesPath>/lib` (or
  `CAFERIDE_BACKEND_LIB_DIR`) to `LD_LIBRARY_PATH`/`DYLD_LIBRARY_PATH`/`PATH` for the
  Step 3 SimpleBLE runtime libraries. `CAFERIDE_BACKEND_BIN`, `CAFERIDE_BACKEND_ARGS`,
  `CAFERIDE_WORKOUTS_FILE` and `HOME` are passed explicitly to the child. Packaged
  managed backends pick a free `127.0.0.1` port (or pinned `CAFERIDE_BACKEND_PORT`
  with preflight conflict detection); dev defaults to attaching to an external
  `ws://localhost:9002` (`CAFERIDE_BACKEND_WS_URL`/`CAFERIDE_BACKEND_PORT` overrides)
  so `./scripts/dev.sh` keeps starting the backend itself without double-spawning;
  `CAFERIDE_BACKEND_SPAWN=1` opts into managing the repo `build/bin/caferide-backend`.
- **Readiness, status & errors:** main waits for the managed backend's WebSocket port,
  broadcasts `starting`/`ready`/`restarting`/`error` snapshots over
  `backend:get-state`, `backend:get-state-sync` and `backend:state-changed`, and emits
  only generic error codes to the renderer. `clients/desktop/electron/preload.ts`
  and `clients/desktop/electron/preload-hud.ts` expose `backend`
  (`CaferideBackendBridge`) on
  `window.caferide` / `window.caferideHud`; `app/backend-url.ts` resolves the runtime
  URL (plain browser fallback `ws://<location.hostname>:9002`) for both dashboard and
  HUD `TelemetryClient`s, and `app/backend-status.ts` + `styles/backend-status.css`
  show startup/restarting feedback and clear user-facing error banners (missing
  binary, non-executable, missing library, port conflict, crashed repeatedly) with no
  raw stderr/stack traces. `scripts/dev.sh` passes
  `CAFERIDE_BACKEND_WS_URL="ws://localhost:$BACKEND_PORT"` to Electron.
- **Restart & shutdown:** unexpected crashes restart with capped exponential backoff
  (500 ms → 1 s → 2 s, max 3 attempts, reset after 30 s ready); fatal missing
  binary/library failures do not retry. `app.requestSingleInstanceLock()` makes a
  second launch focus the first window without spawning another backend; `before-quit`
  stops the backend (`SIGTERM`, 3 s `SIGKILL` fallback) with synchronous exit/signal
  fallbacks and a guarded service-disposal path. See
  [`PACKAGING.md`](PACKAGING.md) for layout, env overrides and verification; Step 3
  now bundles the backend binary and notices as described in §3.8.

### 3.8 Packaged backend bundling, SimpleBLE reproducibility & notices (2026-12-27)

- **Build/stage pipeline:** `scripts/build_packaged_backend.mjs` configures
  `build/packaged-backend` with `CMAKE_BUILD_TYPE=Release`, builds only
  `caferide-backend`, runs `<binary> --help` to confirm the compiled BLE support
  line, and stages it to gitignored
  `clients/desktop/staging/backend/<process.platform>/caferide-backend[.exe]`.
  electron-builder `extraResources` copies `staging/backend` to
  `<resources>/backend`, optional shared SimpleBLE-family libraries from
  `staging/lib` to `<resources>/lib`, and
  `clients/desktop/resources/THIRD_PARTY_NOTICES.txt` to
  `<resources>/THIRD_PARTY_NOTICES.txt`. Root `package:prepare` / `package:*` and the
  workspace desktop scripts run the stage step (`npm run package:backend`).
- **SimpleBLE pin / bootstrap:** the plan pins SimpleBLE 1.4.0.
  `scripts/bootstrap_simpleble.sh` clones upstream tag `v1.4.0`, verifies commit
  `53625c90ff922256baf1a1081b9dcee263390298`, builds a static Release install and
  installs it into `.cache/simpleble/1.4.0` (use `SIMPLEBLE_PREFIX` when running the
  packaged backend build). The local machine has SimpleBLE 1.4.0 under `/usr/local`
  (CMake config + `simpleble.pc` report 1.4.0, correcting the earlier 1.4.1 note) as
  a static `libsimpleble.a` built for Linux + Dongl.
- **Runtime libraries & RPATH:** packaged backend builds set Linux `RUNPATH`
  `$ORIGIN/../../lib` (macOS `@loader_path/../../lib`) so future shared SimpleBLE
  libs in `<resources>/lib` resolve relative to the executable; Windows will use
  DLLs in `resources/lib` via the prepended `PATH` (documented, later step). Because
  SimpleBLE 1.4.0 is static here, no SimpleBLE `.so`/plugins exist to bundle, so the
  script stages none and the Linux package has no `resources/lib`. Its remaining
  dynamic links are system libs: `libdbus-1.so.3` (SimpleBLE/BlueZ),
  `libcrypto.so.3` (WebSocket handshake) and the C/C++ runtime.
- **Fallback & CI:** when SimpleBLE is absent at configure time, the stage script
  prints a clear warning and packages a mock-only backend (its `--help` reports
  `BLE support: mock-only`); `CAFERIDE_REQUIRE_SIMPLEBLE=1` makes that a hard
  failure and `CAFERIDE_DISABLE_SIMPLEBLE=1` reproduces the mock-only path locally.
  CI intentionally has no SimpleBLE, runs `package:dir`, and asserts the unpacked
  app contains the executable mock-only backend plus third-party notices.
- **Notices:** `clients/desktop/resources/THIRD_PARTY_NOTICES.txt` carries the
  SimpleBLE 1.4.0 BUSL-1.1 license text and its vendored `{fmt}`, `kvn` and Nanopb
  notices, plus the OpenSSL 3 Apache-2.0 notice for macOS-bundled `libcrypto`;
  Electron/Chromium notices remain generated by electron-builder.
  `server/src/cli.cpp` prints the compiled BLE support in `--help` for packaging
  verification. Details and verification live in [`PACKAGING.md`](PACKAGING.md).

### 3.9 Runtime app configuration & local-only feature flags (2026-12-27)

- **Single config seam:** `clients/desktop/electron/app-config.ts` (Electron-free;
  only Node `fs`/`path` for loading the JSON resource) resolves `features`
  (`accounts`, `friends`, `strava`), `supabaseUrl`, `supabaseAnonKey`,
  `googleEnabled`, `stravaClientId` and optional loopback redirect URLs. Packaged
  builds read `<process.resourcesPath>/app-config.json`, shipped from
  `clients/desktop/resources/app-config.json` via electron-builder `extraResources`
  with local-only defaults (all features false, Supabase/Strava null/false). Dev is
  env-driven as before; `CAFERIDE_APP_CONFIG_FILE` opts into a config file in dev/E2E.
- **Precedence & compatibility:** built-in local-only defaults → bundled config file
  (packaged/explicit override) → env overrides. Existing
  `CAFERIDE_SUPABASE_URL`, `CAFERIDE_SUPABASE_ANON_KEY`,
  `CAFERIDE_SUPABASE_GOOGLE_ENABLED`, `CAFERIDE_SUPABASE_REDIRECT_URL`,
  `CAFERIDE_STRAVA_CLIENT_ID` and `CAFERIDE_STRAVA_REDIRECT_URL` keep working in dev
  and can override packaged configs (`WITH_SUPABASE=1` unchanged). Env Supabase
  credentials implicitly enable accounts + friends; a Strava client id enables Strava.
  Explicit `CAFERIDE_FEATURE_ACCOUNTS|FRIENDS|STRAVA` flags apply last; friends and
  Strava depend on accounts and are forced off when accounts is disabled. Future
  hosted cloud enablement is a config/build change, not a service refactor.
- **Validation & secrets:** URL/anon-key/redirect/client-id rules reuse
  `auth-config.ts` and `strava-config.ts` (`classifyAnonKey`, `normalizeAuthUrl`,
  `parseRedirectOverride`, `normalizeStravaClientId`). `service_role` JWTs,
  `sb_secret_…` keys, secret-shaped config fields and unrelated secret env vars are
  rejected/ignored and never copied into the resolved config or effective env; startup
  diagnostics carry reason codes only (no URLs, keys or raw file contents).
  Missing/malformed config files fall back safely to local-only resolution.
- **Service gating & UI honesty:** main passes the resolved `effectiveEnv` to
  `registerAuthIpc`/`registerStravaIpc`; disabled features omit their credentials so
  auth, sync/profile/gear cloud sync, social and Strava services remain safely
  unavailable over IPC. `SocialService`/`social-runtime.ts` support a
  `featureEnabled`/`friendsEnabled` gate (`features.friends`), returning a typed
  `disabled` result and driving honest “turned off in this build” copy in the
  Friends/Leaderboard/Privacy views; Account/Friends/Strava keep their existing
  local-only unavailable panels when their features are off. Local SQLite, preferences
  and `~/.caferide` paths are unchanged. Tests live in
  `clients/renderer/tests/app/app-config.test.ts` plus disabled-state cases in
  `social-service.test.ts`/`friends-view.test.ts`; details are in
  [`PACKAGING.md`](PACKAGING.md) and `docs/SUPABASE_SELF_HOSTING.md`.

### 3.10 Packaged smoke test & Linux beta acceptance (2026-12-27)

- **Smoke test script:** `scripts/package_smoke.mjs` (root `npm run package:smoke`,
  `--skip-build`, `--app <executable>`) launches the packaged Linux app with fully
  isolated temp data: temp `HOME`, `XDG_*`, `TMPDIR`, `--user-data-dir`,
  `CAFERIDE_DB_FILE`, `CAFERIDE_WORKOUTS_FILE`, `CAFERIDE_BACKEND_LOG_FILE` and
  `CAFERIDE_BACKEND_ARGS=--mock`, stripping inherited `CAFERIDE_*`/Supabase overrides so
  the bundled local-only config runs. On headless Linux it starts a private `Xvfb`
  automatically when no `DISPLAY`/`WAYLAND_DISPLAY` exists. It passes
  `--no-sandbox --disable-gpu --disable-dev-shm-usage` for ad-hoc/headless runs and
  never touches the real `~/.caferide` or user Electron profile.
- **CDP checks (29):** attaches to the dashboard and HUD targets with renderer console
  error collection, reloads once to capture startup console output (guarded by a
  document marker), and evaluates the preload bridges/DOM. It verifies packaged
  `resources/renderer/dist/{index,hud}.html` `file:` loads, the bundled backend on a
  dynamic loopback port with `--mock` reaching `Ready · 5 sensors`, backend log and
  isolated process identity, absence of backend error banner, dashboard/HUD
  reduced-motion CSS, local SQLite history record/list/stats + History UI + persistence
  across a relaunch, pop-out HUD snapshot replay + live IPC
  preferences/incline/ride-state updates + backend bridge + clean hide, clean
  window-close quit with zero orphan isolated processes, and two clean managed backend
  lifecycles. The HUD's rAF-driven canvas loop may be throttled after a CDP reload in
  the non-focused test window, so live IPC updates are asserted via callback-driven DOM
  fields (size, progress line, elapsed, gradient map title) while the initial snapshot
  check also covers incline display.
- **Cleanup & CI:** `finally` plus SIGINT/SIGTERM handling closes CDP sockets, kills
  leftover isolated processes/process groups, stops private Xvfb and removes the temp
  tree even on failure. The Ubuntu CI job (`Build & test (Ubuntu)`, required check names
  unchanged) installs `xvfb` + Electron runtime libraries and runs
  `npm run package:smoke -- --skip-build` after the unpacked packaging smoke against
  CI's mock-only backend package.
- **Linux beta acceptance scope:** unpacked, extracted `.deb` and extracted AppImage
  layouts/runtime smoke passed 29/29 checks locally with the packaged SimpleBLE-enabled
  backend answering mock data and local-only config. Direct AppImage launch (missing
  `libfuse.so.2` on this host), launching without `--no-sandbox` (unpacked/extracted
  `chrome-sandbox` not setuid root), clean-machine installs without system libraries,
  real BLE hardware, Windows runtime, signing/notarization and auto-update remain
  unverified. Exact commands/results live in [`PACKAGING.md`](PACKAGING.md).

### 3.11 macOS bundle/dmg configuration, Bluetooth permissions & staging seam (2026-12-27)

- **Bundle/dmg config:** `clients/desktop/package.json` builds a `dmg` target
  (`target: ["dmg"]`, category `public.app-category.healthcare-fitness`) with a
  committed multi-size `clients/desktop/resources/icon.icns` generated from the
  512×512 `icon.png`. The local-only beta is ad-hoc signed (`mac.identity: "-"`,
  `hardenedRuntime: false`, `notarize: false`); Developer ID signing/notarization are
  deferred. Root/desktop `package:mac`, `package:mac:arm64` and `package:mac:x64`
  scripts pass `--arm64`/`--x64` to electron-builder and build the backend for the
  current host architecture (matching-arch Mac required).
- **Bluetooth permissions:** electron-builder `mac.extendInfo` adds
  `NSBluetoothAlwaysUsageDescription` and `NSBluetoothPeripheralUsageDescription` to
  the Electron app `Info.plist`; the backend keeps its own embedded
  `server/Info.plist` (`CFBundleIdentifier com.caferide.backend`, same two keys),
  now linked via `-sectcreate __TEXT __info_plist` on every Apple build including
  mock-only packages (`server/CMakeLists.txt`). No sandbox/Bluetooth entitlement is
  used for the unsandboxed beta.
- **Relocatable backend/lib seam:** `scripts/build_packaged_backend.mjs` stages
  `staging/backend/darwin/caferide-backend` and uses `scripts/packaged_backend_deps.mjs`
  (`otool -L`/`-l`/`-D` parsing + `@loader_path`/`@executable_path`/`@rpath`
  resolution, unit-tested in `clients/renderer/tests/app/packaged-backend-deps.test.ts`)
  to copy all non-Apple dynamic dependencies (SimpleBLE-family dylibs, Homebrew
  OpenSSL `libcrypto`) into `staging/lib` and rewrite them to
  `@loader_path/../../lib/<lib>` (backend) / `@loader_path/<lib>` (sibling dylibs),
  IDs `@rpath/<lib>`, ensuring the `@loader_path/../../lib` LC_RPATH and verifying no
  absolute non-system dependency remains. Electron's backend manager resolves
  `<resources>/backend/darwin/caferide-backend`, prepends `<resources>/lib` to
  `DYLD_LIBRARY_PATH` when present and maps dyld load failures to `library_missing`.
  `scripts/bootstrap_simpleble.sh` documents macOS Xcode Command Line Tools/framework
  prerequisites (no D-Bus/pkg-config needed) alongside the pinned SimpleBLE 1.4.0
  build; `THIRD_PARTY_NOTICES.txt` gains the OpenSSL 3 Apache-2.0 notice for bundled
  macOS `libcrypto`.
- **CI & docs:** the required `TypeScript & desktop (macOS)` job (name unchanged)
  runs `npm run package:dir` with `CAFERIDE_DISABLE_SIMPLEBLE=1`, Homebrew OpenSSL and
  ad-hoc signing allowed on PRs (`CSC_FOR_PULL_REQUEST=true`, no secrets), asserting
  the `.app` executable, `app.asar` entries, renderer/assets, local-only app-config,
  notices, `icon.icns`, app and backend Bluetooth plist keys, mock-only `--help`,
  relative `/opt/homebrew`/`/usr/local`-free `otool -L`, LC_RPATH and asar contents.
  Linux tests cover the macOS config/plist/icon and dependency parsing/resolution
  (`macos-packaging-config.test.ts`, `packaged-backend-deps.test.ts`). Actual macOS
  `.app`/`.dmg` launch, Gatekeeper flow, clean-Mac runtime, real BLE/TCC prompts and
  DMG creation remain unverified on this Linux host; details in
  [`PACKAGING.md`](PACKAGING.md) and the plan document.

### 3.12 Windows NSIS configuration & Windows backend/DLL staging seam (2026-12-27)

- **NSIS config:** `clients/desktop/package.json` configures the `nsis` target for the
  local-only beta: `CafeRide-Setup-${version}.exe`, executable `CafeRide.exe`, app
  metadata/copyright, `requestedExecutionLevel: "asInvoker"`, and a real multi-size
  `resources/icon.ico` (16–128 DIB frames + 256 PNG frame) generated from the 512×512
  `icon.png`. The installer is assisted per-user by default (`oneClick: false`,
  `perMachine: false`, `selectPerMachineByDefault: false`, `allowElevation: true`,
  `allowToChangeInstallationDirectory: true`), creates desktop/Start Menu shortcuts,
  registers an uninstaller and keeps app data on uninstall. Signing is explicitly
  deferred (`signExecutable: false`, `forceCodeSigning: false`) while
  `signAndEditExecutable: true` keeps icon/version metadata; SmartScreen friction is
  documented. Linux (`AppImage`/`deb`) and macOS (`dmg`) config stays intact.
- **Host guard:** `scripts/check_packaging_host.mjs` wraps root/desktop `package:win`
  so non-Windows hosts fail clearly instead of cross-packaging a foreign backend.
- **Windows staging seam:** `scripts/build_packaged_backend.mjs` names/stages
  `staging/backend/win32/caferide-backend.exe` and (on Windows) parses PE import and
  delay-import tables directly (`parsePeImportDllNames`), skips system/API-set DLLs,
  resolves non-system DLLs from the binary dir, `SIMPLEBLE_PREFIX`/`OPENSSL_ROOT_DIR`
  `bin`/`lib`, `VCToolsRedistDir`, `PATH` and `CAFERIDE_PACKAGED_DLL_DIRS`, copies
  them flat into `staging/lib` → `resources/lib` and verifies the staged imports;
  MSVC runtime imports that cannot be found produce an explicit warning. Electron's
  backend manager already prepends `<resources>/lib` to `PATH` and maps DLL load
  failures to `library_missing`. Pure PE parsing/classification/resolution/search-dir
  helpers live in `scripts/packaged_backend_deps.mjs` and are tested in
  `packaged-backend-deps.test.ts`; Windows config/host-guard/icon checks live in
  `windows-packaging-config.test.ts` (run by existing Ubuntu/macOS CI jobs, names
  unchanged).
- **Known blocker & unverified items:** the C++ backend is still POSIX-only
  (`server/src/ws_server.cpp` sockets/`unistd.h`/`poll`, `prefs.cpp` `sys/stat`), so
  the build script fails early on `win32` with a clear “POSIX sockets” message and no
  Windows `.exe`/installer has been built. Because the server currently binds
  `0.0.0.0`, Windows Firewall may prompt on first launch; denying is harmless for
  loopback `127.0.0.1` connections, and the follow-up port should bind loopback only.
  Actual Windows build/NSIS install/upgrade/uninstall, DLL discovery on a clean
  Windows machine, firewall prompt, real BLE/WinRT hardware, a Windows CI packaging
  job and code signing/SmartScreen remain unverified/deferred; details in
  [`PACKAGING.md`](PACKAGING.md) and the plan.

---

## 4. Binary wire protocol (v2)

All integers are **little-endian** (matches BLE FTMS byte order). Every WebSocket
binary message is exactly one frame:

```
┌──────────┬──────────┬───────────────┐
│ type:u8 │ len:u16  │ payload...   │
└──────────┴──────────┴───────────────┘
```

`len` is the payload length in bytes. The protocol is additive: adding a message
type or a trailing field never breaks an older client. (v2 extended the workout
step record with a target mode and SIM grade fields; see `docs/protocol.md`.)

Wire constants — message types (`MSG_*`), error codes (`ERR_*`), trainer modes
and control states, device kinds, metric codes, and workout statuses/pause
reasons — live in the single machine-readable spec `protocol/spec.json`. A
zero-dependency Node generator (`scripts/gen_protocol.mjs`) produces
`server/include/protocol_generated.hpp` and
`packages/core/src/protocol.generated.ts`; run `npm run protocol:gen` after
editing the spec (and `npm run protocol:check`, also run by `scripts/dev.sh`, to
verify freshness). The C++ frame builders/reader live in
`server/include/protocol.hpp` and `server/include/protocol_reader.hpp`; the
TypeScript decoder/encoders live in `packages/core/src/protocol.ts`.

**Canonical payload and semantics reference:** [`docs/protocol.md`](protocol.md).
That document covers every message's payload layout, metric/error tables, and
the workout runner / ERG behavior. Do not duplicate the wire layout here.

> **Why binary, not JSON:** a `SENSOR_DATA` frame for 5 sensors is ~5 × 11 + 3 = 58
> bytes. The same data in JSON is several hundred bytes and needs a parser. Binary keeps
> per-frame cost near zero on both ends.

---

## 5. BLE layer (real hardware)

### Why SimpleBLE instead of hand-rolled platform transports

The original plan called for CoreBluetooth on macOS, then BlueZ and WinRT. That means
three BLE implementations, three threading models and three sets of pairing quirks for
what should be one feature. **SimpleBLE** (`simpleble::simpleble`, C++ wrapper over the
native OS backends) gives us one implementation for macOS, Linux and Windows, which is
exactly the OS-agnostic goal.

Trade-offs accepted:

- **New external dependency.** Detected with `find_package(simpleble CONFIG QUIET)`; the
  backend still builds everywhere via a `--mock` fallback when it is missing.
- **License:** SimpleBLE is **BUSL-1.1** (source-available, not OSI open source) with a
  Non-Commercial Additional Use Grant. Packaged builds ship the SimpleBLE license and
  vendored third-party notices in `THIRD_PARTY_NOTICES.txt`; commercial distribution
  needs a SimpleBLE commercial license or compliance with the then-effective terms.
- **Less control over vendor quirks.** If a trainer needs a proprietary control path, that
  parser can still live in-tree on top of SimpleBLE's generic read/write/notify API.

SimpleBLE 1.4.0 is installed under `/usr/local` on the local build machine as a
**static** `libsimpleble.a` (CMake config and `simpleble.pc` both report 1.4.0); its
CMake target links `Threads` and D-Bus on Linux and the Apple frameworks
(`CoreBluetooth`, `IOBluetooth`, `IOKit`) on macOS, so **no Objective-C++ files are
needed** in CafeRide. `scripts/bootstrap_simpleble.sh` reproduces that install pinned
to upstream tag `v1.4.0`.

### Interfaces

Sensing stays on the existing `SensorSource`; control and discovery are separate, so the
poller and the wire format for data do not grow:

```cpp
// sensing (existing) — 5 fixed channels, unchanged
class SensorSource { /* latest(sensor_id) -> optional sample */ };

// ERG / resistance control (BLE and mock)
class TrainerControl {
  public:
    virtual ~TrainerControl() = default;
    virtual bool control_available() const = 0;     // writable control point?
    virtual bool has_control() const = 0;           // Request Control granted?
    virtual bool erg_active() const = 0;
    virtual int  target_power() const = 0;
    virtual bool set_target_power(int watts) = 0;   // enters ERG
    virtual void release_control() = 0;             // target 0 / idle
};

// discovery + switching
class DeviceSwitcher {
  public:
    virtual ~DeviceSwitcher() = default;
    virtual std::vector<DeviceInfo> devices() const = 0;
    virtual void request_scan() = 0;
    virtual bool select(const std::string& id, DeviceKind kind) = 0;
};
```

`create_backend()` resolves a source and returns a `Backend` that owns it and caches its
`TrainerControl*` / `DeviceSwitcher*` capabilities (null when unsupported). `Session` owns
the `Backend` and drives it; neither `main` nor `Application` ever sees a concrete source.
The sensor list stays **static** (Power, Heart Rate, Cadence, Speed, Distance — ids 1–5);
customization comes later.

### Source construction

`create_backend()` is a single free function that resolves an explicit `--backend`
(falling back to mock with `fell_back = true`) or auto-selects `ble` then `mock`, and
performs the `dynamic_cast`s to the capability interfaces once. With only two backends
this is an honest `if`/`switch`, not a plugin registry; adding a replay-file or ANT+
backend is one extra branch here plus a new source class.

### Application / session split

- **`Application`** owns the `WebSocketServer` and the `Session`, wires the server's
  connect/message/tick callbacks to the session, and runs the event loop.
- **`Session`** owns the `Backend`, holds the broadcast state (trainer state, device list,
  heartbeat), and implements `on_tick` / `on_connect` / `on_message`.
- **`main`** is ~10 lines: parse `CliOptions`, construct `Application`, run.

### Long-runtime behaviour

- The web client history uses fixed `Float64Array` ring buffers with cached DOM refs:
  O(1) writes, constant memory, and no `querySelector` per frame.
- BLE distance integrates `steady_clock` deltas in `double`; the trainer's own odometer is
  ignored (see 2a findings). The wire timestamp is only for display.
- ERG targets use one last-write-wins slot rather than a growing command queue, so a long
  slider drag cannot accumulate work.

### Threading model

SimpleBLE calls (scan, connect, notify callbacks) run outside the 10 Hz WebSocket loop and
can block for seconds. They must never run on the poll loop:

- One dedicated **BLE thread** owns the adapter and all peripherals.
- The WebSocket loop only **enqueues commands** (`scan`, `connect`, `select`,
  `set_target_power`, `release`) onto a small mutex/condvar command queue.
- SimpleBLE notification callbacks update a **mutex-guarded latest-value cache**.
  `latest()` just reads that cache, so the existing poller does not change.
- `DEVICE_LIST`, `TRAINER_STATE` and `ERROR` frames are produced from state snapshots the
  poll loop can read safely.

### Target profiles (priority order)

| Service | UUID | Characteristics used |
|---------|------|----------------------|
| Fitness Machine (FTMS) | `0x1826` | Indoor Bike Data `0x2AD2` (power, cadence, speed, distance, energy), Control Point `0x2AD9`, Supported Power Range `0x2AD6` |
| Cycling Power (CPS) | `0x1818` | Cycling Power Measurement `0x2A63` (power, optional cadence) |
| Cycling Speed & Cadence (CSC) | `0x1816` | CSC Measurement `0x2A5B` (speed + cadence) |
| Heart Rate | `0x180D` | Heart Rate Measurement `0x2A37` |

All multi-byte fields are **little-endian**; FTMS/CPS/CSC/HR all use flags fields, so the
parsers must read the flags first and only then the optional fields that follow. A 32,000 W
reading almost always means the byte order or the flag offset was interpreted wrong.

**Saris smart trainers** (H3/H3 Plus, M2, Magnus) advertise **Bluetooth FTMS** alongside
ANT+ FE-C, and the H3 is confirmed to expose standard FTMS trainer control — so ERG is
expected to work through the `0x2AD9` path with no proprietary fallback. Phase 2a is still
the step that confirms the exact services/characteristics on the actual unit.

**Confirmed on a Saris Hammer 13530 (Phase 2a, 2026-12-08):**

- Advertised services: FTMS `0x1826`, Cycling Power `0x1818`, Device Information `0x180a`,
  plus a vendor service `c0f4013a-a837-4165-bab9-654ef70747c6`.
- FTMS characteristics: `0x2ACC` feature, `0x2AD6` power range, `0x2AD8` cadence range,
  `0x2AD2` Indoor Bike Data (notify), `0x2AD9` Control Point (write + indicate), plus a
  vendor `0d18a170-…` write/indicate characteristic.
- `Request Control` (`0x00`) and `Set Target Power` (`0x05`, 150 W) both returned
  `result=0x01 (success)`, so **ERG works over standard FTMS**; no vendor path needed.
- `0x2AD6` reports `0..100 W`, but the trainer accepts 150 W. Do **not** hard-clamp to the
  reported range; treat a max below ~300 W as a firmware quirk and clamp to a sane
  `0..2000 W` instead.
- `0x2ACC` target-setting features report power and resistance supported, **no heart
  rate**, so HR needs a separate strap.
- FTMS `Reset` (`0x01`) is rejected by the Hammer with an ATT error; rely on disconnect
  (or set target `0`) to release control rather than requiring Reset.
- Indoor Bike Data frames are 13 bytes at rest with flags `0x0074` (speed, cadence, total
  distance, resistance, power). Cadence stayed `0` in the first capture while power read
  28 W at low speed — validate while pedalling, and fall back to CPS `0x2A63` crank data
  if the trainer never reports cadence.
- The reported total-distance field behaves like a persistent odometer (≈359 km and
  rising) whose increments do not match instantaneous speed. Prefer integrating speed for
  session distance; keep the trainer value only as diagnostic data.

### ERG control sequence

1. Connect to the trainer, discover `0x1826`.
2. Read **Supported Power Range** (`0x2AD6`). Sanity-check it before clamping: the Hammer
   reports `0..100 W` yet accepts 150 W, so only clamp when the maximum is plausible.
3. Subscribe to **Control Point** (`0x2AD9`) with SimpleBLE's `indicate()` (the control
   point uses indications, not notifications).
4. `Request Control` (opcode `0x00`) → expect indication `{0x80, 0x00, 0x01}`
   (success). Write with the method the characteristic advertises (`Write Request`
   when `can_write_request()`, otherwise `Write Without Response`).
5. `Set Target Power` (opcode `0x05` + `i16` watts LE) → expect `{0x80, 0x05, 0x01}`.
6. On ERG off: set target power `0` and clear `TRAINER_STATE` to mode `0`. Do **not** rely
   on FTMS `Reset` (`0x01`) — the Hammer rejects it with an ATT error. On device switch or
   disconnect, release control implicitly and re-acquire it if ERG was active.

Failures: `0x02` (opcode unsupported) or a non-success response → emit `ERROR`
(code 5) and set `control = 0` in `TRAINER_STATE`. If the trainer exposes no FTMS control
point, log the services it does expose so a vendor path can be added later.

**Mock ERG:** `set_target_power` pulls simulated power toward the target with a short lag,
so the whole control path (frame → queue → trainer state → UI) is testable with `--mock`
and no hardware.

### Device selection & switching

- On startup, scan ~4–5 s; classify by advertised service: FTMS `0x1826` / CPS `0x1818` /
  CSC `0x1816` → **trainer**; `0x180D` → **heart rate**.
- Auto-connect the first device of each kind (matches the "just works" default), unless
  `--device <name-or-id>` narrows the choice.
- Trainer, HR and cadence are **independent connection slots** with their own link health
  debounce, reconnect retry and cache. Scanning is non-blocking and never disconnects or
  reconnects an active slot; it only refreshes discovery and resolves *disconnected* slots.
- `SCAN` → refresh and publish `DEVICE_LIST` without disturbing any connected sensor.
- `SELECT_DEVICE` → disconnect/reconnect **only that kind's slot** (clear only its cache);
  other connected sensors, including the trainer's ERG session, stay untouched.
- Standalone CSC/CPS devices are classified as the dedicated **cadence** slot rather than
  replacing the trainer slot. A connected dedicated cadence sensor exclusively owns the
  cadence metric and remains active if the trainer link drops. With no dedicated sensor
  connected, the trainer's built-in cadence is used automatically as the fallback across
  FTMS Indoor Bike Data (`0x2AD2`), CPS crank cadence (`0x2A63`) and trainer CSC (`0x2A5B`)
  with deterministic precedence; sources are never blended, and reconnects reset crank
  baselines before a fresh fallback source takes over.
- Heart rate prefers the dedicated strap; if the trainer's FTMS Indoor Bike Data also
  reports HR and no strap is connected, use the trainer value.

### Fallbacks & failure modes

- **No SimpleBLE at build time** → backend builds mock-only; `--mock` is implicit.
- **No adapter / permission denied** → `ERROR` code 3, stay in mock mode if
  `--mock`/`--fallback` is enabled.
- **Trainer already connected to Zwift/phone** → macOS cannot connect; surface code 4.
- **Disconnect mid-ride** → emit `ERROR` code 1, keep the last values briefly, then
  reconnect with backoff; reconnect also re-subscribes and re-acquires control.
- **Notifications unavailable until subscription** → subscribe during connect, before
  declaring the source ready.

### Testing

- **2a probe (`spike/`):** standalone SimpleBLE program that scans, connects, dumps the
  GATT database, requests control, sets a target and watches notifications. Run
  `cmake -S spike -B cmake-build-spike && cmake --build cmake-build-spike -j`, then
  `./cmake-build-spike/ble_spike --list`. `--selftest` runs the FTMS parser against
  synthetic frames with no BLE.
- **Parsers offline:** unit-test FTMS/CPS/CSC/HR parsers against captured notification
  byte arrays, no hardware or adapter needed.
- **Emulated peripheral:** LightBlue / nRF Connect on a phone can advertise FTMS/CSC/HR
  frames to exercise connect/subscribe/parse paths.
- **Live:** Saris trainer (unpaired from other apps) for FTMS + ERG, plus an HR strap.
- **Mock:** `--mock` covers the full protocol/UI and mock ERG in CI.

---

## 6. Build system

- **CMake ≥ 3.20** (`cmake --init` friendly), C++23.
- BLE support is additive:

  ```cmake
  find_package(simpleble CONFIG QUIET)
  if(simpleble_FOUND)
    target_link_libraries(caferide-backend PRIVATE simpleble::simpleble)
    target_compile_definitions(caferide-backend PRIVATE HAVE_SIMPLEBLE=1)
  endif()
  ```

  `HAVE_SIMPLEBLE` selects the real source in the factory; otherwise the backend falls
  back to the mock. SimpleBLE's imported target carries the platform frameworks, so the
  main build stays plain C++ with no Objective-C++ sources. Packaging builds use
  `scripts/build_packaged_backend.mjs` (Release tree, optional SimpleBLE, relative
  `RUNPATH`, staged under `clients/desktop/staging`); `--help` prints the compiled BLE
  support so packages can be verified as SimpleBLE-enabled or mock-only.
- **macOS Info.plist (verified in the 2a spike):** a bare CLI has no bundle plist, and
  CoreBluetooth then reports *Bluetooth is not enabled* even when it is on. Embed a usage
  description into the binary:

  ```cmake
  if(APPLE)
    target_link_options(caferide-backend PRIVATE
      "-sectcreate" "__TEXT" "__info_plist" "${CMAKE_SOURCE_DIR}/spike/Info.plist")
  endif()
  ```

  With that section present the spike could scan normally; without it scanning returned
  nothing. The real backend target needs the same treatment in Phase 2b.
- **Running the backend:** without flags it uses real BLE and auto-selects the first
  trainer/HR; `--mock` forces simulated data. `--device <text>` and `--hr <text>` select
  by identifier/address substring. `BACKEND_ARGS="--mock" ./scripts/dev.sh` does the same
  for the combined dev runner.
- The WebSocket server is a small RFC 6455 implementation written in-tree. The only
  other external dependency is **OpenSSL**, used solely to compute the handshake SHA-1
  (a hand-rolled SHA-1 produced wrong digests, so we stopped rolling our own).

### Event-loop pitfalls (learned the hard way)

These caused the classic "client connects, then everything freezes" symptom:

1. **Non-blocking listener.** `accept()` must never block. The listener socket is
   set `O_NONBLOCK` and the "accept all pending connections" loop stops on
   `EAGAIN`. A blocking listener makes the loop hang inside `accept()` right after
   the first client connects — the tick callback never runs again.
2. **Accepted sockets are forced blocking.** Non-blocking mode is not reliably
   inherited by accepted sockets across platforms, and the handshake read below
   assumes blocking behaviour.
3. **`more` means fragmentation only.** `read_frame`'s `more` out-param means "this
   WebSocket message has more fragments", *not* "there might be more bytes".
   Setting it after a control frame makes the drain loop block in `read()`.
4. **Handle control frames.** `OP_PING` → reply `OP_PONG`; `OP_CLOSE` → treat as a
   disconnect so the client is reaped instead of lingering.
5. **Line-buffer stdout.** `setvbuf(stdout, ..., _IOLBF, 0)` in `main` so logs
   appear immediately when redirected to a file or pipe; otherwise output sits in
   the block buffer and looks like a silent crash.

---

## 7. Milestones

- **Phase 0 — Scaffold** ✅: repo layout, CMake, mock sensor → WS → graph.
- **Phase 1 — Protocol & transport** ✅: binary encoder/decoder + WS server broadcasting
  mock data (`SENSOR_DATA` / `SENSOR_LIST` / `HEARTBEAT` / `ERROR`); frontend renders
  live graphs.
- **Phase 2 — Real BLE + ERG (SimpleBLE)**:
  - **2a — Spike:** throwaway SimpleBLE program that scans, connects to the Saris,
    dumps services/characteristics, requests FTMS control, sets 150 W, watches power.
    De-risks permissions and the trainer's real control-point behaviour first.
    Probe implemented in `spike/`; live Saris Hammer run confirmed FTMS control
    (`Request Control` + `Set Target Power` both succeed) and mapped its GATT database.
  - **2b — Source skeleton ✅:** BLE thread + command queue, connect trainer + HR, fill the
    5 channels, `--mock` factory wiring, reconnect. The real Hammer streams frames through
    the WS server; the HR path is implemented but untested without a strap.
  - **2c — Parsers:** FTMS / CPS / CSC / HR + offline unit tests from captured bytes.
  - **2d — ERG ✅:** Control Point handshake, `SET_TARGET_POWER` / `TRAINER_STATE` frames,
    mock ERG, UI watts slider + Start/Stop. Backend loopback verified in `--mock`; the real
    `Request Control` / `Set Target Power` path is the same sequence the spike confirmed,
    but has not yet been replayed through the backend because the trainer was asleep.
  - **2e — Switching ✅:** `DEVICE_LIST` / `SCAN` / `SELECT_DEVICE`, trainer/HR switching (verified in `--mock`; the real path awaits a wakeful trainer).
  - **2f — Polish:** error frames, backoff reconnect, docs, smoke tests.

  **Robustness pass ✅:** `Backend` owner + capability resolution, last-write-wins ERG
  target, `steady_clock` distance integration, three-state `control` byte, web-client ring
  buffers + cached DOM refs, edge-triggered disconnect notices.

  **Rearchitecture ✅ (2026-12-11):** monorepo layout (`server/`, `clients/web/`, `tools/`,
  `docs/`), OO backend split into `Application` / `Session` / `Backend` / `CliOptions`, and
  BLE parsing + FTMS control-point state extracted into unit-testable `ble_parsers` /
  `ble_control`. Added a CTest target (protocol + parser round-trips) and a canonical
  `docs/protocol.md`.

  **UI shell + sensor categories ✅ (2026-12-12):** web client restructured into
  Home → {Free Ride, Workouts (placeholder), Settings} screens; sensors grouped into
  Trainer/Power Meter, Heart Rate, and Cadence. Cadence is now an independently
  connectable sensor (third `DeviceKind`, CSC 0x2A5B parsing), and the last selection is
  persisted (`~/.caferide/prefs`) and auto-reconnected on launch.

  **Structured ERG workouts ✅ (2026-12-15):** server-owned workout library
  (`~/.caferide/workouts`, seeded starter presets) + pure `WorkoutRunner` state machine
  (flat and ramp steps, advisory cadence cues, user pause + auto-pause on trainer loss,
  natural finish releases ERG). New protocol frames (`SAVE/DELETE/START/STOP_WORKOUT`,
  `SET_WORKOUT_PAUSED`, `WORKOUT_LIST`, `WORKOUT_STATE`); Workouts screen with library,
  power-profile strips and inline editor; Ride screen workout panel (countdown, targets,
  live cadence comparison, pause/stop, complete card with Repeat / Back to Home); HUD
  workout line.

  **Workout classification & sample library ✅ (2026-12-25):** every workout persists
  `category`, `difficulty` and an optional `description` alongside its steps
  (`W|id|name|category|difficulty|description` store lines; legacy `W|id|name` rows and
  old wire payloads load as General / Moderate / empty description). `SAVE_WORKOUT`
  carries an optional trailing classification block and `WORKOUT_LIST` an additive
  trailing metadata block so older frames stay readable. The seeded library holds 38
  presets (27 ERG, 8 SIM-gradient, 3 mixed ERG+SIM, 5–120 min) across all training
  categories; the store header is `V|4` with per-preset `introduced_version` so v1/v2/v3
  libraries gain only newer presets while keeping custom workouts, edits and deletions.
  Displayed difficulty is an FTP-aware effective tier computed in
  `packages/core/src/workout-effort.ts` from step targets relative to the rider's FTP
  preference, and the Workouts screen groups/filters them by category, effective
  difficulty and duration through pure `screens/workouts/workout-filters.ts` helpers
  (live re-rated on FTP changes); the creator edits category/description on the shared
  draft and shows an auto-derived difficulty readout synced to stored metadata on Save.
- **Phase 3 — Cross-platform hardening:** use the same SimpleBLE source on Linux/Windows,
  verify BlueZ/WinRT behaviour, package binaries. (No separate transport code needed.)
- **Phase 4 — Product features:** ride recording, multiple trainers, calibration,
  overlays, export (FIT/CSV).

---

## 8. Open decisions

- Single client vs. many concurrent WebSocket clients (scaffold supports N).
- Whether to add a broker (MQTT) later for multi-app fan-out — deferred.
- Persist the last selected trainer/HR across restarts (currently in-memory only).
- Whether to keep the mock as a first-class `--mock` mode in release builds, or gate it
  behind a debug flag.
- Custom channel list / reordering (explicitly out of scope until Phase 4).