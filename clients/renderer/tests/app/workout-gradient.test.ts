import { describe, expect, it } from "vitest";
import {
  ergGradientMetric,
  gradientMetric,
  type GradientMetricInput,
} from "../../src/app/workout-gradient";
import { formatMetricReadout } from "../../src/components/metric-card";

// Core protocol constants mirrored here so the test documents intent.
const MODE_ERG = 0;
const MODE_SIM = 1;
const TRAINER_SIM = 2;

function simInput(overrides: Partial<GradientMetricInput> = {}): GradientMetricInput {
  return {
    targetMode: MODE_SIM,
    targetGradeCentiPct: 350,
    stepDurationS: 60,
    stepRemainingS: 30,
    step: { mode: MODE_SIM, startGradeCentiPct: 350, endGradeCentiPct: 350 },
    trainerMode: TRAINER_SIM,
    trainerSimGradeCentiPct: 350,
    ...overrides,
  };
}

describe("gradient cell for SIM steps: label + live value only", () => {
  it("shows the live interpolated grade on a flat SIM step", () => {
    const m = gradientMetric(simInput());
    expect(m.visible).toBe(true);
    expect(m.state).toBe("sim");
    expect(m.valueCentiPct).toBe(350);
    expect(m.text).toBe("+3.5%");
    expect(m.unit).toBe("");
    expect(m.ariaLabel).toBe("Gradient +3.5%.");
    expect(m.title).toBe("Live SIM gradient +3.5%.");
  });

  it("prefers the live target grade over the step bounds while ramping up", () => {
    const m = gradientMetric(
      simInput({
        targetGradeCentiPct: 250,
        step: { mode: MODE_SIM, startGradeCentiPct: 0, endGradeCentiPct: 600 },
        trainerSimGradeCentiPct: 999, // ignored: live target wins
      }),
    );
    expect(m.state).toBe("sim");
    expect(m.text).toBe("+2.5%");
    // The cell shows only the current value — no ramp direction/detail.
    expect(m.ariaLabel).toBe("Gradient +2.5%.");
    expect(m.title).toBe("Live SIM gradient +2.5%.");
  });

  it("shows negative grades and single-decimal formatting", () => {
    const descent = gradientMetric(
      simInput({
        targetGradeCentiPct: -250,
        step: { mode: MODE_SIM, startGradeCentiPct: -150, endGradeCentiPct: -400 },
      }),
    );
    expect(descent.text).toBe("-2.5%");
    expect(descent.valueCentiPct).toBe(-250);
    const zero = gradientMetric(simInput({ targetGradeCentiPct: 0 }));
    expect(zero.text).toBe("0.0%");
    const finer = gradientMetric(simInput({ targetGradeCentiPct: 12 }));
    expect(finer.text).toBe("+0.12%");
  });

  it("interpolates the grade from the step bounds and elapsed fraction without a live target", () => {
    const base = {
      targetMode: MODE_SIM,
      targetGradeCentiPct: undefined,
      stepDurationS: 100,
      stepRemainingS: 50, // halfway
      step: { mode: MODE_SIM, startGradeCentiPct: 200, endGradeCentiPct: 600 },
      trainerMode: null,
      trainerSimGradeCentiPct: null,
    };
    const halfway = gradientMetric(base);
    expect(halfway.state).toBe("sim-fallback");
    expect(halfway.visible).toBe(true);
    expect(halfway.valueCentiPct).toBe(400);
    expect(halfway.text).toBe("+4.0%");

    const start = gradientMetric({ ...base, stepRemainingS: 100 });
    expect(start.valueCentiPct).toBe(200);
    const end = gradientMetric({ ...base, stepRemainingS: 0 });
    expect(end.valueCentiPct).toBe(600);
  });

  it("falls back to the trainer-reported SIM grade before interpolating", () => {
    const m = gradientMetric(
      simInput({
        targetGradeCentiPct: undefined,
        step: { mode: MODE_SIM, startGradeCentiPct: 0, endGradeCentiPct: 600 },
        stepRemainingS: 30,
        trainerSimGradeCentiPct: -125,
      }),
    );
    expect(m.state).toBe("sim-fallback");
    expect(m.text).toBe("-1.25%");
    // The trainer grade is only used while actually in SIM mode.
    const ergTrainer = gradientMetric(
      simInput({
        targetGradeCentiPct: undefined,
        step: null,
        trainerMode: 1, // TRAINER_MODE_ERG
        trainerSimGradeCentiPct: 250,
      }),
    );
    expect(ergTrainer.state).toBe("sim");
    expect(ergTrainer.text).toBe("—");
  });

  it("shows a placeholder while waiting for the SIM grade", () => {
    const m = gradientMetric(
      simInput({
        targetGradeCentiPct: undefined,
        trainerMode: null,
        trainerSimGradeCentiPct: null,
        step: null,
      }),
    );
    expect(m.visible).toBe(true);
    expect(m.state).toBe("sim");
    expect(m.valueCentiPct).toBeNull();
    expect(m.text).toBe("—");
    expect(m.ariaLabel).toContain("unavailable");
  });

  it("never exposes gauge, badge, ramp detail or needle fields", () => {
    const m = gradientMetric(simInput()) as unknown as Record<string, unknown>;
    for (const key of ["badge", "detail", "direction", "needle", "endCentiPct"]) {
      expect(m).not.toHaveProperty(key);
    }
  });
});

