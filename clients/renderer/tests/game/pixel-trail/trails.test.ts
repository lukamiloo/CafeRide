import { describe, expect, it } from "vitest";
import trailsJson from "../../../src/game/pixel-trail/trails.json";
import { BIOMES } from "../../../src/game/pixel-trail/biomes";
import {
  DEFAULT_TRAIL_ID,
  TRAILS,
  TRAILS_SCHEMA_VERSION,
  getTrail,
  nextSectionAfter,
  sectionAt,
} from "../../../src/game/pixel-trail/trails";
import type { Trail, TrailSection } from "../../../src/game/pixel-trail/types";
import type { BiomeId } from "../../../src/game/pixel-trail/types";

function section(name: string, startM: number, endM: number): TrailSection {
  return { name, startM, endM, gainM: 0, maxGradePct: 0, minGradePct: 0 };
}

function syntheticTrail(sections: TrailSection[], distanceM = 400): Trail {
  return {
    id: "synthetic",
    name: "Synthetic",
    tagline: "",
    difficulty: "Easy",
    biome: TRAILS[0].biome,
    distanceM,
    elevationGainM: 0,
    maxGradePct: 0,
    estimatedMin: 1,
    accent: "#000000",
    sections,
    elevationAt: () => 0,
    gradePctAt: () => 0,
  };
}

