import { drawPixelWord } from "./kit";
import { line, pixelCircle, px, wrapMod } from "../pixel";
import type { Biome, BiomeElement, Ctx } from "../types";

interface PineTone {
  dark: string;
  deep: string;
  mid: string;
  hi: string;
  trunk: string;
  trunkHi: string;
}

const PINE_TONES: readonly PineTone[] = [
  { dark: "#143b32", deep: "#0f2f29", mid: "#1f5946", hi: "#4fd1c5", trunk: "#5b3d2a", trunkHi: "#8a6243" },
  { dark: "#17422f", deep: "#123326", mid: "#256649", hi: "#7fe0a8", trunk: "#6b4a2f", trunkHi: "#a0764c" },
  { dark: "#123a3e", deep: "#0d2c30", mid: "#1d5858", hi: "#62c9c0", trunk: "#5b3d2a", trunkHi: "#8a6243" },
  { dark: "#1c4632", deep: "#163a2a", mid: "#2b6d46", hi: "#8ee6a8", trunk: "#6b4a2f", trunkHi: "#a0764c" },
];

// One filled trapezoid tier of a conifer: solid rows that widen toward the
// skirt, with a lit top shoulder, shaded right flank and dark underside.
function drawPineTier(
  ctx: Ctx,
  x: number,
  top: number,
  bottom: number,
  halfW: number,
  main: string,
  shade: string,
  hi: string,
): void {
  const th = bottom - top + 1;
  for (let y = top; y <= bottom; y++) {
    const t = (y - top + 1) / th;
    const w = Math.max(1, Math.round(halfW * (0.4 + 0.6 * t)));
    px(ctx, x - w, y, w * 2, 1, main);
    px(ctx, x + w - 2, y, 2, 1, shade);
    if (y === top) px(ctx, x - w + 1, y, Math.max(1, w * 2 - 4), 1, hi);
    if (y === bottom) px(ctx, x - w + 1, y, Math.max(1, w - 1), 1, shade);
  }
}

// Solid tiered conifer: every tier is a filled trapezoid, adjacent tiers
// overlap by several rows and are painted bottom-up, and the trunk rises from
// the roots into the bottom tier. The silhouette is therefore continuous from
// the tip to the ground with no background gaps inside the crown.
function drawPine(ctx: Ctx, x: number, base: number, h: number, tone: PineTone): void {
  const tiers = h >= 40 ? 4 : 3;
  const overlap = h >= 38 ? 4 : 3;
  const minTrunk = h >= 30 ? 6 : 4;
  const th = Math.max(4, Math.floor((h - minTrunk + (tiers - 1) * overlap) / tiers));
  const crownH = tiers * th - (tiers - 1) * overlap;
  const trunkH = h - crownH;
  const tw = h >= 36 ? 4 : 3;
  const tx = x - Math.floor(tw / 2);
  // Trunk: grounded, top tucked inside the bottom tier.
  px(ctx, tx, base - trunkH - 4, tw, trunkH + 4, tone.trunk);
  px(ctx, tx, base - trunkH - 4, 1, trunkH + 4, tone.trunkHi);
  px(ctx, tx + tw - 1, base - trunkH - 4, 1, trunkH + 4, "#3a2b22");
  px(ctx, tx - 1, base - 2, tw + 2, 2, tone.trunk);
  px(ctx, tx - 1, base - 2, 1, 2, tone.trunkHi);
  // Crown tiers, bottom-up, each wider than the one above.
  const crownBottom = base - trunkH;
  const bottomHalf = Math.max(5, Math.round(h * 0.28));
  for (let j = 0; j < tiers; j++) {
    const bottom = crownBottom - j * (th - overlap);
    const top = bottom - th + 1;
    const halfW = Math.max(2, bottomHalf - j * 2);
    const main = j % 2 === 0 ? tone.mid : tone.dark;
    const shade = j % 2 === 0 ? tone.dark : tone.deep;
    drawPineTier(ctx, x, top, bottom, halfW, main, shade, tone.hi);
  }
}

