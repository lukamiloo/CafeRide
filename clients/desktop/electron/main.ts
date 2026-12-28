// Desktop app entry: creates the window set and manages the app lifecycle.
import * as os from "node:os";
import { app, BrowserWindow, ipcMain, Menu, powerSaveBlocker } from "electron";
import type {
  IpcMainEvent,
  IpcMainInvokeEvent,
  MenuItemConstructorOptions,
} from "electron";
import {
  HUD_CHANNELS,
  asHudHeight,
  asHudRideStateJson,
  asPreferencesJson,
  normalizeIncline,
} from "./hud-contract";
import {
  BACKEND_CHANNELS,
  defaultBackendState,
  type BackendState,
} from "./backend-contract";
import { BackendProcessManager } from "./backend-process";
import { HudSession } from "./hud-session";
import { MainWindow } from "./main-window";
import { createPowerRuntime } from "./power-runtime";
import { ACTIVITY_CHANNELS, type ActivityChannel } from "./activity-contract";
import { ActivityService } from "./activity-service";
import { AUTH_CHANNELS, type AuthState } from "./auth-contract";
import { registerAuthIpc } from "./auth-runtime";
import { GearService } from "./gear-service";
import { registerGearIpc } from "./gear-runtime";
import { PROFILE_CHANNELS, type ProfileSnapshot } from "./profile-contract";
import { ProfileService } from "./profile-service";
import { registerProfileIpc } from "./profile-runtime";
import { SOCIAL_CHANNELS, type SocialChangeEvent } from "./social-contract";
import { registerSocialIpc, type SocialRuntime } from "./social-runtime";
import { STRAVA_CHANNELS, type StravaState } from "./strava-contract";
import { registerStravaIpc, type StravaRuntime } from "./strava-runtime";
import { SYNC_CHANNELS, type SyncStatus } from "./sync-contract";
import { registerSyncIpc, type SyncRuntime } from "./sync-runtime";
import {
  WINDOW_CHANNELS,
  type WindowControlState,
} from "./window-contract";
import { linuxDisabledFeatures } from "./window-platform";
import { appConfigDiagnostics, loadAppConfig } from "./app-config";

// Work around Chromium's mixed-DPI Wayland maximize/unmaximize bug on Linux
// while keeping the native Wayland backend and macOS/Windows switches untouched.
const linuxDisabled = linuxDisabledFeatures(
  process.platform,
  app.commandLine.getSwitchValue("disable-features"),
);
if (linuxDisabled !== null) {
  app.commandLine.appendSwitch("disable-features", linuxDisabled);
}

// Single runtime configuration: packaged builds read resources/app-config.json
// (default local-only) while dev/E2E env overrides stay supported. Feature flags
// gate accounts/friends/Strava cleanly; diagnostics are reason codes only.
const appConfig = loadAppConfig({
  isPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  env: process.env,
});
for (const diagnostic of appConfigDiagnostics(appConfig)) {
  console.warn(`[caferide] config: ${diagnostic}`);
}

let mainWindow: MainWindow | null = null;
let backendManager: BackendProcessManager | null = null;
// Only one CafeRide instance may own a backend and local DB writer. A second
// launch exits immediately and focuses the existing dashboard instead.
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    mainWindow?.focus();
  });
}
// Local SQLite ride history and Bike Locker gear live only in the main
// process; opened lazily so a storage failure never blocks window creation or
// ride recording.
const activityService = new ActivityService();
const gearService = new GearService();
const profileService = new ProfileService();
// HUD is created only while popped out and destroyed on hide so no hidden
// always-on-top panel lingers on every Space/display.
const hudSession = new HudSession({
  anchorBounds: () => mainWindow?.getBounds() ?? null,
});
// Display sleep prevention lives in the main process so it works even when the
// pop-out HUD is closed. The dashboard forwards its preference in the existing
// `hud:preferences` JSON and reports whether a ride/workout is active over the
// narrow `power:ride-active` channel; the controller starts at most one
// `prevent-display-sleep` blocker and releases it on finish/idle/toggle-off/
// reload/quit.
const powerRuntime = createPowerRuntime({
  blocker: powerSaveBlocker,
  ipc: ipcMain,
  logger: console,
});

