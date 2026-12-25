// High Alpine — a harsh, snow-dusted rocky climb above the tree line: jagged
// stratified peaks, a distant glacier band, a slow gondola crossing the sky,
// and a roadside catalog of cold-weather trail furniture.
// Backdrop layers are world-indexed (slot k -> x) and only ever wrap offscreen.
import { drawPixelWord, pixelWordWidth } from "./kit";
import { hash, line, px, wrapMod } from "../pixel";
import type { Biome, BiomeElement, Ctx } from "../types";

// ---- palette ---------------------------------------------------------------
const A = {
  rockDark: "#2c3e55",
  rock: "#3f5673",
  rockMid: "#506b8c",
  rockLit: "#6f8fb2",
  rockHi: "#9bb8d4",
  snowShade: "#b9d4ea",
  snow: "#e9f4fc",
  snowLit: "#ffffff",
  iceDeep: "#3f8fc0",
  ice: "#62b5e0",
  iceLit: "#8fd4f2",
  icePale: "#c9efff",
  iceWhite: "#f4fcff",
  coral: "#fb7185",
  coralDark: "#b83a52",
  coralLit: "#ff9aa8",
  orange: "#fb923c",
  orangeDark: "#c95f1c",
  orangeLit: "#fdba74",
  amber: "#e0a458",
  gold: "#f6c85f",
  goldLit: "#ffe7a3",
  yellow: "#ffd34d",
  ink: "#1d2430",
  steel: "#5f7288",
  steelDark: "#34465e",
  steelHi: "#9db2c7",
  wood: "#6b4b36",
  woodLit: "#946a4a",
  woodDark: "#3f2a20",
  pineDeep: "#123248",
  pineDark: "#1b4660",
  pineMid: "#2a6080",
  pineLight: "#3f82a2",
} as const;

// ---- low-level painting helpers -------------------------------------------

type Pt = [number, number];

// Crisp scanline polygon fill on whole pixel rows (no anti-aliased paths).
function fillPoly(ctx: Ctx, pts: readonly Pt[], color: string): void {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p[1] < minY) minY = p[1];
    if (p[1] > maxY) maxY = p[1];
  }
  const y0 = Math.ceil(minY);
  const y1 = Math.floor(maxY) - 1;
  for (let y = y0; y <= y1; y++) {
    const xs: number[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      const ay = a[1];
      const by = b[1];
      if ((ay <= y && by > y) || (by <= y && ay > y)) {
        xs.push(a[0] + ((y - ay) / (by - ay)) * (b[0] - a[0]));
      }
    }
    xs.sort((p, q) => p - q);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const xl = Math.round(xs[i]!);
      const xr = Math.round(xs[i + 1]!);
      if (xr > xl) px(ctx, xl, y, xr - xl, 1, color);
    }
  }
}

// Shaded snow clump / round blob: dark rim, body, optional sunlit rim.
function blob(
  ctx: Ctx,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  dark: string,
  mid: string,
  light = "",
): void {
  const irx = Math.max(1, Math.round(rx));
  const iry = Math.max(1, Math.round(ry));
  const icx = Math.round(cx);
  const icy = Math.round(cy);
  for (let dy = -iry; dy <= iry; dy++) {
    const t = dy / iry;
    const span = Math.round(irx * Math.sqrt(Math.max(0, 1 - t * t)));
    if (span <= 0) continue;
    px(ctx, icx - span, icy + dy, span * 2 + 1, 1, dark);
    if (mid === "" || span < 2) continue;
    const inner = span - 1;
    px(ctx, icx - inner, icy + dy, inner * 2 + 1, 1, mid);
    if (light === "" || inner < 2) continue;
    const topness = 1 - (dy + iry) / (2 * iry);
    const litW = Math.max(1, Math.round(inner * 2 * (0.16 + 0.5 * topness)));
    px(ctx, icx + inner - litW + 1, icy + dy, litW, 1, light);
  }
}

// ---- jagged peak backdrop ----------------------------------------------------

interface PeakPal {
  shadow: string;
  mid: string;
  lit: string;
  hi: string;
  snowShade: string;
  snowLit: string;
  bandDark: string;
  bandLight: string;
}

const PAL_FAR: PeakPal = {
  shadow: "#8fb0cf",
  mid: "#a3c0db",
  lit: "#bfd6ea",
  hi: "#d8e8f5",
  snowShade: "#d3e5f3",
  snowLit: "#ffffff",
  bandDark: "#84a6c7",
  bandLight: "#cbdeef",
};

const PAL_MID: PeakPal = {
  shadow: "#496b92",
  mid: "#6186ac",
  lit: "#84a8c8",
  hi: "#a8c8e0",
  snowShade: "#bdd7eb",
  snowLit: "#ffffff",
  bandDark: "#406188",
  bandLight: "#93b4d0",
};

const PAL_MAIN: PeakPal = {
  shadow: "#324f72",
  mid: "#456a8f",
  lit: "#6b90b4",
  hi: "#9bbbd7",
  snowShade: "#bfd7ec",
  snowLit: "#ffffff",
  bandDark: "#2a4363",
  bandLight: "#7da1c2",
};

// One stratified, snow-capped mountain with a shaded left face and a sunlit
// right face (sun sits upper-right).
function mountain(
  ctx: Ctx,
  ax: number,
  ay: number,
  by: number,
  lw: number,
  rw: number,
  pal: PeakPal,
  snowFrac: number,
  seed: number,
  spine: number,
  strata: boolean,
): void {
  const h = by - ay;
  const spX = ax + rw * spine;
  const fX = spX + (ax + rw - spX) * 0.42;
  const yAt = (t: number): number => ay + h * t;
  // shaded left face, mid right face, sunlit outer facet
  fillPoly(ctx, [[ax, ay], [ax - lw, by], [spX, by]], pal.shadow);
  fillPoly(ctx, [[ax, ay], [spX, by], [ax + rw, by]], pal.mid);
  fillPoly(ctx, [[ax, ay], [fX, by], [ax + rw, by]], pal.lit);
  // rim light along the sunlit right ridge
  for (let i = 1; i <= 14; i++) {
    const t = i / 15;
    px(ctx, Math.round(ax + rw * t), Math.round(yAt(t)), 1, 1, pal.hi);
  }
  // vertical cliff shadow hanging under the summit
  if (strata) {
    fillPoly(ctx, [[ax, ay], [ax - lw * 0.22, yAt(0.24)], [ax + (spX - ax) * 0.95, yAt(0.24)], [spX, by]], pal.shadow);
    // stratified rock bands across both faces
    const bands: readonly [number, number][] = [
      [0.46, 0.53],
      [0.68, 0.74],
      [0.86, 0.91],
    ];
    for (const [t0, t1] of bands) {
      if (t0 < snowFrac + 0.08) continue;
      fillPoly(
        ctx,
        [
          [ax - lw * t0, yAt(t0)],
          [ax + (spX - ax) * t0, yAt(t0)],
          [ax + (spX - ax) * t1, yAt(t1)],
          [ax - lw * t1, yAt(t1)],
        ],
        pal.bandDark,
      );
      fillPoly(
        ctx,
        [
          [ax + (fX - ax) * t0, yAt(t0)],
          [ax + rw * t0, yAt(t0)],
          [ax + rw * t1, yAt(t1)],
          [ax + (fX - ax) * t1, yAt(t1)],
        ],
        pal.bandLight,
      );
    }
    // a lit buttress catching light low on the shaded face
    fillPoly(
      ctx,
      [
        [ax - lw * 0.34, yAt(0.56)],
        [ax + (spX - ax) * 0.5, yAt(0.56)],
        [ax + (spX - ax) * 0.62, yAt(0.76)],
        [ax - lw * 0.42, yAt(0.7)],
      ],
      pal.mid,
    );
  }
  // jagged snow cap
  const d = h * snowFrac;
  const wl = lw * snowFrac;
  const wr = rw * snowFrac;
  const n = 7;
  const edge: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const ex = ax - wl + u * (wl + wr);
    let jag = 0;
    if (i > 0 && i < n) {
      const r = hash(seed + i * 3.71 + 1.3);
      jag = (i % 2 === 0 ? 1 : -0.5) * (0.035 + r * 0.11) * h;
    }
    edge.push([ex, ay + d + jag]);
  }
  const cap: Pt[] = [[ax, ay]];
  for (let i = n; i >= 0; i--) cap.push(edge[i]!);
  fillPoly(ctx, cap, pal.snowShade);
  // pure white snow on the sunlit side of the ridge
  const sx = ax + (spX - ax) * snowFrac;
  const lit: Pt[] = [[ax, ay]];
  for (let i = n; i >= 0; i--) {
    if (edge[i]![0] <= sx) break;
    lit.push(edge[i]!);
  }
  lit.push([sx, ay + d * 0.97]);
  fillPoly(ctx, lit, pal.snowLit);
  // summit glint
  px(ctx, Math.round(ax) + 1, Math.round(ay), 2, 1, pal.snowLit);
}

interface PeakLayerSpec {
  spacing: number;
  parallax: number;
  offset?: number;
  base: number;
  floor: number;
  hMin: number;
  hMax: number;
  lwMin: number;
  lwMax: number;
  rwMin: number;
  rwMax: number;
  snowMin: number;
  snowMax: number;
  pal: PeakPal;
  seed: number;
  strata: boolean;
}

interface PendingPeak {
  k: number;
  cx: number;
  ay: number;
  h: number;
  lw: number;
  rw: number;
  frac: number;
  spine: number;
}

// World-indexed peak slots; shorter peaks are drawn first so taller neighbours
// overlap them naturally. Peaks are culled with generous offscreen margins.
function drawPeakLayer(ctx: Ctx, offPx: number, s: PeakLayerSpec): void {
  const shift = offPx * s.parallax;
  const margin = s.lwMax + s.rwMax + 16;
  const off = s.offset ?? 0;
  const kMin = Math.floor((shift - margin - off) / s.spacing) - 1;
  const kMax = Math.ceil((shift + 480 + margin - off) / s.spacing) + 1;
  const peaks: PendingPeak[] = [];
  for (let k = kMin; k <= kMax; k++) {
    const cx =
      k * s.spacing +
      off +
      (hash(k * 2.79 + s.seed + 3.3) - 0.5) * s.spacing * 0.5 -
      shift;
    if (cx < -margin || cx > 480 + margin) continue;
    const h = s.hMin + hash(k * 1.73 + s.seed) * (s.hMax - s.hMin);
    const lw = s.lwMin + hash(k * 3.31 + s.seed + 1.1) * (s.lwMax - s.lwMin);
    const rw = s.rwMin + hash(k * 4.13 + s.seed + 6.7) * (s.rwMax - s.rwMin);
    const frac = s.snowMin + hash(k * 5.47 + s.seed + 2.9) * (s.snowMax - s.snowMin);
    const spine = (hash(k * 6.71 + s.seed + 0.6) * 2 - 1) * 0.08;
    peaks.push({ k, cx, ay: s.base - h, h, lw, rw, frac, spine });
  }
  peaks.sort((p, q) => p.h - q.h);
  for (const p of peaks) {
    mountain(ctx, p.cx, p.ay, s.base, p.lw, p.rw, s.pal, p.frac, p.k * 2.13 + s.seed, p.spine, s.strata);
  }
  // rock apron below the layer's base line, down to the floor
  px(ctx, 0, s.base - 1, 480, s.floor - s.base + 3, s.pal.shadow);
}

