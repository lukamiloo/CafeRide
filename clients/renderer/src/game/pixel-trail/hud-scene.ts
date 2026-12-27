// Mini live "Cade cam" rendered inside the pop-out HUD. Reuses Cade's side-view
// sprite so the HUD character pedals with real cadence (1:1), spins wheels with
// speed, and tilts the road + rider with the incline grade, over the current
// biome's palette and a compact pixel backdrop that identifies each biome.
// Drawn at 192×88 logical pixels and scaled with pixelated CSS.
import { line, pixelCircle, px, wrapMod } from "./pixel";
import { drawCadeRider } from "./renderer";
import type { RiderAppearance } from "../../../../desktop/electron/appearance-contract";
import type { Biome, BiomeId, Ctx, VisualState } from "./types";
import { effortColorForPower } from "./world";

export const HUD_CADE_WIDTH = 192;
export const HUD_CADE_HEIGHT = 88;
const CENTER_X = HUD_CADE_WIDTH / 2;
const GROUND_Y = 68;
const HORIZON = 68;

const clamp = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

// Triangle wave in 0..1: crisp linear peaks for mountain ridges.
function tri(t: number): number {
  const f = t - Math.floor(t);
  return 1 - Math.abs(2 * f - 1);
}

// World-indexed skyline blocks used by city/toronto backdrops. Buildings fill
// down to the canvas bottom so sloped roads never reveal bare sky underneath.
function drawBlockLayer(
  ctx: Ctx,
  scrollPx: number,
  parallax: number,
  spacing: number,
  minH: number,
  maxH: number,
  color: string,
  offset: number,
  warmWindows: boolean,
): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  const shift = scrollPx * parallax;
  const kMin = Math.floor((shift - offset - 18) / spacing) - 1;
  const kMax = Math.ceil((shift + W + 18 - offset) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const r = (Math.imul(k + 101, 2654435761) >>> 0) % 9973;
    const h = minH + (r % (maxH - minH + 1));
    const bw = Math.max(8, Math.floor(spacing * 0.64));
    const x = Math.round(k * spacing + offset - shift);
    if (x + bw < -2 || x > W + 2) continue;
    const top = HORIZON - h;
    px(ctx, x, top, bw, H - top, color);
    if (warmWindows) {
      if (r % 3 === 0) px(ctx, x + 2, top + 3, 1, 1, "#f6d38c");
      if (r % 5 === 0) px(ctx, x + Math.max(2, bw - 4), top + 6, 1, 1, "#ffe7a3");
      if (r % 7 === 0) px(ctx, x + 4, top + 9, 1, 1, "#e9b877");
    }
  }
}

// ---- Brew Bay: sunrise ocean, headland + lighthouse, sea glints -------------

function drawBrewBackdrop(
  ctx: Ctx,
  b: Biome,
  scrollPx: number,
  t: number,
  reduced: boolean,
): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  // Headland silhouette on the left.
  for (let x = 0; x < 78; x += 2) {
    const edge =
      58 -
      Math.round(
        Math.sin((x / 78) * Math.PI) * 9 +
          Math.sin((x + scrollPx * 0.01) * 0.13) * 1.5,
      );
    px(ctx, x, edge, 2, H - edge, b.far1);
    px(ctx, x, edge, 2, 2, "#3a6a80");
  }
  // Lighthouse with red band, keeper's cottage and a soft beacon glow.
  const lx = 36;
  px(ctx, lx, 42, 4, 18, "#dfe9f2");
  px(ctx, lx, 46, 4, 3, "#fb7185");
  px(ctx, lx - 1, 40, 6, 2, "#26344d");
  px(ctx, lx + 1, 38, 2, 2, "#ffe7a3");
  px(ctx, lx - 13, 54, 8, 6, "#d9e5ef");
  px(ctx, lx - 14, 52, 10, 2, "#b75d64");
  px(ctx, lx - 10, 56, 2, 2, "#f6c85f");
  ctx.save();
  ctx.globalAlpha = reduced ? 0.14 : 0.15 + Math.sin(t * 1.7) * 0.05;
  px(ctx, lx + 3, 39, 18, 1, "#ffe7a3");
  px(ctx, lx + 3, 41, 11, 1, "#ffe7a3");
  ctx.restore();
  // Sea band + scrolling glints.
  px(ctx, 0, 60, W, H - 60, b.sea);
  px(ctx, 0, 60, W, 1, b.seaHi);
  const glintShift = wrapMod(scrollPx * 0.08, 24);
  for (let k = -1; k < 9; k++) {
    const gx = Math.round(k * 24 - glintShift + 6);
    const gy = 63 + wrapMod(k * 7, 4);
    px(ctx, gx, gy, 5, 1, b.seaHi);
    if (k % 2 === 0) px(ctx, gx + 6, gy + 2, 3, 1, "#6ee7d8");
  }
  // Small sailboat drifting along the bay.
  const boatX = Math.round(wrapMod(132 - scrollPx * 0.03, 260) - 30);
  if (boatX > -20 && boatX < W + 20) {
    px(ctx, boatX, 62, 10, 1, "#162a3d");
    px(ctx, boatX + 4, 51, 1, 11, "#e8ecf4");
    px(ctx, boatX + 5, 52, 5, 5, "#f1e4cf");
    px(ctx, boatX + 5, 57, 6, 4, "#e3d2b8");
  }
}

// ---- London (city): golden skyline, London Eye, Big Ben, Tower Bridge ------

