import { describe, expect, it } from "vitest";
import { TRAILS } from "../../../src/game/pixel-trail/trails";
import type { Trail, TrailSection } from "../../../src/game/pixel-trail/types";
import {
  BEAN_BONUS_XP,
  BEAN_OFFSET_M,
  beanSlotsInRange,
  beansBefore,
  beansPerLap,
} from "../../../src/game/pixel-trail/beans";
import {
  LANDMARK_M,
  MAX_RIDE_SPEED_MPS,
  REWARDS,
  advanceRideSpeed,
  effortColorForPower,
  estimatedSpeedMps,
  hrColorForBpm,
  inclinePercentAt,
  loopedWorldInfo,
  milestoneMessage,
  rewardForLevel,
  worldInfo,
} from "../../../src/game/pixel-trail/world";

function makeTrail(overrides: Partial<Trail> & { gradePct?: number } = {}): Trail {
  const { gradePct, ...trailOverrides } = overrides;
  const grade = gradePct ?? 2.5;
  const sections: TrailSection[] = [
    { name: "Start", startM: 0, endM: 1000, gainM: 0, maxGradePct: 2.5, minGradePct: 2.5 },
    { name: "Middle", startM: 1000, endM: 2000, gainM: 0, maxGradePct: 2.5, minGradePct: 2.5 },
    { name: "Finish", startM: 2000, endM: 2500, gainM: 0, maxGradePct: 2.5, minGradePct: 2.5 },
  ];
  return {
    id: "test-trail",
    name: "Test Trail",
    tagline: "Synthetic route",
    difficulty: "Easy",
    biome: TRAILS[0].biome,
    distanceM: 2500,
    elevationGainM: 62,
    maxGradePct: 2.5,
    estimatedMin: 6,
    accent: "#ffffff",
    sections,
    elevationAt: (m) => Math.max(0, Math.min(m, 2500)) * (grade / 100),
    gradePctAt: () => grade,
    ...trailOverrides,
  };
}

// Integrate to steady state using the public step function only.
function steadySpeed(powerW: number, weightKg: number, gradePct: number): number {
  let v = 0;
  for (let i = 0; i < 4000; i++) {
    const next = advanceRideSpeed(v, powerW, weightKg, gradePct, 1);
    if (Math.abs(next - v) < 1e-10) return next;
    v = next;
  }
  return v;
}

