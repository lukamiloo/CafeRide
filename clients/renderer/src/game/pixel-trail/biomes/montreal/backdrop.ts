import { drawPixelWord, drawBirdFlock } from "../kit";
import { px, pixelCircle, hash, wrapMod } from "../../pixel";
import type { Ctx } from "../../types";

const RIVER_Y = 88;

// World-indexed slot walker: positions are keyed to the world slot k so
// repeated far art glides smoothly and never snaps or flashes at a wrap.
function worldSlots(
  offPx: number,
  parallax: number,
  spacing: number,
  offset: number,
  jitter: number,
  margin: number,
  paint: (k: number, x: number) => void,
): void {
  const shift = offPx * parallax;
  const kMin = Math.floor((shift - offset - margin - jitter) / spacing) - 1;
  const kMax = Math.ceil((shift + 480 + margin - offset) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const x = Math.round(
      k * spacing + offset + hash(k * 3.71 + spacing) * jitter - shift,
    );
    if (x < -margin || x > 480 + margin) continue;
    paint(k, x);
  }
}

// ---- Far backdrop ----------------------------------------------------------

function drawMountRoyal(ctx: Ctx, offPx: number): void {
  worldSlots(offPx, 0.012, 880, 300, 100, 320, (k, x) => {
    const HW = 290;
    for (let dx = -HW; dx <= HW; dx += 2) {
      const t = 1 - (dx / HW) * (dx / HW);
      const yTop = Math.round(82 - t * 32);
      px(ctx, x + dx, yTop, 2, RIVER_Y + 2 - yTop, "#5e6a62");
      px(ctx, x + dx, yTop, 2, 2, "#74826f");
      // Mixed autumn / evergreen tree line along the hill silhouette.
      const hsh = hash((k * 131 + dx) * 0.37 + 1.3);
      if (dx % 16 === 0 || hsh > 0.86) {
        const tx = x + dx;
        const r = 3 + Math.floor(hsh * 4);
        const col =
          hsh > 0.66
            ? "#4b6154"
            : hsh > 0.48
              ? "#a8623f"
              : hsh > 0.34
                ? "#c9803f"
                : "#5b7359";
        pixelCircle(ctx, tx, yTop - r + 1, r, col);
        pixelCircle(ctx, tx - 1, yTop - r, Math.max(1, r - 2), "#7d8f6a");
      }
    }
    // Illuminated Mount Royal Cross crowning the summit.
    const top = 50;
    ctx.save();
    ctx.globalAlpha = 0.2;
    px(ctx, x - 6, top - 44, 12, 38, "#ffe9a8");
    px(ctx, x - 14, top - 36, 28, 8, "#ffe9a8");
    ctx.restore();
    px(ctx, x - 8, top - 3, 16, 3, "#6d6a5c");
    px(ctx, x - 6, top - 6, 12, 3, "#8a8674");
    px(ctx, x - 2, top - 40, 4, 34, "#fff6d6");
    px(ctx, x - 9, top - 32, 18, 4, "#fff6d6");
    px(ctx, x - 1, top - 39, 2, 32, "#fffdf0");
    px(ctx, x - 8, top - 31, 16, 2, "#fffdf0");
    px(ctx, x - 2, top - 40, 4, 2, "#ffe7a3");
    px(ctx, x - 9, top - 32, 3, 2, "#ffe7a3");
    px(ctx, x + 6, top - 32, 3, 2, "#ffe7a3");
  });
}

interface RowLayerOptions {
  offPx: number;
  parallax: number;
  spacing: number;
  seed: number;
  wall: string;
  wallAlt: string;
  roof: string;
  windowColor: string;
  windows: readonly string[];
  litChance: number;
  topBase: number;
  topSpread: number;
  baseY: number;
}

