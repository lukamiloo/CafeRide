// Vancouver — crisp coastal blue day. Snow-capped North Shore mountains rise
// behind a glass condo skyline, the Lions Gate Bridge spans the harbour,
// Canada Place's white sails and Science World's geodesic dome sit on the
// waterfront, and Seabus + sailboats cross the blue water. Roadside props
// celebrate the seawall, totem poles, inukshuks, kayaks and Stanley Park.

import { px } from "../../pixel";
import type { Ctx, Biome } from "../../types";
import { VANCOUVER_ELEMENTS } from "./elements";
import { drawFar } from "./backdrop";

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    // Seawall grass tuft.
    px(ctx, x, topY - 3, 1, 3, "#4f9a78");
    px(ctx, x + 2, topY - 2, 1, 2, "#6fbd96");
    px(ctx, x + 4, topY - 4, 1, 4, "#4f9a78");
  } else if (variant === 1) {
    // Sea pebbles.
    px(ctx, x, topY - 1, 3, 1, "#b8c6d2");
    px(ctx, x + 4, topY - 2, 2, 2, "#8fa3b5");
  } else if (variant === 2) {
    // Tiny coastal wildflower.
    px(ctx, x, topY - 2, 1, 2, "#3f8f7a");
    px(ctx, x + 1, topY - 4, 1, 2, "#f6c85f");
    px(ctx, x + 3, topY - 2, 1, 2, "#3f8f7a");
  } else {
    // Driftwood chip + shell.
    px(ctx, x, topY - 1, 4, 1, "#d6c7ab");
    px(ctx, x + 2, topY - 2, 2, 1, "#f4ede0");
  }
}

export const VANCOUVER_BIOME: Biome = {
  id: "vancouver",
  name: "Vancouver",
  sky: ["#1f5fa8", "#2f7cc4", "#4f9dd8", "#7fc0e6", "#b4dcef", "#d9eef5"],
  sun: "#fff6cf",
  sunX: 392,
  sunY: 34,
  sunR: 12,
  stars: false,
  far1: "#6f97bc",
  far2: "#274e6e",
  sea: "#1f7199",
  seaHi: "#5fc4d4",
  groundTop: "#d6b27a",
  groundBody: "#1f3348",
  groundEdge: "#b98a56",
  pathDot: "#f4e2ad",
  verge: "#17304a",
  accent: "#3fb6c9",
  warm: "#f6c85f",
  coral: "#ef7a6b",
  cloudTint: "rgba(240, 248, 255, 0.62)",
  stampArt: [
    "......y.",
    "...ww...",
    "..wwww..",
    ".wwwwww.",
    "wwwwwwww",
    "........",
    ".t.t.t.t",
    "t.t.t.t.",
  ],
  stampColors: { y: "#f6c85f", w: "#dfeaf4", t: "#3fb6c9" },
  propSpacing: 206,
  streetSign: {
    board: "#1f6b55",
    edge: "#f4f8f2",
    text: "#f7faf5",
    post: "#1f2d38",
  },
  elements: VANCOUVER_ELEMENTS,
  drawFar,
  drawVerge,
};
