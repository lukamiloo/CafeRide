// Main-process Strava upload service. Electron-free and unit-testable with an
// injected cloud client, loopback browser opener, clock and temp SQLite store;
// the real Supabase adapter lives in strava-client.ts and Electron wiring in
// strava-runtime.ts.
//
// Security model:
// - Tokens never exist in the desktop process at all. OAuth code exchange,
//   token refresh, encryption-at-rest and Strava API calls happen only in
//   server-side Edge Functions (service_role + server secrets). Main forwards
//   the one-time authorization code and the user's own Supabase JWT.
// - Only metadata (`list_external_connections()`), own upload links (RLS
//   SELECT) and narrow function responses cross into main; the renderer only
//   sees the projected StravaState below (never tokens, keys or raw errors).
// - Uploads are opt-in per saved ride and idempotent per (provider, activity
//   UUID): the local `external_uploads` row and the cloud link/job uniqueness
//   both key on the client-generated activity id.
// - Only the signed-in rider's own local activities are eligible; account
//   switches/sign-out bump a session generation so stale results are dropped.
// - Transient failures retry with exponential backoff; permanent rejections
//   fail with a short tag for Account/History status + manual retry.
import { randomBytes } from "node:crypto";
import type { ResolvedStravaConfig } from "./strava-config";
import {
  LoopbackCallbackServer,
  OAUTH_TIMEOUT_MS,
  type CallbackPage,
  type CallbackQuery,
  type LoopbackOutcome,
  type LoopbackCallbackServerOptions,
} from "./auth-redirect";
import {
  STRAVA_PROVIDER,
  STRAVA_UPLOAD_CHANNELS,
  cloneStravaState,
  initialStravaState,
  normalizeStravaActivityId,
  stravaError,
  type StravaConnection,
  type StravaConnectionStatus,
  type StravaError,
  type StravaErrorCode,
  type StravaState,
  type StravaUploadStatus,
} from "./strava-contract";
import type {
  CloudExternalUploadLink,
  ExternalUploadRecord,
  LocalActivityStore,
} from "./local-store";

const STRAVA_AUTHORIZE_URL = "https://www.strava.com/oauth/authorize";
// activity:write creates the upload; read is Strava's minimal default profile
// scope (no activity:read/read_all, so CafeRide never reads ride history).
export const STRAVA_OAUTH_SCOPES = ["activity:write", "read"] as const;
export const STRAVA_SCOPES_QUERY = STRAVA_OAUTH_SCOPES.join(",");

const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_BACKOFF_BASE_MS = 15_000;
const DEFAULT_BACKOFF_MAX_MS = 30 * 60_000;
const DEFAULT_MIN_RETRY_DELAY_MS = 2_000;
const MAX_RETRY_HINT_MS = 24 * 60 * 60_000;

export interface StravaCloudResponse {
  data: unknown;
  error: unknown;
}

export interface StravaCloudClient {
  listConnections(): Promise<StravaCloudResponse>;
  listActivityLinks(userId: string): Promise<StravaCloudResponse>;
  invokeFunction(
    name: (typeof STRAVA_UPLOAD_CHANNELS)[keyof typeof STRAVA_UPLOAD_CHANNELS],
    body: Record<string, unknown>,
  ): Promise<StravaCloudResponse>;
}

export interface StravaAuthState {
  configured: boolean;
  status: "unavailable" | "signed_out" | "signed_in";
  userId: string | null;
}

export interface StravaServiceOptions {
  store: LocalActivityStore | null;
  getClient: () => StravaCloudClient | null;
  config: ResolvedStravaConfig;
  accountsConfigured: boolean;
  openExternal?: (url: string) => Promise<void> | void;
  createCallbackServer?: (options: LoopbackCallbackServerOptions) => LoopbackCallbackServer;
  // Runs a cloud ride sync pass before invoking the upload worker so the
  // activity exists in public.activities. Injected by strava-runtime/main.
  syncNow?: () => Promise<unknown>;
  now?: () => number;
  log?: (message: string) => void;
  onChange?: (state: StravaState) => void;
  connectTimeoutMs?: number;
  maxAttempts?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  minRetryDelayMs?: number;
}

interface PendingConnectFlow {
  token: number;
  server: LoopbackCallbackServer;
  state: string;
  redirectUri: string;
  exchangeError: StravaError | null;
}

type UploadAttemptOutcome =
  | { ok: true; status: "uploaded" | "pending" | "failed"; upload: StravaUploadStatus; message: string }
  | { ok: false; error: StravaError; upload?: StravaUploadStatus };

interface InvokeFailure {
  code: StravaErrorCode;
  transient: boolean;
  tag: string;
  message: string;
  permanentService?: boolean;
}

interface TimerHandle {
  unref?: () => void;
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  (timer as unknown as TimerHandle).unref?.();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) return null;
  return cleaned.slice(0, max);
}

function cleanTag(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const tag = value.trim().toLowerCase().replace(/[^a-z_]+/g, "_").replace(/^_+|_+$/g, "");
  return tag.length > 0 ? tag.slice(0, 40) : null;
}

function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function safePositiveInt(value: number | undefined, fallback: number, min = 1): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.floor(value));
}

function parseConnectionStatus(value: unknown): StravaConnectionStatus | null {
  return value === "active" || value === "expired" || value === "revoked" || value === "error"
    ? value
    : null;
}

function normalizeScopes(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const scopes: string[] = [];
  for (const raw of value) {
    const scope = cleanText(raw, 64);
    if (!scope || seen.has(scope)) continue;
    seen.add(scope);
    scopes.push(scope);
    if (scopes.length >= 24) break;
  }
  return scopes;
}

function parseConnectionMetadata(value: unknown): StravaConnection | null {
  if (!isRecord(value)) return null;
  const status = parseConnectionStatus(value.status);
  if (!status) return null;
  const scopes = normalizeScopes(value.scopes);
  const connectedAt =
    normalizeTimestamp(value.connectedAt) ?? normalizeTimestamp(value.created_at);
  const lastSyncAt =
    normalizeTimestamp(value.lastSyncAt) ?? normalizeTimestamp(value.last_sync_at);
  const expiresAt =
    normalizeTimestamp(value.expiresAt) ?? normalizeTimestamp(value.expires_at);
  return { status, scopes, connectedAt, lastSyncAt, expiresAt };
}

