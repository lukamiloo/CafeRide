import { px } from "../../pixel";
import type { Ctx, Biome } from "../../types";
import { PINEWOOD_ELEMENTS } from "./elements";
import { drawFar } from "./backdrop";

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x, topY - 3, 1, 3, "#58c28c");
    px(ctx, x + 2, topY - 2, 1, 2, "#4fd1c5");
  } else if (variant === 1) {
    px(ctx, x, topY - 2, 4, 2, "#2a6a55");
  } else if (variant === 2) {
    px(ctx, x, topY - 2, 1, 2, "#3a8a6a");
    px(ctx, x + 3, topY - 1, 2, 1, "#285c4b");
  } else {
    px(ctx, x, topY - 2, 2, 2, "#f1e4cf");
    px(ctx, x + 3, topY - 3, 1, 3, "#4fa872");
  }
}

export const PINEWOOD_PUMP: Biome = {
  id: "pine",
  name: "Pinewood Pump",
  sky: ["#193966", "#2463a0", "#3d96c8", "#75cdd0", "#b5e6c7"],
  sun: "#fff3b8",
  sunX: 402,
  sunY: 30,
  sunR: 11,
  stars: false,
  far1: "#245658",
  far2: "#1a4247",
  sea: "#2b6e75",
  seaHi: "#4fd1c5",
  groundTop: "#56b37d",
  groundBody: "#1d2e2e",
  groundEdge: "#4fd1c5",
  pathDot: "#8ee6a8",
  verge: "#173a32",
  accent: "#4fd1c5",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(240, 250, 245, 0.62)",
  stampArt: [
    "...gg...",
    "..gggg..",
    "...gg...",
    "..gggg..",
    ".gggggg.",
    "...tt...",
    "...tt...",
    "........",
  ],
  stampColors: { g: "#4fbd82", t: "#a56b45" },
  propSpacing: 205,
  elements: PINEWOOD_ELEMENTS,
  drawFar,
  drawVerge,
};
