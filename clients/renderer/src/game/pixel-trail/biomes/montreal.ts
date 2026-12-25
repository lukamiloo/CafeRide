import { drawBirdFlock, drawPixelWord } from "./kit";
import { hash, line, pixelCircle, px, wrapMod } from "../pixel";
import type { Biome, BiomeElement, Ctx } from "../types";

// Montreal — warm late-afternoon autumn light. Mount Royal's wooded hill and
// illuminated cross sit behind golden-stone mansard rowhouses; Saint Joseph's
// Oratory, the Biosphère, the Old Port clock tower and Notre-Dame's twin
// spires line the St. Lawrence, and a rooftop FARINE sign nods to the bagel
// shops. Roadside props: spiral staircases, wrought iron, BIXI bikes, poutine.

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

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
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

// ---- Roadside elements -----------------------------------------------------

function drawRowhouse(ctx: Ctx, x: number, base: number, variant: number): void {
  const walls = [
    ["#9a5443", "#7e4136", "#b06a55"],
    ["#8f8a82", "#746f68", "#a8a39a"],
    ["#a8604a", "#8a4a39", "#bf765e"],
    ["#7f6a78", "#635260", "#988394"],
  ];
  const [wall, shade, hi] = walls[wrapMod(variant, 4)];
  const trim = "#e9dcc4";
  const roof = "#4a5068";
  // Brick / stone wall + foundation.
  px(ctx, x - 20, base - 54, 40, 50, wall);
  px(ctx, x - 20, base - 54, 4, 50, hi);
  px(ctx, x + 15, base - 54, 5, 50, shade);
  for (let y = base - 46; y < base - 7; y += 7) px(ctx, x - 20, y, 40, 1, shade);
  px(ctx, x - 21, base - 5, 42, 5, "#8c8478");
  px(ctx, x - 21, base - 5, 42, 1, "#a9a092");
  // Mansard roof, dormer, chimney and cornice.
  px(ctx, x + 8, base - 70, 4, 9, shade);
  px(ctx, x + 8, base - 70, 4, 1, "#a9a092");
  px(ctx, x - 18, base - 61, 36, 7, roof);
  px(ctx, x - 15, base - 65, 30, 4, roof);
  px(ctx, x - 15, base - 65, 30, 1, "#6f7794");
  px(ctx, x - 6, base - 67, 11, 2, roof);
  px(ctx, x - 5, base - 66, 9, 8, roof);
  px(ctx, x - 4, base - 65, 7, 1, "#6f7794");
  px(ctx, x - 3, base - 63, 5, 5, trim);
  px(ctx, x - 2, base - 62, 3, 3, "#f6d38c");
  px(ctx, x - 22, base - 56, 44, 3, trim);
  px(ctx, x - 22, base - 53, 44, 1, shade);
  // Tall French windows on the upper floor.
  for (const wx of [x - 15, x - 5]) {
    px(ctx, wx - 1, base - 51, 10, 2, roof);
    px(ctx, wx, base - 50, 8, 12, trim);
    px(ctx, wx + 1, base - 49, 6, 10, "#26384a");
    px(ctx, wx + 1, base - 49, 6, 4, variant % 2 === 0 ? "#f6d38c" : "#7ea3c2");
    px(ctx, wx + 4, base - 49, 1, 10, trim);
  }
  // Lower window + front door.
  px(ctx, x - 17, base - 36, 12, 2, roof);
  px(ctx, x - 16, base - 34, 10, 14, trim);
  px(ctx, x - 15, base - 33, 8, 12, "#26384a");
  px(ctx, x - 15, base - 33, 8, 5, "#f6d38c");
  px(ctx, x - 11, base - 33, 1, 12, trim);
  px(ctx, x - 6, base - 26, 10, 26, trim);
  px(ctx, x - 5, base - 25, 8, 25, "#2a3a4c");
  px(ctx, x - 4, base - 24, 6, 5, "#f6d38c");
  px(ctx, x - 1, base - 14, 2, 2, "#f6c85f");
  // Exterior wrought-iron spiral staircase.
  px(ctx, x + 16, base - 50, 2, 50, "#212836");
  px(ctx, x + 16, base - 50, 1, 48, "#3c4759");
  for (let i = 0; i < 9; i++) {
    const sy = base - 6 - i * 5;
    const sx = i % 2 === 0 ? x + 8 : x + 12;
    px(ctx, sx, sy, 11, 2, i % 2 === 0 ? "#3a4556" : "#2c3545");
    px(ctx, sx, sy, 11, 1, "#56637a");
    px(ctx, i % 2 === 0 ? x + 7 : x + 22, sy - 7, 1, 9, "#212836");
  }
  px(ctx, x + 7, base - 49, 17, 3, "#2a3342");
  px(ctx, x + 7, base - 49, 17, 1, "#46536a");
  px(ctx, x + 7, base - 53, 1, 4, "#212836");
  px(ctx, x + 22, base - 53, 1, 4, "#212836");
  px(ctx, x + 7, base - 54, 17, 1, "#212836");
}

