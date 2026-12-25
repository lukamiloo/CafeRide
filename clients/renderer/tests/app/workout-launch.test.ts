import { describe, expect, it } from "vitest";
import {
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
  type WorkoutStep,
} from "@caferide/core";
import {
  DEFAULT_WORKOUT_RIDE_MODE,
  LAST_WORKOUT_MODE_KEY,
  LAST_WORKOUT_TRAIL_KEY,
  WORKOUT_RIDE_MODE_LABELS,
  WORKOUT_RIDE_MODES,
  advanceWorkoutWorldDistance,
  createWorkoutLaunchChoice,
  describeWorkoutStepTarget,
  describeWorkoutTarget,
  ergTarget,
  formatWorkoutTargetRange,
  formatWorkoutTargetValue,
  interpolateWorkoutTarget,
  isGameWorkoutLaunch,
  isKnownTrailId,
  resolveGameWorkoutTrailId,
  isWorkoutRideMode,
  lapPosition,
  loadLastWorkoutMode,
  loadLastWorkoutTrailId,
  loadWorkoutLaunchPrefs,
  rememberWorkoutLaunchChoice,
  resolveWorkoutTrailId,
  saveLastWorkoutMode,
  saveLastWorkoutTrailId,
  simTarget,
  summarizeWorkoutForLaunch,
  totalWorkoutDurationS,
  workoutProgress,
  workoutStepTarget,
  type StorageLike,
  type TrailRef,
  type WorkoutRideMode,
} from "../../src/app/workout-launch";

const TRAILS: readonly TrailRef[] = [
  { id: "brew-bay" },
  { id: "city-trail" },
  { id: "flatlands-of-bore" },
];

class FakeStorage implements StorageLike {
  readonly data = new Map<string, string>();
  failGet = false;
  failSet = false;

  getItem(key: string): string | null {
    if (this.failGet) throw new Error("storage unavailable");
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failSet) throw new Error("quota exceeded");
    this.data.set(key, String(value));
  }
}

// Protocol WorkoutStep: `mode` and the grade fields are optional so pure-ERG
// steps (older saved workouts) stay valid.
function ergStep(overrides: Partial<WorkoutStep> = {}): WorkoutStep {
  return {
    label: "Spin",
    durationS: 300,
    startPowerW: 100,
    endPowerW: 100,
    targetCadenceRpm: 0,
    ...overrides,
  };
}

function simStep(
  startGradeCentiPct: number,
  endGradeCentiPct: number,
  overrides: Partial<WorkoutStep> = {},
): WorkoutStep {
  return {
    label: "Climb",
    durationS: 180,
    mode: WORKOUT_STEP_MODE_SIM,
    startPowerW: 0,
    endPowerW: 0,
    startGradeCentiPct,
    endGradeCentiPct,
    targetCadenceRpm: 0,
    ...overrides,
  };
}

