// London roadside catalog. Every element is grounded on its terrain contact
// point (0, 0) and painted with deterministic pixel primitives (no random,
// no wall-clock). Animated elements receive `t` from the catalog closure via
// `animTime(anim)`: t = 0 is the static rest pose used by previews and by
// reduced-motion riders, and every motion loops smoothly from that pose.
import { animTime, drawPixelWord } from "../kit";
import { px, line, pixelCircle, wrapMod } from "../../pixel";
import type { Ctx, BiomeElement } from "../../types";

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

// London pillar boxes are pillar-box red in every livery variant.
const POST_BOX_COLORS = ["#c9564f", "#b8453f", "#d2635a", "#a83a35"];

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

// ---- London additions ------------------------------------------------------

// Rotating wheel shared by the bus and black cab: chunky tyre, steel hub and
// four quarter-turn lugs. At t = 0 the lugs sit on the axes (rest pose).
function drawRoadWheel(
  ctx: Ctx,
  cx: number,
  cy: number,
  r: number,
  angle: number,
): void {
  pixelCircle(ctx, cx, cy, r, "#18212d");
  pixelCircle(ctx, cx, cy, Math.max(1, r - 1), "#3a4658");
  pixelCircle(ctx, cx, cy, Math.max(1, r - 2), "#8b93a3");
  const ca = Math.cos(angle) * (r - 2);
  const sa = Math.sin(angle) * (r - 2);
  px(ctx, cx + Math.round(ca), cy + Math.round(sa), 1, 1, "#18212d");
  px(ctx, cx - Math.round(ca), cy - Math.round(sa), 1, 1, "#18212d");
  px(ctx, cx - Math.round(sa), cy + Math.round(ca), 1, 1, "#5a6a7e");
  px(ctx, cx + Math.round(sa), cy - Math.round(ca), 1, 1, "#5a6a7e");
  px(ctx, cx - 1, cy - 1, 2, 2, "#d8a363");
}

function drawLondonSign(ctx: Ctx, x: number, base: number): void {
  // Iron posts with stone feet + cross brace.
  px(ctx, x - 36, base - 2, 12, 2, "#1b2430");
  px(ctx, x + 24, base - 2, 12, 2, "#1b2430");
  px(ctx, x - 33, base - 28, 5, 27, "#33465c");
  px(ctx, x - 33, base - 28, 1, 27, "#5c738c");
  px(ctx, x + 28, base - 28, 5, 27, "#33465c");
  px(ctx, x + 28, base - 28, 1, 27, "#5c738c");
  px(ctx, x - 30, base - 14, 60, 2, "#2a3a4d");
  // Navy board with gold trim and a red rule.
  px(ctx, x - 43, base - 57, 86, 29, "#0c1424");
  px(ctx, x - 42, base - 56, 84, 27, "#1d3358");
  px(ctx, x - 42, base - 56, 84, 1, "#f6c85f");
  px(ctx, x - 42, base - 30, 84, 1, "#f6c85f");
  px(ctx, x - 41, base - 54, 82, 2, "#d6493f");
  px(ctx, x - 41, base - 33, 82, 1, "#16264a");
  drawPixelWord(ctx, "LONDON", x, base - 48, 2, "#f7faf5", "#d6493f");
  // Small red roundel studs at the corners + crown finial on top.
  for (const rx of [x - 38, x + 34]) {
    px(ctx, rx, base - 37, 4, 4, "#d6493f");
    px(ctx, rx + 1, base - 36, 2, 2, "#f7faf5");
  }
  px(ctx, x - 4, base - 61, 8, 4, "#f6c85f");
  px(ctx, x - 6, base - 62, 2, 3, "#f6c85f");
  px(ctx, x + 4, base - 62, 2, 3, "#f6c85f");
  px(ctx, x - 1, base - 62, 2, 2, "#ffe7a3");
}

