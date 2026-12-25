import { drawPixelWord } from "./kit";
import { hash, line, pixelCircle, px, wrapMod } from "../pixel";
import type { Biome, BiomeElement, Ctx } from "../types";

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  const sea = "#1d526a";
  const seaDeep = "#18465f";
  const seaHi = "#2d7d8f";
  const far1 = "#214661";

  // Distant archipelago haze on the horizon, continuous with scroll so the
  // silhouette breathes instead of snapping at a tile edge.
  for (let x = 0; x < 480; x += 2) {
    const y =
      70 +
      Math.round(
        Math.sin((x + offPx * 0.008) * 0.02 + 0.5) * 3 +
          Math.sin((x + offPx * 0.016) * 0.055) * 1.6,
      );
    px(ctx, x, y, 2, baseY - y, "#3a6a80");
  }

  // Distant headland silhouette + second low island tucked behind it.
  pixelCircle(ctx, 138, 79, 17, "#2b5a70");
  px(ctx, 121, 79, 34, 4, "#2b5a70");
  pixelCircle(ctx, 68, 76, 30, far1);
  px(ctx, 0, 78, 480, 5, far1);

  // Sea band + depth gradient + world-indexed glints.
  px(ctx, 0, 82, 480, baseY - 82, sea);
  px(ctx, 0, 94, 480, Math.max(0, baseY - 94), seaDeep);
  px(ctx, 0, 82, 480, 1, seaHi);
  const glintSpacing = 11;
  const glintWorld = offPx * 0.15;
  const glintStart = Math.floor((glintWorld - 14) / glintSpacing);
  const glintEnd = Math.ceil((glintWorld + 494) / glintSpacing);
  for (let k = glintStart; k <= glintEnd; k++) {
    const gx = k * glintSpacing - glintWorld;
    const sy = 87 + wrapMod(k * 7, 24);
    if (hash(k * 1.37 + 3.1) > 0.16) px(ctx, gx, sy, 5, 1, seaHi);
    if (hash(k * 2.91 + 7.7) > 0.44) px(ctx, gx + 5, sy + 9, 4, 1, "rgba(45,125,143,0.7)");
    if (hash(k * 4.31 + 1.9) > 0.72) px(ctx, gx + 2, sy + 15, 3, 1, "#6ee7d8");
  }

  // Lighthouse on the headland, with a faint warm beam and keeper's cottage.
  px(ctx, 62, 52, 5, 24, "#dfe9f2");
  px(ctx, 62, 57, 5, 5, "#fb7185");
  px(ctx, 60, 49, 9, 3, "#26344d");
  px(ctx, 63, 47, 3, 2, "#f6c85f");
  px(ctx, 48, 71, 10, 7, "#d9e5ef");
  px(ctx, 47, 69, 12, 2, "#b75d64");
  px(ctx, 50, 73, 2, 2, "#f6c85f");
  ctx.globalAlpha = 0.12;
  px(ctx, 66, 47, 30, 2, "#ffe7a3");
  px(ctx, 66, 49, 18, 2, "#ffe7a3");
  ctx.globalAlpha = 1;

  // Gulls gliding over the bay.
  const gullShift = offPx * 0.12;
  for (let i = 0; i < 5; i++) {
    const gx = Math.round(wrapMod(i * 101 + 30 - gullShift, 560)) - 30;
    const gy = 54 + ((i * 9) % 16);
    px(ctx, gx, gy + 1, 1, 1, "#e8ecf4");
    px(ctx, gx - 1, gy, 1, 1, "#e8ecf4");
    px(ctx, gx + 1, gy, 1, 1, "#e8ecf4");
    px(ctx, gx + 2, gy + 1, 1, 1, "#c7d4e2");
  }

  // A small sailboat and a far cargo freighter drifting along the horizon.
  const shipX = wrapMod(640 - offPx * 0.028, 900) - 90;
  if (shipX > -80 && shipX < 540) {
    px(ctx, shipX, 93, 44, 3, "#173a50");
    px(ctx, shipX + 5, 88, 8, 5, "#284f66");
    px(ctx, shipX + 16, 86, 4, 7, "#d8e2ea");
    px(ctx, shipX + 22, 87, 4, 6, "#c97b74");
    px(ctx, shipX + 28, 89, 5, 4, "#e3c489");
    px(ctx, shipX + 38, 86, 2, 7, "#284f66");
    px(ctx, shipX + 2, 96, 40, 1, "rgba(45,125,143,0.4)");
  }
  const boatX = wrapMod(210 - offPx * 0.045, 720) - 70;
  if (boatX > -30 && boatX < 500) {
    px(ctx, boatX, 97, 18, 2, "#162a3d");
    px(ctx, boatX + 2, 96, 14, 1, "#dfe9f2");
    px(ctx, boatX + 8, 82, 2, 15, "#e8ecf4");
    px(ctx, boatX + 10, 84, 7, 5, "#f1e4cf");
    px(ctx, boatX + 10, 89, 9, 5, "#e3d2b8");
    px(ctx, boatX + 2, 99, 14, 1, "rgba(45,125,143,0.55)");
  }
}

