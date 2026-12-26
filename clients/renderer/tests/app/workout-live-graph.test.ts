import { describe, expect, it } from "vitest";
import {
  LIVE_CHART_GAP_MS,
  LIVE_CHART_WINDOW_MS,
  LiveChartHistory,
  axisTicks,
  buildLiveChartModel,
  buildTimeTicks,
  buildZoneColumns,
  buildZoneStrokeRuns,
  computeAxisRange,
  hrAxisRange,
  hrTicks,
  mapSeries,
  powerAxisRange,
  powerTicks,
  readingsFromSamples,
  summarizeLiveChart,
  thinPoints,
  type ChartRect,
} from "../../src/app/workout-live-chart";

const PLOT: ChartRect = { left: 10, top: 20, width: 100, height: 100 };

function sample(metric: number, value: number) {
  return { metric, value };
}

describe("live chart sample ingestion", () => {
  it("extracts the latest power and heart-rate readings and ignores other metrics", () => {
    // METRIC_POWER=0, HEART_RATE=1, CADENCE=2, SPEED=3, DISTANCE=4
    const reading = readingsFromSamples([
      sample(2, 90),
      sample(0, 180),
      sample(3, 8.5),
      sample(0, 205),
      sample(1, 142),
    ]);
    expect(reading).toEqual({ powerW: 205, heartRateBpm: 142 });
  });

  it("returns nulls when power/HR samples are absent", () => {
    expect(readingsFromSamples([sample(2, 90), sample(4, 1200)])).toEqual({
      powerW: null,
      heartRateBpm: null,
    });
    expect(readingsFromSamples([])).toEqual({ powerW: null, heartRateBpm: null });
  });

  it("ingests batches with power only, HR only, or both", () => {
    const history = new LiveChartHistory(60_000, 4_000);
    history.ingestSamples(1000, [sample(0, 200)]);
    history.ingestSamples(1500, [sample(1, 140)]);
    history.ingestSamples(2000, [sample(0, 210), sample(1, 145)]);
    history.ingestSamples(2500, [sample(2, 88)]); // cadence only: ignored
    expect(history.powerCount).toBe(2);
    expect(history.hrCount).toBe(2);
    expect(history.lastSampleMs).toBe(2000);
  });

  it("ignores non-finite values, rejects bogus HR, clamps negative power to 0", () => {
    const history = new LiveChartHistory();
    history.ingest(1000, { powerW: Number.NaN, heartRateBpm: null });
    history.ingest(1000, { powerW: null, heartRateBpm: 0 });
    history.ingest(1000, { powerW: null, heartRateBpm: 5 });
    history.ingest(1000, { powerW: null, heartRateBpm: 400 });
    expect(history.powerCount).toBe(0);
    expect(history.hrCount).toBe(0);
    expect(history.lastSampleMs).toBeNull();
    history.ingest(1000, { powerW: -20, heartRateBpm: 135 });
    history.ingest(Infinity, { powerW: 200, heartRateBpm: 140 });
    expect(history.powerCount).toBe(1);
    expect(history.hrCount).toBe(1);
    expect(history.lastSampleMs).toBe(1000);
  });

  it("keeps timestamps monotonic when the clock jitters backwards", () => {
    const history = new LiveChartHistory();
    history.ingest(2000, { powerW: 150, heartRateBpm: null });
    history.ingest(1900, { powerW: 160, heartRateBpm: null });
    const points = history.snapshot(2000).power;
    expect(points.map((p) => p.t)).toEqual([2000, 2000]);
  });
});

