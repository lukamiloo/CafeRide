import { describe, expect, it } from "vitest";
import {
  PRESET_SUBCATEGORY_IDS,
  WORKOUT_CATEGORIES,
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
  WORKOUT_SUBCATEGORIES,
  subcategoriesForCategory,
  subcategoryInfo,
  workoutClassification,
  workoutSubcategory,
  type Workout,
  type WorkoutStep,
} from "@caferide/core";
import {
  clearWorkoutFilters,
  groupWorkouts,
  groupWorkoutsBySubcategory,
  pruneExpandedSections,
  selectWorkoutLibrary,
  toggleExpandedSection,
  type WorkoutFilters,
} from "../../src/screens/workouts/workout-filters";

function ergStep(durationS: number, powerW = 150, cadence = 0): WorkoutStep {
  return {
    label: "ERG",
    durationS,
    mode: WORKOUT_STEP_MODE_ERG,
    startPowerW: powerW,
    endPowerW: powerW,
    startGradeCentiPct: 0,
    endGradeCentiPct: 0,
    targetCadenceRpm: cadence,
  };
}

function ergRamp(durationS: number, startPowerW: number, endPowerW: number): WorkoutStep {
  return { ...ergStep(durationS, startPowerW), endPowerW };
}

function simStep(
  durationS: number,
  startGradeCentiPct: number,
  endGradeCentiPct = startGradeCentiPct,
): WorkoutStep {
  return {
    label: "SIM",
    durationS,
    mode: WORKOUT_STEP_MODE_SIM,
    startPowerW: 0,
    endPowerW: 0,
    startGradeCentiPct,
    endGradeCentiPct,
    targetCadenceRpm: 0,
  };
}

interface PresetFixture {
  id: string;
  category: number;
  /** Expected subcategory id and label. */
  subcategory: string;
}

