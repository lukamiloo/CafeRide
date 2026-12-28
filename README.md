# CafeRide

**Ride real routes. Chase coffee beans. Make the climb.**

CafeRide is an indoor-cycling desktop app that turns your trainer into a pixel-art
adventure. A C++ server talks to your smart trainer and heart-rate strap over
Bluetooth and streams live telemetry to the desktop app, where structured workouts,
real-time metrics and a pop-out HUD meet **Free Ride: Pixel Trail** — an
elevation-aware, side-scrolling ride across real grades, real landmarks and 18
handcrafted routes.

## Highlights

- **Free Ride: Pixel Trail** — 18 routes across 10 biome themes, from flat lakefront
  cruisers and the dead-flat prairie of **The Flatlands of Bore** to rolling
  forests and the alpine pair: forgiving **Mount Sometimesest** and the Extreme
  **Mount Neverest**, both opening with a flat 1.5 km warm-up.
- **Real places, pixel-perfect** — ride past London's Big Ben, St Paul's and the
  turning London Eye, Toronto's CN Tower and TTC streetcar, Vancouver's Lions Gate
  Bridge and Stanley Park, Montreal's Mount Royal and Old Port, through towering
  redwood groves and up snow-capped alpine switchbacks.
- **Living, breathing worlds** — every biome is animated: red double-decker buses,
  black cabs and King's Guard sentries in London, raccoons and Canada geese in
  Toronto, orcas and floatplanes in Vancouver, deer, owls and campfires in the
  forests, mountain goats and skiers in the Alps, and tractors, pumpjacks and
  crop-dusters on the Flatlands. Watch Big Ben's hands tick, the London Eye turn
  and tumbleweeds roll.
- **Every grade counts** — from the completely flat 0.0% prairie of The Flatlands
  of Bore and 0.3% rail trails to 13.7% summit walls, including the 100 km Lake
  Ontario Century and the 60 km Redwood Rail Trail.
- **A trail that talks back** — real street-name blades, a city gateway sign at the
  start, `KM n` postcard markers and CLIMB / DOWN / ZONE AHEAD billboards before every
  named zone.
- **Never stop riding** — loop any route endlessly with distance, time, postcards,
  coffee beans, XP and Trail Pass levels carrying across laps.
- **Rewards that reward effort** — grade-aware brown coffee-bean pickups (+25 XP
  each) cluster on steep climbs; Trail Pass levels climb through milestones like the
  mint helmet, pixel bell, sunset jersey, golden tires and trail flag.
- **Trainer-true physics** — speed and progress are modelled from your power against
  rolling, aero and gravity resistance. Trainers with FTMS simulation follow the
  route grade, while ERG workout targets keep priority; a connected dedicated cadence
  sensor owns cadence, otherwise your trainer's built-in cadence takes over
  automatically.
- **Workouts your way** — pick from 38 ready-to-ride sessions spanning recovery, base,
  tempo, sweet spot, threshold, VO2 max, sprint, climb and mixed race days (5 to 120
  minutes) in a split-pane library: search as you type, browse categories and their
  sections (e.g. Threshold → Classic Blocks / Over-Under) with live counts, and refine
  by difficulty or time. Every card shows its profile, focus, target zones and Start /
  Edit / Delete actions. Difficulty labels adapt to your FTP and get stricter as you
  push harder, or build your own intervals in a precise **Data entry** table or a
  **Drag & drop map** with ready-made blocks, mixing ERG watt targets with SIM gradient
  ramps in the same workout.
- **No-nonsense or game mode** — when you press Start, pick **No-nonsense mode** for the
  classic workout display or **Game mode** to ride the workout inside any map you choose,
  with targets, timers, workout map and controls overlaid on the world.
