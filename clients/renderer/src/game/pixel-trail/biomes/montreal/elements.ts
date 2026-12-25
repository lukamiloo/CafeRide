import { drawPixelWord } from "../kit";
import { px, line, pixelCircle, wrapMod } from "../../pixel";
import type { Ctx, BiomeElement } from "../../types";

// ---- Roadside elements -----------------------------------------------------

function drawRowhouse(ctx: Ctx, x: number, base: number, variant: number): void {
  const walls = [
    ["#9a5443", "#7e4136", "#b06a55"],
    ["#8f8a82", "#746f68", "#a8a39a"],
    ["#a8604a", "#8a4a39", "#bf765e"],
    ["#7f6a78", "#635260", "#988394"],
  ];
  const [wall, shade, hi] = walls[wrapMod(variant, 4)];
  const trim = "#e9dcc4";
  const roof = "#4a5068";
  // Brick / stone wall + foundation.
  px(ctx, x - 20, base - 54, 40, 50, wall);
  px(ctx, x - 20, base - 54, 4, 50, hi);
  px(ctx, x + 15, base - 54, 5, 50, shade);
  for (let y = base - 46; y < base - 7; y += 7) px(ctx, x - 20, y, 40, 1, shade);
  px(ctx, x - 21, base - 5, 42, 5, "#8c8478");
  px(ctx, x - 21, base - 5, 42, 1, "#a9a092");
  // Mansard roof, dormer, chimney and cornice.
  px(ctx, x + 8, base - 70, 4, 9, shade);
  px(ctx, x + 8, base - 70, 4, 1, "#a9a092");
  px(ctx, x - 18, base - 61, 36, 7, roof);
  px(ctx, x - 15, base - 65, 30, 4, roof);
  px(ctx, x - 15, base - 65, 30, 1, "#6f7794");
  px(ctx, x - 6, base - 67, 11, 2, roof);
  px(ctx, x - 5, base - 66, 9, 8, roof);
  px(ctx, x - 4, base - 65, 7, 1, "#6f7794");
  px(ctx, x - 3, base - 63, 5, 5, trim);
  px(ctx, x - 2, base - 62, 3, 3, "#f6d38c");
  px(ctx, x - 22, base - 56, 44, 3, trim);
  px(ctx, x - 22, base - 53, 44, 1, shade);
  // Tall French windows on the upper floor.
  for (const wx of [x - 15, x - 5]) {
    px(ctx, wx - 1, base - 51, 10, 2, roof);
    px(ctx, wx, base - 50, 8, 12, trim);
    px(ctx, wx + 1, base - 49, 6, 10, "#26384a");
    px(ctx, wx + 1, base - 49, 6, 4, variant % 2 === 0 ? "#f6d38c" : "#7ea3c2");
    px(ctx, wx + 4, base - 49, 1, 10, trim);
  }
  // Lower window + front door.
  px(ctx, x - 17, base - 36, 12, 2, roof);
  px(ctx, x - 16, base - 34, 10, 14, trim);
  px(ctx, x - 15, base - 33, 8, 12, "#26384a");
  px(ctx, x - 15, base - 33, 8, 5, "#f6d38c");
  px(ctx, x - 11, base - 33, 1, 12, trim);
  px(ctx, x - 6, base - 26, 10, 26, trim);
  px(ctx, x - 5, base - 25, 8, 25, "#2a3a4c");
  px(ctx, x - 4, base - 24, 6, 5, "#f6d38c");
  px(ctx, x - 1, base - 14, 2, 2, "#f6c85f");
  // Exterior wrought-iron spiral staircase.
  px(ctx, x + 16, base - 50, 2, 50, "#212836");
  px(ctx, x + 16, base - 50, 1, 48, "#3c4759");
  for (let i = 0; i < 9; i++) {
    const sy = base - 6 - i * 5;
    const sx = i % 2 === 0 ? x + 8 : x + 12;
    px(ctx, sx, sy, 11, 2, i % 2 === 0 ? "#3a4556" : "#2c3545");
    px(ctx, sx, sy, 11, 1, "#56637a");
    px(ctx, i % 2 === 0 ? x + 7 : x + 22, sy - 7, 1, 9, "#212836");
  }
  px(ctx, x + 7, base - 49, 17, 3, "#2a3342");
  px(ctx, x + 7, base - 49, 17, 1, "#46536a");
  px(ctx, x + 7, base - 53, 1, 4, "#212836");
  px(ctx, x + 22, base - 53, 1, 4, "#212836");
  px(ctx, x + 7, base - 54, 17, 1, "#212836");
}

