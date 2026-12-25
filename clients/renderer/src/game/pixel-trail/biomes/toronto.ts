import { drawBirdFlock, drawBuildingLayer, drawPixelWord } from "./kit";
import { hash, line, pixelCircle, px, wrapMod } from "../pixel";
import type { Biome, BiomeElement, Ctx } from "../types";

// Toronto lakefront — golden morning light over Lake Ontario. A hazy blue
// skyline, the CN Tower and Rogers Centre dome on the shore, low Toronto
// Islands trees, lake glints and the island ferry. Roadside props lean into
// TTC red, brick, cream trim, park lamps and maple leaves.

const WATER_Y = 86;
// Shared horizon for the far-shore landmark station (tower + dome).
const STATION_PARALLAX = 0.036;
const STATION_SPACING = 760;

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

// Tiny 5x5 block maple leaf used as a red accent on signs and plaques.
function drawLeaf(ctx: Ctx, lx: number, ly: number, color: string): void {
  const rows = ["..#..", "#####", ".###.", "..#..", "..#.."];
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < 5; c++) {
      if (rows[r][c] === "#") px(ctx, lx + c, ly + r, 1, 1, color);
    }
  }
}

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

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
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

// ---- Roadside elements -----------------------------------------------------

function drawTorontoSign(ctx: Ctx, x: number, base: number): void {
  // Stand: feet, legs, cross-brace and beam.
  px(ctx, x - 32, base - 2, 12, 2, "#16212e");
  px(ctx, x + 20, base - 2, 12, 2, "#16212e");
  px(ctx, x - 28, base - 24, 4, 22, "#33465c");
  px(ctx, x - 28, base - 24, 1, 22, "#5c738c");
  px(ctx, x + 24, base - 24, 4, 22, "#33465c");
  px(ctx, x + 24, base - 24, 1, 22, "#5c738c");
  px(ctx, x - 24, base - 12, 48, 2, "#2a3a4d");
  px(ctx, x - 31, base - 29, 62, 5, "#3b4f66");
  px(ctx, x - 31, base - 29, 62, 1, "#6f87a1");
  // Board frame + lake-teal field.
  px(ctx, x - 37, base - 50, 74, 21, "#0f2433");
  px(ctx, x - 36, base - 49, 72, 19, "#1f576b");
  px(ctx, x - 36, base - 49, 72, 1, "#3a7d92");
  px(ctx, x - 36, base - 33, 72, 2, "#174357");
  // White block letters with a red drop shadow.
  drawPixelWord(ctx, "TORONTO", x, base - 45, 2, "#f7faf5", "#e0564b");
  // Red maple crests on the top corners.
  drawLeaf(ctx, x - 36, base - 55, "#e0564b");
  drawLeaf(ctx, x + 32, base - 55, "#e0564b");
  px(ctx, x - 34, base - 50, 2, 1, "#e0564b");
  px(ctx, x + 34, base - 50, 2, 1, "#e0564b");
}

function drawStreetcar(ctx: Ctx, x: number, base: number, variant: number): void {
  const shiftLit = variant % 2;
  // Pantograph reaching up to the overhead contact bar.
  px(ctx, x - 8, base - 60, 16, 2, "#2f3e52");
  line(ctx, x - 7, base - 58, x - 2, base - 49, "#2f3e52");
  line(ctx, x + 7, base - 58, x + 2, base - 49, "#2f3e52");
  px(ctx, x - 1, base - 49, 2, 5, "#2f3e52");
  px(ctx, x - 6, base - 56, 12, 1, "#4a5d75");
  // Bogies + wheels.
  px(ctx, x - 23, base - 7, 46, 2, "#26313f");
  for (const wx of [x - 19, x - 11, x + 11, x + 19]) {
    pixelCircle(ctx, wx, base - 4, 4, "#18212d");
    px(ctx, wx - 1, base - 5, 2, 2, "#7d8ea3");
  }
  // Roof + cream window band.
  px(ctx, x - 27, base - 45, 54, 4, "#a9b6c4");
  px(ctx, x - 25, base - 48, 50, 3, "#c5cfda");
  px(ctx, x - 25, base - 48, 50, 1, "#e3ebf2");
  px(ctx, x - 20, base - 50, 12, 2, "#93a2b3");
  px(ctx, x + 8, base - 50, 10, 2, "#93a2b3");
  px(ctx, x - 30, base - 41, 60, 18, "#f4efe4");
  px(ctx, x - 30, base - 41, 60, 2, "#dcd4c4");
  // Red TTC lower body with belt line + skirt shadow.
  px(ctx, x - 30, base - 24, 60, 20, "#e0564b");
  px(ctx, x - 30, base - 24, 60, 2, "#f47a6b");
  px(ctx, x - 30, base - 24, 60, 1, "#f8f2e7");
  px(ctx, x - 30, base - 10, 60, 3, "#b9433c");
  px(ctx, x - 28, base - 7, 56, 2, "#26313f");
  // Windows with a few warm-lit panes.
  for (let i = 0; i < 6; i++) {
    const wx = x - 27 + i * 9;
    px(ctx, wx, base - 38, 7, 12, "#243a4d");
    const lit = (i + shiftLit) % 3 === 1;
    px(ctx, wx + 1, base - 37, 5, 10, lit ? "#f6d38c" : "#3d627c");
    px(ctx, wx + 1, base - 37, 5, 2, lit ? "#ffe9b3" : "#6f9cba");
    if (i === 2 || i === 5) px(ctx, wx + 4, base - 37, 1, 10, "#243a4d");
  }
  // Folding door seam.
  px(ctx, x - 2, base - 38, 1, 24, "#243a4d");
  px(ctx, x - 12, base - 38, 1, 12, "#243a4d");
  // Destination sign.
  px(ctx, x - 24, base - 45, 20, 3, "#16273a");
  px(ctx, x - 22, base - 44, 3, 1, "#f6c85f");
  px(ctx, x - 18, base - 44, 5, 1, "#f6c85f");
  px(ctx, x - 12, base - 44, 2, 1, "#f6c85f");
  // Headlight, tail light and TTC crest.
  px(ctx, x - 30, base - 17, 3, 3, "#fff0b8");
  px(ctx, x + 28, base - 17, 2, 3, "#ffd0c8");
  px(ctx, x + 12, base - 37, 4, 4, "#e0564b");
  px(ctx, x + 13, base - 36, 2, 2, "#f8f2e7");
  px(ctx, x - 7, base - 8, 14, 1, "#8a2f2b");
}

