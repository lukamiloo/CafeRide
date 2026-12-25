import { hash, line, pixelCircle, px, wrapMod } from "./pixel";
import { drawHeartbeatVignette } from "./feedback";
import type { Biome, BiomeId, Ctx, VisualState, WorldInfo } from "./types";
import { effortColorForPower, VISUAL_PX_PER_M } from "./world";

export const TRAIL_WIDTH = 480;
export const TRAIL_HEIGHT = 270;
// Road sits a little higher than mid-canvas so the foreground owns more of the
// frame (less sky/backdrop) and taller roadside buildings have room to rise.
export const ROAD_Y = 188;
const BIKE_X = 158;

// Side-view terrain tilts with the route's real grade: screen slope (dy/dx)
// per percent. Pivot is Cade's wheel contact, so the ground rises ahead on
// climbs and falls away on descents while the rider stays anchored on screen.
const SLOPE_PER_PCT = 0.024;
const MAX_SLOPE = 0.13;

// Pulled-back side camera: world spacing and scroll scale by VIEW_SCALE so
// more of the route fits on screen. Cade is drawn smaller (RIDER_SCALE) while
// roadside buildings/trees are drawn larger (per-biome prop scale) so houses
// read at a believable scale relative to the rider.
const VIEW_SCALE = 0.8;
const RIDER_SCALE = 0.64;
const BEAN_SCALE = 0.9;
const LANDMARK_SCALE = 1;
const SCENERY_SPACING = 168;
const SCENERY_GAP_CHANCE = 0.1;
const PROP_SCALE_BY_BIOME: Record<BiomeId, number> = {
  city: 1.35,
  brew: 1.5,
  pine: 1.6,
  aurora: 1.65,
  neon: 1.4,
};

function terrainSlope(gradePct: number): number {
  return Math.max(-MAX_SLOPE, Math.min(MAX_SLOPE, gradePct * SLOPE_PER_PCT));
}

function terrainY(x: number, slope: number): number {
  return ROAD_Y - slope * (x - BIKE_X);
}

export function drawSky(
  ctx: Ctx,
  b: Biome,
  t: number,
  reduced: boolean,
  scrollPx: number,
): void {
  const bands = b.sky;
  const bandH = Math.ceil((ROAD_Y - 8) / bands.length);
  for (let i = 0; i < bands.length; i++) {
    px(ctx, 0, i * bandH, TRAIL_WIDTH, bandH + 1, bands[i]);
  }
  for (let i = 1; i < bands.length; i++) {
    const y = i * bandH;
    for (let x = (i % 2) * 2; x < TRAIL_WIDTH; x += 4) px(ctx, x, y, 1, 1, bands[i - 1]);
  }

  if (b.stars) {
    for (let i = 0; i < 46; i++) {
      const sx = Math.floor(hash(i * 2.17) * TRAIL_WIDTH);
      const sy = Math.floor(hash(i * 5.31 + 2) * (ROAD_Y * 0.62));
      const twinkle = reduced || Math.sin(t * 1.4 + i * 1.7) > -0.35;
      if (!twinkle) continue;
      const size = i % 7 === 0 ? 2 : 1;
      px(ctx, sx, sy, size, size, i % 5 === 0 ? "#f6c85f" : "#dce9ff");
    }
  }

  if (b.id === "aurora") {
    const auroraBands = [
      { color: "#4fd1c5", base: 36, amp: 7, alpha: 0.42 },
      { color: "#7c5cff", base: 48, amp: 9, alpha: 0.34 },
      { color: "#5eead4", base: 28, amp: 5, alpha: 0.28 },
    ];
    const time = reduced ? 0 : t;
    const drift = scrollPx * 0.035 + time * 8;
    for (const band of auroraBands) {
      ctx.globalAlpha = band.alpha;
      for (let x = 0; x < TRAIL_WIDTH; x += 3) {
        const y =
          band.base +
          Math.sin((x + drift) * 0.035 + time * 0.25) * band.amp +
          Math.sin((x - time * 22) * 0.08) * 2;
        px(ctx, x, y, 3, 5, band.color);
        px(ctx, x, y + 5, 3, 2, band.color);
      }
      ctx.globalAlpha = 1;
    }
  }

  if (b.id === "neon") {
    pixelCircle(ctx, b.sunX, b.sunY, b.sunR, b.sun);
    for (let y = b.sunY + 3; y < b.sunY + b.sunR; y += 4) {
      px(ctx, b.sunX - b.sunR, y, b.sunR * 2 + 1, 1, b.sky[3]);
    }
  } else {
    pixelCircle(ctx, b.sunX, b.sunY, b.sunR, b.sun);
    if (b.id === "brew") {
      px(ctx, b.sunX - 18, b.sunY + 16, 37, 2, "rgba(255,231,163,0.3)");
      px(ctx, b.sunX - 10, b.sunY + 21, 21, 1, "rgba(255,231,163,0.22)");
    }
  }

  const cloudMode = b.id === "neon" ? "none" : b.id === "aurora" ? "thin" : "puff";
  if (cloudMode !== "none") {
    const drift = reduced ? 0 : 1.5;
    const off = wrapMod(scrollPx * 0.08 + t * drift, 190);
    for (let k = 0; k < 6; k++) {
      const cx = Math.floor(k * 190 + 40 - off);
      const cy = 32 + (k % 3) * 28;
      if (cx < -60 || cx > TRAIL_WIDTH + 60) continue;
      const col = b.cloudTint;
      if (cloudMode === "thin") {
        px(ctx, cx, cy, 26, 2, col);
        px(ctx, cx + 6, cy - 2, 15, 2, col);
      } else {
        px(ctx, cx, cy, 25, 4, col);
        px(ctx, cx + 5, cy - 3, 14, 4, col);
        px(ctx, cx + 12, cy + 4, 11, 2, col);
      }
    }
  }
}

