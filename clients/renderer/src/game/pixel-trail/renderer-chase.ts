// Chase-camera (third-person behind-the-rider) view for Pixel Trail.
// Pseudo-3D perspective is done with a low-res 2D canvas: the road converges
// at the horizon and roadside props/pickups are projected from world distance.
import { line, pixelCircle, px, wrapMod } from "./pixel";
import { drawHeartbeatVignette } from "./feedback";
import { drawSky, ROAD_Y, TRAIL_HEIGHT, TRAIL_WIDTH } from "./renderer";
import type { Biome, Ctx, VisualState, WorldInfo } from "./types";
import { effortColorForPower, VISUAL_PX_PER_M } from "./world";

const HORIZON = 86;
const VIEW_DEPTH = 760;
const ROAD_HALF = 118;
const CENTER_X = TRAIL_WIDTH / 2;

interface Projected {
  x: number;
  y: number;
  scale: number;
  t: number;
}

function project(ahead: number, lateral: number, centerX: number): Projected | null {
  if (ahead < 0 || ahead > VIEW_DEPTH) return null;
  const t = 1 - ahead / VIEW_DEPTH;
  const y = HORIZON + t * t * (TRAIL_HEIGHT + 12 - HORIZON);
  const scale = 0.06 + t * 1.45;
  return { x: centerX + lateral * scale, y, scale, t };
}

function roadColor(b: Biome): string {
  switch (b.id) {
    case "brew":
      return "#233149";
    case "pine":
      return "#22302d";
    case "neon":
      return "#171233";
    case "aurora":
      return "#2b4159";
  }
}

function drawChaseRoad(
  ctx: Ctx,
  b: Biome,
  scrollPx: number,
  centerX: number,
  visual: VisualState,
  t: number,
): void {
  // Terrain plane from horizon down (covers the lower part of drawFar).
  px(ctx, 0, HORIZON, TRAIL_WIDTH, TRAIL_HEIGHT - HORIZON, b.verge);
  px(ctx, 0, HORIZON, TRAIL_WIDTH, 2, b.groundTop);
  px(ctx, 0, HORIZON + 2, TRAIL_WIDTH, 1, b.groundEdge);

  // Perspective road polygon.
  const steps = 14;
  const left: [number, number][] = [];
  const right: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = HORIZON + t * t * (TRAIL_HEIGHT + 12 - HORIZON);
    const half = ROAD_HALF * (0.06 + t * 1.45);
    left.push([centerX - half, y]);
    right.push([centerX + half, y]);
  }
  ctx.beginPath();
  ctx.moveTo(left[0][0], left[0][1]);
  for (let i = 1; i < left.length; i++) ctx.lineTo(left[i][0], left[i][1]);
  for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
  ctx.closePath();
  ctx.fillStyle = roadColor(b);
  ctx.fill();

  // Pixel-crisp shoulders and edging.
  for (let i = 0; i < steps; i++) {
    const a = left[i];
    const c = left[i + 1];
    line(ctx, a[0], a[1], c[0], c[1], b.groundTop, i > steps * 0.35 ? 2 : 1);
    const ra = right[i];
    const rc = right[i + 1];
    line(ctx, ra[0], ra[1], rc[0], rc[1], b.groundTop, i > steps * 0.35 ? 2 : 1);
    line(ctx, a[0] + 2, a[1], c[0] + 2, c[1], b.groundEdge, 1);
    line(ctx, ra[0] - 2, ra[1], rc[0] - 2, rc[1], b.groundEdge, 1);
  }

  // Center lane dashes projected into the distance. At higher power the
  // dashes pick up an effort-coloured glow.
  const spacing = 150;
  const startK = Math.floor(scrollPx / spacing);
  const glowOn = visual.moving && visual.powerNorm > 0.16;
  const glowColor = effortColorForPower(visual.powerW);
  const glowPulse = 0.75 + 0.25 * Math.sin(t * 7);
  for (let k = startK + 8; k >= startK - 1; k--) {
    const ahead = k * spacing + 34 - scrollPx;
    const p = project(ahead, 0, centerX);
    if (!p) continue;
    const w = Math.max(1, Math.round(11 * p.scale));
    const h = Math.max(1, Math.round(14 * p.scale));
    if (glowOn && p.t > 0.22) {
      ctx.globalAlpha = Math.min(0.55, (0.08 + 0.42 * visual.powerNorm) * glowPulse * p.t);
      px(ctx, p.x - w / 2 - 1, p.y - h - 1, w + 2, h + 2, glowColor);
      ctx.globalAlpha = 1;
    }
    px(ctx, p.x - w / 2, p.y - h, w, h, b.pathDot);
  }

  // Subtle side-grid texture streaks moving with speed.
  for (let k = startK + 6; k >= startK; k--) {
    const ahead = k * spacing + 20 - scrollPx;
    for (const side of [-1, 1]) {
      const p = project(ahead, side * 235, centerX);
      if (!p || p.t < 0.1) continue;
      const len = Math.max(1, Math.round(18 * p.t));
      px(
        ctx,
        p.x,
        p.y,
        Math.max(1, Math.round(3 * p.t)),
        len,
        side < 0 ? b.groundEdge : b.accent,
      );
    }
  }
}

