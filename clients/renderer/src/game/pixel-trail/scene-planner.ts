// Pure, deterministic scene layout planner for the Free Ride pixel trail.
// Canvas-free: turns WorldInfo + scroll distance + viewport into typed positions
// consumed by renderer.ts (which only paints). The ground is the route's own
// elevation profile mapped into world coordinates, so hills slide into view as
// the rider travels; props/signs/gates are anchored to that terrain under their
// own x. Prop slots, landmark sign, route gates, golden beans and road marks
// keep their deterministic hash seeds/offsets.
import { beanSlotsInRange } from "./beans";
import { hash, wrapMod } from "./pixel";
import type { BiomeId, Trail, WorldInfo } from "./types";
import { VISUAL_PX_PER_M } from "./world";

export const TRAIL_WIDTH = 480;
export const TRAIL_HEIGHT = 270;
// Road sits a little higher than mid-canvas so the foreground owns more of the
// frame (less sky/backdrop) and taller roadside buildings have room to rise.
export const ROAD_Y = 188;
export const BIKE_X = 158;

// Local screen slope (dy/dx) per percent of grade, capped so steep 7.5%+
// mountain grades stay visibly pitched without becoming walls. The same
// clamped slope drives the world-anchored terrain profile (hill shapes slide
// into view) and Cade's lean (the road tangent under the bike).
const SLOPE_PER_PCT = 0.024;
const MAX_SLOPE = 0.18;

// Pulled-back side camera: world spacing and scroll scale by VIEW_SCALE so
// more of the route fits on screen. Cade is drawn smaller (RIDER_SCALE) while
// roadside buildings/trees are drawn larger (per-biome prop scale) so houses
// read at a believable scale relative to the rider.
const VIEW_SCALE = 0.8;
export const RIDER_SCALE = 0.64;
export const BEAN_SCALE = 0.9;
export const LANDMARK_SCALE = 1;
// Default scenery cadence; each biome may override with propSpacing to open
// up its own rhythm (more air between elements).
const SCENERY_SPACING = 204;
const SCENERY_GAP_CHANCE = 0.12;
const PROP_SCALE_BY_BIOME: Record<BiomeId, number> = {
  city: 1.35,
  brew: 1.5,
  pine: 1.6,
  aurora: 1.65,
  neon: 1.4,
  toronto: 1.35,
  vancouver: 1.4,
  montreal: 1.35,
  forest: 1.6,
  alpine: 1.65,
  flatlands: 1.45,
};

const DASH_SPACING = 84 * VIEW_SCALE;
const DASH_STEP = Math.round(5 * VIEW_SCALE);
const DASH_OFFSET = 18 * VIEW_SCALE;
const DASH_COUNT = 14;
const DASH_LANES = 3;
const VERGE_SPACING = 64 * VIEW_SCALE;
const VERGE_OFFSET = 12 * VIEW_SCALE;
const VERGE_COUNT = 20;
// World-anchored terrain: horizontal world scale in logical px per metre. The
// visual slope terrainSlope(g) is already a screen dy/dx, so integrating it
// along route metres and multiplying by px per metre gives the terrain height
// in screen pixels (a local grade of g% produces slope terrainSlope(g), the
// same pitch the rider leans to). Cached per trail.
const PX_PER_M_WORLD = VISUAL_PX_PER_M * VIEW_SCALE;
const TERRAIN_PROFILE_STEP_M = 2;
export const TERRAIN_SAMPLE_STEP_PX = 2;
// Sample beyond both viewport edges so signs/gates/props entering from the
// culling margins keep their posts planted on the real curve.
const TERRAIN_LINE_MARGIN_PX = 120;

export type GateStyle = "start" | "section" | "finish";

export interface SceneViewport {
  width: number;
  height: number;
}

export const TRAIL_VIEWPORT: SceneViewport = {
  width: TRAIL_WIDTH,
  height: TRAIL_HEIGHT,
};

export interface SceneGate {
  x: number;
  style: GateStyle;
}

export interface SceneProp {
  x: number;
  baseY: number;
  scale: number;
  index: number;
  zone: number;
}

// One-shot gateway scenery (city-name sign) placed near the start of each lap.
export interface SceneStartProp {
  x: number;
  baseY: number;
  scale: number;
  id: string;
  variant: number;
}

