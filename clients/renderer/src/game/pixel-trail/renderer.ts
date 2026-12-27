import { hash, line, pixelCircle, px } from "./pixel";
import { drawHeartbeatVignette } from "./feedback";
import {
  normalizeAppearance,
  type RiderAppearance,
} from "../../../../desktop/electron/appearance-contract";
import { drawBiomeElement, drawBiomeProp } from "./biomes/kit";
import {
  BEAN_SCALE,
  BIKE_X,
  planScene,
  RIDER_SCALE,
  ROAD_Y,
  terrainLineY,
  TRAIL_HEIGHT,
  TRAIL_WIDTH,
  type GateStyle,
  type SceneBean,
  type SceneGate,
  type SceneLandmark,
  type SceneLayout,
  type SceneProp,
  type SceneStartProp,
  type SceneStreetSign,
  type SceneTerrainPoint,
  type SceneZoneSign,
} from "./scene-planner";
import type { Biome, Ctx, ElementAnim, VisualState, WorldInfo } from "./types";
import { effortColorForPower } from "./world";

export { BIKE_X, ROAD_Y, TRAIL_HEIGHT, TRAIL_WIDTH };

export function drawSky(
  ctx: Ctx,
  b: Biome,
  t: number,
  reduced: boolean,
  scrollPx: number,
): void {
  const bands = b.sky;
  const bandH = Math.ceil((ROAD_Y - 8) / bands.length);
  for (let i = 0; i < bands.length; i++) {
    px(ctx, 0, i * bandH, TRAIL_WIDTH, bandH + 1, bands[i]);
  }
  for (let i = 1; i < bands.length; i++) {
    const y = i * bandH;
    for (let x = (i % 2) * 2; x < TRAIL_WIDTH; x += 4) px(ctx, x, y, 1, 1, bands[i - 1]);
  }

  if (b.stars) {
    for (let i = 0; i < 46; i++) {
      const sx = Math.floor(hash(i * 2.17) * TRAIL_WIDTH);
      const sy = Math.floor(hash(i * 5.31 + 2) * (ROAD_Y * 0.62));
      const twinkle = reduced || Math.sin(t * 1.4 + i * 1.7) > -0.35;
      if (!twinkle) continue;
      const size = i % 7 === 0 ? 2 : 1;
      px(ctx, sx, sy, size, size, i % 5 === 0 ? "#f6c85f" : "#dce9ff");
    }
  }

  if (b.id === "aurora") {
    const auroraBands = [
      { color: "#4fd1c5", base: 36, amp: 7, alpha: 0.42 },
      { color: "#7c5cff", base: 48, amp: 9, alpha: 0.34 },
      { color: "#5eead4", base: 28, amp: 5, alpha: 0.28 },
    ];
    const time = reduced ? 0 : t;
    const drift = scrollPx * 0.035 + time * 8;
    for (const band of auroraBands) {
      ctx.globalAlpha = band.alpha;
      for (let x = 0; x < TRAIL_WIDTH; x += 3) {
        const y =
          band.base +
          Math.sin((x + drift) * 0.035 + time * 0.25) * band.amp +
          Math.sin((x - time * 22) * 0.08) * 2;
        px(ctx, x, y, 3, 5, band.color);
        px(ctx, x, y + 5, 3, 2, band.color);
      }
      ctx.globalAlpha = 1;
    }
  }

  if (b.id === "neon") {
    pixelCircle(ctx, b.sunX, b.sunY, b.sunR, b.sun);
    for (let y = b.sunY + 3; y < b.sunY + b.sunR; y += 4) {
      px(ctx, b.sunX - b.sunR, y, b.sunR * 2 + 1, 1, b.sky[3]);
    }
  } else {
    pixelCircle(ctx, b.sunX, b.sunY, b.sunR, b.sun);
    if (b.id === "brew") {
      px(ctx, b.sunX - 18, b.sunY + 16, 37, 2, "rgba(255,231,163,0.3)");
      px(ctx, b.sunX - 10, b.sunY + 21, 21, 1, "rgba(255,231,163,0.22)");
    }
  }

  const cloudMode =
    b.id === "neon" ? "none" : b.id === "aurora" || b.id === "forest" ? "thin" : "puff";
  if (cloudMode !== "none") {
    // World-indexed cloud slots: each slot keeps its own y/identity while it
    // scrolls across, so the layer never jumps or flashes when a loop wraps.
    const drift = reduced ? 0 : 1.2;
    const col = b.cloudTint;
    const drawCloud = (cx: number, cy: number, kind: "puff" | "thin" | "wisp"): void => {
      if (kind === "thin") {
        px(ctx, cx, cy, 26, 2, col);
        px(ctx, cx + 6, cy - 2, 15, 2, col);
      } else if (kind === "wisp") {
        px(ctx, cx, cy, 16, 1, col);
        px(ctx, cx + 4, cy - 1, 9, 1, col);
      } else {
        px(ctx, cx, cy, 25, 4, col);
        px(ctx, cx + 5, cy - 3, 14, 4, col);
        px(ctx, cx + 12, cy + 4, 11, 2, col);
      }
    };
    const drawLayer = (
      spacing: number,
      shift: number,
      baseY: number,
      spread: number,
      kind: "puff" | "thin" | "wisp",
    ): void => {
      const kMin = Math.floor((shift - 70) / spacing) - 1;
      const kMax = Math.ceil((shift + TRAIL_WIDTH + 70) / spacing) + 1;
      for (let k = kMin; k <= kMax; k++) {
        const cx = Math.floor(k * spacing + 24 - shift);
        if (cx < -70 || cx > TRAIL_WIDTH + 70) continue;
        const cy = Math.round(baseY + hash(k * 7.13 + baseY) * spread);
        drawCloud(cx, cy, kind);
      }
    };
    // Nearer puffs (existing look, stable slots) + a slower, higher wispy row
    // for depth across the sky.
    drawLayer(190, scrollPx * 0.08 + t * drift, 28, 58, cloudMode === "thin" ? "thin" : "puff");
    drawLayer(260, scrollPx * 0.035 + t * drift * 0.6, 14, 22, "wisp");
  }
}

