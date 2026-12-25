import { drawBirdFlock, drawBuildingLayer } from "../kit";
import { px, hash, wrapMod } from "../../pixel";
import type { Ctx } from "../../types";

const WATER_Y = 86;

// World-indexed slot walker: positions are keyed to the world slot k so
// repeated far art glides smoothly and never snaps or flashes at a wrap.
function worldSlots(
  offPx: number,
  parallax: number,
  spacing: number,
  offset: number,
  jitter: number,
  margin: number,
  paint: (k: number, x: number) => void,
): void {
  const shift = offPx * parallax;
  const kMin = Math.floor((shift - offset - margin - jitter) / spacing) - 1;
  const kMax = Math.ceil((shift + 480 + margin - offset) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const x = Math.round(
      k * spacing + offset + hash(k * 3.71 + spacing) * jitter - shift,
    );
    if (x < -margin || x > 480 + margin) continue;
    paint(k, x);
  }
}

// ---- Far backdrop ----------------------------------------------------------

// Triangle wave in 0..1: linear rise and fall gives crisp mountain peaks.
function tri(t: number): number {
  const f = t - Math.floor(t);
  return 1 - Math.abs(2 * f - 1);
}

function drawRidge(
  ctx: Ctx,
  offPx: number,
  parallax: number,
  amp: number,
  base: number,
  phase: number,
  body: string,
  shade: string,
  snow: string,
  snowShade: string,
  baseY: number,
): void {
  const w = offPx * parallax;
  const height = (u: number): number =>
    amp *
      (0.42 +
        0.5 * tri(u * 0.0105 + phase) +
        0.26 * tri(u * 0.027 + phase * 1.7 + 0.31) +
        0.1 * tri(u * 0.067 + phase * 2.3 + 0.6)) +
    Math.sin(u * 0.1 + phase) * 1.2;
  for (let x = 0; x < 480; x += 2) {
    const u = x + w;
    const v = height(u);
    const vn = height(u + 2);
    const y = Math.round(base - v);
    // Right-facing slopes sit in shade, left-facing slopes catch the light.
    const dark = vn < v - 0.02;
    px(ctx, x, y, 2, Math.max(1, baseY - y), dark ? shade : body);
    // Snow above a common snowline: only the tips of the tallest peaks.
    const capH = Math.round((v - amp * 0.92) * 1.2);
    if (capH > 0) {
      px(ctx, x, y, 2, capH, dark ? snowShade : snow);
      px(ctx, x, y, 1, Math.max(1, Math.round(capH * 0.45)), "#ffffff");
      px(ctx, x, y + capH, 2, 1, shade);
    }
  }
}

function drawLionsGate(ctx: Ctx, x: number): void {
  const deckY = 72;
  const towerTop = 38;
  const half = 54;
  const spanEnd = 132;
  const steel = "#5d7d77";
  const steelHi = "#8aa9a1";
  const steelLo = "#41605b";
  // Cables + suspenders (main span parabola, side spans dropping to anchor).
  for (let cx = x - spanEnd; cx <= x + spanEnd; cx++) {
    const dx = cx - x;
    const adx = Math.abs(dx);
    let cy: number;
    if (adx <= half) {
      const t = dx / half;
      cy = towerTop + 4 + (1 - t * t) * 26;
    } else {
      const t = (adx - half) / (spanEnd - half);
      cy = towerTop + 4 + t * 30;
    }
    const cyi = Math.round(cy);
    px(ctx, cx, cyi, 1, 2, steelHi);
    if (adx > half) {
      if ((adx - half) % 12 === 4) px(ctx, cx, cyi, 1, deckY - cyi, steel);
    } else if (adx > 0 && adx % 9 === 0) {
      px(ctx, cx, cyi, 1, deckY - cyi, steel);
    }
  }
  // Suspension deck with railing posts and anchor blocks.
  px(ctx, x - spanEnd - 4, deckY, (spanEnd + 4) * 2, 4, steel);
  px(ctx, x - spanEnd - 4, deckY, (spanEnd + 4) * 2, 1, steelHi);
  px(ctx, x - spanEnd - 4, deckY + 3, (spanEnd + 4) * 2, 1, steelLo);
  for (let dx = -spanEnd; dx <= spanEnd; dx += 18) px(ctx, x + dx, deckY - 2, 1, 2, steelHi);
  px(ctx, x - spanEnd - 6, deckY - 4, 6, 8, steelLo);
  px(ctx, x + spanEnd, deckY - 4, 6, 8, steelLo);
  // Twin towers: paired legs, cross braces and water piers.
  for (const tx of [x - half, x + half]) {
    px(ctx, tx - 5, towerTop, 3, 50, steel);
    px(ctx, tx - 5, towerTop, 1, 50, steelHi);
    px(ctx, tx + 3, towerTop, 3, 50, steel);
    px(ctx, tx + 5, towerTop, 1, 50, steelLo);
    px(ctx, tx - 7, towerTop, 15, 3, steelHi);
    px(ctx, tx - 7, towerTop + 3, 15, 1, steelLo);
    px(ctx, tx - 5, towerTop + 14, 11, 2, steel);
    px(ctx, tx - 5, towerTop + 25, 11, 2, steel);
    px(ctx, tx - 5, towerTop + 36, 11, 2, steel);
    px(ctx, tx - 6, 84, 13, 3, steelLo);
  }
}

