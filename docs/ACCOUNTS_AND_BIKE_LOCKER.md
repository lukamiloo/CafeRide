# User Accounts, Progress & Bike Locker — Architecture Plan

> **Status:** Phase 1 Steps 1–9 implemented and verified — local SQLite ride-history store + typed IPC bridge (Step 1), self-hosted Supabase schema/RLS scaffold (Step 2), local Bike Locker shell with History / Progress and Rider views (Step 3), the main-process Supabase auth foundation with the encrypted session store and Bike Locker Account tab (Step 4), cloud ride sync: main-process upload with retry queue, paginated download/merge, account-scoped History and sync status/controls in History and Account (Step 5), Bike Locker Gear: local gear CRUD/defaults/retire/delete/mileage with the Gear tab and cloud gear sync, default-gear ride linking, guest claim and account isolation (Step 6), rider profile cloud sync + Appearance colour customisation applied live in Pixel Trail, game-mode workouts and the pop-out HUD (Step 7), the Friends screen with friend requests/accept/decline/remove, block/unblock, friends-only unit-aware leaderboards (metrics/periods + opt-out), privacy controls, account-scoped SQLite cache and additive cloud RPC migration 0004 (Step 8), and Strava upload-only integration: a post-ride Upload/Skip prompt after saved rides gated on an active connection, Account connect/disconnect/status + History upload status/retry, a main-process service with local SQLite `external_uploads` queue, and server-side Edge Function OAuth/refresh/upload/worker scaffold using the existing external-connection tables (Step 9). The earlier Step 6 WIP checkpoint was resolved on `main`. See §17 Steps 8–9 and §18.
> **Updated:** 2026-12-27  
> **Scope:** Account system, saved ride stats/history, Bike Locker (rider/gear/customization), friends & leaderboards, Strava upload, and the architectural hooks for later sync/realtime features.

---

## 1. Summary

CafeRide stays **desktop-first and local-first during rides**, while a small **self-hosted Supabase** stack on a North American VPS provides accounts, cloud backup/sync of ride summaries, the Bike Locker, and social features.

Core decisions:

| Area | Decision |
|---|---|
| Cloud platform | **Self-hosted Supabase** (Postgres + Auth + PostgREST + Storage) on a single NA VPS, deployed with Docker Compose |
| Primary DB | **PostgreSQL** (no NoSQL store) |
| Platforms | Desktop only now; mobile/web later |
| Rider model | Single rider per device |
| Offline | Online required for account/cloud sync; local history/cache remains usable and uploads retry |
| Auth | Email/password, magic link, Google OAuth at launch; **Apple Sign In later** |
| Guest mode | Optional/nice-to-have; local recording works without an account |
| Privacy default | **Friends only** for profile and new activities; per-activity override; **leaderboards have an opt-out** |
| Ride data | **Summaries only initially**; second-by-second streams explicitly deferred |
| Old rides | Keep all ride summaries from launch forever; local history supports old-ride stats |
| Bike Locker | Rider details, gear/maintenance, color-code customization; syncs across devices |
| Strava | **Upload-only, user's own rides**; no import/GPX yet |
| TrainingPeaks | Future scope; keep provider extension clean |
| Friends | Phase 1 = friends + synchronized leaderboards; live co-op/ghost riding is future-friendly but not built now |
| Region | North America |
| Target scale | 1,000 users comfortably, with a clear upgrade path |
| Managed-vs-self-hosted | Self-hosted now; migration path to managed Supabase preserved |

---

## 2. Goals & Non-Goals

### Goals

1. Create an account from the desktop app, sign in on multiple devices, and keep profile/rider settings in sync.
2. Automatically save every completed ride's summary to the cloud and make lifetime/recent progress stats available, including old rides.
3. Add a **Bike Locker** section for rider details, gear, and in-game appearance (starting with color codes).
4. Support friends and privacy-aware leaderboards without needing a custom social backend.
5. Upload rides to Strava on the rider's behalf.
6. Be cheap (≈$10–20/month at launch), fast for NA users, and operationally simple for a solo maintainer.
7. Preserve a low-friction path to managed Supabase and future real-time features.

### Non-Goals (for this phase)

- Offline-first cloud sync / CRDT conflict resolution (online is required for cloud writes; local retry queue is still used).
- Importing rides from Strava, GPX files, or TrainingPeaks.
- Saving raw 1 Hz telemetry streams (schema/design is prepared, upload is off initially).
- Live synchronized rides / co-op riding (architecture boundaries are reserved, implementation is future work).
- Complex customization store, entitlements, or cosmetic marketplace.
- Web/mobile clients.
- Apple Sign In at launch.

---

## 3. Target Architecture

### 3.1 High-level

```
┌────────────────────────── Desktop app (Electron) ──────────────────────────┐
│                                                                            │
│  Renderer (UI)                                                             │
│    ├─ Ride screen / metrics / HUD / Graphs                                 │
│    ├─ Workouts, Home, Settings                                             │
│    └─ Bike Locker + History + Friends + Leaderboards (new)                 │
│              │ IPC (typed, narrow)                                         │
│  Electron main process                                                     │
│    ├─ Supabase client (Auth/PostgREST/Storage) — anon key + user JWT       │
│    ├─ Local SQLite (WAL): profile cache, gear, activity history,          │
│    │   sync_queue, settings snapshots                                     │
│    ├─ OAuth helper (system browser + loopback/custom protocol)             │
│    └─ OS keychain via safeStorage (refresh token only)                     │
│  C++ backend                                                               │
│    ├─ BLE devices, trainer control, ride session, workout runner          │
│    └─ Emits completed ride summary + raw samples to Electron main          │
│                                                                            │
└──────────────────────────────────┬─────────────────────────────────────────┘
                                   │ HTTPS (TLS)
                                   ▼
┌──────────────────────── Self-hosted Supabase (NA VPS) ─────────────────────┐
│  Caddy / Kong (TLS + routing)                                              │
│    ├─ GoTrue (Auth: email/password, magic link, Google, later Apple)      │
│    ├─ PostgREST (auto REST API, RLS-enforced)                              │
│    ├─ Storage API (avatars, future raw streams; local volume)             │
│    ├─ Postgres 15+ (core data, RLS, SQL RPC/views, leaderboard queries)    │
│    ├─ Optional: Deno Edge Functions (Strava upload worker/webhooks, jobs) │
│    └─ Optional: Studio (admin only, IP-restricted)                         │
│                                                                            │
│  Off-box backups: nightly encrypted pg_dump + storage volume → R2/B2      │
│  Transactional email: Resend/Postmark (magic links, verification, reset)   │
└────────────────────────────────────────────────────────────────────────────┘
                                   │
                    Strava API (upload only, later)
```

### 3.2 Local-first responsibilities

- **C++ backend** owns real-time ride state and BLE; it finishes a ride and emits a structured `CompletedRide` event.
- **Electron main** owns local persistence (`SQLite`) and cloud sync:
  - Writes the completed ride summary locally immediately.
  - Computes or receives summary metrics (duration, distance, elevation, avg/max power, avg HR, avg cadence, calories, TSS/load, workout/route IDs, gear ID, started_at).
  - Enqueues a cloud upload and optional Strava upload.
  - Caches profile, gear, appearance, friends, and recent activities for instant UI.
- **Renderer** never stores tokens and never talks to Postgres directly with elevated credentials; it calls IPC. (Supabase reads may move to main or remain renderer-side with the user JWT; tokens stay in main/keychain for security.)

### 3.3 Write path (ride completion)

1. Ride ends → C++ backend emits summary.
2. Main writes `activities` row locally (UUID generated client-side) with `upload_state = 'pending'`.
3. UI shows the ride in history/stats immediately from local SQLite.
4. Sync worker uploads the summary to `activities` (idempotent upsert by UUID + user).
5. On success mark `sync_state = 'synced'`; record server `updated_at`.
6. If a Strava connection exists and the rider enabled auto-upload, enqueue an external upload job with idempotency key = activity UUID.

### 3.4 Read path

- History, progress charts, Bike Locker, and cached leaderboards read **local SQLite first**.
- Background refresh pulls deltas/new rows and updates local cache.
- Social screens use stale-while-revalidate; no blocking network call needed to open a screen.
- Privacy filtering is always enforced **server-side** via RLS/views/RPCs; the client is not trusted.

### 3.5 No-offline policy

- Cloud account actions and writes require network; local recording/history remains available.
- A small **retry queue** handles transient network loss (common after finishing a ride); this is not a full offline conflict-resolution system.

---

## 4. Hosting & Infrastructure

### 4.1 Self-hosted Supabase stack (v1)

**Single NA VPS (recommended baseline):**
- 2–4 vCPU, 4 GB RAM, 40–80 GB SSD, Ubuntu LTS; providers: Hetzner (Ashburn/Hillsboro), DigitalOcean, or similar.
- Estimated VPS cost: **$9–20/month** depending on provider/size.
- Deploy with Docker Compose (official Supabase self-hosted compose) optionally managed by **Coolify**; reverse proxy **Caddy** (automatic TLS) or Kong.
- Run:
  - Postgres (volume, tuned for a few GB)
  - GoTrue (Auth)
  - PostgREST
  - Storage API + object volume
  - Kong/Caddy
  - Studio (optional, not exposed publicly; IP allowlist/VPN)
  - Edge Functions (optional; only if needed for Strava worker/webhooks; can start with a small always-on worker process)
- Skip Realtime service initially unless/until needed.

**Supporting services (not self-hosted by preference):**
- Transactional email: **Resend** (free tier 3,000 emails/month) or Postmark — required for magic links, verification, password reset.
- Off-box backup: **Cloudflare R2** or Backblaze B2 (encrypted backups only; pennies/month). Object storage stays optional for raw streams later.
- DNS: Cloudflare (or registrar DNS). Custom domain e.g. `api.caferide.com`.
- Monitoring: lightweight uptime check (Uptime Kuma on a separate free/cheap monitor, or Better Stack free tier) + alerts.

### 4.2 Cost estimate (launch, 1,000-user ceiling)

| Item | Monthly cost (approx.) |
|---|---:|
| NA VPS (4 GB) | $10–20 |
| Domain (annualized) | $1–2 |
| Backups storage (R2/B2) | < $2 |
| Transactional email (free tier) | $0 |
| Monitoring / TLS | $0 |
| **Total** | **≈ $12–24 / month** |

This is close to managed Supabase Pro ($25/mo) — self-hosting buys control, not huge cash savings. The decision is deliberate for this project.

### 4.3 Backups & recovery

- Nightly `pg_dump -Fc` of the database + copy of the Storage volume, encrypted, to R2/B2.
- Retention: 14 daily + 8 weekly + 6 monthly minimum.
- Optionally archive WAL for point-in-time recovery after v1 if data grows.
- **Document and test a restore** at least once before launch; a backup that has never been restored is not a backup.
- Deploy updates during a small maintenance window; pin image versions; subscribe to Supabase security advisories.

### 4.4 Scaling to 1,000 users

- 1,000 users is easily handled by one 4 GB instance if raw streams stay off DB and uploads are post-ride.
- Add caching/denormalized leaderboard snapshots only if social queries become heavy.
- Upgrade path without rewrite:
  - vertical: 8 GB VPS
  - split: managed/self-hosted Postgres off the app VPS or move object storage to R2
  - managed: move to Supabase Cloud Pro using the migration plan below.

### 4.5 Keeping the managed-Supabase door open

- Keep all schema/RLS/RPCs in versioned SQL migrations in the repo.
- Keep app code on plain Supabase client APIs + explicit SQL RPCs; no patching self-hosted internals.
- Store **object keys**, not absolute Storage URLs, in DB rows.
- Keep cloud endpoint/keys in one config/env layer.
- **Desktop runtime config seam (packaging Step 4):** `clients/desktop/electron/app-config.ts` + bundled `clients/desktop/resources/app-config.json` are the single runtime config for Electron main (`features.accounts/friends/strava`, `supabaseUrl`, `supabaseAnonKey`, `googleEnabled`, `stravaClientId`, optional redirects). Packaged builds default local-only (all features false, null Supabase/Strava values), dev stays env-driven (`WITH_SUPABASE=1` / manual `CAFERIDE_SUPABASE_*`), and env overrides still work for dev/E2E and packaged tests (`CAFERIDE_APP_CONFIG_FILE`, `CAFERIDE_FEATURE_*` explicit switches). Env Supabase credentials enable accounts + friends; a Strava client id enables Strava; friends/Strava require accounts. Only publishable/anon keys are accepted (`classifyAnonKey`); `service_role`/`sb_secret_` keys, secret-shaped config fields and unrelated secret env vars are rejected/ignored with reason-code-only diagnostics. Account/Friends/Strava services stay safely unavailable over IPC when their feature gate is off, with honest local-only UI states, and local SQLite/preferences/`~/.caferide` paths are unchanged. Enabling hosted cloud later is a config/build change, not a service refactor.
- Avoid self-hosted-only features (custom Docker plugins, modified auth schema, ad hoc DB edits).
- Use standard extensions supported by managed Supabase (`pgcrypto`, `uuid-ossp`, etc.).

---

## 5. Identity & Authentication

### 5.1 Supported methods

- Launch: **email/password**, **magic link**, **Google OAuth**.
- Later: **Apple Sign In** (requires Apple Developer Program, Services ID, key, verified domain, and redirect URI updates).
- Optional later: guest mode that later creates an account and claims local data.

### 5.2 Desktop auth flow

1. User clicks **Sign in / Create account** in Bike Locker → Account.
2. App opens system browser (`shell.openExternal`) to Supabase Auth (PKCE) or provider OAuth URL using loopback (`http://127.0.0.1:<port>/callback`) or custom protocol (`caferide://auth/callback`).
3. Browser returns authorization code; main process exchanges it for a session.
4. **Refresh token** stored in OS keychain via Electron `safeStorage`; access token kept in memory only; renderer never sees refresh tokens.
5. Session auto-refreshes in main; sign-out clears keychain + local cached private data.
6. On desktop, after login the app restores profile/gear/history from local SQLite and queues any unsynced local rides.

### 5.3 Account lifecycle

- Profile created automatically in `profiles` on first sign-in (trigger from `auth.users`).
- Email verification handled by Supabase Auth; magic link is single-use.
- Sign-out: keep local ride history (offline) but hide cloud-only data; require sign-in to re-enable sync.
- Account deletion: delete cloud rows/storage via an Edge Function/RPC (service role) and purge local account-specific cache; export user data as JSON/CSV before deletion (future setting).
- Guest → account upgrade later: local rides get associated with the new user and queued for upload (optional feature).

### 5.4 Authorization

- All DB access uses the authenticated role with **Row-Level Security** enabled on every user table.
- Service-role key is **never** shipped in the desktop app; only Edge Functions/worker use it.
- Secrets (JWT secret, service role key, external provider client secrets, token encryption key) remain in server env/Coolify secrets.

---

## 6. Data Model (Postgres)

General conventions:
- `uuid` primary keys (client-generated for activities/gear; server-generated acceptable elsewhere).
- `timestamptz` timestamps, `created_at`, `updated_at`.
- Soft deletes only where sync/undo needs them (`deleted_at`).
- Owner columns indexed; composite indexes for history/feed queries.
- RLS enabled by default; explicit policies below.
- Internal `auth.users` is managed by GoTrue; app data lives in `public` schema.

### 6.1 `profiles`

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | references `auth.users(id)` on delete cascade |
| `handle` | citext unique | chosen username/handle |
| `display_name` | text | |
| `avatar_key` | text null | storage object key, not full URL |
| `weight_kg` | numeric null | rider detail |
| `ftp_w` | integer null | default from existing FTP preference |
| `units` | text | `metric` / `imperial` |
| `region` | text null | optional |
| `visibility` | text | `friends` (default) / `private` / `public` — profile/activity default |
| `leaderboard_opt_out` | boolean default false | **opt-out toggle**; hides user from leaderboards |
| `height_cm`, `birth_year`, `max_hr` | optional | later personalization |
| `appearance` | jsonb default `{}` | rider/bike color codes etc.; schema versioned |
| `created_at`, `updated_at` | timestamptz | |

Notes:
- Public/friend-readable projections should use a **view/RPC** (e.g., `friend_profiles`) that excludes sensitive fields (weight by default, email/private metadata) rather than exposing table columns.
- RLS: users can select/update only their own `profiles` row directly; friend-visible profile fields come from a `security definer` function or view that checks accepted friendship + visibility.

### 6.2 `gear` and components

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | |
| `user_id` | uuid FK → profiles | owner |
| `name` | text | e.g., "Gravel Bike", "TT Rig" |
| `kind` | text | `bike` / `shoes` / `trainer` / other |
| `brand`, `model` | text null | |
| `color` | text null | display accent/color code |
| `is_default` | boolean | one default bike per user |
| `retired_at` | timestamptz null | retired gear excluded from picker |
| `mileage_m` | numeric default 0 | denormalized total; updated from rides |
| `appearance` | jsonb default `{}` | bike color codes/skins used in-game |
| `created_at`, `updated_at` | timestamptz | |

Component/maintenance tracking (phase 2 of Bike Locker, schema prepared):
- `gear_components(id, gear_id, kind, name, installed_at, retired_at, mileage_m, service_interval_m, notes)`
- Ride linkage: `activities.gear_id`; total mileage can be recomputed or incremented on activity insert. Components optional in first Bike Locker cut.

RLS: owner-only CRUD; friends never read raw gear rows directly; ride cards may expose a gear name only if the activity owner chooses to show gear.

### 6.3 `activities` (ride summaries)

| Column | Type | Notes |
|---|---|---|
| `id` | uuid PK | generated client-side; idempotent uploads |
| `user_id` | uuid FK → profiles | owner |
| `started_at` | timestamptz | ride start |
| `ended_at` | timestamptz | |
| `duration_s` | integer | moving/elapsed as defined |
| `distance_m` | numeric | |
| `elevation_gain_m` | numeric | |
| `avg_power_w`, `max_power_w` | numeric null | |
| `normalized_power_w` | numeric null | if computed |
| `avg_hr_bpm`, `max_hr_bpm` | integer null | |
| `avg_cadence_rpm`, `max_cadence_rpm` | integer null | |
| `calories` | numeric null | |
| `tss_load` | numeric null | load metric |
| `workout_id`, `workout_name` | text null | optional snapshot |
| `route_id`, `route_name` | text null | virtual route/world |
| `gear_id` | uuid FK → gear null | bike used |
| `visibility` | text null | overrides profile default: `friends` / `private` / `public` |
| `source` | text | `caferide` initially (`strava` future) |
| `is_historic` | boolean default false | imported/legacy flag |
| `summary_json` | jsonb default `{}` | extensible metrics (zones, intervals, etc.) |
| `created_at`, `updated_at` | timestamptz | |

Indexes:
- `(user_id, started_at desc)` — history and progress charts.
- `(started_at)` for admin/leaderboard jobs.
- partial indexes where useful.

RLS:
- Owner: select/insert/update/delete own rows.
- Friends: select where `visibility != 'private'` and accepted friendship exists and profile visibility allows it.
- Public: select where `visibility = 'public'`.
- Add a `security definer` function for friend feed/leaderboards to avoid risky recursive RLS subqueries; test thoroughly.

### 6.4 `activity_streams` (future — no rows initially)

Prepared schema only; no uploads in phase 1:

| Column | Type | Notes |
|---|---|---|
| `activity_id` | uuid PK/FK → activities | 1:1 |
| `storage_key` | text | R2/local storage key |
| `format` | text | e.g., `gzip-json-v1`, later FIT |
| `sample_rate_hz` | numeric | likely 1 Hz |
| `sample_count` | integer | |
| `size_bytes` | integer | |
| `checksum` | text | sha256 |
| `created_at` | timestamptz | |

### 6.5 Friendships & blocks

- `friendships(id, requester_id, addressee_id, status, created_at, responded_at)` where status ∈ `pending | accepted | declined`.
- Prevent self-friendship and duplicate pairs; enforce canonical pair uniqueness via unique index on `(least(a,b), greatest(a,b))` or check in RPC.
- Accepted friendship is symmetric for visibility; pending is visible only to the two parties.
- `blocks(blocker_id, blocked_id, created_at)` — either side can block; blocks remove friendship and prevent requests/visibility.
- RPCs: `send_friend_request(handle)`, `respond_friend_request(id, accept)`, `remove_friend(id)`, `block_user(id)`, `list_friends()`, `list_friend_requests()`.
- RLS: users can see/manage friendship rows where they are requester or addressee; writes through validated RPCs to prevent spoofing states.

### 6.6 Leaderboards & challenges

Phase 1 = synchronized leaderboards (weekly/monthly/all-time totals) among friends, with opt-out.

Approach:
- Start with SQL RPC `friend_leaderboard(metric, period)` that aggregates accepted friends' `activities` (respecting activity visibility, profile visibility, and `leaderboard_opt_out = false`). Friend lists are small, so on-demand SQL is fine at 1,000 users.
- If global/period leaderboards or large friend lists arrive, add scheduled `leaderboard_snapshots`:
  - `leaderboard_snapshots(period_start, period_kind, metric, user_id, value, rank, computed_at, scope)`.
  - Computed by cron/worker from activities; cache for fast reads.
- Metrics initially: distance, time, TSS/load, rides count, elevation. Add climbing/avg power later if desired.
- **Opt-out:** `profiles.leaderboard_opt_out` (default false) excludes the user from all leaderboard outputs; UI toggle in Bike Locker → Account/Privacy.
- Public/global leaderboards later require explicit public-profile opt-in; friends-only is the default scope.

### 6.7 External connections (Strava, TrainingPeaks future)

- `external_connections(id, user_id, provider, provider_user_id, access_token_encrypted, refresh_token_encrypted, expires_at, scopes, status, last_sync_at, created_at, updated_at)` — tokens encrypted at rest with app-level key; RLS: owner may see non-secret metadata only; secrets accessed only by service role/Edge Function.
- `external_activity_links(activity_id, provider, external_activity_id, uploaded_at, status)` — unique `(provider, external_activity_id)` + unique `(activity_id, provider)` for idempotency.
- `strava_upload_queue` or generic `external_sync_jobs` — queue with retry/backoff, last error, attempts.
- No OAuth tokens ever returned to renderer.

### 6.8 Privacy / sharing model

Defaults:
- New profile: `visibility = friends`.
- New activity: inherits profile default (`friends`); user can change per activity to `private` or `public`.
- Personal stats/history always visible to the owner regardless of visibility.
- Friends can see only what activity/profile visibility allows. Leaderboards respect both.

