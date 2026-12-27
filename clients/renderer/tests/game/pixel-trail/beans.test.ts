import { describe, expect, it } from "vitest";
import {
  BEAN_OFFSET_M,
  BEAN_SLOT_M,
  beanSlotsInRange,
  beanSpawnChance,
  beansBefore,
  beansPerLap,
} from "../../../src/game/pixel-trail/beans";
import { TRAILS } from "../../../src/game/pixel-trail/trails";
import type { Difficulty, Trail, TrailSection } from "../../../src/game/pixel-trail/types";

function section(
  name: string,
  startM: number,
  endM: number,
  overrides: Partial<TrailSection> = {},
): TrailSection {
  return {
    name,
    startM,
    endM,
    gainM: 0,
    maxGradePct: 0,
    minGradePct: 0,
    ...overrides,
  };
}

function trail(
  distanceM: number,
  gradePct: number,
  opts: {
    difficulty?: Difficulty;
    sections?: TrailSection[];
  } = {},
): Trail {
  return {
    id: `synthetic-${gradePct}`,
    name: "Synthetic",
    tagline: "",
    difficulty: opts.difficulty ?? "Easy",
    biome: TRAILS[0].biome,
    distanceM,
    elevationGainM: 0,
    maxGradePct: gradePct,
    estimatedMin: 1,
    accent: "#ffffff",
    sections: opts.sections ?? [section("All", 0, distanceM, { maxGradePct: gradePct, minGradePct: gradePct })],
    elevationAt: (m) => (Math.max(0, Math.min(distanceM, m)) * gradePct) / 100,
    gradePctAt: () => gradePct,
  };
}

describe("grade-aware bean schedule", () => {
  it("raises spawn chance monotonically with grade and on hard sections", () => {
    const flat = beanSpawnChance(0, null, "Moderate");
    const gentle = beanSpawnChance(1, null, "Moderate");
    const climb = beanSpawnChance(3, null, "Moderate");
    const steep = beanSpawnChance(6, null, "Moderate");
    const descent = beanSpawnChance(-3, null, "Moderate");
    expect(flat).toBeLessThan(gentle);
    expect(gentle).toBeLessThan(climb);
    expect(climb).toBeLessThan(steep);
    expect(descent).toBeLessThan(flat);

    // A hard climbing section keeps beans busy even on a brief switchback dip.
    const hardSection = section("Wall", 0, 1000, { gainM: 90, maxGradePct: 5 });
    expect(beanSpawnChance(0, hardSection, "Moderate")).toBeGreaterThanOrEqual(0.68);
    expect(beanSpawnChance(6, null, "Extreme")).toBeGreaterThan(
      beanSpawnChance(6, null, "Easy"),
    );
    // Pure descents remain rare.
    const down = section("Down", 0, 1000, { minGradePct: -3, maxGradePct: 0.5 });
    expect(beanSpawnChance(-3, down, "Moderate")).toBeLessThanOrEqual(0.04);
  });

  it("places every slot on the 20 m grid inside the route, in ascending order", () => {
    for (const t of TRAILS) {
      const slots = beanSlotsInRange(t, 0, t.distanceM);
      expect(slots.length).toBeGreaterThan(0);
      let prev = 0;
      for (const slot of slots) {
        expect(slot.m).toBeGreaterThan(prev);
        expect(slot.m).toBeGreaterThanOrEqual(BEAN_OFFSET_M);
        expect(slot.m).toBeLessThan(t.distanceM);
        expect((slot.m - BEAN_OFFSET_M) % BEAN_SLOT_M).toBe(0);
        expect(Number.isInteger(slot.index)).toBe(true);
        prev = slot.m;
      }
    }
  });

  it("counts collected beans at exact hit boundaries and handles clamped distances", () => {
    const t = trail(1000, 6);
    const slots = beanSlotsInRange(t, 0, t.distanceM);
    expect(slots.length).toBeGreaterThan(30);
    expect(beansBefore(t, -50)).toBe(0);
    expect(beansBefore(t, 0)).toBe(0);
    const first = slots[0];
    expect(beansBefore(t, first.m - 0.001)).toBe(0);
    expect(beansBefore(t, first.m)).toBe(1);
    const second = slots[1];
    expect(beansBefore(t, second.m - 0.001)).toBe(1);
    expect(beansBefore(t, second.m)).toBe(2);
    expect(beansBefore(t, 1000)).toBe(beansPerLap(t));
    expect(beansBefore(t, 5000)).toBe(beansPerLap(t));
  });

  it("showers steep/hard climbs with far more beans than flats or descents", () => {
    const steep = trail(6000, 6.5, { difficulty: "Extreme" });
    const flat = trail(6000, 0);
    const descent = trail(6000, -5, {
      sections: [section("Down", 0, 6000, { maxGradePct: 0.2, minGradePct: -5 })],
    });
    const perKm = (t: Trail): number => beansPerLap(t) / (t.distanceM / 1000);
    expect(perKm(steep)).toBeGreaterThan(40);
    expect(perKm(flat)).toBeLessThan(6);
    expect(perKm(descent)).toBeLessThan(3);
    expect(perKm(steep)).toBeGreaterThan(perKm(flat) * 8);
  });

  it("returns only beans in the requested visible range", () => {
    const t = trail(1000, 6.5);
    const all = beanSlotsInRange(t, 0, 1000);
    const window = beanSlotsInRange(t, 200, 400);
    expect(window.length).toBeGreaterThan(0);
    for (const slot of window) {
      expect(slot.m).toBeGreaterThan(200);
      expect(slot.m).toBeLessThanOrEqual(400);
    }
    expect(window).toEqual(all.filter((s) => s.m > 200 && s.m <= 400));
    expect(beanSlotsInRange(t, 600, 300)).toEqual([]);
  });

  it("produces beans on the real catalog's steep climbs but not wall-to-wall on flats", () => {
    const neverest = TRAILS.find((t) => t.id === "mount-neverest")!;
    const century = TRAILS.find((t) => t.id === "lake-ontario-century")!;
    const neverestPerKm = beansPerLap(neverest) / (neverest.distanceM / 1000);
    const centuryPerKm = beansPerLap(century) / (century.distanceM / 1000);
    expect(neverestPerKm).toBeGreaterThan(centuryPerKm * 6);
    expect(centuryPerKm).toBeLessThan(6);

    // The dead-flat prairie century is the sparsest bean route in the catalog.
    const flatlands = TRAILS.find((t) => t.id === "flatlands-of-bore")!;
    const flatlandsPerKm = beansPerLap(flatlands) / (flatlands.distanceM / 1000);
    expect(flatlandsPerKm).toBeLessThan(centuryPerKm);
    expect(flatlandsPerKm).toBeLessThan(4);
    expect(neverestPerKm).toBeGreaterThan(flatlandsPerKm * 8);
  });

  it("keeps both alpine 1.5 km warm-ups sparse and their summit climbs dense", () => {
    for (const id of ["mount-neverest", "mount-sometimesest"]) {
      const t = TRAILS.find((item) => item.id === id)!;
      const warmup = beanSlotsInRange(t, 0, 1500);
      const summit = beanSlotsInRange(t, t.distanceM - 4000, t.distanceM);
      expect(warmup.length).toBeLessThan(12);
      expect(summit.length).toBeGreaterThan(warmup.length * 4);
    }
  });
});
