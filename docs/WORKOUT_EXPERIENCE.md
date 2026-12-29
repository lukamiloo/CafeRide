# CafeRide — User Workout Experience

> **Status:** Living design document · **Updated:** 2026-12-28  
> Related: [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`protocol.md`](protocol.md)

This document tracks the design of the rider's workout journey: creating workouts,
running them, what the rider sees while riding, what they earn for progress, and how
that progress is stored and synced.

Use explicit labels while this is still being designed:

- **Current** — shipped and working today.
- **Proposed** — suggested design, not implemented.
- **Decision needed** — open question to resolve before building.
- **Deferred** — intentionally postponed.

---

## 1. Goals & design principles

1. **Zero-friction ride start.** Opening the app and starting Free Ride or a workout
   should take seconds and never depend on a login or internet connection.
2. **Sensors never sabotage the workout.** A dropped HR/cadence sensor must not pause
   or end the ride; only trainer availability pauses ERG/workout progress.
3. **Every session feels like progress.** Even in a small window, the rider should see
   where they are in the session, what comes next, and what they've achieved.
4. **Making workouts is creative, not data entry.** Editing a workout should feel like
   shaping a profile/timeline, with precise numeric control as an accessible alternative.
5. **Data is local-first and portable.** Rides and workouts belong to the rider, work
   offline, and can sync to an account later without a schema rewrite.
6. **One design language.** Dashboard, HUD, and editor share tokens, effort palette,
   and power-profile rendering.

---

## 2. Current experience (baseline)