// Which route section a world distance falls in (0-based). Used to theme the
// roadside scenery per district so the route reads as distinct places on a map.
function zoneAt(info: WorldInfo, worldM: number): number {
  const sections = info.trail.sections;
  for (let i = 0; i < sections.length; i++) {
    if (worldM >= sections[i].startM && worldM < sections[i].endM) return i;
  }
  return Math.max(0, sections.length - 1);
}

function drawProps(
  ctx: Ctx,
  b: Biome,
  info: WorldInfo,
  scrollPx: number,
  slope: number,
): void {
  const spacing = SCENERY_SPACING;
  const margin = 110;
  const baseScale = PROP_SCALE_BY_BIOME[b.id] ?? 1.4;
  const currentM = scrollPx / VISUAL_PX_PER_M;
  const kMin = Math.floor((scrollPx - (BIKE_X + margin) / VIEW_SCALE) / spacing) - 1;
  const kMax = Math.ceil((scrollPx + (TRAIL_WIDTH - BIKE_X + margin) / VIEW_SCALE) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const worldBase = k * spacing + 70;
    const slotM = currentM + (worldBase - scrollPx) / VISUAL_PX_PER_M;
    const zone = zoneAt(info, Math.max(0, Math.min(info.trail.distanceM, slotM)));
    const seed = k * 12.9898 + zone * 3.17 + b.id.length * 1.93 + 0.5;
    const h1 = hash(seed);
    const h3 = hash(seed + 97.1);
    const h4 = hash(seed + 141.7);
    // Occasional empty slot creates breathing gaps / open views instead of a
    // metronomic prop every N pixels.
    if (h3 < SCENERY_GAP_CHANCE) continue;
    const worldX = worldBase + h1 * spacing * 0.5;
    const x = BIKE_X + (worldX - scrollPx) * VIEW_SCALE;
    if (x < -95 || x > TRAIL_WIDTH + 95) continue;
    // Slot index drives the biome's zone mix and variants; a gentle per-slot
    // size variation adds skyline/roof variety on top.
    const scale = baseScale * (0.9 + h4 * 0.22);
    const base = terrainY(x, slope);
    ctx.save();
    ctx.translate(x, base);
    ctx.scale(scale, scale);
    b.drawProp(ctx, 0, 0, k, zone);
    ctx.restore();
  }
}

