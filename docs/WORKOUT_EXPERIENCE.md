# CafeRide — User Workout Experience

> **Status:** Living design document · **Updated:** 2026-12-21  
> Related: [`ARCHITECTURE.md`](ARCHITECTURE.md) · [`protocol.md`](protocol.md) ·
> Free Ride sample: [`mockups/free-ride-pixel-progress.html`](mockups/free-ride-pixel-progress.html)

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

- **Home** — cozy title screen over an animated pixel-art **Brew Bay backdrop** (480×270
  canvas cover-scaled to the window: sunrise sky bands, sun + sea shimmer, drifting
  clouds, lighthouse headland, sailboat, boardwalk with palms and the striped beach
  café). Pixel-art **Cade head logo** (coffee-cup mascot with steam, face, bean sleeve,
  handle), `CafeRide` wordmark, short tagline, optional "Welcome back, <name>" greeting
  from the rider profile, three large game-menu tiles (Free Ride / Workouts / Settings —
  icon, title, one-line subtitle, arrow) and a small connection status pill. Animation
  pauses when Home is hidden and freezes under `prefers-reduced-motion`.
- **Settings** — organized into three sections in a sidebar tab layout:
  - **Rider:** name, units (Metric / Imperial — drives speed/distance/weight display in
    the game HUD, pop-out HUD and workout metric cards), weight (kg/lb), FTP (W).
  - **Ride:** default Pixel Trail camera (Chase / Side) and a toggle for Cade in the
    pop-out HUD.
  - **Sensors:** trainer/power, heart-rate and cadence device groups with Scan/Select.
  Preferences auto-save to `localStorage` (`caferide.preferences.v1`) and are mirrored
  to the pop-out HUD via Electron IPC; sensor selections remain in backend prefs.
- **Workouts library** — preset and custom workouts with metadata, colored power-profile
  strips, Start / Edit / Delete.
- **Inline workout editor** — name plus a vertical list of step rows (label, duration,
  start/end power, ramp toggle, cadence), validation and Save/Cancel.
- **Ride screen** — Free Ride is now a **full-frame 16:9 Pixel Trail game stage**: the
  stage spans the full content width, live stats (Power, HR, Cadence, Speed, Distance)
  sit inside the game window as an in-world pixel HUD, and the manual **ERG pod is
  integrated into the stage** (bottom-left). The external metric cards below the stage
  are hidden in Free Ride. Active workouts hide the game stage and use the workout
  panel: step/countdown, live power/cadence with target guidance (±5 tolerance),
  progress bar, colored profile with per-set labels + power/cadence/time, Next card,
  Pause/Stop, with the live metric cards shown below. The stage's control slot is
  structured to host workout controls when workouts move into the game frame.
- **Completion card** — Repeat / Back to Home.
- **Leave guard** — Cancel / Exit without saving / End & Save (currently calls a
  `saveRidePlaceholder()` no-op).
- **HUD** — compact always-on-top overlay with active workout step, countdown, live
  targets, next set, a **Cade live cam** (pixel canvas: 1:1 cadence pedaling, speed
  wheel/ground motion, incline slope + rider tilt), a six-tile metrics grid (Power,
  HR, Cadence, Speed, Dist, Incline) and idle status/free-ride line.
- **Windowed dashboard** — content scales fluidly with viewport; Free Ride takes the
  full frame with the Pixel Trail game (16:9 stage, in-world stats, integrated ERG);
  active workout mode has no progress companion yet.
- **Sensor model** — trainer, HR, and cadence connect as independent BLE slots; dedicated
  cadence owns the cadence metric while connected, otherwise trainer cadence is used.

### Current gaps this doc addresses

- Workout editor is form-only; no visual manipulation or richer authoring tools.
- Completed workouts are not recorded; "End & Save" is a placeholder.
- Pixel Trail progression is session-only; no ride history, progress totals, streaks,
  goals, or personal records persisted yet.
- Workouts / fullscreen focus still lack a companion progress view (Pixel Trail is Free
  Ride + windowed/all-window v1; visual tuning pending).
- Storage is JSON files (`~/.caferide/workouts`, prefs) with no accounts/sync.

---

## 3. End-to-end user flows

### 3.1 Create / edit a workout

