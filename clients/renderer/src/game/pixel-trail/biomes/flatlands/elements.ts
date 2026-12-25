// Flatlands roadside catalog — quiet rural prairie props. Every element is
// grounded on its terrain contact point (0, 0), built from deterministic pixel
// primitives (no Math.random) and varies across 4 stable variants where it
// makes sense. Weights are per route zone; the catalog wraps the sixth zone
// ("The Longest Straight") back onto the opening calm mix.
import { px, line, pixelCircle, wrapMod } from "../../pixel";
import type { Ctx, BiomeElement } from "../../types";
import { P, sagWire } from "./shared";

// ---- fence -----------------------------------------------------------------

function drawFencePost(ctx: Ctx, x: number, base: number, variant: number): void {
  const weathered = variant % 2 === 0;
  const tone = weathered ? P.wood : P.straw;
  const dark = weathered ? P.woodDark : P.strawDark;
  const hi = weathered ? P.woodHi : P.strawHi;
  px(ctx, x - 6, base - 1, 48, 2, P.shadow);
  // Two fence rails run from the post toward the next post down the line.
  for (const ry of [base - 13, base - 25]) {
    px(ctx, x + 2, ry, 42, 3, tone);
    px(ctx, x + 2, ry, 42, 1, hi);
    px(ctx, x + 2, ry + 2, 42, 1, dark);
  }
  // Post planted in the ground.
  px(ctx, x - 3, base - 31, 6, 31, tone);
  px(ctx, x - 3, base - 31, 2, 31, hi);
  px(ctx, x + 1, base - 31, 2, 31, dark);
  px(ctx, x - 4, base - 33, 8, 3, dark);
  px(ctx, x - 4, base - 33, 8, 1, hi);
  // Nail heads.
  px(ctx, x - 1, base - 13, 2, 2, dark);
  px(ctx, x - 1, base - 25, 2, 2, dark);
  if (variant >= 2) {
    // A leaning brace on the older posts.
    line(ctx, x + 2, base - 1, x + 12, base - 24, dark);
  }
  if (variant === 3) {
    // Berry vine climbing the shaded side.
    px(ctx, x + 2, base - 8, 1, 8, P.grassDark);
    px(ctx, x + 3, base - 11, 1, 4, P.grass);
    px(ctx, x + 1, base - 14, 2, 2, P.grass);
  }
}

// ---- telephone pole --------------------------------------------------------

function drawTelephonePole(ctx: Ctx, x: number, base: number, variant: number): void {
  const h = variant === 2 ? 70 : 66;
  const top = base - h;
  px(ctx, x - 6, base - 1, 14, 2, P.shadow);
  // Weathered pole.
  px(ctx, x - 1, top, 4, h, P.pole);
  px(ctx, x - 1, top, 1, h, P.woodHi);
  px(ctx, x + 2, top, 1, h, P.poleDark);
  // Main crossarm with four glass insulators.
  const armY = top + 6;
  px(ctx, x - 14, armY, 29, 3, P.poleDark);
  px(ctx, x - 14, armY, 29, 1, P.woodHi);
  for (const ix of [-11, -4, 4, 11]) {
    px(ctx, x + ix - 1, armY - 2, 2, 2, "#cfe0dc");
    px(ctx, x + ix - 1, armY - 2, 1, 1, "#f4fbf8");
  }
  // A lower, shorter arm on alternating poles.
  if (variant % 2 === 1) {
    const arm2Y = top + 15;
    px(ctx, x - 10, arm2Y, 21, 3, P.poleDark);
    px(ctx, x - 10, arm2Y, 21, 1, P.woodHi);
    for (const ix of [-7, 7]) {
      px(ctx, x + ix - 1, arm2Y - 2, 2, 2, "#cfe0dc");
      px(ctx, x + ix - 1, arm2Y - 2, 1, 1, "#f4fbf8");
    }
    sagWire(ctx, x - 7, arm2Y - 2, x - 42, 5, "rgba(70, 62, 54, 0.55)");
    sagWire(ctx, x + 7, arm2Y - 2, x + 42, 5, "rgba(70, 62, 54, 0.55)");
  }
  // Pole-mounted transformer drum on variants 1 and 2.
  if (variant === 1 || variant === 2) {
    px(ctx, x + 3, top + 20, 8, 13, "#5d6b63");
    px(ctx, x + 3, top + 20, 2, 13, "#7b8a80");
    px(ctx, x + 9, top + 20, 2, 13, "#48544e");
    px(ctx, x + 2, top + 19, 10, 2, "#3f4a45");
    px(ctx, x + 4, top + 23, 1, 7, "#c9d2cb");
  }
  // Wires leaving the top arm to either side (ends sit at wire height).
  const wireY = armY - 2;
  sagWire(ctx, x - 11, wireY, x - 46, 5, "rgba(70, 62, 54, 0.55)");
  sagWire(ctx, x + 11, wireY, x + 46, 5, "rgba(70, 62, 54, 0.55)");
}

// ---- hay bale --------------------------------------------------------------