function drawIronLamp(ctx: Ctx, x: number, base: number, variant: number): void {
  // Ornate cast-iron base + pole.
  px(ctx, x - 5, base - 4, 11, 4, "#18202c");
  px(ctx, x - 4, base - 9, 9, 5, "#222b3a");
  px(ctx, x - 2, base - 15, 5, 6, "#1f2837");
  px(ctx, x - 1, base - 46, 3, 32, "#1f2837");
  px(ctx, x - 1, base - 46, 1, 31, "#3d4a5e");
  px(ctx, x - 3, base - 32, 7, 2, "#1a2230");
  px(ctx, x - 3, base - 20, 7, 2, "#1a2230");
  // Twin lantern brackets.
  px(ctx, x - 7, base - 45, 15, 2, "#1f2837");
  px(ctx, x - 7, base - 45, 15, 1, "#46566d");
  px(ctx, x - 9, base - 44, 2, 3, "#1f2837");
  px(ctx, x + 8, base - 44, 2, 3, "#1f2837");
  ctx.save();
  ctx.globalAlpha = 0.11;
  px(ctx, x - 14, base - 42, 10, 9, "#ffe7a3");
  px(ctx, x + 4, base - 42, 10, 9, "#ffe7a3");
  px(ctx, x - 11, base - 45, 8, 13, "#ffe7a3");
  px(ctx, x + 3, base - 45, 8, 13, "#ffe7a3");
  ctx.restore();
  for (const lx of [x - 10, x + 5]) {
    px(ctx, lx + 2, base - 53, 2, 2, "#1f2837");
    px(ctx, lx - 1, base - 51, 8, 2, "#1b2230");
    px(ctx, lx, base - 49, 6, 7, "#ffe7a3");
    px(ctx, lx + 1, base - 49, 4, 6, "#fff4c2");
    px(ctx, lx + 2, base - 48, 2, 4, "#fffbe8");
    px(ctx, lx, base - 47, 1, 5, "#f6c85f");
    px(ctx, lx + 5, base - 47, 1, 5, "#f6c85f");
    px(ctx, lx - 1, base - 42, 8, 2, "#1b2230");
    px(ctx, lx + 2, base - 40, 2, 1, "#1b2230");
  }
  // Centre finial.
  px(ctx, x - 2, base - 49, 5, 2, "#1f2837");
  px(ctx, x - 1, base - 54, 3, 5, "#1f2837");
  px(ctx, x, base - 57, 1, 3, "#1f2837");
  // Hanging flower basket on some variants.
  if (variant % 2 === 1) {
    px(ctx, x - 5, base - 44, 1, 5, "#3d4a5e");
    pixelCircle(ctx, x - 5, base - 36, 4, "#3f7a5c");
    pixelCircle(ctx, x - 5, base - 38, 3, "#57967a");
    px(ctx, x - 7, base - 38, 2, 2, "#e8863c");
    px(ctx, x - 4, base - 41, 2, 2, "#f6c85f");
    px(ctx, x - 2, base - 35, 2, 2, "#e0564b");
  }
}

function drawAutumnMaple(ctx: Ctx, x: number, base: number, variant: number): void {
  const palettes = [
    ["#b5562a", "#e07a32", "#f6a94f"], // orange
    ["#9e352f", "#d04a3a", "#ef6a52"], // red
    ["#b5822a", "#e0a83c", "#f6cf62"], // gold
    ["#8a7a2e", "#b89a3a", "#dcc152"], // amber-green
  ];
  const [dark, mid, light] = palettes[wrapMod(variant, 4)];
  // Trunk, roots and spreading branches reaching into the crown.
  px(ctx, x - 8, base - 3, 5, 3, "#4b332a");
  px(ctx, x + 3, base - 3, 5, 3, "#4b332a");
  px(ctx, x - 3, base - 28, 6, 28, "#5a3f33");
  px(ctx, x - 3, base - 27, 2, 25, "#77503f");
  px(ctx, x + 1, base - 28, 2, 26, "#48312a");
  px(ctx, x - 13, base - 30, 11, 3, "#5a3f33");
  px(ctx, x - 13, base - 35, 3, 6, "#5a3f33");
  px(ctx, x + 3, base - 32, 11, 3, "#5a3f33");
  px(ctx, x + 11, base - 37, 3, 6, "#5a3f33");
  // Continuous crown: overlapping tiers with darker underside.
  pixelCircle(ctx, x - 11, base - 38, 11, dark);
  pixelCircle(ctx, x + 11, base - 38, 11, dark);
  pixelCircle(ctx, x, base - 38, 12, dark);
  pixelCircle(ctx, x, base - 44, 14, mid);
  pixelCircle(ctx, x - 12, base - 44, 8, mid);
  pixelCircle(ctx, x + 12, base - 44, 8, mid);
  pixelCircle(ctx, x - 7, base - 52, 9, mid);
  pixelCircle(ctx, x + 7, base - 52, 9, mid);
  pixelCircle(ctx, x, base - 57, 8, light);
  pixelCircle(ctx, x - 9, base - 56, 5, light);
  pixelCircle(ctx, x + 8, base - 56, 5, light);
  // Leaf flecks + fallen leaves.
  px(ctx, x - 16, base - 40, 2, 2, mid);
  px(ctx, x + 13, base - 42, 2, 2, light);
  px(ctx, x - 3, base - 62, 2, 2, light);
  px(ctx, x + 3, base - 47, 2, 2, light);
  px(ctx, x - 14, base - 2, 3, 1, mid);
  px(ctx, x + 9, base - 1, 3, 1, light);
  px(ctx, x + 15, base - 4, 2, 1, mid);
}

