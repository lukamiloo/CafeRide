// HudWindow — a frameless, transparent, always-on-top pop-out that floats over
// other apps (e.g. a fullscreen video). Read-only; dragging the whole surface
// moves it.
import { screen } from "electron";
import * as path from "path";
import { Window } from "./window";

const WIDTH = 580;
const HEIGHT = 140;
const MARGIN = 20;

export class HudWindow extends Window {
  constructor() {
    super({
      width: WIDTH,
      height: HEIGHT,
      frameless: true,
      transparent: true,
      alwaysOnTop: true,
      resizable: false,
      show: false, // popped out on demand via the dashboard button
      preload: path.join(__dirname, "preload-hud.js"),
    });

    // Float over fullscreen video and follow the user across Spaces.
    this.lockAboveVideo();

    // Default to the top-right corner of the primary display.
    const { width } = screen.getPrimaryDisplay().workAreaSize;
    this.move(width - WIDTH - MARGIN, MARGIN);
  }

  load(): void {
    // Load the built HUD by default; CAFERIDE_HUD_URL overrides for HMR dev
    // (e.g. a Vite dev server on :5174).
    const url = process.env.CAFERIDE_HUD_URL;
    if (url) {
      void this.win.loadURL(url);
    } else {
      void this.win.loadFile(path.join(__dirname, "../dist/index.html"));
    }
  }

  lockAboveVideo(): void {
    this.setAlwaysOnTop("screen-saver");
  }

  // Shrink-wrap the window height to the renderer content height.
  setContentHeight(height: number): void {
    const h = Math.max(84, Math.min(640, Math.round(height)));
    this.win.setContentSize(WIDTH, h);
  }
}