function drawCityBackdrop(
  ctx: Ctx,
  b: Biome,
  scrollPx: number,
  t: number,
  reduced: boolean,
): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  // Far hazy skyline.
  drawBlockLayer(ctx, scrollPx, 0.012, 24, 8, 20, b.far1, 2, true);
  drawBlockLayer(ctx, scrollPx, 0.024, 20, 6, 15, b.far2, 9, true);

  // London Eye: slowly rotating spokes + rim + A-frame legs (left).
  const eyeX = 28;
  const eyeY = 40;
  const eyeR = 11;
  const eyeAngle = reduced ? 0.2 : 0.2 + t * 0.28;
  for (let i = 0; i < 16; i++) {
    const a = eyeAngle + (i * Math.PI * 2) / 16;
    const ex = Math.round(eyeX + Math.cos(a) * eyeR);
    const ey = Math.round(eyeY + Math.sin(a) * eyeR);
    line(ctx, eyeX, eyeY, ex, ey, "#2b405c", 1);
    px(ctx, ex, ey, 2, 2, i % 2 === 0 ? "#3d5876" : "#2b405c");
  }
  line(ctx, eyeX, eyeY, eyeX - 6, HORIZON + 2, "#22344d", 1);
  line(ctx, eyeX, eyeY, eyeX + 6, HORIZON + 2, "#22344d", 1);
  pixelCircle(ctx, eyeX, eyeY, 2, "#2b405c");
  px(ctx, eyeX, eyeY, 2, 2, "#f6d38c");

  // Elizabeth Tower (Big Ben) with a warm ticking clock face.
  const bx = 128;
  px(ctx, bx, 40, 7, H, "#2b405c");
  px(ctx, bx, 40, 2, H - 40, "#3d5876");
  px(ctx, bx - 1, 31, 9, 10, "#243650");
  px(ctx, bx + 1, 33, 5, 5, "#fff1c9");
  px(ctx, bx + 2, 34, 3, 3, "#2b405c");
  px(ctx, bx + 3, 34, 1, 2, "#2b405c");
  const hand = reduced ? 1 : Math.floor(t * 0.8) % 2;
  px(ctx, bx + 3 + hand, 35, 1, 1, "#2b405c");
  // Spire + gold finial.
  px(ctx, bx + 1, 27, 5, 4, "#243650");
  px(ctx, bx + 2, 23, 3, 4, "#2b405c");
  px(ctx, bx + 3, 20, 1, 3, "#2b405c");
  px(ctx, bx + 3, 19, 1, 1, "#f6d38c");
  // Warm window strip on the tower shaft.
  px(ctx, bx + 3, 46, 1, 3, "#f6d38c");
  px(ctx, bx + 3, 54, 1, 3, "#f6d38c");
  px(ctx, bx + 3, 62, 1, 3, "#ffe7a3");

  // Tower Bridge: twin towers, suspension curve and deck on the right.
  const bridgeDeckY = 57;
  px(ctx, 150, bridgeDeckY, 44, 2, "#2b405c");
  px(ctx, 150, bridgeDeckY, 44, 1, "#4f6f90");
  for (const tx of [158, 180]) {
    px(ctx, tx, 42, 2, H - 42, "#2b405c");
    px(ctx, tx + 3, 42, 2, H - 42, "#22344d");
    px(ctx, tx - 1, 41, 7, 2, "#3d5876");
    px(ctx, tx, 38, 5, 3, "#2b405c");
    px(ctx, tx + 2, 35, 1, 3, "#2b405c");
    px(ctx, tx - 1, 49, 7, 1, "#3d5876");
    px(ctx, tx - 1, 55, 7, 1, "#3d5876");
  }
  for (let x = 150; x <= 192; x++) {
    let cy: number;
    if (x < 160) {
      const k = (160 - x) / 10;
      cy = 43 + k * (bridgeDeckY - 43);
    } else if (x <= 180) {
      const k = (x - 160) / 20;
      cy = 43 + Math.sin(k * Math.PI) * 8;
    } else {
      const k = (x - 180) / 12;
      cy = 43 + k * (bridgeDeckY - 43);
    }
    const yi = Math.round(cy);
    px(ctx, x, yi, 1, 1, "#5d7ea1");
    if (x > 160 && x < 180 && x % 8 === 0) px(ctx, x, yi, 1, bridgeDeckY - yi, "#3d5876");
  }
  // Thames glint strip under the bridge.
  px(ctx, 0, 62, W, 2, b.sea);
  px(ctx, 0, 62, W, 1, b.seaHi);
  const hashShift = wrapMod(scrollPx * 0.07, 22);
  for (let k = -1; k < 10; k++) {
    px(ctx, Math.round(k * 22 - hashShift + 4), 64, 6, 1, "#f6d38c");
  }
}

// ---- Pinewood Pump: blue-green mountains with snow caps + pine tree line ----