// Red double-decker bus (dynamic: wheels turn, diesel idle bob, headlight
// pulse and a soft exhaust puff trailing from the rear).
function drawDoubleDecker(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  px(ctx, x - 28, base - 1, 57, 2, "rgba(0,0,0,0.28)");
  // Wheels stay planted on the road while the body idles.
  const wheelAngle = t * 3.4 + variant * 0.7;
  drawRoadWheel(ctx, x - 15, base - 5, 5, wheelAngle);
  drawRoadWheel(ctx, x + 15, base - 5, 5, wheelAngle + 0.4);
  // Exhaust puff trails behind (right) and loops every few seconds.
  const puff = wrapMod(t * 0.55 + variant * 0.27, 1);
  if (t > 0) {
    px(ctx, x + 29 + Math.round(puff * 5), base - 9 - Math.round(puff * 4), 2, 2, "rgba(240,236,228,0.42)");
    px(ctx, x + 31 + Math.round(puff * 8), base - 12 - Math.round(puff * 6), 2, 2, "rgba(240,236,228,0.24)");
  }
  // Diesel idle shake, one logical pixel on alternate beats.
  const idle = t > 0 && Math.sin(t * 8.5 + variant * 1.7) > 0.6 ? -1 : 0;
  const y = base + idle;
  // Two-storey red body with roof cap, cream band and shadowed skirt.
  px(ctx, x - 27, y - 37, 54, 28, "#d6493f");
  px(ctx, x - 27, y - 37, 54, 2, "#f47a6b");
  px(ctx, x - 25, y - 39, 50, 2, "#e8695c");
  px(ctx, x - 25, y - 39, 50, 1, "#ff9284");
  px(ctx, x - 27, y - 24, 54, 2, "#f1e4cf");
  px(ctx, x - 27, y - 13, 54, 4, "#a83a35");
  px(ctx, x + 23, y - 37, 4, 28, "rgba(0,0,0,0.16)");
  // Front bonnet bulge (facing left) and rear platform.
  px(ctx, x - 29, y - 16, 3, 9, "#c7362f");
  px(ctx, x - 29, y - 16, 3, 1, "#e8695c");
  px(ctx, x + 25, y - 12, 3, 6, "#a83a35");
  // Upper deck windows with a warm-lit mix.
  for (let i = 0; i < 6; i++) {
    const wx = x - 23 + i * 8;
    const lit = wrapMod(i + variant, 3) === 0;
    px(ctx, wx, y - 34, 6, 7, "#22344d");
    px(ctx, wx + 1, y - 33, 4, 5, lit ? "#f6d38c" : "#3d5876");
    px(ctx, wx + 1, y - 33, 4, 1, lit ? "#ffe9b3" : "#6286a6");
  }
  // Lower deck windows + folding door at the front.
  px(ctx, x - 25, y - 22, 8, 9, "#22344d");
  px(ctx, x - 24, y - 21, 6, 7, variant % 2 === 0 ? "#f6d38c" : "#3d5876");
  for (let i = 0; i < 4; i++) {
    const wx = x - 14 + i * 8;
    px(ctx, wx, y - 22, 7, 6, "#22344d");
    px(ctx, wx + 1, y - 21, 5, 4, wrapMod(i + variant, 4) === 1 ? "#ffe7a3" : "#3d5876");
  }
  // Side advert panel lettered LONDON, destination blind, lights.
  px(ctx, x - 15, y - 19, 31, 5, "#f1e4cf");
  drawPixelWord(ctx, "LONDON", x + 0.5, y - 18, 1, "#22344d");
  px(ctx, x - 25, y - 36, 18, 2, "#1a2236");
  px(ctx, x - 23, y - 36, 3, 1, "#f6c85f");
  px(ctx, x - 18, y - 36, 6, 1, "#f6c85f");
  px(ctx, x - 10, y - 36, 2, 1, "#f6c85f");
  const lampPulse = t > 0 && Math.sin(t * 4.2 + variant) > 0.2;
  px(ctx, x - 29, y - 18, 2, 2, "#fff0b8");
  if (lampPulse) px(ctx, x - 30, y - 18, 1, 2, "rgba(255,240,184,0.6)");
  px(ctx, x + 26, y - 16, 2, 2, "#ffb0a4");
  px(ctx, x - 27, y - 28, 2, 2, wrapMod(Math.floor(t * 2.2 + variant), 2) === 0 ? "#f6c85f" : "#7a5a2a");
}

// Classic black cab (dynamic: wheels turn, TAXI lamp pulses, exhaust puff).
function drawBlackCab(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  px(ctx, x - 23, base - 1, 47, 2, "rgba(0,0,0,0.28)");
  const wheelAngle = t * 4.2 + variant * 0.9;
  drawRoadWheel(ctx, x - 11, base - 4, 4, wheelAngle);
  drawRoadWheel(ctx, x + 11, base - 4, 4, wheelAngle + 0.5);
  if (t > 0) {
    const puff = wrapMod(t * 0.6 + variant * 0.31, 1);
    px(ctx, x + 23 + Math.round(puff * 4), base - 8 - Math.round(puff * 4), 2, 2, "rgba(240,236,228,0.34)");
  }
  // Lower body: long bonnet to the left, boot to the right.
  px(ctx, x - 21, base - 13, 42, 8, "#1d2430");
  px(ctx, x - 21, base - 13, 42, 2, "#3a4658");
  px(ctx, x - 21, base - 7, 42, 2, "#0f141c");
  px(ctx, x - 24, base - 12, 4, 6, "#1d2430");
  px(ctx, x - 24, base - 12, 4, 1, "#3a4658");
  px(ctx, x - 26, base - 10, 2, 3, "#1d2430");
  // Upright cabin with rounded roof.
  px(ctx, x - 13, base - 22, 24, 10, "#1d2430");
  px(ctx, x - 12, base - 23, 22, 2, "#3a4658");
  px(ctx, x - 12, base - 23, 22, 1, "#4f5d73");
  px(ctx, x - 15, base - 20, 2, 6, "#1d2430");
  // Glass: windscreen, rear window and pillar.
  px(ctx, x - 12, base - 20, 8, 6, "#a9c8ce");
  px(ctx, x - 12, base - 20, 8, 1, "#d5e8ea");
  px(ctx, x - 2, base - 20, 10, 6, "#a9c8ce");
  px(ctx, x - 2, base - 20, 10, 1, "#d5e8ea");
  px(ctx, x - 4, base - 20, 2, 6, "#1d2430");
  // Door seam, handle, front grille and headlight.
  px(ctx, x + 8, base - 13, 1, 7, "#0f141c");
  px(ctx, x + 9, base - 13, 2, 1, "#8b93a3");
  px(ctx, x - 23, base - 12, 2, 2, "#8b93a3");
  px(ctx, x - 22, base - 11, 2, 1, "#fff0b8");
  if (t > 0 && Math.sin(t * 4.6 + variant) > 0.3) px(ctx, x - 23, base - 11, 1, 1, "#ffe7a3");
  // Amber TAXI roof lamp (pulses gently).
  px(ctx, x - 5, base - 26, 10, 3, "#22344d");
  px(ctx, x - 4, base - 25, 8, 1, "#f6c85f");
  const pulse = t > 0 ? Math.sin(t * 3.6 + variant * 1.3) > -0.1 : true;
  px(ctx, x - 2, base - 25, 4, 1, pulse ? "#ffe7a3" : "#a8823a");
}

