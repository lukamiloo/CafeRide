# Settings → Graphics

Future settings ideas and the prioritized next-branch scope are tracked in
[`plans/EXPANDED_SETTINGS_ROADMAP.md`](plans/EXPANDED_SETTINGS_ROADMAP.md).

Settings now opens on **Graphics** as its first/default tab (Graphics → Ride →
Sensors). The old Settings Rider profile panel was removed: rider name, units,
weight and FTP are owned by **Bike Locker → Rider** (with profile sync intact).
Settings → Ride now holds pop-out HUD options plus **Trainer difficulty**, and
Settings → Sensors is unchanged.

## Themes

Graphics preferences live in `UserPreferences` (`clients/renderer/src/app/preferences.ts`)
and are persisted in the existing `caferide.preferences.v1` localStorage entry.
Older saved preferences without graphics fields normalise backward-compatibly
to the defaults below.

| Theme | Id | Look |
| --- | --- | --- |
| **Coffee** (default) | `coffee` | Current warm dark arcade palette. |
| **Daylight** | `daylight` | Light cream/paper palette with dark ink, deeper teal accent and higher-contrast status colours. |
| **High Contrast** | `contrast` | Black surfaces, white text, cyan/yellow accents and stronger borders for maximum legibility. |

Theme tokens and shared overrides live in
`clients/renderer/src/styles/themes.css` (imported by `tokens.css`), using
`<html data-theme="coffee|daylight|contrast">`. Themes cover the dashboard
screens (Home, Settings, Ride/trail picker, Workouts, Bike Locker, Friends),
modals/overlays, the win/loss/backend chrome and the pop-out HUD. The pixel-art
canvases (Pixel Trail, Cade cam, charts) keep their deterministic art; the UI
chrome around them re-themes. Font/wording/unit formatting is unchanged.

### Free Ride / Pixel Trail map theming fix (2026-12-28)

**Root cause.** `themes.css` originally themed the trail picker cards and the
outer Free Ride frame, but the in-game Pixel Trail stage chrome in
`clients/renderer/src/game/pixel-trail/pixel-trail.css` still hard-coded dark
Coffee panel backgrounds and borders (`.trail-chip`, `.trail-telemetry`,
`.trail-caption`, `.trail-elevation`, `.trail-erg-slot .erg`, `.trail-menubar`,
`.trail-finish-card`, stat/xp/biome bars, stamps, toast/offline labels and the
loop toggle). Those elements had no Daylight/High Contrast overrides, so after
switching from High Contrast back to Daylight the in-game map panels stayed
dark while Daylight's dark ink tokens were applied to their text (and High
Contrast never received its black/white/cyan/yellow map surfaces).
`data-theme`, `localStorage` and the profile-sync path were verified to switch
correctly; the stale look was un-themed map chrome rather than a cached theme
value.

**Fix.** Added scoped `:root:is([data-theme="daylight"], [data-theme="contrast"])`
overrides in `themes.css` using the existing semantic surface/ink tokens for the
Pixel Trail stage chrome, plus the trail picker back button and preview frame.
Coffee remains the component-CSS baseline, so returning to Coffee restores the
original look immediately. The pixel-art canvases stay deterministic.

**Regression coverage.**
`clients/renderer/tests/app/free-ride-theme.test.ts` covers High Contrast →
Coffee/Daylight → open Free Ride (trail picker and in-game map) in jsdom and
statically asserts that every trail/map theme rule in `themes.css` is scoped to
non-default themes and uses theme tokens, so Coffee cannot inherit a stuck
High Contrast override later.

## Other graphics preferences

Three additional real, persisted settings ship in the same Graphics tab:

- **Interface density** — `density: "comfortable" | "compact"` (default
  `comfortable`). Compact shrinks the root interface scale for smaller windows
  on both the dashboard and the HUD window (`html[data-density="compact"]`).
- **CRT scanlines** — `crtEffect: boolean` (default `false`). Adds a static
  scanline/vignette overlay (`html[data-crt="on"]`) to the dashboard and inside
  the HUD card (the HUD window stays transparent); the overlay is
  `pointer-events: none` and does not intercept input.
