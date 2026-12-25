// Elevation-profile widget shared by the trail picker and the in-game route
// HUD. Draws the full route profile (climb sections amber, descents teal) with
// section ticks, start/finish lines and an optional current-position marker.
import type { Trail } from "./types";

export interface ElevationProfileOptions {
  distanceM?: number | null;
  showMarker?: boolean;
  showSections?: boolean;
  // Logical drawing size in pixels. Defaults to the canvas bitmap size; the
  // pop-out HUD passes its CSS-pixel box while the backing store is DPR-scaled
  // (with a matching context transform) so the pixel-art marker keeps its size.
  logicalWidth?: number;
  logicalHeight?: number;
}

const clamp = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

function gradeStyle(grade: number): { fill: string; line: string } {
  if (grade > 0.7) return { fill: "rgba(246, 200, 95, 0.24)", line: "#f6c85f" };
  if (grade < -0.7) return { fill: "rgba(79, 209, 197, 0.2)", line: "#4fd1c5" };
  return { fill: "rgba(160, 175, 200, 0.14)", line: "#cbd5e6" };
}

export function drawElevationProfile(
  canvas: HTMLCanvasElement,
  trail: Trail,
  options: ElevationProfileOptions = {},
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = Math.max(1, Math.round(options.logicalWidth ?? canvas.width));
  const H = Math.max(1, Math.round(options.logicalHeight ?? canvas.height));
  ctx.clearRect(0, 0, W, H);
  if (trail.distanceM <= 0) return;

  const padX = Math.max(3, Math.round(W * 0.018));
  const padTop = Math.max(10, Math.round(H * 0.18));
  const padBottom = Math.max(7, Math.round(H * 0.12));
  const plotW = W - padX * 2;
  const floorY = H - padBottom;

  // Sample elevation across the whole route.
  const cols = Math.max(24, Math.floor(plotW / 2));
  const elevations = new Float32Array(cols + 1);
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i <= cols; i++) {
    const e = trail.elevationAt((i / cols) * trail.distanceM);
    elevations[i] = e;
    if (e < min) min = e;
    if (e > max) max = e;
  }
  if (max - min < 1) {
    max = min + 1;
  }
  const range = max - min;
  const yFor = (e: number): number => padTop + (1 - (e - min) / range) * (floorY - padTop);

  // Baseline.
  ctx.fillStyle = "rgba(255, 255, 255, 0.16)";
  ctx.fillRect(padX, floorY, plotW, 1);

  // Section divider ticks (subtle).
  if (options.showSections !== false) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.18)";
    for (let i = 1; i < trail.sections.length; i++) {
      const x = Math.round(padX + (trail.sections[i].startM / trail.distanceM) * plotW);
      ctx.fillRect(x, floorY - 4, 1, 4);
      ctx.fillRect(x, padTop, 1, 2);
    }
  }

  // Profile columns shaded by local grade + bright crest line.
  const step = plotW / cols;
  for (let i = 0; i <= cols; i++) {
    const m = (i / cols) * trail.distanceM;
    const x = Math.round(padX + i * step);
    const y = Math.round(yFor(elevations[i]));
    const style = gradeStyle(trail.gradePctAt(m));
    ctx.fillStyle = style.fill;
    ctx.fillRect(x, y, Math.max(1, Math.ceil(step)), Math.max(1, floorY - y + 1));
    ctx.fillStyle = style.line;
    ctx.fillRect(x, y, Math.max(1, Math.ceil(step)), Math.max(1, Math.round(H * 0.026)));
  }

  // Start / finish posts.
  ctx.fillStyle = "#f1e4cf";
  ctx.fillRect(padX, floorY - 5, 2, 5);
  ctx.fillRect(W - padX - 2, floorY - 5, 2, 5);
  ctx.fillStyle = "rgba(246, 200, 95, 0.85)";
  ctx.fillRect(padX, floorY - 5, 2, 2);
  ctx.fillRect(W - padX - 2, floorY - 5, 2, 2);

  // Current position marker (Cade's little cup head) + playhead line.
  if (options.showMarker !== false && options.distanceM != null) {
    const p = clamp(options.distanceM / trail.distanceM, 0, 1);
    const mx = Math.round(padX + p * plotW);
    ctx.fillStyle = "rgba(7, 10, 18, 0.7)";
    ctx.fillRect(mx - 1, padTop - 2, 1, floorY - padTop + 4);
    ctx.fillStyle = "#fff4c2";
    ctx.fillRect(mx, padTop - 2, 1, floorY - padTop + 4);

    const e = trail.elevationAt(p * trail.distanceM);
    const my = clamp(Math.round(yFor(e)), 1, floorY - 1);
    const ty = Math.max(1, my - 11);
    // 9×9 pixel cup marker.
    ctx.fillStyle = "#101624";
    ctx.fillRect(mx - 4, ty, 9, 9);
    ctx.fillStyle = "#f1e4cf";
    ctx.fillRect(mx - 3, ty + 1, 7, 7);
    ctx.fillStyle = "#fb7185";
    ctx.fillRect(mx - 3, ty + 4, 7, 2);
    ctx.fillStyle = "#101624";
    ctx.fillRect(mx - 1, ty + 3, 1, 1);
    ctx.fillRect(mx + 1, ty + 3, 1, 1);
    ctx.fillStyle = "#f6c85f";
    ctx.fillRect(mx - 1, ty + 1, 3, 1);
    // Handle.
    ctx.fillStyle = "#f1e4cf";
    ctx.fillRect(mx + 4, ty + 3, 1, 3);
  }
}
