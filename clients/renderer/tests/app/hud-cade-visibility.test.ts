// @vitest-environment jsdom
// Pop-out HUD Cade live-cam visibility across classic / No-nonsense workouts,
// game-mode workouts, Free Ride, idle, preference toggles and snapshot replay.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  WORKOUT_STEP_MODE_ERG,
  type WorkoutState,
} from "@caferide/core";
import { AppStore } from "../../src/app/store";
import { HudScreen } from "../../src/screens/hud";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoFile = (relative: string): string =>
  readFileSync(path.resolve(here, "../../../..", relative), "utf8");

interface DrawCounters {
  cadeClearRect: number;
}

function fakeContext(
  canvas: HTMLCanvasElement,
  counters: DrawCounters,
): CanvasRenderingContext2D {
  const target: Record<PropertyKey, unknown> = { canvas };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (prop === "clearRect" && canvas.id === "hud-cade-canvas") {
        return () => {
          counters.cadeClearRect++;
        };
      }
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
  private inclineCb: ((pct: number | null, trailId: string | null) => void) | null = null;
  private rideStateCb: ((json: string | null) => void) | null = null;

  onPreferences(cb: (json: string) => void): () => void {
    this.preferencesCb = cb;
    return () => {
      if (this.preferencesCb === cb) this.preferencesCb = null;
    };
  }

  onIncline(cb: (pct: number | null, trailId: string | null) => void): () => void {
    this.inclineCb = cb;
    return () => {
      if (this.inclineCb === cb) this.inclineCb = null;
    };
  }

  onRideState(cb: (json: string | null) => void): () => void {
    this.rideStateCb = cb;
    return () => {
      if (this.rideStateCb === cb) this.rideStateCb = null;
    };
  }

  emitPreferences(patch: Record<string, unknown> = {}): void {
    this.preferencesCb?.(JSON.stringify({ hudCadeCam: true, ...patch }));
  }

  emitIncline(pct: number | null, trailId: string | null): void {
    this.inclineCb?.(pct, trailId);
  }

  emitRideState(json: string | null): void {
    this.rideStateCb?.(json);
  }
}

interface Harness {
  hud: HudScreen;
  store: AppStore;
  bridge: FakeHudBridge;
  counters: DrawCounters;
}

let harness: Harness | null = null;
let rafQueue: Map<number, FrameRequestCallback>;
let rafSeq = 0;

function flushAnimationFrames(): void {
  // Run one snapshot of pending callbacks without looping on newly scheduled
  // frames; the HUD frame callback always queues the next animation frame.
  const pending = [...rafQueue.entries()];
  rafQueue.clear();
  for (const [, cb] of pending) cb(performance.now());
}

function mount(): Harness {
  const store = new AppStore();
  const bridge = new FakeHudBridge();
  const counters: DrawCounters = { cadeClearRect: 0 };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
    type: string,
  ) {
    if (type !== "2d") return null;
    return fakeContext(this, counters);
  } as unknown as HTMLCanvasElement["getContext"]);
  (window as unknown as { caferideHud?: unknown }).caferideHud = bridge;
  const hud = new HudScreen(store, { onSetPaused: vi.fn() });
  document.body.appendChild(hud.el);
  const el = hud.el;
  Object.defineProperty(el, "getBoundingClientRect", {
    configurable: true,
    value: () => {
      const hidden = el.classList.contains("hide-cade");
      return {
        x: 0,
        y: 0,
        width: 1000,
        height: hidden ? 150 : 200,
        top: 0,
        right: 1000,
        bottom: hidden ? 150 : 200,
        left: 0,
        toJSON() {},
      } as DOMRect;
    },
  });
  harness = { hud, store, bridge, counters };
  return harness;
}

function workoutState(status: number): WorkoutState {
  return {
    status,
    pauseReason: 0,
    workoutId: "w1",
    workoutName: "Classic Tempo",
    stepIndex: 0,
    stepCount: 1,
    stepLabel: "Steady",
    stepDurationS: 120,
    stepRemainingS: 60,
    targetPowerW: 120,
    targetMode: WORKOUT_STEP_MODE_ERG,
    targetGradeCentiPct: 0,
    targetCadenceRpm: 0,
    totalElapsedS: 60,
    workoutRemainingS: 60,
  };
}

function cadeCard(hud: HudScreen): HTMLElement {
  return hud.el.querySelector(".hud-cade") as HTMLElement;
}

function expectCadeVisible(hud: HudScreen): void {
  expect(cadeCard(hud).hidden).toBe(false);
  expect(hud.el.classList.contains("hide-cade")).toBe(false);
}

function expectCadeHidden(hud: HudScreen): void {
  expect(cadeCard(hud).hidden).toBe(true);
  expect(hud.el.classList.contains("hide-cade")).toBe(true);
}

function lastHeight(bridge: FakeHudBridge): number | undefined {
  const calls = bridge.setHeight.mock.calls;
  return calls.length > 0 ? (calls[calls.length - 1]?.[0] as number) : undefined;
}