function drawMapleTree(ctx: Ctx, x: number, base: number, variant: number): void {
  const palettes = [
    ["#7f2f2c", "#a83a35", "#d94b3f", "#ef6d5a"], // red
    ["#8f4322", "#bf5a2c", "#e8863f", "#f6a94f"], // orange
    ["#2a4d43", "#35604f", "#4d876c", "#74b08e"], // green
    ["#8a6322", "#b5822c", "#e3b04b", "#f6d06a"], // gold
  ];
  const [deep, dark, mid, light] = palettes[wrapMod(variant, 4)];
  // Flared roots, trunk and forked branches reaching into the crown.
  px(ctx, x - 7, base - 3, 5, 3, "#4a3327");
  px(ctx, x + 2, base - 3, 5, 3, "#4a3327");
  px(ctx, x - 3, base - 26, 6, 26, "#5e4131");
  px(ctx, x - 3, base - 26, 2, 24, "#77533c");
  px(ctx, x + 1, base - 26, 2, 24, "#4a3327");
  px(ctx, x - 14, base - 27, 8, 3, "#5e4131");
  px(ctx, x - 15, base - 31, 3, 5, "#5e4131");
  px(ctx, x + 5, base - 29, 9, 3, "#5e4131");
  px(ctx, x + 11, base - 34, 3, 6, "#5e4131");
  // Continuous crown: every tier overlaps the one below it.
  pixelCircle(ctx, x - 9, base - 34, 10, deep);
  pixelCircle(ctx, x + 9, base - 34, 10, deep);
  pixelCircle(ctx, x, base - 34, 11, dark);
  pixelCircle(ctx, x - 8, base - 38, 10, dark);
  pixelCircle(ctx, x + 8, base - 38, 10, dark);
  pixelCircle(ctx, x, base - 44, 12, mid);
  pixelCircle(ctx, x - 11, base - 43, 7, mid);
  pixelCircle(ctx, x + 11, base - 43, 7, mid);
  pixelCircle(ctx, x - 5, base - 50, 8, mid);
  pixelCircle(ctx, x + 6, base - 49, 8, mid);
  pixelCircle(ctx, x, base - 52, 8, light);
  pixelCircle(ctx, x - 8, base - 50, 5, light);
  pixelCircle(ctx, x + 7, base - 51, 4, light);
  // Leaf flecks + a few fallen leaves around the roots.
  px(ctx, x - 14, base - 36, 2, 2, light);
  px(ctx, x + 12, base - 37, 2, 2, mid);
  px(ctx, x + 4, base - 42, 2, 2, light);
  px(ctx, x - 12, base - 2, 2, 1, mid);
  px(ctx, x + 8, base - 1, 2, 1, mid);
  px(ctx, x + 14, base - 3, 1, 1, light);
}

