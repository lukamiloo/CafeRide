import { describe, expect, it, vi } from "vitest";
import {
  METRIC_DISTANCE,
  METRIC_HEART_RATE,
  METRIC_POWER,
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  type SensorSample,
  type WorkoutState,
} from "@caferide/core";
import type { ActivitySummaryInput } from "../../../desktop/electron/activity-contract";
import {
  RideCaptureController,
  type FreeRideCaptureState,
} from "../../src/app/ride-capture";

function sample(metric: number, value: number): SensorSample {
  return { sensorId: 1, metric, value, timestampMs: 1 };
}

function workoutState(patch: Partial<WorkoutState> = {}): WorkoutState {
  return {
    status: WORKOUT_STATUS_RUNNING,
    pauseReason: 0,
    workoutId: "sweet-spot",
    workoutName: "Sweet Spot",
    stepIndex: 0,
    stepCount: 3,
    stepLabel: "Step 1",
    stepDurationS: 60,
    stepRemainingS: 60,
    targetPowerW: 200,
    targetMode: 0,
    targetGradeCentiPct: 0,
    targetCadenceRpm: 90,
    totalElapsedS: 0,
    workoutRemainingS: 600,
    ...patch,
  };
}

function freeRideState(patch: Partial<FreeRideCaptureState> = {}): FreeRideCaptureState {
  return {
    status: "riding",
    trailId: "brew-bay",
    trailName: "Brew Bay",
    distanceM: 0,
    elapsedS: 0,
    elevationGainM: 0,
    ...patch,
  };
}

function makeCapture() {
  let now = Date.parse("2026-12-01T10:00:00.000Z");
  let nextId = 0;
  const saved: ActivitySummaryInput[] = [];
  const capture = new RideCaptureController({
    now: () => now,
    newId: () => {
      nextId += 1;
      return `00000000-0000-4000-8000-${String(nextId).padStart(12, "0")}`;
    },
    save: (summary) => saved.push(summary),
  });
  return {
    capture,
    saved,
    advance: (seconds: number) => {
      now += seconds * 1000;
    },
    setNow: (ms: number) => {
      now = ms;
    },
  };
}

