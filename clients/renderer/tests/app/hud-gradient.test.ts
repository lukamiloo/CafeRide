import { describe, expect, it } from "vitest";
import {
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
  type Workout,
  type WorkoutState,
  type WorkoutStep,
} from "@caferide/core";
import {
  HUD_GRADIENT_NONE,
  resolveHudGradientMap,
  workoutGradientKind,
  type ResolveHudGradientMapInput,
} from "../../src/app/hud-gradient";
import type { HudRideState } from "../../src/app/hud-state";
import { getTrail } from "../../src/game/pixel-trail/trails";

function ergStep(
  label: string,
  durationS: number,
  startPowerW: number,
  endPowerW = startPowerW,
): WorkoutStep {
  return {
    label,
    durationS,
    mode: WORKOUT_STEP_MODE_ERG,
    startPowerW,
    endPowerW,
    targetCadenceRpm: 0,
  };
}

function simStep(
  label: string,
  durationS: number,
  startGradeCentiPct: number,
  endGradeCentiPct = startGradeCentiPct,
): WorkoutStep {
  return {
    label,
    durationS,
    mode: WORKOUT_STEP_MODE_SIM,
    startPowerW: 0,
    endPowerW: 0,
    startGradeCentiPct,
    endGradeCentiPct,
    targetCadenceRpm: 0,
  };
}

const MIXED: Workout = {
  id: "mixed-1",
  name: "Tempo Mix",
  steps: [
    ergStep("Warm up", 60, 100, 120),
    simStep("Climb", 120, 200, 500),
    ergStep("Push", 90, 180),
  ],
};
const ERG_ONLY: Workout = {
  id: "erg-1",
  name: "Steady Watts",
  steps: [ergStep("Spin", 60, 120)],
};
const SIM_ONLY: Workout = {
  id: "sim-1",
  name: "Grade Drill",
  steps: [simStep("Ramp", 90, 100, 300)],
};
const LIBRARY: Workout[] = [MIXED, ERG_ONLY, SIM_ONLY];

function state(patch: Partial<WorkoutState> = {}): WorkoutState {
  return {
    status: WORKOUT_STATUS_RUNNING,
    pauseReason: 0,
    workoutId: "mixed-1",
    workoutName: "Tempo Mix",
    stepIndex: 1,
    stepCount: 3,
    stepLabel: "Climb",
    stepDurationS: 120,
    stepRemainingS: 30,
    targetPowerW: 0,
    targetMode: WORKOUT_STEP_MODE_SIM,
    targetGradeCentiPct: 425,
    targetCadenceRpm: 0,
    totalElapsedS: 150,
    workoutRemainingS: 120,
    ...patch,
  };
}

const brew = getTrail("brew-bay")!;
const london = getTrail("city-trail")!;

function ride(patch: Partial<HudRideState> = {}): HudRideState {
  return {
    status: "riding",
    trailName: brew.name,
    distanceM: 1500,
    totalDistanceM: brew.distanceM,
    climbM: brew.elevationGainM,
    elapsedS: 300,
    postcards: 1,
    ...patch,
  };
}

function input(
  patch: Partial<ResolveHudGradientMapInput> = {},
): ResolveHudGradientMapInput {
  return {
    workoutState: null,
    workoutLibrary: LIBRARY,
    ride: null,
    trailId: null,
    units: "metric",
    resolveTrail: (id) => getTrail(id),
    ...patch,
  };
}

describe("workoutGradientKind", () => {
  it("classifies ERG-only, SIM-only, mixed and empty workouts", () => {
    expect(workoutGradientKind(MIXED.steps)).toBe("mixed");
    expect(workoutGradientKind(ERG_ONLY.steps)).toBe("erg");
    expect(workoutGradientKind(SIM_ONLY.steps)).toBe("sim");
    expect(workoutGradientKind([])).toBe("empty");
  });
});

