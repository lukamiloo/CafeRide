import { px, hash } from "../../pixel";
import type { Ctx } from "../../types";

function drawCityLayer(
  ctx: Ctx,
  offPx: number,
  parallax: number,
  spacing: number,
  color: string,
  minTop: number,
  windows: boolean,
  seed: number,
  baseY: number,
): void {
  const tile = spacing * 16;
  const shift = (offPx * parallax) % tile;
  for (let k = -1; k < 18; k++) {
    const idx = k + seed;
    const bx = Math.floor(k * spacing + 12 - shift);
    if (bx < -spacing || bx > 480 + spacing) continue;
    const bw = Math.floor(spacing * 0.7 + hash(idx) * spacing * 0.25);
    const bh = Math.floor(24 + hash(idx * 2.3) * 48);
    const top = minTop + (70 - bh) * 0.72;
    px(ctx, bx, top, bw, baseY - top, color);
    if (hash(idx * 3.1) > 0.6) {
      px(ctx, bx + Math.floor(bw / 2), top - 6, 2, 6, color);
      px(ctx, bx + Math.floor(bw / 2), top - 7, 2, 2, "#fb7185");
    } else if (hash(idx * 4.7) > 0.55) {
      px(ctx, bx + 3, top - 4, Math.max(4, bw - 7), 4, color);
    }
    if (windows) {
      const winCols = ["#f6c85f", "#4fd1c5", "#fb7185"];
      for (let wy = top + 7; wy < baseY - 8; wy += 7) {
        for (let wx = bx + 4; wx < bx + bw - 4; wx += 6) {
          if (hash(idx + wx * 1.3 + wy * 2.1) > 0.62) {
            const wc = winCols[Math.floor(hash(wx + wy) * winCols.length)];
            px(ctx, wx, wy, 2, 3, wc);
          }
        }
      }
    }
  }
}
export function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  drawCityLayer(ctx, offPx, 0.02, 38, "#1b1844", 92, false, 31, baseY);
  drawCityLayer(ctx, offPx, 0.055, 29, "#120f2f", 108, true, 77, baseY);
}