function drawHayBale(ctx: Ctx, x: number, base: number, variant: number): void {
  if (variant % 2 === 0) {
    // Round bale rolled out into the field.
    const r = variant === 2 ? 8 : 10;
    px(ctx, x - r - 3, base - 1, r * 2 + 7 + (variant === 3 ? 16 : 0), 2, P.shadow);
    const cy = base - r - 1;
    pixelCircle(ctx, x, cy, r + 1, P.strawDark);
    pixelCircle(ctx, x, cy, r, P.straw);
    // Spiral shading + sunlit shoulder.
    pixelCircle(ctx, x - 1, cy - 1, Math.max(2, r - 4), P.strawHi);
    pixelCircle(ctx, x + 1, cy + 1, 2, P.strawDark);
    // Twine bands across the face.
    for (const dy of [-4, 3]) {
      const half = Math.floor(Math.sqrt(Math.max(0, r * r - dy * dy))) - 1;
      if (half > 1) px(ctx, x - half, cy + dy, half * 2, 1, P.strawDark);
    }
    // Loose straw at the base.
    px(ctx, x - r - 2, base - 3, 4, 1, P.strawHi);
    px(ctx, x + r - 1, base - 2, 5, 1, P.straw);
    if (variant === 3) {
      // A second, smaller bale resting beside it.
      const r2 = 6;
      pixelCircle(ctx, x + 15, base - r2 - 1, r2 + 1, P.strawDark);
      pixelCircle(ctx, x + 15, base - r2 - 1, r2, P.straw);
      pixelCircle(ctx, x + 14, base - r2 - 2, 2, P.strawHi);
    }
  } else {
    // Rectangular bales stacked at the field edge.
    px(ctx, x - 15, base - 1, 32, 2, P.shadow);
    px(ctx, x - 13, base - 11, 26, 11, P.straw);
    px(ctx, x - 13, base - 11, 26, 2, P.strawHi);
    px(ctx, x - 13, base - 6, 26, 1, P.strawDark);
    for (const bx of [-6, 1, 8]) px(ctx, x + bx, base - 11, 1, 11, P.strawDark);
    px(ctx, x - 13, base - 1, 26, 1, P.strawDark);
    if (variant === 1) {
      px(ctx, x - 9, base - 21, 22, 10, P.straw);
      px(ctx, x - 9, base - 21, 22, 2, P.strawHi);
      px(ctx, x - 9, base - 16, 22, 1, P.strawDark);
      for (const bx of [-3, 4, 10]) px(ctx, x + bx, base - 21, 1, 10, P.strawDark);
      px(ctx, x - 9, base - 12, 22, 1, P.strawDark);
    } else {
      // Loose straw and a pitchfork left leaning on the stack.
      px(ctx, x - 5, base - 13, 3, 2, P.strawHi);
      px(ctx, x + 5, base - 14, 2, 3, P.straw);
      line(ctx, x + 12, base - 1, x + 16, base - 22, P.woodDark);
      px(ctx, x + 14, base - 24, 5, 2, P.steelDark);
      px(ctx, x + 14, base - 22, 1, 3, P.steelDark);
      px(ctx, x + 18, base - 22, 1, 3, P.steelDark);
    }
  }
}

// ---- grain silo ------------------------------------------------------------

const SILO_PALETTES = [
  { body: "#d8d0ba", hi: "#efe8d4", dark: "#b1a78e", roof: "#8a8474", seam: "#c4baa0" },
  { body: "#9fb0b8", hi: "#c3d0d4", dark: "#7a8b94", roof: "#5f6e78", seam: "#8b9da6" },
  { body: "#e3d7b4", hi: "#f6eccd", dark: "#bfb08a", roof: "#6f8a6a", seam: "#cfc098" },
  { body: "#cf9c6a", hi: "#e6b885", dark: "#a87a50", roof: "#6a5a52", seam: "#bc8a5a" },
];

function drawGrainSilo(ctx: Ctx, x: number, base: number, variant: number): void {
  const pal = SILO_PALETTES[wrapMod(variant, SILO_PALETTES.length)];
  const h = 56 + (variant === 3 ? 8 : variant === 1 ? 4 : 0);
  const top = base - h;
  px(ctx, x - 15, base - 1, 30, 2, P.shadow);
  // Cylindrical body with a sunlit flank and shaded far side.
  px(ctx, x - 11, top, 22, h, pal.body);
  px(ctx, x - 11, top, 5, h, pal.hi);
  px(ctx, x + 7, top, 4, h, pal.dark);
  // Rolling seams every few rows.
  for (let y = top + 8; y < base - 3; y += 9) {
    px(ctx, x - 11, y, 22, 1, pal.seam);
    px(ctx, x - 11, y + 1, 22, 1, "rgba(255, 255, 255, 0.12)");
  }
  // Domed cap with vent.
  px(ctx, x - 12, top - 2, 24, 3, pal.roof);
  px(ctx, x - 9, top - 5, 18, 3, pal.roof);
  px(ctx, x - 5, top - 8, 10, 3, pal.roof);
  px(ctx, x - 2, top - 11, 4, 3, pal.dark);
  px(ctx, x - 9, top - 5, 6, 1, "rgba(255, 255, 255, 0.2)");
  // Ladder up the shaded side.
  px(ctx, x + 1, top + 3, 1, h - 5, pal.dark);
  px(ctx, x + 5, top + 3, 1, h - 5, pal.dark);
  for (let y = top + 6; y < base - 4; y += 6) px(ctx, x + 1, y, 5, 1, pal.dark);
  // Loading hatch + base plinth.
  px(ctx, x - 8, base - 18, 6, 8, pal.dark);
  px(ctx, x - 8, base - 18, 6, 1, pal.hi);
  px(ctx, x - 12, base - 4, 24, 4, pal.dark);
  px(ctx, x - 12, base - 4, 24, 1, pal.seam);
}