// Distance from the start line (metres) for start-only biome elements.
export const START_PROP_M = 9;

export interface SceneBean {
  x: number;
  baseY: number;
  index: number;
}

export interface SceneLandmark {
  x: number;
  baseY: number;
  km: number;
}

export interface SceneStreetSign {
  x: number;
  baseY: number;
  name: string;
  index: number;
}

export type ZoneSignStyle = "climb" | "descent" | "zone";

// Roadside warning sign placed just before a zone/climb starts, naming the
// upcoming area and its gradient so riders can prepare for what's ahead.
export interface SceneZoneSign {
  x: number;
  baseY: number;
  style: ZoneSignStyle;
  title: string;
  detail: string;
}

export interface SceneRoadMark {
  x: number;
  y: number;
  width: number;
}

export interface SceneRoadDash {
  lanes: SceneRoadMark[];
  sheen: SceneRoadMark;
  shadow: SceneRoadMark;
}

export interface SceneVerge {
  x: number;
  topY: number;
  variant: number;
}

export interface SceneLayout {
  viewport: SceneViewport;
  slope: number;
  scrollScaledPx: number;
  farShift: number;
  farBase: number;
  landmark: SceneLandmark | null;
  zoneSigns: SceneZoneSign[];
  streetSigns: SceneStreetSign[];
  gates: SceneGate[];
  props: SceneProp[];
  startProps: SceneStartProp[];
  beans: SceneBean[];
  roadDashes: SceneRoadDash[];
  verges: SceneVerge[];
  // World-anchored ground curve sampled across the viewport + culling margins.
  terrainLine: SceneTerrainPoint[];
}

export interface SceneTerrainPoint {
  x: number;
  y: number;
}

export function terrainSlope(gradePct: number): number {
  return Math.max(-MAX_SLOPE, Math.min(MAX_SLOPE, gradePct * SLOPE_PER_PCT));
}

export function terrainY(x: number, slope: number): number {
  return ROAD_Y - slope * (x - BIKE_X);
}

interface TerrainProfile {
  distanceM: number;
  stepM: number;
  // Clamped local screen slope (dy/dx) at each profile grid node.
  slopes: Float64Array;
  // Integral of slopes from the route start to each grid node.
  cumulative: Float64Array;
  // Exact shortcut for routes with one constant visual slope (flat/linear).
  constantSlope: number | null;
}

const terrainProfiles = new WeakMap<Trail, TerrainProfile>();

function terrainProfileFor(trail: Trail): TerrainProfile {
  const distanceM = Math.max(0, trail.distanceM);
  const cached = terrainProfiles.get(trail);
  if (cached && cached.distanceM === distanceM) return cached;
  const n = Math.max(1, Math.ceil(distanceM / TERRAIN_PROFILE_STEP_M));
  const stepM = distanceM > 0 ? distanceM / n : 1;
  const slopes = new Float64Array(n + 1);
  const cumulative = new Float64Array(n + 1);
  for (let i = 0; i <= n; i++) {
    slopes[i] = terrainSlope(trail.gradePctAt(Math.min(distanceM, i * stepM)));
  }
  let constantSlope = slopes[0] ?? 0;
  for (let i = 1; i <= n; i++) {
    const a = slopes[i - 1] ?? 0;
    const b = slopes[i] ?? 0;
    cumulative[i] = (cumulative[i - 1] ?? 0) + ((a + b) / 2) * stepM;
    if (b !== constantSlope) constantSlope = NaN;
  }
  const profile = {
    distanceM,
    stepM,
    slopes,
    cumulative,
    constantSlope: Number.isNaN(constantSlope) ? null : constantSlope,
  };
  terrainProfiles.set(trail, profile);
  return profile;
}

// Visual slope integral S(m) along the route. Past either route end the
// endpoint slope continues linearly so finite routes and loop resets stay
// continuous instead of flattening abruptly at the start/finish line.
function terrainIntegral(profile: TerrainProfile, m: number): number {
  const { distanceM, stepM, slopes, cumulative } = profile;
  if (distanceM <= 0) return 0;
  const firstSlope = slopes[0] ?? 0;
  const lastIdx = slopes.length - 1;
  const lastSlope = slopes[lastIdx] ?? 0;
  if (m <= 0) return firstSlope * m;
  if (m >= distanceM) {
    return (cumulative[lastIdx] ?? 0) + lastSlope * (m - distanceM);
  }
  const pos = m / stepM;
  const i = Math.min(slopes.length - 2, Math.floor(pos));
  const a = cumulative[i] ?? 0;
  const b = cumulative[i + 1] ?? 0;
  return a + (b - a) * (pos - i);
}