function drawBrickRowhouse(ctx: Ctx, x: number, base: number, variant: number): void {
  const bricks = [
    ["#9a4f40", "#824132", "#ad5d4b"],
    ["#b07a58", "#956447", "#c48f6a"],
    ["#8e4a3e", "#773c32", "#a35a4b"],
    ["#a8634c", "#8c503d", "#bb755c"],
  ];
  const [wall, shade, lightBrick] = bricks[wrapMod(variant, 4)];
  const roof = variant % 2 === 0 ? "#3d4c60" : "#4a4358";
  const roofHi = variant % 2 === 0 ? "#556880" : "#665d78";
  const trim = "#ece2cf";
  // Brick wall + stone foundation.
  px(ctx, x - 21, base - 50, 42, 47, wall);
  px(ctx, x - 21, base - 50, 42, 2, shade);
  px(ctx, x + 14, base - 50, 7, 47, shade);
  for (let y = base - 44; y < base - 6; y += 6) px(ctx, x - 21, y, 42, 1, shade);
  for (let i = 0; i < 5; i++) px(ctx, x - 16 + i * 8, base - 38 - (i % 2) * 6, 4, 1, lightBrick);
  px(ctx, x - 22, base - 5, 44, 5, "#7e7166");
  px(ctx, x - 22, base - 5, 44, 1, "#9c8f82");
  // Stepped gable roof (rows overlap the wall top).
  for (let row = 0; row < 17; row++) {
    const half = Math.round(((row + 1) * 24) / 17);
    const y = base - 67 + row;
    px(ctx, x - half, y, half * 2 + 1, 1, roof);
    px(ctx, x - half, y, 1, 1, roofHi);
    px(ctx, x + half, y, 1, 1, roofHi);
  }
  px(ctx, x - 1, base - 68, 3, 1, roofHi);
  // Round attic window.
  pixelCircle(ctx, x, base - 57, 4, trim);
  pixelCircle(ctx, x, base - 57, 3, "#2c4054");
  px(ctx, x - 1, base - 59, 2, 2, "#f6d38c");
  px(ctx, x, base - 57, 1, 3, trim);
  // Cornice + dentils.
  px(ctx, x - 24, base - 52, 48, 3, trim);
  px(ctx, x - 24, base - 49, 48, 1, shade);
  for (let dx = -22; dx < 22; dx += 6) px(ctx, x + dx, base - 49, 3, 2, trim);
  // Bay window with its own cap and skirt.
  px(ctx, x - 19, base - 42, 16, 28, trim);
  px(ctx, x - 18, base - 41, 14, 9, "#2a3f53");
  px(ctx, x - 17, base - 40, 5, 7, "#7ea8c6");
  px(ctx, x - 10, base - 40, 5, 7, variant % 2 === 0 ? "#f6d38c" : "#8fb7d2");
  px(ctx, x - 18, base - 30, 14, 9, "#2a3f53");
  px(ctx, x - 17, base - 29, 5, 7, "#6f97b5");
  px(ctx, x - 10, base - 29, 5, 7, "#f6d38c");
  px(ctx, x - 21, base - 45, 20, 3, roof);
  px(ctx, x - 21, base - 45, 20, 1, roofHi);
  px(ctx, x - 22, base - 15, 22, 2, trim);
  // Sash window on the right with a flower box.
  px(ctx, x + 3, base - 42, 12, 17, trim);
  px(ctx, x + 4, base - 41, 10, 7, "#2a3f53");
  px(ctx, x + 5, base - 40, 8, 5, "#84aecb");
  px(ctx, x + 4, base - 32, 10, 6, "#2a3f53");
  px(ctx, x + 5, base - 31, 8, 4, "#f6d38c");
  px(ctx, x + 3, base - 25, 12, 2, trim);
  px(ctx, x + 2, base - 23, 14, 3, "#3f6f63");
  px(ctx, x + 4, base - 25, 2, 2, "#e0564b");
  px(ctx, x + 8, base - 25, 2, 2, "#f6c85f");
  px(ctx, x + 11, base - 24, 2, 2, "#f1e4cf");
  // Door with transom window + stone stoop.
  px(ctx, x + 4, base - 23, 11, 18, trim);
  px(ctx, x + 5, base - 22, 9, 17, "#263648");
  px(ctx, x + 6, base - 21, 7, 5, "#f6d38c");
  px(ctx, x + 10, base - 13, 2, 2, "#f6c85f");
  px(ctx, x + 3, base - 5, 13, 2, "#c7b8a2");
  px(ctx, x + 1, base - 3, 17, 3, "#b3a490");
  px(ctx, x + 1, base - 3, 17, 1, "#d6c9b4");
}

