// Preload for the dashboard window: exposes a minimal, sandbox-safe bridge so
// the page can pop the HUD window out / hide it. The page accesses it as
// `window.caferide`; in a plain browser it simply doesn't exist.
import { contextBridge, ipcRenderer } from "electron";
import type { IpcRendererEvent } from "electron";
import type {
  CaferideBridge,
  DashboardToMainChannel,
  HudPreferencesJson,
  HudRideStateJson,
} from "./hud-contract";
import type {
  ActivityChannel,
  CaferideActivitiesBridge,
} from "./activity-contract";
import type {
  AuthChannel,
  AuthState,
  CaferideAuthBridge,
} from "./auth-contract";
import type {
  BackendState,
  CaferideBackendBridge,
} from "./backend-contract";
import type {
  CaferideGearBridge,
  GearChannel,
} from "./gear-contract";
import type {
  CaferideProfileBridge,
  ProfileChannel,
  ProfileSnapshot,
} from "./profile-contract";
import type {
  CaferideSocialBridge,
  SocialChangeEvent,
  SocialChannel,
} from "./social-contract";
import type {
  CaferideStravaBridge,
  StravaChannel,
  StravaState,
} from "./strava-contract";
import type {
  CaferideSyncBridge,
  SyncChannel,
  SyncStatus,
} from "./sync-contract";
import type {
  CaferideWindowControlsBridge,
  WindowChannel,
  WindowControlState,
} from "./window-contract";
import type { PowerChannel } from "./power-contract";

// Sandboxed preloads cannot require local modules at runtime, so channel names
// stay literal here; the type-only contract import keeps them checked.
const CH_SHOW: DashboardToMainChannel = "hud:show";
const CH_HIDE: DashboardToMainChannel = "hud:hide";
const CH_PREFERENCES: DashboardToMainChannel = "hud:preferences";
const CH_INCLINE: DashboardToMainChannel = "hud:incline";
const CH_RIDE_STATE: DashboardToMainChannel = "hud:ride-state";
const CH_POWER_RIDE_ACTIVE: PowerChannel = "power:ride-active";
const CH_TOGGLE_FULLSCREEN: DashboardToMainChannel = "window:toggle-fullscreen";
const CH_EXIT_FULLSCREEN: DashboardToMainChannel = "window:exit-fullscreen";
const CH_ACTIVITY_RECORD: ActivityChannel = "activities:record";
const CH_ACTIVITY_LIST: ActivityChannel = "activities:list";
const CH_ACTIVITY_GET: ActivityChannel = "activities:get";
const CH_ACTIVITY_STATS: ActivityChannel = "activities:stats";
const CH_AUTH_GET_STATE: AuthChannel = "auth:get-state";
const CH_AUTH_SIGN_UP: AuthChannel = "auth:sign-up";
const CH_AUTH_SIGN_IN_PASSWORD: AuthChannel = "auth:sign-in-password";
const CH_AUTH_SIGN_IN_MAGIC_LINK: AuthChannel = "auth:sign-in-magic-link";
const CH_AUTH_SIGN_IN_GOOGLE: AuthChannel = "auth:sign-in-google";
const CH_AUTH_SIGN_OUT: AuthChannel = "auth:sign-out";
const CH_AUTH_CANCEL_PENDING: AuthChannel = "auth:cancel-pending";
const CH_AUTH_STATE_CHANGED: AuthChannel = "auth:state-changed";
const CH_SYNC_GET_STATUS: SyncChannel = "sync:get-status";
const CH_SYNC_NOW: SyncChannel = "sync:sync-now";
const CH_SYNC_STATUS_CHANGED: SyncChannel = "sync:status-changed";
const CH_GEAR_LIST: GearChannel = "gear:list";
const CH_GEAR_SAVE: GearChannel = "gear:save";
const CH_GEAR_REMOVE: GearChannel = "gear:remove";
const CH_GEAR_SET_DEFAULT: GearChannel = "gear:set-default";
const CH_PROFILE_GET_STATE: ProfileChannel = "profile:get-state";
const CH_PROFILE_SAVE: ProfileChannel = "profile:save";
const CH_PROFILE_CHANGED: ProfileChannel = "profile:changed";
const CH_SOCIAL_GET_STATE: SocialChannel = "social:get-state";
const CH_SOCIAL_REFRESH: SocialChannel = "social:refresh";
const CH_SOCIAL_GET_LEADERBOARD: SocialChannel = "social:get-leaderboard";
const CH_SOCIAL_REFRESH_LEADERBOARD: SocialChannel = "social:refresh-leaderboard";
const CH_SOCIAL_SEND_REQUEST: SocialChannel = "social:send-request";
const CH_SOCIAL_RESPOND_REQUEST: SocialChannel = "social:respond-request";
const CH_SOCIAL_REMOVE_FRIEND: SocialChannel = "social:remove-friend";
const CH_SOCIAL_BLOCK_USER: SocialChannel = "social:block-user";
const CH_SOCIAL_UNBLOCK_USER: SocialChannel = "social:unblock-user";
const CH_SOCIAL_CHANGED: SocialChannel = "social:changed";
const CH_STRAVA_GET_STATE: StravaChannel = "strava:get-state";
const CH_STRAVA_REFRESH: StravaChannel = "strava:refresh";
const CH_STRAVA_CONNECT: StravaChannel = "strava:connect";
const CH_STRAVA_CANCEL_CONNECT: StravaChannel = "strava:cancel-connect";
const CH_STRAVA_DISCONNECT: StravaChannel = "strava:disconnect";
const CH_STRAVA_UPLOAD: StravaChannel = "strava:upload";
const CH_STRAVA_RETRY: StravaChannel = "strava:retry";
const CH_STRAVA_CHANGED: StravaChannel = "strava:changed";
const CH_WINDOW_MINIMIZE: WindowChannel = "window:minimize";
const CH_WINDOW_TOGGLE_MAXIMIZE: WindowChannel = "window:toggle-maximize";
const CH_WINDOW_CLOSE: WindowChannel = "window:close";
const CH_WINDOW_GET_STATE: WindowChannel = "window:get-state";
const CH_WINDOW_STATE_CHANGED: WindowChannel = "window:state-changed";
const CH_BACKEND_GET_STATE = "backend:get-state";
const CH_BACKEND_GET_STATE_SYNC = "backend:get-state-sync";
const CH_BACKEND_STATE_CHANGED = "backend:state-changed";

