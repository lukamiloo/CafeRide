// Pure model for the Gradient stat cell in the No-nonsense workout cockpit's
// stats card. The cell only exists while SIM/gradient mode is active: SIM
// steps show just the live interpolated grade value (from WorkoutState, with
// trainer SIM grade / step interpolation fallbacks). ERG steps hide the cell
// entirely — the trainer is holding power, so a gradient reading would be noise.
import { TRAINER_MODE_SIM, WORKOUT_STEP_MODE_SIM } from "@caferide/core";
import { formatGradePct } from "./format";

export interface GradientStepLike {
  mode?: number;
  startGradeCentiPct?: number;
  endGradeCentiPct?: number;
}

export interface GradientMetricInput {
  targetMode?: number;
  targetGradeCentiPct?: number;
  stepDurationS: number;
  stepRemainingS: number;
  step?: GradientStepLike | null;
  trainerMode?: number | null;
  trainerSimGradeCentiPct?: number | null;
}

export type GradientMetricState = "sim" | "sim-fallback" | "erg";

export interface GradientMetric {
  /** False on ERG steps: the cockpit hides the Gradient cell completely. */
  visible: boolean;
  state: GradientMetricState;
  /** Live grade in 0.01 % units, or null when no SIM grade is known yet. */
  valueCentiPct: number | null;
  text: string;
  unit: string;
  ariaLabel: string;
  title: string;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

// ERG steps have no gradient metric at all.
export function ergGradientMetric(): GradientMetric {
  return {
    visible: false,
    state: "erg",
    valueCentiPct: null,
    text: "—",
    unit: "",
    ariaLabel: "Gradient hidden in ERG mode; the trainer holds your target power.",
    title: "ERG mode holds your target power — no gradient metric.",
  };
}

export function gradientMetric(input: GradientMetricInput): GradientMetric {
  // Only SIM steps use gradient; ERG steps (even if the trainer happens to
  // report some SIM value) hide the metric entirely.
  if (input.targetMode !== WORKOUT_STEP_MODE_SIM) return ergGradientMetric();

  const trainerSim =
    input.trainerMode === TRAINER_MODE_SIM ? finite(input.trainerSimGradeCentiPct) : null;
  const step = input.step ?? null;
  const start = finite(step?.startGradeCentiPct);
  const endRaw = finite(step?.endGradeCentiPct);
  const end = endRaw ?? start;
  const frac =
    input.stepDurationS > 0
      ? clamp01(1 - input.stepRemainingS / input.stepDurationS)
      : 0;
  const interpolated =
    start !== null && end !== null ? Math.round(start + (end - start) * frac) : null;

  // Prefer the live interpolated grade the runner is driving, then the
  // trainer's reported SIM grade, then our own step interpolation.
  let live = finite(input.targetGradeCentiPct);
  let state: GradientMetricState = "sim";
  if (live === null) {
    if (trainerSim !== null) {
      live = trainerSim;
      state = "sim-fallback";
    } else if (interpolated !== null) {
      live = interpolated;
      state = "sim-fallback";
    }
  }

  if (live === null) {
    return {
      visible: true,
      state: "sim",
      valueCentiPct: null,
      text: "—",
      unit: "",
      ariaLabel: "SIM gradient unavailable; waiting for the workout runner.",
      title: "Waiting for the live SIM grade.",
    };
  }

  const text = formatGradePct(live);
  return {
    visible: true,
    state,
    valueCentiPct: live,
    text,
    unit: "",
    ariaLabel: `Gradient ${text}.`,
    title: `Live SIM gradient ${text}.`,
  };
}
