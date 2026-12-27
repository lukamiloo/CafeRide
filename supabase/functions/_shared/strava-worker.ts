// Testable server-side Strava worker core: OAuth code exchange, disconnect,
// idempotent upload processing (unique link/job per activity UUID), token
// refresh/encryption, Strava API call and retry/backoff bookkeeping. Pure
// TypeScript with an injected store + fetch, so unit tests exercise every
// branch with an in-memory store and fake Strava responses. The Deno Edge
// Function entrypoints wire createClient()/Deno.serve around this module.
import {
  STRAVA_MAX_ATTEMPTS,
  STRAVA_PROVIDER,
  STRAVA_SCOPES,
  computeStravaBackoffSeconds,
  createStravaActivity,
  decryptProviderToken,
  encryptProviderToken,
  exchangeStravaAuthCode,
  getExternalProviderMapper,
  isAllowedStravaRedirectUri,
  isStravaTokenExpired,
  normalizeVisibility,
  refreshStravaAccessToken,
  sanitizeShortTag,
  stravaProviderMapper,
  type ExternalActivityRecord,
  type StravaFetch,
} from "./strava-core.ts";

export interface StravaServerConfig {
  clientId: string;
  clientSecret: string;
  encryptionKey: string;
  // Optional exact allowlisted redirect URI; otherwise loopback URLs are
  // accepted (matching the desktop loopback callback flow).
  allowedRedirectUri?: string | null;
}

export interface StravaConnectionDbRow {
  id: string;
  user_id: string;
  provider: string;
  provider_user_id: string | null;
  access_token_encrypted: string | null;
  refresh_token_encrypted: string | null;
  expires_at: string | null;
  scopes: string[];
  status: string;
  metadata?: Record<string, unknown> | null;
  last_sync_at?: string | null;
  created_at?: string | null;
}

export interface StravaConnectionPatch {
  provider_user_id?: string | null;
  access_token_encrypted?: string | null;
  refresh_token_encrypted?: string | null;
  expires_at?: string | null;
  scopes?: string[];
  status?: string;
  metadata?: Record<string, unknown>;
  last_sync_at?: string | null;
}

