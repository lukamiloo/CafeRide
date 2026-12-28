# AGENTS.md

Shared rules for every coding agent in CafeRide (C++ backend + TypeScript renderer /
Electron shell). Read before editing; complements `docs/ARCHITECTURE.md`,
`docs/WORKOUT_EXPERIENCE.md` and `docs/protocol.md`.

## Maintaining these rules

- When the user adds or changes a rule in conversation, apply it to current work and
  record it in `AGENTS.md` via the `add-rule` skill
  (`.opencode/skills/add-rule/SKILL.md`). Stated rules persist for future work.
- Commit rule changes separately with only `AGENTS.md` staged, a clear title and a
  3-sentence description body. If `AGENTS.md` has another agent's uncommitted edits,
  do not commit their WIP — wait or report the conflict.
- When asked, summarize all rules the user has given from `AGENTS.md` + session context.

## 1. Commit rules (strict)

- Every commit and PR must follow the branching, commit-message, PR-message and
  promotion rules in `docs/BRANCHING_AND_RELEASES.md` and
  `docs/GITHUB_BRANCH_SETUP_STEPS.md` (plus `.github/pull_request_template.md`).
- Each agent commits its own completed changes in a separate commit with a clear
  title and a **3-sentence description body**:

```sh
git add <your-file-1> <your-file-2>
git commit -m "<imperative title>" -m "<sentence 1. sentence 2. sentence 3.>"
```

- Title: imperative and descriptive, e.g. `Add HUD pause control`. Body: exactly 3
  sentences — what changed, behavior/why, verification and docs.
- Example body: `Add a HUD pause button wired to the workout runner. It stays
  disabled while offline and resumes the same step when re-enabled. Verified with
  npx tsc --noEmit, npm test and npm run build; docs updated.`
- Shared tree: stage **ONLY your own files** with explicit paths. NEVER run
  `git add -A` (or `git add .`). Never stage/commit another agent's files or WIP. Do
  not amend, reset or discard others' work. Do not push — the human pushes.
- Commit after verification, before reporting done. Report commit hash, files
  changed, test results and limitations.
- Keep commits scoped to one feature/workstream; docs for that feature go in the
  same feature/agent commit. An orchestrator/integration agent keeps docs/cleanup in
  its own commit. Never commit generated/build output (see Cleanup).

## 2. Shared workspace & parallel agents

- Parallel agents get disjoint file ownership. Do not edit files owned by another
  active agent, or global shared files (`README.md`, shared docs/styles, lockfiles),
  unless coordinated. Integrate shared files only after the owning agent commits.
- Avoid overwriting concurrent edits. Leave unrelated uncommitted changes untouched
  and use explicit staging.
- Do not revert or delete unrelated existing work; inspect unfamiliar files first.
- Work on the currently checked-out branch. Do not switch branches or force-push.
- Branch flow: `staging` is the only active development branch; feature/fix work
  branches from `staging` and PRs target `staging`. Stable `staging` CI builds
  auto-promote `staging -> release`; actual user releases branch as
  `release/vX.Y.Z` from `release` and promote to `main` via PR. `release` and `main`
  are locked from direct pushes unless explicitly overridden by the human maintainer.
  See `docs/BRANCHING_AND_RELEASES.md`. Agents never push branches, tags, or
  open/merge PRs or change GitHub settings — report the exact commands for the human.

## 3. Verification before committing

Run the checks that match what you touched. If a check could not be run, say so.

### Renderer (TypeScript / Vite)

```sh
cd clients/renderer
npx tsc --noEmit
npm test
npm run build
```

`npm test` runs `vitest run` over `tests/**/*.test.ts` (Node environment);
`npm run build` runs `tsc && vite build`.

### Desktop shell (Electron / preload / IPC / HUD contract)

When touching Electron, preload, IPC or the HUD contract:

```sh
cd clients/desktop && npm run build
```

### Protocol / generated files

- From the repo root run `npm run protocol:check`; if the spec changed, regenerate
  with `node scripts/gen_protocol.mjs` (`npm run protocol:gen`).
- Never hand-edit generated files (`server/include/protocol_generated.hpp`,
  `packages/core/src/protocol.generated.ts`); edit `protocol/spec.json` and
  `scripts/gen_protocol.mjs` instead when the source spec exists.

