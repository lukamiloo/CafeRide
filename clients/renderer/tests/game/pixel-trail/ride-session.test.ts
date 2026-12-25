import { describe, expect, it } from "vitest";
import { RideSession } from "../../../src/game/pixel-trail/ride-session";
import { TRAILS } from "../../../src/game/pixel-trail/trails";
import type { Trail, TrailSection } from "../../../src/game/pixel-trail/types";
import { worldInfo } from "../../../src/game/pixel-trail/world";

function makeTrail(id: string, distanceM: number): Trail {
  const section: TrailSection = {
    name: "Whole route",
    startM: 0,
    endM: distanceM,
    gainM: 0,
    maxGradePct: 0,
    minGradePct: 0,
  };
  return {
    id,
    name: `Trail ${id}`,
    tagline: "",
    difficulty: "Easy",
    biome: TRAILS[0].biome,
    distanceM,
    elevationGainM: 0,
    maxGradePct: 0,
    estimatedMin: 1,
    accent: "#ffffff",
    sections: [section],
    elevationAt: (m) => Math.max(0, Math.min(distanceM, m)) * 0.01,
    gradePctAt: () => 1,
  };
}

const shortTrail = makeTrail("short", 10);
const otherTrail = makeTrail("other", 20);

describe("RideSession initial state", () => {
  it("defaults to the first catalog trail at the trailhead", () => {
    const session = new RideSession();
    expect(session.trail).toBe(TRAILS[0]);
    expect(session.distanceM).toBe(0);
    expect(session.elapsedS).toBe(0);
    expect(session.finished).toBe(false);
    expect(session.reachedFinish).toBe(false);
    expect(session.info).toEqual(worldInfo(TRAILS[0], 0));
  });

  it("accepts an explicit starting trail", () => {
    const session = new RideSession(shortTrail);
    expect(session.trail).toBe(shortTrail);
    expect(session.info.trail).toBe(shortTrail);
    expect(session.info.remainingM).toBe(10);
  });
});

describe("RideSession.advance", () => {
  it("integrates distance and elapsed time and returns derived route info", () => {
    const session = new RideSession(shortTrail);

    const first = session.advance(2, 1.5);
    expect(session.distanceM).toBeCloseTo(3, 12);
    expect(session.elapsedS).toBeCloseTo(2, 12);
    expect(first).toEqual(worldInfo(shortTrail, session.distanceM));
    expect(first.p).toBeCloseTo(0.3, 12);
    expect(first.remainingM).toBeCloseTo(7, 12);

    const second = session.advance(1.5, 2);
    expect(session.distanceM).toBeCloseTo(6, 12);
    expect(session.elapsedS).toBeCloseTo(3.5, 12);
    expect(second.remainingM).toBeCloseTo(4, 12);
    expect(session.finished).toBe(false);
    expect(session.reachedFinish).toBe(false);
  });

  it("treats negative speed as zero without rewinding distance or time", () => {
    const session = new RideSession(shortTrail);
    session.advance(2, 2); // 4 m, 2 s
    session.advance(3, -5);
    expect(session.distanceM).toBeCloseTo(4, 12);
    expect(session.elapsedS).toBeCloseTo(5, 12);
    expect(session.info).toEqual(worldInfo(shortTrail, 4));
  });

  it("clamps progress at the route finish", () => {
    const session = new RideSession(shortTrail);
    const info = session.advance(100, 5);
    expect(session.distanceM).toBe(10);
    expect(session.elapsedS).toBe(100);
    expect(info.p).toBe(1);
    expect(info.remainingM).toBe(0);
    expect(info.nextLandmarkM).toBe(0);
    expect(session.reachedFinish).toBe(true);
    expect(session.finished).toBe(false);

    // Still unfinished until complete() is called; further advance keeps time
    // moving but distance cannot exceed the route.
    session.advance(5, 50);
    expect(session.distanceM).toBe(10);
    expect(session.elapsedS).toBe(105);
  });

  it("triggers reachedFinish within half a millimetre of the route end", () => {
    const inside = new RideSession(shortTrail);
    inside.advance(1, 9.9994);
    expect(inside.distanceM).toBeCloseTo(9.9994, 12);
    expect(inside.reachedFinish).toBe(false);

    const within = new RideSession(shortTrail);
    within.advance(1, 9.9996);
    expect(within.distanceM).toBeCloseTo(9.9996, 12);
    expect(within.reachedFinish).toBe(true);
    expect(within.finished).toBe(false);

    const exact = new RideSession(shortTrail);
    exact.advance(1, 10);
    expect(exact.reachedFinish).toBe(true);
  });
});

describe("RideSession.complete", () => {
  it("clamps to the finish, marks finished, and makes later advances a no-op", () => {
    const session = new RideSession(shortTrail);
    session.advance(2, 1);
    const completed = session.complete();

    expect(session.finished).toBe(true);
    expect(session.distanceM).toBe(10);
    expect(session.reachedFinish).toBe(true);
    expect(completed).toEqual(worldInfo(shortTrail, 10));
    expect(completed.remainingM).toBe(0);

    const elapsed = session.elapsedS;
    const after = session.advance(30, 8);
    expect(session.finished).toBe(true);
    expect(session.distanceM).toBe(10);
    expect(session.elapsedS).toBe(elapsed);
    expect(after).toEqual(completed);

    // Calling complete again is harmless and idempotent.
    expect(session.complete()).toEqual(completed);
  });
});

