// HudWindow — a frameless, transparent, always-on-top pop-out that floats over
// other apps (e.g. a fullscreen video). Dragging the surface moves it; the
// workout pause/resume button stays clickable via a no-drag hit target.
import { screen } from "electron";
import type { Rectangle } from "electron";
import * as path from "path";
import {
  HUD_CHANNELS,
  type HudIncline,
  type HudPreferencesJson,
  type HudRideStateJson,
  type MainToHudChannel,
} from "./hud-contract";
import {
  DEFAULT_HUD_VISIBILITY,
  HUD_DEFAULT_SIZE,
  HUD_MIN_HEIGHT,
  HUD_MIN_WIDTH,
  computeHudBounds,
  computePresetResize,
  fitHudContentSize,
  type HudSize,
  type HudVisibility,
} from "./hud-layout";
import { rendererDistDir } from "./renderer-assets";
import { Window } from "./window";

export interface HudWindowOptions {
  // HUD size preset from preferences (width + nominal starting height).
  size?: HudSize;
  // Visibility toggles from preferences (initial height estimate only).
  visibility?: HudVisibility;
  // Last position/size while hidden (recreated lazily on pop-out).
  restoreBounds?: Rectangle | null;
  // Preset the restored bounds were saved under.
  restoreSize?: HudSize | null;
  // Anchor display to the dashboard's display for first pop-out.
  anchorBounds?: Rectangle | null;
}

function displayContaining(bounds: Rectangle) {
  return screen.getDisplayNearestPoint({
    x: Math.round(bounds.x + bounds.width / 2),
    y: Math.round(bounds.y + bounds.height / 2),
  });
}

export class HudWindow extends Window {
  private ready = false;
  private hudSize: HudSize;
  private readonly readyCallbacks: Array<() => void> = [];

  constructor(options: HudWindowOptions = {}) {
    const size = options.size ?? HUD_DEFAULT_SIZE;
    const visibility = options.visibility ?? DEFAULT_HUD_VISIBILITY;
    const display = options.restoreBounds
      ? displayContaining(options.restoreBounds)
      : options.anchorBounds
        ? screen.getDisplayMatching(options.anchorBounds)
        : screen.getPrimaryDisplay();
    const bounds = computeHudBounds({
      size,
      visibility,
      workArea: display.workArea,
      restoreBounds: options.restoreBounds,
      restoreSize: options.restoreSize,
    });
    super({
      ...bounds,
      minWidth: HUD_MIN_WIDTH,
      minHeight: HUD_MIN_HEIGHT,
      frameless: true,
      transparent: true,
      alwaysOnTop: true,
      resizable: true,
      fullscreenable: false,
      maximizable: false,
      show: false, // popped out on demand via the dashboard button
      // On macOS a non-activating panel floats above fullscreen apps on every
      // Space, without the Space-bounce/process-type side effects of
      // setVisibleOnAllWorkspaces, and can't be pushed into fullscreen itself.
      type: process.platform === "darwin" ? "panel" : undefined,
      preload: path.join(__dirname, "preload-hud.js"),
    });
    this.hudSize = size;

    this.lockAboveVideo();
    this.win.webContents.on("did-finish-load", () => {
      this.ready = true;
      const callbacks = this.readyCallbacks.splice(0);
      for (const callback of callbacks) {
        if (this.win.isDestroyed()) break;
        callback();
      }
    });
  }

  getSize(): HudSize {
    return this.hudSize;
  }

  // One-shot callback for when the HUD page has finished loading; runs
  // immediately if called after load. HudSession uses this to replay the
  // latest state snapshot so the first show's payloads always land.
  onReady(callback: () => void): void {
    if (this.win.isDestroyed() || this.win.webContents.isDestroyed()) return;
    if (this.ready) {
      callback();
      return;
    }
    this.readyCallbacks.push(callback);
  }

  // Forward state to the HUD renderer once its page is ready. Sends before
  // load are dropped; HudSession replays its snapshot on ready instead.
  sendPreferences(preferencesJson: HudPreferencesJson): void {
    this.send(HUD_CHANNELS.preferences, preferencesJson);
  }

  sendIncline(incline: HudIncline): void {
    this.send(HUD_CHANNELS.incline, incline.pct, incline.trailId);
  }

  sendRideState(stateJson: HudRideStateJson | null): void {
    this.send(HUD_CHANNELS.rideState, stateJson);
  }

  private send(channel: MainToHudChannel, ...args: unknown[]): void {
    if (!this.ready || this.win.isDestroyed() || this.win.webContents.isDestroyed()) {
      return;
    }
    this.win.webContents.send(channel, ...args);
  }

  load(): void {
    // Load the built HUD page by default; CAFERIDE_HUD_URL overrides for HMR
    // dev (e.g. a Vite dev server for the renderer).
    const url = process.env.CAFERIDE_HUD_URL;
    if (url) {
      void this.win.loadURL(url);
    } else {
      void this.win.loadFile(path.join(rendererDistDir(), "hud.html"));
    }
  }

  // Show the HUD without focusing it: popping it out over a fullscreen
  // dashboard must not steal key status, exit fullscreen, or open a new Space.
  override show(): void {
    this.showInactive();
  }

  // Click-through overlay: HUD ignores mouse events so clicks/drags reach the
  // video or app underneath. HudSession drives this from preferences on
  // startup, reopen and live hud:preferences updates; the dashboard Settings
  // toggle turns it back off to regain control.
  setClickThrough(ignore: boolean): void {
    super.setClickThrough(ignore);
  }

  private lockAboveVideo(): void {
    this.setAlwaysOnTop("screen-saver");
    if (process.platform === "linux" || process.platform === "darwin") {
      // With skipTransformProcessType + a panel on macOS this explicitly joins
      // all Spaces/fullscreen apps without flipping the app's process type.
      this.showOnAllWorkspaces(true);
    }
  }

  // Apply a different HUD size preset (Compact/Standard/Large) live: adopt the
  // new wide-strip target bounds, clamped to the current display work area.
  applyPreset(
    size: HudSize,
    visibility: HudVisibility = DEFAULT_HUD_VISIBILITY,
  ): void {
    if (size === this.hudSize || this.win.isDestroyed()) {
      this.hudSize = size;
      return;
    }
    this.hudSize = size;
    const current = this.win.getBounds();
    const next = computePresetResize(current, size, displayContaining(current).workArea, visibility);
    this.win.setBounds(next);
  }

  // Shrink-wrap the window height to the renderer content height, preserving
  // any width the user has resized the HUD to and clamping to the work area.
  setContentHeight(height: number): void {
    if (this.win.isDestroyed()) return;
    const [currentW] = this.win.getContentSize();
    const next = fitHudContentSize(currentW, height, displayContaining(this.win.getBounds()).workArea);
    this.win.setContentSize(next.width, next.height);
  }
}
