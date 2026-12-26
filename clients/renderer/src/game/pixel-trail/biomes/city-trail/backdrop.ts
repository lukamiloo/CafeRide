// London backdrop — golden-hour Thames skyline. Four world-indexed skyline
// layers are joined by London landmarks: St Paul's dome, the slowly turning
// London Eye, Elizabeth Tower (Big Ben) with a ticking clock and Tower Bridge.
// Red double-deckers and black cabs drive along the embankment road. Every
// position is keyed to a world slot (never a wrapping tile), and time-driven
// motion freezes to a deterministic rest pose when the rider prefers reduced
// motion or when no animation clock is supplied (previews, thumbnails).
import { drawBirdFlock } from "../kit";
import { px, pixelCircle, hash, wrapMod, line } from "../../pixel";
import type { Ctx } from "../../types";

const WINDOW_COLORS = ["#f6d38c", "#ffe7a3", "#e9b877"];

function drawCityLayer(
  ctx: Ctx,
  offPx: number,
  parallax: number,
  spacing: number,
  color: string,
  roofColor: string,
  baseY: number,
  topBase: number,
  topSpread: number,
  seed: number,
  windows: boolean,
  litChance: number,
): void {
  // Seamless world-indexed buildings: each building keeps its own hash pattern
  // as it scrolls, so the skyline never snaps or pops at tile wraps.
  const shift = offPx * parallax;
  const kMin = Math.floor((shift - 24) / spacing) - 1;
  const kMax = Math.ceil((shift + 504) / spacing) + 1;
  for (let idx = kMin + seed; idx <= kMax + seed; idx++) {
    const bx = Math.round((idx - seed) * spacing + 8 - shift);
    const bw = Math.max(8, Math.floor(spacing * 0.62 + hash(idx * 1.7) * spacing * 0.3));
    if (bx < -spacing || bx > 480 + spacing) continue;
    const top = Math.floor(topBase + hash(idx * 2.3) * topSpread);
    px(ctx, bx, top, bw, baseY - top, color);
    px(ctx, bx, top, bw, 1, roofColor);

    // Rooftop silhouette details: water tanks, antennas, roof huts.
    const roof = hash(idx * 3.1);
    if (roof > 0.74) {
      const wx = bx + Math.floor(bw / 2) - 2;
      px(ctx, wx, top - 7, 4, 5, roofColor);
      px(ctx, wx - 1, top - 8, 6, 1, roofColor);
      px(ctx, wx, top - 2, 2, 2, color);
    } else if (roof > 0.54) {
      const ax = bx + Math.floor(bw / 2);
      px(ctx, ax, top - 6, 1, 6, roofColor);
      px(ctx, ax - 1, top - 4, 3, 1, roofColor);
    } else if (roof > 0.34 && bw > 13) {
      px(ctx, bx + 3, top - 3, Math.max(4, bw - 10), 3, roofColor);
    }

    if (windows) {
      for (let wy = top + 6; wy < baseY - 8; wy += 7) {
        for (let wx = bx + 3; wx < bx + bw - 3; wx += 6) {
          if (hash(idx * 1.3 + wx * 0.7 + wy * 1.1) > litChance) continue;
          const wc =
            WINDOW_COLORS[Math.floor(hash(wx * 0.5 + wy * 0.9 + idx) * WINDOW_COLORS.length)];
          px(ctx, wx, wy, 2, 3, wc);
        }
      }
    }
  }
}

// World-indexed slot walker for the landmark layer: slot k lands at a stable
// world x; optional extraShift (time-driven traffic) only slides the entire
// slot row, and slots enter/leave beyond the canvas margin so nothing pops.
function worldSlots(
  offPx: number,
  parallax: number,
  spacing: number,
  offset: number,
  margin: number,
  paint: (k: number, x: number) => void,
  extraShift = 0,
): void {
  const shift = offPx * parallax + extraShift;
  const kMin = Math.floor((shift - offset - margin) / spacing) - 1;
  const kMax = Math.ceil((shift + 480 + margin - offset) / spacing) + 1;
  for (let k = kMin; k <= kMax; k++) {
    const x = Math.round(k * spacing + offset - shift);
    if (x < -margin || x > 480 + margin) continue;
    paint(k, x);
  }
}

