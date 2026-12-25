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
import { Window } from "./window";

const WIDTH = 580;
// Narrow enough for the Compact HUD preset side by side with another app.
const MIN_WIDTH = 320;
const HEIGHT = 140;
const MIN_HEIGHT = 56;
// Large HUD + ramp target + next set can wrap taller than the old 640 cap.
const MAX_HEIGHT = 900;
const MARGIN = 20;

export interface HudWindowOptions {
  // Last position/size while hidden (recreated lazily on pop-out).
  restoreBounds?: Rectangle | null;
  // Anchor display to the dashboard's display for first pop-out.
  anchorBounds?: Rectangle | null;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function initialBounds(options: HudWindowOptions): Rectangle {
  const saved = options.restoreBounds;
  if (saved) {
    const width = Math.max(MIN_WIDTH, saved.width);
    const height = clamp(saved.height, MIN_HEIGHT, MAX_HEIGHT);
    const display = screen.getDisplayNearestPoint({
      x: Math.round(saved.x + saved.width / 2),
      y: Math.round(saved.y + saved.height / 2),
    });
    const area = display.workArea;
    return {
      x: clamp(saved.x, area.x, area.x + area.width - width),
      y: clamp(saved.y, area.y, area.y + area.height - height),
      width,
      height,
    };
  }

  const display = options.anchorBounds
    ? screen.getDisplayMatching(options.anchorBounds)
    : screen.getPrimaryDisplay();
  const area = display.workArea;
  return {
    x: area.x + area.width - WIDTH - MARGIN,
    y: area.y + MARGIN,
    width: WIDTH,
    height: HEIGHT,
  };
}

export class HudWindow extends Window {
  private ready = false;
  private readonly readyCallbacks: Array<() => void> = [];

  constructor(options: HudWindowOptions = {}) {
    const bounds = initialBounds(options);
    super({
      ...bounds,
      minWidth: MIN_WIDTH,
      minHeight: MIN_HEIGHT,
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
      void this.win.loadFile(path.join(__dirname, "../../renderer/dist/hud.html"));
    }
  }

  // Show the HUD without focusing it: popping it out over a fullscreen
  // dashboard must not steal key status, exit fullscreen, or open a new Space.
  override show(): void {
    this.showInactive();
  }

  private lockAboveVideo(): void {
    this.setAlwaysOnTop("screen-saver");
    if (process.platform === "linux" || process.platform === "darwin") {
      // With skipTransformProcessType + a panel on macOS this explicitly joins
      // all Spaces/fullscreen apps without flipping the app's process type.
      this.showOnAllWorkspaces(true);
    }
  }

  // Shrink-wrap the window height to the renderer content height, preserving
  // any width the user has resized the HUD to.
  setContentHeight(height: number): void {
    const h = Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, Math.round(height)));
    const [currentW] = this.win.getContentSize();
    const w = Math.max(MIN_WIDTH, currentW);
    this.win.setContentSize(w, h);
  }
}
