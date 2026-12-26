import { describe, expect, it } from "vitest";
import {
  WORKOUT_CATEGORY_CLIMB,
  WORKOUT_CATEGORY_GENERAL,
  WORKOUT_CATEGORY_MIXED,
  WORKOUT_CATEGORY_THRESHOLD,
  WORKOUT_DIFFICULTY_EASY,
  WORKOUT_DIFFICULTY_EXTREME,
  WORKOUT_DIFFICULTY_HARD,
  WORKOUT_DIFFICULTY_MODERATE,
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
  type Workout,
} from "@caferide/core";
import {
  MAX_DESCRIPTION_LEN,
  MAX_STEPS,
  STEP_TEMPLATES,
  addStep,
  createDraft,
  draftFromWorkout,
  duplicateStep,
  getStepTemplate,
  insertTemplate,
  moveStep,
  removeStep,
  reorderStepToGap,
  setDraftCategory,
  setDraftDescription,
  setDraftDifficulty,
  setDraftName,
  setStepMode,
  summarizeDraft,
  summarizeSteps,
  toWorkout,
  updateStep,
  validateDraft,
  validateDraftIssues,
  withDerivedDifficulty,
  type WorkoutDraft,
} from "../../src/screens/workouts/workout-draft";

function createWithSteps(): WorkoutDraft {
  let draft = createDraft();
  draft = updateStep(draft, 0, {
    label: "Warm",
    durationS: 300,
    startPowerW: 100,
    endPowerW: 150,
    targetCadenceRpm: 85,
  });
  draft = addStep(draft, {
    label: "Climb",
    durationS: 420,
    mode: WORKOUT_STEP_MODE_SIM,
    startPowerW: 0,
    endPowerW: 0,
    startGradeCentiPct: 300,
    endGradeCentiPct: 700,
    targetCadenceRpm: 70,
  });
  draft = addStep(draft, {
    label: "Tempo",
    durationS: 480,
    mode: WORKOUT_STEP_MODE_ERG,
    startPowerW: 200,
    endPowerW: 200,
    targetCadenceRpm: 90,
  });
  return setDraftName(draft, "  Mixed Session  ");
}

