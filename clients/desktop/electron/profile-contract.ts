// Shared rider-profile contract: IPC channel names, local profile view type,
// save-input validation/normalization and the typed preload bridge surface.
// Pure TypeScript with zero Electron/Supabase imports so main, preload (type
// only) and the Vite renderer share one definition.
//
// The profile mirrors the editable subset of public.profiles: display name,
// handle, weight, FTP, units, default visibility, leaderboard opt-out and the
// versioned appearance document. Avatar/region/height/birth year/max HR are
// not editable in Bike Locker yet and are intentionally not overwritten.
import {
  DEFAULT_APPEARANCE,
  appearanceEquals,
  normalizeAppearance,
  validateAppearanceInput,
  type RiderAppearance,
} from "./appearance-contract";

export const PROFILE_CHANNELS = {
  getState: "profile:get-state",
  save: "profile:save",
  changed: "profile:changed",
} as const;

export type ProfileChannel = (typeof PROFILE_CHANNELS)[keyof typeof PROFILE_CHANNELS];

export type ProfileVisibility = "friends" | "private" | "public";
export type ProfileUnits = "metric" | "imperial";
export type ProfileUploadState = "local" | "pending" | "synced" | "failed";
export type ProfileOrigin = "local" | "cloud";

export const PROFILE_VISIBILITIES: readonly ProfileVisibility[] = [
  "friends",
  "private",
  "public",
];

export const PROFILE_UNITS: readonly ProfileUnits[] = ["metric", "imperial"];

export const PROFILE_LIMITS = {
  displayNameChars: 60,
  // Mirrors public.profiles constraints; the local UI clamps tighter (30-250
  // kg, 50-600 W) to match existing preferences.
  weightMinKg: 30,
  weightMaxKg: 250,
  ftpMinW: 50,
  ftpMaxW: 600,
} as const;

export const PROFILE_HANDLE_RE = /^[a-z0-9_]{3,24}$/;

