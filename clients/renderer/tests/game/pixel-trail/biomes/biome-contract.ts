import { describe, expect, it } from "vitest";
import type { Biome, BiomeId } from "../../../../src/game/pixel-trail/types";

export interface BiomeContractOptions {
  id: BiomeId;
  name: string;
  // Minimum catalog size. Active biomes ship at least 8 elements; the parked
  // Neon Espresso biome only keeps 3 while its theme pass is pending.
  minElements?: number;
  // Active biomes space roadside props out (>= 190 px); the parked neon biome
  // does not declare a spacing yet.
  requiresPropSpacing?: boolean;
  // City biomes (city, toronto, vancouver, montreal) carry street signs.
  requiresStreetSign?: boolean;
  // Toronto/Vancouver/Montreal carry a start-only city-name gateway sign.
  requiresStartSign?: boolean;
}

// Asserts the shape every biome module exports. Shared by the per-biome
// catalog tests so all folders stay consistent without duplicating checks.
export function assertBiomeContract(
  biome: Biome,
  options: BiomeContractOptions,
): void {
  expect(biome.id).toBe(options.id);
  expect(biome.name).toBe(options.name);

  // Sky palette: at least two opaque hex colours.
  expect(Array.isArray(biome.sky)).toBe(true);
  expect(biome.sky.length).toBeGreaterThanOrEqual(2);
  for (const color of biome.sky) {
    expect(color).toMatch(/^#[0-9a-f]{6}$/i);
  }

  // Stamp art is an 8x8 grid; every non-empty cell has a colour.
  expect(biome.stampArt).toHaveLength(8);
  for (const row of biome.stampArt) {
    expect(row).toHaveLength(8);
    for (const ch of row) {
      if (ch === ".") continue;
      expect(biome.stampColors[ch], `stamp char '${ch}' has a colour`).toBeTruthy();
    }
  }

  // Element catalog.
  const minElements = options.minElements ?? 8;
  expect(biome.elements.length).toBeGreaterThanOrEqual(minElements);
  const ids = biome.elements.map((el) => el.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const el of biome.elements) {
    expect(el.id.length).toBeGreaterThan(0);
    expect(el.weights.length).toBeGreaterThan(0);
    expect(el.weights.some((w) => w > 0)).toBe(true);
    for (const w of el.weights) {
      expect(Number.isFinite(w)).toBe(true);
      expect(w).toBeGreaterThanOrEqual(0);
    }
    expect(typeof el.draw).toBe("function");
  }

  // Start-only gateway signs (city names) must be excluded from scatter.
  const starts = biome.elements.filter((el) => el.placement === "start");
  if (options.requiresStartSign) {
    expect(starts.length).toBeGreaterThanOrEqual(1);
    expect(starts.some((el) => el.id.includes("sign"))).toBe(true);
  } else {
    expect(starts.length).toBe(0);
  }

  // Scenery cadence.
  if (options.requiresPropSpacing !== false) {
    expect(biome.propSpacing).toBeGreaterThanOrEqual(190);
  } else {
    expect(biome.propSpacing).toBeUndefined();
  }

  // Street sign palette (cities only).
  if (options.requiresStreetSign) {
    expect(biome.streetSign).toBeDefined();
    const sign = biome.streetSign;
    for (const key of ["board", "edge", "text", "post"] as const) {
      expect(sign?.[key]).toMatch(/^#[0-9a-f]{6}$/i);
    }
  } else {
    expect(biome.streetSign).toBeUndefined();
  }

  // Scenery hooks.
  expect(typeof biome.drawFar).toBe("function");
  expect(typeof biome.drawVerge).toBe("function");
}

export function describeBiomeContract(
  biome: Biome,
  options: BiomeContractOptions,
): void {
  describe(`${options.name} (${options.id}) biome contract`, () => {
    it("satisfies the biome module contract", () => {
      assertBiomeContract(biome, options);
    });
  });
}