function drawIronLamp(ctx: Ctx, x: number, base: number, variant: number): void {
  // Ornate cast-iron base + pole.
  px(ctx, x - 5, base - 4, 11, 4, "#18202c");
  px(ctx, x - 4, base - 9, 9, 5, "#222b3a");
  px(ctx, x - 2, base - 15, 5, 6, "#1f2837");
  px(ctx, x - 1, base - 46, 3, 32, "#1f2837");
  px(ctx, x - 1, base - 46, 1, 31, "#3d4a5e");
  px(ctx, x - 3, base - 32, 7, 2, "#1a2230");
  px(ctx, x - 3, base - 20, 7, 2, "#1a2230");
  // Twin lantern brackets.
  px(ctx, x - 7, base - 45, 15, 2, "#1f2837");
  px(ctx, x - 7, base - 45, 15, 1, "#46566d");
  px(ctx, x - 9, base - 44, 2, 3, "#1f2837");
  px(ctx, x + 8, base - 44, 2, 3, "#1f2837");
  ctx.save();
  ctx.globalAlpha = 0.11;
  px(ctx, x - 14, base - 42, 10, 9, "#ffe7a3");
  px(ctx, x + 4, base - 42, 10, 9, "#ffe7a3");
  px(ctx, x - 11, base - 45, 8, 13, "#ffe7a3");
  px(ctx, x + 3, base - 45, 8, 13, "#ffe7a3");
  ctx.restore();
  for (const lx of [x - 10, x + 5]) {
    px(ctx, lx + 2, base - 53, 2, 2, "#1f2837");
    px(ctx, lx - 1, base - 51, 8, 2, "#1b2230");
    px(ctx, lx, base - 49, 6, 7, "#ffe7a3");
    px(ctx, lx + 1, base - 49, 4, 6, "#fff4c2");
    px(ctx, lx + 2, base - 48, 2, 4, "#fffbe8");
    px(ctx, lx, base - 47, 1, 5, "#f6c85f");
    px(ctx, lx + 5, base - 47, 1, 5, "#f6c85f");
    px(ctx, lx - 1, base - 42, 8, 2, "#1b2230");
    px(ctx, lx + 2, base - 40, 2, 1, "#1b2230");
  }
  // Centre finial.
  px(ctx, x - 2, base - 49, 5, 2, "#1f2837");
  px(ctx, x - 1, base - 54, 3, 5, "#1f2837");
  px(ctx, x, base - 57, 1, 3, "#1f2837");
  // Hanging flower basket on some variants.
  if (variant % 2 === 1) {
    px(ctx, x - 5, base - 44, 1, 5, "#3d4a5e");
    pixelCircle(ctx, x - 5, base - 36, 4, "#3f7a5c");
    pixelCircle(ctx, x - 5, base - 38, 3, "#57967a");
    px(ctx, x - 7, base - 38, 2, 2, "#e8863c");
    px(ctx, x - 4, base - 41, 2, 2, "#f6c85f");
    px(ctx, x - 2, base - 35, 2, 2, "#e0564b");
  }
}

function drawAutumnMaple(ctx: Ctx, x: number, base: number, variant: number): void {
  const palettes = [
    ["#b5562a", "#e07a32", "#f6a94f"], // orange
    ["#9e352f", "#d04a3a", "#ef6a52"], // red
    ["#b5822a", "#e0a83c", "#f6cf62"], // gold
    ["#8a7a2e", "#b89a3a", "#dcc152"], // amber-green
  ];
  const [dark, mid, light] = palettes[wrapMod(variant, 4)];
  // Trunk, roots and spreading branches reaching into the crown.
  px(ctx, x - 8, base - 3, 5, 3, "#4b332a");
  px(ctx, x + 3, base - 3, 5, 3, "#4b332a");
  px(ctx, x - 3, base - 28, 6, 28, "#5a3f33");
  px(ctx, x - 3, base - 27, 2, 25, "#77503f");
  px(ctx, x + 1, base - 28, 2, 26, "#48312a");
  px(ctx, x - 13, base - 30, 11, 3, "#5a3f33");
  px(ctx, x - 13, base - 35, 3, 6, "#5a3f33");
  px(ctx, x + 3, base - 32, 11, 3, "#5a3f33");
  px(ctx, x + 11, base - 37, 3, 6, "#5a3f33");
  // Continuous crown: overlapping tiers with darker underside.
  pixelCircle(ctx, x - 11, base - 38, 11, dark);
  pixelCircle(ctx, x + 11, base - 38, 11, dark);
  pixelCircle(ctx, x, base - 38, 12, dark);
  pixelCircle(ctx, x, base - 44, 14, mid);
  pixelCircle(ctx, x - 12, base - 44, 8, mid);
  pixelCircle(ctx, x + 12, base - 44, 8, mid);
  pixelCircle(ctx, x - 7, base - 52, 9, mid);
  pixelCircle(ctx, x + 7, base - 52, 9, mid);
  pixelCircle(ctx, x, base - 57, 8, light);
  pixelCircle(ctx, x - 9, base - 56, 5, light);
  pixelCircle(ctx, x + 8, base - 56, 5, light);
  // Leaf flecks + fallen leaves.
  px(ctx, x - 16, base - 40, 2, 2, mid);
  px(ctx, x + 13, base - 42, 2, 2, light);
  px(ctx, x - 3, base - 62, 2, 2, light);
  px(ctx, x + 3, base - 47, 2, 2, light);
  px(ctx, x - 14, base - 2, 3, 1, mid);
  px(ctx, x + 9, base - 1, 3, 1, light);
  px(ctx, x + 15, base - 4, 2, 1, mid);
}