// ---- farm windmill / turbine -----------------------------------------------

function drawWindTurbine(ctx: Ctx, x: number, base: number, variant: number): void {
  const wooden = variant % 2 === 1;
  const steel = wooden ? P.wood : P.steel;
  const dark = wooden ? P.woodDark : P.steelDark;
  const hi = wooden ? P.woodHi : P.steelHi;
  const towerH = 44 + (variant === 2 ? 4 : 0);
  const top = base - towerH;
  px(ctx, x - 15, base - 1, 30, 2, P.shadow);
  // Tapered lattice tower: two legs drawn as column stacks + cross ties.
  for (let i = 0; i < towerH; i++) {
    const t = i / towerH;
    const half = Math.round(11 - t * 9);
    px(ctx, x - half - 1, base - 1 - i, 2, 1, dark);
    px(ctx, x + half - 1, base - 1 - i, 2, 1, dark);
    px(ctx, x - half - 1, base - 1 - i, 1, 1, steel);
    px(ctx, x + half - 1, base - 1 - i, 1, 1, steel);
  }
  // Cross rungs + diagonal braces.
  for (let i = 8; i < towerH - 2; i += 8) {
    const t = i / towerH;
    const half = Math.round(11 - t * 9);
    px(ctx, x - half, base - 1 - i, half * 2, 1, dark);
    if (i + 8 < towerH) {
      line(ctx, x - half + 1, base - 1 - i, x + half - 2, base - 1 - i - 8, steel);
      line(ctx, x + half - 2, base - 1 - i, x - half + 1, base - 1 - i - 8, steel);
    }
  }
  // Pump rod down the middle.
  px(ctx, x, top, 1, towerH - 2, dark);
  // Footings planted on the ground.
  px(ctx, x - 14, base - 3, 5, 3, dark);
  px(ctx, x + 9, base - 3, 5, 3, dark);
  // Rotor wheel: 12 blades at a stable per-variant phase.
  const phase = variant * 0.26;
  for (let b = 0; b < 12; b++) {
    const a = phase + (b * Math.PI * 2) / 12;
    line(
      ctx,
      x + Math.cos(a) * 4,
      top + Math.sin(a) * 4,
      x + Math.cos(a) * 11,
      top + Math.sin(a) * 11,
      hi,
    );
  }
  pixelCircle(ctx, x, top, 2, dark);
  px(ctx, x, top, 1, 1, P.steelHi);
  // Tail boom + vane pointing downwind.
  px(ctx, x + 3, top - 1, 12, 2, dark);
  px(ctx, x + 14, top - 5, 8, 10, wooden ? "#b86a4a" : "#c98a5a");
  px(ctx, x + 14, top - 5, 8, 2, "#e0a874");
  px(ctx, x + 14, top + 3, 8, 2, dark);
}

// ---- farmhouse -------------------------------------------------------------

const HOUSE_PALETTES = [
  { wall: "#f1e8d4", shade: "#d6c9ae", trim: "#fbf6ea", roof: "#6b5b53", roofHi: "#857268", door: "#7a5a3f" },
  { wall: "#f0dfae", shade: "#d1bd87", trim: "#faf0cf", roof: "#7b4f3e", roofHi: "#96644e", door: "#5f6b52" },
  { wall: "#cbd8cf", shade: "#a8b8ad", trim: "#eef4ec", roof: "#4f5a63", roofHi: "#67747f", door: "#8a4a3c" },
  { wall: "#d9c7a8", shade: "#b8a485", trim: "#efe2c9", roof: "#5e4c44", roofHi: "#7b655a", door: "#4d6a7a" },
];

