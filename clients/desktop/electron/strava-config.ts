// Env-driven Strava desktop configuration. Pure (no Electron/fs imports) so
// unit tests can exercise every validation path. Only the public Strava app
// client id and loopback redirect live in the desktop build; the client secret
// and token-encryption key live exclusively in server-side Edge Functions.
//
//   CAFERIDE_STRAVA_CLIENT_ID       public Strava API application id (numeric)
//   CAFERIDE_STRAVA_REDIRECT_URL    optional pinned loopback callback override
//                                   (default ephemeral http://127.0.0.1:<port>/callback)
//
// Strava upload also requires cloud accounts (CAFERIDE_SUPABASE_URL + anon
// key); when those are unavailable Strava degrades to local-only/unavailable.
import { parseRedirectOverride, type LoopbackRedirectConfig } from "./auth-config";

export type StravaConfigReason =
  | "ok"
  | "accounts_unavailable"
  | "missing_client_id"
  | "invalid_client_id";

export interface ResolvedStravaConfig {
  configured: boolean;
  clientId: string | null;
  redirect: LoopbackRedirectConfig;
  reason: StravaConfigReason;
}

export const DEFAULT_STRAVA_REDIRECT: LoopbackRedirectConfig = {
  host: "127.0.0.1",
  port: 0,
  path: "/callback",
};

const CLIENT_ID_RE = /^[0-9]{1,20}$/;

// Validate/normalize the public Strava API app id (1-20 digits). Shared with
// app-config.ts so bundled config and env overrides follow the same rules.
export function normalizeStravaClientId(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  return CLIENT_ID_RE.test(value) ? value : null;
}

export function resolveStravaConfig(
  env: Record<string, string | undefined>,
  accountsConfigured: boolean,
): ResolvedStravaConfig {
  const redirect =
    parseRedirectOverride(env.CAFERIDE_STRAVA_REDIRECT_URL ?? env.CAFERIDE_SUPABASE_REDIRECT_URL) ?? {
      ...DEFAULT_STRAVA_REDIRECT,
    };
  const base: ResolvedStravaConfig = {
    configured: false,
    clientId: null,
    redirect,
    reason: "accounts_unavailable",
  };
  if (!accountsConfigured) return base;
  const raw = (env.CAFERIDE_STRAVA_CLIENT_ID ?? "").trim();
  if (raw.length === 0) return { ...base, reason: "missing_client_id" };
  const clientId = normalizeStravaClientId(raw);
  if (!clientId) return { ...base, reason: "invalid_client_id" };
  return {
    configured: true,
    clientId,
    redirect,
    reason: "ok",
  };
}

// Generic startup diagnostic: reason code only, never values.
export function stravaConfigDiagnostic(config: ResolvedStravaConfig): string | null {
  if (config.configured) return null;
  switch (config.reason) {
    case "accounts_unavailable":
      return "Strava upload requires cloud accounts; staying local-only";
    case "missing_client_id":
    case "invalid_client_id":
      return "Strava upload is not configured (CAFERIDE_STRAVA_CLIENT_ID); staying local-only";
    default:
      return "Strava upload is not configured; staying local-only";
  }
}
