// Rider-facing section taxonomy for the workout library. The backend protocol
// stores only a top-level category, so library sections are derived here:
// built-in presets map by stable id + category, while custom, legacy and
// edited workouts fall back to structural rules that always land in their own
// top-level category (never dropping a workout from the library).
//
// The taxonomy is deliberately small: most categories are a single section
// (the library renders the category itself as the open/close button), and only
// categories with distinct session types split into two section buttons.
import type { Workout, WorkoutStep } from "./protocol";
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
} from "./protocol.generated";
import { isSimStep, workoutClassification } from "./workout";

export interface WorkoutSubcategoryInfo {
  /** Stable, globally unique id used for DOM ids and open-section state. */
  id: string;
  /** Top-level WORKOUT_CATEGORY_* id this section belongs to. */
  category: number;
  label: string;
  blurb: string;
}

// Catalog order: categories in WORKOUT_CATEGORIES order, sections from
// classic/easier to more specialised. Empty sections are never rendered, so
// the catalog doubles as deterministic ordering metadata. Categories with one
// section use the category heading itself as the button; the label/blurb here
// still documents the distinct section for tests and accessibility hooks.
export const WORKOUT_SUBCATEGORIES: readonly WorkoutSubcategoryInfo[] = [
  // Base / Endurance — one section: steady base rides, drills and long rides.
  {
    id: "base-endurance",
    category: WORKOUT_CATEGORY_BASE,
    label: "Endurance",
    blurb: "Zone 2 base rides, cadence drills and long rides",
  },

  // Recovery — one section.
  {
    id: "recovery-spins",
    category: WORKOUT_CATEGORY_RECOVERY,
    label: "Recovery Spins",
    blurb: "Easy spins to flush the legs and bounce back",
  },

  // Tempo — one section.
  {
    id: "tempo-rides",
    category: WORKOUT_CATEGORY_TEMPO,
    label: "Tempo & Surges",
    blurb: "Steady tempo blocks and tempo with surges",
  },

  // Sweet Spot — classic timed blocks (incl. staircase) vs over-under.
  {
    id: "sweet-spot-classic",
    category: WORKOUT_CATEGORY_SWEET_SPOT,
    label: "Classic Blocks",
    blurb: "Timed sweet-spot blocks, long sets and staircases",
  },
  {
    id: "sweet-spot-over-under",
    category: WORKOUT_CATEGORY_SWEET_SPOT,
    label: "Over-Under",
    blurb: "Alternate just above and just below sweet spot",
  },

  // Threshold — classic blocks (incl. 2x20, builders and ramps) vs over-under.
  {
    id: "threshold-classic",
    category: WORKOUT_CATEGORY_THRESHOLD,
    label: "Classic Blocks",
    blurb: "Square-wave blocks, 2x20s, FTP builders and ramps",
  },
  {
    id: "threshold-over-under",
    category: WORKOUT_CATEGORY_THRESHOLD,
    label: "Over-Under",
    blurb: "Surge above FTP, then settle just below it",
  },

  // VO2 Max — longer classic efforts vs short micro-intervals.
  {
    id: "vo2-classic",
    category: WORKOUT_CATEGORY_VO2_MAX,
    label: "Classic Intervals",
    blurb: "Longer three-to-five minute efforts at VO2 max",
  },
  {
    id: "vo2-micro",
    category: WORKOUT_CATEGORY_VO2_MAX,
    label: "Micro-intervals",
    blurb: "Short VO2 surges with brief breathers",
  },

  // Sprint / Anaerobic — one section: sprints, anaerobic power and microbursts.
  {
    id: "sprint-intervals",
    category: WORKOUT_CATEGORY_SPRINT,
    label: "Sprints & Microbursts",
    blurb: "Neuromuscular sprints, anaerobic power and microbursts",
  },

  // Climb / Gradient — rolling hills & hill repeats vs summit/mixed climbs.
  {
    id: "climb-hills",
    category: WORKOUT_CATEGORY_CLIMB,
    label: "Hills & Repeats",
    blurb: "Rolling SIM hills, tempo climbs and short steep hill repeats",
  },
  {
    id: "climb-summit",
    category: WORKOUT_CATEGORY_CLIMB,
    label: "Summit & Mixed",
    blurb: "Long summit climbs with descents, plus mixed ERG + SIM grinds",
  },

  // Mixed / Race — one section.
  {
    id: "mixed-race",
    category: WORKOUT_CATEGORY_MIXED,
    label: "Race Simulations",
    blurb: "Race-day efforts across ERG surges and SIM terrain",
  },

  // Warm-up / Opener — one section: warm-ups and race-day openers.
  {
    id: "warmup-all",
    category: WORKOUT_CATEGORY_WARMUP,
    label: "Warm-ups & Openers",
    blurb: "Progressive warm-ups and short pre-race openers",
  },

  // General — one section for custom, legacy and unclassified workouts.
  {
    id: "general-custom",
    category: WORKOUT_CATEGORY_GENERAL,
    label: "Custom",
    blurb: "Your own workouts, legacy sessions and unclassified rows",
  },
];

