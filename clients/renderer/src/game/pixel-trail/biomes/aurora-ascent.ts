import { hash, px, wrapMod } from "../pixel";
import type { Biome, BiomeElement, Ctx } from "../types";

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

// ---- Roadside elements ----------------------------------------------------

interface AuroraPineTone {
  dark: string;
  deep: string;
  mid: string;
  hi: string;
  trunk: string;
  trunkHi: string;
  snow: string;
}

const AURORA_PINE_TONES: readonly AuroraPineTone[] = [
  { dark: "#0f2a3f", deep: "#0b2033", mid: "#17405a", hi: "#4d86a8", trunk: "#3b2d2b", trunkHi: "#5a4640", snow: "#dceeff" },
  { dark: "#102c44", deep: "#0c2338", mid: "#1a4562", hi: "#5b97ba", trunk: "#3b2d2b", trunkHi: "#5a4640", snow: "#e8f4ff" },
  { dark: "#0d2538", deep: "#0a1e30", mid: "#153a54", hi: "#3f7799", trunk: "#33272a", trunkHi: "#514240", snow: "#cfe5f7" },
  { dark: "#113048", deep: "#0d263c", mid: "#1c4966", hi: "#6bb5d6", trunk: "#3b2d2b", trunkHi: "#5a4640", snow: "#f4faff" },
];

// Solid snowy conifer: filled overlapping tiers painted bottom-up, trunk
// rising from the snow into the bottom tier, snow load on every tier's top
// shoulders, optional heavy drifts + icicles for frosted trees. No gaps.
function drawSnowPine(
  ctx: Ctx,
  x: number,
  base: number,
  h: number,
  tone: AuroraPineTone,
  heavy: boolean,
): void {
  const tiers = h >= 40 ? 4 : 3;
  const overlap = h >= 38 ? 4 : 3;
  const minTrunk = h >= 30 ? 6 : 4;
  const th = Math.max(4, Math.floor((h - minTrunk + (tiers - 1) * overlap) / tiers));
  const crownH = tiers * th - (tiers - 1) * overlap;
  const trunkH = h - crownH;
  const tw = h >= 36 ? 4 : 3;
  const tx = x - Math.floor(tw / 2);
  // Trunk reaches the snow; its top is hidden inside the bottom tier.
  px(ctx, tx, base - trunkH - 4, tw, trunkH + 4, tone.trunk);
  px(ctx, tx, base - trunkH - 4, 1, trunkH + 4, tone.trunkHi);
  px(ctx, tx + tw - 1, base - trunkH - 4, 1, trunkH + 4, tone.deep);
  px(ctx, tx - 1, base - 2, tw + 2, 2, tone.trunk);
  px(ctx, tx - 1, base - 2, 1, 2, tone.trunkHi);
  if (heavy) px(ctx, tx, base - 4, tw, 2, tone.snow);

  const crownBottom = base - trunkH;
  const bottomHalf = Math.max(5, Math.round(h * 0.28));
  const startFrac = 0.4;
  // 1) Paint all green tiers bottom-up so each upper tier overlaps the one below.
  for (let j = 0; j < tiers; j++) {
    const bottom = crownBottom - j * (th - overlap);
    const top = bottom - th + 1;
    const halfW = Math.max(2, bottomHalf - j * 2);
    const main = j % 2 === 0 ? tone.mid : tone.dark;
    const shade = j % 2 === 0 ? tone.dark : tone.deep;
    for (let y = top; y <= bottom; y++) {
      const t = (y - top + 1) / th;
      const w = Math.max(1, Math.round(halfW * (startFrac + (1 - startFrac) * t)));
      px(ctx, x - w, y, w * 2, 1, main);
      px(ctx, x + w - 2, y, 2, 1, shade);
      if (y === bottom) px(ctx, x - w + 1, y, Math.max(1, w - 1), 1, shade);
    }
  }
  // 2) Snow load sits on the exposed shoulders of every tier (the rows not
  //    covered by the tier above), then heavy drifts + icicles hang from the
  //    skirts. Painted after the tiers so no upper tier buries the snow.
  const snowRows = heavy ? 4 : 2;
  for (let j = 0; j < tiers; j++) {
    const bottom = crownBottom - j * (th - overlap);
    const top = bottom - th + 1;
    const halfW = Math.max(2, bottomHalf - j * 2);
    const first = j === tiers - 1 ? 0 : overlap;
    for (let s = 0; s < snowRows; s++) {
      const r = first + s;
      const y = top + r;
      if (y > bottom) break;
      const t = (r + 1) / th;
      const w = Math.max(1, Math.round(halfW * (startFrac + (1 - startFrac) * t)));
      if (s < 2) {
        px(ctx, x - w + 1, y, Math.max(1, w * 2 - 2), 1, tone.snow);
      } else {
        const left = Math.max(1, Math.round(w * 0.55));
        const right = Math.max(1, Math.round(w * 0.45));
        px(ctx, x - w + 1, y, left, 1, tone.snow);
        px(ctx, x + w - right - 1, y, right, 1, tone.snow);
      }
    }
    if (heavy) {
      // Snow clumps + icicles hanging off the tier skirt.
      px(ctx, x - halfW + 1, bottom + 1, 2, 2, tone.snow);
      px(ctx, x + halfW - 3, bottom + 1, 2, 2, tone.snow);
      px(ctx, x - 2, bottom + 1, 4, 1, tone.snow);
      px(ctx, x + halfW - 4, bottom + 2, 1, 2, tone.hi);
      px(ctx, x - halfW + 2, bottom + 2, 1, 1, tone.hi);
    }
  }
}