// London Underground roundel station sign on a pole (dynamic signal lamp).
function drawTubeStation(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const cy = base - 34;
  px(ctx, x - 12, base - 1, 24, 2, "rgba(0,0,0,0.26)");
  // Pole and plinth planted on the pavement.
  px(ctx, x - 5, base - 3, 11, 3, "#172132");
  px(ctx, x - 2, cy + 10, 4, base - (cy + 10) - 2, "#202b36");
  px(ctx, x - 2, cy + 10, 1, base - (cy + 10) - 2, "#3a4f66");
  // Signal lamp on top of the roundel (pulses softly when animated).
  const lampOn = t > 0 ? Math.sin(t * 3.1 + variant * 1.4) > -0.2 : true;
  px(ctx, x - 3, cy - 19, 6, 4, "#22344d");
  px(ctx, x - 2, cy - 18, 4, 2, lampOn ? "#ffe7a3" : "#7a5a2a");
  px(ctx, x - 2, cy - 18, 2, 1, lampOn ? "#fff7d6" : "#8a6a3a");
  // Red ring (point-sampled so the middle stays crisp white/blue).
  for (let dy = -13; dy <= 13; dy++) {
    for (let dx = -13; dx <= 13; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 <= 169 && d2 >= 81) {
        const shade = dx > 5 || dy > 6;
        px(ctx, x + dx, cy + dy, 1, 1, shade ? "#b3302b" : "#d6493f");
      }
    }
  }
  pixelCircle(ctx, x, cy, 9, "#f4f0e6");
  // Blue name bar with white UNDERGROUND lettering, in front of the ring.
  px(ctx, x - 30, cy - 5, 60, 10, "#10357a");
  px(ctx, x - 30, cy - 5, 60, 1, "#1d4f9e");
  px(ctx, x - 30, cy + 4, 60, 1, "#0b2558");
  drawPixelWord(ctx, "UNDERGROUND", x, cy - 3, 1, "#f7faf5");
  // Variant plaque under the bar.
  if (variant % 2 === 0) {
    px(ctx, x - 7, cy + 11, 14, 5, "#f1e4cf");
    px(ctx, x - 5, cy + 12, 10, 1, "#22344d");
    px(ctx, x - 5, cy + 14, 6, 1, "#7a6a58");
  }
}

// Red K6 telephone box (dynamic: interior lamp glow breathes).
function drawTelephoneBox(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const red = "#c7362f";
  const redHi = "#e0503f";
  const redLo = "#9e2a25";
  px(ctx, x - 11, base - 1, 23, 2, "rgba(0,0,0,0.28)");
  // Plinth and body.
  px(ctx, x - 10, base - 4, 20, 3, redLo);
  px(ctx, x - 9, base - 36, 18, 33, red);
  px(ctx, x - 9, base - 36, 2, 33, redHi);
  px(ctx, x + 7, base - 36, 2, 33, redLo);
  // Domed roof with highlight rows and crown emblem.
  px(ctx, x - 11, base - 39, 22, 3, red);
  px(ctx, x - 10, base - 41, 20, 2, redHi);
  px(ctx, x - 7, base - 43, 14, 2, redHi);
  px(ctx, x - 7, base - 43, 14, 1, "#ff9284");
  px(ctx, x - 2, base - 38, 4, 2, "#f6c85f");
  px(ctx, x - 1, base - 39, 2, 1, "#ffe7a3");
  // Cream TELEPHONE header band with red speckle letters.
  px(ctx, x - 8, base - 34, 16, 4, "#f4efe4");
  px(ctx, x - 7, base - 34, 14, 1, "#d6cbb6");
  for (let i = 0; i < 6; i++) px(ctx, x - 6 + i * 2, base - 32, 1, 2, "#202b36");
  // Door glazing: 3 x 4 panes with a breathing interior glow.
  const glow = t > 0 ? 0.5 + 0.5 * Math.sin(t * 2.4 + variant * 1.1) : 0.7;
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      const gx = x - 7 + col * 5;
      const gy = base - 28 + row * 5;
      px(ctx, gx, gy, 4, 4, "#22344d");
      const lit = glow > 0.35 + (row + col) * 0.08;
      px(ctx, gx, gy, 4, 3, lit ? "#f6d38c" : "#4a6a86");
      if (lit) px(ctx, gx, gy, 4, 1, "#ffe7a3");
    }
  }
  // Handle + door seam.
  px(ctx, x + 1, base - 14, 1, 6, redLo);
  px(ctx, x + 2, base - 12, 1, 3, "#f6c85f");
  px(ctx, x - 8, base - 8, 16, 1, redLo);
}

