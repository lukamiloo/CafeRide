// Small live preview of Cade + bike using the real pixel-art sprite and the
// draft appearance colours. Renders on a small logical canvas (nearest-
// neighbour CSS scaling) without touching game state; reduced motion means
// the preview is always a static rest pose.
import { drawCadeRider } from "../../game/pixel-trail/renderer";
import { TRAILS } from "../../game/pixel-trail/trails";
import type { RiderAppearance } from "../../../../desktop/electron/appearance-contract";
import type { VisualState } from "../../game/pixel-trail/types";

export const APPEARANCE_PREVIEW_WIDTH = 240;
export const APPEARANCE_PREVIEW_HEIGHT = 128;

const PREVIEW_VISUAL: VisualState = {
  powerW: 0,
  powerNorm: 0,
  cadenceRpm: 0,
  cadenceNorm: 0,
  speedMps: 0,
  speedNorm: 0,
  heartRateBpm: null,
  heartRateNorm: 0,
  pedalAngle: 1.1,
  wheelAngle: 2.2,
  moving: false,
  reducedMotion: true,
};

export function drawRiderPreview(canvas: HTMLCanvasElement, appearance: RiderAppearance): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  if (canvas.width !== APPEARANCE_PREVIEW_WIDTH) canvas.width = APPEARANCE_PREVIEW_WIDTH;
  if (canvas.height !== APPEARANCE_PREVIEW_HEIGHT) canvas.height = APPEARANCE_PREVIEW_HEIGHT;
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, APPEARANCE_PREVIEW_WIDTH, APPEARANCE_PREVIEW_HEIGHT);
  ctx.fillStyle = "#121a2b";
  ctx.fillRect(0, 0, APPEARANCE_PREVIEW_WIDTH, APPEARANCE_PREVIEW_HEIGHT);
  ctx.fillStyle = "#1f2d45";
  ctx.fillRect(0, APPEARANCE_PREVIEW_HEIGHT - 30, APPEARANCE_PREVIEW_WIDTH, 30);
  ctx.fillStyle = "#31435f";
  ctx.fillRect(0, APPEARANCE_PREVIEW_HEIGHT - 30, APPEARANCE_PREVIEW_WIDTH, 2);
  const biome = TRAILS[0]?.biome;
  if (!biome) return;
  drawCadeRider(
    ctx,
    biome,
    PREVIEW_VISUAL,
    0,
    APPEARANCE_PREVIEW_WIDTH / 2,
    APPEARANCE_PREVIEW_HEIGHT - 28,
    0,
    1.35,
    appearance,
  );
}
