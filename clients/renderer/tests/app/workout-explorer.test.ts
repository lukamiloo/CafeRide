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
  type Workout,
  type WorkoutStep,
} from "@caferide/core";
import {
  DEFAULT_EXPLORER_SECTION_ID,
  createDefaultExplorerState,
  searchTokens,
  selectWorkoutExplorer,
  workoutMatchesSearch,
  type WorkoutExplorerState,
} from "../../src/screens/workouts/workout-explorer";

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

// ---- 38-preset catalog mirror (names, order, section per preset) ------------
// Mirrors the seeded catalog in server/src/workout_store.cpp and the empty
// step placeholders are fine here: selection/search use names, labels and
// taxonomy, while difficulty/FTP behavior is covered by the synthetic library.

type PresetRow = [id: string, name: string, category: number, section: string];

const PRESET_ROWS: readonly PresetRow[] = [
  ["preset-warmup", "Warm Up", WORKOUT_CATEGORY_WARMUP, "warmup-all"],
  ["preset-opener", "Race Day Opener", WORKOUT_CATEGORY_WARMUP, "warmup-all"],
  ["preset-recovery", "Active Recovery Spin", WORKOUT_CATEGORY_RECOVERY, "recovery-spins"],
  ["preset-endurance", "Zone 2 Endurance", WORKOUT_CATEGORY_BASE, "base-endurance"],
  ["preset-long-ride", "Long Ride 90", WORKOUT_CATEGORY_BASE, "base-endurance"],
  ["preset-tempo", "Tempo Cruise", WORKOUT_CATEGORY_TEMPO, "tempo-rides"],
  ["preset-sweetspot", "Sweet Spot", WORKOUT_CATEGORY_SWEET_SPOT, "sweet-spot-classic"],
  ["preset-threshold", "2x10 Threshold", WORKOUT_CATEGORY_THRESHOLD, "threshold-classic"],
  ["preset-overunders", "Over-Under Threshold", WORKOUT_CATEGORY_THRESHOLD, "threshold-over-under"],
  ["preset-ftp-builder", "FTP Builder 3x12", WORKOUT_CATEGORY_THRESHOLD, "threshold-classic"],
  ["preset-vo2-short", "VO2 Max 30/15s", WORKOUT_CATEGORY_VO2_MAX, "vo2-micro"],
  ["preset-vo2-long", "VO2 Max 5x4", WORKOUT_CATEGORY_VO2_MAX, "vo2-classic"],
  ["preset-sprint", "Sprint Starts 6x15s", WORKOUT_CATEGORY_SPRINT, "sprint-intervals"],
  ["preset-anaerobic", "Anaerobic Power 8x1", WORKOUT_CATEGORY_SPRINT, "sprint-intervals"],
  ["preset-rolling-hills", "Rolling Hills", WORKOUT_CATEGORY_CLIMB, "climb-hills"],
  ["preset-alpine-climb", "Alpine Climb", WORKOUT_CATEGORY_CLIMB, "climb-summit"],
  ["preset-hill-repeats", "Hill Repeats", WORKOUT_CATEGORY_CLIMB, "climb-hills"],
  ["preset-mixed-race", "Mixed Race Sim", WORKOUT_CATEGORY_MIXED, "mixed-race"],
  ["preset-recovery-spin-10", "Ten-Minute Flush", WORKOUT_CATEGORY_RECOVERY, "recovery-spins"],
  ["preset-cadence-drills", "Cadence Drill Spin", WORKOUT_CATEGORY_BASE, "base-endurance"],
  ["preset-progressive-long-ride", "Progressive Long Ride", WORKOUT_CATEGORY_BASE, "base-endurance"],
  ["preset-tempo-surges", "Tempo With Surges", WORKOUT_CATEGORY_TEMPO, "tempo-rides"],
  ["preset-sweetspot-2x15", "Sweet Spot 2x15", WORKOUT_CATEGORY_SWEET_SPOT, "sweet-spot-classic"],
  [
    "preset-sweetspot-overunders",
    "Sweet Spot Over-Under",
    WORKOUT_CATEGORY_SWEET_SPOT,
    "sweet-spot-over-under",
  ],
  [
    "preset-sweetspot-staircase",
    "Sweet Spot Staircase",
    WORKOUT_CATEGORY_SWEET_SPOT,
    "sweet-spot-classic",
  ],
  ["preset-threshold-2x20", "Threshold 2x20", WORKOUT_CATEGORY_THRESHOLD, "threshold-classic"],
  ["preset-threshold-ramps", "Threshold Ramps", WORKOUT_CATEGORY_THRESHOLD, "threshold-classic"],
  ["preset-vo2-4x4", "VO2 Max 4x4", WORKOUT_CATEGORY_VO2_MAX, "vo2-classic"],
  ["preset-vo2-40-20", "VO2 40/20 Micros", WORKOUT_CATEGORY_VO2_MAX, "vo2-micro"],
  ["preset-neuro-sprints", "Neuromuscular Sprints", WORKOUT_CATEGORY_SPRINT, "sprint-intervals"],
  ["preset-microbursts", "Microbursts 2x8", WORKOUT_CATEGORY_SPRINT, "sprint-intervals"],
  ["preset-mountain-updown", "Mountain Up & Down", WORKOUT_CATEGORY_CLIMB, "climb-summit"],
  [
    "preset-low-cadence-grind",
    "Low-Cadence Grind",
    WORKOUT_CATEGORY_CLIMB,
    "climb-summit",
  ],
  ["preset-twin-peaks", "Twin Peaks", WORKOUT_CATEGORY_CLIMB, "climb-summit"],
  ["preset-tempo-climbs-3x6", "Tempo Climbs 3x6", WORKOUT_CATEGORY_CLIMB, "climb-hills"],
  ["preset-rolling-descents", "Rolling Descents", WORKOUT_CATEGORY_CLIMB, "climb-hills"],
  ["preset-staircase-summit", "Staircase Summit", WORKOUT_CATEGORY_CLIMB, "climb-summit"],
  ["preset-power-climbs", "Power Climbs", WORKOUT_CATEGORY_CLIMB, "climb-summit"],
];

