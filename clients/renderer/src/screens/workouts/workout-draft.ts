// Pure workout draft model for the universal creator. Everything here is
// DOM-free and immutable so both editor modes (data entry + drag & drop) and
// the unit tests operate on the same draft transformations.
import {
  DEFAULT_RIDER_FTP_W,
  MAX_WORKOUT_DESCRIPTION_LEN,
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
  isValidWorkoutCategory,
  isValidWorkoutDifficulty,
  normalizeWorkoutCategory,
  normalizeWorkoutDifficulty,
  workoutClassification,
  workoutEffort,
  workoutStepMode,
  isSimStep,
  type Workout,
  type WorkoutStep,
} from "@caferide/core";

export const MAX_STEPS = 100;
export const MAX_NAME_LEN = 48;
export const MAX_LABEL_LEN = 32;
export const MAX_DESCRIPTION_LEN = MAX_WORKOUT_DESCRIPTION_LEN;
export const MIN_DURATION_S = 1;
export const MAX_DURATION_S = 3600;
export const MAX_POWER_W = 2000;
export const MIN_CADENCE_RPM = 30;
export const MAX_CADENCE_RPM = 200;
export const MIN_GRADE_CENTI_PCT = -2000; // -20.00 %
export const MAX_GRADE_CENTI_PCT = 2000; // +20.00 %

const FORBIDDEN_TEXT = /[|\r\n]/;

export interface DraftStep extends WorkoutStep {
  id: string;
  label: string;
  durationS: number;
  mode: number;
  startPowerW: number;
  endPowerW: number;
  startGradeCentiPct: number;
  endGradeCentiPct: number;
  targetCadenceRpm: number;
}

export type DraftStepInput = Partial<Omit<DraftStep, "id">>;

export interface WorkoutDraft {
  id: string;
  name: string;
  /** WORKOUT_CATEGORY_* classification (defaults to General). */
  category: number;
  /** WORKOUT_DIFFICULTY_* classification (defaults to Moderate). */
  difficulty: number;
  /** Short optional focus/outcome text. */
  description: string;
  steps: DraftStep[];
  nextStepId: number;
}

export interface StepTemplate {
  id: string;
  name: string;
  hint: string;
  mode: number;
  label: string;
  durationS: number;
  startPowerW: number;
  endPowerW: number;
  startGradeCentiPct: number;
  endGradeCentiPct: number;
  targetCadenceRpm: number;
}

export const STEP_TEMPLATES: readonly StepTemplate[] = [
  {
    id: "warmup-erg",
    name: "Warm-up",
    hint: "ERG ramp",
    mode: WORKOUT_STEP_MODE_ERG,
    label: "Warm up",
    durationS: 300,
    startPowerW: 100,
    endPowerW: 150,
    startGradeCentiPct: 0,
    endGradeCentiPct: 0,
    targetCadenceRpm: 85,
  },
  {
    id: "endurance-erg",
    name: "Endurance",
    hint: "Steady ERG",
    mode: WORKOUT_STEP_MODE_ERG,
    label: "Endurance",
    durationS: 600,
    startPowerW: 160,
    endPowerW: 160,
    startGradeCentiPct: 0,
    endGradeCentiPct: 0,
    targetCadenceRpm: 85,
  },
  {
    id: "tempo-erg",
    name: "Tempo",
    hint: "Steady ERG",
    mode: WORKOUT_STEP_MODE_ERG,
    label: "Tempo",
    durationS: 480,
    startPowerW: 200,
    endPowerW: 200,
    startGradeCentiPct: 0,
    endGradeCentiPct: 0,
    targetCadenceRpm: 85,
  },
  {
    id: "recovery-erg",
    name: "Recovery",
    hint: "Easy ERG",
    mode: WORKOUT_STEP_MODE_ERG,
    label: "Recovery",
    durationS: 180,
    startPowerW: 100,
    endPowerW: 100,
    startGradeCentiPct: 0,
    endGradeCentiPct: 0,
    targetCadenceRpm: 80,
  },
  {
    id: "sprint-erg",
    name: "Sprint",
    hint: "Hard ERG",
    mode: WORKOUT_STEP_MODE_ERG,
    label: "Sprint",
    durationS: 30,
    startPowerW: 320,
    endPowerW: 320,
    startGradeCentiPct: 0,
    endGradeCentiPct: 0,
    targetCadenceRpm: 100,
  },
  {
    id: "climb-sim",
    name: "Grade Climb",
    hint: "SIM ramp",
    mode: WORKOUT_STEP_MODE_SIM,
    label: "Climb",
    durationS: 420,
    startPowerW: 0,
    endPowerW: 0,
    startGradeCentiPct: 300,
    endGradeCentiPct: 700,
    targetCadenceRpm: 70,
  },
  {
    id: "descent-sim",
    name: "Grade Descent",
    hint: "SIM ramp",
    mode: WORKOUT_STEP_MODE_SIM,
    label: "Descent",
    durationS: 240,
    startPowerW: 0,
    endPowerW: 0,
    startGradeCentiPct: -400,
    endGradeCentiPct: -100,
    targetCadenceRpm: 0,
  },
];

