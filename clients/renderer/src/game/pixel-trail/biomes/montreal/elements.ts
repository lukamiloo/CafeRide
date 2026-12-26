// Montreal roadside catalog. Street life (jazz saxophonist with drifting
// notes, pigeon flock, horse-drawn calèche, park squirrel, river ferry)
// receives `t` via `animTime(anim)`; t = 0 is the static rest pose for
// previews and reduced-motion riders.
import { animTime, drawPixelWord } from "../kit";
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

// ---- street life -----------------------------------------------------------

const JAZZ_PALETTES = [
  { coat: "#2f3a5c", lit: "#4a5a86", beret: "#b83a52", scarf: "#f6c85f" },
  { coat: "#7a3a52", lit: "#a25573", beret: "#22344d", scarf: "#f1e4cf" },
  { coat: "#3f6d5f", lit: "#5f9484", beret: "#d98a3d", scarf: "#ffe7a3" },
  { coat: "#5b3f7a", lit: "#7c5ca0", beret: "#f6c85f", scarf: "#e0705a" },
];

// Old Port jazz saxophonist (dynamic: sways and nods on the beat, fingers
// flutter on the keys and golden notes drift up from the bell and fade).
function drawJazzMusician(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = JAZZ_PALETTES[wrapMod(variant, JAZZ_PALETTES.length)];
  const gold = "#f6c85f";
  const goldLo = "#c9922f";
  const goldHi = "#ffe7a3";
  const skin = variant % 2 === 0 ? "#8a5a3c" : "#e0aa80";
  const sway = t > 0 ? Math.round(Math.sin(t * 3.2 + variant) * 1) : 0;
  const nod = t > 0 && Math.sin(t * 6.4 + variant) > 0.4 ? 1 : 0;
  const finger = t > 0 ? Math.round(Math.sin(t * 10.5) * 0.8) : 0;
  px(ctx, x - 13, base - 1, 28, 2, "rgba(22, 18, 30, 0.26)");
  // Open hat for coins on the pavement.
  px(ctx, x + 6, base - 3, 11, 3, "#3a2b2a");
  px(ctx, x + 8, base - 4, 7, 1, "#6b4a2f");
  px(ctx, x + 9, base - 4, 2, 1, "#f6c85f");
  px(ctx, x + 12, base - 4, 1, 1, "#ffe7a3");
  px(ctx, x + 15, base - 3, 1, 1, "#f6c85f");
  // Trousers + polished shoes.
  px(ctx, x - 5, base - 12, 4, 10, "#22344d");
  px(ctx, x, base - 12, 4, 10, "#2b405c");
  px(ctx, x - 6, base - 3, 6, 2, "#141a26");
  px(ctx, x, base - 3, 6, 2, "#141a26");
  // Long coat with lapel highlight and a bright scarf.
  px(ctx, x - 6, base - 25, 12, 14, pal.coat);
  px(ctx, x - 6, base - 25, 3, 14, pal.lit);
  px(ctx, x + 4, base - 25, 2, 14, "rgba(0,0,0,0.2)");
  px(ctx, x - 1, base - 24, 1, 12, "rgba(0,0,0,0.25)");
  px(ctx, x - 6, base - 25, 12, 2, pal.scarf);
  px(ctx, x - 3, base - 23, 2, 5, pal.scarf);
  // Head under a beret; cheeks puff on the long note.
  const puff = t > 0 && Math.sin(t * 1.6 + variant) > 0.55 ? 1 : 0;
  px(ctx, x - 4 + sway, base - 32 + nod, 8, 7, skin);
  px(ctx, x - 4 + sway, base - 32 + nod, 8, 1, "#c99a6a");
  px(ctx, x - 2 + sway, base - 30 + nod, 1, 1, "#141a26");
  px(ctx, x - 5 + sway, base - 35 + nod, 10, 3, pal.beret);
  px(ctx, x - 4 + sway, base - 36 + nod, 7, 1, pal.beret);
  px(ctx, x + 4 + sway, base - 36 + nod, 2, 1, pal.beret);
  px(ctx, x - 3 + sway, base - 35 + nod, 2, 1, pal.lit);
  if (puff) px(ctx, x + 4 + sway, base - 29 + nod, 2, 2, skin);
  // Saxophone: mouthpiece, neck, gold body, keys, bow and flared bell.
  px(ctx, x + 4 + sway, base - 29 + nod, 2, 2, "#22344d");
  line(ctx, x + 6 + sway, base - 28 + nod, x + 9, base - 26, gold, 2);
  px(ctx, x + 9, base - 26, 3, 11, gold);
  px(ctx, x + 9, base - 26, 1, 11, goldHi);
  px(ctx, x + 8, base - 17, 8, 4, gold);
  px(ctx, x + 8, base - 14, 8, 1, goldLo);
  px(ctx, x + 13, base - 27, 3, 12, gold);
  px(ctx, x + 13, base - 27, 1, 12, goldHi);
  px(ctx, x + 15, base - 27, 1, 12, goldLo);
  px(ctx, x + 11, base - 29, 7, 3, gold);
  px(ctx, x + 10, base - 31, 9, 2, gold);
  px(ctx, x + 10, base - 31, 9, 1, goldHi);
  px(ctx, x + 12, base - 30, 5, 1, "#3a2b22");
  // Key pearls flutter as the fingers play.
  for (let i = 0; i < 3; i++) {
    px(ctx, x + 10 + (i % 2 === 0 ? finger : -finger), base - 23 + i * 3, 1, 2, i === 1 ? "#fff7d6" : goldLo);
  }
  // Hands on the sax, left arm from the shoulder.
  px(ctx, x + 5, base - 25, 4, 3, pal.lit);
  px(ctx, x + 6, base - 24, 3, 3, skin);
  px(ctx, x + 8, base - 19, 3, 3, skin);
  // Notes rise from the bell, drift and fade in a steady loop.
  for (let i = 0; i < 3; i++) {
    const p = wrapMod(t * 0.32 + i / 3, 1);
    const nx = x + 19 + (t > 0 ? Math.round(Math.sin(t * 2 + i * 2.1) * 3) : 0) - i * 2;
    const ny = base - 32 - Math.round(p * 24);
    ctx.save();
    ctx.globalAlpha = Math.max(0, 0.95 - p * 0.75);
    const col = i % 2 === 0 ? gold : "#f1e4cf";
    px(ctx, nx, ny, 4, 2, col);
    px(ctx, nx + 3, ny - 5, 1, 6, col);
    px(ctx, nx + 4, ny - 5, 2, 1, col);
    if (i === 1) {
      px(ctx, nx + 8, ny - 9, 4, 2, col);
      px(ctx, nx + 11, ny - 14, 1, 6, col);
      px(ctx, nx + 12, ny - 14, 2, 1, col);
    }
    ctx.restore();
  }
}

