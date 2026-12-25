import { drawBirdFlock, drawBuildingLayer, drawPixelWord } from "./kit";
import { hash, line, pixelCircle, px, wrapMod } from "../pixel";
import type { Biome, BiomeElement, Ctx } from "../types";

// Vancouver — crisp coastal blue day. Snow-capped North Shore mountains rise
// behind a glass condo skyline, the Lions Gate Bridge spans the harbour,
// Canada Place's white sails and Science World's geodesic dome sit on the
// waterfront, and Seabus + sailboats cross the blue water. Roadside props
// celebrate the seawall, totem poles, inukshuks, kayaks and Stanley Park.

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

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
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

// ---- Roadside elements -----------------------------------------------------

function drawTotem(ctx: Ctx, x: number, base: number, _variant: number): void {
  const teal = "#3fb6c9";
  const tealLo = "#1f6f74";
  const red = "#e0564b";
  const redLo = "#a83a35";
  const gold = "#f0a23c";
  const goldLo = "#c67c26";
  const bone = "#f4ecd8";
  const ink = "#1b2430";
  // Plinth.
  px(ctx, x - 12, base - 4, 24, 4, "#7a6556");
  px(ctx, x - 12, base - 4, 24, 1, "#9a8472");
  // Lower figure: teal face with gold eyes and a toothy mouth.
  px(ctx, x - 8, base - 27, 16, 23, teal);
  px(ctx, x - 8, base - 27, 3, 23, tealLo);
  px(ctx, x + 6, base - 27, 2, 23, tealLo);
  px(ctx, x - 9, base - 28, 18, 4, red);
  px(ctx, x - 9, base - 28, 18, 1, "#f47a6b");
  px(ctx, x - 6, base - 22, 4, 4, gold);
  px(ctx, x + 2, base - 22, 4, 4, gold);
  px(ctx, x - 4, base - 20, 2, 2, ink);
  px(ctx, x + 4, base - 20, 2, 2, ink);
  px(ctx, x - 2, base - 21, 4, 7, gold);
  px(ctx, x - 2, base - 15, 4, 2, goldLo);
  px(ctx, x - 8, base - 13, 2, 3, red);
  px(ctx, x + 6, base - 13, 2, 3, red);
  px(ctx, x - 6, base - 12, 12, 3, ink);
  px(ctx, x - 5, base - 12, 2, 2, bone);
  px(ctx, x - 1, base - 12, 2, 2, bone);
  px(ctx, x + 3, base - 12, 2, 2, bone);
  // Divider band (gold with ink ticks).
  px(ctx, x - 10, base - 32, 20, 4, gold);
  px(ctx, x - 10, base - 32, 20, 1, "#ffc46b");
  for (let i = -8; i < 9; i += 5) px(ctx, x + i, base - 30, 2, 2, ink);
  // Middle figure: red face with bone eyes.
  px(ctx, x - 8, base - 48, 16, 16, red);
  px(ctx, x - 8, base - 48, 3, 16, redLo);
  px(ctx, x + 6, base - 48, 2, 16, redLo);
  px(ctx, x - 8, base - 46, 16, 2, teal);
  px(ctx, x - 6, base - 43, 5, 4, bone);
  px(ctx, x + 1, base - 43, 5, 4, bone);
  px(ctx, x - 4, base - 41, 2, 2, ink);
  px(ctx, x + 3, base - 41, 2, 2, ink);
  px(ctx, x - 2, base - 42, 4, 7, teal);
  px(ctx, x - 2, base - 37, 4, 2, tealLo);
  px(ctx, x - 8, base - 40, 2, 4, gold);
  px(ctx, x + 6, base - 40, 2, 4, gold);
  px(ctx, x - 5, base - 35, 10, 2, ink);
  px(ctx, x - 4, base - 35, 2, 2, bone);
  px(ctx, x, base - 35, 2, 2, bone);
  // Divider band (teal with bone teeth).
  px(ctx, x - 10, base - 52, 20, 4, teal);
  px(ctx, x - 10, base - 52, 20, 1, "#7fd8e4");
  for (let i = -8; i < 9; i += 5) px(ctx, x + i, base - 50, 2, 2, ink);
  // Thunderbird wings spread wide behind the top head.
  px(ctx, x - 20, base - 69, 15, 5, teal);
  px(ctx, x - 20, base - 69, 15, 1, "#7fd8e4");
  px(ctx, x - 20, base - 65, 15, 1, tealLo);
  px(ctx, x - 21, base - 67, 2, 6, red);
  px(ctx, x - 16, base - 64, 2, 2, tealLo);
  px(ctx, x - 12, base - 64, 2, 2, tealLo);
  px(ctx, x + 6, base - 69, 15, 5, teal);
  px(ctx, x + 6, base - 69, 15, 1, "#7fd8e4");
  px(ctx, x + 6, base - 65, 15, 1, tealLo);
  px(ctx, x + 20, base - 67, 2, 6, red);
  px(ctx, x + 11, base - 64, 2, 2, tealLo);
  px(ctx, x + 15, base - 64, 2, 2, tealLo);
  px(ctx, x - 19, base - 71, 4, 2, red);
  px(ctx, x + 16, base - 71, 4, 2, red);
  // Top head: crest, gold eyes and a hooked beak.
  px(ctx, x - 6, base - 72, 12, 20, teal);
  px(ctx, x - 6, base - 72, 3, 20, tealLo);
  px(ctx, x + 4, base - 72, 2, 20, tealLo);
  px(ctx, x - 5, base - 75, 10, 3, red);
  px(ctx, x - 5, base - 75, 10, 1, "#f47a6b");
  px(ctx, x - 6, base - 72, 12, 2, red);
  px(ctx, x - 5, base - 66, 4, 4, gold);
  px(ctx, x + 1, base - 66, 4, 4, gold);
  px(ctx, x - 3, base - 64, 2, 2, ink);
  px(ctx, x + 3, base - 64, 2, 2, ink);
  px(ctx, x + 5, base - 61, 8, 4, gold);
  px(ctx, x + 12, base - 62, 2, 2, goldLo);
  px(ctx, x + 6, base - 60, 7, 1, ink);
  px(ctx, x - 4, base - 56, 8, 2, ink);
  px(ctx, x - 3, base - 56, 2, 2, bone);
  px(ctx, x + 1, base - 56, 2, 2, bone);
  px(ctx, x - 6, base - 58, 2, 3, goldLo);
  px(ctx, x + 4, base - 58, 2, 3, goldLo);
}