const PRESET_LIBRARY: Workout[] = PRESET_ROWS.map(([id, name, category]) => ({
  id,
  name,
  category,
  difficulty: WORKOUT_DIFFICULTY_MODERATE,
  steps: [ergStep(600, 150)],
}));

// ---- Synthetic library with known FTP-aware effective difficulties --------
// Effective tiers at 200 W:
//   Easy:    warmup, recovery, invalidMeta        (3)
//   Moderate: legacy                              (1)
//   Hard:    sweetSpot, threshold, climb, mixed, longRide, metadataOnly (6)
//   Extreme: anaerobic                            (1)

const presetWarmup: Workout = {
  id: "preset-warmup",
  name: "Warm Up",
  category: WORKOUT_CATEGORY_WARMUP,
  difficulty: WORKOUT_DIFFICULTY_EASY,
  description: "Short opener to wake the legs",
  steps: [ergStep(300, 100)],
};
const presetRecovery: Workout = {
  id: "preset-recovery",
  name: "Active Recovery Spin",
  category: WORKOUT_CATEGORY_RECOVERY,
  difficulty: WORKOUT_DIFFICULTY_EASY,
  steps: [ergStep(1200, 100)],
};
const presetSweetSpot: Workout = {
  id: "preset-sweetspot",
  name: "Sweet Spot",
  category: WORKOUT_CATEGORY_SWEET_SPOT,
  difficulty: WORKOUT_DIFFICULTY_MODERATE,
  description: "Three eight-minute blocks just below threshold",
  steps: [ergStep(2520, 175)],
};
const presetThreshold: Workout = {
  id: "preset-threshold",
  name: "2x10 Threshold",
  category: WORKOUT_CATEGORY_THRESHOLD,
  difficulty: WORKOUT_DIFFICULTY_HARD,
  steps: [ergStep(1920, 200)],
};
const presetAnaerobic: Workout = {
  id: "preset-anaerobic",
  name: "Anaerobic Power 8x1",
  category: WORKOUT_CATEGORY_SPRINT,
  difficulty: WORKOUT_DIFFICULTY_EXTREME,
  steps: [ergStep(2400, 350)],
};
const presetAlpineClimb: Workout = {
  id: "preset-alpine-climb",
  name: "Alpine Climb",
  category: WORKOUT_CATEGORY_CLIMB,
  difficulty: WORKOUT_DIFFICULTY_HARD,
  steps: [simStep(3360)],
};
const presetMixedRace: Workout = {
  id: "preset-mixed-race",
  name: "Mixed Race Sim",
  category: WORKOUT_CATEGORY_MIXED,
  difficulty: WORKOUT_DIFFICULTY_HARD,
  steps: [ergStep(1000, 150), simStep(1250)],
};
const presetLongRide: Workout = {
  id: "preset-long-ride",
  name: "Long Ride 90",
  category: WORKOUT_CATEGORY_BASE,
  difficulty: WORKOUT_DIFFICULTY_MODERATE,
  steps: [ergStep(5400, 150)],
};
const legacyCustom: Workout = {
  id: "w1",
  name: "Legacy Session",
  steps: [ergStep(1800, 150)],
};
const invalidMeta: Workout = {
  id: "w2",
  name: "Bad Metadata",
  category: 999,
  difficulty: 999,
  description: "",
  steps: [ergStep(600, 150)],
};
const metadataOnly: Workout = {
  id: "w3",
  name: "No Step Notes",
  category: WORKOUT_CATEGORY_GENERAL,
  difficulty: WORKOUT_DIFFICULTY_HARD,
  steps: [],
};

