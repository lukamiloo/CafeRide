// Pure model for the Gradient metric tile in the No-nonsense workout cockpit.
// The tile only exists while SIM/gradient mode is active: SIM steps show the
// live interpolated grade (from WorkoutState, with trainer SIM grade / step
// interpolation fallbacks) and ramp direction. ERG steps hide the tile
// entirely — the trainer is holding power, so a gradient reading would be noise.
import { TRAINER_MODE_SIM, WORKOUT_STEP_MODE_SIM } from "@caferide/core";
import { formatGradePct } from "./format";

// The mini gauge spans -10 %..+10 % (in 0.01 % units) around its centre.
export const GRADIENT_GAUGE_HALF_RANGE_CENTI = 1000;
// Grades closer than 0.05 % to the ramp end are treated as already there.
const RAMP_EPSILON_CENTI = 5;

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

export type GradientDirection = "up" | "down" | "flat";
export type GradientMetricState = "sim" | "sim-fallback" | "erg";

export interface GradientMetric {
  /** False on ERG steps: the cockpit hides the Gradient tile completely. */
  visible: boolean;
  state: GradientMetricState;
  /** Live grade in 0.01 % units, or null when no SIM grade is known yet. */
  valueCentiPct: number | null;
  text: string;
  unit: string;
  badge: string;
  detail: string;
  direction: GradientDirection;
  endCentiPct: number | null;
  /** Needle position on the -10 %..+10 % gauge (0..1), or null without data. */
  needle: number | null;
  ariaLabel: string;
  title: string;
}

function finite(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function gaugeNeedle(centiPct: number): number {
  return clamp01(0.5 + centiPct / (2 * GRADIENT_GAUGE_HALF_RANGE_CENTI));
}

// ERG steps have no gradient metric at all. The fields keep a defensive
// neutral shape for callers that inspect the model before hiding the tile.
export function ergGradientMetric(): GradientMetric {
  return {
    visible: false,
    state: "erg",
    valueCentiPct: null,
    text: "—",
    unit: "",
    badge: "ERG",
    detail: "ERG · power drives trainer",
    direction: "flat",
    endCentiPct: null,
    needle: null,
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
      badge: "SIM",
      detail: "Waiting for grade",
      direction: "flat",
      endCentiPct: end,
      needle: null,
      ariaLabel: "SIM gradient unavailable; waiting for the workout runner.",
      title: "Waiting for the live SIM grade.",
    };
  }

  const text = formatGradePct(live);
  const endText = end !== null ? formatGradePct(end) : null;
  let direction: GradientDirection = "flat";
  if (end !== null) {
    if (end - live > RAMP_EPSILON_CENTI) direction = "up";
    else if (live - end > RAMP_EPSILON_CENTI) direction = "down";
  }
  let detail = "Steady grade";
  let rampNote = ", steady grade";
  if (direction === "up" && endText !== null) {
    detail = `↑ ramp to ${endText}`;
    rampNote = `, ramping up to ${endText}`;
  } else if (direction === "down" && endText !== null) {
    detail = `↓ ramp to ${endText}`;
    rampNote = `, easing down to ${endText}`;
  }

  return {
    visible: true,
    state,
    valueCentiPct: live,
    text,
    unit: "",
    badge: "SIM",
    detail,
    direction,
    endCentiPct: end,
    needle: gaugeNeedle(live),
    ariaLabel: `Gradient ${text}${rampNote}.`,
    title:
      endText !== null && direction !== "flat"
        ? `Live SIM gradient ${text}, ${direction === "up" ? "rising" : "easing"} to ${endText}.`
        : `Live SIM gradient ${text}.`,
  };
}
