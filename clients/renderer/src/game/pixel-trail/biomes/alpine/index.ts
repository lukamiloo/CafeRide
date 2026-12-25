// High Alpine — a harsh, snow-dusted rocky climb above the tree line: jagged
// stratified peaks, a distant glacier band, a slow gondola crossing the sky,
// and a roadside catalog of cold-weather trail furniture.
// Backdrop layers are world-indexed (slot k -> x) and only ever wrap offscreen.

import { px, wrapMod } from "../../pixel";
import type { Ctx, Biome } from "../../types";
import { A } from "./shared";
import { ELEMENTS } from "./elements";
import { drawFar } from "./backdrop";

// ---- roadside verge tufts ------------------------------------------------------

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  const v = wrapMod(variant, 4);
  if (v === 0) {
    // snow tuft
    px(ctx, x, topY - 2, 5, 2, A.snow);
    px(ctx, x + 1, topY - 3, 3, 1, "#ffffff");
    px(ctx, x + 4, topY - 1, 2, 1, A.snowShade);
    px(ctx, x, topY - 1, 2, 1, A.snowShade);
  } else if (v === 1) {
    // frosted grass blades
    px(ctx, x, topY - 3, 1, 3, "#8fb0c8");
    px(ctx, x + 1, topY - 2, 1, 2, "#b9d4ea");
    px(ctx, x + 2, topY - 3, 1, 3, "#d6e6f2");
    px(ctx, x + 1, topY - 1, 3, 1, A.snow);
    px(ctx, x + 3, topY - 2, 1, 2, A.snowLit);
  } else if (v === 2) {
    // little snow-capped rock
    px(ctx, x, topY - 2, 5, 2, "#4a6382");
    px(ctx, x + 1, topY - 3, 3, 1, A.snowLit);
    px(ctx, x + 3, topY - 2, 2, 1, "#7d99b8");
    px(ctx, x, topY - 1, 1, 1, "#2c3e55");
  } else {
    // orange route-marker wand in a snow lump
    px(ctx, x, topY - 5, 1, 5, A.orange);
    px(ctx, x, topY - 6, 1, 1, A.gold);
    px(ctx, x, topY - 4, 1, 1, A.orangeLit);
    px(ctx, x - 1, topY - 2, 3, 1, A.snow);
    px(ctx, x - 2, topY - 1, 5, 1, A.snowLit);
    px(ctx, x + 2, topY - 1, 2, 1, A.snowShade);
  }
}

// ---- biome -----------------------------------------------------------------------

export const ALPINE_BIOME: Biome = {
  id: "alpine",
  name: "High Alpine",
  sky: ["#1f4f86", "#2c68a3", "#4589bd", "#6faad0", "#a3c9e0", "#dcebf3"],
  sun: "#f4fbff",
  sunX: 322,
  sunY: 20,
  sunR: 9,
  stars: false,
  far1: "#8fb0cf",
  far2: "#263a55",
  sea: "#7fb5d6",
  seaHi: "#e8f6ff",
  groundTop: "#f2f8fc",
  groundBody: "#263a55",
  groundEdge: "#b9d4ea",
  pathDot: "#f6c85f",
  verge: "#22344e",
  accent: "#7dd3fc",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(244, 250, 255, 0.66)",
  stampArt: [
    "...o....",
    "..ooo...",
    "...w....",
    "..www...",
    "..wsw...",
    ".sswss..",
    "ssswsss.",
    "........",
  ],
  stampColors: { o: "#fb923c", w: "#f4faff", s: "#6f8fb3" },
  propSpacing: 225,
  elements: ELEMENTS,
  drawFar,
  drawVerge,
};
