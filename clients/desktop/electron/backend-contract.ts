// Shared contract for the main-process backend process manager and the narrow
// preload bridge that exposes the runtime backend WebSocket address/status.
// Pure TypeScript with zero runtime imports so Electron main, sandbox-safe
// preloads (type-only imports + literal channels) and renderer tests can all
// share one contract. No secrets or raw process output ever cross this bridge.

export const BACKEND_CHANNELS = {
  getState: "backend:get-state",
  getStateSync: "backend:get-state-sync",
  stateChanged: "backend:state-changed",
} as const;

export type BackendChannel = (typeof BACKEND_CHANNELS)[keyof typeof BACKEND_CHANNELS];

export const DEFAULT_BACKEND_PORT = 9002;
export const DEFAULT_BACKEND_WS_URL = `ws://localhost:${DEFAULT_BACKEND_PORT}`;

// external — an already-running backend (dev.sh / browser / E2E override);
// starting — managed process spawned and waiting for its port to listen;
// ready — managed backend accepted its WebSocket listener;
// restarting — unexpected exit, capped-backoff restart scheduled;
// error — fatal startup/runtime failure (user-facing message in renderer);
// stopped — clean shutdown while the app is quitting.
export type BackendStatus =
  | "external"
  | "starting"
  | "ready"
  | "restarting"
  | "error"
  | "stopped";

export type BackendErrorCode =
  | "binary_missing"
  | "binary_not_executable"
  | "library_missing"
  | "port_conflict"
  | "start_failed"
  | "crashed_repeatedly";

export interface BackendState {
  status: BackendStatus;
  managed: boolean;
  // Loopback ws:// URL the dashboard and HUD connect to. Intentionally the
  // only runtime connection detail exposed to the renderer.
  wsUrl: string;
  error: BackendErrorCode | null;
  // 0 unless a managed backend is restarting; used for diagnostics/status UI.
  restartAttempt: number;
}

export interface CaferideBackendBridge {
  // Snapshot captured synchronously in the preload so the renderer knows the
  // backend URL before starting its TelemetryClient.
  initialState: BackendState;
  getState(): Promise<BackendState>;
  onChange(callback: (state: BackendState) => void): () => void;
}

export function defaultBackendState(
  overrides: Partial<BackendState> = {},
): BackendState {
  return {
    status: "external",
    managed: false,
    wsUrl: DEFAULT_BACKEND_WS_URL,
    error: null,
    restartAttempt: 0,
    ...overrides,
  };
}

const BACKEND_STATUSES: readonly BackendStatus[] = [
  "external",
  "starting",
  "ready",
  "restarting",
  "error",
  "stopped",
];

const BACKEND_ERRORS: readonly BackendErrorCode[] = [
  "binary_missing",
  "binary_not_executable",
  "library_missing",
  "port_conflict",
  "start_failed",
  "crashed_repeatedly",
];

export function isBackendStatus(value: unknown): value is BackendStatus {
  return typeof value === "string" && (BACKEND_STATUSES as readonly string[]).includes(value);
}

export function isBackendErrorCode(value: unknown): value is BackendErrorCode {
  return typeof value === "string" && (BACKEND_ERRORS as readonly string[]).includes(value);
}

export function asBackendState(value: unknown): BackendState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Partial<BackendState>;
  if (!isBackendStatus(raw.status)) return null;
  if (typeof raw.managed !== "boolean") return null;
  if (typeof raw.wsUrl !== "string" || raw.wsUrl.length > 512) return null;
  if (raw.error !== null && !isBackendErrorCode(raw.error)) return null;
  if (
    typeof raw.restartAttempt !== "number" ||
    !Number.isInteger(raw.restartAttempt) ||
    raw.restartAttempt < 0 ||
    raw.restartAttempt > 100
  ) {
    return null;
  }
  return {
    status: raw.status,
    managed: raw.managed,
    wsUrl: raw.wsUrl,
    error: raw.error,
    restartAttempt: raw.restartAttempt,
  };
}