// King's Guard sentry (dynamic: marching in place, bearskin plume sways).
function drawRoyalGuard(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  px(ctx, x - 11, base - 1, 23, 2, "rgba(0,0,0,0.28)");
  // Stone sentry plinth.
  px(ctx, x - 9, base - 4, 18, 3, "#6a7283");
  px(ctx, x - 9, base - 4, 18, 1, "#9aa4b4");
  px(ctx, x - 10, base - 2, 20, 2, "#4a5364");
  // March in place: each boot lifts on its half of the beat.
  const step = t > 0 ? Math.sin(t * 5.2) : 0;
  const liftL = step > 0.35 ? -1 : 0;
  const liftR = step < -0.35 ? -1 : 0;
  // Trousers run from the tunic hem down to the boots (boots lift by 1px).
  px(ctx, x - 5, base - 19, 4, 13 + liftL, "#141a26");
  px(ctx, x + 1, base - 19, 4, 13 + liftR, "#141a26");
  px(ctx, x - 5, base - 19, 1, 13 + liftL, "#26303f");
  px(ctx, x + 1, base - 19, 1, 13 + liftR, "#26303f");
  px(ctx, x - 6, base - 6 + liftL, 6, 2, "#0b0f17");
  px(ctx, x, base - 6 + liftR, 6, 2, "#0b0f17");
  // Upper body bobs one pixel on the beat.
  const bob = t > 0 && Math.abs(step) > 0.55 ? -1 : 0;
  const y = base + bob;
  // Rifle at the right shoulder (bayonet catches the light).
  px(ctx, x + 9, y - 34, 2, 25, "#3a2b2a");
  px(ctx, x + 9, y - 34, 1, 25, "#6b4a2f");
  px(ctx, x + 9, y - 39, 1, 5, "#cfd8e3");
  px(ctx, x + 7, y - 30, 3, 1, "#e8b58b");
  // Red tunic, white belt with brass buckle, gold buttons, arms.
  px(ctx, x - 7, y - 30, 14, 13, "#c7362f");
  px(ctx, x - 7, y - 30, 14, 2, "#e0503f");
  px(ctx, x + 4, y - 28, 3, 11, "#a82a24");
  px(ctx, x - 9, y - 29, 2, 9, "#a82a24");
  px(ctx, x + 7, y - 29, 2, 9, "#a82a24");
  px(ctx, x - 9, y - 21, 3, 2, "#f4efe4");
  px(ctx, x + 7, y - 21, 3, 2, "#f4efe4");
  px(ctx, x - 7, y - 20, 14, 2, "#f4efe4");
  px(ctx, x - 1, y - 20, 3, 2, "#f6c85f");
  for (const by of [y - 28, y - 25, y - 22]) px(ctx, x - 1, by, 2, 1, "#f6c85f");
  // Face under the bearskin: eyes, nose glint and gold chin strap.
  px(ctx, x - 4, y - 35, 8, 6, "#e8b58b");
  px(ctx, x - 4, y - 35, 8, 1, "#c99a6a");
  px(ctx, x - 3, y - 33, 1, 1, "#141a26");
  px(ctx, x + 2, y - 33, 1, 1, "#141a26");
  px(ctx, x - 4, y - 32, 8, 1, "#f6c85f");
  // Tall black bearskin with a soft sheen.
  px(ctx, x - 6, y - 49, 12, 14, "#141a26");
  px(ctx, x - 7, y - 46, 14, 10, "#141a26");
  px(ctx, x - 5, y - 48, 9, 1, "#141a26");
  px(ctx, x - 5, y - 47, 2, 9, "#2a3342");
  px(ctx, x + 3, y - 45, 2, 8, "#0b0f17");
  // Plume on the right cheek of the bearskin, swaying with the march.
  const plume = t > 0 ? Math.round(Math.sin(t * 5.2 + 0.8)) : 0;
  px(ctx, x + 5, y - 47, 3, 3, "#f4efe4");
  px(ctx, x + 6 + plume, y - 45, 2, 4, "#f4efe4");
  px(ctx, x + 6 + plume, y - 42, 1, 2, variant % 2 === 0 ? "#f4efe4" : "#f6c85f");
  px(ctx, x + 5, y - 47, 1, 2, "#ffffff");
  // Little red sash detail varies by variant.
  if (variant % 2 === 1) px(ctx, x - 7, y - 27, 3, 1, "#f6c85f");
}