function drawFarmhouse(ctx: Ctx, x: number, base: number, variant: number): void {
  const pal = HOUSE_PALETTES[wrapMod(variant, HOUSE_PALETTES.length)];
  px(ctx, x - 30, base - 1, 64, 2, P.shadow);
  // Main two-storey clapboard body.
  const wallTop = base - 32;
  px(ctx, x - 22, wallTop, 44, 32, pal.wall);
  px(ctx, x + 14, wallTop, 8, 32, pal.shade);
  for (let y = wallTop + 4; y < base; y += 5) {
    px(ctx, x - 22, y, 44, 1, "rgba(60, 56, 48, 0.08)");
  }
  px(ctx, x - 22, base - 4, 44, 4, pal.shade);
  // Gable roof: stepped shingles from the eaves to the ridge.
  for (let i = 0; i < 18; i++) {
    const half = Math.round(27 - i * 1.55);
    px(ctx, x - half, wallTop - 1 - i, half * 2, 1, i < 1 ? pal.roofHi : pal.roof);
  }
  px(ctx, x - 3, wallTop - 19, 6, 2, pal.roofHi);
  // Brick chimney with a soft curl of hearth smoke.
  px(ctx, x + 9, wallTop - 18, 6, 12, "#9a5a45");
  px(ctx, x + 8, wallTop - 19, 8, 2, "#6e4033");
  px(ctx, x + 9, wallTop - 18, 2, 12, "#b57258");
  px(ctx, x + 11, wallTop - 24, 2, 3, "rgba(240, 236, 228, 0.35)");
  px(ctx, x + 13, wallTop - 30, 2, 3, "rgba(240, 236, 228, 0.22)");
  // Attic window.
  px(ctx, x - 4, wallTop - 12, 8, 8, pal.trim);
  px(ctx, x - 3, wallTop - 11, 6, 6, P.window);
  px(ctx, x - 1, wallTop - 11, 2, 6, pal.trim);
  // Upper-floor windows with shutters.
  for (const wx of [x - 17, x + 3]) {
    px(ctx, wx - 2, wallTop + 5, 15, 10, pal.trim);
    px(ctx, wx, wallTop + 6, 11, 8, P.window);
    px(ctx, wx + 5, wallTop + 6, 1, 8, pal.trim);
    px(ctx, wx - 3, wallTop + 6, 2, 8, pal.roof);
    px(ctx, wx + 11, wallTop + 6, 2, 8, pal.roof);
  }
  // Front door, stoop and small covered porch on the left.
  px(ctx, x + 8, base - 17, 10, 17, pal.trim);
  px(ctx, x + 9, base - 16, 8, 16, pal.door);
  px(ctx, x + 11, base - 12, 4, 5, P.window);
  px(ctx, x + 13, base - 8, 1, 2, P.steelHi);
  px(ctx, x + 5, base - 3, 16, 3, pal.shade);
  px(ctx, x - 2, base - 2, 14, 2, pal.trim);
  px(ctx, x - 24, base - 24, 25, 3, pal.roof);
  px(ctx, x - 24, base - 24, 25, 1, pal.roofHi);
  px(ctx, x - 23, base - 21, 2, 18, pal.trim);
  px(ctx, x - 12, base - 21, 2, 18, pal.trim);
  px(ctx, x - 6, base - 21, 2, 18, pal.trim);
  px(ctx, x - 24, base - 21, 25, 1, pal.shade);
  // Ground-floor window between the posts + a flower box.
  px(ctx, x - 10, base - 17, 11, 9, pal.trim);
  px(ctx, x - 9, base - 16, 9, 7, P.window);
  px(ctx, x - 4, base - 16, 1, 7, pal.trim);
  px(ctx, x - 10, base - 8, 11, 2, P.woodDark);
  px(ctx, x - 9, base - 9, 2, 1, "#d9774f");
  px(ctx, x - 5, base - 9, 2, 1, P.wheatHi);
  px(ctx, x - 2, base - 9, 2, 1, "#d9774f");
  // Bushes hugging the foundation on alternating variants.
  if (variant % 2 === 1) {
    pixelCircle(ctx, x - 27, base - 4, 5, P.sageDark);
    pixelCircle(ctx, x - 28, base - 5, 3, P.sage);
    px(ctx, x - 32, base - 2, 11, 2, P.sageDark);
  }
}

// ---- red barn --------------------------------------------------------------

const BARN_PALETTES = [
  { wall: "#b8473a", dark: "#8f342c", hi: "#d05d4a", trim: "#f4ead2", roof: "#6a655f", roofHi: "#857f78" },
  { wall: "#a13f33", dark: "#7c2f27", hi: "#bb5141", trim: "#efe2c8", roof: "#5a4c44", roofHi: "#75655c" },
  { wall: "#c2644a", dark: "#9b4a35", hi: "#da7c5c", trim: "#f6eedb", roof: "#6d6f66", roofHi: "#8a8c80" },
  { wall: "#9a5a4a", dark: "#7a4236", hi: "#b5715c", trim: "#eadfc8", roof: "#544842", roofHi: "#6e6058" },
];

function drawRedBarn(ctx: Ctx, x: number, base: number, variant: number): void {
  const pal = BARN_PALETTES[wrapMod(variant, BARN_PALETTES.length)];
  px(ctx, x - 36, base - 1, 74, 2, P.shadow);
  // Board-and-batten walls.
  const wallTop = base - 30;
  px(ctx, x - 28, wallTop, 56, 30, pal.wall);
  px(ctx, x + 18, wallTop, 10, 30, pal.dark);
  for (let bx = -24; bx < 28; bx += 4) px(ctx, x + bx, wallTop, 1, 30, pal.dark);
  px(ctx, x - 28, base - 4, 56, 4, pal.dark);
  // Gambrel roof: steep lower pitch, shallow upper pitch.
  for (let i = 0; i < 10; i++) {
    const half = 32 - Math.round(i * 0.9);
    px(ctx, x - half, wallTop - 1 - i, half * 2, 1, i === 0 ? pal.roofHi : pal.roof);
  }
  for (let i = 0; i < 10; i++) {
    const half = 24 - Math.round(i * 2.1);
    px(ctx, x - half, wallTop - 11 - i, half * 2, 1, pal.roof);
    px(ctx, x - half, wallTop - 11 - i, 2, 1, pal.roofHi);
  }
  px(ctx, x - 6, wallTop - 23, 12, 2, pal.roofHi);
  // Hayloft door in the gable with straw spilling from the sill.
  px(ctx, x - 6, wallTop - 19, 12, 11, pal.trim);
  px(ctx, x - 5, wallTop - 18, 10, 9, "#3b322d");
  px(ctx, x - 4, wallTop - 12, 8, 3, P.straw);
  px(ctx, x - 3, wallTop - 13, 6, 1, P.strawHi);
  px(ctx, x - 1, wallTop - 18, 2, 6, pal.trim);
  // Big double doors with the classic white X and dividing post.
  px(ctx, x - 15, base - 27, 30, 27, pal.trim);
  px(ctx, x - 13, base - 25, 26, 25, pal.dark);
  px(ctx, x - 12, base - 24, 24, 23, pal.wall);
  line(ctx, x - 12, base - 23, x + 11, base - 2, pal.trim);
  line(ctx, x + 11, base - 23, x - 12, base - 2, pal.trim);
  px(ctx, x, base - 24, 1, 23, pal.trim);
  px(ctx, x - 14, base - 2, 28, 2, pal.dark);
  // Side windows.
  for (const wx of [x - 25, x + 20]) {
    px(ctx, wx - 1, base - 21, 7, 8, pal.trim);
    px(ctx, wx, base - 20, 5, 6, P.windowFrame);
    px(ctx, wx, base - 19, 5, 2, "#f3d488");
  }
  // Cupola with weathervane on even variants; plain vane on odd ones.
  if (variant % 2 === 0) {
    px(ctx, x - 5, wallTop - 28, 10, 6, pal.trim);
    px(ctx, x - 3, wallTop - 27, 6, 4, P.windowFrame);
    px(ctx, x - 6, wallTop - 30, 12, 2, pal.roof);
    px(ctx, x - 1, wallTop - 37, 2, 7, "#4a4a52");
    px(ctx, x + 1, wallTop - 35, 5, 1, "#4a4a52");
    px(ctx, x + 5, wallTop - 36, 1, 3, "#4a4a52");
  } else {
    px(ctx, x - 1, wallTop - 29, 2, 6, "#4a4a52");
    px(ctx, x - 4, wallTop - 28, 8, 1, "#4a4a52");
  }
  // Scrap lumber pile against the barn on variant 3.
  if (variant === 3) {
    px(ctx, x + 27, base - 12, 18, 3, P.wood);
    px(ctx, x + 29, base - 15, 16, 3, P.strawDark);
    px(ctx, x + 31, base - 18, 12, 3, P.woodHi);
  }
}