function drawChaseProps(ctx: Ctx, b: Biome, scrollPx: number, centerX: number): void {
  const spacing = 205;
  const startK = Math.floor(scrollPx / spacing);
  // Far-to-near painter order.
  for (let n = 7; n >= -1; n--) {
    const k = startK + n;
    const ahead = k * spacing + 72 - scrollPx;
    const side = k % 2 === 0 ? -1 : 1;
    const lateral = side * (148 + ((Math.abs(k) * 37) % 24));
    const p = project(ahead, lateral, centerX);
    if (!p) continue;
    ctx.save();
    ctx.translate(Math.round(p.x), Math.round(p.y));
    ctx.scale(p.scale, p.scale);
    b.drawProp(ctx, 0, 0, k);
    ctx.restore();
  }
}

function drawChaseLandmark(
  ctx: Ctx,
  b: Biome,
  info: WorldInfo,
  centerX: number,
): void {
  const ahead = info.nextLandmarkM * VISUAL_PX_PER_M;
  const p = project(ahead, 148, centerX);
  if (!p) return;
  const post = b.id === "aurora" ? "#cfe5f7" : b.id === "neon" ? "#40306f" : "#6b4a2f";
  ctx.save();
  ctx.translate(Math.round(p.x), Math.round(p.y));
  ctx.scale(p.scale, p.scale);
  px(ctx, -1, -30, 3, 30, post);
  px(ctx, -12, -43, 25, 13, "#1a2236");
  px(ctx, -12, -43, 25, 2, b.accent);
  px(ctx, -12, -32, 25, 2, b.accent);
  px(ctx, -7, -38, 5, 4, b.warm);
  px(ctx, 1, -38, 7, 4, b.accent);
  px(ctx, -10, -46, 21, 1, "rgba(246,200,95,0.7)");
  ctx.restore();
}

function drawChaseBeans(
  ctx: Ctx,
  scrollPx: number,
  centerX: number,
  t: number,
  reduced: boolean,
): void {
  const spacing = 132;
  const startK = Math.floor(scrollPx / spacing);
  for (let k = startK + 8; k >= startK - 1; k--) {
    const ahead = k * spacing + 56 - scrollPx;
    const lateral = [-64, -30, 8, 44, 72][wrapMod(k, 5)];
    const p = project(ahead, lateral, centerX);
    if (!p) continue;
    const bob = reduced ? 0 : Math.sin(t * 3.2 + k * 1.3) * 2;
    ctx.save();
    ctx.translate(Math.round(p.x), Math.round(p.y - 9 * p.scale + bob));
    ctx.scale(p.scale, p.scale);
    px(ctx, -1, -3, 3, 1, "#fff4c2");
    px(ctx, -3, -2, 7, 1, "#f6c85f");
    px(ctx, -2, -1, 5, 4, "#d89b2a");
    px(ctx, -2, 3, 5, 1, "#b77a20");
    px(ctx, 1, -1, 1, 4, "#6f4520");
    px(ctx, -1, -1, 1, 2, "#fff4c2");
    ctx.restore();
  }
}