// Mirrors the 33 built-in presets in server/src/workout_store.cpp (seed v3).
const PRESET_FIXTURES: readonly PresetFixture[] = [
  { id: "preset-warmup", category: WORKOUT_CATEGORY_WARMUP, subcategory: "warmup-warmups" },
  { id: "preset-opener", category: WORKOUT_CATEGORY_WARMUP, subcategory: "warmup-openers" },

  { id: "preset-recovery", category: WORKOUT_CATEGORY_RECOVERY, subcategory: "recovery-easy-spin" },
  {
    id: "preset-recovery-spin-10",
    category: WORKOUT_CATEGORY_RECOVERY,
    subcategory: "recovery-flush",
  },

  { id: "preset-endurance", category: WORKOUT_CATEGORY_BASE, subcategory: "base-endurance" },
  { id: "preset-long-ride", category: WORKOUT_CATEGORY_BASE, subcategory: "base-long-ride" },
  { id: "preset-cadence-drills", category: WORKOUT_CATEGORY_BASE, subcategory: "base-cadence" },
  {
    id: "preset-progressive-long-ride",
    category: WORKOUT_CATEGORY_BASE,
    subcategory: "base-long-ride",
  },

  { id: "preset-tempo", category: WORKOUT_CATEGORY_TEMPO, subcategory: "tempo-steady" },
  { id: "preset-tempo-surges", category: WORKOUT_CATEGORY_TEMPO, subcategory: "tempo-surges" },

  {
    id: "preset-sweetspot",
    category: WORKOUT_CATEGORY_SWEET_SPOT,
    subcategory: "sweet-spot-classic",
  },
  {
    id: "preset-sweetspot-2x15",
    category: WORKOUT_CATEGORY_SWEET_SPOT,
    subcategory: "sweet-spot-classic",
  },
  {
    id: "preset-sweetspot-overunders",
    category: WORKOUT_CATEGORY_SWEET_SPOT,
    subcategory: "sweet-spot-over-under",
  },
  {
    id: "preset-sweetspot-staircase",
    category: WORKOUT_CATEGORY_SWEET_SPOT,
    subcategory: "sweet-spot-staircase",
  },

  {
    id: "preset-threshold",
    category: WORKOUT_CATEGORY_THRESHOLD,
    subcategory: "threshold-classic",
  },
  {
    id: "preset-overunders",
    category: WORKOUT_CATEGORY_THRESHOLD,
    subcategory: "threshold-over-under",
  },
  {
    id: "preset-ftp-builder",
    category: WORKOUT_CATEGORY_THRESHOLD,
    subcategory: "threshold-classic",
  },
  {
    id: "preset-threshold-2x20",
    category: WORKOUT_CATEGORY_THRESHOLD,
    subcategory: "threshold-classic",
  },
  {
    id: "preset-threshold-ramps",
    category: WORKOUT_CATEGORY_THRESHOLD,
    subcategory: "threshold-ramps",
  },

  { id: "preset-vo2-short", category: WORKOUT_CATEGORY_VO2_MAX, subcategory: "vo2-micro" },
  { id: "preset-vo2-long", category: WORKOUT_CATEGORY_VO2_MAX, subcategory: "vo2-classic" },
  { id: "preset-vo2-4x4", category: WORKOUT_CATEGORY_VO2_MAX, subcategory: "vo2-classic" },
  { id: "preset-vo2-40-20", category: WORKOUT_CATEGORY_VO2_MAX, subcategory: "vo2-micro" },

  { id: "preset-sprint", category: WORKOUT_CATEGORY_SPRINT, subcategory: "sprint-neuromuscular" },
  { id: "preset-anaerobic", category: WORKOUT_CATEGORY_SPRINT, subcategory: "sprint-anaerobic" },
  {
    id: "preset-neuro-sprints",
    category: WORKOUT_CATEGORY_SPRINT,
    subcategory: "sprint-neuromuscular",
  },
  { id: "preset-microbursts", category: WORKOUT_CATEGORY_SPRINT, subcategory: "sprint-microbursts" },

  { id: "preset-rolling-hills", category: WORKOUT_CATEGORY_CLIMB, subcategory: "climb-rolling-hills" },
  { id: "preset-alpine-climb", category: WORKOUT_CATEGORY_CLIMB, subcategory: "climb-summit" },
  { id: "preset-hill-repeats", category: WORKOUT_CATEGORY_CLIMB, subcategory: "climb-hill-repeats" },
  { id: "preset-mountain-updown", category: WORKOUT_CATEGORY_CLIMB, subcategory: "climb-summit" },
  {
    id: "preset-low-cadence-grind",
    category: WORKOUT_CATEGORY_CLIMB,
    subcategory: "climb-mixed",
  },

  { id: "preset-mixed-race", category: WORKOUT_CATEGORY_MIXED, subcategory: "mixed-race-sim" },
];

function presetWorkout(fixture: PresetFixture): Workout {
  return {
    id: fixture.id,
    name: fixture.id,
    category: fixture.category,
    difficulty: WORKOUT_DIFFICULTY_MODERATE,
    steps: [ergStep(600, 150)],
  };
}

const PRESET_LIBRARY: Workout[] = PRESET_FIXTURES.map(presetWorkout);

function customWorkout(
  id: string,
  category: number | undefined,
  steps: WorkoutStep[],
): Workout {
  return {
    id,
    name: id,
    category,
    difficulty: WORKOUT_DIFFICULTY_MODERATE,
    steps,
  };
}

function subcategoryId(workout: Workout): string {
  return workoutSubcategory(workout).id;
}

function filters(patch: Partial<WorkoutFilters> = {}): WorkoutFilters {
  return { ...clearWorkoutFilters(), ...patch };
}

function subgroupSummary(groups: ReturnType<typeof groupWorkouts>): Array<{
  category: string;
  subgroups: Array<[string, string, number]>;
}> {
  return groups.map((group) => ({
    category: group.category.key,
    subgroups: group.subgroups.map((sub) => [
      sub.subcategory.id,
      sub.subcategory.label,
      sub.workouts.length,
    ]),
  }));
}