function drawProps(
  ctx: Ctx,
  b: Biome,
  props: SceneProp[],
  anim: ElementAnim,
): void {
  for (const prop of props) {
    ctx.save();
    ctx.translate(prop.x, prop.baseY);
    ctx.scale(prop.scale, prop.scale);
    drawBiomeProp(ctx, b, prop.index, prop.zone, anim);
    ctx.restore();
  }
}

// Start-only gateway signs (e.g. the city-name board) drawn with the scenery
// layer, so they sit behind the road/verge and obey the same grounding.
function drawStartProps(
  ctx: Ctx,
  b: Biome,
  props: SceneStartProp[],
  anim: ElementAnim,
): void {
  for (const prop of props) {
    ctx.save();
    ctx.translate(prop.x, prop.baseY);
    ctx.scale(prop.scale, prop.scale);
    drawBiomeElement(ctx, b, prop.id, 0, 0, prop.variant, 0, anim);
    ctx.restore();
  }
}

const LANDMARK_KM_FONT = '800 6px ui-monospace, "SFMono-Regular", Menlo, monospace';

function drawLandmarkSign(
  ctx: Ctx,
  b: Biome,
  landmark: SceneLandmark | null,
  t: number,
  reduced: boolean,
): void {
  if (!landmark) return;
  const post =
    b.id === "aurora" || b.id === "alpine"
      ? "#cfe5f7"
      : b.id === "neon"
        ? "#40306f"
        : "#6b4a2f";
  const label = `KM ${landmark.km}`;
  // One fractional anchor frame for the post, board, stamp, glow line and
  // writing so every part of the sign glides together with the terrain.
  ctx.save();
  ctx.translate(landmark.x, landmark.baseY);
  ctx.font = LANDMARK_KM_FONT;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const labelW = ctx.measureText(label).width;
  const bw = Math.max(30, Math.ceil(labelW) + 15);
  const left = -Math.round(bw / 2);
  const top = -38;
  // Post anchored on the terrain line.
  px(ctx, -1, -26, 3, 26, post);
  px(ctx, -1, -26, 1, 26, "rgba(255,255,255,0.18)");
  px(ctx, -3, -2, 7, 2, "rgba(10,14,22,0.35)");
  // Board with postcard stamp motif and readable kilometre text.
  px(ctx, left - 1, top - 1, bw + 2, 14, "#0a0e16");
  px(ctx, left, top, bw, 12, "#1a2236");
  px(ctx, left, top, bw, 2, b.accent);
  px(ctx, left, top + 10, bw, 2, b.accent);
  px(ctx, left + 3, top + 4, 5, 5, "#f1e4cf");
  px(ctx, left + 4, top + 5, 3, 3, b.warm);
  px(ctx, left + 4, top + 6, 1, 1, b.accent);
  ctx.fillStyle = "#f1e4cf";
  ctx.fillText(label, left + 10, top + 6.5);
  const glow = reduced ? 0.45 : 0.35 + 0.25 * Math.sin(t * 5);
  px(ctx, left, top - 2, bw, 1, `rgba(246,200,95,${glow.toFixed(2)})`);
  ctx.restore();
}

// Map-style route markers drawn in the world: a start arch, a district arch at
// every section boundary, and a checkered finish gantry (with finish strip).
// The caller has already translated into the gate's single fractional anchor
// frame at (anchorX, anchorY), where local y = 0 is the terrain under the gate
// centre, so every rect below is an integer local pixel that glides together
// with the world instead of snapping to absolute rounded screen rows.
function drawGate(
  ctx: Ctx,
  b: Biome,
  anchorX: number,
  anchorY: number,
  style: GateStyle,
  terrainLine: readonly SceneTerrainPoint[],
): void {
  const halfW = 33;
  const height = 58;
  const bannerH = 12;
  const postW = 3;
  const lx = -halfW;
  const rx = halfW - postW;
  // Post feet follow the world-anchored terrain curve under each post's own
  // global x, expressed fractionally in the anchor frame (1px embedded so the
  // plates/posts never float on a climb or descent).
  const embed = 1;
  const footL = terrainLineY(terrainLine, anchorX + lx + postW / 2) - anchorY + embed;
  const footR = terrainLineY(terrainLine, anchorX + rx + postW / 2) - anchorY + embed;
  // Stable local height for the banner/top above the anchor ground.
  const topY = -height;

  // Checkered strip across the road surface (finish only), planted on the
  // terrain under the gate centre in the same rigid anchor frame.
  if (style === "finish") {
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 2; col++) {
        px(
          ctx,
          -4 + col * 4,
          2 + row * 4,
          4,
          4,
          (row + col) % 2 === 0 ? "#f1e4cf" : "#101624",
        );
      }
    }
  }

  // Posts anchored on the terrain curve.
  const stripe = style === "finish" ? "#f1e4cf" : style === "start" ? "#f6c85f" : b.accent;
  px(ctx, lx, topY, postW, footL - topY, "#101624");
  px(ctx, rx, topY, postW, footR - topY, "#101624");
  px(ctx, lx + 1, topY + 3, 1, Math.max(0, footL - topY - 4), stripe);
  px(ctx, rx + 1, topY + 3, 1, Math.max(0, footR - topY - 4), stripe);
  // Base plates ride at the fractional foot height: paint them directly so
  // px()'s local rounding cannot step them against the smoothly sliding post
  // and terrain contact.
  ctx.fillStyle = "#0b1019";
  ctx.fillRect(lx - 3, footL - 2, 9, 2);
  ctx.fillRect(rx - 3, footR - 2, 9, 2);

  // Banner board.
  const bx = lx - 1;
  const bw = rx + postW + 1 - bx;
  if (style === "finish") {
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col * 4 < bw; col++) {
        px(
          ctx,
          bx + col * 4,
          topY + row * 4,
          Math.min(4, bw - col * 4),
          4,
          (row + col) % 2 === 0 ? "#f1e4cf" : "#101624",
        );
      }
    }
    px(ctx, bx, topY - 2, bw, 2, "#f6c85f");
    px(ctx, bx, topY + bannerH, bw, 1, "#101624");
  } else {
    px(ctx, bx, topY, bw, bannerH, "#1a2236");
    px(ctx, bx, topY, bw, 2, stripe);
    px(ctx, bx, topY + bannerH - 2, bw, 2, style === "start" ? "#f6c85f" : b.accent);
    px(ctx, bx - 1, topY, 2, bannerH, "#101624");
    px(ctx, bx + bw - 1, topY, 2, bannerH, "#101624");
    // Bunting pennants under start / section arches.
    if (style === "start" || style === "section") {
      for (let i = 3; i < bw - 4; i += 7) {
        const col =
          style === "start"
            ? ((i / 7) | 0) % 2 === 0
              ? "#f6c85f"
              : "#4fd1c5"
            : ((i / 7) | 0) % 2 === 0
              ? b.warm
              : b.coral;
        px(ctx, bx + i, topY + bannerH, 5, 2, col);
        px(ctx, bx + i + 1, topY + bannerH + 2, 3, 2, col);
        px(ctx, bx + i + 2, topY + bannerH + 4, 1, 1, col);
      }
    }
  }
}