// Far tree-line silhouette: same solid tiers, scaled down and grounded right
// on the horizon line.
function drawFarPine(ctx: Ctx, x: number, baseY: number, h: number, half: number): void {
  const th = Math.max(3, Math.floor((h + 4) / 3));
  const crownBottom = baseY - 1;
  px(ctx, x - 1, crownBottom - 2, 2, 4, "#0f2e2b");
  for (let j = 0; j < 3; j++) {
    const bottom = crownBottom - j * (th - 2);
    const top = bottom - th + 1;
    drawPineTier(ctx, x, top, bottom, Math.max(2, half - j), "#133a35", "#0f2e2b", "#1b4a43");
  }
}

function drawLogCabin(ctx: Ctx, x: number, base: number, variant: number): void {
  const pal = CABIN_PALETTES[wrapMod(variant, CABIN_PALETTES.length)];
  px(ctx, x - 14, base - 17, 28, 17, pal.wall);
  for (let y = base - 14; y < base; y += 5) px(ctx, x - 14, y, 28, 1, pal.log);
  px(ctx, x - 14, base - 17, 28, 1, pal.roofTop);
  // Gable ends + roof.
  px(ctx, x - 17, base - 22, 34, 6, pal.roof);
  px(ctx, x - 17, base - 22, 34, 1, pal.roofTop);
  px(ctx, x - 10, base - 22, 20, 2, pal.roofTop);
  // Porch roof lip.
  px(ctx, x - 15, base - 16, 30, 2, pal.roof);
  px(ctx, x - 15, base - 16, 30, 1, pal.roofTop);
  // Window + glowing door.
  px(ctx, x - 8, base - 12, 7, 7, "#f6c85f");
  px(ctx, x - 8, base - 8, 7, 1, "#d79b3d");
  px(ctx, x - 5, base - 12, 1, 7, pal.log);
  px(ctx, x + 3, base - 14, 8, 14, pal.door);
  px(ctx, x + 5, base - 11, 4, 4, pal.glow);
  px(ctx, x + 9, base - 7, 1, 2, "#f6c85f");
  // Chimney + curl of smoke.
  px(ctx, x + 8, base - 30, 4, 9, pal.chimney);
  px(ctx, x + 7, base - 31, 6, 2, pal.log);
  px(ctx, x + 10, base - 38, 2, 3, "rgba(230,240,250,0.35)");
  px(ctx, x + 12, base - 44, 2, 4, "rgba(230,240,250,0.22)");
}

const CABIN_PALETTES = [
  { wall: "#4d392d", log: "#34251f", roof: "#6b4a2f", roofTop: "#8a6243", door: "#2f211b", glow: "#4fd1c5", chimney: "#6b4a2f" },
  { wall: "#5f4632", log: "#422f22", roof: "#7d5134", roofTop: "#a06b45", door: "#38261c", glow: "#f6c85f", chimney: "#7d5134" },
  { wall: "#4a4038", log: "#332c26", roof: "#5f5a52", roofTop: "#807a70", door: "#2a2520", glow: "#4fd1c5", chimney: "#5f5a52" },
  { wall: "#573e35", log: "#3a2721", roof: "#6a3f33", roofTop: "#8f5a49", door: "#2e1e1a", glow: "#f6c85f", chimney: "#6a3f33" },
];

function drawCabinPine(ctx: Ctx, x: number, base: number, variant: number): void {
  const h = variant % 2 === 0 ? 36 : 34;
  drawPine(ctx, x, base, h, PINE_TONES[wrapMod(variant, PINE_TONES.length)]);
}

function drawTwinPines(ctx: Ctx, x: number, base: number, variant: number): void {
  drawPine(ctx, x - 10, base, 25, PINE_TONES[wrapMod(variant + 1, PINE_TONES.length)]);
  drawPine(ctx, x + 9, base, 32, PINE_TONES[wrapMod(variant, PINE_TONES.length)]);
}