function drawBagelShop(ctx: Ctx, x: number, base: number, variant: number): void {
  const brick = variant % 2 === 0 ? "#8f5443" : "#9c5f48";
  const brickLo = variant % 2 === 0 ? "#774235" : "#834a39";
  const trim = "#efe3cc";
  const awning = variant % 2 === 0 ? "#2f5f8f" : "#c9402f";
  // Brick body + foundation.
  px(ctx, x - 22, base - 40, 44, 36, brick);
  px(ctx, x - 22, base - 40, 4, 36, brickLo);
  px(ctx, x + 17, base - 40, 5, 36, brickLo);
  for (let y = base - 34; y < base - 6; y += 6) px(ctx, x - 22, y, 44, 1, brickLo);
  px(ctx, x - 23, base - 4, 46, 4, "#7e7166");
  px(ctx, x - 23, base - 4, 46, 1, "#9c8f82");
  // Upper windows above the awning.
  px(ctx, x - 17, base - 39, 11, 7, trim);
  px(ctx, x - 16, base - 38, 9, 5, "#26384a");
  px(ctx, x - 16, base - 38, 9, 2, "#f6d38c");
  px(ctx, x + 4, base - 39, 11, 7, trim);
  px(ctx, x + 5, base - 38, 9, 5, "#26384a");
  px(ctx, x + 5, base - 38, 9, 2, "#7ea3c2");
  // Parapet + rooftop "BAGEL" board flanked by little bagels.
  px(ctx, x - 24, base - 43, 48, 4, "#3b4458");
  px(ctx, x - 24, base - 43, 48, 1, "#5d6882");
  px(ctx, x - 21, base - 53, 42, 11, "#3b4458");
  px(ctx, x - 20, base - 52, 40, 9, "#f3e7cf");
  px(ctx, x - 20, base - 52, 40, 1, "#fffaf0");
  drawPixelWord(ctx, "BAGEL", x, base - 51, 1, "#c9402f", "#e3c4b4");
  pixelCircle(ctx, x - 16, base - 48, 2, "#c98a45");
  px(ctx, x - 16, base - 48, 1, 1, "#f3e7cf");
  px(ctx, x + 14, base - 50, 4, 4, "#c98a45");
  px(ctx, x + 15, base - 49, 2, 2, "#f3e7cf");
  // Striped awning with scalloped edge.
  px(ctx, x - 25, base - 31, 50, 3, awning);
  px(ctx, x - 24, base - 28, 48, 3, awning);
  for (let i = -22; i < 24; i += 8) {
    px(ctx, x + i, base - 31, 4, 3, "#f6f1e6");
    px(ctx, x + i - 1, base - 28, 4, 3, "#f6f1e6");
    px(ctx, x + i - 1, base - 25, 4, 1, "#f6f1e6");
  }
  px(ctx, x - 24, base - 24, 48, 1, "rgba(20,25,40,0.3)");
  // Warm shop window with shelves of bagels.
  px(ctx, x - 19, base - 22, 25, 15, "#26384a");
  px(ctx, x - 18, base - 21, 23, 13, "#f6d38c");
  px(ctx, x - 18, base - 21, 23, 3, "#ffe7a8");
  px(ctx, x - 18, base - 15, 23, 1, "#b5773a");
  for (let i = 0; i < 5; i++) {
    px(ctx, x - 16 + i * 4, base - 18, 3, 3, "#c98a45");
    px(ctx, x - 15 + i * 4, base - 17, 1, 1, "#6b452d");
    px(ctx, x - 16 + i * 4, base - 13, 3, 2, "#b5773a");
  }
  px(ctx, x - 7, base - 21, 1, 13, "#26384a");
  px(ctx, x - 18, base - 9, 23, 1, "#26384a");
  // Door on the right.
  px(ctx, x + 9, base - 23, 11, 23, "#26384a");
  px(ctx, x + 10, base - 22, 9, 22, "#2f5f8f");
  px(ctx, x + 12, base - 19, 5, 8, "#f6d38c");
  px(ctx, x + 15, base - 10, 2, 2, "#f6c85f");
  // Hot-oven steam curls above the roof.
  px(ctx, x + 13, base - 57, 2, 3, "rgba(250,246,238,0.45)");
  px(ctx, x + 15, base - 62, 2, 4, "rgba(250,246,238,0.3)");
}