function drawLandmarkSign(
  ctx: Ctx,
  b: Biome,
  info: WorldInfo,
  t: number,
  reduced: boolean,
  slope: number,
): void {
  if (info.remainingM <= 0.01 || info.nextLandmarkM <= 0) return;
  const sx = BIKE_X + info.nextLandmarkM * VISUAL_PX_PER_M * VIEW_SCALE;
  if (sx < -30 || sx > TRAIL_WIDTH + 30) return;
  const base = terrainY(sx + 1, slope);
  const post = b.id === "aurora" ? "#cfe5f7" : b.id === "neon" ? "#40306f" : "#6b4a2f";
  ctx.save();
  ctx.translate(Math.round(sx), base);
  ctx.scale(LANDMARK_SCALE, LANDMARK_SCALE);
  px(ctx, 0, -24, 3, 24, post);
  px(ctx, -10, -35, 23, 12, "#1a2236");
  px(ctx, -10, -35, 23, 2, b.accent);
  px(ctx, -10, -25, 23, 2, b.accent);
  // Pixel "postcard" stamp motif.
  px(ctx, -5, -31, 4, 3, b.warm);
  px(ctx, 1, -31, 6, 3, b.accent);
  px(ctx, -1, -33, 6, 1, "rgba(255,244,194,0.7)");
  const glow = reduced ? 0.45 : 0.35 + 0.25 * Math.sin(t * 5);
  px(ctx, -12, -37, 27, 1, `rgba(246,200,95,${glow.toFixed(2)})`);
  ctx.restore();
}

// Map-style route markers drawn in the world: a start arch, a district arch at
// every section boundary, and a checkered finish gantry (with finish strip).
function drawGate(
  ctx: Ctx,
  b: Biome,
  x: number,
  slope: number,
  style: "start" | "section" | "finish",
): void {
  const halfW = 33;
  const height = 58;
  const bannerH = 12;
  const postW = 3;
  const cx = Math.round(x);
  const lx = Math.round(x - halfW);
  const rx = Math.round(x + halfW) - postW;
  const baseL = Math.round(terrainY(lx + postW / 2, slope));
  const baseR = Math.round(terrainY(rx + postW / 2, slope));
  const baseC = Math.round(terrainY(cx, slope));
  const topY = Math.round((baseL + baseR) / 2) - height;

  // Checkered strip across the road surface (finish only).
  if (style === "finish") {
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 2; col++) {
        px(
          ctx,
          cx - 4 + col * 4,
          baseC + 2 + row * 4,
          4,
          4,
          (row + col) % 2 === 0 ? "#f1e4cf" : "#101624",
        );
      }
    }
  }

  // Posts anchored on the sloped ground.
  const stripe = style === "finish" ? "#f1e4cf" : style === "start" ? "#f6c85f" : b.accent;
  px(ctx, lx, topY, postW, baseL - topY, "#101624");
  px(ctx, rx, topY, postW, baseR - topY, "#101624");
  px(ctx, lx + 1, topY + 3, 1, Math.max(0, baseL - topY - 4), stripe);
  px(ctx, rx + 1, topY + 3, 1, Math.max(0, baseR - topY - 4), stripe);
  px(ctx, lx - 3, baseL - 2, 9, 2, "#0b1019");
  px(ctx, rx - 3, baseR - 2, 9, 2, "#0b1019");

  // Banner board.
  const bx = lx - 1;
  const bw = rx + postW + 1 - bx;
  if (style === "finish") {
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col * 4 < bw; col++) {
        px(
          ctx,
          bx + col * 4,
          topY + row * 4,
          Math.min(4, bw - col * 4),
          4,
          (row + col) % 2 === 0 ? "#f1e4cf" : "#101624",
        );
      }
    }
    px(ctx, bx, topY - 2, bw, 2, "#f6c85f");
    px(ctx, bx, topY + bannerH, bw, 1, "#101624");
  } else {
    px(ctx, bx, topY, bw, bannerH, "#1a2236");
    px(ctx, bx, topY, bw, 2, stripe);
    px(ctx, bx, topY + bannerH - 2, bw, 2, style === "start" ? "#f6c85f" : b.accent);
    px(ctx, bx - 1, topY, 2, bannerH, "#101624");
    px(ctx, bx + bw - 1, topY, 2, bannerH, "#101624");
    // Bunting pennants under start / section arches.
    if (style === "start" || style === "section") {
      for (let i = 3; i < bw - 4; i += 7) {
        const col =
          style === "start"
            ? ((i / 7) | 0) % 2 === 0
              ? "#f6c85f"
              : "#4fd1c5"
            : ((i / 7) | 0) % 2 === 0
              ? b.warm
              : b.coral;
        px(ctx, bx + i, topY + bannerH, 5, 2, col);
        px(ctx, bx + i + 1, topY + bannerH + 2, 3, 2, col);
        px(ctx, bx + i + 2, topY + bannerH + 4, 1, 1, col);
      }
    }
  }
}

