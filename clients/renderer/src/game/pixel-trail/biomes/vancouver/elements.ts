// Vancouver seawall roadside catalog. Harbour life (surfacing orca, sea
// kayaker, harbour seal, taxiing floatplane) receives `t` via
// `animTime(anim)`; t = 0 is the static rest pose for previews/reduced motion.
import { animTime, drawPixelWord } from "../kit";
import { px, line, pixelCircle, wrapMod } from "../../pixel";
import type { Ctx, BiomeElement } from "../../types";

// ---- Roadside elements -----------------------------------------------------

function drawTotem(ctx: Ctx, x: number, base: number, _variant: number): void {
  const teal = "#3fb6c9";
  const tealLo = "#1f6f74";
  const red = "#e0564b";
  const redLo = "#a83a35";
  const gold = "#f0a23c";
  const goldLo = "#c67c26";
  const bone = "#f4ecd8";
  const ink = "#1b2430";
  // Plinth.
  px(ctx, x - 12, base - 4, 24, 4, "#7a6556");
  px(ctx, x - 12, base - 4, 24, 1, "#9a8472");
  // Lower figure: teal face with gold eyes and a toothy mouth.
  px(ctx, x - 8, base - 27, 16, 23, teal);
  px(ctx, x - 8, base - 27, 3, 23, tealLo);
  px(ctx, x + 6, base - 27, 2, 23, tealLo);
  px(ctx, x - 9, base - 28, 18, 4, red);
  px(ctx, x - 9, base - 28, 18, 1, "#f47a6b");
  px(ctx, x - 6, base - 22, 4, 4, gold);
  px(ctx, x + 2, base - 22, 4, 4, gold);
  px(ctx, x - 4, base - 20, 2, 2, ink);
  px(ctx, x + 4, base - 20, 2, 2, ink);
  px(ctx, x - 2, base - 21, 4, 7, gold);
  px(ctx, x - 2, base - 15, 4, 2, goldLo);
  px(ctx, x - 8, base - 13, 2, 3, red);
  px(ctx, x + 6, base - 13, 2, 3, red);
  px(ctx, x - 6, base - 12, 12, 3, ink);
  px(ctx, x - 5, base - 12, 2, 2, bone);
  px(ctx, x - 1, base - 12, 2, 2, bone);
  px(ctx, x + 3, base - 12, 2, 2, bone);
  // Divider band (gold with ink ticks).
  px(ctx, x - 10, base - 32, 20, 4, gold);
  px(ctx, x - 10, base - 32, 20, 1, "#ffc46b");
  for (let i = -8; i < 9; i += 5) px(ctx, x + i, base - 30, 2, 2, ink);
  // Middle figure: red face with bone eyes.
  px(ctx, x - 8, base - 48, 16, 16, red);
  px(ctx, x - 8, base - 48, 3, 16, redLo);
  px(ctx, x + 6, base - 48, 2, 16, redLo);
  px(ctx, x - 8, base - 46, 16, 2, teal);
  px(ctx, x - 6, base - 43, 5, 4, bone);
  px(ctx, x + 1, base - 43, 5, 4, bone);
  px(ctx, x - 4, base - 41, 2, 2, ink);
  px(ctx, x + 3, base - 41, 2, 2, ink);
  px(ctx, x - 2, base - 42, 4, 7, teal);
  px(ctx, x - 2, base - 37, 4, 2, tealLo);
  px(ctx, x - 8, base - 40, 2, 4, gold);
  px(ctx, x + 6, base - 40, 2, 4, gold);
  px(ctx, x - 5, base - 35, 10, 2, ink);
  px(ctx, x - 4, base - 35, 2, 2, bone);
  px(ctx, x, base - 35, 2, 2, bone);
  // Divider band (teal with bone teeth).
  px(ctx, x - 10, base - 52, 20, 4, teal);
  px(ctx, x - 10, base - 52, 20, 1, "#7fd8e4");
  for (let i = -8; i < 9; i += 5) px(ctx, x + i, base - 50, 2, 2, ink);
  // Thunderbird wings spread wide behind the top head.
  px(ctx, x - 20, base - 69, 15, 5, teal);
  px(ctx, x - 20, base - 69, 15, 1, "#7fd8e4");
  px(ctx, x - 20, base - 65, 15, 1, tealLo);
  px(ctx, x - 21, base - 67, 2, 6, red);
  px(ctx, x - 16, base - 64, 2, 2, tealLo);
  px(ctx, x - 12, base - 64, 2, 2, tealLo);
  px(ctx, x + 6, base - 69, 15, 5, teal);
  px(ctx, x + 6, base - 69, 15, 1, "#7fd8e4");
  px(ctx, x + 6, base - 65, 15, 1, tealLo);
  px(ctx, x + 20, base - 67, 2, 6, red);
  px(ctx, x + 11, base - 64, 2, 2, tealLo);
  px(ctx, x + 15, base - 64, 2, 2, tealLo);
  px(ctx, x - 19, base - 71, 4, 2, red);
  px(ctx, x + 16, base - 71, 4, 2, red);
  // Top head: crest, gold eyes and a hooked beak.
  px(ctx, x - 6, base - 72, 12, 20, teal);
  px(ctx, x - 6, base - 72, 3, 20, tealLo);
  px(ctx, x + 4, base - 72, 2, 20, tealLo);
  px(ctx, x - 5, base - 75, 10, 3, red);
  px(ctx, x - 5, base - 75, 10, 1, "#f47a6b");
  px(ctx, x - 6, base - 72, 12, 2, red);
  px(ctx, x - 5, base - 66, 4, 4, gold);
  px(ctx, x + 1, base - 66, 4, 4, gold);
  px(ctx, x - 3, base - 64, 2, 2, ink);
  px(ctx, x + 3, base - 64, 2, 2, ink);
  px(ctx, x + 5, base - 61, 8, 4, gold);
  px(ctx, x + 12, base - 62, 2, 2, goldLo);
  px(ctx, x + 6, base - 60, 7, 1, ink);
  px(ctx, x - 4, base - 56, 8, 2, ink);
  px(ctx, x - 3, base - 56, 2, 2, bone);
  px(ctx, x + 1, base - 56, 2, 2, bone);
  px(ctx, x - 6, base - 58, 2, 3, goldLo);
  px(ctx, x + 4, base - 58, 2, 3, goldLo);
}

