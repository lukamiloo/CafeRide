// Shared reduced-motion resolver: system preference OR manual Reduce motion
// override, live change notifications for JS/canvas consumers, CSS override
// presence and Home/Pixel Trail/game workout/HUD wiring checks.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MotionPreference } from "../../src/app/graphics";
import {
  currentReducedMotion,
  resolveReducedMotion,
  systemPrefersReducedMotion,
  watchReducedMotion,
} from "../../src/app/motion";
import {
  PREFERENCES_STORAGE_KEY,
  loadPreferences,
  savePreferences,
} from "../../src/app/preferences";

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererSrc = (relative: string): string =>
  readFileSync(path.resolve(here, "../../src", relative), "utf8");

class FakeStorage {
  readonly data = new Map<string, string>();

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.data.set(key, String(value));
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }
}

interface MotionEnv {
  storage: FakeStorage;
  setSystem(next: boolean): void;
  matchMediaListenerCount(): number;
  setStoredMotion(motion: MotionPreference): void;
}

function installMotionEnv(systemInitial = false): MotionEnv {
  const storage = new FakeStorage();
  const events = new EventTarget();
  let system = systemInitial;
  const mediaListeners = new Set<() => void>();
  const win = {
    localStorage: storage,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: (event: Event) => events.dispatchEvent(event),
    matchMedia: vi.fn((query: string) => ({
      matches: system,
      media: query,
      onchange: null,
      addEventListener: (type: string, listener: () => void) => {
        if (type === "change") mediaListeners.add(listener);
      },
      removeEventListener: (type: string, listener: () => void) => {
        if (type === "change") mediaListeners.delete(listener);
      },
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  };
  vi.stubGlobal("window", win);
  return {
    storage,
    setSystem(next: boolean): void {
      system = next;
      for (const listener of [...mediaListeners]) listener();
    },
    setStoredMotion(motion: MotionPreference): void {
      storage.data.set(PREFERENCES_STORAGE_KEY, JSON.stringify({ motion }));
    },
    matchMediaListenerCount: () => mediaListeners.size,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("resolveReducedMotion", () => {
  it("honors system reduced motion in both modes and the manual override", () => {
    expect(resolveReducedMotion(false, "system")).toBe(false);
    expect(resolveReducedMotion(true, "system")).toBe(true);
    expect(resolveReducedMotion(false, "reduce")).toBe(true);
    expect(resolveReducedMotion(true, "reduce")).toBe(true);
  });
});

describe("currentReducedMotion", () => {
  it("falls back to system default (no override) when no preference is stored", () => {
    const env = installMotionEnv(false);
    expect(systemPrefersReducedMotion()).toBe(false);
    expect(loadPreferences().motion).toBe("system");
    expect(currentReducedMotion()).toBe(false);

    env.setSystem(true);
    expect(systemPrefersReducedMotion()).toBe(true);
    expect(currentReducedMotion()).toBe(true);
  });

  it("forces reduced motion when the stored override is reduce even with system off", () => {
    const env = installMotionEnv(false);
    savePreferences({ ...loadPreferences(), motion: "reduce" });
    expect(systemPrefersReducedMotion()).toBe(false);
    expect(currentReducedMotion()).toBe(true);
    expect(currentReducedMotion("reduce")).toBe(true);
    expect(currentReducedMotion("system")).toBe(false);

    env.setSystem(false);
    env.setStoredMotion("system");
    expect(currentReducedMotion()).toBe(false);
  });

  it("returns false safely when matchMedia is unavailable", () => {
    vi.stubGlobal("window", {
      localStorage: new FakeStorage(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    expect(systemPrefersReducedMotion()).toBe(false);
    expect(currentReducedMotion()).toBe(false);
  });
});

describe("watchReducedMotion", () => {
  it("notifies on system and preference changes with OR semantics", () => {
    const env = installMotionEnv(false);
    const seen: boolean[] = [];
    const watcher = watchReducedMotion((reduced) => seen.push(reduced));
    expect(watcher.reduced).toBe(false);
    expect(env.matchMediaListenerCount()).toBe(1);

    // System turns reduce on -> effective true.
    env.setSystem(true);
    expect(watcher.reduced).toBe(true);
    expect(seen).toEqual([true]);

    // Manual override set to reduce while system is already reduce: no change.
    savePreferences({ ...loadPreferences(), motion: "reduce" });
    expect(seen).toEqual([true]);

    // System turns off while override remains reduce: stays reduced.
    env.setSystem(false);
    expect(watcher.reduced).toBe(true);
    expect(seen).toEqual([true]);

    // Choosing System default while system is off -> effective false.
    savePreferences({ ...loadPreferences(), motion: "system" });
    expect(watcher.reduced).toBe(false);
    expect(seen).toEqual([true, false]);

    // With system off, selecting Reduce motion toggles effective true live.
    savePreferences({ ...loadPreferences(), motion: "reduce" });
    expect(watcher.reduced).toBe(true);
    expect(seen).toEqual([true, false, true]);

    // Unrelated preference writes do not trigger duplicate notifications.
    savePreferences({ ...loadPreferences(), riderName: "Ada" });
    expect(seen).toEqual([true, false, true]);

    watcher.dispose();
    expect(env.matchMediaListenerCount()).toBe(0);
    env.setSystem(true);
    savePreferences({ ...loadPreferences(), motion: "system" });
    expect(seen).toEqual([true, false, true]);
  });

  it("supports HUD-style IPC motion state via getMotion + refresh without preference events", () => {
    const env = installMotionEnv(false);
    let motion: MotionPreference = "system";
    const seen: boolean[] = [];
    const watcher = watchReducedMotion((reduced) => seen.push(reduced), {
      getMotion: () => motion,
      listenToPreferences: false,
    });
    expect(watcher.reduced).toBe(false);

    // Stored dashboard preference events are ignored; applyPreferences refreshes.
    env.setStoredMotion("reduce");
    savePreferences({ ...loadPreferences(), motion: "reduce" });
    expect(watcher.reduced).toBe(false);

    motion = "reduce";
    watcher.refresh();
    expect(watcher.reduced).toBe(true);
    expect(seen).toEqual([true]);

    env.setSystem(false);
    motion = "system";
    watcher.refresh();
    expect(watcher.reduced).toBe(false);
    expect(seen).toEqual([true, false]);

    env.setSystem(true);
    expect(watcher.reduced).toBe(true);
    expect(seen).toEqual([true, false, true]);

    watcher.dispose();
  });
});

describe("motion CSS + canvas consumer wiring", () => {
  const reducedCssFiles = [
    "styles/backend-status.css",
    "styles/bike-locker.css",
    "styles/friends.css",
    "styles/home.css",
    "styles/hud.css",
    "styles/settings.css",
    "styles/themes.css",
    "styles/trail-picker.css",
    "styles/workout-game.css",
    "styles/workout-ride.css",
    "styles/workouts.css",
    "game/pixel-trail/pixel-trail.css",
  ];

  it("keeps system reduced-motion rules and adds equivalent root data-motion overrides", () => {
    for (const file of reducedCssFiles) {
      const css = rendererSrc(file);
      expect(css, `${file} keeps prefers-reduced-motion`).toContain(
        "@media (prefers-reduced-motion: reduce)",
      );
      expect(css, `${file} has manual override`).toContain('html[data-motion="reduce"]');
    }
    // The global override also shortens remaining transitions/animations
    // outside the per-screen blocks (dashboard buttons, modals/overlays, HUD).
    const themes = rendererSrc("styles/themes.css");
    expect(themes).toContain("animation-duration: 0.01ms !important;");
    expect(themes).toContain("transition-duration: 0.01ms !important;");
    expect(rendererSrc("styles/hud.css")).toContain(
      'html[data-motion="reduce"] .hud *',
    );
    expect(rendererSrc("styles/settings.css")).toContain(
      'html[data-motion="reduce"] .settings-panel { animation: none; }',
    );
  });

  it("routes Home, Pixel Trail, game workouts and the HUD through the shared motion helper", () => {
    const home = rendererSrc("screens/home.ts");
    expect(home).toContain('from "../app/motion"');
    expect(home).toContain("currentReducedMotion()");
    expect(home).toContain("watchReducedMotion(");
    expect(home).not.toContain("matchMedia(");
    expect(home).toContain("this.reducedMotion = reduced;");

    const trail = rendererSrc("game/pixel-trail/pixel-trail.ts");
    expect(trail).toContain('from "../../app/motion"');
    expect(trail).toContain("currentReducedMotion()");
    expect(trail).toContain("watchReducedMotion(");
    expect(trail).not.toContain("matchMedia(");
    expect(trail).toContain("this.telemetry.visualState(online, this.reducedMotion)");

    const workout = rendererSrc("screens/ride/workout-game-view.ts");
    expect(workout).toContain('from "../../app/motion"');
    expect(workout).toContain("currentReducedMotion()");
    expect(workout).toContain("watchReducedMotion(");
    expect(workout).not.toContain("matchMedia(");
    expect(workout).toContain("this.telemetry.visualState(riding, this.reducedMotion)");

    const hud = rendererSrc("screens/hud.ts");
    expect(hud).toContain('from "../app/motion"');
    expect(hud).toContain("currentReducedMotion()");
    expect(hud).toContain("watchReducedMotion(");
    expect(hud).not.toContain("matchMedia(");
    expect(hud).toContain("listenToPreferences: false");
    expect(hud).toContain("this.motionWatch?.refresh();");
    expect(hud).toContain("this.telemetry.visualState(pedaling, this.reducedMotion, true)");
  });
});