// Golden-stone rowhouse street wall with mansard roofs, dormers and chimneys.
function drawMansardRow(ctx: Ctx, o: RowLayerOptions): void {
  const shift = o.offPx * o.parallax;
  const kMin = Math.floor((shift - 30) / o.spacing) - 1;
  const kMax = Math.ceil((shift + 510) / o.spacing) + 1;
  for (let idx = kMin + o.seed; idx <= kMax + o.seed; idx++) {
    const bx = Math.round((idx - o.seed) * o.spacing + 6 - shift);
    const bw = Math.max(12, Math.floor(o.spacing * 0.72 + hash(idx * 1.7) * o.spacing * 0.22));
    if (bx < -o.spacing || bx > 480 + o.spacing) continue;
    const top = Math.floor(o.topBase + hash(idx * 2.3) * o.topSpread);
    // Wall body + light cornice.
    px(ctx, bx, top, bw, o.baseY - top, hash(idx * 4.1) > 0.5 ? o.wall : o.wallAlt);
    px(ctx, bx, top, bw, 1, "#eadcc0");
    // Mansard roof: two stepped slopes + ridge highlight.
    px(ctx, bx + 1, top - 4, bw - 2, 4, o.roof);
    px(ctx, bx + 3, top - 7, bw - 6, 3, o.roof);
    px(ctx, bx + 3, top - 7, bw - 6, 1, "#8a86a0");
    // Dormer with a warm lit window.
    const dx = bx + Math.floor(bw / 2) - 3;
    px(ctx, dx - 1, top - 10, 8, 2, o.roof);
    px(ctx, dx, top - 9, 6, 6, o.roof);
    px(ctx, dx + 1, top - 8, 4, 4, o.windowColor);
    // Chimney.
    if (hash(idx * 3.1) > 0.45) {
      px(ctx, bx + 3, top - 11, 3, 5, o.wallAlt);
      px(ctx, bx + 2, top - 12, 5, 1, o.roof);
    }
    // Sparse lit windows.
    for (let wy = top + 4; wy < o.baseY - 6; wy += 7) {
      for (let wx = bx + 3; wx < bx + bw - 4; wx += 6) {
        if (hash(idx * 1.3 + wx * 0.7 + wy * 1.1) > o.litChance) continue;
        const wc =
          o.windows[Math.floor(hash(wx * 0.5 + wy * 0.9 + idx) * o.windows.length)] ??
          o.windowColor;
        px(ctx, wx, wy, 2, 3, wc);
      }
    }
  }
}

function drawFarineSign(ctx: Ctx, offPx: number): void {
  worldSlots(offPx, 0.017, 720, 280, 120, 70, (k, x) => {
    // Stone warehouse under the sign.
    px(ctx, x - 26, 58, 52, 32, "#7a5b58");
    px(ctx, x - 26, 58, 26, 32, "#876662");
    px(ctx, x - 27, 58, 54, 3, "#4b4f66");
    px(ctx, x - 27, 58, 54, 1, "#6a6e87");
    for (let i = -22; i < 20; i += 8) {
      px(ctx, x + i, 65, 4, 5, hash(i * 1.7 + k) > 0.5 ? "#f6d38c" : "#3f4658");
      px(ctx, x + i, 76, 4, 5, hash(i * 2.3 + k) > 0.5 ? "#f6d38c" : "#3f4658");
    }
    // Sign frame + cream board with red FARINE letters.
    px(ctx, x - 28, 52, 2, 6, "#3a4052");
    px(ctx, x + 26, 52, 2, 6, "#3a4052");
    px(ctx, x - 33, 41, 66, 15, "#3a4052");
    px(ctx, x - 32, 42, 64, 13, "#f5ead4");
    px(ctx, x - 32, 42, 64, 1, "#fffaf0");
    px(ctx, x - 32, 54, 64, 1, "#d9c9a8");
    drawPixelWord(ctx, "FARINE", x, 44, 2, "#cf3f2f", "#8a2a22");
  });
}

