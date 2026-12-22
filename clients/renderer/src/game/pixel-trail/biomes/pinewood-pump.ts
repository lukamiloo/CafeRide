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

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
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
}

function drawProp(ctx: Ctx, x: number, base: number, index: number): void {
  const type = wrapMod(index, 4);
  if (type === 0) {
    drawLogCabin(ctx, x, base);
  } else if (type === 1) {
    drawPine(ctx, x, base, 36);
  } else if (type === 2) {
    drawPine(ctx, x - 9, base, 25);
    drawPine(ctx, x + 10, base, 32);
  } else {
    drawPine(ctx, x, base, 42);
    px(ctx, x - 16, base - 4, 8, 4, "#285c4b");
    px(ctx, x + 12, base - 3, 9, 3, "#3a7a58");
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