// ---- scarecrow -------------------------------------------------------------

const SCARECROW_PALETTES = [
  { shirt: "#c0564a", shirtDark: "#964138", patch: "#4f7f9a", hat: "#8a6a48", hatDark: "#5f4831" },
  { shirt: "#4f7f9a", shirtDark: "#3b6178", patch: "#d9a441", hat: "#7a6a55", hatDark: "#54483a" },
  { shirt: "#d9a441", shirtDark: "#b07f2c", patch: "#b8473a", hat: "#8a6a48", hatDark: "#5f4831" },
  { shirt: "#7f9a6a", shirtDark: "#607a50", patch: "#c0564a", hat: "#6f5b48", hatDark: "#4c3e30" },
];

function drawScarecrow(ctx: Ctx, x: number, base: number, variant: number): void {
  const pal = SCARECROW_PALETTES[wrapMod(variant, SCARECROW_PALETTES.length)];
  px(ctx, x - 8, base - 1, 16, 2, P.shadow);
  // Weathered stake planted in the ground.
  px(ctx, x - 1, base - 24, 3, 24, P.wood);
  px(ctx, x - 1, base - 24, 1, 24, P.woodHi);
  px(ctx, x + 1, base - 24, 1, 24, P.poleDark);
  // Crossbeam shoulders with straw hands poking out of the cuffs.
  px(ctx, x - 13, base - 19, 27, 2, P.poleDark);
  px(ctx, x - 15, base - 20, 4, 3, P.strawHi);
  px(ctx, x - 16, base - 18, 2, 2, P.straw);
  px(ctx, x + 12, base - 20, 4, 3, P.strawHi);
  px(ctx, x + 15, base - 18, 2, 2, P.straw);
  // Flannel shirt with ragged hem and a patch.
  px(ctx, x - 8, base - 19, 16, 11, pal.shirt);
  px(ctx, x - 13, base - 19, 6, 5, pal.shirt);
  px(ctx, x + 7, base - 19, 6, 5, pal.shirt);
  px(ctx, x - 13, base - 19, 26, 1, pal.shirtDark);
  px(ctx, x - 8, base - 19, 3, 11, pal.shirtDark);
  px(ctx, x + 6, base - 19, 2, 11, pal.shirtDark);
  px(ctx, x - 1, base - 17, 2, 9, pal.patch);
  px(ctx, x + 2, base - 15, 4, 4, pal.patch);
  px(ctx, x + 3, base - 14, 2, 2, pal.shirtDark);
  // Ragged hem strands.
  for (const hx of [-7, -4, 0, 3, 6]) px(ctx, x + hx, base - 8, 2, 2, pal.shirtDark);
  // Burlap sack head with stitched face.
  px(ctx, x - 4, base - 28, 8, 9, "#d9c08a");
  px(ctx, x + 2, base - 28, 2, 9, "#bfa36c");
  px(ctx, x - 4, base - 28, 8, 1, "#e8d3a4");
  px(ctx, x - 2, base - 25, 1, 1, P.dark);
  px(ctx, x + 1, base - 25, 1, 1, P.dark);
  px(ctx, x - 1, base - 22, 3, 1, "#8a6a48");
  px(ctx, x - 2, base - 23, 1, 1, "#8a6a48");
  px(ctx, x + 2, base - 23, 1, 1, "#8a6a48");
  // Floppy hat: brim + crown + band.
  px(ctx, x - 8, base - 30, 17, 2, pal.hat);
  px(ctx, x - 8, base - 30, 17, 1, "#c4a274");
  px(ctx, x - 5, base - 36, 10, 6, pal.hat);
  px(ctx, x - 5, base - 36, 4, 6, "#c4a274");
  px(ctx, x - 5, base - 32, 10, 1, pal.hatDark);
  px(ctx, x + 4, base - 36, 1, 6, pal.hatDark);
}