function drawOratory(ctx: Ctx, x: number): void {
  const base = 88;
  // Grand staircase rising to the basilica.
  for (let i = 0; i < 7; i++) {
    const w = 58 - i * 3;
    const y = base - 3 - i * 2;
    px(ctx, x - w / 2, y, w, 2, i % 2 === 0 ? "#cfc3ae" : "#b9ab93");
  }
  px(ctx, x - 1, 66, 2, 18, "#d9cdb8");
  // Basilica body with columned arched windows.
  px(ctx, x - 22, 54, 44, 20, "#c7b596");
  px(ctx, x - 22, 54, 44, 2, "#e3d5ba");
  px(ctx, x - 22, 72, 44, 2, "#9a8b73");
  for (let i = -18; i < 18; i += 6) {
    px(ctx, x + i, 56, 2, 16, "#a8957a");
    px(ctx, x + i + 2, 58, 3, 9, i === -12 || i === 6 ? "#f6d38c" : "#3f4a5c");
  }
  // Pediment + dome drum.
  px(ctx, x - 16, 50, 32, 4, "#b3a189");
  px(ctx, x - 12, 47, 24, 3, "#c7b596");
  // Wide oxidized-copper dome.
  const domeCy = 47;
  for (let dy = -14; dy <= 0; dy++) {
    const half = Math.round(17 * Math.sqrt(Math.max(0, 1 - (dy / 14) * (dy / 14))));
    const y = domeCy + dy;
    px(ctx, x - half, y, half * 2 + 1, 1, "#6f9a8f");
    if (half > 2) {
      px(ctx, x + Math.floor(half * 0.35), y, half - Math.floor(half * 0.35) + 1, 1, "#4f7a72");
      px(ctx, x - Math.floor(half * 0.8), y, Math.max(1, Math.floor(half * 0.45)), 1, "#93bcb0");
    }
  }
  // Lantern tower, small cupola and gold cross.
  px(ctx, x - 5, 26, 10, 8, "#c7b596");
  px(ctx, x - 5, 26, 3, 8, "#e3d5ba");
  px(ctx, x - 3, 28, 2, 4, "#3f4a5c");
  px(ctx, x + 1, 28, 2, 4, "#3f4a5c");
  px(ctx, x - 6, 24, 12, 2, "#b3a189");
  px(ctx, x - 4, 21, 8, 3, "#6f9a8f");
  px(ctx, x - 2, 19, 4, 2, "#6f9a8f");
  px(ctx, x - 4, 21, 3, 1, "#93bcb0");
  ctx.save();
  ctx.globalAlpha = 0.22;
  px(ctx, x - 3, 8, 6, 12, "#ffe9a8");
  px(ctx, x - 9, 11, 18, 5, "#ffe9a8");
  ctx.restore();
  px(ctx, x - 1, 10, 2, 10, "#f6c85f");
  px(ctx, x - 4, 13, 8, 2, "#f6c85f");
  px(ctx, x, 11, 1, 8, "#fff3c4");
  px(ctx, x - 3, 13, 6, 1, "#fff3c4");
}

function drawBiosphere(ctx: Ctx, x: number): void {
  const cy = 66;
  const r = 20;
  // Pier base + legs.
  px(ctx, x - 24, 86, 48, 3, "#9aa6b2");
  px(ctx, x - 24, 86, 48, 1, "#c3ced8");
  px(ctx, x - 24, 88, 48, 2, "#6c7a89");
  px(ctx, x - 9, 84, 3, 2, "#6c7a89");
  px(ctx, x + 6, 84, 3, 2, "#6c7a89");
  // Amber sphere wrapped in a steel geodesic lattice.
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 > r * r) continue;
      const edge = d2 > (r - 1) * (r - 1);
      const lattice =
        edge ||
        wrapMod(dx + dy, 8) === 0 ||
        wrapMod(dx - dy, 8) === 0 ||
        dy === 5 ||
        dy === -5 ||
        dx === 0;
      if (lattice) {
        px(ctx, x + dx, cy + dy, 1, 1, edge ? "#44525f" : "#5f6d7a");
      } else {
        const light = dx + dy;
        px(
          ctx,
          x + dx,
          cy + dy,
          1,
          1,
          light < -10 ? "#ffe08a" : light < 8 ? "#f2b24a" : "#d98a3d",
        );
      }
    }
  }
  // Warm core glow + teal entry band on the pier.
  px(ctx, x - 4, cy - 3, 8, 6, "#ffe9a8");
  px(ctx, x - 10, 86, 20, 2, "#3f8fa3");
  px(ctx, x - 10, 86, 6, 1, "#8fd0e0");
}

