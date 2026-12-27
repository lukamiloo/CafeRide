// Pure view-model helpers for Bike Locker → Appearance: colour slots, palette,
// draft <-> versioned appearance document and inline validation mirroring the
// shared appearance contract. No DOM or window access so the view and tests
// share every rule.
import {
  APPEARANCE_ERROR_MESSAGE,
  APPEARANCE_PALETTE,
  APPEARANCE_SLOTS,
  APPEARANCE_VERSION,
  DEFAULT_APPEARANCE,
  appearanceEquals,
  normalizeAppearance,
  normalizeAppearanceHex,
  type AppearanceGroup,
  type AppearanceSlot,
  type RiderAppearance,
} from "../../../../desktop/electron/appearance-contract";

export { APPEARANCE_PALETTE, APPEARANCE_SLOTS };

export type AppearanceDraft = Record<AppearanceSlot, string>;
export type AppearanceErrors = Record<AppearanceSlot, string | null>;
export type AppearanceTouched = Record<AppearanceSlot, boolean>;

export const APPEARANCE_FIELD_IDS: Record<AppearanceSlot, string> = {
  jersey: "locker-appearance-jersey",
  helmet: "locker-appearance-helmet",
  shorts: "locker-appearance-shorts",
  frame: "locker-appearance-frame",
  accent: "locker-appearance-accent",
  wheels: "locker-appearance-wheels",
};

export const APPEARANCE_LABELS: Record<AppearanceSlot, string> = {
  jersey: "Jersey",
  helmet: "Helmet",
  shorts: "Shorts",
  frame: "Frame",
  accent: "Accent",
  wheels: "Wheels",
};

export const APPEARANCE_GROUPS: readonly {
  id: AppearanceGroup;
  title: string;
  description: string;
  slots: AppearanceSlot[];
}[] = [
  {
    id: "rider",
    title: "Rider colours",
    description: "Cade's jersey, helmet and shorts.",
    slots: ["jersey", "helmet", "shorts"],
  },
  {
    id: "bike",
    title: "Bike colours",
    description: "Frame, accent details and wheels.",
    slots: ["frame", "accent", "wheels"],
  },
];

export function appearanceDraftFromAppearance(appearance: unknown): AppearanceDraft {
  const normalized = normalizeAppearance(appearance);
  return {
    jersey: normalized.rider.jersey,
    helmet: normalized.rider.helmet,
    shorts: normalized.rider.shorts,
    frame: normalized.bike.frame,
    accent: normalized.bike.accent,
    wheels: normalized.bike.wheels,
  };
}

export function defaultAppearanceDraft(): AppearanceDraft {
  return appearanceDraftFromAppearance(DEFAULT_APPEARANCE);
}

export function appearanceDraftToDocument(draft: AppearanceDraft): RiderAppearance {
  return {
    version: APPEARANCE_VERSION,
    rider: {
      jersey: draft.jersey,
      helmet: draft.helmet,
      shorts: draft.shorts,
    },
    bike: {
      frame: draft.frame,
      accent: draft.accent,
      wheels: draft.wheels,
    },
  };
}

export function appearanceDraftErrors(draft: AppearanceDraft): AppearanceErrors {
  const errors: AppearanceErrors = {
    jersey: null,
    helmet: null,
    shorts: null,
    frame: null,
    accent: null,
    wheels: null,
  };
  for (const meta of APPEARANCE_SLOTS) {
    const value = draft[meta.slot];
    if (normalizeAppearanceHex(value) === null) {
      errors[meta.slot] = APPEARANCE_ERROR_MESSAGE;
    }
  }
  return errors;
}

export type AppearanceValidation =
  | { ok: true; appearance: RiderAppearance }
  | { ok: false; errors: AppearanceErrors };

export function validateAppearanceDraft(draft: AppearanceDraft): AppearanceValidation {
  const errors = appearanceDraftErrors(draft);
  if (Object.values(errors).some((error) => error !== null)) {
    return { ok: false, errors };
  }
  const appearance = appearanceDraftToDocument(draft);
  for (const meta of APPEARANCE_SLOTS) {
    const hex = normalizeAppearanceHex(draft[meta.slot]);
    if (hex === null) {
      return { ok: false, errors: { ...errors, [meta.slot]: APPEARANCE_ERROR_MESSAGE } };
    }
    if (meta.group === "rider") {
      (appearance.rider as unknown as Record<string, string>)[meta.slot] = hex;
    } else {
      (appearance.bike as unknown as Record<string, string>)[meta.slot] = hex;
    }
  }
  return { ok: true, appearance };
}

export function appearanceDraftDirty(
  draft: AppearanceDraft,
  baseline: AppearanceDraft,
): boolean {
  return APPEARANCE_SLOTS.some((meta) => {
    const a = normalizeAppearanceHex(draft[meta.slot]) ?? draft[meta.slot].trim().toLowerCase();
    const b = normalizeAppearanceHex(baseline[meta.slot]) ?? baseline[meta.slot].trim().toLowerCase();
    return a !== b;
  });
}

export function appearanceDraftEqualsDocument(
  draft: AppearanceDraft,
  appearance: RiderAppearance,
): boolean {
  return appearanceEquals(normalizeAppearance(appearanceDraftToDocument(draft)), appearance);
}

export function isDefaultAppearanceDraft(draft: AppearanceDraft): boolean {
  return appearanceEquals(normalizeAppearance(appearanceDraftToDocument(draft)), DEFAULT_APPEARANCE);
}

export function applySwatch(draft: AppearanceDraft, slot: AppearanceSlot, hex: string): AppearanceDraft {
  return { ...draft, [slot]: hex.trim().toLowerCase() };
}

// Preview document for a partially typed draft: invalid slots fall back to the
// current saved/default value so the live preview never breaks while typing.
export function previewAppearance(
  draft: AppearanceDraft,
  fallback: RiderAppearance,
): RiderAppearance {
  const base = normalizeAppearance(fallback);
  return {
    version: APPEARANCE_VERSION,
    rider: {
      jersey: normalizeAppearanceHex(draft.jersey) ?? base.rider.jersey,
      helmet: normalizeAppearanceHex(draft.helmet) ?? base.rider.helmet,
      shorts: normalizeAppearanceHex(draft.shorts) ?? base.rider.shorts,
    },
    bike: {
      frame: normalizeAppearanceHex(draft.frame) ?? base.bike.frame,
      accent: normalizeAppearanceHex(draft.accent) ?? base.bike.accent,
      wheels: normalizeAppearanceHex(draft.wheels) ?? base.bike.wheels,
    },
  };
}
