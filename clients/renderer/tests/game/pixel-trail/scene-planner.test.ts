import { describe, expect, it } from "vitest";
import { BEAN_OFFSET_M, beanSlotsInRange } from "../../../src/game/pixel-trail/beans";
import { BIOMES } from "../../../src/game/pixel-trail/biomes";
import { CITY_TRAIL } from "../../../src/game/pixel-trail/biomes/city-trail";
import { MONTREAL_BIOME } from "../../../src/game/pixel-trail/biomes/montreal";
import { TORONTO_BIOME } from "../../../src/game/pixel-trail/biomes/toronto";
import { VANCOUVER_BIOME } from "../../../src/game/pixel-trail/biomes/vancouver";
import {
  BIKE_X,
  ROAD_Y,
  START_PROP_M,
  TRAIL_HEIGHT,
  TRAIL_VIEWPORT,
  TRAIL_WIDTH,
  TrailScenePlanner,
  planScene,
  terrainLineY,
  terrainSlope,
  terrainSurfaceY,
  terrainY,
  zoneAt,
} from "../../../src/game/pixel-trail/scene-planner";
import { TRAILS } from "../../../src/game/pixel-trail/trails";
import type { Biome, Trail, TrailSection, WorldInfo } from "../../../src/game/pixel-trail/types";
import { worldInfo } from "../../../src/game/pixel-trail/world";

const VIEW_SCALE = 0.8;
const PX_PER_M = 28 * VIEW_SCALE;
const DEFAULT_PROP_SPACING = 204;
const DASH_SPACING = 84 * VIEW_SCALE;
const DASH_STEP = Math.round(5 * VIEW_SCALE);
const DASH_OFFSET = 18 * VIEW_SCALE;
const DASH_COUNT = 14;
const DASH_LANES = 3;
const VERGE_SPACING = 64 * VIEW_SCALE;
const VERGE_OFFSET = 12 * VIEW_SCALE;
const VERGE_COUNT = 20;

const PROP_BASE_SCALE: Record<string, number> = {
  brew: 1.5,
  pine: 1.6,
  neon: 1.4,
  city: 1.35,
  toronto: 1.35,
  vancouver: 1.4,
  montreal: 1.35,
  forest: 1.6,
  alpine: 1.65,
  aurora: 1.65,
  flatlands: 1.45,
};

function propSpacingFor(biome: Biome): number {
  return biome.propSpacing ?? DEFAULT_PROP_SPACING;
}

function section(name: string, startM: number, endM: number, grade = 0): TrailSection {
  return { name, startM, endM, gainM: 0, maxGradePct: grade, minGradePct: grade };
}

function makeTrail(
  options: {
    distanceM?: number;
    gradePct?: number;
    sections?: TrailSection[];
    biome?: Biome;
    streets?: Trail["streets"];
  } = {},
): Trail {
  const distanceM = options.distanceM ?? 400;
  const gradePct = options.gradePct ?? 4;
  const sections = options.sections ?? [section("All", 0, distanceM, gradePct)];
  return {
    id: "synthetic-trail",
    name: "Synthetic Trail",
    tagline: "",
    difficulty: "Easy",
    biome: options.biome ?? TRAILS[0].biome,
    distanceM,
    elevationGainM: 0,
    maxGradePct: gradePct,
    estimatedMin: 1,
    accent: "#ffffff",
    sections,
    ...(options.streets ? { streets: options.streets } : {}),
    elevationAt: (m) => (Math.max(0, Math.min(distanceM, m)) * gradePct) / 100,
    gradePctAt: () => gradePct,
  };
}

function infoAt(trail: Trail, distanceM = 0): WorldInfo {
  return worldInfo(trail, distanceM);
}

function wrapMod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

const TAU = Math.PI * 2;
const WORLD_PX_PER_M = 28 * VIEW_SCALE;

// Route whose elevation profile varies smoothly ahead/behind the rider, with
// elevation and grade kept consistent so the planner can integrate the
// world-anchored terrain shape. Grade stays below the ±7.5% visual clamp.
function waveTrail(biome: Biome = TRAILS[0]!.biome, distanceM = 400): Trail {
  const amplitudeM = 2;
  const wavelengthM = 180;
  const elevation = (m: number): number =>
    amplitudeM * Math.sin((TAU * m) / wavelengthM);
  const trail = makeTrail({ distanceM, gradePct: 0, biome });
  trail.elevationAt = (m) => {
    const d = Math.max(0, Math.min(distanceM, m));
    return elevation(d) - elevation(0);
  };
  trail.gradePctAt = (m) => {
    const d = Math.max(0, Math.min(distanceM, m));
    return 100 * ((amplitudeM * TAU) / wavelengthM) * Math.cos((TAU * d) / wavelengthM);
  };
  return trail;
}

// Rolling but strictly uphill route: grade oscillates ~1.4%..6.6% (never
// negative, never hitting the clamp), so the rider's elevation rises
// monotonically while the local incline keeps changing.
function rollingClimbTrail(biome: Biome): Trail {
  const distanceM = 400;
  const baseGradePct = 4;
  const amplitudeM = 0.5;
  const wavelengthM = 120;
  const elevation = (m: number): number =>
    (baseGradePct * m) / 100 + amplitudeM * Math.sin((TAU * m) / wavelengthM);
  const trail = makeTrail({ distanceM, gradePct: 0, biome });
  trail.elevationAt = (m) => {
    const d = Math.max(0, Math.min(distanceM, m));
    return elevation(d) - elevation(0);
  };
  trail.gradePctAt = (m) => {
    const d = Math.max(0, Math.min(distanceM, m));
    return (
      baseGradePct +
      100 * ((amplitudeM * TAU) / wavelengthM) * Math.cos((TAU * d) / wavelengthM)
    );
  };
  return trail;
}