// ---- St Paul's Cathedral silhouette ----------------------------------------

function drawStPauls(ctx: Ctx, x: number, baseY: number): void {
  const body = "#3d5876";
  const shade = "#324b67";
  const hi = "#4f6f90";
  const lit = "#f6d38c";
  // West front block with columns, plus the left transept shoulder.
  px(ctx, x - 31, baseY - 18, 24, 18, body);
  px(ctx, x - 31, baseY - 18, 24, 2, hi);
  px(ctx, x + 9, baseY - 18, 24, 18, body);
  px(ctx, x + 9, baseY - 18, 24, 2, hi);
  px(ctx, x + 30, baseY - 18, 3, 18, shade);
  px(ctx, x - 32, baseY - 20, 26, 2, hi);
  for (let i = 0; i < 4; i++) px(ctx, x - 29 + i * 5, baseY - 15, 2, 12, hi);
  px(ctx, x - 29, baseY - 4, 20, 2, shade);
  px(ctx, x - 20, baseY - 10, 2, 4, lit);
  px(ctx, x - 12, baseY - 10, 2, 4, lit);
  // Central drum ringed with columns.
  px(ctx, x - 18, baseY - 32, 36, 14, body);
  px(ctx, x - 18, baseY - 32, 36, 2, hi);
  for (let i = 0; i < 7; i++) px(ctx, x - 16 + i * 5, baseY - 29, 2, 9, i % 2 === 0 ? hi : shade);
  px(ctx, x + 15, baseY - 32, 3, 14, shade);
  // Stepped dome.
  px(ctx, x - 15, baseY - 35, 30, 3, shade);
  px(ctx, x - 13, baseY - 39, 26, 4, body);
  px(ctx, x - 11, baseY - 39, 22, 1, hi);
  px(ctx, x - 9, baseY - 43, 18, 4, body);
  px(ctx, x - 6, baseY - 46, 12, 3, body);
  px(ctx, x - 3, baseY - 48, 6, 2, hi);
  // Lantern and golden cross catching the low sun.
  px(ctx, x - 3, baseY - 53, 6, 5, body);
  px(ctx, x - 2, baseY - 53, 2, 5, hi);
  px(ctx, x - 1, baseY - 60, 2, 7, "#e8b784");
  px(ctx, x - 3, baseY - 58, 6, 2, "#e8b784");
}

// ---- London Eye ------------------------------------------------------------

function drawLondonEye(ctx: Ctx, x: number, baseY: number, angle: number): void {
  const rim = "#2b405c";
  const rimHi = "#5a7695";
  const spoke = "#46658a";
  const leg = "#22344d";
  const legHi = "#3d5876";
  const R = 27;
  const hubX = x;
  const hubY = baseY - 40;
  // Tension-spoke back stay, then the A-frame legs planted on the embankment.
  line(ctx, hubX, hubY, hubX - 4, baseY, rim, 1);
  line(ctx, hubX, hubY, hubX + 5, baseY, rim, 1);
  line(ctx, hubX, hubY, hubX - 15, baseY, leg, 2);
  line(ctx, hubX, hubY, hubX + 13, baseY, leg, 2);
  line(ctx, hubX + 1, hubY, hubX - 13, baseY, legHi, 1);
  line(ctx, hubX + 1, hubY, hubX + 15, baseY, legHi, 1);
  px(ctx, hubX - 18, baseY - 2, 7, 2, leg);
  px(ctx, hubX + 11, baseY - 2, 7, 2, leg);
  // Rotating spokes: 16 lines from the hub to the rim.
  for (let i = 0; i < 16; i++) {
    const a = angle + (i * Math.PI * 2) / 16;
    line(
      ctx,
      hubX + Math.cos(a) * 2,
      hubY + Math.sin(a) * 2,
      hubX + Math.cos(a) * R,
      hubY + Math.sin(a) * R,
      spoke,
      1,
    );
  }
  // Rim ring (drawn point-by-point so it stays crisp and pixel-thin).
  for (let i = 0; i < 120; i++) {
    const a = (i * Math.PI * 2) / 120;
    px(
      ctx,
      hubX + Math.round(Math.cos(a) * R),
      hubY + Math.round(Math.sin(a) * R),
      1,
      1,
      i % 3 === 0 ? rimHi : rim,
    );
  }
  // Passenger capsules ride the rim and stay upright as the wheel turns.
  for (let i = 0; i < 16; i++) {
    const a = angle + (i * Math.PI * 2) / 16;
    const px0 = Math.round(hubX + Math.cos(a) * (R + 1));
    const py0 = Math.round(hubY + Math.sin(a) * (R + 1));
    const pod = i % 2 === 0 ? "#e8b784" : "#f6d38c";
    px(ctx, px0 - 1, py0 - 2, 3, 4, rim);
    px(ctx, px0 - 1, py0 - 1, 3, 2, pod);
    px(ctx, px0 - 1, py0 - 2, 3, 1, "#fff1c9");
  }
  // Hub.
  pixelCircle(ctx, hubX, hubY, 3, leg);
  pixelCircle(ctx, hubX, hubY, 2, rimHi);
  px(ctx, hubX, hubY, 1, 1, "#ffe7a3");
}