function drawTallPine(ctx: Ctx, x: number, base: number, variant: number): void {
  drawPine(ctx, x, base, 42, PINE_TONES[wrapMod(variant, PINE_TONES.length)]);
  // Understory shrubs rooted either side of the trunk.
  pixelCircle(ctx, x - 14, base - 4, 4, "#285c4b");
  pixelCircle(ctx, x - 15, base - 5, 2, "#3a8a6a");
  pixelCircle(ctx, x + 14, base - 3, 3, "#3a7a58");
  px(ctx, x + 12, base - 4, 2, 1, "#58a878");
  px(ctx, x - 20, base - 3, 1, 3, "#3c8a63");
  px(ctx, x + 18, base - 2, 1, 2, "#3c8a63");
}

const SIGN_WORDS = ["PINE", "PUMP"];

function drawSignpost(ctx: Ctx, x: number, base: number, variant: number): void {
  // Weather-beaten post.
  px(ctx, x - 1, base - 18, 2, 18, "#5b3d2a");
  px(ctx, x - 1, base - 18, 1, 18, "#8a6243");
  // Carved board with a pixel word.
  px(ctx, x - 11, base - 25, 22, 8, "#8a6243");
  px(ctx, x - 11, base - 25, 22, 2, "#b07a4d");
  px(ctx, x - 11, base - 18, 22, 1, "#5b3d2a");
  px(ctx, x - 11, base - 26, 22, 1, "#6b4a2f");
  drawPixelWord(ctx, SIGN_WORDS[wrapMod(variant, SIGN_WORDS.length)], x - 1, base - 23, 1, "#f6e8c8", "#3a2b22");
  px(ctx, x - 9, base - 24, 1, 1, "#3a2b22");
  px(ctx, x + 9, base - 24, 1, 1, "#3a2b22");
  // Painted trail blaze on the post.
  px(ctx, x - 1, base - 14, 2, 4, variant % 2 === 0 ? "#4fd1c5" : "#f6c85f");
}

const FENCE_WOOD = [
  { rail: "#8a6243", low: "#6b4a2f", post: "#5b3d2a", cap: "#b07a4d" },
  { rail: "#9a7048", low: "#755232", post: "#63422c", cap: "#c08a58" },
];

function drawFence(ctx: Ctx, x: number, base: number, variant: number): void {
  const w = FENCE_WOOD[wrapMod(variant, FENCE_WOOD.length)];
  px(ctx, x - 16, base - 9, 32, 2, w.rail);
  px(ctx, x - 16, base - 4, 32, 2, w.low);
  if (variant % 2 === 1) line(ctx, x - 14, base - 8, x - 7, base - 3, w.post);
  for (let i = -14; i <= 14; i += 7) {
    px(ctx, x + i, base - 12, 2, 12, w.post);
    px(ctx, x + i, base - 12, 2, 1, w.cap);
    px(ctx, x + i, base - 12, 1, 12, w.rail);
  }
}

function drawStump(ctx: Ctx, x: number, base: number, variant: number): void {
  px(ctx, x - 6, base - 5, 12, 5, "#5b3d2a");
  px(ctx, x - 5, base - 7, 10, 2, "#6b4a2f");
  px(ctx, x - 5, base - 7, 10, 1, "#a0764c");
  px(ctx, x - 2, base - 6, 4, 1, "#c79a63");
  px(ctx, x - 6, base - 3, 2, 3, "#4a3125");
  px(ctx, x - 8, base - 2, 3, 2, "#4a3125");
  px(ctx, x + 6, base - 2, 3, 2, "#4a3125");
  px(ctx, x - 6, base - 2, 2, 2, "#6b4a2f");
  if (variant === 1) {
    // Fresh sapling sprouting from the cut.
    px(ctx, x + 1, base - 11, 1, 4, "#3c8a63");
    px(ctx, x - 1, base - 11, 2, 2, "#4fa872");
    px(ctx, x + 2, base - 12, 2, 2, "#4fa872");
  } else if (variant === 2) {
    // Bracket mushrooms on the shaded side.
    px(ctx, x - 7, base - 6, 4, 2, "#e07a6b");
    px(ctx, x - 6, base - 7, 2, 1, "#fb7185");
    px(ctx, x - 6, base - 4, 2, 2, "#f1e4cf");
  } else if (variant === 3) {
    // Woodcutter's axe left in the stump.
    px(ctx, x + 1, base - 13, 2, 7, "#8a6243");
    px(ctx, x - 2, base - 13, 4, 3, "#c7d4e2");
    px(ctx, x - 2, base - 11, 2, 2, "#9fb3b3");
  }
}

