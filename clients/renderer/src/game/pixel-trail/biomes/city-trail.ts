import { drawBirdFlock, drawPixelWord } from "./kit";
import { hash, line, pixelCircle, px, wrapMod } from "../pixel";
import type { Biome, BiomeElement, Ctx } from "../types";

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
  // Park shrub line (slower) behind the world-indexed street tree row. Each
  // bush is skirted down to the horizon so no dome floats above the ground fill.
  const bushShift = offPx * 0.085;
  const bushStart = Math.floor((bushShift - 20) / 36) - 1;
  const bushEnd = Math.ceil((bushShift + 500) / 36);
  for (let k = bushStart; k <= bushEnd; k++) {
    const tx = Math.round(k * 36 + 10 - bushShift);
    if (tx < -12 || tx > 492) continue;
    const r = 4 + (wrapMod(k, 3) === 0 ? 1 : 0);
    const body = wrapMod(k, 2) ? "#3a655d" : "#365f58";
    const cy = baseY - r - 1;
    pixelCircle(ctx, tx, cy, r, body);
    px(ctx, tx - r + 1, cy, r * 2 - 2, baseY - cy, body);
    pixelCircle(ctx, tx - 1, cy - 1, Math.max(2, r - 2), "#4a786b");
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
    const crown = wrapMod(k, 2) ? "#3e6b62" : "#466f5d";
    // Trunk runs from inside the crown all the way to the horizon: grounded.
    px(ctx, tx - 2, ty + 3, 4, baseY - (ty + 3), "#4a3a2e");
    px(ctx, tx - 1, ty + 4, 2, baseY - (ty + 4), "#6b4c37");
    pixelCircle(ctx, tx, ty, r, crown);
    pixelCircle(ctx, tx - 2, ty - 2, Math.max(3, r - 2), "#4f816d");
    if (wrapMod(k, 5) === 1) px(ctx, tx + 3, ty - 3, 2, 2, "#e0ad64");
  }
  drawBirdFlock(ctx, offPx, 5, "#f4e7d4", "#d9cbb8", 38);
}

// ---- Roadside elements ----------------------------------------------------

const CAFE_AWNINGS = ["#e07a6b", "#f0b56d", "#4fd1c5", "#c98bb0"];
const CAFE_SIGNS = ["#183247", "#2c3f5c", "#1f4a46", "#3d2c4f"];

function drawBrickCafe(ctx: Ctx, x: number, base: number, variant: number): void {
  const awning = CAFE_AWNINGS[wrapMod(variant, CAFE_AWNINGS.length)];
  const sign = CAFE_SIGNS[wrapMod(variant, CAFE_SIGNS.length)];
  // Brick storefront with parapet lip.
  px(ctx, x - 16, base - 28, 32, 28, "#7b5147");
  for (let y = base - 23; y < base; y += 6) px(ctx, x - 16, y, 32, 1, "#684339");
  px(ctx, x - 16, base - 17, 32, 2, "#8f6253");
  px(ctx, x - 17, base - 29, 34, 2, "#5b3f37");
  px(ctx, x - 17, base - 29, 34, 1, "#7a594b");
  // Brick chimney stack + curl of smoke.
  px(ctx, x + 8, base - 36, 5, 9, "#5b3f37");
  px(ctx, x + 7, base - 37, 7, 2, "#4a332d");
  px(ctx, x + 9, base - 42, 2, 3, "rgba(240,236,228,0.4)");
  px(ctx, x + 11, base - 47, 2, 4, "rgba(240,236,228,0.28)");
  // Striped awning with a scalloped hem.
  px(ctx, x - 19, base - 21, 38, 5, awning);
  for (let i = -17; i < 19; i += 8) px(ctx, x + i, base - 21, 4, 5, "#f1e4cf");
  px(ctx, x - 19, base - 16, 38, 1, "#3a2b2a");
  for (let i = -19; i < 19; i += 8) px(ctx, x + i + 1, base - 16, 4, 1, awning);
  // Warm café window + door + hanging sign.
  px(ctx, x - 13, base - 13, 13, 9, "#2a3447");
  px(ctx, x - 12, base - 12, 11, 7, "#f6d38c");
  px(ctx, x - 7, base - 12, 1, 7, "#2a3447");
  px(ctx, x - 12, base - 9, 11, 1, "#e2b46d");
  px(ctx, x + 5, base - 14, 8, 14, "#2a3447");
  px(ctx, x + 7, base - 12, 4, 5, "#f6d38c");
  px(ctx, x + 10, base - 8, 1, 2, "#f6c85f");
  px(ctx, x + 2, base - 25, 10, 4, sign);
  px(ctx, x + 3, base - 25, 8, 1, "#f6c85f");
  px(ctx, x + 5, base - 26, 4, 2, "#f6c85f");
  px(ctx, x + 6, base - 26, 1, 2, "#6b452d");
}

