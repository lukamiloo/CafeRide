import { describe, expect, it } from "vitest";
import {
  METRIC_CADENCE,
  METRIC_DISTANCE,
  METRIC_HEART_RATE,
  METRIC_POWER,
  METRIC_SPEED,
  type SensorSample,
} from "@caferide/core";
import {
  RideSummaryAccumulator,
  generateActivityId,
  routeElevationGainM,
} from "../../src/app/ride-summary";
import type { Trail } from "../../src/game/pixel-trail/types";

function sample(metric: number, value: number): SensorSample {
  return { sensorId: 1, metric, value, timestampMs: 1 };
}

function linearTrail(distanceM: number, gainM: number): Pick<Trail, "distanceM" | "elevationGainM" | "elevationAt"> {
  return {
    distanceM,
    elevationGainM: gainM,
    elevationAt: (m: number) => Math.max(0, Math.min(distanceM, m)) * (gainM / distanceM),
  };
}

describe("generateActivityId", () => {
  it("returns unique RFC 4122 v4 UUIDs accepted by the activity contract", () => {
    const a = generateActivityId();
    const b = generateActivityId();
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(b).not.toBe(a);
  });
});

describe("routeElevationGainM", () => {
  it("integrates positive climb over partial laps and full loops", () => {
    const trail = linearTrail(1000, 100);
    expect(routeElevationGainM(trail, 0)).toBe(0);
    expect(routeElevationGainM(trail, -50)).toBe(0);
    expect(routeElevationGainM(trail, 500)).toBeCloseTo(50, 1);
    expect(routeElevationGainM(trail, 1000)).toBe(100);
    expect(routeElevationGainM(trail, 1500)).toBeCloseTo(150, 1);
    expect(routeElevationGainM(trail, 2500)).toBeCloseTo(250, 1);
  });

  it("does not count descents as ascent", () => {
    const downhill = {
      distanceM: 1000,
      elevationGainM: 0,
      elevationAt: (m: number) => -Math.max(0, Math.min(1000, m)) * 0.05,
    };
    expect(routeElevationGainM(downhill, 800)).toBe(0);
  });
});