### Backend (C++)

- Build when configured: `cmake --build build -j`. Tests:
  `ctest --test-dir build --output-on-failure`.
- Protocol smoke: start a mock backend (`build/bin/caferide-backend <port> --mock`)
  on a temporary free port with isolated temp `HOME` and fresh temp
  `CAFERIDE_WORKOUTS_FILE`, run `node scripts/protocol_smoke.mjs <ws url>`, then kill
  the backend and delete temp files.

```sh
TMP_HOME="$(mktemp -d)"
TMP_WORKOUTS="$(mktemp "${TMPDIR:-/tmp}/caferide-workouts.XXXXXX")"
rm -f "$TMP_WORKOUTS" # let the backend seed presets into a fresh file
HOME="$TMP_HOME" CAFERIDE_WORKOUTS_FILE="$TMP_WORKOUTS" \
  build/bin/caferide-backend 19002 --mock &
BACKEND_PID=$!
node scripts/protocol_smoke.mjs ws://127.0.0.1:19002
kill "$BACKEND_PID"; rm -rf "$TMP_HOME" "$TMP_WORKOUTS"
```

### UI / scene changes

- Do an Electron E2E/visual check against the mock backend using isolated temp `HOME`,
  temp `CAFERIDE_WORKOUTS_FILE`, temp Electron `--user-data-dir` and remote debugging.
- Standard test ports: `5173` (Vite), `9002` (mock backend), `9333` (Electron CDP).
  Never touch the real `~/.caferide` user data.
- Check `prefers-reduced-motion` and confirm there are no console errors. Kill all
  background processes and delete temp files, logs and screenshots when done.
- If you temporarily shorten or modify `trails.json` for a test, back it up first
  and restore it byte-identically (verify with `cmp` or a hash).

### Hardware reality

Real BLE trainer / heart-rate hardware cannot be verified in the mock environment.
State that clearly and never claim physical-hardware validation.

### Cleanup

- Leave `git status` clean of your artifacts. Do not commit
  `clients/renderer/dist`, `clients/desktop/dist-electron`, `build/`,
  `cmake-build-*`, logs or screenshots.
- Remove stale generated hashed CSS/JS and temporary experiment/build leftovers you
  created. Only remove genuinely unused files (verify imports/references first).
  Never delete the parked `neon-espresso` biome or CSS that is still needed.

## 4. Code & architecture conventions

### General

- Write clean, modular, well-organized code that is easy to extend. Keep testable
  pure logic separate from DOM/canvas code. Follow surrounding naming/style/patterns.
- TypeScript is strict (`noUnusedLocals`, `noUnusedParameters`). Organize CSS
  palette/styles per screen; avoid duplicate or dead CSS.

### Data-driven structure

- Route metadata lives in `clients/renderer/src/game/pixel-trail/trails.json`.
- Each biome gets `clients/renderer/src/game/pixel-trail/biomes/<biome>/` with
  `index.ts` (config), `elements.ts` (catalog), `backdrop.ts` and optional
  `shared.ts`. Shared art helpers belong in `biomes/kit.ts`.
- Tests live outside `src` under `clients/renderer/tests/**`, mirroring the source
  layout. Never place tests inside `src`.
- Keep internal ids stable when renaming display names — `city-trail`,
  `city-grand-tour` and biome id `city` remain the ids for London Trail / London
  unless an explicit migration is planned. Update `trails.json`, code, tests and
  docs counts together.

### Scene & art rules

- Pixel Trail is a logical 480×270 pixel-art side-scroller. Rendering is
  deterministic: no `Math.random()`, no wall-clock time.
- Repeated scrolling backdrop/prop layers are world-indexed with offscreen-margin
  culling. Never use `(offPx * k) % W` wrap snapping, which causes visible flashes.
- Props/ground are anchored on terrain, including slope-embedded props; no floating
  pieces. Tree crowns/branches must connect to trunks with no air gaps.
- Elements live in biome catalogs with per-zone weights and a grounded
  `draw(ctx, x, base, variant, anim?)`. Do not add unnecessary element density;
  respect spacing/gaps.
- Time-driven animations use stable loops and freeze/rest-pose under
  `prefers-reduced-motion`.
