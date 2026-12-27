import { describe, expect, it } from "vitest";
import type { ActivityStats } from "../../../desktop/electron/activity-contract";
import {
  CHART_BUCKET_COUNT,
  DEFAULT_HISTORY_PERIOD,
  EMPTY_VALUE,
  HISTORY_PERIODS,
  addLocalDays,
  buildHistoryChart,
  emptyHistorySummary,
  filterActivitiesByPeriod,
  formatCadence,
  formatCalories,
  formatClockTime,
  formatDistance,
  formatElevationGain,
  formatFullDateTime,
  formatHeartRate,
  formatPower,
  formatRideDateTime,
  formatShortDate,
  formatSpeed,
  formatTotalDuration,
  formatTrainingLoad,
  formatUpdatedLabel,
  historyPeriodInfo,
  historySummary,
  historySummaryText,
  isHistoryPeriod,
  periodRangeMs,
  provenanceLabel,
  rideCompletionLabel,
  rideDetail,
  rideDistanceAvailable,
  rideDistanceSource,
  rideElevationAvailable,
  rideElevationSource,
  rideKind,
  rideKindLabel,
  rideMetrics,
  rideTitle,
  sortActivitiesNewestFirst,
  startOfLocalDay,
  summarizeActivities,
  summarizeFromStats,
} from "../../src/screens/bike-locker/history-model";
import {
  CHART_BAR_MIN_HEIGHT,
  CHART_BAR_ZERO_STUB_HEIGHT,
  CHART_DEFAULT_WIDTH,
  CHART_HEIGHT,
  buildChartGeometry,
  clampChartWidth,
  formatAxisTick,
  niceAxisMax,
} from "../../src/screens/bike-locker/history-chart";
import { localMs, makeActivity, makeFreeRide } from "./bike-locker-fixtures";

// Saturday 26 Dec 2026, 15:30 local time.
const NOW = localMs(2026, 12, 26, 15, 30);

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function rideAt(ms: number, extra: Parameters<typeof makeActivity>[0] = {}) {
  return makeActivity({ startedAt: iso(ms), createdAt: iso(ms), ...extra });
}

describe("history periods", () => {
  it("exposes 7 days, 30 days and all time with All time as default", () => {
    expect(HISTORY_PERIODS.map((p) => p.id)).toEqual(["7d", "30d", "all"]);
    expect(HISTORY_PERIODS.map((p) => p.label)).toEqual(["7 days", "30 days", "All time"]);
    expect(DEFAULT_HISTORY_PERIOD).toBe("all");
    expect(historyPeriodInfo("7d").caption).toContain("today and the previous 6 days");
    expect(historyPeriodInfo("30d").longLabel).toBe("Last 30 days");
    expect(historyPeriodInfo("all").longLabel).toBe("All time");
    expect(isHistoryPeriod("7d")).toBe(true);
    expect(isHistoryPeriod("all")).toBe(true);
    expect(isHistoryPeriod("week")).toBe(false);
    expect(isHistoryPeriod(undefined)).toBe(false);
  });

  it("uses local calendar-day windows: 7 days = today + previous 6 local days", () => {
    const range = periodRangeMs("7d", NOW);
    expect(range).toEqual({
      startMs: localMs(2026, 12, 20, 0, 0, 0, 0),
      endMs: localMs(2026, 12, 27, 0, 0, 0, 0),
    });
  });

  it("uses local calendar-day windows: 30 days = today + previous 29 local days", () => {
    const range = periodRangeMs("30d", NOW);
    expect(range).toEqual({
      startMs: localMs(2026, 11, 27, 0, 0, 0, 0),
      endMs: localMs(2026, 12, 27, 0, 0, 0, 0),
    });
    expect(periodRangeMs("all", NOW)).toBeNull();
  });

  it("includes/excludes rides exactly on the 7-day boundaries", () => {
    const cutoff = localMs(2026, 12, 20, 0, 0, 0, 0);
    const end = localMs(2026, 12, 27, 0, 0, 0, 0);
    const rides = [
      rideAt(addLocalDays(cutoff, -1)),
      rideAt(cutoff - 1),
      rideAt(cutoff),
      rideAt(end - 1),
      rideAt(end),
      rideAt(localMs(2027, 1, 2, 9, 0)),
    ];
    const kept = filterActivitiesByPeriod(rides, "7d", NOW).map((r) => Date.parse(r.startedAt));
    expect(kept).toEqual([cutoff, end - 1]);
  });

  it("includes/excludes rides exactly on the 30-day boundaries", () => {
    const cutoff = localMs(2026, 11, 27, 0, 0, 0, 0);
    const end = localMs(2026, 12, 27, 0, 0, 0, 0);
    const rides = [
      rideAt(localMs(2026, 11, 26, 23, 59, 59, 999)),
      rideAt(cutoff),
      rideAt(localMs(2026, 12, 26, 23, 59, 59, 999)),
      rideAt(end),
    ];
    const kept = filterActivitiesByPeriod(rides, "30d", NOW).map((r) => Date.parse(r.startedAt));
    expect(kept).toEqual([cutoff, localMs(2026, 12, 26, 23, 59, 59, 999)]);
  });

  it("returns every ride for All time, including old and future-dated rows", () => {
    const rides = [
      rideAt(localMs(2025, 1, 1, 8, 0)),
      rideAt(localMs(2026, 12, 26, 9, 0)),
      rideAt(localMs(2027, 2, 1, 9, 0)),
    ];
    expect(filterActivitiesByPeriod(rides, "all", NOW)).toHaveLength(3);
    // Future-dated rows stay out of the short windows until their local day.
    expect(filterActivitiesByPeriod(rides, "7d", NOW)).toHaveLength(1);
    expect(filterActivitiesByPeriod(rides, "30d", NOW)).toHaveLength(1);
    // Invalid timestamps never enter a bounded period window.
    const invalid = makeActivity({ startedAt: "not-a-date" });
    expect(filterActivitiesByPeriod([invalid], "7d", NOW)).toHaveLength(0);
    expect(filterActivitiesByPeriod([invalid], "all", NOW)).toHaveLength(1);
  });

  it("keeps 7-day and 30-day windows identical across DST-shifted weeks", () => {
    const range = periodRangeMs("7d", localMs(2026, 11, 5, 12, 0));
    expect(range?.startMs).toBe(localMs(2026, 10, 30, 0, 0, 0, 0));
    expect(range?.endMs).toBe(localMs(2026, 11, 6, 0, 0, 0, 0));
    expect(startOfLocalDay(localMs(2026, 11, 5, 23, 59))).toBe(localMs(2026, 11, 5, 0, 0));
  });
});

