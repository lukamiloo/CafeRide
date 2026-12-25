import { describe, expect, it } from "vitest";
import trailsJson from "./trails.json";
import { BIOMES } from "./biomes";
import {
  DEFAULT_TRAIL_ID,
  TRAILS,
  TRAILS_SCHEMA_VERSION,
  getTrail,
  nextSectionAfter,
  sectionAt,
} from "./trails";
import type { Trail, TrailSection } from "./types";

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
    const difficultyValues = new Set(["Easy", "Moderate", "Hard"]);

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
      expect(typeof trail.biome.drawProp).toBe("function");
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
      expect(trail.elevationGainM).toBeGreaterThan(0);
      expect(trail.maxGradePct).toBeGreaterThan(0);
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