function drawLogPile(ctx: Ctx, x: number, base: number, variant: number): void {
  const bark = variant % 2 === 0 ? "#6b4a2f" : "#755232";
  const barkHi = variant % 2 === 0 ? "#8a6243" : "#966b42";
  // Bottom row: four logs.
  px(ctx, x - 14, base - 5, 28, 5, "#4a3125");
  for (let i = 0; i < 4; i++) {
    const lx = x - 14 + i * 7;
    px(ctx, lx, base - 5, 7, 5, bark);
    px(ctx, lx, base - 5, 7, 1, barkHi);
    px(ctx, lx + 2, base - 4, 3, 3, "#c79a63");
    px(ctx, lx + 3, base - 3, 1, 1, "#a8794c");
  }
  // Middle row: three logs.
  px(ctx, x - 11, base - 10, 22, 5, "#4a3125");
  for (let i = 0; i < 3; i++) {
    const lx = x - 10 + i * 7;
    px(ctx, lx, base - 10, 7, 5, bark);
    px(ctx, lx, base - 10, 7, 1, barkHi);
    px(ctx, lx + 2, base - 9, 3, 3, "#d8ab73");
    px(ctx, lx + 3, base - 8, 1, 1, "#b9824c");
  }
  // Top row: one log.
  px(ctx, x - 4, base - 14, 9, 4, "#4a3125");
  px(ctx, x - 3, base - 14, 7, 4, bark);
  px(ctx, x - 3, base - 14, 7, 1, barkHi);
  px(ctx, x - 1, base - 13, 3, 3, "#c79a63");
  px(ctx, x, base - 12, 1, 1, "#a8794c");
}

interface BoulderPalette {
  body: string;
  top: string;
  hi: string;
  hi2: string;
  moss: string;
  moss2: string;
}

const BOULDERS: readonly BoulderPalette[] = [
  { body: "#586a70", top: "#6a7f85", hi: "#84999e", hi2: "#9fb3b3", moss: "#486043", moss2: "#3f5d4a" },
  { body: "#62686a", top: "#747b7c", hi: "#8f9797", hi2: "#a9b1af", moss: "#56653f", moss2: "#475a3d" },
  { body: "#4f5f6e", top: "#607385", hi: "#7b90a2", hi2: "#96abb8", moss: "#3f5d4a", moss2: "#33524a" },
  { body: "#5c6a64", top: "#6e7e76", hi: "#88998f", hi2: "#a2b3a6", moss: "#5a6b3a", moss2: "#4a5c36" },
];

function drawBoulder(ctx: Ctx, x: number, base: number, variant: number): void {
  const b = BOULDERS[wrapMod(variant, BOULDERS.length)];
  px(ctx, x - 11, base - 6, 22, 6, b.body);
  px(ctx, x - 8, base - 11, 15, 6, b.top);
  px(ctx, x - 3, base - 13, 8, 3, b.hi);
  px(ctx, x - 9, base - 10, 5, 2, b.hi2);
  px(ctx, x - 9, base - 9, 2, 1, b.hi);
  px(ctx, x + 4, base - 3, 5, 2, b.moss);
  px(ctx, x - 12, base - 2, 4, 2, b.moss2);
  // Companion rock wedged against the main boulder.
  px(ctx, x + 10, base - 3, 5, 3, b.body);
  px(ctx, x + 11, base - 4, 3, 1, b.hi);
  // Grass tufts at the base.
  px(ctx, x - 14, base - 4, 1, 4, "#3c8a63");
  px(ctx, x - 13, base - 3, 1, 1, "#4fa872");
}