describe("live chart rolling window and history lifecycle", () => {
  it("prunes points older than the rolling window on ingest", () => {
    const history = new LiveChartHistory(10_000, 4_000);
    history.ingest(0, { powerW: 100, heartRateBpm: 120 });
    history.ingest(5_000, { powerW: 120, heartRateBpm: 130 });
    expect(history.powerCount).toBe(2);
    history.ingest(11_000, { powerW: 140, heartRateBpm: 140 });
    // cutoff = 1000 → t=0 dropped, t=5000 and t=11000 kept
    expect(history.snapshot(11_000).power.map((p) => p.t)).toEqual([5000, 11000]);
    expect(history.hrCount).toBe(2);
    history.prune(15_500); // cutoff = 5500 → t=5000 dropped
    expect(history.snapshot(15_500).power.map((p) => p.t)).toEqual([11000]);
  });

  it("slices the snapshot to the view window even before pruning", () => {
    const history = new LiveChartHistory(10_000, 4_000);
    history.ingest(1_000, { powerW: 100, heartRateBpm: 110 });
    history.ingest(4_000, { powerW: 150, heartRateBpm: 120 });
    history.ingest(9_000, { powerW: 200, heartRateBpm: 130 });
    history.ingest(12_000, { powerW: 250, heartRateBpm: 140 });
    // viewEnd 12_000, window 10_000 → domain [2000, 12000]; t=1000 excluded
    const snap = history.snapshot(12_000);
    expect(snap.domain).toEqual({ fromMs: 2000, toMs: 12000 });
    expect(snap.power.map((p) => p.v)).toEqual([150, 200, 250]);
    expect(snap.hr.map((p) => p.v)).toEqual([120, 130, 140]);
  });

  it("uses a 3 minute default window", () => {
    const history = new LiveChartHistory();
    expect(history.window).toBe(LIVE_CHART_WINDOW_MS);
    expect(history.window).toBe(180_000);
    expect(history.gap).toBe(LIVE_CHART_GAP_MS);
  });

  it("reset clears both series and the newest-sample clock", () => {
    const history = new LiveChartHistory();
    history.ingest(1000, { powerW: 180, heartRateBpm: 140 });
    history.ingest(2000, { powerW: 190, heartRateBpm: 145 });
    history.reset();
    expect(history.powerCount).toBe(0);
    expect(history.hrCount).toBe(0);
    expect(history.lastSampleMs).toBeNull();
    const snap = history.snapshot(5000);
    expect(snap.power).toEqual([]);
    expect(snap.hr).toEqual([]);
  });

  it("shift moves history forward so a resume continues seamlessly", () => {
    const history = new LiveChartHistory(60_000, 4_000);
    history.ingest(5_000, { powerW: 180, heartRateBpm: 140 });
    history.shift(60_000); // 60 s pause collapsed
    expect(history.lastSampleMs).toBe(65_000);
    expect(history.snapshot(65_000).power[0].t).toBe(65_000);
    history.ingest(65_100, { powerW: 185, heartRateBpm: 142 });
    const snap = history.snapshot(65_100);
    expect(snap.power.map((p) => p.t)).toEqual([65_000, 65_100]);
    history.shift(0);
    history.shift(Number.NaN);
    expect(history.lastSampleMs).toBe(65_100);
  });
});