function drawInukshuk(ctx: Ctx, x: number, base: number): void {
  // Foot stones.
  px(ctx, x - 15, base - 9, 13, 9, "#73818f");
  px(ctx, x - 15, base - 9, 13, 2, "#8f9dab");
  px(ctx, x - 15, base - 4, 13, 1, "#5f6e7e");
  px(ctx, x + 2, base - 10, 13, 10, "#7e8c9a");
  px(ctx, x + 2, base - 10, 13, 2, "#97a5b2");
  px(ctx, x + 2, base - 5, 13, 1, "#64727f");
  // Leg stones (overlapping the feet).
  px(ctx, x - 12, base - 16, 11, 8, "#8593a1");
  px(ctx, x - 12, base - 16, 11, 2, "#a1aeba");
  px(ctx, x + 1, base - 16, 12, 7, "#8f9dab");
  px(ctx, x + 1, base - 16, 12, 2, "#a9b6c2");
  // Torso.
  px(ctx, x - 8, base - 34, 16, 19, "#8b98a6");
  px(ctx, x - 8, base - 34, 5, 19, "#a3b0bc");
  px(ctx, x + 5, base - 34, 3, 19, "#74828f");
  px(ctx, x - 8, base - 17, 16, 2, "#5f6d7b");
  // Outstretched arms.
  px(ctx, x - 21, base - 29, 13, 6, "#7e8c9a");
  px(ctx, x - 21, base - 29, 13, 2, "#a1aeba");
  px(ctx, x + 8, base - 31, 13, 6, "#8f9dab");
  px(ctx, x + 8, base - 31, 13, 2, "#b0bcc8");
  // Shoulder slab + head stone.
  px(ctx, x - 11, base - 36, 22, 3, "#b0bcc8");
  px(ctx, x - 11, base - 34, 22, 1, "#687684");
  px(ctx, x - 5, base - 47, 10, 11, "#94a2af");
  px(ctx, x - 5, base - 47, 10, 3, "#bcc8d2");
  px(ctx, x + 3, base - 47, 2, 11, "#7a8896");
  // Grass tufts.
  px(ctx, x - 18, base - 2, 2, 2, "#4f8a6b");
  px(ctx, x + 17, base - 1, 2, 1, "#4f8a6b");
}

function drawSeawallLamp(ctx: Ctx, x: number, base: number, variant: number): void {
  // Base + slim dark-teal pole.
  px(ctx, x - 4, base - 4, 9, 4, "#16283a");
  px(ctx, x - 3, base - 9, 7, 5, "#22384d");
  px(ctx, x - 1, base - 47, 3, 39, "#22384d");
  px(ctx, x - 1, base - 47, 1, 39, "#3f5f78");
  px(ctx, x - 3, base - 37, 7, 2, "#1a2c3f");
  // Curved arm + globe lantern with a soft daytime halo.
  px(ctx, x + 1, base - 47, 9, 2, "#22384d");
  px(ctx, x + 8, base - 47, 2, 4, "#22384d");
  ctx.save();
  ctx.globalAlpha = 0.16;
  px(ctx, x + 4, base - 43, 17, 14, "#fff2c2");
  ctx.restore();
  px(ctx, x + 7, base - 44, 9, 2, "#16283a");
  px(ctx, x + 9, base - 42, 6, 1, "#fff4c9");
  px(ctx, x + 8, base - 41, 8, 5, "#fff4c9");
  px(ctx, x + 9, base - 36, 6, 1, "#fff4c9");
  px(ctx, x + 10, base - 40, 2, 3, "#fffbe6");
  px(ctx, x + 10, base - 35, 4, 2, "#16283a");
  // Wave-emblem banner on even variants.
  if (variant % 2 === 0) {
    px(ctx, x + 1, base - 35, 2, 2, "#16283a");
    px(ctx, x + 9, base - 35, 2, 2, "#16283a");
    px(ctx, x + 2, base - 34, 8, 13, "#1f7a8a");
    px(ctx, x + 2, base - 34, 8, 2, "#3fb6c9");
    px(ctx, x + 3, base - 29, 6, 2, "#f4f8fa");
    px(ctx, x + 4, base - 31, 2, 2, "#f4f8fa");
    px(ctx, x + 4, base - 26, 5, 1, "#f6c85f");
  }
}