Suggested user controls in Bike Locker → Account & Privacy:
- Default activity visibility (Friends / Private / Public).
- Per-activity visibility override in History.
- **Leaderboard participation** toggle (opt out) — default visible among friends, one click to hide from all leaderboards.
- Optional: share gear used, hide weight/HR, etc. (future; keep model simple first).
- Block / remove friend.

---

## 7. Sync & Cloud API

### 7.1 Local SQLite (desktop main)

Tables mirror the cloud for offline/cache needs:
- `local_profile`, `local_gear`, `local_activities`, `local_appearance`, `friends_cache`, `leaderboard_cache`, `sync_queue`, `settings`/meta.
- `sync_queue(id, entity_type, entity_id, operation, payload, attempts, next_attempt_at, last_error)`.
- SQLite WAL mode; access only from Electron main (or C++ backend, but not both).
- On sign-in: upload pending local activities (idempotent UUIDs), then pull remote history/gear/friends into local cache.
- On sign-out: clear tokens; keep local ride history optionally, hide cloud social data.

### 7.2 Supabase interaction

- Desktop uses `@supabase/supabase-js` in main (or a thin API wrapper) with anon key + user JWT.
- Reads/writes use RLS-protected tables + explicit RPCs for social logic.
- Uploads:
  - Summary insert/upsert: `upsert activities` with `Prefer: resolution=merge-duplicates` on UUID.
  - History fetch: paginated `select ... order by started_at desc`.
  - Progress aggregates: RPCs or indexed queries by date ranges.
- Server-side validation: duration/distance/power non-negative, sensible upper bounds; reject malformed payloads. Basic plausibility checks enough at launch (game data is client-produced; full anti-cheat is a future concern).
- Versioning: keep public RPC signatures backward-compatible; add columns with defaults; avoid breaking desktop updates.

### 7.3 Failure handling

- On network failure, keep `sync_queue` entry and retry with exponential backoff; UI shows sync state ("Synced", "Pending upload").
- Do not block ride completion on upload.
- Never double-insert: client UUID primary keys + idempotent upsert.

---

## 8. Bike Locker

New top-level app section with account/customization subsections. Step 3 shipped the shell with **History** (default) and **Rider**; Step 4 added **Account**; Step 6 added **Gear**; Step 7 adds **Appearance** as a registry entry (`LOCKER_SECTIONS`) plus its view — all five sections are implemented and no dead tabs are rendered.

### 8.1 Rider (profile)
- Display name, handle, avatar (Storage key; optional; initials fallback).
- FTP, weight, units (shared with existing preferences; sync into profile when signed in; editing updates both local prefs and cloud).
- Default privacy & leaderboard opt-out.
- Sign in/out/account state; sync status indicator.
- Existing settings remain reachable; avoid duplicating unit conversion logic—use existing preference helpers.
- **Implemented in Step 7:** display name/handle-backed profile, weight, FTP, units, default visibility (`friends`/`private`/`public`), leaderboard opt-out and appearance sync between the existing preferences store and cloud `profiles` with local SQLite cache, guest edit claim, account isolation, sign-in hydration, last-write-wins merge, retry/backoff and a Rider/Appearance sync strip + **Sync now**; handle is shown read-only when signed in. See §17 Step 7.

### 8.2 Gear
- **Implemented in Step 6:** list bikes/shoes/trainers/other gear with kind, brand/model, color swatch, default/retired badges, derived mileage (linked ride distance) and ride count; add/edit with inline validation, set default, retire/reactivate, inline-confirmed delete (rides stay in History without the link, default promotes to the next active gear); signed-in cloud sync with a Gear sync strip + Sync now; signed-out/guest gear is claimed on the next sign-in. New rides inherit the rider's scoped default gear (`gear_id`), and History ride details show the linked gear name. See §17 Step 6 for architecture, IPC, limits and verification.
- Components/maintenance tracking later (schema-ready; `gear_components` cloud table exists).

### 8.3 Appearance / customization (colours first)
- Versioned appearance JSON document per rider/profile and per gear:
  ```json
  {
    "version": 1,
    "rider": { "jersey": "#f6c85f", "helmet": "#4fd1c5", "shorts": "#1f2937" },
    "bike": { "frame": "#60a5fa", "accent": "#fb7185", "wheels": "#e5e7eb" }
  }
  ```
- Validate against allowlisted hex/palette values; unknown keys ignored (forward-compatible).
- Sync across devices; last-write-wins with `updated_at` and client-side conflict notice optional.
- Game renderer reads local appearance immediately; changes apply live on next scene update.
- Avoid building an inventory/entitlement system until cosmetics beyond colours are planned.
- **Implemented in Step 7:** `appearance-contract.ts` owns version-1 defaults/palette/normalization (invalid/unknown keys fall back or are ignored); local `rider_profiles.appearance_json` + preferences cache sync with cloud `profiles.appearance`; Bike Locker → **Appearance** tab has six colour slots (jersey/helmet/shorts/frame/accent/wheels), palette swatches + hex inputs with inline validation, live pixel-art preview, Reset/Discard/Save and a profile sync strip; `drawCadeRider`/`drawScene`/`drawHudCadeScene` apply the saved colours deterministically in Free Ride, game-mode workouts, the pop-out HUD and trail previews while keeping biome backdrops and reduced motion intact. See §17 Step 7.

### 8.4 Account & Connections
- **Implemented in Step 4:** Account tab with email/password sign-in + create account, magic-link email sign-in and Google (when the server + `CAFERIDE_SUPABASE_GOOGLE_ENABLED=1` enable it); signed-in profile summary (initials, display name, `@handle`, email, cloud profile status) and Sign out; header pill `Local · signed out` / `Signed in · <name>`; unavailable panel when accounts aren't configured. See §17 Step 4 for architecture, IPC and security details.
- **Implemented in Step 5:** cloud ride sync — automatic upload of local completed rides while signed in (with retry/backoff queue), download/merge of cloud ride summaries into local SQLite for cross-device history, and a **Ride sync** row + **Sync now** action in the signed-in Account panel (plus a sync strip in History). Rider/profile values, appearance and privacy toggles still stay local.
- **Implemented in Step 6:** cloud gear sync inside the same main-process sync pass (gear before rides, gear download/merge before ride download, default switches through `set_default_gear`, owner-scoped deletes, derived-mileage snapshots, first-upload ride gear-link backfill), Gear tab with Sync now, guest gear claimed on sign-in, and ownership-safe activity gear links. Rider/profile values and appearance still stay local. See §17 Step 6.
- **Implemented in Step 7:** rider profile + appearance sync rides the same main-process sync pass (profile upload/download before gear and rides): local `rider_profiles` cache (migration v4), guest-edit claim on sign-in, dirty local edits win until uploaded, cloud newer revisions update by `updated_at`, owner-only `profiles` UPDATE/own-row SELECT via RLS, generic retry/backoff and profile counts in `SyncStatus`; the Account projection/header pill stay aligned with synced display name/handle/units/visibility. Rider adds visibility/default privacy, leaderboard opt-out and read-only handle; Appearance adds colour customisation with live in-game/HUD rendering. See §17 Step 7.
- **Implemented in Step 8 (Friends):** own top-level **Friends** screen (Home fifth card, row 2 column 2) with **Friends** / **Leaderboards** / **Privacy** tabs; friend requests by handle (case-insensitive/trimmed, inline validation + clean domain errors), incoming accept/decline, outgoing cancel, remove friend, blocked-riders list with two-step block and unblock; friends-only leaderboards (`friend_leaderboard` for distance/time/elevation/TSS/rides × weekly/monthly/all-time) with unit-aware values, opt-out/privacy notices, empty/loading/error states and stale-while-revalidate account-scoped SQLite cache (migration v5); Privacy panel edits default visibility and leaderboard opt-out through the shared preferences/profile-sync path (auto-save + sync pass, live in Settings/Rider/Account/header) and surfaces blocked riders with Unblock; account isolation, sign-out DOM/cache clearing and honest signed-out/unavailable messaging; cloud migration 0004 adds `list_blocked_users()` and a backward-compatible `list_friends()` `friendship_id` column. See §17 Step 8.
- **Implemented in Step 9 (Strava upload-only):** signed-in Account adds a **Strava upload** card with connection status, **Connect Strava**/**Reconnect Strava** (system browser + loopback OAuth callback), **Disconnect**, upload summary and **Retry uploads**; unconfigured/unavailable or signed-out builds show honest local-only copy with no fake actions. After every successfully saved ride — natural workout/Free Ride finish or **End & Save** from the leave modal, never discard/exit-without-saving — an app-level **Upload ride to Strava?** dialog asks **Skip** or **Upload to Strava** only while the signed-in rider has an active Strava connection. One prompt per saved activity UUID (Loop forever re-saves the same id without re-prompting); the prompt sits above completion overlays, keeps the finish screen intact after Done/Close, and shows uploading/uploaded/queued/failed states honestly. History expanded details add a Strava status row with **Upload to Strava**/**Retry upload** while connected. OAuth tokens never exist in Electron: `strava-connect`/`strava-upload`/`strava-disconnect`/`strava-worker` Edge Functions (scaffold, server secrets only) exchange the loopback code, AES-256-GCM encrypt tokens, refresh them and call Strava's summary `POST /activities`; a local SQLite migration v6 `external_uploads` row per `(user, activity, provider)` plus the existing unique cloud link/job rows give idempotency, retry/backoff and account isolation. See §17 Step 9.
- **Later (provider / account future):** password reset and account delete/export, sync history/activity log, per-activity visibility override UI, Strava deauthorization webhooks/auto-upload preferences, TrainingPeaks provider implementation and GPX/stream uploads, live co-op/ghost riding.

---

## 9. Strava Upload-Only Integration

- **Scope:** upload-only for the connected rider's own rides; no import, GPX/TCX/FIT files or second-by-second streams yet. TrainingPeaks is deferred; a generic provider mapper/token-encryption/queue vocabulary is in place, but only Strava is implemented.
- **Connection management:** Bike Locker → Account shows connection status and Connect/Reconnect, Disconnect, upload summary and Retry uploads. OAuth runs in the system browser against `https://www.strava.com/oauth/authorize` with only `activity:write` + `read` scopes and a random `state`, returning to the existing ephemeral loopback callback listener (`http://127.0.0.1:<port>/callback`). Main verifies the state and forwards the one-time code + redirect URI to the `strava-connect` Edge Function with the rider's Supabase JWT; the function exchanges the code, AES-256-GCM encrypts access/refresh tokens with a server-only key and upserts `external_connections` with the service role. The desktop build only receives `CAFERIDE_STRAVA_CLIENT_ID` (public) and projected metadata from `list_external_connections()`; tokens, client secret and encryption key never cross IPC or logs.
- **Post-ride prompt:** after `activities:record` succeeds for a saved ride (natural workout finish, Free Ride natural finish, or End & Save for unfinished rides), the renderer checks the projected Strava state; only a signed-in rider with `configured && connected && connection.status === "active"` sees the Upload/Skip dialog. Skipped/uploaded activity UUIDs are never prompted again in the session (including Loop forever extending the same ride); discard/exit-without-saving never triggers a prompt. The prompt lives at `z-index: 120` above ride completion overlays, consumes Escape cleanly, and shows queued/failed/uploaded outcomes without faking a connection or upload.
- **Saved-ride prompt behaviour (local-only device preference):** Bike Locker → Account → **Strava upload** includes a labelled segmented control **After each saved ride** with **Ask after each ride** (default), **Always upload saved rides**, and **Always skip**, persisted as `stravaPromptMode` in `caferide.preferences.v1` on this computer only. It is deliberately not synced to the CafeRide account/profile, and adds no cloud schema, protocol or main-process IPC changes; the preference is account/connection-gated and only takes effect while signed in with an active Strava connection. `ask` keeps the existing Upload/Skip modal exactly as before. `auto` uploads each saved ride silently with no dialog (success/pending are reflected in History/Account status; failures open the honest failure dialog with **Try again** only when retryable; already-uploaded/pending UUIDs are skipped and re-save/Loop forever never duplicates the upload; discarded, signed-out, unconfigured or disconnected rides never upload). `skip` suppresses both the prompt and automatic uploads while leaving manual **Upload to Strava**/**Retry upload** from History/Account available when connected. Changes apply to subsequent saved rides: switching an open ask dialog to `skip` closes it without uploading, switching it to `auto` starts the silent upload, and queued saved rides follow the new mode; an upload already in progress or showing a result finishes honestly. Signed-out, unconfigured/unavailable and no-bridge Account states keep honest local-only copy (controls disabled with clear hints where Strava upload is unavailable) and never promise or simulate uploads.
- **Upload path:** main validates the activity UUID, confirms the ride belongs to the signed-in account, records a pending local `external_uploads` intent (SQLite migration v6, account-scoped, idempotent by provider + activity UUID), runs/awaits a cloud ride sync pass so the activity exists in `public.activities`, then invokes `strava-upload` with the user JWT. The Edge Function verifies ownership, reuses/creates one `external_sync_jobs` row and one `external_activity_links` row per activity UUID, refreshes/decrypts tokens server-side, maps effective ride visibility (`private` → `only_me`, `friends`/default → `followers_only`, `public` → Strava default) and calls Strava's summary `POST /activities` with title, `VirtualRide` sport type, start time, elapsed time, distance, trainer flag and a CafeRide metadata description (elevation included in the description because manual activity creation has no elevation field). Already-uploaded UUIDs return the existing link without a second Strava call.
- **Failure handling:** 401 triggers a single server-side token refresh and retry; exhausted refresh/token errors mark the connection revoked, clear encrypted tokens and surface `reconnect_required`; 429/5xx/network errors schedule exponential backoff (15 s → 30 min cap, respecting `Retry-After` on the server, max 5 attempts) and can be resumed by `strava-worker` or the desktop retry timer while the app is open; 4xx rejections fail with a short tag and surface in Account/History with manual **Retry uploads**/**Retry upload**. Disconnect calls `strava-disconnect`, deletes the token row, cancels queued/running jobs and marks local pending uploads failed (`disconnected`).
- **Cloud schema:** reuses existing `external_connections`, `external_activity_links`, `external_sync_jobs` and `list_external_connections()` — no cloud migration was needed. Server functions are a scaffold (`supabase/functions/`); local `[edge_runtime]` and the production compose stack do not provision them yet, so live Edge Function/real Strava network calls were not verified (unit/fake tests + local Electron E2E against a fake functions proxy only).
- **Deferred:** Strava deauthorization webhook, account-synced prompt/auto-upload preference (currently a local-only device preference), Strava visibility preference UI, GPX/TCX/stream uploads, import/backfill, TrainingPeaks, and production Edge Function deployment/monitoring.

---

## 10. Future: Raw Ride Streams

Deferred, but schema/architecture ready:
- On finish (if enabled later): main process builds compact stream (timestamp offsets + power/HR/cadence/speed/grade at 1 Hz), gzips, uploads via signed URL (direct to R2 or self-hosted Storage), inserts one `activity_streams` row with checksum/size.
- Keep summaries in Postgres always; streams never stored in Postgres rows.
- Retention configurability; raw streams remain optional per user (default off until storage/feature needs justify it).
- Fit/TCX export/import later can be generated from summaries/streams.

---

## 11. Future: Friends & Live Co-op / Ghost Riding

Phase 1:
- Friend graph + requests + privacy + **friends leaderboards** (weekly/monthly/all-time). Async only.

Phase 2+ (reserved design space, not built now):
- Live synchronized riding would use an ephemeral realtime layer (WebSocket relay / Durable Objects / WebRTC) separate from Postgres; send compact position/progress snapshots (~1–2 Hz), not raw BLE streams.
- Stable identifiers already in place: `activity_id`, `user_id`, `route_id`; add `session_id` concept later.
- Leaderboards/snapshots precomputed so social read load does not grow with live traffic.

---

## 12. Migration: Self-Hosted → Managed Supabase

Feasible with limited effort (roughly hours to a day for a small instance), because the API surface is the same.

Steps:
1. Create managed Supabase project; replay migrations (schema, RLS, RPCs, triggers).
2. Dump self-hosted Postgres (`auth`, `public`, `storage` schemas as appropriate) and restore into managed; verify row counts and auth users.
3. Sync Storage bucket objects (rclone/Supabase CLI) and verify checksums/metadata.
4. Deploy Edge Functions/worker; update secrets.
5. Small write freeze/maintenance window → final dump/restore → switch app config to managed URL/keys (or DNS if custom domain) → smoke test login, history, leaderboard, Strava upload.
6. Keep self-hosted backup for rollback for 2–4 weeks.

Watch-outs:
- Update OAuth redirect URLs (Google/Apple/Strava).
- JWT keys change → sessions may require one re-login (acceptable).
- Postgres extension compatibility; dump/restore with matching major version where possible.
- Storage rows stored as object keys, not absolute URLs.

---

## 13. Security, Privacy & Operations Checklist

- [ ] RLS on every table; default deny; test with two accounts + anon key in CI/local scripts.
- [ ] Service-role key only in server/Edge Functions; never bundled in Electron.
- [ ] Tokens in OS keychain (`safeStorage`), refresh tokens never exposed to renderer; HTTPS only.
- [ ] Rate limiting at reverse proxy/PostgREST for auth endpoints; strong password policy via GoTrue config.
- [ ] Backup job nightly + restore drill before launch; encrypted offsite copies.
- [ ] Uptime/health check and log rotation on VPS; alert on disk/DB down.
- [ ] Privacy defaults friends-only; leaderboard opt-out enforced server-side; block works both ways.
- [ ] Data deletion/export path documented; no analytics/trackers by default.
- [ ] Pin Docker image versions; plan monthly maintenance window for security updates.
- [ ] Strava tokens encrypted at rest with app-level key by the server-side Edge Function scaffold (`connect`/`refresh`), cleared on `disconnect`/revoked refresh; live deployment and real Strava verification still pending (TrainingPeaks not implemented).
- [ ] Validate all client inputs (activities, gear mileage, appearance hex values).

---

## 14. Phased Delivery Plan

**Phase 0 — Foundations (infra)**
- Provision NA VPS, domain, TLS, self-hosted Supabase Compose, SMTP (Resend), backups, monitoring.
- Write schema migrations, RLS policies, baseline RPCs, local SQLite schema and IPC boundaries.
- Acceptance: fresh deploy, backup/restore succeeds, test account signs in on desktop with magic link + Google + password.

**Phase 1 — Accounts + History + Progress**
- Auth UI + secure token storage; profile creation/onboarding; privacy defaults.
- Ride summary persistence locally + upload queue + cloud sync; History screen with old rides; progress stats (weekly/monthly/lifetime distance/time/rides/TSS/elevation).
- Acceptance: finish a ride → appears immediately local, syncs, visible after reinstall/sign-in; old rides remain queryable; offline finish queues and retries.

**Phase 2 — Bike Locker**
- Rider details sync (FTP/weight/units/name), gear CRUD/default, gear linkage to rides/mileage, rider/bike colour customization synced and applied in-game.
- Acceptance: change colour on device A, appears on device B; gear default updates next ride; mileage increments correctly.

**Phase 3 — Friends + Leaderboards**
- Friend requests/accept/remove/block; friend activity visibility; leaderboard RPC + opt-out toggle; friends UI.
- Acceptance: two accounts see each other only when friends and not private; leaderboard excludes opted-out users; RLS tests cover third-party access attempts.

**Phase 4 — Strava upload**
- OAuth connect, encrypted token storage, auto/manual upload queue, status UI, disconnect.
- Acceptance: completed ride uploads once (idempotent), retry/error handling works, disconnect stops uploads.

**Phase 5 — Later**
- Raw streams optional upload; Apple Sign In; guest-to-account claim; TrainingPeaks; GPX import; global/public leaderboards (opt-in); live co-op research.

---

## 15. Open Questions (later)

