import { describe, expect, it } from "vitest";
import {
  WORKOUT_CATEGORIES,
  WORKOUT_CATEGORY_BASE,
  WORKOUT_CATEGORY_CLIMB,
  WORKOUT_CATEGORY_GENERAL,
  WORKOUT_CATEGORY_MIXED,
  WORKOUT_CATEGORY_RECOVERY,
  WORKOUT_CATEGORY_SPRINT,
  WORKOUT_CATEGORY_SWEET_SPOT,
  WORKOUT_CATEGORY_THRESHOLD,
  WORKOUT_CATEGORY_WARMUP,
  WORKOUT_DIFFICULTY_EASY,
  WORKOUT_DIFFICULTY_EXTREME,
  WORKOUT_DIFFICULTY_HARD,
  WORKOUT_DIFFICULTY_MODERATE,
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
  type Workout,
  type WorkoutStep,
} from "@caferide/core";
import {
  DURATION_BUCKETS,
  activeFilterCount,
  clearWorkoutFilters,
  difficultyFacetCounts,
  durationBucketFor,
  durationBucketInfo,
  filterWorkouts,
  groupWorkouts,
  selectWorkoutLibrary,
  workoutDurationS,
  workoutMatchesFilters,
  type WorkoutFilters,
} from "../../src/screens/workouts/workout-filters";

function ergStep(durationS: number, powerW = 150): WorkoutStep {
  return {
    label: "Spin",
    durationS,
    mode: WORKOUT_STEP_MODE_ERG,
    startPowerW: powerW,
    endPowerW: powerW,
    startGradeCentiPct: 0,
    endGradeCentiPct: 0,
    targetCadenceRpm: 0,
  };
}

function simStep(durationS: number): WorkoutStep {
  return {
    label: "Climb",
    durationS,
    mode: WORKOUT_STEP_MODE_SIM,
    startPowerW: 0,
    endPowerW: 0,
    startGradeCentiPct: 300,
    endGradeCentiPct: 600,
    targetCadenceRpm: 0,
  };
}

function makeWorkout(
  id: string,
  durationS: number,
  meta: Partial<Workout> = {},
  steps?: WorkoutStep[],
): Workout {
  return {
    id,
    name: id,
    steps: steps ?? [ergStep(durationS)],
    ...meta,
  };
}

// Stored difficulty metadata is deliberately stale on several fixtures
// (sweet spot / long ride say Moderate) to prove filtering uses the
// FTP-aware effective difficulty computed from the targets instead.
const warmup = makeWorkout(
  "preset-warmup",
  300,
  { category: WORKOUT_CATEGORY_WARMUP, difficulty: WORKOUT_DIFFICULTY_EASY, description: "Short opener" },
  [ergStep(300, 100)],
);
const recovery = makeWorkout(
  "preset-recovery",
  1200,
  { category: WORKOUT_CATEGORY_RECOVERY, difficulty: WORKOUT_DIFFICULTY_EASY },
  [ergStep(1200, 100)],
);
const sweetSpot = makeWorkout(
  "preset-sweetspot",
  2520,
  { category: WORKOUT_CATEGORY_SWEET_SPOT, difficulty: WORKOUT_DIFFICULTY_MODERATE },
  [ergStep(2520, 175)],
);
const threshold = makeWorkout(
  "preset-threshold",
  1920,
  { category: WORKOUT_CATEGORY_THRESHOLD, difficulty: WORKOUT_DIFFICULTY_HARD },
  [ergStep(1920, 200)],
);
const anaerobic = makeWorkout(
  "preset-anaerobic",
  2400,
  { category: WORKOUT_CATEGORY_SPRINT, difficulty: WORKOUT_DIFFICULTY_EXTREME },
  [ergStep(2400, 350)],
);
const climb = makeWorkout(
  "preset-alpine-climb",
  3360,
  { category: WORKOUT_CATEGORY_CLIMB, difficulty: WORKOUT_DIFFICULTY_HARD },
  [simStep(3360)],
);
const mixed = makeWorkout(
  "preset-mixed-race",
  2250,
  { category: WORKOUT_CATEGORY_MIXED, difficulty: WORKOUT_DIFFICULTY_HARD },
  [ergStep(1000, 150), simStep(1250)],
);
const longRide = makeWorkout(
  "preset-long-ride",
  5400,
  { category: WORKOUT_CATEGORY_BASE, difficulty: WORKOUT_DIFFICULTY_MODERATE },
  [ergStep(5400, 150)],
);
// Legacy/custom workout with no classification metadata at all.
const legacy = makeWorkout("w1", 1800, {}, [ergStep(1800, 150)]);
// Invalid metadata falls back to General, but difficulty is still computed.
const invalidMeta = makeWorkout(
  "w2",
  600,
  { category: 999, difficulty: 999, description: "" },
  [ergStep(600, 150)],
);
// No timed steps: the only case where stored difficulty metadata is used.
const metadataOnly = makeWorkout(
  "w3",
  0,
  { category: WORKOUT_CATEGORY_GENERAL, difficulty: WORKOUT_DIFFICULTY_HARD },
  [],
);