describe("RideSession start/reset/replay", () => {
  it("reset keeps the trail but clears progress, time, and finish state", () => {
    const session = new RideSession(shortTrail);
    session.advance(4, 3);
    session.complete();
    expect(session.finished).toBe(true);

    session.reset();
    expect(session.trail).toBe(shortTrail);
    expect(session.distanceM).toBe(0);
    expect(session.elapsedS).toBe(0);
    expect(session.finished).toBe(false);
    expect(session.reachedFinish).toBe(false);
    expect(session.info).toEqual(worldInfo(shortTrail, 0));

    // A reset ride can advance again.
    session.advance(1, 2);
    expect(session.distanceM).toBe(2);
    expect(session.elapsedS).toBe(1);
  });

  it("start(trail) switches trails and resets; start() replays the current one", () => {
    const session = new RideSession(shortTrail);
    session.advance(2, 3);
    session.complete();

    session.start(otherTrail);
    expect(session.trail).toBe(otherTrail);
    expect(session.distanceM).toBe(0);
    expect(session.elapsedS).toBe(0);
    expect(session.finished).toBe(false);
    expect(session.info).toEqual(worldInfo(otherTrail, 0));

    session.advance(3, 4);
    session.start();
    expect(session.trail).toBe(otherTrail);
    expect(session.distanceM).toBe(0);
    expect(session.elapsedS).toBe(0);
    expect(session.finished).toBe(false);

    session.advance(1, 5);
    expect(session.distanceM).toBe(5);
    expect(session.finished).toBe(false);
  });
});

describe("RideSession looping", () => {
  it("wraps at the finish carrying leftover distance and accumulating laps", () => {
    const session = new RideSession(shortTrail);
    session.setLoopEnabled(true);
    expect(session.loop).toBe(true);
    expect(session.lap).toBe(1);

    session.advance(1, 12); // 12 m over a 10 m lap -> lap 2 at 2 m
    expect(session.distanceM).toBeCloseTo(2, 12);
    expect(session.totalDistanceM).toBeCloseTo(12, 12);
    expect(session.lap).toBe(2);
    expect(session.elapsedS).toBe(1);
    expect(session.finished).toBe(false);
    expect(session.reachedFinish).toBe(false);

    session.advance(1, 25); // +25 m -> 27 m cumulative: two more wraps, 7 m in
    expect(session.distanceM).toBeCloseTo(7, 12);
    expect(session.totalDistanceM).toBeCloseTo(37, 12);
    expect(session.lap).toBe(4);
    expect(session.finished).toBe(false);
  });

  it("stops wrapping when loop is turned back off", () => {
    const session = new RideSession(shortTrail);
    session.setLoopEnabled(true);
    session.advance(1, 6);
    expect(session.lap).toBe(1);
    session.setLoopEnabled(false);
    session.advance(2, 8); // clamps at finish
    expect(session.distanceM).toBe(10);
    expect(session.totalDistanceM).toBe(10);
    expect(session.lap).toBe(1);
    expect(session.reachedFinish).toBe(true);
    session.complete();
    expect(session.finished).toBe(true);
  });

  it("continues infinitely from the completion overlay", () => {
    const session = new RideSession(shortTrail);
    session.advance(1, 4);
    session.advance(2, 3); // reaches and clamps at 10
    session.complete();
    expect(session.finished).toBe(true);
    expect(session.continueLoopingFromFinish()).toBe(true);
    expect(session.finished).toBe(false);
    expect(session.loop).toBe(true);
    expect(session.distanceM).toBe(0);
    expect(session.lap).toBe(2);
    expect(session.totalDistanceM).toBe(10);
    expect(session.elapsedS).toBe(3);

    session.advance(1, 5);
    expect(session.distanceM).toBe(5);
    expect(session.totalDistanceM).toBe(15);
    expect(session.lap).toBe(2);
  });

  it("only continues from finish when the session actually completed", () => {
    const session = new RideSession(shortTrail);
    expect(session.continueLoopingFromFinish()).toBe(false);
    session.complete();
    session.continueLoopingFromFinish();
    expect(session.continueLoopingFromFinish()).toBe(false);
  });

  it("reset/start clear loop mode, laps and cumulative totals", () => {
    const session = new RideSession(shortTrail);
    session.setLoopEnabled(true);
    session.advance(1, 16); // lap 2, 6 m
    session.reset();
    expect(session.loop).toBe(false);
    expect(session.lap).toBe(1);
    expect(session.totalDistanceM).toBe(0);
    session.setLoopEnabled(true);
    session.advance(1, 16);
    session.start(otherTrail);
    expect(session.loop).toBe(false);
    expect(session.lap).toBe(1);
    expect(session.totalDistanceM).toBe(0);
    expect(session.trail).toBe(otherTrail);
  });
});
