# Hosting CafeRide accounts — cheapest reliable options plan

**Status:** **Decision pending** — saved 2026-12-28 for discussion before deploying
hosted accounts.
**Scope:** Choose where to run the Supabase-backed accounts stack (Auth, PostgREST,
PostgreSQL, RLS/RPCs, optional Strava Edge Functions) for real users, balancing
minimum cost against reliability and maintenance effort. Related:
[`../SUPABASE_SELF_HOSTING.md`](../SUPABASE_SELF_HOSTING.md) (existing self-hosted
compose/runbook) and [`../ACCOUNTS_AND_BIKE_LOCKER.md`](../ACCOUNTS_AND_BIKE_LOCKER.md).

## Goal

Enable hosted CafeRide accounts, cloud sync, Friends/leaderboards and optional Strava
upload with the lowest sustainable monthly cost while keeping the service reliable
enough for real users. The app’s cloud seam already exists: packaged builds can enable
accounts/friends/Strava through `clients/desktop/resources/app-config.json` with a
hosted URL and publishable/anon key, with no service refactor.

## Options compared (prices checked December 2026)

| Option | Approx. monthly cost | Reliability | Ops effort |
|---|---:|---|---|
| **Supabase Cloud Free** | $0 | Not production-reliable: projects pause after 1 week of inactivity, no automatic backups, shared resources | Very low |
| **Oracle Always Free A1 + repo self-host stack** | ~$0–2 (domain ~$1/mo amortized, R2 backups cents, Resend free) | Single VM, no SLA, Oracle may reclaim idle instances, A1 capacity often unavailable | High |
| **Paid small VPS + repo self-host stack** (e.g. Hetzner CX23 4 GB ~€5.99/$7, or comparable US VPS ~$6–12) | ~$8–11 incl. backups | Better host reliability, still one VM you operate; no HA | High |
| **Supabase Cloud Pro (1 project, Micro)** | **$25** | Best managed reliability: never pauses, daily backups 7 days, 8 GB DB, 250 GB egress, 100k MAU, Edge Functions included, managed TLS/patching | Very low |

### Extra small costs

- **Domain:** ~$10–15/year (~$1/mo) — Cloudflare Registrar/DNS; can defer and use the
  `*.supabase.co` project URL initially.
- **SMTP:** Resend free tier (3,000 emails/month) for confirmations, magic links and
  password resets. Provider default SMTP is not suitable for production; configure
  custom SMTP on either path.
- **Backups:** Cloudflare R2 free tier is enough for encrypted database/storage dumps;
  Backblaze B2 is also cheap.
- **Monitoring:** UptimeRobot/Healthchecks.io free tier + `/healthz` endpoint.

## Important Oracle Always Free caveat

The repo’s production compose/runbook was built around Oracle Always Free arm64, but
as of 2026:

- Always Free A1 is now **2 OCPU / 12 GB RAM** (down from 4/24), and A1 capacity is
  often unavailable in some regions.
- Oracle explicitly says idle Always Free compute instances **may be reclaimed** if
  over a 7-day period CPU p95 <20%, network <20%, and (for A1) memory <20%.
- A single VM is a single point of failure with no managed failover. Off-box backups
  make data recoverable, not uptime guaranteed.

Oracle free is the **cheapest absolute option**, but not maximum reliability.

## Recommendation

### If reliability matters more than saving ~$20/month: Supabase Cloud Pro — $25/month

- One Micro project is enough for this app’s scale.
- No project pausing, daily backups, managed upgrades/TLS, email support.
- Edge Functions are built in, removing one missing piece for Strava uploads.
- Skip the $10/month custom domain initially and use the project’s `*.supabase.co`
  URL; add a custom domain later if desired.
- Total ~**$25–26/month** including domain amortization/SMTP free tier.

This is the cheapest option that is genuinely “set it up and mostly forget it.”

### If the cheapest possible early beta is required: Oracle Always Free + self-hosted compose

- Compute $0, total ~$0–2/month.
- Use the existing `infra/supabase` stack, Resend SMTP, encrypted nightly R2 backups,
  an uptime monitor, and do a real restore drill before inviting testers.
- Accept the risks: Oracle capacity/reclaim, single-host outage, manual
  patching/monitoring.
- Keep the documented migration path to Supabase Cloud Pro for when testers or
  reliability demands it.

### Middle ground: Paid VPS (~$7–10/month) + self-hosted compose

- Avoids Oracle reclaim/capacity risk and gives better network/hardware than free
  tiers.
- Still requires owning updates, backups, monitoring and incident recovery.
- Only worth it if self-hosting/control is specifically desired.

## Production checklist (for any choice)

1. Pick a domain/project URL and configure HTTPS/TLS.
2. Apply migrations `0001`–`0004` and run the 276-assertion RLS/RPC suite against
   production.
3. Configure Auth URL/redirect allow-list and Resend SMTP; test signup confirmation,
   password sign-in and magic-link delivery end-to-end.
4. Put hosted URL + publishable key into packaged `resources/app-config.json`
   (`features.accounts/friends/strava: true` as desired).
5. Decide Strava functions deployment (easier on Supabase Cloud; extra worker
   container on self-host).
6. Set up backups + restore drill + uptime monitoring, and handle account
   deletion/export before public launch.

## Next steps

1. Choose hosting option (recommended default: Supabase Cloud Pro for maximum
   reliability; Oracle Always Free only if cost is the hard constraint).
2. Provision the account server and secrets (SMTP, JWT keys, Google OAuth if
   enabled, Strava secrets when deploying functions).
3. Run production migrations/RLS checks and end-to-end signup/login/magic-link/cloud
   sync tests.
4. Update `clients/desktop/resources/app-config.json` and release the accounts-enabled
   desktop build.
5. Verify backups restore and monitor uptime before inviting testers.
