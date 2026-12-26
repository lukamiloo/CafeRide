// Redwood Forest roadside catalog. Forest wildlife (deer, spotted owl,
// squirrel, pileated woodpecker, butterflies) and drifting autumn leaves
// receive `t` via `animTime(anim)`; t = 0 is the static rest pose for
// previews and reduced-motion riders.
import { animTime, drawPixelWord, pixelWordWidth } from "../kit";
import { px, line, hash, pixelCircle, wrapMod } from "../../pixel";
import type { Ctx, BiomeElement } from "../../types";
import { F, CEDAR_PAL, fillPoly, blob, fernFrond } from "./shared";

// ---- foliage helpers for props ---------------------------------------------

// A tall redwood crown: heavily overlapping clumps guarantee one connected
// silhouette from the apex to the boughs that wrap the trunk.
function redwoodCrown(
  ctx: Ctx,
  cx: number,
  apexY: number,
  half: number,
  seed: number,
  golden: boolean,
): void {
  const h = Math.round(half * 2.1);
  const cy = apexY + Math.round(h * 0.6);
  const clumps: readonly [number, number, number, number][] = [
    [0, -0.34, 0.42, 0.26],
    [-0.5, -0.06, 0.46, 0.3],
    [0.5, -0.08, 0.46, 0.28],
    [-0.34, 0.26, 0.5, 0.28],
    [0.36, 0.24, 0.5, 0.28],
    [0, 0.04, 0.56, 0.32],
    [-0.1, 0.44, 0.3, 0.2],
  ];
  // Deep silhouette mass.
  for (const [ox, oy, rx, ry] of clumps) {
    blob(ctx, cx + ox * half, cy + oy * h, Math.max(3, rx * half), Math.max(3, ry * h), F.deep, "");
  }
  // Mid bodies.
  for (let i = 0; i < clumps.length; i++) {
    const [ox, oy, rx, ry] = clumps[i]!;
    blob(
      ctx,
      cx + ox * half + 1,
      cy + oy * h - 1,
      Math.max(2.5, rx * half - 2),
      Math.max(2, ry * h - 1.5),
      F.dark,
      F.mid,
    );
  }
  // Leafy lit crowns, nudged toward the sun.
  for (let i = 0; i < clumps.length - 1; i++) {
    const [ox, oy, rx, ry] = clumps[i]!;
    blob(
      ctx,
      cx + ox * half + rx * half * 0.2,
      cy + oy * h - ry * h * 0.28,
      Math.max(2, rx * half * 0.56),
      Math.max(1.5, ry * h * 0.56),
      F.mid,
      F.leaf,
      F.light,
    );
  }
  // Sun-kissed leaf sparks on the right shoulder + amber glints on old trees.
  const flecks = Math.round(half * 0.9);
  for (let i = 0; i < flecks; i++) {
    const r1 = hash(seed + i * 2.17);
    const r2 = hash(seed + i * 5.63 + 1.9);
    const r3 = hash(seed + i * 9.31 + 4.2);
    const sx = cx + Math.round((0.02 + r1 * 0.95) * half * 0.95 + (r2 - 0.5) * 5);
    const sy = cy + Math.round((r2 * 1.05 - 0.6) * h * 0.72);
    const col = r3 > 0.62 ? (golden && r3 > 0.78 ? F.gold : F.sun) : F.lime;
    px(ctx, sx, sy, 1, 1, col);
    if (r3 > 0.8) px(ctx, sx + 1, sy + 1, 1, 1, F.light);
  }
  // Deep leaf notches for texture inside the silhouette.
  const notches = Math.round(half * 0.7);
  for (let i = 0; i < notches; i++) {
    const r1 = hash(seed + 41 + i * 3.19);
    const r2 = hash(seed + 43 + i * 7.77);
    const sx = cx + Math.round((r1 - 0.55) * half * 1.35);
    const sy = cy + Math.round((r2 - 0.5) * h * 0.8);
    px(ctx, sx, sy, 2, 1, F.deep);
  }
}

// Redwood trunk body, root flare, bark texture, knots, shelf moss.
function redwoodTrunk(
  ctx: Ctx,
  cx: number,
  base: number,
  h: number,
  wBase: number,
  wTop: number,
  seed: number,
  moss: number,
): void {
  const halfBase = wBase / 2;
  const halfTop = wTop / 2;
  const yTop = base - h;
  const flareH = Math.max(9, Math.round(wBase * 0.5));
  const extraAt = (i: number): number => {
    const t = i / (flareH - 1);
    return Math.round((1 - t) * (1 - t) * (wBase * 0.42 + 4));
  };
  // Flared buttress roots.
  for (let i = 0; i < flareH; i++) {
    const half = Math.round(halfBase + extraAt(i));
    const y = base - flareH + i;
    px(ctx, cx - half, y, half * 2, 1, F.bark);
    px(ctx, cx - half, y, Math.max(3, Math.round(half * 0.36)), 1, F.barkDark);
    px(ctx, cx - half + Math.round(half * 0.64), y, half - Math.round(half * 0.64), 1, F.barkLit);
    px(ctx, cx + half - 2, y, 2, 1, F.barkHi);
  }
  const rootHalf = Math.round(halfBase + wBase * 0.42 + 4);
  px(ctx, cx - rootHalf - 5, base - 2, 7, 2, F.barkDark);
  px(ctx, cx - rootHalf - 3, base - 1, 5, 1, F.barkDeep);
  px(ctx, cx + rootHalf - 2, base - 2, 7, 2, F.barkLit);
  px(ctx, cx + rootHalf + 2, base - 2, 3, 1, F.barkHi);
  // Main bole.
  const yBot = base - flareH + 1;
  const span = yBot - yTop;
  for (let y = yBot; y > yTop; y--) {
    const t = (yBot - y) / span;
    const half = Math.round(halfBase * (1 - t) + halfTop * t);
    px(ctx, cx - half, y, half * 2, 1, F.bark);
    const shadeW = Math.max(2, Math.round(half * 0.34));
    px(ctx, cx - half, y, shadeW, 1, F.barkDark);
    px(ctx, cx + half - shadeW, y, shadeW, 1, F.barkLit);
    px(ctx, cx + half - 1, y, 1, 1, F.barkHi);
  }
  // Jagged vertical furrows.
  const furrows = Math.max(6, Math.round(wBase * 0.9));
  for (let i = 0; i < furrows; i++) {
    const r1 = hash(seed + i * 3.71);
    const r2 = hash(seed + i * 7.13 + 2.4);
    const r3 = hash(seed + i * 1.93 + 5.8);
    const t = 0.05 + r1 * 0.88;
    const y = Math.round(yBot - t * span);
    const half = Math.max(3, Math.round(halfBase * (1 - t) + halfTop * t));
    const ox = Math.round((r2 * 2 - 1) * (half - 2));
    const len = 5 + Math.floor(r3 * 11);
    const col = ox < 0 ? F.barkDeep : r3 > 0.45 ? F.barkLit : F.barkDark;
    for (let j = 0; j < len; j++) {
      const yy = y - j;
      if (yy <= yTop) break;
      const jx = ox + Math.round(Math.sin((seed + i + j) * 0.9) * 0.9);
      px(ctx, cx + Math.max(-half + 1, Math.min(half - 2, jx)), yy, 1, 1, col);
      if (r3 > 0.6 && j % 3 === 0 && jx + 1 < half - 1) px(ctx, cx + jx + 1, yy, 1, 1, F.barkLit);
    }
  }
  // Knots with a dark hollow heart.
  const knots = 2 + Math.floor(hash(seed + 13.7) * 2);
  for (let i = 0; i < knots; i++) {
    const r1 = hash(seed + 3.3 + i * 6.1);
    const r2 = hash(seed + 8.9 + i * 4.7);
    const t = 0.16 + r2 * 0.62;
    const y = Math.round(yBot - t * span);
    const half = Math.round(halfBase * (1 - t) + halfTop * t);
    if (half < 5) continue;
    const kx = cx + Math.round((r1 * 2 - 1) * (half - 4));
    px(ctx, kx - 1, y - 3, 4, 5, F.barkDeep);
    px(ctx, kx, y - 2, 2, 3, "#22130d");
    px(ctx, kx, y - 3, 2, 1, F.barkLit);
    px(ctx, kx - 2, y - 1, 1, 3, F.barkDark);
  }
  // Moss patches clamped inside the bole so they never float.
  const patches = Math.max(2, Math.round(moss * 3));
  for (let i = 0; i < patches; i++) {
    const r1 = hash(seed + 31.7 + i * 4.33);
    const r2 = hash(seed + 57.1 + i * 2.81);
    const r3 = hash(seed + 77.3 + i * 6.19);
    const t = i === 0 ? 0.04 + r1 * 0.07 : 0.12 + r2 * 0.36;
    const y = Math.round(yBot - t * span);
    const half = Math.round(halfBase * (1 - t) + halfTop * t);
    const rx = Math.max(2, Math.min(half - 1, Math.round(half * (0.4 + 0.3 * r1))));
    const ry = Math.max(2, Math.round(2 + r2 * 4));
    const room = Math.max(0, half - rx - 1);
    const ox = i === 0 ? -room : Math.round((r3 - 0.7) * room);
    blob(ctx, cx + ox, y, rx, ry, F.mossDark, F.moss, F.mossLit);
    if (rx > 3) {
      px(ctx, cx + ox - 1, y + ry, 2, 2, F.moss);
      px(ctx, cx + ox + 1, y + ry + 1, 1, 2, F.mossDark);
    }
  }
  // Moss creeping up the root flare.
  const mh = Math.round(flareH * 0.85);
  for (let i = 0; i < mh; i++) {
    const half = Math.round(halfBase + extraAt(flareH - mh + i));
    const len = Math.round(half * (0.22 + 0.34 * hash(seed + i * 2.3)));
    if (len < 2) continue;
    px(ctx, cx - half + 1, base - mh + i, len, 1, i % 3 === 0 ? F.mossLit : F.moss);
    if (i > mh * 0.45) px(ctx, cx - half + len, base - mh + i, 2, 1, F.mossDark);
  }
}

// Grass / fern tuft and tiny flowers around the foot of a tree or post.
function forestFloorTuft(ctx: Ctx, x: number, base: number, seed: number): void {
  const blades = 9;
  for (let i = 0; i < blades; i++) {
    const r1 = hash(seed + i * 2.73);
    const r2 = hash(seed + i * 5.11 + 1.4);
    const r3 = hash(seed + i * 7.29 + 3.6);
    const bx = x + Math.round((r1 * 2 - 1) * 13);
    const h = 3 + Math.round(r2 * 5);
    const col = r3 > 0.66 ? F.light : r3 > 0.3 ? F.mid : F.dark;
    px(ctx, bx, base - h, 1, h, col);
    if (h > 5) px(ctx, bx + (bx >= x ? 1 : -1), base - h + 1, 1, h - 2, col);
    if (r3 > 0.8) px(ctx, bx, base - h - 1, 1, 1, r2 > 0.5 ? F.gold : F.amber);
  }
  // low leafy skirt
  blob(ctx, x - 8, base - 1, 6, 2, F.dark, F.mid);
  blob(ctx, x + 9, base - 1, 6, 2, F.dark, F.mid, F.leaf);
}

function fiddlehead(
  ctx: Ctx,
  rootX: number,
  rootY: number,
  dir: number,
  stemH: number,
  radius: number,
  colStem: string,
  colBright: string,
): void {
  const topX = rootX + dir * Math.round(radius * 0.5);
  const topY = rootY - stemH;
  line(ctx, rootX, rootY, topX, topY, colStem, 1);
  // tiny stem leaves
  px(ctx, rootX + dir, rootY - Math.round(stemH * 0.45), 2, 1, colStem);
  px(ctx, rootX - dir, rootY - Math.round(stemH * 0.6), 2, 1, colStem);
  const cy = topY - radius;
  const turns = 1.35;
  const n = 30;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const a = u * turns * Math.PI * 2;
    const r = radius * (1 - 0.82 * u);
    const sx = Math.round(topX + dir * Math.sin(a) * r);
    const sy = Math.round(cy + Math.cos(a) * r);
    px(ctx, sx, sy, 1, 1, u > 0.5 ? colBright : colStem);
    if (u > 0.85) px(ctx, sx, sy, 1, 1, F.sun);
  }
}

// ---- element: giant redwood ------------------------------------------------

function drawRedwood(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  if (v === 0) {
    redwoodTrunk(ctx, x, base, 104, 22, 9, 3.1, 1.0);
    redwoodCrown(ctx, x, base - 104, 19, 7.3, true);
    forestFloorTuft(ctx, x, base, 9.7);
  } else if (v === 1) {
    redwoodTrunk(ctx, x, base, 114, 28, 11, 8.2, 1.4);
    // lower boughs wrap the trunk; all crowns overlap the main mass
    redwoodCrown(ctx, x - 10, base - 102, 11, 17.6, false);
    redwoodCrown(ctx, x + 12, base - 104, 11, 23.4, false);
    redwoodCrown(ctx, x, base - 114, 24, 11.1, true);
    forestFloorTuft(ctx, x, base, 12.4);
  } else if (v === 2) {
    redwoodTrunk(ctx, x - 8, base, 88, 18, 8, 21.5, 0.9);
    redwoodTrunk(ctx, x + 8, base, 100, 19, 8, 27.9, 1.2);
    redwoodCrown(ctx, x - 8, base - 88, 15, 31.2, true);
    redwoodCrown(ctx, x + 8, base - 100, 17, 35.6, true);
    forestFloorTuft(ctx, x, base, 39.1);
  } else {
    redwoodTrunk(ctx, x, base, 98, 25, 10, 44.3, 1.8);
    // weathered hollow + amber shelf fungi on an old giant
    px(ctx, x - 5, base - 4, 11, 4, "#1a0f0b");
    px(ctx, x - 4, base - 15, 9, 12, "#1e120e");
    px(ctx, x - 4, base - 16, 8, 2, "#2f1b12");
    px(ctx, x - 4, base - 14, 1, 4, F.bark);
    px(ctx, x + 4, base - 13, 1, 4, F.barkLit);
    px(ctx, x + 5, base - 32, 10, 3, F.amber);
    px(ctx, x + 5, base - 32, 10, 1, F.gold);
    px(ctx, x + 6, base - 29, 8, 1, "#b97a3f");
    px(ctx, x + 4, base - 47, 8, 2, F.amber);
    px(ctx, x + 4, base - 47, 8, 1, F.gold);
    px(ctx, x + 5, base - 45, 6, 1, "#b97a3f");
    redwoodCrown(ctx, x, base - 98, 21, 47.8, true);
    forestFloorTuft(ctx, x, base, 51.3);
  }
}

// ---- element: cedar / hemlock -----------------------------------------------