function drawChaseWheel(ctx: Ctx, b: Biome, wheelAngle: number): void {
  const rim = b.id === "neon" ? "#fb7185" : "#4fd1c5";
  const cx = 0;
  const cy = 112;
  // Rear tire viewed from behind: tall pixel ellipse.
  for (let dy = -13; dy <= 13; dy++) {
    const half = Math.round(Math.sqrt(Math.max(0, 1 - (dy / 13) ** 2)) * 5);
    for (let dx = -half; dx <= half; dx++) {
      const edge = Math.abs(dx) >= Math.max(1, half - 1);
      px(ctx, cx + dx, cy + dy, 1, 1, edge ? rim : "#0f1522");
    }
  }
  // Rotating tread marks (tuned so high wheel speeds read as a blur, not a strobe).
  const offset = wrapMod(Math.round(wheelAngle * 1.2), 5);
  for (let y = -10 + offset; y <= 10; y += 5) {
    const half = Math.max(1, Math.round(Math.sqrt(Math.max(0, 1 - (y / 13) ** 2)) * 4));
    px(ctx, cx - half + 1, cy + y, half * 2 - 1, 1, "#263349");
  }
  // Chain/seat stay hints either side.
  line(ctx, -4, 104, -3, 116, "#101624", 2);
  line(ctx, 4, 104, 3, 116, "#101624", 2);
  line(ctx, -5, 110, 5, 110, "#0b1019", 1);
}