function drawRouteGates(
  ctx: Ctx,
  b: Biome,
  info: WorldInfo,
  scrollPx: number,
  slope: number,
): void {
  const curM = scrollPx / VISUAL_PX_PER_M;
  const pxPerM = VISUAL_PX_PER_M * VIEW_SCALE;
  const drawAt = (dM: number, style: "start" | "section" | "finish"): void => {
    const x = BIKE_X + (dM - curM) * pxPerM;
    if (x < -60 || x > TRAIL_WIDTH + 60) return;
    drawGate(ctx, b, x, slope, style);
  };
  drawAt(0, "start");
  const sections = info.trail.sections;
  for (let i = 1; i < sections.length; i++) {
    const startM = sections[i].startM;
    if (startM > 0 && startM < info.trail.distanceM - 1) drawAt(startM, "section");
  }
  drawAt(info.trail.distanceM, "finish");
}

function drawGround(ctx: Ctx, b: Biome, scrollPx: number, slope: number): void {
  // Pixel-stepped sloped road: 2px columns keep the surface edge crisp (no
  // anti-aliased diagonal) while following terrainY().
  const colW = 2;
  for (let x = 0; x < TRAIL_WIDTH; x += colW) {
    const y = Math.round(terrainY(x + colW / 2, slope));
    px(ctx, x, y, colW, TRAIL_HEIGHT - y, b.groundBody);
    px(ctx, x, y, colW, 2, b.groundTop);
    px(ctx, x, y + 2, colW, 2, b.groundEdge);
    px(ctx, x, y + 4, colW, 2, b.verge);
  }

  // Road markings scroll at the zoomed-out camera speed (scrollPx * VIEW_SCALE).
  const sc = scrollPx * VIEW_SCALE;
  const dashSpacing = 84 * VIEW_SCALE;
  const dashStep = Math.round(5 * VIEW_SCALE);
  const dashOff = 18 * VIEW_SCALE;
  const firstDash = Math.floor((sc - BIKE_X - dashOff - dashStep * 3) / dashSpacing) - 1;
  for (let j = 0; j < 14; j++) {
    const k = firstDash + j;
    const x = Math.round(BIKE_X + k * dashSpacing + dashOff - sc);
    if (x < -30 || x > TRAIL_WIDTH + 30) continue;
    // Lane dashes are laid along the grade in small pixel steps.
    for (let i = 0; i < 3; i++) {
      const dx = x + i * dashStep;
      px(ctx, dx, terrainY(dx + dashStep / 2, slope) + 10, dashStep, 2, b.pathDot);
    }
    px(ctx, x + Math.round(34 * VIEW_SCALE), terrainY(x + 38 * VIEW_SCALE, slope) + 18, 6, 1, "rgba(255,255,255,0.12)");
    px(ctx, x + Math.round(4 * VIEW_SCALE), terrainY(x + 13 * VIEW_SCALE, slope) + 23, 15, 1, "rgba(0,0,0,0.2)");
  }

  const vergeSpacing = 64 * VIEW_SCALE;
  const vergeOff = 12 * VIEW_SCALE;
  const firstVerge = Math.floor((sc - BIKE_X - vergeOff) / vergeSpacing) - 1;
  for (let j = 0; j < 20; j++) {
    const k = firstVerge + j;
    const x = Math.round(BIKE_X + k * vergeSpacing + vergeOff - sc);
    if (x < -8 || x > TRAIL_WIDTH + 8) continue;
    b.drawVerge(ctx, x, Math.round(terrainY(x, slope)), wrapMod(k, 4));
  }
}