- **Bike Locker** — your personal hub for ride history, rider details, gear, appearance
  and your account. Browse local rides newest first, filter progress by the last 7 days,
  30 days or all time, see total distance, time, climbing and average power, watch a
  distance chart fill in, and expand any ride for full stats including the gear used.
  The **Rider** tab edits your name, FTP, weight, units, default visibility and
  leaderboard participation, feeding the HUD, Home greeting, workout difficulty and
  account profile. The **Gear** tab tracks
  bikes, shoes, trainers and other gear with brand/model, colour swatches,
  Default/Retired badges, mileage and ride counts, plus add/edit, Set default,
  Retire/Reactivate and confirmed delete; new rides link to your default gear
  automatically. The **Appearance** tab customises Cade's jersey, helmet and shorts and
  your bike's frame, accent and wheels with palette swatches or hex colours, live
  preview, and colours applied live in Free Ride, game mode and the pop-out HUD. The
  **Account** tab, when accounts are configured for your server (otherwise it explains
  that local mode is active), creates an account or signs you in with email and
  password, a one-time email link or Google where configured, shows your rider handle
  and cloud profile, keeps you signed in between launches and signs out cleanly. While
  you're signed in, finished rides, gear, rider details and appearance back up to your
  account automatically and show up on your other computers, with sync status lines and
  **Sync now** in History, Gear, Appearance, Rider and Account; anything that couldn't
  upload retries on its own, and guest rides, gear and rider/appearance edits are
  claimed the next time you sign in. Everything works fully offline without an account.
  **Strava upload** is optional in Account when your server has Strava upload
  configured: connect your own Strava account and choose what happens after each saved
  ride — **Ask after each ride** (Upload to Strava or Skip), **Always upload saved
  rides**, or **Always skip** (a local device preference; only active while connected,
  and nothing uploads or prompts while signed out or disconnected); uploaded/queued/
  failed status appears in History and Account, manual Upload/Retry stays available,
  and encrypted Strava tokens stay on the CafeRide server, never in the app. The fifth Home card
  opens **Friends**: send and answer friend requests, manage friends and blocked riders,
  follow a **friends-only leaderboard** for distance, time, climbing, training load or
  rides across weekly, monthly and all-time periods, and control your **privacy**
  (default visibility, leaderboard participation and block/unblock).

## Quick start

Run from source with CMake and Node.js:

```sh
./scripts/dev.sh
```

Or build a packaged desktop beta: `npm run package:linux` builds AppImage and `.deb`
installers in `bin/release/`, and `npm run package:mac` builds an ad-hoc signed `.dmg`
on a Mac. Packaged builds bundle the sensor backend and launch local-only with accounts,
Friends and Strava off until `resources/app-config.json` points at a hosted server;
`./scripts/build.sh` offers an interactive build menu.

- **macOS:** grant Bluetooth access on first launch.
- A trainer paired to another app can't connect at the same time — disconnect it
  there first.
- **Docs:** [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) ·
  [`docs/WORKOUT_EXPERIENCE.md`](docs/WORKOUT_EXPERIENCE.md) (see §5.6 for Pixel Trail) ·
  [`docs/ACCOUNTS_AND_BIKE_LOCKER.md`](docs/ACCOUNTS_AND_BIKE_LOCKER.md) ·
  [`docs/PACKAGING.md`](docs/PACKAGING.md) ·
  [`docs/GRAPHICS_SETTINGS.md`](docs/GRAPHICS_SETTINGS.md) ·
  [`docs/TEXT_SELECTION.md`](docs/TEXT_SELECTION.md) ·
  [`docs/SUPABASE_SELF_HOSTING.md`](docs/SUPABASE_SELF_HOSTING.md) ·
  [`docs/protocol.md`](docs/protocol.md)

## Project layout

```
server/              C++ backend (BLE → WebSocket, workout runner)
clients/renderer/    Vite + TypeScript UI (dashboard, pop-out HUD, Pixel Trail)
clients/desktop/     Electron shell (windows, preloads, backend lifecycle, packaging)
packages/core/       @caferide/core — protocol, telemetry client, effort palette
supabase/ & infra/   accounts schema/migrations, Edge Function scaffold, self-host stack
docs/                architecture, wire protocol, workout experience, accounts, packaging
scripts/             launch, build/package and protocol tools
```

Trails are data-driven: [`clients/renderer/src/game/pixel-trail/trails.json`](clients/renderer/src/game/pixel-trail/trails.json)
defines each route's distance, elevation profile, named zones, street grid and
difficulty.

## Copyright

Copyright (C) 2026 Luka Milosevic. All rights reserved.

## Latest updates

### 2026-12-28

- **Strava saved-ride behaviour** — **Bike Locker → Account → Strava upload** now lets
  you choose **Ask after each ride** (default; the usual Upload/Skip dialog), **Always
  upload saved rides** (saved rides upload automatically with no dialog, with failures
  shown honestly with a retry option), or **Always skip** (no prompt or auto-upload;
  manual Upload/Retry in History and Account still works). The choice is a local-only
  device preference that only takes effect while signed in with an active Strava
  connection, applies to subsequent saved rides, never uploads discarded or duplicate
  rides, and leaves connection/token handling unchanged. (Verified with unit checks;
  real Strava network/OAuth and live Edge Functions were not exercised.)