// World-anchored ground height at screen x: the route's visual elevation
// profile sampled at the world distance under x, shifted vertically so the
// rider's contact point (BIKE_X) always lands on ROAD_Y. Because the profile
// belongs to the route rather than the current grade, hills scroll across the
// viewport and props stay planted on the ground beneath their own x.
export function terrainSurfaceY(trail: Trail, riderM: number, x: number): number {
  const profile = terrainProfileFor(trail);
  if (profile.constantSlope !== null) {
    return ROAD_Y - profile.constantSlope * (x - BIKE_X);
  }
  const worldM = riderM + (x - BIKE_X) / PX_PER_M_WORLD;
  return (
    ROAD_Y -
    PX_PER_M_WORLD *
      (terrainIntegral(profile, worldM) - terrainIntegral(profile, riderM))
  );
}

// Interpolate the sampled ground polyline at any fractional screen x.
export function terrainLineY(line: readonly SceneTerrainPoint[], x: number): number {
  if (line.length === 0) return ROAD_Y;
  const first = line[0]!;
  const last = line[line.length - 1]!;
  if (line.length === 1 || x <= first.x) return first.y;
  if (x >= last.x) return last.y;
  const i = Math.min(
    line.length - 2,
    Math.max(0, Math.floor((x - first.x) / TERRAIN_SAMPLE_STEP_PX)),
  );
  const a = line[i]!;
  const b = line[i + 1]!;
  const span = b.x - a.x;
  return span === 0 ? b.y : a.y + ((b.y - a.y) * (x - a.x)) / span;
}

interface TerrainView {
  trail: Trail;
  riderM: number;
}

function groundY(view: TerrainView, x: number): number {
  return terrainSurfaceY(view.trail, view.riderM, x);
}

// Wide props are anchored at the lowest point of their footprint so the
// downhill edge never floats above a curved incline.
function propBaseY(view: TerrainView, x: number, scale: number): number {
  const half = 24 * scale;
  return Math.max(
    groundY(view, x - half),
    groundY(view, x),
    groundY(view, x + half),
  );
}

// Which route section a world distance falls in (0-based). Used to theme the
// roadside scenery per district so the route reads as distinct places on a map.
export function zoneAt(info: WorldInfo, worldM: number): number {
  const sections = info.trail.sections;
  for (let i = 0; i < sections.length; i++) {
    if (worldM >= sections[i].startM && worldM < sections[i].endM) return i;
  }
  return Math.max(0, sections.length - 1);
}

function planProps(
  info: WorldInfo,
  scrollPx: number,
  viewWidth: number,
  view: TerrainView,
): SceneProp[] {
  const b = info.biome;
  const spacing = b.propSpacing ?? SCENERY_SPACING;
  const margin = 110;
  const baseScale = PROP_SCALE_BY_BIOME[b.id] ?? 1.4;
  const currentM = scrollPx / VISUAL_PX_PER_M;
  const kMin = Math.floor((scrollPx - (BIKE_X + margin) / VIEW_SCALE) / spacing) - 1;
  const kMax =
    Math.ceil((scrollPx + (viewWidth - BIKE_X + margin) / VIEW_SCALE) / spacing) + 1;
  const props: SceneProp[] = [];
  for (let k = kMin; k <= kMax; k++) {
    const worldBase = k * spacing + 70;
    const slotM = currentM + (worldBase - scrollPx) / VISUAL_PX_PER_M;
    const zone = zoneAt(info, Math.max(0, Math.min(info.trail.distanceM, slotM)));
    const seed = k * 12.9898 + zone * 3.17 + b.id.length * 1.93 + 0.5;
    const h1 = hash(seed);
    const h3 = hash(seed + 97.1);
    const h4 = hash(seed + 141.7);
    // Occasional empty slot creates breathing gaps / open views instead of a
    // metronomic prop every N pixels.
    if (h3 < SCENERY_GAP_CHANCE) continue;
    const worldX = worldBase + h1 * spacing * 0.5;
    const x = BIKE_X + (worldX - scrollPx) * VIEW_SCALE;
    if (x < -95 || x > viewWidth + 95) continue;
    // Slot index drives the biome's zone mix and variants; a gentle per-slot
    // size variation adds skyline/roof variety on top.
    const scale = baseScale * (0.9 + h4 * 0.22);
    // Grounded on the world-anchored terrain under the prop's own x; the
    // downhill footprint edge never floats on a curved climb/descent.
    const baseY = propBaseY(view, x, scale);
    props.push({ x, baseY, scale, index: k, zone });
  }
  return props;
}

