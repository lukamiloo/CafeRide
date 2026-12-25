// Toronto lakefront roadside catalog. Raccoons, Canada geese, street hockey
// and a waterfront cyclist receive `t` via `animTime(anim)`; t = 0 is the
// static rest pose for previews and reduced-motion riders.
import { animTime, drawPixelWord } from "../kit";
import { px, line, pixelCircle, hash, wrapMod } from "../../pixel";
import type { Ctx, BiomeElement } from "../../types";
import { drawLeaf } from "./shared";

// ---- Roadside elements -----------------------------------------------------

function drawTorontoSign(ctx: Ctx, x: number, base: number): void {
  // Stand: feet, legs, cross-brace and beam.
  px(ctx, x - 32, base - 2, 12, 2, "#16212e");
  px(ctx, x + 20, base - 2, 12, 2, "#16212e");
  px(ctx, x - 28, base - 24, 4, 22, "#33465c");
  px(ctx, x - 28, base - 24, 1, 22, "#5c738c");
  px(ctx, x + 24, base - 24, 4, 22, "#33465c");
  px(ctx, x + 24, base - 24, 1, 22, "#5c738c");
  px(ctx, x - 24, base - 12, 48, 2, "#2a3a4d");
  px(ctx, x - 31, base - 29, 62, 5, "#3b4f66");
  px(ctx, x - 31, base - 29, 62, 1, "#6f87a1");
  // Board frame + lake-teal field.
  px(ctx, x - 37, base - 50, 74, 21, "#0f2433");
  px(ctx, x - 36, base - 49, 72, 19, "#1f576b");
  px(ctx, x - 36, base - 49, 72, 1, "#3a7d92");
  px(ctx, x - 36, base - 33, 72, 2, "#174357");
  // White block letters with a red drop shadow.
  drawPixelWord(ctx, "TORONTO", x, base - 45, 2, "#f7faf5", "#e0564b");
  // Red maple crests on the top corners.
  drawLeaf(ctx, x - 36, base - 55, "#e0564b");
  drawLeaf(ctx, x + 32, base - 55, "#e0564b");
  px(ctx, x - 34, base - 50, 2, 1, "#e0564b");
  px(ctx, x + 34, base - 50, 2, 1, "#e0564b");
}

function drawStreetcar(ctx: Ctx, x: number, base: number, variant: number): void {
  const shiftLit = variant % 2;
  // Pantograph reaching up to the overhead contact bar.
  px(ctx, x - 8, base - 60, 16, 2, "#2f3e52");
  line(ctx, x - 7, base - 58, x - 2, base - 49, "#2f3e52");
  line(ctx, x + 7, base - 58, x + 2, base - 49, "#2f3e52");
  px(ctx, x - 1, base - 49, 2, 5, "#2f3e52");
  px(ctx, x - 6, base - 56, 12, 1, "#4a5d75");
  // Bogies + wheels.
  px(ctx, x - 23, base - 7, 46, 2, "#26313f");
  for (const wx of [x - 19, x - 11, x + 11, x + 19]) {
    pixelCircle(ctx, wx, base - 4, 4, "#18212d");
    px(ctx, wx - 1, base - 5, 2, 2, "#7d8ea3");
  }
  // Roof + cream window band.
  px(ctx, x - 27, base - 45, 54, 4, "#a9b6c4");
  px(ctx, x - 25, base - 48, 50, 3, "#c5cfda");
  px(ctx, x - 25, base - 48, 50, 1, "#e3ebf2");
  px(ctx, x - 20, base - 50, 12, 2, "#93a2b3");
  px(ctx, x + 8, base - 50, 10, 2, "#93a2b3");
  px(ctx, x - 30, base - 41, 60, 18, "#f4efe4");
  px(ctx, x - 30, base - 41, 60, 2, "#dcd4c4");
  // Red TTC lower body with belt line + skirt shadow.
  px(ctx, x - 30, base - 24, 60, 20, "#e0564b");
  px(ctx, x - 30, base - 24, 60, 2, "#f47a6b");
  px(ctx, x - 30, base - 24, 60, 1, "#f8f2e7");
  px(ctx, x - 30, base - 10, 60, 3, "#b9433c");
  px(ctx, x - 28, base - 7, 56, 2, "#26313f");
  // Windows with a few warm-lit panes.
  for (let i = 0; i < 6; i++) {
    const wx = x - 27 + i * 9;
    px(ctx, wx, base - 38, 7, 12, "#243a4d");
    const lit = (i + shiftLit) % 3 === 1;
    px(ctx, wx + 1, base - 37, 5, 10, lit ? "#f6d38c" : "#3d627c");
    px(ctx, wx + 1, base - 37, 5, 2, lit ? "#ffe9b3" : "#6f9cba");
    if (i === 2 || i === 5) px(ctx, wx + 4, base - 37, 1, 10, "#243a4d");
  }
  // Folding door seam.
  px(ctx, x - 2, base - 38, 1, 24, "#243a4d");
  px(ctx, x - 12, base - 38, 1, 12, "#243a4d");
  // Destination sign.
  px(ctx, x - 24, base - 45, 20, 3, "#16273a");
  px(ctx, x - 22, base - 44, 3, 1, "#f6c85f");
  px(ctx, x - 18, base - 44, 5, 1, "#f6c85f");
  px(ctx, x - 12, base - 44, 2, 1, "#f6c85f");
  // Headlight, tail light and TTC crest.
  px(ctx, x - 30, base - 17, 3, 3, "#fff0b8");
  px(ctx, x + 28, base - 17, 2, 3, "#ffd0c8");
  px(ctx, x + 12, base - 37, 4, 4, "#e0564b");
  px(ctx, x + 13, base - 36, 2, 2, "#f8f2e7");
  px(ctx, x - 7, base - 8, 14, 1, "#8a2f2b");
}

function drawMapleTree(ctx: Ctx, x: number, base: number, variant: number): void {
  const palettes = [
    ["#7f2f2c", "#a83a35", "#d94b3f", "#ef6d5a"], // red
    ["#8f4322", "#bf5a2c", "#e8863f", "#f6a94f"], // orange
    ["#2a4d43", "#35604f", "#4d876c", "#74b08e"], // green
    ["#8a6322", "#b5822c", "#e3b04b", "#f6d06a"], // gold
  ];
  const [deep, dark, mid, light] = palettes[wrapMod(variant, 4)];
  // Flared roots, trunk and forked branches reaching into the crown.
  px(ctx, x - 7, base - 3, 5, 3, "#4a3327");
  px(ctx, x + 2, base - 3, 5, 3, "#4a3327");
  px(ctx, x - 3, base - 26, 6, 26, "#5e4131");
  px(ctx, x - 3, base - 26, 2, 24, "#77533c");
  px(ctx, x + 1, base - 26, 2, 24, "#4a3327");
  px(ctx, x - 14, base - 27, 8, 3, "#5e4131");
  px(ctx, x - 15, base - 31, 3, 5, "#5e4131");
  px(ctx, x + 5, base - 29, 9, 3, "#5e4131");
  px(ctx, x + 11, base - 34, 3, 6, "#5e4131");
  // Continuous crown: every tier overlaps the one below it.
  pixelCircle(ctx, x - 9, base - 34, 10, deep);
  pixelCircle(ctx, x + 9, base - 34, 10, deep);
  pixelCircle(ctx, x, base - 34, 11, dark);
  pixelCircle(ctx, x - 8, base - 38, 10, dark);
  pixelCircle(ctx, x + 8, base - 38, 10, dark);
  pixelCircle(ctx, x, base - 44, 12, mid);
  pixelCircle(ctx, x - 11, base - 43, 7, mid);
  pixelCircle(ctx, x + 11, base - 43, 7, mid);
  pixelCircle(ctx, x - 5, base - 50, 8, mid);
  pixelCircle(ctx, x + 6, base - 49, 8, mid);
  pixelCircle(ctx, x, base - 52, 8, light);
  pixelCircle(ctx, x - 8, base - 50, 5, light);
  pixelCircle(ctx, x + 7, base - 51, 4, light);
  // Leaf flecks + a few fallen leaves around the roots.
  px(ctx, x - 14, base - 36, 2, 2, light);
  px(ctx, x + 12, base - 37, 2, 2, mid);
  px(ctx, x + 4, base - 42, 2, 2, light);
  px(ctx, x - 12, base - 2, 2, 1, mid);
  px(ctx, x + 8, base - 1, 2, 1, mid);
  px(ctx, x + 14, base - 3, 1, 1, light);
}