describe("workout subcategory catalog", () => {
  it("defines unique ids and keeps every subcategory under a valid category", () => {
    const ids = WORKOUT_SUBCATEGORIES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const categoryIds = new Set(WORKOUT_CATEGORIES.map((c) => c.id));
    for (const sub of WORKOUT_SUBCATEGORIES) {
      expect(categoryIds.has(sub.category)).toBe(true);
      expect(sub.label.length).toBeGreaterThan(0);
      expect(sub.blurb.length).toBeGreaterThan(0);
      expect(subcategoryInfo(sub.id)).toBe(sub);
    }
    // Unknown ids fall back to the General / Other bucket.
    expect(subcategoryInfo("does-not-exist").id).toBe("general-other");
    expect(subcategoryInfo(undefined).id).toBe("general-other");

    // Every category has at least one subcategory, and catalog order matches
    // the top-level category order (subcategories grouped by category).
    const order = new Map(WORKOUT_CATEGORIES.map((c, i) => [c.id, i]));
    let last = -1;
    for (const sub of WORKOUT_SUBCATEGORIES) {
      const idx = order.get(sub.category) ?? -1;
      expect(idx).toBeGreaterThanOrEqual(last);
      last = idx;
    }
    for (const category of WORKOUT_CATEGORIES) {
      expect(subcategoriesForCategory(category.id).length).toBeGreaterThan(0);
    }
  });

  it("maps all 33 built-in presets explicitly to the expected subcategory", () => {
    expect(PRESET_FIXTURES).toHaveLength(33);
    expect(Object.keys(PRESET_SUBCATEGORY_IDS)).toHaveLength(33);
    expect(new Set(PRESET_FIXTURES.map((f) => f.id)).size).toBe(33);
    for (const fixture of PRESET_FIXTURES) {
      const workout = presetWorkout(fixture);
      const sub = workoutSubcategory(workout);
      expect(sub.id, fixture.id).toBe(fixture.subcategory);
      expect(sub.category, fixture.id).toBe(fixture.category);
      expect(sub.label.length, fixture.id).toBeGreaterThan(0);
      expect(sub.id, fixture.id).not.toBe("general-other");
      expect(PRESET_SUBCATEGORY_IDS[fixture.id], fixture.id).toBe(fixture.subcategory);
    }
    // The id map has no stale entries beyond the 33 catalog presets.
    const knownIds = new Set(PRESET_FIXTURES.map((f) => f.id));
    for (const mappedId of Object.keys(PRESET_SUBCATEGORY_IDS)) {
      expect(knownIds.has(mappedId)).toBe(true);
    }
  });

  it("groups the 33 presets into ordered subcategory sections per category", () => {
    const groups = groupWorkouts(PRESET_LIBRARY);
    expect(subgroupSummary(groups)).toEqual([
      {
        category: "base",
        subgroups: [
          ["base-endurance", "Endurance", 1],
          ["base-cadence", "Cadence & Drills", 1],
          ["base-long-ride", "Long Ride", 2],
        ],
      },
      {
        category: "recovery",
        subgroups: [
          ["recovery-flush", "Flush", 1],
          ["recovery-easy-spin", "Easy Spin", 1],
        ],
      },
      {
        category: "tempo",
        subgroups: [
          ["tempo-steady", "Steady Tempo", 1],
          ["tempo-surges", "Tempo Surges", 1],
        ],
      },
      {
        category: "sweet-spot",
        subgroups: [
          ["sweet-spot-classic", "Classic Blocks", 2],
          ["sweet-spot-over-under", "Over-Under", 1],
          ["sweet-spot-staircase", "Staircase", 1],
        ],
      },
      {
        category: "threshold",
        subgroups: [
          ["threshold-classic", "Classic Blocks", 3],
          ["threshold-over-under", "Over-Under", 1],
          ["threshold-ramps", "Ramps", 1],
        ],
      },
      {
        category: "vo2-max",
        subgroups: [
          ["vo2-classic", "Classic Intervals", 2],
          ["vo2-micro", "Micro-intervals", 2],
        ],
      },
      {
        category: "sprint",
        subgroups: [
          ["sprint-neuromuscular", "Neuromuscular Sprints", 2],
          ["sprint-anaerobic", "Anaerobic Power", 1],
          ["sprint-microbursts", "Microbursts", 1],
        ],
      },
      {
        category: "climb",
        subgroups: [
          ["climb-rolling-hills", "Rolling Hills", 1],
          ["climb-hill-repeats", "Hill Repeats", 1],
          ["climb-summit", "Summit & Descent", 2],
          ["climb-mixed", "Mixed ERG + SIM", 1],
        ],
      },
      {
        category: "mixed",
        subgroups: [["mixed-race-sim", "Race Simulations", 1]],
      },
      {
        category: "warmup",
        subgroups: [
          ["warmup-warmups", "Warm-ups", 1],
          ["warmup-openers", "Openers", 1],
        ],
      },
    ]);

    // Subgroup contents preserve library order and match the flat group list.
    for (const group of groups) {
      const flattened = group.subgroups.flatMap((sub) => sub.workouts.map((w) => w.id));
      expect(flattened.slice().sort()).toEqual(group.workouts.map((w) => w.id).slice().sort());
      expect(group.workouts.every((w) => workoutClassification(w).category === group.category.id)).toBe(
        true,
      );
      expect(group.subgroups.reduce((sum, sub) => sum + sub.workouts.length, 0)).toBe(
        group.workouts.length,
      );
    }
    const baseLongRide = groups[0].subgroups[2];
    expect(baseLongRide.workouts.map((w) => w.id)).toEqual([
      "preset-long-ride",
      "preset-progressive-long-ride",
    ]);
    // Empty subcategories (e.g. mixed-erg-sim, general-custom) are omitted.
    expect(groups.flatMap((g) => g.subgroups.map((s) => s.subcategory.id))).not.toContain(
      "mixed-erg-sim",
    );
    expect(groups.flatMap((g) => g.subgroups.map((s) => s.subcategory.id))).not.toContain(
      "general-custom",
    );
  });

  it("orders standalone subcategory groups by global catalog order", () => {
    const threshold = customWorkout("t1", WORKOUT_CATEGORY_THRESHOLD, [ergStep(600, 200)]);
    const base = customWorkout("b1", WORKOUT_CATEGORY_BASE, [ergStep(600, 150)]);
    const sweetSpot = customWorkout("s1", WORKOUT_CATEGORY_SWEET_SPOT, [ergStep(600, 175)]);
    const subgroups = groupWorkoutsBySubcategory([threshold, base, sweetSpot]);
    expect(subgroups.map((s) => s.subcategory.id)).toEqual([
      "base-endurance",
      "sweet-spot-classic",
      "threshold-classic",
    ]);
    expect(groupWorkoutsBySubcategory([])).toEqual([]);
  });
});

