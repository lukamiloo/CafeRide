// @vitest-environment jsdom
// RideScreen -> TrainerClient trainer difficulty wiring: only the FTMS SIM
// grade is scaled, live Settings changes update the sent grade and ERG pod
// suffix, clamping happens after scaling, and ERG/workout priority stays intact.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_MODE_ERG,
  TRAINER_MODE_OFF,
  TRAINER_MODE_SIM,
  WORKOUT_STATUS_RUNNING,
  WORKOUT_STEP_MODE_ERG,
  type TelemetryClient,
  type TrainerState,
  type WorkoutState,
} from "@caferide/core";
import { updatePreferences } from "../../src/app/preferences";
import { AppStore } from "../../src/app/store";
import {
  quantizeSimGradeCentiPct,
  scaleSimGradePct,
} from "../../src/app/trainer-client";
import { RideScreen } from "../../src/screens/ride";
import { formatSimStatus } from "../../src/screens/ride/erg-pod-view";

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
      if (prop === "setTransform") {
        const fn = () => {};
        t[prop] = fn;
        return fn;
      }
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

function trainerState(overrides: Partial<TrainerState> = {}): TrainerState {
  return {
    mode: TRAINER_MODE_OFF,
    targetW: 0,
    controlState: TRAINER_CONTROL_ACQUIRED,
    simGradeCentiPct: 0,
    ...overrides,
  };
}

function simState(centiPct: number): TrainerState {
  return trainerState({ mode: TRAINER_MODE_SIM, simGradeCentiPct: centiPct });
}

function workoutState(): WorkoutState {
  return {
    status: WORKOUT_STATUS_RUNNING,
    pauseReason: 0,
    workoutId: "w1",
    workoutName: "Test",
    stepIndex: 0,
    stepCount: 1,
    stepLabel: "Go",
    stepDurationS: 60,
    stepRemainingS: 60,
    targetPowerW: 150,
    targetMode: WORKOUT_STEP_MODE_ERG,
    targetGradeCentiPct: 0,
    targetCadenceRpm: 0,
    totalElapsedS: 0,
    workoutRemainingS: 60,
  };
}

interface Harness {
  store: AppStore;
  ride: RideScreen;
  setRouteGrade(gradePct: number): void;
  routeGrade(): number;
  releaseTracking(): void;
  sendSetTargetPower: ReturnType<typeof vi.fn>;
  sendSetTrainerSimGrade: ReturnType<typeof vi.fn>;
}

function makeHarness(): Harness {
  const store = new AppStore();
  const sendSetTargetPower = vi.fn();
  const sendSetTrainerSimGrade = vi.fn();
  const client = {
    sendSetTargetPower,
    sendSetTrainerSimGrade,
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
  const card = ride.el.querySelector<HTMLButtonElement>(".trail-choice");
  if (!card) throw new Error("missing trail card");
  card.click();

  const internals = ride as unknown as {
    freeRide: { gradePct: number };
    trainerClient: { release(active?: boolean, sendOff?: boolean): void };
  };
  return {
    store,
    ride,
    setRouteGrade: (gradePct) => {
      internals.freeRide.gradePct = gradePct;
    },
    routeGrade: () => internals.freeRide.gradePct,
    releaseTracking: () => internals.trainerClient.release(false, false),
    sendSetTargetPower,
    sendSetTrainerSimGrade,
  };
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
  Object.defineProperty(window, "caferide", {
    configurable: true,
    writable: true,
    value: undefined,
  });
});

afterEach(() => {
  harness?.ride.dispose();
  harness?.store.dispose();
  harness = null;
  document.body.innerHTML = "";
  window.localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function simCalls(h: Harness): number[] {
  return h.sendSetTrainerSimGrade.mock.calls.map((call) => call[0] as number);
}

function ergStatus(h: Harness): string {
  return h.ride.el.querySelector("#erg-status")?.textContent ?? "";
}

describe("RideScreen trainer difficulty wiring", () => {
  it("scales only the SIM grade live, clamps after scaling and updates the ERG pod", () => {
    harness = makeHarness();
    const h = harness;

    // Route grade stays the raw trail value; the trainer receives the scaled grade.
    h.setRouteGrade(10);
    h.store.update({
      connected: true,
      sourceConnected: true,
      trainerState: trainerState(),
    });
    expect(simCalls(h)).toEqual([1000]);

    // Live Settings change while riding re-syncs using the new percentage.
    h.releaseTracking();
    updatePreferences({ trainerDifficultyPct: 50 });
    expect(simCalls(h)).toEqual([1000, 500]);

    h.store.update({ trainerState: simState(500) });
    expect(simCalls(h)).toEqual([1000, 500]);
    expect(ergStatus(h)).toBe("SIM · +5.0% (50% difficulty)");

    // 20 % route grade * 150 % = 30 %, clamped after scaling to +20 %.
    h.releaseTracking();
    h.setRouteGrade(20);
    updatePreferences({ trainerDifficultyPct: 150 });
    expect(simCalls(h)).toEqual([1000, 500, 2000]);

    h.store.update({ trainerState: simState(2000) });
    expect(ergStatus(h)).toBe("SIM · +20.0% (150% difficulty)");

    // Default 100 % keeps the plain SIM label and the route's grade.
    h.releaseTracking();
    h.setRouteGrade(3.9);
    updatePreferences({ trainerDifficultyPct: 100 });
    expect(simCalls(h)).toEqual([1000, 500, 2000, 390]);
    h.store.update({ trainerState: simState(390) });
    expect(ergStatus(h)).toBe("SIM · +3.9%");
  }, 20_000);

  it("never sends a scaled SIM grade while ERG or a workout owns the trainer", () => {
    harness = makeHarness();
    const h = harness;
    const routeGrade = h.routeGrade();
    const expected = (pct: number): number =>
      quantizeSimGradeCentiPct(scaleSimGradePct(routeGrade, pct));

    h.store.update({
      connected: true,
      sourceConnected: true,
      trainerState: trainerState(),
    });
    expect(simCalls(h)).toEqual([expected(100)]);

    // Active workout takes over: difficulty changes stay silent.
    h.store.update({ workoutState: workoutState() });
    const before = simCalls(h).length;
    const targetPowerBefore = h.sendSetTargetPower.mock.calls.length;
    updatePreferences({ trainerDifficultyPct: 150 });
    expect(simCalls(h)).toHaveLength(before);
    expect(h.sendSetTargetPower).toHaveBeenCalledTimes(targetPowerBefore);

    // Leaving the workout returns to SIM with the current scaled grade.
    h.store.update({ workoutState: null, trainerState: trainerState() });
    expect(simCalls(h)).toEqual([expected(100), expected(150)]);
    h.store.update({ trainerState: simState(expected(150)) });
    expect(ergStatus(h)).toBe(formatSimStatus(expected(150), 150));
    expect(ergStatus(h)).toContain("(150% difficulty)");

    // Manual ERG takes over and blocks SIM; stopping ERG resumes scaled SIM.
    h.releaseTracking();
    h.store.update({
      trainerState: trainerState({ mode: TRAINER_MODE_ERG, targetW: 180 }),
    });
    const callsBeforeErg = simCalls(h).length;
    updatePreferences({ trainerDifficultyPct: 50 });
    expect(simCalls(h)).toHaveLength(callsBeforeErg);
    expect(h.sendSetTargetPower).not.toHaveBeenCalled();

    h.store.update({ trainerState: trainerState() });
    expect(simCalls(h)).toEqual([expected(100), expected(150), expected(50)]);
  }, 20_000);
});