// ---- Roadside elements ----------------------------------------------------

interface PalmTone {
  dark: string;
  mid: string;
  hi: string;
  lean: number;
  trunk: string;
  trunkHi: string;
}

const PALM_TONES: readonly PalmTone[] = [
  { dark: "#267a62", mid: "#35a37d", hi: "#7ae0b0", lean: 1, trunk: "#5b3d2a", trunkHi: "#7a5436" },
  { dark: "#2f8f6b", mid: "#3fae7a", hi: "#62d6a8", lean: -1, trunk: "#6b4a2f", trunkHi: "#8a6243" },
  { dark: "#2a8574", mid: "#3fb39a", hi: "#6ee7d8", lean: 1, trunk: "#5b3d2a", trunkHi: "#8a6243" },
  { dark: "#24806a", mid: "#35a67c", hi: "#4fd1c5", lean: -1, trunk: "#6b4a2f", trunkHi: "#7a5436" },
];

function drawPalm(ctx: Ctx, x: number, base: number, variant: number): void {
  const tone = PALM_TONES[wrapMod(variant, PALM_TONES.length)];
  // Curved trunk: 20 solid rows from the sand up to the crown hub.
  for (let i = 0; i < 20; i++) {
    const t = i / 19;
    const tx = x + Math.round(tone.lean * t * t * 4) - 1;
    px(ctx, tx, base - 1 - i, 3, 1, i % 3 === 0 ? tone.trunkHi : tone.trunk);
  }
  const cx = x + tone.lean * 4;
  // Fronds radiate from the hub, so every leaf is attached to the trunk.
  line(ctx, cx, base - 21, cx - 13, base - 18, tone.mid, 2);
  line(ctx, cx, base - 21, cx + 12, base - 18, tone.dark, 2);
  line(ctx, cx, base - 22, cx - 9, base - 28, tone.dark, 2);
  line(ctx, cx + 1, base - 23, cx + 10, base - 26, tone.mid, 2);
  line(ctx, cx, base - 23, cx - 3, base - 30, tone.hi, 2);
  line(ctx, cx + 1, base - 23, cx + 4, base - 29, tone.hi, 2);
  // Drooping frond tips (overlapping the frond ends).
  px(ctx, cx - 15, base - 18, 3, 2, tone.dark);
  px(ctx, cx + 13, base - 18, 3, 2, tone.mid);
  px(ctx, cx - 12, base - 27, 3, 2, tone.mid);
  px(ctx, cx + 12, base - 26, 3, 2, tone.hi);
  px(ctx, cx - 3, base - 31, 2, 2, tone.mid);
  // Crown hub + coconuts bridging the trunk top into the fronds.
  px(ctx, cx - 3, base - 22, 7, 4, tone.dark);
  px(ctx, cx - 2, base - 21, 2, 2, tone.trunkHi);
  px(ctx, cx + 1, base - 20, 2, 2, tone.trunk);
}

const UMBRELLA_PAIRS = [
  { main: "#fb7185", stripe: "#f6c85f" },
  { main: "#4fd1c5", stripe: "#f1e4cf" },
  { main: "#f6c85f", stripe: "#fb7185" },
  { main: "#c98bb0", stripe: "#f6c85f" },
];

