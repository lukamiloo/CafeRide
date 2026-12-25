import { px } from "../../pixel";
import type { Ctx } from "../../types";

export interface PineTone {
  dark: string;
  deep: string;
  mid: string;
  hi: string;
  trunk: string;
  trunkHi: string;
}

export const PINE_TONES: readonly PineTone[] = [
  { dark: "#143b32", deep: "#0f2f29", mid: "#1f5946", hi: "#4fd1c5", trunk: "#5b3d2a", trunkHi: "#8a6243" },
  { dark: "#17422f", deep: "#123326", mid: "#256649", hi: "#7fe0a8", trunk: "#6b4a2f", trunkHi: "#a0764c" },
  { dark: "#123a3e", deep: "#0d2c30", mid: "#1d5858", hi: "#62c9c0", trunk: "#5b3d2a", trunkHi: "#8a6243" },
  { dark: "#1c4632", deep: "#163a2a", mid: "#2b6d46", hi: "#8ee6a8", trunk: "#6b4a2f", trunkHi: "#a0764c" },
];

// One filled trapezoid tier of a conifer: solid rows that widen toward the
// skirt, with a lit top shoulder, shaded right flank and dark underside.
export function drawPineTier(
  ctx: Ctx,
  x: number,
  top: number,
  bottom: number,
  halfW: number,
  main: string,
  shade: string,
  hi: string,
): void {
  const th = bottom - top + 1;
  for (let y = top; y <= bottom; y++) {
    const t = (y - top + 1) / th;
    const w = Math.max(1, Math.round(halfW * (0.4 + 0.6 * t)));
    px(ctx, x - w, y, w * 2, 1, main);
    px(ctx, x + w - 2, y, 2, 1, shade);
    if (y === top) px(ctx, x - w + 1, y, Math.max(1, w * 2 - 4), 1, hi);
    if (y === bottom) px(ctx, x - w + 1, y, Math.max(1, w - 1), 1, shade);
  }
}

// Solid tiered conifer: every tier is a filled trapezoid, adjacent tiers
// overlap by several rows and are painted bottom-up, and the trunk rises from
// the roots into the bottom tier. The silhouette is therefore continuous from
// the tip to the ground with no background gaps inside the crown.