describe("advanceRideSpeed timestep and limits", () => {
  it("returns early for dt <= 0 without applying caps or resistance", () => {
    expect(advanceRideSpeed(5, 200, 75, 5, 0)).toBe(5);
    expect(advanceRideSpeed(20, 0, 75, 20, 0)).toBe(20);
    expect(advanceRideSpeed(-4, 200, 75, 0, 0)).toBe(0);
    expect(advanceRideSpeed(5, 200, 75, 5, -1)).toBe(5);
    expect(advanceRideSpeed(5, 200, 75, 5, Number.NaN)).toBe(5);
  });

  it("keeps a stopped rider put on flat or uphill with zero power", () => {
    expect(advanceRideSpeed(0, 0, 75, 0, 1)).toBe(0);
    expect(advanceRideSpeed(0, 0, 75, 5, 5)).toBe(0);
    expect(advanceRideSpeed(0, 0, 75, 20, 3600)).toBe(0);
  });

  it("coasts down on flat roads from speed and never goes negative", () => {
    const coasted = advanceRideSpeed(8, 0, 75, 0, 2);
    expect(coasted).toBeLessThan(8);
    expect(coasted).toBeGreaterThan(0);
    expect(advanceRideSpeed(0.1, 0, 75, 20, 30)).toBeGreaterThanOrEqual(0);
  });

  it("accelerates from rest on descents with zero power", () => {
    const t1 = advanceRideSpeed(0, 0, 75, -4, 1);
    const t5 = advanceRideSpeed(0, 0, 75, -4, 5);
    expect(t1).toBeGreaterThan(0);
    expect(t5).toBeGreaterThan(t1);
    expect(t5).toBeLessThanOrEqual(MAX_RIDE_SPEED_MPS);
    // Flat at rest with 0 W stays put, so the descent gain is gravitational.
    expect(advanceRideSpeed(0, 0, 75, 0, 5)).toBe(0);
  });

  it("makes speed monotonic in power", () => {
    const powers = [0, 60, 120, 180, 260, 400, 700];
    for (const grade of [-6, 0, 4, 8]) {
      for (const start of [0, 5]) {
        let prev = -Infinity;
        for (const p of powers) {
          const v = advanceRideSpeed(start, p, 75, grade, 2);
          expect(v).toBeGreaterThanOrEqual(prev - 1e-12);
          prev = v;
        }
      }
    }
    // At rest, watts move the rider while 0 W does not.
    expect(advanceRideSpeed(0, 200, 75, 4, 2)).toBeGreaterThan(0);
  });

  it("orders flat vs climbs and descents at the same power", () => {
    const power = 180;
    const climb = advanceRideSpeed(0, power, 75, 4, 5);
    const flat = advanceRideSpeed(0, power, 75, 0, 5);
    const descent = advanceRideSpeed(0, power, 75, -4, 5);
    expect(climb).toBeGreaterThan(0);
    expect(climb).toBeLessThan(flat);
    expect(flat).toBeLessThan(descent);
    // More power still means more speed even uphill.
    expect(steadySpeed(300, 75, 4)).toBeGreaterThan(steadySpeed(180, 75, 4));
  });

  it("orders weight: heavier riders climb slower, descend faster", () => {
    expect(steadySpeed(200, 110, 4)).toBeLessThan(steadySpeed(200, 60, 4));
    expect(steadySpeed(0, 110, -4)).toBeGreaterThan(steadySpeed(0, 60, -4));
  });

  it("clamps weight below 35 kg to the same rider model", () => {
    expect(advanceRideSpeed(0, 200, -50, 4, 5)).toBe(advanceRideSpeed(0, 200, 35, 4, 5));
    expect(advanceRideSpeed(0, 200, 0, 4, 5)).toBe(advanceRideSpeed(0, 200, 35, 4, 5));
  });

  it("clamps grade to +/-20%", () => {
    expect(advanceRideSpeed(5, 200, 75, 25, 2)).toBe(advanceRideSpeed(5, 200, 75, 20, 2));
    expect(advanceRideSpeed(5, 200, 75, -40, 2)).toBe(advanceRideSpeed(5, 200, 75, -20, 2));
    expect(advanceRideSpeed(0, 0, 75, -20, 1)).toBeGreaterThan(0);
  });

  it("clamps acceleration to +3 / -4 m/s^2", () => {
    // Huge power from rest: limited to +3 m/s^2.
    expect(advanceRideSpeed(0, 1000, 75, 0, 0.1)).toBeCloseTo(0.3, 10);
    expect(advanceRideSpeed(0, 1e9, 75, 0, 0.1)).toBeCloseTo(0.3, 10);
    // Even the steepest climb at speed never sheds more than 4 m/s^2.
    const steep = advanceRideSpeed(10, 0, 75, 20, 0.1);
    expect(steep).toBeLessThan(10);
    expect(steep).toBeGreaterThanOrEqual(10 - 4 * 0.1 - 1e-9);
    const violent = advanceRideSpeed(10, 0, 75, 20, 1);
    expect(violent).toBeGreaterThanOrEqual(10 - 4 * 1 - 1e-9);
    expect(violent).toBeGreaterThanOrEqual(0);
  });

  it("respects the speed cap and stays finite for extreme inputs", () => {
    // Inputs above the cap are clamped before stepping; coasting from the cap
    // slows down but never exceeds it.
    const coastFromAbove = advanceRideSpeed(20, 0, 75, 0, 1);
    expect(coastFromAbove).toBeLessThanOrEqual(MAX_RIDE_SPEED_MPS);
    expect(coastFromAbove).toBeGreaterThan(0);
    expect(advanceRideSpeed(20, 5000, 75, -20, 1)).toBe(MAX_RIDE_SPEED_MPS);
    expect(advanceRideSpeed(16.7, 5000, 75, -20, 10)).toBe(MAX_RIDE_SPEED_MPS);
    expect(advanceRideSpeed(0, 1e9, 1e9, -20, 120)).toBeLessThanOrEqual(MAX_RIDE_SPEED_MPS);
    const extreme = advanceRideSpeed(0, 1e9, 1e9, 20, 120);
    expect(Number.isFinite(extreme)).toBe(true);
    expect(extreme).toBeGreaterThanOrEqual(0);
    const cold = advanceRideSpeed(0, 0, 0, 0, 5);
    expect(cold).toBe(0);
    for (const grade of [-20, -4, 0, 4, 20]) {
      for (const p of [0, 180, 600]) {
        const v = advanceRideSpeed(3, p, 75, grade, 0.7);
        expect(Number.isFinite(v)).toBe(true);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(MAX_RIDE_SPEED_MPS);
      }
    }
  });

  it("matches pinned steady-state sanity speeds (75 kg)", () => {
    expect(steadySpeed(180, 75, 0)).toBeCloseTo(8.662, 1);
    expect(steadySpeed(180, 75, 4)).toBeCloseTo(4.302, 1);
    expect(steadySpeed(180, 75, -4)).toBeCloseTo(13.844, 1);
    expect(steadySpeed(300, 75, 4)).toBeCloseTo(6.407, 1);
  });
});

