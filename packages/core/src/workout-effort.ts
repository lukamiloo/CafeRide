// FTP-aware workout effort & effective difficulty.
//
// Stored `difficulty` metadata is a structural intent/fallback. What the rider
// actually sees in the library is an *effective* difficulty computed from the
// workout's step targets relative to the rider's FTP preference:
//   - ERG steps: target watts / FTP (ramps are integrated for the average and
//     for the 4th-power-normalized intensity).
//   - SIM steps: equivalent effort estimated from grade severity
//     (flat ≈ 58% FTP, +7.5 %FTP per +1% grade, clamped 30–180%).
//   - Mixed ERG+SIM workouts combine both by time.
// Effective difficulty tiers are intentionally stricter than the old static
// labels: long aerobic rides accumulate real load, and any threshold / sweet
// spot / VO2 session lands Hard or Extreme.
import {
  WORKOUT_DIFFICULTY_EASY,
  WORKOUT_DIFFICULTY_EXTREME,
  WORKOUT_DIFFICULTY_HARD,
  WORKOUT_DIFFICULTY_MODERATE,
} from "./protocol.generated";
import {
  isSimStep,
  normalizeWorkoutDifficulty,
  workoutDifficultyInfo,
  type WorkoutStepLike,
} from "./workout";

export const DEFAULT_RIDER_FTP_W = 200;
export const MIN_RIDER_FTP_W = 50;
export const MAX_RIDER_FTP_W = 600;

/** SIM grade → estimated steady effort (% of FTP) at 0% grade. */
export const SIM_EFFORT_FLAT_FTP_PCT = 58;
/** Extra %FTP estimated per +1% grade in SIM mode. */
export const SIM_EFFORT_FTP_PCT_PER_GRADE = 7.5;
export const MIN_SIM_EFFORT_FTP_PCT = 30;
export const MAX_SIM_EFFORT_FTP_PCT = 180;

// Tier calibration (see docs/WORKOUT_EXPERIENCE.md §4.6 for the rationale).
// `stressScore` is a TSS-like load: hours × IF² × 100.
export const WORKOUT_EFFORT_CALIBRATION = {
  /** Stress floor for Moderate. */
  moderateStress: 15,
  /** Stress floor for Hard. */
  hardStress: 40,
  /** Stress floor for Extreme (only when intensity is high enough). */
  extremeStress: 90,
  /** Stress-driven Extreme requires at least this IF-like intensity. */
  extremeStressMinIntensity: 0.85,
  /** An IF at/above 1.0 with enough load is Extreme even below extremeStress. */
  extremeIntensity: 1.0,
  extremeIntensityMinStress: 75,
  /** Sustained-high peaks promote the tier when paired with some load. */
  peakModerate: 0.85,
  peakModerateMinStress: 8,
  peakHard: 1.0,
  peakHardMinStress: 25,
} as const;

export interface WorkoutEffortStep extends WorkoutStepLike {
  durationS?: number;
}

export interface WorkoutEffortInput {
  steps?: readonly WorkoutEffortStep[];
  difficulty?: number;
}

export interface WorkoutEffortMetrics {
  /** Total timed duration in seconds. */
  durationS: number;
  /** Time-weighted average step intensity as a fraction of FTP (0.7 = 70%). */
  averageIntensity: number;
  /** IF-like normalized intensity: 4th-power-weighted mean target / FTP. */
  intensity: number;
  /** Highest step intensity (ERG endpoint or estimated SIM grade effort). */
  peakIntensity: number;
  /** Estimated workload score: (durationS / 3600) × intensity² × 100. */
  stressScore: number;
  /** Effective WORKOUT_DIFFICULTY_* tier. */
  difficulty: number;
  /** "steps" when computed from timed targets, "metadata" fallback otherwise. */
  source: "steps" | "metadata";
  hasErg: boolean;
  hasSim: boolean;
}

export function normalizeRiderFtpW(ftpW: number | undefined): number {
  if (typeof ftpW !== "number" || !Number.isFinite(ftpW)) return DEFAULT_RIDER_FTP_W;
  return Math.max(MIN_RIDER_FTP_W, Math.min(MAX_RIDER_FTP_W, ftpW));
}

// Grade (percent) → estimated equivalent effort (% of FTP) for SIM steps.
export function simGradeEffortFtpPct(gradePct: number): number {
  const grade = Number.isFinite(gradePct) ? gradePct : 0;
  const pct = SIM_EFFORT_FLAT_FTP_PCT + SIM_EFFORT_FTP_PCT_PER_GRADE * grade;
  return Math.max(MIN_SIM_EFFORT_FTP_PCT, Math.min(MAX_SIM_EFFORT_FTP_PCT, pct));
}

