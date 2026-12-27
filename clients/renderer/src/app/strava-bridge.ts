// Typed access to the desktop preload's Strava bridge. In plain browser dev
// (no Electron preload) this returns null and Account/History show honest
// local-only/unavailable copy; no prompt is ever shown without a bridge.
import type { CaferideStravaBridge } from "../../../desktop/electron/strava-contract";

export function localStravaBridge(): CaferideStravaBridge | null {
  if (typeof window === "undefined") return null;
  return window.caferide?.strava ?? null;
}
