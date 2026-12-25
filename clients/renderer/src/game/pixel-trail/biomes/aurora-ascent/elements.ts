// Aurora Ascent roadside catalog. Northern night life and warm camp details
// (snowy owl, arctic fox, cross-country skier, snow lantern) receive `t` via
// `animTime(anim)`; t = 0 is the static rest pose for previews/reduced motion.
import { animTime } from "../kit";
import { px, line, wrapMod } from "../../pixel";
import type { Ctx, BiomeElement } from "../../types";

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

// ---- northern night life + camp details -----------------------------------

const OWL_PALETTES = [
  { body: "#e8eef6", shade: "#c2d2e4", wing: "#a9bcd2", bar: "#6b7f96" },
  { body: "#f1e9d8", shade: "#cfc4ac", wing: "#b9ab90", bar: "#7a6c58" },
  { body: "#dbe4ee", shade: "#b2c2d6", wing: "#93a7be", bar: "#5b6f88" },
  { body: "#eef2f8", shade: "#cbd6e4", wing: "#b4c2d4", bar: "#77879c" },
];

// Snowy owl perched on a snow-capped stump (dynamic: slow head turns, blinks
// and a tiny crest bob; t = 0 looks straight ahead with eyes open).
function drawSnowyOwl(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = OWL_PALETTES[wrapMod(variant, OWL_PALETTES.length)];
  const turn = t > 0 ? Math.round(Math.sin(t * 0.85 + variant * 1.3) * 2) : 0;
  const blink = t > 0 && Math.sin(t * 1.9 + variant * 0.9) > 0.93;
  const crest = t > 0 && Math.sin(t * 2.3 + variant) > 0.7 ? -1 : 0;
  // Snow mound + stump rooted on the ground.
  px(ctx, x - 9, base - 3, 19, 3, "#b9d4ea");
  px(ctx, x - 6, base - 4, 13, 1, "#e8f4ff");
  px(ctx, x - 3, base - 15, 6, 13, "#3b2d2b");
  px(ctx, x - 3, base - 15, 2, 13, "#5a4640");
  px(ctx, x + 1, base - 15, 2, 13, "#2a1f20");
  px(ctx, x - 5, base - 17, 10, 3, "#dceeff");
  px(ctx, x - 4, base - 18, 8, 1, "#f4faff");
  px(ctx, x + 2, base - 19, 2, 2, "#bfe3f7");
  px(ctx, x - 4, base - 18, 1, 3, "#bfe3f7");
  // Plump owl body, folded wing, barred chest and feathered feet.
  px(ctx, x - 6, base - 27, 12, 11, pal.body);
  px(ctx, x - 6, base - 27, 12, 1, pal.body);
  px(ctx, x + 2, base - 26, 4, 9, pal.wing);
  px(ctx, x + 3, base - 24, 2, 1, pal.shade);
  px(ctx, x + 3, base - 21, 2, 1, pal.shade);
  px(ctx, x - 4, base - 23, 1, 1, pal.bar);
  px(ctx, x - 2, base - 22, 1, 1, pal.bar);
  px(ctx, x - 5, base - 20, 1, 1, pal.bar);
  px(ctx, x - 1, base - 19, 1, 1, pal.bar);
  px(ctx, x - 3, base - 17, 2, 2, "#e0a458");
  px(ctx, x + 1, base - 17, 2, 2, "#e0a458");
  // Big rounded head with ear tufts and facial disc.
  px(ctx, x - 7, base - 36 + crest, 14, 10, pal.body);
  px(ctx, x - 8, base - 34 + crest, 16, 6, pal.body);
  px(ctx, x - 7, base - 38 + crest, 3, 3, pal.shade);
  px(ctx, x + 4, base - 38 + crest, 3, 3, pal.shade);
  px(ctx, x - 5, base - 34 + crest, 4, 5, pal.shade);
  px(ctx, x + 1, base - 34 + crest, 4, 5, pal.shade);
  // Eyes follow the head turn; blink draws a dark lid line.
  if (blink) {
    px(ctx, x - 5 + turn, base - 32 + crest, 3, 1, "#1d2430");
    px(ctx, x + 2 + turn, base - 32 + crest, 3, 1, "#1d2430");
  } else {
    px(ctx, x - 5 + turn, base - 33 + crest, 3, 3, "#f6c85f");
    px(ctx, x + 2 + turn, base - 33 + crest, 3, 3, "#f6c85f");
    px(ctx, x - 4 + turn, base - 32 + crest, 1, 2, "#1d2430");
    px(ctx, x + 3 + turn, base - 32 + crest, 1, 2, "#1d2430");
  }
  px(ctx, x - 1 + turn, base - 30 + crest, 2, 3, "#e0a458");
  px(ctx, x - 1 + turn, base - 30 + crest, 1, 1, "#f6d98a");
  // Frosty breath puff in front of the beak on cold beats.
  if (t > 0 && Math.sin(t * 1.1 + variant) > 0.72) {
    px(ctx, x - 6 + turn, base - 29 + crest, 2, 2, "rgba(232,244,255,0.55)");
    px(ctx, x - 8 + turn, base - 31 + crest, 2, 2, "rgba(232,244,255,0.32)");
  }
}

