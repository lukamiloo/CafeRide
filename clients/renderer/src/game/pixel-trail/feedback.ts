// Live telemetry feedback overlays shared by the ride view and HUD cam.
// Keeps metric-driven effects (heart-rate pulse, effort colours) in one place.
import { px } from "./pixel";
import type { Ctx, VisualState } from "./types";
import { hrColorForBpm } from "./world";

// A chunky pixel vignette that beats with live heart rate. Intensity scales
// with heart-rate reserve so a calm ride is barely visible and hard efforts
// pulse clearly in the HR zone colour.
export function drawHeartbeatVignette(
  ctx: Ctx,
  visual: VisualState,
  t: number,
  width: number,
  height: number,
): void {
  if (visual.reducedMotion || visual.heartRateBpm === null || visual.heartRateBpm <= 0) {
    return;
  }
  const bpm = visual.heartRateBpm;
  const phase = (t * (bpm / 60)) % 1;
  const pulse = Math.pow(Math.max(0, 1 - phase / 0.32), 2);
  const alpha = (0.045 + 0.15 * visual.heartRateNorm) * pulse;
  if (alpha < 0.012) return;

  const color = hrColorForBpm(bpm);
  ctx.save();
  ctx.globalAlpha = Math.min(0.32, alpha);
  px(ctx, 0, 0, width, 3, color);
  px(ctx, 0, height - 3, width, 3, color);
  px(ctx, 0, 0, 3, height, color);
  px(ctx, width - 3, 0, 3, height, color);
  ctx.globalAlpha = Math.min(0.22, alpha * 0.6);
  px(ctx, 0, 3, width, 1, color);
  px(ctx, 0, height - 4, width, 1, color);
  px(ctx, 3, 0, 1, height, color);
  px(ctx, width - 4, 0, 1, height, color);
  ctx.restore();
}
