import { describe, expect, it } from "vitest";
import {
  formatClock,
  formatGradePct,
  formatGradeRange,
  formatPowerRange,
  formatStepTarget,
  formatStepTargetWithMode,
} from "../../src/app/format";

describe("formatClock", () => {
  it("formats sub-hour times as m:ss with zero padding", () => {
    expect(formatClock(0)).toBe("0:00");
    expect(formatClock(5)).toBe("0:05");
    expect(formatClock(59)).toBe("0:59");
    expect(formatClock(60)).toBe("1:00");
    expect(formatClock(605)).toBe("10:05");
    expect(formatClock(3599)).toBe("59:59");
  });

  it("switches to h:mm:ss once hours are present", () => {
    expect(formatClock(3600)).toBe("1:00:00");
    expect(formatClock(3661)).toBe("1:01:01");
    expect(formatClock(86399)).toBe("23:59:59");
  });

  it("rounds fractional seconds, clamps negatives, and handles carry", () => {
    expect(formatClock(59.4)).toBe("0:59");
    expect(formatClock(59.6)).toBe("1:00");
    expect(formatClock(-10)).toBe("0:00");
    expect(formatClock(3599.6)).toBe("1:00:00");
  });
});

describe("formatPowerRange", () => {
  it("collapses equal targets and renders ramps with an arrow", () => {
    expect(formatPowerRange(200, 200)).toBe("200 W");
    expect(formatPowerRange(100, 150)).toBe("100 → 150 W");
    expect(formatPowerRange(0, 0)).toBe("0 W");
  });
});

describe("grade formatters", () => {
  it("formats centi-percent grades with signs and minimal precision", () => {
    expect(formatGradePct(0)).toBe("0.0%");
    expect(formatGradePct(350)).toBe("+3.5%");
    expect(formatGradePct(425)).toBe("+4.25%");
    expect(formatGradePct(405)).toBe("+4.05%");
    expect(formatGradePct(-250)).toBe("-2.5%");
    expect(formatGradePct(-5)).toBe("-0.05%");
    expect(formatGradePct(2000)).toBe("+20.0%");
    expect(formatGradePct(-2000)).toBe("-20.0%");
    expect(formatGradePct(Number.NaN)).toBe("0.0%");
  });

  it("renders grade ranges and mode-aware step targets", () => {
    expect(formatGradeRange(300, 300)).toBe("+3.0%");
    expect(formatGradeRange(300, 600)).toBe("+3.0% → +6.0%");
    expect(formatGradeRange(-400, -100)).toBe("-4.0% → -1.0%");
    expect(
      formatStepTarget({
        startPowerW: 150,
        endPowerW: 150,
        mode: 0,
      }),
    ).toBe("150 W");
    expect(
      formatStepTarget({
        mode: 1,
        startPowerW: 0,
        endPowerW: 0,
        startGradeCentiPct: 250,
        endGradeCentiPct: 500,
      }),
    ).toBe("+2.5% → +5.0%");
    expect(
      formatStepTargetWithMode({
        startPowerW: 0,
        endPowerW: 0,
        mode: 1,
        startGradeCentiPct: 390,
        endGradeCentiPct: 390,
      }),
    ).toBe("SIM +3.9%");
    // Missing mode defaults to ERG.
    expect(
      formatStepTargetWithMode({ startPowerW: 100, endPowerW: 200 }),
    ).toBe("100 → 200 W");
  });
});