function drawInukshuk(ctx: Ctx, x: number, base: number): void {
  // Foot stones.
  px(ctx, x - 15, base - 9, 13, 9, "#73818f");
  px(ctx, x - 15, base - 9, 13, 2, "#8f9dab");
  px(ctx, x - 15, base - 4, 13, 1, "#5f6e7e");
  px(ctx, x + 2, base - 10, 13, 10, "#7e8c9a");
  px(ctx, x + 2, base - 10, 13, 2, "#97a5b2");
  px(ctx, x + 2, base - 5, 13, 1, "#64727f");
  // Leg stones (overlapping the feet).
  px(ctx, x - 12, base - 16, 11, 8, "#8593a1");
  px(ctx, x - 12, base - 16, 11, 2, "#a1aeba");
  px(ctx, x + 1, base - 16, 12, 7, "#8f9dab");
  px(ctx, x + 1, base - 16, 12, 2, "#a9b6c2");
  // Torso.
  px(ctx, x - 8, base - 34, 16, 19, "#8b98a6");
  px(ctx, x - 8, base - 34, 5, 19, "#a3b0bc");
  px(ctx, x + 5, base - 34, 3, 19, "#74828f");
  px(ctx, x - 8, base - 17, 16, 2, "#5f6d7b");
  // Outstretched arms.
  px(ctx, x - 21, base - 29, 13, 6, "#7e8c9a");
  px(ctx, x - 21, base - 29, 13, 2, "#a1aeba");
  px(ctx, x + 8, base - 31, 13, 6, "#8f9dab");
  px(ctx, x + 8, base - 31, 13, 2, "#b0bcc8");
  // Shoulder slab + head stone.
  px(ctx, x - 11, base - 36, 22, 3, "#b0bcc8");
  px(ctx, x - 11, base - 34, 22, 1, "#687684");
  px(ctx, x - 5, base - 47, 10, 11, "#94a2af");
  px(ctx, x - 5, base - 47, 10, 3, "#bcc8d2");
  px(ctx, x + 3, base - 47, 2, 11, "#7a8896");
  // Grass tufts.
  px(ctx, x - 18, base - 2, 2, 2, "#4f8a6b");
  px(ctx, x + 17, base - 1, 2, 1, "#4f8a6b");
}

function drawSeawallLamp(ctx: Ctx, x: number, base: number, variant: number): void {
  // Base + slim dark-teal pole.
  px(ctx, x - 4, base - 4, 9, 4, "#16283a");
  px(ctx, x - 3, base - 9, 7, 5, "#22384d");
  px(ctx, x - 1, base - 47, 3, 39, "#22384d");
  px(ctx, x - 1, base - 47, 1, 39, "#3f5f78");
  px(ctx, x - 3, base - 37, 7, 2, "#1a2c3f");
  // Curved arm + globe lantern with a soft daytime halo.
  px(ctx, x + 1, base - 47, 9, 2, "#22384d");
  px(ctx, x + 8, base - 47, 2, 4, "#22384d");
  ctx.save();
  ctx.globalAlpha = 0.16;
  px(ctx, x + 4, base - 43, 17, 14, "#fff2c2");
  ctx.restore();
  px(ctx, x + 7, base - 44, 9, 2, "#16283a");
  px(ctx, x + 9, base - 42, 6, 1, "#fff4c9");
  px(ctx, x + 8, base - 41, 8, 5, "#fff4c9");
  px(ctx, x + 9, base - 36, 6, 1, "#fff4c9");
  px(ctx, x + 10, base - 40, 2, 3, "#fffbe6");
  px(ctx, x + 10, base - 35, 4, 2, "#16283a");
  // Wave-emblem banner on even variants.
  if (variant % 2 === 0) {
    px(ctx, x + 1, base - 35, 2, 2, "#16283a");
    px(ctx, x + 9, base - 35, 2, 2, "#16283a");
    px(ctx, x + 2, base - 34, 8, 13, "#1f7a8a");
    px(ctx, x + 2, base - 34, 8, 2, "#3fb6c9");
    px(ctx, x + 3, base - 29, 6, 2, "#f4f8fa");
    px(ctx, x + 4, base - 31, 2, 2, "#f4f8fa");
    px(ctx, x + 4, base - 26, 5, 1, "#f6c85f");
  }
}

function drawArbutus(ctx: Ctx, x: number, base: number, variant: number): void {
  const arbutus = variant % 2 === 0;
  const palettes = arbutus
    ? variant === 0
      ? ["#274d45", "#2f5a4c", "#3f7560", "#5a9478"]
      : ["#2f4a3f", "#3a5c4a", "#4f7a5f", "#6f9c7a"]
    : variant === 1
      ? ["#22543f", "#2f6b4f", "#46906a", "#6bb886"]
      : ["#4f5a2a", "#66742f", "#8a9e4f", "#a9b963"];
  const [deep, dark, mid, light] = palettes;
  // Gnarled reddish trunk + two limbs.
  const bark = arbutus ? "#8a5a45" : "#6b4a37";
  const barkHi = arbutus ? "#b07d62" : "#8a6243";
  px(ctx, x - 6, base - 3, 5, 3, "#4f372b");
  px(ctx, x + 2, base - 3, 5, 3, "#4f372b");
  px(ctx, x - 3, base - 28, 6, 28, bark);
  px(ctx, x - 3, base - 27, 2, 24, barkHi);
  px(ctx, x + 5, base - 30, 7, 3, bark);
  px(ctx, x + 9, base - 36, 3, 8, bark);
  px(ctx, x - 14, base - 30, 9, 3, bark);
  px(ctx, x - 15, base - 36, 3, 8, bark);
  px(ctx, x - 14, base - 36, 1, 6, barkHi);
  // Continuous crown built from overlapping circles.
  pixelCircle(ctx, x - 10, base - 34, 10, deep);
  pixelCircle(ctx, x + 10, base - 34, 10, deep);
  pixelCircle(ctx, x, base - 34, 11, dark);
  pixelCircle(ctx, x - 9, base - 40, 10, dark);
  pixelCircle(ctx, x + 9, base - 40, 10, dark);
  pixelCircle(ctx, x, base - 44, 13, mid);
  pixelCircle(ctx, x - 12, base - 44, 7, mid);
  pixelCircle(ctx, x + 12, base - 44, 7, mid);
  pixelCircle(ctx, x - 5, base - 52, 8, mid);
  pixelCircle(ctx, x + 6, base - 51, 8, mid);
  pixelCircle(ctx, x, base - 55, 8, light);
  pixelCircle(ctx, x - 8, base - 54, 5, light);
  pixelCircle(ctx, x + 7, base - 54, 4, light);
  // Fruit / blossom dots.
  px(ctx, x - 15, base - 42, 2, 2, "#f6c85f");
  px(ctx, x + 12, base - 46, 2, 2, "#f6c85f");
  px(ctx, x + 2, base - 58, 2, 2, "#fff0b8");
  px(ctx, x - 6, base - 46, 2, 2, light);
  px(ctx, x + 8, base - 38, 2, 2, light);
}