function drawPineBackdrop(ctx: Ctx, b: Biome, scrollPx: number): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  // Far blue mountain range with pale snow caps.
  for (let x = 0; x < W; x += 2) {
    const u = x + scrollPx * 0.012;
    const peak =
      Math.abs(Math.sin(u * 0.028 + 1.8)) * 16 +
      Math.abs(Math.sin(u * 0.075 + 3.1)) * 5;
    const y = Math.round(64 - peak);
    px(ctx, x, y, 2, H - y, "#3d7188");
    if (peak > 13) px(ctx, x, y, 2, 2, "#9cc6d2");
  }
  // Mid blue-green ridge.
  for (let x = 0; x < W; x += 2) {
    const y = Math.round(62 + Math.sin((x + scrollPx * 0.03) * 0.06 + 1.1) * 4);
    px(ctx, x, y, 2, H - y, b.far1);
    px(ctx, x, y, 2, 1, "#2f7273");
  }
  // Near dark ridge line.
  for (let x = 0; x < W; x += 2) {
    const y = Math.round(65 + Math.sin((x + scrollPx * 0.05) * 0.08) * 2);
    px(ctx, x, y, 2, H - y, b.far2);
  }
  // Pine tree silhouettes along the tree line (world-indexed slots).
  const shift = scrollPx * 0.07;
  const spacing = 21;
  const kMin = Math.floor((shift - 12) / spacing) - 1;
  const kMax = Math.ceil((shift + W + 12) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const x = Math.round(k * spacing - shift + (((k * 7) % 5) + 5) % 5);
    if (x < -9 || x > W + 9) continue;
    const base = HORIZON + 1;
    const tall = (((k * 13) % 5) + 5) % 5;
    px(ctx, x, base - 4, 2, 5, "#0f2e2b");
    for (let tier = 0; tier < 3; tier++) {
      const half = 4 - tier;
      px(ctx, x - half + 1, base - 6 - tier * 3, half * 2 - 1, 3, "#133a35");
      px(ctx, x - half + 2, base - 7 - tier * 3, Math.max(1, half * 2 - 3), 1, "#1b4a43");
    }
    if (tall >= 3) px(ctx, x, base - 17, 1, 3, "#133a35");
  }
}

// ---- Aurora Ascent: night stars, aurora curtains, snow peaks + frozen lake --

function drawAuroraBackdrop(
  ctx: Ctx,
  b: Biome,
  scrollPx: number,
  t: number,
  reduced: boolean,
): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  // Aurora curtains: wavy vertical ribbons (frozen under reduced motion).
  const drift = reduced ? 0 : t * 0.35;
  for (let ribbon = 0; ribbon < 2; ribbon++) {
    const baseY = ribbon === 0 ? 25 : 31;
    const amp = ribbon === 0 ? 5 : 4;
    const freq = ribbon === 0 ? 0.055 : 0.041;
    const phase = ribbon * 1.9 + drift * (ribbon === 0 ? 0.7 : -0.45);
    ctx.save();
    ctx.globalAlpha = ribbon === 0 ? 0.4 : 0.28;
    for (let x = 0; x < W; x += 2) {
      const y = baseY + Math.round(Math.sin((x + scrollPx * 0.01) * freq + phase) * amp);
      const h = 7 + Math.round(Math.sin(x * 0.13 + phase * 2) * 3);
      px(ctx, x, y, 2, Math.max(3, h), ribbon === 0 ? b.accent : b.seaHi);
      if (ribbon === 0) px(ctx, x, y, 2, 1, "#b7f7ef");
    }
    ctx.restore();
  }
  // Snowy jagged peaks with lit/shaded faces.
  for (let x = 0; x < W; x += 2) {
    const u = x + scrollPx * 0.016;
    const ridge = 0.42 + 0.33 * tri(u * 0.014 + 0.2) + 0.25 * tri(u * 0.038 + 0.7);
    const next =
      0.42 + 0.33 * tri((u + 2) * 0.014 + 0.2) + 0.25 * tri((u + 2) * 0.038 + 0.7);
    const shade = next < ridge - 0.001;
    const y = Math.round(64 - ridge * 26);
    px(ctx, x, y, 2, H - y, shade ? b.far2 : b.far1);
    if (ridge > 0.68) px(ctx, x, y, 2, 2, shade ? "#b9d5e8" : "#f4faff");
    if (ridge > 0.78) px(ctx, x, y, 2, 1, "#ffffff");
  }
  // Frozen lake strip glinting below the peaks.
  px(ctx, 0, 63, W, H - 63, "#1b3d57");
  px(ctx, 0, 63, W, 1, b.seaHi);
  const iceShift = wrapMod(scrollPx * 0.06, 26);
  for (let k = -1; k < 9; k++) {
    px(ctx, Math.round(k * 26 - iceShift + 4), 65, 6, 1, "rgba(150,205,235,0.65)");
  }
}

// ---- Toronto: lakefront skyline, CN Tower, Rogers Centre dome ---------------