describe("trail catalog shape", () => {
  it("exposes the curated catalog in order with unique ids and lookups", () => {
    expect(TRAILS_SCHEMA_VERSION).toBe(1);
    expect(trailsJson.schemaVersion).toBe(TRAILS_SCHEMA_VERSION);
    expect(TRAILS.map((t) => t.id)).toEqual([
      "brew-bay",
      "city-trail",
      "pinewood-pump",
      "aurora-ascent",
      "brew-bay-grand-tour",
      "city-grand-tour",
      "pinewood-ultra",
      "aurora-long-night",
      "toronto-waterfront",
      "lake-ontario-century",
      "vancouver-seawall",
      "sea-to-sky-gran-fondo",
      "montreal-canal-run",
      "mount-royal-grind",
      "redwood-rail-trail",
      "mount-neverest",
      "mount-sometimesest",
      "flatlands-of-bore",
    ]);
    expect(new Set(TRAILS.map((t) => t.id)).size).toBe(TRAILS.length);
    expect(TRAILS.length).toBe(trailsJson.trails.length);
    expect(DEFAULT_TRAIL_ID).toBe("brew-bay");
    expect(DEFAULT_TRAIL_ID).toBe(TRAILS[0].id);

    for (const trail of TRAILS) {
      expect(getTrail(trail.id)).toBe(trail);
    }
    expect(getTrail("no-such-trail")).toBeUndefined();
    expect(getTrail("")).toBeUndefined();
  });

  it("matches raw trails.json metadata and active biomes", () => {
    const biomeIds = BIOMES.map((b) => b.id);
    expect(new Set(biomeIds).size).toBe(biomeIds.length);
    const difficultyValues = new Set(["Easy", "Moderate", "Hard", "Extreme"]);

    trailsJson.trails.forEach((raw, index) => {
      const trail = TRAILS[index];
      expect(trail.id).toBe(raw.id);
      expect(trail.name).toBe(raw.name);
      expect(trail.tagline).toBe(raw.tagline);
      expect(trail.accent).toBe(raw.accent);
      expect(trail.distanceM).toBe(raw.distanceM);
      expect(trail.distanceM).toBeGreaterThan(0);
      expect(trail.estimatedMin).toBe(Math.max(1, Math.round(raw.estimatedMin)));
      expect(trail.estimatedMin).toBeGreaterThanOrEqual(1);
      expect(difficultyValues.has(trail.difficulty)).toBe(true);
      expect(trail.difficulty).toBe(raw.difficulty);
      expect(trail.name.length).toBeGreaterThan(0);
      expect(trail.tagline.length).toBeGreaterThan(0);
      expect(trail.accent).toMatch(/^#[0-9a-fA-F]{6}$/);

      // Biome is resolved from the active biome table, not duplicated ad hoc.
      const biome = BIOMES.find((b) => b.id === raw.biome);
      expect(biome).toBeDefined();
      expect(trail.biome).toBe(biome);
      expect(trail.biome.id).toBe(raw.biome);
      expect(biomeIds).toContain(raw.biome);
      expect(typeof trail.biome.drawFar).toBe("function");
      expect(Array.isArray(trail.biome.elements)).toBe(true);
      expect(trail.biome.elements.length).toBeGreaterThan(0);
      for (const el of trail.biome.elements) expect(typeof el.draw).toBe("function");
      expect(typeof trail.biome.drawVerge).toBe("function");
      expect(trail.biome.sky.length).toBeGreaterThan(0);
    });
  });
});

describe("per-trail elevation and grade functions", () => {
  it("are finite, start at zero, and clamp outside the route", () => {
    for (const trail of TRAILS) {
      const dist = trail.distanceM;
      expect(trail.elevationAt(0)).toBe(0);
      expect(Number.isFinite(trail.elevationAt(dist))).toBe(true);
      expect(trail.elevationAt(-1)).toBe(trail.elevationAt(0));
      expect(trail.elevationAt(-500)).toBe(trail.elevationAt(0));
      expect(trail.elevationAt(dist + 1)).toBe(trail.elevationAt(dist));
      expect(trail.elevationAt(dist * 3)).toBe(trail.elevationAt(dist));

      expect(Number.isFinite(trail.gradePctAt(0))).toBe(true);
      expect(Number.isFinite(trail.gradePctAt(dist))).toBe(true);
      expect(trail.gradePctAt(-1)).toBe(trail.gradePctAt(0));
      expect(trail.gradePctAt(-500)).toBe(trail.gradePctAt(0));
      expect(trail.gradePctAt(dist + 1)).toBe(trail.gradePctAt(dist));
      expect(trail.gradePctAt(dist * 3)).toBe(trail.gradePctAt(dist));

      for (let i = 0; i <= 20; i++) {
        const m = (i / 20) * dist;
        expect(Number.isFinite(trail.elevationAt(m))).toBe(true);
        expect(Number.isFinite(trail.gradePctAt(m))).toBe(true);
      }
    }
  });

  it("derives elevation gain and max grade consistently with the profile", () => {
    for (const trail of TRAILS) {
      expect(Number.isInteger(trail.elevationGainM)).toBe(true);
      expect(trail.maxGradePct).toBeGreaterThanOrEqual(0);
      // Every route climbs except the dead-flat Flatlands of Bore (exact zero).
      if (trail.id === "flatlands-of-bore") {
        expect(trail.elevationGainM).toBe(0);
        expect(trail.maxGradePct).toBe(0);
      } else {
        expect(trail.elevationGainM).toBeGreaterThan(0);
        expect(trail.maxGradePct).toBeGreaterThan(0);
      }
      expect(Math.abs(trail.maxGradePct * 10 - Math.round(trail.maxGradePct * 10))).toBeLessThan(
        1e-9,
      );

      let sampledGain = 0;
      let sampledMax = -Infinity;
      const samples = 2000;
      let prev = trail.elevationAt(0);
      for (let i = 1; i <= samples; i++) {
        const m = (i / samples) * trail.distanceM;
        const e = trail.elevationAt(m);
        if (e > prev) sampledGain += e - prev;
        prev = e;
        sampledMax = Math.max(sampledMax, trail.gradePctAt(m));
      }
      expect(Math.abs(sampledGain - trail.elevationGainM)).toBeLessThanOrEqual(1.5);
      expect(Math.abs(sampledMax - trail.maxGradePct)).toBeLessThanOrEqual(0.15);
    }
  });
});

describe("per-trail sections", () => {
  it("cover the route contiguously with consistent gain statistics", () => {
    for (const trail of TRAILS) {
      const sections = trail.sections;
      expect(sections.length).toBeGreaterThan(0);
      expect(sections[0].startM).toBe(0);
      expect(sections[sections.length - 1].endM).toBe(trail.distanceM);

      let gainSum = 0;
      sections.forEach((s, i) => {
        expect(s.name.length).toBeGreaterThan(0);
        expect(Number.isInteger(s.startM)).toBe(true);
        expect(Number.isInteger(s.endM)).toBe(true);
        expect(s.startM).toBeGreaterThanOrEqual(0);
        expect(s.endM).toBeLessThanOrEqual(trail.distanceM);
        expect(s.startM).toBeLessThan(s.endM);
        if (i > 0) expect(s.startM).toBe(sections[i - 1].endM);

        expect(Number.isInteger(s.gainM)).toBe(true);
        expect(s.gainM).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(s.maxGradePct)).toBe(true);
        expect(Number.isFinite(s.minGradePct)).toBe(true);
        expect(s.maxGradePct).toBeGreaterThanOrEqual(s.minGradePct);
        expect(s.maxGradePct).toBeLessThanOrEqual(trail.maxGradePct + 0.11);
        gainSum += s.gainM;
      });
      expect(Math.abs(gainSum - trail.elevationGainM)).toBeLessThanOrEqual(2);
    }
  });

  it("derives section names and metre bounds from raw percentage ranges", () => {
    trailsJson.trails.forEach((raw, index) => {
      const trail = TRAILS[index];
      expect(trail.sections.length).toBe(raw.sections.length);
      raw.sections.forEach((rawSection, j) => {
        const s = trail.sections[j];
        expect(s.name).toBe(rawSection.name);
        expect(s.startM).toBe(Math.round(rawSection.startPct * raw.distanceM));
        expect(s.endM).toBe(Math.round(rawSection.endPct * raw.distanceM));
      });
    });
  });
});