// ---- far backdrop ----------------------------------------------------------

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  const top = baseY - 188; // local y of the screen top (-74 at baseY 114)

  // 1. Ultra-far pale giant peaks.
  drawPeakLayer(ctx, offPx, {
    spacing: 86,
    parallax: 0.015,
    base: baseY - 44,
    floor: baseY,
    hMin: 96,
    hMax: 128,
    lwMin: 34,
    lwMax: 54,
    rwMin: 30,
    rwMax: 46,
    snowMin: 0.34,
    snowMax: 0.46,
    pal: PAL_FAR,
    seed: 3.7,
    strata: false,
  });

  // 2. Mid-distance blue peaks.
  drawPeakLayer(ctx, offPx, {
    spacing: 104,
    parallax: 0.04,
    base: baseY - 32,
    floor: baseY,
    hMin: 66,
    hMax: 98,
    lwMin: 38,
    lwMax: 58,
    rwMin: 34,
    rwMax: 52,
    snowMin: 0.26,
    snowMax: 0.38,
    pal: PAL_MID,
    seed: 8.2,
    strata: true,
  });

  // Cold haze hanging between the ranges.
  px(ctx, 0, baseY - 54, 480, 10, "rgba(228,242,252,0.16)");
  px(ctx, 0, baseY - 44, 480, 1, "rgba(240,248,255,0.24)");
  px(ctx, 0, baseY - 36, 480, 6, "rgba(228,242,252,0.12)");

  // 3. Main dramatic peaks: shoulder summits first, then the tall faces.
  drawPeakLayer(ctx, offPx, {
    spacing: 150,
    parallax: 0.085,
    offset: 68,
    base: baseY - 22,
    floor: baseY,
    hMin: 58,
    hMax: 86,
    lwMin: 34,
    lwMax: 52,
    rwMin: 30,
    rwMax: 46,
    snowMin: 0.2,
    snowMax: 0.3,
    pal: PAL_MAIN,
    seed: 12.4,
    strata: true,
  });
  drawPeakLayer(ctx, offPx, {
    spacing: 150,
    parallax: 0.085,
    offset: 0,
    base: baseY - 22,
    floor: baseY,
    hMin: 96,
    hMax: 124,
    lwMin: 46,
    lwMax: 70,
    rwMin: 38,
    rwMax: 60,
    snowMin: 0.26,
    snowMax: 0.38,
    pal: PAL_MAIN,
    seed: 5.1,
    strata: true,
  });

  // 4. Lower moraine ridge / rocky foothills (also anchors the weather hut).
  const mrShift = offPx * 0.16;
  const moraineY = (wx: number): number =>
    baseY - 21 + Math.sin(wx * 0.045 + 1.7) * 3 + Math.sin(wx * 0.11 + 0.3) * 1.8;
  for (let x = 0; x < 480; x += 2) {
    const y = Math.round(moraineY(x + mrShift));
    px(ctx, x, y, 2, baseY - y + 3, "#2b4665");
    px(ctx, x, y, 2, 1, "#456a8e");
    px(ctx, x, y + 1, 2, 2, "#24405e");
  }
  // Snow patches tucked along the moraine crest (world-indexed).
  const msMin = Math.floor((mrShift - 16) / 13) - 1;
  const msMax = Math.ceil((mrShift + 500) / 13) + 1;
  for (let k = msMin; k <= msMax; k++) {
    const wx = k * 13 + hash(k * 2.83 + 1.4) * 9;
    const sx = Math.round(wx - mrShift);
    if (sx < -12 || sx > 492) continue;
    if (hash(k * 3.17 + 5.2) < 0.42) continue;
    const sy = Math.round(moraineY(wx));
    px(ctx, sx, sy + 1, 5 + Math.floor(hash(k * 4.37 + 2.1) * 6), 1, "#cfe3f2");
    if (hash(k * 6.19 + 0.8) > 0.62) px(ctx, sx + 2, sy + 2, 3, 1, "#f4faff");
    if (hash(k * 7.41 + 3.3) > 0.6) px(ctx, sx + 7, sy + 4, 2, 3, "#243e5c");
  }

  // 5. Tiny weather station hut on the ridge (world-indexed, anchored to ridge).
  const wsMin = Math.floor((mrShift - 190) / 470) - 1;
  const wsMax = Math.ceil((mrShift + 500) / 470) + 1;
  for (let k = wsMin; k <= wsMax; k++) {
    const wx = k * 470 + 208;
    const sx = Math.round(wx - mrShift);
    if (sx < -30 || sx > 510) continue;
    const sy = Math.round(moraineY(wx)) + 1;
    // snow plinth
    blob(ctx, sx, sy, 11, 2.4, "#b9d4ea", "#e9f4fc", "#ffffff");
    // hut body + red roof + frozen window
    px(ctx, sx - 6, sy - 8, 12, 7, "#44597a");
    px(ctx, sx - 6, sy - 8, 12, 1, "#6f8cb0");
    px(ctx, sx - 7, sy - 10, 14, 2, "#c64a45");
    px(ctx, sx - 5, sy - 11, 10, 1, "#e8705f");
    px(ctx, sx - 4, sy - 12, 8, 1, "#f4faff");
    px(ctx, sx - 3, sy - 6, 3, 3, A.gold);
    px(ctx, sx - 3, sy - 6, 1, 1, A.goldLit);
    px(ctx, sx + 2, sy - 5, 3, 4, "#24344c");
    // antenna mast with anemometer and coral beacon
    px(ctx, sx + 7, sy - 21, 1, 13, "#3a5274");
    px(ctx, sx + 4, sy - 18, 7, 1, "#3a5274");
    px(ctx, sx + 3, sy - 20, 2, 1, "#86a3c2");
    px(ctx, sx + 10, sy - 20, 2, 1, "#86a3c2");
    px(ctx, sx + 7, sy - 19, 1, 2, "#86a3c2");
    px(ctx, sx + 6, sy - 23, 3, 2, A.coral);
    px(ctx, sx + 7, sy - 24, 1, 1, "#ffd0d6");
  }

  // 6. Glacial lake / ice fall band in front of the moraine.
  const gTop = baseY - 18;
  const gBot = baseY - 8;
  px(ctx, 0, gTop, 480, gBot - gTop, "#7fb5d6");
  px(ctx, 0, gTop, 480, 1, "#d6eefb");
  px(ctx, 0, gTop + 1, 480, 1, "#a9d5ee");
  px(ctx, 0, gTop + 3, 480, 1, "rgba(70,130,175,0.45)");
  px(ctx, 0, gTop + 5, 480, 1, "rgba(210,238,252,0.5)");
  px(ctx, 0, gTop + 7, 480, 1, "rgba(70,130,175,0.35)");
  px(ctx, 0, gBot - 1, 480, 1, "#4c86ac");
  // Ice glints and fracture marks sliding very slowly (world-indexed slots).
  const glShift = offPx * 0.07;
  const glMin = Math.floor((glShift - 20) / 21) - 1;
  const glMax = Math.ceil((glShift + 500) / 21) + 1;
  for (let k = glMin; k <= glMax; k++) {
    const r1 = hash(k * 2.57 + 0.9);
    const r2 = hash(k * 4.31 + 5.3);
    const gx = Math.round(k * 21 + r1 * 14 - glShift);
    if (gx < -18 || gx > 500) continue;
    const gy = gTop + 2 + Math.floor(r2 * 7);
    if (r1 > 0.42) {
      px(ctx, gx, gy, 5 + Math.floor(r2 * 8), 1, r1 > 0.74 ? "#f4fcff" : "rgba(226,245,255,0.75)");
      if (r1 > 0.8) px(ctx, gx + 3, gy - 1, 2, 1, "#ffffff");
    } else {
      px(ctx, gx, gy, 2 + Math.floor(r2 * 4), 1, "rgba(46,98,138,0.55)");
    }
  }

  // 7. Slow gondola / cable car line crossing the peaks (stable slots that
  // wrap only far offscreen).
  const cableY = (x: number): number => {
    const u = (x + 28) / 536;
    return top + 54 - 32 * u + 10 * 4 * u * (1 - u);
  };
  // slim towers at both ends of the cable (pale steel pylons on the shoulders)
  for (const tx of [34, 452]) {
    const ty = Math.round(cableY(tx)) + 1;
    line(ctx, tx, baseY - 30, tx, ty, "#3a5274", 2);
    px(ctx, tx - 7, ty, 15, 2, "#3a5274");
    px(ctx, tx - 7, ty, 15, 1, "#7fa0c2");
    px(ctx, tx - 2, ty + 1, 5, 2, "#2b3f5a");
    line(ctx, tx, baseY - 26, tx - 7, baseY - 22, "#3a5274", 1);
    line(ctx, tx, baseY - 26, tx + 7, baseY - 22, "#3a5274", 1);
  }
  for (let x = -28; x <= 508; x++) {
    const y = Math.round(cableY(x));
    px(ctx, x, y, 1, 1, "#2b3d56");
    if (x % 5 === 0) px(ctx, x, y - 1, 2, 1, "rgba(230,242,252,0.5)");
  }
  const cabinCols = [
    { body: "#e0564f", lit: "#f2836a", dark: "#96303a" },
    { body: "#e0a458", lit: A.goldLit, dark: "#96652f" },
    { body: "#3f8fc0", lit: "#7bb8dc", dark: "#2b5f86" },
  ] as const;
  for (let k = 0; k < 3; k++) {
    const phase = wrapMod(k * 273 - offPx * 0.13, 820);
    const cx = Math.round(phase - 150);
    if (cx < -30 || cx > 510) continue;
    const cy = Math.round(cableY(cx));
    const col = cabinCols[k % cabinCols.length]!;
    // grip + hanger arm
    px(ctx, cx - 2, cy, 5, 2, "#2b3d56");
    px(ctx, cx - 2, cy + 1, 1, 6, "#2b3d56");
    px(ctx, cx + 2, cy + 1, 1, 6, "#2b3d56");
    px(ctx, cx - 1, cy + 6, 3, 1, "#2b3d56");
    // cabin
    px(ctx, cx - 6, cy + 7, 13, 2, "#243449");
    px(ctx, cx - 5, cy + 8, 11, 8, col.body);
    px(ctx, cx - 5, cy + 8, 2, 8, col.dark);
    px(ctx, cx + 3, cy + 8, 3, 8, col.lit);
    px(ctx, cx - 6, cy + 15, 13, 1, "#243449");
    px(ctx, cx - 3, cy + 10, 3, 3, "#dcecf8");
    px(ctx, cx + 1, cy + 10, 3, 3, "#dcecf8");
    px(ctx, cx - 3, cy + 10, 1, 1, "#ffffff");
    px(ctx, cx + 1, cy + 10, 1, 1, "#ffffff");
    // snow dusting on the roof
    px(ctx, cx - 4, cy + 6, 7, 1, "#f4faff");
  }

  // 8. Snow bank strip along the horizon (hides glacier foot / ridge base).
  const sbShift = offPx * 0.9;
  for (let x = 0; x < 480; x += 2) {
    const wx = x + sbShift;
    const y = Math.round(baseY - 7 + Math.sin(wx * 0.06 + 0.8) * 2 + Math.sin(wx * 0.15 + 1.9) * 1.2);
    px(ctx, x, y, 2, baseY - y + 3, "#dbe9f4");
    px(ctx, x, y, 2, 1, "#ffffff");
    px(ctx, x, y + 1, 2, 1, "#c6dcee");
    px(ctx, x, y + 3, 2, 1, "#b9d4ea");
  }
  const sbMin = Math.floor((sbShift - 30) / 23) - 1;
  const sbMax = Math.ceil((sbShift + 510) / 23) + 1;
  for (let k = sbMin; k <= sbMax; k++) {
    const r1 = hash(k * 2.47 + 3.1);
    const r2 = hash(k * 4.19 + 0.7);
    const sx = Math.round(k * 23 + r1 * 14 - sbShift);
    if (sx < -26 || sx > 506) continue;
    const sy = baseY - 7 + Math.round(r2 * 2);
    if (r2 > 0.45) {
      blob(ctx, sx, sy - 1, 8 + r1 * 6, 3 + r2 * 1.5, "#b9d4ea", "#f1f8fd", "#ffffff");
    } else {
      // wind-scoured blue shadow line
      px(ctx, sx, sy + 2, 8 + Math.floor(r1 * 8), 1, "#b3cfe6");
    }
    if (r1 > 0.7) {
      // little rock poking through the drift
      px(ctx, sx + 3, sy - 3, 4, 3, "#3d5574");
      px(ctx, sx + 3, sy - 3, 4, 1, "#9bb8d4");
      px(ctx, sx + 5, sy - 4, 2, 1, "#f4faff");
    }
  }

  // 9. World-indexed spindrift and blowing snow (two parallax layers).
  const snowGrain = (shift: number, spacing: number, seed: number, speed: number): void => {
    const kMin = Math.floor((shift - 16) / spacing) - 1;
    const kMax = Math.ceil((shift + 496) / spacing) + 1;
    for (let k = kMin; k <= kMax; k++) {
      const r1 = hash(k * 3.13 + seed);
      const r2 = hash(k * 5.37 + seed + 2.4);
      const r3 = hash(k * 7.71 + seed + 5.1);
      if (r2 < 0.34) continue;
      const gx = Math.round(k * spacing + r1 * spacing * 0.8 - shift);
      if (gx < -12 || gx > 492) continue;
      const gy = Math.round(top + 10 + r3 * 158);
      if (r1 > 0.66) {
        px(ctx, gx, gy, 2, 1, `rgba(246,251,255,${speed})`);
        px(ctx, gx + 1, gy - 1, 1, 1, `rgba(246,251,255,${speed * 0.7})`);
      } else if (r1 > 0.3) {
        px(ctx, gx, gy, 1, 1, `rgba(240,248,255,${speed})`);
        px(ctx, gx + 2, gy + 3, 1, 1, `rgba(240,248,255,${speed * 0.6})`);
      } else {
        px(ctx, gx, gy, 1, 1, `rgba(240,248,255,${speed * 0.75})`);
      }
    }
  };
  snowGrain(offPx * 0.55, 37, 1.7, 0.55);
  snowGrain(offPx * 1.35, 53, 6.3, 0.85);

  // Soft wind-blown snow plumes scudding off the main summits (slow slots).
  const plShift = offPx * 0.1;
  const plMin = Math.floor((plShift - 80) / 130) - 1;
  const plMax = Math.ceil((plShift + 560) / 130) + 1;
  for (let k = plMin; k <= plMax; k++) {
    const cx = Math.round(k * 130 + hash(k * 3.71 + 2.2) * 60 - plShift);
    if (cx < -70 || cx > 550) continue;
    const cy = Math.round(top + 34 + hash(k * 2.29 + 4.9) * 30);
    const len = 26 + Math.round(hash(k * 4.83 + 1.1) * 26);
    px(ctx, cx, cy, len, 2, "rgba(240,248,255,0.3)");
    px(ctx, cx + 8, cy - 2, Math.round(len * 0.6), 2, "rgba(240,248,255,0.24)");
    px(ctx, cx + 16, cy + 2, Math.round(len * 0.45), 1, "rgba(240,248,255,0.22)");
    px(ctx, cx + 5, cy - 1, Math.round(len * 0.4), 1, "rgba(255,255,255,0.35)");
  }
}

// ---- pine tiers --------------------------------------------------------------

// One snow-loaded fir tier. `deep` fills the silhouette; snow polygons sit
// inside the tier envelope so everything stays connected.
function snowTier(ctx: Ctx, cx: number, tipY: number, baseY: number, half: number): void {
  const hT = baseY - tipY;
  fillPoly(
    ctx,
    [
      [cx, tipY],
      [cx + half * 0.45, tipY + hT * 0.35],
      [cx + half, baseY - 2],
      [cx + half * 0.74, baseY],
      [cx + half * 0.46, baseY + 1],
      [cx + half * 0.2, baseY - 2],
      [cx, baseY],
      [cx - half * 0.2, baseY - 2],
      [cx - half * 0.46, baseY + 1],
      [cx - half * 0.72, baseY],
      [cx - half, baseY - 3],
      [cx - half * 0.42, tipY + hT * 0.36],
    ],
    A.pineDeep,
  );
  // body
  fillPoly(
    ctx,
    [
      [cx, tipY + 2],
      [cx + half * 0.36, tipY + hT * 0.42],
      [cx + half * 0.82, baseY - 3],
      [cx + half * 0.5, baseY - 1],
      [cx + half * 0.18, baseY - 3],
      [cx, baseY - 2],
      [cx - half * 0.26, baseY - 3],
      [cx - half * 0.52, baseY - 3],
      [cx - half * 0.3, tipY + hT * 0.45],
    ],
    A.pineMid,
  );
  // shaded left strands
  fillPoly(
    ctx,
    [
      [cx - 1, tipY + 4],
      [cx - half * 0.3, tipY + hT * 0.52],
      [cx - half * 0.56, baseY - 4],
      [cx - half * 0.24, baseY - 3],
      [cx, baseY - 5],
    ],
    A.pineDark,
  );
  // lit needles on the right
  fillPoly(
    ctx,
    [
      [cx + 1, tipY + 5],
      [cx + half * 0.36, tipY + hT * 0.52],
      [cx + half * 0.66, baseY - 4],
      [cx + half * 0.4, baseY - 3],
      [cx + 2, baseY - 5],
    ],
    "#356f8e",
  );
  // snow load resting on the upper-left bough face
  const s0 = tipY;
  fillPoly(
    ctx,
    [
      [cx - 0.5, s0 + 1],
      [cx + half * 0.2, s0 + hT * 0.2],
      [cx + half * 0.52, s0 + hT * 0.48],
      [cx + half * 0.4, s0 + hT * 0.56],
      [cx + half * 0.16, s0 + hT * 0.46],
      [cx - half * 0.06, s0 + hT * 0.54],
      [cx - half * 0.3, s0 + hT * 0.42],
      [cx - half * 0.22, s0 + hT * 0.26],
    ],
    A.snow,
  );
  // sunlit snow and its blue underside
  fillPoly(
    ctx,
    [
      [cx + half * 0.16, s0 + hT * 0.4],
      [cx + half * 0.42, s0 + hT * 0.46],
      [cx + half * 0.34, s0 + hT * 0.52],
      [cx + half * 0.12, s0 + hT * 0.45],
    ],
    "#ffffff",
  );
  px(ctx, Math.round(cx - half * 0.3), Math.round(s0 + hT * 0.44), 3, 1, A.snowShade);
  px(ctx, Math.round(cx - half * 0.14), Math.round(s0 + hT * 0.56), 2, 1, A.snowShade);
  // exposed needles poking through the snow
  px(ctx, Math.round(cx + half * 0.56), baseY - 2, 2, 1, A.pineLight);
  if (half > 9) px(ctx, Math.round(cx - half * 0.86), baseY - 3, 2, 1, A.pineDark);
}