// ---- Elizabeth Tower (Big Ben) ---------------------------------------------

function drawClockTower(ctx: Ctx, x: number, baseY: number, time: number): void {
  const top = baseY - 134;
  // Brick shaft with horizontal stone bands.
  px(ctx, x - 8, top + 24, 16, 110, "#705649");
  px(ctx, x - 8, top + 24, 16, 2, "#4b372f");
  px(ctx, x - 7, top + 30, 3, 104, "#7e6252");
  for (let y = top + 46; y < baseY - 4; y += 16) px(ctx, x - 8, y, 16, 1, "#5d463c");
  // Clock housing + face.
  px(ctx, x - 11, top, 22, 26, "#57423a");
  px(ctx, x - 11, top, 22, 2, "#3a2b2a");
  px(ctx, x - 9, top + 2, 18, 1, "#6d5445");
  pixelCircle(ctx, x, top + 14, 9, "#3a2b2a");
  pixelCircle(ctx, x, top + 14, 8, "#fff4de");
  // Tick marks at the quarter hours.
  px(ctx, x - 1, top + 7, 2, 1, "#8a7a66");
  px(ctx, x - 1, top + 20, 2, 1, "#8a7a66");
  px(ctx, x - 7, top + 13, 1, 2, "#8a7a66");
  px(ctx, x + 6, top + 13, 1, 2, "#8a7a66");
  // Minute hand sweeps one revolution per ~42 s; hour hand creeps slowly.
  // At t = 0 both sit at the classic rest pose (12 o'clock / 3 o'clock).
  const cy = top + 14;
  const minuteA = -Math.PI / 2 + time * 0.15;
  line(
    ctx,
    x,
    cy,
    x + Math.cos(minuteA) * 5.5,
    cy + Math.sin(minuteA) * 5.5,
    "#3a2b2a",
    1,
  );
  const hourA = time * 0.0125;
  line(ctx, x, cy, x + Math.cos(hourA) * 3.5, cy + Math.sin(hourA) * 3.5, "#3a2b2a", 2);
  px(ctx, x - 1, cy - 1, 2, 2, "#3a2b2a");
  px(ctx, x - 2, top + 20, 4, 1, "#c8b59c");
  // Stepped roof + spire.
  px(ctx, x - 13, top - 3, 26, 4, "#3a2b2a");
  px(ctx, x - 9, top - 8, 18, 5, "#4b372f");
  px(ctx, x - 5, top - 13, 10, 5, "#4b372f");
  px(ctx, x - 1, top - 18, 2, 5, "#3a2b2a");
}

// ---- Tower Bridge ----------------------------------------------------------