function drawAuroraPine(ctx: Ctx, x: number, base: number, variant: number): void {
  const h = variant % 2 === 0 ? 36 : 34;
  drawSnowPine(ctx, x, base, h, AURORA_PINE_TONES[wrapMod(variant, AURORA_PINE_TONES.length)], false);
}

function drawFrozenPine(ctx: Ctx, x: number, base: number, variant: number): void {
  const h = variant % 2 === 0 ? 38 : 34;
  drawSnowPine(ctx, x, base, h, AURORA_PINE_TONES[wrapMod(variant, AURORA_PINE_TONES.length)], true);
  // Frozen drift + ice shards at the foot.
  px(ctx, x - 13, base - 2, 26, 2, "#cfe5f7");
  px(ctx, x - 9, base - 3, 16, 1, "#e8f4ff");
  px(ctx, x - 14, base - 5, 2, 5, "#8fd4ec");
  px(ctx, x - 14, base - 5, 1, 4, "#e8f8ff");
  px(ctx, x + 12, base - 4, 2, 4, "#8fd4ec");
  px(ctx, x + 12, base - 4, 1, 3, "#e8f8ff");
  px(ctx, x + 15, base - 2, 2, 2, "#6bb5d6");
  px(ctx, x - 17, base - 1, 2, 1, "#6bb5d6");
}

interface LodgeStyle {
  wall: string;
  log: string;
  glow: string;
  snow: string;
  chimney: string;
}

const LODGE_STYLES: readonly LodgeStyle[] = [
  { wall: "#4d392d", log: "#34251f", glow: "#4fd1c5", snow: "#d8efff", chimney: "#91aec7" },
  { wall: "#57403a", log: "#3b2b27", glow: "#f6c85f", snow: "#cfe5f7", chimney: "#8fa8c0" },
  { wall: "#443a35", log: "#2f2824", glow: "#4fd1c5", snow: "#e8f4ff", chimney: "#a7c0d6" },
  { wall: "#5a4230", log: "#3d2b20", glow: "#f6c85f", snow: "#d8efff", chimney: "#9ab4cc" },
];

