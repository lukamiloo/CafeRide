import { describe, expect, it } from "vitest";
import { BIOMES } from "../../../src/game/pixel-trail/biomes";
import { drawCadeRider, drawScene } from "../../../src/game/pixel-trail/renderer";
import {
  BIKE_X,
  ROAD_Y,
  planScene,
  terrainLineY,
  terrainSlope,
} from "../../../src/game/pixel-trail/scene-planner";
import { TRAILS } from "../../../src/game/pixel-trail/trails";
import type { Ctx, Trail, VisualState } from "../../../src/game/pixel-trail/types";
import { worldInfo } from "../../../src/game/pixel-trail/world";

const TAU = Math.PI * 2;

function recordingCtx(): { ctx: Ctx; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop as string];
      if (typeof prop === "string" && !["fillStyle", "font", "globalAlpha"].includes(prop)) {
        return (...args: unknown[]) => {
          calls.push([prop, ...args]);
          return { width: 8 };
        };
      }
      return undefined;
    },
    set(t, prop, value) {
      t[prop as string] = value;
      calls.push(["set", prop, value]);
      return true;
    },
  }) as unknown as Ctx;
  return { ctx, calls };
}

interface TextOp {
  text: string;
  // Global screen position and local position inside the active translate frame.
  x: number;
  y: number;
  lx: number;
  ly: number;
  tx: number;
  ty: number;
  font: unknown;
  color: unknown;
}

interface RectOp {
  lx: number;
  ly: number;
  lw: number;
  lh: number;
  // Active translate frame origin when the rect was painted.
  tx: number;
  ty: number;
  sx: number;
  sy: number;
  color: unknown;
}

// Recording 2D context that also tracks the current translation/scale, so tests
// can assert which local frame each fillRect / fillText was painted in.
function framingCtx(): { ctx: Ctx; texts: TextOp[]; rects: RectOp[] } {
  const texts: TextOp[] = [];
  const rects: RectOp[] = [];
  const target: Record<string, unknown> = {
    fillStyle: "#000",
    font: "",
    globalAlpha: 1,
    textAlign: "start",
    textBaseline: "alphabetic",
  };
  let tx = 0;
  let ty = 0;
  let sx = 1;
  let sy = 1;
  const stack: Array<{ tx: number; ty: number; sx: number; sy: number }> = [];
  const methods: Record<string, (...args: any[]) => unknown> = {
    save() {
      stack.push({ tx, ty, sx, sy });
    },
    restore() {
      const saved = stack.pop();
      if (saved) ({ tx, ty, sx, sy } = saved);
    },
    translate(x: number, y: number) {
      tx += x * sx;
      ty += y * sy;
    },
    scale(x: number, y: number) {
      sx *= x;
      sy *= y;
    },
    rotate() {},
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({
        lx: x,
        ly: y,
        lw: w,
        lh: h,
        tx,
        ty,
        sx,
        sy,
        color: target.fillStyle,
      });
    },
    fillText(text: string, x: number, y: number) {
      texts.push({
        text,
        x: tx + x * sx,
        y: ty + y * sy,
        lx: x,
        ly: y,
        tx,
        ty,
        font: target.font,
        color: target.fillStyle,
      });
    },
    measureText(text: string) {
      return { width: text.length * 4 };
    },
  };
  const ctx = new Proxy(target, {
    get(t, prop) {
      if (typeof prop === "string" && prop in methods) return methods[prop];
      if (prop in t) return t[prop as string];
      if (typeof prop === "string") return () => ({ width: 8 });
      return undefined;
    },
    set(t, prop, value) {
      t[prop as string] = value;
      return true;
    },
  }) as unknown as Ctx;
  return { ctx, texts, rects };
}

const VISUAL: VisualState = {
  powerW: 180,
  powerNorm: 0.45,
  cadenceRpm: 80,
  cadenceNorm: 0.67,
  speedMps: 8,
  speedNorm: 0.53,
  heartRateBpm: 130,
  heartRateNorm: 0.58,
  pedalAngle: 1.1,
  wheelAngle: 2.2,
  moving: true,
  reducedMotion: false,
};

