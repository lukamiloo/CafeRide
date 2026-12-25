import { drawBirdFlock, drawBuildingLayer } from "../kit";
import { px, pixelCircle, hash, wrapMod } from "../../pixel";
import type { Ctx } from "../../types";
import { WATER_Y, STATION_PARALLAX, STATION_SPACING, worldSlots } from "./shared";

function drawCNTower(ctx: Ctx, x: number, base: number): void {
  // Podium.
  px(ctx, x - 10, base - 6, 20, 6, "#6c7d93");
  px(ctx, x - 7, base - 10, 14, 4, "#8193a9");
  // Tapered concrete shaft with sunlit left edge and shaded right edge.
  for (let y = 12; y < base - 8; y++) {
    const t = (y - 12) / (base - 20);
    const half = Math.round(2.6 + t * 3.4);
    px(ctx, x - half, y, half * 2 + 1, 1, "#9fb0c4");
    px(ctx, x - half, y, Math.max(1, half - 1), 1, "#c6d2df");
    px(ctx, x + half - 1, y, 2, 1, "#8496ac");
    if ((y - 12) % 22 === 0) px(ctx, x - half, y, half * 2 + 1, 1, "#7d8fa6");
  }
  // Main pod: concrete body, glass observation band, protruding ring.
  px(ctx, x - 8, 4, 16, 10, "#c3cfdd");
  px(ctx, x - 8, 4, 16, 2, "#e2eaf2");
  px(ctx, x - 11, 7, 22, 6, "#aebccd");
  px(ctx, x - 10, 8, 20, 3, "#8fd0e3");
  for (let i = -8; i <= 8; i += 4) px(ctx, x + i, 8, 1, 3, "#5d8fa6");
  px(ctx, x - 11, 7, 22, 1, "#e8eff6");
  px(ctx, x - 11, 12, 22, 1, "#7f90a6");
  px(ctx, x - 6, 14, 12, 3, "#93a4b9");
  px(ctx, x - 3, 17, 6, 2, "#8193a9");
  // Upper sky pod.
  px(ctx, x - 1, 0, 2, 4, "#c3cfdd");
  px(ctx, x - 4, -8, 8, 8, "#b9c6d6");
  px(ctx, x - 4, -8, 8, 1, "#e2eaf2");
  px(ctx, x - 4, -5, 8, 2, "#8fd0e3");
  px(ctx, x - 2, -10, 4, 2, "#aebccd");
  // Antenna mast with red beacon tip.
  px(ctx, x - 1, -34, 2, 24, "#d5dfe9");
  px(ctx, x - 2, -30, 4, 2, "#a9b8c9");
  px(ctx, x - 1, -30, 1, 20, "#b9c6d6");
  px(ctx, x - 1, -46, 2, 12, "#c3cfdd");
  px(ctx, x - 1, -58, 2, 12, "#e0564b");
  px(ctx, x - 1, -52, 2, 2, "#ffb1a6");
}

function drawRogersDome(ctx: Ctx, x: number, base: number): void {
  const wallTop = base - 8;
  // Base wall with dark gate bays.
  px(ctx, x - 25, wallTop, 50, 8, "#7688a0");
  px(ctx, x - 25, wallTop, 50, 1, "#a9b9cb");
  for (let wx = -21; wx < 18; wx += 6) px(ctx, x + wx, wallTop + 3, 4, 3, "#3b4c66");
  px(ctx, x - 4, base - 6, 8, 6, "#2f4058");
  // Ribbed silver dome: horizontal rings + meridian ribs.
  const domeH = 18;
  const domeR = 23;
  const apex = wallTop - domeH;
  for (let dy = 0; dy <= domeH; dy++) {
    const t = (domeH - dy) / domeH;
    const half = Math.round(domeR * Math.sqrt(Math.max(0, 1 - t * t)));
    const y = apex + dy;
    px(ctx, x - half, y, half * 2 + 1, 1, dy % 3 === 0 ? "#b0bfcf" : "#cfd9e4");
    if (half > 2) {
      px(ctx, x - half, y, 1, 1, "#8a9db3");
      px(ctx, x + half, y, 1, 1, "#8a9db3");
    }
    for (const off of [-16, -9, 0, 9, 16]) {
      if (Math.abs(off) <= half) px(ctx, x + off, y, 1, 1, "#93a6bc");
    }
  }
  px(ctx, x - 3, apex, 7, 1, "#eef3f8");
  px(ctx, x, apex - 2, 1, 2, "#8a9db3");
  px(ctx, x + 1, apex - 6, 6, 4, "#e0564b");
  px(ctx, x + 1, apex - 2, 4, 1, "#e0564b");
}