function drawBeachUmbrella(
  ctx: Ctx,
  cx: number,
  base: number,
  h: number,
  main: string,
  stripe: string,
): void {
  const top = base - h;
  // Pole runs from inside the canopy down into the sand.
  px(ctx, cx, top - 4, 2, base - (top - 4), "#f1e4cf");
  px(ctx, cx, top - 4, 1, base - (top - 4), "#fffaf0");
  // Stepped dome: wide skirt, narrowing rings, finial on top.
  px(ctx, cx - 10, top - 5, 21, 3, main);
  px(ctx, cx - 7, top - 8, 15, 3, stripe);
  px(ctx, cx - 4, top - 11, 9, 3, main);
  px(ctx, cx - 2, top - 13, 5, 2, stripe);
  px(ctx, cx - 1, top - 15, 2, 2, stripe);
  // Panel stripes.
  px(ctx, cx - 6, top - 5, 3, 3, stripe);
  px(ctx, cx + 3, top - 5, 3, 3, stripe);
  px(ctx, cx - 4, top - 8, 3, 3, main);
  px(ctx, cx + 1, top - 8, 3, 3, main);
  px(ctx, cx - 1, top - 11, 2, 3, stripe);
  // Scalloped hem tabs.
  px(ctx, cx - 10, top - 2, 3, 2, stripe);
  px(ctx, cx - 4, top - 2, 2, 2, main);
  px(ctx, cx + 2, top - 2, 3, 2, main);
  px(ctx, cx + 8, top - 2, 2, 2, stripe);
  // Finial knob.
  px(ctx, cx - 1, top - 17, 3, 2, main);
}

const SHACK_WALLS = ["#21384d", "#2a4258", "#33395a", "#1f3f45"];
const SHACK_STRIPES = ["#fb7185", "#4fd1c5", "#e07a6b", "#62d6a8"];

function drawBeachShack(ctx: Ctx, x: number, base: number, variant: number): void {
  const wall = SHACK_WALLS[wrapMod(variant, SHACK_WALLS.length)];
  const stripe = SHACK_STRIPES[wrapMod(variant, SHACK_STRIPES.length)];
  // Painted clapboard hut.
  px(ctx, x - 15, base - 17, 30, 17, wall);
  px(ctx, x + 11, base - 17, 4, 17, "rgba(0,0,0,0.18)");
  // Striped tin roof.
  px(ctx, x - 16, base - 22, 32, 5, "#f6c85f");
  px(ctx, x - 16, base - 22, 32, 1, "#ffe7a3");
  for (let i = -14; i < 15; i += 8) px(ctx, x + i, base - 22, 4, 5, stripe);
  px(ctx, x - 16, base - 18, 32, 1, "#c99a3f");
  // Serving window.
  px(ctx, x - 9, base - 12, 8, 7, "#f6c85f");
  px(ctx, x - 9, base - 8, 8, 1, "#db9f3c");
  px(ctx, x - 6, base - 12, 1, 7, "#db9f3c");
  px(ctx, x - 9, base - 12, 8, 1, "#fff4c2");
  // Door + knob.
  px(ctx, x + 4, base - 13, 7, 13, "#4fd1c5");
  px(ctx, x + 6, base - 11, 3, 9, "#1a2a3a");
  px(ctx, x + 5, base - 6, 1, 2, "#f6c85f");
  // Rooftop coffee-cup sign on a short post.
  px(ctx, x - 2, base - 29, 7, 5, "#f6c85f");
  px(ctx, x - 2, base - 29, 7, 1, "#ffe7a3");
  px(ctx, x, base - 27, 3, 2, "#6b4a2f");
  px(ctx, x + 2, base - 24, 2, 3, "#0e1724");
  px(ctx, x + 5, base - 28, 2, 2, "#f6c85f");
  px(ctx, x + 6, base - 30, 2, 2, "rgba(255,244,194,0.5)");
}

