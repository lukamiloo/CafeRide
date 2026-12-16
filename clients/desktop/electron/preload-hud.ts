// Preload for the HUD window: lets the renderer ask the shell to shrink-wrap
// the window height to its content.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("caferideHud", {
  setHeight: (height: number): void => {
    ipcRenderer.send("hud:height", height);
  },
});
