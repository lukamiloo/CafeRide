import { describe, expect, it } from "vitest";
import {
  METRIC_CADENCE,
  METRIC_HEART_RATE,
  METRIC_POWER,
  METRIC_SPEED,
  type SensorSample,
} from "@caferide/core";
import { RiderTelemetry } from "../../../src/game/pixel-trail/rider-telemetry";
import {
  PEDAL_ANIM_FACTOR,
  WHEEL_SPIN_PER_MPS,
  advanceRideSpeed,
  estimatedSpeedMps,
} from "../../../src/game/pixel-trail/world";

function sample(metric: number, value: number, sensorId = 1): SensorSample {
  return { sensorId, metric, value, timestampMs: 1000 };
}

const ease = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);

describe("RiderTelemetry initial state and sample ingestion", () => {
  it("starts with zeroed raw/smoothed values, no signals, and null HR", () => {
    const t = new RiderTelemetry();
    expect(t.powerW).toBe(0);
    expect(t.cadenceRpm).toBe(0);
    expect(t.heartRateBpm).toBeNull();
    expect(t.hasPowerSignal).toBe(false);
    expect(t.hasCadenceSignal).toBe(false);
    expect(t.powerWOrNull).toBeNull();
    expect(t.cadenceRpmOrNull).toBeNull();
    expect(t.smoothPowerW).toBe(0);
    expect(t.smoothCadenceRpm).toBe(0);
    expect(t.smoothSpeedMps).toBe(0);
    expect(t.smoothHrBpm).toBeNull();
    expect(t.pedalAngle).toBe(0);
    expect(t.wheelAngle).toBe(0);
  });

  it("ingests power, cadence, HR, and speed samples; ignores unknown metrics", () => {
    const t = new RiderTelemetry();
    t.onSamples([
      sample(METRIC_POWER, 250),
      sample(METRIC_CADENCE, 90),
      sample(METRIC_HEART_RATE, 150),
      sample(METRIC_SPEED, 7),
      sample(99, 123),
    ]);
    expect(t.powerW).toBe(250);
    expect(t.cadenceRpm).toBe(90);
    expect(t.heartRateBpm).toBe(150);
    expect(t.hasPowerSignal).toBe(true);
    expect(t.hasCadenceSignal).toBe(true);
    expect(t.powerWOrNull).toBe(250);
    expect(t.cadenceRpmOrNull).toBe(90);
  });

  it("distinguishes a real zero reading from not received", () => {
    const t = new RiderTelemetry();
    t.onSamples([
      sample(METRIC_POWER, 0),
      sample(METRIC_CADENCE, 0),
      sample(METRIC_HEART_RATE, 0),
    ]);
    expect(t.hasPowerSignal).toBe(true);
    expect(t.hasCadenceSignal).toBe(true);
    expect(t.powerW).toBe(0);
    expect(t.cadenceRpm).toBe(0);
    expect(t.powerWOrNull).toBe(0);
    expect(t.cadenceRpmOrNull).toBe(0);
    expect(t.heartRateBpm).toBe(0);
  });

  it("uses the last sample per metric within a batch", () => {
    const t = new RiderTelemetry();
    t.onSamples([
      sample(METRIC_POWER, 100),
      sample(METRIC_POWER, 180),
      sample(METRIC_CADENCE, 60),
      sample(METRIC_CADENCE, 75),
      sample(METRIC_HEART_RATE, 120),
      sample(METRIC_HEART_RATE, 130),
    ]);
    expect(t.powerW).toBe(180);
    expect(t.cadenceRpm).toBe(75);
    expect(t.heartRateBpm).toBe(130);
  });
});

