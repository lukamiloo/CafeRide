// Desktop app entry: creates the window set and manages the app lifecycle.
import { app, BrowserWindow, ipcMain, Menu } from "electron";
import type { IpcMainEvent, MenuItemConstructorOptions } from "electron";
import {
  HUD_CHANNELS,
  asHudHeight,
  asHudRideStateJson,
  asPreferencesJson,
  normalizeIncline,
} from "./hud-contract";
import { HudSession } from "./hud-session";
import { MainWindow } from "./main-window";
import { ACTIVITY_CHANNELS, type ActivityChannel } from "./activity-contract";
import { ActivityService } from "./activity-service";
import { AUTH_CHANNELS, type AuthState } from "./auth-contract";
import { registerAuthIpc } from "./auth-runtime";

let mainWindow: MainWindow | null = null;
// Local SQLite ride history lives only in the main process; opened lazily so
// a storage failure never blocks window creation or ride recording.
const activityService = new ActivityService();
// HUD is created only while popped out and destroyed on hide so no hidden
// always-on-top panel lingers on every Space/display.
const hudSession = new HudSession({
  anchorBounds: () => mainWindow?.getBounds() ?? null,
});

function createMainWindow(): MainWindow {
  const main = new MainWindow();
  main.load();
  main.onClosed(() => {
    if (mainWindow === main) mainWindow = null;
    app.quit();
  });
  return main;
}

function registerIpcHandlers(): () => void {
  const onHudShow = (_event: IpcMainEvent, preferencesJson: unknown): void => {
    hudSession.show(asPreferencesJson(preferencesJson));
  };
  const onHudHide = (_event: IpcMainEvent): void => {
    hudSession.hide();
  };
  const onHudPreferences = (_event: IpcMainEvent, preferencesJson: unknown): void => {
    const prefs = asPreferencesJson(preferencesJson);
    if (prefs !== null) hudSession.setPreferences(prefs);
  };
  const onHudIncline = (_event: IpcMainEvent, pct: unknown, trailId: unknown): void => {
    hudSession.setIncline(normalizeIncline(pct, trailId));
  };
  const onHudRideState = (_event: IpcMainEvent, stateJson: unknown): void => {
    hudSession.setRideState(asHudRideStateJson(stateJson));
  };
  const onHudHeight = (_event: IpcMainEvent, height: unknown): void => {
    const nextHeight = asHudHeight(height);
    if (nextHeight !== null) hudSession.setContentHeight(nextHeight);
  };
  const onToggleFullscreen = (_event: IpcMainEvent): void => {
    mainWindow?.toggleFullScreen();
  };
  const onExitFullscreen = (_event: IpcMainEvent): void => {
    mainWindow?.exitFullScreen();
  };

  ipcMain.on(HUD_CHANNELS.show, onHudShow);
  ipcMain.on(HUD_CHANNELS.hide, onHudHide);
  ipcMain.on(HUD_CHANNELS.preferences, onHudPreferences);
  ipcMain.on(HUD_CHANNELS.incline, onHudIncline);
  ipcMain.on(HUD_CHANNELS.rideState, onHudRideState);
  ipcMain.on(HUD_CHANNELS.height, onHudHeight);
  ipcMain.on(HUD_CHANNELS.toggleFullscreen, onToggleFullscreen);
  ipcMain.on(HUD_CHANNELS.exitFullscreen, onExitFullscreen);

  return () => {
    ipcMain.removeListener(HUD_CHANNELS.show, onHudShow);
    ipcMain.removeListener(HUD_CHANNELS.hide, onHudHide);
    ipcMain.removeListener(HUD_CHANNELS.preferences, onHudPreferences);
    ipcMain.removeListener(HUD_CHANNELS.incline, onHudIncline);
    ipcMain.removeListener(HUD_CHANNELS.rideState, onHudRideState);
    ipcMain.removeListener(HUD_CHANNELS.height, onHudHeight);
    ipcMain.removeListener(HUD_CHANNELS.toggleFullscreen, onToggleFullscreen);
    ipcMain.removeListener(HUD_CHANNELS.exitFullscreen, onExitFullscreen);
  };
}

function registerActivityIpc(service: ActivityService): () => void {
  // Every handler returns a typed result object and never rejects: renderer
  // ride completion must keep working even if the local database is broken.
  ipcMain.removeHandler(ACTIVITY_CHANNELS.record);
  ipcMain.handle(ACTIVITY_CHANNELS.record, (_event, payload: unknown) =>
    service.record(payload),
  );
  ipcMain.removeHandler(ACTIVITY_CHANNELS.list);
  ipcMain.handle(ACTIVITY_CHANNELS.list, (_event, query: unknown) => service.list(query));
  ipcMain.removeHandler(ACTIVITY_CHANNELS.get);
  ipcMain.handle(ACTIVITY_CHANNELS.get, (_event, id: unknown) => service.get(id));
  ipcMain.removeHandler(ACTIVITY_CHANNELS.stats);
  ipcMain.handle(ACTIVITY_CHANNELS.stats, () => service.stats());

  const channels: ActivityChannel[] = [
    ACTIVITY_CHANNELS.record,
    ACTIVITY_CHANNELS.list,
    ACTIVITY_CHANNELS.get,
    ACTIVITY_CHANNELS.stats,
  ];
  return () => {
    for (const channel of channels) ipcMain.removeHandler(channel);
    service.close();
  };
}

const unregisterIpcHandlers = registerIpcHandlers();
const unregisterActivityIpc = registerActivityIpc(activityService);

// Cloud accounts: the Supabase client, tokens and encrypted session file live
// only in main. The renderer receives the projected AuthState (never tokens)
// through auth:* invoke handlers plus change broadcasts.
function broadcastAuthState(state: AuthState): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(AUTH_CHANNELS.stateChanged, state);
  }
}
const authRuntime = registerAuthIpc({ onStateChange: broadcastAuthState });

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

app.whenReady().then(() => {
  // Restore + validate any saved session in the background; the window opens
  // immediately and the Account tab updates when restoration settles.
  void authRuntime.service.init();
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

app.on("before-quit", () => {
  unregisterIpcHandlers();
  unregisterActivityIpc();
  authRuntime.dispose();
  hudSession.dispose();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
