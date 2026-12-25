// Preload for the HUD window: lets the renderer ask the shell to shrink-wrap
// the window height to its content.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("caferideHud", {
  setHeight: (height: number): void => {
    ipcRenderer.send("hud:height", height);
  },
  onPreferences: (callback: (preferencesJson: string) => void): void => {
    ipcRenderer.on("hud:preferences", (_event, preferencesJson: unknown) => {
      if (typeof preferencesJson === "string") callback(preferencesJson);
    });
  },
  onIncline: (callback: (pct: number | null, trailId: string | null) => void): void => {
    ipcRenderer.on("hud:incline", (_event, pct: unknown, trailId: unknown) => {
      callback(
        typeof pct === "number" && Number.isFinite(pct) ? pct : null,
        typeof trailId === "string" ? trailId : null,
      );
    });
  },
  onRideState: (callback: (stateJson: string | null) => void): void => {
    ipcRenderer.on("hud:ride-state", (_event, stateJson: unknown) => {
      callback(typeof stateJson === "string" ? stateJson : null);
    });
  },
});