function drawBagelShop(ctx: Ctx, x: number, base: number, variant: number): void {
  const brick = variant % 2 === 0 ? "#8f5443" : "#9c5f48";
  const brickLo = variant % 2 === 0 ? "#774235" : "#834a39";
  const trim = "#efe3cc";
  const awning = variant % 2 === 0 ? "#2f5f8f" : "#c9402f";
  // Brick body + foundation.
  px(ctx, x - 22, base - 40, 44, 36, brick);
  px(ctx, x - 22, base - 40, 4, 36, brickLo);
  px(ctx, x + 17, base - 40, 5, 36, brickLo);
  for (let y = base - 34; y < base - 6; y += 6) px(ctx, x - 22, y, 44, 1, brickLo);
  px(ctx, x - 23, base - 4, 46, 4, "#7e7166");
  px(ctx, x - 23, base - 4, 46, 1, "#9c8f82");
  // Upper windows above the awning.
  px(ctx, x - 17, base - 39, 11, 7, trim);
  px(ctx, x - 16, base - 38, 9, 5, "#26384a");
  px(ctx, x - 16, base - 38, 9, 2, "#f6d38c");
  px(ctx, x + 4, base - 39, 11, 7, trim);
  px(ctx, x + 5, base - 38, 9, 5, "#26384a");
  px(ctx, x + 5, base - 38, 9, 2, "#7ea3c2");
  // Parapet + rooftop "BAGEL" board flanked by little bagels.
  px(ctx, x - 24, base - 43, 48, 4, "#3b4458");
  px(ctx, x - 24, base - 43, 48, 1, "#5d6882");
  px(ctx, x - 21, base - 53, 42, 11, "#3b4458");
  px(ctx, x - 20, base - 52, 40, 9, "#f3e7cf");
  px(ctx, x - 20, base - 52, 40, 1, "#fffaf0");
  drawPixelWord(ctx, "BAGEL", x, base - 51, 1, "#c9402f", "#e3c4b4");
  pixelCircle(ctx, x - 16, base - 48, 2, "#c98a45");
  px(ctx, x - 16, base - 48, 1, 1, "#f3e7cf");
  px(ctx, x + 14, base - 50, 4, 4, "#c98a45");
  px(ctx, x + 15, base - 49, 2, 2, "#f3e7cf");
  // Striped awning with scalloped edge.
  px(ctx, x - 25, base - 31, 50, 3, awning);
  px(ctx, x - 24, base - 28, 48, 3, awning);
  for (let i = -22; i < 24; i += 8) {
    px(ctx, x + i, base - 31, 4, 3, "#f6f1e6");
    px(ctx, x + i - 1, base - 28, 4, 3, "#f6f1e6");
    px(ctx, x + i - 1, base - 25, 4, 1, "#f6f1e6");
  }
  px(ctx, x - 24, base - 24, 48, 1, "rgba(20,25,40,0.3)");
  // Warm shop window with shelves of bagels.
  px(ctx, x - 19, base - 22, 25, 15, "#26384a");
  px(ctx, x - 18, base - 21, 23, 13, "#f6d38c");
  px(ctx, x - 18, base - 21, 23, 3, "#ffe7a8");
  px(ctx, x - 18, base - 15, 23, 1, "#b5773a");
  for (let i = 0; i < 5; i++) {
    px(ctx, x - 16 + i * 4, base - 18, 3, 3, "#c98a45");
    px(ctx, x - 15 + i * 4, base - 17, 1, 1, "#6b452d");
    px(ctx, x - 16 + i * 4, base - 13, 3, 2, "#b5773a");
  }
  px(ctx, x - 7, base - 21, 1, 13, "#26384a");
  px(ctx, x - 18, base - 9, 23, 1, "#26384a");
  // Door on the right.
  px(ctx, x + 9, base - 23, 11, 23, "#26384a");
  px(ctx, x + 10, base - 22, 9, 22, "#2f5f8f");
  px(ctx, x + 12, base - 19, 5, 8, "#f6d38c");
  px(ctx, x + 15, base - 10, 2, 2, "#f6c85f");
  // Hot-oven steam curls above the roof.
  px(ctx, x + 13, base - 57, 2, 3, "rgba(250,246,238,0.45)");
  px(ctx, x + 15, base - 62, 2, 4, "rgba(250,246,238,0.3)");
}

