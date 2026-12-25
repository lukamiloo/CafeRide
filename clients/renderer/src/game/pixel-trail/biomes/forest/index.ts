// Redwood Forest — giant redwood and cedar rail-trail under a bright, filtered
// green-gold canopy. Backdrop layers are all world-indexed (slot k -> x) so
// nothing ever snaps, wraps or flickers while scrolling.

import { px, wrapMod } from "../../pixel";
import type { Ctx, Biome } from "../../types";
import { F } from "./shared";
import { ELEMENTS } from "./elements";
import { drawFar } from "./backdrop";

// ---- roadside verge tufts ------------------------------------------------------------

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  const v = wrapMod(variant, 4);
  if (v === 0) {
    // grass tuft
    px(ctx, x, topY - 3, 1, 3, "#5fae5e");
    px(ctx, x + 1, topY - 2, 1, 2, "#3f8a54");
    px(ctx, x - 1, topY - 2, 1, 2, "#7cc46a");
    px(ctx, x + 2, topY - 1, 1, 1, "#2d6a48");
  } else if (v === 1) {
    // tiny fern sprout
    px(ctx, x, topY - 2, 1, 2, "#3f8a54");
    px(ctx, x - 1, topY - 3, 1, 1, "#6ab862");
    px(ctx, x + 1, topY - 3, 1, 1, "#6ab862");
    px(ctx, x - 2, topY - 2, 1, 1, "#4f9a58");
    px(ctx, x + 2, topY - 1, 2, 1, "#2d6a48");
  } else if (v === 2) {
    // amber wildflower sprig
    px(ctx, x, topY - 4, 1, 4, "#4f9a58");
    px(ctx, x - 1, topY - 5, 3, 2, F.gold);
    px(ctx, x, topY - 5, 1, 1, "#fff0b0");
    px(ctx, x + 3, topY - 2, 1, 2, "#3c8450");
    px(ctx, x + 2, topY - 2, 1, 1, "#57ab63");
  } else {
    // tiny red mushroom tucked into moss
    px(ctx, x, topY - 3, 4, 1, "#d9533f");
    px(ctx, x + 1, topY - 4, 2, 1, "#f2836a");
    px(ctx, x + 1, topY - 2, 2, 1, "#efe3c8");
    px(ctx, x + 1, topY - 1, 1, 1, "#c9b58f");
    px(ctx, x + 4, topY - 2, 2, 2, "#4f8a45");
    px(ctx, x + 5, topY - 3, 1, 1, "#7fb45c");
  }
}

// ---- biome -------------------------------------------------------------------------------

export const FOREST_BIOME: Biome = {
  id: "forest",
  name: "Redwood Forest",
  sky: ["#2c6f86", "#3f8f97", "#69b39b", "#9ad09c", "#cfe2a4", "#f2e6b0"],
  sun: "#ffe9a6",
  sunX: 374,
  sunY: 34,
  sunR: 12,
  stars: false,
  far1: "#3a7d6d",
  far2: "#173f38",
  sea: "#5fa58c",
  seaHi: "#a9e0b8",
  groundTop: "#6fae5a",
  groundBody: "#173a2f",
  groundEdge: "#92d06e",
  pathDot: "#e6c878",
  verge: "#12392e",
  accent: "#e0a458",
  warm: "#f6c85f",
  coral: "#fb7185",
  cloudTint: "rgba(246, 238, 196, 0.5)",
  stampArt: [
    "...gg...",
    "..gGGg..",
    ".gGGggg.",
    "..gGgg..",
    ".gGGggg.",
    "...tt...",
    "...tt...",
    "..tttt..",
  ],
  stampColors: { g: "#2f8a5a", G: "#8fd072", t: "#9a663d" },
  propSpacing: 205,
  elements: ELEMENTS,
  drawFar,
  drawVerge,
};