function drawOldPortClock(ctx: Ctx, x: number): void {
  const base = 88;
  // Stone shaft with bands, slit windows and doorway.
  px(ctx, x - 8, base - 50, 16, 50, "#b9a98f");
  px(ctx, x - 8, base - 50, 3, 50, "#d3c3a8");
  px(ctx, x + 5, base - 50, 3, 50, "#9a8b73");
  for (let y = base - 44; y < base - 4; y += 9) px(ctx, x - 8, y, 16, 1, "#a5947a");
  px(ctx, x - 2, base - 40, 4, 7, "#3f4454");
  px(ctx, x - 2, base - 24, 4, 6, "#3f4454");
  px(ctx, x - 3, base - 9, 6, 9, "#3a4050");
  // Clock housing with a cream face and hands at late afternoon.
  px(ctx, x - 11, base - 64, 22, 15, "#c9b99f");
  px(ctx, x - 11, base - 64, 22, 2, "#e3d5ba");
  px(ctx, x - 12, base - 66, 24, 3, "#8f8779");
  pixelCircle(ctx, x, base - 57, 6, "#6b5a48");
  pixelCircle(ctx, x, base - 57, 5, "#fff4de");
  px(ctx, x - 1, base - 61, 2, 6, "#3a2b2a");
  px(ctx, x, base - 58, 4, 2, "#3a2b2a");
  px(ctx, x - 3, base - 53, 2, 1, "#c8b59c");
  // Stepped copper spire + iron finial.
  for (let r = 0; r < 15; r++) {
    const half = Math.round(10 * (1 - r / 15));
    const y = base - 81 + r;
    px(ctx, x - half, y, half * 2 + 1, 1, r % 3 === 0 ? "#4f7a72" : "#5f8f85");
    if (half > 1) px(ctx, x - half, y, 2, 1, "#86b5a8");
  }
  px(ctx, x - 1, base - 87, 2, 6, "#3f4a58");
  px(ctx, x - 2, base - 84, 4, 2, "#3f4a58");
}