export function getStepTemplate(id: string): StepTemplate | undefined {
  return STEP_TEMPLATES.find((t) => t.id === id);
}

function defaultStepFields(): Omit<DraftStep, "id"> {
  return {
    label: "",
    durationS: 300,
    mode: WORKOUT_STEP_MODE_ERG,
    startPowerW: 100,
    endPowerW: 100,
    startGradeCentiPct: 0,
    endGradeCentiPct: 0,
    targetCadenceRpm: 0,
  };
}

function makeStep(id: string, overrides: DraftStepInput = {}): DraftStep {
  const base = { ...defaultStepFields(), ...overrides };
  const mode = base.mode === WORKOUT_STEP_MODE_SIM ? WORKOUT_STEP_MODE_SIM : WORKOUT_STEP_MODE_ERG;
  return { ...base, id, mode };
}

function allocateStepId(draft: WorkoutDraft): { id: string; nextStepId: number } {
  let n = Number.isInteger(draft.nextStepId) && draft.nextStepId > 0 ? draft.nextStepId : 1;
  let id = `s${n}`;
  while (draft.steps.some((s) => s.id === id)) {
    n += 1;
    id = `s${n}`;
  }
  return { id, nextStepId: n + 1 };
}

function clampInt(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.trunc(v)));
}

export function createDraft(): WorkoutDraft {
  return {
    id: "",
    name: "",
    category: normalizeWorkoutCategory(undefined),
    difficulty: normalizeWorkoutDifficulty(undefined),
    description: "",
    steps: [makeStep("s1")],
    nextStepId: 2,
  };
}

// Load an existing workout into the editor draft. Old ERG-only workouts,
// steps without grade fields and workouts without classification metadata
// normalize to ERG / 0 grades / General / Moderate / empty description.
export function draftFromWorkout(workout: Workout): WorkoutDraft {
  const steps: DraftStep[] = workout.steps.map((s, i) => ({
    id: `s${i + 1}`,
    label: s.label,
    durationS: s.durationS,
    mode: workoutStepMode(s),
    startPowerW: s.startPowerW,
    endPowerW: s.endPowerW,
    startGradeCentiPct: s.startGradeCentiPct ?? 0,
    endGradeCentiPct: s.endGradeCentiPct ?? s.startGradeCentiPct ?? 0,
    targetCadenceRpm: s.targetCadenceRpm ?? 0,
  }));
  const meta = workoutClassification(workout);
  return {
    id: workout.id,
    name: workout.name,
    category: meta.category,
    difficulty: meta.difficulty,
    description: meta.description,
    steps,
    nextStepId: steps.length + 1,
  };
}

// Serialize the draft to the wire/backend Workout shape. Name and description
// are trimmed as the backend requires; every step carries explicit mode +
// grade fields, and classification metadata travels with the workout.
export function toWorkout(draft: WorkoutDraft): Workout {
  return {
    id: draft.id,
    name: draft.name.trim(),
    category: normalizeWorkoutCategory(draft.category),
    difficulty: normalizeWorkoutDifficulty(draft.difficulty),
    description: draft.description.trim(),
    steps: draft.steps.map((s) => ({
      label: s.label,
      durationS: s.durationS,
      mode: workoutStepMode(s),
      startPowerW: s.startPowerW,
      endPowerW: s.endPowerW,
      startGradeCentiPct: s.startGradeCentiPct,
      endGradeCentiPct: s.endGradeCentiPct,
      targetCadenceRpm: s.targetCadenceRpm,
    })),
  };
}

