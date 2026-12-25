// Pure rider telemetry model for the Free Ride game and pop-out HUD. Ingests
// raw sensor samples, owns the smoothed telemetry values and crank/wheel
// phases, and integrates speed either from modelled ride physics (game) or
// from the sensor-reported speed stream (HUD). No DOM/canvas dependencies so
// RideScreen/PixelTrail/HUD can share it.
import {
  METRIC_CADENCE,
  METRIC_HEART_RATE,
  METRIC_POWER,
  METRIC_SPEED,
  type SensorSample,
} from "@caferide/core";
import type { VisualState } from "./types";
import {
  advanceRideSpeed,
  estimatedSpeedMps,
  PEDAL_ANIM_FACTOR,
  WHEEL_SPIN_PER_MPS,
} from "./world";

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

export type RiderSpeedSource = "physics" | "sensor";

export interface RiderTelemetryOptions {
  // "physics" (default): model speed from watts/grade/weight like the game.
  // "sensor": ease toward the reported SPEED sample (used by the pop-out HUD).
  speedSource?: RiderSpeedSource;
}

export class RiderTelemetry {
  private latestPowerW = 0;
  private latestCadenceRpm = 0;
  private latestHeartRateBpm: number | null = null;
  private latestSpeedMps = 0;
  private powerSignalPresent = false;
  private cadenceSignalPresent = false;
  private readonly speedSource: RiderSpeedSource;

  // Smoothed simulation values: telemetry arrives in steps, but motion, the
  // telemetry HUD and metric-driven visuals are all driven from these so the
  // game glides continuously between sensor updates.
  private smoothedPowerW = 0;
  private smoothedCadenceRpm = 0;
  private smoothedSpeedMps = 0;
  private smoothedHrBpm: number | null = null;
  private pedalAngleRad = 0;
  private wheelAngleRad = 0;

  constructor(options: RiderTelemetryOptions = {}) {
    this.speedSource = options.speedSource ?? "physics";
  }

  get powerW(): number {
    return this.latestPowerW;
  }

  get cadenceRpm(): number {
    return this.latestCadenceRpm;
  }

  get heartRateBpm(): number | null {
    return this.latestHeartRateBpm;
  }

  get hasPowerSignal(): boolean {
    return this.powerSignalPresent;
  }

  get hasCadenceSignal(): boolean {
    return this.cadenceSignalPresent;
  }

  // Latest readings distinguishing "not received yet" (null) from a real 0.
  get powerWOrNull(): number | null {
    return this.powerSignalPresent ? this.latestPowerW : null;
  }

  get cadenceRpmOrNull(): number | null {
    return this.cadenceSignalPresent ? this.latestCadenceRpm : null;
  }

  get smoothPowerW(): number {
    return this.smoothedPowerW;
  }

  get smoothCadenceRpm(): number {
    return this.smoothedCadenceRpm;
  }

  get smoothSpeedMps(): number {
    return this.smoothedSpeedMps;
  }

  get smoothHrBpm(): number | null {
    return this.smoothedHrBpm;
  }

  get pedalAngle(): number {
    return this.pedalAngleRad;
  }

  get wheelAngle(): number {
    return this.wheelAngleRad;
  }

  onSamples(samples: SensorSample[]): void {
    for (const s of samples) {
      switch (s.metric) {
        case METRIC_POWER:
          this.latestPowerW = s.value;
          this.powerSignalPresent = true;
          break;
        case METRIC_CADENCE:
          this.latestCadenceRpm = s.value;
          this.cadenceSignalPresent = true;
          break;
        case METRIC_HEART_RATE:
          this.latestHeartRateBpm = s.value;
          break;
        case METRIC_SPEED:
          this.latestSpeedMps = s.value;
          break;
        default:
          break;
      }
    }
  }

  // Reset smoothed values and phases for a fresh ride, seeding from the
  // rider's current sensor readings. The route starts from a standstill and
  // accelerates under the rider's watts against the grade; trainer-reported
  // speed is not used for the ride.
  resetForRide(): void {
    this.pedalAngleRad = 0;
    this.wheelAngleRad = 0;
    this.smoothedPowerW = Math.max(0, this.latestPowerW);
    this.smoothedCadenceRpm = Math.max(0, this.latestCadenceRpm);
    this.smoothedSpeedMps = 0;
    this.smoothedHrBpm = this.latestHeartRateBpm;
  }