describe("RideSummaryAccumulator samples and metrics", () => {
  const setup = (nowStart = 1_000_000) => {
    let now = nowStart;
    let nextId = 0;
    const acc = new RideSummaryAccumulator({
      now: () => now,
      newId: () => `00000000-0000-4000-8000-00000000000${++nextId}`,
    });
    return {
      acc,
      setNow: (value: number) => {
        now = value;
      },
    };
  };

  it("computes averages and maxima from valid samples", () => {
    const { acc, setNow } = setup();
    acc.begin({ kind: "workout", workoutId: "w1", workoutName: "Threshold" });
    acc.ingestSamples([
      sample(METRIC_POWER, 100),
      sample(METRIC_POWER, 200),
      sample(METRIC_POWER, 0), // coasting is a real reading
      sample(METRIC_HEART_RATE, 120),
      sample(METRIC_HEART_RATE, 140),
      sample(METRIC_HEART_RATE, 0), // missing HR reading
      sample(METRIC_CADENCE, 80),
      sample(METRIC_CADENCE, 100),
      sample(METRIC_SPEED, 5),
      sample(METRIC_SPEED, 7),
    ]);
    acc.updateProgress({ elapsedS: 61.4 });
    setNow(1_061_400);
    const summary = acc.finish({ completed: true });

    expect(summary).not.toBeNull();
    expect(summary?.avgPowerW).toBe(100);
    expect(summary?.maxPowerW).toBe(200);
    expect(summary?.avgHrBpm).toBe(130);
    expect(summary?.maxHrBpm).toBe(140);
    expect(summary?.avgCadenceRpm).toBe(90);
    expect(summary?.maxCadenceRpm).toBe(100);
    expect(summary?.avgSpeedMps).toBe(6);
    expect(summary?.maxSpeedMps).toBe(7);
    expect(summary?.durationS).toBe(61);
    expect(summary?.calories).toBeNull();
    expect(summary?.tssLoad).toBeNull();
    expect(summary?.summary).toMatchObject({
      kind: "workout",
      completed: true,
      distanceSource: "none",
      elevationSource: "none",
    });
  });

  it("skips non-finite, negative and out-of-range samples instead of faking zeros", () => {
    const { acc } = setup();
    acc.begin({ kind: "free-ride", routeId: "brew-bay", routeName: "Brew Bay" });
    acc.ingestSamples([
      sample(METRIC_POWER, Number.NaN),
      sample(METRIC_POWER, Number.POSITIVE_INFINITY),
      sample(METRIC_POWER, -10),
      sample(METRIC_HEART_RATE, -5),
      sample(METRIC_HEART_RATE, 999),
      sample(METRIC_HEART_RATE, Number.NaN),
      sample(METRIC_CADENCE, -1),
      sample(METRIC_SPEED, -3),
      sample(METRIC_SPEED, Number.NaN),
      sample(METRIC_DISTANCE, Number.NaN),
      sample(METRIC_DISTANCE, -100),
    ]);
    const summary = acc.finish({ completed: false, endedAtMs: 1_010_000 });
    expect(summary).not.toBeNull();
    expect(summary?.avgPowerW).toBeNull();
    expect(summary?.maxPowerW).toBeNull();
    expect(summary?.avgHrBpm).toBeNull();
    expect(summary?.maxHrBpm).toBeNull();
    expect(summary?.avgCadenceRpm).toBeNull();
    expect(summary?.maxCadenceRpm).toBeNull();
    expect(summary?.avgSpeedMps).toBeNull();
    expect(summary?.maxSpeedMps).toBeNull();
    expect(summary?.distanceM).toBe(0);
    expect(summary?.elevationGainM).toBe(0);
    expect(summary?.summary).toMatchObject({
      kind: "free-ride",
      completed: false,
      distanceSource: "none",
      elevationSource: "none",
    });
  });

  it("keeps averages null when no samples arrive while still recording the ride", () => {
    const { acc } = setup();
    acc.begin({ kind: "workout", workoutId: "w1", workoutName: "No sensors" });
    acc.updateProgress({ elapsedS: 300 });
    const summary = acc.finish({ completed: true });
    expect(summary).toMatchObject({
      durationS: 300,
      distanceM: 0,
      elevationGainM: 0,
      avgPowerW: null,
      maxPowerW: null,
      avgHrBpm: null,
      avgCadenceRpm: null,
      avgSpeedMps: null,
      workoutId: "w1",
      workoutName: "No sensors",
    });
  });

  it("prefers explicit route distance/elevation and falls back to cumulative distance samples", () => {
    const { acc } = setup();
    acc.begin({ kind: "workout" });
    acc.ingestSamples([sample(METRIC_DISTANCE, 1000), sample(METRIC_DISTANCE, 1010)]);
    acc.updateProgress({ elapsedS: 20 });
    let summary = acc.finish({ completed: false });
    expect(summary?.distanceM).toBe(10);
    expect(summary?.summary).toMatchObject({ distanceSource: "samples", elevationSource: "none" });

    acc.begin({ kind: "free-ride", routeId: "brew-bay", routeName: "Brew Bay" });
    acc.ingestSamples([sample(METRIC_DISTANCE, 1000), sample(METRIC_DISTANCE, 1500)]);
    acc.updateProgress({ elapsedS: 100, distanceM: 2345.678, elevationGainM: 12.345 });
    summary = acc.finish({ completed: true });
    expect(summary?.distanceM).toBe(2345.68);
    expect(summary?.elevationGainM).toBe(12.35);
    expect(summary?.summary).toMatchObject({ distanceSource: "route", elevationSource: "route" });
  });

  it("tolerates a distance counter reset mid-ride", () => {
    const { acc } = setup();
    acc.begin({ kind: "workout" });
    acc.ingestSamples([
      sample(METRIC_DISTANCE, 500),
      sample(METRIC_DISTANCE, 520), // +20
      sample(METRIC_DISTANCE, 5), // counter reset -> +5
      sample(METRIC_DISTANCE, 15), // +10
    ]);
    const summary = acc.finish({ completed: false });
    expect(summary?.distanceM).toBe(35);
    expect(summary?.summary).toMatchObject({ distanceSource: "samples" });
  });
});