function drawArbutus(ctx: Ctx, x: number, base: number, variant: number): void {
  const arbutus = variant % 2 === 0;
  const palettes = arbutus
    ? variant === 0
      ? ["#274d45", "#2f5a4c", "#3f7560", "#5a9478"]
      : ["#2f4a3f", "#3a5c4a", "#4f7a5f", "#6f9c7a"]
    : variant === 1
      ? ["#22543f", "#2f6b4f", "#46906a", "#6bb886"]
      : ["#4f5a2a", "#66742f", "#8a9e4f", "#a9b963"];
  const [deep, dark, mid, light] = palettes;
  // Gnarled reddish trunk + two limbs.
  const bark = arbutus ? "#8a5a45" : "#6b4a37";
  const barkHi = arbutus ? "#b07d62" : "#8a6243";
  px(ctx, x - 6, base - 3, 5, 3, "#4f372b");
  px(ctx, x + 2, base - 3, 5, 3, "#4f372b");
  px(ctx, x - 3, base - 28, 6, 28, bark);
  px(ctx, x - 3, base - 27, 2, 24, barkHi);
  px(ctx, x + 5, base - 30, 7, 3, bark);
  px(ctx, x + 9, base - 36, 3, 8, bark);
  px(ctx, x - 14, base - 30, 9, 3, bark);
  px(ctx, x - 15, base - 36, 3, 8, bark);
  px(ctx, x - 14, base - 36, 1, 6, barkHi);
  // Continuous crown built from overlapping circles.
  pixelCircle(ctx, x - 10, base - 34, 10, deep);
  pixelCircle(ctx, x + 10, base - 34, 10, deep);
  pixelCircle(ctx, x, base - 34, 11, dark);
  pixelCircle(ctx, x - 9, base - 40, 10, dark);
  pixelCircle(ctx, x + 9, base - 40, 10, dark);
  pixelCircle(ctx, x, base - 44, 13, mid);
  pixelCircle(ctx, x - 12, base - 44, 7, mid);
  pixelCircle(ctx, x + 12, base - 44, 7, mid);
  pixelCircle(ctx, x - 5, base - 52, 8, mid);
  pixelCircle(ctx, x + 6, base - 51, 8, mid);
  pixelCircle(ctx, x, base - 55, 8, light);
  pixelCircle(ctx, x - 8, base - 54, 5, light);
  pixelCircle(ctx, x + 7, base - 54, 4, light);
  // Fruit / blossom dots.
  px(ctx, x - 15, base - 42, 2, 2, "#f6c85f");
  px(ctx, x + 12, base - 46, 2, 2, "#f6c85f");
  px(ctx, x + 2, base - 58, 2, 2, "#fff0b8");
  px(ctx, x - 6, base - 46, 2, 2, light);
  px(ctx, x + 8, base - 38, 2, 2, light);
}

function drawCedar(ctx: Ctx, x: number, base: number, variant: number): void {
  const palettes = [
    ["#1f4f45", "#2a6152", "#3d7d66", "#5a9e82"],
    ["#234a3f", "#2f6350", "#427a5f", "#5c9474"],
  ];
  const [deep, dark, mid, light] = palettes[wrapMod(variant, 2)];
  // Tall straight trunk + root flare.
  px(ctx, x - 7, base - 4, 5, 4, "#4a3327");
  px(ctx, x + 2, base - 4, 5, 4, "#4a3327");
  px(ctx, x - 3, base - 32, 6, 32, "#6b4a3a");
  px(ctx, x - 3, base - 32, 2, 31, "#8a624b");
  px(ctx, x + 1, base - 32, 2, 31, "#54392c");
  // Drooping boughs: overlapping tiers so the crown has no air gaps.
  for (let i = 0; i < 7; i++) {
    const y = base - 68 + i * 6;
    const half = 3 + i * 2;
    px(ctx, x - half, y, half * 2 + 1, 8, i % 2 === 0 ? dark : deep);
    px(ctx, x - half, y, half * 2 + 1, 1, i % 2 === 0 ? mid : dark);
    px(ctx, x - half + 1, y + 1, Math.max(2, half - 2), 1, i % 3 === 0 ? mid : light);
    if (half > 6) {
      px(ctx, x - half, y + 7, 4, 2, i % 2 === 0 ? dark : deep);
      px(ctx, x + half - 3, y + 7, 4, 2, i % 2 === 0 ? dark : deep);
    }
  }
  // Spire tip + cones.
  px(ctx, x - 1, base - 72, 3, 5, mid);
  px(ctx, x, base - 75, 1, 4, mid);
  px(ctx, x + 9, base - 44, 2, 3, "#b5773a");
  px(ctx, x - 11, base - 32, 2, 3, "#b5773a");
}

