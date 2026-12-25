import { px } from "../../pixel";
import type { Ctx, Biome } from "../../types";
import { BREW_ELEMENTS } from "./elements";
import { drawFar } from "./backdrop";

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x, topY - 2, 1, 2, "#4fd1c5");
    px(ctx, x + 2, topY - 3, 1, 3, "#6ee7d8");
  } else if (variant === 1) {
    px(ctx, x, topY - 1, 3, 1, "#b07a4d");
  } else if (variant === 2) {
    px(ctx, x, topY - 4, 1, 4, "#3aa5a0");
    px(ctx, x + 2, topY - 2, 1, 2, "#4fd1c5");
  } else {
    px(ctx, x, topY - 1, 2, 1, "#f1e4cf");
    px(ctx, x + 4, topY - 2, 1, 2, "#3aa5a0");
  }
}

export const BREW_BAY: Biome = {
  id: "brew",
  name: "Brew Bay",
  sky: ["#1b244d", "#33366f", "#684686", "#b36080", "#e8926c", "#f6c85f"],
  sun: "#ffe7a3",
  sunX: 388,
  sunY: 42,
  sunR: 13,
  stars: false,
  far1: "#214661",
  far2: "#18354e",
  sea: "#1d526a",
  seaHi: "#2d7d8f",
  groundTop: "#f2b56b",
  groundBody: "#1e2c42",
  groundEdge: "#4fd1c5",
  pathDot: "#f6c85f",
  verge: "#173149",
  accent: "#4fd1c5",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(255, 225, 195, 0.52)",
  stampArt: [
    "........",
    "...yy...",
    "..yyyy..",
    "...yy...",
    "........",
    "c.c.c.c.",
    ".c.c.c.c",
    "........",
  ],
  stampColors: { y: "#f6c85f", c: "#4fd1c5" },
  propSpacing: 215,
  elements: BREW_ELEMENTS,
  drawFar,
  drawVerge,
};
