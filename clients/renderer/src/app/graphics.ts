// Graphics preferences catalog + DOM application helpers shared by the
// dashboard, Settings → Graphics and the pop-out HUD. Pure data/helpers with no
// storage or Electron import so both renderer documents can use the same theme
// ids, labels and `data-*` attributes on <html>.

export type ThemeId = "coffee" | "daylight" | "contrast";
export type InterfaceDensity = "comfortable" | "compact";
export type MotionPreference = "system" | "reduce";

export interface ThemeOption {
  id: ThemeId;
  name: string;
  description: string;
  /** Background, panel, accent and text preview colours. */
  swatches: readonly [string, string, string, string];
}

export interface MotionOption {
  id: MotionPreference;
  label: string;
  description: string;
}

export interface GraphicsPreferences {
  theme: ThemeId;
  density: InterfaceDensity;
  crtEffect: boolean;
  motion: MotionPreference;
}

export const THEME_IDS: readonly ThemeId[] = ["coffee", "daylight", "contrast"];
export const DEFAULT_THEME: ThemeId = "coffee";

export const THEMES: readonly ThemeOption[] = [
  {
    id: "coffee",
    name: "Coffee",
    description: "Warm dark arcade palette (default)",
    swatches: ["#090c14", "#182135", "#4fd1c5", "#f1e4cf"],
  },
  {
    id: "daylight",
    name: "Daylight",
    description: "Light cream palette for bright rooms",
    swatches: ["#f4efe4", "#fffdf8", "#0f766e", "#1f2937"],
  },
  {
    id: "contrast",
    name: "High Contrast",
    description: "Bold black, white and cyan for maximum legibility",
    swatches: ["#000000", "#111111", "#7df9ff", "#ffffff"],
  },
];

export const DENSITY_IDS: readonly InterfaceDensity[] = ["comfortable", "compact"];
export const DEFAULT_DENSITY: InterfaceDensity = "comfortable";

export const MOTION_IDS: readonly MotionPreference[] = ["system", "reduce"];
export const DEFAULT_MOTION: MotionPreference = "system";
export const MOTION_OPTIONS: readonly MotionOption[] = [
  {
    id: "system",
    label: "System default",
    description: "Follow your computer's reduced-motion setting",
  },
  {
    id: "reduce",
    label: "Reduce motion",
    description: "Freeze decorative animation across the app and pop-out HUD",
  },
];

export function isThemeId(value: unknown): value is ThemeId {
  return value === "coffee" || value === "daylight" || value === "contrast";
}

export function isInterfaceDensity(value: unknown): value is InterfaceDensity {
  return value === "comfortable" || value === "compact";
}

export function isMotionPreference(value: unknown): value is MotionPreference {
  return value === "system" || value === "reduce";
}

export function themeOption(id: ThemeId): ThemeOption {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}

// Applies theme/density/CRT/motion attributes to a document root. The dashboard
// calls this for its own document; the pop-out HUD calls it for its HUD
// document so both windows re-theme/reduce motion live from the shared
// preferences payload.
export function applyGraphicsPreferences(
  prefs: GraphicsPreferences,
  root: HTMLElement = document.documentElement,
): void {
  root.dataset.theme = prefs.theme;
  root.dataset.density = prefs.density;
  root.dataset.crt = prefs.crtEffect ? "on" : "off";
  root.dataset.motion = prefs.motion;
}