describe("RiderTelemetry.resetForRide", () => {
  it("resets smoothed values and phases, seeding from current raw readings", () => {
    const t = new RiderTelemetry();
    t.onSamples([
      sample(METRIC_POWER, 220),
      sample(METRIC_CADENCE, 90),
      sample(METRIC_HEART_RATE, 140),
      sample(METRIC_SPEED, 12),
    ]);
    t.updateOnline(1, 0, 75);
    t.updateOffline(0.05);
    expect(t.pedalAngle).toBeGreaterThan(0);
    expect(t.wheelAngle).toBeGreaterThan(0);

    t.resetForRide();

    expect(t.pedalAngle).toBe(0);
    expect(t.wheelAngle).toBe(0);
    expect(t.smoothPowerW).toBe(220);
    expect(t.smoothCadenceRpm).toBe(90);
    expect(t.smoothSpeedMps).toBe(0);
    expect(t.smoothHrBpm).toBe(140);
    // Raw readings and signal flags survive a reset.
    expect(t.powerW).toBe(220);
    expect(t.cadenceRpm).toBe(90);
    expect(t.heartRateBpm).toBe(140);
    expect(t.hasPowerSignal).toBe(true);
    expect(t.hasCadenceSignal).toBe(true);
  });

  it("clamps negative raw power/cadence to zero when seeding, and keeps HR 0", () => {
    const t = new RiderTelemetry();
    t.onSamples([
      sample(METRIC_POWER, -30),
      sample(METRIC_CADENCE, -5),
      sample(METRIC_HEART_RATE, 0),
    ]);
    t.resetForRide();
    expect(t.powerW).toBe(-30);
    expect(t.cadenceRpm).toBe(-5);
    expect(t.smoothPowerW).toBe(0);
    expect(t.smoothCadenceRpm).toBe(0);
    expect(t.smoothHrBpm).toBe(0);
  });

  it("leaves smooth HR null when no HR sample has arrived", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_POWER, 100)]);
    t.resetForRide();
    expect(t.smoothHrBpm).toBeNull();
  });
});

describe("RiderTelemetry speed sources", () => {
  it("physics mode integrates speed from smoothed power, grade, and weight", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_POWER, 200), sample(METRIC_SPEED, 15)]);
    t.resetForRide();
    t.updateOnline(1, 0, 75);
    // Speed samples are ignored in physics mode.
    expect(t.smoothSpeedMps).toBeCloseTo(advanceRideSpeed(0, 200, 75, 0, 1), 10);
    expect(t.smoothSpeedMps).toBeGreaterThan(0);
    expect(t.smoothSpeedMps).toBeLessThan(15);
  });

  it("physics mode climbs slower and descends faster than flat at the same power", () => {
    const run = (gradePct: number, weightKg = 75, powerW = 200): number => {
      const t = new RiderTelemetry();
      t.onSamples([sample(METRIC_POWER, powerW)]);
      t.resetForRide();
      for (let i = 0; i < 20; i++) t.updateOnline(1, gradePct, weightKg);
      return t.smoothSpeedMps;
    };
    const climb = run(4);
    const flat = run(0);
    const descent = run(-4);
    expect(climb).toBeGreaterThan(0);
    expect(climb).toBeLessThan(flat);
    expect(flat).toBeLessThan(descent);
    expect(run(4, 100)).toBeLessThan(run(4, 60));
  });

  it("falls back to cadence-estimated speed when no power signal is present", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_CADENCE, 80)]);
    expect(t.hasPowerSignal).toBe(false);
    t.resetForRide();
    t.updateOnline(1, 0, 75);
    const target = estimatedSpeedMps(0, 80);
    expect(target).toBeGreaterThan(0);
    expect(t.smoothSpeedMps).toBeCloseTo(target * ease(4.6, 1), 10);
  });

  it("treats a present 0 W power signal as physics, not cadence fallback", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_POWER, 0), sample(METRIC_CADENCE, 90)]);
    t.resetForRide();
    t.updateOnline(1, 0, 75);
    expect(t.smoothSpeedMps).toBe(0);

    const descent = new RiderTelemetry();
    descent.onSamples([sample(METRIC_POWER, 0), sample(METRIC_CADENCE, 90)]);
    descent.resetForRide();
    descent.updateOnline(1, -4, 75);
    expect(descent.smoothSpeedMps).toBeGreaterThan(0);
    expect(descent.smoothSpeedMps).toBeCloseTo(advanceRideSpeed(0, 0, 75, -4, 1), 10);
  });

  it("cadence fallback with zero cadence stays at rest", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_CADENCE, 0)]);
    t.resetForRide();
    t.updateOnline(1, 0, 75);
    expect(t.smoothSpeedMps).toBe(0);
  });

  it("sensor mode eases toward the reported speed stream", () => {
    const t = new RiderTelemetry({ speedSource: "sensor" });
    t.onSamples([sample(METRIC_SPEED, 10)]);
    t.resetForRide();
    expect(t.smoothSpeedMps).toBe(0);

    t.updateOnline(1, 0, 75);
    const after1 = 10 * ease(4.6, 1);
    expect(t.smoothSpeedMps).toBeCloseTo(after1, 10);

    t.updateOnline(0.5, 0, 75);
    const after2 = after1 + (10 - after1) * ease(4.6, 0.5);
    expect(t.smoothSpeedMps).toBeCloseTo(after2, 10);

    t.onSamples([sample(METRIC_SPEED, 0)]);
    t.updateOnline(1, 0, 75);
    expect(t.smoothSpeedMps).toBeCloseTo(after2 * (1 - ease(4.6, 1)), 10);
  });

  it("sensor mode clamps negative speed to zero and ignores power/grade physics", () => {
    const t = new RiderTelemetry({ speedSource: "sensor" });
    t.onSamples([sample(METRIC_POWER, 300), sample(METRIC_SPEED, 2)]);
    t.resetForRide();
    t.updateOnline(1, 4, 75);
    // Eased toward 2 m/s, not the physics speed for 300 W uphill.
    expect(t.smoothSpeedMps).toBeCloseTo(2 * ease(4.6, 1), 10);
    expect(t.smoothSpeedMps).toBeLessThan(2);

    t.onSamples([sample(METRIC_SPEED, -5)]);
    for (let i = 0; i < 5; i++) t.updateOnline(1, 0, 75);
    expect(t.smoothSpeedMps).toBeGreaterThanOrEqual(0);
    expect(t.smoothSpeedMps).toBeLessThan(0.05);
  });
});

