// Home attract-mode backdrop: a looping demo reel of Cade sprinting across
// CafeRide's trails using the shared Pixel Trail renderer. Every clip comes
// from the real trail catalog (biome, terrain, scenery, signs and rider
// appearance) and crossfades into the next so the title screen previews the
// whole game rather than a separate illustration. Rendering is deterministic
// from elapsed time; reduced motion freezes one representative frame.
import type { RiderAppearance } from "../../../desktop/electron/appearance-contract";
import { BIKE_X, drawScene } from "../game/pixel-trail/renderer";
import { TRAILS } from "../game/pixel-trail/trails";
import type { Ctx, Trail, VisualState } from "../game/pixel-trail/types";
import {
  PEDAL_ANIM_FACTOR,
  VISUAL_PX_PER_M,
  WHEEL_SPIN_PER_MPS,
  worldInfo,
} from "../game/pixel-trail/world";

export const HOME_BG_WIDTH = 480;
export const HOME_BG_HEIGHT = 270;

// Frame the shared 480×270 side-scroller slightly zoomed and anchored so Cade
// rides in the clear left lane beside the centered menu cards instead of
// disappearing behind them. Zoom keeps the transformed scene covering the
// whole logical canvas with no blank edges.
export const HOME_REEL_ZOOM = 1.36;
export const HOME_REEL_RIDER_X = 50;
const HOME_REEL_OFFSET_X = HOME_REEL_RIDER_X - BIKE_X * HOME_REEL_ZOOM;
const HOME_REEL_OFFSET_Y = -HOME_BG_HEIGHT * (HOME_REEL_ZOOM - 1) + 1;

// Attract reel timing and the demo rider's fast-but-plausible effort.
export const HOME_REEL_SEGMENT_S = 6.4;
export const HOME_REEL_FADE_S = 1.1;
export const HOME_REEL_SPEED_MPS = 12.5;
export const HOME_REEL_CADENCE_RPM = 96;
export const HOME_REEL_POWER_W = 310;
const HOME_STATIC_T = 2.4;

// Order the reel by round-robin across biomes so consecutive clips always
// change scenery and the first pass visits every biome the game offers.
function buildReelOrder(trails: readonly Trail[]): readonly Trail[] {
  const byBiome = new Map<string, Trail[]>();
  for (const trail of trails) {
    const group = byBiome.get(trail.biome.id);
    if (group) group.push(trail);
    else byBiome.set(trail.biome.id, [trail]);
  }
  const groups = [...byBiome.values()];
  const ordered: Trail[] = [];
  const rounds = Math.max(0, ...groups.map((group) => group.length));
  for (let round = 0; round < rounds; round++) {
    for (const group of groups) {
      const trail = group[round];
      if (trail) ordered.push(trail);
    }
  }
  return ordered;
}

export const HOME_REEL_ORDER: readonly Trail[] = buildReelOrder(TRAILS);

export interface HomeReelFrame {
  index: number;
  count: number;
  trail: Trail;
  nextTrail: Trail;
  // Elapsed seconds inside the current clip.
  segmentT: number;
  // Next clip's local time (negative during the crossfade pre-roll).
  nextSegmentT: number;
  // 0..1 crossfade weight toward nextTrail.
  fade: number;
}

// Deterministic starting point along each trail, spread across the route so
// the reel showcases different sections and landmarks.
export function homeReelStartM(trail: Trail, reelIndex: number): number {
  const fraction = 0.14 + ((reelIndex * 0.271 + 0.13) % 1) * 0.62;
  return trail.distanceM * fraction;
}