function drawBrickRowhouse(ctx: Ctx, x: number, base: number, variant: number): void {
  const bricks = [
    ["#9a4f40", "#824132", "#ad5d4b"],
    ["#b07a58", "#956447", "#c48f6a"],
    ["#8e4a3e", "#773c32", "#a35a4b"],
    ["#a8634c", "#8c503d", "#bb755c"],
  ];
  const [wall, shade, lightBrick] = bricks[wrapMod(variant, 4)];
  const roof = variant % 2 === 0 ? "#3d4c60" : "#4a4358";
  const roofHi = variant % 2 === 0 ? "#556880" : "#665d78";
  const trim = "#ece2cf";
  // Brick wall + stone foundation.
  px(ctx, x - 21, base - 50, 42, 47, wall);
  px(ctx, x - 21, base - 50, 42, 2, shade);
  px(ctx, x + 14, base - 50, 7, 47, shade);
  for (let y = base - 44; y < base - 6; y += 6) px(ctx, x - 21, y, 42, 1, shade);
  for (let i = 0; i < 5; i++) px(ctx, x - 16 + i * 8, base - 38 - (i % 2) * 6, 4, 1, lightBrick);
  px(ctx, x - 22, base - 5, 44, 5, "#7e7166");
  px(ctx, x - 22, base - 5, 44, 1, "#9c8f82");
  // Stepped gable roof (rows overlap the wall top).
  for (let row = 0; row < 17; row++) {
    const half = Math.round(((row + 1) * 24) / 17);
    const y = base - 67 + row;
    px(ctx, x - half, y, half * 2 + 1, 1, roof);
    px(ctx, x - half, y, 1, 1, roofHi);
    px(ctx, x + half, y, 1, 1, roofHi);
  }
  px(ctx, x - 1, base - 68, 3, 1, roofHi);
  // Round attic window.
  pixelCircle(ctx, x, base - 57, 4, trim);
  pixelCircle(ctx, x, base - 57, 3, "#2c4054");
  px(ctx, x - 1, base - 59, 2, 2, "#f6d38c");
  px(ctx, x, base - 57, 1, 3, trim);
  // Cornice + dentils.
  px(ctx, x - 24, base - 52, 48, 3, trim);
  px(ctx, x - 24, base - 49, 48, 1, shade);
  for (let dx = -22; dx < 22; dx += 6) px(ctx, x + dx, base - 49, 3, 2, trim);
  // Bay window with its own cap and skirt.
  px(ctx, x - 19, base - 42, 16, 28, trim);
  px(ctx, x - 18, base - 41, 14, 9, "#2a3f53");
  px(ctx, x - 17, base - 40, 5, 7, "#7ea8c6");
  px(ctx, x - 10, base - 40, 5, 7, variant % 2 === 0 ? "#f6d38c" : "#8fb7d2");
  px(ctx, x - 18, base - 30, 14, 9, "#2a3f53");
  px(ctx, x - 17, base - 29, 5, 7, "#6f97b5");
  px(ctx, x - 10, base - 29, 5, 7, "#f6d38c");
  px(ctx, x - 21, base - 45, 20, 3, roof);
  px(ctx, x - 21, base - 45, 20, 1, roofHi);
  px(ctx, x - 22, base - 15, 22, 2, trim);
  // Sash window on the right with a flower box.
  px(ctx, x + 3, base - 42, 12, 17, trim);
  px(ctx, x + 4, base - 41, 10, 7, "#2a3f53");
  px(ctx, x + 5, base - 40, 8, 5, "#84aecb");
  px(ctx, x + 4, base - 32, 10, 6, "#2a3f53");
  px(ctx, x + 5, base - 31, 8, 4, "#f6d38c");
  px(ctx, x + 3, base - 25, 12, 2, trim);
  px(ctx, x + 2, base - 23, 14, 3, "#3f6f63");
  px(ctx, x + 4, base - 25, 2, 2, "#e0564b");
  px(ctx, x + 8, base - 25, 2, 2, "#f6c85f");
  px(ctx, x + 11, base - 24, 2, 2, "#f1e4cf");
  // Door with transom window + stone stoop.
  px(ctx, x + 4, base - 23, 11, 18, trim);
  px(ctx, x + 5, base - 22, 9, 17, "#263648");
  px(ctx, x + 6, base - 21, 7, 5, "#f6d38c");
  px(ctx, x + 10, base - 13, 2, 2, "#f6c85f");
  px(ctx, x + 3, base - 5, 13, 2, "#c7b8a2");
  px(ctx, x + 1, base - 3, 17, 3, "#b3a490");
  px(ctx, x + 1, base - 3, 17, 1, "#d6c9b4");
}