const WILDFLOWERS = [
  { blooms: ["#f6c85f", "#fb7185", "#f1e4cf"], leaf: "#3c8a63", leaf2: "#4fa872", base: "#285c4b" },
  { blooms: ["#fb7185", "#c98bb0", "#f1e4cf"], leaf: "#3c8a63", leaf2: "#4fa872", base: "#285c4b" },
  { blooms: ["#f1e4cf", "#8fd4e2", "#f6c85f"], leaf: "#3a7f80", leaf2: "#4fa8a0", base: "#255257" },
  { blooms: ["#f0b56d", "#fb7185", "#f6c85f"], leaf: "#3c8a63", leaf2: "#62b94a", base: "#285c4b" },
];

function drawWildflowers(ctx: Ctx, x: number, base: number, variant: number): void {
  const w = WILDFLOWERS[wrapMod(variant, WILDFLOWERS.length)];
  // Stems rooted on the contact line.
  px(ctx, x - 8, base - 3, 1, 3, w.leaf);
  px(ctx, x - 4, base - 5, 1, 5, w.leaf2);
  px(ctx, x + 2, base - 4, 1, 4, w.leaf);
  px(ctx, x + 7, base - 6, 1, 6, w.leaf2);
  px(ctx, x - 2, base - 2, 1, 2, w.leaf);
  // Blossoms attached to the stem tops.
  px(ctx, x - 9, base - 4, 2, 2, w.blooms[0]);
  px(ctx, x - 5, base - 7, 2, 2, w.blooms[1]);
  px(ctx, x + 1, base - 6, 2, 2, w.blooms[2]);
  px(ctx, x + 6, base - 8, 2, 2, w.blooms[0]);
  px(ctx, x - 2, base - 4, 2, 2, w.blooms[1]);
  // Grass tuft at the foot.
  px(ctx, x - 7, base - 2, 3, 1, w.base);
  px(ctx, x + 3, base - 2, 4, 1, w.base);
}

const CANOE_COLORS: readonly (readonly [string, string])[] = [
  ["#c96f4f", "#f1e4cf"],
  ["#3f9a8f", "#f1e4cf"],
  ["#e0ad64", "#6b4a2f"],
  ["#6b7fb0", "#f1e4cf"],
];

function drawCanoe(ctx: Ctx, cx: number, top: number, hull: string, stripe: string): void {
  // Raised prow and stern.
  px(ctx, cx - 17, top, 5, 2, hull);
  px(ctx, cx + 12, top, 5, 2, hull);
  // Hull body tapering to the keel.
  px(ctx, cx - 16, top + 2, 32, 2, hull);
  px(ctx, cx - 14, top + 4, 28, 2, hull);
  px(ctx, cx - 9, top + 6, 18, 1, hull);
  // Gunwale stripe + highlights.
  px(ctx, cx - 16, top + 2, 32, 1, stripe);
  px(ctx, cx - 15, top, 3, 1, stripe);
  px(ctx, cx + 12, top, 3, 1, stripe);
  px(ctx, cx - 12, top + 4, 9, 1, stripe);
  // Thwart seats.
  px(ctx, cx - 6, top + 3, 2, 2, "#f1e4cf");
  px(ctx, cx + 5, top + 3, 2, 2, "#f1e4cf");
}

function drawCanoeRack(ctx: Ctx, x: number, base: number, variant: number): void {
  const a = CANOE_COLORS[wrapMod(variant, CANOE_COLORS.length)];
  const b = CANOE_COLORS[wrapMod(variant + 1, CANOE_COLORS.length)];
  // Uprights + rack bars, grounded on the trail edge.
  px(ctx, x - 17, base - 27, 3, 27, "#5b3d2a");
  px(ctx, x + 14, base - 27, 3, 27, "#5b3d2a");
  px(ctx, x - 17, base - 27, 1, 27, "#8a6243");
  px(ctx, x + 14, base - 27, 1, 27, "#8a6243");
  px(ctx, x - 18, base - 20, 36, 2, "#8a6243");
  px(ctx, x - 18, base - 20, 36, 1, "#b07a4d");
  px(ctx, x - 18, base - 11, 36, 2, "#8a6243");
  px(ctx, x - 18, base - 11, 36, 1, "#b07a4d");
  // Lower canoe rests on the bottom bar; upper canoe on the top bar.
  drawCanoe(ctx, x, base - 17, a[0], a[1]);
  drawCanoe(ctx, x - 1, base - 26, b[0], b[1]);
  // Strap ends over the bar tips.
  px(ctx, x - 19, base - 21, 2, 3, "#3a2b22");
  px(ctx, x + 17, base - 21, 2, 3, "#3a2b22");
}