describe("subcategory fallback for custom, legacy and edited workouts", () => {
  it("keeps General explicit custom workouts and legacy/invalid rows separate", () => {
    const custom = customWorkout("w-custom", WORKOUT_CATEGORY_GENERAL, [ergStep(600, 150)]);
    const legacy = customWorkout("w-legacy", undefined, [ergStep(600, 150)]);
    const invalid = customWorkout("w-invalid", 999, [ergStep(600, 150)]);
    const unknownPreset = customWorkout("preset-future", WORKOUT_CATEGORY_GENERAL, [
      ergStep(600, 150),
    ]);
    expect(subcategoryId(custom)).toBe("general-custom");
    expect(subcategoryId(legacy)).toBe("general-other");
    expect(subcategoryId(invalid)).toBe("general-other");
    expect(subcategoryId(unknownPreset)).toBe("general-other");

    // Unknown preset ids in other categories fall back structurally instead of
    // disappearing or leaking into General.
    const futureTempo = customWorkout("preset-future", WORKOUT_CATEGORY_TEMPO, [
      ergStep(300, 170),
    ]);
    expect(subcategoryId(futureTempo)).toBe("tempo-steady");

    // A preset moved to another category must not keep its old subcategory.
    const movedThreshold = customWorkout("preset-threshold", WORKOUT_CATEGORY_BASE, [
      ergStep(600, 200),
    ]);
    expect(subcategoryId(movedThreshold)).toBe("base-endurance");
    // In its own category the stable preset id still wins.
    const keptThreshold = customWorkout("preset-threshold", WORKOUT_CATEGORY_THRESHOLD, [
      ergStep(600, 200),
    ]);
    expect(subcategoryId(keptThreshold)).toBe("threshold-classic");
  });

  it("classifies custom Base, Recovery, Tempo and Warm-up workouts structurally", () => {
    expect(
      subcategoryId(customWorkout("b1", WORKOUT_CATEGORY_BASE, [ergStep(2400, 145)])),
    ).toBe("base-endurance");
    expect(
      subcategoryId(customWorkout("b2", WORKOUT_CATEGORY_BASE, [ergStep(80 * 60, 145)])),
    ).toBe("base-long-ride");
    expect(
      subcategoryId(
        customWorkout("b3", WORKOUT_CATEGORY_BASE, [ergStep(600, 140, 105), ergStep(600, 150, 70)]),
      ),
    ).toBe("base-cadence");

    expect(
      subcategoryId(customWorkout("r1", WORKOUT_CATEGORY_RECOVERY, [ergStep(600, 90)])),
    ).toBe("recovery-flush");
    expect(
      subcategoryId(customWorkout("r2", WORKOUT_CATEGORY_RECOVERY, [ergStep(1500, 100)])),
    ).toBe("recovery-easy-spin");

    expect(subcategoryId(customWorkout("t1", WORKOUT_CATEGORY_TEMPO, [ergStep(900, 170)]))).toBe(
      "tempo-steady",
    );
    expect(
      subcategoryId(
        customWorkout("t2", WORKOUT_CATEGORY_TEMPO, [
          ergStep(150, 170),
          ergStep(30, 215),
          ergStep(150, 170),
          ergStep(30, 215),
        ]),
      ),
    ).toBe("tempo-surges");

    expect(
      subcategoryId(customWorkout("wu1", WORKOUT_CATEGORY_WARMUP, [ergStep(300, 100)])),
    ).toBe("warmup-warmups");
  });

  it("classifies custom Sweet Spot, Threshold and VO2 Max structures", () => {
    expect(
      subcategoryId(customWorkout("ss1", WORKOUT_CATEGORY_SWEET_SPOT, [ergStep(900, 175)])),
    ).toBe("sweet-spot-classic");
    const overUnder = [
      ergRamp(300, 100, 150),
      ergStep(120, 190),
      ergStep(60, 165),
      ergStep(120, 190),
      ergStep(60, 165),
      ergStep(120, 190),
      ergStep(60, 165),
    ];
    expect(subcategoryId(customWorkout("ss2", WORKOUT_CATEGORY_SWEET_SPOT, overUnder))).toBe(
      "sweet-spot-over-under",
    );
    const staircase = [
      ergRamp(300, 100, 150),
      ergStep(300, 158),
      ergStep(300, 166),
      ergStep(300, 174),
      ergStep(300, 182),
      ergStep(300, 190),
    ];
    expect(subcategoryId(customWorkout("ss3", WORKOUT_CATEGORY_SWEET_SPOT, staircase))).toBe(
      "sweet-spot-staircase",
    );

    expect(
      subcategoryId(
        customWorkout("th1", WORKOUT_CATEGORY_THRESHOLD, [ergStep(600, 200), ergStep(600, 200)]),
      ),
    ).toBe("threshold-classic");
    const thresholdOverUnder = [
      ergStep(60, 215),
      ergStep(120, 185),
      ergStep(60, 215),
      ergStep(120, 185),
    ];
    expect(
      subcategoryId(customWorkout("th2", WORKOUT_CATEGORY_THRESHOLD, thresholdOverUnder)),
    ).toBe("threshold-over-under");
    const thresholdRamps = [ergRamp(600, 185, 215), ergRamp(600, 215, 185)];
    expect(subcategoryId(customWorkout("th3", WORKOUT_CATEGORY_THRESHOLD, thresholdRamps))).toBe(
      "threshold-ramps",
    );

    expect(
      subcategoryId(
        customWorkout("v1", WORKOUT_CATEGORY_VO2_MAX, [ergStep(240, 250), ergStep(180, 115)]),
      ),
    ).toBe("vo2-classic");
    const micros = [
      ergStep(40, 270),
      ergStep(20, 110),
      ergStep(40, 270),
      ergStep(20, 110),
      ergStep(40, 270),
      ergStep(20, 110),
    ];
    expect(subcategoryId(customWorkout("v2", WORKOUT_CATEGORY_VO2_MAX, micros))).toBe("vo2-micro");
  });

  it("classifies custom Sprint and Climb structures", () => {
    const neuro = [
      ergStep(15, 480),
      ergStep(165, 100),
      ergStep(15, 480),
      ergStep(165, 100),
      ergStep(15, 480),
      ergStep(165, 100),
      ergStep(15, 480),
      ergStep(165, 100),
    ];
    expect(subcategoryId(customWorkout("sp1", WORKOUT_CATEGORY_SPRINT, neuro))).toBe(
      "sprint-neuromuscular",
    );
    expect(
      subcategoryId(
        customWorkout("sp2", WORKOUT_CATEGORY_SPRINT, [ergStep(60, 350), ergStep(150, 110)]),
      ),
    ).toBe("sprint-anaerobic");
    const microbursts = [
      ergStep(20, 330),
      ergStep(40, 120),
      ergStep(20, 330),
      ergStep(40, 120),
      ergStep(20, 330),
      ergStep(40, 120),
      ergStep(20, 330),
      ergStep(40, 120),
      ergStep(20, 330),
      ergStep(40, 120),
      ergStep(20, 330),
      ergStep(40, 120),
    ];
    expect(subcategoryId(customWorkout("sp3", WORKOUT_CATEGORY_SPRINT, microbursts))).toBe(
      "sprint-microbursts",
    );

    expect(
      subcategoryId(
        customWorkout("cl1", WORKOUT_CATEGORY_CLIMB, [
          simStep(150, 150, 450),
          simStep(90, 450, 100),
          simStep(60, 50, 150),
        ]),
      ),
    ).toBe("climb-rolling-hills");
    const steepRepeats = [
      simStep(90, 500, 800),
      simStep(120, 50, 50),
      simStep(90, 500, 800),
      simStep(120, 50, 50),
      simStep(90, 500, 800),
    ];
    expect(subcategoryId(customWorkout("cl2", WORKOUT_CATEGORY_CLIMB, steepRepeats))).toBe(
      "climb-hill-repeats",
    );
    expect(
      subcategoryId(
        customWorkout("cl3", WORKOUT_CATEGORY_CLIMB, [
          simStep(600, 200, 500),
          simStep(300, 1000, 400),
          simStep(300, -400, 0),
        ]),
      ),
    ).toBe("climb-summit");
    expect(
      subcategoryId(
        customWorkout("cl4", WORKOUT_CATEGORY_CLIMB, [ergStep(360, 175), simStep(240, 400, 700)]),
      ),
    ).toBe("climb-mixed");
    // ERG-only rows in Climb stay in the category fallback rather than vanish.
    expect(
      subcategoryId(customWorkout("cl5", WORKOUT_CATEGORY_CLIMB, [ergStep(600, 175)])),
    ).toBe("climb-rolling-hills");

    expect(
      subcategoryId(
        customWorkout("mx1", WORKOUT_CATEGORY_MIXED, [ergStep(300, 180), simStep(300, 300, 500)]),
      ),
    ).toBe("mixed-erg-sim");
    expect(
      subcategoryId(customWorkout("mx2", WORKOUT_CATEGORY_MIXED, [ergStep(300, 180)])),
    ).toBe("mixed-race-sim");
  });

  it("always resolves a custom workout into its own category", () => {
    const sampleSteps = [
      [ergStep(600, 150)],
      [simStep(600, 300, 600)],
      [ergStep(300, 200), simStep(300, 500, 700)],
      [],
    ];
    for (const category of WORKOUT_CATEGORIES) {
      for (const steps of sampleSteps) {
        const workout = customWorkout(`custom-${category.id}-${steps.length}`, category.id, steps);
        const sub = workoutSubcategory(workout);
        expect(sub.category, `${category.key} / ${workout.id}`).toBe(category.id);
        expect(sub.id.length).toBeGreaterThan(0);
        expect(sub.label.length).toBeGreaterThan(0);
        expect(
          WORKOUT_SUBCATEGORIES.some((s) => s.id === sub.id && s.category === category.id),
        ).toBe(true);
      }
    }
  });
});

