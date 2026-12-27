// Curated Free Ride trails. Route metadata lives in trails.json so the catalog
// stays data-driven and can feed a sandbox trail builder later; this module
// validates the JSON into Trail objects and derives grade/gain/section stats.
import trailsJson from "./trails.json";
import { BIOMES } from "./biomes";
import type { Biome, Difficulty, StreetGrid, Trail, TrailSection } from "./types";

interface RawWave {
  amplitudeM: number;
  cycles: number;
  phaseRad?: number;
}

interface RawSection {
  name: string;
  startPct: number;
  endPct: number;
}

interface RawStreets {
  intervalM?: unknown;
  offsetM?: unknown;
  names?: unknown;
}

interface RawProfile {
  climbM: number;
  waves: RawWave[];
  // Optional warm-up plateau: the opening flatStartM metres stay exactly flat
  // (0 m elevation, 0.0% grade), then a smoothstep transition of transitionM
  // metres eases into the authored climb profile.
  flatStartM?: number;
  transitionM?: number;
}

interface RawTrail {
  id: string;
  name: string;
  tagline: string;
  difficulty: Difficulty;
  biome: string;
  distanceM: number;
  accent: string;
  estimatedMin: number;
  profile: RawProfile;
  sections: RawSection[];
  streets?: RawStreets;
}

interface RawCatalog {
  schemaVersion: number;
  trails: RawTrail[];
}

const BIOME_BY_ID = new Map<string, Biome>(BIOMES.map((b) => [b.id, b]));
const DIFFICULTIES = new Set<Trail["difficulty"]>([
  "Easy",
  "Moderate",
  "Hard",
  "Extreme",
]);
const TAU = Math.PI * 2;

const clamp = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

// Optional city street grid: signs every intervalM metres from offsetM,
// labelled from names in order (cycling when a long route outruns the list).
function parseStreets(raw: RawStreets | undefined): StreetGrid | undefined {
  if (!raw || !isFiniteNumber(raw.intervalM) || raw.intervalM <= 0) return undefined;
  const names = Array.isArray(raw.names)
    ? raw.names
        .filter((n): n is string => typeof n === "string")
        .map((n) => n.trim())
        .filter((n) => n.length > 0)
    : [];
  if (names.length === 0) return undefined;
  const offsetM =
    isFiniteNumber(raw.offsetM) && raw.offsetM >= 0 ? raw.offsetM : 0;
  return { intervalM: raw.intervalM, offsetM, names };
}