const FOX_PALETTES = [
  { body: "#e8f1fa", shade: "#c2d2e4", hi: "#ffffff", tip: "#ffffff" },
  { body: "#f1f5fb", shade: "#cbd8e8", hi: "#ffffff", tip: "#f6c85f" },
  { body: "#8fa8c8", shade: "#6b86a8", hi: "#b4cae4", tip: "#e8f1fa" },
  { body: "#dbe6f2", shade: "#b4c4d8", hi: "#f4f9ff", tip: "#ffffff" },
];

// Arctic fox crossing the snow (dynamic: sniffing head bob, tail sway, ear
// twitch; t = 0 is a still, alert pose).
function drawArcticFox(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = FOX_PALETTES[wrapMod(variant, FOX_PALETTES.length)];
  const sway = t > 0 ? Math.round(Math.sin(t * 2.6 + variant) * 2) : 0;
  const sniff = t > 0 ? Math.round(Math.sin(t * 3.6 + variant * 1.2)) : 0;
  const ear = t > 0 && Math.sin(t * 4.4 + variant) > 0.55 ? 1 : 0;
  // Snow mound under the paws.
  px(ctx, x - 14, base - 2, 30, 2, "#b9d4ea");
  px(ctx, x - 11, base - 3, 22, 1, "#e8f4ff");
  // Bushy tail sweeping up behind the rump.
  px(ctx, x + 7, base - 13, 5, 6, pal.body);
  px(ctx, x + 10 + sway, base - 15, 5, 5, pal.body);
  px(ctx, x + 13 + sway, base - 16, 4, 3, pal.hi);
  px(ctx, x + 16 + sway, base - 17, 2, 2, pal.tip);
  px(ctx, x + 10 + sway, base - 11, 4, 1, pal.shade);
  // Slender body with bright back and shaded belly.
  px(ctx, x - 7, base - 14, 16, 8, pal.body);
  px(ctx, x - 7, base - 14, 16, 2, pal.hi);
  px(ctx, x - 5, base - 8, 12, 1, pal.shade);
  // Four short legs with dark pads planted in the snow.
  px(ctx, x - 6, base - 7, 2, 6, pal.body);
  px(ctx, x - 2, base - 7, 2, 6, pal.shade);
  px(ctx, x + 3, base - 7, 2, 6, pal.shade);
  px(ctx, x + 6, base - 7, 2, 6, pal.body);
  px(ctx, x - 6, base - 2, 2, 1, "#8fa8c4");
  px(ctx, x + 6, base - 2, 2, 1, "#8fa8c4");
  // Head, tapered snout, black nose and dark eye.
  px(ctx, x - 13, base - 18 + sniff, 9, 7, pal.body);
  px(ctx, x - 13, base - 18 + sniff, 9, 1, pal.hi);
  px(ctx, x - 16, base - 15 + sniff, 4, 3, pal.body);
  px(ctx, x - 16, base - 15 + sniff, 4, 1, pal.hi);
  px(ctx, x - 17, base - 14 + sniff, 2, 2, "#1d2430");
  px(ctx, x - 10, base - 16 + sniff, 1, 1, "#1d2430");
  px(ctx, x - 10, base - 16 + sniff, 1, 1, "#8fd4f2");
  // Triangulated ears, the front one flicking with the breeze.
  px(ctx, x - 12, base - 23 + sniff, 2, 5, pal.body);
  px(ctx, x - 12, base - 23 + sniff, 1, 2, "#8fa8c4");
  px(ctx, x - 8 + ear, base - 23 + sniff, 2, 5, pal.body);
  px(ctx, x - 8 + ear, base - 22 + sniff, 1, 3, "#8fb8d8");
  px(ctx, x - 7 + ear, base - 23 + sniff, 1, 2, "#8fa8c4");
  // Cold breath wisp while sniffing.
  if (sniff > 0) px(ctx, x - 19, base - 13, 2, 2, "rgba(232,244,255,0.5)");
}

const SKIER_PALETTES = [
  { jacket: "#e0564b", lit: "#f47a6b", dark: "#a83a35", hat: "#2b405c" },
  { jacket: "#3fb6c9", lit: "#7fd8e4", dark: "#1f6f74", hat: "#22344d" },
  { jacket: "#f6c85f", lit: "#ffe7a3", dark: "#b8862a", hat: "#7c2b35" },
  { jacket: "#8a7ae0", lit: "#b4a8f4", dark: "#54479a", hat: "#22344d" },
];