function drawLakeCafe(ctx: Ctx, x: number, base: number, variant: number): void {
  const lightWall = variant % 2 === 0;
  const wall = lightWall ? "#efe4cf" : "#c3d9de";
  const wallShade = lightWall ? "#d6c8ae" : "#a4c0c8";
  const trim = "#2f5d73";
  const awning = variant % 3 === 0 ? "#e0564b" : variant % 3 === 1 ? "#2f8f9a" : "#e8833f";
  // Clapboard body + foundation.
  px(ctx, x - 21, base - 38, 42, 38, wall);
  px(ctx, x - 21, base - 38, 42, 2, wallShade);
  for (let y = base - 33; y < base - 4; y += 5) px(ctx, x - 21, y, 42, 1, wallShade);
  px(ctx, x + 16, base - 38, 5, 38, wallShade);
  px(ctx, x - 22, base - 4, 44, 4, "#8c8175");
  // Rooftop sign board with pixel "CAFE" lettering, then the parapet.
  px(ctx, x - 16, base - 50, 32, 11, "#1d3346");
  px(ctx, x - 16, base - 50, 32, 1, "#3b5a70");
  drawPixelWord(ctx, "CAFE", x, base - 48, 1, "#f6c85f");
  px(ctx, x - 17, base - 39, 34, 3, trim);
  px(ctx, x - 17, base - 39, 34, 1, "#4a819a");
  // Striped awning with a scalloped valance.
  px(ctx, x - 25, base - 32, 50, 3, awning);
  px(ctx, x - 24, base - 29, 48, 3, awning);
  for (let i = -22; i < 24; i += 9) {
    px(ctx, x + i, base - 32, 4, 3, "#f6f1e6");
    px(ctx, x + i - 1, base - 29, 4, 3, "#f6f1e6");
    px(ctx, x + i - 1, base - 26, 4, 1, "#f6f1e6");
  }
  px(ctx, x - 24, base - 25, 48, 1, "rgba(20,35,50,0.3)");
  // Warm picture window with a coffee cup silhouette.
  px(ctx, x - 18, base - 23, 23, 15, "#22384b");
  px(ctx, x - 17, base - 22, 21, 13, "#f6d38c");
  px(ctx, x - 17, base - 22, 21, 3, "#ffe7a8");
  px(ctx, x - 7, base - 22, 1, 13, "#22384b");
  px(ctx, x - 17, base - 9, 21, 1, "#22384b");
  px(ctx, x - 14, base - 14, 6, 4, "#6b452d");
  px(ctx, x - 13, base - 13, 4, 2, "#f4efe2");
  px(ctx, x - 8, base - 13, 1, 2, "#6b452d");
  px(ctx, x + 1, base - 17, 2, 2, "#6b452d");
  // Door on the right.
  px(ctx, x + 8, base - 23, 11, 23, "#22384b");
  px(ctx, x + 9, base - 22, 9, 22, trim);
  px(ctx, x + 11, base - 19, 5, 7, "#f6d38c");
  px(ctx, x + 14, base - 10, 2, 2, "#f6c85f");
  // A-frame menu board by the door.
  px(ctx, x - 25, base - 12, 9, 12, "#2a3a4c");
  px(ctx, x - 24, base - 11, 7, 10, "#3c5168");
  px(ctx, x - 23, base - 10, 5, 1, "#f1e4cf");
  px(ctx, x - 23, base - 8, 5, 1, "#f6c85f");
  px(ctx, x - 23, base - 6, 4, 1, "#f1e4cf");
  // Steam curls rising from the rooftop kitchen vent.
  px(ctx, x + 11, base - 53, 2, 3, "rgba(250,246,238,0.45)");
  px(ctx, x + 13, base - 58, 2, 4, "rgba(250,246,238,0.3)");
}

function drawFlowerLamp(ctx: Ctx, x: number, base: number): void {
  // Cast-iron base + pole.
  px(ctx, x - 4, base - 4, 9, 4, "#182433");
  px(ctx, x - 3, base - 9, 7, 5, "#22344a");
  px(ctx, x - 1, base - 48, 3, 40, "#22344a");
  px(ctx, x - 1, base - 48, 1, 39, "#3d5670");
  px(ctx, x - 3, base - 30, 7, 2, "#1a2a3c");
  // Curved arm to the right + lantern with a soft warm halo.
  px(ctx, x + 1, base - 48, 10, 2, "#22344a");
  px(ctx, x + 9, base - 48, 2, 5, "#22344a");
  ctx.save();
  ctx.globalAlpha = 0.18;
  px(ctx, x + 5, base - 44, 15, 14, "#ffe7a3");
  ctx.restore();
  px(ctx, x + 8, base - 43, 8, 2, "#182433");
  px(ctx, x + 9, base - 41, 6, 6, "#ffe7a3");
  px(ctx, x + 10, base - 40, 2, 3, "#fff7d6");
  px(ctx, x + 8, base - 35, 8, 1, "#182433");
  px(ctx, x + 11, base - 34, 2, 2, "#182433");
  // Hanging flower basket suspended from the arm.
  px(ctx, x + 3, base - 47, 1, 5, "#3d5670");
  pixelCircle(ctx, x + 3, base - 42, 5, "#3f7a5c");
  pixelCircle(ctx, x + 3, base - 45, 4, "#57967a");
  px(ctx, x - 1, base - 45, 2, 2, "#e0564b");
  px(ctx, x + 3, base - 49, 2, 2, "#f6c85f");
  px(ctx, x + 6, base - 45, 2, 2, "#f1e4cf");
  px(ctx, x, base - 41, 2, 2, "#f6c85f");
  px(ctx, x + 5, base - 41, 2, 2, "#e8695c");
  px(ctx, x, base - 38, 7, 2, "#7a4a35");
  px(ctx, x + 1, base - 35, 1, 3, "#3f7a5c");
  px(ctx, x + 5, base - 35, 1, 4, "#57967a");
}

function drawBenchBikes(ctx: Ctx, x: number, base: number, variant: number): void {
  // Lakefront bench (left): slatted back, seat, iron frame.
  px(ctx, x - 22, base - 20, 26, 2, "#8a6243");
  px(ctx, x - 22, base - 17, 26, 2, "#7a563b");
  px(ctx, x - 24, base - 11, 28, 2, "#a5794f");
  px(ctx, x - 24, base - 11, 28, 1, "#c29467");
  px(ctx, x - 22, base - 9, 2, 9, "#1f2f42");
  px(ctx, x - 4, base - 9, 2, 9, "#1f2f42");
  px(ctx, x - 22, base - 15, 2, 4, "#1f2f42");
  px(ctx, x - 22, base - 14, 6, 2, "#1f2f42");
  px(ctx, x - 1, base - 15, 2, 4, "#1f2f42");
  px(ctx, x - 7, base - 14, 6, 2, "#1f2f42");
  // Bike rack hoops (right).
  px(ctx, x + 4, base - 12, 2, 12, "#8b98a8");
  px(ctx, x + 24, base - 12, 2, 12, "#8b98a8");
  px(ctx, x + 4, base - 13, 22, 2, "#8b98a8");
  px(ctx, x + 4, base - 13, 22, 1, "#c2ccd8");
  // Parked bicycle leaning on the rack.
  const frame = variant % 2 === 0 ? "#3fb6c9" : "#e0564b";
  pixelCircle(ctx, x + 9, base - 5, 5, "#19222e");
  pixelCircle(ctx, x + 9, base - 5, 3, "#7f93a8");
  px(ctx, x + 8, base - 6, 2, 2, "#19222e");
  pixelCircle(ctx, x + 20, base - 5, 5, "#19222e");
  pixelCircle(ctx, x + 20, base - 5, 3, "#7f93a8");
  px(ctx, x + 19, base - 6, 2, 2, "#19222e");
  line(ctx, x + 9, base - 5, x + 13, base - 14, frame, 2);
  line(ctx, x + 13, base - 14, x + 20, base - 14, frame, 2);
  line(ctx, x + 20, base - 14, x + 20, base - 5, frame, 2);
  line(ctx, x + 13, base - 14, x + 16, base - 5, frame, 2);
  line(ctx, x + 16, base - 5, x + 9, base - 5, frame, 1);
  px(ctx, x + 11, base - 17, 6, 2, "#22303f");
  px(ctx, x + 19, base - 18, 6, 2, "#22303f");
  px(ctx, x + 19, base - 17, 2, 4, "#22303f");
}