describe("renderer keeps the incline coherent between ground and rider", () => {
  it("leans Cade exactly to the visible terrain tangent under the bike", () => {
    const neverest = TRAILS.find((trail) => trail.id === "mount-neverest");
    const london = TRAILS.find((trail) => trail.id === "city-trail");
    const flatlands = TRAILS.find((trail) => trail.id === "flatlands-of-bore");
    expect(neverest && london && flatlands).toBeTruthy();

    const cases: Array<[Trail, number]> = [
      [neverest!, 0],
      [neverest!, 6000],
      [neverest!, 12000],
      [london!, 400],
      [london!, 5200],
      [flatlands!, 5000],
    ];
    for (const [trail, d] of cases) {
      const info = worldInfo(trail, d);
      const layout = planScene(info, d * 28);
      // The rider's pitch input comes straight from the visible ground curve.
      expect(layout.slope).toBeCloseTo(terrainSlope(trail.gradePctAt(d)), 12);
      expect(terrainLineY(layout.terrainLine, BIKE_X)).toBeCloseTo(ROAD_Y, 9);
      const eps = 1;
      const visibleSlope =
        (terrainLineY(layout.terrainLine, BIKE_X - eps) -
          terrainLineY(layout.terrainLine, BIKE_X + eps)) /
        (2 * eps);
      expect(visibleSlope).toBeCloseTo(layout.slope, 3);

      const { ctx, calls } = recordingCtx();
      drawCadeRider(ctx, trail.biome, VISUAL, 0.7, BIKE_X, ROAD_Y, layout.slope);
      const rotates = calls.filter((call) => call[0] === "rotate");
      if (layout.slope === 0) {
        expect(rotates).toEqual([]);
      } else {
        expect(rotates).toHaveLength(1);
        expect(rotates[0]![1]).toBeCloseTo(-Math.atan(layout.slope), 12);
      }
    }

    // Mount Neverest opens on its flat 1.5 km warm-up with no climbing tilt.
    const start = planScene(worldInfo(neverest!, 0), 0);
    expect(start.slope).toBe(0);
    const dropAcrossView =
      terrainLineY(start.terrainLine, BIKE_X) -
      terrainLineY(start.terrainLine, 460);
    expect(Math.abs(dropAcrossView)).toBeLessThan(1e-9);
    // After the warm-up transition it still hits the brutal summit climb.
    const climb = planScene(worldInfo(neverest!, 19_500), 19_500 * 28);
    expect(climb.slope).toBeGreaterThan(0.15);
    const climbDrop =
      terrainLineY(climb.terrainLine, BIKE_X) -
      terrainLineY(climb.terrainLine, 460);
    expect(climbDrop).toBeGreaterThan(30);
  });

  it("draws every biome's curved scene at varying grades without errors", () => {
    for (const biome of BIOMES) {
      const trail = TRAILS.find((item) => item.biome.id === biome.id);
      expect(trail, `trail for ${biome.id}`).toBeDefined();
      for (const d of [0, Math.min(40, (trail?.distanceM ?? 1) * 0.5)]) {
        const info = worldInfo(trail!, d);
        const { ctx } = recordingCtx();
        expect(() => drawScene(ctx, info, VISUAL, 1.7, d * 28)).not.toThrow();
      }
    }
  });
});

// Short city trail with a rolling incline, a zone board on screen, a 1 km
// landmark board and street-name blades, so every fillText sign renderer runs.
function signingTrail(): Trail {
  const distanceM = 15;
  const biome = TRAILS.find((trail) => trail.id === "city-trail")!.biome;
  const amplitudeM = 0.25;
  const wavelengthM = 30;
  const elevation = (m: number): number =>
    amplitudeM * Math.sin((TAU * m) / wavelengthM);
  return {
    id: "sign-test",
    name: "Sign Test",
    tagline: "",
    difficulty: "Easy",
    biome,
    distanceM,
    elevationGainM: 0,
    maxGradePct: 5.3,
    estimatedMin: 1,
    accent: "#ffffff",
    sections: [
      { name: "Rolling", startM: 0, endM: distanceM, gainM: 1, maxGradePct: 2, minGradePct: 2 },
    ],
    streets: { intervalM: 5, offsetM: 2, names: ["Alpha St", "Beta Ave"] },
    elevationAt: (m) =>
      elevation(Math.max(0, Math.min(distanceM, m))) - elevation(0),
    gradePctAt: (m) => {
      const d = Math.max(0, Math.min(distanceM, m));
      return 100 * ((amplitudeM * TAU) / wavelengthM) * Math.cos((TAU * d) / wavelengthM);
    },
  };
}

