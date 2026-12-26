// Typed access to the desktop preload's account bridge. In plain browser dev
// (no Electron preload) this returns null and the Account tab renders its
// "not configured in this build" state instead of touching `window.caferide`.
import type { CaferideAuthBridge } from "../../../desktop/electron/auth-contract";

export function localAuthBridge(): CaferideAuthBridge | null {
  if (typeof window === "undefined") return null;
  return window.caferide?.auth ?? null;
}
