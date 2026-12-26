// Pure ride-summary accumulator: starts a fresh UUID per ride session, ingests
// live sensor samples and authoritative ride progress, and produces the
// activity summary sent to the Electron main process when the ride ends.
// No DOM/canvas dependencies so RideScreen and unit tests share it.
import {
  METRIC_CADENCE,
  METRIC_DISTANCE,
  METRIC_HEART_RATE,
  METRIC_POWER,
  METRIC_SPEED,
  type SensorSample,
} from "@caferide/core";
import type { ActivitySummaryInput, RideKind } from "../../../desktop/electron/activity-contract";
import type { Trail } from "../game/pixel-trail/types";

export interface RideSummaryIdentity {
  kind: RideKind;
  workoutId?: string | null;
  workoutName?: string | null;
  routeId?: string | null;
  routeName?: string | null;
  gearId?: string | null;
}

export interface RideSummaryProgress {
  // Active ride time in seconds (excludes pauses / offline stretches).
  elapsedS?: number;
  // Authoritative route/session distance for this ride.
  distanceM?: number;
  // Authoritative route elevation gain for this ride.
  elevationGainM?: number;
}

export interface RideSummaryFinishOptions {
  // True when the ride reached its natural end (workout finished, trail completed).
  completed: boolean;
  endedAtMs?: number;
}

export interface RideSummaryAccumulatorOptions {
  now?: () => number;
  newId?: () => string;
}

// Backend heart-rate straps occasionally emit 0 or bogus spikes while pairing;
// those must not drag averages or inflate max HR.
const MAX_VALID_HR_BPM = 300;
// Above this, treat an elevation profile as the full route climb for rounding.
const ROUTE_GAIN_EPSILON_M = 0.0005;
const ROUTE_GAIN_MAX_STEPS = 480;

