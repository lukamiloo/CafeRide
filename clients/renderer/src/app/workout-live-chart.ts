// Pure time-series model for the No-nonsense workout live Power × Heart Rate
// graph. No DOM/canvas dependencies: rolling history, window pruning, per-axis
// auto-scaling and point mapping live here so they can be unit-tested under
// the node test environment. The canvas shell only draws the resulting model.
import {
  METRIC_HEART_RATE,
  METRIC_POWER,
  type SensorSample,
} from "@caferide/core";
import { formatClock } from "./format";
import { hrZoneIndex, powerZoneIndex, zoneLabel } from "./workout-zones";

// Rolling window shown by the live graph (3 minutes) and the longest sensor
// silence still drawn as a continuous line before it becomes a visible gap.
export const LIVE_CHART_WINDOW_MS = 180_000;
export const LIVE_CHART_GAP_MS = 4_000;
// Draw budget per series: keeps canvas work flat even when sensors report at
// 10 Hz for the full window (~1800 raw points per series).
export const LIVE_CHART_MAX_POINTS = 720;

// Minimum auto-scale spans so a flat effort still reads as a calm line instead
// of amplifying sensor noise across the full chart height.
export const LIVE_CHART_POWER_MIN_SPAN = 100;
export const LIVE_CHART_HR_MIN_SPAN = 40;

const POWER_FLOOR = 0;
// Heart-rate straps occasionally emit 0 / bogus values while pairing; ignore
// those instead of dropping the graph to 0 bpm.
const HR_MIN_VALID = 20;
const HR_MAX_VALID = 260;

const POWER_NICE_STEPS = [5, 10, 20, 25, 50, 100, 200, 250, 500] as const;
const HR_NICE_STEPS = [5, 10, 15, 20, 25, 50, 100] as const;

export interface LiveChartReading {
  powerW: number | null;
  heartRateBpm: number | null;
}

export interface LiveChartPoint {
  /** Timestamp in milliseconds (same clock passed to ingest/render). */
  t: number;
  v: number;
}

export interface ChartDomain {
  fromMs: number;
  toMs: number;
}

export interface AxisRange {
  min: number;
  max: number;
}

/** Plot rectangle in canvas design units (after the UI scale is applied). */
export interface ChartRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface MappedChartPoint {
  t: number;
  v: number;
  x: number;
  y: number;
  /** True when this point begins a new line segment (first point or gap). */
  gap: boolean;
}

/** One vertical slice of a curve tagged with its effort/HR zone. */
export interface ZoneColumn {
  x: number;
  y: number;
  width: number;
  height: number;
  zone: number;
}

/** Index range of a mapped series stroked in a single zone colour. */
export interface ZoneStrokeRun {
  zone: number;
  from: number;
  to: number;
}

export interface LiveChartSeries {
  points: MappedChartPoint[];
  range: AxisRange | null;
  ticks: number[];
  /** Latest reading, or null when no fresh sample is within the gap window. */
  current: number | null;
  /** Largest visible reading in the window, or null without data. */
  peak: number | null;
  latestT: number | null;
  hasData: boolean;
}

export interface LiveChartTimeTick {
  x: number;
  label: string;
  /** Seconds before the right edge ("now"); 0 is the newest moment. */
  secondsFromEnd: number;
}

export interface LiveChartModel {
  domain: ChartDomain;
  power: LiveChartSeries;
  hr: LiveChartSeries;
  timeTicks: LiveChartTimeTick[];
  hasData: boolean;
  hasPower: boolean;
  hasHr: boolean;
}

export interface LiveChartModelOptions {
  /** Right edge of the rolling window ("now" while running, frozen on pause). */
  viewEndMs: number;
  /** Drawing area used for point mapping and time ticks. */
  plot: ChartRect;
  maxPoints?: number;
  timeDivisions?: number;
}

export interface LiveChartSummaryOptions {
  paused?: boolean;
  /** Rider FTP preference used to label the current power effort zone. */
  ftpW?: number | null;
}