function drawPalmUmbrella(ctx: Ctx, x: number, base: number, variant: number): void {
  const u = UMBRELLA_PAIRS[wrapMod(variant, UMBRELLA_PAIRS.length)];
  drawPalm(ctx, x - 9, base, variant);
  drawBeachUmbrella(ctx, x + 8, base, 13, u.main, u.stripe);
  // Beach towel spread under the umbrella.
  px(ctx, x + 2, base - 2, 13, 2, u.main);
  px(ctx, x + 4, base - 2, 9, 1, u.stripe);
  px(ctx, x + 6, base - 3, 4, 1, u.stripe);
}

const ROWBOAT_FLAGS = ["#fb7185", "#4fd1c5", "#f6c85f", "#c98bb0"];

function drawRowboat(ctx: Ctx, x: number, base: number, variant: number): void {
  const flag = ROWBOAT_FLAGS[wrapMod(variant, ROWBOAT_FLAGS.length)];
  const hull = variant % 2 === 0 ? "#7a5436" : "#8a5f3a";
  const hullDark = variant % 2 === 0 ? "#5b3d2a" : "#6b452d";
  // Wooden stands reach the sand.
  px(ctx, x - 16, base - 7, 2, 7, "#2a3a4e");
  px(ctx, x + 14, base - 7, 2, 7, "#2a3a4e");
  px(ctx, x - 17, base - 2, 5, 2, "#22303f");
  px(ctx, x + 12, base - 2, 5, 2, "#22303f");
  // Hull.
  px(ctx, x - 17, base - 11, 34, 5, hull);
  px(ctx, x - 17, base - 11, 34, 1, "#e8926c");
  px(ctx, x - 14, base - 6, 28, 2, hullDark);
  px(ctx, x - 12, base - 9, 24, 1, "#f1e4cf");
  // Mast + pennant.
  px(ctx, x - 1, base - 22, 2, 12, "#f1e4cf");
  px(ctx, x + 1, base - 21, 8, 4, flag);
  px(ctx, x + 6, base - 17, 3, 2, flag);
}

interface BoardPalette {
  a: string;
  b: string;
  c: string;
}

const BOARD_PALETTES: readonly BoardPalette[] = [
  { a: "#4fd1c5", b: "#e8ecf4", c: "#fb7185" },
  { a: "#f6c85f", b: "#fff4c2", c: "#e07a6b" },
  { a: "#fb7185", b: "#f1e4cf", c: "#4fd1c5" },
  { a: "#7c5cff", b: "#e8ecf4", c: "#f6c85f" },
];

function drawSurfboardRack(ctx: Ctx, x: number, base: number, variant: number): void {
  const pal = BOARD_PALETTES[wrapMod(variant, BOARD_PALETTES.length)];
  // Driftwood rack: base, uprights, crossbar.
  px(ctx, x - 13, base - 3, 26, 3, "#4a3426");
  px(ctx, x - 13, base - 3, 26, 1, "#6b4a2f");
  px(ctx, x - 11, base - 11, 2, 9, "#6b4a2f");
  px(ctx, x + 9, base - 11, 2, 9, "#6b4a2f");
  px(ctx, x - 11, base - 11, 22, 2, "#8a6243");
  px(ctx, x - 11, base - 11, 22, 1, "#a67c52");
  // Board A (taller).
  px(ctx, x - 5, base - 21, 5, 19, pal.a);
  px(ctx, x - 4, base - 21, 1, 19, pal.b);
  px(ctx, x - 5, base - 13, 5, 3, pal.c);
  px(ctx, x - 4, base - 23, 3, 2, pal.a);
  px(ctx, x - 3, base - 6, 2, 2, pal.c);
  // Board B (shorter).
  px(ctx, x + 3, base - 18, 5, 16, pal.c);
  px(ctx, x + 4, base - 18, 1, 16, "#f1e4cf");
  px(ctx, x + 3, base - 10, 5, 2, pal.a);
  px(ctx, x + 4, base - 20, 3, 2, pal.c);
  // Rolled towel wedged under the rack.
  px(ctx, x + 11, base - 5, 3, 5, "#f1e4cf");
  px(ctx, x + 11, base - 5, 3, 1, pal.c);
}