// Square pigeon pecking at bagel crumbs (dynamic: pecking heads and an
// occasional fluttering take-off hop). t = 0 is a quiet feeding pose.
function drawMontrealPigeon(
  ctx: Ctx,
  px0: number,
  base: number,
  seed: number,
  t: number,
  faceRight: boolean,
): void {
  const dir = faceRight ? -1 : 1;
  const peck = t > 0 ? Math.max(0, Math.sin(t * 4.1 + seed * 1.9)) : 0;
  const hop = t > 0 && Math.sin(t * 2.3 + seed * 2.4) > 0.86 ? -1 : 0;
  const flutter = t > 0 && Math.sin(t * 5.8 + seed * 1.4) > 0.72;
  const y = base + hop;
  px(ctx, px0 - 1, y - 3, 1, 3, "#b0554a");
  px(ctx, px0 + 2, y - 3, 1, 3, "#b0554a");
  px(ctx, px0 - 2, y - 1, 2, 1, "#b0554a");
  px(ctx, px0 + 2, y - 1, 2, 1, "#b0554a");
  px(ctx, px0 - 4, y - 8, 9, 5, "#7a8aa0");
  px(ctx, px0 - 4, y - 8, 9, 1, "#a9b6c8");
  px(ctx, px0 - 3, y - 4, 7, 1, "#55647a");
  const tailX = dir > 0 ? px0 + 3 : px0 - 8;
  px(ctx, tailX, y - 7, 5, 2, "#55647a");
  px(ctx, dir > 0 ? tailX + 4 : tailX, y - 8, 2, 1, "#3a4658");
  if (flutter) {
    px(ctx, px0 + 1 * dir, y - 12, 6, 4, "#a9b6c8");
    px(ctx, px0 + 1 * dir, y - 13, 4, 2, "#e2e9f0");
  }
  const hx = px0 - 5 * dir - (dir > 0 ? 0 : 3);
  const hy = y - 9 + Math.round(peck * 5);
  px(ctx, hx, hy, 4, 4, "#4f5f74");
  px(ctx, hx + (dir > 0 ? 1 : 2), hy + 1, 2, 2, "#6b4a9a");
  px(ctx, hx - 2 * dir + (dir > 0 ? 0 : 1), hy + 1, 2, 1, "#e0a458");
  px(ctx, hx + (dir > 0 ? 1 : 2), hy + 1, 1, 1, "#f6c85f");
}