function drawBixi(ctx: Ctx, x: number, base: number): void {
  // Docking rail.
  px(ctx, x - 25, base - 4, 50, 3, "#3a4454");
  px(ctx, x - 25, base - 4, 50, 1, "#6c7a8c");
  px(ctx, x - 25, base - 1, 50, 1, "#232c3a");
  // Dock posts.
  for (const dx of [-21, -2, 17]) {
    px(ctx, x + dx, base - 15, 4, 11, "#26303f");
    px(ctx, x + dx, base - 16, 4, 2, "#3f7fc4");
    px(ctx, x + dx, base - 13, 2, 2, "#8fb0d4");
  }
  // Two docked BIXI bikes: grey frames, blue battery guards + baskets.
  for (const bx of [x - 12, x + 8]) {
    pixelCircle(ctx, bx - 6, base - 8, 5, "#18212d");
    pixelCircle(ctx, bx - 6, base - 8, 3, "#7f93a8");
    px(ctx, bx - 7, base - 9, 2, 2, "#18212d");
    pixelCircle(ctx, bx + 6, base - 8, 5, "#18212d");
    pixelCircle(ctx, bx + 6, base - 8, 3, "#7f93a8");
    px(ctx, bx + 5, base - 9, 2, 2, "#18212d");
    line(ctx, bx - 6, base - 8, bx - 2, base - 17, "#5c6b7d", 2);
    line(ctx, bx - 2, base - 17, bx + 5, base - 17, "#5c6b7d", 2);
    line(ctx, bx + 5, base - 17, bx + 6, base - 8, "#5c6b7d", 2);
    line(ctx, bx - 2, base - 17, bx + 1, base - 8, "#5c6b7d", 2);
    // Blue battery guard, front basket, saddle and handlebar.
    px(ctx, bx - 10, base - 16, 5, 8, "#3d7cc4");
    px(ctx, bx - 10, base - 16, 5, 1, "#7fb0e8");
    px(ctx, bx + 4, base - 24, 7, 6, "#2f5f99");
    px(ctx, bx + 5, base - 23, 5, 1, "#183456");
    px(ctx, bx + 6, base - 26, 3, 2, "#2f5f99");
    px(ctx, bx - 5, base - 21, 6, 2, "#1c2533");
    px(ctx, bx + 4, base - 22, 6, 2, "#1c2533");
    px(ctx, bx + 8, base - 21, 2, 4, "#1c2533");
  }
}

function drawMarketStall(ctx: Ctx, x: number, base: number): void {
  // Back posts.
  px(ctx, x - 18, base - 38, 3, 38, "#5b4030");
  px(ctx, x + 15, base - 38, 3, 38, "#5b4030");
  // Striped canopy, two sloping rows + scalloped valance.
  const stripeA = "#e0705a";
  const stripeB = "#f3ead8";
  px(ctx, x - 23, base - 44, 46, 4, stripeA);
  px(ctx, x - 21, base - 40, 42, 4, stripeA);
  for (let i = 0; i < 6; i++) {
    const sx = x - 22 + i * 8;
    px(ctx, sx, base - 44, 4, 4, stripeB);
    px(ctx, sx - 1, base - 40, 4, 4, stripeB);
    px(ctx, sx + 1, base - 36, 3, 2, stripeB);
  }
  px(ctx, x - 21, base - 37, 42, 1, "rgba(20,25,40,0.28)");
  // Table: checked cloth skirt + wooden top.
  px(ctx, x - 19, base - 14, 38, 14, "#f3ead8");
  for (let i = 0; i < 5; i++) px(ctx, x - 19 + i * 8, base - 14, 4, 14, "#e0705a");
  px(ctx, x - 19, base - 14, 38, 1, "#c9b9a0");
  px(ctx, x - 21, base - 18, 42, 4, "#a5794f");
  px(ctx, x - 21, base - 18, 42, 1, "#c99a6b");
  px(ctx, x - 21, base - 15, 42, 1, "#7a563b");
  // Crates of autumn produce.
  px(ctx, x - 17, base - 25, 12, 7, "#8a6243");
  px(ctx, x - 17, base - 25, 12, 1, "#b08a62");
  px(ctx, x - 16, base - 27, 3, 2, "#e0564b");
  px(ctx, x - 12, base - 28, 3, 3, "#e0564b");
  px(ctx, x - 8, base - 27, 3, 2, "#f6c85f");
  px(ctx, x - 16, base - 22, 10, 1, "#6b4a2f");
  px(ctx, x - 3, base - 25, 12, 7, "#8a6243");
  px(ctx, x - 3, base - 25, 12, 1, "#b08a62");
  px(ctx, x - 2, base - 27, 3, 3, "#8fb35a");
  px(ctx, x + 2, base - 28, 4, 4, "#f0a23c");
  px(ctx, x + 7, base - 27, 2, 2, "#f0a23c");
  px(ctx, x - 2, base - 22, 10, 1, "#6b4a2f");
  // Pumpkin + jam jar at the right end.
  px(ctx, x + 11, base - 24, 8, 6, "#e8863c");
  px(ctx, x + 12, base - 25, 2, 2, "#e8863c");
  px(ctx, x + 16, base - 25, 2, 2, "#e8863c");
  px(ctx, x + 14, base - 26, 2, 2, "#5b4030");
  px(ctx, x + 12, base - 22, 2, 4, "#f6b06a");
}