describe("workout launch mode + trail validation", () => {
  it("exposes the two launch modes and their labels", () => {
    expect(WORKOUT_RIDE_MODES).toEqual(["standard", "game"]);
    expect(isWorkoutRideMode("standard")).toBe(true);
    expect(isWorkoutRideMode("game")).toBe(true);
    expect(isWorkoutRideMode("erg")).toBe(false);
    expect(isWorkoutRideMode(null)).toBe(false);
    expect(isWorkoutRideMode(undefined)).toBe(false);
    expect(WORKOUT_RIDE_MODE_LABELS.standard).toBe("No-nonsense mode");
    expect(WORKOUT_RIDE_MODE_LABELS.game).toBe("Game mode");
    expect(DEFAULT_WORKOUT_RIDE_MODE).toBe("game");
  });

  it("validates known trails and falls back requested → fallback → first", () => {
    expect(isKnownTrailId("city-trail", TRAILS)).toBe(true);
    expect(isKnownTrailId("nope", TRAILS)).toBe(false);
    expect(isKnownTrailId("", TRAILS)).toBe(false);
    expect(isKnownTrailId(42, TRAILS)).toBe(false);

    expect(resolveWorkoutTrailId("flatlands-of-bore", TRAILS)).toBe("flatlands-of-bore");
    expect(resolveWorkoutTrailId("nope", TRAILS, "city-trail")).toBe("city-trail");
    expect(resolveWorkoutTrailId(null, TRAILS, "nope")).toBe("brew-bay");
    expect(resolveWorkoutTrailId(undefined, [])).toBeUndefined();
  });

  it("builds standard choices without a map and game choices with a valid map", () => {
    expect(createWorkoutLaunchChoice("standard", "city-trail", TRAILS)).toEqual({
      mode: "standard",
    });
    const standard = createWorkoutLaunchChoice("standard", "not-a-map", TRAILS);
    expect(standard).toEqual({ mode: "standard" });
    expect(standard && "trailId" in standard).toBe(false);

    expect(createWorkoutLaunchChoice("game", "city-trail", TRAILS)).toEqual({
      mode: "game",
      trailId: "city-trail",
    });
    // Unknown / missing maps resolve to the caller fallback, then the first map.
    expect(createWorkoutLaunchChoice("game", "gone", TRAILS, "flatlands-of-bore")).toEqual({
      mode: "game",
      trailId: "flatlands-of-bore",
    });
    expect(createWorkoutLaunchChoice("game", "gone", TRAILS)).toEqual({
      mode: "game",
      trailId: "brew-bay",
    });
    expect(createWorkoutLaunchChoice("game", undefined, [])).toBeNull();
    expect(createWorkoutLaunchChoice("bogus" as WorkoutRideMode, "city-trail", TRAILS)).toBeNull();
  });

  it("matches an active game launch only to the workout it was chosen for", () => {
    const launch = { workoutId: "preset-1", mode: "game" as const, trailId: "city-trail" };
    expect(isGameWorkoutLaunch(launch, "preset-1")).toBe(true);
    expect(isGameWorkoutLaunch(launch, "preset-2")).toBe(false);
    expect(isGameWorkoutLaunch({ workoutId: "preset-1", mode: "standard" }, "preset-1")).toBe(
      false,
    );
    expect(isGameWorkoutLaunch({ workoutId: "preset-1", mode: "game", trailId: "" }, "preset-1")).toBe(
      false,
    );
    expect(isGameWorkoutLaunch(null, "preset-1")).toBe(false);
    expect(isGameWorkoutLaunch(launch, undefined)).toBe(false);
  });
});

describe("game-mode stage routing for RideScreen", () => {
  const known = (trailId: string): boolean => TRAILS.some((t) => t.id === trailId);

  it("routes a game launch to its map only for the matching active workout", () => {
    const launch = { workoutId: "preset-1", mode: "game" as const, trailId: "city-trail" };
    expect(resolveGameWorkoutTrailId(launch, "preset-1", known)).toBe("city-trail");
    expect(resolveGameWorkoutTrailId(launch, "flatlands-of-bore", known)).toBeNull();
  });

  it("keeps the classic panel for standard launches and idle/no-workout states", () => {
    expect(
      resolveGameWorkoutTrailId({ workoutId: "preset-1", mode: "standard" }, "preset-1", known),
    ).toBeNull();
    // A pending choice made before start must not open the game stage early.
    const launch = { workoutId: "preset-1", mode: "game" as const, trailId: "city-trail" };
    expect(resolveGameWorkoutTrailId(launch, undefined, known)).toBeNull();
    expect(resolveGameWorkoutTrailId(null, "preset-1", known)).toBeNull();
  });

  it("falls back to the classic panel when the chosen map is missing", () => {
    const launch = {
      workoutId: "preset-1",
      mode: "game" as const,
      trailId: "retired-map",
    };
    expect(resolveGameWorkoutTrailId(launch, "preset-1", known)).toBeNull();
    // The trail lookup is only consulted for a matching game launch.
    let lookups = 0;
    resolveGameWorkoutTrailId(launch, "preset-2", (id) => {
      lookups += 1;
      return known(id);
    });
    resolveGameWorkoutTrailId({ workoutId: "preset-1", mode: "standard" }, "preset-1", () => {
      lookups += 1;
      return true;
    });
    expect(lookups).toBe(0);
  });
});