export function setDraftName(draft: WorkoutDraft, name: string): WorkoutDraft {
  return { ...draft, name };
}

export function setDraftCategory(draft: WorkoutDraft, category: number): WorkoutDraft {
  return { ...draft, category: normalizeWorkoutCategory(category) };
}

export function setDraftDifficulty(draft: WorkoutDraft, difficulty: number): WorkoutDraft {
  return { ...draft, difficulty: normalizeWorkoutDifficulty(difficulty) };
}

// The creator no longer offers a free-form difficulty picker: the stored
// difficulty written on Save is derived from the draft's steps relative to the
// rider's FTP, so saved metadata matches the FTP-aware library label. With no
// timed steps the existing (validated) draft difficulty is kept as fallback.
export function withDerivedDifficulty(
  draft: WorkoutDraft,
  ftpW: number = DEFAULT_RIDER_FTP_W,
): WorkoutDraft {
  const difficulty = workoutEffort(
    { steps: draft.steps, difficulty: draft.difficulty },
    ftpW,
  ).difficulty;
  if (difficulty === draft.difficulty) return draft;
  return { ...draft, difficulty };
}

export function setDraftDescription(draft: WorkoutDraft, description: string): WorkoutDraft {
  return { ...draft, description };
}

export function addStep(draft: WorkoutDraft, overrides: DraftStepInput = {}, at?: number): WorkoutDraft {
  const insertAt =
    at === undefined || !Number.isFinite(at)
      ? draft.steps.length
      : clampInt(at, 0, draft.steps.length);
  const { id, nextStepId } = allocateStepId(draft);
  const step = makeStep(id, overrides);
  const steps = [...draft.steps.slice(0, insertAt), step, ...draft.steps.slice(insertAt)];
  return { ...draft, steps, nextStepId };
}

export function updateStep(
  draft: WorkoutDraft,
  index: number,
  patch: DraftStepInput,
): WorkoutDraft {
  if (!Number.isInteger(index) || index < 0 || index >= draft.steps.length) return draft;
  const steps = draft.steps.map((s, i) => {
    if (i !== index) return s;
    const next = { ...s, ...patch, id: s.id };
    next.mode = next.mode === WORKOUT_STEP_MODE_SIM ? WORKOUT_STEP_MODE_SIM : WORKOUT_STEP_MODE_ERG;
    return next;
  });
  return { ...draft, steps };
}

export function setStepMode(draft: WorkoutDraft, index: number, mode: number): WorkoutDraft {
  return updateStep(draft, index, {
    mode: mode === WORKOUT_STEP_MODE_SIM ? WORKOUT_STEP_MODE_SIM : WORKOUT_STEP_MODE_ERG,
  });
}

export function duplicateStep(draft: WorkoutDraft, index: number): WorkoutDraft {
  if (!Number.isInteger(index) || index < 0 || index >= draft.steps.length) return draft;
  const { id, nextStepId } = allocateStepId(draft);
  const copy: DraftStep = { ...draft.steps[index], id };
  const steps = [...draft.steps];
  steps.splice(index + 1, 0, copy);
  return { ...draft, steps, nextStepId };
}

// Keep at least one step so the editor always has an editable row (the backend
// also requires >= 1 step).
export function removeStep(draft: WorkoutDraft, index: number): WorkoutDraft {
  if (draft.steps.length <= 1) return draft;
  if (!Number.isInteger(index) || index < 0 || index >= draft.steps.length) return draft;
  const steps = draft.steps.filter((_, i) => i !== index);
  return { ...draft, steps };
}

// Move the step at `from` to final index `to`. Out-of-range or no-op moves
// return the original draft.
export function moveStep(draft: WorkoutDraft, from: number, to: number): WorkoutDraft {
  const len = draft.steps.length;
  if (!Number.isInteger(from) || !Number.isInteger(to)) return draft;
  if (from < 0 || from >= len) return draft;
  const target = clampInt(to, 0, len - 1);
  if (target === from) return draft;
  const steps = [...draft.steps];
  const [moved] = steps.splice(from, 1);
  steps.splice(target, 0, moved);
  return { ...draft, steps };
}