// One drooping, pointed bough tier. Tiers overlap vertically, so the crown
// stays one continuous silhouette from skirt to spire.
function cedarTier(
  ctx: Ctx,
  cx: number,
  tipY: number,
  baseY: number,
  half: number,
  pal: readonly [string, string, string, string, string],
): void {
  const [deep, dark, mid, light, sun] = pal;
  const hT = baseY - tipY;
  fillPoly(
    ctx,
    [
      [cx, tipY],
      [cx + half * 0.6, tipY + hT * 0.45],
      [cx + half, baseY - 2],
      [cx + half * 0.72, baseY - 1],
      [cx + half * 0.44, baseY + 1],
      [cx + half * 0.14, baseY - 2],
      [cx, baseY],
      [cx - half * 0.2, baseY - 2],
      [cx - half * 0.46, baseY + 1],
      [cx - half * 0.72, baseY - 1],
      [cx - half, baseY - 3],
      [cx - half * 0.58, tipY + hT * 0.45],
    ],
    deep,
  );
  // left shadow strands
  fillPoly(
    ctx,
    [
      [cx - 1, tipY + 4],
      [cx - half * 0.3, tipY + hT * 0.58],
      [cx - half * 0.55, baseY - 3],
      [cx - half * 0.2, baseY - 3],
      [cx, baseY - 4],
    ],
    dark,
  );
  // mid-green body leaning into the light
  fillPoly(
    ctx,
    [
      [cx, tipY + 3],
      [cx + half * 0.48, tipY + hT * 0.52],
      [cx + half * 0.82, baseY - 3],
      [cx + half * 0.48, baseY - 1],
      [cx + half * 0.2, baseY - 3],
      [cx, baseY - 2],
      [cx - half * 0.24, baseY - 3],
      [cx - half * 0.42, tipY + hT * 0.56],
    ],
    mid,
  );
  // lit right fringe
  fillPoly(
    ctx,
    [
      [cx + 1, tipY + 5],
      [cx + half * 0.4, tipY + hT * 0.58],
      [cx + half * 0.68, baseY - 4],
      [cx + half * 0.4, baseY - 3],
      [cx + 2, baseY - 5],
    ],
    light,
  );
  // sunlit needle tips
  px(ctx, cx + Math.round(half * 0.56), baseY - 1, 2, 1, sun);
  if (half > 8) {
    px(ctx, cx + Math.round(half * 0.8), baseY - 3, 2, 1, sun);
    px(ctx, cx + Math.round(half * 0.26), baseY, 2, 1, light);
    px(ctx, cx - Math.round(half * 0.88), baseY - 3, 2, 1, dark);
  }
}

function drawCedar(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  const specs = [
    { h: 64, half: 17, tiers: 5, seed: 2.1, trunkW: 5 },
    { h: 76, half: 13, tiers: 6, seed: 5.4, trunkW: 4 },
    { h: 58, half: 21, tiers: 5, seed: 8.7, trunkW: 6 },
    { h: 46, half: 13, tiers: 4, seed: 11.2, trunkW: 4 },
  ] as const;
  const s = specs[v]!;
  // Trunk (visible below the lowest boughs, runs up inside the crown).
  const trunkTop = base - s.h + 8;
  for (let y = base; y > trunkTop; y--) {
    const t = (base - y) / (base - trunkTop);
    const half = Math.max(1, Math.round((s.trunkW / 2) * (1 - 0.45 * t)));
    px(ctx, x - half, y - 1, half * 2, 1, F.barkDark);
    px(ctx, x + half - 1, y - 1, 1, 1, F.bark);
  }
  px(ctx, x - s.trunkW, base - 2, s.trunkW * 2, 2, F.barkDeep);
  px(ctx, x + 2, base - 2, s.trunkW - 1, 2, F.bark);
  // Overlapping tiers from skirt to spire.
  const yStart = base - 6;
  const step = (s.h - 7) / (s.tiers - 0.25);
  for (let i = 0; i < s.tiers; i++) {
    const k = i / (s.tiers - 1);
    const half = s.half * (1 - k * 0.8) + 2.5;
    const tipY = yStart - i * step - step * 1.75;
    const baseY = yStart - i * step + 1;
    const lean = Math.round(Math.sin(s.seed + i * 1.7) * 1.1);
    cedarTier(ctx, x + lean, tipY, baseY, half, CEDAR_PAL);
  }
  // Spire tip highlight.
  px(ctx, x, base - s.h, 1, 3, CEDAR_PAL[3]);
  px(ctx, x + 1, base - s.h + 1, 1, 2, CEDAR_PAL[4]);
  // Low skirt shrubs hide the root.
  forestFloorTuft(ctx, x, base, s.seed + 20);
}

// ---- element: fern cluster ---------------------------------------------------

function drawFernCluster(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  // shared crown at the root so every frond springs from one connected clump
  blob(ctx, x, base - 1, 6, 2.5, F.deep, F.dark, F.mid);
  if (v === 0) {
    const fronds: readonly [number, number, number, number][] = [
      // dx, dir, reach, height
      [-3, -1, 20, 15],
      [3, 1, 21, 17],
      [-2, -1, 12, 22],
      [2, 1, 11, 24],
      [-1, -1, 6, 26],
      [1, 1, 6, 27],
      [0, -1, 16, 20],
    ];
    for (let i = 0; i < fronds.length; i++) {
      const [dx, dir, reach, h] = fronds[i]!;
      fernFrond(ctx, x + dx, base, dir, reach, h, "#2a6e4c", i % 2 === 0 ? "#3c8c58" : "#2f7d54", "#8fd072", i);
    }
  } else if (v === 1) {
    // tall vase-shaped fern with two fiddleheads
    const fronds: readonly [number, number, number, number][] = [
      [-2, -1, 9, 24],
      [2, 1, 9, 25],
      [-2, -1, 13, 19],
      [2, 1, 14, 20],
      [0, -1, 5, 30],
      [0, 1, 5, 29],
    ];
    for (let i = 0; i < fronds.length; i++) {
      const [dx, dir, reach, h] = fronds[i]!;
      fernFrond(ctx, x + dx, base, dir, reach, h, "#2a6e4c", i % 2 === 0 ? "#2f7d54" : "#3c8c58", "#9ed878", i);
    }
    fiddlehead(ctx, x - 5, base, -1, 15, 5, "#3c8c58", F.lime);
    fiddlehead(ctx, x + 5, base, 1, 12, 4, "#3c8c58", F.lime);
  } else if (v === 2) {
    // wide, low, sprawling fern
    const fronds: readonly [number, number, number, number][] = [
      [-3, -1, 25, 12],
      [3, 1, 26, 13],
      [-2, -1, 21, 18],
      [2, 1, 20, 19],
      [-1, -1, 13, 22],
      [1, 1, 12, 23],
      [0, -1, 17, 16],
      [0, 1, 18, 15],
    ];
    for (let i = 0; i < fronds.length; i++) {
      const [dx, dir, reach, h] = fronds[i]!;
      fernFrond(ctx, x + dx, base, dir, reach, h, "#276847", i % 3 === 0 ? "#2f7d54" : "#3c8c58", "#8fd072", i);
    }
  } else {
    // fiddlehead patch with young fronds and amber-tipped elders
    const fronds: readonly [number, number, number, number][] = [
      [-3, -1, 17, 14],
      [3, 1, 18, 15],
      [-2, -1, 10, 19],
      [2, 1, 10, 20],
    ];
    for (let i = 0; i < fronds.length; i++) {
      const [dx, dir, reach, h] = fronds[i]!;
      fernFrond(ctx, x + dx, base, dir, reach, h, "#2a6e4c", "#3c8c58", F.amber, i);
    }
    fiddlehead(ctx, x - 1, base, -1, 19, 6, "#3c8c58", F.gold);
    fiddlehead(ctx, x + 1, base, 1, 24, 6, "#3c8c58", F.lime);
    fiddlehead(ctx, x, base, 1, 13, 4, "#3c8c58", F.gold);
  }
  // grass skirt
  px(ctx, x - 7, base - 2, 3, 2, F.mid);
  px(ctx, x + 5, base - 2, 3, 2, F.mid);
  px(ctx, x - 9, base - 3, 1, 3, F.light);
  px(ctx, x + 9, base - 4, 1, 4, F.leaf);
}

// ---- element: mushrooms on a fallen log -------------------------------------

type CapPal = readonly [string, string, string];

const CAP_RED: CapPal = ["#9c2f2a", "#d9533f", "#f2836a"];
const CAP_AMBER: CapPal = ["#b97a3f", "#e0a458", "#f8d27a"];
const CAP_TAN: CapPal = ["#9a744a", "#c9a06c", "#e8c796"];
const CAP_TEAL: CapPal = ["#1f6a5a", "#2f9a82", "#62d4b4"];

function mushroom(
  ctx: Ctx,
  mx: number,
  y0: number,
  stemH: number,
  rx: number,
  ry: number,
  pal: CapPal,
  seed: number,
): void {
  const [capDark, capMid, capLit] = pal;
  // pale stem with ring and shaded side (starts inside the log/cap)
  px(ctx, mx - 1, y0 - stemH, 3, stemH, "#efe3c8");
  px(ctx, mx + 1, y0 - stemH, 1, stemH, "#c9b58f");
  px(ctx, mx - 2, y0 - Math.max(2, Math.round(stemH * 0.5)), 5, 1, "#e6d6b6");
  // dome cap
  const cy = y0 - stemH - ry + 2;
  for (let dy = -ry; dy <= 0; dy++) {
    const t = dy / ry;
    const span = Math.round(rx * Math.sqrt(Math.max(0, 1 - t * t)));
    if (span <= 0) continue;
    px(ctx, mx - span, cy + dy, span * 2 + 1, 1, capDark);
    if (span >= 2) px(ctx, mx - span + 1, cy + dy, span * 2 - 1, 1, capMid);
    if (span >= 3 && dy < 0) {
      const lw = Math.max(1, Math.round((span - 1) * 0.72));
      px(ctx, mx + span - lw, cy + dy, lw, 1, capLit);
    }
  }
  // dark gill rim under the cap
  px(ctx, mx - rx + 2, cy + 1, Math.max(1, rx * 2 - 3), 1, "#3a2018");
  if (rx > 6) px(ctx, mx - rx + 3, cy + 2, rx * 2 - 5, 1, "#5a3526");
  // cream spots
  const spots = Math.max(2, Math.round(rx * 0.55));
  for (let i = 0; i < spots; i++) {
    const a = hash(seed + i * 3.17 + 0.4);
    const b = hash(seed + i * 5.91 + 2.2);
    const ox = Math.round((a * 2 - 1) * rx * 0.62);
    const oy = -Math.round(ry * (0.28 + b * 0.42));
    if ((ox * ox) / (rx * rx * 0.72) + (oy * oy) / (ry * ry * 0.72) > 1) continue;
    px(ctx, mx + ox, cy + oy, b > 0.5 ? 2 : 1, b > 0.72 ? 2 : 1, "#f8eed6");
  }
}

function drawMushroomLog(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  const half = v === 2 ? 16 : 21;
  const r = v === 2 ? 6 : 8;
  const len = half * 2 - 2;
  const lx = x - half;
  const topY = base - r * 2 + 1;
  // soft ground shadow
  px(ctx, lx - 3, base - 2, len + 8, 2, "rgba(8,26,18,0.35)");
  // log body
  px(ctx, lx, topY + 1, len, r * 2 - 2, F.bark);
  px(ctx, lx + 1, topY, len - 2, r * 2, F.bark);
  px(ctx, lx + 2, topY + 1, len - 12, 2, F.barkLit);
  px(ctx, lx + 4, topY + 1, Math.max(4, len - 28), 1, F.barkHi);
  px(ctx, lx + 1, topY + r * 2 - 4, len - 2, 4, F.barkDark);
  px(ctx, lx + 2, topY + r * 2 - 1, len - 4, 1, F.barkDeep);
  // bark ridges + knots
  for (let i = 0; i < 6; i++) {
    const fx = lx + 5 + Math.round(hash(i * 3.3 + half) * (len - 16));
    const fy = topY + 4 + Math.round(hash(i * 5.7 + 1.2) * (r * 2 - 8));
    px(ctx, fx, fy, 4 + Math.round(hash(i * 2.1) * 5), 1, i % 2 === 0 ? F.barkDark : F.barkDeep);
  }
  px(ctx, lx + Math.round(len * 0.35), topY + 6, 3, 3, F.barkDeep);
  px(ctx, lx + Math.round(len * 0.35) + 1, topY + 7, 1, 1, "#20110c");
  // cut end at the right
  const ex = lx + len - 2;
  const ey = topY + r;
  for (let dy = -r + 1; dy < r - 1; dy++) {
    const t = dy / (r - 0.4);
    const span = Math.round(4.2 * Math.sqrt(Math.max(0, 1 - t * t)));
    if (span <= 0) continue;
    px(ctx, ex - span, ey + dy, span * 2, 1, "#c99a63");
    if (span >= 2) px(ctx, ex - span + 1, ey + dy, Math.max(1, span * 2 - 3), 1, "#e8c58e");
  }
  px(ctx, ex - 2, ey - 1, 2, 2, "#b1824d");
  px(ctx, ex, ey - 3, 1, 1, "#b1824d");
  px(ctx, ex - 1, ey + 2, 1, 1, "#b1824d");
  // moss drape along the top and dripping down the side
  blob(ctx, lx + 9, topY + 1, 8, 2.5, F.mossDark, F.moss, F.mossLit);
  blob(ctx, lx + len - 12, topY + 2, 5, 2, F.mossDark, F.moss, F.mossLit);
  px(ctx, lx + 5, topY + 3, 1, 4, F.mossDark);
  px(ctx, lx + 6, topY + 4, 1, 3, F.moss);
  px(ctx, lx + 14, topY + 3, 1, 3, F.moss);
  // mushrooms rooted into the top of the log
  const gy = topY + 2;
  if (v === 0) {
    mushroom(ctx, lx + len - 9, gy, 11, 9, 6, CAP_RED, 3.1);
    mushroom(ctx, lx + len - 19, gy, 5, 5, 4, CAP_RED, 7.4);
    mushroom(ctx, lx + len - 3, gy, 6, 5, 4, CAP_RED, 11.8);
    mushroom(ctx, lx + 12, gy, 4, 4, 3, CAP_AMBER, 15.2);
  } else if (v === 1) {
    // golden chanterelle cluster
    mushroom(ctx, lx + 8, gy, 5, 5, 3, CAP_AMBER, 2.3);
    mushroom(ctx, lx + 15, gy, 8, 6, 4, CAP_AMBER, 6.1);
    mushroom(ctx, lx + 23, gy, 6, 5, 3, CAP_AMBER, 9.4);
    mushroom(ctx, lx + 30, gy, 10, 7, 4, CAP_AMBER, 12.7);
    mushroom(ctx, lx + 37, gy, 5, 4, 3, CAP_AMBER, 16.9);
  } else if (v === 2) {
    // tall tan toadstools with a red companion
    mushroom(ctx, lx + 12, gy, 13, 7, 5, CAP_TAN, 4.6);
    mushroom(ctx, lx + 23, gy, 9, 6, 4, CAP_TAN, 8.8);
    mushroom(ctx, lx + 30, gy, 5, 4, 3, CAP_RED, 13.3);
  } else {
    // glowing teal caps on a mossy nurse log
    mushroom(ctx, lx + 13, gy, 7, 5, 4, CAP_TEAL, 5.2);
    mushroom(ctx, lx + 22, gy, 11, 8, 6, CAP_TEAL, 9.6);
    mushroom(ctx, lx + 33, gy, 6, 5, 4, CAP_TEAL, 14.1);
    mushroom(ctx, lx + 2, gy, 5, 4, 3, CAP_RED, 18.4);
    px(ctx, lx + 20, topY - 15, 2, 1, "rgba(160,240,215,0.3)");
    px(ctx, lx + 25, topY - 17, 1, 1, "rgba(160,240,215,0.35)");
  }
  // ferns + grass at both ends
  fernFrond(ctx, lx + 2, base, -1, 10, 11, "#2a6e4c", "#3c8c58", "#8fd072", 1);
  fernFrond(ctx, lx + 3, base, -1, 6, 13, "#2a6e4c", "#2f7d54", "#8fd072", 2);
  forestFloorTuft(ctx, lx + 12, base, 61 + v * 3);
  forestFloorTuft(ctx, ex - 2, base, 67 + v * 5);
}