- **Keep display awake during rides** — the desktop app's **Settings → Ride** now
  includes a **Display** card with a **Keep display awake during rides** switch
  (default on). While a Free Ride is riding or a workout is running or paused,
  CafeRide asks the system not to put the display to sleep; the request is released
  when the ride finishes, goes idle, you leave the ride, turn the switch off, reload
  or quit, and it works even when the pop-out HUD is closed. (Verified with unit
  checks and an isolated mock/Electron run; actual OS display-sleep behavior across
  platforms has not been observed.)
- **Pop-out HUD overlay controls** — **Settings → Ride** now adds **HUD opacity**
  (60–100% in 5% steps, default 100%, applied live with CSS so the HUD window stays
  transparent and its layout doesn't move), **Auto-open when a ride starts** (default
  off; pops the HUD out without stealing focus once per Free Ride/workout and stays
  hidden for that session if you hide it manually) and **Click-through overlay**
  (default off; the HUD ignores mouse clicks and dragging so it floats over videos —
  turn it off in dashboard **Settings → Ride** to regain control). Changes persist
  between launches and sync live to an open HUD through the existing preferences
  bridge. (Verified with unit and mock/Electron runtime checks; real BLE hardware is
  not required.)
- **No Cade cam during No-nonsense workouts** — the pop-out HUD's **Cade live cam**
  card now hides itself for the whole classic/No-nonsense workout (running, paused
  and completion), reflows the strip without a gap and reappears for Free Ride, Game
  mode and idle when **Cade live cam** is enabled in **Settings → Ride**.
- **Pop-out HUD card order** — the **Next set** card now sits before the **Gradient
  map** card in the floating HUD, with the same widths, visibility toggles and
  shrink-wrap sizing.
- **Installable local-only desktop beta** — CafeRide now packages as a self-contained
  app with its C++ sensor backend bundled: Linux AppImage and `.deb` installers are
  built and smoke-tested (unpacked, extracted `.deb` and AppImage layouts), macOS
  `.app`/`.dmg` packaging is configured with ad-hoc signing and Bluetooth usage
  descriptions, and Windows NSIS packaging is configured but still needs the backend's
  Windows socket port before an installer can be built. Packaged builds start and
  recover the backend automatically on a local port, log to a rotating file, show clear
  startup/error banners, enforce a single instance and quit cleanly; they ship
  third-party notices and read `resources/app-config.json` (local-only by default:
  accounts, Friends and Strava off, no server secrets). Build with
  `npm run package:linux`, `package:mac` (on a Mac) or `package:dir`; `./scripts/build.sh`
  wraps the same commands. (macOS/Windows runtime, clean-machine installs, signing and
  real BLE hardware remain unverified.)
- **Release builds workflow** — a new **Actions → Release Builds** GitHub Actions
  workflow (manual run or `v*` tag) builds Linux AppImage/`.deb` and macOS `.dmg`
  artifacts with pinned SimpleBLE, uploads SHA-256 checksums, and publishes tagged
  builds as a GitHub Release (prerelease for `-` tags). It has not yet run on
  GitHub-hosted runners, and Windows packaging remains blocked on the backend port.
- **Trainer grade resistance** — Free Ride routes drive FTMS simulation-mode
  resistance on compatible smart trainers via `Set Indoor Bike Simulation Parameters`
  (`0x11`) with fixed wind/rolling/aero constants and grade clamped to ±20%; ERG
  workouts and manual ERG keep priority, and leaving, finishing or switching to ERG
  releases the trainer back to neutral. Speed and progress still come from the in-app
  power versus rolling/aero/gravity model. (Verified with unit, mock and Electron
  checks; real trainer hardware has not been validated.)
- **Trainer difficulty** — **Settings → Ride** now has a **Trainer difficulty** slider
  (50–150%, default 100%) with a live percent readout. It scales only the grade sent
  to a smart trainer's FTMS simulation resistance, clamped to ±20% after scaling, so
  climbs and descents feel softer or harder while route grade, HUD, speed,
  distance/elevation and ERG/workout targets stay true to the trail and workout. The
  ERG pod shows the applied SIM grade (with the active percentage when scaled),
  changes apply live during a Free Ride and persist between launches. (Verified with
  unit and mock checks; real trainer hardware has not been validated.)