function drawBeans(
  ctx: Ctx,
  scrollPx: number,
  t: number,
  reduced: boolean,
  slope: number,
): void {
  const spacing = 148;
  const kMin = Math.floor((scrollPx - (BIKE_X + 20) / VIEW_SCALE) / spacing);
  const kMax = Math.ceil((scrollPx + (TRAIL_WIDTH - BIKE_X + 10) / VIEW_SCALE) / spacing);
  for (let k = kMin; k <= kMax; k++) {
    const x = BIKE_X + (k * spacing + 58 - scrollPx) * VIEW_SCALE;
    if (x <= BIKE_X + 12 || x > TRAIL_WIDTH + 10) continue;
    const bob = reduced ? 0 : Math.sin(t * 3.2 + k * 1.4) * 1.6;
    const base = terrainY(x, slope);
    ctx.save();
    ctx.translate(x, base);
    ctx.scale(BEAN_SCALE, BEAN_SCALE);
    const y = -20 + bob;
    // Coffee bean pickups (golden-roast beans with center crease).
    px(ctx, -1, y, 3, 1, "#fff4c2");
    px(ctx, -3, y + 1, 7, 1, "#f6c85f");
    px(ctx, -2, y + 2, 5, 1, "#f6c85f");
    px(ctx, -2, y + 3, 5, 2, "#d89b2a");
    px(ctx, -2, y + 5, 5, 1, "#b77a20");
    px(ctx, 1, y + 2, 1, 1, "#6f4520");
    px(ctx, 0, y + 3, 1, 2, "#6f4520");
    px(ctx, 1, y + 5, 1, 1, "#6f4520");
    px(ctx, -1, y + 2, 1, 2, "#fff4c2");
    if (!reduced && Math.sin(t * 6 + k) > 0.78) px(ctx, 4, y - 2, 1, 1, "#fff4c2");
    ctx.restore();
  }
}

function drawWheel(
  ctx: Ctx,
  cx: number,
  cy: number,
  angle: number,
  b: Biome,
): void {
  const rim = b.id === "neon" ? "#fb7185" : "#4fd1c5";
  for (let dy = -8; dy <= 8; dy++) {
    for (let dx = -8; dx <= 8; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 <= 64 && d2 >= 49) {
        px(ctx, cx + dx, cy + dy, 1, 1, "#0b1019");
      } else if (d2 < 49 && d2 >= 36) {
        px(ctx, cx + dx, cy + dy, 1, 1, rim);
      }
    }
  }
  // Four thin spokes rotating with the wheel.
  for (let s = 0; s < 4; s++) {
    const a = angle + (s * Math.PI) / 4;
    for (let r = 2; r <= 5; r++) {
      px(
        ctx,
        cx + Math.round(Math.cos(a) * r),
        cy + Math.round(Math.sin(a) * r),
        1,
        1,
        "#8fa3be",
      );
    }
  }
  px(ctx, cx - 1, cy - 1, 2, 2, "#f6c85f");
}

function drawLeg(
  ctx: Ctx,
  hipX: number,
  hipY: number,
  crankX: number,
  crankY: number,
  angle: number,
  near: boolean,
): void {
  const pedX = crankX + Math.cos(angle) * 7;
  const pedY = crankY + Math.sin(angle) * 7;
  const kneeX = (hipX + pedX) / 2 + (near ? 5 : 4);
  const kneeY = (hipY + pedY) / 2 - 2;
  // Shorts / thigh.
  line(ctx, hipX, hipY, kneeX, kneeY, "#101624", near ? 5 : 4);
  line(ctx, hipX, hipY, kneeX, kneeY, near ? "#26344c" : "#1a2940", near ? 3 : 2);
  // Shin (with dark outline then skin).
  line(ctx, kneeX, kneeY, pedX, pedY, "#101624", 3);
  line(ctx, kneeX, kneeY, pedX, pedY, near ? "#e8b58b" : "#b28462", 1);
  // Sock + shoe.
  const sockX = Math.round(kneeX + (pedX - kneeX) * 0.78);
  const sockY = Math.round(kneeY + (pedY - kneeY) * 0.78);
  px(ctx, sockX - 1, sockY - 1, 3, 2, near ? "#e8ecf4" : "#9aa8ba");
  px(ctx, pedX - 1, pedY - 1, near ? 5 : 4, 2, near ? "#f6c85f" : "#b67b2c");
  px(ctx, pedX - 1, pedY + 1, near ? 5 : 4, 1, "#0b1019");
}

