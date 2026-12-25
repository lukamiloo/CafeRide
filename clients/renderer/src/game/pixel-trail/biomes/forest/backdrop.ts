import { drawBirdFlock } from "../kit";
import { px, hash } from "../../pixel";
import type { Ctx } from "../../types";
import { F, fillPoly, blob, fernFrond } from "./shared";

// ---- far backdrop ----------------------------------------------------------

export function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  const top = baseY - 188; // local y of the top of the screen (-74 at baseY 114)

  // 1. Two hazy distant ridges: continuous trig terrain (never modulo snaps).
  for (let x = 0; x < 480; x += 2) {
    const wx = x + offPx * 0.02;
    const y = Math.round(
      baseY - 84 - Math.sin(wx * 0.019 + 0.6) * 9 - Math.sin(wx * 0.049 + 1.9) * 4 - Math.sin(wx * 0.008) * 5,
    );
    px(ctx, x, y, 2, baseY - y + 2, "#6aa695");
    px(ctx, x, y, 2, 2, "#8fc2ab");
  }
  for (let x = 0; x < 480; x += 2) {
    const wx = x + offPx * 0.04;
    const y = Math.round(
      baseY - 68 - Math.sin(wx * 0.025 + 2.3) * 9 - Math.sin(wx * 0.061 + 0.4) * 4 - Math.sin(wx * 0.011 + 1.1) * 3,
    );
    px(ctx, x, y, 2, baseY - y + 2, "#4f8f80");
    px(ctx, x, y, 2, 1, "#6ca898");
  }
  // Haze settling between far ridges.
  px(ctx, 0, baseY - 60, 480, 6, "rgba(214,236,214,0.2)");
  px(ctx, 0, baseY - 55, 480, 1, "rgba(232,245,226,0.3)");

  // 2. Pale far forest belt: world-indexed trunk slots rooted in a far floor.
  const farShift = offPx * 0.16;
  const farFloor = (x: number): number =>
    Math.round(baseY - 48 + Math.sin((x + farShift) * 0.03 + 1.3) * 3 + Math.sin((x + farShift) * 0.071) * 2);
  for (let x = 0; x < 480; x += 2) {
    const yf = farFloor(x);
    px(ctx, x, yf, 2, baseY - yf + 2, "#2f6f61");
  }
  // Far pale trunks (thin, slightly tapered, small root flare at the floor),
  // half-hidden by soft mossy tufts so they read as distant timber, not poles.
  const farKMin = Math.floor((farShift - 20) / 20) - 1;
  const farKMax = Math.ceil((farShift + 500) / 20) + 1;
  for (let k = farKMin; k <= farKMax; k++) {
    const h1 = hash(k * 1.91 + 3.7);
    const h2 = hash(k * 2.77 + 8.1);
    if (h2 < 0.22) continue;
    const tx = Math.round(k * 20 + h1 * 12 - farShift);
    if (tx < -8 || tx > 488) continue;
    const w = 2 + (h2 > 0.72 ? 1 : 0);
    const yb = farFloor(tx) + 2;
    const yTop = top + 40;
    px(ctx, tx, yTop, w, yb - yTop, h1 > 0.5 ? "#6a9c8d" : "#76a898");
    px(ctx, tx + w - 1, yTop, 1, yb - yTop, "#8dbca9");
    px(ctx, tx - 1, yb - 2, w + 2, 2, "#5f9184");
  }
  // World-indexed mid-canopy band breaks the pale far trunks into forest tiers
  // (canopy ceiling -> pale boles -> mid foliage -> boles -> misty floor).
  const fmShift = offPx * 0.17;
  const fmMin = Math.floor((fmShift - 34) / 22) - 1;
  const fmMax = Math.ceil((fmShift + 514) / 22) + 1;
  for (let k = fmMin; k <= fmMax; k++) {
    const cx = Math.round(k * 22 + hash(k * 2.71 + 1.8) * 12 - fmShift);
    if (cx < -34 || cx > 514) continue;
    const cy = top + 62 + Math.round(hash(k * 3.93 + 5.4) * 8);
    blob(
      ctx,
      cx,
      cy,
      14 + hash(k * 1.59 + 2.9) * 5,
      7 + hash(k * 4.37 + 6.3) * 4,
      "#2f6f61",
      "#3d8270",
      "#5fa18d",
    );
  }
  // Far canopy band (hides the trunk tops, spans the full top edge).
  for (let x = 0; x < 480; x += 4) {
    const wx = x + farShift;
    const bottom = top + 44 + Math.round(Math.sin(wx * 0.031 + 1.1) * 5 + Math.sin(wx * 0.077 + 0.4) * 3);
    px(ctx, x, top - 4, 4, bottom - (top - 4) + 2, "#357665");
  }
  const fcKMin = Math.floor((farShift - 34) / 19) - 1;
  const fcKMax = Math.ceil((farShift + 514) / 19) + 1;
  for (let k = fcKMin; k <= fcKMax; k++) {
    const cx = Math.round(k * 19 + hash(k * 2.13 + 0.9) * 12 - farShift);
    if (cx < -30 || cx > 510) continue;
    const cy = top + 40 + Math.round(hash(k * 3.41 + 4.4) * 9);
    blob(ctx, cx, cy, 13 + hash(k * 1.57 + 2.2) * 5, 9 + hash(k * 4.19 + 6.6) * 4, "#2f6f61", "#3a7e6d", "#559a87");
  }
  // Soft far understory clumps along the far floor break up the trunk bases.
  const fuShift = offPx * 0.2;
  const fuMin = Math.floor((fuShift - 24) / 15) - 1;
  const fuMax = Math.ceil((fuShift + 504) / 15) + 1;
  for (let k = fuMin; k <= fuMax; k++) {
    const cx = Math.round(k * 15 + hash(k * 1.61 + 2.4) * 8 - fuShift);
    if (cx < -24 || cx > 504) continue;
    const cy = Math.round(baseY - 49 + hash(k * 2.73 + 6.1) * 3);
    blob(ctx, cx, cy, 9 + hash(k * 3.37 + 0.9) * 4, 5 + hash(k * 4.13 + 3.2) * 3, "#2f6f61", "#3b7f6d", "#559a87");
  }
  // Mist pooling along the far forest floor.
  px(ctx, 0, baseY - 49, 480, 7, "rgba(208,234,214,0.2)");
  px(ctx, 0, baseY - 44, 480, 1, "rgba(228,244,226,0.28)");

  // 3. Mid forest ridge + far mist layer.
  for (let x = 0; x < 480; x += 2) {
    const wx = x + offPx * 0.3;
    const y = Math.round(baseY - 33 + Math.sin(wx * 0.036 + 1.2) * 4 + Math.sin(wx * 0.083 + 0.2) * 2);
    px(ctx, x, y, 2, baseY - y + 2, "#235a4e");
    px(ctx, x, y, 2, 1, "#357867");
  }

  // 4. Giant redwood trunks: mid (parallax 0.42) then near (parallax 0.78).
  // Mid-distance trunks are muted by aerial haze.
  const midShift = offPx * 0.42;
  const midKMin = Math.floor((midShift - 40) / 98) - 1;
  const midKMax = Math.ceil((midShift + 520) / 98) + 1;
  for (let k = midKMin; k <= midKMax; k++) {
    const r1 = hash(k * 1.37 + 0.3);
    const r2 = hash(k * 2.71 + 5.9);
    if (r2 < 0.1) continue;
    const cx = Math.round(k * 98 + r1 * 52 - midShift);
    if (cx < -30 || cx > 510) continue;
    const w = 14 + Math.round(hash(k * 3.93 + 1.7) * 10);
    const yb = baseY - 24 - Math.round(hash(k * 5.17 + 2.6) * 8);
    const yTop = top - 6;
    for (let y = yb; y >= yTop; y--) {
      const t = (yb - y) / (yb - yTop); // 0 base -> 1 top
      const half = Math.round((w / 2) * (1 - 0.16 * t));
      const flare = y > yb - 7 ? Math.round(3 * (1 - (yb - y) / 7)) : 0;
      const h = half + flare;
      px(ctx, cx - h, y, h * 2, 1, "#4f3a30");
      px(ctx, cx - h, y, Math.max(2, Math.round(h * 0.36)), 1, "#372823");
      px(ctx, cx + h - Math.max(2, Math.round(h * 0.32)), y, Math.max(2, Math.round(h * 0.32)), 1, "#775744");
      px(ctx, cx + h - 1, y, 1, 1, "#8f6c56");
    }
    // bark streaks + moss flush on lower shaded side
    const streakN = Math.round(w * 0.5);
    for (let i = 0; i < streakN; i++) {
      const s1 = hash(k * 7.1 + i * 3.7);
      const s2 = hash(k * 8.3 + i * 5.1 + 2.2);
      const sy = Math.round(yb - 8 - s1 * 84);
      const half = Math.round((w / 2) * (1 - 0.16 * ((yb - sy) / (yb - yTop))));
      const ox = Math.round((s2 * 2 - 1) * (half - 2));
      px(ctx, cx + ox, sy, 1, 5 + Math.floor(s1 * 8), ox < 0 ? "#2f221d" : "#5e4637");
    }
    for (let i = 0; i < 5; i++) {
      const s1 = hash(k * 4.7 + i * 2.9 + 1.4);
      const s2 = hash(k * 6.3 + i * 3.3 + 6.8);
      blob(ctx, cx - (w / 2) * 0.42 + s1 * 4, yb - 6 - s2 * 34, 4 + s1 * 2, 3 + s2 * 3, "#3a6a58", "#4f8468", "#6a9f7e");
    }
  }
  // Nearest giant redwoods: rich bark, furrows, knots, moss and sunlit flanks.
  const nearShift = offPx * 0.78;
  const nearKMin = Math.floor((nearShift - 70) / 158) - 1;
  const nearKMax = Math.ceil((nearShift + 550) / 158) + 1;
  for (let k = nearKMin; k <= nearKMax; k++) {
    const r1 = hash(k * 2.31 + 7.4);
    const r2 = hash(k * 3.77 + 1.2);
    if (r2 < 0.14) continue;
    const cx = Math.round(k * 158 + r1 * 84 - nearShift);
    const w = 26 + Math.round(hash(k * 4.53 + 3.8) * 12);
    if (cx < -w - 14 || cx > 480 + w + 14) continue;
    const yb = baseY - 5;
    const yTop = top - 8;
    const halfB = w / 2;
    const halfT = w * 0.36;
    const body = r2 > 0.55 ? "#60402c" : "#573927";
    // main trunk with flared roots
    for (let y = yb; y >= yTop; y--) {
      const t = (yb - y) / (yb - yTop);
      const halfF = Math.round(halfT + (halfB - halfT) * (1 - t));
      const flare = y > yb - 11 ? Math.round(10 * Math.pow((yb - y) / 11, 1.6)) : 0;
      const h = halfF + flare;
      px(ctx, cx - h, y, h * 2, 1, body);
      const shadeW = Math.max(3, Math.round(h * 0.34));
      px(ctx, cx - h, y, shadeW, 1, F.barkDark);
      px(ctx, cx - h, y, 2, 1, F.barkDeep);
      const litW = Math.max(3, Math.round(h * 0.3));
      px(ctx, cx + h - litW, y, litW, 1, F.barkLit);
      px(ctx, cx + h - 1, y, 2, 1, F.barkHi);
      if (y > yb - 9) px(ctx, cx + h - litW + 2, y, 2, 1, "#c9915c");
    }
    // root toes splaying over the undergrowth
    px(ctx, cx - Math.round(halfB) - 9, yb - 2, 8, 3, F.barkDark);
    px(ctx, cx - Math.round(halfB) - 7, yb - 3, 5, 2, body);
    px(ctx, cx + Math.round(halfB) + 2, yb - 2, 8, 3, F.barkLit);
    px(ctx, cx + Math.round(halfB) + 5, yb - 3, 4, 2, F.barkHi);
    // dark vertical furrows + lit bark plates
    for (let i = 0; i < 7; i++) {
      const s1 = hash(k * 5.13 + i * 2.37 + 0.6);
      const s2 = hash(k * 6.71 + i * 4.11 + 3.3);
      const s3 = hash(k * 7.57 + i * 1.93 + 8.2);
      const fy = Math.round(yb - 14 - s1 * 92);
      const t = (yb - fy) / (yb - yTop);
      const half = Math.round(halfT + (halfB - halfT) * (1 - t));
      const fx = cx + Math.round((s2 * 2 - 1) * (half - 3));
      const len = 10 + Math.floor(s3 * 20);
      const col = fx < cx ? F.barkDeep : s3 > 0.5 ? F.barkDark : "#a06b3f";
      for (let j = 0; j < len; j++) {
        const yy = fy - j;
        if (yy < yTop) break;
        const tt = (yb - yy) / (yb - yTop);
        const hh = Math.round(halfT + (halfB - halfT) * (1 - tt) + (yy > yb - 11 ? 10 * Math.pow((yb - yy) / 11, 1.6) : 0));
        const jx = Math.max(cx - hh + 2, Math.min(cx + hh - 3, fx + Math.round(Math.sin((k + i + j) * 0.8) * 1.1)));
        px(ctx, jx, yy, 2, 1, col);
      }
    }
    // Long bark plates: dark vertical furrows paired with a lit ridge.
    for (let i = 0; i < 5; i++) {
      const s1 = hash(k * 3.17 + i * 4.61 + 1.8);
      const s2 = hash(k * 5.83 + i * 2.27 + 6.4);
      const s3 = hash(k * 7.39 + i * 3.53 + 0.9);
      const fx = cx + Math.round((s1 * 2 - 1) * halfB * 0.62);
      const y0 = Math.round(yb - 10 - s2 * 46);
      const len = 20 + Math.floor(s3 * 18);
      for (let j = 0; j < len; j++) {
        const yy = y0 - j;
        if (yy < yTop) break;
        const tt = (yb - yy) / (yb - yTop);
        const hh = Math.round(halfT + (halfB - halfT) * (1 - tt));
        const jx = Math.max(cx - hh + 3, Math.min(cx + hh - 5, fx + Math.round(Math.sin((k + i + j) * 0.55) * 1.4)));
        px(ctx, jx, yy, 2, 1, F.barkDeep);
        px(ctx, jx + 2, yy, 1, 1, F.barkLit);
      }
    }
    // knots
    for (let i = 0; i < 2; i++) {
      const s1 = hash(k * 3.9 + i * 6.2 + 2.1);
      const s2 = hash(k * 8.4 + i * 2.6 + 5.5);
      const ky = Math.round(yb - 26 - s1 * 74);
      const tt = (yb - ky) / (yb - yTop);
      const half = Math.round(halfT + (halfB - halfT) * (1 - tt));
      const kx = cx + Math.round((s2 * 2 - 1) * (half - 8));
      px(ctx, kx - 2, ky - 4, 7, 8, F.barkDeep);
      px(ctx, kx - 1, ky - 3, 5, 6, body);
      px(ctx, kx, ky - 2, 3, 4, "#24140e");
      px(ctx, kx - 2, ky - 5, 5, 1, F.barkLit);
      px(ctx, kx + 3, ky - 3, 1, 5, F.barkLit);
    }
    // moss patches hugging the shaded flank and lower bole
    const patchY = [12, 24, 42, 64, 86];
    for (let i = 0; i < patchY.length; i++) {
      const s1 = hash(k * 4.31 + i * 3.17 + 4.9);
      const s2 = hash(k * 2.63 + i * 5.41 + 1.3);
      const py0 = yb - patchY[i]! - Math.round(s1 * 8);
      const tt = (yb - py0) / (yb - yTop);
      const half = Math.round(halfT + (halfB - halfT) * (1 - tt));
      const rx = Math.round(3 + s2 * 3);
      const ox = i < 2 ? -Math.max(0, half - rx - 2) : Math.round((s1 - 0.74) * (half - rx - 2));
      blob(ctx, cx + ox, py0, rx, Math.round(2.5 + s1 * 3), "#34583a", "#4f7e45", "#6f9c52");
      // ragged moss drips hanging below the patch
      px(ctx, cx + ox - 1, py0 + 4, 2, 3 + Math.round(s2 * 3), "#4f7e45");
      px(ctx, cx + ox + 1, py0 + 5, 1, 3, "#34583a");
    }
    // Heavy limb curving up into the overhead canopy (trunk -> crown link).
    if (r1 > 0.24) {
      const side = r1 > 0.6 ? 1 : -1;
      const ly = top + 88 + Math.round(r2 * 8);
      const sx0 = cx + side * Math.round(halfB * 0.72);
      const ex = sx0 + side * 24;
      const ey = top + 42;
      const cxp = sx0 + side * 20;
      const cyp = ly - 4;
      let qx = sx0;
      let qy = ly;
      for (let s = 1; s <= 6; s++) {
        const u = s / 6;
        const nx = (1 - u) * (1 - u) * sx0 + 2 * (1 - u) * u * cxp + u * u * ex;
        const ny = (1 - u) * (1 - u) * ly + 2 * (1 - u) * u * cyp + u * u * ey;
        const w0 = 5 - ((s - 1) / 6) * 2.2;
        const w1 = 5 - (s / 6) * 2.2;
        fillPoly(
          ctx,
          [
            [qx, qy - w0 / 2],
            [nx, ny - w1 / 2],
            [nx, ny + w1 / 2],
            [qx, qy + w0 / 2],
          ],
          side > 0 ? body : F.barkDark,
        );
        if (side > 0) {
          fillPoly(
            ctx,
            [
              [qx, qy - w0 / 2],
              [nx, ny - w1 / 2],
              [nx, ny - w1 / 2 + 1.4],
              [qx, qy - w0 / 2 + 1.4],
            ],
            F.barkLit,
          );
        }
        qx = nx;
        qy = ny;
      }
      // leafy elbow where the limb meets the canopy underside
      blob(ctx, ex, ey + 3, 9, 6, "#143f33", "#215a43", "#348057");
    }
  }

  // 5. Connected overhead canopy: solid core band + world-indexed clumps.
  const cShift = offPx * 0.52;
  for (let x = 0; x < 480; x += 2) {
    const wx = x + cShift;
    const bottom = top + 42 + Math.round(Math.sin(wx * 0.045) * 3 + Math.sin(wx * 0.11 + 1) * 2);
    px(ctx, x, top - 8, 2, bottom - (top - 8), "#123c30");
  }
  // A: back layer, world-indexed dense dark masses (every x stays covered).
  const caMin = Math.floor((cShift - 44) / 18) - 1;
  const caMax = Math.ceil((cShift + 524) / 18) + 1;
  for (let k = caMin; k <= caMax; k++) {
    const cx = Math.round(k * 18 + hash(k * 1.71 + 0.4) * 10 - cShift);
    if (cx < -34 || cx > 514) continue;
    const cy = top + 34 + Math.round(hash(k * 2.93 + 3.1) * 10);
    blob(
      ctx,
      cx,
      cy,
      16 + hash(k * 3.37 + 7.2) * 4,
      12 + hash(k * 4.61 + 1.6) * 5,
      "#123c30",
      "#194a39",
      "#225c45",
    );
  }
  // B: mid layer, brighter leafy clusters drifting a touch faster.
  const cbShift = cShift * 1.07;
  const cbMin = Math.floor((cbShift - 40) / 27) - 1;
  const cbMax = Math.ceil((cbShift + 520) / 27) + 1;
  for (let k = cbMin; k <= cbMax; k++) {
    const rr = hash(k * 5.71 + 2.8);
    if (rr < 0.18) continue;
    const cx = Math.round(k * 27 + hash(k * 2.17 + 9.3) * 22 - cbShift);
    if (cx < -30 || cx > 510) continue;
    const cy = top + 22 + Math.round(hash(k * 3.87 + 4.4) * 18);
    blob(
      ctx,
      cx,
      cy,
      11 + hash(k * 1.49 + 6.1) * 5,
      8 + hash(k * 4.09 + 2.7) * 4,
      "#184838",
      "#236047",
      rr > 0.55 ? "#3f8c5a" : "#2f7651",
    );
  }
  // C: sunlit golden-green crests toward the sun (upper right).
  const ccShift = cShift * 1.13;
  const ccMin = Math.floor((ccShift - 30) / 43) - 1;
  const ccMax = Math.ceil((ccShift + 510) / 43) + 1;
  for (let k = ccMin; k <= ccMax; k++) {
    const rr = hash(k * 6.13 + 1.9);
    if (rr < 0.34) continue;
    const cx = Math.round(k * 43 + hash(k * 3.31 + 5.2) * 26 - ccShift);
    if (cx < -24 || cx > 504) continue;
    const cy = top + 14 + Math.round(hash(k * 2.57 + 8.8) * 26);
    blob(ctx, cx, cy, 6 + rr * 4, 4 + rr * 3, "#236047", "#378257", rr > 0.6 ? "#9cc468" : "#62a861");
    if (rr > 0.72) px(ctx, cx + 3, cy - 2, 2, 1, "#d9d67a");
  }
  // D: hanging leaf fringes + vines draped from the canopy underside. Their
  // tops start inside the guaranteed canopy silhouette (>= top + 44).
  const cfShift = cShift * 1.05;
  const cfMin = Math.floor((cfShift - 30) / 17) - 1;
  const cfMax = Math.ceil((cfShift + 510) / 17) + 1;
  for (let k = cfMin; k <= cfMax; k++) {
    const rr = hash(k * 4.77 + 6.6);
    if (rr < 0.28) continue;
    const cx = Math.round(k * 17 + hash(k * 3.13 + 1.1) * 11 - cfShift);
    if (cx < -16 || cx > 496) continue;
    const cy = top + 42 + Math.round(hash(k * 2.29 + 0.7) * 7);
    const rx = 4 + hash(k * 5.23 + 3.4) * 3;
    blob(ctx, cx, cy, rx, 4 + hash(k * 1.87 + 2.1) * 2, "#143f33", "#215a43", rr > 0.6 ? "#3c8a59" : "#2c6f4d");
    if (rr > 0.52) {
      // drooping leaf tip connected to the fringe
      px(ctx, cx - 1, cy + 5, 2, 3, "#1a4a39");
      px(ctx, cx, cy + 8, 1, 2, "#2f7651");
      if (rr > 0.78) px(ctx, cx, cy + 10, 1, 1, "#6fae5a");
    }
  }
  const cvShift = cShift * 1.02;
  const cvMin = Math.floor((cvShift - 20) / 29) - 1;
  const cvMax = Math.ceil((cvShift + 504) / 29) + 1;
  for (let k = cvMin; k <= cvMax; k++) {
    const rr = hash(k * 3.61 + 4.2);
    if (rr < 0.46) continue;
    const vx = Math.round(k * 29 + hash(k * 2.03 + 7.7) * 20 - cvShift);
    if (vx < -6 || vx > 486) continue;
    const vy0 = top + 44 + Math.round(hash(k * 4.41 + 2.9) * 4);
    const len = 10 + Math.round(rr * 24);
    px(ctx, vx, vy0, 1, len, "#1b4a39");
    for (let j = 4; j < len; j += 6) {
      const side = (j / 6) % 2 === 0 ? 1 : -1;
      px(ctx, vx + side, vy0 + j, 2, 1, side > 0 ? "#357f54" : "#2c6f4d");
      if (j + 2 < len) px(ctx, vx + side * 2, vy0 + j + 1, 1, 1, "#4f9b5c");
    }
    px(ctx, vx - 1, vy0 + len, 3, 2, "#2f7651");
    px(ctx, vx, vy0 + len + 2, 1, 2, "#6fae5a");
  }

  // 6. Valley mist drifting between the trunks, then the near undergrowth.
  const mistShift = offPx * 0.5;
  const miMin = Math.floor((mistShift - 90) / 150) - 1;
  const miMax = Math.ceil((mistShift + 570) / 150) + 1;
  for (let k = miMin; k <= miMax; k++) {
    const cx = Math.round(k * 150 + hash(k * 2.41 + 5.1) * 70 - mistShift);
    if (cx < -90 || cx > 570) continue;
    const cy = Math.round(baseY - 34 + hash(k * 3.73 + 1.8) * 12);
    px(ctx, cx - 46, cy, 92, 3, "rgba(216,238,220,0.12)");
    px(ctx, cx - 30, cy - 3, 60, 3, "rgba(216,238,220,0.1)");
    px(ctx, cx - 18, cy + 3, 38, 2, "rgba(216,238,220,0.11)");
    px(ctx, cx - 10, cy - 2, 22, 1, "rgba(240,250,236,0.14)");
  }

  // 7. Near undergrowth strip: continuous bumpy band that tucks in the roots.
  const uShift = offPx * 0.92;
  for (let x = 0; x < 480; x += 2) {
    const wx = x + uShift;
    const y = Math.round(baseY - 8 + Math.sin(wx * 0.05 + 0.5) * 2 + Math.sin(wx * 0.13) * 1.5);
    px(ctx, x, y, 2, baseY - y + 2, "#133a2e");
  }
  const uMin = Math.floor((uShift - 30) / 19) - 1;
  const uMax = Math.ceil((uShift + 510) / 19) + 1;
  for (let k = uMin; k <= uMax; k++) {
    const rr = hash(k * 2.83 + 1.6);
    if (rr < 0.14) continue;
    const cx = Math.round(k * 19 + hash(k * 3.19 + 4.4) * 12 - uShift);
    if (cx < -30 || cx > 510) continue;
    const cy = baseY - 6 - Math.round(hash(k * 4.27 + 2.2) * 6);
    blob(
      ctx,
      cx,
      cy,
      12 + hash(k * 1.99 + 7.3) * 5,
      7 + hash(k * 5.33 + 3.9) * 4,
      "#123a2d",
      "#1c4f3a",
      rr > 0.5 ? "#3f8555" : "#2b6a48",
    );
    if (rr > 0.62) {
      // amber grass seed heads / tiny blossoms catching the light
      px(ctx, cx + 3, cy - 7, 1, 3, "#4f9a58");
      px(ctx, cx + 2, cy - 9, 3, 2, rr > 0.8 ? F.gold : F.amber);
    }
  }
  // Small ferns rooted in the undergrowth fringe.
  const ufMin = Math.floor((uShift - 30) / 37) - 1;
  const ufMax = Math.ceil((uShift + 520) / 34) + 1;
  for (let k = ufMin; k <= ufMax; k++) {
    const rr = hash(k * 3.93 + 5.7);
    if (rr < 0.4) continue;
    const fx = Math.round(k * 37 + hash(k * 2.67 + 0.8) * 18 - uShift);
    if (fx < -20 || fx > 500) continue;
    const rootY = baseY - 7;
    const h = 9 + Math.round(rr * 7);
    fernFrond(ctx, fx, rootY, -1, h * 0.95, h, "#2a6e4c", "#347c52", "#62a860", 0);
    fernFrond(ctx, fx, rootY, 1, h * 0.9, h * 0.9, "#2a6e4c", "#3a8656", "#7dbb66", 1);
    fernFrond(ctx, fx, rootY, 1, h * 0.45, h * 1.25, "#276847", "#3a8656", "#8fc76c", 2);
  }

  // 8. Warm sun shafts slanting down-left from the sun (subtle, translucent).
  const sunLY = 34 - 74;
  const beams: readonly [number, number, number, number, number][] = [
    // apexX, apexHalfW, endX, endHalfW, alpha
    [330, 7, 24, 30, 0.055],
    [356, 9, 108, 34, 0.05],
    [396, 8, 206, 30, 0.05],
    [426, 6, 296, 26, 0.045],
    [452, 4, 388, 18, 0.04],
  ];
  for (const [ax, aw, ex, ew, alpha] of beams) {
    fillPoly(
      ctx,
      [
        [ax - aw, sunLY],
        [ax + aw, sunLY],
        [ex + ew, baseY - 6],
        [ex - ew, baseY - 6],
      ],
      `rgba(255,236,170,${alpha})`,
    );
    fillPoly(
      ctx,
      [
        [ax - aw * 0.35, sunLY],
        [ax + aw * 0.35, sunLY],
        [ex + ew * 0.35, baseY - 6],
        [ex - ew * 0.35, baseY - 6],
      ],
      `rgba(255,244,200,${alpha * 0.8})`,
    );
  }

  // 9. World-indexed drifting leaves and fireflies (stable slots).
  const leafShift = offPx * 1.12;
  const lkMin = Math.floor((leafShift - 20) / 41) - 1;
  const lkMax = Math.ceil((leafShift + 500) / 41) + 1;
  const leafCols = [F.amber, F.gold, "#c97a3a", "#9cc46a", "#e6b765", "#d98f3f"];
  for (let k = lkMin; k <= lkMax; k++) {
    const rr = hash(k * 2.71 + 3.4);
    if (rr < 0.28) continue;
    const lx = Math.round(k * 41 + hash(k * 4.13 + 6.2) * 28 - leafShift);
    if (lx < -6 || lx > 486) continue;
    const ly = Math.round(top + 62 + hash(k * 3.57 + 1.9) * 124);
    const col = leafCols[Math.floor(hash(k * 5.31 + 0.6) * leafCols.length)] ?? F.amber;
    px(ctx, lx, ly, 2, 1, col);
    if (rr > 0.58) px(ctx, lx + 1, ly - 1, 2, 1, col);
    if (rr > 0.82) px(ctx, lx - 1, ly + 1, 1, 1, "#8a5a38");
  }
  const flyShift = offPx * 0.62;
  const fkMin = Math.floor((flyShift - 14) / 67) - 1;
  const fkMax = Math.ceil((flyShift + 494) / 67) + 1;
  for (let k = fkMin; k <= fkMax; k++) {
    const rr = hash(k * 4.19 + 2.3);
    if (rr < 0.42) continue;
    const fx = Math.round(k * 67 + hash(k * 2.47 + 7.1) * 38 - flyShift);
    if (fx < -6 || fx > 486) continue;
    const fy = Math.round(top + 84 + hash(k * 6.07 + 1.2) * 78);
    px(ctx, fx - 1, fy, 3, 1, "rgba(246,200,95,0.2)");
    px(ctx, fx, fy - 1, 1, 3, "rgba(246,200,95,0.2)");
    px(ctx, fx - 1, fy - 1, 3, 3, "rgba(246,200,95,0.12)");
    px(ctx, fx, fy, 1, 1, rr > 0.72 ? "#fff3c4" : "#ffe08a");
  }

  // 10. A few small birds gliding above the canopy line.
  drawBirdFlock(ctx, offPx, 5, "#f6f8ea", "#bcd6c6", top + 8);
}
