import { describe, expect, it } from "vitest";
import {
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
  clampGradeCentiPct,
  isSimStep,
  stepIsRamp,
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