describe("The Flatlands of Bore (dead-flat 100 km)", () => {
  const trail = getTrail("flatlands-of-bore")!;

  it("is a 100 km Moderate prairie route with no street grid", () => {
    expect(trail).toBeDefined();
    expect(trail.name).toBe("The Flatlands of Bore");
    expect(trail.difficulty).toBe("Moderate");
    expect(trail.biome.id).toBe("flatlands");
    expect(trail.distanceM).toBe(100_000);
    expect(trail.estimatedMin).toBe(250);
    expect(trail.accent).toBe("#e7c05c");
    expect(trail.tagline.length).toBeGreaterThan(0);
    expect(trail.streets).toBeUndefined();
    const raw = trailsJson.trails.find((t) => t.id === "flatlands-of-bore");
    expect(raw?.profile).toEqual({ climbM: 0, waves: [] });
  });

  it("has zero elevation and zero grade everywhere, with no NaN or Infinity", () => {
    const samples = [
      0, 0.001, 1, 13.7, 500, 1000, 16000, 33333.3, 50000, 54000, 88000, 99999.9, 100000,
    ];
    for (const m of samples) {
      expect(trail.elevationAt(m)).toBe(0);
      expect(trail.gradePctAt(m)).toBe(0);
    }
    for (let i = 0; i <= 200; i++) {
      const m = (i / 200) * trail.distanceM;
      const e = trail.elevationAt(m);
      const g = trail.gradePctAt(m);
      expect(Number.isFinite(e)).toBe(true);
      expect(Number.isFinite(g)).toBe(true);
      expect(e).toBe(0);
      expect(g).toBe(0);
    }
    // Clamping outside the route stays exactly flat too.
    expect(trail.elevationAt(-100)).toBe(0);
    expect(trail.elevationAt(trail.distanceM + 100)).toBe(0);
    expect(trail.gradePctAt(-100)).toBe(0);
    expect(trail.gradePctAt(trail.distanceM + 100)).toBe(0);
    expect(trail.elevationGainM).toBe(0);
    expect(trail.maxGradePct).toBe(0);
  });

  it("splits into six contiguous named flat zones with zero gain or grade", () => {
    expect(trail.sections.map((s) => s.name)).toEqual([
      "Bore Flats",
      "Silo Stretch",
      "Telephone Mile",
      "Wheatline",
      "Tumbleweed Straight",
      "The Longest Straight",
    ]);
    expect(trail.sections.length).toBe(6);
    expect(trail.sections[0].startM).toBe(0);
    expect(trail.sections[trail.sections.length - 1].endM).toBe(100_000);
    trail.sections.forEach((s, i) => {
      expect(s.gainM).toBe(0);
      expect(s.maxGradePct).toBe(0);
      expect(s.minGradePct).toBe(0);
      if (i > 0) expect(s.startM).toBe(trail.sections[i - 1].endM);
    });
  });
});

