import { px } from "../../pixel";
import type { Ctx, Biome } from "../../types";
import { AURORA_ELEMENTS } from "./elements";
import { drawFar } from "./backdrop";

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x, topY - 2, 4, 2, "#e8f4ff");
    px(ctx, x + 1, topY - 3, 2, 1, "#ffffff");
  } else if (variant === 1) {
    px(ctx, x, topY - 1, 3, 1, "#b9d5e8");
  } else if (variant === 2) {
    px(ctx, x, topY - 3, 1, 3, "#cfe5f7");
  } else {
    px(ctx, x, topY - 2, 3, 2, "#5a86a8");
    px(ctx, x + 1, topY - 3, 1, 1, "#cfe5f7");
  }
}

export const AURORA_ASCENT: Biome = {
  id: "aurora",
  name: "Aurora Ascent",
  sky: ["#061329", "#0b2340", "#113255", "#184465"],
  sun: "#e8f4ff",
  sunX: 396,
  sunY: 34,
  sunR: 10,
  stars: true,
  far1: "#1d3656",
  far2: "#142944",
  sea: "#21486b",
  seaHi: "#7dd3fc",
  groundTop: "#d8efff",
  groundBody: "#243a54",
  groundEdge: "#4fd1c5",
  pathDot: "#8fb8d8",
  verge: "#13283e",
  accent: "#4fd1c5",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(210, 235, 255, 0.26)",
  stampArt: [
    ".......y",
    "........",
    "..w.....",
    ".www..w.",
    ".www.www",
    "wwwwwwww",
    "........",
    "........",
  ],
  stampColors: { y: "#f6c85f", w: "#d8efff" },
  propSpacing: 225,
  elements: AURORA_ELEMENTS,
  drawFar,
  drawVerge,
};