function drawTorontoBackdrop(ctx: Ctx, b: Biome, scrollPx: number): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  // Hazy lakefront skyline layers.
  drawBlockLayer(ctx, scrollPx, 0.012, 20, 6, 14, b.far1, 3, true);
  drawBlockLayer(ctx, scrollPx, 0.026, 18, 8, 18, b.far2, 11, true);

  // CN Tower (tapered shaft, main pod, sky pod, red-tipped antenna).
  const cx = 138;
  for (let y = 25; y <= HORIZON + 2; y++) {
    const k = (y - 25) / (HORIZON + 2 - 25);
    const half = 1 + Math.round(k * 2);
    px(ctx, cx - half, y, half * 2 + 1, 1, "#9fb0c4");
    px(ctx, cx - half, y, Math.max(1, half), 1, "#d5e0ec");
    px(ctx, cx + half - 1, y, 1, 1, "#8496ac");
  }
  px(ctx, cx - 4, 22, 9, 5, "#c3cfdd");
  px(ctx, cx - 5, 24, 11, 2, "#aebccd");
  px(ctx, cx - 4, 24, 8, 1, "#8fd0e3");
  px(ctx, cx - 2, 16, 5, 6, "#b9c6d6");
  px(ctx, cx - 2, 18, 5, 1, "#8fd0e3");
  px(ctx, cx, 6, 1, 10, "#d5dfe9");
  px(ctx, cx, 4, 1, 2, "#e0564b");

  // Rogers Centre ribbed silver dome on the waterfront.
  const dx = 161;
  const domeR = 11;
  const domeBase = 63;
  for (let dy = 0; dy <= 11; dy++) {
    const k = dy / 11;
    const half = Math.round(domeR * Math.sqrt(Math.max(0, 1 - (1 - k) * (1 - k))));
    px(ctx, dx - half, domeBase - 11 + dy, half * 2 + 1, 1, dy % 3 === 0 ? "#b0bfcf" : "#cfd9e4");
    if (half > 3 && dy % 4 === 0) px(ctx, dx - 2, domeBase - 11 + dy, 5, 1, "#93a6bc");
  }
  px(ctx, dx - domeR, domeBase, domeR * 2 + 1, 2, "#7688a0");
  px(ctx, dx - domeR, domeBase, domeR * 2 + 1, 1, "#a9b9cb");
  px(ctx, dx - 4, domeBase, 8, 2, "#2f4058");

  // Lake Ontario band + glints washing over the shoreline.
  px(ctx, 0, 62, W, H - 62, b.sea);
  px(ctx, 0, 62, W, 1, b.seaHi);
  const glintShift = wrapMod(scrollPx * 0.08, 26);
  for (let k = -1; k < 9; k++) {
    px(ctx, Math.round(k * 26 - glintShift + 4), 65 + wrapMod(k * 3, 3), 6, 1, b.seaHi);
  }
  // Toronto Islands conifer / tree-line silhouettes on the left.
  for (let i = 0; i < 5; i++) {
    const tx = 8 + i * 9;
    const h = 6 + ((i * 5) % 4);
    px(ctx, tx, 63 - h, 5, h, "#37625f");
    px(ctx, tx + 1, 62 - h, 3, 2, "#4b7d71");
  }
}

// ---- Vancouver: North Shore snow peaks, ocean, sails + Lions Gate Bridge ---

function drawVancouverBackdrop(ctx: Ctx, b: Biome, scrollPx: number): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  // North Shore snow-capped mountains.
  for (let x = 0; x < W; x += 2) {
    const u = x + scrollPx * 0.012;
    const v = 0.35 + 0.4 * tri(u * 0.013 + 0.1) + 0.25 * tri(u * 0.034 + 0.45);
    const next =
      0.35 + 0.4 * tri((u + 2) * 0.013 + 0.1) + 0.25 * tri((u + 2) * 0.034 + 0.45);
    const shade = next < v - 0.001;
    const y = Math.round(64 - v * 32);
    px(ctx, x, y, 2, H - y, shade ? "#5a82a8" : b.far1);
    const capH = Math.round((v - 0.6) * 22);
    if (capH > 0) px(ctx, x, y, 2, Math.min(capH, 8), shade ? "#cfe1ef" : "#f7fbff");
  }
  // Ocean band + glints.
  px(ctx, 0, 60, W, H - 60, b.sea);
  px(ctx, 0, 60, W, 1, b.seaHi);
  const glintShift = wrapMod(scrollPx * 0.09, 28);
  for (let k = -1; k < 8; k++) {
    px(ctx, Math.round(k * 28 - glintShift + 5), 64 + wrapMod(k * 3, 3), 6, 1, b.seaHi);
  }
  // Canada Place white sails on the left waterfront.
  const sx = 17;
  for (let i = 0; i < 4; i++) {
    const peakX = sx + i * 9;
    const peakY = i === 2 ? 47 : 50 + (i % 2);
    const baseY = 61;
    for (let y = peakY; y < baseY; y++) {
      const k = (y - peakY) / Math.max(1, baseY - peakY - 1);
      const half = 1 + Math.round(k * 4);
      px(ctx, peakX - half, y, half * 2 + 1, 1, "#f8fbfd");
      px(ctx, peakX + Math.max(0, half - 2), y, Math.min(half + 1, 2), 1, "#c9dce8");
    }
  }
  px(ctx, sx - 7, 61, 42, 3, "#dbe7ef");
  // Lions Gate Bridge: deck, twin towers, suspension cable.
  const bx1 = 132;
  const bx2 = 166;
  const deckY = 57;
  px(ctx, 104, deckY, 86, 2, "#5d7d77");
  px(ctx, 104, deckY, 86, 1, "#8aa9a1");
  for (const tx of [bx1, bx2]) {
    px(ctx, tx - 2, 41, 2, 17, "#5d7d77");
    px(ctx, tx + 1, 41, 2, 17, "#41605b");
    px(ctx, tx - 2, 41, 5, 1, "#8aa9a1");
    px(ctx, tx - 2, 47, 5, 1, "#5d7d77");
    px(ctx, tx - 2, 53, 5, 1, "#5d7d77");
  }
  for (let x = 104; x <= 190; x++) {
    let cy: number;
    if (x < bx1) {
      const k = (bx1 - x) / (bx1 - 104);
      cy = 43 + k * (deckY - 43);
    } else if (x <= bx2) {
      const k = (x - bx1) / (bx2 - bx1);
      cy = 43 + Math.sin(k * Math.PI) * 8;
    } else {
      const k = (x - bx2) / (190 - bx2);
      cy = 43 + k * (deckY - 43);
    }
    const yi = Math.round(cy);
    px(ctx, x, yi, 1, 1, "#8aa9a1");
    if (x > bx1 && x < bx2 && x % 8 === 0) px(ctx, x, yi, 1, deckY - yi, "#5d7d77");
  }
}