function drawBixi(ctx: Ctx, x: number, base: number): void {
  // Docking rail.
  px(ctx, x - 25, base - 4, 50, 3, "#3a4454");
  px(ctx, x - 25, base - 4, 50, 1, "#6c7a8c");
  px(ctx, x - 25, base - 1, 50, 1, "#232c3a");
  // Dock posts.
  for (const dx of [-21, -2, 17]) {
    px(ctx, x + dx, base - 15, 4, 11, "#26303f");
    px(ctx, x + dx, base - 16, 4, 2, "#3f7fc4");
    px(ctx, x + dx, base - 13, 2, 2, "#8fb0d4");
  }
  // Two docked BIXI bikes: grey frames, blue battery guards + baskets.
  for (const bx of [x - 12, x + 8]) {
    pixelCircle(ctx, bx - 6, base - 8, 5, "#18212d");
    pixelCircle(ctx, bx - 6, base - 8, 3, "#7f93a8");
    px(ctx, bx - 7, base - 9, 2, 2, "#18212d");
    pixelCircle(ctx, bx + 6, base - 8, 5, "#18212d");
    pixelCircle(ctx, bx + 6, base - 8, 3, "#7f93a8");
    px(ctx, bx + 5, base - 9, 2, 2, "#18212d");
    line(ctx, bx - 6, base - 8, bx - 2, base - 17, "#5c6b7d", 2);
    line(ctx, bx - 2, base - 17, bx + 5, base - 17, "#5c6b7d", 2);
    line(ctx, bx + 5, base - 17, bx + 6, base - 8, "#5c6b7d", 2);
    line(ctx, bx - 2, base - 17, bx + 1, base - 8, "#5c6b7d", 2);
    // Blue battery guard, front basket, saddle and handlebar.
    px(ctx, bx - 10, base - 16, 5, 8, "#3d7cc4");
    px(ctx, bx - 10, base - 16, 5, 1, "#7fb0e8");
    px(ctx, bx + 4, base - 24, 7, 6, "#2f5f99");
    px(ctx, bx + 5, base - 23, 5, 1, "#183456");
    px(ctx, bx + 6, base - 26, 3, 2, "#2f5f99");
    px(ctx, bx - 5, base - 21, 6, 2, "#1c2533");
    px(ctx, bx + 4, base - 22, 6, 2, "#1c2533");
    px(ctx, bx + 8, base - 21, 2, 4, "#1c2533");
  }
}

function drawMarketStall(ctx: Ctx, x: number, base: number): void {
  // Back posts.
  px(ctx, x - 18, base - 38, 3, 38, "#5b4030");
  px(ctx, x + 15, base - 38, 3, 38, "#5b4030");
  // Striped canopy, two sloping rows + scalloped valance.
  const stripeA = "#e0705a";
  const stripeB = "#f3ead8";
  px(ctx, x - 23, base - 44, 46, 4, stripeA);
  px(ctx, x - 21, base - 40, 42, 4, stripeA);
  for (let i = 0; i < 6; i++) {
    const sx = x - 22 + i * 8;
    px(ctx, sx, base - 44, 4, 4, stripeB);
    px(ctx, sx - 1, base - 40, 4, 4, stripeB);
    px(ctx, sx + 1, base - 36, 3, 2, stripeB);
  }
  px(ctx, x - 21, base - 37, 42, 1, "rgba(20,25,40,0.28)");
  // Table: checked cloth skirt + wooden top.
  px(ctx, x - 19, base - 14, 38, 14, "#f3ead8");
  for (let i = 0; i < 5; i++) px(ctx, x - 19 + i * 8, base - 14, 4, 14, "#e0705a");
  px(ctx, x - 19, base - 14, 38, 1, "#c9b9a0");
  px(ctx, x - 21, base - 18, 42, 4, "#a5794f");
  px(ctx, x - 21, base - 18, 42, 1, "#c99a6b");
  px(ctx, x - 21, base - 15, 42, 1, "#7a563b");
  // Crates of autumn produce.
  px(ctx, x - 17, base - 25, 12, 7, "#8a6243");
  px(ctx, x - 17, base - 25, 12, 1, "#b08a62");
  px(ctx, x - 16, base - 27, 3, 2, "#e0564b");
  px(ctx, x - 12, base - 28, 3, 3, "#e0564b");
  px(ctx, x - 8, base - 27, 3, 2, "#f6c85f");
  px(ctx, x - 16, base - 22, 10, 1, "#6b4a2f");
  px(ctx, x - 3, base - 25, 12, 7, "#8a6243");
  px(ctx, x - 3, base - 25, 12, 1, "#b08a62");
  px(ctx, x - 2, base - 27, 3, 3, "#8fb35a");
  px(ctx, x + 2, base - 28, 4, 4, "#f0a23c");
  px(ctx, x + 7, base - 27, 2, 2, "#f0a23c");
  px(ctx, x - 2, base - 22, 10, 1, "#6b4a2f");
  // Pumpkin + jam jar at the right end.
  px(ctx, x + 11, base - 24, 8, 6, "#e8863c");
  px(ctx, x + 12, base - 25, 2, 2, "#e8863c");
  px(ctx, x + 16, base - 25, 2, 2, "#e8863c");
  px(ctx, x + 14, base - 26, 2, 2, "#5b4030");
  px(ctx, x + 12, base - 22, 2, 4, "#f6b06a");
}