// Pigeon flock on the pavement (dynamic: pecking, wing flaps, head turns).
function drawLondonPigeon(
  ctx: Ctx,
  px0: number,
  base: number,
  seed: number,
  t: number,
  faceRight: boolean,
): void {
  const dir = faceRight ? -1 : 1;
  const peck = t > 0 ? Math.max(0, Math.sin(t * 4.4 + seed * 1.9)) : 0;
  const hop = t > 0 && Math.sin(t * 2.1 + seed * 2.3) > 0.86 ? -1 : 0;
  const flap = t > 0 && Math.sin(t * 6.2 + seed * 1.3) > 0.7;
  const y = base + hop;
  // Feet.
  px(ctx, px0 - 1, y - 3, 1, 3, "#d9774f");
  px(ctx, px0 + 2, y - 3, 1, 3, "#d9774f");
  px(ctx, px0 - 2, y - 1, 2, 1, "#d9774f");
  px(ctx, px0 + 2, y - 1, 2, 1, "#d9774f");
  // Plump grey body, pale wing bar, darker belly and tail.
  px(ctx, px0 - 4, y - 8, 9, 5, "#8496aa");
  px(ctx, px0 - 4, y - 8, 9, 1, "#b3c0cf");
  px(ctx, px0 - 3, y - 4, 7, 1, "#5f7188");
  // Tail fans out on the side opposite the head.
  const tailX = dir > 0 ? px0 + 3 : px0 - 8;
  px(ctx, tailX, y - 7, 5, 2, "#5f7188");
  px(ctx, dir > 0 ? tailX + 4 : tailX, y - 8, 2, 1, "#3f4f63");
  if (flap) {
    // Raised wing on the wing beat.
    px(ctx, px0 + 1 * dir, y - 11, 5, 3, "#a9b8c9");
    px(ctx, px0 + 1 * dir, y - 12, 3, 1, "#d5dee8");
  }
  // Head dips forward/down to peck at crumbs.
  const hx = px0 - 5 * dir - (dir > 0 ? 0 : 3);
  const hy = y - 9 + Math.round(peck * 5);
  px(ctx, hx, hy, 4, 4, "#52657a");
  px(ctx, hx + 1, hy + 1, 2, 1, "#4f9a8a");
  px(ctx, hx + 1, hy, 2, 1, "#3d7f7a");
  px(ctx, hx - 2 * dir + (dir > 0 ? 0 : 1), hy + 1, 2, 1, "#e0a458");
  px(ctx, hx + (dir > 0 ? 1 : 2), hy + 1, 1, 1, "#f6c85f");
}

function drawLondonPigeons(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  px(ctx, x - 24, base - 1, 49, 2, "rgba(0,0,0,0.2)");
  // Scattered crumbs on the pavement.
  const crumbs: readonly [number, number, string][] = [
    [-12, -1, "#f0d27a"],
    [-6, -2, "#e7c05c"],
    [3, -1, "#f0d27a"],
    [9, -2, "#d9b65f"],
    [15, -1, "#f0d27a"],
  ];
  for (const [cx, cy, col] of crumbs) px(ctx, x + cx, base + cy, 2, 1, col);
  // Three to five birds depending on the variant, some facing each other.
  const spots: readonly [number, number, boolean][] =
    variant === 2
      ? [
          [-17, 0.3, false],
          [-7, 1.4, true],
          [2, 2.6, false],
          [11, 3.3, true],
          [19, 4.5, false],
        ]
      : variant === 1
        ? [
            [-14, 0.6, false],
            [-2, 2.1, true],
            [12, 3.4, false],
          ]
        : [
            [-15, 0.4, false],
            [-4, 1.7, true],
            [8, 2.8, false],
            [17, 4.1, true],
          ];
  for (const [ox, seed, faceRight] of spots) {
    drawLondonPigeon(ctx, x + ox, base - 1, seed + variant * 0.7, t, faceRight);
  }
}