function renderSigns(trail: Trail, d: number) {
  const layout = planScene(worldInfo(trail, d), d * 28);
  const rec = framingCtx();
  drawScene(rec.ctx, worldInfo(trail, d), VISUAL, 0.7, d * 28);
  return { layout, ...rec };
}

// Short rolling trail with two section boundaries so the start arch, section
// arches and checkered finish gantry are all on screen and on curved terrain.
function gatingTrail(): Trail {
  const distanceM = 12;
  const biome = TRAILS.find((trail) => trail.id === "city-trail")!.biome;
  const amplitudeM = 0.25;
  const wavelengthM = 30;
  const elevation = (m: number): number =>
    amplitudeM * Math.sin((TAU * m) / wavelengthM);
  return {
    id: "gate-test",
    name: "Gate Test",
    tagline: "",
    difficulty: "Easy",
    biome,
    distanceM,
    elevationGainM: 0,
    maxGradePct: 5.3,
    estimatedMin: 1,
    accent: "#ffffff",
    sections: [
      { name: "One", startM: 0, endM: 4, gainM: 1, maxGradePct: 2, minGradePct: 2 },
      { name: "Two", startM: 4, endM: 8, gainM: 1, maxGradePct: 2, minGradePct: 2 },
      { name: "Three", startM: 8, endM: 12, gainM: 1, maxGradePct: 2, minGradePct: 2 },
    ],
    elevationAt: (m) =>
      elevation(Math.max(0, Math.min(distanceM, m))) - elevation(0),
    gradePctAt: (m) => {
      const d = Math.max(0, Math.min(distanceM, m));
      return 100 * ((amplitudeM * TAU) / wavelengthM) * Math.cos((TAU * d) / wavelengthM);
    },
  };
}

function renderGates(trail: Trail, d: number) {
  const layout = planScene(worldInfo(trail, d), d * 28);
  const rec = framingCtx();
  drawScene(rec.ctx, worldInfo(trail, d), VISUAL, 0.7, d * 28);
  return { layout, ...rec };
}