function drawLakeCafe(ctx: Ctx, x: number, base: number, variant: number): void {
  const lightWall = variant % 2 === 0;
  const wall = lightWall ? "#efe4cf" : "#c3d9de";
  const wallShade = lightWall ? "#d6c8ae" : "#a4c0c8";
  const trim = "#2f5d73";
  const awning = variant % 3 === 0 ? "#e0564b" : variant % 3 === 1 ? "#2f8f9a" : "#e8833f";
  // Clapboard body + foundation.
  px(ctx, x - 21, base - 38, 42, 38, wall);
  px(ctx, x - 21, base - 38, 42, 2, wallShade);
  for (let y = base - 33; y < base - 4; y += 5) px(ctx, x - 21, y, 42, 1, wallShade);
  px(ctx, x + 16, base - 38, 5, 38, wallShade);
  px(ctx, x - 22, base - 4, 44, 4, "#8c8175");
  // Rooftop sign board with pixel "CAFE" lettering, then the parapet.
  px(ctx, x - 16, base - 50, 32, 11, "#1d3346");
  px(ctx, x - 16, base - 50, 32, 1, "#3b5a70");
  drawPixelWord(ctx, "CAFE", x, base - 48, 1, "#f6c85f");
  px(ctx, x - 17, base - 39, 34, 3, trim);
  px(ctx, x - 17, base - 39, 34, 1, "#4a819a");
  // Striped awning with a scalloped valance.
  px(ctx, x - 25, base - 32, 50, 3, awning);
  px(ctx, x - 24, base - 29, 48, 3, awning);
  for (let i = -22; i < 24; i += 9) {
    px(ctx, x + i, base - 32, 4, 3, "#f6f1e6");
    px(ctx, x + i - 1, base - 29, 4, 3, "#f6f1e6");
    px(ctx, x + i - 1, base - 26, 4, 1, "#f6f1e6");
  }
  px(ctx, x - 24, base - 25, 48, 1, "rgba(20,35,50,0.3)");
  // Warm picture window with a coffee cup silhouette.
  px(ctx, x - 18, base - 23, 23, 15, "#22384b");
  px(ctx, x - 17, base - 22, 21, 13, "#f6d38c");
  px(ctx, x - 17, base - 22, 21, 3, "#ffe7a8");
  px(ctx, x - 7, base - 22, 1, 13, "#22384b");
  px(ctx, x - 17, base - 9, 21, 1, "#22384b");
  px(ctx, x - 14, base - 14, 6, 4, "#6b452d");
  px(ctx, x - 13, base - 13, 4, 2, "#f4efe2");
  px(ctx, x - 8, base - 13, 1, 2, "#6b452d");
  px(ctx, x + 1, base - 17, 2, 2, "#6b452d");
  // Door on the right.
  px(ctx, x + 8, base - 23, 11, 23, "#22384b");
  px(ctx, x + 9, base - 22, 9, 22, trim);
  px(ctx, x + 11, base - 19, 5, 7, "#f6d38c");
  px(ctx, x + 14, base - 10, 2, 2, "#f6c85f");
  // A-frame menu board by the door.
  px(ctx, x - 25, base - 12, 9, 12, "#2a3a4c");
  px(ctx, x - 24, base - 11, 7, 10, "#3c5168");
  px(ctx, x - 23, base - 10, 5, 1, "#f1e4cf");
  px(ctx, x - 23, base - 8, 5, 1, "#f6c85f");
  px(ctx, x - 23, base - 6, 4, 1, "#f1e4cf");
  // Steam curls rising from the rooftop kitchen vent.
  px(ctx, x + 11, base - 53, 2, 3, "rgba(250,246,238,0.45)");
  px(ctx, x + 13, base - 58, 2, 4, "rgba(250,246,238,0.3)");
}

function drawFlowerLamp(ctx: Ctx, x: number, base: number): void {
  // Cast-iron base + pole.
  px(ctx, x - 4, base - 4, 9, 4, "#182433");
  px(ctx, x - 3, base - 9, 7, 5, "#22344a");
  px(ctx, x - 1, base - 48, 3, 40, "#22344a");
  px(ctx, x - 1, base - 48, 1, 39, "#3d5670");
  px(ctx, x - 3, base - 30, 7, 2, "#1a2a3c");
  // Curved arm to the right + lantern with a soft warm halo.
  px(ctx, x + 1, base - 48, 10, 2, "#22344a");
  px(ctx, x + 9, base - 48, 2, 5, "#22344a");
  ctx.save();
  ctx.globalAlpha = 0.18;
  px(ctx, x + 5, base - 44, 15, 14, "#ffe7a3");
  ctx.restore();
  px(ctx, x + 8, base - 43, 8, 2, "#182433");
  px(ctx, x + 9, base - 41, 6, 6, "#ffe7a3");
  px(ctx, x + 10, base - 40, 2, 3, "#fff7d6");
  px(ctx, x + 8, base - 35, 8, 1, "#182433");
  px(ctx, x + 11, base - 34, 2, 2, "#182433");
  // Hanging flower basket suspended from the arm.
  px(ctx, x + 3, base - 47, 1, 5, "#3d5670");
  pixelCircle(ctx, x + 3, base - 42, 5, "#3f7a5c");
  pixelCircle(ctx, x + 3, base - 45, 4, "#57967a");
  px(ctx, x - 1, base - 45, 2, 2, "#e0564b");
  px(ctx, x + 3, base - 49, 2, 2, "#f6c85f");
  px(ctx, x + 6, base - 45, 2, 2, "#f1e4cf");
  px(ctx, x, base - 41, 2, 2, "#f6c85f");
  px(ctx, x + 5, base - 41, 2, 2, "#e8695c");
  px(ctx, x, base - 38, 7, 2, "#7a4a35");
  px(ctx, x + 1, base - 35, 1, 3, "#3f7a5c");
  px(ctx, x + 5, base - 35, 1, 4, "#57967a");
}