function drawLodge(ctx: Ctx, x: number, base: number, variant: number): void {
  const s = LODGE_STYLES[wrapMod(variant, LODGE_STYLES.length)];
  px(ctx, x - 14, base - 17, 28, 17, s.wall);
  for (let y = base - 14; y < base; y += 5) px(ctx, x - 14, y, 28, 1, s.log);
  // Snow-laden roof.
  px(ctx, x - 17, base - 22, 34, 6, "#6b4a2f");
  px(ctx, x - 17, base - 23, 34, 3, s.snow);
  px(ctx, x - 17, base - 23, 34, 1, "#f4faff");
  px(ctx, x - 10, base - 25, 20, 2, s.snow);
  px(ctx, x - 10, base - 25, 20, 1, "#f4faff");
  px(ctx, x - 17, base - 19, 34, 2, "#7d5134");
  // Icicles along the eave.
  for (let i = -14; i < 15; i += 7) px(ctx, x + i, base - 17, 1, 2, "#bfe3f7");
  // Window + snowy sill.
  px(ctx, x - 8, base - 12, 7, 7, "#f6c85f");
  px(ctx, x - 8, base - 8, 7, 1, "#d79b3d");
  px(ctx, x - 5, base - 12, 1, 7, s.log);
  px(ctx, x - 8, base - 12, 7, 1, "#fff4c2");
  // Door with snow-dusted lintel.
  px(ctx, x + 3, base - 14, 8, 14, "#2f211b");
  px(ctx, x + 5, base - 11, 4, 4, s.glow);
  px(ctx, x + 4, base - 16, 6, 2, "#f1e4cf");
  // Chimney + smoke.
  px(ctx, x + 8, base - 30, 4, 9, s.chimney);
  px(ctx, x + 7, base - 31, 6, 2, "#e8f4ff");
  px(ctx, x + 10, base - 38, 2, 3, "rgba(230,240,250,0.35)");
  px(ctx, x + 12, base - 44, 2, 4, "rgba(230,240,250,0.22)");
}

interface CrystalPalette {
  a: string;
  b: string;
  c: string;
  tip: string;
}

const CRYSTAL_PALETTES: readonly CrystalPalette[] = [
  { a: "#9ad9ee", b: "#4fd1c5", c: "#7c5cff", tip: "#e8f8ff" },
  { a: "#b7a6ff", b: "#7c5cff", c: "#4fd1c5", tip: "#f1ecff" },
  { a: "#8fe9e0", b: "#3fc9b8", c: "#5b9fff", tip: "#e8f8ff" },
  { a: "#a9c9f2", b: "#6f8dff", c: "#c98bff", tip: "#f4faff" },
];

function drawCrystal(ctx: Ctx, x: number, base: number, variant: number): void {
  const p = CRYSTAL_PALETTES[wrapMod(variant, CRYSTAL_PALETTES.length)];
  // Snow mound at the foot.
  px(ctx, x - 12, base - 2, 24, 2, "#cfe5f7");
  px(ctx, x - 8, base - 3, 12, 1, "#e8f4ff");
  // Tall central shard + side shards, all rooted in the mound.
  px(ctx, x, base - 14, 3, 14, p.a);
  px(ctx, x, base - 14, 1, 14, p.tip);
  px(ctx, x + 1, base - 11, 1, 6, p.b);
  px(ctx, x - 3, base - 9, 3, 9, p.b);
  px(ctx, x - 3, base - 9, 1, 9, p.tip);
  px(ctx, x + 3, base - 7, 2, 7, p.c);
  // Angled points.
  px(ctx, x, base - 16, 2, 3, p.tip);
  px(ctx, x - 3, base - 11, 2, 2, p.tip);
  px(ctx, x + 3, base - 9, 1, 2, p.tip);
  // Loose chips settled on the mound.
  px(ctx, x - 8, base - 4, 2, 2, p.b);
  px(ctx, x + 7, base - 5, 3, 3, p.c);
  px(ctx, x + 8, base - 6, 1, 1, p.tip);
  // Sparkle glints.
  px(ctx, x - 6, base - 12, 1, 1, p.tip);
  px(ctx, x - 7, base - 11, 1, 1, p.tip);
}

