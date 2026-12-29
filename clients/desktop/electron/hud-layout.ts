// Pure sizing rules for the pop-out HUD window: preset widths/nominal heights,
// visibility-aware height estimates and display-work-area clamps. Shared by the
// Electron shell (initial bounds, preset resize, content shrink-wrap) and the
// renderer unit tests. Zero runtime imports (same pattern as hud-contract.ts).
//
// The HUD is a wide, short cockpit strip: presets change both width and density
// (Compact tightest, Standard default, Large widest), while the renderer still
// reports its measured content height so the window shrink-wraps instead of
// clipping. The nominal heights below are only the pre-measurement fallback and
// test budget; HUD_GEOMETRY mirrors the CSS tokens in styles/hud.css.

export type HudSize = "compact" | "standard" | "large";

export interface HudWorkArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HudBounds extends HudWorkArea {}

export interface HudDimensions {
  width: number;
  height: number;
}

export interface HudVisibility {
  gradientMap: boolean;
  cadeCam: boolean;
  nextSet: boolean;
  metrics: boolean;
}

export interface HudPreferencesSummary {
  size: HudSize;
  visibility: HudVisibility;
  // When true the HUD window ignores mouse events (click-through overlay) and
  // the rider regains control by turning the setting off in dashboard Settings.
  clickThrough: boolean;
}

export const HUD_DEFAULT_SIZE: HudSize = "standard";
export const HUD_SIZE_ORDER: readonly HudSize[] = ["compact", "standard", "large"];
export const DEFAULT_HUD_VISIBILITY: HudVisibility = {
  gradientMap: true,
  cadeCam: true,
  nextSet: true,
  metrics: true,
};

// Work-area breathing room (px) on every side when clamping the window.
export const HUD_WINDOW_MARGIN = 16;
// BrowserWindow lower bounds. Width can still clamp below this on displays
// narrower than HUD_MIN_WIDTH + margins (see clampHudWidth); layout wraps.
export const HUD_MIN_WIDTH = 420;
export const HUD_MIN_HEIGHT = 120;
export const HUD_MAX_HEIGHT = 640;

interface HudGeometry {
  // Default window width for the preset.
  width: number;
  // Top + bottom padding and border of the HUD root.
  padY: number;
  borderY: number;
  // Gap between cards/rows and between footer tiles.
  gap: number;
  // Natural heights of each aligned card in the top row.
  stepCard: number;
  targetPowerCard: number;
  // Gradient card = chrome (padding + border + header + meta row) + canvas.
  gradientChrome: number;
  gradientCanvas: number;
  nextCard: number;
  cadeCard: number;
  // Footer metrics row.
  metrics: number;
}

export const HUD_GEOMETRY: Record<HudSize, HudGeometry> = {
  compact: {
    width: 920,
    padY: 15,
    borderY: 4,
    gap: 6,
    stepCard: 80,
    targetPowerCard: 102,
    gradientChrome: 40,
    gradientCanvas: 44,
    nextCard: 58,
    cadeCard: 80,
    metrics: 38,
  },
  standard: {
    width: 1120,
    padY: 27,
    borderY: 4,
    gap: 8,
    stepCard: 86,
    targetPowerCard: 114,
    gradientChrome: 47,
    gradientCanvas: 56,
    nextCard: 64,
    cadeCard: 94,
    metrics: 42,
  },
  large: {
    width: 1280,
    padY: 31,
    borderY: 4,
    gap: 10,
    stepCard: 100,
    targetPowerCard: 142,
    gradientChrome: 55,
    gradientCanvas: 72,
    nextCard: 78,
    cadeCard: 113,
    metrics: 52,
  },
};

export function normalizeHudSize(value: unknown): HudSize {
  return value === "compact" || value === "large" ? value : "standard";
}

// Reads the HUD-relevant fields out of the preferences JSON forwarded over
// IPC, tolerating null/corrupt/partial payloads.
export function parseHudPreferences(
  json: string | null | undefined,
): HudPreferencesSummary {
  let raw: Record<string, unknown> = {};
  if (typeof json === "string") {
    try {
      const parsed: unknown = JSON.parse(json);
      if (parsed && typeof parsed === "object") raw = parsed as Record<string, unknown>;
    } catch {
      raw = {};
    }
  }
  return {
    size: normalizeHudSize(raw.hudSize),
    visibility: {
      gradientMap: raw.hudGradientMap !== false,
      cadeCam: raw.hudCadeCam !== false,
      nextSet: raw.hudNextSet !== false,
      metrics: raw.hudMetrics !== false,
    },
    clickThrough: raw.hudClickThrough === true,
  };
}