function drawCoffeeCart(ctx: Ctx, x: number, base: number, variant: number): void {
  const teal = variant % 2 === 0;
  const awning = teal ? "#3fb6c9" : "#e0564b";
  const trim = teal ? "#1f6b55" : "#2f5f8f";
  // Wheels + push handle.
  pixelCircle(ctx, x - 12, base - 5, 5, "#1c2735");
  pixelCircle(ctx, x - 12, base - 5, 3, "#9fb0c2");
  px(ctx, x - 13, base - 6, 2, 2, "#1c2735");
  pixelCircle(ctx, x + 14, base - 4, 4, "#1c2735");
  pixelCircle(ctx, x + 14, base - 4, 2, "#9fb0c2");
  px(ctx, x + 20, base - 18, 5, 2, "#1c2735");
  px(ctx, x + 23, base - 18, 2, 10, "#1c2735");
  // Cart body with stripe + counter top.
  px(ctx, x - 20, base - 22, 40, 16, "#efe7d6");
  px(ctx, x - 20, base - 22, 3, 16, "#d9cfba");
  px(ctx, x + 16, base - 22, 4, 16, "#d9cfba");
  px(ctx, x - 20, base - 14, 40, 4, awning);
  px(ctx, x - 8, base - 12, 16, 1, "#f8f4ea");
  px(ctx, x - 22, base - 25, 44, 3, "#b07a4d");
  px(ctx, x - 22, base - 25, 44, 1, "#d6a171");
  // Cups + little espresso machine + tip jar on the counter.
  px(ctx, x - 16, base - 30, 6, 5, "#f8f4ea");
  px(ctx, x - 16, base - 28, 6, 2, trim);
  px(ctx, x - 8, base - 31, 8, 6, "#9aa8b6");
  px(ctx, x - 7, base - 30, 6, 2, "#f6c85f");
  px(ctx, x + 6, base - 29, 5, 4, "#f8f4ea");
  px(ctx, x + 6, base - 27, 5, 2, awning);
  // Umbrella pole + striped canopy.
  px(ctx, x - 2, base - 48, 2, 24, "#5b4030");
  px(ctx, x - 20, base - 52, 40, 5, awning);
  px(ctx, x - 15, base - 55, 30, 3, awning);
  px(ctx, x - 8, base - 57, 16, 2, awning);
  for (let i = -18; i < 20; i += 10) {
    px(ctx, x + i, base - 52, 5, 5, "#f6f1e6");
    px(ctx, x + i + 3, base - 55, 4, 3, "#f6f1e6");
  }
  px(ctx, x - 1, base - 59, 4, 2, "#f6c85f");
  // Hanging "COFFEE" valance board.
  px(ctx, x - 20, base - 47, 40, 10, "#1d3346");
  px(ctx, x - 20, base - 47, 40, 1, "#3b5a70");
  drawPixelWord(ctx, "COFFEE", x, base - 45, 1, "#f7faf5");
  px(ctx, x - 20, base - 38, 40, 1, trim);
  // Steam curls.
  px(ctx, x - 13, base - 36, 2, 3, "rgba(250,246,238,0.45)");
  px(ctx, x - 11, base - 40, 2, 4, "rgba(250,246,238,0.3)");
}

