// Renderer-facing shim over the shared Electron HUD contract so existing
// imports keep working while types/guards live in one place.
export {
  parseHudRideState,
  serializeHudRideState,
} from "../../../desktop/electron/hud-contract";
export type {
  HudIncline,
  HudPreferencesJson,
  HudRideState,
  HudRideStateJson,
  HudRideStateStatus,
} from "../../../desktop/electron/hud-contract";