const SAND_FLAGS = ["#fb7185", "#4fd1c5", "#f6c85f", "#c98bb0"];

function drawSandcastle(ctx: Ctx, x: number, base: number, variant: number): void {
  const flag = SAND_FLAGS[wrapMod(variant, SAND_FLAGS.length)];
  // Sand base.
  px(ctx, x - 10, base - 5, 20, 5, "#d8b16d");
  px(ctx, x - 10, base - 5, 20, 1, "#e6c27f");
  px(ctx, x - 10, base - 3, 20, 1, "#c49a58");
  // Battlement towers.
  px(ctx, x - 8, base - 10, 6, 5, "#e6c27f");
  px(ctx, x + 2, base - 10, 6, 5, "#e6c27f");
  px(ctx, x - 8, base - 11, 2, 1, "#f0d08f");
  px(ctx, x - 5, base - 11, 2, 1, "#f0d08f");
  px(ctx, x + 2, base - 11, 2, 1, "#f0d08f");
  px(ctx, x + 5, base - 11, 2, 1, "#f0d08f");
  // Center keep reaches down into the base.
  px(ctx, x - 3, base - 15, 6, 11, "#f0d08f");
  px(ctx, x - 3, base - 15, 6, 1, "#f8dfa4");
  px(ctx, x - 2, base - 16, 1, 1, "#f0d08f");
  px(ctx, x + 1, base - 16, 1, 1, "#f0d08f");
  // Gate + arrow slits.
  px(ctx, x - 1, base - 7, 3, 4, "#7a5436");
  px(ctx, x - 6, base - 8, 2, 2, "#7a5436");
  px(ctx, x + 5, base - 8, 2, 2, "#7a5436");
  // Flag planted in the keep.
  px(ctx, x, base - 23, 1, 8, "#5b3d2a");
  px(ctx, x + 1, base - 23, 5, 3, flag);
  px(ctx, x + 4, base - 20, 2, 2, flag);
  // Bucket + spade beside the castle.
  px(ctx, x + 11, base - 5, 5, 5, "#4fd1c5");
  px(ctx, x + 10, base - 6, 7, 1, "#6ee7d8");
  px(ctx, x + 12, base - 5, 2, 1, "#f6c85f");
  px(ctx, x - 13, base - 7, 1, 5, "#8a6243");
  px(ctx, x - 14, base - 3, 3, 3, "#c7d4e2");
}

interface TowerStyle {
  roof: string;
  roofHi: string;
  wall: string;
  shade: string;
  accent: string;
}

const TOWER_STYLES: readonly TowerStyle[] = [
  { roof: "#fb7185", roofHi: "#ffc2cf", wall: "#f1e4cf", shade: "#d8c7ae", accent: "#4fd1c5" },
  { roof: "#4fd1c5", roofHi: "#a7f3ec", wall: "#e8eef2", shade: "#c7d4e2", accent: "#fb7185" },
  { roof: "#f6c85f", roofHi: "#ffe7a3", wall: "#f4e8d4", shade: "#d8c7ae", accent: "#4fd1c5" },
  { roof: "#c98bb0", roofHi: "#e8c7dd", wall: "#eef0f4", shade: "#cfd6e2", accent: "#f6c85f" },
];