// ---- grazing cow -----------------------------------------------------------

const COW_PALETTES = [
  { body: "#8f5a3c", dark: "#6f432c", patch: "#f1e8d6", hi: "#a9704c", muzzle: "#e3b7a6" },
  { body: "#f1ede2", dark: "#c9c2b2", patch: "#3a3430", hi: "#ffffff", muzzle: "#e3b7a6" },
  { body: "#c99a5f", dark: "#a67a44", patch: "#f1e4cc", hi: "#dbb078", muzzle: "#e3b7a6" },
  { body: "#6a5648", dark: "#4a3a30", patch: "#d9c7a8", hi: "#856d5c", muzzle: "#d8ad9c" },
];

function drawGrazingCow(ctx: Ctx, x: number, base: number, variant: number): void {
  const pal = COW_PALETTES[wrapMod(variant, COW_PALETTES.length)];
  const grazing = variant % 2 === 0;
  px(ctx, x - 18, base - 1, 40, 2, P.shadow);
  // Far-side legs first (shaded), then near legs (lit) planted on the ground.
  px(ctx, x - 5, base - 9, 3, 9, pal.dark);
  px(ctx, x + 9, base - 9, 3, 9, pal.dark);
  px(ctx, x - 8, base - 8, 3, 8, pal.body);
  px(ctx, x - 8, base - 2, 3, 2, P.dark);
  px(ctx, x + 6, base - 8, 3, 8, pal.body);
  px(ctx, x + 6, base - 2, 3, 2, P.dark);
  // Barrel body with a dark belly line and coat patches.
  px(ctx, x - 11, base - 18, 24, 10, pal.body);
  px(ctx, x - 9, base - 20, 20, 12, pal.body);
  px(ctx, x - 9, base - 20, 20, 2, pal.hi);
  px(ctx, x - 9, base - 10, 20, 2, pal.dark);
  px(ctx, x - 5, base - 17, 6, 4, pal.patch);
  px(ctx, x + 3, base - 16, 5, 6, pal.patch);
  if (variant === 1) px(ctx, x - 8, base - 13, 4, 3, pal.patch);
  // Tail swishing at the rump.
  px(ctx, x + 12, base - 17, 2, 8, pal.body);
  px(ctx, x + 12, base - 10, 2, 3, pal.dark);
  // Head: lowered to the grass or raised to watch the road.
  if (grazing) {
    px(ctx, x - 16, base - 13, 6, 8, pal.body);
    px(ctx, x - 21, base - 14, 8, 7, pal.body);
    px(ctx, x - 21, base - 15, 8, 2, pal.hi);
    px(ctx, x - 23, base - 11, 4, 4, pal.muzzle);
    px(ctx, x - 22, base - 11, 1, 1, pal.dark);
    px(ctx, x - 16, base - 13, 1, 1, P.dark);
    px(ctx, x - 19, base - 17, 2, 2, pal.dark);
    px(ctx, x - 16, base - 18, 1, 2, "#e8dcc0");
    px(ctx, x - 25, base - 2, 1, 2, P.grassDark);
    px(ctx, x - 23, base - 3, 1, 3, P.grass);
  } else {
    px(ctx, x - 16, base - 22, 6, 8, pal.body);
    px(ctx, x - 22, base - 25, 9, 8, pal.body);
    px(ctx, x - 22, base - 25, 9, 2, pal.hi);
    px(ctx, x - 24, base - 21, 4, 4, pal.muzzle);
    px(ctx, x - 23, base - 20, 1, 1, pal.dark);
    px(ctx, x - 18, base - 22, 1, 1, P.dark);
    px(ctx, x - 15, base - 26, 3, 2, pal.dark);
    px(ctx, x - 19, base - 27, 1, 2, "#e8dcc0");
    px(ctx, x - 14, base - 27, 1, 2, "#e8dcc0");
  }
}

// ---- wheat tuft ------------------------------------------------------------

function drawWheatStalk(
  ctx: Ctx,
  sx: number,
  base: number,
  height: number,
  lean: number,
  stem: string,
  head: string,
  hi: string,
): void {
  for (let i = 0; i < height; i++) {
    const t = i / height;
    px(ctx, sx + Math.round(lean * t * t), base - i, 1, 1, stem);
  }
  const tx = sx + lean;
  const ty = base - height;
  px(ctx, tx - 1, ty - 3, 1, 4, head);
  px(ctx, tx, ty - 5, 1, 6, head);
  px(ctx, tx + 1, ty - 3, 1, 4, head);
  px(ctx, tx - 1, ty - 2, 1, 1, hi);
  px(ctx, tx, ty - 4, 1, 1, hi);
  px(ctx, tx + 1, ty - 1, 1, 1, hi);
  // Awns whiskering out of the ear.
  px(ctx, tx - 2, ty - 5, 1, 2, hi);
  px(ctx, tx + 2, ty - 4, 1, 2, hi);
}