const SIGN_TITLE_FONT = '800 7px ui-monospace, "SFMono-Regular", Menlo, monospace';
const SIGN_SMALL_TITLE_FONT = '800 6px ui-monospace, "SFMono-Regular", Menlo, monospace';
const SIGN_DETAIL_FONT = '700 6px ui-monospace, "SFMono-Regular", Menlo, monospace';

function drawZoneSigns(
  ctx: Ctx,
  b: Biome,
  signs: SceneZoneSign[],
  terrainLine: readonly SceneTerrainPoint[],
): void {
  if (signs.length === 0) return;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const sign of signs) {
    const title = sign.title.toUpperCase();
    const detail = sign.detail.toUpperCase();
    let font = SIGN_TITLE_FONT;
    ctx.font = font;
    let titleW = ctx.measureText(title).width;
    if (titleW > 82) {
      font = SIGN_SMALL_TITLE_FONT;
      ctx.font = font;
      titleW = ctx.measureText(title).width;
    }
    ctx.font = SIGN_DETAIL_FONT;
    const detailW = ctx.measureText(detail).width;
    const bw = Math.ceil(Math.max(titleW, detailW) + 14);
    const bh = 25;
    // Board, warning glyph and text share one local pixel frame anchored at
    // (sign.x, sign.baseY). Local coordinates are integers, the fractional
    // anchor translation carries the subpixel scroll/terrain glide for ALL of
    // them together, so the writing stays pixel-locked inside its board on
    // every incline.
    const anchorX = sign.x;
    const anchorY = sign.baseY;
    const left = -Math.round(bw / 2);
    const right = left + bw;
    // Post feet follow the world-anchored terrain curve under each post's own
    // local x while the board + writing stay rigidly locked to the anchor frame.
    const footL = terrainLineY(terrainLine, anchorX + left + 5) - anchorY;
    const footR = terrainLineY(terrainLine, anchorX + right - 7) - anchorY;
    const boardBottom = -15;
    const boardTop = boardBottom - bh;
    const edge = sign.style === "climb" ? "#f6c85f" : sign.style === "descent" ? "#4fd1c5" : b.accent;
    const bg = sign.style === "climb" ? "#2a1c12" : sign.style === "descent" ? "#102634" : "#141c2b";
    const detailColor = sign.style === "climb" ? "#ffe7a3" : sign.style === "descent" ? "#8be8de" : "#cbd5e6";

    ctx.save();
    ctx.translate(anchorX, anchorY);

    // Two wooden posts reaching down to the terrain curve (slightly embedded
    // at each foot so neither edge floats on a climb/descent).
    px(ctx, left + 5, boardBottom - 1, 2, footL - boardBottom + 2, "#101624");
    px(ctx, right - 7, boardBottom - 1, 2, footR - boardBottom + 2, "#101624");
    px(ctx, left + 5, boardBottom - 1, 1, footL - boardBottom + 1, "#7a5436");
    px(ctx, right - 7, boardBottom - 1, 1, footR - boardBottom + 1, "#7a5436");

    // Board with outline, header accent and a small pixel warning triangle.
    px(ctx, left - 1, boardTop - 1, bw + 2, bh + 2, "#0a0e16");
    px(ctx, left, boardTop, bw, bh, bg);
    px(ctx, left, boardTop, bw, 2, edge);
    px(ctx, left, boardBottom - 1, bw, 1, edge);
    px(ctx, left, boardTop, 1, bh, "rgba(255,255,255,0.12)");
    // Warning/zone glyph on the left edge.
    if (sign.style === "climb") {
      px(ctx, left + 3, boardTop + 8, 1, 1, edge);
      px(ctx, left + 2, boardTop + 9, 3, 1, edge);
      px(ctx, left + 1, boardTop + 10, 5, 1, edge);
      px(ctx, left + 1, boardTop + 11, 1, 1, edge);
      px(ctx, left + 5, boardTop + 11, 1, 1, edge);
    } else if (sign.style === "descent") {
      px(ctx, left + 1, boardTop + 9, 5, 1, edge);
      px(ctx, left + 2, boardTop + 10, 3, 1, edge);
      px(ctx, left + 3, boardTop + 11, 1, 1, edge);
    } else {
      px(ctx, left + 2, boardTop + 9, 3, 3, edge);
      px(ctx, left + 3, boardTop + 10, 1, 1, bg);
    }
    ctx.font = font;
    ctx.fillStyle = "#f1e4cf";
    ctx.fillText(title, 3, boardTop + 9);
    ctx.font = SIGN_DETAIL_FONT;
    ctx.fillStyle = detailColor;
    ctx.fillText(detail, 3, boardTop + 19);

    ctx.restore();
  }
  ctx.restore();
}