```
Home → Workouts → New workout (or Edit on an existing workout)
      → Workout builder [Proposed: interactive timeline + inspector]
      → Validate → Save
      → Library (new/updated card) → Start workout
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
| Steps per workout | `u8` count (≤255) |
| Step duration | `u16` seconds (1–65535) |
| Power | `u16` watts (`start`/`end`; flat when equal) |
| Cadence target | `u8` rpm (`0` = no cue) |
| Name / label | length-prefixed UTF-8 strings |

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

When ride recording lands, **End & Save / Save & exit** becomes real:

1. Stop/pause trainer ERG and finalize the ride session.
2. Persist ride summary, step summaries, samples/aggregates, and derived progress.
3. Show summary (time, distance, avg power, work/kJ, HR, cadence, completion, PRs).
4. Clear the active ride session; resume normal Home state.

### 3.4 Leave while a workout is active

- Opening leave navigation presents: **Cancel** / **Exit without saving** / **End & Save**
  (wording for finished workouts: Save & exit).
- Exit without saving ends the workout; if ride recording exists, discard the in-progress
  session explicitly (no silent save).
- Cancel returns to the active ride.
- If sensor disconnects during a workout: trainer loss auto-pauses and shows "Sensor
  disconnected" (Dismiss / Scan); companion HR/cadence loss does not pause the workout.

### 3.5 Recover an interrupted ride [Proposed]

If the app/backend quits mid-ride, an `active` ride row remains locally. On next launch
offer **Resume / Save / Discard** (with how long ago it was active). Never silently
overwrite an unfinished session.

---

## 4. Interactive workout builder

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
  tokens/theme-aware; honor `prefers-reduced-motion`.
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

### 5.6 Free Ride sample: "Pixel Trail" endless pixel progress [Implemented — v1]

**Status update (2026-12-21):** wired into the renderer's Free Ride view.

- **User preferences module [new]:** `clients/renderer/src/app/preferences.ts` owns the
  typed profile/preferences (`riderName`, `units`, `weightKg`, `ftpW`, `camera`,
  `hudCadeCam`), validation/normalization, unit conversion helpers, change events and
  HUD sync. Settings edits apply live: the in-game telemetry HUD, workout metric cards
  and pop-out HUD switch to mph/mi when Imperial is chosen; changing the default camera
  updates an open game; toggling Cade in the HUD hides/shows the live cam (HUD shrinks
  to just the metrics grid). The legacy `caferide.trail.camera` key still mirrors the
  camera preference.
- **Pixel Trail module:** `clients/renderer/src/game/pixel-trail/` (self-contained game section):
  - `pixel-trail.ts` — DOM/HUD controller, telemetry bridge, session lifecycle, RAF
  - `world.ts` — pacing/XP tunables, `worldInfo()`, reward/milestone helpers
  - `renderer.ts` — canvas scene orchestration, sky/ground/beans/landmark/rider
  - `biomes/` — one module per biome (`brew-bay.ts`, `pinewood-pump.ts`,
    `neon-espresso.ts`, `aurora-ascent.ts`) + loop/registry `index.ts`; each owns its
    palette, pixel stamp and `drawFar`/`drawProp`/`drawVerge` hooks
  - `types.ts` — shared types (`BiomeId`, `TrailCamera`, `VisualState` incl. `lookX`)
  - `renderer.ts` — side-scroller scene + shared sky/parallax (480×270 logical canvas)
  - `renderer-chase.ts` — third-person chase-camera scene (new default view)
  - `feedback.ts` — shared metric-driven overlays (heart-rate vignette, zone colours)
  - `pixel.ts`, `index.ts`, `pixel-trail.css`
- **Placement (edge-to-edge Free Ride):** `RideScreen` mounts the game card as the ride's
  main content. In Free Ride the screen becomes a fixed **full-viewport layer** — the
  canvas covers the entire window/app area (no body padding, card chrome or scrollbars)
  and uses `object-fit: cover` with a camera-aware crop (centre for chase, 25% for side
  view so the rider stays in frame in tall windows). **Free Ride hides the external top
  bar** so the game frame owns the whole view below the window chrome and replaces the
  previous ERG-panel + trail + metric-cards stack.
  - **Menu + pop-out HUD are inside the game frame:** a slim pixel menu bar at the top
    of the stage holds `‹ Home`, live connection status (dot + text), and the
    `Pop out HUD / Hide HUD` action (`PixelTrail.homeBtn` / `PixelTrail.hudSlot`, wired
    by `RideScreen`). Workouts keep the top-bar Home/status/HUD buttons.
  - **Screen-wide arcade theme [new]:** the rest of the dashboard (Home cards, Workouts
    library + editor, Settings sensor groups, active workout panel + metric cards, modal
    dialogs, and the pop-out HUD) shares the game's dark-navy / amber / teal / coral
    palette, pixel keycap buttons, hard offset shadows, square chips and monospace
    display labels (tokens in `styles/tokens.css` + `styles/base.css`).
  - **ERG pod is inside the game frame:** `PixelTrail.ergSlot` is a placeholder in the
    stage's bottom HUD; `RideScreen` appends `#erg` into that slot, so manual ERG toggle,
    slider and target render in pixel-styled chrome inside the stage. The slot is the
    designated mount point for future in-game workout controls too.
  - **External metric cards hidden in Free Ride:** the in-world telemetry bar is the
    single stats surface while riding free; the cards only appear for active/finished
    workouts, which still show the dedicated workout panel and hide the game stage.
  - `RideScreen.onShow/onHide` pause/resume the game loop; visibility is gated to the
    Ride screen and Free Ride mode.
