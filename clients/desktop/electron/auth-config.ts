// Env-driven account-server configuration for Electron main. Pure (no
// Electron / fs imports) so unit tests can exercise every validation path.
//
//   CAFERIDE_SUPABASE_URL              https://<API_DOMAIN> or local loopback http://127.0.0.1:54321
//   CAFERIDE_SUPABASE_ANON_KEY         publishable/anon key only (never a service-role/secret key)
//   CAFERIDE_SUPABASE_GOOGLE_ENABLED   1/true to enable "Continue with Google" (server provider must also be enabled)
//   CAFERIDE_SUPABASE_REDIRECT_URL     optional loopback redirect override, e.g. http://127.0.0.1:43117/callback
//
// Missing or invalid configuration never throws: auth is simply `unavailable`
// and the rest of the app keeps working in local-only mode. Log lines carry a
// reason code only — never the URL, key or any other secret material.

export type AuthConfigReason =
  | "ok"
  | "missing_url"
  | "missing_key"
  | "invalid_url"
  | "invalid_key"
  | "service_role_key";

export interface LoopbackRedirectConfig {
  host: "127.0.0.1" | "localhost";
  // 0 asks the OS for an ephemeral port (default). An explicit override may
  // pin a port, e.g. when the account server allowlists an exact redirect URL.
  port: number;
  path: string;
}

export interface ResolvedAuthConfig {
  configured: boolean;
  url: string | null;
  anonKey: string | null;
  googleEnabled: boolean;
  redirect: LoopbackRedirectConfig;
  reason: AuthConfigReason;
}

export const DEFAULT_AUTH_REDIRECT: LoopbackRedirectConfig = {
  host: "127.0.0.1",
  port: 0,
  path: "/callback",
};

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost"]);

export function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return LOOPBACK_HOSTS.has(host) || host === "::1";
}

export type AnonKeyKind = "anon" | "service_role" | "invalid";

function decodeJwtPayload(token: string): Record<string, unknown> | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const decoded = Buffer.from(padded, "base64").toString("utf8");
    const parsed: unknown = JSON.parse(decoded);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

// Classify a Supabase API key. The desktop app may only ship a publishable
// (`sb_publishable_…`) or legacy anon JWT (role = "anon") key; service-role
// JWTs and `sb_secret_…` keys are rejected so they can never reach a build.
export function classifyAnonKey(raw: string): AnonKeyKind {
  const key = raw.trim();
  if (key.length === 0 || key.length > 4096) return "invalid";
  if (key.startsWith("sb_secret_")) return "service_role";
  if (key.startsWith("sb_publishable_")) {
    return key.length > "sb_publishable_".length ? "anon" : "invalid";
  }
  const payload = decodeJwtPayload(key);
  if (!payload) return "invalid";
  if (payload.role === "service_role") return "service_role";
  if (payload.role === "anon") return "anon";
  return "invalid";
}

// Normalize and validate the API base URL. Plain http is only acceptable for
// loopback development servers; remote account servers must use https.
export function normalizeAuthUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  if (parsed.protocol === "http:" && !isLoopbackHostname(parsed.hostname)) return null;
  if (parsed.search || parsed.hash) return null;
  if (parsed.pathname !== "/" && parsed.pathname !== "") return null;
  return parsed.origin;
}

export function parseBooleanFlag(value: string | undefined): boolean {
  if (!value) return false;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

// Parse an optional loopback redirect override. Anything that is not a plain
// http loopback URL falls back to the ephemeral default (returns null).
export function parseRedirectOverride(raw: string | undefined): LoopbackRedirectConfig | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 512) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:") return null;
  if (parsed.username || parsed.password) return null;
  const host = parsed.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost") return null;
  if (parsed.search || parsed.hash) return null;
  let port = 0;
  if (parsed.port.length > 0) {
    const parsedPort = Number(parsed.port);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) return null;
    port = parsedPort;
  }
  const path = parsed.pathname.length > 0 ? parsed.pathname : "/callback";
  return { host, port, path };
}

export function resolveAuthConfig(
  env: Record<string, string | undefined> = process.env,
): ResolvedAuthConfig {
  const redirect =
    parseRedirectOverride(env.CAFERIDE_SUPABASE_REDIRECT_URL) ?? { ...DEFAULT_AUTH_REDIRECT };
  const base: ResolvedAuthConfig = {
    configured: false,
    url: null,
    anonKey: null,
    googleEnabled: false,
    redirect,
    reason: "missing_url",
  };
  const rawUrl = (env.CAFERIDE_SUPABASE_URL ?? "").trim();
  if (rawUrl.length === 0) return base;
  const url = normalizeAuthUrl(rawUrl);
  if (!url) return { ...base, reason: "invalid_url" };
  const rawKey = (env.CAFERIDE_SUPABASE_ANON_KEY ?? "").trim();
  if (rawKey.length === 0) return { ...base, reason: "missing_key" };
  const keyKind = classifyAnonKey(rawKey);
  if (keyKind === "service_role") return { ...base, reason: "service_role_key" };
  if (keyKind !== "anon") return { ...base, reason: "invalid_key" };
  const googleEnabled = parseBooleanFlag(env.CAFERIDE_SUPABASE_GOOGLE_ENABLED);
  return {
    configured: true,
    url,
    anonKey: rawKey,
    googleEnabled,
    redirect,
    reason: "ok",
  };
}

// Generic startup diagnostic: reason code only, never values.
export function authConfigDiagnostic(config: ResolvedAuthConfig): string | null {
  if (config.configured) return null;
  switch (config.reason) {
    case "missing_url":
    case "missing_key":
      return "cloud accounts are not configured; running in local-only mode";
    case "invalid_url":
      return "CAFERIDE_SUPABASE_URL is not a valid https (or loopback http) URL; running in local-only mode";
    case "service_role_key":
    case "invalid_key":
      return "CAFERIDE_SUPABASE_ANON_KEY must be a publishable/anon key; running in local-only mode";
    default:
      return "cloud accounts are not configured; running in local-only mode";
  }
}