const SUBCATEGORY_BY_ID = new Map(WORKOUT_SUBCATEGORIES.map((s) => [s.id, s]));
const FALLBACK_SUBCATEGORY: WorkoutSubcategoryInfo =
  SUBCATEGORY_BY_ID.get("general-custom") ?? WORKOUT_SUBCATEGORIES[WORKOUT_SUBCATEGORIES.length - 1];

export function subcategoryInfo(id: string | undefined): WorkoutSubcategoryInfo {
  return (id !== undefined ? SUBCATEGORY_BY_ID.get(id) : undefined) ?? FALLBACK_SUBCATEGORY;
}

export function subcategoriesForCategory(categoryId: number): WorkoutSubcategoryInfo[] {
  return WORKOUT_SUBCATEGORIES.filter((s) => s.category === categoryId);
}

// Stable preset id -> section id. Mirrors the seeds in
// server/src/workout_store.cpp (seed version 4, 38 presets); tests assert every
// preset maps explicitly. The mapped section is only used when it still
// belongs to the workout's current category, so re-categorising an edited
// preset falls through to the structural rules instead of leaking into the
// wrong category.
export const PRESET_SUBCATEGORY_IDS: Readonly<Record<string, string>> = {
  "preset-endurance": "base-endurance",
  "preset-cadence-drills": "base-endurance",
  "preset-long-ride": "base-endurance",
  "preset-progressive-long-ride": "base-endurance",

  "preset-recovery-spin-10": "recovery-spins",
  "preset-recovery": "recovery-spins",

  "preset-tempo": "tempo-rides",
  "preset-tempo-surges": "tempo-rides",

  "preset-sweetspot": "sweet-spot-classic",
  "preset-sweetspot-2x15": "sweet-spot-classic",
  "preset-sweetspot-staircase": "sweet-spot-classic",
  "preset-sweetspot-overunders": "sweet-spot-over-under",

  "preset-threshold": "threshold-classic",
  "preset-threshold-2x20": "threshold-classic",
  "preset-ftp-builder": "threshold-classic",
  "preset-threshold-ramps": "threshold-classic",
  "preset-overunders": "threshold-over-under",

  "preset-vo2-long": "vo2-classic",
  "preset-vo2-4x4": "vo2-classic",
  "preset-vo2-short": "vo2-micro",
  "preset-vo2-40-20": "vo2-micro",

  "preset-sprint": "sprint-intervals",
  "preset-anaerobic": "sprint-intervals",
  "preset-neuro-sprints": "sprint-intervals",
  "preset-microbursts": "sprint-intervals",

  "preset-rolling-hills": "climb-hills",
  "preset-hill-repeats": "climb-hills",
  "preset-tempo-climbs-3x6": "climb-hills",
  "preset-rolling-descents": "climb-hills",
  "preset-alpine-climb": "climb-summit",
  "preset-mountain-updown": "climb-summit",
  "preset-low-cadence-grind": "climb-summit",
  "preset-twin-peaks": "climb-summit",
  "preset-staircase-summit": "climb-summit",
  "preset-power-climbs": "climb-summit",

  "preset-mixed-race": "mixed-race",
  "preset-warmup": "warmup-all",
  "preset-opener": "warmup-all",
};

export function isPresetWorkout(workout: Pick<Workout, "id">): boolean {
  return typeof workout.id === "string" && workout.id.startsWith("preset-");
}

// ---- Structural fallback for custom / legacy / edited workouts ------------

function stepDurationS(step: WorkoutStep): number {
  return Number.isFinite(step.durationS) && step.durationS > 0 ? step.durationS : 0;
}

function stepPowerW(step: WorkoutStep): number {
  const start = Number.isFinite(step.startPowerW) ? Math.max(0, step.startPowerW) : 0;
  const end = Number.isFinite(step.endPowerW) ? Math.max(0, step.endPowerW) : 0;
  return Math.max(start, end);
}