function drawStreetLamp(ctx: Ctx, x: number, base: number, variant: number): void {
  const post = variant % 2 === 0 ? "#1f2a3c" : "#26334a";
  const lamp = variant % 2 === 0 ? "#ffe7a3" : "#ffd9b0";
  px(ctx, x, base - 31, 2, 31, post);
  px(ctx, x - 3, base - 3, 8, 3, "#172132");
  px(ctx, x - 1, base - 34, 2, 4, post);
  px(ctx, x + 1, base - 34, 7, 2, post);
  px(ctx, x + 6, base - 34, 2, 4, post);
  ctx.save();
  ctx.globalAlpha = 0.2;
  px(ctx, x + 1, base - 33, 14, 13, "#ffe7a3");
  ctx.restore();
  px(ctx, x + 3, base - 32, 8, 6, post);
  px(ctx, x + 4, base - 31, 6, 4, lamp);
  px(ctx, x + 5, base - 30, 2, 2, "#fff7d6");
  // Alternate variants hang a flower basket or a district pennant.
  if (variant === 1) {
    px(ctx, x - 5, base - 24, 7, 1, post);
    px(ctx, x - 6, base - 23, 9, 3, "#3f6d5f");
    px(ctx, x - 5, base - 24, 3, 1, "#f6c85f");
    px(ctx, x - 1, base - 24, 3, 1, "#e07a6b");
    px(ctx, x - 2, base - 20, 1, 2, "#3f6d5f");
  } else if (variant === 3) {
    // District pennant hung from a bracket off the post.
    px(ctx, x - 6, base - 26, 8, 1, post);
    px(ctx, x - 5, base - 25, 1, 14, post);
    px(ctx, x - 8, base - 24, 4, 6, "#e07a6b");
    px(ctx, x - 8, base - 24, 4, 2, "#f1e4cf");
  }
}

function drawCityTree(ctx: Ctx, x: number, base: number, variant: number): void {
  const green = variant % 2 === 0;
  const big = variant < 2;
  const leafA = green ? "#4d876c" : "#c58d4c";
  const leafB = green ? "#69a987" : "#e0ad64";
  const leafC = green ? "#375f58" : "#a06c3c";
  const r = big ? 11 : 9;
  const cy = base - (big ? 21 : 19);
  // Trunk from the crown core down to the tree grate.
  px(ctx, x - 2, cy + 4, 4, base - (cy + 4), "#5b4030");
  px(ctx, x - 1, cy, 2, 6, "#6d4c37");
  // Branch nubs visibly tie the trunk into the canopy.
  px(ctx, x - 6, cy + 4, 5, 2, "#5b4030");
  px(ctx, x + 2, cy + 3, 5, 2, "#5b4030");
  pixelCircle(ctx, x, cy, r, leafC);
  pixelCircle(ctx, x - 3, cy - 2, r - 2, leafA);
  pixelCircle(ctx, x + 4, cy - 1, r - 3, leafA);
  pixelCircle(ctx, x - 5, cy - 6, Math.max(3, r - 6), leafB);
  pixelCircle(ctx, x + 3, cy - 7, Math.max(3, r - 5), leafB);
  // Little tree grate.
  px(ctx, x - 6, base - 1, 12, 1, "#162033");
  if (!green) {
    // Fallen petals rest on the pavement beside the grate.
    px(ctx, x + 7, base - 2, 3, 2, "#e07a6b");
    px(ctx, x + 8, base - 3, 1, 1, "#f1e4cf");
    px(ctx, x - 10, base - 2, 3, 2, "#e0ad64");
  } else if (variant === 2) {
    px(ctx, x - 8, base - 2, 3, 2, "#69a987");
  }
}

