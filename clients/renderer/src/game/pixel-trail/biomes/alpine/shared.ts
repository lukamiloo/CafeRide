import { px } from "../../pixel";
import type { Ctx } from "../../types";

// ---- palette ---------------------------------------------------------------
export const A = {
  rockDark: "#2c3e55",
  rock: "#3f5673",
  rockMid: "#506b8c",
  rockLit: "#6f8fb2",
  rockHi: "#9bb8d4",
  snowShade: "#b9d4ea",
  snow: "#e9f4fc",
  snowLit: "#ffffff",
  iceDeep: "#3f8fc0",
  ice: "#62b5e0",
  iceLit: "#8fd4f2",
  icePale: "#c9efff",
  iceWhite: "#f4fcff",
  coral: "#fb7185",
  coralDark: "#b83a52",
  coralLit: "#ff9aa8",
  orange: "#fb923c",
  orangeDark: "#c95f1c",
  orangeLit: "#fdba74",
  amber: "#e0a458",
  gold: "#f6c85f",
  goldLit: "#ffe7a3",
  yellow: "#ffd34d",
  ink: "#1d2430",
  steel: "#5f7288",
  steelDark: "#34465e",
  steelHi: "#9db2c7",
  wood: "#6b4b36",
  woodLit: "#946a4a",
  woodDark: "#3f2a20",
  pineDeep: "#123248",
  pineDark: "#1b4660",
  pineMid: "#2a6080",
  pineLight: "#3f82a2",
} as const;

// ---- low-level painting helpers -------------------------------------------

export type Pt = [number, number];

// Crisp scanline polygon fill on whole pixel rows (no anti-aliased paths).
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

// Shaded snow clump / round blob: dark rim, body, optional sunlit rim.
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
