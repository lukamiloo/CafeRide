// Typed access to the desktop preload's sync bridge. In plain browser dev (no
// Electron preload) this returns null and the Bike Locker sync controls stay
// hidden / local-only instead of touching `window.caferide`.
import type { CaferideSyncBridge } from "../../../desktop/electron/sync-contract";

export function localSyncBridge(): CaferideSyncBridge | null {
  if (typeof window === "undefined") return null;
  return window.caferide?.sync ?? null;
}