// Draws Cade (the coffee-cup rider) in side view with position/ground origin
// parameters so both the full game scene and the pop-out HUD can reuse it.
export function drawCadeRider(
  ctx: Ctx,
  b: Biome,
  visual: VisualState,
  t: number,
  x = BIKE_X,
  ground = ROAD_Y,
  slope = 0,
  scale = 1,
): void {
  const reduced = visual.reducedMotion;
  const moving = visual.moving;
  const wheelCenterY = ground - 8;
  const bob = moving && !reduced && Math.cos(visual.pedalAngle * 2) < -0.55 ? 1 : 0;

  // Lean the rider with the terrain slope and apply the pulled-back camera
  // scale around the tire contact point.
  const tilt = slope !== 0 ? -Math.atan(slope) : 0;
  const transform = tilt !== 0 || scale !== 1;
  if (transform) {
    ctx.save();
    ctx.translate(x, ground);
    if (tilt !== 0) ctx.rotate(tilt);
    if (scale !== 1) ctx.scale(scale, scale);
    ctx.translate(-x, -ground);
  }

  // Ground shadow.
  ctx.globalAlpha = 0.28;
  px(ctx, x - 28, ground - 1, 54, 3, "#000000");
  ctx.globalAlpha = 1;

  // Dust puffs behind rear wheel.
  if (moving && !reduced) {
    const phase = (visual.pedalAngle * 0.35) % 1;
    const dx = x - 27 - phase * 18;
    const dy = ground - 3 - phase * 6;
    px(ctx, dx, dy, 3, 2, b.id === "aurora" ? "rgba(220,240,255,0.42)" : "rgba(205,215,225,0.3)");
    px(ctx, dx - 5, dy - 2, 2, 1, b.id === "aurora" ? "rgba(220,240,255,0.22)" : "rgba(205,215,225,0.18)");
  }

  const rearX = x - 17;
  const frontX = x + 15;
  const crankX = x;
  const crankY = wheelCenterY;
  const seatX = x - 8;
  const seatY = wheelCenterY - 15 - bob;
  const headTopX = x + 12;
  const headTopY = wheelCenterY - 14 - bob;
  const hipX = x - 5;
  const hipY = wheelCenterY - 16 - bob;
  const shoulderX = x + 5;
  const shoulderY = wheelCenterY - 29 - bob;

  // Far leg sits behind the bike.
  drawLeg(ctx, hipX, hipY, crankX, crankY, visual.pedalAngle + Math.PI, false);

  // Wheels.
  drawWheel(ctx, rearX, wheelCenterY, visual.wheelAngle, b);
  drawWheel(ctx, frontX, wheelCenterY, visual.wheelAngle + 0.5, b);

  // Frame (2px dark tube + 1px highlight gives pixel-art volume).
  const frameCol = b.id === "neon" ? "#fb7185" : "#4fd1c5";
  const frameDark = "#0b1019";
  const tube = (x0: number, y0: number, x1: number, y1: number): void => {
    line(ctx, x0, y0, x1, y1, frameDark, 3);
    line(ctx, x0, y0, x1, y1, frameCol, 1);
  };
  tube(seatX, seatY, rearX, wheelCenterY);
  tube(seatX, seatY, crankX, crankY);
  tube(crankX, crankY, rearX, wheelCenterY);
  tube(seatX, seatY, headTopX, headTopY);
  tube(headTopX, headTopY, crankX, crankY);
  tube(headTopX, headTopY, frontX, wheelCenterY);

  // Chainring + crank arms.
  pixelCircle(ctx, crankX, crankY, 4, "#0b1019");
  pixelCircle(ctx, crankX, crankY, 3, frameCol);
  pixelCircle(ctx, crankX, crankY, 1, "#f6c85f");
  const nearPedalX = crankX + Math.cos(visual.pedalAngle) * 7;
  const nearPedalY = crankY + Math.sin(visual.pedalAngle) * 7;
  line(ctx, crankX, crankY, nearPedalX, nearPedalY, "#dbe4ee", 1);
  const farPedalX = crankX + Math.cos(visual.pedalAngle + Math.PI) * 7;
  const farPedalY = crankY + Math.sin(visual.pedalAngle + Math.PI) * 7;
  line(ctx, crankX, crankY, farPedalX, farPedalY, "#6f7c8e", 1);

  // Saddle + handlebars/stem.
  px(ctx, seatX - 5, seatY - 2, 8, 3, "#101624");
  px(ctx, seatX - 4, seatY - 3, 5, 2, "#253047");
  line(ctx, headTopX, headTopY, x + 13, wheelCenterY - 21, "#101624", 2);
  line(ctx, x + 8, wheelCenterY - 21, x + 21, wheelCenterY - 22, "#101624", 2);
  px(ctx, x + 19, wheelCenterY - 23, 4, 3, "#101624");
  px(ctx, x + 20, wheelCenterY - 22, 2, 1, "#4fd1c5");
  px(ctx, x + 19, wheelCenterY - 20, 3, 2, "#101624");

  // Far arm to handlebar (mostly hidden behind torso).
  line(ctx, shoulderX + 1, shoulderY + 3, x + 13, wheelCenterY - 19, "#b28462", 2);

  // Torso: slightly forward-leaning jersey silhouette with dark outline.
  const torsoRows = 12;
  const jersey = "#fb7185";
  const jerseyDark = "#d95769";
  const stripe = b.id === "neon" ? "#f6c85f" : "#4fd1c5";
  for (let i = 0; i < torsoRows; i++) {
    const f = i / (torsoRows - 1);
    const cx = Math.round(hipX + (shoulderX - hipX) * f);
    const cy = Math.round(hipY + (shoulderY - hipY) * f);
    const half = 4 - Math.round(f * 1);
    px(ctx, cx - half - 1, cy, half * 2 + 3, 1, "#101624");
    px(ctx, cx - half, cy, half * 2 + 1, 1, jersey);
    px(ctx, cx - half, cy, 1, 1, jerseyDark);
    if (i === 4 || i === 5) px(ctx, cx - half + 1, cy, half * 2 - 1, 1, stripe);
    if (i === 8) px(ctx, cx + 1, cy, 2, 1, "#ffe7a3");
  }

  // Near leg in front of the frame.
  drawLeg(ctx, hipX, hipY, crankX, crankY, visual.pedalAngle, true);

  // Near arm: sleeve + forearm reaching to the bar.
  const elbowX = x + 12;
  const elbowY = wheelCenterY - 24;
  line(ctx, shoulderX, shoulderY + 2, elbowX, elbowY, "#101624", 4);
  line(ctx, shoulderX, shoulderY + 2, elbowX, elbowY, "#d95769", 2);
  line(ctx, elbowX, elbowY, x + 19, wheelCenterY - 21, "#101624", 3);
  line(ctx, elbowX, elbowY, x + 19, wheelCenterY - 21, "#e8b58b", 1);
  px(ctx, x + 18, wheelCenterY - 22, 4, 4, "#101624");
  px(ctx, x + 19, wheelCenterY - 21, 2, 2, "#f1c7a1");

  // Head is Cade's little coffee-cup mascot head, with handle + steam.
  const headX = shoulderX + 4;
  const headY = shoulderY - 7;
  const cupCream = "#f1e4cf";
  const cupShade = "#cbb89d";
  const cupSleeve = b.id === "neon" ? "#f6c85f" : "#fb7185";
  const cupSleeve2 = b.id === "neon" ? "#fb7185" : "#4fd1c5";

  // Neck.
  px(ctx, headX - 2, headY + 3, 4, 3, "#e8b58b");
  px(ctx, headX - 2, headY + 3, 4, 1, "#101624");

  // Handle on the back (left) side of the mug.
  px(ctx, headX - 8, headY - 3, 4, 2, "#101624");
  px(ctx, headX - 9, headY - 2, 2, 5, "#101624");
  px(ctx, headX - 8, headY + 3, 4, 2, "#101624");
  px(ctx, headX - 8, headY - 2, 2, 1, cupCream);
  px(ctx, headX - 8, headY - 1, 1, 3, cupCream);
  px(ctx, headX - 8, headY + 2, 2, 1, cupCream);
  px(ctx, headX - 7, headY - 1, 1, 3, cupShade);

  // Steaming fresh coffee.
  if (!reduced) {
    const s = Math.round(Math.sin(t * 4.2) * 1);
    px(ctx, headX - 3 + s, headY - 12, 2, 1, "rgba(232,240,250,0.5)");
    px(ctx, headX - 2 - s, headY - 10, 1, 2, "rgba(232,240,250,0.38)");
    px(ctx, headX + 1 + s, headY - 11, 1, 1, "rgba(232,240,250,0.42)");
  } else {
    px(ctx, headX - 2, headY - 11, 2, 1, "rgba(232,240,250,0.4)");
  }

  // Lid / rim.
  px(ctx, headX - 6, headY - 7, 13, 3, "#101624");
  px(ctx, headX - 5, headY - 6, 11, 2, "#6b452d");
  px(ctx, headX - 4, headY - 6, 6, 1, "#a16a45");
  px(ctx, headX - 1, headY - 7, 3, 1, "#f6c85f");

  // Tapered cup body with dark pixel outline.
  for (let i = 0; i < 11; i++) {
    const y = headY - 4 + i;
    const half = i < 6 ? 5 : 4;
    px(ctx, headX - half - 1, y, half * 2 + 3, 1, "#101624");
    px(ctx, headX - half, y, half * 2 + 1, 1, cupCream);
    px(ctx, headX + half - 1, y, 2, 1, cupShade);
  }

  // Coffee sleeve band with tiny bean logo.
  px(ctx, headX - 5, headY - 1, 11, 4, cupSleeve);
  px(ctx, headX - 5, headY - 1, 11, 1, cupSleeve2);
  px(ctx, headX - 4, headY, 3, 2, "#f6c85f");
  px(ctx, headX - 3, headY, 1, 2, "#6b452d");
  px(ctx, headX + 1, headY, 1, 2, "#6b452d");
  px(ctx, headX + 3, headY, 2, 2, cupSleeve2);

  // Cute pixel eyes on the upper cup.
  px(ctx, headX - 2, headY - 4, 2, 2, "#101624");
  px(ctx, headX + 2, headY - 4, 2, 2, "#101624");
  px(ctx, headX - 2, headY - 4, 1, 1, "#e8ecf4");
  px(ctx, headX + 2, headY - 4, 1, 1, "#e8ecf4");

  // Effort speed lines — scale with smoothed power and speed.
  const energy = Math.max(visual.powerNorm * 0.85, visual.speedNorm * 0.7);
  if (moving && !reduced && energy > 0.3) {
    const strength = Math.min(1, (energy - 0.2) / 0.7);
    const lx = x - 40 - ((visual.pedalAngle * 8) % 16);
    const streak = effortColorForPower(visual.powerW);
    px(ctx, lx, wheelCenterY - 24, 8 + Math.round(strength * 8), 1, "rgba(232,236,244,0.5)");
    px(ctx, lx - 8, wheelCenterY - 16, 6 + Math.round(strength * 6), 1, "rgba(232,236,244,0.32)");
    if (strength > 0.45) {
      px(ctx, lx - 15, wheelCenterY - 9, 10, 1, streak);
      px(ctx, lx - 4, wheelCenterY - 30, 12, 1, "rgba(232,236,244,0.3)");
    }
  }

  if (transform) ctx.restore();
}