function drawBenchBikes(ctx: Ctx, x: number, base: number, variant: number): void {
  // Lakefront bench (left): slatted back, seat, iron frame.
  px(ctx, x - 22, base - 20, 26, 2, "#8a6243");
  px(ctx, x - 22, base - 17, 26, 2, "#7a563b");
  px(ctx, x - 24, base - 11, 28, 2, "#a5794f");
  px(ctx, x - 24, base - 11, 28, 1, "#c29467");
  px(ctx, x - 22, base - 9, 2, 9, "#1f2f42");
  px(ctx, x - 4, base - 9, 2, 9, "#1f2f42");
  px(ctx, x - 22, base - 15, 2, 4, "#1f2f42");
  px(ctx, x - 22, base - 14, 6, 2, "#1f2f42");
  px(ctx, x - 1, base - 15, 2, 4, "#1f2f42");
  px(ctx, x - 7, base - 14, 6, 2, "#1f2f42");
  // Bike rack hoops (right).
  px(ctx, x + 4, base - 12, 2, 12, "#8b98a8");
  px(ctx, x + 24, base - 12, 2, 12, "#8b98a8");
  px(ctx, x + 4, base - 13, 22, 2, "#8b98a8");
  px(ctx, x + 4, base - 13, 22, 1, "#c2ccd8");
  // Parked bicycle leaning on the rack.
  const frame = variant % 2 === 0 ? "#3fb6c9" : "#e0564b";
  pixelCircle(ctx, x + 9, base - 5, 5, "#19222e");
  pixelCircle(ctx, x + 9, base - 5, 3, "#7f93a8");
  px(ctx, x + 8, base - 6, 2, 2, "#19222e");
  pixelCircle(ctx, x + 20, base - 5, 5, "#19222e");
  pixelCircle(ctx, x + 20, base - 5, 3, "#7f93a8");
  px(ctx, x + 19, base - 6, 2, 2, "#19222e");
  line(ctx, x + 9, base - 5, x + 13, base - 14, frame, 2);
  line(ctx, x + 13, base - 14, x + 20, base - 14, frame, 2);
  line(ctx, x + 20, base - 14, x + 20, base - 5, frame, 2);
  line(ctx, x + 13, base - 14, x + 16, base - 5, frame, 2);
  line(ctx, x + 16, base - 5, x + 9, base - 5, frame, 1);
  px(ctx, x + 11, base - 17, 6, 2, "#22303f");
  px(ctx, x + 19, base - 18, 6, 2, "#22303f");
  px(ctx, x + 19, base - 17, 2, 4, "#22303f");
}

function drawNewsstand(ctx: Ctx, x: number, base: number): void {
  // Feet.
  px(ctx, x - 17, base - 3, 4, 3, "#182434");
  px(ctx, x + 13, base - 3, 4, 3, "#182434");
  // Kiosk body.
  px(ctx, x - 19, base - 30, 38, 27, "#2f5d73");
  px(ctx, x - 19, base - 30, 38, 2, "#487f96");
  px(ctx, x + 15, base - 30, 4, 27, "#24495c");
  // Magazine display opening, two shelves of colourful covers.
  px(ctx, x - 16, base - 27, 32, 12, "#152838");
  const covers = ["#e0564b", "#f6c85f", "#f1ece1", "#5db7c9", "#e8833f"];
  for (let col = 0; col < 8; col++) {
    const c = covers[wrapMod(col + 1, 5)];
    px(ctx, x - 15 + col * 4, base - 26, 3, 5, c);
    px(ctx, x - 15 + col * 4, base - 26, 3, 1, "rgba(255,255,255,0.35)");
    px(ctx, x - 15 + col * 4, base - 20, 3, 4, col % 2 === 0 ? "#f1ece1" : "#e0564b");
    px(ctx, x - 15 + col * 4, base - 20, 3, 1, "#f6c85f");
  }
  // Counter with folded newspapers.
  px(ctx, x - 21, base - 15, 42, 3, "#e6dcc8");
  px(ctx, x - 21, base - 12, 42, 1, "#1d3a4c");
  px(ctx, x - 17, base - 15, 11, 2, "#f7f4ec");
  px(ctx, x - 17, base - 14, 11, 1, "#b9b3a6");
  px(ctx, x - 2, base - 15, 9, 2, "#f6c85f");
  px(ctx, x + 10, base - 15, 8, 2, "#e0564b");
  px(ctx, x - 19, base - 10, 38, 7, "#24495c");
  px(ctx, x - 12, base - 9, 10, 5, "#f6d38c");
  px(ctx, x + 3, base - 9, 10, 5, "#f6d38c");
  // Striped canopy.
  px(ctx, x - 22, base - 35, 44, 3, "#e0564b");
  px(ctx, x - 24, base - 32, 48, 3, "#e0564b");
  for (let i = -23; i < 24; i += 8) {
    px(ctx, x + i, base - 35, 4, 3, "#f6f1e6");
    px(ctx, x + i - 1, base - 32, 4, 3, "#f6f1e6");
  }
  px(ctx, x - 24, base - 29, 48, 1, "rgba(20,30,44,0.35)");
  // Rooftop "NEWS" board.
  px(ctx, x - 17, base - 45, 34, 11, "#182d3f");
  px(ctx, x - 16, base - 44, 32, 9, "#f3ead6");
  drawPixelWord(ctx, "NEWS", x, base - 42, 1, "#1d3346");
}

