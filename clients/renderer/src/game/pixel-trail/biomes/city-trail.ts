import { hash, pixelCircle, px, wrapMod } from "../pixel";
import type { Biome, Ctx } from "../types";

// Basic golden-hour city trail — warm brick, townhouses and a parkway skyline.
// Deliberately no neon: this is the everyday city before a later neon theme.

const WINDOW_COLORS = ["#f6d38c", "#ffe7a3", "#e9b877"];

function drawCityLayer(
  ctx: Ctx,
  offPx: number,
  parallax: number,
  spacing: number,
  color: string,
  roofColor: string,
  baseY: number,
  topBase: number,
  topSpread: number,
  seed: number,
  windows: boolean,
  litChance: number,
): void {
  // Seamless world-indexed buildings: each building keeps its own hash pattern
  // as it scrolls, so the skyline never snaps or pops at tile wraps.
  const shift = offPx * parallax;
  const kMin = Math.floor((shift - 24) / spacing) - 1;
  const kMax = Math.ceil((shift + 504) / spacing) + 1;
  for (let idx = kMin + seed; idx <= kMax + seed; idx++) {
    const bx = Math.round((idx - seed) * spacing + 8 - shift);
    const bw = Math.max(8, Math.floor(spacing * 0.62 + hash(idx * 1.7) * spacing * 0.3));
    if (bx < -spacing || bx > 480 + spacing) continue;
    const top = Math.floor(topBase + hash(idx * 2.3) * topSpread);
    px(ctx, bx, top, bw, baseY - top, color);
    px(ctx, bx, top, bw, 1, roofColor);

    // Rooftop silhouette details: water tanks, antennas, roof huts.
    const roof = hash(idx * 3.1);
    if (roof > 0.74) {
      const wx = bx + Math.floor(bw / 2) - 2;
      px(ctx, wx, top - 7, 4, 5, roofColor);
      px(ctx, wx - 1, top - 8, 6, 1, roofColor);
      px(ctx, wx, top - 2, 2, 2, color);
    } else if (roof > 0.54) {
      const ax = bx + Math.floor(bw / 2);
      px(ctx, ax, top - 6, 1, 6, roofColor);
      px(ctx, ax - 1, top - 4, 3, 1, roofColor);
    } else if (roof > 0.34 && bw > 13) {
      px(ctx, bx + 3, top - 3, Math.max(4, bw - 10), 3, roofColor);
    }

    if (windows) {
      for (let wy = top + 6; wy < baseY - 8; wy += 7) {
        for (let wx = bx + 3; wx < bx + bw - 3; wx += 6) {
          if (hash(idx * 1.3 + wx * 0.7 + wy * 1.1) > litChance) continue;
          const wc =
            WINDOW_COLORS[Math.floor(hash(wx * 0.5 + wy * 0.9 + idx) * WINDOW_COLORS.length)];
          px(ctx, wx, wy, 2, 3, wc);
        }
      }
    }
  }
}

function drawClockTower(ctx: Ctx, x: number, baseY: number): void {
  const top = baseY - 134;
  // Brick shaft with horizontal stone bands.
  px(ctx, x - 8, top + 24, 16, 110, "#705649");
  px(ctx, x - 8, top + 24, 16, 2, "#4b372f");
  px(ctx, x - 7, top + 30, 3, 104, "#7e6252");
  for (let y = top + 46; y < baseY - 4; y += 16) px(ctx, x - 8, y, 16, 1, "#5d463c");
  // Clock housing + face.
  px(ctx, x - 11, top, 22, 26, "#57423a");
  px(ctx, x - 11, top, 22, 2, "#3a2b2a");
  px(ctx, x - 9, top + 2, 18, 1, "#6d5445");
  pixelCircle(ctx, x, top + 14, 9, "#3a2b2a");
  pixelCircle(ctx, x, top + 14, 8, "#fff4de");
  px(ctx, x - 1, top + 9, 2, 6, "#3a2b2a");
  px(ctx, x, top + 13, 5, 1, "#3a2b2a");
  px(ctx, x - 2, top + 20, 4, 1, "#c8b59c");
  // Stepped roof + spire.
  px(ctx, x - 13, top - 3, 26, 4, "#3a2b2a");
  px(ctx, x - 9, top - 8, 18, 5, "#4b372f");
  px(ctx, x - 5, top - 13, 10, 5, "#4b372f");
  px(ctx, x - 1, top - 18, 2, 5, "#3a2b2a");
}

