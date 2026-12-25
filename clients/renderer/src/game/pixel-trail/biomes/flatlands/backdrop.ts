// Flatlands backdrop — a dead-straight prairie horizon under a big calm sky.
// Everything is world-indexed (slot k -> x) so the patchwork fields, distant
// windbreak, grain elevators, water tower and wind turbines glide without pops
// or flashes, and the muted palette keeps long ERG rides low-distraction.
import { drawBirdFlock } from "../kit";
import { hash, line, pixelCircle, px } from "../../pixel";
import type { Ctx } from "../../types";
import { P } from "./shared";

const HORIZON = 87;

// World-indexed slot walker (same stable-slot shape as the other biomes):
// positions are keyed to the world slot k so far art never snaps or flickers.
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
    const x = Math.round(k * spacing + offset + hash(k * 3.71 + spacing) * jitter - shift);
    if (x < -margin || x > 480 + margin) continue;
    paint(k, x);
  }
}

// ---- far horizon silhouettes -----------------------------------------------

// Wind turbines: pale tapered towers with a slow, scroll-driven three-blade
// rotor. The blade angle is keyed to the world slot + scroll position, so it
// is deterministic and eases round instead of snapping.
function drawWindTurbines(ctx: Ctx, offPx: number): void {
  worldSlots(offPx, 0.034, 430, 170, 150, 44, (k, x) => {
    if (hash(k * 1.93 + 0.7) < 0.15) return;
    const rootY = HORIZON + 2;
    const height = 40 + Math.floor(hash(k * 1.77 + 0.6) * 10);
    const hubY = rootY - height;
    // Tapered tower.
    for (let y = hubY; y <= rootY; y++) {
      const t = (y - hubY) / (rootY - hubY);
      const half = Math.round(0.4 + t * 1.5);
      px(ctx, x - half, y, half * 2 + 1, 1, P.tower);
      px(ctx, x - half, y, 1, 1, P.towerHi);
    }
    // Nacelle + hub.
    px(ctx, x - 2, hubY - 1, 5, 3, P.tower);
    pixelCircle(ctx, x, hubY, 2, P.turbineHub);
    const angle = k * 1.37 + offPx * 0.0016;
    for (let i = 0; i < 3; i++) {
      const a = angle + (i * Math.PI * 2) / 3;
      line(
        ctx,
        x + Math.cos(a) * 2,
        hubY + Math.sin(a) * 2,
        x + Math.cos(a) * 11,
        hubY + Math.sin(a) * 11,
        P.blade,
      );
    }
  });
}

// Distant grain elevator: headhouse plus two cylinder silos. Sits on the
// horizon; the field layers paint over its base so it rises from the fields.
function drawGrainElevator(ctx: Ctx, x: number, variant: number): void {
  const hb = HORIZON + 3;
  const wall = variant % 2 === 0 ? "#c9bfb0" : "#bdb7a9";
  const hi = "#dcd3c4";
  const shade = "#a59c8d";
  const roof = "#857f78";
  const roofDark = "#6a6660";
  px(ctx, x - 12, hb - 30, 22, 30, wall);
  px(ctx, x - 12, hb - 30, 6, 30, hi);
  px(ctx, x + 6, hb - 30, 4, 30, shade);
  px(ctx, x - 13, hb - 33, 24, 4, roof);
  px(ctx, x - 9, hb - 36, 16, 3, roofDark);
  for (let wy = hb - 26; wy < hb - 5; wy += 7) {
    px(ctx, x - 4, wy, 3, 4, "#7f8a90");
    px(ctx, x + 1, wy, 3, 4, "#7f8a90");
  }
  for (let i = 0; i < 2; i++) {
    const sx = x + 18 + i * 13;
    const sh = 24 - i * 4;
    px(ctx, sx, hb - sh, 11, sh, wall);
    px(ctx, sx, hb - sh, 3, sh, hi);
    px(ctx, sx + 8, hb - sh, 3, sh, shade);
    px(ctx, sx - 1, hb - sh - 2, 13, 3, roof);
    px(ctx, sx + 2, hb - sh - 6, 7, 4, roofDark);
    px(ctx, sx + 4, hb - sh - 8, 3, 2, roofDark);
  }
}