function createMainWindow(): MainWindow {
  const main = new MainWindow();
  main.onRendererReset(() => powerRuntime.resetRideActivity());
  main.load();
  main.onClosed(() => {
    powerRuntime.resetRideActivity();
    if (mainWindow === main) mainWindow = null;
    app.quit();
  });
  return main;
}

function registerIpcHandlers(): () => void {
  const onHudShow = (_event: IpcMainEvent, preferencesJson: unknown): void => {
    const prefs = asPreferencesJson(preferencesJson);
    hudSession.show(prefs);
    if (prefs !== null) powerRuntime.applyPreferencesJson(prefs);
  };
  const onHudHide = (_event: IpcMainEvent): void => {
    hudSession.hide();
  };
  const onHudPreferences = (_event: IpcMainEvent, preferencesJson: unknown): void => {
    const prefs = asPreferencesJson(preferencesJson);
    if (prefs !== null) {
      hudSession.setPreferences(prefs);
      powerRuntime.applyPreferencesJson(prefs);
    }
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
  const onWindowMinimize = (event: IpcMainEvent): void => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.minimize();
  };
  const onWindowToggleMaximize = (event: IpcMainEvent): void => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
  };
  const onWindowClose = (event: IpcMainEvent): void => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.close();
  };
  const onWindowGetState = (event: IpcMainInvokeEvent): WindowControlState => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return { maximized: false, fullscreen: false };
    return { maximized: win.isMaximized(), fullscreen: win.isFullScreen() };
  };

  ipcMain.removeHandler(WINDOW_CHANNELS.getState);
  ipcMain.handle(WINDOW_CHANNELS.getState, onWindowGetState);
  ipcMain.on(WINDOW_CHANNELS.minimize, onWindowMinimize);
  ipcMain.on(WINDOW_CHANNELS.toggleMaximize, onWindowToggleMaximize);
  ipcMain.on(WINDOW_CHANNELS.close, onWindowClose);

  ipcMain.on(HUD_CHANNELS.show, onHudShow);
  ipcMain.on(HUD_CHANNELS.hide, onHudHide);
  ipcMain.on(HUD_CHANNELS.preferences, onHudPreferences);
  ipcMain.on(HUD_CHANNELS.incline, onHudIncline);
  ipcMain.on(HUD_CHANNELS.rideState, onHudRideState);
  ipcMain.on(HUD_CHANNELS.height, onHudHeight);
  ipcMain.on(HUD_CHANNELS.toggleFullscreen, onToggleFullscreen);
  ipcMain.on(HUD_CHANNELS.exitFullscreen, onExitFullscreen);

  return () => {
    ipcMain.removeHandler(WINDOW_CHANNELS.getState);
    ipcMain.removeListener(WINDOW_CHANNELS.minimize, onWindowMinimize);
    ipcMain.removeListener(WINDOW_CHANNELS.toggleMaximize, onWindowToggleMaximize);
    ipcMain.removeListener(WINDOW_CHANNELS.close, onWindowClose);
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

function registerActivityIpc(
  service: ActivityService,
  hooks: { onRecorded?: () => void } = {},
): () => void {
  // Every handler returns a typed result object and never rejects: renderer
  // ride completion must keep working even if the local database is broken.
  ipcMain.removeHandler(ACTIVITY_CHANNELS.record);
  ipcMain.handle(ACTIVITY_CHANNELS.record, (_event, payload: unknown) => {
    const result = service.record(payload);
    // A finished ride triggers a background sync pass while signed in; sync
    // errors are swallowed inside syncRuntime and never affect recording.
    if (result.ok) {
      try {
        hooks.onRecorded?.();
      } catch {
        // Sync triggering must never break ride recording.
      }
    }
    return result;
  });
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

function registerBackendIpc(): () => void {
  const getState = (): BackendState =>
    backendManager?.getState() ?? defaultBackendState();
  const onGetStateSync = (event: IpcMainEvent): void => {
    event.returnValue = getState();
  };
  ipcMain.removeHandler(BACKEND_CHANNELS.getState);
  ipcMain.handle(BACKEND_CHANNELS.getState, () => getState());
  ipcMain.removeAllListeners(BACKEND_CHANNELS.getStateSync);
  ipcMain.on(BACKEND_CHANNELS.getStateSync, onGetStateSync);
  return () => {
    ipcMain.removeHandler(BACKEND_CHANNELS.getState);
    ipcMain.removeListener(BACKEND_CHANNELS.getStateSync, onGetStateSync);
  };
}

const unregisterIpcHandlers = registerIpcHandlers();
const unregisterBackendIpc = registerBackendIpc();
let syncRuntime: SyncRuntime | null = null;
let socialRuntime: SocialRuntime | null = null;
let stravaRuntime: StravaRuntime | null = null;
const unregisterActivityIpc = registerActivityIpc(activityService, {
  onRecorded: () => syncRuntime?.notifyActivityRecorded(),
});
// Bike Locker gear: validated local CRUD over `window.caferide.gear`. A gear
// change while signed in triggers a background sync pass so the item uploads
// before any ride that links to it.
const unregisterGearIpc = registerGearIpc(gearService, {
  onChanged: () => syncRuntime?.notifyGearChanged(),
});
// Rider profile + appearance: validated local row scoped to guest/account,
// with a background sync pass and snapshot broadcast on every change.
const unregisterProfileIpc = registerProfileIpc(profileService, {
  onChanged: () => {
    syncRuntime?.notifyProfileChanged();
    syncAuthProfileProjection();
    broadcastProfileSnapshot();
    socialRuntime?.notifyProfileChanged();
  },
});

// Cloud accounts: the Supabase client, tokens and encrypted session file live
// only in main. The renderer receives the projected AuthState (never tokens)
// through auth:* invoke handlers plus change broadcasts.
function broadcastAuthState(state: AuthState): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(AUTH_CHANNELS.stateChanged, state);
  }
}
function broadcastSyncStatus(status: SyncStatus): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(SYNC_CHANNELS.statusChanged, status);
  }
}
function broadcastProfileSnapshot(): void {
  const snapshot: ProfileSnapshot = profileService.getSnapshot();
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(PROFILE_CHANNELS.changed, snapshot);
  }
}
function broadcastSocialChange(event: SocialChangeEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(SOCIAL_CHANNELS.changed, event);
  }
}
function broadcastStravaState(state: StravaState): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send(STRAVA_CHANNELS.changed, state);
  }
}
function broadcastBackendState(state: BackendState): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send(BACKEND_CHANNELS.stateChanged, state);
    }
  }
}
// Keep the auth/Account projection aligned with the synced profile row without
// changing auth session state or triggering another profile sync pass.
function syncAuthProfileProjection(): void {
  const profile = profileService.getSnapshot().profile;
  if (!profile) return;
  authRuntime.service.updateProfileProjection({
    handle: profile.handle,
    displayName: profile.displayName,
    avatarKey: profile.avatarKey,
    units: profile.units,
    visibility: profile.visibility,
  });
}
const authRuntime = registerAuthIpc({
  env: appConfig.effectiveEnv,
  onStateChange: (state) => {
    // Sync reacts synchronously (claim guest rides, update the History viewer
    // scope, start/stop timers) before the window hears about the new state.
    syncRuntime?.handleAuthState(state);
    socialRuntime?.handleAuthState(state);
    stravaRuntime?.handleAuthState(state);
    broadcastAuthState(state);
  },
});
// Cloud ride sync: main-process SQLite outbox + Supabase activities; the
// renderer only gets sync:get-status / sync:sync-now / sync:status-changed.
syncRuntime = registerSyncIpc({
  authService: authRuntime.service,
  onStatusChange: broadcastSyncStatus,
  onProfileChanged: () => {
    syncAuthProfileProjection();
    broadcastProfileSnapshot();
    socialRuntime?.notifyProfileChanged();
  },
  onProfileUploaded: () => {
    socialRuntime?.notifyProfileChanged();
  },
  onViewerChange: (userId) => {
    activityService.setViewer(userId);
    gearService.setViewer(userId);
    profileService.setViewer(userId);
    broadcastProfileSnapshot();
  },
});
// Friends, requests, blocks and friends leaderboards: RPC-backed in main with
// an account-scoped local cache; renderer gets projected snapshots only.
socialRuntime = registerSocialIpc({
  authService: authRuntime.service,
  friendsEnabled: appConfig.features.friends,
  onChange: broadcastSocialChange,
});
// Optional Strava upload: connection metadata + local upload states are
// projected over IPC; OAuth token exchange, refresh and Strava calls stay in
// server-side Edge Functions (no tokens/service keys in Electron).
stravaRuntime = registerStravaIpc({
  authService: authRuntime.service,
  env: appConfig.effectiveEnv,
  syncNow: () => syncRuntime?.syncNow() ?? Promise.resolve(),
  onChange: broadcastStravaState,
});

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

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  // Restore + validate any saved session in the background; the window opens
  // immediately and the Account tab updates when restoration settles.
  void authRuntime.service.init();
  // Resolve the backend runtime plan and spawn (packaged managed mode) before
  // creating windows so the preload receives the chosen ws URL synchronously.
  backendManager = new BackendProcessManager({
    isPackaged: app.isPackaged,
    env: process.env,
    platform: process.platform,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    userDataDir: app.getPath("userData"),
    homeDir: os.homedir(),
    onStateChange: broadcastBackendState,
  });
  try {
    await backendManager.start();
  } catch (error) {
    console.error(
      "[caferide] backend manager failed to start:",
      error instanceof Error ? error.message : String(error),
    );
  }
  mainWindow = createMainWindow();
  buildApplicationMenu();

  // Focus refresh is throttled in the sync service; picking the window back up
  // also catches rides saved on another device.
  app.on("browser-window-focus", () => {
    syncRuntime?.notifyWindowFocus();
  });

  app.on("activate", () => {
    if (mainWindow) {
      mainWindow.show();
    } else {
      mainWindow = createMainWindow();
    }
  });
});