const STREET_SIGN_FONT = '800 6px ui-monospace, "SFMono-Regular", Menlo, monospace';
const STREET_SIGN_MICRO_FONT = '800 5px ui-monospace, "SFMono-Regular", Menlo, monospace';
const STREET_SIGN_FALLBACK = {
  board: "#1c6b4a",
  edge: "#f4f8f2",
  text: "#f7faf5",
  post: "#202b36",
};

// City street-name blades at real-world street intervals. Drawn on a slim
// pole anchored to the terrain, green/blue city blade palette per biome.
function drawStreetSigns(
  ctx: Ctx,
  b: Biome,
  signs: SceneStreetSign[],
): void {
  if (signs.length === 0) return;
  const style = b.streetSign ?? STREET_SIGN_FALLBACK;
  ctx.save();
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const sign of signs) {
    const label = sign.name.toUpperCase();
    let font = STREET_SIGN_FONT;
    ctx.font = font;
    let tw = ctx.measureText(label).width;
    if (tw > 95) {
      font = STREET_SIGN_MICRO_FONT;
      ctx.font = font;
      tw = ctx.measureText(label).width;
    }
    const bw = Math.min(112, Math.ceil(tw) + 10);
    const bh = 11;
    const groundY = sign.baseY;
    // Local anchored frame: post/board/glyph rects and the street-name text
    // all share the same fractional translate, so they scroll and follow the
    // terrain curve as one rigid sign.
    ctx.save();
    ctx.translate(sign.x, groundY);
    // Slim post embedded into the terrain and a small base plate.
    px(ctx, -2, -24, 4, 25, "#0a0e16");
    px(ctx, -1, -23, 2, 24, style.post);
    px(ctx, -1, -23, 1, 24, "rgba(255,255,255,0.16)");
    px(ctx, -3, -2, 6, 2, "#0a0e16");
    // Blade board with white border and readable street name.
    const left = -Math.round(bw / 2);
    const top = -23 - bh;
    px(ctx, left - 1, top - 1, bw + 2, bh + 2, "#0a0e16");
    px(ctx, left, top, bw, bh, style.board);
    px(ctx, left, top, bw, 1, style.edge);
    px(ctx, left, top + bh - 1, bw, 1, style.edge);
    px(ctx, left, top, 1, bh, style.edge);
    px(ctx, left + bw - 1, top, 1, bh, style.edge);
    // Small cross-street notch at the top.
    px(ctx, -3, top - 3, 6, 3, "#0a0e16");
    px(ctx, -2, top - 2, 4, 2, style.board);
    ctx.font = font;
    ctx.fillStyle = style.text;
    ctx.fillText(label, 0, top + bh / 2 + 0.5);
    ctx.restore();
  }
  ctx.restore();
}

function drawRouteGates(
  ctx: Ctx,
  b: Biome,
  gates: SceneGate[],
  terrainLine: readonly SceneTerrainPoint[],
): void {
  for (const gate of gates) {
    // One fractional anchor frame per gate at (gate.x, terrain under the gate
    // centre): posts, banner, bunting and finish strip all glide together with
    // the world curve, with no per-frame absolute Y rounding to make the
    // gantry or strip bounce on inclines.
    const anchorY = terrainLineY(terrainLine, gate.x);
    ctx.save();
    ctx.translate(gate.x, anchorY);
    drawGate(ctx, b, gate.x, anchorY, gate.style, terrainLine);
    ctx.restore();
  }
}