function drawSnowPine(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  if (v === 2) {
    // twin snow pines leaning on each other
    snowPineOne(ctx, x - 9, base, 46, 14, 5, 2.7, 0);
    snowPineOne(ctx, x + 9, base, 62, 15, 6, 5.3, 0);
    blob(ctx, x, base - 1, 18, 2.4, A.snowShade, A.snow, A.snowLit);
    return;
  }
  if (v === 3) {
    // wind-bent krummholz pine: curved trunk, tiers sweeping downwind
    const h = 58;
    let px0 = x - 4;
    let py0 = base;
    for (let i = 1; i <= 24; i++) {
      const t = i / 24;
      const nx = x - 4 + Math.round(t * t * 11);
      const ny = base - Math.round(h * (0.86 * t));
      line(ctx, px0, py0, nx, ny, i % 3 === 0 ? A.woodDark : "#57433b", 2);
      px0 = nx;
      py0 = ny;
    }
    const tiers = 5;
    const step = (h * 0.82) / (tiers - 0.2);
    for (let i = 0; i < tiers; i++) {
      const k = i / (tiers - 1);
      const cx = x - 4 + Math.round(k * k * 11) + Math.round(k * 5);
      const half = 21 * (1 - k * 0.72) + 2;
      const tipY = base - 5 - i * step - step * 1.7;
      const baseY = base - 4 - i * step;
      snowTier(ctx, cx, tipY, baseY, half);
    }
    blob(ctx, x - 2, base - 1, 15, 2.4, A.snowShade, A.snow, A.snowLit);
    return;
  }
  const specs = [
    { h: 64, half: 18, tiers: 6, seed: 1.9 },
    { h: 78, half: 14, tiers: 7, seed: 4.4 },
  ] as const;
  const s = specs[v]!;
  snowPineOne(ctx, x, base, s.h, s.half, s.tiers, s.seed, 0);
}

function snowPineOne(
  ctx: Ctx,
  x: number,
  base: number,
  h: number,
  halfBase: number,
  tiers: number,
  seed: number,
  wobble: number,
): void {
  // trunk from the snow up into the lowest tier
  const trunkTop = base - h + 10;
  for (let y = base; y > trunkTop; y--) {
    const t = (base - y) / (base - trunkTop);
    const half = Math.max(1, Math.round(3 * (1 - 0.45 * t)));
    px(ctx, x - half, y - 1, half * 2, 1, A.woodDark);
    px(ctx, x + half - 1, y - 1, 1, 1, A.wood);
  }
  // overlapping tiers bottom to top keep the crown one continuous silhouette
  const yStart = base - 6;
  const step = (h - 7) / (tiers - 0.2);
  for (let i = 0; i < tiers; i++) {
    const k = i / (tiers - 1);
    const half = halfBase * (1 - k * 0.78) + 2.5;
    const tipY = yStart - i * step - step * 1.7;
    const baseY = yStart - i * step + 1;
    const lean = Math.round(Math.sin(seed + i * 1.6) * 1.1) + wobble;
    snowTier(ctx, x + lean, tipY, baseY, half);
  }
  // snow drift hugging the trunk
  blob(ctx, x + 1, base - 1, 12, 2.6, A.snowShade, A.snow, A.snowLit);
  px(ctx, x - 9, base - 3, 3, 2, "#3f82a2");
  px(ctx, x + 8, base - 3, 2, 2, "#3f82a2");
}

// ---- cairn + route flag ---------------------------------------------------

function cairn(ctx: Ctx, cx: number, base: number, h: number, wBase: number, seed: number, snowy: boolean): void {
  const tiers = 4;
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const th = Math.max(4, Math.round(h / tiers) - 1);
    const yy = base - Math.round((h * i) / tiers) - th;
    const hw = Math.max(4, Math.round((wBase / 2) * (1 - 0.52 * t) * (0.88 + 0.24 * hash(seed + i * 2.7))));
    const ox = Math.round((hash(seed + i * 4.1 + 1.3) - 0.5) * 3 * t);
    const tx = cx + ox;
    // stone slab with dark rim, mid body and a sunlit right facet
    px(ctx, tx - hw + 1, yy, hw * 2 - 2, th, "#33475f");
    px(ctx, tx - hw, yy + 1, hw * 2, th - 2, "#3d5370");
    px(ctx, tx - hw + 2, yy + 1, hw * 2 - 6, th - 2, "#587392");
    px(ctx, tx - hw + 3, yy + 1, hw * 2 - 9, 1, "#7591b0");
    px(ctx, tx + hw - 5, yy + 1, 3, th - 2, "#86a3c2");
    px(ctx, tx + hw - 7, yy + 2, 1, th - 3, "#a9c4dc");
    px(ctx, tx - hw + 1, yy + th - 1, hw * 2 - 2, 1, "#22344c");
    // lichen fleck
    if (hash(seed + i * 5.3) > 0.5) px(ctx, tx - Math.round(hw * 0.3), yy + Math.floor(th / 2), 2, 1, "#8fb07a");
    // snow dusting on top of each slab
    if (snowy) {
      blob(ctx, tx - Math.round(hw * 0.12), yy - 1, Math.max(2, hw * 0.62), 1.5, A.snowShade, A.snow, A.snowLit);
      px(ctx, tx - Math.round(hw * 0.4), yy + 1, 1, Math.max(1, Math.round(th * 0.5)), A.snowShade);
    }
  }
}

// Waving triangular route flag on a pole planted at (x, topY), flying right.
function routeFlag(ctx: Ctx, x: number, topY: number, w: number, h: number, col: string, colLit: string, colDark: string): void {
  // pole-cap finial
  px(ctx, x - 1, topY - 2, 3, 2, A.gold);
  // flag body with a swallow-tail notch and a lighter top edge
  fillPoly(ctx, [[x + 1, topY], [x + w, topY + Math.round(h * 0.24)], [x + w - 4, topY + Math.round(h * 0.52)], [x + w, topY + Math.round(h * 0.9)], [x + 1, topY + h]], col);
  fillPoly(ctx, [[x + 1, topY], [x + w - 2, topY + Math.round(h * 0.22)], [x + w - 6, topY + Math.round(h * 0.4)], [x + 1, topY + Math.round(h * 0.36)]], colLit);
  px(ctx, x + 2, topY + h - 1, w - 5, 1, colDark);
  px(ctx, x, topY + 1, 2, h - 2, colDark);
}

function drawCairnFlag(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 20, base - 2, 40, 2, "rgba(28,48,74,0.32)");
  blob(ctx, x, base - 1, 18, 2.6, A.snowShade, A.snow, A.snowLit);
  if (v === 0) {
    cairn(ctx, x, base, 24, 26, 3.1, true);
    px(ctx, x - 1, base - 52, 2, 29, "#3f2c25");
    px(ctx, x + 1, base - 52, 1, 28, "#6b4b36");
    routeFlag(ctx, x, base - 52, 18, 11, A.orange, A.orangeLit, A.orangeDark);
  } else if (v === 1) {
    cairn(ctx, x, base, 34, 20, 6.4, true);
    px(ctx, x - 1, base - 62, 2, 29, "#3f2c25");
    px(ctx, x, base - 62, 1, 28, "#6b4b36");
    routeFlag(ctx, x, base - 62, 16, 10, A.coral, A.coralLit, A.coralDark);
    // little amber prayer ribbon tied below
    px(ctx, x + 2, base - 52, 7, 2, A.gold);
    px(ctx, x + 8, base - 50, 4, 2, A.goldLit);
    px(ctx, x + 11, base - 48, 2, 2, A.amber);
  } else if (v === 2) {
    cairn(ctx, x - 11, base, 18, 18, 9.7, true);
    cairn(ctx, x + 8, base, 28, 24, 13.2, true);
    px(ctx, x + 7, base - 58, 2, 31, "#3f2c25");
    px(ctx, x + 8, base - 58, 1, 30, "#6b4b36");
    routeFlag(ctx, x + 7, base - 58, 19, 12, A.orange, A.orangeLit, A.orangeDark);
  } else {
    cairn(ctx, x - 3, base, 26, 32, 17.8, true);
    px(ctx, x - 4, base - 56, 2, 31, "#3f2c25");
    px(ctx, x - 3, base - 56, 1, 30, "#6b4b36");
    routeFlag(ctx, x - 4, base - 56, 20, 12, A.orange, A.orangeLit, A.orangeDark);
    // second short cairn with a coral pennant on the right
    cairn(ctx, x + 17, base, 13, 12, 21.4, true);
    px(ctx, x + 16, base - 30, 2, 18, "#3f2c25");
    fillPoly(ctx, [[x + 18, base - 30], [x + 29, base - 27], [x + 18, base - 23]], A.coral);
    px(ctx, x + 19, base - 29, 6, 1, A.coralLit);
  }
  px(ctx, x - 18, base - 3, 2, 2, A.snowLit);
}

// ---- yellow / black chevron switchback sign -------------------------------

function chevronBoard(ctx: Ctx, cx: number, topY: number, w: number, h: number, dir: number, arrows: number): void {
  const left = cx - Math.round(w / 2);
  const yellow = A.yellow;
  px(ctx, left, topY, w, h, A.ink);
  px(ctx, left, topY, w, 2, yellow);
  px(ctx, left, topY + h - 2, w, 2, yellow);
  px(ctx, left, topY, 2, h, yellow);
  px(ctx, left + w - 2, topY, 2, h, yellow);
  // inner dark bevel
  px(ctx, left + 2, topY + 2, w - 4, 1, "#10151d");
  px(ctx, left + 2, topY + h - 4, w - 4, 1, "#2c3646");
  // bolts
  px(ctx, left + 3, topY + 3, 1, 1, "#6b7688");
  px(ctx, left + w - 4, topY + 3, 1, 1, "#6b7688");
  px(ctx, left + 3, topY + h - 4, 1, 1, "#6b7688");
  px(ctx, left + w - 4, topY + h - 4, 1, 1, "#6b7688");
  // chevrons built from 2px-thick diagonal strokes
  const armX = 4;
  const armY = Math.max(3, Math.floor(h / 2) - 5);
  const midY = topY + Math.floor(h / 2);
  const step = armX * 2 + 4;
  const span = (arrows - 1) * step;
  for (let i = 0; i < arrows; i++) {
    const ax = cx - span / 2 + i * step;
    for (let t = 0; t <= armY; t++) {
      const xr = Math.round(ax + dir * armX * (t / armY));
      const yT = midY - armY + t;
      const yB = midY + armY - t;
      const xl = xr - (dir > 0 ? 2 : 0);
      px(ctx, xl, yT, 3, 1, yellow);
      px(ctx, xl, yB, 3, 1, yellow);
      if (t === armY) px(ctx, xl - 1, midY, 5, 1, yellow);
    }
  }
}

function drawSwitchbackSign(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 14, base - 2, 28, 2, "rgba(28,48,74,0.32)");
  // steel U-channel post
  const postTop = v === 3 ? base - 38 : base - 48;
  px(ctx, x - 2, postTop, 4, base - postTop, A.steelDark);
  px(ctx, x - 2, postTop, 1, base - postTop, "#223247");
  px(ctx, x + 1, postTop, 1, base - postTop, A.steel);
  px(ctx, x + 1, postTop + 2, 1, base - postTop - 4, A.steelHi);
  for (let yy = postTop + 5; yy < base - 3; yy += 6) px(ctx, x - 1, yy, 2, 1, "#223247");
  // base snow mound
  blob(ctx, x, base - 1, 10, 2.6, A.snowShade, A.snow, A.snowLit);

  if (v === 0) {
    chevronBoard(ctx, x, base - 54, 32, 18, -1, 2);
    blob(ctx, x - 5, base - 55, 10, 2.4, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 8, base - 55, 6, 2, A.snowShade, A.snow, A.snowLit);
    px(ctx, x - 3, base - 33, 6, 4, A.ink);
    px(ctx, x - 2, base - 32, 4, 2, A.orange);
    px(ctx, x - 2, base - 32, 2, 1, A.goldLit);
  } else if (v === 1) {
    chevronBoard(ctx, x, base - 56, 34, 16, -1, 3);
    blob(ctx, x - 4, base - 57, 11, 2.2, A.snowShade, A.snow, A.snowLit);
    // STEEP plate under the chevrons
    px(ctx, x - 16, base - 36, 32, 9, "#26364a");
    px(ctx, x - 16, base - 36, 32, 1, A.gold);
    px(ctx, x - 16, base - 28, 32, 1, "#0f1826");
    drawPixelWord(ctx, "STEEP", x, base - 34, 1, "#f4faff", "#0f1826");
  } else if (v === 2) {
    // double chevron stack with a bold "!" beacon plate
    px(ctx, x - 10, base - 66, 20, 12, A.ink);
    px(ctx, x - 10, base - 66, 20, 2, A.coral);
    px(ctx, x - 10, base - 56, 20, 2, A.coral);
    drawPixelWord(ctx, "!", x, base - 64, 2, A.yellow, "#0f1826");
    chevronBoard(ctx, x, base - 51, 26, 14, -1, 2);
    chevronBoard(ctx, x, base - 35, 26, 14, 1, 2);
    blob(ctx, x + 4, base - 52, 8, 2, A.snowShade, A.snow, A.snowLit);
  } else {
    // snow-buried sign, half drifted over
    chevronBoard(ctx, x, base - 49, 32, 18, -1, 2);
    blob(ctx, x - 4, base - 50, 12, 2.8, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 10, base - 50, 6, 2.2, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x - 6, base - 3, 14, 4.5, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 9, base - 3, 11, 3.8, A.snowShade, A.snow, A.snowLit);
    px(ctx, x - 2, base - 30, 3, 3, A.orange);
    px(ctx, x - 1, base - 30, 1, 1, A.goldLit);
  }
}