function drawFerryDock(ctx: Ctx, x: number, base: number, variant: number): void {
  if (variant % 2 === 1) {
    // Canoe rack: two posts, rails and two bright canoes resting on top.
    px(ctx, x - 16, base - 36, 4, 36, "#5b4030");
    px(ctx, x - 16, base - 36, 1, 36, "#7d5a43");
    px(ctx, x + 12, base - 36, 4, 36, "#5b4030");
    px(ctx, x + 12, base - 36, 1, 36, "#7d5a43");
    px(ctx, x - 19, base - 26, 38, 2, "#7d5a43");
    px(ctx, x - 19, base - 12, 38, 2, "#6b4a35");
    px(ctx, x - 21, base - 3, 7, 3, "#4a3327");
    px(ctx, x + 14, base - 3, 7, 3, "#4a3327");
    // Lower canoe (teal).
    px(ctx, x - 21, base - 19, 42, 6, "#2f8f9a");
    px(ctx, x - 23, base - 18, 2, 3, "#2f8f9a");
    px(ctx, x + 21, base - 18, 2, 3, "#2f8f9a");
    px(ctx, x - 19, base - 19, 38, 1, "#6fc4cc");
    px(ctx, x - 19, base - 14, 38, 1, "#1f6a74");
    px(ctx, x - 6, base - 18, 12, 3, "#164e57");
    // Upper canoe (red) on the top rail.
    px(ctx, x - 22, base - 34, 44, 6, "#e0564b");
    px(ctx, x - 24, base - 33, 2, 3, "#e0564b");
    px(ctx, x + 22, base - 33, 2, 3, "#e0564b");
    px(ctx, x - 20, base - 34, 40, 1, "#f58a7b");
    px(ctx, x - 20, base - 29, 40, 1, "#a83a35");
    px(ctx, x - 7, base - 33, 13, 3, "#7c2a27");
    px(ctx, x - 1, base - 33, 2, 4, "#f1e4cf");
    return;
  }
  // Dock posts, cross beam and a hanging life ring.
  px(ctx, x + 6, base - 32, 5, 32, "#5b4030");
  px(ctx, x + 6, base - 32, 1, 32, "#7a563d");
  px(ctx, x + 4, base - 35, 8, 3, "#4d3426");
  px(ctx, x - 8, base - 40, 6, 40, "#6b4a35");
  px(ctx, x - 8, base - 40, 2, 40, "#8a6549");
  px(ctx, x - 7, base - 42, 4, 2, "#4d3426");
  px(ctx, x - 12, base - 31, 30, 4, "#7d5a43");
  px(ctx, x - 12, base - 31, 30, 1, "#9c7656");
  px(ctx, x - 12, base - 28, 30, 1, "#4d3426");
  const cx = x - 5;
  const cy = base - 17;
  pixelCircle(ctx, cx, cy, 10, "#b9433c");
  pixelCircle(ctx, cx, cy, 9, "#e0564b");
  pixelCircle(ctx, cx, cy, 4, "#3f2c22");
  pixelCircle(ctx, cx, cy, 3, "#6b4a35");
  px(ctx, cx - 2, cy - 8, 4, 3, "#f6f1e6");
  px(ctx, cx - 2, cy + 6, 4, 3, "#f6f1e6");
  px(ctx, cx - 8, cy - 2, 3, 4, "#f6f1e6");
  px(ctx, cx + 6, cy - 2, 3, 4, "#f6f1e6");
  px(ctx, cx - 2, cy - 8, 4, 1, "#cfd8e0");
  // Coiled rope at the foot of the rear post.
  px(ctx, x + 3, base - 2, 11, 2, "#a37c4a");
  px(ctx, x + 2, base - 5, 12, 3, "#c9a36b");
  px(ctx, x + 4, base - 8, 10, 3, "#b88f58");
  px(ctx, x + 5, base - 9, 8, 1, "#d9b77f");
}

function drawFlatiron(ctx: Ctx, x: number, base: number, variant: number): void {
  const brick = variant % 2 === 0 ? "#a04c3e" : "#94503f";
  const brickHi = variant % 2 === 0 ? "#b55c4b" : "#a85f4c";
  const brickLo = variant % 2 === 0 ? "#843a30" : "#7a3f32";
  const height = 56;
  const top = base - height;
  // Stepped wedge: narrow prow at the top widening to the full base.
  for (let row = 0; row < height; row++) {
    const t = row / (height - 1);
    const half = Math.round(5 + t * 17);
    const y = top + row;
    px(ctx, x - half, y, half, 1, brickHi);
    px(ctx, x, y, half, 1, brick);
    px(ctx, x - half, y, 1, 1, brickLo);
    px(ctx, x + half - 1, y, 1, 1, brickLo);
  }
  // Floor bands with windows that shorten as the wedge narrows.
  for (let floor = 0; floor < 6; floor++) {
    const y = top + 9 + floor * 7;
    const t = (y - top) / (height - 1);
    const half = Math.round(5 + t * 17) - 3;
    px(ctx, x - half, y, half * 2, 1, brickLo);
    for (let wx = x - half + 2; wx < x + half - 3; wx += 4) {
      const lit = hash(wx * 1.3 + floor * 7.1) > 0.6;
      px(ctx, wx, y + 2, 2, 4, lit ? "#f6d38c" : "#2f4356");
    }
  }
  // Cornice cap, flagpole and entrance.
  px(ctx, x - 8, top - 3, 16, 4, "#e6dbc4");
  px(ctx, x - 6, top - 5, 12, 2, brickLo);
  px(ctx, x, top - 15, 1, 10, "#33455a");
  px(ctx, x + 1, top - 15, 6, 4, "#e0564b");
  px(ctx, x + 1, top - 11, 4, 1, "#e0564b");
  // Street-level shop windows + arched centre door.
  px(ctx, x - 19, base - 10, 8, 8, "#2f4356");
  px(ctx, x - 18, base - 9, 6, 6, "#f6d38c");
  px(ctx, x + 11, base - 10, 8, 8, "#2f4356");
  px(ctx, x + 12, base - 9, 6, 6, "#7ea8c6");
  px(ctx, x - 5, base - 11, 10, 11, "#24364a");
  px(ctx, x - 4, base - 10, 8, 3, "#f6d38c");
  px(ctx, x - 7, base - 2, 14, 2, "#c7b8a2");
  px(ctx, x - 21, base - 2, 42, 2, "#8a7a6b");
}