1. ~~Where should Friends/Leaderboards live in navigation: a Bike Locker tab or its own main section?~~ **Resolved in Step 8:** Friends/Leaderboards/Privacy live in their own top-level **Friends** screen opened from the fifth Home card (row 2 column 2, as reserved in Step 3's 3-column grid), split into Friends / Leaderboards / Privacy tabs; Bike Locker stays the personal hub for History/Rider/Gear/Appearance/Account.
2. Strava upload payload: summary-only vs include structured workout/file (TCX/GPX) — start summary + basic stream export later.
3. Should activity deletion be hard delete or soft delete? (Soft delete locally; cloud delete with confirmation.)
4. Leaderboard metrics and period cadence (weekly resets Monday? timezone handling: store UTC, display local).
5. How much of existing workout history/rides does the app currently keep? (No ride-history store exists yet — this plan introduces it; no legacy ride data migration needed.)
6. Exact VPS provider and backup bucket choice (Hetzner vs DigitalOcean vs other; R2 vs B2).
7. Should the History **ride list** also narrow with the 7-day / 30-day period filter (it currently stays a complete log while the filter scopes Progress tiles + chart), or gain a separate search/filter row once accounts and older rides arrive?
8. Should the All-time progress chart stay a fixed **last 12 weeks**, or gain a week-count / date-range control once longer local histories exist?
9. How should edit / delete / visibility controls on a ride card work with the local-only store first and the sync outbox later (soft delete vs hard delete, re-queue on edit)?

---

## 16. Decision Log

| Date | Decision | Notes |
|---|---|---|
| 2026-12-26 | Self-hosted Supabase on NA VPS chosen over managed Supabase for v1 | Preserve managed migration path via plain SQL, standard APIs, object keys; backups off-box |
| 2026-12-26 | Online required for cloud account/sync; no full offline mode | Local ride recording/history still works; small upload retry queue retained |
| 2026-12-26 | Auth: email/password + magic link + Google at launch; Apple Sign In later | Apple requires paid developer program; add later |
| 2026-12-26 | Privacy default friends-only; leaderboards opt-out | Per-activity override; RLS enforced server-side |
| 2026-12-26 | Summaries only at launch; raw streams deferred | `activity_streams` schema reserved; probably R2/Storage objects later |
| 2026-12-26 | Strava upload-only for own rides; import/GPX/TrainingPeaks deferred | OAuth tokens encrypted server-side; idempotent upload queue |
| 2026-12-26 | Bike Locker: rider profile, gear, appearance (colour codes) synced across devices | Appearance JSON versioned; gear linked to activities; entitlements later |
| 2026-12-26 | 1,000-user NA target on a single 4 GB VPS | VPS + backups ≈ $12–24/month; vertical/scaling path defined |
| 2026-12-26 | **Step 1 local SQLite uses built-in `node:sqlite`, not a native module** | Electron 45 bundles Node 24.23 / SQLite 3.54.1; system Node 22.23 (SQLite 3.53.4) runs the same store in unit tests. No `better-sqlite3` rebuild/packaging. Main-process only, opened lazily; DB at `~/.caferide/caferide.db`, override `CAFERIDE_DB_FILE`; WAL + foreign keys + 5 s busy timeout |
| 2026-12-26 | **Step 1 `recordActivity` is an idempotent upsert by client UUID; default `upload_state = 'pending'`** | First write inserts (`created: true`); same id updates the row in place, preserves `id`/`created_at`/`user_id`, resets `upload_state` and keeps one `sync_queue` row per `(entity_type, entity_id, operation)`. Pending rides enqueue an activity upsert atomically; `local` is reserved for deliberately unqueued rows |
| 2026-12-26 | **Step 1 capture policy: natural completions auto-save once; unfinished rides need End & Save** | Workout FINISHED → saved once automatically; active workout End & Save → `completed: false`; Exit without saving / Stop / idle → no write. Free Ride natural finish → saved once; Home mid-ride → Cancel / Exit without saving / End & Save; Loop forever resumes the same activity id so the row is extended, not duplicated; choosing Trails mid-ride still discards (existing picker behavior) |
| 2026-12-26 | **Step 3 Bike Locker shell ships only History (default) + Rider; sections are registry-driven** | `LOCKER_SECTIONS` feeds the tablist/panels so Gear, Appearance and Account slot in later without dead tabs; selection is kept in memory across leaving/returning (default History on first open); tabs support click + Arrow/Home/End and follow the Settings sidebar pattern (horizontal at ≤820px). No cloud client or auth UI added |
| 2026-12-26 | **Step 3 Home grid is a 3-column menu ready for five cards** | Row 1: Free Ride, Workouts, Bike Locker; row 2 starts with Settings in column 1 at the same card size (blue tint), leaving column 2 for a future Friends card; no spanning/stretching and no placeholder card. At ≤760px all cards stack as single-column rows. Bike Locker card tint is rose (`--danger`); card copy: "Rider, gear & ride history" |
| 2026-12-26 | **Step 3 periods are calendar-day-anchored windows (not rolling 24-hour windows)** | 7 days = today + previous 6 local calendar days; 30 days = today + previous 29 local calendar days; All time = every ride on this device (default period). Windows are `[local midnight of first day, next local midnight)`; future-dated rides stay out of 7/30-day views. Summary tiles and chart buckets share the same window so their totals agree. The ride list is not filtered by period and stays a complete newest-first log. All time prefers the DB-wide `activities.stats()` aggregate; short periods compute duration-weighted average power/HR from loaded rides, and `—` appears only when no ride in the period recorded that metric |
| 2026-12-26 | **Step 3 progress chart is dependency-free SVG sized to its slot** | 7 days = 7 daily bars, 30 days = 30 daily bars, All time = 12 seven-day bars ending today (newest bar = today + previous 6 days; a 7-day bar always equals the 7-day window). Distance is unit-aware; zero buckets draw a 2px stub; positive values have a 4px minimum bar; axis tops use 1/1.5/2/2.5/3/4/5/6/8/10×10ⁿ and compact tick labels; the most recent tied peak is highlighted amber; the viewBox width tracks the measured slot width with a synchronous ResizeObserver re-render (no rAF dependency). Empty periods show a labelled empty chart; every chart carries `role="img"`, `aria-label` totals/peak and per-bar `<title>` tooltips; reduced motion disables bar/transition animation |
| 2026-12-26 | **Step 3 History data path: paginate `activities.list` (200/page) up to 1,000 rides; `stats()` is optional** | Newest-first pages fill Progress/All-time and the list renders 50 rides at a time with "Show N more rides". `stats()` is fetched alongside the list; a stats-only failure falls back to list-computed totals. List failure → full error state with Try again; failed refresh with loaded rides → keep rides and show a banner; no bridge (plain browser dev) → "Local ride history is available in the desktop app" state. Refresh runs on screen entry, on manual Refresh, and on window focus (throttled to 3 s); in-flight/stale responses are ignored. Ride names are written with `textContent` only; expanded details have a marked home for future edit/delete/visibility actions |
| 2026-12-26 | **Step 3 Rider edits are a validated draft saved through the existing preferences store** | `bike-locker/rider-model.ts` buffers rider name (32 chars, newlines → spaces), units, weight and FTP; Save calls `updatePreferences(patch)` once (firing `onPreferencesChange` for Settings, Home, HUD and History), Discard restores the saved baseline, and external changes sync in when no draft edits are pending. Validation bounds match the Settings clamps: FTP 50–600 W (rounded integer); weight 30–250 kg or its exact one-decimal display equivalent 66.1–551.2 lb; inline `role="alert"` errors + `aria-invalid`, first invalid field focused on Save, `aria-live` "Unsaved changes" / "Saved to this device" status. Switching units converts only the draft weight (same as Settings) and History re-renders live on unit change without refetching |
| 2026-12-26 | **Step 4 auth lives in Electron main only; the renderer gets a projected state via typed IPC** | `auth-service.ts` (Electron-free, unit-testable) owns the Supabase client (`@supabase/supabase-js` in `caferide-desktop`, `flowType: "pkce"`, `autoRefreshToken`, `persistSession`, `detectSessionInUrl: false`), session restore/validation and all flows; `auth-runtime.ts` injects `safeStorage`, `shell.openExternal` and IPC handlers. Preload exposes `window.caferide.auth.{getState,onChange,signUp,signInWithPassword,signInWithMagicLink,signInWithGoogle,signOut,cancelPending}` (literal channels `auth:get-state`, `auth:sign-up`, `auth:sign-in-password`, `auth:sign-in-magic-link`, `auth:sign-in-google`, `auth:sign-out`, `auth:cancel-pending`; main→renderer `auth:state-changed`). `AuthState = { status: unavailable\|signed_out\|signed_in, configured, providers {password, magicLink, google}, user {id,email,displayName,handle,avatarKey}, profile {id,handle,displayName,avatarKey,units,visibility}, profileError, pending, flowError }`; actions return `{ ok: true, state, message?, pendingConfirmation? }` or `{ ok: false, error: { code, message } }`. Tokens, keys, raw Supabase errors and PII logs never cross IPC; `caferide-renderer` does not depend on `@supabase/supabase-js`. |
| 2026-12-26 | **Step 4 config is env-driven; missing or invalid config degrades to local-only `unavailable`** | `CAFERIDE_SUPABASE_URL` (https origin or loopback http only), `CAFERIDE_SUPABASE_ANON_KEY` (only `sb_publishable_…` or an anon-role JWT; `service_role` JWTs and `sb_secret_…` are rejected so a service key cannot ship), optional `CAFERIDE_SUPABASE_GOOGLE_ENABLED=1` and loopback-only `CAFERIDE_SUPABASE_REDIRECT_URL`. `WITH_SUPABASE=1 ./scripts/dev.sh` runs `scripts/supabase-local-env.mjs`, which reads `API_URL` + `ANON_KEY` (or `PUBLISHABLE_KEY`) from `npx supabase@latest status -o json` with a Docker Desktop PATH fallback, evaluates exports without echoing the key, and exits with instructions if the stack is down or `WITH_SUPABASE` isn't `1`; it never starts or changes Supabase. Startup logs a generic reason only. Without config the app stays local-only (Account tab shows "Cloud accounts aren't configured in this build"). Manual env export is documented in `docs/SUPABASE_SELF_HOSTING.md` §4.1. |
| 2026-12-26 | **Step 4 sessions use `safeStorage`-encrypted app storage with 0600 permissions; never plaintext** | Default `~/.caferide/auth-session.enc` (override `CAFERIDE_AUTH_SESSION_FILE`), 0700 directory, atomic rename, file deleted on sign-out/empty storage. The whole Supabase storage map (session JSON incl. refresh token, PKCE verifier, flow slots) is encrypted; if OS encryption is unavailable the session is memory-only for that run (no disk fallback). Corrupt/foreign ciphertext is discarded → signed out. Startup validates via `getSession()` + `getUser()`: revoked/expired → cleared; transient network failure → cached rider stays signed in with a non-fatal note. Sign-out revokes the server session best-effort (6 s cap), then clears local storage and returns to signed-out even offline. |
| 2026-12-26 | **Step 4 auth methods all return through one loopback PKCE callback** | Main binds `http://127.0.0.1:<ephemeral>/callback` (or the pinned override) before sending anything. Magic link → `signInWithOtp({ email, options: { emailRedirectTo, shouldCreateUser: true } })` with a 15-minute listener timeout; Google → `signInWithOAuth({ provider: "google", options: { redirectTo, skipBrowserRedirect: true } })` → same-origin URL check → `shell.openExternal` with a 5-minute timeout, gated by `CAFERIDE_SUPABASE_GOOGLE_ENABLED` (disabled button + visible hint otherwise). Callback `code` → `exchangeCodeForSession` → own `profiles` row via RLS select-own (`maybeSingle`) merged with auth metadata/email fallbacks; missing/unavailable profile is a non-fatal note. Callback responses are static escaped HTML with CSP/Referrer-Policy headers and never echo query params. Cancel/timeout close the listener; a second flow replaces the first. Local stack auto-confirms password sign-ups (`enable_confirmations = false`) and returns a session; confirmations-enabled servers return "Check your email to confirm your account, then sign in." without a pending listener. |
| 2026-12-26 | **Step 4 Bike Locker adds a registry-driven Account tab and auth-aware header/Rider copy** | `LOCKER_SECTIONS` = History / Rider / Account. `AccountView` renders loading, unavailable (no preload bridge or `status: unavailable`), signed-out (Sign in / Create account modes, email+password with inline validation mirroring the server policy, optional display name on create, "Email me a magic link", "Continue with Google" enabled only when flagged, waiting panel with Cancel) and signed-in (initials avatar, display name, `@handle`, email, "Signed in" chip, cloud profile status/non-fatal note, Sign out with feedback). Busy/pending disables all controls; typed passwords are cleared after success; errors are `role="alert"` and statuses `role="status" aria-live="polite"`. Header pill switches `Local · signed out` ↔ `Signed in · <name>` (teal accent); the Rider footer notes cloud profile sync comes in a later step. Local rides and rider details stay on this device; no upload/sync, gear, appearance, friends or Strava work was added. |
| 2026-12-26 | **Step 5 sync lives in Electron main as an Electron-free service borrowing the auth client; renderer sees only projected status** | `sync-service.ts` (`SyncService`) takes injectable `LocalActivityStore`, `getClient`, clock, timers and tuning; `sync-client.ts` adapts the authenticated `@supabase/supabase-js` client from `AuthService.getCloudClient()` (main-only; null when signed out/unavailable; renderer never sees tokens). `sync-runtime.ts` wires `sync:get-status`, `sync:sync-now`, `sync:status-changed` + viewer scope into `main.ts`. `SyncStatus = { configured, signedIn, state: idle\|syncing\|synced\|offline\|error, pendingCount, failedCount, lastSyncedAt, lastRunAt, lastError }`; `lastError` is a fixed generic sentence. Triggers: auth restore/sign-in, after `activities:record` succeeds while signed in, manual Sync now, window focus (30 s throttle), 5-min poll, and a retry timer for the earliest due queue row (min 2 s delay; no busy polling). One pass at a time per session; a session generation guard stops stale in-flight work after sign-out/switch from writing local state. |
| 2026-12-26 | **Step 5 owner/claim policy: unclaimed guest rides belong to the next account that signs in; accounts never claim or upload each other's rides** | Rides recorded while signed in get `user_id` immediately (main injects the owner; renderer payloads cannot set it). Guest rides (`user_id NULL`) stay visible while signed out and are claimed on the next `signed_in` (`user_id`, `claimed_at`, pending rows get one queue row; `local` rows are claimed but never queued or uploaded). Already-owned rows, cloud cache copies and another account's rides are never touched. Signed-in History/stats/get are scoped to `user_id = me`; signed-out reads show only `origin = 'local'` rows recorded on this device and hide `origin = 'cloud'` cache copies. On sign-out sync timers stop, local recordings stay visible, and cloud cache stays hidden; a later different account gets its own scope and cloud history. |
| 2026-12-26 | **Step 5 upload mapping uses snake_case cloud columns, clamps to cloud bounds, omits unsynced gear links and retries via `sync_queue`** | Cloud upsert is `activities.upsert([row], { onConflict: "id" }).select("id, updated_at")` with `user_id` = current auth user and the client UUID preserved; metric nulls stay null. Values tighter in Postgres are rounded/clamped/truncated (power 5000 W, HR 300, cadence 300, calories 50 000, TSS 5000, names 160/ids 128). `gear_id` and `visibility` are omitted (cloud gear is a later step and its trigger rejects unknown gear ids); `avg_speed_mps`/`max_speed_mps` have no cloud columns and travel in `summary_json` as `avgSpeedMps`/`maxSpeedMps`, lifted back on download. Transient failures (network/timeout/429/5xx/401/PG transient codes) back off 15 s → 30 s → 1 m → 2 m (5 attempts max) then `failed`; permanent rejections fail immediately. Queue stores only a short tag (`network`, `forbidden`, `rejected`, …) in `last_error`. Manual Sync now revives `failed` rides and clears backoff. Completion is guarded by the expected local `updated_at` so a ride re-recorded mid-upload stays pending and re-uploads; stale results from a previous account generation are discarded. |
| 2026-12-26 | **Step 5 download/merge is paginated by `started_at`/`id` and never clobbers dirty local rides** | Own rows are fetched with `.eq("user_id", me).order("started_at", desc).order("id", desc).range(...)`, 200 per page up to 5 000 rows per pass. Cloud-only rides insert with `origin='cloud'`, `upload_state='synced'`, `synced_at`, `cloud_updated_at` and a UUID PK and never create queue rows. Existing rows: local soft-deleted tombstone wins (skip), other owner/unowned skip, `upload_state='local'` skip, `pending`/`failed` skip (local work wins), `synced` updates only when the cloud `updated_at` is newer or the local cloud revision is unknown/equal-unknown; same/older is a no-op. Cloud rows are summaries only; there are no cloud tombstones yet, so local soft-deletes are not propagated and cloud deletes are not observed. Gear links are kept only if the cloud gear id exists locally. |
| 2026-12-26 | **Step 5 local SQLite migration v2 is additive: `origin`, `cloud_updated_at`, `synced_at`, `claimed_at`** | New columns default `origin='local'` and NULL timestamps plus two partial/simple indexes; v1 databases upgrade in place without losing rides or queue rows (fixture-tested). `ActivityService.setViewer` scopes `list/get/count/stats`; `LocalActivity` gains the four provenance fields; History provenance labels cloud copies "Synced from cloud" and synced local rides "On this device · synced to cloud". |
| 2026-12-26 | **Step 5 UI adds a subtle History sync strip + Sync now and an Account Ride sync row without fake states** | Signed out / no bridge: History strip reads "Saved on this device" with no action; signed in shows "Synced · just now", "Syncing…", "N rides waiting to upload", "Offline · N rides waiting to upload" or "N rides couldn't upload" with Sync now / Retry sync disabled while syncing. A sync that goes syncing → non-syncing, or an account change, reloads History without restart; empty state clears stale ride DOM. Account shows a "Ride sync" detail row, last-synced/pending detail, Sync now/Retry sync and a manual-failure alert; without a sync bridge it says "Unavailable in this build" and hides the action. Copy updated to reflect ride sync (rider details/gear still local). |
| 2026-12-26 | **Emergency checkpoint: Step 6 gear WIP parked, green build restored on `home+user`** | The interrupted Step 6 gear/cloud-sync WIP was committed as-is (`4288e43`) and then reverted in a new commit (`33dfca3`, `Revert "Start Bike Locker gear management and cloud sync (WIP)"`) because the checkpoint failed typecheck (`tests/app/gear-view.test.ts` errors) and 10 tests; the original work is preserved on branch `wip/step6-gear` at `4288e43` for continuation. Current `home+user` HEAD builds cleanly: renderer `tsc --noEmit`, 66 test files / 847 tests, renderer build, desktop build, `npm run protocol:check`. Gear remains unimplemented on the working branch; resume Step 6 from `wip/step6-gear` or redo with tests/E2E/docs. |
| 2026-12-26 | **Local build environment note: stale `build/CMakeCache.txt` after repo relocation** | The repository folder was moved (iCloud Documents sync) to a path containing spaces and a typographic apostrophe, so the existing `build/CMakeCache.txt` pointed at the old source directory and `./scripts/dev.sh` aborted during CMake configure before npm/Electron steps. Deleting `build/` fixed it; `BACKEND_ARGS="--mock" ./scripts/dev.sh` then built backend/renderer/desktop and launched the app successfully; renderer/decktop npm tests/builds also run cleanly from the new path. If moving the repo again, remove `build/` once (or keep the repo in a simple path without spaces). No source/config changes were needed. |
| 2026-12-27 | **Step 6 local gear storage is SQLite migration v3: owner-scoped rows, single default per scope, queued upserts/deletes, derived mileage** | Additive v3 migration (`gear` gains `brand`/`model`/`color`/`user_id`/`origin`/`upload_state`/`cloud_updated_at`/`synced_at`/`claimed_at`/`deleted_at`, replaces the global default index with one partial unique default per `COALESCE(user_id,'')`, adds gear/activity indexes); v1/v2 fixtures upgrade in place. `GearService` (main, Electron-free) lazily opens the store, validates/normalizes every payload, scopes reads/writes to the signed-in account or guest scope, and returns typed `{ ok, error }` results via `window.caferide.gear` (`gear:list|save|remove|set-default`). `saveGear`/`setDefaultGear` queue upserts, `removeGear` hard-deletes guest gear and tombstones account gear with a queued delete (unlinking rides); retiring/deleting the default promotes the oldest active same-owner gear. Total mileage and ride count are derived on read from linked non-deleted same-owner rides (stored `mileage_m` remains a cloud snapshot). Limits mirror cloud: name ≤80, brand/model ≤60, color `#rrggbb`, kind allowlist, one default, retired-not-default. |
| 2026-12-27 | **Step 6 cloud gear sync runs gear before rides and uses the `set_default_gear` RPC for defaults** | One main-process pass order: due gear deletes/upserts (upsert always `is_default:false`, then `set_default_gear` RPC when local default; RPC failure keeps the item pending/failed) → paginated own-gear download/merge (200/page, up to 500 gear rows/pass, anti-clockwise `created_at,id` order) and cloud-delete reconciliation only after a complete error-free listing → due ride uploads (their `gear_id` is sent only for non-deleted gear that already exists in cloud, including pending edits with a known cloud revision) → best-effort `mileage_m` PATCH for affected synced gear → ride download/merge. First successful gear upload re-queues already-synced rides linked to it so cloud gear links backfill idempotently. Gear merges mirror Step 5 rules (cloud-only inserts as `origin='cloud'`, dirty/pending/failed/local-only/tombstoned/other-owner rows win/skip, synced rows update only on newer cloud `updated_at`, cloud default clears stale local defaults while a dirty local default wins). Gear failures retry through `sync_queue` with the same 5-attempt/15 s exponential backoff, short error tags and manual Sync now revive; status adds `pendingGearCount`/`failedGearCount` and generic gear error copy. |
| 2026-12-27 | **Step 6 guest gear claims with guest rides; ownership checks protect activity gear links** | On sign-in `claimGuestGearForUser` claims `user_id NULL` local-origin guest gear (`user_id`, `claimed_at`, queue pending upserts) and demotes claimed guest defaults if the account already has a default; cloud cache and other accounts' gear are never touched. `ActivityService.record` fills the rider-scope default gear only when the summary has no `gearId`, and drops explicit foreign/unknown/deleted gear ids; local SQLite enforces FK integrity and `mergeCloudActivities`/mileage queries only link/count gear owned by the same account. Cloud `activities_guard_gear_owner` + RLS reject cross-owner references (verified E2E with a second account JWT). |
| 2026-12-27 | **Step 6 Bike Locker Gear tab + sync strip** | `LOCKER_SECTIONS` adds Gear (`Bikes, mileage & defaults`) as a fourth registry entry (History/Rider/Gear/Account; Appearance still unrendered). Pure `gear-model.ts` owns labels, palette/hex validation, draft <-> form conversion, validation mirroring main, unit-aware mileage, and sync-strip copy; `gear-view.ts` renders loading/unavailable/error/empty/list states, add/edit form (name/kind/brand/model/color swatches + hex, Default/Retired toggles coupled), quick Set default, Retire/Reactivate, inline-confirm Delete with retry-preserved confirmation, mileage/ride-count cards, text-only user content, live unit updates, account-scope reload, and a signed-in sync strip with Sync now (signed out: "Saved on this device · cloud sync when signed in"). CSS is isolated to `.gear*` in `styles/bike-locker.css` with responsive 1-column form/toggles at ≤680px and reduced-motion rules; History ride details resolve linked gear names via the gear bridge. |
| 2026-12-27 | **Step 6 WIP checkpoint resolved; `wip/step6-gear` remains reference-only** | Step 6 was reimplemented/finished cleanly on `main` from the current source (preserving the Linux/Windows titlebar work) using the parked `wip/step6-gear` branch only as reference; the stale `gear-view.test.ts` expectations and missing/mismatched controls were fixed, ownership/backfill gaps found during review were closed, and the full Step 6 scope was verified with unit, build and local-Supabase Electron E2E checks. |

| 2026-12-27 | **Step 7 local profile storage is SQLite migration v4: owner-scoped `rider_profiles` rows, guest-edit claim and profile queue** | Additive v4 table `rider_profiles(scope, user_id, handle, display_name, avatar_key, weight_kg, ftp_w, units, visibility, leaderboard_opt_out, appearance_json, origin, upload_state, cloud_updated_at, synced_at, claimed_at, created_at, updated_at)` keyed by `guest` or account UUID (check scope/user match); `ProfileService`/`window.caferide.profile` (`profile:get-state|save|changed`) validates via `normalizeProfilePatch` (display name ≤60, handle `^[a-z0-9_]{3,24}$`, weight 30–250 kg, FTP 50–600 W, metric/imperial, visibility allowlist, boolean opt-out, strict appearance validation); guest saves stay local (`upload_state='local'`, no queue), account saves dedupe identical fields and queue one `sync_queue` profile upsert; v3 databases upgrade in place. |
| 2026-12-27 | **Step 7 profile sync runs first in the main pass with LWW, guest claim and retry/backoff** | `SyncService` profile phase runs before gear/rides: due profile UPDATE patch (`display_name, handle? , weight_kg, ftp_w, units, visibility, leaderboard_opt_out, appearance`) through owner RLS, then own-row `select("*").eq("id", me).maybeSingle()`; valid local handle is sent only when known so the generated cloud handle is never nulled. `decideProfileMerge` inserts cloud-only rows (`origin='cloud'`, synced), updates synced rows only on newer server `updated_at`, and skips pending/failed/local/other-owner rows so dirty edits win until uploaded; guest profiles differing from defaults are claimed once on sign-in (new guest edits reset claim eligibility), existing account rows/cloud cache are never overwritten. Failures use the shared 5-attempt/15 s exponential backoff with short tags; manual Sync now revives failed profiles; `SyncStatus` adds `pendingProfileCount`/`failedProfileCount` and profile error copy/status counts. |
| 2026-12-27 | **Step 8 Friends is its own top-level screen (Home fifth card) with Friends / Leaderboards / Privacy tabs; main-process social service + account-scoped SQLite cache (migration v5)** | Chose own nav over a Bike Locker sub-tab per §15 and Step 3's reserved card; `social-contract.ts`/`social-service.ts`/`social-client.ts`/`social-runtime.ts` use the authenticated Supabase client in main only for `list_friends`, `list_friend_requests`, `list_blocked_users`, `send_friend_request`, `respond_friend_request`, `remove_friend`, `block_user`, `unblock_user`, `friend_leaderboard`; `window.caferide.social` exposes narrow typed IPC (`social:get-state|refresh|get-leaderboard|refresh-leaderboard|send-request|respond-request|remove-friend|block-user|unblock-user|changed`) with fixed error messages, no tokens/raw errors/PII. SQLite v5 adds `friends_cache`, `friend_requests_cache`, `blocked_users_cache`, `leaderboard_cache` and `social_cache_meta` keyed by account UUID; reads are stale-while-revalidate, secrets hide on sign-out and DOM lists are cleared; handle input is trimmed/@-stripped/lowercased and validated; block uses two-step confirm, remove/cancel friend use `friendship_id`; signed-out/unavailable states never fake actions. |
| 2026-12-27 | **Step 8 privacy + leaderboards stay server-enforced and refresh immediately after privacy/friend changes** | Friends leaderboard UI supports all 5 metrics × 3 periods with unit-aware formatting (km/mi, m/ft, TSS, rides, compact durations), explicit "Friends only" copy, privacy/opt-out notice and empty states; `leaderboard_opt_out`, profile visibility and per-activity visibility are enforced by `friend_leaderboard`/RLS server-side. `friend_leaderboard` cache/timestamps are account-scoped; social mutations and profile local saves/cloud uploads/merges invalidate cached leaderboards (`notifyProfileChanged`/`onProfileUploaded`) and broadcast a change event so the leaderboard refreshes immediately. Privacy panel edits `visibility`/`leaderboard_opt_out` via `updatePreferences` + `profile.save` + `syncNow` so Settings/Rider/Account/header stay live; Account shows the synced profile visibility row. Additive migration `0004_social_blocks.sql` adds `list_blocked_users()` (own blocks only, safe projection) and redefines `list_friends()` with `friendship_id` (extra column, backward compatible), with REGRANT authenticated execute and 276 RLS assertions passing. |
| 2026-12-27 | **Step 7 appearance is a version-1 allowlisted-colour document rendered live in-game and in the HUD** | `appearance-contract.ts` defines `{version:1,rider:{jersey,helmet,shorts},bike:{frame,accent,wheels}}` defaults matching §8.3, palette swatches, strict `validateAppearanceInput` and forgiving `normalizeAppearance` (per-slot defaults, unknown keys/future versions ignored, lowercase `#rrggbb`); preferences store `appearance`, `visibility` and `leaderboardOptOut` with backward-compatible normalization. Bike Locker adds registry-driven **Appearance** with palette swatches + hex inputs, inline validation, live pixel preview, Reset/Discard/Save and profile sync strip; `drawCadeRider`/`drawScene`/`drawHudCadeScene` receive optional appearance (defaulting for old callers), reset leaked backdrop alpha, and colour Cade's jersey/helmet/shorts + bike frame/accent/wheels in Free Ride, game-mode workouts, pop-out HUD and trail previews; reduced motion and biome art are unchanged. Profile hydration keeps Settings/Home/HUD/History/game preferences live, and `AuthService.updateProfileProjection` keeps Account/header identity aligned with synced profiles. |
| 2026-12-27 | **Step 9 Strava upload is prompt-driven per saved ride and gated on an active Strava connection (no auto-upload toggle)** | The Ride screen calls `onRideSaved(activity)` only after `activities:record` returns `ok`, covering natural workout finish, Free Ride natural finish and End & Save (discard/exit-without-saving never call it). `StravaUploadPrompt` subscribes to projected `StravaState` and opens an app-level modal (`z-index: 120` above completion overlays) with **Skip**/**Upload to Strava** only when signed in, configured, connected and `connection.status === "active"`; file/URL-less plain browser or signed-out/unconfigured/disconnected states never prompt. A per-UUID `prompted` set avoids duplicate prompts for one saved ride (Loop forever End & Save extends the same UUID without prompting); queued second rides open after Done/Skip; disconnects close asking dialogs; uploading/uploaded/queued/failed states are honest with retry only for retryable failures. Account adds the Strava card (status/Connect/Reconnect/Disconnect/upload summary/Retry uploads) and History adds expanded per-ride Upload/Retry status rows. |
| 2026-12-27 | **Step 9 tokens stay in server-side Edge Functions; desktop uses RPC/RLS + functions.invoke and local SQLite v6 `external_uploads` for idempotent retries** | Desktop config adds only public `CAFERIDE_STRAVA_CLIENT_ID` (+ optional loopback redirect); main `StravaService` + loopback OAuth state listener + `strava-contract/runtime/client` project connection metadata via `list_external_connections()`, own links via RLS and upload states via `window.caferide.strava` (no tokens/keys/raw errors in IPC/logs). Edge Function scaffold (`strava-connect|upload|disconnect|worker` + `_shared` pure core/worker/store) verifies user JWTs, AES-256-GCM encrypts tokens with `STRAVA_TOKEN_ENCRYPTION_KEY`, refreshes them, calls summary-only Strava `POST /activities` with explicit visibility mapping and unique `(activity_id, provider)` link / `(provider, activity_id, kind)` job idempotency; `external_connections`/`external_activity_links`/`external_sync_jobs`/`list_external_connections()` are reused with no cloud migration. Local SQLite migration v6 adds account-scoped `external_uploads` with attempts/next_attempt_at/last_error, pending uploads retry with 15 s exponential backoff (5 attempts then failed, manual Retry revives), stale results after sign-out/account switch are discarded, and disconnect cancels pending local rows. A generic provider mapper/encryption vocabulary is in place; TrainingPeaks is intentionally not implemented. |
| 2026-12-28 | **Strava saved-ride prompt behaviour preference (Expanded Settings roadmap §5, local-only):** added persisted `stravaPromptMode: "ask" \| "auto" \| "skip"` (default `"ask"`, strict normalization, backward-compatible known-field filtering) to `caferide.preferences.v1` plus a labelled accessible segmented control in Bike Locker → Account → Strava upload (live persistence/hydration, honest mode-aware detail/help copy and disabled controls for unavailable/unconfigured states; signed-out keeps the card hidden). `StravaUploadPrompt` follows the mode live: ask keeps the Upload/Skip dialog; auto uploads saved rides silently (success/pending rely on History/Account status, failures show the honest error dialog with retry when allowed, already-uploaded/pending UUIDs skipped, re-save/Loop forever idempotent per UUID, discarded/unconnected/unconfigured/signed-out never upload); skip suppresses prompt and auto-upload while manual History/Account upload/retry remains. Mode changes apply to subsequent saved rides and sensibly resolve an open prompt (skip closes ask; auto starts silent upload; queued rides follow; in-flight/result dialogs finish honestly). Device-level/local-only: not account-synced, no cloud schema/protocol/IPC changes, tokens/connection gating unchanged. Verified with renderer `npx tsc --noEmit`, full `npm test` (127 files / 1,347 tests), `npm run build`, root `npm run protocol:check`; real Strava network/OAuth and live Edge Functions were not exercised. | Implemented (`clients/renderer/src/app/{strava-prompt-mode,preferences}.ts`, `screens/bike-locker/{strava-model,account-view}.ts`, `screens/ride/strava-upload-prompt.ts`, `styles/bike-locker.css`, `tests/app/{preferences,strava-model,strava-prompt,strava-ui,strava-wiring}.test.ts`, docs/README) |
| 2026-12-27 | **Step 9 verification/live limits: Edge Functions are scaffold-only locally and were not called against real Strava** | Renderer `tsc --noEmit` + `npm test` (95 files / 1,110 tests; 67 new Strava tests), `npm run build`, desktop build, `npm run protocol:check`, and the existing RLS suite (276 assertions) all pass. Local-Supabase Electron E2E (isolated temp HOME/DB/session/workouts/userData, Vite preview + mock backend + a fake server-side functions HTTP proxy; 39/39 checks) verified the disconnected prompt gate, natural workout finish, Free Ride End & Save/natural finish, Upload/Skip/Uploaded/History/Account/Disconnect/isolation/390px/reduced-motion/console cleanliness. Local `[edge_runtime]` remains disabled and the production compose stack omits Edge Functions; real Strava OAuth/upload credentials, live Edge runtime execution and real BLE hardware were not exercised. |

---

## 17. Implementation Progress

### Step 1 — Local data foundation + ride summary capture (implemented 2026-12-26)

Scope delivered: durable local ride summaries for finished workouts / Free Rides, a
versioned SQLite store owned by Electron main, and a typed IPC bridge ready for the
upcoming History/Progress UI and cloud sync. No cloud calls, auth, or new nav/History
screen yet.

**Storage choice.** The desktop main process uses Node's built-in `node:sqlite`
(`DatabaseSync`) loaded lazily through `process.getBuiltinModule("node:sqlite")`.
Electron 45.7 bundles Node 24.23 / SQLite 3.54.1, and the repo's test runtime (Node
22.23 / SQLite 3.53.4) exposes the same API, so there is no native addon to rebuild or
package. The DB lives at `~/.caferide/caferide.db` by default and is overridable with
`CAFERIDE_DB_FILE` (tests and smoke runs always point at a temp path; `~/.caferide` is
never touched by tests). Every open configures `journal_mode = WAL`,
`foreign_keys = ON`, `busy_timeout = 5000` and `synchronous = NORMAL`.

**Schema v1** (`schema_migrations` + `PRAGMA user_version`, applied transactionally once):

| Table | Columns / indexes |
|---|---|
| `activities` | `id` UUID PK; `user_id` nullable (guest/local until auth); `started_at`, `ended_at`; `duration_s`; `distance_m`; `elevation_gain_m`; nullable `avg_power_w`, `max_power_w`, `avg_hr_bpm`, `max_hr_bpm`, `avg_cadence_rpm`, `max_cadence_rpm`, `avg_speed_mps`, `max_speed_mps`, `calories`, `tss_load`, `workout_id`, `workout_name`, `route_id`, `route_name`, `gear_id` (FK → `gear.id` ON DELETE SET NULL); `source` (`caferide`); `is_historic`; `summary_json`; `upload_state` (`local`/`pending`/`synced`/`failed`, default `pending`); `created_at`, `updated_at`, `deleted_at`. Partial indexes on `(started_at DESC, created_at DESC, id DESC) WHERE deleted_at IS NULL`, `(user_id, started_at DESC)` and `upload_state`. |
| `gear` | `id` UUID PK; `name`; `kind` (`bike`/`shoes`/`trainer`/`other`); `is_default` (partial unique index allows at most one default); `appearance_json`; `mileage_m`; `retired_at`; `created_at`, `updated_at`. Minimal `upsertGear` / `listGear` repository only; no UI. |
| `sync_queue` | `id` autoincrement; `entity_type`; `entity_id`; `operation` (`upsert`/`delete`); `payload_json`; `attempts`; `next_attempt_at`; `last_error`; `created_at`; unique `(entity_type, entity_id, operation)`; index on `(next_attempt_at, id)`. Skeleton outbox only — no worker yet. |

**Repository behavior.**

- `recordActivity(summary)` validates/sanitizes at the boundary, then upserts by UUID.
  The first write returns `created: true`; recording the same id again updates metrics
  in place (`created: false`), preserves `id`/`created_at`/`user_id`, resets
  `upload_state` to the supplied state (main always uses `pending`) and never creates a
  duplicate row. Pending records enqueue one `('activity', id, 'upsert')` outbox row in
  the same transaction; re-recording the same id keeps the single queue row.
- `listActivities({ limit, offset })` is newest first (`started_at DESC, created_at
  DESC, id DESC`), defaults 50 / max 200, excludes soft-deleted rows; `getActivity(id)`;
  `countActivities()`; `activityStats()` returns ride count, total duration/distance/
  elevation, duration-weighted average power and HR (null when no ride has that
  metric), max power, total calories/TSS.
- Missing sensor metrics stay SQL `NULL` all the way through the renderer summary; they
  are never coerced to `0`. Distance and elevation are `NOT NULL DEFAULT 0` per §6.3,
  and `summary_json` records provenance (`distanceSource`: `route`/`samples`/`none`,
  `elevationSource`: `route`/`none`) so the UI can distinguish measured-from-route from
  unavailable later.
- Every direct repository call throws `LocalStoreValidationError` for bad input; the
  IPC-facing `ActivityService` catches everything and returns typed `{ ok: false, error:
  { code: 'invalid_input' | 'unavailable' | 'storage_error', message } }` results, so a
  missing/corrupt DB or malformed payload never throws into ride recording.

**Ride capture.**

- Pure `clients/renderer/src/app/ride-summary.ts` (`RideSummaryAccumulator`,
  `generateActivityId`, `routeElevationGainM`) creates a fresh UUID per session,
  averages/maxes valid sensor samples (ignores non-finite/negative readings, HR `0`/out
  of range, keeps true zero power/cadence/speed), integrates route elevation gain from
  the trail profile (full loops + partial lap), uses route distance/elevation when
  available, falls back to cumulative backend `METRIC_DISTANCE` deltas (reset-tolerant)
  for classic workouts, and takes duration from the runner's active elapsed time
  (pauses excluded) or the route session clock. `finish()` returns `null` if called
  again; `resume()` reopens a naturally finished session for "Loop forever";
  `discard()` drops it. Each summary's `summary_json` includes `{ kind: 'workout' |
  'free-ride', completed, distanceSource, elevationSource }`.
- Pure `clients/renderer/src/app/ride-capture.ts` (`RideCaptureController`) owns the
  lifecycle policies and is unit-tested; `RideScreen` feeds it store/sample/Free Ride
  signals:
  - **Workout natural finish** (`WORKOUT_STATUS_FINISHED`) → saved once automatically
    (`completed: true`), distance/elevation from the game-mode map when active or
    telemetry distance samples for classic workouts. Extra FINISHED frames do nothing.
  - **End & Save** in the leave modal for an active/paused workout → saved once with
    `completed: false` and the runner's current active elapsed time; late RUNNING/
    FINISHED frames for the stopping session are suppressed and can never double-save.
  - **Exit without saving / Cancel / Stop / idle** → Cancel keeps riding; Exit without
    saving and Stop discard the capture with no DB write. Completed workouts are
    already saved when they finish, so the leave modal for a finished workout only
    offers Cancel / Leave (no misleading discard/re-save option).
  - **Free Ride natural finish** → saved once automatically with trail id/name, total
    distance across loops, ride time and actual route ascent. "Ride again" starts a new
    activity id; "Loop forever" resumes the same session id so a later End & Save
    extends that row instead of duplicating it.
  - **Free Ride Home while riding** (partial or looping ride) → Cancel / Exit without
    saving / End & Save. Exit without saving discards. Choosing Trails from the
    in-game menubar mid-ride still opens the picker and discards the in-progress ride
    (existing behavior); app close mid-ride is not recoverable yet.
  - **Plain browser dev** (`window.caferide` absent) → capture runs normally but the
    save call is a silent no-op. IPC/DB failures are logged and never interrupt the
    ride UI.

**IPC bridge.**

- `window.caferide.activities`: `record(summary)`, `list(query?)`, `get(id)`,
  `stats()`; channels `activities:record`, `activities:list`, `activities:get`,
  `activities:stats` (`ipcRenderer.invoke` / `ipcMain.handle`). Preload channel names
  stay literal and the sandbox-safe preload only imports types; shared types/guards
  live in `clients/desktop/electron/activity-contract.ts` (validators enforce UUIDs,
  ISO timestamps with `endedAt >= startedAt`, non-negative metrics and generous
  plausibility bounds, trimmed names, JSON-object summaries ≤ 16 KB, allowlisted gear
  kinds and sync operations; server-managed fields from the renderer are ignored).
- `clients/desktop/electron/local-store.ts` is the driver/migrations/repository,
  `activity-service.ts` the validated lazy service, and `main.ts` registers the four
  handlers and closes the store on `before-quit`.

**Verification (2026-12-26).** Renderer `npx tsc --noEmit`, full `npm test` (50 files /
585 tests including 48 new tests: `local-store`, `activity-service` + contract
normalization, `ride-summary`, `ride-capture`) and `npm run build`; desktop
`npm run build`; root `npm run protocol:check`. Electron smoke on isolated temp
`HOME`/`CAFERIDE_WORKOUTS_FILE`/`CAFERIDE_DB_FILE` + mock backend + Vite + CDP:
recorded/updated/list/stats over IPC; started Brew Bay in the real Free Ride UI,
captured ~3 s of mock telemetry, verified Cancel kept riding, End & Save wrote one
`summary_json` provenance row, and Exit without saving added none; confirmed the DB file
was created with WAL, `user_version = 1`, one migration row, and matching outbox rows.

**Known limitations / deferred.** No History/Progress UI or cloud sync worker yet;
`gear` has repository/tests but no UI or automatic mileage increment; calories, TSS and
normalized power remain `null` (not estimated yet); app quit/crash mid-ride loses the
in-progress session (no draft/recovery row yet); the Free Ride Trails-button abandon
has no save prompt; SQLite `node:sqlite` emits an experimental warning on Node 22 tests
(Electron 45's Node 24 is quiet); real BLE hardware was not tested for this feature.

**Open product questions from Step 1.**

1. Should clicking **Trails** mid-ride also present Cancel / Exit without saving / End
   & Save (consistent with Home), or keep silently abandoning the current ride?
2. Should **Exit without saving** on an already-completed (auto-saved) ride offer a
   true delete/soft-delete, or is the current saved-on-completion behavior right?
3. Should a recovering **crash/quit mid-ride** use the `active` ride-session draft
   described in `docs/WORKOUT_EXPERIENCE.md` §3.5, and should that draft write to a
   separate draft table (not `activities`) until finalized?
4. Default **leaderboard/privacy** fields in the local schema can wait for auth; should
   `activities` gain a `visibility` column now or with the first sync/cloud migration?

### Step 3 — Bike Locker shell, History / Progress and Rider (implemented 2026-12-26)

Scope delivered: a new Home entry and top-level **Bike Locker** section (`#screen-bike-locker`)
with a local-only **History** view (default) and **Rider** view. No cloud calls,
Supabase client, auth UI, gear or appearance work was added.

**Navigation & shell.**

- Home now uses the existing 3-column card grid with four normal-sized cards: row 1 is
  **Free Ride**, **Workouts**, **Bike Locker** ("Rider, gear & ride history", rose tint);
  row 2 starts with **Settings** in column 1 (blue tint). Nothing spans or stretches, and
  no placeholder card is rendered, so the eventual fifth **Friends** card lands naturally
  in row 2 column 2. Below 760px the cards stack in the same order.
- `screens/bike-locker.ts` renders the shared top bar (`‹ Home` + "Bike Locker"), a
  header with the pixel locker icon, title, local-only subtitle and "Local · signed out"
  pill, then a Settings-style sidebar (`LOCKER_SECTIONS` in `bike-locker/sections.ts`)
  with vertical tabs → horizontal tabs at ≤820px. Tabs are clickable and support
  Arrow/Home/End roving focus; panels are `role="tabpanel"` linked by `aria-controls`.
  The active section is kept in memory across leaving/returning; first open lands on
  History. `Gear`, `Appearance` and `Account` are not rendered yet — adding them means a
  registry entry plus a view/panel. Escape keeps the existing app-wide behavior (exit
  fullscreen unless a modal consumes it); the back button returns Home like Settings.
- `router.ts` adds the `"bike-locker"` screen name and lets any `[data-screen]` control
  opt into the Free Ride flow with `data-free-ride="true"` (used by the empty-state
  **Free Ride** button so it opens the trail picker exactly like the Home card).

**History / Progress (local only).**

- Pure model in `screens/bike-locker/history-model.ts` + chart geometry in
  `history-chart.ts` + IPC loader in `history-data.ts`; DOM in `history-view.ts`.
- **Period filter** — segmented `7 days` / `30 days` / `All time`, default **All time**.
  Windows are calendar-day-anchored in local time: 7 days = today + previous 6 days,
  30 days = today + previous 29 days, All time = every ride. A ride counts when its
  `startedAt` falls in `[local midnight of first day, local midnight after today)`, so
  future-dated rows stay out of short windows. Summary tiles and chart buckets use the
  same window. The filter applies to **Progress** only; the **Ride history** list stays a
  complete newest-first log.
- **Progress summary** — five tiles: Rides, Distance, Time, Elevation, Avg power. Values
  use the existing preference conversion helpers (`displayedDistance`,
  `distanceUnitLabel`, `formatElevationValue`, `elevationUnitLabel`, `formatSpeedValue`)
  and group thousands; time uses compact `2h 05m` / `45m` / `30s`; avg power is the
  duration-weighted mean of rides that recorded power and duration > 0 (`—` when none;
  a real 0 W average is shown as `0 W`). All time reads the database-wide
  `activities.stats()` result when available (so it stays exact if the list hits its
  cap); 7/30-day tiles are computed from the loaded rides. Changing period or units
  updates tiles, caption, `aria-live` sentence (`"Last 7 days: 3 rides, 49.4 km, …"`),
  chart and the existing ride list without refetching or rebuilding the whole screen.
- **Progress chart** — dependency-free SVG bar chart. Buckets: 7 days → 7 daily bars;
  30 days → 30 daily bars; All time → 12 seven-day bars ending today (newest bar covers
  today + previous 6 days and matches the 7-day tile total; the All-time tiles still
  cover all rides). Bars are unit-aware distance bars; zero buckets draw a 2px stub,
  positive values get a ≥4px bar, axis top snaps to a nice 1/1.5/2/2.5/3/4/5/6/8/10
  step, tick labels compact (`50`, `1.2k`), ties highlight the most recent peak in
  amber. The SVG `viewBox`/attributes match the measured slot width and re-render
  synchronously from a `ResizeObserver` (plus window resize fallback), so bars and 10px
  labels stay crisp instead of scaling. Empty periods show a labelled empty chart
  ("No rides in this period yet — try All time or finish a ride." / "No rides in the
  last 12 weeks yet…"). Chart has `role="img"`, an `aria-label` with window, total,
  ride count and peak, plus `<title>` tooltips per bar; a visible "Peak · 22.4 km ·
  Today" caption sits below. Reduced motion disables bar transitions.
- **Ride history list** — newest first (`startedAt DESC, createdAt DESC, id DESC` binary
  fallback); renders 50 cards at a time and appends the next 50 via "Show N more rides".
  Each card: Workout / Free Ride / Ride badge (kind from `summary.kind`, inferred from
  preset fields if missing), title (`workoutName` → fallback "Workout"; `routeName` →
  fallback "Free Ride"), local date ("Today · 08:15", "Yesterday · 17:40", "Dec 22 ·
  06:55", older years get the year) and seven metric cells: Time, Distance, Elevation,
  Avg power, Avg HR, Avg cadence, Avg speed. Missing sensor averages show `—` in muted
  ink; `summary_json.distanceSource/elevationSource === "none"` also shows `—` rather
  than a fake `0` (rows without provenance keep their stored numeric value). Values
  respect metric/imperial.
- **Expanded detail** (click header button, click the metrics row, or Enter/Space on the
  header button; `aria-expanded` + `aria-controls`) shows complete stats (avg/max
  power, HR, cadence, speed, calories, training load — `—` when missing) and provenance
  (Started, Finished, Completion `"Completed"` / `"Ended early · saved"`, Source,
  Distance/Elevation provenance, Saved "On this device", monospace Activity ID). The
  expanded panel is the marked home for future edit/delete/visibility actions. Expanded
  ids survive period/unit changes and refreshes while the ride still exists; they are
  pruned when it disappears.
- **Loading, states, refresh** — loading card on first read; empty state "No rides yet"
  with "Finish a workout or a Free Ride and it will show up here." and actions **Start a
  workout** (`#screen-workouts`) and **Free Ride** (`data-free-ride="true"`); plain
  browser dev without `window.caferide` shows a dashed "Ride history lives in the
  desktop app" card with "Local ride history is available in the desktop app." (no
  throw) while the Rider tab keeps working; initial `{ok:false}`/thrown failures show
  "Couldn't load your ride history" + message + **Try again**. `list()` is paged 200 at
  a time (max 1,000 rides, newest first); `stats()` is requested in parallel and a
  stats-only failure falls back to list-computed totals. Refresh runs on every Bike
  Locker entry, on the Refresh button, and on window focus when visible (skipped while
  a load is running or within 3 s of the last success); stale/in-flight responses are
  ignored by sequence number. A failed refresh with rides already loaded keeps the
  list/summary and shows a banner. "Updated HH:MM" is announced via `role="status"`.

**Rider (local).**

- Form fields reuse the existing `caferide.preferences.v1` store: Rider name (32 chars,
  newline → space), Units segmented control (Metric / Imperial), Weight in kg or lb,
  FTP in W. Values load from `loadPreferences()`; edits are a buffered draft with
  Save/Discard. **Save** writes once through `updatePreferences(patch)` (so
  `onPreferencesChange` updates Settings, Home greeting, HUD bridge and History);
  **Discard** restores the saved baseline; external preference changes (e.g. Settings
  edited from another visit) sync into the form whenever there are no pending edits,
  and are never overwritten while a draft is dirty.
- Validation mirrors the Settings bounds: weight 30–250 kg (imperial bounds are the
  exact rounded display equivalents 66.1–551.2 lb, so a saved limit weight never reads
  as invalid after switching units), converted with `weightToKg`/`weightFromKg` and
  saved as kg rounded to 0.1; FTP 50–600 W rounded to a whole watt. Invalid/empty
  fields show inline `role="alert"` messages, muted red input border and `aria-invalid`
  after blur or Save; Save focuses the first invalid field and never persists. Unit
  toggle converts only the draft weight (same behavior as Settings). `aria-live` status
  shows "Unsaved changes" while dirty and "Saved to this device" after a save.
- Footer note: "Signed out · saved on this device. Account sync comes later." No
  account/sign-in controls are rendered.

**Tests & static contracts (89 new tests in 4 files).**

- `tests/app/bike-locker-model.test.ts` — period windows/boundaries (including local
  year rollover and DST-week ranges), totals and duration-weighted averages with
  missing metrics/zero duration/real 0 W, stats override + fallback, metric/imperial
  formatting, date/duration formatting, newest-first sort tie-breakers, chart buckets
  for all periods (labels, peaks/ties, empty, zero-distance rides, cross-check against
  period totals), chart geometry (nice axes, compact ticks, width clamps, unit
  scaling, tiny/huge values, zero stubs, labels, no out-of-bounds bars), ride view
  models (kind/title fallbacks, provenance, em-dash rules, detail rows).
- `tests/app/bike-locker-rider.test.ts` — draft mapping, weight/FTP validation, unit
  conversion, boundary round-trips and dirty tracking.
- `tests/app/bike-locker-data.test.ts` — loader pagination, ride cap/truncation,
  custom page/cap, first/later-page errors, thrown bridge errors, stats failure/throw
  tolerance, missing totals and empty trailing pages.
- `tests/app/bike-locker-screen.test.ts` — source/CSS contracts for the section
  registry (no dead tabs), shell tabs/keyboard/preservation/refresh hooks, Home card
  order + 3-column five-card grid, router/main wiring, History bridge/unavailable/
  empty/error/period/unit/expand/detail/chart contracts, Rider preference/validation/
  local-note contracts, responsive + focus-visible + reduced-motion CSS.

**Verification (2026-12-26).** Renderer `npx tsc --noEmit`, full `npm test` (54 files /
674 tests, 89 new), `npm run build`; desktop `npm run build` (IPC untouched);
root `npm run protocol:check`. Electron E2E/visual check against the mock backend
with isolated temp `HOME`, `CAFERIDE_WORKOUTS_FILE`, `CAFERIDE_DB_FILE` and
`--user-data-dir` (mock backend :9002, Vite :5179, CDP :9345 plus a second
preload-less Electron window on :9346 for plain-browser-like checks; real
`~/.caferide` untouched): Home → Bike Locker empty state; keyboard tab navigation;
seeded 7 rides via `ActivityService` into the temp DB and confirmed Refresh picked
them up without restart (default All time: 7 rides / 283.0 km / 10h 25m / 2,432 m /
166 W; 7-day: 3 / 49.4 km / 1h 40m / 92 m / 185 W; 30-day: 5 / 123.0 km / 4h 25m /
1,242 m / 194 W); chart buckets, labels, peak and empty/missing-metric cases;
expansion by click/metrics/Enter and provenance; Rider validation, save, discard,
Settings + Home greeting sync, metric/imperial live updates on History/Rider/chart;
entering Bike Locker, window-focus (throttled) and manual Refresh picking up rides
recorded externally mid-session; unavailable state with no bridge; error → retry →
60-ride "Show more" → refresh-failure banner → stats-fallback recovery using an
injected fake bridge in the plain window; responsive widths 1100→360px with no
horizontal overflow, SVG sized 1:1 to its slot and both mobile tabs visible; reduced
motion disabling animations/transitions; console clean throughout. All temporary
processes, logs, DBs and screenshots were removed afterwards.

**Known limitations / deferred.** No cloud/account/sync/gear/appearance UI, no
edit/delete/visibility controls yet (only the marked detail slot), no ride search or
list filtering, chart shows distance only (no duration toggle) and All time is fixed
to the last 12 weeks; the 7/30-day windows use the machine's local timezone with no
per-user timezone preference; up to 1,000 rides are loaded for progress (list header
reports the cap when total is higher); very large histories only render 50 cards per
"Show more" step; real BLE hardware is not involved in this feature and was not
tested.

### Step 4 — Auth foundation + Bike Locker Account tab (implemented 2026-12-26)

Scope delivered: the desktop app can now create an account and sign in against the configured Supabase Auth server, keep the session encrypted on-device, restore it on launch, show the rider's own cloud profile in Bike Locker → Account, and sign out cleanly. Rides/rider details still stay local and **no ride upload/sync, gear, appearance, friends or Strava work** was added. The app without account env vars keeps working exactly as before (Account explains local mode).

**Architecture (Electron main only).**

- `@supabase/supabase-js` (2.121.x) is a dependency of `caferide-desktop` only; the renderer workspace does not depend on it. `clients/desktop/electron/auth-service.ts` is Electron-free (fake client/cipher injected in tests) and owns the client (`flowType: "pkce"`, `persistSession: true`, `autoRefreshToken: true`, `detectSessionInUrl: false`, `storageKey: "caferide-auth"`, custom storage adapter), session restore/validation, profile projection, pending flows and state broadcasts. `auth-runtime.ts` injects Electron `safeStorage` + `shell.openExternal` and registers the IPC handlers; `main.ts` restores the session in the background on `whenReady`, broadcasts state to all windows and disposes the runtime on `before-quit`.
- `auth-contract.ts` (pure, zero runtime imports) defines channels, `AuthState`/`AuthActionResult`/`AuthError` types, input normalizers (email trim/lowercase + shape, raw passwords 1–200, sign-up policy ≥8 chars with lower + upper + digit, optional display name ≤60 sanitized) and the `CaferideAuthBridge` surface. `auth-config.ts` validates env (`https` or loopback `http` URL only; anon/publishable keys only, service-role/secret rejected; Google flag; loopback redirect override). `auth-errors.ts` maps Supabase/GoTrue/network errors to 17 generic codes/messages (invalid credentials, email not confirmed, email in use, weak password, rate limited, network, server error, provider disabled, sign-up disabled, callback/OAuth failures, etc.) and distinguishes dead sessions from transient failures.
- **Session storage** (`auth-session-store.ts`): whole storage map → JSON → `safeStorage` ciphertext → `{ version: 1, data: <base64> }` written atomically to `~/.caferide/auth-session.enc` (0600 file, 0700 dir; override `CAFERIDE_AUTH_SESSION_FILE`). Encryption unavailable → memory-only session (never plaintext on disk); corrupt/foreign ciphertext → discarded + signed out; write failures keep the in-memory session and stop disk writes. Sign-out clears all keys and deletes the file. Log lines only contain generic codes/warnings (never tokens, emails, keys or raw errors).
- **Flows** (`auth-redirect.ts` loopback listener + service): magic link and Google both bind `http://127.0.0.1:<ephemeral>/callback` (unless `CAFERIDE_SUPABASE_REDIRECT_URL` pins one) before contacting Auth, and share the same callback → `exchangeCodeForSession` → profile fetch path. Magic link waits up to 15 minutes, Google 5 minutes; Cancel/timeout/close destroys the listener; listener binds fail cleanly ("Couldn't start the local sign-in listener"). Callback pages are static escaped HTML with no external resources, CSP `default-src 'none'; style-src 'unsafe-inline'`, `Cache-Control: no-store`, `Referrer-Policy: no-referrer`; query params are never echoed. Google's authorize URL must be same-origin as the configured Supabase URL; `access_denied` → "Sign-in was cancelled."; exchange failures → generic OAuth failure (network/rate-limit/server codes preserved).
- **Startup restore:** `getSession()` (refreshes expired access tokens) + `getUser()`; invalid/revoked session (401/403, `session_not_found`, `refresh_token_not_found`, invalid refresh token) → local session cleared → signed out; transient network/5xx/timeout → cached rider stays signed in with the note "Couldn't refresh account details right now. You're still signed in." Profile read is an own-row RLS `profiles` select (`id, handle, display_name, avatar_key, units, visibility`); missing row/error/timeout → `profile: null` + non-fatal `profileError`, and the UI falls back to auth metadata → email local part → "Rider".
- **Email/password behaviour:** local stack has `enable_confirmations = false` so sign-up returns a session immediately ("Account created. You're signed in."). Existing accounts return GoTrue `user_already_exists` (or an obfuscated user with no identities) → "An account with this email already exists. Try signing in instead." Confirmations-enabled servers → `ok: true, pendingConfirmation: true` with "Check your email to confirm your account, then sign in." (documented; not exercised against real SMTP). Exactly one pending flow can exist; starting another cancels the previous listener.

**IPC / preload.**

- `window.caferide.auth`: `getState()`, `onChange(cb) → unsubscribe` (preload ignores malformed payloads and removes exactly its own `ipcRenderer` listener), `signUp({ email, password, displayName? })`, `signInWithPassword({ email, password })`, `signInWithMagicLink({ email })`, `signInWithGoogle()`, `signOut()`, `cancelPending()`. Channels stay literal in the sandbox-safe preload; every main handler returns a typed result/state and never rejects. Inputs are re-validated in main (renderer cannot bypass policy). The renderer never receives access/refresh tokens, the anon key or raw server error text.

**Bike Locker UI.**

- `LOCKER_SECTIONS` now History / Rider / Account ("Sign in & cloud profile"); tabs/panels still come from the registry with roving focus/arrow-key navigation (now three tabs) and selection preserved across visits. Header pill: `Local · signed out` (amber) vs `Signed in · <display name | handle | email local part>` (teal `.is-signed-in`, truncated to 28 chars, tooltip "Signed in as …"). Rider footer note: "Signed out · saved on this device. Rider profile sync comes in a later step." / "Signed in · rider details saved on this device. Profile sync comes in a later step."
- `account-model.ts` (pure): validation matching the server policy, magic-link email check, initials (first+last word or first two letters of a single word), display name/handle/email fallbacks and pill label. `account-view.ts`: four persistent panels (loading, unavailable, signed_out, signed_in) so typing is never interrupted by re-renders.
  - **Unavailable:** "Cloud accounts aren't configured in this build" with copy for a build without an account server, a plain-browser/no-bridge preview, or an unreachable bridge; no sign-in form is shown.
  - **Signed out:** Sign in / Create account segmented mode switch; email, optional display name (create only), password with policy hint (create only); inline `role="alert"` field errors + `aria-invalid`, focus moves to the first invalid field (client-side and after server field errors), error banner for general errors/flow errors, info banner for success/confirmation messages; "Email me a magic link"; "Continue with Google" disabled with tooltip + visible hint "Google sign-in isn't configured on this server." when not flagged; pending panel (magic link / Google) with Cancel. Busy/pending states disable inputs/mode switch/actions and set `aria-busy`; typed passwords are cleared after every successful auth call (and on signed-in broadcast).
  - **Signed in:** "Signed in" chip, initials avatar, display name, optional `@handle`, Email + Rider profile rows ("Loaded from the cloud" or "Unavailable right now — you're still signed in" plus the non-fatal note), scope note "Cloud ride sync arrives in the next step — rides and rider details stay on this device for now.", Sign out button with "Signing out…" busy state and a post-sign-out info message ("Signed out. Your rides and rider details are still saved on this device."). No fake upload/progress UI.
  - **Styling:** centred 35rem arcade card consistent with Rider/Settings; banner/chip/pending/avatar/detail styles in `styles/bike-locker.css`; ≤680px stacks fields/rows, full-width submit/alt/sign-out buttons and full-width mode switch; ≤420px tighter padding; reduced motion covers spinners/buttons/tabs; labels, `autocomplete`, `aria-describedby`, live regions and focus-visible outlines included.

**Tests & static contracts (93 new auth tests + expanded Bike Locker screen/CSS contracts; 61 files / 771 tests total).**

- `tests/app/auth-config.test.ts` (14): env config validation (URL/key/provider/redirect), key classification incl. service-role rejection, contract normalizers/limits, unavailable state, error/session/callback mapping.
- `tests/app/auth-session-store.test.ts` (6): encrypted round trip across instances, 0600/0700 permissions, no plaintext markers on disk, memory-only when encryption unavailable, corrupt/foreign/wrong-version discard, write-failure hardening, path override.
- `tests/app/auth-redirect.test.ts` (12): loopback bind/parse/one-shot close, CSP/static HTML/no query echo, error/missing-code/throwing-handler pages, 404/405 noise requests, cancel/timeout, pinned port in use/override.
- `tests/app/auth-service.test.ts` (26): unavailable actions, sign-up/sign-in/errors, confirmation-required + duplicate handling, sign-out (incl. offline), profile missing/error tolerance, no token/email/key leakage in state/logs, encrypted restore + revoked/refresh-revoked/transient/corrupt/memory-only cases, magic-link loopback exchange/cancel/timeout/failed exchange/rate limit, Google gating/cancel/exchange/URL-origin/browser-failure/cancel.
- `tests/app/account-model.test.ts` (8) and `tests/app/account-view.test.ts` (22, jsdom with mocked bridge — adds `jsdom` devDependency to the renderer workspace): all Account states, mode switch, validation, busy locks, server error routing/focus, magic link + pending + broadcast completion + cancel, flow errors, Google enabled/disabled/error/cancel, signed-in profile/missing profile/handle-only, sign-out success/failure, dispose/refresh.
- `tests/app/supabase-local-env.test.ts` (5): helper output/eval round trip, publishable fallback, secret-key/malformed/missing-field refusals, stack-down guidance, no hardcoded keys + `dev.sh` wiring + `bash -n`.
- `tests/app/bike-locker-screen.test.ts` updated (26): registry now History/Rider/Account (Gear/Appearance still absent), Account tab/view/header-pill/Rider-note wiring, preload/main-only auth boundary, renderer package has no Supabase dependency, accessible Account controls and Account CSS/responsive/reduced-motion contracts.

**Verification (2026-12-26).** Renderer `npx tsc --noEmit`, full `npm test` (61 files / 771 tests), `npm run build`; desktop `npm run build`; root `npm run protocol:check`; `bash -n scripts/dev.sh` and `WITH_SUPABASE=start` rejected with exit 1. Electron E2E against the running local Supabase CLI stack with isolated temp HOME/DB/session file/workouts/userData (temp HOME links only the macOS Keychains dir so `safeStorage` works; mock backend :9002, Vite :5181, CDP :9347; real `~/.caferide` untouched) — **81 checks passed**: unconfigured Account unavailable panel + working History/Rider; configured signed-out form with Google disabled/hint; empty-submit inline validation + focus; wrong password error; create account "E2E Rider" → signed-in name/handle/email/initials/"Loaded from the cloud"/chip/header pill; profile row verified via Postgres; session file 0600 versioned ciphertext without email/name/JWT/token strings; renderer reload kept state; full Electron restart restored + validated the encrypted session; sign-out deleted the file, revoked the DB session and showed feedback; password sign-in restored profile; magic link → Mailpit → GoTrue verify → loopback callback success page → app signed in with auto-created cloud profile; magic-link pending lock + Cancel; 390px layout no overflow/all tabs visible; reduced motion disables transitions; renderer console clean across both phases. Temp Electron/Vite/backend processes stopped, test users and Mailpit messages deleted, Supabase stack left running as found.

**Known limitations / deferred.** No ride upload/sync yet (local rides/rider details stay on-device; `sync_queue` untouched). Google sign-in is unit-tested with a fake client + real loopback listener and runtime-verified only for the disabled gate — real Google credentials/local GoTrue Google config were not available and the stack was not restarted with Google enabled. Confirmations-enabled sign-up + real SMTP were not exercised (local stack auto-confirms). Magic link requires the app to stay open while the link is opened (15-minute window; no deep-link handler for cold starts). `caferide://auth/callback` is allow-listed but not handled; loopback PKCE is the only callback transport. Password reset, change email/password, account deletion/export, privacy/leaderboard toggles and linked-provider management are not built. Electron 45 deprecates the synchronous `safeStorage` methods used by the storage adapter (functional; emits warnings; async migration later). On macOS, OS Keychain is required for persistent sessions; without it sessions are memory-only (by design, no plaintext fallback). Real BLE hardware is not involved in this feature and was not tested.

**Open questions from Step 4.**

1. Should production keep loopback PKCE only, or also register a `caferide://` custom-protocol handler (`app.setAsDefaultProtocolClient` + single-instance lock) so magic links survive app restarts and cold starts?
2. For production confirmations, should sign-up wait on the same loopback listener (exchange the confirmation code automatically) or keep the current "confirm, then sign in" flow? The latter needs `SITE_URL` set to an allow-listed URL the desktop can tolerate.
3. Should the Account tab eventually support editing display name/handle and rider-profile sync, or keep identity edits in a separate profile settings panel?
4. Do we want an explicit "forget me offline" that signs out locally even when the server is unreachable (already implemented) shown as a separate action, or is the single Sign out button enough?

### Step 5 — Cloud ride sync: upload, retry queue, download/merge and Bike Locker sync UI (implemented 2026-12-26)

Scope delivered: while signed in, completed local rides upload automatically to the self-hosted Supabase `activities` table (RLS owner-only, user JWT, upsert by client UUID), failed uploads retry through `sync_queue` with exponential backoff, and the rider's cloud ride summaries download and merge into local SQLite so a second device with an empty database sees their history. Bike Locker History gained a subtle sync strip + **Sync now** and refreshes automatically when a pass finishes; Account gained a **Ride sync** row + **Sync now**. Guests/local-only mode keep working unchanged — no account is required. No profile/rider, gear, appearance, friends, leaderboard, Strava or privacy/visibility sync was added.

**Architecture (Electron main only).**

- `clients/desktop/electron/sync-service.ts` — `SyncService`, Electron-free. Options inject `LocalActivityStore`, `getClient: () => SyncCloudClient | null`, `now`, `log`, `onStatusChange`, and tuning (`pageSize`, `maxCloudActivities`, `maxUploadsPerRun`, `maxAttempts`, `backoffBaseMs/maxMs`, `pollIntervalMs`, `focusThrottleMs`, `minRetryDelayMs`). Unit tests use a fake cloud client + temp SQLite + injected clock; the real app uses the default tuning (200/page, 5 000 cloud rows/pass, 100 uploads/pass loop, 5 attempts, 15 s base, 30 min cap, 5 min poll, 30 s focus throttle, 2 s min retry delay).
- `clients/desktop/electron/sync-client.ts` — `createSupabaseSyncClient(client)` adapts the authenticated `@supabase/supabase-js` client: `from("activities").upsert(rows, { onConflict: "id" }).select("id, updated_at")` and `from("activities").select("*").eq("user_id", userId).order("started_at", { ascending: false }).order("id", { ascending: false }).range(from, to)`. The explicit `user_id` filter is required because the `activities` SELECT RLS policy also exposes friends'/public rides; sync only ever reads the signed-in rider's own rows.
- `clients/desktop/electron/auth-service.ts` — added main-only `getCloudClient(): AuthServiceClient | null` (returns null while unconfigured, disposed or signed out). Tokens and keys never reach sync IPC, preload or renderer.
- `clients/desktop/electron/sync-mapping.ts` — pure upload/download mapping, merge decisions, backoff and error classification (no Electron/SQLite/Supabase imports).
- `clients/desktop/electron/sync-contract.ts` — shared `SYNC_CHANNELS` (`sync:get-status`, `sync:sync-now`, `sync:status-changed`), `SyncStatus`, `SyncState` and `CaferideSyncBridge`.
- `clients/desktop/electron/sync-runtime.ts` — opens the local store (if it cannot open, sync degrades to a no-op status and History keeps explaining local storage is unavailable), registers IPC, forwards status changes and viewer scope, and calls `service.applyAuthState()` from main's auth state callback before broadcasting AuthState. `main.ts` creates it with `activityService.setViewer(userId)`, calls `notifyActivityRecorded()` after a successful `activities:record`, `notifyWindowFocus()` on `browser-window-focus`, and disposes it on `before-quit`.
- **Triggers:** restored/new signed-in session on startup or sign-in; after a ride is recorded while signed in; manual **Sync now**; window focus (30 s throttle); 5-min poll while signed in; retry timer at the earliest due `next_attempt_at` (minimum 2 s; no polling when nothing is pending). Signing out stops timers and network work; nothing uploads while signed out/unconfigured. Only one pass runs per session; a session-generation token prevents an in-flight pass from the previous account from writing local state after sign-out or an account switch.

**Owner / claim / privacy policy (single rider per device).**

- Rides recorded while signed in are stored with `user_id` = that rider immediately (`ActivityService` passes main's viewer id; renderer payloads cannot set `user_id`) and enqueue one `sync_queue` row.
- Guest rides (`user_id NULL`) are claimed by the **next account that signs in**: `claimGuestActivitiesForUser` sets `user_id` + `claimed_at`, adds a queue row for `pending` rides and claims `local` (deliberately unqueued) rides without enqueueing them. Already-owned rides, cloud cache copies and another account's rows are never claimed.
- Signed-in History/`list`/`get`/`count`/`stats` are scoped to `user_id = signed-in account`. Signed-out reads show only `origin = 'local'` rows recorded on this device (all owners + unclaimed guests) and hide account cloud cache (`origin = 'cloud'`), so signing out keeps local history (as Step 4 promised) without exposing downloaded cloud-only rides. A different account signing in sees only its own rides + its own cloud history; the previous account's rows stay local (hidden), are never uploaded, and their cloud cache stays hidden.
- A signed-out device user can see previously recorded local rides from any account (they are local device data), but never account cloud cache or another account's cloud-only rides. Unclaimed guest rides become the next signed-in account's rides.
- Signing out stops sync timers/network; `lastSyncedAt` is per-account (`MAX(synced_at)` for that owner) and the status shows the guest pending count while signed out.

**Upload mapping & retry.**

- Snake_case cloud columns from `0001_init.sql`, UUID preserved, `user_id` always current auth user, nullable metrics sent as null, booleans/ISO timestamps normalized. Values are rounded/clamped/truncated to the stricter cloud constraints (duration ≤ 172 800, distance ≤ 10 000 000, elevation ≤ 100 000, power ≤ 5000, HR ≤ 300, cadence ≤ 300, calories ≤ 50 000, TSS ≤ 5000, workout/route id ≤ 128, names ≤ 160). `gear_id` and `visibility` are omitted (cloud gear sync is a later step and the cloud trigger rejects unknown gear ids; visibility null inherits profile default). `created_at`/`updated_at` are server-managed.
- `public.activities` has no speed columns: non-null `avg_speed_mps`/`max_speed_mps` are folded into `summary_json` as `avgSpeedMps`/`maxSpeedMps` (without overwriting an existing key) and lifted back into the local columns (and removed from `summary`) on download.
- Success marks `upload_state='synced'`, writes `synced_at` + `cloud_updated_at` from the server's returned `updated_at`, and deletes the ride's queue row. Completion compares the expected local `updated_at`; if the ride was re-recorded during the upload the result is superseded, the queue row is reset, and another pass uploads the newer version. Missing/deleted/synced/local rows get their stale queue rows cleaned up.
- Transient failures (`TypeError`/fetch/network, timeout/408/`57014`, 429, 5xx, 401, transient PG/PostgREST codes) increment `attempts`, store `next_attempt_at = now + min(30 min, 15 s × 2^(attempts−1))` and keep `upload_state='pending'`; after 5 attempts the ride becomes `failed`. Permanent failures (RLS `42501`/403, constraint `22xxx`/`23xxx`, 409, other 4xx) fail immediately (`failed`, `next_attempt_at` null). `sync_queue.last_error` and logs only hold short tags (`network`, `timeout`, `rate_limited`, `server_error`, `unauthorized`, `forbidden`, `conflict`, `rejected`, `unknown`), never raw server text, tokens or PII.
- Manual **Sync now** turns `failed` rides back into `pending`, clears attempts/backoff/last_error for the owner's pending rides, and runs a pass immediately. Automatic passes never retry `failed` rides.

**Download & merge rules (deterministic, tested).**

| Local row for same UUID | Cloud row result |
|---|---|
| none | Insert as `origin='cloud'`, `upload_state='synced'`, `user_id=me`, `synced_at=now`, `cloud_updated_at=cloud.updated_at`, preserving cloud `created_at`/fields; no queue row |
| soft-deleted (`deleted_at` set) | Skip — local tombstone wins (cloud has no tombstones yet) |
| owned by another rider / unowned | Skip — never steal or leak |
| `upload_state='local'` | Skip — deliberately local-only |
| `upload_state='pending'` or `'failed'` | Skip — never clobber dirty local work; local pending will upload and win |
| `upload_state='synced'` | Update fields + `cloud_updated_at`/`synced_at` only when cloud `updated_at` is newer than local `cloud_updated_at` (or local cloud revision unknown/invalid); same or older is a no-op. `origin`, `created_at`, `updated_at`, `claimed_at` are preserved; `gear_id` only applied if that gear exists locally, otherwise existing local link preserved. |

- Cloud rows are filtered to `user_id = expected` defensively; malformed/wrong-owner rows are skipped without failing the pass. Missing sensor metrics stay null. Summary objects are cloned; missing summary becomes `{}`.
- Pagination is `started_at DESC, id DESC`, 200/page, up to 5 000 rows per pass (older rows beyond the cap need a later pass or future date-ranged incremental fetch).
- Cloud uploads run before downloads in each pass, so a ride uploaded on this device merges back as the same version (no-op). If the download fails transiently after uploads succeeded, the rides stay synced and status reports `offline`; a permanent download failure reports `error`; pages already merged stay merged and the next pass is idempotent.

**Status model & IPC.**

- `SyncState`: `idle` (signed out/unconfigured, or signed in waiting), `syncing`, `synced`, `offline` (transient failure/pending backoff; auto-retry), `error` (failed ride or permanent pass failure). Derived by pure `deriveSyncState`/`deriveSyncError`; `lastError` is only one of: "Some rides couldn't be uploaded.", "Couldn't sync with the cloud.", "Can't reach the cloud right now. We'll retry automatically." (or null).
- `window.caferide.sync`: `getStatus(): Promise<SyncStatus>`, `syncNow(): Promise<SyncStatus>` (coalesces with an in-flight pass; never rejects), `onChange(cb) => unsubscribe` (preload ignores malformed payloads and removes exactly its listener). Preload channels stay literal; `CaferideBridge` gains `sync: CaferideSyncBridge`.

**Local SQLite migration v2 (additive).**

- `activities` adds `origin` (`local`/`cloud`, default `local`), `cloud_updated_at`, `synced_at`, `claimed_at`; index `(user_id, upload_state) WHERE deleted_at IS NULL` + index on `origin`. v1 databases upgrade in place and keep rides/queue rows (tested with a populated v1 fixture). `LocalActivity` gains `origin`, `cloudUpdatedAt`, `syncedAt`, `claimedAt`.

**Bike Locker UI.**

- **History:** new subtle strip inside the content area with a status dot, live text (`role="status" aria-live="polite"`) and a **Sync now** button. Signed out/unconfigured: "Saved on this device" with the button hidden. Signed in: "Synced · just now" / "Synced · N min ago", "Syncing…", "N rides waiting to upload", "Offline · N rides waiting to upload", "N rides couldn't upload"; button labels "Sync now" / "Syncing…" / "Retry sync", disabled + `aria-busy` while syncing. Clicking Sync now runs a pass, then reloads; a background pass that goes syncing → non-syncing also reloads (`refresh()`), and an auth account change reloads to apply the new scope. Empty history clears stale ride/chart DOM so scopes never leave old rides hidden in the page. Without a sync bridge (plain browser or older preload) the strip is hidden and History keeps its local/unavailable states. Expanded ride provenance now labels cloud copies "Synced from cloud" and locally-synced rides "On this device · synced to cloud" (local pending/failed/local-only stay "On this device"). The manual Sync or Refresh failure banner is unchanged; a failing manual sync shows "Couldn't sync right now. Try again." with Retry sync.
- **Account:** signed-in panel adds a "Ride sync" detail row (primary status), a detail line (e.g. "Last synced just now" / "Not synced yet · 2 rides failed" / pending counts + offline/error note), **Sync now**/**Retry sync** button (disabled while syncing; failure shown in a `role="alert"` banner) and refreshes `getStatus()` when the tab is shown. Without a sync bridge the row reads "Unavailable in this build" and the action row is hidden. Signed-out/unavailable panels are unchanged except copy now explains ride backup: "Sign in to back up your rides to your account. Without an account, rides and rider details stay on this device and CafeRide keeps working offline." Signed-in footnote: "Ride history syncs to your account while you're signed in. Rider details and gear stay on this device for now." Account tab hint is now "Sign in & cloud sync".
- `sync-model.ts` holds the pure copy/relative-time/status view-model helpers shared by History and Account.

**Tests (76 new tests; 66 files / 847 total).**

- `tests/app/sync-mapping.test.ts` (16): upload mapping (snake_case, UUID, owner, null metrics, clamps/truncation, speed summary fold, omitted gear/visibility, invalid input), download mapping (speed lifting, numeric strings, missing metrics/null, wrong user, bad ids/timestamps/updated_at, defensive clamps), merge decisions (all rows of the table), backoff, transient/permanent error classification + tag-only output.
- `tests/app/sync-service.test.ts` (18): upload success/idempotent repeat/queue clear; no-op signed out/unconfigured/missing client; guest claim + local-only + other-account exclusion; exponential backoff + recovery + no due retry; exhausted/permanent failures + manual revive; duplicate UUID owned by another rider fails without overwriting/retrying; timer-driven automatic retry; sign-out stops timers/network; paginated download + second-device empty DB; merge integration (cloud-only, missing metrics, pending not clobbered, synced newer update, local-only, tombstone, unknown speed) + offline recovery; unreadable/foreign rows skipped; transient/permanent download errors; partial pages recover; account switch privacy; in-flight stale-account result discarded; overlapping trigger coalescing + mid-upload re-record re-upload; focus throttle + dispose; `deriveSyncState`/`deriveSyncError`.
- `tests/app/sync-client.test.ts` (3): exact PostgREST upsert/select/order/range adapter calls, error passthrough, odd payload/limit handling.
- `tests/app/sync-model.test.ts` (7): labels/pluralization, relative times, every headline/strip/account model branch.
- `tests/app/sync-ui.test.ts` (13, jsdom with mocked bridges): History signed-out/ready/syncing/pending/offline/error copy + disabled/busy Sync now, manual sync reload, background sync auto-refresh, manual failure + retry, account switch/sign-out scope reload, no sync bridge, subscription disposal; Account signed-in row/detail/action busy state, live broadcasts, manual failure alert + recovery, signed-out isolation, onShow status refresh, no-sync-bridge fallback.
- Updated: `local-store.test.ts` (v1→v2 fixture upgrade, viewer scoping, claim, due/backoff/failure/supersede/reset/cleanup, all merge rules, gear link preservation), `activity-service.test.ts` (viewer scope + owner on record), `auth-service.test.ts` (`getCloudClient` only when signed in), `bike-locker-model.test.ts` (saved provenance labels), `bike-locker-screen.test.ts` (sync contract, preload channels, main/runtime wiring, History/Account sync UI, CSS), `account-view.test.ts` (new copy + no-sync-bridge row), fixtures.

**Verification (2026-12-26).** Renderer `npx tsc --noEmit`, full `npm test` (**66 files / 847 tests, 76 new**), `npm run build`; desktop `npm run build`; root `npm run protocol:check`. Runtime Electron E2E against the running local Supabase CLI stack (isolated temp HOME/DB/session/workouts/userData per device, mock backend :9002, Vite :5190, CDP :9351–9353; real `~/.caferide` untouched) — **73 checks passed**:
- **Device A:** signed-out History strip "Saved on this device" + no Sync now; guest ride saved pending with one queue row; UI sign-up → guest ride claimed (`user_id`, `claimed_at`) + uploaded to cloud with mapped columns/speeds-in-summary, local `upload_state='synced'`, queue cleared; Account row "Synced · …" + last-synced detail + Sync now action; ride recorded while signed in on the History tab auto-uploaded and appeared in History without manual refresh; Account Sync now completed; sign-out kept local recordings visible and hid Sync now; sign-in again kept cloud ownership unchanged; console clean.
- **Device B (empty DB, same account):** sign-in downloaded + merged A's rides as `origin='cloud'`, `upload_state='synced'`, no queue rows, stats count 2; a SQL-seeded cloud ride ("Server Seeded Ride") stayed hidden until History **Sync now**, then downloaded/merged and shown without restart; A sign-out hid all cloud cache from History (empty state) while rows stayed in SQLite (3); user B created via Auth REST, signed in → B saw none of A's rides via UI/list/stats/get; B ride recorded/uploaded under B; A's cloud rows unchanged; switching back to A hid B's ride; console clean.
- **Device C (through a stoppable loopback TCP proxy):** signed in + downloaded A's history through proxy; ride uploaded while proxy up; proxy stopped → recorded ride saved pending immediately, sync went `offline` with generic retry message + `pendingCount 1`, `sync_queue` attempts 1 / `last_error='network'` / `next_attempt_at` set, cloud row absent, History strip "Offline · 1 ride waiting to upload" with Sync now enabled; proxy restarted and **without clicking Sync now** the automatic retry timer (~15 s backoff) uploaded the ride, marked it synced, cleared `sync_queue`, returned the History strip to "Synced · …" and showed the ride; console clean. Temp Electron/Vite/mock-backend/proxy processes and files removed; test users/activities deleted from local Postgres (auth.users left 0, orphan activities 0); Supabase stack left running with all 8 containers.

**Known limitations / deferred.**

- Summaries only (no streams); cloud has no delete/tombstone column, so local soft-deletes are not propagated and cloud deletes are not observed (local tombstone wins during merge). No edit/conflict UI — rides are treated as immutable snapshots; a newer cloud revision only updates already-synced rows.
- No visibility/privacy UI yet: uploads omit `visibility` (inherits profile default), so per-activity/per-profile sharing controls are future work; sync only reads own rows.
- Gear links are not synced: `gear_id` is omitted on upload because cloud gear is a later step and its ownership trigger rejects unknown gear ids; downloaded cloud gear ids are kept only if that gear exists locally. `avg_speed_mps`/`max_speed_mps` travel in `summary_json` because the cloud table has no speed columns. (Resolved in Step 6 — see below.)
- Up to 5 000 cloud summaries per pass (200/page) and 100 uploads per pass loop; larger histories need more passes. Automatic retry uses at most 5 attempts (15 s → 30 s → 1 m → 2 m) and then requires manual **Sync now**; first retry timer has a 2 s floor. Sync runs only while the desktop app is signed in and running (no background service); other devices' new rides appear on focus (30 s throttle), the 5-minute poll, or Sync now (no realtime push).
- Signed-out History still shows local recordings from all accounts on that device (by design; cloud cache is hidden). Unclaimed guest rides are claimed by whoever signs in next. There is no per-device "forget local rides of previous account" action yet.
- Manual Sync now resets the retry budget for all pending rides of the current account (by design so offline rides retry immediately).
- `source` is stored/downloaded as `caferide` (no Strava-imported rows yet). Real BLE hardware is not involved in this feature and was not tested.

**Open questions from Step 5.**

1. Should cloud deletes/tombstones be added (e.g. `deleted_at` column + sync of soft deletes), and what should win when both sides change a ride?
2. After a second account signs in on a shared device, should signing out hide the first account's *local* recordings too (or offer "remove this account's local rides"), or keep them as device-local history?
3. Should gear links upload now as `gear_id: null` (current) or wait until gear sync and then backfill cloud gear references? Same question for per-activity visibility.
4. Do we want speed columns added to cloud `activities` instead of the `summary_json` extension, and should cloud history download be incremental (`updated_at > last`) rather than re-paging up to 5 000 rows?
5. Should exhausted/permanently failed rides auto-retry on app restart/focus with a reset budget, or always wait for manual Sync now? Should there be a status/activity log in Account instead of only counts?

---

### Step 6 — Bike Locker Gear: local + cloud sync, ride hydration, mileage (implemented 2026-12-27)

Scope delivered: a local-first Bike Locker **Gear** tab for bikes/shoes/trainers/other with add/edit/default/retire/reactivate/inline-confirmed delete, unit-aware derived mileage and ride counts, and main-process cloud sync of gear alongside rides (including guest-gear claim, cross-device download/merge, cloud default switches, deletes, mileage snapshots and ride gear-link backfill). New rides inherit the rider's scoped default gear; History ride details resolve linked gear names; guest/local-only mode keeps working without an account.

**Local storage & IPC (Electron main).**

- **SQLite migration v3 (additive):** `gear` gains `brand`, `model`, `color`, `user_id`, `origin` (`local`/`cloud`), `upload_state` (`local`/`pending`/`synced`/`failed`), `cloud_updated_at`, `synced_at`, `claimed_at`, `deleted_at`; the old single-default index is replaced with one partial unique default per owner scope (`COALESCE(user_id,'')`) and new indexes cover `(user_id)`, `(user_id, upload_state)` for live rows, `origin` and `activities.gear_id`. v1/v2 fixtures upgrade in place without losing existing gear/ride links (tests included).
- **Repository:** `saveGear`/`setDefaultGear` validate via `normalizeGearInput` (name ≤80, brand/model ≤60, `#rrggbb` color, kind allowlist, retired-not-default, appearance JSON ≤8 KiB), enforce one default per owner, promote the oldest active same-owner gear when the default is retired/deleted, and queue one `sync_queue` gear upsert/delete row atomically. Guest gear is hard-deleted; account gear becomes a hidden tombstone with a queued cloud delete, unlinking linked rides immediately (FK/update). `listGear`/`getGear`/`getDefaultGear` scope signed-out reads to guest local-origin gear and signed-in reads to that account only (account cloud cache is never visible to guests or another account); mileage/ride counts are derived on read from linked non-deleted same-owner rides. Cloud merges follow Step 5 rules (`decideGearMerge`), never enqueue uploads, and `reconcileCloudGearDeletes` only removes synced rows after a complete cloud listing.
- **Main-process service & bridge:** `gear-contract.ts` (`GEAR_CHANNELS` `gear:list|save|remove|set-default`, `CaferideGearBridge`, `GearSaveInput`, typed result/error union), `gear-service.ts` (`GearService` lazily opens the shared SQLite path, validates/authorizes every call with the main-injected viewer, maps errors to `invalid_input|not_found|unavailable|storage_error`, never throws across IPC) and `gear-runtime.ts` (`registerGearIpc` with `onChanged` hook). `main.ts` wires `GearService.setViewer` on auth changes, triggers `syncRuntime.notifyGearChanged()` after successful gear mutations, and closes the service on quit. `preload.ts` exposes `window.caferide.gear`; renderer never sees tokens/Supabase; plain browser dev gets a desktop-only Gear state.

**Ride hydration & ownership safety.**

- `ActivityService.record` fills the current viewer's default gear when the ride summary has no `gearId` (guest scope while signed out; each account's own gear while signed in), keeps an explicit `gearId` only if that gear is visible in the viewer's scope (foreign/unknown/deleted ids are dropped), and never backfills existing rides. Default changes affect future rides only.
- Cloud ride uploads include `gear_id` only for non-deleted gear that already exists in the cloud for that rider (synced, downloaded, or pending/failed with a known cloud revision). Cloud downloads keep a gear link only when that gear exists locally **for the same owner** (`hasGearForOwner`); gear mileage counts only same-owner rides locally. The cloud `activities_guard_gear_owner` trigger and RLS remain the server-side enforcement.