// ---- snowy boulder cluster ------------------------------------------------

function alpineRock(ctx: Ctx, cx: number, base: number, hw: number, h: number, seed: number, snowy: boolean): void {
  const top = base - h;
  const peak = cx + Math.round((hash(seed) - 0.5) * hw * 0.5);
  fillPoly(
    ctx,
    [
      [cx - hw, base],
      [cx - hw + 1, base - h * 0.55],
      [cx - hw * 0.6, top + h * 0.14],
      [peak - hw * 0.22, top],
      [peak + hw * 0.2, top + 1],
      [cx + hw * 0.6, top + h * 0.36],
      [cx + hw, base - h * 0.2],
      [cx + hw, base],
    ],
    "#30435c",
  );
  // mid right face
  fillPoly(
    ctx,
    [
      [peak, top + 1],
      [peak + hw * 0.2, top + 1],
      [cx + hw * 0.6, top + h * 0.36],
      [cx + hw, base - h * 0.2],
      [cx + hw, base],
      [cx + hw * 0.06, base],
      [peak - hw * 0.06, base - h * 0.52],
    ],
    "#4c6788",
  );
  // lit facet + top highlight
  fillPoly(
    ctx,
    [
      [peak + 1, top + 2],
      [peak + hw * 0.18, top + 2],
      [cx + hw * 0.54, top + h * 0.38],
      [peak + hw * 0.26, base - h * 0.56],
      [peak, base - h * 0.62],
    ],
    A.rockLit,
  );
  fillPoly(
    ctx,
    [
      [peak + 2, top + 2],
      [peak + hw * 0.16, top + 2],
      [cx + hw * 0.44, top + h * 0.34],
      [peak + hw * 0.28, top + h * 0.36],
    ],
    "#9bb8d4",
  );
  // cold base shadow lip
  px(ctx, cx - hw + 1, base - 2, hw * 2 - 2, 2, "#243650");
  // fractures
  line(ctx, peak + 2, top + h * 0.34, peak + hw * 0.22, base - h * 0.28, "#2b3e58", 1);
  line(ctx, cx - hw * 0.45, base - h * 0.34, cx - hw * 0.2, base - h * 0.2, "#2b3e58", 1);
  if (snowy) {
    // snow cap across the summit + a leaning drift on the shaded shoulder
    blob(ctx, cx - hw * 0.28, top + 2, hw * 0.52, Math.max(2, h * 0.13), A.snowShade, A.snow, A.snowLit);
    px(ctx, cx - hw * 0.5, top + 3, 2, Math.max(2, Math.round(h * 0.18)), A.snow);
    px(ctx, cx - hw * 0.46, top + 3 + Math.round(h * 0.18), 1, 2, A.snowShade);
    px(ctx, cx - hw * 0.04, top + 2, 3, Math.max(2, Math.round(h * 0.14)), A.snow);
    blob(ctx, cx - hw * 0.52, base - 3, Math.max(3, hw * 0.32), 2.6, A.snowShade, A.snow, A.snowLit);
  } else {
    px(ctx, Math.round(cx - hw * 0.3), top + 3, 3, 2, A.rockHi);
  }
}

function drawBoulderCluster(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 25, base - 2, 50, 2, "rgba(28,48,74,0.32)");
  blob(ctx, x, base - 1, 22, 2.6, A.snowShade, A.snow, A.snowLit);
  if (v === 0) {
    alpineRock(ctx, x + 2, base, 15, 23, 3.3, true);
    alpineRock(ctx, x - 15, base, 8, 12, 8.1, true);
    blob(ctx, x + 14, base - 3, 8, 3, A.snowShade, A.snow, A.snowLit);
  } else if (v === 1) {
    alpineRock(ctx, x - 10, base, 13, 18, 11.4, true);
    alpineRock(ctx, x + 10, base, 11, 14, 17.9, false);
    alpineRock(ctx, x + 20, base, 6, 8, 21.2, true);
    blob(ctx, x - 16, base - 3, 8, 3, A.snowShade, A.snow, A.snowLit);
  } else if (v === 2) {
    alpineRock(ctx, x - 2, base, 10, 30, 25.7, true);
    alpineRock(ctx, x + 12, base, 8, 14, 29.3, false);
    alpineRock(ctx, x - 14, base, 6, 9, 32.8, true);
    blob(ctx, x + 20, base - 3, 7, 2.6, A.snowShade, A.snow, A.snowLit);
  } else {
    // low snow-capped slabs with an ice chunk wedged between them
    alpineRock(ctx, x - 6, base, 19, 14, 33.8, true);
    alpineRock(ctx, x + 18, base, 8, 10, 37.1, true);
    blob(ctx, x - 18, base - 4, 8, 3.2, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 6, base - 3, 7, 3, A.snowShade, A.snow, A.snowLit);
    px(ctx, x + 4, base - 11, 3, 9, A.ice);
    px(ctx, x + 5, base - 12, 2, 6, A.iceLit);
    px(ctx, x + 5, base - 13, 1, 2, A.icePale);
    px(ctx, x + 6, base - 7, 1, 5, A.iceDeep);
  }
}

// ---- chairlift pylon with hanging chairs ----------------------------------

function liftChair(
  ctx: Ctx,
  cx: number,
  cableY: number,
  body: string,
  bodyLit: string,
  bodyDark: string,
  withRider: boolean,
  riderJacket: string,
): void {
  // grip + hanger arm
  px(ctx, cx - 2, cableY - 1, 5, 2, A.steelDark);
  px(ctx, cx - 2, cableY, 1, 8, A.steelDark);
  px(ctx, cx + 2, cableY, 1, 8, A.steel);
  px(ctx, cx - 3, cableY + 8, 7, 2, A.steel);
  // bench seat with coral / amber shell
  px(ctx, cx - 6, cableY + 10, 12, 2, bodyDark);
  px(ctx, cx - 7, cableY + 12, 12, 2, body);
  px(ctx, cx - 7, cableY + 12, 12, 1, bodyLit);
  px(ctx, cx - 7, cableY + 14, 10, 2, bodyDark);
  px(ctx, cx + 3, cableY + 11, 2, 4, bodyDark);
  // safety bar folded down
  px(ctx, cx - 7, cableY + 10, 1, 6, A.steelDark);
  px(ctx, cx - 7, cableY + 15, 11, 1, A.steelDark);
  px(ctx, cx - 7, cableY + 15, 8, 1, A.steel);
  if (withRider) {
    // tiny bundled rider with helmet and goggles
    px(ctx, cx - 3, cableY + 6, 5, 5, riderJacket);
    px(ctx, cx - 3, cableY + 6, 5, 1, "#ffd0d6");
    px(ctx, cx - 2, cableY + 2, 5, 4, A.gold);
    px(ctx, cx - 2, cableY + 2, 2, 1, A.goldLit);
    px(ctx, cx - 1, cableY + 4, 3, 2, "#243247");
    px(ctx, cx, cableY + 4, 1, 1, "#9fd8f5");
    px(ctx, cx - 2, cableY + 10, 2, 5, "#33455e");
    px(ctx, cx + 1, cableY + 10, 2, 5, "#33455e");
    px(ctx, cx - 3, cableY + 14, 3, 2, "#1d2430");
    px(ctx, cx + 1, cableY + 14, 3, 2, "#1d2430");
  }
}

function drawChairliftPylon(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  const specs = [
    { h: 80, arm: 16, chairL: true, chairR: true, riderL: false, riderR: true, chairColR: 0, chairColL: 1 },
    { h: 90, arm: 20, chairL: true, chairR: true, riderL: true, riderR: false, chairColR: 0, chairColL: 2 },
    { h: 60, arm: 14, chairL: false, chairR: true, riderL: false, riderR: false, chairColR: 0, chairColL: 1 },
    { h: 82, arm: 19, chairL: true, chairR: true, riderL: true, riderR: true, chairColR: 2, chairColL: 0 },
  ] as const;
  const s = specs[v]!;
  const topY = base - s.h;
  const chairCols = [
    { body: "#e0564f", lit: "#f2836a", dark: "#96303a", jacket: A.coral },
    { body: A.amber, lit: A.goldLit, dark: "#96652f", jacket: A.gold },
    { body: "#3f8fc0", lit: "#7bb8dc", dark: "#2b5f86", jacket: A.ice },
  ] as const;
  px(ctx, x - 30, base - 2, 60, 2, "rgba(28,48,74,0.32)");

  // upper cable span passing over the sheave assembly (drawn first so the
  // arm and wheels sit on top of it)
  line(ctx, x - s.arm - 34, topY + 4, x - s.arm, topY + 1, "#2b3d56", 1);
  line(ctx, x + s.arm, topY + 1, x + s.arm + 34, topY + 5, "#2b3d56", 1);
  for (let i = 1; i < 30; i += 4) {
    px(ctx, x - s.arm - 34 + i, topY + 3 - Math.round(i * 0.09), 2, 1, "rgba(230,242,252,0.5)");
    px(ctx, x + s.arm + i, topY + 1 + Math.round(i * 0.12), 2, 1, "rgba(230,242,252,0.5)");
  }
  // chairs hang from the cable just outside the crossarm
  const cableY = (cx: number): number => {
    const dx = Math.abs(cx - x) - s.arm;
    return topY + 1 + Math.max(0, dx) * (dx > 0 ? 0.105 : 0);
  };
  if (s.chairL) {
    const cx = x - s.arm - 17;
    const cc = chairCols[s.chairColL % chairCols.length]!;
    liftChair(ctx, cx, cableY(cx), cc.body, cc.lit, cc.dark, s.riderL, cc.jacket);
  }
  if (s.chairR) {
    const cx = x + s.arm + 16;
    const cc = chairCols[s.chairColR % chairCols.length]!;
    liftChair(ctx, cx, cableY(cx), cc.body, cc.lit, cc.dark, s.riderR, cc.jacket);
  }

  // A-frame lattice tower: two legs converging toward the crossarm
  const legSpread = 10;
  const legTop = topY + 7;
  const legX = (side: number, y: number): number => {
    const t = (base - y) / (base - legTop); // 0 base -> 1 top
    return x + side * (legSpread - t * 6.5);
  };
  for (const side of [-1, 1]) {
    const bx = legX(side, base);
    const tx = legX(side, legTop);
    line(ctx, bx, base, tx, legTop, A.steelDark, 3);
    line(ctx, bx + side, base, tx + side, legTop + 1, A.steelHi, 1);
  }
  // concrete footings
  px(ctx, legX(-1, base) - 5, base - 3, 10, 3, "#566b84");
  px(ctx, legX(-1, base) - 5, base - 3, 10, 1, "#86a0ba");
  px(ctx, legX(1, base) - 5, base - 3, 10, 3, "#566b84");
  px(ctx, legX(1, base) - 5, base - 3, 10, 1, "#86a0ba");
  // X-lattice bracing between the legs
  const rungs = Math.max(3, Math.round(s.h / 17));
  for (let i = 0; i < rungs; i++) {
    const y0 = base - 5 - ((base - 5 - (legTop + 9)) * i) / rungs;
    const y1 = base - 5 - ((base - 5 - (legTop + 9)) * (i + 1)) / rungs;
    const l0 = legX(-1, y0);
    const r0 = legX(1, y0);
    const l1 = legX(-1, y1);
    const r1 = legX(1, y1);
    line(ctx, l0, y0, r1, y1, A.steelDark, 2);
    line(ctx, r0, y0, l1, y1, A.steel, 2);
    line(ctx, l0, y0, r1, y1, A.steelHi, 1);
    px(ctx, l1 - 1, y1 - 1, 3, 2, A.steelDark);
    px(ctx, r1 - 1, y1 - 1, 3, 2, A.steelDark);
  }
  // crossarm + sheave trains
  px(ctx, x - s.arm - 3, topY, s.arm * 2 + 6, 3, A.steelDark);
  px(ctx, x - s.arm - 3, topY, s.arm * 2 + 6, 1, A.steelHi);
  px(ctx, x - 3, topY - 3, 6, 3, A.steel);
  px(ctx, x - 3, topY - 3, 6, 1, A.steelHi);
  for (const side of [-1, 1]) {
    const sx = x + side * s.arm;
    // sheave wheels
    blob(ctx, sx, topY - 1, 3.5, 3.5, A.steelDark, A.steel, A.steelHi);
    px(ctx, sx, topY - 1, 1, 1, "#1d2b3f");
    // grip clamp
    px(ctx, sx - 2, topY + 2, 4, 3, A.steelDark);
    px(ctx, sx - 1, topY + 2, 2, 1, A.gold);
  }
  // snow dusting settled on the crossarm and feet
  blob(ctx, x - 2, topY - 4, 9, 1.8, A.snowShade, A.snow, A.snowLit);
  blob(ctx, x - legSpread - 1, base - 4, 6, 2.2, A.snowShade, A.snow, A.snowLit);
  blob(ctx, x + legSpread, base - 4, 6, 2.2, A.snowShade, A.snow, A.snowLit);
  // warning stripe on the lower left leg
  for (let i = 0; i < 3; i++) px(ctx, legX(-1, base - 10 - i * 4) - 2, base - 11 - i * 4, 4, 2, i % 2 === 0 ? A.orange : A.ink);
}

// ---- stone mountain refuge hut ----------------------------------------------

