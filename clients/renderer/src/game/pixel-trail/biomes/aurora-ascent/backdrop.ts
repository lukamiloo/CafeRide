import { px, hash, wrapMod } from "../../pixel";
import type { Ctx } from "../../types";

function drawMountainRidge(
  ctx: Ctx,
  offPx: number,
  parallax: number,
  amp: number,
  baseY: number,
  color: string,
  snowCaps: boolean,
): void {
  for (let x = 0; x < 480; x += 2) {
    const v =
      Math.abs(Math.sin((x + offPx * parallax) * 0.022)) * amp +
      Math.abs(Math.sin((x + offPx * parallax) * 0.057 + 1.4)) * (amp * 0.38);
    const y = Math.round(baseY - v);
    px(ctx, x, y, 2, baseY - y, color);
    if (snowCaps && y < baseY - amp * 0.58) {
      px(ctx, x, y, 2, 2, "#dceeff");
    } else if (!snowCaps && y < baseY - amp * 0.65) {
      px(ctx, x, y, 2, 1, "#6f95b8");
    }
  }
}

export function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  // Ultra-distant pale peaks behind the main ridgelines.
  drawMountainRidge(ctx, offPx, 0.005, 11, 78, "#31597a", true);
  drawMountainRidge(ctx, offPx, 0.012, 16, 86, "#294968", true);
  drawMountainRidge(ctx, offPx, 0.028, 24, 96, "#1d3656", true);
  drawMountainRidge(ctx, offPx, 0.058, 30, 108, "#142944", false);
  // Fill any extra depth below the ridges down to the ground baseline.
  px(ctx, 0, 108, 480, Math.max(0, baseY - 108), "#142944");
  // Frozen lake band at the base of the valley, with slow gliding ice glints.
  px(ctx, 0, 105, 480, Math.max(0, baseY - 105), "#1b3d57");
  px(ctx, 0, 105, 480, 1, "#5f93b3");
  const iceShift = offPx * 0.09;
  const iceStart = Math.floor((iceShift - 16) / 13);
  const iceEnd = Math.ceil((iceShift + 496) / 13);
  for (let k = iceStart; k <= iceEnd; k++) {
    const ix = k * 13 - iceShift;
    const iy = 106 + wrapMod(k * 7, 5);
    if (hash(k * 2.11 + 4.2) > 0.35) px(ctx, ix, iy, 6, 1, "rgba(150,205,235,0.6)");
    if (hash(k * 3.71 + 1.3) > 0.7) px(ctx, ix + 4, iy + 4, 4, 1, "rgba(220,238,255,0.35)");
  }
  // Drifting snow over the high ridge (world-wrapped with offscreen margins,
  // so flakes never blink across the visible frame).
  const snowDrift = offPx * 0.05;
  for (let i = 0; i < 26; i++) {
    const fx = Math.round(wrapMod(i * 67 + snowDrift, 540)) - 30;
    const fy = 12 + ((i * 29) % 66);
    px(ctx, fx, fy, 1, 1, i % 3 === 0 ? "#e8f4ff" : "rgba(220,238,255,0.55)");
  }
  // Tiny summit marker on the far ridge.
  const sx = Math.round(wrapMod(118 - offPx * 0.02, 520)) - 20;
  if (sx > -10 && sx < 490) {
    px(ctx, sx, 64, 1, 9, "#d8efff");
    px(ctx, sx + 1, 64, 6, 4, "#fb7185");
    px(ctx, sx + 1, 68, 4, 1, "#fb7185");
  }
}