function drawTowerBridge(ctx: Ctx, x: number, baseY: number): void {
  const stone = "#3d5876";
  const stoneHi = "#5f80a4";
  const stoneLo = "#263e58";
  const deckY = baseY - 9;
  const towerL = x - 42;
  const towerR = x + 20;
  const towerW = 22;
  const roofTop = deckY - 48;
  const deckL = x - 90;
  const deckR = x + 90;

  // Suspension chains sweep from each tower top down to the deck anchors.
  const chain = (x0: number, y0: number, x1: number, y1: number): void => {
    const steps = Math.max(1, Math.abs(x1 - x0));
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const cx = Math.round(x0 + (x1 - x0) * u);
      const cy = Math.round(y0 + (y1 - y0) * u * u);
      px(ctx, cx, cy, 1, 1, stoneHi);
      if (i % 6 === 0 && i > 0) {
        const hang = Math.max(0, deckY - cy);
        if (hang > 0 && u < 1) px(ctx, cx, cy, 1, hang, stone);
      }
    }
  };
  chain(towerL, deckY - 36, deckL, deckY);
  chain(towerR + towerW, deckY - 36, deckR, deckY);

  // Deck spanning the river.
  px(ctx, deckL, deckY, deckR - deckL, 2, stoneLo);
  px(ctx, deckL, deckY, deckR - deckL, 1, stoneHi);

  // High-level walkway linking the two towers.
  const walkL = towerL + towerW;
  const walkW = towerR - walkL;
  px(ctx, walkL, deckY - 36, walkW, 3, stone);
  px(ctx, walkL, deckY - 36, walkW, 1, stoneHi);
  px(ctx, walkL, deckY - 30, walkW, 2, stoneLo);
  px(ctx, walkL, deckY - 30, walkW, 1, stoneHi);
  for (let wx = walkL + 4; wx < towerR - 4; wx += 8) px(ctx, wx, deckY - 36, 3, 3, "#f6d38c");

  // The two Gothic towers with piers running to the horizon.
  for (const tx of [towerL, towerR]) {
    px(ctx, tx - 4, deckY - 6, towerW + 8, baseY - (deckY - 6), stoneLo);
    px(ctx, tx - 4, deckY - 6, towerW + 8, 2, stone);
    px(ctx, tx, roofTop + 8, towerW, baseY - (roofTop + 8), stone);
    px(ctx, tx, roofTop + 8, 3, baseY - (roofTop + 8), stoneHi);
    px(ctx, tx + towerW - 3, roofTop + 8, 3, baseY - (roofTop + 8), stoneLo);
    for (let band = roofTop + 20; band < deckY; band += 10) {
      px(ctx, tx, band, towerW, 1, stoneLo);
      px(ctx, tx, band + 1, towerW, 1, stoneHi);
    }
    // Corner turrets + pointed roof.
    px(ctx, tx - 2, roofTop + 6, 4, 14, stone);
    px(ctx, tx + towerW - 2, roofTop + 6, 4, 14, stone);
    px(ctx, tx - 2, roofTop + 6, 1, 14, stoneHi);
    px(ctx, tx + towerW - 2, roofTop + 6, 1, 14, stoneHi);
    px(ctx, tx - 2, roofTop + 5, 4, 2, stoneLo);
    px(ctx, tx + towerW - 2, roofTop + 5, 4, 2, stoneLo);
    for (let i = 0; i < 9; i++) {
      const half = Math.round(11 - i * 1.3);
      px(ctx, tx + 11 - half, roofTop - i, half * 2, 1, i === 0 ? stoneHi : stone);
    }
    px(ctx, tx + 10, roofTop - 10, 2, 5, stoneLo);
    px(ctx, tx + 12, roofTop - 9, 4, 2, "#e8b784");
    // Tall gothic windows with a warm glow.
    for (const wy of [roofTop + 14, roofTop + 26]) {
      px(ctx, tx + 5, wy, 4, 8, stoneHi);
      px(ctx, tx + 13, wy, 4, 8, stoneHi);
      px(ctx, tx + 6, wy + 1, 2, 6, wy === roofTop + 14 ? "#f6d38c" : stoneLo);
      px(ctx, tx + 14, wy + 1, 2, 6, wy === roofTop + 14 ? "#f6d38c" : stoneLo);
    }
  }
}

// ---- Embankment traffic (red double-deckers + black cabs) ------------------