describe("sign art and writing stay anchored together on inclines", () => {
  const trail = signingTrail();

  it("draws every sign's text and board inside the sign's own fractional anchor frame", () => {
    const d = 1;
    const { layout, texts, rects } = renderSigns(trail, d);
    expect(layout.zoneSigns).toHaveLength(1);
    expect(layout.landmark).not.toBeNull();
    expect(layout.streetSigns.length).toBeGreaterThan(0);

    const anchors = [
      ...layout.zoneSigns.map((s) => ({ kind: "zone", x: s.x, y: s.baseY })),
      ...(layout.landmark
        ? [{ kind: "landmark", x: layout.landmark.x, y: layout.landmark.baseY }]
        : []),
      ...layout.streetSigns.map((s) => ({ kind: "street", x: s.x, y: s.baseY })),
    ];
    // All labels that appear on this scene are expected.
    expect(texts.map((t) => t.text)).toEqual(
      expect.arrayContaining(["ROLLING", "CLIMB UP TO 2.0%", "KM 1", "ALPHA ST"]),
    );

    for (const text of texts) {
      const anchor = anchors.find(
        (a) => Math.abs(a.x - text.tx) < 1e-9 && Math.abs(a.y - text.ty) < 1e-9,
      );
      expect(anchor, `text "${text.text}" shares a sign anchor frame`).toBeDefined();
      // The anchor carries the true fractional screen position (subpixel glide).
      expect(text.tx).toBeCloseTo(anchor!.x, 12);
      expect(text.ty).toBeCloseTo(anchor!.y, 12);
      // Board / glyph / post art is painted in the exact same anchor frame.
      const frameRects = rects.filter((r) => r.tx === text.tx && r.ty === text.ty);
      expect(frameRects.length, `art shares the "${text.text}" frame`).toBeGreaterThan(3);
      // And its local geometry is on a pixel grid with the anchor frame.
      for (const rect of frameRects) expect(Number.isFinite(rect.ly)).toBe(true);
    }

    // The zone sign's anchor is genuinely fractional and moving with terrain.
    const zone = layout.zoneSigns[0]!;
    expect(Math.abs(zone.baseY - Math.round(zone.baseY))).toBeGreaterThan(1e-6);
    const zoneTitle = texts.find((t) => t.text === "ROLLING")!;
    expect(zoneTitle.tx).toBeCloseTo(zone.x, 12);
    expect(zoneTitle.ty).toBeCloseTo(zone.baseY, 12);
    expect(zoneTitle.lx).toBe(3);
    expect(zoneTitle.ly).toBe(-31);
  });

  it("locks zone board, glyph and writing together frame-to-frame while posts follow the terrain", () => {
    const d1 = 1;
    const d2 = 1.1;
    const r1 = renderSigns(trail, d1);
    const r2 = renderSigns(trail, d2);
    const title1 = r1.texts.find((t) => t.text === "ROLLING")!;
    const title2 = r2.texts.find((t) => t.text === "ROLLING")!;
    const zone1 = r1.layout.zoneSigns[0]!;
    const zone2 = r2.layout.zoneSigns[0]!;

    // Sign anchor glides at exact fractional scroll speed, following terrain y.
    expect(title1.tx).toBeCloseTo(zone1.x, 12);
    expect(title1.ty).toBeCloseTo(zone1.baseY, 12);
    expect(title2.tx).toBeCloseTo(zone2.x, 12);
    expect(title2.ty).toBeCloseTo(zone2.baseY, 12);
    expect(Math.abs(title2.tx - title1.tx)).toBeCloseTo(0.1 * 28 * 0.8, 9);
    expect(Math.abs(title2.ty - title1.ty)).toBeGreaterThan(1e-5);

    // Writing and board share identical local coordinates in both frames, so
    // the text cannot shimmer against its own board on the incline.
    expect([title2.lx, title2.ly, title2.font, title2.color]).toEqual([
      title1.lx,
      title1.ly,
      title1.font,
      title1.color,
    ]);
    const detail1 = r1.texts.find((t) => t.text === "CLIMB UP TO 2.0%")!;
    const detail2 = r2.texts.find((t) => t.text === "CLIMB UP TO 2.0%")!;
    expect(detail1.tx).toBeCloseTo(zone1.x, 12);
    expect(detail2.tx).toBeCloseTo(zone2.x, 12);
    expect(detail1.lx).toBe(3);
    expect(detail2.lx).toBe(3);
    // Same integer-local board row in both frames (boardTop -40 + 19).
    expect(detail1.ly).toBe(-21);
    expect(detail2.ly).toBe(-21);

    const frameRects = (r: ReturnType<typeof renderSigns>, t: TextOp) =>
      r.rects.filter((q) => q.tx === t.tx && q.ty === t.ty);
    // Board art is painted after the four post rects; everything from the
    // outline onward must be identical local pixels in both frames.
    const boardAndGlyph = (r: ReturnType<typeof renderSigns>, t: TextOp) => {
      const rects = frameRects(r, t);
      const outlineIdx = rects.findIndex((q) => q.lh === 27 && q.color === "#0a0e16");
      expect(outlineIdx).toBeGreaterThanOrEqual(0);
      return rects.slice(outlineIdx).map((q) => [q.lx, q.ly, q.lw, q.lh, q.color]);
    };
    expect(boardAndGlyph(r2, title2)).toEqual(boardAndGlyph(r1, title1));

    // Post feet keep reaching the world-anchored terrain under each post x in
    // both frames (1 px embedding), while the board/text anchor stays rigid.
    for (const [rendered, title] of [
      [r1, title1],
      [r2, title2],
    ] as const) {
      const posts = frameRects(rendered, title).filter(
        (q) => q.lw === 2 && q.lh > 8 && q.color === "#101624",
      );
      expect(posts).toHaveLength(2);
      for (const post of posts) {
        const terrainY = terrainLineY(rendered.layout.terrainLine, post.tx + post.lx);
        expect(post.ty + post.ly + post.lh).toBeCloseTo(terrainY + 1, 6);
      }
    }
  });

  it("keeps landmark and street-name sign text locked to their local boards while scrolling", () => {
    const d1 = 1;
    const d2 = 1.2;
    const r1 = renderSigns(trail, d1);
    const r2 = renderSigns(trail, d2);

    const landmark1 = r1.layout.landmark!;
    const landmark2 = r2.layout.landmark!;
    const km1 = r1.texts.find((t) => t.text === "KM 1")!;
    const km2 = r2.texts.find((t) => t.text === "KM 1")!;
    expect(km1.tx).toBeCloseTo(landmark1.x, 12);
    expect(km1.ty).toBeCloseTo(landmark1.baseY, 12);
    expect(km2.tx).toBeCloseTo(landmark2.x, 12);
    expect(km2.ty).toBeCloseTo(landmark2.baseY, 12);
    expect([km2.lx, km2.ly, km2.font, km2.color]).toEqual([
      km1.lx,
      km1.ly,
      km1.font,
      km1.color,
    ]);
    const landmarkLocalRects = (r: typeof r1, t: TextOp) =>
      r.rects
        .filter((q) => q.tx === t.tx && q.ty === t.ty)
        .map((q) => [q.lx, q.ly, q.lw, q.lh, q.color]);
    expect(landmarkLocalRects(r2, km2)).toEqual(landmarkLocalRects(r1, km1));
    // Landmark sign has fractional x/y anchors and its board moves with them.
    expect(km1.tx).toBeCloseTo(landmark1.x, 12);
    expect(Math.abs(km2.tx - km1.tx)).toBeCloseTo(0.2 * 28 * 0.8, 9);

    // The first street-name blade slides past; its board/text share one frame
    // and local coords across the pair of frames.
    const street1 = r1.layout.streetSigns[0]!;
    const street2 = r2.layout.streetSigns[0]!;
    expect(street1.index).toBe(street2.index);
    const label1 = r1.texts.find(
      (t) => t.tx === street1.x && t.ty === street1.baseY,
    )!;
    const label2 = r2.texts.find(
      (t) => t.tx === street2.x && t.ty === street2.baseY,
    )!;
    expect(label1).toBeDefined();
    expect(label2).toBeDefined();
    expect(label1.text).toBe(label2.text);
    expect([label2.lx, label2.ly, label2.font, label2.color]).toEqual([
      label1.lx,
      label1.ly,
      label1.font,
      label1.color,
    ]);
    expect(landmarkLocalRects(r2, label2)).toEqual(landmarkLocalRects(r1, label1));
    expect(Math.abs(label2.tx - label1.tx)).toBeCloseTo(0.2 * 28 * 0.8, 9);
  });

  it("keeps zone sign text on its anchor on real steep Mount Neverest and a descending London section", () => {
    const neverest = TRAILS.find((trail) => trail.id === "mount-neverest")!;
    const london = TRAILS.find((trail) => trail.id === "city-trail")!;
    for (const [trail, d] of [
      [neverest, 0],
      [neverest, 6794],
      [london, 400],
    ] as Array<[Trail, number]>) {
      const rendered = renderSigns(trail, d);
      if (trail === neverest && d === 6794) {
        expect(rendered.layout.zoneSigns.length).toBeGreaterThan(0);
      }
      for (const sign of rendered.layout.zoneSigns) {
        const signTexts = rendered.texts.filter(
          (t) => Math.abs(t.tx - sign.x) < 1e-9 && Math.abs(t.ty - sign.baseY) < 1e-9,
        );
        expect(signTexts.length, `${trail.id} zone sign text shares anchor`).toBeGreaterThanOrEqual(2);
        const frameRects = rendered.rects.filter(
          (r) => r.tx === sign.x && r.ty === sign.baseY,
        );
        expect(frameRects.length).toBeGreaterThan(4);
      }
    }
  });
});