describe("resolveHudGradientMap — active workouts", () => {
  it("returns the mixed interval map with clamped step progress and header text", () => {
    const view = resolveHudGradientMap(input({ workoutState: state() }));
    expect(view).not.toBe(HUD_GRADIENT_NONE);
    if (view.mode !== "workout") throw new Error("expected workout map");
    expect(view.workoutId).toBe("mixed-1");
    expect(view.steps).toBe(MIXED.steps);
    expect(view.progress).toEqual({ stepIndex: 1, progress: 0.75 });
    expect(view.workoutKind).toBe("mixed");
    expect(view.totalDurationS).toBe(270);
    // 60s before + 90s into the 120s step = 150 / 270 → 56%.
    expect(Math.round(view.overallProgress * 100)).toBe(56);
    expect(view.title).toBe("Tempo Mix");
    expect(view.meta).toBe("Step 2/3 · 56% · 0:30 left");
    expect(view.ariaLabel).toContain("Tempo Mix");
    expect(view.ariaLabel).toContain("step 2 of 3");
    expect(view.ariaLabel).toContain("mixed ERG power and SIM grade intervals");
  });

  it("draws paused workouts too and prefers the live workout name", () => {
    const view = resolveHudGradientMap(
      input({
        workoutState: state({
          status: WORKOUT_STATUS_PAUSED,
          workoutName: "Renamed Session",
          stepIndex: 0,
          stepDurationS: 60,
          stepRemainingS: 60,
        }),
      }),
    );
    if (view.mode !== "workout") throw new Error("expected workout map");
    expect(view.progress).toEqual({ stepIndex: 0, progress: 0 });
    expect(view.title).toBe("Renamed Session");
    expect(view.meta).toBe("Step 1/3 · 0% · 1:00 left");
  });

  it("falls back to the library name and labels ERG/SIM-only profiles", () => {
    const ergView = resolveHudGradientMap(
      input({
        workoutState: state({
          workoutId: "erg-1",
          workoutName: "",
          stepIndex: 0,
          stepCount: 1,
          stepDurationS: 60,
          stepRemainingS: 15,
        }),
      }),
    );
    if (ergView.mode !== "workout") throw new Error("expected workout map");
    expect(ergView.title).toBe("Steady Watts");
    expect(ergView.workoutKind).toBe("erg");
    expect(ergView.progress).toEqual({ stepIndex: 0, progress: 0.75 });
    expect(ergView.meta).toBe("Step 1/1 · 75% · 0:15 left");
    expect(ergView.ariaLabel).toContain("ERG power intervals");

    const simView = resolveHudGradientMap(
      input({
        workoutState: state({
          workoutId: "sim-1",
          workoutName: "",
          stepIndex: 0,
          stepCount: 1,
          stepDurationS: 90,
          stepRemainingS: 90,
        }),
      }),
    );
    if (simView.mode !== "workout") throw new Error("expected workout map");
    expect(simView.workoutKind).toBe("sim");
    expect(simView.ariaLabel).toContain("SIM grade intervals");
  });

  it("clamps out-of-range step indexes and handles zero-duration steps", () => {
    const view = resolveHudGradientMap(
      input({
        workoutState: state({ stepIndex: 99, stepDurationS: 0, stepRemainingS: 45 }),
      }),
    );
    if (view.mode !== "workout") throw new Error("expected workout map");
    expect(view.progress).toEqual({ stepIndex: 2, progress: 0 });
    // 60s + 120s of 270s total are complete before the zero-duration step.
    expect(view.meta).toBe("Step 3/3 · 67% · 0:45 left");
  });

  it("hides when the active workout is not in the library or has no steps", () => {
    expect(
      resolveHudGradientMap(
        input({ workoutState: state({ workoutId: "missing" }) }),
      ),
    ).toEqual(HUD_GRADIENT_NONE);
    expect(
      resolveHudGradientMap(
        input({
          workoutState: state({ workoutId: "empty" }),
          workoutLibrary: [{ id: "empty", name: "Empty", steps: [] }],
        }),
      ),
    ).toEqual(HUD_GRADIENT_NONE);
  });

  it("prefers the workout interval map even when a route ride/trail is present", () => {
    const view = resolveHudGradientMap(
      input({
        workoutState: state(),
        ride: ride(),
        trailId: london.id,
      }),
    );
    expect(view.mode).toBe("workout");
  });

  it("hides for finished workouts and beats stale route state", () => {
    expect(
      resolveHudGradientMap(
        input({
          workoutState: state({ status: WORKOUT_STATUS_FINISHED }),
          ride: ride(),
          trailId: brew.id,
        }),
      ),
    ).toEqual(HUD_GRADIENT_NONE);
  });
});