describe("RiderTelemetry smoothing rates", () => {
  it("smooths power with rate 4.0", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_POWER, 0)]);
    t.resetForRide();
    t.onSamples([sample(METRIC_POWER, 100)]);
    t.updateOnline(0.5, 0, 75);
    expect(t.smoothPowerW).toBeCloseTo(100 * ease(4.0, 0.5), 10);
    expect(t.smoothPowerW).toBeGreaterThan(0);
    expect(t.smoothPowerW).toBeLessThan(100);
  });

  it("smooths cadence with rate 10.0", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_CADENCE, 0)]);
    t.resetForRide();
    t.onSamples([sample(METRIC_CADENCE, 100)]);
    t.updateOnline(0.5, 0, 75);
    expect(t.smoothCadenceRpm).toBeCloseTo(100 * ease(10.0, 0.5), 10);
    expect(t.smoothCadenceRpm).toBeGreaterThan(0);
    expect(t.smoothCadenceRpm).toBeLessThan(100);
  });

  it("clamps negative power and cadence targets to zero", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_POWER, 0), sample(METRIC_CADENCE, 0)]);
    t.resetForRide();
    t.onSamples([sample(METRIC_POWER, -50), sample(METRIC_CADENCE, -20)]);
    t.updateOnline(1, 0, 75);
    expect(t.smoothPowerW).toBe(0);
    expect(t.smoothCadenceRpm).toBe(0);
    expect(t.smoothPowerW).toBeGreaterThanOrEqual(0);
    expect(t.smoothCadenceRpm).toBeGreaterThanOrEqual(0);
  });

  it("smooths HR with rate 1.4 once seeded, and adopts the first reading", () => {
    const t = new RiderTelemetry();
    t.resetForRide();
    expect(t.smoothHrBpm).toBeNull();

    t.onSamples([sample(METRIC_HEART_RATE, 160)]);
    t.updateOnline(0.5, 0, 75);
    // First sample seeds the smoothed HR directly.
    expect(t.smoothHrBpm).toBe(160);

    t.onSamples([sample(METRIC_HEART_RATE, 100)]);
    t.updateOnline(0.5, 0, 75);
    expect(t.smoothHrBpm).toBeCloseTo(160 + (100 - 160) * ease(1.4, 0.5), 10);
  });

  it("keeps HR null until a sample arrives", () => {
    const t = new RiderTelemetry();
    t.updateOnline(1, 0, 75);
    expect(t.heartRateBpm).toBeNull();
    expect(t.smoothHrBpm).toBeNull();
  });

  it("re-seeds smoothed HR on reset and then eases new HR samples", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_HEART_RATE, 150)]);
    t.resetForRide();
    expect(t.smoothHrBpm).toBe(150);
    t.onSamples([sample(METRIC_HEART_RATE, 180)]);
    t.updateOnline(0.5, 0, 75);
    expect(t.smoothHrBpm).toBeCloseTo(150 + (180 - 150) * ease(1.4, 0.5), 10);
  });
});

