import { drawBirdFlock } from "../kit";
import { px, pixelCircle, hash, wrapMod } from "../../pixel";
import type { Ctx } from "../../types";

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

export function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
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