function drawNewsstand(ctx: Ctx, x: number, base: number): void {
  // Feet.
  px(ctx, x - 17, base - 3, 4, 3, "#182434");
  px(ctx, x + 13, base - 3, 4, 3, "#182434");
  // Kiosk body.
  px(ctx, x - 19, base - 30, 38, 27, "#2f5d73");
  px(ctx, x - 19, base - 30, 38, 2, "#487f96");
  px(ctx, x + 15, base - 30, 4, 27, "#24495c");
  // Magazine display opening, two shelves of colourful covers.
  px(ctx, x - 16, base - 27, 32, 12, "#152838");
  const covers = ["#e0564b", "#f6c85f", "#f1ece1", "#5db7c9", "#e8833f"];
  for (let col = 0; col < 8; col++) {
    const c = covers[wrapMod(col + 1, 5)];
    px(ctx, x - 15 + col * 4, base - 26, 3, 5, c);
    px(ctx, x - 15 + col * 4, base - 26, 3, 1, "rgba(255,255,255,0.35)");
    px(ctx, x - 15 + col * 4, base - 20, 3, 4, col % 2 === 0 ? "#f1ece1" : "#e0564b");
    px(ctx, x - 15 + col * 4, base - 20, 3, 1, "#f6c85f");
  }
  // Counter with folded newspapers.
  px(ctx, x - 21, base - 15, 42, 3, "#e6dcc8");
  px(ctx, x - 21, base - 12, 42, 1, "#1d3a4c");
  px(ctx, x - 17, base - 15, 11, 2, "#f7f4ec");
  px(ctx, x - 17, base - 14, 11, 1, "#b9b3a6");
  px(ctx, x - 2, base - 15, 9, 2, "#f6c85f");
  px(ctx, x + 10, base - 15, 8, 2, "#e0564b");
  px(ctx, x - 19, base - 10, 38, 7, "#24495c");
  px(ctx, x - 12, base - 9, 10, 5, "#f6d38c");
  px(ctx, x + 3, base - 9, 10, 5, "#f6d38c");
  // Striped canopy.
  px(ctx, x - 22, base - 35, 44, 3, "#e0564b");
  px(ctx, x - 24, base - 32, 48, 3, "#e0564b");
  for (let i = -23; i < 24; i += 8) {
    px(ctx, x + i, base - 35, 4, 3, "#f6f1e6");
    px(ctx, x + i - 1, base - 32, 4, 3, "#f6f1e6");
  }
  px(ctx, x - 24, base - 29, 48, 1, "rgba(20,30,44,0.35)");
  // Rooftop "NEWS" board.
  px(ctx, x - 17, base - 45, 34, 11, "#182d3f");
  px(ctx, x - 16, base - 44, 32, 9, "#f3ead6");
  drawPixelWord(ctx, "NEWS", x, base - 42, 1, "#1d3346");
}

function drawFerryDock(ctx: Ctx, x: number, base: number, variant: number): void {
  if (variant % 2 === 1) {
    // Canoe rack: two posts, rails and two bright canoes resting on top.
    px(ctx, x - 16, base - 36, 4, 36, "#5b4030");
    px(ctx, x - 16, base - 36, 1, 36, "#7d5a43");
    px(ctx, x + 12, base - 36, 4, 36, "#5b4030");
    px(ctx, x + 12, base - 36, 1, 36, "#7d5a43");
    px(ctx, x - 19, base - 26, 38, 2, "#7d5a43");
    px(ctx, x - 19, base - 12, 38, 2, "#6b4a35");
    px(ctx, x - 21, base - 3, 7, 3, "#4a3327");
    px(ctx, x + 14, base - 3, 7, 3, "#4a3327");
    // Lower canoe (teal).
    px(ctx, x - 21, base - 19, 42, 6, "#2f8f9a");
    px(ctx, x - 23, base - 18, 2, 3, "#2f8f9a");
    px(ctx, x + 21, base - 18, 2, 3, "#2f8f9a");
    px(ctx, x - 19, base - 19, 38, 1, "#6fc4cc");
    px(ctx, x - 19, base - 14, 38, 1, "#1f6a74");
    px(ctx, x - 6, base - 18, 12, 3, "#164e57");
    // Upper canoe (red) on the top rail.
    px(ctx, x - 22, base - 34, 44, 6, "#e0564b");
    px(ctx, x - 24, base - 33, 2, 3, "#e0564b");
    px(ctx, x + 22, base - 33, 2, 3, "#e0564b");
    px(ctx, x - 20, base - 34, 40, 1, "#f58a7b");
    px(ctx, x - 20, base - 29, 40, 1, "#a83a35");
    px(ctx, x - 7, base - 33, 13, 3, "#7c2a27");
    px(ctx, x - 1, base - 33, 2, 4, "#f1e4cf");
    return;
  }
  // Dock posts, cross beam and a hanging life ring.
  px(ctx, x + 6, base - 32, 5, 32, "#5b4030");
  px(ctx, x + 6, base - 32, 1, 32, "#7a563d");
  px(ctx, x + 4, base - 35, 8, 3, "#4d3426");
  px(ctx, x - 8, base - 40, 6, 40, "#6b4a35");
  px(ctx, x - 8, base - 40, 2, 40, "#8a6549");
  px(ctx, x - 7, base - 42, 4, 2, "#4d3426");
  px(ctx, x - 12, base - 31, 30, 4, "#7d5a43");
  px(ctx, x - 12, base - 31, 30, 1, "#9c7656");
  px(ctx, x - 12, base - 28, 30, 1, "#4d3426");
  const cx = x - 5;
  const cy = base - 17;
  pixelCircle(ctx, cx, cy, 10, "#b9433c");
  pixelCircle(ctx, cx, cy, 9, "#e0564b");
  pixelCircle(ctx, cx, cy, 4, "#3f2c22");
  pixelCircle(ctx, cx, cy, 3, "#6b4a35");
  px(ctx, cx - 2, cy - 8, 4, 3, "#f6f1e6");
  px(ctx, cx - 2, cy + 6, 4, 3, "#f6f1e6");
  px(ctx, cx - 8, cy - 2, 3, 4, "#f6f1e6");
  px(ctx, cx + 6, cy - 2, 3, 4, "#f6f1e6");
  px(ctx, cx - 2, cy - 8, 4, 1, "#cfd8e0");
  // Coiled rope at the foot of the rear post.
  px(ctx, x + 3, base - 2, 11, 2, "#a37c4a");
  px(ctx, x + 2, base - 5, 12, 3, "#c9a36b");
  px(ctx, x + 4, base - 8, 10, 3, "#b88f58");
  px(ctx, x + 5, base - 9, 8, 1, "#d9b77f");
}

