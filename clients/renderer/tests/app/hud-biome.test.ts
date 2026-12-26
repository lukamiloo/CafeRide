import { describe, expect, it } from "vitest";
import {
  resolveHudTrailId,
  resolveHudWorkoutTrailId,
} from "../../src/app/hud-biome";

const TRAILS = [
  { id: "brew-bay" },
  { id: "city-trail" },
  { id: "pinewood-pump" },
  { id: "flatlands-of-bore" },
];

describe("resolveHudTrailId", () => {
  it("accepts known trail ids and rejects missing/unknown ones", () => {
    expect(resolveHudTrailId("city-trail", TRAILS)).toBe("city-trail");
    for (const bad of [null, undefined, "", "nope"]) {
      expect(resolveHudTrailId(bad, TRAILS)).toBeNull();
    }
  });
});

describe("resolveHudWorkoutTrailId", () => {
  it("prefers the last chosen workout map while it is in the catalog", () => {
    expect(resolveHudWorkoutTrailId(TRAILS, "flatlands-of-bore", "w1")).toBe(
      "flatlands-of-bore",
    );
    // Invalid remembered ids fall through to the deterministic fallback.
    expect(resolveHudWorkoutTrailId(TRAILS, "removed-map", "w1")).toBe(
      resolveHudWorkoutTrailId(TRAILS, null, "w1"),
    );
  });

  it("falls back deterministically to a non-first trail for each workout id", () => {
    const pool = new Set(TRAILS.slice(1).map((trail) => trail.id));
    for (const workoutId of ["w1", "tempo", "sprint-4x4", "custom:123"]) {
      const picked = resolveHudWorkoutTrailId(TRAILS, null, workoutId);
      expect(picked).toBeDefined();
      expect(pool.has(picked ?? "")).toBe(true);
      expect(picked).not.toBe("brew-bay");
      expect(resolveHudWorkoutTrailId(TRAILS, undefined, workoutId)).toBe(picked);
    }
    const spread = new Set(
      Array.from({ length: 40 }, (_, i) =>
        resolveHudWorkoutTrailId(TRAILS, null, `workout-${i}`),
      ),
    );
    expect(spread.size).toBeGreaterThan(1);
  });

  it("uses the first non-Brew trail without a workout id and handles tiny catalogs", () => {
    expect(resolveHudWorkoutTrailId(TRAILS)).toBe("city-trail");
    expect(resolveHudWorkoutTrailId([])).toBeUndefined();
    expect(resolveHudWorkoutTrailId([{ id: "brew-bay" }], null, "w1")).toBe("brew-bay");
  });
});