describe("history summary", () => {
  it("totals rides, distance, time and elevation and duration-weights average power", () => {
    const rides = [
      rideAt(localMs(2026, 12, 25, 9, 0), { durationS: 1800, distanceM: 12000, elevationGainM: 100, avgPowerW: 200, avgHrBpm: 140 }),
      rideAt(localMs(2026, 12, 24, 9, 0), { durationS: 3600, distanceM: 30000, elevationGainM: 400, avgPowerW: 150, avgHrBpm: 150 }),
      // Rides without power/HR must not dilute the averages.
      rideAt(localMs(2026, 12, 23, 9, 0), { durationS: 1800, distanceM: 9000, elevationGainM: 50, avgPowerW: null, avgHrBpm: null }),
    ];
    const summary = summarizeActivities(rides);
    expect(summary.rideCount).toBe(3);
    expect(summary.distanceM).toBe(51000);
    expect(summary.durationS).toBe(7200);
    expect(summary.elevationGainM).toBe(550);
    // (1800×200 + 3600×150) / (1800 + 3600) = 166.67, not the plain mean 175.
    expect(summary.avgPowerW).toBeCloseTo(166.6667, 3);
    expect(summary.avgHrBpm).toBeCloseTo((1800 * 140 + 3600 * 150) / 5400, 6);
  });

  it("returns null averages when no ride exposes power or HR", () => {
    const rides = [
      rideAt(localMs(2026, 12, 25, 9, 0), { avgPowerW: null, avgHrBpm: null }),
      rideAt(localMs(2026, 12, 24, 9, 0), { avgPowerW: null, avgHrBpm: null, durationS: 0 }),
    ];
    const summary = summarizeActivities(rides);
    expect(summary.avgPowerW).toBeNull();
    expect(summary.avgHrBpm).toBeNull();
    expect(summary.rideCount).toBe(2);
  });

  it("keeps a genuine 0 W average distinct from missing power", () => {
    const rides = [rideAt(localMs(2026, 12, 25, 9, 0), { avgPowerW: 0, durationS: 600 })];
    expect(summarizeActivities(rides).avgPowerW).toBe(0);
    expect(formatPower(summarizeActivities(rides).avgPowerW)).toBe("0 W");
  });

  it("ignores zero-duration rows when weighting averages", () => {
    const rides = [rideAt(localMs(2026, 12, 25, 9, 0), { avgPowerW: 250, durationS: 0 })];
    expect(summarizeActivities(rides).avgPowerW).toBeNull();
  });

  it("handles empty activity lists", () => {
    expect(summarizeActivities([])).toEqual(emptyHistorySummary());
    expect(historySummary([], "7d", NOW)).toEqual(emptyHistorySummary());
  });

  it("filters short periods and uses lifetime stats only for All time", () => {
    const rides = [
      rideAt(localMs(2026, 12, 25, 9, 0), { distanceM: 10000, avgPowerW: 210 }),
      rideAt(localMs(2026, 12, 1, 9, 0), { distanceM: 20000, avgPowerW: 150 }),
      rideAt(localMs(2026, 10, 1, 9, 0), { distanceM: 40000, avgPowerW: 170 }),
    ];
    const stats: ActivityStats = {
      activityCount: 12,
      totalDurationS: 54000,
      totalDistanceM: 250000,
      totalElevationGainM: 3200,
      avgPowerW: 184.6,
      avgHeartRateBpm: 142,
      maxPowerW: 620,
      totalCalories: null,
      totalTssLoad: null,
    };

    const week = historySummary(rides, "7d", NOW, stats);
    expect(week.rideCount).toBe(1);
    expect(week.distanceM).toBe(10000);
    expect(week.avgPowerW).toBe(210);

    const month = historySummary(rides, "30d", NOW, stats);
    expect(month.rideCount).toBe(2);
    expect(month.distanceM).toBe(30000);
    // Equal-duration rides: (1800×210 + 1800×150) / 3600 = 180.
    expect(month.avgPowerW).toBeCloseTo(180, 6);

    // All time prefers the DB-wide stats so it stays exact when the list is capped.
    expect(historySummary(rides, "all", NOW, stats)).toEqual(summarizeFromStats(stats));
    // Without stats, All time falls back to the loaded rows.
    const fallback = historySummary(rides, "all", NOW, null);
    expect(fallback.rideCount).toBe(3);
    expect(fallback.distanceM).toBe(70000);
  });

  it("formats an aria-live friendly summary sentence in both unit systems", () => {
    const summary = summarizeActivities([
      rideAt(localMs(2026, 12, 25, 9, 0), { durationS: 5400, distanceM: 16093.44, elevationGainM: 304.8, avgPowerW: 182.4 }),
    ]);
    const metric = historySummaryText(summary, "all", "metric");
    expect(metric).toBe(
      "All time: 1 ride, 16.1 km, 1h 30m, 305 m elevation, average power 182 W.",
    );
    const imperial = historySummaryText(summary, "all", "imperial");
    expect(imperial).toBe(
      "All time: 1 ride, 10.0 mi, 1h 30m, 1,000 ft elevation, average power 182 W.",
    );
    const noPower = historySummaryText(emptyHistorySummary(), "30d", "metric");
    expect(noPower).toBe(
      "Last 30 days: 0 rides, 0.0 km, 0m, 0 m elevation, no power data.",
    );
  });
});

