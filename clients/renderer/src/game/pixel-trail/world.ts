import { BIOMES } from "./biomes";
import type { WorldInfo } from "./types";

// ---- Tunables (one place for pacing / reward tuning) -----------------------
export const BIOME_LENGTH_M = 4000; // ~10 min at 24 km/h
export const LANDMARK_M = 1000; // postcard every ~2.5 min
export const XP_PER_M = 0.1; // 1 km = 100 XP
export const XP_PER_LEVEL = 250;
export const BEAN_BONUS_XP = 25;
export const BEANS_EVERY_M = 165;
export const STAMP_SLOTS = 5;

// Visual scroll scales directly with the rider's actual speed: 34 px per
// meter in the 480px canvas. At 30 km/h the world rushes ~283 px/s (about 3×
// the original test pace), at 15 km/h ~142 px/s and at 45 km/h ~425 px/s, so
// every km/h change visibly changes how fast the road, props and pickups fly.
export const VISUAL_PX_PER_M = 34;

// Rider animation factors. pedalAngle is in radians: 2π per crank revolution,
// synced 1:1 with real cadence (one full crank revolution per pedal
// revolution), and wheels spin in proportion to the road speed (3.0 rad/m ≈
// a 2.1 m wheel circumference).
export const PEDAL_ANIM_FACTOR = Math.PI * 2;
export const WHEEL_SPIN_PER_MPS = 3.0;

// Fallback speed estimate when the trainer/source does not report SPEED:
// keeps the world tied to rider effort (power/cadence) instead of freezing.
export function estimatedSpeedMps(powerW: number, cadenceRpm: number): number {
  const p = Math.max(0, powerW);
  const c = Math.max(0, cadenceRpm);
  if (p > 5) return Math.min(16, (12 + p * 0.075) / 3.6);
  if (c > 5) return Math.min(12, (c * 0.24) / 3.6);
  return 0;
}

// Rider character name. The app itself is still CafeRide; this is the mascot.
export const CHARACTER_NAME = "Cade";

export const REWARDS = [
  "Mint helmet",
  "Pixel bell",
  "Sunset jersey",
  "Golden tires",
  "Trail flag",
  "Neon frame",
];

export function rewardForLevel(level: number): string {
  return REWARDS[(level - 1) % REWARDS.length];
}

// Placeholder rolling terrain for the HUD incline readout / Cade's tilt.
// Returns a grade in percent (-5..+5); smooth over distance so it changes
// every few seconds at riding speed. Incline rules are still undecided — swap
// this curve for workout gradients / route data when that design lands.
export function inclinePercentAt(distanceM: number): number {
  const m = Math.max(0, distanceM);
  const pct =
    2.0 * Math.sin(m / 210) +
    1.1 * Math.sin(m / 77 + 1.3) +
    0.5 * Math.sin(m / 31 + 0.5);
  return Math.round(Math.max(-5, Math.min(5, pct)) * 10) / 10;
}

// Shared effort/HR colours so HUD bars, rider glow and edge pulses agree.
export function effortColorForPower(powerW: number): string {
  if (powerW < 100) return "#60a5fa";
  if (powerW < 180) return "#4fd1c5";
  if (powerW < 260) return "#f6c85f";
  return "#fb7185";
}

export function hrColorForBpm(bpm: number | null): string {
  if (bpm === null) return "#4b5563";
  if (bpm < 110) return "#60a5fa";
  if (bpm < 145) return "#4fd1c5";
  if (bpm < 170) return "#f6c85f";
  return "#fb7185";
}

export function worldInfo(distanceM: number): WorldInfo {
  const d = Math.max(0, distanceM);
  const biomeTotal = Math.floor(d / BIOME_LENGTH_M);
  const biomeSlot = ((biomeTotal % BIOMES.length) + BIOMES.length) % BIOMES.length;
  const loop = Math.floor(biomeTotal / BIOMES.length) + 1;
  const localM = d - biomeTotal * BIOME_LENGTH_M;
  const p = Math.min(1, Math.max(0, localM / BIOME_LENGTH_M));
  const nextBiome = BIOMES[(biomeSlot + 1) % BIOMES.length];
  const nextBiomeM = BIOME_LENGTH_M - localM;
  const nextLandmarkM = (Math.floor(d / LANDMARK_M) + 1) * LANDMARK_M - d;
  const postcardCount = Math.floor(d / LANDMARK_M);
  const beans = Math.floor(d / BEANS_EVERY_M);
  const xp = Math.floor(d * XP_PER_M) + beans * BEAN_BONUS_XP;
  const level = Math.floor(xp / XP_PER_LEVEL) + 1;
  const xpInLevel = xp % XP_PER_LEVEL;
  return {
    biomeSlot,
    loop,
    localM,
    p,
    biome: BIOMES[biomeSlot],
    nextBiome,
    nextBiomeM,
    nextLandmarkM,
    postcardCount,
    beans,
    xpInLevel,
    level,
  };
}

export function milestoneMessage(meters: number): string {
  const biomeIdx =
    ((Math.floor(Math.max(0, meters - 1) / BIOME_LENGTH_M) % BIOMES.length) +
      BIOMES.length) %
    BIOMES.length;
  const biomeName = BIOMES[biomeIdx].name.toUpperCase();
  if (meters > 0 && meters % BIOME_LENGTH_M === 0) {
    return `WORLD CLEAR! ${biomeName} POSTCARD`;
  }
  return `POSTCARD FOUND · LANDMARK #${Math.floor(meters / LANDMARK_M)} · ${biomeName}`;
}