function drawFlatiron(ctx: Ctx, x: number, base: number, variant: number): void {
  const brick = variant % 2 === 0 ? "#a04c3e" : "#94503f";
  const brickHi = variant % 2 === 0 ? "#b55c4b" : "#a85f4c";
  const brickLo = variant % 2 === 0 ? "#843a30" : "#7a3f32";
  const height = 56;
  const top = base - height;
  // Stepped wedge: narrow prow at the top widening to the full base.
  for (let row = 0; row < height; row++) {
    const t = row / (height - 1);
    const half = Math.round(5 + t * 17);
    const y = top + row;
    px(ctx, x - half, y, half, 1, brickHi);
    px(ctx, x, y, half, 1, brick);
    px(ctx, x - half, y, 1, 1, brickLo);
    px(ctx, x + half - 1, y, 1, 1, brickLo);
  }
  // Floor bands with windows that shorten as the wedge narrows.
  for (let floor = 0; floor < 6; floor++) {
    const y = top + 9 + floor * 7;
    const t = (y - top) / (height - 1);
    const half = Math.round(5 + t * 17) - 3;
    px(ctx, x - half, y, half * 2, 1, brickLo);
    for (let wx = x - half + 2; wx < x + half - 3; wx += 4) {
      const lit = hash(wx * 1.3 + floor * 7.1) > 0.6;
      px(ctx, wx, y + 2, 2, 4, lit ? "#f6d38c" : "#2f4356");
    }
  }
  // Cornice cap, flagpole and entrance.
  px(ctx, x - 8, top - 3, 16, 4, "#e6dbc4");
  px(ctx, x - 6, top - 5, 12, 2, brickLo);
  px(ctx, x, top - 15, 1, 10, "#33455a");
  px(ctx, x + 1, top - 15, 6, 4, "#e0564b");
  px(ctx, x + 1, top - 11, 4, 1, "#e0564b");
  // Street-level shop windows + arched centre door.
  px(ctx, x - 19, base - 10, 8, 8, "#2f4356");
  px(ctx, x - 18, base - 9, 6, 6, "#f6d38c");
  px(ctx, x + 11, base - 10, 8, 8, "#2f4356");
  px(ctx, x + 12, base - 9, 6, 6, "#7ea8c6");
  px(ctx, x - 5, base - 11, 10, 11, "#24364a");
  px(ctx, x - 4, base - 10, 8, 3, "#f6d38c");
  px(ctx, x - 7, base - 2, 14, 2, "#c7b8a2");
  px(ctx, x - 21, base - 2, 42, 2, "#8a7a6b");
}

function drawPostBox(ctx: Ctx, x: number, base: number, variant: number): void {
  if (variant % 2 === 1) {
    // Hydro power box: grey cabinet, vents and a yellow hazard sticker.
    px(ctx, x - 8, base - 3, 3, 1, "#3f4c5a");
    px(ctx, x + 5, base - 3, 3, 1, "#3f4c5a");
    px(ctx, x - 11, base - 6, 22, 3, "#3f4c5a");
    px(ctx, x - 9, base - 25, 18, 19, "#6f7f8f");
    px(ctx, x - 9, base - 25, 3, 19, "#8ea0b1");
    px(ctx, x + 5, base - 25, 4, 19, "#5a6979");
    px(ctx, x - 11, base - 28, 22, 3, "#4d5b6b");
    px(ctx, x - 11, base - 28, 22, 1, "#7b8b9c");
    px(ctx, x - 7, base - 21, 9, 1, "#3f4c5a");
    px(ctx, x - 7, base - 18, 9, 1, "#3f4c5a");
    px(ctx, x - 7, base - 15, 9, 1, "#3f4c5a");
    px(ctx, x + 1, base - 22, 6, 6, "#f6c85f");
    px(ctx, x + 3, base - 21, 2, 4, "#2a3444");
    px(ctx, x + 2, base - 20, 4, 1, "#2a3444");
    return;
  }
  // Red Canada Post street mailbox.
  px(ctx, x - 6, base - 4, 3, 4, "#2a3444");
  px(ctx, x + 3, base - 4, 3, 4, "#2a3444");
  px(ctx, x - 9, base - 25, 18, 22, "#d6493f");
  px(ctx, x - 9, base - 25, 3, 22, "#ee6c60");
  px(ctx, x + 6, base - 25, 3, 22, "#b33a33");
  px(ctx, x - 8, base - 27, 16, 2, "#e0564b");
  px(ctx, x - 6, base - 29, 12, 2, "#e0564b");
  px(ctx, x - 8, base - 27, 4, 1, "#f58a7b");
  px(ctx, x - 6, base - 22, 12, 2, "#6f2622");
  px(ctx, x - 6, base - 22, 12, 1, "#f3b0a8");
  px(ctx, x - 5, base - 18, 10, 6, "#f4f0e6");
  px(ctx, x - 3, base - 16, 6, 2, "#d6493f");
  px(ctx, x - 1, base - 17, 2, 4, "#d6493f");
  px(ctx, x - 9, base - 5, 18, 2, "#b33a33");
  px(ctx, x - 1, base - 12, 2, 2, "#f6c85f");
}

function drawPicnicTable(ctx: Ctx, x: number, base: number, variant: number): void {
  const wood = variant % 2 === 0 ? "#a5794f" : "#b0895c";
  const woodLo = variant % 2 === 0 ? "#7a563b" : "#86633f";
  // Trestle legs + benches.
  line(ctx, x - 11, base - 12, x - 1, base - 2, woodLo, 2);
  line(ctx, x + 9, base - 12, x - 1, base - 2, woodLo, 2);
  px(ctx, x - 20, base - 8, 2, 8, woodLo);
  px(ctx, x + 18, base - 8, 2, 8, woodLo);
  px(ctx, x - 23, base - 10, 13, 2, wood);
  px(ctx, x + 10, base - 10, 13, 2, wood);
  px(ctx, x - 23, base - 10, 13, 1, "#c99a6b");
  px(ctx, x + 10, base - 10, 13, 1, "#c99a6b");
  // Table top.
  px(ctx, x - 17, base - 15, 34, 3, wood);
  px(ctx, x - 17, base - 15, 34, 1, "#c99a6b");
  px(ctx, x - 17, base - 13, 34, 1, woodLo);
  // Coffee cups + pastry basket on the table.
  px(ctx, x - 10, base - 20, 5, 5, "#f1ece1");
  px(ctx, x - 10, base - 19, 5, 2, "#e0564b");
  px(ctx, x + 3, base - 19, 6, 4, "#b5773a");
  px(ctx, x + 4, base - 20, 4, 1, "#d99a55");
  if (variant % 2 === 0) {
    // Red-and-cream parasol rising from the table centre.
    px(ctx, x, base - 44, 2, 30, "#e6dcc8");
    px(ctx, x - 20, base - 48, 42, 5, "#e0564b");
    px(ctx, x - 16, base - 51, 34, 3, "#e0564b");
    px(ctx, x - 10, base - 53, 22, 2, "#e0564b");
    for (let i = -18; i < 20; i += 10) {
      px(ctx, x + i, base - 48, 5, 5, "#f6f1e6");
      px(ctx, x + i + 3, base - 51, 4, 3, "#f6f1e6");
    }
    px(ctx, x - 1, base - 56, 4, 3, "#f6c85f");
    px(ctx, x - 20, base - 43, 42, 1, "rgba(20,30,44,0.3)");
  }
}

// ---- lakefront wildlife + street life -------------------------------------

