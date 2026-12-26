# Self-Hosted Supabase — Local Docker, Schema/RLS & Oracle Always Free Runbook

> **Status:** Step 2 scaffold complete and validated locally with Docker; **not yet deployed to Oracle** (no Oracle host provisioned; no real domain yet).  
> **Scope:** cloud foundation only — Postgres schema + RLS + RPCs, local Supabase CLI config, self-hosted production compose for Oracle Always Free (arm64), backups, and this runbook. No desktop/application code is wired to it yet.
> **Related:** `docs/ACCOUNTS_AND_BIKE_LOCKER.md` (agreed architecture).

---

## 1. What is in the repo

| Path | Purpose |
|---|---|
| `supabase/config.toml` | Local Supabase CLI config (`project_id = "caferide"`): email/password + magic links, local e-mail inbox, Google/Apple disabled placeholders, `caferide://` + loopback redirects, Postgres 17. |
| `supabase/migrations/0001_init.sql` | Tables, constraints, indexes, `updated_at`/immutability/ownership triggers, auto-profile trigger on `auth.users`. |
| `supabase/migrations/0002_rls.sql` | Visibility helper functions, RLS enable + policies for every table, explicit table/function grants and revokes. |
| `supabase/migrations/0003_rpcs.sql` | Social/leaderboard/profile/external-connection RPCs, `set_default_gear`, function grants. |
| `supabase/seed.sql` | Intentionally a no-op (profiles come from the `auth.users` trigger). |
| `supabase/tests/rls_test.sql` | Plain-SQL RLS/RPC regression suite (269 assertions, runs in a rolled-back transaction). |
| `infra/supabase/docker-compose.yml` | Single-host production stack: Postgres 17, GoTrue, PostgREST, Storage API, Caddy (TLS + routing). |
| `infra/supabase/Caddyfile` | Caddy site for `{$API_DOMAIN}`; routes `/auth/v1/*`, `/rest/v1/*`, `/storage/v1/*`, `/healthz`; 404 everything else. |
| `infra/supabase/volumes/db/*.sql` | First-boot DB bootstrap: role passwords, JWT DB settings, closed-by-default privileges. |
| `infra/supabase/.env.example` | Production env template (domain-agnostic, no real secrets). |
| `infra/supabase/scripts/generate-secrets.sh` | Generates `POSTGRES_PASSWORD`, `JWT_SECRET`, `ANON_KEY`, `SERVICE_ROLE_KEY`; `--write` fills `.env` from `.env.example`. |
| `infra/supabase/scripts/backup.sh` | Nightly `pg_dump -Fc` + storage-volume archive, optional encryption (age/gpg/openssl), daily/weekly/monthly rotation, R2 upload (rclone or AWS CLI). |
| `infra/supabase/scripts/restore.sh` | Decrypts + restores a backup (database in one transaction, storage volume, stack restart). |
| `infra/supabase/systemd/caferide-backup.{service,timer}` | Optional nightly timer (03:30 UTC). |

All naming is **CafeRide / caferide**: project id `caferide`, custom protocol `caferide://auth/callback`, activity source `caferide`, compose project `caferide-supabase`, backup files `caferide-db-*` / `caferide-storage-*`, systemd units `caferide-backup.*`. Example domains use the reserved `.example` TLD (`api.caferide.example`) — nothing in the scaffold hardcodes a real domain.

---

## 2. Architecture: local vs production

```
LOCAL (developer Mac/Linux + Docker)                PRODUCTION (single Oracle Always Free arm64 host)
─────────────────────────────────────               ───────────────────────────────────────────────────
npx supabase@latest start                           Caddy :80/:443  (Let's Encrypt, API_DOMAIN)
  Kong :54321                                         ├─ /auth/v1/*    → auth:9999   (GoTrue)
  ├─ GoTrue, PostgREST, Storage API                   ├─ /rest/v1/*    → rest:3000   (PostgREST)
  ├─ Postgres 17 :54322 (host)                        ├─ /storage/v1/* → storage:5000 (Storage API)
  ├─ Studio :54323                                    └─ /healthz      → 200 "ok"
  └─ Mailpit inbox :54324 (captures all e-mail)     compose network (private):
                                                      db (Postgres 17, no published port)
migrations/ applied by `supabase db reset`            auth, rest, storage (no published ports)
same RLS/RPCs/tests as production                     volumes: db-data, db-config, storage-data, caddy-*
                                                      off-box: encrypted backups → Cloudflare R2
```

Not deployed in production (on purpose): Studio, Realtime, Edge Functions, connection pooler, log analytics, imgproxy. Local dev disables realtime/edge/analytics in `config.toml` to keep the stack light; Studio stays on for local inspection.

**Why Caddy instead of Kong/Envoy:** one small TLS-terminating proxy with automatic certificates and simple path routing. It replaces the upstream `api-gw` container; GoTrue, PostgREST and Storage all accept the same HS256 JWT secret/key configuration used by the Supabase CLI locally.

---

## 3. Prerequisites

**Local development**
- Node.js 22+ with `npx` (tested with Node 22.23.4) and network access to pull the Supabase CLI and Docker images.
- Docker Desktop, OrbStack or Docker Engine with Compose v2. Tested on Docker Desktop 29.10.2 (linux/aarch64 VM, Compose v5.8.1). Apple Silicon works.
- Supabase CLI **v3.x** via `npx supabase@latest` (tested with 3.8.0). `config.toml` uses `[local_smtp]`, which CLI 3 requires; CLI 3.8 replaced the old Inbucket service with Mailpit on the same port 54324.

**Production (Oracle Always Free)**
- Oracle Cloud account with Always Free Ampere A1 capacity in a North American home region (see §8).
- Ubuntu 22.04 or 24.04 aarch64, Docker Engine + Compose plugin.
- Either a real domain you control **or** a temporary test hostname such as `<reserved-public-ip>.sslip.io` (see §9). Deployment can wait for the real domain.
- Resend account (or any SMTP provider) for transactional e-mail.
- Optional: Cloudflare R2 bucket + `rclone` or AWS CLI; `age`/`gpg` for encrypting backups.