// City-name gateway signs and other start-only elements: planned once at a
// fixed spot just ahead of the start line (never in the repeating scatter
// rotation), so the city's name only appears at the start of each lap.
function planStartProps(
  info: WorldInfo,
  scrollPx: number,
  viewWidth: number,
  view: TerrainView,
): SceneStartProp[] {
  const b = info.biome;
  const starts = b.elements.filter((el) => el.placement === "start");
  if (starts.length === 0) return [];
  const curM = scrollPx / VISUAL_PX_PER_M;
  const pxPerM = VISUAL_PX_PER_M * VIEW_SCALE;
  const baseScale = PROP_SCALE_BY_BIOME[b.id] ?? 1.4;
  const scale = baseScale;
  const props: SceneStartProp[] = [];
  for (let i = 0; i < starts.length; i++) {
    const wantedM = START_PROP_M + i * 8;
    const m = Math.max(0.5, Math.min(info.trail.distanceM - 0.5, wantedM));
    const x = BIKE_X + (m - curM) * pxPerM;
    if (x < -110 || x > viewWidth + 110) continue;
    props.push({
      x,
      baseY: propBaseY(view, x, scale),
      scale,
      id: starts[i].id,
      variant: 0,
    });
  }
  return props;
}

function planLandmark(
  info: WorldInfo,
  viewWidth: number,
  view: TerrainView,
): SceneLandmark | null {
  if (info.remainingM <= 0.01 || info.nextLandmarkM <= 0) return null;
  const sx = BIKE_X + info.nextLandmarkM * VISUAL_PX_PER_M * VIEW_SCALE;
  if (sx < -30 || sx > viewWidth + 30) return null;
  // Keep the projected x fractional: the renderer translates sprites
  // subpixel-smoothly so signs glance past instead of stepping one pixel.
  return {
    x: sx,
    baseY: groundY(view, sx + 1.5),
    km: info.postcardCount + 1,
  };
}

// Map-style route markers drawn in the world: a start arch, a district arch at
// every section boundary, and a checkered finish gantry (with finish strip).
function planGates(info: WorldInfo, scrollPx: number, viewWidth: number): SceneGate[] {
  const curM = scrollPx / VISUAL_PX_PER_M;
  const pxPerM = VISUAL_PX_PER_M * VIEW_SCALE;
  const gates: SceneGate[] = [];
  const addAt = (dM: number, style: GateStyle): void => {
    const x = BIKE_X + (dM - curM) * pxPerM;
    if (x < -60 || x > viewWidth + 60) return;
    gates.push({ x, style });
  };
  addAt(0, "start");
  const sections = info.trail.sections;
  for (let i = 1; i < sections.length; i++) {
    const startM = sections[i].startM;
    if (startM > 0 && startM < info.trail.distanceM - 1) addAt(startM, "section");
  }
  addAt(info.trail.distanceM, "finish");
  return gates;
}

