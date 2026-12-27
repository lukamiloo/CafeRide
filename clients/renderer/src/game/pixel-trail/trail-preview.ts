// Static pixel-art scene preview for trail picker cards. Renders the real side
// view at a point along the route, then crops horizontally (keeping the sky,
// sun, background and Cade) to a 4:3-ish thumbnail.
import { loadPreferences } from "../../app/preferences";
import { drawScene, TRAIL_HEIGHT, TRAIL_WIDTH } from "./renderer";
import type { Trail, VisualState } from "./types";
import { VISUAL_PX_PER_M, worldInfo } from "./world";

export const TRAIL_PREVIEW_WIDTH = 260;
export const TRAIL_PREVIEW_HEIGHT = 180;

export function renderTrailPreview(canvas: HTMLCanvasElement, trail: Trail): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const off = document.createElement("canvas");
  off.width = TRAIL_WIDTH;
  off.height = TRAIL_HEIGHT;
  const octx = off.getContext("2d");
  if (!octx) return;
  octx.imageSmoothingEnabled = false;

  const d = trail.distanceM * 0.34;
  const info = worldInfo(trail, d);
  const visual: VisualState = {
    powerW: 205,
    powerNorm: 0.51,
    cadenceRpm: 82,
    cadenceNorm: 0.68,
    speedMps: 7.2,
    speedNorm: 0.48,
    heartRateBpm: 132,
    heartRateNorm: 0.6,
    pedalAngle: 1.15,
    wheelAngle: 2.4,
    moving: true,
    reducedMotion: true,
  };
  drawScene(octx, info, visual, 0, d * VISUAL_PX_PER_M, loadPreferences().appearance);

  const srcW = Math.round((TRAIL_HEIGHT * TRAIL_PREVIEW_WIDTH) / TRAIL_PREVIEW_HEIGHT);
  const srcX = Math.max(0, Math.min(TRAIL_WIDTH - srcW, 26));
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(
    off,
    srcX,
    0,
    srcW,
    TRAIL_HEIGHT,
    0,
    0,
    canvas.width,
    canvas.height,
  );
}