describe("formatting", () => {
  it("formats distances and elevation in metric and imperial with grouping", () => {
    expect(formatDistance(16093.44, "metric", 1)).toBe("16.1 km");
    expect(formatDistance(16093.44, "imperial", 1)).toBe("10.0 mi");
    expect(formatDistance(0, "metric", 2)).toBe("0.00 km");
    expect(formatDistance(12345, "metric", 2)).toBe("12.35 km");
    expect(formatDistance(12345, "imperial", 2)).toBe("7.67 mi");
    expect(formatDistance(Number.NaN, "metric", 1)).toBe("0.0 km");

    expect(formatElevationGain(1234, "metric", 0)).toBe("1,234 m");
    expect(formatElevationGain(1234, "imperial", 0)).toBe("4,049 ft");
    expect(formatElevationGain(0, "imperial", 0)).toBe("0 ft");
  });

  it("formats power, heart rate, cadence and speed and shows an em dash for missing metrics", () => {
    expect(formatPower(182.4)).toBe("182 W");
    expect(formatPower(0)).toBe("0 W");
    expect(formatPower(1234.6)).toBe("1,235 W");
    expect(formatPower(null)).toBe(EMPTY_VALUE);
    expect(formatPower(undefined)).toBe(EMPTY_VALUE);
    expect(formatPower(Number.NaN)).toBe(EMPTY_VALUE);

    expect(formatHeartRate(141.6)).toBe("142 bpm");
    expect(formatHeartRate(null)).toBe(EMPTY_VALUE);
    expect(formatCadence(86.2)).toBe("86 rpm");
    expect(formatCadence(null)).toBe(EMPTY_VALUE);

    expect(formatSpeed(6.5, "metric", 1)).toBe("23.4 km/h");
    expect(formatSpeed(6.5, "imperial", 1)).toBe("14.5 mph");
    expect(formatSpeed(0, "metric", 1)).toBe("0.0 km/h");
    expect(formatSpeed(null, "metric", 1)).toBe(EMPTY_VALUE);
  });

  it("formats calories and training load without fake zeros", () => {
    expect(formatCalories(456.7)).toBe("457 kcal");
    expect(formatCalories(1234)).toBe("1,234 kcal");
    expect(formatCalories(null)).toBe(EMPTY_VALUE);
    expect(formatTrainingLoad(72.26)).toBe("72.3");
    expect(formatTrainingLoad(80)).toBe("80");
    expect(formatTrainingLoad(null)).toBe(EMPTY_VALUE);
  });

  it("formats total durations compactly", () => {
    expect(formatTotalDuration(0)).toBe("0m");
    expect(formatTotalDuration(-10)).toBe("0m");
    expect(formatTotalDuration(45)).toBe("45s");
    expect(formatTotalDuration(60)).toBe("1m");
    expect(formatTotalDuration(1800)).toBe("30m");
    expect(formatTotalDuration(3600)).toBe("1h");
    expect(formatTotalDuration(3660)).toBe("1h 01m");
    expect(formatTotalDuration(7500)).toBe("2h 05m");
    expect(formatTotalDuration(90045)).toBe("25h");
  });

  it("formats ride dates relative to today in local time", () => {
    expect(formatRideDateTime(localMs(2026, 12, 26, 8, 5), NOW)).toBe("Today · 08:05");
    expect(formatRideDateTime(localMs(2026, 12, 25, 19, 40), NOW)).toBe("Yesterday · 19:40");
    expect(formatRideDateTime(localMs(2026, 12, 20, 7, 5), NOW)).toBe("Dec 20 · 07:05");
    expect(formatRideDateTime(localMs(2025, 12, 24, 7, 5), NOW)).toBe("Dec 24, 2025 · 07:05");
    expect(formatRideDateTime(Number.NaN, NOW)).toBe("Unknown date");
  });

  it("formats full timestamps, short dates, clock times and the updated label", () => {
    expect(formatFullDateTime(localMs(2026, 12, 20, 7, 5))).toBe("Dec 20, 2026 · 07:05");
    expect(formatFullDateTime(Number.NaN)).toBe(EMPTY_VALUE);
    expect(formatShortDate(localMs(2026, 11, 27, 23, 0))).toBe("Nov 27");
    expect(formatClockTime(localMs(2026, 12, 26, 14, 5))).toBe("14:05");
    expect(formatUpdatedLabel(localMs(2026, 12, 26, 14, 5))).toBe("Updated 14:05");
    expect(formatUpdatedLabel(null)).toBe("");
  });
});

describe("ride ordering", () => {
  it("sorts newest first by startedAt, then createdAt, then id descending without mutating input", () => {
    const older = rideAt(localMs(2026, 12, 20, 9, 0), { id: "00000000-0000-4000-8000-0000000000aa" });
    const tieEarly = rideAt(localMs(2026, 12, 24, 9, 0), {
      id: "00000000-0000-4000-8000-0000000000bb",
      createdAt: iso(localMs(2026, 12, 24, 9, 5)),
    });
    const tieLateA = rideAt(localMs(2026, 12, 24, 9, 0), {
      id: "00000000-0000-4000-8000-000000000002",
      createdAt: iso(localMs(2026, 12, 24, 9, 9)),
    });
    const tieLateB = rideAt(localMs(2026, 12, 24, 9, 0), {
      id: "00000000-0000-4000-8000-000000000001",
      createdAt: iso(localMs(2026, 12, 24, 9, 9)),
    });
    const newest = rideAt(localMs(2026, 12, 26, 9, 0));
    const invalid = makeActivity({ startedAt: "garbage", id: "00000000-0000-4000-8000-0000000000ff" });
    const input = [older, tieEarly, newest, invalid, tieLateA, tieLateB];
    const snapshot = input.map((r) => r.id);

    const sorted = sortActivitiesNewestFirst(input);
    expect(sorted.map((r) => r.id)).toEqual([
      newest.id,
      tieLateA.id,
      tieLateB.id,
      tieEarly.id,
      older.id,
      invalid.id,
    ]);
    expect(input.map((r) => r.id)).toEqual(snapshot);
  });
});

