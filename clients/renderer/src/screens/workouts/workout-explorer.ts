// Pure split-pane Explorer state for the Workouts library: live search,
// category/section overview with sidebar counts, selection fallback and
// difficulty option facets. DOM-free so the screen and unit tests share
// exactly the same rules.
//
// Selection model: state stores one section id (its category comes from the
// taxonomy). An explicit selection always wins while its section still has
// matching workouts. When search/filter changes empty the selected section, the
// explorer first tries another matching section in the same category, then the
// first matching category/section in catalog order. When nothing matches at
// all the selection stays put and the main pane shows the empty state.
import {
  DEFAULT_RIDER_FTP_W,
  WORKOUT_CATEGORIES,
  WORKOUT_SUBCATEGORIES,
  effectiveWorkoutDifficulty,
  isPresetWorkout,
  isSimStep,
  normalizeRiderFtpW,
  workoutCategoryInfo,
  workoutClassification,
  workoutDifficultyInfo,
  workoutSubcategory,
  type Workout,
  type WorkoutCategoryInfo,
  type WorkoutSubcategoryInfo,
} from "@caferide/core";
import { formatClock } from "../../app/format";
import {
  activeFilterCount,
  clearWorkoutFilters,
  difficultyFacetCounts,
  durationBucketFor,
  workoutDurationS,
  workoutMatchesFilters,
  type WorkoutDifficultyCounts,
  type WorkoutFilters,
} from "./workout-filters";

/** Initial view mirrors the approved Option B mockup: Sweet Spot / Classic Blocks. */
export const DEFAULT_EXPLORER_SECTION_ID = "sweet-spot-classic";

export interface WorkoutExplorerState {
  /** Raw search text (tokenized case-insensitively when matching). */
  query: string;
  /** Selected section (subcategory) id; its category is derived from taxonomy. */
  sectionId: string;
  /** Sidebar Difficulty / Time refinement selects. */
  filters: WorkoutFilters;
}

export function createDefaultExplorerState(): WorkoutExplorerState {
  return {
    query: "",
    sectionId: defaultExplorerSectionId(),
    filters: clearWorkoutFilters(),
  };
}

function defaultExplorerSectionId(): string {
  const known = WORKOUT_SUBCATEGORIES.some((s) => s.id === DEFAULT_EXPLORER_SECTION_ID);
  return known ? DEFAULT_EXPLORER_SECTION_ID : WORKOUT_SUBCATEGORIES[0].id;
}

// ---- Search -----------------------------------------------------------------

// Lowercase alphanumeric word tokens (Unicode letters/digits). Punctuation and
// separators are ignored, so "Over-Under", "40/20" and "ERG+SIM" tokenize
// cleanly. Every query token must prefix-match at least one word in the
// workout's search document (AND semantics), which keeps short queries such as
// "sweet over" or "sprint" predictable.
export function searchTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((token) => token.length > 0);
}

function workoutSearchWords(workout: Workout, ftpW: number): string[] {
  const meta = workoutClassification(workout);
  const category = workoutCategoryInfo(meta.category);
  const section = workoutSubcategory(workout);
  const difficulty = workoutDifficultyInfo(effectiveWorkoutDifficulty(workout, ftpW));
  const parts: string[] = [
    typeof workout.name === "string" ? workout.name : "",
    typeof workout.id === "string" ? workout.id : "",
    meta.description,
    category.label,
    section.label,
    difficulty.label,
    isPresetWorkout(workout) ? "preset" : "custom",
    formatClock(workoutDurationS(workout)),
  ];
  let hasErg = false;
  let hasSim = false;
  const steps = Array.isArray(workout.steps) ? workout.steps : [];
  for (const step of steps) {
    if (!(Number.isFinite(step.durationS) && step.durationS > 0)) continue;
    if (isSimStep(step)) hasSim = true;
    else hasErg = true;
  }
  if (hasErg) parts.push("erg");
  if (hasSim) parts.push("sim");
  if (hasErg && hasSim) parts.push("mixed");
  return searchTokens(parts.join(" "));
}

// Case-insensitive token-prefix search over the workout's name, focus
// description, category/section labels, effective difficulty label,
// preset/custom tag, id (so "sweetspot" finds "Sweet Spot"), duration clock
// and ERG/SIM mode words.
export function workoutMatchesSearch(
  workout: Workout,
  query: string,
  ftpW: number = DEFAULT_RIDER_FTP_W,
): boolean {
  const tokens = searchTokens(query);
  if (tokens.length === 0) return true;
  const words = workoutSearchWords(workout, normalizeRiderFtpW(ftpW));
  return tokens.every((token) => words.some((word) => word.startsWith(token)));
}

// ---- Overview & selection ---------------------------------------------------

export interface WorkoutExplorerSection {
  subcategory: WorkoutSubcategoryInfo;
  /** Matching workouts in this section, in original library order. */
  workouts: Workout[];
  count: number;
}

export interface WorkoutExplorerCategory {
  category: WorkoutCategoryInfo;
  /** Every section for this category in catalog order (including empty ones). */
  sections: WorkoutExplorerSection[];
  /** Matching workouts across all sections, in original library order. */
  workouts: Workout[];
  count: number;
}