describe("gradient cell is hidden for ERG steps", () => {
  it("marks the cell invisible on ERG steps instead of showing a placeholder", () => {
    const m = gradientMetric({
      targetMode: MODE_ERG,
      targetGradeCentiPct: 0,
      stepDurationS: 60,
      stepRemainingS: 20,
      step: { mode: MODE_ERG, startGradeCentiPct: 300, endGradeCentiPct: 600 },
      trainerMode: 1, // TRAINER_MODE_ERG
      trainerSimGradeCentiPct: 0,
    });
    expect(m.visible).toBe(false);
    expect(m.state).toBe("erg");
    expect(m.valueCentiPct).toBeNull();
    expect(m.text).toBe("—");
    expect(m.unit).toBe("");
    expect(m.ariaLabel).toContain("hidden in ERG mode");
    expect(m.title).toContain("no gradient metric");
  });

  it("stays hidden on ERG steps even when the trainer reports a SIM grade", () => {
    const m = gradientMetric({
      targetMode: MODE_ERG,
      targetGradeCentiPct: 0,
      stepDurationS: 60,
      stepRemainingS: 20,
      trainerMode: TRAINER_SIM,
      trainerSimGradeCentiPct: 250,
    });
    expect(m.visible).toBe(false);
    expect(m.state).toBe("erg");
    expect(m.text).toBe("—");
  });

  it("treats a missing target mode as ERG (no gradient metric)", () => {
    const m = gradientMetric({
      stepDurationS: 60,
      stepRemainingS: 30,
      step: { mode: MODE_SIM, startGradeCentiPct: 200, endGradeCentiPct: 200 },
    });
    expect(m.visible).toBe(false);
    expect(m.state).toBe("erg");
  });

  it("ergGradientMetric matches the hidden ERG shape", () => {
    const m = ergGradientMetric();
    expect(m.visible).toBe(false);
    expect(m.state).toBe("erg");
    expect(m.valueCentiPct).toBeNull();
    expect(m.text).toBe("—");
  });
});

describe("metric card readout formatting", () => {
  it("formats power, heart rate and cadence as whole numbers", () => {
    expect(formatMetricReadout(0, 199.6, "metric")).toBe("200");
    expect(formatMetricReadout(1, 142.4, "metric")).toBe("142");
    expect(formatMetricReadout(2, 89.6, "metric")).toBe("90");
    expect(formatMetricReadout(0, 0, "metric")).toBe("0");
  });

  it("formats speed with one decimal in the selected units", () => {
    expect(formatMetricReadout(3, 6.8, "metric")).toBe("24.5"); // 6.8 m/s = 24.48 km/h
    expect(formatMetricReadout(3, 6.8, "imperial")).toBe("15.2"); // mph
  });

  it("formats distance with two decimals in the selected units", () => {
    expect(formatMetricReadout(4, 12_345, "metric")).toBe("12.35");
    expect(formatMetricReadout(4, 1609.344, "imperial")).toBe("1.00");
  });

  it("returns placeholders for non-finite values and clamps negatives", () => {
    expect(formatMetricReadout(0, Number.NaN, "metric")).toBe("--");
    expect(formatMetricReadout(2, Number.POSITIVE_INFINITY, "metric")).toBe("--");
    expect(formatMetricReadout(3, -4, "metric")).toBe("0.0");
  });
});
