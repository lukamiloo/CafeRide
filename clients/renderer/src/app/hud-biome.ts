// Pure helpers for choosing the pop-out HUD's Cade-cam biome and for resolving
// the trail context of standard (no-nonsense) workouts. Kept free of DOM and
// Electron imports so the rules can be unit-tested directly.

export interface HudTrailOption {
  id: string;
}

// Returns the preferred trail id when it exists in the catalog, else null.
export function resolveHudTrailId(
  preferredId: string | null | undefined,
  trails: readonly HudTrailOption[],
): string | null {
  if (typeof preferredId !== "string" || preferredId.length === 0) return null;
  return trails.some((trail) => trail.id === preferredId) ? preferredId : null;
}

// Stable FNV-1a hash used only to pick a deterministic fallback trail.
function stableTrailHash(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

// Pick the trail whose biome the HUD Cade cam should use when the ride has no
// explicit map (standard/no-nonsense workouts, or a HUD waiting for route
// context): the last chosen workout map wins while it is still in the catalog;
// otherwise a stable non-first trail is derived from the workout id so standard
// workouts are not all Brew Bay.
export function resolveHudWorkoutTrailId(
  trails: readonly HudTrailOption[],
  lastWorkoutTrailId?: string | null,
  workoutId?: string | null,
): string | undefined {
  const last = resolveHudTrailId(lastWorkoutTrailId, trails);
  if (last) return last;
  if (trails.length === 0) return undefined;
  const pool = trails.length > 1 ? trails.slice(1) : trails;
  if (typeof workoutId === "string" && workoutId.length > 0) {
    return pool[stableTrailHash(workoutId) % pool.length]?.id;
  }
  return pool[0]?.id;
}