describe("RiderTelemetry crank and wheel phases", () => {
  it("advances pedal angle 2*pi per crank revolution", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_CADENCE, 60)]);
    t.resetForRide();
    t.updateOnline(1, 0, 75);
    expect(t.pedalAngle).toBeCloseTo(PEDAL_ANIM_FACTOR, 10);
    expect(t.pedalAngle).toBeCloseTo(2 * Math.PI, 10);

    t.updateOnline(0.5, 0, 75);
    expect(t.pedalAngle).toBeCloseTo(Math.PI * 3, 10);
  });

  it("advances wheel angle at 3.0 rad per metre of smoothed travel", () => {
    const t = new RiderTelemetry({ speedSource: "sensor" });
    t.onSamples([sample(METRIC_SPEED, 10)]);
    t.resetForRide();
    t.updateOnline(1, 0, 75);
    const speed1 = t.smoothSpeedMps;
    expect(speed1).toBeCloseTo(10 * ease(4.6, 1), 10);
    expect(t.wheelAngle).toBeCloseTo(speed1 * WHEEL_SPIN_PER_MPS, 10);
    expect(t.wheelAngle).toBeCloseTo(speed1 * 3.0, 10);
    expect(t.pedalAngle).toBe(0);

    t.updateOnline(0.5, 0, 75);
    const speed2 = speed1 + (10 - speed1) * ease(4.6, 0.5);
    expect(t.smoothSpeedMps).toBeCloseTo(speed2, 10);
    expect(t.wheelAngle).toBeCloseTo(speed1 * 3 + 0.5 * speed2 * 3, 10);
  });

  it("accumulates wheel angle from the cadence-estimated speed fallback", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_CADENCE, 60)]);
    t.resetForRide();
    t.updateOnline(1, 0, 75);
    const target = estimatedSpeedMps(0, 60);
    const speed = target * ease(4.6, 1);
    expect(t.smoothSpeedMps).toBeCloseTo(speed, 10);
    expect(t.wheelAngle).toBeCloseTo(speed * 3, 10);
  });
});

