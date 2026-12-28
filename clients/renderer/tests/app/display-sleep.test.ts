// @vitest-environment jsdom
// Display-sleep prevention rules + RideScreen active-state reporting to the
// Electron main process over the narrow `setRideActive` bridge.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  WORKOUT_STEP_MODE_ERG,
  type TelemetryClient,
  type WorkoutState,
} from "@caferide/core";
import { isRideActiveForDisplaySleep } from "../../src/app/display-sleep";
import { AppStore } from "../../src/app/store";
import { RideScreen } from "../../src/screens/ride";

function workout(status: number): WorkoutState {
  return {
    status,
    pauseReason: 0,
    workoutId: "w1",
    workoutName: "Tempo",
    stepIndex: 0,
    stepCount: 2,
    stepLabel: "Steady",
    stepDurationS: 120,
    stepRemainingS: 60,
    targetPowerW: 150,
    targetMode: WORKOUT_STEP_MODE_ERG,
    targetGradeCentiPct: 0,
    targetCadenceRpm: 85,
    totalElapsedS: 60,
    workoutRemainingS: 180,
  };
}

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

interface Harness {
  store: AppStore;
  ride: RideScreen;
  setRideActive: ReturnType<typeof vi.fn>;
}

let harness: Harness | null = null;

beforeEach(() => {
  window.localStorage.clear();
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
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return fakeContext(this);
  } as unknown as HTMLCanvasElement["getContext"]);
});