const TOWNHOUSE_PALETTES = [
  { wall: "#6f6478", trim: "#4a435c", glow: "#f6d38c", accent: "#e07a6b" },
  { wall: "#7c5c55", trim: "#573f3b", glow: "#ffe7a3", accent: "#f6c85f" },
  { wall: "#8a7458", trim: "#5f4e3d", glow: "#f6d38c", accent: "#4fd1c5" },
  { wall: "#54707a", trim: "#3c545e", glow: "#ffe7a3", accent: "#e07a6b" },
];

function drawTownhouse(ctx: Ctx, x: number, base: number, variant: number): void {
  const pal = TOWNHOUSE_PALETTES[wrapMod(variant, TOWNHOUSE_PALETTES.length)];
  px(ctx, x - 13, base - 34, 26, 34, pal.wall);
  px(ctx, x + 9, base - 34, 4, 34, pal.trim);
  px(ctx, x - 13, base - 34, 26, 2, pal.trim);
  // Cornice steps.
  px(ctx, x - 15, base - 37, 30, 3, pal.trim);
  px(ctx, x - 11, base - 40, 22, 3, pal.trim);
  px(ctx, x - 8, base - 43, 16, 3, pal.trim);
  px(ctx, x - 7, base - 40, 14, 1, pal.wall);
  // Door stoop + stone step.
  px(ctx, x - 2, base - 9, 7, 9, "#2a2633");
  px(ctx, x - 1, base - 8, 5, 3, pal.glow);
  px(ctx, x - 12, base - 2, 24, 2, "#9a9184");
  // Four windows with warm lamps.
  for (const wx of [x - 10, x + 2]) {
    for (const wy of [base - 29, base - 20]) {
      px(ctx, wx, wy, 7, 6, "#2a2633");
      px(ctx, wx + 1, wy + 1, 5, 4, pal.glow);
      px(ctx, wx + 3, wy + 1, 1, 4, "#2a2633");
      px(ctx, wx, wy + 6, 8, 1, pal.trim);
    }
  }
  // Window box flower.
  px(ctx, x + 2, base - 15, 7, 2, pal.accent);
  px(ctx, x + 4, base - 16, 2, 1, "#f1e4cf");
}

function drawParkBench(ctx: Ctx, x: number, base: number, variant: number): void {
  const wood = variant % 2 === 0 ? "#7c5c55" : "#8a6243";
  const woodDark = variant % 2 === 0 ? "#4a3a34" : "#5b452f";
  const woodHi = variant % 2 === 0 ? "#916f4d" : "#a67c52";
  px(ctx, x - 11, base - 12, 22, 2, wood);
  px(ctx, x - 11, base - 10, 22, 1, woodDark);
  px(ctx, x - 11, base - 8, 22, 2, woodHi);
  px(ctx, x - 11, base - 6, 22, 1, "#3a2b2a");
  // Iron armrests + legs.
  px(ctx, x - 12, base - 13, 2, 8, "#2a2633");
  px(ctx, x + 10, base - 13, 2, 8, "#2a2633");
  px(ctx, x - 10, base - 5, 2, 5, "#2a2633");
  px(ctx, x + 8, base - 5, 2, 5, "#2a2633");
  px(ctx, x - 10, base - 2, 20, 1, "#2a2633");
  if (variant === 2) {
    // Takeaway cup resting on the seat.
    px(ctx, x - 6, base - 11, 4, 3, "#f1e4cf");
    px(ctx, x - 6, base - 12, 4, 1, "#e07a6b");
  } else if (variant === 3) {
    // Sparrow perched on the backrest.
    px(ctx, x + 5, base - 15, 3, 3, "#4a3a34");
    px(ctx, x + 8, base - 16, 2, 2, "#4a3a34");
    px(ctx, x + 10, base - 16, 1, 1, "#f6c85f");
  }
}

function drawBridgeRail(ctx: Ctx, x: number, base: number, variant: number): void {
  const steel = variant % 2 === 0 ? "#3c5876" : "#4a6a86";
  const dark = variant % 2 === 0 ? "#22344d" : "#2c4560";
  const post = variant % 2 === 0 ? "#2a425c" : "#38546f";
  // Riveted bridge railing segment.
  px(ctx, x - 18, base - 13, 36, 2, steel);
  px(ctx, x - 18, base - 12, 36, 1, dark);
  px(ctx, x - 18, base - 7, 36, 1, "#324b67");
  if (variant % 2 === 1) {
    // Cross-brace variant.
    line(ctx, x - 16, base - 11, x - 8, base - 2, "#324b67");
    line(ctx, x + 16, base - 11, x + 8, base - 2, "#324b67");
  }
  for (let i = -16; i <= 16; i += 8) {
    px(ctx, x + i, base - 14, 2, 14, post);
    px(ctx, x + i + 2, base - 12, 1, 2, "#d8a363");
  }
  px(ctx, x - 18, base - 2, 36, 2, "#d8a363");
}