function drawCedar(ctx: Ctx, x: number, base: number, variant: number): void {
  const palettes = [
    ["#1f4f45", "#2a6152", "#3d7d66", "#5a9e82"],
    ["#234a3f", "#2f6350", "#427a5f", "#5c9474"],
  ];
  const [deep, dark, mid, light] = palettes[wrapMod(variant, 2)];
  // Tall straight trunk + root flare.
  px(ctx, x - 7, base - 4, 5, 4, "#4a3327");
  px(ctx, x + 2, base - 4, 5, 4, "#4a3327");
  px(ctx, x - 3, base - 32, 6, 32, "#6b4a3a");
  px(ctx, x - 3, base - 32, 2, 31, "#8a624b");
  px(ctx, x + 1, base - 32, 2, 31, "#54392c");
  // Drooping boughs: overlapping tiers so the crown has no air gaps.
  for (let i = 0; i < 7; i++) {
    const y = base - 68 + i * 6;
    const half = 3 + i * 2;
    px(ctx, x - half, y, half * 2 + 1, 8, i % 2 === 0 ? dark : deep);
    px(ctx, x - half, y, half * 2 + 1, 1, i % 2 === 0 ? mid : dark);
    px(ctx, x - half + 1, y + 1, Math.max(2, half - 2), 1, i % 3 === 0 ? mid : light);
    if (half > 6) {
      px(ctx, x - half, y + 7, 4, 2, i % 2 === 0 ? dark : deep);
      px(ctx, x + half - 3, y + 7, 4, 2, i % 2 === 0 ? dark : deep);
    }
  }
  // Spire tip + cones.
  px(ctx, x - 1, base - 72, 3, 5, mid);
  px(ctx, x, base - 75, 1, 4, mid);
  px(ctx, x + 9, base - 44, 2, 3, "#b5773a");
  px(ctx, x - 11, base - 32, 2, 3, "#b5773a");
}

function drawCoffeeCart(ctx: Ctx, x: number, base: number, variant: number): void {
  const teal = variant % 2 === 0;
  const awning = teal ? "#3fb6c9" : "#e0564b";
  const trim = teal ? "#1f6b55" : "#2f5f8f";
  // Wheels + push handle.
  pixelCircle(ctx, x - 12, base - 5, 5, "#1c2735");
  pixelCircle(ctx, x - 12, base - 5, 3, "#9fb0c2");
  px(ctx, x - 13, base - 6, 2, 2, "#1c2735");
  pixelCircle(ctx, x + 14, base - 4, 4, "#1c2735");
  pixelCircle(ctx, x + 14, base - 4, 2, "#9fb0c2");
  px(ctx, x + 20, base - 18, 5, 2, "#1c2735");
  px(ctx, x + 23, base - 18, 2, 10, "#1c2735");
  // Cart body with stripe + counter top.
  px(ctx, x - 20, base - 22, 40, 16, "#efe7d6");
  px(ctx, x - 20, base - 22, 3, 16, "#d9cfba");
  px(ctx, x + 16, base - 22, 4, 16, "#d9cfba");
  px(ctx, x - 20, base - 14, 40, 4, awning);
  px(ctx, x - 8, base - 12, 16, 1, "#f8f4ea");
  px(ctx, x - 22, base - 25, 44, 3, "#b07a4d");
  px(ctx, x - 22, base - 25, 44, 1, "#d6a171");
  // Cups + little espresso machine + tip jar on the counter.
  px(ctx, x - 16, base - 30, 6, 5, "#f8f4ea");
  px(ctx, x - 16, base - 28, 6, 2, trim);
  px(ctx, x - 8, base - 31, 8, 6, "#9aa8b6");
  px(ctx, x - 7, base - 30, 6, 2, "#f6c85f");
  px(ctx, x + 6, base - 29, 5, 4, "#f8f4ea");
  px(ctx, x + 6, base - 27, 5, 2, awning);
  // Umbrella pole + striped canopy.
  px(ctx, x - 2, base - 48, 2, 24, "#5b4030");
  px(ctx, x - 20, base - 52, 40, 5, awning);
  px(ctx, x - 15, base - 55, 30, 3, awning);
  px(ctx, x - 8, base - 57, 16, 2, awning);
  for (let i = -18; i < 20; i += 10) {
    px(ctx, x + i, base - 52, 5, 5, "#f6f1e6");
    px(ctx, x + i + 3, base - 55, 4, 3, "#f6f1e6");
  }
  px(ctx, x - 1, base - 59, 4, 2, "#f6c85f");
  // Hanging "COFFEE" valance board.
  px(ctx, x - 20, base - 47, 40, 10, "#1d3346");
  px(ctx, x - 20, base - 47, 40, 1, "#3b5a70");
  drawPixelWord(ctx, "COFFEE", x, base - 45, 1, "#f7faf5");
  px(ctx, x - 20, base - 38, 40, 1, trim);
  // Steam curls.
  px(ctx, x - 13, base - 36, 2, 3, "rgba(250,246,238,0.45)");
  px(ctx, x - 11, base - 40, 2, 4, "rgba(250,246,238,0.3)");
}

function drawBenchRack(ctx: Ctx, x: number, base: number, variant: number): void {
  // Seawall bench: cedar slats + dark steel frame (left).
  px(ctx, x - 22, base - 20, 25, 2, "#a5794f");
  px(ctx, x - 22, base - 17, 25, 2, "#8a6243");
  px(ctx, x - 24, base - 11, 28, 2, "#b98a56");
  px(ctx, x - 24, base - 11, 28, 1, "#d6a86e");
  px(ctx, x - 22, base - 9, 2, 9, "#1c2b3c");
  px(ctx, x - 4, base - 9, 2, 9, "#1c2b3c");
  px(ctx, x - 22, base - 15, 2, 4, "#1c2b3c");
  px(ctx, x - 22, base - 14, 6, 2, "#1c2b3c");
  px(ctx, x - 1, base - 15, 2, 4, "#1c2b3c");
  px(ctx, x - 7, base - 14, 6, 2, "#1c2b3c");
  // Bike rack hoops (right).
  px(ctx, x + 2, base - 14, 21, 2, "#8b98a8");
  px(ctx, x + 2, base - 14, 21, 1, "#c6d1dd");
  px(ctx, x + 2, base - 12, 2, 12, "#8b98a8");
  px(ctx, x + 2, base - 12, 1, 12, "#b5c2d0");
  px(ctx, x + 21, base - 12, 2, 12, "#8b98a8");
  px(ctx, x + 15, base - 12, 2, 12, "#8b98a8");
  // Parked bicycle leaning on the hoops.
  const frame = variant % 2 === 0 ? "#1f6b55" : "#e0564b";
  pixelCircle(ctx, x + 7, base - 5, 5, "#19222e");
  pixelCircle(ctx, x + 7, base - 5, 3, "#8fa0b3");
  px(ctx, x + 6, base - 6, 2, 2, "#19222e");
  pixelCircle(ctx, x + 18, base - 5, 5, "#19222e");
  pixelCircle(ctx, x + 18, base - 5, 3, "#8fa0b3");
  px(ctx, x + 17, base - 6, 2, 2, "#19222e");
  line(ctx, x + 7, base - 5, x + 11, base - 14, frame, 2);
  line(ctx, x + 11, base - 14, x + 18, base - 14, frame, 2);
  line(ctx, x + 18, base - 14, x + 18, base - 5, frame, 2);
  line(ctx, x + 11, base - 14, x + 14, base - 5, frame, 2);
  line(ctx, x + 14, base - 5, x + 7, base - 5, frame, 1);
  px(ctx, x + 9, base - 17, 6, 2, "#22303f");
  px(ctx, x + 17, base - 18, 6, 2, "#22303f");
  px(ctx, x + 17, base - 17, 2, 4, "#22303f");
}