export interface StravaActivityDbRow {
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

export interface StravaLinkDbRow {
  id?: string;
  user_id: string;
  activity_id: string;
  provider: string;
  external_activity_id: string | null;
  uploaded_at: string | null;
  status: "pending" | "uploaded" | "failed";
  last_error: string | null;
}

export interface StravaJobDbRow {
  id: string;
  user_id: string;
  activity_id: string;
  provider: string;
  kind: string;
  status: "queued" | "running" | "done" | "failed" | "cancelled";
  attempts: number;
  max_attempts: number;
  next_attempt_at: string;
  last_error: string | null;
  payload?: Record<string, unknown> | null;
}

export interface StravaJobPatch {
  status?: StravaJobDbRow["status"];
  attempts?: number;
  next_attempt_at?: string;
  last_error?: string | null;
  payload?: Record<string, unknown>;
}

export interface StravaAdminStore {
  upsertConnection(
    input: Omit<StravaConnectionDbRow, "id">,
  ): Promise<StravaConnectionDbRow>;
  getConnection(userId: string, provider: string): Promise<StravaConnectionDbRow | null>;
  updateConnection(id: string, patch: StravaConnectionPatch): Promise<void>;
  deleteConnection(userId: string, provider: string): Promise<void>;
  getProfileVisibility(userId: string): Promise<string | null>;
  getActivity(activityId: string, userId: string): Promise<StravaActivityDbRow | null>;
  getLink(activityId: string, provider: string): Promise<StravaLinkDbRow | null>;
  upsertLink(input: Omit<StravaLinkDbRow, "id">): Promise<void>;
  getJob(
    provider: string,
    activityId: string,
    kind: string,
  ): Promise<StravaJobDbRow | null>;
  createJob(input: Omit<StravaJobDbRow, "id">): Promise<StravaJobDbRow>;
  updateJob(id: string, patch: StravaJobPatch): Promise<void>;
  claimJob(id: string, attempts: number): Promise<boolean>;
  cancelJobsForUser(userId: string, provider: string): Promise<void>;
  listDueJobs(provider: string, nowIso: string, limit: number): Promise<StravaJobDbRow[]>;
}

export interface StravaConnectionProjection {
  provider: "strava";
  status: "active";
  scopes: string[];
  connectedAt: string;
  lastSyncAt: string | null;
  expiresAt: string | null;
}

export type StravaConnectOutcome =
  | { ok: true; connection: StravaConnectionProjection }
  | {
      ok: false;
      error:
        | "not_configured"
        | "invalid_redirect"
        | "provider_rejected"
        | "rate_limited"
        | "server_error"
        | "network";
      retryAfterSeconds?: number;
    };

export type StravaUploadOutcome =
  | {
      ok: true;
      status: "uploaded";
      externalActivityId: string;
      uploadedAt: string;
      already?: boolean;
    }
  | { ok: true; status: "pending"; retryAfterSeconds: number }
  | { ok: true; status: "failed"; errorCode: string }
  | {
      ok: false;
      error:
        | "not_connected"
        | "reconnect_required"
        | "activity_not_found"
        | "invalid_activity"
        | "server_error";
    };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalizeUuid(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return UUID_RE.test(trimmed) ? trimmed : null;
}

function isServerConfig(config: StravaServerConfig | null | undefined): config is StravaServerConfig {
  return (
    config !== null &&
    config !== undefined &&
    typeof config.clientId === "string" &&
    config.clientId.length > 0 &&
    typeof config.clientSecret === "string" &&
    config.clientSecret.length > 0 &&
    typeof config.encryptionKey === "string" &&
    config.encryptionKey.length >= 16
  );
}

function tokenErrorOutcome(
  kind: "auth" | "rate_limited" | "server_error" | "network",
  retryAfterSeconds?: number,
): StravaConnectOutcome {
  if (kind === "auth") return { ok: false, error: "provider_rejected" };
  return {
    ok: false,
    error: kind,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  };
}

export async function connectStravaAccount(input: {
  store: StravaAdminStore;
  userId: string;
  code: string;
  redirectUri: string;
  config: StravaServerConfig | null;
  fetchImpl: StravaFetch;
  nowMs: number;
}): Promise<StravaConnectOutcome> {
  const userId = normalizeUuid(input.userId);
  if (!userId) return { ok: false, error: "provider_rejected" };
  if (!isServerConfig(input.config)) return { ok: false, error: "not_configured" };
  if (typeof input.code !== "string" || input.code.length === 0 || input.code.length > 2048) {
    return { ok: false, error: "provider_rejected" };
  }
  if (
    typeof input.redirectUri !== "string" ||
    !isAllowedStravaRedirectUri(input.redirectUri, input.config.allowedRedirectUri)
  ) {
    return { ok: false, error: "invalid_redirect" };
  }
  const token = await exchangeStravaAuthCode({
    clientId: input.config.clientId,
    clientSecret: input.config.clientSecret,
    code: input.code,
    fetchImpl: input.fetchImpl,
    nowMs: input.nowMs,
  });
  if (!token.ok) return tokenErrorOutcome(token.kind, token.retryAfterSeconds);
  let accessEncrypted: string;
  let refreshEncrypted: string;
  try {
    accessEncrypted = await encryptProviderToken(
      token.value.accessToken,
      input.config.encryptionKey,
    );
    refreshEncrypted = await encryptProviderToken(
      token.value.refreshToken,
      input.config.encryptionKey,
    );
  } catch {
    return { ok: false, error: "not_configured" };
  }
  const nowIso = new Date(input.nowMs).toISOString();
  const row = await input.store.upsertConnection({
    user_id: userId,
    provider: STRAVA_PROVIDER,
    provider_user_id: token.value.providerUserId,
    access_token_encrypted: accessEncrypted,
    refresh_token_encrypted: refreshEncrypted,
    expires_at: token.value.expiresAt,
    scopes: [...STRAVA_SCOPES],
    status: "active",
    metadata: {},
    last_sync_at: null,
    created_at: nowIso,
  });
  return {
    ok: true,
    connection: {
      provider: "strava",
      status: "active",
      scopes: [...(row.scopes ?? STRAVA_SCOPES)],
      connectedAt: row.created_at ?? nowIso,
      lastSyncAt: row.last_sync_at ?? null,
      expiresAt: row.expires_at ?? token.value.expiresAt,
    },
  };
}

export async function disconnectStravaAccount(input: {
  store: StravaAdminStore;
  userId: string;
  provider?: string;
}): Promise<void> {
  const userId = normalizeUuid(input.userId);
  if (!userId) return;
  const provider = input.provider === "strava" ? "strava" : STRAVA_PROVIDER;
  await input.store.deleteConnection(userId, provider);
  await input.store.cancelJobsForUser(userId, provider);
}

export async function processStravaUpload(input: {
  store: StravaAdminStore;
  userId: string;
  activityId: string;
  config: StravaServerConfig | null;
  fetchImpl: StravaFetch;
  nowMs: number;
}): Promise<StravaUploadOutcome> {
  const userId = normalizeUuid(input.userId);
  const activityId = normalizeUuid(input.activityId);
  if (!userId || !activityId) return { ok: false, error: "activity_not_found" };
  if (!isServerConfig(input.config)) return { ok: false, error: "server_error" };
  const config = input.config;
  const nowIso = new Date(input.nowMs).toISOString();
  const store = input.store;

  const connection = await store.getConnection(userId, STRAVA_PROVIDER);
  if (!connection) return { ok: false, error: "not_connected" };
  if (connection.status === "revoked") return { ok: false, error: "reconnect_required" };

  const existingLink = await store.getLink(activityId, STRAVA_PROVIDER);
  if (
    existingLink &&
    existingLink.status === "uploaded" &&
    typeof existingLink.external_activity_id === "string" &&
    existingLink.external_activity_id.length > 0
  ) {
    return {
      ok: true,
      status: "uploaded",
      externalActivityId: existingLink.external_activity_id,
      uploadedAt: existingLink.uploaded_at ?? nowIso,
      already: true,
    };
  }

  const activity = await store.getActivity(activityId, userId);
  if (!activity) return { ok: false, error: "activity_not_found" };

  let job = await store.getJob(STRAVA_PROVIDER, activityId, "upload_activity");
  if (job && job.status === "running") {
    return { ok: true, status: "pending", retryAfterSeconds: 5 };
  }
  if (job && job.status === "done") {
    // Done without an uploaded link is inconsistent; let a manual attempt
    // retry rather than claiming success.
    await store.updateJob(job.id, {
      status: "queued",
      attempts: 0,
      next_attempt_at: nowIso,
      last_error: null,
    });
  } else if (job && job.status === "queued") {
    const dueMs = Date.parse(job.next_attempt_at);
    if (Number.isFinite(dueMs) && dueMs > input.nowMs + 1000) {
      return {
        ok: true,
        status: "pending",
        retryAfterSeconds: Math.max(1, Math.ceil((dueMs - input.nowMs) / 1000)),
      };
    }
  } else if (job && (job.status === "failed" || job.status === "cancelled")) {
    await store.updateJob(job.id, {
      status: "queued",
      attempts: 0,
      next_attempt_at: nowIso,
      last_error: null,
    });
  }
  if (!job) {
    job = await store.createJob({
      user_id: userId,
      activity_id: activityId,
      provider: STRAVA_PROVIDER,
      kind: "upload_activity",
      status: "queued",
      attempts: 0,
      max_attempts: STRAVA_MAX_ATTEMPTS,
      next_attempt_at: nowIso,
      last_error: null,
      payload: {},
    });
  } else if (job.status === "failed" || job.status === "cancelled" || job.status === "done") {
    job = {
      ...job,
      status: "queued",
      attempts: 0,
      next_attempt_at: nowIso,
      last_error: null,
    };
  } else if (job.status === "queued" && job.attempts === 0) {
    // New/existing due job.
  }
  const maxAttempts = Math.max(1, job.max_attempts || STRAVA_MAX_ATTEMPTS);
  const nextAttempts = job.attempts + 1;
  const claimed = await store.claimJob(job.id, nextAttempts);
  if (!claimed) {
    return { ok: true, status: "pending", retryAfterSeconds: 5 };
  }

  const failReconnectRequired = async (): Promise<StravaUploadOutcome> => {
    await store.updateConnection(connection.id, {
      status: "revoked",
      access_token_encrypted: null,
      refresh_token_encrypted: null,
    });
    await store.updateJob(job.id, {
      status: "failed",
      next_attempt_at: nowIso,
      last_error: "reconnect_required",
    });
    await store.upsertLink({
      user_id: userId,
      activity_id: activityId,
      provider: STRAVA_PROVIDER,
      external_activity_id: null,
      uploaded_at: null,
      status: "failed",
      last_error: "reconnect_required",
    });
    return { ok: false, error: "reconnect_required" };
  };

  const failPermanent = async (tag: string): Promise<StravaUploadOutcome> => {
    const cleanTag = sanitizeShortTag(tag, "rejected");
    await store.updateJob(job.id, {
      status: "failed",
      next_attempt_at: nowIso,
      last_error: cleanTag,
    });
    await store.upsertLink({
      user_id: userId,
      activity_id: activityId,
      provider: STRAVA_PROVIDER,
      external_activity_id: null,
      uploaded_at: null,
      status: "failed",
      last_error: cleanTag,
    });
    return { ok: true, status: "failed", errorCode: cleanTag };
  };

  const scheduleRetry = async (
    tag: string,
    retryAfterSeconds?: number,
  ): Promise<StravaUploadOutcome> => {
    if (nextAttempts >= maxAttempts) return failPermanent(tag);
    const backoff = computeStravaBackoffSeconds(nextAttempts);
    const delay = Math.min(1800, Math.max(backoff, retryAfterSeconds ?? 0));
    const nextAt = new Date(input.nowMs + delay * 1000).toISOString();
    const cleanTag = sanitizeShortTag(tag, "unknown");
    await store.updateJob(job.id, {
      status: "queued",
      next_attempt_at: nextAt,
      last_error: cleanTag,
    });
    await store.upsertLink({
      user_id: userId,
      activity_id: activityId,
      provider: STRAVA_PROVIDER,
      external_activity_id: null,
      uploaded_at: null,
      status: "pending",
      last_error: cleanTag,
    });
    return { ok: true, status: "pending", retryAfterSeconds: delay };
  };

  let accessToken = connection.access_token_encrypted
    ? await decryptProviderToken(connection.access_token_encrypted, config.encryptionKey)
    : null;
  let refreshToken = connection.refresh_token_encrypted
    ? await decryptProviderToken(connection.refresh_token_encrypted, config.encryptionKey)
    : null;
  if (!accessToken && !refreshToken) return failReconnectRequired();

  const refresh = async (): Promise<
    | { ok: true }
    | { ok: false; transient?: boolean; tag?: string; retryAfterSeconds?: number }
  > => {
    if (!refreshToken) return { ok: false };
    const result = await refreshStravaAccessToken({
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      refreshToken,
      fetchImpl: input.fetchImpl,
      nowMs: input.nowMs,
    });
    if (!result.ok) {
      if (result.kind === "auth") return { ok: false };
      return {
        ok: false,
        transient: true,
        tag: result.kind,
        retryAfterSeconds: result.retryAfterSeconds,
      };
    }
    accessToken = result.value.accessToken;
    refreshToken = result.value.refreshToken;
    try {
      const accessEncrypted = await encryptProviderToken(accessToken, config.encryptionKey);
      const refreshEncrypted = await encryptProviderToken(refreshToken, config.encryptionKey);
      await store.updateConnection(connection.id, {
        provider_user_id: result.value.providerUserId ?? connection.provider_user_id,
        access_token_encrypted: accessEncrypted,
        refresh_token_encrypted: refreshEncrypted,
        expires_at: result.value.expiresAt,
        status: "active",
      });
    } catch {
      return { ok: false };
    }
    return { ok: true };
  };

  if (!accessToken || isStravaTokenExpired(connection.expires_at, input.nowMs)) {
    const refreshed = await refresh();
    if (!refreshed.ok) {
      if (refreshed.transient) {
        return scheduleRetry(refreshed.tag ?? "network", refreshed.retryAfterSeconds);
      }
      return failReconnectRequired();
    }
  }
  if (!accessToken) return failReconnectRequired();

  const mapper = getExternalProviderMapper(STRAVA_PROVIDER);
  if (!mapper) return failPermanent("invalid_activity");
  const profileVisibility = await store.getProfileVisibility(userId);
  const visibility =
    normalizeVisibility(activity.visibility) ?? normalizeVisibility(profileVisibility);
  const built = stravaProviderMapper.buildUploadPayload(
    activity as ExternalActivityRecord,
    visibility,
  );
  if (!built.ok) {
    return failPermanent("invalid_activity");
  }

  let createResult = await createStravaActivity({
    accessToken,
    payload: built.payload,
    fetchImpl: input.fetchImpl,
  });
  if (!createResult.ok && createResult.kind === "auth") {
    const refreshed = await refresh();
    if (!refreshed.ok) {
      if (refreshed.transient) {
        return scheduleRetry(refreshed.tag ?? "network", refreshed.retryAfterSeconds);
      }
      return failReconnectRequired();
    }
    if (!accessToken) return failReconnectRequired();
    createResult = await createStravaActivity({
      accessToken,
      payload: built.payload,
      fetchImpl: input.fetchImpl,
    });
  }
  if (createResult.ok) {
    const uploadedAt = nowIso;
    await store.updateJob(job.id, {
      status: "done",
      next_attempt_at: nowIso,
      last_error: null,
    });
    await store.upsertLink({
      user_id: userId,
      activity_id: activityId,
      provider: STRAVA_PROVIDER,
      external_activity_id: createResult.externalActivityId,
      uploaded_at: uploadedAt,
      status: "uploaded",
      last_error: null,
    });
    await store.updateConnection(connection.id, {
      status: "active",
      last_sync_at: uploadedAt,
    });
    return {
      ok: true,
      status: "uploaded",
      externalActivityId: createResult.externalActivityId,
      uploadedAt,
    };
  }
  if (createResult.kind === "auth") return failReconnectRequired();
  if (createResult.kind === "rejected") return failPermanent("rejected");
  if (createResult.kind === "invalid_activity") return failPermanent("invalid_activity");
  return scheduleRetry(createResult.kind, createResult.retryAfterSeconds);
}

export interface StravaWorkerSummary {
  processed: number;
  uploaded: number;
  pending: number;
  failed: number;
  errors: number;
}

export async function processDueStravaJobs(input: {
  store: StravaAdminStore;
  config: StravaServerConfig | null;
  fetchImpl: StravaFetch;
  nowMs: number;
  limit?: number;
}): Promise<StravaWorkerSummary> {
  const summary: StravaWorkerSummary = {
    processed: 0,
    uploaded: 0,
    pending: 0,
    failed: 0,
    errors: 0,
  };
  const nowIso = new Date(input.nowMs).toISOString();
  const limit = Math.max(1, Math.min(50, Math.floor(input.limit ?? 20)));
  const jobs = await input.store.listDueJobs(STRAVA_PROVIDER, nowIso, limit);
  for (const job of jobs) {
    try {
      const outcome = await processStravaUpload({
        store: input.store,
        userId: job.user_id,
        activityId: job.activity_id,
        config: input.config,
        fetchImpl: input.fetchImpl,
        nowMs: input.nowMs,
      });
      summary.processed += 1;
      if (outcome.ok) {
        if (outcome.status === "uploaded") summary.uploaded += 1;
        else if (outcome.status === "pending") summary.pending += 1;
        else summary.failed += 1;
      } else {
        summary.failed += 1;
      }
    } catch {
      summary.errors += 1;
    }
  }
  return summary;
}


