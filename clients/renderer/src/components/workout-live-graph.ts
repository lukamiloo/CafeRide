// Live Power × Heart Rate chart for the No-nonsense workout cockpit. Thin
// DOM/canvas shell around the pure helpers in app/workout-live-chart.ts and
// app/workout-zones.ts: Power renders as translucent zone-coloured volumes
// (by % of FTP) with a crisp top edge, while Heart Rate is one bold continuous
// magenta line with a dark casing (no fill, own colour family) so the two
// series stay obviously distinct where they overlap. There is no animation
// loop and no "live" tag — it
// redraws only when samples/state arrive or the layout changes, keeps a
// high-DPI bitmap sized to the laid-out box, and stops redrawing while hidden
// or paused (the history is frozen by the owning view while paused).
import {
  buildLiveChartModel,
  buildZoneColumns,
  buildZoneStrokeRuns,
  summarizeLiveChart,
  type AxisRange,
  type ChartRect,
  type LiveChartHistory,
  type LiveChartModel,
  type LiveChartSeries,
  type MappedChartPoint,
  type ZoneColumn,
  type ZoneStrokeRun,
} from "../app/workout-live-chart";
import { formatClock } from "../app/format";
import {
  DEFAULT_FTP_W,
  EFFORT_ZONES,
  HR_LINE_COLOR,
  powerZoneIndex,
  zoneColor,
  zoneFor,
} from "../app/workout-zones";

const AXIS_FONT =
  "600 9px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace";
const LABEL_FONT =
  "700 9px -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
const EMPTY_FONT =
  "600 10px ui-monospace, 'SFMono-Regular', Menlo, Consolas, monospace";
const MAX_DPR = 2;

function valueToY(value: number, range: AxisRange, plot: ChartRect): number {
  const span = Math.max(1e-6, range.max - range.min);
  const norm = Math.max(0, Math.min(1, (value - range.min) / span));
  return plot.top + (1 - norm) * plot.height;
}

export class WorkoutLiveGraph {
  readonly el: HTMLElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private readonly powerNowEl: HTMLElement;
  private readonly hrNowEl: HTMLElement;
  private readonly powerItemEl: HTMLElement;
  private readonly hrItemEl: HTMLElement;
  private readonly pausedEl: HTMLElement;
  private readonly resizeObserver: ResizeObserver | null = null;
  private visible = true;
  private paused = false;
  private ftpW: number;

  private readonly onVisibilityChange = (): void => {
    if (!document.hidden) this.render(performance.now());
  };