// One pre-zone sign per section, placed a few metres before the boundary
// (and just ahead of the start gate for the opening zone). The board names the
// upcoming place and flags climbs/descents with their steepness.
function planZoneSigns(
  info: WorldInfo,
  scrollPx: number,
  viewWidth: number,
  view: TerrainView,
): SceneZoneSign[] {
  const curM = scrollPx / VISUAL_PX_PER_M;
  const pxPerM = VISUAL_PX_PER_M * VIEW_SCALE;
  const leadM = 6;
  const signs: SceneZoneSign[] = [];
  for (const section of info.trail.sections) {
    const signM = section.startM <= 0.01 ? 4 : Math.max(0, section.startM - leadM);
    const x = BIKE_X + (signM - curM) * pxPerM;
    if (x < -110 || x > viewWidth + 110) continue;
    const climbScore = section.maxGradePct + (section.gainM >= 8 ? 0.5 : 0);
    const descentScore = -section.minGradePct;
    const climbing = section.maxGradePct >= 1.2 || section.gainM >= 8;
    const descending = section.minGradePct <= -1.2;
    const style: ZoneSignStyle =
      climbing && descending
        ? descentScore > climbScore
          ? "descent"
          : "climb"
        : climbing
          ? "climb"
          : descending
            ? "descent"
            : "zone";
    if (style === "climb") {
      signs.push({
        x,
        baseY: groundY(view, x),
        style,
        title: section.name,
        detail: `CLIMB UP TO ${section.maxGradePct.toFixed(1)}%`,
      });
    } else if (style === "descent") {
      signs.push({
        x,
        baseY: groundY(view, x),
        style,
        title: section.name,
        detail: `DOWN TO ${Math.abs(section.minGradePct).toFixed(1)}%`,
      });
    } else {
      signs.push({
        x,
        baseY: groundY(view, x),
        style,
        title: section.name,
        detail: "ZONE AHEAD",
      });
    }
  }
  return signs;
}

// Street-name blades for city trails, placed on the trail's real street grid
// (every intervalM metres from offsetM) so signage passes at believable,
// consistent intervals instead of arbitrary decoration.
function planStreetSigns(
  info: WorldInfo,
  scrollPx: number,
  viewWidth: number,
  view: TerrainView,
): SceneStreetSign[] {
  const streets = info.trail.streets;
  if (!streets || streets.names.length === 0) return [];
  const pxPerM = VISUAL_PX_PER_M * VIEW_SCALE;
  const curM = scrollPx / VISUAL_PX_PER_M;
  const dMin = curM - (BIKE_X + 90) / pxPerM;
  const dMax = curM + (viewWidth + 90 - BIKE_X) / pxPerM;
  const { intervalM, offsetM, names } = streets;
  const lastM = info.trail.distanceM - 0.01;
  const kMin = Math.max(0, Math.ceil((dMin - offsetM) / intervalM));
  const kMax = Math.min(
    Math.floor((lastM - offsetM) / intervalM),
    Math.floor((dMax - offsetM) / intervalM),
  );
  const signs: SceneStreetSign[] = [];
  for (let k = kMin; k <= kMax; k++) {
    const m = offsetM + k * intervalM;
    const x = BIKE_X + (m - curM) * pxPerM;
    if (x < -90 || x > viewWidth + 90) continue;
    signs.push({
      x,
      baseY: groundY(view, x),
      name: names[wrapMod(k, names.length)],
      index: k,
    });
  }
  return signs;
}

// Coffee-bean pickups arrive on the trail's grade-aware bean schedule: sparse
// on flats/descents, thick strings on steep and hard climbing sections.
function planBeans(
  info: WorldInfo,
  scrollPx: number,
  viewWidth: number,
  view: TerrainView,
): SceneBean[] {
  const pxPerM = VISUAL_PX_PER_M * VIEW_SCALE;
  const curM = scrollPx / VISUAL_PX_PER_M;
  const fromM = curM + 12 / pxPerM;
  const toM = curM + (viewWidth + 10 - BIKE_X) / pxPerM;
  const beans: SceneBean[] = [];
  for (const slot of beanSlotsInRange(info.trail, fromM, toM)) {
    const x = BIKE_X + (slot.m - curM) * pxPerM;
    if (x <= BIKE_X + 12 || x > viewWidth + 10) continue;
    beans.push({ x, baseY: groundY(view, x), index: slot.index });
  }
  return beans;
}

