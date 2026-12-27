// Shared rider/bike appearance contract: versioned colour document, defaults,
// palette swatches and validation. Pure TypeScript with zero runtime imports so
// Electron main, the preload type imports and the Vite renderer share one
// definition.
//
// Document shape (version 1):
//   {
//     "version": 1,
//     "rider": { "jersey": "#f6c85f", "helmet": "#4fd1c5", "shorts": "#1f2937" },
//     "bike": { "frame": "#60a5fa", "accent": "#fb7185", "wheels": "#e5e7eb" }
//   }
// Unknown keys and future document versions are ignored (forward-compatible):
// only the known colour slots are persisted/rendered, each validated as a
// #rrggbb hex colour and normalized to lowercase.

export const APPEARANCE_VERSION = 1;

export type AppearanceGroup = "rider" | "bike";
export type AppearanceSlot =
  | "jersey"
  | "helmet"
  | "shorts"
  | "frame"
  | "accent"
  | "wheels";

export interface RiderColors {
  jersey: string;
  helmet: string;
  shorts: string;
}

export interface BikeColors {
  frame: string;
  accent: string;
  wheels: string;
}

export interface RiderAppearance {
  version: number;
  rider: RiderColors;
  bike: BikeColors;
}

export interface AppearanceSlotMeta {
  slot: AppearanceSlot;
  group: AppearanceGroup;
  label: string;
  hint: string;
}

export const APPEARANCE_SLOTS: readonly AppearanceSlotMeta[] = [
  { slot: "jersey", group: "rider", label: "Jersey", hint: "Cade's torso and sleeve" },
  { slot: "helmet", group: "rider", label: "Helmet", hint: "Coffee-cup lid and head accent" },
  { slot: "shorts", group: "rider", label: "Shorts", hint: "Rider legs" },
  { slot: "frame", group: "bike", label: "Frame", hint: "Bike tubes and chainring" },
  { slot: "accent", group: "bike", label: "Accent", hint: "Hubs, pedals and trim" },
  { slot: "wheels", group: "bike", label: "Wheels", hint: "Wheel rims around the tyres" },
];

// Defaults mirror the documented §8.3 appearance example so a fresh profile
// renders a complete, crisp palette with no empty slots.
export const DEFAULT_APPEARANCE: RiderAppearance = {
  version: APPEARANCE_VERSION,
  rider: {
    jersey: "#f6c85f",
    helmet: "#4fd1c5",
    shorts: "#1f2937",
  },
  bike: {
    frame: "#60a5fa",
    accent: "#fb7185",
    wheels: "#e5e7eb",
  },
};

export interface AppearanceSwatch {
  hex: string;
  label: string;
}

// Arcade-friendly palette that reads well against every biome. Any valid
// #rrggbb hex colour is also accepted, so the palette is a quick-pick aid
// rather than a hard limit for custom colours.
export const APPEARANCE_PALETTE: readonly AppearanceSwatch[] = [
  { hex: "#f6c85f", label: "Amber" },
  { hex: "#fb7185", label: "Rose" },
  { hex: "#4fd1c5", label: "Teal" },
  { hex: "#60a5fa", label: "Sky" },
  { hex: "#8fb6ff", label: "Periwinkle" },
  { hex: "#c4b5fd", label: "Violet" },
  { hex: "#f97316", label: "Orange" },
  { hex: "#f1e4cf", label: "Cream" },
  { hex: "#e5e7eb", label: "Cloud" },
  { hex: "#64748b", label: "Slate" },
  { hex: "#1f2937", label: "Ink" },
  { hex: "#0b1019", label: "Night" },
];

export const APPEARANCE_HEX_RE = /^#[0-9a-fA-F]{6}$/;
export const APPEARANCE_ERROR_MESSAGE = "Use a hex color like #4fd1c5.";

// Lowercased #rrggbb or null for empty/invalid input.
export function normalizeAppearanceHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!APPEARANCE_HEX_RE.test(trimmed)) return null;
  return trimmed.toLowerCase();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function cloneAppearance(appearance: RiderAppearance): RiderAppearance {
  return {
    version: APPEARANCE_VERSION,
    rider: { ...appearance.rider },
    bike: { ...appearance.bike },
  };
}