// Toronto raccoon (dynamic: sniffing head bob, ringed tail sway, eyes glint;
// variants 2/3 raid a green organics bin). t = 0 is a calm, alert pose.
function drawRaccoon(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const fur = "#8a8f99";
  const dark = "#5a5f6a";
  const light = "#b4b9c2";
  const mask = "#1d2128";
  const sniff = t > 0 ? Math.round(Math.sin(t * 3.2 + variant * 1.1) * 1.2) : 0;
  const sway = t > 0 ? Math.round(Math.sin(t * 2.2 + variant) * 1.6) : 0;
  px(ctx, x - 13, base - 1, 29, 2, "rgba(20, 26, 36, 0.26)");
  // Green organics bin being raided on variants 2/3 (lid knocked ajar).
  if (variant >= 2) {
    const bx = x + 10;
    px(ctx, bx, base - 22, 16, 21, "#2f7a4a");
    px(ctx, bx, base - 22, 3, 21, "#4a9a64");
    px(ctx, bx + 12, base - 22, 4, 21, "#23603a");
    px(ctx, bx - 1, base - 24, 18, 3, "#3a8a58");
    px(ctx, bx - 2, base - 25, 18, 2, "#4aa66a");
    px(ctx, bx + 1, base - 29, 3, 5, "#3a8a58");
    px(ctx, bx + 13, base - 27, 3, 3, "#23603a");
    px(ctx, bx - 3, base - 2, 5, 2, "#1d2128");
    px(ctx, bx + 13, base - 2, 5, 2, "#1d2128");
    px(ctx, bx + 4, base - 17, 8, 5, "#f1e4cf");
    px(ctx, bx + 5, base - 16, 6, 1, "#2f7a4a");
    px(ctx, bx + 5, base - 14, 4, 1, "#8a7a5a");
    // Banana peel tossed beside the bin.
    px(ctx, bx + 15, base - 3, 6, 2, "#f6d98a");
    px(ctx, bx + 19, base - 4, 2, 2, "#e0b04a");
  }
  // Ringed tail sweeping up behind the rump.
  const rings = ["#9aa0aa", "#3a3f48", "#9aa0aa", "#3a3f48", "#a9afb8"];
  for (let i = 0; i < 5; i++) {
    const tx = x + 7 + i * 2 + Math.round((sway * i) / 3);
    const ty = base - 12 - i * 2 - (i > 1 ? 1 : 0);
    px(ctx, tx, ty, 4, 4, rings[i]);
  }
  px(ctx, x + 15 + sway, base - 22, 2, 2, "#2a2f38");
  // Stocky body with grizzled back and darker belly.
  px(ctx, x - 8, base - 15, 16, 9, fur);
  px(ctx, x - 7, base - 16, 14, 11, fur);
  px(ctx, x - 7, base - 16, 14, 2, light);
  px(ctx, x - 5, base - 7, 11, 2, dark);
  // Legs planted on the curb.
  px(ctx, x - 6, base - 7, 3, 6, dark);
  px(ctx, x - 2, base - 7, 3, 6, dark);
  px(ctx, x + 3, base - 7, 3, 6, dark);
  px(ctx, x + 6, base - 7, 3, 6, fur);
  for (const fx of [x - 6, x - 2, x + 3, x + 6]) px(ctx, fx, base - 2, 3, 1, mask);
  // Head with bandit mask, snout, black nose and bright eye glints.
  const hy = base - 26 + sniff;
  px(ctx, x - 13, hy, 10, 8, fur);
  px(ctx, x - 13, hy, 10, 1, light);
  px(ctx, x - 12, hy - 3, 3, 3, fur);
  px(ctx, x - 5, hy - 3, 3, 3, fur);
  px(ctx, x - 11, hy - 2, 1, 2, "#3a3f48");
  px(ctx, x - 4, hy - 2, 1, 2, "#3a3f48");
  px(ctx, x - 14, hy + 3, 11, 3, mask);
  px(ctx, x - 17, hy + 4, 5, 4, light);
  px(ctx, x - 18, hy + 4, 2, 2, "#14171c");
  px(ctx, x - 11, hy + 4, 2, 1, "#fff3c2");
  px(ctx, x - 6, hy + 4, 2, 1, "#fff3c2");
  if (t > 0 && Math.sin(t * 1.3 + variant) > 0.9) px(ctx, x - 17, hy + 8, 2, 2, "#e87a8a");
}

// Canada goose helper: brown body, black neck with white chinstrap. The neck
// stretches down to graze on the beat (dynamic); t = 0 keeps it upright.
function drawCanadaGoose(
  ctx: Ctx,
  gx: number,
  base: number,
  seed: number,
  t: number,
): void {
  const bob = t > 0 ? Math.round(Math.sin(t * 2.6 + seed * 1.7)) : 0;
  const peck = t > 0 ? Math.max(0, Math.sin(t * 1.9 + seed * 2.3)) : 0;
  // Dark legs + webbed feet.
  px(ctx, gx - 3, base - 6, 2, 6, "#1d2128");
  px(ctx, gx + 2, base - 6, 2, 6, "#1d2128");
  px(ctx, gx - 4, base - 1, 4, 1, "#1d2128");
  px(ctx, gx + 1, base - 1, 4, 1, "#1d2128");
  // Grey-brown body, pale breast, folded wing with feather bars.
  px(ctx, gx - 8, base - 14, 16, 8, "#8a7a66");
  px(ctx, gx - 8, base - 14, 16, 2, "#a99a84");
  px(ctx, gx - 7, base - 8, 13, 2, "#6f6252");
  px(ctx, gx - 5, base - 12, 9, 3, "#6f6252");
  px(ctx, gx - 4, base - 11, 7, 1, "#b4a58c");
  px(ctx, gx - 3, base - 9, 6, 1, "#b4a58c");
  px(ctx, gx + 6, base - 13, 4, 3, "#22344d");
  px(ctx, gx + 5, base - 11, 4, 2, "#f1e4cf");
  // Black neck + head. The neck stretches from the breast down to the head
  // as it pecks for grass, and sits upright otherwise.
  const hy = base - 25 + bob + Math.round(peck * 11);
  line(ctx, gx - 7, base - 13, gx - 8, hy + 3, "#1d2128", 4);
  px(ctx, gx - 10, hy, 7, 5, "#1d2128");
  px(ctx, gx - 10, hy, 7, 1, "#2f3440");
  px(ctx, gx - 9, hy + 2, 4, 2, "#f1e4cf");
  px(ctx, gx - 14, hy + 1, 4, 2, "#1d2128");
  px(ctx, gx - 14, hy + 1, 2, 1, "#8b93a3");
  px(ctx, gx - 7, hy + 1, 1, 1, "#f6c85f");
  if (peck > 0.7) px(ctx, gx - 15, base - 2, 2, 2, "#4f8a6a");
}

