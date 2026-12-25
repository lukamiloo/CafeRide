import { hash, px, wrapMod } from "../pixel";
import type { Biome, Ctx } from "../types";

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

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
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

function drawPine(ctx: Ctx, x: number, base: number, h: number): void {
  const dark = "#0f2a3f";
  const mid = "#17405a";
  const light = "#dceeff";
  px(ctx, x - 1, base - 5, 3, 5, "#3b2d2b");
  const tiers = Math.max(3, Math.round(h / 9));
  for (let i = 0; i < tiers; i++) {
    const y = base - 8 - i * Math.floor(h / tiers);
    const half = 3 + (Math.floor((h / tiers) * 0.42) * (tiers - i)) / 1.4 + i * 1.9;
    const w = Math.max(5, Math.round(half * 2));
    px(ctx, x - Math.floor(w / 2), y, w, 3, i % 2 ? mid : dark);
    px(ctx, x - Math.floor(w / 2) + 1, y + 3, w - 2, 2, dark);
    px(ctx, x - Math.floor(w / 2) + 2, y, Math.max(3, w - 4), 1, light);
  }
  px(ctx, x, base - h - 3, 2, 4, dark);
}

function drawLodge(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 14, base - 17, 28, 17, "#4d392d");
  for (let y = base - 14; y < base; y += 5) px(ctx, x - 14, y, 28, 1, "#34251f");
  px(ctx, x - 17, base - 22, 34, 6, "#d8efff");
  px(ctx, x - 10, base - 22, 20, 2, "#b8d8ef");
  px(ctx, x - 8, base - 12, 7, 7, "#f6c85f");
  px(ctx, x - 8, base - 8, 7, 1, "#d79b3d");
  px(ctx, x + 3, base - 14, 8, 14, "#2f211b");
  px(ctx, x + 5, base - 11, 4, 4, "#4fd1c5");
  px(ctx, x + 8, base - 30, 4, 9, "#91aec7");
  px(ctx, x + 10, base - 38, 2, 3, "rgba(230,240,250,0.35)");
  px(ctx, x + 12, base - 44, 2, 4, "rgba(230,240,250,0.22)");
}

function drawCrystal(ctx: Ctx, x: number, base: number): void {
  px(ctx, x, base - 14, 3, 14, "#9ad9ee");
  px(ctx, x - 3, base - 9, 3, 9, "#4fd1c5");
  px(ctx, x + 3, base - 7, 2, 7, "#7c5cff");
  px(ctx, x, base - 16, 2, 3, "#e8f8ff");
}

function drawCairn(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 9, base - 5, 18, 5, "#4b647e");
  px(ctx, x - 7, base - 5, 9, 1, "#7f9bb5");
  px(ctx, x - 6, base - 10, 12, 5, "#3b526b");
  px(ctx, x - 4, base - 10, 6, 1, "#8fa8c0");
  px(ctx, x - 2, base - 15, 5, 5, "#2e435a");
  px(ctx, x - 1, base - 15, 3, 1, "#cfe5f7");
  px(ctx, x - 1, base - 19, 2, 4, "#fb7185");
}

function drawSnowman(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 8, base - 8, 16, 8, "#dceeff");
  px(ctx, x - 6, base - 13, 12, 5, "#e8f4ff");
  px(ctx, x - 5, base - 20, 10, 7, "#f4faff");
  px(ctx, x - 7, base - 1, 14, 1, "#8fb8d8");
  px(ctx, x - 5, base - 19, 10, 2, "#fb7185");
  px(ctx, x + 3, base - 16, 3, 4, "#fb7185");
  px(ctx, x - 2, base - 16, 1, 1, "#101624");
  px(ctx, x + 2, base - 16, 1, 1, "#101624");
  px(ctx, x, base - 14, 3, 1, "#f6c85f");
  px(ctx, x - 1, base - 21, 2, 2, "#101624");
  px(ctx, x + 1, base - 21, 4, 2, "#101624");
}