// Reorder a block dropped on the timeline gap before index `gapIndex`
// (0 = before the first block, steps.length = after the last block).
export function reorderStepToGap(draft: WorkoutDraft, from: number, gapIndex: number): WorkoutDraft {
  const len = draft.steps.length;
  if (!Number.isInteger(from) || from < 0 || from >= len) return draft;
  const gap = clampInt(Number.isFinite(gapIndex) ? gapIndex : 0, 0, len);
  const to = from < gap ? gap - 1 : gap;
  return moveStep(draft, from, to);
}

export function insertTemplate(draft: WorkoutDraft, templateId: string, at?: number): WorkoutDraft {
  const tpl = getStepTemplate(templateId);
  if (!tpl) return draft;
  return addStep(
    draft,
    {
      label: tpl.label,
      durationS: tpl.durationS,
      mode: tpl.mode,
      startPowerW: tpl.startPowerW,
      endPowerW: tpl.endPowerW,
      startGradeCentiPct: tpl.startGradeCentiPct,
      endGradeCentiPct: tpl.endGradeCentiPct,
      targetCadenceRpm: tpl.targetCadenceRpm,
    },
    at,
  );
}

export function isStepRamp(step: DraftStep): boolean {
  if (isSimStep(step)) return step.startGradeCentiPct !== step.endGradeCentiPct;
  return step.startPowerW !== step.endPowerW;
}

export interface WorkoutSummary {
  totalDurationS: number;
  stepCount: number;
  ergCount: number;
  simCount: number;
  powerMinW: number | null;
  powerMaxW: number | null;
  gradeMinCentiPct: number | null;
  gradeMaxCentiPct: number | null;
  modeLabel: string;
}

export function summarizeSteps(steps: WorkoutStep[]): WorkoutSummary {
  let totalDurationS = 0;
  let ergCount = 0;
  let simCount = 0;
  let powerMinW: number | null = null;
  let powerMaxW: number | null = null;
  let gradeMinCentiPct: number | null = null;
  let gradeMaxCentiPct: number | null = null;

  for (const s of steps) {
    const dur = Number.isFinite(s.durationS) ? Math.max(0, s.durationS) : 0;
    totalDurationS += dur;
    if (isSimStep(s)) {
      simCount += 1;
      const start = s.startGradeCentiPct ?? 0;
      const end = s.endGradeCentiPct ?? start;
      gradeMinCentiPct =
        gradeMinCentiPct === null ? Math.min(start, end) : Math.min(gradeMinCentiPct, start, end);
      gradeMaxCentiPct =
        gradeMaxCentiPct === null ? Math.max(start, end) : Math.max(gradeMaxCentiPct, start, end);
    } else {
      ergCount += 1;
      powerMinW =
        powerMinW === null
          ? Math.min(s.startPowerW, s.endPowerW)
          : Math.min(powerMinW, s.startPowerW, s.endPowerW);
      powerMaxW =
        powerMaxW === null
          ? Math.max(s.startPowerW, s.endPowerW)
          : Math.max(powerMaxW, s.startPowerW, s.endPowerW);
    }
  }

  let modeLabel: string;
  if (steps.length === 0) modeLabel = "No steps";
  else if (ergCount > 0 && simCount > 0) modeLabel = `Mixed · ${ergCount} ERG + ${simCount} SIM`;
  else if (simCount > 0) modeLabel = "SIM grades";
  else modeLabel = "ERG power";

  return {
    totalDurationS,
    stepCount: steps.length,
    ergCount,
    simCount,
    powerMinW,
    powerMaxW,
    gradeMinCentiPct,
    gradeMaxCentiPct,
    modeLabel,
  };
}

export function summarizeDraft(draft: WorkoutDraft): WorkoutSummary {
  return summarizeSteps(draft.steps);
}

export type DraftIssuePath =
  | "name"
  | "category"
  | "difficulty"
  | "description"
  | "steps"
  | "step";