describe("live chart axis scaling", () => {
  it("returns null without finite data", () => {
    expect(powerAxisRange([])).toBeNull();
    expect(hrAxisRange([])).toBeNull();
    expect(powerAxisRange([Number.NaN, Number.POSITIVE_INFINITY])).toBeNull();
    expect(computeAxisRange([], { minSpan: 10, ladder: [1, 2, 5] })).toBeNull();
  });

  it("auto-scales power with padding for wide ranges", () => {
    const range = powerAxisRange([100, 300])!;
    expect(range.min).toBeCloseTo(80, 5);
    expect(range.max).toBeCloseTo(320, 5);
  });

  it("keeps a minimum span for narrow power ranges and never drops below 0 W", () => {
    // Narrow span 40 W < 100 W minimum: centred 100 W span instead of padding.
    const narrow = powerAxisRange([180, 200, 220])!;
    expect(narrow.min).toBeCloseTo(150, 5);
    expect(narrow.max).toBeCloseTo(250, 5);
    expect(narrow.max - narrow.min).toBeCloseTo(100, 5);

    // Padding would go below 0 W: the range is lifted to the 0 W floor.
    const low = powerAxisRange([10, 200])!;
    expect(low.min).toBe(0);
    expect(low.max).toBeCloseTo(228, 5);
    expect(low.max - low.min).toBeGreaterThanOrEqual(100);

    const lowFlat = powerAxisRange([0, 10])!;
    expect(lowFlat.min).toBe(0);
    expect(lowFlat.max).toBeCloseTo(100, 5);
  });

  it("keeps a minimum span for flat power and flat heart rate", () => {
    const power = powerAxisRange([200, 200, 200])!;
    expect(power.max - power.min).toBeCloseTo(100, 5);
    expect((power.min + power.max) / 2).toBeCloseTo(200, 5);

    const flatZero = powerAxisRange([0, 0])!;
    expect(flatZero.min).toBe(0);
    expect(flatZero.max).toBe(100);

    const hr = hrAxisRange([140, 140])!;
    expect(hr.max - hr.min).toBeCloseTo(40, 5);
    expect((hr.min + hr.max) / 2).toBeCloseTo(140, 5);
  });

  it("pads heart-rate ranges without a zero floor", () => {
    const hr = hrAxisRange([90, 170])!;
    expect(hr.min).toBeCloseTo(82, 5); // 90 - 10% of 80
    expect(hr.max).toBeCloseTo(178, 5);
    expect(hr.min).toBeGreaterThan(0);
  });

  it("produces readable tick values inside the axis range", () => {
    const pRange = powerAxisRange([0, 300])!;
    expect(powerTicks(pRange)).toEqual([0, 100, 200, 300]);
    const flatTicks = powerTicks(powerAxisRange([200])!);
    expect(flatTicks[0]).toBeGreaterThanOrEqual(150);
    expect(flatTicks[flatTicks.length - 1]).toBeLessThanOrEqual(250);
    const hRange = hrAxisRange([120, 160])!;
    const ticks = hrTicks(hRange);
    expect(ticks.length).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < ticks.length; i++) {
      expect(ticks[i]).toBeGreaterThanOrEqual(hRange.min - 1e-9);
      expect(ticks[i]).toBeLessThanOrEqual(hRange.max + 1e-9);
      if (i > 0) expect(ticks[i]).toBeGreaterThan(ticks[i - 1]);
    }
    expect(axisTicks(null, [1, 2, 5])).toEqual([]);
  });
});