const PLANTER_FLOWERS: readonly (readonly [string, string, string])[] = [
  ["#e07a6b", "#f6c85f", "#f1e4cf"],
  ["#f0b56d", "#f1e4cf", "#e07a6b"],
  ["#c98bb0", "#f6c85f", "#f1e4cf"],
  ["#4fd1c5", "#f1e4cf", "#f6c85f"],
];

function drawPlanter(ctx: Ctx, x: number, base: number, variant: number): void {
  const flowers = PLANTER_FLOWERS[wrapMod(variant, PLANTER_FLOWERS.length)];
  // Stone planter with flowers and a low shrub.
  px(ctx, x - 11, base - 7, 22, 7, "#6a7283");
  px(ctx, x - 11, base - 7, 22, 2, "#8b93a3");
  px(ctx, x - 11, base - 7, 22, 1, "#a7b0be");
  if (variant % 2 === 0) {
    px(ctx, x - 8, base - 12, 16, 5, "#3f6d5f");
    px(ctx, x - 5, base - 15, 5, 4, "#4f816d");
    px(ctx, x + 2, base - 14, 5, 3, flowers[0]);
    px(ctx, x + 4, base - 16, 2, 2, flowers[1]);
    px(ctx, x - 8, base - 14, 2, 2, flowers[2]);
  } else {
    px(ctx, x - 9, base - 14, 6, 7, "#3f6d5f");
    px(ctx, x + 1, base - 12, 8, 5, "#4f816d");
    px(ctx, x - 8, base - 16, 3, 2, flowers[0]);
    px(ctx, x - 8, base - 16, 1, 1, flowers[1]);
    px(ctx, x + 2, base - 14, 3, 2, flowers[1]);
    px(ctx, x + 5, base - 14, 2, 2, flowers[2]);
  }
}

const STAND_AWNINGS = ["#c96f5f", "#4a8f9c", "#c99a4f", "#7a6aa8"];

function drawNewsStand(ctx: Ctx, x: number, base: number, variant: number): void {
  const awning = STAND_AWNINGS[wrapMod(variant, STAND_AWNINGS.length)];
  px(ctx, x - 12, base - 18, 24, 18, "#38465c");
  px(ctx, x - 13, base - 22, 26, 5, awning);
  for (let i = -11; i < 12; i += 8) px(ctx, x + i, base - 22, 4, 5, "#f1e4cf");
  px(ctx, x - 13, base - 17, 26, 1, "#202b3c");
  px(ctx, x - 9, base - 15, 18, 6, "#f2c879");
  px(ctx, x - 8, base - 14, 6, 3, "#fff4c2");
  px(ctx, x + 1, base - 14, 6, 3, "#e07a6b");
  px(ctx, x - 8, base - 14, 6, 1, awning);
  px(ctx, x - 7, base - 7, 14, 7, "#26344d");
  px(ctx, x - 1, base - 7, 2, 7, "#101624");
  if (variant % 2 === 1) {
    // Stacked papers on the counter.
    px(ctx, x - 10, base - 25, 9, 3, "#f1e4cf");
    px(ctx, x - 10, base - 24, 9, 1, "#c8b59c");
  }
}

const BIKE_COLORS = [
  { frame: "#4fd1c5", hi: "#a7f3ec", trim: "#fb7185" },
  { frame: "#fb7185", hi: "#ffc2cf", trim: "#f6c85f" },
  { frame: "#f6c85f", hi: "#ffe7a3", trim: "#4fd1c5" },
  { frame: "#c98bb0", hi: "#e8c7dd", trim: "#f6c85f" },
];