- **Motion** — `motion: "system" | "reduce"` (default `system`, labelled
  **System default** / **Reduce motion**). `System default` follows the OS
  `prefers-reduced-motion` flag exactly as before. `Reduce motion` forces the
  reduced-motion rest poses even when the OS flag is off, without fighting
  explicit interaction: buttons still work, and in-game pedals/wheels and
  workout progress still update as designed. The root receives
  `html[data-motion="system|reduce"]`; every existing
  `@media (prefers-reduced-motion: reduce)` block also has a matching
  `html[data-motion="reduce"]` override (plus a global override in `themes.css`
  that shortens any remaining dashboard/overlay transitions and animations),
  and shared JS/canvas consumers route through `app/motion.ts`
  (`resolveReducedMotion`, `currentReducedMotion`, `watchReducedMotion`) so
  Home's Trail Reel, Free Ride Pixel Trail, the game-mode workout stage and the
  pop-out HUD Cade cam freeze live when the setting changes. System preference
  and manual override combine as OR; the pop-out HUD refreshes its watcher from
  each `hud:preferences` payload and its media-query listener.

No placeholder/fake controls are present: each control writes a preference that
is applied live and covered by tests.

## Settings → Ride: Trainer difficulty

`trainerDifficultyPct` (default `100`, normalized to a whole `50..150` with
backward-compatible fallback for older stored preferences) lives in the same
`UserPreferences` document and HUD JSON payload, though only the dashboard Ride
screen consumes it. Settings → Ride renders a labelled, keyboard-accessible
range slider (`50`–`150`, step `5`) with a live percent `<output>`,
`aria-valuetext`, hint and 50/100/150 labels; it writes on `input` and
rehydrates/syncs from external preference changes.

Only the grade sent to FTMS simulation mode (`Set Indoor Bike Simulation
Parameters` / `MSG_SET_TRAINER_SIM`) is scaled by `trainerDifficultyPct / 100`
in `TrainerClient` (`scaleSimGradePct`), then clamped to the existing ±20% limit
by `quantizeSimGradeCentiPct`. Route grade, HUD/ERG SIM status elsewhere, game
physics, progress, distance/elevation, manual ERG and workout targets stay
unscaled; expected-grade confirmation, throttling and ≤1 Hz retry compare
against the scaled centi-percent actually sent. The ERG pod reports the
backend-confirmed applied SIM grade and appends `(N% difficulty)` when not 100%
so the label stays honest about what the trainer receives. Scaling is Free
Ride trail resistance only; workout SIM steps remain authored/backend-driven.
No protocol or desktop IPC changes were required.

## Settings → Ride: Pop-out HUD overlay controls

Three persisted overlay preferences live in the same `UserPreferences` document
and HUD JSON payload (backward-compatible defaults for older saved files;
unknown fields are still filtered out):

- **HUD opacity** — `hudOpacityPct` (`60..100`, default `100`, normalized to a
  whole percentage). Settings → Ride renders a labelled keyboard-accessible
  range slider (`60`–`100`, step `5`) with a live percent `<output>`,
  `aria-valuetext`, hint and 60/100 scale labels; it writes live on `input` and
  rehydrates/syncs on external changes. `app/hud-overlay.ts` applies the value
  as `--hud-opacity: 0.6..1` plus `data-hud-opacity="60..100"` on the document
  root for both the dashboard (Settings) and the pop-out HUD (via each
  `hud:preferences` payload). `styles/hud.css` sets
  `.hud { opacity: var(--hud-opacity, 1); }`; the HUD window/body stays
  transparent, height measurement/shrink-wrap and card layout are unchanged,
  and opacity is intentionally CSS-based rather than Electron `setOpacity` so
  behavior is consistent across Linux/macOS/Windows. Reduced-motion behavior
  is unaffected.
