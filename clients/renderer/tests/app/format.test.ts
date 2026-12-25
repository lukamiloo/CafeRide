import { describe, expect, it } from "vitest";
import { formatClock, formatPowerRange } from "../../src/app/format";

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