describe("launch summary for the start dialog", () => {
  it("summarizes name, step count and total duration", () => {
    const summary = summarizeWorkoutForLaunch({
      id: "preset-1",
      name: "Sweet Spot 3x",
      steps: [ergStep({ durationS: 300 }), ergStep({ durationS: 600 }), ergStep({ durationS: 260 })],
    });
    expect(summary).toEqual({
      id: "preset-1",
      name: "Sweet Spot 3x",
      stepCount: 3,
      durationS: 1160,
    });
  });

  it("handles an empty workout without NaN durations", () => {
    expect(summarizeWorkoutForLaunch({ id: "x", name: "Empty", steps: [] })).toEqual({
      id: "x",
      name: "Empty",
      stepCount: 0,
      durationS: 0,
    });
  });
});

describe("last-used map / mode persistence", () => {
  it("is safe without localStorage (node) and returns empty defaults", () => {
    expect(loadLastWorkoutTrailId()).toBeUndefined();
    expect(loadLastWorkoutTrailId(null)).toBeUndefined();
    expect(loadLastWorkoutMode()).toBe(DEFAULT_WORKOUT_RIDE_MODE);
    expect(saveLastWorkoutTrailId("city-trail")).toBe(false);
    expect(saveLastWorkoutMode("standard", null)).toBe(false);
    expect(loadWorkoutLaunchPrefs(TRAILS)).toEqual({
      mode: "game",
      trailId: "brew-bay",
    });
    expect(loadWorkoutLaunchPrefs([])).toEqual({ mode: "standard", trailId: undefined });
  });

  it("round-trips the last chosen map and trims blank values", () => {
    const storage = new FakeStorage();
    expect(loadLastWorkoutTrailId(storage)).toBeUndefined();
    expect(saveLastWorkoutTrailId("  city-trail  ", storage)).toBe(true);
    expect(storage.data.get(LAST_WORKOUT_TRAIL_KEY)).toBe("city-trail");
    expect(loadLastWorkoutTrailId(storage)).toBe("city-trail");

    expect(saveLastWorkoutTrailId("   ", storage)).toBe(false);
    expect(loadLastWorkoutTrailId(storage)).toBe("city-trail");

    storage.data.set(LAST_WORKOUT_TRAIL_KEY, "   ");
    expect(loadLastWorkoutTrailId(storage)).toBeUndefined();
  });

  it("round-trips the remembered mode with a safe fallback", () => {
    const storage = new FakeStorage();
    expect(loadLastWorkoutMode(storage)).toBe("game");
    expect(loadLastWorkoutMode(storage, "standard")).toBe("standard");
    expect(saveLastWorkoutMode("standard", storage)).toBe(true);
    expect(loadLastWorkoutMode(storage, "game")).toBe("standard");
    storage.data.set(LAST_WORKOUT_MODE_KEY, "turbo");
    expect(loadLastWorkoutMode(storage)).toBe(DEFAULT_WORKOUT_RIDE_MODE);
    expect(saveLastWorkoutMode("turbo" as WorkoutRideMode, storage)).toBe(false);
  });

  it("survives localStorage exceptions on read and write", () => {
    const storage = new FakeStorage();
    storage.failGet = true;
    storage.failSet = true;
    expect(loadLastWorkoutTrailId(storage)).toBeUndefined();
    expect(saveLastWorkoutTrailId("city-trail", storage)).toBe(false);
    expect(loadLastWorkoutMode(storage, "standard")).toBe("standard");
    expect(saveLastWorkoutMode("game", storage)).toBe(false);
  });

  it("resolves dialog prefs: remembered map when it still exists, else first map", () => {
    const storage = new FakeStorage();
    saveLastWorkoutTrailId("flatlands-of-bore", storage);
    saveLastWorkoutMode("game", storage);
    expect(loadWorkoutLaunchPrefs(TRAILS, storage)).toEqual({
      mode: "game",
      trailId: "flatlands-of-bore",
    });

    // A map removed from the catalog falls back to the first available map.
    saveLastWorkoutTrailId("retired-map", storage);
    expect(loadWorkoutLaunchPrefs(TRAILS, storage).trailId).toBe("brew-bay");

    // Remembered standard mode stays standard.
    saveLastWorkoutMode("standard", storage);
    expect(loadWorkoutLaunchPrefs(TRAILS, storage).mode).toBe("standard");
    // Explicit fallback mode applies only when nothing valid is remembered.
    const fresh = new FakeStorage();
    expect(loadWorkoutLaunchPrefs(TRAILS, fresh, "standard").mode).toBe("standard");
  });

  it("remembers mode always and the map only for game launches", () => {
    const storage = new FakeStorage();
    rememberWorkoutLaunchChoice({ mode: "game", trailId: "city-trail" }, storage);
    expect(loadLastWorkoutMode(storage)).toBe("game");
    expect(loadLastWorkoutTrailId(storage)).toBe("city-trail");

    rememberWorkoutLaunchChoice({ mode: "standard" }, storage);
    expect(loadLastWorkoutMode(storage)).toBe("standard");
    // Choosing the classic panel doesn't forget the rider's favourite map.
    expect(loadLastWorkoutTrailId(storage)).toBe("city-trail");

    rememberWorkoutLaunchChoice({ mode: "game", trailId: "flatlands-of-bore" }, storage);
    expect(loadLastWorkoutMode(storage)).toBe("game");
    expect(loadLastWorkoutTrailId(storage)).toBe("flatlands-of-bore");
  });
});

