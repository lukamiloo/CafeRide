// Pure, deterministic scene layout planner for the Free Ride pixel trail.
// Canvas-free: turns WorldInfo + scroll distance + viewport into typed positions
// consumed by renderer.ts (which only paints). Terrain slope, prop slots,
// landmark sign, route gates, golden beans and road marks all keep their
// original deterministic hash seeds/offsets so visuals stay identical.
import { beanSlotsInRange } from "./beans";
import { hash, wrapMod } from "./pixel";
import type { BiomeId, WorldInfo } from "./types";
import { VISUAL_PX_PER_M } from "./world";

export const TRAIL_WIDTH = 480;
export const TRAIL_HEIGHT = 270;
// Road sits a little higher than mid-canvas so the foreground owns more of the
// frame (less sky/backdrop) and taller roadside buildings have room to rise.
export const ROAD_Y = 188;
export const BIKE_X = 158;

// Side-view terrain tilts with the route's real grade: screen slope (dy/dx)
// per percent. Pivot is Cade's wheel contact, so the ground rises ahead on
// climbs and falls away on descents while the rider stays anchored on screen.
// The cap is raised so steep mountain grades (7-10%+) visibly pitch the road.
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
}

export function terrainSlope(gradePct: number): number {
  return Math.max(-MAX_SLOPE, Math.min(MAX_SLOPE, gradePct * SLOPE_PER_PCT));
}

export function terrainY(x: number, slope: number): number {
  return ROAD_Y - slope * (x - BIKE_X);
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
  slope: number,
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
    // Wide props on a slope are anchored at the lowest point of their footprint
    // (terrain at the centre + half-footprint * |slope|), so the downhill edge
    // never floats above the smooth road line.
    const baseY = terrainY(x, slope) + Math.abs(slope) * 24 * scale;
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
  slope: number,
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
      baseY: terrainY(x, slope) + Math.abs(slope) * 24 * scale,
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
  slope: number,
): SceneLandmark | null {
  if (info.remainingM <= 0.01 || info.nextLandmarkM <= 0) return null;
  const sx = BIKE_X + info.nextLandmarkM * VISUAL_PX_PER_M * VIEW_SCALE;
  if (sx < -30 || sx > viewWidth + 30) return null;
  // Keep the projected x fractional: the renderer translates sprites
  // subpixel-smoothly so signs glance past instead of stepping one pixel.
  return {
    x: sx,
    baseY: terrainY(sx + 1.5, slope),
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
  slope: number,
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
        baseY: terrainY(x, slope),
        style,
        title: section.name,
        detail: `CLIMB UP TO ${section.maxGradePct.toFixed(1)}%`,
      });
    } else if (style === "descent") {
      signs.push({
        x,
        baseY: terrainY(x, slope),
        style,
        title: section.name,
        detail: `DOWN TO ${Math.abs(section.minGradePct).toFixed(1)}%`,
      });
    } else {
      signs.push({
        x,
        baseY: terrainY(x, slope),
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
  slope: number,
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
      baseY: terrainY(x, slope),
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
  slope: number,
): SceneBean[] {
  const pxPerM = VISUAL_PX_PER_M * VIEW_SCALE;
  const curM = scrollPx / VISUAL_PX_PER_M;
  const fromM = curM + 12 / pxPerM;
  const toM = curM + (viewWidth + 10 - BIKE_X) / pxPerM;
  const beans: SceneBean[] = [];
  for (const slot of beanSlotsInRange(info.trail, fromM, toM)) {
    const x = BIKE_X + (slot.m - curM) * pxPerM;
    if (x <= BIKE_X + 12 || x > viewWidth + 10) continue;
    beans.push({ x, baseY: terrainY(x, slope), index: slot.index });
  }
  return beans;
}

function planRoad(
  scrollPx: number,
  viewWidth: number,
  slope: number,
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
        y: terrainY(dx + DASH_STEP / 2, slope) + 10,
        width: DASH_STEP,
      });
    }
    roadDashes.push({
      lanes,
      sheen: {
        x: x + Math.round(34 * VIEW_SCALE),
        y: terrainY(x + 38 * VIEW_SCALE, slope) + 18,
        width: 6,
      },
      shadow: {
        x: x + Math.round(4 * VIEW_SCALE),
        y: terrainY(x + 13 * VIEW_SCALE, slope) + 23,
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
      topY: terrainY(x, slope),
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
  const slope = terrainSlope(info.gradePct);
  const scrollScaledPx = scrollPx * VIEW_SCALE;
  // Side-view backdrop: climbing pitches the far backdrop down slightly (more
  // open sky ahead); descending lifts it (skyline rises as the road drops
  // away). Distant ground plane sits behind the slope so dips reveal land/haze.
  const farShift = 74 + Math.round(slope * 72);
  const farBase = ROAD_Y + (farShift - 74);
  const { roadDashes, verges } = planRoad(scrollPx, viewWidth, slope);
  return {
    viewport,
    slope,
    scrollScaledPx,
    farShift,
    farBase,
    landmark: planLandmark(info, viewWidth, slope),
    zoneSigns: planZoneSigns(info, scrollPx, viewWidth, slope),
    streetSigns: planStreetSigns(info, scrollPx, viewWidth, slope),
    gates: planGates(info, scrollPx, viewWidth),
    props: planProps(info, scrollPx, viewWidth, slope),
    startProps: planStartProps(info, scrollPx, viewWidth, slope),
    beans: planBeans(info, scrollPx, viewWidth, slope),
    roadDashes,
    verges,
  };
}

// Named facade for consumers that prefer an object-style planner API.
export const TrailScenePlanner = {
  plan: planScene,
  terrainSlope,
  terrainY,
  zoneAt,
} as const;
