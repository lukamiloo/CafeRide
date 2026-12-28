// Electron glue for Friends + leaderboards: opens the shared local SQLite
// cache, borrows the authenticated Supabase client from AuthService (main
// only), registers the typed social IPC handlers and forwards account changes.
// Every handler returns a typed result object and never rejects.
import { ipcMain } from "electron";
import { normalizeUuid } from "./activity-contract";
import type { AuthState } from "./auth-contract";
import type { AuthService } from "./auth-service";
import {
  openLocalActivityStore,
  resolveLocalDbPath,
  type LocalActivityStore,
} from "./local-store";
import { createSupabaseSocialClient } from "./social-client";
import {
  SOCIAL_CHANNELS,
  socialError,
  type SocialActionResult,
  type SocialChangeEvent,
  type SocialError,
  type SocialLeaderboardResult,
  type SocialStateResult,
} from "./social-contract";
import {
  SocialService,
  type SocialAuthState,
  type SocialCloudClient,
} from "./social-service";

export interface RegisterSocialIpcOptions {
  authService: AuthService;
  dbPath?: string;
  // App-config `features.friends` gate (defaults true for existing callers).
  friendsEnabled?: boolean;
  onChange?: (event: SocialChangeEvent) => void;
  log?: (message: string) => void;
}

export interface SocialRuntime {
  readonly service: SocialService | null;
  handleAuthState: (state: AuthState) => void;
  notifyProfileChanged: () => void;
  dispose: () => void;
}

export function toSocialAuthState(state: AuthState): SocialAuthState {
  const userId =
    state.status === "signed_in" ? normalizeUuid(state.user?.id ?? "") : null;
  return {
    configured: state.configured === true && state.status !== "unavailable",
    status: state.status,
    userId,
  };
}

function fallbackError(): { ok: false; error: SocialError } {
  return { ok: false, error: socialError("unavailable", "Friends are unavailable right now.") };
}

export function registerSocialIpc(options: RegisterSocialIpcOptions): SocialRuntime {
  const log =
    options.log ??
    ((message: string) => console.warn(`[caferide] social: ${message}`));
  const friendsEnabled = options.friendsEnabled !== false;
  if (!friendsEnabled) log("friends are disabled in the app config; staying local-only");
  const configured = friendsEnabled && options.authService.config.configured;

  let store: LocalActivityStore | null = null;
  try {
    store = openLocalActivityStore(options.dbPath ?? resolveLocalDbPath());
  } catch {
    log("local social cache unavailable; continuing without cache");
    store = null;
  }

  const getClient = (): SocialCloudClient | null => {
    const client = options.authService.getCloudClient();
    return client ? createSupabaseSocialClient(client) : null;
  };

  const service = new SocialService({
    store,
    getClient,
    featureEnabled: friendsEnabled,
    log,
    onChange: (event) => options.onChange?.(event),
  });

  const getState = (): SocialStateResult => {
    try {
      return service.getState();
    } catch {
      return fallbackError();
    }
  };
  const refresh = async (): Promise<SocialStateResult> => {
    try {
      return await service.refresh();
    } catch {
      return fallbackError();
    }
  };
  const getLeaderboard = (_event: unknown, payload: unknown): SocialLeaderboardResult => {
    try {
      return service.getLeaderboard(payload);
    } catch {
      return {
        ok: false,
        error: socialError("unavailable", "Friends are unavailable right now."),
      };
    }
  };
  const refreshLeaderboard = async (
    _event: unknown,
    payload: unknown,
  ): Promise<SocialLeaderboardResult> => {
    try {
      return await service.refreshLeaderboard(payload);
    } catch {
      return {
        ok: false,
        error: socialError("unavailable", "Friends are unavailable right now."),
      };
    }
  };
  const sendRequest = async (
    _event: unknown,
    payload: unknown,
  ): Promise<SocialActionResult> => {
    try {
      return await service.sendRequest(payload);
    } catch {
      return fallbackError();
    }
  };
  const respondRequest = async (
    _event: unknown,
    payload: unknown,
  ): Promise<SocialActionResult> => {
    try {
      return await service.respondRequest(payload);
    } catch {
      return fallbackError();
    }
  };
  const removeFriend = async (
    _event: unknown,
    payload: unknown,
  ): Promise<SocialActionResult> => {
    try {
      return await service.removeFriend(payload);
    } catch {
      return fallbackError();
    }
  };
  const blockUser = async (
    _event: unknown,
    payload: unknown,
  ): Promise<SocialActionResult> => {
    try {
      return await service.blockUser(payload);
    } catch {
      return fallbackError();
    }
  };
  const unblockUser = async (
    _event: unknown,
    payload: unknown,
  ): Promise<SocialActionResult> => {
    try {
      return await service.unblockUser(payload);
    } catch {
      return fallbackError();
    }
  };

  ipcMain.removeHandler(SOCIAL_CHANNELS.getState);
  ipcMain.handle(SOCIAL_CHANNELS.getState, () => getState());
  for (const channel of [
    SOCIAL_CHANNELS.refresh,
    SOCIAL_CHANNELS.getLeaderboard,
    SOCIAL_CHANNELS.refreshLeaderboard,
    SOCIAL_CHANNELS.sendRequest,
    SOCIAL_CHANNELS.respondRequest,
    SOCIAL_CHANNELS.removeFriend,
    SOCIAL_CHANNELS.blockUser,
    SOCIAL_CHANNELS.unblockUser,
  ]) {
    ipcMain.removeHandler(channel);
  }
  ipcMain.handle(SOCIAL_CHANNELS.refresh, () => refresh());
  ipcMain.handle(SOCIAL_CHANNELS.getLeaderboard, getLeaderboard);
  ipcMain.handle(SOCIAL_CHANNELS.refreshLeaderboard, refreshLeaderboard);
  ipcMain.handle(SOCIAL_CHANNELS.sendRequest, sendRequest);
  ipcMain.handle(SOCIAL_CHANNELS.respondRequest, respondRequest);
  ipcMain.handle(SOCIAL_CHANNELS.removeFriend, removeFriend);
  ipcMain.handle(SOCIAL_CHANNELS.blockUser, blockUser);
  ipcMain.handle(SOCIAL_CHANNELS.unblockUser, unblockUser);

  // Seed the projected signed-out/unconfigured snapshot before any window
  // loads; AuthService.init() later emits the restored session via main.
  service.applyAuthState({
    configured,
    status: configured ? "signed_out" : "unavailable",
    userId: null,
  });

  return {
    get service() {
      return service;
    },
    handleAuthState: (state: AuthState) => {
      service.applyAuthState(toSocialAuthState(state));
    },
    notifyProfileChanged: () => {
      service.notifyProfileChanged();
    },
    dispose: () => {
      for (const channel of Object.values(SOCIAL_CHANNELS)) {
        if (channel === SOCIAL_CHANNELS.changed) continue;
        ipcMain.removeHandler(channel);
      }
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