describe("chart series", () => {
  it("builds 7 daily buckets for 7 days, anchored to today", () => {
    const rides = [
      rideAt(localMs(2026, 12, 26, 9, 0), { distanceM: 10000 }),
      rideAt(localMs(2026, 12, 26, 18, 0), { distanceM: 5000 }),
      rideAt(localMs(2026, 12, 20, 0, 0), { distanceM: 12000 }), // first day, midnight
      rideAt(localMs(2026, 12, 19, 23, 59), { distanceM: 99000 }), // outside the 7-day window
      rideAt(localMs(2026, 12, 27, 0, 0), { distanceM: 77000 }), // tomorrow: outside
    ];
    const series = buildHistoryChart(rides, "7d", NOW, "metric");
    expect(series.granularity).toBe("day");
    expect(series.buckets).toHaveLength(7);
    expect(CHART_BUCKET_COUNT["7d"]).toBe(7);
    expect(series.buckets.map((b) => b.startMs)).toEqual(
      [20, 21, 22, 23, 24, 25, 26].map((d) => localMs(2026, 12, d, 0, 0)),
    );
    const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    expect(series.buckets.map((b) => b.axisLabel)).toEqual([
      weekday[new Date(2026, 11, 20).getDay()],
      weekday[new Date(2026, 11, 21).getDay()],
      weekday[new Date(2026, 11, 22).getDay()],
      weekday[new Date(2026, 11, 23).getDay()],
      weekday[new Date(2026, 11, 24).getDay()],
      weekday[new Date(2026, 11, 25).getDay()],
      "Today",
    ]);
    expect(series.buckets.every((b) => b.showAxisLabel)).toBe(true);
    expect(series.buckets.every((b, i) => b.isCurrent === (i === 6))).toBe(true);
    expect(series.buckets[0]?.distanceM).toBe(12000);
    expect(series.buckets[0]?.rideCount).toBe(1);
    expect(series.buckets[6]?.distanceM).toBe(15000);
    expect(series.buckets[6]?.rideCount).toBe(2);
    expect(series.totalDistanceM).toBe(27000);
    expect(series.rideCount).toBe(3);
    expect(series.peak).toEqual({ index: 6, distanceM: 15000, rangeLabel: "Today" });
    expect(series.buckets[0]?.rangeLabel).toBe("Dec 20");
    expect(series.title).toBe("Distance per day");
    expect(series.subtitle).toBe("Today and the previous 6 days · km");
    expect(series.empty).toBe(false);
    expect(series.ariaLabel).toBe(
      "Distance per day, today and the previous 6 days: 27.0 km across 3 rides; peak 15.0 km (Today).",
    );

    // Series total matches the 7-day summary total (same window).
    const summary = historySummary(rides, "7d", NOW);
    expect(series.totalDistanceM).toBe(summary.distanceM);
    expect(series.rideCount).toBe(summary.rideCount);
  });

  it("builds 30 daily buckets for 30 days with sparse date labels", () => {
    const rides = [
      rideAt(localMs(2026, 11, 27, 0, 0), { distanceM: 1000 }),
      rideAt(localMs(2026, 12, 1, 12, 0), { distanceM: 2000 }),
      rideAt(localMs(2026, 12, 26, 12, 0), { distanceM: 3000 }),
      rideAt(localMs(2026, 11, 26, 23, 59), { distanceM: 88000 }),
    ];
    const series = buildHistoryChart(rides, "30d", NOW, "metric");
    expect(series.buckets).toHaveLength(30);
    expect(series.buckets[0]?.startMs).toBe(localMs(2026, 11, 27, 0, 0));
    expect(series.buckets[0]?.distanceM).toBe(1000);
    expect(series.buckets[4]?.distanceM).toBe(2000); // Dec 1
    expect(series.buckets[29]?.distanceM).toBe(3000);
    expect(series.buckets[29]?.rangeLabel).toBe("Today");
    expect(series.buckets[0]?.rangeLabel).toBe("Nov 27");
    expect(series.buckets.filter((b) => b.showAxisLabel).map((b) => b.index)).toEqual([
      0, 5, 10, 15, 20, 25, 29,
    ]);
    expect(series.buckets[29]?.axisLabel).toBe("Today");
    expect(series.buckets[25]?.axisLabel).toBe("Dec 22");
    expect(series.buckets[5]?.axisLabel).toBe("Dec 2");
    expect(series.buckets[1]?.axisLabel).toBe("");
    expect(series.totalDistanceM).toBe(6000);
    expect(series.subtitle).toBe("Today and the previous 29 days · km");
    expect(series.ariaLabel).toBe(
      "Distance per day, today and the previous 29 days: 6.0 km across 3 rides; peak 3.0 km (Today).",
    );
  });

  it("builds 12 seven-day buckets for All time ending today", () => {
    const rides = [
      rideAt(localMs(2026, 12, 26, 9, 0), { distanceM: 5000 }), // current week
      rideAt(localMs(2026, 12, 20, 0, 0), { distanceM: 3000 }), // 6 days ago -> current week
      rideAt(localMs(2026, 12, 19, 23, 0), { distanceM: 4000 }), // previous week
      rideAt(localMs(2026, 10, 4, 0, 0), { distanceM: 2000 }), // 83 days ago -> oldest bucket
      rideAt(localMs(2026, 10, 3, 23, 59), { distanceM: 91000 }), // 84 days ago -> outside
    ];
    const series = buildHistoryChart(rides, "all", NOW, "imperial");
    expect(series.granularity).toBe("week");
    expect(series.buckets).toHaveLength(12);
    expect(series.buckets[11]?.startMs).toBe(localMs(2026, 12, 20, 0, 0));
    expect(series.buckets[11]?.endMs).toBe(localMs(2026, 12, 27, 0, 0));
    expect(series.buckets[0]?.startMs).toBe(localMs(2026, 10, 4, 0, 0));
    expect(series.buckets[0]?.distanceM).toBe(2000);
    expect(series.buckets[10]?.distanceM).toBe(4000);
    expect(series.buckets[11]?.distanceM).toBe(8000);
    expect(series.buckets[11]?.rideCount).toBe(2);
    expect(series.buckets[11]?.rangeLabel).toBe("This week");
    expect(series.buckets[10]?.rangeLabel).toBe("Week of Dec 13");
    expect(series.buckets[11]?.axisLabel).toBe("Now");
    expect(series.buckets.filter((b) => b.showAxisLabel).map((b) => b.index)).toEqual([
      0, 3, 6, 9, 11,
    ]);
    expect(series.totalDistanceM).toBe(14000);
    expect(series.title).toBe("Distance per week");
    expect(series.subtitle).toBe("Last 12 weeks, ending today · mi");
    expect(series.ariaLabel).toBe(
      "Distance per week, last 12 weeks, ending today: 8.7 mi across 4 rides; peak 5.0 mi (This week).",
    );
    // The newest weekly bucket matches the 7-day period totals.
    expect(series.buckets[11]?.distanceM).toBe(historySummary(rides, "7d", NOW).distanceM);
  });

  it("highlights the most recent bucket when the peak is tied", () => {
    const rides = [
      rideAt(localMs(2026, 12, 26, 9, 0), { distanceM: 10000 }),
      rideAt(localMs(2026, 12, 22, 9, 0), { distanceM: 10000 }),
    ];
    const series = buildHistoryChart(rides, "7d", NOW, "metric");
    expect(series.peak).toEqual({ index: 6, distanceM: 10000, rangeLabel: "Today" });
    const geometry = buildChartGeometry(series, "metric");
    expect(geometry.bars.filter((b) => b.isPeak).map((b) => b.index)).toEqual([6]);
  });

  it("reports empty periods cleanly", () => {
    const oldRide = rideAt(localMs(2026, 6, 1, 9, 0), { distanceM: 20000 });
    const empty7 = buildHistoryChart([oldRide], "7d", NOW, "metric");
    expect(empty7.empty).toBe(true);
    expect(empty7.rideCount).toBe(0);
    expect(empty7.peak).toBeNull();
    expect(empty7.totalDistanceM).toBe(0);
    expect(empty7.ariaLabel).toBe("Distance per day, today and the previous 6 days: no rides recorded.");
    expect(empty7.emptyMessage).toBe("No rides in this period yet — try All time or finish a ride.");

    const emptyAll = buildHistoryChart([oldRide], "all", NOW, "metric");
    expect(emptyAll.empty).toBe(true);
    expect(emptyAll.emptyMessage).toBe(
      "No rides in the last 12 weeks yet — finish a ride to fill this chart.",
    );
  });

  it("handles rides that exist but never recorded distance", () => {
    const rides = [
      rideAt(localMs(2026, 12, 26, 9, 0), {
        distanceM: 0,
        summary: { kind: "workout", completed: false, distanceSource: "none", elevationSource: "none" },
      }),
    ];
    const series = buildHistoryChart(rides, "7d", NOW, "metric");
    expect(series.empty).toBe(false);
    expect(series.rideCount).toBe(1);
    expect(series.maxBucketDistanceM).toBe(0);
    expect(series.peak).toBeNull();
    expect(series.ariaLabel).toBe(
      "Distance per day, today and the previous 6 days: 0.0 km across 1 ride; no distance recorded.",
    );
    const geometry = buildChartGeometry(series, "metric");
    expect(geometry.hasData).toBe(true);
    expect(geometry.peak).toBeNull();
    expect(geometry.bars[6]?.hasValue).toBe(false);
    expect(geometry.bars[6]?.stubHeight).toBe(CHART_BAR_ZERO_STUB_HEIGHT);
  });
});

