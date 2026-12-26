import { describe, expect, it } from "vitest";
import {
  GRADIENT_GAUGE_HALF_RANGE_CENTI,
  gaugeNeedle,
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

describe("gradient metric for SIM steps", () => {
  it("shows the live interpolated grade on a flat SIM step", () => {
    const m = gradientMetric(simInput());
    expect(m.visible).toBe(true);
    expect(m.state).toBe("sim");
    expect(m.badge).toBe("SIM");
    expect(m.valueCentiPct).toBe(350);
    expect(m.text).toBe("+3.5%");
    expect(m.detail).toBe("Steady grade");
    expect(m.direction).toBe("flat");
    expect(m.endCentiPct).toBe(350);
    expect(m.needle).toBeCloseTo(gaugeNeedle(350), 6);
    expect(m.ariaLabel).toBe("Gradient +3.5%, steady grade.");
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
    expect(m.direction).toBe("up");
    expect(m.detail).toBe("↑ ramp to +6.0%");
    expect(m.endCentiPct).toBe(600);
    expect(m.ariaLabel).toBe("Gradient +2.5%, ramping up to +6.0%.");
    expect(m.title).toContain("rising to +6.0%");
  });

  it("shows ramp-down direction and negative grades", () => {
    const m = gradientMetric(
      simInput({
        targetGradeCentiPct: 500,
        step: { mode: MODE_SIM, startGradeCentiPct: 600, endGradeCentiPct: 200 },
      }),
    );
    expect(m.direction).toBe("down");
    expect(m.detail).toBe("↓ ramp to +2.0%");
    expect(m.ariaLabel).toBe("Gradient +5.0%, easing down to +2.0%.");
    expect(m.title).toContain("easing to +2.0%");

    const descent = gradientMetric(
      simInput({
        targetGradeCentiPct: -250,
        step: { mode: MODE_SIM, startGradeCentiPct: -150, endGradeCentiPct: -400 },
      }),
    );
    expect(descent.text).toBe("-2.5%");
    expect(descent.direction).toBe("down");
    expect(descent.detail).toBe("↓ ramp to -4.0%");
    expect(descent.needle!).toBeLessThan(0.5);
  });

  it("treats a grade within 0.05 % of the ramp end as steady", () => {
    const m = gradientMetric(
      simInput({
        targetGradeCentiPct: 598,
        step: { mode: MODE_SIM, startGradeCentiPct: 0, endGradeCentiPct: 600 },
      }),
    );
    expect(m.direction).toBe("flat");
    expect(m.detail).toBe("Steady grade");
  });

  it("falls back to the trainer SIM grade when the state grade is missing", () => {
    const m = gradientMetric(
      simInput({
        targetGradeCentiPct: undefined,
        trainerMode: TRAINER_SIM,
        trainerSimGradeCentiPct: 425,
      }),
    );
    expect(m.state).toBe("sim-fallback");
    expect(m.badge).toBe("SIM");
    expect(m.valueCentiPct).toBe(425);
    expect(m.text).toBe("+4.25%");
  });

  it("falls back to own step interpolation when neither live source is available", () => {
    const halfway = gradientMetric(
      simInput({
        targetGradeCentiPct: undefined,
        trainerMode: null,
        trainerSimGradeCentiPct: null,
        stepDurationS: 60,
        stepRemainingS: 30,
        step: { mode: MODE_SIM, startGradeCentiPct: 0, endGradeCentiPct: 600 },
      }),
    );
    expect(halfway.state).toBe("sim-fallback");
    expect(halfway.valueCentiPct).toBe(300);
    expect(halfway.text).toBe("+3.0%");
    expect(halfway.direction).toBe("up");

    const start = gradientMetric(
      simInput({
        targetGradeCentiPct: undefined,
        trainerMode: null,
        trainerSimGradeCentiPct: null,
        stepDurationS: 60,
        stepRemainingS: 60,
        step: { mode: MODE_SIM, startGradeCentiPct: 100, endGradeCentiPct: 500 },
      }),
    );
    expect(start.valueCentiPct).toBe(100);
  });

  it("stays visible (waiting) when a SIM step has no grade source yet", () => {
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
    expect(m.detail).toBe("Waiting for grade");
    expect(m.needle).toBeNull();
    expect(m.ariaLabel).toContain("unavailable");
  });
});

describe("gradient metric is hidden for ERG steps", () => {
  it("marks the metric invisible on ERG steps instead of showing a placeholder", () => {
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
    expect(m.badge).toBe("ERG");
    expect(m.valueCentiPct).toBeNull();
    expect(m.text).toBe("—");
    expect(m.unit).toBe("");
    expect(m.needle).toBeNull();
    expect(m.endCentiPct).toBeNull();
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
    expect(m.badge).toBe("ERG");
    expect(m.text).toBe("—");
    expect(m.needle).toBeNull();
    expect(m.detail).toBe("ERG · power drives trainer");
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
});

describe("gradient gauge needle", () => {
  it("maps grades linearly around the centre and clamps extremes", () => {
    expect(GRADIENT_GAUGE_HALF_RANGE_CENTI).toBe(1000);
    expect(gaugeNeedle(0)).toBe(0.5);
    expect(gaugeNeedle(500)).toBeCloseTo(0.75, 6);
    expect(gaugeNeedle(-500)).toBeCloseTo(0.25, 6);
    expect(gaugeNeedle(1000)).toBe(1);
    expect(gaugeNeedle(-1000)).toBe(0);
    expect(gaugeNeedle(5000)).toBe(1);
    expect(gaugeNeedle(-5000)).toBe(0);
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