describe("London maps (internal biome id stays 'city')", () => {
  const byId = (id: string): Trail => {
    const t = getTrail(id);
    if (!t) throw new Error(`missing trail ${id}`);
    return t;
  };

  it("names the 20 km map exactly London and keeps stable trail ids", () => {
    const london = byId("city-grand-tour");
    expect(london.name).toBe("London");
    expect(london.biome.id).toBe("city");
    expect(london.biome.name).toBe("London");
    expect(london.distanceM).toBe(20_000);
    expect(london.difficulty).toBe("Hard");
    expect(london.tagline).toMatch(/Thames/);
    expect(london.sections.map((s) => s.name)).toEqual([
      "Thames Quayside",
      "Tower Bridge Mile",
      "Westminster",
      "Hyde Park Loop",
      "Buckingham Finish",
    ]);
    expect(london.streets?.intervalM).toBe(250);
    expect(london.streets?.names).toContain("The Mall");
    expect(london.streets?.names).toContain("Tower Hill");
  });

  it("renames the 8 km city route London Trail with London zones and streets", () => {
    const short = byId("city-trail");
    expect(short.name).toBe("London Trail");
    expect(short.biome).toBe(byId("city-grand-tour").biome);
    expect(short.distanceM).toBe(8_000);
    expect(short.sections.map((s) => s.name)).toEqual([
      "Thames Embankment",
      "Tower Bridge Climb",
      "Westminster",
      "St James's Park",
      "Buckingham Finish",
    ]);
    expect(short.streets?.intervalM).toBe(200);
    expect(short.streets?.names).toContain("Whitehall");
    expect(short.streets?.names).toContain("Victoria Embankment");
    expect(short.streets?.names).toContain("Buckingham Palace Rd");
  });

  it("ships London's non-building and dynamic roadside cast", () => {
    const ids = byId("city-grand-tour").biome.elements.map((el) => el.id);
    for (const id of [
      "london-sign",
      "double_decker",
      "black_cab",
      "tube_station",
      "telephone_box",
      "royal_guard",
      "london_pigeons",
      "thames_swan",
      "thames_barge",
      "bus_stop",
      "street_musician",
    ]) {
      expect(ids).toContain(id);
    }
    // The gateway sign is start-only and never joins the scatter rotation.
    const startIds = byId("city-grand-tour").biome.elements
      .filter((el) => el.placement === "start")
      .map((el) => el.id);
    expect(startIds).toEqual(["london-sign"]);
  });
});

