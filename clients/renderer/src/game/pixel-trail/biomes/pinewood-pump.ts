import { px, wrapMod } from "../pixel";
import type { Biome, Ctx } from "../types";

function drawPine(ctx: Ctx, x: number, base: number, h: number): void {
  const dark = "#143b32";
  const mid = "#1f5946";
  const light = "#4fd1c5";
  px(ctx, x - 1, base - 5, 3, 5, "#4a3125");
  const tiers = Math.max(3, Math.round(h / 9));
  for (let i = 0; i < tiers; i++) {
    const y = base - 8 - i * Math.floor(h / tiers);
    const half = 3 + (Math.floor((h / tiers) * 0.42) * (tiers - i)) / 1.4 + i * 1.9;
    const w = Math.max(5, Math.round(half * 2));
    px(ctx, x - Math.floor(w / 2), y, w, 3, i % 2 ? mid : dark);
    px(ctx, x - Math.floor(w / 2) + 1, y + 3, w - 2, 2, dark);
    if (i === tiers - 1) px(ctx, x - 1, y, 3, 1, light);
  }
  px(ctx, x, base - h - 3, 2, 4, dark);
}

function drawLogCabin(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 14, base - 17, 28, 17, "#4d392d");
  for (let y = base - 14; y < base; y += 5) px(ctx, x - 14, y, 28, 1, "#34251f");
  px(ctx, x - 17, base - 22, 34, 6, "#6b4a2f");
  px(ctx, x - 10, base - 22, 20, 2, "#8a6243");
  px(ctx, x - 8, base - 12, 7, 7, "#f6c85f");
  px(ctx, x - 8, base - 8, 7, 1, "#d79b3d");
  px(ctx, x + 3, base - 14, 8, 14, "#2f211b");
  px(ctx, x + 5, base - 11, 4, 4, "#4fd1c5");
  px(ctx, x + 8, base - 30, 4, 9, "#6b4a2f");
  px(ctx, x + 10, base - 38, 2, 3, "rgba(230,240,250,0.35)");
  px(ctx, x + 12, base - 44, 2, 4, "rgba(230,240,250,0.22)");
}

function drawSignpost(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 1, base - 18, 2, 18, "#5b3d2a");
  px(ctx, x - 10, base - 24, 20, 7, "#8a6243");
  px(ctx, x - 10, base - 24, 20, 2, "#b07a4d");
  px(ctx, x - 8, base - 20, 13, 1, "#3a2b22");
  px(ctx, x + 4, base - 22, 3, 3, "#f6c85f");
  px(ctx, x + 5, base - 22, 1, 3, "#6b452d");
  px(ctx, x - 8, base - 23, 2, 2, "#4fd1c5");
}

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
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
  // forest glides smoothly without flicker).
  const nearShift = offPx * 0.09;
  const kStart = Math.floor((nearShift - 24) / 24) - 1;
  const kEnd = Math.ceil((nearShift + 504) / 24);
  for (let k = kStart; k <= kEnd; k++) {
    const tx = Math.round(k * 24 + 6 - nearShift);
    if (tx < -14 || tx > 494) continue;
    const h = 8 + wrapMod(k * 13, 7);
    const half = 4 + wrapMod(k * 7, 3);
    for (let i = 0; i < 3; i++) {
      const yy = baseY - h + Math.floor((i * h) / 3);
      const ww = half + i * 2;
      px(ctx, tx - ww, yy, ww * 2, Math.max(2, Math.floor(h / 3)), "#133a35");
    }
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

function drawFence(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 16, base - 9, 32, 2, "#8a6243");
  px(ctx, x - 16, base - 4, 32, 2, "#6b4a2f");
  for (let i = -14; i <= 14; i += 7) {
    px(ctx, x + i, base - 12, 2, 12, "#5b3d2a");
    px(ctx, x + i, base - 12, 2, 1, "#b07a4d");
  }
}

function drawStump(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 6, base - 6, 12, 6, "#5b3d2a");
  px(ctx, x - 6, base - 6, 12, 1, "#8a6243");
  px(ctx, x - 2, base - 4, 2, 4, "#3a2b22");
  px(ctx, x + 3, base - 2, 3, 2, "#4a3125");
  px(ctx, x + 8, base - 3, 4, 3, "#a56b45");
}

function drawLogPile(ctx: Ctx, x: number, base: number): void {
  // Stacked cordwood with pale cut ends.
  px(ctx, x - 14, base - 5, 28, 4, "#6b4a2f");
  px(ctx, x - 12, base - 10, 24, 5, "#7a5536");
  for (const lx of [-12, -4, 4, 10]) {
    px(ctx, x + lx, base - 9, 3, 3, "#c79a63");
    px(ctx, x + lx, base - 4, 3, 2, "#b9824c");
  }
  px(ctx, x - 14, base - 5, 28, 1, "#3a2b22");
  px(ctx, x - 12, base - 10, 24, 1, "#4a3125");
}

function drawBoulder(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 11, base - 6, 22, 6, "#586a70");
  px(ctx, x - 8, base - 11, 15, 6, "#6a7f85");
  px(ctx, x - 3, base - 13, 8, 3, "#84999e");
  px(ctx, x - 9, base - 10, 5, 2, "#9fb3b3");
  px(ctx, x + 4, base - 3, 5, 2, "#486043");
  px(ctx, x - 12, base - 2, 4, 2, "#3f5d4a");
}