describe("chart geometry", () => {
  it("picks clean axis maxima, including tiny and large values", () => {
    expect(niceAxisMax(0)).toBe(0);
    expect(niceAxisMax(-5)).toBe(0);
    expect(niceAxisMax(Number.NaN)).toBe(0);
    expect(niceAxisMax(1)).toBe(1);
    expect(niceAxisMax(1.1)).toBe(1.5);
    expect(niceAxisMax(2.6)).toBe(3);
    expect(niceAxisMax(3.1)).toBe(4);
    expect(niceAxisMax(5)).toBe(5);
    expect(niceAxisMax(7)).toBe(8);
    expect(niceAxisMax(9.5)).toBe(10);
    expect(niceAxisMax(12)).toBe(15);
    expect(niceAxisMax(52)).toBe(60);
    expect(niceAxisMax(120)).toBe(150);
    expect(niceAxisMax(0.003)).toBeCloseTo(0.003, 12);
    expect(niceAxisMax(0.0031)).toBeCloseTo(0.004, 12);
  });

  it("formats axis ticks compactly", () => {
    expect(formatAxisTick(0)).toBe("0");
    expect(formatAxisTick(-2)).toBe("0");
    expect(formatAxisTick(0.5)).toBe("0.5");
    expect(formatAxisTick(1.25)).toBe("1.25");
    expect(formatAxisTick(50)).toBe("50");
    expect(formatAxisTick(100)).toBe("100");
    expect(formatAxisTick(1200)).toBe("1.2k");
    expect(formatAxisTick(2000)).toBe("2k");
    expect(formatAxisTick(40000)).toBe("40k");
    expect(formatAxisTick(0.0025)).toBe("0.0025");
  });

  it("clamps chart width to sensible bounds", () => {
    expect(clampChartWidth(0)).toBe(CHART_DEFAULT_WIDTH);
    expect(clampChartWidth(Number.NaN)).toBe(CHART_DEFAULT_WIDTH);
    expect(clampChartWidth(100)).toBe(260);
    expect(clampChartWidth(800)).toBe(800);
    expect(clampChartWidth(99999)).toBe(1400);
  });

  it("converts bar values to the active unit system", () => {
    const rides = [rideAt(localMs(2026, 12, 26, 9, 0), { distanceM: 1609.344 })];
    const metricSeries = buildHistoryChart(rides, "7d", NOW, "metric");
    const imperialSeries = buildHistoryChart(rides, "7d", NOW, "imperial");
    const metric = buildChartGeometry(metricSeries, "metric");
    const imperial = buildChartGeometry(imperialSeries, "imperial");
    expect(metric.bars[6]?.displayValue).toBeCloseTo(1.609344, 6);
    expect(imperial.bars[6]?.displayValue).toBeCloseTo(1, 6);
    expect(metric.niceMax).toBe(2);
    expect(imperial.niceMax).toBe(1);
    expect(metric.ticks.map((t) => t.label)).toEqual(["0", "1", "2"]);
    expect(imperial.ticks.map((t) => t.label)).toEqual(["0", "0.5", "1"]);
    expect(imperial.peak?.bucket.distanceM).toBe(1609.344);
  });

  it("keeps tiny distances readable and gives sub-pixel bars a minimum height", () => {
    // A single 3 m ride still gets clean sub-kilometre tick labels.
    const tinyOnly = buildHistoryChart(
      [rideAt(localMs(2026, 12, 26, 9, 0), { distanceM: 3 })],
      "7d",
      NOW,
      "metric",
    );
    const single = buildChartGeometry(tinyOnly, "metric", 720, CHART_HEIGHT);
    expect(single.niceMax).toBeCloseTo(0.003, 12);
    expect(single.ticks.map((t) => t.label)).toEqual(["0", "0.0015", "0.003"]);
    expect(single.bars[6]?.hasValue).toBe(true);

    // 3 m next to a 5,000 km week would be sub-pixel: clamp to the min height.
    const mixed = buildHistoryChart(
      [
        rideAt(localMs(2026, 12, 26, 9, 0), { distanceM: 3 }),
        rideAt(localMs(2026, 12, 25, 9, 0), { distanceM: 5_000_000 }),
      ],
      "30d",
      NOW,
      "metric",
    );
    const geometry = buildChartGeometry(mixed, "metric", 720, CHART_HEIGHT);
    const tinyBar = geometry.bars[29]!;
    const hugeBar = geometry.bars[28]!;
    expect(tinyBar.hasValue).toBe(true);
    expect(tinyBar.height).toBe(CHART_BAR_MIN_HEIGHT);
    expect(tinyBar.y).toBeGreaterThanOrEqual(geometry.plotTop);
    expect(tinyBar.y + tinyBar.height).toBeCloseTo(geometry.plotBottom, 6);
    expect(hugeBar.height).toBeGreaterThan(tinyBar.height);
    expect(geometry.niceMax).toBe(5000);
    expect(geometry.ticks.map((t) => t.label)).toEqual(["0", "2.5k", "5k"]);
  });

  it("keeps large values inside the plot and still formats ticks", () => {
    const rides = Array.from({ length: 7 }, (_, i) =>
      rideAt(localMs(2026, 12, 20 + i, 9, 0), { distanceM: 5_000_000 }),
    );
    const series = buildHistoryChart(rides, "7d", NOW, "metric");
    const geometry = buildChartGeometry(series, "metric", 720, CHART_HEIGHT);
    expect(geometry.niceMax).toBe(5000);
    for (const bar of geometry.bars) {
      expect(bar.hasValue).toBe(true);
      expect(bar.y).toBeGreaterThanOrEqual(geometry.plotTop - 0.01);
      expect(bar.y + bar.height).toBeCloseTo(geometry.plotBottom, 1);
    }
    expect(geometry.ticks.map((t) => t.label)).toEqual(["0", "2.5k", "5k"]);
  });

  it("renders zero buckets as stubs and labels only buckets that request it", () => {
    const rides = [rideAt(localMs(2026, 12, 26, 9, 0), { distanceM: 10000 })];
    const series = buildHistoryChart(rides, "30d", NOW, "metric");
    const geometry = buildChartGeometry(series, "metric", 720, CHART_HEIGHT);
    expect(geometry.bars).toHaveLength(30);
    expect(geometry.bars.filter((b) => b.hasValue)).toHaveLength(1);
    for (const bar of geometry.bars.slice(0, 29)) {
      expect(bar.hasValue).toBe(false);
      expect(bar.height).toBe(0);
      expect(bar.y).toBe(geometry.baselineY);
      expect(bar.stubHeight).toBe(CHART_BAR_ZERO_STUB_HEIGHT);
      expect(bar.isPeak).toBe(false);
    }
    expect(geometry.xLabels.map((l) => l.text)).toEqual([
      "Nov 27",
      "Dec 2",
      "Dec 7",
      "Dec 12",
      "Dec 17",
      "Dec 22",
      "Today",
    ]);
    expect(geometry.peak?.index).toBe(29);
    expect(geometry.peak?.isPeak).toBe(true);
  });

  it("keeps every bar inside the plot area for all periods and panel widths", () => {
    for (const period of ["7d", "30d", "all"] as const) {
      const rides = [
        rideAt(localMs(2026, 12, 26, 9, 0), { distanceM: 20000 }),
        rideAt(localMs(2026, 12, 10, 9, 0), { distanceM: 8000 }),
      ];
      const series = buildHistoryChart(rides, period, NOW, "metric");
      for (const width of [280, 420, 720, 1200]) {
        const geometry = buildChartGeometry(series, "metric", width, CHART_HEIGHT);
        expect(geometry.width).toBe(width);
        expect(geometry.bars).toHaveLength(series.buckets.length);
        for (const bar of geometry.bars) {
          expect(bar.x).toBeGreaterThanOrEqual(geometry.plotLeft - 0.01);
          expect(bar.x + bar.width).toBeLessThanOrEqual(geometry.plotRight + 0.01);
          expect(bar.width).toBeGreaterThanOrEqual(3);
          expect(bar.y + bar.height).toBeLessThanOrEqual(geometry.plotBottom + 0.01);
          expect(bar.height).toBeGreaterThanOrEqual(bar.hasValue ? CHART_BAR_MIN_HEIGHT : 0);
        }
        for (const tick of geometry.ticks) {
          expect(tick.y).toBeGreaterThanOrEqual(geometry.plotTop - 0.01);
          expect(tick.y).toBeLessThanOrEqual(geometry.plotBottom + 0.01);
        }
        for (const label of geometry.xLabels) {
          expect(label.x).toBeGreaterThanOrEqual(geometry.plotLeft);
          expect(label.x).toBeLessThanOrEqual(geometry.plotRight);
        }
      }
    }
  });

  it("returns safe, empty geometry when there are no rides in the period", () => {
    const series = buildHistoryChart([], "7d", NOW, "metric");
    const geometry = buildChartGeometry(series, "metric");
    expect(geometry.hasData).toBe(false);
    expect(geometry.peak).toBeNull();
    expect(geometry.niceMax).toBe(0);
    expect(geometry.ticks).toEqual([{ value: 0, y: geometry.baselineY, label: "0" }]);
    expect(geometry.bars.every((b) => !b.hasValue && b.height === 0)).toBe(true);
    expect(geometry.bars.every((b) => !b.isPeak)).toBe(true);
  });
});

