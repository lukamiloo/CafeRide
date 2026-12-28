# Strava GPX stream uploads — implementation plan

**Status:** **Planned** — saved 2026-12-28 for implementation the next day.
**Scope:** Replace the current Strava manual-summary upload (`POST /api/v3/activities`)
with real tracked GPX uploads via `POST /api/v3/uploads` so Strava records each
ride's distance, elapsed/moving time, elevation/track and map — the same basic
workflow Zwift/MyWhoosh use.

Related docs:
[`STRAVA_UPLOADS_GO_LIVE.md`](STRAVA_UPLOADS_GO_LIVE.md) (deployment and live
verification of the current Strava integration), [`SUPABASE_ACCOUNTS_HOSTING.md`](SUPABASE_ACCOUNTS_HOSTING.md),
[`../SUPABASE_SELF_HOSTING.md`](../SUPABASE_SELF_HOSTING.md),
[`../ACCOUNTS_AND_BIKE_LOCKER.md`](../ACCOUNTS_AND_BIKE_LOCKER.md),
[`../../supabase/functions/README.md`](../../supabase/functions/README.md).

## Goal

Upload a real GPX track per saved CafeRide ride through Strava’s asynchronous
`/uploads` endpoint, with Strava showing the ride on a map and reporting accurate
distance/time/elevation, while keeping tokens server-side, retries reliable and
uploads idempotent per activity UUID.

## What is missing today

- Current `strava-upload` calls `POST /activities` to create a **manual summary**
  (`VirtualRide`, name/duration/distance/description). Elevation is
  description-only and there is no GPS track/map/stream.
- CafeRide persists only ride summary aggregates (`RideSummaryAccumulator`), not
  a time-series track. Local SQLite has no track/stream table; Postgres
  `activity_streams` is metadata-only with no upload logic or storage bucket.
- Edge Functions/worker do not use or poll `/uploads`.

## 1. Record a ride track during the ride

Add a local track recorder alongside `RideCaptureController` that samples while
riding (adaptive, e.g. every 1–5 s or distance threshold):

- timestamp / elapsed seconds
- cumulative distance (m)
- elevation (m): `trail.elevationAt(distance % trail.distanceM)` for Free
  Ride/game workouts
- power, heart rate, cadence, speed
- trail id/name (for virtual GPS mapping)

Semantics to define/implement:

- **Free Ride / game-mode workouts:** use real trail progress and elevation,
  including loops.
- **Classic No-nonsense workouts:** no trail route; either generate a generic
  flat/virtual track from cumulative speed distance or disallow GPX upload for
  classic rides until they have route data.
- **Pauses/offline:** decide whether to omit samples or leave timestamp gaps;
  Strava derives moving time from timestamps.
- **End & Save / Loop forever:** End & Save stores a partial `completed:false`
  track; Loop forever extends the same activity/track rather than creating a
  second one.
- **Trail switches:** existing leave guard ends or discards the current ride, so
  one activity stays one trail (multi-trail single-activity remains separate).
- **Discarded rides / Stop:** never create a track or upload.

Persistence: add a local SQLite migration (v7) for track points or a compressed
stream blob keyed by activity UUID; finalize on activity save; delete on discard.
Old rides must continue to load without tracks.

## 2. Generate GPX with deterministic virtual GPS

GPX needs latitude/longitude, so map each deterministic Pixel Trail route to a
virtual polyline/circuit:

- Generate a deterministic circuit/path whose cumulative haversine length matches
  the route distance (including repeated laps), so Strava reports correct
  distance.
- Put trail elevation in `<ele>` and ride timestamps in `<time>`.
- Choose an intentional virtual anchor per trail/biome; document that coordinates
  are synthetic, not real rider location; make the loop shape look reasonable on
  a Strava map.
- Mark the upload as a trainer/virtual ride.

GPX generator tests:

- Deterministic output for same trail/distance.
- Total GPX distance matches route distance within tolerance.
- Elevation, timestamps, loop wrapping and bounded file size.
- Invalid/empty tracks fail cleanly.

Format decision: GPX supports time/distance/elevation/map. Power/HR/cadence may
not be reliably imported from GPX; either verify GPX extensions live with Strava
or add TCX/FIT later for full metric streams. GPX is the first target; `/uploads`
supports GPX/TCX/FIT.

## 3. Store/sync tracks for server-side retries

The Edge Function runs server-side and needs the GPX/track for immediate and
background retries:

- During cloud sync / before Strava upload, upload the GPX or compact track data
  to Supabase Storage (e.g. owner-scoped bucket `activity-streams` with RLS keyed
  by user/activity). Wire bucket creation/policies into local setup, production
  compose (Storage API exists; buckets/policies currently undefined) and backups.
- Populate `activity_streams` metadata (`storage_key`, `format`,
  `sample_rate_hz`, `sample_count`, `size_bytes`, `checksum`).