function drawBikeRack(ctx: Ctx, x: number, base: number, variant: number): void {
  const bike = BIKE_COLORS[wrapMod(variant, BIKE_COLORS.length)];
  // Low steel rack.
  px(ctx, x - 13, base - 9, 2, 9, "#8b93a3");
  px(ctx, x + 11, base - 9, 2, 9, "#8b93a3");
  px(ctx, x - 13, base - 10, 26, 2, "#8b93a3");
  px(ctx, x - 13, base - 10, 26, 1, "#b9c1cf");
  // Chunky wheels parked in the rack.
  for (const wx of [x - 8, x + 8]) {
    pixelCircle(ctx, wx, base - 5, 5, "#101624");
    pixelCircle(ctx, wx, base - 5, 3, "#2a3447");
    px(ctx, wx - 1, base - 6, 2, 2, "#8b93a3");
  }
  // Frame: top tube, seat post, down tube, fork and handlebar.
  px(ctx, x - 8, base - 10, 8, 2, bike.frame);
  px(ctx, x - 2, base - 13, 2, 4, bike.frame);
  px(ctx, x - 2, base - 10, 2, 5, bike.frame);
  px(ctx, x - 1, base - 6, 8, 2, bike.frame);
  px(ctx, x + 6, base - 11, 2, 6, bike.frame);
  px(ctx, x + 5, base - 12, 5, 2, "#101624");
  px(ctx, x - 6, base - 14, 5, 2, "#101624");
  px(ctx, x - 9, base - 10, 3, 1, bike.hi);
  px(ctx, x - 5, base - 8, 5, 2, bike.trim);
}

const FLOWER_CANOPIES = ["#e07a6b", "#4fd1c5", "#f0b56d", "#c98bb0"];
const FLOWER_PALETTES: readonly (readonly [string, string, string, string])[] = [
  ["#fb7185", "#f6c85f", "#f1e4cf", "#c98bb0"],
  ["#f0b56d", "#f1e4cf", "#e07a6b", "#f6c85f"],
  ["#c98bb0", "#f6c85f", "#f1e4cf", "#4fd1c5"],
  ["#4fd1c5", "#f1e4cf", "#fb7185", "#f6c85f"],
];

function drawFlowerStall(ctx: Ctx, x: number, base: number, variant: number): void {
  const canopy = FLOWER_CANOPIES[wrapMod(variant, FLOWER_CANOPIES.length)];
  const flowers = FLOWER_PALETTES[wrapMod(variant, FLOWER_PALETTES.length)];
  // Back posts run from the canopy down to the pavement.
  px(ctx, x - 18, base - 24, 2, 24, "#5b3d2a");
  px(ctx, x + 16, base - 24, 2, 24, "#5b3d2a");
  // Pitched striped canopy.
  px(ctx, x - 22, base - 26, 44, 5, canopy);
  for (let i = -20; i < 21; i += 9) px(ctx, x + i, base - 26, 4, 5, "#f1e4cf");
  for (let i = -21; i < 21; i += 7) px(ctx, x + i, base - 21, 4, 2, canopy);
  px(ctx, x - 18, base - 30, 36, 4, canopy);
  px(ctx, x - 18, base - 30, 36, 1, "#f1e4cf");
  for (let i = -14; i < 15; i += 9) px(ctx, x + i, base - 29, 4, 3, "#f1e4cf");
  px(ctx, x - 14, base - 32, 28, 2, canopy);
  px(ctx, x - 14, base - 32, 28, 1, "#f1e4cf");
  // Counter + apron.
  px(ctx, x - 19, base - 12, 38, 4, "#916f4d");
  px(ctx, x - 19, base - 12, 38, 1, "#b98f66");
  px(ctx, x - 17, base - 8, 34, 5, "#6b4a2f");
  px(ctx, x - 17, base - 8, 34, 1, "#8a6243");
  // Flower buckets along the counter.
  px(ctx, x - 15, base - 16, 8, 4, "#3f6d5f");
  px(ctx, x - 4, base - 15, 8, 3, "#a06c3c");
  px(ctx, x + 7, base - 16, 8, 4, "#8a6243");
  // Blooms: left bucket.
  px(ctx, x - 15, base - 20, 3, 4, flowers[0]);
  px(ctx, x - 14, base - 19, 1, 1, "#f1e4cf");
  px(ctx, x - 12, base - 22, 3, 6, flowers[1]);
  px(ctx, x - 9, base - 20, 2, 4, flowers[2]);
  px(ctx, x - 9, base - 19, 1, 1, flowers[3]);
  px(ctx, x - 13, base - 23, 2, 2, flowers[3]);
  px(ctx, x - 10, base - 22, 1, 1, "#3f8f6b");
  // Center pot blooms.
  px(ctx, x - 3, base - 22, 3, 7, flowers[1]);
  px(ctx, x, base - 20, 3, 5, flowers[3]);
  px(ctx, x - 3, base - 24, 2, 2, flowers[0]);
  px(ctx, x - 2, base - 21, 1, 1, "#f1e4cf");
  px(ctx, x + 1, base - 19, 1, 1, "#f1e4cf");
  px(ctx, x + 2, base - 18, 1, 2, "#3f8f6b");
  // Right bucket blooms.
  px(ctx, x + 7, base - 19, 3, 3, flowers[2]);
  px(ctx, x + 10, base - 21, 3, 5, flowers[0]);
  px(ctx, x + 13, base - 18, 2, 2, flowers[3]);
  px(ctx, x + 11, base - 20, 1, 1, "#f1e4cf");
  px(ctx, x + 9, base - 20, 1, 1, "#3f8f6b");
  // Ground crate of blooms on the right.
  px(ctx, x + 8, base - 5, 9, 5, "#8a6243");
  px(ctx, x + 8, base - 5, 9, 1, "#b98f66");
  px(ctx, x + 12, base - 5, 1, 5, "#6b4a2f");
  px(ctx, x + 9, base - 8, 3, 3, flowers[0]);
  px(ctx, x + 12, base - 7, 3, 2, flowers[1]);
  px(ctx, x + 10, base - 9, 1, 1, flowers[2]);
  // A-frame chalkboard on the left.
  px(ctx, x - 15, base - 6, 8, 6, "#2a3447");
  px(ctx, x - 14, base - 5, 6, 4, "#3d4f66");
  px(ctx, x - 13, base - 4, 4, 1, "#f1e4cf");
  px(ctx, x - 12, base - 2, 2, 1, "#f6c85f");
}