function parseConnectionRows(data: unknown): StravaConnection | null {
  if (!Array.isArray(data)) return null;
  for (const row of data) {
    if (!isRecord(row)) continue;
    if (row.provider !== STRAVA_PROVIDER) continue;
    return parseConnectionMetadata(row);
  }
  return null;
}

function parseCloudLinkRows(
  data: unknown,
  expectedUserId: string,
): CloudExternalUploadLink[] {
  if (!Array.isArray(data)) return [];
  const links: CloudExternalUploadLink[] = [];
  for (const row of data) {
    if (!isRecord(row)) continue;
    if (row.provider !== STRAVA_PROVIDER) continue;
    const owner = typeof row.user_id === "string" ? row.user_id.toLowerCase() : null;
    if (owner !== null && owner !== expectedUserId) continue;
    const activityId = normalizeStravaActivityId(row.activity_id);
    if (!activityId) continue;
    const status =
      row.status === "uploaded" || row.status === "failed" || row.status === "pending"
        ? row.status
        : null;
    if (!status) continue;
    const externalId = cleanText(row.external_activity_id, 128);
    const uploadedAt = normalizeTimestamp(row.uploaded_at);
    if (status === "uploaded" && (externalId === null || uploadedAt === null)) continue;
    links.push({
      activityId,
      status,
      externalActivityId: externalId,
      uploadedAt,
      lastError: cleanTag(row.last_error),
      updatedAt: normalizeTimestamp(row.updated_at),
    });
  }
  return links;
}

function toUploadStatus(record: ExternalUploadRecord): StravaUploadStatus {
  return {
    activityId: record.activityId,
    provider: STRAVA_PROVIDER,
    status: record.status,
    attempts: record.attempts,
    nextAttemptAt: record.nextAttemptAt,
    lastError: record.lastError,
    uploadedAt: record.uploadedAt,
    updatedAt: record.updatedAt,
  };
}

function statusForErrorCode(code: unknown): StravaError {
  switch (code) {
    case "not_connected":
      return stravaError("not_connected", "Strava isn't connected. Reconnect in Bike Locker → Account.");
    case "reconnect_required":
      return stravaError(
        "reconnect_required",
        "Reconnect Strava in Bike Locker → Account to upload rides.",
      );
    case "rate_limited":
      return stravaError("rate_limited", "Strava is rate limiting uploads. We'll retry automatically.");
    case "rejected":
    case "provider_rejected":
    case "invalid_input":
    case "invalid_activity":
      return stravaError("rejected", "Strava couldn't accept this ride.");
    case "activity_not_found":
      return stravaError("activity_not_found", "That ride isn't available in your cloud history yet.");
    case "service_unavailable":
    case "not_configured":
      return stravaError("service_unavailable", "Strava upload service isn't available right now.");
    case "unauthorized":
      return stravaError("unauthorized", "Sign in again to upload to Strava.");
    case "server_error":
      return stravaError("server_error", "Couldn't reach Strava. We'll retry automatically.");
    case "network":
      return stravaError("network", "Can't reach the cloud right now. We'll retry automatically.");
    case "oauth_failed":
      return stravaError("oauth_failed", "Couldn't connect Strava. Try again.");
    case "provider_disabled":
      return stravaError("not_configured", "Strava upload isn't configured on this server.");
    default:
      return stravaError("unknown", "Couldn't upload to Strava right now. Try again.");
  }
}

function readErrorStatus(error: unknown): number | null {
  if (!isRecord(error)) return null;
  const direct = error.status;
  if (typeof direct === "number" && Number.isFinite(direct)) return direct;
  const status = error.statusCode;
  if (typeof status === "number" && Number.isFinite(status)) return status;
  const context = error.context;
  if (isRecord(context)) {
    const contextStatus = context.status;
    if (typeof contextStatus === "number" && Number.isFinite(contextStatus)) return contextStatus;
  }
  return null;
}

function readErrorMessage(error: unknown): string | null {
  if (typeof error === "string") return error;
  if (!isRecord(error)) return null;
  return typeof error.message === "string" ? error.message : null;
}

function classifyInvokeFailure(error: unknown): InvokeFailure {
  const status = readErrorStatus(error);
  const text = (readErrorMessage(error) ?? "").toLowerCase();
  if (status === 404) {
    return {
      code: "service_unavailable",
      transient: false,
      tag: "service_unavailable",
      message: "Strava upload service isn't available right now.",
      permanentService: true,
    };
  }
  if (status === 401 || status === 403) {
    return {
      code: "unauthorized",
      transient: false,
      tag: "unauthorized",
      message: "Sign in again to upload to Strava.",
    };
  }
  if (status === 429 || text.includes("rate limit")) {
    return {
      code: "rate_limited",
      transient: true,
      tag: "rate_limited",
      message: "Strava is rate limiting uploads. We'll retry automatically.",
    };
  }
  if (status !== null && status >= 500) {
    return {
      code: "server_error",
      transient: true,
      tag: "server_error",
      message: "Couldn't reach Strava. We'll retry automatically.",
    };
  }
  if (status !== null && status >= 400) {
    return {
      code: "rejected",
      transient: false,
      tag: "rejected",
      message: "Strava couldn't accept this ride.",
    };
  }
  if (text.includes("timeout") || text.includes("aborted")) {
    return {
      code: "timeout",
      transient: true,
      tag: "timeout",
      message: "Can't reach the cloud right now. We'll retry automatically.",
    };
  }
  if (
    error instanceof TypeError ||
    text.includes("fetch") ||
    text.includes("network") ||
    text.includes("relay")
  ) {
    return {
      code: "network",
      transient: true,
      tag: "network",
      message: "Can't reach the cloud right now. We'll retry automatically.",
    };
  }
  return {
    code: "unknown",
    transient: true,
    tag: "unknown",
    message: "Couldn't reach Strava right now. We'll retry automatically.",
  };
}

function buildAuthorizeUrl(
  clientId: string,
  redirectUri: string,
  state: string,
): string {
  const url = new URL(STRAVA_AUTHORIZE_URL);
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("approval_prompt", "auto");
  url.searchParams.set("scope", STRAVA_SCOPES_QUERY);
  url.searchParams.set("state", state);
  return url.toString();
}