const LIBRARY: Workout[] = [
  presetWarmup,
  presetRecovery,
  presetSweetSpot,
  presetThreshold,
  presetAnaerobic,
  presetAlpineClimb,
  presetMixedRace,
  presetLongRide,
  legacyCustom,
  invalidMeta,
  metadataOnly,
];

function state(patch: Partial<WorkoutExplorerState> = {}): WorkoutExplorerState {
  return { ...createDefaultExplorerState(), ...patch };
}

function ids(workouts: readonly Workout[]): string[] {
  return workouts.map((w) => w.id);
}

function categoryCounts(view: ReturnType<typeof selectWorkoutExplorer>): Array<[string, number]> {
  return view.categories.map((entry) => [entry.category.key, entry.count]);
}

function sectionCounts(
  view: ReturnType<typeof selectWorkoutExplorer>,
  categoryKey: string,
): Array<[string, number]> {
  const entry = view.categories.find((candidate) => candidate.category.key === categoryKey);
  return entry ? entry.sections.map((section) => [section.subcategory.id, section.count]) : [];
}

describe("Explorer default view and sidebar overview", () => {
  it("defaults to Sweet Spot / Classic Blocks with the 38-preset sidebar counts (mockup parity)", () => {
    const view = selectWorkoutExplorer(PRESET_LIBRARY, createDefaultExplorerState());
    expect(DEFAULT_EXPLORER_SECTION_ID).toBe("sweet-spot-classic");
    expect(view.state).toEqual({
      query: "",
      sectionId: "sweet-spot-classic",
      filters: { difficulty: "all", duration: "all" },
    });
    expect(view.category.category.label).toBe("Sweet Spot");
    expect(view.category.category.blurb).toBe("FTP gains with less fatigue than threshold");
    expect(view.section.subcategory.label).toBe("Classic Blocks");
    expect(view.workouts.map((w) => w.name)).toEqual([
      "Sweet Spot",
      "Sweet Spot 2x15",
      "Sweet Spot Staircase",
    ]);
    expect(view.section.count).toBe(3);
    expect(view.total).toBe(38);
    expect(view.shown).toBe(38);
    expect(view.activeFilters).toBe(0);
    expect(view.hasQuery).toBe(false);
    expect(view.ftpW).toBe(200);

    // Every category is always listed in catalog order, including General 0.
    expect(categoryCounts(view)).toEqual([
      ["base", 4],
      ["recovery", 2],
      ["tempo", 2],
      ["sweet-spot", 4],
      ["threshold", 5],
      ["vo2-max", 4],
      ["sprint", 4],
      ["climb", 10],
      ["mixed", 1],
      ["warmup", 2],
      ["general", 0],
    ]);
    expect(view.categories.map((entry) => entry.category.label)).toEqual(
      WORKOUT_CATEGORIES.map((category) => category.label),
    );
    // All 15 taxonomy sections stay visible (empty ones included) and sum up.
    const allSections = view.categories.flatMap((entry) => entry.sections);
    expect(allSections).toHaveLength(WORKOUT_SUBCATEGORIES.length);
    expect(allSections.reduce((sum, section) => sum + section.count, 0)).toBe(38);

    expect(sectionCounts(view, "sweet-spot")).toEqual([
      ["sweet-spot-classic", 3],
      ["sweet-spot-over-under", 1],
    ]);
    expect(sectionCounts(view, "threshold")).toEqual([
      ["threshold-classic", 4],
      ["threshold-over-under", 1],
    ]);
    expect(sectionCounts(view, "vo2-max")).toEqual([
      ["vo2-classic", 2],
      ["vo2-micro", 2],
    ]);
    expect(sectionCounts(view, "climb")).toEqual([
      ["climb-hills", 4],
      ["climb-summit", 6],
    ]);
    expect(sectionCounts(view, "general")).toEqual([["general-custom", 0]]);
    // Classic Blocks excludes the Over-Under preset.
    expect(ids(view.workouts)).not.toContain("preset-sweetspot-overunders");
    expect(
      ids(view.categories.find((entry) => entry.category.key === "sweet-spot")!.sections[1].workouts),
    ).toEqual(["preset-sweetspot-overunders"]);
  });

  it("difficulty option counts default to All / Easy / Moderate / Hard / Extreme at the rider FTP", () => {
    const view = selectWorkoutExplorer(PRESET_LIBRARY, createDefaultExplorerState());
    expect(view.difficultyAllCount).toBe(38);
    const total = Object.values(view.difficultyCounts).reduce((sum, count) => sum + count, 0);
    expect(total).toBe(38);
    expect(Object.keys(view.difficultyCounts).map(Number)).toEqual([
      WORKOUT_DIFFICULTY_EASY,
      WORKOUT_DIFFICULTY_MODERATE,
      WORKOUT_DIFFICULTY_HARD,
      WORKOUT_DIFFICULTY_EXTREME,
    ]);
  });

  it("handles an empty library without inventing sections", () => {
    const view = selectWorkoutExplorer([], createDefaultExplorerState());
    expect(view.total).toBe(0);
    expect(view.shown).toBe(0);
    expect(view.categories).toHaveLength(WORKOUT_CATEGORIES.length);
    expect(view.categories.every((entry) => entry.count === 0)).toBe(true);
    expect(view.categories.every((entry) => entry.sections.every((s) => s.count === 0))).toBe(true);
    expect(view.category.category.key).toBe("sweet-spot");
    expect(view.section.subcategory.id).toBe("sweet-spot-classic");
    expect(view.workouts).toEqual([]);
    expect(view.difficultyAllCount).toBe(0);
    expect(view.difficultyCounts).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 0,
      [WORKOUT_DIFFICULTY_MODERATE]: 0,
      [WORKOUT_DIFFICULTY_HARD]: 0,
      [WORKOUT_DIFFICULTY_EXTREME]: 0,
    });
  });
});

