// Desktop app entry: creates the window set and manages the app lifecycle.
import { app, ipcMain } from "electron";
import { HudWindow } from "./hud-window";
import { MainWindow } from "./main-window";
import { Window } from "./window";

const windows: Window[] = [];
let hud: HudWindow | null = null;

function createWindows(): void {
  const main = new MainWindow();
  main.load();
  windows.push(main);

  // The HUD starts hidden; the dashboard's "Pop out HUD" button shows it.
  hud = new HudWindow();
  hud.load();
  windows.push(hud);

  // Closing the main window tears the whole app down (the HUD is frameless and
  // has no close button of its own). app.quit() closes every window, so we
  // don't touch the HUD directly (it may already be destroyed mid-shutdown).
  main.onClosed(() => {
    app.quit();
  });
}

ipcMain.on("hud:show", () => hud?.show());
ipcMain.on("hud:hide", () => hud?.hide());
ipcMain.on("hud:height", (_event, height: unknown) => {
  if (typeof height === "number" && Number.isFinite(height)) {
    hud?.setContentHeight(height);
  }
});

app.whenReady().then(() => {
  createWindows();

  app.on("activate", () => {
    if (windows.length === 0) createWindows();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