const CART_COLORS = [
  { body: "#4a8f9c", dark: "#2f6270", light: "#7fc7cf" },
  { body: "#c96f5f", dark: "#8f463c", light: "#e8a294" },
  { body: "#c99a4f", dark: "#8f6a30", light: "#e8c684" },
  { body: "#7a6aa8", dark: "#54477d", light: "#aa9cd0" },
];
const CART_WORDS = ["CAFE", "TACO", "CHAI", "SOUP"];

function drawFoodCart(ctx: Ctx, x: number, base: number, variant: number): void {
  const pal = CART_COLORS[wrapMod(variant, CART_COLORS.length)];
  // Wheels under the cart box.
  for (const wx of [x - 11, x + 11]) {
    pixelCircle(ctx, wx, base - 5, 5, "#172132");
    pixelCircle(ctx, wx, base - 5, 3, "#3c5876");
    px(ctx, wx - 1, base - 6, 2, 2, "#d8a363");
  }
  // Cart box with striped top band.
  px(ctx, x - 15, base - 20, 30, 12, "#3a4a60");
  px(ctx, x - 15, base - 20, 30, 3, pal.body);
  px(ctx, x - 15, base - 20, 30, 1, pal.light);
  px(ctx, x + 10, base - 20, 5, 12, pal.dark);
  px(ctx, x - 15, base - 10, 30, 2, "#22344d");
  // Menu panel with pixel lettering.
  px(ctx, x - 11, base - 17, 22, 7, "#f1e4cf");
  px(ctx, x - 11, base - 17, 22, 1, "#d8c7ae");
  drawPixelWord(ctx, CART_WORDS[wrapMod(variant, CART_WORDS.length)], x, base - 16, 1, "#3a2b2a");
  // Counter top + push handle.
  px(ctx, x - 17, base - 23, 34, 3, "#d8a363");
  px(ctx, x - 17, base - 23, 34, 1, "#f4d38f");
  px(ctx, x - 17, base - 20, 34, 1, "#22344d");
  px(ctx, x - 19, base - 23, 3, 2, "#22344d");
  px(ctx, x - 19, base - 22, 2, 4, "#22344d");
  // Umbrella pole + striped canopy over the right side.
  px(ctx, x + 11, base - 37, 2, 15, "#3a2b2a");
  px(ctx, x + 2, base - 39, 20, 3, pal.body);
  px(ctx, x + 5, base - 42, 14, 3, "#f1e4cf");
  px(ctx, x + 6, base - 42, 3, 3, pal.body);
  px(ctx, x + 12, base - 42, 3, 3, pal.body);
  px(ctx, x + 8, base - 44, 8, 2, pal.body);
  px(ctx, x + 9, base - 45, 6, 1, pal.light);
  // Kettle + steam on the counter.
  px(ctx, x - 13, base - 27, 7, 4, "#22344d");
  px(ctx, x - 13, base - 27, 7, 1, "#3c5876");
  px(ctx, x - 11, base - 26, 2, 2, "#f6c85f");
  px(ctx, x - 12, base - 29, 2, 2, "rgba(240,236,228,0.45)");
  px(ctx, x - 10, base - 32, 2, 3, "rgba(240,236,228,0.3)");
}

