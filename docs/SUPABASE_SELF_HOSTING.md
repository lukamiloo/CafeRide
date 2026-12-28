# Self-Hosted Supabase — Local Docker, Schema/RLS & Oracle Always Free Runbook

> **Status:** Step 2 scaffold complete and validated locally with Docker; **Step 4 desktop auth foundation, Step 5 cloud ride sync, Step 6 cloud gear sync, Step 7 rider profile + appearance sync, Step 8 Friends + leaderboards/privacy and Step 9 Strava upload-only integration wired** to the local stack (email/password, magic link, Google gated/configurable, encrypted main-process session, Bike Locker Account tab; owner-only `activities` upload with retry queue and paginated download/merge into local SQLite, sync status/Sync now in History and Account; owner-only `gear` CRUD/default via `set_default_gear`, gear upload/download/merge before rides, ride `gear_id` linking/backfill, mileage snapshots and Gear tab sync strip; owner-scoped `profiles` UPDATE + own-row SELECT for rider details/appearance with guest claim, LWW merge, retry/backoff and Appearance tab/live game+HUD colours; Friends screen with requests/accept/decline/remove/block/unblock, friends-only leaderboards with opt-out/privacy and account-scoped SQLite cache over the social RPCs, plus additive migration `0004_social_blocks.sql`; post-ride Strava Upload/Skip prompt gated on an active connection, Account connect/status/disconnect/retry UI, History upload status, main-process service + local SQLite `external_uploads` v6, and a server-side Edge Function scaffold `supabase/functions/strava-*` reusing the existing external-connection tables via `list_external_connections()` + RLS). **Step 9 Edge Functions are scaffold-only and not provisioned locally or in the production compose stack; real Strava credentials/network were not live-verified. Not yet deployed to Oracle** (no Oracle host provisioned; no real domain yet).
> **Scope:** cloud foundation (Postgres schema + RLS + RPCs, local Supabase CLI config, self-hosted production compose for Oracle Always Free arm64, backups, runbook) plus the desktop auth, cloud ride sync and cloud gear sync integration described in §4.1, §10–§11 and §15.
> **Related:** `docs/ACCOUNTS_AND_BIKE_LOCKER.md` (agreed architecture; Steps 4–7 auth, ride, gear and profile/appearance sync progress); [`plans/SUPABASE_ACCOUNTS_HOSTING.md`](plans/SUPABASE_ACCOUNTS_HOSTING.md) (hosting cost/reliability comparison and recommendation).

---

## 1. What is in the repo