---

## 4. Local development quickstart (Supabase CLI + Docker)

Run from the repo root:

```bash
npx supabase@latest start      # first run pulls images and applies migrations + seed
npx supabase@latest status     # prints API URL, anon key, DB URL, Studio, Mailpit URLs
```

Default endpoints (from `supabase/config.toml`):

| Service | URL / port |
|---|---|
| API (PostgREST/Auth/Storage via Kong) | `http://127.0.0.1:54321` |
| Postgres | `postgresql://postgres:postgres@127.0.0.1:54322/postgres` |
| Studio | `http://127.0.0.1:54323` |
| Local e-mail inbox (Mailpit, formerly Inbucket) | `http://127.0.0.1:54324` |

Common commands:

```bash
npx supabase@latest db reset    # drop + re-run supabase/migrations/*.sql + seed.sql
npx supabase@latest stop        # stop containers (keeps data)
npx supabase@latest stop --no-backup   # stop and delete local volumes
```

> `supabase start`/`db reset` create `supabase/.temp/` (CLI state). It is machine-local; do not commit it (add `supabase/.temp/` to your local excludes if it shows up untracked).

**Auth behaviour locally**
- Email/password and magic links are enabled. `[auth.email] enable_confirmations = false` locally so password signup returns a session immediately; magic-link / recovery e-mails still go to the inbox at `http://127.0.0.1:54324`.
- Password policy (same as production): min 8 chars, lower + upper + digits.
- Redirect allow-list: `site_url = "http://127.0.0.1:5173"` (GoTrue always permits loopback `http://127.0.0.1:<any port>/…` for loopback hosts), plus `caferide://auth/callback`, `caferide://**`, `http://localhost:*/**`.
- Google/Apple are disabled placeholders. To try Google locally: create an OAuth client with redirect URI `http://127.0.0.1:54321/auth/v1/callback`, export `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, and switch the `[auth.external.google]` block to `enabled = true`, `client_id = "env(GOOGLE_CLIENT_ID)"`, `secret = "env(GOOGLE_CLIENT_SECRET)"`, `redirect_uri = "http://127.0.0.1:54321/auth/v1/callback"`.

**Run the RLS/RPC regression suite** (269 assertions; one rolled-back transaction, safe against a dev DB):

```bash
# psql is not required on the host if you use the db container:
docker exec -i supabase_db_caferide psql -U postgres -d postgres -X -v ON_ERROR_STOP=1 < supabase/tests/rls_test.sql
# ...or with a local psql:
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -X -v ON_ERROR_STOP=1 -f supabase/tests/rls_test.sql
```

Expected output ends with `ALL RLS/RPC TESTS PASSED` and exit code 0. (Inside the suite it connects as the real `authenticated` / `anon` / `service_role` roles with simulated JWT claims — the same path PostgREST uses.)

**Fallback / parity stack without the Supabase CLI.** You can run the production compose file locally over plain HTTP:

```bash
mkdir -p /tmp/caferide-stack && cp -R infra/supabase/. /tmp/caferide-stack/ && cd /tmp/caferide-stack
./scripts/generate-secrets.sh --write
# edit .env: API_DOMAIN=http://localhost:8080, API_EXTERNAL_URL=http://localhost:8080/auth/v1,
#            SUPABASE_PUBLIC_URL=http://localhost:8080, SITE_URL=http://127.0.0.1:5173,
#            SMTP_HOST=smtp.example.test, SMTP_USER=resend, SMTP_PASS=re_dummy,
#            SMTP_ADMIN_EMAIL=no-reply@example.test, ENABLE_EMAIL_AUTOCONFIRM=true
cat > docker-compose.override.yml <<'EOF'
services:
  caddy:
    ports: !override ["8080:8080"]