// Fill a band that follows the sampled terrain curve between two x positions.
// Using canvas paths keeps the road edge a continuous anti-aliased line as
// hills slide through the viewport.
function fillTerrainQuad(
  ctx: Ctx,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  height: number,
  color: string,
): void {
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(x1, y1);
  ctx.lineTo(x1, y1 + height);
  ctx.lineTo(x0, y0 + height);
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function fillTerrainStrip(
  ctx: Ctx,
  line: readonly SceneTerrainPoint[],
  topOffset: number,
  height: number,
  color: string,
): void {
  if (line.length === 0) return;
  const first = line[0]!;
  ctx.beginPath();
  ctx.moveTo(first.x, first.y + topOffset);
  for (let i = 1; i < line.length; i++) {
    const p = line[i]!;
    ctx.lineTo(p.x, p.y + topOffset);
  }
  for (let i = line.length - 1; i >= 0; i--) {
    const p = line[i]!;
    ctx.lineTo(p.x, p.y + topOffset + height);
  }
  ctx.closePath();
  ctx.fillStyle = color;
  ctx.fill();
}

function drawGround(ctx: Ctx, b: Biome, layout: SceneLayout): void {
  const viewWidth = layout.viewport.width;
  const viewHeight = layout.viewport.height;
  const terrainLine = layout.terrainLine;

  // World-anchored sloped ground plane: fill from the sampled terrain curve
  // down to the bottom edge, then lay the surface strips along the same curve.
  if (terrainLine.length > 0) {
    const first = terrainLine[0]!;
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < terrainLine.length; i++) {
      const p = terrainLine[i]!;
      ctx.lineTo(p.x, p.y);
    }
    ctx.lineTo(viewWidth, viewHeight);
    ctx.lineTo(0, viewHeight);
    ctx.closePath();
    ctx.fillStyle = b.groundBody;
    ctx.fill();
  }

  fillTerrainStrip(ctx, terrainLine, 0, 2, b.groundTop);
  fillTerrainStrip(ctx, terrainLine, 2, 2, b.groundEdge);
  fillTerrainStrip(ctx, terrainLine, 4, 2, b.verge);

  // Road markings ride on the same terrain curve and keep their subpixel
  // scroll positions, so dashes/sheen/shadow slide with the hill instead of
  // being re-tilted around the bike.
  for (const dash of layout.roadDashes) {
    if (dash.lanes.length > 0) {
      const first = dash.lanes[0];
      const last = dash.lanes[dash.lanes.length - 1];
      const dashX0 = first.x;
      const dashX1 = last.x + last.width;
      const offset = first.y - terrainLineY(terrainLine, first.x + first.width / 2);
      fillTerrainQuad(
        ctx,
        dashX0,
        terrainLineY(terrainLine, dashX0) + offset,
        dashX1,
        terrainLineY(terrainLine, dashX1) + offset,
        2,
        b.pathDot,
      );
    }
    const sheenOffset =
      dash.sheen.y - terrainLineY(terrainLine, dash.sheen.x + dash.sheen.width / 2);
    fillTerrainQuad(
      ctx,
      dash.sheen.x,
      terrainLineY(terrainLine, dash.sheen.x) + sheenOffset,
      dash.sheen.x + dash.sheen.width,
      terrainLineY(terrainLine, dash.sheen.x + dash.sheen.width) + sheenOffset,
      1,
      "rgba(255,255,255,0.12)",
    );
    const shadowOffset =
      dash.shadow.y - terrainLineY(terrainLine, dash.shadow.x + dash.shadow.width / 2);
    fillTerrainQuad(
      ctx,
      dash.shadow.x,
      terrainLineY(terrainLine, dash.shadow.x) + shadowOffset,
      dash.shadow.x + dash.shadow.width,
      terrainLineY(terrainLine, dash.shadow.x + dash.shadow.width) + shadowOffset,
      1,
      "rgba(0,0,0,0.2)",
    );
  }

  // Verge tufts keep integer local pixels but ride on fractional terrain
  // anchors so they glide with the smooth ground curve.
  for (const verge of layout.verges) {
    ctx.save();
    ctx.translate(verge.x, verge.topY);
    b.drawVerge(ctx, 0, 0, verge.variant);
    ctx.restore();
  }
}

// Roasted coffee bean pickup: a plump, clearly brown oval with a thick dark
// outline and a curved centre crease. Drawn per pixel so the crease and
// shading stay crisp at the logical canvas resolution.
function drawCoffeeBean(ctx: Ctx, centerY: number): void {
  const outline = "#2e1a0e";
  const crease = "#3a1f10";
  const shade = "#6b3f1d";
  const body = "#9a5b2a";
  const light = "#b9773a";
  const glint = "#e2a55e";
  const hw = 6.4;
  const hh = 8.4;
  const cy0 = Math.round(centerY);
  for (let dy = -9; dy <= 8; dy++) {
    for (let dx = -7; dx <= 6; dx++) {
      const cx = dx + 0.5;
      const cy = dy + 0.5;
      const e = (cx / hw) ** 2 + (cy / hh) ** 2;
      if (e > 1) continue;
      const creaseX = Math.sin(cy * 0.4 + 0.3) * 2.1;
      let col = body;
      if (e > 0.68) col = outline;
      else if (Math.abs(cx - creaseX) < 0.8 && e < 0.9) col = crease;
      else if (cx + cy * 0.55 > 2.3) col = shade;
      else if (cx < -1 && cy < -0.5 && cx * 0.5 + cy < -3) col = light;
      px(ctx, dx, cy0 + dy, 1, 1, col);
    }
  }
  // Small warm highlight on the upper-left shoulder.
  px(ctx, -3, cy0 - 5, 2, 1, glint);
  px(ctx, -4, cy0 - 4, 1, 1, glint);
}

function drawBeans(
  ctx: Ctx,
  beans: SceneBean[],
  t: number,
  reduced: boolean,
): void {
  for (const bean of beans) {
    const bob = reduced ? 0 : Math.sin(t * 3.2 + bean.index * 1.4) * 1.6;
    ctx.save();
    ctx.translate(bean.x, bean.baseY);
    ctx.scale(BEAN_SCALE, BEAN_SCALE);
    // Soft shadow on the road keeps the pickup visually grounded.
    ctx.globalAlpha = 0.22;
    px(ctx, -5, -2, 10, 2, "#0a0e16");
    ctx.globalAlpha = 1;
    drawCoffeeBean(ctx, -22 + bob);
    ctx.restore();
  }
}