describe("live chart point mapping and series alignment", () => {
  it("maps values into plot coordinates on the shared time domain", () => {
    const mapped = mapSeries(
      [
        { t: 0, v: 0 },
        { t: 5000, v: 100 },
        { t: 10000, v: 200 },
      ],
      { fromMs: 0, toMs: 10000 },
      { min: 0, max: 200 },
      PLOT,
      6000,
    );
    expect(mapped[0]).toMatchObject({ x: 10, y: 120, gap: true });
    expect(mapped[1]).toMatchObject({ x: 60, y: 70, gap: false });
    expect(mapped[2]).toMatchObject({ x: 110, y: 20, gap: false });
  });

  it("clamps out-of-range values to the plot box and drops points outside the window", () => {
    const mapped = mapSeries(
      [
        { t: -100, v: 50 }, // before domain
        { t: 0, v: -50 }, // below range
        { t: 5000, v: 900 }, // above range
        { t: 20000, v: 100 }, // after domain
      ],
      { fromMs: 0, toMs: 10000 },
      { min: 0, max: 200 },
      PLOT,
      4000,
    );
    expect(mapped).toHaveLength(2);
    expect(mapped[0]).toMatchObject({ x: 10, y: 120 });
    expect(mapped[1]).toMatchObject({ x: 60, y: 20 });
  });

  it("flags a new segment when a series goes silent past the gap threshold", () => {
    const mapped = mapSeries(
      [
        { t: 0, v: 100 },
        { t: 1000, v: 110 },
        { t: 2000, v: 120 },
        { t: 9000, v: 130 },
        { t: 10000, v: 140 },
      ],
      { fromMs: 0, toMs: 10000 },
      { min: 0, max: 200 },
      PLOT,
      4000,
    );
    expect(mapped.map((p) => p.gap)).toEqual([true, false, false, true, false]);
  });

  it("breaks the heart-rate line across HR gaps while power stays continuous", () => {
    const history = new LiveChartHistory(180_000, 4000);
    const ingest = (t: number, powerW: number | null, hr: number | null) =>
      history.ingest(t, { powerW, heartRateBpm: hr });
    ingest(0, 180, 120);
    ingest(1000, 185, 122);
    ingest(2000, 190, 125);
    // HR sensor drops out: only power arrives for 10 s.
    for (let t = 3000; t <= 12000; t += 1000) ingest(t, 200 + t / 1000, null);
    // HR returns.
    ingest(13000, 215, 132);
    ingest(14000, 220, 135);

    const model = buildLiveChartModel(history, { viewEndMs: 14000, plot: PLOT });
    expect(model.hasPower).toBe(true);
    expect(model.hasHr).toBe(true);
    expect(model.power.points.every((p, i) => i === 0 || !p.gap)).toBe(true);
    const hrGapIndexes = model.hr.points
      .map((p, i) => (p.gap ? i : -1))
      .filter((i) => i >= 0);
    expect(hrGapIndexes).toEqual([0, 3]); // break before the HR reading at t=13000
    expect(model.hr.points.map((p) => p.t)).toEqual([0, 1000, 2000, 13000, 14000]);
    expect(model.hr.points.map((p) => p.gap)).toEqual([true, false, false, true, false]);
    // While HR is missing, the power series keeps its own current value.
    const midGap = buildLiveChartModel(history, { viewEndMs: 9000, plot: PLOT });
    expect(midGap.power.current).toBe(209);
    expect(midGap.hr.current).toBeNull();
  });

  it("drops a series' current value once its samples go stale, without faking data", () => {
    const history = new LiveChartHistory(180_000, 4000);
    history.ingest(1000, { powerW: 200, heartRateBpm: 140 });
    history.ingest(2000, { powerW: 190, heartRateBpm: null });
    history.ingest(10_000, { powerW: 210, heartRateBpm: null });
    // At viewEnd 10 000 the last HR sample (t=1000) is 9 s old > 4 s gap,
    // while power is fresh at t=10 000.
    const stale = buildLiveChartModel(history, { viewEndMs: 10000, plot: PLOT });
    expect(stale.power.current).toBe(210);
    expect(stale.hr.current).toBeNull();
    const summary = summarizeLiveChart(stale);
    expect(summary.powerText).toBe("210");
    expect(summary.hrText).toBe("--");
    expect(summary.status).toBe("active");
    expect(summary.powerZone).toBe(3); // 210 W at the default 200 W FTP → threshold
    expect(summary.hrZone).toBeNull();
    expect(summary.ariaLabel).toContain("heart rate unavailable");
  });

  it("supports power-only histories (missing HR) gracefully", () => {
    const history = new LiveChartHistory(180_000, 4000);
    history.ingest(1000, { powerW: 150, heartRateBpm: null });
    history.ingest(2000, { powerW: 170, heartRateBpm: null });
    const model = buildLiveChartModel(history, { viewEndMs: 2000, plot: PLOT });
    expect(model.hasData).toBe(true);
    expect(model.hasPower).toBe(true);
    expect(model.hasHr).toBe(false);
    expect(model.hr.range).toBeNull();
    expect(model.hr.points).toEqual([]);
    expect(model.hr.ticks).toEqual([]);
    expect(model.power.points).toHaveLength(2);
    expect(model.power.current).toBe(170);
    expect(model.hr.current).toBeNull();
    const summary = summarizeLiveChart(model);
    expect(summary.powerText).toBe("170");
    expect(summary.hrText).toBe("--");
    expect(summary.status).toBe("active");
    expect(summary.hrZone).toBeNull();
    expect(summary.ariaLabel).toContain("no heart-rate data in window");
    expect(summary.ariaLabel).not.toContain("live");
  });

  it("reports an empty model and idle summary when no samples exist", () => {
    const history = new LiveChartHistory();
    const model = buildLiveChartModel(history, { viewEndMs: 50_000, plot: PLOT });
    expect(model.hasData).toBe(false);
    expect(model.hasPower).toBe(false);
    expect(model.hasHr).toBe(false);
    expect(model.power.current).toBeNull();
    expect(model.power.range).toBeNull();
    expect(model.power.points).toEqual([]);
    expect(model.domain).toEqual({ fromMs: 50_000 - LIVE_CHART_WINDOW_MS, toMs: 50_000 });
    const summary = summarizeLiveChart(model);
    expect(summary).toMatchObject({
      powerText: "--",
      hrText: "--",
      powerZone: null,
      hrZone: null,
      status: "empty",
    });
    expect(summary.ariaLabel).toContain("no samples yet");
    expect(summary.ariaLabel).not.toContain("live");
  });

  it("aligns power and HR on a shared time axis and exposes current values + peaks", () => {
    const history = new LiveChartHistory(180_000, 4000);
    const ingestBoth = (t: number, powerW: number, hr: number) =>
      history.ingest(t, { powerW, heartRateBpm: hr });
    ingestBoth(1000, 180, 120);
    ingestBoth(2000, 240, 150);
    ingestBoth(3000, 200, 140);
    const model = buildLiveChartModel(history, { viewEndMs: 3000, plot: PLOT });
    expect(model.power.range).not.toBeNull();
    expect(model.hr.range).not.toBeNull();
    // Same timestamp → same x coordinate despite different Y axes.
    expect(model.power.points.map((p) => p.t)).toEqual([1000, 2000, 3000]);
    expect(model.hr.points.map((p) => p.t)).toEqual([1000, 2000, 3000]);
    for (let i = 0; i < 3; i++) {
      expect(model.power.points[i].x).toBeCloseTo(model.hr.points[i].x, 6);
    }
    // Higher power at the peak → smaller y (higher on screen).
    expect(model.power.points[1].y).toBeLessThan(model.power.points[0].y);
    expect(model.power.current).toBe(200);
    expect(model.hr.current).toBe(140);
    expect(model.power.peak).toBe(240);
    expect(model.hr.peak).toBe(150);
    expect(model.power.latestT).toBe(3000);
    expect(model.hr.latestT).toBe(3000);

    const active = summarizeLiveChart(model);
    expect(active).toMatchObject({
      powerText: "200",
      hrText: "140",
      powerZone: 3, // 200 W at default 200 W FTP = 100 % → Threshold
      hrZone: 2, // 140 bpm → Tempo
      status: "active",
    });
    expect(active.ariaLabel).toContain("power 200 watts, Threshold zone");
    expect(active.ariaLabel).toContain("heart rate 140 bpm, Tempo zone");
    expect(active.ariaLabel).toContain("window peak power 240 watts");
    expect(active.ariaLabel).toContain("window peak heart rate 150 bpm");
    expect(active.ariaLabel).toContain("last 3:00");
    expect(active.ariaLabel).not.toContain("live");

    // Zones follow the rider's FTP preference: 200 W at FTP 300 = 67 % FTP.
    const withFtp = summarizeLiveChart(model, { ftpW: 300 });
    expect(withFtp.powerZone).toBe(1);
    expect(withFtp.hrZone).toBe(2);
    expect(withFtp.ariaLabel).toContain("power 200 watts, Endurance zone");
    expect(withFtp.ariaLabel).toContain("heart rate 140 bpm, Tempo zone");

    const paused = summarizeLiveChart(model, { paused: true });
    expect(paused.status).toBe("paused");
    expect(paused.ariaLabel).toContain("paused, chart frozen");
    expect(paused.ariaLabel).not.toContain("live");
  });

  it("freezes on the last sample while paused and shifts the window with the data", () => {
    const history = new LiveChartHistory(10_000, 4000);
    history.ingest(1000, { powerW: 150, heartRateBpm: 120 });
    history.ingest(2000, { powerW: 170, heartRateBpm: 125 });
    // Paused: view end stays on the newest sample (2000) no matter how much
    // wall-clock time passes (e.g. 30 s later the history has not slid away).
    const paused = buildLiveChartModel(history, { viewEndMs: 2000, plot: PLOT });
    expect(paused.domain).toEqual({ fromMs: -8000, toMs: 2000 });
    expect(paused.power.current).toBe(170);
    expect(paused.power.points.map((p) => p.t)).toEqual([1000, 2000]);
    expect(paused.power.points[1].x).toBe(PLOT.left + PLOT.width);
    // Resume shifted the history forward, so the next sample lands right at
    // the live edge of the window instead of jumping past it.
    history.shift(30_000);
    history.ingest(32_100, { powerW: 185, heartRateBpm: 130 });
    const resumed = buildLiveChartModel(history, { viewEndMs: 32_100, plot: PLOT });
    expect(resumed.domain).toEqual({ fromMs: 22_100, toMs: 32_100 });
    expect(resumed.power.points.map((p) => p.t)).toEqual([31_000, 32_000, 32_100]);
    expect(resumed.power.current).toBe(185);
    expect(resumed.hr.current).toBe(130);
  });

  it("thins dense series to the draw budget while keeping the newest point", () => {
    const points = Array.from({ length: 2000 }, (_, i) => ({ t: i * 100, v: i }));
    const thin = thinPoints(points, 500);
    expect(thin.length).toBeLessThanOrEqual(501);
    expect(thin[0]).toBe(points[0]);
    expect(thin[thin.length - 1]).toBe(points[1999]);
    expect(thinPoints(points.slice(0, 3), 500)).toEqual(points.slice(0, 3));
    expect(thinPoints([], 500)).toEqual([]);
  });

  it("caps mapped points via the model draw budget option", () => {
    const history = new LiveChartHistory(180_000, 4000);
    for (let i = 0; i < 200; i++) history.ingest(i * 100, { powerW: 100 + i, heartRateBpm: 120 });
    const model = buildLiveChartModel(history, { viewEndMs: 19_900, plot: PLOT, maxPoints: 40 });
    expect(model.power.points.length).toBeLessThanOrEqual(41);
    expect(model.power.points[model.power.points.length - 1].t).toBe(19_900);
    expect(model.hr.points.length).toBeLessThanOrEqual(41);
  });
});