- **Trainer cadence fallback + Linux Wayland fix** — a connected dedicated cadence
  sensor exclusively owns cadence and stays live if the trainer link drops; otherwise
  the trainer's built-in FTMS/CPS/CSC cadence takes over automatically with
  deterministic precedence and fresh crank baselines, and Settings shows the active
  source. On Linux native Wayland, fractional scaling is disabled to stop a mixed-DPI
  external-monitor maximize/restore freeze; macOS keeps its native frame and is
  unaffected.

- **Graphics settings & themes** — **Settings** now opens on a **Graphics** tab in
  place of the old Rider profile panel (rider details stay in **Bike Locker → Rider**).
  Pick **Coffee** (default), **Daylight** or **High Contrast** themes, choose
  **Comfortable** or **Compact** interface density, toggle a subtle **CRT scanlines**
  effect, and set **Motion** to **System default** or **Reduce motion** to freeze
  decorative animation across the dashboard, Pixel Trail, game-mode workouts and
  pop-out HUD even when your OS flag is off; changes apply live and persist between
  launches.
- **Free Ride map theming fix** — switching from **High Contrast** back to **Coffee**
  or **Daylight** now re-themes the in-game Pixel Trail map chrome (chips, elevation
  panel, ERG frame, telemetry, caption and finish overlay) along with the trail
  picker, instead of leaving dark map panels behind.
- **Safer mid-ride trail switching** — clicking **Trails** during a Free Ride now asks
  **Cancel / Exit without saving / End & Save** just like leaving to Home, instead of
  silently discarding the ride. **End & Save** saves the current ride and opens the
  trail picker; choosing the next trail starts a fresh activity. Completed trails still
  open the picker directly.
- **Cleaner desktop feel** — normal UI text in the dashboard and pop-out HUD is no
  longer accidentally selectable; text fields, contenteditable inputs and deliberate
  `.selectable` content remain selectable for editing and copying.

### 2026-12-27

- **New alpine routes + flat warm-ups** — **Mount Sometimesest** joins the catalog
  as an 18th route: a friendlier 16 km alpine tour (+485 m, 6.0% max) with sunny
  wildflower meadows, picnic tables, cozy timber chalets and a friendly waving
  marmot. **Mount Neverest** now opens with the same flat 1.5 km base-camp warm-up
  before its 13.7% summit walls, so riders can spin up their legs on both alpine
  routes before the climbs kick in.
- **A Home screen worth staring at** — Cade now takes over the Home backdrop in a
  looping **Trail Reel** that sprints across every trail and biome CafeRide offers,
  crossfading between routes in your own rider colours. The title screen gets a sharper
  arcade café look — a hand-built pixel-art **CafeRide** wordmark, pixel-mono kicker,
  tagline and menu titles, a clean standalone Cade cup logo, numbered menu tiles — and
  the bottom row (**Settings** and **Friends**) is centered under **Free Ride**,
  **Workouts** and **Bike Locker**, stacking cleanly on narrow windows. The kicker and
  tagline read “Indoor cycling, freshly brewed” and “Spin, sip, repeat.” Motion pauses
  whenever Home or the window is hidden and freezes on a single frame with reduced
  motion enabled.
- **Strava upload** — connect your own Strava account in **Bike Locker → Account** and
  choose **Upload to Strava** or **Skip** after each saved ride (natural workout or
  Free Ride finish, or **End & Save**). You're only prompted when signed in with an
  active Strava connection — never while signed out, disconnected, or when discarding a
  ride — and each saved ride is prompted once. Bike Locker shows connection status,
  Connect/Reconnect, Disconnect, upload summary and **Retry uploads**, while expanded
  History rows show per-ride Strava status with manual Upload/Retry. Uploads are
  summary-only for your own rides (no GPX/streams/import), idempotent per ride,
  retry automatically on connection blips, and Strava tokens are encrypted and refreshed
  server-side by the Strava Edge Functions rather than stored in the app. (Those
  functions are a deployable scaffold; real Strava uploads require deploying them with
  Strava API credentials configured on the CafeRide server.)