function drawPineCrystal(ctx: Ctx, x: number, base: number, variant: number): void {
  drawSnowPine(
    ctx,
    x - 8,
    base,
    26,
    AURORA_PINE_TONES[wrapMod(variant + 1, AURORA_PINE_TONES.length)],
    false,
  );
  drawCrystal(ctx, x + 9, base, variant);
}

const CAIRN_FLAGS = ["#fb7185", "#f6c85f", "#4fd1c5", "#c98bb0"];

function drawAuroraCairn(ctx: Ctx, x: number, base: number, variant: number): void {
  const flag = CAIRN_FLAGS[wrapMod(variant, CAIRN_FLAGS.length)];
  // Snow-dusted rock stack: every stone overlaps the one below.
  px(ctx, x - 9, base - 5, 18, 5, "#4b647e");
  px(ctx, x - 7, base - 6, 11, 2, "#cfe5f7");
  px(ctx, x - 7, base - 5, 9, 1, "#7f9bb5");
  px(ctx, x - 6, base - 10, 12, 5, "#3b526b");
  px(ctx, x - 5, base - 11, 8, 2, "#dceeff");
  px(ctx, x - 4, base - 10, 6, 1, "#8fa8c0");
  px(ctx, x - 2, base - 15, 5, 5, "#2e435a");
  px(ctx, x - 2, base - 16, 4, 2, "#e8f4ff");
  px(ctx, x - 1, base - 15, 3, 1, "#cfe5f7");
  // Coral flag planted in the top stone.
  px(ctx, x - 1, base - 20, 2, 6, "#5b3d2a");
  px(ctx, x + 1, base - 20, 5, 3, flag);
  px(ctx, x + 4, base - 18, 2, 1, flag);
}

const SNOWMAN_SCARVES = ["#fb7185", "#4fd1c5", "#f6c85f", "#c98bb0"];

function drawSnowman(ctx: Ctx, x: number, base: number, variant: number): void {
  const scarf = SNOWMAN_SCARVES[wrapMod(variant, SNOWMAN_SCARVES.length)];
  // Three stacked snowballs.
  px(ctx, x - 8, base - 8, 16, 8, "#dceeff");
  px(ctx, x - 8, base - 2, 16, 2, "#b9d5e8");
  px(ctx, x - 6, base - 13, 12, 5, "#e8f4ff");
  px(ctx, x - 5, base - 20, 10, 7, "#f4faff");
  px(ctx, x - 7, base - 1, 14, 1, "#8fb8d8");
  // Scarf + trailing end.
  px(ctx, x - 5, base - 19, 10, 2, scarf);
  px(ctx, x + 3, base - 17, 3, 4, scarf);
  px(ctx, x + 5, base - 15, 1, 2, "#b9d5e8");
  // Face.
  px(ctx, x - 2, base - 16, 1, 1, "#101624");
  px(ctx, x + 2, base - 16, 1, 1, "#101624");
  px(ctx, x, base - 15, 3, 1, "#f6c85f");
  // Twig arms rooted in the middle snowball.
  px(ctx, x - 10, base - 11, 5, 1, "#5b3d2a");
  px(ctx, x - 11, base - 12, 1, 2, "#5b3d2a");
  px(ctx, x - 12, base - 13, 2, 1, "#5b3d2a");
  px(ctx, x + 6, base - 12, 5, 1, "#5b3d2a");
  px(ctx, x + 10, base - 13, 1, 2, "#5b3d2a");
  px(ctx, x + 10, base - 14, 2, 1, "#5b3d2a");
  // Coal buttons.
  px(ctx, x - 1, base - 11, 2, 2, "#101624");
  px(ctx, x - 1, base - 7, 2, 2, "#101624");
  // Top hat with scarf band.
  px(ctx, x - 4, base - 21, 9, 1, "#101624");
  px(ctx, x - 2, base - 25, 5, 4, "#101624");
  px(ctx, x - 2, base - 22, 5, 1, scarf);
}

