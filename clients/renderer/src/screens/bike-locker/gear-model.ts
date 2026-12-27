// Pure view-model helpers for Bike Locker → Gear: kind labels, palette,
// draft <-> form conversion, validation mirroring the main-process gear
// contract, unit-aware mileage formatting and sync-strip copy. No DOM or
// window access so the Gear view and unit tests share every rule.
import {
  GEAR_HEX_COLOR_RE,
  GEAR_KINDS,
  GEAR_LIMITS,
  type GearKind,
  type LocalGear,
} from "../../../../desktop/electron/activity-contract";
import type {
  GearError,
  GearSaveInput,
} from "../../../../desktop/electron/gear-contract";
import type { SyncStatus } from "../../../../desktop/electron/sync-contract";
import type { Units } from "../../app/preferences";
import { formatDistance } from "./history-model";
import {
  failedGearLabel,
  pendingGearLabel,
  syncRelativeTime,
  type SyncTone,
} from "./sync-model";

export const GEAR_KIND_LABELS: Record<GearKind, string> = {
  bike: "Bike",
  shoes: "Shoes",
  trainer: "Trainer",
  other: "Other",
};

export interface GearKindOption {
  id: GearKind;
  label: string;
}

export const GEAR_KIND_OPTIONS: readonly GearKindOption[] = GEAR_KINDS.map((id) => ({
  id,
  label: GEAR_KIND_LABELS[id],
}));

export function gearKindLabel(kind: GearKind): string {
  return GEAR_KIND_LABELS[kind] ?? "Bike";
}

export interface GearColorSwatch {
  hex: string;
  label: string;
}

// Arcade-friendly accents that read well on the dark panels.
export const GEAR_COLOR_PALETTE: readonly GearColorSwatch[] = [
  { hex: "#fb7185", label: "Rose" },
  { hex: "#f6c85f", label: "Amber" },
  { hex: "#4fd1c5", label: "Teal" },
  { hex: "#8fb6ff", label: "Sky" },
  { hex: "#c4b5fd", label: "Violet" },
  { hex: "#f97316", label: "Orange" },
  { hex: "#f1e4cf", label: "Cream" },
  { hex: "#64748b", label: "Slate" },
];

// Lowercased #rrggbb or null for empty/invalid input (mirrors main validation).
export function normalizeHexColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!GEAR_HEX_COLOR_RE.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

export function gearBrandModel(gear: Pick<LocalGear, "brand" | "model">): string {
  const parts = [gear.brand, gear.model]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter((part) => part.length > 0);
  return parts.join(" · ");
}

// Mileage is derived on read from linked rides, so it updates as soon as a
// ride is recorded or synced (metric km / imperial mi via shared formatting).
export function gearMileageText(gear: Pick<LocalGear, "totalMileageM">, units: Units, digits = 1): string {
  return formatDistance(gear.totalMileageM, units, digits);
}

export function gearRideCountLabel(count: number): string {
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  return n === 1 ? "1 ride" : `${n.toLocaleString("en-US")} rides`;
}

export function gearMileageDetail(gear: Pick<LocalGear, "totalMileageM" | "rideCount">, units: Units): string {
  return `${gearMileageText(gear, units, 1)} · ${gearRideCountLabel(gear.rideCount)}`;
}

export function gearStatusLabel(gear: Pick<LocalGear, "isDefault" | "retiredAt">): string {
  if (gear.retiredAt !== null) return "Retired";
  if (gear.isDefault) return "Default";
  return "Active";
}

export function gearErrorMessage(error: GearError, fallback: string): string {
  if (!error || typeof error !== "object") return fallback;
  switch (error.code) {
    case "not_found":
      return "That gear item no longer exists.";
    case "unavailable":
      return "Gear storage is unavailable right now.";
    case "invalid_input":
      return typeof error.message === "string" && error.message.trim().length > 0
        ? error.message
        : fallback;
    default:
      return fallback;
  }
}

