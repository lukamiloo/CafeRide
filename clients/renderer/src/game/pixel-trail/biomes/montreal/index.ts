// Montreal — warm late-afternoon autumn light. Mount Royal's wooded hill and
// illuminated cross sit behind golden-stone mansard rowhouses; Saint Joseph's
// Oratory, the Biosphère, the Old Port clock tower and Notre-Dame's twin
// spires line the St. Lawrence, and a rooftop FARINE sign nods to the bagel
// shops. Roadside props: spiral staircases, wrought iron, BIXI bikes, poutine.

import { px } from "../../pixel";
import type { Ctx, Biome } from "../../types";
import { MONTREAL_ELEMENTS } from "./elements";
import { drawFar } from "./backdrop";

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    // Grass tuft with a tiny golden flower.
    px(ctx, x, topY - 3, 1, 3, "#5f8a5c");
    px(ctx, x + 2, topY - 2, 1, 2, "#86a86c");
    px(ctx, x + 1, topY - 4, 1, 1, "#f6c85f");
  } else if (variant === 1) {
    // Fallen autumn leaves.
    px(ctx, x, topY - 1, 2, 1, "#d98a3d");
    px(ctx, x + 3, topY - 1, 2, 1, "#e0705a");
  } else if (variant === 2) {
    // Cobble set.
    px(ctx, x, topY - 1, 4, 1, "#b5a58c");
    px(ctx, x + 1, topY - 2, 2, 1, "#d3c3a6");
  } else {
    // Weed tuft + pebble.
    px(ctx, x, topY - 2, 1, 2, "#7a9a5f");
    px(ctx, x + 2, topY - 3, 1, 3, "#5f8a5c");
    px(ctx, x + 4, topY - 1, 2, 1, "#a89a86");
  }
}

export const MONTREAL_BIOME: Biome = {
  id: "montreal",
  name: "Montreal",
  sky: ["#33538a", "#5a6fa0", "#9689a8", "#d99a86", "#f2b477", "#f9d28e"],
  sun: "#fff0c4",
  sunX: 382,
  sunY: 42,
  sunR: 13,
  stars: false,
  far1: "#95736b",
  far2: "#2f3550",
  sea: "#2f5f86",
  seaHi: "#6fa3c4",
  groundTop: "#c9965f",
  groundBody: "#2a2c44",
  groundEdge: "#a87848",
  pathDot: "#f4d08f",
  verge: "#23243a",
  accent: "#d98a3d",
  warm: "#f6c85f",
  coral: "#e0705a",
  cloudTint: "rgba(255, 226, 196, 0.55)",
  stampArt: [
    "...oo...",
    "..oooo..",
    "o.oooo.o",
    "oooooooo",
    ".oorroo.",
    "..orro..",
    "...rr...",
    "........",
  ],
  stampColors: { o: "#e0705a", r: "#d98a3d" },
  propSpacing: 214,
  streetSign: {
    board: "#1d4f8a",
    edge: "#f4f8f2",
    text: "#f7faf5",
    post: "#1c2732",
  },
  elements: MONTREAL_ELEMENTS,
  drawFar,
  drawVerge,
};
