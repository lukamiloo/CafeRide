// Typed access to the desktop preload's rider profile bridge. Plain browser
// dev has no preload bridge, so profile sync is skipped and preferences stay
// local-only in localStorage.
import type { CaferideProfileBridge } from "../../../desktop/electron/profile-contract";

export function localProfileBridge(): CaferideProfileBridge | null {
  if (typeof window === "undefined") return null;
  return window.caferide?.profile ?? null;
}
