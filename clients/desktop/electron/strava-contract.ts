// Shared Strava upload contract: IPC channel names, projected state, action
// result shapes and boundary validators. Pure TypeScript with zero runtime
// imports so Electron main, the sandbox-safe preload (type-only imports) and
// the Vite-bundled renderer share one contract.
//
// This boundary only carries projected Strava state: connection metadata
// (never tokens), upload states, pending OAuth and generic errors. Tokens,
// service-role operations and Strava secrets stay in server-side Edge
// Functions; the renderer never talks to Supabase or Strava directly.

export const STRAVA_CHANNELS = {
  getState: "strava:get-state",
  refresh: "strava:refresh",
  connect: "strava:connect",
  cancelConnect: "strava:cancel-connect",
  disconnect: "strava:disconnect",
  upload: "strava:upload",
  retry: "strava:retry",
  changed: "strava:changed",
} as const;

export type StravaChannel = (typeof STRAVA_CHANNELS)[keyof typeof STRAVA_CHANNELS];

export type StravaAuthStatus = "unavailable" | "signed_out" | "signed_in";
export type StravaConnectionStatus = "active" | "expired" | "revoked" | "error";
export type StravaUploadState = "pending" | "uploaded" | "failed";

export type StravaErrorCode =
  | "not_configured"
  | "not_signed_in"
  | "already_connected"
  | "not_connected"
  | "invalid_input"
  | "invalid_activity"
  | "activity_not_found"
  | "oauth_cancelled"
  | "oauth_timeout"
  | "oauth_failed"
  | "callback_failed"
  | "network"
  | "timeout"
  | "rate_limited"
  | "server_error"
  | "unauthorized"
  | "service_unavailable"
  | "rejected"
  | "reconnect_required"
  | "disconnected"
  | "unknown";

// Short error tags stored in SQLite / sent by the worker. Raw provider
// responses and tokens are never stored or projected.
export type StravaUploadErrorTag =
  | "network"
  | "timeout"
  | "rate_limited"
  | "server_error"
  | "unauthorized"
  | "service_unavailable"
  | "rejected"
  | "reconnect_required"
  | "not_connected"
  | "not_synced"
  | "disconnected"
  | "invalid_activity"
  | "unknown";

export interface StravaError {
  code: StravaErrorCode;
  // Generic, user-facing text. Never carries server internals or secrets.
  message: string;
}

export interface StravaConnection {
  status: StravaConnectionStatus;
  scopes: string[];
  connectedAt: string | null;
  lastSyncAt: string | null;
  expiresAt: string | null;
}

export interface StravaUploadStatus {
  activityId: string;
  provider: "strava";
  status: StravaUploadState;
  attempts: number;
  nextAttemptAt: string | null;
  // Short tag only (see StravaUploadErrorTag); never raw Strava/server text.
  lastError: string | null;
  uploadedAt: string | null;
  updatedAt: string | null;
}

export interface StravaState {
  // Auth status of the underlying CafeRide account.
  status: StravaAuthStatus;
  // Strava client id + CafeRide account server are configured in this build.
  configured: boolean;
  // A connection metadata check is in flight for the signed-in ride.
  checking: boolean;
  // Signed in + an active Strava connection exists. Only this state may show
  // the post-ride upload prompt.
  connected: boolean;
  connection: StravaConnection | null;
  pending: { kind: "connect"; since: number } | null;
  // Failure from the browser OAuth connection flow.
  flowError: StravaError | null;
  // Generic non-fatal error while checking connection/upload metadata.
  statusError: string | null;
  // Account-scoped local upload records (pending/uploaded/failed), newest
  // first. Empty while signed out/unavailable.
  uploads: StravaUploadStatus[];
}

export type StravaActionResult =
  | {
      ok: true;
      state: StravaState;
      message?: string;
      upload?: StravaUploadStatus;
    }
  | { ok: false; error: StravaError; state?: StravaState };

export interface CaferideStravaBridge {
  getState(): Promise<StravaState>;
  refresh(): Promise<StravaState>;
  connect(): Promise<StravaActionResult>;
  cancelConnect(): Promise<StravaState>;
  disconnect(): Promise<StravaActionResult>;
  upload(activityId: string): Promise<StravaActionResult>;
  retry(activityId?: string): Promise<StravaActionResult>;
  onChange(callback: (state: StravaState) => void): () => void;
}

export const STRAVA_PROVIDER = "strava" as const;
export const STRAVA_UPLOAD_CHANNELS = {
  connect: "strava-connect",
  upload: "strava-upload",
  disconnect: "strava-disconnect",
} as const;

export function stravaError(code: StravaErrorCode, message: string): StravaError {
  return { code, message };
}

export function unavailableStravaState(): StravaState {
  return {
    status: "unavailable",
    configured: false,
    checking: false,
    connected: false,
    connection: null,
    pending: null,
    flowError: null,
    statusError: null,
    uploads: [],
  };
}

export function initialStravaState(status: StravaAuthStatus, configured: boolean): StravaState {
  return {
    status,
    configured,
    checking: false,
    connected: false,
    connection: null,
    pending: null,
    flowError: null,
    statusError: null,
    uploads: [],
  };
}

export function cloneStravaConnection(connection: StravaConnection | null): StravaConnection | null {
  return connection
    ? {
        status: connection.status,
        scopes: [...connection.scopes],
        connectedAt: connection.connectedAt,
        lastSyncAt: connection.lastSyncAt,
        expiresAt: connection.expiresAt,
      }
    : null;
}

export function cloneStravaState(state: StravaState): StravaState {
  return {
    status: state.status,
    configured: state.configured,
    checking: state.checking,
    connected: state.connected,
    connection: cloneStravaConnection(state.connection),
    pending: state.pending ? { ...state.pending } : null,
    flowError: state.flowError ? { ...state.flowError } : null,
    statusError: state.statusError,
    uploads: state.uploads.map((upload) => ({ ...upload })),
  };
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeStravaActivityId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  return UUID_RE.test(trimmed) ? trimmed : null;
}