function mapCallbackError(query: CallbackQuery): StravaError {
  if (query.error === "access_denied") {
    return stravaError("oauth_cancelled", "Strava connection was cancelled.");
  }
  return stravaError("oauth_failed", "Strava connection wasn't completed. Try again.");
}

export class StravaService {
  private readonly options: StravaServiceOptions;
  private readonly store: LocalActivityStore | null;
  private readonly log: (message: string) => void;
  private readonly now: () => number;
  private readonly maxAttempts: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly minRetryDelayMs: number;
  private readonly connectTimeoutMs: number;

  private state: StravaState;
  private accountsConfigured: boolean;
  private currentUserId: string | null = null;
  private signedIn = false;
  private disposed = false;
  private flowToken = 0;
  private pendingFlow: PendingConnectFlow | null = null;
  private generation = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private uploadRunPromise: Promise<void> | null = null;
  private uploadRerun = false;
  private readonly inFlightUploads = new Map<string, Promise<UploadAttemptOutcome>>();
  private lastPublishedKey = "";

  constructor(options: StravaServiceOptions) {
    this.options = options;
    this.store = options.store;
    this.log = options.log ?? (() => {});
    this.now = options.now ?? (() => Date.now());
    this.maxAttempts = safePositiveInt(options.maxAttempts, DEFAULT_MAX_ATTEMPTS, 1);
    this.backoffBaseMs = safePositiveInt(options.backoffBaseMs, DEFAULT_BACKOFF_BASE_MS, 0);
    this.backoffMaxMs = safePositiveInt(options.backoffMaxMs, DEFAULT_BACKOFF_MAX_MS, this.backoffBaseMs);
    this.minRetryDelayMs = safePositiveInt(options.minRetryDelayMs, DEFAULT_MIN_RETRY_DELAY_MS, 0);
    this.connectTimeoutMs = safePositiveInt(options.connectTimeoutMs, OAUTH_TIMEOUT_MS, 1);
    this.accountsConfigured = options.accountsConfigured === true;
    const configured = this.accountsConfigured && options.config.configured;
    const status = !this.accountsConfigured
      ? "unavailable"
      : "signed_out";
    this.state = initialStravaState(status, configured);
  }

  // ---- Public API ----------------------------------------------------------

  getState(): StravaState {
    return cloneStravaState(this.state);
  }

  // Called synchronously from main's auth state callback. Only actual auth
  // scope changes reset connection/upload state; profile projection updates
  // (same user/status) are ignored.
  applyAuthState(auth: StravaAuthState): void {
    if (this.disposed) return;
    const accountsConfigured = auth.configured === true && auth.status !== "unavailable";
    const signedIn =
      accountsConfigured && auth.status === "signed_in" && normalizeStravaActivityId(auth.userId ?? "") !== null;
    const userId = signedIn ? normalizeStravaActivityId(auth.userId ?? "") : null;
    if (
      accountsConfigured === this.accountsConfigured &&
      signedIn === this.signedIn &&
      (signedIn ? userId : null) === this.currentUserId &&
      this.state.status === (!accountsConfigured ? "unavailable" : signedIn ? "signed_in" : "signed_out")
    ) {
      return;
    }
    const generation = ++this.generation;
    this.dropPendingFlow();
    this.clearRetryTimer();
    this.uploadRunPromise = null;
    this.uploadRerun = false;
    this.inFlightUploads.clear();
    this.accountsConfigured = accountsConfigured;
    this.signedIn = signedIn;
    this.currentUserId = signedIn ? userId : null;
    const configured = accountsConfigured && this.options.config.configured;
    const status = !accountsConfigured ? "unavailable" : signedIn ? "signed_in" : "signed_out";
    let uploads: StravaUploadStatus[] = [];
    if (signedIn && userId) uploads = this.loadUploads(userId);
    this.state = {
      status,
      configured,
      checking: false,
      connected: false,
      connection: null,
      pending: null,
      flowError: null,
      statusError: null,
      uploads,
    };
    if (signedIn && userId && configured) {
      this.state.checking = true;
      this.publish(true);
      if (this.options.getClient()) {
        void this.refreshConnection(generation, userId);
      } else {
        this.state.checking = false;
        this.state.statusError = "Can't check your Strava connection right now. Try again.";
        this.publish(true);
      }
      return;
    }
    this.publish(true);
  }

  async refresh(): Promise<StravaState> {
    if (this.disposed) return this.getState();
    if (!this.signedIn || !this.currentUserId || !this.state.configured) {
      return this.getState();
    }
    const generation = this.generation;
    const userId = this.currentUserId;
    if (!this.options.getClient()) {
      this.state.statusError = "Can't check your Strava connection right now. Try again.";
      this.publish(true);
      return this.getState();
    }
    if (this.state.connection === null) {
      this.state.checking = true;
      this.state.statusError = null;
      this.publish(true);
    }
    await this.refreshConnection(generation, userId);
    return this.getState();
  }

