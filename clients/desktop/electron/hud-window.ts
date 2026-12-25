// HudWindow — a frameless, transparent, always-on-top pop-out that floats over
// other apps (e.g. a fullscreen video). Read-only; dragging the whole surface
// moves it.
import { screen } from "electron";
import type { Rectangle } from "electron";
import * as path from "path";
import { Window } from "./window";

const WIDTH = 580;
const MIN_WIDTH = 420;
const HEIGHT = 140;
const MIN_HEIGHT = 84;
const MAX_HEIGHT = 640;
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
  private preferencesJson: string | null = null;
  private inclinePct: number | null = null;
  private trailId: string | null = null;
  private rideStateJson: string | null = null;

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
      if (this.preferencesJson !== null) {
        this.win.webContents.send("hud:preferences", this.preferencesJson);
      }
      if (this.inclinePct !== null) {
        this.win.webContents.send("hud:incline", this.inclinePct, this.trailId);
      }
      if (this.rideStateJson !== null) {
        this.win.webContents.send("hud:ride-state", this.rideStateJson);
      }
    });
  }

  // Forward dashboard preferences to the HUD renderer; cached until the page
  // finishes loading so the first showHud() with prefs always lands.
  sendPreferences(preferencesJson: string): void {
    this.preferencesJson = preferencesJson;
    if (!this.win.isDestroyed() && !this.win.webContents.isDestroyed()) {
      this.win.webContents.send("hud:preferences", preferencesJson);
    }
  }

  sendIncline(pct: number | null, trailId: string | null): void {
    this.inclinePct = pct;
    this.trailId = trailId;
    if (!this.win.isDestroyed() && !this.win.webContents.isDestroyed()) {
      this.win.webContents.send("hud:incline", pct, trailId);
    }
  }

  sendRideState(stateJson: string | null): void {
    this.rideStateJson = stateJson;
    if (!this.win.isDestroyed() && !this.win.webContents.isDestroyed()) {
      this.win.webContents.send("hud:ride-state", stateJson);
    }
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
