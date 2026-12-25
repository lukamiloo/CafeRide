// Flatlands — wide-open prairie palette and tiny shared painting helpers.
// Muted late-summer wheat golds, sun-bleached timber and a pale big sky keep
// the scenery calm and low-distraction for steady ERG sessions.
import { px } from "../../pixel";
import type { Ctx } from "../../types";

export const P = {
  // horizon / far scenery
  horizonHaze: "rgba(244, 234, 208, 0.55)",
  fieldEdge: "#aab48e",
  windbreak: "#6f8368",
  windbreakMid: "#788c70",
  windbreakLit: "#85987a",
  windbreakTrunk: "#6c6a55",
  tower: "#93a0a6",
  towerHi: "#aab5ba",
  blade: "#7c8a92",
  turbineHub: "#e2e7e8",
  // wheat & straw
  wheat: "#e7c05c",
  wheatHi: "#f6d98a",
  wheatLo: "#c39a42",
  straw: "#d9b65f",
  strawHi: "#f0d27a",
  strawDark: "#a9843c",
  // timber
  wood: "#8a6a48",
  woodHi: "#b08a5f",
  woodDark: "#5f4831",
  pole: "#6b533c",
  poleDark: "#47362a",
  // metal
  steel: "#9aa3a8",
  steelHi: "#c2c9cc",
  steelDark: "#6f7b82",
  // buildings
  cream: "#efe3c8",
  creamDark: "#d4c3a3",
  window: "#f3d488",
  windowFrame: "#33404f",
  roof: "#6a5a52",
  roofDark: "#4d423d",
  // greens
  sage: "#7d9166",
  sageDark: "#5e7050",
  sageHi: "#9aab7e",
  grass: "#8a9a58",
  grassDark: "#66743f",
  // misc
  shadow: "rgba(38, 44, 34, 0.28)",
  dark: "#3a332e",
  white: "#f4efe2",
} as const;

// 1px drooping wire (telephone lines): both ends sit at y0, the middle sags.
export function sagWire(
  ctx: Ctx,
  x0: number,
  y0: number,
  x1: number,
  sag: number,
  color: string,
): void {
  const steps = Math.abs(x1 - x0);
  if (steps === 0) return;
  const dir = x1 > x0 ? 1 : -1;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = y0 + Math.round(sag * 4 * t * (1 - t));
    px(ctx, x0 + dir * i, y, 1, 1, color);
  }
}
