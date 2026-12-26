// Pure session-average logic for the No-nonsense cockpit's Avg W / Avg speed
// readouts: running means over valid samples since the workout started,
// graceful handling of missing readings, reset on new session/Repeat and
// metric/imperial speed units.
import { describe, expect, it } from "vitest";
import {
  METRIC_CADENCE,
  METRIC_DISTANCE,
  METRIC_HEART_RATE,
  METRIC_POWER,
  METRIC_SPEED,
} from "@caferide/core";
import {
  averagePowerW,
  averageSpeedMps,
  createWorkoutAverages,
  formatAveragePower,
  formatAverageSpeed,
  ingestWorkoutAverages,
  resetWorkoutAverages,
} from "../../src/app/workout-averages";

const sample = (metric: number, value: number) => ({ metric, value });

describe("workout session averages", () => {
  it("shows an em dash placeholder with no unit until samples arrive", () => {
    const avg = createWorkoutAverages();
    expect(averagePowerW(avg)).toBeNull();
    expect(averageSpeedMps(avg)).toBeNull();
    expect(formatAveragePower(avg)).toEqual({ text: "—", unit: "" });
    expect(formatAverageSpeed(avg, "metric")).toEqual({ text: "—", unit: "" });
    expect(formatAverageSpeed(avg, "imperial")).toEqual({ text: "—", unit: "" });
  });

  it("computes running mean power and speed across sample batches", () => {
    const avg = createWorkoutAverages();
    ingestWorkoutAverages(avg, [sample(METRIC_POWER, 100), sample(METRIC_SPEED, 5)]);
    expect(formatAveragePower(avg)).toEqual({ text: "100", unit: "W" });
    // 5 m/s = 18.0 km/h
    expect(formatAverageSpeed(avg, "metric")).toEqual({ text: "18.0", unit: "km/h" });

    ingestWorkoutAverages(avg, [sample(METRIC_POWER, 150), sample(METRIC_SPEED, 10)]);
    ingestWorkoutAverages(avg, [sample(METRIC_POWER, 200)]);
    expect(averagePowerW(avg)).toBe(150);
    expect(formatAveragePower(avg)).toEqual({ text: "150", unit: "W" });
    // Speed average stays 7.5 m/s even though the latest batch had no speed.
    expect(averageSpeedMps(avg)).toBe(7.5);
    expect(formatAverageSpeed(avg, "metric")).toEqual({ text: "27.0", unit: "km/h" });
    expect(formatAverageSpeed(avg, "imperial")).toEqual({ text: "16.8", unit: "mph" });
  });

  it("ignores other metrics, missing readings, negatives and non-finite values", () => {
    const avg = createWorkoutAverages();
    ingestWorkoutAverages(avg, [
      sample(METRIC_CADENCE, 90),
      sample(METRIC_HEART_RATE, 140),
      sample(METRIC_DISTANCE, 1200),
      sample(METRIC_POWER, Number.NaN),
      sample(METRIC_POWER, Number.POSITIVE_INFINITY),
      sample(METRIC_POWER, -30),
      sample(METRIC_SPEED, Number.NaN),
      sample(METRIC_SPEED, -2),
    ]);
    expect(averagePowerW(avg)).toBeNull();
    expect(averageSpeedMps(avg)).toBeNull();
    expect(formatAveragePower(avg).text).toBe("—");

    // Zero is a valid reading (coasting power / stopped speed).
    ingestWorkoutAverages(avg, [sample(METRIC_POWER, 0), sample(METRIC_SPEED, 0)]);
    ingestWorkoutAverages(avg, [sample(METRIC_POWER, 200), sample(METRIC_SPEED, 8)]);
    expect(formatAveragePower(avg)).toEqual({ text: "100", unit: "W" });
    expect(formatAverageSpeed(avg, "metric")).toEqual({ text: "14.4", unit: "km/h" });

    // An empty batch changes nothing.
    ingestWorkoutAverages(avg, []);
    expect(averagePowerW(avg)).toBe(100);
    expect(averageSpeedMps(avg)).toBe(4);
  });

  it("rounds Avg W to whole watts and Avg speed to one decimal in the chosen units", () => {
    const avg = createWorkoutAverages();
    ingestWorkoutAverages(avg, [sample(METRIC_POWER, 149.6), sample(METRIC_SPEED, 6.8)]);
    expect(formatAveragePower(avg)).toEqual({ text: "150", unit: "W" });
    // 6.8 m/s = 24.48 km/h -> 24.5 km/h; 15.21 mph -> 15.2 mph
    expect(formatAverageSpeed(avg, "metric")).toEqual({ text: "24.5", unit: "km/h" });
    expect(formatAverageSpeed(avg, "imperial")).toEqual({ text: "15.2", unit: "mph" });
  });

  it("resets to placeholders for a new workout or Repeat", () => {
    const avg = createWorkoutAverages();
    ingestWorkoutAverages(avg, [
      sample(METRIC_POWER, 180),
      sample(METRIC_POWER, 220),
      sample(METRIC_SPEED, 9),
    ]);
    expect(formatAveragePower(avg).text).toBe("200");

    resetWorkoutAverages(avg);
    expect(averagePowerW(avg)).toBeNull();
    expect(averageSpeedMps(avg)).toBeNull();
    expect(formatAveragePower(avg)).toEqual({ text: "—", unit: "" });
    expect(formatAverageSpeed(avg, "metric")).toEqual({ text: "—", unit: "" });

    // The second session averages only its own samples.
    ingestWorkoutAverages(avg, [sample(METRIC_POWER, 120), sample(METRIC_SPEED, 5)]);
    expect(formatAveragePower(avg)).toEqual({ text: "120", unit: "W" });
    expect(formatAverageSpeed(avg, "metric")).toEqual({ text: "18.0", unit: "km/h" });
  });
});