function drawFarBus(ctx: Ctx, x: number, groundY: number, k: number): void {
  const litShift = Math.floor(hash(k * 2.9 + 0.6) * 4);
  // Wheels touch the road.
  for (const wx of [x - 7, x + 7]) {
    pixelCircle(ctx, wx, groundY - 2, 2, "#18212d");
    px(ctx, wx - 1, groundY - 3, 2, 2, "#8b93a3");
  }
  // Two-storey red body with rounded roof cap.
  px(ctx, x - 11, groundY - 12, 22, 9, "#d6493f");
  px(ctx, x - 11, groundY - 12, 22, 2, "#f47a6b");
  px(ctx, x - 12, groundY - 11, 24, 2, "#d6493f");
  px(ctx, x - 12, groundY - 11, 24, 1, "#f47a6b");
  px(ctx, x - 11, groundY - 5, 22, 2, "#a83a35");
  px(ctx, x - 11, groundY - 4, 22, 1, "#f1e4cf");
  // Upper and lower deck windows, a few lit.
  for (let i = 0; i < 5; i++) {
    const wx = x - 9 + i * 4;
    const lit = (i + litShift) % 3 === 0;
    px(ctx, wx, groundY - 10, 3, 2, lit ? "#ffe7a3" : "#3d5876");
    px(ctx, wx, groundY - 7, 3, 2, lit ? "#f6d38c" : "#3d5876");
  }
  // Rear platform, headlight and route blind.
  px(ctx, x - 9, groundY - 4, 2, 3, "#22344d");
  px(ctx, x + 10, groundY - 5, 2, 1, "#fff0b8");
  px(ctx, x + 5, groundY - 12, 5, 1, "#f6c85f");
}

function drawFarCab(ctx: Ctx, x: number, groundY: number, k: number): void {
  // Wheels.
  for (const wx of [x - 4, x + 4]) {
    pixelCircle(ctx, wx, groundY - 2, 2, "#10151e");
    px(ctx, wx - 1, groundY - 3, 2, 2, "#7d8ea3");
  }
  // Classic black-cab profile: long bonnet, upright cabin, rounded roof.
  px(ctx, x - 7, groundY - 7, 14, 4, "#1d2430");
  px(ctx, x - 5, groundY - 9, 10, 3, "#1d2430");
  px(ctx, x - 6, groundY - 9, 12, 1, "#3a4658");
  px(ctx, x - 7, groundY - 7, 14, 1, "#3a4658");
  px(ctx, x - 4, groundY - 8, 3, 2, "#a9c8ce");
  px(ctx, x + 1, groundY - 8, 3, 2, "#a9c8ce");
  px(ctx, x + 6, groundY - 7, 1, 1, "#fff0b8");
  px(ctx, x - 7, groundY - 5, 14, 1, "#0f141c");
  // Amber TAXI lamp; odd cabs are off duty.
  px(ctx, x - 1, groundY - 11, 3, 1, hash(k * 3.7 + 0.2) > 0.35 ? "#f6c85f" : "#5b4a2a");
}

function drawDistantTraffic(
  ctx: Ctx,
  offPx: number,
  baseY: number,
  time: number,
): void {
  // Time slides the whole slot row left at a walking-bus pace; reduced-motion
  // riders get time = 0 so the row only glides with world scroll.
  const groundY = baseY - 8;
  worldSlots(offPx, 0.055, 148, 24, 36, (k, x) => {
    const vx = x + Math.floor(hash(k * 2.17 + 0.4) * 46);
    if (vx < -20 || vx > 500) return;
    if (hash(k * 4.31 + 1.9) < 0.48) drawFarBus(ctx, vx, groundY, k);
    else drawFarCab(ctx, vx, groundY, k);
  }, time * 7);
}