**Cloud gear sync.**

- `sync-service.ts` pass order: (1) due gear deletes then gear upserts; (2) paginated own-gear download/merge (200/page, max 500/pass) and delete reconciliation only after a complete error-free listing; (3) due ride upserts; (4) best-effort cloud gear `mileage_m` snapshot PATCH for gear affected by uploaded rides; (5) ride download/merge. Only one pass runs per session; account switch/sign-out invalidates stale work.
- `sync-client.ts` uses `supabase.from("gear").upsert([row], { onConflict: "id" }).select("id, updated_at")`, `rpc("set_default_gear", { p_gear_id })`, `delete().eq("id", gearId).eq("user_id", userId)`, `select("*").eq("user_id", me).order("created_at", asc).order("id", asc).range(...)` and `update({ mileage_m }).eq("id").eq("user_id").select("id, updated_at")`.
- Gear upserts always send `is_default:false` so the one-default-per-user unique index cannot be tripped; when the local gear is default the sync then calls `set_default_gear`, keeping the item pending/failed for retry if the RPC fails. `mapLocalGearToCloud` clamps mileage to numeric(12,1), truncates names/brand/model, normalizes color and retains appearance; `mapCloudGearRow` validates owner/id/name/timestamp, defensively clamps/trims and never marks retired gear default.
- First successful gear upload (`firstSync`) re-queues already-synced rides linked to that gear so their cloud `gear_id` backfills idempotently (covers rides uploaded before their gear row existed). A ride linked to a pending gear edit that already has a cloud revision keeps sending its gear link instead of dropping it.
- Gear failures share the Step 5 retry policy: `sync_queue` attempts/next_attempt_at, short tags (`network`, `timeout`, `rate_limited`, `server_error`, `unauthorized`, `forbidden`, `conflict`, `rejected`, …), 15 s exponential backoff up to 5 attempts then `failed`; manual Sync now revives failed gear/rides and clears backoff. `SyncStatus` adds `pendingGearCount`/`failedGearCount`; `deriveSyncState` treats failed gear as `error` and pending gear as `idle`/`offline`; `deriveSyncError` uses "Some gear couldn't be synced." when no rides failed. Guest gear is claimed with guest rides on sign-in (demoting claimed guest defaults if the account already has a default); another account's gear/rides and cloud cache are never claimed or uploaded.

