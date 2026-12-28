// Preload for the HUD window: lets the renderer ask the shell to shrink-wrap
// the window height to its content and subscribes to HUD state updates.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type {
  BackendState,
  CaferideBackendBridge,
} from "./backend-contract";
import type {
  CaferideHudBridge,
  HudIncline,
  HudPreferencesJson,
  HudRideStateJson,
  HudToMainChannel,
  MainToHudChannel,
} from "./hud-contract";

// Sandboxed preloads cannot require local modules at runtime, so channel names
// stay literal here; the type-only contract import keeps them checked. Payload
// values arrive already validated/normalized by the main process boundary.
const CH_HEIGHT: HudToMainChannel = "hud:height";
const CH_PREFERENCES: MainToHudChannel = "hud:preferences";
const CH_INCLINE: MainToHudChannel = "hud:incline";
const CH_RIDE_STATE: MainToHudChannel = "hud:ride-state";
const CH_BACKEND_GET_STATE = "backend:get-state";
const CH_BACKEND_GET_STATE_SYNC = "backend:get-state-sync";
const CH_BACKEND_STATE_CHANGED = "backend:state-changed";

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

const bridge: CaferideHudBridge = {
  backend,
  setHeight: (height: number): void => {
    ipcRenderer.send(CH_HEIGHT, height);
  },
  onPreferences: (callback: (preferencesJson: HudPreferencesJson) => void): (() => void) => {
    const listener = (
      _event: IpcRendererEvent,
      preferencesJson: HudPreferencesJson,
    ): void => {
      callback(preferencesJson);
    };
    ipcRenderer.on(CH_PREFERENCES, listener);
    return () => {
      ipcRenderer.removeListener(CH_PREFERENCES, listener);
    };
  },
  onIncline: (
    callback: (pct: HudIncline["pct"], trailId: HudIncline["trailId"]) => void,
  ): (() => void) => {
    const listener = (
      _event: IpcRendererEvent,
      pct: HudIncline["pct"],
      trailId: HudIncline["trailId"],
    ): void => {
      callback(pct, trailId);
    };
    ipcRenderer.on(CH_INCLINE, listener);
    return () => {
      ipcRenderer.removeListener(CH_INCLINE, listener);
    };
  },
  onRideState: (callback: (stateJson: HudRideStateJson | null) => void): (() => void) => {
    const listener = (
      _event: IpcRendererEvent,
      stateJson: HudRideStateJson | null,
    ): void => {
      callback(stateJson);
    };
    ipcRenderer.on(CH_RIDE_STATE, listener);
    return () => {
      ipcRenderer.removeListener(CH_RIDE_STATE, listener);
    };
  },
};

contextBridge.exposeInMainWorld("caferideHud", bridge);
