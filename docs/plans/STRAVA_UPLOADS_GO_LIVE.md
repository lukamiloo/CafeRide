# Strava uploads go-live plan

**Status:** **Planned** — saved 2026-12-28 for implementation after hosted accounts
and Edge Functions are provisioned.
**Scope:** Take CafeRide’s already-wired Strava upload-only integration from tested
scaffold to live production: create the Strava API application, deploy the four
Edge Functions, configure server/desktop secrets, schedule the retry worker and
verify a real OAuth/upload round trip.

Related docs:
[`../SUPABASE_SELF_HOSTING.md`](../SUPABASE_SELF_HOSTING.md),
[`../ACCOUNTS_AND_BIKE_LOCKER.md`](../ACCOUNTS_AND_BIKE_LOCKER.md),
[`SUPABASE_ACCOUNTS_HOSTING.md`](SUPABASE_ACCOUNTS_HOSTING.md),
[`../../supabase/functions/README.md`](../../supabase/functions/README.md).

## Current status

Already implemented and tested with unit tests + fake proxy Electron E2E:

- Desktop Account UI: connect/reconnect/disconnect/retry, connection metadata,
  post-ride **Upload to Strava? / Skip** prompt, History/Account upload status,
  per-account local `external_uploads` queue.
- Main-process `StravaService`: loopback OAuth with random state, retries/backoff,
  idempotency, account isolation; tokens never enter Electron.
- Server-side Edge Functions scaffold: `strava-connect`, `strava-upload`,
  `strava-disconnect`, `strava-worker`.
- AES-256-GCM token encryption/refresh, summary payload mapper and DB tables/RPC
  (`external_connections`, `external_activity_links`, `external_sync_jobs`,
  `list_external_connections()`); migrations `0001`–`0004`, no Strava migration.
- Desktop packaged config seam (`resources/app-config.json`) for hosted URL/key,
  `features.strava` and public `stravaClientId`.

Still missing / unverified:

- No hosted accounts/Supabase project provisioned yet.
- Edge Functions not deployed; local CLI `[edge_runtime] enabled = false`;
  production compose omits Edge Functions/Deno.
- No real Strava API application/credentials, no live OAuth/upload/network calls.
- Worker not scheduled.
- Packaged desktop config is still local-only by default.

## 1. Create the Strava API application

At `https://www.strava.com/settings/api` (a Strava subscription is required to
create an app):

1. Create an application:
   - **Application Name:** CafeRide
   - **Category:** cycling/training app
   - **Website:** project/site URL
   - **Authorization Callback Domain:** `localhost` (or `127.0.0.1` if accepted;
     Strava whitelists both loopback hosts). Use the real domain if switching away
     from loopback later.
2. Copy the **Client ID** (public, goes in desktop app config) and **Client
   Secret** (server-only).
3. Enable activity uploads for the app (`activity:write` / “Upload your
   activities from the app to Strava”). CafeRide requests `activity:write,read`.
4. Note access tiers:
   - New apps start in **Single Player Mode** (only your own Strava account can
     connect).
   - Self-service upgrade to **10 athletes** is available from the API settings
     dashboard.
   - More than 10 athletes requires Strava app review/approval.

OAuth redirects to `http://127.0.0.1:<ephemeral>/callback` / `localhost` are
whitelisted by Strava. To pin an exact callback instead, set the same loopback URL
in desktop config (`stravaRedirectUrl` or `CAFERIDE_STRAVA_REDIRECT_URL`), server
`STRAVA_REDIRECT_URI`, and the Strava app callback domain.

## 2. Provision the hosted accounts backend

Complete [`SUPABASE_ACCOUNTS_HOSTING.md`](SUPABASE_ACCOUNTS_HOSTING.md) first so a
hosted account server is live and the desktop can sign in.

- **Supabase Cloud:** Edge Functions are included; easiest path.
- **Self-hosted compose:** add an Edge Functions/Deno runtime (or port the worker
  logic to an always-on Node container), route `/functions/v1/*` through Caddy,
  provide server env/keys and outbound network access to Strava and Postgres.

Apply migrations `0001`–`0004`, run `supabase/tests/rls_test.sql`, and verify
cloud auth/sync work before Strava testing. No Strava-specific migration is
needed.

## 3. Configure server secrets

Server-only secrets (never in Electron, renderer, or `app-config.json`):

```dotenv
STRAVA_CLIENT_ID=<Strava Client ID>
STRAVA_CLIENT_SECRET=<Strava Client Secret>
STRAVA_TOKEN_ENCRYPTION_KEY=<at least 16 chars; e.g. openssl rand -base64 32>
# optional:
STRAVA_REDIRECT_URI=http://127.0.0.1:43117/callback   # only when pinning exact redirect
STRAVA_WORKER_SECRET=<random secret>
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY`/`SB_PUBLISHABLE_KEY`, and
`SUPABASE_SERVICE_ROLE_KEY`/`SB_SECRET_KEY` come from the functions runtime /
Supabase project settings. Keep the service-role key server-side only.

On Supabase Cloud:

```sh
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase secrets set \
  STRAVA_CLIENT_ID=... \
  STRAVA_CLIENT_SECRET=... \
  STRAVA_TOKEN_ENCRYPTION_KEY=... \
  STRAVA_WORKER_SECRET=...
```