function drawKayakRack(ctx: Ctx, x: number, base: number, variant: number): void {
  const sets = [
    ["#f0a23c", "#3fb6c9", "#e0564b"],
    ["#e0564b", "#f6c85f", "#3fb6c9"],
    ["#3fb6c9", "#e0564b", "#f0a23c"],
    ["#8f6fd1", "#f0a23c", "#3fb6c9"],
  ];
  const [top, mid, lean] = sets[wrapMod(variant, 4)];
  // Rack posts + rails.
  px(ctx, x - 21, base - 42, 4, 42, "#54677a");
  px(ctx, x - 21, base - 42, 1, 42, "#7f93a6");
  px(ctx, x + 17, base - 42, 4, 42, "#54677a");
  px(ctx, x + 17, base - 42, 1, 42, "#7f93a6");
  px(ctx, x - 20, base - 42, 40, 2, "#7f93a6");
  px(ctx, x - 22, base - 28, 44, 2, "#6c8194");
  px(ctx, x - 22, base - 14, 44, 2, "#6c8194");
  px(ctx, x - 27, base - 3, 9, 3, "#3f5062");
  px(ctx, x + 18, base - 3, 9, 3, "#3f5062");
  // Top kayak resting on the top rail.
  px(ctx, x - 17, base - 47, 33, 5, top);
  px(ctx, x - 20, base - 46, 3, 3, top);
  px(ctx, x + 16, base - 46, 3, 3, top);
  px(ctx, x - 15, base - 47, 29, 1, "rgba(255,255,255,0.4)");
  px(ctx, x - 15, base - 43, 29, 1, "rgba(0,0,0,0.25)");
  px(ctx, x - 6, base - 46, 11, 3, "#26384a");
  px(ctx, x - 1, base - 46, 2, 4, "#f4f8fa");
  // Middle kayak resting on the middle rail.
  px(ctx, x - 19, base - 33, 37, 5, mid);
  px(ctx, x - 22, base - 32, 3, 3, mid);
  px(ctx, x + 18, base - 32, 3, 3, mid);
  px(ctx, x - 17, base - 33, 33, 1, "rgba(255,255,255,0.4)");
  px(ctx, x - 17, base - 29, 33, 1, "rgba(0,0,0,0.25)");
  px(ctx, x - 5, base - 32, 11, 3, "#26384a");
  px(ctx, x, base - 32, 2, 4, "#f4f8fa");
  // Leaning kayak propped upright against the rack + paddle.
  px(ctx, x - 8, base - 31, 7, 31, lean);
  px(ctx, x - 7, base - 34, 5, 4, lean);
  px(ctx, x - 8, base - 30, 2, 28, "rgba(255,255,255,0.35)");
  px(ctx, x - 6, base - 23, 3, 7, "#26384a");
  line(ctx, x + 3, base - 27, x + 8, base - 2, "#d6b98c", 1);
  px(ctx, x + 1, base - 29, 5, 3, "#d6b98c");
  px(ctx, x + 6, base - 3, 4, 2, "#d6b98c");
}

function drawVancouverSign(ctx: Ctx, x: number, base: number): void {
  // Two sturdy posts + stone feet (the sign only appears once at the start).
  px(ctx, x - 22, base - 24, 4, 24, "#5b4030");
  px(ctx, x - 22, base - 24, 1, 24, "#7d5a43");
  px(ctx, x + 18, base - 24, 4, 24, "#5b4030");
  px(ctx, x + 18, base - 24, 1, 24, "#7d5a43");
  px(ctx, x - 24, base - 3, 8, 3, "#3f2d22");
  px(ctx, x + 16, base - 3, 8, 3, "#3f2d22");
  // Wooden frame + coastal deep-teal field.
  px(ctx, x - 32, base - 47, 64, 26, "#5b4030");
  px(ctx, x - 32, base - 47, 64, 1, "#8a6549");
  px(ctx, x - 31, base - 46, 62, 1, "#f1e4cf");
  px(ctx, x - 30, base - 45, 60, 21, "#1d5563");
  px(ctx, x - 30, base - 25, 60, 1, "#f1e4cf");
  px(ctx, x - 30, base - 44, 60, 2, "#2f7a8a");
  // Snow-capped mountain crest above the board.
  px(ctx, x - 12, base - 50, 24, 3, "#5b4030");
  px(ctx, x - 9, base - 52, 18, 2, "#5b4030");
  px(ctx, x - 5, base - 58, 10, 6, "#2f5d7a");
  px(ctx, x - 3, base - 58, 6, 2, "#f1e4cf");
  px(ctx, x - 5, base - 54, 10, 2, "#3f7a9a");
  px(ctx, x - 1, base - 55, 2, 2, "#f1e4cf");
  // Lettering: VANCOUVER (the city name shows only at the start).
  drawPixelWord(ctx, "VANCOUVER", x, base - 37, 1, "#f7faf5", "#12313a");
  // Little wave + sun emblems flanking the name.
  px(ctx, x - 28, base - 36, 5, 1, "#5fc4d4");
  px(ctx, x - 27, base - 33, 4, 1, "#3f8f8a");
  px(ctx, x - 28, base - 30, 5, 1, "#3f8f8a");
  px(ctx, x + 24, base - 38, 4, 4, "#f6c85f");
  px(ctx, x + 25, base - 39, 2, 1, "#ffe7a3");
  px(ctx, x + 24, base - 33, 4, 1, "#5fc4d4");
  px(ctx, x + 25, base - 30, 3, 1, "#3f8f8a");
  // Bolt heads.
  px(ctx, x - 21, base - 44, 1, 1, "#d6b98c");
  px(ctx, x + 20, base - 44, 1, 1, "#d6b98c");
}