describe("workout-game world scroll / lap math", () => {
  it("reports the first lap at the start", () => {
    expect(lapPosition(0, 8000)).toEqual({
      lap: 1,
      lapsCompleted: 0,
      lapLengthM: 8000,
      lapDistanceM: 0,
      lapProgress: 0,
    });
  });

  it("tracks lap-local distance and progress within a lap", () => {
    const pos = lapPosition(2500, 10000);
    expect(pos.lap).toBe(1);
    expect(pos.lapsCompleted).toBe(0);
    expect(pos.lapDistanceM).toBe(2500);
    expect(pos.lapProgress).toBeCloseTo(0.25, 10);
  });

  it("wraps exactly at the map boundary and carries leftover distance", () => {
    const atFinish = lapPosition(8000, 8000);
    expect(atFinish.lap).toBe(2);
    expect(atFinish.lapsCompleted).toBe(1);
    expect(atFinish.lapDistanceM).toBe(0);
    expect(atFinish.lapProgress).toBe(0);

    const carried = lapPosition(8250, 8000);
    expect(carried.lap).toBe(2);
    expect(carried.lapsCompleted).toBe(1);
    expect(carried.lapDistanceM).toBe(250);
    expect(carried.lapProgress).toBeCloseTo(250 / 8000, 10);
  });

  it("handles long workouts spanning several map loops", () => {
    const pos = lapPosition(8 * 8000 + 4000, 8000);
    expect(pos.lap).toBe(9);
    expect(pos.lapsCompleted).toBe(8);
    expect(pos.lapDistanceM).toBe(4000);
    expect(pos.lapProgress).toBe(0.5);

    // Tiny floating-point undershoot of the boundary stays on the current lap.
    const justBefore = lapPosition(8000 - 1e-7, 8000);
    expect(justBefore.lap).toBe(1);
    expect(justBefore.lapDistanceM).toBeLessThan(8000);
    expect(justBefore.lapProgress).toBeGreaterThan(0.9999);
  });

  it("is NaN/negative safe and tolerates a zero-length map", () => {
    expect(lapPosition(-500, 8000).lapDistanceM).toBe(0);
    expect(lapPosition(Number.NaN, 8000).lapDistanceM).toBe(0);
    expect(lapPosition(1000, 0)).toEqual({
      lap: 1,
      lapsCompleted: 0,
      lapLengthM: 0,
      lapDistanceM: 0,
      lapProgress: 0,
    });
    expect(lapPosition(1000, Number.NaN).lapLengthM).toBe(0);
  });

  it("advances world distance only from finite positive speed and time", () => {
    expect(advanceWorkoutWorldDistance(0, 8, 2)).toBe(16);
    expect(advanceWorkoutWorldDistance(100, 7.5, 0.5)).toBe(103.75);
    // Paused/offline frames (zero or negative speed/time) freeze the world.
    expect(advanceWorkoutWorldDistance(200, 0, 5)).toBe(200);
    expect(advanceWorkoutWorldDistance(200, 8, 0)).toBe(200);
    expect(advanceWorkoutWorldDistance(200, -8, 2)).toBe(200);
    expect(advanceWorkoutWorldDistance(200, Number.NaN, 2)).toBe(200);
    expect(advanceWorkoutWorldDistance(-50, 8, 1)).toBe(8);
  });

  it("loops a workout world seamlessly across the map boundary", () => {
    const lapLengthM = 6000;
    // 700 one-second frames at 9 m/s (6.3 km) cross a 6 km map once.
    let total = 0;
    // 9 m/s × 666 s = 5,994 m (still lap 1); the next second crosses the
    // 6,000 m boundary and carries the remaining 3 m into lap 2.
    let crossedAt: { lap: number; lapDistanceM: number } | null = null;
    for (let i = 0; i < 700; i++) {
      total = advanceWorkoutWorldDistance(total, 9, 1);
      const pos = lapPosition(total, lapLengthM);
      expect(pos.lapDistanceM).toBeGreaterThanOrEqual(0);
      expect(pos.lapDistanceM).toBeLessThan(lapLengthM);
      if (i === 665) expect(pos).toMatchObject({ lap: 1, lapDistanceM: 5994 });
      if (i === 666) crossedAt = { lap: pos.lap, lapDistanceM: pos.lapDistanceM };
    }
    expect(total).toBe(6300);
    expect(crossedAt).toEqual({ lap: 2, lapDistanceM: 3 });
    expect(lapPosition(total, lapLengthM)).toMatchObject({ lap: 2, lapDistanceM: 300 });
  });
});