function drawBirds(ctx: Ctx, offPx: number): void {
  const shift = (offPx * 0.12) % 300;
  for (let i = 0; i < 4; i++) {
    const x = Math.round(wrapMod(i * 73 + 36 - shift, 500)) - 10;
    const y = 38 + ((i * 11) % 20);
    px(ctx, x, y, 1, 1, "#f4e7d4");
    px(ctx, x - 1, y - 1, 1, 1, "#f4e7d4");
    px(ctx, x + 1, y - 1, 1, 1, "#f4e7d4");
    if (i % 2 === 0) px(ctx, x + 2, y - 1, 1, 1, "#d9cbb8");
  }
}

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  // Soft distant haze band behind the skyline.
  px(ctx, 0, 78, 480, Math.max(0, baseY - 78), "#d6a77d");
  // Ultra-far skyline silhouette + atmospheric sun glow for a deeper city.
  px(ctx, 0, 82, 480, Math.max(0, baseY - 82), "rgba(255, 222, 178, 0.22)");
  drawCityLayer(ctx, offPx, 0.009, 38, "#7c8fa5", "#72869d", baseY, 86, 16, 5, false, 0.2);
  drawCityLayer(ctx, offPx, 0.018, 33, "#55708f", "#4a6280", baseY, 82, 18, 11, false, 0.2);
  drawCityLayer(ctx, offPx, 0.042, 27, "#3d5876", "#324b67", baseY, 72, 18, 43, true, 0.2);
  const towerX = Math.round(wrapMod(170 - offPx * 0.03, 640)) - 80;
  if (towerX > -30 && towerX < 510) drawClockTower(ctx, towerX, baseY);
  drawCityLayer(ctx, offPx, 0.075, 35, "#2b405c", "#22344d", baseY, 60, 20, 87, true, 0.28);
  // Park shrub line (slower) behind the world-indexed street tree row.
  const bushShift = offPx * 0.085;
  const bushStart = Math.floor((bushShift - 20) / 36) - 1;
  const bushEnd = Math.ceil((bushShift + 500) / 36);
  for (let k = bushStart; k <= bushEnd; k++) {
    const tx = Math.round(k * 36 + 10 - bushShift);
    if (tx < -12 || tx > 492) continue;
    const r = 4 + (wrapMod(k, 3) === 0 ? 1 : 0);
    pixelCircle(ctx, tx, baseY - 10, r, wrapMod(k, 2) ? "#3a655d" : "#365f58");
    pixelCircle(ctx, tx - 1, baseY - 11, Math.max(2, r - 2), "#4a786b");
  }
  // World-indexed street tree line hugging the park edge: positions are keyed
  // to the world slot so they glide smoothly with no wrap pop or flicker.
  const treeShift = offPx * 0.1;
  const treeStart = Math.floor((treeShift - 30) / 44) - 1;
  const treeEnd = Math.ceil((treeShift + 510) / 44);
  for (let k = treeStart; k <= treeEnd; k++) {
    const tx = Math.round(k * 44 + 18 - treeShift);
    if (tx < -18 || tx > 498) continue;
    const ty = baseY - 15 - wrapMod(k, 3) * 2;
    const r = wrapMod(k, 4) === 0 ? 5 : 6;
    pixelCircle(ctx, tx, ty, r, wrapMod(k, 2) ? "#3e6b62" : "#466f5d");
    pixelCircle(ctx, tx - 2, ty - 2, Math.max(3, r - 2), "#4f816d");
    px(ctx, tx - 1, ty + 4, 2, 7, "#4a3a2e");
    if (wrapMod(k, 5) === 1) px(ctx, tx + 3, ty - 3, 2, 2, "#e0ad64");
  }
  drawBirds(ctx, offPx);
}