// Cross-country skier gliding along the snow (dynamic: alternating pole
// plants, scarf streaming, gentle glide bob; t = 0 is a balanced glide pose).
function drawAuroraSkier(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = SKIER_PALETTES[wrapMod(variant, SKIER_PALETTES.length)];
  const glide = t > 0 ? Math.round(Math.sin(t * 3.4 + variant) * 0.8) : 0;
  const pole = t > 0 ? Math.sin(t * 3.4 + variant) : 0;
  px(ctx, x - 22, base - 1, 46, 2, "rgba(30, 50, 74, 0.25)");
  // Packed snow strip + ski with upturned tip.
  px(ctx, x - 20, base - 2, 42, 2, "#cfe5f7");
  px(ctx, x - 18, base - 3, 36, 1, "#e8f4ff");
  px(ctx, x - 20, base - 1, 40, 2, "#d98a3d");
  px(ctx, x + 19, base - 3, 2, 2, "#d98a3d");
  px(ctx, x - 16, base - 1, 30, 1, "#f0b56d");
  // Far leg + boot.
  px(ctx, x - 4, base - 13, 4, 5, "#1a2940");
  px(ctx, x - 5, base - 8, 4, 6, "#1a2940");
  // Near leg bent at the knee into the binding.
  px(ctx, x - 1, base - 14 + glide, 4, 6, "#2b405c");
  px(ctx, x + 1, base - 9 + glide, 4, 6, "#2b405c");
  px(ctx, x, base - 4, 6, 3, "#1d2430");
  px(ctx, x + 1, base - 4, 3, 1, "#f6c85f");
  // Poles: hands rise and fall with the stride, baskets touch the snow.
  const lhx = x - 8;
  const lhy = base - 20 - Math.round(pole * 3);
  const rhx = x + 8;
  const rhy = base - 20 + Math.round(pole * 3);
  line(ctx, lhx, lhy, lhx - 5, base - 2, "#22344d", 1);
  line(ctx, lhx, lhy, lhx - 6, base - 3, "#9db2c7", 1);
  px(ctx, lhx - 6, base - 4, 3, 1, "#3d5876");
  line(ctx, rhx, rhy, rhx + 5, base - 2, "#22344d", 1);
  line(ctx, rhx, rhy, rhx + 6, base - 3, "#9db2c7", 1);
  px(ctx, rhx + 5, base - 4, 3, 1, "#3d5876");
  // Torso leaning into the glide, high-vis bib and number.
  px(ctx, x - 5, base - 27 + glide, 10, 13, pal.jacket);
  px(ctx, x - 5, base - 27 + glide, 3, 13, pal.lit);
  px(ctx, x + 3, base - 27 + glide, 2, 13, pal.dark);
  px(ctx, x - 2, base - 24 + glide, 5, 5, "#f1e4cf");
  px(ctx, x - 1, base - 23 + glide, 2, 3, pal.dark);
  // Arms to the pole grips.
  line(ctx, x - 3, base - 25 + glide, lhx, lhy, pal.dark, 3);
  line(ctx, x - 3, base - 25 + glide, lhx, lhy, pal.jacket, 1);
  line(ctx, x + 2, base - 25 + glide, rhx, rhy, pal.dark, 3);
  line(ctx, x + 2, base - 25 + glide, rhx, rhy, pal.jacket, 1);
  px(ctx, lhx - 1, lhy - 1, 3, 3, "#f1e4cf");
  px(ctx, rhx - 1, rhy - 1, 3, 3, "#f1e4cf");
  // Head with ski goggles and knitted beanie + pom-pom.
  px(ctx, x - 3, base - 35 + glide, 7, 7, "#e8b58b");
  px(ctx, x - 3, base - 33 + glide, 7, 3, "#f6c85f");
  px(ctx, x - 1, base - 33 + glide, 3, 2, "#fff3c2");
  px(ctx, x - 4, base - 33 + glide, 1, 2, "#22344d");
  px(ctx, x - 4, base - 38 + glide, 9, 4, pal.hat);
  px(ctx, x - 4, base - 38 + glide, 9, 1, "#3d5876");
  px(ctx, x - 4, base - 35 + glide, 9, 1, "#f1e4cf");
  px(ctx, x - 1, base - 40 + glide, 3, 2, "#f1e4cf");
  // Scarf tail streaming behind in a travelling wave.
  for (let i = 0; i < 5; i++) {
    const wave = t > 0 ? Math.round(Math.sin(t * 7.2 - i * 0.9 + variant) * 1.4) : 0;
    px(ctx, x - 7 - i * 3, base - 27 + glide + i + wave, 3, 2, i % 2 === 0 ? "#ffe7a3" : "#f6c85f");
  }
}