describe("route gate art stays rigidly anchored to the sliding terrain", () => {
  const trail = gatingTrail();
  const POST_EMBED = 1;
  // Arch: 2 posts + 2 stripes + 2 plates + banner (bg, 2 trims, 2 side posts)
  // + 9 bunting pennants x 3 rects = 38. Finish: strip 6 + posts 2 + stripes 2
  // + plates 2 + checker board 17x3 = 51 + gold cap + bottom trim = 65.
  const gateRectCount = (style: string) => (style === "finish" ? 65 : 38);

  function gateFrame(rendered: ReturnType<typeof renderGates>, gate: { x: number; style: string }) {
    const anchorY = terrainLineY(rendered.layout.terrainLine, gate.x);
    const rects = rendered.rects.filter((r) => r.tx === gate.x && r.ty === anchorY);
    return { anchorY, rects };
  }

  // Rigid art (banner, checkers, bunting, strip, caps, side posts) never
  // changes local pixels; only the foot-tracking rects do (post/stripe heights
  // and the base plate row that follows the fractional terrain under its foot).
  function isFootRect(r: RectOp): boolean {
    return (
      (r.color === "#101624" && r.lw === 3) ||
      (r.lw === 1 && r.ly === -55) ||
      (r.color === "#0b1019" && r.lw === 9 && r.lh === 2)
    );
  }
  function rigidLocal(rects: RectOp[]) {
    return rects.filter((r) => !isFootRect(r)).map((r) => [r.lx, r.ly, r.lw, r.lh, r.color]);
  }

  function expectGateRigidOnTerrain(rendered: ReturnType<typeof renderGates>) {
    const terrain = rendered.layout.terrainLine;
    for (const gate of rendered.layout.gates) {
      const { anchorY, rects } = gateFrame(rendered, gate);
      expect(rects.length, `${gate.style} gate paints all art in its anchor frame`).toBe(
        gateRectCount(gate.style),
      );

      // Posts (3px dark) and base plates (9x2) reach the terrain under their
      // own foot, 1px embedded and fractionally placed (no absolute rounding).
      const posts = rects.filter((r) => r.color === "#101624" && r.lw === 3);
      expect(posts.map((p) => p.lx)).toEqual([-33, 30]);
      const plates = rects.filter((r) => r.color === "#0b1019" && r.lw === 9 && r.lh === 2);
      expect(plates.map((p) => p.lx)).toEqual([-36, 27]);
      for (const post of posts) {
        expect(post.ly).toBe(-58);
        const footX = post.tx + post.lx + 1.5;
        expect(post.ty + post.ly + post.lh).toBeCloseTo(
          terrainLineY(terrain, footX) + POST_EMBED,
          9,
        );
      }
      for (const plate of plates) {
        const footX = plate.tx + plate.lx + 4.5;
        expect(plate.ty + plate.ly + plate.lh).toBeCloseTo(
          terrainLineY(terrain, footX) + POST_EMBED,
          9,
        );
      }

      // Banner / checker board top sits a stable 58px above the terrain under
      // the gate centre; its frame carries the true fractional anchor y.
      const boardTop = rects.find(
        (r) =>
          r.ly === -58 && r.color === (gate.style === "finish" ? "#f1e4cf" : "#1a2236"),
      );
      expect(boardTop).toBeDefined();
      expect(boardTop!.ty).toBeCloseTo(anchorY, 12);
      expect(boardTop!.ty + boardTop!.ly - anchorY).toBeCloseTo(-58, 12);
      expect(boardTop!.tx).toBeCloseTo(gate.x, 12);

      // Checkered finish strip is part of the same frame and planted on the
      // terrain under the gate centre (local y = 2, 6, 10), not a separate
      // rounded baseline.
      if (gate.style === "finish") {
        const strip = rects.filter(
          (r) => r.lw === 4 && r.lh === 4 && r.ly >= 2 && r.ly <= 10,
        );
        expect(strip).toHaveLength(6);
        for (const cell of strip) {
          expect(cell.lx === -4 || cell.lx === 0).toBe(true);
          expect([2, 6, 10]).toContain(cell.ly);
          expect(cell.ty + cell.ly - terrainLineY(terrain, gate.x)).toBeCloseTo(cell.ly, 12);
        }
      }
    }
  }

  it("draws start, section and finish gates inside one fractional terrain anchor frame", () => {
    const rendered = renderGates(trail, 0.1);
    expect(rendered.layout.gates.map((g) => g.style)).toEqual([
      "start",
      "section",
      "section",
      "finish",
    ]);
    for (const gate of rendered.layout.gates) {
      const anchorY = terrainLineY(rendered.layout.terrainLine, gate.x);
      expect(Math.abs(anchorY - Math.round(anchorY))).toBeGreaterThan(1e-6);
      expect(Math.abs(gate.x - Math.round(gate.x))).toBeGreaterThan(1e-6);
    }
    expectGateRigidOnTerrain(rendered);
  });

  it("slides gate boards, strip and feet smoothly with terrain across fractional scroll steps", () => {
    const frames = [0.1, 0.11, 0.12, 0.13, 0.14, 0.15, 0.16].map((d) =>
      renderGates(trail, d),
    );
    for (const frame of frames) expectGateRigidOnTerrain(frame);

    const startFrames = frames.map((frame) => {
      const gate = frame.layout.gates[0]!;
      expect(gate.style).toBe("start");
      const { anchorY, rects } = gateFrame(frame, gate);
      const banner = rects.find((r) => r.color === "#1a2236" && r.lh === 12)!;
      return {
        anchorY,
        gateX: gate.x,
        bannerGlobalY: banner.ty + banner.ly,
        rigid: rigidLocal(rects),
      };
    });

    let sawSubpixelDx = false;
    let sawSubpixelDy = false;
    for (let i = 1; i < startFrames.length; i++) {
      const prev = startFrames[i - 1]!;
      const cur = startFrames[i]!;
      const dx = cur.gateX - prev.gateX;
      const dy = cur.anchorY - prev.anchorY;
      expect(Math.abs(dx)).toBeCloseTo(0.01 * 28 * 0.8, 9);
      expect(Math.abs(dy)).toBeGreaterThan(0);
      expect(Math.abs(dy)).toBeLessThan(1);
      if (Math.abs(dx - Math.round(dx)) > 1e-6) sawSubpixelDx = true;
      if (Math.abs(dy - Math.round(dy)) > 1e-6) sawSubpixelDy = true;
      // Banner top glides by the exact fractional terrain delta frame-to-frame,
      // so no 1px snap relative to the smoothly moving ground can appear.
      expect(cur.bannerGlobalY - prev.bannerGlobalY).toBeCloseTo(dy, 12);
      // Rigid banner/bunting rows stay identical inside their frame.
      expect(cur.rigid).toEqual(prev.rigid);
    }
    expect(sawSubpixelDx).toBe(true);
    expect(sawSubpixelDy).toBe(true);

    // Foot geometry is kept fractional (no local Math.round stepping): some
    // post height and some base plate row land off the integer pixel grid.
    const startRects = frames.map((frame) => gateFrame(frame, frame.layout.gates[0]!).rects);
    expect(
      startRects.some((rects) =>
        rects.some(
          (r) =>
            r.color === "#101624" &&
            r.lw === 3 &&
            Math.abs(r.lh - Math.round(r.lh)) > 1e-6,
        ),
      ),
    ).toBe(true);
    expect(
      startRects.some((rects) =>
        rects.some(
          (r) =>
            r.color === "#0b1019" &&
            r.lw === 9 &&
            Math.abs(r.ly - Math.round(r.ly)) > 1e-6,
        ),
      ),
    ).toBe(true);
  });

  it("keeps Mount Neverest and Pinewood Ultra gates locked on steep and descending terrain", () => {
    const neverest = TRAILS.find((t) => t.id === "mount-neverest")!;
    const pinewood = TRAILS.find((t) => t.id === "pinewood-ultra")!;
    for (const [realTrail, d, style] of [
      [neverest, 6799.6, "section"],
      [neverest, 15_599.6, "section"],
      [pinewood, 0.4, "start"],
      [pinewood, 0.52, "start"],
    ] as Array<[Trail, number, string]>) {
      const rendered = renderGates(realTrail, d);
      const gate = rendered.layout.gates.find((g) => g.style === style);
      expect(gate, `${realTrail.id} ${style} gate visible`).toBeDefined();
      const { anchorY } = gateFrame(rendered, gate!);
      expect(Math.abs(anchorY - Math.round(anchorY))).toBeGreaterThan(1e-6);
      expectGateRigidOnTerrain(rendered);
    }
  });
});