- **Home** — arcade title screen over a live **Trail Reel** backdrop: the shared Pixel
  Trail renderer cycles Cade sprinting across all 18 trails / 10 biomes (biome
  round-robin order, 6.4 s clips with crossfades, rider's saved appearance) in the clear
  left lane beside the menu. Standalone pixel-art **Cade head logo** (coffee-cup mascot
  with steam, face, bean sleeve, handle, no background tile), a custom hand-built
  **pixel-art `CafeRide` wordmark** (cream `CAFE` + amber `RIDE` with extruded pixels,
  accessible heading text underneath) and pixel-mono kicker/tagline, optional "Welcome
  back, <name>" greeting from the rider profile, and five numbered game-menu tiles in a
  six-track grid — **Free Ride / Workouts / Bike Locker** across the top row,
  **Settings** and **Friends** centered on the second row at the same card width — each
  with icon, pixel-mono title, one-line subtitle, arrow and a small connection status
  pill. At ≤760px the cards stack vertically in the same order. The reel pauses when
  Home or the window is hidden and freezes one representative frame under
  `prefers-reduced-motion` or the manual **Reduce motion** override.
- **Desktop window chrome** — on Linux and Windows the dashboard is frameless with a
  slim sticky **CafeRide** titlebar carrying Minimize, Maximize/Restore and Close
  controls (double-click the bar to maximize; fullscreen hides it). On Linux native
  Wayland, fractional scaling is disabled to avoid a mixed-DPI external-monitor
  restore freeze (integer scale on fractional panels); macOS keeps its native
  traffic-light window frame. Plain browser dev has no titlebar.
- **Packaged desktop launch** — a packaged CafeRide install owns its sensor-service
  backend: it starts automatically on a local runtime port, shows a quiet startup or
  restarting banner if it is slow/unexpectedly exits, and shows a clear action message
  (never raw stack traces) if the backend binary/library is missing or keeps crashing.
  Only one CafeRide instance runs at a time (a second launch focuses the existing
  window), and quitting closes the backend cleanly. Plain browser dev and
  `./scripts/dev.sh` keep connecting to the dev backend without spawning a second one.
  The package bundles the compiled `caferide-backend` (SimpleBLE-enabled when
  SimpleBLE 1.4.0 was available at build time, explicit mock-only fallback
  otherwise) plus its third-party notices in `resources/`. Packaged builds default
  to local-only runtime config (`resources/app-config.json`: accounts/friends/Strava
  features off and no Supabase/Strava values) while dev stays env-driven and the
  existing cloud env overrides still work for E2E; Account/Friends/Strava show
  honest local-only states and never receive service-role/secret keys. A repeatable
  Linux packaged smoke (`npm run package:smoke`) launches the isolated app with the
  mock backend and verifies the packaged renderer/HUD, WebSocket ready state, local
  history persistence across restart, HUD state updates, clear renderer consoles and
  orphan-free quit for unpacked/extracted `.deb`/AppImage layouts. Details live in
  `docs/PACKAGING.md` and `docs/ARCHITECTURE.md` §3.7–§3.10.
- **Settings** — organized into three sections in a sidebar tab layout:
  - **Graphics** (default): themes **Coffee** (default), **Daylight** and **High
    Contrast**, interface density (**Comfortable** / **Compact**), a **CRT scanlines**
    toggle and **Motion** (**System default** / **Reduce motion**). Theme/density/CRT/
    motion apply live via `<html data-theme/data-density/data-crt/data-motion>`
    across the dashboard, modals, Free Ride trail picker/Pixel Trail map chrome and
    pop-out HUD; `Reduce motion` forces frozen decorative CSS/canvas/HUD-cam motion even
    when the OS flag is off while system `prefers-reduced-motion` remains the default,
    and pedals/wheels plus live ride progress keep updating. Details in
    `docs/GRAPHICS_SETTINGS.md`. Rider name, units, weight and FTP live in
    **Bike Locker → Rider**.
  - **Ride:** **Trainer difficulty** range slider (50–150% in 5% steps, default 100%)
    with a live percent readout and 50/100/150 labels; it scales only the grade sent
    to FTMS simulation mode (`trainerDifficultyPct`, clamped ±20% after scaling) and
    applies live to an active Free Ride while route grade, HUD, physics, ride stats
    and ERG/workout targets stay unchanged. **Pop-out HUD** customization — HUD size
    segmented control (Compact / Standard / Large), **HUD opacity** slider (60–100%,
    5% steps, default 100%; CSS variable so the window body stays transparent), toggles
    for **Auto-open when a ride starts** (default off; one no-focus pop-out per Free
    Ride/workout, suppressed for that session after a manual hide and reset on
    idle/finish/new session) and **Click-through overlay** (default off; ignores HUD
    mouse clicks/drags, turned off in dashboard Settings to regain control), plus
    **Gradient map**, **Cade live cam**, **Next set** card and **Live metrics**
    visibility. Changes save locally and live-apply to an already-open HUD.
    **Display** adds **Keep display awake during rides** (default on;
    `preventSleepDuringRides`) so the desktop app uses Electron's main-process
    `prevent-display-sleep` power-save blocker only while a Free Ride is riding
    or a workout is running/paused; it releases on finish/idle/leaving,
    toggle-off, reload or quit and works with the HUD closed.
  - **Sensors:** trainer/power, heart-rate and cadence device groups with Scan/Select.
  Preferences auto-save to `localStorage` (`caferide.preferences.v1`) and are mirrored
  to the pop-out HUD via Electron IPC; sensor selections remain in backend prefs.
  Normal UI text in the dashboard and HUD is non-selectable (`body` `user-select: none`
  in `base.css`/`hud.css`); inputs, textareas, contenteditable fields and `.selectable`
  remain selectable/editable (`docs/TEXT_SELECTION.md`).
- **Bike Locker** — personal hub opened from the third Home card. The sidebar renders
  implemented sections **History** (default), **Rider**, **Gear**, **Appearance** and
  **Account** from one registry (no dead tabs). History reads local ride history through
  the Electron bridge, shows 7-day / 30-day / All-time progress tiles and an SVG distance
  chart, lists rides newest first with expandable stats + provenance (including the
  linked gear name), and has a sync strip + **Sync now**; loading, empty, desktop-only
  unavailable (plain browser) and error/retry states are handled. Rider edits name,
  units, weight, FTP, default visibility and leaderboard opt-out through the existing
  shared preferences store, shows the read-only `@handle` when signed in, and keeps
  Settings, Home, HUD, History and profile sync in step. **Gear** lists
  bikes/shoes/trainers/other with kind, brand/model, colour swatch, Default/Retired
  badges, derived unit-aware mileage + ride count, and add/edit, Set default,
  Retire/Reactivate and inline-confirm Delete actions; new rides inherit the default
  gear, guest gear is claimed on the next sign-in, and while signed in gear syncs with
  the account (Gear sync strip + Sync now) alongside rides — including cross-device
  download/merge, cloud defaults, deletes and mileage snapshots. **Appearance** edits
  Cade's jersey/helmet/shorts and the bike frame/accent/wheels with palette swatches or
  hex inputs, live pixel preview, Reset/Discard/Save and a profile sync strip; saved
  colours apply live in Free Ride, game-mode workouts, the pop-out HUD and trail
  previews. Rider details and appearance save locally for guests, are claimed on the
  next sign-in and sync to the signed-in account's cloud `profiles` row with
  cross-device hydration, LWW merge and retry/backoff. Account signs in/creates an
  account (email/password, magic link, gated Google), shows the cloud profile, signs
  out cleanly, and shows ride-sync status/Sync now (plus the live profile-visibility
  row); everything works local-only without an account. **Strava upload** lives in the
  same Account tab: connect/reconnect your own Strava account (system-browser loopback
  OAuth), see connection status and upload summary, disconnect, or retry uploads;
  unconfigured/unavailable/signed-out states show local-only copy and never fake a
  connection. Expanded History ride rows show uploaded/queued/failed/not-uploaded Strava
  status with Upload/Retry while connected. The same card has a local-only **After each
  saved ride** preference: **Ask after each ride** (default), **Always upload saved
  rides** or **Always skip** (stored on this device, not synced to your account).
  Details and decisions live in `docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17.
- **Post-ride Strava behaviour** — after a saved ride (natural workout finish, natural
  Free Ride finish, or **End & Save** for unfinished workouts/Free Rides), a signed-in
  rider with an active Strava connection follows their saved-ride preference. **Ask**
  (default) opens the in-app **Upload ride to Strava?** dialog with **Skip** and
  **Upload to Strava**; **Always upload** sends the saved ride automatically with no
  dialog (failures still show an honest error dialog with retry when allowed); **Always
  skip** neither prompts nor auto-uploads and leaves manual Upload/Retry in History and
  Account available. Discarded rides (Exit without saving / Stop) never prompt or
  upload, signed-out/unconfigured/disconnected states never upload, and one saved
  activity UUID is processed at most once (Loop forever re-saving the same ride does
  not prompt or upload again). The dialog sits above the workout/Free Ride completion
  overlays and reports uploading, uploaded, queued-for-retry or failed states honestly
  without losing the finish screen.
- **Friends** — top-level screen opened from the fifth Home card with **Friends**,
  **Leaderboards** and **Privacy** tabs. Friends sends requests by rider handle
  (trimmed, case-insensitive, inline validation and clean domain errors), lists
  incoming requests with Accept/Decline, sent requests with Cancel, accepted friends
  with Remove and two-step Block, and a Blocked riders list with Unblock; loading,
  empty, signed-out, registered-unavailable, desktop-only and error/refresh states stay
  honest (no fake local social actions). Leaderboards are friends-only for **Distance /
  Time / Elevation / Training load / Rides** across **Weekly / Monthly / All-time**,
  show unit-aware values, rank/`You` highlight, friends-only + UTC-boundary copy,
  privacy/opt-out notice, Refresh and empty/loading/error states; server RPC rules
  enforce profile visibility, per-activity visibility, opt-out and block exclusions.
  Privacy edits default visibility (Friends/Private/Public) and leaderboard opt-out,
  auto-saves through the Step 7 profile store + cloud `profiles` sync (live in
  Bike Locker/Rider/Account/header), and surfaces blocked riders with Unblock. Everything
  stays account-scoped; signed out shows local privacy controls plus sign-in messaging
  and hides cached social data on sign-out/account switch. Details live in
  `docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17 Step 8.
- **Workouts library** — seeded sample catalog of **38 presets** covering all ten
  training categories (Base / Endurance, Recovery, Tempo, Sweet Spot, Threshold,
  VO2 Max, Sprint / Anaerobic, Climb / Gradient, Mixed / Race, Warm-up / Opener) plus
  Custom for rider-made workouts, spanning Easy → Extreme and 5–120 minutes. Presets are
  fixed-watt ERG sessions (with ramps), SIM-gradient climbs/hills, or mixed ERG+SIM
  (`Mixed Race Sim`, `Low-Cadence Grind`, `Power Climbs`); see the [preset catalog table](#46-classification-metadata--seeded-preset-catalog-implemented).
  **Difficulty labels are FTP-aware and stricter:** every card computes an effective
  tier from its step targets relative to the rider's FTP preference (Bike Locker → Rider,
  default 200 W), so the same threshold session reads Hard at 200 W, Extreme at 150 W
  and Moderate at 250 W. The library is a **split-pane Explorer**: a dark sidebar holds
  a live **Search workouts…** box (case-insensitive word-prefix matching over workout
  names/ids, focus descriptions, category and section labels, effective difficulty
  label, preset/custom tag, duration clock and ERG/SIM mode words), the **Categories**
  tree and stacked **Difficulty** / **Time** selects. Every category is always listed
  with a live count pill (zero-match rows dim and disable, and Custom stays visible at
  0) and the active category is teal-highlighted. Sweet Spot, Threshold, VO2 Max and
  Climb / Gradient expand into nested section buttons — **Sweet Spot / Threshold:**
  Classic Blocks (incl. 2×15, 2×20, FTP Builder, Staircase and Ramps) and Over-Under;
  **VO2 Max:** Classic Intervals and Micro-intervals; **Climb / Gradient:** Hills &
  Repeats (rolling hills, tempo climbs, rolling descents and hill repeats) and Summit
  & Mixed (summit climbs/descents, Twin Peaks, Staircase Summit and mixed ERG + SIM
  grind/Power Climbs). Single-section categories (Base / Endurance, Recovery,
  Tempo, Sprint / Anaerobic, Mixed / Race, Warm-up / Opener, Custom) skip the
  redundant nested button and show their cards directly. The taxonomy has 15 sections
  across the ten categories and Custom (at most two per category), derived in the pure
  `workout-subcategories.ts` helper keyed by stable preset ids with structural fallbacks
  for custom and legacy workouts. The main pane shows the selected category name and
  blurb with a right-aligned “Showing X of Y workouts” count and that section's classic
  full cards (colored mixed ERG/SIM profile strip, category/difficulty/time badges with
  `Hard · 88% FTP avg · IF 0.90 · Peak 125% FTP · Load 67` tooltips, focus description,
  steps/mode/IF/peak/load meta, and Start / Edit / Delete). The sidebar **Difficulty**
  select (All / Easy / Moderate / Hard / Extreme, each with a live count across the
  current search + time pool) and **Time** select (Any length / ≤ 20 min / 20–40 min /
  40–60 min / 60+ min) refine the cards and sidebar counts, and a matching empty panel
  offers a clear search/filters action. The library opens on **Sweet Spot → Classic
  Blocks** (the mockup-approved default) when available, falling back to the first
  section/category with matches. Explicit selections stay put while they still have
  matches; when a search or filter empties the selected section the Explorer switches to
  another matching section in the same category, then the first matching
  category/section, and when nothing matches it keeps the selection and shows the empty
  state. Typing never loses focus or caret position (the Explorer frame is persistent,
  only the sidebar list and pane re-render). Editing FTP in Settings re-rates badges,
  cards, sidebar counts and difficulty options live (no reload needed). Saving a workout
  clears search and filters and selects the saved workout's category + section so it is
  visible immediately; cancelling Edit keeps the Explorer state, and deleting the
  selected workout falls back gracefully.
- **Universal workout creator [implemented]** — `New workout` / `Edit` opens a full-width
  creator with two synced authoring tabs over the same draft: **Data entry** (editable
  table of intervals: label, `mm:ss` duration, ERG power / SIM grade mode, start→end
  targets, optional cadence, duplicate/delete/reorder, live totals and inline
  validation) and **Drag & drop map** (proportional-width interval blocks with mode
  badges, drag-to-reorder blocks with gap drop targets, and a palette of draggable /
  insertable templates — Warm-up, Endurance, Tempo, Recovery, Sprint, Grade Climb,
  Grade Descent — with accessible button fallbacks). A live preview renders ERG power
  bars and SIM grade ramps as separate lanes; Save/Cancel unchanged. The creator also
  carries workout **classification metadata** — **Category** (Custom default for new
  custom workouts), an auto-derived **Difficulty** readout (live effective tier + %FTP /
  IF / peak preview computed from the draft steps and rider FTP; the free-form selector
  is gone so labels cannot be misassigned) and an optional **Focus / description**
  (max 160 characters) — with inline validation and safe defaults when editing legacy
  workouts. Saving refreshes the stored difficulty to the derived tier at the current
  FTP so stored metadata and the library label stay coherent.
- **Ride screen** — Free Ride starts with a full-viewport **trail picker** ("Choose a
  trail") showing a pixel-art preview, difficulty/time, distance/climb/max grade and the
  full elevation profile for each finite route. After choosing, the **full-frame 16:9
  Pixel Trail game stage** fills the viewport: live stats (Power, HR, Cadence, Speed,
  Distance) sit inside the game window as an in-world pixel HUD, the **ERG pod is
  integrated into the stage** (bottom-left), and a **route elevation panel** (profile,
  current position, grade, next section) sits above it. A finish line ends the route
  with a TRAIL COMPLETE summary (Ride again / Choose trail / Home). The external metric
  cards are hidden in Free Ride. Pressing **Start** on a workout opens a **"No-nonsense
  or game mode?"** launch dialog: **No-nonsense mode** opens the full-screen workout
  cockpit that uses more of a desktop display — its `.screen` column (and top bar)
  widens to `min(74rem, calc(100vw - 3rem))` while Free Ride, game mode, Home, Workouts
  and Settings keep their own widths (header with Pause/Stop, then a single top strip
  with everything centered in its card: a centered interval card with step chip,
  ERG/SIM mode badge, countdown, total elapsed/remaining and progress bar; centered
  Power and Cadence guidance cards with enlarged, brighter targets (0.72rem target line
  with a 1.2rem/900 value, 0.86rem unit and 0.96rem ramp end; ERG ±5 W target with ramp
  end, or plain grade
  values such as `+0.0% → +0.5%` on SIM steps with neutral `Power free` guidance (no
  SIM-grade captions on the metrics) — plus cadence target/advice and a colored guide
  pill; and a header-less stats card of centered cells with slightly taller metrics
  rows (desktop hero strip ~125px tall), with Heart Rate, Speed
  and Distance on the first row and **Avg Watts** + **Avg Speed** on the second row.
  Avg Watts/Avg Speed are running means over valid samples since the workout started,
  reset on a new workout/Repeat/idle, ignore missing/invalid readings, show `—` until
  data arrives and format speed in the selected metric/imperial units (one decimal).
  On SIM steps a third equal cell joins the second row for **Gradient** — just the
  label and live interpolated grade value; it is hidden entirely on ERG steps, where
  the two average cells widen to fill the row. Heart Rate, Speed and Distance are
  clean readouts with no sparklines, and there is no separate bottom metrics panel).
  Below the strip sit the colored mixed-mode workout map (labels drawn in device-pixel
  space at whole-pixel sizes so they stay crisp at 1× and 2× and redraw when the
  display DPR changes) with per-set labels + power/grade/cadence/time and a Next card,
  and the full-width live graph at the bottom. The **Power × Heart Rate** graph draws
  Power as translucent zone-colored filled volumes (power by %FTP zones from the
  stored FTP preference) with a crisp solid top edge, and Heart Rate as one bold
  continuous magenta line with a dark casing and no fill — a separate colour family
  from the power ramp so the two series stay clearly distinct where they overlap —
  over a rolling 3:00 window with auto-scaled dual axes, a current-value legend
  (zone-colored Power value, magenta Heart rate swatch/value), a “Power zones” chip
  row for the fill ramp; it resets per workout, freezes with a paused overlay, handles
  missing HR/stale sensors gracefully and redraws only on updates/resize. The wider
  cockpit fills the desktop viewport with a taller map and graph canvas, and fits
  without scrolling at typical desktop sizes (1280×768 panel 1184px wide ending
  ~715px, 1280×700, 1280×650, 1000×768/700) via height tiers (≤790px, ≤720px, ≤670px)
  that keep the larger targets and shrink only canvases/padding; pausing keeps the
  interval card height stable (no scroll jump). Below ~800px it wraps into compact
  rows (interval full width, Power + Cadence side by side, stats card full width
  beneath) that still fit 760×768. **Game
  mode** additionally asks the rider
  to pick any map from the full catalog and runs the workout inside that full-frame
  Pixel Trail world with the workout details overlaid (see 5.6); the last mode/map is
  remembered. Escape/Cancel starts nothing; the backend runner owns ERG/SIM targets in
  both modes.
- **Completion card** — Repeat / Back to Home.
- **Leave guard** — Cancel / Exit without saving / End & Save for unfinished workouts
  and in-progress Free Rides, both when leaving the Ride screen and when a mid-ride
  Free Ride requests the trail picker/trail switch (in-game **Trails** and completed
  **Choose trail**). Completed workouts are auto-saved when they finish, so their modal
  only offers Cancel / Leave; a naturally completed trail opens the picker directly.
  Leaving without saving discards the local capture; saved summaries go to the
  main-process SQLite store (Step 1, §3.4).
- **HUD** — wide, short, always-on-top cockpit strip (Compact 920px / Standard 1120px
  / Large 1280px wide; active-workout height ~165 / ~195 / ~239 px, shrink-wrapping to
  measured content) built from one aligned card system: equal-height cards in a row
  sharing padding, corner radius, border weight, header row height and type scale.
  Left to right: a **Step & timer** card (step chip + `PAUSED` badge, step label, large
  remaining countdown, total time and the **Pause/Resume** button wired to the backend
  workout runner), a **combined Target & Power** card (one container with the ERG/SIM
  mode badge, large live target value + ramp range + guidance/delta/cadence cue, live
  power value + guidance, and a compact cadence strip with live cadence, target rpm and
  cadence guidance), a compact **Next set** card (`Next set` + `in m:ss`, label, step
  index/duration, ERG/SIM target summary or final-step message), a compact **Gradient
  map** card (active workout: mixed ERG/SIM interval profile with current-step highlight
  and live marker; Free Ride: trail elevation profile with live rider marker; hidden
  when idle/finished/unavailable), and a small **Cade live cam** card (scaled-down pixel
  canvas with a `Cade live` header + biome tag: 1:1 cadence pedaling, speed motion,
  incline slope/rider tilt, biome-specific backdrop — Free Ride, game-mode workout map,
  or remembered/deterministic fallback for standard workouts; hidden throughout a
  No-nonsense/classic workout and whenever the Cade-cam preference is off). A full-width footer row
  holds six compact metric tiles (Power, HR, Cadence, Speed, Dist, Incline — real route
  grade when riding) and an idle/Free Ride status chip. Settings → Ride customizes HUD
  size (Compact/Standard/Large), HUD opacity (60–100%), auto-open on ride/workout start,
  click-through overlay mode and Gradient map / Cade cam / Next set / Live metrics
  visibility; hidden sections reflow without holes. See the pop-out HUD controls table
  in §5.6.
- **Windowed dashboard** — content scales fluidly with viewport; Free Ride and
  game-mode workouts take the full frame with the Pixel Trail stage (16:9 in-world stats
  and controls), while No-nonsense workouts use the wider classic cockpit panel
  (`min(74rem, calc(100vw - 3rem))` with a matching top bar) and its single top strip
  (centered interval card, Power/Cadence guidance cards with larger targets and the
  header-less stats card with taller centered cells, Avg Watts/Avg Speed plus the plain
  SIM-only Gradient cell), crisp workout map and bottom Power × Heart Rate graph.
  Other screens keep the shared 65rem `.screen` column.
- **Sensor model** — trainer, HR, and cadence connect as independent BLE slots; a
  connected dedicated cadence sensor exclusively owns the cadence metric and stays live
  if the trainer link drops. Otherwise the trainer's cadence automatically takes over
  from FTMS/CPS/CSC without competing or blending with a dedicated sensor.
  Settings shows the active cadence source and fallback hint.

### Current gaps this doc addresses

- Builder extras beyond v1 (drag-edge duration resize, undo/redo, repeat groups,
  generators/import) are still planned.
- Local ride summaries/gear/profile/appearance/social cache/external-upload queue and
  cloud ride/gear/profile sync are implemented (Steps 1–9: `activities`/`gear`/
  `rider_profiles`/social caches/`external_uploads` in SQLite + typed IPC, Supabase
  auth, cloud upload/download, Bike Locker History/Rider/Gear/Appearance/Account,
  Friends/Leaderboards/Privacy, in-game/HUD colour rendering and upload-only Strava
  prompting/status with a server-side Edge Function scaffold), but live deployment of
  the Strava functions/real Strava verification, cloud ride delete/visibility, the
  per-activity visibility override UI, per-ride gear selection, gear
  components/maintenance, postcard/progression persistence and raw
  streams/calories/TSS estimation remain pending.
- Re-entering the Ride screen mid-workout restarts the game-mode map scenery from the
  start (backend workout progress is unaffected); map elevation is cosmetic in game
  mode while the workout runner owns the ERG/SIM targets.
- Multi-trail single-activity rides are not supported yet: switching trails mid-ride
  uses the leave guard to End & Save (`completed: false`) or discard the current Free
  Ride and then starts a fresh activity on the newly selected trail.
- Motion accessibility now covers system `prefers-reduced-motion` plus the manual
  Graphics **Reduce motion** override across CSS chrome, Home Trail Reel, Pixel Trail,
  game-mode workouts and the HUD Cade cam; finer-grained motion tiers (e.g. reducing
  only scenery density or flash frequency) and audio cues remain future polish.
- Workouts and preferences remain local line-based/shared-preference storage
  (`~/.caferide/workouts`, `localStorage`); rides/gear live in the Electron-main SQLite
  DB and sync to the self-hosted Supabase account when signed in.
- Packaged Linux beta builds now bundle the backend binary and SimpleBLE 1.4.0
  notices (static SimpleBLE locally, so no runtime SimpleBLE libraries need staging)
  and run local-only by default via `resources/app-config.json` (cloud features can
  be enabled later by config/build change or env overrides without refactoring
  services); unpacked/extracted `.deb`/AppImage layouts pass the automated packaged
  smoke (isolated temp data, mock backend, renderer/HUD, history restart persistence,
  no renderer console errors, orphan-free quit). Clean-machine install verification,
  direct FUSE AppImage/suid-sandbox launch, real BLE hardware tests, live hosted cloud
  validation and macOS/Windows packaging runtime remain pending.

---

## 3. End-to-end user flows

### 3.1 Create / edit a workout [implemented]

```
Home → Workouts → New workout (or Edit on an existing workout)
      → Workout creator [Data entry table ⇄ Drag & drop map, shared draft]
      → Validate → Save
      → Library (new/updated card) → Start
      → "No-nonsense or game mode?" dialog
            ├─ No-nonsense mode → classic workout panel
            └─ Game mode → choose any map → full-frame Pixel Trail + workout overlay
```

**Rules**

- Presets can be duplicated into custom workouts; editing/deleting semantics for presets
  stay explicit (presets read-only, duplicate to customize).
- Unsaved changes prompt Cancel / Discard / Save.
- Drafts may be autosaved locally; saving writes through the backend library API so a
  workout is immediately startable from any connected client (dashboard/HUD).
- The editor must work with the existing wire constraints (or update the protocol first):

| Field | Current limit |
|---|---|
| Steps per workout | `u8` count (≤255; backend caps at 100) |
| Step duration | `u16` seconds (1–3600 validated) |
| Target mode | `ERG` power or `SIM` grade (`workoutStepModes`) |
| Power | `u16` watts (`start`/`end`; flat when equal; 0–2000) |
| Grade | `i16` centi-percent (`start`/`end`; flat when equal; ±2000 = ±20.00%) |
| Cadence target | `u8` rpm (`0` = no cue) |
| Name / label | length-prefixed UTF-8 strings |
| Category | `u8` (`workoutCategories`); `0` Custom default (legacy/uncategorized, id/key still `general`), `1`–`10` training categories |
| Difficulty | `u8` (`workoutDifficulties`); `0` Easy, `1` Moderate (default), `2` Hard, `3` Extreme — stored intent/fallback; the **displayed** label is the FTP-aware effective difficulty |
| Description / focus | optional UTF-8 string; max 160 bytes, no `|` or newlines |

Classification rules:

- Every workout — preset or custom — carries normalized `category`, `difficulty` and
  `description` metadata. Missing/unknown values on older stored files or old wire
  payloads load as `Custom` / `Moderate` / empty description; presets are read-only and
  carry accurate metadata.
- **Effective difficulty (FTP-aware, stricter):** the library cards, sidebar counts /
  difficulty options and creator preview show a difficulty tier computed from the workout's timed steps
  relative to the rider's FTP preference (`workoutEffort` / `effectiveWorkoutDifficulty`
  in `@caferide/core`): time-weighted average %FTP, a 4th-power IF-like intensity, peak
  %FTP, duration × intensity² load score and tier thresholds documented in §4.6. Stored
  `difficulty` is persisted intent/fallback only — used when a workout has no timed
  steps — so legacy/custom metadata can never make a hard session look Easy. The
  numeric wire/store layout is unchanged.
- The editor sets category and description on the shared draft, shows a live
  auto-derived Difficulty readout (badge + `% FTP avg · IF · Peak`) instead of a manual
  selector, keeps the draft's stored `difficulty` synced to the derived tier on Save,
  and survives switching between Data entry / Drag & drop map and round-trip through
  Save.
- Backend validation stays authoritative: invalid category/difficulty ids, descriptions
  over 160 UTF-8 bytes or containing `|`/newlines are rejected with `ERR_WORKOUT_INVALID`.

### 3.2 Start & ride

```
Home/Ride/Workouts → Start Free Ride or Start Workout
   ├─ Trainer available ──► Ride screen + active workout panel; optional HUD pop-out
   └─ Trainer unavailable ─► clear "waiting for trainer / ERG unavailable" state;
                             ride view still renders; workout starts paused
```

- Free Ride always shows the game frame with its integrated ERG pod and in-world stats,
  never a workout panel or external metric cards.
- Workout starts at Step 1; backend owns runner state, pause reasons, finish state.
- Workouts currently keep the dedicated workout panel + metric cards (game stage hidden);
  moving presets and user-made workouts into the game frame is designed in 5.6
  ("Bringing workouts into the game stage", planned).
- During the ride the rider sees:
  - **Focus target** — current step, huge live power/cadence vs smaller target, guidance.
  - **Progress** — current step progress + whole-workout profile + next-set preview.
  - **Energy / entertainment** — see [Windowed companion](#5-windowed-mode-companion-experience).

### 3.3 Finish & save

```
Workout reaches final step → Completed state
   ├─ Repeat → restart same workout (new ride session)
   └─ Back to Home → if active/finished ride unsaved, save flow [Proposed]
                      → completion summary card [Proposed]
                      → Home
```

Ride saving (Step 1 implementation, local summaries only — see
`docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17):

1. A workout reaching FINISHED is saved once automatically (`completed: true`); a
   natural Free Ride trail finish likewise saves with trail id/name, distance, ascent
   and active time.
2. **End & Save** on an unfinished workout saves its summary with `completed: false`;
   **End & Save** on an in-progress Free Ride does the same. **Loop forever** resumes
   the naturally finished Free Ride under the same activity id so End & Save extends
   that row rather than duplicating it.
3. The summary is written to local SQLite by Electron main and queued in `sync_queue`
   (synced to the signed-in rider's cloud history when online). No step summaries, raw
   samples, calories/TSS or derived progression are persisted yet.
4. Stop/Exit without saving discards the in-progress capture with no write.
5. After the save IPC resolves successfully, a signed-in rider with an active Strava
   connection follows the local **After each saved ride** preference: **Ask** prompts
   **Upload ride to Strava?** (**Skip** / **Upload to Strava**), **Always upload** sends
   the ride automatically with no dialog, and **Always skip** does nothing post-ride.
   Each saved activity UUID is processed once per mode and never for discarded rides or
   when Strava is unconfigured, signed out or disconnected; the same hook covers natural
   workout finishes, Free Ride finishes and End & Save (the prompt, when used, opens
   after leaving the ride). Uploaded/queued/failed status is visible in History and
   Account, where manual Upload/Retry stays available.

### 3.4 Leave while a workout is active

- Opening leave navigation (or Home while an unfinished Free Ride is riding) presents:
  **Cancel** / **Exit without saving** / **End & Save**. A finished workout is already
  saved automatically; its modal offers **Cancel** / **Leave** only.
- End & Save writes the ride summary once and lets navigation continue cleanly; when
  an active Strava connection exists, the saved-ride Strava preference applies after
  the save resolves (the Upload/Skip prompt opens over the destination screen in Ask
  mode, automatic upload runs silently in Always upload mode, and Always skip leaves
  the ride for manual upload). The finished-ride Leave modal does not re-save or
  re-prompt (the completed ride was already processed at finish).
- Exit without saving ends the workout and discards the in-progress capture explicitly
  (no write/switched-off session and no Strava prompt); late runner state frames for
  that stopping session are suppressed and never auto-save.
- Cancel returns to the active ride.
- Choosing **Trails** from the Free Ride menubar mid-ride (or **Choose trail** after a
  natural finish) runs the same guard as leaving: an in-progress savable Free Ride
  prompts **Cancel** / **Exit without saving** / **End & Save**; Cancel keeps riding
  and leaves the picker closed, Exit without saving discards the capture then opens
  the picker, and End & Save writes the summary once (`completed: false`) then opens
  the picker without navigating away. A naturally completed (already saved) trail, a
  ride with no savable capture, or a picker already open never prompts; choosing a
  new trail starts a fresh ride/activity after the save, and stale signals from the
  closing game cannot overwrite or re-save the closed ride. Multi-trail single
  activities remain unsupported.
- If sensor disconnects during a workout: trainer loss auto-pauses and shows "Sensor
  disconnected" (Dismiss / Scan); companion HR/cadence loss does not pause the workout.

### 3.5 Recover an interrupted ride [Proposed]

If the app/backend quits mid-ride, an `active` ride row remains locally. On next launch
offer **Resume / Save / Discard** (with how long ago it was active). Never silently
overwrite an unfinished session.

---

## 4. Interactive workout builder

**Status (2026-12-25):** the first two authoring modes are now implemented as the
**universal workout creator** (`workouts.ts` + `workouts/workout-draft.ts`): a synced
**Data entry** table and **Drag & drop map** (blocks, gap drops, template palette),
mixed **ERG power / SIM gradient** interval targets with ramps, a live dual-lane
profile preview, validation, Save/Cancel, and backend persistence. Workouts also carry
persisted classification metadata (category, difficulty, description) editable in the
creator — see 4.6 — and the seeded library now ships a researched 38-preset catalog
with FTP-aware, stricter effective difficulty labels. Edge-drag duration resize,
undo/redo, repeat groups and generators remain proposed below.

### 4.1 Goals

- Make workout authoring visual, fast, and fun, while keeping precision and accessibility.
- Support both quick edits (duplicate preset, tweak 2 numbers) and complex interval designs.
- Keep backend-owned library as the source of truth; renderer is an editor client.

### 4.2 Proposed workspace layout

```
┌────────────────────────────────────────────────────────────────────┐
│ Workout name                      [Undo] [Redo]   [Cancel] [Save]  │
├───────────────────────────────────────────────┬────────────────────┤
│  Power profile timeline (blocks)              │  Inspector         │
│  ┌────┐   ┌──────────┐        ┌────┐          │  Selected step     │
│  │Warm│   │Threshold │        │Cool│          │  Label / duration  │
│  └────┘   └──────────┘        └────┘          │  Power start→end   │
│            ▲ drag edges = duration            │  Cadence target    │
│            ▲ drag block = reorder             │  Ramp toggle       │
│  Cadence lane (optional target chips)         │  Duplicate / Delete│
├───────────────────────────────────────────────┴────────────────────┤
│  Totals: 32:00 · 5 steps · peak 200 W · avg power · work kJ       │
│  Mini summary strip / validation messages inline                   │
└────────────────────────────────────────────────────────────────────┘
```

### 4.3 Interaction model [Proposed]

| Action | Result |
|---|---|
| Click a block | Select it; inspector shows editable fields; timeline highlights |
| Drag block edges | Change duration with snap (e.g. 5 s); live totals update |
| Drag block horizontally | Reorder steps / adjust boundary |
| Drag block vertically (or handles) | Set power height; for ramp steps move start/end endpoints |
| Toggle ramp | Flat ↔ ramp; end starts equal to start; handles appear |
| Double-click label / block | Quick inline rename / numeric edit |
| `+` on a boundary or toolbar | Insert a new step after selection (or append) |
| `Duplicate` / `Delete` | Copy selected step after itself / remove with undo |
| Undo / Redo | Restore structural + numeric edits (`Cmd/Ctrl+Z`, `Shift+Cmd/Ctrl+Z`) |
| Zoom / fit | Zoom timeline to time ranges; Fit shows whole workout |
| Keyboard / inspector | Every drag operation has a numeric field equivalent |

**Details**

- Timeline X axis proportional to duration; Y axis power scaled relative to peak; blocks
  use the shared effort palette so the editor matches Ride/HUD colors.
- Inspector is the source of truth for exact values; dragging is a fast affordance over
  the same validated model.
- Live preview strip mirrors the Ride profile (labels, power/cadence/time labels).
- Validation: step count, duration ≥ 1 s, sane power/cadence ranges, label lengths;
  errors inline next to offending rows/blocks with Save disabled until fixed.
- Keyboard shortcuts + accessibility: visible focus, numeric inputs, keyboard
  reordering, no drag-only capability.
- Draft state local to the editor; Save commits to backend (new id for create, existing
  id for update). Presets remain read-only; Duplicate creates a custom copy.
- Future authoring inputs: templates, copy/paste steps, multi-select, repeat groups,
  ramp shape (linear vs ease), HR-zone or %FTP targets, warm-up/cool-down generators.
  Mark these **Proposed / Decision needed** before adding protocol fields.

### 4.4 Builder flow

```
Library ──► New / Duplicate / Edit
            │
            ▼
     Interactive builder ──(unsaved changes)──► Confirm discard/cancel
            │ Save (valid)
            ▼
     Backend library CRUD → library updates on all clients
            │
            └─► Start workout (optional shortcut from editor/save toast)
```

### 4.5 Phased delivery

1. **Phase 1 — Visual inline editor:** upgrade current row editor with live profile,
   validation, duplicate/delete/reorder, numeric inspector.
2. **Phase 2 — Direct manipulation:** draggable blocks/handles, zoom, undo/redo, snaps.
3. **Phase 3 — Authoring depth:** templates/duplicate presets, groups/repeats, generators,
   richer targets (requires protocol + backend runner changes).

### 4.6 Classification metadata & seeded preset catalog [Implemented]

**Status (2026-12-25):** workout classification is persisted end-to-end (core types +
protocol tail fields, server validation/store, library UI and creator).

**Metadata fields**

| Field | Values | Default when absent/unknown | Where set |
|---|---|---|---|
| `category` | Custom, Base / Endurance, Recovery, Tempo, Sweet Spot, Threshold, VO2 Max, Sprint / Anaerobic, Climb / Gradient, Mixed / Race, Warm-up / Opener | Custom (`0`, internal id `general`) | Seeded presets; creator **Category** select; wire `SAVE_WORKOUT` trailing byte |
| `difficulty` | Easy, Moderate, Hard, Extreme (ranks 1–4) | Moderate (`1`) | Seeded presets (matched to the 200 W reference label); stored intent/fallback on custom workouts; derived from steps + FTP on Save via `withDerivedDifficulty`; wire trailing byte |
| `description` | Short focus/outcome text, max 160 UTF-8 bytes, no `|`/newlines | empty string | Seeded presets; creator **Focus / description** input |

- **Persistence:** `~/.caferide/workouts` writes `W|<id>|<name>|<category>|<difficulty>|<description>`;
  older `W|<id>|<name>` files and legacy `S` step rows load with safe defaults; old
  readers ignore the extra `W` fields. The displayed difficulty is **not** read blindly
  from this field: it is computed from the steps + rider FTP (stored difficulty is the
  fallback when there are no timed steps).
- **Wire:** `SAVE_WORKOUT` appends `category:u8, difficulty:u8, description_str` only
  when non-default (legacy frames stay byte-identical); `WORKOUT_LIST` appends an
  additive `meta_count:u8` + per-workout metadata block after the step records so older
  decoders ignore it and newer decoders default legacy frames. See `docs/protocol.md`.
  The wire/store layout is unchanged by FTP-aware difficulty.
- **Library Explorer helpers:** pure helpers in
  `screens/workouts/workout-filters.ts` (`workoutDurationS`, `durationBucketFor`,
  `workoutMatchesFilters`, `filterWorkouts`, `difficultyFacetCounts`, `groupWorkouts`,
  `groupWorkoutsBySubcategory`, `activeFilterCount`, `clearWorkoutFilters`) cover
  difficulty/time filtering, duration buckets and taxonomy grouping.
  `workoutMatchesFilters`, `filterWorkouts` and `difficultyFacetCounts` take an optional
  `ftpW` (default `DEFAULT_RIDER_FTP_W = 200`, clamped 50–600) and match/count using
  **effective** difficulty (`effectiveWorkoutDifficulty(workout, ftpW)`), never raw
  `meta.difficulty`; `difficultyFacetCounts` respects duration and ignores the active
  difficulty. Time buckets: ≤ 20 min (≤ 1200 s), 20–40 min (> 1200–2400 s), 40–60 min
  (> 2400–3600 s), 60+ min (> 3600 s). `screens/workouts/workout-explorer.ts`
  (`createDefaultExplorerState`, `searchTokens`, `workoutMatchesSearch`,
  `selectWorkoutExplorer`) owns the Explorer state (`query`, `sectionId`, difficulty/time
  filters). Search tokenizes query and document into lowercase letter/digit words and
  requires every query token to prefix-match a word in the workout's name/id,
  description, category label, section label, effective difficulty label, preset/custom
  tag, duration clock or ERG/SIM/mixed mode words; punctuation-only queries count as no
  search. `selectWorkoutExplorer` returns every category and all 15 sections in catalog
  order with counts (empty rows stay visible), computes sidebar counts from search +
  difficulty + time, difficulty-option counts from search + time (ignoring difficulty),
  resolves the effective selection with the fallback rules above and returns the
  section's matching workouts plus totals (`total`, `shown`, `activeFilters`,
  `hasQuery`, `difficultyCounts`, `difficultyAllCount`, `ftpW`). `groupWorkouts` /
  `groupWorkoutsBySubcategory` attach ordered non-empty `subgroups` using
  `workoutSubcategory` from `packages/core/src/workout-subcategories.ts`
  (`WORKOUT_SUBCATEGORIES`, `PRESET_SUBCATEGORY_IDS`, `subcategoryInfo`,
  `subcategoriesForCategory`); the taxonomy is 15 sections with at most two per
  category. The previous top-of-page chip filter rows and one-open-section accordion
  helpers were removed.
- **Creator UX:** a metadata row under the name/summary holds the Category select, an
  auto-derived **Difficulty (auto)** readout and the Focus / description input. The
  readout (badge + `% FTP avg · IF · Peak % FTP`, with the full summary in its tooltip)
  updates live as steps change and whenever FTP changes; the free-form difficulty
  selector was removed so labels cannot be misassigned. On Save, `withDerivedDifficulty`
  writes the derived tier into the stored `difficulty` field at the current FTP (with no
  timed steps the validated fallback is kept). Category/difficulty/description are
  validated deterministically in `workout-draft.ts` and again in the backend.

**FTP-aware effective difficulty model (`packages/core/src/workout-effort.ts`)**

The user complaint was that labels were assigned too generously and ignored the rider.
`workoutEffort(workout, ftpW)` computes (pure, tested in
`tests/app/workout-effort.test.ts`):

| Metric | Definition |
|---|---|
| `durationS` | Sum of positive, finite step durations |
| `averageIntensity` | Duration-weighted average of each step's midpoint intensity as a fraction of FTP |
| `intensity` (IF-like) | 4th root of the duration-weighted 4th-power mean step intensity (ramps integrated analytically) |
| `peakIntensity` | Highest endpoint intensity across ERG targets / estimated SIM grades |
| `stressScore` (Load) | `(durationS / 3600) × intensity² × 100` — a TSS-like workload score |
| `difficulty` | Effective `WORKOUT_DIFFICULTY_*` tier from the mapping below |
| `source` | `"steps"` when computed from timed targets, `"metadata"` fallback otherwise |

- **ERG steps:** intensity = target watts ÷ rider FTP (default 200 W, clamped 50–600 W
  like the preference). For a ramp `a → b` the time-weighted average is `(a + b) / 2`
  and the 4th-power mean is `(a⁴ + a³b + a²b² + ab³ + b⁴) / 5`. Higher FTP lowers every
  ERG intensity/load (labels soften); lower FTP raises them (labels harden).
- **SIM steps:** no power target exists, so effort is estimated from grade severity:
  `clamp(58 + 7.5 × gradePct, 30, 180)` % of FTP (0% ≈ 58%, +1% ≈ 65.5%, +4% ≈ 88%,
  +8% ≈ 118%, +10% ≈ 133%; steep descents clamp to 30%). Ramps use both grade
  endpoints. SIM-only sessions are therefore grade/duration-driven and do **not** shift
  with FTP preference (documented limitation until more personalization/tracking lands).
- **Mixed workouts:** ERG and SIM steps are combined by time with the same weighting.
- **Zero/invalid rows:** zero, negative or non-finite durations are ignored; negative
  or non-finite powers clamp to 0. A workout with no timed steps falls back to the
  stored/normalized `difficulty` metadata (`source: "metadata"`, summary
  `Hard · saved difficulty (no timed steps)`), so legacy/custom payloads stay safe.
- **Tier mapping (stricter than the old static labels):**
  1. **Extreme** when (`stress ≥ 90` and `intensity ≥ 0.85`) or (`intensity ≥ 1.0` and
     `stress ≥ 75`);
  2. else **Hard** when `stress ≥ 40` or (`peak ≥ 1.0` and `stress ≥ 25`);
  3. else **Moderate** when `stress ≥ 15` or (`peak ≥ 0.85` and `stress ≥ 8`);
  4. else **Easy**.

  Rationale: load (`stress`) scales with duration × intensity², so a 30-minute Zone 2
  spin stays Moderate while a 60-minute Zone 2 ride (≈53 load) is Hard; a very long
  low-intensity ride stays Hard because stress-driven Extreme also requires IF ≥ 0.85.
  Threshold / sweet spot sessions land Hard, a classic VO2 5×4 (IF ≈ 1.03, load ≈ 83)
  and anaerobic 8×1 are Extreme, while a short race-day opener (peak 130% FTP, load ≈ 18)
  stays Moderate. Changing FTP moves the same fixed-watt workout across tiers (2×10
  threshold: Extreme at 150 W, Hard at 200 W, Moderate at 250 W). Thresholds are exported
  as `WORKOUT_EFFORT_CALIBRATION`.

| FTP | Easy | Moderate | Hard | Extreme |
|---:|---:|---:|---:|---:|
| 150 W | 2 | 5 | 5 | 26 |
| 200 W (default) | 3 | 6 | 26 | 3 |
| 250 W | 3 | 15 | 19 | 1 |

(Distribution across the 38 seeded presets; the catalog is deliberately stricter at the
200 W reference and softens for stronger riders.)

**Seed version 4 migration:**

- The store header is now `V|4` (`kWorkoutSeedVersion = 4`) and every preset in
  `server/src/workout_store.cpp` carries `introduced_version` (`1` starter, `2` first
  expanded catalog, `3` variety catalog, `4` gradient climbs).
- On load, migration only appends catalog entries with `introduced_version > seedVersion`
  (file without `V` = v1): **v1 files** gain v2 + v3 + v4 presets while keeping legacy
  v1 preset steps/names, filling missing classification metadata on untouched legacy
  rows and never resurrecting deleted legacy presets; **v2 files** gain v3 + v4 presets;
  **v3 files** gain only the five v4 gradient presets — previously deleted presets stay
  deleted and edited preset names/steps/metadata plus custom workouts are preserved;
  **v4 files** are never re-seeded. After migration `V|4` is saved, so later deletions
  stick.

**Seeded sample catalog (default 200 W FTP, fixed watts, `preset-*` ids, seed v4 = 38 presets)**

Researched against standard cycling workout structures: sweet-spot blocks (2–4 × 8–15
min just below FTP), classic threshold intervals (2–3 × 8–20 min at FTP), over-unders
(above/below FTP alternations and sweet-spot over-unders), VO2 max sets (30/15
short-short, 40/20 micro-intervals and 4–5 min efforts), neuromuscular sprints (10–15 s
with full recovery), anaerobic repeats and microbursts, plus cadence drills, endurance/
tempo progressions, threshold and sweet-spot staircases/ramps and SIM-gradient climbing
sessions (including a mountain up-and-down and a mixed ERG+SIM low-cadence grind).
Difficulty below is the stored metadata, matched to the effective tier at the 200 W
reference FTP.

| Preset ID | Name | Category | Difficulty | Duration | Steps | Target type & structure |
|---|---|---|---|---|---:|---|
| `preset-warmup` | Warm Up | Warm-up / Opener | Easy | 5:00 | 2 | ERG · 75 W easy spin → 75–150 W build |
| `preset-opener` | Race Day Opener | Warm-up / Opener | Moderate | 18:30 | 7 | ERG · warm-up, 2 min @ 175 W, 2 min @ 200 W, 30 s surge @ 260 W |
| `preset-recovery` | Active Recovery Spin | Recovery | Easy | 20:00 | 3 | ERG · 80–110 W easy spin ramps |
| `preset-endurance` | Zone 2 Endurance | Base / Endurance | Hard | 64:00 | 5 | ERG · 140–145 W endurance with a 10 min cadence lift |
| `preset-long-ride` | Long Ride 90 | Base / Endurance | Hard | 90:00 | 6 | ERG · 145 W endurance, 10 min @ 165 W tempo, 150–160 W build |
| `preset-tempo` | Tempo Cruise | Tempo | Hard | 46:00 | 7 | ERG · 3 × 10 min @ 170 W |
| `preset-sweetspot` | Sweet Spot | Sweet Spot | Hard | 42:00 | 8 | ERG · 3 × 8 min @ 175 W |
| `preset-threshold` | 2x10 Threshold | Threshold | Hard | 32:00 | 5 | ERG · 2 × 10 min @ 200 W |
| `preset-overunders` | Over-Under Threshold | Threshold | Hard | 52:00 | 28 | ERG · 3 × 4 × (1 min @ 215 W / 2 min @ 185 W) |
| `preset-ftp-builder` | FTP Builder 3x12 | Threshold | Hard | 56:00 | 7 | ERG · 3 × 12 min @ 205 W |
| `preset-vo2-short` | VO2 Max 30/15s | VO2 Max | Hard | 33:00 | 45 | ERG · 2 × 10 × (30 s @ 260 W / 15 s @ 120 W) |
| `preset-vo2-long` | VO2 Max 5x4 | VO2 Max | Extreme | 47:00 | 12 | ERG · 5 × 4 min @ 250 W |
| `preset-sprint` | Sprint Starts 6x15s | Sprint / Anaerobic | Hard | 29:00 | 14 | ERG · 6 × 15 s @ 480 W with 2:45 recovery |
| `preset-anaerobic` | Anaerobic Power 8x1 | Sprint / Anaerobic | Extreme | 40:00 | 18 | ERG · 8 × 1 min @ 350 W with 2:30 recovery |
| `preset-rolling-hills` | Rolling Hills | Climb / Gradient | Moderate | 34:00 | 17 | SIM · 5 rolling ramps 0.5% ↔ 4.5% (peaks +4.50%) |
| `preset-alpine-climb` | Alpine Climb | Climb / Gradient | Extreme | 56:00 | 7 | SIM · 0% → +10.00% climb then descent to −4.00% |
| `preset-hill-repeats` | Hill Repeats | Climb / Gradient | Moderate | 18:30 | 8 | SIM · 3 × 90 s @ +5.00% → +8.00% with valley spins |
| `preset-mixed-race` | Mixed Race Sim | Mixed / Race | Hard | 37:30 | 9 | Mixed · ERG warm-up/surges/sprint finish + SIM rolling road, climb and descent |
| `preset-recovery-spin-10` | Ten-Minute Flush | Recovery | Easy | 10:00 | 3 | ERG · 80–100 W easy spin ramps (seed v3) |
| `preset-cadence-drills` | Cadence Drill Spin | Base / Endurance | Moderate | 45:00 | 18 | ERG · 4 × (3 min @ 140 W 102 rpm / 90 s easy / 3 min @ 150 W 72 rpm torque / 90 s easy) (v3) |
| `preset-progressive-long-ride` | Progressive Long Ride | Base / Endurance | Hard | 120:00 | 8 | ERG · 2 h: 145 W endurance → 160/166 W tempo blocks → 158–175 W build (v3) |
| `preset-tempo-surges` | Tempo With Surges | Tempo | Hard | 52:00 | 28 | ERG · 3 × 4 × (2:30 @ 168 W / 0:30 surge @ 215 W) (v3) |
| `preset-sweetspot-2x15` | Sweet Spot 2x15 | Sweet Spot | Hard | 44:00 | 5 | ERG · 2 × 15 min @ 175 W with 4 min recoveries (v3) |
| `preset-sweetspot-overunders` | Sweet Spot Over-Under | Sweet Spot | Hard | 43:00 | 22 | ERG · 3 × 3 × (2 min @ 190 W / 1 min @ 165 W) (v3) |
| `preset-sweetspot-staircase` | Sweet Spot Staircase | Sweet Spot | Hard | 41:00 | 11 | ERG · 5 × 5 min ascending 158 → 166 → 174 → 182 → 190 W with 90 s recoveries (v3) |
| `preset-threshold-2x20` | Threshold 2x20 | Threshold | Hard | 56:00 | 5 | ERG · 2 × 20 min @ 200–202 W with 5 min recovery (v3) |
| `preset-threshold-ramps` | Threshold Ramps | Threshold | Hard | 44:00 | 7 | ERG · ascending 185→215 W, descending 215→185 W, final 190→220 W ramp (v3) |
| `preset-vo2-4x4` | VO2 Max 4x4 | VO2 Max | Hard | 39:00 | 10 | ERG · 4 × 4 min @ 250 W with 3 min recoveries (v3) |
| `preset-vo2-40-20` | VO2 40/20 Micros | VO2 Max | Hard | 34:00 | 37 | ERG · 2 × 8 × (40 s @ 270 W / 20 s @ 110 W) (v3) |
| `preset-neuro-sprints` | Neuromuscular Sprints | Sprint / Anaerobic | Hard | 32:00 | 18 | ERG · 8 × 10 s @ 500 W with 2:20 full recovery (v3) |
| `preset-microbursts` | Microbursts 2x8 | Sprint / Anaerobic | Hard | 31:00 | 35 | ERG · 2 × 8 × (20 s @ 330 W / 40 s @ 120 W) with 3 min set recovery (v3) |
| `preset-mountain-updown` | Mountain Up & Down | Climb / Gradient | Hard | 59:00 | 7 | SIM · 0% → +10.00% climb, crest, descent to −5.00%, valley return (v3) |
| `preset-low-cadence-grind` | Low-Cadence Grind | Climb / Gradient | Hard | 46:00 | 11 | Mixed · 3 × (6 min ERG @ 175 W 55 rpm + 4 min SIM 4% → 7% + 2 min ERG easy spin) (v3) |
| `preset-twin-peaks` | Twin Peaks | Climb / Gradient | Hard | 57:00 | 9 | SIM · 0% → +9% climb, crest, descent to −4.5%, valley road, second climb +1% → +10%, descent to −4%, valley run-in (v4) |
| `preset-tempo-climbs-3x6` | Tempo Climbs 3x6 | Climb / Gradient | Moderate | 35:00 | 8 | SIM · 3 × (6 min tempo climb +3.5% → +5% / 3 min valley spin +0.5%) (v4) |
| `preset-rolling-descents` | Rolling Descents | Climb / Gradient | Moderate | 31:00 | 14 | SIM · 3 × (2 min kicker +2% → +5%, crest, 3 min descent to −5%, 2 min valley return), flat finish (v4) |
| `preset-staircase-summit` | Staircase Summit | Climb / Gradient | Hard | 47:00 | 13 | SIM · 5 × 5 min steps @ +2% / +4% / +6% / +8% / +10% with 1 min valley recoveries, crest, descent to −4% (v4) |
| `preset-power-climbs` | Power Climbs | Climb / Gradient | Hard | 50:30 | 17 | Mixed · 3 × (3 min SIM +3% → +6%, 3 min ERG 180 W @ 60 rpm, 2:30 SIM +5% → +8%, 3 min ERG 170 W, 2 min ERG easy spin) (v4) |

All 38 presets pass `validate_workout()` (≤ 100 steps, 1–3600 s steps, ≤ 48-byte names,
≤ 32-byte labels, 0–2000 W, cadence blank or 30–200 rpm, grades within ±20.00%),
keep the existing `preset-warmup`, `preset-threshold` and `preset-sweetspot` ids, and
cover 27 ERG-only, 8 SIM-only and 3 mixed ERG+SIM sessions spanning 5–120 minutes.

---

## 5. Windowed-mode companion experience

### 5.1 Problem

When the app is not fullscreen (e.g. 1280×800 or smaller, on a second monitor while
watching something else), much of the dashboard is empty background. The rider only has
numbers, no story of progress or reward. The **HUD** exists for floating over other apps,
but the main window itself should feel alive and motivating.

### 5.2 Principles

- **Glanceable and ambient** — readable at a glance, never obscures controls or requires
  interaction.
- **Progress you can feel** — show where you are in the workout and how far you've come,
  not just raw watts.
- **Cheap and smooth** — one lightweight canvas/DOM animation; pause when hidden; CSS
  tokens/theme-aware; honor `prefers-reduced-motion` and the manual **Reduce motion**
  override.
- **Derived, not required** — starts using live state already on the client (workout
  progress, samples, elapsed time); no backend dependency to feel alive.
- **Responsive** — scales from compact window to fullscreen using the same fluid layout;
  fullscreen can minimize distractions or promote the same canvas as ambient background.

### 5.3 Proposed: "Progress Companion" stage

In windowed mode, fill unused space below/around the main panels with a **Progress
Companion** visual area that adapts by state:

**During a workout**

- **Journey ribbon / route:** a stylized elevation/power ribbon matching the workout
  profile. A rider marker advances along it; completed portion is filled with effort
  colors and upcoming steps show labels. Works for Free Ride too (horizon/road marker).
- **Session progress ring/bar:** `step 3 / 8`, time remaining, whole-workout % and
  estimated finish time.
- **Milestone moments:** subtle animations/highlights for half-way, last interval,
  final 30 seconds, personal-best pace, workout complete.
- **Session "feel-good" stats:** work done (kJ), distance, time in zones, streak count,
  next milestone. Keep numbers secondary to countdown/targets already on screen.

**During Free Ride (idle / active)**

- Ambient terrain/road ribbon driven by speed/power, elapsed time, distance, and a
  personal goal bar ("ride 20 minutes" / weekly goal progress).
- **Concrete first sample:** see [5.6 Pixel Trail](#56-free-ride-sample-pixel-trail-endless-pixel-progress-proposed)
  for the endless 16-bit pixel-art journey prototype.

**After completion**

- Summary card with animated result (duration, distance, avg/normalized power, kcal,
  completion %), PR/achievement callouts, Repeat / Back to Home.

### 5.4 Windowed vs fullscreen behavior [Decision needed]

- Proposed default: **Windowed mode** shows the Progress Companion stage below/around
  the panels; **Fullscreen** treats the same stage as an optional ambient background or
  fewer decorations (focus mode). Minimum size shows a compact version (ring + progress
  bar) without hiding metrics/controls.
- Detect via Electron `isFullScreen()` IPC + viewport size/height breakpoints; works in
  plain browser dev too.

### 5.5 Entertainment/gamification backlog [Proposed]

- Virtual route/terrain per workout with checkpoints and a finish line.
- Streaks and weekly goal ring (feeds from progress storage below).
- Personal-best ghost marker/pace comparison during free ride.
- Zone colors pulsing with effort; subtle audio cues for interval boundaries (opt-in).
- Achievement toasts after milestone workouts (first 30-min ride, FTP intervals, etc.).
- Workout "narrative" cards: "Build · 3:00 · 75 → 150 W · 90 rpm".

**Non-goals for v1:** full 3D world, multiplayer, complex game economy. Start with a
clear, beautiful 2D progress stage that is easy to maintain inside the renderer.

### 5.6 Free Ride mode: "Pixel Trail" trails, elevation & Cade [Implemented — v1]

**Status update (2026-12-24):** Free Ride is now a **trail picker → finite route with
elevation profile, finish line and route-elevation GUI** instead of the earlier endless
biome loop. Neon Espresso is parked for a later neon pass; the golden-hour city routes
are **London Trail** (8 km) and **London** (20 km), riding the London biome under the
stable internal biome id `city`.

- **Trail catalog (`trails.json`) — data-driven maps for a future sandbox builder:**
  `clients/renderer/src/game/pixel-trail/trails.json` (schemaVersion 1) is the source of
  truth for every map/trail. Each entry stores `id`, `name`, `tagline`, `difficulty`
  (`Easy | Moderate | Hard | Extreme`), `biome` id, `distanceM`, `accent`,
  `estimatedMin`, an elevation `profile` (`climbM` + sine
  `waves[{ amplitudeM, cycles, phaseRad }]`, plus optional `flatStartM` /
  `transitionM` for a warm-up plateau that stays exactly 0 m / 0.0% grade before a
  smoothstep transition into the authored climb), ordered
  `sections[{ name, startPct, endPct }]`, and optional `streets`
  (`{ intervalM, offsetM, names[] }`) for real street-name blades on city routes.
  `trails.ts` validates the JSON, builds `elevationAt(m)` / `gradePctAt(m)` and derives
  `elevationGainM`, `maxGradePct`, and per-section gain/max/min grade so menu numbers
  always match the route. Editing or round-tripping this JSON is the intended
  integration point for a sandbox trail builder.
  - **Brew Bay** — 6.0 km · +36 m · 2.6% max · ends -0.9% · Easy · ~15 min
  - **London Trail** — 8.0 km · +45 m · 2.4% max · ends -1.4% · Moderate · ~20 min · streets every 200 m (Thames Embankment → Tower Bridge Climb → Westminster → St James's Park → Buckingham Finish; stable id `city-trail`)
  - **Pinewood Pump** — 9.0 km · +80 m · 3.5% max · ends flat · Moderate · ~22 min
  - **Aurora Ascent** — 12.0 km · +291 m · 8.1% max · ends +4.0% climb · Hard · ~42 min
  - **Brew Bay Grand Tour** — 15.0 km · +138 m · 3.2% max · ends -3.2% · Moderate · ~38 min
  - **London** — 20.0 km · +191 m · 4.1% max · ends +3.0% climb · Hard · ~50 min · streets every 250 m (Thames Quayside → Tower Bridge Mile → Westminster → Hyde Park Loop → Buckingham Finish; stable id `city-grand-tour`)
  - **Pinewood Ultra** — 24.0 km · +307 m · 5.0% max · Hard · ~61 min (downhill start → Lizard Hill → Pine Ridge descent → Treacherous Mountain finish)
  - **Aurora Long Night** — 30.0 km · +509 m · 5.8% max · Hard · ~89 min (lake flat → Whiteout Ridge rolling → Treacherous Summit finish)
  - **Toronto Waterfront** — 25.0 km · +47 m · 0.8% max · ends flat · Easy · ~63 min · streets every 200 m (Toronto grid)
  - **Lake Ontario Century** — 100.0 km · +250 m · 0.8% max · ends flat · Moderate · ~250 min · streets every 500 m (lakeshore grid)
  - **Vancouver Seawall** — 22.0 km · +249 m · 3.7% max · ends -3.6% · Moderate · ~55 min (downhill start → Prospect Point climb → False Creek descent) · streets every 200 m
  - **Sea to Sky Gran Fondo** — 40.0 km · +1,087 m · 8.1% max · ends flat · Hard · ~145 min (Lions Gate → Furry Creek climb → Stawamus Chief descent → Whistler Valley)
  - **Montreal Canal Run** — 18.0 km · +31 m · 0.7% max · ends flat · Easy · ~45 min · streets every 200 m
  - **Mount Royal Grind** — 12.0 km · +458 m · 8.1% max · ends -3.0% · Hard · ~53 min (climb to summit → Camillien Houde descent)
  - **Redwood Rail Trail** — 60.0 km · +38 m · 0.3% max · ends flat · Easy · ~150 min (forest rail-trail)
  - **Mount Neverest** — 20.0 km · +1,218 m · 13.7% max · ends +13.4% climb · **Extreme** · ~122 min (1.5 km flat `Base Camp Warm-up` then the brutal alpine mountain)
  - **Mount Sometimesest** — 16.0 km · +485 m · 6.0% max · ends +4.6% climb · **Hard** · ~50 min (1.5 km flat `Meadow Warm-up` then a forgiving alpine tour sharing the `alpine` biome)
  - **The Flatlands of Bore** — 100.0 km · +0 m · 0.0% max · completely flat (0.0% grade everywhere) · Moderate · ~250 min (dead-flat open prairie, ERG-friendly; no street grid)
- **Pre-ride trail picker (`screens/trail-picker.ts`, `styles/trail-picker.css`):**
  entering Free Ride from Home opens a full-viewport **"Choose a trail"** menu before the
  ride starts. Cards show a live pixel-art preview rendered from the real game renderer
  (`trail-preview.ts`), difficulty badge, estimated time, distance/climb/max grade in the
  rider's units, and the whole-route elevation profile with section ticks
  (`trail-profile.ts`). Choosing a card starts the ride; a Home button returns to the
  menu; the in-game `Trails` button returns to the picker mid-ride (and turns ERG
  off), first prompting Cancel / Exit without saving / End & Save when the ride has a
  savable capture; completed trails and empty/picker states return directly.
- **Finite route, finish line & completion:** each lap is a single trail, clamped at
  `trail.distanceM`; `worldInfo(trail, distanceM)` reports lap progress `p`,
  `remainingM`, next 1 km postcard/finish, elevation, grade, current section and next
  section. Reaching the end freezes the ride and shows a **TRAIL COMPLETE** card
  (distance, climbed elevation, session time, postcards) with **Loop forever** /
  **Ride again** / **Choose trail** / **Home**.
- **Infinite looping [implemented]:** a caption **LOOP: OFF/ON** toggle repeats any map
  endlessly. While enabled, `RideSession` wraps lap distance at the finish (carrying
  leftover distance into the next lap) without showing the completion overlay; the
  elevation panel shows `LAP n · progress / total`, bottom Distance and rewards
  (postcards, coffee beans, XP/Trail Pass levels, elapsed time) accumulate across laps,
  and `loopedWorldInfo` keeps lap-local elevation/grade/sections while cumulative
  rewards continue climbing. Turning Loop off makes the next finish show the summary;
  **Loop forever** on the completion overlay wraps the finished lap and resumes riding
  with loop enabled. Loop state resets on Ride again / choosing another trail; trainer
  simulation resumes at the new lap's grade.
- **In-game route elevation GUI:** a pixel-styled **elevation panel** sits bottom-left
  above the ERG pod: trail name, `progress / total` distance, live altitude above the
  trailhead (`▲ 142 M` / `▼ -3 M`, tooltip shows total route climb), the full-route
  elevation chart with a moving Cade marker/playhead (climbs amber, descents teal, flat
  neutral, section ticks, start/finish posts), current `CLIMB / DESCENT / FLAT` grade,
  and `NEXT: <section> IN <distance>` (or final-stretch countdown). Updates at HUD cadence
  (~12 Hz) and respects metric/imperial units.
- **World-anchored terrain that slides with the ride [implemented]:** the visible ground
  is derived from the route's elevation profile sampled across the viewport (every
  2 px, cached per trail, route ends extended linearly for finite routes/lap resets)
  and anchored to Cade at `ROAD_Y`; local visual slope still uses
  `terrainSlope(gradePct)` (`SLOPE_PER_PCT = 0.024`, clamped ±0.18 so steep 7.5%+
  mountain grades stay visibly pitched). Upcoming inclines and declines therefore
  **slide into view with the scrolling world** instead of the whole scene snapping to
  the rider's instantaneous grade — a real hill profile scrolls past under the bike.
  Cade leans to the local tangent of the visible terrain curve under the wheel; the
  far backdrop pitch follows the visible terrain's average slope with a distant-ground
  fill behind the curve. Ground strips, lane dashes, verges, coffee beans, props,
  landmark/zone/street signs and gates are all anchored to the terrain curve under
  their own x (wide props use the lowest point of their footprint so downhill edges
  never float), so static scenery stays grounded and no longer bobs with live grade
  changes while intentionally animated biome elements still animate. Zone-sign posts,
  board, warning glyphs and both text lines (as well as landmark/street signs) are
  drawn inside one fractional anchor frame, so sign art and lettering are rigidly
  locked and slide together at subpixel speed with no sign-vs-writing bounce on
  inclines or declines. Trail-picker thumbnails use the same renderer, so previews
  inherit the terrain shape too.
- **Zone naming & climb signs [implemented]:** every trail's sections are named zones
  fitted to its biome (e.g., London `Thames Quayside` / `Westminster` / `Buckingham
  Finish`; Brew `Saltwind Bluff` / `Ember Beach`; Pinewood `Lizard Hill` / `Treacherous
  Mountain`; Aurora `Whiteout Ridge` / `Treacherous Summit`; Toronto `Harbourfront` /
  `Distillery Loop`; Vancouver `Prospect Point` / `Coal Harbour`; Montreal `Peel Street
  Steps` / `Camillien Houde Descent`; Forest `Redwood Cathedral` / `Trestle Creek`;
  Alpine `Hairpin Hell` / `Summit Wall`; Flatlands `Bore Flats` / `The Longest Straight`).
  Each upcoming zone gets a roadside warning
  billboard a few metres before the gate: amber **CLIMB UP TO x%**, teal **DOWN TO x%**,
  or neutral **ZONE AHEAD** (mixed sections pick the dominant extreme), with the zone
  name large enough to read while approaching. Crossing a boundary still raises the
  `NOW ENTERING · <zone>` toast (with a `· CLIMB x%` hint on climbs). The pre-zone sign
  is planned purely in `scene-planner.ts` (`zoneSigns`) and painted with canvas text on
  the smooth scene.
- **Street-name blades & km markers [implemented]:** city routes carry a `streets` grid
  in `trails.json`; green/blue street-name blades (Toronto/Vancouver/London green,
  Montreal blue) are planned at exact intervals and ordered real street names (e.g.,
  Toronto Waterfront every 200 m: Bay St, Yonge St, Church St, Jarvis St…; Lake Ontario
  Century every 500 m: Lake Shore Blvd W, Royal York Rd, Kipling Ave, Hurontario St,
  Trafalgar Rd, Bronte Rd, Guelph Line, Niagara St; London Trail every 200 m: Victoria
  Embankment, Whitehall, The Mall, Strand, Fleet Street…; London every 250 m: Thames
  Embankment, Parliament St, Westminster Bridge, Pall Mall, Park Lane…; Montreal Canal
  Run every 200 m: Rue de la Commune, Rue Saint-Paul, Rue Peel, Rue Atwater…).
  Street blades draw on slim poles anchored to the terrain and glide at fractional
  pixels. The 1 km postcard landmark sign now also reads **KM n** so scale feels real
  on every map, including non-city forest and mountain routes. City-name gateway signs
  (**LONDON**, **TORONTO**, **VANCOUVER**, **MONTREAL**) use `placement: "start"` in each
  city's element catalog: they are excluded from the repeating scatter rotation and
  planned once just past the start line each lap (`START_PROP_M = 9`,
  `scene-planner.startProps`), so the city's name only appears at the start. London's
  gateway is element id `london-sign`; the city biome keeps the internal id `city` and
  the trails keep ids `city-trail` / `city-grand-tour` for save and lookup compatibility.
- **Scene stability & richer biomes [implemented]:** fixed flashing/repeating backdrop
  artefacts by making sky cloud layers, Brew sea glints, City bush/tree rows, Aurora ice
  glints/snow, Pinewood near-forest silhouettes and every new-biome skyline/landmark
  **world-indexed** (stable per-slot identity, no wrap/jump flashes). Elements now live
  in a per-biome data catalog (`elements: BiomeElement[]` with `id`, per-zone `weights`
  and `draw(ctx, x, base, variant, anim?)`), so each biome owns its own scenery list and
  new elements are added there; the scene planner reads `biome.propSpacing` (204–232)
  and a 12% gap chance to space elements out with more air between them. Trees were
  rebuilt as continuous connected silhouettes (overlapping crown tiers, visible
  branches and trunks, no air gaps) in pine, cedar, redwood, maple and alpine pines.
  Coffee-bean XP pickups are a crisp per-pixel **brown roasted bean** (dark outline,
  brown body, curved center crease, warm shoulder highlight, tiny road shadow) labelled
  **COFFEE BEANS** / `Coffee bean +25 XP`.
- **Dynamic scenery & animation architecture [implemented]:** every biome now mixes
  calm landmarks with living, time-animated scenery. `types.ts` adds `ElementAnim`
  (`{ t, scrollPx, reducedMotion }`), an optional 5th `anim` argument to
  `BiomeElement.draw` (existing 4-arg painters remain assignable and simply hold their
  rest pose) and optional `t` / `reducedMotion` arguments to `Biome.drawFar` (3-arg
  backdrops remain valid). `renderer.ts drawScene` builds one animation context and
  passes it to `drawFar` and — through `kit.ts drawBiomeProp` / `drawBiomeElement` —
  to every roadside element and gateway sign. `kit.ts` exports `animTime(anim)` (the
  elapsed time a painter should use: `0` when no context is supplied or when
  `reducedMotion` is true) and `effectiveAnim(anim)` (drops the context for
  reduced-motion riders, so elements never see a moving clock in that mode).
  Animations are pure functions of `t`, the stable per-slot variant and world-indexed
  slots — never `Math.random()`, never wall-clock time — and loop smoothly from their
  `t = 0` rest pose, which is also what static trail-picker previews and thumbnails
  render. Reduced-motion riders get the frozen rest pose for both elements and
  backdrops; pedal/wheel/world-scroll behaviour is unchanged.
  - **London backdrop:** four world-indexed skyline layers joined by **St Paul's
    Cathedral** dome, the slowly turning **London Eye** (time-driven rim capsules and
    spokes, one turn ≈ 45 s), **Elizabeth Tower / Big Ben** with a ticking minute and
    hour hand, and **Tower Bridge**; an embankment road in front of the near skyline
    carries time-driven **red double-deckers and black cabs** in world-indexed slots
    (with a jittered per-slot lane), plus pigeons.
  - **Animated roadside cast:** London double-decker (turning wheels, idle bob,
    headlight pulse, exhaust), black cab (wheels, pulsing TAXI lamp), Underground
    roundel (pulsing signal lamp), K6 phone box (breathing interior glow), King's Guard
    (marching in place, swaying bearskin plume), pigeon flock (pecking/flapping),
    Thames swan and sailing barge (bob, sway, fluttering pennant, wake), bus-stop flag
    (beacon pulse, lifting timetable corner) and street musician (strumming, nodding,
    rising notes). Every other biome adds its own dynamic cast — see the biome list
    below — and the flatlands wind turbine, grazing cow and tumbleweed also animate
    now. Tests in `tests/game/pixel-trail/biomes/dynamic-catalogs.test.ts` render every
    catalog through a recording canvas and assert per-biome additions are dynamic,
    deterministic, safe across variants and frozen under reduced motion; `kit.test.ts`
    covers `anim` forwarding, and trails/scene-planner tests cover the London naming,
    zones, street grid and `london-sign` gateway.
- **Grade-aware bean pickups [implemented]:** beans sit on a deterministic 20 m
  opportunity grid (`beans.ts`) whose spawn chance depends on local grade, section and
  difficulty — sparse on flats (~1 per 300+ m) and descents, dense strings on steep
  pitches and hard climbing sections (up to ~1 per 21 m, >10× the flat rate). The same
  schedule drives the drawn pickups (`scene-planner.planBeans`) and the banked bean
  count/XP (`worldInfo` / `loopedWorldInfo`), so what riders see matches what they earn,
  and the count accumulates across looped laps.
- **Grade-profile variety [implemented]:** routes no longer all finish on a climb. The
  catalog mixes flat cruisers (Toronto Waterfront, Montreal Canal Run, Lake Ontario
  Century, Redwood Rail Trail, max grade ≤0.8%), rolling/descending finishes (Brew Bay
  -0.9%, London Trail -1.4%, Brew Bay Grand Tour -3.2%, Vancouver Seawall -3.6%, Mount
  Royal Grind -3.0%, Sea to Sky flat valley run-in), mid-route hills with descents
  (Vancouver Prospect Point, Mount Royal), steep climbs (Aurora Ascent 8.1%, Sea to
  Sky 8.1%, Mount Royal Grind 8.1%) and summit finishes (London, Pinewood
  Ultra, Aurora Long Night, Mount Neverest, Mount Sometimesest). Mount Neverest is
  the dedicated Extreme mountain: 20 km, +1,218 m, 13.7% max, opening with a flat
  1.5 km Base Camp Warm-up before a smooth transition into 2–14% grades and a 13.4%
  summit wall finish. **Mount Sometimesest** is its friendlier alpine counterpart:
  16 km, +485 m, 6.0% max, 4.6% finishing climb and a flat 1.5 km Meadow Warm-up
  before gentle rolling climbs on the same alpine biome. **The Flatlands of Bore** is the opposite
  extreme: 100 km with `climbM: 0` and no waves, so `elevationAt` / `gradePctAt`
  are exactly 0 everywhere, every section reports 0 gain and 0.0% max/min, the
  profile chart draws a calm flat line, the HUD reads `FLAT 0.0%`, and all six
  zone signs are neutral `ZONE AHEAD` boards — a deliberately boring, steady
  ERG-friendly prairie century.
- **New city & nature biomes [implemented]:** **London** (rethemed from the old generic
  city: St Paul's dome, rotating London Eye, Big Ben with ticking hands, Tower Bridge,
  double-deckers + black cabs on the embankment, LONDON gateway sign, Tube roundel,
  red K6 phone box, King's Guard, pigeons, Thames swan + sailing barge, bus-stop flag,
  street saxophonist), **Toronto** (CN Tower, Rogers Centre dome, Lake Ontario + island
  ferry, TORONTO sign, red TTC streetcar, maple trees, brick rowhouses, raccoons with
  green bins, Canada goose family, street-hockey net, cyclist), **Vancouver** (North
  Shore snow peaks, Lions Gate Bridge, Canada Place sails, Science World dome, Seabus,
  totem pole, Inukshuk, Stanley Park, surfacing orcas, sea kayaker, harbour seal,
  floatplane), **Montreal** (Mount Royal + illuminated cross, Saint Joseph's Oratory,
  Biosphère dome, Old Port clock tower, Notre-Dame twin spires, exterior spiral-stair
  rowhouses, BAGEL shop, saxophonist, pigeon flock, calèche, park squirrel, river
  ferry), **Forest** (world-indexed giant redwoods and cedars with connected canopies,
  misty ridges, sun shafts, ferns, trestles, ranger cabin, deer, spotted owl, squirrel,
  pileated woodpecker, butterflies, drifting leaves/fireflies) and **Alpine** (jagged
  snow-capped peaks, glacial lake, cable car, weather hut, cairns, chevron switchback
  signs, snow poles, refuge hut, summit marker, mountain goat, golden eagle, carving
  skier, snow hare, fluttering route flags; plus sunny meadow wildflowers, wooden
  picnic tables, cozy timber chalets and a friendly waving marmot for base camps
  and gentler alpine tours).
- **Pop-out HUD incline is now real:** the dashboard pushes the current trail grade and
  trail id over IPC (`setHudIncline(pct, trailId)` → `hud:incline`), so the HUD's Incline
  tile and Cade cam tilt show the actual route grade and selected trail biome; the old
  rolling `inclinePercentAt` curve remains only as a fallback when no route data has been
  sent yet.

- **User preferences module [new]:** `clients/renderer/src/app/preferences.ts` owns the
  typed profile/preferences (`riderName`, `units`, `weightKg`, `ftpW`, `hudCadeCam`,
  `hudSize`, `hudNextSet`, `hudMetrics`, `hudGradientMap`, `trainerDifficultyPct`), validation/normalization, unit conversion
  helpers, change events and HUD sync. Settings edits apply live: the in-game telemetry
  HUD, workout metric cards and pop-out HUD switch to mph/mi when Imperial is chosen;
  HUD size and visibility options set root `data-size="compact|standard|large"` plus
  `hide-cade` / `hide-next` / `hide-metrics` / `hide-gradient-map` classes on the HUD,
  which reflows and re-syncs the Electron window height. Unknown HUD sizes normalize to
  `standard` and older saved prefs without the new fields load the defaults (next set,
  metrics and gradient map on).
- **Pixel Trail module:** `clients/renderer/src/game/pixel-trail/` (self-contained game section):
  - `pixel-trail.ts` — DOM/HUD controller, route elevation panel, trail start/finish,
    telemetry bridge, session lifecycle, RAF
  - `trails.json` / `trails.ts` — data-driven trail catalog + validated `Trail` objects
    (distance, elevation profile, derived stats, sections)
  - `trail-profile.ts` — reusable elevation-profile chart (picker cards + in-game panel)
  - `trail-preview.ts` — real-renderer pixel scene thumbnails for picker cards
  - `hud-scene.ts` — mini Cade cam for the pop-out HUD
  - `world.ts` — pacing/XP tunables, trail-aware `worldInfo(trail, distance)`,
    reward/milestone helpers, fallback incline curve
  - `renderer.ts` — side-scroller scene + shared sky/parallax/Cade sprite (480×270)
  - `feedback.ts` — shared metric-driven overlays (heart-rate vignette, zone colours)
  - `beans.ts` — deterministic grade-aware coffee-bean schedule + `beansBefore` /
    `beanSlotsInRange` / `beansPerLap` (shared by planner and reward math)
  - `biomes/` — one folder per biome (`brew-bay/`, `pinewood-pump/`, `city-trail/`,
    `aurora-ascent/`, `toronto/`, `vancouver/`, `montreal/`, `forest/`, `alpine/`,
    `flatlands/`; `neon-espresso/` parked for a later neon pass). Each folder holds `index.ts` (biome
    config: palette, pixel stamp, `streetSign`, `propSpacing`, `drawVerge`), `elements.ts`
    (element draw functions + `elements` catalog), `backdrop.ts` (`drawFar` and its far
    helpers) and optional `shared.ts` helpers. Shared drawing helpers live in `kit.ts`
    (`drawPixelWord`, `drawBuildingLayer`, `drawBirdFlock`, `drawBiomeProp`,
    `drawBiomeElement`, `animTime`, `effectiveAnim`); registry is `index.ts`.
    Renderer tests live in `clients/renderer/tests/` (mirroring `src/`, including
    per-biome `biomes/<biome>/catalog.test.ts` contract tests, `biomes/kit.test.ts`
    anim-forwarding tests and `biomes/dynamic-catalogs.test.ts`)
  - `types.ts` — shared types (`BiomeId`, `Difficulty`, `ElementAnim`, `BiomeElement`,
    `StreetGrid`, `Biome`, `Trail`, `TrailSection`, `VisualState`, `WorldInfo`)
  - `pixel.ts`, `index.ts`, `pixel-trail.css`
- **Background elements per trail [new]:** each biome has its own layered scenery and
  its own `elements` catalog, now with at least 14 elements per active biome and a
  non-building / animal / vehicle / living cast in every one (dynamic-animated items
  marked **•**): Brew Bay (archipelago haze, sea glints, lighthouse cottage + beam,
  freighter, sailboat, gulls, palms, beach shacks, rowboats, surfboard racks,
  sandcastles, ice-cream cart, lifeguard tower, **•** scuttling crab, **•** pecking +
  flapping gulls, **•** bouncing beach ball, **•** kite on a sand stake with
  fluttering tail, **•** beach dog wagging its tail); Pinewood Pump (snow ridge,
  valley forest band, continuous-crown pines, log cabins, fences, stumps, log piles,
  boulders, wildflowers, canoe rack, birdhouse, **•** grazing/alert deer + antlered
  stag, **•** nibbling rabbit, **•** drumming woodpecker on a snag, **•** butterflies
  over wildflowers, **•** flickering campfire with rising embers + smoke); **London**
  (4-layer golden-hour skyline with **•** St Paul's dome, **•** rotating London Eye,
  **•** Big Ben with ticking clock hands, **•** Tower Bridge, park shrubs + trees,
  **•** embankment double-deckers + black cabs, pigeons; brick café, lamps,
  townhouses, planters, newsstands, bike racks, flower stall, food cart, fountain,
  red pillar box, **•** red double-decker bus, **•** black cab, **•** Underground
  roundel, **•** red K6 phone box, **•** King's Guard sentry, **•** pigeon flock,
  **•** Thames swan, **•** Thames sailing barge, **•** bus-stop flag, **•** busking
  saxophonist/guitarist with drifting notes, plus the `london-sign` gateway);
  Aurora Ascent (aurora bands, far peak ridge, frozen lake band, drifting snow, summit
  marker, connected-crown snow pines, lodges, ice crystals, ice spires, snowmen, ski
  rack, **•** snowy owl, **•** arctic fox, **•** cross-country skier, **•** warm
  snow lantern); **Toronto** (CN Tower, Rogers Centre, Lake Ontario ferry, TORONTO
  sign, streetcar, maples, rowhouses, **•** raccoon raiding a green bin, **•** Canada
  goose family with goslings, **•** street-hockey net with sliding puck, **•**
  waterfront cyclist); **Vancouver** (North Shore peaks, Lions Gate, Canada Place,
  Science World, totem pole, Inukshuk, **•** surfacing orca pod with spout, **•** sea
  kayaker, **•** rock-hauling harbour seal, **•** taxiing floatplane); **Montreal**
  (Mount Royal cross, Oratory, Biosphère, clock tower, basilica spires, spiral-stair
  rowhouses, **•** jazz saxophonist with drifting notes, **•** pigeon flock, **•**
  horse-drawn calèche, **•** park squirrel (incl. black squirrel), **•** river shuttle
  ferry); **Forest** (giant redwoods, sun shafts, ferns, trestles, mushrooms, ranger
  hut, **•** deer + antlered stag, **•** spotted owl on a mossy stump, **•** Douglas
  squirrel, **•** pileated woodpecker, **•** butterflies, **•** drifting autumn
  leaves); **Alpine** (jagged peaks, glacial lake, cable car, cairns, chevron
  switchback signs, refuge hut, snow poles, **•** mountain goat on a ledge, **•**
  golden eagle stretching its wings, **•** carving skier with snow spray, **•** snow
  hare, **•** rippling route flags, plus sunny snow-melt wildflower meadows, wooden
  picnic tables, cozy timber chalets with flower boxes and a **•** friendly waving
  marmot); **Flatlands** (dead-straight prairie horizon, big
  calm six-band sky, three world-indexed patchwork field bands with crop rows, far
  windbreak hedgerow, grain elevators + farmsteads, water tower, slow-turning wind
  turbines, birds; 17 roadside elements — fence post, telephone pole, hay bale, grain
  silo, **•** farm windmill, farmhouse, red barn, scarecrow, **•** grazing cow (tail
  swish + head bob), wheat tuft, **•** tumbling tumbleweed, old pickup truck, **•**
  tractor with lugged wheels + driver, **•** nodding pumpjack, **•** crop-duster with
  shadow + spray, **•** farm dog, **•** fluttering laundry line — each with 4 variants
  and 5-zone weights; no street grid or gateway sign).
- **Placement (edge-to-edge Free Ride):** `RideScreen` owns both the trail picker and
  the game card. In Free Ride the screen becomes a fixed **full-viewport layer**:
  `trail-picking` shows the picker; choosing a trail swaps to the game, where the canvas
  covers the entire window/app area (no body padding, card chrome or scrollbars) and
  uses `object-fit: cover` with a 25% horizontal crop anchor so the rider stays in frame
  in tall windows. **Free Ride hides the external top bar**
  so the picker/game owns the whole view below the window chrome and replaces the
  previous ERG-panel + trail + metric-cards stack.
  - **Menu + pop-out HUD are inside the game frame:** a slim pixel menu bar at the top
    of the stage holds `‹ Home`, `Trails` (back to the picker), live connection status
    (dot + text), and the `Pop out HUD / Hide HUD` action (`PixelTrail.homeBtn`,
    `trailsBtn`, `hudSlot`, wired by `RideScreen`). Workouts keep the top-bar
    Home/status/HUD buttons.
  - **Screen-wide arcade theme [new]:** the rest of the dashboard (Home cards, Workouts
    library + editor, Settings sensor groups, active workout panel + metric cards, modal
    dialogs, and the pop-out HUD) shares the game's dark-navy / amber / teal / coral
    palette, pixel keycap buttons, hard offset shadows, square chips and monospace
    display labels (tokens in `styles/tokens.css` + `styles/base.css`).
  - **ERG pod is inside the game frame:** `PixelTrail.ergSlot` is a placeholder in the
    stage's bottom HUD; `RideScreen` appends `#erg` into that slot, so manual ERG toggle,
    slider and target render in pixel-styled chrome inside the stage. Its SIM status
    shows the backend-confirmed applied SIM grade (`SIM · +3.9%`) and appends
    `(N% difficulty)` when Settings → Ride trainer difficulty scales it away from the
    route grade. The slot is the designated mount point for future in-game workout
    controls too.
  - **External metric cards hidden in Free Ride:** the in-world telemetry bar is the
    single stats surface while riding free; the cards only appear for active/finished
    workouts, which still show the dedicated workout panel and hide the game stage.
  - `RideScreen.onShow/onHide` pause/resume the game loop; visibility is gated to the
    Ride screen and Free Ride mode.
- **Live data & route physics [implemented]:** Free Ride consumes `POWER`, `CADENCE`
  and `HEART_RATE` samples; speed and route progress are modelled from the rider's
  watts against resistance. Each ride starts from a standstill and integrates
  `advanceRideSpeed` (`world.ts`) in ≤20 ms substeps:
  - **Drive force** = `power × 0.97 / max(v, 1.2)` (97% drivetrain efficiency, thrust
    capped near zero speed so starts are finite).
  - **Resistance** = rolling (`m·g·0.005`) + gravity along the live trail grade
    (`m·g·sin(atan(grade/100))`) + aerodynamic drag (`0.5·1.225·0.35·v²`), with
    `m = rider weight (profile, live) + 8 kg bike`, speed capped at 16.7 m/s (~60 km/h).
  - **Result:** climbs slow the rider (e.g. 180 W @ 75 kg: ~31 km/h flat, ~15.5 km/h
    at +4%, ~23 km/h at 300 W on +4%), descents accelerate even while freewheeling
    (0 W on −4% ≈ 41 km/h), a heavier rider climbs slower and descends faster, and
    more watts always mean more speed. Trainer-reported `SPEED`/`DISTANCE` samples are
    ignored for the virtual trail, so route progress, postcard timing, section arches,
    finish time and displayed speed are all physically consistent with the grade.
  - **Physical trainer grade resistance (FTMS simulation mode) [implemented]:**
    while riding Free Ride with manual ERG off and no active workout, the live
    trail grade (`trail.gradePctAt(distanceM)`) is mirrored to the smart trainer
    through FTMS Set Indoor Bike Simulation Parameters (`0x11`), scaled by the
    persisted Settings → Ride **Trainer difficulty** percentage (50–150%, default
    100%), quantized to signed `0.01 %` steps and clamped to `±20 %` (`±2000`
    centi-percent) after scaling. Scaling applies only to the grade sent over
    `MSG_SET_TRAINER_SIM`: route/HUD grade, game physics, progress, distance and
    elevation, manual ERG and workout targets stay unscaled, and expected-grade
    confirmation/retry compares against the scaled grade actually sent. Wind
    and rolling/aero coefficients are fixed concrete constants, not dynamic:
    wind `0.000 m/s`, `Crr = 0.005` (encoded `50` → `0x32`) and `Cw = 0.21 kg/m`
    (encoded `21` → `0x15`); only grade changes. ERG and workouts always take
    priority: starting manual ERG or a workout cancels pending simulation sends
    so no late `0x11` can override ERG, and stopping manual ERG / returning from
    a workout re-enters simulation at the current trail grade. Renderer
    eligibility requires the Ride screen visible, a trail riding (not picker or
    finished overlay), WebSocket + sensor source connected, a controllable
    trainer (`controlState !== unavailable`; `AVAILABLE` is sufficient because
    the BLE worker requests control before writing `0x11`), `mode !== ERG`, and
    no active/paused/finished workout. Initial grades send immediately on trail
    start, returning from ERG, reconnect or control-state change; normal updates
    require a ≥ `0.1 %` grade delta and ≥ `500 ms` between sends (rapid grade
    changes coalesce to the latest value); while `TRAINER_STATE` has not yet
    confirmed `mode === SIM` with the current grade the renderer retries at
    ≤ `1 Hz` so transient BLE failures recover without flooding. Opening the
    trail picker, Home/leaving Ride or finishing a trail releases the trainer
    (`OFF`, `0x05 00 00`) and cancels pending frames; `Ride again` re-enters
    simulation for the new ride. Limitations: FTMS `0x11` carries no rider
    weight, so trainers use their own configured/default weight; `Crr`/wind are
    fixed and there is no weight compensation, wind or surface modelling in v1.
    Trainers that reject `0x11` (or lack FTMS feature bit 13) simply keep riding
    with the game's own physics; see
    [`plans/TRAINER_GRADE_RESISTANCE.md`](plans/TRAINER_GRADE_RESISTANCE.md)
    for the wire layout and real-hardware validation checklist.
  - If no `POWER` sample has arrived (e.g. cadence-only sensor), the old fallback
    speed estimate from cadence is used so the world still moves.
  **World scroll is driven by that ride speed at `28 px per meter`** (tuned in
  `world.ts`): ~233 px/s at 30 km/h, ~117 px/s at 15 km/h and ~350 px/s at 45 km/h, so
  every km/h change visibly changes the pace of the road, props, pickups and wind
  streaks, and coasting/stopping slows or freezes it with a slightly calmer, readable
  ride feel. **Pedal strokes are synced 1:1 with
  cadence** (one full crank
  revolution per pedal revolution; `PEDAL_ANIM_FACTOR = 2π` radians per crank
  revolution, cadence eased quickly at 10/s so the legs never lag the HUD number),
  and wheels spin in proportion to road speed. Legs, crank arms and wheels always
  animate while online — even under
  reduced motion (system `prefers-reduced-motion` or the manual **Reduce motion**
  override) — because they are direct effort feedback (reduced motion
  only strips decorative bob, dust, steam, wind lines and the HR vignette). Prop/bean/dash spacing was widened to keep composition
  readable at the faster scroll. Network/trainer disconnect freezes progression and
  shows a `WAITING FOR TRAINER…` overlay.
- **Smooth simulation & metric-driven feedback [new]:** raw sensor samples are eased
  (power, cadence, HR) each RAF frame; speed comes from the continuous physics
  integration above and the visual odometer advances from it every frame, so scroll,
  wheel/pedal animation, HUD numbers and progress bars glide instead of stepping at
  sample rate. Live metrics now drive the scene:
  - **Power → effort colour** (blue <100 W, teal <180 W, amber <260 W, coral above):
    power value/bar, road-dash glow, tire sparks and wind-streak tint follow it; ERG
    target shows as a tick on the power bar with an on-target glow (±12 W).
  - **Cadence → pedal rhythm & dust** (smoothed rpm drives crank/leg cadence 1:1,
    rider bob/sway and extra dust puffs at high cadence).
  - **Speed → scroll, wheel spin and wind speed-lines** (streaks are phase-driven by
    scroll distance so they rush faster as speed rises; coasting fast still feels quick).
  - **Heart rate → heart-zone colour, beating HUD heart icon** (`--beat-s` = 60/bpm) and
    a subtle pixel edge vignette pulsing in the HR zone colour on each beat; intensity
    scales with HR reserve. Reduced motion disables beat animation/vignette.
- **Coffee theme & Cade:** the rider is **Cade**, a little **coffee-cup mascot** with a
  handle and animated steam (`CHARACTER_NAME` in `world.ts`); golden pickups are coffee
  beans; the Trail Pass chip contains a pixel **coffee mug that fills with coffee as you
  progress toward the next level/reward** (and shows full steam near level-up). Biomes
  Brew Bay / Neon Espresso and café/lodge props carry the theme through the world. The
  app is still named **CafeRide** for now — Cade is the character name, and a future app
  rename to "Cade" remains possible.
- **In-world telemetry HUD [implemented]:** the stage shows live **Power, Heart Rate,
  Cadence, Speed, Distance and Grade** inside the game window as a larger pixel
  instrument bar (colour-coded values + mini progress bars) anchored bottom-center in a
  3-column HUD grid so it is exactly centered regardless of the ERG pod / postcard stack
  widths. Grade shows signed percent (`+3.9%`) with a center-origin mini bar (grows
  right/amber on climbs, left/blue on descents, neutral on flats). Distance bar tracks
  progress to the next postcard; stats update at ~12 Hz. External metric cards are hidden
  in Free Ride, so the game frame is self-contained.
- **Pop-out HUD "Cade live cam" + Incline [new]:** the HUD's metrics grid sits beside a
  192×88 pixel canvas (`hud-scene.ts`) that reuses Cade's side-view sprite over the
  current biome palette. Cade's crank/legs pedal 1:1 with live cadence (same animation
  clock as the main game), wheels spin and road dashes/wind streaks rush with live
  speed, and the whole road + rider tilt with the grade. A sixth **Incline** tile shows
  the signed grade (`+1.7 %`, amber on climbs, blue on descents). The grade and selected
  trail id now come from the active Free Ride route over IPC (`hud:incline`), so the HUD
  matches the game; `inclinePercentAt(distanceM)` is only a fallback when no route data
  has arrived yet (e.g. standalone HUD preview).
- **Pop-out HUD lifecycle & ride state [new]:** the dashboard now drives the HUD's ride
  state instead of leaving stale data on screen. On entering a trail it sends
  `setHudRideState({status:"riding", trailName, ...})`; while riding the progress line
  shows the ride's own elapsed time plus `free ride · <trail>` (never backend uptime).
  When the trail finishes it sends `status:"finished"` with final
  distance/climb/time/postcards, and the HUD replaces the progress line with a
  **TRAIL COMPLETE** card (`London Trail` + summary) while staying open until the rider
  picks another trail / goes Home, loops forever or rides again. Workouts follow the
  runner's own state: **WORKOUT COMPLETE** (workout name, total time, step count)
  replaces the progress line when `WORKOUT_STATUS_FINISHED`. The dashboard closes the
  pop-out HUD automatically when a workout is stopped/ends without finishing, when
  leaving the Ride screen, when returning to the trail picker, or when closing/leaving a
  Free Ride (Home, Trails, finish Home/Choose trail, screen dispose/reload); closing also
  stops the Free Ride loop/frame clock and sends hide + `setHudRideState(null)` +
  `setHudIncline(null, null)` unconditionally, so no late frame or cached snapshot can
  keep or replay a Free Ride session. When no ride/workout is active the HUD shows a
  neutral idle line (`0:00 ready`, `no trainer`, or the manual `ERG …` state) and never
  labels idle as `free ride`. Finishing a workout and pressing Repeat, or continuing a
  trail with `Ride again` / `Loop forever`, pushes riding state again and resumes the
  gradient map and live cam. Free Ride refreshes `setHudRideState` at HUD cadence while
  riding so the gradient map's rider marker moves live, and every new ride pushes its
  starting grade + trail id fresh (even on the same trail after a clear). Route/incline
  caches are cleared on picker/leave so workout HUDs never show stale trail grades;
  game-mode workouts push their chosen map + live grade (`setHudIncline`), classic
  workouts push a remembered (or deterministic fallback) trail biome so the Cade cam
  never always defaults to Brew Bay, and a workout taking over drops only the Free Ride
  ride-state channel without wiping that workout trail context. IPC channels:
  `hud:ride-state`, `hud:incline` (grade + trail id), plus existing `hud:preferences` /
  `hud:show` / `hud:hide`.
- **Pop-out HUD controls, prominence & customization [implemented]:** the HUD is now
  interactive for the active workout while keeping the rest of the surface draggable.
  Its pause/resume state is derived by the pure `app/hud-controls.ts` mapper, and
  target/next-set content reuses the shared `describeWorkoutStepTarget` /
  `formatStepTargetWithMode` helpers so mixed ERG/SIM steps and ramps match the ride
  views. Changes save through `updatePreferences` (`hud:preferences` JSON) and apply
  live; the HUD re-renders and shrink-wraps its Electron window to the new measured
  content height (preset widths 920/1120/1280 px for Compact/Standard/Large).

The HUD is a **wide, short cockpit strip** (not a tall stack): one row of five aligned
equal-height cards — Step & timer, combined **Target & Power**, compact Next set,
compact Gradient map, and a small Cade live cam card — above a full-width footer with six
compact metric tiles and the status chip. All cards share padding, 8px corner radius,
2px border, a 14px (Standard) header row (`height: --hud-head-h`) with uppercase
kickers/meta, and one type scale driven by `--hud-*` tokens per size. Hiding cards
reflows the single row (grow + max-width caps keep remaining cards proportional);
narrower displays wrap cards into centred rows.

| HUD control | Behavior |
|---|---|
| Pause / Resume button | Lives in the **Step & timer** card; calls `TelemetryClient.setWorkoutPaused` from the HUD window (`true` while running, `false` while user-paused); live label/`aria-pressed`; disabled while offline or a command is in flight; trainer auto-pause shows disabled **Waiting for trainer** (backend auto-resumes on reconnect); hidden once finished/idle |
| Step & timer card (`#hud-step-card`) | Header shows the step chip (`STEP 2/5`, effort color) and `PAUSED` badge when paused; body shows the step label, large remaining countdown, total elapsed, and the Pause/Resume button |
| Combined Target & Power card (`#hud-target-power`) | One shared card (accent effort left border) containing `#hud-target-card` (mode badge `ERG` / `SIM`, large live target `140 W` / `+4.2%`, ramp range `100 → 140 W` / `+2.0% → +6.5%` when different, guidance `On target` / `More power` / signed delta W / `Grade sim · power free`, cadence cue when set; screen-reader label mirrors target + guidance), `#hud-power-card` (live power watts, ±5 guidance, off/SIM states), and the `#hud-cadence-card` strip (live cadence rpm, target rpm, cadence guidance) |
| Next set card (`#hud-next`) | Compact equal-height card with `Next set` kicker + `in <time>`, next step label, step index/duration, ERG W or SIM grade/ramp target (+ cadence) or **Final step — finish strong**; hidden by **Next set** toggle |
| Gradient map (`#hud-gradient`) | Compact equal-height card: header (`Gradient map` kicker + title), meta line (step/time or climb/progress), and a crisp canvas 44/56/72 px high (Compact/Standard/Large): active workouts draw the mixed ERG power + SIM grade-ramp interval profile with current-step highlight and live step marker (`drawPowerProfile` compact mode); Free Ride draws the selected trail elevation profile with live rider marker (`drawElevationProfile`); hidden when idle/finished/unresolved, during a finished ride/workout, or when the **Gradient map** toggle is off; canvas `aria-label` summarizes progress/intervals. In Free Ride it widens into the main card beside the mini cam |
| Cade live cam (`#hud-cade-canvas`) | Small equal-height card (124/150/178 px wide for Compact/Standard/Large → ~104×48 / ~126×58 / ~150×69 px canvas) with a `Cade live` header + current biome tag; 192×88 logical pixel canvas scaled with `image-rendering: pixelated`: Cade pedals 1:1 with cadence, wheels/ground/wind follow speed, road + rider tilt with live grade, backdrop is a biome-specific mini-scene (Brew lighthouse/sea, London Eye/Big Ben/Tower Bridge, pine ridges, aurora curtains + peaks, Toronto CN Tower/Rogers Centre, Vancouver sails/Lions Gate, Mount Royal cross/Oratory, redwoods, alpine peaks, prairie silos/turbines) using the resolved trail biome with fallback never hard-coded to Brew Bay; he only pedals while a workout is running or a Free Ride is riding with sensors online — paused/finished workouts, finished/closed Free Rides and offline sensors freeze him (crank/wheels/scroll/scene time frozen, no dust/wind/effort streaks) and he resumes on resume / `Ride again` / `Loop forever` / new ride. **Hidden entirely during a No-nonsense/classic workout** (running, paused and completion state) and whenever the **Cade live cam** preference is off; it reappears for Free Ride, game-mode workouts and idle/other states when the preference is on. While hidden the card leaves the flex row (no empty gap), the Electron window shrink-wraps to the measured height and the Cade scene draw/animation is skipped |
| Footer metrics + status (`#hud-footer`, `#hud-progress`) | Six equal compact tiles (Power, HR, Cadence, Speed, Dist, Incline) sharing the card border/radius/background, plus the status chip (trainer dot, Free Ride elapsed, `ready`/`ERG n W`/`free ride · trail`) aligned to the same height; footer disappears when metrics are off and the status line is hidden (active/finished workout), pausing/finishing shows `PAUSED` or the **WORKOUT/TRAIL COMPLETE** card |
| Settings → Ride → Pop-out HUD | **HUD size** segmented control (`Compact` / `Standard` / `Large`), **HUD opacity** range slider (`60`–`100%`, 5% steps, default `100%`, live `<output>`/`aria-valuetext`, hint and 60/100 scale labels), **Auto-open when a ride starts** switch (default off) and **Click-through overlay** switch (default off, with hint explaining how to turn it off in Settings to regain control), plus **Gradient map**, **Cade live cam**, **Next set**, **Live metrics** toggles; all persisted in `caferide.preferences.v1` (`hudOpacityPct`, `hudAutoOpen`, `hudClickThrough`, …) and synced live to the open HUD over `hud:preferences` |
| Settings → Ride → Trainer difficulty | **Trainer difficulty** range slider (`50`–`150%`, 5% steps, default `100%`) with live percent `<output>`/`aria-valuetext`, hint and 50/100/150 labels; persisted as `trainerDifficultyPct` (backward-compatible 50..150 normalization) and applied live to an active Free Ride. Scales only the FTMS simulation grade sent by `TrainerClient` and clamps ±20% after scaling; route grade, HUD, physics, stats and ERG/workout targets stay unchanged |
| Settings → Ride → Display | **Keep display awake during rides** switch (default on; `preventSleepDuringRides`, strict boolean with legacy default on, persisted in `caferide.preferences.v1` and forwarded in the preferences JSON) with label/hint/ARIA; live changes apply mid-ride. Renderer reports active ride/workout (`power:ride-active`) to Electron main, whose `DisplaySleepController` starts at most one `powerSaveBlocker` `prevent-display-sleep` only while enabled **and** a Free Ride is riding or a workout is running/paused; released on finish/idle/leave, pref off, renderer reload/crash/close and quit, works with the HUD closed |
| Root layout hooks | `html` carries `--hud-opacity: 0.6..1` + `data-hud-opacity="60..100"` and `data-hud-click-through="on|off"` (`.hud` uses `opacity: var(--hud-opacity, 1)` while `html, body` stay transparent); `.hud[data-size]` (Compact 920px / Standard 1120px / Large 1280px target widths, scaled card padding, header height, type scale, canvas heights, cam width, metrics type), `.hud.hide-cade` (Cade-cam preference off **or** classic/No-nonsense workout active), `.hud.hide-next`, `.hud.hide-metrics`, `.hud.hide-gradient-map`; hidden cards drop out of the flex row (no holes) and remaining cards grow up to proportional max-widths; `@media (max-width: 560px)` stacks metrics 3×2; reduced motion (system `prefers-reduced-motion` or `html[data-motion="reduce"]` from Settings → Graphics → Motion) disables HUD transitions and freezes time-driven cam/backdrop motion |
| Electron window sizing & overlay | Pure `hud-layout.ts` owns presets (920×nominal 165 / 1120×195 / 1280×239 with all sections visible), visibility-aware height estimates, `HUD_WINDOW_MARGIN = 16`, work-area clamps (min 420×120, max height 640), first-pop-out top-right anchoring, restore-by-size, live preset resize, content-size fit and `parseHudPreferences` (including strict `clickThrough` comprehension). `hud-window.ts` uses these for creation, `applyPreset`, `setContentHeight` and `setClickThrough` (`setIgnoreMouseEvents`); `hud-session.ts` parses preferences, applies presets and click-through on `hud:show`/`hud:preferences` and new-window/reopen creation, caches bounds with their size, and replays snapshots; the renderer's `ResizeObserver` keeps `hud:height` in sync with measured content. `HudLauncher` auto-open runs from the pure `app/hud-auto-open.ts` session state machine (uses the same `showHud`/`showInactive` path, no focus steal) |
- **Pop-out HUD gradient map + biome Cade cam [implemented]:** pure selection/formatting
  lives in `app/hud-gradient.ts` (`resolveHudGradientMap` → `workout` / `route` / `none`)
  and `app/hud-biome.ts` (`resolveHudTrailId` / `resolveHudWorkoutTrailId`), with
  `hudGradientMap` (default `true`) normalized in preferences and rendered on the HUD as
  `#hud-gradient` with `hide-gradient-map` reflow. `hud-scene.ts` now paints distinct
  192×88 pixel backdrops per biome while keeping the Cade rider, sloped road, glints,
  aurora, clouds/stars and reduced-motion behaviour.
- **Pop-out HUD stops free riding when the ride ends [implemented]:** pure
  `app/hud-activity.ts` resolves the HUD activity phase (`workout-running/paused/
  finished`, `free-ride-riding/finished`, `idle`), whether Cade should pedal
  (`hudCadePedaling`: only online + running workout or riding Free Ride) and the
  progress line (`resolveHudProgressLine`: ride `elapsedS` while riding, `0:00` +
  neutral `ready` when idle — no backend `uptimeS` timer and no idle `free ride` label).
  The HUD frame loop freezes scene time/scroll, crank/wheel angles (`moving:false`, no
  dust/wind/effort streaks) whenever Cade is held, clears route incline/trail/scene
  state on `setHudRideState(null)` unless a workout owns the HUD, and `HudLauncher`
  hides + clears Free Ride HUD/incline/snapshot state on every close/leave/dispose.
  `PixelTrail.setActive(false)` stops the loop/frame clock, resets progress/loop/finish
  state and guards against late frames; new rides reset the cached incline/trail id so
  the same trail pushes fresh after a clear. Loop forever / LOOP: ON keep looping while
  the ride continues and resume the HUD live cam; closing it stops both.
- **Pop-out HUD hides Cade during No-nonsense workouts [implemented]:** pure
  `app/hud-activity.ts` adds `isHudClassicWorkoutContext` / `resolveHudCadeVisible`
  over the existing `hud:incline` signaling: classic/No-nonsense workouts push
  `setHudIncline(null, trailId)` (fallback biome, no route grade) while Free Ride
  and game-mode workouts push a finite grade (including `0.0%`) and route clear
  sends `(null, null)`. The HUD hides the Cade live cam card (`hidden` +
  `hide-cade` reflow) for the whole classic workout context — running, paused and
  completion — and whenever `hudCadeCam` is off, while showing it again for Free
  Ride, game-mode workouts and idle; mode transitions (including the same trail
  id) repaint immediately, snapshot replay keeps the cached classic payload, and
  `HudSession` hides the card on reopen for an active classic workout. The frame
  loop skips Cade scene animation/drawing while hidden, and the scheduled height
  sync shrink-wraps the Electron window without leaving an empty card. Tests:
  `tests/app/hud-activity.test.ts`, `tests/app/hud-cade-visibility.test.ts`.
- **Pop-out HUD card order: Next set before Gradient map [implemented]:** the DOM
  order in `screens/hud.ts` is now Step & timer / Target & Power → **Next set** →
  **Gradient map** → Cade live cam, so visual order, keyboard/screen-reader reading
  order and flex wrapping match left-to-right. Widths stay class/token driven
  (`.hud-next`, `.hud-gradient`), all visibility toggles (`hide-next`,
  `hide-gradient-map`, `hide-cade`) and `hud-layout.ts` height estimates are
  unchanged, and `tests/app/hud-cade-visibility.test.ts` asserts DOM order plus
  class-based CSS (no `nth-child` coupling).
- **Pop-out HUD overlay controls [implemented]:** `app/hud-overlay.ts` owns pure
  `hudOpacityPct` normalization (60..100, default 100) and
  `applyHudOverlayPreferences` (`--hud-opacity`, `data-hud-opacity`,
  `data-hud-click-through`), applied by Settings on the dashboard root and by
  `HudScreen.applyPreferences` on the HUD document from each `hud:preferences`
  payload. Opacity is CSS-based on `.hud` (body stays transparent; layout/height
  unchanged; cross-platform instead of Electron `setOpacity`). `app/hud-auto-open.ts`
  provides the pure session state machine plus `HudLauncher` wiring: Free Ride riding
  or a running/paused workout auto-opens once per session when `hudAutoOpen` is on
  (no focus steal through `showInactive`), manual hide suppresses reopening until a
  new session, and idle/finish resets. `hudClickThrough` is parsed in
  `hud-layout.ts` (`parseHudPreferences`) and applied by `HudSession` to
  `HudWindow.setClickThrough` (`setIgnoreMouseEvents`) on creation/reopen and live
  preference updates; it disables HUD dragging/clicks while active and is turned off
  in dashboard **Settings → Ride** to regain control (no separate lock-position
  toggle was added; click-through inherently locks interaction). Tests:
  `tests/app/hud-overlay.test.ts`, `tests/app/settings-hud-overlay.test.ts`,
  `tests/app/hud-auto-open.test.ts`, `tests/app/hud-session-click-through.test.ts`,
  plus updated `preferences`, `hud-layout`, `settings-graphics`, `hud-graphics`.
- **Camera / POV [implemented]:** the 16-bit side-scroller is the only ride view
  (rebuilt for the 480×270 frame; enlarged terrain backdrop and taller sky, same
  rider/biome art). The experimental third-person chase camera was retired after
  iteration — it never matched the side-scroller's readability. Trail-picker previews
  and the Home Trail Reel backdrop are rendered with the same side-view renderer, so
  thumbnails and the title-screen attract reel match play across every trail.
  Pacing/scroll speed is distance-driven.
  - **Pulled-back map camera:** foreground spacing/scroll use `VIEW_SCALE = 0.8`,
    Cade uses `RIDER_SCALE = 0.64`, and the road sits higher (`ROAD_Y = 188`) so the
    foreground/trail owns more of the frame and less is sky/backdrop. Roadside props are
    drawn larger than the rider for realistic scale (`PROP_SCALE_BY_BIOME`: city 1.35,
    brew 1.5, pine 1.6, aurora 1.65, neon 1.4) with a deterministic 0.9–1.12× per-slot
    size variation; beans use 0.9. HUD Cade cam keeps its own scale.
  - **Scenery as a map journey [implemented]:** roadside slots are jittered within
    `SCENERY_SPACING = 168` world px with 10% gaps so objects form varied clusters and
    open views instead of a metronome. Each route **section is a district** that themes
    its prop mix: City (Riverside park furniture/trees/houses → Bridge Rise railings +
    lamps → Old Town townhouses/cafés → Park Loop trees/benches → Home Stretch
    cafés/townhouses), Brew (Harbor shacks/rowboats → Lighthouse palms/umbrellas →
    Café Coast shacks → Sunset mix), Pinewood (Trailhead signposts/cabins/fences →
    Cabin Climb → Pine Ridge forest → Creek stumps → Pump Finish) and Aurora
    (Timberline lodges → Switchbacks → Frozen Lake crystals → Ridge cairns → Summit).
    New props add variety: park benches, riveted bridge rails, rowboats, rail fences,
    tree stumps and stone cairns; cafés vary awning colours. **In-world route markers**
    make progress tangible: a bunting start arch, a bunting district arch at every
    section boundary (plus a `NOW ENTERING · <section>` toast when crossed), a
    checkered finish gantry with road strip, and the 1 km postcard signs.
- **Pixel rider (side view):** rebuilt as a clearer cyclist sprite with outlined bike
  tubes, spoked wheels, shorts/legs/shoes, jersey stripes, and arm to the bar beneath the
  coffee-cup head.
- **Rendering/performance:** the game canvas keeps a **480×270 (16:9) logical space**
  but renders into a device-resolution backing store sized to its display box (`DPR ≤ 2`,
  capped at 2880px; `ResizeObserver`), with `image-rendering: auto` for 1:1 crispness —
  no nearest-neighbour block shimmer or fractional-transform blur. Scrolling props,
  beans, landmark and arches translate with subpixel precision; rotated/scaled sprites
  antialias at native resolution. HUD DOM updates at ~12 Hz; RAF animation stops when
  the screen is hidden or document hidden; honors `prefers-reduced-motion` and the manual
  **Reduce motion** override (reduced ambient animation/static stars/clouds/pedal bob);
  compact HUD below 760px viewport and stacked ERG/telemetry below 500px.
- **Progress state** is session-only client-side for now (not persisted; SQL progress
  layer below comes later).

**Creative direction**

A **16-bit style pixel-art journey** — gamey and stylized, explicitly not realistic.
The ride is a side-scrolling view with Cade pedaling while the pixel world rushes past;
live effort feeds the motion (speed →
scroll/wheel spin, cadence → 1:1 pedal animation, power/HR → zone colours and pulses).
Every Free Ride is now a **chosen finite trail** with its own scenery, distance and
elevation profile — there is no fail state and no steering requirement, but there is a
satisfying finish line, a completion summary, and a clear sense of where you are and
what climb or descent comes next.

**Placement in the Ride screen [current]**

The game card is the full-frame hero of Free Ride: the external top bar is hidden and
Home, status and HUD pop-out live in the in-frame menu bar above the 16:9 pixel stage
with caption strip underneath. The **ERG pod sits
inside the stage** (bottom-left) and the **in-world telemetry bar** sits bottom-center;
the external metric cards are hidden in Free Ride. It works windowed and fullscreen and
adapts to narrow windows (below 760px the ERG pod + telemetry share one bottom row; below
500px they stack). No-nonsense workouts keep the classic workout panel + metric cards; game-mode workouts
use the full-frame Pixel Trail stage with the workout overlay described below.

#### Game-mode workouts in the game stage [implemented]

Implemented flow: Start opens the accessible **No-nonsense or game mode?** dialog
(`workout-launch-dialog.ts`); choosing Game mode reveals a scrollable map picker with
live previews of all 18 routes, remembers the last mode/map in localStorage-safe prefs,
and routes the launch choice through `main.ts` → `RideScreen.setWorkoutLaunch`.
`workout-game-view.ts` takes over the full-viewport game frame (hiding the classic
panel/picker/metric cards/ERG pod) and renders the chosen map with the real
`drawScene`/`loopedWorldInfo` world while the backend runner owns ERG/SIM targets. The
overlay shows the workout name, step n/N and label, interval countdown + total
remaining, ERG watts or SIM grade target/ramp with live guidance, a mixed-mode workout
map/profile with progress marker, next-interval preview, Pause/Resume + Stop controls,
and live Power/HR/Cadence/Speed/Grade/Distance. The world freezes when paused/finished/
offline, loops the map seamlessly for long workouts, honours system reduced motion and
the manual **Reduce motion** override, and keeps the pop-out HUD slot working.
No-nonsense mode remains the existing `WorkoutRideView` unchanged.

- **Same model for presets and user-made workouts.** Workouts are edited in the Workouts
  screen and stored through the backend (`Workout` / `WorkoutStep`: label, durationS,
  start/end power, ramp, target cadence; up to 255 steps). Workout game mode reads runner
  state from `WorkoutState` (step index/count, label, step duration/remaining, target
  power/cadence, total elapsed/remaining) plus `workoutLibrary` for the profile and next
  step — never workout-name checks — so custom and preset workouts behave identically
  and survive arbitrary labels, durations and ramps. `RideScreen` already owns both the
  stage and the workout panel; the stage only needs to stay active during
  `WORKOUT_STATUS_RUNNING/PAUSED/FINISHED` instead of hiding.
- **Frame takeover.** During a workout the game stage becomes the ride surface: the
  separate workout panel and external metric cards are hidden, the existing ERG slot
  hosts workout controls (`Pause/Resume`, `Stop`, plus `Repeat` / `Back to Home` when
  complete), and the in-world telemetry bar stays (Power/HR/Cadence/Speed/Distance). The
  bottom HUD swaps Free Ride's Next-postcard/Postcards chips for workout chips: workout
  name + `Step n/N · label`, step countdown + total remaining, target power vs live
  power guidance (±5 W), cadence cue, and `Next: <step>` preview. Top chips show the
  workout name/step and a compact whole-workout power profile with the live marker
  instead of Trail Pass/postcards.
- **Workout → route mapping.** A workout is a finite, authored route: the stage scrolls
  deterministically from the runner's elapsed/remaining time (so ERG work still moves
  when trainer speed is 0), step boundaries become landmark checkpoints, effort/ramp
  steps shape terrain and sky tint (climbs/push sections uphill, recovery/rest steps
  descents or café stops with a different biome palette), and the final step ends at a
  finish-line landmark. Step labels written by the author (e.g. "Build · 3:00 · 75 → 150
  W") can surface as the next-step toast/sign. Biome is chosen per workout: curated
  presets can pin a theme; user-made workouts default to a deterministic biome from
  workout id/name (so each custom workout has a recognisable look) and later an optional
  "Route theme" picker in the workout editor (new optional `theme`/`biomeId` field on
  `Workout`, protocol addition) — purely cosmetic, never affects targets.
- **Pause / finish / rewards.** Trainer-loss or user pause freezes the world and shows a
  pixel paused overlay; completion shows a finish-line celebration + postcard/XP summary
  with `Repeat` / `Back to Home`. Postcards/XP earned during workouts carry the workout
  name into their hover details (5.7). As with Free Ride, progress stays session-only
  until the progress-storage layer exists.
- **Delivery status.** Slice 1 (game stage live during workouts with workout HUD +
  controls, optional per-launch map choice) is implemented as Game mode alongside the
  preserved No-nonsense panel. Time-driven workout routes/checkpoint signs and a
  per-workout biome in the builder remain optional future extensions.

**HUD overlays on the pixel stage [current]**

| Position | Content |
|---|---|
| Top in-frame menu bar | `‹ Home` · `Trails` · connection dot + status · `Pop out HUD / Hide HUD` |
| Top-left chip | Trail stamp icon · `CADE RIDES · <difficulty>` · trail name · coffee bean count |
| Top-center **elevation map** | Trail name · `LAP n · progress / total` when looping · `▲ current altitude` (tooltip: total climb) · full-route elevation chart with moving Cade marker · `CLIMB/DESCENT/FLAT <grade>` · `NEXT: <zone> IN <distance>` (final-stretch countdown at the end) |
| Top-right chip | `TRAIL PASS · LV n`, segmented XP bar, `NEXT: <cosmetic reward>`, coffee-mug progress meter |
| Bottom-left in-stage control | Manual **ERG pod**: ERG mode label, Start/Stop ERG toggle, target slider (`50–600 W`), live target readout, and status showing `ERG on · n W` or backend-confirmed `SIM · +x.x%` (with `(N% difficulty)` appended when trainer difficulty is not 100%) |
| Bottom-center | **In-world telemetry bar (large, exact-centered)**: Power, Heart, Cadence, Speed, Distance and **Grade** (`+3.9%` amber / `-2.4%` blue) with mini bars; grade bar grows from the center |
| Bottom-right stack | `RIDE POSTCARDS · <count>` with the last 5 collected trail stamps · directly underneath: `NEXT POSTCARD · <distance to next 1 km landmark>` |
| Caption strip | Legend (coffee beans, 1 km postcards, `FINISH AT <distance>`), `LOOP: OFF/ON` toggle, `TRAIL` progress bar |
| Pixel toast | Momentary milestone banner (`POSTCARD FOUND · LANDMARK #n · <trail>`) and zone entry (`NOW ENTERING · <zone> · CLIMB x%`) |
| Route signage | 1 km postcard boards labelled `KM n`, pre-zone warning billboards (CLIMB/DOWN/ZONE), and city street-name blades on the trail's real street grid |
| Finish overlay | `TRAIL COMPLETE` card: trail name/tagline, distance, climbed elevation, time, postcards, `Loop forever` / `Ride again` / `Choose trail` / `Home` |

**Inside the pixel canvas**

- Layered parallax pixel scene per trail: dithered sky bands, sun/moon/stars/aurora,
  two world-indexed cloud layers, far layered terrain/skyline (extra far ridges, islands,
  city landmarks), biome-catalog midground elements, scrolling trail, verge tufts,
  landmark `KM n` boards, zone warning billboards, street-name blades, brown coffee-bean
  XP pickups.
- Pixel cyclist Cade with rotating wheels, crank arms/pedals, legs synced 1:1 to
  cadence, torso bob/sway, dust puffs, effort speed lines at high power.
- **Ten biome themes, eighteen trails** (all maps can be looped endlessly; Neon Espresso
  parked for a later neon pass):

| Trail / biome | Distance · climb | Mood | Signature props & background |
|---|---|---|---|
| **Brew Bay** (`brew`) | 6.0 km · +36 m | Sunrise shoreline | Archipelago haze, sea glints, lighthouse cottage + beam, freighter + sailboat, gulls, palms, beach shacks, rowboats, surfboard racks, sandcastles; animated crab, gull pair/trio, bouncing beach ball, anchored kite, tail-wagging beach dog |
| **Brew Bay Grand Tour** (`brew`) | 15.0 km · +138 m | Longer coastal circuit | Harbor Reach → Saltwind Bluff → Ember Beach → Lighthouse Point (descending finish) |
| **London Trail** (`city`, id `city-trail`) | 8.0 km · +45 m | Golden-hour London | Thames Embankment → Tower Bridge Climb → Westminster → St James's Park → Buckingham Finish; 4-layer skyline with Big Ben, rotating London Eye, St Paul's + Tower Bridge, LONDON gateway sign, embankment buses/cabs, red double-decker bus, black cab, Underground roundel, red phone box, King's Guard, pigeons, Thames swan + barge, bus-stop flag, street musician; street blades every 200 m |
| **London** (`city`, id `city-grand-tour`) | 20.0 km · +191 m | Full London tour | Thames Quayside → Tower Bridge Mile → Westminster → Hyde Park Loop → Buckingham Finish (summit finish); street blades every 250 m |
| **Pinewood Pump** (`pine`) | 9.0 km · +80 m | Bright day forest | Snow ridge, valley mist, near forest band, continuous pines, log cabins, fences, log piles, boulders, wildflowers; animated deer/stag, rabbit, drumming woodpecker, butterflies, flickering campfire |
| **Pinewood Ultra** (`pine`) | 24.0 km · +307 m | Long forest epic | Downhill Timber Gate → Lizard Hill → Cabin Hollow → Pine Ridge descent → Treacherous Mountain |
| **Aurora Ascent** (`aurora`) | 12.0 km · +291 m | Night snowy peaks | Aurora bands, far ridge, frozen lake band, snow, summit marker, snow pines, lodges, ice spires; animated snowy owl, arctic fox, cross-country skier, glowing snow lantern, summit climb |
| **Aurora Long Night** (`aurora`) | 30.0 km · +509 m | All-night alpine marathon | Timberline Gate → Switchback Pass → Frozen Mirror Lake → Whiteout Ridge → Treacherous Summit |
| **Toronto Waterfront** (`toronto`) | 25.0 km · +47 m | Flat lakefront city | CN Tower, Rogers Centre, island ferry, TORONTO sign, TTC streetcar, maples, brick rowhouses; animated raccoon + green bin, Canada goose family, street-hockey net, cyclist; flat 0.8% max |
| **Lake Ontario Century** (`toronto`) | 100.0 km · +250 m | Lakeshore century | Toronto waterfront + Canadian lakefront towns; flat 0.8% max, 500 m street grid |
| **Vancouver Seawall** (`vancouver`) | 22.0 km · +249 m | Coastal mountains | North Shore peaks, Lions Gate, Canada Place sails, Science World, totem pole, Inukshuk, Seabus; animated surfacing orca pod, sea kayaker, harbour seal, floatplane |
| **Sea to Sky Gran Fondo** (`vancouver`) | 40.0 km · +1,087 m | Mountain gran fondo | Prospect/Furry Creek climbs to 8.1%, Stawamus Chief descent, Whistler Valley finish |
| **Montreal Canal Run** (`montreal`) | 18.0 km · +31 m | Flat canal city | Mount Royal cross, Oratory, Biosphère, clock tower, basilica spires, BAGEL shop, spiral-stair rowhouses; animated jazz saxophonist, pigeon flock, calèche, park squirrel, river ferry; flat 0.7% max |
| **Mount Royal Grind** (`montreal`) | 12.0 km · +458 m | Short steep climb | Plateau → Peel Street Steps → Mount Royal Summit → Camillien Houde descent → Outremont finish |
| **Redwood Rail Trail** (`forest`) | 60.0 km · +38 m | Giant redwood forest | World-indexed redwoods/cedars with connected crowns, sun shafts, ferns, trestles, ranger hut, fireflies; animated deer/stag, spotted owl, Douglas squirrel, pileated woodpecker, butterflies, drifting leaves; nearly flat 0.3% max |
| **Mount Neverest** (`alpine`) | 20.0 km · +1,218 m | Brutal alpine mountain (Extreme) | 1.5 km flat Base Camp Warm-up → smooth transition → 2–14% grade, 13.7% max; jagged snow peaks, glacial lake, cable car, chevron switchback signs, cairns, refuge hut; animated mountain goat, golden eagle, carving skier, snow hare, route flags, plus sunny wildflower meadows, picnic tables, cozy chalets and a friendly waving marmot |
| **Mount Sometimesest** (`alpine`) | 16.0 km · +485 m | Forgiving sunny alpine tour (Hard) | 1.5 km flat Meadow Warm-up → Wildflower Meadows → Marmot Ridge → Lake Overlook → Sunny Summit; same alpine peaks/glacier/cable-car vibe with gentler rolling 0–6% grades (6.0% max, +4.6% finish), sunny wildflower patches, picnic tables, cozy timber chalets, friendly marmot |
| **The Flatlands of Bore** (`flatlands`) | 100.0 km · +0 m | Dead-flat open prairie (steady ERG) | Huge calm sky + straight horizon, patchwork wheat fields, grain elevators/farmsteads, water tower, slow wind turbines, windbreak hedgerow, birds; fence posts, telephone poles, hay bales, grain silos, farm windmills, farmhouses, red barns, scarecrows, grazing cows, wheat tufts, tumbleweeds, old trucks; animated tractors, nodding pumpjacks, crop-duster with shadow + spray, farm dogs, fluttering laundry lines; 0.0% grade everywhere, no street grid |

**Trail progression, elevation & rewards**

- **Finite trails + endless loops:** each route is a fixed distance from `trails.json`
  (6–100 km, including flat 18/25/60/100 km cruisers, the completely flat 100 km
  prairie century, steep 8.1–13.7% climbs, and the alpine pair —
  Extreme Mount Neverest and gentler Mount Sometimesest, both with flat 1.5 km
  warm-ups) with its own elevation profile, finish character (climb,
  descent or flat) and named zones. Finish shows the TRAIL COMPLETE summary, or enable
  `LOOP` / choose `Loop forever` to ride any map lap after lap with cumulative rewards.
- **1 km postcards** — every 1,000 m (and the finish line, since distances are whole km)
  a roadside sign "completes", awarding that trail's biome stamp postcard, toast, and
  XP; the last 5 show on the stage while the count keeps rising.
- **Coffee beans (XP rewards)** — brown roasted coffee-bean pickups add +25 XP each.
  Pickups are **grade-aware**: rare on flats/descents, far denser on steep pitches and
  hard climbing sections (the same schedule drives pickups and banked beans/XP). Purely
  positive, no penalty for missing them, and rewards accumulate across looped laps.
- **Trail Pass** — infinite cosmetic level track: `XP = 0.1 × meters + 25 × beans`;
  level size 250 XP. Rewards: mint helmet, pixel bell, sunset jersey, golden tires, trail
  flag, city lights. Cosmetic only; no performance advantage.
- **Elevation feel:** the chosen trail's elevation profile drives the world-anchored
  terrain curve sliding through the game, Cade's lean to the local road tangent and
  far-backdrop pitch, the elevation panel altitude/marker/grade/next-section readout,
  and the pop-out HUD Incline tile + Cade tilt.
- **Ride lengths:** ~15 min (Brew Bay) to ~250 min (Lake Ontario Century and
  The Flatlands of Bore, both 100 km); riders wanting longer sessions can pick the
  40/60/100 km maps or loop any map endlessly. The Flatlands of Bore is the pure
  steady-state option: zero grade and zero climb for the whole 100 km, so riders
  chasing a fixed ERG wattage never have to shift effort for terrain.

**Visual / technical notes**

- The original prototype was a single dependency-free HTML file with a 480×148 low-res
  `<canvas>`; the production module now renders a 480×270 (16:9) low-res canvas scaled
  with `image-rendering: pixelated`, plus DOM overlay chips using a monospace pixel-style
  font and existing CafeRide palette colors/tokens.
- Scenes/props are deterministic from distance progress in the prototype (no image
  assets); production can keep procedural pixel art or swap in small sprite sheets.
- Performance budget: target ≤1 lightweight canvas animation at display refresh with DOM
  overlays updated ~10 Hz; pause when the window is hidden. For `prefers-reduced-motion`
  or the manual **Reduce motion** override, keep numerical progress/postcards but reduce
  scrolling/dust/aurora/cloud motion.
- **No backend dependency for v1:** elapsed time/distance/speed/current effort already
  arrive via telemetry, so milestones/Trail Pass can be computed client-side. To persist
  Trail Pass/postcards/beans across rides, later store them through the progress-storage
  layer in section 6 (ride summary stamps + profile XP/level/unlocks). Do not write a DB
  row on every bean.
- Once real ride recording exists, avoid double-counting time: derive visual progress
  from the active ride's distance/elapsed time (paused states freeze the world too).
- Tuning constants (1 km landmark, XP/level curve, bean spacing, visual scroll scale)
  stay in `world.ts`; per-trail distance, elevation profile, sections, difficulty and
  estimated time are data in `trails.json` so they can be edited without touching
  rendering code (or authored by the planned sandbox trail builder).

**Open questions for this sample** — see section 8; key representatives: world/theme
direction, passive vs active interactions, persistence of Trail Pass/postcards, pacing
for typical ride lengths, whether power/cadence map directly to visual speed/animation,
and fullscreen behavior.

### 5.7 Postcard collection, hover details & monthly achievements [Planned]

Adds lasting meaning to the postcards already earned every 1 km and the distance ridden
over time, leveraging the progress storage in section 6.

**Hoverable postcards (in-game HUD + collection)**

- Each postcard stamp in the Ride HUD (`RIDE POSTCARDS · n`) becomes hoverable/focusable
  (`title`/accessible custom tooltip initially). Hovering shows a compact pixel-styled
  card with:
  - biome stamp + name, landmark number (e.g. `Brew Bay · Landmark #4`),
  - distance/time reached (`4.0 km`, `~10:20`), date earned,
  - ride snapshot: duration, avg power, distance, and workout name if applicable.
- Clicking/pinning a postcard opens its detail in a future postcard album/history view.
- Accessible equivalents: keyboard focus and touch tap; not hover-only.
- v1 stamps are session-only; detail payloads become real once rides/postcards persist.

**Postcard collection**

- Every 1 km landmark (and biome completion) awards a postcard to the rider's collection.
- Album view grouped by month and biome; duplicates stack with counts; biome completion
  stamps are visually distinct; later: rare/foil variants for milestones.
- Postcards are the visual record of rides: each references the persisted ride so the
  detail can link into ride history.

**Achievements through postcards + monthly distance**

- **Postcard achievements:** first postcard, 10/25/50/100 lifetime postcards, collect all
  4 biome stamps in a calendar month, complete a full biome loop, postcard on a 60+ min
  ride, etc.
- **Monthly distance achievements:** e.g. 50 / 100 / 250 / 500 km in a calendar month,
  4 active weeks / ride streak, longest monthly ride, etc.
- **Monthly recap card:** "December: 142 km · 38 postcards · 4 biomes · 2 badges" with
  progress bars toward this month's distance/postcard goals; resets/archives monthly.
- **Rewards:** badge/stamp unlocks and cosmetic Trail Pass items (frames, helmets,
  trail flags); no performance advantages.
- **Time zone/period:** months computed in the rider's profile timezone (UTC fallback);
  achievements idempotent per user/month/key.

**Storage hooks (proposed additions to section 6 schema)**

- `postcards (id UUID, user_id, ride_id, biome, landmark_index INT, distance_m,
  earned_at TIMESTAMP, metadata JSONB)` — unique `(ride_id, landmark_index)`; local-first
  awards written when a ride is saved; hover/detail lookup by id.
- `achievements (user_id, key, period_key e.g. '2026-12', earned_at, progress JSONB)` —
  progress derived from `daily_progress` rollups + postcards/rides; no per-frame writes.
- Monthly aggregation view/query by `(user_id, date)` for totals/postcards; cached for
  the recap card when history grows.

**Delivery:** implement after ride/postcard persistence (Phase D); can show session
postcards as a preview/disabled detail state until then.

---

## 6. Progress tracking & storage

### 6.1 What to capture

**Per ride / workout session**

- Identity: ride UUID (client-generated for offline), user/profile id, workout id + a
  frozen snapshot of workout name/steps at start, source (mock/BLE), app version.
- Timing: started/ended timestamps, elapsed time, active/moving time, pause events,
  completion status (`active`, `completed`, `abandoned`).
- Performance: distance, avg/max power, normalized power (needs 1 Hz samples), avg HR
  and max HR, avg/max cadence, total work kJ, estimated kcal, target adherence/completion.
- Step summaries: per step planned vs actual duration, avg power, avg cadence, compliance.
- Time series: 1 Hz aggregated samples (`power, hr, cadence, speed, distance, target
  power`) for charts, analysis, PR curves, and future export; avoid storing 10 Hz raw data
  by default.

**Derived progress**

- Lifetime/weekly totals and streaks (active time, distance, workouts, TSS/work).
- Personal records: peak power for standard durations (e.g. 5 s, 1 min, 5 min, 20 min),
  longest ride, biggest climb-equivalent/work, etc.
- Goals (weekly minutes/distance/workouts) and progress toward them.
- Achievements/milestones and zone distribution.

**Definitions to lock before implementation**

- Average power over active time (exclude pauses), not elapsed wall-clock time.
- Normalized power from 1 Hz power (30 s rolling average → fourth power → mean → fourth
  root). Needs user FTP for TSS/IF; store FTP + weight in user settings/profile.
- Calories: default to mechanical work `kJ ≈ avg_work` unless HR-based estimate is
  explicitly modeled; label estimates clearly.
- Distance: integrate speed while sampling; mark as estimated when no speed source.

### 6.2 Storage architecture recommendation

**Recommendation: local-first SQLite now, PostgreSQL behind an API when accounts/cloud
sync arrive.** Do not point desktop clients directly at a shared Postgres server.

```
                 local device (offline-first)                 cloud (later)
BLE sensors → Session/RideRecorder → SQLite (WAL) ──outbox──► HTTPS API → PostgreSQL
                                         │                         │
                                         └─► UI history/progress   └─► accounts, sync,
                                                                      multi-device, social
```

- **Why not Postgres directly in the desktop app now?**
  - BLE/trainer sessions must work offline and start instantly.
  - Embedded local storage avoids running/holding a DB server on every user machine.
  - Direct client access to a central Postgres server would expose credentials and
    complicate auth/security.
- **Why SQLite now (not JSON files)?**
  - ACID transactions, safe crash recovery, indexes, aggregations for progress charts,
    migrations, single-file backup. Embedded in the C++ backend; zero ops.
  - Keeps SQL schema discipline from day one while avoiding server setup before accounts.
- **Migration path to Postgres:**
  - Keep domain model + repository interface in the backend; use portable SQL subset
    (UUID stored as TEXT/UUID, timestamps as UTC ISO or epoch ms, JSON stored as
    TEXT/JSONB, string status with CHECK instead of DB enums, migration scripts per
    dialect if needed).
  - When cloud accounts land: add an API service (auth, sync endpoints) with Postgres
    behind it; clients keep local SQLite and sync through an outbox. If CafeRide later
    becomes a hosted service, the same Postgres schema is the server of record.
  - If the product stays single-user local, SQLite is already sufficient forever.

**Implemented state (Steps 1–8, 2026-12-27):** Electron main owns the local SQLite store
(`~/.caferide/caferide.db`, schema v5: `activities`, `gear`, `rider_profiles`,
`friends_cache`, `friend_requests_cache`, `blocked_users_cache`, `leaderboard_cache`,
`social_cache_meta`, `sync_queue`, WAL) and the Supabase client; `activities`/`gear`/
profile+appearance sync through `sync_queue` with retry/backoff and deterministic merge
rules while signed in (rides, gear and profile upload/download, guest claim, account
isolation, LWW), and social lists/leaderboards are fetched via RPCs into the v5
account-scoped stale-while-revalidate cache. The renderer only talks to main through
typed IPC with no tokens or Supabase dependency. Saved appearance colours drive
Cade/bike rendering in Free Ride, game-mode workouts and the pop-out HUD. Friends,
friends-only leaderboards and privacy controls live in the top-level Friends screen. See
`docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17 for Step 1–8 architecture, limits and verification.

### 6.3 Draft relational schema (Postgres target)

> Draft for discussion; final DDL lives in versioned migrations. `JSONB` maps to `TEXT`
> JSON on SQLite. Use UUIDs for synced entities and `updated_at`/`deleted_at` for sync.

```
schema_migrations (version, applied_at)

-- Accounts (cloud; local single-user mode can use a fixed local user/profile)
users (
  id UUID PK,
  email TEXT UNIQUE,
  display_name TEXT,
  password_hash TEXT NULL,           -- or external auth provider id
  created_at TIMESTAMP, updated_at TIMESTAMP
)

user_profiles (
  user_id UUID PK REFERENCES users(id),
  ftp_w INT NULL, weight_kg REAL NULL,
  units TEXT, timezone TEXT, locale TEXT,
  hr_max INT NULL, hr_zones JSONB NULL,
  updated_at TIMESTAMP
)

user_settings (user_id PK, settings JSONB, updated_at)  -- optional prefs bucket

workouts (
  id UUID PK, user_id UUID NULL REFERENCES users(id),  -- NULL = bundled preset/global
  name TEXT NOT NULL, description TEXT NULL, tags TEXT[] / JSONB,
  created_at TIMESTAMP, updated_at TIMESTAMP, deleted_at TIMESTAMP NULL,
  revision INT NOT NULL DEFAULT 1,
  UNIQUE? no; presets identified by NULL user_id + stable id
)

workout_steps (
  workout_id UUID REFERENCES workouts(id) ON DELETE CASCADE,
  step_index INT NOT NULL,
  label TEXT NOT NULL,
  duration_s INT NOT NULL CHECK (duration_s > 0),
  start_power_w INT NOT NULL, end_power_w INT NOT NULL,
  target_cadence_rpm INT NOT NULL DEFAULT 0,
  PRIMARY KEY (workout_id, step_index)
)

rides (
  id UUID PK,                          -- client-generated, sync-safe
  user_id UUID NULL REFERENCES users(id),
  workout_id UUID NULL REFERENCES workouts(id),
  workout_name TEXT NULL,             -- frozen snapshot metadata
  workout_steps JSONB NULL,           -- frozen step definition at start
  status TEXT NOT NULL CHECK (status IN ('active','completed','abandoned')),
  started_at TIMESTAMP NOT NULL, ended_at TIMESTAMP NULL,
  elapsed_s INT, active_s INT, distance_m REAL,
  avg_power_w REAL, max_power_w INT, normalized_power_w REAL,
  avg_hr_bpm REAL, max_hr_bpm INT, avg_cadence_rpm REAL, max_cadence_rpm INT,
  work_kj REAL, calories_kcal REAL, tss REAL NULL, intensity_factor REAL NULL,
  completion_pct REAL NULL,
  client_id TEXT, app_version TEXT, source TEXT,  -- device/client id for sync/debug
  created_at TIMESTAMP, updated_at TIMESTAMP, deleted_at TIMESTAMP NULL
)

ride_steps (
  ride_id UUID REFERENCES rides(id) ON DELETE CASCADE,
  step_index INT NOT NULL,
  label TEXT, planned_duration_s INT, actual_duration_s INT,
  target_start_power_w INT, target_end_power_w INT, target_cadence_rpm INT,
  avg_power_w REAL, avg_cadence_rpm REAL, avg_hr_bpm REAL,
  compliance_pct REAL,
  PRIMARY KEY (ride_id, step_index)
)

ride_samples (                         -- 1 Hz aggregates (partition/retention later)
  ride_id UUID REFERENCES rides(id) ON DELETE CASCADE,
  offset_s INT NOT NULL,
  power_w INT NULL, cadence_rpm INT NULL, hr_bpm INT NULL,
  speed_mps REAL NULL, distance_m REAL NULL, target_power_w INT NULL,
  PRIMARY KEY (ride_id, offset_s)
)

daily_progress (                       -- rollup for fast history/streak queries
  user_id UUID, day DATE,
  active_s INT, distance_m REAL, ride_count INT,
  work_kj REAL, tss REAL NULL, calories_kcal REAL NULL,
  PRIMARY KEY (user_id, day)
)

personal_records (
  id UUID PK, user_id UUID, metric TEXT,        -- e.g. power_5s, power_60s, power_1200s
  value REAL, unit TEXT, ride_id UUID NULL REFERENCES rides(id),
  achieved_at TIMESTAMP, UNIQUE (user_id, metric)
)

goals (
  id UUID PK, user_id UUID, kind TEXT,          -- weekly_active_s, weekly_distance_m, weekly_rides
  target REAL, period_start DATE, active BOOLEAN, created_at TIMESTAMP
)

achievements (
  id UUID PK, user_id UUID, key TEXT, earned_at TIMESTAMP,
  ride_id UUID NULL REFERENCES rides(id), metadata JSONB,
  UNIQUE (user_id, key)
)
```

**Local-only sync support tables**

```
sync_outbox (id, entity, entity_id, operation, payload JSONB/TEXT,
             created_at, attempts, last_error)
sync_state (entity, last_pulled_at / cursor)
```

### 6.4 Write & recovery process

1. **Start ride/workout** (`Start Free Ride` / `Start Workout`):
   create `rides` row (`status='active'`, frozen workout snapshot, started_at), start
   in-memory recorder/accumulators.
2. **During ride**:
   - Session/recorder observes samples at 10 Hz; aggregate to 1 Hz buckets and update
     in-memory totals/NP/zone time.
   - Flush active ride samples + totals to SQLite in small transactions periodically
     (e.g. every 5 s) using WAL; update checkpoint timestamp. Never do per-sample DB I/O
     on the 10 Hz network/control loop — use a dedicated DB writer thread/queue.
   - Pauses (user or trainer auto-pause) update active time and pause event state.
   - Companion sensor drops do not affect the ride session.
3. **Finish / End & Save**:
   - finalize aggregates, step summaries, PRs, daily rollup in one transaction;
     set `rides.status='completed'`, ended_at.
   - UI opens completion summary; optionally enqueue sync outbox row (cloud mode).
4. **Exit without saving**:
   - mark session discarded/abandoned and remove/flag samples per retention choice.
5. **Crash / quit mid-ride**:
   - active row survives; startup detects stale active ride and offers resume/save/discard.
6. **Cloud sync (later)**:
   - local UUIDs + `updated_at`/revision; outbox worker pushes to API with idempotency
     key; server validates/auths and upserts into Postgres; pull remote changes/tombstones;
     last-write-wins or server revision conflict policy (document once accounts exist).

### 6.5 Backend integration sketch [Proposed]

- Add a `Storage`/`RideRepository` abstraction in the C++ backend (SQLite implementation
  behind it) owned by `Application`/`Session`; do not embed SQL in Session handlers.
- Add a `RideRecorder` fed by the session's sensor/workout state; runs its own writer
  thread or batched flush queue so BLE/WS timing stays unaffected.
- Evolve protocol frames for:
  - start/stop ride session or workout completion metadata,
  - saving a ride summary (replacing `saveRidePlaceholder`),
  - querying history/progress/PRs/goals for the new progress screens.
- One-time migration on first launch:
  - import `~/.caferide/workouts` JSON into `workouts`/`workout_steps` (idempotent),
  - map current prefs into profile/user_settings,
  - keep JSON import/export for backup and keep `CAFERIDE_WORKOUTS_FILE` test override.
- Tests:
  - pure aggregation tests (NP, averages, completion %, PR extraction),
  - storage integration tests on a temp SQLite DB,
  - crash-recovery test (active row remains, resume/save works).

---

## 7. Proposed delivery phases

| Phase | Scope | Outcome |
|---|---|---|
| **A. Foundation** | Ride recorder + local SQLite schema/migrations + real save/exit flow + completion summary | Every finished ride is persisted; progress data starts accumulating |
| **B. Builder v1** | Visual inline editor upgrade (live profile, inspector, duplicate/delete/reorder, undo/redo) | Workout creation feels interactive and safe |
| **C. Windowed companion** | Progress Companion stage; Free Ride Pixel Trail v1 implemented as modular game feature (`src/game/pixel-trail/`), expandable biome/world content | Windowed app feels alive and shows progress/entertainment |
| **D. Progress screens** | Ride persistence + postcard collection with hover details, monthly distance/postcard achievements & recap, history list, ride detail, weekly totals/streaks, PRs, goals | Rider can see long-term progress and collect/earn through postcards |
| **E. Accounts & sync** | API service + auth + PostgreSQL + outbox sync + multi-device | Cloud accounts, sync, future social/leaderboards |
| **F. Builder v2** | Drag handles on timeline, groups/repeats, templates/generators, optional richer targets | Full interactive authoring |

---

## 8. Open questions & decisions

### Decisions needed

- [ ] **Progress visuals:** initial "Pixel Trail" sample reviewed? Confirm direction:
      endless 16-bit pixel side-scroll journey with looping biomes, or a different world/
      theme? How much motion/animation is welcome while riding?
- [ ] **Free Ride interaction level:** keep it passive (auto-scroll scenery, automatic
      pickups/postcards) or add optional active choices (route forks, steering to collect
      beans, mini-objectives)? No fail states assumed.
- [ ] **Free Ride feedback coupling:** should live power directly change world speed/scroll
      and cadence drive pedal animation? Does coasting (0 W/0 rpm) pause scroll, slow it,
      or keep a gentle idle scroll?
- [ ] **Free Ride progression persistence:** are Trail Pass levels, postcards, and golden
      beans session-only at first, or saved permanently per user profile? Which cosmetic
      rewards/unlocks should exist, and should XP be tied to real distance/work/streaks?
- [ ] **Free Ride pacing:** initial placeholder is 1 km (~2.5 min) postcards, 4 km
      (~10 min) biome shifts, infinite loops. What are typical target ride lengths
      (30/60/120 min) and how often should something new happen?
- [ ] **Postcard hover details:** confirm card content on hover (biome/landmark, distance
      & time, date, ride stats, workout name?), hover vs click-to-pin behavior, and link
      into album/ride history.
- [ ] **Postcard collection & monthly achievements:** confirm album grouping (month +
      biome), monthly distance/postcard thresholds, monthly recap card, and whether
      achievements reward badges only or cosmetic unlocks; calendar month in user
      timezone? When to retroactively compute from existing rides?
- [ ] **Free Ride presentation:** windowed only or also fullscreen? Compact behavior at
      small window sizes? Reduced-motion/audio preferences? Pixel font/sprites via code vs
      asset pack?
- [x] **Camera direction:** decided — the 16-bit side-scroller is the only ride view.
      The experimental third-person chase camera was removed after iteration; any future
      POV mode should start from a new design rather than reviving it.
- [x] **Full-frame game + in-world stats (Free Ride):** decided — the game fills the
      content frame (16:9 stage), Power/HR/Cadence/Speed/Distance live inside the game
      window, the ERG pod is integrated into the stage, and the external metric cards are
      hidden in Free Ride.
- [ ] **Workouts in the game stage (presets + user-made):** confirm the planned frame
      takeover in 5.6 — retire the standalone workout panel/metric cards during rides in
      favour of in-stage workout HUD + controls, with a time-driven route whose step
      boundaries are checkpoints and whose end is a finish line. Should custom workouts
      get a `Route theme` picker (or auto-assign biome), and how should rest/recovery
      steps look (café stops, descents, cooldown valleys)?
- [x] **Incline rules (resolved for Free Ride):** incline comes from the chosen trail's
      elevation profile in `trails.json` (`gradePctAt`), shown as a world-anchored
      terrain curve that slides into view with the scroll (Cade leaning to the local
      tangent), in the in-game elevation panel/top terrain slope, and pushed to the
      pop-out HUD (tile + Cade tilt); **and it now affects ride physics**: gravity
      resistance changes speed and progress for the rider's watts/weight via
      `advanceRideSpeed`. How the sandbox trail builder authors elevation profiles stays
      part of the trail-builder item below.
- [ ] **Sandbox trail builder:** build an editor around `trails.json` (preview current
      renderer, drag elevation/waves, sections, distance, difficulty, biome theme pick)
      and decide where edited trails are stored (local library JSON, backend, import/
      export format).
- [ ] **POV extras:** with the side-scroller as the single view, decide whether
      lean/steer, zoom or another camera concept are worth exploring later.
- [ ] **Fullscreen behavior:** hide Progress Companion in fullscreen ("focus") or show
      an ambient version behind the panels? (Free Ride already uses the same full-frame
      stage windowed and fullscreen.)
- [ ] **Accounts model:** local-only profile first with optional account later? Which
      auth (email/password, OAuth, passkeys)? Guest/offline mode behavior?
- [ ] **Database starting point:** SQLite embedded first (recommended) vs Postgres via
      Docker from day one? Who runs the API in cloud phase?
- [ ] **Sample retention:** keep 1 Hz samples forever, downsampled after N days, or only
      summaries long-term? Local vs cloud retention?
- [ ] **Workout target types:** keep absolute watts + cadence only for now, or add
      %FTP/HR-zone/ramp-shape targets? This changes protocol and runner model.
- [ ] **FTP / weight / units inputs:** where configured, how used for TSS/calories/zones?
- [ ] **Save semantics:** does "Exit without saving" mark abandoned (kept for stats) or
      delete completely? Does Free Ride auto-save on Stop?
- [ ] **Workout sharing:** presets only local custom, or share/import via file/community?

### Idea parking lot (add ideas here)

- [ ] ...
- [ ] ...
- [ ] ...

---

## 9. Decision log

| Date | Decision | Status / notes |
|---|---|---|
| 2026-12-28 | **Strava saved-ride prompt preference (local device preference):** added persisted `stravaPromptMode: "ask" \| "auto" \| "skip"` (default `"ask"`, strict normalization, backward-compatible known-field filtering) in `caferide.preferences.v1`, with an accessible labelled **After each saved ride** segmented control in Bike Locker → Account → Strava upload, live persistence/hydration and mode-aware card detail/hints (disabled honest copy where Strava is unavailable/unconfigured; signed-out card stays hidden). `StravaUploadPrompt` applies the mode live: Ask keeps the Upload/Skip modal once per saved UUID; Always upload uploads saved rides silently (success/pending rely on History/Account status, failures show the honest error dialog with Try again when retryable, already-uploaded/pending UUIDs skipped, re-save/Loop forever idempotent, discarded/unconnected/unconfigured/signed-out never upload); Always skip suppresses prompt/auto-upload and leaves manual History/Account Upload/Retry available. Preference changes affect subsequent saved rides and resolve open/queued prompts sensibly (switching an open ask to skip closes without uploading; to auto starts silent upload; in-flight/result dialogs finish honestly). Local-only/device-level: no account sync, cloud schema, protocol or IPC changes; connection/token gating unchanged. Verified with renderer `npx tsc --noEmit`, full `npm test` (127 files / 1,347 tests), `npm run build`, root `npm run protocol:check`; real Strava network/OAuth and live Edge Functions were not exercised. | Implemented (`clients/renderer/src/app/{strava-prompt-mode,preferences}.ts`, `screens/bike-locker/{strava-model,account-view}.ts`, `screens/ride/strava-upload-prompt.ts`, `styles/bike-locker.css`, `tests/app/{preferences,strava-model,strava-prompt,strava-ui,strava-wiring}.test.ts`, docs/README) |
| 2026-12-28 | **Prevent display sleep during rides (Settings → Ride → Display):** added persisted `preventSleepDuringRides` (default on; only explicit `false` disables, legacy/malformed JSON defaults on, known-field filtering intact) with an accessible **Keep display awake during rides** switch, hint and live persistence/HUD-preferences sync; pure `app/display-sleep.ts` marks active only for Free Ride riding or workout running/paused (finished/idle/leaving inactive), and `RideScreen` dedupes and reports transitions to main via `window.caferide.setRideActive` → literal `power:ride-active` IPC (startup false, dispose false), while renderer boot pushes stored prefs through `syncPreferencesToMain` → existing `hud:preferences`. Main `power-contract.ts`/`power-save.ts`/`power-runtime.ts` inject Electron `powerSaveBlocker` into `DisplaySleepController` (at most one `prevent-display-sleep` blocker only when enabled && active; stops on toggle-off/finish/idle/reload/crash/window close/quit; error-safe, invalid-id/external-stop recovery, works with HUD closed). Verified renderer `npx tsc --noEmit`, full `npm test` (127 files / 1,337 tests), `npm run build`, desktop `npm run build`, root `npm run protocol:check`, and isolated Electron/mock-backend runtime check (15/15: Settings default/label/ARIA, persistence/reload, pref off no blocker, pref on single blocker with HUD closed, live IPC off/on release+restart, reload release without auto-restart, new-ride blocker, clean quit release, clean console; see `docs/GRAPHICS_SETTINGS.md`); actual OS display-sleep behavior across Linux/macOS/Windows was not observed and real BLE hardware was not tested. Docs: `docs/GRAPHICS_SETTINGS.md`, `docs/ARCHITECTURE.md`, `docs/WORKOUT_EXPERIENCE.md`, README | Implemented (`clients/desktop/electron/{power-contract,power-save,power-runtime,main,main-window,preload,hud-contract}.ts`, `clients/renderer/src/app/{preferences,display-sleep}.ts`, `clients/renderer/src/screens/{settings,ride}.ts`, `clients/renderer/src/main.ts`, `tests/app/{preferences,settings-display-sleep,display-sleep,power-save,power-runtime,display-sleep-wiring}.test.ts`, docs/README) |
| 2026-12-28 | **Pop-out HUD overlay controls (Settings → Ride):** added persisted `hudOpacityPct` (60–100, 5% step, default 100, normalized), `hudAutoOpen` (default off) and `hudClickThrough` (default off) to `caferide.preferences.v1` + HUD JSON with backward-compatible defaults/known-field filtering; Settings → Ride renders an accessible opacity range slider with live `<output>`/`aria-valuetext`/hint/scale plus auto-open and click-through switches with labels/hints, all live-applied/persisted/synced. `app/hud-overlay.ts` applies `--hud-opacity`/`data-hud-opacity`/`data-hud-click-through` to dashboard + HUD roots; `.hud` opacity is CSS-based (transparent HUD body, no layout/height change, cross-platform vs Electron setOpacity). `app/hud-auto-open.ts` + `HudLauncher` auto-open once per Free Ride riding / running-paused workout session when enabled (uses `showHud` → `showInactive`, no focus steal), suppress reopen after manual hide for that session, reset on idle/finish/new session and wait for Ride screen visibility. `hud-layout.ts` parses strict `clickThrough`; `HudSession` applies `setClickThrough` (`Window.setClickThrough` → `setIgnoreMouseEvents`) on creation/reopen and live `hud:preferences` updates; click-through disables HUD dragging/controls, and the dashboard Settings switch turns it off to regain control (no separate lock-position toggle; click-through locks interaction). Verified renderer `npx tsc --noEmit`, full `npm test` (122 files / 1,305 tests), `npm run build`, desktop `npm run build`, root `npm run protocol:check`, and an isolated Electron/mock-backend runtime check (23/23: Settings controls/ARIA/live persistence/reload, auto-open Free Ride without focus steal, manual hide suppression + new-ride reopen, opacity 60% on HUD with transparent body/intact layout, click-through X11 input-shape disabled/restored, dashboard Settings regain control, classic Cade-hidden + game-mode Cade-visible HUDs, clean consoles); native Wayland, macOS/Windows, packaged app and real BLE hardware not verified. Docs: `docs/GRAPHICS_SETTINGS.md`, `docs/WORKOUT_EXPERIENCE.md`, README | Implemented (`clients/renderer/src/app/{hud-overlay,hud-auto-open,preferences}.ts`, `screens/{settings,hud}.ts`, `screens/ride.ts`, `screens/ride/hud-launcher.ts`, `styles/{hud,settings}.css`, `clients/desktop/electron/{hud-layout,hud-session,hud-window,window}.ts`, `tests/app/{hud-overlay,settings-hud-overlay,hud-auto-open,hud-session-click-through}.test.ts`, updated `preferences`/`hud-layout`/`settings-graphics`/`hud-graphics` tests, docs/README) |
| 2026-12-28 | **Trainer difficulty / grade scale (Settings → Ride):** added persisted `trainerDifficultyPct` (default `100`, normalized to a whole `50..150` with backward-compatible fallback; still stored in `caferide.preferences.v1` and mirrored in HUD JSON) plus a labelled keyboard-accessible range slider in Settings → Ride (50/150 bounds, 5% steps, live percent `<output>`/`aria-valuetext`, hint and 50/100/150 labels) that writes live on `input` and rehydrates/syncs on external preference changes. `TrainerClient.syncSimulationGrade` accepts `difficultyPct` and scales ONLY the grade sent to FTMS `Set Indoor Bike Simulation Parameters` via `scaleSimGradePct` before `quantizeSimGradeCentiPct` clamps it to ±20% (`±2000` centi-percent); route/HUD grade, physics, progress, distance/elevation, manual ERG and workout targets stay unscaled, while expected-grade confirmation/retry/throttle/release track the scaled grade actually sent. RideScreen re-syncs live on difficulty changes and guards ERG/workout takeovers; PixelTrail preference refreshes no longer re-emit a riding signal (avoiding stale-difficulty sends); the ERG pod shows the backend-confirmed applied SIM grade and appends `(N% difficulty)` when not 100% (honest applied value rather than a predicted/route value). No protocol, backend or desktop IPC changes were needed; Free Ride trail SIM only (workout SIM steps remain authored/backend-driven). Verified renderer `npx tsc --noEmit`, full `npm test` (117 files / 1,270 tests), `npm run build`, root `npm run protocol:check`, and an isolated Electron/Chromium/mock-backend runtime check (14/14: slider/ARIA/keyboard, live persistence/reload, 50%/150% SIM status suffixes, plain 100% label, unscaled route HUD, clean console); real BLE trainer hardware not validated. Docs: `docs/GRAPHICS_SETTINGS.md`, `docs/WORKOUT_EXPERIENCE.md`, README | Implemented (`clients/renderer/src/app/{preferences,trainer-client}.ts`, `screens/settings.ts`, `screens/ride.ts`, `screens/ride/erg-pod-view.ts`, `game/pixel-trail/pixel-trail.ts`, `styles/settings.css`, `tests/app/{preferences,settings-graphics,trainer-client,erg-pod-view,ride-trainer-difficulty}.test.ts`, docs/README) |
| 2026-12-28 | **Pop-out HUD hides Cade live cam for No-nonsense workouts:** `app/hud-activity.ts` adds pure `isHudClassicWorkoutContext(inclinePct, trailId)` and `resolveHudCadeVisible({ cadeCam, inclinePct, trailId })` using the existing `hud:incline` payload (`setHudIncline(null, trailId)` = classic fallback biome, finite grade = Free Ride/game-mode map, `(null, null)` = cleared); `HudScreen` toggles the card `hidden` + `hide-cade` in `paint`, reflows/shrink-wraps via height sync, repaints on classic ↔ Free Ride/game-mode transitions even with the same trail id, and skips Cade scene animation/drawing while hidden. Classic running, paused and completion states keep the card hidden; Free Ride, game-mode workouts and idle show it when `hudCadeCam` is on, and the preference off always hides it; startup/reopen snapshot replay preserves the cached incline payload (backward-compatible; no new IPC channel). Verified with renderer `npx tsc --noEmit`, full `npm test` (116 files / 1,266 tests), `npm run build`, desktop `npm run build`, root `npm run protocol:check`, and an isolated Electron runtime check against the mock backend with temp HOME/DB/workouts/user-data (classic + paused HUD hide Cade with gradient/next/pause preserved, game-mode and Free Ride HUD show Cade with gradient map, live preference off/on hides/restores, HUD window shrink-wraps to measured height, clean renderer consoles). Real BLE hardware and packaged-app/macOS/Windows runtime not verified | Implemented (`clients/renderer/src/app/hud-activity.ts`, `screens/hud.ts`, `screens/ride.ts`, `screens/settings.ts`, `tests/app/{hud-activity,hud-cade-visibility}.test.ts`, `clients/desktop/electron/hud-contract.ts` comment, docs/README) |
| 2026-12-28 | **Pop-out HUD card order swap:** moved the **Next set** card (`#hud-next`) before the **Gradient map** card (`#hud-gradient`) in the `HudScreen` template and updated layout comments, README and docs; card widths/flex rules stay class/token driven (no `nth-child` ordering), visibility toggles and `hud-layout.ts` height math are unchanged, and jsdom/static tests assert DOM order, hiding toggles and class-based CSS. Verified with renderer `npx tsc --noEmit`, full `npm test`, `npm run build`, desktop build, root `npm run protocol:check`, and isolated Electron HUD runtime check after the swap. Real BLE hardware and packaged-app/macOS/Windows runtime not verified | Implemented (`clients/renderer/src/screens/hud.ts`, `styles/hud.css` comment, `tests/app/hud-cade-visibility.test.ts`, docs/README) |
| 2026-12-28 | **Manual Reduce motion override (Settings → Graphics):** added persisted `motion: "system" \| "reduce"` (default `system`; backward-compatible normalization) with **Motion** segmented control (**System default** / **Reduce motion**) and help text; `applyGraphicsPreferences` writes `<html data-motion>` for dashboard + pop-out HUD (synced over existing `hud:preferences`), every `@media (prefers-reduced-motion: reduce)` block gained matching `html[data-motion="reduce"]` rest-pose rules plus a global override shortening remaining dashboard/overlay transitions/animations; new shared `app/motion.ts` (`resolveReducedMotion` OR semantics, `currentReducedMotion`, `watchReducedMotion`) wires Home Trail Reel, Free Ride Pixel Trail, game-mode workout stage and HUD Cade cam to live system+override changes (HUD refreshes from IPC payloads) while keeping pedals/wheels and ride progress updating. Verified renderer `npx tsc --noEmit`, full `npm test` (115 files / 1,256 tests), `npm run build`, root `npm run protocol:check`, and isolated Electron/Chromium runtime checks for system motion on/off, live toggle, Free Ride/HUD and clean console; real BLE hardware not tested. Docs: `docs/GRAPHICS_SETTINGS.md` | Implemented (`clients/renderer/src/app/{motion,graphics,preferences}.ts`, `screens/{settings,home,hud}.ts`, `game/pixel-trail/{pixel-trail.ts,pixel-trail.css}`, `screens/ride/workout-game-view.ts`, `styles/*.css`, `tests/app/{motion,graphics,preferences,settings-graphics,hud-graphics,home-screen,free-ride-theme}.test.ts`, docs/README) |
| 2026-12-28 | **Free Ride / Pixel Trail map theme-switch fix:** `themes.css` themed the trail picker and outer Free Ride frame but not the in-game Pixel Trail chrome, whose `pixel-trail.css` dark Coffee surfaces (menubar, chips, elevation panel, ERG pod frame, telemetry, caption, bars/stamps, toast/offline, finish card/buttons) had no Daylight/High Contrast overrides; switching from High Contrast to Daylight left dark map panels behind with dark Daylight ink, and High Contrast map surfaces were not truly high contrast. Added scoped `:root:is([data-theme="daylight"], [data-theme="contrast"])` token-based overrides for all map chrome plus trail-picker back/preview frame; Coffee remains the base component CSS so returning to Coffee restores it immediately. Verified `npx tsc --noEmit`, full `npm test` (114 files / 1,247 tests), `npm run build`, root `npm run protocol:check`, and isolated dev Electron/Vite/mock-backend runtime checks for High Contrast → Coffee/Daylight → trail picker + started trail, reduced motion and clean console (packaged app checked pre-fix; not rebuilt for this check; no real BLE hardware). Docs: `docs/GRAPHICS_SETTINGS.md` | Implemented (`clients/renderer/src/styles/themes.css`, `tests/app/free-ride-theme.test.ts`, docs/README) |
| 2026-12-28 | **Free Ride trail-switch leave guard:** mid-ride Trails/Choose trail requests and Home/navigation share a pure `decideRideLeave`/`decideTrailPickerRequest` policy and `RideLeaveController` modal flow (Cancel keeps riding, Exit without saving discards then opens picker, End & Save writes one `completed: false` Free Ride summary then opens picker without navigation); completed/no-savable/picker-open states skip the prompt, stale post-close riding/finished/idle Free Ride signals are suppressed until a new trail starts, and trainer SIM release/HUD clearing/Strava post-save ordering are preserved. Does not implement multi-trail single-activity rides: switching trails ends or discards the current ride and the next selection starts a new activity. Verified with renderer `npx tsc --noEmit`, full `npm test` (108 files / 1,219 tests), `npm run build`, root `npm run protocol:check`, and packaged Linux Electron E2E with isolated temp data/mock backend (19/19 checks: Trails prompt/Cancel/Exit/End & Save no-navigation/one save, fresh new-trail activity, Home prompt/Cancel/End & Save, reduced motion, clean console, screenshots inspected) | Implemented (`clients/renderer/src/app/{ride-leave,ride-capture}.ts`, `screens/ride.ts`, `screens/ride/free-ride-flow.ts`, `main.ts`, `tests/app/{ride-leave,ride-trail-switch,ride-capture}.test.ts`, docs) |
| 2026-12-28 | **Settings → Graphics themes + graphics preferences:** replaced the Settings Rider profile panel (rider name/units/weight/FTP remain in Bike Locker → Rider) with a default **Graphics** tab offering **Coffee** (current dark default), **Daylight** and **High Contrast** themes via `<html data-theme>`, **Interface density** (Comfortable / Compact) and a **CRT scanlines** overlay toggle persisted in `caferide.preferences.v1` with backward-compatible normalization; theme/density/CRT apply live across dashboard, modals/overlays and pop-out HUD, HUD stays transparent, and system reduced-motion rules remain intact. Verified with renderer `npx tsc --noEmit`, full `npm test`, `npm run build`, desktop build, `npm run protocol:check`, and a headless browser WebDriver runtime/visual check (themes live/persisted, HUD hydration + live re-theme, 390px no overflow, CRT/density, reduced motion, clean console); Electron pop-out window IPC, macOS/Windows and real BLE hardware were not exercised in this environment. Docs: `docs/GRAPHICS_SETTINGS.md` | Implemented (`clients/renderer/src/screens/settings.ts`, `app/graphics.ts`, `app/preferences.ts`, `screens/hud.ts`, `styles/{themes,tokens,settings,hud}.css`, `screens/bike-locker/{rider-model,rider-view}.ts`, `tests/app/{preferences,graphics,settings-graphics,hud-graphics}.test.ts`, docs/README) |
| 2026-12-28 | **Non-selectable desktop UI text:** normal UI text in the dashboard and pop-out HUD is non-selectable (`user-select: none` / `-webkit-user-select: none` on `body` in `base.css`/`hud.css`) while `input`, `textarea`, `[contenteditable="true"]` and `.selectable` keep `user-select: text` for editing/copying. Verified with renderer `npx tsc --noEmit`, full `npm test`, `npm run build`, `npm run protocol:check`, and an isolated Electron runtime check confirming computed styles and working input/textarea/contenteditable/select/button interactions with clean consoles in both windows. Docs: `docs/TEXT_SELECTION.md` | Implemented (`clients/renderer/src/styles/{base,hud}.css`, `tests/app/text-selection.test.ts`, `docs/TEXT_SELECTION.md`, docs) |
| 2026-12-27 | **Runtime app config + local-only feature flags (packaging Step 4):** `clients/desktop/electron/app-config.ts` resolves one Electron-main config (`features.accounts/friends/strava`, `supabaseUrl`, `supabaseAnonKey`, `googleEnabled`, `stravaClientId`, optional redirects) with precedence built-in local-only defaults → bundled `resources/app-config.json` (packaged; shipped all features false with null Supabase/Strava values via `extraResources`) → env overrides (`CAFERIDE_SUPABASE_*`/`CAFERIDE_STRAVA_*` preserved for dev/E2E, including `WITH_SUPABASE=1`; env Supabase credentials enable accounts+friends, Strava client id enables Strava; explicit `CAFERIDE_FEATURE_*` flags win last). Reuses `classifyAnonKey`/`normalizeAuthUrl`/`parseRedirectOverride`/`normalizeStravaClientId`; rejects/logs reason codes only for service-role/secret values, secret-shaped config fields and secret env vars; effective env gates auth/sync/social/Strava services cleanly (friends gated by `featureEnabled`, typed `disabled` result + honest local-only UI copy), local SQLite/preferences/`~/.caferide` paths unchanged, future cloud enablement is config/build-only | Implemented (`clients/desktop/electron/{app-config,auth-config,strava-config,social-runtime,social-service,social-contract,main}.ts`, `clients/desktop/resources/app-config.json`, `clients/desktop/package.json`, renderer Friends/Leaderboard/Privacy/Strava view states, `.github/workflows/ci.yml`, tests, docs); verified protocol check, renderer tsc + 1,175 tests + build, desktop build, `package:prepare`/`package:dir`, packaged `resources/app-config.json` defaults/no secrets, and packaged Linux CDP checks for local-only, env override, and `CAFERIDE_FEATURE_FRIENDS=0`; live hosted Supabase/Strava, macOS/Windows runtime and real BLE hardware not verified |
| 2026-12-27 | **Packaged backend + SimpleBLE staging & notices (packaging Step 3):** `scripts/build_packaged_backend.mjs` builds a Release `caferide-backend`, verifies `--help` BLE support, sets Linux `RUNPATH` `$ORIGIN/../../lib` (macOS `@loader_path/../../lib`), stages `backend/<process.platform>/caferide-backend[.exe]` for electron-builder `extraResources`, and bundles `THIRD_PARTY_NOTICES.txt` (SimpleBLE 1.4.0 BUSL-1.1 + `{fmt}`/`kvn`/Nanopb notices). Local SimpleBLE is static 1.4.0 (`libsimpleble.a`, correcting the earlier 1.4.1 note), so no SimpleBLE runtime `.so`/plugins are bundled and `resources/lib` stays absent; `scripts/bootstrap_simpleble.sh` reproduces SimpleBLE 1.4.0 from pinned tag/commit, `SIMPLEBLE_PREFIX` selects a local prefix, missing SimpleBLE falls back to mock-only with a warning unless `CAFERIDE_REQUIRE_SIMPLEBLE=1`, and CI packages/asserts the mock-only binary + notices | Implemented (`scripts/{build_packaged_backend.mjs,bootstrap_simpleble.sh}`, `clients/desktop/{package.json,resources/THIRD_PARTY_NOTICES.txt}`, `server/src/cli.cpp`, root `package.json`, `.gitignore`, `.github/workflows/ci.yml`, docs); verified Linux `package:dir`/`package:linux` staged binary reports SimpleBLE enabled, bootstrap `SIMPLEBLE_PREFIX` build, mock-only fallback/require failure, `ldd`/RUNPATH, notices in package/deb and packaged app/direct backend smoke; real BLE hardware and clean-machine/macOS/Windows runtime not verified |
| 2026-12-27 | **Electron backend lifecycle + runtime connection seam (packaging Step 2):** packaged Electron manages `resources/backend/<process.platform>/caferide-backend[.exe]` on a dynamic loopback port with readiness wait, rotating `<userData>/logs/backend.log`, capped exponential crash restarts (500 ms/1 s/2 s, max 3, 30 s stable reset), fatal missing-binary/library/port errors mapped to clear dashboard banners, single-instance focus/no double backend, and clean quit termination; runtime `ws://` URL flows through the validated preload `backend` bridge to dashboard/HUD `TelemetryClient` with plain-browser `hostname:9002` fallback. `scripts/dev.sh` passes `CAFERIDE_BACKEND_WS_URL` so dev Electron attaches externally without double-spawning; Step 3 still bundles the actual backend/SimpleBLE libraries | Implemented (`clients/desktop/electron/{backend-process,backend-config,backend-contract,backend-log,main,main-window,preload,preload-hud,hud-contract,window}.ts`, `clients/renderer/src/app/{backend-url,backend-status,telemetry}.ts`, `styles/backend-status.css`, `main.ts`, `scripts/dev.sh`, tests, docs); verified unpacked packaged lifecycle on Linux with temporary mock backend and missing-binary banner; real bundled backend/SimpleBLE/macOS/Windows not yet verified |
| 2026-12-27 | **Linux/Windows custom Electron window controls:** `MainWindow` is frameless on non-macOS and the renderer mounts a sticky draggable titlebar with Minimize / Maximize-or-Restore / Close wired through `window:minimize`, `window:toggle-maximize`, `window:close`, `window:get-state` and `window:state-changed`; maximize/fullscreen state syncs the icon/label and hides the bar in fullscreen. macOS keeps its native traffic lights and plain browser dev stays unchanged | Implemented (`clients/desktop/electron/{window-contract,window,main-window,main,preload,hud-contract}.ts`, `clients/renderer/src/app/window-chrome.ts`, `styles/window-titlebar.css`, `main.ts`, tests, docs) |
| 2026-12-27 | **Linux/Wayland external-monitor restore freeze fix:** reproduced on mixed-DPI dual-display Wayland (primary 1.6667× panel + 1× external monitor): restoring a maximized frameless window on the external display left the renderer sized at the maximized window minus CSD insets (e.g. 1888×1038 instead of 1280×800) and stalled rAF/input until maximized again; `main.ts` appends Chromium `WaylandFractionalScaleV1` to `disable-features` on `linux` only through pure `window-platform.ts` (existing switches preserved, macOS/Windows untouched). macOS keeps its native frame; Electron 45/Chromium 156's separate upstream external-display drag/zoom regression (`electron/electron#55518`, absent in Electron 44/Chromium 152) is documented as external to app code | Implemented (`clients/desktop/electron/{main,window-platform}.ts`, `clients/renderer/tests/app/window-platform.test.ts`, docs); verified with real-pointer maximize/restore cycles on both Linux displays; macOS hardware/runtime not verified |
| 2026-12-27 | **Post-ride Strava upload prompt (Step 9):** when signed in with an active Strava connection, saving a ride (natural workout/Free Ride finish or End & Save) opens an app-level **Upload ride to Strava?** dialog above completion overlays with Skip/Upload, once per saved activity UUID (Loop forever re-save does not re-prompt); discard/exit-without-saving and disconnected/unconfigured/signed-out states never prompt or fake uploads. Upload calls main-process `strava-upload` after cloud sync; tokens/secrets live only in server-side Edge Function scaffold (`strava-connect/upload/disconnect/worker`), Account manages Connect/Reconnect/Disconnect/Retry, History shows per-ride uploaded/queued/failed status; local SQLite v6 `external_uploads` drives retry/backoff/status and idempotency; no cloud migration needed; real Strava network/live Edge runtime not verified | Implemented (`clients/desktop/electron/{strava-contract,strava-config,strava-client,strava-service,strava-runtime,local-store,main,preload,hud-contract}.ts`, `supabase/functions/{_shared/*,strava-*}/`, `clients/renderer/src/app/strava-bridge.ts`, `screens/ride/strava-upload-prompt.ts`, `screens/{ride,main}.ts`, `screens/bike-locker/{strava-model,account-view,history-view}.ts`, `styles/bike-locker.css`, tests, docs/README) |
| 2026-12-18 | Document created to track user workout experience design | Living doc |
| 2026-12-18 | Recommend local-first SQLite now → API + PostgreSQL for accounts/sync | Proposed |
| 2026-12-21 | Free Ride first sample: "Pixel Trail" endless pixel-art side-scroll journey (4 looping biomes, 1 km postcard landmarks, golden bean pickups, endless Trail Pass) | Original static mockup since removed; implemented in the game module |
| 2026-12-21 | Pixel Trail v1 wired into renderer Free Ride (live telemetry, session-only progress, hidden during workouts) | Implemented in `components/pixel-trail.ts` + `styles/free-ride-trail.css` |
| 2026-12-21 | Pixel Trail refactored into its own modular game section `src/game/pixel-trail/` (controller/world/renderer/per-biome modules); speed-adaptive faster scroll + redesigned rider | Implemented; biomes/art expandable per file |
| 2026-12-21 | Postcard hover details, postcard album/collection and monthly distance/postcard achievements + recap card | Planned (section 5.7); storage hooks proposed |
| 2026-12-21 | Coffee theme applied to Pixel Trail: coffee-cup rider head with steam, bean pickups, coffee-mug Trail Pass progress meter | Implemented |
| 2026-12-21 | Immersive POV experiment: in-game telemetry HUD (power/HR/cadence/speed/distance + bars) and toggleable third-person chase camera with pointer-look | Implemented (`renderer-chase.ts`); views stored in localStorage |
| 2026-12-21 | Free Ride becomes a full-frame 16:9 game (480×270 canvas) with integrated in-stage ERG pod, in-world telemetry, hidden external metric cards; workouts keep workout panel + cards for now | Implemented; shared control slot + time-driven route/HUD planned for presets and user-made workouts (5.6) |
| 2026-12-21 | Screen-wide arcade/pixel-café theme (tokens, Home, Workouts, editor, Settings, workout panel, metric cards, pop-out HUD) + Free Ride menu/HUD toggle moved inside the game frame | Implemented |
| 2026-12-21 | Smoothed RAF simulation + continuous visual odometer; power/cadence/speed/HR now drive effort colours, ERG target tick, wind streaks, tire sparks, heart-beat HUD icon and vignette | Implemented (`feedback.ts`, controller/renderers) |
| 2026-12-21 | Free Ride game fills the whole viewport edge-to-edge (fixed full-window layer, cover-scaled canvas with camera-aware crop, overlaid menu / HUD / caption bars) | Implemented |
| 2026-12-21 | Faster speed-driven world scroll (34 px/m, ~2.8× original pace), 1:1 pedal cadence sync, wheel spin ~ road speed, effort-based speed fallback when trainer speed is missing, faster speed/cadence easing and scroll-driven wind streaks | Implemented (`world.ts` + controller/renderers) |
| 2026-12-21 | Rider character named **Cade**; harder cadence lock (fast 10/s easing, pedals/wheels always animate even in reduced motion, chase view gains chainring + crank arms + pedals). App title stays CafeRide for now | Implemented; future rename to "Cade" open |
| 2026-12-21 | Pop-out HUD gains a **Cade live cam** (reused side-view sprite: 1:1 cadence pedaling, speed wheel/ground/wind motion, incline slope + rider tilt) and an **Incline** metric tile | Implemented (`hud-scene.ts`, `screens/hud.ts`, `hud.css`); incline uses placeholder rolling curve until rules are decided |
| 2026-12-24 | Settings reorganized into Rider / Ride / Sensors tabs; added user preferences (rider name, metric/imperial units, weight, FTP, default camera, Cade-in-HUD toggle) stored locally and synced to pop-out HUD via IPC | Implemented (`app/preferences.ts`, `screens/settings.ts`, `settings.css`, Electron IPC) |
| 2026-12-24 | Cozy, lower-text Home screen with a new pixel-art Cade head logo, short card subtitles, optional rider greeting and quiet status pill | Implemented (`screens/home.ts`, `home.css`) |
| 2026-12-24 | Home background replaced with animated pixel-art Brew Bay café-coast backdrop (cover-scaled 480×270 canvas) and menu selections enlarged into three big game-menu tiles | Implemented (`screens/home-backdrop.ts`, `home.css`) |
| 2026-12-24 | Removed global grid-paper background; all non-Home screens use a soft grid-free navy/warm gradient | Implemented (`styles/base.css`) |
| 2026-12-24 | Free Ride becomes pre-ride **trail picker → finite trail with elevation profile & finish**: trails catalog moved to `trails.json` (distance, sine-wave elevation profile, sections, difficulty/time) for a future sandbox builder; derived gain/max-grade/section stats | Implemented (`trails.json`, `trails.ts`, `trail-picker.ts`, `trail-profile.ts`, `trail-preview.ts`, `styles/trail-picker.css`) |
| 2026-12-24 | Four finite trails: Brew Bay 6 km/+61 m (Easy), City Trail 8 km/+75 m (Moderate), Pinewood Pump 9 km/+94 m (Moderate), Aurora Ascent 12 km/+242 m (Hard). **City Trail** added as golden-hour non-neon city biome; Neon Espresso parked for later neon pass | Implemented (`biomes/city-trail/`, `trails.json`); no endless loop |
| 2026-12-24 | Background elements enriched per trail: Brew gulls + sailboat; Pinewood far ridge + birds + trail signpost; City 3-layer skyline + clock tower + birds + brick café/lamp/trees/townhouses; Aurora extra ridge + snow + summit marker | Implemented (`biomes/*/`) |
| 2026-12-24 | In-game **route elevation panel** (full profile, Cade position marker, grade status, next section) above ERG pod; trail completion overlay with stats + Ride again/Choose trail/Home; chase horizon pitches with grade; real route grade + trail id pushed to pop-out HUD over IPC (`hud:incline`) | Implemented (`pixel-trail.ts`, `renderer-chase.ts`, Electron IPC) |
| 2026-12-24 | Chase view zoomed out (smaller 1.45× Cade, ROAD_HALF 100, depth 820), two-band surrounding props + reflector posts, seamless world-indexed City skyline (fixes tile-wrap flicker) and drifting clock tower | Implemented (`renderer-chase.ts`, `biomes/city-trail/`) |
| 2026-12-24 | Chase-depth rebuild: gentler perspective curve + 1600px view depth so scenery no longer rushes in from the vanishing point and stays on screen ~2× longer; seeded ground texture bands, lane-edge wear dashes, side streaks; all props/pickups/landmarks projected across full depth | Implemented (`renderer-chase.ts`) |
| 2026-12-24 | Chase camera pulled back and raised: 2400px depth, horizon 70 (far backdrop re-anchored, subtle ground haze), far scale 0.30 / spread 0.40 so distant scene fills a wide band, Cade down to 1.18×, denser prop rows and four texture bands | Implemented (`renderer-chase.ts`) |
| 2026-12-24 | Retired the experimental third-person chase camera: removed `renderer-chase.ts`, the `VIEW: CHASE/SIDE` toggle, pointer-look and the camera preference; the side-scroller is now the single ride view (shared by gameplay, picker previews and Home backdrop) | Implemented (`pixel-trail.ts`, `preferences.ts`, `settings.ts`, `renderer.ts`, CSS) |
| 2026-12-24 | Side-view landscape now reflects real elevation: terrain, lane marks, props, beans, landmark sign and Cade tilt/follow the live grade (pixel-stepped slope around wheel contact), far backdrop pitches with climb/descent, distant-ground fill behind dips; elevation panel shows live altitude `▲/▼` | Implemented (`renderer.ts`, `pixel-trail.ts`) |
| 2026-12-25 | Smoothed the sloped trail line: ground surface and colored strips are filled as continuous canvas paths instead of 2px staircase columns; lane dashes/sheen/shadow follow the smooth terrain line, road markings/verges/landmark signs scroll at fractional subpixel positions, and gates translate smoothly | Implemented (`renderer.ts`, `scene-planner.ts`) |
| 2026-12-25 | Scene stability + richer world: world-indexed clouds/sea glints/city trees/ice/snow/near-forest (no wrap flashes), embedded props on slopes (no floating edges), denser scenery, extra far layers + new prop families on all four biomes; calmer 28 px/m scroll pace | Implemented (`renderer.ts`, `scene-planner.ts`, `biomes/*/`, `world.ts`) |
| 2026-12-25 | Named zones + climb warning billboards before each zone (`Lizard Hill`, `Treacherous Mountain`, etc.), climb hint in zone toast; four longer maps (15/20/24/30 km) added | Implemented (`trails.json`, `scene-planner.ts`, `renderer.ts`, `trail-hud-view.ts`) |
| 2026-12-25 | Infinite map looping: LOOP toggle + Loop forever finish button, lap-aware `RideSession`/`loopedWorldInfo` with cumulative coffee-bean/postcard/XP rewards and `LAP n` elevation UI; coffee-bean rewards redrawn as clear beans and relabelled | Implemented (`ride-session.ts`, `world.ts`, `pixel-trail.ts`, `trail-hud-view.ts`, `trail-template.ts`, `renderer.ts`, CSS) |
| 2026-12-25 | Map variety: grade profiles no longer all end on climbs (flat, rolling, descending and summit finishes); Extreme Mount Neverest (20 km, +1,218 m, 13.7% max) added; 100 km Lake Ontario Century and 60 km Redwood Rail Trail added | Implemented (`trails.json`, `biomes/alpine/`, `biomes/forest/`, `trail-picker.css`) |
| 2026-12-25 | New city & nature biomes: Toronto (CN Tower, Rogers Centre, ferry, TORONTO sign, streetcar), Vancouver (North Shore peaks, Lions Gate, Canada Place, Science World, totem/Inukshuk), Montreal (Mount Royal cross, Oratory, Biosphère, clock tower, basilica, spiral stair rowhouses), forest and alpine backdrops | Implemented (`biomes/toronto/`, `biomes/vancouver/`, `biomes/montreal/`, `biomes/forest/`, `biomes/alpine/`, `biomes/index.ts`) |
| 2026-12-25 | Elements refactored into per-biome `elements` catalogs (`id`/`weights`/`draw`) with `propSpacing` and shared `biomes/kit.ts`; more variety added per biome, props spaced out (204–225 px slots, 12% gaps), pine/cedar/redwood/maple crowns rebuilt without air gaps | Implemented (`types.ts`, `biomes/*/`, `scene-planner.ts`, `renderer.ts`) |
| 2026-12-25 | Coffee beans: per-pixel brown bean sprite (no yellow/star look); grade-aware deterministic 20 m bean schedule (rare on flats/descents, dense on steep/hard climbs) driving both pickups and banked XP/bean count | Implemented (`beans.ts`, `world.ts`, `scene-planner.ts`, `renderer.ts`) |
| 2026-12-25 | Real-scale signage: city street-name blades at exact `streets` intervals with ordered real street names (Toronto/Vancouver/Montreal/generic grids); 1 km postcard signs now read `KM n` | Implemented (`trails.json`, `trails.ts`, `scene-planner.ts`, `renderer.ts`) |
| 2026-12-25 | City-name gateway signs (TORONTO / VANCOUVER / MONTREAL) moved out of the repeating prop rotation into `placement: "start"` one-shot elements placed once just past the start line per lap | Implemented (`types.ts`, `biomes/kit.ts`, `scene-planner.ts`, `renderer.ts`, city `elements.ts`) |
| 2026-12-25 | **The Flatlands of Bore**: 17th trail and 10th active biome `flatlands` — a 100 km, 0 m-climb, 0.0%-grade-everywhere prairie route (Moderate, ~250 min, no street grid) for calm steady ERG mileage. Flat profile (`climbM: 0`, empty `waves`) parses to exact zero elevation/grade/gain with six flat zones (Bore Flats → The Longest Straight) and neutral `ZONE AHEAD` signs; new biome folder with 12 rural elements, patchwork-field/windbreak/grain-elevator/water-tower/wind-turbine backdrop, 4 verge variants, `propSpacing: 220` and `PROP_SCALE_BY_BIOME` 1.45 | Implemented (`trails.json`, `biomes/flatlands/`, `biomes/index.ts`, `types.ts`, `scene-planner.ts`, tests, docs) |
| 2026-12-25 | **London retheme + animated worlds**: the `city` biome is now **London** (`London Trail` 8 km, **London** 20 km, stable ids `city-trail`/`city-grand-tour`, internal biome id `city`) with Thames/Westminster/Hyde Park/Buckingham zones, London street grids and a `london-sign` gateway; backdrop rethemed to St Paul's, rotating London Eye, ticking Big Ben, Tower Bridge, embankment double-deckers + black cabs; London adds double-decker bus, black cab, Underground roundel, red K6 phone box, King's Guard, pigeons, Thames swan + sailing barge, bus-stop flag, street musician; every active biome gains 4–6 non-building/living elements (animals, boats, vehicles, skiers, farm machinery, weather) with ≥1 time-animated each and flatlands turbines/cow/tumbleweed now animate. New `ElementAnim` context + `anim?` 5th draw arg + `drawFar(t, reducedMotion)` args threaded through `renderer.ts`/`kit.ts`, deterministic and frozen to the rest pose under reduced motion and static previews; docs + tests updated | Implemented (`types.ts`, `biomes/kit.ts`, `renderer.ts`, all active `biomes/*/elements.ts` + `city-trail/backdrop.ts`, `trails.json`, `trail-template.ts`, tests, docs, README) |
| 2026-12-25 | **Universal workout creator (protocol v2)**: mixed ERG power (W start→end) and SIM gradient (% start→end, centi-percent ±20%) workout steps with backend ERG↔SIM switching on step boundaries; data-entry table + drag-and-drop workout map (block reorder, gap drops, template palette) over one draft; dual-lane ERG/SIM profile charts and ride/HUD target labels; fixed WebSocket frame-length mask bug (`0x3F`→`0x7F`) | Implemented (`screens/workouts.ts`, `screens/workouts/workout-draft.ts`, `components/power-profile.ts`, `screens/ride/workout-ride-view.ts`, `screens/hud.ts`, `packages/core/src/*`, `protocol/spec.json`, generated protocol, `server/src/{workout,workout_store,session,ws_server,ble_worker}.cpp`, tests, `docs/protocol.md`) |
| 2026-12-25 | **Game-mode workouts**: Start now asks No-nonsense mode (classic panel) vs Game mode on a map of your choosing (all offered routes with live previews, remembered choice); full-frame in-world workout view (`workout-game-view.ts`) overlays workout name/step/countdown, ERG/SIM target+ramp guidance, mixed profile/progress, next interval, Pause/Stop and live metrics while the map loops and the backend runner owns trainer targets | Implemented (`app/workout-launch.ts`, `screens/ride/workout-launch-dialog.ts`, `screens/ride/workout-game-view.ts`, `styles/workout-game.css`, `screens/ride.ts`, `screens/ride/hud-launcher.ts`, `main.ts`, tests) |
| 2026-12-25 | **Pop-out HUD pause, target/next prominence, customization**: pause/resume button in the HUD drives `setWorkoutPaused` (live state, offline/pending disabled, trainer auto-pause waits); current Target upgraded to a hero card (ERG/SIM badge, large value, ramp range, guidance/delta/cadence) and Next Set to a distinct larger card; Settings → Ride adds HUD size (Compact/Standard/Large) plus Cade cam / Next set / Live metrics toggles persisted in preferences and live-synced via `hud:preferences` with root size/visibility classes and wider Electron height clamps | Implemented (`app/hud-controls.ts`, `app/preferences.ts`, `screens/hud.ts`, `hud-main.ts`, `styles/hud.css`, `screens/settings.ts`, `styles/settings.css`, `hud-window.ts`, tests, docs, README) |
| 2026-12-25 | **Pop-out HUD gradient map + biome-matched Cade cam**: HUD gains a **Gradient map** panel (active workout: mixed ERG power + SIM grade-ramp interval profile with current-step highlight and live step marker; Free Ride: trail elevation profile with live rider marker driven by HUD-cadence `hud:ride-state` updates; hidden when idle/finished/unavailable) and the `hudGradientMap` preference toggle (default on, `hide-gradient-map` + height reflow) in Settings → Ride; Cade live cam gains distinct 192×88 pixel backdrops for all biomes (Brew headland/lighthouse/sea, London Eye/Big Ben/Tower Bridge skyline, pine ridges, aurora curtains + snow peaks, Toronto CN Tower/Rogers Centre lakefront, Vancouver sails/Lions Gate, Mount Royal cross/Oratory/rowhouses, redwood forest, alpine snow peaks, flatlands silos/turbines, parked neon), time-frozen under reduced motion. Biome context wiring: game-mode workouts push chosen map + live grade via `setHudIncline` (cleared on hide), standard workouts use last chosen workout map or deterministic non-Brew trail (`app/hud-biome.ts`), Free Ride unchanged; `drawElevationProfile` gained logical-size options, `drawPowerProfile` gained compact label-free/observe-resize options | Implemented (`app/hud-gradient.ts`, `app/hud-biome.ts`, `screens/hud.ts`, `game/pixel-trail/hud-scene.ts`, `game/pixel-trail/trail-profile.ts`, `components/power-profile.ts`, `styles/hud.css`, `screens/settings.ts`, `screens/ride.ts`, `screens/ride/workout-game-view.ts`, `game/pixel-trail/pixel-trail.ts`, `app/preferences.ts`, tests, docs, README) |
| 2026-12-25 | **World-anchored sliding terrain + locked signs**: replaced the live-pivot straight road line with a cached elevation-profile terrain curve sampled across the viewport, so hills/inclines slide through the world with scroll instead of the whole scene tilting/snapping to current grade; Cade leans to the local visible road tangent; props/beans/road marks/verges/landmarks/zone boards/street signs/gates are anchored to the terrain curve under their own x (lowest-footprint grounding for wide props; static scenery no longer bobs while intentional biome animations keep running); zone-sign board/posts/glyph + text lines share one fractional `translate(sign.x, sign.baseY)` anchor frame so sign art and writing are locked on inclines/descents (landmark/street signs audited/covered by tests) | Implemented (`scene-planner.ts`, `renderer.ts`, `renderer.test.ts`, planner/dynamic tests; docs/README updated) |
| 2026-12-25 | **HUD stops Free Ride when the ride ends/closes**: `app/hud-activity.ts` resolves workout/Free Ride activity phase, Cade pedalling (only online + running workout or riding Free Ride; paused/finished/closed/offline hold him still with frozen crank/wheels/scroll/time and no dust/wind streaks) and the progress line (Free Ride elapsed from `elapsedS`, idle `0:00 ready` instead of backend uptime/`free ride`); `HudScreen` clears route incline/trail/scene on `setHudRideState(null)` unless a workout owns the HUD, `PixelTrail.setActive(false)` stops/resets the session/loop and late-frame guard, new rides reset cached incline/trail id, and `HudLauncher` hides + clears ride/incline/snapshot state unconditionally on close/leave/dispose while `Loop forever`/`Ride again` re-push riding state | Implemented (`app/hud-activity.ts`, `screens/hud.ts`, `screens/ride/hud-launcher.ts`, `screens/ride.ts`, `game/pixel-trail/pixel-trail.ts`, tests, docs, README) |
| 2026-12-24 | Side-view camera pulled back (`VIEW_SCALE = 0.8`) so Cade is smaller and more world is visible; roadside props scaled at 0.76 (beans 0.85) to stay proportional to the rider; spacing, scroll speed, dashes, verge, landmark and pickups all follow the zoomed-out camera while the backdrop keeps its size | Implemented (`renderer.ts`) |
| 2026-12-24 | Map-journey scenery overhaul: Cade smaller (`RIDER_SCALE = 0.64`), road raised (`ROAD_Y = 188`) for more foreground/less sky, roadside props larger per biome (`1.35–1.65`) with size variation; jittered slots + gaps break the metronome; section-themed district prop mixes + new props (benches, bridge rails, rowboats, fences, stumps, cairns); bunting start/district arches, checkered finish gantry + strip, section-entry toasts; anchor gate for map progress | Implemented (`renderer.ts`, `biomes/*/`, `pixel-trail.ts`) |
| 2026-12-24 | Smooth/crisp rendering: game canvas backing store sized to device resolution (`DPR ≤ 2`, max 2880px, `ResizeObserver`) with 480×270 logical transform and `image-rendering: auto`; subpixel translations for scrolling props/beans/gates | Implemented (`pixel-trail.ts`, `pixel-trail.css`, `renderer.ts`) |
| 2026-12-24 | In-game HUD layout refresh: elevation map moved top-center; NEXT POSTCARD chip moved directly beneath the Ride Postcards stack (bottom-right); telemetry enlarged and exactly centered via 3-column HUD grid; added live **Grade** stat with signed % and center-origin bar | Implemented (`pixel-trail.ts`, `pixel-trail.css`) |
| 2026-12-24 | Route physics: speed and route progress now come from watts vs. resistance (`advanceRideSpeed` — drivetrain efficiency, rolling resistance, aero drag, gravity from live trail grade, rider weight + bike mass, 60 km/h cap, 20 ms substep integration with inertia). Grades slow/flatten speed; descents accelerate; trainer `SPEED`/`DISTANCE` no longer drive the virtual trail; cadence-only fallback kept | Implemented (`world.ts`, `pixel-trail.ts`) |
| 2026-12-24 | **Plan only (not implemented):** physical trainer grade resistance via FTMS `0x11` Set Indoor Bike Simulation Parameters, fixed concrete wind/rolling/aero constants (`wind 0`, `Crr 0.005`, `Cw 0.21`), dynamic grade only, ERG priority, WS `MSG_SET_TRAINER_SIM` + `TRAINER_MODE_SIM`, mock + BLE worker + renderer wiring and test plan | Planned — see `docs/plans/TRAINER_GRADE_RESISTANCE.md` |
| 2026-12-24 | Pop-out HUD lifecycle: **WORKOUT COMPLETE** / **TRAIL COMPLETE** states; auto-closes on workout stop / leaving Ride / returning to trail picker; route state + incline cached/cleared over IPC (`hud:ride-state`, `hud:incline`) | Implemented (`screens/ride.ts`, `screens/hud.ts`, `app/hud-state.ts`, Electron IPC) |
| 2026-12-21 | Fix pedal cadence clock: pedalAngle is in radians, so convert cadence rev/s to angular velocity with `2π` (`PEDAL_ANIM_FACTOR = 2π`) in both the game and HUD cam; previously it advanced by rev/s directly, so legs ran ~6× slow | Implemented |
| 2026-12-24 | Physical trainer grade resistance via FTMS `0x11` simulation mode: locked `wind 0` / `Crr 0.005 (50)` / `Cw 0.21 (21)` constants, live trail grade only clamped ±20 %, WS `MSG_SET_TRAINER_SIM` + `TRAINER_MODE_SIM` + trailing sim grade, ERG/workout priority, renderer `TrainerClient` eligibility/0.1 % + 500 ms throttle/≤1 Hz retry/release on picker/Home/finish, ERG pod `SIM · +x.x%` status | Implemented (`protocol/spec.json`, core protocol/client, `server/src/*`, `trainer-client.ts`, `pixel-trail.ts`, `free-ride-flow.ts`, `ride.ts`, `erg-pod-view.ts`); see `docs/plans/TRAINER_GRADE_RESISTANCE.md`; real-trainer feature bit 13 / weight validation remains |
| 2026-12-25 | **General category relabelled Custom**: the uncategorized/custom-rider category (wire value `0`, internal key `general`, preset/legacy fallback) now displays as **Custom** with the blurb "Your own workouts and anything without a focused category" across the library sidebar, category badges/headers, creator Category select and search labels; the General section inside it remains `Custom`, and wire/store formats and the `WORKOUT_CATEGORY_GENERAL` constant are unchanged | Implemented (`packages/core/src/workout.ts`, tests, docs) |
| 2026-12-25 | **Game mode equal-size workout cards**: the Game mode top HUD now places the current interval card and the Workout map card in two equal-width, stretched-height columns (`repeat(2, minmax(0, 1fr))`, `align-items: stretch`) instead of uneven 1.08fr/0.92fr columns, so their edges and heights align; the interval card centers its countdown/target block and the map keeps its per-set profile canvas with Next set pinned to the bottom edge. Responsive collapse below 880px is unchanged | Implemented (`styles/workout-game.css`, `tests/app/workout-game-layout.test.ts`, docs, README) |
| 2026-12-25 | **Workout library section buttons + classic full list (simplified taxonomy)**: pruned the 25 subcategories to 15 sections (at most two per category) — single-section categories (Base / Endurance, Recovery, Tempo, Sprint / Anaerobic, Mixed / Race, Warm-up / Opener, General) render the category heading itself as one toggle button, while Sweet Spot and Threshold split into Classic Blocks (staircase/ramps folded in) + Over-Under, VO2 Max into Classic Intervals + Micro-intervals, and Climb / Gradient into Hills & Repeats (rolling hills + hill repeats) + Summit & Mixed (summits/descents + mixed ERG + SIM); all 33 presets still map via stable ids with category-guarded structural fallbacks for custom/legacy/edited workouts in pure `workout-subcategories.ts`. The earlier compact quick-start rows and per-section List mode wording are removed: sections start collapsed as accessible buttons (label, blurb, count, chevron, `aria-expanded`/`aria-controls`) and opening a button renders that section's workouts with the classic full `.workout-item` cards (profile, badges, description, meta, Start/Edit/Delete); one section opens at a time (accordion), the open section survives re-renders and live FTP re-rating while visible, closes when filtered away, and saving a workout opens its section. Category/difficulty/time filters, live counts, creator, active badge and wire/store layouts are unchanged | Superseded 2026-12-25 by the split-pane Explorer; originally implemented (`packages/core/src/workout-subcategories.ts`, `screens/workouts.ts`, `screens/workouts/workout-filters.ts`, `styles/workouts.css`, `tests/app/workout-subcategories.test.ts`, docs, README) |
| 2026-12-25 | **No-nonsense workout cockpit + live Power × Heart Rate graph**: classic mode is reorganized into one compact panel (hero interval + power/cadence guidance, workout map + next, metrics dock, bottom graph) that fits ~1280×768 without scrolling; the metrics dock adds a live **Gradient** tile only for SIM steps (interpolated grade, ramp arrow/end, mini gauge, SIM badge) and hides it on ERG steps; a full-width canvas at the bottom overlays **Power and Heart Rate as filled volumes** colored per effort zone (power zones from stored FTP preference; HR bpm zones) over a rolling 3:00 window with sparse axes, current-value legend and zone chips, resetting per workout, freezing while paused, handling missing HR/stale samples, updating live (no rAF loop; skips hidden/paused redraws) and honoring reduced motion. Pure logic lives in `workout-live-chart.ts` / `workout-zones.ts` / `workout-gradient.ts` with unit tests; no "live" label, no protocol/store changes | Implemented (`screens/ride/workout-ride-view.ts`, `screens/ride.ts`, `components/{metric-card,workout-live-graph}.ts`, `app/{workout-live-chart,workout-zones,workout-gradient}.ts`, `styles/workout-ride.css`, tests, docs, README) |
| 2026-12-25 | **No-nonsense cockpit Option 3 top strip, averages, crisp map, distinct graph series**: the top band is now one row of cards with all content centered in each card — the interval card (step chip + ERG/SIM mode badge, countdown, totals, progress bar), Power and Cadence guidance cards with enlarged targets (0.66rem/700 target line, 0.98rem/900 value, 0.82rem ramp end; SIM steps show only grade values like `+0.0% → +0.5%` with neutral `Power free` guidance, no SIM-grade captions on the metrics), and a header-less stats card (no "Ride stats"/"Live" header) of compact centered cells: Heart Rate, Speed and Distance readouts in row 1 (clean label/value/unit, no sparklines), Avg Watts + Avg Speed running averages in row 2 (`app/workout-averages.ts`, reset on new workout/Repeat/idle, ignores missing/invalid samples, `—` placeholder, 1-decimal km/h or mph), and on SIM steps a third equal Gradient cell showing only the label + live grade value (gauge, needle, SIM badge, ramp detail removed; cell hidden entirely on ERG). The old bottom metrics dock ("Metrics · From your sensors") is removed; the workout map canvas draws its labels in device-pixel space with pixel-snapped sizes and redraws on DPR changes for crisp 1×/2× output; the bottom **Power × Heart Rate** graph draws Power as zone-filled volume columns with a crisp solid top edge and Heart Rate as one bold continuous magenta line (`HR_LINE_COLOR` / `--wp-hr-line`) with a dark casing, no HR fill, a magenta legend swatch/value and a "Power zones" chip row; layout wraps below ~800px and fits without scrolling at 1280×768/700/650 and 1000×768/700 for ERG and SIM | Implemented (`screens/ride/workout-ride-view.ts`, `screens/ride.ts`, `components/{metric-card,power-profile,workout-live-graph}.ts`, `app/{workout-averages,workout-gradient,workout-zones}.ts`, `styles/workout-ride.css`, `tests/app/workout-cockpit-layout.test.ts`, `tests/app/workout-averages.test.ts`, `tests/app/workout-gradient.test.ts`, `tests/app/workout-zones.test.ts`, docs, README) |
| 2026-12-25 | **Existing workout libraries gain the expanded sample catalog**: `workout_store.cpp` now writes a `V|2` seed-version header and migrates legacy `v1` files (the original three starter presets) once on load — appending the 15 newer classified presets, filling missing category/difficulty/description metadata on untouched legacy preset rows, preserving custom workouts, and leaving previously deleted legacy presets deleted; after the `V|2` save, deleting any preset persists on later loads | Implemented (`workout_store.cpp`, `workout_store.hpp`, `server/tests/unit_tests.cpp`, docs) |
| 2026-12-25 | **Route gates locked to sliding terrain**: start, section and finish gantries (plus the checkered finish strip) now draw in one fractional anchor frame at `translate(gate.x, terrainLineY(terrainLine, gate.x))` instead of rounding left/right/centre baselines and `topY` in absolute screen coordinates each frame. Posts/plates reach the local terrain under their feet with fractional heights, banner/bunting/checkers use stable local rows, and the finish strip shares the gate frame — eliminating whole-pixel vertical bounce of start/finish lines on inclines and descents | Implemented (`renderer.ts`, `renderer.test.ts`) |
| 2026-12-25 | **Workout classification & library filtering + 18-preset sample catalog**: persisted `category` (10 training categories + General), `difficulty` (Easy/Moderate/Hard/Extreme) and optional `description` for every workout (wire tail fields in `SAVE_WORKOUT`/`WORKOUT_LIST`, extended `W` store lines, legacy defaults General/Moderate/empty), creator metadata row (category/difficulty/focus) with validation, and keyboard-accessible library filter chips by category/difficulty/time (≤20 / 20–40 / 40–60 / 60+ min) grouping cards by category with badges, descriptions, live counts, clear-filters and empty-filter states. Seeded catalog grows from 3 to 18 presets (14 ERG with ramps, 3 SIM-gradient climbs/hills, 1 mixed ERG+SIM race simulation) keeping `preset-warmup`, `preset-threshold` and `preset-sweetspot` intact and covering every category, difficulty and duration bucket | Implemented (`packages/core/src/{workout,protocol}.ts`, `protocol/spec.json`, generated protocol, `server/include/{workout,workout_store,protocol}.hpp`, `server/src/{workout,workout_store,session}.cpp`, `screens/workouts.ts`, `screens/workouts/{workout-draft,workout-filters}.ts`, `styles/workouts.css`, `scripts/protocol_smoke.mjs`, tests, `docs/protocol.md`, `docs/WORKOUT_EXPERIENCE.md`, `README.md`) |
| 2026-12-25 | **Workout variety catalog + version-aware seed v3 migration**: seeded catalog grows 18 → 33 presets (+15 v3: Ten-Minute Flush recovery, Cadence Drill Spin, 2 h Progressive Long Ride, Tempo With Surges, Sweet Spot 2x15 / Over-Under / Staircase, Threshold 2x20 / Ramps, VO2 4x4 / 40-20 Micros, Neuromuscular Sprints, Microbursts 2x8, SIM Mountain Up & Down, mixed Low-Cadence Grind), spanning 5–120 min with 27 ERG / 4 SIM / 2 mixed; store header is now `V|3` and every catalog preset carries `introduced_version` so v1 files gain v2 + v3 presets without resurrecting deleted legacy presets, v2 files gain only v3 presets (deleted v2 presets stay deleted; edited preset steps/metadata and custom workouts preserved), and v3 files are never re-seeded; stored preset difficulties are refreshed to the stricter 200 W reference labels | Implemented (`server/src/workout_store.cpp`, `server/include/workout_store.hpp`, `server/tests/unit_tests.cpp`, docs) |
| 2026-12-25 | **FTP-aware, stricter difficulty labels**: `workoutEffort` / `effectiveWorkoutDifficulty` / `workoutEffortSummary` (core) compute duration-weighted avg %FTP, 4th-power IF-like intensity, peak %FTP and TSS-like load (hours × IF² × 100) from ERG targets/ramps, SIM grade estimates (clamp(58 + 7.5 × grade%, 30, 180)) and mixed steps; effective tier thresholds: Extreme when (load ≥ 90 and IF ≥ 0.85) or (IF ≥ 1.0 and load ≥ 75), Hard when load ≥ 40 or (peak ≥ 1.0 and load ≥ 25), Moderate when load ≥ 15 or (peak ≥ 0.85 and load ≥ 8), else Easy — with stored difficulty used only as a no-timed-steps fallback. Library cards, difficulty chips (with live facet counts), empty states and the creator preview use effective difficulty at the rider's stored FTP preference (no on-screen FTP banner) and re-rate live via `onPreferencesChange` when FTP changes in Settings; the creator's manual difficulty selector is replaced by a live auto readout and `withDerivedDifficulty` syncs stored difficulty on Save; wire/store layouts are unchanged | Implemented (`packages/core/src/{workout-effort,index}.ts`, `screens/workouts.ts`, `screens/workouts/{workout-filters,workout-draft}.ts`, `styles/workouts.css`, tests, docs) |
| 2026-12-25 | **Wider, shorter pop-out HUD cockpit**: replaced the tall 580px-wide single-column HUD (Compact 580×361, Standard 580×436, Large 580×526 active workout) with a wide, short strip of aligned equal-height cards (Compact 920×~165, Standard 1120×~195, Large 1280×~239 active workout; content-driven height): shared card system (padding, 8px radius, 2px border, header row, type scale) across Step & timer, a **combined Target & Power** card (target + mode badge/ramp, live power, cadence strip in one container), compact Gradient map card (44/56/72px canvas), compact Next set card, and a small Cade live cam mini-card; full-width six-tile metrics footer + status chip; pure `hud-layout.ts` presets, visibility height estimates, work-area clamps, anchor/restore-by-size and live preset resize (`hud-window.ts`, `hud-session.ts`), responsive centered card wrapping on narrow displays; all visibility toggles, pause/resume, Free Ride, finished and reduced-motion behavior preserved | Implemented (`clients/desktop/electron/{hud-layout.ts,hud-window.ts,hud-session.ts}`, `screens/hud.ts`, `styles/hud.css`, `screens/settings.ts`, `tests/app/hud-layout.test.ts`, docs, README) |
| 2026-12-25 | **Split-pane Explorer workout library (Option B)**: replaced the top chip-filter panel + category accordion with a two-pane Explorer — a 15.2rem sidebar (live case-insensitive token-prefix **Search workouts…**, **Categories** tree with count pills and teal active state, nested Classic Blocks / Over-Under / Micro-intervals / Hills & Repeats / Summit & Mixed section buttons for multi-section categories, and stacked accessible **Difficulty** / **Time** `<select>` rows with live FTP-aware difficulty counts) beside a max-65rem main pane (selected category title/blurb, live “Showing X of Y workouts” count, compact classic `.workout-item` cards with 140px profile strip, badges, description, nowrap meta segments, Start/Edit/Delete and active state, 0.6rem gaps, and an empty panel with a clear search/filters button). Pure `workout-explorer.ts` (`createDefaultExplorerState`, `searchTokens`, `workoutMatchesSearch`, `selectWorkoutExplorer`) handles search over names/ids, descriptions, category/section labels, effective difficulty, preset/custom tag, clock and ERG/SIM/mixed mode words, sidebar counts from search + difficulty + time, difficulty-option counts from search + time (ignoring difficulty), and selection fallback (explicit selection kept while non-empty; then a matching sibling section in the same category; then the first matching category/section in catalog order; zero matches keeps the selection and shows the empty state). Default view is **Sweet Spot → Classic Blocks** (3 cards, 33 total). Typing keeps focus/caret (persistent Explorer frame; only sidebar/pane contents re-render); saving clears search/filters and selects the saved workout's category/section, cancelling Edit keeps state, deleting falls back gracefully; FTP changes re-rate cards/counts/options live; responsive below 840px stacks the sidebar with a two-column category grid and side-by-side filters, collapsing to one column below 440px. Removed obsolete chip/accordion helpers, CSS and redundant category bucket param; `workout-subcategories.ts`, creator, protocol/backend and wire layout unchanged | Implemented (`screens/workouts.ts`, `screens/workouts/workout-explorer.ts`, `screens/workouts/workout-filters.ts`, `styles/workouts.css`, `tests/app/workout-explorer.test.ts`, `tests/app/workout-filters.test.ts`, `tests/app/workout-subcategories.test.ts`, docs, README) |
| 2026-12-26 | **Roomier, wider No-nonsense cockpit with bigger targets**: the classic workout screen widens to `min(74rem, calc(100vw - 3rem))` (class `workout-standard-mode`, top bar aligned; Free Ride/game mode/Home/Workouts/Settings keep their widths); the hero strip grows to ~125px on desktop with taller centered stat cells, larger guidance targets (target line 0.66→0.72rem, value 0.98→1.2rem at weight 900, unit 0.74→0.86rem, ramp end 0.82→0.96rem; 1.14rem on ≤720px-tall windows), wider/taller map and graph canvases, and height tiers (≤790px, ≤720px, ≤670px) so 1280×768 (panel 1184×~629px ending ~715px, hero 124.8px), 1280×700, 1280×650 and 1000×768/700 fit with no scroll; the countdown row no longer wraps so pausing keeps the hero height stable, and the ≤800px wrapped layout is compacted to fit 760×768 without overflow | Implemented (`screens/ride.ts`, `styles/workout-ride.css`, `tests/app/workout-cockpit-layout.test.ts`, docs, README) |
| 2026-12-26 | **Gradient climb catalog + seed v4 migration**: seeded catalog grows 33 → 38 presets with five new Climb / Gradient sessions (SIM Twin Peaks, Tempo Climbs 3x6, Rolling Descents and Staircase Summit plus mixed ERG+SIM Power Climbs), mapped into the existing Hills & Repeats (4) and Summit & Mixed (6) sections so the library keeps 15 sections; store header is `V|4` with per-preset `introduced_version` 4 so v1/v2 files gain newer presets, v3 files gain only the five new gradient presets, v4 files never re-seed, and deletions/edits/custom workouts are preserved | Implemented (`server/src/workout_store.cpp`, `server/include/workout_store.hpp`, `server/tests/unit_tests.cpp`, `packages/core/src/workout-subcategories.ts`, renderer tests, docs/README) |
| 2026-12-26 | **Local ride summary capture + End & Save leave guard (Step 1)**: pure `RideSummaryAccumulator`/`RideCaptureController` save one UUID-keyed activity per ride session through `window.caferide.activities` to an Electron-main SQLite store (`node:sqlite`, WAL, schema v1); workouts auto-save once on FINISHED, End & Save stores unfinished workouts (`completed: false`), Exit without saving/Stop discard and late runner frames are suppressed; Free Ride natural finish auto-saves, Home mid-ride prompts Cancel / Exit without saving / End & Save, Loop forever resumes and extends the same activity id, and Trails mid-ride still discards; no History UI, cloud/auth or raw streams yet | Implemented (`clients/desktop/electron/{activity-contract,local-store,activity-service,main,preload,hud-contract}.ts`, `clients/renderer/src/app/{ride-summary,ride-capture}.ts`, `screens/ride.ts`, `screens/ride/free-ride-flow.ts`, `game/pixel-trail/pixel-trail.ts`, `main.ts`, tests, docs) |
| 2026-12-26 | **Bike Locker shell + local History / Progress + Rider (Step 3)**: Home's third card opens `#screen-bike-locker` with registry-driven **History** (default) and **Rider** tabs only (no dead Gear/Appearance/Account placeholders); History pages `activities.list` (200/page, max 1,000) with optional `stats()`, uses local calendar-day 7-day / 30-day windows (default All time) shared by the five summary tiles and a dependency-free SVG distance chart (7/30 daily bars, All time 12 seven-day bars ending today), lists rides newest first 50 at a time with expandable complete stats + provenance and `—` for missing metrics, and refreshes on entry, manual Refresh and throttled window focus; Rider saves a validated draft (name, units, weight, FTP) through the existing preferences store; Home remains a 3-column grid with Free Ride / Workouts / Bike Locker in row 1 and Settings in row 2 column 1, ready for a fifth Friends card | Implemented (`screens/bike-locker*`, `styles/bike-locker.css`, `screens/home.ts`, `styles/home.css`, `app/router.ts`, `main.ts`, tests, docs/README) |
| 2026-12-27 | **Bike Locker Gear + cloud gear sync (Step 6)**: Gear tab (History/Rider/Gear/Account) adds bikes/shoes/trainers/other with add/edit validation, color swatches/hex, default/retired coupling, Set default, Retire/Reactivate, inline-confirm Delete (retry stays open on failure), unit-aware derived mileage + ride counts, sync strip + Sync now; main-process SQLite migration v3 + `GearService`/`window.caferide.gear` owner-scoped CRUD; new rides inherit the scoped default gear, explicit foreign/unknown gear ids dropped, History details show gear names; cloud sync uploads gear before rides (always non-default upsert + `set_default_gear` RPC), downloads/merges/deletes gear before rides, backfills first-upload ride gear links, pushes mileage snapshots, claims guest gear/rides on sign-in, retries via `sync_queue` with gear counts in `SyncStatus`; ownership checked locally and by RLS/trigger; 938 renderer tests + 79-check local-Supabase Electron E2E; appearance/rider-profile sync still pending | Implemented (`clients/desktop/electron/{activity-contract,activity-service,gear-contract,gear-service,gear-runtime,local-store,sync-*,main,preload,hud-contract}.ts`, `clients/renderer/src/app/gear-bridge.ts`, `screens/bike-locker/{sections,gear-model,gear-view,history-model,history-view,sync-model,account-view}.ts`, `styles/bike-locker.css`, tests, docs/README) |
| 2026-12-27 | **Bike Locker profile + appearance sync and in-game colours (Step 7)**: Rider adds default visibility, leaderboard opt-out, read-only handle and profile sync strip; new Appearance tab edits versioned rider/bike colour JSON with palette/hex validation, live preview, Reset/Discard/Save and sync strip; main-process SQLite migration v4 `rider_profiles` + `ProfileService`/`window.caferide.profile` + `app/profile-client` mirrors existing preferences and hydrates Settings/Home/HUD/History/game live; cloud sync runs profile upload/download first (owner RLS UPDATE/own-row SELECT, dirty-local-wins, newer-cloud LWW, guest-edit claim, retry/backoff + profile status counts, auth projection kept aligned); `drawCadeRider`/`drawScene`/`drawHudCadeScene` apply jersey/helmet/shorts/frame/accent/wheels deterministically in Free Ride, game mode, HUD and previews while preserving biome art/reduced motion; 993 renderer tests + local-Supabase Electron E2E (guest claim/upload, cross-device hydration/LWW, sign-out isolation, user-C RLS, 390px/reduced-motion, console clean) | Implemented (`clients/desktop/electron/{appearance-contract,profile-contract,profile-service,profile-runtime,auth-service,local-store,sync-*,main,preload,hud-contract}.ts`, `clients/renderer/src/app/{preferences,profile-bridge,profile-client}.ts`, `screens/bike-locker/{sections,appearance-model,appearance-preview,appearance-view,profile-sync-strip,rider-model,rider-view,account-view,sync-model}.ts`, `game/pixel-trail/{renderer,hud-scene,pixel-trail,trail-preview}.ts`, `screens/{hud,bike-locker}.ts`, `screens/ride/workout-game-view.ts`, `styles/bike-locker.css`, tests, docs/README) |
| 2026-12-27 | **Windows NSIS configuration + backend/DLL staging seam (packaging Step 7):** `clients/desktop/package.json` configures an unsigned assisted per-user-default NSIS installer (`CafeRide-Setup-${version}.${ext}`, `asInvoker`, desktop/Start Menu shortcuts, uninstaller, keeps app data, `icon.ico`) with a real multi-size `resources/icon.ico` (16–128 DIB + 256 PNG) from the 512×512 PNG, explicit deferred signing/SmartScreen docs and firewall-prompt notes; root/desktop `package:win` now fail clearly on non-Windows hosts via `scripts/check_packaging_host.mjs`. `scripts/build_packaged_backend.mjs` stages `backend/win32/caferide-backend.exe` and (on Windows) parses PE import/delay-import tables with pure helpers in `scripts/packaged_backend_deps.mjs`, copies resolved non-system DLLs (SimpleBLE/OpenSSL/MSVC runtime when found) into `staging/lib` → `resources/lib` (Electron `PATH` seam), verifies staged imports, and stops early with a clear POSIX-sockets blocker because the C++ backend still needs its Winsock port | Implemented (`clients/desktop/{package.json,resources/icon.ico}`, `scripts/{build_packaged_backend.mjs,packaged_backend_deps.mjs,packaged_backend_deps.d.mts,check_packaging_host.mjs,check_packaging_host.d.mts}`, root `package.json`, tests, docs/plan); verified on Linux: JSON/node syntax, host guard, renderer tsc/tests/build (new `windows-packaging-config.test.ts` + PE/DLL helper tests), desktop build, protocol check, `package:dir` + `package:smoke -- --skip-build` (29/29); actual Windows `.exe`/NSIS installer/runtime/DLL discovery/firewall prompt/WinRT BLE, Windows CI packaging and signing/SmartScreen unverified |
| 2026-12-27 | **Home cosmetic refresh + Trail Reel attract backdrop:** Home backdrop replaced by a deterministic looping demo reel of Cade riding fast across all 18 trails / 10 biomes via shared `drawScene` (biome round-robin clip order, 6.4 s clips, 1.1 s crossfades, rider appearance, window/visibility pause, one frozen frame under `prefers-reduced-motion`), framed slightly zoomed so Cade rides in the clear left lane beside the menu with no bottom caption; title is a hand-built pixel-art `CafeRide` wordmark SVG (cream/amber extruded pixel paths, semantic hidden heading text, no remote/system display font), surrounding kicker/tagline/card titles use the local pixel-mono stack, standalone Cade cup logo has no tile/border/glow, and Settings + Friends are centered as the second row of a six-track grid at the same card width with the single-column ≤760px stack preserved | Implemented (`screens/{home-backdrop,home-wordmark,home}.ts`, `styles/home.css`, `tests/app/home-screen.test.ts`, `tests/app/{bike-locker-screen,friends-wiring}.test.ts`, docs/README) |
| 2026-12-27 | **Mount Neverest flat warm-up + Mount Sometimesest alpine route (18th trail):** `trails.json` profiles support optional `flatStartM`/`transitionM` warm-up plateaus (exact 0 m / 0.0% grade for the opening kilometres, smoothstep transition into the authored climb); Mount Neverest (20 km, +1,218 m, 13.7% max, Extreme) adds a 1.5 km `Base Camp Warm-up` and 2 km transition while keeping its summit max grade, climb and finish; new **Mount Sometimesest** (`mount-sometimesest`, 16 km, +485 m, 6.0% max, +4.6% finish, Hard, ~50 min, `alpine` biome, 1.5 km `Meadow Warm-up` then Wildflower Meadows → Marmot Ridge → Lake Overlook → Sunny Summit) is offered in the trail picker, Home Trail Reel and game-mode map picker; alpine catalog gains sunny wildflower meadows, wooden picnic tables, cozy timber chalets and an animated friendly marmot (static props stay static, marmot freezes under reduced motion); tests/README/docs updated | Implemented (`trails.json`, `trails.ts`, `biomes/alpine/elements.ts`, tests, docs, README) |
| 2026-12-27 | **Friends + leaderboards/privacy (Step 8)**: new top-level **Friends** screen (Home fifth card, now centered beside Settings on row 2) with Friends / Leaderboards / Privacy tabs; main-process social service/client/runtime over reviewed RPCs with fixed error messages and account-scoped SQLite cache migration v5 (friends/requests/blocks/leaderboard + meta, stale-while-revalidate); requests by handle (trimmed/case-insensitive validation), accept/decline/cancel, remove, two-step block/unblock; friends-only unit-aware leaderboards for distance/time/elevation/TSS/rides × weekly/monthly/all-time with server-enforced opt-out/visibility/private-ride filtering and immediate cache invalidation on friend/profile changes; Privacy panel edits default visibility + leaderboard opt-out through preferences/profile sync (+ sync pass, live Account/Rider/header), blocked list Unblock; additive migration 0004 (`list_friends` +`friendship_id`, `list_blocked_users`), signed-out/unavailable messaging and DOM/cache isolation on sign-out; 1,043 renderer tests + 276 RLS assertions + 54-check local-Supabase Electron E2E across three accounts; Strava deferred to Step 9 | Implemented (`clients/desktop/electron/{social-contract,social-service,social-client,social-runtime,local-store,sync-service,sync-runtime,main,preload,hud-contract}.ts`, `supabase/migrations/0004_social_blocks.sql`, `supabase/tests/rls_test.sql`, `clients/renderer/src/app/social-bridge.ts`, `screens/friends.ts`, `screens/friends/{sections,model,friends-list-view,leaderboard-view,privacy-view}.ts`, `screens/{home,bike-locker/account-view}.ts`, `app/router.ts`, `main.ts`, `styles/{home,friends}.css`, tests, docs/README) |
| 2026-12-27 | **Packaged smoke test + Linux beta acceptance (packaging Step 5):** `scripts/package_smoke.mjs` (root `npm run package:smoke`, `--skip-build`, `--app <executable>`) launches the packaged Linux app with isolated temp HOME/XDG/`--user-data-dir`/DB/workouts/backend-log and `CAFERIDE_BACKEND_ARGS=--mock` (auto-starting private Xvfb when headless), drives dashboard + HUD over CDP with console-error collection, and checks packaged `file://` renderer/HUD loads, dynamic loopback bundled backend + `Ready · 5 sensors`, backend log/process/no-error banner, reduced-motion CSS, local SQLite history record/History UI + persistence across relaunch, HUD snapshot replay + live IPC preferences/incline/ride-state + clean hide, clean window-close quit with no orphan processes, and guaranteed temp/process cleanup on failure or SIGINT; CI Ubuntu runs the packaged smoke with Xvfb and unchanged job names | Implemented (`scripts/package_smoke.mjs`, root `package.json`, `.github/workflows/ci.yml`, `docs/PACKAGING.md`, `docs/ARCHITECTURE.md`, plan progress); verified protocol check, node/bash syntax checks, renderer tsc + 1,175 tests + build, desktop build, `package:prepare`/`package:dir`/`package:smoke` (29/29 checks), `package:linux`, and extracted `.deb`/AppImage runtime smokes (29/29 each); real BLE hardware, clean-machine/no-system-deps, direct FUSE AppImage + non-`--no-sandbox` launch, macOS/Windows, signing/notarization and auto-update remain unverified |
| 2026-12-27 | **macOS bundle/dmg configuration + Bluetooth permissions (packaging Step 6):** `clients/desktop/package.json` configures an ad-hoc `dmg` beta (`identity: "-"`, `hardenedRuntime: false`, `notarize: false`, category `public.app-category.healthcare-fitness`), commits a valid multi-size `resources/icon.icns` generated from the 512×512 PNG, and adds root/desktop `package:mac:arm64`/`x64` scripts; `mac.extendInfo` adds `NSBluetoothAlwaysUsageDescription`/`NSBluetoothPeripheralUsageDescription` to the Electron app while the backend keeps its embedded `server/Info.plist` (now embedded via `__info_plist` on every Apple build including mock-only). macOS backend staging resolves and bundles all non-Apple dynamic deps (pure helpers `packaged_backend_deps.mjs`, SimpleBLE-family/OpenSSL `libcrypto`) under `resources/lib` with `@loader_path/../../lib`/`@loader_path` rewrites, LC_RPATH and no absolute build-host paths; backend manager `DYLD_LIBRARY_PATH` seam documented/tested and `bootstrap_simpleble.sh` macOS notes added. The required `TypeScript & desktop (macOS)` CI job gained an unpacked `.app`/Info.plist/backend/icon/app-config/asar/otool layout check (mock-only, Homebrew OpenSSL, ad-hoc signing on PRs) without changing its name | Implemented (`clients/desktop/{package.json,resources/icon.icns,resources/THIRD_PARTY_NOTICES.txt}`, `server/CMakeLists.txt`, `scripts/{build_packaged_backend.mjs,packaged_backend_deps.mjs,packaged_backend_deps.d.mts,bootstrap_simpleble.sh}`, root `package.json`, `.github/workflows/ci.yml`, `clients/renderer/tests/app/{macos-packaging-config,packaged-backend-deps,backend-config}.test.ts`, docs/plan); verified on Linux: YAML/JSON/node/bash syntax, package config/icon/plist pure tests, renderer tsc/tests/build, desktop build, protocol check, `package:dir` Linux packaging + packaged smoke; actual macOS `.app`/DMG launch, Gatekeeper, clean-Mac runtime, TCC Bluetooth prompt, real BLE hardware and Developer ID signing/notarization unverified on this Linux host |