- **Live data & adaptive motion:** uses telemetry `POWER`, `CADENCE`, `SPEED`,
  `DISTANCE` samples. Each Free Ride entry starts a fresh local session with the current
  backend distance as baseline; elapsed/trail progress advances only while the source is
  connected. If no distance sample is available, it integrates live speed as a fallback.
  **World scroll is driven by the rider's real speed at `34 px per meter`** (tuned in
  `world.ts`): ~283 px/s at 30 km/h (≈2.8× faster than the original 12 px/m pace),
  ~142 px/s at 15 km/h and ~425 px/s at 45 km/h, so every km/h change visibly changes
  the pace of the road, props, pickups and wind streaks, and coasting/stopping freezes
  it. If the trainer reports no `SPEED` sample, speed is estimated from live power
  (12 + 0.075 W km/h) or cadence (0.24 km/h per rpm) so the world still follows rider
  effort. **Pedal strokes are synced 1:1 with cadence** (one full crank
  revolution per pedal revolution; `PEDAL_ANIM_FACTOR = 2π` radians per crank
  revolution, cadence eased quickly at 10/s so the legs never lag the HUD number),
  and wheels spin in proportion to road speed. Legs, crank arms and wheels always
  animate while online — even under
  `prefers-reduced-motion` — because they are direct effort feedback (reduced motion
  only strips decorative bob, dust, steam, wind lines and the HR vignette). The chase
  view now draws a chainring, two 180°-apart crank arms and pedals so every stroke is
  unmistakable from behind. Prop/bean/dash spacing was widened to keep composition
  readable at the faster scroll. Network/trainer disconnect freezes progression and
  shows a `WAITING FOR TRAINER…` overlay.
- **Smooth simulation & metric-driven feedback [new]:** raw sensor samples are eased
  (power, cadence, speed, HR) each RAF frame; the visual odometer advances continuously
  from smoothed speed and gently reconciles with backend `DISTANCE` samples, so scroll,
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
  Cadence, Speed and Distance** inside the game window as a pixel instrument bar
  (colour-coded values + mini progress bars, anchored bottom-center). Distance bar tracks
  progress to the next postcard; stats update at ~12 Hz. External metric cards are hidden
  in Free Ride, so the game frame is self-contained.
- **Pop-out HUD "Cade live cam" + Incline [new]:** the HUD's metrics grid sits beside a
  192×88 pixel canvas (`hud-scene.ts`) that reuses Cade's side-view sprite over the
  current biome palette. Cade's crank/legs pedal 1:1 with live cadence (same animation
  clock as the main game), wheels spin and road dashes/wind streaks rush with live
  speed, and the whole road + rider tilt with the incline grade. A sixth **Incline**
  tile shows signed grade (`+1.7 %`, amber on climbs, blue on descents). Incline is
  currently a **placeholder rolling-terrain curve** (`inclinePercentAt(distanceM)` in
  `world.ts`, ±3–4% smooth over distance) because incline rules are still undecided;
  replace that single function (or feed it real workout/route grades) when decided.
- **Camera / POV [implemented]:** two views toggled with the `VIEW: CHASE / SIDE`
  button in the stage caption (persisted in `localStorage`):
  - **Chase (third-person behind-the-rider, default):** pseudo-3D road converging on
    the horizon, roadside biome props/landmark sign/coffee beans projected toward the
    camera, larger rear-view Cade (coffee-cup rider) with crank arms, pedaling legs/arms
    and rear tire, speed lines driven by power/speed. Pointer movement over the stage
    nudges the camera ("look"): horizon, road vanishing point, props and rider shift
    subtly; leaving resets.
  - **Side:** the 16-bit side-scroller (rebuilt for the 480×270 frame; enlarged terrain
    backdrop and taller sky, same rider/biome art).
  - Pacing/scroll speed works in both; chase view uses the same distance-driven projection.