describe("sectionAt / nextSectionAfter boundary semantics", () => {
  const sections = [
    section("First", 0, 100),
    section("Second", 100, 250),
    section("Third", 250, 400),
  ];
  const trail = syntheticTrail(sections);

  it("treats sections as half-open intervals [startM, endM)", () => {
    expect(sectionAt(trail, 0)).toBe(sections[0]);
    expect(sectionAt(trail, 99.999)).toBe(sections[0]);
    expect(sectionAt(trail, 100)).toBe(sections[1]);
    expect(sectionAt(trail, 249.999)).toBe(sections[1]);
    expect(sectionAt(trail, 250)).toBe(sections[2]);
    expect(sectionAt(trail, 399.999)).toBe(sections[2]);
    // At/past the finish there is no half-open match; fall back to the last.
    expect(sectionAt(trail, 400)).toBe(sections[2]);
    expect(sectionAt(trail, 1000)).toBe(sections[2]);
    // Negative distances clamp to the start.
    expect(sectionAt(trail, -50)).toBe(sections[0]);
  });

  it("returns the next section whose start is strictly after the distance", () => {
    expect(nextSectionAfter(trail, 0)).toBe(sections[1]);
    expect(nextSectionAfter(trail, 99.999)).toBe(sections[1]);
    expect(nextSectionAfter(trail, 100)).toBe(sections[2]);
    expect(nextSectionAfter(trail, 249.999)).toBe(sections[2]);
    expect(nextSectionAfter(trail, 250)).toBeNull();
    expect(nextSectionAfter(trail, 400)).toBeNull();
    expect(nextSectionAfter(trail, -50)).toBe(sections[1]);
  });

  it("holds at every boundary in the real catalog", () => {
    for (const t of TRAILS) {
      const list = t.sections;
      expect(sectionAt(t, -10)).toBe(list[0]);
      expect(sectionAt(t, 0)).toBe(list[0]);
      expect(sectionAt(t, t.distanceM - 0.001)).toBe(list[list.length - 1]);
      expect(sectionAt(t, t.distanceM)).toBe(list[list.length - 1]);
      expect(sectionAt(t, t.distanceM + 100)).toBe(list[list.length - 1]);
      expect(nextSectionAfter(t, t.distanceM)).toBeNull();
      expect(nextSectionAfter(t, t.distanceM + 100)).toBeNull();
      for (let i = 0; i < list.length; i++) {
        expect(sectionAt(t, list[i].startM)).toBe(list[i]);
        expect(nextSectionAfter(t, list[i].startM)).toBe(list[i + 1] ?? null);
        if (i > 0) {
          expect(sectionAt(t, list[i].startM - 0.001)).toBe(list[i - 1]);
          expect(nextSectionAfter(t, list[i].startM - 0.001)).toBe(list[i]);
        }
      }
    }
  });
});