interface SpireStyle {
  a: string;
  b: string;
  hi: string;
  c: string;
  d: string;
}

const SPIRE_STYLES: readonly SpireStyle[] = [
  { a: "#7cc4e0", b: "#a9e0f2", hi: "#e8f8ff", c: "#5ba5cc", d: "#8fd4ec" },
  { a: "#74b8d8", b: "#9ed3ee", hi: "#e0f6ff", c: "#5598c4", d: "#86c8e6" },
  { a: "#86c6e6", b: "#b7e6f7", hi: "#f0fbff", c: "#62a6d0", d: "#9ad9ee" },
  { a: "#8ab6dd", b: "#b2cff0", hi: "#eaf4ff", c: "#6a94c4", d: "#9bbde6" },
];

function drawIceSpire(ctx: Ctx, x: number, base: number, variant: number): void {
  const s = SPIRE_STYLES[wrapMod(variant, SPIRE_STYLES.length)];
  // Snow skirt at the base.
  px(ctx, x - 10, base - 2, 20, 2, "#cfe5f7");
  px(ctx, x - 7, base - 3, 12, 1, "#e8f4ff");
  // Ice shards, all rooted in the snow.
  px(ctx, x - 7, base - 14, 4, 14, s.a);
  px(ctx, x - 7, base - 14, 1, 14, s.hi);
  px(ctx, x - 3, base - 26, 5, 26, s.b);
  px(ctx, x - 2, base - 25, 2, 20, s.hi);
  px(ctx, x - 3, base - 28, 3, 3, s.b);
  px(ctx, x - 3, base - 28, 1, 3, s.hi);
  px(ctx, x + 2, base - 17, 4, 17, s.c);
  px(ctx, x + 2, base - 17, 1, 17, s.d);
  px(ctx, x + 5, base - 9, 3, 9, s.d);
  px(ctx, x + 5, base - 9, 1, 9, s.hi);
  px(ctx, x - 9, base - 5, 3, 5, s.c);
  px(ctx, x - 9, base - 5, 1, 5, s.d);
  px(ctx, x - 6, base - 1, 16, 1, s.hi);
  // Sparkle glints.
  px(ctx, x + 4, base - 20, 1, 1, s.hi);
  px(ctx, x - 5, base - 18, 1, 1, s.hi);
  px(ctx, x + 1, base - 12, 1, 2, s.hi);
}

const SKI_COLORS = ["#fb7185", "#4fd1c5", "#f6c85f", "#c98bb0"];