export function homeReelFrame(t: number, reduced: boolean): HomeReelFrame {
  const count = HOME_REEL_ORDER.length;
  const first = HOME_REEL_ORDER[0]!;
  if (reduced) {
    return {
      index: 0,
      count,
      trail: first,
      nextTrail: first,
      segmentT: HOME_STATIC_T,
      nextSegmentT: HOME_STATIC_T,
      fade: 0,
    };
  }
  const safeT = Number.isFinite(t) && t > 0 ? t : 0;
  const cycle = Math.floor(safeT / HOME_REEL_SEGMENT_S);
  const local = safeT - cycle * HOME_REEL_SEGMENT_S;
  const index = cycle % count;
  const nextIndex = (index + 1) % count;
  const fadeStart = HOME_REEL_SEGMENT_S - HOME_REEL_FADE_S;
  const fade =
    local > fadeStart ? Math.min(1, (local - fadeStart) / HOME_REEL_FADE_S) : 0;
  return {
    index,
    count,
    trail: HOME_REEL_ORDER[index]!,
    nextTrail: HOME_REEL_ORDER[nextIndex]!,
    segmentT: local,
    nextSegmentT: local - HOME_REEL_SEGMENT_S,
    fade,
  };
}

function homeReelVisual(sceneT: number, reduced: boolean): VisualState {
  const speedMps = HOME_REEL_SPEED_MPS;
  const cadenceRpm = HOME_REEL_CADENCE_RPM;
  const powerW = HOME_REEL_POWER_W;
  return {
    powerW,
    powerNorm: Math.min(1, powerW / 400),
    cadenceRpm,
    cadenceNorm: Math.min(1, cadenceRpm / 120),
    speedMps,
    speedNorm: Math.min(1, speedMps / 15),
    // No heartbeat border pulse on the title screen; this is a calm attract reel.
    heartRateBpm: null,
    heartRateNorm: 0,
    pedalAngle: sceneT * (cadenceRpm / 60) * PEDAL_ANIM_FACTOR,
    wheelAngle: sceneT * speedMps * WHEEL_SPIN_PER_MPS,
    moving: true,
    reducedMotion: reduced,
  };
}

function drawHomeClip(
  ctx: Ctx,
  trail: Trail,
  reelIndex: number,
  localT: number,
  sceneT: number,
  reduced: boolean,
  appearance?: RiderAppearance,
): void {
  const distanceM = Math.max(
    0,
    homeReelStartM(trail, reelIndex) + localT * HOME_REEL_SPEED_MPS,
  );
  const info = worldInfo(trail, distanceM);
  const visual = homeReelVisual(sceneT, reduced);
  drawScene(ctx, info, visual, sceneT, distanceM * VISUAL_PX_PER_M, appearance);
}

// Draws the reel into a 480×270 logical canvas. When `buffer` (an offscreen
// 480×270 canvas) is supplied, the end of each clip crossfades into the next.
// Returns the active reel frame so the caller can label the current trail.
export function drawHomeBackdrop(
  ctx: Ctx,
  t: number,
  reduced: boolean,
  appearance?: RiderAppearance,
  buffer?: HTMLCanvasElement,
): HomeReelFrame {
  const frame = homeReelFrame(t, reduced);
  const sceneT = reduced ? HOME_STATIC_T : Number.isFinite(t) && t > 0 ? t : 0;
  ctx.imageSmoothingEnabled = false;
  ctx.save();
  ctx.translate(HOME_REEL_OFFSET_X, HOME_REEL_OFFSET_Y);
  ctx.scale(HOME_REEL_ZOOM, HOME_REEL_ZOOM);
  drawHomeClip(
    ctx,
    frame.trail,
    frame.index,
    frame.segmentT,
    sceneT,
    reduced,
    appearance,
  );
  ctx.restore();

  if (frame.fade > 0 && buffer) {
    const bufferCtx = buffer.getContext("2d");
    if (bufferCtx) {
      if (buffer.width !== HOME_BG_WIDTH) buffer.width = HOME_BG_WIDTH;
      if (buffer.height !== HOME_BG_HEIGHT) buffer.height = HOME_BG_HEIGHT;
      bufferCtx.imageSmoothingEnabled = false;
      drawHomeClip(
        bufferCtx,
        frame.nextTrail,
        (frame.index + 1) % frame.count,
        frame.nextSegmentT,
        sceneT,
        false,
        appearance,
      );
      ctx.save();
      ctx.globalAlpha = frame.fade;
      ctx.translate(HOME_REEL_OFFSET_X, HOME_REEL_OFFSET_Y);
      ctx.scale(HOME_REEL_ZOOM, HOME_REEL_ZOOM);
      ctx.drawImage(buffer, 0, 0);
      ctx.restore();
    }
  }
  return frame;
}