**Bike Locker Gear UI.**

- `LOCKER_SECTIONS` adds **Gear** (`Bikes, mileage & defaults`) between Rider and Account; Appearance remains unrendered.
- `gear-model.ts` (pure): kind labels/options, palette swatches, hex normalization, brand/model join, unit-aware mileage/ride-count formatting, status labels, bridge-error copy, draft/form conversion, validation matching main, coupled Default/Retired toggles, and sync-strip view model (`gearSyncModel` with `pendingGearLabel`/`failedGearLabel`). `gear-view.ts`: loading / desktop-only unavailable / error+retry / empty / list states; add/edit form with inline `role="alert"` errors, `aria-invalid`, focus-first-invalid, busy/`aria-busy` locks, swatches + hex input, Default/Retired checkboxes (`#locker-gear-default`/`#locker-gear-retired`), safe `textContent` rendering; cards show kind/color/Default/Retired badges, brand·model, unit-aware mileage + ride count, Edit, Set default, Retire/Reactivate, Delete with inline confirmation (confirmation stays open for retry on failure), and feedback/live regions. The sync strip shows signed-out local copy, signed-in synced/pending/offline/error states with Sync now (auto-reloads list/mileage after a pass or account switch). History ride detail adds a Gear row resolved from the gear bridge; `bike-locker.css` adds isolated `.gear*` styles with responsive stacking at ≤680px/≤420px and reduced-motion coverage.