const LIBRARY: Workout[] = [
  warmup,
  recovery,
  sweetSpot,
  threshold,
  anaerobic,
  climb,
  mixed,
  longRide,
  legacy,
  invalidMeta,
  metadataOnly,
];

function filters(patch: Partial<WorkoutFilters> = {}): WorkoutFilters {
  return { ...clearWorkoutFilters(), ...patch };
}

function ids(workouts: readonly Workout[]): string[] {
  return workouts.map((w) => w.id);
}

describe("workout duration buckets", () => {
  it("sums step durations and ignores non-positive/non-finite values", () => {
    expect(workoutDurationS({ steps: [ergStep(300), ergStep(600)] })).toBe(900);
    expect(workoutDurationS({ steps: [ergStep(0), ergStep(-50), ergStep(Number.NaN), ergStep(60)] })).toBe(60);
    expect(workoutDurationS({ steps: [] })).toBe(0);
  });

  it("classifies seconds into ≤20 / 20–40 / 40–60 / 60+ buckets at the edges", () => {
    expect(DURATION_BUCKETS.map((b) => b.id)).toEqual(["under-20", "20-40", "40-60", "60-plus"]);
    expect(DURATION_BUCKETS.map((b) => b.label)).toEqual([
      "≤ 20 min",
      "20–40 min",
      "40–60 min",
      "60+ min",
    ]);
    expect(durationBucketFor(0)).toBe("under-20");
    expect(durationBucketFor(20 * 60)).toBe("under-20");
    expect(durationBucketFor(20 * 60 + 1)).toBe("20-40");
    expect(durationBucketFor(40 * 60)).toBe("20-40");
    expect(durationBucketFor(40 * 60 + 1)).toBe("40-60");
    expect(durationBucketFor(60 * 60)).toBe("40-60");
    expect(durationBucketFor(60 * 60 + 1)).toBe("60-plus");
    expect(durationBucketFor(Number.NaN)).toBe("under-20");
    expect(durationBucketFor(-10)).toBe("under-20");
    expect(durationBucketInfo("60-plus").label).toBe("60+ min");
    // Unknown bucket ids fall back to the first bucket.
    expect(durationBucketInfo("nope" as never).id).toBe("under-20");
  });
});