describe("workout draft model", () => {
  it("creates a valid single-step ERG draft by default", () => {
    const draft = createDraft();
    expect(draft.id).toBe("");
    expect(draft.steps).toHaveLength(1);
    expect(draft.steps[0].mode).toBe(WORKOUT_STEP_MODE_ERG);
    expect(draft.steps[0].startPowerW).toBe(100);
    expect(draft.steps[0].endPowerW).toBe(100);
    expect(draft.steps[0].startGradeCentiPct).toBe(0);
    expect(validateDraft(setDraftName(draft, "Spin"))).toBeNull();
  });

  it("normalizes legacy ERG-only workouts and loads SIM fields", () => {
    const legacy: Workout = {
      id: "w1",
      name: "Legacy",
      steps: [
        { label: "Easy", durationS: 60, startPowerW: 80, endPowerW: 120, targetCadenceRpm: 85 },
      ],
    };
    const draft = draftFromWorkout(legacy);
    expect(draft.steps[0].mode).toBe(WORKOUT_STEP_MODE_ERG);
    expect(draft.steps[0].startGradeCentiPct).toBe(0);
    expect(draft.steps[0].endGradeCentiPct).toBe(0);
    expect(draft.steps[0].startPowerW).toBe(80);
    expect(draft.steps[0].endPowerW).toBe(120);

    const mixed: Workout = {
      id: "w2",
      name: "Mixed",
      steps: [
        {
          label: "Climb",
          durationS: 120,
          mode: WORKOUT_STEP_MODE_SIM,
          startPowerW: 0,
          endPowerW: 0,
          startGradeCentiPct: -150,
          endGradeCentiPct: 425,
          targetCadenceRpm: 0,
        },
      ],
    };
    const mixedDraft = draftFromWorkout(mixed);
    expect(mixedDraft.steps[0].mode).toBe(WORKOUT_STEP_MODE_SIM);
    expect(mixedDraft.steps[0].startGradeCentiPct).toBe(-150);
    expect(mixedDraft.steps[0].endGradeCentiPct).toBe(425);
    expect(mixedDraft.steps[0].label).toBe("Climb");
  });

  it("serializes to Workout with trimmed name, explicit mode and grade fields", () => {
    const draft = createWithSteps();
    const workout = toWorkout(draft);
    expect(workout.id).toBe("");
    expect(workout.name).toBe("Mixed Session");
    expect(workout.steps).toHaveLength(3);
    expect(workout.steps[0]).toEqual({
      label: "Warm",
      durationS: 300,
      mode: WORKOUT_STEP_MODE_ERG,
      startPowerW: 100,
      endPowerW: 150,
      startGradeCentiPct: 0,
      endGradeCentiPct: 0,
      targetCadenceRpm: 85,
    });
    expect(workout.steps[1].mode).toBe(WORKOUT_STEP_MODE_SIM);
    expect(workout.steps[1].startGradeCentiPct).toBe(300);
    expect(workout.steps[1].endGradeCentiPct).toBe(700);
    // Round-trip through the draft loader keeps everything intact.
    const again = toWorkout(draftFromWorkout(workout));
    expect(again).toEqual(workout);
  });

  it("updates steps immutably and normalizes mode changes", () => {
    const draft = createDraft();
    const next = updateStep(draft, 0, { label: "Sprint", startPowerW: 300, endPowerW: 320 });
    expect(next).not.toBe(draft);
    expect(draft.steps[0].label).toBe("");
    expect(next.steps[0].label).toBe("Sprint");
    expect(next.steps[0].startPowerW).toBe(300);
    expect(next.steps[0].endPowerW).toBe(320);
    expect(updateStep(draft, 5, { label: "nope" })).toBe(draft);

    const sim = setStepMode(next, 0, WORKOUT_STEP_MODE_SIM);
    expect(sim.steps[0].mode).toBe(WORKOUT_STEP_MODE_SIM);
    // Switching back and forth keeps the other mode's values intact.
    const erg = setStepMode(sim, 0, WORKOUT_STEP_MODE_ERG);
    expect(erg.steps[0].mode).toBe(WORKOUT_STEP_MODE_ERG);
    expect(erg.steps[0].startPowerW).toBe(300);
    // Invalid mode input falls back to ERG.
    expect(setStepMode(sim, 0, 99).steps[0].mode).toBe(WORKOUT_STEP_MODE_ERG);
  });

  it("adds, duplicates, removes and reorders steps with unique ids", () => {
    let draft = createDraft();
    draft = addStep(draft, { label: "Second", durationS: 60 });
    expect(draft.steps.map((s) => s.label)).toEqual(["", "Second"]);
    const ids = draft.steps.map((s) => s.id);
    expect(new Set(ids).size).toBe(2);

    draft = addStep(draft, { label: "First", durationS: 30 }, 0);
    expect(draft.steps.map((s) => s.label)).toEqual(["First", "", "Second"]);

    draft = duplicateStep(draft, 1);
    expect(draft.steps.map((s) => s.label)).toEqual(["First", "", "", "Second"]);
    expect(new Set(draft.steps.map((s) => s.id)).size).toBe(4);

    draft = moveStep(draft, 3, 0);
    expect(draft.steps.map((s) => s.label)).toEqual(["Second", "First", "", ""]);
    expect(moveStep(draft, 0, 0)).toBe(draft);
    expect(moveStep(draft, 9, 0)).toBe(draft);

    draft = removeStep(draft, 2);
    expect(draft.steps.map((s) => s.label)).toEqual(["Second", "First", ""]);
    // Removing the last remaining step is a no-op.
    let single = createDraft();
    single = removeStep(single, 0);
    expect(single.steps).toHaveLength(1);
    expect(removeStep(draft, 99)).toBe(draft);
  });

  it("reorders via gap drop indices (0 = before first, len = after last)", () => {
    let draft = createDraft();
    draft = setDraftName(draft, "D");
    draft = updateStep(draft, 0, { label: "A" });
    draft = addStep(draft, { label: "B" });
    draft = addStep(draft, { label: "C" });

    // [A,B,C], move A to gap after B (gap 2) -> [B,A,C].
    expect(reorderStepToGap(draft, 0, 2).steps.map((s) => s.label)).toEqual(["B", "A", "C"]);
    // Move C to gap 0 -> [C,A,B].
    expect(reorderStepToGap(draft, 2, 0).steps.map((s) => s.label)).toEqual(["C", "A", "B"]);
    // Move A to end gap 3 -> [B,C,A].
    expect(reorderStepToGap(draft, 0, 3).steps.map((s) => s.label)).toEqual(["B", "C", "A"]);
    // Dropping in place (before itself / after itself) is a no-op.
    expect(reorderStepToGap(draft, 1, 1)).toBe(draft);
    expect(reorderStepToGap(draft, 1, 2)).toBe(draft);
    // Invalid source index returns the same draft.
    expect(reorderStepToGap(draft, 5, 0)).toBe(draft);
  });

  it("inserts palette templates at the requested gap and each template validates", () => {
    for (const tpl of STEP_TEMPLATES) {
      expect(getStepTemplate(tpl.id)).toBe(tpl);
      const draft = insertTemplate(createDraft(), tpl.id, 0);
      expect(draft.steps).toHaveLength(2);
      expect(draft.steps[0].label).toBe(tpl.label);
      expect(draft.steps[0].mode).toBe(tpl.mode);
      expect(draft.steps[0].durationS).toBe(tpl.durationS);
      const check: WorkoutDraft = { ...draft, name: tpl.name };
      expect(validateDraft(check)).toBeNull();
    }
    const ids = STEP_TEMPLATES.map((t) => t.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "warmup-erg",
        "endurance-erg",
        "tempo-erg",
        "recovery-erg",
        "climb-sim",
        "descent-sim",
        "sprint-erg",
      ]),
    );
    expect(STEP_TEMPLATES.find((t) => t.id === "climb-sim")?.mode).toBe(WORKOUT_STEP_MODE_SIM);
    expect(STEP_TEMPLATES.find((t) => t.id === "descent-sim")?.startGradeCentiPct).toBeLessThan(0);

    let draft = createDraft();
    draft = insertTemplate(draft, "climb-sim", 0);
    expect(draft.steps.map((s) => s.label)).toEqual(["Climb", ""]);
    draft = insertTemplate(draft, "descent-sim", 1);
    expect(draft.steps.map((s) => s.label)).toEqual(["Climb", "Descent", ""]);
    // Unknown template is ignored.
    expect(insertTemplate(draft, "nope", 0)).toBe(draft);
  });

  it("summarizes duration, interval counts, modes, power and grade ranges", () => {
    const draft = createWithSteps();
    const summary = summarizeDraft(draft);
    expect(summary.totalDurationS).toBe(1200);
    expect(summary.stepCount).toBe(3);
    expect(summary.ergCount).toBe(2);
    expect(summary.simCount).toBe(1);
    expect(summary.powerMinW).toBe(100);
    expect(summary.powerMaxW).toBe(200);
    expect(summary.gradeMinCentiPct).toBe(300);
    expect(summary.gradeMaxCentiPct).toBe(700);
    expect(summary.modeLabel).toBe("Mixed · 2 ERG + 1 SIM");

    expect(summarizeSteps([]).modeLabel).toBe("No steps");
    expect(
      summarizeSteps([
        { label: "", durationS: 10, startPowerW: 100, endPowerW: 100, targetCadenceRpm: 0 },
      ]).modeLabel,
    ).toBe("ERG power");
    expect(
      summarizeSteps([
        {
          label: "",
          durationS: 10,
          mode: WORKOUT_STEP_MODE_SIM,
          startPowerW: 0,
          endPowerW: 0,
          startGradeCentiPct: -500,
          endGradeCentiPct: -100,
          targetCadenceRpm: 0,
        },
      ]),
    ).toMatchObject({
      modeLabel: "SIM grades",
      simCount: 1,
      ergCount: 0,
      gradeMinCentiPct: -500,
      gradeMaxCentiPct: -100,
      powerMinW: null,
      powerMaxW: null,
    });
  });
});