function drawChaseRider(ctx: Ctx, b: Biome, visual: VisualState, t: number): void {
  const reduced = visual.reducedMotion;
  const moving = visual.moving;
  const bob = moving && !reduced ? Math.round(Math.sin(visual.pedalAngle * 2)) : 0;
  const sway = moving && !reduced ? Math.round(Math.sin(visual.pedalAngle) * 1.5) : 0;
  const cx = Math.round(CENTER_X + visual.lookX * 8) + sway;

  ctx.save();
  // Large foreground rider in the lower half of the 16:9 stage; positioned
  // above the bottom telemetry bar.
  ctx.translate(cx, -12 + bob);
  ctx.scale(2, 2);

  // Shadow.
  ctx.globalAlpha = 0.28;
  px(ctx, -22, 124, 44, 4, "#000000");
  ctx.globalAlpha = 1;

  // Effort sparks flanking the rear tire; brighter as smoothed power rises.
  if (moving && !reduced && visual.powerNorm > 0.14) {
    const trail = effortColorForPower(visual.powerW);
    const phase = wrapMod(visual.pedalAngle * 0.4, 1);
    const len = 7 + Math.round(visual.powerNorm * 7);
    const spread = phase * 6;
    ctx.globalAlpha = 0.18 + visual.powerNorm * 0.36;
    px(ctx, -14 - len - spread, 123, len, 2, trail);
    px(ctx, 14 + spread, 123, len, 2, trail);
    ctx.globalAlpha = 1;
  }

  // Road dust either side of tire (rhythm follows smoothed cadence).
  if (moving && !reduced) {
    const phase = (visual.pedalAngle * 0.4) % 1;
    px(ctx, -16 - phase * 6, 118 - phase * 8, 3, 2, "rgba(205,215,225,0.25)");
    px(ctx, 15 + phase * 6, 119 - phase * 7, 2, 2, "rgba(205,215,225,0.2)");
    if (visual.cadenceNorm > 0.55) {
      px(ctx, -8 + phase * 9, 122 - phase * 5, 2, 2, "rgba(205,215,225,0.16)");
    }
  }

  // Rear wheel.
  drawChaseWheel(ctx, b, visual.wheelAngle);

  // Handlebars (behind the rider's torso, visible either side).
  const frameCol = b.id === "neon" ? "#fb7185" : "#4fd1c5";
  line(ctx, -23, 90, 23, 90, "#101624", 3);
  line(ctx, -20, 90, 20, 90, frameCol, 1);
  px(ctx, -26, 88, 5, 4, "#101624");
  px(ctx, 21, 88, 5, 4, "#101624");
  px(ctx, -24, 89, 2, 2, "#f6c85f");
  px(ctx, 22, 89, 2, 2, "#f6c85f");
  line(ctx, 0, 90, 0, 97, "#101624", 3);

  // Crankset seen from behind: chainring at the bottom bracket, two crank arms
  // 180° apart, and pedals/legs driven 1:1 by the cadence-synced pedalAngle.
  const crankY = 112;
  pixelCircle(ctx, 0, crankY, 4, "#101624");
  pixelCircle(ctx, 0, crankY, 2, frameCol);
  for (let side = 0; side < 2; side++) {
    const dir = side === 0 ? -1 : 1;
    const phase = visual.pedalAngle + (side === 0 ? 0 : Math.PI);
    const hipX = dir * 6;
    const hipY = 107;
    const pedX = dir * 9;
    const pedY = crankY - 1 + Math.round(Math.sin(phase) * 6);
    const kneeX = Math.round(dir * (10 + Math.sin(phase) * 2));
    const kneeY = Math.round((hipY + pedY) / 2 - 3);
    // Crank arm to the pedal.
    line(ctx, 0, crankY, pedX, pedY, "#101624", 3);
    line(ctx, 0, crankY, pedX, pedY, "#dbe4ee", 1);
    // Thigh + shin.
    line(ctx, hipX, hipY, kneeX, kneeY, "#101624", side === 0 ? 4 : 5);
    line(ctx, hipX, hipY, kneeX, kneeY, side === 0 ? "#1c2940" : "#26344c", side === 0 ? 2 : 3);
    line(ctx, kneeX, kneeY, pedX, pedY, "#101624", 3);
    line(ctx, kneeX, kneeY, pedX, pedY, side === 0 ? "#b88a66" : "#e8b58b", 1);
    // Shoe + pedal.
    px(ctx, pedX - 3, pedY - 1, 6, 2, side === 0 ? "#b67b2c" : "#f6c85f");
    px(ctx, pedX - 3, pedY + 1, 7, 1, "#0b1019");
  }

  // Torso from behind (jersey back + outline).
  const jersey = "#fb7185";
  const jerseyDark = "#d95769";
  const stripe = b.id === "neon" ? "#f6c85f" : "#4fd1c5";
  const torsoRows = 18;
  for (let i = 0; i < torsoRows; i++) {
    const f = i / (torsoRows - 1);
    const y = 106 - i;
    const half = 8 + Math.round(f * 3);
    px(ctx, -half - 1, y, half * 2 + 3, 1, "#101624");
    px(ctx, -half, y, half * 2 + 1, 1, i > 12 ? jerseyDark : jersey);
    px(ctx, -half, y, 1, 1, jerseyDark);
    if (i === 9 || i === 10) px(ctx, -half + 1, y, half * 2 - 1, 1, stripe);
    if (i === 5) {
      // Tiny back-pocket race bib / bean patch.
      px(ctx, -2, y, 4, 2, "#e8ecf4");
      px(ctx, 0, y, 1, 2, "#101624");
    }
  }

  // Arms to the handlebar grips.
  for (const dir of [-1, 1]) {
    const shoulderX = dir * 10;
    const elbowX = dir * 17;
    const handX = dir * 23;
    line(ctx, shoulderX, 91, elbowX, 96, "#101624", 4);
    line(ctx, shoulderX, 91, elbowX, 96, jerseyDark, 2);
    line(ctx, elbowX, 96, handX, 90, "#101624", 3);
    line(ctx, elbowX, 96, handX, 90, "#e8b58b", 1);
    px(ctx, handX - 2, 88, 4, 4, "#101624");
    px(ctx, handX - 1, 89, 2, 2, dir < 0 ? "#4fd1c5" : "#f6c85f");
  }

  // Coffee-cup head seen from behind (handle + lid + steam).
  const cupCream = "#f1e4cf";
  const cupShade = "#cbb89d";
  const sleeve = b.id === "neon" ? "#f6c85f" : "#fb7185";
  const sleeve2 = b.id === "neon" ? "#fb7185" : "#4fd1c5";

  // Steam.
  if (!reduced) {
    const s = Math.round(Math.sin(t * 4.2));
    px(ctx, -4 + s, 49, 2, 1, "rgba(232,240,250,0.5)");
    px(ctx, -2 - s, 51, 1, 2, "rgba(232,240,250,0.36)");
    px(ctx, 3 + s, 50, 1, 1, "rgba(232,240,250,0.42)");
  } else {
    px(ctx, -1, 50, 2, 1, "rgba(232,240,250,0.4)");
  }

  // Handle on the right side.
  px(ctx, 7, 67, 5, 2, "#101624");
  px(ctx, 11, 68, 2, 6, "#101624");
  px(ctx, 7, 75, 5, 2, "#101624");
  px(ctx, 8, 68, 3, 1, cupCream);
  px(ctx, 11, 69, 1, 4, cupCream);
  px(ctx, 8, 75, 3, 1, cupShade);

  // Lid/rim.
  px(ctx, -10, 60, 20, 3, "#101624");
  px(ctx, -9, 61, 18, 2, "#6b452d");
  px(ctx, -7, 61, 8, 1, "#a16a45");
  px(ctx, -2, 59, 5, 2, "#f6c85f");

  // Tapered cup body.
  for (let i = 0; i < 17; i++) {
    const y = 63 + i;
    const half = i < 10 ? 8 : 7;
    px(ctx, -half - 1, y, half * 2 + 3, 1, "#101624");
    px(ctx, -half, y, half * 2 + 1, 1, cupCream);
    px(ctx, half - 1, y, 2, 1, cupShade);
  }
  // Sleeve band.
  px(ctx, -8, 70, 17, 5, sleeve);
  px(ctx, -8, 70, 17, 1, sleeve2);
  // Bean logo on the sleeve.
  px(ctx, -2, 72, 5, 2, "#f6c85f");
  px(ctx, 0, 72, 1, 2, "#6b452d");
  px(ctx, 3, 73, 2, 1, sleeve2);
  px(ctx, -6, 72, 2, 1, sleeve2);

  ctx.restore();
}

