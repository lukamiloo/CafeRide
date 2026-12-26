// Flatlands — a wide-open prairie under a huge, calm sky. Dead-straight
// horizon, muted late-summer wheat fields, grain elevators, wind turbines and
// quiet farmstead props; built as a low-distraction backdrop for steady ERG
// riding. No street grid and no city gateway sign.

import { px } from "../../pixel";
import type { Ctx, Biome } from "../../types";
import { FLATLANDS_ELEMENTS } from "./elements";
import { drawFar } from "./backdrop";
import { P } from "./shared";

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    // Wheat stubble.
    px(ctx, x, topY - 2, 1, 2, P.straw);
    px(ctx, x + 2, topY - 3, 1, 3, P.wheatHi);
    px(ctx, x + 4, topY - 2, 1, 2, P.strawDark);
  } else if (variant === 1) {
    // Prairie grass tuft.
    px(ctx, x, topY - 3, 1, 3, P.grassDark);
    px(ctx, x + 2, topY - 2, 1, 2, P.grass);
    px(ctx, x + 3, topY - 4, 1, 4, P.sage);
  } else if (variant === 2) {
    // Field pebble.
    px(ctx, x, topY - 1, 4, 1, "#b9ae97");
    px(ctx, x + 1, topY - 2, 2, 1, "#d5cab2");
    px(ctx, x + 5, topY - 2, 1, 2, P.strawDark);
  } else {
    // Tiny prairie flower.
    px(ctx, x + 1, topY - 4, 1, 4, P.grassDark);
    px(ctx, x, topY - 5, 3, 2, P.wheatHi);
    px(ctx, x + 1, topY - 5, 1, 1, "#fff6da");
    px(ctx, x + 3, topY - 2, 2, 1, P.grass);
  }
}

export const FLATLANDS_BIOME: Biome = {
  id: "flatlands",
  name: "Flatlands",
  sky: ["#3f74ad", "#5a8fbe", "#7eaecb", "#a6c8d4", "#cddfd8", "#efe6c8"],
  sun: "#fff3cf",
  sunX: 388,
  sunY: 40,
  sunR: 13,
  stars: false,
  far1: "#9aad8c",
  far2: "#566a4c",
  sea: "#c2ad6c",
  seaHi: "#dcc684",
  groundTop: "#d7b563",
  groundBody: "#3f4a35",
  groundEdge: "#b5904c",
  pathDot: "#f3dc9a",
  verge: "#6d7a45",
  accent: "#e7c05c",
  warm: "#f6d27a",
  coral: "#d9774f",
  cloudTint: "rgba(255, 246, 226, 0.55)",
  stampArt: [
    "...ss...",
    "..ssss..",
    "..sSSs..",
    "..sSSs..",
    "..ssss..",
    ".wwwwww.",
    "wwWwwWww",
    "wwwwwwww",
  ],
  stampColors: { s: "#dcd3bd", S: "#b3a98f", w: "#e7c05c", W: "#c39a42" },
  propSpacing: 220,
  elements: FLATLANDS_ELEMENTS,
  drawFar,
  drawVerge,
};