function drawStoneMonument(ctx: Ctx, x: number, base: number, variant: number): void {
  // Stepped plinth.
  px(ctx, x - 21, base - 4, 42, 4, "#8a8275");
  px(ctx, x - 21, base - 4, 42, 1, "#a8a092");
  px(ctx, x - 17, base - 9, 34, 5, "#a39a8a");
  px(ctx, x - 17, base - 9, 34, 1, "#c0b6a3");
  // Stone wall block with mortar lines.
  px(ctx, x - 14, base - 34, 28, 25, "#b3a893");
  px(ctx, x - 14, base - 34, 4, 25, "#c9bfa8");
  px(ctx, x + 10, base - 34, 4, 25, "#968c78");
  for (let y = base - 28; y < base - 10; y += 6) px(ctx, x - 14, y, 28, 1, "#8f8677");
  for (let i = 0; i < 4; i++) px(ctx, x - 10 + i * 7, base - 34 + (i % 2) * 6, 1, 6, "#8f8677");
  // Arched niche with a warm lantern.
  px(ctx, x - 5, base - 27, 10, 14, "#4a4f5c");
  px(ctx, x - 4, base - 26, 8, 12, "#3a3f4c");
  px(ctx, x - 2, base - 22, 4, 5, "#f6d38c");
  px(ctx, x - 1, base - 21, 2, 3, "#fff0b8");
  // Cornice cap + obelisk.
  px(ctx, x - 16, base - 37, 32, 3, "#c7bda8");
  px(ctx, x - 16, base - 34, 32, 1, "#8f8677");
  px(ctx, x - 4, base - 43, 8, 6, "#b3a893");
  px(ctx, x - 4, base - 43, 3, 6, "#cdc3ad");
  px(ctx, x - 3, base - 48, 6, 5, "#a39a8a");
  px(ctx, x - 2, base - 50, 4, 2, "#c7bda8");
  // Autumn ivy creeping over the stone.
  if (variant % 2 === 1) {
    px(ctx, x - 14, base - 30, 4, 3, "#5f7a4a");
    px(ctx, x - 12, base - 25, 4, 4, "#748f52");
    px(ctx, x - 15, base - 21, 4, 3, "#5f7a4a");
    px(ctx, x - 13, base - 16, 3, 3, "#a8623f");
    px(ctx, x + 6, base - 12, 3, 2, "#5f7a4a");
  } else {
    px(ctx, x + 12, base - 18, 2, 4, "#5f7a4a");
    px(ctx, x + 11, base - 14, 3, 2, "#a8623f");
  }
}

function drawPoutineCart(ctx: Ctx, x: number, base: number, variant: number): void {
  const accent = variant % 2 === 0 ? "#f6c85f" : "#f6f1e6";
  // Wheels.
  pixelCircle(ctx, x - 12, base - 5, 5, "#20293a");
  pixelCircle(ctx, x - 12, base - 5, 3, "#8fa0b3");
  px(ctx, x - 13, base - 6, 2, 2, "#20293a");
  pixelCircle(ctx, x + 12, base - 5, 5, "#20293a");
  pixelCircle(ctx, x + 12, base - 5, 3, "#8fa0b3");
  px(ctx, x + 11, base - 6, 2, 2, "#20293a");
  // Red cart body with serving hatch.
  px(ctx, x - 20, base - 24, 40, 18, "#d94f3f");
  px(ctx, x - 20, base - 24, 3, 18, "#ee6a5a");
  px(ctx, x + 16, base - 24, 4, 18, "#b33a33");
  px(ctx, x - 20, base - 9, 40, 3, "#9c2f2b");
  px(ctx, x - 16, base - 21, 20, 6, "#2a3a4e");
  px(ctx, x - 15, base - 20, 18, 4, "#f6d38c");
  px(ctx, x - 13, base - 19, 3, 3, "#8a5a2c");
  px(ctx, x - 9, base - 19, 3, 3, accent);
  px(ctx, x - 4, base - 19, 3, 3, "#e8863c");
  // Counter with a piping-hot poutine bowl + cup.
  px(ctx, x - 22, base - 27, 44, 3, "#f1e4cf");
  px(ctx, x - 22, base - 27, 44, 1, "#ffffff");
  px(ctx, x - 21, base - 24, 42, 1, "#9c2f2b");
  px(ctx, x + 5, base - 31, 9, 4, "#f6f1e6");
  px(ctx, x + 6, base - 30, 7, 2, "#f0a23c");
  px(ctx, x + 8, base - 31, 3, 1, "#8a5a2c");
  px(ctx, x - 14, base - 29, 5, 5, "#f6f1e6");
  px(ctx, x - 14, base - 27, 5, 3, "#d94f3f");
  // Board posts + "POUTINE" sign.
  px(ctx, x - 17, base - 34, 2, 7, "#5b4030");
  px(ctx, x + 15, base - 34, 2, 7, "#5b4030");
  px(ctx, x - 23, base - 46, 46, 13, "#3b4458");
  px(ctx, x - 22, base - 45, 44, 11, "#f3e7cf");
  px(ctx, x - 22, base - 45, 44, 1, "#fffaf0");
  drawPixelWord(ctx, "POUTINE", x, base - 43, 1, "#b8432f", "#e3c2a8");
}

