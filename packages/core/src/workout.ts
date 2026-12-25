// Shared workout-step helpers for mixed ERG (power) and SIM (grade) workouts.
import {
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
} from "./protocol.generated";

export const MIN_GRADE_CENTI_PCT = -2000; // -20.00 %
export const MAX_GRADE_CENTI_PCT = 2000; // +20.00 %
export const SIM_GRADE_COLOR = "#4fd1c5";
export const ERG_POWER_COLOR = "#f6c85f";

export interface WorkoutStepLike {
  mode?: number;
  startPowerW: number;
  endPowerW: number;
  startGradeCentiPct?: number;
  endGradeCentiPct?: number;
}

// Missing mode defaults to ERG so older saved workouts/literals stay valid.
export function workoutStepMode(step: { mode?: number }): number {
  return step.mode === WORKOUT_STEP_MODE_SIM
    ? WORKOUT_STEP_MODE_SIM
    : WORKOUT_STEP_MODE_ERG;
}

export function isSimStep(step: { mode?: number }): boolean {
  return workoutStepMode(step) === WORKOUT_STEP_MODE_SIM;
}

export function stepIsRamp(step: WorkoutStepLike): boolean {
  if (isSimStep(step)) {
    return (step.startGradeCentiPct ?? 0) !== (step.endGradeCentiPct ?? 0);
  }
  return step.startPowerW !== step.endPowerW;
}

export function clampGradeCentiPct(centiPct: number): number {
  if (!Number.isFinite(centiPct)) return 0;
  return Math.max(
    MIN_GRADE_CENTI_PCT,
    Math.min(MAX_GRADE_CENTI_PCT, Math.round(centiPct)),
  );
}