// ---- element: mossy boulder ---------------------------------------------------

function boulder(
  ctx: Ctx,
  cx: number,
  base: number,
  hw: number,
  h: number,
  seed: number,
  mossy: boolean,
): void {
  const top = base - h;
  const peak = cx + Math.round((hash(seed) - 0.5) * hw * 0.5);
  const r = hash(seed + 4.2);
  // dark silhouette rock
  fillPoly(
    ctx,
    [
      [cx - hw, base],
      [cx - hw + 1, base - h * 0.58],
      [cx - hw * 0.58, top + h * 0.12],
      [peak - hw * 0.2, top],
      [peak + hw * 0.22, top + 1],
      [cx + hw * 0.62, top + h * 0.34],
      [cx + hw, base - h * 0.22],
      [cx + hw, base],
    ],
    F.rockDark,
  );
  // body face to the right of the ridge
  fillPoly(
    ctx,
    [
      [peak, top + 1],
      [peak + hw * 0.22, top + 1],
      [cx + hw * 0.62, top + h * 0.34],
      [cx + hw, base - h * 0.22],
      [cx + hw, base],
      [cx + hw * 0.06, base],
      [peak - hw * 0.06, base - h * 0.52],
    ],
    F.rock,
  );
  // lit top-right facet
  fillPoly(
    ctx,
    [
      [peak + 1, top + 2],
      [peak + hw * 0.2, top + 2],
      [cx + hw * 0.58, top + h * 0.36],
      [peak + hw * 0.28, base - h * 0.56],
      [peak + 1, base - h * 0.62],
    ],
    F.rockLit,
  );
  // bright highlight sliver
  fillPoly(
    ctx,
    [
      [peak + 2, top + 2],
      [peak + hw * 0.17, top + 2],
      [cx + hw * 0.48, top + h * 0.34],
      [peak + hw * 0.3, top + h * 0.36],
    ],
    F.rockHi,
  );
  // base shadow lip
  px(ctx, cx - hw + 1, base - 2, hw * 2 - 2, 2, "#33403c");
  // cracks
  line(ctx, peak + 3, top + h * 0.3, peak + hw * 0.22, base - h * 0.3, F.rockDark, 1);
  line(ctx, cx - hw * 0.42, base - h * 0.36, cx - hw * 0.18, base - h * 0.2, F.rockDark, 1);
  // moss drape over the crown (clamped to the top silhouette)
  if (mossy) {
    const mw = hw * (0.42 + r * 0.16);
    blob(ctx, cx - hw * 0.24, top + 2, mw, Math.max(2, h * 0.14), F.mossDark, F.moss, F.mossLit);
    px(ctx, cx - hw * 0.34, top + 4, 2, Math.max(2, Math.round(h * 0.22)), F.moss);
    px(ctx, cx - hw * 0.32, top + 4 + Math.round(h * 0.2), 1, 2, F.mossDark);
    px(ctx, cx - hw * 0.02, top + 3, 2, Math.max(2, Math.round(h * 0.16)), F.moss);
    blob(ctx, cx - hw * 0.58, base - 3, Math.max(3, hw * 0.3), 3, F.mossDark, F.moss, F.mossLit);
  } else {
    px(ctx, cx - hw * 0.3, top + 3, 3, 2, F.rockHi);
  }
}

function drawMossyBoulder(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 24, base - 2, 48, 2, "rgba(8,26,18,0.3)");
  if (v === 0) {
    boulder(ctx, x + 2, base, 15, 21, 3.3, true);
    boulder(ctx, x - 14, base, 8, 11, 8.1, true);
    fernFrond(ctx, x - 17, base, -1, 9, 12, "#2a6e4c", "#3c8c58", "#8fd072", 1);
    forestFloorTuft(ctx, x + 12, base, 5.5);
  } else if (v === 1) {
    boulder(ctx, x - 8, base, 13, 16, 11.4, true);
    boulder(ctx, x + 11, base, 11, 13, 17.9, false);
    boulder(ctx, x + 20, base, 5, 7, 21.2, true);
    forestFloorTuft(ctx, x - 18, base, 23.1);
  } else if (v === 2) {
    // tall standing stone with a smaller companion
    boulder(ctx, x - 1, base, 10, 28, 25.7, true);
    boulder(ctx, x + 13, base, 8, 12, 29.3, false);
    fernFrond(ctx, x - 12, base, -1, 8, 15, "#2a6e4c", "#3c8c58", "#8fd072", 3);
    fernFrond(ctx, x - 10, base, -1, 5, 17, "#2a6e4c", "#2f7d54", "#8fd072", 4);
  } else {
    // wide flat boulder with a big moss cap
    boulder(ctx, x, base, 20, 14, 33.8, true);
    boulder(ctx, x - 21, base, 7, 8, 37.1, false);
    mushroom(ctx, x - 12, base - 13, 4, 4, 3, CAP_RED, 6.2);
    forestFloorTuft(ctx, x + 15, base, 31.6);
  }
}

// ---- element: log pile ----------------------------------------------------------

// One horizontal log resting with its bottom at baseY; cut face on the right.
function sideLog(ctx: Ctx, x0: number, len: number, baseY: number, r: number, seed: number, tone: number): void {
  const top = baseY - 2 * r;
  const bark = tone === 1 ? "#7a4f30" : "#6b4229";
  const barkLit = tone === 1 ? "#aa7847" : "#96603c";
  px(ctx, x0 + 1, top, len - 2, 2 * r, bark);
  px(ctx, x0, top + 1, len, 2 * r - 2, bark);
  // top light, bottom shade
  px(ctx, x0 + 2, top, len - 12, 2, barkLit);
  px(ctx, x0 + 4, top, Math.max(4, len - 26), 1, tone === 1 ? "#c6915a" : F.barkHi);
  px(ctx, x0 + 1, baseY - 3, len - 2, 2, F.barkDark);
  px(ctx, x0 + 2, baseY - 1, len - 4, 1, F.barkDeep);
  // bark flecks
  const flecks = Math.max(2, Math.floor(len / 8));
  for (let i = 0; i < flecks; i++) {
    const fx = x0 + 4 + Math.round(hash(seed + i * 3.1) * (len - 16));
    const fy = top + 3 + Math.round(hash(seed + i * 5.3) * Math.max(1, 2 * r - 6));
    px(ctx, fx, fy, 3 + Math.round(hash(seed + i * 1.7) * 3), 1, i % 2 === 0 ? F.barkDark : barkLit);
  }
  // cut face at the right end
  const ex = x0 + len - 3;
  const ey = top + r;
  for (let dy = -r + 1; dy < r - 1; dy++) {
    const t = dy / (r - 0.4);
    const span = Math.round(3.6 * Math.sqrt(Math.max(0, 1 - t * t)));
    if (span <= 0) continue;
    px(ctx, ex - span, ey + dy, span * 2, 1, "#c99a63");
    if (span >= 2) px(ctx, ex - span + 1, ey + dy, Math.max(1, span * 2 - 3), 1, "#e8c58e");
  }
  px(ctx, ex - 1, ey - 1, 2, 2, "#b1824d");
  px(ctx, ex - 1, ey - 2, 1, 1, "#b1824d");
  px(ctx, ex, ey + 1, 1, 1, "#b1824d");
  // left end rim
  px(ctx, x0, top + 2, 2, 2 * r - 4, F.barkDark);
  // moss on some logs
  if (hash(seed + 9.9) > 0.42) {
    blob(ctx, x0 + len * 0.36, top + 1, Math.min(9, len * 0.22), 2.4, F.mossDark, F.moss, F.mossLit);
    px(ctx, x0 + len * 0.3, top + 3, 1, 3, F.moss);
    px(ctx, x0 + len * 0.42, top + 3, 1, 2, F.mossDark);
  }
}

function drawLogPile(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 26, base - 2, 52, 2, "rgba(8,26,18,0.35)");
  if (v === 0) {
    sideLog(ctx, x - 22, 42, base, 5, 1.3 + 0.4, 0);
    sideLog(ctx, x - 18, 38, base - 9, 5, 3.8 + 0.4, 1);
    sideLog(ctx, x - 13, 32, base - 18, 4, 6.2 + 0.4, 0);
    sideLog(ctx, x - 6, 22, base - 25, 4, 9.7 + 0.4, 1);
    forestFloorTuft(ctx, x - 22, base, 41.2);
  } else if (v === 1) {
    sideLog(ctx, x - 24, 46, base, 5, 11.3 + 0.4, 0);
    sideLog(ctx, x - 21, 42, base - 9, 5, 14.8 + 0.4, 1);
    sideLog(ctx, x - 17, 38, base - 18, 5, 18.2 + 0.4, 0);
    sideLog(ctx, x - 13, 32, base - 27, 5, 21.6 + 0.4, 1);
    sideLog(ctx, x - 6, 22, base - 35, 4, 25.9 + 0.4, 0);
    forestFloorTuft(ctx, x + 20, base, 47.8);
  } else if (v === 2) {
    sideLog(ctx, x - 17, 34, base, 5, 31.4 + 0.4, 1);
    sideLog(ctx, x - 12, 28, base - 9, 4, 35.7 + 0.4, 0);
    sideLog(ctx, x - 4, 18, base - 16, 4, 39.2 + 0.4, 1);
    fernFrond(ctx, x - 12, base, -1, 11, 15, "#2a6e4c", "#3c8c58", "#8fd072", 2);
    fernFrond(ctx, x - 14, base, -1, 6, 17, "#2a6e4c", "#2f7d54", "#8fd072", 3);
    // little axe resting on the pile
    px(ctx, x + 6, base - 24, 2, 11, "#7a5433");
    px(ctx, x + 5, base - 25, 5, 3, "#9aa3a8");
    px(ctx, x + 9, base - 25, 2, 3, "#d7dee2");
    forestFloorTuft(ctx, x + 16, base, 53.4);
  } else {
    sideLog(ctx, x - 23, 46, base, 7, 43.5 + 0.4, 0);
    sideLog(ctx, x - 15, 26, base - 13, 5, 47.1 + 0.4, 1);
    sideLog(ctx, x + 3, 16, base - 22, 4, 51.6 + 0.4, 1);
    // axe embedded in the top log
    px(ctx, x - 8, base - 39, 2, 14, "#8f5c36");
    px(ctx, x - 10, base - 41, 7, 4, "#9aa3a8");
    px(ctx, x - 10, base - 41, 7, 1, "#d7dee2");
    px(ctx, x - 4, base - 40, 1, 3, "#5c6569");
    forestFloorTuft(ctx, x - 24, base, 57.1);
  }
}

// ---- element: split-rail / railway fence ------------------------------------------

function fencePost(ctx: Ctx, px0: number, base: number, h: number, w = 3): void {
  px(ctx, px0, base - h + 1, w, h - 1, "#7a5433");
  px(ctx, px0, base - h + 1, 1, h - 1, "#4b2c1e");
  px(ctx, px0 + w - 1, base - h + 1, 1, h - 1, "#b07a4d");
  px(ctx, px0 + 1, base - h, w - 2, 1, "#96603c");
  px(ctx, px0 + 1, base - h + 1, Math.max(1, w - 2), 1, "#c08a52");
  px(ctx, px0, base - 2, w, 2, "#3a2318");
}

function railBar(ctx: Ctx, x0: number, y0: number, x1: number, y1: number, thick = 3): void {
  fillPoly(
    ctx,
    [
      [x0, y0],
      [x1, y1],
      [x1, y1 + thick],
      [x0, y0 + thick],
    ],
    "#8a5c36",
  );
  line(ctx, x0, y0, x1, y1, "#c08a52", 1);
  line(ctx, x0, y0 + thick - 1, x1, y1 + thick - 1, "#3c2418", 1);
  // weathered wood checks
  const n = Math.max(2, Math.round(Math.abs(x1 - x0) / 11));
  for (let i = 1; i < n; i++) {
    const u = i / n;
    const cx = Math.round(x0 + (x1 - x0) * u);
    const cy = Math.round(y0 + (y1 - y0) * u);
    px(ctx, cx, cy + 1, 3, 1, "#6b4229");
  }
}

