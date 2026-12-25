import { hash, px } from "../pixel";
import type { Biome, BiomeElement, Ctx } from "../types";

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

function drawFar(ctx: Ctx, offPx: number, baseY: number): void {
  drawCityLayer(ctx, offPx, 0.02, 38, "#1b1844", 92, false, 31, baseY);
  drawCityLayer(ctx, offPx, 0.055, 29, "#120f2f", 108, true, 77, baseY);
}

const NEON_ELEMENTS: readonly BiomeElement[] = [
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

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x, topY - 4, 1, 4, "#4fd1c5");
  } else if (variant === 1) {
    px(ctx, x, topY - 3, 1, 3, "#fb7185");
    px(ctx, x + 3, topY - 2, 2, 1, "#4fd1c5");
  } else if (variant === 2) {
    px(ctx, x, topY - 2, 1, 2, "#7c5cff");
    px(ctx, x + 2, topY - 3, 1, 3, "#fb7185");
  }
}

export const NEON_ESPRESSO: Biome = {
  id: "neon",
  name: "Neon Espresso",
  sky: ["#100b28", "#190f38", "#281450", "#3b1c66", "#542378"],
  sun: "#fb7185",
  sunX: 380,
  sunY: 42,
  sunR: 16,
  stars: true,
  far1: "#1b1844",
  far2: "#120f2f",
  sea: "#151135",
  seaHi: "#4fd1c5",
  groundTop: "#fb7185",
  groundBody: "#14112b",
  groundEdge: "#4fd1c5",
  pathDot: "#4fd1c5",
  verge: "#0d0b21",
  accent: "#4fd1c5",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(79, 209, 197, 0.14)",
  stampArt: [
    "........",
    ".bb..bb.",
    ".bw..bw.",
    "bbwbbpw.",
    "bbwbbpw.",
    "cccccccc",
    "........",
    "........",
  ],
  stampColors: { b: "#fb7185", w: "#4fd1c5", p: "#f6c85f", c: "#7c5cff" },
  elements: NEON_ELEMENTS,
  drawFar,
  drawVerge,
};