describe("terrain and zone helpers", () => {
  it("terrainSlope scales grade and clamps to +/-0.18 for steep mountains", () => {
    expect(terrainSlope(0)).toBe(0);
    expect(terrainSlope(5)).toBeCloseTo(0.12, 12);
    expect(terrainSlope(-5)).toBeCloseTo(-0.12, 12);
    expect(terrainSlope(2.5)).toBeCloseTo(0.06, 12);
    expect(terrainSlope(7.5)).toBeCloseTo(0.18, 12);
    expect(terrainSlope(10)).toBe(0.18);
    expect(terrainSlope(100)).toBe(0.18);
    expect(terrainSlope(-10)).toBe(-0.18);
    expect(terrainSlope(-100)).toBe(-0.18);
  });

  it("terrainY pivots the road at the bike contact point", () => {
    for (const slope of [0, 0.1, -0.13]) {
      expect(terrainY(BIKE_X, slope)).toBe(ROAD_Y);
    }
    expect(terrainY(100, 0)).toBe(ROAD_Y);
    expect(terrainY(BIKE_X + 100, 0.1)).toBeCloseTo(ROAD_Y - 10, 12);
    expect(terrainY(BIKE_X - 100, 0.1)).toBeCloseTo(ROAD_Y + 10, 12);
    // Positive slope raises the ground ahead (smaller y); negative lowers it.
    expect(terrainY(BIKE_X + 100, -0.1)).toBeCloseTo(ROAD_Y + 10, 12);
    expect(terrainY(BIKE_X + 200, -0.1)).toBeGreaterThan(terrainY(BIKE_X + 100, -0.1));
  });

  it("zoneAt maps distances to 0-based section indexes with half-open bounds", () => {
    const trail = makeTrail({
      distanceM: 400,
      gradePct: 0,
      sections: [section("A", 0, 100), section("B", 100, 250), section("C", 250, 400)],
    });
    const info = infoAt(trail);
    expect(zoneAt(info, 0)).toBe(0);
    expect(zoneAt(info, 99.999)).toBe(0);
    expect(zoneAt(info, 100)).toBe(1);
    expect(zoneAt(info, 249.999)).toBe(1);
    expect(zoneAt(info, 250)).toBe(2);
    expect(zoneAt(info, 399.999)).toBe(2);
    // At or past the finish, clamp to the final zone.
    expect(zoneAt(info, 400)).toBe(2);
    expect(zoneAt(info, 10_000)).toBe(2);
  });
});

describe("planScene layout basics", () => {
  const trail = makeTrail({ distanceM: 400, gradePct: 4 });
  const info = infoAt(trail, 60);

  it("is deterministic and deep-equal across calls", () => {
    const a = planScene(info, 1234.5);
    const b = planScene(info, 1234.5);
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
    expect(a.props).not.toBe(b.props);
    expect(a.gates).not.toBe(b.gates);
    expect(a.beans).not.toBe(b.beans);
    expect(a.roadDashes).not.toBe(b.roadDashes);
    expect(a.verges).not.toBe(b.verges);
  });

  it("uses the 480x270 default viewport and derives slope/scroll/far fields", () => {
    expect(TRAIL_WIDTH).toBe(480);
    expect(TRAIL_HEIGHT).toBe(270);
    expect(TRAIL_VIEWPORT).toEqual({ width: 480, height: 270 });
    expect(ROAD_Y).toBe(188);
    expect(BIKE_X).toBe(158);

    const scrollPx = 1234.5;
    const layout = planScene(info, scrollPx);
    expect(layout.viewport).toEqual(TRAIL_VIEWPORT);
    expect(layout.slope).toBe(terrainSlope(4));
    expect(layout.slope).toBeCloseTo(0.096, 12);
    expect(layout.scrollScaledPx).toBeCloseTo(scrollPx * VIEW_SCALE, 12);
    // farShift = 74 + round(0.096 * 72) = 74 + 7 = 81
    expect(layout.farShift).toBe(81);
    expect(layout.farBase).toBe(ROAD_Y + 7);
  });

  it("derives far backdrop shift for flat and descending grades", () => {
    const flat = planScene(infoAt(makeTrail({ gradePct: 0 })), 0);
    expect(flat.slope).toBe(0);
    expect(flat.farShift).toBe(74);
    expect(flat.farBase).toBe(ROAD_Y);

    const descent = planScene(infoAt(makeTrail({ gradePct: -4 })), 0);
    expect(descent.slope).toBeCloseTo(-0.096, 12);
    expect(descent.farShift).toBe(67);
    expect(descent.farBase).toBe(ROAD_Y - 7);
  });

  it("echoes a custom viewport and uses its width for culling", () => {
    const viewport = { width: 300, height: 180 };
    const layout = planScene(info, 0, viewport);
    expect(layout.viewport).toEqual(viewport);
    for (const prop of layout.props) expect(prop.x).toBeLessThanOrEqual(300 + 95);
    for (const bean of layout.beans) expect(bean.x).toBeLessThanOrEqual(300 + 10);
    for (const gate of layout.gates) expect(gate.x).toBeLessThanOrEqual(300 + 60);
    for (const dash of layout.roadDashes) expect(dash.lanes[0].x).toBeLessThanOrEqual(300 + 30);
    for (const verge of layout.verges) expect(verge.x).toBeLessThanOrEqual(300 + 8);
  });
});