function drawLifeguardTower(ctx: Ctx, x: number, base: number, variant: number): void {
  const s = TOWER_STYLES[wrapMod(variant, TOWER_STYLES.length)];
  // Cross-braced stilts.
  px(ctx, x - 14, base - 14, 3, 14, "#5b3d2a");
  px(ctx, x + 11, base - 14, 3, 14, "#5b3d2a");
  px(ctx, x - 14, base - 14, 1, 14, "#8a6243");
  px(ctx, x + 11, base - 14, 1, 14, "#8a6243");
  px(ctx, x - 12, base - 10, 24, 2, "#7a5436");
  line(ctx, x - 11, base - 13, x + 11, base - 2, "#6b4a2f");
  line(ctx, x + 11, base - 13, x - 11, base - 2, "#6b4a2f");
  // Deck.
  px(ctx, x - 16, base - 17, 32, 3, "#8a6243");
  px(ctx, x - 16, base - 17, 32, 1, "#b07a4d");
  px(ctx, x - 15, base - 14, 30, 1, "#3a2b22");
  // Hut body.
  px(ctx, x - 11, base - 32, 22, 15, s.wall);
  px(ctx, x - 11, base - 32, 22, 2, s.shade);
  px(ctx, x + 6, base - 32, 5, 15, s.shade);
  px(ctx, x - 11, base - 18, 22, 1, s.shade);
  // Life ring mounted on the wall.
  px(ctx, x - 10, base - 26, 3, 5, "#fb7185");
  px(ctx, x - 9, base - 25, 1, 3, s.wall);
  // Lookout window with glass glint.
  px(ctx, x - 7, base - 29, 9, 7, "#21384d");
  px(ctx, x - 6, base - 28, 7, 5, "#4fd1c5");
  px(ctx, x - 4, base - 28, 1, 5, "#21384d");
  px(ctx, x - 6, base - 26, 7, 1, "#bfe9f2");
  px(ctx, x - 6, base - 28, 2, 1, "#e8f8ff");
  // Door + knob.
  px(ctx, x + 3, base - 26, 5, 9, "#21384d");
  px(ctx, x + 4, base - 25, 3, 8, "#7a5436");
  px(ctx, x + 6, base - 22, 1, 1, s.accent);
  // Stepped pitched roof.
  px(ctx, x - 15, base - 35, 30, 3, s.roof);
  px(ctx, x - 12, base - 38, 24, 3, s.roof);
  px(ctx, x - 8, base - 41, 16, 3, s.roof);
  px(ctx, x - 4, base - 42, 8, 1, s.roofHi);
  px(ctx, x - 15, base - 35, 30, 1, s.roofHi);
  px(ctx, x - 12, base - 38, 24, 1, s.roofHi);
  px(ctx, x - 8, base - 41, 16, 1, s.roofHi);
  // Flag on top.
  px(ctx, x + 1, base - 51, 2, 10, "#f1e4cf");
  px(ctx, x + 3, base - 51, 8, 4, s.roof);
  px(ctx, x + 3, base - 51, 8, 1, s.roofHi);
  px(ctx, x + 7, base - 48, 4, 2, s.roof);
}

interface IceCreamStyle {
  body: string;
  trim: string;
  scoop: string;
  scoopHi: string;
}

const ICECREAM_STYLES: readonly IceCreamStyle[] = [
  { body: "#8fe3d0", trim: "#3aa5a0", scoop: "#f7a6b4", scoopHi: "#ffd7df" },
  { body: "#f7a6b4", trim: "#d9647a", scoop: "#8fe3d0", scoopHi: "#d4f7ee" },
  { body: "#f6d38c", trim: "#d9a24a", scoop: "#f7a6b4", scoopHi: "#ffd7df" },
  { body: "#cdb8ee", trim: "#8a6fc0", scoop: "#f6d38c", scoopHi: "#fff0c2" },
];