export function drawFar(
  ctx: Ctx,
  offPx: number,
  baseY: number,
  t = 0,
  reducedMotion = false,
): void {
  const time = reducedMotion ? 0 : t;
  // Soft distant haze band behind the skyline.
  px(ctx, 0, 78, 480, Math.max(0, baseY - 78), "#d6a77d");
  // Ultra-far skyline silhouette + atmospheric sun glow for a deeper city.
  px(ctx, 0, 82, 480, Math.max(0, baseY - 82), "rgba(255, 222, 178, 0.22)");
  drawCityLayer(ctx, offPx, 0.009, 38, "#7c8fa5", "#72869d", baseY, 86, 16, 5, false, 0.2);
  drawCityLayer(ctx, offPx, 0.018, 33, "#55708f", "#4a6280", baseY, 82, 18, 11, false, 0.2);
  // St Paul's dome rises from the far bank behind the third skyline layer.
  worldSlots(offPx, 0.026, 560, 250, 64, (k, x) => {
    if (hash(k * 1.71 + 0.3) > 0.22) drawStPauls(ctx, x, baseY);
  });
  drawCityLayer(ctx, offPx, 0.042, 27, "#3d5876", "#324b67", baseY, 72, 18, 43, true, 0.2);
  // The London Eye turns slowly on the South Bank (one turn ~45 s).
  worldSlots(offPx, 0.038, 780, 420, 76, (k, x) => {
    if (hash(k * 2.63 + 1.7) > 0.15) {
      drawLondonEye(ctx, x, baseY, k * 0.63 + time * 0.14);
    }
  });
  // Elizabeth Tower keeps its long-standing drifting world slot.
  const towerX = Math.round(wrapMod(170 - offPx * 0.03, 640)) - 80;
  if (towerX > -30 && towerX < 510) drawClockTower(ctx, towerX, baseY, time);
  drawCityLayer(ctx, offPx, 0.075, 35, "#2b405c", "#22344d", baseY, 60, 20, 87, true, 0.28);
  // Tower Bridge spans the Thames in front of the near skyline.
  worldSlots(offPx, 0.052, 700, 470, 116, (_k, x) => drawTowerBridge(ctx, x, baseY));
  // Embankment road with its steady stream of buses and black cabs.
  px(ctx, 0, baseY - 7, 480, 7, "#22344d");
  px(ctx, 0, baseY - 8, 480, 1, "#3d5876");
  drawDistantTraffic(ctx, offPx, baseY, time);
  // Park shrub line (slower) behind the world-indexed street tree row. Each
  // bush is skirted down to the horizon so no dome floats above the ground fill.
  const bushShift = offPx * 0.085;
  const bushStart = Math.floor((bushShift - 20) / 36) - 1;
  const bushEnd = Math.ceil((bushShift + 500) / 36);
  for (let k = bushStart; k <= bushEnd; k++) {
    const tx = Math.round(k * 36 + 10 - bushShift);
    if (tx < -12 || tx > 492) continue;
    const r = 4 + (wrapMod(k, 3) === 0 ? 1 : 0);
    const body = wrapMod(k, 2) ? "#3a655d" : "#365f58";
    const cy = baseY - r - 1;
    pixelCircle(ctx, tx, cy, r, body);
    px(ctx, tx - r + 1, cy, r * 2 - 2, baseY - cy, body);
    pixelCircle(ctx, tx - 1, cy - 1, Math.max(2, r - 2), "#4a786b");
  }
  // World-indexed street tree line hugging the park edge: positions are keyed
  // to the world slot so they glide smoothly with no wrap pop or flicker.
  const treeShift = offPx * 0.1;
  const treeStart = Math.floor((treeShift - 30) / 44) - 1;
  const treeEnd = Math.ceil((treeShift + 510) / 44);
  for (let k = treeStart; k <= treeEnd; k++) {
    const tx = Math.round(k * 44 + 18 - treeShift);
    if (tx < -18 || tx > 498) continue;
    const ty = baseY - 15 - wrapMod(k, 3) * 2;
    const r = wrapMod(k, 4) === 0 ? 5 : 6;
    const crown = wrapMod(k, 2) ? "#3e6b62" : "#466f5d";
    // Trunk runs from inside the crown all the way to the horizon: grounded.
    px(ctx, tx - 2, ty + 3, 4, baseY - (ty + 3), "#4a3a2e");
    px(ctx, tx - 1, ty + 4, 2, baseY - (ty + 4), "#6b4c37");
    pixelCircle(ctx, tx, ty, r, crown);
    pixelCircle(ctx, tx - 2, ty - 2, Math.max(3, r - 2), "#4f816d");
    if (wrapMod(k, 5) === 1) px(ctx, tx + 3, ty - 3, 2, 2, "#e0ad64");
  }
  drawBirdFlock(ctx, offPx, 5, "#f4e7d4", "#d9cbb8", 38);
  drawBirdFlock(ctx, offPx + 140, 3, "#e8dcc8", "#cbbfae", 52);
}
