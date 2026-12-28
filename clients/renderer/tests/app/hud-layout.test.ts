import { describe, expect, it } from "vitest";
import {
  DEFAULT_HUD_VISIBILITY,
  HUD_DEFAULT_SIZE,
  HUD_GEOMETRY,
  HUD_MAX_HEIGHT,
  HUD_MIN_HEIGHT,
  HUD_MIN_WIDTH,
  HUD_SIZE_ORDER,
  HUD_WINDOW_MARGIN,
  clampHudHeight,
  clampHudWidth,
  computeHudBounds,
  computePresetResize,
  estimateHudContentHeight,
  fitHudContentSize,
  normalizeHudSize,
  parseHudPreferences,
  targetHudSize,
  type HudSize,
  type HudVisibility,
  type HudWorkArea,
} from "../../../desktop/electron/hud-layout";

const DESKTOP: HudWorkArea = { x: 0, y: 0, width: 1440, height: 860 };
const SMALL: HudWorkArea = { x: 0, y: 0, width: 800, height: 560 };

function visibility(patch: Partial<HudVisibility> = {}): HudVisibility {
  return { ...DEFAULT_HUD_VISIBILITY, ...patch };
}

describe("HUD layout presets", () => {
  it("targets three distinct wide, short windows on a typical desktop", () => {
    const compact = targetHudSize("compact", DESKTOP.width, DESKTOP.height);
    const standard = targetHudSize("standard", DESKTOP.width, DESKTOP.height);
    const large = targetHudSize("large", DESKTOP.width, DESKTOP.height);
    expect(compact).toEqual({ width: 920, height: 165 });
    expect(standard).toEqual({ width: 1120, height: 195 });
    expect(large).toEqual({ width: 1280, height: 239 });
  });

  it("keeps every default size wide, short and meaningfully different", () => {
    const sizes = HUD_SIZE_ORDER.map((size) =>
      targetHudSize(size, DESKTOP.width, DESKTOP.height),
    );
    for (const dims of sizes) {
      expect(dims.width).toBeGreaterThanOrEqual(900);
      expect(dims.height).toBeLessThanOrEqual(320);
      expect(dims.height).toBeGreaterThanOrEqual(150);
      // Landscape cockpit strip, never portrait or square-ish.
      expect(dims.width / dims.height).toBeGreaterThan(4);
      expect(dims.width).toBeGreaterThan(dims.height * 4);
    }
    for (let i = 1; i < sizes.length; i++) {
      expect(sizes[i].width).toBeGreaterThan(sizes[i - 1].width);
      expect(sizes[i].height).toBeGreaterThan(sizes[i - 1].height);
    }
  });

  it("normalizes unknown size values to standard", () => {
    expect(normalizeHudSize("compact")).toBe("compact");
    expect(normalizeHudSize("standard")).toBe("standard");
    expect(normalizeHudSize("large")).toBe("large");
    expect(normalizeHudSize("huge")).toBe("standard");
    expect(normalizeHudSize(undefined)).toBe("standard");
    expect(normalizeHudSize(null)).toBe("standard");
    expect(HUD_DEFAULT_SIZE).toBe("standard");
  });
});

