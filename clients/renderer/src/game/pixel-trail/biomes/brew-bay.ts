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

  // Gulls gliding over the bay.
  const gullShift = (offPx * 0.12) % 300;
  for (let i = 0; i < 3; i++) {
    const gx = Math.round(wrapMod(i * 97 + 30 - gullShift, 520)) - 20;
    const gy = 56 + ((i * 9) % 14);
    px(ctx, gx, gy + 1, 1, 1, "#e8ecf4");
    px(ctx, gx - 1, gy, 1, 1, "#e8ecf4");
    px(ctx, gx + 1, gy, 1, 1, "#e8ecf4");
    px(ctx, gx + 2, gy + 1, 1, 1, "#c7d4e2");
  }

  // A small sailboat drifting along the horizon.
  const boatX = Math.round(wrapMod(210 - offPx * 0.045, 720)) - 70;
  if (boatX > -30 && boatX < 500) {
    px(ctx, boatX, 97, 18, 2, "#162a3d");
    px(ctx, boatX + 2, 96, 14, 1, "#dfe9f2");
    px(ctx, boatX + 8, 82, 2, 15, "#e8ecf4");
    px(ctx, boatX + 10, 84, 7, 5, "#f1e4cf");
    px(ctx, boatX + 10, 89, 9, 5, "#e3d2b8");
    px(ctx, boatX + 2, 99, 14, 1, "rgba(45,125,143,0.55)");
  }
}

function drawRowboat(ctx: Ctx, x: number, base: number): void {
  // Wooden rowboat on a stand, with a little sunset pennant.
  px(ctx, x - 16, base - 5, 2, 5, "#2a3a4e");
  px(ctx, x + 14, base - 5, 2, 5, "#2a3a4e");
  px(ctx, x - 17, base - 11, 34, 5, "#7a5436");
  px(ctx, x - 17, base - 11, 34, 1, "#e8926c");
  px(ctx, x - 14, base - 6, 28, 2, "#5b3d2a");
  px(ctx, x - 12, base - 9, 24, 1, "#f1e4cf");
  px(ctx, x - 1, base - 22, 2, 11, "#f1e4cf");
  px(ctx, x + 1, base - 21, 8, 4, "#fb7185");
  px(ctx, x + 6, base - 17, 3, 2, "#fb7185");
}

// District prop mix by route section: Harbor, Lighthouse, Café Coast, Sunset.
function propTypeFor(zone: number, index: number): number {
  const r = wrapMod(index * 37 + 7, 100);
  // 0 palm, 1 beach shack, 2 palm + umbrella, 3 rowboat
  switch (zone) {
    case 0:
      if (r < 28) return 1;
      if (r < 48) return 3;
      if (r < 78) return 0;
      return 2;
    case 1:
      if (r < 32) return 0;
      if (r < 58) return 2;
      if (r < 82) return 1;
      return 3;
    case 2:
      if (r < 42) return 1;
      if (r < 72) return 2;
      if (r < 88) return 0;
      return 3;
    default:
      if (r < 32) return 0;
      if (r < 58) return 2;
      if (r < 78) return 3;
      return 1;
  }
}

function drawProp(ctx: Ctx, x: number, base: number, index: number, zone = 0): void {
  const type = propTypeFor(zone, index);
  if (type === 0) {
    drawPalm(ctx, x, base);
  } else if (type === 1) {
    drawBeachShack(ctx, x, base);
  } else if (type === 2) {
    drawPalm(ctx, x - 8, base);
    px(ctx, x + 8, base - 15, 2, 15, "#f6c85f");
    px(ctx, x, base - 19, 18, 3, "#fb7185");
    px(ctx, x + 3, base - 22, 12, 3, "#f6c85f");
    px(ctx, x + 7, base - 24, 4, 2, "#fb7185");
  } else {
    drawRowboat(ctx, x, base);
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