EOF
docker compose up -d --wait
for f in supabase/migrations/*.sql; do
  docker compose exec -T db psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 < "$f"
done
curl -fsS http://localhost:8080/healthz
docker compose exec -T db psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 < supabase/tests/rls_test.sql
```

This is exactly how the production compose file was validated on the dev Mac (with port 18080); it also exercises the closed-by-default privilege bootstrap used in production.

---

## 5. Cloud data model & RLS summary

### 5.1 Tables (`public`)

| Table | Purpose | RLS / access |
|---|---|---|
| `profiles` | One row per `auth.users` row. `handle` (lowercase, `^[a-z0-9_]{3,24}$`, unique on `lower(handle)`), `display_name`, `avatar_key`, `weight_kg`, `ftp_w`, `units`, `region`, `visibility` (`friends` default / `private` / `public`), `leaderboard_opt_out`, `height_cm`, `birth_year`, `max_hr`, `appearance` jsonb, timestamps. | Owner select/insert/update only; no direct DELETE (deleting the auth user cascades). Other riders only get the reduced projection via `get_profile()`. |
| `gear` | Bike Locker bikes/shoes/trainers (`kind`, `brand`, `model`, `color` hex, `is_default`, `retired_at`, `mileage_m`, `appearance`). Partial unique index: at most one default per rider; retired gear cannot be default. | Owner CRUD only; friends never read gear rows. |
| `gear_components` | Prepared component wear tracking (`kind`, `name`, `installed_at`, `retired_at`, `mileage_m`, `service_interval_m`, `notes`). | Owner CRUD via ownership of the parent `gear` row. |
| `activities` | Ride summaries with client-generated UUID PK (idempotent upsert). Metrics nullable with non-negative/plausible range checks, `workout_id/name`, `route_id/name`, `gear_id` (`on delete set null`, must belong to the rider), `visibility` (`NULL` inherits profile default), `source` (`caferide` default / `strava`), `is_historic`, `summary_json`, timestamps. Indexes: `(user_id, started_at desc)`, `(user_id, workout_id)`, `(started_at desc)`, `(gear_id)`. | Owner CRUD. Others: SELECT only where `can_view_activity()` allows (see 5.3). |
| `activity_streams` | Prepared 1:1 raw stream metadata (`storage_key`, `format`, `sample_rate_hz`, `sample_count`, `size_bytes`, sha256 `checksum`). No upload logic. | Owner-only via ownership of the parent activity. |
| `friendships` | One row per unordered pair (`requester_id`, `addressee_id`, `status` pending/accepted/declined, `created_at`, `responded_at`). No self-friendship; canonical unique index on `(least, greatest)`; status/responded_at consistency check. | Participants SELECT only. **No direct INSERT/UPDATE/DELETE grants or policies** — every write goes through the RPCs. |
| `blocks` | Directed block `(blocker_id, blocked_id)`. | Blocker SELECT only; writes only via `block_user()` / `unblock_user()`. The blocked rider cannot see the row. |
| `external_connections` | Strava/TrainingPeaks connection metadata + `access_token_encrypted`, `refresh_token_encrypted` (ciphertext, filled by a future service-role worker), `expires_at`, `scopes`, `status`, `last_sync_at`, `metadata`; unique `(user_id, provider)`. | RLS enabled, **no API-role policies or grants** (service_role only). Owners read non-secret metadata via `list_external_connections()`, whose return type has no token columns. |
| `external_activity_links` | Idempotent activity ↔ external upload mapping: unique `(activity_id, provider)` and `(provider, external_activity_id)`; `uploaded_at`, `status`, `last_error`. | Owners SELECT own rows only; writes are service_role only. |
| `external_sync_jobs` | Upload/delete queue: unique `(provider, activity_id, kind)`, `status` queued/running/done/failed/cancelled, `attempts`/`max_attempts`, `next_attempt_at`, `last_error`, `payload`; worker-claim index `(status, next_attempt_at)`. | service_role only. |
| `leaderboard_snapshots` | Prepared cache for future scheduled snapshots: `scope`, `period_kind`, `period_start`, `metric`, `user_id`, `value`, `rank`, `computed_at`; unique per scope/period/metric/user. Not populated. | service_role only. |

Conventions: UUID PKs (built-in `gen_random_uuid()`, **no extension installation required**; `auth.users` is GoTrue-managed), `timestamptz`, text + CHECK instead of Postgres enums. Triggers: `set_updated_at` on mutable tables; `guard_immutable_columns` protects id/owner/created_at (and gear/activity parent ids) from UPDATE tampering; `activities_guard_gear_owner`, `guard_activity_owner` enforce cross-row ownership; `handle_new_user` (SECURITY DEFINER) creates the profile on `auth.users` INSERT with a generated handle `<email-prefix>_<4 hex>` (collisions retried up to 20×; metadata `display_name`/`full_name`/`name` used for the display name, else the email local part).

### 5.2 Auto-created profiles

Inserting into `auth.users` (GoTrue signup, admin API, OAuth) fires `on_auth_user_created` → `public.handle_new_user()`, which inserts `profiles(id = new.id, handle, display_name)` with defaults `visibility = 'friends'`, `leaderboard_opt_out = false`, `units = 'metric'`. Users may change `handle`/`display_name` later (format + unique constraints apply). Profiles are never created client-side in normal flow, though the owner INSERT policy exists as a repair path if a row is missing.

### 5.3 Visibility helpers (SECURITY DEFINER, `set search_path = ''`, read-only)

| Function | Rule |
|---|---|
| `are_friends(a, b)` | Accepted friendship exists and neither blocks the other. |
| `is_blocked(a, b)` | Either direction has a block. |
| `can_view_profile(viewer, target)` | Owner → true; blocked either way → false; `public` → true for signed-in viewers; `friends` → accepted friends; `private` → owner only. |
| `can_view_activity(viewer, activity_id)` | Owner → true; blocked either way → false; effective visibility = `coalesce(activities.visibility, profiles.visibility)`; `public` → true; `friends` → accepted friends **and** owner profile is not `private`; `private` → false. |

**Probe guard:** when a signed-in user calls a helper directly through the API, the caller must be part of the requested pair and (for `can_view_*`) be the viewer; otherwise the helper returns `false`. This stops authenticated users from probing other riders' friendships, blocks or visibility via `/rpc/are_friends` etc. Internal callers (`postgres`, `service_role`, where `auth.uid()` is null) are trusted. Helpers are executable by `authenticated` only (needed by RLS policies); `PUBLIC`/`anon` are revoked.

### 5.4 RLS in one table

Every table has RLS enabled. Policies are `to authenticated` only; `anon` has no policies and no table/function grants (every request is denied). Direct table grants for `authenticated` are exactly what policies allow:

| Table | `anon` | `authenticated` | `service_role` |
|---|---|---|---|
| `profiles` | — | SELECT, INSERT, UPDATE (own row) | ALL |
| `gear`, `gear_components`, `activities`, `activity_streams` | — | SELECT, INSERT, UPDATE, DELETE (gated by RLS) | ALL |
| `friendships`, `blocks` | — | SELECT (RLS: participants / own blocks) | ALL |
| `external_activity_links` | — | SELECT (own rows) | ALL |
| `external_connections`, `external_sync_jobs`, `leaderboard_snapshots` | — | — | ALL |

Trigger functions (`set_updated_at`, `guard_immutable_columns`, `handle_new_user`, …) are revoked from `PUBLIC`/`anon`/`authenticated`. SECURITY DEFINER functions pin an empty `search_path`, fully qualify objects, and take the acting user only from `auth.uid()`.

### 5.5 RPCs (`authenticated` only; `PUBLIC`/`anon` revoked)

| RPC | Behaviour |
|---|---|
| `get_profile(p_user_id)` | Returns `id, handle, display_name, avatar_key, region, visibility` if visible to the caller. **Never returns weight, FTP, units, height, birth year, max HR, opt-out flag, appearance or timestamps.** |
| `send_friend_request(p_handle)` | Case-insensitive/trimmed handle lookup. Idempotent for the caller's own pending request; re-opens declined pairs reusing the row; conflicts (`23505` → HTTP 409) for accepted pairs or a reverse-direction pending request; self (`22023`), unknown handle (`P0001`), blocked (`42501`). Requester is always `auth.uid()`. |
| `respond_friend_request(p_friendship_id, p_accept)` | Only the addressee of a pending request; accept/decline sets `responded_at`. Anything else raises `P0001` (HTTP 400) with "not found or already handled". |
| `remove_friend(p_friendship_id)` | Either participant: cancels a pending request, declines, or unfriends. Returns boolean. |
| `block_user(p_user_id)` / `unblock_user(p_user_id)` | Block inserts the block row (idempotent), deletes any friendship/request in either direction, hides profiles/activities both ways and blocks new requests. Unblock only removes the caller's own block (friendship is not restored). |
| `list_friends()` | Accepted friends of the caller: `user_id, handle, display_name, avatar_key, friends_since`. Friends whose profile visibility is `private` and blocked riders are omitted. |
| `list_friend_requests()` | Pending requests involving the caller with `direction` = `incoming` / `outgoing` and the other rider's safe profile fields. |
| `friend_leaderboard(p_metric, p_period)` | See 5.6. |
| `set_default_gear(p_gear_id)` | SECURITY INVOKER; atomically clears the caller's previous default and sets the new one. Retired gear raises `22023`; unknown/not-owned gear raises `P0001`. |
| `list_external_connections()` | Caller's provider connections **without token columns**. |

**Error codes:** PostgREST maps `P0002` to HTTP 500, so client-facing "not found"/domain errors use `P0001` (400) with descriptive messages; unique conflicts use `23505` (409), RLS/permission failures `42501` (401/403), invalid input `22023`/`23514` (400).

### 5.6 `friend_leaderboard(metric, period)`

- **Metrics:** `distance_m`, `duration_s`, `elevation_gain_m`, `tss_load`, `rides`. **Periods:** `weekly` (Monday 00:00 UTC → next Monday, computed with explicit UTC truncation), `monthly` (1st 00:00 UTC), `all_time`. Bucketed by `activities.started_at`.
- **Participants:** the caller plus accepted, non-blocked friends whose profile visibility is not `private`, excluding anyone with `leaderboard_opt_out = true` — including the caller (an opted-out rider is absent from every leaderboard row, but can still see friends' rows).
- **Activity filtering:** each activity is included only if `can_view_activity(caller, activity)` is true. So the caller sees all of their own rides (private included) while friends' rides are filtered by effective visibility (per-activity `private` hidden; friends default requires a non-private profile). Friends with zero qualifying rides appear with value `0`; ties share a rank (`rank()`, gaps allowed); results are ordered by value desc, handle asc.
- **Visibility:** friends-only scope; public/global leaderboards are future work (`leaderboard_snapshots` is prepared but unused).

### 5.7 Deliberate design choices / deviations from the architecture sketch

- `handle` is `text` + lowercase format CHECK + `UNIQUE (lower(handle))` instead of `citext` — same case-insensitive uniqueness without an extension dependency.
- "One default gear per rider" (a single partial unique index over all gear kinds), matching the prompt's "one default per user"; switch defaults with `set_default_gear()`.
- `external_activity_links.external_activity_id` is nullable until the provider accepts the upload; `status = 'uploaded'` requires both `external_activity_id` and `uploaded_at`.
- `external_sync_jobs` uses `status` ∈ `queued|running|done|failed|cancelled`; retries reuse the row (`attempts`, `next_attempt_at`, `last_error`).
- `leaderboard_snapshots.period_start` is a `date` (UTC period start; use a sentinel such as `1970-01-01` for `all_time`).
- Activity metrics have defensive upper bounds (e.g. duration ≤ 172 800 s, distance ≤ 10 000 000 m, power ≤ 5000 W, HR ≤ 300 bpm, TSS ≤ 5000) to reject malformed payloads; relax via a migration if a legitimate extreme ride ever hits them.
- Deleting a profile directly is not allowed; account deletion is `auth.users` deletion (admin API/service role), which cascades through `profiles` to all owned rows. A `service_role` worker is expected for account export/deletion later.
- Storage buckets/policies for avatars and raw streams are **not** created yet (that arrives with the avatar/streams feature); `storage.objects` keeps Supabase's default RLS with no client policies.

---

## 6. Applying migrations to the production database

Migrations are plain SQL files applied **once, in filename order**. Locally the CLI does this automatically. In production there is no Studio/pooler, so apply new files manually through the db container (run from the repo root; on the server `D=$HOME/caferide`, `STACK=$D/infra/supabase`):

```bash
for f in supabase/migrations/0001_init.sql supabase/migrations/0002_rls.sql supabase/migrations/0003_rpcs.sql; do
  docker compose -f "$STACK/docker-compose.yml" --env-file "$STACK/.env" exec -T db \
    psql -U postgres -d postgres -X -v ON_ERROR_STOP=1 < "$f" || break
done
```

Or use `psql` on the host against a temporary SSH tunnel. On later releases apply only the new migration files, then run the RLS suite against the production db container (it runs in a rolled-back transaction and leaves no data):

```bash
docker compose -f "$STACK/docker-compose.yml" --env-file "$STACK/.env" exec -T db \
  psql -U postgres -d postgres -X -v ON_ERROR_STOP=1 < supabase/tests/rls_test.sql
```

PostgREST caches the schema; after DDL changes restart it: `docker compose ... restart rest`. The closed-by-default bootstrap (`volumes/db/privileges.sql`) means new objects in `public` get **no** API-role privileges until a migration grants them explicitly — this matches what the migrations do on the local CLI stack (where new tables are auto-granted, then explicitly revoked/re-granted).

---

## 7. Production env & secrets

```bash
cd infra/supabase
./scripts/generate-secrets.sh --write   # creates .env (chmod 600) from .env.example with fresh secrets
$EDITOR .env                            # set domain/URLs + Resend SMTP values
```

- `generate-secrets.sh` creates `POSTGRES_PASSWORD` (`openssl rand -hex 24`, URL-safe because it is embedded in internal `postgres://` URLs), `JWT_SECRET` (`openssl rand -hex 32`), and HS256 `ANON_KEY` / `SERVICE_ROLE_KEY` JWTs signed with that secret (10-year expiry; user JWTs are 1 hour, refresh-token rotation enabled).
- **`ANON_KEY`** is safe to ship to the desktop app (role `anon`; RLS denies everything until a user JWT is present). **`SERVICE_ROLE_KEY`** is server-only — it bypasses RLS and must never be bundled in Electron or any client config. A future Strava worker / Edge Function uses it from server env only.
- Never commit `.env` (ignored by `infra/supabase/.gitignore`). Keep `.env` mode 600.
- Rotating `JWT_SECRET` + API keys invalidates all sessions (users sign in again); rotate via `.env`, `docker compose up -d`, and update the desktop client's anon key.

**Domain-agnostic variables** (all in `.env`; no domain is baked into any file):

| Variable | Meaning | Example |
|---|---|---|
| `API_DOMAIN` | Caddy site address = DNS name pointing at the host's reserved public IP. Caddy obtains the Let's Encrypt certificate for it. | `api.caferide.example` |
| `API_EXTERNAL_URL` | Public Auth base URL: `https://<API_DOMAIN>/auth/v1`. Used in e-mail links, OAuth callback and JWT issuer. | `https://api.caferide.example/auth/v1` |
| `SUPABASE_PUBLIC_URL` | Public API origin used by clients and Storage for object URLs. | `https://api.caferide.example` |
| `SITE_URL` | Fallback redirect for auth e-mails: `caferide://auth/callback` (desktop custom protocol) or a loopback URL. | `caferide://auth/callback` |
| `ADDITIONAL_REDIRECT_URLS` | GoTrue glob allow-list, comma-separated. | `caferide://**,http://127.0.0.1:*/**,http://localhost:*/**` |

