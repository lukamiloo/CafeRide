// User preferences (rider profile, units, ride view, HUD options).
// Stored in localStorage on this computer; the dashboard mirrors updates to the
// pop-out HUD through Electron IPC so both windows stay in sync in dev and
// packaged builds. Sensor selections remain owned by the backend prefs file.

export type Units = "metric" | "imperial";
export type CameraPreference = "chase" | "side";

export interface UserPreferences {
  riderName: string;
  units: Units;
  weightKg: number;
  ftpW: number;
  camera: CameraPreference;
  hudCadeCam: boolean;
}

export const PREFERENCES_STORAGE_KEY = "caferide.preferences.v1";
export const LEGACY_CAMERA_KEY = "caferide.trail.camera";
export const PREFERENCES_EVENT = "caferide:preferences";

export const DEFAULT_PREFERENCES: UserPreferences = {
  riderName: "",
  units: "metric",
  weightKg: 75,
  ftpW: 200,
  camera: "chase",
  hudCadeCam: true,
};

const KM_PER_MILE = 1.609344;
const KG_PER_LB = 0.45359237;
const MPS_TO_MPH = 2.2369362920544;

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
  return {
    riderName: name,
    units: r.units === "imperial" ? "imperial" : "metric",
    weightKg: Math.round(weight * 10) / 10,
    ftpW: ftp,
    camera: r.camera === "side" ? "side" : "chase",
    hudCadeCam: r.hudCadeCam !== false,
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
  // Migrate the older standalone trail camera key if no camera pref exists yet.
  if (raw.camera !== "chase" && raw.camera !== "side") {
    try {
      const legacy = window.localStorage.getItem(LEGACY_CAMERA_KEY);
      if (legacy === "chase" || legacy === "side") raw = { ...raw, camera: legacy };
    } catch {
      // ignore
    }
  }
  return normalizePreferences(raw);
}

export function savePreferences(prefs: UserPreferences): UserPreferences {
  const normalized = normalizePreferences(prefs);
  const json = JSON.stringify(normalized);
  try {
    window.localStorage.setItem(PREFERENCES_STORAGE_KEY, json);
    window.localStorage.setItem(LEGACY_CAMERA_KEY, normalized.camera);
  } catch {
    // Persisting is best-effort; still apply the change in memory.
  }
  window.dispatchEvent(
    new CustomEvent<UserPreferences>(PREFERENCES_EVENT, { detail: normalized }),
  );
  // Keep an already-open pop-out HUD in sync (no-op in a plain browser/HUD page).
  const bridge = (window as { caferide?: { syncHudPreferences?: (value: string) => void } })
    .caferide;
  bridge?.syncHudPreferences?.(json);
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

export function preferencesJson(): string {
  return JSON.stringify(loadPreferences());
}

export function parsePreferencesJson(json: string): UserPreferences | null {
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

export function weightUnitLabel(units: Units): string {
  return units === "imperial" ? "lb" : "kg";
}

export function weightFromKg(kg: number, units: Units): number {
  return units === "imperial" ? kg / KG_PER_LB : kg;
}

export function weightToKg(value: number, units: Units): number {
  return units === "imperial" ? value * KG_PER_LB : value;
}
