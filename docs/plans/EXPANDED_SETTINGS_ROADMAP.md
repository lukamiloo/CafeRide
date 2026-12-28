# Expanded settings roadmap — implementation plan

**Status:** **Implemented (Steps 1–5)** — 2026-12-28 on branch
`feature/expanded-settings`; later/audio/accessibility candidates remain planned.
**Scope:** Additional rider-facing settings common in cycling/trainer games and
desktop overlays, prioritized for value versus effort. Builds on the Settings →
Graphics/Ride/Sensors and Bike Locker profile settings now shipped.

## Implementation status (2026-12-28)

Landed on `feature/expanded-settings`:

1. **Manual Reduce motion override** — Graphics **Motion** (`System default` /
   `Reduce motion`), live CSS/canvas/HUD freeze with system preference default.
2. **Trainer difficulty / grade scale** — Ride **Trainer difficulty** 50–150%
   (default 100%), scales only FTMS SIM grade sent to the trainer, clamped ±20%.
3. **Pop-out HUD overlay controls** — HUD opacity 60–100%, auto-open on ride start
   with manual-hide suppression, and click-through overlay mode with regain-control
   from Settings; no separate lock-position toggle (click-through disables HUD
   interaction/dragging).
4. **Prevent display sleep during rides** — Display toggle (default on) using
   Electron main `powerSaveBlocker` for active Free Ride/workouts, released on
   finish/idle/leave/toggle-off/reload/quit.
5. **Strava prompt behaviour** — Account → Strava **After each saved ride**:
   Ask / Always upload / Always skip (device-local preference), idempotent and
   connection-gated.

Also folded into the branch: hide HUD Cade cam during No-nonsense/classic workouts
and swap the HUD card order (Next set before Gradient map).

Remaining candidates below (audio engine settings, UI scale, colourblind effort
palette, FPS/effects cap, keyboard shortcuts, custom UI accent, startup/update,
data/account controls, advanced trainer/sensor preferences) are still future work.
Verification on the consolidated branch: renderer `npx tsc --noEmit`, full
`npm test` (127 files / 1,347 tests), `npm run build`; desktop `npm run build`;
`npm run protocol:check`; `npm run release:version:check`; `npm run package:dir`
and `npm run package:smoke -- --skip-build` (29/29). Real BLE hardware, real
Strava network/Edge Functions, macOS/Windows and packaged-app rebuild runtime for
every setting remain unverified as noted in individual decision-log rows.

## Current settings baseline

- **Settings → Graphics:** Coffee / Daylight / High Contrast themes, interface
  density (Comfortable / Compact), CRT scanlines toggle.
- **Settings → Ride:** pop-out HUD size (Compact / Standard / Large), Gradient map,
  Cade live cam, Next set, Live metrics toggles.
- **Settings → Sensors:** trainer/power, heart-rate, cadence groups with Scan/Select
  and trainer-cadence fallback status.
- **Bike Locker → Rider:** name, units, weight, FTP, default visibility,
  leaderboard opt-out, handle/sync; **Appearance:** rider/bike colours;
  **Account:** auth, cloud sync, Strava connection; **Friends → Privacy:** default
  visibility/leaderboard participation/blocked riders.
- **Appearance constraints:** system `prefers-reduced-motion` is honored; there is
  currently no audio engine, no user-controlled HUD opacity/click-through setting,
  and no trainer-difficulty scale.

## Prioritized settings to add

### 1. Manual Reduce motion override (high priority)

- **What:** Graphics setting **Motion: System / Reduce motion** so riders can force
  frozen/static animations even when the OS reduced-motion flag is off.
- **Why:** Accessibility/motion sensitivity; similar to reduced-motion toggles in
  games and desktop apps.
- **Notes:** Persist in `UserPreferences`; apply a root data attribute/CSS override
  and a shared helper so dashboard CSS, Pixel Trail/Home/HUD canvas loops, and
  Settings animations honor it. Preserve the existing system-preference behavior as
  the default. Avoid fighting explicit one-off user actions (e.g. still allow buttons
  to work; freeze rest poses).

### 2. Trainer difficulty / grade scale (high priority)

- **What:** Settings → Ride **Trainer difficulty** (e.g. 50% / 100% / 150%, or a
  bounded slider 50–150% with default 100%).
- **Why:** Similar to Zwift Trainer Difficulty; lets riders soften or amplify climbs
  on a smart trainer without changing the route's displayed/real grade or game
  distance/elevation.
- **Notes:** Scale only the grade sent to FTMS simulation mode (`Set Indoor Bike
  Simulation Parameters`) while route progression, HUD incline, and ride stats stay
  true to the trail; clamp after scaling to the existing ±20% protocol/trainer limit.
  Must keep ERG/workout priority and retry/confirmation state consistent (the
  backend echoes the scaled SIM grade; `TrainerClient` expected-grade tracking must
  compare against what was sent), update the ERG pod SIM label/description as needed,
  and add tests for scaling/clamping/throttling and Free Ride/workout transitions.