describe("RiderTelemetry.updateOffline", () => {
  it("eases power, cadence, and speed toward zero with relax = min(1, 4*dt)", () => {
    const t = new RiderTelemetry({ speedSource: "sensor" });
    t.onSamples([
      sample(METRIC_POWER, 100),
      sample(METRIC_CADENCE, 60),
      sample(METRIC_HEART_RATE, 150),
      sample(METRIC_SPEED, 10),
    ]);
    t.resetForRide();
    t.updateOnline(1, 0, 75);
    const speed = t.smoothSpeedMps;
    const pedal = t.pedalAngle;
    const wheel = t.wheelAngle;
    expect(t.smoothPowerW).toBe(100);
    expect(t.smoothCadenceRpm).toBe(60);
    expect(t.smoothHrBpm).toBe(150);
    expect(speed).toBeGreaterThan(0);

    t.updateOffline(0);
    expect(t.smoothPowerW).toBe(100);
    expect(t.smoothCadenceRpm).toBe(60);
    expect(t.smoothSpeedMps).toBe(speed);

    t.updateOffline(0.1); // relax = 0.4
    expect(t.smoothPowerW).toBeCloseTo(60, 10);
    expect(t.smoothCadenceRpm).toBeCloseTo(36, 10);
    expect(t.smoothSpeedMps).toBeCloseTo(speed * 0.6, 10);
    // HR, phases, raw readings, and flags are untouched while offline.
    expect(t.smoothHrBpm).toBe(150);
    expect(t.pedalAngle).toBe(pedal);
    expect(t.wheelAngle).toBe(wheel);
    expect(t.powerW).toBe(100);
    expect(t.cadenceRpm).toBe(60);
    expect(t.heartRateBpm).toBe(150);
    expect(t.hasPowerSignal).toBe(true);
    expect(t.hasCadenceSignal).toBe(true);

    t.updateOffline(1); // relax clamps to 1
    expect(t.smoothPowerW).toBe(0);
    expect(t.smoothCadenceRpm).toBe(0);
    expect(t.smoothSpeedMps).toBe(0);
    expect(t.smoothHrBpm).toBe(150);
    expect(t.pedalAngle).toBe(pedal);
    expect(t.wheelAngle).toBe(wheel);
  });
});