function drawCanadaPlace(ctx: Ctx, x: number): void {
  // Pier + cruise terminal building.
  px(ctx, x - 44, 84, 88, 4, "#5f7a8e");
  px(ctx, x - 44, 84, 88, 1, "#89a3b6");
  px(ctx, x - 38, 68, 76, 16, "#dbe7ef");
  px(ctx, x - 38, 68, 76, 2, "#f4f9fc");
  px(ctx, x - 38, 82, 76, 2, "#9fb6c6");
  for (let i = -36; i < 34; i += 8) px(ctx, x + i, 72, 5, 7, "#2f6389");
  // Five pointed white sails, centre sail tallest.
  for (let i = 0; i < 5; i++) {
    const cxs = x - 32 + i * 16;
    const peak = i === 2 ? 45 : 48 + (i % 2) * 2;
    const baseYs = 68;
    const hgt = baseYs - peak;
    for (let r = 0; r < hgt; r++) {
      const t = r / (hgt - 1);
      const halfW = Math.round(1 + t * 8);
      const y = peak + r;
      px(ctx, cxs - halfW, y, halfW * 2 + 1, 1, "#f8fbfd");
      px(ctx, cxs + Math.max(0, halfW - 3), y, Math.min(halfW, 3) + 1, 1, "#c9dce8");
      if (r === 0) px(ctx, cxs, y, 1, 1, "#ffffff");
    }
    px(ctx, cxs - 10, baseYs - 2, 21, 2, "#b5cadb");
    px(ctx, cxs, peak - 4, 1, 5, "#8aa3b6");
  }
  // Canadian flag atop the centre sail.
  px(ctx, x, 40, 7, 5, "#e0564b");
  px(ctx, x + 2, 40, 3, 5, "#f8fbfd");
  px(ctx, x + 3, 41, 1, 3, "#e0564b");
}

function drawScienceWorld(ctx: Ctx, x: number): void {
  const cy = 70;
  const r = 16;
  // Pier platform + legs.
  px(ctx, x - 21, 86, 42, 3, "#c3d2dd");
  px(ctx, x - 21, 88, 42, 2, "#7c93a6");
  px(ctx, x - 10, 84, 3, 3, "#7c93a6");
  px(ctx, x + 7, 84, 3, 3, "#7c93a6");
  // Geodesic sphere: pale glass with steel lattice lines.
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 > r * r) continue;
      const inner = d2 <= (r - 1) * (r - 1);
      let col: string;
      if (!inner) {
        col = "#5a8ba1";
      } else {
        const lattice =
          wrapMod(dx + dy, 7) === 0 || wrapMod(dx - dy, 7) === 0 || dy === 3 || dx === 0;
        if (lattice) col = "#5a8ba1";
        else if (dx + dy < -12) col = "#c6ebf4";
        else if (dx + dy > 15) col = "#7fb3c8";
        else col = "#a6d8e6";
      }
      px(ctx, x + dx, cy + dy, 1, 1, col);
    }
  }
  // Teal entry band along the base.
  px(ctx, x - 12, 86, 24, 2, "#2f9fb5");
  px(ctx, x - 12, 86, 6, 1, "#8fe0ee");
}