describe("estimatedSpeedMps", () => {
  it("prefers power when over 5 W and caps at 16 m/s", () => {
    expect(estimatedSpeedMps(200, 0)).toBeCloseTo(7.5, 10);
    expect(estimatedSpeedMps(200, 120)).toBeCloseTo(7.5, 10);
    expect(estimatedSpeedMps(1000, 0)).toBe(16);
    expect(estimatedSpeedMps(6, 0)).toBeCloseTo((12 + 6 * 0.075) / 3.6, 10);
  });

  it("falls back to cadence when power is absent/<=5 W and caps at 12 m/s", () => {
    expect(estimatedSpeedMps(5, 80)).toBeCloseTo((80 * 0.24) / 3.6, 10);
    expect(estimatedSpeedMps(0, 80)).toBeCloseTo(5.333333, 4);
    expect(estimatedSpeedMps(0, 1000)).toBe(12);
    expect(estimatedSpeedMps(0, 5)).toBe(0);
    expect(estimatedSpeedMps(0, 0)).toBe(0);
    expect(estimatedSpeedMps(-50, -10)).toBe(0);
  });
});

describe("worldInfo", () => {
  const trail = makeTrail();

  it("floors distances and clamps outside the route", () => {
    const info = worldInfo(trail, 1000);
    expect(info.trail).toBe(trail);
    expect(info.biome).toBe(trail.biome);
    expect(info.p).toBeCloseTo(0.4, 12);
    expect(info.remainingM).toBe(1500);
    expect(info.postcardCount).toBe(1);
    expect(info.elevationM).toBe(trail.elevationAt(1000));
    expect(info.gradePct).toBe(trail.gradePctAt(1000));
    expect(info.section).toBe(trail.sections[1]);
    expect(info.nextSection).toBe(trail.sections[2]);

    const before = worldInfo(trail, -500);
    expect(before.p).toBe(0);
    expect(before.remainingM).toBe(2500);
    expect(before.nextLandmarkM).toBe(LANDMARK_M);
    expect(before.postcardCount).toBe(0);
    expect(before.beans).toBe(0);
    expect(before.xpInLevel).toBe(0);
    expect(before.level).toBe(1);
    expect(before.elevationM).toBe(trail.elevationAt(0));
    expect(before.section).toBe(trail.sections[0]);
    expect(before.nextSection).toBe(trail.sections[1]);

    const after = worldInfo(trail, 9000);
    expect(after.p).toBe(1);
    expect(after.remainingM).toBe(0);
    expect(after.nextLandmarkM).toBe(0);
    expect(after.beans).toBe(beansPerLap(trail));
    expect(after.beans).toBe(beansBefore(trail, 2500));
    expect(after.section).toBe(trail.sections[2]);
    expect(after.nextSection).toBeNull();
  });

  it("rounds landmark countdowns and hits exact 1 km boundaries", () => {
    expect(worldInfo(trail, 0).nextLandmarkM).toBe(1000);
    expect(worldInfo(trail, 999).nextLandmarkM).toBeCloseTo(1, 10);
    expect(worldInfo(trail, 999).postcardCount).toBe(0);
    expect(worldInfo(trail, 1000).nextLandmarkM).toBe(1000);
    expect(worldInfo(trail, 1000).postcardCount).toBe(1);
    expect(worldInfo(trail, 1999).nextLandmarkM).toBeCloseTo(1, 10);
    expect(worldInfo(trail, 1999).postcardCount).toBe(1);
    expect(worldInfo(trail, 2000).nextLandmarkM).toBe(500);
    expect(worldInfo(trail, 2000).postcardCount).toBe(2);

    // Near the finish the next landmark is the finish itself.
    expect(worldInfo(trail, 2400).nextLandmarkM).toBeCloseTo(100, 10);
    expect(worldInfo(trail, 2499.5).nextLandmarkM).toBeCloseTo(0.5, 10);
    expect(worldInfo(trail, 2499.999).nextLandmarkM).toBeCloseTo(0.001, 9);
    // Within the 1 mm finish tolerance the countdown is zeroed.
    expect(worldInfo(trail, 2499.9995).nextLandmarkM).toBe(0);
  });

  it("derives grade-aware beans, XP, levels, and boundaries from distance", () => {
    const slots = beanSlotsInRange(trail, 0, 2500);
    expect(slots.length).toBeGreaterThan(0);
    const first = slots[0];
    expect(first.m).toBeGreaterThanOrEqual(BEAN_OFFSET_M);
    expect(first.m).toBeLessThan(100);
    expect(worldInfo(trail, first.m - 0.001).beans).toBe(0);
    expect(worldInfo(trail, 0).beans).toBe(0);

    const atFirst = worldInfo(trail, first.m);
    const firstXp = Math.floor(first.m * 0.1) + BEAN_BONUS_XP;
    expect(atFirst.beans).toBe(1);
    expect(atFirst.xpInLevel).toBe(firstXp % 250);
    expect(atFirst.level).toBe(Math.floor(firstXp / 250) + 1);

    // Every sampled distance agrees with the deterministic bean schedule and
    // XP/level bookkeeping, including at 1 km postcard boundaries.
    for (const d of [0, 9, 165, 999, 1000, 1234.5, 1999, 2000, 2499, 2500]) {
      const info = worldInfo(trail, d);
      const beans = beansBefore(trail, d);
      const xp = Math.floor(d * 0.1) + beans * BEAN_BONUS_XP;
      expect(info.beans).toBe(beans);
      expect(info.level).toBe(Math.floor(xp / 250) + 1);
      expect(info.xpInLevel).toBe(xp % 250);
    }

    const at999 = worldInfo(trail, 999);
    expect(at999.level).toBe(Math.floor((Math.floor(999 * 0.1) + at999.beans * BEAN_BONUS_XP) / 250) + 1);
    const atFinish = worldInfo(trail, 2500);
    expect(atFinish.beans).toBe(beansPerLap(trail));
    const finishXp = Math.floor(2500 * 0.1) + atFinish.beans * BEAN_BONUS_XP;
    expect(atFinish.xpInLevel).toBe(finishXp % 250);
    expect(atFinish.level).toBe(Math.floor(finishXp / 250) + 1);
  });

  it("showers beans on steep climbs and rations them on flats/descents", () => {
    const flat = makeTrail({ distanceM: 3000, gradePct: 0 });
    const steep = makeTrail({ distanceM: 3000, gradePct: 6 });
    const descent = makeTrail({ distanceM: 3000, gradePct: -3 });
    const perKm = (t: Trail): number => beansPerLap(t) / (t.distanceM / 1000);
    expect(perKm(steep)).toBeGreaterThan(perKm(flat) * 5);
    expect(perKm(steep)).toBeGreaterThan(perKm(descent) * 8);
    expect(perKm(flat)).toBeLessThan(6); // rarer than the old fixed 1 per 165 m
    expect(perKm(steep)).toBeGreaterThan(25);
  });

  it("works with the real catalog trail sections", () => {
    const brew = TRAILS[0];
    expect(brew.id).toBe("brew-bay");
    const info = worldInfo(brew, 2500);
    expect(info.section.name).toBe("Lighthouse Rise");
    expect(info.nextSection?.name).toBe("Café Coast");
    expect(info.gradePct).toBe(brew.gradePctAt(2500));
  });
});

