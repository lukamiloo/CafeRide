export type Ctx = CanvasRenderingContext2D;

export type BiomeId =
  | "brew"
  | "pine"
  | "neon"
  | "city"
  | "toronto"
  | "vancouver"
  | "montreal"
  | "forest"
  | "alpine"
  | "aurora"
  | "flatlands";

export type Difficulty = "Easy" | "Moderate" | "Hard" | "Extreme";

// Animation context handed to scenery elements and backdrops. Everything an
// element paints must be a pure function of this context + its stable slot
// fields (no Math.random(), no wall-clock time), so frames are deterministic
// and previews (which supply no animation context) stay still.
export interface ElementAnim {
  // Elapsed scene time in seconds.
  t: number;
  // Scaled world scroll offset in px (same value the backdrop receives).
  scrollPx: number;
  // True when the rider prefers reduced motion: freeze or minimise motion.
  reducedMotion: boolean;
}

// One roadside scenery element. Biomes own their element catalogs so new
// props can be added per biome without touching the scene planner/renderer.
export interface BiomeElement {
  id: string;
  // Relative selection weight per route zone (section). A zone index past
  // the end wraps, so every zone always has a valid mix.
  weights: readonly number[];
  // "scatter" (default) repeats in the roadside rotation; "start" elements
  // (city-name gateway signs) are placed once near the route start per lap.
  placement?: "scatter" | "start";
  // Paint the element relative to its terrain contact point (0, 0): negative
  // y rises above the road, variant is a stable 0..3 style/pose seed. `anim`
  // is omitted for static/preview rendering and for reduced-motion scenes,
  // so a four-argument painter stays valid and simply renders its rest pose.
  draw(ctx: Ctx, x: number, base: number, variant: number, anim?: ElementAnim): void;
}

export interface StreetSignStyle {
  board: string;
  edge: string;
  text: string;
  post: string;
}

export interface Biome {
  id: BiomeId;
  name: string;
  sky: string[];
  sun: string;
  sunX: number;
  sunY: number;
  sunR: number;
  stars: boolean;
  far1: string;
  far2: string;
  sea: string;
  seaHi: string;
  groundTop: string;
  groundBody: string;
  groundEdge: string;
  pathDot: string;
  verge: string;
  accent: string;
  warm: string;
  coral: string;
  cloudTint: string;
  stampArt: string[];
  stampColors: Record<string, string>;
  // Scenery cadence: world slot spacing (px before VIEW_SCALE) for roadside
  // elements. Larger = more open space between elements.
  propSpacing?: number;
  // Street-name blade palette for city trails that carry a street grid.
  streetSign?: StreetSignStyle;
  // Roadside element catalog picked deterministically per zone + slot.
  elements: readonly BiomeElement[];
  // Scenery hooks (world pixels -> screen pixels are handled by renderer).
  // baseY is the local horizon/ground baseline inside the canvas. Optional
  // `t` (seconds) and `reducedMotion` let backdrops animate landmarks; without
  // them (previews, home thumbnails) the backdrop paints its rest pose.
  drawFar(
    ctx: Ctx,
    offPx: number,
    baseY: number,
    t?: number,
    reducedMotion?: boolean,
  ): void;
  drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void;
}

export interface StreetGrid {
  intervalM: number;
  offsetM: number;
  names: string[];
}

export interface TrailSection {
  name: string;
  startM: number;
  endM: number;
  gainM: number; // climbing within the section
  maxGradePct: number;
  minGradePct: number;
}

// A Free Ride route: one scenery biome, a fixed distance, an elevation
// profile riders can pick by distance/climbing, and optional street signage.
export interface Trail {
  id: string;
  name: string;
  tagline: string;
  difficulty: Difficulty;
  biome: Biome;
  distanceM: number;
  elevationGainM: number;
  maxGradePct: number;
  estimatedMin: number;
  accent: string;
  sections: TrailSection[];
  streets?: StreetGrid;
  elevationAt(distanceM: number): number; // metres above trailhead
  gradePctAt(distanceM: number): number; // signed grade at this point
}

export interface WorldInfo {
  trail: Trail;
  biome: Biome;
  p: number; // 0..1 overall trail progress
  remainingM: number; // metres to the trail finish
  nextLandmarkM: number; // distance to next 1 km postcard (or finish)
  postcardCount: number;
  beans: number;
  xpInLevel: number;
  level: number;
  elevationM: number;
  gradePct: number;
  section: TrailSection;
  nextSection: TrailSection | null;
}

export interface VisualState {
  powerW: number;
  powerNorm: number; // 0..1, 0–400 W
  cadenceRpm: number;
  cadenceNorm: number; // 0..1, 0–120 rpm
  speedMps: number;
  speedNorm: number; // 0..1, 0–15 m/s (54 km/h)
  heartRateBpm: number | null;
  heartRateNorm: number; // 0..1, 60–180 bpm
  pedalAngle: number;
  wheelAngle: number;
  moving: boolean;
  reducedMotion: boolean;
}
