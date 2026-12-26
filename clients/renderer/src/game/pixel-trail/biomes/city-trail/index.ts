// London — golden-hour ride along the Thames: warm brick townhouses, red
// double-deckers, black cabs, Tube roundels and royal sentries under a skyline
// of St Paul's, the London Eye, Big Ben and Tower Bridge. No neon here; this
// is the everyday city before a later neon theme. The internal biome id stays
// "city" (and the trail ids city-trail / city-grand-tour) for compatibility.

import { px } from "../../pixel";
import type { Ctx, Biome } from "../../types";
import { CITY_ELEMENTS } from "./elements";
import { drawFar } from "./backdrop";

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    px(ctx, x, topY - 3, 1, 3, "#5c8a6b");
    px(ctx, x + 2, topY - 2, 1, 2, "#7aa886");
    px(ctx, x + 1, topY - 4, 1, 1, "#f6c85f");
  } else if (variant === 1) {
    px(ctx, x, topY - 2, 4, 2, "#3f6d5f");
  } else if (variant === 2) {
    px(ctx, x, topY - 2, 2, 2, "#e07a6b");
    px(ctx, x + 3, topY - 1, 2, 1, "#d9b16c");
  } else {
    // Painted curb stone.
    px(ctx, x, topY - 1, 7, 1, "#c9b089");
  }
}

export const CITY_TRAIL: Biome = {
  id: "city",
  name: "London",
  sky: ["#27436b", "#3c6490", "#6d8fb0", "#b7a99f", "#e8b784", "#f6d39b"],
  sun: "#fff1c9",
  sunX: 392,
  sunY: 40,
  sunR: 12,
  stars: false,
  far1: "#55708f",
  far2: "#2b405c",
  sea: "#2d5f7a",
  seaHi: "#5d98ad",
  groundTop: "#d8a363",
  groundBody: "#25324a",
  groundEdge: "#b97f4f",
  pathDot: "#f4d38f",
  verge: "#1b2638",
  accent: "#f0b56d",
  warm: "#f6c85f",
  coral: "#e07a6b",
  cloudTint: "rgba(255, 236, 214, 0.55)",
  stampArt: [
    "..bb....",
    ".bwb..b.",
    ".bbb.bb.",
    ".bbbbbb.",
    "..cc....",
    ".bbbb.p.",
    ".bwwb.p.",
    "cccccccc",
  ],
  stampColors: { b: "#55708f", w: "#f6d38c", c: "#d8a363", p: "#2b405c" },
  propSpacing: 210,
  streetSign: { board: "#1c6b4a", edge: "#f4f8f2", text: "#f7faf5", post: "#202b36" },
  elements: CITY_ELEMENTS,
  drawFar,
  drawVerge,
};