  constructor(
    private readonly history: LiveChartHistory,
    ftpW: number = DEFAULT_FTP_W,
  ) {
    this.ftpW = ftpW;
    this.el = document.createElement("section");
    this.el.className = "wp-graph-card";
    this.el.id = "wp-graph-card";
    this.el.setAttribute("aria-label", "Power and heart rate graph");
    this.el.innerHTML = `
      <div class="wp-graph-head">
        <h3 class="wp-graph-title">Power × Heart rate</h3>
        <div class="wp-graph-legend">
          <span class="wp-legend-item power" id="wp-graph-power-item"><i class="wp-legend-swatch" aria-hidden="true"></i>Power <b id="wp-graph-power-now">--</b><em>W</em></span>
          <span class="wp-legend-item hr" id="wp-graph-hr-item"><i class="wp-legend-swatch" aria-hidden="true"></i>Heart rate <b id="wp-graph-hr-now">--</b><em>bpm</em></span>
        </div>
      </div>
      <div class="wp-graph-canvas-wrap">
        <canvas id="wp-live-graph" class="wp-live-graph" width="960" height="160" role="img"
          aria-label="Power and heart rate chart: no samples yet."></canvas>
        <span class="wp-graph-paused" id="wp-graph-paused" hidden>Paused · graph frozen</span>
      </div>
      <div class="wp-graph-foot">
        <div class="wp-zone-legend" id="wp-zone-legend" aria-label="Effort zones: power by percent of FTP, heart rate by bpm"></div>
        <span class="wp-graph-window" id="wp-graph-window"></span>
      </div>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.canvas = q<HTMLCanvasElement>("#wp-live-graph");
    this.ctx = this.canvas.getContext("2d");
    this.powerNowEl = q("#wp-graph-power-now");
    this.hrNowEl = q("#wp-graph-hr-now");
    this.powerItemEl = q("#wp-graph-power-item");
    this.hrItemEl = q("#wp-graph-hr-item");
    this.pausedEl = q("#wp-graph-paused");

    // Compact zone legend: the five-colour ramp explains the filled power
    // volumes; heart rate is the separate magenta line in the header legend.
    const zoneLegendEl = q("#wp-zone-legend");
    const zoneCaption = document.createElement("span");
    zoneCaption.className = "wp-zone-legend-label";
    zoneCaption.textContent = "Power zones";
    zoneLegendEl.appendChild(zoneCaption);
    for (const zone of EFFORT_ZONES) {
      const chip = document.createElement("span");
      chip.className = "wp-zone-chip";
      chip.dataset.zone = zone.id;
      const dot = document.createElement("i");
      dot.style.background = zone.color;
      dot.setAttribute("aria-hidden", "true");
      chip.append(dot, document.createTextNode(zone.label));
      zoneLegendEl.appendChild(chip);
    }
    q("#wp-graph-window").textContent = `Power volumes % FTP · HR line bpm · last ${formatClock(
      this.history.window / 1000,
    )}`;

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.render(performance.now()));
      this.resizeObserver.observe(this.canvas);
    }
    document.addEventListener("visibilitychange", this.onVisibilityChange);
  }

  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    if (visible) this.render(performance.now());
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.el.classList.toggle("paused", paused);
    this.pausedEl.hidden = !paused;
  }

  // Rider FTP preference (Bike Locker → Rider); power zones recolor around it.
  setFtpW(ftpW: number): void {
    if (this.ftpW === ftpW) return;
    this.ftpW = ftpW;
  }

  // Redraw from the current history. Safe to call at sample cadence: hidden
  // panels, background tabs and zero-size layouts bail out before any work.
  render(nowMs: number = performance.now()): void {
    if (!this.visible || document.hidden) return;
    const canvas = this.canvas;
    const ctx = this.ctx;
    if (!ctx) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;

    // Size the backing store to the laid-out CSS box at device resolution;
    // only touch canvas.width/height when the box actually changed.
    const dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const backingW = Math.max(1, Math.round(rect.width * dpr));
    const backingH = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== backingW) canvas.width = backingW;
    if (canvas.height !== backingH) canvas.height = backingH;

    const rootFont =
      parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const uiScale = rootFont / 16;
    const w = rect.width / uiScale;
    const h = rect.height / uiScale;
    ctx.setTransform(backingW / w, 0, 0, backingH / h, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const plot: ChartRect = {
      left: 32,
      top: 16,
      width: Math.max(10, w - 32 - 38),
      height: Math.max(10, h - 16 - 20),
    };
    // Running: the window ends "now" so old effort scrolls left. Paused: the
    // right edge freezes on the last sample so history stays put.
    const viewEndMs = this.paused ? (this.history.lastSampleMs ?? nowMs) : nowMs;
    const model = buildLiveChartModel(this.history, {
      viewEndMs,
      plot,
      timeDivisions: 2, // sparse −3:00 / −1:30 / now markers
    });
    const summary = summarizeLiveChart(model, { paused: this.paused, ftpW: this.ftpW });

    this.powerNowEl.textContent = summary.powerText;
    this.hrNowEl.textContent = summary.hrText;
    this.powerItemEl.classList.toggle("missing", model.power.current === null);
    this.hrItemEl.classList.toggle("missing", model.hr.current === null);
    // Power's legend value follows its live effort zone; Heart rate keeps its
    // own magenta series colour regardless of bpm zone.
    if (summary.powerZone !== null) {
      this.powerItemEl.style.setProperty("--zone-color", zoneColor(summary.powerZone));
    } else {
      this.powerItemEl.style.removeProperty("--zone-color");
    }
    this.el.classList.toggle("no-hr", !model.hasHr);
    this.canvas.setAttribute("aria-label", summary.ariaLabel);
    this.pausedEl.hidden = !this.paused;

    this.draw(ctx, model, plot);
  }

  dispose(): void {
    this.resizeObserver?.disconnect();
    document.removeEventListener("visibilitychange", this.onVisibilityChange);
  }

  // ---- Canvas rendering ------------------------------------------------------

  private draw(ctx: CanvasRenderingContext2D, model: LiveChartModel, plot: ChartRect): void {
    const { power, hr, timeTicks } = model;
    const plotBottom = plot.top + plot.height;
    const plotRight = plot.left + plot.width;

    if (!model.hasData) {
      ctx.save();
      ctx.font = EMPTY_FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "rgba(140, 150, 173, 0.8)";
      ctx.fillText(
        "Waiting for power & heart-rate samples…",
        plot.left + plot.width / 2,
        plot.top + plot.height / 2,
      );
      ctx.restore();
      return;
    }

    // Subtle plotting surface.
    const bg = ctx.createLinearGradient(0, plot.top, 0, plotBottom);
    bg.addColorStop(0, "rgba(16, 24, 41, 0.5)");
    bg.addColorStop(1, "rgba(6, 9, 16, 0.32)");
    ctx.fillStyle = bg;
    ctx.fillRect(plot.left, plot.top, plot.width, plot.height);

    // Minimal horizontal guides from the power axis + bottom baseline.
    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(232, 236, 244, 0.06)";
    if (power.range) {
      for (const value of power.ticks) {
        const y = Math.round(valueToY(value, power.range, plot)) + 0.5;
        ctx.beginPath();
        ctx.moveTo(plot.left, y);
        ctx.lineTo(plotRight, y);
        ctx.stroke();
      }
    }
    ctx.strokeStyle = "rgba(232, 236, 244, 0.16)";
    ctx.beginPath();
    ctx.moveTo(plot.left, Math.round(plotBottom) + 0.5);
    ctx.lineTo(plotRight, Math.round(plotBottom) + 0.5);
    ctx.stroke();
    ctx.restore();

    // Neutral axis captions + tick labels: power W on the left, HR bpm right.
    ctx.save();
    ctx.font = AXIS_FONT;
    ctx.textBaseline = "middle";
    ctx.textAlign = "right";
    ctx.fillStyle = "rgba(140, 150, 173, 0.92)";
    ctx.fillText("W", plot.left - 6, plot.top - 8);
    if (power.range) {
      for (const value of power.ticks) {
        ctx.fillText(String(Math.round(value)), plot.left - 6, valueToY(value, power.range, plot));
      }
    }
    ctx.textAlign = "left";
    ctx.fillText("bpm", plotRight + 7, plot.top - 8);
    ctx.fillStyle = "rgba(140, 150, 173, 0.78)";
    if (hr.range) {
      for (const value of hr.ticks) {
        ctx.fillText(String(Math.round(value)), plotRight + 7, valueToY(value, hr.range, plot));
      }
    }
    ctx.restore();

    // Sparse time labels along the bottom (no dense vertical grid).
    ctx.save();
    ctx.font = AXIS_FONT;
    ctx.textBaseline = "top";
    ctx.fillStyle = "rgba(140, 150, 173, 0.78)";
    for (let i = 0; i < timeTicks.length; i++) {
      const tick = timeTicks[i];
      ctx.textAlign = i === 0 ? "left" : i === timeTicks.length - 1 ? "right" : "center";
      ctx.fillText(tick.label, tick.x, plotBottom + 6);
    }
    ctx.restore();

    // Series, clipped to the plot box: Power = zone-coloured filled volumes
    // with a crisp top edge; Heart rate = one bold magenta line over them.
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.left, plot.top - 1, plot.width, plot.height + 2);
    ctx.clip();

    const powerZoneOf = (value: number): number => powerZoneIndex(value, this.ftpW);
    const powerColumns = buildZoneColumns(power.points, plotBottom, powerZoneOf);
    this.fillColumns(ctx, powerColumns, "powerFill");
    const powerRuns = buildZoneStrokeRuns(power.points, powerZoneOf);
    this.strokeRuns(ctx, power.points, powerRuns, 2.2);
    if (hr.range) this.strokeHrLine(ctx, hr.points);
    ctx.restore();

    // Current-value markers: power dot in its live zone colour, heart-rate dot
    // in the series magenta so the two series never share a marker colour.
    this.drawCurrentMarker(
      ctx,
      power,
      zoneColor(power.current !== null ? powerZoneOf(power.current) : 0),
      plot,
    );
    this.drawCurrentMarker(ctx, hr, HR_LINE_COLOR, plot);

    if (model.hasPower && !model.hasHr) {
      ctx.save();
      ctx.font = LABEL_FONT;
      ctx.textAlign = "right";
      ctx.textBaseline = "top";
      ctx.fillStyle = "rgba(140, 150, 173, 0.7)";
      ctx.fillText("No heart-rate data", plotRight - 6, plot.top + 7);
      ctx.restore();
    }
  }

  // Translucent zone-coloured volume columns for Power, from curve to baseline.
  // Adjacent columns overlap slightly so anti-aliased seams do not show.
  private fillColumns(
    ctx: CanvasRenderingContext2D,
    columns: readonly ZoneColumn[],
    fillKey: "powerFill",
  ): void {
    let lastZone = -1;
    for (const col of columns) {
      if (col.zone !== lastZone) {
        ctx.fillStyle = zoneFor(col.zone)[fillKey];
        lastZone = col.zone;
      }
      ctx.fillRect(col.x, col.y, col.width + 0.5, col.height);
    }
  }

  // Crisp solid top stroke per power zone run.
  private strokeRuns(
    ctx: CanvasRenderingContext2D,
    points: readonly MappedChartPoint[],
    runs: readonly ZoneStrokeRun[],
    width: number,
  ): void {
    if (runs.length === 0) return;
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.lineWidth = width;
    ctx.setLineDash([]);
    for (const run of runs) {
      ctx.strokeStyle = zoneColor(run.zone);
      ctx.beginPath();
      const first = points[run.from];
      ctx.moveTo(first.x, first.y);
      for (let i = run.from + 1; i <= run.to; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // Heart rate: one bold continuous magenta line with a dark casing, no fill.
  // The casing keeps it readable where it crosses the zone-filled power volume,
  // and the different hue/shape separates it for colour-vision differences.
  // Sensor gaps (point.gap) break the path; isolated readings get a dot.
  private strokeHrLine(
    ctx: CanvasRenderingContext2D,
    points: readonly MappedChartPoint[],
  ): void {
    if (points.length === 0) return;
    const trace = (): void => {
      ctx.beginPath();
      let penDown = false;
      for (const p of points) {
        if (p.gap) penDown = false;
        if (!penDown) {
          ctx.moveTo(p.x, p.y);
          penDown = true;
        } else {
          ctx.lineTo(p.x, p.y);
        }
      }
      ctx.stroke();
    };
    ctx.save();
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.setLineDash([]);
    ctx.strokeStyle = "rgba(7, 10, 18, 0.9)";
    ctx.lineWidth = 5;
    trace();
    ctx.strokeStyle = HR_LINE_COLOR;
    ctx.lineWidth = 2.6;
    trace();
    // Isolated samples (a gap on both sides) would draw no segment: dot them.
    ctx.fillStyle = HR_LINE_COLOR;
    for (let i = 0; i < points.length; i++) {
      const startsSegment = i === 0 || points[i].gap;
      const endsSegment = i === points.length - 1 || points[i + 1].gap;
      if (startsSegment && endsSegment) {
        ctx.beginPath();
        ctx.arc(points[i].x, points[i].y, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawCurrentMarker(
    ctx: CanvasRenderingContext2D,
    series: LiveChartSeries,
    color: string,
    plot: ChartRect,
  ): void {
    if (series.current === null || series.points.length === 0) return;
    const last = series.points[series.points.length - 1];
    // Only mark the edge when the newest visible point is the current fresh
    // reading (stale series keep their line/volume but lose the dot).
    if (Math.abs(last.v - series.current) > 1e-6) return;
    const x = Math.max(plot.left + 4, Math.min(plot.left + plot.width - 4, last.x));
    const y = Math.max(plot.top + 4, Math.min(plot.top + plot.height - 4, last.y));
    ctx.save();
    ctx.fillStyle = "rgba(7, 10, 18, 0.92)";
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}