afterEach(() => {
  harness?.ride.dispose();
  harness?.store.dispose();
  harness = null;
  document.body.innerHTML = "";
  window.localStorage.clear();
  delete (window as unknown as { caferide?: unknown }).caferide;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function makeHarness(startTrail = false): Harness {
  const store = new AppStore();
  const setRideActive = vi.fn();
  const syncHudPreferences = vi.fn();
  (window as unknown as { caferide: unknown }).caferide = {
    setRideActive,
    syncHudPreferences,
    showHud: vi.fn(),
    hideHud: vi.fn(),
    setHudRideState: vi.fn(),
    setHudIncline: vi.fn(),
  };
  const client = {
    sendSetTargetPower: vi.fn(),
    sendSetTrainerSimGrade: vi.fn(),
    stopWorkout: vi.fn(),
    setWorkoutPaused: vi.fn(),
    startWorkout: vi.fn(),
  } as unknown as TelemetryClient;
  let ride!: RideScreen;
  ride = new RideScreen(store, client, {
    onHome: vi.fn(),
    onRequestTrailPicker: () => ride.openTrailPicker(),
  });
  document.body.append(ride.el);
  ride.onShow();
  if (startTrail) {
    const card = ride.el.querySelector<HTMLButtonElement>(".trail-choice");
    if (!card) throw new Error("missing trail card");
    card.click();
  }
  harness = { store, ride, setRideActive };
  return harness;
}

describe("isRideActiveForDisplaySleep", () => {
  it("is active while a Free Ride is riding or a workout is running/paused", () => {
    expect(isRideActiveForDisplaySleep({ workoutState: null, freeRideRiding: true })).toBe(
      true,
    );
    expect(
      isRideActiveForDisplaySleep({
        workoutState: workout(WORKOUT_STATUS_RUNNING),
        freeRideRiding: false,
      }),
    ).toBe(true);
    expect(
      isRideActiveForDisplaySleep({
        workoutState: workout(WORKOUT_STATUS_PAUSED),
        freeRideRiding: false,
      }),
    ).toBe(true);
  });

  it("is inactive for idle/finished Free Ride and finished/idle workouts", () => {
    expect(isRideActiveForDisplaySleep({ workoutState: null, freeRideRiding: false })).toBe(
      false,
    );
    for (const status of [WORKOUT_STATUS_FINISHED, WORKOUT_STATUS_IDLE]) {
      expect(
        isRideActiveForDisplaySleep({
          workoutState: workout(status),
          freeRideRiding: false,
        }),
      ).toBe(false);
      // An idle workout falls back to Free Ride; a finished one never counts.
      expect(
        isRideActiveForDisplaySleep({
          workoutState: workout(status),
          freeRideRiding: status === WORKOUT_STATUS_IDLE,
        }),
      ).toBe(status === WORKOUT_STATUS_IDLE);
    }
  });
});

describe("RideScreen display-sleep activity reporting", () => {
  it("reports false on startup, true while Free Ride rides and false on hide/finish", () => {
    const h = makeHarness();
    expect(h.setRideActive.mock.calls).toEqual([[false]]);

    // Start a trail → riding.
    (h.ride.el.querySelector(".trail-choice") as HTMLButtonElement).click();
    expect(h.setRideActive.mock.calls).toEqual([[false], [true]]);

    // Duplicate riding updates are deduplicated.
    const internals = h.ride as unknown as {
      handleRideState(state: {
        riding: boolean;
        finished: boolean;
        gradePct: number;
        trailId: string;
        trailName: string;
        distanceM: number;
        elapsedS: number;
        elevationGainM: number;
      }): void;
    };
    internals.handleRideState({
      riding: true,
      finished: false,
      gradePct: 1,
      trailId: "brew-bay",
      trailName: "Brew Bay",
      distanceM: 10,
      elapsedS: 1,
      elevationGainM: 0,
    });
    expect(h.setRideActive.mock.calls).toEqual([[false], [true]]);

    // Leaving the Ride screen stops Free Ride and releases the blocker.
    h.ride.onHide();
    expect(h.setRideActive.mock.calls).toEqual([[false], [true], [false]]);

    // Finish emits a finished state (no longer riding) → release.
    h.ride.onShow();
    (h.ride.el.querySelector(".trail-choice") as HTMLButtonElement).click();
    expect(h.setRideActive.mock.calls.at(-1)).toEqual([true]);
    internals.handleRideState({
      riding: false,
      finished: true,
      gradePct: 1,
      trailId: "brew-bay",
      trailName: "Brew Bay",
      distanceM: 6000,
      elapsedS: 600,
      elevationGainM: 50,
    });
    expect(h.setRideActive.mock.calls.at(-1)).toEqual([false]);
  }, 20_000);

  it("tracks running/paused/finished/idle workout transitions and dispose", () => {
    const h = makeHarness();
    expect(h.setRideActive.mock.calls).toEqual([[false]]);

    h.store.update({ workoutState: workout(WORKOUT_STATUS_RUNNING) });
    expect(h.setRideActive.mock.calls.at(-1)).toEqual([true]);
    const afterStart = h.setRideActive.mock.calls.length;

    // Pausing a live workout keeps the display awake without extra IPC.
    h.store.update({ workoutState: workout(WORKOUT_STATUS_PAUSED) });
    expect(h.setRideActive).toHaveBeenCalledTimes(afterStart);
    expect(h.setRideActive.mock.calls.at(-1)).toEqual([true]);

    // Resuming keeps active (deduped).
    h.store.update({ workoutState: workout(WORKOUT_STATUS_RUNNING) });
    expect(h.setRideActive).toHaveBeenCalledTimes(afterStart);

    // Finished releases immediately; idle stays released.
    h.store.update({ workoutState: workout(WORKOUT_STATUS_FINISHED) });
    expect(h.setRideActive.mock.calls.at(-1)).toEqual([false]);
    const afterFinish = h.setRideActive.mock.calls.length;
    h.store.update({ workoutState: workout(WORKOUT_STATUS_IDLE) });
    expect(h.setRideActive).toHaveBeenCalledTimes(afterFinish);

    // Disposing during an active ride always reports false, even if deduped.
    h.store.update({ workoutState: workout(WORKOUT_STATUS_RUNNING) });
    expect(h.setRideActive.mock.calls.at(-1)).toEqual([true]);
    h.ride.dispose();
    expect(h.setRideActive.mock.calls.at(-1)).toEqual([false]);
    // Clean up harness (already disposed; afterEach dispose is idempotent).
  }, 20_000);
});