describe("world-anchored terrain: hills slide into view and Cade matches the road", () => {
  it("slides the terrain profile with scroll instead of re-tilting around the bike", () => {
    const trail = waveTrail();
    const d1 = 60;
    const d2 = 65;
    const layout1 = planScene(infoAt(trail, d1), d1 * 28);
    const layout2 = planScene(infoAt(trail, d2), d2 * 28);

    // Rider lean follows the local grade at each position and really changes.
    expect(layout1.slope).toBeCloseTo(terrainSlope(trail.gradePctAt(d1)), 12);
    expect(layout2.slope).toBeCloseTo(terrainSlope(trail.gradePctAt(d2)), 12);
    expect(Math.abs(layout2.slope - layout1.slope)).toBeGreaterThan(0.01);

    // The ground curve is pinned to ROAD_Y at the wheel contact and its local
    // tangent there equals the slope handed to Cade's lean.
    for (const layout of [layout1, layout2]) {
      expect(terrainLineY(layout.terrainLine, BIKE_X)).toBeCloseTo(ROAD_Y, 9);
      const eps = 1;
      const tangent =
        (terrainLineY(layout.terrainLine, BIKE_X - eps) -
          terrainLineY(layout.terrainLine, BIKE_X + eps)) /
        (2 * eps);
      expect(tangent).toBeCloseTo(layout.slope, 3);
      expect(layout.terrainLine.length).toBeGreaterThan(10);
      for (const point of layout.terrainLine) {
        expect(Number.isFinite(point.x)).toBe(true);
        expect(Number.isFinite(point.y)).toBe(true);
      }
    }

    // World-anchored: the same stretch of terrain slides left by the scroll
    // delta ((d2-d1) metres * WORLD_PX_PER_M) and keeps its shape; its vertical
    // offset is one constant camera shift from the rider's elevation change.
    const shift = (d2 - d1) * WORLD_PX_PER_M;
    const diffs: number[] = [];
    for (let x = shift + 20; x <= 460; x += 20) {
      diffs.push(
        terrainLineY(layout2.terrainLine, x - shift) -
          terrainLineY(layout1.terrainLine, x),
      );
    }
    expect(diffs.length).toBeGreaterThan(5);
    for (const diff of diffs) expect(diff).toBeCloseTo(diffs[0]!, 6);

    // And the visible shape is genuinely the upcoming profile, not just the
    // old live-slope pivot line: hills show ahead before the rider reaches them.
    let maxPivotDeviation = 0;
    for (let x = 20; x <= 460; x += 20) {
      maxPivotDeviation = Math.max(
        maxPivotDeviation,
        Math.abs(terrainLineY(layout1.terrainLine, x) - terrainY(x, layout1.slope)),
      );
    }
    expect(maxPivotDeviation).toBeGreaterThan(0.5);
  });

  it("keeps static props on the world terrain under their own x on every biome", () => {
    const fps = 60;
    const speedMps = 8;
    const frames = 70;
    for (const biome of BIOMES) {
      const trail = rollingClimbTrail(biome);
      let propIndex: number | null = null;
      let prevX: number | null = null;
      let prevBaseY: number | null = null;
      const slopes: number[] = [];
      const baseYs: number[] = [];
      for (let f = 0; f < frames; f++) {
        const d = 10 + (f * speedMps) / fps;
        const info = infoAt(trail, d);
        const layout = planScene(info, d * 28);
        slopes.push(layout.slope);
        if (propIndex === null) {
          expect(layout.props.length).toBeGreaterThan(0);
          propIndex = layout.props.reduce((a, b) => (b.x > a.x ? b : a)).index;
        }
        const prop = layout.props.find((p) => p.index === propIndex);
        expect(prop, `${biome.id} tracked prop stays in view`).toBeDefined();
        if (!prop) continue;
        if (prevX !== null) expect(prop.x).toBeLessThan(prevX);
        prevX = prop.x;
        // Grounded on the world-anchored terrain under its footprint.
        const half = 24 * prop.scale;
        const expectedBaseY = Math.max(
          terrainSurfaceY(trail, d, prop.x - half),
          terrainSurfaceY(trail, d, prop.x),
          terrainSurfaceY(trail, d, prop.x + half),
        );
        expect(prop.baseY).toBeCloseTo(expectedBaseY, 9);
        if (prop.x - half > 0 && prop.x + half < 480) {
          const sampledBaseY = Math.max(
            terrainLineY(layout.terrainLine, prop.x - half),
            terrainLineY(layout.terrainLine, prop.x),
            terrainLineY(layout.terrainLine, prop.x + half),
          );
          expect(prop.baseY).toBeCloseTo(sampledBaseY, 2);
        }
        // While the route climbs (even with oscillating grade) the prop slides
        // monotonically down its hill: no up/down bounce from live slope noise.
        if (prevBaseY !== null) expect(prop.baseY).toBeGreaterThanOrEqual(prevBaseY - 1e-9);
        prevBaseY = prop.baseY;
        baseYs.push(prop.baseY);
      }
      expect(baseYs.length).toBe(frames);
      expect(Math.max(...slopes) - Math.min(...slopes)).toBeGreaterThan(0.015);
      expect(baseYs[baseYs.length - 1]! - baseYs[0]!).toBeGreaterThan(5);
    }
  });

  it("pins the ground curve to ROAD_Y and stays finite at start, mid-route, finish and loops", () => {
    for (const trail of TRAILS) {
      const samples = trail.distanceM > 2
        ? [0, trail.distanceM * 0.25, trail.distanceM * 0.5, trail.distanceM]
        : [0, trail.distanceM];
      for (const d of samples) {
        const layout = planScene(infoAt(trail, d), d * 28);
        expect(layout.slope).toBeCloseTo(terrainSlope(trail.gradePctAt(d)), 12);
        expect(terrainLineY(layout.terrainLine, BIKE_X)).toBeCloseTo(ROAD_Y, 9);
        for (const point of layout.terrainLine) {
          expect(Number.isFinite(point.y)).toBe(true);
          expect(Math.abs(point.y - ROAD_Y)).toBeLessThan(140);
        }
        for (const prop of layout.props) {
          expect(Number.isFinite(prop.baseY)).toBe(true);
          expect(prop.baseY).toBeGreaterThan(20);
          expect(prop.baseY).toBeLessThan(520);
        }
        for (const sign of layout.zoneSigns) expect(Number.isFinite(sign.baseY)).toBe(true);
        for (const sign of layout.streetSigns) expect(Number.isFinite(sign.baseY)).toBe(true);
        for (const bean of layout.beans) expect(Number.isFinite(bean.baseY)).toBe(true);
        for (const dash of layout.roadDashes) {
          for (const lane of dash.lanes) expect(Number.isFinite(lane.y)).toBe(true);
        }
      }
      // A lap wrap re-anchors the same profile at the start line on ROAD_Y.
      const finish = planScene(infoAt(trail, trail.distanceM), trail.distanceM * 28);
      const start = planScene(infoAt(trail, 0), 0);
      expect(terrainLineY(finish.terrainLine, BIKE_X)).toBeCloseTo(ROAD_Y, 9);
      expect(terrainLineY(start.terrainLine, BIKE_X)).toBeCloseTo(ROAD_Y, 9);
    }
  });

  it("keeps the backdrop pitch following the visible terrain rather than snapping to live grade", () => {
    const trail = waveTrail();
    const layout = planScene(infoAt(trail, 60), 60 * 28);
    const viewSlope =
      (terrainLineY(layout.terrainLine, 0) - terrainLineY(layout.terrainLine, 480)) /
      480;
    expect(layout.farShift).toBe(74 + Math.round(viewSlope * 72));
    // Near a crest the visible average slope differs from the instant grade
    // under the bike, so the backdrop eases with the hill sliding through.
    expect(Math.abs(viewSlope - layout.slope)).toBeGreaterThan(0.005);
  });
});