const FOUNTAIN_STONE = [
  { body: "#7d8797", hi: "#a7b0be", dark: "#5f6878", water: "#8fd4e2", glint: "#d8f4fa" },
  { body: "#847c74", hi: "#b0a79c", dark: "#645d56", water: "#8fd4e2", glint: "#d8f4fa" },
  { body: "#6f8290", hi: "#98adb9", dark: "#536571", water: "#7cc9e0", glint: "#d0f0fb" },
  { body: "#808a7a", hi: "#aab5a2", dark: "#5f6a5c", water: "#8fd4e2", glint: "#d8f4fa" },
];

function drawFountain(ctx: Ctx, x: number, base: number, variant: number): void {
  const s = FOUNTAIN_STONE[wrapMod(variant, FOUNTAIN_STONE.length)];
  // Lower basin.
  px(ctx, x - 19, base - 6, 38, 6, s.body);
  px(ctx, x - 19, base - 6, 38, 2, s.hi);
  px(ctx, x - 17, base - 2, 34, 2, s.dark);
  px(ctx, x - 15, base - 7, 30, 1, s.water);
  px(ctx, x - 17, base - 8, 34, 1, s.hi);
  // Pedestal.
  px(ctx, x - 4, base - 17, 8, 10, s.body);
  px(ctx, x - 4, base - 17, 2, 10, s.hi);
  px(ctx, x - 8, base - 11, 16, 2, s.hi);
  px(ctx, x - 8, base - 11, 16, 1, s.glint);
  // Upper bowl with water.
  px(ctx, x - 12, base - 21, 24, 4, s.hi);
  px(ctx, x - 12, base - 21, 24, 1, s.water);
  px(ctx, x - 10, base - 18, 20, 1, s.dark);
  // Central spire + finial.
  px(ctx, x - 2, base - 32, 4, 11, s.body);
  px(ctx, x - 2, base - 32, 1, 11, s.hi);
  px(ctx, x - 3, base - 35, 6, 3, s.hi);
  px(ctx, x - 1, base - 36, 2, 1, s.glint);
  // Water jets arc from the finial down into the bowl.
  line(ctx, x - 3, base - 35, x - 11, base - 21, s.water);
  line(ctx, x + 3, base - 35, x + 11, base - 21, s.water);
  px(ctx, x - 13, base - 21, 3, 2, s.glint);
  px(ctx, x + 10, base - 21, 3, 2, s.glint);
  // Overflow streams spilling from the bowl into the basin.
  px(ctx, x - 13, base - 17, 1, 9, s.water);
  px(ctx, x + 12, base - 17, 1, 9, s.water);
  px(ctx, x - 13, base - 15, 1, 2, s.glint);
  px(ctx, x + 12, base - 13, 1, 2, s.glint);
  // Sparkling basin water.
  px(ctx, x - 12, base - 7, 4, 1, s.glint);
  px(ctx, x + 7, base - 7, 5, 1, s.glint);
  px(ctx, x - 2, base - 7, 2, 1, s.water);
}

const POST_BOX_COLORS = ["#c9564f", "#3f8a7a", "#c99a4f", "#5a6aa8"];