function drawSeabus(ctx: Ctx, offPx: number): void {
  worldSlots(offPx, 0.15, 460, 90, 70, 50, (k, x) => {
    const y = 97 + wrapMod(k, 2);
    // Wake + reflection.
    px(ctx, x - 32, y + 5, 26, 1, "rgba(200,235,242,0.6)");
    px(ctx, x - 22, y + 6, 44, 1, "rgba(160,220,232,0.35)");
    px(ctx, x - 14, y + 7, 30, 1, "rgba(20,80,110,0.5)");
    // Twin white hull with teal waterline stripe.
    px(ctx, x - 20, y, 42, 4, "#f4f8fa");
    px(ctx, x - 23, y + 1, 3, 2, "#f4f8fa");
    px(ctx, x + 22, y + 1, 3, 2, "#dbe6ec");
    px(ctx, x - 20, y + 2, 42, 1, "#3fb6c9");
    px(ctx, x - 18, y + 4, 38, 1, "#b8c9d4");
    // Cabin with pale window band and teal roof line.
    px(ctx, x - 16, y - 6, 34, 6, "#f8fbfd");
    px(ctx, x - 15, y - 5, 32, 3, "#25506e");
    for (let i = 0; i < 5; i++) px(ctx, x - 12 + i * 7, y - 5, 4, 2, "#bfe6f2");
    px(ctx, x - 11, y - 9, 24, 3, "#eef5f9");
    px(ctx, x - 13, y - 9, 28, 1, "#3fb6c9");
    px(ctx, x - 3, y - 14, 1, 5, "#5f7a8e");
    px(ctx, x - 1, y - 14, 4, 2, "#1f6b55");
    px(ctx, x - 6, y - 2, 14, 1, "#1f6b55");
  });
}

function drawSailboats(ctx: Ctx, offPx: number): void {
  worldSlots(offPx, 0.2, 150, 40, 90, 26, (k, x) => {
    const y = 99 + wrapMod(k * 5, 9);
    const sail = k % 3 === 0 ? "#ffe9c2" : "#f7fafc";
    const jib = k % 3 === 0 ? "#f2c98a" : "#d3e2ed";
    px(ctx, x - 9, y + 3, 18, 1, "rgba(20,80,110,0.45)");
    px(ctx, x - 12, y + 4, 22, 1, "rgba(170,225,235,0.4)");
    // Hull + mast.
    px(ctx, x - 9, y, 18, 2, "#23425c");
    px(ctx, x - 10, y - 1, 20, 1, "#f4f8fa");
    px(ctx, x - 7, y + 1, 14, 1, "#3fb6c9");
    px(ctx, x, y - 17, 1, 16, "#e8eef3");
    // Main sail (right of mast) + jib (left).
    for (let r = 0; r < 12; r++) {
      const w = Math.max(1, Math.round((r + 1) * 0.62));
      px(ctx, x + 1, y - 16 + r, w, 1, sail);
    }
    for (let r = 0; r < 10; r++) {
      const w = Math.max(1, Math.round((r + 1) * 0.52));
      px(ctx, x - w, y - 15 + r, w, 1, jib);
    }
    // Tiny colour pennant.
    px(ctx, x + 1, y - 18, 4, 2, k % 2 === 0 ? "#e0564b" : "#3fb6c9");
  });
}