function drawSkiRack(ctx: Ctx, x: number, base: number, variant: number): void {
  const skiA = SKI_COLORS[wrapMod(variant, SKI_COLORS.length)];
  const skiB = SKI_COLORS[wrapMod(variant + 1, SKI_COLORS.length)];
  // Snow-dusted A-frame rack, posts grounded with little feet.
  px(ctx, x - 16, base - 16, 2, 16, "#5b3d2a");
  px(ctx, x + 14, base - 16, 2, 16, "#5b3d2a");
  px(ctx, x - 16, base - 16, 1, 16, "#8a6243");
  px(ctx, x + 14, base - 16, 1, 16, "#8a6243");
  px(ctx, x - 17, base - 2, 4, 2, "#3a2b22");
  px(ctx, x + 13, base - 2, 4, 2, "#3a2b22");
  px(ctx, x - 16, base - 16, 32, 2, "#8a6243");
  px(ctx, x - 16, base - 16, 32, 1, "#b07a4d");
  px(ctx, x - 14, base - 17, 11, 1, "#dceeff");
  px(ctx, x - 9, base - 18, 5, 1, "#e8f4ff");
  px(ctx, x - 16, base - 10, 32, 2, "#6b4a2f");
  // Snow poles slotted behind the skis.
  px(ctx, x - 1, base - 21, 1, 21, "#c7d4e2");
  px(ctx, x + 1, base - 19, 1, 19, "#9fb3c8");
  px(ctx, x - 2, base - 4, 3, 1, "#101624");
  px(ctx, x, base - 3, 3, 1, "#101624");
  // Ski A (left, leaning).
  px(ctx, x - 10, base - 16, 3, 16, skiA);
  px(ctx, x - 10, base - 8, 1, 7, "rgba(255,255,255,0.35)");
  px(ctx, x - 11, base - 19, 3, 3, skiA);
  px(ctx, x - 12, base - 20, 3, 1, skiA);
  px(ctx, x - 10, base - 12, 3, 2, "#f1e4cf");
  // Ski B (right, taller).
  px(ctx, x + 4, base - 18, 3, 18, skiB);
  px(ctx, x + 4, base - 10, 1, 9, "rgba(255,255,255,0.35)");
  px(ctx, x + 3, base - 21, 3, 3, skiB);
  px(ctx, x + 2, base - 22, 3, 1, skiB);
  px(ctx, x + 4, base - 14, 3, 2, "#f1e4cf");
}

function drawSled(ctx: Ctx, x: number, base: number, variant: number): void {
  const wood = variant % 2 === 0 ? "#c96f4f" : "#4a8f9c";
  const woodDark = variant % 2 === 0 ? "#9a4d36" : "#356e7a";
  // Snow drift under the runners.
  px(ctx, x - 17, base - 2, 34, 2, "#cfe5f7");
  px(ctx, x - 13, base - 3, 24, 1, "#e8f4ff");
  // Runner with a curled front tip on the right.
  px(ctx, x - 14, base - 4, 26, 2, "#3a2b22");
  px(ctx, x - 14, base - 4, 26, 1, "#5b463a");
  px(ctx, x + 12, base - 6, 3, 3, "#3a2b22");
  px(ctx, x + 14, base - 9, 3, 4, "#3a2b22");
  px(ctx, x + 12, base - 10, 4, 2, "#3a2b22");
  // Struts connect the runner to the slatted deck.
  px(ctx, x - 11, base - 7, 2, 3, woodDark);
  px(ctx, x + 6, base - 7, 2, 3, woodDark);
  // Deck slats.
  px(ctx, x - 13, base - 9, 23, 2, wood);
  px(ctx, x - 13, base - 9, 23, 1, "#f1e4cf");
  px(ctx, x - 11, base - 11, 18, 2, wood);
  px(ctx, x - 11, base - 11, 18, 1, "#f1e4cf");
  // Wrapped parcel riding on the sled.
  px(ctx, x - 6, base - 14, 7, 3, variant % 2 === 0 ? "#fb7185" : "#f6c85f");
  px(ctx, x - 4, base - 15, 3, 1, "#f1e4cf");
  px(ctx, x - 4, base - 14, 1, 3, "#f1e4cf");
  // Rope looped through the front curl.
  px(ctx, x + 12, base - 12, 5, 1, "#e3c489");
  px(ctx, x + 16, base - 11, 1, 2, "#e3c489");
  // Pull cord tied to the back of the deck.
  px(ctx, x - 16, base - 8, 3, 1, "#e3c489");
  px(ctx, x - 17, base - 8, 1, 2, "#e3c489");
}

