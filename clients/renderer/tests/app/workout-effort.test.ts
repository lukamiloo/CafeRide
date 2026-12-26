import { describe, expect, it } from "vitest";
import {
  DEFAULT_RIDER_FTP_W,
  MAX_RIDER_FTP_W,
  MIN_RIDER_FTP_W,
  SIM_EFFORT_FLAT_FTP_PCT,
  WORKOUT_DIFFICULTY_EASY,
  WORKOUT_DIFFICULTY_EXTREME,
  WORKOUT_DIFFICULTY_HARD,
  WORKOUT_DIFFICULTY_MODERATE,
  WORKOUT_EFFORT_CALIBRATION,
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
  effectiveWorkoutDifficulty,
  normalizeRiderFtpW,
  simGradeEffortFtpPct,
  workoutEffort,
  workoutEffortSummary,
  type Workout,
  type WorkoutStep,
} from "@caferide/core";

function erg(label: string, durationS: number, startPowerW: number, endPowerW = startPowerW): WorkoutStep {
  return {
    label,
    durationS,
    mode: WORKOUT_STEP_MODE_ERG,
    startPowerW,
    endPowerW,
    startGradeCentiPct: 0,
    endGradeCentiPct: 0,
    targetCadenceRpm: 0,
  };
}

function sim(label: string, durationS: number, startGradeCentiPct: number, endGradeCentiPct = startGradeCentiPct): WorkoutStep {
  return {
    label,
    durationS,
    mode: WORKOUT_STEP_MODE_SIM,
    startPowerW: 0,
    endPowerW: 0,
    startGradeCentiPct,
    endGradeCentiPct,
    targetCadenceRpm: 0,
  };
}

function workout(steps: WorkoutStep[], meta: Partial<Workout> = {}): Workout {
  return { id: "w-test", name: "Test", steps, ...meta };
}

const rank = (difficulty: number): number =>
  [WORKOUT_DIFFICULTY_EASY, WORKOUT_DIFFICULTY_MODERATE, WORKOUT_DIFFICULTY_HARD, WORKOUT_DIFFICULTY_EXTREME].indexOf(
    difficulty,
  );

describe("FTP normalization and SIM effort estimate", () => {
  it("defaults/clamps rider FTP to the preference range", () => {
    expect(DEFAULT_RIDER_FTP_W).toBe(200);
    expect(MIN_RIDER_FTP_W).toBe(50);
    expect(MAX_RIDER_FTP_W).toBe(600);
    expect(normalizeRiderFtpW(undefined)).toBe(200);
    expect(normalizeRiderFtpW(Number.NaN)).toBe(200);
    expect(normalizeRiderFtpW(Number.POSITIVE_INFINITY)).toBe(200);
    expect(normalizeRiderFtpW(10)).toBe(50);
    expect(normalizeRiderFtpW(2000)).toBe(600);
    expect(normalizeRiderFtpW(235)).toBe(235);
  });

  it("estimates SIM effort from grade severity with bounds and clamps", () => {
    expect(simGradeEffortFtpPct(0)).toBe(SIM_EFFORT_FLAT_FTP_PCT);
    expect(simGradeEffortFtpPct(1)).toBeCloseTo(65.5, 6);
    expect(simGradeEffortFtpPct(4)).toBeCloseTo(88, 6);
    expect(simGradeEffortFtpPct(8)).toBeCloseTo(118, 6);
    expect(simGradeEffortFtpPct(10)).toBeCloseTo(133, 6);
    expect(simGradeEffortFtpPct(-2)).toBeCloseTo(43, 6);
    // Steep climbs and descents clamp to sane effort bounds.
    expect(simGradeEffortFtpPct(20)).toBe(180);
    expect(simGradeEffortFtpPct(-20)).toBe(30);
    expect(simGradeEffortFtpPct(Number.NaN)).toBe(SIM_EFFORT_FLAT_FTP_PCT);
  });
});