function drawBenchRack(ctx: Ctx, x: number, base: number, variant: number): void {
  // Seawall bench: cedar slats + dark steel frame (left).
  px(ctx, x - 22, base - 20, 25, 2, "#a5794f");
  px(ctx, x - 22, base - 17, 25, 2, "#8a6243");
  px(ctx, x - 24, base - 11, 28, 2, "#b98a56");
  px(ctx, x - 24, base - 11, 28, 1, "#d6a86e");
  px(ctx, x - 22, base - 9, 2, 9, "#1c2b3c");
  px(ctx, x - 4, base - 9, 2, 9, "#1c2b3c");
  px(ctx, x - 22, base - 15, 2, 4, "#1c2b3c");
  px(ctx, x - 22, base - 14, 6, 2, "#1c2b3c");
  px(ctx, x - 1, base - 15, 2, 4, "#1c2b3c");
  px(ctx, x - 7, base - 14, 6, 2, "#1c2b3c");
  // Bike rack hoops (right).
  px(ctx, x + 2, base - 14, 21, 2, "#8b98a8");
  px(ctx, x + 2, base - 14, 21, 1, "#c6d1dd");
  px(ctx, x + 2, base - 12, 2, 12, "#8b98a8");
  px(ctx, x + 2, base - 12, 1, 12, "#b5c2d0");
  px(ctx, x + 21, base - 12, 2, 12, "#8b98a8");
  px(ctx, x + 15, base - 12, 2, 12, "#8b98a8");
  // Parked bicycle leaning on the hoops.
  const frame = variant % 2 === 0 ? "#1f6b55" : "#e0564b";
  pixelCircle(ctx, x + 7, base - 5, 5, "#19222e");
  pixelCircle(ctx, x + 7, base - 5, 3, "#8fa0b3");
  px(ctx, x + 6, base - 6, 2, 2, "#19222e");
  pixelCircle(ctx, x + 18, base - 5, 5, "#19222e");
  pixelCircle(ctx, x + 18, base - 5, 3, "#8fa0b3");
  px(ctx, x + 17, base - 6, 2, 2, "#19222e");
  line(ctx, x + 7, base - 5, x + 11, base - 14, frame, 2);
  line(ctx, x + 11, base - 14, x + 18, base - 14, frame, 2);
  line(ctx, x + 18, base - 14, x + 18, base - 5, frame, 2);
  line(ctx, x + 11, base - 14, x + 14, base - 5, frame, 2);
  line(ctx, x + 14, base - 5, x + 7, base - 5, frame, 1);
  px(ctx, x + 9, base - 17, 6, 2, "#22303f");
  px(ctx, x + 17, base - 18, 6, 2, "#22303f");
  px(ctx, x + 17, base - 17, 2, 4, "#22303f");
}

function drawKayakRack(ctx: Ctx, x: number, base: number, variant: number): void {
  const sets = [
    ["#f0a23c", "#3fb6c9", "#e0564b"],
    ["#e0564b", "#f6c85f", "#3fb6c9"],
    ["#3fb6c9", "#e0564b", "#f0a23c"],
    ["#8f6fd1", "#f0a23c", "#3fb6c9"],
  ];
  const [top, mid, lean] = sets[wrapMod(variant, 4)];
  // Rack posts + rails.
  px(ctx, x - 21, base - 42, 4, 42, "#54677a");
  px(ctx, x - 21, base - 42, 1, 42, "#7f93a6");
  px(ctx, x + 17, base - 42, 4, 42, "#54677a");
  px(ctx, x + 17, base - 42, 1, 42, "#7f93a6");
  px(ctx, x - 20, base - 42, 40, 2, "#7f93a6");
  px(ctx, x - 22, base - 28, 44, 2, "#6c8194");
  px(ctx, x - 22, base - 14, 44, 2, "#6c8194");
  px(ctx, x - 27, base - 3, 9, 3, "#3f5062");
  px(ctx, x + 18, base - 3, 9, 3, "#3f5062");
  // Top kayak resting on the top rail.
  px(ctx, x - 17, base - 47, 33, 5, top);
  px(ctx, x - 20, base - 46, 3, 3, top);
  px(ctx, x + 16, base - 46, 3, 3, top);
  px(ctx, x - 15, base - 47, 29, 1, "rgba(255,255,255,0.4)");
  px(ctx, x - 15, base - 43, 29, 1, "rgba(0,0,0,0.25)");
  px(ctx, x - 6, base - 46, 11, 3, "#26384a");
  px(ctx, x - 1, base - 46, 2, 4, "#f4f8fa");
  // Middle kayak resting on the middle rail.
  px(ctx, x - 19, base - 33, 37, 5, mid);
  px(ctx, x - 22, base - 32, 3, 3, mid);
  px(ctx, x + 18, base - 32, 3, 3, mid);
  px(ctx, x - 17, base - 33, 33, 1, "rgba(255,255,255,0.4)");
  px(ctx, x - 17, base - 29, 33, 1, "rgba(0,0,0,0.25)");
  px(ctx, x - 5, base - 32, 11, 3, "#26384a");
  px(ctx, x, base - 32, 2, 4, "#f4f8fa");
  // Leaning kayak propped upright against the rack + paddle.
  px(ctx, x - 8, base - 31, 7, 31, lean);
  px(ctx, x - 7, base - 34, 5, 4, lean);
  px(ctx, x - 8, base - 30, 2, 28, "rgba(255,255,255,0.35)");
  px(ctx, x - 6, base - 23, 3, 7, "#26384a");
  line(ctx, x + 3, base - 27, x + 8, base - 2, "#d6b98c", 1);
  px(ctx, x + 1, base - 29, 5, 3, "#d6b98c");
  px(ctx, x + 6, base - 3, 4, 2, "#d6b98c");
}