// ---- Montreal: Mount Royal hill + cross, autumn rowhouses, Oratory dome -----

function drawMontrealBackdrop(ctx: Ctx, b: Biome, scrollPx: number): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  // Golden-stone rowhouses with mansard roofs + lit windows (right side).
  const shift = scrollPx * 0.02;
  const spacing = 24;
  const kMin = Math.floor((shift - 80) / spacing) - 1;
  const kMax = Math.ceil((shift + W + 10) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const x = Math.round(k * spacing + 80 - shift);
    if (x < 72 || x > W + 10) continue;
    const h = 12 + ((((k * 13) % 5) + 5) % 5);
    const bw = 16;
    const top = HORIZON - h;
    px(ctx, x, top, bw, H - top, (k & 1) === 0 ? "#caa77e" : "#b89372");
    px(ctx, x, top, bw, 1, "#eadcc0");
    px(ctx, x + 1, top - 4, bw - 2, 4, "#4b5268");
    px(ctx, x + 3, top - 6, bw - 6, 2, "#67708a");
    px(ctx, x + 6, top - 8, 5, 3, "#4b5268");
    px(ctx, x + 7, top - 7, 3, 2, "#f6d38c");
    px(ctx, x + 2, top - 9, 2, 4, "#8d7d70");
    for (let wy = top + 4; wy < HORIZON - 3; wy += 7) {
      for (let wx = x + 3; wx < x + bw - 3; wx += 6) {
        const lit = (wx * 7 + wy * 13 + k * 17) % 10 < 4;
        px(ctx, wx, wy, 2, 3, lit ? "#ffe7a3" : "#6a5a50");
      }
    }
  }
  // Mount Royal: wooded hill with autumn trees and the illuminated cross.
  const hillCx = 46;
  for (let x = 0; x <= 118; x += 2) {
    const dx = (x - hillCx) / 58;
    const t = Math.max(0, 1 - dx * dx);
    if (t <= 0) continue;
    const y = Math.round(68 - t * 27);
    px(ctx, x, y, 2, H - y, "#5e6a62");
    px(ctx, x, y, 2, 2, "#74826f");
    const r = Math.abs(Math.sin(x * 0.37 + 1.3));
    if (x % 8 === 0 || r > 0.83) {
      const col = r > 0.66 ? b.accent : r > 0.48 ? "#a8623f" : r > 0.34 ? b.coral : "#5b7359";
      px(ctx, x - 1, y - 3, 4, 3, col);
      px(ctx, x, y - 4, 2, 1, "#7d8f6a");
    }
  }
  const crossTop = 30;
  ctx.save();
  ctx.globalAlpha = 0.24;
  px(ctx, hillCx - 5, crossTop - 1, 11, 12, "#ffe9a8");
  ctx.restore();
  px(ctx, hillCx, crossTop, 2, 11, "#fff6d6");
  px(ctx, hillCx - 4, crossTop + 3, 10, 2, "#fff6d6");
  px(ctx, hillCx, crossTop, 1, 9, "#fffdf0");
  // Saint Joseph's Oratory: stone base, green dome, lantern tower + cross.
  const ox = 150;
  const obase = 68;
  px(ctx, ox - 13, obase - 14, 26, 14, "#b9a892");
  px(ctx, ox - 13, obase - 14, 26, 1, "#d9cbb6");
  for (let dy = 0; dy <= 13; dy++) {
    const k = dy / 13;
    const half = Math.round(11 * Math.sqrt(Math.max(0, 1 - (1 - k) * (1 - k))));
    px(ctx, ox - half, obase - 27 + dy, half * 2 + 1, 1, dy % 2 === 0 ? "#8fae9e" : "#a9c4b3");
  }
  px(ctx, ox - 3, obase - 39, 6, 12, "#c9c2ad");
  px(ctx, ox - 3, obase - 39, 6, 1, "#e6dfc8");
  px(ctx, ox - 2, obase - 42, 4, 4, "#8fae9e");
  px(ctx, ox - 1, obase - 47, 2, 5, "#e6dfc8");
  px(ctx, ox - 1, obase - 47, 2, 1, "#f6c85f");
  // Autumn tree cluster at the hill foot.
  px(ctx, 92, 63, 4, 6, "#4b6154");
  px(ctx, 97, 64, 3, 5, b.accent);
  px(ctx, 101, 62, 4, 7, "#a8623f");
}

// ---- Redwood Forest: giant trunks, canopy ceiling, mist ---------------------