function drawFountain(ctx: Ctx, x: number, base: number): void {
  // Base step + basin wall.
  px(ctx, x - 24, base - 3, 48, 3, "#8a8274");
  px(ctx, x - 24, base - 3, 48, 1, "#a8a092");
  px(ctx, x - 21, base - 14, 42, 11, "#9a9284");
  px(ctx, x - 21, base - 14, 4, 11, "#b8b0a0");
  px(ctx, x + 17, base - 14, 4, 11, "#7e776b");
  // Stone rim + water surface.
  px(ctx, x - 23, base - 17, 46, 4, "#c7bda8");
  px(ctx, x - 23, base - 17, 46, 1, "#e3d9c4");
  px(ctx, x - 23, base - 13, 46, 1, "#7e776b");
  px(ctx, x - 19, base - 19, 38, 3, "#3f7fa3");
  px(ctx, x - 19, base - 19, 38, 1, "#8fd0e6");
  px(ctx, x - 12, base - 18, 6, 1, "#d6f0fa");
  px(ctx, x + 8, base - 18, 5, 1, "#bfe6f5");
  // Pedestal + upper bowl.
  px(ctx, x - 3, base - 31, 6, 12, "#a39a8a");
  px(ctx, x - 3, base - 31, 2, 12, "#c7bda8");
  px(ctx, x - 12, base - 34, 24, 4, "#c7bda8");
  px(ctx, x - 12, base - 34, 24, 1, "#e3d9c4");
  px(ctx, x - 12, base - 31, 24, 1, "#8a8274");
  px(ctx, x - 10, base - 36, 20, 2, "#8fd0e6");
  px(ctx, x - 7, base - 36, 6, 1, "#d6f0fa");
  // Falling water curtains.
  ctx.save();
  ctx.globalAlpha = 0.8;
  px(ctx, x - 11, base - 30, 2, 11, "#9fd3e8");
  px(ctx, x + 9, base - 30, 2, 11, "#9fd3e8");
  px(ctx, x - 16, base - 29, 1, 10, "#bfe6f5");
  px(ctx, x + 15, base - 29, 1, 10, "#bfe6f5");
  ctx.restore();
  // Centre jet + spray.
  px(ctx, x - 1, base - 42, 2, 7, "#c9e9f5");
  px(ctx, x - 5, base - 41, 2, 2, "#9fd3e8");
  px(ctx, x + 3, base - 41, 2, 2, "#9fd3e8");
  px(ctx, x - 4, base - 46, 2, 3, "#d6f0fa");
  px(ctx, x + 2, base - 47, 2, 3, "#bfe6f5");
  px(ctx, x - 1, base - 49, 2, 4, "#e8f7ff");
  px(ctx, x - 1, base - 40, 2, 2, "#ffffff");
}

function drawMorrisColumn(ctx: Ctx, x: number, base: number): void {
  // Base.
  px(ctx, x - 9, base - 4, 18, 4, "#232c38");
  px(ctx, x - 8, base - 8, 16, 4, "#2f5d4a");
  px(ctx, x - 8, base - 8, 16, 1, "#417a62");
  // Poster drum.
  px(ctx, x - 7, base - 34, 14, 26, "#2f5d4a");
  px(ctx, x - 7, base - 34, 3, 26, "#3f7560");
  px(ctx, x + 5, base - 34, 2, 26, "#224538");
  // Posters with tiny pixel type.
  px(ctx, x - 5, base - 32, 10, 11, "#f3e7cf");
  px(ctx, x - 4, base - 31, 8, 4, "#e0705a");
  px(ctx, x - 4, base - 26, 6, 1, "#3b4458");
  px(ctx, x - 4, base - 24, 8, 1, "#3b4458");
  px(ctx, x - 4, base - 22, 5, 1, "#d98a3d");
  px(ctx, x - 5, base - 19, 10, 9, "#e0a23f");
  px(ctx, x - 4, base - 18, 8, 5, "#2f3f5c");
  px(ctx, x - 2, base - 17, 2, 2, "#f6f1e6");
  px(ctx, x - 3, base - 12, 6, 1, "#8a5a2c");
  // Domed cap + gold finial.
  px(ctx, x - 9, base - 38, 18, 4, "#3a6b57");
  px(ctx, x - 9, base - 38, 18, 1, "#5a9179");
  px(ctx, x - 7, base - 41, 14, 3, "#2f5d4a");
  px(ctx, x - 4, base - 44, 8, 3, "#3a6b57");
  px(ctx, x - 2, base - 46, 4, 2, "#4a806a");
  px(ctx, x - 1, base - 49, 2, 3, "#d9b45f");
  px(ctx, x - 2, base - 47, 4, 1, "#d9b45f");
}