export interface WorkoutExplorerView {
  /** Effective state after selection fallback (sectionId may differ from input). */
  state: WorkoutExplorerState;
  /** All categories in catalog order, always present even with zero matches. */
  categories: WorkoutExplorerCategory[];
  /** Resolved active category (header + sidebar highlight). */
  category: WorkoutExplorerCategory;
  /** Resolved active section (at most one per category). */
  section: WorkoutExplorerSection;
  /** Matching workouts in the resolved section: what the main pane lists. */
  workouts: Workout[];
  /** Total saved workouts in the library. */
  total: number;
  /** Matching workouts across the whole library (search + difficulty + time). */
  shown: number;
  /** Number of active refinement filters (difficulty + time, excludes search). */
  activeFilters: number;
  /** True when the query contains at least one search token. */
  hasQuery: boolean;
  /** Per-tier option counts after search + time, ignoring active difficulty. */
  difficultyCounts: WorkoutDifficultyCounts;
  /** Workouts matching search + time at any difficulty ("All" option label). */
  difficultyAllCount: number;
  /** Clamped rider FTP used for effective difficulty labels/counts. */
  ftpW: number;
}

export function selectWorkoutExplorer(
  workouts: readonly Workout[],
  state: WorkoutExplorerState,
  ftpW: number = DEFAULT_RIDER_FTP_W,
): WorkoutExplorerView {
  const ftp = normalizeRiderFtpW(ftpW);
  const { query, filters } = state;

  // Bucket matching workouts into their sections and categories in one pass.
  // Iterating the library in order preserves library order inside each bucket.
  const matchedBySection = new Map<string, Workout[]>();
  for (const section of WORKOUT_SUBCATEGORIES) matchedBySection.set(section.id, []);
  const matchedByCategory = new Map<number, Workout[]>();
  for (const category of WORKOUT_CATEGORIES) matchedByCategory.set(category.id, []);
  const searchMatched: Workout[] = [];

  for (const workout of workouts) {
    if (!workoutMatchesSearch(workout, query, ftp)) continue;
    searchMatched.push(workout);
    if (!workoutMatchesFilters(workout, filters, ftp)) continue;
    const categoryId = workoutClassification(workout).category;
    const sectionId = workoutSubcategory(workout).id;
    const sectionList = matchedBySection.get(sectionId);
    if (sectionList) sectionList.push(workout);
    const categoryList = matchedByCategory.get(categoryId);
    if (categoryList) categoryList.push(workout);
  }

  const categories: WorkoutExplorerCategory[] = WORKOUT_CATEGORIES.map((category) => {
    const sections: WorkoutExplorerSection[] = WORKOUT_SUBCATEGORIES.filter(
      (section) => section.category === category.id,
    ).map((subcategory) => {
      const list = matchedBySection.get(subcategory.id) ?? [];
      return { subcategory, workouts: list, count: list.length };
    });
    const list = matchedByCategory.get(category.id) ?? [];
    return { category, sections, workouts: list, count: list.length };
  });

  const shown = categories.reduce((sum, category) => sum + category.count, 0);

  interface Located {
    category: WorkoutExplorerCategory;
    section: WorkoutExplorerSection;
  }
  const locate = (sectionId: string): Located | null => {
    for (const category of categories) {
      const section = category.sections.find(
        (candidate) => candidate.subcategory.id === sectionId,
      );
      if (section) return { category, section };
    }
    return null;
  };
  const firstNonEmptySection = (
    category: WorkoutExplorerCategory,
  ): WorkoutExplorerSection | undefined =>
    category.sections.find((section) => section.count > 0);
  const firstMatching = (): Located | null => {
    for (const category of categories) {
      const section = firstNonEmptySection(category);
      if (section) return { category, section };
    }
    return null;
  };
  const firstAvailable = (): Located => {
    for (const category of categories) {
      const section = category.sections[0];
      if (section) return { category, section };
    }
    // Unreachable with the shipped taxonomy (every category has a section).
    return {
      category: categories[0],
      section: { subcategory: WORKOUT_SUBCATEGORIES[0], workouts: [], count: 0 },
    };
  };

  const requestedId = WORKOUT_SUBCATEGORIES.some((section) => section.id === state.sectionId)
    ? state.sectionId
    : defaultExplorerSectionId();
  let selected: Located =
    locate(requestedId) ?? firstMatching() ?? locate(defaultExplorerSectionId()) ?? firstAvailable();

  // Empty selection: stay inside the current category when a sibling section
  // still matches, otherwise jump to the first matching category/section in
  // catalog order. With zero matches everywhere the selection stays put so the
  // rider sees the empty state for the category they were browsing.
  if (shown > 0 && selected.section.count === 0) {
    const sibling = firstNonEmptySection(selected.category);
    selected = sibling
      ? { category: selected.category, section: sibling }
      : firstMatching() ?? selected;
  }

  const effectiveState: WorkoutExplorerState = {
    query,
    sectionId: selected.section.subcategory.id,
    filters,
  };

  // Difficulty options: respect search + time but ignore the active difficulty
  // so every tier stays visible with a live count.
  const difficultyCounts = difficultyFacetCounts(searchMatched, filters, ftp);
  let difficultyAllCount = 0;
  for (const workout of searchMatched) {
    if (
      filters.duration === "all" ||
      durationBucketFor(workoutDurationS(workout)) === filters.duration
    ) {
      difficultyAllCount += 1;
    }
  }

  return {
    state: effectiveState,
    categories,
    category: selected.category,
    section: selected.section,
    workouts: selected.section.workouts,
    total: workouts.length,
    shown,
    activeFilters: activeFilterCount(filters),
    hasQuery: searchTokens(query).length > 0,
    difficultyCounts,
    difficultyAllCount,
    ftpW: ftp,
  };
}