function stoneWall(
  ctx: Ctx,
  x: number,
  base: number,
  w: number,
  h: number,
  tint: { mid: string; lit: string; dark: string; mortar: string },
): void {
  const left = x - Math.round(w / 2);
  px(ctx, left, base - h, w, h, tint.mid);
  let row = 0;
  for (let yy = base - h; yy < base; yy += 4) {
    px(ctx, left, yy, w, 1, tint.mortar);
    let sx = left - (row % 2 === 0 ? 0 : 4);
    for (let i = 0; sx < left + w; i++) {
      const sw = 5 + Math.floor(hash(yy * 1.37 + i * 5.11 + w) * 4);
      const s0 = Math.max(left, sx);
      const s1 = Math.min(left + w, sx + sw);
      if (s1 - s0 > 2) {
        px(ctx, s0 + 1, yy + 1, s1 - s0 - 2, 1, i % 2 === 0 ? tint.lit : tint.mid);
        if (s1 - s0 > 5) px(ctx, s0 + 2, yy + 2, 2, 1, tint.dark);
        px(ctx, s1 - 1, yy + 1, 1, 3, tint.mortar);
      }
      sx += sw;
    }
    row++;
  }
  px(ctx, left, base - h, w, 1, tint.lit);
}

function drawRefugeHut(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  const roofs = [
    { dark: "#8a2d31", mid: "#c2473f", lit: "#e3675a", trim: A.gold },
    { dark: "#7c2b35", mid: "#b03f47", lit: "#d65d63", trim: A.gold },
    { dark: "#8f3030", mid: "#c94b3d", lit: "#ee6f58", trim: A.ice },
    { dark: "#7f2c35", mid: "#b8434a", lit: "#de686c", trim: A.gold },
  ] as const;
  const roof = roofs[v]!;
  const stoneTint =
    v === 3
      ? { mid: "#c96a38", lit: "#e98d54", dark: "#a4532a", mortar: "#77391c" }
      : { mid: "#566b87", lit: "#7890ad", dark: "#485b74", mortar: "#32455f" };
  const label = ["REFUGE", "HUT", "ALP", "BIVVY"][v]!;
  const wallW = v === 1 ? 28 : v === 2 ? 34 : 36;
  const wallH = 17;
  px(ctx, x - wallW / 2 - 6, base - 2, wallW + 12, 2, "rgba(24,42,68,0.38)");
  // snow skirt at the foot of the walls
  blob(ctx, x, base - 1, wallW / 2 + 5, 2.8, A.snowShade, A.snow, A.snowLit);

  // chimney behind the roof (stone, snow-capped)
  const chX = v === 2 ? x - 14 : x + 8;
  const chTop = base - 46;
  px(ctx, chX, chTop, 6, 13, "#566a84");
  px(ctx, chX, chTop, 2, 13, "#7890ab");
  px(ctx, chX + 4, chTop, 2, 13, "#3c4f69");
  px(ctx, chX - 1, chTop - 1, 8, 2, "#3a4b63");
  px(ctx, chX - 1, chTop - 3, 8, 2, A.snow);
  px(ctx, chX, chTop - 4, 5, 1, "#ffffff");
  px(ctx, chX + 1, chTop + 4, 4, 1, "#3a4b63");
  px(ctx, chX + 1, chTop + 8, 3, 1, "#3a4b63");

  // stone walls
  stoneWall(ctx, x, base, wallW, wallH, stoneTint);

  // timber door with amber transom + iron hinges
  const doorW = 8;
  px(ctx, x - Math.round(doorW / 2) - 1, base - 15, doorW + 2, 12, "#2a2622");
  px(ctx, x - Math.round(doorW / 2), base - 14, doorW, 11, "#5a3d2c");
  px(ctx, x - Math.round(doorW / 2) + 1, base - 14, 1, 11, "#7a563e");
  px(ctx, x - 1, base - 14, 1, 10, "#3a261c");
  px(ctx, x - Math.round(doorW / 2), base - 14, doorW, 2, A.gold);
  px(ctx, x - Math.round(doorW / 2) + 1, base - 14, doorW - 2, 1, A.goldLit);
  px(ctx, x + Math.round(doorW / 2) - 2, base - 9, 1, 1, A.gold);
  px(ctx, x - Math.round(doorW / 2), base - 7, 2, 1, "#2a2622");
  px(ctx, x - Math.round(doorW / 2), base - 4, 2, 1, "#2a2622");

  // amber windows with shutters
  const winTop = base - 14;
  const winLX = x - Math.round(wallW / 2) + 3;
  for (let i = 0; i < (v === 1 || v === 2 ? 1 : 2); i++) {
    const wx = i === 0 ? winLX : x + Math.round(wallW / 2) - 12;
    px(ctx, wx - 1, winTop - 1, 10, 8, "#26364a");
    px(ctx, wx, winTop, 8, 6, A.gold);
    px(ctx, wx + 1, winTop + 1, 3, 2, A.goldLit);
    px(ctx, wx + 4, winTop, 1, 6, "#26364a");
    px(ctx, wx, winTop + 3, 8, 1, "#26364a");
    px(ctx, wx - 2, winTop + 6, 12, 2, "#32455f");
    px(ctx, wx - 2, winTop + 6, 12, 1, "#6f8aa8");
    // glazed icicle under the sill
    px(ctx, wx + 2, winTop + 8, 1, 2, A.iceLit);
    px(ctx, wx + 5, winTop + 8, 1, 3, A.icePale);
  }
  if (v === 1) {
    // small round gable vent / hut badge beside the door
    px(ctx, x + 6, base - 11, 7, 6, "#26364a");
    px(ctx, x + 7, base - 10, 5, 4, A.orange);
    px(ctx, x + 8, base - 9, 3, 2, A.orangeLit);
  }
  if (v === 2) {
    // trail marker plaque beside the door
    px(ctx, x + 7, base - 12, 8, 7, "#26364a");
    px(ctx, x + 7, base - 12, 8, 1, roof.trim);
    px(ctx, x + 8, base - 10, 6, 1, "#f4faff");
    px(ctx, x + 9, base - 8, 4, 1, A.orange);
  }

  // steep roof
  const ridgeHalf = wallW === 28 ? 11 : 13;
  const eaveHalf = wallW / 2 + 7;
  const eaveY = base - 18;
  const ridgeY = base - 37;
  fillPoly(ctx, [[x - eaveHalf, eaveY], [x - ridgeHalf, ridgeY], [x + ridgeHalf, ridgeY], [x + eaveHalf, eaveY]], roof.dark);
  fillPoly(ctx, [[x - eaveHalf + 3, eaveY - 1], [x - ridgeHalf + 1, ridgeY + 1], [x + ridgeHalf - 2, ridgeY + 1], [x + eaveHalf - 6, eaveY - 1]], roof.mid);
  fillPoly(ctx, [[x + 4, ridgeY + 1], [x + ridgeHalf - 2, ridgeY + 1], [x + eaveHalf - 6, eaveY - 1], [x + 7, eaveY - 1]], roof.lit);
  // shingle courses following the roof pitch
  for (let i = 0; i < 5; i++) {
    const t = (i + 1) / 6;
    const yy = Math.round(ridgeY + (eaveY - ridgeY) * t);
    const half = Math.round(ridgeHalf + (eaveHalf - ridgeHalf) * t) - 2;
    for (let sx = -half + 1 + (i % 2) * 3; sx < half - 3; sx += 7) {
      px(ctx, x + sx, yy, 4, 1, i % 2 === 0 ? roof.dark : "rgba(30,10,14,0.24)");
    }
  }
  // thick snow blanket over the upper roof with a ragged lower edge
  const snowDepth = Math.round((eaveY - ridgeY) * 0.46);
  const sY = ridgeY + snowDepth;
  const eL = -ridgeHalf - (eaveHalf - ridgeHalf) * 0.46;
  const eR = ridgeHalf + (eaveHalf - ridgeHalf) * 0.46;
  const zig: Pt[] = [[x - eL, sY + 2]];
  for (let i = 1; i <= 6; i++) {
    const u = i / 7;
    const zx = x - eL + u * (eR - eL);
    const zy = sY + (i % 2 === 0 ? 3 : -3) + Math.round(hash(v * 3.1 + i * 2.7) * 3);
    zig.push([zx, zy]);
  }
  zig.push([x + eR, sY + 2]);
  fillPoly(ctx, [[x - ridgeHalf, ridgeY], [x + ridgeHalf, ridgeY], ...zig], A.snowShade);
  fillPoly(
    ctx,
    [
      [x + 1, ridgeY],
      [x + ridgeHalf, ridgeY],
      [x + eR, sY + 2],
      [x + eR * 0.5, sY + 2],
      [x + eR * 0.28, sY - 2],
      [x + 1, sY + 1],
    ],
    A.snow,
  );
  fillPoly(
    ctx,
    [
      [x + 3, ridgeY],
      [x + ridgeHalf - 2, ridgeY],
      [x + eR * 0.72, sY - 1],
      [x + 5, sY - 2],
    ],
    "#ffffff",
  );
  // rounded snow cornice on the ridge
  blob(ctx, x - 3, ridgeY, 10, 2.2, A.snowShade, A.snow, A.snowLit);
  blob(ctx, x + 9, ridgeY, 5, 1.8, A.snowShade, A.snow, A.snowLit);
  // eave shadow + icicle fringe
  px(ctx, x - eaveHalf + 1, eaveY - 1, eaveHalf * 2 - 2, 2, roof.dark);
  px(ctx, x - eaveHalf + 1, eaveY - 1, eaveHalf * 2 - 2, 1, roof.lit);
  for (let i = 0; i < 8; i++) {
    const ix = x - eaveHalf + 4 + i * Math.floor((eaveHalf * 2 - 8) / 8);
    const il = 2 + Math.floor(hash(v * 7.3 + i * 3.9) * 4);
    px(ctx, ix, eaveY + 1, 1, il, i % 2 === 0 ? A.iceLit : A.icePale);
    px(ctx, ix, eaveY + 1, 1, 1, "#ffffff");
  }

  // name board mounted across the eave
  const wordW = pixelWordWidth(label, 1);
  const bw = wordW + 8;
  px(ctx, x - Math.round(bw / 2), base - 23, bw, 9, "#26364a");
  px(ctx, x - Math.round(bw / 2), base - 23, bw, 2, roof.trim);
  px(ctx, x - Math.round(bw / 2), base - 15, bw, 1, "#0e1826");
  px(ctx, x - Math.round(bw / 2), base - 23, 1, 9, "#0e1826");
  px(ctx, x - Math.round(bw / 2) + bw - 1, base - 23, 1, 9, "#0e1826");
  drawPixelWord(ctx, label, x, base - 21, 1, "#f4faff", "#0e1826");
  px(ctx, x - Math.round(bw / 2) + 2, base - 21, 1, 1, roof.trim);
  px(ctx, x + Math.round(bw / 2) - 3, base - 21, 1, 1, roof.trim);
  blob(ctx, x - Math.round(bw / 2) + 3, base - 24, 5, 1.8, A.snowShade, A.snow, A.snowLit);

  // roof overhang forming a small porch canopy in front of the door?
  // (kept simple) — roof corner posts for the wide hut variant
  if (v === 0) {
    px(ctx, x - wallW / 2 - 4, base - 17, 2, 15, "#4a3629");
    px(ctx, x + wallW / 2 + 2, base - 17, 2, 15, "#4a3629");
  }

  // wood smoke curling up from the chimney (translucent, stable pixels)
  blob(ctx, chX + 3, chTop - 6, 3, 2.5, "rgba(236,244,250,0.3)", "rgba(246,251,255,0.38)");
  blob(ctx, chX + 7, chTop - 13, 4.5, 3.5, "rgba(236,244,250,0.22)", "rgba(246,251,255,0.28)");
  blob(ctx, chX + 12, chTop - 21, 5.5, 4, "rgba(236,244,250,0.14)", "rgba(246,251,255,0.2)");

  // orange route pennant on a little mast beside the roof (variant 2)
  if (v === 2) {
    px(ctx, x - 21, base - 60, 2, 42, "#3f2c25");
    px(ctx, x - 20, base - 60, 1, 41, "#6b4b36");
    routeFlag(ctx, x - 22, base - 60, 15, 9, A.orange, A.orangeLit, A.orangeDark);
  }
  // snow drifts against the foundation
  blob(ctx, x - wallW / 2 - 2, base - 2, 8, 3.2, A.snowShade, A.snow, A.snowLit);
  blob(ctx, x + wallW / 2 + 3, base - 2, 7, 2.8, A.snowShade, A.snow, A.snowLit);
}

// ---- tall orange snow-pole marker --------------------------------------------

function snowPoleShaft(ctx: Ctx, x: number, base: number, h: number, segH = 6): void {
  const segs = Math.floor(h / segH);
  for (let i = 0; i < segs; i++) {
    const y = base - (i + 1) * segH;
    const orange = i % 2 === 0;
    px(ctx, x - 1, y, 3, segH, orange ? A.orange : "#f4faff");
    px(ctx, x - 1, y, 1, segH, orange ? A.orangeDark : A.snowShade);
    px(ctx, x + 1, y, 1, segH, orange ? A.orangeLit : "#ffffff");
  }
  // cap
  px(ctx, x - 2, base - h - 1, 5, 2, A.ink);
  px(ctx, x - 1, base - h - 2, 3, 1, A.gold);
}

