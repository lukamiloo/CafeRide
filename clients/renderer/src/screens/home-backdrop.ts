// Animated pixel-art café-coast backdrop for the Home screen. Mirrors the
// Pixel Trail Brew Bay palette/art direction: sunrise sky bands, glowing sun,
// headland lighthouse, drifting clouds, sea glints, sailboat and a boardwalk
// road with palms and the striped beach café.
import { BREW_BAY } from "../game/pixel-trail/biomes/brew-bay";
import { drawBiomeElement } from "../game/pixel-trail/biomes/kit";
import { pixelCircle, px, wrapMod } from "../game/pixel-trail/pixel";
import type { Ctx } from "../game/pixel-trail/types";

export const HOME_BG_WIDTH = 480;
export const HOME_BG_HEIGHT = 270;
const W = HOME_BG_WIDTH;
const H = HOME_BG_HEIGHT;
const HORIZON = 168;
const ROAD_Y = 230;

const B = BREW_BAY;

function drawCloud(ctx: Ctx, x: number, y: number, w: number): void {
  px(ctx, x, y, w, 4, B.cloudTint);
  px(ctx, x + 6, y - 3, w - 14, 4, B.cloudTint);
  px(ctx, x + 12, y + 4, w - 18, 2, B.cloudTint);
}

function drawLighthouse(ctx: Ctx, x: number, baseY: number): void {
  // Tower with warm coral stripe and pale highlight.
  px(ctx, x - 4, baseY - 38, 8, 38, "#dfe9f2");
  px(ctx, x - 4, baseY - 24, 8, 8, "#fb7185");
  px(ctx, x - 4, baseY - 8, 8, 8, "#c4d1e0");
  px(ctx, x - 2, baseY - 20, 2, 10, "#f4f7fb");
  // Gallery, lantern and cap.
  px(ctx, x - 7, baseY - 43, 14, 3, "#26344d");
  px(ctx, x - 5, baseY - 50, 10, 7, "#26344d");
  px(ctx, x - 3, baseY - 48, 6, 5, "#f6c85f");
  px(ctx, x - 1, baseY - 47, 2, 3, "#fff4c2");
  px(ctx, x - 6, baseY - 54, 12, 4, "#1b2a3e");
}

function drawSailboat(ctx: Ctx, x: number, y: number, t: number, reduced: boolean): void {
  const bob = reduced ? 0 : Math.round(Math.sin(t * 1.15) * 1.2);
  const by = y + bob;
  px(ctx, x + 1, by - 18, 2, 18, "#22314a");
  px(ctx, x + 3, by - 16, 10, 3, "#f1e4cf");
  px(ctx, x + 3, by - 13, 8, 4, "#f1e4cf");
  px(ctx, x + 3, by - 9, 5, 4, "#e3d2b8");
  px(ctx, x - 11, by + 2, 24, 4, "#16233a");
  px(ctx, x - 9, by + 1, 19, 1, "#fb7185");
}

function drawLaneMark(ctx: Ctx, scrollPx: number): void {
  const spacing = 92;
  const shift = wrapMod(scrollPx, spacing);
  for (let k = -1; k < 7; k++) {
    const x = Math.round(k * spacing - shift);
    if (x < -40 || x > W + 10) continue;
    px(ctx, x, ROAD_Y + 12, 22, 2, "#f6c85f");
    px(ctx, x + 34, ROAD_Y + 22, 12, 1, "rgba(255,255,255,0.12)");
    px(ctx, x + 4, ROAD_Y + 28, 26, 1, "rgba(0,0,0,0.22)");
  }
}

