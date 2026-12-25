import { hash, pixelCircle, px, wrapMod } from "../pixel";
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
  const seaDeep = "#18465f";
  const seaHi = "#2d7d8f";
  const far1 = "#214661";

  // Distant archipelago haze on the horizon, continuous with scroll so the
  // silhouette breathes instead of snapping at a tile edge.
  for (let x = 0; x < 480; x += 2) {
    const y =
      70 +
      Math.round(
        Math.sin((x + offPx * 0.008) * 0.02 + 0.5) * 3 +
          Math.sin((x + offPx * 0.016) * 0.055) * 1.6,
      );
    px(ctx, x, y, 2, baseY - y, "#3a6a80");
  }

  // Distant headland silhouette + second low island tucked behind it.
  pixelCircle(ctx, 138, 79, 17, "#2b5a70");
  px(ctx, 121, 79, 34, 4, "#2b5a70");
  pixelCircle(ctx, 68, 76, 30, far1);
  px(ctx, 0, 78, 480, 5, far1);

  // Sea band + depth gradient + world-indexed glints.
  px(ctx, 0, 82, 480, baseY - 82, sea);
  px(ctx, 0, 94, 480, Math.max(0, baseY - 94), seaDeep);
  px(ctx, 0, 82, 480, 1, seaHi);
  const glintSpacing = 11;
  const glintWorld = offPx * 0.15;
  const glintStart = Math.floor((glintWorld - 14) / glintSpacing);
  const glintEnd = Math.ceil((glintWorld + 494) / glintSpacing);
  for (let k = glintStart; k <= glintEnd; k++) {
    const gx = k * glintSpacing - glintWorld;
    const sy = 87 + wrapMod(k * 7, 24);
    if (hash(k * 1.37 + 3.1) > 0.16) px(ctx, gx, sy, 5, 1, seaHi);
    if (hash(k * 2.91 + 7.7) > 0.44) px(ctx, gx + 5, sy + 9, 4, 1, "rgba(45,125,143,0.7)");
    if (hash(k * 4.31 + 1.9) > 0.72) px(ctx, gx + 2, sy + 15, 3, 1, "#6ee7d8");
  }

  // Lighthouse on the headland, with a faint warm beam and keeper's cottage.
  px(ctx, 62, 52, 5, 24, "#dfe9f2");
  px(ctx, 62, 57, 5, 5, "#fb7185");
  px(ctx, 60, 49, 9, 3, "#26344d");
  px(ctx, 63, 47, 3, 2, "#f6c85f");
  px(ctx, 48, 71, 10, 7, "#d9e5ef");
  px(ctx, 47, 69, 12, 2, "#b75d64");
  px(ctx, 50, 73, 2, 2, "#f6c85f");
  ctx.globalAlpha = 0.12;
  px(ctx, 66, 47, 30, 2, "#ffe7a3");
  px(ctx, 66, 49, 18, 2, "#ffe7a3");
  ctx.globalAlpha = 1;

  // Gulls gliding over the bay.
  const gullShift = offPx * 0.12;
  for (let i = 0; i < 5; i++) {
    const gx = Math.round(wrapMod(i * 101 + 30 - gullShift, 560)) - 30;
    const gy = 54 + ((i * 9) % 16);
    px(ctx, gx, gy + 1, 1, 1, "#e8ecf4");
    px(ctx, gx - 1, gy, 1, 1, "#e8ecf4");
    px(ctx, gx + 1, gy, 1, 1, "#e8ecf4");
    px(ctx, gx + 2, gy + 1, 1, 1, "#c7d4e2");
  }

  // A small sailboat and a far cargo freighter drifting along the horizon.
  const shipX = wrapMod(640 - offPx * 0.028, 900) - 90;
  if (shipX > -80 && shipX < 540) {
    px(ctx, shipX, 93, 44, 3, "#173a50");
    px(ctx, shipX + 5, 88, 8, 5, "#284f66");
    px(ctx, shipX + 16, 86, 4, 7, "#d8e2ea");
    px(ctx, shipX + 22, 87, 4, 6, "#c97b74");
    px(ctx, shipX + 28, 89, 5, 4, "#e3c489");
    px(ctx, shipX + 38, 86, 2, 7, "#284f66");
    px(ctx, shipX + 2, 96, 40, 1, "rgba(45,125,143,0.4)");
  }
  const boatX = wrapMod(210 - offPx * 0.045, 720) - 70;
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

function drawSurfboardRack(ctx: Ctx, x: number, base: number): void {
  // Two bright boards leaning on a driftwood rack.
  px(ctx, x - 12, base - 3, 24, 2, "#4a3426");
  px(ctx, x - 10, base - 10, 2, 8, "#6b4a2f");
  px(ctx, x + 9, base - 8, 2, 6, "#6b4a2f");
  px(ctx, x - 4, base - 20, 4, 18, "#4fd1c5");
  px(ctx, x - 3, base - 20, 1, 18, "#e8ecf4");
  px(ctx, x - 4, base - 12, 4, 3, "#fb7185");
  px(ctx, x + 3, base - 17, 4, 15, "#f6c85f");
  px(ctx, x + 4, base - 17, 1, 15, "#fff4c2");
  px(ctx, x + 3, base - 9, 4, 2, "#e07a6b");
}

function drawSandcastle(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 10, base - 5, 20, 5, "#d8b16d");
  px(ctx, x - 7, base - 10, 5, 5, "#e6c27f");
  px(ctx, x + 2, base - 10, 5, 5, "#e6c27f");
  px(ctx, x - 2, base - 14, 4, 4, "#f0d08f");
  px(ctx, x - 10, base - 6, 20, 1, "#b98d4c");
  px(ctx, x + 3, base - 18, 1, 8, "#5b3d2a");
  px(ctx, x + 4, base - 18, 4, 3, "#fb7185");
  px(ctx, x - 8, base - 11, 1, 1, "#7a5436");
  px(ctx, x + 6, base - 11, 1, 1, "#7a5436");
}

// District prop mix by route section: Harbor, Lighthouse, Café Coast, Sunset.
function propTypeFor(zone: number, index: number): number {
  const r = wrapMod(index * 37 + 7, 100);
  // 0 palm, 1 beach shack, 2 palm + umbrella, 3 rowboat, 4 surfboards, 5 sandcastle
  switch (zone) {
    case 0: // Harbor Lane — shacks, boats, board racks
      if (r < 22) return 1;
      if (r < 40) return 3;
      if (r < 56) return 4;
      if (r < 82) return 0;
      return 2;
    case 1: // Lighthouse Rise — palms, umbrellas, lookouts
      if (r < 28) return 0;
      if (r < 50) return 2;
      if (r < 70) return 1;
      if (r < 86) return 5;
      return 3;
    case 2: // Café Coast — beach buzz and boardwalk details
      if (r < 36) return 1;
      if (r < 60) return 2;
      if (r < 76) return 0;
      if (r < 90) return 3;
      return 5;
    default: // Sunset Finish — postcard shoreline
      if (r < 30) return 0;
      if (r < 52) return 2;
      if (r < 68) return 3;
      if (r < 84) return 4;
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
  } else if (type === 3) {
    drawRowboat(ctx, x, base);
  } else if (type === 4) {
    drawSurfboardRack(ctx, x, base);
  } else {
    drawSandcastle(ctx, x, base);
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
  } else {
    px(ctx, x, topY - 1, 2, 1, "#f1e4cf");
    px(ctx, x + 4, topY - 2, 1, 2, "#3aa5a0");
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
