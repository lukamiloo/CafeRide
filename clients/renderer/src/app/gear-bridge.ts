// Typed access to the desktop preload's Bike Locker gear bridge. In plain
// browser dev (no Electron preload) this returns null and the Gear tab shows
// its desktop-only state instead of touching `window.caferide`.
import type { CaferideGearBridge } from "../../../desktop/electron/gear-contract";

export function localGearBridge(): CaferideGearBridge | null {
  if (typeof window === "undefined") return null;
  return window.caferide?.gear ?? null;
}