function drawBrickCafe(ctx: Ctx, x: number, base: number, awning = "#e07a6b"): void {
  // Brick storefront.
  px(ctx, x - 16, base - 28, 32, 28, "#7b5147");
  px(ctx, x - 16, base - 28, 32, 2, "#3a2b2a");
  for (let y = base - 23; y < base; y += 6) px(ctx, x - 16, y, 32, 1, "#684339");
  px(ctx, x - 16, base - 17, 32, 2, "#8f6253");
  // Striped awning.
  px(ctx, x - 19, base - 21, 38, 5, awning);
  for (let i = -17; i < 19; i += 8) px(ctx, x + i, base - 21, 4, 5, "#f1e4cf");
  px(ctx, x - 19, base - 16, 38, 1, "#3a2b2a");
  // Warm café window + door + hanging sign.
  px(ctx, x - 13, base - 13, 13, 9, "#2a3447");
  px(ctx, x - 12, base - 12, 11, 7, "#f6d38c");
  px(ctx, x - 7, base - 12, 1, 7, "#2a3447");
  px(ctx, x - 12, base - 9, 11, 1, "#e2b46d");
  px(ctx, x + 5, base - 14, 8, 14, "#2a3447");
  px(ctx, x + 7, base - 12, 4, 5, "#f6d38c");
  px(ctx, x + 10, base - 8, 1, 2, "#f6c85f");
  px(ctx, x + 2, base - 25, 10, 4, "#183247");
  px(ctx, x + 5, base - 26, 4, 2, "#f6c85f");
  px(ctx, x + 6, base - 26, 1, 2, "#6b452d");
  // Chimney + curl of smoke.
  px(ctx, x + 8, base - 36, 5, 9, "#5b3f37");
  px(ctx, x + 9, base - 42, 2, 3, "rgba(240,236,228,0.4)");
  px(ctx, x + 11, base - 47, 2, 4, "rgba(240,236,228,0.28)");
}

function drawStreetLamp(ctx: Ctx, x: number, base: number): void {
  px(ctx, x, base - 31, 2, 31, "#1f2a3c");
  px(ctx, x - 3, base - 3, 8, 3, "#172132");
  px(ctx, x - 1, base - 34, 2, 4, "#1f2a3c");
  px(ctx, x + 1, base - 34, 7, 2, "#1f2a3c");
  px(ctx, x + 6, base - 34, 2, 4, "#1f2a3c");
  ctx.save();
  ctx.globalAlpha = 0.2;
  px(ctx, x + 1, base - 33, 14, 13, "#ffe7a3");
  ctx.restore();
  px(ctx, x + 3, base - 32, 8, 6, "#1f2a3c");
  px(ctx, x + 4, base - 31, 6, 4, "#ffe7a3");
  px(ctx, x + 5, base - 30, 2, 2, "#fff7d6");
}

function drawCityTree(ctx: Ctx, x: number, base: number, variant: number): void {
  const leafA = variant === 0 ? "#4d876c" : "#c58d4c";
  const leafB = variant === 0 ? "#69a987" : "#e0ad64";
  const leafC = variant === 0 ? "#375f58" : "#a06c3c";
  px(ctx, x - 2, base - 10, 4, 10, "#5b4030");
  px(ctx, x - 1, base - 12, 2, 4, "#6d4c37");
  pixelCircle(ctx, x, base - 21, 11, leafC);
  pixelCircle(ctx, x - 3, base - 23, 9, leafA);
  pixelCircle(ctx, x + 4, base - 22, 8, leafA);
  pixelCircle(ctx, x - 5, base - 27, 5, leafB);
  pixelCircle(ctx, x + 3, base - 28, 5, leafB);
  // Little tree grate.
  px(ctx, x - 6, base - 1, 12, 1, "#162033");
  if (variant === 1) {
    px(ctx, x + 7, base - 6, 3, 3, "#e07a6b");
    px(ctx, x + 8, base - 7, 1, 1, "#f1e4cf");
  }
}

function drawTownhouse(ctx: Ctx, x: number, base: number, variant: number): void {
  const wall = variant % 2 === 0 ? "#6f6478" : "#7c5c55";
  const trim = variant % 2 === 0 ? "#4a435c" : "#573f3b";
  px(ctx, x - 13, base - 34, 26, 34, wall);
  px(ctx, x - 13, base - 34, 26, 2, trim);
  // Cornice steps + door stoop.
  px(ctx, x - 15, base - 37, 30, 3, trim);
  px(ctx, x - 11, base - 40, 22, 3, trim);
  px(ctx, x - 8, base - 43, 16, 3, trim);
  px(ctx, x - 2, base - 9, 7, 9, "#2a2633");
  px(ctx, x - 1, base - 8, 5, 3, "#f6d38c");
  px(ctx, x - 12, base - 2, 24, 2, "#9a9184");
  // Four windows with warm lamps.
  for (const wx of [x - 10, x + 2]) {
    for (const wy of [base - 29, base - 20]) {
      px(ctx, wx, wy, 7, 6, "#2a2633");
      px(ctx, wx + 1, wy + 1, 5, 4, variant % 2 === 0 ? "#f6d38c" : "#ffe7a3");
      px(ctx, wx + 3, wy + 1, 1, 4, "#2a2633");
      px(ctx, wx, wy + 6, 8, 1, trim);
    }
  }
  // Window box flower.
  px(ctx, x + 2, base - 15, 7, 2, "#e07a6b");
  px(ctx, x + 4, base - 16, 2, 1, "#f1e4cf");
}