export function generateActivityId(): string {
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
  if (cryptoObj && typeof cryptoObj.randomUUID === "function") {
    return cryptoObj.randomUUID();
  }
  const bytes = new Uint8Array(16);
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    cryptoObj.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isFiniteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function cleanText(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// Actual ascent over the distance ridden on a route: full laps use the route's
// integrated climb, the partial lap integrates positive elevation change along
// the same elevation profile the game/HUD draw.
export function routeElevationGainM(
  trail: Pick<Trail, "distanceM" | "elevationGainM" | "elevationAt">,
  totalDistanceM: number,
): number {
  if (!isFiniteNonNegative(totalDistanceM)) return 0;
  const total = totalDistanceM;
  if (total <= 0) return 0;
  const lapLengthM = trail.distanceM;
  if (!(lapLengthM > 0)) return 0;

  const fullLaps = Math.floor(total / lapLengthM);
  const remainderM = total - fullLaps * lapLengthM;
  const lapGainM = isFiniteNonNegative(trail.elevationGainM) ? trail.elevationGainM : 0;
  let gain = fullLaps * lapGainM;

  if (remainderM > ROUTE_GAIN_EPSILON_M) {
    const fraction = Math.min(1, remainderM / lapLengthM);
    const steps = Math.max(1, Math.ceil(ROUTE_GAIN_MAX_STEPS * fraction));
    let previous = trail.elevationAt(0);
    if (!Number.isFinite(previous)) previous = 0;
    for (let i = 1; i <= steps; i++) {
      const m = (remainderM * i) / steps;
      const elevation = trail.elevationAt(m);
      if (!Number.isFinite(elevation)) continue;
      if (elevation > previous) gain += elevation - previous;
      previous = elevation;
    }
  }

  return Math.max(0, roundTo(gain, 2));
}

interface MetricTotals {
  sum: number;
  count: number;
  max: number | null;
}

function emptyTotals(): MetricTotals {
  return { sum: 0, count: 0, max: null };
}

function addSample(totals: MetricTotals, value: number): void {
  totals.sum += value;
  totals.count += 1;
  totals.max = totals.max === null || value > totals.max ? value : totals.max;
}

function averageOf(totals: MetricTotals): number | null {
  return totals.count > 0 ? roundTo(totals.sum / totals.count, 2) : null;
}

function maxOf(totals: MetricTotals): number | null {
  return totals.count > 0 && totals.max !== null ? roundTo(totals.max, 2) : null;
}

interface SessionState {
  id: string;
  kind: RideKind;
  startedAtMs: number;
  workoutId: string | null;
  workoutName: string | null;
  routeId: string | null;
  routeName: string | null;
  gearId: string | null;
  status: "active" | "finished";
  elapsedS: number | null;
  routeDistanceM: number | null;
  routeElevationGainM: number | null;
  sampleDistanceM: number;
  hasDistanceSamples: boolean;
  lastDistanceSampleM: number | null;
  power: MetricTotals;
  heartRate: MetricTotals;
  cadence: MetricTotals;
  speed: MetricTotals;
}

export class RideSummaryAccumulator {
  private readonly now: () => number;
  private readonly newId: () => string;
  private session: SessionState | null = null;

  constructor(options: RideSummaryAccumulatorOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.newId = options.newId ?? generateActivityId;
  }

  get isActive(): boolean {
    return this.session !== null && this.session.status === "active";
  }

  get isFinished(): boolean {
    return this.session !== null && this.session.status === "finished";
  }

  get kind(): RideKind | null {
    return this.session?.kind ?? null;
  }

  get sessionId(): string | null {
    return this.session?.id ?? null;
  }

  // Start a brand-new ride session: fresh UUID, fresh totals, fresh start time.
  begin(identity: RideSummaryIdentity, options: { startedAtMs?: number } = {}): string {
    const startedAtMs =
      typeof options.startedAtMs === "number" && Number.isFinite(options.startedAtMs)
        ? options.startedAtMs
        : this.now();
    const session: SessionState = {
      id: this.newId(),
      kind: identity.kind,
      startedAtMs,
      workoutId: cleanText(identity.workoutId),
      workoutName: cleanText(identity.workoutName),
      routeId: cleanText(identity.routeId),
      routeName: cleanText(identity.routeName),
      gearId: cleanText(identity.gearId),
      status: "active",
      elapsedS: null,
      routeDistanceM: null,
      routeElevationGainM: null,
      sampleDistanceM: 0,
      hasDistanceSamples: false,
      lastDistanceSampleM: null,
      power: emptyTotals(),
      heartRate: emptyTotals(),
      cadence: emptyTotals(),
      speed: emptyTotals(),
    };
    this.session = session;
    return session.id;
  }

  // Update route context that became known after the session began.
  setRouteInfo(routeId: string | null | undefined, routeName: string | null | undefined): void {
    const session = this.session;
    if (!session || session.status !== "active") return;
    session.routeId = cleanText(routeId);
    session.routeName = cleanText(routeName);
  }

  // Feed authoritative ride progress. Invalid values are ignored; monotonic
  // fields never move backwards within one session.
  updateProgress(progress: RideSummaryProgress): void {
    const session = this.session;
    if (!session || session.status !== "active") return;
    if (isFiniteNonNegative(progress.elapsedS)) {
      session.elapsedS = Math.max(session.elapsedS ?? 0, progress.elapsedS);
    }
    if (isFiniteNonNegative(progress.distanceM)) {
      session.routeDistanceM = Math.max(session.routeDistanceM ?? 0, progress.distanceM);
    }
    if (isFiniteNonNegative(progress.elevationGainM)) {
      session.routeElevationGainM = Math.max(
        session.routeElevationGainM ?? 0,
        progress.elevationGainM,
      );
    }
  }

  // Ingest one batch of live sensor samples. Non-finite/negative readings and
  // missing sensors are skipped rather than counted as zero; real zero power /
  // cadence / speed readings are kept. Raw distance samples are treated as a
  // cumulative counter (baseline-delta, tolerant of a mid-ride reset).
  ingestSamples(samples: readonly SensorSample[]): void {
    const session = this.session;
    if (!session || session.status !== "active") return;
    for (const sample of samples) {
      if (!sample || !isFiniteNonNegative(sample.value)) continue;
      const value = sample.value;
      switch (sample.metric) {
        case METRIC_POWER:
          addSample(session.power, value);
          break;
        case METRIC_HEART_RATE:
          if (value >= 1 && value <= MAX_VALID_HR_BPM) addSample(session.heartRate, value);
          break;
        case METRIC_CADENCE:
          addSample(session.cadence, value);
          break;
        case METRIC_SPEED:
          addSample(session.speed, value);
          break;
        case METRIC_DISTANCE: {
          if (!session.hasDistanceSamples) {
            session.hasDistanceSamples = true;
            session.lastDistanceSampleM = value;
          } else {
            const previous = session.lastDistanceSampleM ?? 0;
            // A lower reading means the backend counter reset; count the new
            // value from zero instead of subtracting.
            session.sampleDistanceM += value >= previous ? value - previous : value;
            session.lastDistanceSampleM = value;
          }
          break;
        }
        default:
          break;
      }
    }
  }

  // Finish the active session and return its summary. Returns null when there
  // is no active session (already finished / discarded), so double-saving the
  // same session is impossible by construction.
  finish(options: RideSummaryFinishOptions): ActivitySummaryInput | null {
    const session = this.session;
    if (!session || session.status !== "active") return null;

    const endedAtMs =
      typeof options.endedAtMs === "number" && Number.isFinite(options.endedAtMs)
        ? Math.max(session.startedAtMs, options.endedAtMs)
        : Math.max(session.startedAtMs, this.now());
    const durationS =
      session.elapsedS !== null
        ? Math.round(session.elapsedS)
        : Math.round((endedAtMs - session.startedAtMs) / 1000);

    let distanceSource: "route" | "samples" | "none";
    let distanceM: number;
    if (session.routeDistanceM !== null) {
      distanceSource = "route";
      distanceM = roundTo(session.routeDistanceM, 2);
    } else if (session.hasDistanceSamples) {
      distanceSource = "samples";
      distanceM = roundTo(session.sampleDistanceM, 2);
    } else {
      distanceSource = "none";
      distanceM = 0;
    }

    let elevationSource: "route" | "none";
    let elevationGainM: number;
    if (session.routeElevationGainM !== null) {
      elevationSource = "route";
      elevationGainM = roundTo(session.routeElevationGainM, 2);
    } else {
      elevationSource = "none";
      elevationGainM = 0;
    }

    const summary: ActivitySummaryInput = {
      id: session.id,
      startedAt: new Date(session.startedAtMs).toISOString(),
      endedAt: new Date(endedAtMs).toISOString(),
      durationS: Math.max(0, durationS),
      distanceM: Math.max(0, distanceM),
      elevationGainM: Math.max(0, elevationGainM),
      avgPowerW: averageOf(session.power),
      maxPowerW: maxOf(session.power),
      avgHrBpm: averageOf(session.heartRate),
      maxHrBpm: maxOf(session.heartRate),
      avgCadenceRpm: averageOf(session.cadence),
      maxCadenceRpm: maxOf(session.cadence),
      avgSpeedMps: averageOf(session.speed),
      maxSpeedMps: maxOf(session.speed),
      calories: null,
      tssLoad: null,
      workoutId: session.workoutId,
      workoutName: session.workoutName,
      routeId: session.routeId,
      routeName: session.routeName,
      gearId: session.gearId,
      summary: {
        kind: session.kind,
        completed: options.completed === true,
        distanceSource,
        elevationSource,
      },
    };

    session.status = "finished";
    return summary;
  }

  // Continue a naturally finished ride (Free Ride "Loop forever") under the
  // same session id so the persisted activity is extended, not duplicated.
  resume(): boolean {
    if (!this.session || this.session.status !== "finished") return false;
    this.session.status = "active";
    return true;
  }

  // Abandon the current session without producing a summary.
  discard(): void {
    this.session = null;
  }
}