  async connect(): Promise<
    | { ok: true; state: StravaState; message: string }
    | { ok: false; error: StravaError; state: StravaState }
  > {
    const fail = (
      code: StravaErrorCode,
      message: string,
    ): { ok: false; error: StravaError; state: StravaState } => ({
      ok: false,
      error: stravaError(code, message),
      state: this.getState(),
    });
    if (this.disposed) return fail("unknown", "Strava connection is unavailable right now.");
    if (!this.accountsConfigured) {
      return fail("not_configured", "Strava upload needs a CafeRide account server.");
    }
    if (!this.state.configured || !this.options.config.clientId) {
      return fail("not_configured", "Strava upload isn't configured in this build.");
    }
    if (!this.signedIn || !this.currentUserId) {
      return fail("not_signed_in", "Sign in to your CafeRide account to connect Strava.");
    }
    if (this.state.connected) {
      return fail("already_connected", "Strava is already connected.");
    }
    const client = this.options.getClient();
    if (!client) {
      return fail("network", "Can't reach your account right now. Try again.");
    }
    const openExternal = this.options.openExternal;
    if (!openExternal) {
      return fail("oauth_failed", "Couldn't open your browser to connect Strava.");
    }
    this.dropPendingFlow();
    const token = ++this.flowToken;
    const oauthState = randomBytes(16).toString("hex");
    let redirectUri = "";
    const flow: PendingConnectFlow = {
      token,
      server: null as unknown as LoopbackCallbackServer,
      state: oauthState,
      redirectUri: "",
      exchangeError: null,
    };
    const createServer =
      this.options.createCallbackServer ??
      ((options: LoopbackCallbackServerOptions) => new LoopbackCallbackServer(options));
    const server = createServer({
      redirect: this.options.config.redirect,
      timeoutMs: this.connectTimeoutMs,
      onCallback: (query) => this.handleConnectCallback(client, flow, query),
    });
    flow.server = server;
    try {
      const started = await server.start();
      redirectUri = started.redirectUrl;
      flow.redirectUri = redirectUri;
    } catch {
      try {
        server.close();
      } catch {
        // best effort
      }
      return fail("callback_failed", "Couldn't start the local Strava connection listener.");
    }
    if (this.disposed || token !== this.flowToken) {
      try {
        server.close();
      } catch {
        // best effort
      }
      return fail("unknown", "Strava connection was interrupted. Try again.");
    }
    this.pendingFlow = flow;
    this.state.pending = { kind: "connect", since: this.now() };
    this.state.flowError = null;
    this.publish(true);
    const authorizationUrl = buildAuthorizeUrl(
      this.options.config.clientId,
      redirectUri,
      oauthState,
    );
    try {
      await openExternal(authorizationUrl);
    } catch {
      if (this.pendingFlow === flow) this.dropPendingFlow();
      const error = stravaError(
        "oauth_failed",
        "Couldn't open your browser to connect Strava.",
      );
      this.state.pending = null;
      this.state.flowError = error;
      this.publish(true);
      return { ok: false, error, state: this.getState() };
    }
    if (this.disposed || this.pendingFlow !== flow) {
      return fail("unknown", "Strava connection was interrupted. Try again.");
    }
    void this.watchPendingFlow(flow);
    return {
      ok: true,
      state: this.getState(),
      message: "Finish connecting Strava in your browser.",
    };
  }

  async cancelConnect(): Promise<StravaState> {
    if (this.disposed) return this.getState();
    if (this.pendingFlow) {
      this.dropPendingFlow();
      this.state.pending = null;
      this.state.flowError = null;
      this.publish(true);
    } else if (this.state.pending !== null || this.state.flowError !== null) {
      this.state.pending = null;
      this.state.flowError = null;
      this.publish(true);
    }
    return this.getState();
  }

  async disconnect(): Promise<
    | { ok: true; state: StravaState; message: string }
    | { ok: false; error: StravaError; state: StravaState }
  > {
    const fail = (
      code: StravaErrorCode,
      message: string,
    ): { ok: false; error: StravaError; state: StravaState } => ({
      ok: false,
      error: stravaError(code, message),
      state: this.getState(),
    });
    if (this.disposed) return fail("unknown", "Strava is unavailable right now.");
    if (!this.accountsConfigured) {
      return fail("not_configured", "Strava upload needs a CafeRide account server.");
    }
    if (!this.signedIn || !this.currentUserId) {
      return fail("not_signed_in", "Sign in to your CafeRide account to manage Strava.");
    }
    if (!this.state.connection) {
      return fail("not_connected", "Strava isn't connected.");
    }
    const client = this.options.getClient();
    if (!client) {
      return fail("network", "Can't reach your account right now. Try again.");
    }
    const generation = this.generation;
    const userId = this.currentUserId;
    let response: StravaCloudResponse;
    try {
      response = await client.invokeFunction(STRAVA_UPLOAD_CHANNELS.disconnect, {
        provider: STRAVA_PROVIDER,
      });
    } catch {
      return fail("network", "Can't reach your account right now. Try again.");
    }
    if (!this.isCurrent(generation, userId)) {
      return fail("unknown", "Your account changed. Try again.");
    }
    if (response.error) {
      const failure = classifyInvokeFailure(response.error);
      this.log(`disconnect failed: ${failure.tag}`);
      return fail(failure.code, failure.message);
    }
    const data = isRecord(response.data) ? response.data : {};
    if (data.ok !== true) {
      const mapped = statusForErrorCode(data.error);
      this.log(`disconnect rejected: ${cleanTag(data.error) ?? "unknown"}`);
      return fail(mapped.code, mapped.message);
    }
    this.dropPendingFlow();
    this.state.connection = null;
    this.state.connected = false;
    this.state.pending = null;
    this.state.flowError = null;
    this.state.statusError = null;
    this.state.checking = false;
    try {
      const cancelled = this.store?.cancelPendingExternalUploads(
        STRAVA_PROVIDER,
        userId,
        this.nowIso(),
        "disconnected",
      );
      if (cancelled && cancelled > 0) this.log(`cancelled ${cancelled} pending Strava upload(s)`);
    } catch {
      this.log("failed to cancel pending Strava uploads");
    }
    this.state.uploads = this.loadUploads(userId);
    this.clearRetryTimer();
    this.publish(true);
    return {
      ok: true,
      state: this.getState(),
      message: "Strava disconnected. Encrypted tokens were removed from your account.",
    };
  }

  async upload(activityId: string): Promise<
    | { ok: true; state: StravaState; message?: string; upload?: StravaUploadStatus }
    | { ok: false; error: StravaError; state: StravaState }
  > {
    const fail = (
      code: StravaErrorCode,
      message: string,
    ): { ok: false; error: StravaError; state: StravaState } => ({
      ok: false,
      error: stravaError(code, message),
      state: this.getState(),
    });
    const id = normalizeStravaActivityId(activityId);
    if (!id) return fail("invalid_activity", "That ride id isn't valid.");
    if (this.disposed) return fail("unknown", "Strava is unavailable right now.");
    if (!this.accountsConfigured || !this.state.configured) {
      return fail("not_configured", "Strava upload isn't configured in this build.");
    }
    if (!this.signedIn || !this.currentUserId) {
      return fail("not_signed_in", "Sign in to your CafeRide account to upload to Strava.");
    }
    if (!this.state.connected) {
      return fail("not_connected", "Connect Strava before uploading rides.");
    }
    if (!this.store) return fail("service_unavailable", "Local ride storage is unavailable.");
    const generation = this.generation;
    const userId = this.currentUserId;
    const activity = this.store.getActivity(id, { userId });
    if (!activity) {
      return fail("activity_not_found", "That ride wasn't found in your history.");
    }
    let intent: { record: ExternalUploadRecord; alreadyUploaded: boolean };
    try {
      intent = this.store.upsertExternalUploadIntent({
        provider: STRAVA_PROVIDER,
        activityId: id,
        userId,
        nowIso: this.nowIso(),
      });
    } catch {
      return fail("unknown", "Couldn't queue the Strava upload. Try again.");
    }
    this.refreshUploadsState(userId);
    this.publish(true);
    if (intent.alreadyUploaded) {
      return {
        ok: true,
        state: this.getState(),
        message: "This ride was already uploaded to Strava.",
        upload: toUploadStatus(intent.record),
      };
    }
    const outcome = await this.attemptActivity(id, generation, userId);
    this.scheduleRetryTimer();
    this.publish(true);
    if (!outcome.ok) {
      return { ok: false, error: outcome.error, state: this.getState() };
    }
    return {
      ok: true,
      state: this.getState(),
      message: outcome.message,
      upload: outcome.upload,
    };
  }

