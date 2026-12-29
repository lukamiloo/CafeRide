// Pop-out HUD overlay settings: HUD opacity (60..100%, default 100%) and
// click-through state applied to the document root as a CSS variable and
// data-* attributes. Kept dependency-free so Settings, the dashboard and the
// pop-out HUD share the same normalization and live-application helpers.
// Opacity is CSS-based (not Electron setOpacity) so it behaves consistently
// across Linux/macOS/Windows and never makes the transparent HUD body opaque.

export const HUD_OPACITY_MIN_PCT = 60;
export const HUD_OPACITY_MAX_PCT = 100;
export const HUD_OPACITY_DEFAULT_PCT = 100;
export const HUD_OPACITY_STEP_PCT = 5;

export interface HudOverlayPreferences {
  hudOpacityPct: number;
  hudClickThrough: boolean;
}

// Accepts any stored value and returns a whole percentage clamped to 60..100.
export function normalizeHudOpacityPct(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return HUD_OPACITY_DEFAULT_PCT;
  }
  return Math.max(
    HUD_OPACITY_MIN_PCT,
    Math.min(HUD_OPACITY_MAX_PCT, Math.round(value)),
  );
}

export function hudOpacityFactor(pct: number): number {
  return normalizeHudOpacityPct(pct) / 100;
}

// Applies HUD overlay preferences to a document root. The dashboard calls this
// for its own document (so Settings/live preference observers keep root state
// in sync); the pop-out HUD calls it for its HUD document so the opacity and
// click-through state update live from each hud:preferences payload.
export function applyHudOverlayPreferences(
  prefs: HudOverlayPreferences,
  root: HTMLElement = document.documentElement,
): void {
  const pct = normalizeHudOpacityPct(prefs.hudOpacityPct);
  root.style.setProperty("--hud-opacity", String(pct / 100));
  root.dataset.hudOpacity = String(pct);
  root.dataset.hudClickThrough = prefs.hudClickThrough ? "on" : "off";
}