// Sandboxed preloads cannot load local modules at runtime, so validate the
// small backend status snapshot inline against the shared contract's shape.
function asBackendState(value: unknown): BackendState | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Partial<BackendState>;
  const statuses = ["external", "starting", "ready", "restarting", "error", "stopped"];
  const errors = [
    "binary_missing",
    "binary_not_executable",
    "library_missing",
    "port_conflict",
    "start_failed",
    "crashed_repeatedly",
  ];
  if (typeof raw.status !== "string" || !statuses.includes(raw.status)) return null;
  if (typeof raw.managed !== "boolean") return null;
  if (typeof raw.wsUrl !== "string" || raw.wsUrl.length > 512) return null;
  if (raw.error !== null && (typeof raw.error !== "string" || !errors.includes(raw.error))) {
    return null;
  }
  if (
    typeof raw.restartAttempt !== "number" ||
    !Number.isInteger(raw.restartAttempt) ||
    raw.restartAttempt < 0 ||
    raw.restartAttempt > 100
  ) {
    return null;
  }
  return {
    status: raw.status as BackendState["status"],
    managed: raw.managed,
    wsUrl: raw.wsUrl,
    error: raw.error as BackendState["error"],
    restartAttempt: raw.restartAttempt,
  };
}

const fallbackBackendState: BackendState = {
  status: "external",
  managed: false,
  wsUrl: "",
  error: null,
  restartAttempt: 0,
};
const initialBackendState =
  asBackendState(ipcRenderer.sendSync(CH_BACKEND_GET_STATE_SYNC)) ??
  fallbackBackendState;

const backend: CaferideBackendBridge = {
  initialState: initialBackendState,
  getState: async (): Promise<BackendState> => {
    const state = asBackendState(await ipcRenderer.invoke(CH_BACKEND_GET_STATE));
    return state ?? initialBackendState;
  },
  onChange: (callback: (state: BackendState) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, raw: unknown): void => {
      const state = asBackendState(raw);
      if (state) callback(state);
    };
    ipcRenderer.on(CH_BACKEND_STATE_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(CH_BACKEND_STATE_CHANGED, listener);
    };
  },
};