describe("workout filtering", () => {
  it("returns everything for the default filters (All / All / Any length)", () => {
    const all = filters();
    expect(activeFilterCount(all)).toBe(0);
    expect(ids(filterWorkouts(LIBRARY, all))).toEqual(ids(LIBRARY));
    expect(LIBRARY.every((w) => workoutMatchesFilters(w, all))).toBe(true);
  });

  it("filters by category, effective difficulty (at default FTP 200 W) and duration independently and together", () => {
    expect(ids(filterWorkouts(LIBRARY, filters({ category: WORKOUT_CATEGORY_THRESHOLD })))).toEqual([
      "preset-threshold",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_EASY })))).toEqual([
      "preset-warmup",
      "preset-recovery",
      "w2",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_MODERATE })))).toEqual([
      "w1",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_HARD })))).toEqual([
      "preset-sweetspot",
      "preset-threshold",
      "preset-alpine-climb",
      "preset-mixed-race",
      "preset-long-ride",
      "w3",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_EXTREME })))).toEqual([
      "preset-anaerobic",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ duration: "under-20" })))).toEqual([
      "preset-warmup",
      "preset-recovery",
      "w2",
      "w3",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ duration: "20-40" })))).toEqual([
      "preset-threshold",
      "preset-anaerobic",
      "preset-mixed-race",
      "w1",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ duration: "40-60" })))).toEqual([
      "preset-sweetspot",
      "preset-alpine-climb",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ duration: "60-plus" })))).toEqual([
      "preset-long-ride",
    ]);

    // Category + difficulty + duration combined.
    const combined = filters({
      category: WORKOUT_CATEGORY_SPRINT,
      difficulty: WORKOUT_DIFFICULTY_EXTREME,
      duration: "20-40",
    });
    expect(ids(filterWorkouts(LIBRARY, combined))).toEqual(["preset-anaerobic"]);
    expect(activeFilterCount(combined)).toBe(3);

    // Combined filters with no match return an empty list.
    expect(
      filterWorkouts(
        LIBRARY,
        filters({ category: WORKOUT_CATEGORY_MIXED, difficulty: WORKOUT_DIFFICULTY_EASY }),
      ),
    ).toEqual([]);
  });

  it("re-rates difficulty labels and filters when the rider FTP changes", () => {
    // Higher FTP (250 W): the same fixed-watt sessions feel easier.
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_EASY }), 250))).toEqual([
      "preset-warmup",
      "preset-recovery",
      "w2",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_MODERATE }), 250))).toEqual([
      "preset-sweetspot",
      "preset-threshold",
      "w1",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_HARD }), 250))).toEqual([
      "preset-alpine-climb",
      "preset-mixed-race",
      "preset-long-ride",
      "w3",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_EXTREME }), 250))).toEqual([
      "preset-anaerobic",
    ]);

    // Lower FTP (150 W): sweet spot / threshold / long ride become Extreme.
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_EASY }), 150))).toEqual([
      "preset-warmup",
      "preset-recovery",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_MODERATE }), 150))).toEqual([
      "w2",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_HARD }), 150))).toEqual([
      "preset-alpine-climb",
      "preset-mixed-race",
      "w1",
      "w3",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_EXTREME }), 150))).toEqual([
      "preset-sweetspot",
      "preset-threshold",
      "preset-anaerobic",
      "preset-long-ride",
    ]);

    // Out-of-range/non-finite FTP falls back to the preference clamp/default.
    expect(workoutMatchesFilters(sweetSpot, filters({ difficulty: WORKOUT_DIFFICULTY_EXTREME }), 10)).toBe(
      true,
    );
    expect(workoutMatchesFilters(sweetSpot, filters({ difficulty: WORKOUT_DIFFICULTY_EXTREME }), Number.NaN)).toBe(
      false,
    );
  });

  it("uses computed difficulty for legacy/invalid metadata and stored difficulty only as a no-step fallback", () => {
    for (const w of [legacy, invalidMeta, metadataOnly]) {
      expect(workoutMatchesFilters(w, filters({ category: WORKOUT_CATEGORY_GENERAL }))).toBe(true);
      expect(workoutMatchesFilters(w, filters({ category: WORKOUT_CATEGORY_THRESHOLD }))).toBe(false);
    }
    // Legacy/invalid metadata no longer forces Moderate: steps decide.
    expect(workoutMatchesFilters(legacy, filters({ difficulty: WORKOUT_DIFFICULTY_MODERATE }))).toBe(true);
    expect(workoutMatchesFilters(invalidMeta, filters({ difficulty: WORKOUT_DIFFICULTY_EASY }))).toBe(true);
    expect(workoutMatchesFilters(invalidMeta, filters({ difficulty: WORKOUT_DIFFICULTY_MODERATE }))).toBe(false);
    // No timed steps -> saved Hard metadata is the safe fallback.
    expect(workoutMatchesFilters(metadataOnly, filters({ difficulty: WORKOUT_DIFFICULTY_HARD }))).toBe(true);
    expect(workoutMatchesFilters(metadataOnly, filters({ difficulty: WORKOUT_DIFFICULTY_MODERATE }))).toBe(false);
    expect(
      ids(filterWorkouts(LIBRARY, filters({ category: WORKOUT_CATEGORY_GENERAL }))),
    ).toEqual(["w1", "w2", "w3"]);
  });
});