describe("subcategory grouping with filters and effective difficulty", () => {
  const sweetSpot: Workout = {
    id: "preset-sweetspot",
    name: "Sweet Spot",
    category: WORKOUT_CATEGORY_SWEET_SPOT,
    difficulty: WORKOUT_DIFFICULTY_MODERATE,
    steps: [ergStep(2520, 175)],
  };
  const threshold: Workout = {
    id: "preset-threshold",
    name: "Threshold",
    category: WORKOUT_CATEGORY_THRESHOLD,
    difficulty: WORKOUT_DIFFICULTY_HARD,
    steps: [ergStep(1920, 200)],
  };
  const longRide: Workout = {
    id: "preset-long-ride",
    name: "Long Ride",
    category: WORKOUT_CATEGORY_BASE,
    difficulty: WORKOUT_DIFFICULTY_MODERATE,
    steps: [ergStep(5400, 150)],
  };
  const anaerobic: Workout = {
    id: "preset-anaerobic",
    name: "Anaerobic",
    category: WORKOUT_CATEGORY_SPRINT,
    difficulty: WORKOUT_DIFFICULTY_EXTREME,
    steps: [ergStep(2400, 350)],
  };
  const recovery: Workout = {
    id: "preset-recovery",
    name: "Recovery",
    category: WORKOUT_CATEGORY_RECOVERY,
    difficulty: WORKOUT_DIFFICULTY_EASY,
    steps: [ergStep(1200, 100)],
  };
  const LIBRARY = [sweetSpot, threshold, longRide, anaerobic, recovery];

  it("shows only non-empty subcategory sections for the filtered workouts", () => {
    const result = selectWorkoutLibrary(
      LIBRARY,
      filters({ difficulty: WORKOUT_DIFFICULTY_HARD }),
      200,
    );
    expect(result.shown).toBe(3);
    expect(result.total).toBe(5);
    expect(subgroupSummary(result.groups)).toEqual([
      { category: "base", subgroups: [["base-long-ride", "Long Ride", 1]] },
      { category: "sweet-spot", subgroups: [["sweet-spot-classic", "Classic Blocks", 1]] },
      { category: "threshold", subgroups: [["threshold-classic", "Classic Blocks", 1]] },
    ]);
    // Facet counts remain FTP-aware and independent of subcategory grouping.
    expect(result.difficultyCounts).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 1,
      [WORKOUT_DIFFICULTY_MODERATE]: 0,
      [WORKOUT_DIFFICULTY_HARD]: 3,
      [WORKOUT_DIFFICULTY_EXTREME]: 1,
    });

    const byCategory = selectWorkoutLibrary(
      LIBRARY,
      filters({ category: WORKOUT_CATEGORY_SPRINT }),
      200,
    );
    expect(byCategory.shown).toBe(1);
    expect(subgroupSummary(byCategory.groups)).toEqual([
      { category: "sprint", subgroups: [["sprint-anaerobic", "Anaerobic Power", 1]] },
    ]);

    const none = selectWorkoutLibrary(
      LIBRARY,
      filters({ category: WORKOUT_CATEGORY_CLIMB }),
      200,
    );
    expect(none.shown).toBe(0);
    expect(none.groups).toEqual([]);
  });

  it("re-groups subcategory contents when FTP re-rates effective difficulty", () => {
    const hard = filters({ difficulty: WORKOUT_DIFFICULTY_HARD });
    const at200 = selectWorkoutLibrary(LIBRARY, hard, 200);
    expect(subgroupSummary(at200.groups)).toEqual([
      { category: "base", subgroups: [["base-long-ride", "Long Ride", 1]] },
      { category: "sweet-spot", subgroups: [["sweet-spot-classic", "Classic Blocks", 1]] },
      { category: "threshold", subgroups: [["threshold-classic", "Classic Blocks", 1]] },
    ]);
    // At 250 W sweet spot and threshold soften; only the long ride is Hard.
    const at250 = selectWorkoutLibrary(LIBRARY, hard, 250);
    expect(at250.shown).toBe(1);
    expect(subgroupSummary(at250.groups)).toEqual([
      { category: "base", subgroups: [["base-long-ride", "Long Ride", 1]] },
    ]);
    expect(at250.difficultyCounts[WORKOUT_DIFFICULTY_HARD]).toBe(1);
  });

  it("toggles and prunes per-section expanded state immutably", () => {
    const initial = new Set<string>();
    const opened = toggleExpandedSection(initial, "threshold-classic");
    expect(initial.size).toBe(0);
    expect([...opened]).toEqual(["threshold-classic"]);
    const alsoOpened = toggleExpandedSection(opened, "sweet-spot-classic");
    expect([...alsoOpened].sort()).toEqual(["sweet-spot-classic", "threshold-classic"]);
    expect([...opened]).toEqual(["threshold-classic"]);
    const closed = toggleExpandedSection(alsoOpened, "threshold-classic");
    expect([...closed]).toEqual(["sweet-spot-classic"]);

    const at200 = selectWorkoutLibrary(
      LIBRARY,
      filters({ difficulty: WORKOUT_DIFFICULTY_HARD }),
      200,
    );
    const kept = pruneExpandedSections(alsoOpened, at200.groups);
    expect([...kept].sort()).toEqual(["sweet-spot-classic", "threshold-classic"]);

    // Sections that disappear after a filter/FTP change are dropped; visible
    // expanded sections survive so FTP changes never collapse open sections.
    // At 250 W sweet spot and threshold soften; the long ride stays Hard.
    const at250 = selectWorkoutLibrary(
      LIBRARY,
      filters({ difficulty: WORKOUT_DIFFICULTY_HARD }),
      250,
    );
    const allOpen = new Set([
      "sweet-spot-classic",
      "threshold-classic",
      "base-long-ride",
      "gone-section",
    ]);
    expect([...pruneExpandedSections(allOpen, at250.groups)]).toEqual(["base-long-ride"]);
    expect([...pruneExpandedSections(new Set(), at200.groups)]).toEqual([]);
    expect([...pruneExpandedSections(allOpen, [])]).toEqual([]);
  });
});