- **Auto-open HUD when a ride/workout starts** — `hudAutoOpen` (default
  `false`). Pure `app/hud-auto-open.ts` resolves a session key (running/paused
  workout wins over Free Ride riding; finished/idle resets) and the
  once-per-session decision. `HudLauncher` evaluates it from store/Free Ride
  lifecycle updates only while the Ride screen is visible and opens via the
  normal `showHud(preferencesJson())` path, which shows the HUD with
  `showInactive()` (no focus stealing). If the rider hides the HUD manually
  during a session, auto-open is suppressed for the rest of that Free
  Ride/workout; idle/finish/new ride sessions reset it so the next session
  can auto-open again. Manual open/hide and the existing `Hide HUD` button
  keep working; toggling the preference mid-session never force-opens or
  closes the HUD.
- **Click-through overlay** — `hudClickThrough` (default `false`, strict
  boolean). `hud-layout.ts` `parseHudPreferences` reads `clickThrough`;
  `HudSession` calls `HudWindow.setClickThrough` (which uses
  `BrowserWindow.setIgnoreMouseEvents` through the shared `Window` base) on
  new-window creation, reopen from cached preferences and every live
  `hud:preferences` update. When on, the HUD ignores mouse clicks/drags and
  cannot be interacted with (including pause/controls or moving it) so it
  floats over videos; the dashboard **Settings → Ride → Click-through overlay**
  switch (with an explicit hint) turns it off to regain control. No separate
  lock-position toggle was added because click-through already locks
  interaction; turning it off restores dragging/controls and live updates are
  covered by session/unit tests.

All three controls write through `updatePreferences`, persist in
`caferide.preferences.v1` and sync live to an already-open HUD over the existing
`hud:preferences` JSON bridge; no protocol, backend or new IPC channel was
added. The HUD root receives `data-hud-click-through="on|off"` so both windows
reflect the live state.

## Settings → Ride: Keep display awake during rides

`preventSleepDuringRides` (default `true`) is a persisted `UserPreferences`
boolean. `normalizePreferences` accepts only an explicit `false` to disable it,
so older saved preference files and malformed values fall back to the default
(backward-compatible; unknown fields are still filtered out). The default is
on because an active ride/workout is exactly the long session a display sleep
would interrupt, while the blocker only ever runs during an active session —
never while idle, browsing the dashboard, or after a finish. Settings → Ride
renders a **Display** card with a labelled, keyboard-accessible
**Keep display awake during rides** switch, `aria-describedby` help text
explaining the active states and release points, live change handling and
rehydration from stored/external preference updates; it says desktop app only
because plain browser dev has no Electron power-save bridge.

**Active definition.** Pure `clients/renderer/src/app/display-sleep.ts`
(`isRideActiveForDisplaySleep`) treats a session as active only when:

- a **Free Ride** is actually riding (not the trail picker, finished overlay,
  idle/closed or leaving the Ride screen), or
- a **workout** is running or paused (a brief pause, including trainer
  auto-pause, is still a live session).

Finished workouts and finished/closed Free Rides, idle states and leaving the
Ride screen are inactive, so the blocker is released immediately. The
renderer's `RideScreen` deduplicates transitions and reports the flag to the
Electron main process through the narrow preload bridge
`window.caferide.setRideActive(active)` → literal IPC channel
`power:ride-active` (shared `power-contract.ts` guard `asRideActive`). Startup
reports `false`; `dispose()`/renderer unload reports `false`. The preference
document is forwarded to main at dashboard boot (`syncPreferencesToMain()`)
and on every save through the existing `hud:preferences` JSON bridge, so main
knows `preventSleepDuringRides` before the HUD opens or a ride starts. Main
parses the preference from that JSON (`parsePreventSleepDuringRides`, missing
or corrupt payloads default on) on both `hud:preferences` and `hud:show`.

**Main-process lifecycle.** `clients/desktop/electron/power-save.ts` owns pure
`DisplaySleepController` around Electron's `powerSaveBlocker` (injected so
tests use a mock) and `power-runtime.ts` wires it to `ipcMain` and the existing
preference JSON. The controller starts at most one
`powerSaveBlocker.start("prevent-display-sleep")` only while the preference is
enabled **and** a ride/workout is active, and stops it on finish/idle/leaving
ride, live preference toggle-off, renderer reload/crash (`did-start-loading`/
`render-process-gone`/`destroyed` reset activity), main-window close, and
`before-quit`/dispose. Repeated active/preference updates never start a second
blocker; blocker start/stop/query errors are caught and logged (with tracked id
cleared on stop failures), invalid ids are rejected, and an externally stopped
tracker is detected and replaced on the next reconcile. Because the dashboard
reports active state directly to main over IPC, this works even when the
pop-out HUD window was never opened; the HUD renderer does not report activity.
No protocol or backend changes were made.