// ---- Draft / validation ------------------------------------------------------

export interface GearDraft {
  name: string;
  kind: GearKind;
  brand: string;
  model: string;
  color: string;
  isDefault: boolean;
  retired: boolean;
}

export interface GearFieldErrors {
  name: string | null;
  brand: string | null;
  model: string | null;
  color: string | null;
  retired: string | null;
}

export const EMPTY_GEAR_ERRORS: GearFieldErrors = {
  name: null,
  brand: null,
  model: null,
  color: null,
  retired: null,
};

export interface GearTouched {
  name: boolean;
  brand: boolean;
  model: boolean;
  color: boolean;
  retired: boolean;
}

export const UNTOUCHED_GEAR: GearTouched = {
  name: false,
  brand: false,
  model: false,
  color: false,
  retired: false,
};

export function newGearDraft(hasActiveDefault: boolean): GearDraft {
  return {
    name: "",
    kind: "bike",
    brand: "",
    model: "",
    color: "",
    // The first active gear (or any gear added before a default exists) is
    // offered as the default so new rides link to it right away.
    isDefault: !hasActiveDefault,
    retired: false,
  };
}

export function gearDraftFromGear(gear: LocalGear): GearDraft {
  return {
    name: gear.name,
    kind: gear.kind,
    brand: gear.brand ?? "",
    model: gear.model ?? "",
    color: gear.color ?? "",
    isDefault: gear.isDefault,
    retired: gear.retiredAt !== null,
  };
}

export function gearDraftErrors(draft: GearDraft): GearFieldErrors {
  const name = draft.name.trim();
  const brand = draft.brand.trim();
  const model = draft.model.trim();
  const color = draft.color.trim();
  const errors: GearFieldErrors = { ...EMPTY_GEAR_ERRORS };
  if (name.length === 0) errors.name = "Give your gear a name.";
  else if (name.length > GEAR_LIMITS.nameChars) {
    errors.name = `Keep the name to ${GEAR_LIMITS.nameChars} characters or fewer.`;
  }
  if (brand.length > GEAR_LIMITS.brandChars) {
    errors.brand = `Keep the brand to ${GEAR_LIMITS.brandChars} characters or fewer.`;
  }
  if (model.length > GEAR_LIMITS.modelChars) {
    errors.model = `Keep the model to ${GEAR_LIMITS.modelChars} characters or fewer.`;
  }
  if (color.length > 0 && normalizeHexColor(color) === null) {
    errors.color = "Use a hex color like #4fd1c5, or leave it empty.";
  }
  if (draft.retired && draft.isDefault) {
    errors.retired = "Retired gear can't be the default.";
  }
  return errors;
}

export type GearDraftValidation =
  | { ok: true; input: GearSaveInput }
  | { ok: false; errors: GearFieldErrors };

export function validateGearDraft(draft: GearDraft, id?: string | null): GearDraftValidation {
  const errors = gearDraftErrors(draft);
  if (
    errors.name !== null ||
    errors.brand !== null ||
    errors.model !== null ||
    errors.color !== null ||
    errors.retired !== null
  ) {
    return { ok: false, errors };
  }
  const brand = draft.brand.trim();
  const model = draft.model.trim();
  const input: GearSaveInput = {
    name: draft.name.trim(),
    kind: draft.kind,
    brand: brand.length > 0 ? brand : null,
    model: model.length > 0 ? model : null,
    color: normalizeHexColor(draft.color),
    isDefault: draft.isDefault && !draft.retired,
    retired: draft.retired,
  };
  if (typeof id === "string" && id.length > 0) input.id = id;
  return { ok: true, input };
}

// Toggling "Retired" on clears "Default" (cloud/local constraint); toggling
// "Default" on clears "Retired".
export function applyRetiredToggle(draft: GearDraft, retired: boolean): GearDraft {
  return retired
    ? { ...draft, retired: true, isDefault: false }
    : { ...draft, retired: false };
}