describe("route gates", () => {
  function expectGateDms(
    gates: { x: number; style: string }[],
    scrollPx: number,
    expected: { dM: number; style: string }[],
  ) {
    expect(gates.map((g) => g.style)).toEqual(expected.map((e) => e.style));
    const curM = scrollPx / 28;
    gates.forEach((gate, i) => {
      expect(gate.x).toBeCloseTo(BIKE_X + (expected[i].dM - curM) * PX_PER_M, 9);
    });
  }

  it("shows the start gate and nearby section arches, culling distant gates", () => {
    const trail = makeTrail({
      distanceM: 18,
      gradePct: 0,
      sections: [section("A", 0, 6), section("B", 6, 12), section("C", 12, 18)],
    });
    const info = infoAt(trail);

    const atStart = planScene(info, 0);
    expectGateDms(atStart.gates, 0, [
      { dM: 0, style: "start" },
      { dM: 6, style: "section" },
      { dM: 12, style: "section" },
    ]);

    // Mid-route: the start falls offscreen, the previous arch is still in the
    // left margin, and the finish enters on the right.
    const scrollPx = 12 * 28;
    const mid = planScene(info, scrollPx);
    expectGateDms(mid.gates, scrollPx, [
      { dM: 6, style: "section" },
      { dM: 12, style: "section" },
      { dM: 18, style: "finish" },
    ]);

    // Culling boundary: at 10 m the start gate is at -114 px (< -60) and gone.
    const scrollAt10 = 10 * 28;
    expectGateDms(planScene(info, scrollAt10).gates, scrollAt10, [
      { dM: 6, style: "section" },
      { dM: 12, style: "section" },
      { dM: 18, style: "finish" },
    ]);

    // Finish gate visible when riding through it.
    const atFinish = 18 * 28;
    expectGateDms(planScene(info, atFinish).gates, atFinish, [
      { dM: 12, style: "section" },
      { dM: 18, style: "finish" },
    ]);
  });

  it("culls all gates when the viewport is too narrow", () => {
    const trail = makeTrail({ distanceM: 18, gradePct: 0 });
    const layout = planScene(infoAt(trail), 0, { width: 50, height: 270 });
    expect(layout.gates).toEqual([]);
  });

  it("skips section arches within 1 m of the finish and at distance 0", () => {
    const trail = makeTrail({
      distanceM: 10,
      gradePct: 0,
      sections: [section("A", 0, 5), section("B", 5, 9.5), section("C", 9.5, 10)],
    });
    const layout = planScene(infoAt(trail), 0);
    expectGateDms(layout.gates, 0, [
      { dM: 0, style: "start" },
      { dM: 5, style: "section" },
      { dM: 10, style: "finish" },
    ]);
  });
});

describe("landmark postcard sign", () => {
  it("places the sign at the next landmark distance with terrain anchoring", () => {
    const trail = makeTrail({ distanceM: 5, gradePct: 4 });
    const info = infoAt(trail, 0);
    const layout = planScene(info, 0);
    const slope = terrainSlope(4);
    const sx = BIKE_X + info.nextLandmarkM * PX_PER_M;
    expect(info.nextLandmarkM).toBe(5);
    expect(layout.landmark).not.toBeNull();
    expect(layout.landmark?.x).toBeCloseTo(sx, 9);
    expect(layout.landmark?.x).toBeCloseTo(BIKE_X + 5 * PX_PER_M, 9);
    expect(layout.landmark?.baseY).toBeCloseTo(terrainY(sx + 1.5, slope), 9);
    expect(layout.landmark?.km).toBe(1);
  });

  it("culls the sign outside the viewport or near/at the finish", () => {
    const trail = makeTrail({ distanceM: 5, gradePct: 4 });

    // Width 100: sx = 294 > 100 + 30 -> culled.
    const narrow = planScene(infoAt(trail, 0), 0, { width: 100, height: 270 });
    expect(narrow.landmark).toBeNull();

    // Width 300: sx = 270 <= 300 + 30 -> visible.
    const wideEnough = planScene(infoAt(trail, 0), 0, { width: 300, height: 270 });
    expect(wideEnough.landmark?.x).toBeCloseTo(BIKE_X + 5 * PX_PER_M, 9);

    // remainingM <= 0.01 or nextLandmarkM <= 0 -> no sign.
    expect(planScene(infoAt(trail, 4.99), 0).landmark).toBeNull();
    expect(planScene(infoAt(trail, 5), 0).landmark).toBeNull();
    const noTarget = { ...infoAt(trail, 0), nextLandmarkM: 0 };
    expect(planScene(noTarget, 0).landmark).toBeNull();

    // Just before the cutoff the sign is still planned with fractional x so
    // it glides smoothly instead of stepping a logical pixel.
    const nearFinish = planScene(infoAt(trail, 4.989), 0);
    expect(nearFinish.landmark?.x).toBeCloseTo(BIKE_X + 0.011 * PX_PER_M, 9);
    expect(nearFinish.landmark?.baseY).toBeCloseTo(
      terrainY(BIKE_X + 0.011 * PX_PER_M + 1.5, terrainSlope(4)),
      9,
    );
  });

  it("culls the 1 km landmark on a full-length trail at the start", () => {
    const brew = TRAILS[0];
    const layout = planScene(infoAt(brew, 0), 0);
    expect(layout.landmark).toBeNull();
  });
});