// Thames swan with wake ripples (dynamic: bobs on the water, neck sways).
function drawThamesSwan(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const grey = variant === 1;
  const feather = grey ? "#c4c0b4" : "#f7f7f2";
  const shade = grey ? "#9a958a" : "#cfd8e4";
  // Thames water patch anchored to the verge.
  px(ctx, x - 20, base - 4, 40, 4, "#3d7fa6");
  px(ctx, x - 20, base - 4, 40, 1, "#6fb2d2");
  px(ctx, x - 20, base - 1, 40, 1, "#2d6488");
  px(ctx, x - 16, base - 3, 7, 1, "#9ad2e8");
  px(ctx, x + 8, base - 2, 6, 1, "#7fc4e0");
  const bob = t > 0 ? Math.round(Math.sin(t * 1.9 + variant * 1.1)) : 0;
  const sway = t > 0 ? Math.round(Math.sin(t * 1.25 + variant * 0.7) * 1.4) : 0;
  const y = base - 4 + bob;
  // Body: raised tail at left, full breast, folded wing shading.
  px(ctx, x - 10, y - 7, 6, 3, feather);
  px(ctx, x - 12, y - 9, 3, 3, feather);
  px(ctx, x - 9, y - 9, 12, 7, feather);
  px(ctx, x - 6, y - 10, 10, 8, feather);
  px(ctx, x - 6, y - 5, 11, 2, shade);
  px(ctx, x - 2, y - 7, 6, 2, shade);
  px(ctx, x - 8, y - 9, 6, 1, "#ffffff");
  // S-curved neck rising from the breast, head + orange bill with black knob.
  px(ctx, x + 4, y - 14 + sway, 3, 6, feather);
  px(ctx, x + 3, y - 15 + sway, 4, 2, feather);
  px(ctx, x + 2, y - 12 + sway, 3, 3, feather);
  px(ctx, x + 5, y - 18 + sway, 5, 3, feather);
  px(ctx, x + 5, y - 16 + sway, 5, 1, shade);
  px(ctx, x + 10, y - 17 + sway, 3, 2, "#e08a3c");
  px(ctx, x + 9, y - 18 + sway, 1, 2, "#2a2a2a");
  px(ctx, x + 7, y - 17 + sway, 1, 1, "#22344d");
  // Animated wake glints sliding behind the bird.
  for (let i = 0; i < 3; i++) {
    const gx = x - 16 + i * 11 + (t > 0 ? Math.round(Math.sin(t * 2.2 + i * 1.4) * 2) : 0);
    px(ctx, gx, base - 3 + (i % 2), 4, 1, i % 2 === 0 ? "#9ad2e8" : "#7fc4e0");
  }
  // Reed clump behind the swan on even variants.
  if (variant % 2 === 0) {
    px(ctx, x + 17, base - 20, 1, 20, "#3f6d5f");
    px(ctx, x + 19, base - 17, 1, 17, "#4f816d");
    px(ctx, x + 17, base - 22, 2, 3, "#6b4a2f");
    px(ctx, x + 19, base - 19, 2, 3, "#6b4a2f");
  }
}

// Thames sailing barge (dynamic: bobs, flag flutters, wake slides past).
function drawThamesBarge(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  // Water band.
  px(ctx, x - 28, base - 4, 56, 4, "#3d7fa6");
  px(ctx, x - 28, base - 4, 56, 1, "#6fb2d2");
  px(ctx, x - 28, base - 1, 56, 1, "#2d6488");
  const bob = t > 0 ? Math.round(Math.sin(t * 1.6 + variant * 1.3)) : 0;
  const y = base - 4 + bob;
  // Hull: tan deck rail, dark timber sides, red stripe, bow + stern rise.
  px(ctx, x - 22, y - 2, 7, 2, "#33241d");
  px(ctx, x + 16, y - 2, 7, 2, "#33241d");
  px(ctx, x - 21, y - 6, 42, 6, "#4a3328");
  px(ctx, x - 23, y - 4, 46, 2, "#3a2b22");
  px(ctx, x - 21, y - 6, 42, 1, "#8a6243");
  px(ctx, x - 19, y - 4, 38, 1, "#b8453f");
  px(ctx, x + 16, y - 6, 5, 4, "#33241d");
  // Mast, rigging and tan mainsail with a red-brown topsail.
  px(ctx, x - 4, y - 42, 2, 37, "#3a2b22");
  px(ctx, x - 4, y - 42, 1, 37, "#6b4a2f");
  line(ctx, x - 3, y - 42, x + 21, y - 6, "rgba(58,43,34,0.75)", 1);
  line(ctx, x - 4, y - 42, x - 22, y - 6, "rgba(58,43,34,0.75)", 1);
  for (let r = 0; r < 7; r++) {
    px(ctx, x - 2, y - 42 + r, 4 + Math.round(r * 2.1), 1, "#c96f4f");
  }
  for (let r = 0; r < 20; r++) {
    const w = 7 + Math.round(r * 0.72);
    px(ctx, x - 2, y - 34 + r, w, 1, r % 5 === 4 ? "#b8854a" : "#d9a86a");
  }
  px(ctx, x - 2, y - 34, 3, 1, "#f0c98a");
  px(ctx, x + 17, y - 20, 2, 6, "#b8854a");
  // Pennant at the masthead flutters on the wind.
  const flut = t > 0 ? Math.round(Math.sin(t * 5.5 + variant)) : 0;
  px(ctx, x - 8, y - 41, 5, 2, "#b8453f");
  px(ctx, x - 11, y - 41 + flut, 3, 2, "#d6493f");
  px(ctx, x - 9, y - 40 + flut, 2, 1, "#f1e4cf");
  // Wake dashes sliding out from the hull.
  for (let i = 0; i < 4; i++) {
    const gx = x - 24 + i * 15 + (t > 0 ? Math.round(Math.sin(t * 2.0 + i * 1.1) * 2) : 0);
    px(ctx, gx, base - 3, 5, 1, i % 2 === 0 ? "#9ad2e8" : "#7fc4e0");
  }
}

