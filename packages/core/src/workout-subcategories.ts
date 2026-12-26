// Rider-facing subcategory taxonomy for the workout library. The backend
// protocol stores only a top-level category, so subcategories are derived
// here: built-in presets map by stable id + category, while custom, legacy
// and edited workouts fall back to safe structural rules that always land in
// their own top-level category (never dropping a workout from the library).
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
import {
  isSimStep,
  isValidWorkoutCategory,
  workoutClassification,
} from "./workout";

export interface WorkoutSubcategoryInfo {
  /** Stable, globally unique id used for DOM ids and expanded-section state. */
  id: string;
  /** Top-level WORKOUT_CATEGORY_* id this subcategory belongs to. */
  category: number;
  label: string;
  blurb: string;
}

// Catalog order: categories in WORKOUT_CATEGORIES order, subcategories from
// easier/shorter/more classic to more advanced. Empty subcategories are never
// rendered, so the full catalog doubles as deterministic ordering metadata.
export const WORKOUT_SUBCATEGORIES: readonly WorkoutSubcategoryInfo[] = [
  // Base / Endurance
  {
    id: "base-endurance",
    category: WORKOUT_CATEGORY_BASE,
    label: "Endurance",
    blurb: "Steady aerobic base riding in Zone 2",
  },
  {
    id: "base-cadence",
    category: WORKOUT_CATEGORY_BASE,
    label: "Cadence & Drills",
    blurb: "Cadence and torque drills for a smoother pedal stroke",
  },
  {
    id: "base-long-ride",
    category: WORKOUT_CATEGORY_BASE,
    label: "Long Ride",
    blurb: "Extended aerobic rides with tempo and building blocks",
  },

  // Recovery
  {
    id: "recovery-flush",
    category: WORKOUT_CATEGORY_RECOVERY,
    label: "Flush",
    blurb: "Short, very easy spins to clear the legs between hard days",
  },
  {
    id: "recovery-easy-spin",
    category: WORKOUT_CATEGORY_RECOVERY,
    label: "Easy Spin",
    blurb: "Gentle longer spins to help you bounce back",
  },

  // Tempo
  {
    id: "tempo-steady",
    category: WORKOUT_CATEGORY_TEMPO,
    label: "Steady Tempo",
    blurb: "Even tempo blocks at a controlled effort",
  },
  {
    id: "tempo-surges",
    category: WORKOUT_CATEGORY_TEMPO,
    label: "Tempo Surges",
    blurb: "Tempo blocks punctuated by short, sharp surges",
  },

  // Sweet Spot
  {
    id: "sweet-spot-classic",
    category: WORKOUT_CATEGORY_SWEET_SPOT,
    label: "Classic Blocks",
    blurb: "Timed sweet-spot blocks with short recoveries",
  },
  {
    id: "sweet-spot-over-under",
    category: WORKOUT_CATEGORY_SWEET_SPOT,
    label: "Over-Under",
    blurb: "Alternate just above and just below sweet spot",
  },
  {
    id: "sweet-spot-staircase",
    category: WORKOUT_CATEGORY_SWEET_SPOT,
    label: "Staircase",
    blurb: "Ascending steps that climb through the sweet-spot range",
  },

  // Threshold
  {
    id: "threshold-classic",
    category: WORKOUT_CATEGORY_THRESHOLD,
    label: "Classic Blocks",
    blurb: "Square-wave efforts at or just above FTP",
  },
  {
    id: "threshold-over-under",
    category: WORKOUT_CATEGORY_THRESHOLD,
    label: "Over-Under",
    blurb: "Surge above FTP, then settle just below it",
  },
  {
    id: "threshold-ramps",
    category: WORKOUT_CATEGORY_THRESHOLD,
    label: "Ramps",
    blurb: "Ascending and descending ramps around FTP",
  },

  // VO2 Max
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

  // Sprint / Anaerobic
  {
    id: "sprint-neuromuscular",
    category: WORKOUT_CATEGORY_SPRINT,
    label: "Neuromuscular Sprints",
    blurb: "Short all-out sprints with full recovery",
  },
  {
    id: "sprint-anaerobic",
    category: WORKOUT_CATEGORY_SPRINT,
    label: "Anaerobic Power",
    blurb: "Sustained one-minute anaerobic efforts",
  },
  {
    id: "sprint-microbursts",
    category: WORKOUT_CATEGORY_SPRINT,
    label: "Microbursts",
    blurb: "Sets of short bursts with float recoveries",
  },

  // Climb / Gradient
  {
    id: "climb-rolling-hills",
    category: WORKOUT_CATEGORY_CLIMB,
    label: "Rolling Hills",
    blurb: "Varied rolling SIM gradients without a summit finish",
  },
  {
    id: "climb-hill-repeats",
    category: WORKOUT_CATEGORY_CLIMB,
    label: "Hill Repeats",
    blurb: "Short steep repeats with easy valley recoveries",
  },
  {
    id: "climb-summit",
    category: WORKOUT_CATEGORY_CLIMB,
    label: "Summit & Descent",
    blurb: "Long climbs to a summit followed by a fast descent",
  },
  {
    id: "climb-mixed",
    category: WORKOUT_CATEGORY_CLIMB,
    label: "Mixed ERG + SIM",
    blurb: "Low-cadence ERG grinds paired with SIM pitches",
  },

  // Mixed / Race
  {
    id: "mixed-race-sim",
    category: WORKOUT_CATEGORY_MIXED,
    label: "Race Simulations",
    blurb: "Race-day efforts across ERG surges and SIM terrain",
  },
  {
    id: "mixed-erg-sim",
    category: WORKOUT_CATEGORY_MIXED,
    label: "Mixed ERG + SIM",
    blurb: "Sessions that blend ERG power and SIM gradient blocks",
  },

  // Warm-up / Opener
  {
    id: "warmup-warmups",
    category: WORKOUT_CATEGORY_WARMUP,
    label: "Warm-ups",
    blurb: "Progressive spins to loosen the legs before harder work",
  },
  {
    id: "warmup-openers",
    category: WORKOUT_CATEGORY_WARMUP,
    label: "Openers",
    blurb: "Short efforts to wake up the legs before a race or hard session",
  },

  // General
  {
    id: "general-custom",
    category: WORKOUT_CATEGORY_GENERAL,
    label: "Custom",
    blurb: "Your own workouts without a specific training focus",
  },
  {
    id: "general-other",
    category: WORKOUT_CATEGORY_GENERAL,
    label: "Other",
    blurb: "Legacy or unclassified workouts",
  },
];

