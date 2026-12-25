export type Ctx = CanvasRenderingContext2D;
export type BiomeId = "brew" | "pine" | "neon" | "city" | "aurora";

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
  // Scenery hooks (world pixels -> screen pixels are handled by renderer).
  // baseY is the local horizon/ground baseline inside the canvas.
  drawFar(ctx: Ctx, offPx: number, baseY: number): void;
  drawProp(ctx: Ctx, x: number, base: number, index: number, zone?: number): void;
  drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void;
}

export interface TrailSection {
  name: string;
  startM: number;
  endM: number;
  gainM: number; // climbing within the section
  maxGradePct: number;
  minGradePct: number;
}

// A finite Free Ride route: one scenery biome, a fixed distance and an
// elevation profile riders can pick by distance / climbing.
export interface Trail {
  id: string;
  name: string;
  tagline: string;
  difficulty: "Easy" | "Moderate" | "Hard";
  biome: Biome;
  distanceM: number;
  elevationGainM: number;
  maxGradePct: number;
  estimatedMin: number;
  accent: string;
  sections: TrailSection[];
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