const BIRDHOUSE_ROOFS = ["#c96f4f", "#4a8f9c", "#c99a4f", "#7a5a8f"];

function drawBirdhouse(ctx: Ctx, x: number, base: number, variant: number): void {
  const roof = BIRDHOUSE_ROOFS[wrapMod(variant, BIRDHOUSE_ROOFS.length)];
  const body = variant % 2 === 0 ? "#c79a63" : "#b58250";
  // Tall post rooted in a little mound.
  px(ctx, x - 1, base - 26, 3, 26, "#5b3d2a");
  px(ctx, x - 1, base - 26, 1, 26, "#8a6243");
  px(ctx, x - 3, base - 2, 7, 2, "#3a2b22");
  px(ctx, x - 2, base - 3, 5, 1, "#4a3125");
  // Nesting box with shaded side.
  px(ctx, x - 6, base - 31, 13, 10, body);
  px(ctx, x + 4, base - 31, 3, 10, "#8a6243");
  px(ctx, x - 6, base - 22, 13, 1, "#7a5436");
  // Stepped pitched roof.
  px(ctx, x - 9, base - 33, 19, 3, roof);
  px(ctx, x - 9, base - 33, 19, 1, "#f1e4cf");
  px(ctx, x - 6, base - 36, 13, 3, roof);
  px(ctx, x - 6, base - 36, 13, 1, "#f1e4cf");
  px(ctx, x - 3, base - 38, 7, 2, roof);
  px(ctx, x - 3, base - 38, 7, 1, "#f1e4cf");
  // Entrance hole + peg.
  px(ctx, x - 3, base - 29, 5, 5, "#2a1c16");
  px(ctx, x - 2, base - 28, 3, 3, "#101624");
  px(ctx, x - 1, base - 24, 2, 2, "#5b3d2a");
  px(ctx, x - 2, base - 23, 4, 1, "#8a6243");
  if (variant % 2 === 0) {
    // Goldfinch perched on the roof ridge.
    px(ctx, x + 1, base - 40, 3, 3, "#f6c85f");
    px(ctx, x - 1, base - 39, 2, 2, "#e0ad64");
    px(ctx, x + 3, base - 41, 2, 2, "#f6c85f");
    px(ctx, x + 5, base - 41, 1, 1, "#e07a6b");
    px(ctx, x + 2, base - 40, 1, 1, "#101624");
  } else {
    // Teal tit clinging to the side of the box.
    px(ctx, x + 6, base - 29, 3, 3, "#4fd1c5");
    px(ctx, x + 5, base - 28, 1, 1, "#e07a6b");
    px(ctx, x + 7, base - 30, 1, 1, "#bfe9f2");
  }
}