describe("roadside props", () => {
  const trail = makeTrail({
    distanceM: 400,
    gradePct: 4,
    sections: [section("A", 0, 100), section("B", 100, 250), section("C", 250, 400)],
  });
  const info = infoAt(trail, 0);
  const slope = terrainSlope(4);
  const propSpacing = propSpacingFor(trail.biome);

  it("stay in bounds, sit on the terrain, and use valid zones/scales across a scroll sweep", () => {
    const width = 480;
    const observed = new Set<number>();
    let sawProps = false;

    for (let scrollPx = 0; scrollPx <= trail.distanceM * 28; scrollPx += 40) {
      const layout = planScene(info, scrollPx, { width, height: 270 });
      let prevIndex = -Infinity;
      for (const prop of layout.props) {
        sawProps = true;
        observed.add(prop.index);
        expect(prop.index).toBeGreaterThan(prevIndex);
        prevIndex = prop.index;
        expect(Number.isInteger(prop.index)).toBe(true);
        expect(prop.x).toBeGreaterThanOrEqual(-95);
        expect(prop.x).toBeLessThanOrEqual(width + 95);
        expect(Number.isFinite(prop.x)).toBe(true);
        expect(prop.baseY).toBeCloseTo(
          terrainY(prop.x, slope) + Math.abs(slope) * 24 * prop.scale,
          9,
        );
        expect(prop.zone).toBeGreaterThanOrEqual(0);
        expect(prop.zone).toBeLessThanOrEqual(trail.sections.length - 1);
        const clampedSlotM = Math.max(
          0,
          Math.min(trail.distanceM, (prop.index * propSpacing + 70) / 28),
        );
        expect(prop.zone).toBe(zoneAt(info, clampedSlotM));
        const base = PROP_BASE_SCALE[trail.biome.id];
        expect(prop.scale).toBeGreaterThanOrEqual(base * 0.9 - 1e-9);
        expect(prop.scale).toBeLessThanOrEqual(base * 1.12 + 1e-9);
      }
    }

    expect(sawProps).toBe(true);
    const sorted = [...observed].sort((a, b) => a - b);
    const min = sorted[0];
    const max = sorted[sorted.length - 1];
    expect(max - min + 1).toBeGreaterThan(sorted.length);
    // Deterministic hash gaps leave interior empty slots over the sweep.
    const gaps: number[] = [];
    for (let k = min; k <= max; k++) if (!observed.has(k)) gaps.push(k);
    expect(gaps.length).toBeGreaterThan(0);
    expect(gaps.some((k) => k > min && k < max)).toBe(true);
  });

  it("keeps slot positions and gaps deterministic while scrolling", () => {
    const viewport = { width: 480, height: 270 };
    const scrollA = 2000;
    const scrollB = 2100;
    const a = planScene(info, scrollA, viewport);
    const b = planScene(info, scrollB, viewport);
    expect(planScene(info, scrollA, viewport)).toEqual(a);

    const mapA = new Map(a.props.map((p) => [p.index, p]));
    const mapB = new Map(b.props.map((p) => [p.index, p]));
    const common = [...mapA.keys()].filter((k) => mapB.has(k));
    expect(common.length).toBeGreaterThan(0);
    for (const k of common) {
      const pa = mapA.get(k)!;
      const pb = mapB.get(k)!;
      // Scrolling 100 px moves world scenery left by 100 * VIEW_SCALE px.
      expect(pb.x).toBeCloseTo(pa.x - (scrollB - scrollA) * VIEW_SCALE, 9);
      const slotM = (k * propSpacing + 70) / 28;
      expect(pa.zone).toBe(pb.zone);
      expect(pa.scale).toBe(pb.scale);
      expect(pa.zone).toBe(zoneAt(info, Math.max(0, Math.min(trail.distanceM, slotM))));
    }
    // Gaps depend on the slot hash, not on scroll position: any slot index
    // visible in either plan is present in both iff it is not an empty gap.
    // Scrolling right can only add slots at the right edge and drop them left.
    const onlyB = [...mapB.keys()].filter((k) => !mapA.has(k));
    for (const k of onlyB) {
      expect(k).toBeGreaterThan(Math.max(...mapA.keys()));
    }
    const onlyA = [...mapA.keys()].filter((k) => !mapB.has(k));
    for (const k of onlyA) {
      expect(k).toBeLessThan(Math.min(...mapB.keys()));
    }
    const minB = Math.min(...mapB.keys());
    const maxB = Math.max(...mapB.keys());
    for (let k = minB; k <= maxB; k++) {
      const inA = mapA.has(k);
      const inB = mapB.has(k);
      // Interior slots in range of both plans agree on presence/absence.
      if (k >= Math.min(...mapA.keys()) && k <= Math.max(...mapA.keys())) {
        expect(inB).toBe(inA);
      }
    }
  });

  it("applies per-biome scale ranges", () => {
    for (const biome of BIOMES) {
      const t = makeTrail({ distanceM: 200, gradePct: 0, biome });
      const layout = planScene(infoAt(t, 0), 100, { width: 480, height: 270 });
      expect(layout.props.length).toBeGreaterThan(0);
      const base = PROP_BASE_SCALE[biome.id];
      for (const prop of layout.props) {
        expect(prop.scale).toBeGreaterThanOrEqual(base * 0.9 - 1e-9);
        expect(prop.scale).toBeLessThanOrEqual(base * 1.12 + 1e-9);
        expect(prop.zone).toBe(0);
      }
    }
  });
});

