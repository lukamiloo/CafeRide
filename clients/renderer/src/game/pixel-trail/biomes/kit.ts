// Shared biome art helpers: element selection, tiny pixel signage font and a
// reusable windowed skyline layer. Biomes keep their own element catalogs in
// their module (`elements: BiomeElement[]`) and paint with these primitives.
import { hash, px, wrapMod } from "../pixel";
import type { Biome, BiomeElement, Ctx, ElementAnim } from "../types";

export interface PickedElement {
  element: BiomeElement;
  variant: number;
}

// Elapsed time an animated element should paint for. Static/preview callers
// pass no anim context and reduced-motion riders get a frozen clock, so both
// land on the same deterministic rest pose (t = 0).
export function animTime(anim?: ElementAnim): number {
  return anim && !anim.reducedMotion ? anim.t : 0;
}

// The anim context forwarded to element painters: reduced-motion scenes drop
// it entirely so elements never even see a moving clock.
export function effectiveAnim(anim?: ElementAnim): ElementAnim | undefined {
  return anim && !anim.reducedMotion ? anim : undefined;
}

// Elements that repeat in the roadside rotation. Start-only elements (city
// gateway signs) are excluded here and placed once near the route start.
export function scatterElements(
  elements: readonly BiomeElement[],
): readonly BiomeElement[] {
  return elements.filter((el) => (el.placement ?? "scatter") === "scatter");
}

// Elements placed once at the route start each lap.
export function startElements(
  elements: readonly BiomeElement[],
): readonly BiomeElement[] {
  return elements.filter((el) => el.placement === "start");
}

// Deterministic weighted element pick per scenery slot and route zone. Zone
// indexes past an element's weight list wrap around. Only scatter elements
// participate; start-only elements never appear in the repeating rotation.
export function pickBiomeElement(
  elements: readonly BiomeElement[],
  zone: number,
  index: number,
): PickedElement | null {
  const scatter = scatterElements(elements);
  if (scatter.length === 0) return null;
  const r = hash(index * 37.13 + zone * 17.71 + 0.5);
  const variantSeed = Math.floor(hash(index * 13.37 + zone * 5.19 + 0.77) * 4);
  const variant = wrapMod(variantSeed, 4);
  let total = 0;
  const weights = scatter.map((el) => {
    if (el.weights.length === 0) return 0;
    const w = el.weights[wrapMod(zone, el.weights.length)] ?? 0;
    return Number.isFinite(w) ? Math.max(0, w) : 0;
  });
  for (const w of weights) total += w;
  if (total <= 0) return { element: scatter[0], variant };
  let target = r * total;
  let fallback = 0;
  for (let i = 0; i < scatter.length; i++) {
    if (weights[i] > 0) fallback = i;
    if (target < weights[i]) return { element: scatter[i], variant };
    target -= weights[i];
  }
  return { element: scatter[fallback], variant };
}

export function drawBiomeProp(
  ctx: Ctx,
  biome: Biome,
  index: number,
  zone: number,
  anim?: ElementAnim,
): void {
  const picked = pickBiomeElement(biome.elements, zone, index);
  if (!picked) return;
  picked.element.draw(ctx, 0, 0, picked.variant, effectiveAnim(anim));
}

// Draw a named element from a biome catalog (used by curated scenes like the
// home-screen backdrop and start-only gateway signs). Falls back to the
// catalog index if the id is absent.
export function drawBiomeElement(
  ctx: Ctx,
  biome: Biome,
  id: string,
  x: number,
  base: number,
  variant = 0,
  fallbackIndex = 0,
  anim?: ElementAnim,
): void {
  const el =
    biome.elements.find((item) => item.id === id) ??
    biome.elements[fallbackIndex] ??
    biome.elements[0];
  if (!el) return;
  el.draw(ctx, x, base, variant, effectiveAnim(anim));
}

// ---- Tiny 4x5 block font for roadside signs (TORONTO, BAGEL, SUMMIT...) ----
const FONT_ROWS = 5;
const FONT_COLS = 4;