function drawSnowPole(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  // snow drift at the foot
  blob(ctx, x, base - 1, 12, 3.2, A.snowShade, A.snow, A.snowLit);
  if (v === 0) {
    const h = 56;
    snowPoleShaft(ctx, x, base, h);
    // long orange streamer
    fillPoly(ctx, [[x + 2, base - h + 2], [x + 18, base - h + 5], [x + 14, base - h + 8], [x + 19, base - h + 11], [x + 2, base - h + 10]], A.orange);
    px(ctx, x + 3, base - h + 3, 10, 2, A.orangeLit);
    px(ctx, x + 3, base - h + 9, 10, 1, A.orangeDark);
  } else if (v === 1) {
    // twin poles linked by a small amber pennant string
    snowPoleShaft(ctx, x - 11, base, 47, 6);
    snowPoleShaft(ctx, x + 10, base, 57, 6);
    const yL = base - 46;
    const yR = base - 56;
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      px(ctx, Math.round(x - 11 + 21 * u), Math.round(yL + (yR - yL) * u + 5 * 4 * u * (1 - u)), 1, 1, "#2b3d56");
    }
    const cols = [A.gold, A.coral, A.ice, A.orange];
    for (let i = 0; i < 4; i++) {
      const u = (i + 0.5) / 4;
      const fx = Math.round(x - 11 + 21 * u);
      const fy = Math.round(yL + (yR - yL) * u + 5 * 4 * u * (1 - u));
      fillPoly(ctx, [[fx - 2, fy], [fx + 2, fy], [fx, fy + 5]], cols[i]!);
      px(ctx, fx - 1, fy, 2, 1, A.snowLit);
    }
  } else if (v === 2) {
    const h = 60;
    snowPoleShaft(ctx, x, base, h, 6);
    // amber storm lantern bolted near the top
    px(ctx, x + 2, base - h + 10, 4, 1, A.ink);
    px(ctx, x + 2, base - h + 13, 6, 8, A.ink);
    px(ctx, x + 3, base - h + 14, 4, 6, A.gold);
    px(ctx, x + 4, base - h + 15, 2, 3, A.goldLit);
    px(ctx, x + 8, base - h + 15, 1, 3, "rgba(246,200,95,0.35)");
    // coral streamer
    fillPoly(ctx, [[x + 2, base - h + 2], [x + 15, base - h + 4], [x + 11, base - h + 7], [x + 16, base - h + 10], [x + 2, base - h + 9]], A.coral);
    px(ctx, x + 3, base - h + 3, 8, 2, A.coralLit);
  } else {
    // patched pole with two ribbon streamers
    const h = 50;
    snowPoleShaft(ctx, x, base, h, 5);
    // repair patch plate
    px(ctx, x - 3, base - 26, 7, 5, A.steelDark);
    px(ctx, x - 2, base - 25, 5, 3, A.steel);
    px(ctx, x - 1, base - 24, 1, 1, "#d7e2ee");
    px(ctx, x + 2, base - 22, 1, 1, "#d7e2ee");
    // icy blue + coral ribbons
    fillPoly(ctx, [[x + 2, base - h + 2], [x + 16, base - h + 6], [x + 11, base - h + 9], [x + 2, base - h + 8]], A.ice);
    px(ctx, x + 3, base - h + 3, 8, 1, A.icePale);
    px(ctx, x + 3, base - h + 7, 8, 1, "#4b9fd0");
    fillPoly(ctx, [[x + 2, base - h + 10], [x + 13, base - h + 13], [x + 9, base - h + 16], [x + 2, base - h + 15]], A.coral);
    px(ctx, x + 3, base - h + 11, 6, 1, A.coralLit);
    // extra little snow mound + wind-scoured shadow
    blob(ctx, x - 9, base - 2, 6, 2.6, A.snowShade, A.snow, A.snowLit);
  }
}

// ---- frozen waterfall / ice spires -------------------------------------------

function iceColumn(ctx: Ctx, cx: number, base: number, h: number, wBase: number, tint = 0): void {
  const top = base - h;
  for (let y = base; y >= top; y--) {
    const t = (base - y) / h;
    const half = Math.max(1, Math.round((wBase / 2) * Math.pow(1 - t, 0.72)));
    px(ctx, cx - half, y, half * 2, 1, tint === 1 ? "#3f93c4" : "#4b9fd0");
    px(ctx, cx - Math.max(1, half - 1), y, Math.max(1, half * 2 - 2), 1, tint === 1 ? "#6fc0e8" : "#79c6ea");
    const litW = Math.max(1, Math.round(half * 0.62));
    px(ctx, cx + half - litW - Math.max(0, 1 - half), y, litW, 1, tint === 1 ? "#bce9fc" : "#b5e5fb");
    if (half >= 3) px(ctx, cx + Math.round(half * 0.25), y, 1, 1, "#f2fcff");
  }
  px(ctx, cx, top, 1, 2, "#f2fcff");
}

function iceGlint(ctx: Ctx, gx: number, gy: number): void {
  px(ctx, gx - 1, gy, 3, 1, "#ffffff");
  px(ctx, gx, gy - 1, 1, 3, "#ffffff");
  px(ctx, gx, gy, 1, 1, A.icePale);
}

function drawIceSpire(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 24, base - 2, 48, 2, "rgba(28,48,74,0.32)");
  blob(ctx, x, base - 1, 22, 3, A.snowShade, A.snow, A.snowLit);
  if (v === 0) {
    iceColumn(ctx, x - 15, base, 12, 6, 1);
    iceColumn(ctx, x - 8, base, 23, 8);
    iceColumn(ctx, x + 1, base, 38, 11);
    iceColumn(ctx, x + 9, base, 27, 8, 1);
    iceColumn(ctx, x + 15, base, 14, 6);
    blob(ctx, x - 1, base - 2, 20, 3, A.snowShade, A.snow, A.snowLit);
    iceGlint(ctx, x + 3, base - 30);
  } else if (v === 1) {
    // frozen waterfall: stepped curtain of ice ribbons with icicle fringe
    const cols = [
      { dx: -12, h: 20, w: 9 },
      { dx: -4, h: 38, w: 10 },
      { dx: 4, h: 44, w: 10 },
      { dx: 12, h: 30, w: 9 },
      { dx: 18, h: 16, w: 7 },
    ];
    for (const c of cols) iceColumn(ctx, x + c.dx, base, c.h, c.w, c.dx % 8 === 0 ? 0 : 1);
    // frozen spill shelf across the middle
    px(ctx, x - 14, base - 15, 30, 3, A.iceLit);
    px(ctx, x - 14, base - 15, 30, 1, A.iceWhite);
    px(ctx, x - 12, base - 12, 25, 1, A.iceDeep);
    for (let i = 0; i < 7; i++) {
      const ix = x - 12 + i * 4;
      px(ctx, ix, base - 11, 1, 2 + (i % 3), A.icePale);
    }
    blob(ctx, x, base - 2, 23, 3.2, A.snowShade, A.snow, A.snowLit);
    iceGlint(ctx, x + 5, base - 34);
    iceGlint(ctx, x - 5, base - 26);
  } else if (v === 2) {
    // tall single ice spire with shards leaning at its foot
    iceColumn(ctx, x - 14, base, 16, 7, 1);
    iceColumn(ctx, x - 7, base, 24, 8);
    iceColumn(ctx, x + 1, base, 48, 12);
    iceColumn(ctx, x + 9, base, 22, 7, 1);
    iceColumn(ctx, x + 15, base, 12, 6);
    blob(ctx, x, base - 2, 21, 3, A.snowShade, A.snow, A.snowLit);
    iceGlint(ctx, x + 4, base - 40);
    iceGlint(ctx, x - 3, base - 34);
  } else {
    // frozen seep: short teal-tinged spires over a little frozen pool
    blob(ctx, x, base - 2, 24, 3.4, A.snowShade, A.snow, A.snowLit);
    px(ctx, x - 18, base - 4, 36, 3, "#7fb5d6");
    px(ctx, x - 15, base - 4, 22, 1, "#d6eefb");
    px(ctx, x - 10, base - 2, 14, 1, "#4b86ac");
    iceColumn(ctx, x - 13, base - 2, 14, 6, 1);
    iceColumn(ctx, x - 6, base - 2, 24, 8);
    iceColumn(ctx, x + 2, base - 2, 32, 9, 0);
    iceColumn(ctx, x + 10, base - 2, 18, 7, 1);
    iceColumn(ctx, x + 16, base - 2, 11, 5);
    iceGlint(ctx, x + 5, base - 25);
  }
}

// ---- prayer flags / route banner poles ---------------------------------------

function bannerPole(ctx: Ctx, px0: number, base: number, h: number, cap: string = A.gold): void {
  px(ctx, px0 - 1, base - h, 3, h, A.wood);
  px(ctx, px0 - 1, base - h, 1, h, A.woodDark);
  px(ctx, px0 + 1, base - h, 1, h, A.woodLit);
  px(ctx, px0 - 2, base - h - 2, 5, 2, cap);
  px(ctx, px0 - 1, base - h - 4, 3, 2, cap);
  px(ctx, px0 - 1, base - h - 4, 1, 2, A.goldLit);
  // rope wraps
  for (let yy = base - h + 6; yy < base - 8; yy += 11) px(ctx, px0 - 1, yy, 3, 1, "#c9b08a");
}

// Pennant garland on a sagging string between (x0,y0) and (x1,y1).
function bunting(
  ctx: Ctx,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  sag: number,
  colors: readonly string[],
  flagW = 8,
  flagH = 8,
): void {
  const steps = Math.max(12, Math.abs(x1 - x0) * 2);
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const sx = Math.round(x0 + (x1 - x0) * u);
    const sy = Math.round(y0 + (y1 - y0) * u + sag * 4 * u * (1 - u));
    px(ctx, sx, sy, 1, 1, "#2b3d56");
  }
  const n = colors.length;
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) / n;
    const fx = Math.round(x0 + (x1 - x0) * u);
    const fy = Math.round(y0 + (y1 - y0) * u + sag * 4 * u * (1 - u));
    const col = colors[i]!;
    const hw = Math.floor(flagW / 2);
    fillPoly(ctx, [[fx - hw, fy], [fx + hw, fy], [fx, fy + flagH]], col);
    // lit left half
    fillPoly(ctx, [[fx - hw + 1, fy + 1], [fx, fy + 1], [fx, fy + flagH - 2]], "rgba(255,255,255,0.34)");
    // shadow edge & knot
    px(ctx, fx + hw - 1, fy, 1, 1, "#22304a");
    px(ctx, fx - 2, fy, 5, 1, col);
    px(ctx, fx, fy + 1, 1, 2, "rgba(20,32,52,0.35)");
  }
}

function drawRouteBanners(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  const cols = [A.coral, A.gold, A.ice, "#f4faff", A.orange, A.gold] as const;
  blob(ctx, x, base - 1, 22, 2.8, A.snowShade, A.snow, A.snowLit);
  if (v === 0) {
    bannerPole(ctx, x - 19, base, 46);
    bannerPole(ctx, x + 20, base, 44, A.coral);
    bunting(ctx, x - 19, base - 44, x + 20, base - 42, 9, cols.slice(0, 5), 9, 9);
    px(ctx, x - 12, base - 24, 2, 2, A.snowLit);
    px(ctx, x + 13, base - 22, 2, 2, A.snowLit);
  } else if (v === 1) {
    // single tall pole with a garland sweeping down to a snow anchor peg
    bannerPole(ctx, x - 9, base, 54, A.ice);
    bunting(ctx, x - 8, base - 51, x + 24, base - 5, 5, cols.slice(0, 4), 8, 8);
    px(ctx, x + 23, base - 9, 3, 9, A.wood);
    px(ctx, x + 22, base - 10, 5, 2, A.steel);
    blob(ctx, x + 16, base - 2, 8, 3, A.snowShade, A.snow, A.snowLit);
  } else if (v === 2) {
    // two poles, two sagging strings of flags
    bannerPole(ctx, x - 21, base, 52, A.gold);
    bannerPole(ctx, x + 21, base, 50, A.coral);
    bunting(ctx, x - 21, base - 50, x + 21, base - 48, 6, cols.slice(0, 5), 8, 8);
    bunting(ctx, x - 21, base - 30, x + 21, base - 28, 7, [A.ice, A.gold, A.coral, A.orange], 8, 7);
  } else {
    // tall gateway poles with dense flags and orange streamers
    bannerPole(ctx, x - 22, base, 58, A.orange);
    bannerPole(ctx, x + 22, base, 58, A.orange);
    bunting(ctx, x - 22, base - 56, x + 22, base - 56, 8, cols.slice(0, 5), 9, 9);
    bunting(ctx, x - 22, base - 38, x + 22, base - 38, 6, [A.coral, A.ice, A.gold], 8, 7);
    // hanging streamers at both poles
    px(ctx, x - 25, base - 48, 1, 12, A.orange);
    px(ctx, x - 26, base - 44, 1, 4, A.orangeLit);
    px(ctx, x + 24, base - 46, 1, 14, A.coral);
    px(ctx, x + 25, base - 42, 1, 5, A.coralLit);
  }
  blob(ctx, x - 20, base - 2, 7, 2.6, A.snowShade, A.snow, A.snowLit);
  blob(ctx, x + 19, base - 2, 8, 2.8, A.snowShade, A.snow, A.snowLit);
}

// ---- snowy bench / overturned sled -------------------------------------------

function snowyBench(ctx: Ctx, x: number, base: number, snow: number): void {
  const w = 20;
  const wood = A.wood;
  const woodLit = A.woodLit;
  const woodDark = "#33241b";
  const iron = A.steelDark;
  // back posts
  const backTop = base - 22;
  px(ctx, x - w + 3, backTop, 3, 22, woodDark);
  px(ctx, x + w - 6, backTop, 3, 22, woodDark);
  px(ctx, x + w - 5, backTop, 1, 22, wood);
  px(ctx, x - w + 2, backTop - 1, 5, 2, wood);
  px(ctx, x + w - 7, backTop - 1, 5, 2, wood);
  px(ctx, x - w + 2, backTop - 1, 5, 1, woodLit);
  px(ctx, x + w - 7, backTop - 1, 5, 1, woodLit);
  // backrest slats
  px(ctx, x - w, base - 22, w * 2, 4, wood);
  px(ctx, x - w, base - 22, w * 2, 1, woodLit);
  px(ctx, x - w, base - 19, w * 2, 1, woodDark);
  for (let i = 4; i < w * 2 - 4; i += 9) px(ctx, x - w + i, base - 22, 1, 4, woodDark);
  px(ctx, x - w, base - 15, w * 2, 4, wood);
  px(ctx, x - w, base - 15, w * 2, 1, woodLit);
  px(ctx, x - w, base - 12, w * 2, 1, woodDark);
  // seat
  px(ctx, x - w - 1, base - 10, w * 2 + 2, 4, wood);
  px(ctx, x - w - 1, base - 10, w * 2 + 2, 1, woodLit);
  px(ctx, x - w - 1, base - 7, w * 2 + 2, 1, woodDark);
  // iron frame + legs
  px(ctx, x - w + 2, base - 6, 3, 6, iron);
  px(ctx, x + w - 5, base - 6, 3, 6, iron);
  px(ctx, x - w + 2, base - 3, w * 2 - 4, 1, iron);
  px(ctx, x - w + 4, base - 6, 1, 6, A.steel);
  px(ctx, x + w - 4, base - 6, 1, 6, A.steel);
  // armrests
  px(ctx, x - w - 2, base - 15, 3, 6, woodDark);
  px(ctx, x + w - 1, base - 15, 3, 6, woodDark);
  px(ctx, x - w - 3, base - 16, 8, 2, wood);
  px(ctx, x + w - 5, base - 16, 8, 2, wood);
  px(ctx, x - w - 3, base - 16, 8, 1, woodLit);
  px(ctx, x + w - 5, base - 16, 8, 1, woodLit);
  // feet with snow
  px(ctx, x - w + 1, base - 2, 6, 2, woodDark);
  px(ctx, x + w - 7, base - 2, 6, 2, woodDark);
  if (snow > 0) {
    // heaped snow along the backrest top
    blob(ctx, x - 7, base - 23, 12 * snow, 2.6, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 10 * snow, base - 23, 9 * snow, 2.2, A.snowShade, A.snow, A.snowLit);
    // snow on the seat
    blob(ctx, x - 3, base - 11, (w - 4) * snow, 2.4, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + w - 9, base - 11, 7 * snow, 2, A.snowShade, A.snow, A.snowLit);
    // icicles under the seat
    px(ctx, x - 12, base - 6, 1, 3, A.icePale);
    px(ctx, x - 3, base - 6, 1, 2, A.iceLit);
    px(ctx, x + 8, base - 6, 1, 4, A.icePale);
    // snow on armrests
    px(ctx, x - w - 2, base - 17, 6, 1, A.snow);
    px(ctx, x + w - 4, base - 17, 6, 1, A.snow);
  }
}