describe("grade-aware coffee beans", () => {
  it("places planned beans from the trail's deterministic schedule ahead of the bike", () => {
    const trail = makeTrail({ distanceM: 400, gradePct: 4 });
    const info = infoAt(trail, 0);
    const slope = terrainSlope(4);
    const pxPerM = PX_PER_M;

    for (const scrollPx of [0, 137, 500.5, 1234.5, 8000]) {
      for (const width of [480, 200]) {
        const layout = planScene(info, scrollPx, { width, height: 270 });
        const curM = scrollPx / 28;
        const fromM = curM + 12 / pxPerM;
        const toM = curM + (width + 10 - BIKE_X) / pxPerM;
        const expected = beanSlotsInRange(trail, fromM, toM)
          .map((slot) => {
            const x = BIKE_X + (slot.m - curM) * pxPerM;
            return { x, baseY: terrainY(x, slope), index: slot.index };
          })
          .filter((bean) => bean.x > BIKE_X + 12 && bean.x <= width + 10);
        expect(layout.beans).toEqual(expected);
        for (const bean of layout.beans) {
          expect(bean.x).toBeGreaterThan(BIKE_X + 12);
          expect(bean.x).toBeLessThanOrEqual(width + 10);
          expect(bean.baseY).toBeCloseTo(terrainY(bean.x, slope), 9);
          expect(Number.isInteger(bean.index)).toBe(true);
          expect(bean.index).toBeGreaterThanOrEqual(0);
        }
      }
    }

    // A short viewport sees fewer beans than a full one at the same position.
    const full = planScene(info, 0, { width: 480, height: 270 });
    const narrow = planScene(info, 0, { width: 200, height: 270 });
    expect(narrow.beans.length).toBeLessThanOrEqual(full.beans.length);
    expect(full.beans.length).toBeGreaterThan(0);
  });

  it("rations beans on flats/descents and showers them on steep, hard climbs", () => {
    const wall = section("Wall", 0, 2000, 6.5);
    wall.gainM = 130;
    const steep = makeTrail({
      distanceM: 2000,
      gradePct: 6.5,
      biome: BIOMES[0],
      sections: [wall],
    });
    const flatSection = section("Flat", 0, 2000, 0);
    flatSection.minGradePct = 0;
    const flat = makeTrail({ distanceM: 2000, gradePct: 0, sections: [flatSection] });
    const descentSection = { ...section("Down", 0, 2000, 0), maxGradePct: 0.2, minGradePct: -3 };
    const descent = makeTrail({ distanceM: 2000, gradePct: -3, sections: [descentSection] });
    const count = (trail: Trail): number => beanSlotsInRange(trail, 0, trail.distanceM).length;

    expect(count(steep)).toBeGreaterThan(count(flat) * 5);
    expect(count(steep)).toBeGreaterThan(count(descent) * 8);
    expect(count(flat)).toBeLessThan(20);
    expect(count(steep)).toBeGreaterThan(60);
  });

  it("slides bean positions with scroll and never places one behind the bike", () => {
    const trail = makeTrail({ distanceM: 400, gradePct: 6.5 });
    const info = infoAt(trail, 0);
    const slots = beanSlotsInRange(trail, 0, trail.distanceM);
    expect(slots.length).toBeGreaterThan(5);
    const target = slots[1];
    // Park the rider 6 m before the target slot so it is on screen ahead.
    const scrollA = (target.m - 6) * 28;
    const scrollB = scrollA + 40;
    const a = planScene(info, scrollA);
    const b = planScene(info, scrollB);
    const aTarget = a.beans.find((bean) => bean.index === target.index);
    const bTarget = b.beans.find((bean) => bean.index === target.index);
    expect(aTarget).toBeDefined();
    expect(aTarget?.x).toBeCloseTo(BIKE_X + 6 * PX_PER_M, 9);
    expect(bTarget?.x).toBeCloseTo(BIKE_X + 6 * PX_PER_M - 40 * VIEW_SCALE, 9);
    for (const bean of [...a.beans, ...b.beans]) {
      expect(bean.x).toBeGreaterThan(BIKE_X + 12);
      expect(bean.index).toBeGreaterThanOrEqual(0);
    }
    // Every planned bean sits at a schedule slot on the 20 m grid.
    for (const bean of a.beans) {
      const curM = scrollA / 28;
      const slotM = curM + (bean.x - BIKE_X) / PX_PER_M;
      expect((slotM - BEAN_OFFSET_M) / 20).toBeCloseTo(
        Math.round((slotM - BEAN_OFFSET_M) / 20),
        6,
      );
    }
  });
});

describe("street-name blades", () => {
  const trail = makeTrail({
    distanceM: 1000,
    gradePct: 0,
    sections: [section("Town", 0, 1000, 0)],
    streets: { intervalM: 100, offsetM: 50, names: ["Alpha St", "Beta Ave", "Gamma Rd"] },
  });
  const info = infoAt(trail, 0);
  // Park the rider 5 m before the street sign at 50 m.
  const scrollFor = (signM: number, leadM = 5): number => (signM - leadM) * 28;

  it("places signs on the street grid with cycling names and fractional glide", () => {
    const first = planScene(info, scrollFor(50));
    expect(first.streetSigns).toHaveLength(1);
    expect(first.streetSigns[0].index).toBe(0);
    expect(first.streetSigns[0].name).toBe("Alpha St");
    expect(first.streetSigns[0].x).toBeCloseTo(BIKE_X + 5 * PX_PER_M, 9);
    expect(first.streetSigns[0].baseY).toBeCloseTo(terrainY(first.streetSigns[0].x, 0), 9);

    // Names advance with each grid street and cycle when the list runs out.
    const expected: [number, string][] = [
      [150, "Beta Ave"],
      [250, "Gamma Rd"],
      [350, "Alpha St"],
      [450, "Beta Ave"],
      [950, "Alpha St"],
    ];
    for (const [signM, name] of expected) {
      const layout = planScene(info, scrollFor(signM));
      expect(layout.streetSigns).toHaveLength(1);
      expect(layout.streetSigns[0].name).toBe(name);
      expect(layout.streetSigns[0].index).toBe((signM - 50) / 100);
      expect(layout.streetSigns[0].x).toBeCloseTo(BIKE_X + 5 * PX_PER_M, 9);
    }

    // Scrolling slides the same blade at a fractional pixel position.
    const base = scrollFor(50);
    const a = planScene(info, base);
    const b = planScene(info, base + 17.5);
    expect(b.streetSigns[0].index).toBe(0);
    expect(b.streetSigns[0].x).toBeCloseTo(a.streetSigns[0].x - 17.5 * VIEW_SCALE, 9);
  });

  it("culls signs beyond the viewport or finish and handles trails without a grid", () => {
    // A narrow viewport hides the sign 5 m ahead (x = 270 > 100 + 90).
    const narrow = planScene(info, scrollFor(50), { width: 100, height: 270 });
    expect(narrow.streetSigns).toEqual([]);

    // No street sign is ever planned at or past the finish line.
    for (let scrollPx = 0; scrollPx <= 1000 * 28; scrollPx += 37) {
      const layout = planScene(info, scrollPx);
      for (const sign of layout.streetSigns) {
        expect(sign.index).toBeLessThanOrEqual(9);
        expect(50 + sign.index * 100).toBeLessThan(1000);
        expect(sign.x).toBeGreaterThanOrEqual(-90);
        expect(sign.x).toBeLessThanOrEqual(480 + 90);
      }
      if (scrollPx === 999 * 28) expect(layout.streetSigns).toEqual([]);
    }

    const noGrid = makeTrail({ distanceM: 1000, gradePct: 0 });
    expect(planScene(infoAt(noGrid, 0), 0).streetSigns).toEqual([]);
  });
});