function drawPigeonFlock(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  px(ctx, x - 25, base - 1, 51, 2, "rgba(22, 18, 30, 0.2)");
  // Sesame bagel chunks scattered on the cobbles.
  for (const [cx, cy] of [
    [-14, -1],
    [-7, -2],
    [-1, -1],
    [7, -2],
    [14, -1],
    [18, -2],
  ] as const) {
    px(ctx, x + cx, base + cy, 2, 1, "#d9a05a");
    if ((cx + cy) % 3 === 0) px(ctx, x + cx, base + cy, 1, 1, "#f6e2b0");
  }
  const spots: readonly [number, number, boolean][] =
    variant === 2
      ? [
          [-18, 0.4, false],
          [-8, 1.5, true],
          [1, 2.6, false],
          [10, 3.4, true],
          [19, 4.8, false],
        ]
      : variant === 1
        ? [
            [-16, 0.6, false],
            [-3, 2.0, true],
            [9, 3.1, false],
            [18, 4.3, true],
          ]
        : [
            [-15, 0.3, false],
            [-4, 1.6, true],
            [7, 2.7, false],
            [16, 4.0, true],
          ];
  for (const [ox, seed, faceRight] of spots) {
    drawMontrealPigeon(ctx, x + ox, base - 1, seed + variant * 0.6, t, faceRight);
  }
}

const HORSE_PALETTES = [
  { coat: "#6b4226", dark: "#4a2c1a", hi: "#8f5c36", mane: "#2a1c14" },
  { coat: "#2a2630", dark: "#18151c", hi: "#4a4454", mane: "#0f0d12" },
  { coat: "#c2bcb2", dark: "#8f8a82", hi: "#e8e2d8", mane: "#6f6a64" },
  { coat: "#8a4a2a", dark: "#5e2f1a", hi: "#b56a42", mane: "#3a1f12" },
];

// Open spoked carriage wheel (crisp ring, rotating spokes, brass hub).
function drawCarriageWheel(
  ctx: Ctx,
  cx: number,
  cy: number,
  r: number,
  angle: number,
): void {
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 <= r * r && d2 > (r - 1.2) * (r - 1.2)) px(ctx, cx + dx, cy + dy, 1, 1, "#1d2128");
    }
  }
  for (let s = 0; s < 4; s++) {
    const a = angle + (s * Math.PI) / 4;
    for (let rr = 1; rr < r; rr++) {
      const sx = cx + Math.round(Math.cos(a) * rr);
      const sy = cy + Math.round(Math.sin(a) * rr);
      if (s % 2 === 0 || rr % 2 === 0) px(ctx, sx, sy, 1, 1, "#6b4a2f");
    }
  }
  px(ctx, cx - 1, cy - 1, 3, 3, "#f6c85f");
  px(ctx, cx, cy, 1, 1, "#8a5a1f");
}