describe("workout draft validation", () => {
  it("accepts a valid mixed ERG/SIM draft with grade bounds and ramps", () => {
    const draft = createWithSteps();
    expect(validateDraft(draft)).toBeNull();
    expect(validateDraftIssues(draft)).toEqual([]);

    let edge = createDraft();
    edge = setDraftName(edge, "Bounds");
    edge = updateStep(edge, 0, {
      mode: WORKOUT_STEP_MODE_SIM,
      startGradeCentiPct: -2000,
      endGradeCentiPct: 2000,
      durationS: 3600,
      targetCadenceRpm: 30,
    });
    expect(validateDraft(edge)).toBeNull();
    edge = updateStep(edge, 0, { durationS: 1, targetCadenceRpm: 200 });
    expect(validateDraft(edge)).toBeNull();
  });

  it("reports name, duration, target, cadence and label errors like the backend", () => {
    let draft = createWithSteps();
    draft = setDraftName(draft, "   ");
    expect(validateDraft(draft)).toBe("Workout name is required.");
    expect(validateDraftIssues(draft)[0]).toEqual({
      path: "name",
      message: "Workout name is required.",
    });

    draft = setDraftName(createWithSteps(), "x".repeat(49));
    expect(validateDraft(draft)).toBe("Name is too long (max 48).");
    draft = setDraftName(createWithSteps(), "a|b");
    expect(validateDraft(draft)).toBe("Name cannot contain | or newlines.");
    draft = setDraftName(createWithSteps(), "a\nb");
    expect(validateDraft(draft)).toBe("Name cannot contain | or newlines.");

    draft = setDraftName(createWithSteps(), "Ok");
    draft = updateStep(draft, 1, { durationS: 0 });
    expect(validateDraft(draft)).toBe("Step 2: duration must be 1-3600 s.");
    draft = updateStep(createWithSteps(), 2, { durationS: 3601 });
    expect(validateDraft(draft)).toBe("Step 3: duration must be 1-3600 s.");

    draft = updateStep(createWithSteps(), 0, { startPowerW: -1 });
    expect(validateDraft(draft)).toBe("Step 1: power must be 0-2000 W.");
    draft = updateStep(createWithSteps(), 0, { endPowerW: 2001 });
    expect(validateDraft(draft)).toBe("Step 1: power must be 0-2000 W.");

    draft = updateStep(createWithSteps(), 1, { startGradeCentiPct: -2001 });
    expect(validateDraft(draft)).toBe("Step 2: grade must be -20.00% to +20.00%.");
    draft = updateStep(createWithSteps(), 1, { endGradeCentiPct: 2001 });
    expect(validateDraft(draft)).toBe("Step 2: grade must be -20.00% to +20.00%.");

    draft = updateStep(createWithSteps(), 0, { targetCadenceRpm: 29 });
    expect(validateDraft(draft)).toBe("Step 1: cadence cue must be blank or 30-200 rpm.");
    draft = updateStep(createWithSteps(), 0, { targetCadenceRpm: 201 });
    expect(validateDraft(draft)).toBe("Step 1: cadence cue must be blank or 30-200 rpm.");
    draft = updateStep(createWithSteps(), 0, { targetCadenceRpm: 5 });
    expect(validateDraft(draft)).toBe("Step 1: cadence cue must be blank or 30-200 rpm.");

    draft = updateStep(createWithSteps(), 0, { label: "x".repeat(33) });
    expect(validateDraft(draft)).toBe("Step 1: label is too long (max 32).");
    draft = updateStep(createWithSteps(), 0, { label: "a|b" });
    expect(validateDraft(draft)).toBe("Step 1: label cannot contain | or newlines.");
  });

  it("rejects unknown modes, missing steps and too many steps", () => {
    let draft = createWithSteps();
    draft = {
      ...draft,
      steps: draft.steps.map((s, i) =>
        i === 0 ? { ...s, mode: 7 } : s,
      ),
    };
    expect(validateDraft(draft)).toBe("Step 1: target mode must be ERG or SIM.");

    const empty: WorkoutDraft = { ...createDraft(), name: "Empty", steps: [] };
    expect(validateDraft(empty)).toBe("Add at least one step.");

    let many = setDraftName(createDraft(), "Many");
    while (many.steps.length < MAX_STEPS) many = addStep(many);
    expect(validateDraft(many)).toBeNull();
    many = addStep(many);
    expect(validateDraft(many)).toBe("Too many steps (max 100).");
  });

  it("ignores the unused mode's target field for ERG steps with out-of-range grades", () => {
    const draft = updateStep(createWithSteps(), 0, { startGradeCentiPct: 99999 });
    expect(validateDraft(draft)).toBeNull();
  });
});

