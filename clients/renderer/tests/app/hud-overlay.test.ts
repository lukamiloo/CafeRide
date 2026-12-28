// @vitest-environment jsdom
// Pop-out HUD overlay preferences: opacity + click-through normalization, root
// application, HUD live preference payloads and opaque-body-preserving CSS.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HUD_OPACITY_DEFAULT_PCT,
  HUD_OPACITY_MAX_PCT,
  HUD_OPACITY_MIN_PCT,
  HUD_OPACITY_STEP_PCT,
  applyHudOverlayPreferences,
  hudOpacityFactor,
  normalizeHudOpacityPct,
} from "../../src/app/hud-overlay";
import { PREFERENCES_STORAGE_KEY } from "../../src/app/preferences";
import { AppStore } from "../../src/app/store";
import { HudScreen } from "../../src/screens/hud";

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererSrc = (relative: string): string =>
  readFileSync(path.resolve(here, "../../src", relative), "utf8");

function fakeContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const target: Record<PropertyKey, unknown> = { canvas };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (prop === "measureText") return () => ({ width: 0 });
      if (
        prop === "createLinearGradient" ||
        prop === "createRadialGradient" ||
        prop === "createPattern"
      ) {
        return () => ({ addColorStop() {} });
      }
      if (prop === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
      const fn = () => {};
      t[prop] = fn;
      return fn;
    },
    set(t, prop, value) {
      t[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

class FakeHudBridge {
  readonly setHeight = vi.fn();
  private preferencesCb: ((json: string) => void) | null = null;

  onPreferences(cb: (json: string) => void): () => void {
    this.preferencesCb = cb;
    return () => {
      if (this.preferencesCb === cb) this.preferencesCb = null;
    };
  }

  onIncline(): () => void {
    return () => {};
  }

  onRideState(): () => void {
    return () => {};
  }

  emitPreferences(payload: Record<string, unknown>): void {
    this.preferencesCb?.(JSON.stringify(payload));
  }
}

let hud: HudScreen | null = null;

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-density");
  document.documentElement.removeAttribute("data-crt");
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.removeAttribute("data-hud-opacity");
  document.documentElement.removeAttribute("data-hud-click-through");
  document.documentElement.style.removeProperty("--hud-opacity");
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", vi.fn(() => 1));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    type: string,
  ) {
    if (type !== "2d") return null;
    return fakeContext(this);
  } as unknown as HTMLCanvasElement["getContext"]);
});

afterEach(() => {
  hud?.dispose();
  hud = null;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-hud-opacity");
  document.documentElement.removeAttribute("data-hud-click-through");
  document.documentElement.style.removeProperty("--hud-opacity");
  delete (window as unknown as { caferideHud?: unknown }).caferideHud;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("HUD overlay opacity normalization", () => {
  it("exposes stable bounds/default/step and clamps whole percentages", () => {
    expect(HUD_OPACITY_MIN_PCT).toBe(60);
    expect(HUD_OPACITY_MAX_PCT).toBe(100);
    expect(HUD_OPACITY_DEFAULT_PCT).toBe(100);
    expect(HUD_OPACITY_STEP_PCT).toBe(5);

    expect(normalizeHudOpacityPct(60)).toBe(60);
    expect(normalizeHudOpacityPct(100)).toBe(100);
    expect(normalizeHudOpacityPct(73.4)).toBe(73);
    expect(normalizeHudOpacityPct(0)).toBe(60);
    expect(normalizeHudOpacityPct(999)).toBe(100);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "80", null, undefined, {}]) {
      expect(normalizeHudOpacityPct(bad)).toBe(100);
    }
    expect(hudOpacityFactor(60)).toBe(0.6);
    expect(hudOpacityFactor(75)).toBe(0.75);
    expect(hudOpacityFactor(400)).toBe(1);
  });

  it("applies CSS opacity and click-through state to the document root", () => {
    const target = document.createElement("div");
    applyHudOverlayPreferences({ hudOpacityPct: 60, hudClickThrough: true }, target);
    expect(target.style.getPropertyValue("--hud-opacity")).toBe("0.6");
    expect(target.dataset.hudOpacity).toBe("60");
    expect(target.dataset.hudClickThrough).toBe("on");

    applyHudOverlayPreferences({ hudOpacityPct: 100, hudClickThrough: false }, target);
    expect(target.style.getPropertyValue("--hud-opacity")).toBe("1");
    expect(target.dataset.hudOpacity).toBe("100");
    expect(target.dataset.hudClickThrough).toBe("off");
  });
});

describe("HUD overlay live application", () => {
  it("hydrates stored overlay preferences on startup and updates live from payloads", () => {
    window.localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ hudOpacityPct: 75, hudClickThrough: true }),
    );
    const bridge = new FakeHudBridge();
    (window as unknown as { caferideHud: FakeHudBridge }).caferideHud = bridge;
    hud = new HudScreen(new AppStore(), { onSetPaused: vi.fn() });
    document.body.appendChild(hud.el);

    expect(document.documentElement.style.getPropertyValue("--hud-opacity")).toBe("0.75");
    expect(document.documentElement.dataset.hudOpacity).toBe("75");
    expect(document.documentElement.dataset.hudClickThrough).toBe("on");

    // Live IPC payload updates opacity + click-through without layout side effects.
    bridge.emitPreferences({ hudOpacityPct: 60, hudClickThrough: false });
    expect(document.documentElement.style.getPropertyValue("--hud-opacity")).toBe("0.6");
    expect(document.documentElement.dataset.hudOpacity).toBe("60");
    expect(document.documentElement.dataset.hudClickThrough).toBe("off");

    bridge.emitPreferences({
      hudOpacityPct: 80,
      hudClickThrough: true,
      hudSize: "compact",
      hudCadeCam: false,
      hudNextSet: false,
    });
    expect(document.documentElement.style.getPropertyValue("--hud-opacity")).toBe("0.8");
    expect(document.documentElement.dataset.hudClickThrough).toBe("on");
    expect(hud.el.dataset.size).toBe("compact");
    expect(hud.el.classList.contains("hide-cade")).toBe(true);
    expect(hud.el.classList.contains("hide-next")).toBe(true);
    expect((hud.el.querySelector(".hud-cade") as HTMLElement).hidden).toBe(true);

    // Legacy payloads without overlay fields restore safe defaults.
    bridge.emitPreferences({ hudSize: "large" });
    expect(document.documentElement.style.getPropertyValue("--hud-opacity")).toBe("1");
    expect(document.documentElement.dataset.hudOpacity).toBe("100");
    expect(document.documentElement.dataset.hudClickThrough).toBe("off");
    expect(hud.el.dataset.size).toBe("large");
  });

  it("keeps HUD opacity CSS-based on the HUD surface while leaving the body transparent", () => {
    const css = rendererSrc("styles/hud.css");
    expect(css).toContain("html, body { background: transparent; overflow: hidden; }");
    expect(css).toMatch(/\.hud \{[\s\S]*opacity: var\(--hud-opacity, 1\);/);
    expect(css).not.toContain("body { opacity:");
    expect(rendererSrc("screens/hud.ts")).toContain("applyHudOverlayPreferences(prefs);");
    const settings = rendererSrc("screens/settings.ts");
    expect(settings).toContain("applyHudOverlayPreferences(this.prefs);");
    expect(settings).toContain("applyHudOverlayPreferences(prefs);");
  });
});