describe("live chart time ticks", () => {
  it("labels the rolling window from oldest to now", () => {
    const ticks = buildTimeTicks({ fromMs: 0, toMs: 180_000 }, PLOT, 4);
    expect(ticks.map((t) => t.label)).toEqual(["−3:00", "−2:15", "−1:30", "−0:45", "now"]);
    expect(ticks.map((t) => t.secondsFromEnd)).toEqual([180, 135, 90, 45, 0]);
    expect(ticks[0].x).toBe(PLOT.left);
    expect(ticks[ticks.length - 1].x).toBe(PLOT.left + PLOT.width);
    expect(ticks[2].x).toBe(PLOT.left + PLOT.width / 2);
  });

  it("emits ticks as part of the chart model on the same domain", () => {
    const history = new LiveChartHistory(180_000, 4000);
    history.ingest(1000, { powerW: 100, heartRateBpm: null });
    const model = buildLiveChartModel(history, { viewEndMs: 10_000, plot: PLOT });
    expect(model.timeTicks).toHaveLength(5);
    expect(model.timeTicks[model.timeTicks.length - 1].label).toBe("now");
    expect(model.timeTicks[model.timeTicks.length - 1].secondsFromEnd).toBe(0);
  });

  it("supports sparse time markers (oldest / middle / now) for the simplified graph", () => {
    const history = new LiveChartHistory(180_000, 4000);
    history.ingest(1000, { powerW: 100, heartRateBpm: null });
    const model = buildLiveChartModel(history, {
      viewEndMs: 10_000,
      plot: PLOT,
      timeDivisions: 2,
    });
    expect(model.timeTicks.map((t) => t.label)).toEqual(["−3:00", "−1:30", "now"]);
  });
});