- **Pixel rider (side view):** rebuilt as a clearer cyclist sprite with outlined bike
  tubes, spoked wheels, shorts/legs/shoes, jersey stripes, and arm to the bar beneath the
  coffee-cup head.
- **Rendering/performance:** low-res **480×270 (16:9)** canvas with pixelated scaling; HUD
  DOM updates at ~12 Hz; RAF animation stops when the screen is hidden or document
  hidden; honors `prefers-reduced-motion` (reduced ambient animation/static
  stars/clouds/pedal bob); compact HUD below 760px viewport (ERG pod + telemetry share one
  row) and stacked ERG/telemetry below 500px.
- **Progress state** is session-only client-side for now (not persisted; SQL progress
  layer below comes later).

**Reference prototype:** [`docs/mockups/free-ride-pixel-progress.html`](mockups/free-ride-pixel-progress.html)
(original static-speed visual prototype; the game module above is now the source of truth).

**Creative direction**

A **16-bit style pixel-art journey** — gamey and stylized, explicitly not realistic.
The default view is the third-person chase camera (optional side-scroller) with the
rider pedaling in place while the pixel world rushes past; live effort feeds the motion
(power → pace/scroll, cadence → pedal animation and wheel/dust). There is no fail state,
no steering requirement, and no finish line — it is an ambient, endlessly looping journey
for long Free Rides.

**Placement in the Ride screen [current]**

The game card is the full-frame hero of Free Ride: the external top bar is hidden and
Home, status and HUD pop-out live in the in-frame menu bar above the 16:9 pixel stage
with caption strip underneath. The **ERG pod sits
inside the stage** (bottom-left) and the **in-world telemetry bar** sits bottom-center;
the external metric cards are hidden in Free Ride. It works windowed and fullscreen and
adapts to narrow windows (below 760px the ERG pod + telemetry share one bottom row; below
500px they stack). Active/finished workouts keep their existing workout panel + metric
cards with the game hidden for now; the shared control slot and the plan below cover
moving presets and user-made workouts into the same frame.

#### Bringing workouts (including user-made workouts) into the game stage [Planned]

Captures how the full-frame game extends to presets and rider-authored workouts without
a separate code path:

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
- **Delivery slices.** (1) Game stage live during workouts with workout HUD + control
  slot; (2) time-driven route, checkpoint signs, finish line; (3) custom-workout biome
  mapping + optional theme picker in builder. Keep the existing workout panel as fallback
  until slice 1 is verified with BLE + mock runners and user-made workouts.

**HUD overlays on the pixel stage [current]**

| Position | Content |
|---|---|
| Top in-frame menu bar | `‹ Home` · connection dot + status · `Pop out HUD / Hide HUD` |
| Top-left chip | Pixel biome stamp icon · `NOW EXPLORING · LOOP n` · biome name · golden bean count |
| Top-center chip | `NEXT POSTCARD · <distance to next 1 km landmark>` + next biome name and distance |
| Top-right chip | `TRAIL PASS · LV n`, segmented XP bar, `NEXT: <cosmetic reward>`, coffee-mug progress meter |
| Bottom-left in-stage control | Manual **ERG pod**: ERG mode label, Start/Stop ERG toggle, target slider (`50–600 W`), live target readout |
| Bottom-center | **In-world telemetry bar**: Power, Heart, Cadence, Speed, Distance with mini bars |
| Bottom-right chip | `RIDE POSTCARDS · <count>` and the last 5 collected pixel stamps |
| Caption strip | Legend (golden beans, 1 km postcards, new biome every 4 km), `VIEW: CHASE/SIDE` toggle, biome progress bar |
| Pixel toast | Momentary milestone banner (`POSTCARD FOUND…`, `WORLD CLEAR!…`) |

**Inside the pixel canvas**

- Layered parallax pixel scene: dithered sky bands, sun/moon/stars/aurora, far terrain,
  midground props, scrolling trail, verge tufts, landmark signposts, golden bean pickups.
- Pixel cyclist sprite with rotating wheels, pedaling legs/torso bob, dust puffs, effort
  speed lines at high power.
- Four biomes loop endlessly:

| # | Biome | Mood | Signature props |
|---|---|---|---|
| 1 | **Brew Bay** | Sunrise shoreline | Ocean, lighthouse headland, palms, striped beach café shack |
| 2 | **Pinewood Pump** | Bright day forest | Rolling hills, layered pines, log cabin with chimney, stream/verge |
| 3 | **Neon Espresso** | Night city | Skyline with lit windows, cut-line retro sun, neon coffee sign, vending booth |
| 4 | **Aurora Ascent** | Night snowy peaks | Animated aurora bands, snowy ridges, snow pines, lodge, ice crystals |