Do not rotate `STRAVA_TOKEN_ENCRYPTION_KEY` casually once connections exist:
existing encrypted tokens would become unreadable and users must reconnect.

## 4. Deploy the Edge Functions

Supabase Cloud:

```sh
npx supabase functions deploy strava-connect strava-upload strava-disconnect strava-worker
```

Self-hosted: deploy/serve the same functions in the added Deno/edge runtime or an
equivalent worker service.

Auth expectations:

- `strava-connect`, `strava-upload`, `strava-disconnect`: require the signed-in
  user’s Supabase JWT; `supabase.functions.invoke` from Electron main forwards it.
- `strava-worker`: accepts `Authorization: Bearer <service_role>` or
  `x-caferide-worker-secret`. Ensure gateway JWT verification does not block the
  secret-header path (configure `verify_jwt` appropriately or call with the
  service-role bearer).

## 5. Schedule the retry worker

`strava-upload` handles immediate uploads while the desktop is open.
`strava-worker` processes queued retries/backoff jobs and jobs left when the
desktop closes.

Schedule a call every few minutes via Supabase Cron/pg_cron or an external
scheduler:

```sh
curl -fsS -X POST "https://<project>.supabase.co/functions/v1/strava-worker" \
  -H "x-caferide-worker-secret: <STRAVA_WORKER_SECRET>"
```

Without the worker schedule, immediate uploads can work but automatic retries and
closed-app recovery will not.

## 6. Configure the desktop app

Update `clients/desktop/resources/app-config.json` for the hosted build:

```json
{
  "features": {
    "accounts": true,
    "friends": true,
    "strava": true
  },
  "supabaseUrl": "https://<hosted-api-domain>",
  "supabaseAnonKey": "<publishable or anon key>",
  "googleEnabled": false,
  "stravaClientId": "<numeric Strava client id>",
  "stravaRedirectUrl": null
}
```

- Only the publishable/anon key and public numeric Strava **client ID** belong in
  the desktop config; never put the client secret, token encryption key or
  service-role key there.
- For local dev use `CAFERIDE_SUPABASE_URL`, `CAFERIDE_SUPABASE_ANON_KEY`,
  `CAFERIDE_STRAVA_CLIENT_ID` and optionally `CAFERIDE_STRAVA_REDIRECT_URL`.
- Rebuild/release the desktop app so packaged builds pick up hosted config.

## 7. Live end-to-end verification checklist

1. **Function smoke:** unauthenticated `strava-connect`/`strava-upload` returns
   401; with valid user JWT returns expected JSON; logs show no
   `not_configured`/503 errors.
2. **Connect OAuth:** sign in to CafeRide with hosted account → Bike Locker →
   Account → Connect Strava → authorize in browser → loopback success page →
   Account shows **Connected**.
3. **Database check:** `external_connections` has one active row for the user;
   token columns are `v1.` ciphertext (not plaintext); renderer logs/state contain
   no tokens.
4. **Upload:** save a ride (workout/Free Ride/End & Save) → Strava prompt appears
   → Upload → `strava-upload` returns uploaded link → activity appears in Strava
   with name, `VirtualRide`, duration, distance, trainer flag, visibility and
   CafeRide description.
5. **DB/idempotency:** `external_activity_links` has uploaded row;
   `external_sync_jobs` done; uploading the same ride again does not create a
   duplicate Strava activity.
6. **Retry/worker:** simulate a temporary Strava/server failure or disconnect
   network → upload queues with pending job; restore/trigger `strava-worker` →
   job completes.
7. **Revoke/refresh:** revoke CafeRide in Strava settings → CafeRide moves to
   `reconnect_required`; reconnect succeeds.
8. **Disconnect:** Account Disconnect removes/clears connection and cancels queued
   jobs.
9. **Account isolation:** user B cannot see or upload user A’s ride; sign-out
   hides state.
10. **Prompt behavior:** Skip/Upload once per saved ride; discarded rides never
    prompt.

## 8. Known gaps / risks to address during live rollout

- **Manual-activity summary, not GPX/FIT/stream upload:** current code calls
  `POST /api/v3/activities` to create a manual `VirtualRide` with title, duration,
  distance and description; elevation is description-only and there are no GPS
  tracks/streams. The planned replacement using Strava’s `/uploads` endpoint with
  GPX streams is documented in
  [`STRAVA_GPX_STREAM_UPLOADS.md`](STRAVA_GPX_STREAM_UPLOADS.md).
- **No real Deno/Edge runtime or Strava call has been exercised:** local config
  disables Edge Functions, production compose omits them, and existing E2E used a
  fake proxy. Expect to debug runtime/response details during first live deploy.
- **Strava date/visibility details:** verify `start_date_local` format and
  visibility fields against real Strava; payload currently uses an ISO timestamp
  from `Date.toISOString()`.
- **Strava API base URL change:** Strava has announced `https://api-v3.strava.com`
  availability starting 2027-01-04; code currently hardcodes
  `https://www.strava.com/api/v3/...`. Confirm the official timeline and make the
  base URL configurable/update before then.
- **App access limits:** Single Player Mode / 10-athlete tier / app review govern
  who can connect.
- **No live Strava credentials/network verification yet** — this is the main
  remaining work after provisioning.
