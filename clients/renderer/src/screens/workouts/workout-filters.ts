// Pure filtering, duration-bucketing and category-grouping for the Workouts
// library. DOM-free so the screen and unit tests share exactly the same rules.
// Difficulty matching always uses the FTP-aware effective difficulty, never
// the stored difficulty metadata directly.
import {
  DEFAULT_RIDER_FTP_W,
  WORKOUT_CATEGORIES,
  WORKOUT_DIFFICULTIES,
  WORKOUT_SUBCATEGORIES,
  effectiveWorkoutDifficulty,
  normalizeRiderFtpW,
  workoutCategoryInfo,
  workoutClassification,
  workoutSubcategory,
  type Workout,
  type WorkoutCategoryInfo,
  type WorkoutSubcategoryInfo,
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

export interface WorkoutSubgroup {
  subcategory: WorkoutSubcategoryInfo;
  workouts: Workout[];
}

export interface WorkoutGroup {
  category: WorkoutCategoryInfo;
  /** Flattened workouts in this category, in original library order. */
  workouts: Workout[];
  /** Ordered non-empty subcategory sections (derived from workoutSubcategory). */
  subgroups: WorkoutSubgroup[];
}

const SUBCATEGORY_ORDER = new Map(WORKOUT_SUBCATEGORIES.map((s, index) => [s.id, index]));

// Group workouts into subcategory sections in catalog order; empty sections
// are omitted and original library order is preserved inside each section.
export function groupWorkoutsBySubcategory(
  workouts: readonly Workout[],
): WorkoutSubgroup[] {
  const buckets = new Map<string, WorkoutSubgroup>();
  for (const workout of workouts) {
    const subcategory = workoutSubcategory(workout);
    const existing = buckets.get(subcategory.id);
    if (existing) existing.workouts.push(workout);
    else buckets.set(subcategory.id, { subcategory, workouts: [workout] });
  }
  return [...buckets.values()].sort((a, b) => {
    const orderA = SUBCATEGORY_ORDER.get(a.subcategory.id) ?? Number.MAX_SAFE_INTEGER;
    const orderB = SUBCATEGORY_ORDER.get(b.subcategory.id) ?? Number.MAX_SAFE_INTEGER;
    return orderA - orderB;
  });
}

// Group workouts in catalog category order; empty groups are omitted. Original
// library order is preserved inside each group and its subcategory sections.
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
  const makeGroup = (category: WorkoutCategoryInfo, list: Workout[]): WorkoutGroup => ({
    category,
    workouts: list,
    subgroups: groupWorkoutsBySubcategory(list),
  });
  for (const info of WORKOUT_CATEGORIES) {
    known.add(info.id);
    const list = buckets.get(info.id);
    if (list && list.length > 0) groups.push(makeGroup(info, list));
  }
  // Unknown ids normalize to General in the classification helper, so this is
  // only a lossless safety net.
  const rest: Workout[] = [];
  for (const [id, list] of buckets) {
    if (!known.has(id)) rest.push(...list);
  }
  if (rest.length > 0) {
    groups.push(makeGroup(workoutCategoryInfo(undefined), rest));
  }
  return groups;
}

// ---- Per-section list-mode expand/collapse state (pure, DOM-free) ---------

// Toggle one subcategory section's detailed list mode, returning a fresh set so
// callers can keep state immutable across re-renders.
export function toggleExpandedSection(
  expanded: ReadonlySet<string>,
  subcategoryId: string,
): Set<string> {
  const next = new Set(expanded);
  if (next.has(subcategoryId)) next.delete(subcategoryId);
  else next.add(subcategoryId);
  return next;
}

// Drop expanded ids whose section is no longer visible after filtering (or is
// gone from the library); visible expanded sections stay open.
export function pruneExpandedSections(
  expanded: ReadonlySet<string>,
  groups: readonly WorkoutGroup[],
): Set<string> {
  const visible = new Set<string>();
  for (const group of groups) {
    for (const subgroup of group.subgroups) visible.add(subgroup.subcategory.id);
  }
  const next = new Set<string>();
  for (const id of expanded) {
    if (visible.has(id)) next.add(id);
  }
  return next;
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