export interface DraftValidationIssue {
  path: DraftIssuePath;
  index?: number;
  message: string;
}

function isForbiddenText(value: string): boolean {
  return FORBIDDEN_TEXT.test(value);
}

// The backend limits stored strings by UTF-8 byte length; mirror that here so
// non-ASCII descriptions fail inline before Save.
function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function validateDraftIssues(draft: WorkoutDraft): DraftValidationIssue[] {
  const issues: DraftValidationIssue[] = [];
  const name = draft.name.trim();
  if (!name) {
    issues.push({ path: "name", message: "Workout name is required." });
  } else if (name.length > MAX_NAME_LEN) {
    issues.push({ path: "name", message: "Name is too long (max 48)." });
  } else if (isForbiddenText(name)) {
    issues.push({ path: "name", message: "Name cannot contain | or newlines." });
  }

  if (!isValidWorkoutCategory(draft.category)) {
    issues.push({ path: "category", message: "Choose a valid workout category." });
  }
  if (!isValidWorkoutDifficulty(draft.difficulty)) {
    issues.push({ path: "difficulty", message: "Choose a valid difficulty." });
  }
  const description = draft.description.trim();
  if (utf8ByteLength(description) > MAX_DESCRIPTION_LEN) {
    issues.push({
      path: "description",
      message: "Description is too long (max 160).",
    });
  } else if (isForbiddenText(description)) {
    issues.push({
      path: "description",
      message: "Description cannot contain | or newlines.",
    });
  }

  if (draft.steps.length < 1) {
    issues.push({ path: "steps", message: "Add at least one step." });
  } else if (draft.steps.length > MAX_STEPS) {
    issues.push({ path: "steps", message: "Too many steps (max 100)." });
  }

  draft.steps.forEach((s, index) => {
    const push = (message: string): void => {
      issues.push({ path: "step", index, message });
    };
    if (
      !Number.isInteger(s.durationS) ||
      s.durationS < MIN_DURATION_S ||
      s.durationS > MAX_DURATION_S
    ) {
      push("duration must be 1-3600 s.");
    }
    if (s.mode !== WORKOUT_STEP_MODE_ERG && s.mode !== WORKOUT_STEP_MODE_SIM) {
      push("target mode must be ERG or SIM.");
    } else if (s.mode === WORKOUT_STEP_MODE_ERG) {
      if (
        !Number.isInteger(s.startPowerW) ||
        !Number.isInteger(s.endPowerW) ||
        s.startPowerW < 0 ||
        s.startPowerW > MAX_POWER_W ||
        s.endPowerW < 0 ||
        s.endPowerW > MAX_POWER_W
      ) {
        push("power must be 0-2000 W.");
      }
    } else {
      if (
        !Number.isInteger(s.startGradeCentiPct) ||
        !Number.isInteger(s.endGradeCentiPct) ||
        s.startGradeCentiPct < MIN_GRADE_CENTI_PCT ||
        s.startGradeCentiPct > MAX_GRADE_CENTI_PCT ||
        s.endGradeCentiPct < MIN_GRADE_CENTI_PCT ||
        s.endGradeCentiPct > MAX_GRADE_CENTI_PCT
      ) {
        push("grade must be -20.00% to +20.00%.");
      }
    }
    if (
      !Number.isInteger(s.targetCadenceRpm) ||
      (s.targetCadenceRpm !== 0 &&
        (s.targetCadenceRpm < MIN_CADENCE_RPM || s.targetCadenceRpm > MAX_CADENCE_RPM))
    ) {
      push("cadence cue must be blank or 30-200 rpm.");
    }
    if (s.label.length > MAX_LABEL_LEN) {
      push("label is too long (max 32).");
    }
    if (isForbiddenText(s.label)) {
      push("label cannot contain | or newlines.");
    }
  });

  return issues;
}

export function validateDraft(draft: WorkoutDraft): string | null {
  const issues = validateDraftIssues(draft);
  if (issues.length === 0) return null;
  const first = issues[0];
  if (first.path === "step" && first.index !== undefined) {
    return `Step ${first.index + 1}: ${first.message}`;
  }
  return first.message;
}