describe("ERG effort metrics", () => {
  it("computes average, IF-like intensity, peak and stress for steady power", () => {
    const m = workoutEffort(workout([erg("Hour", 3600, 200)]), 200);
    expect(m.source).toBe("steps");
    expect(m.durationS).toBe(3600);
    expect(m.hasErg).toBe(true);
    expect(m.hasSim).toBe(false);
    expect(m.averageIntensity).toBeCloseTo(1, 6);
    expect(m.intensity).toBeCloseTo(1, 6);
    expect(m.peakIntensity).toBeCloseTo(1, 6);
    expect(m.stressScore).toBeCloseTo(100, 6);
    expect(m.difficulty).toBe(WORKOUT_DIFFICULTY_EXTREME);
  });

  it("integrates ramps: average matches the midpoint, IF/peak reflect the ramp ends", () => {
    const ramp = workoutEffort(workout([erg("Ramp", 600, 100, 150)]), 200);
    const steady = workoutEffort(workout([erg("Steady", 600, 125, 125)]), 200);
    expect(ramp.averageIntensity).toBeCloseTo(0.625, 6);
    expect(steady.averageIntensity).toBeCloseTo(0.625, 6);
    // 4th-power weighting is convex, so a ramp rates slightly above its mean.
    expect(ramp.intensity).toBeGreaterThan(steady.intensity);
    expect(ramp.intensity).toBeCloseTo(Math.pow((0.5 ** 4 + 0.5 ** 3 * 0.75 + 0.5 ** 2 * 0.75 ** 2 + 0.5 * 0.75 ** 3 + 0.75 ** 4) / 5, 0.25), 6);
    expect(ramp.peakIntensity).toBeCloseTo(0.75, 6);

    // Descending and ascending ramps with the same endpoints have equal load.
    const down = workoutEffort(workout([erg("Down", 600, 150, 100)]), 200);
    expect(down.averageIntensity).toBeCloseTo(ramp.averageIntensity, 6);
    expect(down.intensity).toBeCloseTo(ramp.intensity, 6);
    expect(down.stressScore).toBeCloseTo(ramp.stressScore, 6);
    expect(down.peakIntensity).toBeCloseTo(ramp.peakIntensity, 6);
  });

  it("malformed/negative durations and powers are clamped safely", () => {
    const m = workoutEffort(
      workout([
        { ...erg("Zero", 0, 300), durationS: Number.NaN },
        { ...erg("Negative", -60, 300) },
        erg("Fine", 600, -50, 100),
      ]),
      200,
    );
    expect(m.durationS).toBe(600);
    expect(m.source).toBe("steps");
    // The negative start power clamps to 0 W, so this is a 0 → 100 W ramp.
    expect(m.averageIntensity).toBeCloseTo(0.25, 6);
    expect(m.peakIntensity).toBeCloseTo(0.5, 6);
    expect(m.intensity).toBeCloseTo(Math.pow(0.5 ** 4 / 5, 0.25), 6);
  });
});

