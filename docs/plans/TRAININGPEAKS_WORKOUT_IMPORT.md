# TrainingPeaks workout import — implementation plan

**Status:** **Planned** (not implemented) — saved 2026-12-27 for later implementation.
**Scope:** Import-only integration that lets a signed-in rider connect their
TrainingPeaks account and import structured workouts into CafeRide’s Workouts
library, where they can be viewed, edited, started, and used in either
No-nonsense or Game mode.

TrainingPeaks upload/export, ride sync, and activity push remain out of scope.

## Goal

Let a signed-in rider connect their **TrainingPeaks** account and import structured
workouts into CafeRide’s Workouts library, where they can be viewed, edited,
started, and used in either No-nonsense or Game mode.

This is **import-only** for now. TrainingPeaks upload/export, ride sync, and
activity push remain out of scope.

---

## 1. First: API discovery spike

TrainingPeaks API access and OAuth terms must be confirmed before committing to
details.

Deliverable: a short spike document/script that verifies:

- Whether our TrainingPeaks account/app has approved API access and readable
  workout scopes.
- OAuth flow/authorization URLs, token exchange, refresh, and revocation behavior.
- Endpoints for listing workouts and retrieving structured workout blocks/targets.
- Pagination, rate limits, workout ID stability, and update timestamps.
- Sample workout JSON covering:
  - %FTP power targets
  - absolute watts
  - ramps/ramp-like intervals
  - cadence targets
  - unsupported targets: HR zones, pace, RPE, free-form blocks
  - titles, descriptions, sport/type, dates, duration.

If TrainingPeaks API access is not available or requires partner approval, the plan
stops here and documents the blocker/alternative (e.g. manual export import later).

---

## 2. Connection and server architecture

Reuse the proven Strava pattern:

- **Bike Locker → Account** gets a **TrainingPeaks** connection card:
  - Connect / Reconnect via system-browser OAuth with loopback callback + random
    state validation.
  - Connected status, expiry/revoked handling, Disconnect.
  - Last import time, imported count, Import/Sync workouts action, error/retry
    states.
  - Signed-out/unconfigured/non-connected states remain honest local-only
    messages; no fake actions.
- **Server-side only tokens**:
  - New Edge Functions/worker modules, e.g.:
    - `trainingpeaks-connect` — exchange auth code, encrypt tokens, upsert
      `external_connections`.
    - `trainingpeaks-workouts` — verify user JWT, refresh/decrypt tokens,
      fetch/normalize workouts from TrainingPeaks, return safe workout definitions
      (never tokens).
    - `trainingpeaks-disconnect` — clear connection and cancel any pending import
      state.
  - Reuse existing `external_connections` table (`provider = 'trainingpeaks'` is
    already allowed) and AES-256-GCM token encryption helpers; no token ever enters
    Electron/renderer/IPC/logs.
  - Preserve Strava behavior; generalise provider/token helpers only where useful;
    `TrainingPeaks` mapper is new, not an overfit of Strava activity upload mapping.
  - Optional later: scheduled/background sync via `metadata` cursor + worker; MVP
    can be explicit user-triggered import.
- No cloud migration is needed for connection credentials unless a server-side
  workout mapping cache is later chosen.

---

## 3. Workout data mapping

Add a pure TrainingPeaks → CafeRide workout mapper
(`_shared/trainingpeaks-core.ts` or equivalent shared logic) returning a neutral
`ImportedWorkout` shape:

- Preserve:
  - Name/title
  - Description
  - Total duration
  - Ordered steps: label, duration seconds, ERG watts or SIM grade (currently TP
    workouts map mostly to ERG)
  - Target cadence where available
  - Ramp start→end targets
- Convert power targets:
  - `% FTP` → watts using the rider’s current FTP from synced preferences/profile.
  - Fixed watts → pass through within CafeRide limits (50–600 W FTP context,
    protocol limits).
  - Cadence → RPM if within valid range.
- Unsupported/ambiguous targets:
  - HR/pace/RPE/free-form targets get a deterministic fallback (e.g. estimated ERG
    watts from zone/description/category) only if reasonable; otherwise skip the
    step/workout and surface a clear mapping warning in the import report. Never
    silently fabricate precise intervals.
- Preserve source metadata for UI/traceability:
  - Provider `trainingpeaks`
  - External workout ID
  - Source name/description
  - Import timestamp / content hash
  - Optional `source`/`externalId` fields on the workout contract/store if needed
    for badges/filters and safe re-import.

Store imported mapping locally in Electron main SQLite (new additive migration,
e.g. v7 `external_workout_imports`):

