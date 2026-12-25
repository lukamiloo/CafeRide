import { px, hash } from "../../pixel";
import type { Ctx } from "../../types";

export const WATER_Y = 86;
// Shared horizon for the far-shore landmark station (tower + dome).
export const STATION_PARALLAX = 0.036;
export const STATION_SPACING = 760;

// World-indexed slot walker: positions are keyed to the world slot k so
// repeated far art glides smoothly and never snaps or flashes at a wrap.
export function worldSlots(
  offPx: number,
  parallax: number,
  spacing: number,
  offset: number,
  jitter: number,
  margin: number,
  paint: (k: number, x: number) => void,
): void {
  const shift = offPx * parallax;
  const kMin = Math.floor((shift - offset - margin - jitter) / spacing) - 1;
  const kMax = Math.ceil((shift + 480 + margin - offset) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const x = Math.round(
      k * spacing + offset + hash(k * 3.71 + spacing) * jitter - shift,
    );
    if (x < -margin || x > 480 + margin) continue;
    paint(k, x);
  }
}

// Tiny 5x5 block maple leaf used as a red accent on signs and plaques.
export function drawLeaf(ctx: Ctx, lx: number, ly: number, color: string): void {
  const rows = ["..#..", "#####", ".###.", "..#..", "..#.."];
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < 5; c++) {
      if (rows[r][c] === "#") px(ctx, lx + c, ly + r, 1, 1, color);
    }
  }
}
