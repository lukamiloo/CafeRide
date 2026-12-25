import { BEAN_BONUS_XP, beansBefore, beansPerLap } from "./beans";
import { sectionAt, nextSectionAfter } from "./trails";
import type { Trail, WorldInfo } from "./types";

export { BEAN_BONUS_XP } from "./beans";

// ---- Tunables (one place for pacing / reward tuning) -----------------------
export const LANDMARK_M = 1000; // postcard every ~2.5 min
export const XP_PER_M = 0.1; // 1 km = 100 XP
export const XP_PER_LEVEL = 250;
export const STAMP_SLOTS = 5;

// Visual scroll scales directly with the rider's actual speed: 28 px per
// meter in the 480px canvas. At 30 km/h the world glides ~233 px/s, at 15 km/h
// ~117 px/s and at 45 km/h ~350 px/s: every km/h change still visibly changes
// pace, while the slightly calmer scroll keeps the scene readable and relaxed.
export const VISUAL_PX_PER_M = 28;

// Rider animation factors. pedalAngle is in radians: 2π per crank revolution,
// synced 1:1 with real cadence (one full crank revolution per pedal
// revolution), and wheels spin in proportion to the road speed (3.0 rad/m ≈
// a 2.1 m wheel circumference).
export const PEDAL_ANIM_FACTOR = Math.PI * 2;
export const WHEEL_SPIN_PER_MPS = 3.0;

// Fallback speed estimate when the trainer/source does not report POWER:
// keeps the world tied to cadence instead of freezing.
export function estimatedSpeedMps(powerW: number, cadenceRpm: number): number {
  const p = Math.max(0, powerW);
  const c = Math.max(0, cadenceRpm);
  if (p > 5) return Math.min(16, (12 + p * 0.075) / 3.6);
  if (c > 5) return Math.min(12, (c * 0.24) / 3.6);
  return 0;
}

// ---- Route physics ---------------------------------------------------------
// Rider speed is modelled from watts vs. resistance: rolling, aerodynamic drag
// and gravity along the trail's live grade. Climbs slow the ride; descents let
// gravity pull the rider faster (even freewheeling at 0 W); more power always
// means more speed. Weight comes from the rider profile, so a heavier rider
// climbs slower and descends faster.
export const BIKE_MASS_KG = 8;
export const MAX_RIDE_SPEED_MPS = 16.7; // ~60 km/h cap
const GRAVITY_MPS2 = 9.81;
const ROLLING_CRR = 0.005;
const AERO_DRAG_K = 0.5 * 1.225 * 0.35; // ½ · air density · CdA
const DRIVE_EFFICIENCY = 0.97;

export function advanceRideSpeed(
  speedMps: number,
  powerW: number,
  weightKg: number,
  gradePct: number,
  dt: number,
): number {
  if (!(dt > 0)) return Math.max(0, speedMps);
  const mass = Math.max(35, weightKg) + BIKE_MASS_KG;
  const grade = Math.max(-20, Math.min(20, gradePct)) / 100;
  const gravityForce = mass * GRAVITY_MPS2 * (ROLLING_CRR + Math.sin(Math.atan(grade)));
  const drivePower = Math.max(0, powerW) * DRIVE_EFFICIENCY;
  let v = Math.max(0, Math.min(MAX_RIDE_SPEED_MPS, speedMps));
  const steps = Math.max(1, Math.ceil(dt / 0.02));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    // Cap effective speed near standstill so thrust stays finite when starting.
    const vEff = Math.max(v, 1.2);
    const driveForce = drivePower / vEff;
    const dragForce = AERO_DRAG_K * v * v;
    let accel = (driveForce - gravityForce - dragForce) / mass;
    // Stopped on flat/uphill with no drive: stay put rather than rolling back.
    if (v <= 0 && accel < 0) accel = 0;
    accel = Math.max(-4, Math.min(3, accel));
    v = Math.max(0, Math.min(MAX_RIDE_SPEED_MPS, v + accel * h));
  }
  return v;
}

// Rider character name. The app itself is still CafeRide; this is the mascot.
export const CHARACTER_NAME = "Cade";

export const REWARDS = [
  "Mint helmet",
  "Pixel bell",
  "Sunset jersey",
  "Golden tires",
  "Trail flag",
  "City lights",
];

export function rewardForLevel(level: number): string {
  return REWARDS[(level - 1) % REWARDS.length];
}

// Fallback rolling terrain for the HUD incline tile when no trail grade has
// been pushed from the dashboard yet (e.g. standalone HUD preview).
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

export function worldInfo(trail: Trail, distanceM: number): WorldInfo {
  const d = Math.max(0, Math.min(distanceM, trail.distanceM));
  const p = trail.distanceM > 0 ? d / trail.distanceM : 0;
  const remainingM = Math.max(0, trail.distanceM - d);
  const nextLandmarkM =
    remainingM <= 0.001
      ? 0
      : Math.min((Math.floor(d / LANDMARK_M) + 1) * LANDMARK_M - d, remainingM);
  const postcardCount = Math.floor(d / LANDMARK_M);
  const beans = beansBefore(trail, d);
  const xp = Math.floor(d * XP_PER_M) + beans * BEAN_BONUS_XP;
  const level = Math.floor(xp / XP_PER_LEVEL) + 1;
  const xpInLevel = xp % XP_PER_LEVEL;
  return {
    trail,
    biome: trail.biome,
    p,
    remainingM,
    nextLandmarkM,
    postcardCount,
    beans,
    xpInLevel,
    level,
    elevationM: trail.elevationAt(d),
    gradePct: trail.gradePctAt(d),
    section: sectionAt(trail, d),
    nextSection: nextSectionAfter(trail, d),
  };
}

// World info for an endless/lapped ride: route-position fields (p, elevation,
// grade, section, nextSection, remainingM) describe the current lap, while
// reward/postcard progress accumulates across every kilometre travelled.
// Routes are whole-kilometre lengths, so lap boundaries align with postcards.
export function loopedWorldInfo(
  trail: Trail,
  lapDistanceM: number,
  totalDistanceM: number,
): WorldInfo {
  const base = worldInfo(trail, lapDistanceM);
  const total = Math.max(lapDistanceM, totalDistanceM);
  if (total <= lapDistanceM + 1e-9) return base;
  const postcardCount = Math.floor(total / LANDMARK_M);
  const completedLaps =
    trail.distanceM > 0
      ? Math.max(0, Math.floor((total - lapDistanceM) / trail.distanceM + 1e-6))
      : 0;
  const beans =
    completedLaps * beansPerLap(trail) + beansBefore(trail, lapDistanceM);
  const xp = Math.floor(total * XP_PER_M) + beans * BEAN_BONUS_XP;
  const level = Math.floor(xp / XP_PER_LEVEL) + 1;
  const xpInLevel = xp % XP_PER_LEVEL;
  const nextLandmarkM =
    base.remainingM <= 0.001
      ? 0
      : Math.max(
          0,
          Math.min(
            (Math.floor(total / LANDMARK_M) + 1) * LANDMARK_M - total,
            base.remainingM,
          ),
        );
  return {
    ...base,
    nextLandmarkM,
    postcardCount,
    beans,
    xpInLevel,
    level,
  };
}

export function milestoneMessage(trail: Trail, meters: number): string {
  return `POSTCARD FOUND · LANDMARK #${Math.max(1, Math.round(meters / LANDMARK_M))} · ${trail.name.toUpperCase()}`;
}
