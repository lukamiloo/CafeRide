// Dependency-free arcade bar chart for Bike Locker → History. The geometry is
// pure (unit-tested); the SVG renderer sizes its viewBox to the measured slot
// width so bars and labels stay crisp at any DPR and any panel width.
import { displayedDistance, type Units } from "../../app/preferences";
import {
  formatDistance,
  type HistoryChartBucket,
  type HistoryChartData,
} from "./history-model";

export const CHART_DEFAULT_WIDTH = 720;
export const CHART_HEIGHT = 196;
export const CHART_MIN_WIDTH = 260;
export const CHART_MAX_WIDTH = 1400;
export const CHART_MARGIN = { top: 14, right: 8, bottom: 26, left: 42 } as const;
export const CHART_BAR_MIN_HEIGHT = 4;
export const CHART_BAR_MIN_WIDTH = 3;
export const CHART_BAR_MAX_WIDTH = 30;
export const CHART_BAR_WIDTH_RATIO = 0.58;
export const CHART_BAR_ZERO_STUB_HEIGHT = 2;

const SVG_NS = "http://www.w3.org/2000/svg";

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function trimZeros(text: string): string {
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

export function clampChartWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return CHART_DEFAULT_WIDTH;
  return Math.max(CHART_MIN_WIDTH, Math.min(CHART_MAX_WIDTH, Math.round(width)));
}

// Smallest "nice" axis top >= maxValue from 1 / 1.5 / 2 / 2.5 / 3 / 4 / 5 / 6 / 8 × 10^n.
export function niceAxisMax(maxValue: number): number {
  if (!Number.isFinite(maxValue) || maxValue <= 0) return 0;
  const exponent = Math.floor(Math.log10(maxValue));
  const magnitude = 10 ** exponent;
  const fraction = maxValue / magnitude;
  const steps = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  const nice = steps.find((step) => fraction <= step + 1e-9) ?? 10;
  return Number((nice * magnitude).toPrecision(12));
}

export function formatAxisTick(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value >= 1000) {
    const k = value / 1000;
    return `${trimZeros(k.toFixed(k >= 100 ? 0 : 1))}k`;
  }
  if (value >= 100) return String(Math.round(value));
  if (Number.isInteger(value)) return String(value);
  const digits = value >= 1 ? 2 : 4;
  return trimZeros(value.toFixed(digits));
}

export interface ChartTick {
  value: number;
  y: number;
  label: string;
}

export interface ChartBar {
  index: number;
  bucket: HistoryChartBucket;
  x: number;
  y: number;
  width: number;
  height: number;
  displayValue: number;
  hasValue: boolean;
  stubHeight: number;
  isPeak: boolean;
  isCurrent: boolean;
}

export interface ChartXLabel {
  index: number;
  x: number;
  y: number;
  text: string;
}

export interface ChartGeometry {
  width: number;
  height: number;
  plotLeft: number;
  plotRight: number;
  plotTop: number;
  plotBottom: number;
  baselineY: number;
  niceMax: number;
  ticks: ChartTick[];
  bars: ChartBar[];
  xLabels: ChartXLabel[];
  peak: ChartBar | null;
  hasData: boolean;
}

