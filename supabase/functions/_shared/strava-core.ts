// Pure, runtime-agnostic Strava core shared by the Edge Functions and unit
// tests. No Deno/Node-specific APIs: uses standard fetch, Web Crypto and
// TextEncoder so the exact same logic runs in Supabase Edge Functions (Deno)
// and Node's vitest runtime with injected fetch/clock.
//
// Provider handling is intentionally generic (ExternalProviderMapper) so a
// future TrainingPeaks mapper can reuse token encryption/queue helpers without
// overfitting to Strava. TrainingPeaks itself is NOT implemented here.

export type ExternalProviderId = "strava" | "trainingpeaks";

export const STRAVA_PROVIDER: ExternalProviderId = "strava";
export const STRAVA_AUTHORIZE_URL = "https://www.strava.com/oauth/authorize";
export const STRAVA_TOKEN_URL = "https://www.strava.com/oauth/token";
export const STRAVA_ACTIVITIES_URL = "https://www.strava.com/api/v3/activities";
export const STRAVA_SCOPES = ["activity:write", "read"] as const;
export const STRAVA_SCOPE_QUERY = STRAVA_SCOPES.join(",");

export const STRAVA_MAX_ATTEMPTS = 5;
export const STRAVA_BACKOFF_BASE_SECONDS = 15;
export const STRAVA_BACKOFF_MAX_SECONDS = 30 * 60;

export type StravaFetch = typeof fetch;

export interface StravaCreateActivityPayload {
  name: string;
  sport_type: "VirtualRide";
  type: "Ride";
  start_date_local: string;
  elapsed_time: number;
  description?: string;
  distance?: number;
  trainer: true;
  // Strava only accepts the restrictive settings explicitly; omitting visibility
  // means the rider's default ("Everyone"). followers_only / only_me map from
  // CafeRide friends/private visibility.
  visibility?: "followers_only" | "only_me";
}

export interface ExternalActivityRecord {
  id: string;
  user_id: string;
  started_at: string;
  duration_s: number;
  distance_m: number;
  elevation_gain_m: number;
  avg_power_w?: number | null;
  avg_hr_bpm?: number | null;
  avg_cadence_rpm?: number | null;
  workout_name?: string | null;
  route_name?: string | null;
  summary_json?: Record<string, unknown> | null;
  visibility?: string | null;
}

export type ExternalVisibility = "friends" | "private" | "public" | null;

export type UploadPayloadResult<T> =
  | { ok: true; payload: T }
  | { ok: false; error: "invalid_activity" };

export interface ExternalProviderMapper<TPayload> {
  provider: ExternalProviderId;
  buildUploadPayload(
    activity: ExternalActivityRecord,
    fallbackVisibility: ExternalVisibility,
  ): UploadPayloadResult<TPayload>;
}

// ---- Provider mapper (Strava) ------------------------------------------------

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) return null;
  return cleaned.slice(0, max);
}

export function normalizeVisibility(value: unknown): ExternalVisibility {
  return value === "friends" || value === "private" || value === "public" ? value : null;
}

export function effectiveVisibility(
  activityVisibility: unknown,
  profileVisibility: unknown,
): ExternalVisibility {
  return normalizeVisibility(activityVisibility) ?? normalizeVisibility(profileVisibility) ?? "friends";
}

export function mapVisibilityToStrava(
  visibility: ExternalVisibility,
): "followers_only" | "only_me" | undefined {
  if (visibility === "private") return "only_me";
  if (visibility === "public") return undefined;
  // friends / default -> followers only (never implicitly public on Strava).
  return "followers_only";
}

function finiteNonNegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function buildStravaDescription(activity: ExternalActivityRecord): string {
  const parts: string[] = ["Uploaded from CafeRide"];
  const workout = cleanText(activity.workout_name, 120);
  const route = cleanText(activity.route_name, 120);
  if (workout) parts.push(`Workout: ${workout}`);
  if (route) parts.push(`Route: ${route}`);
  const distance = finiteNonNegative(activity.distance_m);
  const elevation = finiteNonNegative(activity.elevation_gain_m);
  const duration = finiteNonNegative(activity.duration_s);
  if (distance !== null) parts.push(`Distance: ${Math.round(distance)} m`);
  if (elevation !== null) parts.push(`Elevation gain: ${Math.round(elevation)} m`);
  if (duration !== null) parts.push(`Time: ${Math.round(duration)} s`);
  const power = finiteNonNegative(activity.avg_power_w);
  if (power !== null) parts.push(`Avg power: ${Math.round(power)} W`);
  const hr = finiteNonNegative(activity.avg_hr_bpm);
  if (hr !== null) parts.push(`Avg HR: ${Math.round(hr)} bpm`);
  const cadence = finiteNonNegative(activity.avg_cadence_rpm);
  if (cadence !== null) parts.push(`Avg cadence: ${Math.round(cadence)} rpm`);
  return parts.join("\n").slice(0, 1000);
}

export const stravaProviderMapper: ExternalProviderMapper<StravaCreateActivityPayload> = {
  provider: "strava",
  buildUploadPayload(activity, fallbackVisibility) {
    if (!activity || typeof activity.id !== "string") {
      return { ok: false, error: "invalid_activity" };
    }
    const durationS = finiteNonNegative(activity.duration_s);
    if (durationS === null || durationS < 1) return { ok: false, error: "invalid_activity" };
    const startedMs = Date.parse(activity.started_at);
    if (!Number.isFinite(startedMs)) return { ok: false, error: "invalid_activity" };
    const name =
      cleanText(activity.workout_name, 100) ??
      cleanText(activity.route_name, 100) ??
      "CafeRide ride";
    const distance = finiteNonNegative(activity.distance_m);
    const visibilitySource = effectiveVisibility(activity.visibility, fallbackVisibility);
    const visibility = mapVisibilityToStrava(visibilitySource);
    const payload: StravaCreateActivityPayload = {
      name,
      sport_type: "VirtualRide",
      type: "Ride",
      start_date_local: new Date(startedMs).toISOString(),
      elapsed_time: Math.max(1, Math.round(durationS)),
      description: buildStravaDescription(activity),
      trainer: true,
    };
    if (distance !== null) payload.distance = Math.max(0, Math.round(distance * 10) / 10);
    if (visibility) payload.visibility = visibility;
    return { ok: true, payload };
  },
};

// TrainingPeaks is intentionally a future provider: callers must check for
// null and surface "provider not implemented" rather than pretending support.
export function getExternalProviderMapper(
  provider: string,
): ExternalProviderMapper<unknown> | null {
  if (provider === "strava") return stravaProviderMapper as ExternalProviderMapper<unknown>;
  return null;
}

// ---- OAuth URL + redirect validation ----------------------------------------

export function isAllowedLoopbackRedirectUri(raw: string): boolean {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > 512) return false;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "http:") return false;
  if (url.username || url.password) return false;
  if (url.search || url.hash) return false;
  const host = url.hostname.toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost") return false;
  if (url.port.length > 0) {
    const port = Number(url.port);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return url.pathname.length > 0;
}

export function isAllowedStravaRedirectUri(
  redirectUri: string,
  configuredExact?: string | null,
): boolean {
  if (typeof configuredExact === "string" && configuredExact.length > 0) {
    return redirectUri === configuredExact;
  }
  return isAllowedLoopbackRedirectUri(redirectUri);
}

export function buildStravaAuthorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(STRAVA_AUTHORIZE_URL);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("approval_prompt", "auto");
  url.searchParams.set("scope", STRAVA_SCOPE_QUERY);
  url.searchParams.set("state", input.state);
  return url.toString();
}

// ---- Token encryption (AES-256-GCM, Web Crypto) ------------------------------

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