// Snow lantern on a timber post (dynamic: warm flame glow breathes through
// the panes, a soft halo pulses and slow snowflakes drift across the light).
function drawSnowLantern(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const glow = t > 0 ? 0.5 + 0.5 * Math.sin(t * 2.7 + variant * 1.2) : 0.72;
  const flame = glow > 0.62 ? "#ffe08a" : glow > 0.34 ? "#f6c85f" : "#e0a448";
  const flameCore = glow > 0.5 ? "#fff7d6" : "#ffe7a3";
  // Snow mound, footings and timber post.
  px(ctx, x - 10, base - 3, 21, 3, "#b9d4ea");
  px(ctx, x - 7, base - 4, 15, 1, "#e8f4ff");
  px(ctx, x - 1, base - 28, 3, 25, "#3b2d2b");
  px(ctx, x - 1, base - 28, 1, 25, "#5a4640");
  px(ctx, x + 1, base - 28, 1, 25, "#2a1f20");
  px(ctx, x - 6, base - 29, 13, 2, "#3b2d2b");
  px(ctx, x - 6, base - 29, 13, 1, "#5a4640");
  // Soft warm halo around the lamp (two layered low-alpha steps so the glow
  // reads as a soft pool of light instead of a hard rectangle).
  ctx.save();
  ctx.globalAlpha = 0.05 + glow * 0.06;
  px(ctx, x - 14, base - 39, 29, 18, "#ffd98a");
  ctx.globalAlpha = 0.09 + glow * 0.1;
  px(ctx, x - 10, base - 37, 21, 14, "#ffe0a0");
  ctx.restore();
  // Lantern housing: roof cap, frame, panes lit by the breathing flame.
  px(ctx, x - 6, base - 38, 13, 2, "#3b2d2b");
  px(ctx, x - 4, base - 40, 9, 2, "#2a2420");
  px(ctx, x - 1, base - 42, 2, 2, "#5a4640");
  px(ctx, x - 5, base - 36, 11, 9, "#22344d");
  px(ctx, x - 4, base - 35, 3, 7, flame);
  px(ctx, x + 1, base - 35, 4, 7, flame);
  px(ctx, x - 4, base - 35, 3, 1, "#fff7d6");
  px(ctx, x + 1, base - 35, 4, 1, "#fff7d6");
  // Flame glyph inside the glass.
  px(ctx, x - 2, base - 32, 2, 3, flameCore);
  px(ctx, x + 2, base - 33, 2, 4, flameCore);
  px(ctx, x, base - 34, 1, 2, flameCore);
  // Icicles hanging off the roof cap.
  px(ctx, x - 5, base - 27, 1, 3, "#bfe3f7");
  px(ctx, x + 4, base - 27, 1, 2, "#bfe3f7");
  // Variant odd: a tiny second lantern dangles from the left of the crossarm.
  if (variant % 2 === 1) {
    px(ctx, x - 6, base - 27, 1, 4, "#22344d");
    px(ctx, x - 9, base - 23, 6, 7, "#22344d");
    px(ctx, x - 8, base - 22, 4, 5, flame);
    px(ctx, x - 8, base - 22, 4, 1, "#fff7d6");
    px(ctx, x - 6, base - 18, 1, 3, "#bfe3f7");
  }
  // Snowflakes drifting through the lamplight in a slow loop.
  for (let i = 0; i < 3; i++) {
    const p = wrapMod(t * 0.2 + i / 3 + variant * 0.07, 1);
    ctx.save();
    ctx.globalAlpha = 0.85 - p * 0.45;
    const fx = x - 10 + i * 9 + (t > 0 ? Math.round(Math.sin(t * 1.5 + i * 2.2) * 2) : 0);
    px(ctx, fx, base - 34 + Math.round(p * 30), 1, 1, "#f4faff");
    ctx.restore();
  }
}

export const AURORA_ELEMENTS: readonly BiomeElement[] = [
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
  // ---- northern night life + camp details (dynamic) ----
  {
    id: "snowy_owl",
    weights: [7, 7, 8, 8, 8],
    draw: (ctx, x, base, variant, anim) => drawSnowyOwl(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "arctic_fox",
    weights: [6, 7, 7, 8, 6],
    draw: (ctx, x, base, variant, anim) => drawArcticFox(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "skier",
    weights: [5, 8, 6, 6, 5],
    draw: (ctx, x, base, variant, anim) => drawAuroraSkier(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "snow_lantern",
    weights: [6, 6, 8, 7, 8],
    draw: (ctx, x, base, variant, anim) => drawSnowLantern(ctx, x, base, variant, animTime(anim)),
  },
];