function drawDriftwood(ctx: Ctx, x: number, base: number, variant: number): void {
  const flip = variant % 2 === 1;
  // Main bleached log, thicker at the left root end.
  px(ctx, x - 22, base - 10, 44, 2, "#d8cab2");
  px(ctx, x - 23, base - 8, 46, 5, "#b9a98f");
  px(ctx, x - 22, base - 4, 42, 2, "#8f7f69");
  px(ctx, x - 24, base - 12, 5, 10, "#a5947b");
  px(ctx, x - 24, base - 12, 2, 10, "#cfc0a6");
  px(ctx, x + 20, base - 9, 4, 4, "#c9ba9f");
  // Grain + knots.
  px(ctx, x - 12, base - 7, 10, 1, "#a3927a");
  px(ctx, x + 2, base - 8, 12, 1, "#a3927a");
  px(ctx, x - 6, base - 6, 3, 2, "#7e6e5a");
  px(ctx, x + 8, base - 5, 2, 1, "#7e6e5a");
  // Broken branch stub.
  if (!flip) {
    px(ctx, x + 8, base - 17, 4, 8, "#c2b297");
    px(ctx, x + 8, base - 17, 1, 8, "#e2d6c0");
    px(ctx, x + 12, base - 15, 3, 3, "#c2b297");
    px(ctx, x + 10, base - 18, 2, 2, "#a5947b");
  } else {
    px(ctx, x - 12, base - 16, 4, 7, "#c2b297");
    px(ctx, x - 12, base - 16, 1, 7, "#e2d6c0");
    px(ctx, x - 15, base - 14, 3, 3, "#c2b297");
  }
  // Sand, shells and pebbles at the foot.
  px(ctx, x - 20, base - 1, 12, 1, "#d9c9a8");
  px(ctx, x + 6, base - 1, 14, 1, "#d9c9a8");
  px(ctx, x + 13, base - 2, 2, 1, "#f4ede0");
  px(ctx, x - 15, base - 2, 2, 1, "#e8dcc8");
}

function drawPicnicTable(ctx: Ctx, x: number, base: number, variant: number): void {
  const wood = variant % 2 === 0 ? "#b0895c" : "#a5794f";
  const woodLo = variant % 2 === 0 ? "#86633f" : "#7a563b";
  const cloth = variant % 2 === 0 ? "#3fb6c9" : "#e0564b";
  // Trestle legs + benches.
  line(ctx, x - 11, base - 12, x - 1, base - 2, woodLo, 2);
  line(ctx, x + 9, base - 12, x - 1, base - 2, woodLo, 2);
  px(ctx, x - 20, base - 8, 2, 8, woodLo);
  px(ctx, x + 18, base - 8, 2, 8, woodLo);
  px(ctx, x - 23, base - 10, 13, 2, wood);
  px(ctx, x + 10, base - 10, 13, 2, wood);
  px(ctx, x - 23, base - 10, 13, 1, "#d6a86e");
  px(ctx, x + 10, base - 10, 13, 1, "#d6a86e");
  // Table top.
  px(ctx, x - 17, base - 15, 34, 3, wood);
  px(ctx, x - 17, base - 15, 34, 1, "#d6a86e");
  px(ctx, x - 17, base - 13, 34, 1, woodLo);
  // Picnic basket + two cups on the table.
  px(ctx, x - 11, base - 20, 7, 5, "#d6a86e");
  px(ctx, x - 11, base - 19, 7, 1, "#8a6243");
  px(ctx, x - 9, base - 21, 3, 1, "#8a6243");
  px(ctx, x + 3, base - 20, 5, 5, "#f4f8fa");
  px(ctx, x + 3, base - 19, 5, 2, cloth);
  // Striped parasol rising from the table centre.
  px(ctx, x, base - 44, 2, 30, "#e6dcc8");
  px(ctx, x - 20, base - 48, 42, 5, cloth);
  px(ctx, x - 16, base - 51, 34, 3, cloth);
  px(ctx, x - 10, base - 53, 22, 2, cloth);
  for (let i = -18; i < 20; i += 10) {
    px(ctx, x + i, base - 48, 5, 5, "#f6f1e6");
    px(ctx, x + i + 3, base - 51, 4, 3, "#f6f1e6");
  }
  px(ctx, x - 1, base - 56, 4, 3, "#f6c85f");
  px(ctx, x - 20, base - 43, 42, 1, "rgba(20,30,44,0.3)");
}

function drawSailTrailer(ctx: Ctx, x: number, base: number, variant: number): void {
  const trim = variant % 2 === 0 ? "#3fb6c9" : "#e0564b";
  // Trailer wheels + frame.
  pixelCircle(ctx, x - 8, base - 5, 5, "#1c2735");
  pixelCircle(ctx, x - 8, base - 5, 3, "#8fa0b3");
  px(ctx, x - 9, base - 6, 2, 2, "#1c2735");
  pixelCircle(ctx, x + 8, base - 5, 5, "#1c2735");
  pixelCircle(ctx, x + 8, base - 5, 3, "#8fa0b3");
  px(ctx, x + 7, base - 6, 2, 2, "#1c2735");
  px(ctx, x - 18, base - 12, 34, 2, "#54677a");
  px(ctx, x - 18, base - 12, 34, 1, "#8296a8");
  px(ctx, x - 20, base - 10, 2, 5, "#54677a");
  px(ctx, x + 14, base - 9, 6, 2, "#54677a");
  px(ctx, x - 13, base - 17, 26, 3, "#6c8194");
  // Hull with bright stripe + keel.
  px(ctx, x - 17, base - 26, 36, 4, "#f1f4f6");
  px(ctx, x - 20, base - 28, 4, 4, "#f1f4f6");
  px(ctx, x + 17, base - 25, 3, 3, "#dbe4ea");
  px(ctx, x - 17, base - 22, 36, 3, "#f1f4f6");
  px(ctx, x - 15, base - 23, 32, 2, trim);
  px(ctx, x - 13, base - 19, 28, 2, "#c3cfd8");
  px(ctx, x - 9, base - 17, 20, 1, "#9fb0bd");
  // Cabin.
  px(ctx, x - 7, base - 31, 16, 5, "#e3ebf0");
  px(ctx, x - 5, base - 29, 5, 2, "#2f5f8f");
  px(ctx, x + 2, base - 29, 5, 2, "#2f5f8f");
  // Boom, mast, sails (stepped triangles), then mast highlight + pennant.
  px(ctx, x - 7, base - 34, 22, 2, "#c3cfd8");
  for (let r = 0; r < 21; r++) {
    const w = Math.round((r + 1) * 0.68);
    px(ctx, x + 1, base - 54 + r, w, 1, r % 4 === 0 ? "#e3edf4" : "#f7fafc");
    if (r > 6) px(ctx, x + 1, base - 54 + r, 1, 1, "#cfdbe5");
  }
  for (let r = 0; r < 17; r++) {
    const w = Math.round((r + 1) * 0.5);
    px(ctx, x - 1 - w, base - 50 + r, w, 1, r % 4 === 0 ? "#d6e2ec" : "#eaf1f6");
  }
  px(ctx, x - 1, base - 56, 2, 32, "#e8eef3");
  px(ctx, x - 1, base - 56, 1, 32, "#b9c8d4");
  px(ctx, x + 1, base - 58, 6, 3, trim);
  px(ctx, x + 1, base - 55, 4, 1, trim);
}

