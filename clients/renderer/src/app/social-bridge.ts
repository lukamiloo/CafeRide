// Typed access to the desktop preload's Friends/leaderboards bridge. Plain
// browser dev has no preload bridge, so the Friends screen shows its
// desktop-only unavailable state and never fakes social actions locally.
import type { CaferideSocialBridge } from "../../../desktop/electron/social-contract";

export function localSocialBridge(): CaferideSocialBridge | null {
  if (typeof window === "undefined") return null;
  return window.caferide?.social ?? null;
}
