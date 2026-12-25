// Desktop app entry: creates the window set and manages the app lifecycle.
import { app, ipcMain, Menu } from "electron";
import type { MenuItemConstructorOptions, Rectangle } from "electron";
import { HudWindow } from "./hud-window";
import { MainWindow } from "./main-window";

let mainWindow: MainWindow | null = null;
// HUD is created only while popped out and destroyed on hide so no hidden
// always-on-top panel lingers on every Space/display.
let hud: HudWindow | null = null;
let hudBounds: Rectangle | null = null;
let hudPreferencesJson: string | null = null;
let hudInclinePct: number | null = null;
let hudTrailId: string | null = null;
let hudRideStateJson: string | null = null;

function createMainWindow(): MainWindow {
  const main = new MainWindow();
  main.load();
  main.onClosed(() => {
    if (mainWindow === main) mainWindow = null;
    app.quit();
  });
  return main;
}

function showHud(): void {
  if (hud) {
    hud.show();
    return;
  }
  const created = new HudWindow({
    restoreBounds: hudBounds,
    anchorBounds: mainWindow?.getBounds() ?? null,
  });
  created.load();
  if (hudPreferencesJson !== null) created.sendPreferences(hudPreferencesJson);
  if (hudInclinePct !== null) created.sendIncline(hudInclinePct, hudTrailId);
  if (hudRideStateJson !== null) created.sendRideState(hudRideStateJson);
  created.onClosed(() => {
    if (hud === created) hud = null;
  });
  hud = created;
  created.show();
}

function hideHud(): void {
  if (!hud) return;
  hudBounds = hud.getBounds();
  const closing = hud;
  hud = null;
  closing.close();
}

function buildApplicationMenu(): void {
  const isMac = process.platform === "darwin";
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? ([
          {
            label: app.name,
            submenu: [
              { role: "about" },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ] as MenuItemConstructorOptions[])
      : []),
    {
      label: "File",
      submenu: [isMac ? { role: "close" } : { role: "quit" }],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        ...(isMac
          ? ([
              { role: "pasteAndMatchStyle" },
              { role: "delete" },
              { role: "selectAll" },
              { type: "separator" },
              { role: "speech" },
            ] as MenuItemConstructorOptions[])
          : ([
              { role: "delete" },
              { type: "separator" },
              { role: "selectAll" },
            ] as MenuItemConstructorOptions[])),
      ],
    },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        { role: "forceReload" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        {
          label: "Toggle Full Screen",
          accelerator: isMac ? "Control+Command+F" : "F11",
          click: () => mainWindow?.toggleFullScreen(),
        },
      ],
    },
    { role: "windowMenu" },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

ipcMain.on("hud:show", (_event, preferencesJson: unknown) => {
  if (typeof preferencesJson === "string") {
    hudPreferencesJson = preferencesJson;
    hud?.sendPreferences(preferencesJson);
  }
  showHud();
});
ipcMain.on("hud:hide", () => hideHud());
ipcMain.on("hud:preferences", (_event, preferencesJson: unknown) => {
  if (typeof preferencesJson !== "string") return;
  hudPreferencesJson = preferencesJson;
  hud?.sendPreferences(preferencesJson);
});
ipcMain.on("hud:incline", (_event, pct: unknown, trailId: unknown) => {
  hudInclinePct = typeof pct === "number" && Number.isFinite(pct) ? pct : null;
  hudTrailId = typeof trailId === "string" ? trailId : null;
  hud?.sendIncline(hudInclinePct, hudTrailId);
});
ipcMain.on("hud:ride-state", (_event, stateJson: unknown) => {
  hudRideStateJson = typeof stateJson === "string" ? stateJson : null;
  hud?.sendRideState(hudRideStateJson);
});
ipcMain.on("hud:height", (_event, height: unknown) => {
  if (typeof height === "number" && Number.isFinite(height)) {
    hud?.setContentHeight(height);
  }
});
ipcMain.on("window:toggle-fullscreen", () => mainWindow?.toggleFullScreen());
ipcMain.on("window:exit-fullscreen", () => mainWindow?.exitFullScreen());

app.whenReady().then(() => {
  mainWindow = createMainWindow();
  buildApplicationMenu();

  app.on("activate", () => {
    if (mainWindow) {
      mainWindow.show();
    } else {
      mainWindow = createMainWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
