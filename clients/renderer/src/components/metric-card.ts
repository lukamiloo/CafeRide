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

// One live metric tile: label, value readout and unit. The tiles are clean
// number readouts only — history plots live in the cockpit's Power × Heart
// Rate graph, and the SIM-only Gradient tile draws its own grade gauge.
export class MetricCard {
  readonly el: HTMLElement;
  private readonly metric: number;
  private latest: number | null = null;
  private units: Units;
  private readonly valueEl: HTMLElement;
  private readonly unitEl: HTMLElement;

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
    `;
    this.valueEl = this.el.querySelector('[data-role="value"]') as HTMLElement;
    this.unitEl = this.el.querySelector('[data-role="unit"]') as HTMLElement;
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
  }

  render(): void {
    if (this.latest !== null) {
      this.valueEl.textContent = formatMetricReadout(this.metric, this.latest, this.units);
    }
  }
}
