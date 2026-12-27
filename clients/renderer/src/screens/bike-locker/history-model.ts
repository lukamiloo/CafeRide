// Pure History / Progress model for Bike Locker: period filtering, summary
// aggregation, chart bucketing, unit-aware formatting and ride-list view
// models. No DOM or window access so the History view and unit tests share it.
import type { ActivityStats, LocalActivity } from "../../../../desktop/electron/activity-contract";
import {
  displayedDistance,
  distanceUnitLabel,
  elevationUnitLabel,
  formatElevationValue,
  formatSpeedValue,
  speedUnitLabel,
  type Units,
} from "../../app/preferences";
import { formatClock } from "../../app/format";

export const EMPTY_VALUE = "—";
export const DAY_MS = 24 * 60 * 60 * 1000;

const MONTH_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function finiteNonNegative(value: unknown): number {
  return isFiniteNumber(value) && value > 0 ? value : 0;
}

function cleanText(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

// ---- Periods -----------------------------------------------------------------
// Rolling calendar-day windows anchored to local midnight:
//   7 days  = today + the previous 6 local calendar days
//   30 days = today + the previous 29 local calendar days
//   all     = every ride on this device
// A ride is in a window when its local start date lies in [firstDay, tomorrow),
// so the summary tiles and the chart buckets always cover the same rides.
export type HistoryPeriod = "7d" | "30d" | "all";

export interface HistoryPeriodInfo {
  id: HistoryPeriod;
  label: string;
  longLabel: string;
  caption: string;
}

export const HISTORY_PERIODS: readonly HistoryPeriodInfo[] = [
  {
    id: "7d",
    label: "7 days",
    longLabel: "Last 7 days",
    caption: "Last 7 days · today and the previous 6 days",
  },
  {
    id: "30d",
    label: "30 days",
    longLabel: "Last 30 days",
    caption: "Last 30 days · today and the previous 29 days",
  },
  {
    id: "all",
    label: "All time",
    longLabel: "All time",
    caption: "All time · every ride on this device",
  },
];

export const DEFAULT_HISTORY_PERIOD: HistoryPeriod = "all";

export function historyPeriodInfo(period: HistoryPeriod): HistoryPeriodInfo {
  return HISTORY_PERIODS.find((p) => p.id === period) ?? HISTORY_PERIODS[2]!;
}

export function isHistoryPeriod(value: unknown): value is HistoryPeriod {
  return value === "7d" || value === "30d" || value === "all";
}

// ---- Local calendar helpers --------------------------------------------------

export function startOfLocalDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function addLocalDays(ms: number, delta: number): number {
  const d = new Date(ms);
  d.setDate(d.getDate() + delta);
  return d.getTime();
}

// Stable calendar-day number unaffected by DST offsets (local Y/M/D -> UTC).
export function localDayIndex(ms: number): number {
  const d = new Date(ms);
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
}

export interface PeriodRange {
  startMs: number;
  endMs: number;
}

// null = no bounds (all time). endMs is the start of tomorrow (exclusive), so
// future-dated rides stay out of the 7-day / 30-day views until their day.
export function periodRangeMs(period: HistoryPeriod, nowMs: number): PeriodRange | null {
  if (period === "all") return null;
  const todayStart = startOfLocalDay(nowMs);
  const days = period === "7d" ? 7 : 30;
  return { startMs: addLocalDays(todayStart, -(days - 1)), endMs: addLocalDays(todayStart, 1) };
}

export function filterActivitiesByPeriod(
  activities: readonly LocalActivity[],
  period: HistoryPeriod,
  nowMs: number,
): LocalActivity[] {
  const range = periodRangeMs(period, nowMs);
  if (!range) return [...activities];
  return activities.filter((activity) => {
    const ms = Date.parse(activity.startedAt);
    return Number.isFinite(ms) && ms >= range.startMs && ms < range.endMs;
  });
}

// ---- Ordering ----------------------------------------------------------------

function startedAtMs(activity: LocalActivity): number {
  const ms = Date.parse(activity.startedAt);
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

function createdAtMs(activity: LocalActivity): number {
  const ms = Date.parse(activity.createdAt);
  return Number.isFinite(ms) ? ms : Number.NEGATIVE_INFINITY;
}

// Newest first, mirroring the SQLite order: started_at DESC, created_at DESC,
// id DESC (binary). Does not mutate the input. Rows are never filtered here so
// the ride list stays a complete history log regardless of the period filter.
export function sortActivitiesNewestFirst(activities: readonly LocalActivity[]): LocalActivity[] {
  return [...activities].sort((a, b) => {
    const sa = startedAtMs(a);
    const sb = startedAtMs(b);
    if (sa !== sb) return sb > sa ? 1 : -1;
    const ca = createdAtMs(a);
    const cb = createdAtMs(b);
    if (ca !== cb) return cb > ca ? 1 : -1;
    if (a.id !== b.id) return a.id < b.id ? 1 : -1;
    return 0;
  });
}

// ---- Summary -----------------------------------------------------------------

export interface HistorySummary {
  rideCount: number;
  distanceM: number;
  durationS: number;
  elevationGainM: number;
  // Duration-weighted mean of rides that recorded power, null when none did.
  avgPowerW: number | null;
  avgHrBpm: number | null;
}

export function emptyHistorySummary(): HistorySummary {
  return {
    rideCount: 0,
    distanceM: 0,
    durationS: 0,
    elevationGainM: 0,
    avgPowerW: null,
    avgHrBpm: null,
  };
}

export function summarizeActivities(activities: readonly LocalActivity[]): HistorySummary {
  let rideCount = 0;
  let distanceM = 0;
  let durationS = 0;
  let elevationGainM = 0;
  let powerSum = 0;
  let powerWeight = 0;
  let hrSum = 0;
  let hrWeight = 0;
  for (const activity of activities) {
    rideCount += 1;
    distanceM += finiteNonNegative(activity.distanceM);
    const duration = finiteNonNegative(activity.durationS);
    durationS += duration;
    elevationGainM += finiteNonNegative(activity.elevationGainM);
    if (isFiniteNumber(activity.avgPowerW) && activity.avgPowerW >= 0 && duration > 0) {
      powerSum += activity.avgPowerW * duration;
      powerWeight += duration;
    }
    if (isFiniteNumber(activity.avgHrBpm) && activity.avgHrBpm >= 0 && duration > 0) {
      hrSum += activity.avgHrBpm * duration;
      hrWeight += duration;
    }
  }
  return {
    rideCount,
    distanceM,
    durationS,
    elevationGainM,
    avgPowerW: powerWeight > 0 ? powerSum / powerWeight : null,
    avgHrBpm: hrWeight > 0 ? hrSum / hrWeight : null,
  };
}

export function summarizeFromStats(stats: ActivityStats): HistorySummary {
  return {
    rideCount: finiteNonNegative(stats.activityCount),
    distanceM: finiteNonNegative(stats.totalDistanceM),
    durationS: finiteNonNegative(stats.totalDurationS),
    elevationGainM: finiteNonNegative(stats.totalElevationGainM),
    avgPowerW: isFiniteNumber(stats.avgPowerW) ? stats.avgPowerW : null,
    avgHrBpm: isFiniteNumber(stats.avgHeartRateBpm) ? stats.avgHeartRateBpm : null,
  };
}

// All time prefers the database-wide activityStats() lifetime aggregate (so it
// stays exact even if the renderer only loaded the newest page window); short
// periods are computed from the loaded activities. Without stats, all time
// falls back to the loaded rows.
export function historySummary(
  activities: readonly LocalActivity[],
  period: HistoryPeriod,
  nowMs: number,
  lifetimeStats: ActivityStats | null = null,
): HistorySummary {
  if (period === "all" && lifetimeStats) return summarizeFromStats(lifetimeStats);
  return summarizeActivities(filterActivitiesByPeriod(activities, period, nowMs));
}

export function historySummaryText(
  summary: HistorySummary,
  period: HistoryPeriod,
  units: Units,
): string {
  const info = historyPeriodInfo(period);
  const rides = `${summary.rideCount} ${summary.rideCount === 1 ? "ride" : "rides"}`;
  const power =
    summary.avgPowerW !== null
      ? `average power ${formatPower(summary.avgPowerW)}`
      : "no power data";
  return `${info.longLabel}: ${rides}, ${formatDistance(summary.distanceM, units, 1)}, ${formatTotalDuration(summary.durationS)}, ${formatElevationGain(summary.elevationGainM, units, 0)} elevation, ${power}.`;
}

// ---- Formatting --------------------------------------------------------------

function trimZeros(text: string): string {
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

function groupFixed(value: number, digits: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  return safe.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function formatDistance(meters: number, units: Units, digits = 1): string {
  const safe = isFiniteNumber(meters) ? Math.max(0, meters) : 0;
  return `${groupFixed(displayedDistance(safe, units), digits)} ${distanceUnitLabel(units)}`;
}

export function formatElevationGain(meters: number, units: Units, digits = 0): string {
  const safe = isFiniteNumber(meters) ? Math.max(0, meters) : 0;
  const raw = Number(formatElevationValue(safe, units, digits));
  return `${groupFixed(raw, digits)} ${elevationUnitLabel(units)}`;
}

export function formatPower(watts: number | null | undefined): string {
  return isFiniteNumber(watts) ? `${Math.round(Math.max(0, watts)).toLocaleString("en-US")} W` : EMPTY_VALUE;
}

export function formatHeartRate(bpm: number | null | undefined): string {
  return isFiniteNumber(bpm) ? `${Math.round(Math.max(0, bpm))} bpm` : EMPTY_VALUE;
}

export function formatCadence(rpm: number | null | undefined): string {
  return isFiniteNumber(rpm) ? `${Math.round(Math.max(0, rpm))} rpm` : EMPTY_VALUE;
}

export function formatSpeed(mps: number | null | undefined, units: Units, digits = 1): string {
  if (!isFiniteNumber(mps)) return EMPTY_VALUE;
  return `${formatSpeedValue(mps, units, digits)} ${speedUnitLabel(units)}`;
}

export function formatCalories(kcal: number | null | undefined): string {
  return isFiniteNumber(kcal) ? `${groupFixed(Math.max(0, Math.round(kcal)), 0)} kcal` : EMPTY_VALUE;
}

export function formatTrainingLoad(tss: number | null | undefined): string {
  if (!isFiniteNumber(tss)) return EMPTY_VALUE;
  return trimZeros(Math.max(0, tss).toFixed(1));
}

// "2h 05m" / "45m" / "30s" for totals; per-ride durations use formatClock.
export function formatTotalDuration(seconds: number): string {
  const total = Math.max(0, Math.round(isFiniteNumber(seconds) ? seconds : 0));
  if (total === 0) return "0m";
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  if (h > 0) return m > 0 ? `${h}h ${String(m).padStart(2, "0")}m` : `${h}h`;
  if (m > 0) return `${m}m`;
  return `${total}s`;
}

export function formatClockTime(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function formatShortDate(ms: number): string {
  const d = new Date(ms);
  return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
}

export function formatFullDateTime(ms: number): string {
  if (!Number.isFinite(ms)) return EMPTY_VALUE;
  const d = new Date(ms);
  return `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} · ${formatClockTime(ms)}`;
}

// "Today · 08:15", "Yesterday · 19:40", "Dec 24 · 07:05" or "Dec 24, 2025 · 07:05".
export function formatRideDateTime(startedAtMs: number, nowMs: number): string {
  if (!Number.isFinite(startedAtMs)) return "Unknown date";
  const d = new Date(startedAtMs);
  const now = new Date(nowMs);
  const dayDiff = localDayIndex(nowMs) - localDayIndex(startedAtMs);
  let day: string;
  if (dayDiff === 0) day = "Today";
  else if (dayDiff === 1) day = "Yesterday";
  else {
    day = `${MONTH_SHORT[d.getMonth()]} ${d.getDate()}`;
    if (d.getFullYear() !== now.getFullYear()) day += `, ${d.getFullYear()}`;
  }
  return `${day} · ${formatClockTime(startedAtMs)}`;
}

export function formatUpdatedLabel(ms: number | null): string {
  return ms === null ? "" : `Updated ${formatClockTime(ms)}`;
}

// ---- Chart series ------------------------------------------------------------
// Buckets are anchored to today (the newest bucket ends at the end of today):
//   7 days  -> 7 daily bars (today + previous 6 local days)
//   30 days -> 30 daily bars (today + previous 29 local days)
//   all     -> 12 seven-day bars, the newest covering today + previous 6 days
// Rides started tomorrow or later are outside every bucket (and period window).
export type ChartGranularity = "day" | "week";

export interface HistoryChartBucket {
  index: number;
  startMs: number;
  endMs: number;
  distanceM: number;
  durationS: number;
  rideCount: number;
  isCurrent: boolean;
  axisLabel: string;
  showAxisLabel: boolean;
  rangeLabel: string;
}

export interface HistoryChartPeak {
  index: number;
  distanceM: number;
  rangeLabel: string;
}

export interface HistoryChartData {
  period: HistoryPeriod;
  granularity: ChartGranularity;
  buckets: HistoryChartBucket[];
  totalDistanceM: number;
  totalDurationS: number;
  rideCount: number;
  maxBucketDistanceM: number;
  peak: HistoryChartPeak | null;
  title: string;
  subtitle: string;
  windowPhrase: string;
  ariaLabel: string;
  empty: boolean;
  emptyMessage: string;
}

export const CHART_BUCKET_COUNT: Record<HistoryPeriod, number> = { "7d": 7, "30d": 30, all: 12 };

export function buildHistoryChart(
  activities: readonly LocalActivity[],
  period: HistoryPeriod,
  nowMs: number,
  units: Units,
): HistoryChartData {
  const granularity: ChartGranularity = period === "all" ? "week" : "day";
  const count = CHART_BUCKET_COUNT[period];
  const todayStart = startOfLocalDay(nowMs);
  const todayEnd = addLocalDays(todayStart, 1);
  const todayIndex = localDayIndex(nowMs);

  const buckets: HistoryChartBucket[] = [];
  for (let i = 0; i < count; i++) {
    let startMs: number;
    let endMs: number;
    if (granularity === "day") {
      startMs = addLocalDays(todayStart, -(count - 1 - i));
      endMs = addLocalDays(startMs, 1);
    } else {
      startMs = addLocalDays(todayEnd, -(count - i) * 7);
      endMs = addLocalDays(startMs, 7);
    }
    buckets.push({
      index: i,
      startMs,
      endMs,
      distanceM: 0,
      durationS: 0,
      rideCount: 0,
      isCurrent: i === count - 1,
      axisLabel: "",
      showAxisLabel: false,
      rangeLabel: "",
    });
  }

  for (const activity of activities) {
    const ms = Date.parse(activity.startedAt);
    if (!Number.isFinite(ms)) continue;
    const dayDiff = todayIndex - localDayIndex(ms);
    if (dayDiff < 0) continue;
    let index: number;
    if (granularity === "day") {
      if (dayDiff >= count) continue;
      index = count - 1 - dayDiff;
    } else {
      if (dayDiff >= count * 7) continue;
      index = count - 1 - Math.floor(dayDiff / 7);
    }
    const bucket = buckets[index];
    if (!bucket) continue;
    bucket.distanceM += finiteNonNegative(activity.distanceM);
    bucket.durationS += finiteNonNegative(activity.durationS);
    bucket.rideCount += 1;
  }

  for (const bucket of buckets) {
    const i = bucket.index;
    if (granularity === "day") {
      if (period === "7d") {
        bucket.axisLabel = bucket.isCurrent
          ? "Today"
          : (WEEKDAY_SHORT[new Date(bucket.startMs).getDay()] ?? "");
        bucket.showAxisLabel = true;
      } else {
        bucket.showAxisLabel = bucket.isCurrent || i % 5 === 0;
        bucket.axisLabel = bucket.isCurrent
          ? "Today"
          : bucket.showAxisLabel
            ? formatShortDate(bucket.startMs)
            : "";
      }
      bucket.rangeLabel = bucket.isCurrent ? "Today" : formatShortDate(bucket.startMs);
    } else {
      bucket.showAxisLabel = bucket.isCurrent || i % 3 === 0;
      bucket.axisLabel = bucket.isCurrent
        ? "Now"
        : bucket.showAxisLabel
          ? formatShortDate(bucket.startMs)
          : "";
      bucket.rangeLabel = bucket.isCurrent ? "This week" : `Week of ${formatShortDate(bucket.startMs)}`;
    }
  }

  let totalDistanceM = 0;
  let totalDurationS = 0;
  let rideCount = 0;
  let maxBucketDistanceM = 0;
  let peakBucket: HistoryChartBucket | null = null;
  for (const bucket of buckets) {
    totalDistanceM += bucket.distanceM;
    totalDurationS += bucket.durationS;
    rideCount += bucket.rideCount;
    if (bucket.distanceM > 0 && bucket.distanceM >= maxBucketDistanceM) {
      // Ties highlight the most recent peak bucket.
      maxBucketDistanceM = bucket.distanceM;
      peakBucket = bucket;
    }
  }
  if (peakBucket === null) maxBucketDistanceM = 0;

  const title = granularity === "day" ? "Distance per day" : "Distance per week";
  const windowPhrase =
    period === "7d"
      ? "today and the previous 6 days"
      : period === "30d"
        ? "today and the previous 29 days"
        : "last 12 weeks, ending today";
  const unit = distanceUnitLabel(units);
  const subtitle =
    period === "7d"
      ? `Today and the previous 6 days · ${unit}`
      : period === "30d"
        ? `Today and the previous 29 days · ${unit}`
        : `Last 12 weeks, ending today · ${unit}`;
  const peak: HistoryChartPeak | null = peakBucket
    ? { index: peakBucket.index, distanceM: peakBucket.distanceM, rangeLabel: peakBucket.rangeLabel }
    : null;
  const ridesLabel = `${rideCount} ${rideCount === 1 ? "ride" : "rides"}`;
  const ariaLabel =
    rideCount === 0
      ? `${title}, ${windowPhrase}: no rides recorded.`
      : `${title}, ${windowPhrase}: ${formatDistance(totalDistanceM, units, 1)} across ${ridesLabel}; ${
          peak
            ? `peak ${formatDistance(peak.distanceM, units, 1)} (${peak.rangeLabel}).`
            : "no distance recorded."
        }`;
  const emptyMessage =
    granularity === "day"
      ? "No rides in this period yet — try All time or finish a ride."
      : "No rides in the last 12 weeks yet — finish a ride to fill this chart.";

  return {
    period,
    granularity,
    buckets,
    totalDistanceM,
    totalDurationS,
    rideCount,
    maxBucketDistanceM,
    peak,
    title,
    subtitle,
    windowPhrase,
    ariaLabel,
    empty: rideCount === 0,
    emptyMessage,
  };
}

// ---- Ride list view models ---------------------------------------------------

export type RideDisplayKind = "workout" | "free-ride" | "ride";

export function rideKind(activity: LocalActivity): RideDisplayKind {
  const kind = activity.summary?.kind;
  if (kind === "workout" || kind === "free-ride") return kind;
  if (cleanText(activity.workoutId) || cleanText(activity.workoutName)) return "workout";
  if (cleanText(activity.routeId) || cleanText(activity.routeName)) return "free-ride";
  return "ride";
}

export function rideKindLabel(activity: LocalActivity): string {
  const kind = rideKind(activity);
  if (kind === "workout") return "Workout";
  if (kind === "free-ride") return "Free Ride";
  return "Ride";
}

export function rideTitle(activity: LocalActivity): string {
  const kind = rideKind(activity);
  if (kind === "workout") return cleanText(activity.workoutName) ?? "Workout";
  if (kind === "free-ride") {
    return cleanText(activity.routeName) ?? cleanText(activity.workoutName) ?? "Free Ride";
  }
  return cleanText(activity.workoutName) ?? cleanText(activity.routeName) ?? "Ride";
}

export function rideCompletion(activity: LocalActivity): boolean | null {
  const value = activity.summary?.completed;
  return typeof value === "boolean" ? value : null;
}

export function rideCompletionLabel(activity: LocalActivity): string {
  const completed = rideCompletion(activity);
  if (completed === true) return "Completed";
  if (completed === false) return "Ended early · saved";
  return EMPTY_VALUE;
}

export type RideDistanceSource = "route" | "samples" | "none" | "unknown";
export type RideElevationSource = "route" | "samples" | "none" | "unknown";

export function rideDistanceSource(activity: LocalActivity): RideDistanceSource {
  const value = activity.summary?.distanceSource;
  if (value === "route" || value === "samples" || value === "none") return value;
  return "unknown";
}

export function rideElevationSource(activity: LocalActivity): RideElevationSource {
  const value = activity.summary?.elevationSource;
  if (value === "route" || value === "samples" || value === "none") return value;
  return "unknown";
}

// Rows behind Step 1 record provenance; distanceSource/elevationSource "none"
// means the metric was unavailable (not a measured zero). Missing provenance
// (older/imported rows) still shows the stored numeric value.
export function rideDistanceAvailable(activity: LocalActivity): boolean {
  return rideDistanceSource(activity) !== "none";
}

export function rideElevationAvailable(activity: LocalActivity): boolean {
  return rideElevationSource(activity) !== "none";
}

export function provenanceLabel(source: RideDistanceSource | RideElevationSource): string {
  if (source === "route") return "From route";
  if (source === "samples") return "From ride telemetry";
  if (source === "none") return "Not recorded";
  return EMPTY_VALUE;
}

export interface RideMetricItem {
  key: string;
  label: string;
  value: string;
  empty: boolean;
}

function hasMetric(value: number | null | undefined): boolean {
  return isFiniteNumber(value);
}

// Collapsed ride-card metrics: duration, distance and elevation always have a
// slot; sensor averages are shown when recorded and "—" otherwise (never 0).
export function rideMetrics(activity: LocalActivity, units: Units): RideMetricItem[] {
  const distance = rideDistanceAvailable(activity);
  const elevation = rideElevationAvailable(activity);
  return [
    {
      key: "duration",
      label: "Time",
      value: formatClock(finiteNonNegative(activity.durationS)),
      empty: false,
    },
    {
      key: "distance",
      label: "Distance",
      value: distance ? formatDistance(activity.distanceM, units, 2) : EMPTY_VALUE,
      empty: !distance,
    },
    {
      key: "elevation",
      label: "Elevation",
      value: elevation ? formatElevationGain(activity.elevationGainM, units, 0) : EMPTY_VALUE,
      empty: !elevation,
    },
    {
      key: "power",
      label: "Avg power",
      value: formatPower(activity.avgPowerW),
      empty: !hasMetric(activity.avgPowerW),
    },
    {
      key: "hr",
      label: "Avg HR",
      value: formatHeartRate(activity.avgHrBpm),
      empty: !hasMetric(activity.avgHrBpm),
    },
    {
      key: "cadence",
      label: "Avg cadence",
      value: formatCadence(activity.avgCadenceRpm),
      empty: !hasMetric(activity.avgCadenceRpm),
    },
    {
      key: "speed",
      label: "Avg speed",
      value: formatSpeed(activity.avgSpeedMps, units, 1),
      empty: !hasMetric(activity.avgSpeedMps),
    },
  ];
}

export interface RideDetailProvenance {
  label: string;
  value: string;
  mono?: boolean;
}

export interface RideDetail {
  stats: RideMetricItem[];
  provenance: RideDetailProvenance[];
}

export function sourceLabel(source: unknown): string {
  if (source === "caferide") return "CafeRide";
  if (source === "strava") return "Strava";
  const text = cleanText(source);
  return text ?? EMPTY_VALUE;
}

// Provenance for where this copy of the ride lives: a ride recorded here and
// uploaded reads as synced; a cloud-only cache copy downloaded on another
// device is labelled as coming from the cloud.
export function rideSavedLabel(activity: LocalActivity): string {
  if (activity.origin === "cloud") return "Synced from cloud";
  if (activity.uploadState === "synced") return "On this device · synced to cloud";
  return "On this device";
}

// Expanded ride detail: complete stats (missing values as "—") plus provenance
// so recorded / not-recorded / ended-early rides are self-explanatory. The
// linked gear name is resolved by the view from the Gear list; rides without a
// gear (or whose gear is unknown/deleted) read "—".
export function rideDetail(
  activity: LocalActivity,
  units: Units,
  gearName?: string | null,
): RideDetail {
  const stats: RideMetricItem[] = [
    {
      key: "avgPower",
      label: "Avg power",
      value: formatPower(activity.avgPowerW),
      empty: !hasMetric(activity.avgPowerW),
    },
    {
      key: "maxPower",
      label: "Max power",
      value: formatPower(activity.maxPowerW),
      empty: !hasMetric(activity.maxPowerW),
    },
    {
      key: "avgHr",
      label: "Avg HR",
      value: formatHeartRate(activity.avgHrBpm),
      empty: !hasMetric(activity.avgHrBpm),
    },
    {
      key: "maxHr",
      label: "Max HR",
      value: formatHeartRate(activity.maxHrBpm),
      empty: !hasMetric(activity.maxHrBpm),
    },
    {
      key: "avgCadence",
      label: "Avg cadence",
      value: formatCadence(activity.avgCadenceRpm),
      empty: !hasMetric(activity.avgCadenceRpm),
    },
    {
      key: "maxCadence",
      label: "Max cadence",
      value: formatCadence(activity.maxCadenceRpm),
      empty: !hasMetric(activity.maxCadenceRpm),
    },
    {
      key: "avgSpeed",
      label: "Avg speed",
      value: formatSpeed(activity.avgSpeedMps, units, 1),
      empty: !hasMetric(activity.avgSpeedMps),
    },
    {
      key: "maxSpeed",
      label: "Max speed",
      value: formatSpeed(activity.maxSpeedMps, units, 1),
      empty: !hasMetric(activity.maxSpeedMps),
    },
    {
      key: "calories",
      label: "Calories",
      value: formatCalories(activity.calories),
      empty: !hasMetric(activity.calories),
    },
    {
      key: "tss",
      label: "Training load",
      value: formatTrainingLoad(activity.tssLoad),
      empty: !hasMetric(activity.tssLoad),
    },
  ];

  const startedMs = Date.parse(activity.startedAt);
  const endedMs = Date.parse(activity.endedAt);
  const linkedGear = cleanText(gearName);
  const provenance: RideDetailProvenance[] = [
    { label: "Started", value: formatFullDateTime(startedMs) },
    { label: "Finished", value: formatFullDateTime(endedMs) },
    { label: "Completion", value: rideCompletionLabel(activity) },
    { label: "Source", value: sourceLabel(activity.source) },
    { label: "Gear", value: activity.gearId !== null && linkedGear ? linkedGear : EMPTY_VALUE },
    { label: "Distance", value: provenanceLabel(rideDistanceSource(activity)) },
    { label: "Elevation", value: provenanceLabel(rideElevationSource(activity)) },
    { label: "Saved", value: rideSavedLabel(activity) },
    { label: "Activity ID", value: activity.id, mono: true },
  ];

  return { stats, provenance };
}