// A tiny far farmstead: barn, silo and farmhouse clustered on the horizon.
function drawFarFarmstead(ctx: Ctx, x: number): void {
  const hb = HORIZON + 3;
  // Distant barn with a gable roof (widest at the eaves, ridge on top).
  px(ctx, x - 16, hb - 13, 20, 13, "#b07364");
  px(ctx, x - 16, hb - 13, 20, 2, "#c48a7a");
  for (let i = 0; i < 6; i++) {
    const half = 3 + i * 2;
    px(ctx, x - 6 - half, hb - 18 + i, half * 2, 1, "#8b7d75");
  }
  px(ctx, x - 9, hb - 8, 4, 8, "#e6d8bf");
  // Silo.
  px(ctx, x + 8, hb - 23, 8, 23, "#c9bfb0");
  px(ctx, x + 8, hb - 23, 2, 23, "#dcd3c4");
  px(ctx, x + 10, hb - 26, 4, 3, "#857f78");
  // Farmhouse.
  px(ctx, x + 21, hb - 11, 14, 11, "#e3d9c6");
  px(ctx, x + 31, hb - 11, 4, 11, "#c9bda6");
  for (let i = 0; i < 5; i++) {
    const half = 2 + i * 2;
    px(ctx, x + 28 - half, hb - 16 + i, half * 2, 1, "#7c6a62");
  }
  px(ctx, x + 24, hb - 8, 2, 3, "#8b98a0");
  px(ctx, x + 29, hb - 8, 2, 3, "#8b98a0");
  px(ctx, x + 34, hb - 6, 2, 6, "#8a6a52");
}

// Distant prairie water tower on cross-braced legs.
function drawWaterTower(ctx: Ctx, x: number): void {
  const hb = HORIZON + 3;
  const leg = "#8d8a80";
  line(ctx, x - 9, hb, x - 3, hb - 22, leg);
  line(ctx, x + 9, hb, x + 3, hb - 22, leg);
  line(ctx, x - 6, hb - 9, x + 6, hb - 9, leg);
  line(ctx, x - 4, hb - 16, x + 4, hb - 16, leg);
  line(ctx, x - 7, hb - 3, x + 4, hb - 15, leg);
  line(ctx, x + 7, hb - 3, x - 4, hb - 15, leg);
  // Tank: sunlit cylinder with hoops and a conical cap.
  px(ctx, x - 11, hb - 36, 22, 14, "#b9b3a8");
  px(ctx, x - 11, hb - 36, 6, 14, "#cfc9bd");
  px(ctx, x + 7, hb - 36, 4, 14, "#9d978c");
  px(ctx, x - 11, hb - 31, 22, 1, "#a39d92");
  px(ctx, x - 11, hb - 26, 22, 1, "#a39d92");
  px(ctx, x - 12, hb - 37, 24, 2, "#8d877d");
  for (let i = 0; i < 6; i++) {
    const half = 3 + i * 2;
    px(ctx, x - half, hb - 42 + i, half * 2, 1, "#7f7a72");
  }
  px(ctx, x - 1, hb - 45, 2, 3, "#7f7a72");
}

// Far windbreak: a low hedgerow of overlapping crown lobes rooted at the
// horizon, with gaps so it reads as a broken shelterbelt, not a wall.
function drawWindbreak(ctx: Ctx, offPx: number): void {
  const shift = offPx * 0.026;
  const spacing = 54;
  const kMin = Math.floor((shift - 40) / spacing) - 1;
  const kMax = Math.ceil((shift + 520) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    if (hash(k * 3.31 + 4.7) < 0.42) continue;
    const cx = Math.round(k * spacing + 18 + hash(k * 1.17 + 0.3) * 18 - shift);
    if (cx < -30 || cx > 510) continue;
    const r = 4 + Math.floor(hash(k * 2.41 + 1.1) * 3);
    const rootY = HORIZON + 2;
    const cy = rootY - r - 2;
    // Trunk runs from inside the crown down past the horizon; crowns overlap.
    px(ctx, cx - 1, cy, 2, rootY - cy, P.windbreakTrunk);
    pixelCircle(ctx, cx, cy, r, P.windbreak);
    pixelCircle(ctx, cx - r + 2, cy + 2, Math.max(2, r - 2), P.windbreakMid);
    pixelCircle(ctx, cx + 2, cy - 2, Math.max(2, r - 2), P.windbreakLit);
    if (hash(k * 5.7 + 2.2) > 0.5) {
      pixelCircle(ctx, cx + r - 1, cy + 2, Math.max(2, r - 2), P.windbreakMid);
    }
  }
}

