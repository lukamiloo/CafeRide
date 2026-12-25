import { px } from "../../pixel";
import type { Ctx } from "../../types";

// ---- palette ---------------------------------------------------------------
export const F = {
  // deep emerald / teal foliage through to sunlit lime
  deep: "#0f3a2e",
  dark: "#16503c",
  mid: "#226a48",
  leaf: "#2f8754",
  light: "#57ab63",
  lime: "#8fd072",
  sun: "#c9e27a",
  gold: "#f6c85f",
  amber: "#e0a458",
  // warm redwood bark
  barkDeep: "#2f1a13",
  barkDark: "#48291c",
  bark: "#6b4229",
  barkLit: "#8f5c36",
  barkHi: "#b47c4c",
  // moss
  mossDark: "#3c6438",
  moss: "#5b8a43",
  mossLit: "#86b455",
  // misc
  rockDark: "#3f4b46",
  rock: "#5c6d64",
  rockLit: "#809488",
  rockHi: "#a8bca8",
  cream: "#efe3c8",
  smoke: "rgba(240,244,226,0.3)",
} as const;

export const CEDAR_PAL: readonly [string, string, string, string, string] = [
  "#0e3a31",
  "#144a3d",
  "#1c604a",
  "#2d8158",
  "#6fb96a",
];

// ---- low-level painting helpers -------------------------------------------

export type Pt = [number, number];

// Crisp scanline polygon fill on whole pixel rows (no anti-aliased canvas paths).
export function fillPoly(ctx: Ctx, pts: readonly Pt[], color: string): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const y0 = Math.ceil(minY);
  const y1 = Math.floor(maxY) - 1;
  for (let y = y0; y <= y1; y++) {
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const ay = a[1];
      const by = b[1];
      if ((ay <= y && by > y) || (by <= y && ay > y)) {
        xs.push(a[0] + ((y - ay) / (by - ay)) * (b[0] - a[0]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xl = Math.round(xs[i]!);
      const xr = Math.round(xs[i + 1]!);
      if (xr > xl) px(ctx, xl, y, xr - xl, 1, color);
    }
  }
}

// Shaded foliage / cloud clump. `dark` is the silhouette rim, `mid` the body
// and optional `light` a warm rim on the upper-right. Overlapping blobs keep
// silhouettes continuous (no floating leaf blobs).
export function blob(
  ctx: Ctx,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  dark: string,
  mid: string,
  light = "",
): void {
  const irx = Math.max(1, Math.round(rx));
  const iry = Math.max(1, Math.round(ry));
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  for (let dy = -iry; dy <= iry; dy++) {
    const t = dy / iry;
    const span = Math.round(irx * Math.sqrt(Math.max(0, 1 - t * t)));
    if (span <= 0) continue;
    px(ctx, icx - span, icy + dy, span * 2 + 1, 1, dark);
    if (mid === "" || span < 2) continue;
    const inner = span - 1;
    px(ctx, icx - inner, icy + dy, inner * 2 + 1, 1, mid);
    if (light === "" || inner < 2) continue;
    const topness = 1 - (dy + iry) / (2 * iry);
    const litW = Math.max(1, Math.round(inner * 2 * (0.16 + 0.5 * topness)));
    px(ctx, icx + inner - litW + 1, icy + dy, litW, 1, light);
  }
}
// ---- fern frond + fiddlehead -------------------------------------------------

export function fernFrond(
  ctx: Ctx,
  rootX: number,
  rootY: number,
  dir: number,
  reach: number,
  height: number,
  colStem: string,
  colLeaf: string,
  colLit: string,
  seed: number,
): void {
  const steps = Math.max(10, Math.round(reach * 0.95 + height * 0.7));
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    const fx = Math.round(rootX + dir * reach * (1.18 * t - 0.18 * t * t));
    const fy = Math.round(rootY - height * (2.38 * t - 1.64 * t * t));
    px(ctx, fx, fy, 1, 1, colStem);
    if (s < 2 || s === steps) continue;
    const leafLen = Math.max(1, Math.round((1 - t * 0.68) * 5.2));
    // upper pinna: attached at the stem column, tapering toward its tip
    px(ctx, fx, fy - 1, 1, 1, colLeaf);
    for (let j = 1; j <= leafLen; j++) {
      const py = fy - 1 - Math.round(j * 0.55);
      px(ctx, fx + dir * j, py, 1, 1, j === leafLen ? colLit : colLeaf);
      if (j >= 2 && j < leafLen) px(ctx, fx + dir * j, py + 1, 1, 1, colLeaf);
    }
    // shorter lower pinna
    if (s % 2 === 1) {
      const lowLen = Math.max(1, leafLen - 1);
      px(ctx, fx, fy + 1, 1, 1, colStem);
      for (let j = 1; j <= lowLen; j++) {
        px(ctx, fx + dir * j, fy + 1 + Math.round(j * 0.36), 1, 1, j === lowLen && seed % 2 === 0 ? colLit : colLeaf);
      }
    }
  }
}
