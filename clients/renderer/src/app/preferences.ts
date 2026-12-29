// User preferences (rider profile, units, HUD options, graphics).
// Stored in localStorage on this computer; the dashboard mirrors updates to the
// pop-out HUD through Electron IPC so both windows stay in sync in dev and
// packaged builds. Sensor selections remain owned by the backend prefs file.
import {
  asPreferencesJson,
  type HudPreferencesJson,
} from "../../../desktop/electron/hud-contract";
import {
  PREVENT_SLEEP_DURING_RIDES_DEFAULT,
  normalizePreventSleepDuringRides,
} from "../../../desktop/electron/power-contract";
import {
  DEFAULT_APPEARANCE,
  normalizeAppearance,
  type RiderAppearance,
} from "../../../desktop/electron/appearance-contract";
import type { ProfileVisibility } from "../../../desktop/electron/profile-contract";
import {
  DEFAULT_DENSITY,
  DEFAULT_MOTION,
  DEFAULT_THEME,
  isInterfaceDensity,
  isMotionPreference,
  isThemeId,
  type InterfaceDensity,
  type MotionPreference,
  type ThemeId,
} from "./graphics";
import {
  TRAINER_DIFFICULTY_DEFAULT_PCT,
  clampTrainerDifficultyPct,
} from "./trainer-client";
import {
  HUD_OPACITY_DEFAULT_PCT,
  normalizeHudOpacityPct,
} from "./hud-overlay";
import {
  STRAVA_PROMPT_MODE_DEFAULT,
  normalizeStravaPromptMode,
  type StravaPromptMode,
} from "./strava-prompt-mode";

export type Units = "metric" | "imperial";
export type HudSize = "compact" | "standard" | "large";

export interface UserPreferences {
  riderName: string;
  units: Units;
  weightKg: number;
  ftpW: number;
  // Synced profile privacy defaults (editable in Bike Locker → Rider).
  visibility: ProfileVisibility;
  leaderboardOptOut: boolean;
  // Versioned rider/bike colour document; rendered live in-game and in the HUD.
  appearance: RiderAppearance;
  hudCadeCam: boolean;
  hudSize: HudSize;
  hudNextSet: boolean;
  hudMetrics: boolean;
  hudGradientMap: boolean;
  // Settings → Ride → Pop-out HUD overlay: CSS opacity percentage (60..100),
  // automatic pop-out on ride/workout start, and click-through over videos.
  hudOpacityPct: number;
  hudAutoOpen: boolean;
  hudClickThrough: boolean;
  // Settings → Graphics: theme palette, interface density, CRT scanline
  // overlay and reduced-motion override applied to both the dashboard and the
  // pop-out HUD (plus canvas/scene consumers through app/motion).
  theme: ThemeId;
  density: InterfaceDensity;
  crtEffect: boolean;
  motion: MotionPreference;
  // Settings → Ride: percentage (50..150, default 100) scaling only the grade
  // sent to FTMS simulation mode; routes, HUD grade and ride stats stay true.
  trainerDifficultyPct: number;
  // Settings → Ride: keep the display awake via Electron main-process
  // powerSaveBlocker only while a Free Ride is riding or a workout is
  // running/paused (default on; released on finish/idle/quit).
  preventSleepDuringRides: boolean;
  // Bike Locker → Account → Strava upload: local-only device preference for
  // saved rides while an active Strava connection exists (ask/auto/skip).
  stravaPromptMode: StravaPromptMode;
}

export const PREFERENCES_STORAGE_KEY = "caferide.preferences.v1";
export const PREFERENCES_EVENT = "caferide:preferences";

export const DEFAULT_PREFERENCES: UserPreferences = {
  riderName: "",
  units: "metric",
  weightKg: 75,
  ftpW: 200,
  visibility: "friends",
  leaderboardOptOut: false,
  appearance: DEFAULT_APPEARANCE,
  hudCadeCam: true,
  hudSize: "standard",
  hudNextSet: true,
  hudMetrics: true,
  hudGradientMap: true,
  hudOpacityPct: HUD_OPACITY_DEFAULT_PCT,
  hudAutoOpen: false,
  hudClickThrough: false,
  theme: DEFAULT_THEME,
  density: DEFAULT_DENSITY,
  crtEffect: false,
  motion: DEFAULT_MOTION,
  trainerDifficultyPct: TRAINER_DIFFICULTY_DEFAULT_PCT,
  preventSleepDuringRides: PREVENT_SLEEP_DURING_RIDES_DEFAULT,
  stravaPromptMode: STRAVA_PROMPT_MODE_DEFAULT,
};

const KM_PER_MILE = 1.609344;
const KG_PER_LB = 0.45359237;
const MPS_TO_MPH = 2.2369362920544;
const FEET_PER_METER = 3.28084;

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

