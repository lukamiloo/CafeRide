// Toronto lakefront — golden morning light over Lake Ontario. A hazy blue
// skyline, the CN Tower and Rogers Centre dome on the shore, low Toronto
// Islands trees, lake glints and the island ferry. Roadside props lean into
// TTC red, brick, cream trim, park lamps and maple leaves.

import { px } from "../../pixel";
import type { Ctx, Biome } from "../../types";
import { TORONTO_ELEMENTS } from "./elements";
import { drawFar } from "./backdrop";

function drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void {
  if (variant === 0) {
    // Grass tuft with tiny white trillium blossoms.
    px(ctx, x, topY - 3, 1, 3, "#4f8a6b");
    px(ctx, x + 2, topY - 2, 1, 2, "#6aa886");
    px(ctx, x + 1, topY - 4, 1, 1, "#f7f3e8");
    px(ctx, x + 3, topY - 3, 1, 1, "#f7f3e8");
  } else if (variant === 1) {
    // Clover clump.
    px(ctx, x, topY - 2, 4, 2, "#3f6f63");
    px(ctx, x + 1, topY - 3, 2, 1, "#5b9478");
  } else if (variant === 2) {
    // Fallen maple leaf + red petal.
    px(ctx, x, topY - 1, 2, 1, "#e0564b");
    px(ctx, x + 3, topY - 1, 2, 1, "#f6c85f");
  } else {
    // Lakeside pebble and reed.
    px(ctx, x, topY - 1, 3, 1, "#c9b089");
    px(ctx, x + 5, topY - 3, 1, 3, "#7aa886");
    px(ctx, x + 6, topY - 4, 1, 1, "#a98a5f");
  }
}

export const TORONTO_BIOME: Biome = {
  id: "toronto",
  name: "Toronto",
  sky: ["#34528a", "#5073aa", "#809dc2", "#bcb2b8", "#efbf93", "#fbdcab"],
  sun: "#fff0c8",
  sunX: 388,
  sunY: 40,
  sunR: 13,
  stars: false,
  far1: "#7e98b8",
  far2: "#3a5a7e",
  sea: "#2f7f97",
  seaHi: "#7fc4cf",
  groundTop: "#cf9565",
  groundBody: "#22314a",
  groundEdge: "#b6774c",
  pathDot: "#f6cf8f",
  verge: "#1c2a3f",
  accent: "#e0564b",
  warm: "#f6c85f",
  coral: "#e8695c",
  cloudTint: "rgba(255, 236, 214, 0.6)",
  stampArt: [
    "..ww....",
    "..ww....",
    ".ccbc...",
    "..ww....",
    "..ww....",
    "..ww....",
    "l.ww..r.",
    "llllllll",
  ],
  stampColors: { w: "#e8eef6", c: "#e0564b", b: "#8fd0e3", l: "#4f93a8", r: "#f6c85f" },
  propSpacing: 212,
  streetSign: {
    board: "#1c6b4a",
    edge: "#f4f8f2",
    text: "#f7faf5",
    post: "#202b36",
  },
  elements: TORONTO_ELEMENTS,
  drawFar,
  drawVerge,
};