- **Friends, leaderboards & privacy** — Home's fifth card opens a dedicated **Friends**
  screen with **Friends**, **Leaderboards** and **Privacy** tabs. Add friends by their
  `@handle` (case-insensitive; clear inline and server-side errors), accept or decline
  incoming requests, cancel sent ones, remove friends, block with a confirmation step
  and unblock from the blocked list. **Leaderboards** are friends-only and unit-aware —
  compare **Distance**, **Time**, **Elevation**, **Training load** or **Rides** for
  **Weekly**, **Monthly** or **All-time**, with your own row highlighted; private
  profiles, private rides and riders who opted out are excluded server-side. **Privacy**
  sets your default profile/ride visibility (Friends, Private or Public) and leaderboard
  opt-out, saves through your synced profile, and shows what is shared; changes apply
  immediately to your leaderboards. Everything is account-scoped: signing out or
  switching accounts on a shared computer hides the previous rider's friends and
  leaderboards, and signed-out mode explains what needs an account.
- **Rider profile sync + Appearance** — your **Rider** details (name, weight, FTP, units,
  default visibility and leaderboard participation) and a new **Appearance** tab now
  save locally for guests and sync to your account when signed in. Appearance lets you
  colour Cade's jersey, helmet and shorts plus your bike's frame, accent and wheels with
  palette swatches or hex values, a live preview, Reset/Discard/Save and a sync strip;
  saved colours show up immediately in Free Ride, game-mode workouts, the pop-out HUD
  and trail cards. Guest rider edits are claimed on your next sign-in, cross-device
  changes hydrate automatically with last-write-wins merge and retry/backoff, and
  signing out restores your device's guest profile without exposing another account's
  data.
- **Bike Locker Gear** — your locker now has a **Gear** tab for bikes, shoes, trainers
  and other gear: add or edit with kind, brand/model, colour swatches and a hex colour,
  mark one **Default** gear, retire/reactivate items, delete with inline confirmation
  (rides stay in History without the link), and see live unit-aware mileage plus ride
  count for each item. New rides automatically link to your default gear, and expanded
  ride details show the gear used. Gear saves locally without an account and is claimed
  with your guest rides on your next sign-in; while signed in, gear syncs with your
  account alongside rides — uploads, cross-device download/merge, default switches,
  deletes, guest claim and mileage snapshots — with a sync strip and **Sync now** in
  Gear, account isolation, and automatic retry on connection blips.
- **Linux and Windows window controls** — the desktop app now draws its own compact
  **CafeRide** titlebar on Linux and Windows with Minimize, Maximize/Restore and Close
  controls, a draggable bar and double-click-to-maximize; it reserves space so page
  content, dialogs and full-viewport stages stay clear of it and hides in fullscreen,
  while macOS keeps its native traffic-light window frame.

### 2026-12-26

- **Cloud ride sync** — signed in? Finished rides now back up to your CafeRide account
  automatically, and rides saved on your other computers download into your local
  history when you sign in, so your progress, stats and ride list follow you between
  devices. History gets a subtle sync strip with a **Sync now** button and reloads by
  itself when a sync finishes; the Account tab adds a **Ride sync** row with last-synced
  and waiting-ride details plus its own **Sync now**. Rides finished while offline (or
  during a connection blip) wait in a retry queue and upload on their own with backoff,
  or right away when you press Sync now. Guest rides are claimed the next time you sign
  in, signing out keeps your local rides on this computer while hiding cloud-only cache,
  and a different account only ever sees and uploads its own rides. Ride summaries only
  for now — deleting, per-ride visibility, gear links and rider-detail sync come later,
  and you can still ride and keep history without an account.
- **Bike Locker accounts** — Bike Locker now has an **Account** tab alongside History
  and Rider. Create an account or sign in with email and password, ask for a one-time
  **magic link** by email, or continue with **Google** when it's enabled for your
  server; when accounts aren't configured, the tab simply explains that local mode is
  active. Signed in, you'll see your rider name, generated handle and email with a
  **Signed in** badge in the header and Account tab, and you can sign out at any time.
  Your session is kept encrypted in your computer's keychain-backed app storage; rider
  details stay on this computer and your rides sync while you're signed in.