function drawIceCreamCart(ctx: Ctx, x: number, base: number, variant: number): void {
  const s = ICECREAM_STYLES[wrapMod(variant, ICECREAM_STYLES.length)];
  // Wheels tucked under the box.
  for (const wx of [x - 11, x + 11]) {
    pixelCircle(ctx, wx, base - 5, 5, "#1a2a3a");
    pixelCircle(ctx, wx, base - 5, 3, "#f1e4cf");
    px(ctx, wx - 1, base - 6, 2, 2, s.trim);
  }
  // Pastel cart box with shaded side + bottom band.
  px(ctx, x - 16, base - 21, 32, 13, s.body);
  px(ctx, x + 9, base - 21, 7, 13, s.trim);
  px(ctx, x - 16, base - 11, 32, 3, s.trim);
  px(ctx, x - 16, base - 21, 32, 1, "#ffffff");
  // Painted label.
  drawPixelWord(ctx, "ICE", x - 2, base - 19, 1, s.trim);
  px(ctx, x + 4, base - 19, 2, 2, "#f1e4cf");
  px(ctx, x + 4, base - 16, 2, 1, "#f1e4cf");
  // Counter top.
  px(ctx, x - 18, base - 24, 36, 3, "#f1e4cf");
  px(ctx, x - 18, base - 24, 36, 1, "#fffaf0");
  px(ctx, x - 18, base - 21, 36, 1, s.trim);
  // Striped awning on two short posts.
  px(ctx, x - 17, base - 29, 2, 5, "#f1e4cf");
  px(ctx, x + 15, base - 29, 2, 5, "#f1e4cf");
  px(ctx, x - 18, base - 30, 36, 4, s.trim);
  for (let i = -16; i < 17; i += 8) px(ctx, x + i, base - 30, 4, 4, "#f1e4cf");
  for (let i = -18; i < 18; i += 8) px(ctx, x + i, base - 26, 5, 1, s.trim);
  px(ctx, x - 18, base - 30, 36, 1, s.scoopHi);
  // Giant ice-cream cone sign rising off the awning.
  px(ctx, x - 1, base - 33, 3, 3, "#d9a24a");
  px(ctx, x - 2, base - 36, 5, 3, "#e8b45e");
  px(ctx, x - 3, base - 39, 7, 3, "#d9a24a");
  px(ctx, x - 4, base - 42, 9, 3, s.scoop);
  px(ctx, x - 5, base - 44, 11, 2, s.scoop);
  px(ctx, x - 3, base - 42, 3, 2, s.scoopHi);
  px(ctx, x - 1, base - 46, 3, 2, "#e04a5a");
  px(ctx, x, base - 47, 1, 1, "#f6c85f");
}

function drawUmbrellaPair(ctx: Ctx, x: number, base: number, variant: number): void {
  const a = UMBRELLA_PAIRS[wrapMod(variant, UMBRELLA_PAIRS.length)];
  const b = UMBRELLA_PAIRS[wrapMod(variant + 1, UMBRELLA_PAIRS.length)];
  // Two striped umbrellas, the taller one slightly behind the shorter.
  drawBeachUmbrella(ctx, x - 10, base, 22, a.main, a.stripe);
  drawBeachUmbrella(ctx, x + 11, base, 17, b.main, b.stripe);
  // Towels laid out under each pole.
  px(ctx, x - 18, base - 2, 13, 2, a.stripe);
  px(ctx, x - 16, base - 2, 9, 1, a.main);
  px(ctx, x + 5, base - 2, 14, 2, b.stripe);
  px(ctx, x + 7, base - 2, 10, 1, b.main);
  // Beach ball resting between the towels.
  pixelCircle(ctx, x - 1, base - 4, 4, "#f1e4cf");
  px(ctx, x - 3, base - 6, 3, 2, a.main);
  px(ctx, x - 1, base - 3, 2, 3, b.main);
  px(ctx, x + 1, base - 6, 2, 2, "#4fd1c5");
  px(ctx, x - 2, base - 7, 1, 1, "#fffaf0");
}

function drawBeachSurfboard(ctx: Ctx, x: number, base: number, variant: number): void {
  const pal = BOARD_PALETTES[wrapMod(variant, BOARD_PALETTES.length)];
  // Little sand mound the board is planted in.
  px(ctx, x - 7, base - 3, 14, 3, "#d8b16d");
  px(ctx, x - 5, base - 4, 10, 1, "#e6c27f");
  // Upright surfboard: rounded nose, wider belly, tapered tail.
  px(ctx, x - 2, base - 28, 5, 2, pal.a);
  px(ctx, x - 3, base - 26, 7, 2, pal.a);
  px(ctx, x - 3, base - 24, 7, 20, pal.a);
  px(ctx, x - 4, base - 19, 9, 10, pal.a);
  px(ctx, x - 2, base - 5, 5, 3, pal.a);
  // Stringer + color band.
  px(ctx, x, base - 27, 1, 22, pal.b);
  px(ctx, x - 3, base - 15, 7, 3, pal.c);
  px(ctx, x - 4, base - 14, 9, 1, pal.b);
  // Shaded right rail.
  px(ctx, x + 2, base - 23, 1, 16, "rgba(0,0,0,0.15)");
  // Towel + shell beside the board.
  px(ctx, x + 6, base - 2, 12, 2, pal.c);
  px(ctx, x + 8, base - 2, 8, 1, pal.b);
  px(ctx, x + 12, base - 4, 2, 2, "#f1e4cf");
  px(ctx, x + 16, base - 2, 3, 2, pal.a);
}