// Red London bus-stop flag with roundel and timetable (dynamic: request-stop
// beacon pulses, timetable corner lifts in the breeze).
function drawBusStop(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const cy = base - 44;
  px(ctx, x - 5, base - 2, 10, 2, "rgba(0,0,0,0.26)");
  // Pole planted on the pavement.
  px(ctx, x - 4, base - 3, 9, 3, "#172132");
  px(ctx, x - 2, cy + 8, 4, base - (cy + 8) - 2, "#202b36");
  px(ctx, x - 2, cy + 8, 1, base - (cy + 8) - 2, "#3a4f66");
  // Beacon cap on top of the pole.
  const on = t > 0 ? Math.sin(t * 3.4 + variant * 1.7) > 0 : variant % 2 === 0;
  px(ctx, x - 3, cy - 15, 6, 4, "#22344d");
  px(ctx, x - 2, cy - 14, 4, 2, on ? "#ffe7a3" : "#7a5a2a");
  // Roundel: white disc, red ring, blue bar with BUS lettering.
  pixelCircle(ctx, x, cy, 10, "#d6493f");
  pixelCircle(ctx, x, cy, 7, "#f4f0e6");
  px(ctx, x - 10, cy - 3, 20, 6, "#10357a");
  px(ctx, x - 10, cy - 3, 20, 1, "#1d4f9e");
  drawPixelWord(ctx, "BUS", x, cy - 3, 1, "#f7faf5");
  // Timetable case hanging under the roundel.
  px(ctx, x - 8, base - 31, 16, 11, "#202b36");
  px(ctx, x - 7, base - 30, 14, 9, "#f1e4cf");
  px(ctx, x - 7, base - 30, 14, 2, "#c7362f");
  px(ctx, x - 5, base - 27, 10, 1, "#22344d");
  px(ctx, x - 5, base - 25, 7, 1, "#7a6a58");
  px(ctx, x - 5, base - 23, 9, 1, "#7a6a58");
  // The loose timetable corner lifts by a pixel on windy beats.
  const lift = t > 0 && Math.sin(t * 4.1 + variant) > 0.4 ? 1 : 0;
  px(ctx, x + 5, base - 22 - lift, 3, 1, "#d6cbb6");
  // Small operator plate on the pole.
  px(ctx, x - 3, base - 19, 7, 4, "#f1e4cf");
  px(ctx, x - 2, base - 18, 5, 1, "#c7362f");
  px(ctx, x - 2, base - 16, 3, 1, "#7a6a58");
}

