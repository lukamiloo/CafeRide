// Pure draft / validation model for Bike Locker → Rider. Reuses the existing
// preferences unit helpers (weightFromKg / weightToKg / weightUnitLabel) so the
// Bike Locker Rider tab, profile sync and the pop-out HUD share one preference
// source of truth.
import {
  weightFromKg,
  weightToKg,
  weightUnitLabel,
  type Units,
  type UserPreferences,
} from "../../app/preferences";
import type { ProfileVisibility } from "../../../../desktop/electron/profile-contract";

export const FTP_MIN_W = 50;
export const FTP_MAX_W = 600;
export const WEIGHT_MIN_KG = 30;
export const WEIGHT_MAX_KG = 250;
export const RIDER_NAME_MAX = 32;

export interface RiderDraft {
  riderName: string;
  units: Units;
  weightText: string;
  ftpText: string;
  visibility: ProfileVisibility;
  leaderboardOptOut: boolean;
}

export interface RiderFieldErrors {
  weight: string | null;
  ftp: string | null;
}

export interface RiderWeightRange {
  min: number;
  max: number;
  step: number;
  unit: string;
}

export interface RiderPreferencesPatch {
  riderName: string;
  units: Units;
  weightKg: number;
  ftpW: number;
  visibility: ProfileVisibility;
  leaderboardOptOut: boolean;
}

export type RiderValidation =
  | { ok: true; patch: RiderPreferencesPatch }
  | { ok: false; errors: RiderFieldErrors };

export function sanitizeRiderName(value: string): string {
  return value.replace(/[\r\n]/g, " ").slice(0, RIDER_NAME_MAX);
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clampWeightKg(kg: number): number {
  return round1(Math.max(WEIGHT_MIN_KG, Math.min(WEIGHT_MAX_KG, kg)));
}

// Bounds mirror the preferences clamps (30–250 kg, 50–600 W). The imperial
// range is the exact display equivalent of 30–250 kg rounded to one decimal
// (66.1–551.2 lb), so a saved weight at either limit never reads as invalid
// after switching units.
export function riderWeightRange(units: Units): RiderWeightRange {
  if (units === "imperial") {
    return {
      min: round1(weightFromKg(WEIGHT_MIN_KG, "imperial")),
      max: round1(weightFromKg(WEIGHT_MAX_KG, "imperial")),
      step: 1,
      unit: weightUnitLabel("imperial"),
    };
  }
  return { min: WEIGHT_MIN_KG, max: WEIGHT_MAX_KG, step: 0.5, unit: weightUnitLabel("metric") };
}

export function formatWeightInput(kg: number, units: Units): string {
  const shown = round1(weightFromKg(kg, units));
  return Number.isFinite(shown) ? String(shown) : "";
}

export function riderDraftFromPreferences(prefs: UserPreferences): RiderDraft {
  return {
    riderName: prefs.riderName,
    units: prefs.units === "imperial" ? "imperial" : "metric",
    weightText: formatWeightInput(prefs.weightKg, prefs.units),
    ftpText: String(prefs.ftpW),
    visibility:
      prefs.visibility === "private" || prefs.visibility === "public"
        ? prefs.visibility
        : "friends",
    leaderboardOptOut: prefs.leaderboardOptOut === true,
  };
}

export function validateRiderWeight(
  text: string,
  units: Units,
): { ok: true; kg: number } | { ok: false; error: string } {
  const range = riderWeightRange(units);
  const trimmed = text.trim();
  const typed = Number(trimmed);
  if (trimmed === "" || !Number.isFinite(typed)) {
    return { ok: false, error: `Enter a weight between ${range.min} and ${range.max} ${range.unit}.` };
  }
  if (typed < range.min || typed > range.max) {
    return { ok: false, error: `Weight must be between ${range.min} and ${range.max} ${range.unit}.` };
  }
  return { ok: true, kg: clampWeightKg(weightToKg(typed, units)) };
}

export function validateRiderFtp(
  text: string,
): { ok: true; ftpW: number } | { ok: false; error: string } {
  const trimmed = text.trim();
  const typed = Number(trimmed);
  if (trimmed === "" || !Number.isFinite(typed)) {
    return { ok: false, error: `Enter an FTP between ${FTP_MIN_W} and ${FTP_MAX_W} W.` };
  }
  if (typed < FTP_MIN_W || typed > FTP_MAX_W) {
    return { ok: false, error: `FTP must be between ${FTP_MIN_W} and ${FTP_MAX_W} W.` };
  }
  return { ok: true, ftpW: Math.round(typed) };
}

export function riderDraftErrors(draft: RiderDraft): RiderFieldErrors {
  const weight = validateRiderWeight(draft.weightText, draft.units);
  const ftp = validateRiderFtp(draft.ftpText);
  return {
    weight: weight.ok ? null : weight.error,
    ftp: ftp.ok ? null : ftp.error,
  };
}

export function validateRiderDraft(draft: RiderDraft): RiderValidation {
  const units: Units = draft.units === "imperial" ? "imperial" : "metric";
  const weight = validateRiderWeight(draft.weightText, units);
  const ftp = validateRiderFtp(draft.ftpText);
  if (!weight.ok || !ftp.ok) {
    return {
      ok: false,
      errors: {
        weight: weight.ok ? null : weight.error,
        ftp: ftp.ok ? null : ftp.error,
      },
    };
  }
  return {
    ok: true,
    patch: {
      riderName: sanitizeRiderName(draft.riderName),
      units,
      weightKg: weight.kg,
      ftpW: ftp.ftpW,
      visibility:
        draft.visibility === "private" || draft.visibility === "public"
          ? draft.visibility
          : "friends",
      leaderboardOptOut: draft.leaderboardOptOut === true,
    },
  };
}

// Switching units converts the weight currently in the field (like Settings'
// units toggle) so the physical weight stays the same; it is still a draft
// until Save. Non-numeric text is kept so the inline error stays meaningful.
export function changeRiderDraftUnits(draft: RiderDraft, nextUnits: Units): RiderDraft {
  if (draft.units === nextUnits) return draft;
  const trimmed = draft.weightText.trim();
  const typed = Number(trimmed);
  let weightText = draft.weightText;
  if (trimmed !== "" && Number.isFinite(typed)) {
    const kg = clampWeightKg(weightToKg(typed, draft.units));
    weightText = formatWeightInput(kg, nextUnits);
  }
  return { ...draft, units: nextUnits, weightText };
}

function sameNumericText(a: string, b: string): boolean {
  const ta = a.trim();
  const tb = b.trim();
  if (ta === tb) return true;
  if (ta === "" || tb === "") return false;
  const na = Number(ta);
  const nb = Number(tb);
  return Number.isFinite(na) && Number.isFinite(nb) && na === nb;
}

export function riderDraftDirty(draft: RiderDraft, baseline: RiderDraft): boolean {
  return (
    draft.riderName !== baseline.riderName ||
    draft.units !== baseline.units ||
    !sameNumericText(draft.weightText, baseline.weightText) ||
    !sameNumericText(draft.ftpText, baseline.ftpText) ||
    draft.visibility !== baseline.visibility ||
    draft.leaderboardOptOut !== baseline.leaderboardOptOut
  );
}