function drawFlowerStand(ctx: Ctx, x: number, base: number, variant: number): void {
  const sets = [
    ["#d98a3d", "#e0705a", "#f6c85f"],
    ["#e0564b", "#f0a23c", "#b07ad1"],
    ["#f6c85f", "#e8863c", "#f1e4cf"],
    ["#b07ad1", "#e0705a", "#f0a23c"],
  ];
  const cols = sets[wrapMod(variant, 4)];
  // Tiered wooden stand.
  px(ctx, x - 15, base - 6, 30, 6, "#8a6243");
  px(ctx, x - 15, base - 6, 30, 1, "#b08a62");
  px(ctx, x - 12, base - 16, 24, 10, "#9a7150");
  px(ctx, x - 12, base - 16, 24, 1, "#bf966e");
  px(ctx, x - 13, base - 18, 26, 3, "#b08a62");
  px(ctx, x - 13, base - 18, 26, 1, "#d6b78c");
  px(ctx, x - 9, base - 4, 3, 2, "#5b4030");
  px(ctx, x + 6, base - 4, 3, 2, "#5b4030");
  // Lower row: three buckets of autumn flowers on the bottom step.
  for (let i = 0; i < 3; i++) {
    const bx = x - 12 + i * 9;
    px(ctx, bx, base - 12, 6, 6, "#6c8194");
    px(ctx, bx, base - 12, 6, 1, "#9fb2c4");
    pixelCircle(ctx, bx + 3, base - 16, 4, "#3f6f4f");
    pixelCircle(ctx, bx + 2, base - 18, 3, "#5a8a62");
    px(ctx, bx + 1, base - 22, 2, 2, cols[i]);
    px(ctx, bx + 4, base - 21, 2, 2, cols[(i + 1) % 3]);
    px(ctx, bx + 2, base - 20, 1, 2, cols[(i + 2) % 3]);
  }
  // Upper row: two buckets resting on the top shelf.
  for (let i = 0; i < 2; i++) {
    const bx = x - 8 + i * 10;
    px(ctx, bx, base - 24, 6, 6, "#6c8194");
    px(ctx, bx, base - 24, 6, 1, "#9fb2c4");
    pixelCircle(ctx, bx + 3, base - 28, 4, "#3f6f4f");
    pixelCircle(ctx, bx + 2, base - 30, 3, "#5a8a62");
    px(ctx, bx + 2, base - 34, 2, 2, cols[(i + 1) % 3]);
    px(ctx, bx + 5, base - 32, 2, 2, cols[i]);
    px(ctx, bx, base - 32, 2, 2, cols[(i + 2) % 3]);
  }
  // Wrapped bouquet leaning on the side.
  px(ctx, x + 14, base - 20, 4, 20, "#e9dcc4");
  px(ctx, x + 14, base - 20, 1, 20, "#c9b99a");
  px(ctx, x + 15, base - 16, 2, 1, "#c9402f");
  px(ctx, x + 13, base - 25, 6, 5, "#3f6f4f");
  px(ctx, x + 12, base - 28, 2, 2, cols[0]);
  px(ctx, x + 15, base - 29, 2, 2, cols[1]);
  px(ctx, x + 17, base - 26, 2, 2, cols[2]);
}

function drawIronBench(ctx: Ctx, x: number, base: number): void {
  // Wrought-iron back frame: top rail, scrolls and uprights.
  px(ctx, x - 15, base - 23, 30, 2, "#2a3446");
  px(ctx, x - 15, base - 23, 30, 1, "#5d6f88");
  px(ctx, x - 13, base - 20, 26, 2, "#2a3446");
  px(ctx, x - 13, base - 20, 26, 1, "#46566d");
  for (let i = -12; i <= 12; i += 6) {
    px(ctx, x + i, base - 21, 2, 21, "#2a3446");
    px(ctx, x + i, base - 21, 1, 21, "#4f6079");
    px(ctx, x + i - 1, base - 16, 4, 1, "#5d6f88");
    px(ctx, x + i - 1, base - 12, 4, 1, "#46566d");
  }
  // Wooden seat slats.
  px(ctx, x - 16, base - 12, 32, 3, "#c08a55");
  px(ctx, x - 16, base - 12, 32, 1, "#e0ad74");
  px(ctx, x - 16, base - 9, 32, 1, "#8a5a36");
  // Scrolled iron ends + armrests + feet.
  for (const ex of [x - 17, x + 14]) {
    px(ctx, ex, base - 17, 3, 17, "#2a3446");
    px(ctx, ex, base - 17, 1, 17, "#5d6f88");
    px(ctx, ex - 2, base - 18, 7, 2, "#2a3446");
    px(ctx, ex - 2, base - 18, 7, 1, "#5d6f88");
    px(ctx, ex - 2, base - 4, 7, 2, "#2a3446");
    px(ctx, ex - 2, base - 4, 7, 1, "#46566d");
    px(ctx, ex - 2, base - 2, 2, 2, "#2a3446");
    px(ctx, ex + 3, base - 2, 2, 2, "#2a3446");
  }
  // Paper cup + fallen leaf on the seat.
  px(ctx, x + 4, base - 15, 4, 3, "#f1e4cf");
  px(ctx, x + 4, base - 14, 4, 1, "#d98a3d");
  px(ctx, x - 9, base - 14, 3, 1, "#e0705a");
  px(ctx, x - 8, base - 15, 1, 1, "#e0705a");
}