export function drawScene(
  ctx: Ctx,
  info: WorldInfo,
  visual: VisualState,
  t: number,
  scrollPx: number,
): void {
  const b = info.biome;
  const slope = terrainSlope(info.gradePct);
  ctx.clearRect(0, 0, TRAIL_WIDTH, TRAIL_HEIGHT);
  // All layers use the zoomed-out camera speed; the backdrop keeps its size so
  // the smaller rider/props read as a further-back view of the same world.
  const sc = scrollPx * VIEW_SCALE;
  drawSky(ctx, b, t, visual.reducedMotion, sc);
  // Side-view backdrop: terrain sits behind the taller sky and the ground.
  // Climbing pitches the far backdrop down slightly (more open sky ahead);
  // descending lifts it (skyline rises as the road drops away).
  const farShift = 74 + Math.round(slope * 72);
  ctx.save();
  ctx.translate(0, farShift);
  b.drawFar(ctx, sc, ROAD_Y - 74);
  ctx.restore();
  // Distant ground plane behind the slope so dips reveal land/haze, not sky.
  const farBase = ROAD_Y + (farShift - 74);
  px(ctx, 0, farBase, TRAIL_WIDTH, TRAIL_HEIGHT - farBase, b.far2);
  drawProps(ctx, b, info, scrollPx, slope);
  drawLandmarkSign(ctx, b, info, t, visual.reducedMotion, slope);
  drawGround(ctx, b, scrollPx, slope);
  drawRouteGates(ctx, b, info, scrollPx, slope);
  drawBeans(ctx, scrollPx, t, visual.reducedMotion, slope);
  drawCadeRider(ctx, b, visual, t, BIKE_X, ROAD_Y, slope, RIDER_SCALE);
  drawHeartbeatVignette(ctx, visual, t, TRAIL_WIDTH, TRAIL_HEIGHT);
}

// Re-export palette-derived helpers used by the controller.
export { BIKE_X };