- Preserve guest-claim/account scope: guests upload on claim; sign-out/account
  switch hides tracks; user B cannot access user A’s stream.
- Simpler MVP alternative: include a small GPX inline in the Strava upload request
  and store it with the job payload; Storage is cleaner for retries/larger rides.

## 4. Use Strava `/uploads` instead of manual `/activities`

New flow in `strava-upload` + `strava-worker`:

1. Verify user JWT, activity ownership and stream availability.
2. Fetch/build GPX and call multipart:
   `POST https://www.strava.com/api/v3/uploads` with `file=<gpx>`,
   `data_type=gpx`, `name`, `description`, `trainer=1`,
   `external_id=<activity UUID>` (verify current `activity_type`/visibility
   fields against live Strava API).
3. Strava returns async upload id + status (`ready`, `processing`, `error`).
4. Store upload id/status in `external_sync_jobs.payload` (or add fields); keep
   `external_activity_links.status = "pending"` with `external_activity_id` null
   until complete.
5. Return pending/processing to desktop; UI shows “Uploading/Processing on
   Strava…” rather than claiming uploaded.
6. `strava-worker` polls `GET /uploads/{upload_id}` with backoff:
   - `processing` → short reschedule
   - `ready` → persist returned Strava activity id + `uploaded_at`, mark job/link
     uploaded
   - `error` → classify permanent (malformed GPX) vs transient (network/429) and
     surface retry/reconnect messages
   - respect Strava rate limits (default app ~200 requests/15min, 2,000/day;
     upgraded tiers 400/4,000)
7. Idempotency via activity UUID + `external_activity_links`; retries must not
   create duplicate Strava activities.
8. Keep token refresh/encryption/disconnect/cancel unchanged; update tests for
   the two-stage workflow.

Existing `external_sync_jobs.kind` constraint is `upload_activity`/`delete_activity`;
polling can reuse `upload_activity` with upload state in `payload`, or add a
migration for explicit processing/poll states. Existing
`external_activity_links` already supports pending with nullable external id.

## 5. Desktop / UI updates

- `StravaService` must ensure/send the stream before invoking `strava-upload` and
  interpret pending/processing/ready/error states.
- Local `external_uploads` status may need a processing distinction; Account and
  History should show “Processing on Strava…” with honest retry/error states.
- Post-ride prompt stays the same; Skip/discard/no-track must not queue uploads.
- Visibility: current summary mapper maps CafeRide `friends` → `followers_only`,
  `private` → `only_me`. Verify `/uploads` privacy support; if absent, set
  privacy after creation via Strava activity update API or document behavior.

## 6. Verification plan

Automated:

- GPX generator tests (deterministic coordinates, distance/elevation/time, loops,
  empty/invalid).
- Track recorder + local SQLite migration/restart persistence; Free Ride,
  game-mode workout, classic workout, End & Save, Loop forever, discard, trail
  switch.
- Stream sync/storage tests + RLS (owner-only, account switch, guest claim).
- Edge Function tests with fake Strava `/uploads`: create, processing→ready poll,
  error/backoff, 429, token refresh, duplicate/idempotency, missing stream.
- Renderer/desktop status tests for processing/uploaded/error/retry.

Live with a real Strava account/app:

- Connect → record ride → upload GPX → wait for processing → verify Strava
  activity appears with correct distance, elapsed time, elevation, map/track and
  trainer flag.
- Repeat upload (no duplicate), private/followers visibility, revoke/reconnect,
  disconnect, worker retry after app closed, classic workout behavior, large
  100 km file size.

## 7. Product decisions to settle first

1. **Synthetic GPS:** which virtual anchor/loop should each trail/biome use?
   Should Strava display a map at a virtual location?
2. **Classic workouts:** generate a flat synthetic route from speed distance, or
   only allow GPX upload for Free Ride/game-mode workouts with a trail?
3. **Metrics:** GPX only (distance/time/elevation/map) or GPX + TCX/FIT for
   power/HR/cadence streams?
4. **Storage retention:** how long to keep GPX/stream files after upload? Delete
   on disconnect or ride/account deletion?
5. **Visibility:** verify `/uploads` privacy fields and whether post-upload
   activity update is needed.

## 8. Suggested phasing

1. Track recording + local persistence (capture, SQLite migration, tests).
2. GPX generator + virtual route mapping (pure module, validation tests).
3. Cloud stream storage/sync + `activity_streams` RLS/bucket.
4. Edge Function `/uploads` workflow + worker polling + tests.
5. Desktop processing states/UI + live Strava verification.
6. Optional TCX/FIT metric streams and visibility cleanup.

Estimated effort: roughly **5–10 focused development days** plus live Strava
debugging, because it spans ride capture, local/cloud stream storage, GPX
generation, Edge Functions/worker and upload UI. Existing Strava connection,
token security, retry queue, account scoping and post-ride prompt are reused.
