// HudSession — owns the single optional pop-out HUD window and the latest
// validated HUD state snapshot. The HUD window itself is stateless; this
// session replays the cached snapshot once the HUD page signals it is ready.
import type { Rectangle } from "electron";
import type {
  HudIncline,
  HudPreferencesJson,
  HudRideStateJson,
} from "./hud-contract";
import { parseHudPreferences, type HudSize, type HudVisibility } from "./hud-layout";
import { HudWindow, type HudWindowOptions } from "./hud-window";

// The subset of HudWindow the session drives; injectable for pure unit tests
// without creating real Electron BrowserWindow instances.
export interface HudWindowLike {
  getSize(): HudSize;
  getBounds(): Rectangle;
  applyPreset(size: HudSize, visibility?: HudVisibility): void;
  setClickThrough(ignore: boolean): void;
  sendPreferences(preferencesJson: HudPreferencesJson): void;
  sendIncline(incline: HudIncline): void;
  sendRideState(stateJson: HudRideStateJson | null): void;
  setContentHeight(height: number): void;
  onReady(callback: () => void): void;
  onClose(callback: () => void): void;
  onClosed(callback: () => void): void;
  load(): void;
  show(): void;
  close(): void;
}

export interface HudSessionSnapshot {
  preferencesJson: HudPreferencesJson | null;
  incline: HudIncline | null;
  rideStateJson: HudRideStateJson | null;
}

export class HudSessionCache {
  private preferencesJson: HudPreferencesJson | null = null;
  private incline: HudIncline | null = null;
  private rideStateJson: HudRideStateJson | null = null;
  private restoreBounds: Rectangle | null = null;
  private restoreSize: HudSize | null = null;

  getPreferencesJson(): HudPreferencesJson | null {
    return this.preferencesJson;
  }

  setPreferencesJson(preferencesJson: HudPreferencesJson): void {
    this.preferencesJson = preferencesJson;
  }

  getIncline(): HudIncline | null {
    return this.incline;
  }

  setIncline(incline: HudIncline): void {
    this.incline = { pct: incline.pct, trailId: incline.trailId };
  }

  getRideStateJson(): HudRideStateJson | null {
    return this.rideStateJson;
  }

  setRideStateJson(rideStateJson: HudRideStateJson | null): void {
    this.rideStateJson = rideStateJson;
  }

  getRestoreBounds(): Rectangle | null {
    return this.restoreBounds;
  }

  getRestoreSize(): HudSize | null {
    return this.restoreSize;
  }

  setRestoreBounds(bounds: Rectangle | null, size: HudSize | null = null): void {
    this.restoreBounds = bounds ? { ...bounds } : null;
    this.restoreSize = bounds ? size : null;
  }

  snapshot(): HudSessionSnapshot {
    return {
      preferencesJson: this.preferencesJson,
      incline: this.incline ? { pct: this.incline.pct, trailId: this.incline.trailId } : null,
      rideStateJson: this.rideStateJson,
    };
  }
}

export interface HudSessionOptions {
  // Anchor the first pop-out to the dashboard's display.
  anchorBounds?: () => Rectangle | null;
  cache?: HudSessionCache;
  // Test seam: create a fake HUD window without Electron's BrowserWindow.
  createWindow?: (options: HudWindowOptions) => HudWindowLike;
}

export class HudSession {
  private hud: HudWindowLike | null = null;
  private readonly cache: HudSessionCache;
  private readonly getAnchorBounds: () => Rectangle | null;
  private readonly createWindow: (options: HudWindowOptions) => HudWindowLike;

  constructor(options: HudSessionOptions = {}) {
    this.cache = options.cache ?? new HudSessionCache();
    this.getAnchorBounds = options.anchorBounds ?? (() => null);
    this.createWindow = options.createWindow ?? ((options) => new HudWindow(options));
  }

  // Show the HUD (creating it lazily) and optionally update preferences first.
  // The HUD is destroyed while hidden so no always-on-top panel lingers.
  show(preferencesJson: HudPreferencesJson | null = null): void {
    if (preferencesJson !== null) {
      this.cache.setPreferencesJson(preferencesJson);
      const preferences = parseHudPreferences(preferencesJson);
      if (this.hud) {
        this.hud.applyPreset(preferences.size, preferences.visibility);
        this.hud.setClickThrough(preferences.clickThrough);
        this.hud.sendPreferences(preferencesJson);
      }
    }
    if (this.hud) {
      this.hud.show();
      return;
    }
    const preferences = parseHudPreferences(this.cache.getPreferencesJson());
    const created = this.createWindow({
      size: preferences.size,
      visibility: preferences.visibility,
      restoreBounds: this.cache.getRestoreBounds(),
      restoreSize: this.cache.getRestoreSize(),
      anchorBounds: this.getAnchorBounds(),
    });
    this.attach(created);
    created.onReady(() => {
      if (this.hud === created) this.replaySnapshot(created);
    });
    created.load();
    created.setClickThrough(preferences.clickThrough);
    created.show();
  }

  hide(): void {
    const closing = this.hud;
    if (!closing) return;
    this.cache.setRestoreBounds(closing.getBounds(), closing.getSize());
    this.hud = null;
    closing.close();
  }

  setPreferences(preferencesJson: HudPreferencesJson): void {
    this.cache.setPreferencesJson(preferencesJson);
    const preferences = parseHudPreferences(preferencesJson);
    if (this.hud) {
      // Resize to the new preset before the renderer reflows and reports its
      // measured content height, so the width/height swap lands together.
      this.hud.applyPreset(preferences.size, preferences.visibility);
      this.hud.setClickThrough(preferences.clickThrough);
      this.hud.sendPreferences(preferencesJson);
    }
  }

  setIncline(incline: HudIncline): void {
    this.cache.setIncline(incline);
    this.hud?.sendIncline(incline);
  }

  setRideState(stateJson: HudRideStateJson | null): void {
    this.cache.setRideStateJson(stateJson);
    this.hud?.sendRideState(stateJson);
  }

  setContentHeight(height: number): void {
    this.hud?.setContentHeight(height);
  }

  dispose(): void {
    const hud = this.hud;
    if (!hud) return;
    this.cache.setRestoreBounds(hud.getBounds(), hud.getSize());
    this.hud = null;
    hud.close();
  }

  private attach(hud: HudWindowLike): void {
    hud.onClose(() => {
      if (this.hud === hud) this.cache.setRestoreBounds(hud.getBounds(), hud.getSize());
    });
    hud.onClosed(() => {
      if (this.hud === hud) this.hud = null;
    });
    this.hud = hud;
  }

  private replaySnapshot(hud: HudWindowLike): void {
    const snapshot = this.cache.snapshot();
    if (snapshot.preferencesJson !== null) {
      hud.sendPreferences(snapshot.preferencesJson);
    }
    if (snapshot.incline !== null) {
      hud.sendIncline(snapshot.incline);
    }
    if (snapshot.rideStateJson !== null) {
      hud.sendRideState(snapshot.rideStateJson);
    }
  }
}