### 3. Pop-out HUD overlay controls (high priority)

- **What:**
  - **HUD opacity** (e.g. 60–100%, default 100%).
  - **Auto-open HUD when a ride/workout starts** (default off).
  - **Click-through / lock position** mode for overlay use over videos.
  - Optional **visible metrics / metric order** for the bottom tile strip.
- **Why:** The pop-out HUD is designed to float over other apps; opacity,
  click-through, auto-open and metric choice are standard overlay controls and very
  practical.
- **Notes:** Existing HUD window restores position/size and supports
  `setIgnoreMouseEvents`/always-on-top at the Window level; define whether
  click-through is toggled from the HUD itself (hotkey/button) and how the user
  regains control. Opacity may need a CSS variable on HUD content/cards (transparent
  HUD body must stay transparent; Electron `setOpacity` platform support varies on
  Linux). Sync settings via `hud:preferences`; keep height/measurement/layout tests
  and reduced-motion behavior intact.

### 4. Prevent display sleep during rides (medium priority, small)

- **What:** Settings → Ride toggle **Keep display awake during rides** (default on
  or off — decide), plus maybe "only while a ride/workout is active".
- **Why:** Long workouts/Free Rides should not be interrupted by display/system sleep.
- **Notes:** Use Electron main-process `powerSaveBlocker` (prevent-display-sleep)
  tied to active ride/workout lifecycle and released on finish/idle/quit; expose
  minimal IPC/state only if the renderer needs to report activity; test
  start/stop/dispose paths without leaving blockers orphaned.

### 5. Strava prompt behaviour (medium priority)

- **What:** Account/Strava preference: **Ask after each ride** (current default),
  **Always upload saved rides**, or **Always skip** while connected.
- **Why:** Removes repeated prompt friction for riders who always/never upload;
  similar to auto-upload/auto-sync toggles.
- **Notes:** Keep upload only for saved rides (never discarded), idempotent per
  activity UUID, connected/configured gating, visibility/idempotency and server-side
  token handling unchanged. Decide whether preference is local-only or synced with
  account; if account-scoped, update local store/profile sync carefully. Add tests
  for ask/auto/skip and disconnected/signed-out states.

### 6. Audio settings (later, requires audio engine)

- **What:** Master/UI/workout volume, interval countdown/beeps, target-off alert,
  mute-when-unfocused.
- **Why:** Common in trainer apps and valuable for workouts without staring at the
  screen.
- **Notes:** CafeRide currently has no audio engine; add audio playback infrastructure
  first (deterministic cues, no autoplay surprises, reduced-motion/accessibility
  alternative, OS audio device handling). Do not add controls until they drive real
  audio.

## Later polish / accessibility candidates

- **UI scale / larger text** separate from Compact/Comfortable density (75–125%),
  tested at 390px and common window sizes.
- **Colourblind-friendly effort palette** (plus labels/patterns where practical)
  alongside High Contrast.
- **Frame-rate / effects cap** or reduced scenery/animation density for low-powered
  laptops.
- **Keyboard shortcuts** (Space pause/resume, fullscreen, shortcuts reference in
  Settings; maybe configurable later).
- **Custom UI accent colour** complementing the three themes.
- **Ride/workout defaults:** countdown before start, default mode/map, default loop.
- **Startup/update:** launch at login, minimize-to-tray, beta/stable update channel
  once `electron-updater` exists.
- **Data/account controls:** export/import settings, clear local data with
  confirmation, account deletion/export once hosted accounts are live.
- **Trainer/sensor advanced:** ERG target smoothing/ramp rate, auto-reconnect
  behaviour, calibration (requires backend/protocol support).

## Recommended next branch scope

Implement these first, in order:

1. Manual Reduce motion override.
2. Trainer difficulty / grade scale.
3. HUD opacity + auto-open + click-through (+ optional metric selection if layout
   work is contained).
4. Prevent display sleep during rides.
5. Strava prompt behaviour.

Keep each setting genuinely wired, persisted, accessible and covered by tests; no
placeholder controls. Update `docs/GRAPHICS_SETTINGS.md`,
`docs/WORKOUT_EXPERIENCE.md` baseline/decision log, README Latest updates and any
relevant IPC/protocol docs. Verify renderer `npx tsc --noEmit`, full `npm test`,
`npm run build`, desktop build when touching Electron main/preload/HUD IPC,
`npm run protocol:check` if protocol/store changes, and packaged/Linux Electron
runtime checks with isolated temp data where behavior crosses main↔renderer or HUD
windows. Mock-only hardware limits and unverified platform behavior must be stated
explicitly.