function drawNotreDame(ctx: Ctx, x: number): void {
  const base = 88;
  const stone = "#b3a189";
  const stoneHi = "#cdbda2";
  const stoneLo = "#8f7f6a";
  const copper = "#5f9187";
  const copperHi = "#86b8aa";
  const copperLo = "#457269";
  // Central nave with gable + rose window + arched door.
  px(ctx, x - 9, base - 32, 18, 32, stone);
  px(ctx, x - 9, base - 32, 3, 32, stoneHi);
  px(ctx, x + 6, base - 32, 3, 32, stoneLo);
  for (let r = 0; r < 10; r++) {
    const half = Math.round(1 + (r + 1) * 0.9);
    px(ctx, x - half, base - 42 + r, half * 2 + 1, 1, r === 9 ? stoneLo : r % 2 === 0 ? stone : stoneHi);
  }
  pixelCircle(ctx, x, base - 31, 4, "#f6c85f");
  pixelCircle(ctx, x, base - 31, 2, "#e0705a");
  px(ctx, x - 5, base - 14, 10, 14, "#3a4050");
  px(ctx, x - 4, base - 13, 8, 5, "#f6d38c");
  // Twin towers with belfries and copper spires.
  for (const side of [-1, 1]) {
    const tx = x + side * 15;
    px(ctx, tx - 6, base - 46, 12, 46, stone);
    px(ctx, tx - 6, base - 46, 2, 46, side < 0 ? stoneHi : stone);
    px(ctx, tx + 4, base - 46, 2, 46, stoneLo);
    for (let y = base - 40; y < base - 6; y += 10) px(ctx, tx - 6, y, 12, 1, stoneLo);
    px(ctx, tx - 7, base - 58, 14, 12, stoneHi);
    px(ctx, tx - 7, base - 58, 14, 1, "#e3d5ba");
    px(ctx, tx + 2, base - 58, 3, 12, stoneLo);
    px(ctx, tx - 4, base - 56, 3, 8, "#3a4050");
    px(ctx, tx + 1, base - 56, 3, 8, "#3a4050");
    px(ctx, tx - 8, base - 59, 16, 2, stoneLo);
    for (let r = 0; r < 15; r++) {
      const half = Math.round(7 * (1 - r / 15));
      const y = base - 73 + r;
      px(ctx, tx - half, y, half * 2 + 1, 1, r % 4 === 0 ? copperLo : copper);
      if (half > 1) px(ctx, tx - half, y, 2, 1, copperHi);
    }
    px(ctx, tx - 1, base - 80, 2, 7, "#3f4a58");
    px(ctx, tx - 2, base - 78, 4, 1, "#3f4a58");
    // Tall arched windows, one side warm with candlelight.
    px(ctx, tx - 3, base - 36, 6, 10, "#3a4050");
    px(ctx, tx - 2, base - 35, 4, 7, side < 0 ? "#f6d38c" : "#3f5a78");
    px(ctx, tx - 4, base - 37, 8, 2, stoneLo);
  }
}

function drawLandmarks(ctx: Ctx, offPx: number): void {
  // Saint Joseph's Oratory on its hill.
  worldSlots(offPx, 0.024, 1500, 200, 90, 44, (_k, x) => drawOratory(ctx, x));
  // Biosphère geodesic dome on its pier.
  worldSlots(offPx, 0.032, 1150, 520, 70, 36, (_k, x) => drawBiosphere(ctx, x));
  // Old Port clock tower.
  worldSlots(offPx, 0.038, 830, 350, 60, 24, (_k, x) => drawOldPortClock(ctx, x));
  // Notre-Dame Basilica twin towers.
  worldSlots(offPx, 0.028, 1350, 640, 80, 40, (_k, x) => drawNotreDame(ctx, x));
}

function drawRiverFerry(ctx: Ctx, offPx: number): void {
  worldSlots(offPx, 0.06, 520, 120, 60, 42, (k, x) => {
    const y = 99 + wrapMod(k * 3, 3);
    // Wake + reflection.
    px(ctx, x - 24, y + 5, 36, 1, "rgba(160,200,224,0.55)");
    px(ctx, x - 6, y + 6, 22, 1, "rgba(20,50,80,0.5)");
    // White hull with blue + red bands.
    px(ctx, x - 16, y, 34, 4, "#f4f1e8");
    px(ctx, x - 19, y + 1, 3, 2, "#e0705a");
    px(ctx, x + 17, y + 1, 3, 2, "#2f5f8f");
    px(ctx, x - 16, y + 2, 34, 1, "#2f5f8f");
    px(ctx, x - 14, y + 4, 30, 1, "#c9c4b8");
    // Cabin decks with warm windows.
    px(ctx, x - 12, y - 5, 26, 5, "#f7f4ec");
    px(ctx, x - 11, y - 4, 24, 2, "#2a4258");
    for (let i = 0; i < 5; i++) px(ctx, x - 10 + i * 5, y - 4, 3, 1, "#ffe7a3");
    px(ctx, x - 8, y - 8, 16, 3, "#f4f1e8");
    px(ctx, x - 10, y - 8, 20, 1, "#e0705a");
    px(ctx, x + 2, y - 14, 1, 6, "#3a4658");
    px(ctx, x + 3, y - 14, 5, 3, "#d98a3d");
  });
}