function timedErgSteps(steps: readonly WorkoutStep[]): WorkoutStep[] {
  return steps.filter((step) => stepDurationS(step) > 0 && !isSimStep(step));
}

function timedSimSteps(steps: readonly WorkoutStep[]): WorkoutStep[] {
  return steps.filter((step) => stepDurationS(step) > 0 && isSimStep(step));
}

// Alternating high/low work intervals (e.g. 1 min over / 2 min under). Used to
// separate Over-Under sections from Classic Blocks in Sweet Spot / Threshold.
function isOverUnderPattern(steps: readonly WorkoutStep[]): boolean {
  const band = timedErgSteps(steps).filter(
    (step) => stepDurationS(step) >= 30 && stepDurationS(step) <= 300,
  );
  if (band.length < 4) return false;
  const maxPower = Math.max(...band.map(stepPowerW));
  if (maxPower <= 0) return false;
  const work = band.filter((step) => stepPowerW(step) >= maxPower * 0.8);
  if (work.length < 4) return false;
  const highCutoff = maxPower * 0.95;
  let transitions = 0;
  let highs = 0;
  let lows = 0;
  let prevHigh: boolean | null = null;
  for (const step of work) {
    const high = stepPowerW(step) >= highCutoff;
    if (high) highs += 1;
    else lows += 1;
    if (prevHigh !== null && high !== prevHigh) transitions += 1;
    prevHigh = high;
  }
  return highs >= 2 && lows >= 2 && transitions >= 3;
}

function hasDescent(steps: readonly WorkoutStep[]): boolean {
  return timedSimSteps(steps).some(
    (step) =>
      (step.startGradeCentiPct ?? 0) < 0 || (step.endGradeCentiPct ?? 0) < 0,
  );
}

function structuralSubcategoryId(workout: Workout, category: number): string {
  const steps = Array.isArray(workout.steps) ? workout.steps : [];
  const ergSteps = timedErgSteps(steps);
  const simSteps = timedSimSteps(steps);
  const hasErg = ergSteps.length > 0;
  const hasSim = simSteps.length > 0;

  switch (category) {
    case WORKOUT_CATEGORY_BASE:
      return "base-endurance";

    case WORKOUT_CATEGORY_RECOVERY:
      return "recovery-spins";

    case WORKOUT_CATEGORY_TEMPO:
      return "tempo-rides";

    case WORKOUT_CATEGORY_SWEET_SPOT:
      return isOverUnderPattern(steps) ? "sweet-spot-over-under" : "sweet-spot-classic";

    case WORKOUT_CATEGORY_THRESHOLD:
      return isOverUnderPattern(steps) ? "threshold-over-under" : "threshold-classic";

    case WORKOUT_CATEGORY_VO2_MAX: {
      const shortIntervals = ergSteps.filter(
        (step) => stepDurationS(step) <= 60,
      ).length;
      return shortIntervals >= 4 ? "vo2-micro" : "vo2-classic";
    }

    case WORKOUT_CATEGORY_SPRINT:
      return "sprint-intervals";

    case WORKOUT_CATEGORY_CLIMB:
      if (hasErg && hasSim) return "climb-summit";
      if (hasSim && hasDescent(steps)) return "climb-summit";
      return "climb-hills";

    case WORKOUT_CATEGORY_MIXED:
      return "mixed-race";

    case WORKOUT_CATEGORY_WARMUP:
      return "warmup-all";

    case WORKOUT_CATEGORY_GENERAL:
    default:
      return "general-custom";
  }
}

function infoForCategory(id: string, category: number): WorkoutSubcategoryInfo {
  const info = SUBCATEGORY_BY_ID.get(id);
  if (info && info.category === category) return info;
  // Safety net: custom ids always resolve into the workout's own category.
  if (category !== WORKOUT_CATEGORY_GENERAL) {
    const firstInCategory = WORKOUT_SUBCATEGORIES.find(
      (candidate) => candidate.category === category,
    );
    if (firstInCategory) return firstInCategory;
  }
  return FALLBACK_SUBCATEGORY;
}

// Deterministic section for any workout (preset, custom, legacy or edited).
export function workoutSubcategory(workout: Workout): WorkoutSubcategoryInfo {
  const { category } = workoutClassification(workout);

  if (isPresetWorkout(workout)) {
    const presetId = PRESET_SUBCATEGORY_IDS[workout.id];
    if (presetId) {
      const mapped = SUBCATEGORY_BY_ID.get(presetId);
      if (mapped && mapped.category === category) return mapped;
    }
  }

  return infoForCategory(structuralSubcategoryId(workout, category), category);
}
