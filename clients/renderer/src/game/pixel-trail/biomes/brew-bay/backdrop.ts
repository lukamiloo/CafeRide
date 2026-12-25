import { px, pixelCircle, hash, wrapMod } from "../../pixel";
import type { Ctx } from "../../types";

export function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  const sea = "#1d526a";
  const seaDeep = "#18465f";
  const seaHi = "#2d7d8f";
  const far1 = "#214661";

  // Distant archipelago haze on the horizon, continuous with scroll so the
  // silhouette breathes instead of snapping at a tile edge.
  for (let x = 0; x < 480; x += 2) {
    const y =
      70 +
      Math.round(
        Math.sin((x + offPx * 0.008) * 0.02 + 0.5) * 3 +
          Math.sin((x + offPx * 0.016) * 0.055) * 1.6,
      );
    px(ctx, x, y, 2, baseY - y, "#3a6a80");
  }

  // Distant headland silhouette + second low island tucked behind it.
  pixelCircle(ctx, 138, 79, 17, "#2b5a70");
  px(ctx, 121, 79, 34, 4, "#2b5a70");
  pixelCircle(ctx, 68, 76, 30, far1);
  px(ctx, 0, 78, 480, 5, far1);

  // Sea band + depth gradient + world-indexed glints.
  px(ctx, 0, 82, 480, baseY - 82, sea);
  px(ctx, 0, 94, 480, Math.max(0, baseY - 94), seaDeep);
  px(ctx, 0, 82, 480, 1, seaHi);
  const glintSpacing = 11;
  const glintWorld = offPx * 0.15;
  const glintStart = Math.floor((glintWorld - 14) / glintSpacing);
  const glintEnd = Math.ceil((glintWorld + 494) / glintSpacing);
  for (let k = glintStart; k <= glintEnd; k++) {
    const gx = k * glintSpacing - glintWorld;
    const sy = 87 + wrapMod(k * 7, 24);
    if (hash(k * 1.37 + 3.1) > 0.16) px(ctx, gx, sy, 5, 1, seaHi);
    if (hash(k * 2.91 + 7.7) > 0.44) px(ctx, gx + 5, sy + 9, 4, 1, "rgba(45,125,143,0.7)");
    if (hash(k * 4.31 + 1.9) > 0.72) px(ctx, gx + 2, sy + 15, 3, 1, "#6ee7d8");
  }

  // Lighthouse on the headland, with a faint warm beam and keeper's cottage.
  px(ctx, 62, 52, 5, 24, "#dfe9f2");
  px(ctx, 62, 57, 5, 5, "#fb7185");
  px(ctx, 60, 49, 9, 3, "#26344d");
  px(ctx, 63, 47, 3, 2, "#f6c85f");
  px(ctx, 48, 71, 10, 7, "#d9e5ef");
  px(ctx, 47, 69, 12, 2, "#b75d64");
  px(ctx, 50, 73, 2, 2, "#f6c85f");
  ctx.globalAlpha = 0.12;
  px(ctx, 66, 47, 30, 2, "#ffe7a3");
  px(ctx, 66, 49, 18, 2, "#ffe7a3");
  ctx.globalAlpha = 1;

  // Gulls gliding over the bay.
  const gullShift = offPx * 0.12;
  for (let i = 0; i < 5; i++) {
    const gx = Math.round(wrapMod(i * 101 + 30 - gullShift, 560)) - 30;
    const gy = 54 + ((i * 9) % 16);
    px(ctx, gx, gy + 1, 1, 1, "#e8ecf4");
    px(ctx, gx - 1, gy, 1, 1, "#e8ecf4");
    px(ctx, gx + 1, gy, 1, 1, "#e8ecf4");
    px(ctx, gx + 2, gy + 1, 1, 1, "#c7d4e2");
  }

  // A small sailboat and a far cargo freighter drifting along the horizon.
  const shipX = wrapMod(640 - offPx * 0.028, 900) - 90;
  if (shipX > -80 && shipX < 540) {
    px(ctx, shipX, 93, 44, 3, "#173a50");
    px(ctx, shipX + 5, 88, 8, 5, "#284f66");
    px(ctx, shipX + 16, 86, 4, 7, "#d8e2ea");
    px(ctx, shipX + 22, 87, 4, 6, "#c97b74");
    px(ctx, shipX + 28, 89, 5, 4, "#e3c489");
    px(ctx, shipX + 38, 86, 2, 7, "#284f66");
    px(ctx, shipX + 2, 96, 40, 1, "rgba(45,125,143,0.4)");
  }
  const boatX = wrapMod(210 - offPx * 0.045, 720) - 70;
  if (boatX > -30 && boatX < 500) {
    px(ctx, boatX, 97, 18, 2, "#162a3d");
    px(ctx, boatX + 2, 96, 14, 1, "#dfe9f2");
    px(ctx, boatX + 8, 82, 2, 15, "#e8ecf4");
    px(ctx, boatX + 10, 84, 7, 5, "#f1e4cf");
    px(ctx, boatX + 10, 89, 9, 5, "#e3d2b8");
    px(ctx, boatX + 2, 99, 14, 1, "rgba(45,125,143,0.55)");
  }
}