function drawTrailCairn(ctx: Ctx, x: number, base: number, variant: number): void {
  const blaze = variant % 2 === 0 ? "#4fd1c5" : "#f6c85f";
  // Stacked stones, each one resting directly on the one below.
  px(ctx, x - 11, base - 5, 22, 5, "#5a6d73");
  px(ctx, x - 9, base - 5, 14, 1, "#74888d");
  px(ctx, x - 10, base - 8, 17, 3, "#64787e");
  px(ctx, x - 8, base - 8, 10, 1, "#81959a");
  px(ctx, x - 6, base - 12, 13, 4, "#586c73");
  px(ctx, x - 5, base - 12, 8, 1, "#768a90");
  px(ctx, x - 3, base - 16, 9, 4, "#62767d");
  px(ctx, x - 2, base - 16, 5, 1, "#84989d");
  px(ctx, x - 1, base - 20, 6, 4, "#566a71");
  px(ctx, x, base - 20, 4, 1, "#7c9096");
  px(ctx, x, base - 21, 3, 1, "#7c9096");
  // Painted trail blaze on the cap stone.
  px(ctx, x + 1, base - 19, 2, 2, blaze);
  // Pine sprig rooted beside the cairn; every needle attaches to the stem.
  px(ctx, x + 10, base - 10, 1, 10, "#2f7a5a");
  px(ctx, x + 8, base - 9, 2, 2, "#3a8a6a");
  px(ctx, x + 11, base - 8, 2, 2, "#3a8a6a");
  px(ctx, x + 10, base - 13, 1, 3, "#4fa872");
  px(ctx, x + 9, base - 12, 1, 2, "#4fa872");
  px(ctx, x + 9, base - 8, 2, 1, "#4fa872");
  if (variant >= 2) {
    // Ribbon marker tied to the cap.
    const ribbon = variant === 2 ? "#fb7185" : "#f1e4cf";
    px(ctx, x + 3, base - 22, 4, 2, ribbon);
    px(ctx, x + 6, base - 20, 2, 2, ribbon);
  }
}

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  // Far blue mountain range for a deeper forest valley vista.
  for (let x = 0; x < 480; x += 2) {
    const peak =
      Math.abs(Math.sin((x + offPx * 0.006) * 0.015 + 1.8)) * 15 +
      Math.abs(Math.sin((x + offPx * 0.012) * 0.041 + 3.1)) * 5;
    const ym = Math.round(73 - peak);
    px(ctx, x, ym, 2, baseY - ym, "#3d7188");
    if (ym < 62) px(ctx, x, ym, 2, 2, "#7fb3c2");
  }
  // Distant blue-green ridge behind the nearer forest hills.
  for (let x = 0; x < 480; x += 2) {
    const y0 =
      79 +
      Math.round(
        Math.sin((x + offPx * 0.016) * 0.026 + 1.1) * 5 +
          Math.sin((x + 14) * 0.06) * 2,
      );
    px(ctx, x, y0, 2, baseY - y0, "#2d6a6d");
  }
  for (let x = 0; x < 480; x += 2) {
    const y1 =
      89 +
      Math.round(
        Math.sin((x + offPx * 0.025) * 0.032) * 7 + Math.sin((x + 30) * 0.07) * 3,
      );
    px(ctx, x, y1, 2, baseY - y1, "#245658");
  }
  for (let x = 0; x < 480; x += 2) {
    const y2 = 99 + Math.round(Math.sin((x + offPx * 0.06 + 55) * 0.05) * 6);
    px(ctx, x, y2, 2, baseY - y2, "#1a4247");
  }
  // Soft valley mist settled between the ridges.
  ctx.globalAlpha = 0.14;
  px(ctx, 0, 98, 480, 6, "#d6efe6");
  ctx.globalAlpha = 1;
  px(ctx, 0, 104, 480, 1, "rgba(220,245,235,0.22)");
  // Near tree-line silhouettes along the trail horizon (world-indexed so the
  // forest glides smoothly without flicker). Each tree is built from solid
  // overlapping tiers with a short trunk that reaches the horizon line.
  const nearShift = offPx * 0.09;
  const kStart = Math.floor((nearShift - 24) / 24) - 1;
  const kEnd = Math.ceil((nearShift + 504) / 24);
  for (let k = kStart; k <= kEnd; k++) {
    const tx = Math.round(k * 24 + 6 - nearShift);
    if (tx < -16 || tx > 496) continue;
    const h = 8 + wrapMod(k * 13, 7);
    const half = 4 + wrapMod(k * 7, 3);
    drawFarPine(ctx, tx, baseY, h, half);
  }
  // Small birds crossing the sky.
  const birdShift = offPx * 0.14;
  for (let i = 0; i < 5; i++) {
    const gx = Math.round(wrapMod(i * 93 + 40 - birdShift, 560)) - 30;
    const gy = 40 + ((i * 7) % 14);
    px(ctx, gx, gy, 1, 1, "#f4f7ef");
    px(ctx, gx - 1, gy - 1, 1, 1, "#f4f7ef");
    px(ctx, gx + 1, gy - 1, 1, 1, "#f4f7ef");
  }
}