describe("HUD visibility combinations", () => {
  const toggleNames: Array<keyof HudVisibility> = [
    "gradientMap",
    "cadeCam",
    "nextSet",
    "metrics",
  ];

  it("drops the metrics footer height when metrics are hidden", () => {
    for (const size of HUD_SIZE_ORDER) {
      const g = HUD_GEOMETRY[size];
      const all = estimateHudContentHeight(size, visibility());
      const noMetrics = estimateHudContentHeight(size, visibility({ metrics: false }));
      expect(all - noMetrics).toBe(g.gap + g.metrics);
      expect(noMetrics).toBeLessThan(all);
    }
  });

  it("never grows when sections are hidden across all 16 combinations and sizes", () => {
    for (const size of HUD_SIZE_ORDER) {
      const baseline = estimateHudContentHeight(size, visibility());
      const onlyWorkout = estimateHudContentHeight(
        size,
        visibility({ gradientMap: false, cadeCam: false, nextSet: false, metrics: false }),
      );
      for (let mask = 0; mask < 1 << toggleNames.length; mask++) {
        const vis: HudVisibility = { ...DEFAULT_HUD_VISIBILITY };
        toggleNames.forEach((name, bit) => {
          if (mask & (1 << bit)) vis[name] = false;
        });
        const height = estimateHudContentHeight(size, vis);
        expect(height).toBeLessThanOrEqual(baseline);
        expect(height).toBeGreaterThanOrEqual(onlyWorkout);
      }
      // With no metrics, the footer gap disappears entirely (no empty strip).
      expect(estimateHudContentHeight(size, visibility({ metrics: false }))).toBe(
        HUD_GEOMETRY[size].borderY + HUD_GEOMETRY[size].padY + onlyWorkoutTop(size),
      );
    }
  });

  it("keeps the gradient card secondary and the Cade card compact", () => {
    for (const size of HUD_SIZE_ORDER) {
      const g = HUD_GEOMETRY[size];
      // Combined Target & Power card drives the row height; the gradient map,
      // next set and mini Cade cam stay at or below the hero's budget.
      expect(g.targetPowerCard).toBeGreaterThan(g.gradientChrome + g.gradientCanvas);
      expect(g.targetPowerCard).toBeGreaterThan(g.cadeCard);
      expect(g.targetPowerCard).toBeGreaterThan(g.nextCard);
      expect(g.gradientCanvas).toBeLessThanOrEqual(72);
    }
  });

  it("shrinks the visibility-aware target size when toggles are off", () => {
    const dims = targetHudSize(
      "standard",
      DESKTOP.width,
      DESKTOP.height,
      visibility({ metrics: false, gradientMap: false }),
    );
    expect(dims.width).toBe(1120);
    expect(dims.height).toBeLessThan(195);
  });
});

function onlyWorkoutTop(size: HudSize): number {
  const g = HUD_GEOMETRY[size];
  return Math.max(g.stepCard, g.targetPowerCard);
}

describe("HUD work-area clamping", () => {
  it("clamps width to the available work area (minus margins) on 800px displays", () => {
    for (const size of HUD_SIZE_ORDER) {
      const dims = targetHudSize(size, SMALL.width, SMALL.height);
      expect(dims.width).toBe(SMALL.width - HUD_WINDOW_MARGIN * 2);
      expect(dims.width).toBeLessThanOrEqual(SMALL.width);
    }
  });

  it("never exceeds the screen height even when the work area is short", () => {
    const short: HudWorkArea = { x: 0, y: 0, width: 1280, height: 260 };
    for (const size of HUD_SIZE_ORDER) {
      const dims = targetHudSize(size, short.width, short.height);
      expect(dims.height).toBeLessThanOrEqual(short.height - HUD_WINDOW_MARGIN * 2);
    }
  });

  it("handles displays smaller than the normal minimum width", () => {
    const tiny = { width: 360, height: 240 };
    for (const size of HUD_SIZE_ORDER) {
      const dims = targetHudSize(size, tiny.width, tiny.height);
      expect(dims.width).toBe(tiny.width - HUD_WINDOW_MARGIN * 2);
      expect(dims.width).toBeLessThan(HUD_MIN_WIDTH);
      expect(dims.height).toBeLessThanOrEqual(tiny.height - HUD_WINDOW_MARGIN * 2);
    }
  });

  it("clamps manual widths/heights into bounds", () => {
    expect(clampHudWidth(100, 1440)).toBe(HUD_MIN_WIDTH);
    expect(clampHudWidth(5000, 1440)).toBe(1440 - HUD_WINDOW_MARGIN * 2);
    expect(clampHudHeight(10, 900)).toBe(HUD_MIN_HEIGHT);
    expect(clampHudHeight(5000, 900)).toBe(HUD_MAX_HEIGHT);
    expect(clampHudHeight(5000, 500)).toBe(500 - HUD_WINDOW_MARGIN * 2);
    expect(clampHudHeight(Number.NaN, 900)).toBe(HUD_MIN_HEIGHT);
    expect(clampHudWidth(Number.NaN, 1440)).toBe(1440 - HUD_WINDOW_MARGIN * 2);
  });

  it("preserves the current width and clamps measured content height on shrink-wrap", () => {
    const fit = fitHudContentSize(1000, 182, DESKTOP);
    expect(fit).toEqual({ width: 1000, height: 182 });
    expect(fitHudContentSize(1000, 182, SMALL)).toEqual({
      width: SMALL.width - HUD_WINDOW_MARGIN * 2,
      height: 182,
    });
    expect(fitHudContentSize(1000, 2000, DESKTOP).height).toBe(HUD_MAX_HEIGHT);
  });
});