function shadeHex(hex: string, factor: number): string {
  const value = hex.replace("#", "");
  const r = Math.max(0, Math.min(255, Math.round(parseInt(value.slice(0, 2), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(value.slice(2, 4), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(value.slice(4, 6), 16) * factor)));
  return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

interface RiderPalette {
  jersey: string;
  jerseyDark: string;
  helmet: string;
  helmetDark: string;
  shorts: string;
  shortsFar: string;
  frame: string;
  frameDark: string;
  accent: string;
  accentDark: string;
  wheels: string;
}

function paletteFor(appearance: RiderAppearance | undefined): RiderPalette {
  const colors = normalizeAppearance(appearance);
  return {
    jersey: colors.rider.jersey,
    jerseyDark: shadeHex(colors.rider.jersey, 0.82),
    helmet: colors.rider.helmet,
    helmetDark: shadeHex(colors.rider.helmet, 0.78),
    shorts: colors.rider.shorts,
    shortsFar: shadeHex(colors.rider.shorts, 0.72),
    frame: colors.bike.frame,
    frameDark: shadeHex(colors.bike.frame, 0.7),
    accent: colors.bike.accent,
    accentDark: shadeHex(colors.bike.accent, 0.72),
    wheels: colors.bike.wheels,
  };
}

function drawWheel(
  ctx: Ctx,
  cx: number,
  cy: number,
  angle: number,
  colors: RiderPalette,
): void {
  const rim = colors.wheels;
  for (let dy = -8; dy <= 8; dy++) {
    for (let dx = -8; dx <= 8; dx++) {
      const d2 = dx * dx + dy * dy;
      if (d2 <= 64 && d2 >= 49) {
        px(ctx, cx + dx, cy + dy, 1, 1, "#0b1019");
      } else if (d2 < 49 && d2 >= 36) {
        px(ctx, cx + dx, cy + dy, 1, 1, rim);
      }
    }
  }
  // Four thin spokes rotating with the wheel.
  for (let s = 0; s < 4; s++) {
    const a = angle + (s * Math.PI) / 4;
    for (let r = 2; r <= 5; r++) {
      px(
        ctx,
        cx + Math.round(Math.cos(a) * r),
        cy + Math.round(Math.sin(a) * r),
        1,
        1,
        "#8fa3be",
      );
    }
  }
  px(ctx, cx - 1, cy - 1, 2, 2, colors.accent);
}

function drawLeg(
  ctx: Ctx,
  hipX: number,
  hipY: number,
  crankX: number,
  crankY: number,
  angle: number,
  near: boolean,
  colors: RiderPalette,
): void {
  const pedX = crankX + Math.cos(angle) * 7;
  const pedY = crankY + Math.sin(angle) * 7;
  const kneeX = (hipX + pedX) / 2 + (near ? 5 : 4);
  const kneeY = (hipY + pedY) / 2 - 2;
  // Shorts / thigh.
  line(ctx, hipX, hipY, kneeX, kneeY, "#101624", near ? 5 : 4);
  line(ctx, hipX, hipY, kneeX, kneeY, near ? colors.shorts : colors.shortsFar, near ? 3 : 2);
  // Shin (with dark outline then skin).
  line(ctx, kneeX, kneeY, pedX, pedY, "#101624", 3);
  line(ctx, kneeX, kneeY, pedX, pedY, near ? "#e8b58b" : "#b28462", 1);
  // Sock + shoe.
  const sockX = Math.round(kneeX + (pedX - kneeX) * 0.78);
  const sockY = Math.round(kneeY + (pedY - kneeY) * 0.78);
  px(ctx, sockX - 1, sockY - 1, 3, 2, near ? "#e8ecf4" : "#9aa8ba");
  px(ctx, pedX - 1, pedY - 1, near ? 5 : 4, 2, near ? colors.accent : colors.accentDark);
  px(ctx, pedX - 1, pedY + 1, near ? 5 : 4, 1, "#0b1019");
}

// Draws Cade (the coffee-cup rider) in side view with position/ground origin
// parameters so both the full game scene and the pop-out HUD can reuse it.
// `appearance` carries the rider/bike colour document; omitted defaults to the
// standard palette so callers/tests that don't pass one keep rendering.
export function drawCadeRider(
  ctx: Ctx,
  b: Biome,
  visual: VisualState,
  t: number,
  x = BIKE_X,
  ground = ROAD_Y,
  slope = 0,
  scale = 1,
  appearance?: RiderAppearance,
): void {
  const colors = paletteFor(appearance);
  // Backdrops can leave a translucent alpha behind; the rider always paints
  // with the exact chosen appearance colours.
  ctx.globalAlpha = 1;
  const reduced = visual.reducedMotion;
  const moving = visual.moving;
  const wheelCenterY = ground - 8;
  const bob = moving && !reduced && Math.cos(visual.pedalAngle * 2) < -0.55 ? 1 : 0;

  // Lean the rider with the terrain slope and apply the pulled-back camera
  // scale around the tire contact point.
  const tilt = slope !== 0 ? -Math.atan(slope) : 0;
  const transform = tilt !== 0 || scale !== 1;
  if (transform) {
    ctx.save();
    ctx.translate(x, ground);
    if (tilt !== 0) ctx.rotate(tilt);
    if (scale !== 1) ctx.scale(scale, scale);
    ctx.translate(-x, -ground);
  }

  // Ground shadow.
  ctx.globalAlpha = 0.28;
  px(ctx, x - 28, ground - 1, 54, 3, "#000000");
  ctx.globalAlpha = 1;

  // Dust puffs behind rear wheel.
  if (moving && !reduced) {
    const phase = (visual.pedalAngle * 0.35) % 1;
    const dx = x - 27 - phase * 18;
    const dy = ground - 3 - phase * 6;
    px(ctx, dx, dy, 3, 2, b.id === "aurora" ? "rgba(220,240,255,0.42)" : "rgba(205,215,225,0.3)");
    px(ctx, dx - 5, dy - 2, 2, 1, b.id === "aurora" ? "rgba(220,240,255,0.22)" : "rgba(205,215,225,0.18)");
  }

  const rearX = x - 17;
  const frontX = x + 15;
  const crankX = x;
  const crankY = wheelCenterY;
  const seatX = x - 8;
  const seatY = wheelCenterY - 15 - bob;
  const headTopX = x + 12;
  const headTopY = wheelCenterY - 14 - bob;
  const hipX = x - 5;
  const hipY = wheelCenterY - 16 - bob;
  const shoulderX = x + 5;
  const shoulderY = wheelCenterY - 29 - bob;

  // Far leg sits behind the bike.
  drawLeg(ctx, hipX, hipY, crankX, crankY, visual.pedalAngle + Math.PI, false, colors);

  // Wheels.
  drawWheel(ctx, rearX, wheelCenterY, visual.wheelAngle, colors);
  drawWheel(ctx, frontX, wheelCenterY, visual.wheelAngle + 0.5, colors);

  // Frame (2px dark tube + 1px highlight gives pixel-art volume).
  const frameCol = colors.frame;
  const frameDark = "#0b1019";
  const tube = (x0: number, y0: number, x1: number, y1: number): void => {
    line(ctx, x0, y0, x1, y1, frameDark, 3);
    line(ctx, x0, y0, x1, y1, frameCol, 1);
  };
  tube(seatX, seatY, rearX, wheelCenterY);
  tube(seatX, seatY, crankX, crankY);
  tube(crankX, crankY, rearX, wheelCenterY);
  tube(seatX, seatY, headTopX, headTopY);
  tube(headTopX, headTopY, crankX, crankY);
  tube(headTopX, headTopY, frontX, wheelCenterY);

  // Chainring + crank arms.
  pixelCircle(ctx, crankX, crankY, 4, "#0b1019");
  pixelCircle(ctx, crankX, crankY, 3, frameCol);
  pixelCircle(ctx, crankX, crankY, 1, colors.accent);
  const nearPedalX = crankX + Math.cos(visual.pedalAngle) * 7;
  const nearPedalY = crankY + Math.sin(visual.pedalAngle) * 7;
  line(ctx, crankX, crankY, nearPedalX, nearPedalY, "#dbe4ee", 1);
  const farPedalX = crankX + Math.cos(visual.pedalAngle + Math.PI) * 7;
  const farPedalY = crankY + Math.sin(visual.pedalAngle + Math.PI) * 7;
  line(ctx, crankX, crankY, farPedalX, farPedalY, "#6f7c8e", 1);

  // Saddle + handlebars/stem.
  px(ctx, seatX - 5, seatY - 2, 8, 3, "#101624");
  px(ctx, seatX - 4, seatY - 3, 5, 2, "#253047");
  line(ctx, headTopX, headTopY, x + 13, wheelCenterY - 21, "#101624", 2);
  line(ctx, x + 8, wheelCenterY - 21, x + 21, wheelCenterY - 22, "#101624", 2);
  px(ctx, x + 19, wheelCenterY - 23, 4, 3, "#101624");
  px(ctx, x + 20, wheelCenterY - 22, 2, 1, colors.accent);
  px(ctx, x + 19, wheelCenterY - 20, 3, 2, "#101624");

  // Far arm to handlebar (mostly hidden behind torso).
  line(ctx, shoulderX + 1, shoulderY + 3, x + 13, wheelCenterY - 19, "#b28462", 2);

  // Torso: slightly forward-leaning jersey silhouette with dark outline.
  const torsoRows = 12;
  const jersey = colors.jersey;
  const jerseyDark = colors.jerseyDark;
  const stripe = colors.helmet;
  for (let i = 0; i < torsoRows; i++) {
    const f = i / (torsoRows - 1);
    const cx = Math.round(hipX + (shoulderX - hipX) * f);
    const cy = Math.round(hipY + (shoulderY - hipY) * f);
    const half = 4 - Math.round(f * 1);
    px(ctx, cx - half - 1, cy, half * 2 + 3, 1, "#101624");
    px(ctx, cx - half, cy, half * 2 + 1, 1, jersey);
    px(ctx, cx - half, cy, 1, 1, jerseyDark);
    if (i === 4 || i === 5) px(ctx, cx - half + 1, cy, half * 2 - 1, 1, stripe);
    if (i === 8) px(ctx, cx + 1, cy, 2, 1, colors.accent);
  }

  // Near leg in front of the frame.
  drawLeg(ctx, hipX, hipY, crankX, crankY, visual.pedalAngle, true, colors);

  // Near arm: sleeve + forearm reaching to the bar.
  const elbowX = x + 12;
  const elbowY = wheelCenterY - 24;
  line(ctx, shoulderX, shoulderY + 2, elbowX, elbowY, "#101624", 4);
  line(ctx, shoulderX, shoulderY + 2, elbowX, elbowY, colors.jerseyDark, 2);
  line(ctx, elbowX, elbowY, x + 19, wheelCenterY - 21, "#101624", 3);
  line(ctx, elbowX, elbowY, x + 19, wheelCenterY - 21, "#e8b58b", 1);
  px(ctx, x + 18, wheelCenterY - 22, 4, 4, "#101624");
  px(ctx, x + 19, wheelCenterY - 21, 2, 2, "#f1c7a1");

  // Head is Cade's little coffee-cup mascot head, with handle + steam.
  const headX = shoulderX + 4;
  const headY = shoulderY - 7;
  const cupCream = "#f1e4cf";
  const cupShade = "#cbb89d";
  const cupSleeve = colors.jersey;
  const cupSleeve2 = colors.helmet;

  // Neck.
  px(ctx, headX - 2, headY + 3, 4, 3, "#e8b58b");
  px(ctx, headX - 2, headY + 3, 4, 1, "#101624");

  // Handle on the back (left) side of the mug.
  px(ctx, headX - 8, headY - 3, 4, 2, "#101624");
  px(ctx, headX - 9, headY - 2, 2, 5, "#101624");
  px(ctx, headX - 8, headY + 3, 4, 2, "#101624");
  px(ctx, headX - 8, headY - 2, 2, 1, cupCream);
  px(ctx, headX - 8, headY - 1, 1, 3, cupCream);
  px(ctx, headX - 8, headY + 2, 2, 1, cupCream);
  px(ctx, headX - 7, headY - 1, 1, 3, cupShade);

  // Steaming fresh coffee.
  if (!reduced) {
    const s = Math.round(Math.sin(t * 4.2) * 1);
    px(ctx, headX - 3 + s, headY - 12, 2, 1, "rgba(232,240,250,0.5)");
    px(ctx, headX - 2 - s, headY - 10, 1, 2, "rgba(232,240,250,0.38)");
    px(ctx, headX + 1 + s, headY - 11, 1, 1, "rgba(232,240,250,0.42)");
  } else {
    px(ctx, headX - 2, headY - 11, 2, 1, "rgba(232,240,250,0.4)");
  }

  // Helmet (coffee-cup lid/rim) uses the rider helmet colour.
  px(ctx, headX - 6, headY - 7, 13, 3, "#101624");
  px(ctx, headX - 5, headY - 6, 11, 2, colors.helmet);
  px(ctx, headX - 4, headY - 6, 6, 1, colors.helmetDark);
  px(ctx, headX - 1, headY - 7, 3, 1, colors.accent);

  // Tapered cup body with dark pixel outline.
  for (let i = 0; i < 11; i++) {
    const y = headY - 4 + i;
    const half = i < 6 ? 5 : 4;
    px(ctx, headX - half - 1, y, half * 2 + 3, 1, "#101624");
    px(ctx, headX - half, y, half * 2 + 1, 1, cupCream);
    px(ctx, headX + half - 1, y, 2, 1, cupShade);
  }

  // Coffee sleeve band with tiny bean logo.
  px(ctx, headX - 5, headY - 1, 11, 4, cupSleeve);
  px(ctx, headX - 5, headY - 1, 11, 1, cupSleeve2);
  px(ctx, headX - 4, headY, 3, 2, colors.accent);
  px(ctx, headX - 3, headY, 1, 2, "#6b452d");
  px(ctx, headX + 1, headY, 1, 2, "#6b452d");
  px(ctx, headX + 3, headY, 2, 2, cupSleeve2);

  // Cute pixel eyes on the upper cup.
  px(ctx, headX - 2, headY - 4, 2, 2, "#101624");
  px(ctx, headX + 2, headY - 4, 2, 2, "#101624");
  px(ctx, headX - 2, headY - 4, 1, 1, "#e8ecf4");
  px(ctx, headX + 2, headY - 4, 1, 1, "#e8ecf4");

  // Effort speed lines — scale with smoothed power and speed.
  const energy = Math.max(visual.powerNorm * 0.85, visual.speedNorm * 0.7);
  if (moving && !reduced && energy > 0.3) {
    const strength = Math.min(1, (energy - 0.2) / 0.7);
    const lx = x - 40 - ((visual.pedalAngle * 8) % 16);
    const streak = effortColorForPower(visual.powerW);
    px(ctx, lx, wheelCenterY - 24, 8 + Math.round(strength * 8), 1, "rgba(232,236,244,0.5)");
    px(ctx, lx - 8, wheelCenterY - 16, 6 + Math.round(strength * 6), 1, "rgba(232,236,244,0.32)");
    if (strength > 0.45) {
      px(ctx, lx - 15, wheelCenterY - 9, 10, 1, streak);
      px(ctx, lx - 4, wheelCenterY - 30, 12, 1, "rgba(232,236,244,0.3)");
    }
  }

  if (transform) ctx.restore();
}

export function drawScene(
  ctx: Ctx,
  info: WorldInfo,
  visual: VisualState,
  t: number,
  scrollPx: number,
  appearance?: RiderAppearance,
): void {
  const layout = planScene(info, scrollPx);
  const b = info.biome;
  const { width: viewWidth, height: viewHeight } = layout.viewport;
  ctx.clearRect(0, 0, viewWidth, viewHeight);
  // All layers use the zoomed-out camera speed; the backdrop keeps its size so
  // the smaller rider/props read as a further-back view of the same world.
  drawSky(ctx, b, t, visual.reducedMotion, layout.scrollScaledPx);
  // One animation context drives every animated scenery painter (landmarks,
  // roadside elements, gateway signs). Elements receive no context in
  // reduced-motion mode so they hold their deterministic rest pose.
  const anim: ElementAnim = {
    t,
    scrollPx: layout.scrollScaledPx,
    reducedMotion: visual.reducedMotion,
  };
  // Side-view backdrop: terrain sits behind the taller sky and the ground.
  ctx.save();
  ctx.translate(0, layout.farShift);
  b.drawFar(ctx, layout.scrollScaledPx, ROAD_Y - 74, t, visual.reducedMotion);
  ctx.restore();
  px(ctx, 0, layout.farBase, viewWidth, viewHeight - layout.farBase, b.far2);
  drawProps(ctx, b, layout.props, anim);
  drawStartProps(ctx, b, layout.startProps, anim);
  drawLandmarkSign(ctx, b, layout.landmark, t, visual.reducedMotion);
  drawGround(ctx, b, layout);
  drawZoneSigns(ctx, b, layout.zoneSigns, layout.terrainLine);
  drawStreetSigns(ctx, b, layout.streetSigns);
  drawRouteGates(ctx, b, layout.gates, layout.terrainLine);
  drawBeans(ctx, layout.beans, t, visual.reducedMotion);
  // Cade leans to the local terrain slope under the bike, which is exactly
  // the visible ground tangent at BIKE_X.
  drawCadeRider(ctx, b, visual, t, BIKE_X, ROAD_Y, layout.slope, RIDER_SCALE, appearance);
  drawHeartbeatVignette(ctx, visual, t, viewWidth, viewHeight);
}