// Horse-drawn calèche rolling through Old Montreal (dynamic: wheels turn,
// horse trots with alternating hooves, head nods and tail swishes; the driver
// sits up front; t = 0 holds a still, posed carriage).
function drawCaleche(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = HORSE_PALETTES[wrapMod(variant, HORSE_PALETTES.length)];
  const trot = t > 0 ? Math.sin(t * 5.4 + variant) : 0;
  const nod = t > 0 ? Math.round(Math.sin(t * 5.4 + 1.2 + variant) * 1.2) : 0;
  const swish = t > 0 ? Math.round(Math.sin(t * 3.2 + variant) * 2) : 0;
  px(ctx, x - 28, base - 1, 58, 2, "rgba(22, 18, 30, 0.26)");
  // Carriage shafts + reins linking horse and cab.
  px(ctx, x - 24, base - 19, 22, 2, "#2a1c14");
  line(ctx, x - 7, base - 24, x - 34, base - 31 + nod, "rgba(58, 43, 34, 0.8)", 1);
  // Far wheels first (shaded), then near wheels with rotating spokes.
  const spin = t * 5.4 + variant;
  drawCarriageWheel(ctx, x + 16, base - 11, 10, spin);
  drawCarriageWheel(ctx, x + 1, base - 9, 8, spin + 0.5);
  // Cab body, red cushion, folded cream hood and a brass rail.
  px(ctx, x - 8, base - 23, 27, 10, "#1d2128");
  px(ctx, x - 8, base - 23, 27, 2, "#3a4658");
  px(ctx, x - 6, base - 20, 17, 4, "#b83a52");
  px(ctx, x - 4, base - 20, 12, 1, "#d9576f");
  px(ctx, x + 17, base - 29, 9, 16, "#f1e4cf");
  px(ctx, x + 17, base - 29, 3, 16, "#fffaf0");
  px(ctx, x + 23, base - 29, 3, 16, "#cbb89d");
  px(ctx, x + 16, base - 30, 11, 2, "#d6c4a6");
  px(ctx, x + 17, base - 21, 9, 1, "#c7362f");
  px(ctx, x - 8, base - 14, 27, 1, "#c9922f");
  // Lantern on the cab corner (glows warmly on even variants).
  px(ctx, x + 25, base - 25, 3, 5, "#22344d");
  px(ctx, x + 26, base - 24, 1, 3, variant % 2 === 0 ? "#ffe7a3" : "#8a6a3a");
  // Driver in a dark coat + top hat on the front box.
  px(ctx, x - 11, base - 32, 8, 10, "#22344d");
  px(ctx, x - 11, base - 32, 2, 10, "#3a4f66");
  px(ctx, x - 8, base - 37, 5, 5, "#e8b58b");
  px(ctx, x - 9, base - 41, 7, 4, "#141a26");
  px(ctx, x - 11, base - 38, 11, 1, "#141a26");
  px(ctx, x - 4, base - 28, 3, 2, "#e8b58b");
  // Horse: barrel body with a bright back and shaded belly.
  const hx = x - 17;
  px(ctx, hx - 15, base - 23, 21, 9, pal.coat);
  px(ctx, hx - 14, base - 25, 19, 11, pal.coat);
  px(ctx, hx - 14, base - 25, 19, 2, pal.hi);
  px(ctx, hx - 12, base - 16, 16, 2, pal.dark);
  // Tail swishing at the rump.
  px(ctx, hx + 4, base - 24, 3, 5, pal.mane);
  px(ctx, hx + 5 + swish, base - 19, 2, 6, pal.mane);
  px(ctx, hx + 6 + swish, base - 14, 2, 3, pal.dark);
  // Four legs in a trot: diagonal pairs swing opposite ways.
  const swingA = Math.round(trot * 2);
  const swingB = -swingA;
  line(ctx, hx - 10, base - 16, hx - 11 + swingA, base - 1, pal.dark, 2);
  px(ctx, hx - 12 + swingA, base - 2, 4, 2, "#1d2128");
  line(ctx, hx - 6, base - 16, hx - 7 + swingB, base - 1, pal.coat, 2);
  px(ctx, hx - 8 + swingB, base - 2, 4, 2, "#1d2128");
  line(ctx, hx + 1, base - 16, hx + 2 + swingB, base - 1, pal.coat, 2);
  px(ctx, hx + 1 + swingB, base - 2, 4, 2, "#1d2128");
  line(ctx, hx + 4, base - 16, hx + 5 + swingA, base - 1, pal.dark, 2);
  px(ctx, hx + 4 + swingA, base - 2, 4, 2, "#1d2128");
  // Harness collar + saddle blanket.
  px(ctx, hx - 9, base - 25, 2, 10, "#c7362f");
  px(ctx, hx - 8, base - 24, 5, 2, "#f6c85f");
  // Neck and head with nodding motion, ear, eye, muzzle and bridle.
  line(ctx, hx - 12, base - 23, hx - 16, base - 33 + nod, pal.coat, 5);
  px(ctx, hx - 19, base - 36 + nod, 10, 7, pal.coat);
  px(ctx, hx - 19, base - 36 + nod, 10, 1, pal.hi);
  px(ctx, hx - 23, base - 32 + nod, 5, 4, pal.hi);
  px(ctx, hx - 23, base - 31 + nod, 2, 2, "#1d2128");
  px(ctx, hx - 14, base - 33 + nod, 1, 1, "#141a26");
  px(ctx, hx - 15, base - 32 + nod, 1, 1, "#ffffff");
  px(ctx, hx - 16, base - 40 + nod, 2, 4, pal.dark);
  px(ctx, hx - 19, base - 35 + nod, 2, 8, pal.mane);
  px(ctx, hx - 13, base - 37 + nod, 4, 3, pal.mane);
  px(ctx, hx - 22, base - 31 + nod, 4, 1, "#c7362f");
  // Little ribbon tuft on the bridle.
  px(ctx, hx - 16, base - 38 + nod, 2, 2, variant % 2 === 0 ? "#f6c85f" : "#d6493f");
}

