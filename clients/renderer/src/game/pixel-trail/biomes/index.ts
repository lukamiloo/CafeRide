import { ALPINE_BIOME } from "./alpine";
import { AURORA_ASCENT } from "./aurora-ascent";
import { BREW_BAY } from "./brew-bay";
import { CITY_TRAIL } from "./city-trail";
import { FLATLANDS_BIOME } from "./flatlands";
import { FOREST_BIOME } from "./forest";
import { MONTREAL_BIOME } from "./montreal";
import { PINEWOOD_PUMP } from "./pinewood-pump";
import { TORONTO_BIOME } from "./toronto";
import { VANCOUVER_BIOME } from "./vancouver";
import type { Biome } from "../types";
// Neon Espresso is parked (neon theme pass comes later) but still lives in its
// own folder so it stays compiled and covered by its contract test.

// Active trail biomes. Neon Espresso is parked (neon theme pass comes later).
export const BIOMES: readonly Biome[] = [
  BREW_BAY,
  PINEWOOD_PUMP,
  CITY_TRAIL,
  AURORA_ASCENT,
  TORONTO_BIOME,
  VANCOUVER_BIOME,
  MONTREAL_BIOME,
  FOREST_BIOME,
  ALPINE_BIOME,
  FLATLANDS_BIOME,
];

export function stampSvg(biome: Biome): string {
  const art = biome.stampArt;
  const colors = biome.stampColors;
  let rects = "";
  for (let y = 0; y < art.length; y++) {
    for (let x = 0; x < art[y].length; x++) {
      const ch = art[y][x];
      if (ch !== "." && colors[ch]) {
        rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${colors[ch]}"/>`;
      }
    }
  }
  return `<svg viewBox="0 0 8 8" aria-hidden="true">${rects}</svg>`;
}
