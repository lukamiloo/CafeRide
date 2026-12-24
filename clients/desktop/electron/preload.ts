// Preload for the dashboard window: exposes a minimal, sandbox-safe bridge so
// the page can pop the HUD window out / hide it. The page accesses it as
// `window.caferide`; in a plain browser it simply doesn't exist.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("caferide", {
  showHud: (preferencesJson?: string): void =>
    ipcRenderer.send("hud:show", preferencesJson),
  hideHud: (): void => ipcRenderer.send("hud:hide"),
  syncHudPreferences: (preferencesJson: string): void =>
    ipcRenderer.send("hud:preferences", preferencesJson),
  toggleFullscreen: (): void => ipcRenderer.send("window:toggle-fullscreen"),
  exitFullscreen: (): void => ipcRenderer.send("window:exit-fullscreen"),
});