## UI & accessibility

The Graphics panel (`clients/renderer/src/screens/settings.ts`) contains:

- Theme cards generated from the `THEMES` catalog in `app/graphics.ts`, each
  with four preview swatches, name, short description and `aria-pressed` state.
- Segmented controls for interface density and **Motion** (**System default** /
  **Reduce motion**, generated from `MOTION_OPTIONS`, `aria-pressed` buttons).
- A labelled switch for CRT scanlines.

Tabs keep `role="tablist"` / `role="tab"` / `role="tabpanel"` wiring with
`aria-selected`, roving `tabindex`, `aria-controls`/`aria-labelledby`, and
Arrow/Home/End keyboard navigation. Theme cards and controls are keyboard
focusable with visible focus outlines; the panel disables panel/theme-card
motion under `prefers-reduced-motion` or the manual `data-motion="reduce"`
override, and the existing system reduced-motion rules for canvas/HUD animation
remain intact and are mirrored by the override.

## Live application & HUD sync

`clients/renderer/src/app/graphics.ts` holds the pure catalog, id guards,
`ThemeId` / `InterfaceDensity` / `MotionPreference` types and
`applyGraphicsPreferences(prefs, root)` which writes `data-theme`,
`data-density`, `data-crt` and `data-motion` on `<html>`.
`clients/renderer/src/app/motion.ts` holds the JS/canvas reduced-motion resolver
that combines `prefers-reduced-motion` with the stored `motion` preference and
notifies consumers when either changes.

- **Dashboard:** `SettingsScreen` applies the loaded preferences on construction
  and re-applies them from `onPreferencesChange`, so external/profile updates
  or other consumers re-theme/reduce motion on the dashboard live.
- **Pop-out HUD:** `HudScreen.applyPreferences()` calls the same helper for its
  own document and refreshes its motion watcher. Preference saves are already
  mirrored to the HUD through the existing `hud:preferences` JSON bridge /
  `window.caferideHud.onPreferences` payload (no new IPC channels or desktop
  contract changes required), so the HUD re-themes/reduces motion live and
  hydrates on startup.

## Tests

- `clients/renderer/tests/app/graphics.test.ts` — theme/density/motion catalog,
  id guards and `applyGraphicsPreferences` dataset writes.
- `clients/renderer/tests/app/preferences.test.ts` — new defaults, normalisation
  of theme/density/CRT/motion/trainer difficulty and HUD overlay opacity/
  auto-open/click-through, known-field filtering, legacy backward compatibility,
  localStorage + HUD JSON round-trip.
- `clients/renderer/tests/app/motion.test.ts` — OR resolution of system
  reduced motion vs manual override, live system/preference change events,
  HUD-style `getMotion` + `refresh()` path, listener disposal, CSS override
  presence in every reduced-motion stylesheet, and static wiring of Home,
  Pixel Trail, game-mode workouts and the HUD to the shared helper.
- `clients/renderer/tests/app/settings-graphics.test.ts` — jsdom Settings tests:
  Graphics default tab, Rider controls absent, ARIA/keyboard tabs, theme cards
  apply/persist/sync to the HUD bridge, density + CRT + Motion persistence and
  live application, Trainer difficulty slider attributes/live percent readout
  and persistence/hydration, stored preferences hydrated on mount, external
  preference updates synced live, Ride controls still working.
- `clients/renderer/tests/app/settings-hud-overlay.test.ts` — jsdom Settings →
  Ride overlay controls: HUD opacity slider range/step/default/`output`/
  `aria-valuetext`/hint/scale, live input persistence + HUD bridge sync,
  external update sync, auto-open and click-through switch labels/ARIA/hints,
  stored hydration/root state and existing HUD controls intact.