function drawSkylineLandmarks(ctx: Ctx, offPx: number): void {
  worldSlots(offPx, STATION_PARALLAX, STATION_SPACING, 250, 90, 130, (_k, x) => {
    drawCNTower(ctx, x, 88);
    drawRogersDome(ctx, x + 68, 88);
  });
}

function drawIslandTrees(ctx: Ctx, offPx: number): void {
  const spacing = 17;
  const shift = offPx * 0.07;
  const kMin = Math.floor((shift - 34) / spacing) - 1;
  const kMax = Math.ceil((shift + 514) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const tx = Math.round(k * spacing + 8 - shift);
    if (tx < -26 || tx > 506) continue;
    // Occasional low island mound running into the lake.
    if (hash(k * 0.77 + 2.3) > 0.6) {
      px(ctx, tx - 16, WATER_Y - 1, 36, 4, "#3c6663");
      px(ctx, tx - 12, WATER_Y - 2, 28, 2, "#4a7a72");
      px(ctx, tx - 18, WATER_Y + 3, 40, 1, "rgba(20,60,80,0.45)");
    }
    const h = 5 + Math.floor(hash(k * 3.13 + 1.7) * 8);
    const r = 4 + Math.floor(hash(k * 5.41 + 4.2) * 4);
    if (h > 10) {
      // Little conifer: overlapping tiers so the crown stays continuous.
      for (let i = 0; i < 4; i++) {
        const yy = WATER_Y + 1 - i * 3;
        const half = Math.max(1, r - 1 - Math.floor(i * 0.9));
        px(ctx, tx - half, yy - 4, half * 2 + 1, 5, "#2c5755");
        px(ctx, tx - half, yy - 4, Math.max(1, half - 1), 1, "#3d6f68");
      }
    } else {
      pixelCircle(ctx, tx, WATER_Y - h + 1, r, hash(k * 2.29) > 0.5 ? "#37625f" : "#3f6f63");
      pixelCircle(ctx, tx - 1, WATER_Y - h, Math.max(2, r - 2), "#4b7d71");
      px(ctx, tx - 1, WATER_Y - 2, 2, 4, "#3c6663");
    }
  }
}

function drawIslandFerry(ctx: Ctx, offPx: number): void {
  worldSlots(offPx, 0.05, 540, 140, 60, 46, (k, x) => {
    const y = 98 + wrapMod(k * 3, 3);
    // Wake + soft reflection.
    px(ctx, x - 24, y + 5, 38, 1, "rgba(156,214,222,0.55)");
    px(ctx, x - 6, y + 6, 24, 1, "rgba(30,85,110,0.55)");
    // Hull with red bow and teal waterline.
    px(ctx, x - 16, y, 34, 4, "#f2f4f0");
    px(ctx, x - 14, y + 4, 30, 1, "#c9d3dc");
    px(ctx, x - 18, y + 1, 3, 2, "#e0564b");
    px(ctx, x + 16, y + 1, 3, 2, "#2f5d73");
    px(ctx, x - 16, y + 2, 34, 1, "#2f6f8a");
    // White cabin with dark window band and red roof trim.
    px(ctx, x - 12, y - 5, 26, 5, "#f7f9f7");
    px(ctx, x - 11, y - 4, 24, 2, "#2a4a63");
    px(ctx, x - 9, y - 8, 16, 3, "#f2f4f0");
    px(ctx, x - 11, y - 8, 22, 1, "#e0564b");
    px(ctx, x - 6, y - 7, 2, 1, "#ffe7a3");
    px(ctx, x - 1, y - 7, 2, 1, "#ffe7a3");
    px(ctx, x + 4, y - 7, 2, 1, "#ffe7a3");
    // Mast + pennant.
    px(ctx, x + 3, y - 14, 1, 6, "#2f4058");
    px(ctx, x + 4, y - 14, 5, 3, "#e0564b");
  });
}