export function applyDefaultToggle(draft: GearDraft, isDefault: boolean): GearDraft {
  return isDefault
    ? { ...draft, isDefault: true, retired: false }
    : { ...draft, isDefault: false };
}

// ---- Sync strip copy ---------------------------------------------------------

export interface GearSyncModel {
  text: string;
  tone: SyncTone;
  showAction: boolean;
  actionLabel: string;
  actionDisabled: boolean;
  busy: boolean;
}

export const GEAR_SYNC_SIGNED_OUT_NOTE = "Saved on this device · cloud sync when signed in";
export const GEAR_SYNC_SIGNED_IN_NOTE = "Signed in · gear syncs with your account";

// Gear tab sync note: signed out (or without a sync bridge) explains local
// saving; signed in reflects gear pending/failed/syncing/offline state and
// offers Sync now. Rides copy stays in History/Account.
export function gearSyncModel(input: {
  status: SyncStatus | null;
  signedIn: boolean;
  hasSyncBridge: boolean;
  requestBusy: boolean;
  requestError: string | null;
  nowMs: number;
}): GearSyncModel {
  const canSync = input.signedIn && input.hasSyncBridge;
  if (input.requestBusy) {
    return {
      text: "Syncing gear…",
      tone: "busy",
      showAction: canSync,
      actionLabel: "Syncing…",
      actionDisabled: true,
      busy: true,
    };
  }
  if (input.requestError) {
    return {
      text: input.requestError,
      tone: "error",
      showAction: canSync,
      actionLabel: "Retry sync",
      actionDisabled: false,
      busy: false,
    };
  }
  if (!input.signedIn) {
    return {
      text: GEAR_SYNC_SIGNED_OUT_NOTE,
      tone: "local",
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    };
  }
  if (!input.hasSyncBridge) {
    return {
      text: GEAR_SYNC_SIGNED_IN_NOTE,
      tone: "ok",
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    };
  }
  const status = input.status;
  if (!status) {
    return {
      text: "Checking sync status…",
      tone: "local",
      showAction: true,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    };
  }
  const pendingGear = Math.max(0, Math.floor(status.pendingGearCount ?? 0));
  const failedGear = Math.max(0, Math.floor(status.failedGearCount ?? 0));
  const action = (tone: SyncTone): Pick<GearSyncModel, "showAction" | "actionLabel" | "actionDisabled" | "busy"> => {
    const syncing = status.state === "syncing";
    return {
      showAction: true,
      actionLabel: syncing ? "Syncing…" : tone === "error" ? "Retry sync" : "Sync now",
      actionDisabled: syncing,
      busy: syncing,
    };
  };
  if (!status.signedIn || !status.configured) {
    return {
      text: GEAR_SYNC_SIGNED_OUT_NOTE,
      tone: "local",
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    };
  }
  switch (status.state) {
    case "syncing":
      return { text: "Syncing gear…", tone: "busy", ...action("busy") };
    case "synced": {
      const when = syncRelativeTime(status.lastSyncedAt ?? status.lastRunAt, input.nowMs);
      return { text: when ? `Synced · ${when}` : "Synced", tone: "ok", ...action("ok") };
    }
    case "offline":
      return {
        text:
          pendingGear > 0
            ? `Offline · ${pendingGearLabel(pendingGear)}`
            : (status.lastError ?? "Offline — will retry"),
        tone: "warn",
        ...action("warn"),
      };
    case "error":
      return {
        text:
          failedGear > 0
            ? failedGearLabel(failedGear)
            : (status.lastError ?? "Couldn't sync gear right now"),
        tone: "error",
        ...action("error"),
      };
    case "idle":
    default:
      if (pendingGear > 0) {
        return { text: pendingGearLabel(pendingGear), tone: "warn", ...action("warn") };
      }
      return { text: "Connected", tone: "ok", ...action("ok") };
  }
}
