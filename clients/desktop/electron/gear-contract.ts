// Shared Bike Locker gear contract: IPC channel names, the typed preload
// bridge surface, save-input shape and result union. Pure TypeScript with zero
// runtime imports so Electron main, the sandbox-safe preload (type-only
// imports) and the Vite renderer share one definition.
//
// Every IPC handler returns `{ ok: true, ... }` or `{ ok: false, error }` and
// never throws across the bridge. All validation/sanitization happens in main
// (normalizeGearInput + store.saveGear); the renderer payload is untrusted.
import type { GearKind, LocalGear } from "./activity-contract";

export const GEAR_CHANNELS = {
  list: "gear:list",
  save: "gear:save",
  remove: "gear:remove",
  setDefault: "gear:set-default",
} as const;

export type GearChannel = (typeof GEAR_CHANNELS)[keyof typeof GEAR_CHANNELS];

// Renderer -> main payload for creating/editing gear. `id` is optional for new
// items (main generates a UUID v4); editing keeps the existing UUID. Owner
// (user_id), sync metadata, mileage and appearance never travel from the form.
export interface GearSaveInput {
  id?: string | null;
  name: string;
  kind?: GearKind;
  brand?: string | null;
  model?: string | null;
  color?: string | null;
  isDefault?: boolean;
  retired?: boolean;
}

export interface GearError {
  code: "invalid_input" | "not_found" | "unavailable" | "storage_error";
  message: string;
}

export type GearListResult =
  | { ok: true; gear: LocalGear[] }
  | { ok: false; error: GearError };

export type GearSaveResult =
  | { ok: true; gear: LocalGear }
  | { ok: false; error: GearError };

export type GearRemoveResult =
  | { ok: true; id: string }
  | { ok: false; error: GearError };

// Bridge exposed as `window.caferide.gear` by the preload script. Absent in a
// plain browser (the Gear tab then shows its desktop-only state).
export interface CaferideGearBridge {
  list(): Promise<GearListResult>;
  save(input: GearSaveInput): Promise<GearSaveResult>;
  remove(id: string): Promise<GearRemoveResult>;
  setDefault(id: string): Promise<GearSaveResult>;
}
