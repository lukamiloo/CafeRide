// Free Ride route state mirrored to the pop-out HUD over Electron IPC so the
// HUD can show the active trail and a completion state when the route ends.
export interface HudRideState {
  status: "riding" | "finished";
  trailName: string;
  distanceM: number;
  totalDistanceM: number;
  climbM: number;
  elapsedS: number;
  postcards: number;
}

export function parseHudRideState(json: string | null | undefined): HudRideState | null {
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
