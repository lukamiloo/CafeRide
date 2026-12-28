import { describe, expect, it } from "vitest";
import {
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_CONTROL_UNAVAILABLE,
  TRAINER_MODE_ERG,
  TRAINER_MODE_OFF,
  TRAINER_MODE_SIM,
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  WORKOUT_STEP_MODE_ERG,
  type WorkoutState,
} from "@caferide/core";
import {
  hudCadePedaling,
  isHudClassicWorkoutContext,
  resolveHudActivityPhase,
  resolveHudCadeVisible,
  resolveHudProgressLine,
  resolveHudRidePhase,
  type HudProgressLineInput,
} from "../../src/app/hud-activity";
import type { HudRideState } from "../../src/app/hud-state";

function ride(patch: Partial<HudRideState> = {}): HudRideState {
  return {
    status: "riding",
    trailName: "Brew Bay",
    distanceM: 1200,
    totalDistanceM: 6000,
    climbM: 61,
    elapsedS: 245,
    postcards: 1,
    ...patch,
  };
}

function workout(status: number): WorkoutState {
  return {
    status,
    pauseReason: 0,
    workoutId: "w1",
    workoutName: "Warm Up",
    stepIndex: 0,
    stepCount: 2,
    stepLabel: "Easy spin",
    stepDurationS: 120,
    stepRemainingS: 60,
    targetPowerW: 75,
    targetMode: WORKOUT_STEP_MODE_ERG,
    targetGradeCentiPct: 0,
    targetCadenceRpm: 80,
    totalElapsedS: 60,
    workoutRemainingS: 240,
  };
}

function line(patch: Partial<HudProgressLineInput> = {}): HudProgressLineInput {
  return {
    phase: "idle",
    ride: null,
    sourceConnected: true,
    trainerMode: TRAINER_MODE_OFF,
    trainerControlState: TRAINER_CONTROL_ACQUIRED,
    trainerTargetW: 120,
    ...patch,
  };
}

describe("resolveHudRidePhase", () => {
  it("treats a cleared ride state as idle (Free Ride closed)", () => {
    expect(resolveHudRidePhase(null)).toBe("idle");
    expect(resolveHudRidePhase(ride({ status: "riding" }))).toBe("riding");
    expect(resolveHudRidePhase(ride({ status: "finished" }))).toBe("finished");
  });
});

describe("resolveHudActivityPhase", () => {
  it("tracks Free Ride riding, finished and closed/idle states", () => {
    expect(resolveHudActivityPhase(null, ride())).toBe("free-ride-riding");
    expect(resolveHudActivityPhase(null, ride({ status: "finished" }))).toBe(
      "free-ride-finished",
    );
    expect(resolveHudActivityPhase(null, null)).toBe("idle");
    expect(resolveHudActivityPhase(workout(WORKOUT_STATUS_IDLE), null)).toBe("idle");
  });

  it("lets an active workout win over any Free Ride state", () => {
    expect(resolveHudActivityPhase(workout(WORKOUT_STATUS_RUNNING), ride())).toBe(
      "workout-running",
    );
    expect(resolveHudActivityPhase(workout(WORKOUT_STATUS_PAUSED), ride())).toBe(
      "workout-paused",
    );
    expect(
      resolveHudActivityPhase(workout(WORKOUT_STATUS_FINISHED), ride({ status: "finished" })),
    ).toBe("workout-finished");
  });
});

describe("hudCadePedaling", () => {
  it("pedals only while a ride/workout is running and sensors are online", () => {
    expect(hudCadePedaling("workout-running", true)).toBe(true);
    expect(hudCadePedaling("free-ride-riding", true)).toBe(true);
    expect(hudCadePedaling("workout-running", false)).toBe(false);
    expect(hudCadePedaling("free-ride-riding", false)).toBe(false);
  });

  it("stops for paused/finished workouts, finished rides and closed/idle HUDs", () => {
    for (const phase of [
      "workout-paused",
      "workout-finished",
      "free-ride-finished",
      "idle",
    ] as const) {
      expect(hudCadePedaling(phase, true)).toBe(false);
    }
  });
});