// Toboggan: curved wooden deck on steel runners. `flipped` turns it upside down
// with the runners uppermost.
function toboggan(ctx: Ctx, x: number, base: number, flipped: boolean): void {
  const yFlat = flipped ? base - 9 : base - 5;
  const dirY = flipped ? -1 : 1;
  const point = (u: number): [number, number] => {
    if (u <= 0.68) {
      const t = u / 0.68;
      return [x - 22 + 33 * t, yFlat];
    }
    const v = (u - 0.68) / 0.32;
    const ang = (v * Math.PI) / 2;
    return [x + 11 + 12 * Math.sin(ang), yFlat - dirY * 11 * (1 - Math.cos(ang))];
  };
  // steel runners (below the deck when upright, on top when flipped)
  const runOff = flipped ? -3 : 4;
  for (let i = 0; i <= 70; i++) {
    const [qx, qy] = point(i / 70);
    px(ctx, Math.round(qx), Math.round(qy + dirY * runOff), 2, 1, "#2b3d56");
    if (i % 4 === 0) px(ctx, Math.round(qx), Math.round(qy + dirY * runOff), 1, 1, A.steelHi);
  }
  // curved deck strips
  const deckCols = flipped ? [A.woodLit, A.wood, A.woodDark] : [A.snow, A.orange, A.orangeDark];
  const offs = flipped ? [0, -2, -4] : [0, 2, 4];
  for (let s = 0; s < 3; s++) {
    const oy = offs[s]!;
    for (let i = 0; i <= 70; i++) {
      const [qx, qy] = point(i / 70);
      px(ctx, Math.round(qx), Math.round(qy + oy), 2, 1, deckCols[s]!);
      if (!flipped && s === 1 && i % 13 === 0) px(ctx, Math.round(qx), Math.round(qy + oy), 1, 1, A.orangeLit);
      if (flipped && s === 0 && i % 9 === 0) px(ctx, Math.round(qx), Math.round(qy + oy), 1, 1, "#b98a62");
    }
  }
  // cross braces / struts joining deck to runners
  for (const u of [0.08, 0.3, 0.52, 0.74]) {
    const [qx, qy] = point(u);
    for (let j = 1; j < 4; j++) px(ctx, Math.round(qx), Math.round(qy + dirY * j), 2, 1, A.woodDark);
    px(ctx, Math.round(qx), Math.round(qy + dirY * 3), 2, 1, A.orangeLit);
  }
  // tow rope loop on the curled nose
  const [nx, ny] = point(1);
  px(ctx, Math.round(nx) + 1, Math.round(ny + dirY * 2), 4, 1, A.gold);
  px(ctx, Math.round(nx) + 4, Math.round(ny + dirY * 2), 1, 4, A.gold);
  px(ctx, Math.round(nx) + 2, Math.round(ny + dirY * 5), 3, 1, A.amber);
}

function drawSledBench(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 26, base - 2, 52, 2, "rgba(28,48,74,0.3)");
  blob(ctx, x, base - 1, 23, 2.8, A.snowShade, A.snow, A.snowLit);
  if (v === 0) {
    snowyBench(ctx, x, base, 1);
    blob(ctx, x - 21, base - 2, 7, 3, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 20, base - 2, 7, 3, A.snowShade, A.snow, A.snowLit);
    px(ctx, x + 5, base - 23, 1, 3, A.icePale);
  } else if (v === 1) {
    // toboggan resting on the snow, dusted white
    toboggan(ctx, x - 2, base, false);
    blob(ctx, x - 8, base - 7, 9, 2, A.snow, "#ffffff");
    px(ctx, x - 24, base - 5, 4, 1, A.snow);
    blob(ctx, x - 4, base - 2, 24, 2.6, A.snowShade, A.snow, A.snowLit);
  } else if (v === 2) {
    // overturned toboggan showing its wooden underside and steel runners
    toboggan(ctx, x - 2, base, true);
    // little snow caps on the upturned runners
    blob(ctx, x - 14, base - 9, 8, 1.8, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 6, base - 8, 5, 1.6, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 16, base - 12, 4, 1.8, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x - 2, base - 2, 23, 2.6, A.snowShade, A.snow, A.snowLit);
  } else {
    // snow-buried bench flying a coral route pennant
    snowyBench(ctx, x, base, 1.15);
    px(ctx, x + 16, base - 44, 2, 24, A.woodDark);
    px(ctx, x + 17, base - 44, 1, 24, A.wood);
    routeFlag(ctx, x + 16, base - 44, 14, 9, A.coral, A.coralLit, A.coralDark);
    blob(ctx, x - 20, base - 3, 10, 4.2, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 19, base - 3, 9, 3.8, A.snowShade, A.snow, A.snowLit);
  }
}

// ---- SUMMIT marker sign -------------------------------------------------------

function summitBoard(ctx: Ctx, cx: number, topY: number, w: number, h: number, arrowDir = 0): void {
  const left = cx - Math.round(w / 2);
  if (arrowDir !== 0) {
    // arrow-tipped board pointing along arrowDir
    const bx = arrowDir > 0 ? left : left + w;
    fillPoly(ctx, [[bx, topY], [bx + arrowDir * 8, topY + h / 2], [bx, topY + h]], "#22344e");
    line(ctx, bx, topY + 1, bx + arrowDir * 6, topY + h / 2 - 1, A.gold, 1);
    line(ctx, bx + arrowDir * 6, topY + h / 2 + 1, bx, topY + h - 2, A.gold, 1);
  }
  px(ctx, left, topY, w, h, "#22344e");
  px(ctx, left, topY, w, 2, A.gold);
  px(ctx, left, topY + h - 2, w, 2, A.gold);
  px(ctx, left, topY, 2, h, A.gold);
  px(ctx, left + w - 2, topY, 2, h, A.gold);
  px(ctx, left + 2, topY + 2, w - 4, 1, "#16263c");
  px(ctx, left + 2, topY + h - 3, w - 4, 1, "#16263c");
  px(ctx, left + 3, topY + 3, 1, 1, A.goldLit);
  px(ctx, left + w - 4, topY + 3, 1, 1, A.goldLit);
  drawPixelWord(ctx, "SUMMIT", cx, topY + Math.floor((h - 5) / 2), 1, "#f4faff", "#0f1c30");
}

function drawSummitSign(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 26, base - 2, 52, 2, "rgba(28,48,74,0.32)");
  blob(ctx, x, base - 1, 22, 3, A.snowShade, A.snow, A.snowLit);
  if (v === 0) {
    // timber post, broad SUMMIT board, snow-laden top and a coral pennant
    px(ctx, x - 2, base - 46, 4, 46, A.wood);
    px(ctx, x - 2, base - 46, 1, 46, A.woodDark);
    px(ctx, x + 1, base - 46, 1, 46, A.woodLit);
    px(ctx, x - 5, base - 4, 10, 4, "#5a6d86");
    px(ctx, x - 5, base - 4, 10, 1, "#8ea6c2");
    px(ctx, x - 9, base - 27, 18, 6, "#26364a");
    px(ctx, x - 9, base - 27, 18, 1, A.ice);
    px(ctx, x - 5, base - 25, 10, 2, A.orange);
    px(ctx, x - 2, base - 24, 4, 1, A.orangeLit);
    summitBoard(ctx, x, base - 57, 42, 11);
    blob(ctx, x - 8, base - 58, 12, 2.4, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 9, base - 58, 8, 2.2, A.snowShade, A.snow, A.snowLit);
    px(ctx, x + 2, base - 63, 2, 6, A.woodDark);
    routeFlag(ctx, x + 1, base - 63, 13, 8, A.coral, A.coralLit, A.coralDark);
    blob(ctx, x - 20, base - 2, 9, 3.4, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 20, base - 2, 8, 3, A.snowShade, A.snow, A.snowLit);
  } else if (v === 1) {
    // stone summit cairn/pillar with a bolted metal plate and route flag
    cairn(ctx, x, base, 22, 30, 41.7, true);
    px(ctx, x - 1, base - 46, 2, 24, "#3f2c25");
    px(ctx, x, base - 46, 1, 23, "#6b4b36");
    routeFlag(ctx, x - 1, base - 46, 15, 9, A.orange, A.orangeLit, A.orangeDark);
    px(ctx, x - 10, base - 39, 20, 4, "#3a4b63");
    px(ctx, x - 10, base - 39, 20, 1, "#86a3c2");
    px(ctx, x - 8, base - 37, 16, 1, "#223247");
    // engraved bolt heads
    px(ctx, x - 8, base - 38, 1, 1, A.steelHi);
    px(ctx, x + 7, base - 38, 1, 1, A.steelHi);
    summitBoard(ctx, x, base - 58, 42, 11);
    blob(ctx, x - 9, base - 59, 12, 2.2, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 8, base - 59, 8, 2, A.snowShade, A.snow, A.snowLit);
  } else if (v === 2) {
    // tall trail sign with an arrow-tipped SUMMIT board and a TOP plate
    px(ctx, x - 2, base - 53, 4, 53, A.wood);
    px(ctx, x - 2, base - 53, 1, 53, A.woodDark);
    px(ctx, x + 1, base - 53, 1, 53, A.woodLit);
    px(ctx, x - 4, base - 4, 8, 4, "#5a6d86");
    px(ctx, x - 4, base - 4, 8, 1, "#8ea6c2");
    summitBoard(ctx, x - 4, base - 66, 42, 11, 1);
    blob(ctx, x - 12, base - 67, 12, 2.4, A.snowShade, A.snow, A.snowLit);
    // small amber plate below
    px(ctx, x - 11, base - 50, 22, 9, "#26364a");
    px(ctx, x - 11, base - 50, 22, 1, A.gold);
    px(ctx, x - 11, base - 42, 22, 1, "#0f1826");
    drawPixelWord(ctx, "TOP", x, base - 48, 1, A.goldLit, "#0f1826");
    px(ctx, x - 21, base - 2, 9, 3, A.snowShade);
  } else {
    // summit cross post wrapped in a coral ribbon with a snow-laden board
    px(ctx, x - 2, base - 50, 4, 50, A.wood);
    px(ctx, x - 2, base - 50, 1, 50, A.woodDark);
    px(ctx, x + 1, base - 50, 1, 50, A.woodLit);
    px(ctx, x - 6, base - 4, 12, 4, "#5a6d86");
    px(ctx, x - 6, base - 4, 12, 1, "#8ea6c2");
    summitBoard(ctx, x, base - 64, 42, 11);
    // amber finial orb
    px(ctx, x - 1, base - 71, 3, 5, A.gold);
    px(ctx, x - 2, base - 70, 5, 3, A.gold);
    px(ctx, x, base - 70, 1, 1, "#fff6d0");
    blob(ctx, x - 9, base - 65, 11, 2.2, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 9, base - 65, 8, 2, A.snowShade, A.snow, A.snowLit);
    // coral ribbon wrapping the post
    px(ctx, x - 3, base - 44, 7, 3, A.coral);
    px(ctx, x - 3, base - 44, 7, 1, A.coralLit);
    px(ctx, x + 4, base - 43, 5, 2, A.coral);
    px(ctx, x + 8, base - 45, 4, 2, A.coralLit);
    px(ctx, x - 4, base - 36, 7, 2, A.coralDark);
    blob(ctx, x - 19, base - 2, 9, 3.2, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 19, base - 2, 9, 3.2, A.snowShade, A.snow, A.snowLit);
  }
}

// ---- avalanche / snow fence ----------------------------------------------------

