import { px, wrapMod } from "../../pixel";
import type { Ctx } from "../../types";
import { drawPineTier } from "./shared";

function drawFarPine(ctx: Ctx, x: number, baseY: number, h: number, half: number): void {
  const th = Math.max(3, Math.floor((h + 4) / 3));
  const crownBottom = baseY - 1;
  px(ctx, x - 1, crownBottom - 2, 2, 4, "#0f2e2b");
  for (let j = 0; j < 3; j++) {
    const bottom = crownBottom - j * (th - 2);
    const top = bottom - th + 1;
    drawPineTier(ctx, x, top, bottom, Math.max(2, half - j), "#133a35", "#0f2e2b", "#1b4a43");
  }
}

export function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  // Far blue mountain range for a deeper forest valley vista.
  for (let x = 0; x < 480; x += 2) {
    const peak =
      Math.abs(Math.sin((x + offPx * 0.006) * 0.015 + 1.8)) * 15 +
      Math.abs(Math.sin((x + offPx * 0.012) * 0.041 + 3.1)) * 5;
    const ym = Math.round(73 - peak);
    px(ctx, x, ym, 2, baseY - ym, "#3d7188");
    if (ym < 62) px(ctx, x, ym, 2, 2, "#7fb3c2");
  }
  // Distant blue-green ridge behind the nearer forest hills.
  for (let x = 0; x < 480; x += 2) {
    const y0 =
      79 +
      Math.round(
        Math.sin((x + offPx * 0.016) * 0.026 + 1.1) * 5 +
          Math.sin((x + 14) * 0.06) * 2,
      );
    px(ctx, x, y0, 2, baseY - y0, "#2d6a6d");
  }
  for (let x = 0; x < 480; x += 2) {
    const y1 =
      89 +
      Math.round(
        Math.sin((x + offPx * 0.025) * 0.032) * 7 + Math.sin((x + 30) * 0.07) * 3,
      );
    px(ctx, x, y1, 2, baseY - y1, "#245658");
  }
  for (let x = 0; x < 480; x += 2) {
    const y2 = 99 + Math.round(Math.sin((x + offPx * 0.06 + 55) * 0.05) * 6);
    px(ctx, x, y2, 2, baseY - y2, "#1a4247");
  }
  // Soft valley mist settled between the ridges.
  ctx.globalAlpha = 0.14;
  px(ctx, 0, 98, 480, 6, "#d6efe6");
  ctx.globalAlpha = 1;
  px(ctx, 0, 104, 480, 1, "rgba(220,245,235,0.22)");
  // Near tree-line silhouettes along the trail horizon (world-indexed so the
  // forest glides smoothly without flicker). Each tree is built from solid
  // overlapping tiers with a short trunk that reaches the horizon line.
  const nearShift = offPx * 0.09;
  const kStart = Math.floor((nearShift - 24) / 24) - 1;
  const kEnd = Math.ceil((nearShift + 504) / 24);
  for (let k = kStart; k <= kEnd; k++) {
    const tx = Math.round(k * 24 + 6 - nearShift);
    if (tx < -16 || tx > 496) continue;
    const h = 8 + wrapMod(k * 13, 7);
    const half = 4 + wrapMod(k * 7, 3);
    drawFarPine(ctx, tx, baseY, h, half);
  }
  // Small birds crossing the sky.
  const birdShift = offPx * 0.14;
  for (let i = 0; i < 5; i++) {
    const gx = Math.round(wrapMod(i * 93 + 40 - birdShift, 560)) - 30;
    const gy = 40 + ((i * 7) % 14);
    px(ctx, gx, gy, 1, 1, "#f4f7ef");
    px(ctx, gx - 1, gy - 1, 1, 1, "#f4f7ef");
    px(ctx, gx + 1, gy - 1, 1, 1, "#f4f7ef");
  }
}