// Canada goose family (dynamic: parents stretch their necks to graze, fluffy
// goslings waddle along; t = 0 is a quiet lakeside moment).
function drawCanadaGeese(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  px(ctx, x - 29, base - 1, 59, 2, "rgba(20, 26, 36, 0.24)");
  // Grass tufts + crumbs along the shore.
  px(ctx, x - 22, base - 3, 1, 3, "#4f8a6a");
  px(ctx, x - 20, base - 2, 1, 2, "#3f7a5a");
  px(ctx, x + 1, base - 3, 1, 3, "#4f8a6a");
  px(ctx, x + 8, base - 2, 2, 1, "#e7c05c");
  px(ctx, x - 6, base - 2, 2, 1, "#d9b65f");
  // Two parents and two goslings (variant 1 swaps in a third gosling).
  drawCanadaGoose(ctx, x - 15, base, 0.4 + variant * 0.6, t);
  drawCanadaGoose(ctx, x + 18, base, 2.1 + variant * 0.4, t + 0.9);
  const goslings: readonly [number, number][] =
    variant === 1
      ? [
          [-2, 0.5],
          [4, 1.6],
          [9, 2.7],
        ]
      : [
          [-2, 0.8],
          [5, 2.2],
        ];
  for (const [ox, seed] of goslings) {
    const gx = x + ox;
    const waddle = t > 0 && Math.sin(t * 7 + seed * 3.1) > 0.2 ? -1 : 0;
    const peck = t > 0 ? Math.max(0, Math.sin(t * 2.4 + seed * 2.1)) : 0;
    const y = base + waddle;
    // Downy yellow-green body with a lighter back.
    px(ctx, gx - 4, y - 6, 8, 5, "#cfc87e");
    px(ctx, gx - 3, y - 7, 6, 2, "#e8e09a");
    px(ctx, gx + 2, y - 6, 3, 2, "#b4ad68");
    px(ctx, gx - 2, y - 2, 1, 2, "#1d2128");
    px(ctx, gx + 1, y - 2, 1, 2, "#1d2128");
    // Fluffy head dips for crumbs.
    const hy = y - 10 + Math.round(peck * 5);
    px(ctx, gx - 6, hy, 5, 4, "#d6cf80");
    px(ctx, gx - 6, hy, 5, 1, "#f0e9a4");
    px(ctx, gx - 8, hy + 1, 2, 2, "#1d2128");
    px(ctx, gx - 3, hy + 1, 1, 1, "#1d2128");
  }
  // Variant 3: a small "goose crossing" diamond sign planted beside them.
  if (variant === 3) {
    px(ctx, x + 29, base - 26, 2, 26, "#5b6a78");
    px(ctx, x + 24, base - 28, 12, 12, "#f6c85f");
    px(ctx, x + 25, base - 27, 10, 10, "#1d2430");
    px(ctx, x + 27, base - 26, 6, 8, "#f6c85f");
    px(ctx, x + 29, base - 27, 2, 3, "#f6c85f");
  }
}

// Street hockey net with a puck cycling in and out (dynamic: the puck slides
// across the goal mouth and into the mesh, stick resting on the curb).
function drawHockeyNet(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const red = "#d6493f";
  const redDark = "#a83a35";
  const mesh = "rgba(241, 228, 207, 0.55)";
  px(ctx, x - 27, base - 1, 53, 2, "rgba(20, 26, 36, 0.24)");
  // Back frame and sloped top bar.
  px(ctx, x - 12, base - 19, 2, 18, redDark);
  px(ctx, x - 12, base - 4, 25, 2, redDark);
  line(ctx, x + 11, base - 16, x - 11, base - 20, red, 2);
  line(ctx, x + 11, base - 15, x - 11, base - 19, "#f47a6b", 1);
  // Mesh: vertical strands following the sloped roof + horizontal rows.
  for (let mx = x - 10; mx <= x + 10; mx += 3) {
    const top = base - 19 + Math.round(((mx - (x - 10)) / 20) * 3);
    px(ctx, mx, top, 1, base - 4 - top, mesh);
  }
  for (const my of [base - 13, base - 9]) px(ctx, x - 10, my, 21, 1, "rgba(241, 228, 207, 0.4)");
  // Front goal posts + crossbar (the goal mouth faces the street).
  px(ctx, x + 11, base - 17, 3, 16, red);
  px(ctx, x + 11, base - 17, 1, 16, "#f47a6b");
  px(ctx, x + 11, base - 18, 4, 2, red);
  // Water bottle on the roof on odd variants.
  if (variant % 2 === 1) {
    px(ctx, x - 5, base - 24, 3, 4, "#4fd1c5");
    px(ctx, x - 5, base - 25, 3, 1, "#f6c85f");
  }
  // Hockey stick leaning on the net.
  const stickX = x - 23;
  line(ctx, stickX, base - 1, stickX + 5, base - 18, "#3a2b22", 3);
  line(ctx, stickX, base - 1, stickX + 5, base - 18, "#c99a4f", 1);
  px(ctx, stickX - 2, base - 3, 7, 3, "#c99a4f");
  px(ctx, stickX - 3, base - 3, 4, 3, "#1d2128");
  // Puck slides from the shooter's side into the net and back out.
  const p = t > 0 ? (Math.sin(t * 2.2 + variant * 0.8) + 1) / 2 : 0.4;
  const puckX = Math.round(x - 25 + p * 33);
  if (t > 0 && p > 0.08) px(ctx, puckX - 3, base - 3, 3, 1, "rgba(29, 36, 48, 0.32)");
  px(ctx, puckX, base - 4, 5, 2, "#1d2430");
  px(ctx, puckX, base - 4, 3, 1, "#3a4658");
  // Tiny net ripple when the puck is home.
  if (t > 0 && p > 0.9) px(ctx, x - 12, base - 16, 2, 6, "#f47a6b");
}

const CYCLIST_PALETTES = [
  { jersey: "#e0564b", stripe: "#f1e4cf", frame: "#e0564b", helmet: "#f1e4cf" },
  { jersey: "#2d6fb0", stripe: "#f6c85f", frame: "#2d6fb0", helmet: "#f6c85f" },
  { jersey: "#3f9a7a", stripe: "#f1e4cf", frame: "#3f9a7a", helmet: "#f1e4cf" },
  { jersey: "#6b4fa8", stripe: "#f6c85f", frame: "#6b4fa8", helmet: "#6b4fc8" },
];

// Open spoked bicycle wheel: ring of tyre pixels, rotating cross spokes, hub.
function drawCycleWheel(
  ctx: Ctx,
  cx: number,
  cy: number,
  r: number,
  angle: number,
): void {
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 <= r * r && d2 > (r - 1.2) * (r - 1.2)) px(ctx, cx + dx, cy + dy, 1, 1, "#18212d");
    }
  }
  const lit = "#8b93a3";
  for (let s = 0; s < 4; s++) {
    const a = angle + (s * Math.PI) / 2;
    for (let rr = 1; rr < r - 1; rr++) {
      px(ctx, cx + Math.round(Math.cos(a) * rr), cy + Math.round(Math.sin(a) * rr), 1, 1, lit);
    }
  }
  px(ctx, cx - 1, cy - 1, 2, 2, "#f6c85f");
  px(ctx, cx, cy, 1, 1, "#22344d");
}