function drawWildflowers(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 8, base - 3, 1, 3, "#3c8a63");
  px(ctx, x - 4, base - 5, 1, 5, "#4fa872");
  px(ctx, x + 2, base - 4, 1, 4, "#3c8a63");
  px(ctx, x + 7, base - 6, 1, 6, "#4fa872");
  px(ctx, x - 4, base - 6, 2, 2, "#f6c85f");
  px(ctx, x + 7, base - 7, 2, 2, "#fb7185");
  px(ctx, x + 2, base - 5, 2, 2, "#f1e4cf");
  px(ctx, x - 6, base - 2, 5, 1, "#285c4b");
}

// District prop mix by route section: Trailhead, Cabin Climb, Pine Ridge,
// Creek Descent, Pump Finish.
function propTypeFor(zone: number, index: number): number {
  const r = wrapMod(index * 37 + 13, 100);
  // 0 cabin, 1 pine36, 2 twin pines, 3 tall pine, 4 signpost, 5 fence,
  // 6 stump, 7 log pile, 8 boulder, 9 wildflowers
  switch (zone) {
    case 0: // Trailhead — signposts, cabins, fences, flowers
      if (r < 16) return 4;
      if (r < 38) return 0;
      if (r < 50) return 5;
      if (r < 64) return 9;
      if (r < 76) return 8;
      return 1;
    case 1: // Cabin Climb — cabins, boulders, cordwood, tall pines
      if (r < 34) return 0;
      if (r < 54) return 8;
      if (r < 68) return 7;
      if (r < 84) return 1;
      return 3;
    case 2: // Pine Ridge — dense forest with flowers and stumps
      if (r < 54) return r < 30 ? 3 : 2;
      if (r < 68) return 9;
      if (r < 80) return 6;
      if (r < 90) return 0;
      return 5;
    case 3: // Creek Descent — mossy boulders, stumps, fences, cabins
      if (r < 28) return 1;
      if (r < 46) return 6;
      if (r < 64) return 8;
      if (r < 78) return 5;
      if (r < 88) return 9;
      return 0;
    default: // Pump Finish — cabins, signs, boulders, twin pines
      if (r < 24) return 0;
      if (r < 42) return 4;
      if (r < 56) return 8;
      if (r < 74) return 2;
      if (r < 88) return 3;
      return 9;
  }
}

function drawProp(ctx: Ctx, x: number, base: number, index: number, zone = 0): void {
  const type = propTypeFor(zone, index);
  if (type === 0) {
    drawLogCabin(ctx, x, base);
  } else if (type === 1) {
    drawPine(ctx, x, base, 36);
  } else if (type === 2) {
    drawPine(ctx, x - 9, base, 25);
    drawPine(ctx, x + 10, base, 32);
  } else if (type === 3) {
    drawPine(ctx, x, base, 42);
    px(ctx, x - 16, base - 4, 8, 4, "#285c4b");
    px(ctx, x + 12, base - 3, 9, 3, "#3a7a58");
  } else if (type === 4) {
    drawSignpost(ctx, x, base);
  } else if (type === 5) {
    drawFence(ctx, x, base);
  } else if (type === 6) {
    drawStump(ctx, x, base);
  } else if (type === 7) {
    drawLogPile(ctx, x, base);
  } else if (type === 8) {
    drawBoulder(ctx, x, base);
  } else {
    drawWildflowers(ctx, x, base);
  }
}

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x, topY - 3, 1, 3, "#58c28c");
    px(ctx, x + 2, topY - 2, 1, 2, "#4fd1c5");
  } else if (variant === 1) {
    px(ctx, x, topY - 2, 4, 2, "#2a6a55");
  } else if (variant === 2) {
    px(ctx, x, topY - 2, 1, 2, "#3a8a6a");
    px(ctx, x + 3, topY - 1, 2, 1, "#285c4b");
  } else {
    px(ctx, x, topY - 2, 2, 2, "#f1e4cf");
    px(ctx, x + 3, topY - 3, 1, 3, "#4fa872");
  }
}

export const PINEWOOD_PUMP: Biome = {
  id: "pine",
  name: "Pinewood Pump",
  sky: ["#193966", "#2463a0", "#3d96c8", "#75cdd0", "#b5e6c7"],
  sun: "#fff3b8",
  sunX: 402,
  sunY: 30,
  sunR: 11,
  stars: false,
  far1: "#245658",
  far2: "#1a4247",
  sea: "#2b6e75",
  seaHi: "#4fd1c5",
  groundTop: "#56b37d",
  groundBody: "#1d2e2e",
  groundEdge: "#4fd1c5",
  pathDot: "#8ee6a8",
  verge: "#173a32",
  accent: "#4fd1c5",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(240, 250, 245, 0.62)",
  stampArt: [
    "...gg...",
    "..gggg..",
    "...gg...",
    "..gggg..",
    ".gggggg.",
    "...tt...",
    "...tt...",
    "........",
  ],
  stampColors: { g: "#4fbd82", t: "#a56b45" },
  drawFar,
  drawProp,
  drawVerge,
};