const GLYPHS: Record<string, readonly string[]> = {
  A: [".##.", "#..#", "####", "#..#", "#..#"],
  B: ["###.", "#..#", "###.", "#..#", "###."],
  C: [".###", "#...", "#...", "#...", ".###"],
  D: ["###.", "#..#", "#..#", "#..#", "###."],
  E: ["####", "#...", "###.", "#...", "####"],
  F: ["####", "#...", "###.", "#...", "#..."],
  G: [".###", "#...", "#.##", "#..#", ".###"],
  H: ["#..#", "#..#", "####", "#..#", "#..#"],
  I: ["###.", ".#..", ".#..", ".#..", "###."],
  J: ["..##", "...#", "...#", "#..#", ".##."],
  K: ["#..#", "#.#.", "##..", "#.#.", "#..#"],
  L: ["#...", "#...", "#...", "#...", "####"],
  M: ["#..#", "####", "####", "#..#", "#..#"],
  N: ["#..#", "##.#", "#.##", "#..#", "#..#"],
  O: [".##.", "#..#", "#..#", "#..#", ".##."],
  P: ["###.", "#..#", "###.", "#...", "#..."],
  Q: [".##.", "#..#", "#..#", "#.##", ".###"],
  R: ["###.", "#..#", "###.", "#.#.", "#..#"],
  S: [".###", "#...", ".##.", "...#", "###."],
  T: ["####", ".##.", ".##.", ".##.", ".##."],
  U: ["#..#", "#..#", "#..#", "#..#", ".##."],
  V: ["#..#", "#..#", "#..#", ".##.", ".##."],
  W: ["#..#", "#..#", "####", "####", "#..#"],
  X: ["#..#", "#..#", ".##.", "#..#", "#..#"],
  Y: ["#..#", "#..#", ".##.", ".##.", ".##."],
  Z: ["####", "...#", "..#.", ".#..", "####"],
  "0": ["####", "#..#", "#..#", "#..#", "####"],
  "1": [".#..", "##..", ".#..", ".#..", "####"],
  "2": ["###.", "...#", ".##.", "#...", "####"],
  "3": ["###.", "...#", ".##.", "...#", "###."],
  "4": ["#..#", "#..#", "####", "...#", "...#"],
  "5": ["####", "#...", "###.", "...#", "###."],
  "6": [".###", "#...", "###.", "#..#", ".##."],
  "7": ["####", "...#", "..#.", ".#..", ".#.."],
  "8": [".##.", "#..#", ".##.", "#..#", ".##."],
  "9": [".##.", "#..#", ".###", "...#", "###."],
  "&": [".##.", "#.#.", ".##.", "#.#.", ".###"],
  "'": ["..#.", "..#.", "....", "....", "...."],
  "-": ["....", "....", "####", "....", "...."],
  ".": ["....", "....", "....", "....", ".#.."],
  "!": [".#..", ".#..", ".#..", "....", ".#.."],
  " ": ["....", "....", "....", "....", "...."],
};

export function pixelWordWidth(text: string, scale = 1): number {
  const chars = [...text.toUpperCase()];
  if (chars.length === 0) return 0;
  return (chars.length * (FONT_COLS + 1) - 1) * scale;
}

// Draws uppercase pixel text centred at centerX with its top at topY. Each
// font cell is scale x scale logical pixels. Optional shadow is offset by one
// cell down-right for a chunky sign look.
export function drawPixelWord(
  ctx: Ctx,
  text: string,
  centerX: number,
  topY: number,
  scale: number,
  color: string,
  shadow?: string,
): void {
  const chars = [...text.toUpperCase()];
  const width = pixelWordWidth(text, scale);
  const x0 = Math.round(centerX - width / 2);
  const y0 = Math.round(topY);
  const paint = (ox: number, oy: number, tint: string): void => {
    let cx = x0 + ox;
    for (const ch of chars) {
      const glyph = GLYPHS[ch] ?? GLYPHS[" "];
      for (let row = 0; row < FONT_ROWS; row++) {
        const line = glyph[row] ?? "";
        for (let col = 0; col < FONT_COLS; col++) {
          if (line[col] === "#") {
            px(ctx, cx + col * scale, y0 + oy + row * scale, scale, scale, tint);
          }
        }
      }
      cx += (FONT_COLS + 1) * scale;
    }
  };
  if (shadow) paint(scale, scale, shadow);
  paint(0, 0, color);
}