describe("workout draft classification metadata", () => {
  it("defaults new drafts to General / Moderate / empty description", () => {
    const draft = createDraft();
    expect(draft.category).toBe(WORKOUT_CATEGORY_GENERAL);
    expect(draft.difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(draft.description).toBe("");
    const workout = toWorkout(setDraftName(draft, "Quick Spin"));
    expect(workout.category).toBe(WORKOUT_CATEGORY_GENERAL);
    expect(workout.difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(workout.description).toBe("");
  });

  it("loads metadata from saved workouts and normalizes legacy/invalid values", () => {
    const legacy: Workout = {
      id: "w1",
      name: "Legacy",
      steps: [
        { label: "Easy", durationS: 60, startPowerW: 80, endPowerW: 120, targetCadenceRpm: 85 },
      ],
    };
    const legacyDraft = draftFromWorkout(legacy);
    expect(legacyDraft.category).toBe(WORKOUT_CATEGORY_GENERAL);
    expect(legacyDraft.difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(legacyDraft.description).toBe("");

    const classified: Workout = {
      id: "w2",
      name: "Classified",
      category: WORKOUT_CATEGORY_CLIMB,
      difficulty: WORKOUT_DIFFICULTY_HARD,
      description: "SIM climb with a fast descent",
      steps: [
        {
          label: "Climb",
          durationS: 120,
          mode: WORKOUT_STEP_MODE_SIM,
          startPowerW: 0,
          endPowerW: 0,
          startGradeCentiPct: 200,
          endGradeCentiPct: 700,
          targetCadenceRpm: 70,
        },
      ],
    };
    const classifiedDraft = draftFromWorkout(classified);
    expect(classifiedDraft.category).toBe(WORKOUT_CATEGORY_CLIMB);
    expect(classifiedDraft.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    expect(classifiedDraft.description).toBe("SIM climb with a fast descent");
    // Round-trip keeps the metadata intact.
    expect(toWorkout(classifiedDraft)).toEqual(classified);

    const invalid: Workout = {
      ...classified,
      category: 77,
      difficulty: 99,
      description: undefined,
    };
    const invalidDraft = draftFromWorkout(invalid);
    expect(invalidDraft.category).toBe(WORKOUT_CATEGORY_GENERAL);
    expect(invalidDraft.difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(invalidDraft.description).toBe("");
  });

  it("updates category, difficulty and description immutably and serializes trimmed text", () => {
    let draft = setDraftName(createWithSteps(), "Race Sim");
    draft = setDraftCategory(draft, WORKOUT_CATEGORY_MIXED);
    draft = setDraftDifficulty(draft, WORKOUT_DIFFICULTY_HARD);
    draft = setDraftDescription(draft, "  ERG surges, a SIM climb and a sprint finish.  ");
    expect(draft.category).toBe(WORKOUT_CATEGORY_MIXED);
    expect(draft.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    expect(draft.description).toBe("  ERG surges, a SIM climb and a sprint finish.  ");
    expect(validateDraft(draft)).toBeNull();

    const workout = toWorkout(draft);
    expect(workout.category).toBe(WORKOUT_CATEGORY_MIXED);
    expect(workout.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    expect(workout.description).toBe("ERG surges, a SIM climb and a sprint finish.");
    // Reloading the serialized workout restores the same draft metadata.
    const reloaded = draftFromWorkout(workout);
    expect(reloaded.category).toBe(WORKOUT_CATEGORY_MIXED);
    expect(reloaded.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    expect(reloaded.description).toBe("ERG surges, a SIM climb and a sprint finish.");
    expect(toWorkout(reloaded)).toEqual(workout);

    // Setters normalize unknown/invalid values to safe defaults.
    expect(setDraftCategory(draft, 1234).category).toBe(WORKOUT_CATEGORY_GENERAL);
    expect(setDraftDifficulty(draft, 1234).difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(setDraftDifficulty(draft, WORKOUT_DIFFICULTY_EASY).difficulty).toBe(
      WORKOUT_DIFFICULTY_EASY,
    );
    const threshold = setDraftCategory(draft, WORKOUT_CATEGORY_THRESHOLD);
    expect(threshold).not.toBe(draft);
    expect(threshold.category).toBe(WORKOUT_CATEGORY_THRESHOLD);
  });

  it("validates category, difficulty and description bounds like the backend", () => {
    let draft = setDraftName(createWithSteps(), "Meta");
    expect(MAX_DESCRIPTION_LEN).toBe(160);

    // Unknown ids written directly into the draft are rejected.
    draft = { ...draft, category: 99 };
    expect(validateDraft(draft)).toBe("Choose a valid workout category.");
    expect(validateDraftIssues(draft)[0]).toEqual({
      path: "category",
      message: "Choose a valid workout category.",
    });
    draft = { ...setDraftName(createWithSteps(), "Meta"), difficulty: -1 };
    expect(validateDraft(draft)).toBe("Choose a valid difficulty.");
    expect(validateDraftIssues(draft)[0]).toEqual({
      path: "difficulty",
      message: "Choose a valid difficulty.",
    });

    // Description: trimmed length limit (ASCII and UTF-8 bytes) + forbidden text.
    let descDraft = setDraftName(createWithSteps(), "Meta");
    descDraft = setDraftDescription(descDraft, "x".repeat(160));
    expect(validateDraft(descDraft)).toBeNull();
    descDraft = setDraftDescription(descDraft, `  ${"x".repeat(160)}  `);
    expect(validateDraft(descDraft)).toBeNull();
    descDraft = setDraftDescription(descDraft, "x".repeat(161));
    expect(validateDraft(descDraft)).toBe("Description is too long (max 160).");
    expect(validateDraftIssues(descDraft)).toEqual([
      { path: "description", message: "Description is too long (max 160)." },
    ]);
    // 81 two-byte characters = 162 UTF-8 bytes though only 81 code units.
    descDraft = setDraftDescription(descDraft, "é".repeat(81));
    expect(validateDraft(descDraft)).toBe("Description is too long (max 160).");
    descDraft = setDraftDescription(descDraft, "é".repeat(80));
    expect(validateDraft(descDraft)).toBeNull();
    descDraft = setDraftDescription(descDraft, "a|b");
    expect(validateDraft(descDraft)).toBe("Description cannot contain | or newlines.");
    descDraft = setDraftDescription(descDraft, "line\nbreak");
    expect(validateDraft(descDraft)).toBe("Description cannot contain | or newlines.");
    descDraft = setDraftDescription(descDraft, "line\rbreak");
    expect(validateDraft(descDraft)).toBe("Description cannot contain | or newlines.");
  });

  it("derives saved difficulty from the draft steps relative to rider FTP", () => {
    // 32-minute threshold session: Hard at FTP 200, Extreme at 150, Moderate at 250.
    let draft = setDraftName(createDraft(), "Threshold Block");
    draft = updateStep(draft, 0, {
      label: "Warm up",
      durationS: 300,
      mode: WORKOUT_STEP_MODE_ERG,
      startPowerW: 100,
      endPowerW: 150,
    });
    draft = addStep(draft, {
      label: "Threshold",
      durationS: 600,
      mode: WORKOUT_STEP_MODE_ERG,
      startPowerW: 200,
      endPowerW: 200,
    });
    draft = addStep(draft, {
      label: "Recover",
      durationS: 120,
      mode: WORKOUT_STEP_MODE_ERG,
      startPowerW: 100,
      endPowerW: 100,
    });
    draft = addStep(draft, {
      label: "Threshold",
      durationS: 600,
      mode: WORKOUT_STEP_MODE_ERG,
      startPowerW: 200,
      endPowerW: 200,
    });
    draft = addStep(draft, {
      label: "Cool down",
      durationS: 300,
      mode: WORKOUT_STEP_MODE_ERG,
      startPowerW: 120,
      endPowerW: 80,
    });
    // Stored draft metadata starts as the default Moderate; derivation overrides it.
    expect(draft.difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    const at200 = withDerivedDifficulty(draft, 200);
    expect(at200.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    expect(toWorkout(at200).difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    expect(withDerivedDifficulty(draft, 150).difficulty).toBe(WORKOUT_DIFFICULTY_EXTREME);
    expect(withDerivedDifficulty(draft, 250).difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);

    // Default FTP is the 200 W reference; already-derived drafts keep identity.
    expect(withDerivedDifficulty(draft)).toEqual(at200);
    expect(withDerivedDifficulty(at200, 200)).toBe(at200);
    expect(withDerivedDifficulty(draft, 200).difficulty).toBe(WORKOUT_DIFFICULTY_HARD);

    // An easy 10-minute spin derives Easy.
    let easy = setDraftName(createDraft(), "Easy Spin");
    easy = updateStep(easy, 0, { durationS: 600, startPowerW: 100, endPowerW: 100 });
    expect(withDerivedDifficulty(easy, 200).difficulty).toBe(WORKOUT_DIFFICULTY_EASY);

    // With no timed steps the existing stored/fallback difficulty is kept.
    let empty: WorkoutDraft = { ...setDraftName(createDraft(), "Empty"), difficulty: WORKOUT_DIFFICULTY_HARD };
    empty = { ...empty, steps: [] };
    expect(withDerivedDifficulty(empty, 200)).toBe(empty);
  });
});