let quitCleanupStarted = false;
let servicesDisposed = false;

function disposeAppServices(): void {
  if (servicesDisposed) return;
  servicesDisposed = true;
  unregisterBackendIpc();
  unregisterIpcHandlers();
  unregisterActivityIpc();
  unregisterGearIpc();
  unregisterProfileIpc();
  syncRuntime?.dispose();
  syncRuntime = null;
  socialRuntime?.dispose();
  socialRuntime = null;
  stravaRuntime?.dispose();
  stravaRuntime = null;
  authRuntime.dispose();
  hudSession.dispose();
  powerRuntime.dispose();
}

app.on("before-quit", (event) => {
  // Release display-sleep prevention immediately, before any async backend
  // shutdown delay, then make sure cleanup runs once.
  powerRuntime.dispose();
  if (quitCleanupStarted) return;
  quitCleanupStarted = true;
  const manager = backendManager;
  if (manager) {
    // Let the backend terminate cleanly before the app finishes quitting; the
    // re-entrant app.quit() passes through because cleanup already ran.
    event.preventDefault();
    void manager.stop().finally(() => {
      disposeAppServices();
      app.quit();
    });
    return;
  }
  disposeAppServices();
});

process.on("exit", () => {
  backendManager?.terminateSync();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    backendManager?.terminateSync();
    app.quit();
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
