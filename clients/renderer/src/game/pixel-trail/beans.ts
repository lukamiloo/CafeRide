// Grade-aware coffee-bean pickups. Bean opportunities sit on a fixed
// world-metre grid; whether a slot actually holds a bean is a deterministic
// hash per slot whose spawn chance rises sharply on climbs and hard sections
// and drops to a rare trickle on flats and descents. The same schedule drives
// both the drawn pickups (scene-planner) and the HUD/XP bean count (world), so
// what the rider sees matches the rewards they bank.
import { hash } from "./pixel";
import type { Difficulty, Trail, TrailSection } from "./types";

export const BEAN_BONUS_XP = 25;
// World metres between bean opportunity slots. Small enough for dense climb
// strings, large enough that flat routes feel sparse.
export const BEAN_SLOT_M = 20;
// First slot offset so beans do not sit on the start gate.
export const BEAN_OFFSET_M = 9;

export interface BeanSlot {
  m: number; // lap-local route distance in metres
  index: number; // slot index (stable animation seed)
}

const schedules = new WeakMap<Trail, readonly BeanSlot[]>();

function sectionFor(trail: Trail, m: number): TrailSection | null {
  for (const s of trail.sections) {
    if (m >= s.startM && m < s.endM) return s;
  }
  return trail.sections.length > 0 ? trail.sections[trail.sections.length - 1] : null;
}

// Chance (0..1) that a bean slot holds a bean. Steep pitches and hard
// climbing sections are showered with beans; flats and descents are sparse.
export function beanSpawnChance(
  gradePct: number,
  section: TrailSection | null,
  difficulty: Difficulty,
): number {
  const g = gradePct;
  let base: number;
  if (g >= 6) base = 0.94;
  else if (g >= 4) base = 0.84;
  else if (g >= 2.5) base = 0.64;
  else if (g >= 1.5) base = 0.38;
  else if (g >= 0.7) base = 0.16;
  else if (g >= -0.6) base = 0.065;
  else base = 0.04;
  // A hard climbing section (steep max grade or sustained gain) keeps a
  // baseline bean presence even through brief switchback dips.
  if (section && (section.maxGradePct >= 4 || (section.gainM >= 35 && section.maxGradePct >= 2.2))) {
    base = Math.max(base, 0.68);
  }
  if (section && section.minGradePct <= -2 && section.maxGradePct < 2) {
    // Pure descents stay rare.
    base = Math.min(base, 0.035);
  }
  if (difficulty === "Hard" || difficulty === "Extreme") base += 0.025;
  return Math.min(0.95, Math.max(0.025, base));
}

function schedule(trail: Trail): readonly BeanSlot[] {
  const cached = schedules.get(trail);
  if (cached) return cached;
  const slots: BeanSlot[] = [];
  const dist = trail.distanceM;
  if (dist > 0) {
    for (let k = 0; ; k++) {
      const m = BEAN_OFFSET_M + k * BEAN_SLOT_M;
      if (m >= dist) break;
      const grade = trail.gradePctAt(m);
      const chance = beanSpawnChance(grade, sectionFor(trail, m), trail.difficulty);
      if (hash(k * 12.9898 + 0.37) < chance) slots.push({ m, index: k });
    }
  }
  schedules.set(trail, slots);
  return slots;
}

export function beansPerLap(trail: Trail): number {
  return schedule(trail).length;
}

// Number of beans collected after travelling `distanceM` into the current lap
// (beans at the exact distance count as collected).
export function beansBefore(trail: Trail, distanceM: number): number {
  const d = Math.max(0, Math.min(trail.distanceM, distanceM));
  const slots = schedule(trail);
  let lo = 0;
  let hi = slots.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (slots[mid].m <= d + 1e-9) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Beans whose world positions fall inside [fromM, toM] on the current lap
// (open on the left: a bean at fromM has already been passed/collected).
export function beanSlotsInRange(trail: Trail, fromM: number, toM: number): BeanSlot[] {
  const slots = schedule(trail);
  if (slots.length === 0) return [];
  const d = trail.distanceM;
  const lo = Math.max(0, fromM);
  const hi = Math.min(d, toM);
  if (hi < lo) return [];
  const out: BeanSlot[] = [];
  for (const slot of slots) {
    if (slot.m > hi) break;
    if (slot.m > lo) out.push(slot);
  }
  return out;
}