const BREW_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "palm",
    weights: [26, 26, 16, 26, 24],
    draw: (ctx, x, base, variant) => drawPalm(ctx, x, base, variant),
  },
  {
    id: "beach-shack",
    weights: [22, 18, 32, 14, 18],
    draw: (ctx, x, base, variant) => drawBeachShack(ctx, x, base, variant),
  },
  {
    id: "palm-umbrella",
    weights: [18, 22, 24, 22, 24],
    draw: (ctx, x, base, variant) => drawPalmUmbrella(ctx, x, base, variant),
  },
  {
    id: "rowboat",
    weights: [18, 12, 14, 16, 14],
    draw: (ctx, x, base, variant) => drawRowboat(ctx, x, base, variant),
  },
  {
    id: "surfboard_rack",
    weights: [16, 6, 8, 12, 6],
    draw: (ctx, x, base, variant) => drawSurfboardRack(ctx, x, base, variant),
  },
  {
    id: "sandcastle",
    weights: [8, 6, 6, 10, 8],
    draw: (ctx, x, base, variant) => drawSandcastle(ctx, x, base, variant),
  },
  {
    id: "lifeguard_tower",
    weights: [6, 12, 8, 6, 8],
    draw: (ctx, x, base, variant) => drawLifeguardTower(ctx, x, base, variant),
  },
  {
    id: "ice_cream_cart",
    weights: [4, 8, 14, 8, 12],
    draw: (ctx, x, base, variant) => drawIceCreamCart(ctx, x, base, variant),
  },
  {
    id: "umbrella_pair",
    weights: [10, 14, 16, 16, 16],
    draw: (ctx, x, base, variant) => drawUmbrellaPair(ctx, x, base, variant),
  },
  {
    id: "beach_surfboard",
    weights: [8, 10, 10, 12, 10],
    draw: (ctx, x, base, variant) => drawBeachSurfboard(ctx, x, base, variant),
  },
];

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x, topY - 2, 1, 2, "#4fd1c5");
    px(ctx, x + 2, topY - 3, 1, 3, "#6ee7d8");
  } else if (variant === 1) {
    px(ctx, x, topY - 1, 3, 1, "#b07a4d");
  } else if (variant === 2) {
    px(ctx, x, topY - 4, 1, 4, "#3aa5a0");
    px(ctx, x + 2, topY - 2, 1, 2, "#4fd1c5");
  } else {
    px(ctx, x, topY - 1, 2, 1, "#f1e4cf");
    px(ctx, x + 4, topY - 2, 1, 2, "#3aa5a0");
  }
}

export const BREW_BAY: Biome = {
  id: "brew",
  name: "Brew Bay",
  sky: ["#1b244d", "#33366f", "#684686", "#b36080", "#e8926c", "#f6c85f"],
  sun: "#ffe7a3",
  sunX: 388,
  sunY: 42,
  sunR: 13,
  stars: false,
  far1: "#214661",
  far2: "#18354e",
  sea: "#1d526a",
  seaHi: "#2d7d8f",
  groundTop: "#f2b56b",
  groundBody: "#1e2c42",
  groundEdge: "#4fd1c5",
  pathDot: "#f6c85f",
  verge: "#173149",
  accent: "#4fd1c5",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(255, 225, 195, 0.52)",
  stampArt: [
    "........",
    "...yy...",
    "..yyyy..",
    "...yy...",
    "........",
    "c.c.c.c.",
    ".c.c.c.c",
    "........",
  ],
  stampColors: { y: "#f6c85f", c: "#4fd1c5" },
  propSpacing: 215,
  elements: BREW_ELEMENTS,
  drawFar,
  drawVerge,
};