export interface LiveChartSummary {
  powerText: string;
  hrText: string;
  /** Effort zone index for the current power/HR, or null without fresh data. */
  powerZone: number | null;
  hrZone: number | null;
  status: "active" | "paused" | "empty";
  ariaLabel: string;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

// Extract the latest power and heart-rate readings from one sample batch.
// Cadence/speed/distance samples are ignored here (they have their own tiles).
export function readingsFromSamples(
  samples: readonly Pick<SensorSample, "metric" | "value">[],
): LiveChartReading {
  let powerW: number | null = null;
  let heartRateBpm: number | null = null;
  for (const s of samples) {
    if (s.metric === METRIC_POWER && isFiniteNumber(s.value)) {
      powerW = s.value;
    } else if (s.metric === METRIC_HEART_RATE && isFiniteNumber(s.value)) {
      heartRateBpm = s.value;
    }
  }
  return { powerW, heartRateBpm };
}

function dropBefore(points: LiveChartPoint[], cutoff: number): void {
  let drop = 0;
  while (drop < points.length && points[drop].t < cutoff) drop++;
  if (drop > 0) points.splice(0, drop);
}

function lowerBound(points: readonly LiveChartPoint[], t: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].t < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function upperBound(points: readonly LiveChartPoint[], t: number): number {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Rolling per-metric history kept in ascending time order. Power and heart
// rate are stored as separate series on a shared clock so sensors reporting
// at different rates (or one dropping out) still align on the same time axis.
export class LiveChartHistory {
  private readonly power: LiveChartPoint[] = [];
  private readonly hr: LiveChartPoint[] = [];
  private latestMs: number | null = null;
  private readonly windowMs: number;
  private readonly gapMs: number;

  constructor(windowMs: number = LIVE_CHART_WINDOW_MS, gapMs: number = LIVE_CHART_GAP_MS) {
    this.windowMs = Math.max(1, windowMs);
    this.gapMs = Math.max(1, gapMs);
  }

  get window(): number {
    return this.windowMs;
  }

  get gap(): number {
    return this.gapMs;
  }

  /** Timestamp of the newest accepted reading, or null when empty. */
  get lastSampleMs(): number | null {
    return this.latestMs;
  }

  get powerCount(): number {
    return this.power.length;
  }

  get hrCount(): number {
    return this.hr.length;
  }

  reset(): void {
    this.power.length = 0;
    this.hr.length = 0;
    this.latestMs = null;
  }

  // Move every stored timestamp by deltaMs. Used when resuming from a pause
  // so the frozen window continues seamlessly instead of jumping past history.
  shift(deltaMs: number): void {
    if (!Number.isFinite(deltaMs) || deltaMs === 0) return;
    for (const p of this.power) p.t += deltaMs;
    for (const p of this.hr) p.t += deltaMs;
    if (this.latestMs !== null) this.latestMs += deltaMs;
  }

  // Record one reading batch. Null/facet-less fields are ignored so the other
  // series can keep going (e.g. power-only riding with no HR strap).
  ingest(nowMs: number, reading: LiveChartReading): void {
    if (!isFiniteNumber(nowMs)) return;
    // Keep timestamps monotonic even if a caller's clock jitters backwards.
    const t = this.latestMs !== null && nowMs < this.latestMs ? this.latestMs : nowMs;
    let added = false;
    if (isFiniteNumber(reading.powerW)) {
      this.power.push({ t, v: Math.max(0, reading.powerW) });
      added = true;
    }
    const hr = reading.heartRateBpm;
    if (isFiniteNumber(hr) && hr >= HR_MIN_VALID && hr <= HR_MAX_VALID) {
      this.hr.push({ t, v: hr });
      added = true;
    }
    if (!added) return;
    this.latestMs = t;
    this.prune(t);
  }

  ingestSamples(
    nowMs: number,
    samples: readonly Pick<SensorSample, "metric" | "value">[],
  ): void {
    const reading = readingsFromSamples(samples);
    if (reading.powerW === null && reading.heartRateBpm === null) return;
    this.ingest(nowMs, reading);
  }

  /** Drop points older than the rolling window ending at nowMs. */
  prune(nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    dropBefore(this.power, cutoff);
    dropBefore(this.hr, cutoff);
  }

  // Slice of both series inside the rolling window ending at viewEndMs.
  snapshot(viewEndMs: number): {
    domain: ChartDomain;
    power: LiveChartPoint[];
    hr: LiveChartPoint[];
  } {
    const domain: ChartDomain = {
      fromMs: viewEndMs - this.windowMs,
      toMs: viewEndMs,
    };
    return {
      domain,
      power: this.slice(this.power, domain),
      hr: this.slice(this.hr, domain),
    };
  }

  private slice(points: readonly LiveChartPoint[], domain: ChartDomain): LiveChartPoint[] {
    const start = lowerBound(points, domain.fromMs);
    const end = upperBound(points, domain.toMs);
    return points.slice(start, Math.max(start, end));
  }
}

// Thin a sorted series down to at most maxPoints for drawing, always keeping
// the newest point so the live edge of the line never lags a sample behind.
export function thinPoints(
  points: readonly LiveChartPoint[],
  maxPoints: number = LIVE_CHART_MAX_POINTS,
): LiveChartPoint[] {
  if (points.length === 0) return [];
  if (maxPoints < 2 || points.length <= maxPoints) return points.slice();
  const stride = Math.ceil((points.length - 1) / (maxPoints - 1));
  const out: LiveChartPoint[] = [];
  for (let i = 0; i < points.length; i += stride) out.push(points[i]);
  const last = points[points.length - 1];
  if (out[out.length - 1] !== last) out.push(last);
  return out;
}

function niceStep(rawStep: number, ladder: readonly number[]): number {
  for (const step of ladder) {
    if (rawStep <= step + 1e-9) return step;
  }
  return ladder[ladder.length - 1];
}

export interface AxisRangeOptions {
  minSpan: number;
  padRatio?: number;
  /** Lower bound the axis may never cross (e.g. 0 W for power); null = none. */
  floor?: number | null;
  ladder: readonly number[];
}

// Auto-scale a series with padding, a minimum span for flat data, and an
// optional floor, returning null when there is no finite data to show.
export function computeAxisRange(
  values: readonly number[],
  options: AxisRangeOptions,
): AxisRange | null {
  let min = Infinity;
  let max = -Infinity;
  for (const v of values) {
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;

  const minSpan = Math.max(1, options.minSpan);
  const padRatio = options.padRatio ?? 0.1;
  const floor = options.floor ?? null;
  const span = max - min;
  let lo: number;
  let hi: number;
  if (span < minSpan) {
    // Flat or narrow data: centre a fixed span around the values.
    const center = (min + max) / 2;
    lo = center - minSpan / 2;
    hi = center + minSpan / 2;
  } else {
    lo = min - span * padRatio;
    hi = max + span * padRatio;
  }
  if (floor !== null && lo < floor) {
    hi += floor - lo;
    lo = floor;
  }
  if (hi - lo <= 0) hi = lo + minSpan;
  return { min: lo, max: hi };
}

export function powerAxisRange(values: readonly number[]): AxisRange | null {
  return computeAxisRange(values, {
    minSpan: LIVE_CHART_POWER_MIN_SPAN,
    padRatio: 0.1,
    floor: POWER_FLOOR,
    ladder: POWER_NICE_STEPS,
  });
}

export function hrAxisRange(values: readonly number[]): AxisRange | null {
  return computeAxisRange(values, {
    minSpan: LIVE_CHART_HR_MIN_SPAN,
    padRatio: 0.1,
    floor: null,
    ladder: HR_NICE_STEPS,
  });
}

// Round tick values inside the axis range on a readable step size.
export function axisTicks(
  range: AxisRange | null,
  ladder: readonly number[],
  targetCount = 4,
): number[] {
  if (!range) return [];
  const span = range.max - range.min;
  if (!(span > 0)) return [range.min];
  const step = niceStep(span / Math.max(1, targetCount), ladder);
  const first = Math.ceil((range.min - 1e-9) / step) * step;
  const ticks: number[] = [];
  for (let v = first; v <= range.max + 1e-9 && ticks.length < 12; v += step) {
    const rounded = Math.round(v * 1000) / 1000;
    ticks.push(rounded === 0 ? 0 : rounded);
  }
  return ticks;
}

export function powerTicks(range: AxisRange | null): number[] {
  return axisTicks(range, POWER_NICE_STEPS);
}

export function hrTicks(range: AxisRange | null): number[] {
  return axisTicks(range, HR_NICE_STEPS);
}

// Map series values into plot coordinates on the shared time domain. The
// first visible point and any point arriving after more than gapMs of sensor
// silence are flagged as segment starts so the renderer lifts the pen there.
export function mapSeries(
  points: readonly LiveChartPoint[],
  domain: ChartDomain,
  range: AxisRange,
  plot: ChartRect,
  gapMs: number = LIVE_CHART_GAP_MS,
): MappedChartPoint[] {
  const spanT = Math.max(1e-6, domain.toMs - domain.fromMs);
  const spanV = Math.max(1e-6, range.max - range.min);
  const out: MappedChartPoint[] = [];
  let prevT: number | null = null;
  for (const p of points) {
    if (p.t < domain.fromMs || p.t > domain.toMs) continue;
    const x = plot.left + ((p.t - domain.fromMs) / spanT) * plot.width;
    const y = plot.top + (1 - clamp01((p.v - range.min) / spanV)) * plot.height;
    const gap = prevT === null || p.t - prevT > gapMs;
    out.push({ t: p.t, v: p.v, x, y, gap });
    prevT = p.t;
  }
  return out;
}

// Partition a mapped series into vertical columns, each tagged with the zone
// of the average value across that slice, for zone-coloured volume fills.
export function buildZoneColumns(
  points: readonly MappedChartPoint[],
  baselineY: number,
  zoneOf: (value: number) => number,
): ZoneColumn[] {
  const columns: ZoneColumn[] = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    if (cur.gap) continue; // sensor gap: no volume across it
    const width = cur.x - prev.x;
    if (!(width > 0)) continue;
    const y = Math.min(prev.y, cur.y);
    columns.push({
      x: prev.x,
      y,
      width,
      height: Math.max(0, baselineY - y),
      zone: zoneOf((prev.v + cur.v) / 2),
    });
  }
  return columns;
}

// Group consecutive polyline segments that fall in the same zone so the
// renderer can stroke crisp zone-coloured runs; sensor gaps break runs.
export function buildZoneStrokeRuns(
  points: readonly MappedChartPoint[],
  zoneOf: (value: number) => number,
): ZoneStrokeRun[] {
  const runs: ZoneStrokeRun[] = [];
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    if (cur.gap) continue;
    const zone = zoneOf((prev.v + cur.v) / 2);
    const last = runs[runs.length - 1];
    if (last && last.zone === zone && last.to === i - 1) {
      last.to = i;
    } else {
      runs.push({ zone, from: i - 1, to: i });
    }
  }
  return runs;
}

export function buildTimeTicks(
  domain: ChartDomain,
  plot: ChartRect,
  divisions = 4,
): LiveChartTimeTick[] {
  const count = Math.max(1, Math.floor(divisions));
  const totalS = Math.max(0, (domain.toMs - domain.fromMs) / 1000);
  const ticks: LiveChartTimeTick[] = [];
  for (let i = 0; i <= count; i++) {
    const frac = i / count;
    const x = plot.left + frac * plot.width;
    const secondsFromEnd = Math.round(totalS * (1 - frac));
    const label = secondsFromEnd === 0 ? "now" : `−${formatClock(secondsFromEnd)}`;
    ticks.push({ x, label, secondsFromEnd });
  }
  return ticks;
}

function buildSeries(
  points: readonly LiveChartPoint[],
  domain: ChartDomain,
  viewEndMs: number,
  gapMs: number,
  plot: ChartRect,
  range: AxisRange | null,
  ticks: number[],
  maxPoints: number,
): LiveChartSeries {
  const latest = points.length > 0 ? points[points.length - 1] : null;
  let peak: number | null = null;
  for (const p of points) {
    if (peak === null || p.v > peak) peak = p.v;
  }
  return {
    points:
      range !== null
        ? mapSeries(thinPoints(points, maxPoints), domain, range, plot, gapMs)
        : [],
    range,
    ticks,
    current: latest !== null && viewEndMs - latest.t <= gapMs ? latest.v : null,
    peak,
    latestT: latest?.t ?? null,
    hasData: points.length > 0,
  };
}

// Compose the full draw model for the graph: rolling time domain, auto-scaled
// dual axes, mapped points with HR/power gaps and the shared time ticks.
export function buildLiveChartModel(
  history: LiveChartHistory,
  options: LiveChartModelOptions,
): LiveChartModel {
  const viewEndMs = isFiniteNumber(options.viewEndMs) ? options.viewEndMs : 0;
  const plot = options.plot;
  const maxPoints = options.maxPoints ?? LIVE_CHART_MAX_POINTS;
  const snapshot = history.snapshot(viewEndMs);
  const gapMs = history.gap;

  const powerRange = powerAxisRange(snapshot.power.map((p) => p.v));
  const hrRange = hrAxisRange(snapshot.hr.map((p) => p.v));
  const power = buildSeries(
    snapshot.power,
    snapshot.domain,
    viewEndMs,
    gapMs,
    plot,
    powerRange,
    powerTicks(powerRange),
    maxPoints,
  );
  const hr = buildSeries(
    snapshot.hr,
    snapshot.domain,
    viewEndMs,
    gapMs,
    plot,
    hrRange,
    hrTicks(hrRange),
    maxPoints,
  );

  return {
    domain: snapshot.domain,
    power,
    hr,
    timeTicks: buildTimeTicks(snapshot.domain, plot, options.timeDivisions ?? 4),
    hasData: power.hasData || hr.hasData,
    hasPower: power.hasData,
    hasHr: hr.hasData,
  };
}

// Text summary shared by the DOM legend and the canvas aria-label. The
// chart is continuously updating, so the label describes the current values,
// their effort zones and the window instead of adding a "live" tag.
export function summarizeLiveChart(
  model: LiveChartModel,
  options: LiveChartSummaryOptions = {},
): LiveChartSummary {
  const paused = options.paused === true;
  const powerCurrent = model.power.current;
  const hrCurrent = model.hr.current;
  const powerText = powerCurrent !== null ? String(Math.round(powerCurrent)) : "--";
  const hrText = hrCurrent !== null ? String(Math.round(hrCurrent)) : "--";
  const powerZone = powerCurrent !== null ? powerZoneIndex(powerCurrent, options.ftpW) : null;
  const hrZone = hrCurrent !== null ? hrZoneIndex(hrCurrent) : null;
  const status: LiveChartSummary["status"] = paused
    ? "paused"
    : model.hasData
      ? "active"
      : "empty";
  const windowLabel = formatClock((model.domain.toMs - model.domain.fromMs) / 1000);
  const parts: string[] = [];
  if (!model.hasData) {
    parts.push("no samples yet");
  } else {
    parts.push(
      powerZone !== null
        ? `power ${powerText} watts, ${zoneLabel(powerZone)} zone`
        : "power unavailable",
    );
    parts.push(
      hrZone !== null
        ? `heart rate ${hrText} bpm, ${zoneLabel(hrZone)} zone`
        : "heart rate unavailable",
    );
    if (!model.hasHr) parts.push("no heart-rate data in window");
    parts.push(
      `window peak power ${model.power.peak !== null ? Math.round(model.power.peak) : "--"} watts`,
    );
    if (model.hr.peak !== null) parts.push(`window peak heart rate ${Math.round(model.hr.peak)} bpm`);
    parts.push(`last ${windowLabel}`);
  }
  if (paused) parts.push("paused, chart frozen");
  return {
    powerText,
    hrText,
    powerZone,
    hrZone,
    status,
    ariaLabel: `Power and heart rate chart: ${parts.join("; ")}.`,
  };
}