const activities: CaferideActivitiesBridge = {
  record: (summary) => ipcRenderer.invoke(CH_ACTIVITY_RECORD, summary),
  list: (query) => ipcRenderer.invoke(CH_ACTIVITY_LIST, query),
  get: (id) => ipcRenderer.invoke(CH_ACTIVITY_GET, id),
  stats: () => ipcRenderer.invoke(CH_ACTIVITY_STATS),
};

// Bike Locker gear: every call returns a typed result object ({ ok, ... }) from
// main and never rejects for validation/business errors; owner scoping and
// sanitization stay in the main process.
const gear: CaferideGearBridge = {
  list: () => ipcRenderer.invoke(CH_GEAR_LIST),
  save: (input) => ipcRenderer.invoke(CH_GEAR_SAVE, input),
  remove: (id) => ipcRenderer.invoke(CH_GEAR_REMOVE, id),
  setDefault: (id) => ipcRenderer.invoke(CH_GEAR_SET_DEFAULT, id),
};

// Rider profile/appearance sync: local SQLite + main-owned cloud sync. The
// renderer only sees the projected profile snapshot and never tokens/keys.
const profile: CaferideProfileBridge = {
  getState: () => ipcRenderer.invoke(CH_PROFILE_GET_STATE),
  save: (input) => ipcRenderer.invoke(CH_PROFILE_SAVE, input),
  onChange: (callback: (snapshot: ProfileSnapshot) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, snapshot: ProfileSnapshot): void => {
      if (snapshot && typeof snapshot === "object") callback(snapshot);
    };
    ipcRenderer.on(CH_PROFILE_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(CH_PROFILE_CHANGED, listener);
    };
  },
};

// Friends + leaderboards: narrow typed bridge over main-process RPCs. The
// renderer only receives projected cached/refreshed snapshots (no tokens).
const social: CaferideSocialBridge = {
  getState: () => ipcRenderer.invoke(CH_SOCIAL_GET_STATE),
  refresh: () => ipcRenderer.invoke(CH_SOCIAL_REFRESH),
  getLeaderboard: (input) => ipcRenderer.invoke(CH_SOCIAL_GET_LEADERBOARD, input),
  refreshLeaderboard: (input) => ipcRenderer.invoke(CH_SOCIAL_REFRESH_LEADERBOARD, input),
  sendRequest: (input) => ipcRenderer.invoke(CH_SOCIAL_SEND_REQUEST, input),
  respondRequest: (input) => ipcRenderer.invoke(CH_SOCIAL_RESPOND_REQUEST, input),
  removeFriend: (input) => ipcRenderer.invoke(CH_SOCIAL_REMOVE_FRIEND, input),
  blockUser: (input) => ipcRenderer.invoke(CH_SOCIAL_BLOCK_USER, input),
  unblockUser: (input) => ipcRenderer.invoke(CH_SOCIAL_UNBLOCK_USER, input),
  onChange: (callback: (event: SocialChangeEvent) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, payload: SocialChangeEvent): void => {
      if (payload && typeof payload === "object") callback(payload);
    };
    ipcRenderer.on(CH_SOCIAL_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(CH_SOCIAL_CHANGED, listener);
    };
  },
};

// Strava upload: projected connection/upload state and narrow actions only.
// OAuth code exchange, tokens, encryption keys and the Strava client secret
// stay in server-side Edge Functions; the renderer never sees them.
const strava: CaferideStravaBridge = {
  getState: () => ipcRenderer.invoke(CH_STRAVA_GET_STATE),
  refresh: () => ipcRenderer.invoke(CH_STRAVA_REFRESH),
  connect: () => ipcRenderer.invoke(CH_STRAVA_CONNECT),
  cancelConnect: () => ipcRenderer.invoke(CH_STRAVA_CANCEL_CONNECT),
  disconnect: () => ipcRenderer.invoke(CH_STRAVA_DISCONNECT),
  upload: (activityId) => ipcRenderer.invoke(CH_STRAVA_UPLOAD, activityId),
  retry: (activityId) => ipcRenderer.invoke(CH_STRAVA_RETRY, activityId),
  onChange: (callback: (state: StravaState) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, state: StravaState): void => {
      if (state && typeof state === "object") callback(state);
    };
    ipcRenderer.on(CH_STRAVA_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(CH_STRAVA_CHANGED, listener);
    };
  },
};