describe("workout progress math", () => {
  it("derives step and whole-workout fractions", () => {
    const p = workoutProgress({
      stepDurationS: 300,
      stepRemainingS: 75,
      totalElapsedS: 525,
      workoutRemainingS: 975,
      totalDurationS: 1500,
    });
    expect(p.stepElapsedFrac).toBeCloseTo(0.75, 10);
    expect(p.workoutElapsedFrac).toBeCloseTo(0.35, 10);
    expect(p.stepRemainingS).toBe(75);
    expect(p.workoutRemainingS).toBe(975);
    expect(p.totalDurationS).toBe(1500);
  });

  it("falls back to elapsed + remaining when the library total is missing", () => {
    const p = workoutProgress({
      stepDurationS: 120,
      stepRemainingS: 0,
      totalElapsedS: 300,
      workoutRemainingS: 900,
    });
    expect(p.stepElapsedFrac).toBe(1);
    expect(p.totalDurationS).toBe(1200);
    expect(p.workoutElapsedFrac).toBeCloseTo(0.25, 10);
  });

  it("clamps stale or out-of-range server values", () => {
    const p = workoutProgress({
      stepDurationS: 60,
      stepRemainingS: 999,
      totalElapsedS: -5,
      workoutRemainingS: 5000,
      totalDurationS: 600,
    });
    expect(p.stepRemainingS).toBe(60);
    expect(p.stepElapsedFrac).toBe(0);
    expect(p.totalElapsedS).toBe(0);
    expect(p.workoutElapsedFrac).toBe(0);
  });

  it("is safe at zero durations and sums total durations", () => {
    const p = workoutProgress({
      stepDurationS: 0,
      stepRemainingS: 10,
      totalElapsedS: 0,
      workoutRemainingS: 0,
    });
    expect(p.stepElapsedFrac).toBe(0);
    expect(p.workoutElapsedFrac).toBe(0);
    expect(totalWorkoutDurationS([{ durationS: 300 }, { durationS: 45 }, { durationS: -2 }])).toBe(
      345,
    );
    expect(totalWorkoutDurationS([])).toBe(0);
    expect(totalWorkoutDurationS(null)).toBe(0);
  });
});