function drawChaseSpeedLines(
  ctx: Ctx,
  visual: VisualState,
  t: number,
  scrollPx: number,
): void {
  if (!visual.moving || visual.reducedMotion) return;
  // Wind rushes in from both speed and effort, so coasting fast still feels
  // quick and hammering at low speed still shows intensity.
  const energy = Math.max(visual.speedNorm * 0.9, visual.powerNorm * 0.72);
  if (energy < 0.22) return;
  const strength = Math.min(1, (energy - 0.16) / 0.72);
  const count = 4 + Math.round(strength * 7);
  const effort = effortColorForPower(visual.powerW);
  ctx.save();
  for (let i = 0; i < count; i++) {
    const leftSide = i % 2 === 0;
    const offset = 14 + ((i * 37) % 86);
    const x = leftSide ? offset : TRAIL_WIDTH - 14 - offset;
    const phase = wrapMod(
      t * 0.22 + scrollPx * (0.0075 + (i % 4) * 0.0008) + i * 0.27,
      1,
    );
    const y = HORIZON + phase * (TRAIL_HEIGHT - HORIZON - 14);
    const len = Math.max(1, Math.round((7 + (i % 3) * 6) * (0.35 + phase * 1.1) * (0.6 + strength * 0.8)));
    ctx.globalAlpha = Math.min(0.72, (0.14 + strength * 0.38) * (0.35 + phase * 0.65));
    px(ctx, x, y, i % 5 === 0 ? 2 : 1, len, i % 4 === 0 ? effort : "#e8ecf4");
  }
  ctx.restore();
}

export function drawChaseScene(
  ctx: Ctx,
  info: WorldInfo,
  visual: VisualState,
  t: number,
  scrollPx: number,
): void {
  const b = info.biome;
  ctx.clearRect(0, 0, TRAIL_WIDTH, TRAIL_HEIGHT);
  drawSky(ctx, b, t, visual.reducedMotion, scrollPx);

  // Distant parallax layer shifted above the vanishing horizon.
  ctx.save();
  ctx.translate(-visual.lookX * 12, -16);
  b.drawFar(ctx, scrollPx * 0.85, ROAD_Y);
  ctx.restore();

  const centerX = CENTER_X + visual.lookX * 18;
  drawChaseRoad(ctx, b, scrollPx, centerX, visual, t);
  drawChaseProps(ctx, b, scrollPx, centerX);
  drawChaseLandmark(ctx, b, info, centerX);
  drawChaseBeans(ctx, scrollPx, centerX, t, visual.reducedMotion);
  drawChaseSpeedLines(ctx, visual, t, scrollPx);
  drawChaseRider(ctx, b, visual, t);
  drawHeartbeatVignette(ctx, visual, t, TRAIL_WIDTH, TRAIL_HEIGHT);
}
