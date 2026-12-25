import { px, hash } from "../../pixel";
import type { Ctx, BiomeElement } from "../../types";

function drawBillboard(ctx: Ctx, x: number, base: number, idx: number): void {
  px(ctx, x, base - 30, 3, 30, "#24234d");
  const frame = idx % 2 ? "#4fd1c5" : "#fb7185";
  const inner = idx % 2 ? "#f6c85f" : "#4fd1c5";
  px(ctx, x - 15, base - 43, 33, 15, "#0c0b21");
  px(ctx, x - 15, base - 43, 33, 2, frame);
  px(ctx, x - 15, base - 30, 33, 2, frame);
  px(ctx, x - 15, base - 43, 2, 15, frame);
  px(ctx, x + 16, base - 43, 2, 15, frame);
  if (idx % 3 === 0) {
    px(ctx, x - 8, base - 39, 13, 8, inner);
    px(ctx, x + 5, base - 37, 3, 4, inner);
    px(ctx, x - 11, base - 40, 3, 10, inner);
  } else if (idx % 3 === 1) {
    for (let i = 0; i < 5; i++) {
      const bh = 3 + Math.floor(hash(idx * 2.1 + i) * 7);
      px(ctx, x - 10 + i * 5, base - 34 - bh, 3, bh, i % 2 ? inner : frame);
    }
  } else {
    for (let i = 0; i < 5; i++) {
      px(ctx, x - 10 + i * 4, base - 39 + Math.abs(2 - i), 3, 3, inner);
    }
    px(ctx, x + 10, base - 37, 4, 3, frame);
  }
  px(ctx, x - 2, base - 28, 7, 3, "#4fd1c5");
  px(ctx, x - 12, base - 28, 4, 2, frame);
  px(ctx, x + 9, base - 28, 4, 2, frame);
}

function drawNeonLamp(ctx: Ctx, x: number, base: number): void {
  px(ctx, x, base - 24, 2, 24, "#24234d");
  px(ctx, x - 4, base - 27, 10, 3, "#fb7185");
  px(ctx, x - 1, base - 25, 4, 2, "#fff0b8");
  px(ctx, x - 6, base - 29, 14, 2, "#4fd1c5");
}
export const NEON_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "billboard",
    weights: [34, 34, 34],
    draw: (ctx, x, base, variant) => drawBillboard(ctx, x, base, variant + 10),
  },
  {
    id: "neon-lamp",
    weights: [33, 33, 33],
    draw: (ctx, x, base) => drawNeonLamp(ctx, x, base),
  },
  {
    id: "neon-kiosk",
    weights: [33, 33, 33],
    draw: (ctx, x, base) => {
      drawNeonLamp(ctx, x - 10, base);
      px(ctx, x + 5, base - 20, 14, 20, "#161638");
      px(ctx, x + 7, base - 18, 10, 8, "#4fd1c5");
      px(ctx, x + 8, base - 16, 8, 2, "#fb7185");
      px(ctx, x + 9, base - 10, 6, 5, "#f6c85f");
    },
  },
];
