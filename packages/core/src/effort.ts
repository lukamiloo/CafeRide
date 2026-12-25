import { WORKOUT_STEP_MODE_SIM } from "./protocol.generated";

// Effort colours shared by the workout profile graph, target readouts, and
// next-step cues. The ratio is relative intensity (power / workout peak), so
// easy spin is blue, steady teal, tempo amber and threshold+ coral.
export function effortColor(ratio: number): string {
  if (ratio <= 0.6) return "#60a5fa"; // easy / recovery — blue
  if (ratio <= 0.78) return "#4fd1c5"; // steady — teal
  if (ratio <= 0.9) return "#f6c85f"; // tempo / sweet spot — amber
  return "#fb7185"; // hard / threshold+ — coral
}

export function workoutPeakPower(steps: {
  startPowerW: number;
  endPowerW: number;
  mode?: number;
}[]): number {
  let peak = 1;
  for (const s of steps) {
    // SIM steps have no ERG power target and must not skew the power scale.
    if (s.mode === WORKOUT_STEP_MODE_SIM) continue;
    peak = Math.max(peak, s.startPowerW, s.endPowerW);
  }
  return peak;
}

export function powerRatio(powerW: number, peakW: number): number {
  if (peakW <= 0) return 0;
  return Math.max(0, Math.min(1, powerW / peakW));
}
