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

// Sandboxed preloads cannot require local modules at runtime, so channel names
// stay literal here; the type-only contract import keeps them checked.
const CH_SHOW: DashboardToMainChannel = "hud:show";
const CH_HIDE: DashboardToMainChannel = "hud:hide";
const CH_PREFERENCES: DashboardToMainChannel = "hud:preferences";
const CH_INCLINE: DashboardToMainChannel = "hud:incline";
const CH_RIDE_STATE: DashboardToMainChannel = "hud:ride-state";
const CH_TOGGLE_FULLSCREEN: DashboardToMainChannel = "window:toggle-fullscreen";
const CH_EXIT_FULLSCREEN: DashboardToMainChannel = "window:exit-fullscreen";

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
};

contextBridge.exposeInMainWorld("caferide", bridge);