function drawStoneMonument(ctx: Ctx, x: number, base: number, variant: number): void {
  // Stepped plinth.
  px(ctx, x - 21, base - 4, 42, 4, "#8a8275");
  px(ctx, x - 21, base - 4, 42, 1, "#a8a092");
  px(ctx, x - 17, base - 9, 34, 5, "#a39a8a");
  px(ctx, x - 17, base - 9, 34, 1, "#c0b6a3");
  // Stone wall block with mortar lines.
  px(ctx, x - 14, base - 34, 28, 25, "#b3a893");
  px(ctx, x - 14, base - 34, 4, 25, "#c9bfa8");
  px(ctx, x + 10, base - 34, 4, 25, "#968c78");
  for (let y = base - 28; y < base - 10; y += 6) px(ctx, x - 14, y, 28, 1, "#8f8677");
  for (let i = 0; i < 4; i++) px(ctx, x - 10 + i * 7, base - 34 + (i % 2) * 6, 1, 6, "#8f8677");
  // Arched niche with a warm lantern.
  px(ctx, x - 5, base - 27, 10, 14, "#4a4f5c");
  px(ctx, x - 4, base - 26, 8, 12, "#3a3f4c");
  px(ctx, x - 2, base - 22, 4, 5, "#f6d38c");
  px(ctx, x - 1, base - 21, 2, 3, "#fff0b8");
  // Cornice cap + obelisk.
  px(ctx, x - 16, base - 37, 32, 3, "#c7bda8");
  px(ctx, x - 16, base - 34, 32, 1, "#8f8677");
  px(ctx, x - 4, base - 43, 8, 6, "#b3a893");
  px(ctx, x - 4, base - 43, 3, 6, "#cdc3ad");
  px(ctx, x - 3, base - 48, 6, 5, "#a39a8a");
  px(ctx, x - 2, base - 50, 4, 2, "#c7bda8");
  // Autumn ivy creeping over the stone.
  if (variant % 2 === 1) {
    px(ctx, x - 14, base - 30, 4, 3, "#5f7a4a");
    px(ctx, x - 12, base - 25, 4, 4, "#748f52");
    px(ctx, x - 15, base - 21, 4, 3, "#5f7a4a");
    px(ctx, x - 13, base - 16, 3, 3, "#a8623f");
    px(ctx, x + 6, base - 12, 3, 2, "#5f7a4a");
  } else {
    px(ctx, x + 12, base - 18, 2, 4, "#5f7a4a");
    px(ctx, x + 11, base - 14, 3, 2, "#a8623f");
  }
}

function drawPoutineCart(ctx: Ctx, x: number, base: number, variant: number): void {
  const accent = variant % 2 === 0 ? "#f6c85f" : "#f6f1e6";
  // Wheels.
  pixelCircle(ctx, x - 12, base - 5, 5, "#20293a");
  pixelCircle(ctx, x - 12, base - 5, 3, "#8fa0b3");
  px(ctx, x - 13, base - 6, 2, 2, "#20293a");
  pixelCircle(ctx, x + 12, base - 5, 5, "#20293a");
  pixelCircle(ctx, x + 12, base - 5, 3, "#8fa0b3");
  px(ctx, x + 11, base - 6, 2, 2, "#20293a");
  // Red cart body with serving hatch.
  px(ctx, x - 20, base - 24, 40, 18, "#d94f3f");
  px(ctx, x - 20, base - 24, 3, 18, "#ee6a5a");
  px(ctx, x + 16, base - 24, 4, 18, "#b33a33");
  px(ctx, x - 20, base - 9, 40, 3, "#9c2f2b");
  px(ctx, x - 16, base - 21, 20, 6, "#2a3a4e");
  px(ctx, x - 15, base - 20, 18, 4, "#f6d38c");
  px(ctx, x - 13, base - 19, 3, 3, "#8a5a2c");
  px(ctx, x - 9, base - 19, 3, 3, accent);
  px(ctx, x - 4, base - 19, 3, 3, "#e8863c");
  // Counter with a piping-hot poutine bowl + cup.
  px(ctx, x - 22, base - 27, 44, 3, "#f1e4cf");
  px(ctx, x - 22, base - 27, 44, 1, "#ffffff");
  px(ctx, x - 21, base - 24, 42, 1, "#9c2f2b");
  px(ctx, x + 5, base - 31, 9, 4, "#f6f1e6");
  px(ctx, x + 6, base - 30, 7, 2, "#f0a23c");
  px(ctx, x + 8, base - 31, 3, 1, "#8a5a2c");
  px(ctx, x - 14, base - 29, 5, 5, "#f6f1e6");
  px(ctx, x - 14, base - 27, 5, 3, "#d94f3f");
  // Board posts + "POUTINE" sign.
  px(ctx, x - 17, base - 34, 2, 7, "#5b4030");
  px(ctx, x + 15, base - 34, 2, 7, "#5b4030");
  px(ctx, x - 23, base - 46, 46, 13, "#3b4458");
  px(ctx, x - 22, base - 45, 44, 11, "#f3e7cf");
  px(ctx, x - 22, base - 45, 44, 1, "#fffaf0");
  drawPixelWord(ctx, "POUTINE", x, base - 43, 1, "#b8432f", "#e3c2a8");
}