function drawSnowSignpost(ctx: Ctx, x: number, base: number, variant: number): void {
  const boardA = variant % 2 === 0 ? "#c96f4f" : "#4a8f9c";
  const boardB = variant % 2 === 0 ? "#d9a24a" : "#6b7fa8";
  // Snow mound at the foot.
  px(ctx, x - 8, base - 2, 16, 2, "#cfe5f7");
  px(ctx, x - 5, base - 3, 10, 1, "#e8f4ff");
  // Post with a rounded snow cap.
  px(ctx, x - 2, base - 27, 4, 27, "#5b3d2a");
  px(ctx, x - 2, base - 27, 1, 27, "#8a6243");
  px(ctx, x - 4, base - 29, 8, 2, "#e8f4ff");
  px(ctx, x - 2, base - 30, 4, 1, "#f4faff");
  // Upper board pointing right + snow dusting.
  px(ctx, x - 2, base - 25, 17, 7, boardA);
  px(ctx, x - 2, base - 25, 17, 1, "#e8f4ff");
  px(ctx, x + 15, base - 24, 2, 5, boardA);
  px(ctx, x + 17, base - 23, 1, 3, boardA);
  px(ctx, x + 15, base - 25, 4, 1, "#e8f4ff");
  px(ctx, x + 2, base - 23, 9, 1, "#f7faf5");
  px(ctx, x + 4, base - 21, 5, 1, "#f7faf5");
  // Lower board pointing left + snow dusting.
  px(ctx, x - 13, base - 16, 15, 7, boardB);
  px(ctx, x - 13, base - 16, 15, 1, "#e8f4ff");
  px(ctx, x - 15, base - 15, 2, 5, boardB);
  px(ctx, x - 16, base - 14, 1, 3, boardB);
  px(ctx, x - 15, base - 16, 4, 1, "#e8f4ff");
  px(ctx, x - 10, base - 14, 8, 1, "#3a2b22");
  px(ctx, x - 8, base - 12, 5, 1, "#3a2b22");
  // Icicle hanging from the upper board.
  px(ctx, x + 15, base - 19, 1, 3, "#bfe3f7");
}

const AURORA_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "lodge",
    weights: [28, 10, 10, 10, 28],
    draw: (ctx, x, base, variant) => drawLodge(ctx, x, base, variant),
  },
  {
    id: "pine",
    weights: [18, 22, 6, 16, 8],
    draw: (ctx, x, base, variant) => drawAuroraPine(ctx, x, base, variant),
  },
  {
    id: "crystal",
    weights: [4, 16, 22, 18, 14],
    draw: (ctx, x, base, variant) => drawCrystal(ctx, x, base, variant),
  },
  {
    id: "pine_crystal",
    weights: [12, 14, 10, 8, 4],
    draw: (ctx, x, base, variant) => drawPineCrystal(ctx, x, base, variant),
  },
  {
    id: "cairn",
    weights: [10, 4, 10, 12, 8],
    draw: (ctx, x, base, variant) => drawAuroraCairn(ctx, x, base, variant),
  },
  {
    id: "snowman",
    weights: [10, 4, 10, 4, 10],
    draw: (ctx, x, base, variant) => drawSnowman(ctx, x, base, variant),
  },
  {
    id: "ice_spire",
    weights: [8, 14, 12, 12, 12],
    draw: (ctx, x, base, variant) => drawIceSpire(ctx, x, base, variant),
  },
  {
    id: "frozen_pine",
    weights: [8, 8, 10, 8, 6],
    draw: (ctx, x, base, variant) => drawFrozenPine(ctx, x, base, variant),
  },
  {
    id: "ski_rack",
    weights: [4, 4, 6, 6, 6],
    draw: (ctx, x, base, variant) => drawSkiRack(ctx, x, base, variant),
  },
  {
    id: "sled",
    weights: [4, 3, 6, 4, 2],
    draw: (ctx, x, base, variant) => drawSled(ctx, x, base, variant),
  },
  {
    id: "snow_signpost",
    weights: [6, 4, 4, 4, 6],
    draw: (ctx, x, base, variant) => drawSnowSignpost(ctx, x, base, variant),
  },
];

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
  propSpacing: 225,
  elements: AURORA_ELEMENTS,
  drawFar,
  drawVerge,
};