**Tests & static contracts (85 new tests; 71 files / 938 total).**

- `tests/app/local-store-gear.test.ts` (20): v2→v3 fixture upgrade, per-owner default index, CRUD/validation, default switch/promotion, guest hard delete vs account tombstone + ride unlinking, viewer scoping + guest claim, derived mileage, outbox backoff/failure/revive/supersede/cleanup, first-upload ride requeue, cloud merge/delete reconciliation/default reconciliation.
- `tests/app/gear-service.test.ts` (4): typed IPC-shaped CRUD/UUID generation/validation/errors/unavailable store and viewer account scoping.
- `tests/app/gear-model.test.ts` (10): display helpers, error copy, draft validation/sanitization, toggle coupling.
- `tests/app/gear-view.test.ts` (19, jsdom with mocked preload bridges): loading/unavailable/error/empty/list, add/edit validation + busy state, quick default/retire/reactivate/delete confirm cancel+retry, unit live updates, XSS-safe rendering, sync states/Sync now/account scope switches, History linked gear names.
- Updated Step 5/Step 1 suites (+32 test cases): `local-store.test.ts` (owner-scoped gear links + migration list), `activity-service.test.ts` (default gear + foreign/unknown explicit gear drop), `sync-service.test.ts` (gear ordering/default RPC/retry/backfill/delete/mileage/guest claim/account isolation/pending edit link/timer), `sync-client.test.ts`, `sync-mapping.test.ts`, `sync-model.test.ts`, `sync-ui.test.ts`, `bike-locker-model.test.ts`, `bike-locker-screen.test.ts`, `account-view.test.ts`.