export function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  // Warm morning haze hugging the horizon behind the skyline.
  px(ctx, 0, 54, 480, Math.max(0, WATER_Y - 54), "rgba(255, 224, 182, 0.16)");
  px(ctx, 0, 70, 480, Math.max(0, WATER_Y - 70), "rgba(255, 232, 198, 0.18)");

  // Layered blue / slate skyline: pale haze towers first, warm-windowed
  // waterfront blocks last.
  drawBuildingLayer(ctx, {
    offPx,
    parallax: 0.008,
    spacing: 37,
    color: "#9bb0cb",
    roofColor: "#93a9c5",
    baseY: WATER_Y,
    topBase: 62,
    topSpread: 14,
    seed: 4,
    litChance: 0,
  });
  drawBuildingLayer(ctx, {
    offPx,
    parallax: 0.016,
    spacing: 32,
    color: "#7e98b8",
    roofColor: "#718ca9",
    baseY: WATER_Y,
    topBase: 55,
    topSpread: 18,
    seed: 13,
    litChance: 0,
  });
  drawBuildingLayer(ctx, {
    offPx,
    parallax: 0.028,
    spacing: 27,
    color: "#5f7d9f",
    roofColor: "#53718f",
    baseY: WATER_Y,
    topBase: 48,
    topSpread: 20,
    seed: 31,
    windowColors: ["#f6d7a0", "#ffe9bb"],
    litChance: 0.1,
  });
  drawBuildingLayer(ctx, {
    offPx,
    parallax: 0.05,
    spacing: 33,
    color: "#476481",
    roofColor: "#3c5772",
    baseY: WATER_Y + 1,
    topBase: 56,
    topSpread: 15,
    seed: 53,
    windowColors: ["#f6d38c", "#ffe7a3", "#e9b877"],
    litChance: 0.24,
    roofDetailColor: "#324a63",
  });

  // CN Tower + Rogers Centre dome on the far shore.
  drawSkylineLandmarks(ctx, offPx);

  // Lake Ontario band.
  px(ctx, 0, WATER_Y, 480, Math.max(0, baseY - WATER_Y), "#2f7f97");
  px(ctx, 0, WATER_Y + 8, 480, Math.max(0, baseY - WATER_Y - 8), "#286f89");
  px(ctx, 0, WATER_Y, 480, 1, "#9cd6de");
  px(ctx, 0, WATER_Y + 1, 480, 1, "rgba(156,214,222,0.35)");

  // World-indexed lake glints; warm gold in the sun's reflection column.
  const glintShift = offPx * 0.15;
  const gSpacing = 12;
  const gMin = Math.floor((glintShift - 18) / gSpacing) - 1;
  const gMax = Math.ceil((glintShift + 498) / gSpacing) + 1;
  for (let k = gMin; k <= gMax; k++) {
    const gx = Math.round(k * gSpacing + 4 - glintShift);
    if (gx < -10 || gx > 490) continue;
    const sy = WATER_Y + 4 + wrapMod(k * 7, 18);
    const warm = Math.abs(gx + 3 - 388) < 26;
    if (hash(k * 1.37 + 3.1) > 0.18) px(ctx, gx, sy, 6, 1, warm ? "#ffe3ad" : "#5aa9bb");
    if (hash(k * 2.91 + 7.7) > 0.46) {
      px(ctx, gx + 5, sy + 6, 4, 1, warm ? "rgba(255,227,173,0.72)" : "rgba(120,200,213,0.6)");
    }
    if (hash(k * 4.31 + 1.9) > 0.76) {
      px(ctx, gx + 1, sy + 11, 3, 1, warm ? "#fff3d6" : "#8fd3dd");
    }
  }

  // Low Toronto Islands tree line, the island ferry and morning gulls.
  drawIslandTrees(ctx, offPx);
  drawIslandFerry(ctx, offPx);
  drawBirdFlock(ctx, offPx, 5, "#f7f4ec", "#cfd9e2", 26);
}
