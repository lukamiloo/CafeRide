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
  durationBucketFor,
  durationBucketInfo,
  filterWorkouts,
  groupWorkouts,
  selectWorkoutLibrary,
  workoutDurationS,
  workoutMatchesFilters,
  type WorkoutFilters,
} from "../../src/screens/workouts/workout-filters";

function ergStep(durationS: number): WorkoutStep {
  return {
    label: "Spin",
    durationS,
    mode: WORKOUT_STEP_MODE_ERG,
    startPowerW: 150,
    endPowerW: 150,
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
  steps: WorkoutStep[] = [ergStep(durationS)],
): Workout {
  return { id, name: id, steps, ...meta };
}

const warmup = makeWorkout("preset-warmup", 300, {
  category: WORKOUT_CATEGORY_WARMUP,
  difficulty: WORKOUT_DIFFICULTY_EASY,
  description: "Short opener",
});
const recovery = makeWorkout("preset-recovery", 1200, {
  category: WORKOUT_CATEGORY_RECOVERY,
  difficulty: WORKOUT_DIFFICULTY_EASY,
});
const sweetSpot = makeWorkout("preset-sweetspot", 2520, {
  category: WORKOUT_CATEGORY_SWEET_SPOT,
  difficulty: WORKOUT_DIFFICULTY_MODERATE,
});
const threshold = makeWorkout("preset-threshold", 1920, {
  category: WORKOUT_CATEGORY_THRESHOLD,
  difficulty: WORKOUT_DIFFICULTY_HARD,
});
const anaerobic = makeWorkout("preset-anaerobic", 2400, {
  category: WORKOUT_CATEGORY_SPRINT,
  difficulty: WORKOUT_DIFFICULTY_EXTREME,
});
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
  [ergStep(1000), simStep(1250)],
);
const longRide = makeWorkout("preset-long-ride", 5400, {
  category: WORKOUT_CATEGORY_BASE,
  difficulty: WORKOUT_DIFFICULTY_MODERATE,
});
// Legacy/custom workout with no classification metadata at all.
const legacy = makeWorkout("w1", 1800);
const invalidMeta = makeWorkout("w2", 600, {
  category: 999,
  difficulty: 999,
  description: "",
});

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

  it("filters by category, difficulty and duration independently and together", () => {
    expect(ids(filterWorkouts(LIBRARY, filters({ category: WORKOUT_CATEGORY_THRESHOLD })))).toEqual([
      "preset-threshold",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_EASY })))).toEqual([
      "preset-warmup",
      "preset-recovery",
    ]);
    expect(ids(filterWorkouts(LIBRARY, filters({ duration: "under-20" })))).toEqual([
      "preset-warmup",
      "preset-recovery",
      "w2",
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

  it("treats legacy/missing and invalid metadata as General + Moderate + no description", () => {
    for (const w of [legacy, invalidMeta]) {
      expect(workoutMatchesFilters(w, filters({ category: WORKOUT_CATEGORY_GENERAL }))).toBe(true);
      expect(workoutMatchesFilters(w, filters({ difficulty: WORKOUT_DIFFICULTY_MODERATE }))).toBe(true);
      expect(workoutMatchesFilters(w, filters({ category: WORKOUT_CATEGORY_THRESHOLD }))).toBe(false);
      expect(workoutMatchesFilters(w, filters({ difficulty: WORKOUT_DIFFICULTY_HARD }))).toBe(false);
    }
    expect(
      ids(filterWorkouts(LIBRARY, filters({ category: WORKOUT_CATEGORY_GENERAL }))),
    ).toEqual(["w1", "w2"]);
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
    expect(groups.map((g) => g.workouts.length)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 2]);
    // General is last and holds the legacy workouts in library order.
    expect(ids(groups[groups.length - 1].workouts)).toEqual(["w1", "w2"]);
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

  it("selectWorkoutLibrary reports totals, shown count and active filters", () => {
    const result = selectWorkoutLibrary(LIBRARY, filters({ difficulty: WORKOUT_DIFFICULTY_HARD }));
    expect(result.total).toBe(10);
    expect(result.shown).toBe(3);
    expect(result.activeFilters).toBe(1);
    expect(result.groups.map((g) => g.category.key)).toEqual(["threshold", "climb", "mixed"]);
    expect(result.groups.flatMap((g) => ids(g.workouts))).toEqual([
      "preset-threshold",
      "preset-alpine-climb",
      "preset-mixed-race",
    ]);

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