  // Per-frame smoothing + speed integration while the game is online.
  updateOnline(dt: number, gradePct: number, weightKg: number): void {
    const ease = (rate: number): number => 1 - Math.exp(-rate * dt);
    const targetPower = Math.max(0, this.latestPowerW);
    const targetCadence = Math.max(0, this.latestCadenceRpm);
    this.smoothedPowerW += (targetPower - this.smoothedPowerW) * ease(4.0);
    // Cadence follows almost immediately so the crank/legs never lag the
    // number shown in the HUD.
    this.smoothedCadenceRpm += (targetCadence - this.smoothedCadenceRpm) * ease(10.0);
    if (this.speedSource === "sensor") {
      // HUD mode: ease toward the sensor-reported speed (no route physics).
      const targetSpeed = Math.max(0, this.latestSpeedMps);
      this.smoothedSpeedMps += (targetSpeed - this.smoothedSpeedMps) * ease(4.6);
    } else if (this.hasPowerSignal) {
      // Route physics: watts must overcome rolling + aero drag + gravity from
      // the live trail grade. Climbs slow the rider, descents accelerate even
      // when freewheeling, and more power always produces more speed.
      this.smoothedSpeedMps = advanceRideSpeed(
        this.smoothedSpeedMps,
        this.smoothedPowerW,
        weightKg,
        gradePct,
        dt,
      );
    } else {
      // No power meter (e.g. cadence-only sensor): keep a graceful fallback.
      const targetSpeed = estimatedSpeedMps(this.latestPowerW, this.latestCadenceRpm);
      this.smoothedSpeedMps += (targetSpeed - this.smoothedSpeedMps) * ease(4.6);
    }
    if (this.latestHeartRateBpm !== null) {
      if (this.smoothedHrBpm === null) this.smoothedHrBpm = this.latestHeartRateBpm;
      else this.smoothedHrBpm += (this.latestHeartRateBpm - this.smoothedHrBpm) * ease(1.4);
    }

    // Crank phase = exactly cadence/60 revolutions per second × 2π radians
    // per revolution (1:1 pedal sync). Always advance it while online — even
    // under reduced motion — because the legs/wheels are direct feedback of
    // the rider's effort; reduced motion only removes decorative bob/dust/
    // steam/speed lines.
    this.pedalAngleRad += dt * (this.smoothedCadenceRpm / 60) * PEDAL_ANIM_FACTOR;
    this.wheelAngleRad += dt * this.smoothedSpeedMps * WHEEL_SPIN_PER_MPS;
  }

  // Ease telemetry down while disconnected so the scene settles softly.
  updateOffline(dt: number): void {
    const relax = Math.min(1, dt * 4);
    this.smoothedPowerW += (0 - this.smoothedPowerW) * relax;
    this.smoothedCadenceRpm += (0 - this.smoothedCadenceRpm) * relax;
    this.smoothedSpeedMps += (0 - this.smoothedSpeedMps) * relax;
  }

  // `rawHeartRate` uses the latest raw HR sample instead of the smoothed HR
  // (the pop-out HUD cam has always pulsed off the raw reading).
  visualState(online: boolean, reducedMotion: boolean, rawHeartRate = false): VisualState {
    const powerW = this.smoothedPowerW;
    const cadenceRpm = this.smoothedCadenceRpm;
    const speedMps = this.smoothedSpeedMps;
    const hr = rawHeartRate ? this.latestHeartRateBpm : this.smoothedHrBpm;
    return {
      powerW,
      powerNorm: clamp01(powerW / 400),
      cadenceRpm,
      cadenceNorm: clamp01(cadenceRpm / 120),
      speedMps,
      speedNorm: clamp01(speedMps / 15),
      heartRateBpm: hr,
      heartRateNorm: hr === null ? 0 : clamp01((hr - 60) / 120),
      pedalAngle: this.pedalAngleRad,
      wheelAngle: this.wheelAngleRad,
      moving: online && (speedMps > 0.12 || cadenceRpm > 2),
      reducedMotion,
    };
  }
}
