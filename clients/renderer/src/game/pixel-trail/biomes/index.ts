import { AURORA_ASCENT } from "./aurora-ascent";
import { BREW_BAY } from "./brew-bay";
import { NEON_ESPRESSO } from "./neon-espresso";
import { PINEWOOD_PUMP } from "./pinewood-pump";
import type { Biome } from "../types";

// World loop order. Add a new biome by creating a file with palette + hooks
// and inserting it here.
export const BIOMES: readonly Biome[] = [
  BREW_BAY,
  PINEWOOD_PUMP,
  NEON_ESPRESSO,
  AURORA_ASCENT,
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