**Verification (2026-12-27).** Root `npm run protocol:check`; renderer `npx tsc --noEmit`, full `npm test` (**71 files / 938 tests**), `npm run build`; desktop `npm run build`. Runtime Electron E2E against the running local Supabase CLI stack (isolated temp HOME/DB/session/workouts/userData per device, mock backend :9002, Vite :5179, CDP :9361–9362; real `~/.caferide` untouched) — **79 checks passed**: Device A guest Gear tab add/edit/default/retire/reactivate/delete-confirm, default gear inherited by a guest ride via IPC, History linked gear name, local pending gear/ride/queue rows; UI sign-up claims guest gear + ride and uploads mapped gear/ride/default/mileage to Supabase; signed-in Gear strip + Sync now, auto-upload of new gear, cloud default switch via RPC, cloud delete propagation; Device B empty DB sign-in downloads gear + ride cache (origin cloud, no queue rows), shows default/brand-model/mileage and History gear name, records a new ride with the downloaded default gear and uploads with gear_id + mileage; Device A Sync now picks up B's ride/mileage; Device B sign-out hides cloud cache, user B sees none of A's gear/rides, uploads only B's own gear/ride while A's cloud rows stay untouched; RLS checks with user B JWT (own gear only, cannot read/mutate A gear, cannot see A activities, cross-owner activity gear link rejected); switching back to A hides B's gear; 390px Gear layout no horizontal overflow, desktop/narrow screenshots inspected, renderer console clean on both devices. Temporary processes/files removed, test users/rows deleted (auth.users/gear/activities/profiles all 0), Supabase stack left running.

**Known limitations / deferred.**

- No appearance/color-customization rendering yet (`gear.color` is a display swatch; `appearance` JSON is preserved/uploaded but not applied in-game); no components/maintenance UI; no per-ride gear picker (rides always use the default gear; explicit gear links are API-level only); no History gear filter.
- Cloud gear listing caps at 500 rows/pass and stop-reconciles deletes only after a complete listing; cloud deletes from another device are observed by deleting local synced rows but do not promote a local default (new rides record no gear until a default is chosen/synced).
- Gear mileage is derived locally from linked rides; the cloud `mileage_m` snapshot is pushed best-effort after affected ride uploads (a failed PATCH only logs and is corrected on a later upload/pass). Older cloud-seeded rides beyond the 5 000/pass activity cap keep the same limitation as Step 5.
- Profile/rider sync, appearance sync/live rendering, friends/leaderboards/privacy, Strava, cloud ride delete/visibility and raw streams remain pending. Real BLE hardware is not involved in this feature and was not tested.
- On this Linux E2E host the isolated temp HOME had no OS keyring, so `safeStorage` was memory-only (session encryption/persistence itself is unit-tested from Step 4); gears' offline retry/backoff is unit-tested rather than exercised through a stopped proxy in the Step 6 E2E run.

**Open questions from Step 6.**

1. Should the next ride picker let riders choose non-default active gear per ride (and should retired gear stay selectable when editing old rides)?
2. Should cloud gear mileage be recomputed server-side from `activities` via trigger/view instead of best-effort client snapshots?
3. Should gear deletion remain immediate + cloud delete, or become soft-delete/archive with undo?
4. How should appearance JSON be versioned/validated and applied to the pixel rider/bike once Appearance ships?

### Step 7 — Rider profile cloud sync + Appearance colour customisation (implemented 2026-12-27)

Scope delivered: rider details (display name, handle, weight, FTP, units, default visibility, leaderboard opt-out) and a versioned appearance colour document now save locally for guest/account scopes and sync to/from the signed-in account's cloud `profiles` row. Bike Locker adds the fifth registry-driven **Appearance** tab with palette/hex colour editing, live preview and in-game rendering of Cade jersey/helmet/shorts and bike frame/accent/wheels across Free Ride, game-mode workouts, the pop-out HUD and trail previews. Existing preferences consumers, guest/local mode, account isolation, sign-in hydration, retry/backoff and reduced-motion/biome art remain intact.

**Local storage & IPC (Electron main).**

- **SQLite migration v4 (additive):** new `rider_profiles` table keyed by `scope` (`guest` or lowercase account UUID) with handle/display name/avatar key/weight/FTP/units/visibility/leaderboard opt-out/appearance JSON/provenance (`origin`, `upload_state`, `cloud_updated_at`, `synced_at`, `claimed_at`, timestamps) and an index on `(user_id, upload_state)`; v1–v3 databases upgrade in place (fixture test). Guest profile writes stay local with no queue row; account writes dedupe identical payloads and queue one `sync_queue` `profile` upsert.
- **Contracts & validation:** `appearance-contract.ts` (pure) defines `APPEARANCE_VERSION = 1`, §8.3 defaults, palette swatches, `normalizeAppearanceHex`, strict `validateAppearanceInput` and forgiving `normalizeAppearance` (invalid/missing slots fall back to defaults; unknown keys/future versions ignored). `profile-contract.ts` defines `LocalProfile`, `ProfileSaveInput`, `PROFILE_CHANNELS` (`profile:get-state|save|changed`), `CaferideProfileBridge`, `normalizeProfilePatch` (name ≤60 chars with control/newline cleanup, handle `^[a-z0-9_]{3,24}$`, weight 30–250 kg rounded 0.1, FTP 50–600 W integer, metric/imperial, visibility allowlist, boolean opt-out, strict appearance) and `guestProfileHasLocalEdits`.
- **Service & bridge:** `ProfileService` lazily opens the same SQLite path, scopes reads/writes to the active viewer (guest vs account), maps errors to `invalid_input|unavailable|storage_error`, and never throws across IPC; `registerProfileIpc` wires the typed handlers and change hook; `main.ts` broadcasts `ProfileSnapshot { profile, signedIn }` to all windows and wires `profile:changed` to sync triggers/viewer changes. `preload.ts` exposes `window.caferide.profile` with literal channels and projected profile data only; renderer never sees tokens/keys/Supabase.

**Profile cloud sync.**

- **Pass order:** profile upload then profile download/merge run first in the shared sync pass, before gear upload/download and ride upload/download. Upload is an owner-scoped `profiles` UPDATE (RLS owner update) carrying `display_name, weight_kg, ftp_w, units, visibility, leaderboard_opt_out, appearance` plus `handle` only when locally known/valid, returning `id, updated_at`; download is own-row `select("*").eq("id", userId).maybeSingle()` (no pagination needed). `cloudProfileSeed`/mapping clamps values into local preference bounds, drops unknown appearance keys and defaults missing fields.
- **Merge / LWW / claim:** `decideProfileMerge` inserts cloud-only rows as `origin='cloud'`/`upload_state='synced'`, updates synced rows only when cloud `updated_at` is newer (or local cloud revision missing/invalid), and skips pending/failed/local/other-owner rows so dirty local edits always win until uploaded. On sign-in `claimGuestProfileForUser` copies an edited guest profile into an account row (`origin='local'`, pending upsert, `claimed_at`) when that account has no local row yet; pristine default guests are not claimed, guest rows remain for signed-out use, and a later guest edit resets claim eligibility for the next account. Cloud cache/other account rows are never claimed or overwritten. Sign-out/switch broadcasts the guest/other account snapshot so preferences restore account-scoped rider details and appearance.
- **Retry & status:** profile failures share the Step 5/6 `sync_queue` attempts/next_attempt_at/last_error policy (15 s exponential backoff, 5 attempts, then `failed`; manual Sync now revives); profile completion guards on the expected local `updated_at` so edits during upload retry. `SyncStatus` gains `pendingProfileCount`/`failedProfileCount`; state derivation includes them; error copy adds "Couldn't sync your rider profile."; History/Account/profile strips reflect profile pending/failed/offline states.
- **Renderer preference mirroring:** `app/profile-client.ts` starts at boot, seeds a fresh guest row from existing localStorage preferences, pushes local profile/appearance/visibility changes to `profile.save` (no op when main sees identical fields), and hydrates preferences on main snapshots without echo loops; this keeps Settings, Home, HUD, History, Pixel Trail and Appearance in sync live. Main also calls `AuthService.updateProfileProjection` after profile changes so the Account tab/header pill reflect synced display name/handle/units/visibility immediately.

**Bike Locker UI.**

- **Rider:** existing name/units/weight/FTP draft form now also edits **Default visibility** (Friends/Private/Public) and **Appear on leaderboards** (opt-out), shows a read-only `@handle` row when signed in, updates signed-out/signed-in footer copy, and includes a profile sync strip with **Sync now** (honest signed-out local copy; signed-in status/pending/offline/error states).
- **Appearance:** `appearance-model.ts` owns slots/field ids/labels, draft<->document mapping, validation, dirty tracking, swatch application and safe preview fallback; `appearance-preview.ts` renders the real pixel rider/bike preview; `appearance-view.ts` renders six colour rows (Jersey/Helmet/Shorts/Frame/Accent/Wheels) with palette swatch buttons + hex inputs, inline `role="alert"` errors/`aria-invalid`, live preview canvas, Reset to defaults, Discard, Save changes through `updatePreferences({appearance})`, external preference hydration when clean (unsaved drafts preserved), profile sync strip + Sync now, and accessible labels/live statuses. CSS `.appearance*`/`.profile-sync`/`.rider-handle` is isolated in `styles/bike-locker.css` with responsive stacking at ≤680px/≤420px and reduced-motion coverage.
- **Account:** signed-in/out copy now includes rider profile and appearance in cloud backup; detail row includes profile pending/failed labels through the shared sync model.

**In-game rendering.**

- `drawCadeRider(..., appearance?)` normalizes/defaults the appearance (old callers/tests keep working), resets leaked backdrop alpha, derives dark shades deterministically and applies: jersey → torso/arm/cup sleeve, helmet → cup lid/rim + jersey stripe/trim, shorts → legs, frame → bike tubes/chainring, accent → hubs/cranks/pedals/trim, wheels → wheel rims. `drawScene(..., appearance?)` and `drawHudCadeScene(..., appearance?)` pass it through; `PixelTrail`, `WorkoutGameView`, `HudScreen`, `TrailPreview` read `prefs.appearance` (HUD via the existing preferences JSON IPC), so saved colours apply live on the next scene update in Free Ride, game-mode workouts, the pop-out HUD and trail cards; backgrounds/elements/reduced-motion behavior are unchanged.

**Tests & static contracts (55 new tests; 80 files / 993 total).**

- `tests/app/appearance-contract.test.ts` (6): defaults/version, hex normalization/rejection, forgiving unknown/future normalization, comparison/default detection, strict boundary validation.
- `tests/app/local-store-profile.test.ts` (7): v3→v4 upgrade, guest/account scoping, no-op writes/partial merges, validation, guest claim/edit/claim-again rules, cloud insert/LWW/dirty merge, upload completion guard/backoff/revive/cleanup.
- `tests/app/profile-service.test.ts` (4): typed IPC results, validation, viewer scoping, unavailable fallback, reopen/claim visibility.
- `tests/app/profile-client.test.ts` (6, jsdom): no-bridge no-op, startup hydration, guest seeding, signed-in no-seed guard, local edit push, remote hydration/account switch/long-name truncation.
- `tests/app/appearance-model.test.ts` (4) and `tests/app/appearance-view.test.ts` (5, jsdom): draft/validation/swatch/preview, rendered fields, live edit/validation/save, discard/reset/external hydration, sync strip copy/actions/error.
- `tests/app/rider-view-profile.test.ts` (3, jsdom): handle row/auth note, visibility/leaderboard save, profile sync strip.
- `tests/app/profile-appearance-wiring.test.ts` (5): static boundary/main-only Supabase/preload channels/wiring, preferences + game/HUD propagation, Appearance registry/view/CSS/motion contracts.
- `tests/game/pixel-trail/appearance-renderer.test.ts` (2): all six custom colours applied deterministically in rider/HUD/scene, defaults replaced, biome backdrop passthrough and reduced-motion frame stability.
- Updated existing suites (+13 new cases): `auth-service.test.ts` (+1 profile projection refresh no-network/no-session/validation), `preferences.test.ts` (new fields/defaults/keys), `bike-locker-rider.test.ts` (visibility/opt-out draft/patch), `local-store*.test.ts` (schema v4/migration list), `sync-mapping.test.ts` (+3 profile mapping/merge), `sync-service.test.ts` (+6 profile upload/download/order/claim/LWW/retry/account isolation + fake cloud profile table), `sync-client.test.ts` (+2 profile UPDATE/select adapter), `sync-model.test.ts` (+1 profile copy/detail), `sync-ui.test.ts`/`account-view.test.ts`/`bike-locker-screen.test.ts` (new sections/copy/registry/preload assertions).

**Verification (2026-12-27).** Root `npm run protocol:check`; renderer `npx tsc --noEmit`, full `npm test` (**80 files / 993 tests**), `npm run build`; desktop `npm run build`. Local-Supabase Electron E2E (isolated temp HOME/DB/session/workouts/userData per device, mock backend :9002, Vite preview :5173, CDP :9333–9334; real `~/.caferide` untouched) verified: guest Rider/Appearance edits (invalid hex rejected, valid swaps saved) persist in guest SQLite + localStorage and update Settings; Pixel Trail, **game-mode workout canvas** and pop-out HUD render all six custom colours (HUD canvas exact-colour counts, defaults absent); sign-up claims edited guest profile into the new account and uploads `display_name/weight_kg/ftp_w/units/visibility/leaderboard_opt_out/appearance` to cloud `profiles` (SQL verified, profile queue cleared); signed-in Rider/Appearance edits auto-upload and update Account name/pill; Device B empty DB sign-in downloads/hydrates prefs + Rider/Appearance UI (`origin='cloud'`, no queue), edits and uploads; Device A **Sync now** picks up B's newer cloud revision (LWW) and refreshes prefs, Rider, Appearance and Account live; sign-out on both devices restores guest snapshots with local-only strip/no action and hides cloud profile state; new user C on Device B sees own pristine cloud profile (no A data leak) and RLS check with C JWT returns no A row and cannot PATCH A (A row unchanged); 390px Appearance layout has no horizontal overflow with all 5 tabs, reduced-motion media query disables Appearance/panel transitions, live preview shows custom colours, profile/appearance/Free Ride/HUD renderer console clean. Temporary processes/files removed and test users/rows deleted (stack left running). Starting a game-mode mock workout emitted the existing mock/protocol server-error log for trainer control; colour rendering itself verified.

**Known limitations / deferred.**

- Cloud schema already had `profiles.appearance/weight_kg/ftp_w/units/visibility/leaderboard_opt_out` and owner RLS/trigger; no cloud migration was needed. The server only checks appearance is a JSON object, so invalid/unknown values are normalized client-side; no server-side palette validation. Cloud profile sync is UPDATE-only (relies on the auto-created trigger); a missing profile row fails/retries as profile error until repaired. `handle` is read-only locally (generated by the cloud trigger; no rename/conflict UI), and avatar upload/storage, region, height/birth year/max HR remain deferred. Preferences still cap rider name at 32 chars while cloud allows 60 (long cloud names truncate in the local preference cache). Privacy/friends UI (beyond default visibility/leaderboard opt-out fields) is Step 8. Multiple accounts on one device keep their own local profile rows/cache (hidden while signed out); there is no per-account local cache purge UI. Real BLE/keychain hardware was not exercised beyond the local Electron run; profile offline retry/backoff is unit-tested rather than run through a stopped proxy.

---

### Step 8 — Friends + leaderboards/privacy opt-out UI (implemented 2026-12-27)

Scope delivered: a new top-level **Friends** screen (Home fifth card) with **Friends**,
**Leaderboards** and **Privacy** tabs; incoming/outgoing friend requests with
accept/decline/cancel, send-by-handle validation and clean domain errors, remove friend,
two-step block and unblock/blocked-list management; friends-only unit-aware leaderboards
for all five metrics and three periods with opt-out/privacy notices and
loading/empty/error states; and privacy controls (default visibility + leaderboard
opt-out auto-saved through the Step 7 profile sync path, blocked riders with Unblock).
All social/RPC work stays in Electron main with an account-scoped SQLite stale-while-
revalidate cache; renderer sees only projected snapshots. Cloud schema changes are
limited to an additive migration `0004_social_blocks.sql`; Strava upload (Step 9) was
not started.

**Cloud migration (additive, backward compatible).** `supabase/migrations/0004_social_blocks.sql`:
`list_friends()` is redefined with `friendship_id` added (extra result column; existing
callers keep working) so the UI can cancel/remove a specific friendship; new
`list_blocked_users()` returns only the caller's own blocks with safe profile fields
(`user_id, handle, display_name, avatar_key, blocked_at`), never leaking the other
direction. Both are SECURITY DEFINER, empty `search_path`, PUBLIC/anon revoked,
GRANTed to `authenticated`; writes stay on the reviewed 0003 RPCs. `supabase/tests/rls_test.sql`
grew to **276 assertions** (blocked list own-only/anon denial included) and passes.

**Local storage & IPC (Electron main).**
- **SQLite migration v5 (`social_cache`):** `friends_cache(friendship_id, user_id, handle, display_name, avatar_key, friends_since)`, `friend_requests_cache(friendship_id, direction, user_id, …)`, `blocked_users_cache`, `leaderboard_cache(scope, metric, period, rank, user_id, …, value, is_self)` and `social_cache_meta(scope, cache_key, fetched_at)` keyed by account UUID; v1–v4 databases upgrade in place (tested v4 fixture). Cache methods validate/deduplicate rows and keep empty-list/empty-leaderboard timestamps distinct from "never loaded".
- **Contract/service/client/runtime:** `social-contract.ts` (pure) owns `SOCIAL_CHANNELS`, projected snapshot/leaderboard types, typed `CaferideSocialBridge`, and input normalizers (trim/@-strip/lowercase handle `^[a-z0-9_]{3,24}$`, UUID ids, metric/period allowlist). `social-service.ts` (`SocialService`, Electron-free with injectable client/clock) implements `getState`/`refresh` (parallel `list_friends`, `list_friend_requests`, `list_blocked_users`, stale-while-revalidate, malformed rows skipped), `getLeaderboard`/`refreshLeaderboard` (`friend_leaderboard(metric, period)`, numeric parsing, rank/handle sort), mutation RPCs with generation guards, fixed domain/generic error messages (no raw server errors/PII in results or logs), cache invalidation on mutations and profile saves/uploads/merges, and account-scoped session changes. `social-client.ts` adapts main's authenticated Supabase client's `rpc()` calls; `social-runtime.ts` opens the shared SQLite path, registers IPC handlers, forwards auth state and returns typed results (never rejects).
- **Main wiring:** `main.ts` creates `SocialRuntime` with `broadcastSocialChange` (`social:changed`), forwards auth state alongside sync, calls `socialRuntime.notifyProfileChanged()` from profile local saves and cloud sync `onProfileChanged`/`onProfileUploaded`, and disposes it on quit. `sync-service.ts` gained `onProfileUploaded` so privacy edits invalidate leaderboard caches right after upload. `preload.ts` exposes `window.caferide.social` with literal channels; `hud-contract.ts` `CaferideBridge` gains `social`; renderer has no Supabase dependency, tokens or raw errors.