const SQUIRREL_PALETTES = [
  { fur: "#8a8f99", dark: "#5f6570", hi: "#b8bec8", belly: "#e8e2d6" },
  { fur: "#a85a36", dark: "#7a3e24", hi: "#cc7a52", belly: "#f1dfc8" },
  { fur: "#26262c", dark: "#131318", hi: "#45454f", belly: "#3a3a42" },
  { fur: "#6f6a64", dark: "#4a4642", hi: "#969089", belly: "#d6cfc4" },
];

// Mount Royal park squirrel nibbling a bagel crumb (dynamic: bushy tail
// swishes, cheeks nibble, ear twitches; variant 2 is one of the famous black
// squirrels). t = 0 is a calm nibbling pose.
function drawMontrealSquirrel(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = SQUIRREL_PALETTES[wrapMod(variant, SQUIRREL_PALETTES.length)];
  const sway = t > 0 ? Math.round(Math.sin(t * 3.4 + variant) * 1.6) : 0;
  const flick = t > 0 && Math.sin(t * 2.1 + variant) > 0.7 ? -1 : 0;
  const nib = t > 0 && Math.sin(t * 9 + variant) > 0 ? 1 : 0;
  px(ctx, x - 9, base - 1, 21, 2, "rgba(22, 18, 30, 0.24)");
  // Bushy tail curling up behind the back (two-tone fur + pale tip).
  pixelCircle(ctx, x + 5, base - 6, 4, pal.fur);
  px(ctx, x + 5, base - 12, 5, 8, pal.fur);
  pixelCircle(ctx, x + 6 + Math.round(sway * 0.5), base - 14 + flick, 4, pal.fur);
  px(ctx, x + 5 + sway, base - 19 + flick, 4, 5, pal.fur);
  px(ctx, x + 6 + sway, base - 22 + flick, 3, 4, pal.fur);
  px(ctx, x + 7 + sway, base - 24 + flick, 2, 2, pal.hi);
  px(ctx, x + 4, base - 14, 2, 6, pal.hi);
  px(ctx, x + 8 + sway, base - 18 + flick, 1, 5, pal.dark);
  // Upright body with pale belly.
  px(ctx, x - 4, base - 12, 8, 11, pal.fur);
  px(ctx, x - 3, base - 10, 5, 8, pal.belly);
  px(ctx, x - 4, base - 12, 2, 10, pal.hi);
  // Haunches + feet planted on the ground.
  px(ctx, x - 5, base - 4, 5, 3, pal.fur);
  px(ctx, x - 5, base - 2, 7, 2, pal.dark);
  px(ctx, x + 2, base - 2, 4, 2, pal.dark);
  // Cheeks nibble a bagel crumb held in both paws.
  const hy = base - 18 + nib;
  px(ctx, x - 6, hy, 8, 6, pal.fur);
  px(ctx, x - 6, hy, 8, 1, pal.hi);
  px(ctx, x - 8, hy + 3, 3, 3, pal.belly);
  px(ctx, x - 8, hy + 3, 1, 1, "#2a1c14");
  px(ctx, x - 4, hy + 2, 2, 2, "#141a26");
  px(ctx, x - 4, hy + 2, 1, 1, "#ffffff");
  // Ears: one twitches on the beat.
  px(ctx, x - 5, hy - 3, 2, 4, pal.fur);
  px(ctx, x - 2, hy - 4 - (flick ? 1 : 0), 2, 5, pal.fur);
  px(ctx, x - 2, hy - 3, 1, 3, pal.belly);
  // Paws + crumb.
  px(ctx, x - 4, base - 10 + nib, 5, 3, pal.fur);
  px(ctx, x - 4, base - 9 + nib, 3, 3, "#d9a05a");
  px(ctx, x - 4, base - 9 + nib, 3, 1, "#f6e2b0");
  px(ctx, x - 3, base - 8 + nib, 1, 1, "#8a5a2f");
  // A second crumb at its feet.
  px(ctx, x + 5, base - 2, 2, 1, "#e0b06a");
}