function drawAvalancheFence(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 28, base - 2, 56, 2, "rgba(28,48,74,0.3)");
  const post = (px0: number, h: number, w = 3): void => {
    px(ctx, px0, base - h, w, h, A.woodDark);
    px(ctx, px0 + 1, base - h, Math.max(1, w - 2), h, A.wood);
    px(ctx, px0 + w - 1, base - h, 1, h, A.woodLit);
    px(ctx, px0 + Math.max(0, Math.floor(w / 2) - 1), base - h - 1, Math.max(2, w - 2), 1, A.snow);
  };
  // slat row helper: slats leaning slightly like a snow fence
  const slats = (left: number, right: number, topY: number, count: number, gap: number, tilt: number, skipAfter = 99): void => {
    for (let row = 0; row < count; row++) {
      const y0 = topY + row * gap;
      for (let sx = left; sx < right; sx += 9) {
        if (sx > skipAfter) continue;
        const x0 = sx;
        const x1 = Math.min(right, sx + 8);
        fillPoly(ctx, [[x0, y0 + tilt], [x1, y0], [x1, y0 + 3], [x0, y0 + 4 + tilt]], row % 2 === 0 ? "#7a5a40" : "#69503a");
        px(ctx, x0, y0 + tilt, Math.max(1, x1 - x0 - 1), 1, "#a98864");
        px(ctx, x0 + (x1 - x0) - 2, y0, 2, 2, A.snowShade);
      }
    }
  };
  if (v === 0) {
    // five-post snow fence with four rows of slats and orange tips
    const topY = base - 27;
    slats(x - 24, x + 24, topY, 4, 6, 1);
    for (const px0 of [-25, -13, -1, 11, 22]) {
      post(px0, 27, 3);
      px(ctx, px0, base - 30, 3, 3, A.orange);
      px(ctx, px0 + 1, base - 30, 1, 1, A.orangeLit);
    }
    blob(ctx, x - 18, base - 2, 12, 3.6, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 12, base - 2, 13, 3, A.snowShade, A.snow, A.snowLit);
  } else if (v === 1) {
    // taller, narrower fence with three posts and heaviest snow load
    const topY = base - 32;
    slats(x - 20, x + 20, topY, 5, 6, 1);
    for (const px0 of [-21, -1, 18]) {
      post(px0, 32, 4);
      px(ctx, px0, base - 36, 4, 4, A.orange);
      px(ctx, px0 + 1, base - 36, 2, 1, A.orangeLit);
    }
    blob(ctx, x - 6, topY - 2, 15, 2.8, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 12, topY - 2, 9, 2.4, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x, base - 2, 24, 4, A.snowShade, A.snow, A.snowLit);
    px(ctx, x - 23, base - 14, 1, 4, A.icePale);
    px(ctx, x + 6, base - 10, 1, 3, A.iceLit);
  } else if (v === 2) {
    // braced fence with diagonal stay poles (alpine wind fence)
    const topY = base - 25;
    slats(x - 20, x + 20, topY, 4, 6, 1);
    for (const px0 of [-21, 18]) post(px0, 26, 4);
    // diagonal stay struts leaning back to the right
    line(ctx, x - 19, base - 20, x - 34, base - 3, A.woodDark, 3);
    line(ctx, x - 19, base - 20, x - 34, base - 3, A.wood, 2);
    line(ctx, x - 19, base - 20, x - 34, base - 3, A.woodLit, 1);
    line(ctx, x + 20, base - 20, x + 6, base - 3, A.woodDark, 3);
    line(ctx, x + 20, base - 20, x + 6, base - 3, A.wood, 2);
    // amber marker flags
    px(ctx, x - 22, base - 35, 2, 9, A.woodDark);
    fillPoly(ctx, [[x - 24, base - 35], [x - 14, base - 33], [x - 24, base - 30]], A.orange);
    px(ctx, x - 23, base - 34, 5, 1, A.orangeLit);
    blob(ctx, x - 2, base - 2, 16, 3.4, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 26, base - 2, 8, 3, A.snowShade, A.snow, A.snowLit);
  } else {
    // low half-buried fence with a broken slat section
    const topY = base - 21;
    slats(x - 24, x + 24, topY, 3, 6, 1, x + 5);
    // broken gap slats drooping
    fillPoly(ctx, [[x + 12, topY + 2], [x + 22, topY + 8], [x + 21, topY + 11], [x + 10, topY + 5]], "#7a5a40");
    px(ctx, x + 12, topY + 2, 8, 1, "#a98864");
    for (const px0 of [-25, -6, 14, 23]) post(px0, 22, 3);
    px(ctx, x - 25, base - 24, 3, 2, A.orange);
    px(ctx, x + 23, base - 24, 3, 2, A.orange);
    blob(ctx, x - 14, base - 3, 18, 5, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 16, base - 3, 13, 4.4, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x - 3, topY - 1, 12, 2.4, A.snowShade, A.snow, A.snowLit);
  }
}

// ---- snow-dusted boardwalk ------------------------------------------------------

function drawSnowBoardwalk(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  const raised = v === 1 ? 11 : v === 2 ? 5 : v === 3 ? 7 : 6;
  const deckY = base - raised;
  px(ctx, x - 31, base - 2, 62, 2, "rgba(28,48,74,0.32)");
  // snow shadow under the raised walkway
  blob(ctx, x, base - 2, 29, 3, A.snowShade, A.snow, A.snowLit);

  // sleepers (cross beams poking out beneath the deck)
  for (const sx of [-21, 0, 21]) {
    px(ctx, x + sx - 4, deckY, 8, raised, A.woodDark);
    px(ctx, x + sx - 4, deckY, 8, 1, A.wood);
    px(ctx, x + sx + 2, deckY, 2, raised, A.wood);
    px(ctx, x + sx - 4, base - 3, 8, 3, A.snow);
    px(ctx, x + sx - 3, base - 3, 6, 1, "#ffffff");
  }
  if (raised >= 7) {
    // diagonal braces from the sleepers down into the snow
    for (const dir of [-1, 1]) {
      line(ctx, x + dir * 21, deckY + 3, x + dir * 6, base - 3, A.woodDark, 3);
      line(ctx, x + dir * 21, deckY + 3, x + dir * 6, base - 3, A.wood, 2);
      line(ctx, x + dir * 21, deckY + 3, x + dir * 6, base - 3, A.woodLit, 1);
    }
  }
  // longitudinal stringer under the planks
  px(ctx, x - 26, deckY - 1, 52, 2, A.woodDark);
  px(ctx, x - 25, deckY - 1, 50, 1, A.wood);
  // deck planks with dark gaps between them (seen edge-on)
  for (let i = 0; i < 9; i++) {
    const pxx = x - 26 + i * 6;
    const sag = Math.round(Math.sin(i * 1.1 + v * 2.3) * 0.7);
    const topY = deckY - 5 + sag;
    const snowyPlank = hash(i * 3.7 + v * 1.9) > 0.4;
    px(ctx, pxx, topY, 5, 4, i % 2 === 0 ? A.woodLit : A.wood);
    px(ctx, pxx, topY, 5, 1, snowyPlank ? A.snow : "#c79a72");
    px(ctx, pxx, topY + 3, 5, 1, "#4a3324");
    px(ctx, pxx + 2, topY + 1, 1, 2, "#7a5a40");
    if (hash(i * 5.1 + 2.2) > 0.55) px(ctx, pxx, topY, 2, 1, "#ffffff");
    if (hash(i * 7.3 + 4.1) > 0.5) px(ctx, pxx + 4, topY + 1, 1, 1, A.woodDark);
  }
  // curled snow lips at both ends
  blob(ctx, x - 27, deckY - 4, 6, 2.6, A.snowShade, A.snow, A.snowLit);
  blob(ctx, x + 27, deckY - 4, 6, 2.6, A.snowShade, A.snow, A.snowLit);

  if (v === 1) {
    // amber route reflectors bolted to the outer sleepers
    px(ctx, x - 28, deckY + 2, 4, 5, A.ink);
    px(ctx, x - 27, deckY + 3, 2, 3, A.gold);
    px(ctx, x - 27, deckY + 3, 1, 1, A.goldLit);
    px(ctx, x + 24, deckY + 2, 4, 5, A.ink);
    px(ctx, x + 25, deckY + 3, 2, 3, A.gold);
    px(ctx, x + 25, deckY + 3, 1, 1, A.goldLit);
  } else if (v === 2) {
    // drifted-in walkway with an orange snow stake at the right end
    blob(ctx, x - 3, deckY - 4, 13, 2.8, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x + 18, deckY - 4, 7, 2.4, A.snowShade, A.snow, A.snowLit);
    blob(ctx, x - 16, base - 3, 11, 3.8, A.snowShade, A.snow, A.snowLit);
    px(ctx, x + 29, base - 22, 2, 20, A.orange);
    px(ctx, x + 29, base - 22, 1, 20, A.orangeLit);
    px(ctx, x + 30, base - 22, 1, 20, A.orangeDark);
    px(ctx, x + 28, base - 24, 4, 2, A.gold);
    px(ctx, x + 28, base - 13, 4, 2, "#f4faff");
    blob(ctx, x + 29, base - 2, 5, 2.6, A.snowShade, A.snow, A.snowLit);
  } else if (v === 3) {
    // rope handrail along the left half of the walkway
    for (const px0 of [-22, -2]) {
      px(ctx, x + px0 - 1, deckY - 19, 3, 15, A.wood);
      px(ctx, x + px0 - 1, deckY - 19, 1, 15, A.woodDark);
      px(ctx, x + px0 + 1, deckY - 19, 1, 15, A.woodLit);
      px(ctx, x + px0 - 2, deckY - 20, 5, 2, A.snow);
      px(ctx, x + px0 - 2, deckY - 20, 5, 1, "#ffffff");
    }
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      const rx = Math.round(x - 22 + 20 * u);
      const ry = Math.round(deckY - 15 + 3 * 4 * u * (1 - u));
      px(ctx, rx, ry, 1, 1, A.amber);
      if (i % 5 === 0) px(ctx, rx, ry - 1, 1, 1, A.goldLit);
    }
  }
  blob(ctx, x - 29, base - 2, 8, 3.2, A.snowShade, A.snow, A.snowLit);
  blob(ctx, x + 29, base - 2, 8, 3.2, A.snowShade, A.snow, A.snowLit);
}

// ---- element catalog ---------------------------------------------------------

const ELEMENTS: readonly BiomeElement[] = [
  {
    id: "cairn_flag",
    // zone weights: trailhead, switchbacks, snowfield, summit push, summit
    weights: [2, 3, 3, 4, 3],
    draw: (ctx, x, base, variant) => drawCairnFlag(ctx, x, base, variant),
  },
  {
    id: "snow_pine",
    weights: [4, 3, 2, 1, 1],
    draw: (ctx, x, base, variant) => drawSnowPine(ctx, x, base, variant),
  },
  {
    id: "switchback_sign",
    weights: [2, 2, 2, 1, 1],
    draw: (ctx, x, base, variant) => drawSwitchbackSign(ctx, x, base, variant),
  },
  {
    id: "boulder_cluster",
    weights: [3, 3, 2, 3, 1],
    draw: (ctx, x, base, variant) => drawBoulderCluster(ctx, x, base, variant),
  },
  {
    id: "chairlift_pylon",
    weights: [3, 2, 1, 1, 0],
    draw: (ctx, x, base, variant) => drawChairliftPylon(ctx, x, base, variant),
  },
  {
    id: "refuge_hut",
    weights: [2, 1, 2, 2, 2],
    draw: (ctx, x, base, variant) => drawRefugeHut(ctx, x, base, variant),
  },
  {
    id: "snow_pole",
    weights: [2, 3, 3, 4, 3],
    draw: (ctx, x, base, variant) => drawSnowPole(ctx, x, base, variant),
  },
  {
    id: "ice_spire",
    weights: [1, 2, 3, 2, 2],
    draw: (ctx, x, base, variant) => drawIceSpire(ctx, x, base, variant),
  },
  {
    id: "route_banners",
    weights: [2, 2, 2, 2, 2],
    draw: (ctx, x, base, variant) => drawRouteBanners(ctx, x, base, variant),
  },
  {
    id: "sled_bench",
    weights: [2, 1, 1, 1, 2],
    draw: (ctx, x, base, variant) => drawSledBench(ctx, x, base, variant),
  },
  {
    id: "summit_sign",
    weights: [0, 0, 1, 2, 4],
    draw: (ctx, x, base, variant) => drawSummitSign(ctx, x, base, variant),
  },
  {
    id: "avalanche_fence",
    weights: [1, 2, 3, 2, 1],
    draw: (ctx, x, base, variant) => drawAvalancheFence(ctx, x, base, variant),
  },
  {
    id: "snow_boardwalk",
    weights: [2, 1, 1, 1, 1],
    draw: (ctx, x, base, variant) => drawSnowBoardwalk(ctx, x, base, variant),
  },
];

// ---- roadside verge tufts ------------------------------------------------------

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  const v = wrapMod(variant, 4);
  if (v === 0) {
    // snow tuft
    px(ctx, x, topY - 2, 5, 2, A.snow);
    px(ctx, x + 1, topY - 3, 3, 1, "#ffffff");
    px(ctx, x + 4, topY - 1, 2, 1, A.snowShade);
    px(ctx, x, topY - 1, 2, 1, A.snowShade);
  } else if (v === 1) {
    // frosted grass blades
    px(ctx, x, topY - 3, 1, 3, "#8fb0c8");
    px(ctx, x + 1, topY - 2, 1, 2, "#b9d4ea");
    px(ctx, x + 2, topY - 3, 1, 3, "#d6e6f2");
    px(ctx, x + 1, topY - 1, 3, 1, A.snow);
    px(ctx, x + 3, topY - 2, 1, 2, A.snowLit);
  } else if (v === 2) {
    // little snow-capped rock
    px(ctx, x, topY - 2, 5, 2, "#4a6382");
    px(ctx, x + 1, topY - 3, 3, 1, A.snowLit);
    px(ctx, x + 3, topY - 2, 2, 1, "#7d99b8");
    px(ctx, x, topY - 1, 1, 1, "#2c3e55");
  } else {
    // orange route-marker wand in a snow lump
    px(ctx, x, topY - 5, 1, 5, A.orange);
    px(ctx, x, topY - 6, 1, 1, A.gold);
    px(ctx, x, topY - 4, 1, 1, A.orangeLit);
    px(ctx, x - 1, topY - 2, 3, 1, A.snow);
    px(ctx, x - 2, topY - 1, 5, 1, A.snowLit);
    px(ctx, x + 2, topY - 1, 2, 1, A.snowShade);
  }
}

// ---- biome -----------------------------------------------------------------------

export const ALPINE_BIOME: Biome = {
  id: "alpine",
  name: "High Alpine",
  sky: ["#1f4f86", "#2c68a3", "#4589bd", "#6faad0", "#a3c9e0", "#dcebf3"],
  sun: "#f4fbff",
  sunX: 322,
  sunY: 20,
  sunR: 9,
  stars: false,
  far1: "#8fb0cf",
  far2: "#263a55",
  sea: "#7fb5d6",
  seaHi: "#e8f6ff",
  groundTop: "#f2f8fc",
  groundBody: "#263a55",
  groundEdge: "#b9d4ea",
  pathDot: "#f6c85f",
  verge: "#22344e",
  accent: "#7dd3fc",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(244, 250, 255, 0.66)",
  stampArt: [
    "...o....",
    "..ooo...",
    "...w....",
    "..www...",
    "..wsw...",
    ".sswss..",
    "ssswsss.",
    "........",
  ],
  stampColors: { o: "#fb923c", w: "#f4faff", s: "#6f8fb3" },
  propSpacing: 225,
  elements: ELEMENTS,
  drawFar,
  drawVerge,
};