describe("zone-coloured volumes and strokes", () => {
  // Zone lookup by value: <100 → 0, <150 → 1, otherwise 2.
  const zoneOf = (v: number): number => (v < 100 ? 0 : v < 150 ? 1 : 2);
  const domain = { fromMs: 0, toMs: 3000 };
  const range = { min: 0, max: 200 };
  const plot: ChartRect = { left: 0, top: 0, width: 300, height: 100 };
  const mapped = mapSeries(
    [
      { t: 0, v: 40 },
      { t: 1000, v: 90 },
      { t: 2000, v: 120 },
      { t: 3000, v: 190 },
    ],
    domain,
    range,
    plot,
    4000,
  );

  it("builds one column per slice, colored by the slice's average-value zone", () => {
    const columns = buildZoneColumns(mapped, 100, zoneOf);
    expect(columns).toHaveLength(3);
    const expected = [
      { x: 0, y: 55, width: 100, height: 45, zone: 0 }, // avg 65 → recovery
      { x: 100, y: 40, width: 100, height: 60, zone: 1 }, // avg 105 → endurance
      { x: 200, y: 5, width: 100, height: 95, zone: 2 }, // avg 155 → tempo
    ];
    columns.forEach((col, i) => {
      expect(col.zone).toBe(expected[i].zone);
      expect(col.x).toBeCloseTo(expected[i].x, 6);
      expect(col.y).toBeCloseTo(expected[i].y, 6);
      expect(col.width).toBeCloseTo(expected[i].width, 6);
      expect(col.height).toBeCloseTo(expected[i].height, 6);
    });
  });

  it("breaks volume columns at sensor gaps and tolerates single points", () => {
    const gapped = mapSeries(
      [
        { t: 0, v: 40 },
        { t: 1000, v: 90 },
        { t: 2000, v: 120 },
        { t: 3000, v: 190 },
      ],
      domain,
      range,
      plot,
      500, // every slice is a gap
    );
    const columns = buildZoneColumns(gapped, 100, zoneOf);
    expect(gapped.map((p) => p.gap)).toEqual([true, true, true, true]);
    expect(columns).toEqual([]);
    expect(buildZoneColumns(mapped.slice(0, 1), 100, zoneOf)).toEqual([]);
    expect(buildZoneColumns([], 100, zoneOf)).toEqual([]);
  });

  it("merges adjacent slices in the same zone into one stroke run per zone change", () => {
    const runs = buildZoneStrokeRuns(mapped, zoneOf);
    expect(runs).toEqual([
      { zone: 0, from: 0, to: 1 },
      { zone: 1, from: 1, to: 2 },
      { zone: 2, from: 2, to: 3 },
    ]);
  });

  it("keeps a single run across consecutive same-zone slices and breaks runs at gaps", () => {
    const flat = mapSeries(
      [
        { t: 0, v: 20 },
        { t: 1000, v: 30 },
        { t: 2000, v: 40 },
        { t: 3000, v: 50 },
      ],
      domain,
      range,
      plot,
      4000,
    );
    expect(buildZoneStrokeRuns(flat, zoneOf)).toEqual([{ zone: 0, from: 0, to: 3 }]);

    const gappedDomain = { fromMs: 0, toMs: 6000 };
    const withGap = mapSeries(
      [
        { t: 0, v: 20 },
        { t: 1000, v: 30 },
        { t: 5000, v: 40 }, // 4 s silence → gap
        { t: 6000, v: 50 },
      ],
      gappedDomain,
      range,
      plot,
      2000,
    );
    expect(withGap.map((p) => p.gap)).toEqual([true, false, true, false]);
    expect(buildZoneStrokeRuns(withGap, zoneOf)).toEqual([
      { zone: 0, from: 0, to: 1 },
      { zone: 0, from: 2, to: 3 },
    ]);
    expect(buildZoneStrokeRuns(mapped.slice(0, 1), zoneOf)).toEqual([]);
    expect(buildZoneStrokeRuns([], zoneOf)).toEqual([]);
  });

  it("colors power and heart-rate slices independently by their own zone rules", () => {
    const history = new LiveChartHistory(180_000, 4000);
    history.ingest(1000, { powerW: 100, heartRateBpm: 120 }); // power 50 % FTP, HR recovery
    history.ingest(2000, { powerW: 240, heartRateBpm: 168 }); // power 120 % FTP, HR threshold
    const model = buildLiveChartModel(history, { viewEndMs: 2000, plot: PLOT });
    const powerCols = buildZoneColumns(
      model.power.points,
      PLOT.top + PLOT.height,
      (v) => (v / 200 <= 0.55 ? 0 : v / 200 <= 1.05 ? 3 : 4),
    );
    const hrCols = buildZoneColumns(model.hr.points, PLOT.top + PLOT.height, (v) =>
      v <= 115 ? 0 : v <= 135 ? 1 : v <= 153 ? 2 : v <= 170 ? 3 : 4,
    );
    expect(powerCols).toHaveLength(1);
    expect(hrCols).toHaveLength(1);
    // Average slice values: power (100+240)/2 = 170 W → tempo/steady band;
    // HR (120+168)/2 = 144 bpm → tempo zone. Both columns span the same x.
    expect(powerCols[0].x).toBe(hrCols[0].x);
    expect(powerCols[0].width).toBeCloseTo(hrCols[0].width, 6);
    expect(powerCols[0].height).toBeGreaterThan(0);
    expect(hrCols[0].height).toBeGreaterThan(0);
  });
});