async function deriveAesKey(secret: string): Promise<CryptoKey> {
  if (typeof secret !== "string" || secret.length < 16) {
    throw new Error("encryption key is missing or too short");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function encryptProviderToken(
  plaintext: string,
  secret: string,
): Promise<string> {
  if (typeof plaintext !== "string" || plaintext.length === 0) {
    throw new Error("token is empty");
  }
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(new TextEncoder().encode(plaintext)),
  );
  return `v1.${bytesToBase64Url(iv)}.${bytesToBase64Url(new Uint8Array(ciphertext))}`;
}

export async function decryptProviderToken(
  ciphertext: string,
  secret: string,
): Promise<string | null> {
  if (typeof ciphertext !== "string" || !ciphertext.startsWith("v1.")) return null;
  const parts = ciphertext.split(".");
  if (parts.length !== 3) return null;
  const iv = base64UrlToBytes(parts[1] ?? "");
  const body = base64UrlToBytes(parts[2] ?? "");
  if (!iv || iv.length !== 12 || !body) return null;
  try {
    const key = await deriveAesKey(secret);
    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(body),
    );
    return new TextDecoder().decode(plaintext);
  } catch {
    return null;
  }
}

// ---- Token exchange / refresh ------------------------------------------------

export interface StravaTokenSet {
  accessToken: string;
  refreshToken: string;
  expiresAt: string;
  providerUserId: string | null;
}

export type TokenResult<T> =
  | { ok: true; value: T }
  | {
      ok: false;
      kind: "auth" | "rate_limited" | "server_error" | "network";
      retryAfterSeconds?: number;
    };

export function parseRetryAfterSeconds(headers: Headers | null | undefined): number | undefined {
  if (!headers) return undefined;
  const raw = headers.get("retry-after");
  if (!raw) return undefined;
  const seconds = Number(raw.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(86400, Math.ceil(seconds));
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    return Math.min(86400, Math.max(0, Math.ceil((dateMs - Date.now()) / 1000)));
  }
  return undefined;
}

export function parseStravaTokenResponse(
  data: unknown,
  nowMs: number,
): StravaTokenSet | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  const accessToken = typeof record.access_token === "string" ? record.access_token : null;
  const refreshToken = typeof record.refresh_token === "string" ? record.refresh_token : null;
  if (!accessToken || !refreshToken) return null;
  let expiresAtMs: number | null = null;
  if (typeof record.expires_at === "number" && Number.isFinite(record.expires_at)) {
    expiresAtMs = record.expires_at * 1000;
  } else if (typeof record.expires_in === "number" && Number.isFinite(record.expires_in)) {
    expiresAtMs = nowMs + record.expires_in * 1000;
  }
  if (expiresAtMs === null) return null;
  let providerUserId: string | null = null;
  const athlete = record.athlete;
  if (typeof athlete === "object" && athlete !== null && !Array.isArray(athlete)) {
    const id = (athlete as Record<string, unknown>).id;
    if (typeof id === "string" || typeof id === "number") {
      providerUserId = String(id).slice(0, 128);
    }
  }
  return {
    accessToken,
    refreshToken,
    expiresAt: new Date(expiresAtMs).toISOString(),
    providerUserId,
  };
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