function drawPostBox(ctx: Ctx, x: number, base: number, variant: number): void {
  const body = POST_BOX_COLORS[wrapMod(variant, POST_BOX_COLORS.length)];
  if (variant % 2 === 0) {
    // Classic rounded pillar box.
    px(ctx, x - 5, base - 25, 10, 2, body);
    px(ctx, x - 6, base - 23, 12, 3, body);
    px(ctx, x - 7, base - 20, 14, 20, body);
    px(ctx, x - 8, base - 2, 16, 2, "#3a2b2a");
    px(ctx, x - 5, base - 20, 10, 1, "#f08a7e");
    px(ctx, x + 4, base - 20, 3, 20, "rgba(0,0,0,0.18)");
    // Slot + collection plate + door seam.
    px(ctx, x - 4, base - 16, 8, 2, "#2a1c1c");
    px(ctx, x - 3, base - 16, 6, 1, "#101624");
    px(ctx, x - 4, base - 11, 8, 5, "#f1e4cf");
    px(ctx, x - 2, base - 10, 4, 3, "#f6c85f");
    px(ctx, x + 3, base - 5, 1, 4, "#3a2b2a");
  } else {
    // Hooded parcel box on two legs.
    px(ctx, x - 8, base - 9, 2, 9, "#202b36");
    px(ctx, x + 6, base - 9, 2, 9, "#202b36");
    px(ctx, x - 11, base - 23, 22, 3, "#3a2b2a");
    px(ctx, x - 9, base - 21, 18, 12, body);
    px(ctx, x - 9, base - 21, 18, 1, "#f08a7e");
    px(ctx, x + 5, base - 21, 4, 12, "rgba(0,0,0,0.18)");
    px(ctx, x - 6, base - 18, 12, 2, "#2a1c1c");
    px(ctx, x - 4, base - 14, 8, 5, "#f1e4cf");
    px(ctx, x - 3, base - 14, 6, 1, "#c8b59c");
    px(ctx, x - 2, base - 12, 4, 2, body);
  }
}

const CITY_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "cafe",
    weights: [8, 8, 24, 8, 30],
    draw: (ctx, x, base, variant) => drawBrickCafe(ctx, x, base, variant),
  },
  {
    id: "street_lamp",
    weights: [14, 22, 14, 10, 14],
    draw: (ctx, x, base, variant) => drawStreetLamp(ctx, x, base, variant),
  },
  {
    id: "city_tree",
    weights: [22, 8, 8, 30, 10],
    draw: (ctx, x, base, variant) => drawCityTree(ctx, x, base, variant),
  },
  {
    id: "townhouse",
    weights: [26, 14, 34, 10, 32],
    draw: (ctx, x, base, variant) => drawTownhouse(ctx, x, base, variant),
  },
  {
    id: "park_bench",
    weights: [12, 4, 4, 16, 4],
    draw: (ctx, x, base, variant) => drawParkBench(ctx, x, base, variant),
  },
  {
    id: "bridge_rail",
    weights: [4, 30, 4, 2, 2],
    draw: (ctx, x, base, variant) => drawBridgeRail(ctx, x, base, variant),
  },
  {
    id: "planter",
    weights: [10, 10, 8, 14, 10],
    draw: (ctx, x, base, variant) => drawPlanter(ctx, x, base, variant),
  },
  {
    id: "news_stand",
    weights: [2, 3, 10, 3, 4],
    draw: (ctx, x, base, variant) => drawNewsStand(ctx, x, base, variant),
  },
  {
    id: "bike_rack",
    weights: [3, 6, 4, 12, 4],
    draw: (ctx, x, base, variant) => drawBikeRack(ctx, x, base, variant),
  },
  {
    id: "flower_stall",
    weights: [8, 4, 8, 6, 8],
    draw: (ctx, x, base, variant) => drawFlowerStall(ctx, x, base, variant),
  },
  {
    id: "food_cart",
    weights: [2, 4, 10, 8, 10],
    draw: (ctx, x, base, variant) => drawFoodCart(ctx, x, base, variant),
  },
  {
    id: "fountain",
    weights: [2, 4, 6, 8, 2],
    draw: (ctx, x, base, variant) => drawFountain(ctx, x, base, variant),
  },
  {
    id: "post_box",
    weights: [5, 6, 6, 4, 6],
    draw: (ctx, x, base, variant) => drawPostBox(ctx, x, base, variant),
  },
];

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
  propSpacing: 210,
  streetSign: { board: "#1c6b4a", edge: "#f4f8f2", text: "#f7faf5", post: "#202b36" },
  elements: CITY_ELEMENTS,
  drawFar,
  drawVerge,
};
