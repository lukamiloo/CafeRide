// Electron glue for Strava upload: opens the shared local SQLite store (for
// per-account upload status), borrows the authenticated Supabase client from
// AuthService (main only), launches the system browser for OAuth, registers
// the typed IPC handlers and forwards auth changes. Every handler resolves to
// a typed state/result object and never rejects. Strava tokens/secrets never
// exist here — only Edge Functions hold and refresh them.
import { ipcMain, shell } from "electron";
import { normalizeUuid } from "./activity-contract";
import type { AuthState } from "./auth-contract";
import type { AuthService } from "./auth-service";
import {
  openLocalActivityStore,
  resolveLocalDbPath,
  type LocalActivityStore,
} from "./local-store";
import { createSupabaseStravaClient } from "./strava-client";
import { resolveStravaConfig, stravaConfigDiagnostic } from "./strava-config";
import {
  STRAVA_CHANNELS,
  initialStravaState,
  stravaError,
  type StravaActionResult,
  type StravaState,
} from "./strava-contract";
import {
  StravaService,
  type StravaAuthState,
  type StravaCloudClient,
} from "./strava-service";

export interface RegisterStravaIpcOptions {
  authService: AuthService;
  dbPath?: string;
  env?: Record<string, string | undefined>;
  openExternal?: (url: string) => Promise<void> | void;
  syncNow?: () => Promise<unknown>;
  onChange?: (state: StravaState) => void;
  log?: (message: string) => void;
}

export interface StravaRuntime {
  readonly service: StravaService;
  handleAuthState: (state: AuthState) => void;
  dispose: () => void;
}

export function toStravaAuthState(state: AuthState): StravaAuthState {
  const userId =
    state.status === "signed_in" ? normalizeUuid(state.user?.id ?? "") : null;
  return {
    configured: state.configured === true && state.status !== "unavailable",
    status: state.status,
    userId,
  };
}

function fallbackState(
  configured: boolean,
  signedIn: boolean,
): StravaState {
  return initialStravaState(configured ? (signedIn ? "signed_in" : "signed_out") : "unavailable", configured);
}

export function registerStravaIpc(options: RegisterStravaIpcOptions): StravaRuntime {
  const log =
    options.log ??
    ((message: string) => console.warn(`[caferide] strava: ${message}`));
  const accountsConfigured = options.authService.config.configured;
  const config = resolveStravaConfig(options.env ?? process.env, accountsConfigured);
  const diagnostic = stravaConfigDiagnostic(config);
  if (diagnostic) log(diagnostic);

  let store: LocalActivityStore | null = null;
  try {
    store = openLocalActivityStore(options.dbPath ?? resolveLocalDbPath());
  } catch {
    log("local ride storage unavailable; Strava upload status will not persist");
    store = null;
  }

  const getClient = (): StravaCloudClient | null => {
    const client = options.authService.getCloudClient();
    return client ? createSupabaseStravaClient(client) : null;
  };

  const service = new StravaService({
    store,
    getClient,
    config,
    accountsConfigured,
    openExternal: options.openExternal ?? ((url) => shell.openExternal(url)),
    syncNow: options.syncNow,
    log,
    onChange: (state) => options.onChange?.(state),
  });

  const fallbackError = (): StravaActionResult => ({
    ok: false,
    error: stravaError("unknown", "Strava is unavailable right now."),
    state: service.getState(),
  });

  const getState = (): StravaState => {
    try {
      return service.getState();
    } catch {
      return fallbackState(config.configured, false);
    }
  };
  const refresh = async (): Promise<StravaState> => {
    try {
      return await service.refresh();
    } catch {
      return getState();
    }
  };
  const connect = async (): Promise<StravaActionResult> => {
    try {
      return await service.connect();
    } catch {
      return fallbackError();
    }
  };
  const cancelConnect = async (): Promise<StravaState> => {
    try {
      return await service.cancelConnect();
    } catch {
      return getState();
    }
  };
  const disconnect = async (): Promise<StravaActionResult> => {
    try {
      return await service.disconnect();
    } catch {
      return fallbackError();
    }
  };
  const upload = async (_event: unknown, payload: unknown): Promise<StravaActionResult> => {
    try {
      return await service.upload(typeof payload === "string" ? payload : "");
    } catch {
      return fallbackError();
    }
  };
  const retry = async (_event: unknown, payload: unknown): Promise<StravaActionResult> => {
    try {
      if (payload === undefined || payload === null) return await service.retry();
      if (typeof payload !== "string") {
        return {
          ok: false,
          error: stravaError("invalid_activity", "That ride id isn't valid."),
          state: service.getState(),
        };
      }
      return await service.retry(payload);
    } catch {
      return fallbackError();
    }
  };

  const handlers: Array<[string, (event: unknown, payload?: unknown) => unknown]> = [
    [STRAVA_CHANNELS.getState, () => getState()],
    [STRAVA_CHANNELS.refresh, () => refresh()],
    [STRAVA_CHANNELS.connect, () => connect()],
    [STRAVA_CHANNELS.cancelConnect, () => cancelConnect()],
    [STRAVA_CHANNELS.disconnect, () => disconnect()],
    [STRAVA_CHANNELS.upload, upload],
    [STRAVA_CHANNELS.retry, retry],
  ];
  for (const [channel, handler] of handlers) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, handler);
  }

  // Seed the initial local-only/signed-out projection before any window loads;
  // AuthService.init() later emits the restored session via main's callback.
  service.applyAuthState({
    configured: accountsConfigured,
    status: accountsConfigured ? "signed_out" : "unavailable",
    userId: null,
  });

  return {
    service,
    handleAuthState: (state: AuthState) => {
      service.applyAuthState(toStravaAuthState(state));
    },
    dispose: () => {
      for (const [channel] of handlers) ipcMain.removeHandler(channel);
      service.dispose();
      if (store) {
        try {
          store.close();
        } catch {
          // Closing on quit is best-effort.
        }
        store = null;
      }
    },
  };
}
