// Electron glue for cloud ride sync: opens the local SQLite store, borrows the
// authenticated Supabase client from AuthService (main-process only), exposes
// the typed sync IPC handlers and forwards status/viewer changes to main.ts.
// All sync logic lives in sync-service.ts (Electron-free).
import { ipcMain } from "electron";
import { normalizeUuid } from "./activity-contract";
import type { AuthState } from "./auth-contract";
import type { AuthService } from "./auth-service";
import {
  openLocalActivityStore,
  resolveLocalDbPath,
  type LocalActivityStore,
} from "./local-store";
import { createSupabaseSyncClient } from "./sync-client";
import {
  SYNC_CHANNELS,
  idleSyncStatus,
  type SyncStatus,
} from "./sync-contract";
import {
  SyncService,
  type SyncAuthState,
  type SyncCloudClient,
} from "./sync-service";

export interface RegisterSyncIpcOptions {
  authService: AuthService;
  dbPath?: string;
  onStatusChange?: (status: SyncStatus) => void;
  onViewerChange?: (userId: string | null) => void;
  onProfileChanged?: () => void;
  onProfileUploaded?: () => void;
  log?: (message: string) => void;
}

export interface SyncRuntime {
  readonly service: SyncService | null;
  handleAuthState: (state: AuthState) => void;
  notifyActivityRecorded: () => void;
  notifyGearChanged: () => void;
  notifyProfileChanged: () => void;
  notifyWindowFocus: () => void;
  getStatus: () => SyncStatus;
  syncNow: () => Promise<SyncStatus>;
  dispose: () => void;
}

export function toSyncAuthState(state: AuthState): SyncAuthState {
  const userId =
    state.status === "signed_in" ? normalizeUuid(state.user?.id ?? "") : null;
  return {
    configured: state.configured === true && state.status !== "unavailable",
    status: state.status,
    userId,
  };
}

export function registerSyncIpc(options: RegisterSyncIpcOptions): SyncRuntime {
  const log =
    options.log ??
    ((message: string) => console.warn(`[caferide] sync: ${message}`));
  const configured = options.authService.config.configured;

  let store: LocalActivityStore | null = null;
  try {
    store = openLocalActivityStore(options.dbPath ?? resolveLocalDbPath());
  } catch {
    log("local ride history unavailable; cloud sync is off");
    store = null;
  }

  let fallbackStatus: SyncStatus = idleSyncStatus({ configured });
  let service: SyncService | null = null;
  if (store) {
    const opened = store;
    const getClient = (): SyncCloudClient | null => {
      const client = options.authService.getCloudClient();
      return client ? createSupabaseSyncClient(client) : null;
    };
    service = new SyncService({
      store: opened,
      getClient,
      log,
      onStatusChange: (status) => options.onStatusChange?.(status),
      onProfileChanged: () => options.onProfileChanged?.(),
      onProfileUploaded: () => options.onProfileUploaded?.(),
    });
  }

  const publishFallback = (state: SyncAuthState): void => {
    const signedIn = state.configured && state.status === "signed_in" && state.userId !== null;
    fallbackStatus = idleSyncStatus({
      configured: state.configured,
      signedIn,
      state: "idle",
      lastError: signedIn ? "Ride history storage is unavailable." : null,
    });
    options.onStatusChange?.(fallbackStatus);
  };

  const handleAuthState = (state: AuthState): void => {
    const snapshot = toSyncAuthState(state);
    const viewerId = snapshot.configured && snapshot.status === "signed_in" ? snapshot.userId : null;
    options.onViewerChange?.(viewerId);
    if (service) service.applyAuthState(snapshot);
    else publishFallback(snapshot);
  };

  const getStatus = (): SyncStatus => {
    if (service) {
      try {
        return service.getStatus();
      } catch {
        return idleSyncStatus({ configured });
      }
    }
    return { ...fallbackStatus };
  };

  const syncNow = async (): Promise<SyncStatus> => {
    if (!service) return getStatus();
    try {
      return await service.syncNow();
    } catch {
      return getStatus();
    }
  };

  const onGetStatus = (): SyncStatus => getStatus();
  const onSyncNow = (): Promise<SyncStatus> => syncNow();
  ipcMain.removeHandler(SYNC_CHANNELS.getStatus);
  ipcMain.handle(SYNC_CHANNELS.getStatus, onGetStatus);
  ipcMain.removeHandler(SYNC_CHANNELS.syncNow);
  ipcMain.handle(SYNC_CHANNELS.syncNow, onSyncNow);

  // Seed the initial idle/unconfigured state and viewer scope before any window
  // loads; AuthService.init() later emits the restored signed-in/signed-out
  // state through main's onStateChange callback.
  const initial: SyncAuthState = {
    configured,
    status: configured ? "signed_out" : "unavailable",
    userId: null,
  };
  options.onViewerChange?.(null);
  if (service) service.applyAuthState(initial);
  else publishFallback(initial);

  return {
    get service() {
      return service;
    },
    handleAuthState,
    notifyActivityRecorded: () => {
      service?.notifyLocalActivityRecorded();
    },
    notifyGearChanged: () => {
      service?.notifyLocalGearChanged();
    },
    notifyProfileChanged: () => {
      service?.notifyLocalProfileChanged();
    },
    notifyWindowFocus: () => {
      service?.notifyWindowFocus();
    },
    getStatus,
    syncNow,
    dispose: () => {
      ipcMain.removeHandler(SYNC_CHANNELS.getStatus);
      ipcMain.removeHandler(SYNC_CHANNELS.syncNow);
      service?.dispose();
      service = null;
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