describe("road dashes and verges", () => {
  const trail = makeTrail({ distanceM: 400, gradePct: 4 });
  const info = infoAt(trail, 0);
  const slope = terrainSlope(4);

  function expectedRoad(scrollPx: number, width: number, slopeValue: number) {
    const sc = scrollPx * VIEW_SCALE;
    const roadDashes = [];
    const firstDash =
      Math.floor((sc - BIKE_X - DASH_OFFSET - DASH_STEP * DASH_LANES) / DASH_SPACING) - 1;
    for (let j = 0; j < DASH_COUNT; j++) {
      const k = firstDash + j;
      const x = BIKE_X + k * DASH_SPACING + DASH_OFFSET - sc;
      if (x < -30 || x > width + 30) continue;
      const lanes = [];
      for (let i = 0; i < DASH_LANES; i++) {
        const dx = x + i * DASH_STEP;
        lanes.push({
          x: dx,
          y: terrainY(dx + DASH_STEP / 2, slopeValue) + 10,
          width: DASH_STEP,
        });
      }
      roadDashes.push({
        lanes,
        sheen: {
          x: x + Math.round(34 * VIEW_SCALE),
          y: terrainY(x + 38 * VIEW_SCALE, slopeValue) + 18,
          width: 6,
        },
        shadow: {
          x: x + Math.round(4 * VIEW_SCALE),
          y: terrainY(x + 13 * VIEW_SCALE, slopeValue) + 23,
          width: 15,
        },
      });
    }

    const verges = [];
    const firstVerge = Math.floor((sc - BIKE_X - VERGE_OFFSET) / VERGE_SPACING) - 1;
    for (let j = 0; j < VERGE_COUNT; j++) {
      const k = firstVerge + j;
      const x = BIKE_X + k * VERGE_SPACING + VERGE_OFFSET - sc;
      if (x < -8 || x > width + 8) continue;
      verges.push({
        x,
        topY: terrainY(x, slopeValue),
        variant: wrapMod(k, 4),
      });
    }
    return { roadDashes, verges };
  }

  it("matches the lane/sheen/shadow/verge formulas and culling bounds", () => {
    for (const scrollPx of [0, 137, 500.5, 1234.5, 13600]) {
      for (const width of [480, 200]) {
        const layout = planScene(info, scrollPx, { width, height: 270 });
        const expected = expectedRoad(scrollPx, width, slope);
        expect(layout.roadDashes).toEqual(expected.roadDashes);
        expect(layout.verges).toEqual(expected.verges);
      }
    }
  });

  it("keeps dashes and verges bounded, ordered, and within their spacing ranges", () => {
    for (const scrollPx of [0, 137, 500.5, 1234.5, 13600]) {
      const layout = planScene(info, scrollPx);
      expect(layout.roadDashes.length).toBeGreaterThan(0);
      expect(layout.roadDashes.length).toBeLessThanOrEqual(DASH_COUNT);
      let prevDashX = -Infinity;
      for (const dash of layout.roadDashes) {
        const x = dash.lanes[0].x;
        expect(x).toBeGreaterThanOrEqual(-30);
        expect(x).toBeLessThanOrEqual(480 + 30);
        if (prevDashX !== -Infinity) {
          const delta = x - prevDashX;
          expect(delta).toBeGreaterThanOrEqual(67);
          expect(delta).toBeLessThanOrEqual(68);
        }
        prevDashX = x;
        expect(dash.lanes).toHaveLength(DASH_LANES);
        dash.lanes.forEach((lane, i) => {
          expect(lane.x).toBe(x + i * DASH_STEP);
          expect(lane.width).toBe(DASH_STEP);
          expect(lane.y).toBeCloseTo(terrainY(lane.x + DASH_STEP / 2, slope) + 10, 9);
        });
        expect(dash.sheen.width).toBe(6);
        expect(dash.sheen.x).toBe(x + 27);
        expect(dash.sheen.y).toBeCloseTo(terrainY(x + 30.4, slope) + 18, 9);
        expect(dash.shadow.width).toBe(15);
        expect(dash.shadow.x).toBe(x + 3);
        expect(dash.shadow.y).toBeCloseTo(terrainY(x + 10.4, slope) + 23, 9);
      }

      expect(layout.verges.length).toBeGreaterThan(0);
      expect(layout.verges.length).toBeLessThanOrEqual(VERGE_COUNT);
      let prevVergeX = -Infinity;
      for (const verge of layout.verges) {
        expect(verge.x).toBeGreaterThanOrEqual(-8);
        expect(verge.x).toBeLessThanOrEqual(480 + 8);
        if (prevVergeX !== -Infinity) {
          const delta = verge.x - prevVergeX;
          expect(delta).toBeGreaterThanOrEqual(51);
          expect(delta).toBeLessThanOrEqual(52);
        }
        prevVergeX = verge.x;
        expect(verge.topY).toBeCloseTo(terrainY(verge.x, slope), 9);
        expect(Number.isInteger(verge.variant)).toBe(true);
        expect(verge.variant).toBeGreaterThanOrEqual(0);
        expect(verge.variant).toBeLessThanOrEqual(3);
      }
    }
  });

  it("cycles verge variants 0..3 for negative and positive slot indexes", () => {
    const layout = planScene(info, 0);
    const variants = layout.verges.map((v) => v.variant);
    for (let i = 1; i < variants.length; i++) {
      expect(variants[i]).toBe((variants[i - 1] + 1) % 4);
    }
    // The first visible verge at scroll 0 comes from slot k = -3 -> variant 1.
    expect(layout.verges[0].variant).toBe(1);
    expect(variants).toContain(0);
    expect(variants).toContain(3);
  });
});

describe("TrailScenePlanner facade", () => {
  it("mirrors planScene and the terrain/zone helpers", () => {
    const trail = makeTrail({
      distanceM: 400,
      gradePct: 4,
      sections: [section("A", 0, 100), section("B", 100, 250), section("C", 250, 400)],
    });
    const info = infoAt(trail, 120);
    const viewport = { width: 400, height: 240 };

    expect(TrailScenePlanner.plan(info, 777, viewport)).toEqual(
      planScene(info, 777, viewport),
    );
    expect(TrailScenePlanner.plan(info, 777)).toEqual(planScene(info, 777));
    expect(TrailScenePlanner.terrainSlope(4)).toBe(terrainSlope(4));
    expect(TrailScenePlanner.terrainY(250, 0.1)).toBe(terrainY(250, 0.1));
    expect(TrailScenePlanner.zoneAt(info, 120)).toBe(zoneAt(info, 120));
  });
});