function drawRailFence(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 27, base - 2, 54, 2, "rgba(8,26,18,0.3)");
  if (v === 0) {
    // classic three-post split-rail fence with two long rails
    fencePost(ctx, x - 24, base, 20, 3);
    fencePost(ctx, x - 1, base, 19, 3);
    fencePost(ctx, x + 22, base, 20, 3);
    railBar(ctx, x - 27, base - 14, x + 27, base - 11, 3);
    railBar(ctx, x - 27, base - 8, x + 27, base - 7, 3);
    px(ctx, x - 23, base - 14, 1, 1, "#2a1c13");
    px(ctx, x + 23, base - 12, 1, 1, "#2a1c13");
    forestFloorTuft(ctx, x - 23, base, 3.4);
    forestFloorTuft(ctx, x + 22, base, 6.8);
  } else if (v === 1) {
    // cross-braced two-post fence
    fencePost(ctx, x - 21, base, 21, 4);
    fencePost(ctx, x + 18, base, 20, 4);
    railBar(ctx, x - 26, base - 17, x + 26, base - 17, 3);
    // X braces between the posts
    line(ctx, x - 18, base - 13, x + 19, base - 2, "#7a5433", 2);
    line(ctx, x - 18, base - 13, x + 19, base - 2, "#a87645", 1);
    line(ctx, x + 20, base - 13, x - 17, base - 2, "#6b4229", 2);
    px(ctx, x, base - 8, 2, 2, "#3c2418");
    px(ctx, x, base - 4, 3, 1, "#4b2c1e");
    blob(ctx, x - 19, base - 4, 4, 2.5, F.mossDark, F.moss, F.mossLit);
    forestFloorTuft(ctx, x + 20, base, 12.6);
  } else if (v === 2) {
    // railway post-and-plank fence with amber reflectors
    for (const px0 of [-25, -9, 7, 23]) fencePost(ctx, x + px0, base, 17, 3);
    px(ctx, x - 28, base - 14, 56, 4, "#8a5c36");
    px(ctx, x - 28, base - 14, 56, 1, "#c08a52");
    px(ctx, x - 28, base - 11, 56, 1, "#3c2418");
    px(ctx, x - 28, base - 7, 56, 4, "#7a5433");
    px(ctx, x - 28, base - 7, 56, 1, "#b07a4d");
    px(ctx, x - 28, base - 4, 56, 1, "#3c2418");
    px(ctx, x - 12, base - 13, 4, 3, F.amber);
    px(ctx, x - 11, base - 13, 2, 1, "#ffe7a3");
    px(ctx, x + 12, base - 13, 4, 3, F.amber);
    px(ctx, x + 13, base - 13, 2, 1, "#ffe7a3");
    px(ctx, x - 1, base - 13, 3, 3, "#c9d0d4");
    px(ctx, x - 8, base - 16, 1, 1, "#2a1c13");
    px(ctx, x + 8, base - 16, 1, 1, "#2a1c13");
    forestFloorTuft(ctx, x - 24, base, 16.2);
    forestFloorTuft(ctx, x + 23, base, 19.7);
  } else {
    // weathered, lopsided fence with a broken lower rail and moss
    fencePost(ctx, x - 19, base, 18, 3);
    fencePost(ctx, x + 18, base, 16, 3);
    railBar(ctx, x - 25, base - 12, x + 26, base - 13, 3);
    railBar(ctx, x - 25, base - 6, x - 2, base - 5, 3);
    // broken rail resting on the ground
    fillPoly(ctx, [[x + 1, base - 3], [x + 24, base - 4], [x + 24, base - 1], [x + 1, base]], "#8a5c36");
    line(ctx, x + 1, base - 3, x + 24, base - 4, "#c08a52", 1);
    px(ctx, x + 1, base - 3, 2, 3, "#4b2c1e");
    px(ctx, x + 2, base - 2, 1, 1, "#3c2418");
    blob(ctx, x - 17, base - 8, 4, 2.5, F.mossDark, F.moss, F.mossLit);
    blob(ctx, x + 19, base - 6, 4, 2.5, F.mossDark, F.moss, F.mossLit);
    px(ctx, x - 18, base - 4, 2, 4, F.moss);
    forestFloorTuft(ctx, x + 9, base, 23.9);
    fernFrond(ctx, x - 25, base, -1, 9, 12, "#2a6e4c", "#3c8c58", "#8fd072", 2);
  }
}

// ---- element: trail bench ------------------------------------------------------------

function drawBench(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  const w = v === 2 ? 23 : v === 3 ? 18 : 21;
  const wood = v === 3 ? "#a87645" : "#8f5c36";
  const woodLit = v === 3 ? "#d19a63" : "#c08a52";
  const woodDark = "#4b2c1e";
  const iron = "#2f2a2a";
  px(ctx, x - w - 2, base - 1, w * 2 + 4, 2, "rgba(8,26,18,0.32)");
  // back posts / uprights
  const backTop = base - 23;
  px(ctx, x - w + 3, backTop, 3, 23, woodDark);
  px(ctx, x + w - 6, backTop, 3, 23, woodDark);
  px(ctx, x + w - 5, backTop, 1, 23, wood);
  px(ctx, x - w + 2, backTop - 1, 5, 2, wood);
  px(ctx, x + w - 7, backTop - 1, 5, 2, wood);
  px(ctx, x - w + 2, backTop - 1, 5, 1, woodLit);
  px(ctx, x + w - 7, backTop - 1, 5, 1, woodLit);
  // top backrest slats
  if (v === 2) {
    px(ctx, x - w, base - 24, w * 2, 7, "#1f3a30");
    px(ctx, x - w, base - 24, w * 2, 1, "#57a377");
    px(ctx, x - w, base - 18, w * 2, 1, "#0e1c16");
    drawPixelWord(ctx, "TRAIL", x, base - 23, 1, "#f6c85f", "#0b1612");
  } else {
    px(ctx, x - w, base - 23, w * 2, 4, wood);
    px(ctx, x - w, base - 23, w * 2, 1, woodLit);
    px(ctx, x - w, base - 20, w * 2, 1, woodDark);
    // slat gaps
    for (let i = 4; i < w * 2 - 4; i += 9) px(ctx, x - w + i, base - 23, 1, 4, woodDark);
  }
  // lower backrest slat
  px(ctx, x - w, base - 16, w * 2, 4, wood);
  px(ctx, x - w, base - 16, w * 2, 1, woodLit);
  px(ctx, x - w, base - 13, w * 2, 1, woodDark);
  // seat
  px(ctx, x - w - 1, base - 11, w * 2 + 2, 4, wood);
  px(ctx, x - w - 1, base - 11, w * 2 + 2, 1, woodLit);
  px(ctx, x - w - 1, base - 8, w * 2 + 2, 1, woodDark);
  // iron frame + legs
  px(ctx, x - w + 2, base - 7, 3, 7, iron);
  px(ctx, x + w - 5, base - 7, 3, 7, iron);
  px(ctx, x - w + 2, base - 3, w * 2 - 4, 1, iron);
  px(ctx, x - w + 4, base - 7, 1, 7, "#4a4545");
  px(ctx, x + w - 4, base - 7, 1, 7, "#4a4545");
  // armrests
  px(ctx, x - w - 2, base - 16, 3, 6, woodDark);
  px(ctx, x + w - 1, base - 16, 3, 6, woodDark);
  px(ctx, x - w - 3, base - 17, 8, 2, wood);
  px(ctx, x + w - 5, base - 17, 8, 2, wood);
  px(ctx, x - w - 3, base - 17, 8, 1, woodLit);
  px(ctx, x + w - 5, base - 17, 8, 1, woodLit);
  // feet
  px(ctx, x - w + 1, base - 1, 6, 1, woodDark);
  px(ctx, x + w - 7, base - 1, 6, 1, woodDark);
  if (v === 1) {
    // mossy old bench with leaf litter
    blob(ctx, x - w + 3, base - 11, 5, 2.2, F.mossDark, F.moss, F.mossLit);
    px(ctx, x + w - 8, base - 23, 5, 2, F.moss);
    px(ctx, x + 4, base - 10, 3, 1, F.amber);
    px(ctx, x - 6, base - 16, 2, 1, F.gold);
  } else if (v === 3) {
    // a small finch resting on the top slat (feet on the wood)
    const bx = x + 3;
    px(ctx, bx - 4, base - 27, 5, 3, F.amber);
    px(ctx, bx - 3, base - 28, 3, 1, "#f6c85f");
    px(ctx, bx + 1, base - 29, 3, 3, F.amber);
    px(ctx, bx + 1, base - 27, 2, 1, "#f6c85f");
    px(ctx, bx + 4, base - 28, 2, 1, F.gold);
    px(ctx, bx + 3, base - 28, 1, 1, F.barkDeep);
    px(ctx, bx - 6, base - 26, 3, 1, "#b97a3f");
    px(ctx, bx - 2, base - 24, 1, 1, F.barkDeep);
    px(ctx, bx + 1, base - 24, 1, 1, F.barkDeep);
  }
  forestFloorTuft(ctx, x - w + 2, base, 71.3 + v);
  forestFloorTuft(ctx, x + w - 2, base, 73.9 + v);
}

// ---- element: ranger cabin / mill hut -----------------------------------------------

function drawRangerCabin(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  const roofs = [
    { dark: "#1f4a3a", mid: "#2f6b52", lit: "#4c9470", trim: F.amber },
    { dark: "#5a2f22", mid: "#7a4432", lit: "#a05e42", trim: F.gold },
    { dark: "#36483a", mid: "#4f6a4c", lit: "#7a9a62", trim: F.gold },
    { dark: "#234a44", mid: "#34695c", lit: "#4f917c", trim: F.gold },
  ] as const;
  const roof = roofs[v]!;
  const label = ["POST", "MILL", "CAMP", "HUT"][v]!;
  px(ctx, x - 27, base - 2, 54, 2, "rgba(8,26,18,0.4)");

  // side shed for the mill
  if (v === 1) {
    px(ctx, x + 17, base - 12, 12, 12, "#5a3826");
    for (let yy = base - 9; yy < base; yy += 4) px(ctx, x + 17, yy, 12, 1, "#3c2418");
    fillPoly(ctx, [[x + 14, base - 12], [x + 23, base - 21], [x + 33, base - 12]], roof.dark);
    fillPoly(ctx, [[x + 21, base - 15], [x + 23, base - 20], [x + 30, base - 13], [x + 24, base - 13]], roof.mid);
    px(ctx, x + 21, base - 8, 5, 6, "#2f1d14");
    px(ctx, x + 22, base - 7, 3, 4, F.gold);
    px(ctx, x + 23, base - 7, 1, 4, "#2f1d14");
  }

  // stone footing
  px(ctx, x - 21, base - 3, 42, 3, "#6b6257");
  px(ctx, x - 21, base - 3, 42, 1, "#8d8474");
  for (let i = 0; i < 6; i++) px(ctx, x - 19 + i * 7, base - 2, 1, 2, "#4e463e");

  // log wall
  px(ctx, x - 18, base - 19, 36, 16, F.bark);
  for (let yy = base - 16; yy < base - 3; yy += 4) {
    px(ctx, x - 18, yy, 36, 1, "#45281b");
    px(ctx, x - 18, yy + 1, 36, 1, "#85522f");
  }
  // corner log ends
  for (let yy = base - 18; yy < base - 4; yy += 4) {
    px(ctx, x - 21, yy, 3, 3, yy % 8 === 0 ? "#8f5c36" : "#7a4b2c");
    px(ctx, x + 18, yy, 3, 3, yy % 8 === 0 ? "#7a4b2c" : "#8f5c36");
  }

  // door with glowing amber transom
  px(ctx, x - 4, base - 14, 8, 11, "#3a2318");
  px(ctx, x - 3, base - 13, 6, 10, "#4b2c1e");
  px(ctx, x - 3, base - 13, 6, 2, F.gold);
  px(ctx, x - 2, base - 13, 4, 1, "#ffe7a3");
  px(ctx, x + 1, base - 9, 1, 1, F.gold);
  // door planks
  px(ctx, x, base - 10, 1, 7, "#3a2318");

  // amber window (left) + second window or mill emblem (right)
  const winTop = base - 13;
  px(ctx, x - 16, winTop - 1, 10, 8, "#2f1d14");
  px(ctx, x - 15, winTop, 8, 6, F.gold);
  px(ctx, x - 14, winTop + 1, 3, 2, "#ffe7a3");
  px(ctx, x - 11, winTop, 1, 6, "#2f1d14");
  px(ctx, x - 15, winTop + 3, 8, 1, "#2f1d14");
  px(ctx, x - 17, winTop + 6, 12, 2, "#4b2c1e");
  px(ctx, x - 17, winTop + 6, 12, 1, "#8f5c36");
  if (v !== 1) {
    px(ctx, x + 8, winTop - 1, 10, 8, "#2f1d14");
    px(ctx, x + 9, winTop, 8, 6, F.gold);
    px(ctx, x + 10, winTop + 1, 3, 2, "#ffe7a3");
    px(ctx, x + 12, winTop, 1, 6, "#2f1d14");
    px(ctx, x + 9, winTop + 3, 8, 1, "#2f1d14");
    px(ctx, x + 8, winTop + 6, 10, 2, "#4b2c1e");
    px(ctx, x + 8, winTop + 6, 10, 1, "#8f5c36");
  } else {
    // mill: circular saw blade emblem bolted to the wall
    blob(ctx, x + 12, base - 9, 4.5, 4.5, "#5c6569", "#9aa3a8", "#d7dee2");
    px(ctx, x + 11, base - 10, 3, 3, "#4e5559");
    px(ctx, x + 11, base - 10, 1, 1, "#d7dee2");
    px(ctx, x + 8, base - 14, 1, 2, "#c9d0d4");
    px(ctx, x + 12, base - 14, 1, 2, "#c9d0d4");
    px(ctx, x + 16, base - 10, 2, 1, "#c9d0d4");
    px(ctx, x + 7, base - 8, 2, 1, "#c9d0d4");
  }

  // chimney behind the roof
  const chX = v === 3 ? x - 18 : x + 9;
  const chTop = v === 3 ? base - 40 : base - 43;
  px(ctx, chX, chTop, v === 3 ? 8 : 6, 12, "#6c655c");
  px(ctx, chX - 1, chTop - 1, v === 3 ? 10 : 8, 2, "#4b453f");
  px(ctx, chX, chTop, 2, 9, "#8d877c");
  for (let i = 0; i < 2; i++) px(ctx, chX + (v === 3 ? 5 : 3), chTop + 4 + i * 4, 2, 1, "#4b453f");

  // pitched shingle roof
  fillPoly(ctx, [[x - 25, base - 18], [x - 15, base - 36], [x + 15, base - 36], [x + 25, base - 18]], roof.dark);
  fillPoly(ctx, [[x - 22, base - 19], [x - 14, base - 35], [x + 11, base - 35], [x + 19, base - 19]], roof.mid);
  fillPoly(ctx, [[x + 3, base - 35], [x + 11, base - 35], [x + 19, base - 19], [x + 8, base - 19]], roof.lit);
  // shingle courses (kept inside the roof slope)
  for (let i = 0; i < 5; i++) {
    const yy = base - 33 + i * 3;
    const t = (yy - (base - 35)) / 16;
    const half = Math.round(11 + t * 8);
    for (let sx = -half + 1 + (i % 2) * 2; sx < half - 2; sx += 6) {
      px(ctx, x + sx, yy, 3, 1, i % 2 === 0 ? roof.dark : "rgba(12,26,20,0.22)");
    }
  }
  // ridge cap, eave shadow, amber trim
  px(ctx, x - 17, base - 37, 34, 2, roof.lit);
  px(ctx, x - 16, base - 37, 12, 1, "#cfe8c0");
  px(ctx, x - 25, base - 19, 50, 2, roof.dark);
  px(ctx, x - 25, base - 19, 50, 1, roof.lit);
  px(ctx, x - 22, base - 17, 44, 1, roof.trim);

  // name board with pixel word, bolted over the eave above the door
  px(ctx, x - 14, base - 24, 28, 9, "#1c2f28");
  px(ctx, x - 14, base - 24, 28, 1, roof.trim);
  px(ctx, x - 14, base - 16, 28, 1, "#0b1411");
  px(ctx, x - 14, base - 24, 1, 9, "#0b1411");
  px(ctx, x + 13, base - 24, 1, 9, "#0b1411");
  drawPixelWord(ctx, label, x, base - 22, 1, "#f6e7c8", "#0b1411");
  px(ctx, x - 12, base - 23, 1, 1, roof.trim);
  px(ctx, x + 11, base - 23, 1, 1, roof.trim);

  // door step
  px(ctx, x - 6, base - 2, 12, 2, "#8d8474");
  px(ctx, x - 6, base - 2, 12, 1, "#b0a695");

  // rising wood smoke (translucent pixel puffs)
  const smX = v === 3 ? chX + 3 : chX + 3;
  blob(ctx, smX, chTop - 5, 3, 2.5, "rgba(236,242,230,0.28)", "rgba(244,248,238,0.34)");
  blob(ctx, smX + 4, chTop - 12, 4.5, 3.5, "rgba(236,242,230,0.2)", "rgba(244,248,238,0.26)");
  blob(ctx, smX + 9, chTop - 20, 5.5, 4, "rgba(236,242,230,0.12)", "rgba(244,248,238,0.2)");

  if (v === 2) {
    // amber pennant on a pole
    const fx = x - 23;
    px(ctx, fx, base - 60, 2, 42, "#3a2a22");
    px(ctx, fx, base - 60, 1, 42, "#6b5240");
    px(ctx, fx, base - 61, 2, 2, F.gold);
    fillPoly(ctx, [[fx + 2, base - 60], [fx + 16, base - 57], [fx + 2, base - 51]], F.amber);
    px(ctx, fx + 3, base - 59, 9, 1, F.gold);
    px(ctx, fx + 3, base - 56, 5, 1, "#c9853f");
  }
  if (v === 3) {
    // porch lantern beside the door
    px(ctx, x - 7, base - 16, 2, 2, "#2f2a2a");
    px(ctx, x - 8, base - 14, 4, 5, "#2f2a2a");
    px(ctx, x - 7, base - 13, 2, 3, "#ffd76a");
    px(ctx, x - 7, base - 13, 1, 1, "#fff3c4");
  }

  // foundation shrubs and grass
  blob(ctx, x - 24, base - 3, 6, 3, F.dark, F.mid, F.leaf);
  blob(ctx, x + 24, base - 3, 6, 3, F.dark, F.mid, F.leaf);
  forestFloorTuft(ctx, x - 22, base, 87.4 + v);
  forestFloorTuft(ctx, x + 22, base, 91.8 + v);
}