beforeEach(() => {
  window.localStorage.clear();
  rafQueue = new Map();
  rafSeq = 0;
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-density");
  document.documentElement.removeAttribute("data-crt");
  document.documentElement.removeAttribute("data-motion");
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
  vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
    const id = ++rafSeq;
    rafQueue.set(id, cb);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    rafQueue.delete(id);
  });
  Object.defineProperty(window, "caferideHud", {
    configurable: true,
    writable: true,
    value: undefined,
  });
});

afterEach(() => {
  harness?.hud.dispose();
  harness?.store.dispose();
  harness = null;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-density");
  document.documentElement.removeAttribute("data-crt");
  document.documentElement.removeAttribute("data-motion");
  window.localStorage.clear();
  delete (window as unknown as { caferideHud?: unknown }).caferideHud;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("HUD Cade live cam — classic / No-nonsense workouts", () => {
  it("hides the Cade card and reflows height during classic running, paused and finished states", () => {
    const { hud, store, bridge } = mount();
    flushAnimationFrames();
    expectCadeVisible(hud);
    expect(lastHeight(bridge)).toBe(200);

    store.update({ connected: true, sourceConnected: true });
    store.update({ workoutState: workoutState(WORKOUT_STATUS_RUNNING) });
    bridge.emitIncline(null, "city-trail");
    flushAnimationFrames();
    expectCadeHidden(hud);
    expect(lastHeight(bridge)).toBe(150);
    // Workout cards/pause controls are preserved; only Cade's card is removed.
    expect((hud.el.querySelector("#hud-workout") as HTMLElement).hidden).toBe(false);
    expect((hud.el.querySelector("#hud-pause-btn") as HTMLButtonElement).hidden).toBe(false);

    store.update({ workoutState: workoutState(WORKOUT_STATUS_PAUSED) });
    flushAnimationFrames();
    expectCadeHidden(hud);

    store.update({ workoutState: workoutState(WORKOUT_STATUS_FINISHED) });
    flushAnimationFrames();
    expectCadeHidden(hud);
    expect((hud.el.querySelector("#hud-ended") as HTMLElement).hidden).toBe(false);
  });

  it("re-shows Cade on classic -> Free Ride transition even on the same trail id", () => {
    const { hud, store, bridge } = mount();
    store.update({ workoutState: workoutState(WORKOUT_STATUS_RUNNING) });
    bridge.emitIncline(null, "city-trail");
    flushAnimationFrames();
    expectCadeHidden(hud);

    store.update({ workoutState: null });
    bridge.emitRideState(
      JSON.stringify({
        status: "riding",
        trailName: "London Trail",
        distanceM: 500,
        totalDistanceM: 8000,
        climbM: 10,
        elapsedS: 60,
        postcards: 0,
      }),
    );
    // Same trail id as the classic fallback biome; the null -> grade mode change
    // alone must still repaint the HUD and restore the Cade card.
    bridge.emitIncline(1.4, "city-trail");
    flushAnimationFrames();
    expectCadeVisible(hud);
    expect(lastHeight(bridge)).toBe(200);

    // Returning to a classic workout hides it again.
    store.update({ workoutState: workoutState(WORKOUT_STATUS_RUNNING) });
    bridge.emitIncline(null, "city-trail");
    flushAnimationFrames();
    expectCadeHidden(hud);
  });

  it("keeps Cade visible for game-mode workouts and hides it whenever the preference is off", () => {
    const { hud, store, bridge } = mount();
    flushAnimationFrames();
    expectCadeVisible(hud);

    store.update({ workoutState: workoutState(WORKOUT_STATUS_RUNNING) });
    // Game mode pushes a real map grade — 0.0% on a flat route still counts.
    bridge.emitIncline(0, "flatlands-of-bore");
    flushAnimationFrames();
    expectCadeVisible(hud);

    bridge.emitPreferences({ hudCadeCam: false });
    flushAnimationFrames();
    expectCadeHidden(hud);
    expect(lastHeight(bridge)).toBe(150);

    // Preference off remains hidden in Free Ride too.
    store.update({ workoutState: null });
    bridge.emitRideState(
      JSON.stringify({
        status: "riding",
        trailName: "Brew Bay",
        distanceM: 100,
        totalDistanceM: 6000,
        climbM: 2,
        elapsedS: 10,
        postcards: 0,
      }),
    );
    bridge.emitIncline(2.2, "brew-bay");
    flushAnimationFrames();
    expectCadeHidden(hud);

    // Turning the preference back on restores it in Free Ride.
    bridge.emitPreferences({ hudCadeCam: true });
    flushAnimationFrames();
    expectCadeVisible(hud);
    expect(lastHeight(bridge)).toBe(200);

    // A classic workout still hides it with the preference on.
    store.update({ workoutState: workoutState(WORKOUT_STATUS_RUNNING) });
    bridge.emitIncline(null, "brew-bay");
    flushAnimationFrames();
    expectCadeHidden(hud);
  });

  it("handles startup snapshot replay (preferences + classic incline) cleanly", () => {
    const { hud, store, bridge } = mount();
    store.update({ workoutState: workoutState(WORKOUT_STATUS_RUNNING) });
    flushAnimationFrames();
    // Before the shell snapshot replay arrives the HUD has no route context.
    expectCadeVisible(hud);

    // HudSession.replaySnapshot sends preferences then the cached incline.
    bridge.emitPreferences({ hudCadeCam: true });
    bridge.emitIncline(null, "pinewood-pump");
    flushAnimationFrames();
    expectCadeHidden(hud);
    expect(lastHeight(bridge)).toBe(150);
  });

  it("skips Cade cam drawing while the card is hidden and resumes when shown", () => {
    const { hud, store, bridge, counters } = mount();
    flushAnimationFrames();
    expect(counters.cadeClearRect).toBeGreaterThan(0);

    store.update({ workoutState: workoutState(WORKOUT_STATUS_RUNNING) });
    bridge.emitIncline(null, "city-trail");
    flushAnimationFrames();
    expectCadeHidden(hud);
    counters.cadeClearRect = 0;
    flushAnimationFrames();
    expect(counters.cadeClearRect).toBe(0);

    store.update({ workoutState: null });
    bridge.emitRideState(
      JSON.stringify({
        status: "riding",
        trailName: "London Trail",
        distanceM: 20,
        totalDistanceM: 8000,
        climbM: 0,
        elapsedS: 2,
        postcards: 0,
      }),
    );
    bridge.emitIncline(0.8, "city-trail");
    flushAnimationFrames();
    expectCadeVisible(hud);
    expect(counters.cadeClearRect).toBeGreaterThan(0);
  });

  it("leaves idle/closed route clearing visible and preserves classic snapshot replay wiring", () => {
    const { hud, store, bridge } = mount();
    store.update({ workoutState: workoutState(WORKOUT_STATUS_RUNNING) });
    bridge.emitIncline(null, "city-trail");
    flushAnimationFrames();
    expectCadeHidden(hud);

    store.update({ workoutState: workoutState(WORKOUT_STATUS_IDLE) });
    bridge.emitIncline(null, null);
    flushAnimationFrames();
    expectCadeVisible(hud);

    // The desktop shell caches and replays the exact incline payload, so the
    // null-grade classic snapshot survives HUD hide/show/reopen.
    const session = repoFile("clients/desktop/electron/hud-session.ts");
    expect(session).toMatch(
      /if \(snapshot\.incline !== null\) \{\s*hud\.sendIncline\(snapshot\.incline\);/,
    );
    expect(session).toContain("this.cache.setIncline(incline)");
    const contract = repoFile("clients/desktop/electron/hud-contract.ts");
    expect(contract).toContain("normalizeIncline");
  });
});

describe("HUD card order — Next set before Gradient map", () => {
  it("places Next set before Gradient map with class-driven layout and toggles", () => {
    const { hud, bridge } = mount();
    const columns = hud.el.querySelector(".hud-columns") as HTMLElement;
    const children = [...columns.children];
    const indexOfId = (id: string): number =>
      children.findIndex((child) => child.id === id);
    const cadeIndex = children.findIndex((child) => child.classList.contains("hud-cade"));

    const workoutIndex = indexOfId("hud-workout");
    const nextIndex = indexOfId("hud-next");
    const gradientIndex = indexOfId("hud-gradient");
    expect(workoutIndex).toBeGreaterThanOrEqual(0);
    expect(nextIndex).toBeGreaterThan(workoutIndex);
    expect(gradientIndex).toBeGreaterThan(nextIndex);
    expect(cadeIndex).toBeGreaterThan(gradientIndex);

    // Width/flex rules stay on classes/tokens (no positional selectors that
    // would silently follow the DOM swap onto the wrong card).
    const css = repoFile("clients/renderer/src/styles/hud.css");
    expect(css).toContain(".hud-next {");
    expect(css).toContain(".hud-gradient {");
    expect(css).toContain(".hud.hide-next .hud-next { display: none !important; }");
    expect(css).toContain(
      ".hud.hide-gradient-map .hud-gradient { display: none !important; }",
    );
    expect(css).not.toMatch(/nth-child\([^)]*\)[^{]*\.hud-(next|gradient)/);

    // Visibility toggles remain independent after the swap.
    bridge.emitPreferences({ hudNextSet: false });
    expect(hud.el.classList.contains("hide-next")).toBe(true);
    expect(hud.el.classList.contains("hide-gradient-map")).toBe(false);
    bridge.emitPreferences({ hudNextSet: true, hudGradientMap: false });
    expect(hud.el.classList.contains("hide-next")).toBe(false);
    expect(hud.el.classList.contains("hide-gradient-map")).toBe(true);
    const afterOrder = [...columns.children].map((child) => child.id);
    expect(afterOrder.indexOf("hud-next")).toBeLessThan(afterOrder.indexOf("hud-gradient"));
  });
});
