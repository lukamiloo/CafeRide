import { describe, expect, it } from "vitest";
import { TARGET_TOLERANCE, cadenceGuidance, powerGuidance } from "../../src/app/targets";

describe("target guidance", () => {
  it("exposes the 5-unit tolerance", () => {
    expect(TARGET_TOLERANCE).toBe(5);
  });

  it("is inactive unless both live and target are available", () => {
    const inactive = { active: false, off: false, guide: "" };
    expect(powerGuidance(null, 200)).toEqual(inactive);
    expect(powerGuidance(200, null)).toEqual(inactive);
    expect(powerGuidance(null, null)).toEqual(inactive);
    expect(cadenceGuidance(null, 90)).toEqual(inactive);
    expect(cadenceGuidance(90, null)).toEqual(inactive);
  });

  it("treats the tolerance boundary as on target", () => {
    expect(powerGuidance(200, 200)).toEqual({ active: true, off: false, guide: "On target" });
    expect(powerGuidance(195, 200)).toEqual({ active: true, off: false, guide: "On target" });
    expect(powerGuidance(205, 200)).toEqual({ active: true, off: false, guide: "On target" });
    expect(cadenceGuidance(85, 90)).toEqual({ active: true, off: false, guide: "On target" });
    expect(cadenceGuidance(95, 90)).toEqual({ active: true, off: false, guide: "On target" });
  });

  it("guides low and high power outside tolerance", () => {
    expect(powerGuidance(194.9, 200)).toEqual({
      active: true,
      off: true,
      guide: "More power",
    });
    expect(powerGuidance(205.1, 200)).toEqual({
      active: true,
      off: true,
      guide: "Less power",
    });
  });

  it("guides low and high cadence outside tolerance", () => {
    expect(cadenceGuidance(84.9, 90)).toEqual({
      active: true,
      off: true,
      guide: "Pedal faster",
    });
    expect(cadenceGuidance(95.1, 90)).toEqual({
      active: true,
      off: true,
      guide: "Pedal slower",
    });
  });
});