describe("Explorer search", () => {
  it("tokenizes case-insensitively on letters/digits and ignores punctuation", () => {
    expect(searchTokens("  Sweet-Spot  OVER/under ")).toEqual(["sweet", "spot", "over", "under"]);
    expect(searchTokens("ERG+SIM 40/20")).toEqual(["erg", "sim", "40", "20"]);
    expect(searchTokens("  --- ")).toEqual([]);
    expect(searchTokens("")).toEqual([]);
  });

  it("matches names, ids, descriptions, category/section labels and clock tokens by token prefix", () => {
    expect(workoutMatchesSearch(presetSweetSpot, "SWEET 2x")).toBe(false);
    const sweetSpot2x15 = PRESET_LIBRARY.find((w) => w.id === "preset-sweetspot-2x15")!;
    expect(workoutMatchesSearch(sweetSpot2x15, "SWEET 2x")).toBe(true);
    expect(workoutMatchesSearch(presetSweetSpot, "spot sweet")).toBe(true);
    // Unspaced "sweetspot" matches through the preset id.
    expect(workoutMatchesSearch(presetSweetSpot, "sweetspot")).toBe(true);
    // Description and category/section labels.
    expect(workoutMatchesSearch(presetSweetSpot, "eight-minute")).toBe(true);
    expect(workoutMatchesSearch(presetSweetSpot, "below")).toBe(true); // description
    expect(workoutMatchesSearch(presetWarmup, "opener")).toBe(true); // category label
    expect(workoutMatchesSearch(presetWarmup, "wake")).toBe(true); // description
    // Free-text blurbs are not searched, so "fatigue" does not drag in Sweet
    // Spot rows from its category blurb.
    expect(workoutMatchesSearch(presetSweetSpot, "fatigue")).toBe(false);
    expect(workoutMatchesSearch(presetAnaerobic, "sprint")).toBe(true); // category label
    expect(workoutMatchesSearch(presetAnaerobic, "power")).toBe(true); // name
    expect(workoutMatchesSearch(presetSweetSpot, "classic")).toBe(true); // section label
    expect(workoutMatchesSearch(presetSweetSpot, "blocks")).toBe(true); // section label
    expect(workoutMatchesSearch(presetMixedRace, "race simulation")).toBe(true);
    // Short prefixes work ("thresh" -> Threshold), unrelated words do not.
    expect(workoutMatchesSearch(presetThreshold, "thresh")).toBe(true);
    expect(workoutMatchesSearch(presetThreshold, "sweet")).toBe(false);
    expect(workoutMatchesSearch(presetSweetSpot, "energy")).toBe(false);
    // Whole-word prefix for mode tokens avoids "erg" inside "energy".
    expect(workoutMatchesSearch(presetWarmup, "erg")).toBe(true);
    expect(workoutMatchesSearch(presetWarmup, "sim")).toBe(false);
    // Duration clock token ("42:00" for 2520 s).
    expect(workoutMatchesSearch(presetSweetSpot, "42:00")).toBe(true);
    expect(workoutMatchesSearch(presetSweetSpot, "42 00")).toBe(true);
    // Preset / custom tags.
    expect(workoutMatchesSearch(presetSweetSpot, "preset")).toBe(true);
    expect(workoutMatchesSearch(legacyCustom, "preset")).toBe(false);
    expect(workoutMatchesSearch(legacyCustom, "custom")).toBe(true);
    // Empty / punctuation-only queries match everything.
    expect(workoutMatchesSearch(presetThreshold, "")).toBe(true);
    expect(workoutMatchesSearch(presetThreshold, "  —  ")).toBe(true);
  });

  it("matches ERG / SIM / mixed mode words and the FTP-aware effective difficulty label", () => {
    expect(workoutMatchesSearch(presetWarmup, "erg", 200)).toBe(true);
    expect(workoutMatchesSearch(presetWarmup, "sim", 200)).toBe(false);
    expect(workoutMatchesSearch(presetAlpineClimb, "sim", 200)).toBe(true);
    expect(workoutMatchesSearch(presetAlpineClimb, "erg", 200)).toBe(false);
    expect(workoutMatchesSearch(presetMixedRace, "erg", 200)).toBe(true);
    expect(workoutMatchesSearch(presetMixedRace, "sim", 200)).toBe(true);
    expect(workoutMatchesSearch(presetMixedRace, "mixed", 200)).toBe(true);
    expect(workoutMatchesSearch(presetWarmup, "mixed", 200)).toBe(false);

    // Sweet Spot reads Hard at 200 W and Moderate at 250 W; search follows.
    expect(workoutMatchesSearch(presetSweetSpot, "hard", 200)).toBe(true);
    expect(workoutMatchesSearch(presetSweetSpot, "hard", 250)).toBe(false);
    expect(workoutMatchesSearch(presetSweetSpot, "moderate", 250)).toBe(true);
    expect(workoutMatchesSearch(presetSweetSpot, "moderate", 200)).toBe(false);
  });

  it("auto-selects the first matching category/section while keeping an explicit non-empty selection", () => {
    // Searching "threshold" leaves Sweet Spot Classic empty and jumps to
    // Threshold / Classic Blocks (the first matching section).
    const threshold = selectWorkoutExplorer(
      PRESET_LIBRARY,
      state({ query: "threshold" }),
    );
    expect(threshold.category.category.key).toBe("threshold");
    expect(threshold.section.subcategory.id).toBe("threshold-classic");
    expect(threshold.workouts.map((w) => w.name)).toEqual([
      "2x10 Threshold",
      "FTP Builder 3x12",
      "Threshold 2x20",
      "Threshold Ramps",
    ]);
    expect(threshold.section.count).toBe(4);
    expect(threshold.shown).toBe(5);
    expect(threshold.total).toBe(38);
    expect(threshold.hasQuery).toBe(true);
    expect(threshold.state.sectionId).toBe("threshold-classic");
    expect(categoryCounts(threshold)).toEqual([
      ["base", 0],
      ["recovery", 0],
      ["tempo", 0],
      ["sweet-spot", 0],
      ["threshold", 5],
      ["vo2-max", 0],
      ["sprint", 0],
      ["climb", 0],
      ["mixed", 0],
      ["warmup", 0],
      ["general", 0],
    ]);
    expect(sectionCounts(threshold, "threshold")).toEqual([
      ["threshold-classic", 4],
      ["threshold-over-under", 1],
    ]);

    // Searching "over" keeps Sweet Spot but switches within the category to
    // Over-Under, since Classic Blocks has no match.
    const over = selectWorkoutExplorer(PRESET_LIBRARY, state({ query: "over" }));
    expect(over.category.category.key).toBe("sweet-spot");
    expect(over.section.subcategory.id).toBe("sweet-spot-over-under");
    expect(over.workouts.map((w) => w.name)).toEqual(["Sweet Spot Over-Under"]);
    expect(sectionCounts(over, "sweet-spot")).toEqual([
      ["sweet-spot-classic", 0],
      ["sweet-spot-over-under", 1],
    ]);
    expect(sectionCounts(over, "threshold")).toEqual([
      ["threshold-classic", 0],
      ["threshold-over-under", 1],
    ]);
    expect(over.shown).toBe(2);

    // An explicit selection that still has matches wins over the default.
    const explicit = selectWorkoutExplorer(
      PRESET_LIBRARY,
      state({ query: "climb", sectionId: "climb-hills" }),
    );
    expect(explicit.category.category.key).toBe("climb");
    expect(explicit.section.subcategory.id).toBe("climb-hills");
    expect(explicit.workouts.map((w) => w.name)).toEqual([
      "Rolling Hills",
      "Hill Repeats",
      "Tempo Climbs 3x6",
      "Rolling Descents",
    ]);

    // Searching "vo2" jumps to the first section of VO2 Max (Classic Intervals).
    const vo2 = selectWorkoutExplorer(PRESET_LIBRARY, state({ query: "VO2" }));
    expect(vo2.category.category.key).toBe("vo2-max");
    expect(vo2.section.subcategory.id).toBe("vo2-classic");
    expect(vo2.workouts.map((w) => w.name)).toEqual(["VO2 Max 5x4", "VO2 Max 4x4"]);
    expect(sectionCounts(vo2, "vo2-max")).toEqual([
      ["vo2-classic", 2],
      ["vo2-micro", 2],
    ]);

    // "micro" matches the Micro-intervals section (2 VO2 presets), the
    // Sprints & Microbursts section label (all 4 sprint presets) and the
    // Microbursts name inside it; VO2 Max is the first matching category.
    const micro = selectWorkoutExplorer(PRESET_LIBRARY, state({ query: "micro" }));
    expect(micro.section.subcategory.id).toBe("vo2-micro");
    expect(micro.workouts.map((w) => w.name)).toEqual(["VO2 Max 30/15s", "VO2 40/20 Micros"]);
    expect(micro.shown).toBe(6);
    expect(categoryCounts(micro).filter(([, count]) => count > 0)).toEqual([
      ["vo2-max", 2],
      ["sprint", 4],
    ]);
  });

  it("keeps the current selection and reports zero matches when nothing matches", () => {
    const none = selectWorkoutExplorer(
      PRESET_LIBRARY,
      state({ query: "zzzz", sectionId: "threshold-over-under" }),
    );
    expect(none.shown).toBe(0);
    expect(none.section.count).toBe(0);
    expect(none.workouts).toEqual([]);
    // Nothing matched anywhere: do not move away from the rider's selection.
    expect(none.state.sectionId).toBe("threshold-over-under");
    expect(none.category.category.key).toBe("threshold");
    expect(none.section.subcategory.id).toBe("threshold-over-under");
    expect(none.hasQuery).toBe(true);
    expect(categoryCounts(none).every(([, count]) => count === 0)).toBe(true);
    // Difficulty options show 0 everywhere under the unmatched query.
    expect(none.difficultyAllCount).toBe(0);
    expect(Object.values(none.difficultyCounts).every((count) => count === 0)).toBe(true);
  });

  it("treats a punctuation-only query as no search and keeps the selection", () => {
    const view = selectWorkoutExplorer(
      PRESET_LIBRARY,
      state({ query: "  --- ", sectionId: "mixed-race" }),
    );
    expect(view.hasQuery).toBe(false);
    expect(view.shown).toBe(38);
    expect(view.section.subcategory.id).toBe("mixed-race");
    expect(view.workouts.map((w) => w.name)).toEqual(["Mixed Race Sim"]);
  });
});