// ---- element: trail signpost -----------------------------------------------------------

function arrowBoard(
  ctx: Ctx,
  x: number,
  y: number,
  dir: number,
  text: string,
  board: string,
  edge: string,
  textCol: string,
): void {
  const w = pixelWordWidth(text, 1) + 7;
  const left = x - Math.round(w / 2);
  px(ctx, left, y, w, 8, board);
  px(ctx, left, y, w, 1, edge);
  px(ctx, left, y + 7, w, 1, "#241710");
  if (dir > 0) {
    fillPoly(ctx, [[left + w, y], [left + w + 5, y + 4], [left + w, y + 8]], board);
    line(ctx, left + w, y, left + w + 4, y + 3, edge, 1);
    line(ctx, left + w + 4, y + 4, left + w, y + 7, "#241710", 1);
  } else {
    fillPoly(ctx, [[left, y], [left - 5, y + 4], [left, y + 8]], board);
    line(ctx, left - 1, y, left - 5, y + 3, edge, 1);
    line(ctx, left - 4, y + 4, left, y + 7, "#241710", 1);
  }
  drawPixelWord(ctx, text, x - dir, y + 1, 1, textCol, "#241710");
  // nail heads
  px(ctx, left + 2, y + 3, 1, 1, "#241710");
  px(ctx, left + w - 3, y + 3, 1, 1, "#241710");
}

function drawSignpost(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  const woodBoard = { board: "#a06b3f", edge: "#d19a63", text: "#241710" };
  const greenBoard = { board: "#2f6b52", edge: "#57a377", text: "#f6e7c8" };
  px(ctx, x - 12, base - 2, 24, 2, "rgba(8,26,18,0.32)");
  // post
  px(ctx, x - 2, base - 39, 4, 39, "#7a5433");
  px(ctx, x - 2, base - 39, 1, 39, "#4b2c1e");
  px(ctx, x + 1, base - 39, 1, 39, "#b07a4d");
  px(ctx, x - 3, base - 41, 6, 2, "#96603c");
  px(ctx, x - 3, base - 41, 6, 1, "#c08a52");
  px(ctx, x - 2, base - 43, 4, 2, "#b07a4d");
  px(ctx, x - 2, base - 43, 2, 1, "#d19a63");
  // wood grain
  px(ctx, x, base - 30, 1, 4, "#5a3826");
  px(ctx, x - 1, base - 18, 1, 5, "#5a3826");
  px(ctx, x, base - 8, 1, 3, "#a06b3f");

  if (v === 0) {
    arrowBoard(ctx, x - 1, base - 37, 1, "TRAIL", woodBoard.board, woodBoard.edge, woodBoard.text);
    arrowBoard(ctx, x + 1, base - 28, -1, "CREEK", greenBoard.board, greenBoard.edge, greenBoard.text);
    px(ctx, x - 5, base - 19, 30, 8, "#1c2f28");
    px(ctx, x - 5, base - 19, 30, 1, "#57a377");
    drawPixelWord(ctx, "RDG", x + 8, base - 18, 1, "#f6e7c8", "#0b1411");
    // tiny amber trail blaze
    px(ctx, x - 1, base - 48, 4, 4, F.amber);
    px(ctx, x, base - 47, 2, 2, F.gold);
  } else if (v === 1) {
    arrowBoard(ctx, x + 1, base - 38, 1, "RIDGE", greenBoard.board, greenBoard.edge, greenBoard.text);
    arrowBoard(ctx, x - 1, base - 29, -1, "FALLS", woodBoard.board, woodBoard.edge, woodBoard.text);
    arrowBoard(ctx, x + 1, base - 20, 1, "CAMP", woodBoard.board, woodBoard.edge, woodBoard.text);
  } else if (v === 2) {
    arrowBoard(ctx, x, base - 36, 1, "GROVE", woodBoard.board, woodBoard.edge, woodBoard.text);
    arrowBoard(ctx, x, base - 26, -1, "MILL", greenBoard.board, greenBoard.edge, greenBoard.text);
    // perched finch on the cap
    const bx = x + 1;
    px(ctx, bx - 3, base - 48, 4, 3, F.amber);
    px(ctx, bx + 1, base - 50, 3, 3, F.amber);
    px(ctx, bx + 1, base - 48, 2, 1, F.gold);
    px(ctx, bx + 4, base - 49, 2, 1, F.gold);
    px(ctx, bx + 3, base - 49, 1, 1, F.barkDeep);
    px(ctx, bx - 5, base - 47, 2, 1, "#b97a3f");
    px(ctx, bx - 2, base - 45, 1, 1, F.barkDeep);
    px(ctx, bx + 1, base - 45, 1, 1, F.barkDeep);
  } else {
    arrowBoard(ctx, x - 1, base - 37, -1, "CREEK", woodBoard.board, woodBoard.edge, woodBoard.text);
    arrowBoard(ctx, x + 1, base - 28, 1, "TRAIL", greenBoard.board, greenBoard.edge, greenBoard.text);
    arrowBoard(ctx, x - 1, base - 19, -1, "CAMP", woodBoard.board, woodBoard.edge, woodBoard.text);
    // lantern crowning the post
    px(ctx, x - 4, base - 43, 8, 2, "#2f2a2a");
    px(ctx, x - 4, base - 43, 8, 1, "#5a5552");
    px(ctx, x - 3, base - 48, 6, 5, "#2f2a2a");
    px(ctx, x - 2, base - 47, 4, 4, F.gold);
    px(ctx, x - 1, base - 46, 2, 2, "#fff3c4");
    px(ctx, x - 1, base - 49, 2, 1, "#2f2a2a");
    px(ctx, x - 5, base - 45, 1, 1, "rgba(246,200,95,0.4)");
    px(ctx, x + 4, base - 45, 1, 1, "rgba(246,200,95,0.4)");
  }
  // vines & moss at the foot
  blob(ctx, x - 2, base - 4, 5, 3, F.mossDark, F.moss, F.mossLit);
  px(ctx, x - 4, base - 8, 1, 2, F.moss);
  forestFloorTuft(ctx, x + 2, base, 101.4 + v);
}

// ---- element: milepost / rail signal -----------------------------------------------------

function drawMilepost(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 10, base - 2, 20, 2, "rgba(8,26,18,0.32)");
  if (v === 2) {
    // old rail signal: creosote post, amber lamp, red semaphore blade
    px(ctx, x - 6, base - 3, 12, 3, "#6b6257");
    px(ctx, x - 6, base - 3, 12, 1, "#8d8474");
    px(ctx, x - 2, base - 42, 4, 40, "#3a2a22");
    px(ctx, x - 2, base - 42, 1, 40, "#241813");
    px(ctx, x + 1, base - 42, 1, 40, "#5c4232");
    // ladder rungs
    for (let yy = base - 8; yy > base - 26; yy -= 5) px(ctx, x - 4, yy, 8, 1, "#4a3a30");
    // counterweight lever
    px(ctx, x - 10, base - 22, 7, 3, "#2a2624");
    px(ctx, x - 11, base - 23, 3, 5, "#4a4542");
    // lamp housing
    px(ctx, x - 6, base - 44, 12, 13, "#262220");
    px(ctx, x - 6, base - 44, 12, 1, "#4a4542");
    px(ctx, x - 6, base - 32, 12, 1, "#151312");
    px(ctx, x - 7, base - 46, 14, 2, "#1a1817");
    px(ctx, x - 7, base - 46, 14, 1, "#3c3835");
    // amber lamp glow
    px(ctx, x - 5, base - 40, 10, 6, "#4a3420");
    blob(ctx, x, base - 37, 3.5, 3.5, "#b97a1f", F.gold, "#fff3c4");
    px(ctx, x - 8, base - 37, 2, 1, "rgba(246,200,95,0.35)");
    px(ctx, x + 7, base - 37, 2, 1, "rgba(246,200,95,0.35)");
    // semaphore blade (attached to the housing pivot)
    fillPoly(ctx, [[x + 4, base - 43], [x + 24, base - 50], [x + 25, base - 45], [x + 4, base - 38]], "#b23a35");
    fillPoly(ctx, [[x + 6, base - 42], [x + 23, base - 48], [x + 23, base - 46], [x + 6, base - 40]], "#d9533f");
    fillPoly(ctx, [[x + 17, base - 47], [x + 21, base - 48], [x + 22, base - 43], [x + 18, base - 42]], "#f6e7c8");
    px(ctx, x + 23, base - 50, 2, 1, "#f2836a");
    px(ctx, x + 1, base - 43, 5, 5, "#8a8f92");
    px(ctx, x + 2, base - 42, 2, 2, "#c9d0d4");
    // small number plate
    px(ctx, x - 4, base - 28, 8, 6, "#2f1d14");
    px(ctx, x - 3, base - 27, 6, 4, "#efe3c8");
    px(ctx, x - 1, base - 26, 2, 2, "#2f6b52");
    blob(ctx, x - 1, base - 4, 5, 3, F.mossDark, F.moss, F.mossLit);
    forestFloorTuft(ctx, x + 3, base, 111.2);
    return;
  }
  // milepost variants
  const label = v === 0 ? "1" : v === 1 ? "2" : "3";
  px(ctx, x - 2, base - 32, 4, 32, F.bark);
  px(ctx, x - 2, base - 32, 1, 32, F.barkDark);
  px(ctx, x + 1, base - 32, 1, 32, F.barkLit);
  px(ctx, x - 3, base - 2, 6, 2, F.barkDeep);
  // pyramid cap
  px(ctx, x - 3, base - 34, 6, 2, F.amber);
  px(ctx, x - 3, base - 34, 6, 1, F.gold);
  px(ctx, x - 2, base - 35, 4, 1, F.gold);
  px(ctx, x - 2, base - 35, 2, 1, "#fff0b0");
  // cream plate with mile number + KM
  px(ctx, x - 9, base - 31, 18, 14, "#2f1d14");
  px(ctx, x - 8, base - 30, 16, 12, F.cream);
  px(ctx, x - 8, base - 30, 16, 1, "#fff6e0");
  px(ctx, x - 8, base - 19, 16, 1, "#c9b58f");
  drawPixelWord(ctx, label, x, base - 29, 1, "#2f1d14");
  drawPixelWord(ctx, "KM", x, base - 22, 1, "#2f6b52");
  // amber reflector plate
  px(ctx, x - 5, base - 15, 10, 4, F.amber);
  px(ctx, x - 4, base - 14, 4, 1, "#ffe7a3");
  px(ctx, x - 5, base - 12, 10, 1, "#b97a3f");
  if (v === 3) {
    // lantern on top of the milepost
    px(ctx, x - 4, base - 42, 8, 2, "#2f2a2a");
    px(ctx, x - 3, base - 46, 6, 4, "#2f2a2a");
    px(ctx, x - 2, base - 45, 4, 3, F.gold);
    px(ctx, x - 1, base - 45, 2, 2, "#fff3c4");
    px(ctx, x - 2, base - 40, 4, 5, "#2f2a2a");
    px(ctx, x - 1, base - 39, 2, 3, F.gold);
    px(ctx, x - 2, base - 47, 4, 1, "#4a4542");
  }
  // mossy foot + grass
  blob(ctx, x - 1, base - 3, 5, 2.5, F.mossDark, F.moss, F.mossLit);
  forestFloorTuft(ctx, x, base, 117.6 + v);
}

// ---- element: wildflowers -----------------------------------------------------------------

function poppyBloom(ctx: Ctx, tx: number, ty: number): void {
  px(ctx, tx - 2, ty - 1, 5, 3, F.amber);
  px(ctx, tx - 1, ty - 2, 3, 1, F.gold);
  px(ctx, tx - 1, ty - 1, 2, 2, "#ffe08a");
  px(ctx, tx - 2, ty + 1, 1, 1, "#c9853f");
  px(ctx, tx + 2, ty + 1, 1, 1, "#c9853f");
  px(ctx, tx, ty + 1, 1, 1, "#b97a3f");
}

function coralBloom(ctx: Ctx, tx: number, ty: number): void {
  px(ctx, tx - 2, ty - 1, 5, 2, "#fb7185");
  px(ctx, tx - 1, ty - 2, 3, 1, "#ff9aa8");
  px(ctx, tx, ty - 1, 1, 2, F.gold);
  px(ctx, tx - 3, ty, 1, 1, "#e05a70");
  px(ctx, tx + 3, ty, 1, 1, "#e05a70");
}

function creamBloom(ctx: Ctx, tx: number, ty: number): void {
  px(ctx, tx - 1, ty - 2, 3, 3, "#f6efd9");
  px(ctx, tx, ty - 1, 1, 1, F.gold);
  px(ctx, tx - 2, ty, 1, 1, F.cream);
  px(ctx, tx + 2, ty, 1, 1, F.cream);
  px(ctx, tx, ty + 1, 1, 1, "#c9b58f");
}

function stemFlower(ctx: Ctx, x: number, base: number, dx: number, tipOffset: number, h: number, seed: number): void {
  const rootX = x + dx;
  const tipX = rootX + tipOffset;
  line(ctx, rootX, base, tipX, base - h, "#3f8552", 1);
  // stem leaves (touching the stem)
  const my = base - Math.round(h * 0.42);
  const mx = rootX + Math.round(tipOffset * 0.42);
  const side = seed % 2 === 0 ? 1 : -1;
  px(ctx, mx, my - 1, 1, 2, "#4f9a58");
  px(ctx, mx + side, my - 1, 1, 1, "#6ab862");
  px(ctx, mx + side * 2, my - 2, 1, 1, "#57ab63");
  px(ctx, mx - side, my + 1, 1, 1, "#3a7a4e");
  px(ctx, mx - side * 2, my + 1, 1, 1, "#4f9a58");
}