function drawForestBackdrop(ctx: Ctx, b: Biome, scrollPx: number): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  // Leafy canopy ceiling across the top.
  for (let x = 0; x < W; x += 4) {
    const bottom =
      13 +
      Math.round(
        Math.sin((x + scrollPx * 0.01) * 0.08) * 3 + Math.sin((x + 31) * 0.19) * 2,
      );
    px(ctx, x, 0, 4, bottom, "#2f6f61");
  }
  const leafShift = wrapMod(scrollPx * 0.015, 24);
  for (let k = -1; k < 10; k++) {
    const lx = Math.round(k * 24 - leafShift + 6);
    px(ctx, lx, 10, 10, 4, "#3d8270");
    px(ctx, lx + 2, 12, 6, 2, "#559a87");
    px(ctx, lx + 12, 8, 5, 3, "#357665");
  }
  // Misty distant trunks (thin + pale).
  const farShift = wrapMod(scrollPx * 0.025, 20);
  for (let k = -1; k < 11; k++) {
    const x = Math.round(k * 20 - farShift + 5);
    if (x < -4 || x > W + 4) continue;
    px(ctx, x, 16, 3, H - 16, "#5f9487");
    px(ctx, x + 2, 16, 1, H - 16, "#79ad9b");
  }
  // Giant redwood trunks (near layer) with shaded bark + lit edge.
  const shift = scrollPx * 0.05;
  const spacing = 58;
  const kMin = Math.floor((shift - 22) / spacing) - 1;
  const kMax = Math.ceil((shift + W + 22) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const x = Math.round(k * spacing - shift + ((((k * 19) % 13) + 13) % 13) + 8);
    if (x < -22 || x > W + 22) continue;
    const w = 11 + ((((k * 7) % 5) + 5) % 5);
    const half = Math.floor(w / 2);
    const top = 7;
    px(ctx, x - half, top, w, H - top, "#4f3a30");
    px(ctx, x - half, top, Math.max(2, Math.floor(w * 0.34)), H - top, "#372823");
    px(ctx, x + half - 2, top, 2, H - top, "#775744");
    px(ctx, x + half - 1, top, 1, H - top, "#8f6c56");
    // Root flare + moss flush near the forest floor.
    px(ctx, x - half - 2, 66, w + 4, H - 66, "#4f3a30");
    px(ctx, x - half - 2, 66, 2, H - 66, "#372823");
    px(ctx, x - half - 1, 63, 5, 3, "#3a6a58");
    px(ctx, x + half - 3, 64, 4, 3, "#4f8468");
  }
  // Mist pooling along the forest floor.
  ctx.save();
  ctx.globalAlpha = 0.2;
  px(ctx, 0, 60, W, 5, "#d0ead6");
  ctx.globalAlpha = 0.14;
  px(ctx, 0, 64, W, 5, "#e4f4e2");
  ctx.restore();
  // A couple of canopy leaf clumps in front of the trunk tops.
  px(ctx, 20, 12, 7, 3, b.far2);
  px(ctx, 118, 13, 8, 3, b.far2);
}

// ---- High Alpine: jagged snow peaks, shaded faces, near ridge ---------------

function drawAlpineBackdrop(ctx: Ctx, b: Biome, scrollPx: number): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  // Far pale ridge.
  for (let x = 0; x < W; x += 2) {
    const u = x + scrollPx * 0.01;
    const y = Math.round(
      58 -
        Math.abs(Math.sin(u * 0.026 + 0.4)) * 20 -
        Math.abs(Math.sin(u * 0.061 + 1.2)) * 7,
    );
    px(ctx, x, y, 2, H - y, "#8fb0cf");
    if (y < 44) px(ctx, x, y, 2, 2, "#ffffff");
  }
  // Main jagged range: lit left faces, shaded right faces, white snow caps.
  for (let x = 0; x < W; x += 2) {
    const u = x + scrollPx * 0.022;
    const ridge = 0.45 + 0.35 * tri(u * 0.011 + 0.15) + 0.2 * tri(u * 0.029 + 0.4);
    const next =
      0.45 + 0.35 * tri((u + 2) * 0.011 + 0.15) + 0.2 * tri((u + 2) * 0.029 + 0.4);
    const shade = next < ridge - 0.001;
    const peak = ridge * 31;
    const y = Math.round(66 - peak);
    px(ctx, x, y, 2, H - y, shade ? "#6f93b8" : "#a3c0db");
    const snowH = Math.max(0, Math.round((peak - 19) * 0.8));
    if (snowH > 0) {
      px(ctx, x, y, 2, Math.min(snowH, 8), shade ? "#bfd6ea" : "#ffffff");
      px(ctx, x, y + Math.min(snowH, 8), 2, 1, "#bfd6ea");
    }
  }
  // Near dark ridge with a few snow streaks and a coral route flag.
  for (let x = 0; x < W; x += 2) {
    const u = x + scrollPx * 0.04;
    const ridge = 0.5 + 0.3 * tri(u * 0.019 + 0.6) + 0.2 * tri(u * 0.047 + 0.2);
    const y = Math.round(68 - ridge * 15);
    px(ctx, x, y, 2, H - y, b.far2);
    if (ridge > 0.76) px(ctx, x, y, 2, 1, "#cfe4f5");
  }
  // Glacier band hint near the valley floor.
  ctx.save();
  ctx.globalAlpha = 0.45;
  px(ctx, 0, 64, W, 2, b.seaHi);
  ctx.restore();
}

// ---- Flatlands: flat prairie fields, grain elevator, wind turbines ---------