// Main-process auth state is the only thing sent over this channel; tokens
// and keys stay in main. The listener ignores malformed payloads and returns
// an unsubscribe function that removes exactly its own handler.
const auth: CaferideAuthBridge = {
  getState: () => ipcRenderer.invoke(CH_AUTH_GET_STATE),
  onChange: (callback: (state: AuthState) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, state: AuthState): void => {
      if (state && typeof state === "object") callback(state);
    };
    ipcRenderer.on(CH_AUTH_STATE_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(CH_AUTH_STATE_CHANGED, listener);
    };
  },
  signUp: (input) => ipcRenderer.invoke(CH_AUTH_SIGN_UP, input),
  signInWithPassword: (input) => ipcRenderer.invoke(CH_AUTH_SIGN_IN_PASSWORD, input),
  signInWithMagicLink: (input) => ipcRenderer.invoke(CH_AUTH_SIGN_IN_MAGIC_LINK, input),
  signInWithGoogle: () => ipcRenderer.invoke(CH_AUTH_SIGN_IN_GOOGLE),
  signOut: () => ipcRenderer.invoke(CH_AUTH_SIGN_OUT),
  cancelPending: () => ipcRenderer.invoke(CH_AUTH_CANCEL_PENDING),
};

// Sync status is a projected snapshot (counts, timestamps, generic messages);
// tokens/errors stay in main. Malformed payloads are ignored and the returned
// function removes exactly this listener.
const sync: CaferideSyncBridge = {
  getStatus: () => ipcRenderer.invoke(CH_SYNC_GET_STATUS),
  syncNow: () => ipcRenderer.invoke(CH_SYNC_NOW),
  onChange: (callback: (status: SyncStatus) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, status: SyncStatus): void => {
      if (status && typeof status === "object") callback(status);
    };
    ipcRenderer.on(CH_SYNC_STATUS_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(CH_SYNC_STATUS_CHANGED, listener);
    };
  },
};

const windowControls: CaferideWindowControlsBridge = {
  minimize: (): void => ipcRenderer.send(CH_WINDOW_MINIMIZE),
  toggleMaximize: (): void => ipcRenderer.send(CH_WINDOW_TOGGLE_MAXIMIZE),
  close: (): void => ipcRenderer.send(CH_WINDOW_CLOSE),
  getState: () => ipcRenderer.invoke(CH_WINDOW_GET_STATE) as Promise<WindowControlState>,
  onStateChange: (callback: (state: WindowControlState) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, state: WindowControlState): void => {
      if (state && typeof state === "object") callback(state);
    };
    ipcRenderer.on(CH_WINDOW_STATE_CHANGED, listener);
    return () => {
      ipcRenderer.removeListener(CH_WINDOW_STATE_CHANGED, listener);
    };
  },
};

const bridge: CaferideBridge = {
  platform: process.platform,
  windowControls,
  backend,
  showHud: (preferencesJson?: HudPreferencesJson): void =>
    ipcRenderer.send(CH_SHOW, preferencesJson),
  hideHud: (): void => ipcRenderer.send(CH_HIDE),
  syncHudPreferences: (preferencesJson: HudPreferencesJson): void =>
    ipcRenderer.send(CH_PREFERENCES, preferencesJson),
  setHudIncline: (pct: number | null, trailId: string | null): void =>
    ipcRenderer.send(CH_INCLINE, pct, trailId),
  setHudRideState: (stateJson: HudRideStateJson | null): void =>
    ipcRenderer.send(CH_RIDE_STATE, stateJson),
  setRideActive: (active: boolean): void =>
    ipcRenderer.send(CH_POWER_RIDE_ACTIVE, active),
  toggleFullscreen: (): void => ipcRenderer.send(CH_TOGGLE_FULLSCREEN),
  exitFullscreen: (): void => ipcRenderer.send(CH_EXIT_FULLSCREEN),
  activities,
  auth,
  sync,
  gear,
  profile,
  social,
  strava,
};

contextBridge.exposeInMainWorld("caferide", bridge);