// ---- harbour life ----------------------------------------------------------

// Orca back surfacing in a patch of Salish Sea (dynamic: the back rises and
// sinks, the blowhole spouts at the crest, tail flukes lift on their own
// phase and ripples slide across the water). t = 0 shows a surfaced back.
function drawOrcaBack(
  ctx: Ctx,
  ox: number,
  base: number,
  seed: number,
  t: number,
  scale: number,
): void {
  const surf = t > 0 ? (Math.sin(t * 1.3 + seed) + 1) / 2 : 0.62;
  const big = scale >= 0.9;
  const h = Math.round((2 + surf * 5) * scale);
  const hw = Math.round(15 * scale);
  const topY = base - 5 - h;
  // Black back with a slate sheen on top and a white saddle patch.
  px(ctx, ox - hw, topY, hw * 2, 2, "#16212e");
  px(ctx, ox - hw + 2, topY + 2, hw * 2 - 4, 3, "#16212e");
  px(ctx, ox - hw + 1, topY, Math.max(2, Math.round(hw * 0.55)), 1, "#32435a");
  px(ctx, ox + Math.round(hw * 0.22), topY + 2, Math.max(3, Math.round(6 * scale)), 2, "#dfe8f0");
  // Tall dorsal fin (slightly swept back).
  const finH = Math.round(10 * scale);
  for (let i = 0; i < finH; i++) {
    const wide = i < finH * 0.45;
    const fx = ox - (wide ? 2 : 1) + Math.round(i * 0.22);
    px(ctx, fx, topY - i, wide ? 4 : 2, 1, "#16212e");
    if (i === 1) px(ctx, fx, topY - i, wide ? 4 : 2, 1, "#32435a");
  }
  // Blowhole spray at the top of the surfacing arc.
  if (t > 0 && surf > 0.74) {
    const sx = ox - Math.round(3 * scale);
    px(ctx, sx, topY - 2, 2, 4, "#cfe8f2");
    px(ctx, sx - 2, topY - 5, 2, 3, "#e8f4fa");
    px(ctx, sx + 2, topY - 6, 2, 3, "#e8f4fa");
    px(ctx, sx + 5, topY - 3, 2, 2, "#cfe8f2");
    px(ctx, sx, topY - 7, 1, 2, "#ffffff");
  }
  // Tail fluke lifts behind the back on its own beat.
  const fluke = t > 0 ? Math.sin(t * 1.3 + seed + 2.1) : 0.95;
  if (fluke > 0.35) {
    const fx = ox + hw - 1;
    px(ctx, fx, topY - 1, 3, 3, "#16212e");
    px(ctx, fx - 2, topY - 4, 8, 2, "#16212e");
    px(ctx, fx + 1, topY - 5, 2, 1, "#16212e");
    px(ctx, fx + 5, topY - 3, 2, 1, "#16212e");
    px(ctx, fx, topY - 4, 3, 1, "#32435a");
  }
  if (big && t > 0 && surf > 0.84) {
    // A few sparkles on the spout.
    px(ctx, ox - 6, topY - 9, 1, 1, "#ffffff");
    px(ctx, ox - 8, topY - 6, 1, 1, "#cfe8f2");
    px(ctx, ox + 5, topY - 7, 1, 1, "#ffffff");
  }
}

function drawOrca(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  // Water band anchored on the seawall verge.
  px(ctx, x - 31, base - 5, 62, 5, "#1f7199");
  px(ctx, x - 31, base - 5, 62, 1, "#6fb8cc");
  px(ctx, x - 31, base - 4, 62, 1, "rgba(154,221,232,0.32)");
  px(ctx, x - 31, base - 1, 62, 1, "#195f85");
  // Ripples sliding out from the surfacing whale.
  for (let i = 0; i < 4; i++) {
    const rx = x - 27 + i * 15 + (t > 0 ? Math.round(Math.sin(t * 1.7 + i * 1.3) * 2) : 0);
    px(ctx, rx, base - 4 + (i % 2), 6, 1, i % 2 === 0 ? "#9ad2e8" : "#5fc4d4");
  }
  // A calf surfaces beside the cow on variants 1 and 3.
  if (variant % 2 === 1) {
    drawOrcaBack(ctx, x + 21, base, 2.6 + variant * 0.5, t + 0.7, 0.55);
  }
  drawOrcaBack(ctx, x - (variant % 2 === 1 ? 6 : 0), base, 0.6 + variant * 0.8, t, 1);
  // White belly flash at the waterline.
  px(ctx, x - 12, base - 6, 10, 1, "#dfe8f0");
  px(ctx, x + 4, base - 6, 6, 1, "#dfe8f0");
}

const KAYAK_PALETTES = [
  { hull: "#f6c85f", hi: "#ffe7a3", vest: "#e0564b" },
  { hull: "#e0564b", hi: "#f47a6b", vest: "#f1e4cf" },
  { hull: "#3fb6c9", hi: "#7fd8e4", vest: "#f6c85f" },
  { hull: "#7c5cff", hi: "#a894ff", vest: "#4fd1c5" },
];