**Friends screen UI (renderer).**
- `screens/friends.ts` + `screens/friends/sections.ts`: registry-driven `Friends` / `Leaderboards` / `Privacy` tablist (click + Arrow/Home/End roving focus), `#screen-friends`, Home-style top bar, auth pill (`Local · signed out` / `Signed in · <name>`), preserved active tab, refresh on entry/tab switch and throttled window focus; `router.ts` adds `"friends"`, `main.ts` mounts `FriendsScreen` and `styles/friends.css`, and Home adds the fifth **Friends** card ("Friends & leaderboards", lavender tint) in row 2 column 2 of the existing 3-column grid.
- **FriendsListView:** loading / desktop-only unavailable / configured-unavailable / signed-out (link to Bike Locker Account) / error+retry / ready states; add-friend form by handle with inline `role="alert"` validation + `aria-invalid`, busy locks, case-insensitive normalized submit, feedback and error banner; incoming requests (Accept/Decline), sent requests (Cancel), friends (Remove + two-step Block confirm) and Blocked riders (Unblock); cards use DOM/textContent only; live counts/empty copy; refresh banner keeps cached rows; not-found action errors auto-refresh; signed-out/account switch clears hidden DOM.
- **LeaderboardView:** metric segmented control (Distance/Time/Elevation/Training load/Rides) + period (Weekly/Monthly/All-time) + Refresh; stale-while-revalidate cache load then refresh; unit-aware values via existing preference helpers/formatting (km/mi, m/ft, compact durations, TSS, rides), `#rank` + `You` badge for self; explicit friends-only explanation (Monday/1st 00:00 UTC note), privacy/opt-out warning with **Review privacy**, empty/loading/error states, live re-render on unit/preferences changes, cache invalidation refresh when visible (and stale rows dropped even when hidden), reduced-motion rules.
- **PrivacyView:** default visibility segmented control (Friends/Private/Public with descriptions), "Appear on friends leaderboards" toggle, read-only handle when signed in, clear sharing copy and profile sync strip; changes auto-save via `updatePreferences` + `profile.save` + `syncBridge.syncNow()` (honest device-only/sync-pending copy when signed out/offline), keeping Settings/Rider/Account/header live; blocked-riders list with Unblock and clear signed-out/unavailable/error messaging.
- **Account/Rider consistency:** Account adds a **Profile visibility** row (live from synced profile) and updated cloud/privacy copy; Rider keeps its existing visibility/opt-out draft controls; header pill/name updates continue through `AuthService.updateProfileProjection`.

**Tests (50 new tests; 86 files / 1,043 total).**
- `tests/app/social-client.test.ts` (3): exact RPC names/args, error passthrough, null normalization.
- `tests/app/local-store-social.test.ts` (6): v4→v5 fixture migration, fresh schema v5, account-scoped list cache/dedup/validation, leaderboard cache empty metadata, scope-only invalidation.
- `tests/app/social-service.test.ts` (14): states/unconfigured/signed-out, stale-while-revalidate refresh + malformed skipping, account scope/sign-out, fixed error mapping/no raw leakage, send normalization + all domain errors, respond/remove/block/unblock, stale action/leaderboard guards, leaderboard parse/sort/cache/error retention/profile invalidation.
- `tests/app/friends-model.test.ts` (9): contract normalizers/allowlists/clones, initials/handles/friend-since, all metric unit-aware formatting, labels/visibility, privacy notices/empty copy, relative times/error fallbacks.
- `tests/app/friends-view.test.ts` (12, jsdom mocked bridges): Friends states/lists/refresh, validation/domain errors, accept/decline/cancel/remove/two-step block/unblock/not_found refresh, refresh failure banner + account switch DOM isolation; Leaderboard cached/refresh/metric+period/units/privacy/empty/error/retry/invalidation; Privacy signed-out local + signed-in profile/sync/unblock/error.
- `tests/app/friends-wiring.test.ts` (6): preload literals/no secrets, main runtime/profile invalidation hooks, migration 0004/RLS assertions, renderer no Supabase/fetch, fifth Home card/router, shell tabs/keyboard/focus/CSS/reduced motion.
- Updated suites: schema v5 expectations in local-store tests; Home five-card grid + Account visibility/copy/preload assertions; `sync-service.test.ts` asserts `onProfileUploaded` fires after profile upload.

**Verification (2026-12-27).** Root `npm run protocol:check`; renderer `npx tsc --noEmit`, full `npm test` (**86 files / 1,043 tests passed**), `npm run build`; desktop `npm run build`; RLS/RPC suite **276/276 assertions passed** against the local stack after applying `0004_social_blocks.sql` + PostgREST schema reload. Local-Supabase Electron E2E (isolated temp HOME/DB/session/workouts/userData per device, mock backend :9002, Vite :5173, CDP :9333–9335; real `~/.caferide` untouched) — **54/54 checks passed** across three accounts/devices: sign-in sync + Home fifth card/Friends tabs; handle validation/unknown/self/case-insensitive send/cancel; B accept/A refresh and B send to C; C cloud privacy hydration, decline B, accept A; C visibility Public/Private/Friends verified via SQL + non-friend B `get_profile`/activities RLS checks and A leaderboard exclusion; C opt-in/opt-out leaderboard exclusion; weekly/monthly/all-time distance + all metrics/time/elevation/TSS/rides values, private-ride exclusion, self `You` row, unit-aware imperial/metric display; A's own opt-out immediately removes self + notice; block C (two-step confirm, server friendship removed, profiles hidden both ways, blocked request domain error), unblock via Privacy (friendship not restored); remove B (server/list/leaderboard/other-device refresh); 390px no horizontal overflow on all three tabs with screenshots inspected; reduced motion disables panel/tab/button/spinner animation; sign-out clears social view, signing in as C on the same device hides A's cached social data and hydrates C's own privacy; renderer console clean. Temporary processes/temp dirs/screenshots removed and test users/rows deleted (`auth.users`/`activities` e2e rows 0); Supabase stack left running.

**Known limitations / deferred.**
- No realtime push for social changes between devices: friends/leaderboards refresh on screen entry/tab switch/manual Refresh/throttled window focus (within a device, mutations and privacy saves invalidate immediately). Live co-op/ghost riding remains future scope.
- Per-activity visibility override UI is still not built (cloud supports activity `visibility`; profile default and leaderboard opt-out are exposed). Avatar upload/storage, `get_profile` display UI, friend search beyond exact handle, and account delete/export remain deferred.
- `list_friends()` now includes `friendship_id` via drop/recreate in 0004; existing databases must apply 0004 before using the Step 8 app against them (the local stack was migrated; production deploy was not run).
- Strava upload (Step 9) is intentionally not started; real BLE hardware, real OS keychain/Google OAuth/production SMTP were not involved in this step.

---

### Step 9 — Strava upload-only integration (implemented 2026-12-27)

Scope delivered: after a ride is saved (natural workout finish, natural Free Ride finish, or End & Save for unfinished workouts/Free Rides), a connected signed-in rider gets an explicit **Upload ride to Strava?** prompt with **Skip** and **Upload to Strava**, never on discard/exit-without-saving or when signed out/unconfigured/disconnected. Bike Locker → Account adds Strava connection management (status, Connect/Reconnect via system-browser loopback OAuth, Disconnect, upload summary, Retry uploads), History adds per-ride upload status + Upload/Retry actions, and Electron main runs a validated, account-scoped Strava service with local retry/backoff and an idempotent server-side Edge Function scaffold for OAuth token exchange, encrypted token storage/refresh and summary upload. Upload-only for the rider's own rides; no import/GPX/TCX/streams, no TrainingPeaks implementation. No cloud migration was needed — existing `external_connections`, `external_activity_links`, `external_sync_jobs` and `list_external_connections()` cover the workflow.

**Main-process service & security boundary.**

- `strava-contract.ts` (pure) owns `STRAVA_CHANNELS` (`strava:get-state`, `strava:refresh`, `strava:connect`, `strava:cancel-connect`, `strava:disconnect`, `strava:upload`, `strava:retry`, main→renderer `strava:changed`), projected `StravaState` (`status`, `configured`, `checking`, `connected`, `connection` metadata with no tokens, pending connect, flow/status errors, account-scoped upload statuses), `StravaActionResult`, UUID validation and clone/empty helpers. `strava-config.ts` resolves only public `CAFERIDE_STRAVA_CLIENT_ID` (+ optional pinned loopback `CAFERIDE_STRAVA_REDIRECT_URL`) and requires cloud accounts configured; absent/invalid config degrades to local-only/unavailable.
- `strava-service.ts` (Electron-free, injectable client/clock/loopback/opener/store): refreshes connection metadata via `list_external_connections()` and own upload links via RLS SELECT, reconciles cloud links into local status, runs the loopback OAuth flow (`state` random 16-byte check, 5-minute timeout, Cancel closes the listener, one-time code + redirect URI sent to `strava-connect` through main's authenticated Supabase client, success/error callback HTML never echoes params), calls `strava-disconnect`, uploads only owned local activities after validating UUID + account scope, and discards in-flight results after sign-out/account switch via a session generation. Transient failures retry with exponential backoff (15 s base, 30 min cap, 5 attempts) through a main timer; permanent rejections mark failed; manual retry revives; `disconnect` cancels pending local uploads (`disconnected`). Logs contain short tags only — never tokens, codes, keys, emails or raw server errors.
- `strava-client.ts` adapts the main-only authenticated `@supabase/supabase-js` client (`rpc("list_external_connections")`, `from("external_activity_links").select("*").eq("provider","strava").eq("user_id", me)`, `functions.invoke("strava-connect"|"strava-upload"|"strava-disconnect", { body })`); `strava-runtime.ts` wires IPC + `shell.openExternal` + auth forwarding and never holds secrets. `main.ts` registers the runtime, forwards auth changes, broadcasts `strava:changed`, passes a `syncNow` callback so uploads wait for cloud ride sync, and disposes on quit.
- **Local SQLite migration v6 (`external_uploads`, additive):** keyed `(user_id, activity_id, provider)` with status `pending|uploaded|failed`, attempts, next_attempt_at, short last_error, external_activity_id, uploaded_at, timestamps and FK cascade to locally known activities. Repository methods create idempotent intents only for owned live rides, list due rows, record failures/backoff, complete uploads, revive failed/pending rows, cancel pending uploads on disconnect, and reconcile owner-readable cloud links (uploaded/failed/pending; foreign/missing activities skipped). v5 databases upgrade in place (fixture tested).

**Server-side Edge Function scaffold (`supabase/functions/`).**

- `_shared/strava-core.ts` (pure, runtime-agnostic): Strava authorize URL/loopback redirect validation, `ExternalProviderMapper` with `stravaProviderMapper` (summary `POST /activities` payload: title, `VirtualRide`/`Ride`, start time, elapsed seconds, distance, `trainer: true`, explicit visibility `friends→followers_only`, `private→only_me`, `public→default`, description with CafeRide metadata; elevation included in description only), AES-256-GCM token encryption/decryption via Web Crypto (`v1.iv.cipher`, SHA-256-derived key), token exchange/refresh fetch wrappers (`activity:write` + `read` scopes only), Strava create-activity status classification (401 auth, 429 rate limit + Retry-After, 4xx rejected, 5xx/network transient), backoff helper. `getExternalProviderMapper("trainingpeaks")` returns `null` — schema/vocabulary is generic, TrainingPeaks is intentionally not implemented.
- `_shared/strava-worker.ts` (pure core with injected store/fetch): `connectStravaAccount` (validates user/redirect, exchanges code, encrypts tokens, upserts connection metadata projection without tokens), `disconnectStravaAccount` (deletes connection + cancels queued/running jobs), `processStravaUpload` (verifies connection/ownership, rejects already-uploaded UUID from existing link, queues/claims one `external_sync_jobs` row, decrypts tokens and refreshes when expired/on 401, builds payload, calls Strava, stores `external_activity_links`, marks revoked/clears tokens on refresh auth failure, exponential backoff / max attempts / permanent rejection, `reconnect_required` on revoked tokens), `processDueStravaJobs` for scheduled retries. Tests exercise every branch with an in-memory store + fake fetch.
- Entrypoints: `strava-connect`, `strava-upload`, `strava-disconnect` verify the caller's Supabase JWT and use the service-role admin client inside the function; `strava-worker` requires the service-role bearer or `x-caferide-worker-secret`. `_shared/supabase-store.ts` reads server env (`STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_TOKEN_ENCRYPTION_KEY`, optional `STRAVA_REDIRECT_URI`), verifies user JWTs and adapts service-role PostgREST operations. `supabase/functions/README.md` documents env/secrets/deployment. Local `[edge_runtime] enabled = false` and the production compose stack omit Edge Functions; these files are a testable scaffold, not provisioned locally or live-verified against Strava.

**Renderer UI & prompt.**

- `app/strava-bridge.ts` reads `window.caferide.strava` (null in plain browser); `strava-model.ts` holds pure Account/prompt/upload copy (`stravaAccountModel`, `stravaUploadStatusLabel`, `stravaUploadSummary`, counts/tones; unconfigured/unavailable/signed-out/checking/pending/active/revoked/expired/error states; no fake actions).
- **AccountView** adds a **Strava upload** card in the signed-in panel: status chip/headline, detail copy, error/info banners, non-fatal status note, upload summary row, Connect/Reconnect (busy label), Cancel while pending, Retry uploads only with pending/failed uploads, Disconnect; `onShow` refreshes status; flow errors appear as `role="alert"`; account switch/sign-out clears the card; no-bridge/unconfigured shows "Unavailable in this build"/"Not configured in this build" with local-only copy. Signed-out and unavailable Account copy now mention that Strava upload is unavailable/optional until signed in.
- **HistoryView** adds a per-ride Strava row inside expanded detail when signed in/configured: uploaded time, waiting/retry labels or `Not uploaded to Strava` with **Upload to Strava** / **Retry upload** while connected, disconnected copy without fake actions, inline action error (`role="alert"`), live updates from `strava:changed`.
- **`StravaUploadPrompt`** (`screens/ride/strava-upload-prompt.ts`) is instantiated once in `main.ts`, subscribes to projected state (one-shot `getState` fallback), and is invoked from `RideScreen`'s `onRideSaved(activity)` only after `activities.record` resolves `ok: true`. It requires `configured && signed_in && connected && connection.status === "active"`; otherwise it never opens. It tracks prompted activity UUIDs (so one saved ride prompts at most once, including Loop forever re-saves), queues a second ride saved while a dialog is open, closes asking dialogs if the connection disappears, uses `Modal` with static textContent (XSS-safe), shows uploading (disabled), uploaded, queued (pending retry) or failed (+ Try again only for retryable errors) states, consumes Escape (ask = Skip, uploading = stay, result = Done), and sits at z-index 120 above the Free Ride/workout completion overlays so leaving via End & Save shows it cleanly over the destination screen. A 2026-12-28 extension makes it follow the local `stravaPromptMode` preference: ask keeps this dialog; auto uploads silently per saved UUID (updating status without a dialog on success/pending and opening the failure dialog when needed); skip does nothing post-ride and leaves manual History/Account uploads untouched; live preference changes resolve open/queued prompts sensibly while in-flight/result dialogs finish honestly.
- CSS additions in `styles/bike-locker.css` isolate `.strava-card`, status chip tones, `.ride-strava*` and `.strava-upload-overlay`; responsive ≤680px stacks Strava actions/ride row, reduced motion disables modal button transitions.

**Tests (67 new; 95 files / 1,110 total).**

- `tests/app/strava-config.test.ts` (4): env config/degradation, loopback redirect override, contract UUID/clone helpers.
- `tests/app/strava-client.test.ts` (2): exact RPC/RLS/function adapter calls and wrapped errors.
- `tests/app/local-store-strava.test.ts` (7): v5→v6 migration fixture, ownership validation, idempotent intent/uploaded/revive/cancel/backoff, cloud link reconciliation.
- `tests/app/strava-model.test.ts` (5): every upload/status label, tone, summary, Account connection state and prompt copy.
- `tests/app/strava-service.test.ts` (18): unconfigured/auth scope, metadata refresh + token-free state, sign-out clearing, OAuth success/deny/state-mismatch/cancel/timeout/browser-fail/function-failure, disconnect (success/error/pending cancel), upload idempotency/ownership, pre-sync/not_synced, transient auto-retry/backoff, exhausted + manual retry, retry-all, permanent rejection, reconnect_required refresh, service-unavailable, stale in-flight discard, cloud-link reconciliation.
- `tests/app/strava-prompt.test.ts` (7, jsdom): connected-only gate, once-per-UUID skip/upload, uploading/uploaded/pending/failed/retry states, disconnected close, queueing, Escape, dispose.
- `tests/app/strava-ui.test.ts` (7, jsdom): Account card Connect/Cancel/Disconnect/Retry busy/error states, unconfigured/no-bridge/revoked/flow-error copy, onShow refresh, account switch isolation; History status rows, Upload/Retry actions, inline errors and no-bridge hiding.
- `tests/app/strava-worker-core.test.ts` (10): token encryption/tamper/wrong key, mapper payload/visibility/invalid/TrainingPeaks-null, loopback/authorize URL, token/API fetch classification/backoff, connect encryption/metadata-only, upload idempotency/refresh/401 retry/rate-limit backoff/exhaustion/rejection/reconnect/revoke, worker due jobs + disconnect.
- `tests/app/strava-wiring.test.ts` (7): preload literals/bridge, main-only Supabase/functions/loopback/OAuth, no service-role secrets in desktop/renderer, prompt wiring only after successful record + connected gate + CSS rules, Account/History placement, migration v6 + no new cloud migration, Edge Function scaffold security.
- Updated existing suites: auth-redirect callback query state; local-store tests schema v6/migration list; preload bridge ordering assertions; Account signed-out footnote copy (all existing 1,043 tests still pass).

**Verification (2026-12-27).** Root `npm run protocol:check` passed. Renderer `npx tsc --noEmit`, `npm test` (**95 files / 1,110 tests passed**), `npm run build` passed. Desktop `npm run build` passed. Existing RLS/RPC suite `docker exec -i supabase_db_caferide psql … < supabase/tests/rls_test.sql` passed (`ALL RLS/RPC TESTS PASSED`, 276 assertions; no cloud migration was needed/applied). Local-Supabase Electron E2E (isolated temp HOME/DB/session/workouts/userData, Vite preview + mock backend + a fake server-side `/functions/v1/strava-*` HTTP proxy that writes real `external_connections`/`external_activity_links`/`external_sync_jobs` rows via service role; real `~/.caferide` untouched) — **39/39 checks passed**: isolated launch + mock backend ready; signed-out Account hides Strava card; UI sign-up shows Not connected + Connect; projected state contains no tokens; natural 3 s workout finish while disconnected saves + syncs with no prompt; seeding a real `external_connections` row appears as Connected via `list_external_connections`; connected natural workout finish opens Upload/Skip prompt, Skip closes without upload and keeps completion overlay; completed ride Leave + End & Save Free Ride prompts after leaving and persists `completed:false`; natural Free Ride finish (synthetic rAF pump) opens prompt above finish overlay at z-index 120; Upload calls the fake Edge Function with the saved UUID after cloud activity sync, stores the link row, shows Uploaded + Done, finish overlay remains; repeat upload returns already-uploaded with no new call; Loop forever + End & Save extends the same UUID without duplicate prompt; History expanded detail shows uploaded/not-uploaded rows; Account shows upload summary; 390px Account layout no horizontal overflow (screenshot inspected); reduced motion disables transitions; account B cannot see A's Strava connection/rides, then signing back into A restores connection + upload status, Disconnect calls the server function/deletes row and keeps upload history; renderer console clean and no token strings in projected state. Test users/rows deleted; temp files/processes removed; Supabase stack left running.

**Known limitations / deferred.**

- Edge Functions are not provisioned in the local Supabase CLI stack (`[edge_runtime] enabled = false`) or production compose; no live Edge runtime or real Strava credentials/network/OAuth consent was exercised. Desktop↔function behavior was verified with unit/fake-client tests and a local fake HTTP functions proxy in Electron E2E. Token encryption/mapper/worker core is unit-tested in Node/Web Crypto, not executed in Deno.
- Summary-only manual activity creation (`POST /activities`): no GPX/TCX/FIT file, stream, elevation field or Structured Workout data sent yet; elevation appears in the description. `start_date_local` uses the stored UTC activity start (no rider timezone stored). Strava visibility is mapped automatically from effective CafeRide visibility; no per-connection Strava privacy setting UI. Strava API app must allow loopback redirect URIs (or set exact `STRAVA_REDIRECT_URI`).
- Saved-ride prompt behaviour is a local-only device preference (`stravaPromptMode`: ask/auto/skip, added 2026-12-28; not synced to the account), with no Strava deauthorization webhook; no Strava activity URL/delete/update; no manual re-upload of an already-uploaded extended ride (idempotent one upload per UUID). Pending local upload retries run while the app is open; server worker scheduling/deployment is documented but not wired. Disconnecting does not remove already-uploaded Strava activities or historical link rows.
- TrainingPeaks remains unimplemented (generic mapper/token helpers exist). Real BLE hardware and production deployments were not involved in this step.

---

## 18. Post-Step-9 status & next steps (2026-12-27)

Steps 1–9 are implemented and verified on `stravaUpload`/`main`. Step 9 adds upload-only Strava integration: the post-ride Upload/Skip prompt gated on an active connection, Bike Locker Account connection/status/disconnect/retry UI, History per-ride upload status/actions, a main-process Strava service with loopback OAuth state and local SQLite `external_uploads` retry queue (v6), and the server-side Edge Function scaffold (`strava-connect`, `strava-upload`, `strava-disconnect`, `strava-worker`, `_shared/*`) reusing the existing external-connection tables with no cloud migration.

**Verified at Step 9:** renderer `npx tsc --noEmit`, full `npm test` (**95 files / 1,110 tests passed**), `npm run build`; desktop `npm run build`; root `npm run protocol:check`; existing RLS/RPC suite **276/276** (`ALL RLS/RPC TESTS PASSED`); local-Supabase Electron E2E **39/39** covering disconnected prompt gate, natural workout finish, Free Ride End & Save, natural Free Ride finish + Upload/Skip/Uploaded, overlay/z-index/Escape, History/Account status/upload summary, duplicate-prompt prevention, second-account isolation, disconnect, 390px/reduced-motion and console cleanliness. See §17 Step 9 for details and limitations (Edge Functions not provisioned locally; real Strava credentials/network not exercised).

**Resume order:** deploy/provision and live-verify the Strava Edge Functions with real Strava API credentials (server secrets + worker schedule), then later Apple Sign In, raw streams, GPX/TCX upload/import, TrainingPeaks, and remaining account/privacy UX. Do not mix Step 9 with other workstreams.