describe("Explorer selection resolution", () => {
  it("falls back to the default section for an unknown section id", () => {
    const view = selectWorkoutExplorer(LIBRARY, state({ sectionId: "does-not-exist" }));
    expect(view.state.sectionId).toBe("sweet-spot-classic");
    expect(view.category.category.key).toBe("sweet-spot");
    expect(view.section.subcategory.id).toBe("sweet-spot-classic");
    expect(ids(view.workouts)).toEqual(["preset-sweetspot"]);
  });

  it("keeps an explicit selection when it has matches, even if another category is earlier", () => {
    const view = selectWorkoutExplorer(LIBRARY, state({ sectionId: "sprint-intervals" }));
    expect(view.category.category.key).toBe("sprint");
    expect(view.section.subcategory.id).toBe("sprint-intervals");
    expect(ids(view.workouts)).toEqual(["preset-anaerobic"]);
    expect(view.categories.map((entry) => [entry.category.key, entry.count])).toEqual([
      ["base", 1],
      ["recovery", 1],
      ["tempo", 0],
      ["sweet-spot", 1],
      ["threshold", 1],
      ["vo2-max", 0],
      ["sprint", 1],
      ["climb", 1],
      ["mixed", 1],
      ["warmup", 1],
      ["general", 3],
    ]);
  });

  it("prefers a matching sibling section inside the selected category, then the first matching category", () => {
    // Sweet Spot / Over-Under is selected but has no workout; Classic Blocks does.
    const sibling = selectWorkoutExplorer(
      PRESET_LIBRARY,
      state({ sectionId: "sweet-spot-over-under", query: "classic" }),
    );
    expect(sibling.category.category.key).toBe("sweet-spot");
    expect(sibling.section.subcategory.id).toBe("sweet-spot-classic");
    expect(sibling.workouts.map((w) => w.name)).toEqual([
      "Sweet Spot",
      "Sweet Spot 2x15",
      "Sweet Spot Staircase",
    ]);
    expect(sibling.shown).toBe(9); // 3 Sweet Spot + 4 Threshold + 2 VO2 classic

    // Sweet Spot has no match at all for "recovery": jump to the first matching
    // category in catalog order (Recovery).
    const firstMatching = selectWorkoutExplorer(PRESET_LIBRARY, state({ query: "recovery" }));
    expect(firstMatching.category.category.key).toBe("recovery");
    expect(firstMatching.section.subcategory.id).toBe("recovery-spins");
    expect(firstMatching.workouts.map((w) => w.name)).toEqual([
      "Active Recovery Spin",
      "Ten-Minute Flush",
    ]);
    // "mixed" matches the Summit & Mixed section too, so Climb wins the
    // catalog-order tie ahead of the Mixed / Race category itself.
    const mixed = selectWorkoutExplorer(PRESET_LIBRARY, state({ query: "mixed" }));
    expect(mixed.category.category.key).toBe("climb");
    expect(mixed.section.subcategory.id).toBe("climb-summit");
    expect(mixed.shown).toBe(7);
  });

  it("shows Custom workouts when the Custom category is selected", () => {
    const general = selectWorkoutExplorer(LIBRARY, state({ sectionId: "general-custom" }));
    expect(general.category.category.key).toBe("general");
    expect(general.section.subcategory.label).toBe("Custom");
    expect(ids(general.workouts)).toEqual(["w1", "w2", "w3"]);
    expect(general.section.count).toBe(3);

    // Legacy, invalid metadata and no-step rows also land there under search.
    const custom = selectWorkoutExplorer(
      LIBRARY,
      state({ sectionId: "base-endurance", query: "custom" }),
    );
    expect(custom.category.category.key).toBe("general");
    expect(custom.section.subcategory.id).toBe("general-custom");
    expect(ids(custom.workouts)).toEqual(["w1", "w2", "w3"]);
    // w2's description is empty, but its custom tag + Custom category/section labels match.
    expect(custom.shown).toBe(3);
  });
});

