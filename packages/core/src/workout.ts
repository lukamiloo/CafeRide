// Shared workout-step helpers for mixed ERG (power) and SIM (grade) workouts,
// plus workout classification metadata (category, difficulty, description).
import {
  WORKOUT_CATEGORY_BASE,
  WORKOUT_CATEGORY_CLIMB,
  WORKOUT_CATEGORY_GENERAL,
  WORKOUT_CATEGORY_MIXED,
  WORKOUT_CATEGORY_RECOVERY,
  WORKOUT_CATEGORY_SPRINT,
  WORKOUT_CATEGORY_SWEET_SPOT,
  WORKOUT_CATEGORY_TEMPO,
  WORKOUT_CATEGORY_THRESHOLD,
  WORKOUT_CATEGORY_VO2_MAX,
  WORKOUT_CATEGORY_WARMUP,
  WORKOUT_DIFFICULTY_EASY,
  WORKOUT_DIFFICULTY_EXTREME,
  WORKOUT_DIFFICULTY_HARD,
  WORKOUT_DIFFICULTY_MODERATE,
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

// ---- Workout classification metadata --------------------------------------

/** Max UTF-8 byte length of a workout description (mirrors backend limit). */
export const MAX_WORKOUT_DESCRIPTION_LEN = 160;
export const DEFAULT_WORKOUT_CATEGORY = WORKOUT_CATEGORY_GENERAL;
export const DEFAULT_WORKOUT_DIFFICULTY = WORKOUT_DIFFICULTY_MODERATE;

export interface WorkoutCategoryInfo {
  id: number;
  key: string;
  label: string;
  blurb: string;
}

// Filter/catalog order: training-focused categories first, Custom last.
export const WORKOUT_CATEGORIES: readonly WorkoutCategoryInfo[] = [
  {
    id: WORKOUT_CATEGORY_BASE,
    key: "base",
    label: "Base / Endurance",
    blurb: "Aerobic fitness and endurance",
  },
  {
    id: WORKOUT_CATEGORY_RECOVERY,
    key: "recovery",
    label: "Recovery",
    blurb: "Easy spinning to help you bounce back",
  },
  {
    id: WORKOUT_CATEGORY_TEMPO,
    key: "tempo",
    label: "Tempo",
    blurb: "Steady aerobic power and muscular endurance",
  },
  {
    id: WORKOUT_CATEGORY_SWEET_SPOT,
    key: "sweet-spot",
    label: "Sweet Spot",
    blurb: "FTP gains with less fatigue than threshold",
  },
  {
    id: WORKOUT_CATEGORY_THRESHOLD,
    key: "threshold",
    label: "Threshold",
    blurb: "Raise your sustainable FTP",
  },
  {
    id: WORKOUT_CATEGORY_VO2_MAX,
    key: "vo2-max",
    label: "VO2 Max",
    blurb: "Expand your aerobic ceiling",
  },
  {
    id: WORKOUT_CATEGORY_SPRINT,
    key: "sprint",
    label: "Sprint / Anaerobic",
    blurb: "Neuromuscular power and short surges",
  },
  {
    id: WORKOUT_CATEGORY_CLIMB,
    key: "climb",
    label: "Climb / Gradient",
    blurb: "SIM gradients for climbing strength",
  },
  {
    id: WORKOUT_CATEGORY_MIXED,
    key: "mixed",
    label: "Mixed / Race",
    blurb: "Race simulation across ERG and SIM",
  },
  {
    id: WORKOUT_CATEGORY_WARMUP,
    key: "warmup",
    label: "Warm-up / Opener",
    blurb: "Prepare the legs for harder work",
  },
  {
    id: WORKOUT_CATEGORY_GENERAL,
    key: "general",
    label: "Custom",
    blurb: "Your own workouts and anything without a focused category",
  },
];

export interface WorkoutDifficultyInfo {
  id: number;
  key: string;
  label: string;
  /** 1 = easiest .. 4 = hardest, for sorting/filtering. */
  rank: number;
}

export const WORKOUT_DIFFICULTIES: readonly WorkoutDifficultyInfo[] = [
  { id: WORKOUT_DIFFICULTY_EASY, key: "easy", label: "Easy", rank: 1 },
  { id: WORKOUT_DIFFICULTY_MODERATE, key: "moderate", label: "Moderate", rank: 2 },
  { id: WORKOUT_DIFFICULTY_HARD, key: "hard", label: "Hard", rank: 3 },
  { id: WORKOUT_DIFFICULTY_EXTREME, key: "extreme", label: "Extreme", rank: 4 },
];

const CATEGORY_BY_ID = new Map(WORKOUT_CATEGORIES.map((c) => [c.id, c]));
const DIFFICULTY_BY_ID = new Map(WORKOUT_DIFFICULTIES.map((d) => [d.id, d]));

const GENERAL_CATEGORY: WorkoutCategoryInfo =
  CATEGORY_BY_ID.get(WORKOUT_CATEGORY_GENERAL) ?? WORKOUT_CATEGORIES[WORKOUT_CATEGORIES.length - 1];
const MODERATE_DIFFICULTY: WorkoutDifficultyInfo =
  DIFFICULTY_BY_ID.get(WORKOUT_DIFFICULTY_MODERATE) ?? WORKOUT_DIFFICULTIES[1];

export function isValidWorkoutCategory(value: unknown): value is number {
  return typeof value === "number" && CATEGORY_BY_ID.has(value);
}

export function isValidWorkoutDifficulty(value: unknown): value is number {
  return typeof value === "number" && DIFFICULTY_BY_ID.has(value);
}

// Missing/unknown classification falls back to safe defaults so older saved
// workouts and old wire payloads stay valid.
export function normalizeWorkoutCategory(value: unknown): number {
  return isValidWorkoutCategory(value) ? value : DEFAULT_WORKOUT_CATEGORY;
}

export function normalizeWorkoutDifficulty(value: unknown): number {
  return isValidWorkoutDifficulty(value) ? value : DEFAULT_WORKOUT_DIFFICULTY;
}

export function workoutCategoryInfo(id: number | undefined): WorkoutCategoryInfo {
  return (id !== undefined ? CATEGORY_BY_ID.get(id) : undefined) ?? GENERAL_CATEGORY;
}

export function workoutDifficultyInfo(id: number | undefined): WorkoutDifficultyInfo {
  return (id !== undefined ? DIFFICULTY_BY_ID.get(id) : undefined) ?? MODERATE_DIFFICULTY;
}

export interface WorkoutClassification {
  category: number;
  difficulty: number;
  description: string;
}

export interface WorkoutMetadataSource {
  category?: number;
  difficulty?: number;
  description?: string;
}

// Normalized classification for any workout (decoded, legacy or draft).
export function workoutClassification(workout: WorkoutMetadataSource): WorkoutClassification {
  return {
    category: normalizeWorkoutCategory(workout.category),
    difficulty: normalizeWorkoutDifficulty(workout.difficulty),
    description: typeof workout.description === "string" ? workout.description : "",
  };
}