function drawFountain(ctx: Ctx, x: number, base: number): void {
  // Base step + basin wall.
  px(ctx, x - 24, base - 3, 48, 3, "#8a8274");
  px(ctx, x - 24, base - 3, 48, 1, "#a8a092");
  px(ctx, x - 21, base - 14, 42, 11, "#9a9284");
  px(ctx, x - 21, base - 14, 4, 11, "#b8b0a0");
  px(ctx, x + 17, base - 14, 4, 11, "#7e776b");
  // Stone rim + water surface.
  px(ctx, x - 23, base - 17, 46, 4, "#c7bda8");
  px(ctx, x - 23, base - 17, 46, 1, "#e3d9c4");
  px(ctx, x - 23, base - 13, 46, 1, "#7e776b");
  px(ctx, x - 19, base - 19, 38, 3, "#3f7fa3");
  px(ctx, x - 19, base - 19, 38, 1, "#8fd0e6");
  px(ctx, x - 12, base - 18, 6, 1, "#d6f0fa");
  px(ctx, x + 8, base - 18, 5, 1, "#bfe6f5");
  // Pedestal + upper bowl.
  px(ctx, x - 3, base - 31, 6, 12, "#a39a8a");
  px(ctx, x - 3, base - 31, 2, 12, "#c7bda8");
  px(ctx, x - 12, base - 34, 24, 4, "#c7bda8");
  px(ctx, x - 12, base - 34, 24, 1, "#e3d9c4");
  px(ctx, x - 12, base - 31, 24, 1, "#8a8274");
  px(ctx, x - 10, base - 36, 20, 2, "#8fd0e6");
  px(ctx, x - 7, base - 36, 6, 1, "#d6f0fa");
  // Falling water curtains.
  ctx.save();
  ctx.globalAlpha = 0.8;
  px(ctx, x - 11, base - 30, 2, 11, "#9fd3e8");
  px(ctx, x + 9, base - 30, 2, 11, "#9fd3e8");
  px(ctx, x - 16, base - 29, 1, 10, "#bfe6f5");
  px(ctx, x + 15, base - 29, 1, 10, "#bfe6f5");
  ctx.restore();
  // Centre jet + spray.
  px(ctx, x - 1, base - 42, 2, 7, "#c9e9f5");
  px(ctx, x - 5, base - 41, 2, 2, "#9fd3e8");
  px(ctx, x + 3, base - 41, 2, 2, "#9fd3e8");
  px(ctx, x - 4, base - 46, 2, 3, "#d6f0fa");
  px(ctx, x + 2, base - 47, 2, 3, "#bfe6f5");
  px(ctx, x - 1, base - 49, 2, 4, "#e8f7ff");
  px(ctx, x - 1, base - 40, 2, 2, "#ffffff");
}

function drawMorrisColumn(ctx: Ctx, x: number, base: number): void {
  // Base.
  px(ctx, x - 9, base - 4, 18, 4, "#232c38");
  px(ctx, x - 8, base - 8, 16, 4, "#2f5d4a");
  px(ctx, x - 8, base - 8, 16, 1, "#417a62");
  // Poster drum.
  px(ctx, x - 7, base - 34, 14, 26, "#2f5d4a");
  px(ctx, x - 7, base - 34, 3, 26, "#3f7560");
  px(ctx, x + 5, base - 34, 2, 26, "#224538");
  // Posters with tiny pixel type.
  px(ctx, x - 5, base - 32, 10, 11, "#f3e7cf");
  px(ctx, x - 4, base - 31, 8, 4, "#e0705a");
  px(ctx, x - 4, base - 26, 6, 1, "#3b4458");
  px(ctx, x - 4, base - 24, 8, 1, "#3b4458");
  px(ctx, x - 4, base - 22, 5, 1, "#d98a3d");
  px(ctx, x - 5, base - 19, 10, 9, "#e0a23f");
  px(ctx, x - 4, base - 18, 8, 5, "#2f3f5c");
  px(ctx, x - 2, base - 17, 2, 2, "#f6f1e6");
  px(ctx, x - 3, base - 12, 6, 1, "#8a5a2c");
  // Domed cap + gold finial.
  px(ctx, x - 9, base - 38, 18, 4, "#3a6b57");
  px(ctx, x - 9, base - 38, 18, 1, "#5a9179");
  px(ctx, x - 7, base - 41, 14, 3, "#2f5d4a");
  px(ctx, x - 4, base - 44, 8, 3, "#3a6b57");
  px(ctx, x - 2, base - 46, 4, 2, "#4a806a");
  px(ctx, x - 1, base - 49, 2, 3, "#d9b45f");
  px(ctx, x - 2, base - 47, 4, 1, "#d9b45f");
}

