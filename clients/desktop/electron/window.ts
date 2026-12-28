// Window — abstract base for every window the desktop app creates. Wraps an
// Electron BrowserWindow and exposes a small, intent-revealing API so concrete
// window types (MainWindow, HudWindow) declare only their differences.
import { BrowserWindow } from "electron";
import type { Rectangle } from "electron";
import { WINDOW_CHANNELS, type WindowControlState } from "./window-contract";

export interface WindowOptions {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  frameless?: boolean;
  transparent?: boolean;
  alwaysOnTop?: boolean;
  resizable?: boolean;
  show?: boolean;
  fullscreenable?: boolean;
  maximizable?: boolean;
  // macOS window type (e.g. "panel" floats above fullscreen apps on all Spaces).
  type?: string;
  preload?: string; // absolute path to a preload script
}

export abstract class Window {
  protected readonly win: BrowserWindow;

  constructor(options: WindowOptions = {}) {
    this.win = new BrowserWindow({
      x: options.x,
      y: options.y,
      width: options.width ?? 800,
      height: options.height ?? 600,
      minWidth: options.minWidth,
      minHeight: options.minHeight,
      frame: !(options.frameless ?? false),
      transparent: options.transparent ?? false,
      alwaysOnTop: options.alwaysOnTop ?? false,
      resizable: options.resizable ?? true,
      fullscreenable: options.fullscreenable ?? true,
      maximizable: options.maximizable ?? true,
      show: options.show ?? true,
      ...(options.type ? { type: options.type } : {}),
      hasShadow: !(options.transparent ?? false),
      backgroundColor: options.transparent ? "#00000000" : undefined,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        preload: options.preload,
      },
    });

    // Keep the custom Linux/Windows titlebar in sync with maximize/fullscreen.
    this.win.on("maximize", () => this.sendWindowState());
    this.win.on("unmaximize", () => this.sendWindowState());
    this.win.on("enter-full-screen", () => this.sendWindowState());
    this.win.on("leave-full-screen", () => this.sendWindowState());
  }

  // Load whatever content this window type is meant to show.
  abstract load(): void;

  setAlwaysOnTop(level: "normal" | "floating" | "screen-saver"): void {
    this.win.setAlwaysOnTop(true, level);
  }

  // Keep the window on every Space, optionally above fullscreen apps. Only
  // needed on Linux: macOS uses `type: "panel"` to float over fullscreen
  // without transforming the app's process type (which bounces Spaces/hides
  // the Dock icon).
  showOnAllWorkspaces(visibleOnFullScreen: boolean): void {
    this.win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen,
      skipTransformProcessType: true,
    });
  }

  setTransparent(transparent: boolean): void {
    this.win.setBackgroundColor(transparent ? "#00000000" : "#ffffff");
  }

  // Let clicks fall through to the window underneath (pop-out HUD click-through
  // overlay). `forward` keeps hover/move updates flowing on macOS/Windows while
  // clicks and drags pass through; turning it off restores full interaction.
  setClickThrough(ignore: boolean): void {
    if (this.win.isDestroyed()) return;
    if (ignore) this.win.setIgnoreMouseEvents(true, { forward: true });
    else this.win.setIgnoreMouseEvents(false);
  }

  move(x: number, y: number): void {
    this.win.setPosition(x, y);
  }

  getBounds(): Rectangle {
    return this.win.getBounds();
  }

  show(): void {
    if (!this.win.isDestroyed()) this.win.show();
  }

  // Restore, show and focus the window (used by the second-instance handler).
  focus(): void {
    if (this.win.isDestroyed()) return;
    if (this.win.isMinimized()) this.win.restore();
    if (!this.win.isVisible()) this.win.show();
    this.win.focus();
  }

  // Show without activating/focusing the window.
  showInactive(): void {
    if (!this.win.isDestroyed()) this.win.showInactive();
  }

  hide(): void {
    if (!this.win.isDestroyed()) this.win.hide();
  }

  close(): void {
    if (!this.win.isDestroyed()) this.win.close();
  }

  minimize(): void {
    if (!this.win.isDestroyed()) this.win.minimize();
  }

  toggleMaximize(): void {
    if (this.win.isDestroyed()) return;
    if (this.win.isMaximized()) this.win.unmaximize();
    else this.win.maximize();
  }

  getWindowControlState(): WindowControlState {
    if (this.win.isDestroyed()) return { maximized: false, fullscreen: false };
    return {
      maximized: this.win.isMaximized(),
      fullscreen: this.win.isFullScreen(),
    };
  }

  sendWindowState(): void {
    if (this.win.isDestroyed() || this.win.webContents.isDestroyed()) return;
    this.win.webContents.send(WINDOW_CHANNELS.stateChanged, this.getWindowControlState());
  }

  // Invoked before the window closes, while it is still alive (bounds are
  // still queryable). Fires for native close (close button, Cmd+W) and close().
  onClose(callback: () => void): void {
    this.win.on("close", callback);
  }

  // Invoked after the window has been closed (its close button, Cmd+W, etc.).
  onClosed(callback: () => void): void {
    this.win.on("closed", callback);
  }
}
