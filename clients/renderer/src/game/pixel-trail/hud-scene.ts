// Mini live "Cade cam" rendered inside the pop-out HUD. Reuses Cade's side-view
// sprite so the HUD character pedals with real cadence (1:1), spins wheels with
// speed, and tilts the road + rider with the incline grade, over the current
// biome's palette. Drawn at 192×88 logical pixels and scaled with pixelated CSS.
import { pixelCircle, px, wrapMod } from "./pixel";
import { drawCadeRider } from "./renderer";
import type { Biome, Ctx, VisualState } from "./types";
import { effortColorForPower } from "./world";

export const HUD_CADE_WIDTH = 192;
export const HUD_CADE_HEIGHT = 88;
const CENTER_X = HUD_CADE_WIDTH / 2;
const GROUND_Y = 68;

const clamp = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

export function drawHudCadeScene(
  ctx: Ctx,
  b: Biome,
  visual: VisualState,
  inclinePct: number,
  scrollPx: number,
  t: number,
): void {
  const W = HUD_CADE_WIDTH;
  const H = HUD_CADE_HEIGHT;
  ctx.clearRect(0, 0, W, H);

  // Incline → road slope + rider tilt. Grades are exaggerated so a few percent
  // reads clearly at this size (clamped so the road stays inside the tile).
  const slope = clamp(inclinePct * 0.05, -0.24, 0.24);
  const roadY = (x: number): number => GROUND_Y - (x - CENTER_X) * Math.tan(slope);

  // Biome sky bands.
  const bands = b.sky;
  const bandH = Math.ceil(H / bands.length);
  for (let i = 0; i < bands.length; i++) {
    px(ctx, 0, i * bandH, W, bandH + 1, bands[i]);
  }
  if (b.stars) {
    for (let i = 0; i < 7; i++) {
      px(ctx, (i * 37 + 11) % W, 5 + ((i * 13) % 26), 1, 1, i % 2 === 0 ? "#f6c85f" : "#dce9ff");
    }
  }
  pixelCircle(ctx, W - 26, 20, 6, b.sun);
  if (b.id === "neon") {
    for (let y = 21; y < 26; y += 2) px(ctx, W - 32, y, 13, 1, b.sky[b.sky.length - 1]);
  }

  // Drifting cloud.
  if (b.id !== "neon") {
    const cloudX = Math.round(wrapMod(120 - scrollPx * 0.05 - t * 1.2, 240) - 24);
    px(ctx, cloudX, 16, 16, 3, b.cloudTint);
    px(ctx, cloudX + 4, 14, 8, 2, b.cloudTint);
  }

  // Distant hill silhouette parallaxing with distance.
  for (let x = 0; x < W; x += 2) {
    const hx = x + scrollPx * 0.16;
    const hill =
      46 +
      Math.sin(hx * 0.055) * 5 +
      Math.sin((x + scrollPx * 0.07) * 0.115 + 1.2) * 2.5;
    const top = Math.round(hill);
    px(ctx, x, top, 2, Math.max(2, H - top), b.far2);
  }

  // Ground plane below the sloped road.
  ctx.fillStyle = b.groundBody;
  ctx.beginPath();
  ctx.moveTo(0, roadY(0));
  ctx.lineTo(W, roadY(W));
  ctx.lineTo(W, H);
  ctx.lineTo(0, H);
  ctx.closePath();
  ctx.fill();

  // Road edge stripes following the slope + moving centre dashes.
  for (let x = 0; x < W; x += 2) {
    const y = Math.round(roadY(x));
    px(ctx, x, y, 2, 2, b.groundTop);
    px(ctx, x, y + 2, 2, 1, b.groundEdge);
  }
  const dashShift = wrapMod(scrollPx * 0.75, 34);
  for (let k = -1; k < 7; k++) {
    const x = Math.round(k * 34 - dashShift);
    if (x < -10 || x > W + 2) continue;
    px(ctx, x, Math.round(roadY(x)) + 9, 9, 2, b.pathDot);
  }
  const tuftShift = wrapMod(scrollPx * 0.5, 72);
  for (let k = 0; k < 4; k++) {
    const x = Math.round(k * 72 - tuftShift + 10);
    if (x < -6 || x > W + 6) continue;
    const y = Math.round(roadY(x)) - 1;
    px(ctx, x, y - 3, 2, 4, b.verge);
    px(ctx, x - 2, y - 2, 2, 3, b.verge);
    px(ctx, x + 2, y - 1, 1, 2, b.verge);
  }

  // Speed wind streaks rushing past behind Cade.
  if (!visual.reducedMotion && visual.moving && visual.speedNorm > 0.2) {
    const strength = Math.min(1, (visual.speedNorm - 0.16) / 0.75);
    const windShift = wrapMod(scrollPx * 1.3, 30);
    const accent = effortColorForPower(visual.powerW);
    ctx.save();
    for (let i = 0; i < 4; i++) {
      const x = Math.round(W - 20 - i * 36 - windShift);
      const y = 30 + i * 10;
      const len = 8 + Math.round(strength * 8) + i * 2;
      ctx.globalAlpha = Math.min(0.7, 0.16 + strength * 0.4);
      px(ctx, x - len, y, len, 1, i === 1 ? accent : "#e8ecf4");
    }
    ctx.restore();
  }

  // Cade: exact 1:1 cadence pedal, wheel spin, effort lines all come from the
  // shared sprite. Rotate the rider with the road so incline visibly tilts him.
  ctx.save();
  ctx.translate(CENTER_X, GROUND_Y);
  ctx.rotate(-slope);
  drawCadeRider(ctx, b, visual, t, 0, 0);
  ctx.restore();
}