- Key: `(user_id, provider, external_workout_id)`
- Fields: `local_workout_id`, `content_hash`, `imported_at`, `updated_at`,
  `deleted_at`, status/error.
- Account-scoped like Strava uploads/gear/profile; signing out hides mappings and
  imported-workout import actions remain account-aware.

---

## 4. Local workout library integration

- Use deterministic local workout IDs derived from provider + external ID
  (e.g. `tp-<sanitized-id>`) or the existing ID field so re-import updates the
  same backend workout rather than duplicating.
- Import through the existing backend-owned workout path (`SAVE_WORKOUT` protocol /
  C++ `workout_store`) so workouts behave exactly like custom workouts and persist in
  `~/.caferide/workouts`.
- Extend workout metadata additively if needed:
  - Optional `source` (`preset` / `custom` / `trainingpeaks`), `externalId`,
    `importedAt` trailing fields in `WORKOUT_LIST`/`SAVE_WORKOUT` and store format.
  - Regenerate protocol via `protocol/spec.json` + `node scripts/gen_protocol.mjs`;
    keep old clients backward-compatible.
- Workouts library UI:
  - “Import from TrainingPeaks” button/entry in the Workouts screen (or
    connected-account CTA) opens an import panel/dialog.
  - Show available workouts with selectable checkboxes (or Import all),
    duration/target summary, unsupported warnings.
  - Import progress/results: imported, skipped unchanged, updated, conflicts,
    failures.
  - Imported workout cards show a small TrainingPeaks/source badge and description;
    existing Start/Edit/Delete flows work.
- Re-import behavior:
  - Unchanged hash: skip.
  - Changed source + local workout unedited since import: update in place.
  - User locally edited imported workout: preserve local edits, surface conflict/skip.
  - Source workout deleted in TrainingPeaks: keep local copy (do not silently
    delete), mark source unavailable, offer manual delete.
- Account consideration: existing custom workouts are device-local/global in the
  backend store; decide whether imported workouts can be visible to other accounts
  on the same computer. MVP follows current local library behavior, with
  mapping/actions account-scoped; if strict per-account workout isolation is
  required, add owner metadata to the workout store/protocol as a follow-up
  decision.

---

## 5. Verification plan

- Mapper unit tests: %FTP conversion, watts/ramp/cadence, unsupported targets,
  durations, ordering, invalid data, deterministic IDs.
- Server tests with fake TrainingPeaks fetch: OAuth token exchange/refresh,
  expiry/revocation, 401 refresh retry, 429/backoff, pagination, malformed payloads,
  no token leakage.
- Service/local-store tests: account scope, guest/unconfigured/signed-out states,
  import idempotency, dedupe/update/conflict, delete disconnected, migration upgrade.
- UI jsdom tests: Account connection card states, Workouts import panel,
  progress/results, card badge, edit/delete/start actions, responsive/reduced
  motion.
- Backend/protocol tests: imported workout round-trip through
  `SAVE_WORKOUT`/`WORKOUT_LIST`/`WORKOUT_STATE`; mock protocol smoke; schema
  backward compatibility.
- Electron E2E against local Supabase + fake functions proxy + mock backend:
  connect, import list, import, restart persistence, re-import, conflict,
  disconnect, account isolation, offline/error, console clean.
- Real TrainingPeaks live test only once credentials/API access exist; clearly
  document if not exercised.

---

## 6. Phased delivery

1. **Discovery spike (0.5–1 day):** validate TrainingPeaks API/OAuth/scopes/sample
   data; decide exact mapping rules and limits.
2. **Connection foundation (1–2 days):** server functions + encrypted
   `external_connections` provider, main-process `trainingpeaks-*`
   service/client/runtime, IPC bridge, Account card connect/disconnect.
3. **Workout fetch + mapping (1–2 days):** TrainingPeaks workout fetch proxy, pure
   mapper, `ImportedWorkout` contract, mapping rules/tests.
4. **Import into local library (2–3 days):** SQLite mapping migration, deterministic
   IDs, protocol/store metadata additions if needed, import dialog/selection/results,
   re-import conflict handling, Workouts UI badges.
5. **Polish, tests, docs (1–2 days):** error/retry states, account isolation,
   Electron E2E, update `README.md`, `docs/ACCOUNTS_AND_BIKE_LOCKER.md`,
   `docs/WORKOUT_EXPERIENCE.md`, `docs/SUPABASE_SELF_HOSTING.md`, protocol
   docs/decision log.
6. **Later:** background/automatic TP workout sync, cross-device imported-workout
   sync, per-account workout isolation if needed, and TrainingPeaks upload/export
   as a separate feature.

Rough effort: **5–10 focused days**, largely dependent on TrainingPeaks API
access/approval and how messy their structured workout targets are.
