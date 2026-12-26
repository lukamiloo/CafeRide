import { describe, expect, it } from "vitest";
import {
  DEFAULT_FTP_W,
  EFFORT_ZONES,
  HR_LINE_COLOR,
  HR_ZONE_BPM_UPPER,
  POWER_ZONE_FTP_UPPER,
  clampZoneIndex,
  ftpReference,
  hrZoneIndex,
  powerFtpFraction,
  powerFtpPercent,
  powerZoneIndex,
  zoneColor,
  zoneFor,
  zoneLabel,
} from "../../src/app/workout-zones";

describe("effort zone definitions", () => {
  it("defines the five-zone ramp from recovery to VO2+", () => {
    expect(EFFORT_ZONES.map((z) => z.id)).toEqual([
      "recovery",
      "endurance",
      "tempo",
      "threshold",
      "vo2",
    ]);
    expect(EFFORT_ZONES.map((z) => z.label)).toEqual([
      "Recovery",
      "Endurance",
      "Tempo",
      "Threshold",
      "VO2+",
    ]);
    expect(new Set(EFFORT_ZONES.map((z) => z.color)).size).toBe(5);
    EFFORT_ZONES.forEach((zone, i) => {
      expect(zone.index).toBe(i);
      expect(zone.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(zone.powerFill).toContain("rgba(");
      // Power volumes are the only filled series; HR draws as its own line.
      expect(zone).not.toHaveProperty("hrFill");
    });
  });

  it("gives the heart-rate series its own magenta colour outside the power ramp", () => {
    expect(HR_LINE_COLOR).toBe("#e879f9");
    expect(HR_LINE_COLOR).toMatch(/^#[0-9a-f]{6}$/);
    // Distinct from every power-zone hue (blue/teal/amber/orange/rose).
    expect(EFFORT_ZONES.map((z) => z.color)).not.toContain(HR_LINE_COLOR);
  });

  it("exposes the FTP and bpm zone boundaries in ascending order", () => {
    expect([...POWER_ZONE_FTP_UPPER]).toEqual([0.55, 0.75, 0.9, 1.05]);
    expect([...HR_ZONE_BPM_UPPER]).toEqual([115, 135, 153, 170]);
  });
});

describe("power zones relative to FTP", () => {
  it("uses the 200 W default when the FTP preference is missing or invalid", () => {
    expect(DEFAULT_FTP_W).toBe(200);
    expect(ftpReference(undefined)).toBe(200);
    expect(ftpReference(null)).toBe(200);
    expect(ftpReference(0)).toBe(200);
    expect(ftpReference(-50)).toBe(200);
    expect(ftpReference(Number.NaN)).toBe(200);
    expect(ftpReference(265)).toBe(265);
  });

  it("maps watts to zones at the FTP-relative boundaries", () => {
    // FTP 200 W → bounds 110 / 150 / 180 / 210 W.
    expect(powerZoneIndex(0, 200)).toBe(0);
    expect(powerZoneIndex(100, 200)).toBe(0); // 50 %
    expect(powerZoneIndex(110, 200)).toBe(0); // 55 % inclusive
    expect(powerZoneIndex(111, 200)).toBe(1);
    expect(powerZoneIndex(150, 200)).toBe(1); // 75 %
    expect(powerZoneIndex(151, 200)).toBe(2);
    expect(powerZoneIndex(180, 200)).toBe(2); // 90 %
    expect(powerZoneIndex(181, 200)).toBe(3);
    expect(powerZoneIndex(200, 200)).toBe(3); // 100 %
    expect(powerZoneIndex(210, 200)).toBe(3); // 105 %
    expect(powerZoneIndex(211, 200)).toBe(4);
    expect(powerZoneIndex(400, 200)).toBe(4);
  });

  it("recolors the same watts when the rider's FTP preference changes", () => {
    expect(powerZoneIndex(200, 400)).toBe(0); // 50 % → recovery
    expect(powerZoneIndex(200, 300)).toBe(1); // 67 % → endurance
    expect(powerZoneIndex(200, 250)).toBe(2); // 80 % → tempo
    expect(powerZoneIndex(200, 200)).toBe(3); // 100 % → threshold
    expect(powerZoneIndex(200, 160)).toBe(4); // 125 % → VO2+
  });

  it("treats missing, zero, negative or non-finite watts as recovery", () => {
    expect(powerZoneIndex(0, 250)).toBe(0);
    expect(powerZoneIndex(-30, 250)).toBe(0);
    expect(powerZoneIndex(Number.NaN, 250)).toBe(0);
    // Missing FTP falls back to 200 W: 250 W = 125 % → VO2+.
    expect(powerZoneIndex(250, undefined)).toBe(4);
  });

  it("reports power as a percent and bounded fraction of FTP", () => {
    expect(powerFtpPercent(200, 250)).toBe(80);
    expect(powerFtpPercent(0, 250)).toBe(0);
    expect(powerFtpPercent(-10, 250)).toBe(0);
    expect(powerFtpPercent(100, undefined)).toBe(50);
    expect(powerFtpFraction(200, 250)).toBeCloseTo(0.8, 6);
    expect(powerFtpFraction(0, 250)).toBe(0);
    expect(powerFtpFraction(500, 250)).toBe(1); // clamped for gauge contexts
  });
});

describe("heart-rate zones", () => {
  it("maps bpm to zones at the fixed bpm boundaries", () => {
    expect(hrZoneIndex(0)).toBe(0);
    expect(hrZoneIndex(90)).toBe(0);
    expect(hrZoneIndex(115)).toBe(0); // boundary inclusive
    expect(hrZoneIndex(116)).toBe(1);
    expect(hrZoneIndex(135)).toBe(1);
    expect(hrZoneIndex(136)).toBe(2);
    expect(hrZoneIndex(153)).toBe(2);
    expect(hrZoneIndex(154)).toBe(3);
    expect(hrZoneIndex(170)).toBe(3);
    expect(hrZoneIndex(171)).toBe(4);
    expect(hrZoneIndex(195)).toBe(4);
  });

  it("treats non-finite heart rate as recovery", () => {
    expect(hrZoneIndex(Number.NaN)).toBe(0);
    expect(hrZoneIndex(-20)).toBe(0);
    expect(hrZoneIndex(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("zone colour/label lookups", () => {
  it("clamps out-of-range indexes", () => {
    expect(clampZoneIndex(-3)).toBe(0);
    expect(clampZoneIndex(2)).toBe(2);
    expect(clampZoneIndex(99)).toBe(4);
    expect(clampZoneIndex(Number.NaN)).toBe(0);
    expect(zoneColor(0)).toBe("#60a5fa");
    expect(zoneColor(2)).toBe("#f6c85f");
    expect(zoneColor(4)).toBe("#fb7185");
    expect(zoneColor(99)).toBe("#fb7185");
    expect(zoneColor(-1)).toBe("#60a5fa");
    expect(zoneLabel(0)).toBe("Recovery");
    expect(zoneLabel(3)).toBe("Threshold");
    expect(zoneLabel(4)).toBe("VO2+");
    expect(zoneFor(1).id).toBe("endurance");
    expect(zoneFor(10).id).toBe("vo2");
  });
});