const PINEWOOD_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "log_cabin",
    weights: [22, 32, 10, 12, 24],
    draw: (ctx, x, base, variant) => drawLogCabin(ctx, x, base, variant),
  },
  {
    id: "pine",
    weights: [12, 16, 14, 24, 8],
    draw: (ctx, x, base, variant) => drawCabinPine(ctx, x, base, variant),
  },
  {
    id: "twin_pines",
    weights: [8, 8, 14, 6, 16],
    draw: (ctx, x, base, variant) => drawTwinPines(ctx, x, base, variant),
  },
  {
    id: "tall_pine",
    weights: [8, 16, 26, 14, 10],
    draw: (ctx, x, base, variant) => drawTallPine(ctx, x, base, variant),
  },
  {
    id: "signpost",
    weights: [16, 2, 2, 2, 12],
    draw: (ctx, x, base, variant) => drawSignpost(ctx, x, base, variant),
  },
  {
    id: "fence",
    weights: [12, 4, 4, 14, 6],
    draw: (ctx, x, base, variant) => drawFence(ctx, x, base, variant),
  },
  {
    id: "stump",
    weights: [4, 4, 12, 18, 4],
    draw: (ctx, x, base, variant) => drawStump(ctx, x, base, variant),
  },
  {
    id: "log_pile",
    weights: [4, 14, 4, 2, 8],
    draw: (ctx, x, base, variant) => drawLogPile(ctx, x, base, variant),
  },
  {
    id: "boulder",
    weights: [12, 16, 4, 20, 14],
    draw: (ctx, x, base, variant) => drawBoulder(ctx, x, base, variant),
  },
  {
    id: "wildflowers",
    weights: [14, 4, 12, 8, 12],
    draw: (ctx, x, base, variant) => drawWildflowers(ctx, x, base, variant),
  },
  {
    id: "canoe_rack",
    weights: [4, 6, 2, 10, 4],
    draw: (ctx, x, base, variant) => drawCanoeRack(ctx, x, base, variant),
  },
  {
    id: "birdhouse",
    weights: [4, 6, 8, 4, 6],
    draw: (ctx, x, base, variant) => drawBirdhouse(ctx, x, base, variant),
  },
  {
    id: "trail_cairn",
    weights: [6, 4, 8, 10, 10],
    draw: (ctx, x, base, variant) => drawTrailCairn(ctx, x, base, variant),
  },
];

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x, topY - 3, 1, 3, "#58c28c");
    px(ctx, x + 2, topY - 2, 1, 2, "#4fd1c5");
  } else if (variant === 1) {
    px(ctx, x, topY - 2, 4, 2, "#2a6a55");
  } else if (variant === 2) {
    px(ctx, x, topY - 2, 1, 2, "#3a8a6a");
    px(ctx, x + 3, topY - 1, 2, 1, "#285c4b");
  } else {
    px(ctx, x, topY - 2, 2, 2, "#f1e4cf");
    px(ctx, x + 3, topY - 3, 1, 3, "#4fa872");
  }
}

export const PINEWOOD_PUMP: Biome = {
  id: "pine",
  name: "Pinewood Pump",
  sky: ["#193966", "#2463a0", "#3d96c8", "#75cdd0", "#b5e6c7"],
  sun: "#fff3b8",
  sunX: 402,
  sunY: 30,
  sunR: 11,
  stars: false,
  far1: "#245658",
  far2: "#1a4247",
  sea: "#2b6e75",
  seaHi: "#4fd1c5",
  groundTop: "#56b37d",
  groundBody: "#1d2e2e",
  groundEdge: "#4fd1c5",
  pathDot: "#8ee6a8",
  verge: "#173a32",
  accent: "#4fd1c5",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(240, 250, 245, 0.62)",
  stampArt: [
    "...gg...",
    "..gggg..",
    "...gg...",
    "..gggg..",
    ".gggggg.",
    "...tt...",
    "...tt...",
    "........",
  ],
  stampColors: { g: "#4fbd82", t: "#a56b45" },
  propSpacing: 205,
  elements: PINEWOOD_ELEMENTS,
  drawFar,
  drawVerge,
};
