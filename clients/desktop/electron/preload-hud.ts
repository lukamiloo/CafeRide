// Preload for the HUD window: lets the renderer ask the shell to shrink-wrap
// the window height to its content and subscribes to HUD state updates.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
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

const bridge: CaferideHudBridge = {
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