  async retry(
    activityId?: string,
  ): Promise<
    | { ok: true; state: StravaState; message?: string; upload?: StravaUploadStatus }
    | { ok: false; error: StravaError; state: StravaState }
  > {
    const fail = (
      code: StravaErrorCode,
      message: string,
    ): { ok: false; error: StravaError; state: StravaState } => ({
      ok: false,
      error: stravaError(code, message),
      state: this.getState(),
    });
    if (this.disposed) return fail("unknown", "Strava is unavailable right now.");
    if (!this.accountsConfigured || !this.state.configured) {
      return fail("not_configured", "Strava upload isn't configured in this build.");
    }
    if (!this.signedIn || !this.currentUserId) {
      return fail("not_signed_in", "Sign in to your CafeRide account to retry Strava uploads.");
    }
    if (!this.state.connected) {
      return fail("not_connected", "Connect Strava before retrying uploads.");
    }
    if (!this.store) return fail("service_unavailable", "Local ride storage is unavailable.");
    const generation = this.generation;
    const userId = this.currentUserId;
    if (activityId !== undefined) {
      const id = normalizeStravaActivityId(activityId);
      if (!id) return fail("invalid_activity", "That ride id isn't valid.");
      const activity = this.store.getActivity(id, { userId });
      if (!activity) return fail("activity_not_found", "That ride wasn't found in your history.");
      let intent: { record: ExternalUploadRecord; alreadyUploaded: boolean };
      try {
        intent = this.store.upsertExternalUploadIntent({
          provider: STRAVA_PROVIDER,
          activityId: id,
          userId,
          nowIso: this.nowIso(),
        });
      } catch {
        return fail("unknown", "Couldn't queue the Strava upload. Try again.");
      }
      this.refreshUploadsState(userId);
      this.publish(true);
      if (intent.alreadyUploaded) {
        return {
          ok: true,
          state: this.getState(),
          message: "This ride was already uploaded to Strava.",
          upload: toUploadStatus(intent.record),
        };
      }
      const outcome = await this.attemptActivity(id, generation, userId);
      this.scheduleRetryTimer();
      this.publish(true);
      if (!outcome.ok) return { ok: false, error: outcome.error, state: this.getState() };
      return {
        ok: true,
        state: this.getState(),
        message: outcome.message,
        upload: outcome.upload,
      };
    }
    try {
      this.store.reviveExternalUploads(STRAVA_PROVIDER, userId, this.nowIso());
    } catch {
      return fail("unknown", "Couldn't retry Strava uploads. Try again.");
    }
    this.refreshUploadsState(userId);
    this.publish(true);
    await this.kickUploads(generation, userId);
    this.publish(true);
    return {
      ok: true,
      state: this.getState(),
      message: "Retrying Strava uploads.",
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation += 1;
    this.dropPendingFlow();
    this.clearRetryTimer();
    this.inFlightUploads.clear();
    this.uploadRunPromise = null;
  }

  // ---- OAuth browser flow --------------------------------------------------

  private async handleConnectCallback(
    client: StravaCloudClient,
    flow: PendingConnectFlow,
    query: CallbackQuery,
  ): Promise<CallbackPage> {
    if (query.state !== flow.state) {
      const error = stravaError(
        "oauth_failed",
        "This Strava connection link didn't match. Try connecting again in CafeRide.",
      );
      flow.exchangeError = error;
      return { ok: false, title: "Strava wasn't connected", message: error.message };
    }
    if (query.error) {
      const error = mapCallbackError(query);
      flow.exchangeError = error;
      return { ok: false, title: "Strava wasn't connected", message: error.message };
    }
    if (!query.code) {
      const error = stravaError(
        "oauth_failed",
        "This Strava callback is missing its code. Try connecting again in CafeRide.",
      );
      flow.exchangeError = error;
      return { ok: false, title: "Strava wasn't connected", message: error.message };
    }
    const generation = this.generation;
    const userId = this.currentUserId;
    let response: StravaCloudResponse;
    try {
      response = await client.invokeFunction(STRAVA_UPLOAD_CHANNELS.connect, {
        code: query.code,
        redirectUri: flow.redirectUri,
      });
    } catch {
      const error = stravaError(
        "network",
        "Can't reach the cloud right now. Try connecting Strava again.",
      );
      flow.exchangeError = error;
      return { ok: false, title: "Strava wasn't connected", message: error.message };
    }
    if (!userId || !this.isCurrent(generation, userId)) {
      const error = stravaError("unknown", "Your account changed. Try connecting Strava again.");
      flow.exchangeError = error;
      return { ok: false, title: "Strava wasn't connected", message: error.message };
    }
    if (response.error) {
      const failure = classifyInvokeFailure(response.error);
      const error = stravaError(failure.code, failure.message);
      this.log(`connect failed: ${failure.tag}`);
      flow.exchangeError = error;
      return { ok: false, title: "Strava wasn't connected", message: error.message };
    }
    const data = isRecord(response.data) ? response.data : {};
    if (data.ok !== true) {
      const rawError = data.error;
      const mapped =
        rawError === "provider_rejected" || rawError === "invalid_redirect"
          ? stravaError("oauth_failed", "Couldn't connect Strava. Try again.")
          : rawError === "not_configured"
            ? stravaError("not_configured", "Strava upload isn't configured on this server.")
            : statusForErrorCode(rawError);
      this.log(`connect rejected: ${cleanTag(rawError) ?? "unknown"}`);
      flow.exchangeError = mapped;
      return { ok: false, title: "Strava wasn't connected", message: mapped.message };
    }
    const connection = parseConnectionMetadata(data.connection);
    if (!connection) {
      const error = statusForErrorCode("server_error");
      flow.exchangeError = error;
      return { ok: false, title: "Strava wasn't connected", message: error.message };
    }
    this.state.connection = connection;
    this.state.connected = connection.status === "active";
    this.state.checking = false;
    this.state.pending = null;
    this.state.flowError = null;
    this.state.statusError = null;
    this.state.uploads = this.loadUploads(userId);
    this.publish(true);
    this.scheduleRetryTimer();
    return {
      ok: true,
      title: "Strava connected",
      message: "You can close this tab and return to CafeRide.",
    };
  }

  private async watchPendingFlow(flow: PendingConnectFlow): Promise<void> {
    const outcome: LoopbackOutcome = await flow.server.wait();
    try {
      flow.server.close();
    } catch {
      // best effort
    }
    if (this.disposed || this.pendingFlow !== flow || this.flowToken !== flow.token) return;
    this.pendingFlow = null;
    this.flowToken += 1;
    if (outcome.kind === "timeout") {
      this.state.pending = null;
      this.state.flowError = stravaError("oauth_timeout", "Strava connection timed out. Try again.");
      this.publish(true);
      return;
    }
    if (outcome.kind === "cancelled") {
      if (this.state.pending !== null) this.state.pending = null;
      this.publish(true);
      return;
    }
    if (outcome.kind === "error") {
      this.state.pending = null;
      this.state.flowError = flow.exchangeError ?? mapCallbackError({
        code: null,
        error: outcome.error,
        errorDescription: outcome.description,
        flowId: null,
        state: flow.state,
      });
      this.publish(true);
      return;
    }
    // Code callback: handleConnectCallback already completed or recorded error.
    this.state.pending = null;
    if (!this.state.connected) {
      this.state.flowError = flow.exchangeError ?? stravaError("oauth_failed", "Couldn't connect Strava. Try again.");
    } else {
      this.state.flowError = null;
    }
    this.publish(true);
  }

  private dropPendingFlow(): void {
    this.flowToken += 1;
    const flow = this.pendingFlow;
    this.pendingFlow = null;
    if (flow) {
      try {
        flow.server.close();
      } catch {
        // best effort
      }
    }
  }

  // ---- Connection metadata + upload link reconciliation --------------------

  private async refreshConnection(generation: number, userId: string): Promise<void> {
    const client = this.options.getClient();
    if (!client) {
      if (!this.isCurrent(generation, userId)) return;
      this.state.checking = false;
      this.state.statusError = "Can't check your Strava connection right now. Try again.";
      this.publish(true);
      return;
    }
    const generationAtStart = generation;
    let connection: StravaConnection | null = null;
    let connectionError: string | null = null;
    try {
      const response = await client.listConnections();
      if (!this.isCurrent(generationAtStart, userId)) return;
      if (response.error) {
        connectionError = "Couldn't check your Strava connection right now.";
        this.log("connection refresh failed");
      } else {
        connection = parseConnectionRows(response.data);
      }
    } catch {
      if (!this.isCurrent(generationAtStart, userId)) return;
      connectionError = "Couldn't check your Strava connection right now.";
      this.log("connection refresh failed");
    }
    if (!this.isCurrent(generationAtStart, userId)) return;
    let statusError = connectionError;
    try {
      const linksResponse = await client.listActivityLinks(userId);
      if (!this.isCurrent(generationAtStart, userId)) return;
      if (linksResponse.error) {
        statusError = statusError ?? "Couldn't refresh Strava upload status right now.";
        this.log("upload link refresh failed");
      } else if (this.store) {
        const links = parseCloudLinkRows(linksResponse.data, userId);
        try {
          this.store.reconcileExternalUploads(
            STRAVA_PROVIDER,
            userId,
            links,
            this.nowIso(),
          );
        } catch {
          this.log("upload link merge failed");
        }
      }
    } catch {
      if (!this.isCurrent(generationAtStart, userId)) return;
      statusError = statusError ?? "Couldn't refresh Strava upload status right now.";
      this.log("upload link refresh failed");
    }
    if (!this.isCurrent(generationAtStart, userId)) return;
    if (connectionError === null) this.state.connection = connection;
    this.state.connected = this.state.connection?.status === "active";
    this.state.checking = false;
    this.state.statusError = statusError;
    this.state.uploads = this.loadUploads(userId);
    this.publish(true);
    if (this.state.connected) {
      this.scheduleRetryTimer();
      const due = this.store ? this.store.listDueExternalUploads(
        STRAVA_PROVIDER,
        userId,
        this.nowIso(),
        1,
      ) : [];
      if (due.length > 0) void this.kickUploads(generation, userId);
    }
  }

  // ---- Upload attempts + retry loop ----------------------------------------

  private async attemptActivity(
    activityId: string,
    generation: number,
    userId: string,
  ): Promise<UploadAttemptOutcome> {
    const existing = this.inFlightUploads.get(activityId);
    if (existing) return existing;
    const promise = this.performUpload(activityId, generation, userId).finally(() => {
      if (this.inFlightUploads.get(activityId) === promise) {
        this.inFlightUploads.delete(activityId);
      }
    });
    this.inFlightUploads.set(activityId, promise);
    return promise;
  }

  private async performUpload(
    activityId: string,
    generation: number,
    userId: string,
  ): Promise<UploadAttemptOutcome> {
    const store = this.store;
    const client = this.options.getClient();
    if (!store) {
      return { ok: false, error: stravaError("service_unavailable", "Local ride storage is unavailable.") };
    }
    if (!this.signedIn || !this.state.connected) {
      return { ok: false, error: stravaError("not_connected", "Connect Strava before uploading rides.") };
    }
    if (!client) {
      return { ok: false, error: stravaError("network", "Can't reach the cloud right now. Try again.") };
    }
    const activity = store.getActivity(activityId, { userId });
    if (!activity) {
      const record = store.recordExternalUploadFailure({
        provider: STRAVA_PROVIDER,
        activityId,
        userId,
        errorTag: "invalid_activity",
        nextAttemptAt: null,
        failed: true,
        nowIso: this.nowIso(),
      });
      return {
        ok: false,
        error: stravaError("activity_not_found", "That ride wasn't found in your history."),
        upload: record ? toUploadStatus(record) : undefined,
      };
    }
    if (activity.uploadState !== "synced") {
      if (this.options.syncNow) {
        try {
          await this.options.syncNow();
        } catch {
          this.log("pre-upload cloud sync failed");
        }
      }
      if (!this.isCurrent(generation, userId)) {
        return { ok: false, error: stravaError("unknown", "Your account changed. Try again.") };
      }
      const afterSync = store.getActivity(activityId, { userId });
      if (!afterSync) {
        return { ok: false, error: stravaError("activity_not_found", "That ride wasn't found in your history.") };
      }
      if (afterSync.uploadState !== "synced") {
        const record = this.recordFailure(activityId, userId, "not_synced", false);
        if (!record) return { ok: false, error: stravaError("unknown", "Couldn't queue the Strava upload.") };
        this.refreshUploadsState(userId);
        this.publish(true);
        const upload = toUploadStatus(record);
        return upload.status === "failed"
          ? {
              ok: true,
              status: "failed",
              upload,
              message: "Couldn't sync this ride to your CafeRide account yet. Strava upload failed.",
            }
          : {
              ok: true,
              status: "pending",
              upload,
              message: "Waiting for CafeRide cloud sync before uploading to Strava. We'll retry automatically.",
            };
      }
    }
    let response: StravaCloudResponse;
    try {
      response = await client.invokeFunction(STRAVA_UPLOAD_CHANNELS.upload, {
        activityId,
      });
    } catch (error) {
      if (!this.isCurrent(generation, userId)) {
        return { ok: false, error: stravaError("unknown", "Your account changed. Try again.") };
      }
      const failure = classifyInvokeFailure(error);
      return this.applyTransientOrFailed(activityId, userId, failure);
    }
    if (!this.isCurrent(generation, userId)) {
      return { ok: false, error: stravaError("unknown", "Your account changed. Try again.") };
    }
    if (response.error) {
      const failure = classifyInvokeFailure(response.error);
      return this.applyTransientOrFailed(activityId, userId, failure);
    }
    const data = isRecord(response.data) ? response.data : {};
    if (data.ok !== true) {
      const tag = cleanTag(data.error) ?? "unknown";
      const mapped = statusForErrorCode(data.error);
      this.log(`upload rejected: ${tag}`);
      const record = store.recordExternalUploadFailure({
        provider: STRAVA_PROVIDER,
        activityId,
        userId,
        errorTag: tag,
        nextAttemptAt: null,
        failed: true,
        nowIso: this.nowIso(),
      });
      this.refreshUploadsState(userId);
      this.publish(true);
      return {
        ok: false,
        error: mapped,
        upload: record ? toUploadStatus(record) : undefined,
      };
    }
    const status = typeof data.status === "string" ? data.status : "";
    if (status === "uploaded" || status === "already_uploaded") {
      const externalId = cleanText(data.externalActivityId, 128);
      if (!externalId) {
        const record = this.recordFailure(activityId, userId, "unknown", false);
        const upload = record ? toUploadStatus(record) : undefined;
        return upload && upload.status === "failed"
          ? { ok: true, status: "failed", upload, message: "Couldn't upload to Strava right now. Try again." }
          : upload
            ? { ok: true, status: "pending", upload, message: "Couldn't upload to Strava right now. We'll retry automatically." }
            : { ok: false, error: stravaError("unknown", "Couldn't upload to Strava right now. Try again.") };
      }
      let record: ExternalUploadRecord;
      try {
        record = store.completeExternalUpload({
          provider: STRAVA_PROVIDER,
          activityId,
          userId,
          externalActivityId: externalId,
          uploadedAt: normalizeTimestamp(data.uploadedAt) ?? undefined,
          nowIso: this.nowIso(),
        });
      } catch {
        return { ok: false, error: stravaError("unknown", "Couldn't save the Strava upload status.") };
      }
      this.refreshUploadsState(userId);
      this.publish(true);
      const upload = toUploadStatus(record);
      const already = data.already === true || status === "already_uploaded";
      return {
        ok: true,
        status: "uploaded",
        upload,
        message: already
          ? "This ride was already uploaded to Strava."
          : "Uploaded to Strava.",
      };
    }
    if (status === "pending") {
      const hintSeconds =
        typeof data.retryAfterSeconds === "number" && Number.isFinite(data.retryAfterSeconds)
          ? data.retryAfterSeconds
          : null;
      const tag = cleanTag(data.errorCode) ?? "unknown";
      const record = this.recordFailure(activityId, userId, tag, false, hintSeconds);
      if (!record) return { ok: false, error: stravaError("unknown", "Couldn't save the Strava upload status.") };
      this.refreshUploadsState(userId);
      this.publish(true);
      const upload = toUploadStatus(record);
      return upload.status === "failed"
        ? {
            ok: true,
            status: "failed",
            upload,
            message: "Couldn't reach Strava right now. Check History to try again.",
          }
        : {
            ok: true,
            status: "pending",
            upload,
            message: "Queued for Strava — we'll retry automatically if it doesn't finish.",
          };
    }
    if (status === "failed") {
      const tag = cleanTag(data.errorCode) ?? "rejected";
      const mapped = statusForErrorCode(data.errorCode);
      const record = store.recordExternalUploadFailure({
        provider: STRAVA_PROVIDER,
        activityId,
        userId,
        errorTag: tag,
        nextAttemptAt: null,
        failed: true,
        nowIso: this.nowIso(),
      });
      this.refreshUploadsState(userId);
      this.publish(true);
      if (tag === "reconnect_required" || tag === "not_connected") {
        void this.refreshConnection(generation, userId);
      }
      return {
        ok: true,
        status: "failed",
        upload: record ? toUploadStatus(record) : ({
          activityId,
          provider: STRAVA_PROVIDER,
          status: "failed",
          attempts: 1,
          nextAttemptAt: null,
          lastError: tag,
          uploadedAt: null,
          updatedAt: this.nowIso(),
        } as StravaUploadStatus),
        message: mapped.message,
      };
    }
    // Unexpected response shape: treat like a transient server failure.
    return this.applyTransientOrFailed(activityId, userId, {
      code: "server_error",
      transient: true,
      tag: "server_error",
      message: "Couldn't reach Strava. We'll retry automatically.",
    });
  }

  private applyTransientOrFailed(
    activityId: string,
    userId: string,
    failure: InvokeFailure,
  ): UploadAttemptOutcome {
    this.log(`upload failed: ${failure.tag}`);
    const record = failure.transient
      ? this.recordFailure(activityId, userId, failure.tag, false)
      : this.recordFailure(activityId, userId, failure.tag, true);
    this.refreshUploadsState(userId);
    this.publish(true);
    if (!record) {
      return { ok: false, error: stravaError("unknown", "Couldn't save the Strava upload status.") };
    }
    const upload = toUploadStatus(record);
    if (upload.status === "failed") {
      return { ok: true, status: "failed", upload, message: failure.message };
    }
    if (!failure.transient) {
      return { ok: false, error: stravaError(failure.code, failure.message), upload };
    }
    return { ok: true, status: "pending", upload, message: failure.message };
  }

  private recordFailure(
    activityId: string,
    userId: string,
    tag: string,
    failed: boolean,
    hintSeconds: number | null = null,
  ): ExternalUploadRecord | null {
    const store = this.store;
    if (!store) return null;
    const current = store.getExternalUpload(STRAVA_PROVIDER, activityId, userId);
    const nextAttempts = (current?.attempts ?? 0) + 1;
    const exhausted = nextAttempts >= this.maxAttempts;
    const permanent = failed || exhausted;
    let nextAttemptAt: string | null = null;
    if (!permanent) {
      const backoffMs = Math.min(
        this.backoffMaxMs,
        this.backoffBaseMs * 2 ** Math.max(0, nextAttempts - 1),
      );
      const hintMs =
        hintSeconds !== null && Number.isFinite(hintSeconds) && hintSeconds > 0
          ? Math.min(MAX_RETRY_HINT_MS, hintSeconds * 1000)
          : 0;
      const delay = Math.max(backoffMs, hintMs);
      nextAttemptAt = new Date(this.now() + delay).toISOString();
    }
    try {
      return store.recordExternalUploadFailure({
        provider: STRAVA_PROVIDER,
        activityId,
        userId,
        errorTag: tag,
        nextAttemptAt,
        failed: permanent,
        nowIso: this.nowIso(),
      });
    } catch {
      this.log("failed to record Strava upload failure");
      return null;
    }
  }

  // Processes due pending rows sequentially (timer-driven or manual retry).
  private kickUploads(generation: number, userId: string): Promise<void> {
    if (!this.isCurrent(generation, userId) || !this.state.connected) return Promise.resolve();
    if (this.uploadRunPromise) {
      this.uploadRerun = true;
      return this.uploadRunPromise;
    }
    const run = (async (): Promise<void> => {
      do {
        this.uploadRerun = false;
        if (!this.isCurrent(generation, userId) || !this.state.connected) return;
        if (!this.store) return;
        let due: ExternalUploadRecord[] = [];
        try {
          due = this.store.listDueExternalUploads(
            STRAVA_PROVIDER,
            userId,
            this.nowIso(),
            10,
          );
        } catch {
          this.log("failed to read due Strava uploads");
          return;
        }
        for (const row of due) {
          if (!this.isCurrent(generation, userId) || !this.state.connected) return;
          await this.attemptActivity(row.activityId, generation, userId);
        }
        if (!this.isCurrent(generation, userId)) return;
        this.refreshUploadsState(userId);
        this.publish(true);
      } while (this.uploadRerun && this.isCurrent(generation, userId) && this.state.connected);
    })()
      .catch(() => {
        this.log("Strava upload retry pass failed unexpectedly");
      })
      .finally(() => {
        if (this.uploadRunPromise === run) {
          this.uploadRunPromise = null;
          if (!this.disposed) this.scheduleRetryTimer();
        }
      });
    this.uploadRunPromise = run;
    return run;
  }

  private scheduleRetryTimer(): void {
    this.clearRetryTimer();
    if (this.disposed || !this.signedIn || !this.currentUserId || !this.state.connected) return;
    if (!this.store) return;
    const userId = this.currentUserId;
    const generation = this.generation;
    let next: { pending: number; immediate: boolean; earliest: string | null };
    try {
      next = this.store.nextPendingExternalUpload(STRAVA_PROVIDER, userId);
    } catch {
      return;
    }
    if (next.pending <= 0) return;
    let delay = this.minRetryDelayMs;
    if (!next.immediate && next.earliest !== null) {
      const dueMs = Date.parse(next.earliest);
      if (Number.isFinite(dueMs)) delay = Math.max(this.minRetryDelayMs, dueMs - this.now());
    }
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.isCurrent(generation, userId) || !this.state.connected) return;
      void this.kickUploads(generation, userId);
    }, delay);
    unrefTimer(this.retryTimer);
  }

  private clearRetryTimer(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  // ---- State helpers -------------------------------------------------------

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private isCurrent(generation: number, userId: string): boolean {
    return (
      !this.disposed &&
      generation === this.generation &&
      this.signedIn &&
      this.currentUserId === userId
    );
  }

  private loadUploads(userId: string): StravaUploadStatus[] {
    if (!this.store) return [];
    try {
      return this.store
        .listExternalUploads(STRAVA_PROVIDER, userId)
        .map(toUploadStatus);
    } catch {
      this.log("failed to read local Strava uploads");
      return [];
    }
  }

  private refreshUploadsState(userId: string): void {
    this.state.uploads = this.loadUploads(userId);
  }

  private publish(force = false): void {
    if (this.disposed) return;
    this.state.connected =
      this.signedIn && this.state.connection !== null && this.state.connection.status === "active";
    const snapshot = this.getState();
    const key = JSON.stringify(snapshot);
    if (!force && key === this.lastPublishedKey) return;
    this.lastPublishedKey = key;
    try {
      this.options.onChange?.(snapshot);
    } catch {
      // A broken listener must never break Strava state transitions.
    }
  }
}