Then the loop starts again at Brew Bay with `LOOP n` incremented.

**Endless progression systems (tuning is placeholder)**

- **1 km postcards** — every 1,000 m a roadside sign "completes", awarding a biome stamp
  postcard, toast, and XP. At ~24 km/h this is roughly every 2.5 minutes; 60 minutes gives
  ~24 postcards. Stamps are derived from the biome where the landmark sits; the last 5
  show on the stage while the count keeps rising.
- **Biome transitions** — every 4,000 m (~10 min at 24 km/h) the palette/props switch to
  the next biome, giving a longer-ride visual payoff without an end.
- **Golden beans** — pixel pickups along the trail (roughly every ~165 m in the sample)
  add a small XP bonus and appear as floating pickups; purely positive, no penalty for
  missing them.
- **Trail Pass** — infinite cosmetic level track: `XP = 0.1 × meters + 25 × beans`;
  prototype level size 250 XP (≈ every 2.5 km early). Reward ideas: mint helmet, pixel
  bell, sunset jersey, golden tires, trail flag, neon frame, etc. Cosmetic only; no
  performance advantage.
- **Long-ride stamina** — because landmarks/biomes/levels cycle forever, a 15-minute,
  60-minute, or 2-hour ride always has a "next thing" within ~2–10 minutes; the world
  never runs out of map.

**Visual / technical notes**

- The original prototype was a single dependency-free HTML file with a 480×148 low-res
  `<canvas>`; the production module now renders a 480×270 (16:9) low-res canvas scaled
  with `image-rendering: pixelated`, plus DOM overlay chips using a monospace pixel-style
  font and existing CafeRide palette colors/tokens.
- Scenes/props are deterministic from distance progress in the prototype (no image
  assets); production can keep procedural pixel art or swap in small sprite sheets.
- Performance budget: target ≤1 lightweight canvas animation at display refresh with DOM
  overlays updated ~10 Hz; pause when the window is hidden. For `prefers-reduced-motion`,
  keep numerical progress/postcards but reduce scrolling/dust/aurora/cloud motion.
- **No backend dependency for v1:** elapsed time/distance/speed/current effort already
  arrive via telemetry, so milestones/Trail Pass can be computed client-side. To persist
  Trail Pass/postcards/beans across rides, later store them through the progress-storage
  layer in section 6 (ride summary stamps + profile XP/level/unlocks). Do not write a DB
  row on every bean.
- Once real ride recording exists, avoid double-counting time: derive visual progress
  from the active ride's distance/elapsed time (paused states freeze the world too).
- Prototype constants (4 km biome, 1 km landmark, XP/level curve, bean spacing) are
  deliberately exposed at the top of the script for tuning.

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
- [x] **Camera direction:** decided — third-person chase is the default, with the
      side-scroller kept as a `VIEW: CHASE/SIDE` toggle. Still open: whether to tune the
      chase framing (closer/over-the-shoulder) or add more POV modes.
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
- [ ] **Incline rules (HUD shows placeholder today):** how should incline be decided
      — workout/route gradient from user-made or preset workouts, terrain rolling by
      biome, reaction to power/speed, or a manual slider? HUD currently uses the
      placeholder `inclinePercentAt(distanceM)` rolling curve (±3–4%) to tilt Cade and
      show the Incline tile; swap that input once decided.
- [ ] **POV interactivity:** is subtle pointer-look on the chase camera enough, or do you
      want stronger interactions (lean/steer, camera zoom, mode-specific gestures,
      keyboard look)?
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
| 2026-12-18 | Document created to track user workout experience design | Living doc |
| 2026-12-18 | Recommend local-first SQLite now → API + PostgreSQL for accounts/sync | Proposed |
| 2026-12-21 | Free Ride first sample: "Pixel Trail" endless pixel-art side-scroll journey (4 looping biomes, 1 km postcard landmarks, golden bean pickups, endless Trail Pass) | Sample UI at `docs/mockups/free-ride-pixel-progress.html`; Proposed |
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
| 2026-12-21 | Fix pedal cadence clock: pedalAngle is in radians, so convert cadence rev/s to angular velocity with `2π` (`PEDAL_ANIM_FACTOR = 2π`) in both the game and HUD cam; previously it advanced by rev/s directly, so legs ran ~6× slow | Implemented |