describe("ERG / SIM target display", () => {
  it("builds ERG targets, including ramps", () => {
    expect(ergTarget(150, 150)).toEqual({
      mode: "erg",
      startPowerW: 150,
      endPowerW: 150,
      isRamp: false,
    });
    expect(ergTarget(150, 180)).toEqual({
      mode: "erg",
      startPowerW: 150,
      endPowerW: 180,
      isRamp: true,
    });
    expect(ergTarget(149.6, 180.4)).toEqual({
      mode: "erg",
      startPowerW: 150,
      endPowerW: 180,
      isRamp: true,
    });
    // Missing end defaults to the start value.
    expect(ergTarget(120)).toEqual({
      mode: "erg",
      startPowerW: 120,
      endPowerW: 120,
      isRamp: false,
    });
  });

  it("builds SIM targets in centi-percent units and clamps the trainer range", () => {
    expect(simTarget(200, 500)).toEqual({
      mode: "sim",
      startGradeCentiPct: 200,
      endGradeCentiPct: 500,
      isRamp: true,
    });
    expect(simTarget(-250, -250)).toEqual({
      mode: "sim",
      startGradeCentiPct: -250,
      endGradeCentiPct: -250,
      isRamp: false,
    });
    expect(simTarget(-5000, 5000)).toEqual({
      mode: "sim",
      startGradeCentiPct: -2000,
      endGradeCentiPct: 2000,
      isRamp: true,
    });
  });

  it("interpolates targets and clamps progress", () => {
    const erg = ergTarget(150, 180);
    expect(interpolateWorkoutTarget(erg, 0)).toBe(150);
    expect(interpolateWorkoutTarget(erg, 0.5)).toBe(165);
    expect(interpolateWorkoutTarget(erg, 1)).toBe(180);
    expect(interpolateWorkoutTarget(erg, 1.7)).toBe(180);
    expect(interpolateWorkoutTarget(erg, -0.4)).toBe(150);

    const sim = simTarget(200, 500);
    expect(interpolateWorkoutTarget(sim, 0)).toBe(200);
    expect(interpolateWorkoutTarget(sim, 0.5)).toBe(350);
    expect(interpolateWorkoutTarget(sim, 1)).toBe(500);
    expect(interpolateWorkoutTarget(simTarget(-300, 100), 0.5)).toBe(-100);
  });

  it("formats ERG and SIM values and ranges", () => {
    expect(formatWorkoutTargetValue("erg", 165)).toBe("165 W");
    expect(formatWorkoutTargetValue("erg", 164.6)).toBe("165 W");
    expect(formatWorkoutTargetValue("erg", -20)).toBe("0 W");
    expect(formatWorkoutTargetValue("sim", 0)).toBe("0.0%");
    expect(formatWorkoutTargetValue("sim", 350)).toBe("+3.5%");
    expect(formatWorkoutTargetValue("sim", 425)).toBe("+4.25%");
    expect(formatWorkoutTargetValue("sim", -250)).toBe("-2.5%");

    expect(formatWorkoutTargetRange(ergTarget(150, 150))).toBe("150 W");
    expect(formatWorkoutTargetRange(ergTarget(150, 180))).toBe("150 → 180 W");
    expect(formatWorkoutTargetRange(simTarget(200, 200))).toBe("+2.0%");
    expect(formatWorkoutTargetRange(simTarget(200, 500))).toBe("+2.0% → +5.0%");
    expect(formatWorkoutTargetRange(simTarget(-250, 150))).toBe("-2.5% → +1.5%");
  });

  it("derives targets from pure-ERG and mixed ERG/SIM workout steps", () => {
    // Old pure-ERG steps omit `mode` and default to ERG.
    expect(workoutStepTarget(ergStep({ startPowerW: 150, endPowerW: 180 }))).toEqual({
      mode: "erg",
      startPowerW: 150,
      endPowerW: 180,
      isRamp: true,
    });
    const explicitErg = ergStep({ mode: WORKOUT_STEP_MODE_ERG, startPowerW: 150, endPowerW: 180, startGradeCentiPct: 900 });
    expect(workoutStepTarget(explicitErg).mode).toBe("erg");

    expect(workoutStepTarget(simStep(200, 500))).toEqual({
      mode: "sim",
      startGradeCentiPct: 200,
      endGradeCentiPct: 500,
      isRamp: true,
    });
    // A SIM step without a ramp end treats the start grade as flat.
    const flatSim = simStep(300, 300, { endGradeCentiPct: undefined });
    expect(workoutStepTarget(flatSim)).toEqual({
      mode: "sim",
      startGradeCentiPct: 300,
      endGradeCentiPct: 300,
      isRamp: false,
    });
  });

  it("describes the current ERG target with live or interpolated watts", () => {
    const flat = ergStep({ startPowerW: 150, endPowerW: 150 });
    const d0 = describeWorkoutStepTarget(flat, 0.4);
    expect(d0).toMatchObject({
      mode: "erg",
      modeLabel: "ERG",
      value: 150,
      currentText: "150 W",
      rangeText: "150 W",
      isRamp: false,
    });
    expect(d0.ariaLabel).toContain("ERG target 150 W");

    const ramp = ergStep({ startPowerW: 150, endPowerW: 180 });
    const d1 = describeWorkoutStepTarget(ramp, 0.5);
    expect(d1).toMatchObject({
      mode: "erg",
      modeLabel: "ERG",
      value: 165,
      currentText: "165 W",
      rangeText: "150 → 180 W",
      isRamp: true,
    });
    expect(d1.ariaLabel).toContain("ERG ramp 150 → 180 W");
    expect(d1.ariaLabel).toContain("now 165 W");

    // The runner's live interpolated ERG target wins over local interpolation.
    const live = describeWorkoutStepTarget(ramp, 0.5, {
      targetMode: WORKOUT_STEP_MODE_ERG,
      targetPowerW: 172,
    });
    expect(live.value).toBe(172);
    expect(live.currentText).toBe("172 W");
    expect(live.rangeText).toBe("150 → 180 W");

    // Older servers/states without targetMode still drive ERG guidance.
    const legacy = describeWorkoutStepTarget(ramp, 0.5, { targetPowerW: 168 });
    expect(legacy.mode).toBe("erg");
    expect(legacy.value).toBe(168);
  });

  it("describes SIM grade targets in centi-percent units", () => {
    const climb = simStep(200, 500);
    const d0 = describeWorkoutStepTarget(climb, 0);
    expect(d0).toMatchObject({
      mode: "sim",
      modeLabel: "SIM",
      value: 200,
      currentText: "+2.0%",
      rangeText: "+2.0% → +5.0%",
      isRamp: true,
    });
    const dHalf = describeWorkoutStepTarget(climb, 0.5);
    expect(dHalf.value).toBe(350);
    expect(dHalf.currentText).toBe("+3.5%");
    expect(dHalf.ariaLabel).toContain("SIM grade ramp +2.0% → +5.0%");
    expect(dHalf.ariaLabel).toContain("now +3.5%");

    const live = describeWorkoutStepTarget(climb, 0.5, {
      targetMode: WORKOUT_STEP_MODE_SIM,
      targetPowerW: 0,
      targetGradeCentiPct: 420,
    });
    expect(live.value).toBe(420);
    expect(live.currentText).toBe("+4.2%");

    const flatDownhill = describeWorkoutStepTarget(simStep(-250, -250), 0.9);
    expect(flatDownhill).toMatchObject({
      mode: "sim",
      value: -250,
      currentText: "-2.5%",
      rangeText: "-2.5%",
      isRamp: false,
    });
    // ERG live watts must not override a SIM step's grade display.
    const mixedLive = describeWorkoutStepTarget(simStep(100, 100), 0, {
      targetMode: WORKOUT_STEP_MODE_ERG,
      targetPowerW: 240,
      targetGradeCentiPct: 400,
    });
    expect(mixedLive.mode).toBe("sim");
    expect(mixedLive.currentText).toBe("+1.0%");
  });

  it("falls back to live runner fields when the workout library entry is missing", () => {
    const erg = describeWorkoutStepTarget(undefined, 0, {
      targetMode: WORKOUT_STEP_MODE_ERG,
      targetPowerW: 120,
    });
    expect(erg.mode).toBe("erg");
    expect(erg.currentText).toBe("120 W");
    expect(erg.rangeText).toBe("120 W");

    const sim = describeWorkoutStepTarget(undefined, 0, {
      targetMode: WORKOUT_STEP_MODE_SIM,
      targetGradeCentiPct: 375,
    });
    expect(sim.mode).toBe("sim");
    expect(sim.currentText).toBe("+3.75%");
    expect(sim.rangeText).toBe("+3.75%");

    const empty = describeWorkoutTarget(ergTarget(0, 0));
    expect(empty.currentText).toBe("0 W");
  });
});