// River shuttle ferry crossing the canal (dynamic: hull bobs, funnel puff
// rises, flag and wake slide; t = 0 rests at the quay).
function drawRiverFerry(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  px(ctx, x - 32, base - 4, 64, 4, "#2f5f86");
  px(ctx, x - 32, base - 4, 64, 1, "#6fa3c4");
  px(ctx, x - 32, base - 1, 64, 1, "#234a6a");
  const bob = t > 0 ? Math.round(Math.sin(t * 1.9 + variant * 1.2)) : 0;
  const y = base - 5 + bob;
  // Funnel smoke puffs loop upward and fade.
  for (let i = 0; i < 3; i++) {
    const p = wrapMod(t * 0.36 + i / 3 + variant * 0.09, 1);
    ctx.save();
    ctx.globalAlpha = 0.4 * (1 - p);
    px(ctx, x + 11 + Math.round(Math.sin(t * 1.7 + i * 2) * 2) + Math.round(p * 4), y - 22 - Math.round(p * 16), 3, 3, "#e8eef4");
    ctx.restore();
  }
  // Hull with navy belt and a red boot stripe.
  px(ctx, x - 25, y - 3, 50, 3, "#c7362f");
  px(ctx, x - 23, y - 9, 46, 6, "#f4f7fa");
  px(ctx, x - 25, y - 6, 50, 2, "#2d5f9a");
  px(ctx, x - 23, y - 9, 46, 1, "#ffffff");
  px(ctx, x - 26, y - 9, 4, 3, "#f4f7fa");
  px(ctx, x + 22, y - 9, 4, 3, "#d6dee6");
  // Cabin with lit windows and a blue roof.
  px(ctx, x - 13, y - 17, 28, 8, "#f4f7fa");
  px(ctx, x - 13, y - 17, 28, 1, "#d6dee6");
  for (let i = 0; i < 5; i++) {
    const wx = x - 11 + i * 5;
    px(ctx, wx, y - 15, 4, 4, "#2b405c");
    px(ctx, wx, y - 14, 4, 2, wrapMod(i + variant, 3) === 0 ? "#f6d38c" : "#4f7fa8");
  }
  px(ctx, x - 15, y - 19, 32, 2, "#2d5f9a");
  px(ctx, x - 15, y - 19, 32, 1, "#4a7fc0");
  // Funnel with a dark cap + mast with a fluttering flag.
  px(ctx, x + 8, y - 24, 5, 5, "#d6493f");
  px(ctx, x + 8, y - 25, 5, 2, "#1d2128");
  px(ctx, x - 10, y - 27, 1, 8, "#5b6a78");
  const flut = t > 0 ? Math.round(Math.sin(t * 5.4 + variant)) : 0;
  px(ctx, x - 9, y - 27, 5, 2, "#d6493f");
  px(ctx, x - 11, y - 26 + flut, 2, 2, "#d6493f");
  // Life ring on the cabin side.
  px(ctx, x - 18, y - 8, 4, 4, "#f6c85f");
  px(ctx, x - 17, y - 7, 2, 2, "#f4f7fa");
  // Wake dashes sliding out behind the ferry.
  for (let i = 0; i < 4; i++) {
    const gx = x - 29 + i * 16 + (t > 0 ? Math.round(Math.sin(t * 2.2 + i * 1.3) * 2) : 0);
    px(ctx, gx, base - 3, 6, 1, i % 2 === 0 ? "#a9d4e8" : "#7fb8d4");
  }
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
  // ---- street life (dynamic) ----
  {
    id: "jazz_musician",
    weights: [6, 5, 9, 8, 7],
    draw: (ctx, x, base, variant, anim) => drawJazzMusician(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "pigeon_flock",
    weights: [8, 7, 8, 9, 8],
    draw: (ctx, x, base, variant, anim) => drawPigeonFlock(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "caleche",
    weights: [4, 6, 5, 5, 6],
    draw: (ctx, x, base, variant, anim) => drawCaleche(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "squirrel",
    weights: [8, 9, 8, 10, 9],
    draw: (ctx, x, base, variant, anim) => drawMontrealSquirrel(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "river_ferry",
    weights: [6, 5, 4, 4, 3],
    draw: (ctx, x, base, variant, anim) => drawRiverFerry(ctx, x, base, variant, animTime(anim)),
  },
];