function drawParkSign(ctx: Ctx, x: number, base: number): void {
  // Posts + feet.
  px(ctx, x - 15, base - 24, 4, 24, "#5b4030");
  px(ctx, x - 15, base - 24, 1, 24, "#7d5a43");
  px(ctx, x + 11, base - 24, 4, 24, "#5b4030");
  px(ctx, x + 11, base - 24, 1, 24, "#7d5a43");
  px(ctx, x - 17, base - 3, 8, 3, "#3f2d22");
  px(ctx, x + 9, base - 3, 8, 3, "#3f2d22");
  // Wooden frame + forest-green field.
  px(ctx, x - 24, base - 46, 48, 25, "#5b4030");
  px(ctx, x - 24, base - 46, 48, 1, "#8a6549");
  px(ctx, x - 23, base - 45, 46, 1, "#f1e4cf");
  px(ctx, x - 22, base - 44, 44, 21, "#2f5d4a");
  px(ctx, x - 22, base - 24, 44, 1, "#f1e4cf");
  // Cedar crest above the board.
  px(ctx, x - 10, base - 49, 20, 3, "#5b4030");
  px(ctx, x - 7, base - 51, 14, 2, "#5b4030");
  px(ctx, x - 3, base - 55, 6, 4, "#2f7a55");
  px(ctx, x - 1, base - 57, 2, 3, "#2f7a55");
  px(ctx, x, base - 55, 1, 2, "#5b4030");
  px(ctx, x - 3, base - 55, 2, 2, "#4a9c72");
  // Lettering: STANLEY / PARK.
  drawPixelWord(ctx, "STANLEY", x, base - 41, 1, "#f7faf5", "#1b3a2f");
  drawPixelWord(ctx, "PARK", x, base - 33, 1, "#f6c85f", "#1b3a2f");
  // Little wave + sun/buoy emblems flanking the lower line.
  px(ctx, x - 19, base - 34, 7, 2, "#3f8f8a");
  px(ctx, x - 17, base - 37, 2, 4, "#5fc4d4");
  px(ctx, x - 19, base - 30, 8, 1, "#3f8f8a");
  px(ctx, x - 15, base - 31, 4, 1, "#3f8f8a");
  px(ctx, x + 13, base - 37, 6, 4, "#e0564b");
  px(ctx, x + 13, base - 37, 6, 1, "#f58a7b");
  px(ctx, x + 12, base - 33, 8, 1, "#f6c85f");
  px(ctx, x + 12, base - 30, 8, 1, "#3f8f8a");
  px(ctx, x + 15, base - 29, 2, 1, "#3f8f8a");
  // Bolt heads.
  px(ctx, x - 14, base - 43, 1, 1, "#d6b98c");
  px(ctx, x + 13, base - 43, 1, 1, "#d6b98c");
}

function drawDriftwood(ctx: Ctx, x: number, base: number, variant: number): void {
  const flip = variant % 2 === 1;
  // Main bleached log, thicker at the left root end.
  px(ctx, x - 22, base - 10, 44, 2, "#d8cab2");
  px(ctx, x - 23, base - 8, 46, 5, "#b9a98f");
  px(ctx, x - 22, base - 4, 42, 2, "#8f7f69");
  px(ctx, x - 24, base - 12, 5, 10, "#a5947b");
  px(ctx, x - 24, base - 12, 2, 10, "#cfc0a6");
  px(ctx, x + 20, base - 9, 4, 4, "#c9ba9f");
  // Grain + knots.
  px(ctx, x - 12, base - 7, 10, 1, "#a3927a");
  px(ctx, x + 2, base - 8, 12, 1, "#a3927a");
  px(ctx, x - 6, base - 6, 3, 2, "#7e6e5a");
  px(ctx, x + 8, base - 5, 2, 1, "#7e6e5a");
  // Broken branch stub.
  if (!flip) {
    px(ctx, x + 8, base - 17, 4, 8, "#c2b297");
    px(ctx, x + 8, base - 17, 1, 8, "#e2d6c0");
    px(ctx, x + 12, base - 15, 3, 3, "#c2b297");
    px(ctx, x + 10, base - 18, 2, 2, "#a5947b");
  } else {
    px(ctx, x - 12, base - 16, 4, 7, "#c2b297");
    px(ctx, x - 12, base - 16, 1, 7, "#e2d6c0");
    px(ctx, x - 15, base - 14, 3, 3, "#c2b297");
  }
  // Sand, shells and pebbles at the foot.
  px(ctx, x - 20, base - 1, 12, 1, "#d9c9a8");
  px(ctx, x + 6, base - 1, 14, 1, "#d9c9a8");
  px(ctx, x + 13, base - 2, 2, 1, "#f4ede0");
  px(ctx, x - 15, base - 2, 2, 1, "#e8dcc8");
}