export function buildChartGeometry(
  series: HistoryChartData,
  units: Units,
  width: number = CHART_DEFAULT_WIDTH,
  height: number = CHART_HEIGHT,
): ChartGeometry {
  const w = clampChartWidth(width);
  const h = Math.max(140, Math.round(Number.isFinite(height) ? height : CHART_HEIGHT));
  const plotLeft = CHART_MARGIN.left;
  const plotRight = w - CHART_MARGIN.right;
  const plotTop = CHART_MARGIN.top;
  const plotBottom = h - CHART_MARGIN.bottom;
  const plotWidth = Math.max(1, plotRight - plotLeft);
  const plotHeight = Math.max(1, plotBottom - plotTop);
  const baselineY = plotBottom;

  const buckets = series.buckets;
  const count = buckets.length;
  const displayValues = buckets.map((bucket) =>
    displayedDistance(Math.max(0, Number.isFinite(bucket.distanceM) ? bucket.distanceM : 0), units),
  );
  const rawMax = displayValues.reduce((max, value) => (value > max ? value : max), 0);
  const niceMax = niceAxisMax(rawMax);

  const ticks: ChartTick[] = [];
  if (niceMax > 0) {
    for (const value of [0, niceMax / 2, niceMax]) {
      ticks.push({
        value,
        y: round2(plotBottom - (value / niceMax) * plotHeight),
        label: formatAxisTick(value),
      });
    }
  } else {
    ticks.push({ value: 0, y: baselineY, label: "0" });
  }

  const slot = count > 0 ? plotWidth / count : plotWidth;
  const barWidth = round2(
    Math.max(CHART_BAR_MIN_WIDTH, Math.min(CHART_BAR_MAX_WIDTH, slot * CHART_BAR_WIDTH_RATIO)),
  );

  let peakIndex = -1;
  for (let i = 0; i < count; i++) {
    const bucket = buckets[i];
    if (!bucket || bucket.distanceM <= 0) continue;
    const peakDistance = peakIndex >= 0 ? (buckets[peakIndex]?.distanceM ?? 0) : 0;
    // Ties highlight the most recent peak bucket.
    if (bucket.distanceM >= peakDistance) peakIndex = i;
  }

  const bars: ChartBar[] = [];
  const xLabels: ChartXLabel[] = [];
  for (let i = 0; i < count; i++) {
    const bucket = buckets[i];
    if (!bucket) continue;
    const displayValue = displayValues[i] ?? 0;
    const hasValue = displayValue > 0;
    const ratio = niceMax > 0 && hasValue ? Math.min(displayValue, niceMax) / niceMax : 0;
    // Tiny non-zero values still get a visible bar; huge values clamp to the plot.
    const barHeight = hasValue ? round2(Math.max(CHART_BAR_MIN_HEIGHT, ratio * plotHeight)) : 0;
    const x = round2(plotLeft + slot * i + (slot - barWidth) / 2);
    bars.push({
      index: i,
      bucket,
      x,
      y: hasValue ? round2(plotBottom - barHeight) : baselineY,
      width: barWidth,
      height: barHeight,
      displayValue,
      hasValue,
      stubHeight: hasValue ? 0 : CHART_BAR_ZERO_STUB_HEIGHT,
      isPeak: i === peakIndex,
      isCurrent: bucket.isCurrent,
    });
    if (bucket.showAxisLabel) {
      xLabels.push({
        index: i,
        x: round2(plotLeft + slot * i + slot / 2),
        y: h - 8,
        text: bucket.axisLabel,
      });
    }
  }

  return {
    width: w,
    height: h,
    plotLeft,
    plotRight,
    plotTop,
    plotBottom,
    baselineY,
    niceMax,
    ticks,
    bars,
    xLabels,
    peak: peakIndex >= 0 ? (bars[peakIndex] ?? null) : null,
    hasData: series.rideCount > 0,
  };
}

// ---- SVG rendering -----------------------------------------------------------

function svgNode<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

function bucketTooltip(bucket: HistoryChartBucket, units: Units): string {
  const rides = `${bucket.rideCount} ${bucket.rideCount === 1 ? "ride" : "rides"}`;
  return `${bucket.rangeLabel} · ${formatDistance(bucket.distanceM, units, 1)} · ${rides}`;
}

function buildEmptyChart(series: HistoryChartData): HTMLElement {
  const box = document.createElement("div");
  box.className = "chart-empty";
  box.setAttribute("role", "img");
  box.setAttribute("aria-label", series.ariaLabel);

  const art = svgNode("svg", {
    class: "chart-empty-art",
    viewBox: "0 0 128 40",
    "aria-hidden": "true",
  });
  const stubHeights = [7, 12, 9, 18, 11, 23, 14, 26, 10, 16, 8];
  stubHeights.forEach((stub, index) => {
    art.appendChild(
      svgNode("rect", {
        x: 6 + index * 11,
        y: 36 - stub,
        width: 7,
        height: stub,
        class: "chart-empty-bar",
      }),
    );
  });
  art.appendChild(svgNode("line", { x1: 2, y1: 36.5, x2: 126, y2: 36.5, class: "chart-baseline" }));

  const text = document.createElement("p");
  text.textContent = series.emptyMessage;
  box.append(art, text);
  return box;
}

