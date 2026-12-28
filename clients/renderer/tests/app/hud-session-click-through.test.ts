import { describe, expect, it } from "vitest";
import type { Rectangle } from "electron";
import type { HudIncline, HudPreferencesJson, HudRideStateJson } from "../../../desktop/electron/hud-contract";
import type { HudSize, HudVisibility } from "../../../desktop/electron/hud-layout";
import {
  HudSession,
  type HudWindowLike,
} from "../../../desktop/electron/hud-session";
import type { HudWindowOptions } from "../../../desktop/electron/hud-window";

class FakeHudWindow implements HudWindowLike {
  readonly clickThroughCalls: boolean[] = [];
  readonly presets: Array<{ size: HudSize; visibility: HudVisibility | undefined }> = [];
  readonly sentPreferences: HudPreferencesJson[] = [];
  readonly sentInclines: HudIncline[] = [];
  readonly sentRideStates: Array<HudRideStateJson | null> = [];
  readonly heights: number[] = [];
  loaded = false;
  shown = false;
  closed = false;
  ready: (() => void) | null = null;
  onCloseCb: (() => void) | null = null;
  onClosedCb: (() => void) | null = null;
  bounds: Rectangle = { x: 10, y: 20, width: 1120, height: 195 };

  getSize(): HudSize {
    return this.presets.length > 0 ? this.presets[this.presets.length - 1]!.size : "standard";
  }
  getBounds(): Rectangle {
    return this.bounds;
  }
  applyPreset(size: HudSize, visibility?: HudVisibility): void {
    this.presets.push({ size, visibility });
  }
  setClickThrough(ignore: boolean): void {
    this.clickThroughCalls.push(ignore);
  }
  sendPreferences(json: HudPreferencesJson): void {
    this.sentPreferences.push(json);
  }
  sendIncline(incline: HudIncline): void {
    this.sentInclines.push(incline);
  }
  sendRideState(state: HudRideStateJson | null): void {
    this.sentRideStates.push(state);
  }
  setContentHeight(height: number): void {
    this.heights.push(height);
  }
  onReady(cb: () => void): void {
    this.ready = cb;
  }
  onClose(cb: () => void): void {
    this.onCloseCb = cb;
  }
  onClosed(cb: () => void): void {
    this.onClosedCb = cb;
  }
  load(): void {
    this.loaded = true;
  }
  show(): void {
    this.shown = true;
  }
  close(): void {
    this.closed = true;
  }
}

function makeSession() {
  const windows: FakeHudWindow[] = [];
  const options: HudWindowOptions[] = [];
  const session = new HudSession({
    createWindow: (opts) => {
      options.push(opts);
      const win = new FakeHudWindow();
      windows.push(win);
      return win;
    },
  });
  return { session, windows, options };
}

describe("HUD session click-through wiring", () => {
  it("applies click-through from preferences on creation and replays the cached snapshot", () => {
    const { session, windows, options } = makeSession();
    const prefs = JSON.stringify({
      hudSize: "large",
      hudClickThrough: true,
      hudGradientMap: false,
    });
    session.show(prefs);

    expect(options[0]?.size).toBe("large");
    expect(options[0]?.visibility?.gradientMap).toBe(false);
    expect(windows).toHaveLength(1);
    const win = windows[0]!;
    expect(win.loaded).toBe(true);
    expect(win.shown).toBe(true);
    expect(win.clickThroughCalls).toEqual([true]);

    // Snapshot replay sends preferences once the page is ready.
    win.ready?.();
    expect(win.sentPreferences).toEqual([prefs]);
  });

  it("defaults click-through to off for missing or legacy preference payloads", () => {
    const { session, windows } = makeSession();
    session.show(JSON.stringify({ hudSize: "compact" }));
    expect(windows[0]!.clickThroughCalls).toEqual([false]);
  });

  it("updates click-through live on preferences without recreating the HUD window", () => {
    const { session, windows } = makeSession();
    const initial = JSON.stringify({ hudSize: "standard", hudClickThrough: true });
    session.show(initial);
    expect(windows).toHaveLength(1);

    session.setPreferences(JSON.stringify({ hudSize: "standard", hudClickThrough: false }));
    expect(windows).toHaveLength(1);
    expect(windows[0]!.clickThroughCalls).toEqual([true, false]);
    expect(windows[0]!.presets.length).toBe(1);
    expect(windows[0]!.sentPreferences.at(-1)).toContain('"hudClickThrough":false');

    // Showing an already-open HUD with new preferences applies them too.
    session.show(JSON.stringify({ hudSize: "large", hudClickThrough: true }));
    expect(windows).toHaveLength(1);
    expect(windows[0]!.clickThroughCalls).toEqual([true, false, true]);
    expect(windows[0]!.presets.at(-1)?.size).toBe("large");
  });

  it("remembers click-through while hidden and applies it when reopened", () => {
    const { session, windows } = makeSession();
    session.show(JSON.stringify({ hudSize: "standard", hudClickThrough: true }));
    session.hide();
    expect(windows[0]!.closed).toBe(true);

    // Changing the preference while hidden updates the cache only.
    session.setPreferences(JSON.stringify({ hudSize: "compact", hudClickThrough: false }));
    expect(windows).toHaveLength(1);

    session.show();
    expect(windows).toHaveLength(2);
    expect(windows[1]!.clickThroughCalls).toEqual([false]);

    session.setPreferences(JSON.stringify({ hudSize: "standard", hudClickThrough: true }));
    session.hide();
    session.show();
    expect(windows).toHaveLength(3);
    expect(windows[2]!.clickThroughCalls).toEqual([true]);
  });

  it("disposes the HUD window cleanly", () => {
    const { session, windows } = makeSession();
    session.show(JSON.stringify({ hudClickThrough: true }));
    session.dispose();
    expect(windows[0]!.closed).toBe(true);
  });
});