function drawPicnicTable(ctx: Ctx, x: number, base: number, variant: number): void {
  const wood = variant % 2 === 0 ? "#b0895c" : "#a5794f";
  const woodLo = variant % 2 === 0 ? "#86633f" : "#7a563b";
  const cloth = variant % 2 === 0 ? "#3fb6c9" : "#e0564b";
  // Trestle legs + benches.
  line(ctx, x - 11, base - 12, x - 1, base - 2, woodLo, 2);
  line(ctx, x + 9, base - 12, x - 1, base - 2, woodLo, 2);
  px(ctx, x - 20, base - 8, 2, 8, woodLo);
  px(ctx, x + 18, base - 8, 2, 8, woodLo);
  px(ctx, x - 23, base - 10, 13, 2, wood);
  px(ctx, x + 10, base - 10, 13, 2, wood);
  px(ctx, x - 23, base - 10, 13, 1, "#d6a86e");
  px(ctx, x + 10, base - 10, 13, 1, "#d6a86e");
  // Table top.
  px(ctx, x - 17, base - 15, 34, 3, wood);
  px(ctx, x - 17, base - 15, 34, 1, "#d6a86e");
  px(ctx, x - 17, base - 13, 34, 1, woodLo);
  // Picnic basket + two cups on the table.
  px(ctx, x - 11, base - 20, 7, 5, "#d6a86e");
  px(ctx, x - 11, base - 19, 7, 1, "#8a6243");
  px(ctx, x - 9, base - 21, 3, 1, "#8a6243");
  px(ctx, x + 3, base - 20, 5, 5, "#f4f8fa");
  px(ctx, x + 3, base - 19, 5, 2, cloth);
  // Striped parasol rising from the table centre.
  px(ctx, x, base - 44, 2, 30, "#e6dcc8");
  px(ctx, x - 20, base - 48, 42, 5, cloth);
  px(ctx, x - 16, base - 51, 34, 3, cloth);
  px(ctx, x - 10, base - 53, 22, 2, cloth);
  for (let i = -18; i < 20; i += 10) {
    px(ctx, x + i, base - 48, 5, 5, "#f6f1e6");
    px(ctx, x + i + 3, base - 51, 4, 3, "#f6f1e6");
  }
  px(ctx, x - 1, base - 56, 4, 3, "#f6c85f");
  px(ctx, x - 20, base - 43, 42, 1, "rgba(20,30,44,0.3)");
}

function drawSailTrailer(ctx: Ctx, x: number, base: number, variant: number): void {
  const trim = variant % 2 === 0 ? "#3fb6c9" : "#e0564b";
  // Trailer wheels + frame.
  pixelCircle(ctx, x - 8, base - 5, 5, "#1c2735");
  pixelCircle(ctx, x - 8, base - 5, 3, "#8fa0b3");
  px(ctx, x - 9, base - 6, 2, 2, "#1c2735");
  pixelCircle(ctx, x + 8, base - 5, 5, "#1c2735");
  pixelCircle(ctx, x + 8, base - 5, 3, "#8fa0b3");
  px(ctx, x + 7, base - 6, 2, 2, "#1c2735");
  px(ctx, x - 18, base - 12, 34, 2, "#54677a");
  px(ctx, x - 18, base - 12, 34, 1, "#8296a8");
  px(ctx, x - 20, base - 10, 2, 5, "#54677a");
  px(ctx, x + 14, base - 9, 6, 2, "#54677a");
  px(ctx, x - 13, base - 17, 26, 3, "#6c8194");
  // Hull with bright stripe + keel.
  px(ctx, x - 17, base - 26, 36, 4, "#f1f4f6");
  px(ctx, x - 20, base - 28, 4, 4, "#f1f4f6");
  px(ctx, x + 17, base - 25, 3, 3, "#dbe4ea");
  px(ctx, x - 17, base - 22, 36, 3, "#f1f4f6");
  px(ctx, x - 15, base - 23, 32, 2, trim);
  px(ctx, x - 13, base - 19, 28, 2, "#c3cfd8");
  px(ctx, x - 9, base - 17, 20, 1, "#9fb0bd");
  // Cabin.
  px(ctx, x - 7, base - 31, 16, 5, "#e3ebf0");
  px(ctx, x - 5, base - 29, 5, 2, "#2f5f8f");
  px(ctx, x + 2, base - 29, 5, 2, "#2f5f8f");
  // Boom, mast, sails (stepped triangles), then mast highlight + pennant.
  px(ctx, x - 7, base - 34, 22, 2, "#c3cfd8");
  for (let r = 0; r < 21; r++) {
    const w = Math.round((r + 1) * 0.68);
    px(ctx, x + 1, base - 54 + r, w, 1, r % 4 === 0 ? "#e3edf4" : "#f7fafc");
    if (r > 6) px(ctx, x + 1, base - 54 + r, 1, 1, "#cfdbe5");
  }
  for (let r = 0; r < 17; r++) {
    const w = Math.round((r + 1) * 0.5);
    px(ctx, x - 1 - w, base - 50 + r, w, 1, r % 4 === 0 ? "#d6e2ec" : "#eaf1f6");
  }
  px(ctx, x - 1, base - 56, 2, 32, "#e8eef3");
  px(ctx, x - 1, base - 56, 1, 32, "#b9c8d4");
  px(ctx, x + 1, base - 58, 6, 3, trim);
  px(ctx, x + 1, base - 55, 4, 1, trim);
}