describe("RideCaptureController workout sessions", () => {
  it("auto-saves a naturally completed workout exactly once with route progress", () => {
    const { capture, saved, advance } = makeCapture();
    capture.onWorkoutState(null);

    capture.onWorkoutState(workoutState({ totalElapsedS: 0 }), {
      route: { id: "brew-bay", name: "Brew Bay" },
    });
    capture.onSamples([sample(METRIC_POWER, 180), sample(METRIC_HEART_RATE, 130)]);
    advance(60);
    capture.onWorkoutState(workoutState({ status: WORKOUT_STATUS_PAUSED, totalElapsedS: 60 }), {
      route: { id: "brew-bay", name: "Brew Bay" },
    });
    // Paused samples must not count toward the ride averages.
    capture.onSamples([sample(METRIC_POWER, 999), sample(METRIC_DISTANCE, 500)]);
    capture.updateWorkoutRouteProgress(1200, 18);
    capture.onWorkoutState(workoutState({ totalElapsedS: 60 }), {
      route: { id: "brew-bay", name: "Brew Bay" },
    });
    capture.onSamples([sample(METRIC_POWER, 220), sample(METRIC_HEART_RATE, 150)]);
    capture.updateWorkoutRouteProgress(2400, 36);
    advance(30);
    capture.onWorkoutState(
      workoutState({ status: WORKOUT_STATUS_FINISHED, totalElapsedS: 90 }),
      { route: { id: "brew-bay", name: "Brew Bay" } },
    );

    // Extra FINISHED updates and the leave-modal save call must not duplicate.
    capture.onWorkoutState(workoutState({ status: WORKOUT_STATUS_FINISHED, totalElapsedS: 90 }));
    expect(capture.saveActiveWorkoutRide()).toBe(false);

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      id: "00000000-0000-4000-8000-000000000001",
      startedAt: "2026-12-01T10:00:00.000Z",
      endedAt: "2026-12-01T10:01:30.000Z",
      durationS: 90,
      distanceM: 2400,
      elevationGainM: 36,
      avgPowerW: 200,
      maxPowerW: 220,
      avgHrBpm: 140,
      maxHrBpm: 150,
      workoutId: "sweet-spot",
      workoutName: "Sweet Spot",
      routeId: "brew-bay",
      routeName: "Brew Bay",
      summary: {
        kind: "workout",
        completed: true,
        distanceSource: "route",
        elevationSource: "route",
      },
    });
  });

  it("uses the library name when the runner state omits workoutName", () => {
    const { capture, saved } = makeCapture();
    capture.onWorkoutState(workoutState({ workoutId: "w-library", workoutName: "" }), {
      library: [{ id: "w-library", name: "Library Name", steps: [] }],
    });
    capture.onWorkoutState(workoutState({ workoutId: "w-library", workoutName: "", status: WORKOUT_STATUS_FINISHED, totalElapsedS: 10 }));
    expect(saved[0].workoutName).toBe("Library Name");
  });

  it("discards an unfinished workout stopped via Stop/idle without writing", () => {
    const { capture, saved } = makeCapture();
    capture.onWorkoutState(workoutState({ totalElapsedS: 0 }));
    capture.onSamples([sample(METRIC_POWER, 200)]);
    capture.onWorkoutState(workoutState({ totalElapsedS: 30 }));
    capture.onWorkoutState(null);

    expect(saved).toHaveLength(0);
    expect(capture.saveActiveWorkoutRide()).toBe(false);

    // Starting the same workout again creates a fresh session and saves once.
    capture.onWorkoutState(workoutState({ totalElapsedS: 0 }));
    capture.onWorkoutState(workoutState({ status: WORKOUT_STATUS_FINISHED, totalElapsedS: 15 }));
    expect(saved).toHaveLength(1);
    expect(saved[0].durationS).toBe(15);
    expect(saved[0].summary).toMatchObject({ completed: true });
  });

  it("End & Save records an unfinished workout once and suppresses late runner frames", () => {
    const { capture, saved } = makeCapture();
    capture.onWorkoutState(workoutState({ totalElapsedS: 0 }));
    capture.onSamples([sample(METRIC_POWER, 170)]);
    capture.onWorkoutState(workoutState({ totalElapsedS: 45 }));

    expect(capture.saveActiveWorkoutRide()).toBe(true);
    expect(capture.saveActiveWorkoutRide()).toBe(false);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      durationS: 45,
      avgPowerW: 170,
      summary: { kind: "workout", completed: false },
    });

    // Late RUNNING / FINISHED frames for the session being stopped are ignored.
    capture.onWorkoutState(workoutState({ totalElapsedS: 46 }));
    capture.onWorkoutState(workoutState({ status: WORKOUT_STATUS_FINISHED, totalElapsedS: 46 }));
    expect(saved).toHaveLength(1);

    capture.onWorkoutState(null);
    // A new launch of the same workout starts fresh (elapsed rewinds).
    capture.onWorkoutState(workoutState({ totalElapsedS: 0 }));
    capture.onWorkoutState(workoutState({ status: WORKOUT_STATUS_FINISHED, totalElapsedS: 20 }));
    expect(saved).toHaveLength(2);
    expect(saved[1].summary).toMatchObject({ completed: true });
  });

  it("Exit without saving discards the capture and suppresses late completion", () => {
    const { capture, saved } = makeCapture();
    capture.onWorkoutState(workoutState({ totalElapsedS: 10 }));
    capture.onSamples([sample(METRIC_POWER, 200)]);
    capture.onWorkoutState(workoutState({ totalElapsedS: 70 }));
    capture.discardActiveRide();
    capture.onWorkoutState(null);
    // In-flight FINISHED frame for the stopped session must not save.
    capture.onWorkoutState(workoutState({ status: WORKOUT_STATUS_FINISHED, totalElapsedS: 71 }));
    expect(saved).toHaveLength(0);
    expect(capture.saveActiveWorkoutRide()).toBe(false);
  });

  it("reconstructs a session when observing an already-finished workout", () => {
    const { capture, saved } = makeCapture();
    const now = Date.parse("2026-12-01T10:00:00.000Z");
    capture.onWorkoutState(
      workoutState({ status: WORKOUT_STATUS_FINISHED, totalElapsedS: 300, workoutId: "hydrated", workoutName: "Hydrated Ride" }),
    );
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      startedAt: new Date(now - 300_000).toISOString(),
      endedAt: new Date(now).toISOString(),
      durationS: 300,
      workoutId: "hydrated",
      summary: { kind: "workout", completed: true },
    });
    expect(saved[0].distanceM).toBe(0);
  });

  it("treats Repeat (same workout id restarting after finish) as a new session", () => {
    const { capture, saved } = makeCapture();
    capture.onWorkoutState(workoutState({ totalElapsedS: 0 }));
    capture.onWorkoutState(workoutState({ status: WORKOUT_STATUS_FINISHED, totalElapsedS: 60 }));
    capture.onWorkoutState(workoutState({ totalElapsedS: 0 }));
    capture.onWorkoutState(workoutState({ status: WORKOUT_STATUS_FINISHED, totalElapsedS: 60 }));
    expect(saved).toHaveLength(2);
    expect(saved[0].id).not.toBe(saved[1].id);
  });

  it("isolates a throwing save callback from the ride lifecycle", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const capture = new RideCaptureController({
      save: () => {
        throw new Error("disk on fire");
      },
    });
    capture.onWorkoutState(workoutState({ totalElapsedS: 0 }));
    expect(() =>
      capture.onWorkoutState(workoutState({ status: WORKOUT_STATUS_FINISHED, totalElapsedS: 30 })),
    ).not.toThrow();
    warn.mockRestore();
  });
});

