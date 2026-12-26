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
  WORKOUT_DIFFICULTIES,
  WORKOUT_DIFFICULTY_EASY,
  WORKOUT_DIFFICULTY_EXTREME,
  WORKOUT_DIFFICULTY_HARD,
  WORKOUT_DIFFICULTY_MODERATE,
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
  clampGradeCentiPct,
  isSimStep,
  isValidWorkoutCategory,
  isValidWorkoutDifficulty,
  normalizeWorkoutCategory,
  normalizeWorkoutDifficulty,
  stepIsRamp,
  workoutCategoryInfo,
  workoutClassification,
  workoutDifficultyInfo,
  workoutPeakPower,
  workoutStepMode,
} from "@caferide/core";
import { isStepRamp } from "../../src/screens/workouts/workout-draft";

describe("core workout step helpers", () => {
  it("defaults missing modes to ERG and detects SIM steps", () => {
    expect(workoutStepMode({ mode: undefined })).toBe(WORKOUT_STEP_MODE_ERG);
    expect(workoutStepMode({ mode: WORKOUT_STEP_MODE_SIM })).toBe(WORKOUT_STEP_MODE_SIM);
    expect(isSimStep({ mode: WORKOUT_STEP_MODE_SIM })).toBe(true);
    expect(isSimStep({})).toBe(false);
    expect(isSimStep({ mode: 7 })).toBe(false);
  });

  it("detects ramps per mode", () => {
    expect(stepIsRamp({ startPowerW: 100, endPowerW: 150 })).toBe(true);
    expect(stepIsRamp({ startPowerW: 100, endPowerW: 100 })).toBe(false);
    expect(
      stepIsRamp({
        mode: WORKOUT_STEP_MODE_SIM,
        startPowerW: 100,
        endPowerW: 200, // ignored for SIM
        startGradeCentiPct: 250,
        endGradeCentiPct: 500,
      }),
    ).toBe(true);
    expect(
      stepIsRamp({
        mode: WORKOUT_STEP_MODE_SIM,
        startPowerW: 100,
        endPowerW: 200,
        startGradeCentiPct: 250,
        endGradeCentiPct: 250,
      }),
    ).toBe(false);
    expect(
      isStepRamp({
        id: "s1",
        label: "",
        durationS: 60,
        mode: WORKOUT_STEP_MODE_SIM,
        startPowerW: 0,
        endPowerW: 0,
        startGradeCentiPct: -100,
        endGradeCentiPct: -100,
        targetCadenceRpm: 0,
      }),
    ).toBe(false);
  });

  it("clamps grades to ±20.00 % and ignores non-finite values", () => {
    expect(clampGradeCentiPct(425)).toBe(425);
    expect(clampGradeCentiPct(2500)).toBe(2000);
    expect(clampGradeCentiPct(-2500)).toBe(-2000);
    expect(clampGradeCentiPct(12.6)).toBe(13);
    expect(clampGradeCentiPct(Number.NaN)).toBe(0);
    expect(clampGradeCentiPct(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("computes peak ERG power while ignoring SIM steps", () => {
    expect(
      workoutPeakPower([
        { startPowerW: 100, endPowerW: 150 },
        { mode: WORKOUT_STEP_MODE_SIM, startPowerW: 999, endPowerW: 999 },
        { mode: WORKOUT_STEP_MODE_ERG, startPowerW: 200, endPowerW: 180 },
      ]),
    ).toBe(200);
    expect(
      workoutPeakPower([
        { mode: WORKOUT_STEP_MODE_SIM, startPowerW: 500, endPowerW: 500 },
      ]),
    ).toBe(1);
  });
});

describe("workout classification metadata", () => {
  it("maps every category id/key to a stable display label in filter order", () => {
    expect(WORKOUT_CATEGORIES.map((c) => c.key)).toEqual([
      "base",
      "recovery",
      "tempo",
      "sweet-spot",
      "threshold",
      "vo2-max",
      "sprint",
      "climb",
      "mixed",
      "warmup",
      "general",
    ]);
    expect(WORKOUT_CATEGORIES.map((c) => c.id)).toEqual([
      WORKOUT_CATEGORY_BASE,
      WORKOUT_CATEGORY_RECOVERY,
      WORKOUT_CATEGORY_TEMPO,
      WORKOUT_CATEGORY_SWEET_SPOT,
      WORKOUT_CATEGORY_THRESHOLD,
      WORKOUT_CATEGORY_VO2_MAX,
      WORKOUT_CATEGORY_SPRINT,
      WORKOUT_CATEGORY_CLIMB,
      WORKOUT_CATEGORY_MIXED,
      WORKOUT_CATEGORY_WARMUP,
      WORKOUT_CATEGORY_GENERAL,
    ]);
    expect(workoutCategoryInfo(WORKOUT_CATEGORY_BASE).label).toBe("Base / Endurance");
    expect(workoutCategoryInfo(WORKOUT_CATEGORY_RECOVERY).label).toBe("Recovery");
    expect(workoutCategoryInfo(WORKOUT_CATEGORY_TEMPO).label).toBe("Tempo");
    expect(workoutCategoryInfo(WORKOUT_CATEGORY_SWEET_SPOT).label).toBe("Sweet Spot");
    expect(workoutCategoryInfo(WORKOUT_CATEGORY_THRESHOLD).label).toBe("Threshold");
    expect(workoutCategoryInfo(WORKOUT_CATEGORY_VO2_MAX).label).toBe("VO2 Max");
    expect(workoutCategoryInfo(WORKOUT_CATEGORY_SPRINT).label).toBe("Sprint / Anaerobic");
    expect(workoutCategoryInfo(WORKOUT_CATEGORY_CLIMB).label).toBe("Climb / Gradient");
    expect(workoutCategoryInfo(WORKOUT_CATEGORY_MIXED).label).toBe("Mixed / Race");
    expect(workoutCategoryInfo(WORKOUT_CATEGORY_WARMUP).label).toBe("Warm-up / Opener");
    expect(workoutCategoryInfo(WORKOUT_CATEGORY_GENERAL).label).toBe("General");
    // Unknown ids fall back to General.
    expect(workoutCategoryInfo(999).id).toBe(WORKOUT_CATEGORY_GENERAL);
    expect(workoutCategoryInfo(undefined).id).toBe(WORKOUT_CATEGORY_GENERAL);
  });

  it("maps difficulty ids to ordered Easy → Extreme labels with rank", () => {
    expect(WORKOUT_DIFFICULTIES.map((d) => d.label)).toEqual([
      "Easy",
      "Moderate",
      "Hard",
      "Extreme",
    ]);
    expect(WORKOUT_DIFFICULTIES.map((d) => d.id)).toEqual([
      WORKOUT_DIFFICULTY_EASY,
      WORKOUT_DIFFICULTY_MODERATE,
      WORKOUT_DIFFICULTY_HARD,
      WORKOUT_DIFFICULTY_EXTREME,
    ]);
    expect(WORKOUT_DIFFICULTIES.map((d) => d.rank)).toEqual([1, 2, 3, 4]);
    expect(workoutDifficultyInfo(WORKOUT_DIFFICULTY_HARD).label).toBe("Hard");
    // Unknown ids fall back to Moderate.
    expect(workoutDifficultyInfo(99).id).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(workoutDifficultyInfo(undefined).id).toBe(WORKOUT_DIFFICULTY_MODERATE);
  });

  it("normalizes missing/unknown classification to safe defaults", () => {
    expect(isValidWorkoutCategory(WORKOUT_CATEGORY_THRESHOLD)).toBe(true);
    expect(isValidWorkoutCategory(999)).toBe(false);
    expect(isValidWorkoutCategory("threshold")).toBe(false);
    expect(isValidWorkoutDifficulty(WORKOUT_DIFFICULTY_EXTREME)).toBe(true);
    expect(isValidWorkoutDifficulty(-1)).toBe(false);
    expect(isValidWorkoutDifficulty(undefined)).toBe(false);
    expect(normalizeWorkoutCategory(undefined)).toBe(WORKOUT_CATEGORY_GENERAL);
    expect(normalizeWorkoutCategory(42)).toBe(WORKOUT_CATEGORY_GENERAL);
    expect(normalizeWorkoutCategory(WORKOUT_CATEGORY_MIXED)).toBe(WORKOUT_CATEGORY_MIXED);
    expect(normalizeWorkoutDifficulty(undefined)).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(normalizeWorkoutDifficulty(42)).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(normalizeWorkoutDifficulty(WORKOUT_DIFFICULTY_EASY)).toBe(WORKOUT_DIFFICULTY_EASY);

    // Legacy workouts with no metadata at all read as General / Moderate / "".
    expect(workoutClassification({})).toEqual({
      category: WORKOUT_CATEGORY_GENERAL,
      difficulty: WORKOUT_DIFFICULTY_MODERATE,
      description: "",
    });
    expect(
      workoutClassification({
        category: WORKOUT_CATEGORY_BASE,
        difficulty: WORKOUT_DIFFICULTY_EASY,
        description: "Easy aerobic spin",
      }),
    ).toEqual({
      category: WORKOUT_CATEGORY_BASE,
      difficulty: WORKOUT_DIFFICULTY_EASY,
      description: "Easy aerobic spin",
    });
  });
});
