// Shared contract for the main-process display-sleep prevention feature:
// channel names, the persisted preference default/normalizer and boundary
// guards. Pure TypeScript with zero runtime imports so Electron main, the
// sandboxed preload (type-only import + literal channel) and renderer tests can
// share one contract. The preference itself still travels in the existing
// `hud:preferences` JSON document; only the ride active flag uses its own
// narrow channel.

export const POWER_CHANNELS = {
  rideActive: "power:ride-active",
} as const;

export type PowerChannel = (typeof POWER_CHANNELS)[keyof typeof POWER_CHANNELS];

// Default on: an active ride/workout is exactly the long-running session a
// display sleep would interrupt, and it only ever applies while riding (never
// idle). Riders can turn it off in Settings → Ride.
export const PREVENT_SLEEP_DURING_RIDES_DEFAULT = true;

// Strict boolean preference: only an explicit `false` disables it; legacy or
// malformed values fall back to the default.
export function normalizePreventSleepDuringRides(value: unknown): boolean {
  return value === false ? false : PREVENT_SLEEP_DURING_RIDES_DEFAULT;
}

// Reads the preference out of the existing preferences JSON forwarded over
// IPC, tolerating null/corrupt/legacy payloads (which default to enabled).
export function parsePreventSleepDuringRides(json: string | null | undefined): boolean {
  if (typeof json !== "string") return PREVENT_SLEEP_DURING_RIDES_DEFAULT;
  try {
    const parsed: unknown = JSON.parse(json);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return PREVENT_SLEEP_DURING_RIDES_DEFAULT;
    }
    return normalizePreventSleepDuringRides(
      (parsed as Record<string, unknown>).preventSleepDuringRides,
    );
  } catch {
    return PREVENT_SLEEP_DURING_RIDES_DEFAULT;
  }
}

// Boundary guard for the narrow ride-active IPC channel.
export function asRideActive(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}
