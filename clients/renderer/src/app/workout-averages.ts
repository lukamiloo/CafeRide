// Session averages for the No-nonsense workout cockpit: running mean power (W)
// and mean speed (wire units, m/s) over the valid sensor samples received since
// the current workout started. Missing, non-finite and negative readings are
// ignored. Pure logic — the view owns the instance and resets it whenever the
// session resets (new workout, Repeat, or return to idle).
import { METRIC_POWER, METRIC_SPEED, type SensorSample } from "@caferide/core";
import { displayedSpeed, speedUnitLabel, type Units } from "./preferences";

export interface WorkoutAverages {
  powerSumW: number;
  powerSamples: number;
  speedSumMps: number;
  speedSamples: number;
}

export function createWorkoutAverages(): WorkoutAverages {
  return { powerSumW: 0, powerSamples: 0, speedSumMps: 0, speedSamples: 0 };
}

// Clear accumulated totals in place (fresh workout / Repeat / idle).
export function resetWorkoutAverages(avg: WorkoutAverages): void {
  avg.powerSumW = 0;
  avg.powerSamples = 0;
  avg.speedSumMps = 0;
  avg.speedSamples = 0;
}

export function ingestWorkoutAverages(
  avg: WorkoutAverages,
  samples: readonly Pick<SensorSample, "metric" | "value">[],
): void {
  for (const s of samples) {
    if (!Number.isFinite(s.value) || s.value < 0) continue;
    if (s.metric === METRIC_POWER) {
      avg.powerSumW += s.value;
      avg.powerSamples += 1;
    } else if (s.metric === METRIC_SPEED) {
      avg.speedSumMps += s.value;
      avg.speedSamples += 1;
    }
  }
}

export function averagePowerW(avg: WorkoutAverages): number | null {
  return avg.powerSamples > 0 ? avg.powerSumW / avg.powerSamples : null;
}

export function averageSpeedMps(avg: WorkoutAverages): number | null {
  return avg.speedSamples > 0 ? avg.speedSumMps / avg.speedSamples : null;
}

export interface AverageReadout {
  text: string;
  unit: string;
}

// Avg Watts: whole watts (no unit until the first power sample arrives).
export function formatAveragePower(avg: WorkoutAverages): AverageReadout {
  const value = averagePowerW(avg);
  if (value === null) return { text: "—", unit: "" };
  return { text: String(Math.round(value)), unit: "W" };
}

// Avg Speed: one decimal in the rider's preferred units (km/h or mph); no unit
// placeholder before the first speed sample arrives.
export function formatAverageSpeed(avg: WorkoutAverages, units: Units): AverageReadout {
  const value = averageSpeedMps(avg);
  if (value === null) return { text: "—", unit: "" };
  return {
    text: Math.max(0, displayedSpeed(value, units)).toFixed(1),
    unit: speedUnitLabel(units),
  };
}