describe("RideCaptureController Free Ride sessions", () => {
  it("auto-saves a naturally finished Free Ride once with route identity/progress", () => {
    const { capture, saved, advance } = makeCapture();
    capture.onFreeRideState(freeRideState({ status: "riding", distanceM: 0, elapsedS: 0, elevationGainM: 0 }));
    expect(capture.hasSavableFreeRide).toBe(true);
    capture.onSamples([sample(METRIC_POWER, 160), sample(METRIC_HEART_RATE, 125)]);
    advance(300);
    capture.onFreeRideState(
      freeRideState({ status: "riding", distanceM: 2000, elapsedS: 300, elevationGainM: 12 }),
    );
    capture.onSamples([sample(METRIC_POWER, 200), sample(METRIC_HEART_RATE, 145)]);
    advance(600);
    capture.onFreeRideState(
      freeRideState({ status: "finished", distanceM: 6000, elapsedS: 900, elevationGainM: 38 }),
    );

    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      startedAt: "2026-12-01T10:00:00.000Z",
      endedAt: "2026-12-01T10:15:00.000Z",
      durationS: 900,
      distanceM: 6000,
      elevationGainM: 38,
      avgPowerW: 180,
      maxPowerW: 200,
      avgHrBpm: 135,
      maxHrBpm: 145,
      routeId: "brew-bay",
      routeName: "Brew Bay",
      workoutId: null,
      summary: {
        kind: "free-ride",
        completed: true,
        distanceSource: "route",
        elevationSource: "route",
      },
    });
    expect(capture.hasSavableFreeRide).toBe(false);

    // Repeated finish/idle updates and the leave-modal save must not duplicate.
    capture.onFreeRideState(freeRideState({ status: "finished", distanceM: 6000, elapsedS: 900, elevationGainM: 38 }));
    capture.onFreeRideState(freeRideState({ status: "idle" }));
    expect(capture.saveActiveFreeRide()).toBe(false);
    expect(saved).toHaveLength(1);
  });

  it("discards an abandoned Free Ride without saving and starts fresh on Ride again", () => {
    const { capture, saved } = makeCapture();
    capture.onFreeRideState(freeRideState({ status: "riding", distanceM: 10, elapsedS: 5 }));
    capture.onSamples([sample(METRIC_POWER, 150)]);
    capture.onFreeRideState(freeRideState({ status: "idle" })); // picker opened / left via Exit without saving
    expect(saved).toHaveLength(0);
    expect(capture.hasSavableFreeRide).toBe(false);
    expect(capture.saveActiveFreeRide()).toBe(false);

    // Ride again (same route, from zero) is a brand-new session id.
    capture.onFreeRideState(freeRideState({ status: "riding", distanceM: 0, elapsedS: 0, elevationGainM: 0 }));
    expect(capture.hasSavableFreeRide).toBe(true);
    capture.onFreeRideState(freeRideState({ status: "finished", distanceM: 6000, elapsedS: 800, elevationGainM: 38 }));
    expect(saved).toHaveLength(1);
    expect(saved[0].avgPowerW).toBeNull(); // previous session's samples did not leak
  });

  it("End & Save records an in-progress Free Ride with completed=false", () => {
    const { capture, saved } = makeCapture();
    capture.onFreeRideState(freeRideState({ status: "riding", distanceM: 0, elapsedS: 0, elevationGainM: 0 }));
    capture.onSamples([sample(METRIC_POWER, 210)]);
    capture.onFreeRideState(
      freeRideState({ status: "riding", distanceM: 1500, elapsedS: 240, elevationGainM: 9 }),
    );
    expect(capture.saveActiveFreeRide()).toBe(true);
    expect(capture.saveActiveFreeRide()).toBe(false);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      distanceM: 1500,
      durationS: 240,
      elevationGainM: 9,
      summary: { kind: "free-ride", completed: false },
    });
  });

  it("End & Save ignores late old-game signals until a fresh trail starts", () => {
    const { capture, saved } = makeCapture();
    capture.onFreeRideState(freeRideState({ trailId: "brew-bay", trailName: "Brew Bay", distanceM: 0, elapsedS: 0 }));
    capture.onSamples([sample(METRIC_POWER, 190)]);
    capture.onFreeRideState(
      freeRideState({ trailId: "brew-bay", trailName: "Brew Bay", distanceM: 900, elapsedS: 120, elevationGainM: 8 }),
    );

    expect(capture.saveActiveFreeRide()).toBe(true);
    const firstId = saved[0].id;
    expect(saved).toHaveLength(1);
    expect(capture.hasSavableFreeRide).toBe(false);

    // Idle/riding/finished frames from closing the old game must neither
    // discard the saved state nor start/auto-save a replacement capture.
    capture.onFreeRideState(freeRideState({ status: "idle" }));
    capture.onFreeRideState(
      freeRideState({ trailId: "brew-bay", trailName: "Brew Bay", distanceM: 900, elapsedS: 120, elevationGainM: 8 }),
    );
    capture.onFreeRideState(
      freeRideState({ status: "finished", trailId: "brew-bay", trailName: "Brew Bay", distanceM: 6000, elapsedS: 600, elevationGainM: 38 }),
    );
    expect(saved).toHaveLength(1);
    expect(capture.saveActiveFreeRide()).toBe(false);
    expect(capture.hasSavableFreeRide).toBe(false);

    // Picking a new trail starts a brand-new activity after the save.
    capture.onFreeRideStart();
    capture.onFreeRideState(
      freeRideState({ trailId: "city-trail", trailName: "City Trail", distanceM: 0, elapsedS: 0, elevationGainM: 0 }),
    );
    expect(capture.hasSavableFreeRide).toBe(true);
    capture.onFreeRideState(
      freeRideState({ trailId: "city-trail", trailName: "City Trail", distanceM: 1200, elapsedS: 180, elevationGainM: 14 }),
    );
    capture.onFreeRideState(
      freeRideState({ status: "finished", trailId: "city-trail", trailName: "City Trail", distanceM: 8000, elapsedS: 800, elevationGainM: 75 }),
    );
    expect(saved).toHaveLength(2);
    expect(saved[1].id).not.toBe(firstId);
    expect(saved[1]).toMatchObject({
      routeId: "city-trail",
      routeName: "City Trail",
      summary: { kind: "free-ride", completed: true },
    });
  });

  it("discard suppresses stale signals until a fresh trail starts", () => {
    const { capture, saved } = makeCapture();
    capture.onFreeRideState(freeRideState({ trailId: "brew-bay", trailName: "Brew Bay", distanceM: 400, elapsedS: 60 }));
    capture.discardActiveRide();
    expect(capture.hasSavableFreeRide).toBe(false);

    // Stale riding/finished/idle from the closing game cannot re-create or
    // auto-save the discarded session.
    capture.onFreeRideState(freeRideState({ trailId: "brew-bay", trailName: "Brew Bay", distanceM: 900, elapsedS: 120 }));
    capture.onFreeRideState(
      freeRideState({ status: "finished", trailId: "brew-bay", trailName: "Brew Bay", distanceM: 6000, elapsedS: 600, elevationGainM: 38 }),
    );
    capture.onFreeRideState(freeRideState({ status: "idle" }));
    expect(saved).toHaveLength(0);
    expect(capture.hasSavableFreeRide).toBe(false);

    capture.onFreeRideStart();
    capture.onFreeRideState(
      freeRideState({ trailId: "alpine-route", trailName: "Alpine Route", distanceM: 0, elapsedS: 0, elevationGainM: 0 }),
    );
    expect(capture.hasSavableFreeRide).toBe(true);
    capture.onFreeRideState(
      freeRideState({ trailId: "alpine-route", trailName: "Alpine Route", distanceM: 500, elapsedS: 90, elevationGainM: 10 }),
    );
    capture.onFreeRideState(
      freeRideState({ status: "finished", trailId: "alpine-route", trailName: "Alpine Route", distanceM: 12000, elapsedS: 1000, elevationGainM: 242 }),
    );
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ routeId: "alpine-route", summary: { completed: true } });
  });

  it("Loop forever resumes the same activity so the saved ride is extended, not duplicated", () => {
    const { capture, saved, advance } = makeCapture();
    capture.onFreeRideState(freeRideState({ status: "riding", distanceM: 0, elapsedS: 0, elevationGainM: 0 }));
    capture.onSamples([sample(METRIC_POWER, 160)]);
    advance(600);
    capture.onFreeRideState(
      freeRideState({ status: "finished", distanceM: 6000, elapsedS: 600, elevationGainM: 38 }),
    );
    expect(saved).toHaveLength(1);
    const firstId = saved[0].id;

    capture.onFreeRideResume();
    expect(capture.hasSavableFreeRide).toBe(true);
    capture.onSamples([sample(METRIC_POWER, 240)]);
    advance(300);
    capture.onFreeRideState(
      freeRideState({ status: "riding", distanceM: 7500, elapsedS: 900, elevationGainM: 55 }),
    );
    expect(capture.saveActiveFreeRide()).toBe(true);
    expect(saved).toHaveLength(2);
    expect(saved[1].id).toBe(firstId);
    expect(saved[1]).toMatchObject({
      distanceM: 7500,
      durationS: 900,
      elevationGainM: 55,
      avgPowerW: 200,
      summary: { kind: "free-ride", completed: false },
    });
  });

  it("Ride again after a finish without resume starts a new activity id", () => {
    const { capture, saved } = makeCapture();
    capture.onFreeRideState(freeRideState({ status: "riding", distanceM: 0, elapsedS: 0 }));
    capture.onFreeRideState(freeRideState({ status: "finished", distanceM: 6000, elapsedS: 600, elevationGainM: 38 }));
    capture.onFreeRideState(freeRideState({ status: "riding", distanceM: 0, elapsedS: 0, elevationGainM: 0 }));
    capture.onFreeRideState(freeRideState({ status: "finished", distanceM: 6000, elapsedS: 620, elevationGainM: 38 }));
    expect(saved).toHaveLength(2);
    expect(saved[1].id).not.toBe(saved[0].id);
  });

  it("does not let Free Ride signals steal an active workout session", () => {
    const { capture, saved } = makeCapture();
    capture.onWorkoutState(workoutState({ totalElapsedS: 0 }));
    capture.onSamples([sample(METRIC_POWER, 180)]);
    capture.onFreeRideState(freeRideState({ status: "riding", distanceM: 999, elapsedS: 50, elevationGainM: 20 }));
    capture.onFreeRideState(freeRideState({ status: "idle" }));
    capture.onWorkoutState(workoutState({ totalElapsedS: 30 }));
    capture.onWorkoutState(workoutState({ status: WORKOUT_STATUS_FINISHED, totalElapsedS: 60 }));
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      durationS: 60,
      distanceM: 0,
      elevationGainM: 0,
      summary: { kind: "workout", completed: true },
    });
  });
});
