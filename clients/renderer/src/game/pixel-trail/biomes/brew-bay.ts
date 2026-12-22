import { pixelCircle, px, wrapMod } from "../pixel";
import type { Biome, Ctx } from "../types";

function drawPalm(ctx: Ctx, x: number, base: number): void {
  for (let i = 0; i < 15; i++) {
    px(ctx, x + Math.floor(i / 5), base - 4 - i, 3, 1, i % 3 === 0 ? "#7a5436" : "#5b3d2a");
  }
  px(ctx, x - 10, base - 22, 7, 2, "#2f8f6b");
  px(ctx, x + 1, base - 24, 10, 2, "#3fae7a");
  px(ctx, x - 13, base - 19, 4, 2, "#2f8f6b");
  px(ctx, x + 7, base - 20, 8, 2, "#2f8f6b");
  px(ctx, x - 6, base - 25, 5, 2, "#4fd1c5");
  px(ctx, x + 4, base - 27, 3, 2, "#62d6a8");
  px(ctx, x - 13, base - 25, 2, 2, "#62d6a8");
  px(ctx, x + 12, base - 23, 2, 2, "#4fd1c5");
}

function drawBeachShack(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 15, base - 17, 30, 17, "#21384d");
  px(ctx, x - 16, base - 22, 32, 5, "#f6c85f");
  for (let i = -14; i < 15; i += 8) px(ctx, x + i, base - 22, 4, 5, "#fb7185");
  px(ctx, x - 9, base - 12, 8, 7, "#f6c85f");
  px(ctx, x - 9, base - 8, 8, 1, "#db9f3c");
  px(ctx, x + 4, base - 13, 7, 13, "#4fd1c5");
  px(ctx, x + 6, base - 11, 3, 9, "#1a2a3a");
  px(ctx, x - 2, base - 29, 7, 5, "#f6c85f");
  px(ctx, x + 5, base - 28, 2, 3, "#f6c85f");
  px(ctx, x, base - 27, 3, 2, "#6b4a2f");
  px(ctx, x + 2, base - 24, 2, 3, "#0e1724");
}

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  const sea = "#1d526a";
  const seaHi = "#2d7d8f";
  const far1 = "#214661";

  // Distant headland silhouette.
  pixelCircle(ctx, 68, 76, 30, far1);
  px(ctx, 0, 78, 480, 5, far1);

  // Sea band + rolling wave glints.
  px(ctx, 0, 82, 480, baseY - 82, sea);
  px(ctx, 0, 82, 480, 1, seaHi);
  const waveShift = (offPx * 0.15) % 11;
  for (let x = 0; x < 480; x += 11) {
    const sy = 88 + ((x * 7) % 23);
    // Shift waves cyclically; each wave tile is 11 px wide.
    const wx = wrapMod(x - waveShift, 480);
    if (Math.sin(x * 0.14) > 0.1) px(ctx, wx, sy, 5, 1, seaHi);
    if (Math.sin(x * 0.09 + 1) > 0.45) px(ctx, wrapMod(wx + 5, 480), sy + 9, 4, 1, seaHi);
  }

  // Lighthouse on the headland.
  px(ctx, 62, 52, 5, 24, "#dfe9f2");
  px(ctx, 62, 57, 5, 5, "#fb7185");
  px(ctx, 60, 49, 9, 3, "#26344d");
  px(ctx, 63, 47, 3, 2, "#f6c85f");
}

function drawProp(ctx: Ctx, x: number, base: number, index: number): void {
  const type = wrapMod(index, 3);
  if (type === 0) {
    drawPalm(ctx, x, base);
  } else if (type === 1) {
    drawBeachShack(ctx, x, base);
  } else {
    drawPalm(ctx, x - 8, base);
    px(ctx, x + 8, base - 15, 2, 15, "#f6c85f");
    px(ctx, x, base - 19, 18, 3, "#fb7185");
    px(ctx, x + 3, base - 22, 12, 3, "#f6c85f");
    px(ctx, x + 7, base - 24, 4, 2, "#fb7185");
  }
}

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x, topY - 2, 1, 2, "#4fd1c5");
    px(ctx, x + 2, topY - 3, 1, 3, "#6ee7d8");
  } else if (variant === 1) {
    px(ctx, x, topY - 1, 3, 1, "#b07a4d");
  } else if (variant === 2) {
    px(ctx, x, topY - 4, 1, 4, "#3aa5a0");
    px(ctx, x + 2, topY - 2, 1, 2, "#4fd1c5");
  }
}

export const BREW_BAY: Biome = {
  id: "brew",
  name: "Brew Bay",
  sky: ["#1b244d", "#33366f", "#684686", "#b36080", "#e8926c", "#f6c85f"],
  sun: "#ffe7a3",
  sunX: 388,
  sunY: 42,
  sunR: 13,
  stars: false,
  far1: "#214661",
  far2: "#18354e",
  sea: "#1d526a",
  seaHi: "#2d7d8f",
  groundTop: "#f2b56b",
  groundBody: "#1e2c42",
  groundEdge: "#4fd1c5",
  pathDot: "#f6c85f",
  verge: "#173149",
  accent: "#4fd1c5",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(255, 225, 195, 0.52)",
  stampArt: [
    "........",
    "...yy...",
    "..yyyy..",
    "...yy...",
    "........",
    "c.c.c.c.",
    ".c.c.c.c",
    "........",
  ],
  stampColors: { y: "#f6c85f", c: "#4fd1c5" },
  drawFar,
  drawProp,
  drawVerge,
};
