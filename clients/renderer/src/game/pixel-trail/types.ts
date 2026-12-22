export type Ctx = CanvasRenderingContext2D;
export type BiomeId = "brew" | "pine" | "neon" | "aurora";
export type TrailCamera = "side" | "chase";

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
  drawProp(ctx: Ctx, x: number, base: number, index: number): void;
  drawVerge(ctx: Ctx, x: number, topY: number, variant: number): void;
}

export interface WorldInfo {
  biomeSlot: number;
  loop: number;
  localM: number;
  p: number;
  biome: Biome;
  nextBiome: Biome;
  nextBiomeM: number;
  nextLandmarkM: number;
  postcardCount: number;
  beans: number;
  xpInLevel: number;
  level: number;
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
  lookX: number; // -1..1 pointer-driven camera look
}