// Sea kayaker paddling in place (dynamic: paddle sweeps side to side, hull
// bobs and wake ripples slide past; t = 0 is a neutral mid-stroke pose).
function drawSeaKayaker(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = KAYAK_PALETTES[wrapMod(variant, KAYAK_PALETTES.length)];
  px(ctx, x - 25, base - 5, 50, 5, "#1f7199");
  px(ctx, x - 25, base - 5, 50, 1, "#6fb8cc");
  px(ctx, x - 25, base - 1, 50, 1, "#195f85");
  const bob = t > 0 ? Math.round(Math.sin(t * 1.8 + variant * 1.1)) : 0;
  const y = base - 6 + bob;
  // Kayak hull: long slim deck with upturned bow + stern.
  px(ctx, x - 17, y - 1, 34, 3, pal.hull);
  px(ctx, x - 20, y - 2, 5, 2, pal.hull);
  px(ctx, x + 16, y - 2, 5, 2, pal.hull);
  px(ctx, x - 14, y - 1, 28, 1, pal.hi);
  px(ctx, x - 20, y - 2, 2, 1, pal.hi);
  px(ctx, x - 5, y - 1, 11, 2, "#22344d");
  px(ctx, x - 4, y, 9, 1, "#4a6a86");
  // Paddler: life vest with stripes, arms, head with cap.
  px(ctx, x - 3, y - 10, 7, 9, pal.vest);
  px(ctx, x - 3, y - 10, 2, 9, "#f6c85f");
  px(ctx, x - 2, y - 8, 2, 2, "#22344d");
  px(ctx, x - 2, y - 5, 2, 2, "#22344d");
  px(ctx, x - 2, y - 16, 6, 6, "#e8b58b");
  px(ctx, x - 2, y - 16, 6, 1, "#c99a6a");
  px(ctx, x - 3, y - 19, 8, 3, "#22344d");
  px(ctx, x - 6, y - 16, 5, 1, "#22344d");
  px(ctx, x, y - 14, 1, 1, "#22344d");
  // Paddle: rocks around the chest pivot; blades are pale cedar.
  const swing = 0.32 + (t > 0 ? Math.sin(t * 4.2 + variant) * 0.55 : variant * 0.14);
  const dx = Math.cos(swing);
  const dy = Math.sin(swing) * 0.55;
  const py = y - 12;
  const ax0 = x - dx * 14;
  const ay0 = py - dy * 14;
  const ax1 = x + dx * 14;
  const ay1 = py + dy * 14;
  line(ctx, ax0, ay0, ax1, ay1, "#3a2b22", 2);
  line(ctx, ax0, ay0, x, py, "#8a6243", 1);
  px(ctx, ax0 - 2, ay0 - 2, 5, 4, "#f1e4cf");
  px(ctx, ax0 - 2, ay0 - 2, 5, 1, "#ffffff");
  px(ctx, ax1 - 2, ay1 - 2, 5, 4, "#f1e4cf");
  px(ctx, ax1 - 2, ay1 - 2, 5, 1, "#ffffff");
  // Hands on the shaft.
  px(ctx, x - 7, py - 2, 3, 3, "#e8b58b");
  px(ctx, x + 4, py - 1, 3, 3, "#e8b58b");
  // Wake dashes.
  for (let i = 0; i < 3; i++) {
    const gx = x - 22 + i * 16 + (t > 0 ? Math.round(Math.sin(t * 2.1 + i * 1.4) * 2) : 0);
    px(ctx, gx, base - 4, 5, 1, i % 2 === 0 ? "#9ad2e8" : "#5fc4d4");
  }
}

const SEAL_PALETTES = [
  { body: "#9aa4b4", dark: "#6f7b8c", hi: "#c2ccd8" },
  { body: "#7f8a9a", dark: "#5d6878", hi: "#a8b3c2" },
  { body: "#a8b0ba", dark: "#7a8494", hi: "#d0d7e0" },
  { body: "#cfc3ae", dark: "#9a8f7c", hi: "#e8dfcf" },
];

// Harbour seal hauled out on a rock (dynamic: head bobs to watch the seawall,
// rear flippers lift and wave, whiskers twitch; t = 0 is a restful pose).
function drawHarborSeal(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const pal = SEAL_PALETTES[wrapMod(variant, SEAL_PALETTES.length)];
  px(ctx, x - 16, base - 1, 34, 2, "rgba(20, 30, 42, 0.26)");
  // Barnacled rock with a sunlit crown and shaded base.
  px(ctx, x - 15, base - 8, 30, 8, "#5f6878");
  px(ctx, x - 12, base - 10, 22, 2, "#8b93a3");
  px(ctx, x - 8, base - 12, 13, 2, "#a4adbb");
  px(ctx, x + 9, base - 6, 6, 6, "#4a5364");
  px(ctx, x - 15, base - 6, 3, 6, "#707a8a");
  px(ctx, x - 4, base - 9, 2, 1, "#cfd8e4");
  px(ctx, x + 4, base - 8, 1, 1, "#cfd8e4");
  px(ctx, x - 11, base - 4, 2, 1, "#4a5364");
  // Seal body: plump grey torpedo with a gleam on the back.
  px(ctx, x - 10, base - 18, 20, 7, pal.body);
  px(ctx, x - 8, base - 20, 17, 9, pal.body);
  px(ctx, x - 6, base - 20, 14, 2, pal.hi);
  px(ctx, x - 5, base - 12, 14, 2, pal.dark);
  for (const [sx, sy] of [[-3, -16], [2, -18], [5, -14], [-1, -13]]) {
    px(ctx, x + sx, base + sy, 1, 1, pal.dark);
  }
  // Front flipper resting on the rock.
  px(ctx, x - 10, base - 13, 5, 2, pal.dark);
  px(ctx, x - 11, base - 12, 2, 2, "#5f6878");
  // Rear flippers lift and fan on the beat.
  const lift = t > 0 ? Math.max(0, Math.round(Math.sin(t * 2.2 + variant * 1.2) * 1.6)) : 0;
  px(ctx, x + 10, base - 17 - lift, 4, 2, pal.dark);
  px(ctx, x + 13, base - 19 - lift, 4, 2, pal.body);
  px(ctx, x + 15, base - 16 - lift, 3, 2, pal.dark);
  px(ctx, x + 9, base - 15, 3, 2, pal.dark);
  // Head held up, bobbing to watch the path.
  const hy = base - 26 + (t > 0 ? Math.round(Math.sin(t * 1.6 + variant * 0.8) * 1.5) : 0);
  px(ctx, x - 14, hy, 9, 9, pal.body);
  px(ctx, x - 14, hy, 9, 2, pal.hi);
  px(ctx, x - 16, hy + 4, 4, 5, pal.body);
  px(ctx, x - 16, hy + 4, 4, 1, pal.hi);
  px(ctx, x - 17, hy + 5, 2, 2, "#1d2430");
  px(ctx, x - 12, hy + 2, 2, 2, "#141a26");
  px(ctx, x - 12, hy + 2, 1, 1, "#ffffff");
  px(ctx, x - 7, hy + 1, 2, 3, pal.dark);
  // Whiskers twitch with the head bob.
  px(ctx, x - 19, hy + 7, 4, 1, "#f1e4cf");
  px(ctx, x - 18, hy + 8, 3, 1, "#f1e4cf");
  if (t > 0 && Math.sin(t * 3.7 + variant) > 0.6) {
    px(ctx, x - 20, hy + 6, 2, 1, "#ffffff");
  }
}

const PLANE_STRIPES = ["#e0564b", "#3fb6c9", "#f6c85f", "#3f9a7a"];

