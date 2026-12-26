// Preload for the dashboard window: exposes a minimal, sandbox-safe bridge so
// the page can pop the HUD window out / hide it. The page accesses it as
// `window.caferide`; in a plain browser it simply doesn't exist.
import { contextBridge, ipcRenderer } from "electron";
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

// Sandboxed preloads cannot require local modules at runtime, so channel names
// stay literal here; the type-only contract import keeps them checked.
const CH_SHOW: DashboardToMainChannel = "hud:show";
const CH_HIDE: DashboardToMainChannel = "hud:hide";
const CH_PREFERENCES: DashboardToMainChannel = "hud:preferences";
const CH_INCLINE: DashboardToMainChannel = "hud:incline";
const CH_RIDE_STATE: DashboardToMainChannel = "hud:ride-state";
const CH_TOGGLE_FULLSCREEN: DashboardToMainChannel = "window:toggle-fullscreen";
const CH_EXIT_FULLSCREEN: DashboardToMainChannel = "window:exit-fullscreen";
const CH_ACTIVITY_RECORD: ActivityChannel = "activities:record";
const CH_ACTIVITY_LIST: ActivityChannel = "activities:list";
const CH_ACTIVITY_GET: ActivityChannel = "activities:get";
const CH_ACTIVITY_STATS: ActivityChannel = "activities:stats";

const activities: CaferideActivitiesBridge = {
  record: (summary) => ipcRenderer.invoke(CH_ACTIVITY_RECORD, summary),
  list: (query) => ipcRenderer.invoke(CH_ACTIVITY_LIST, query),
  get: (id) => ipcRenderer.invoke(CH_ACTIVITY_GET, id),
  stats: () => ipcRenderer.invoke(CH_ACTIVITY_STATS),
};

const bridge: CaferideBridge = {
  showHud: (preferencesJson?: HudPreferencesJson): void =>
    ipcRenderer.send(CH_SHOW, preferencesJson),
  hideHud: (): void => ipcRenderer.send(CH_HIDE),
  syncHudPreferences: (preferencesJson: HudPreferencesJson): void =>
    ipcRenderer.send(CH_PREFERENCES, preferencesJson),
  setHudIncline: (pct: number | null, trailId: string | null): void =>
    ipcRenderer.send(CH_INCLINE, pct, trailId),
  setHudRideState: (stateJson: HudRideStateJson | null): void =>
    ipcRenderer.send(CH_RIDE_STATE, stateJson),
  toggleFullscreen: (): void => ipcRenderer.send(CH_TOGGLE_FULLSCREEN),
  exitFullscreen: (): void => ipcRenderer.send(CH_EXIT_FULLSCREEN),
  activities,
};

contextBridge.exposeInMainWorld("caferide", bridge);