function drawIceSpire(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 7, base - 14, 4, 14, "#7cc4e0");
  px(ctx, x - 3, base - 26, 5, 26, "#a9e0f2");
  px(ctx, x - 2, base - 25, 2, 20, "#e8f8ff");
  px(ctx, x + 2, base - 17, 4, 17, "#5ba5cc");
  px(ctx, x + 5, base - 9, 3, 9, "#8fd4ec");
  px(ctx, x - 9, base - 5, 3, 5, "#6bb5d6");
  px(ctx, x - 6, base - 1, 16, 1, "#cfe5f7");
}

// District prop mix by route section: Timberline, Switchbacks, Frozen Lake,
// Ridge Push, Summit.
function propTypeFor(zone: number, index: number): number {
  const r = wrapMod(index * 37 + 19, 100);
  // 0 lodge, 1 pine, 2 crystal, 3 pine + crystal, 4 cairn, 5 snowman, 6 ice spire
  switch (zone) {
    case 0: // Timberline — lodges, pines, snowmen
      if (r < 28) return 0;
      if (r < 62) return r < 46 ? 1 : 3;
      if (r < 78) return 4;
      if (r < 90) return 5;
      return 6;
    case 1: // Switchbacks — pines, ice spires, crystals
      if (r < 36) return 1;
      if (r < 56) return 2;
      if (r < 72) return 6;
      if (r < 86) return 3;
      return 0;
    case 2: // Frozen Lake — crystal fields and snowmen
      if (r < 34) return 2;
      if (r < 50) return 6;
      if (r < 66) return 4;
      if (r < 78) return 5;
      if (r < 90) return 3;
      return 0;
    case 3: // Ridge Push — crystals, pines, ice spires, cairns
      if (r < 28) return 2;
      if (r < 54) return 1;
      if (r < 68) return 6;
      if (r < 82) return 4;
      return 0;
    default: // Summit — lodges, ice spires, cairens, snowmen
      if (r < 28) return 0;
      if (r < 50) return 2;
      if (r < 66) return 6;
      if (r < 78) return 4;
      if (r < 90) return 5;
      return 1;
  }
}

function drawProp(ctx: Ctx, x: number, base: number, index: number, zone = 0): void {
  const type = propTypeFor(zone, index);
  if (type === 0) {
    drawLodge(ctx, x, base);
  } else if (type === 1) {
    drawPine(ctx, x, base, 34);
  } else if (type === 2) {
    drawCrystal(ctx, x, base);
  } else if (type === 3) {
    drawPine(ctx, x - 8, base, 26);
    drawCrystal(ctx, x + 9, base);
  } else if (type === 4) {
    drawCairn(ctx, x, base);
  } else if (type === 5) {
    drawSnowman(ctx, x, base);
  } else {
    drawIceSpire(ctx, x, base);
  }
}

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x, topY - 2, 4, 2, "#e8f4ff");
    px(ctx, x + 1, topY - 3, 2, 1, "#ffffff");
  } else if (variant === 1) {
    px(ctx, x, topY - 1, 3, 1, "#b9d5e8");
  } else if (variant === 2) {
    px(ctx, x, topY - 3, 1, 3, "#cfe5f7");
  } else {
    px(ctx, x, topY - 2, 3, 2, "#5a86a8");
    px(ctx, x + 1, topY - 3, 1, 1, "#cfe5f7");
  }
}

export const AURORA_ASCENT: Biome = {
  id: "aurora",
  name: "Aurora Ascent",
  sky: ["#061329", "#0b2340", "#113255", "#184465"],
  sun: "#e8f4ff",
  sunX: 396,
  sunY: 34,
  sunR: 10,
  stars: true,
  far1: "#1d3656",
  far2: "#142944",
  sea: "#21486b",
  seaHi: "#7dd3fc",
  groundTop: "#d8efff",
  groundBody: "#243a54",
  groundEdge: "#4fd1c5",
  pathDot: "#8fb8d8",
  verge: "#13283e",
  accent: "#4fd1c5",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(210, 235, 255, 0.26)",
  stampArt: [
    ".......y",
    "........",
    "..w.....",
    ".www..w.",
    ".www.www",
    "wwwwwwww",
    "........",
    "........",
  ],
  stampColors: { y: "#f6c85f", w: "#d8efff" },
  drawFar,
  drawProp,
  drawVerge,
};
