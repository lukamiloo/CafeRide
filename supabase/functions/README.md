# Strava upload Edge Functions (scaffold)

Server-side Strava OAuth/upload worker for CafeRide's **upload-only** integration,
part of the self-hosted accounts stack. Tokens never exist on the desktop: these
functions exchange the one-time OAuth code, encrypt tokens at rest with an app-level
key, refresh tokens and call Strava's `POST /activities` (summary only — no
GPX/TCX/streams/import).

Related docs: [`docs/ACCOUNTS_AND_BIKE_LOCKER.md`](../../docs/ACCOUNTS_AND_BIKE_LOCKER.md)
(§9 Strava upload-only), [`docs/SUPABASE_SELF_HOSTING.md`](../../docs/SUPABASE_SELF_HOSTING.md)
(self-hosted stack and auth setup), and
[`docs/plans/SUPABASE_ACCOUNTS_HOSTING.md`](../../docs/plans/SUPABASE_ACCOUNTS_HOSTING.md)
(hosted accounts hosting options/recommendation; decision still pending), and
[`docs/plans/STRAVA_UPLOADS_GO_LIVE.md`](../../docs/plans/STRAVA_UPLOADS_GO_LIVE.md)
(step-by-step Strava deployment and live verification plan) and
[`docs/plans/STRAVA_GPX_STREAM_UPLOADS.md`](../../docs/plans/STRAVA_GPX_STREAM_UPLOADS.md)
(planned tracked GPX upload via Strava `/uploads`).

| Function | Auth | Purpose |
|---|---|---|
| `strava-connect` | user Supabase JWT | Exchange the loopback OAuth `code`, encrypt + upsert `external_connections` (service role). Returns connection metadata only. |
| `strava-upload` | user Supabase JWT | Verify the activity belongs to the caller, refresh/decrypt tokens, idempotently upload once per activity UUID and write `external_activity_links` + `external_sync_jobs` (service role). |
| `strava-disconnect` | user Supabase JWT | Delete the caller's `external_connections` row (tokens) and cancel queued/running jobs. |
| `strava-worker` | service-role bearer or `x-caferide-worker-secret` | Process due queued `external_sync_jobs` (retry/backoff/recovery when the desktop is closed). |

Shared pure logic lives in `_shared/strava-core.ts` (provider mapper, Web Crypto
AES-GCM token encryption, Strava token/API fetch classification, backoff) and
`_shared/strava-worker.ts` (injectable store/fetch worker core); `_shared/supabase-store.ts`
adapts service-role Supabase queries. The desktop never imports these files.

## Required server secrets

Set these in the Edge Function environment (server only — never in Electron or the
renderer):

```dotenv
STRAVA_CLIENT_ID=...
STRAVA_CLIENT_SECRET=...
STRAVA_TOKEN_ENCRYPTION_KEY=<at least 16 chars; e.g. openssl rand -base64 32>
# optional:
STRAVA_REDIRECT_URI=https://api.example/strava/callback
STRAVA_WORKER_SECRET=<random secret for the worker endpoint>
```

`SUPABASE_URL` and the runtime's anon/service credentials (`SUPABASE_ANON_KEY` or
`SB_PUBLISHABLE_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` or `SB_SECRET_KEY`) are supplied
by the Supabase Edge Functions runtime. The desktop build only needs the public
`CAFERIDE_STRAVA_CLIENT_ID` (and optional loopback `CAFERIDE_STRAVA_REDIRECT_URL`).

## Local / production status

- **Hosted deployment is pending.** No hosted Supabase project/domain is provisioned
  yet; the hosting decision (Supabase Cloud Pro vs Oracle Always Free vs a paid VPS
  running the repo compose stack) is tracked in
  [`docs/plans/SUPABASE_ACCOUNTS_HOSTING.md`](../../docs/plans/SUPABASE_ACCOUNTS_HOSTING.md).
  No real Strava credentials or network calls have been exercised, and these functions
  have not been deployed or live-verified.
- Local `supabase/config.toml` currently keeps `[edge_runtime] enabled = false`, and
  the production compose stack (`infra/supabase/docker-compose.yml`) omits Edge
  Functions. This scaffold is **not provisioned** in the local stack; the desktop flow
  and worker core were verified with unit/fake-server tests only.
- To enable locally: set `[edge_runtime] enabled = true` (or remove the block), restart
  the stack, set the secrets with `npx supabase@latest secrets set ...`, serve with
  `npx supabase@latest functions serve --no-verify-jwt` only if you also handle JWT
  checks yourself (the functions already verify the user JWT internally for
  connect/upload/disconnect), and schedule/trigger `strava-worker` with the service
  role or `STRAVA_WORKER_SECRET`.
- In production, deploy the same four functions on a runtime that can reach Strava and
  the Postgres service-role API, schedule `strava-worker` every few minutes (or when
  queued jobs exist), and configure the Strava API app redirect allow-list to match the
  loopback pattern (`http://127.0.0.1/...`) or the exact `STRAVA_REDIRECT_URI`.
  Supabase Cloud projects include Edge Functions; the self-hosted compose stack omits
  them, so that path needs separate function/worker deployment. In either case the
  anon/service credentials come from the functions runtime, not from the desktop.
- No cloud migration is needed: `external_connections`, `external_activity_links`,
  `external_sync_jobs` and RPC `list_external_connections()` already exist in
  `0001_init.sql`/`0003_rpcs.sql`.

## Guarantees / limits

- Upload-only for the connected rider's own activities; ownership is checked with the
  caller's JWT (desktop Edge calls) and inside the `strava-upload` function.
- Idempotency: unique `(activity_id, provider)` link and unique
  `(provider, activity_id, kind)` job; an already-uploaded activity returns the existing
  link without calling Strava again.
- Refresh failures clear tokens and mark the connection `revoked` (`reconnect_required`).
- Summary-only mapping: title, `VirtualRide` sport type, `start_date_local` (activity
  UTC start), elapsed time, distance, trainer flag, explicit restrictive Strava
  visibility (friends → `followers_only`, private → `only_me`, public → default) and a
  CafeRide metadata description (workout/route/distance/elevation/power/HR/cadence).
  Elevation is in the description only (Strava manual activity creation has no
  elevation field); no GPX/TCX/FIT file or stream is uploaded yet.
- TrainingPeaks is intentionally not implemented; `getExternalProviderMapper()` returns
  `null` for it.