// Mean of x⁴ over a linear ramp from a to b: (a⁴ + a³b + a²b² + ab³ + b⁴) / 5.
function rampQuarticMean(a: number, b: number): number {
  const a2 = a * a;
  const b2 = b * b;
  return (
    a2 * a2 + a2 * a * b + a2 * b2 + a * b2 * b + b2 * b2
  ) / 5;
}

function classifyEffort(
  stressScore: number,
  intensity: number,
  peakIntensity: number,
): number {
  const c = WORKOUT_EFFORT_CALIBRATION;
  if (
    (stressScore >= c.extremeStress && intensity >= c.extremeStressMinIntensity) ||
    (intensity >= c.extremeIntensity && stressScore >= c.extremeIntensityMinStress)
  ) {
    return WORKOUT_DIFFICULTY_EXTREME;
  }
  if (
    stressScore >= c.hardStress ||
    (peakIntensity >= c.peakHard && stressScore >= c.peakHardMinStress)
  ) {
    return WORKOUT_DIFFICULTY_HARD;
  }
  if (
    stressScore >= c.moderateStress ||
    (peakIntensity >= c.peakModerate && stressScore >= c.peakModerateMinStress)
  ) {
    return WORKOUT_DIFFICULTY_MODERATE;
  }
  return WORKOUT_DIFFICULTY_EASY;
}

export function workoutEffort(
  input: WorkoutEffortInput,
  ftpW: number = DEFAULT_RIDER_FTP_W,
): WorkoutEffortMetrics {
  const ftp = normalizeRiderFtpW(ftpW);
  const steps = Array.isArray(input.steps) ? input.steps : [];

  let totalS = 0;
  let weightedAverage = 0;
  let weightedQuartic = 0;
  let peakIntensity = 0;
  let hasErg = false;
  let hasSim = false;

  for (const step of steps) {
    const rawDuration = step.durationS;
    const durationS =
      typeof rawDuration === "number" && Number.isFinite(rawDuration)
        ? Math.max(0, rawDuration)
        : 0;
    let a: number;
    let b: number;
    if (isSimStep(step)) {
      hasSim = true;
      const startGrade = (step.startGradeCentiPct ?? 0) / 100;
      const endGrade = (step.endGradeCentiPct ?? step.startGradeCentiPct ?? 0) / 100;
      a = simGradeEffortFtpPct(startGrade) / 100;
      b = simGradeEffortFtpPct(endGrade) / 100;
    } else {
      hasErg = true;
      const startPower =
        typeof step.startPowerW === "number" && Number.isFinite(step.startPowerW)
          ? Math.max(0, step.startPowerW)
          : 0;
      const endPower =
        typeof step.endPowerW === "number" && Number.isFinite(step.endPowerW)
          ? Math.max(0, step.endPowerW)
          : 0;
      a = startPower / ftp;
      b = endPower / ftp;
    }
    if (durationS > 0) {
      // Zero/invalid-duration rows never contribute to load or peak effort.
      peakIntensity = Math.max(peakIntensity, a, b);
      totalS += durationS;
      weightedAverage += ((a + b) / 2) * durationS;
      weightedQuartic += rampQuarticMean(a, b) * durationS;
    }
  }

  if (totalS <= 0) {
    return {
      durationS: 0,
      averageIntensity: 0,
      intensity: 0,
      peakIntensity: 0,
      stressScore: 0,
      difficulty: normalizeWorkoutDifficulty(input.difficulty),
      source: "metadata",
      hasErg,
      hasSim,
    };
  }

  const averageIntensity = weightedAverage / totalS;
  const intensity = Math.pow(weightedQuartic / totalS, 0.25);
  const stressScore = (totalS / 3600) * intensity * intensity * 100;
  const difficulty = classifyEffort(stressScore, intensity, peakIntensity);
  return {
    durationS: totalS,
    averageIntensity,
    intensity,
    peakIntensity,
    stressScore,
    difficulty,
    source: "steps",
    hasErg,
    hasSim,
  };
}

export function effectiveWorkoutDifficulty(
  workout: WorkoutEffortInput,
  ftpW: number = DEFAULT_RIDER_FTP_W,
): number {
  return workoutEffort(workout, ftpW).difficulty;
}

// Human-readable summary for badges/tooltips, e.g.
// "Hard · 88% FTP avg · IF 0.90 · Peak 125% FTP · Load 67".
export function workoutEffortSummary(metrics: WorkoutEffortMetrics): string {
  const label = workoutDifficultyInfo(metrics.difficulty).label;
  if (metrics.source !== "steps") {
    return `${label} · saved difficulty (no timed steps)`;
  }
  const avgPct = Math.round(metrics.averageIntensity * 100);
  const peakPct = Math.round(metrics.peakIntensity * 100);
  const load = Math.round(metrics.stressScore);
  const simNote = metrics.hasSim ? " · SIM grades estimated" : "";
  return `${label} · ${avgPct}% FTP avg · IF ${metrics.intensity.toFixed(2)} · Peak ${peakPct}% FTP · Load ${load}${simNote}`;
}