- `clients/renderer/tests/app/hud-overlay.test.ts` — opacity normalization,
  root CSS variable/data-attribute application, HUD startup hydration and live
  `hud:preferences` application (opacity/click-through + layout/visibility
  preservation), legacy defaults and transparent-body CSS checks.
- `clients/renderer/tests/app/hud-auto-open.test.ts` — pure auto-open session
  state machine (once per session, pref off/visible/hidden screen, manual-hide
  suppression, idle/new-session reset) and `HudLauncher` wiring for Free
  Ride/workout starts, hide suppression and new-ride auto-open.
- `clients/renderer/tests/app/hud-session-click-through.test.ts` — main-process
  `HudSession` with injected fake HUD windows: click-through applied on
  creation/legacy default off, live `hud:preferences` updates without
  recreating the window, remembered while hidden/reopen and clean dispose.
- `clients/renderer/tests/app/hud-layout.test.ts` — HUD layout presets,
  visibility-aware height estimates, work-area clamps, bounds restore/preset
  resize/content fit and `parseHudPreferences` for size/visibility/click-through
  toggles.
- `clients/renderer/tests/app/trainer-client.test.ts` — difficulty clamping,
  post-scale ±20% grade clamping, send/throttle/retry/confirmation against the
  scaled grade, live difficulty-change throttling, and ERG/workout takeover and
  release priority with scaled grades.
- `clients/renderer/tests/app/erg-pod-view.test.ts` — plain `SIM · +x.x%` at
  100% and honest backend-confirmed label with `(N% difficulty)` when scaled.
- `clients/renderer/tests/app/ride-trainer-difficulty.test.ts` — RideScreen
  integration for live difficulty changes, post-scale clamp, ERG pod status,
  workout/ERG takeover/release without leaking scaled SIM frames.
- `clients/renderer/tests/app/hud-graphics.test.ts` — HUD preferences JSON
  application path, shared helper wiring in `screens/hud.ts` and `settings.ts`,
  motion watcher refresh wiring, and theme/density/CRT/motion CSS presence.
- `clients/renderer/tests/app/free-ride-theme.test.ts` — jsdom High Contrast →
  Coffee/Daylight → open Free Ride (trail picker/start trail) theme state plus
  static checks that every Free Ride/Pixel Trail and trail-picker override in
  `themes.css` is scoped to non-default themes and uses theme tokens.
- `clients/renderer/tests/app/display-sleep.test.ts` — pure active-state rules
  (Free Ride riding vs idle/finished, workout running/paused vs finished/idle)
  and `RideScreen` reporting/dedup/teardown of `setRideActive`.
- `clients/renderer/tests/app/settings-display-sleep.test.ts` — jsdom Settings
  → Ride **Keep display awake during rides** switch default/label/ARIA/help,
  live persistence/HUD-preference sync, external updates and stored hydration.
- `clients/renderer/tests/app/power-save.test.ts` — `DisplaySleepController`
  with mocked `powerSaveBlocker`: single blocker, preference/active
  reconciliation, legacy defaults, stop/restart, dispose, error/invalid-id/
  external-stop recovery and multi-window/reload no-duplicate behavior.
- `clients/renderer/tests/app/power-runtime.test.ts` — `createPowerRuntime`
  with mocked `powerSaveBlocker` + fake IPC: narrow ride-active payload guard,
  preference JSON live toggle-off/on, renderer reset, listener cleanup/dispose.
- `clients/renderer/tests/app/display-sleep-wiring.test.ts` — static contract
  checks for the `power:ride-active` channel/preload, main `powerSaveBlocker`/
  preference/reset/quit wiring and renderer Settings/RideScreen wiring.

## Verification notes (2026-12-28)

- Renderer: `npx tsc --noEmit`, `npm test` (full suite), `npm run build`; root
  `npm run protocol:check`. Desktop shell TypeScript build: `npm run build -w
  caferide-desktop` (no desktop source touched).