function drawParkBench(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 11, base - 12, 22, 2, "#7c5c55");
  px(ctx, x - 11, base - 10, 22, 1, "#4a3a34");
  px(ctx, x - 11, base - 8, 22, 2, "#916f4d");
  px(ctx, x - 11, base - 6, 22, 1, "#3a2b2a");
  px(ctx, x - 10, base - 5, 2, 5, "#2a2633");
  px(ctx, x + 8, base - 5, 2, 5, "#2a2633");
  px(ctx, x - 10, base - 2, 20, 1, "#2a2633");
}

function drawBridgeRail(ctx: Ctx, x: number, base: number): void {
  // Riveted bridge railing segment.
  px(ctx, x - 18, base - 13, 36, 2, "#3c5876");
  px(ctx, x - 18, base - 12, 36, 1, "#22344d");
  px(ctx, x - 18, base - 7, 36, 1, "#324b67");
  for (let i = -16; i <= 16; i += 8) {
    px(ctx, x + i, base - 14, 2, 14, "#2a425c");
    px(ctx, x + i + 2, base - 12, 1, 2, "#d8a363");
  }
  px(ctx, x - 18, base - 2, 36, 2, "#d8a363");
}

function drawPlanter(ctx: Ctx, x: number, base: number): void {
  // Stone planter with flowers and a low shrub.
  px(ctx, x - 11, base - 7, 22, 7, "#6a7283");
  px(ctx, x - 11, base - 7, 22, 2, "#8b93a3");
  px(ctx, x - 8, base - 12, 16, 5, "#3f6d5f");
  px(ctx, x - 5, base - 15, 5, 4, "#4f816d");
  px(ctx, x + 2, base - 14, 5, 3, "#e07a6b");
  px(ctx, x + 4, base - 16, 2, 2, "#f6c85f");
  px(ctx, x - 7, base - 16, 2, 2, "#f1e4cf");
}

function drawNewsStand(ctx: Ctx, x: number, base: number): void {
  px(ctx, x - 12, base - 18, 24, 18, "#38465c");
  px(ctx, x - 13, base - 22, 26, 5, "#c96f5f");
  for (let i = -11; i < 12; i += 8) px(ctx, x + i, base - 22, 4, 5, "#f1e4cf");
  px(ctx, x - 9, base - 15, 18, 6, "#f2c879");
  px(ctx, x - 8, base - 14, 6, 3, "#fff4c2");
  px(ctx, x + 1, base - 14, 6, 3, "#e07a6b");
  px(ctx, x - 7, base - 7, 14, 7, "#26344d");
  px(ctx, x - 1, base - 7, 2, 7, "#101624");
}

function drawBikeRack(ctx: Ctx, x: number, base: number): void {
  // Parked bicycle against a low rack.
  px(ctx, x - 12, base - 9, 2, 6, "#8b93a3");
  px(ctx, x + 10, base - 9, 2, 6, "#8b93a3");
  px(ctx, x - 12, base - 10, 24, 1, "#8b93a3");
  px(ctx, x - 9, base - 15, 9, 9, "#101624");
  px(ctx, x - 9, base - 15, 9, 2, "#4fd1c5");
  px(ctx, x + 2, base - 14, 8, 8, "#101624");
  px(ctx, x + 3, base - 14, 7, 2, "#fb7185");
  px(ctx, x - 4, base - 17, 7, 2, "#f6c85f");
}