// ---- Reusable windowed skyline layer --------------------------------------
export interface BuildingLayerOptions {
  offPx: number;
  parallax: number;
  spacing: number;
  color: string;
  roofColor: string;
  baseY: number;
  topBase: number;
  topSpread: number;
  seed?: number;
  windowColors?: readonly string[];
  litChance?: number;
  roofDetails?: boolean;
  roofDetailColor?: string;
}

export function drawBuildingLayer(ctx: Ctx, o: BuildingLayerOptions): void {
  // World-indexed slots: each building keeps its hash pattern while scrolling,
  // so the skyline never snaps or pops when a layer wraps.
  const shift = o.offPx * o.parallax;
  const seed = o.seed ?? 0;
  const kMin = Math.floor((shift - 24) / o.spacing) - 1;
  const kMax = Math.ceil((shift + 504) / o.spacing) + 1;
  const windows = o.windowColors ?? ["#f6d38c", "#ffe7a3", "#e9b877"];
  const litChance = o.litChance ?? 0.2;
  const roofColor = o.roofColor;
  for (let idx = kMin + seed; idx <= kMax + seed; idx++) {
    const bx = Math.round((idx - seed) * o.spacing + 8 - shift);
    const bw = Math.max(
      8,
      Math.floor(o.spacing * 0.62 + hash(idx * 1.7) * o.spacing * 0.3),
    );
    if (bx < -o.spacing || bx > 480 + o.spacing) continue;
    const top = Math.floor(o.topBase + hash(idx * 2.3) * o.topSpread);
    px(ctx, bx, top, bw, o.baseY - top, o.color);
    px(ctx, bx, top, bw, 1, roofColor);
    if (o.roofDetails !== false) {
      const roof = hash(idx * 3.1);
      const detail = o.roofDetailColor ?? roofColor;
      if (roof > 0.74) {
        const wx = bx + Math.floor(bw / 2) - 2;
        px(ctx, wx, top - 7, 4, 5, detail);
        px(ctx, wx - 1, top - 8, 6, 1, detail);
        px(ctx, wx, top - 2, 2, 2, o.color);
      } else if (roof > 0.54) {
        const ax = bx + Math.floor(bw / 2);
        px(ctx, ax, top - 6, 1, 6, detail);
        px(ctx, ax - 1, top - 4, 3, 1, detail);
      } else if (roof > 0.34 && bw > 13) {
        px(ctx, bx + 3, top - 3, Math.max(4, bw - 10), 3, detail);
      }
    }
    if (litChance > 0) {
      for (let wy = top + 6; wy < o.baseY - 8; wy += 7) {
        for (let wx = bx + 3; wx < bx + bw - 3; wx += 6) {
          if (hash(idx * 1.3 + wx * 0.7 + wy * 1.1) > litChance) continue;
          const wc =
            windows[Math.floor(hash(wx * 0.5 + wy * 0.9 + idx) * windows.length)] ??
            windows[0];
          px(ctx, wx, wy, 2, 3, wc);
        }
      }
    }
  }
}

// Tiny gull/bird gliding across the sky in world-indexed slots.
export function drawBirdFlock(
  ctx: Ctx,
  offPx: number,
  count: number,
  color: string,
  shade: string,
  yBase = 40,
): void {
  const shift = offPx * 0.12;
  for (let i = 0; i < count; i++) {
    const gx = Math.round(wrapMod(i * 97 + 35 - shift, 620)) - 60;
    const gy = yBase + ((i * 9) % 22);
    px(ctx, gx, gy + 1, 1, 1, color);
    px(ctx, gx - 1, gy, 1, 1, color);
    px(ctx, gx + 1, gy, 1, 1, color);
    px(ctx, gx + 2, gy + 1, 1, 1, shade);
  }
}