describe("RiderTelemetry.visualState", () => {
  it("returns zero norms and no movement at rest", () => {
    const t = new RiderTelemetry();
    expect(t.visualState(true, false)).toEqual({
      powerW: 0,
      powerNorm: 0,
      cadenceRpm: 0,
      cadenceNorm: 0,
      speedMps: 0,
      speedNorm: 0,
      heartRateBpm: null,
      heartRateNorm: 0,
      pedalAngle: 0,
      wheelAngle: 0,
      moving: false,
      reducedMotion: false,
    });
  });

  it("normalises mid-range values: 400 W, 120 rpm, 15 m/s, 60..180 bpm", () => {
    const t = new RiderTelemetry({ speedSource: "sensor" });
    const targetSpeed = 7.5 / ease(4.6, 1);
    t.onSamples([
      sample(METRIC_POWER, 200),
      sample(METRIC_CADENCE, 60),
      sample(METRIC_HEART_RATE, 120),
      sample(METRIC_SPEED, targetSpeed),
    ]);
    t.resetForRide();
    t.updateOnline(1, 0, 75);

    const v = t.visualState(true, false);
    expect(v.powerW).toBe(200);
    expect(v.powerNorm).toBeCloseTo(0.5, 10);
    expect(v.cadenceRpm).toBe(60);
    expect(v.cadenceNorm).toBeCloseTo(0.5, 10);
    expect(v.speedMps).toBeCloseTo(7.5, 10);
    expect(v.speedNorm).toBeCloseTo(0.5, 10);
    expect(v.heartRateBpm).toBe(120);
    expect(v.heartRateNorm).toBeCloseTo(0.5, 10);
    expect(v.pedalAngle).toBeCloseTo(2 * Math.PI, 10);
    expect(v.wheelAngle).toBeCloseTo(7.5 * 3, 10);
    expect(v.moving).toBe(true);
    expect(v.reducedMotion).toBe(false);
  });

  it("clamps norms to 1 above the max ranges and to 0 below the HR floor", () => {
    const high = new RiderTelemetry({ speedSource: "sensor" });
    high.onSamples([
      sample(METRIC_POWER, 500),
      sample(METRIC_CADENCE, 240),
      sample(METRIC_HEART_RATE, 240),
      sample(METRIC_SPEED, 30),
    ]);
    high.resetForRide();
    high.updateOnline(1, 0, 75);
    const v = high.visualState(true, false);
    expect(v.powerNorm).toBe(1);
    expect(v.cadenceNorm).toBe(1);
    expect(v.speedNorm).toBe(1);
    expect(v.heartRateNorm).toBe(1);
    expect(v.speedMps).toBeGreaterThan(15);

    const lowHr = new RiderTelemetry();
    lowHr.onSamples([sample(METRIC_HEART_RATE, 40)]);
    lowHr.resetForRide();
    const low = lowHr.visualState(true, false);
    expect(low.heartRateBpm).toBe(40);
    expect(low.heartRateNorm).toBe(0);
  });

  it("sets moving only when online and above speed/cadence thresholds", () => {
    const cadence2 = new RiderTelemetry();
    cadence2.onSamples([sample(METRIC_CADENCE, 2)]);
    cadence2.resetForRide();
    expect(cadence2.visualState(true, false).moving).toBe(false);
    expect(cadence2.visualState(false, false).moving).toBe(false);

    const cadenceAbove = new RiderTelemetry();
    cadenceAbove.onSamples([sample(METRIC_CADENCE, 2.1)]);
    cadenceAbove.resetForRide();
    expect(cadenceAbove.visualState(true, false).moving).toBe(true);
    // Offline forces moving false even when cadence/speed are non-zero.
    expect(cadenceAbove.visualState(false, false).moving).toBe(false);

    const slowSpeed = new RiderTelemetry({ speedSource: "sensor" });
    slowSpeed.onSamples([sample(METRIC_SPEED, 0.11)]);
    slowSpeed.resetForRide();
    slowSpeed.updateOnline(1, 0, 75);
    expect(slowSpeed.smoothSpeedMps).toBeLessThan(0.12);
    expect(slowSpeed.visualState(true, false).moving).toBe(false);

    const fastSpeed = new RiderTelemetry({ speedSource: "sensor" });
    fastSpeed.onSamples([sample(METRIC_SPEED, 0.13)]);
    fastSpeed.resetForRide();
    fastSpeed.updateOnline(1, 0, 75);
    expect(fastSpeed.smoothSpeedMps).toBeGreaterThan(0.12);
    expect(fastSpeed.visualState(true, false).moving).toBe(true);
  });

  it("uses raw heart rate when requested, otherwise the smoothed HR", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_HEART_RATE, 150)]);
    // Smoothed HR is still null before the first online update.
    const smoothed0 = t.visualState(true, false);
    expect(smoothed0.heartRateBpm).toBeNull();
    expect(smoothed0.heartRateNorm).toBe(0);
    const raw0 = t.visualState(true, false, true);
    expect(raw0.heartRateBpm).toBe(150);
    expect(raw0.heartRateNorm).toBeCloseTo(0.75, 10);

    t.updateOnline(1, 0, 75);
    expect(t.smoothHrBpm).toBe(150);
    t.onSamples([sample(METRIC_HEART_RATE, 180)]);
    const smoothed = t.visualState(true, false);
    expect(smoothed.heartRateBpm).toBe(150);
    expect(smoothed.heartRateNorm).toBeCloseTo(0.75, 10);
    const raw = t.visualState(true, false, true);
    expect(raw.heartRateBpm).toBe(180);
    expect(raw.heartRateNorm).toBe(1);
  });

  it("passes reducedMotion through without altering phases", () => {
    const t = new RiderTelemetry();
    t.onSamples([sample(METRIC_CADENCE, 60)]);
    t.resetForRide();
    t.updateOnline(1, 0, 75);
    const normal = t.visualState(true, false);
    const reduced = t.visualState(true, true);
    expect(reduced.reducedMotion).toBe(true);
    expect(normal.reducedMotion).toBe(false);
    expect(reduced.pedalAngle).toBe(normal.pedalAngle);
    expect(reduced.pedalAngle).toBeCloseTo(2 * Math.PI, 10);
    expect(reduced.wheelAngle).toBe(normal.wheelAngle);
  });
});