// Accepts partial/unknown JSON and returns a complete, safe preference object.
export function normalizePreferences(raw: unknown): UserPreferences {
  const r = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const name =
    typeof r.riderName === "string" ? r.riderName.replace(/[\r\n]/g, " ").slice(0, 32) : "";
  const weight =
    typeof r.weightKg === "number" && Number.isFinite(r.weightKg)
      ? clamp(r.weightKg, 30, 250)
      : DEFAULT_PREFERENCES.weightKg;
  const ftp =
    typeof r.ftpW === "number" && Number.isFinite(r.ftpW)
      ? Math.round(clamp(r.ftpW, 50, 600))
      : DEFAULT_PREFERENCES.ftpW;
  const hudSize: HudSize =
    r.hudSize === "compact" || r.hudSize === "large" ? r.hudSize : "standard";
  const visibility: ProfileVisibility =
    r.visibility === "private" || r.visibility === "public"
      ? r.visibility
      : "friends";
  const theme: ThemeId = isThemeId(r.theme) ? r.theme : DEFAULT_THEME;
  const density: InterfaceDensity = isInterfaceDensity(r.density)
    ? r.density
    : DEFAULT_DENSITY;
  const motion: MotionPreference = isMotionPreference(r.motion)
    ? r.motion
    : DEFAULT_MOTION;
  const trainerDifficultyPct =
    typeof r.trainerDifficultyPct === "number" && Number.isFinite(r.trainerDifficultyPct)
      ? clampTrainerDifficultyPct(r.trainerDifficultyPct)
      : TRAINER_DIFFICULTY_DEFAULT_PCT;
  return {
    riderName: name,
    units: r.units === "imperial" ? "imperial" : "metric",
    weightKg: Math.round(weight * 10) / 10,
    ftpW: ftp,
    visibility,
    leaderboardOptOut: r.leaderboardOptOut === true,
    appearance: normalizeAppearance(r.appearance),
    hudCadeCam: r.hudCadeCam !== false,
    hudSize,
    hudNextSet: r.hudNextSet !== false,
    hudMetrics: r.hudMetrics !== false,
    hudGradientMap: r.hudGradientMap !== false,
    hudOpacityPct: normalizeHudOpacityPct(r.hudOpacityPct),
    hudAutoOpen: r.hudAutoOpen === true,
    hudClickThrough: r.hudClickThrough === true,
    theme,
    density,
    crtEffect: r.crtEffect === true,
    motion,
    trainerDifficultyPct,
    preventSleepDuringRides: normalizePreventSleepDuringRides(r.preventSleepDuringRides),
    stravaPromptMode: normalizeStravaPromptMode(r.stravaPromptMode),
  };
}

export function loadPreferences(): UserPreferences {
  let raw: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(window.localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null");
    if (parsed && typeof parsed === "object") raw = parsed as Record<string, unknown>;
  } catch {
    // localStorage unavailable or corrupt — fall through to defaults.
  }
  return normalizePreferences(raw);
}

export function savePreferences(prefs: UserPreferences): UserPreferences {
  const normalized = normalizePreferences(prefs);
  const json = JSON.stringify(normalized);
  try {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, json);
  } catch {
    // Persisting is best-effort; still apply the change in memory.
  }
  window.dispatchEvent(
    new CustomEvent<UserPreferences>(PREFERENCES_EVENT, { detail: normalized }),
  );
  // Keep an already-open pop-out HUD in sync (no-op in a plain browser/HUD page).
  window.caferide?.syncHudPreferences(json);
  return normalized;
}

export function updatePreferences(patch: Partial<UserPreferences>): UserPreferences {
  return savePreferences({ ...loadPreferences(), ...patch });
}

export function onPreferencesChange(cb: (prefs: UserPreferences) => void): () => void {
  const handler = (ev: Event): void => {
    const detail = (ev as CustomEvent<UserPreferences>).detail;
    cb(detail ?? loadPreferences());
  };
  window.addEventListener(PREFERENCES_EVENT, handler);
  return () => window.removeEventListener(PREFERENCES_EVENT, handler);
}

export function preferencesJson(): HudPreferencesJson {
  return JSON.stringify(loadPreferences());
}

// Push the stored preference document to the Electron main process at boot so
// shell-level consumers (display-sleep prevention) know the saved preference
// before the HUD opens or a ride starts. No-op in a plain browser.
export function syncPreferencesToMain(): void {
  window.caferide?.syncHudPreferences(preferencesJson());
}

export function parsePreferencesJson(value: unknown): UserPreferences | null {
  const json = asPreferencesJson(value);
  if (json === null) return null;
  try {
    return normalizePreferences(JSON.parse(json));
  } catch {
    return null;
  }
}

// ---- Unit conversions / formatting -----------------------------------------

export function displayedSpeed(mps: number, units: Units): number {
  return units === "imperial" ? mps * MPS_TO_MPH : mps * 3.6;
}

export function displayedDistance(meters: number, units: Units): number {
  return units === "imperial" ? meters / 1000 / KM_PER_MILE : meters / 1000;
}

export function speedUnitLabel(units: Units): string {
  return units === "imperial" ? "mph" : "km/h";
}

export function distanceUnitLabel(units: Units): string {
  return units === "imperial" ? "mi" : "km";
}

export function formatSpeedValue(mps: number, units: Units, digits = 1): string {
  return displayedSpeed(Math.max(0, mps), units).toFixed(digits);
}

export function formatDistanceValue(meters: number, units: Units, digits = 2): string {
  return displayedDistance(Math.max(0, meters), units).toFixed(digits);
}

export function elevationUnitLabel(units: Units): string {
  return units === "imperial" ? "ft" : "m";
}

export function formatElevationValue(meters: number, units: Units, digits = 0): string {
  const value = units === "imperial" ? meters * FEET_PER_METER : meters;
  return value.toFixed(digits);
}

export function formatElevation(meters: number, units: Units, digits = 0): string {
  return `${formatElevationValue(meters, units, digits)} ${elevationUnitLabel(units)}`;
}

export function weightUnitLabel(units: Units): string {
  return units === "imperial" ? "lb" : "kg";
}

export function weightFromKg(kg: number, units: Units): number {
  return units === "imperial" ? kg / KG_PER_LB : kg;
}

export function weightToKg(value: number, units: Units): number {
  return units === "imperial" ? value * KG_PER_LB : value;
}