- Runtime/visual check in headless Firefox via WebDriver against Vite dev
  `:5178` and a mock backend `:9010` with isolated temp HOME/workouts location
  (the Electron binary is not installed in this worktree, so the Electron
  pop-out window itself could not be launched). Verified live theme switching on
  Home/Settings/Workouts/Friends/Ride/Bike Locker, persistence across reload,
  card/control rehydration, no horizontal page overflow at 390px viewport
  (same-origin iframe because headless Firefox clamps window width to 500px),
  HUD startup hydration, HUD live re-theming through the `hud:preferences`
  callback path in an instrumented HUD document, transparent HUD body in every
  theme, CRT overlay presence, reduced-motion disabling Settings/theme motion,
  and no app console errors. Bike Locker → Rider controls remained present and
  functional; no real BLE trainer/HR hardware was tested (mock only).
- Integration note: the Home **Settings** card subtitle was updated to
  “Graphics, ride & sensors” to match the new Graphics/Ride/Sensors tabs.

### Trainer difficulty verification (2026-12-28)

- Renderer: `npx tsc --noEmit`, full `npm test` (117 files / 1,270 tests,
  including new `tests/app/erg-pod-view.test.ts` and
  `tests/app/ride-trainer-difficulty.test.ts`), `npm run build`; root
  `npm run protocol:check` — all passed. No protocol, backend or desktop-shell
  source changed.
- Isolated dev Electron/Chromium runtime check against Vite `:5174` and a mock
  backend `:9002` with temp HOME/XDG/workouts/DB/`--user-data-dir` and CDP
  `:9333` (real `~/.caferide` untouched; local Electron launched with
  `--no-sandbox`): **14/14 checks passed** — Settings → Ride slider
  range/step/default, percent `<output>`/`aria-valuetext`/label/hint/scale
  wiring, live `input` persistence to `caferide.preferences.v1`, native keyboard
  `ArrowRight` adjustment (50→55), Free Ride start with mock backend reporting
  `SIM · +x.x% (50% difficulty)` while the route Grade HUD stayed unscaled,
  reload persistence/rehydration, `150%` suffix scaling, restoring `100%` plain
  `SIM · +x.x%` label, and clean renderer console.
- Not exercised: packaged app rebuild/runtime, macOS/Windows, and real BLE
  trainer hardware (mock backend only; real trainer `0x11` acceptance/range not
  physically validated).

### Manual Reduce motion override verification (2026-12-28)

- Renderer: `npx tsc --noEmit`, full `npm test` (115 files / 1,256 tests,
  including new `tests/app/motion.test.ts`), `npm run build`; root
  `npm run protocol:check` — all passed.
- Isolated dev Electron/Chromium runtime check against Vite `:5173` and a mock
  backend `:9002` with temp HOME/XDG/workouts/DB/`--user-data-dir` and CDP
  `:9333` (real `~/.caferide` untouched; local Electron launched with
  `--no-sandbox` because its bundled `chrome-sandbox` is not root-owned): **18/18
  checks passed** — Graphics Motion control labels/default/help text, live
  `Reduce motion` selection with system motion off (root `data-motion="reduce"`,
  persisted preference, `aria-pressed`, Settings/Home CSS animation and
  transition frozen), persistence/rehydration after reload, Home Trail Reel
  frozen under manual override and under emulated system
  `prefers-reduced-motion: reduce`, automatic resume when both are off, Free
  Ride start under override with CSS toast animation off, pop-out HUD hydration
  with `data-motion="reduce"` and Cade canvas, live HUD update through the
  existing `syncHudPreferences`/`hud:preferences` path, HUD system-media
  behavior with `System default`, and clean console in both windows.
- Not exercised: packaged app rebuild/runtime for this check, macOS/Windows, and
  real BLE trainer/heart-rate hardware (mock backend only).

### Pop-out HUD overlay controls verification (2026-12-28)

- Renderer: `npx tsc --noEmit`, full `npm test` (122 files / 1,305 tests,
  including new `hud-overlay`, `settings-hud-overlay`, `hud-auto-open` and
  `hud-session-click-through` suites plus updated preferences/settings/HUD
  layout tests), `npm run build`; desktop `npm run build`; root
  `npm run protocol:check` — all passed.