- Terrain grade changes are world-anchored and slide into view with the scrolling
  route — never an instantaneous whole-world tilt/snap to the current grade. Road and
  ground incline, static elements, gates and the rider's lean stay visually consistent
  (a flat world must never sit under an angled rider); static scenery stays grounded
  without vertical bounce while intentionally animated elements still animate.

### Product & UX conventions

- Maps vary from flat cruisers (0.3–0.8%) to steep summit climbs up to ~13.7%,
  including Extreme Mount Neverest, with whole-km distances up to 100 km (Lake
  Ontario Century; The Flatlands of Bore is exactly 0.0% flat for ERG).
- Names/zones are biome-flavoured. City-name gateway signs use
  `placement: "start"` so the city name shows only at the start. Street-name blades
  sit at declared real street-grid intervals; 1 km postcard boards read `KM n`;
  pre-zone `CLIMB`/`DOWN`/`ZONE AHEAD` billboards precede named zones.
- Coffee-bean pickups are brown roasted-bean sprites (+25 XP each) with a
  deterministic grade/section/difficulty-aware schedule (rare on flats/descents,
  dense on steep/hard climbs) shared by visuals and reward count.
- Infinite looping accumulates distance/postcards/beans/XP. Free Ride supports the
  loop toggle and `Loop forever` at the finish. Trails loop indefinitely only while
  the rider continues the ride; if the rider closes/leaves the Free Ride, the loop
  stops and the pop-out HUD's Free Ride state/display must stop and clear rather than
  continuing in the background.
- The workout creator keeps synced `Data entry` and `Drag & drop map` tabs and
  supports mixed ERG watts / SIM grade intervals. Start asks No-nonsense mode vs
  Game mode (with any-map choice). Workout UI/HUD targets show ERG watts or SIM grade
  correctly.
- The HUD has pause/resume, a prominent target and next set, a gradient map, a
  biome-matched Cade cam, and Settings customization (size, toggles) synced live.
  Free Ride elevation/finish work with `estimatedMin` consistency.

### Protocol & backend

- Protocol source is `protocol/spec.json` + `scripts/gen_protocol.mjs`. Keep wire
  layouts backward-compatible where practical; update `docs/protocol.md` and tests.
- Workout persistence must stay backward-compatible with existing workout files.

## 5. Docs & README rules

- For user-facing changes, update `docs/WORKOUT_EXPERIENCE.md`: baseline bullets,
  `Current gaps this doc addresses`, relevant feature sections, and the decision log
  (dated row: what / where / status). Update `docs/ARCHITECTURE.md` and
  `docs/protocol.md` for structure/protocol changes.
- Keep `README.md` concise and product-forward (marketing style), not a
  development/testing-environment dump. Update counts/routes/features and the dated
  `Latest updates` section.
- Do not put dev/testing-environment instructions or the "free software" sentence in
  README. The copyright section keeps only the copyright notice and
  all-rights-reserved statement (no `LICENSE` pointer).
- Make no fabricated claims; everything stated must match shipped behavior.

## 6. Agent orchestration & PR reporting

- When the user says to do something "in another agent", spawn a subagent to handle
  that work instead of doing it inline in the current session.
- Use subagents to parallelize feature work when the user asks for another agent or
  parallel work, or when work splits cleanly into disjoint scopes. Assign disjoint
  file ownership and never let concurrent agents overwrite each other's work.
- Run multi-step plans one step at a time; if rate limits or token exhaustion
  threaten, stop cleanly between completed/committed steps rather than leaving a
  step half-finished.
- The orchestrator owns integration, final verification, the commits table and the
  PR summary, and integrates shared files only after owning agents commit.
- PR titles and descriptions follow `.github/pull_request_template.md` and
  `docs/BRANCHING_AND_RELEASES.md`: imperative descriptive title; 3-4 sentence
  summary of what changed and why; verification commands/results; explicit
  limitations/unverified items. Promotion PRs (`staging -> release` and
  `release -> main`) and hotfixes to `main` also include scope since the last
  promotion and rollback notes.
- At the end of a multi-agent task, compile a row-per-commit table (hash, title,
  files, verification) for the user to push and a concise PR summary covering all
  shipped changes. Agents never push; the human user pushes.
- Each agent supplies clear commit hashes, files changed, verification performed and
  limitations, and never claims runtime/visual/Electron/hardware verification it did
  not perform (note mock-only hardware limits).