describe("difficulty facets", () => {
  it("counts effective difficulty across the library at the rider FTP", () => {
    expect(difficultyFacetCounts(LIBRARY, filters(), 200)).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 3,
      [WORKOUT_DIFFICULTY_MODERATE]: 1,
      [WORKOUT_DIFFICULTY_HARD]: 6,
      [WORKOUT_DIFFICULTY_EXTREME]: 1,
    });
    expect(difficultyFacetCounts(LIBRARY, filters(), 250)).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 3,
      [WORKOUT_DIFFICULTY_MODERATE]: 3,
      [WORKOUT_DIFFICULTY_HARD]: 4,
      [WORKOUT_DIFFICULTY_EXTREME]: 1,
    });
    expect(difficultyFacetCounts(LIBRARY, filters(), 150)).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 2,
      [WORKOUT_DIFFICULTY_MODERATE]: 1,
      [WORKOUT_DIFFICULTY_HARD]: 4,
      [WORKOUT_DIFFICULTY_EXTREME]: 4,
    });
  });

  it("respects category and duration filters but ignores the active difficulty chip", () => {
    expect(
      difficultyFacetCounts(LIBRARY, filters({ category: WORKOUT_CATEGORY_BASE }), 200),
    ).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 0,
      [WORKOUT_DIFFICULTY_MODERATE]: 0,
      [WORKOUT_DIFFICULTY_HARD]: 1,
      [WORKOUT_DIFFICULTY_EXTREME]: 0,
    });
    expect(difficultyFacetCounts(LIBRARY, filters({ duration: "under-20" }), 200)).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 3,
      [WORKOUT_DIFFICULTY_MODERATE]: 0,
      [WORKOUT_DIFFICULTY_HARD]: 1,
      [WORKOUT_DIFFICULTY_EXTREME]: 0,
    });
    expect(
      difficultyFacetCounts(
        LIBRARY,
        filters({ difficulty: WORKOUT_DIFFICULTY_EXTREME, category: WORKOUT_CATEGORY_SPRINT }),
        200,
      ),
    ).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 0,
      [WORKOUT_DIFFICULTY_MODERATE]: 0,
      [WORKOUT_DIFFICULTY_HARD]: 0,
      [WORKOUT_DIFFICULTY_EXTREME]: 1,
    });
  });
});