function drawWheatTuft(ctx: Ctx, x: number, base: number, variant: number): void {
  if (variant === 0) {
    // Young green-gold wheat.
    px(ctx, x - 6, base - 1, 15, 2, P.shadow);
    drawWheatStalk(ctx, x - 4, base, 9, -2, P.grass, P.wheat, P.wheatHi);
    drawWheatStalk(ctx, x - 1, base, 12, -1, P.grass, P.wheat, P.wheatHi);
    drawWheatStalk(ctx, x + 2, base, 10, 1, P.grass, P.wheat, P.wheatHi);
    drawWheatStalk(ctx, x + 5, base, 7, 2, P.grassDark, P.wheat, P.wheatHi);
    px(ctx, x - 5, base - 2, 2, 2, P.grassDark);
    px(ctx, x + 3, base - 2, 2, 2, P.grassDark);
  } else if (variant === 1) {
    // Ripe golden clump.
    px(ctx, x - 8, base - 1, 20, 2, P.shadow);
    drawWheatStalk(ctx, x - 5, base, 13, -2, P.strawDark, P.wheat, P.wheatHi);
    drawWheatStalk(ctx, x - 2, base, 16, -1, P.straw, P.wheat, P.wheatHi);
    drawWheatStalk(ctx, x + 1, base, 14, 0, P.straw, P.wheat, P.wheatHi);
    drawWheatStalk(ctx, x + 4, base, 17, 1, P.straw, P.wheat, P.wheatHi);
    drawWheatStalk(ctx, x + 7, base, 12, 2, P.strawDark, P.wheat, P.wheatHi);
    px(ctx, x - 6, base - 3, 2, 3, P.straw);
    px(ctx, x + 3, base - 3, 2, 3, P.strawDark);
  } else if (variant === 2) {
    // Ripe wheat with a prairie poppy tucked in.
    px(ctx, x - 7, base - 1, 18, 2, P.shadow);
    drawWheatStalk(ctx, x - 4, base, 12, -2, P.straw, P.wheat, P.wheatHi);
    drawWheatStalk(ctx, x - 1, base, 15, 0, P.straw, P.wheat, P.wheatHi);
    drawWheatStalk(ctx, x + 3, base, 11, 2, P.strawDark, P.wheat, P.wheatHi);
    // Poppy on a thin stem.
    px(ctx, x + 1, base - 8, 1, 6, P.grassDark);
    px(ctx, x, base - 10, 3, 2, "#d9774f");
    px(ctx, x + 1, base - 11, 1, 1, "#f2a27a");
    px(ctx, x, base - 2, 3, 2, P.grass);
  } else {
    // Cut stubble with a few short volunteer stalks.
    px(ctx, x - 9, base - 1, 22, 2, P.shadow);
    for (let i = 0; i < 7; i++) {
      const sx = x - 8 + i * 3;
      const h = 2 + ((i * 7 + 3) % 3);
      px(ctx, sx, base - h, 1, h, i % 2 === 0 ? P.straw : P.strawDark);
      px(ctx, sx, base - h, 1, 1, P.wheatHi);
    }
    drawWheatStalk(ctx, x - 3, base, 8, -1, P.straw, P.wheat, P.wheatHi);
    drawWheatStalk(ctx, x + 4, base, 10, 1, P.strawDark, P.wheat, P.wheatHi);
  }
}

// ---- tumbleweed ------------------------------------------------------------

function drawTumbleweedBall(
  ctx: Ctx,
  cx: number,
  base: number,
  r: number,
  seed: number,
): void {
  const cy = base - r;
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 > r * r) continue;
      const rim = d2 > (r - 1.5) * (r - 1.5);
      const weaveA = wrapMod(dx + dy + seed, 3) === 0;
      const weaveB = wrapMod(dx - dy + seed * 2, 4) === 0;
      if (!rim && !weaveA && !weaveB) continue;
      const col = rim ? P.strawDark : weaveA ? P.straw : P.strawHi;
      px(ctx, cx + dx, cy + dy, 1, 1, col);
    }
  }
  // A couple of stray twigs breaking the round silhouette.
  px(ctx, cx - r - 1, cy - 1, 2, 1, P.strawDark);
  px(ctx, cx + r - 1, cy + 2, 2, 1, P.strawDark);
}

function drawTumbleweed(ctx: Ctx, x: number, base: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x - 9, base - 1, 18, 2, P.shadow);
    drawTumbleweedBall(ctx, x, base, 7, 1);
  } else if (variant === 1) {
    px(ctx, x - 11, base - 1, 22, 2, P.shadow);
    drawTumbleweedBall(ctx, x, base, 9, 2);
  } else if (variant === 2) {
    px(ctx, x - 13, base - 1, 32, 2, P.shadow);
    drawTumbleweedBall(ctx, x - 4, base, 8, 3);
    drawTumbleweedBall(ctx, x + 9, base, 5, 4);
  } else {
    px(ctx, x - 10, base - 1, 22, 2, P.shadow);
    drawTumbleweedBall(ctx, x, base, 8, 5);
    // A stray twig resting against the ball.
    px(ctx, x + 10, base - 1, 7, 1, P.strawDark);
    px(ctx, x + 12, base - 2, 3, 1, P.straw);
  }
}

// ---- old pickup truck ------------------------------------------------------