function drawFlowerStand(ctx: Ctx, x: number, base: number, variant: number): void {
  const sets = [
    ["#d98a3d", "#e0705a", "#f6c85f"],
    ["#e0564b", "#f0a23c", "#b07ad1"],
    ["#f6c85f", "#e8863c", "#f1e4cf"],
    ["#b07ad1", "#e0705a", "#f0a23c"],
  ];
  const cols = sets[wrapMod(variant, 4)];
  // Tiered wooden stand.
  px(ctx, x - 15, base - 6, 30, 6, "#8a6243");
  px(ctx, x - 15, base - 6, 30, 1, "#b08a62");
  px(ctx, x - 12, base - 16, 24, 10, "#9a7150");
  px(ctx, x - 12, base - 16, 24, 1, "#bf966e");
  px(ctx, x - 13, base - 18, 26, 3, "#b08a62");
  px(ctx, x - 13, base - 18, 26, 1, "#d6b78c");
  px(ctx, x - 9, base - 4, 3, 2, "#5b4030");
  px(ctx, x + 6, base - 4, 3, 2, "#5b4030");
  // Lower row: three buckets of autumn flowers on the bottom step.
  for (let i = 0; i < 3; i++) {
    const bx = x - 12 + i * 9;
    px(ctx, bx, base - 12, 6, 6, "#6c8194");
    px(ctx, bx, base - 12, 6, 1, "#9fb2c4");
    pixelCircle(ctx, bx + 3, base - 16, 4, "#3f6f4f");
    pixelCircle(ctx, bx + 2, base - 18, 3, "#5a8a62");
    px(ctx, bx + 1, base - 22, 2, 2, cols[i]);
    px(ctx, bx + 4, base - 21, 2, 2, cols[(i + 1) % 3]);
    px(ctx, bx + 2, base - 20, 1, 2, cols[(i + 2) % 3]);
  }
  // Upper row: two buckets resting on the top shelf.
  for (let i = 0; i < 2; i++) {
    const bx = x - 8 + i * 10;
    px(ctx, bx, base - 24, 6, 6, "#6c8194");
    px(ctx, bx, base - 24, 6, 1, "#9fb2c4");
    pixelCircle(ctx, bx + 3, base - 28, 4, "#3f6f4f");
    pixelCircle(ctx, bx + 2, base - 30, 3, "#5a8a62");
    px(ctx, bx + 2, base - 34, 2, 2, cols[(i + 1) % 3]);
    px(ctx, bx + 5, base - 32, 2, 2, cols[i]);
    px(ctx, bx, base - 32, 2, 2, cols[(i + 2) % 3]);
  }
  // Wrapped bouquet leaning on the side.
  px(ctx, x + 14, base - 20, 4, 20, "#e9dcc4");
  px(ctx, x + 14, base - 20, 1, 20, "#c9b99a");
  px(ctx, x + 15, base - 16, 2, 1, "#c9402f");
  px(ctx, x + 13, base - 25, 6, 5, "#3f6f4f");
  px(ctx, x + 12, base - 28, 2, 2, cols[0]);
  px(ctx, x + 15, base - 29, 2, 2, cols[1]);
  px(ctx, x + 17, base - 26, 2, 2, cols[2]);
}

function drawIronBench(ctx: Ctx, x: number, base: number): void {
  // Wrought-iron back frame: top rail, scrolls and uprights.
  px(ctx, x - 15, base - 23, 30, 2, "#2a3446");
  px(ctx, x - 15, base - 23, 30, 1, "#5d6f88");
  px(ctx, x - 13, base - 20, 26, 2, "#2a3446");
  px(ctx, x - 13, base - 20, 26, 1, "#46566d");
  for (let i = -12; i <= 12; i += 6) {
    px(ctx, x + i, base - 21, 2, 21, "#2a3446");
    px(ctx, x + i, base - 21, 1, 21, "#4f6079");
    px(ctx, x + i - 1, base - 16, 4, 1, "#5d6f88");
    px(ctx, x + i - 1, base - 12, 4, 1, "#46566d");
  }
  // Wooden seat slats.
  px(ctx, x - 16, base - 12, 32, 3, "#c08a55");
  px(ctx, x - 16, base - 12, 32, 1, "#e0ad74");
  px(ctx, x - 16, base - 9, 32, 1, "#8a5a36");
  // Scrolled iron ends + armrests + feet.
  for (const ex of [x - 17, x + 14]) {
    px(ctx, ex, base - 17, 3, 17, "#2a3446");
    px(ctx, ex, base - 17, 1, 17, "#5d6f88");
    px(ctx, ex - 2, base - 18, 7, 2, "#2a3446");
    px(ctx, ex - 2, base - 18, 7, 1, "#5d6f88");
    px(ctx, ex - 2, base - 4, 7, 2, "#2a3446");
    px(ctx, ex - 2, base - 4, 7, 1, "#46566d");
    px(ctx, ex - 2, base - 2, 2, 2, "#2a3446");
    px(ctx, ex + 3, base - 2, 2, 2, "#2a3446");
  }
  // Paper cup + fallen leaf on the seat.
  px(ctx, x + 4, base - 15, 4, 3, "#f1e4cf");
  px(ctx, x + 4, base - 14, 4, 1, "#d98a3d");
  px(ctx, x - 9, base - 14, 3, 1, "#e0705a");
  px(ctx, x - 8, base - 15, 1, 1, "#e0705a");
}

