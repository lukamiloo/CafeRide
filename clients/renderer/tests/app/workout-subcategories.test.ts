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
  difficultyFacetCounts,
  filterWorkouts,
  groupWorkouts,
  groupWorkoutsBySubcategory,
  type WorkoutFilters,
} from "../../src/screens/workouts/workout-filters";
import {
  createDefaultExplorerState,
  selectWorkoutExplorer,
} from "../../src/screens/workouts/workout-explorer";

function ergStep(durationS: number, powerW = 150): WorkoutStep {
  return {
    label: "ERG",
    durationS,
    mode: WORKOUT_STEP_MODE_ERG,
    startPowerW: powerW,
    endPowerW: powerW,
    startGradeCentiPct: 0,
    endGradeCentiPct: 0,
    targetCadenceRpm: 0,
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
  subcategory: string;
}

// Mirrors the 38 built-in presets in server/src/workout_store.cpp (seed v4).
const PRESET_FIXTURES: readonly PresetFixture[] = [
  { id: "preset-warmup", category: WORKOUT_CATEGORY_WARMUP, subcategory: "warmup-all" },
  { id: "preset-opener", category: WORKOUT_CATEGORY_WARMUP, subcategory: "warmup-all" },

  { id: "preset-recovery", category: WORKOUT_CATEGORY_RECOVERY, subcategory: "recovery-spins" },
  {
    id: "preset-recovery-spin-10",
    category: WORKOUT_CATEGORY_RECOVERY,
    subcategory: "recovery-spins",
  },

  { id: "preset-endurance", category: WORKOUT_CATEGORY_BASE, subcategory: "base-endurance" },
  { id: "preset-long-ride", category: WORKOUT_CATEGORY_BASE, subcategory: "base-endurance" },
  { id: "preset-cadence-drills", category: WORKOUT_CATEGORY_BASE, subcategory: "base-endurance" },
  {
    id: "preset-progressive-long-ride",
    category: WORKOUT_CATEGORY_BASE,
    subcategory: "base-endurance",
  },

  { id: "preset-tempo", category: WORKOUT_CATEGORY_TEMPO, subcategory: "tempo-rides" },
  { id: "preset-tempo-surges", category: WORKOUT_CATEGORY_TEMPO, subcategory: "tempo-rides" },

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
    subcategory: "sweet-spot-classic",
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
    subcategory: "threshold-classic",
  },

  { id: "preset-vo2-short", category: WORKOUT_CATEGORY_VO2_MAX, subcategory: "vo2-micro" },
  { id: "preset-vo2-long", category: WORKOUT_CATEGORY_VO2_MAX, subcategory: "vo2-classic" },
  { id: "preset-vo2-4x4", category: WORKOUT_CATEGORY_VO2_MAX, subcategory: "vo2-classic" },
  { id: "preset-vo2-40-20", category: WORKOUT_CATEGORY_VO2_MAX, subcategory: "vo2-micro" },

  {
    id: "preset-sprint",
    category: WORKOUT_CATEGORY_SPRINT,
    subcategory: "sprint-intervals",
  },
  {
    id: "preset-anaerobic",
    category: WORKOUT_CATEGORY_SPRINT,
    subcategory: "sprint-intervals",
  },
  {
    id: "preset-neuro-sprints",
    category: WORKOUT_CATEGORY_SPRINT,
    subcategory: "sprint-intervals",
  },
  {
    id: "preset-microbursts",
    category: WORKOUT_CATEGORY_SPRINT,
    subcategory: "sprint-intervals",
  },

  { id: "preset-rolling-hills", category: WORKOUT_CATEGORY_CLIMB, subcategory: "climb-hills" },
  { id: "preset-alpine-climb", category: WORKOUT_CATEGORY_CLIMB, subcategory: "climb-summit" },
  { id: "preset-hill-repeats", category: WORKOUT_CATEGORY_CLIMB, subcategory: "climb-hills" },
  { id: "preset-mountain-updown", category: WORKOUT_CATEGORY_CLIMB, subcategory: "climb-summit" },
  {
    id: "preset-low-cadence-grind",
    category: WORKOUT_CATEGORY_CLIMB,
    subcategory: "climb-summit",
  },
  { id: "preset-twin-peaks", category: WORKOUT_CATEGORY_CLIMB, subcategory: "climb-summit" },
  {
    id: "preset-tempo-climbs-3x6",
    category: WORKOUT_CATEGORY_CLIMB,
    subcategory: "climb-hills",
  },
  {
    id: "preset-rolling-descents",
    category: WORKOUT_CATEGORY_CLIMB,
    subcategory: "climb-hills",
  },
  {
    id: "preset-staircase-summit",
    category: WORKOUT_CATEGORY_CLIMB,
    subcategory: "climb-summit",
  },
  { id: "preset-power-climbs", category: WORKOUT_CATEGORY_CLIMB, subcategory: "climb-summit" },

  { id: "preset-mixed-race", category: WORKOUT_CATEGORY_MIXED, subcategory: "mixed-race" },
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

describe("pruned workout section catalog", () => {
  it("defines 15 ordered sections with at most two per category", () => {
    expect(WORKOUT_SUBCATEGORIES).toHaveLength(15);
    const ids = WORKOUT_SUBCATEGORIES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const categoryIds = new Set(WORKOUT_CATEGORIES.map((c) => c.id));
    for (const sub of WORKOUT_SUBCATEGORIES) {
      expect(categoryIds.has(sub.category)).toBe(true);
      expect(sub.label.length).toBeGreaterThan(0);
      expect(sub.blurb.length).toBeGreaterThan(0);
      expect(subcategoryInfo(sub.id)).toBe(sub);
    }
    // Unknown ids fall back to the single General section.
    expect(subcategoryInfo("does-not-exist").id).toBe("general-custom");
    expect(subcategoryInfo(undefined).id).toBe("general-custom");

    // Catalog order follows category order with sections grouped under their
    // category, and every category has one or two sections.
    const order = new Map(WORKOUT_CATEGORIES.map((c, i) => [c.id, i]));
    let last = -1;
    for (const sub of WORKOUT_SUBCATEGORIES) {
      const idx = order.get(sub.category) ?? -1;
      expect(idx).toBeGreaterThanOrEqual(last);
      last = idx;
    }
    for (const category of WORKOUT_CATEGORIES) {
      const sections = subcategoriesForCategory(category.id);
      expect(sections.length).toBeGreaterThanOrEqual(1);
      expect(sections.length).toBeLessThanOrEqual(2);
    }
    // Only Sweet Spot, Threshold, VO2 Max and Climb keep two section buttons;
    // every other category is one section rendered as the category button.
    expect(
      WORKOUT_CATEGORIES.filter((c) => subcategoriesForCategory(c.id).length === 2).map(
        (c) => c.key,
      ),
    ).toEqual(["sweet-spot", "threshold", "vo2-max", "climb"]);
    expect(subcategoriesForCategory(WORKOUT_CATEGORY_SPRINT).map((s) => s.id)).toEqual([
      "sprint-intervals",
    ]);
    expect(subcategoriesForCategory(WORKOUT_CATEGORY_GENERAL).map((s) => s.id)).toEqual([
      "general-custom",
    ]);
  });

  it("maps all 38 built-in presets explicitly to the pruned sections", () => {
    expect(PRESET_FIXTURES).toHaveLength(38);
    expect(Object.keys(PRESET_SUBCATEGORY_IDS)).toHaveLength(38);
    expect(new Set(PRESET_FIXTURES.map((f) => f.id)).size).toBe(38);
    for (const fixture of PRESET_FIXTURES) {
      const workout = presetWorkout(fixture);
      const sub = workoutSubcategory(workout);
      expect(sub.id, fixture.id).toBe(fixture.subcategory);
      expect(sub.category, fixture.id).toBe(fixture.category);
      expect(sub.label.length, fixture.id).toBeGreaterThan(0);
      expect(PRESET_SUBCATEGORY_IDS[fixture.id], fixture.id).toBe(fixture.subcategory);
    }
    // The id map has no stale entries beyond the 38 catalog presets.
    const knownIds = new Set(PRESET_FIXTURES.map((f) => f.id));
    for (const mappedId of Object.keys(PRESET_SUBCATEGORY_IDS)) {
      expect(knownIds.has(mappedId)).toBe(true);
    }
  });

  it("groups the 38 presets into 15 ordered sections across the ten categories", () => {
    const groups = groupWorkouts(PRESET_LIBRARY);
    expect(subgroupSummary(groups)).toEqual([
      {
        category: "base",
        subgroups: [["base-endurance", "Endurance", 4]],
      },
      {
        category: "recovery",
        subgroups: [["recovery-spins", "Recovery Spins", 2]],
      },
      {
        category: "tempo",
        subgroups: [["tempo-rides", "Tempo & Surges", 2]],
      },
      {
        category: "sweet-spot",
        subgroups: [
          ["sweet-spot-classic", "Classic Blocks", 3],
          ["sweet-spot-over-under", "Over-Under", 1],
        ],
      },
      {
        category: "threshold",
        subgroups: [
          ["threshold-classic", "Classic Blocks", 4],
          ["threshold-over-under", "Over-Under", 1],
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
        subgroups: [["sprint-intervals", "Sprints & Microbursts", 4]],
      },
      {
        category: "climb",
        subgroups: [
          ["climb-hills", "Hills & Repeats", 4],
          ["climb-summit", "Summit & Mixed", 6],
        ],
      },
      {
        category: "mixed",
        subgroups: [["mixed-race", "Race Simulations", 1]],
      },
      {
        category: "warmup",
        subgroups: [["warmup-all", "Warm-ups & Openers", 2]],
      },
    ]);

    const byCategory = new Map(groups.map((g) => [g.category.key, g]));
    const idsFor = (category: string, section: string): string[] =>
      byCategory
        .get(category)!
        .subgroups.find((s) => s.subcategory.id === section)!
        .workouts.map((w) => w.id);

    // Consolidated sections: long rides stay in Endurance, staircase and ramps
    // stay in Classic Blocks, all sprint types share one section, and climbs
    // split only into Hills & Repeats vs Summit & Mixed.
    expect(idsFor("base", "base-endurance")).toEqual([
      "preset-endurance",
      "preset-long-ride",
      "preset-cadence-drills",
      "preset-progressive-long-ride",
    ]);
    expect(idsFor("sweet-spot", "sweet-spot-classic")).toEqual([
      "preset-sweetspot",
      "preset-sweetspot-2x15",
      "preset-sweetspot-staircase",
    ]);
    expect(idsFor("threshold", "threshold-classic")).toEqual([
      "preset-threshold",
      "preset-ftp-builder",
      "preset-threshold-2x20",
      "preset-threshold-ramps",
    ]);
    expect(idsFor("sprint", "sprint-intervals")).toEqual([
      "preset-sprint",
      "preset-anaerobic",
      "preset-neuro-sprints",
      "preset-microbursts",
    ]);
    expect(idsFor("climb", "climb-hills")).toEqual([
      "preset-rolling-hills",
      "preset-hill-repeats",
      "preset-tempo-climbs-3x6",
      "preset-rolling-descents",
    ]);
    expect(idsFor("climb", "climb-summit")).toEqual([
      "preset-alpine-climb",
      "preset-mountain-updown",
      "preset-low-cadence-grind",
      "preset-twin-peaks",
      "preset-staircase-summit",
      "preset-power-climbs",
    ]);

    // Subgroup contents preserve library order and add up to the flat group.
    for (const group of groups) {
      expect(group.workouts.every((w) => workoutClassification(w).category === group.category.id)).toBe(
        true,
      );
      expect(group.subgroups.reduce((sum, sub) => sum + sub.workouts.length, 0)).toBe(
        group.workouts.length,
      );
      const flattened = group.subgroups.flatMap((sub) => sub.workouts.map((w) => w.id));
      expect(flattened.slice().sort()).toEqual(group.workouts.map((w) => w.id).slice().sort());
    }
  });

  it("orders standalone subcategory groups by global catalog order", () => {
    const threshold = customWorkout("t1", WORKOUT_CATEGORY_THRESHOLD, [ergStep(600, 200)]);
    const base = customWorkout("b1", WORKOUT_CATEGORY_BASE, [ergStep(600, 150)]);
    const sweetSpot = customWorkout("s1", WORKOUT_CATEGORY_SWEET_SPOT, [ergStep(600, 175)]);
    const climb = customWorkout("c1", WORKOUT_CATEGORY_CLIMB, [simStep(300, 200, 500)]);
    const subgroups = groupWorkoutsBySubcategory([threshold, base, sweetSpot, climb]);
    expect(subgroups.map((s) => s.subcategory.id)).toEqual([
      "base-endurance",
      "sweet-spot-classic",
      "threshold-classic",
      "climb-hills",
    ]);
    expect(groupWorkoutsBySubcategory([])).toEqual([]);
  });
});

describe("section fallback for custom, legacy and edited workouts", () => {
  it("routes General custom, legacy, invalid and unknown-preset rows to General", () => {
    const custom = customWorkout("w-custom", WORKOUT_CATEGORY_GENERAL, [ergStep(600, 150)]);
    const legacy = customWorkout("w-legacy", undefined, [ergStep(600, 150)]);
    const invalid = customWorkout("w-invalid", 999, [ergStep(600, 150)]);
    const unknownPreset = customWorkout("preset-future", WORKOUT_CATEGORY_GENERAL, [
      ergStep(600, 150),
    ]);
    expect(subcategoryId(custom)).toBe("general-custom");
    expect(subcategoryId(legacy)).toBe("general-custom");
    expect(subcategoryId(invalid)).toBe("general-custom");
    expect(subcategoryId(unknownPreset)).toBe("general-custom");
    expect(groupWorkouts([custom, legacy, invalid, unknownPreset]).map((g) => ({
      category: g.category.key,
      subgroups: g.subgroups.map((s) => [s.subcategory.id, s.workouts.length]),
    }))).toEqual([
      { category: "general", subgroups: [["general-custom", 4]] },
    ]);

    // Unknown preset ids in other categories fall back to that category's
    // section instead of disappearing or leaking into General.
    const futureTempo = customWorkout("preset-future", WORKOUT_CATEGORY_TEMPO, [
      ergStep(300, 170),
    ]);
    expect(subcategoryId(futureTempo)).toBe("tempo-rides");

    // A preset moved to another category must not keep its old section.
    const movedThreshold = customWorkout("preset-threshold", WORKOUT_CATEGORY_BASE, [
      ergStep(600, 200),
    ]);
    expect(subcategoryId(movedThreshold)).toBe("base-endurance");
    const keptThreshold = customWorkout("preset-threshold", WORKOUT_CATEGORY_THRESHOLD, [
      ergStep(600, 200),
    ]);
    expect(subcategoryId(keptThreshold)).toBe("threshold-classic");
  });

  it("classifies custom sessions structurally only where a category has two sections", () => {
    // Single-section categories always land in their one section.
    expect(
      subcategoryId(customWorkout("b1", WORKOUT_CATEGORY_BASE, [ergStep(80 * 60, 145)])),
    ).toBe("base-endurance");
    expect(
      subcategoryId(customWorkout("r1", WORKOUT_CATEGORY_RECOVERY, [ergStep(600, 90)])),
    ).toBe("recovery-spins");
    expect(
      subcategoryId(
        customWorkout("t1", WORKOUT_CATEGORY_TEMPO, [ergStep(150, 170), ergStep(30, 215)]),
      ),
    ).toBe("tempo-rides");
    expect(subcategoryId(customWorkout("spr", WORKOUT_CATEGORY_SPRINT, [ergStep(60, 350)]))).toBe(
      "sprint-intervals",
    );
    expect(subcategoryId(customWorkout("mix", WORKOUT_CATEGORY_MIXED, [ergStep(300, 180)]))).toBe(
      "mixed-race",
    );
    expect(subcategoryId(customWorkout("wu", WORKOUT_CATEGORY_WARMUP, [ergStep(300, 100)]))).toBe(
      "warmup-all",
    );

    // Sweet Spot: over-under alternation splits off; staircases stay classic.
    const overUnder = [
      ergRamp(300, 100, 150),
      ergStep(120, 190),
      ergStep(60, 165),
      ergStep(120, 190),
      ergStep(60, 165),
      ergStep(120, 190),
      ergStep(60, 165),
    ];
    expect(subcategoryId(customWorkout("ss1", WORKOUT_CATEGORY_SWEET_SPOT, overUnder))).toBe(
      "sweet-spot-over-under",
    );
    expect(
      subcategoryId(customWorkout("ss2", WORKOUT_CATEGORY_SWEET_SPOT, [ergStep(900, 175)])),
    ).toBe("sweet-spot-classic");
    const staircase = [
      ergRamp(300, 100, 150),
      ergStep(300, 158),
      ergStep(300, 166),
      ergStep(300, 174),
      ergStep(300, 182),
      ergStep(300, 190),
    ];
    expect(subcategoryId(customWorkout("ss3", WORKOUT_CATEGORY_SWEET_SPOT, staircase))).toBe(
      "sweet-spot-classic",
    );

    // Threshold: over-under splits off; ramps and square-wave blocks are classic.
    const thresholdOverUnder = [
      ergStep(60, 215),
      ergStep(120, 185),
      ergStep(60, 215),
      ergStep(120, 185),
    ];
    expect(
      subcategoryId(customWorkout("th1", WORKOUT_CATEGORY_THRESHOLD, thresholdOverUnder)),
    ).toBe("threshold-over-under");
    expect(
      subcategoryId(
        customWorkout("th2", WORKOUT_CATEGORY_THRESHOLD, [ergStep(600, 200), ergStep(600, 200)]),
      ),
    ).toBe("threshold-classic");
    const thresholdRamps = [ergRamp(600, 185, 215), ergRamp(600, 215, 185)];
    expect(subcategoryId(customWorkout("th3", WORKOUT_CATEGORY_THRESHOLD, thresholdRamps))).toBe(
      "threshold-classic",
    );

    // VO2 Max: short-interval sessions split into Micro-intervals.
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

    // Climb: mixed ERG+SIM or descending SIM sessions go to Summit & Mixed;
    // rolling hills, steep repeats and ERG-only rows stay in Hills & Repeats.
    expect(
      subcategoryId(
        customWorkout("cl1", WORKOUT_CATEGORY_CLIMB, [
          simStep(150, 150, 450),
          simStep(90, 450, 100),
          simStep(60, 50, 150),
        ]),
      ),
    ).toBe("climb-hills");
    expect(
      subcategoryId(
        customWorkout("cl2", WORKOUT_CATEGORY_CLIMB, [
          simStep(90, 500, 800),
          simStep(120, 50, 50),
          simStep(90, 500, 800),
        ]),
      ),
    ).toBe("climb-hills");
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
    ).toBe("climb-summit");
    expect(
      subcategoryId(customWorkout("cl5", WORKOUT_CATEGORY_CLIMB, [ergStep(600, 175)])),
    ).toBe("climb-hills");
  });

  it("always resolves a custom workout into its own category and a known section", () => {
    const sampleSteps = [
      [ergStep(600, 150)],
      [simStep(600, 300, 600)],
      [ergStep(300, 200), simStep(300, 500, 700)],
      [],
    ];
    const known = new Map(WORKOUT_SUBCATEGORIES.map((s) => [s.id, s]));
    for (const category of WORKOUT_CATEGORIES) {
      for (const steps of sampleSteps) {
        const workout = customWorkout(`custom-${category.id}-${steps.length}`, category.id, steps);
        const sub = workoutSubcategory(workout);
        expect(sub.category, `${category.key} / ${workout.id}`).toBe(category.id);
        expect(known.get(sub.id)).toBe(sub);
        expect(sub.category).toBe(category.id);
      }
    }
  });
});

describe("section grouping with filters, effective difficulty and Explorer selection", () => {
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

  it("groups only non-empty sections for the filtered workouts", () => {
    const hard = filters({ difficulty: WORKOUT_DIFFICULTY_HARD });
    const at200 = groupWorkouts(filterWorkouts(LIBRARY, hard, 200));
    expect(subgroupSummary(at200)).toEqual([
      { category: "base", subgroups: [["base-endurance", "Endurance", 1]] },
      { category: "sweet-spot", subgroups: [["sweet-spot-classic", "Classic Blocks", 1]] },
      { category: "threshold", subgroups: [["threshold-classic", "Classic Blocks", 1]] },
    ]);
    // Facet counts remain FTP-aware and independent of section grouping.
    expect(difficultyFacetCounts(LIBRARY, hard, 200)).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 1,
      [WORKOUT_DIFFICULTY_MODERATE]: 0,
      [WORKOUT_DIFFICULTY_HARD]: 3,
      [WORKOUT_DIFFICULTY_EXTREME]: 1,
    });

    // An Explorer difficulty filter selects the first matching section in
    // catalog order when the default Sweet Spot section becomes empty.
    const view = selectWorkoutExplorer(LIBRARY, {
      ...createDefaultExplorerState(),
      filters: hard,
    }, 200);
    expect(view.total).toBe(5);
    expect(view.shown).toBe(3);
    expect(view.category.category.key).toBe("sweet-spot");
    expect(view.section.subcategory.id).toBe("sweet-spot-classic");
    expect(view.workouts.map((w) => w.id)).toEqual(["preset-sweetspot"]);

    const extreme = selectWorkoutExplorer(LIBRARY, {
      ...createDefaultExplorerState(),
      filters: filters({ difficulty: WORKOUT_DIFFICULTY_EXTREME }),
    }, 200);
    expect(extreme.shown).toBe(1);
    expect(extreme.category.category.key).toBe("sprint");
    expect(extreme.section.subcategory.id).toBe("sprint-intervals");
    expect(extreme.workouts.map((w) => w.id)).toEqual(["preset-anaerobic"]);

    const none = selectWorkoutExplorer(LIBRARY, {
      ...createDefaultExplorerState(),
      filters: filters({ duration: "60-plus", difficulty: WORKOUT_DIFFICULTY_EASY }),
    }, 200);
    expect(none.shown).toBe(0);
    expect(none.section.subcategory.id).toBe("sweet-spot-classic");
    expect(none.workouts).toEqual([]);
  });

  it("re-groups section contents when FTP re-rates effective difficulty", () => {
    const hard = filters({ difficulty: WORKOUT_DIFFICULTY_HARD });
    const at200 = groupWorkouts(filterWorkouts(LIBRARY, hard, 200));
    expect(subgroupSummary(at200)).toEqual([
      { category: "base", subgroups: [["base-endurance", "Endurance", 1]] },
      { category: "sweet-spot", subgroups: [["sweet-spot-classic", "Classic Blocks", 1]] },
      { category: "threshold", subgroups: [["threshold-classic", "Classic Blocks", 1]] },
    ]);
    // At 250 W sweet spot and threshold soften; only the long ride is Hard.
    const at250 = groupWorkouts(filterWorkouts(LIBRARY, hard, 250));
    expect(subgroupSummary(at250)).toEqual([
      { category: "base", subgroups: [["base-endurance", "Endurance", 1]] },
    ]);
    expect(difficultyFacetCounts(LIBRARY, hard, 250)[WORKOUT_DIFFICULTY_HARD]).toBe(1);

    // The Explorer keeps Sweet Spot selected at 200 W but falls back to Base /
    // Endurance at 250 W, where Sweet Spot is no longer Hard.
    const view200 = selectWorkoutExplorer(LIBRARY, { ...createDefaultExplorerState(), filters: hard }, 200);
    expect(view200.section.subcategory.id).toBe("sweet-spot-classic");
    const view250 = selectWorkoutExplorer(LIBRARY, { ...createDefaultExplorerState(), filters: hard }, 250);
    expect(view250.section.subcategory.id).toBe("base-endurance");
    expect(view250.workouts.map((w) => w.id)).toEqual(["preset-long-ride"]);
    expect(view250.difficultyCounts[WORKOUT_DIFFICULTY_HARD]).toBe(1);
  });
});