describe("pre-zone warning signs", () => {
  const trail = makeTrail({
    distanceM: 400,
    gradePct: 2,
    sections: [
      { name: "Lizard Hill", startM: 0, endM: 100, gainM: 12, maxGradePct: 4.6, minGradePct: 2.0 },
      { name: "Calm Flat", startM: 100, endM: 200, gainM: 0, maxGradePct: 0.4, minGradePct: -0.3 },
      { name: "Toad Drop", startM: 200, endM: 300, gainM: 0, maxGradePct: 0.5, minGradePct: -4.2 },
      { name: "Home Stretch", startM: 300, endM: 400, gainM: 0, maxGradePct: 0.2, minGradePct: -0.1 },
    ],
  });
  const info = infoAt(trail, 0);
  const slope = terrainSlope(2);

  it("places one zone sign per section, 6 m before each boundary (opening zone at 4 m)", () => {
    const start = planScene(info, 0);
    expect(start.zoneSigns).toHaveLength(1);
    const first = start.zoneSigns[0];
    expect(first.title).toBe("Lizard Hill");
    expect(first.style).toBe("climb");
    expect(first.detail).toBe("CLIMB UP TO 4.6%");
    expect(first.x).toBeCloseTo(BIKE_X + 4 * PX_PER_M, 9);
    expect(first.baseY).toBeCloseTo(terrainY(first.x, slope), 9);

    const atBoundary = 194; // 200 - 6 m: Toad Drop sign sits right at the rider
    const mid = planScene(info, atBoundary * 28);
    const drop = mid.zoneSigns.find((s) => s.title === "Toad Drop");
    expect(drop).toBeDefined();
    expect(drop?.style).toBe("descent");
    expect(drop?.detail).toBe("DOWN TO 4.2%");
    expect(drop?.x).toBeCloseTo(BIKE_X, 9);
  });

  it("classifies flat zones and culls signs off screen", () => {
    const atFlat = 94 * 28; // 100 - 6 m: Calm Flat sign at the rider
    const layout = planScene(info, atFlat);
    const flat = layout.zoneSigns.find((s) => s.title === "Calm Flat");
    expect(flat?.style).toBe("zone");
    expect(flat?.detail).toBe("ZONE AHEAD");
    expect(flat?.x).toBeCloseTo(BIKE_X, 9);
    expect(layout.zoneSigns.some((s) => s.title === "Lizard Hill")).toBe(false);
    expect(layout.zoneSigns.some((s) => s.title === "Home Stretch")).toBe(false);
  });

  it("plans every zone sign as a neutral ZONE AHEAD on the dead-flat Flatlands of Bore", () => {
    const flat = TRAILS.find((t) => t.id === "flatlands-of-bore");
    expect(flat).toBeDefined();
    if (!flat) return;
    expect(flat.sections.length).toBe(6);
    for (const section of flat.sections) {
      const scrollPx = Math.max(0, section.startM - 6) * 28;
      const layout = planScene(worldInfo(flat, scrollPx / 28), scrollPx);
      expect(layout.slope).toBe(0);
      // farShift stays at the flat baseline (74) and no far tilt is applied.
      expect(layout.farShift).toBe(74);
      const sign = layout.zoneSigns.find((s) => s.title === section.name);
      expect(sign).toBeDefined();
      expect(sign?.style).toBe("zone");
      expect(sign?.detail).toBe("ZONE AHEAD");
    }
  });
});

describe("start-only city gateway signs", () => {
  it("places the city-name sign once at the start line, not in the scatter props", () => {
    const trail = makeTrail({ distanceM: 400, gradePct: 0, biome: TORONTO_BIOME });
    const info = infoAt(trail, 0);
    const layout = planScene(info, 0);
    expect(layout.startProps).toHaveLength(1);
    const sign = layout.startProps[0];
    expect(sign.id).toBe("toronto-sign");
    expect(sign.x).toBeCloseTo(BIKE_X + START_PROP_M * PX_PER_M, 9);
    expect(sign.scale).toBe(1.35);
    expect(sign.baseY).toBeCloseTo(terrainY(sign.x, 0), 9);

    // The gateway sign is never one of the repeating scattered props: the
    // Toronto catalog's only start placement is toronto-sign, and every prop
    // slot draws from the scatter pool.
    const startIds = TORONTO_BIOME.elements
      .filter((el) => el.placement === "start")
      .map((el) => el.id);
    expect(startIds).toEqual(["toronto-sign"]);
    expect(layout.props.length).toBeGreaterThan(0);
  });

  it("gives every city biome one start-only name sign and none to non-city biomes", () => {
    const expectStart = (biome: typeof TORONTO_BIOME, id: string): void => {
      const trail = makeTrail({ distanceM: 400, gradePct: 0, biome });
      const starts = planScene(infoAt(trail, 0), 0).startProps;
      expect(starts.map((p) => p.id)).toEqual([id]);
    };
    expectStart(TORONTO_BIOME, "toronto-sign");
    expectStart(VANCOUVER_BIOME, "vancouver-sign");
    expectStart(MONTREAL_BIOME, "montreal-sign");
    // London (internal id "city") joined the city gateway-sign group.
    expectStart(CITY_TRAIL, "london-sign");
    for (const biome of BIOMES) {
      if (["city", "toronto", "vancouver", "montreal"].includes(biome.id)) continue;
      const trail = makeTrail({ distanceM: 400, gradePct: 0, biome });
      expect(planScene(infoAt(trail, 0), 0).startProps).toEqual([]);
    }
  });

  it("culls the gateway sign once the rider has left the start", () => {
    const trail = makeTrail({ distanceM: 400, gradePct: 0, biome: TORONTO_BIOME });
    const info = infoAt(trail, 0);
    // At 9 m before the sign it sits 9 m ahead; at 40 m it is far behind.
    expect(planScene(info, 6 * 28).startProps[0].x).toBeCloseTo(
      BIKE_X + (START_PROP_M - 6) * PX_PER_M,
      9,
    );
    expect(planScene(info, 60 * 28).startProps).toEqual([]);
    // A narrow viewport hides it when it would overlap the HUD edge.
    const narrow = planScene(info, 0, { width: 100, height: 270 });
    expect(narrow.startProps).toEqual([]);
    // Sloped terrain embeds the gateway base like other wide props.
    const sloped = makeTrail({ distanceM: 400, gradePct: 4, biome: VANCOUVER_BIOME });
    const steep = planScene(infoAt(sloped, 0), 0);
    const slope = terrainSlope(4);
    const p = steep.startProps[0];
    expect(p.baseY).toBeCloseTo(terrainY(p.x, slope) + Math.abs(slope) * 24 * p.scale, 9);
  });
});