describe("resolveHudGradientMap — Free Ride trails", () => {
  it("returns the trail elevation map with live distance, climb and progress", () => {
    const view = resolveHudGradientMap(
      input({ ride: ride(), trailId: brew.id }),
    );
    if (view.mode !== "route") throw new Error("expected route map");
    expect(view.trail).toBe(brew);
    expect(view.trailId).toBe("brew-bay");
    expect(view.distanceM).toBe(1500);
    expect(view.progress).toBeCloseTo(0.25, 10);
    expect(view.title).toBe("Brew Bay");
    expect(view.meta).toBe(
      `+${Math.round(brew.elevationGainM)} m · 1.5/6.0 km · 25%`,
    );
    expect(view.ariaLabel).toBe(
      `Brew Bay elevation gradient map: 25 percent complete, 1.5 of 6.0 km, ${Math.round(
        brew.elevationGainM,
      )} m route climb`,
    );
  });

  it("formats imperial headers in feet and miles", () => {
    const view = resolveHudGradientMap(
      input({ ride: ride({ distanceM: 4000 }), trailId: london.id, units: "imperial" }),
    );
    if (view.mode !== "route") throw new Error("expected route map");
    const climbFt = Math.round(london.elevationGainM * 3.28084);
    expect(view.meta).toBe(
      `+${climbFt} ft · 2.5/5.0 mi · 50%`,
    );
    expect(view.ariaLabel).toContain("50 percent complete");
    expect(view.ariaLabel).toContain("2.5 of 5.0 mi");
    expect(view.ariaLabel).toContain(`${climbFt} ft route climb`);
  });

  it("clamps distance to the trail bounds and 0..1 progress", () => {
    const over = resolveHudGradientMap(
      input({ ride: ride({ distanceM: brew.distanceM + 500 }), trailId: brew.id }),
    );
    if (over.mode !== "route") throw new Error("expected route map");
    expect(over.distanceM).toBe(brew.distanceM);
    expect(over.progress).toBe(1);
    expect(over.meta.endsWith("100%")).toBe(true);

    const under = resolveHudGradientMap(
      input({ ride: ride({ distanceM: -200 }), trailId: brew.id }),
    );
    if (under.mode !== "route") throw new Error("expected route map");
    expect(under.distanceM).toBe(0);
    expect(under.progress).toBe(0);
  });

  it("treats an idle workout state as no active workout", () => {
    const view = resolveHudGradientMap(
      input({
        workoutState: state({ status: WORKOUT_STATUS_IDLE }),
        ride: ride(),
        trailId: brew.id,
      }),
    );
    expect(view.mode).toBe("route");
  });

  it("hides when idle, finished, unresolved or missing an active workout", () => {
    // No route and no workout.
    expect(resolveHudGradientMap(input())).toEqual(HUD_GRADIENT_NONE);
    // Finished ride.
    expect(
      resolveHudGradientMap(
        input({ ride: ride({ status: "finished" }), trailId: brew.id }),
      ),
    ).toEqual(HUD_GRADIENT_NONE);
    // Missing trail id, unknown trail id, or resolver returning undefined.
    expect(resolveHudGradientMap(input({ ride: ride() }))).toEqual(HUD_GRADIENT_NONE);
    expect(
      resolveHudGradientMap(input({ ride: ride(), trailId: "no-such-trail" })),
    ).toEqual(HUD_GRADIENT_NONE);
    expect(
      resolveHudGradientMap(
        input({ ride: ride(), trailId: brew.id, resolveTrail: () => undefined }),
      ),
    ).toEqual(HUD_GRADIENT_NONE);
  });
});
