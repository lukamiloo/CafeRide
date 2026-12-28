// MainWindow — the primary dashboard window. Loads the renderer dashboard:
// the shared Vite dev server when CAFERIDE_DASHBOARD_URL is set (dev script),
// or the built renderer page (packaged / file build).
import { app } from "electron";
import * as path from "path";
import { rendererDistDir } from "./renderer-assets";
import { Window } from "./window";

export class MainWindow extends Window {
  constructor() {
    super({
      width: 1280,
      height: 800,
      // macOS keeps its native traffic lights; Linux/Windows are frameless so
      // the renderer draws the minimize / maximize / close titlebar.
      frameless: process.platform !== "darwin",
      preload: path.join(__dirname, "preload.js"),
    });
  }

  load(): void {
    const url = process.env.CAFERIDE_DASHBOARD_URL;
    if (url) {
      void this.win.loadURL(url);
      return;
    }
    if (app.isPackaged) {
      void this.win.loadFile(path.join(rendererDistDir(), "index.html"));
    } else {
      void this.win.loadURL("http://localhost:5173");
    }
  }

  // Renderer reload/crash/teardown: listeners that depend on live renderer
  // state (e.g. active ride reporting) must be cleared rather than left stale.
  onRendererReset(callback: () => void): void {
    this.win.webContents.on("did-start-loading", callback);
    this.win.webContents.on("render-process-gone", callback);
    this.win.webContents.on("destroyed", callback);
  }

  // Native fullscreen (green button, View menu, Escape) with the standard
  // macOS Space, auto-revealed menu bar and native window controls.
  toggleFullScreen(): void {
    this.win.setFullScreen(!this.win.isFullScreen());
  }

  exitFullScreen(): void {
    if (this.win.isFullScreen()) this.win.setFullScreen(false);
  }
}