describe("workout grouping and library selection", () => {
  it("groups by category in catalog order, omitting empty groups", () => {
    const groups = groupWorkouts(LIBRARY);
    expect(groups.map((g) => g.category.key)).toEqual([
      "base",
      "recovery",
      "sweet-spot",
      "threshold",
      "sprint",
      "climb",
      "mixed",
      "warmup",
      "general",
    ]);
    expect(groups.map((g) => g.workouts.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 3]);
    // General is last and holds the legacy workouts in library order.
    expect(ids(groups[groups.length - 1].workouts)).toEqual(["w1", "w2", "w3"]);
    expect(groups[0].workouts[0].id).toBe("preset-long-ride");
    // Category metadata matches the core catalog labels.
    expect(groups.map((g) => g.category.id)).toEqual(
      WORKOUT_CATEGORIES.map((c) => c.id).filter((id) =>
        groups.some((g) => g.category.id === id),
      ),
    );
  });

  it("groups only the filtered workouts when a category is selected", () => {
    const groups = groupWorkouts(
      filterWorkouts(LIBRARY, filters({ category: WORKOUT_CATEGORY_THRESHOLD })),
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].category.id).toBe(WORKOUT_CATEGORY_THRESHOLD);
    expect(ids(groups[0].workouts)).toEqual(["preset-threshold"]);
    expect(groupWorkouts([])).toEqual([]);
  });

  it("selectWorkoutLibrary reports totals, shown count, FTP, facet counts and active filters", () => {
    const result = selectWorkoutLibrary(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_HARD }));
    expect(result.total).toBe(11);
    expect(result.shown).toBe(6);
    expect(result.activeFilters).toBe(1);
    expect(result.ftpW).toBe(200);
    expect(result.difficultyCounts[WORKOUT_DIFFICULTY_HARD]).toBe(6);
    expect(result.groups.map((g) => g.category.key)).toEqual([
      "base",
      "sweet-spot",
      "threshold",
      "climb",
      "mixed",
      "general",
    ]);
    expect(result.groups.flatMap((g) => ids(g.workouts))).toEqual([
      "preset-long-ride",
      "preset-sweetspot",
      "preset-threshold",
      "preset-alpine-climb",
      "preset-mixed-race",
      "w3",
    ]);

    // Same filter at a higher FTP re-groups the softened sessions.
    const higher = selectWorkoutLibrary(
      LIBRARY,
      filters({ difficulty: WORKOUT_DIFFICULTY_HARD }),
      250,
    );
    expect(higher.ftpW).toBe(250);
    expect(higher.shown).toBe(4);
    expect(higher.groups.map((g) => g.category.key)).toEqual(["base", "climb", "mixed", "general"]);
    expect(higher.groups.flatMap((g) => ids(g.workouts))).toEqual([
      "preset-long-ride",
      "preset-alpine-climb",
      "preset-mixed-race",
      "w3",
    ]);

    // Lower FTP promotes more sessions to Extreme.
    const lower = selectWorkoutLibrary(
      LIBRARY,
      filters({ difficulty: WORKOUT_DIFFICULTY_EXTREME }),
      150,
    );
    expect(lower.shown).toBe(4);
    expect(lower.groups.map((g) => g.category.key)).toEqual([
      "base",
      "sweet-spot",
      "threshold",
      "sprint",
    ]);
    expect(lower.groups.flatMap((g) => ids(g.workouts))).toEqual([
      "preset-long-ride",
      "preset-sweetspot",
      "preset-threshold",
      "preset-anaerobic",
    ]);

    // FTP is clamped to the rider-preference bounds (50–600 W).
    expect(selectWorkoutLibrary(LIBRARY, filters(), 1000).ftpW).toBe(600);
    expect(selectWorkoutLibrary(LIBRARY, filters(), Number.NaN).ftpW).toBe(200);

    const none = selectWorkoutLibrary(
      LIBRARY,
      filters({ category: WORKOUT_CATEGORY_CLIMB, difficulty: WORKOUT_DIFFICULTY_EASY }),
    );
    expect(none.shown).toBe(0);
    expect(none.groups).toEqual([]);
    expect(none.activeFilters).toBe(2);

    const reset = clearWorkoutFilters();
    expect(reset).toEqual({ category: "all", difficulty: "all", duration: "all" });
    expect(activeFilterCount(reset)).toBe(0);
    // clearWorkoutFilters returns a fresh object each call.
    expect(clearWorkoutFilters()).not.toBe(reset);
  });
});