describe("ride list view models", () => {
  it("derives ride kind, label and title with safe fallbacks", () => {
    const workout = makeActivity();
    expect(rideKind(workout)).toBe("workout");
    expect(rideKindLabel(workout)).toBe("Workout");
    expect(rideTitle(workout)).toBe("Sweet Spot 3x12");

    const unnamedWorkout = makeActivity({ workoutName: "   " });
    expect(rideTitle(unnamedWorkout)).toBe("Workout");

    const freeRide = makeFreeRide("Brew Bay", localMs(2026, 12, 26, 9, 0));
    expect(rideKind(freeRide)).toBe("free-ride");
    expect(rideKindLabel(freeRide)).toBe("Free Ride");
    expect(rideTitle(freeRide)).toBe("Brew Bay");

    const unnamedFreeRide = makeFreeRide(null, localMs(2026, 12, 26, 9, 0));
    expect(unnamedFreeRide.routeId).toBeNull();
    expect(rideTitle(unnamedFreeRide)).toBe("Free Ride");

    // Without summary.kind, infer from the preset fields that are present.
    const inferredWorkout = makeActivity({ summary: { workoutName: "Threshold 2x20" } });
    expect(rideKind(inferredWorkout)).toBe("workout");
    const inferredRoute = makeActivity({
      workoutId: null,
      workoutName: null,
      routeId: "brew-bay",
      routeName: "Brew Bay",
      summary: {},
    });
    expect(rideKind(inferredRoute)).toBe("free-ride");
    expect(rideTitle(inferredRoute)).toBe("Brew Bay");

    const bare = makeActivity({ workoutId: null, workoutName: null, summary: {} });
    expect(rideKind(bare)).toBe("ride");
    expect(rideKindLabel(bare)).toBe("Ride");
    expect(rideTitle(bare)).toBe("Ride");
  });

  it("labels completion state honestly (completed / ended early / unknown)", () => {
    expect(rideCompletionLabel(makeActivity({ summary: { kind: "workout", completed: true } }))).toBe(
      "Completed",
    );
    expect(rideCompletionLabel(makeActivity({ summary: { kind: "workout", completed: false } }))).toBe(
      "Ended early · saved",
    );
    expect(rideCompletionLabel(makeActivity({ summary: { kind: "workout" } }))).toBe(EMPTY_VALUE);
  });

  it("distinguishes provenance: unavailable metrics are not shown as zeros", () => {
    expect(rideDistanceSource(makeActivity())).toBe("samples");
    expect(rideElevationSource(makeActivity())).toBe("none");
    expect(rideDistanceAvailable(makeActivity())).toBe(true);
    expect(rideElevationAvailable(makeActivity())).toBe(false);

    const noMetrics = makeActivity({
      summary: { kind: "workout", completed: false, distanceSource: "none", elevationSource: "none" },
    });
    const metrics = rideMetrics(noMetrics, "metric");
    expect(metrics.find((m) => m.key === "distance")).toMatchObject({ value: EMPTY_VALUE, empty: true });
    expect(metrics.find((m) => m.key === "elevation")).toMatchObject({ value: EMPTY_VALUE, empty: true });

    // Legacy rows without provenance keep showing their stored numeric value.
    const legacy = makeActivity({ summary: { kind: "workout", completed: true } });
    expect(rideDistanceAvailable(legacy)).toBe(true);
    expect(rideElevationAvailable(legacy)).toBe(true);
    expect(rideDistanceSource(legacy)).toBe("unknown");
    expect(rideMetrics(legacy, "metric").find((m) => m.key === "elevation")?.value).toBe("150 m");

    expect(provenanceLabel("route")).toBe("From route");
    expect(provenanceLabel("samples")).toBe("From ride telemetry");
    expect(provenanceLabel("none")).toBe("Not recorded");
    expect(provenanceLabel("unknown")).toBe(EMPTY_VALUE);
  });

  it("formats collapsed ride metrics for metric and imperial units without fake zeros", () => {
    const ride = makeActivity({
      durationS: 1800,
      distanceM: 12345,
      elevationGainM: 150,
      avgPowerW: 180,
      avgHrBpm: 141,
      avgCadenceRpm: 86,
      avgSpeedMps: 6.5,
      summary: { kind: "workout", completed: true, distanceSource: "samples", elevationSource: "route" },
    });
    expect(rideMetrics(ride, "metric")).toEqual([
      { key: "duration", label: "Time", value: "30:00", empty: false },
      { key: "distance", label: "Distance", value: "12.35 km", empty: false },
      { key: "elevation", label: "Elevation", value: "150 m", empty: false },
      { key: "power", label: "Avg power", value: "180 W", empty: false },
      { key: "hr", label: "Avg HR", value: "141 bpm", empty: false },
      { key: "cadence", label: "Avg cadence", value: "86 rpm", empty: false },
      { key: "speed", label: "Avg speed", value: "23.4 km/h", empty: false },
    ]);
    expect(rideMetrics(ride, "imperial").map((m) => m.value)).toEqual([
      "30:00",
      "7.67 mi",
      "492 ft",
      "180 W",
      "141 bpm",
      "86 rpm",
      "14.5 mph",
    ]);

    const sensorsMissing = makeActivity({
      durationS: 3661,
      avgPowerW: null,
      avgHrBpm: null,
      avgCadenceRpm: null,
      avgSpeedMps: null,
      summary: { kind: "free-ride", completed: true, distanceSource: "none", elevationSource: "none" },
    });
    const metrics = rideMetrics(sensorsMissing, "metric");
    expect(metrics.map((m) => m.value)).toEqual([
      "1:01:01",
      EMPTY_VALUE,
      EMPTY_VALUE,
      EMPTY_VALUE,
      EMPTY_VALUE,
      EMPTY_VALUE,
      EMPTY_VALUE,
    ]);
    expect(metrics.slice(1).every((m) => m.empty)).toBe(true);

    // A genuine zero power reading is real data, not a missing metric.
    const zeroPower = makeActivity({ avgPowerW: 0 });
    expect(rideMetrics(zeroPower, "metric").find((m) => m.key === "power")).toEqual({
      key: "power",
      label: "Avg power",
      value: "0 W",
      empty: false,
    });
  });

  it("builds expanded detail stats and provenance", () => {
    const ride = makeActivity({
      id: "00000000-0000-4000-8000-000000000123",
      startedAt: iso(localMs(2026, 12, 20, 7, 5)),
      endedAt: iso(localMs(2026, 12, 20, 7, 42)),
      durationS: 2220,
      distanceM: 16093.44,
      elevationGainM: 304.8,
      avgPowerW: 180.4,
      maxPowerW: 420.6,
      avgHrBpm: 141.2,
      maxHrBpm: 172.6,
      avgCadenceRpm: 85.6,
      maxCadenceRpm: 112.2,
      avgSpeedMps: 6.5,
      maxSpeedMps: 9.2,
      calories: 456.7,
      tssLoad: 72.26,
      summary: { kind: "workout", completed: true, distanceSource: "route", elevationSource: "route" },
    });
    const detail = rideDetail(ride, "imperial");
    expect(detail.stats.map((s) => [s.label, s.value])).toEqual([
      ["Avg power", "180 W"],
      ["Max power", "421 W"],
      ["Avg HR", "141 bpm"],
      ["Max HR", "173 bpm"],
      ["Avg cadence", "86 rpm"],
      ["Max cadence", "112 rpm"],
      ["Avg speed", "14.5 mph"],
      ["Max speed", "20.6 mph"],
      ["Calories", "457 kcal"],
      ["Training load", "72.3"],
    ]);
    expect(detail.stats.every((s) => !s.empty)).toBe(true);
    expect(detail.provenance).toEqual([
      { label: "Started", value: "Dec 20, 2026 · 07:05" },
      { label: "Finished", value: "Dec 20, 2026 · 07:42" },
      { label: "Completion", value: "Completed" },
      { label: "Source", value: "CafeRide" },
      { label: "Gear", value: "—" },
      { label: "Distance", value: "From route" },
      { label: "Elevation", value: "From route" },
      { label: "Saved", value: "On this device" },
      { label: "Activity ID", value: "00000000-0000-4000-8000-000000000123", mono: true },
    ]);

    const trimmed = makeFreeRide("Brew Bay", localMs(2026, 12, 26, 9, 0), {
      avgPowerW: null,
      maxPowerW: null,
      avgHrBpm: null,
      maxHrBpm: null,
      avgCadenceRpm: null,
      maxCadenceRpm: null,
      avgSpeedMps: null,
      maxSpeedMps: null,
      summary: {
        kind: "free-ride",
        completed: false,
        distanceSource: "route",
        elevationSource: "none",
      },
    });
    const trimmedDetail = rideDetail(trimmed, "metric");
    const byKey = new Map(trimmedDetail.stats.map((s) => [s.key, s]));
    expect(byKey.get("avgPower")).toMatchObject({ value: EMPTY_VALUE, empty: true });
    expect(byKey.get("maxSpeed")).toMatchObject({ value: EMPTY_VALUE, empty: true });
    expect(byKey.get("calories")).toMatchObject({ value: EMPTY_VALUE, empty: true });
    expect(byKey.get("tss")).toMatchObject({ value: EMPTY_VALUE, empty: true });
    expect(trimmedDetail.provenance.find((p) => p.label === "Completion")?.value).toBe(
      "Ended early · saved",
    );
    expect(trimmedDetail.provenance.find((p) => p.label === "Elevation")?.value).toBe(
      "Not recorded",
    );
  });
});

describe("ride provenance for synced / cloud-downloaded copies", () => {
  it("labels cloud cache copies and locally-synced rides without changing local-only rows", () => {
    const saved = (activity: ReturnType<typeof makeFreeRide>): string | undefined =>
      rideDetail(activity, "metric").provenance.find((p) => p.label === "Saved")?.value;

    expect(saved(makeFreeRide("Brew Bay", localMs(2026, 12, 20, 9, 0)))).toBe("On this device");
    expect(
      saved(makeFreeRide("Brew Bay", localMs(2026, 12, 20, 9, 0), { uploadState: "synced" })),
    ).toBe("On this device · synced to cloud");
    expect(
      saved(
        makeFreeRide("Brew Bay", localMs(2026, 12, 20, 9, 0), {
          uploadState: "synced",
          origin: "cloud",
          userId: "11111111-1111-4111-8111-111111111111",
        }),
      ),
    ).toBe("Synced from cloud");
    // Local pending/failed/local-only rows stay plain "On this device".
    for (const state of ["pending", "failed", "local"] as const) {
      expect(
        saved(makeFreeRide("Brew Bay", localMs(2026, 12, 20, 9, 0), { uploadState: state })),
      ).toBe("On this device");
    }
  });
});