export function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  // North Shore mountains: three snow-capped ridgelines fading to pale blue.
  // Three ranges: pale far peaks, tall blue middle peaks, greener near ridge.
  drawRidge(ctx, offPx, 0.006, 56, 90, 0.13, "#93b1cf", "#7f9fbf", "#f4f9fd", "#d9e7f3", baseY);
  drawRidge(ctx, offPx, 0.013, 62, 94, 0.57, "#6f97bc", "#5c84aa", "#eaf4fb", "#cfe2f1", baseY);
  drawRidge(ctx, offPx, 0.026, 40, 94, 0.91, "#4f7b9f", "#416b8f", "#dcebf6", "#c2d8ea", baseY);

  // Harbour band.
  px(ctx, 0, WATER_Y, 480, Math.max(0, baseY - WATER_Y), "#1f7199");
  px(ctx, 0, WATER_Y + 10, 480, Math.max(0, baseY - WATER_Y - 10), "#195f85");
  px(ctx, 0, WATER_Y, 480, 1, "#9adde8");
  px(ctx, 0, WATER_Y + 1, 480, 1, "rgba(154,221,232,0.35)");

  // World-indexed water glints, warm in the sun's reflection column.
  const glintShift = offPx * 0.15;
  const gSpacing = 12;
  const gMin = Math.floor((glintShift - 18) / gSpacing) - 1;
  const gMax = Math.ceil((glintShift + 498) / gSpacing) + 1;
  for (let k = gMin; k <= gMax; k++) {
    const gx = Math.round(k * gSpacing + 4 - glintShift);
    if (gx < -10 || gx > 490) continue;
    const sy = WATER_Y + 4 + wrapMod(k * 7, 18);
    const warm = Math.abs(gx + 3 - 392) < 24;
    if (hash(k * 1.37 + 3.1) > 0.18) px(ctx, gx, sy, 6, 1, warm ? "#fff3cf" : "#5fc4d4");
    if (hash(k * 2.91 + 7.7) > 0.46) {
      px(ctx, gx + 5, sy + 6, 4, 1, warm ? "rgba(255,243,207,0.72)" : "rgba(169,230,238,0.6)");
    }
    if (hash(k * 4.31 + 1.9) > 0.76) {
      px(ctx, gx + 1, sy + 11, 3, 1, warm ? "#ffffff" : "#bfeef4");
    }
  }

  // Glass condo skyline: pale far towers, teal mid-rises, bright near towers.
  drawBuildingLayer(ctx, {
    offPx,
    parallax: 0.012,
    spacing: 26,
    color: "#8fb4d2",
    roofColor: "#86accb",
    baseY: WATER_Y,
    topBase: 48,
    topSpread: 24,
    seed: 5,
    windowColors: ["#d6eef6", "#a9d8e6"],
    litChance: 0.1,
    roofDetailColor: "#7da2c2",
  });
  drawBuildingLayer(ctx, {
    offPx,
    parallax: 0.022,
    spacing: 24,
    color: "#6a98bd",
    roofColor: "#5f8eb3",
    baseY: WATER_Y,
    topBase: 42,
    topSpread: 26,
    seed: 17,
    windowColors: ["#c2e8f2", "#8fd0e2", "#e8f6fb"],
    litChance: 0.24,
    roofDetailColor: "#5485ab",
  });
  drawBuildingLayer(ctx, {
    offPx,
    parallax: 0.04,
    spacing: 28,
    color: "#497a9f",
    roofColor: "#3f6f93",
    baseY: WATER_Y + 1,
    topBase: 50,
    topSpread: 20,
    seed: 31,
    windowColors: ["#bfe9f2", "#8fd6e4", "#f4fbff"],
    litChance: 0.32,
    roofDetailColor: "#355f80",
  });

  // Lions Gate Bridge spanning the harbour in front of the condos.
  worldSlots(offPx, 0.042, 640, 170, 50, 150, (_k, x) => drawLionsGate(ctx, x));
  // White sails of Canada Place on their pier.
  worldSlots(offPx, 0.058, 590, 330, 50, 60, (_k, x) => drawCanadaPlace(ctx, x));
  // Science World geodesic dome at the water's edge.
  worldSlots(offPx, 0.07, 470, 110, 60, 44, (_k, x) => drawScienceWorld(ctx, x));

  // Seabus and sailboats crossing the harbour.
  drawSeabus(ctx, offPx);
  drawSailboats(ctx, offPx);
  drawBirdFlock(ctx, offPx, 5, "#f8fcff", "#c9dbe8", 24);
}