function drawMontrealSign(ctx: Ctx, x: number, base: number): void {
  // Two iron posts with stone feet.
  px(ctx, x - 36, base - 2, 10, 2, "#1b2430");
  px(ctx, x + 26, base - 2, 10, 2, "#1b2430");
  px(ctx, x - 33, base - 28, 5, 27, "#3a4658");
  px(ctx, x - 33, base - 28, 1, 27, "#5d6c80");
  px(ctx, x + 28, base - 28, 5, 27, "#3a4658");
  px(ctx, x + 28, base - 28, 1, 27, "#5d6c80");
  // Dark frame + Quebec-blue board with cream and gold trim.
  px(ctx, x - 45, base - 55, 90, 28, "#0c1b2c");
  px(ctx, x - 44, base - 54, 88, 26, "#1d4f8a");
  px(ctx, x - 44, base - 54, 88, 1, "#f1e4cf");
  px(ctx, x - 44, base - 29, 88, 1, "#f1e4cf");
  px(ctx, x - 43, base - 52, 86, 2, "#d98a3d");
  px(ctx, x - 43, base - 32, 86, 1, "#17406f");
  // Block-lettered city name in crisp white with a deep-blue shadow.
  drawPixelWord(ctx, "MONTREAL", x, base - 47, 2, "#f7faf5", "#0d2a4d");
  // Small golden fleur-de-lis flourish under the name.
  px(ctx, x - 1, base - 36, 3, 2, "#f6c85f");
  px(ctx, x - 4, base - 33, 3, 1, "#f6c85f");
  px(ctx, x + 2, base - 33, 3, 1, "#f6c85f");
  px(ctx, x - 1, base - 32, 3, 1, "#f6c85f");
}

export const MONTREAL_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "montreal-sign",
    weights: [7, 6, 6, 7, 7],
    placement: "start",
    draw: (ctx, x, base) => drawMontrealSign(ctx, x, base),
  },
  {
    id: "montreal-rowhouse",
    weights: [14, 7, 5, 16, 11],
    draw: (ctx, x, base, variant) => drawRowhouse(ctx, x, base, variant),
  },
  {
    id: "iron-lamp",
    weights: [10, 10, 9, 10, 10],
    draw: (ctx, x, base, variant) => drawIronLamp(ctx, x, base, variant),
  },
  {
    id: "autumn-maple",
    weights: [10, 16, 8, 12, 12],
    draw: (ctx, x, base, variant) => drawAutumnMaple(ctx, x, base, variant),
  },
  {
    id: "bagel-shop",
    weights: [11, 6, 10, 11, 10],
    draw: (ctx, x, base, variant) => drawBagelShop(ctx, x, base, variant),
  },
  {
    id: "bixi-rack",
    weights: [7, 9, 8, 10, 8],
    draw: (ctx, x, base) => drawBixi(ctx, x, base),
  },
  {
    id: "market-stall",
    weights: [8, 5, 13, 5, 7],
    draw: (ctx, x, base) => drawMarketStall(ctx, x, base),
  },
  {
    id: "stone-monument",
    weights: [10, 8, 4, 5, 7],
    draw: (ctx, x, base, variant) => drawStoneMonument(ctx, x, base, variant),
  },
  {
    id: "poutine-cart",
    weights: [7, 4, 10, 8, 7],
    draw: (ctx, x, base, variant) => drawPoutineCart(ctx, x, base, variant),
  },
  {
    id: "public-fountain",
    weights: [6, 9, 4, 6, 6],
    draw: (ctx, x, base) => drawFountain(ctx, x, base),
  },
  {
    id: "morris-column",
    weights: [10, 6, 5, 7, 7],
    draw: (ctx, x, base) => drawMorrisColumn(ctx, x, base),
  },
  {
    id: "flower-stand",
    weights: [6, 6, 11, 7, 7],
    draw: (ctx, x, base, variant) => drawFlowerStand(ctx, x, base, variant),
  },
  {
    id: "iron-bench",
    weights: [7, 10, 9, 8, 8],
    draw: (ctx, x, base) => drawIronBench(ctx, x, base),
  },
];