- Isolated dev Electron/mock-backend runtime check against a Vite preview of
  the built renderer (`:5173`) and `build/bin/caferide-backend 9002 --mock`
  with temp HOME/XDG/workouts/DB/`--user-data-dir` and CDP `:9333` (real
  `~/.caferide` untouched; launched with `--no-sandbox` and
  `--ozone-platform=x11` so the Linux X11 input shape could be inspected):
  **23/23 checks passed** — Settings → Ride control defaults/ARIA/labels/hints
  and existing HUD/trainer controls intact; opacity 60% live + persisted +
  dashboard/HUD rehydrate; auto-open on Free Ride start with HUD
  `document.hasFocus() === false`; manual hide closes HUD and stays hidden
  through ongoing ride ticks; discard → new trail resets and auto-opens again;
  HUD computed opacity 0.6 over transparent html/body with 1120×184 layout and
  5 cards; click-through enabled in Settings reaches the HUD and empties the
  X11 input shape (1px area); turning click-through off in dashboard Settings
  restores the X11 input shape to the full window; classic No-nonsense workout
  HUD hides Cade (`hide-cade`) while keeping Step card + 60% opacity; game-mode
  workout HUD shows Cade + gradient map + 60% opacity; dashboard and every HUD
  renderer console clean.
- Not exercised: native Wayland click-through inspection (the XShape check
  required X11), macOS/Windows, packaged app rebuild/runtime, and real BLE
  trainer/heart-rate hardware (mock backend only).

### Prevent display sleep during rides verification (2026-12-28)

- Renderer: `npx tsc --noEmit`, full `npm test` (127 files / 1,337 tests,
  including new `display-sleep`, `settings-display-sleep`, `power-save`,
  `power-runtime` and `display-sleep-wiring` suites plus updated preferences
  tests), `npm run build`; desktop `npm run build`; root `npm run protocol:check`
  — all passed.
- Isolated dev Electron/mock-backend runtime check against Vite preview (`:5173`)
  and `build/bin/caferide-backend 9002 --mock` with temp HOME/XDG/workouts/DB/
  backend-log/`--user-data-dir` and CDP `:9333` (real `~/.caferide` untouched;
  launched with `--no-sandbox`): **15/15 checks passed** — Settings → Ride switch
  default on with label/help/ARIA, toggle off persists and rehydrates after
  reload, preference off starts no blocker during a Free Ride, preference on
  starts one main-process `powerSaveBlocker` (`prevent-display-sleep`) with the
  HUD window **not** open, live preference off through the existing
  `hud:preferences` IPC releases it immediately and on restarts a new blocker
  mid-ride, renderer reload releases the blocker and does not auto-restart, a
  fresh ride starts one new blocker, closing/quitting exits cleanly after
  releasing, and both renderer console and main display-sleep log are clean.
- Not exercised: actual OS display-sleep/suspend suppression (only Electron
  `powerSaveBlocker` start/stop ids and main logs were observed), workout
  runtime transitions in Electron (covered by unit/RideScreen tests),
  macOS/Windows, packaged app rebuild/runtime, and real BLE trainer/heart-rate
  hardware (mock backend only).

### Free Ride map fix verification (2026-12-28)

- Renderer: `npx tsc --noEmit`, `npm test` (114 files / 1,247 tests, including
  `free-ride-theme.test.ts`), `npm run build`; root `npm run protocol:check` —
  all passed.
- Electron runtime/visual check (dev Electron/Chromium against Vite `:5173` and
  mock backend `:9002`, isolated temp HOME/workouts/user-data; real `~/.caferide`
  untouched): Settings High Contrast → Coffee and High Contrast → Daylight →
  Free Ride trail picker + started trail. Computed styles confirmed Coffee kept
  its original base map values (`rgba(9, 12, 20, 0.8)` chips, dark caption),
  Daylight switched every map panel to light `--surface-chrome` with dark ink,
  and High Contrast switched to black/white/cyan/yellow map surfaces. Emulated
  `prefers-reduced-motion: reduce` kept the toast animation off and the loop
  toggle transition at `0s`; no renderer console errors. The packaged app was
  also checked before the fix (same pre-existing dark map chrome); packaged
  output was not rebuilt for this UI check and real BLE hardware was not tested.