describe("rewards and colours", () => {
  it("cycles reward names per level", () => {
    expect(REWARDS.length).toBeGreaterThan(0);
    expect(new Set(REWARDS).size).toBe(REWARDS.length);
    for (const reward of REWARDS) expect(reward.length).toBeGreaterThan(0);
    for (let level = 1; level <= REWARDS.length; level++) {
      expect(rewardForLevel(level)).toBe(REWARDS[level - 1]);
    }
    expect(rewardForLevel(REWARDS.length + 1)).toBe(REWARDS[0]);
    expect(rewardForLevel(REWARDS.length * 2)).toBe(REWARDS[REWARDS.length - 1]);
  });

  it("maps power to effort colours at the documented thresholds", () => {
    expect(effortColorForPower(-10)).toBe("#60a5fa");
    expect(effortColorForPower(0)).toBe("#60a5fa");
    expect(effortColorForPower(99.9)).toBe("#60a5fa");
    expect(effortColorForPower(100)).toBe("#4fd1c5");
    expect(effortColorForPower(179.9)).toBe("#4fd1c5");
    expect(effortColorForPower(180)).toBe("#f6c85f");
    expect(effortColorForPower(259.9)).toBe("#f6c85f");
    expect(effortColorForPower(260)).toBe("#fb7185");
    expect(effortColorForPower(1000)).toBe("#fb7185");
  });

  it("maps HR to colours, with grey when no strap is present", () => {
    expect(hrColorForBpm(null)).toBe("#4b5563");
    expect(hrColorForBpm(0)).toBe("#60a5fa");
    expect(hrColorForBpm(109.9)).toBe("#60a5fa");
    expect(hrColorForBpm(110)).toBe("#4fd1c5");
    expect(hrColorForBpm(144.9)).toBe("#4fd1c5");
    expect(hrColorForBpm(145)).toBe("#f6c85f");
    expect(hrColorForBpm(169.9)).toBe("#f6c85f");
    expect(hrColorForBpm(170)).toBe("#fb7185");
    expect(hrColorForBpm(220)).toBe("#fb7185");
  });
});

