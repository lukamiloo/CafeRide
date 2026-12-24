import {
  METRIC_NAMES,
  METRIC_UNITS,
  METRIC_SPEED,
  METRIC_DISTANCE,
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
    this.el.className = "card";
    this.el.id = `card-${metric}`;
    this.el.innerHTML = `
      <div class="label">${METRIC_NAMES[metric] ?? `metric ${metric}`}</div>
      <div><span class="value" data-role="value">--</span> <span class="unit" data-role="unit"></span></div>
      <canvas data-role="spark" width="200" height="48"></canvas>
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
      this.valueEl.textContent = displayValue(this.metric, this.latest, this.units).toFixed(1);
    }
    this.drawSparkline();
  }

  private drawSparkline(): void {
    const ctx = this.spark.getContext("2d");
    if (!ctx) return;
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

    ctx.beginPath();
    const step = w / (HISTORY_LEN - 1);
    for (let i = 0; i < this.count; ++i) {
      const v = at(i);
      const x = i * step;
      const y = h - ((v - min) / (max - min)) * (h - 4) - 2;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = "#4fd1c5";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
}
