import {
  METRIC_CADENCE,
  METRIC_DISTANCE,
  METRIC_HEART_RATE,
  METRIC_NAMES,
  METRIC_POWER,
  METRIC_SPEED,
  METRIC_UNITS,
  type SensorSample,
} from "@caferide/core";
import {
  displayedDistance,
  displayedSpeed,
  distanceUnitLabel,
  speedUnitLabel,
  type Units,
} from "../app/preferences";

const HISTORY_LEN = 120; // ~12s at 10 Hz

// Per-metric sparkline accents (kept in sync with workout-ride.css tiles).
const SPARK_COLORS: Record<number, string> = {
  [METRIC_POWER]: "#f6c85f",
  [METRIC_HEART_RATE]: "#ff8fab",
  [METRIC_CADENCE]: "#4fd1c5",
  [METRIC_SPEED]: "#60a5fa",
  [METRIC_DISTANCE]: "#a78bfa",
};

const METRIC_DECIMALS: Record<number, number> = {
  [METRIC_POWER]: 0,
  [METRIC_HEART_RATE]: 0,
  [METRIC_CADENCE]: 0,
  [METRIC_SPEED]: 1,
  [METRIC_DISTANCE]: 2,
};

// Wire values are SI; convert to the display units advertised in METRIC_UNITS.
function displayValue(metric: number, value: number, units: Units): number {
  switch (metric) {
    case METRIC_SPEED:
      return displayedSpeed(value, units);
    case METRIC_DISTANCE:
      return displayedDistance(value, units);
    default:
      return value;
  }
}

// Readout text for one metric: whole watts/rpm/bpm, one decimal for speed and
// two for distance; "--" for non-finite readings.
export function formatMetricReadout(metric: number, value: number, units: Units): string {
  const display = displayValue(metric, value, units);
  if (!Number.isFinite(display)) return "--";
  const digits = METRIC_DECIMALS[metric] ?? 1;
  return Math.max(0, display).toFixed(digits);
}

// One live metric card: value readout + fixed-size sparkline ring buffer.
export class MetricCard {
  readonly el: HTMLElement;
  private readonly metric: number;
  private readonly history = new Float64Array(HISTORY_LEN);
  private head = 0;
  private count = 0;
  private latest: number | null = null;
  private units: Units;
  private readonly valueEl: HTMLElement;
  private readonly unitEl: HTMLElement;
  private readonly spark: HTMLCanvasElement;

  constructor(metric: number, units: Units = "metric") {
    this.metric = metric;
    this.units = units;
    this.el = document.createElement("div");
    this.el.className = "card metric-card";
    this.el.id = `card-${metric}`;
    this.el.dataset.metric = String(metric);
    this.el.innerHTML = `
      <div class="label">${METRIC_NAMES[metric] ?? `metric ${metric}`}</div>
      <div class="metric-read"><span class="value" data-role="value">--</span> <span class="unit" data-role="unit"></span></div>
      <canvas data-role="spark" width="200" height="48" aria-hidden="true"></canvas>
    `;
    this.valueEl = this.el.querySelector('[data-role="value"]') as HTMLElement;
    this.unitEl = this.el.querySelector('[data-role="unit"]') as HTMLElement;
    this.spark = this.el.querySelector('[data-role="spark"]') as HTMLCanvasElement;
    this.applyUnits();
  }

  private applyUnits(): void {
    let label: string;
    if (this.metric === METRIC_SPEED) label = speedUnitLabel(this.units);
    else if (this.metric === METRIC_DISTANCE) label = distanceUnitLabel(this.units);
    else label = METRIC_UNITS[this.metric] ?? "";
    this.unitEl.textContent = label;
  }

  setUnits(units: Units): void {
    if (this.units === units) return;
    this.units = units;
    this.applyUnits();
    this.render();
  }

  ingest(sample: SensorSample): void {
    this.latest = sample.value;
    this.history[this.head] = sample.value;
    this.head = (this.head + 1) % this.history.length;
    if (this.count < this.history.length) ++this.count;
  }

  render(): void {
    if (this.latest !== null) {
      this.valueEl.textContent = formatMetricReadout(this.metric, this.latest, this.units);
    }
    this.drawSparkline();
  }

  private drawSparkline(): void {
    const ctx = this.spark.getContext("2d");
    if (!ctx) return;
    // Match the bitmap to the laid-out CSS box at device resolution so the
    // sparkline stays crisp in the fluidly scaled cockpit tiles.
    const rect = this.spark.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = rect.width >= 2 ? Math.round(rect.width * dpr) : this.spark.width;
    const targetH = rect.height >= 2 ? Math.round(rect.height * dpr) : this.spark.height;
    if (this.spark.width !== targetW) this.spark.width = targetW;
    if (this.spark.height !== targetH) this.spark.height = targetH;
    const w = this.spark.width;
    const h = this.spark.height;
    ctx.clearRect(0, 0, w, h);
    if (this.count < 2) return;

    const len = this.history.length;
    const at = (i: number) => this.history[(this.head - this.count + i + len) % len];

    let min = Infinity;
    let max = -Infinity;
    for (let i = 0; i < this.count; ++i) {
      const v = at(i);
      if (v < min) min = v;
      if (v > max) max = v;
    }
    if (max - min < 1e-6) {
      min -= 0.5;
      max += 0.5;
    }

    const pad = 2 * dpr;
    const step = w / (HISTORY_LEN - 1);
    const color = SPARK_COLORS[this.metric] ?? "#4fd1c5";
    const points: Array<[number, number]> = [];
    for (let i = 0; i < this.count; ++i) {
      const v = at(i);
      const x = i * step;
      const y = h - ((v - min) / (max - min)) * (h - pad * 2) - pad;
      points.push([x, y]);
    }

    // Soft area fill under the line, then the line itself.
    ctx.beginPath();
    ctx.moveTo(points[0][0], h);
    for (const [x, y] of points) ctx.lineTo(x, y);
    ctx.lineTo(points[points.length - 1][0], h);
    ctx.closePath();
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = color;
    ctx.fill();
    ctx.globalAlpha = 1;

    ctx.beginPath();
    for (let i = 0; i < points.length; ++i) {
      const [x, y] = points[i];
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.6 * dpr;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.stroke();
  }
}