// Waterfront path cyclist (dynamic: wheels turn, pedals/crank and legs
// pedal, wheels bob a pixel over the path; t = 0 is a coasting pose).
function drawCyclist(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = CYCLIST_PALETTES[wrapMod(variant, CYCLIST_PALETTES.length)];
  const rearX = x - 13;
  const frontX = x + 13;
  const wheelY = base - 9;
  const crankX = x - 1;
  const crankY = base - 9;
  const seatX = x - 8;
  const seatY = base - 27;
  const stemX = x + 9;
  const stemY = base - 28;
  const spin = t * 5.2 + variant;
  const bob = t > 0 ? Math.round(Math.sin(t * 5.2 + variant) * 0.6) : 0;
  px(ctx, x - 24, base - 1, 49, 2, "rgba(20, 26, 36, 0.26)");
  // Far leg (behind the frame) pedals half a turn out of phase.
  const farA = spin + Math.PI;
  const farPedX = crankX + Math.cos(farA) * 5;
  const farPedY = crankY + Math.sin(farA) * 5;
  line(ctx, seatX + 1, seatY - 1, (seatX + 1 + farPedX) / 2 + 4, (seatY - 1 + farPedY) / 2 - 1, "#1a2940", 3);
  line(ctx, (seatX + 1 + farPedX) / 2 + 4, (seatY - 1 + farPedY) / 2 - 1, farPedX, farPedY, "#b28462", 2);
  px(ctx, farPedX - 1, farPedY - 1, 4, 2, "#b67b2c");
  // Wheels.
  drawCycleWheel(ctx, rearX, wheelY, 9, spin);
  drawCycleWheel(ctx, frontX, wheelY, 9, spin + 0.4);
  // Frame: dark outline tubes with the team colour inside.
  const tube = (x0: number, y0: number, x1: number, y1: number): void => {
    line(ctx, x0, y0, x1, y1, "#0b1019", 3);
    line(ctx, x0, y0, x1, y1, pal.frame, 1);
  };
  tube(seatX, seatY + 1, rearX, wheelY);
  tube(seatX, seatY + 1, crankX, crankY);
  tube(crankX, crankY, rearX, wheelY);
  tube(seatX, seatY + 1, stemX, stemY + 1);
  tube(stemX, stemY + 1, crankX, crankY);
  tube(stemX, stemY + 1, frontX, wheelY);
  // Saddle, handlebar and chainring.
  px(ctx, seatX - 4, seatY - 2, 8, 2, "#101624");
  px(ctx, seatX - 3, seatY - 3, 5, 1, "#2b405c");
  line(ctx, stemX, stemY, x + 13, base - 30, "#101624", 2);
  px(ctx, x + 12, base - 31, 3, 2, "#4fd1c5");
  pixelCircle(ctx, crankX, crankY, 3, "#0b1019");
  pixelCircle(ctx, crankX, crankY, 2, "#c2c9cc");
  // Near leg: shorts + thigh, shin, sock and shoe tracking the pedal.
  const hipX = seatX + 1;
  const hipY = seatY - 1;
  const pedX = crankX + Math.cos(spin) * 5;
  const pedY = crankY + Math.sin(spin) * 5;
  const kneeX = (hipX + pedX) / 2 + 5;
  const kneeY = (hipY + pedY) / 2 - 2;
  line(ctx, hipX, hipY, kneeX, kneeY, "#101624", 4);
  line(ctx, hipX, hipY, kneeX, kneeY, "#2b405c", 2);
  line(ctx, kneeX, kneeY, pedX, pedY, "#101624", 3);
  line(ctx, kneeX, kneeY, pedX, pedY, "#e8b58b", 1);
  px(ctx, pedX - 1, pedY - 1, 4, 2, "#f6c85f");
  // Rider torso leaning forward in the team jersey.
  const shX = x + 3;
  const shY = base - 37 + bob;
  line(ctx, hipX, hipY, shX, shY, "#101624", 7);
  line(ctx, hipX, hipY, shX, shY, pal.jersey, 5);
  px(ctx, shX - 2, shY + 3, 5, 1, pal.stripe);
  px(ctx, hipX - 1, hipY - 1, 6, 1, pal.jersey);
  // Arm reaching to the bar with a light glove.
  line(ctx, shX, shY + 1, x + 12, base - 31, "#101624", 3);
  line(ctx, shX, shY + 1, x + 12, base - 31, "#e8b58b", 1);
  px(ctx, x + 11, base - 32, 3, 3, "#f1e4cf");
  // Head: skin, sunglasses, vented helmet.
  const hdX = x + 7;
  const hdY = base - 43 + bob;
  pixelCircle(ctx, hdX, hdY, 3, "#e8b58b");
  px(ctx, hdX - 2, hdY, 5, 1, "#22344d");
  px(ctx, hdX - 3, hdY - 4, 7, 3, pal.helmet);
  px(ctx, hdX - 2, hdY - 5, 5, 1, pal.helmet);
  px(ctx, hdX - 1, hdY - 4, 1, 2, "#22344d");
  px(ctx, hdX + 2, hdY - 4, 1, 2, "#22344d");
  px(ctx, hdX - 2, hdY - 5, 2, 1, "#ffffff");
}

export const TORONTO_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "toronto-sign",
    weights: [8, 7, 4, 5, 6],
    placement: "start",
    draw: (ctx, x, base) => drawTorontoSign(ctx, x, base),
  },
  {
    id: "ttc-streetcar",
    weights: [2, 12, 1, 9, 6],
    draw: (ctx, x, base, variant) => drawStreetcar(ctx, x, base, variant),
  },
  {
    id: "maple-tree",
    weights: [12, 8, 20, 6, 11],
    draw: (ctx, x, base, variant) => drawMapleTree(ctx, x, base, variant),
  },
  {
    id: "brick-rowhouse",
    weights: [8, 12, 3, 16, 10],
    draw: (ctx, x, base, variant) => drawBrickRowhouse(ctx, x, base, variant),
  },
  {
    id: "lakefront-cafe",
    weights: [12, 6, 6, 8, 8],
    draw: (ctx, x, base, variant) => drawLakeCafe(ctx, x, base, variant),
  },
  {
    id: "flower-lamp",
    weights: [10, 9, 9, 8, 9],
    draw: (ctx, x, base) => drawFlowerLamp(ctx, x, base),
  },
  {
    id: "bench-bikes",
    weights: [10, 4, 12, 5, 8],
    draw: (ctx, x, base, variant) => drawBenchBikes(ctx, x, base, variant),
  },
  {
    id: "newsstand",
    weights: [9, 9, 7, 11, 9],
    draw: (ctx, x, base) => drawNewsstand(ctx, x, base),
  },
  {
    id: "ferry-dock",
    weights: [11, 3, 4, 2, 5],
    draw: (ctx, x, base, variant) => drawFerryDock(ctx, x, base, variant),
  },
  {
    id: "flatiron",
    weights: [3, 8, 2, 9, 5],
    draw: (ctx, x, base, variant) => drawFlatiron(ctx, x, base, variant),
  },
  {
    id: "post-box",
    weights: [8, 10, 6, 9, 8],
    draw: (ctx, x, base, variant) => drawPostBox(ctx, x, base, variant),
  },
  {
    id: "picnic-table",
    weights: [7, 4, 14, 5, 7],
    draw: (ctx, x, base, variant) => drawPicnicTable(ctx, x, base, variant),
  },
  // ---- lakefront wildlife + street life (dynamic) ----
  {
    id: "raccoon",
    weights: [8, 7, 10, 8, 8],
    draw: (ctx, x, base, variant, anim) => drawRaccoon(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "canada_geese",
    weights: [8, 9, 8, 10, 9],
    draw: (ctx, x, base, variant, anim) => drawCanadaGeese(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "hockey_net",
    weights: [6, 4, 8, 6, 5],
    draw: (ctx, x, base, variant, anim) => drawHockeyNet(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "cyclist",
    weights: [7, 8, 6, 7, 6],
    draw: (ctx, x, base, variant, anim) => drawCyclist(ctx, x, base, variant, animTime(anim)),
  },
];