describe("Explorer filters, facets and FTP re-rating", () => {
  it("filters the selected section by effective difficulty and duration and updates sidebar counts", () => {
    // Hard at 200 W: Base, Sweet Spot, Threshold, Climb, Mixed and General
    // each keep one matching workout; the default Sweet Spot section survives.
    const hard = selectWorkoutExplorer(LIBRARY, state({ filters: { difficulty: WORKOUT_DIFFICULTY_HARD, duration: "all" } }), 200);
    expect(hard.category.category.key).toBe("sweet-spot");
    expect(hard.section.subcategory.id).toBe("sweet-spot-classic");
    expect(ids(hard.workouts)).toEqual(["preset-sweetspot"]);
    expect(hard.shown).toBe(6);
    expect(hard.activeFilters).toBe(1);
    expect(categoryCounts(hard)).toEqual([
      ["base", 1],
      ["recovery", 0],
      ["tempo", 0],
      ["sweet-spot", 1],
      ["threshold", 1],
      ["vo2-max", 0],
      ["sprint", 0],
      ["climb", 1],
      ["mixed", 1],
      ["warmup", 0],
      ["general", 1],
    ]);
    // Difficulty counts ignore the active difficulty, so every tier is visible.
    expect(hard.difficultyCounts).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 3,
      [WORKOUT_DIFFICULTY_MODERATE]: 1,
      [WORKOUT_DIFFICULTY_HARD]: 6,
      [WORKOUT_DIFFICULTY_EXTREME]: 1,
    });
    expect(hard.difficultyAllCount).toBe(11);

    // Duration 40–60 min keeps sweetSpot and climb only (both Hard at 200 W).
    const time = selectWorkoutExplorer(
      LIBRARY,
      state({ filters: { difficulty: "all", duration: "40-60" } }),
      200,
    );
    expect(ids(time.workouts)).toEqual(["preset-sweetspot"]);
    expect(time.shown).toBe(2);
    expect(time.activeFilters).toBe(1);
    expect(time.difficultyAllCount).toBe(2);
    expect(time.difficultyCounts).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 0,
      [WORKOUT_DIFFICULTY_MODERATE]: 0,
      [WORKOUT_DIFFICULTY_HARD]: 2,
      [WORKOUT_DIFFICULTY_EXTREME]: 0,
    });

    // Hard + ≤20 min: Sweet Spot empties; only metadata-only General row fits.
    const combined = selectWorkoutExplorer(
      LIBRARY,
      state({ filters: { difficulty: WORKOUT_DIFFICULTY_HARD, duration: "under-20" } }),
      200,
    );
    expect(combined.category.category.key).toBe("general");
    expect(combined.section.subcategory.id).toBe("general-custom");
    expect(ids(combined.workouts)).toEqual(["w3"]);
    expect(combined.shown).toBe(1);
    expect(combined.activeFilters).toBe(2);
    expect(combined.difficultyCounts).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 3,
      [WORKOUT_DIFFICULTY_MODERATE]: 0,
      [WORKOUT_DIFFICULTY_HARD]: 1,
      [WORKOUT_DIFFICULTY_EXTREME]: 0,
    });
    expect(combined.difficultyAllCount).toBe(4);
  });

  it("re-rates effective difficulty, option counts and selection fallback when FTP changes", () => {
    const hardFilters = { difficulty: WORKOUT_DIFFICULTY_HARD, duration: "all" as const };
    // At 200 W Sweet Spot is Hard and stays selected.
    const at200 = selectWorkoutExplorer(LIBRARY, state({ filters: hardFilters }), 200);
    expect(at200.ftpW).toBe(200);
    expect(at200.section.subcategory.id).toBe("sweet-spot-classic");
    expect(ids(at200.workouts)).toEqual(["preset-sweetspot"]);

    // At 250 W Sweet Spot and Threshold soften to Moderate; Base / Endurance is
    // the first category that still has a Hard workout.
    const at250 = selectWorkoutExplorer(LIBRARY, state({ filters: hardFilters }), 250);
    expect(at250.ftpW).toBe(250);
    expect(at250.category.category.key).toBe("base");
    expect(at250.section.subcategory.id).toBe("base-endurance");
    expect(ids(at250.workouts)).toEqual(["preset-long-ride"]);
    expect(at250.shown).toBe(4);
    expect(at250.difficultyCounts).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 3,
      [WORKOUT_DIFFICULTY_MODERATE]: 3,
      [WORKOUT_DIFFICULTY_HARD]: 4,
      [WORKOUT_DIFFICULTY_EXTREME]: 1,
    });
    expect(at250.difficultyAllCount).toBe(11);

    // At 150 W Sweet Spot becomes Extreme; Moderate now matches only w2.
    const extreme150 = selectWorkoutExplorer(
      LIBRARY,
      state({ filters: { difficulty: WORKOUT_DIFFICULTY_EXTREME, duration: "all" } }),
      150,
    );
    expect(categoryCounts(extreme150)).toEqual([
      ["base", 1],
      ["recovery", 0],
      ["tempo", 0],
      ["sweet-spot", 1],
      ["threshold", 1],
      ["vo2-max", 0],
      ["sprint", 1],
      ["climb", 0],
      ["mixed", 0],
      ["warmup", 0],
      ["general", 0],
    ]);
    expect(extreme150.category.category.key).toBe("sweet-spot");
    expect(extreme150.workouts.map((w) => w.id)).toEqual(["preset-sweetspot"]);
    expect(extreme150.shown).toBe(4);
    expect(extreme150.difficultyCounts).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 2,
      [WORKOUT_DIFFICULTY_MODERATE]: 1,
      [WORKOUT_DIFFICULTY_HARD]: 4,
      [WORKOUT_DIFFICULTY_EXTREME]: 4,
    });

    const moderate150 = selectWorkoutExplorer(
      LIBRARY,
      state({ filters: { difficulty: WORKOUT_DIFFICULTY_MODERATE, duration: "all" } }),
      150,
    );
    expect(moderate150.category.category.key).toBe("general");
    expect(moderate150.section.subcategory.id).toBe("general-custom");
    expect(ids(moderate150.workouts)).toEqual(["w2"]);

    // Out-of-range / non-finite FTP clamps to the preference bounds.
    expect(selectWorkoutExplorer(LIBRARY, state(), 1000).ftpW).toBe(600);
    expect(selectWorkoutExplorer(LIBRARY, state(), Number.NaN).ftpW).toBe(200);
  });

  it("combines search with difficulty/time and counts only the search-matched pool", () => {
    const filters = { difficulty: WORKOUT_DIFFICULTY_HARD, duration: "all" as const };
    // Over-Under preset fixture in PRESET_LIBRARY is Easy at 200 W, so search
    // facets over the synthetic library instead: "sweet" matches only sweetSpot.
    const view = selectWorkoutExplorer(LIBRARY, state({ query: "sweet", filters }), 200);
    expect(view.category.category.key).toBe("sweet-spot");
    expect(view.section.subcategory.id).toBe("sweet-spot-classic");
    expect(ids(view.workouts)).toEqual(["preset-sweetspot"]);
    expect(view.shown).toBe(1);
    expect(view.difficultyAllCount).toBe(1);
    expect(view.difficultyCounts).toEqual({
      [WORKOUT_DIFFICULTY_EASY]: 0,
      [WORKOUT_DIFFICULTY_MODERATE]: 0,
      [WORKOUT_DIFFICULTY_HARD]: 1,
      [WORKOUT_DIFFICULTY_EXTREME]: 0,
    });

    // "sweet" + Extreme finds nothing; selection stays on Sweet Spot and the
    // explorer reports the empty state with the search kept intact.
    const empty = selectWorkoutExplorer(
      LIBRARY,
      state({ query: "sweet", filters: { difficulty: WORKOUT_DIFFICULTY_EXTREME, duration: "all" } }),
      200,
    );
    expect(empty.shown).toBe(0);
    expect(empty.hasQuery).toBe(true);
    expect(empty.activeFilters).toBe(1);
    expect(empty.section.subcategory.id).toBe("sweet-spot-classic");
    expect(empty.workouts).toEqual([]);
    expect(empty.difficultyAllCount).toBe(1);
    expect(empty.difficultyCounts[WORKOUT_DIFFICULTY_HARD]).toBe(1);

    // "sprint" matches the Sprint category label (anaerobic preset, Extreme).
    const sprint = selectWorkoutExplorer(
      LIBRARY,
      state({ query: "sprint", filters: { difficulty: WORKOUT_DIFFICULTY_EXTREME, duration: "all" } }),
      200,
    );
    expect(sprint.category.category.key).toBe("sprint");
    expect(sprint.section.subcategory.id).toBe("sprint-intervals");
    expect(ids(sprint.workouts)).toEqual(["preset-anaerobic"]);
    expect(sprint.shown).toBe(1);

    // State objects are not mutated by selection resolution.
    const original = state();
    const snapshot = JSON.stringify(original);
    selectWorkoutExplorer(PRESET_LIBRARY, state({ query: "over" }));
    expect(JSON.stringify(original)).toBe(snapshot);
  });
});