// Floatplane taxiing across a harbour patch (dynamic: prop blur spins,
// aircraft bobs on the swell, wake and window glints travel; t = 0 rests).
function drawSeaplane(
  ctx: Ctx,
  x: number,
  base: number,
  variant: number,
  t: number,
): void {
  const stripe = PLANE_STRIPES[wrapMod(variant, PLANE_STRIPES.length)];
  px(ctx, x - 36, base - 5, 72, 5, "#1f7199");
  px(ctx, x - 36, base - 5, 72, 1, "#6fb8cc");
  px(ctx, x - 36, base - 1, 72, 1, "#195f85");
  const bob = t > 0 ? Math.round(Math.sin(t * 2.3 + variant * 1.2)) : 0;
  const y = base - 6 + bob;
  // Float + struts (the float rides the water surface).
  px(ctx, x - 28, y - 1, 42, 3, "#f1e4cf");
  px(ctx, x - 26, y - 1, 36, 1, "#ffffff");
  px(ctx, x - 30, y - 2, 4, 2, "#f1e4cf");
  px(ctx, x + 14, y - 2, 4, 2, "#d6cbae");
  line(ctx, x - 15, y - 1, x - 10, y - 7, "#5b6a78", 1);
  line(ctx, x + 2, y - 1, x + 7, y - 7, "#5b6a78", 1);
  // Tail fin + stabiliser rising at the back (right).
  px(ctx, x + 15, y - 20, 7, 10, "#f4f7fa");
  px(ctx, x + 18, y - 23, 5, 4, stripe);
  px(ctx, x + 11, y - 12, 12, 2, "#e8eef4");
  px(ctx, x + 11, y - 12, 12, 1, stripe);
  // Fuselage with coloured cheat line and windows.
  px(ctx, x - 21, y - 13, 42, 8, "#f4f7fa");
  px(ctx, x - 21, y - 13, 42, 2, "#ffffff");
  px(ctx, x - 21, y - 9, 42, 2, stripe);
  px(ctx, x + 17, y - 13, 4, 8, "#d6dee6");
  for (let i = 0; i < 3; i++) {
    const wx = x - 15 + i * 9;
    px(ctx, wx, y - 12, 6, 4, "#2b405c");
    px(ctx, wx + 1, y - 11, 4, 1, "#7fb8d4");
    if (t > 0 && Math.sin(t * 3 + i * 1.7 + variant) > 0.6) px(ctx, wx + 1, y - 10, 2, 1, "#e8f4fa");
  }
  // High wing on struts with the stripe repeated along its edge.
  line(ctx, x - 13, y - 16, x - 9, y - 13, "#5b6a78", 1);
  line(ctx, x + 9, y - 16, x + 5, y - 13, "#5b6a78", 1);
  px(ctx, x - 22, y - 19, 40, 3, "#eef3f7");
  px(ctx, x - 22, y - 19, 40, 1, stripe);
  px(ctx, x - 22, y - 17, 40, 1, "#c2ccd6");
  // Engine cowl + spinning propeller at the nose (left).
  px(ctx, x - 25, y - 13, 6, 8, "#d6493f");
  px(ctx, x - 25, y - 13, 6, 1, "#f47a6b");
  px(ctx, x - 27, y - 10, 3, 3, "#22344d");
  const propA = t > 0 ? t * 27 : 0;
  for (let s = 0; s < 2; s++) {
    const a = propA + (s * Math.PI) / 2;
    line(
      ctx,
      x - 26 - Math.cos(a) * 1,
      y - 9 - Math.sin(a) * 6,
      x - 26 + Math.cos(a) * 1,
      y - 9 + Math.sin(a) * 6,
      "#22344d",
      1,
    );
  }
  if (t > 0) {
    px(ctx, x - 26, y - 15, 1, 12, "rgba(194,201,204,0.4)");
    px(ctx, x - 28, y - 10, 5, 1, "rgba(194,201,204,0.3)");
  }
  // Bow wake + slapping ripples.
  for (let i = 0; i < 4; i++) {
    const gx = x - 33 + i * 18 + (t > 0 ? Math.round(Math.sin(t * 2.4 + i * 1.2) * 2) : 0);
    px(ctx, gx, base - 4, 6, 1, i % 2 === 0 ? "#9ad2e8" : "#5fc4d4");
  }
  if (t > 0 && bob !== 0) px(ctx, x - 32, base - 3, 4, 1, "#d8f4fa");
}

export const VANCOUVER_ELEMENTS: readonly BiomeElement[] = [
  {
    id: "totem-pole",
    weights: [9, 6, 8, 5, 7],
    draw: (ctx, x, base, variant) => drawTotem(ctx, x, base, variant),
  },
  {
    id: "inukshuk",
    weights: [9, 5, 7, 6, 7],
    draw: (ctx, x, base) => drawInukshuk(ctx, x, base),
  },
  {
    id: "seawall-lamp",
    weights: [11, 12, 9, 10, 10],
    draw: (ctx, x, base, variant) => drawSeawallLamp(ctx, x, base, variant),
  },
  {
    id: "arbutus-tree",
    weights: [12, 10, 15, 9, 12],
    draw: (ctx, x, base, variant) => drawArbutus(ctx, x, base, variant),
  },
  {
    id: "cedar-tree",
    weights: [8, 12, 9, 11, 10],
    draw: (ctx, x, base, variant) => drawCedar(ctx, x, base, variant),
  },
  {
    id: "coffee-cart",
    weights: [10, 7, 10, 11, 9],
    draw: (ctx, x, base, variant) => drawCoffeeCart(ctx, x, base, variant),
  },
  {
    id: "bench-rack",
    weights: [10, 7, 11, 9, 9],
    draw: (ctx, x, base, variant) => drawBenchRack(ctx, x, base, variant),
  },
  {
    id: "kayak-rack",
    weights: [10, 4, 5, 5, 6],
    draw: (ctx, x, base, variant) => drawKayakRack(ctx, x, base, variant),
  },
  {
    id: "vancouver-sign",
    weights: [7, 9, 9, 11, 9],
    placement: "start",
    draw: (ctx, x, base) => drawVancouverSign(ctx, x, base),
  },
  {
    id: "driftwood",
    weights: [8, 5, 3, 4, 5],
    draw: (ctx, x, base, variant) => drawDriftwood(ctx, x, base, variant),
  },
  {
    id: "picnic-table",
    weights: [6, 4, 11, 7, 7],
    draw: (ctx, x, base, variant) => drawPicnicTable(ctx, x, base, variant),
  },
  {
    id: "sail-trailer",
    weights: [4, 9, 3, 6, 5],
    draw: (ctx, x, base, variant) => drawSailTrailer(ctx, x, base, variant),
  },
  // ---- harbour life (dynamic) ----
  {
    id: "orca",
    weights: [7, 8, 6, 5, 6],
    draw: (ctx, x, base, variant, anim) => drawOrca(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "sea_kayaker",
    weights: [7, 6, 8, 7, 7],
    draw: (ctx, x, base, variant, anim) => drawSeaKayaker(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "harbor_seal",
    weights: [7, 6, 8, 8, 9],
    draw: (ctx, x, base, variant, anim) => drawHarborSeal(ctx, x, base, variant, animTime(anim)),
  },
  {
    id: "seaplane",
    weights: [5, 7, 6, 5, 6],
    draw: (ctx, x, base, variant, anim) => drawSeaplane(ctx, x, base, variant, animTime(anim)),
  },
];