| Path | Purpose |
|---|---|
| `supabase/config.toml` | Local Supabase CLI config (`project_id = "caferide"`): email/password + magic links, local e-mail inbox, Google/Apple disabled placeholders, `caferide://` + loopback redirects, Postgres 17. |
| `supabase/migrations/0001_init.sql` | Tables, constraints, indexes, `updated_at`/immutability/ownership triggers, auto-profile trigger on `auth.users`. |
| `supabase/migrations/0002_rls.sql` | Visibility helper functions, RLS enable + policies for every table, explicit table/function grants and revokes. |
| `supabase/migrations/0003_rpcs.sql` | Social/leaderboard/profile/external-connection RPCs, `set_default_gear`, function grants. |
| `supabase/migrations/0004_social_blocks.sql` | Additive Step 8 social helpers: `list_friends()` with `friendship_id` (extra column, re-granted) and `list_blocked_users()` (caller's own blocks, safe profile projection), authenticated-only grants. |
| `supabase/functions/` | Step 9 Strava Edge Function scaffold (`strava-connect`, `strava-upload`, `strava-disconnect`, `strava-worker`, `_shared/strava-core.ts`, `_shared/strava-worker.ts`, `_shared/supabase-store.ts`, README) — server-side token exchange/encryption/refresh, summary upload, disconnect and retry worker. Not deployed/provisioned by the local CLI config (`[edge_runtime] enabled = false`) or production compose. |
| `supabase/seed.sql` | Intentionally a no-op (profiles come from the `auth.users` trigger). |
| `supabase/tests/rls_test.sql` | Plain-SQL RLS/RPC regression suite (276 assertions, runs in a rolled-back transaction). |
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

Not deployed in production (on purpose): Studio, Realtime, Edge Functions (the Step 9 Strava functions are a deployable scaffold only), connection pooler, log analytics, imgproxy. Local dev disables realtime/edge/analytics in `config.toml` to keep the stack light; Studio stays on for local inspection.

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
- Redirect allow-list: `site_url = "http://127.0.0.1:5173"` (GoTrue always permits loopback `http://127.0.0.1:<any port>/…` for loopback hosts), plus explicit `http://127.0.0.1:*/**`, `http://localhost:*/**`, and the reserved `caferide://auth/callback` / `caferide://**` entries. The desktop app uses an ephemeral loopback URL (`http://127.0.0.1:<port>/callback`) and PKCE; `caferide://` is not handled by the app yet. `config.toml` edits only apply after `npx supabase@latest stop && npx supabase@latest start`.
- Google/Apple are disabled placeholders. Local Google setup is described in §4.1.

### 4.1 Desktop auth wiring (Step 4)

**Launch with local accounts.** Keep `WITH_SUPABASE=1` simple and predictable — it never starts or changes the Supabase stack:

```bash
npx supabase@latest start          # once; Docker Desktop must be running
WITH_SUPABASE=1 ./scripts/dev.sh   # normal dev launch + local account server for the desktop app
```

`scripts/supabase-local-env.mjs` runs `npx --yes supabase@latest status -o json` (prepending `/Applications/Docker.app/Contents/Resources/bin` when `docker` is not on `PATH`), reads `API_URL` + `ANON_KEY` (falling back to `PUBLISHABLE_KEY`), prints `export` lines that `dev.sh` evaluates without echoing them, and refuses missing config, non-http(s) URLs or `sb_secret_…` keys. If the stack is not running it exits with instructions instead of half-launching. `WITH_SUPABASE` only accepts `1` (or unset/`0` for local-only). Without the flag the app runs local-only and the Account tab explains that accounts aren't configured. Manual launch:

```bash
export CAFERIDE_SUPABASE_URL=http://127.0.0.1:54321
export CAFERIDE_SUPABASE_ANON_KEY="$(npx supabase@latest status -o json | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).ANON_KEY))')"
# optional: export CAFERIDE_SUPABASE_GOOGLE_ENABLED=1  CAFERIDE_SUPABASE_REDIRECT_URL=http://127.0.0.1:43117/callback
./scripts/dev.sh
```

**Desktop environment variables (Electron main only; never renderer code).**

| Variable | Meaning |
|---|---|
| `CAFERIDE_SUPABASE_URL` | Account server origin. Must be `https://…` or loopback `http://127.0.0.1:…` / `http://localhost:…`; credentials, paths, queries and remote plain-http are rejected. |
| `CAFERIDE_SUPABASE_ANON_KEY` | Publishable `sb_publishable_…` key or legacy anon JWT (payload `role: "anon"`). `sb_secret_…` and `service_role` JWTs are rejected so a service key can never ship in a build. |
| `CAFERIDE_SUPABASE_GOOGLE_ENABLED` | `1`/`true` shows and enables **Continue with Google**. Must match the server's Google provider state (GoTrue stays the authority). Off by default → button disabled with a visible hint. |
| `CAFERIDE_SUPABASE_REDIRECT_URL` | Optional pinned loopback callback, e.g. `http://127.0.0.1:43117/callback`; must be plain `http://` on `127.0.0.1`/`localhost` (no query/hash). Default: ephemeral port + `/callback`. Anything else is ignored in favor of the default. |
| `CAFERIDE_AUTH_SESSION_FILE` | Overrides the encrypted session file path (tests/E2E). Default `~/.caferide/auth-session.enc`. |
| `CAFERIDE_STRAVA_CLIENT_ID` | Public Strava API application id (numeric). Enables Strava upload UI in Bike Locker → Account when cloud accounts are also configured; no client secret or token key ever ships. Absent/invalid keeps Strava local-only/unavailable. |
| `CAFERIDE_STRAVA_REDIRECT_URL` | Optional pinned loopback Strava OAuth callback (`http://127.0.0.1:<port>/<path>`); default ephemeral loopback `/callback`. Must match the Strava API app allow-list or server `STRAVA_REDIRECT_URI`. |
| `CAFERIDE_APP_CONFIG_FILE` | Optional app-config JSON path override (dev/E2E or packaged test). Packaged builds otherwise read bundled `resources/app-config.json`. |
| `CAFERIDE_FEATURE_ACCOUNTS` / `CAFERIDE_FEATURE_FRIENDS` / `CAFERIDE_FEATURE_STRAVA` | Optional `1`/`0` feature switches applied after config/env credentials; friends and Strava require accounts. |

Missing/invalid config never throws: main logs a generic reason (never the URL/key) and auth state is `unavailable` (providers all off, no client or session file created).

**Packaged local-only defaults & future cloud enablement (packaging Step 4).** `clients/desktop/electron/app-config.ts` resolves one runtime config for Electron main: built-in local-only defaults → bundled `resources/app-config.json` (packaged builds) → env overrides. The shipped `clients/desktop/resources/app-config.json` sets `features: { accounts: false, friends: false, strava: false }` with null `supabaseUrl`/`supabaseAnonKey`/`stravaClientId` and `googleEnabled: false`, so the packaged beta starts local-only (existing honest Account/Friends/Strava unavailable states) while dev stays env-driven (`WITH_SUPABASE=1` unchanged). Setting `CAFERIDE_SUPABASE_URL` + `CAFERIDE_SUPABASE_ANON_KEY` via env enables accounts + friends even in a packaged build; `CAFERIDE_STRAVA_CLIENT_ID` enables Strava; explicit `CAFERIDE_FEATURE_*` flags win last. For a hosted build, edit `resources/app-config.json` with `features.accounts/friends/strava: true`, the hosted URL + **publishable/anon** key, `googleEnabled` and the public numeric `stravaClientId` (optional loopback redirect fields supported) — no service refactor. Only `classifyAnonKey`-approved keys are accepted: `service_role` JWTs, `sb_secret_…` keys, secret-shaped file fields and unrelated secret env vars are rejected/ignored with reason-code-only diagnostics. Never place `SERVICE_ROLE_KEY`, Strava client secrets or token encryption keys in app config; those stay server-side.

**Session persistence (main process only).** `@supabase/supabase-js` runs in Electron main with `flowType: "pkce"`, `persistSession: true`, `autoRefreshToken: true`, `detectSessionInUrl: false` and a custom storage adapter (`storageKey` `caferide-auth`). The whole auth storage map (session JSON incl. refresh token, PKCE verifier, flow slots) is encrypted with Electron `safeStorage` (macOS Keychain / Windows DPAPI / Linux secret store) and written atomically to `~/.caferide/auth-session.enc` (0600 file, 0700 dir). Plaintext tokens are never written; if `safeStorage` is unavailable the session stays in memory for that app run only. Corrupt/foreign ciphertext is discarded and treated as signed out. Sign-out revokes the server session best-effort, then clears local auth storage and deletes the file; it still succeeds offline. Startup restores via `getSession()` + `getUser()`: revoked/expired sessions → signed out; transient network failure keeps the cached rider signed in with a non-fatal note. The renderer only receives the projected `AuthState` (user id/email/display name/handle, own `profiles` row, providers, pending flow, safe error) — never tokens, keys or raw server errors. `safeStorage` sync methods emit Electron 45 deprecation warnings (async variants planned later); behavior was verified.

**Magic link via Mailpit (verified locally).** In Bike Locker → Account enter an email and click **Email me a magic link**. Main binds `http://127.0.0.1:<ephemeral>/callback`, calls `signInWithOtp({ email, options: { emailRedirectTo, shouldCreateUser: true } })` and shows a waiting panel (15-minute listener timeout; **Cancel** closes it). Open `http://127.0.0.1:54324` (Mailpit), open **Your sign-in link**, and click the link in any browser on this machine: GoTrue `/auth/v1/verify` redirects to the loopback callback with a one-time `code`, main exchanges it (`exchangeCodeForSession`), fetches the rider's own `profiles` row through RLS, serves a static success page and broadcasts `signed_in`. Keep the app open until the link is opened. If the loopback port is pinned via `CAFERIDE_SUPABASE_REDIRECT_URL`, that exact URL must be allow-listed.

**Google locally.** Create an OAuth 2.0 Web client with authorized redirect URI `http://127.0.0.1:54321/auth/v1/callback`, export `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`, set the `[auth.external.google]` block in `supabase/config.toml` to `enabled = true`, `client_id = "env(GOOGLE_CLIENT_ID)"`, `secret = "env(GOOGLE_CLIENT_SECRET)"`, `redirect_uri = "http://127.0.0.1:54321/auth/v1/callback"`, restart the stack (`npx supabase@latest stop && npx supabase@latest start`), then export `CAFERIDE_SUPABASE_GOOGLE_ENABLED=1` before launching (passes through `WITH_SUPABASE=1`). Main starts the same loopback listener, calls `signInWithOAuth({ provider: "google", options: { redirectTo, skipBrowserRedirect: true } })`, validates the authorize URL origin, opens the system browser with `shell.openExternal`, exchanges the callback code (5-minute timeout, provider `access_denied` → "Sign-in was cancelled."), and never fakes a session. Real Google credentials were not available, so this path is covered by unit tests with a fake client + real loopback server only.

**Strava upload (Step 9).** Desktop only needs `CAFERIDE_STRAVA_CLIENT_ID` (optional `CAFERIDE_STRAVA_REDIRECT_URL`) plus the same account server. Server-side Edge Functions need `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_TOKEN_ENCRYPTION_KEY` (≥16 chars; e.g. `openssl rand -base64 32`) — plus optional exact `STRAVA_REDIRECT_URI` and `STRAVA_WORKER_SECRET` — in their server environment only (`SUPABASE_URL`/`SUPABASE_ANON_KEY`/`SUPABASE_SERVICE_ROLE_KEY` are provided by the functions runtime). The scaffold lives in `supabase/functions/` with details in `supabase/functions/README.md`: `strava-connect` verifies the user JWT, exchanges the loopback authorization code, AES-256-GCM encrypts tokens and upserts `external_connections`; `strava-upload` verifies activity ownership, refreshes/decrypts tokens, applies visibility/idempotency and calls summary `POST /activities`; `strava-disconnect` deletes tokens and cancels jobs; `strava-worker` processes due retry jobs with the service role. Locally the CLI config keeps `[edge_runtime] enabled = false` and the production compose omits functions, so this is a tested scaffold (Node/Web Crypto unit tests + local Electron E2E via a fake HTTP functions proxy) rather than a live-verified deployment; real Strava credentials/network were not exercised. No cloud migration is needed: `external_connections`, `external_activity_links`, `external_sync_jobs` and `list_external_connections()` already exist and RLS keeps token columns service-role-only while owners read metadata/own links.

**Production parity.** Production uses `GOOGLE_ENABLED=true`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` (`infra/supabase/docker-compose.yml` maps them to `GOTRUE_EXTERNAL_GOOGLE_*`), `SITE_URL`/`ADDITIONAL_REDIRECT_URLS` as in §7/§10, and the desktop is launched with `CAFERIDE_SUPABASE_URL=https://<API_DOMAIN>` + `CAFERIDE_SUPABASE_ANON_KEY=<ANON_KEY>` (+ `CAFERIDE_SUPABASE_GOOGLE_ENABLED=1` when Google is on). `ENABLE_EMAIL_AUTOCONFIRM=false` means password sign-up returns "Check your email to confirm your account, then sign in."; the confirmation link uses the server `SITE_URL` fallback (set it to `caferide://auth/callback`, already allow-listed, or a handled loopback URL) and the rider signs in after confirming. This production confirmation/SMTP round-trip was not executed (no Resend account); locally `enable_confirmations = false` returns a session immediately.

**Run the RLS/RPC regression suite** (276 assertions; one rolled-back transaction, safe against a dev DB):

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
| `profiles` | One row per `auth.users` row. `handle` (lowercase, `^[a-z0-9_]{3,24}$`, unique on `lower(handle)`), `display_name`, `avatar_key`, `weight_kg`, `ftp_w`, `units`, `region`, `visibility` (`friends` default / `private` / `public`), `leaderboard_opt_out`, `height_cm`, `birth_year`, `max_hr`, `appearance` jsonb (versioned colour document; Step 7 syncs this via owner UPDATE), timestamps. | Owner select/insert/update only; no direct DELETE (deleting the auth user cascades). Other riders only get the reduced projection via `get_profile()` (never appearance/weight/FTP). |
| `gear` | Bike Locker bikes/shoes/trainers (`kind`, `brand`, `model`, `color` hex, `is_default`, `retired_at`, `mileage_m`, `appearance`). Partial unique index: at most one default per rider; retired gear cannot be default. | Owner CRUD only; friends never read gear rows. |
| `gear_components` | Prepared component wear tracking (`kind`, `name`, `installed_at`, `retired_at`, `mileage_m`, `service_interval_m`, `notes`). | Owner CRUD via ownership of the parent `gear` row. |
| `activities` | Ride summaries with client-generated UUID PK (idempotent upsert). Metrics nullable with non-negative/plausible range checks, `workout_id/name`, `route_id/name`, `gear_id` (`on delete set null`, must belong to the rider), `visibility` (`NULL` inherits profile default), `source` (`caferide` default / `strava`), `is_historic`, `summary_json`, timestamps. Indexes: `(user_id, started_at desc)`, `(user_id, workout_id)`, `(started_at desc)`, `(gear_id)`. | Owner CRUD. Others: SELECT only where `can_view_activity()` allows (see 5.3). |
| `activity_streams` | Prepared 1:1 raw stream metadata (`storage_key`, `format`, `sample_rate_hz`, `sample_count`, `size_bytes`, sha256 `checksum`). No upload logic. | Owner-only via ownership of the parent activity. |
| `friendships` | One row per unordered pair (`requester_id`, `addressee_id`, `status` pending/accepted/declined, `created_at`, `responded_at`). No self-friendship; canonical unique index on `(least, greatest)`; status/responded_at consistency check. | Participants SELECT only. **No direct INSERT/UPDATE/DELETE grants or policies** — every write goes through the RPCs. |
| `blocks` | Directed block `(blocker_id, blocked_id)`. | Blocker SELECT only; writes only via `block_user()` / `unblock_user()`. The blocked rider cannot see the row. |
| `external_connections` | Strava/TrainingPeaks connection metadata + `access_token_encrypted`, `refresh_token_encrypted` (AES-256-GCM ciphertext written by the Step 9 service-role Edge Function scaffold), `expires_at`, `scopes`, `status`, `last_sync_at`, `metadata`; unique `(user_id, provider)`. | RLS enabled, **no API-role policies or grants** (service_role only). Owners read non-secret metadata via `list_external_connections()`, whose return type has no token columns (used by Bike Locker → Account). |
| `external_activity_links` | Idempotent activity ↔ external upload mapping: unique `(activity_id, provider)` and `(provider, external_activity_id)`; `uploaded_at`, `status`, `last_error`. Written by the Step 9 `strava-upload` Edge Function scaffold (reconciled into desktop status via own-row SELECT). | Owners SELECT own rows only; writes are service_role only. |
| `external_sync_jobs` | Upload/delete queue: unique `(provider, activity_id, kind)`, `status` queued/running/done/failed/cancelled, `attempts`/`max_attempts`, `next_attempt_at`, `last_error`, `payload`; worker-claim index `(status, next_attempt_at)`. Used by `strava-upload`/`strava-worker` scaffold and cancelled by `strava-disconnect`. | service_role only. |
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
| `list_friends()` | Accepted friends of the caller: `friendship_id, user_id, handle, display_name, avatar_key, friends_since` (0004 adds the additive `friendship_id` column so the UI can cancel/remove a specific friendship). Friends whose profile visibility is `private` and blocked riders are omitted. |
| `list_friend_requests()` | Pending requests involving the caller with `direction` = `incoming` / `outgoing` and the other rider's safe profile fields. |
| `list_blocked_users()` | 0004 helper: the caller's own blocked riders (`user_id, handle, display_name, avatar_key, blocked_at`) with the safe profile projection; the blocked rider cannot see the row/list. Unblock via `unblock_user()`. |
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
for f in supabase/migrations/0001_init.sql supabase/migrations/0002_rls.sql supabase/migrations/0003_rpcs.sql supabase/migrations/0004_social_blocks.sql; do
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

**Step 9 (Strava) adds no migration:** upload bookkeeping reuses the existing `external_connections`, `external_activity_links`, `external_sync_jobs` tables and `list_external_connections()` RPC; keep applying migrations through `0004_social_blocks.sql` and run the RLS suite as above. The desktop-only local SQLite migration v6 (`external_uploads`) is separate and runs automatically in Electron main.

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

**Google OAuth** (enable when credentials exist): in Google Cloud create an OAuth 2.0 Web client with authorized redirect URI `https://<API_DOMAIN>/auth/v1/callback` (update it whenever the domain changes). Set `GOOGLE_ENABLED=true`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` in `.env`, `docker compose up -d` (compose maps these to `GOTRUE_EXTERNAL_GOOGLE_*`). The desktop app shows Google only when launched with `CAFERIDE_SUPABASE_GOOGLE_ENABLED=1`; otherwise the button is disabled with a hint. Local steps are in §4.1. **Apple Sign In** is future scope: `APPLE_ENABLED`, `APPLE_CLIENT_ID` (Services ID), `APPLE_CLIENT_SECRET` with the same callback URL pattern.

---

## 11. How the desktop app connects (auth wired in Step 4, cloud ride sync in Step 5, cloud gear sync in Step 6, profile + appearance sync in Step 7, Friends + leaderboards/privacy in Step 8, Strava upload in Step 9)

Auth is wired in Electron main only (`clients/desktop/electron/auth-*.ts` + `@supabase/supabase-js` in `caferide-desktop`): the Supabase client, PKCE flows, encrypted session file and profile lookup never touch the renderer bundle, which only gets the projected `AuthState` over `window.caferide.auth` (`auth:get-state`, `auth:sign-up`, `auth:sign-in-password`, `auth:sign-in-magic-link`, `auth:sign-in-google`, `auth:sign-out`, `auth:cancel-pending`, and main→renderer `auth:state-changed`). See §4.1 for local setup/security details.

Cloud ride sync (Step 5) also runs only in Electron main (`sync-service.ts`, `sync-client.ts`, `sync-mapping.ts`, `sync-runtime.ts`, `sync-contract.ts`):

- **Same authenticated client, user JWT, owner-only RLS.** `AuthService.getCloudClient()` returns the signed-in `@supabase/supabase-js` client to main's sync runtime only (null when unconfigured/signed out/disposed). Uploads call `activities.upsert([row], { onConflict: "id" })` with `user_id = auth.uid()` (RLS insert/update `user_id = auth.uid()`); downloads call `activities.select("*").eq("user_id", me).order("started_at", desc).order("id", desc).range(...)`. The explicit `user_id` filter matters because the SELECT policy also exposes friends'/public rides; sync never reads them.
- **Retries and local state.** Failures stay in local SQLite `sync_queue` with attempts/next_attempt_at and short error tags; transient failures retry with exponential backoff (15 s base, 5 attempts max) and recovered automatically by a main-process timer; manual Sync now revives failed rides. Local `activities.upload_state` moves `pending → synced` (or `failed`). Download merges by UUID into local SQLite (`origin='cloud'`, `upload_state='synced'`), never clobbering pending/failed/local-only/tombstoned/other-account rows.
- **Renderer surface (no tokens).** `window.caferide.sync` exposes `getStatus()` → `{ configured, signedIn, state, pendingCount, failedCount, pendingGearCount, failedGearCount, lastSyncedAt, lastRunAt, lastError }` (generic messages only), `syncNow()` and `onChange()`; channels `sync:get-status`, `sync:sync-now`, `sync:status-changed`. Bike Locker History shows a sync strip + Sync now and reloads when a pass completes; Account shows a Ride sync row + Sync now; Gear shows a sync strip + Sync now with gear pending/failed/offline copy.
- **Gear sync (Step 6).** Same main-process pass and authenticated client: due gear deletes/upserts run first (`gear.upsert([row], { onConflict: "id" })` always with `is_default:false`, then `rpc("set_default_gear", { p_gear_id })` when the local item is default), then own-gear download/merge (`select("*").eq("user_id", me).order("created_at", asc).order("id", asc).range(...)`) and delete reconciliation only after a complete error-free listing; ride uploads then include `gear_id` only for gear already present in cloud, best-effort `mileage_m` PATCH follows, and ride download/merge runs last. First gear upload re-queues synced rides linked to it so cloud gear links backfill idempotently; local gear/tombstones follow the same dirty/pending/failed/cloud-newer merge rules as rides. `window.caferide.gear` exposes local CRUD (`gear:list|save|remove|set-default`) validated and owner-scoped in main; `set_default_gear` is now exercised end to end. Details/limits are in `docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17 Step 6.
- **Account scope.** Local rides/gear recorded while signed in get `user_id`; guest rides and guest local-origin gear (`user_id NULL`) are claimed by the next account that signs in (claimed guest default demoted if the account already has a default). Signed-in History/list/stats/gear read only that account's rows; signed-out reads show only local-origin recordings/guest gear and hide downloaded cloud cache; cloud activity gear links and mileage counts are owner-checked locally and by `activities_guard_gear_owner` + RLS server-side. Full rules/limitations are in `docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17 Steps 5–6.

- Local: `CAFERIDE_SUPABASE_URL=http://127.0.0.1:54321`, `CAFERIDE_SUPABASE_ANON_KEY` from `npx supabase@latest status -o json` or `WITH_SUPABASE=1 ./scripts/dev.sh`; e-mail inbox at `http://127.0.0.1:54324`. Both auth and ride sync work against the same local URL/key (no extra env vars). `CAFERIDE_DB_FILE` and `CAFERIDE_AUTH_SESSION_FILE` isolate local history/session for tests.
- Production: `CAFERIDE_SUPABASE_URL=https://<API_DOMAIN>`, `CAFERIDE_SUPABASE_ANON_KEY=<ANON_KEY from .env>`. **Only the publishable/anon key is accepted.** Service-role operations (Strava token exchange/upload worker, account deletion, snapshot jobs) run server-side/Edge Functions with `SERVICE_ROLE_KEY`.
- **Packaged runtime config (packaging Step 4).** Electron main resolves one `app-config.ts` config: packaged builds read `resources/app-config.json` (shipped local-only with `features.accounts/friends/strava: false` and null Supabase/Strava values), dev stays env-driven, and env overrides (`CAFERIDE_SUPABASE_*`, `CAFERIDE_STRAVA_*`, `CAFERIDE_APP_CONFIG_FILE`, optional `CAFERIDE_FEATURE_*`) override config values in either mode. `features.accounts` gates auth/cloud sync; `features.friends` gates `SocialService` (typed `disabled` result + honest local-only Friends/Leaderboard/Privacy copy); `features.strava` gates Strava upload; friends/Strava require accounts. Service-role/secret keys are rejected/ignored with reason-code-only logs. See `docs/PACKAGING.md`.
- Refresh/access tokens stay in Electron main + OS keychain (`safeStorage`)-encrypted `~/.caferide/auth-session.enc` (memory-only if encryption is unavailable); the renderer never sees tokens, keys or raw server errors.
- Auth flows use loopback PKCE redirects (`http://127.0.0.1:<port>/callback`, ephemeral by default); `caferide://auth/callback` remains reserved for a future custom-protocol handler.
- Own profile is read with the user JWT through RLS (`profiles` select-own policy: `id, handle, display_name, avatar_key, units, visibility`); the Account tab merges it over auth user metadata and degrades gracefully if the row is missing/unavailable.
- **Profile + appearance sync (Step 7).** Same authenticated client and owner-only RLS: main-process `SyncService` runs the profile phase before gear/rides. Dirty local profile/appearance rows UPDATE `public.profiles` (`display_name, weight_kg, ftp_w, units, visibility, leaderboard_opt_out, appearance` + `handle` only when locally known) with `.eq("id", me)` and `.select("id, updated_at")`; download is `select("*").eq("id", me).maybeSingle()`. No cloud migration was needed — existing `profiles` columns, constraints, trigger and owner SELECT/UPDATE policies cover the workflow. Appearance is validated/normalized client-side (server only enforces `jsonb_typeof(appearance) = 'object'`), unknown keys/values are ignored/defaulted on read, local dirty/pending rows win until uploaded, newer cloud revisions win LWW by server `updated_at`, edited guest profiles are claimed once on sign-in, and failures retry via `sync_queue` with profile counts in `SyncStatus`. Renderer gets `window.caferide.profile` (`profile:get-state|save|changed`) with no tokens/keys; preferences mirror rider details + appearance so Settings/Home/HUD/History/Pixel Trail update live.
- **Friends + leaderboards/privacy (Step 8).** Same authenticated main-process client and RPC-only boundary: `social-service.ts` (Electron-free), `social-client.ts` (`rpc()` adapter), `social-runtime.ts` (IPC + auth forwarding) and `social-contract.ts` (projected types/validators) call `list_friends`, `list_friend_requests`, `list_blocked_users`, `send_friend_request`, `respond_friend_request`, `remove_friend`, `block_user`, `unblock_user` and `friend_leaderboard`. A new additive SQLite migration v5 caches friends/requests/blocks/leaderboards per account UUID (stale-while-revalidate; empty lists/leaderboards have timestamps; sign-out hides cache and clears UI DOM; mutations/profile uploads invalidate leaderboards). `window.caferide.social` exposes narrow typed IPC (`social:get-state|refresh|get-leaderboard|refresh-leaderboard|send-request|respond-request|remove-friend|block-user|unblock-user|changed`) with fixed messages only; no tokens/raw errors/PII, rendered never queries Supabase. Privacy controls edit visibility/leaderboard opt-out through the existing preferences + profile upload path and run a sync pass so `profiles`/leaderboard rules update immediately; `send_friend_request` errors and block/sensitive states map to fixed user messages. Cloud migration `0004_social_blocks.sql` adds `list_blocked_users()` and the backward-compatible `friendship_id` column on `list_friends()` (applied locally; see §6 for production). Details in `docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17 Step 8.
- **Strava upload-only (Step 9).** Main-process `StravaService` (`strava-service.ts`, Electron-free) + `strava-runtime.ts`/`strava-client.ts`/`strava-contract.ts`/`strava-config.ts` project connection metadata from `list_external_connections()`, own link rows via RLS and upload states over `window.caferide.strava` (`strava:get-state|refresh|connect|cancel-connect|disconnect|upload|retry|changed`); tokens, client secret and encryption key never enter Electron or the renderer. OAuth opens the system browser with random state and returns to the loopback callback; main forwards the one-time code to `strava-connect`. Local SQLite migration v6 adds account-scoped `external_uploads` (idempotent per user/activity/provider, attempts/backoff/status, pending canceled on disconnect). The Ride screen invokes the post-ride prompt only after `activities:record` succeeds and only while `configured && connected && active`; Skipped/uploaded UUIDs are not re-prompted. Edge Functions (`supabase/functions/strava-*`) are a server-side scaffold reusing existing tables with service role; local stack/production compose do not provision them yet. No cloud migration was added; RLS tests remain 276 assertions. Details/limits in `docs/ACCOUNTS_AND_BIKE_LOCKER.md` §17 Step 9 and `supabase/functions/README.md`.
- **Not wired yet (next steps):** provision/deploy + live-verify the Strava Edge Functions/worker with real credentials, activity delete/visibility sync and per-activity visibility UI, avatar storage; `get_profile` exists schema-side but friend UI relies on list RPC projections.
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
- [ ] Strava tokens are encrypted with an app-level key by the service-role Edge Function scaffold before storage and cleared on disconnect/revoked refresh; renderer never receives them. Functions are not yet deployed/live-verified with real Strava credentials; TrainingPeaks is not implemented.
- [ ] Account deletion/export path (service-role worker) before launch; deleting `auth.users` cascades to every owned row.

---

## 14. Moving to managed Supabase later

The schema, RLS, RPCs and client API usage are plain Supabase SQL/client patterns, so migration stays straightforward:

1. Create a managed Supabase project (Postgres 17 to match local/production), link the CLI, and replay `supabase/migrations/*.sql` (`supabase db push`).
2. Dump self-hosted `auth`, `public` and `storage` schemas/roles as appropriate and restore into the managed project (row-count checks; auth users must keep their `id`/`encrypted_password` hashes so passwords keep working).
3. Sync Storage buckets/objects (rclone/S3 or Supabase CLI storage tooling); DB rows store object keys, not absolute URLs.
4. Deploy the Step 9 Strava Edge Functions/worker scaffold (or an equivalent service-role worker) and update secrets (`SERVICE_ROLE_KEY`, `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_TOKEN_ENCRYPTION_KEY`, optional worker secret).
5. Short write-freeze window → final dump/restore → switch the desktop config from `https://<API_DOMAIN>` to the managed project URL + anon/publishable key → smoke-test login, history, leaderboard, Strava upload. Keep the self-hosted stack running for rollback for 2–4 weeks.
6. Update OAuth redirect URIs to the managed callback URLs and Resend SMTP settings; JWT keys change (users may need to sign in once).

---

## 15. Verification status (2026-12-27)

**Executed on this dev Mac (macOS arm64, Docker Desktop 29.10.2 linux/aarch64, Compose v5.8.1, Node 22.23.4, Supabase CLI 3.8.0 via `npx`)**

| Check | Result |
|---|---|
| `npx supabase@latest start` with `supabase/config.toml` (project `caferide`) | Started db, auth, rest, storage, kong, studio, mailpit, pg-meta; realtime/edge/analytics skipped as configured. |
| `npx supabase@latest db reset` | Applied `0001_init.sql`, `0002_rls.sql`, `0003_rpcs.sql`, `0004_social_blocks.sql`, then `seed.sql` with no errors (0004 added in Step 8; applied directly to the running local stack with PostgREST reload). |
| `supabase/tests/rls_test.sql` (as `postgres` via `docker exec … psql`) | **276/276 assertions passed** (269 + 7 Step 8 blocked-list checks); also passed against a non-empty database. |
| HTTP smoke through local Kong (`/auth/v1`, `/rest/v1`, Mailpit API) | Signup (password session), auto-profile, PATCH profile, gear default uniqueness, activity insert + UUID upsert, RLS denials, token-table denial, friend request/accept via RPCs, reduced profile projection, leaderboard values, block, magic-link e-mail captured in Mailpit — all passed. |
| `docker compose up -d --wait` for `infra/supabase/docker-compose.yml` (test `.env`, HTTP on `http://localhost:18080`) | db, auth, rest, storage healthy; caddy running; all 5 images pulled for arm64. |
| Production compose + migrations + `rls_test.sql` | **269/269 assertions passed** on the closed-by-default privilege bootstrap (run before Step 8's 0004 migration; 0004 re-grants both functions explicitly so the closed bootstrap remains covered by the same statement pattern). |
| HTTP smoke through Caddy (auth, rest, storage, healthz, 404 root) | 36/36 checks passed, including Storage bucket creation, object upload, signed URL download via `/storage/v1` prefix (`X-Forwarded-Prefix`) and a denied cross-user download. |
| `scripts/backup.sh` (openssl-encrypted, no off-box target) | Dump verified with `pg_restore --list`; storage volume archive created; both encrypted to `.enc`; rotation dirs populated; exit 0. |
| Step 5 cloud ride sync Electron E2E (Step 5, 2026-12-26; isolated temp HOME/DB/session/userData, Vite + mock backend, local stack untouched) | **73/73 checks passed**: guest ride → UI sign-up → claimed + upserted to `activities` (RLS user JWT), queue cleared, local `upload_state='synced'`; signed-in ride auto-upload + History auto-refresh; Account/History sync UI; second empty-DB device sign-in downloaded/merged 2 rides (no queue rows), History Sync now pulled a SQL-seeded cloud ride; sign-out hid cloud cache; second user saw none of the first user's rides and uploaded only their own; proxy-offline device queued a ride with `last_error='network'`/attempts 1/backoff and automatically recovered when back online (~15 s retry timer). Test users/rows removed; stack left running. |
| Step 6 Bike Locker gear sync Electron E2E (Step 6, 2026-12-27; isolated temp HOME/DB/session/userData, Vite + mock backend, local stack untouched) | **79/79 checks passed**: guest Gear tab add/edit/default/retire/reactivate/delete-confirm, guest ride inherits default gear and History shows gear name; UI sign-up claims guest gear + ride and uploads gear/default/mileage/ride `gear_id` to `gear`/`activities`; signed-in Gear sync strip + Sync now; signed-in gear auto-upload, `set_default_gear` switch and cloud delete propagation; second empty-DB device downloads gear + ride cache (origin cloud, no queue rows), resolves default/mileage/History gear name, records a ride linked to the downloaded default and uploads it with `gear_id` + mileage snapshot; Device A picks up the new ride/mileage; sign-out hides cache; user B sees none of A's gear/rides and uploads only own rows; RLS checks with user B JWT deny reading/mutating A gear/rides and cross-owner activity `gear_id`; 390px layout clean, no console errors. Test users/rows removed (users/gear/activities/profiles 0); stack left running. |
| Step 7 rider profile + appearance sync Electron E2E (Step 7, 2026-12-27; isolated temp HOME/DB/session/userData per device, Vite preview + mock backend, local stack untouched) | Passed: guest Rider/Appearance edits incl. invalid-hex rejection + guest SQLite/localStorage persistence + Settings sync; custom colours in Pixel Trail, game-mode workout canvas and HUD Cade cam; UI sign-up claimed edited guest profile and uploaded rider fields + appearance to `profiles` (SQL verified, queue cleared); signed-in edits auto-uploaded and refreshed Account name/pill; second empty-DB device sign-in hydrated prefs + Rider/Appearance UI from cloud (`origin='cloud'`, no queue), edited and uploaded; Device A Sync now picked up Device B's newer revised profile/appearance (LWW, live UI update); sign-out restored guest snapshots locally with cloud data hidden; new user C isolated (own pristine profile, RLS GET/PATCH of A denied/no-op, A unchanged); 390px layout no overflow, reduced-motion transitions off, preview colours verified, console clean in profile/appearance/Free Ride/HUD flows. Test users/rows removed; stack left running. Existing mock game-workout trainer-control server-error log observed when starting a mock workout. |
| Step 8 Friends + leaderboards/privacy Electron E2E (Step 8, 2026-12-27; isolated temp HOME/DB/session/workouts/userData per device, Vite dev :5173, mock backend :9002, CDP :9333–9335; local stack untouched) | **54/54 checks passed** across three accounts/devices: handle validation/unknown/self/case-insensitive send/cancel, B accept + A refresh, C decline/accept; C visibility Public/Private/Friends verified via SQL + non-friend B `get_profile`/activity RLS checks; weekly/monthly/all-time leaderboards for distance/time/elevation/TSS/rides with private-ride exclusion and unit-aware metric→imperial→metric; C opt-in/opt-out exclusion and A own opt-out notice/self-removal; block/unblock (server friendship removed, profiles hidden both ways, blocked request error, unblock not restoring friendship); remove friend + other-device refresh; 390px no-overflow screenshots inspected for all three tabs; reduced motion disables panel/tab/button/spinner motion; sign-out clears social DOM and same-device C sign-in hides A's cached social data; renderer console clean. Test users/rows removed (e2e activities/users 0); stack left running. |
| Step 9 Strava upload-only Electron E2E (Step 9, 2026-12-27; isolated temp HOME/DB/session/workouts/userData, Vite preview + mock backend + fake local `/functions/v1/strava-*` HTTP proxy writing real connection/link/job rows via service role; local stack untouched) | **39/39 checks passed**: signed-out Account hides Strava card; sign-up shows Not connected/Connect; disconnected ride saves + syncs with no prompt; seeded connection appears Connected via `list_external_connections`; connected natural workout finish prompts Skip/Upload, Skip keeps overlay and doesn't upload; Free Ride End & Save prompts after leaving with `completed:false`; natural Free Ride finish (synthetic rAF pump) prompts above overlay (z-index 120), Upload calls fake function with the saved UUID after cloud sync, shows Uploaded/Done and writes `external_activity_links`; repeat upload idempotent; Loop forever End & Save same UUID no duplicate prompt; History per-ride uploaded/not-uploaded rows; Account upload summary; 390px no overflow screenshot inspected; reduced motion transitions off; second account isolated from first account's connection/rides; sign back in restores status, Disconnect calls function/deletes row, upload history retained; console clean; no tokens in projected state. Test users/rows removed; stack left running. (Edge Functions themselves were not run locally — fake proxy only; real Strava network/credentials not exercised.) |
| `scripts/restore.sh` (encrypted `.enc` archives) | Marker user inserted after backup disappeared; users/profiles/activities counts restored; `storage-data` object restored; pre-backup user password sign-in succeeded; public table ACLs identical to a fresh install (no anon grants); RLS suite 269/269 (pre-Step 8; now 276) and HTTP smoke 36/36 passed after restore. |
| `bash -n` on all three scripts; YAML parse of compose; `docker compose config --quiet` | Passed. `generate-secrets.sh --write` verified (JWT keys worked against GoTrue/PostgREST/Storage). |

After the final `CafeRide` naming pass (`project_id = "caferide"`, `caferide-supabase`) the same checks were re-run on fresh stacks with identical results.

**Step 4 desktop auth verification (2026-12-26, local CLI stack on 127.0.0.1:54321, isolated temp HOME / DB / session file / userData):**

| Check | Result |
|---|---|
| Desktop + renderer builds/typecheck/tests | `npx tsc --noEmit`, full `npm test` (61 files / 771 tests incl. 7 new auth/account suites), `npm run build`, desktop `npm run build`, `npm run protocol:check` — all passed. |
| Electron E2E, unconfigured build (env absent) | Account tab shows "Cloud accounts aren't configured in this build" + local-mode copy; pill stays "Local · signed out"; History/Rider keep working; no session file; renderer console clean. |
| Electron E2E, configured with local Supabase (`WITH_SUPABASE` helper output) | Empty-submit inline validation; wrong password → "Email or password is incorrect."; Create account (display name "E2E Rider") → signed-in view with name, generated `@handle`, email, initials, "Loaded from the cloud", "Signed in" chip + header pill; `profiles` row auto-created by trigger and verified in Postgres; Google disabled with hint; 81 checks passed. |
| Encrypted session + persistence | `auth-session.enc` created with mode 0600, versioned ciphertext containing no email/name/JWT/token strings; renderer reload keeps signed-in state; **full Electron restart** restores + validates the session via `safeStorage`; sign-out deletes the file and revokes the DB session (`auth.sessions` 0 rows); password sign-in afterwards restores rider + profile. |
| Magic link end-to-end | UI sends link → Mailpit (54324) receives "Your sign-in link" → opening the GoTrue verify URL in a browser redirects to the app's loopback callback → success HTML page ("You're signed in") → app switches to signed-in with auto-created cloud profile; pending state locks the form; Cancel unlocks and closes the listener. |
| Layout / motion / console | 390px viewport: no horizontal overflow, account card fits, all three tabs visible; `prefers-reduced-motion: reduce` disables transitions/animations; no renderer console errors across phases. Local test users + Mailpit messages were deleted and the Supabase stack was left running. |

**Not executed / limitations**
- **No Oracle Cloud deployment:** no Ampere A1 instance, Oracle networking/firewall, reserved IP, or block volume was provisioned or tested. Everything ran on Docker Desktop's arm64 Linux VM, not Oracle hardware.
- **No real Let's Encrypt/domain test:** Caddy was exercised over plain HTTP (`API_DOMAIN=http://localhost:…`); automatic HTTPS with a public DNS name and a real or `.sslip.io` hostname was not run.
- **No real SMTP delivery:** Resend was not configured; the production compose was tested with `ENABLE_EMAIL_AUTOCONFIRM=true` and a dummy SMTP host. Confirmation e-mails and magic links were only verified against local Mailpit (CLI stack).
- **Google/Apple OAuth not tested with real credentials** (disabled placeholders; no credentials). Google is verified only for the disabled UI gate + unit tests with a fake client and real loopback listener; the local stack was not restarted with Google enabled.
- **Step 4 production paths not exercised:** confirmations-enabled sign-up ("check your email"), real SMTP delivery for magic links/confirmations, and production `https` account server were not run. E2E used `enable_confirmations = false` + local Mailpit. Electron 45 emits deprecation warnings for the synchronous `safeStorage` methods used by the sync storage adapter (still functional; async migration later). On macOS, a temp `HOME` without `~/Library/Keychains` disables `safeStorage`, so the E2E temp HOME linked the OS Keychains directory while all app files stayed in temp; a real user's HOME has Keychain. `caferide://auth/callback` is allow-listed but not handled by the app (loopback PKCE only).
- **Off-box backup upload not tested:** `rclone`, AWS CLI, `age` and `gpg` are not installed on the dev Mac; only the OpenSSL encryption path and local rotation were executed. Cloudflare R2 credentials/bucket were not exercised.
- **systemd units and cron** were not installed/executed (macOS host); scripts were syntax-checked and run directly.
- **Not deployed at all:** Studio (local only), Realtime, Edge Functions (Step 9 Strava scaffold exists under `supabase/functions/` but is not provisioned locally or in compose, and was not run in Deno or against real Strava), pooler, imgproxy, storage buckets/policies, Strava worker scheduling. Supabase CLI v2.x was not tested with this `config.toml`.
- **Data-layer scale:** leaderboard aggregation was tested with fixture data only (not at 1,000-user scale).

---

## 16. Open questions / follow-ups

1. **Real domain:** pending purchase; keep using `api.caferide.example` placeholders locally and decide later whether to try `<ip>.sslip.io` before the domain exists (§8.1).
2. **Oracle shape & region:** 2 OCPU/12 GB vs 4 OCPU/24 GB, and whether to move the account to Pay As You Go to reduce idle-reclamation risk.
3. **Avatar/stream storage policies:** bucket names and `storage.objects` RLS policies need to be defined with the Bike Locker avatar and raw-stream features (not in this step).
4. **Strava worker runtime:** deploy the Edge Functions scaffold (`strava-connect`/`strava-upload`/`strava-disconnect`/`strava-worker`, adds `functions` + Deno runtime, currently omitted) vs a small always-on worker container porting `_shared/strava-worker.ts`; `external_connections`/`external_sync_jobs` and the desktop client/functions contract are ready either way. Provisioning and real Strava credential/network verification remain open.
5. **Rate limiting / WAF:** GoTrue built-in limits may suffice for launch; consider Caddy rate limiting or Cloudflare proxying later.
6. **Admin access without Studio:** for now use `docker compose exec db psql` over SSH; a future admin Studio could be run temporarily on localhost via an SSH tunnel rather than published.
7. **Monitoring & alerting:** pick the uptime monitor and log/disk alerting; verify backup job success from the off-box target.
