import { px } from "../../pixel";
import type { Ctx, Biome } from "../../types";
import { NEON_ELEMENTS } from "./elements";
import { drawFar } from "./backdrop";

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