function drawPostBox(ctx: Ctx, x: number, base: number, variant: number): void {
  if (variant % 2 === 1) {
    // Hydro power box: grey cabinet, vents and a yellow hazard sticker.
    px(ctx, x - 8, base - 3, 3, 1, "#3f4c5a");
    px(ctx, x + 5, base - 3, 3, 1, "#3f4c5a");
    px(ctx, x - 11, base - 6, 22, 3, "#3f4c5a");
    px(ctx, x - 9, base - 25, 18, 19, "#6f7f8f");
    px(ctx, x - 9, base - 25, 3, 19, "#8ea0b1");
    px(ctx, x + 5, base - 25, 4, 19, "#5a6979");
    px(ctx, x - 11, base - 28, 22, 3, "#4d5b6b");
    px(ctx, x - 11, base - 28, 22, 1, "#7b8b9c");
    px(ctx, x - 7, base - 21, 9, 1, "#3f4c5a");
    px(ctx, x - 7, base - 18, 9, 1, "#3f4c5a");
    px(ctx, x - 7, base - 15, 9, 1, "#3f4c5a");
    px(ctx, x + 1, base - 22, 6, 6, "#f6c85f");
    px(ctx, x + 3, base - 21, 2, 4, "#2a3444");
    px(ctx, x + 2, base - 20, 4, 1, "#2a3444");
    return;
  }
  // Red Canada Post street mailbox.
  px(ctx, x - 6, base - 4, 3, 4, "#2a3444");
  px(ctx, x + 3, base - 4, 3, 4, "#2a3444");
  px(ctx, x - 9, base - 25, 18, 22, "#d6493f");
  px(ctx, x - 9, base - 25, 3, 22, "#ee6c60");
  px(ctx, x + 6, base - 25, 3, 22, "#b33a33");
  px(ctx, x - 8, base - 27, 16, 2, "#e0564b");
  px(ctx, x - 6, base - 29, 12, 2, "#e0564b");
  px(ctx, x - 8, base - 27, 4, 1, "#f58a7b");
  px(ctx, x - 6, base - 22, 12, 2, "#6f2622");
  px(ctx, x - 6, base - 22, 12, 1, "#f3b0a8");
  px(ctx, x - 5, base - 18, 10, 6, "#f4f0e6");
  px(ctx, x - 3, base - 16, 6, 2, "#d6493f");
  px(ctx, x - 1, base - 17, 2, 4, "#d6493f");
  px(ctx, x - 9, base - 5, 18, 2, "#b33a33");
  px(ctx, x - 1, base - 12, 2, 2, "#f6c85f");
}

function drawPicnicTable(ctx: Ctx, x: number, base: number, variant: number): void {
  const wood = variant % 2 === 0 ? "#a5794f" : "#b0895c";
  const woodLo = variant % 2 === 0 ? "#7a563b" : "#86633f";
  // Trestle legs + benches.
  line(ctx, x - 11, base - 12, x - 1, base - 2, woodLo, 2);
  line(ctx, x + 9, base - 12, x - 1, base - 2, woodLo, 2);
  px(ctx, x - 20, base - 8, 2, 8, woodLo);
  px(ctx, x + 18, base - 8, 2, 8, woodLo);
  px(ctx, x - 23, base - 10, 13, 2, wood);
  px(ctx, x + 10, base - 10, 13, 2, wood);
  px(ctx, x - 23, base - 10, 13, 1, "#c99a6b");
  px(ctx, x + 10, base - 10, 13, 1, "#c99a6b");
  // Table top.
  px(ctx, x - 17, base - 15, 34, 3, wood);
  px(ctx, x - 17, base - 15, 34, 1, "#c99a6b");
  px(ctx, x - 17, base - 13, 34, 1, woodLo);
  // Coffee cups + pastry basket on the table.
  px(ctx, x - 10, base - 20, 5, 5, "#f1ece1");
  px(ctx, x - 10, base - 19, 5, 2, "#e0564b");
  px(ctx, x + 3, base - 19, 6, 4, "#b5773a");
  px(ctx, x + 4, base - 20, 4, 1, "#d99a55");
  if (variant % 2 === 0) {
    // Red-and-cream parasol rising from the table centre.
    px(ctx, x, base - 44, 2, 30, "#e6dcc8");
    px(ctx, x - 20, base - 48, 42, 5, "#e0564b");
    px(ctx, x - 16, base - 51, 34, 3, "#e0564b");
    px(ctx, x - 10, base - 53, 22, 2, "#e0564b");
    for (let i = -18; i < 20; i += 10) {
      px(ctx, x + i, base - 48, 5, 5, "#f6f1e6");
      px(ctx, x + i + 3, base - 51, 4, 3, "#f6f1e6");
    }
    px(ctx, x - 1, base - 56, 4, 3, "#f6c85f");
    px(ctx, x - 20, base - 43, 42, 1, "rgba(20,30,44,0.3)");
  }
}

