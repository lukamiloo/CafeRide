import { px, line, hash, wrapMod } from "../../pixel";
import type { Ctx } from "../../types";
import { A, Pt, fillPoly, blob } from "./shared";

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

export function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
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