describe("inclinePercentAt", () => {
  it("is deterministic, clamped to +/-5%, and rounded to 0.1", () => {
    expect(inclinePercentAt(0)).toBe(1.3);
    expect(inclinePercentAt(-10)).toBe(1.3);
    expect(inclinePercentAt(100)).toBe(1.2);
    expect(inclinePercentAt(500)).toBe(2.1);
    expect(inclinePercentAt(1000)).toBe(-0.4);
    for (let m = 0; m <= 12000; m += 37) {
      const v = inclinePercentAt(m);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThanOrEqual(-5);
      expect(v).toBeLessThanOrEqual(5);
      expect(Math.abs(v * 10 - Math.round(v * 10))).toBeLessThan(1e-9);
      expect(inclinePercentAt(m)).toBe(v);
    }
  });
});

describe("milestoneMessage", () => {
  it("names the landmark number and uppercases the trail name", () => {
    const trail = makeTrail();
    expect(milestoneMessage(trail, 1000)).toBe("POSTCARD FOUND · LANDMARK #1 · TEST TRAIL");
    expect(milestoneMessage(trail, 2400)).toBe("POSTCARD FOUND · LANDMARK #2 · TEST TRAIL");
    expect(milestoneMessage(trail, 2500)).toBe("POSTCARD FOUND · LANDMARK #3 · TEST TRAIL");
    expect(milestoneMessage(trail, 0)).toBe("POSTCARD FOUND · LANDMARK #1 · TEST TRAIL");
    expect(milestoneMessage(trail, -500)).toBe("POSTCARD FOUND · LANDMARK #1 · TEST TRAIL");
  });
});

describe("loopedWorldInfo", () => {
  const trail = makeTrail({ distanceM: 2000 });

  it("matches worldInfo exactly on the first lap", () => {
    expect(loopedWorldInfo(trail, 500, 500)).toEqual(worldInfo(trail, 500));
    expect(loopedWorldInfo(trail, 0, 0)).toEqual(worldInfo(trail, 0));
  });

  it("accumulates rewards, postcards and XP across laps while keeping lap fields", () => {
    const info = loopedWorldInfo(trail, 200, 2200);
    const base = worldInfo(trail, 200);
    expect(info.p).toBeCloseTo(base.p, 12);
    expect(info.elevationM).toBeCloseTo(base.elevationM, 12);
    expect(info.gradePct).toBe(base.gradePct);
    expect(info.section).toBe(base.section);
    expect(info.remainingM).toBeCloseTo(base.remainingM, 12);
    expect(info.postcardCount).toBe(2);
    expect(info.beans).toBe(beansPerLap(trail) + beansBefore(trail, 200));
    const xp = Math.floor(2200 * 0.1) + info.beans * BEAN_BONUS_XP;
    expect(info.level).toBe(Math.floor(xp / 250) + 1);
    expect(info.xpInLevel).toBe(xp % 250);
    expect(info.nextLandmarkM).toBeCloseTo(800, 9);
  });

  it("hands the next postcard landmark over cleanly at lap boundaries", () => {
    expect(loopedWorldInfo(trail, 0, 2000).postcardCount).toBe(2);
    expect(loopedWorldInfo(trail, 0, 2000).nextLandmarkM).toBe(1000);
    expect(loopedWorldInfo(trail, 1999, 3999).nextLandmarkM).toBeCloseTo(1, 9);
    const finished = loopedWorldInfo(trail, 2000, 4000);
    expect(finished.postcardCount).toBe(4);
    expect(finished.nextLandmarkM).toBe(0);
  });
});