function foxglove(ctx: Ctx, x: number, base: number, h: number, dark: string, mid: string, seed: number): void {
  const bend = Math.round(Math.sin(seed) * 3);
  const tipX = x + bend;
  line(ctx, x, base, tipX, base - h, "#3f8352", 1);
  // basal rosette
  for (let i = 0; i < 6; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const reach = 3 + Math.floor(i / 2) * 2;
    px(ctx, x + side * reach, base - 2, 2, 1, i % 3 === 0 ? "#57ab63" : "#3f8a54");
    px(ctx, x + side * (reach + 1), base - 3, 2, 1, i % 3 === 0 ? "#6ab862" : "#4f9a58");
  }
  // stacked bell blossoms, alternating sides and attached to the stalk
  const bells = Math.floor(h * 0.46);
  for (let i = 0; i < bells; i++) {
    const yy = base - h + 2 + i * 2;
    const t = (base - yy) / h;
    const cx = x + Math.round(bend * t);
    const side = i % 2 === 0 ? -1 : 1;
    px(ctx, cx + side, yy, 3, 3, dark);
    px(ctx, cx + side * 2, yy + 1, 2, 1, mid);
    px(ctx, cx + side * 2, yy + 2, 2, 1, dark);
    px(ctx, cx + side, yy + 3, 2, 1, dark);
  }
  // top bud
  px(ctx, tipX - 1, base - h, 3, 2, mid);
  px(ctx, tipX, base - h - 1, 1, 1, mid);
  px(ctx, tipX - 1, base - h, 1, 1, "#ffe7a3");
}

function goldenrod(ctx: Ctx, x: number, base: number, dx: number, h: number, seed: number): void {
  const rootX = x + dx;
  const tipX = rootX + Math.round((hash(seed) - 0.5) * 5);
  line(ctx, rootX, base, tipX, base - h + 5, "#4f8a4e", 1);
  // plume of amber florets wrapped around the upper stalk
  for (let i = 0; i < 12; i++) {
    const r1 = hash(seed + i * 2.9);
    const r2 = hash(seed + i * 5.3 + 1.1);
    const u = 0.45 + (i / 12) * 0.6;
    const cx = Math.round(rootX + (tipX - rootX) * u + (r1 - 0.5) * 5);
    const cy = Math.round(base - h + 4 + (1 - u) * 10 + (r2 - 0.5) * 3);
    px(ctx, cx, cy, i % 3 === 0 ? 2 : 1, i % 4 === 0 ? 2 : 1, i % 3 === 0 ? F.gold : F.amber);
    if (i % 4 === 1) px(ctx, cx, cy - 1, 1, 1, "#ffe08a");
  }
  // side leaves
  px(ctx, rootX + (dx >= 0 ? 1 : -1), base - Math.round(h * 0.35), 2, 1, "#57ab63");
  px(ctx, rootX - (dx >= 0 ? 1 : -1), base - Math.round(h * 0.55), 2, 1, "#3f8a54");
}

function drawWildflowers(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  // grassy base clump so stems sit in foliage
  blob(ctx, x - 7, base - 1, 7, 2.2, F.dark, F.mid);
  blob(ctx, x + 7, base - 1, 7, 2.2, F.dark, F.mid, F.leaf);
  for (let i = 0; i < 5; i++) {
    const bx = x - 11 + i * 5 + (i % 2);
    px(ctx, bx, base - 4 - (i % 3), 1, 4 + (i % 3), i % 2 === 0 ? F.leaf : F.mid);
  }
  if (v === 0) {
    // golden poppy patch
    const stems: readonly [number, number, number][] = [
      [-11, -2, 11],
      [-6, 1, 16],
      [-2, -1, 12],
      [3, 2, 18],
      [7, -1, 13],
      [11, 1, 10],
    ];
    for (let i = 0; i < stems.length; i++) {
      const [dx, off, h] = stems[i]!;
      stemFlower(ctx, x, base, dx, off, h, i);
      poppyBloom(ctx, x + dx + off, base - h);
    }
    creamBloom(ctx, x - 9 + 1, base - 8);
    stemFlower(ctx, x, base, -9, 1, 7, 7);
  } else if (v === 1) {
    // foxglove spires
    foxglove(ctx, x - 6, base, 26, "#c2415a", "#fb7185", 1.3);
    foxglove(ctx, x + 5, base, 20, "#c9853f", "#f6c85f", 4.6);
    creamBloom(ctx, x - 13, base - 9);
    stemFlower(ctx, x, base, -13, 0, 9, 2);
    poppyBloom(ctx, x + 13, base - 8);
    stemFlower(ctx, x, base, 13, 0, 8, 3);
    coralBloom(ctx, x + 1, base - 11);
    stemFlower(ctx, x, base, 1, 0, 11, 4);
  } else if (v === 2) {
    // low cream + coral mix
    const stems: readonly [number, number, number][] = [
      [-11, -1, 9],
      [-7, 1, 13],
      [-3, 0, 10],
      [1, -1, 15],
      [5, 1, 11],
      [9, -1, 14],
      [12, 0, 8],
    ];
    for (let i = 0; i < stems.length; i++) {
      const [dx, off, h] = stems[i]!;
      stemFlower(ctx, x, base, dx, off, h, i);
      const tx = x + dx + off;
      const ty = base - h;
      if (i % 3 === 0) coralBloom(ctx, tx, ty);
      else if (i % 3 === 1) creamBloom(ctx, tx, ty);
      else poppyBloom(ctx, tx, ty);
    }
  } else {
    // goldenrod plumes
    goldenrod(ctx, x, base, -10, 17, 1.2);
    goldenrod(ctx, x, base, -4, 22, 2.7);
    goldenrod(ctx, x, base, 3, 19, 4.1);
    goldenrod(ctx, x, base, 9, 15, 5.8);
    poppyBloom(ctx, x + 13, base - 10);
    stemFlower(ctx, x, base, 13, 0, 10, 6);
    coralBloom(ctx, x - 14, base - 8);
    stemFlower(ctx, x, base, -14, 0, 8, 7);
    fernFrond(ctx, x - 2, base, -1, 8, 12, "#2a6e4c", "#3c8c58", "#8fd072", 1);
  }
}

// ---- element: timber trestle / bridge rail ------------------------------------------------

function trestlePost(ctx: Ctx, cx: number, base: number, top: number, w: number): void {
  const h = base - top;
  px(ctx, cx - Math.round(w / 2), top, w, h, F.bark);
  px(ctx, cx - Math.round(w / 2), top, 1, h, F.barkDark);
  px(ctx, cx + Math.round(w / 2) - 1, top, 1, h, F.barkLit);
  // footing stone
  px(ctx, cx - Math.round(w / 2) - 2, base - 2, w + 4, 2, "#6b6257");
  px(ctx, cx - Math.round(w / 2) - 2, base - 2, w + 4, 1, "#8d8474");
}

function brace(
  ctx: Ctx,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  col = "#7a5433",
  hi = "#a87645",
): void {
  line(ctx, x0, y0, x1, y1, F.barkDeep, 3);
  line(ctx, x0, y0, x1, y1, col, 2);
  line(ctx, x0, y0, x1, y1, hi, 1);
}

function trestleDeck(ctx: Ctx, x: number, y: number, halfW: number): void {
  // timber deck + steel rail with a bright top edge (classic rail-trail trestle)
  px(ctx, x - halfW, y - 3, halfW * 2, 2, "#596166");
  px(ctx, x - halfW, y - 3, halfW * 2, 1, "#9aa4aa");
  px(ctx, x - halfW, y - 1, halfW * 2, 3, "#a87645");
  px(ctx, x - halfW, y - 1, halfW * 2, 1, "#d19a63");
  px(ctx, x - halfW, y + 2, halfW * 2, 1, "#3c2418");
  // ties / plank joints
  for (let i = -halfW + 4; i < halfW - 3; i += 7) {
    px(ctx, x + i, y - 1, 1, 3, "#6b4229");
  }
  // bolts on the rail
  for (let i = -halfW + 6; i < halfW - 4; i += 14) {
    px(ctx, x + i, y - 2, 2, 2, "#3c4246");
  }
}

function drawTrestle(ctx: Ctx, x: number, base: number, variant: number): void {
  const v = wrapMod(variant, 4);
  px(ctx, x - 30, base - 2, 60, 2, "rgba(8,26,18,0.32)");
  if (v === 0) {
    // mid-height timber trestle: four posts, X-bracing, deck plus rail
    const deckY = base - 23;
    for (const px0 of [-24, -8, 8, 24]) trestlePost(ctx, x + px0, base, deckY, 4);
    brace(ctx, x - 22, base - 20, x - 10, base - 3);
    brace(ctx, x - 10, base - 20, x - 22, base - 3);
    brace(ctx, x + 10, base - 20, x + 22, base - 3);
    brace(ctx, x + 22, base - 20, x + 10, base - 3);
    px(ctx, x - 10, base - 12, 20, 2, "#6b4229");
    px(ctx, x - 10, base - 12, 20, 1, "#9a663c");
    px(ctx, x - 10, base - 4, 20, 2, "#6b4229");
    px(ctx, x - 10, base - 4, 20, 1, "#9a663c");
    // cap beam
    px(ctx, x - 28, deckY, 56, 3, "#6b4229");
    px(ctx, x - 28, deckY, 56, 1, "#b07a4d");
    trestleDeck(ctx, x, deckY - 1, 30);
    forestFloorTuft(ctx, x - 24, base, 121.4);
    forestFloorTuft(ctx, x + 24, base, 125.9);
  } else if (v === 1) {
    // low trestle bridge with open railings
    const deckY = base - 13;
    trestlePost(ctx, x - 25, base, deckY, 4);
    trestlePost(ctx, x + 25, base, deckY, 4);
    // low X lattice under the deck
    brace(ctx, x - 23, base - 10, x - 11, base - 3);
    brace(ctx, x - 11, base - 10, x - 23, base - 3);
    brace(ctx, x - 10, base - 10, x + 1, base - 3);
    brace(ctx, x, base - 10, x - 10, base - 3);
    brace(ctx, x, base - 10, x + 11, base - 3);
    brace(ctx, x + 11, base - 10, x + 1, base - 3);
    brace(ctx, x + 12, base - 10, x + 23, base - 3);
    brace(ctx, x + 23, base - 10, x + 12, base - 3);
    px(ctx, x - 10, base - 11, 20, 1, "#6b4229");
    px(ctx, x - 25, deckY, 50, 3, "#6b4229");
    px(ctx, x - 25, deckY, 50, 1, "#b07a4d");
    trestleDeck(ctx, x, deckY - 1, 30);
    // railings: posts + top rail
    for (const px0 of [-26, -13, 0, 13, 26]) {
      px(ctx, x + px0 - 1, deckY - 13, 3, 12, "#7a5433");
      px(ctx, x + px0 - 1, deckY - 13, 1, 12, "#4b2c1e");
      px(ctx, x + px0 + 1, deckY - 13, 1, 12, "#b07a4d");
    }
    px(ctx, x - 30, deckY - 15, 60, 3, "#96603c");
    px(ctx, x - 30, deckY - 15, 60, 1, "#d19a63");
    px(ctx, x - 30, deckY - 12, 60, 1, "#3c2418");
    forestFloorTuft(ctx, x - 26, base, 129.3);
  } else if (v === 2) {
    // tall trestle bent: three tall posts with deep cross bracing
    const deckY = base - 31;
    for (const px0 of [-20, 0, 20]) trestlePost(ctx, x + px0, base, deckY, 5);
    brace(ctx, x - 18, base - 27, x - 3, base - 3);
    brace(ctx, x - 3, base - 27, x - 18, base - 3);
    brace(ctx, x + 3, base - 27, x + 18, base - 3);
    brace(ctx, x + 18, base - 27, x + 3, base - 3);
    // horizontal girts
    px(ctx, x - 20, base - 16, 40, 2, "#6b4229");
    px(ctx, x - 20, base - 16, 40, 1, "#9a663c");
    px(ctx, x - 21, base - 6, 42, 2, "#6b4229");
    px(ctx, x - 21, base - 6, 42, 1, "#9a663c");
    px(ctx, x - 28, deckY, 56, 3, "#6b4229");
    px(ctx, x - 28, deckY, 56, 1, "#b07a4d");
    trestleDeck(ctx, x, deckY - 1, 30);
    blob(ctx, x - 20, base - 7, 5, 2.5, F.mossDark, F.moss, F.mossLit);
    forestFloorTuft(ctx, x + 20, base, 133.7);
    fernFrond(ctx, x - 26, base, -1, 8, 12, "#2a6e4c", "#3c8c58", "#8fd072", 2);
  } else {
    // stone abutments with a railed footbridge deck
    const deckY = base - 11;
    // abutments
    for (const sx of [-1, 1]) {
      const ax = x + sx * 24;
      px(ctx, ax - 7, base - 9, 14, 9, "#6b6257");
      px(ctx, ax - 7, base - 9, 14, 1, "#9a9387");
      px(ctx, ax - 7, base - 6, 14, 1, "#4e463e");
      px(ctx, ax - 7, base - 3, 14, 1, "#4e463e");
      px(ctx, ax - 3, base - 8, 1, 3, "#4e463e");
      px(ctx, ax + 2, base - 5, 1, 2, "#4e463e");
      px(ctx, ax - 1, base - 2, 1, 2, "#4e463e");
      blob(ctx, ax - 3, base - 9, 4, 2, F.mossDark, F.moss, F.mossLit);
    }
    // deck spanning the gap between abutments
    px(ctx, x - 20, deckY, 40, 3, F.deep);
    px(ctx, x - 22, deckY, 44, 3, "#a87645");
    px(ctx, x - 22, deckY, 44, 1, "#d19a63");
    for (let i = -20; i < 20; i += 5) px(ctx, x + i, deckY + 1, 1, 2, "#6b4229");
    px(ctx, x - 20, deckY + 3, 40, 1, "#3c2418");
    // railing posts and handrail
    for (const px0 of [-28, -17, -6, 6, 17, 28]) {
      px(ctx, x + px0 - 1, deckY - 12, 3, 12, "#7a5433");
      px(ctx, x + px0 - 1, deckY - 12, 1, 12, "#4b2c1e");
      px(ctx, x + px0 + 1, deckY - 12, 1, 12, "#b07a4d");
      px(ctx, x + px0 - 2, deckY - 13, 5, 1, "#c08a52");
    }
    px(ctx, x - 30, deckY - 13, 60, 3, "#96603c");
    px(ctx, x - 30, deckY - 13, 60, 1, "#d19a63");
    px(ctx, x - 30, deckY - 10, 60, 1, "#3c2418");
    px(ctx, x - 30, deckY - 6, 60, 2, "#7a5433");
    px(ctx, x - 30, deckY - 6, 60, 1, "#b07a4d");
    // dangling vine from the handrail
    px(ctx, x + 11, deckY - 9, 1, 6, "#3c8c58");
    px(ctx, x + 10, deckY - 7, 1, 2, F.leaf);
    px(ctx, x + 12, deckY - 5, 1, 2, F.leaf);
    forestFloorTuft(ctx, x - 25, base, 137.2);
    forestFloorTuft(ctx, x + 25, base, 141.8);
  }
}