function drawFlatlandsBackdrop(
  ctx: Ctx,
  b: Biome,
  scrollPx: number,
  t: number,
  reduced: boolean,
): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  // Dead-straight layered prairie fields.
  px(ctx, 0, 58, W, 3, b.far1);
  px(ctx, 0, 60, W, 3, b.sea);
  px(ctx, 0, 62, W, H - 62, b.groundBody);
  px(ctx, 0, 58, W, 1, "#d3dfc7");
  px(ctx, 0, 60, W, 1, "#b8c9a0");
  // Distant windbreak clumps on the horizon.
  const wbShift = wrapMod(scrollPx * 0.025, 34);
  for (let k = -1; k < 7; k++) {
    const x = Math.round(k * 34 - wbShift + 12);
    px(ctx, x, 57, 10, 2, b.far2);
    px(ctx, x + 2, 56, 6, 1, "#5f7a52");
  }
  // Grain elevator + twin silos on the left.
  const ex = 28;
  px(ctx, ex - 9, 46, 13, 17, "#c9bfb0");
  px(ctx, ex - 9, 46, 4, 17, "#dcd3c4");
  px(ctx, ex, 46, 4, 17, "#a59c8d");
  px(ctx, ex - 10, 43, 15, 3, "#857f78");
  px(ctx, ex - 7, 41, 9, 2, "#6a6660");
  px(ctx, ex - 5, 50, 2, 3, "#7f8a90");
  px(ctx, ex - 1, 50, 2, 3, "#7f8a90");
  px(ctx, ex - 5, 56, 2, 3, "#7f8a90");
  px(ctx, ex - 1, 56, 2, 3, "#7f8a90");
  for (let i = 0; i < 2; i++) {
    const sx = ex + 8 + i * 7;
    const sh = 13 - i * 2;
    px(ctx, sx, 62 - sh, 6, sh + 3, "#c9bfb0");
    px(ctx, sx, 62 - sh, 2, sh + 3, "#dcd3c4");
    px(ctx, sx + 4, 62 - sh, 2, sh + 3, "#a59c8d");
    px(ctx, sx - 1, 62 - sh - 2, 8, 2, "#857f78");
    px(ctx, sx + 1, 62 - sh - 4, 4, 2, "#6a6660");
  }
  // Wind turbine silhouettes on the right (rotors freeze under reduced motion).
  const drawTurbine = (tx: number, hubY: number, bladeLen: number, spin: number): void => {
    for (let y = hubY; y < 67; y++) {
      const k = (y - hubY) / (67 - hubY);
      const half = Math.round(k * 1.6);
      px(ctx, tx - half, y, half * 2 + 1, 1, "#dfe3d8");
      px(ctx, tx - half, y, 1, 1, "#f4f6ef");
    }
    px(ctx, tx - 2, hubY - 1, 5, 3, "#c9cfc4");
    px(ctx, tx - 1, hubY - 1, 2, 2, "#fff6d8");
    const angle = reduced ? 0.5 : 0.5 + t * spin;
    for (let i = 0; i < 3; i++) {
      const a = angle + (i * Math.PI * 2) / 3;
      line(
        ctx,
        tx + Math.cos(a) * 1.5,
        hubY + Math.sin(a) * 1.5,
        tx + Math.cos(a) * bladeLen,
        hubY + Math.sin(a) * bladeLen,
        "#e4e8dd",
        1,
      );
    }
  };
  drawTurbine(146, 38, 11, 0.6);
  drawTurbine(177, 46, 7, 0.45);
  // Fence posts along the near field edge.
  const fenceShift = wrapMod(scrollPx * 0.03, 18);
  for (let k = -1; k < 12; k++) {
    px(ctx, Math.round(k * 18 - fenceShift + 4), 62, 1, 3, "#7a6b52");
  }
  px(ctx, 0, 63, W, 1, "#9a8a66");
}

// ---- Parked Neon Espresso: neon skyline + horizon glow ----------------------

function drawNeonBackdrop(ctx: Ctx, b: Biome, scrollPx: number, t: number, reduced: boolean): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  const shift = scrollPx * 0.02;
  const spacing = 18;
  const kMin = Math.floor((shift - 20) / spacing) - 1;
  const kMax = Math.ceil((shift + W + 20) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const x = Math.round(k * spacing - shift);
    const h = 14 + ((((k * 11) % 17) + 17) % 17);
    const bw = 12;
    const top = 66 - h;
    px(ctx, x, top, bw, H - top, b.far2);
    px(ctx, x, top, bw, 1, b.accent);
    px(ctx, x + 1, top + 1, 1, h - 2, "rgba(79,209,197,0.35)");
    for (let wy = top + 4; wy < 62; wy += 6) {
      if ((k + wy) % 2 === 0) px(ctx, x + 3, wy, 3, 2, b.coral);
      else px(ctx, x + 7, wy, 2, 2, b.accent);
    }
  }
  px(ctx, 0, 66, W, 1, b.accent);
  const dash = wrapMod(scrollPx * 0.05, 16);
  for (let k = -1; k < 14; k++) px(ctx, Math.round(k * 16 - dash), 67, 8, 1, b.warm);
  const glow = reduced ? 0.5 : 0.5 + Math.sin(t * 2) * 0.1;
  ctx.save();
  ctx.globalAlpha = glow;
  px(ctx, 0, 64, W, 1, b.coral);
  ctx.restore();
}

// Generic hill silhouette fallback for any future biome without a tailored set.
function drawGenericHills(ctx: Ctx, b: Biome, scrollPx: number): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  for (let x = 0; x < W; x += 2) {
    const hx = x + scrollPx * 0.16;
    const hill =
      46 +
      Math.sin(hx * 0.055) * 5 +
      Math.sin((x + scrollPx * 0.07) * 0.115 + 1.2) * 2.5;
    const top = Math.round(hill);
    px(ctx, x, top, 2, H - top, b.far2);
  }
}