const SUBCATEGORY_BY_ID = new Map(WORKOUT_SUBCATEGORIES.map((s) => [s.id, s]));
const FALLBACK_SUBCATEGORY: WorkoutSubcategoryInfo =
  SUBCATEGORY_BY_ID.get("general-other") ?? WORKOUT_SUBCATEGORIES[WORKOUT_SUBCATEGORIES.length - 1];

export function subcategoryInfo(id: string | undefined): WorkoutSubcategoryInfo {
  return (id !== undefined ? SUBCATEGORY_BY_ID.get(id) : undefined) ?? FALLBACK_SUBCATEGORY;
}

export function subcategoriesForCategory(categoryId: number): WorkoutSubcategoryInfo[] {
  return WORKOUT_SUBCATEGORIES.filter((s) => s.category === categoryId);
}

// Stable preset id -> subcategory id. Mirrors the seeds in
// server/src/workout_store.cpp (seed version 3, 33 presets); tests assert every
// preset maps explicitly. The mapped subcategory is only used when it still
// belongs to the workout's current category, so re-categorising an edited
// preset falls through to the structural rules instead of leaking into the
// wrong category.
export const PRESET_SUBCATEGORY_IDS: Readonly<Record<string, string>> = {
  "preset-endurance": "base-endurance",
  "preset-cadence-drills": "base-cadence",
  "preset-long-ride": "base-long-ride",
  "preset-progressive-long-ride": "base-long-ride",

  "preset-recovery-spin-10": "recovery-flush",
  "preset-recovery": "recovery-easy-spin",

  "preset-tempo": "tempo-steady",
  "preset-tempo-surges": "tempo-surges",

  "preset-sweetspot": "sweet-spot-classic",
  "preset-sweetspot-2x15": "sweet-spot-classic",
  "preset-sweetspot-overunders": "sweet-spot-over-under",
  "preset-sweetspot-staircase": "sweet-spot-staircase",

  "preset-threshold": "threshold-classic",
  "preset-threshold-2x20": "threshold-classic",
  "preset-ftp-builder": "threshold-classic",
  "preset-overunders": "threshold-over-under",
  "preset-threshold-ramps": "threshold-ramps",

  "preset-vo2-long": "vo2-classic",
  "preset-vo2-4x4": "vo2-classic",
  "preset-vo2-short": "vo2-micro",
  "preset-vo2-40-20": "vo2-micro",

  "preset-sprint": "sprint-neuromuscular",
  "preset-neuro-sprints": "sprint-neuromuscular",
  "preset-anaerobic": "sprint-anaerobic",
  "preset-microbursts": "sprint-microbursts",

  "preset-rolling-hills": "climb-rolling-hills",
  "preset-hill-repeats": "climb-hill-repeats",
  "preset-alpine-climb": "climb-summit",
  "preset-mountain-updown": "climb-summit",
  "preset-low-cadence-grind": "climb-mixed",

  "preset-mixed-race": "mixed-race-sim",

  "preset-warmup": "warmup-warmups",
  "preset-opener": "warmup-openers",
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

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

// Alternating high/low work intervals (e.g. 1 min over / 2 min under).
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

// Monotonically ascending steady work blocks (e.g. 5 x 5 min staircase).
function isAscendingStaircase(steps: readonly WorkoutStep[]): boolean {
  const work = timedErgSteps(steps).filter((step) => stepDurationS(step) >= 60);
  if (work.length < 4) return false;
  const maxPower = Math.max(...work.map(stepPowerW));
  if (maxPower <= 0) return false;
  const band = work.filter(
    (step) =>
      stepPowerW(step) >= maxPower * 0.8 &&
      step.startPowerW === step.endPowerW,
  );
  if (band.length < 4) return false;
  let ascents = 0;
  let descents = 0;
  const levels = new Set<number>();
  for (let i = 0; i < band.length; i++) {
    levels.add(Math.round(stepPowerW(band[i])));
    if (i === 0) continue;
    const prev = stepPowerW(band[i - 1]);
    const cur = stepPowerW(band[i]);
    if (cur > prev) ascents += 1;
    else if (cur < prev) descents += 1;
  }
  return levels.size >= 3 && ascents >= 2 && descents === 0;
}

// Multiple ramp steps around threshold (not just a ramp in the warm-up).
function hasWorkRamps(steps: readonly WorkoutStep[]): boolean {
  const ramps = timedErgSteps(steps).filter(
    (step) =>
      stepDurationS(step) >= 60 && step.startPowerW !== step.endPowerW,
  );
  return ramps.length >= 2;
}

// Tempo blocks with repeated short surges well above the sustained median.
function hasTempoSurges(steps: readonly WorkoutStep[]): boolean {
  const timed = timedErgSteps(steps);
  if (timed.length < 4) return false;
  const sustained = timed
    .filter((step) => stepDurationS(step) >= 120)
    .map(stepPowerW)
    .filter((power) => power > 0);
  if (sustained.length < 2) return false;
  const medianPower = median(sustained);
  if (medianPower <= 0) return false;
  const surges = timed.filter(
    (step) =>
      stepDurationS(step) <= 60 && stepPowerW(step) >= medianPower * 1.1,
  );
  return surges.length >= 2;
}

function hasCadenceCue(steps: readonly WorkoutStep[]): boolean {
  return timedErgSteps(steps).some((step) => {
    const cadence = step.targetCadenceRpm;
    if (!Number.isFinite(cadence) || cadence <= 0) return false;
    return cadence >= 100 || cadence <= 75;
  });
}

function hasDescent(steps: readonly WorkoutStep[]): boolean {
  return timedSimSteps(steps).some(
    (step) =>
      (step.startGradeCentiPct ?? 0) < 0 || (step.endGradeCentiPct ?? 0) < 0,
  );
}

function structuralSubcategoryId(
  workout: Workout,
  category: number,
): string {
  const steps = Array.isArray(workout.steps) ? workout.steps : [];
  const ergSteps = timedErgSteps(steps);
  const simSteps = timedSimSteps(steps);
  const hasErg = ergSteps.length > 0;
  const hasSim = simSteps.length > 0;
  const totalDurationS = steps.reduce((sum, step) => sum + stepDurationS(step), 0);

  switch (category) {
    case WORKOUT_CATEGORY_WARMUP:
      return "warmup-warmups";

    case WORKOUT_CATEGORY_RECOVERY:
      return totalDurationS > 0 && totalDurationS <= 15 * 60
        ? "recovery-flush"
        : "recovery-easy-spin";

    case WORKOUT_CATEGORY_BASE:
      if (totalDurationS >= 75 * 60) return "base-long-ride";
      if (hasCadenceCue(steps)) return "base-cadence";
      return "base-endurance";

    case WORKOUT_CATEGORY_TEMPO:
      return hasTempoSurges(steps) ? "tempo-surges" : "tempo-steady";

    case WORKOUT_CATEGORY_SWEET_SPOT:
      if (isOverUnderPattern(steps)) return "sweet-spot-over-under";
      if (isAscendingStaircase(steps)) return "sweet-spot-staircase";
      return "sweet-spot-classic";

    case WORKOUT_CATEGORY_THRESHOLD:
      if (hasWorkRamps(steps)) return "threshold-ramps";
      if (isOverUnderPattern(steps)) return "threshold-over-under";
      return "threshold-classic";

    case WORKOUT_CATEGORY_VO2_MAX: {
      const shortIntervals = ergSteps.filter(
        (step) => stepDurationS(step) <= 60,
      ).length;
      return shortIntervals >= 4 ? "vo2-micro" : "vo2-classic";
    }

    case WORKOUT_CATEGORY_SPRINT: {
      const shortBursts = ergSteps.filter(
        (step) => stepDurationS(step) <= 30,
      ).length;
      const shortFloats = ergSteps.filter(
        (step) => stepDurationS(step) > 30 && stepDurationS(step) <= 60,
      ).length;
      if (shortBursts >= 6 && shortFloats >= 6) return "sprint-microbursts";
      if (shortBursts >= 4) return "sprint-neuromuscular";
      return "sprint-anaerobic";
    }

    case WORKOUT_CATEGORY_CLIMB:
      if (hasErg && hasSim) return "climb-mixed";
      if (hasSim) {
        if (hasDescent(steps)) return "climb-summit";
        const steepRepeats = simSteps.filter((step) => {
          const start = step.startGradeCentiPct ?? 0;
          const end = step.endGradeCentiPct ?? 0;
          return (
            stepDurationS(step) <= 180 &&
            Math.min(start, end) >= 0 &&
            Math.max(start, end) >= 500
          );
        }).length;
        if (steepRepeats >= 3) return "climb-hill-repeats";
      }
      return "climb-rolling-hills";

    case WORKOUT_CATEGORY_MIXED:
      return hasErg && hasSim ? "mixed-erg-sim" : "mixed-race-sim";

    case WORKOUT_CATEGORY_GENERAL:
    default:
      if (isPresetWorkout(workout)) return "general-other";
      return isValidWorkoutCategory(workout.category) &&
        workout.category === WORKOUT_CATEGORY_GENERAL
        ? "general-custom"
        : "general-other";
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

// Deterministic subcategory for any workout (preset, custom, legacy or edited).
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