// ---- forest wildlife + drifting leaves (dynamic) -----------------------------------

const FOREST_DEER_PALETTES = [
  { coat: F.barkLit, dark: F.bark, hi: F.barkHi, belly: F.cream },
  { coat: "#9a6a40", dark: "#6f4a2c", hi: "#c0905f", belly: F.cream },
  { coat: "#7a5234", dark: "#563824", hi: "#a47950", belly: "#e8dcc0" },
  { coat: "#b07e4c", dark: "#845a34", hi: "#d6a878", belly: "#f4ead2" },
];

// Forest deer between the redwoods (dynamic: does and fawns browse and lift
// their heads, stags stand alert with antlers, ears and tails flick).
function drawForestDeer(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = FOREST_DEER_PALETTES[wrapMod(variant, FOREST_DEER_PALETTES.length)];
  const stag = variant % 2 === 1;
  const grazing = !stag && !(t > 0 && Math.sin(t * 0.9 + variant * 1.3) > 0.25);
  const flick = t > 0 && Math.sin(t * 3.1 + variant) > 0.55 ? -1 : 0;
  const earFlick = t > 0 && Math.sin(t * 3.8 + variant * 0.7) > 0.5 ? 1 : 0;
  px(ctx, x - 17, base - 1, 37, 2, "rgba(18, 34, 26, 0.3)");
  // Ground ferns tucked under the hooves.
  for (const [fx, col] of [[-13, F.leaf], [12, F.mid], [-4, F.leaf]] as const) {
    px(ctx, x + fx, base - 3, 1, 3, col);
    px(ctx, x + fx - 1, base - 2, 3, 1, col);
  }
  // Slender legs with dark hooves, far pair shaded.
  px(ctx, x + 10, base - 16, 2, 16, pal.dark);
  px(ctx, x + 7, base - 17, 2, 17, pal.coat);
  px(ctx, x - 11, base - 16, 2, 16, pal.dark);
  px(ctx, x - 7, base - 17, 2, 17, pal.coat);
  for (const hx of [x + 10, x + 7, x - 11, x - 7]) px(ctx, hx, base - 2, 2, 2, "#241812");
  // Barrel body with a sun-dappled back and pale belly.
  px(ctx, x - 11, base - 27, 25, 11, pal.coat);
  px(ctx, x - 8, base - 29, 20, 13, pal.coat);
  px(ctx, x - 8, base - 29, 20, 2, pal.hi);
  px(ctx, x - 3, base - 27, 4, 2, pal.hi);
  px(ctx, x + 3, base - 25, 3, 2, pal.hi);
  px(ctx, x - 8, base - 19, 19, 2, pal.belly);
  px(ctx, x + 8, base - 26, 5, 4, pal.belly);
  px(ctx, x + 13, base - 27 + flick, 3, 4, pal.belly);
  px(ctx, x + 13, base - 27 + flick, 3, 1, "#ffffff");
  if (variant === 2) {
    // Fawn spots.
    for (const [sx, sy] of [[-4, -26], [1, -24], [5, -26], [-1, -22]]) {
      px(ctx, x + sx, base + sy, 2, 2, pal.belly);
    }
  }
  if (grazing) {
    line(ctx, x - 6, base - 25, x - 15, base - 14, pal.coat, 5);
    line(ctx, x - 5, base - 25, x - 14, base - 14, pal.hi, 1);
    px(ctx, x - 21, base - 15, 10, 8, pal.coat);
    px(ctx, x - 21, base - 15, 10, 1, pal.hi);
    px(ctx, x - 25, base - 11, 5, 4, pal.belly);
    px(ctx, x - 25, base - 10, 2, 2, "#241812");
    px(ctx, x - 18, base - 13, 1, 1, "#141008");
    px(ctx, x - 15, base - 17, 3, 3, pal.dark);
    px(ctx, x - 25, base - 2, 1, 2, F.leaf);
    px(ctx, x - 23, base - 3, 1, 3, F.light);
  } else {
    line(ctx, x - 6, base - 26, x - 10, base - 36, pal.coat, 5);
    line(ctx, x - 5, base - 26, x - 9, base - 36, pal.hi, 1);
    px(ctx, x - 17, base - 41, 11, 9, pal.coat);
    px(ctx, x - 17, base - 41, 11, 1, pal.hi);
    px(ctx, x - 21, base - 36, 5, 4, pal.belly);
    px(ctx, x - 21, base - 35, 2, 2, "#241812");
    px(ctx, x - 11, base - 38, 1, 1, "#141008");
    px(ctx, x - 10, base - 38, 1, 1, "#ffffff");
    px(ctx, x - 11, base - 45, 3, 5, pal.coat);
    px(ctx, x - 11, base - 45, 1, 4, pal.dark);
    px(ctx, x - 8 + earFlick, base - 45, 3, 5, pal.coat);
    px(ctx, x - 7 + earFlick, base - 44, 1, 4, pal.belly);
    if (stag) {
      const antler = "#c9b48f";
      line(ctx, x - 10, base - 44, x - 14, base - 55, antler, 1);
      line(ctx, x - 12, base - 49, x - 18, base - 52, antler, 1);
      line(ctx, x - 13, base - 52, x - 8, base - 57, antler, 1);
      line(ctx, x - 7, base - 44, x - 4, base - 56, antler, 1);
      line(ctx, x - 5, base - 50, x + 1, base - 54, antler, 1);
      line(ctx, x - 4, base - 55, x - 7, base - 59, antler, 1);
    }
  }
  // A little woodland fairy ring of mushrooms by the back hooves.
  if (variant % 2 === 0) {
    px(ctx, x + 14, base - 3, 1, 3, "#efe3c8");
    px(ctx, x + 12, base - 5, 5, 2, "#d9825a");
    px(ctx, x + 13, base - 5, 1, 1, "#f4ead2");
  }
}

const FOREST_OWL_PALETTES = [
  { body: "#8f5c36", shade: "#6b4229", wing: "#5a3620", bar: "#efe3c8", disc: "#efe3c8" },
  { body: "#a06a40", shade: "#7a4c2c", wing: "#684022", bar: "#f4ead2", disc: "#f4ead2" },
  { body: "#7a5234", shade: "#563824", wing: "#462c1c", bar: "#e8dcc0", disc: "#e8dcc0" },
  { body: "#96603a", shade: "#6f4428", wing: "#5e381f", bar: "#f6ecd6", disc: "#f6ecd6" },
];

// Spotted owl perched on a mossy stump (dynamic: slow head turns, blinks,
// ear tufts bob; t = 0 looks straight ahead with eyes open).
function drawForestOwl(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = FOREST_OWL_PALETTES[wrapMod(variant, FOREST_OWL_PALETTES.length)];
  const turn = t > 0 ? Math.round(Math.sin(t * 0.85 + variant * 1.4) * 2) : 0;
  const blink = t > 0 && Math.sin(t * 1.9 + variant) > 0.93;
  const tuft = t > 0 && Math.sin(t * 2.2 + variant) > 0.7 ? -1 : 0;
  // Mossy stump rooted on the forest floor.
  px(ctx, x - 9, base - 2, 19, 2, "rgba(18, 34, 26, 0.3)");
  px(ctx, x - 5, base - 13, 10, 11, "#5a3620");
  px(ctx, x - 5, base - 13, 3, 11, "#8f5c36");
  px(ctx, x + 2, base - 13, 3, 11, "#3f2516");
  px(ctx, x - 7, base - 15, 14, 3, "#6b4229");
  px(ctx, x - 7, base - 15, 14, 1, "#b47c4c");
  px(ctx, x - 6, base - 16, 5, 2, F.moss);
  px(ctx, x - 4, base - 17, 3, 1, F.mossLit);
  px(ctx, x + 2, base - 16, 4, 2, F.mossDark);
  px(ctx, x - 7, base - 2, 3, 2, "#6b4229");
  px(ctx, x + 4, base - 2, 4, 2, "#6b4229");
  // Feathered feet.
  px(ctx, x - 3, base - 17, 2, 2, F.amber);
  px(ctx, x + 1, base - 17, 2, 2, F.amber);
  // Rounded body, folded wing, barred chest.
  px(ctx, x - 7, base - 28, 14, 12, pal.body);
  px(ctx, x - 7, base - 28, 14, 1, pal.body);
  px(ctx, x + 3, base - 27, 4, 10, pal.wing);
  px(ctx, x + 4, base - 25, 2, 1, pal.bar);
  px(ctx, x + 4, base - 22, 2, 1, pal.bar);
  px(ctx, x + 4, base - 19, 2, 1, pal.bar);
  for (const [bx, by] of [[-5, -24], [-2, -22], [-4, -20], [-1, -18], [-5, -17], [1, -24], [0, -20]]) {
    px(ctx, x + bx, base + by, 2, 1, pal.bar);
  }
  // Broad head with facial disc, ear tufts and golden eyes.
  px(ctx, x - 8, base - 37 + tuft, 16, 10, pal.body);
  px(ctx, x - 9, base - 35 + tuft, 18, 6, pal.body);
  px(ctx, x - 8, base - 39 + tuft, 3, 3, pal.body);
  px(ctx, x + 5, base - 39 + tuft, 3, 3, pal.body);
  px(ctx, x - 7, base - 36 + tuft, 6, 7, pal.disc);
  px(ctx, x + 1, base - 36 + tuft, 6, 7, pal.disc);
  px(ctx, x - 2, base - 36 + tuft, 4, 2, pal.shade);
  if (blink) {
    px(ctx, x - 6 + turn, base - 33 + tuft, 4, 1, "#241812");
    px(ctx, x + 2 + turn, base - 33 + tuft, 4, 1, "#241812");
  } else {
    px(ctx, x - 6 + turn, base - 34 + tuft, 4, 4, F.gold);
    px(ctx, x + 2 + turn, base - 34 + tuft, 4, 4, F.gold);
    px(ctx, x - 5 + turn, base - 33 + tuft, 2, 3, "#1a120c");
    px(ctx, x + 3 + turn, base - 33 + tuft, 2, 3, "#1a120c");
    px(ctx, x - 6 + turn, base - 34 + tuft, 1, 1, "#fff7d6");
    px(ctx, x + 2 + turn, base - 34 + tuft, 1, 1, "#fff7d6");
  }
  px(ctx, x - 1 + turn, base - 31 + tuft, 2, 3, F.amber);
  px(ctx, x - 1 + turn, base - 31 + tuft, 1, 1, F.gold);
  // Tiny feather tuft bounce on the crest.
  px(ctx, x - 1, base - 41 + tuft, 2, 2, pal.bar);
}

const FOREST_SQUIRREL_PALETTES = [
  { fur: "#a05e42", dark: "#7a4432", hi: "#c98a62", belly: "#f4ead2" },
  { fur: "#8a8f99", dark: "#5f6570", hi: "#b8bec8", belly: "#efe3c8" },
  { fur: "#b47c4c", dark: "#845634", hi: "#d9aa7a", belly: "#f6ecd6" },
  { fur: "#6f4a34", dark: "#4a3022", hi: "#96694c", belly: "#e8dcc0" },
];

// Douglas squirrel perched on a log (dynamic: bushy tail swishes, cheeks
// nibble a pine nut, tufted ears twitch; t = 0 holds a calm nibble pose).
function drawForestSquirrel(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = FOREST_SQUIRREL_PALETTES[wrapMod(variant, FOREST_SQUIRREL_PALETTES.length)];
  const sway = t > 0 ? Math.round(Math.sin(t * 3.2 + variant) * 1.6) : 0;
  const flick = t > 0 && Math.sin(t * 2.1 + variant) > 0.7 ? -1 : 0;
  const nib = t > 0 && Math.sin(t * 9 + variant) > 0 ? 1 : 0;
  // Fallen log segment (grounded) the squirrel sits on.
  px(ctx, x - 15, base - 1, 31, 2, "rgba(18, 34, 26, 0.3)");
  px(ctx, x - 14, base - 7, 28, 6, "#6b4229");
  px(ctx, x - 14, base - 7, 28, 2, "#8f5c36");
  px(ctx, x - 14, base - 3, 28, 2, "#48291c");
  px(ctx, x - 14, base - 7, 3, 6, "#b47c4c");
  px(ctx, x + 9, base - 6, 5, 4, F.moss);
  px(ctx, x + 11, base - 5, 2, 1, F.mossLit);
  px(ctx, x - 7, base - 5, 1, 2, "#48291c");
  px(ctx, x - 1, base - 6, 1, 2, "#48291c");
  // Big tufted tail curling up behind the back.
  pixelCircle(ctx, x + 6, base - 12, 4, pal.fur);
  px(ctx, x + 5, base - 22, 5, 11, pal.fur);
  pixelCircle(ctx, x + 6 + Math.round(sway * 0.5), base - 24 + flick, 4, pal.fur);
  px(ctx, x + 5 + sway, base - 30 + flick, 4, 6, pal.fur);
  px(ctx, x + 6 + sway, base - 33 + flick, 3, 3, pal.fur);
  px(ctx, x + 7 + sway, base - 35 + flick, 2, 2, pal.hi);
  px(ctx, x + 4, base - 24, 2, 8, pal.hi);
  px(ctx, x + 8 + sway, base - 29 + flick, 1, 6, pal.dark);
  // Upright body with pale belly, haunches on the log.
  px(ctx, x - 4, base - 17, 8, 10, pal.fur);
  px(ctx, x - 3, base - 15, 5, 8, pal.belly);
  px(ctx, x - 4, base - 17, 2, 9, pal.hi);
  px(ctx, x - 6, base - 9, 6, 3, pal.fur);
  px(ctx, x - 6, base - 8, 7, 2, pal.dark);
  px(ctx, x + 2, base - 8, 4, 2, pal.dark);
  // Head nibbling a pine nut; tufted ears flick.
  const hy = base - 23 + nib;
  px(ctx, x - 6, hy, 8, 6, pal.fur);
  px(ctx, x - 6, hy, 8, 1, pal.hi);
  px(ctx, x - 8, hy + 3, 3, 3, pal.belly);
  px(ctx, x - 8, hy + 3, 1, 1, "#241812");
  px(ctx, x - 4, hy + 2, 2, 2, "#141008");
  px(ctx, x - 4, hy + 2, 1, 1, "#ffffff");
  px(ctx, x - 5, hy - 4, 2, 5, pal.fur);
  px(ctx, x - 5, hy - 5, 1, 2, pal.hi);
  px(ctx, x - 2, hy - 5 - (flick ? 1 : 0), 2, 6, pal.fur);
  px(ctx, x - 2, hy - 4, 1, 4, pal.belly);
  // Paws holding the nut.
  px(ctx, x - 4, base - 15 + nib, 5, 3, pal.fur);
  px(ctx, x - 4, base - 14 + nib, 3, 3, "#c9a05a");
  px(ctx, x - 3, base - 14 + nib, 2, 1, "#f0d9a8");
  px(ctx, x - 3, base - 13 + nib, 1, 1, "#7a5a2f");
  // Pine cone at the foot of the log.
  px(ctx, x + 10, base - 3, 4, 2, "#8a5a36");
  px(ctx, x + 11, base - 3, 2, 1, "#b47c4c");
}

