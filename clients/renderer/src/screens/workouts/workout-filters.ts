// Pure filtering, duration-bucketing and category-grouping for the Workouts
// library. DOM-free so the screen and unit tests share exactly the same rules.
// Difficulty matching always uses the FTP-aware effective difficulty, never
// the stored difficulty metadata directly.
import {
  DEFAULT_RIDER_FTP_W,
  WORKOUT_CATEGORIES,
  WORKOUT_DIFFICULTIES,
  effectiveWorkoutDifficulty,
  normalizeRiderFtpW,
  workoutCategoryInfo,
  workoutClassification,
  type Workout,
  type WorkoutCategoryInfo,
} from "@caferide/core";

export type DurationBucketId = "under-20" | "20-40" | "40-60" | "60-plus";

export interface WorkoutFilters {
  /** WORKOUT_CATEGORY_* id, or "all". */
  category: number | "all";
  /** Effective WORKOUT_DIFFICULTY_* id (at the rider's FTP), or "all". */
  difficulty: number | "all";
  /** Duration bucket id, or "all". */
  duration: DurationBucketId | "all";
}

export const DEFAULT_WORKOUT_FILTERS: WorkoutFilters = {
  category: "all",
  difficulty: "all",
  duration: "all",
};

export type WorkoutDifficultyCounts = Record<number, number>;

export interface DurationBucketInfo {
  id: DurationBucketId;
  label: string;
  /** Lower bound in seconds (exclusive), or null for no lower bound. */
  minExclusiveS: number | null;
  /** Upper bound in seconds (inclusive), or null for no upper bound. */
  maxInclusiveS: number | null;
}

// Buckets: ≤20 min, >20–40 min, >40–60 min, >60 min.
export const DURATION_BUCKETS: readonly DurationBucketInfo[] = [
  { id: "under-20", label: "≤ 20 min", minExclusiveS: null, maxInclusiveS: 20 * 60 },
  { id: "20-40", label: "20–40 min", minExclusiveS: 20 * 60, maxInclusiveS: 40 * 60 },
  { id: "40-60", label: "40–60 min", minExclusiveS: 40 * 60, maxInclusiveS: 60 * 60 },
  { id: "60-plus", label: "60+ min", minExclusiveS: 60 * 60, maxInclusiveS: null },
];

export function durationBucketInfo(id: DurationBucketId): DurationBucketInfo {
  return DURATION_BUCKETS.find((b) => b.id === id) ?? DURATION_BUCKETS[0];
}

export function workoutDurationS(workout: Pick<Workout, "steps">): number {
  let total = 0;
  for (const step of workout.steps) {
    total += Number.isFinite(step.durationS) ? Math.max(0, step.durationS) : 0;
  }
  return total;
}

export function durationBucketFor(totalDurationS: number): DurationBucketId {
  const seconds = Number.isFinite(totalDurationS) ? Math.max(0, totalDurationS) : 0;
  for (const bucket of DURATION_BUCKETS) {
    const aboveMin = bucket.minExclusiveS === null || seconds > bucket.minExclusiveS;
    const belowMax = bucket.maxInclusiveS === null || seconds <= bucket.maxInclusiveS;
    if (aboveMin && belowMax) return bucket.id;
  }
  return "60-plus";
}

export function workoutMatchesFilters(
  workout: Workout,
  filters: WorkoutFilters,
  ftpW: number = DEFAULT_RIDER_FTP_W,
): boolean {
  const meta = workoutClassification(workout);
  if (filters.category !== "all" && meta.category !== filters.category) return false;
  if (
    filters.difficulty !== "all" &&
    effectiveWorkoutDifficulty(workout, ftpW) !== filters.difficulty
  ) {
    return false;
  }
  if (filters.duration !== "all" && durationBucketFor(workoutDurationS(workout)) !== filters.duration) {
    return false;
  }
  return true;
}