describe("RideSummaryAccumulator session lifecycle", () => {
  it("resets totals and assigns a new unique id for each new session", () => {
    const clock = [
      "11111111-1111-4111-8111-111111111111",
      "22222222-2222-4222-8222-222222222222",
    ];
    let now = Date.parse("2026-12-01T10:00:00.000Z");
    const acc = new RideSummaryAccumulator({ now: () => now, newId: () => clock.shift()! });

    acc.begin({ kind: "workout", workoutId: "w1", workoutName: "First" });
    acc.ingestSamples([sample(METRIC_POWER, 100), sample(METRIC_POWER, 200)]);
    acc.updateProgress({ elapsedS: 60 });
    now += 60_000;
    const first = acc.finish({ completed: true });
    expect(first?.id).toBe("11111111-1111-4111-8111-111111111111");
    expect(first?.startedAt).toBe("2026-12-01T10:00:00.000Z");
    expect(first?.endedAt).toBe("2026-12-01T10:01:00.000Z");
    expect(first?.avgPowerW).toBe(150);

    acc.begin({ kind: "workout", workoutId: "w1", workoutName: "Repeat" });
    acc.ingestSamples([sample(METRIC_POWER, 300)]);
    acc.updateProgress({ elapsedS: 30 });
    const second = acc.finish({ completed: true });
    expect(second?.id).toBe("22222222-2222-4222-8222-222222222222");
    expect(second?.avgPowerW).toBe(300);
    expect(second?.maxPowerW).toBe(300);
    expect(second?.durationS).toBe(30);
  });

  it("never produces the same summary twice; resume reopens the same session", () => {
    let now = 0;
    const acc = new RideSummaryAccumulator({ now: () => now, newId: () => "33333333-3333-4333-8333-333333333333" });
    acc.begin({ kind: "free-ride", routeId: "brew-bay", routeName: "Brew Bay" });
    acc.updateProgress({ elapsedS: 100, distanceM: 1000, elevationGainM: 10 });
    acc.ingestSamples([sample(METRIC_POWER, 150)]);

    const saved = acc.finish({ completed: true });
    expect(saved?.summary).toMatchObject({ completed: true });
    expect(acc.finish({ completed: true })).toBeNull();
    expect(acc.ingestSamples([sample(METRIC_POWER, 500)])).toBeUndefined();

    // Loop forever continues the same ride id/totals.
    expect(acc.resume()).toBe(true);
    expect(acc.isActive).toBe(true);
    acc.ingestSamples([sample(METRIC_POWER, 250)]);
    acc.updateProgress({ elapsedS: 200, distanceM: 2500, elevationGainM: 25 });
    const extended = acc.finish({ completed: false });
    expect(extended?.id).toBe(saved?.id);
    expect(extended?.distanceM).toBe(2500);
    expect(extended?.durationS).toBe(200);
    expect(extended?.avgPowerW).toBe(200);
    expect(extended?.summary).toMatchObject({ completed: false });
    acc.discard();
    expect(acc.resume()).toBe(false);
  });

  it("ignores invalid progress and never moves monotonic progress backwards", () => {
    const acc = new RideSummaryAccumulator({ now: () => 0 });
    acc.begin({ kind: "free-ride" });
    acc.updateProgress({ elapsedS: 120, distanceM: 500, elevationGainM: 8 });
    acc.updateProgress({ elapsedS: 80, distanceM: 400, elevationGainM: 5 });
    acc.updateProgress({
      elapsedS: Number.NaN,
      distanceM: -1,
      elevationGainM: Number.POSITIVE_INFINITY,
    });
    const summary = acc.finish({ completed: false, endedAtMs: 200_000 });
    expect(summary?.durationS).toBe(120);
    expect(summary?.distanceM).toBe(500);
    expect(summary?.elevationGainM).toBe(8);
  });

  it("discard abandons a session without producing a summary", () => {
    const acc = new RideSummaryAccumulator();
    acc.begin({ kind: "workout", workoutId: "w1" });
    acc.ingestSamples([sample(METRIC_POWER, 200)]);
    acc.discard();
    expect(acc.isActive).toBe(false);
    expect(acc.isFinished).toBe(false);
    expect(acc.finish({ completed: false })).toBeNull();
  });
});