// Pileated woodpecker on a redwood snag (dynamic: drumming bursts peck the
// bark, chips fly; between bursts it pauses and listens; t = 0 rests).
function drawForestWoodpecker(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  // Redwood snag rooted among ferns.
  px(ctx, x - 5, base - 1, 23, 2, "rgba(18, 34, 26, 0.3)");
  px(ctx, x + 2, base - 42, 9, 42, F.bark);
  px(ctx, x + 2, base - 42, 3, 42, F.barkLit);
  px(ctx, x + 9, base - 42, 2, 42, F.barkDark);
  px(ctx, x + 4, base - 44, 5, 2, F.bark);
  px(ctx, x - 2, base - 3, 15, 3, F.barkDark);
  px(ctx, x - 2, base - 4, 4, 2, F.bark);
  for (const [fx, col] of [[x - 5, F.leaf], [x - 7, F.mid]] as const) {
    px(ctx, fx, base - 4, 1, 4, col);
    px(ctx, fx - 1, base - 3, 3, 1, col);
  }
  // Old nest hollow in the snag.
  px(ctx, x + 5, base - 37, 4, 6, "#241812");
  px(ctx, x + 5, base - 37, 2, 5, "#16100c");
  // Drumming bursts: quick pecks for ~1 s, pause for ~2 s.
  const active = t > 0 && Math.sin(t * 1.7 + variant * 1.4) > 0.2;
  const peck = active ? Math.round(Math.max(0, Math.sin(t * 28)) * 2) : 0;
  const bob = active ? Math.round(Math.sin(t * 28 + 1) * 0.6) : 0;
  // Stiff tail braced against the trunk.
  px(ctx, x - 9, base - 26, 3, 8, "#1a1c22");
  px(ctx, x - 7, base - 19, 3, 5, "#1a1c22");
  px(ctx, x - 5, base - 15, 4, 2, "#1a1c22");
  px(ctx, x - 2, base - 13, 4, 2, "#1a1c22");
  // Black body with white wing panel and white belly stripe.
  px(ctx, x - 8, base - 33 + bob, 9, 13, "#1a1c22");
  px(ctx, x - 6, base - 31 + bob, 4, 8, "#efe3c8");
  px(ctx, x - 6, base - 29 + bob, 4, 1, "#1a1c22");
  px(ctx, x - 6, base - 26 + bob, 4, 1, "#1a1c22");
  px(ctx, x + 1, base - 31 + bob, 2, 9, "#efe3c8");
  px(ctx, x - 8, base - 33 + bob, 2, 12, "#2c2f38");
  // Clawed feet gripping the bark.
  px(ctx, x + 1, base - 27 + bob, 3, 1, "#8f8a82");
  px(ctx, x + 1, base - 24 + bob, 3, 1, "#8f8a82");
  // Head with the tall scarlet crest, white face stripe, yellow eye, long bill.
  const hx = x - 10 + peck;
  px(ctx, hx, base - 38 + bob, 8, 7, "#1a1c22");
  px(ctx, hx + 1, base - 42 + bob, 6, 4, "#d6493f");
  px(ctx, hx + 2, base - 43 + bob, 4, 1, "#f47a6b");
  px(ctx, hx + 2, base - 37 + bob, 4, 1, "#efe3c8");
  px(ctx, hx + 3, base - 36 + bob, 4, 3, "#efe3c8");
  px(ctx, hx + 4, base - 36 + bob, 1, 1, "#f6c85f");
  px(ctx, hx + 3, base - 36 + bob, 1, 1, "#141008");
  px(ctx, hx + 8, base - 35 + bob, 4, 2, "#5b6a78");
  px(ctx, hx + 8, base - 36 + bob, 2, 1, "#8b9aab");
  // Wood chips + impact flecks while drumming.
  if (active) {
    const chip = wrapMod(t * 1.25 + variant * 0.4, 1);
    px(ctx, x + 4 - Math.round(chip * 8), base - 29 + Math.round(chip * 11), 1, 1, "#d9b65f");
    px(ctx, x + 5 - Math.round(chip * 6), base - 32 + Math.round(chip * 14), 1, 1, "#f0d27a");
    px(ctx, x + 3 - Math.round(chip * 10), base - 26 + Math.round(chip * 8), 1, 1, "#c99a5f");
    if (peck >= 2) px(ctx, x + 1, base - 35 + bob, 2, 2, "#f6e2b0");
  }
}

const FOREST_BUTTERFLY_PALETTES = [
  { wing: "#f6c85f", inner: "#e0a458" },
  { wing: "#8fd072", inner: "#f6c85f" },
  { wing: "#f0a9c0", inner: "#ffe7a3" },
  { wing: "#7fd8e4", inner: "#f4ead2" },
];

// Sunlit butterflies dancing over forest wildflowers (dynamic: wings open and
// close, each butterfly loops around its own bloom; t = 0 shows open wings).
function drawForestButterflies(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = FOREST_BUTTERFLY_PALETTES[wrapMod(variant, FOREST_BUTTERFLY_PALETTES.length)];
  px(ctx, x - 14, base - 1, 29, 2, "rgba(18, 34, 26, 0.26)");
  // Fern + wildflower stems rooted on the forest floor.
  px(ctx, x - 11, base - 12, 1, 12, "#2f6b52");
  px(ctx, x - 15, base - 10, 3, 1, F.leaf);
  px(ctx, x - 14, base - 12, 3, 1, F.light);
  px(ctx, x - 10, base - 9, 3, 1, F.leaf);
  px(ctx, x - 10, base - 12, 3, 1, F.light);
  px(ctx, x + 4, base - 11, 1, 11, "#2f6b52");
  px(ctx, x + 1, base - 9, 3, 1, F.leaf);
  px(ctx, x + 5, base - 7, 3, 1, F.light);
  // Blooms.
  for (const [bx, by, c1, c2] of [
    [x + 4, base - 13, pal.wing, pal.inner],
    [x - 11, base - 14, pal.inner, pal.wing],
    [x + 11, base - 8, "#f1e4cf", "#f6c85f"],
  ] as const) {
    px(ctx, bx - 2, by, 5, 3, c1);
    px(ctx, bx - 1, by - 1, 3, 2, c2);
    px(ctx, bx, by + 1, 1, 2, "#2f6b52");
  }
  // Three butterflies flutter around the blooms.
  const count = variant % 2 === 0 ? 3 : 2;
  for (let i = 0; i < count; i++) {
    const bx =
      x + [-3, 6, 11][i]! + (t > 0 ? Math.round(Math.sin(t * 1.6 + i * 2.2 + variant) * 4) : 0);
    const by =
      base - 21 - i * 4 + (t > 0 ? Math.round(Math.sin(t * 3.2 + i * 1.3) * 2) : 0);
    const open = t > 0 ? Math.sin(t * 13 + i * 2.3 + variant) > -0.2 : true;
    const wing = i === 1 ? pal.inner : pal.wing;
    const inner = i === 1 ? pal.wing : pal.inner;
    px(ctx, bx, by - 2, 1, 5, "#241812");
    px(ctx, bx - 1, by - 4, 1, 2, "#241812");
    px(ctx, bx + 1, by - 4, 1, 2, "#241812");
    if (open) {
      px(ctx, bx - 4, by - 3, 4, 2, wing);
      px(ctx, bx + 1, by - 3, 4, 2, wing);
      px(ctx, bx - 3, by - 1, 3, 3, wing);
      px(ctx, bx + 1, by - 1, 3, 3, wing);
      px(ctx, bx - 3, by - 2, 2, 2, inner);
      px(ctx, bx + 2, by - 2, 2, 2, inner);
      px(ctx, bx - 4, by - 3, 1, 1, "#ffffff");
      px(ctx, bx + 4, by - 3, 1, 1, "#ffffff");
    } else {
      px(ctx, bx - 2, by - 3, 1, 5, wing);
      px(ctx, bx + 2, by - 3, 1, 5, wing);
      px(ctx, bx - 2, by - 1, 1, 2, inner);
      px(ctx, bx + 2, by - 1, 1, 2, inner);
    }
  }
  // A little ladybird crawling up the fern stem on variant 3.
  if (variant === 3) {
    px(ctx, x - 10, base - 6, 3, 2, "#d6493f");
    px(ctx, x - 9, base - 6, 1, 1, "#1a120c");
    px(ctx, x - 9, base - 8, 1, 2, "#1a120c");
  }
}

// Sapling with autumn leaves drifting down (dynamic: leaves detach from the
// golden crown, sway as they fall and settle on the forest floor before the
// next leaf lets go). t = 0 is a still, mid-drift frame.
function drawFallingLeaves(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  px(ctx, x - 12, base - 1, 27, 2, "rgba(18, 34, 26, 0.26)");
  // Young maple sapling rooted in the duff.
  px(ctx, x + 7, base - 31, 3, 31, F.bark);
  px(ctx, x + 7, base - 31, 1, 31, F.barkLit);
  px(ctx, x + 9, base - 31, 1, 31, F.barkDark);
  px(ctx, x + 3, base - 18, 5, 2, F.bark);
  px(ctx, x + 9, base - 24, 5, 2, F.bark);
  const leafCols = [F.amber, F.gold, "#e07a4f", F.lime];
  for (const [blobX, blobY, r, col] of [
    [x + 8, base - 33, 6, F.amber],
    [x + 3, base - 35, 4, F.gold],
    [x + 13, base - 34, 4, "#e07a4f"],
    [x + 6, base - 39, 4, F.gold],
    [x + 11, base - 39, 3, F.lime],
  ] as const) {
    pixelCircle(ctx, blobX, blobY, r, col);
  }
  pixelCircle(ctx, x + 7, base - 36, 3, "#ffe7a3");
  pixelCircle(ctx, x + 11, base - 35, 2, F.gold);
  // Fallen leaves gathered around the roots.
  for (const [lx, ly, c] of [
    [-8, -1, F.amber],
    [-3, -2, F.gold],
    [3, -1, "#e07a4f"],
    [12, -2, F.amber],
    [16, -1, F.gold],
  ] as const) {
    px(ctx, x + lx, base + ly, 3, 1, c);
    px(ctx, x + lx + 1, base + ly - 1, 1, 1, c);
  }
  // Drifting leaves: each loops from the crown to the ground on its own phase.
  for (let i = 0; i < 4; i++) {
    const p = wrapMod(t * 0.3 + i / 4 + variant * 0.09, 1);
    const sway = t > 0 ? Math.round(Math.sin(t * 2 + i * 1.9 + p * 6) * 3) : 0;
    const lx = x + 10 - i * 6 - Math.round(p * 10) + sway;
    const ly = base - 32 + Math.round(p * 30);
    const col = leafCols[(i + variant) % leafCols.length]!;
    ctx.save();
    ctx.globalAlpha = p > 0.88 ? Math.max(0.2, (1 - p) * 8) : 1;
    px(ctx, lx, ly, 3, 1, col);
    px(ctx, lx + 1, ly - 1, 1, 2, col);
    px(ctx, lx + 2, ly + 1, 1, 1, col);
    ctx.restore();
  }
}

// ---- element catalog ---------------------------------------------------------------

export const ELEMENTS: readonly BiomeElement[] = [
  {
    id: "redwood",
    // zone weights: trailhead, climb, ridge, creek, finish
    weights: [3, 4, 5, 4, 4],
    draw: (ctx, x, base, variant) => drawRedwood(ctx, x, base, variant),
  },
  {
    id: "cedar",
    weights: [3, 4, 4, 4, 3],
    draw: (ctx, x, base, variant) => drawCedar(ctx, x, base, variant),
  },
  {
    id: "fern_cluster",
    weights: [2, 2, 2, 3, 2],
    draw: (ctx, x, base, variant) => drawFernCluster(ctx, x, base, variant),
  },
  {
    id: "mushroom_log",
    weights: [2, 2, 1, 3, 2],
    draw: (ctx, x, base, variant) => drawMushroomLog(ctx, x, base, variant),
  },
  {
    id: "mossy_boulder",
    weights: [2, 2, 1, 3, 1],
    draw: (ctx, x, base, variant) => drawMossyBoulder(ctx, x, base, variant),
  },
  {
    id: "log_pile",
    weights: [1, 2, 1, 2, 1],
    draw: (ctx, x, base, variant) => drawLogPile(ctx, x, base, variant),
  },
  {
    id: "split_rail_fence",
    weights: [2, 2, 2, 2, 1],
    draw: (ctx, x, base, variant) => drawRailFence(ctx, x, base, variant),
  },
  {
    id: "trail_bench",
    weights: [1, 1, 1, 1, 2],
    draw: (ctx, x, base, variant) => drawBench(ctx, x, base, variant),
  },
  {
    id: "ranger_cabin",
    weights: [1, 1, 2, 1, 2],
    draw: (ctx, x, base, variant) => drawRangerCabin(ctx, x, base, variant),
  },
  {
    id: "trail_signpost",
    weights: [1, 1, 1, 1, 1],
    draw: (ctx, x, base, variant) => drawSignpost(ctx, x, base, variant),
  },
  {
    id: "milepost",
    weights: [1, 1, 1, 1, 2],
    draw: (ctx, x, base, variant) => drawMilepost(ctx, x, base, variant),
  },
  {
    id: "wildflowers",
    weights: [3, 1, 1, 2, 2],
    draw: (ctx, x, base, variant) => drawWildflowers(ctx, x, base, variant),
  },
  {
    id: "timber_trestle",
    weights: [1, 1, 1, 2, 1],
    draw: (ctx, x, base, variant) => drawTrestle(ctx, x, base, variant),
  },
  // ---- forest wildlife + drifting leaves (dynamic) ----
  {
    id: "deer",
    weights: [2, 2, 2, 2, 2],
    draw: (ctx, x, base, variant, anim) => drawForestDeer(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "owl",
    weights: [1, 1, 2, 2, 2],
    draw: (ctx, x, base, variant, anim) => drawForestOwl(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "squirrel",
    weights: [2, 2, 2, 2, 2],
    draw: (ctx, x, base, variant, anim) => drawForestSquirrel(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "woodpecker",
    weights: [1, 2, 2, 2, 1],
    draw: (ctx, x, base, variant, anim) => drawForestWoodpecker(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "butterflies",
    weights: [2, 2, 2, 2, 2],
    draw: (ctx, x, base, variant, anim) => drawForestButterflies(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "falling_leaves",
    weights: [2, 1, 2, 2, 2],
    draw: (ctx, x, base, variant, anim) => drawFallingLeaves(ctx, x, base, variant, animTime(anim)),
  },
];