function drawBiomeBackdrop(
  ctx: Ctx,
  b: Biome,
  scrollPx: number,
  t: number,
  reduced: boolean,
): void {
  const id: BiomeId = b.id;
  switch (id) {
    case "brew":
      drawBrewBackdrop(ctx, b, scrollPx, t, reduced);
      break;
    case "city":
      drawCityBackdrop(ctx, b, scrollPx, t, reduced);
      break;
    case "pine":
      drawPineBackdrop(ctx, b, scrollPx);
      break;
    case "forest":
      drawForestBackdrop(ctx, b, scrollPx);
      break;
    case "alpine":
      drawAlpineBackdrop(ctx, b, scrollPx);
      break;
    case "aurora":
      drawAuroraBackdrop(ctx, b, scrollPx, t, reduced);
      break;
    case "toronto":
      drawTorontoBackdrop(ctx, b, scrollPx);
      break;
    case "vancouver":
      drawVancouverBackdrop(ctx, b, scrollPx);
      break;
    case "montreal":
      drawMontrealBackdrop(ctx, b, scrollPx);
      break;
    case "flatlands":
      drawFlatlandsBackdrop(ctx, b, scrollPx, t, reduced);
      break;
    case "neon":
      drawNeonBackdrop(ctx, b, scrollPx, t, reduced);
      break;
    default:
      drawGenericHills(ctx, b, scrollPx);
      break;
  }
}

export function drawHudCadeScene(
  ctx: Ctx,
  b: Biome,
  visual: VisualState,
  inclinePct: number,
  scrollPx: number,
  t: number,
  appearance?: RiderAppearance,
): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  ctx.clearRect(0, 0, W, H);

  // Incline → road slope + rider tilt. Grades are exaggerated so a few percent
  // reads clearly at this size (clamped so the road stays inside the tile).
  const slope = clamp(inclinePct * 0.05, -0.24, 0.24);
  const roadY = (x: number): number => GROUND_Y - (x - CENTER_X) * Math.tan(slope);

  // Biome sky bands.
  const bands = b.sky;
  const bandH = Math.ceil(H / bands.length);
  for (let i = 0; i < bands.length; i++) {
    px(ctx, 0, i * bandH, W, bandH + 1, bands[i]);
  }
  if (b.stars) {
    for (let i = 0; i < 7; i++) {
      px(ctx, ((i * 37 + 11) % W), 5 + ((i * 13) % 26), 1, 1, i % 2 === 0 ? "#f6c85f" : "#dce9ff");
    }
  }
  pixelCircle(ctx, W - 26, 20, 6, b.sun);
  if (b.id === "neon") {
    for (let y = 21; y < 26; y += 2) px(ctx, W - 32, y, 13, 1, b.sky[b.sky.length - 1]);
  }

  // Drifting cloud (aurora's near-transparent tint keeps the night sky clear).
  // Reduced motion freezes its time drift while keeping rider-scroll parallax.
  if (b.id !== "neon") {
    const cloudTime = visual.reducedMotion ? 0 : t;
    const cloudX = Math.round(wrapMod(120 - scrollPx * 0.05 - cloudTime * 1.2, 240) - 24);
    px(ctx, cloudX, 16, 16, 3, b.cloudTint);
    px(ctx, cloudX + 4, 14, 8, 2, b.cloudTint);
  }

  // Biome-specific pixel backdrop (replaces the old generic sine hill).
  drawBiomeBackdrop(ctx, b, scrollPx, t, visual.reducedMotion);

  // Ground plane below the sloped road.
  ctx.fillStyle = b.groundBody;
  ctx.beginPath();
  ctx.moveTo(0, roadY(0));
  ctx.lineTo(W, roadY(W));
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();

  // Road edge stripes following the slope + moving centre dashes.
  for (let x = 0; x < W; x += 2) {
    const y = Math.round(roadY(x));
    px(ctx, x, y, 2, 2, b.groundTop);
    px(ctx, x, y + 2, 2, 1, b.groundEdge);
  }
  const dashShift = wrapMod(scrollPx * 0.75, 34);
  for (let k = -1; k < 7; k++) {
    const x = Math.round(k * 34 - dashShift);
    if (x < -10 || x > W + 2) continue;
    px(ctx, x, Math.round(roadY(x)) + 9, 9, 2, b.pathDot);
  }
  const tuftShift = wrapMod(scrollPx * 0.5, 72);
  for (let k = 0; k < 4; k++) {
    const x = Math.round(k * 72 - tuftShift + 10);
    if (x < -6 || x > W + 6) continue;
    const y = Math.round(roadY(x)) - 1;
    px(ctx, x, y - 3, 2, 4, b.verge);
    px(ctx, x - 2, y - 2, 2, 3, b.verge);
    px(ctx, x + 2, y - 1, 1, 2, b.verge);
  }

  // Speed wind streaks rushing past behind Cade.
  if (!visual.reducedMotion && visual.moving && visual.speedNorm > 0.2) {
    const strength = Math.min(1, (visual.speedNorm - 0.16) / 0.75);
    const windShift = wrapMod(scrollPx * 1.3, 30);
    const accent = effortColorForPower(visual.powerW);
    ctx.save();
    for (let i = 0; i < 4; i++) {
      const x = Math.round(W - 20 - i * 36 - windShift);
      const y = 30 + i * 10;
      const len = 8 + Math.round(strength * 8) + i * 2;
      ctx.globalAlpha = Math.min(0.7, 0.16 + strength * 0.4);
      px(ctx, x - len, y, len, 1, i === 1 ? accent : "#e8ecf4");
    }
    ctx.restore();
  }

  // Cade: exact 1:1 cadence pedal, wheel spin, effort lines all come from the
  // shared sprite. Rotate the rider with the road so incline visibly tilts him.
  ctx.save();
  ctx.translate(CENTER_X, GROUND_Y);
  ctx.rotate(-slope);
  drawCadeRider(ctx, b, visual, t, 0, 0, 0, 1, appearance);
  ctx.restore();
}