function buildChartSvg(geometry: ChartGeometry, series: HistoryChartData, units: Units): SVGSVGElement {
  const svg = svgNode("svg", {
    class: "chart-svg",
    viewBox: `0 0 ${geometry.width} ${geometry.height}`,
    width: geometry.width,
    height: geometry.height,
    role: "img",
    "aria-label": series.ariaLabel,
    preserveAspectRatio: "xMidYMid meet",
  });
  const title = svgNode("title");
  title.textContent = `${series.title} — ${series.subtitle}`;
  svg.appendChild(title);

  const grid = svgNode("g", { class: "chart-grid", "aria-hidden": "true" });
  for (const tick of geometry.ticks) {
    const isBaseline = tick.value === 0;
    grid.appendChild(
      svgNode("line", {
        x1: geometry.plotLeft,
        x2: geometry.plotRight,
        y1: tick.y,
        y2: tick.y,
        class: isBaseline ? "chart-baseline" : "chart-grid-line",
      }),
    );
    const label = svgNode("text", {
      x: geometry.plotLeft - 6,
      y: tick.y + 3.5,
      "text-anchor": "end",
      class: "chart-tick-label",
    });
    label.textContent = tick.label;
    grid.appendChild(label);
  }
  svg.appendChild(grid);

  const barsGroup = svgNode("g", { class: "chart-bars", "aria-hidden": "true" });
  for (const bar of geometry.bars) {
    const group = svgNode("g", {
      class: `chart-bar${bar.isPeak ? " is-peak" : ""}${bar.isCurrent ? " is-current" : ""}${
        bar.hasValue ? "" : " is-zero"
      }`,
    });
    const tooltip = svgNode("title");
    tooltip.textContent = bucketTooltip(bar.bucket, units);
    group.appendChild(tooltip);

    if (bar.hasValue) {
      group.appendChild(
        svgNode("rect", {
          x: bar.x,
          y: bar.y,
          width: bar.width,
          height: bar.height,
          class: "chart-bar-fill",
        }),
      );
      group.appendChild(
        svgNode("rect", {
          x: bar.x,
          y: bar.y,
          width: bar.width,
          height: Math.min(3, bar.height),
          class: "chart-bar-cap",
        }),
      );
    } else {
      group.appendChild(
        svgNode("rect", {
          x: bar.x,
          y: geometry.baselineY - bar.stubHeight,
          width: bar.width,
          height: bar.stubHeight,
          class: "chart-bar-stub",
        }),
      );
    }
    barsGroup.appendChild(group);
  }
  svg.appendChild(barsGroup);

  const labelsGroup = svgNode("g", { class: "chart-xlabels", "aria-hidden": "true" });
  for (const label of geometry.xLabels) {
    const text = svgNode("text", {
      x: label.x,
      y: label.y,
      "text-anchor": "middle",
      class: `chart-xlabel${label.index === geometry.bars.length - 1 ? " is-current" : ""}`,
    });
    text.textContent = label.text;
    labelsGroup.appendChild(text);
  }
  svg.appendChild(labelsGroup);
  return svg;
}

// Renders the chart into `slot` at its current pixel width and returns the
// pure geometry used (null when the empty state was rendered instead).
export function renderHistoryChart(
  slot: HTMLElement,
  series: HistoryChartData,
  units: Units,
  width?: number,
): ChartGeometry | null {
  const measured = typeof width === "number" && width > 0 ? width : slot.clientWidth;
  const effectiveWidth = measured > 0 ? measured : CHART_DEFAULT_WIDTH;
  if (series.empty) {
    slot.replaceChildren(buildEmptyChart(series));
    return null;
  }
  const geometry = buildChartGeometry(series, units, effectiveWidth, CHART_HEIGHT);
  slot.replaceChildren(buildChartSvg(geometry, series, units));
  return geometry;
}
