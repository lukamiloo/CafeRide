// Shared deterministic ride fixtures for the Bike Locker tests.
import type { LocalActivity } from "../../../desktop/electron/activity-contract";

// Local wall-clock timestamp (month is 1-12) so calendar-period expectations
// hold in any timezone the test runner uses.
export function localMs(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
): number {
  return new Date(year, month - 1, day, hour, minute, second, ms).getTime();
}

let idCounter = 0;

export function nextRideId(): string {
  idCounter += 1;
  return `00000000-0000-4000-8000-${String(idCounter).padStart(12, "0")}`;
}

export function makeActivity(overrides: Partial<LocalActivity> = {}): LocalActivity {
  const startedAt = overrides.startedAt ?? "2026-12-20T10:00:00.000Z";
  const startedMs = Date.parse(startedAt);
  const endedAt =
    overrides.endedAt ??
    (Number.isFinite(startedMs)
      ? new Date(startedMs + 1800 * 1000).toISOString()
      : startedAt);
  return {
    id: overrides.id ?? nextRideId(),
    userId: null,
    startedAt,
    endedAt,
    durationS: 1800,
    distanceM: 12000,
    elevationGainM: 150,
    avgPowerW: 180,
    maxPowerW: 400,
    avgHrBpm: 140,
    maxHrBpm: 170,
    avgCadenceRpm: 85,
    maxCadenceRpm: 110,
    avgSpeedMps: 6.5,
    maxSpeedMps: 9.2,
    calories: null,
    tssLoad: null,
    workoutId: "sweet-spot-3x12",
    workoutName: "Sweet Spot 3x12",
    routeId: null,
    routeName: null,
    gearId: null,
    source: "caferide",
    isHistoric: false,
    summary: {
      kind: "workout",
      completed: true,
      distanceSource: "samples",
      elevationSource: "none",
    },
    uploadState: "pending",
    origin: "local",
    cloudUpdatedAt: null,
    syncedAt: null,
    claimedAt: null,
    createdAt: startedAt,
    updatedAt: startedAt,
    deletedAt: null,
    ...overrides,
  };
}

export function makeFreeRide(
  routeName: string | null,
  startedMs: number,
  overrides: Partial<LocalActivity> = {},
): LocalActivity {
  const startedAt = new Date(startedMs).toISOString();
  return makeActivity({
    startedAt,
    endedAt: new Date(startedMs + 2400 * 1000).toISOString(),
    createdAt: startedAt,
    updatedAt: startedAt,
    workoutId: null,
    workoutName: null,
    routeId: routeName ? routeName.toLowerCase().replace(/\s+/g, "-") : null,
    routeName,
    summary: {
      kind: "free-ride",
      completed: true,
      distanceSource: "route",
      elevationSource: "route",
    },
    ...overrides,
  });
}