- **Bike Locker is here** — a new card on Home opens your personal hub with
  **History**, **Rider** and **Account**. History lists every saved ride (finished
  workouts, Free Rides and rides saved early with End & Save) newest first, with
  expandable cards showing full stats and where each number came from — missing
  readings show as a dash, never a fake zero. Progress totals for **7 days**,
  **30 days** or **All time** cover rides, distance, time, climbing and average power,
  with a crisp distance chart that redraws as you switch periods. **Rider** edits your
  name, FTP, weight and Metric / Imperial units and stays in lockstep with the Home
  greeting, the HUD, workout targets and History. Rides and rider details stay on this
  computer without an account (sign in to sync rides) — gear, appearance and friends
  arrive later.
- **Home, ready for five cards** — Home now shows **Free Ride**, **Workouts** and
  **Bike Locker** across the top row, with **Settings** starting the second row in its
  own card. The layout keeps room for a future **Friends** card beside it and stacks
  cleanly on narrow windows.
- **Five new gradient sessions** — the climb shelf grows to **ten presets** (38 sessions
  in total): **Twin Peaks** (two sustained SIM climbs with a valley between),
  **Tempo Climbs 3x6** (three six-minute moderate gradient climbs with valley spins),
  **Rolling Descents** (rolling SIM kickers with long −5% descents), **Staircase
  Summit** (five five-minute SIM steps from 2% to 10%) and **Power Climbs** (mixed SIM
  gradient pitches with ERG torque and tempo pushes). Existing libraries upgrade
  automatically to the new `V|4` seed, keeping your edits, custom workouts and
  deletions.
- **A roomier No-nonsense cockpit** — the classic workout view now uses far more of
  your screen: the panel and top bar widen to fill a desktop window, the Power/Cadence
  guidance cards show noticeably **bigger target values**, the stats card gets taller,
  more readable metrics cells, and the workout map and Power × Heart Rate graph grow
  to use the extra height. Everything stays centered in its card, pauses without
  jumping, and still fits without scrolling at 1280×768, 1280×700, 1280×650 and
  1000px widths (wrapping cleanly on narrower windows).

### 2026-12-25

- **Game mode, perfectly lined up** — in Game mode the current interval card and the
  Workout map card are now the same size, sharing equal widths and heights across the
  top of the game view with aligned edges.
- **A split-pane workout Explorer** — the Workout Library now keeps search, categories,
  sections and filters in a dedicated sidebar beside your workout cards. Search as you
  type, browse all 38 sessions by category with live counts, open multi-section
  categories like Sweet Spot (Classic Blocks / Over-Under) or Climb (Hills & Repeats /
  Summit & Mixed), and refine by **Difficulty** or **Time** — the library opens on Sweet
  Spot / Classic Blocks with its full cards, profile, badges and Start, Edit and Delete
  buttons.
- **No-nonsense cockpit with a live effort graph** — classic workouts live in one
  organized panel that fits the screen without scrolling. The top strip pairs a
  centered interval card with big, readable Power and Cadence guidance targets and a
  header-less stats card: Heart Rate, Speed, Distance, **Avg Watts** and **Avg Speed**
  as clean centered readouts (no tiny sparklines), plus a plain **Gradient** value cell
  on SIM climbs — the separate bottom metrics panel is gone. Below sit the crisp,
  high-DPI workout map with the next set and a full-width **Power × Heart Rate** graph:
  Power draws as zone-colored filled volumes against your FTP, while Heart Rate is a
  bold magenta line with its own legend swatch, over a rolling 3-minute window with
  live values and graceful handling of missing HR or paused rides.
- **More workouts, smarter labels** — the built-in library grows to **33 sessions**
  (5–120 minutes): a 10-minute recovery flush, cadence drills, a 2-hour progressive
  long ride, tempo surges, 2×15 / over-under / staircase sweet spot, 2×20 and ramp
  threshold sets, 4×4 and 40/20 VO2 micros, neuromuscular sprints, microbursts, a
  mountain up-and-down SIM climb and a mixed ERG + SIM low-cadence grind, alongside the
  existing favorites. **Difficulty labels now adapt to your FTP** (Bike Locker → Rider):
  each workout is rated from its actual targets relative to your FTP, with stricter
  Easy / Moderate / Hard / Extreme tiers, live card and filter re-rating and live
  per-tier counts in the library sidebar plus an `IF` / `Peak % FTP` / `Load` summary.
  The workout creator drops the
  free-form difficulty picker in favor of a live
  auto-derived label, and existing libraries upgrade cleanly — v1/v2 files gain only the
  new sessions while keeping your custom workouts, edits and deletions.