const VANCOUVER_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "totem-pole",
    weights: [9, 6, 8, 5, 7],
    draw: (ctx, x, base, variant) => drawTotem(ctx, x, base, variant),
  },
  {
    id: "inukshuk",
    weights: [9, 5, 7, 6, 7],
    draw: (ctx, x, base) => drawInukshuk(ctx, x, base),
  },
  {
    id: "seawall-lamp",
    weights: [11, 12, 9, 10, 10],
    draw: (ctx, x, base, variant) => drawSeawallLamp(ctx, x, base, variant),
  },
  {
    id: "arbutus-tree",
    weights: [12, 10, 15, 9, 12],
    draw: (ctx, x, base, variant) => drawArbutus(ctx, x, base, variant),
  },
  {
    id: "cedar-tree",
    weights: [8, 12, 9, 11, 10],
    draw: (ctx, x, base, variant) => drawCedar(ctx, x, base, variant),
  },
  {
    id: "coffee-cart",
    weights: [10, 7, 10, 11, 9],
    draw: (ctx, x, base, variant) => drawCoffeeCart(ctx, x, base, variant),
  },
  {
    id: "bench-rack",
    weights: [10, 7, 11, 9, 9],
    draw: (ctx, x, base, variant) => drawBenchRack(ctx, x, base, variant),
  },
  {
    id: "kayak-rack",
    weights: [10, 4, 5, 5, 6],
    draw: (ctx, x, base, variant) => drawKayakRack(ctx, x, base, variant),
  },
  {
    id: "park-sign",
    weights: [7, 9, 9, 11, 9],
    draw: (ctx, x, base) => drawParkSign(ctx, x, base),
  },
  {
    id: "driftwood",
    weights: [8, 5, 3, 4, 5],
    draw: (ctx, x, base, variant) => drawDriftwood(ctx, x, base, variant),
  },
  {
    id: "picnic-table",
    weights: [6, 4, 11, 7, 7],
    draw: (ctx, x, base, variant) => drawPicnicTable(ctx, x, base, variant),
  },
  {
    id: "sail-trailer",
    weights: [4, 9, 3, 6, 5],
    draw: (ctx, x, base, variant) => drawSailTrailer(ctx, x, base, variant),
  },
];

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    // Seawall grass tuft.
    px(ctx, x, topY - 3, 1, 3, "#4f9a78");
    px(ctx, x + 2, topY - 2, 1, 2, "#6fbd96");
    px(ctx, x + 4, topY - 4, 1, 4, "#4f9a78");
  } else if (variant === 1) {
    // Sea pebbles.
    px(ctx, x, topY - 1, 3, 1, "#b8c6d2");
    px(ctx, x + 4, topY - 2, 2, 2, "#8fa3b5");
  } else if (variant === 2) {
    // Tiny coastal wildflower.
    px(ctx, x, topY - 2, 1, 2, "#3f8f7a");
    px(ctx, x + 1, topY - 4, 1, 2, "#f6c85f");
    px(ctx, x + 3, topY - 2, 1, 2, "#3f8f7a");
  } else {
    // Driftwood chip + shell.
    px(ctx, x, topY - 1, 4, 1, "#d6c7ab");
    px(ctx, x + 2, topY - 2, 2, 1, "#f4ede0");
  }
}

export const VANCOUVER_BIOME: Biome = {
  id: "vancouver",
  name: "Vancouver",
  sky: ["#1f5fa8", "#2f7cc4", "#4f9dd8", "#7fc0e6", "#b4dcef", "#d9eef5"],
  sun: "#fff6cf",
  sunX: 392,
  sunY: 34,
  sunR: 12,
  stars: false,
  far1: "#6f97bc",
  far2: "#274e6e",
  sea: "#1f7199",
  seaHi: "#5fc4d4",
  groundTop: "#d6b27a",
  groundBody: "#1f3348",
  groundEdge: "#b98a56",
  pathDot: "#f4e2ad",
  verge: "#17304a",
  accent: "#3fb6c9",
  warm: "#f6c85f",
  coral: "#ef7a6b",
  cloudTint: "rgba(240, 248, 255, 0.62)",
  stampArt: [
    "......y.",
    "...ww...",
    "..wwww..",
    ".wwwwww.",
    "wwwwwwww",
    "........",
    ".t.t.t.t",
    "t.t.t.t.",
  ],
  stampColors: { y: "#f6c85f", w: "#dfeaf4", t: "#3fb6c9" },
  propSpacing: 206,
  streetSign: {
    board: "#1f6b55",
    edge: "#f4f8f2",
    text: "#f7faf5",
    post: "#1f2d38",
  },
  elements: VANCOUVER_ELEMENTS,
  drawFar,
  drawVerge,
};