// Nominal active-workout height for one size + visibility combination. Hidden
// sections drop out of the max/footer instead of leaving empty holes.
export function estimateHudContentHeight(
  size: HudSize,
  visibility: HudVisibility = DEFAULT_HUD_VISIBILITY,
): number {
  const g = HUD_GEOMETRY[size];
  const topCandidates = [g.stepCard, g.targetPowerCard];
  if (visibility.gradientMap) topCandidates.push(g.gradientChrome + g.gradientCanvas);
  if (visibility.nextSet) topCandidates.push(g.nextCard);
  if (visibility.cadeCam) topCandidates.push(g.cadeCard);
  const top = Math.max(...topCandidates);
  const footer = visibility.metrics ? g.gap + g.metrics : 0;
  return g.borderY + g.padY + top + footer;
}

function availableSpan(span: number): number {
  const safe = Number.isFinite(span) ? span : 0;
  return Math.max(1, Math.floor(safe - HUD_WINDOW_MARGIN * 2));
}

// Keeps the HUD inside the display work area (minus margins). On screens
// narrower than HUD_MIN_WIDTH + margins the clamped available width wins so
// the window never overflows the display.
export function clampHudWidth(width: number, workAreaWidth: number): number {
  const avail = availableSpan(workAreaWidth);
  const wanted = Number.isFinite(width) ? Math.round(width) : avail;
  return Math.max(Math.min(HUD_MIN_WIDTH, avail), Math.min(wanted, avail));
}

export function clampHudHeight(height: number, workAreaHeight: number): number {
  const avail = availableSpan(workAreaHeight);
  const upper = Math.max(1, Math.min(HUD_MAX_HEIGHT, avail));
  const lower = Math.min(HUD_MIN_HEIGHT, upper);
  const wanted = Number.isFinite(height) ? Math.round(height) : lower;
  return Math.max(lower, Math.min(wanted, upper));
}

// Target content dimensions for a size preset on a display work area.
export function targetHudSize(
  size: HudSize,
  workAreaWidth: number,
  workAreaHeight: number,
  visibility: HudVisibility = DEFAULT_HUD_VISIBILITY,
): HudDimensions {
  return {
    width: clampHudWidth(HUD_GEOMETRY[size].width, workAreaWidth),
    height: clampHudHeight(estimateHudContentHeight(size, visibility), workAreaHeight),
  };
}

export interface HudBoundsInput {
  size: HudSize;
  workArea: HudWorkArea;
  visibility?: HudVisibility;
  restoreBounds?: HudBounds | null;
  // Preset the restored bounds were saved under; when it differs from `size`
  // the width/height switch to the new preset while the anchor is kept.
  restoreSize?: HudSize | null;
}

function clampToRange(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

// Bounds for creating/showing the HUD window: restores the user's last
// position/size when it was saved under the same preset, otherwise launches
// the wide strip anchored top-right inside the display work area.
export function computeHudBounds(input: HudBoundsInput): HudBounds {
  const { size, workArea, visibility, restoreBounds, restoreSize } = input;
  const target = targetHudSize(size, workArea.width, workArea.height, visibility);
  if (restoreBounds) {
    const sameSize = !restoreSize || restoreSize === size;
    const width = sameSize
      ? clampHudWidth(restoreBounds.width, workArea.width)
      : target.width;
    const height = sameSize
      ? clampHudHeight(restoreBounds.height, workArea.height)
      : target.height;
    return {
      x: clampToRange(
        restoreBounds.x,
        workArea.x,
        workArea.x + Math.max(0, workArea.width - width),
      ),
      y: clampToRange(
        restoreBounds.y,
        workArea.y,
        workArea.y + Math.max(0, workArea.height - height),
      ),
      width,
      height,
    };
  }
  return {
    x: workArea.x + Math.max(0, workArea.width - target.width - HUD_WINDOW_MARGIN),
    y: workArea.y + HUD_WINDOW_MARGIN,
    width: target.width,
    height: target.height,
  };
}

// Recomputes bounds when the rider switches HUD size while the HUD is open:
// adopts the preset's target width/height and slides back inside the work area
// if the wider strip would overflow its right/bottom edge.
export function computePresetResize(
  current: HudBounds,
  size: HudSize,
  workArea: HudWorkArea,
  visibility: HudVisibility = DEFAULT_HUD_VISIBILITY,
): HudBounds {
  const target = targetHudSize(size, workArea.width, workArea.height, visibility);
  return {
    x: clampToRange(
      current.x,
      workArea.x,
      workArea.x + Math.max(0, workArea.width - target.width),
    ),
    y: clampToRange(
      current.y,
      workArea.y,
      workArea.y + Math.max(0, workArea.height - target.height),
    ),
    width: target.width,
    height: target.height,
  };
}

// Shrink-wrap content size as measured by the renderer: preserves the current
// width (including manual resizes) and clamps both axes to the work area.
export function fitHudContentSize(
  currentWidth: number,
  contentHeight: number,
  workArea: Pick<HudWorkArea, "width" | "height">,
): HudDimensions {
  return {
    width: clampHudWidth(currentWidth, workArea.width),
    height: clampHudHeight(contentHeight, workArea.height),
  };
}