const TORONTO_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "toronto-sign",
    weights: [8, 7, 4, 5, 6],
    draw: (ctx, x, base) => drawTorontoSign(ctx, x, base),
  },
  {
    id: "ttc-streetcar",
    weights: [2, 12, 1, 9, 6],
    draw: (ctx, x, base, variant) => drawStreetcar(ctx, x, base, variant),
  },
  {
    id: "maple-tree",
    weights: [12, 8, 20, 6, 11],
    draw: (ctx, x, base, variant) => drawMapleTree(ctx, x, base, variant),
  },
  {
    id: "brick-rowhouse",
    weights: [8, 12, 3, 16, 10],
    draw: (ctx, x, base, variant) => drawBrickRowhouse(ctx, x, base, variant),
  },
  {
    id: "lakefront-cafe",
    weights: [12, 6, 6, 8, 8],
    draw: (ctx, x, base, variant) => drawLakeCafe(ctx, x, base, variant),
  },
  {
    id: "flower-lamp",
    weights: [10, 9, 9, 8, 9],
    draw: (ctx, x, base) => drawFlowerLamp(ctx, x, base),
  },
  {
    id: "bench-bikes",
    weights: [10, 4, 12, 5, 8],
    draw: (ctx, x, base, variant) => drawBenchBikes(ctx, x, base, variant),
  },
  {
    id: "newsstand",
    weights: [9, 9, 7, 11, 9],
    draw: (ctx, x, base) => drawNewsstand(ctx, x, base),
  },
  {
    id: "ferry-dock",
    weights: [11, 3, 4, 2, 5],
    draw: (ctx, x, base, variant) => drawFerryDock(ctx, x, base, variant),
  },
  {
    id: "flatiron",
    weights: [3, 8, 2, 9, 5],
    draw: (ctx, x, base, variant) => drawFlatiron(ctx, x, base, variant),
  },
  {
    id: "post-box",
    weights: [8, 10, 6, 9, 8],
    draw: (ctx, x, base, variant) => drawPostBox(ctx, x, base, variant),
  },
  {
    id: "picnic-table",
    weights: [7, 4, 14, 5, 7],
    draw: (ctx, x, base, variant) => drawPicnicTable(ctx, x, base, variant),
  },
];

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    // Grass tuft with tiny white trillium blossoms.
    px(ctx, x, topY - 3, 1, 3, "#4f8a6b");
    px(ctx, x + 2, topY - 2, 1, 2, "#6aa886");
    px(ctx, x + 1, topY - 4, 1, 1, "#f7f3e8");
    px(ctx, x + 3, topY - 3, 1, 1, "#f7f3e8");
  } else if (variant === 1) {
    // Clover clump.
    px(ctx, x, topY - 2, 4, 2, "#3f6f63");
    px(ctx, x + 1, topY - 3, 2, 1, "#5b9478");
  } else if (variant === 2) {
    // Fallen maple leaf + red petal.
    px(ctx, x, topY - 1, 2, 1, "#e0564b");
    px(ctx, x + 3, topY - 1, 2, 1, "#f6c85f");
  } else {
    // Lakeside pebble and reed.
    px(ctx, x, topY - 1, 3, 1, "#c9b089");
    px(ctx, x + 5, topY - 3, 1, 3, "#7aa886");
    px(ctx, x + 6, topY - 4, 1, 1, "#a98a5f");
  }
}

export const TORONTO_BIOME: Biome = {
  id: "toronto",
  name: "Toronto",
  sky: ["#34528a", "#5073aa", "#809dc2", "#bcb2b8", "#efbf93", "#fbdcab"],
  sun: "#fff0c8",
  sunX: 388,
  sunY: 40,
  sunR: 13,
  stars: false,
  far1: "#7e98b8",
  far2: "#3a5a7e",
  sea: "#2f7f97",
  seaHi: "#7fc4cf",
  groundTop: "#cf9565",
  groundBody: "#22314a",
  groundEdge: "#b6774c",
  pathDot: "#f6cf8f",
  verge: "#1c2a3f",
  accent: "#e0564b",
  warm: "#f6c85f",
  coral: "#e8695c",
  cloudTint: "rgba(255, 236, 214, 0.6)",
  stampArt: [
    "..ww....",
    "..ww....",
    ".ccbc...",
    "..ww....",
    "..ww....",
    "..ww....",
    "l.ww..r.",
    "llllllll",
  ],
  stampColors: { w: "#e8eef6", c: "#e0564b", b: "#8fd0e3", l: "#4f93a8", r: "#f6c85f" },
  propSpacing: 212,
  streetSign: {
    board: "#1c6b4a",
    edge: "#f4f8f2",
    text: "#f7faf5",
    post: "#202b36",
  },
  elements: TORONTO_ELEMENTS,
  drawFar,
  drawVerge,
};