// Forgiving normalizer for persisted/cloud/preferences input: missing, invalid
// or unknown values fall back to the defaults per slot and unknown keys are
// ignored. Always returns a complete version-1 document.
export function normalizeAppearance(raw: unknown): RiderAppearance {
  const record = asRecord(raw);
  const rider = record ? asRecord(record.rider) : null;
  const bike = record ? asRecord(record.bike) : null;
  return {
    version: APPEARANCE_VERSION,
    rider: {
      jersey:
        normalizeAppearanceHex(rider?.jersey) ?? DEFAULT_APPEARANCE.rider.jersey,
      helmet:
        normalizeAppearanceHex(rider?.helmet) ?? DEFAULT_APPEARANCE.rider.helmet,
      shorts:
        normalizeAppearanceHex(rider?.shorts) ?? DEFAULT_APPEARANCE.rider.shorts,
    },
    bike: {
      frame: normalizeAppearanceHex(bike?.frame) ?? DEFAULT_APPEARANCE.bike.frame,
      accent:
        normalizeAppearanceHex(bike?.accent) ?? DEFAULT_APPEARANCE.bike.accent,
      wheels:
        normalizeAppearanceHex(bike?.wheels) ?? DEFAULT_APPEARANCE.bike.wheels,
    },
  };
}

// Strict boundary validation for IPC/UI saves: provided known slots must be
// valid #rrggbb strings; omitted slots use defaults; unknown keys are ignored.
export type ValidateAppearanceResult =
  | { ok: true; value: RiderAppearance }
  | { ok: false; error: string };

export function validateAppearanceInput(raw: unknown): ValidateAppearanceResult {
  if (!isAppearanceRecord(raw)) {
    return { ok: false, error: "Appearance must be an object." };
  }
  if (raw.version !== undefined) {
    if (typeof raw.version !== "number" || !Number.isFinite(raw.version)) {
      return { ok: false, error: "Appearance version must be a number." };
    }
  }
  const riderRaw = raw.rider;
  const bikeRaw = raw.bike;
  if (riderRaw !== undefined && !isAppearanceRecord(riderRaw)) {
    return { ok: false, error: "rider colors must be an object." };
  }
  if (bikeRaw !== undefined && !isAppearanceRecord(bikeRaw)) {
    return { ok: false, error: "bike colors must be an object." };
  }
  const rider = riderRaw === undefined ? {} : riderRaw;
  const bike = bikeRaw === undefined ? {} : bikeRaw;
  const readSlot = (
    value: unknown,
    fallback: string,
    label: string,
  ): { ok: true; value: string } | { ok: false; error: string } => {
    if (value === undefined || value === null || value === "") {
      return { ok: true, value: fallback };
    }
    const hex = normalizeAppearanceHex(value);
    if (hex === null) {
      return { ok: false, error: `${label}: ${APPEARANCE_ERROR_MESSAGE}` };
    }
    return { ok: true, value: hex };
  };
  const jersey = readSlot(rider.jersey, DEFAULT_APPEARANCE.rider.jersey, "Jersey");
  if (!jersey.ok) return jersey;
  const helmet = readSlot(rider.helmet, DEFAULT_APPEARANCE.rider.helmet, "Helmet");
  if (!helmet.ok) return helmet;
  const shorts = readSlot(rider.shorts, DEFAULT_APPEARANCE.rider.shorts, "Shorts");
  if (!shorts.ok) return shorts;
  const frame = readSlot(bike.frame, DEFAULT_APPEARANCE.bike.frame, "Frame");
  if (!frame.ok) return frame;
  const accent = readSlot(bike.accent, DEFAULT_APPEARANCE.bike.accent, "Accent");
  if (!accent.ok) return accent;
  const wheels = readSlot(bike.wheels, DEFAULT_APPEARANCE.bike.wheels, "Wheels");
  if (!wheels.ok) return wheels;
  return {
    ok: true,
    value: {
      version: APPEARANCE_VERSION,
      rider: {
        jersey: jersey.value,
        helmet: helmet.value,
        shorts: shorts.value,
      },
      bike: {
        frame: frame.value,
        accent: accent.value,
        wheels: wheels.value,
      },
    },
  };
}

function isAppearanceRecord(value: unknown): value is Record<string, unknown> {
  return asRecord(value) !== null;
}

export function appearanceEquals(a: RiderAppearance, b: RiderAppearance): boolean {
  return (
    a.rider.jersey === b.rider.jersey &&
    a.rider.helmet === b.rider.helmet &&
    a.rider.shorts === b.rider.shorts &&
    a.bike.frame === b.bike.frame &&
    a.bike.accent === b.bike.accent &&
    a.bike.wheels === b.bike.wheels
  );
}

export function isDefaultAppearance(appearance: RiderAppearance): boolean {
  return appearanceEquals(normalizeAppearance(appearance), DEFAULT_APPEARANCE);
}