function planRoad(
  scrollPx: number,
  viewWidth: number,
  view: TerrainView,
): { roadDashes: SceneRoadDash[]; verges: SceneVerge[] } {
  const sc = scrollPx * VIEW_SCALE;
  const roadDashes: SceneRoadDash[] = [];
  const firstDash =
    Math.floor((sc - BIKE_X - DASH_OFFSET - DASH_STEP * DASH_LANES) / DASH_SPACING) - 1;
  for (let j = 0; j < DASH_COUNT; j++) {
    const k = firstDash + j;
    // Fractional x keeps road markings gliding at subpixel speed instead of
    // jumping a whole logical pixel at a time (which read as choppy scroll).
    const x = BIKE_X + k * DASH_SPACING + DASH_OFFSET - sc;
    if (x < -30 || x > viewWidth + 30) continue;
    const lanes: SceneRoadMark[] = [];
    for (let i = 0; i < DASH_LANES; i++) {
      const dx = x + i * DASH_STEP;
      lanes.push({
        x: dx,
        y: groundY(view, dx + DASH_STEP / 2) + 10,
        width: DASH_STEP,
      });
    }
    roadDashes.push({
      lanes,
      sheen: {
        x: x + Math.round(34 * VIEW_SCALE),
        y: groundY(view, x + 38 * VIEW_SCALE) + 18,
        width: 6,
      },
      shadow: {
        x: x + Math.round(4 * VIEW_SCALE),
        y: groundY(view, x + 13 * VIEW_SCALE) + 23,
        width: 15,
      },
    });
  }

  const verges: SceneVerge[] = [];
  const firstVerge = Math.floor((sc - BIKE_X - VERGE_OFFSET) / VERGE_SPACING) - 1;
  for (let j = 0; j < VERGE_COUNT; j++) {
    const k = firstVerge + j;
    const x = BIKE_X + k * VERGE_SPACING + VERGE_OFFSET - sc;
    if (x < -8 || x > viewWidth + 8) continue;
    verges.push({
      x,
      topY: groundY(view, x),
      variant: wrapMod(k, 4),
    });
  }
  return { roadDashes, verges };
}

export function planScene(
  info: WorldInfo,
  scrollPx: number,
  viewport: SceneViewport = TRAIL_VIEWPORT,
): SceneLayout {
  const viewWidth = viewport.width;
  const trail = info.trail;
  const riderM = scrollPx / VISUAL_PX_PER_M;
  const view: TerrainView = { trail, riderM };
  // Local pitch under the bike: Cade leans to the same slope the visible
  // terrain has at BIKE_X.
  const slope = terrainSlope(info.gradePct);
  const scrollScaledPx = scrollPx * VIEW_SCALE;
  // Sample the world-anchored ground curve across the viewport + margins.
  const terrainLine: SceneTerrainPoint[] = [];
  const lineEndX = viewWidth + TERRAIN_LINE_MARGIN_PX;
  for (let x = -TERRAIN_LINE_MARGIN_PX; x < lineEndX; x += TERRAIN_SAMPLE_STEP_PX) {
    terrainLine.push({ x, y: groundY(view, x) });
  }
  terrainLine.push({ x: lineEndX, y: groundY(view, lineEndX) });
  // Backdrop pitch follows the visible terrain's average slope, so it eases
  // with the hills sliding through the viewport instead of snapping to the
  // live grade under the bike.
  const profile = terrainProfileFor(trail);
  const mLeft = riderM - BIKE_X / PX_PER_M_WORLD;
  const mRight = mLeft + viewWidth / PX_PER_M_WORLD;
  const spanM = mRight - mLeft;
  const viewSlope =
    spanM > 0
      ? (terrainIntegral(profile, mRight) - terrainIntegral(profile, mLeft)) / spanM
      : slope;
  const farShift = 74 + Math.round(viewSlope * 72);
  const farBase = ROAD_Y + (farShift - 74);
  const { roadDashes, verges } = planRoad(scrollPx, viewWidth, view);
  return {
    viewport,
    slope,
    scrollScaledPx,
    farShift,
    farBase,
    landmark: planLandmark(info, viewWidth, view),
    zoneSigns: planZoneSigns(info, scrollPx, viewWidth, view),
    streetSigns: planStreetSigns(info, scrollPx, viewWidth, view),
    gates: planGates(info, scrollPx, viewWidth),
    props: planProps(info, scrollPx, viewWidth, view),
    startProps: planStartProps(info, scrollPx, viewWidth, view),
    beans: planBeans(info, scrollPx, viewWidth, view),
    roadDashes,
    verges,
    terrainLine,
  };
}

// Named facade for consumers that prefer an object-style planner API.
export const TrailScenePlanner = {
  plan: planScene,
  terrainSlope,
  terrainY,
  terrainSurfaceY,
  terrainLineY,
  zoneAt,
} as const;