const TRUCK_PALETTES = [
  { body: "#6f9aa0", hi: "#8fb8bd", dark: "#4f747a", trim: "#d9d2c0" },
  { body: "#b85a44", hi: "#d67a60", dark: "#8f4333", trim: "#e0d6c2" },
  { body: "#d2a659", hi: "#e8c47c", dark: "#a67e3d", trim: "#efe2c8" },
  { body: "#8a9aa8", hi: "#a9b8c4", dark: "#657584", trim: "#dde3e8" },
];

function drawOldTruck(ctx: Ctx, x: number, base: number, variant: number): void {
  const pal = TRUCK_PALETTES[wrapMod(variant, TRUCK_PALETTES.length)];
  px(ctx, x - 24, base - 1, 50, 2, P.shadow);
  // Wheels planted on the ground.
  for (const wx of [x - 13, x + 13]) {
    pixelCircle(ctx, wx, base - 6, 6, "#2f3338");
    pixelCircle(ctx, wx, base - 6, 3, P.steel);
    px(ctx, wx, base - 7, 1, 2, P.steelDark);
  }
  // Pickup bed side with wooden slats and a hay load peeking over.
  px(ctx, x - 22, base - 18, 23, 10, pal.body);
  px(ctx, x - 22, base - 18, 23, 2, pal.hi);
  px(ctx, x - 22, base - 10, 23, 2, pal.dark);
  px(ctx, x - 21, base - 15, 21, 1, pal.dark);
  px(ctx, x - 21, base - 13, 21, 1, pal.dark);
  px(ctx, x - 20, base - 21, 14, 3, P.straw);
  px(ctx, x - 17, base - 23, 9, 2, P.strawHi);
  px(ctx, x - 23, base - 19, 2, 3, pal.dark);
  px(ctx, x - 23, base - 17, 2, 2, "#d9534f");
  // Cab: roof, glass, door seam.
  px(ctx, x - 1, base - 27, 15, 19, pal.body);
  px(ctx, x - 1, base - 27, 15, 2, pal.hi);
  px(ctx, x, base - 29, 13, 3, pal.hi);
  px(ctx, x, base - 29, 13, 1, "#e6f0f0");
  px(ctx, x + 2, base - 25, 9, 7, "#a9c8ce");
  px(ctx, x + 2, base - 25, 3, 2, "#d5e8ea");
  px(ctx, x + 6, base - 25, 1, 7, pal.body);
  px(ctx, x + 10, base - 18, 3, 2, P.steelHi);
  px(ctx, x + 8, base - 17, 1, 8, pal.dark);
  // Hood and front fender.
  px(ctx, x + 13, base - 19, 11, 11, pal.body);
  px(ctx, x + 13, base - 19, 11, 2, pal.hi);
  px(ctx, x + 13, base - 10, 11, 2, pal.dark);
  px(ctx, x + 21, base - 15, 2, 4, pal.trim);
  px(ctx, x + 21, base - 18, 3, 3, P.window);
  px(ctx, x + 22, base - 11, 4, 2, P.steel);
  // Rust freckles + dusty bed on the older variants.
  if (variant % 2 === 1) {
    px(ctx, x - 17, base - 15, 3, 2, pal.dark);
    px(ctx, x + 15, base - 16, 3, 2, "#8a5a3c");
    px(ctx, x - 10, base - 21, 4, 1, P.strawDark);
  }
}

export const FLATLANDS_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "fence_post",
    weights: [8, 7, 9, 6, 11],
    draw: (ctx, x, base, variant) => drawFencePost(ctx, x, base, variant),
  },
  {
    id: "telephone_pole",
    weights: [9, 5, 16, 4, 10],
    draw: (ctx, x, base, variant) => drawTelephonePole(ctx, x, base, variant),
  },
  {
    id: "hay_bale",
    weights: [9, 10, 5, 11, 8],
    draw: (ctx, x, base, variant) => drawHayBale(ctx, x, base, variant),
  },
  {
    id: "grain_silo",
    weights: [3, 16, 2, 4, 1],
    draw: (ctx, x, base, variant) => drawGrainSilo(ctx, x, base, variant),
  },
  {
    id: "wind_turbine",
    weights: [6, 8, 4, 9, 6],
    draw: (ctx, x, base, variant) => drawWindTurbine(ctx, x, base, variant),
  },
  {
    id: "farmhouse",
    weights: [2, 9, 2, 7, 3],
    draw: (ctx, x, base, variant) => drawFarmhouse(ctx, x, base, variant),
  },
  {
    id: "red_barn",
    weights: [2, 12, 1, 8, 2],
    draw: (ctx, x, base, variant) => drawRedBarn(ctx, x, base, variant),
  },
  {
    id: "scarecrow",
    weights: [5, 3, 7, 8, 4],
    draw: (ctx, x, base, variant) => drawScarecrow(ctx, x, base, variant),
  },
  {
    id: "grazing_cow",
    weights: [6, 4, 3, 9, 5],
    draw: (ctx, x, base, variant) => drawGrazingCow(ctx, x, base, variant),
  },
  {
    id: "wheat_tuft",
    weights: [14, 6, 8, 14, 8],
    draw: (ctx, x, base, variant) => drawWheatTuft(ctx, x, base, variant),
  },
  {
    id: "tumbleweed",
    weights: [5, 2, 3, 4, 15],
    draw: (ctx, x, base, variant) => drawTumbleweed(ctx, x, base, variant),
  },
  {
    id: "old_truck",
    weights: [3, 5, 3, 4, 9],
    draw: (ctx, x, base, variant) => drawOldTruck(ctx, x, base, variant),
  },
];