async function requestStravaToken(
  fetchImpl: StravaFetch,
  params: Record<string, string>,
  nowMs: number,
): Promise<TokenResult<StravaTokenSet>> {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer =
    controller !== null
      ? setTimeout(() => {
          try {
            controller.abort();
          } catch {
            // ignore
          }
        }, 15_000)
      : null;
  try {
    const response = await fetchImpl(STRAVA_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams(params).toString(),
      signal: controller?.signal,
    });
    if (response.status === 429) {
      return {
        ok: false,
        kind: "rate_limited",
        retryAfterSeconds: parseRetryAfterSeconds(response.headers),
      };
    }
    if (response.status >= 500) return { ok: false, kind: "server_error" };
    if (response.status === 400 || response.status === 401 || response.status === 403) {
      return { ok: false, kind: "auth" };
    }
    if (!response.ok) return { ok: false, kind: "auth" };
    const parsed = parseStravaTokenResponse(await readJson(response), nowMs);
    if (!parsed) return { ok: false, kind: "server_error" };
    return { ok: true, value: parsed };
  } catch {
    return { ok: false, kind: "network" };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export function exchangeStravaAuthCode(input: {
  clientId: string;
  clientSecret: string;
  code: string;
  fetchImpl: StravaFetch;
  nowMs: number;
}): Promise<TokenResult<StravaTokenSet>> {
  return requestStravaToken(
    input.fetchImpl,
    {
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code: input.code,
      grant_type: "authorization_code",
    },
    input.nowMs,
  );
}

export function refreshStravaAccessToken(input: {
  clientId: string;
  clientSecret: string;
  refreshToken: string;
  fetchImpl: StravaFetch;
  nowMs: number;
}): Promise<TokenResult<StravaTokenSet>> {
  return requestStravaToken(
    input.fetchImpl,
    {
      client_id: input.clientId,
      client_secret: input.clientSecret,
      refresh_token: input.refreshToken,
      grant_type: "refresh_token",
    },
    input.nowMs,
  );
}

export function isStravaTokenExpired(
  expiresAt: string | null,
  nowMs: number,
  skewSeconds = 60,
): boolean {
  if (!expiresAt) return true;
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) return true;
  return ms <= nowMs + skewSeconds * 1000;
}

// ---- Strava API: create summary activity -------------------------------------

export type CreateStravaActivityResult =
  | { ok: true; externalActivityId: string }
  | {
      ok: false;
      kind: "auth" | "rate_limited" | "rejected" | "server_error" | "network" | "invalid_activity";
      retryAfterSeconds?: number;
    };

export async function createStravaActivity(input: {
  accessToken: string;
  payload: StravaCreateActivityPayload;
  fetchImpl: StravaFetch;
}): Promise<CreateStravaActivityResult> {
  if (!input.payload || !input.payload.name || input.payload.elapsed_time < 1) {
    return { ok: false, kind: "invalid_activity" };
  }
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer =
    controller !== null
      ? setTimeout(() => {
          try {
            controller.abort();
          } catch {
            // ignore
          }
        }, 20_000)
      : null;
  try {
    const response = await input.fetchImpl(STRAVA_ACTIVITIES_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(input.payload),
      signal: controller?.signal,
    });
    if (response.status === 429) {
      return {
        ok: false,
        kind: "rate_limited",
        retryAfterSeconds: parseRetryAfterSeconds(response.headers),
      };
    }
    if (response.status === 401) return { ok: false, kind: "auth" };
    if (response.status >= 500) return { ok: false, kind: "server_error" };
    if (response.status === 400 || response.status === 403 || response.status === 404 || response.status === 422) {
      return { ok: false, kind: "rejected" };
    }
    if (!response.ok) return { ok: false, kind: "rejected" };
    const data = await readJson(response);
    if (typeof data !== "object" || data === null || Array.isArray(data)) {
      return { ok: false, kind: "server_error" };
    }
    const id = (data as Record<string, unknown>).id;
    if (typeof id !== "string" && typeof id !== "number") {
      return { ok: false, kind: "server_error" };
    }
    const externalId = String(id).trim();
    if (externalId.length === 0 || externalId.length > 128) {
      return { ok: false, kind: "server_error" };
    }
    return { ok: true, externalActivityId: externalId };
  } catch {
    return { ok: false, kind: "network" };
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export function computeStravaBackoffSeconds(attempts: number): number {
  const n = Math.max(1, Math.round(Number.isFinite(attempts) ? attempts : 1));
  return Math.min(STRAVA_BACKOFF_MAX_SECONDS, STRAVA_BACKOFF_BASE_SECONDS * 2 ** (n - 1));
}

export function sanitizeShortTag(value: unknown, fallback = "unknown"): string {
  if (typeof value !== "string") return fallback;
  const tag = value.trim().toLowerCase().replace(/[^a-z_]+/g, "_").replace(/^_+|_+$/g, "");
  return tag.length > 0 ? tag.slice(0, 40) : fallback;
}
