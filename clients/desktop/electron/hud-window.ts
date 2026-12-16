// HudWindow — a frameless, transparent, always-on-top pop-out that floats over
// other apps (e.g. a fullscreen video). Read-only; dragging the whole surface
// moves it.
import { screen } from "electron";
import * as path from "path";
import { Window } from "./window";

const WIDTH = 580;
const MIN_WIDTH = 420;
const HEIGHT = 140;
const MIN_HEIGHT = 84;
const MAX_HEIGHT = 640;
const MARGIN = 20;

export class HudWindow extends Window {
  constructor() {
    super({
      width: WIDTH,
      height: HEIGHT,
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

    // Default to the top-right corner of the primary display.
    const { width } = screen.getPrimaryDisplay().workAreaSize;
    this.move(width - WIDTH - MARGIN, MARGIN);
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
    if (process.platform === "linux") {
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