describe("duration and load calibration", () => {
  it("scales stress with duration × intensity² and gets stricter with duration", () => {
    // 70% FTP for 20 / 40 / 48 / 49 / 60 / 120 minutes.
    const at = (min: number) =>
      workoutEffort(workout([erg("Endurance", min * 60, 140)]), 200);
    expect(at(20).stressScore).toBeCloseTo((20 / 60) * 0.49 * 100, 6);
    expect(at(60).stressScore).toBeCloseTo(49, 6);
    expect(at(120).stressScore).toBeCloseTo(98, 6);
    expect(at(20).difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(at(40).difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    // The Hard boundary sits at 40 stress: 48 min is below, 49 min is above.
    expect(at(48).stressScore).toBeLessThan(WORKOUT_EFFORT_CALIBRATION.hardStress);
    expect(at(49).stressScore).toBeGreaterThan(WORKOUT_EFFORT_CALIBRATION.hardStress);
    expect(at(48).difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(at(49).difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    // Long Zone 2 is no longer labeled Moderate (substantial aerobic load)…
    expect(at(60).difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    // …but a very long low-intensity ride is Hard, not Extreme, because the
    // stress-driven Extreme tier also requires a high IF-like intensity.
    expect(at(120).intensity).toBeLessThan(WORKOUT_EFFORT_CALIBRATION.extremeStressMinIntensity);
    expect(at(120).difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
  });

  it("keeps recovery and warm-up sessions Easy", () => {
    const recovery = workoutEffort(workout([erg("Easy", 1200, 100)]), 200);
    expect(recovery.stressScore).toBeLessThan(WORKOUT_EFFORT_CALIBRATION.moderateStress);
    expect(recovery.difficulty).toBe(WORKOUT_DIFFICULTY_EASY);
    const warmup = workoutEffort(workout([erg("Spin", 120, 75), erg("Build", 180, 75, 150)]), 200);
    expect(warmup.difficulty).toBe(WORKOUT_DIFFICULTY_EASY);
  });

  it("classifies sweet spot / threshold / VO2 / anaerobic / opener sessions strictly", () => {
    // Sweet spot: 3 × 10 min just below FTP with easy recoveries (~39 min).
    const sweetSpot = workoutEffort(
      workout([erg("Sweet spot", 600, 175), erg("Recover", 180, 110), erg("Sweet spot", 600, 175), erg("Recover", 180, 110), erg("Sweet spot", 600, 175)]),
      200,
    );
    expect(sweetSpot.intensity).toBeGreaterThan(0.8);
    expect(sweetSpot.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);

    // Threshold: 2 × 10 min at FTP with a short recovery (32 min total).
    const threshold = workoutEffort(
      workout([erg("Warm up", 300, 100, 150), erg("FTP", 600, 200), erg("Recover", 120, 100), erg("FTP", 600, 200), erg("Cool down", 300, 120, 80)]),
      200,
    );
    expect(threshold.intensity).toBeGreaterThan(0.85);
    expect(threshold.peakIntensity).toBeCloseTo(1, 6);
    expect(threshold.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);

    // Minimal threshold pair (no warm-up): peak floor keeps it Hard.
    const minimalThreshold = workoutEffort(
      workout([erg("FTP", 600, 200), erg("Recover", 120, 100), erg("FTP", 600, 200)]),
      200,
    );
    expect(minimalThreshold.stressScore).toBeLessThan(WORKOUT_EFFORT_CALIBRATION.hardStress);
    expect(minimalThreshold.stressScore).toBeGreaterThan(WORKOUT_EFFORT_CALIBRATION.peakHardMinStress);
    expect(minimalThreshold.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);

    // Classic VO2 5 × 4 min at 125% FTP with 3 min recoveries (~47 min).
    const vo2Block = [erg("Warm up", 420, 100, 170)];
    for (let i = 0; i < 5; i++) vo2Block.push(erg("VO2 max", 240, 250), erg("Recover", 180, 115));
    vo2Block.push(erg("Cool down", 300, 110, 80));
    const vo2Long = workoutEffort(workout(vo2Block), 200);
    expect(vo2Long.intensity).toBeGreaterThan(WORKOUT_EFFORT_CALIBRATION.extremeIntensity);
    expect(vo2Long.stressScore).toBeGreaterThanOrEqual(WORKOUT_EFFORT_CALIBRATION.extremeIntensityMinStress);
    expect(vo2Long.difficulty).toBe(WORKOUT_DIFFICULTY_EXTREME);

    // Short-short VO2 30/15s (~33 min) is Hard, not Extreme.
    const shortBlock = [erg("Warm up", 300, 100, 150), erg("Build", 180, 150, 190), erg("Settle", 120, 110)];
    for (let set = 0; set < 2; set++) {
      if (set > 0) shortBlock.push(erg("Set recover", 180, 110));
      for (let i = 0; i < 10; i++) shortBlock.push(erg("VO2 surge", 30, 260), erg("Breather", 15, 120));
    }
    shortBlock.push(erg("Cool down", 300, 110, 80));
    const vo2Short = workoutEffort(workout(shortBlock), 200);
    expect(vo2Short.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);

    // Anaerobic 8 × 1 min at 175% FTP with long recoveries (~40 min).
    const anaerobicBlock = [erg("Warm up", 420, 100, 165)];
    for (let i = 0; i < 8; i++) anaerobicBlock.push(erg("Anaerobic", 60, 350), erg("Recover", 150, 110));
    anaerobicBlock.push(erg("Cool down", 300, 110, 80));
    const anaerobic = workoutEffort(workout(anaerobicBlock), 200);
    expect(anaerobic.intensity).toBeGreaterThan(1.1);
    expect(anaerobic.stressScore).toBeGreaterThanOrEqual(WORKOUT_EFFORT_CALIBRATION.extremeStress);
    expect(anaerobic.difficulty).toBe(WORKOUT_DIFFICULTY_EXTREME);

    // Race-day opener: short surges, low total load -> Moderate, not Hard.
    const opener = workoutEffort(
      workout([erg("Warm up", 300, 100, 150), erg("Tempo", 120, 175), erg("Recover", 180, 110), erg("Threshold", 120, 200), erg("Surge", 30, 260), erg("Recover", 120, 110), erg("Spin down", 240, 110, 80)]),
      200,
    );
    expect(opener.peakIntensity).toBeCloseTo(1.3, 6);
    expect(opener.difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
  });
});

describe("FTP-aware effective difficulty", () => {
  const thresholdWorkout = workout([
    erg("Warm up", 300, 100, 150),
    erg("Threshold", 600, 200),
    erg("Recover", 120, 100),
    erg("Threshold", 600, 200),
    erg("Cool down", 300, 120, 80),
  ]);

  it("same threshold workout becomes harder at lower FTP and easier at higher FTP", () => {
    const at150 = workoutEffort(thresholdWorkout, 150);
    const at200 = workoutEffort(thresholdWorkout, 200);
    const at250 = workoutEffort(thresholdWorkout, 250);
    expect(at150.intensity).toBeGreaterThan(at200.intensity);
    expect(at200.intensity).toBeGreaterThan(at250.intensity);
    expect(at150.stressScore).toBeGreaterThan(at200.stressScore);
    expect(at200.stressScore).toBeGreaterThan(at250.stressScore);
    expect(at150.peakIntensity).toBeCloseTo(200 / 150, 6);
    expect(at250.peakIntensity).toBeCloseTo(200 / 250, 6);
    expect(at150.difficulty).toBe(WORKOUT_DIFFICULTY_EXTREME);
    expect(at200.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    expect(at250.difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
  });

  it("tier rank is monotonically non-increasing as FTP rises (same fixed-watt targets)", () => {
    let prevRank = rank(workoutEffort(thresholdWorkout, 50).difficulty);
    expect(prevRank).toBe(rank(WORKOUT_DIFFICULTY_EXTREME));
    for (const ftp of [100, 125, 150, 175, 200, 225, 250, 275, 300, 350, 400, 500, 600]) {
      const m = workoutEffort(thresholdWorkout, ftp);
      const nextRank = rank(m.difficulty);
      expect(nextRank).toBeLessThanOrEqual(prevRank);
      prevRank = nextRank;
    }
  });

  it("lower FTP pushes more of the catalog to Hard/Extreme and higher FTP softens labels", () => {
    const easySpin = workout([erg("Easy", 1200, 100)]);
    const sweetSpot = workout([
      erg("Warm up", 300, 100, 150),
      erg("Sweet spot", 900, 175),
      erg("Recover", 240, 110),
      erg("Sweet spot", 900, 175),
      erg("Cool down", 300, 120, 80),
    ]);
    const longRide = workout([erg("Long", 5400, 150)]);
    for (const w of [easySpin, sweetSpot, longRide]) {
      const low = workoutEffort(w, 150);
      const mid = workoutEffort(w, 200);
      const high = workoutEffort(w, 270);
      expect(rank(low.difficulty)).toBeGreaterThanOrEqual(rank(mid.difficulty));
      expect(rank(mid.difficulty)).toBeGreaterThanOrEqual(rank(high.difficulty));
    }
    expect(workoutEffort(easySpin, 200).difficulty).toBe(WORKOUT_DIFFICULTY_EASY);
    expect(workoutEffort(sweetSpot, 150).difficulty).toBe(WORKOUT_DIFFICULTY_EXTREME);
    expect(workoutEffort(sweetSpot, 200).difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    expect(workoutEffort(sweetSpot, 270).difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(workoutEffort(longRide, 200).difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    expect(workoutEffort(longRide, 150).difficulty).toBe(WORKOUT_DIFFICULTY_EXTREME);
  });

  it("defaults to the 200 W reference FTP and exposes effectiveWorkoutDifficulty", () => {
    expect(workoutEffort(thresholdWorkout).difficulty).toBe(
      effectiveWorkoutDifficulty(thresholdWorkout, 200),
    );
    expect(effectiveWorkoutDifficulty(thresholdWorkout, 250)).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(effectiveWorkoutDifficulty(thresholdWorkout, 150)).toBe(WORKOUT_DIFFICULTY_EXTREME);
  });
});

describe("SIM-only and mixed workouts", () => {
  it("estimates SIM-only grade workouts from gradient severity and duration", () => {
    // 34-minute rolling hills: peak ~4.5% grade, mostly moderate effort.
    const rolling = workout([
      sim("Flat start", 240, 0, 50),
      ...[0, 1, 2, 3, 4].flatMap(() => [
        sim("Climb", 150, 150, 450),
        sim("Crest", 90, 450, 100),
        sim("Valley", 60, 50, 150),
      ]),
      sim("Flat finish", 300, 0, 0),
    ]);
    const m = workoutEffort(rolling, 200);
    expect(m.source).toBe("steps");
    expect(m.hasSim).toBe(true);
    expect(m.hasErg).toBe(false);
    expect(m.peakIntensity).toBeCloseTo(0.9175, 6);
    expect(m.intensity).toBeGreaterThan(0.7);
    expect(m.intensity).toBeLessThan(0.8);
    expect(m.difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);

    // Long steep SIM climb: high estimated effort -> Extreme.
    const steep = workout([sim("Steep climb", 3600, 600, 600)]);
    const steepMetrics = workoutEffort(steep, 200);
    expect(steepMetrics.intensity).toBeCloseTo(1.03, 6);
    expect(steepMetrics.peakIntensity).toBeCloseTo(1.03, 6);
    expect(steepMetrics.stressScore).toBeGreaterThanOrEqual(WORKOUT_EFFORT_CALIBRATION.extremeStress);
    expect(steepMetrics.difficulty).toBe(WORKOUT_DIFFICULTY_EXTREME);

    // SIM grade estimates do not depend on the rider's FTP preference.
    expect(workoutEffort(rolling, 150).intensity).toBeCloseTo(m.intensity, 6);
    expect(workoutEffort(steep, 250).difficulty).toBe(WORKOUT_DIFFICULTY_EXTREME);

    // Uphill ramps integrate start/end grades; descents clamp to low effort.
    const ramp = workoutEffort(workout([sim("Ramp", 600, 200, 600)]), 200);
    expect(ramp.averageIntensity).toBeCloseTo((0.73 + 1.03) / 2, 6);
    expect(ramp.peakIntensity).toBeCloseTo(1.03, 6);
    const descent = workoutEffort(workout([sim("Descent", 600, -600, -600)]), 200);
    expect(descent.intensity).toBeCloseTo(0.3, 6);
    expect(descent.difficulty).toBe(WORKOUT_DIFFICULTY_EASY);
  });

  it("combines ERG and SIM steps by time for mixed workouts and still reacts to FTP", () => {
    const mixed = workout([
      erg("Tempo", 1000, 150),
      sim("Rolling climb", 1250, 200, 400),
    ]);
    const at200 = workoutEffort(mixed, 200);
    expect(at200.hasErg).toBe(true);
    expect(at200.hasSim).toBe(true);
    expect(at200.durationS).toBe(2250);
    // Between the pure ERG IF (0.75) and the SIM segment's estimated effort.
    expect(at200.intensity).toBeGreaterThan(0.75);
    expect(at200.intensity).toBeLessThan(0.85);
    expect(at200.peakIntensity).toBeCloseTo(0.88, 6);
    expect(at200.difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);

    const at150 = workoutEffort(mixed, 150);
    const at250 = workoutEffort(mixed, 250);
    expect(rank(at150.difficulty)).toBeGreaterThan(rank(at200.difficulty));
    expect(rank(at200.difficulty)).toBeGreaterThanOrEqual(rank(at250.difficulty));
    expect(at150.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);

    // Equal duration weighting: mixed duration is the sum of both modes.
    const halfErg = workoutEffort(workout([erg("Tempo", 1000, 150)]), 200);
    const halfSim = workoutEffort(workout([sim("Climb", 1250, 200, 400)]), 200);
    const expectedQuartic =
      (1000 * halfErg.intensity ** 4 + 1250 * halfSim.intensity ** 4) / 2250;
    expect(at200.intensity).toBeCloseTo(Math.pow(expectedQuartic, 0.25), 6);
  });

  it("mixed sessions with a threshold SIM pitch still land Hard", () => {
    const race = workout([
      erg("Warm up", 300, 100, 150),
      sim("Rolling road", 360, 100, 400),
      erg("Tempo surge", 240, 180),
      sim("Race climb", 420, 400, 700),
      erg("Recovery spin", 180, 110),
      erg("Threshold push", 300, 205),
      sim("Fast descent", 180, -200, 0),
      erg("Sprint finish", 30, 380),
      erg("Cool down", 240, 110, 80),
    ]);
    const m = workoutEffort(race, 200);
    expect(m.durationS).toBe(2250);
    expect(m.intensity).toBeGreaterThan(0.85);
    expect(m.difficulty).toBe(WORKOUT_DIFFICULTY_HARD);
    expect(workoutEffort(race, 150).difficulty).toBe(WORKOUT_DIFFICULTY_EXTREME);
  });
});

describe("metadata fallback and summaries", () => {
  it("falls back to stored difficulty metadata when there are no timed steps", () => {
    for (const input of [
      { steps: [], difficulty: WORKOUT_DIFFICULTY_EXTREME },
      { steps: [erg("Zero", 0, 300)], difficulty: WORKOUT_DIFFICULTY_HARD },
      { steps: [erg("Negative", -30, 300)], difficulty: WORKOUT_DIFFICULTY_MODERATE },
      { difficulty: WORKOUT_DIFFICULTY_EXTREME },
    ]) {
      const m = workoutEffort(input, 200);
      expect(m.source).toBe("metadata");
      expect(m.durationS).toBe(0);
      expect(m.averageIntensity).toBe(0);
      expect(m.intensity).toBe(0);
      expect(m.peakIntensity).toBe(0);
      expect(m.stressScore).toBe(0);
    }
    expect(workoutEffort({ steps: [], difficulty: WORKOUT_DIFFICULTY_EXTREME }, 200).difficulty).toBe(
      WORKOUT_DIFFICULTY_EXTREME,
    );
    // Missing/unknown stored metadata normalizes to Moderate.
    expect(workoutEffort({}, 200).difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
    expect(workoutEffort({ steps: [], difficulty: 99 }, 200).difficulty).toBe(
      WORKOUT_DIFFICULTY_MODERATE,
    );
    // Legacy workouts without stored metadata still compute from their steps.
    const legacy = workout([erg("Spin", 1800, 150)] as WorkoutStep[]);
    expect(workoutEffort({ steps: legacy.steps }, 200).source).toBe("steps");
    expect(workoutEffort({ steps: legacy.steps }, 200).difficulty).toBe(WORKOUT_DIFFICULTY_MODERATE);
  });

  it("formats concise FTP-relative summaries for tooltips", () => {
    const hour = workoutEffort(workout([erg("Hour", 3600, 200)]), 200);
    expect(workoutEffortSummary(hour)).toBe(
      "Extreme · 100% FTP avg · IF 1.00 · Peak 100% FTP · Load 100",
    );
    const simOnly = workoutEffort(workout([sim("Grade", 600, 400, 400)]), 200);
    expect(workoutEffortSummary(simOnly)).toBe(
      "Moderate · 88% FTP avg · IF 0.88 · Peak 88% FTP · Load 13 · SIM grades estimated",
    );
    const fallback = workoutEffort({ steps: [], difficulty: WORKOUT_DIFFICULTY_HARD }, 200);
    expect(workoutEffortSummary(fallback)).toBe("Hard · saved difficulty (no timed steps)");
    const mixed = workoutEffort(workout([erg("Erg", 600, 150), sim("Sim", 600, 400, 400)]), 200);
    expect(workoutEffortSummary(mixed)).toContain("SIM grades estimated");
  });
});