// ---- flat patchwork fields -------------------------------------------------

interface FieldLayer {
  parallax: number;
  spacing: number;
  top: number;
  bottom: number;
  palette: readonly string[];
  seed: number;
  rowGap: number;
}

// Three receding bands: a hazy far patchwork, a warmer mid band and a near
// wheat strip right behind the road. Patches share edges so they tile with no
// gaps, and crop rows are clipped to each patch.
const FIELD_LAYERS: readonly FieldLayer[] = [
  {
    parallax: 0.018,
    spacing: 84,
    top: 87,
    bottom: 95,
    palette: ["#b9b98f", "#c9bd8b", "#aeb28b", "#d2c290", "#b6b184"],
    seed: 11,
    rowGap: 3,
  },
  {
    parallax: 0.04,
    spacing: 112,
    top: 95,
    bottom: 105,
    palette: ["#c2ae72", "#d0b878", "#a9a66c", "#c9b070", "#b8a96c"],
    seed: 29,
    rowGap: 4,
  },
  {
    parallax: 0.075,
    spacing: 60,
    top: 105,
    bottom: 114,
    palette: ["#b7a35f", "#c3ad67", "#ab9a58", "#bfa962"],
    seed: 47,
    rowGap: 4,
  },
];

function drawFieldLayer(ctx: Ctx, offPx: number, layer: FieldLayer, baseY: number): void {
  const shift = offPx * layer.parallax;
  const bottom = Math.max(layer.bottom, baseY);
  const edge = (k: number): number =>
    Math.round(k * layer.spacing - shift + hash(k * 2.63 + layer.seed) * layer.spacing * 0.3);
  const kMin = Math.floor((shift - 80) / layer.spacing) - 1;
  const kMax = Math.ceil((shift + 560) / layer.spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const x0 = edge(k);
    const x1 = edge(k + 1);
    if (x1 < -4 || x0 > 484) continue;
    const w = Math.max(1, x1 - x0);
    const col =
      layer.palette[
        Math.floor(hash(k * 1.37 + layer.seed) * layer.palette.length) % layer.palette.length
      ];
    px(ctx, x0, layer.top, w, bottom - layer.top, col);
    // Quiet crop rows / furrows clipped to the patch.
    const rowCol =
      hash(k * 2.71 + layer.seed) > 0.5
        ? "rgba(96, 102, 62, 0.22)"
        : "rgba(255, 244, 208, 0.20)";
    const phase = Math.floor(hash(k * 4.11 + layer.seed) * layer.rowGap);
    for (let y = layer.top + 1 + phase; y < bottom; y += layer.rowGap) {
      px(ctx, x0 + 1, y, Math.max(0, w - 1), 1, rowCol);
    }
    // Thin hedgerow seam between neighbouring fields.
    px(ctx, x0, layer.top, 1, bottom - layer.top, "rgba(84, 96, 62, 0.32)");
  }
}

export function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  // Soft horizon haze + the dead-straight horizon line.
  px(ctx, 0, 83, 480, 4, P.horizonHaze);
  px(ctx, 0, HORIZON - 1, 480, 1, P.fieldEdge);

  // Far silhouettes first: turbines behind everything, then the occasional
  // grain elevator / farmstead / water tower dotted along the horizon.
  drawWindTurbines(ctx, offPx);
  worldSlots(offPx, 0.022, 720, 140, 160, 90, (k, x) => {
    if (hash(k * 2.37 + 0.9) > 0.5) drawGrainElevator(ctx, x, k);
    else drawFarFarmstead(ctx, x);
  });
  worldSlots(offPx, 0.03, 1180, 520, 220, 70, (k, x) => {
    if (hash(k * 1.61 + 3.4) > 0.35) drawWaterTower(ctx, x);
  });

  drawWindbreak(ctx, offPx);
  for (const layer of FIELD_LAYERS) drawFieldLayer(ctx, offPx, layer, baseY);

  // A few birds gliding high over the fields.
  drawBirdFlock(ctx, offPx, 4, "#6f7c8c", "#9aa6b4", 40);
}