describe("HUD bounds placement and preset changes", () => {
  it("launches the wide strip anchored top-right inside the work area", () => {
    const bounds = computeHudBounds({ size: "standard", workArea: DESKTOP });
    expect(bounds).toEqual({
      x: DESKTOP.width - 1120 - HUD_WINDOW_MARGIN,
      y: HUD_WINDOW_MARGIN,
      width: 1120,
      height: 195,
    });
  });

  it("restores saved bounds for the same size and clamps them into the work area", () => {
    const bounds = computeHudBounds({
      size: "standard",
      workArea: DESKTOP,
      restoreBounds: { x: 1300, y: 800, width: 900, height: 210 },
      restoreSize: "standard",
    });
    expect(bounds.width).toBe(900);
    expect(bounds.height).toBe(210);
    expect(bounds.x).toBe(DESKTOP.width - 900);
    expect(bounds.y).toBe(DESKTOP.height - 210);
  });

  it("adopts the new preset dimensions but keeps the anchor when size changed while hidden", () => {
    const bounds = computeHudBounds({
      size: "large",
      workArea: DESKTOP,
      restoreBounds: { x: 400, y: 100, width: 920, height: 165 },
      restoreSize: "compact",
    });
    expect(bounds.width).toBe(1280);
    expect(bounds.height).toBe(239);
    expect(bounds.x).toBe(DESKTOP.width - 1280);
    expect(bounds.y).toBe(100);
  });

  it("resizes live between presets and keeps the window inside the work area", () => {
    const current = { x: 304, y: 16, width: 1120, height: 195 };
    const large = computePresetResize(current, "large", DESKTOP);
    expect(large.width).toBe(1280);
    expect(large.height).toBe(239);
    expect(large.x).toBe(DESKTOP.width - 1280);
    expect(large.x + large.width).toBeLessThanOrEqual(DESKTOP.width);
    expect(large.y).toBe(16);

    const compact = computePresetResize(large, "compact", DESKTOP);
    expect(compact).toEqual({ x: large.x, y: 16, width: 920, height: 165 });

    const onSmall = computePresetResize(
      { x: 16, y: 16, width: 768, height: 195 },
      "large",
      SMALL,
    );
    expect(onSmall.width).toBe(SMALL.width - HUD_WINDOW_MARGIN * 2);
    expect(onSmall.x).toBe(HUD_WINDOW_MARGIN);
  });
});

describe("parseHudPreferences", () => {
  it("defaults to standard size with every section visible for null/corrupt input", () => {
    const expected = {
      size: "standard",
      visibility: DEFAULT_HUD_VISIBILITY,
      clickThrough: false,
    };
    expect(parseHudPreferences(null)).toEqual(expected);
    expect(parseHudPreferences(undefined)).toEqual(expected);
    expect(parseHudPreferences("{not json")).toEqual(expected);
    expect(parseHudPreferences("[]")).toEqual(expected);
    expect(parseHudPreferences("null")).toEqual(expected);
  });

  it("reads size and visibility toggles from preferences JSON", () => {
    const parsed = parseHudPreferences(
      JSON.stringify({
        hudSize: "large",
        hudGradientMap: false,
        hudCadeCam: false,
        hudNextSet: false,
        hudMetrics: false,
        hudClickThrough: true,
        units: "imperial",
      }),
    );
    expect(parsed.size).toBe("large");
    expect(parsed.visibility).toEqual({
      gradientMap: false,
      cadeCam: false,
      nextSet: false,
      metrics: false,
    });
    expect(parsed.clickThrough).toBe(true);
  });

  it("treats only explicit false as hidden, explicit true as click-through and unknown sizes as standard", () => {
    const parsed = parseHudPreferences(
      JSON.stringify({ hudSize: "giant", hudGradientMap: 0, hudMetrics: true }),
    );
    expect(parsed.size).toBe("standard");
    expect(parsed.visibility).toEqual({
      gradientMap: true,
      cadeCam: true,
      nextSet: true,
      metrics: true,
    });
    expect(parsed.clickThrough).toBe(false);
  });

  it("reads only a strict boolean true as click-through", () => {
    expect(parseHudPreferences(JSON.stringify({ hudClickThrough: true })).clickThrough).toBe(
      true,
    );
    for (const bad of [false, 1, "true", null, undefined]) {
      expect(
        parseHudPreferences(JSON.stringify({ hudClickThrough: bad })).clickThrough,
      ).toBe(false);
    }
  });
});