export function filterWorkouts(
  workouts: readonly Workout[],
  filters: WorkoutFilters,
  ftpW: number = DEFAULT_RIDER_FTP_W,
): Workout[] {
  return workouts.filter((workout) => workoutMatchesFilters(workout, filters, ftpW));
}

// Per-difficulty facet counts at the rider's FTP for the current category and
// duration selection (the difficulty filter itself is ignored so riders can
// see how many workouts sit in each tier for the other active filters).
export function difficultyFacetCounts(
  workouts: readonly Workout[],
  filters: WorkoutFilters,
  ftpW: number = DEFAULT_RIDER_FTP_W,
): WorkoutDifficultyCounts {
  const counts: WorkoutDifficultyCounts = {};
  for (const difficulty of WORKOUT_DIFFICULTIES) counts[difficulty.id] = 0;
  for (const workout of workouts) {
    const meta = workoutClassification(workout);
    if (filters.category !== "all" && meta.category !== filters.category) continue;
    if (
      filters.duration !== "all" &&
      durationBucketFor(workoutDurationS(workout)) !== filters.duration
    ) {
      continue;
    }
    const difficulty = effectiveWorkoutDifficulty(workout, ftpW);
    counts[difficulty] = (counts[difficulty] ?? 0) + 1;
  }
  return counts;
}

export interface WorkoutGroup {
  category: WorkoutCategoryInfo;
  workouts: Workout[];
}

// Group workouts in catalog category order; empty groups are omitted. Original
// library order is preserved inside each group.
export function groupWorkouts(workouts: readonly Workout[]): WorkoutGroup[] {
  const buckets = new Map<number, Workout[]>();
  for (const workout of workouts) {
    const { category } = workoutClassification(workout);
    const list = buckets.get(category);
    if (list) list.push(workout);
    else buckets.set(category, [workout]);
  }
  const groups: WorkoutGroup[] = [];
  const known = new Set<number>();
  for (const info of WORKOUT_CATEGORIES) {
    known.add(info.id);
    const list = buckets.get(info.id);
    if (list && list.length > 0) groups.push({ category: info, workouts: list });
  }
  // Unknown ids normalize to General in the classification helper, so this is
  // only a lossless safety net.
  const rest: Workout[] = [];
  for (const [id, list] of buckets) {
    if (!known.has(id)) rest.push(...list);
  }
  if (rest.length > 0) {
    groups.push({ category: workoutCategoryInfo(undefined), workouts: rest });
  }
  return groups;
}

export function activeFilterCount(filters: WorkoutFilters): number {
  let count = 0;
  if (filters.category !== "all") count += 1;
  if (filters.difficulty !== "all") count += 1;
  if (filters.duration !== "all") count += 1;
  return count;
}

export interface FilteredWorkoutLibrary {
  filters: WorkoutFilters;
  groups: WorkoutGroup[];
  total: number;
  shown: number;
  activeFilters: number;
  /** Rider FTP used to compute effective difficulty labels/filters. */
  ftpW: number;
  /** Effective-difficulty facet counts for the current category/time filters. */
  difficultyCounts: WorkoutDifficultyCounts;
}

export function selectWorkoutLibrary(
  workouts: readonly Workout[],
  filters: WorkoutFilters,
  ftpW: number = DEFAULT_RIDER_FTP_W,
): FilteredWorkoutLibrary {
  const ftp = normalizeRiderFtpW(ftpW);
  const filtered = filterWorkouts(workouts, filters, ftp);
  return {
    filters,
    groups: groupWorkouts(filtered),
    total: workouts.length,
    shown: filtered.length,
    activeFilters: activeFilterCount(filters),
    ftpW: ftp,
    difficultyCounts: difficultyFacetCounts(workouts, filters, ftp),
  };
}

export function clearWorkoutFilters(): WorkoutFilters {
  return { ...DEFAULT_WORKOUT_FILTERS };
}