export function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  // Warm late-afternoon haze settling behind the mountain.
  px(ctx, 0, 44, 480, Math.max(0, RIVER_Y - 44), "rgba(255, 206, 150, 0.14)");
  px(ctx, 0, 62, 480, Math.max(0, RIVER_Y - 62), "rgba(255, 214, 164, 0.16)");

  // Mount Royal with its illuminated cross.
  drawMountRoyal(ctx, offPx);

  // Far golden-stone rowhouse rows fading into the haze.
  drawMansardRow(ctx, {
    offPx,
    parallax: 0.007,
    spacing: 32,
    seed: 4,
    wall: "#b39187",
    wallAlt: "#a8847c",
    roof: "#8c7b8f",
    windowColor: "#f6d7a0",
    windows: ["#f6d7a0", "#ffe4b0"],
    litChance: 0.06,
    topBase: 60,
    topSpread: 12,
    baseY: RIVER_Y,
  });
  // Rooftop FARINE sign sitting among the far roofs.
  drawFarineSign(ctx, offPx);
  drawMansardRow(ctx, {
    offPx,
    parallax: 0.014,
    spacing: 29,
    seed: 17,
    wall: "#95736b",
    wallAlt: "#89665f",
    roof: "#6f6480",
    windowColor: "#f6d38c",
    windows: ["#f6d38c", "#ffe7a3"],
    litChance: 0.12,
    topBase: 57,
    topSpread: 14,
    baseY: RIVER_Y,
  });
  drawMansardRow(ctx, {
    offPx,
    parallax: 0.026,
    spacing: 25,
    seed: 33,
    wall: "#7a5959",
    wallAlt: "#6f5052",
    roof: "#514d6b",
    windowColor: "#f6d38c",
    windows: ["#f6d38c", "#ffdca0", "#e9b877"],
    litChance: 0.24,
    topBase: 60,
    topSpread: 12,
    baseY: RIVER_Y,
  });

  // Oratory, Biosphère, Old Port clock tower and Notre-Dame along the shore.
  drawLandmarks(ctx, offPx);

  // St. Lawrence river band.
  px(ctx, 0, RIVER_Y, 480, Math.max(0, baseY - RIVER_Y), "#2f5f86");
  px(ctx, 0, RIVER_Y + 9, 480, Math.max(0, baseY - RIVER_Y - 9), "#264e73");
  px(ctx, 0, RIVER_Y, 480, 1, "#8fb9d4");
  px(ctx, 0, RIVER_Y + 1, 480, 1, "rgba(143,185,212,0.35)");

  // World-indexed river glints, gold in the reflection column of the sun.
  const glintShift = offPx * 0.15;
  const gSpacing = 12;
  const gMin = Math.floor((glintShift - 18) / gSpacing) - 1;
  const gMax = Math.ceil((glintShift + 498) / gSpacing) + 1;
  for (let k = gMin; k <= gMax; k++) {
    const gx = Math.round(k * gSpacing + 4 - glintShift);
    if (gx < -10 || gx > 490) continue;
    const sy = RIVER_Y + 4 + wrapMod(k * 7, 17);
    const warm = Math.abs(gx + 3 - 382) < 26;
    if (hash(k * 1.37 + 3.1) > 0.18) px(ctx, gx, sy, 6, 1, warm ? "#ffd9a0" : "#5c93b8");
    if (hash(k * 2.91 + 7.7) > 0.46) {
      px(ctx, gx + 5, sy + 6, 4, 1, warm ? "rgba(255,217,160,0.72)" : "rgba(140,190,220,0.6)");
    }
    if (hash(k * 4.31 + 1.9) > 0.76) {
      px(ctx, gx + 1, sy + 11, 3, 1, warm ? "#fff0cf" : "#a8cde4");
    }
  }

  drawRiverFerry(ctx, offPx);
  drawBirdFlock(ctx, offPx, 4, "#fff0d6", "#d6b79a", 22);
}