- **A full workout library, ready to ride** — built-in sessions cover every training
  goal: active recovery and base-building rides, tempo, sweet spot, threshold, VO2 max,
  sprint and anaerobic intervals, SIM-gradient climbs, and mixed ERG + SIM race
  simulations. Browse them by category and section with live counts, refine by
  **difficulty** (Easy to Extreme, computed from your FTP) or **time** (from quick
  10-minute spins to a 2-hour long ride), and see category, difficulty and duration
  badges plus a short focus note on each card — tag your own workouts with category
  and focus so they slot right into the library under **Custom**.
- **Universal workout creator** — build sessions in a **Data entry** table or a
  **Drag & drop map** with interval templates, reorderable blocks and a live workout
  profile. Mix **ERG watts** and **SIM gradient** intervals (with ramps) in one workout,
  and the trainer switches between ERG and gradient simulation automatically.
- **Workouts in the world** — every Start now asks **No-nonsense mode** (classic workout
  panel) or **Game mode**: choose any offered map and ride your workout inside it
  with the interval map, countdown, ERG/SIM target guidance, pause/stop and live metrics
  overlaid on the game.
- **A wider, shorter pop-out HUD** — the floating HUD is now a wide, low cockpit strip
  designed to sit above or beside a video without hogging screen height: aligned,
  equal-height cards with one consistent look — step and countdown with pause/resume,
  a combined **Target & Power** card (ERG/SIM target, ramp range, live watts and
  cadence together), a compact next-set card, a compact live **gradient map** (workout
  interval profile or trail elevation with your position), and a small biome-matched
  **Cade live cam** — above a full-width row of compact Power, HR, Cadence, Speed, Dist
  and Incline tiles. Pick Compact, Standard or Large in **Settings → Ride** to scale
  the strip's width and density, and toggle gradient map, Cade cam, next set or live
  metrics with the layout reflowing cleanly. Cade's mini-cam still matches the biome
  you're riding, including game-mode workout maps.
- **HUD that stops when the ride does** — closing or leaving a Free Ride clears the
  pop-out HUD's ride state, incline and trail context, idle returns to a neutral
  `0:00 ready` line, and Cade coasts to a stop in the live cam whenever the ride is
  finished, paused or closed (then pedals again on resume, `Ride again` or
  `Loop forever`).
- **London, and a world that moves** — the golden-hour city routes are now
  **London Trail** (8 km) and **London** (20 km) across the Thames, Tower Bridge,
  Westminster, Hyde Park and Buckingham, with a LONDON gateway sign, red
  double-decker buses, black cabs, Underground roundels, the King's Guard, Thames
  swans and sailing barges — plus St Paul's, the London Eye, Big Ben and Tower
  Bridge on the skyline.
- **Livelier trails everywhere** — every biome now has animals, boats, vehicles
  and playful props that animate: crabs, gulls and kites on Brew Bay; deer, owls
  and campfires in the forests; raccoons, Canada geese and street hockey in
  Toronto; orcas, sea kayakers and floatplanes in Vancouver; calèches, jazz
  players and squirrels in Montreal; mountain goats, eagles and skiers in the
  Alps; and tractors, pumpjacks, crop-dusters and laundry lines on the Flatlands.
- **New worlds to ride** — Toronto, Vancouver and Montreal city routes, Redwood
  Forest and High Alpine, plus the Extreme **Mount Neverest** (20 km, +1,218 m,
  13.7% max).
- **The Flatlands of Bore** — a 100 km, 0.0%-grade prairie route built for steady
  ERG workouts: huge open sky, endless wheat fields, grain silos, wind turbines
  and quiet farmsteads.
- **Gradient variety** — flat lakefront and rail-trail cruisers, rolling routes with
  descending finishes, and steep summit climbs across the catalog.
- **Signs of the ride** — real street-name blades at street-grid intervals, 1 km
  `KM n` markers, CLIMB / DOWN / ZONE AHEAD zone warnings and a city gateway sign
  right at the start.
- **Infinite looping** — flip `LOOP: ON` or pick **Loop forever** at the finish to
  keep rolling lap after lap with cumulative rewards.
- **Coffee-bean XP** — brown roasted-bean pickups (+25 XP) are rare on flats and
  descents and dense on steep climbs.
- **A smoother, richer world** — hills and inclines now slide into view along the
  route's real elevation profile while Cade leans to the road beneath him, static
  props, sign art and start/finish arches stay locked to the terrain while scrolling
  stays calm across every biome.