const MONTREAL_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "montreal-rowhouse",
    weights: [14, 7, 5, 16, 11],
    draw: (ctx, x, base, variant) => drawRowhouse(ctx, x, base, variant),
  },
  {
    id: "iron-lamp",
    weights: [10, 10, 9, 10, 10],
    draw: (ctx, x, base, variant) => drawIronLamp(ctx, x, base, variant),
  },
  {
    id: "autumn-maple",
    weights: [10, 16, 8, 12, 12],
    draw: (ctx, x, base, variant) => drawAutumnMaple(ctx, x, base, variant),
  },
  {
    id: "bagel-shop",
    weights: [11, 6, 10, 11, 10],
    draw: (ctx, x, base, variant) => drawBagelShop(ctx, x, base, variant),
  },
  {
    id: "bixi-rack",
    weights: [7, 9, 8, 10, 8],
    draw: (ctx, x, base) => drawBixi(ctx, x, base),
  },
  {
    id: "market-stall",
    weights: [8, 5, 13, 5, 7],
    draw: (ctx, x, base) => drawMarketStall(ctx, x, base),
  },
  {
    id: "stone-monument",
    weights: [10, 8, 4, 5, 7],
    draw: (ctx, x, base, variant) => drawStoneMonument(ctx, x, base, variant),
  },
  {
    id: "poutine-cart",
    weights: [7, 4, 10, 8, 7],
    draw: (ctx, x, base, variant) => drawPoutineCart(ctx, x, base, variant),
  },
  {
    id: "public-fountain",
    weights: [6, 9, 4, 6, 6],
    draw: (ctx, x, base) => drawFountain(ctx, x, base),
  },
  {
    id: "morris-column",
    weights: [10, 6, 5, 7, 7],
    draw: (ctx, x, base) => drawMorrisColumn(ctx, x, base),
  },
  {
    id: "flower-stand",
    weights: [6, 6, 11, 7, 7],
    draw: (ctx, x, base, variant) => drawFlowerStand(ctx, x, base, variant),
  },
  {
    id: "iron-bench",
    weights: [7, 10, 9, 8, 8],
    draw: (ctx, x, base) => drawIronBench(ctx, x, base),
  },
];

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    // Grass tuft with a tiny golden flower.
    px(ctx, x, topY - 3, 1, 3, "#5f8a5c");
    px(ctx, x + 2, topY - 2, 1, 2, "#86a86c");
    px(ctx, x + 1, topY - 4, 1, 1, "#f6c85f");
  } else if (variant === 1) {
    // Fallen autumn leaves.
    px(ctx, x, topY - 1, 2, 1, "#d98a3d");
    px(ctx, x + 3, topY - 1, 2, 1, "#e0705a");
  } else if (variant === 2) {
    // Cobble set.
    px(ctx, x, topY - 1, 4, 1, "#b5a58c");
    px(ctx, x + 1, topY - 2, 2, 1, "#d3c3a6");
  } else {
    // Weed tuft + pebble.
    px(ctx, x, topY - 2, 1, 2, "#7a9a5f");
    px(ctx, x + 2, topY - 3, 1, 3, "#5f8a5c");
    px(ctx, x + 4, topY - 1, 2, 1, "#a89a86");
  }
}

export const MONTREAL_BIOME: Biome = {
  id: "montreal",
  name: "Montreal",
  sky: ["#33538a", "#5a6fa0", "#9689a8", "#d99a86", "#f2b477", "#f9d28e"],
  sun: "#fff0c4",
  sunX: 382,
  sunY: 42,
  sunR: 13,
  stars: false,
  far1: "#95736b",
  far2: "#2f3550",
  sea: "#2f5f86",
  seaHi: "#6fa3c4",
  groundTop: "#c9965f",
  groundBody: "#2a2c44",
  groundEdge: "#a87848",
  pathDot: "#f4d08f",
  verge: "#23243a",
  accent: "#d98a3d",
  warm: "#f6c85f",
  coral: "#e0705a",
  cloudTint: "rgba(255, 226, 196, 0.55)",
  stampArt: [
    "...oo...",
    "..oooo..",
    "o.oooo.o",
    "oooooooo",
    ".oorroo.",
    "..orro..",
    "...rr...",
    "........",
  ],
  stampColors: { o: "#e0705a", r: "#d98a3d" },
  propSpacing: 214,
  streetSign: {
    board: "#1d4f8a",
    edge: "#f4f8f2",
    text: "#f7faf5",
    post: "#1c2732",
  },
  elements: MONTREAL_ELEMENTS,
  drawFar,
  drawVerge,
};