// District prop mix: r walks the slot index through a coprime stride so every
// screen sees a shuffled but evenly balanced sample of the district's props.
function propTypeFor(zone: number, index: number): number {
  const r = wrapMod(index * 37 + 11, 100);
  // 0 café, 1 lamp, 2 tree, 3 townhouse, 4 bench, 5 bridge railing,
  // 6 planter, 7 newsstand, 8 bike rack
  switch (zone) {
    case 0: // Riverside Warm-up — weather-beamed houses, park furniture, lamps
      if (r < 20) return 2;
      if (r < 32) return 1;
      if (r < 44) return 4;
      if (r < 54) return 6;
      if (r < 80) return 3;
      return 0;
    case 1: // Bridge Rise — rails and lamps with a few shops/planters
      if (r < 30) return 5;
      if (r < 52) return 1;
      if (r < 60) return 2;
      if (r < 70) return 6;
      if (r < 86) return 3;
      return 0;
    case 2: // Old Town — dense townhouses, cafés and corner kiosks
      if (r < 34) return 3;
      if (r < 58) return 0;
      if (r < 72) return 1;
      if (r < 82) return 7;
      if (r < 90) return 6;
      return 2;
    case 3: // Park Loop — trees, bikes, benches, planters and one café
      if (r < 30) return 2;
      if (r < 46) return 4;
      if (r < 60) return 6;
      if (r < 72) return 8;
      if (r < 82) return 1;
      if (r < 92) return 0;
      return 3;
    default: // Home Stretch — cafés, townhouses and planters
      if (r < 30) return 0;
      if (r < 62) return 3;
      if (r < 76) return 1;
      if (r < 86) return 6;
      return 2;
  }
}

function drawProp(ctx: Ctx, x: number, base: number, index: number, zone = 0): void {
  const type = propTypeFor(zone, index);
  if (type === 0) {
    const awnings = ["#e07a6b", "#f0b56d", "#4fd1c5"];
    drawBrickCafe(ctx, x, base, awnings[wrapMod(index, 3)]);
  } else if (type === 1) {
    drawStreetLamp(ctx, x, base);
  } else if (type === 2) {
    drawCityTree(ctx, x, base, wrapMod(Math.floor(index / 4), 2));
  } else if (type === 3) {
    drawTownhouse(ctx, x, base, index);
  } else if (type === 4) {
    drawParkBench(ctx, x, base);
  } else if (type === 5) {
    drawBridgeRail(ctx, x, base);
  } else if (type === 6) {
    drawPlanter(ctx, x, base);
  } else if (type === 7) {
    drawNewsStand(ctx, x, base);
  } else {
    drawBikeRack(ctx, x, base);
  }
}

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x, topY - 3, 1, 3, "#5c8a6b");
    px(ctx, x + 2, topY - 2, 1, 2, "#7aa886");
    px(ctx, x + 1, topY - 4, 1, 1, "#f6c85f");
  } else if (variant === 1) {
    px(ctx, x, topY - 2, 4, 2, "#3f6d5f");
  } else if (variant === 2) {
    px(ctx, x, topY - 2, 2, 2, "#e07a6b");
    px(ctx, x + 3, topY - 1, 2, 1, "#d9b16c");
  } else {
    // Painted curb stone.
    px(ctx, x, topY - 1, 7, 1, "#c9b089");
  }
}

export const CITY_TRAIL: Biome = {
  id: "city",
  name: "City Trail",
  sky: ["#27436b", "#3c6490", "#6d8fb0", "#b7a99f", "#e8b784", "#f6d39b"],
  sun: "#fff1c9",
  sunX: 392,
  sunY: 40,
  sunR: 12,
  stars: false,
  far1: "#55708f",
  far2: "#2b405c",
  sea: "#2d5f7a",
  seaHi: "#5d98ad",
  groundTop: "#d8a363",
  groundBody: "#25324a",
  groundEdge: "#b97f4f",
  pathDot: "#f4d38f",
  verge: "#1b2638",
  accent: "#f0b56d",
  warm: "#f6c85f",
  coral: "#e07a6b",
  cloudTint: "rgba(255, 236, 214, 0.55)",
  stampArt: [
    "..bb....",
    ".bwb..b.",
    ".bbb.bb.",
    ".bbbbbb.",
    "..cc....",
    ".bbbb.p.",
    ".bwwb.p.",
    "cccccccc",
  ],
  stampColors: { b: "#55708f", w: "#f6d38c", c: "#d8a363", p: "#2b405c" },
  drawFar,
  drawProp,
  drawVerge,
};