export function drawHomeBackdrop(
  ctx: Ctx,
  t: number,
  reduced: boolean,
  scrollPx: number,
): void {
  ctx.clearRect(0, 0, W, H);

  // Sky bands with pixel dithering along each seam.
  const sky = B.sky;
  const bandH = Math.ceil(HORIZON / sky.length);
  for (let i = 0; i < sky.length; i++) {
    px(ctx, 0, i * bandH, W, bandH + 1, sky[i]);
  }
  for (let i = 1; i < sky.length; i++) {
    const y = i * bandH;
    for (let x = (i % 2) * 2; x < W; x += 4) px(ctx, x, y, 1, 1, sky[i - 1]);
  }

  // Sun + soft halo + cloud bands.
  ctx.save();
  ctx.globalAlpha = 0.12;
  pixelCircle(ctx, 356, 92, 35, "#f6c85f");
  ctx.globalAlpha = 0.2;
  pixelCircle(ctx, 356, 92, 28, "#ffe7a3");
  ctx.restore();
  pixelCircle(ctx, 356, 92, 21, "#ffe7a3");
  px(ctx, 356 - 16, 112, 32, 1, "rgba(255,231,163,0.34)");
  px(ctx, 356 - 10, 116, 20, 1, "rgba(255,231,163,0.24)");

  const clouds = [
    { x: 44, y: 42, w: 32, drift: 2.2 },
    { x: 198, y: 72, w: 24, drift: 1.4 },
    { x: 304, y: 34, w: 20, drift: 1.8 },
  ];
  for (let i = 0; i < clouds.length; i++) {
    const c = clouds[i];
    const x = Math.round(wrapMod(c.x + (reduced ? 0 : t * c.drift) - scrollPx * 0.05, W + 70) - 34);
    const y = c.y + (reduced ? 0 : Math.round(Math.sin(t * 0.35 + i * 1.7)));
    drawCloud(ctx, x, y, c.w);
  }

  // Distant headland + right island silhouette.
  pixelCircle(ctx, 74, 172, 48, B.far1);
  px(ctx, 0, 166, 132, 8, B.far1);
  pixelCircle(ctx, 438, 176, 30, B.far2);
  px(ctx, 412, 172, 68, 5, B.far2);
  drawLighthouse(ctx, 58, 148);

  // Sea + horizon line.
  px(ctx, 0, HORIZON, W, H - HORIZON, B.sea);
  px(ctx, 0, HORIZON, W, 2, "#2d7d8f");
  px(ctx, 0, HORIZON + 2, W, 1, "rgba(79,209,197,0.24)");

  // Sun shimmer path on the water.
  const shimmerRows = [
    { y: HORIZON + 8, half: 18, w: 12 },
    { y: HORIZON + 14, half: 26, w: 16 },
    { y: HORIZON + 21, half: 34, w: 12 },
    { y: HORIZON + 29, half: 42, w: 18 },
    { y: HORIZON + 38, half: 50, w: 10 },
  ];
  for (let i = 0; i < shimmerRows.length; i++) {
    const r = shimmerRows[i];
    const wobble = reduced ? 0 : Math.round(Math.sin(t * 1.8 + i * 1.3) * 5);
    px(ctx, 356 - r.half + wobble, r.y, r.w, 2, "rgba(255,231,163,0.5)");
    px(ctx, 356 + r.half - r.w - wobble, r.y + 2, r.w - 2, 1, "rgba(246,200,95,0.34)");
  }

  // Rolling wave glints drifting with time.
  for (let row = 0; row < 4; row++) {
    const y = HORIZON + 12 + row * 12;
    const speed = 4 + row * 1.6;
    const shift = reduced ? 0 : wrapMod(t * speed + scrollPx * 0.06, 26);
    for (let k = -1; k < 20; k++) {
      const bx = k * 26 + ((row % 2) * 11) - shift;
      const wy = y + ((k * 7 + row * 5) % 6);
      if ((k + row) % 3 === 0) continue;
      const len = 5 + ((k + row * 2) % 5);
      px(ctx, Math.round(bx), wy, len, 1, row < 2 ? "#3b8fa0" : "#2d7d8f");
    }
  }

  drawSailboat(ctx, 248, 206, t, reduced);

  // Boardwalk road foreground (matches Brew Bay's warm edge + teal trim).
  px(ctx, 0, ROAD_Y, W, H - ROAD_Y, B.groundBody);
  px(ctx, 0, ROAD_Y, W, 2, B.groundTop);
  px(ctx, 0, ROAD_Y + 2, W, 2, B.groundEdge);
  px(ctx, 0, ROAD_Y + 4, W, 3, B.verge);
  drawLaneMark(ctx, scrollPx);

  // Café corner props sitting on the boardwalk edge.
  drawBiomeElement(ctx, B, "beach-shack", 58, ROAD_Y + 4, 0, 1);
  drawBiomeElement(ctx, B, "palm", 118, ROAD_Y + 4, 0, 0);
  drawBiomeElement(ctx, B, "palm-umbrella", 420, ROAD_Y + 4, 0, 2);
  drawBiomeElement(ctx, B, "palm", 446, ROAD_Y + 4, 1, 0);

  // Soft bottom vignette so road dashes fade into the lower edge.
  ctx.save();
  ctx.fillStyle = "rgba(7,10,17,0.34)";
  ctx.fillRect(0, ROAD_Y + 10, W, H - ROAD_Y - 10);
  ctx.restore();
}