describe("trail catalog variety", () => {
  const byId = (id: string): Trail => {
    const t = getTrail(id);
    if (!t) throw new Error(`missing trail ${id}`);
    return t;
  };
  const endGrade = (t: Trail): number => t.gradePctAt(t.distanceM - 0.001);

  it("offers very flat cruisers, steep climbs, a brutal mountain and 100 km routes", () => {
    const flats = TRAILS.filter((t) => t.maxGradePct <= 1.0);
    expect(flats.map((t) => t.id)).toEqual(
      expect.arrayContaining([
        "toronto-waterfront",
        "lake-ontario-century",
        "montreal-canal-run",
        "redwood-rail-trail",
      ]),
    );
    for (const id of [
      "toronto-waterfront",
      "lake-ontario-century",
      "montreal-canal-run",
      "redwood-rail-trail",
      "flatlands-of-bore",
    ]) {
      expect(byId(id).maxGradePct).toBeLessThanOrEqual(1.0);
    }

    const steep = TRAILS.filter((t) => t.maxGradePct >= 7.5);
    for (const id of ["aurora-ascent", "sea-to-sky-gran-fondo", "mount-royal-grind", "mount-neverest"]) {
      expect(steep.map((t) => t.id)).toContain(id);
    }

    const neverest = byId("mount-neverest");
    expect(neverest.difficulty).toBe("Extreme");
    expect(neverest.biome.id).toBe("alpine");
    expect(neverest.maxGradePct).toBeGreaterThanOrEqual(12);
    expect(neverest.elevationGainM).toBeGreaterThan(1000);
    expect(neverest.gradePctAt(0)).toBe(0);
    expect(endGrade(neverest)).toBeGreaterThan(10);

    const sometimesest = byId("mount-sometimesest");
    expect(sometimesest.name).toBe("Mount Sometimesest");
    expect(sometimesest.difficulty).toBe("Hard");
    expect(sometimesest.biome).toBe(neverest.biome);
    expect(sometimesest.biome.id).toBe("alpine");
    expect(sometimesest.distanceM).toBe(16_000);
    expect(sometimesest.estimatedMin).toBe(50);
    expect(sometimesest.elevationGainM).toBeGreaterThan(300);
    expect(sometimesest.elevationGainM).toBeLessThan(neverest.elevationGainM / 2);
    expect(sometimesest.maxGradePct).toBeLessThanOrEqual(7);
    expect(sometimesest.maxGradePct).toBeGreaterThanOrEqual(5);
    expect(sometimesest.maxGradePct).toBeLessThan(neverest.maxGradePct);
    expect(endGrade(sometimesest)).toBeGreaterThan(2.5);

    // Two 100 km routes: the rolling lakeshore century and the dead-flat prairie.
    const centuries = TRAILS.filter((t) => t.distanceM === 100_000);
    expect(centuries.map((t) => t.id)).toEqual([
      "lake-ontario-century",
      "flatlands-of-bore",
    ]);
    for (const t of TRAILS) expect(t.distanceM % 1000).toBe(0);

    const flatlands = byId("flatlands-of-bore");
    expect(flatlands.biome.id).toBe("flatlands");
    expect(flatlands.distanceM).toBe(100_000);
    expect(flatlands.elevationGainM).toBe(0);
    expect(flatlands.maxGradePct).toBe(0);
    expect(flatlands.streets).toBeUndefined();

    const forest = byId("redwood-rail-trail");
    expect(forest.biome.id).toBe("forest");
    expect(forest.distanceM).toBe(60_000);
    expect(forest.maxGradePct).toBeLessThanOrEqual(0.5);
  });

  it("mixes grade profiles and finish types instead of climbing at every finish", () => {
    const endsDescending = TRAILS.filter((t) => endGrade(t) <= -0.7);
    const endsClimbing = TRAILS.filter((t) => endGrade(t) >= 2.5);
    const endsFlat = TRAILS.filter((t) => Math.abs(endGrade(t)) <= 0.5);
    expect(endsDescending.length).toBeGreaterThanOrEqual(5);
    expect(endsClimbing.length).toBeGreaterThanOrEqual(4);
    expect(endsFlat.length).toBeGreaterThanOrEqual(4);
    // Climb-to-summit classics finish uphill.
    for (const id of ["aurora-ascent", "city-grand-tour", "pinewood-ultra", "aurora-long-night", "mount-neverest", "mount-sometimesest"]) {
      expect(endGrade(byId(id))).toBeGreaterThanOrEqual(2.5);
    }
    // Downhill run-outs (harbour/lighthouse, seawall, Mount Royal descent) exist.
    for (const id of ["brew-bay", "city-trail", "brew-bay-grand-tour", "vancouver-seawall", "mount-royal-grind"]) {
      expect(endGrade(byId(id))).toBeLessThanOrEqual(-0.7);
    }
    // Flat finishes: rail trails, canal path, lakeshore century, valley run-in
    // and the dead-flat prairie century.
    for (const id of ["redwood-rail-trail", "lake-ontario-century", "montreal-canal-run", "toronto-waterfront", "pinewood-pump", "sea-to-sky-gran-fondo", "flatlands-of-bore"]) {
      expect(Math.abs(endGrade(byId(id)))).toBeLessThanOrEqual(0.5);
    }
    // All routes keep their finish at or above trailhead elevation.
    for (const t of TRAILS) expect(t.elevationAt(t.distanceM)).toBeGreaterThanOrEqual(0);
  });

  it("gives both alpine routes a 1.5 km flat warm-up and smooth transition into climbs", () => {
    const neverest = byId("mount-neverest");
    const sometimesest = byId("mount-sometimesest");
    expect(neverest.biome).toBe(sometimesest.biome);
    expect(neverest.sections.map((s) => s.name)).toEqual([
      "Base Camp Warm-up",
      "The Ramparts",
      "Hairpin Hell",
      "Thin Air Ridge",
      "Summit Wall",
    ]);
    expect(sometimesest.sections.map((s) => s.name)).toEqual([
      "Meadow Warm-up",
      "Wildflower Meadows",
      "Marmot Ridge",
      "Lake Overlook",
      "Sunny Summit",
    ]);
    for (const trail of [neverest, sometimesest]) {
      const warmup = trail.sections[0];
      expect(warmup.startM).toBe(0);
      expect(warmup.endM).toBe(1500);
      expect(warmup.gainM).toBe(0);
      expect(warmup.maxGradePct).toBe(0);
      expect(warmup.minGradePct).toBe(0);
      // Exact 0 m elevation and 0.0% grade across the whole warm-up.
      for (const m of [0, 1, 100, 500, 1000, 1499.9, 1500]) {
        expect(trail.elevationAt(m)).toBe(0);
        expect(trail.gradePctAt(m)).toBe(0);
      }
      // Grade rises smoothly out of the flat rather than snapping on.
      const startRamp = trail.gradePctAt(1550);
      expect(startRamp).toBeGreaterThan(0);
      expect(startRamp).toBeLessThan(1);
      expect(trail.gradePctAt(1600)).toBeGreaterThan(startRamp);
      // The route still has real climbs later.
      expect(trail.maxGradePct).toBeGreaterThan(startRamp);
    }
    // Mount Neverest keeps its brutal identity after the warm-up.
    expect(neverest.distanceM).toBe(20_000);
    expect(neverest.estimatedMin).toBe(122);
    expect(neverest.elevationGainM).toBe(1218);
    expect(neverest.maxGradePct).toBe(13.7);
    expect(neverest.gradePctAt(2500)).toBeGreaterThan(10);
    expect(neverest.gradePctAt(19_500)).toBeGreaterThan(10);
    // Mount Sometimesest is a gentler alpine tour with the same biome art.
    expect(sometimesest.elevationGainM).toBeLessThan(neverest.elevationGainM);
    expect(sometimesest.maxGradePct).toBeLessThan(neverest.maxGradePct);
    expect(sometimesest.maxGradePct).toBeLessThanOrEqual(6);
    // Both alpine routes share the alpine welcome catalog additions.
    const alpineIds = neverest.biome.elements.map((el) => el.id);
    for (const id of ["wildflower_meadow", "picnic_table", "cozy_chalet", "marmot_friend"]) {
      expect(alpineIds).toContain(id);
      expect(sometimesest.biome.elements.map((el) => el.id)).toContain(id);
    }
  });

  it("covers forest, alpine, Toronto, Vancouver, Montreal and the Flatlands with landmarks and street grids", () => {
    const biomeIds = new Set(TRAILS.map((t) => t.biome.id));
    for (const id of ["toronto", "vancouver", "montreal", "forest", "alpine", "flatlands"]) {
      expect(biomeIds.has(id as BiomeId)).toBe(true);
    }
    // The active catalog spans all ten biome themes, each used by a trail.
    expect(BIOMES).toHaveLength(10);
    expect(biomeIds.size).toBe(10);
    for (const biome of BIOMES) {
      expect(biome.elements.length).toBeGreaterThanOrEqual(8);
      const ids = biome.elements.map((e) => e.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const el of biome.elements) {
        expect(el.weights.length).toBeGreaterThan(0);
        expect(el.weights.some((w) => w > 0)).toBe(true);
        expect(typeof el.draw).toBe("function");
      }
      if (biome.propSpacing != null) expect(biome.propSpacing).toBeGreaterThanOrEqual(190);
    }
    // Street signs sit on whole/declared street grids with real ordered names.
    const toronto = byId("toronto-waterfront");
    expect(toronto.streets?.intervalM).toBe(200);
    expect(toronto.streets?.names).toContain("Yonge St");
    expect(toronto.streets?.names.length).toBeGreaterThan(30);
    expect(byId("lake-ontario-century").streets?.names).toContain("Lake Shore Blvd W");
    expect(byId("vancouver-seawall").streets?.names).toContain("Beach Ave");
    expect(byId("montreal-canal-run").streets?.names).toContain("Rue Peel");
    expect(byId("city-trail").streets?.intervalM).toBe(200);
    for (const t of TRAILS) {
      if (!t.streets) continue;
      const { intervalM, offsetM, names } = t.streets;
      expect(intervalM).toBeGreaterThanOrEqual(100);
      expect(Number.isInteger(intervalM)).toBe(true);
      expect(offsetM).toBeGreaterThanOrEqual(0);
      expect(offsetM).toBeLessThan(intervalM);
      expect(names.length).toBeGreaterThanOrEqual(20);
      for (const n of names) expect(n.length).toBeGreaterThan(2);
      // Real street signs only on city biomes.
      expect(["city", "toronto", "vancouver", "montreal"]).toContain(t.biome.id);
    }
  });
});