export interface LocalProfile {
  // Scope key: "guest" while signed out, or the account UUID.
  scope: string;
  userId: string | null;
  handle: string | null;
  displayName: string;
  avatarKey: string | null;
  weightKg: number;
  ftpW: number;
  units: ProfileUnits;
  visibility: ProfileVisibility;
  leaderboardOptOut: boolean;
  appearance: RiderAppearance;
  origin: ProfileOrigin;
  uploadState: ProfileUploadState;
  cloudUpdatedAt: string | null;
  syncedAt: string | null;
  claimedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface NormalizedProfileFields {
  displayName: string;
  handle: string | null;
  weightKg: number;
  ftpW: number;
  units: ProfileUnits;
  visibility: ProfileVisibility;
  leaderboardOptOut: boolean;
  appearance: RiderAppearance;
}

export const DEFAULT_PROFILE_FIELDS: NormalizedProfileFields = {
  displayName: "",
  handle: null,
  weightKg: 75,
  ftpW: 200,
  units: "metric",
  visibility: "friends",
  leaderboardOptOut: false,
  appearance: DEFAULT_APPEARANCE,
};

export interface ProfileSaveInput {
  displayName?: string;
  handle?: string | null;
  weightKg?: number;
  ftpW?: number;
  units?: ProfileUnits;
  visibility?: ProfileVisibility;
  leaderboardOptOut?: boolean;
  appearance?: unknown;
}

export interface ProfileError {
  code: "invalid_input" | "unavailable" | "storage_error";
  message: string;
}

export interface ProfileSnapshot {
  profile: LocalProfile | null;
  signedIn: boolean;
}

export type ProfileGetResult =
  | { ok: true; profile: LocalProfile | null; signedIn: boolean }
  | { ok: false; error: ProfileError };

export type ProfileSaveResult =
  | { ok: true; profile: LocalProfile }
  | { ok: false; error: ProfileError };

// Bridge exposed as `window.caferide.profile` by the preload script.
export interface CaferideProfileBridge {
  getState(): Promise<ProfileGetResult>;
  save(input: ProfileSaveInput): Promise<ProfileSaveResult>;
  onChange(callback: (snapshot: ProfileSnapshot) => void): () => void;
}

export type ProfileInputError = { ok: false; error: string };

export type NormalizeProfilePatchResult =
  | { ok: true; patch: Partial<NormalizedProfileFields> }
  | ProfileInputError;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

const CONTROL_RE = /[\u0000-\u001f\u007f]+/g;

export function normalizeProfileHandle(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim().replace(/^@+/, "").toLowerCase();
  if (trimmed.length === 0) return null;
  return PROFILE_HANDLE_RE.test(trimmed) ? trimmed : null;
}

export function normalizeProfileVisibility(value: unknown): ProfileVisibility | null {
  return value === "friends" || value === "private" || value === "public" ? value : null;
}

export function normalizeProfileUnits(value: unknown): ProfileUnits | null {
  return value === "metric" || value === "imperial" ? value : null;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

// Validates an untrusted renderer/IPC payload and returns only the provided
// normalized fields (patch). Unknown keys are ignored; known fields are strict
// so an invalid value is rejected instead of silently wiped.
export function normalizeProfilePatch(value: unknown): NormalizeProfilePatchResult {
  if (!isPlainObject(value)) {
    return { ok: false, error: "Profile must be an object." };
  }
  const patch: Partial<NormalizedProfileFields> = {};

  if (value.displayName !== undefined) {
    if (typeof value.displayName !== "string") {
      return { ok: false, error: "displayName must be text." };
    }
    const cleaned = value.displayName.replace(CONTROL_RE, " ");
    if (cleaned.length > PROFILE_LIMITS.displayNameChars) {
      return {
        ok: false,
        error: `Keep the display name to ${PROFILE_LIMITS.displayNameChars} characters or fewer.`,
      };
    }
    patch.displayName = cleaned;
  }

  if (value.handle !== undefined) {
    if (value.handle === null || value.handle === "") {
      patch.handle = null;
    } else if (typeof value.handle !== "string") {
      return { ok: false, error: "handle must be text or null." };
    } else {
      const trimmed = value.handle.trim().replace(/^@+/, "").toLowerCase();
      if (!PROFILE_HANDLE_RE.test(trimmed)) {
        return {
          ok: false,
          error: "Handle must be 3–24 lowercase letters, digits or underscores.",
        };
      }
      patch.handle = trimmed;
    }
  }

  if (value.weightKg !== undefined) {
    if (
      typeof value.weightKg !== "number" ||
      !Number.isFinite(value.weightKg) ||
      value.weightKg < PROFILE_LIMITS.weightMinKg ||
      value.weightKg > PROFILE_LIMITS.weightMaxKg
    ) {
      return {
        ok: false,
        error: `Weight must be between ${PROFILE_LIMITS.weightMinKg} and ${PROFILE_LIMITS.weightMaxKg} kg.`,
      };
    }
    patch.weightKg = round1(value.weightKg);
  }

  if (value.ftpW !== undefined) {
    if (
      typeof value.ftpW !== "number" ||
      !Number.isFinite(value.ftpW) ||
      value.ftpW < PROFILE_LIMITS.ftpMinW ||
      value.ftpW > PROFILE_LIMITS.ftpMaxW
    ) {
      return {
        ok: false,
        error: `FTP must be between ${PROFILE_LIMITS.ftpMinW} and ${PROFILE_LIMITS.ftpMaxW} W.`,
      };
    }
    patch.ftpW = Math.round(value.ftpW);
  }

  if (value.units !== undefined) {
    const units = normalizeProfileUnits(value.units);
    if (!units) return { ok: false, error: "units must be metric or imperial." };
    patch.units = units;
  }

  if (value.visibility !== undefined) {
    const visibility = normalizeProfileVisibility(value.visibility);
    if (!visibility) {
      return { ok: false, error: "visibility must be friends, private or public." };
    }
    patch.visibility = visibility;
  }

  if (value.leaderboardOptOut !== undefined) {
    if (typeof value.leaderboardOptOut !== "boolean") {
      return { ok: false, error: "leaderboardOptOut must be a boolean." };
    }
    patch.leaderboardOptOut = value.leaderboardOptOut;
  }

  if (value.appearance !== undefined) {
    const appearance = validateAppearanceInput(value.appearance);
    if (!appearance.ok) return { ok: false, error: appearance.error };
    patch.appearance = appearance.value;
  }

  return { ok: true, patch };
}

// True when a guest profile has user-authored values worth claiming on the
// next sign-in (differs from untouched preferences defaults).
export function guestProfileHasLocalEdits(profile: {
  displayName: string;
  handle: string | null;
  weightKg: number;
  ftpW: number;
  units: ProfileUnits;
  visibility: ProfileVisibility;
  leaderboardOptOut: boolean;
  appearance: RiderAppearance;
}): boolean {
  const defaults = DEFAULT_PROFILE_FIELDS;
  return (
    profile.displayName.trim().length > 0 ||
    (profile.handle !== null && profile.handle.length > 0) ||
    profile.weightKg !== defaults.weightKg ||
    profile.ftpW !== defaults.ftpW ||
    profile.units !== defaults.units ||
    profile.visibility !== defaults.visibility ||
    profile.leaderboardOptOut !== defaults.leaderboardOptOut ||
    !appearanceEquals(normalizeAppearance(profile.appearance), defaults.appearance)
  );
}

export function profileMatchesDefaultFields(fields: NormalizedProfileFields): boolean {
  return (
    !guestProfileHasLocalEdits({
      displayName: fields.displayName,
      handle: fields.handle,
      weightKg: fields.weightKg,
      ftpW: fields.ftpW,
      units: fields.units,
      visibility: fields.visibility,
      leaderboardOptOut: fields.leaderboardOptOut,
      appearance: fields.appearance,
    })
  );
}