// Street busker with guitar and drifting musical notes (dynamic: strumming
// hand, nodding head, notes rising and fading from the guitar).
function drawStreetMusician(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const coat = ["#3f6d8a", "#7a5a8a", "#4a8a6a", "#b0593f"][wrapMod(variant, 4)];
  const coatHi = ["#5d8fae", "#9a7aaa", "#69aa8a", "#cf7a5f"][wrapMod(variant, 4)];
  px(ctx, x - 14, base - 1, 32, 2, "rgba(0,0,0,0.26)");
  // Open guitar case on the ground with a few coins.
  px(ctx, x + 5, base - 4, 16, 3, "#3a2b2a");
  px(ctx, x + 6, base - 5, 14, 2, "#6b4a2f");
  px(ctx, x + 7, base - 4, 12, 1, "#8a2a3a");
  px(ctx, x + 10, base - 5, 1, 1, "#f6c85f");
  px(ctx, x + 14, base - 5, 2, 1, "#ffe7a3");
  px(ctx, x + 16, base - 4, 1, 1, "#f6c85f");
  // Legs and shoes planted on the pavement.
  px(ctx, x - 5, base - 12, 4, 10, "#22344d");
  px(ctx, x + 1, base - 12, 4, 10, "#22344d");
  px(ctx, x - 6, base - 3, 5, 2, "#141a26");
  px(ctx, x + 1, base - 3, 5, 2, "#141a26");
  // Coat with scarf.
  px(ctx, x - 6, base - 24, 12, 13, coat);
  px(ctx, x - 6, base - 24, 3, 13, coatHi);
  px(ctx, x - 6, base - 24, 12, 2, "#f6c85f");
  px(ctx, x + 4, base - 22, 2, 3, "#f6c85f");
  // Nodding head with hat or beanie.
  const nod = t > 0 && Math.sin(t * 4.6) > 0.45 ? 1 : 0;
  px(ctx, x - 4, base - 31 + nod, 8, 7, "#e8b58b");
  px(ctx, x - 4, base - 31 + nod, 8, 1, "#c99a6a");
  px(ctx, x - 2, base - 29 + nod, 1, 1, "#22344d");
  px(ctx, x + 2, base - 29 + nod, 1, 1, "#22344d");
  if (variant % 2 === 0) {
    px(ctx, x - 5, base - 34 + nod, 10, 3, "#3a2b2a");
    px(ctx, x - 6, base - 32 + nod, 12, 1, "#3a2b2a");
  } else {
    px(ctx, x - 5, base - 34 + nod, 10, 4, "#c7362f");
    px(ctx, x - 4, base - 35 + nod, 8, 1, "#e0503f");
    px(ctx, x - 1, base - 35 + nod, 2, 1, "#f6c85f");
  }
  // Guitar: rounded body on the hip, neck angled up to the right.
  pixelCircle(ctx, x - 1, base - 17, 5, "#3a2b2a");
  pixelCircle(ctx, x - 1, base - 17, 4, "#d9a05a");
  pixelCircle(ctx, x - 2, base - 18, 2, "#e8b877");
  pixelCircle(ctx, x, base - 17, 1, "#3a2b2a");
  px(ctx, x + 3, base - 20, 12, 2, "#5b4030");
  px(ctx, x + 3, base - 21, 12, 1, "#8a6243");
  px(ctx, x + 14, base - 22, 3, 4, "#3a2b2a");
  px(ctx, x + 15, base - 24, 1, 2, "#cfd8e3");
  // Strumming arm: the hand crosses the strings on every beat.
  const strum = t > 0 ? Math.round(Math.sin(t * 8.6)) : 0;
  px(ctx, x + 2, base - 25, 2, 5, coat);
  px(ctx, x + 2 + strum, base - 20, 4, 2, "#e8b58b");
  px(ctx, x + 2 + strum, base - 21, 4, 1, "#c99a6a");
  // Left arm reaching along the guitar neck.
  px(ctx, x - 6, base - 25, 4, 3, coat);
  px(ctx, x + 8, base - 22, 3, 2, "#e8b58b");
  // Three notes rise from the soundhole, drift and fade in a steady loop.
  for (let i = 0; i < 3; i++) {
    const p = wrapMod(t * 0.36 + i / 3, 1);
    const nx = x - 10 - i * 4 + (t > 0 ? Math.round(Math.sin(t * 2 + i * 2.1) * 2) : 0);
    const ny = base - 25 - Math.round(p * 24);
    ctx.save();
    ctx.globalAlpha = Math.max(0, 0.95 - p * 0.75);
    const col = i % 2 === 0 ? "#f1e4cf" : "#f6c85f";
    px(ctx, nx, ny, 3, 2, col);
    px(ctx, nx + 2, ny - 4, 1, 5, col);
    px(ctx, nx + 3, ny - 4, 2, 1, col);
    if (i === 1) {
      px(ctx, nx + 6, ny - 8, 3, 2, col);
      px(ctx, nx + 8, ny - 12, 1, 5, col);
      px(ctx, nx + 9, ny - 12, 2, 1, col);
    }
    ctx.restore();
  }
}

export const CITY_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "london-sign",
    weights: [4, 4, 4, 4, 4],
    placement: "start",
    draw: (ctx, x, base) => drawLondonSign(ctx, x, base),
  },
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
  // ---- London non-building + dynamic elements ----
  {
    id: "double_decker",
    weights: [7, 9, 6, 5, 8],
    draw: (ctx, x, base, variant, anim) =>
      drawDoubleDecker(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "black_cab",
    weights: [9, 8, 10, 7, 10],
    draw: (ctx, x, base, variant, anim) =>
      drawBlackCab(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "tube_station",
    weights: [6, 4, 7, 5, 6],
    draw: (ctx, x, base, variant, anim) =>
      drawTubeStation(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "telephone_box",
    weights: [5, 4, 6, 4, 5],
    draw: (ctx, x, base, variant, anim) =>
      drawTelephoneBox(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "royal_guard",
    weights: [2, 3, 7, 2, 8],
    draw: (ctx, x, base, variant, anim) =>
      drawRoyalGuard(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "london_pigeons",
    weights: [8, 7, 8, 9, 8],
    draw: (ctx, x, base, variant, anim) =>
      drawLondonPigeons(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "thames_swan",
    weights: [8, 9, 4, 5, 3],
    draw: (ctx, x, base, variant, anim) =>
      drawThamesSwan(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "thames_barge",
    weights: [7, 7, 2, 2, 2],
    draw: (ctx, x, base, variant, anim) =>
      drawThamesBarge(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "bus_stop",
    weights: [6, 7, 7, 4, 5],
    draw: (ctx, x, base, variant, anim) =>
      drawBusStop(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "street_musician",
    weights: [5, 4, 8, 6, 4],
    draw: (ctx, x, base, variant, anim) =>
      drawStreetMusician(ctx, x, base, variant, animTime(anim)),
  },
];
