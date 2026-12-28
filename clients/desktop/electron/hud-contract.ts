// Single source of truth for the Electron pop-out HUD bridge: channel names,
// payload types, boundary guards and serializers. Pure TypeScript with zero
// runtime imports, so the Electron main process, sandbox-safe preload type
// imports and the Vite-bundled renderer can all share it.

import type { CaferideActivitiesBridge } from "./activity-contract";
import type { CaferideAuthBridge } from "./auth-contract";
import type { CaferideBackendBridge } from "./backend-contract";
import type { CaferideGearBridge } from "./gear-contract";
import type { CaferideProfileBridge } from "./profile-contract";
import type { CaferideSocialBridge } from "./social-contract";
import type { CaferideStravaBridge } from "./strava-contract";
import type { CaferideSyncBridge } from "./sync-contract";
import type { CaferideWindowControlsBridge } from "./window-contract";

export const HUD_CHANNELS = {
  show: "hud:show",
  hide: "hud:hide",
  preferences: "hud:preferences",
  incline: "hud:incline",
  rideState: "hud:ride-state",
  height: "hud:height",
  toggleFullscreen: "window:toggle-fullscreen",
  exitFullscreen: "window:exit-fullscreen",
} as const;

export type HudChannel = (typeof HUD_CHANNELS)[keyof typeof HUD_CHANNELS];

// Preferences travel as JSON produced/validated by the renderer's preferences
// module; the shell only forwards the string.
export type HudPreferencesJson = string;
export type HudPreferences = HudPreferencesJson;
export type HudRideStateJson = string;

export type HudRideStateStatus = "riding" | "finished";

export interface HudRideState {
  status: HudRideStateStatus;
  trailName: string;
  distanceM: number;
  totalDistanceM: number;
  climbM: number;
  elapsedS: number;
  postcards: number;
}

export interface HudIncline {
  // `pct` is the live route grade for Free Ride / game-mode workouts;
  // `{ pct: null, trailId }` is the classic/no-nonsense workout fallback biome
  // context (hides the HUD Cade cam); `{ pct: null, trailId: null }` clears it.
  pct: number | null;
  trailId: string | null;
}

// IPC argument tuples per direction (Electron sends positional arguments).
export interface DashboardToMainPayloads {
  "hud:show": [preferencesJson?: HudPreferencesJson];
  "hud:hide": [];
  "hud:preferences": [preferencesJson: HudPreferencesJson];
  "hud:incline": [pct: number | null, trailId: string | null];
  "hud:ride-state": [stateJson: HudRideStateJson | null];
  "window:toggle-fullscreen": [];
  "window:exit-fullscreen": [];
}

export interface HudToMainPayloads {
  "hud:height": [height: number];
}

export interface MainToHudPayloads {
  "hud:preferences": [preferencesJson: HudPreferencesJson];
  "hud:incline": [pct: number | null, trailId: string | null];
  "hud:ride-state": [stateJson: HudRideStateJson | null];
}

export type DashboardToMainChannel = keyof DashboardToMainPayloads;
export type HudToMainChannel = keyof HudToMainPayloads;
export type MainToHudChannel = keyof MainToHudPayloads;

// Preload bridge surfaces consumed by the dashboard and HUD renderers.
export interface CaferideBridge {
  // Host platform (process.platform); Linux/Windows render their own titlebar.
  platform: string;
  windowControls: CaferideWindowControlsBridge;
  showHud(preferencesJson?: HudPreferencesJson): void;
  hideHud(): void;
  syncHudPreferences(preferencesJson: HudPreferencesJson): void;
  setHudIncline(pct: number | null, trailId: string | null): void;
  setHudRideState(stateJson: HudRideStateJson | null): void;
  // Narrow active ride/workout signal for main-process display-sleep control
  // (combined there with the preventSleepDuringRides preference).
  setRideActive(active: boolean): void;
  toggleFullscreen(): void;
  exitFullscreen(): void;
  // Runtime backend connection address + managed-process status from main.
  backend: CaferideBackendBridge;
  // Local ride-history operations (promise-based; plain browser dev has no bridge).
  activities: CaferideActivitiesBridge;
  // Cloud account operations (main keeps all tokens; renderer only sees state).
  auth: CaferideAuthBridge;
  // Cloud ride-sync status/controls (status is counts + generic messages only).
  sync: CaferideSyncBridge;
  // Local Bike Locker gear CRUD/default (validated + owner-scoped in main).
  gear: CaferideGearBridge;
  // Local rider profile + appearance (owner-scoped, validated in main).
  profile: CaferideProfileBridge;
  // Friends, friend requests, blocks and friends leaderboards (RPC-backed in main).
  social: CaferideSocialBridge;
  // Optional Strava upload connection/status/actions (main + Edge Functions only).
  strava: CaferideStravaBridge;
}

export interface CaferideHudBridge {
  // Runtime backend connection address + managed-process status from main.
  backend: CaferideBackendBridge;
  setHeight(height: number): void;
  onPreferences(callback: (preferencesJson: HudPreferencesJson) => void): () => void;
  onIncline(callback: (pct: number | null, trailId: string | null) => void): () => void;
  onRideState(callback: (stateJson: HudRideStateJson | null) => void): () => void;
}

// ---- Boundary guards / serializers -----------------------------------------

export function normalizeIncline(pct: unknown, trailId: unknown): HudIncline {
  return {
    pct: typeof pct === "number" && Number.isFinite(pct) ? pct : null,
    trailId: typeof trailId === "string" ? trailId : null,
  };
}

export function asPreferencesJson(value: unknown): HudPreferencesJson | null {
  return typeof value === "string" ? value : null;
}

export function asHudRideStateJson(value: unknown): HudRideStateJson | null {
  return typeof value === "string" ? value : null;
}

export function asHudHeight(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseHudRideState(
  json: HudRideStateJson | null | undefined,
): HudRideState | null {
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as Partial<HudRideState>;
    if (raw.status !== "riding" && raw.status !== "finished") return null;
    const num = (v: unknown): number =>
      typeof v === "number" && Number.isFinite(v) ? v : 0;
    return {
      status: raw.status,
      trailName: typeof raw.trailName === "string" ? raw.trailName : "",
      distanceM: num(raw.distanceM),
      totalDistanceM: num(raw.totalDistanceM),
      climbM: num(raw.climbM),
      elapsedS: num(raw.elapsedS),
      postcards: Math.round(num(raw.postcards)),
    };
  } catch {
    return null;
  }
}

export function serializeHudRideState(state: HudRideState): HudRideStateJson {
  return JSON.stringify(state);
}