function buildTrail(raw: RawTrail): Trail {
  const biome = BIOME_BY_ID.get(raw.biome);
  if (!biome) throw new Error(`trail "${raw.id}" references unknown biome "${raw.biome}"`);
  const dist = raw.distanceM;
  if (!isFiniteNumber(dist) || dist <= 0) {
    throw new Error(`trail "${raw.id}" has invalid distanceM`);
  }
  const climbM = isFiniteNumber(raw.profile?.climbM) ? raw.profile.climbM : 0;
  const waves = (raw.profile?.waves ?? []).filter(
    (w) => isFiniteNumber(w.amplitudeM) && isFiniteNumber(w.cycles),
  );
  const profile = (x: number): number => {
    let e = climbM * x;
    for (const w of waves) {
      e += w.amplitudeM * Math.sin(TAU * w.cycles * x + (w.phaseRad ?? 0));
    }
    return e;
  };
  const base = profile(0);
  const flatStartM =
    raw.profile && isFiniteNumber(raw.profile.flatStartM)
      ? clamp(raw.profile.flatStartM, 0, dist)
      : 0;
  const transitionM =
    raw.profile && isFiniteNumber(raw.profile.transitionM)
      ? clamp(raw.profile.transitionM, 0, Math.max(0, dist - flatStartM))
      : 0;
  const transitionEndM = flatStartM + transitionM;
  const effectiveElevationAt = (m: number): number => {
    const mm = clamp(m, 0, dist);
    if (flatStartM > 0 && mm <= flatStartM) return 0;
    const rawElevation = profile(mm / dist) - base;
    if (flatStartM > 0 && transitionM > 0 && mm < transitionEndM) {
      const t = (mm - flatStartM) / transitionM;
      const smooth = t * t * (3 - 2 * t);
      return rawElevation * smooth;
    }
    return rawElevation;
  };
  const elevationAt = (m: number): number => effectiveElevationAt(m);
  const gradePctAt = (m: number): number => {
    const mm = clamp(m, 0, dist);
    if (flatStartM > 0 && mm <= flatStartM) return 0;
    const x = clamp(mm / dist, 0, 1);
    const dx = 0.003;
    const x0 = Math.max(0, x - dx);
    const x1 = Math.min(1, x + dx);
    return (
      ((effectiveElevationAt(x1 * dist) - effectiveElevationAt(x0 * dist)) /
        ((x1 - x0) * dist)) *
      100
    );
  };

  // Integrate stats from the profile so menu numbers always match the route.
  const steps = Math.max(240, Math.round(dist / 5));
  let gain = 0;
  let maxGrade = -Infinity;
  let minGrade = Infinity;
  let prev = elevationAt(0);
  for (let i = 1; i <= steps; i++) {
    const m = (i / steps) * dist;
    const e = elevationAt(m);
    if (e > prev) gain += e - prev;
    prev = e;
    const g = gradePctAt(m);
    if (g > maxGrade) maxGrade = g;
    if (g < minGrade) minGrade = g;
  }

  const rawSections = (raw.sections ?? []).filter(
    (s) =>
      typeof s.name === "string" &&
      isFiniteNumber(s.startPct) &&
      isFiniteNumber(s.endPct) &&
      s.endPct > s.startPct,
  );
  const sections: TrailSection[] = rawSections.map((s) => {
    const startM = Math.round(clamp(s.startPct, 0, 1) * dist);
    const endM = Math.round(clamp(s.endPct, 0, 1) * dist);
    const subSteps = Math.max(20, Math.round((endM - startM) / 8));
    let sectionGain = 0;
    let sectionMax = -Infinity;
    let sectionMin = Infinity;
    let last = elevationAt(startM);
    for (let i = 1; i <= subSteps; i++) {
      const m = startM + ((endM - startM) * i) / subSteps;
      const e = elevationAt(m);
      if (e > last) sectionGain += e - last;
      last = e;
      const g = gradePctAt(m);
      if (g > sectionMax) sectionMax = g;
      if (g < sectionMin) sectionMin = g;
    }
    return {
      name: s.name,
      startM,
      endM,
      gainM: Math.round(sectionGain),
      maxGradePct: Math.round(sectionMax * 10) / 10,
      minGradePct: Math.round(sectionMin * 10) / 10,
    };
  });
  // Ensure the route always has at least one section for HUD labels.
  if (sections.length === 0) {
    sections.push({
      name: raw.name,
      startM: 0,
      endM: dist,
      gainM: Math.round(gain),
      maxGradePct: Math.round(maxGrade * 10) / 10,
      minGradePct: Math.round(minGrade * 10) / 10,
    });
  }

  const streets = parseStreets(raw.streets);
  return {
    id: raw.id,
    name: raw.name,
    tagline: raw.tagline,
    difficulty: DIFFICULTIES.has(raw.difficulty) ? raw.difficulty : "Moderate",
    biome,
    distanceM: dist,
    elevationGainM: Math.round(gain),
    maxGradePct: Math.round(maxGrade * 10) / 10,
    estimatedMin: Math.max(1, Math.round(raw.estimatedMin)),
    accent: raw.accent,
    sections,
    ...(streets ? { streets } : {}),
    elevationAt,
    gradePctAt,
  };
}

const catalog = trailsJson as RawCatalog;

export const TRAILS: readonly Trail[] = catalog.trails.map(buildTrail);

if (TRAILS.length === 0) {
  throw new Error("trails.json has no valid trails");
}

export const DEFAULT_TRAIL_ID = TRAILS[0].id;
export const TRAILS_SCHEMA_VERSION = catalog.schemaVersion;

export function getTrail(id: string): Trail | undefined {
  return TRAILS.find((t) => t.id === id);
}

export function sectionAt(trail: Trail, distanceM: number): TrailSection {
  const d = clamp(distanceM, 0, trail.distanceM);
  for (const s of trail.sections) {
    if (d >= s.startM && d < s.endM) return s;
  }
  return trail.sections[trail.sections.length - 1];
}

export function nextSectionAfter(trail: Trail, distanceM: number): TrailSection | null {
  const d = clamp(distanceM, 0, trail.distanceM);
  for (const s of trail.sections) {
    if (s.startM > d) return s;
  }
  return null;
}