---

## 8. Oracle Always Free provisioning

Always Free Ampere A1 allowance: **4 OCPU / 24 GB RAM total** (arm64). A comfortable CafeRide v1 shape is **2 OCPU / 12 GB** (or 4 OCPU / 24 GB if you want headroom); the database, GoTrue, PostgREST, Storage and Caddy fit easily in 4 GB.

1. **Region:** choose a North American home region when creating the tenancy (Always Free compute can only be created in the home region). Ampere A1 capacity varies by region/AD; if you see "Out of host capacity", retry in another availability domain or at a different time.
2. **Compute instance:** Ampere A1.Flex, 2–4 OCPU, 12–24 GB, Ubuntu 22.04 or 24.04 aarch64. Boot volume 50–100 GB (Always Free includes 200 GB block storage total; add a block volume if you want backups/dumps on a separate disk).
3. **Networking:** create/reserve a **public IPv4 address** and attach it to the instance (keeps the same IP across stops/restarts; required for DNS and the `.sslip.io` option). In the VCN Security List / NSG allow inbound **TCP 80, TCP 443, UDP 443** from `0.0.0.0/0`, and **TCP 22** only from your own IP/VPN. Everything else default-deny.
4. **Host firewall (Ubuntu images ship with restrictive iptables):** Oracle's Ubuntu images already have iptables rules; also enable UFW for clarity and persistence:
   ```bash
   sudo ufw default deny incoming
   sudo ufw default allow outgoing
   sudo ufw allow 22/tcp comment 'ssh'
   sudo ufw allow 80/tcp comment 'http acme + redirect'
   sudo ufw allow 443/tcp comment 'https'
   sudo ufw allow 443/udp comment 'http/3'
   sudo ufw enable
   ```
   (If you use the image's default iptables rules instead, add 80/443 there too and persist them; never open 5432/54321/54323.)
5. **Docker Engine + Compose plugin (arm64, official repo):**
   ```bash
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER && newgrp docker
   docker compose version
   ```
6. **Swap (optional, recommended for 12 GB or less):** e.g. 2 GB `/swapfile` (`fallocate -l 2G /swapfile && chmod 600 && mkswap && swapon`, add to `/etc/fstab`).
7. **SSH hardening (recommended):** key-only login, disable password auth and root login, optionally fail2ban/rate limiting on 22.
8. **Never expose:** Postgres 5432, PostgREST 3000, GoTrue 9999, Storage 5000, Caddy admin, or any Studio. The compose file publishes only Caddy's 80/443.
9. **Idle reclamation caveat:** Oracle may reclaim idle Always Free compute instances (low CPU/network/utilisation for 7 days) and idle Ampere capacity. Upgrading the account to Pay As You Go (while staying within Always Free limits) is a common way to avoid idle reclamation; otherwise keep the instance monitored and snapshot/backup (see §12). Verify current Oracle Always Free terms before relying on them.
10. **Cloudflare DNS (optional):** create an `A` record `api` → reserved public IP. Use **DNS only (grey cloud)** for the API hostname so Caddy can complete ACME HTTP-01/TLS-ALPN directly (orange-cloud proxying can be added later with Full (strict) TLS if desired).

### 8.1 No real domain yet? Deploy later or use a temporary hostname

The scaffold is domain-agnostic: nothing needs to change in code or compose files. You can either:

- **Wait for the domain** — provision the Oracle host now (or later) and only run `docker compose up` once DNS exists. Nothing in the schema/RLS work depends on the domain.
- **Try the Oracle host earlier with `<public-ip>.sslip.io`** — `sslip.io` resolves any embedded IPv4 to that IP (e.g. `203.0.113.10.sslip.io` → `203.0.113.10`), so no DNS setup is needed. Let's Encrypt issues a normal certificate for it through Caddy's automatic HTTPS. In `.env`:
  ```dotenv
  API_DOMAIN=203.0.113.10.sslip.io
  API_EXTERNAL_URL=https://203.0.113.10.sslip.io/auth/v1
  SUPABASE_PUBLIC_URL=https://203.0.113.10.sslip.io
  ```
  Then `docker compose up -d`. Treat this strictly as a temporary test host: Google OAuth / Resend sender domains / client configs will point at the temporary name.
- **When the real domain arrives:** create the DNS record, update the three URL variables in `.env` (and `SMTP_ADMIN_EMAIL`/Resend domain if needed), `docker compose up -d` (recreates auth/rest/storage/caddy with the new URLs and certificate), then update the Google OAuth authorized redirect URI to `https://<real-domain>/auth/v1/callback` (and Apple later), verify the Resend sending domain, and update the desktop app's cloud URL/keys. Existing user accounts, passwords and data are unaffected; only the base URL changes (existing sessions remain valid because the JWT issuer change does not invalidate HS256 tokens verified with the same secret, but clients will need the new URL).

---

## 9. Deploying the stack on the host

```bash
# as a non-root user with docker access
sudo mkdir -p /opt/caferide && sudo chown "$USER":"$USER" /opt/caferide
git clone <repo-url> /opt/caferide        # or rsync the repo checkout
cd /opt/caferide/infra/supabase
./scripts/generate-secrets.sh --write
nano .env                                 # domain/URLs + Resend SMTP (see §10)
docker compose up -d --wait
docker compose ps                         # db, auth, rest, storage healthy; caddy running
```

Apply migrations (§6) and run the RLS suite. Verify from your laptop:

```bash
curl -fsS https://<API_DOMAIN>/healthz                         # ok
curl -fsS https://<API_DOMAIN>/auth/v1/health                  # GoTrue health JSON
curl -fsS https://<API_DOMAIN>/rest/v1/ -H "apikey: $ANON_KEY" | head -c 200
```

If Caddy cannot obtain a certificate, check that DNS resolves to the reserved IP, ports 80/443 are reachable from the internet (Oracle Security List + UFW), and `docker compose logs caddy`.

**Updating:** bump pinned image tags in `docker-compose.yml` after testing locally (`docker compose pull && docker compose up -d --wait`), during a small maintenance window. Read Supabase security advisories and pin deliberately; keep the Postgres major version aligned with `supabase/config.toml` (`major_version = 17`). Take a backup before upgrades. Postgres major upgrades require dump/restore (or the upstream image's upgrade procedure) — not an in-place tag change.

---

## 10. Auth, e-mail (Resend) & OAuth

**GoTrue environment (set from `.env` in `docker-compose.yml`):** `GOTRUE_SITE_URL`, `GOTRUE_URI_ALLOW_LIST`, `GOTRUE_MAILER_AUTOCONFIRM=false` (users must confirm e-mail; magic links work), `GOTRUE_SMTP_*`, `GOTRUE_MAILER_URLPATHS_*` = `/auth/v1/verify`. Password policy is min 8 chars with lower + upper + digits; refresh-token rotation is on; anonymous/phone sign-ins are disabled.

**Resend setup**
1. Create a Resend account, add and verify your sending domain (SPF/DKIM DNS records as Resend instructs).
2. Create an API key (`re_…`).
3. In `.env`:
   ```dotenv
   SMTP_HOST=smtp.resend.com
   SMTP_PORT=465
   SMTP_USER=resend
   SMTP_PASS=re_your_api_key
   SMTP_ADMIN_EMAIL=no-reply@your-verified-domain
   SMTP_SENDER_NAME=CafeRide
   ENABLE_EMAIL_AUTOCONFIRM=false
   ```
4. `docker compose up -d` (recreates `auth`). Test signup, magic link (`/auth/v1/otp`) and password reset from the desktop flow; links redirect to the allow-listed `caferide://auth/callback` / loopback URLs.

Local development never uses Resend: GoTrue sends to the Mailpit inbox on `http://127.0.0.1:54324`.

**Google OAuth** (enable when credentials exist): in Google Cloud create an OAuth 2.0 Web client with authorized redirect URI `https://<API_DOMAIN>/auth/v1/callback` (update it whenever the domain changes). Set `GOOGLE_ENABLED=true`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` in `.env`, `docker compose up -d`. **Apple Sign In** is future scope: `APPLE_ENABLED`, `APPLE_CLIENT_ID` (Services ID), `APPLE_CLIENT_SECRET` with the same callback URL pattern.

---

## 11. How the desktop app will connect later (not wired yet)

No application code is changed in this step. When integration starts, keep cloud endpoint/keys in one env/config layer in Electron main:

- Local: `SUPABASE_URL=http://127.0.0.1:54321`, anon key from `npx supabase@latest status` (CLI-generated demo key), e-mail inbox at `http://127.0.0.1:54324`.
- Production: `SUPABASE_URL=https://<API_DOMAIN>`, `SUPABASE_ANON_KEY=<ANON_KEY from .env>`. **Only the anon key ships.** Service-role operations (Strava token exchange/upload worker, account deletion, snapshot jobs) run server-side/Edge Functions with `SERVICE_ROLE_KEY`.
- Refresh tokens stay in Electron main + OS keychain (`safeStorage`); access tokens in memory; renderer never sees tokens.
- Auth flows use the allow-listed redirects (`caferide://auth/callback` or loopback `http://127.0.0.1:<port>/callback`).
- Data access: RLS tables directly for own profile/gear/activities/streams (`upsert` activities on UUID conflict for idempotent uploads); RPCs for everything social (`get_profile`, `send_friend_request`, `respond_friend_request`, `remove_friend`, `block_user`, `unblock_user`, `list_friends`, `list_friend_requests`, `friend_leaderboard`, `set_default_gear`, `list_external_connections`).
- Postgres sessions run in UTC; weekly/monthly leaderboard boundaries are Monday/1st 00:00 UTC (display in local time in the UI).

---

## 12. Backups, off-box copies & restore

`infra/supabase/scripts/backup.sh` (run as root via systemd/cron; reads `.env`, or `BACKUP_ENV_FILE=/path`):

1. `pg_dump -U supabase_admin -d "$POSTGRES_DB" -Fc` of the **entire** database (auth users, storage metadata, CafeRide schema/RLS/RPCs) and verifies it with `pg_restore --list` before rotating anything.
2. Archives the `storage-data` Docker volume with busybox `tar` from the storage image.
3. Optional encryption (set at most one): `BACKUP_AGE_RECIPIENT` (age), `BACKUP_GPG_RECIPIENT` (gpg), `BACKUP_OPENSSL_PASSPHRASE_FILE` (openssl AES-256-CBC, PBKDF2 600k iterations). If encryption is configured but the tool/key is missing the script fails instead of silently leaving plaintext.
4. Writes `daily/caferide-db-<UTC>.dump[.ext]` and `daily/caferide-storage-<UTC>.tar.gz[.ext]` (mode 600). Hardlinks the set into `weekly/` on Sundays and `monthly/` on the 1st. Prunes files older than `BACKUP_RETENTION_DAYS` (14), `BACKUP_RETENTION_WEEKS × 7` (56) and `BACKUP_RETENTION_MONTHS × 31` (186).
5. If `RCLONE_REMOTE` and/or `AWS_CLI_BUCKET` is set, syncs `daily/`, `weekly/` and `monthly/` to Cloudflare R2 (mirroring local retention). Without a target it logs a warning — configure off-box copies before launch.

**Cloudflare R2** (free tier 10 GB; encrypted dumps of a 1,000-user database are far below that):
1. Create a bucket, e.g. `caferide-backups`, and an R2 API token (Object Read & Write, scoped to the bucket).
2. With rclone: `rclone config` → new remote `r2`, storage `s3`, provider `Cloudflare`, endpoint `https://<account-id>.r2.cloudflarestorage.com`, access key id/secret. Set `RCLONE_REMOTE=r2:caferide-backups` in `.env` and install `rclone` on the host.
   Alternatively with the AWS CLI: `AWS_CLI_BUCKET=s3://caferide-backups`, `AWS_ENDPOINT_URL=https://<account-id>.r2.cloudflarestorage.com`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` in the service/cron environment.
3. Encryption key handling: with age, generate `age-keygen -o ~/caferide-backup.key` **off the server**, put only the public key (`age1…`) in `BACKUP_AGE_RECIPIENT`, and keep the private key offline (plus a second offline copy). A backup you cannot decrypt because the key was lost is not a backup.

**Schedule:** install the systemd timer (adjust `/opt/caferide` if needed):
```bash
sudo cp systemd/caferide-backup.service systemd/caferide-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now caferide-backup.timer
sudo systemctl start caferide-backup.service && journalctl -u caferide-backup.service -n 40
```
Cron alternative: `30 3 * * * /opt/caferide/infra/supabase/scripts/backup.sh >> /var/log/caferide-backup.log 2>&1`.

**Restore** (`scripts/restore.sh <db-dump> [storage-archive]`, destructive, asks for confirmation unless `RESTORE_YES=1`):
- Suffix-driven decryption: `.age` (`BACKUP_AGE_IDENTITY`), `.gpg`, `.enc` (`BACKUP_OPENSSL_PASSPHRASE_FILE`); plain files are copied.
- Stops `caddy`, `storage`, `rest`, `auth` (keeps `db` running), runs `pg_restore -U supabase_admin --clean --if-exists --single-transaction --exit-on-error` (any error rolls the whole restore back), replaces the `storage-data` volume contents from the archive, then `docker compose up -d --wait`.
- Example: `BACKUP_AGE_IDENTITY=/root/caferide-backup.key scripts/restore.sh /var/backups/caferide/daily/caferide-db-<ts>.dump.age /var/backups/caferide/daily/caferide-storage-<ts>.tar.gz.age`
- After restoring, run the RLS suite (§6) and smoke-test sign-in + history.
- **Restore drill:** run the procedure end-to-end before launch (fresh backup → restore on the host or a scratch copy → verify). A backup that has never been restored is not a backup.

---

## 13. Security checklist

- [ ] Only 80/443 (+ restricted SSH) open in Oracle Security List/NSG and on the host.
- [ ] `.env` is mode 600, never committed; `SERVICE_ROLE_KEY` never ships in Electron or renderer code.
- [ ] `ENABLE_EMAIL_AUTOCONFIRM=false`; Resend domain verified; SMTP credentials scoped.
- [ ] RLS suite (`supabase/tests/rls_test.sql`) passes after every migration.
- [ ] `GOTRUE_DISABLE_SIGNUP` set deliberately; password policy, refresh-token rotation enabled.
- [ ] HTTPS only; Caddy auto-renews certificates; check expiry/accessibility with an external uptime monitor (e.g. Better Stack/Uptime Kuma hitting `/healthz` and `/auth/v1/health`).
- [ ] Nightly encrypted backups reach R2/B2 (`rclone`/`aws` exit status monitored — the script exits non-zero on failure); restore drill done.
- [ ] Token-bearing and queue tables (`external_connections`, `external_sync_jobs`, `leaderboard_snapshots`) have no anon/authenticated grants; verify with `has_table_privilege()` after restores.
- [ ] Docker log rotation configured (10 MB × 3 per service in compose); monitor disk usage; pin image tags and plan monthly security updates.
- [ ] Rate limiting: GoTrue has built-in auth rate limits; consider Caddy rate limiting/reverse-proxy throttling for `/auth/v1/*` once traffic grows.
- [ ] Strava/TrainingPeaks tokens are encrypted with an app-level key by a service-role worker before being stored; renderer never receives them (future work).
- [ ] Account deletion/export path (service-role worker) before launch; deleting `auth.users` cascades to every owned row.

---

## 14. Moving to managed Supabase later

The schema, RLS, RPCs and client API usage are plain Supabase SQL/client patterns, so migration stays straightforward:

1. Create a managed Supabase project (Postgres 17 to match local/production), link the CLI, and replay `supabase/migrations/*.sql` (`supabase db push`).
2. Dump self-hosted `auth`, `public` and `storage` schemas/roles as appropriate and restore into the managed project (row-count checks; auth users must keep their `id`/`encrypted_password` hashes so passwords keep working).
3. Sync Storage buckets/objects (rclone/S3 or Supabase CLI storage tooling); DB rows store object keys, not absolute URLs.
4. Move service-role workers/Edge Functions; update secrets (`SERVICE_ROLE_KEY`, Strava keys, token-encryption key).
5. Short write-freeze window → final dump/restore → switch the desktop config from `https://<API_DOMAIN>` to the managed project URL + anon/publishable key → smoke-test login, history, leaderboard, Strava upload. Keep the self-hosted stack running for rollback for 2–4 weeks.
6. Update OAuth redirect URIs to the managed callback URLs and Resend SMTP settings; JWT keys change (users may need to sign in once).

---

## 15. Verification status (2026-12-26)

**Executed on this dev Mac (macOS arm64, Docker Desktop 29.10.2 linux/aarch64, Compose v5.8.1, Node 22.23.4, Supabase CLI 3.8.0 via `npx`)**

| Check | Result |
|---|---|
| `npx supabase@latest start` with `supabase/config.toml` (project `caferide`) | Started db, auth, rest, storage, kong, studio, mailpit, pg-meta; realtime/edge/analytics skipped as configured. |
| `npx supabase@latest db reset` | Applied `0001_init.sql`, `0002_rls.sql`, `0003_rpcs.sql`, then `seed.sql` with no errors. |
| `supabase/tests/rls_test.sql` (as `postgres` via `docker exec … psql`) | **269/269 assertions passed**; also passed against a non-empty database. |
| HTTP smoke through local Kong (`/auth/v1`, `/rest/v1`, Mailpit API) | Signup (password session), auto-profile, PATCH profile, gear default uniqueness, activity insert + UUID upsert, RLS denials, token-table denial, friend request/accept via RPCs, reduced profile projection, leaderboard values, block, magic-link e-mail captured in Mailpit — all passed. |
| `docker compose up -d --wait` for `infra/supabase/docker-compose.yml` (test `.env`, HTTP on `http://localhost:18080`) | db, auth, rest, storage healthy; caddy running; all 5 images pulled for arm64. |
| Production compose + migrations + `rls_test.sql` | **269/269 assertions passed** on the closed-by-default privilege bootstrap. |
| HTTP smoke through Caddy (auth, rest, storage, healthz, 404 root) | 36/36 checks passed, including Storage bucket creation, object upload, signed URL download via `/storage/v1` prefix (`X-Forwarded-Prefix`) and a denied cross-user download. |
| `scripts/backup.sh` (openssl-encrypted, no off-box target) | Dump verified with `pg_restore --list`; storage volume archive created; both encrypted to `.enc`; rotation dirs populated; exit 0. |
| `scripts/restore.sh` (encrypted `.enc` archives) | Marker user inserted after backup disappeared; users/profiles/activities counts restored; `storage-data` object restored; pre-backup user password sign-in succeeded; public table ACLs identical to a fresh install (no anon grants); RLS suite 269/269 and HTTP smoke 36/36 passed after restore. |
| `bash -n` on all three scripts; YAML parse of compose; `docker compose config --quiet` | Passed. `generate-secrets.sh --write` verified (JWT keys worked against GoTrue/PostgREST/Storage). |

After the final `CafeRide` naming pass (`project_id = "caferide"`, `caferide-supabase`) the same checks were re-run on fresh stacks with identical results.

**Not executed / limitations**
- **No Oracle Cloud deployment:** no Ampere A1 instance, Oracle networking/firewall, reserved IP, or block volume was provisioned or tested. Everything ran on Docker Desktop's arm64 Linux VM, not Oracle hardware.
- **No real Let's Encrypt/domain test:** Caddy was exercised over plain HTTP (`API_DOMAIN=http://localhost:…`); automatic HTTPS with a public DNS name and a real or `.sslip.io` hostname was not run.
- **No real SMTP delivery:** Resend was not configured; the production compose was tested with `ENABLE_EMAIL_AUTOCONFIRM=true` and a dummy SMTP host. Confirmation e-mails and magic links were only verified against local Mailpit (CLI stack).
- **Google/Apple OAuth not tested** (disabled placeholders; no credentials).
- **Off-box backup upload not tested:** `rclone`, AWS CLI, `age` and `gpg` are not installed on the dev Mac; only the OpenSSL encryption path and local rotation were executed. Cloudflare R2 credentials/bucket were not exercised.
- **systemd units and cron** were not installed/executed (macOS host); scripts were syntax-checked and run directly.
- **Not deployed at all:** Studio (local only), Realtime, Edge Functions, pooler, imgproxy, storage buckets/policies, Strava worker. Supabase CLI v2.x was not tested with this `config.toml`.
- **Data-layer scale:** leaderboard aggregation was tested with fixture data only (not at 1,000-user scale).

---

## 16. Open questions / follow-ups

1. **Real domain:** pending purchase; keep using `api.caferide.example` placeholders locally and decide later whether to try `<ip>.sslip.io` before the domain exists (§8.1).
2. **Oracle shape & region:** 2 OCPU/12 GB vs 4 OCPU/24 GB, and whether to move the account to Pay As You Go to reduce idle-reclamation risk.
3. **Avatar/stream storage policies:** bucket names and `storage.objects` RLS policies need to be defined with the Bike Locker avatar and raw-stream features (not in this step).
4. **Strava worker runtime:** Edge Functions (adds `functions` + Deno runtime, currently omitted) vs a small always-on worker container; `external_connections`/`external_sync_jobs` are ready either way.
5. **Rate limiting / WAF:** GoTrue built-in limits may suffice for launch; consider Caddy rate limiting or Cloudflare proxying later.
6. **Admin access without Studio:** for now use `docker compose exec db psql` over SSH; a future admin Studio could be run temporarily on localhost via an SSH tunnel rather than published.
7. **Monitoring & alerting:** pick the uptime monitor and log/disk alerting; verify backup job success from the off-box target.