describe("classic / No-nonsense HUD Cade visibility", () => {
  it("detects the null-grade + trail-id classic workout context", () => {
    expect(isHudClassicWorkoutContext(null, "city-trail")).toBe(true);
    // Free Ride and game-mode workouts push a finite grade, including flat 0%.
    expect(isHudClassicWorkoutContext(0, "pinewood-pump")).toBe(false);
    expect(isHudClassicWorkoutContext(4.2, "city-trail")).toBe(false);
    expect(isHudClassicWorkoutContext(-1.5, "aurora-ascent")).toBe(false);
    // Cleared route context (idle/left ride) is never classic mode.
    expect(isHudClassicWorkoutContext(null, null)).toBe(false);
    expect(isHudClassicWorkoutContext(null, "")).toBe(false);
  });

  it("hides Cade during classic workouts even with the preference on", () => {
    expect(
      resolveHudCadeVisible({ cadeCam: true, inclinePct: null, trailId: "city-trail" }),
    ).toBe(false);
  });

  it("shows Cade for Free Ride, game-mode workouts and idle when preference is on", () => {
    expect(resolveHudCadeVisible({ cadeCam: true, inclinePct: 3.4, trailId: "brew-bay" })).toBe(
      true,
    );
    expect(resolveHudCadeVisible({ cadeCam: true, inclinePct: 0, trailId: "flatlands-of-bore" })).toBe(
      true,
    );
    expect(resolveHudCadeVisible({ cadeCam: true, inclinePct: -2.1, trailId: "city-trail" })).toBe(
      true,
    );
    expect(resolveHudCadeVisible({ cadeCam: true, inclinePct: null, trailId: null })).toBe(true);
  });

  it("always hides Cade whenever the rider preference is off", () => {
    for (const context of [
      { inclinePct: null, trailId: null },
      { inclinePct: 3.4, trailId: "brew-bay" },
      { inclinePct: 0, trailId: "pinewood-pump" },
      { inclinePct: null, trailId: "city-trail" },
    ]) {
      expect(resolveHudCadeVisible({ cadeCam: false, ...context })).toBe(false);
    }
  });
});

describe("resolveHudProgressLine", () => {
  it("shows the ride's own elapsed time and trail while Free Riding", () => {
    expect(
      resolveHudProgressLine(line({ phase: "free-ride-riding", ride: ride() })),
    ).toEqual({
      elapsedS: 245,
      statusText: "free ride · Brew Bay",
      statusOn: false,
    });
  });

  it("never labels idle/closed Free Ride as free ride and resets elapsed to 0:00", () => {
    for (const phase of ["idle", "free-ride-finished"] as const) {
      expect(resolveHudProgressLine(line({ phase, ride: null }))).toEqual({
        elapsedS: 0,
        statusText: "ready",
        statusOn: false,
      });
    }
    // Even a lingering finished payload must not read as a free ride timer.
    expect(
      resolveHudProgressLine(line({ phase: "free-ride-finished", ride: ride({ status: "finished" }) })),
    ).toEqual({ elapsedS: 0, statusText: "ready", statusOn: false });
  });

  it("keeps disconnected and ERG status lines unchanged", () => {
    expect(
      resolveHudProgressLine(
        line({ phase: "free-ride-riding", ride: ride(), sourceConnected: false }),
      ),
    ).toEqual({ elapsedS: 245, statusText: "no trainer", statusOn: false });

    expect(
      resolveHudProgressLine(line({ trainerMode: TRAINER_MODE_ERG })),
    ).toEqual({ elapsedS: 0, statusText: "ERG 120 W", statusOn: true });

    expect(
      resolveHudProgressLine(
        line({
          phase: "free-ride-riding",
          ride: ride(),
          trainerMode: TRAINER_MODE_ERG,
          trainerControlState: TRAINER_CONTROL_UNAVAILABLE,
        }),
      ),
    ).toEqual({ elapsedS: 245, statusText: "ERG …", statusOn: false });

    expect(
      resolveHudProgressLine(
        line({
          phase: "free-ride-riding",
          ride: ride(),
          trainerMode: TRAINER_MODE_SIM,
        }),
      ),
    ).toEqual({
      elapsedS: 245,
      statusText: "free ride · Brew Bay",
      statusOn: false,
    });
  });

  it("tolerates a riding phase without a payload and clamps negative elapsed", () => {
    expect(
      resolveHudProgressLine(line({ phase: "free-ride-riding", ride: null })),
    ).toEqual({ elapsedS: 0, statusText: "free ride", statusOn: false });
    expect(
      resolveHudProgressLine(
        line({ phase: "free-ride-riding", ride: ride({ elapsedS: -5 }) }),
      ),
    ).toEqual({ elapsedS: 0, statusText: "free ride · Brew Bay", statusOn: false });
  });
});
