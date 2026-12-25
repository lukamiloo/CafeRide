// Preload for the HUD window: lets the renderer ask the shell to shrink-wrap
// the window height to its content.
import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

contextBridge.exposeInMainWorld("caferideHud", {
  setHeight: (height: number): void => {
    ipcRenderer.send("hud:height", height);
  },
  onPreferences: (callback: (preferencesJson: string) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, preferencesJson: unknown): void => {
      if (typeof preferencesJson === "string") callback(preferencesJson);
    };
    ipcRenderer.on("hud:preferences", listener);
    return () => {
      ipcRenderer.removeListener("hud:preferences", listener);
    };
  },
  onIncline: (
    callback: (pct: number | null, trailId: string | null) => void,
  ): (() => void) => {
    const listener = (
      _event: IpcRendererEvent,
      pct: unknown,
      trailId: unknown,
    ): void => {
      callback(
        typeof pct === "number" && Number.isFinite(pct) ? pct : null,
        typeof trailId === "string" ? trailId : null,
      );
    };
    ipcRenderer.on("hud:incline", listener);
    return () => {
      ipcRenderer.removeListener("hud:incline", listener);
    };
  },
  onRideState: (callback: (stateJson: string | null) => void): (() => void) => {
    const listener = (_event: IpcRendererEvent, stateJson: unknown): void => {
      callback(typeof stateJson === "string" ? stateJson : null);
    };
    ipcRenderer.on("hud:ride-state", listener);
    return () => {
      ipcRenderer.removeListener("hud:ride-state", listener);
    };
  },
});
