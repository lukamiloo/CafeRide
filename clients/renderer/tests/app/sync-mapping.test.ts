// Pure cloud-sync mapping rules: local -> cloud upload mapping (snake_case,
// clamping/truncation, nullable metrics, speed inside summary_json), cloud ->
// local mapping (validation, missing metrics, speed lifting, wrong user),
// deterministic merge decisions, exponential backoff and error classification
// (short tags only — raw messages/secrets never stored).
import { describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import type { LocalActivity, LocalGear } from "../../../desktop/electron/activity-contract";
import type { LocalProfile } from "../../../desktop/electron/profile-contract";
import {
  CLOUD_ACTIVITY_LIMITS,
  SYNC_BACKOFF_BASE_MS,
  SYNC_BACKOFF_MAX_MS,
  SUMMARY_AVG_SPEED_KEY,
  SUMMARY_MAX_SPEED_KEY,
  GEAR_MILEAGE_MAX_M,
  classifySyncError,
  computeBackoffMs,
  decideActivityMerge,
  decideGearMerge,
  decideProfileMerge,
  mapCloudActivityRow,
  mapCloudGearRow,
  mapCloudProfileRow,
  mapLocalActivityToCloud,
  mapLocalGearToCloud,
  mapLocalProfileToCloud,
} from "../../../desktop/electron/sync-mapping";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

function localActivity(overrides: Partial<LocalActivity> = {}): LocalActivity {
  const id = overrides.id ?? randomUUID();
  const startedAt = overrides.startedAt ?? "2026-12-10T09:00:00.000Z";
  return {
    id,
    userId: USER_A,
    startedAt,
    endedAt: "2026-12-10T09:30:00.000Z",
    durationS: 1800,
    distanceM: 12345.678,
    elevationGainM: 150.5,
    avgPowerW: 181.5,
    maxPowerW: 400.25,
    avgHrBpm: 142.4,
    maxHrBpm: 170.6,
    avgCadenceRpm: 85.4,
    maxCadenceRpm: 110.2,
    avgSpeedMps: 6.5,
    maxSpeedMps: 9.25,
    calories: 420.5,
    tssLoad: 55.5,
    workoutId: "sweet-spot-3x12",
    workoutName: "Sweet Spot 3×12",
    routeId: null,
    routeName: null,
    gearId: "33333333-3333-4333-8333-333333333333",
    source: "caferide",
    isHistoric: false,
    summary: { kind: "workout", completed: true, distanceSource: "samples" },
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

describe("upload mapping (local row -> cloud upsert row)", () => {
  it("maps snake_case columns, preserves the UUID and always sets the current owner", () => {
    const activity = localActivity({ routeId: "brew-bay", routeName: "Brew Bay", workoutId: null, workoutName: null });
    const result = mapLocalActivityToCloud(activity, USER_A);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.row).toEqual({
      id: activity.id,
      user_id: USER_A,
      started_at: "2026-12-10T09:00:00.000Z",
      ended_at: "2026-12-10T09:30:00.000Z",
      duration_s: 1800,
      distance_m: 12345.68,
      elevation_gain_m: 150.5,
      avg_power_w: 181.5,
      max_power_w: 400.25,
      avg_hr_bpm: 142,
      max_hr_bpm: 171,
      avg_cadence_rpm: 85,
      max_cadence_rpm: 110,
      calories: 420.5,
      tss_load: 55.5,
      workout_id: null,
      workout_name: null,
      route_id: "brew-bay",
      route_name: "Brew Bay",
      // Linked gear id is only sent when that gear already exists in the cloud.
      gear_id: null,
      source: "caferide",
      is_historic: false,
      summary_json: {
        kind: "workout",
        completed: true,
        distanceSource: "samples",
        [SUMMARY_AVG_SPEED_KEY]: 6.5,
        [SUMMARY_MAX_SPEED_KEY]: 9.25,
      },
    });
    // visibility is intentionally absent (null inherits the profile default).
    expect(result.row).not.toHaveProperty("visibility");
    expect(result.row).not.toHaveProperty("created_at");
    expect(result.row).not.toHaveProperty("updated_at");
  });

  it("keeps nullable metrics as null instead of zero and omits speeds from summary when absent", () => {
    const result = mapLocalActivityToCloud(
      localActivity({
        avgPowerW: null,
        maxPowerW: null,
        avgHrBpm: null,
        maxHrBpm: null,
        avgCadenceRpm: null,
        maxCadenceRpm: null,
        avgSpeedMps: null,
        maxSpeedMps: null,
        calories: null,
        tssLoad: null,
        summary: { kind: "free-ride", completed: true },
      }),
      USER_A,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.row).toMatchObject({
      avg_power_w: null,
      max_power_w: null,
      avg_hr_bpm: null,
      max_hr_bpm: null,
      avg_cadence_rpm: null,
      max_cadence_rpm: null,
      calories: null,
      tss_load: null,
      summary_json: { kind: "free-ride", completed: true },
    });
    expect(result.row.summary_json).not.toHaveProperty(SUMMARY_AVG_SPEED_KEY);
  });

  it("clamps/truncates values to the stricter cloud constraints and preserves an existing summary key", () => {
    const longName = "x".repeat(220);
    const result = mapLocalActivityToCloud(
      localActivity({
        durationS: 999_999,
        distanceM: 20_000_000,
        elevationGainM: 500_000,
        avgPowerW: 8000,
        maxPowerW: 9000,
        avgHrBpm: 350,
        maxHrBpm: 350,
        avgCadenceRpm: 450,
        maxCadenceRpm: 450,
        calories: 90_000,
        tssLoad: 9000,
        workoutId: "w".repeat(200),
        workoutName: longName,
        routeId: "r".repeat(200),
        routeName: longName,
        summary: { kind: "workout", [SUMMARY_AVG_SPEED_KEY]: 4.2 },
      }),
      USER_A,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.row.duration_s).toBe(CLOUD_ACTIVITY_LIMITS.durationS);
    expect(result.row.distance_m).toBe(CLOUD_ACTIVITY_LIMITS.distanceM);
    expect(result.row.elevation_gain_m).toBe(CLOUD_ACTIVITY_LIMITS.elevationGainM);
    expect(result.row.avg_power_w).toBe(CLOUD_ACTIVITY_LIMITS.powerW);
    expect(result.row.max_power_w).toBe(CLOUD_ACTIVITY_LIMITS.powerW);
    expect(result.row.avg_hr_bpm).toBe(CLOUD_ACTIVITY_LIMITS.hrBpm);
    expect(result.row.max_hr_bpm).toBe(CLOUD_ACTIVITY_LIMITS.hrBpm);
    expect(result.row.avg_cadence_rpm).toBe(CLOUD_ACTIVITY_LIMITS.cadenceRpm);
    expect(result.row.max_cadence_rpm).toBe(CLOUD_ACTIVITY_LIMITS.cadenceRpm);
    expect(result.row.calories).toBe(CLOUD_ACTIVITY_LIMITS.calories);
    expect(result.row.tss_load).toBe(CLOUD_ACTIVITY_LIMITS.tssLoad);
    expect(result.row.workout_id).toHaveLength(128);
    expect(result.row.workout_name).toHaveLength(160);
    expect(result.row.route_id).toHaveLength(128);
    expect(result.row.route_name).toHaveLength(160);
    // Existing summary speed keys are never overwritten by the column value.
    expect(result.row.summary_json[SUMMARY_AVG_SPEED_KEY]).toBe(4.2);
  });

  it("rejects an invalid owner or activity id and canonicalizes ended_at", () => {
    expect(mapLocalActivityToCloud(localActivity(), "not-a-uuid")).toEqual({
      ok: false,
      reason: "invalid_user",
    });
    expect(mapLocalActivityToCloud(localActivity({ id: "bad" }), USER_A)).toEqual({
      ok: false,
      reason: "invalid_id",
    });
    const result = mapLocalActivityToCloud(
      localActivity({ startedAt: "2026-12-10T09:00:00.000Z", endedAt: "2026-12-10T08:00:00.000Z" }),
      USER_A,
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.row.ended_at).toBe("2026-12-10T09:00:00.000Z");
  });
});

function cloudRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: randomUUID(),
    user_id: USER_A,
    started_at: "2026-12-10T09:00:00+00:00",
    ended_at: "2026-12-10T09:30:00+00:00",
    duration_s: 1800,
    distance_m: 12345.67,
    elevation_gain_m: 150.5,
    avg_power_w: 181.5,
    max_power_w: 400.25,
    normalized_power_w: null,
    avg_hr_bpm: 142,
    max_hr_bpm: 170,
    avg_cadence_rpm: 85,
    max_cadence_rpm: 110,
    calories: null,
    tss_load: null,
    workout_id: "sweet-spot-3x12",
    workout_name: "Sweet Spot 3×12",
    route_id: null,
    route_name: null,
    gear_id: null,
    visibility: null,
    source: "caferide",
    is_historic: false,
    summary_json: { kind: "workout", completed: true },
    created_at: "2026-12-10T09:31:00+00:00",
    updated_at: "2026-12-10T09:35:00+00:00",
    ...overrides,
  };
}

describe("download mapping (cloud row -> local activity)", () => {
  it("maps snake_case to local fields, canonicalizes timestamps and lifts speeds from summary_json", () => {
    const row = cloudRow({
      summary_json: {
        kind: "workout",
        completed: true,
        [SUMMARY_AVG_SPEED_KEY]: 6.75,
        [SUMMARY_MAX_SPEED_KEY]: 10,
      },
      gear_id: "33333333-3333-4333-8333-333333333333",
    });
    const result = mapCloudActivityRow(row, USER_A);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.activity).toEqual({
      id: row.id,
      startedAt: "2026-12-10T09:00:00.000Z",
      endedAt: "2026-12-10T09:30:00.000Z",
      durationS: 1800,
      distanceM: 12345.67,
      elevationGainM: 150.5,
      avgPowerW: 181.5,
      maxPowerW: 400.25,
      avgHrBpm: 142,
      maxHrBpm: 170,
      avgCadenceRpm: 85,
      maxCadenceRpm: 110,
      avgSpeedMps: 6.75,
      maxSpeedMps: 10,
      calories: null,
      tssLoad: null,
      workoutId: "sweet-spot-3x12",
      workoutName: "Sweet Spot 3×12",
      routeId: null,
      routeName: null,
      gearId: "33333333-3333-4333-8333-333333333333",
      isHistoric: false,
      summary: { kind: "workout", completed: true },
      createdAt: "2026-12-10T09:31:00.000Z",
      cloudUpdatedAt: "2026-12-10T09:35:00.000Z",
    });
  });

  it("keeps missing/null sensor metrics null and tolerates numeric strings", () => {
    const result = mapCloudActivityRow(
      cloudRow({
        avg_power_w: null,
        max_power_w: null,
        avg_hr_bpm: 0,
        max_hr_bpm: null,
        avg_cadence_rpm: null,
        max_cadence_rpm: null,
        calories: null,
        tss_load: null,
        distance_m: "4200.5",
        summary_json: null,
        created_at: null,
      }),
      USER_A,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.activity).toMatchObject({
      distanceM: 4200.5,
      avgPowerW: null,
      maxPowerW: null,
      avgHrBpm: null,
      maxHrBpm: null,
      avgCadenceRpm: null,
      maxCadenceRpm: null,
      avgSpeedMps: null,
      maxSpeedMps: null,
      calories: null,
      tssLoad: null,
      summary: {},
      cloudUpdatedAt: "2026-12-10T09:35:00.000Z",
    });
    // Missing created_at falls back to updated_at.
    expect(result.activity.createdAt).toBe("2026-12-10T09:35:00.000Z");
  });

  it("rejects rows for another rider, bad ids/timestamps and missing updated_at", () => {
    expect(mapCloudActivityRow(cloudRow({ user_id: USER_B }), USER_A)).toEqual({
      ok: false,
      reason: "wrong_user",
    });
    expect(mapCloudActivityRow(cloudRow({ user_id: null }), USER_A)).toEqual({
      ok: false,
      reason: "wrong_user",
    });
    expect(mapCloudActivityRow(cloudRow({ id: "nope" }), USER_A)).toEqual({
      ok: false,
      reason: "invalid_id",
    });
    expect(mapCloudActivityRow(cloudRow({ started_at: "yesterday" }), USER_A)).toEqual({
      ok: false,
      reason: "invalid_time",
    });
    expect(mapCloudActivityRow(cloudRow({ ended_at: "nope" }), USER_A)).toEqual({
      ok: false,
      reason: "invalid_time",
    });
    expect(mapCloudActivityRow(cloudRow({ updated_at: null }), USER_A)).toEqual({
      ok: false,
      reason: "invalid_updated_at",
    });
    expect(mapCloudActivityRow(null, USER_A)).toEqual({ ok: false, reason: "invalid_row" });
    expect(mapCloudActivityRow(cloudRow(), "nope")).toEqual({ ok: false, reason: "invalid_user" });
  });

  it("clamps out-of-range metrics defensively and repairs reversed end time", () => {
    const result = mapCloudActivityRow(
      cloudRow({
        started_at: "2026-12-10T09:30:00.000Z",
        ended_at: "2026-12-10T09:00:00.000Z",
        duration_s: -50,
        distance_m: -1,
        elevation_gain_m: "bad",
        avg_power_w: 99999,
        avg_cadence_rpm: 999,
        avg_hr_bpm: 500,
        calories: -5,
      }),
      USER_A,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.activity.endedAt).toBe("2026-12-10T09:30:00.000Z");
    expect(result.activity.durationS).toBe(0);
    expect(result.activity.distanceM).toBe(0);
    expect(result.activity.elevationGainM).toBe(0);
    expect(result.activity.avgPowerW).toBeNull();
    expect(result.activity.avgCadenceRpm).toBeNull();
    expect(result.activity.avgHrBpm).toBeNull();
    expect(result.activity.calories).toBeNull();
  });
});

describe("merge decisions", () => {
  const localBase = {
    userId: USER_A,
    uploadState: "synced" as const,
    deletedAt: null,
    cloudUpdatedAt: "2026-12-20T10:00:00.000Z",
  };
  const incoming = { cloudUpdatedAt: "2026-12-20T11:00:00.000Z" };

  it("inserts cloud-only rows", () => {
    expect(decideActivityMerge(null, incoming, USER_A)).toEqual({ action: "insert" });
  });

  it("never steals other accounts' or unowned rows", () => {
    expect(decideActivityMerge({ ...localBase, userId: USER_B }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "other_owner",
    });
    expect(decideActivityMerge({ ...localBase, userId: null }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "unowned_local",
    });
  });

  it("keeps local tombstones and local-only rows", () => {
    expect(
      decideActivityMerge({ ...localBase, deletedAt: "2026-12-20T09:00:00.000Z" }, incoming, USER_A),
    ).toEqual({ action: "skip", reason: "deleted_locally" });
    expect(decideActivityMerge({ ...localBase, uploadState: "local" }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "local_only",
    });
  });

  it("never clobbers pending or failed local rides", () => {
    for (const state of ["pending", "failed"] as const) {
      expect(decideActivityMerge({ ...localBase, uploadState: state }, incoming, USER_A)).toEqual({
        action: "skip",
        reason: "local_unsynced",
      });
    }
  });

  it("updates synced rows only when the cloud revision is newer or unknown locally", () => {
    expect(decideActivityMerge(localBase, incoming, USER_A)).toEqual({ action: "update" });
    expect(
      decideActivityMerge(
        { ...localBase, cloudUpdatedAt: "2026-12-20T12:00:00.000Z" },
        incoming,
        USER_A,
      ),
    ).toEqual({ action: "noop", reason: "cloud_older" });
    expect(
      decideActivityMerge(
        { ...localBase, cloudUpdatedAt: incoming.cloudUpdatedAt },
        incoming,
        USER_A,
      ),
    ).toEqual({ action: "noop", reason: "same_version" });
    expect(decideActivityMerge({ ...localBase, cloudUpdatedAt: null }, incoming, USER_A)).toEqual({
      action: "update",
    });
    expect(
      decideActivityMerge({ ...localBase, cloudUpdatedAt: "not-a-date" }, incoming, USER_A),
    ).toEqual({ action: "update" });
    // Incoming invalid timestamp is treated as same version (no clobber).
    expect(
      decideActivityMerge(localBase, { cloudUpdatedAt: "not-a-date" }, USER_A),
    ).toEqual({ action: "noop", reason: "same_version" });
  });
});

describe("retry backoff", () => {
  it("grows exponentially from the base and caps at the maximum", () => {
    expect(computeBackoffMs(1)).toBe(SYNC_BACKOFF_BASE_MS);
    expect(computeBackoffMs(2)).toBe(SYNC_BACKOFF_BASE_MS * 2);
    expect(computeBackoffMs(3)).toBe(SYNC_BACKOFF_BASE_MS * 4);
    expect(computeBackoffMs(4, 1000, 5000)).toBe(5000);
    expect(computeBackoffMs(0, 1000, 5000)).toBe(1000);
    expect(computeBackoffMs(100)).toBe(SYNC_BACKOFF_MAX_MS);
    expect(computeBackoffMs(2, 0, 0)).toBe(0);
  });
});

describe("error classification (short tags, no raw messages)", () => {
  it("classifies transient network/rate-limit/server/unauthorized errors", () => {
    expect(classifySyncError(new TypeError("Failed to fetch"))).toEqual({
      kind: "transient",
      tag: "network",
    });
    expect(classifySyncError({ message: "fetch failed" })).toEqual({
      kind: "transient",
      tag: "network",
    });
    expect(classifySyncError({ status: 429, message: "slow down" })).toEqual({
      kind: "transient",
      tag: "rate_limited",
    });
    expect(classifySyncError({ status: 503 })).toEqual({
      kind: "transient",
      tag: "server_error",
    });
    expect(classifySyncError({ status: 401, message: "jwt expired" })).toEqual({
      kind: "transient",
      tag: "unauthorized",
    });
    expect(classifySyncError({ code: "57014", message: "statement timeout" })).toEqual({
      kind: "transient",
      tag: "timeout",
    });
    expect(classifySyncError({ code: "PGRST301", message: "JWT" })).toEqual({
      kind: "transient",
      tag: "unauthorized",
    });
    expect(classifySyncError({ name: "AbortError" })).toEqual({
      kind: "transient",
      tag: "timeout",
    });
  });

  it("classifies permanent constraint/RLS/rejection errors without leaking messages", () => {
    const cases: Array<[unknown, string]> = [
      [{ status: 403, message: "new row violates row-level security policy for table activities", code: "42501" }, "forbidden"],
      [{ code: "42501", message: "permission denied" }, "forbidden"],
      [{ code: "23514", message: "violates check constraint activities_avg_power_range" }, "rejected"],
      [{ code: "23503", message: "gear_id must reference gear owned" }, "rejected"],
      [{ code: "23505", message: "duplicate key value violates unique constraint" }, "conflict"],
      [{ status: 409 }, "conflict"],
      [{ status: 400, message: "invalid input syntax" }, "rejected"],
      [{ status: 422 }, "rejected"],
      [{ message: "unexpected" }, "unknown"],
      [new Error("boom token=secret"), "unknown"],
      [null, "unknown"],
    ];
    for (const [error, tag] of cases) {
      const info = classifySyncError(error);
      expect(info.kind).toBe("permanent");
      expect(info.tag).toBe(tag);
      expect(JSON.stringify(info)).not.toMatch(/secret|violates|permission denied|invalid input/i);
    }
  });
});

function localGear(overrides: Partial<LocalGear> = {}): LocalGear {
  return {
    id: overrides.id ?? randomUUID(),
    userId: USER_A,
    name: "Gravel Bike",
    kind: "bike",
    brand: "Canyon",
    model: "Grail",
    color: "#4FD1C5",
    isDefault: true,
    appearance: { frame: "#123456" },
    mileageM: 0,
    totalMileageM: 12345.67,
    rideCount: 3,
    retiredAt: null,
    origin: "local",
    uploadState: "pending",
    cloudUpdatedAt: null,
    syncedAt: null,
    claimedAt: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-01T09:00:00.000Z",
    deletedAt: null,
    ...overrides,
  };
}

function cloudGearRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: randomUUID(),
    user_id: USER_A,
    name: "Cloud Bike",
    kind: "bike",
    brand: "Trek",
    model: "Domane",
    color: "#8FB6FF",
    is_default: false,
    retired_at: null,
    mileage_m: 12345.6,
    appearance: { frame: "#abcdef" },
    created_at: "2026-12-01T09:00:00.000Z",
    updated_at: "2026-12-05T09:00:00.000Z",
    ...overrides,
  };
}

describe("activity upload gear_id gating", () => {
  const GEAR_ID = "33333333-3333-4333-8333-333333333333";

  it("uploads gear_id only when the linked gear already exists in the cloud for this rider", () => {
    const activity = localActivity({ gearId: GEAR_ID });
    const withoutSync = mapLocalActivityToCloud(activity, USER_A);
    expect(withoutSync.ok && withoutSync.row.gear_id).toBeNull();

    const withOtherGear = mapLocalActivityToCloud(activity, USER_A, {
      syncedGearIds: new Set(["44444444-4444-4444-8444-444444444444"]),
    });
    expect(withOtherGear.ok && withOtherGear.row.gear_id).toBeNull();

    const withSynced = mapLocalActivityToCloud(activity, USER_A, {
      syncedGearIds: new Set([GEAR_ID]),
    });
    expect(withSynced.ok && withSynced.row.gear_id).toBe(GEAR_ID);

    // Unlinked rides always upload null.
    const noGear = mapLocalActivityToCloud(localActivity({ gearId: null }), USER_A, {
      syncedGearIds: new Set([GEAR_ID]),
    });
    expect(noGear.ok && noGear.row.gear_id).toBeNull();
  });
});

describe("gear upload mapping (local row -> cloud upsert row)", () => {
  it("maps snake_case columns, forces is_default false and derives mileage from linked rides", () => {
    const gear = localGear({
      id: "33333333-3333-4333-8333-333333333333",
      name: "  Gravel Bike  ",
      color: "#4FD1C5",
      isDefault: true,
      totalMileageM: 12345.678,
      mileageM: 999,
    });
    const result = mapLocalGearToCloud(gear, USER_A);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.row).toEqual({
      id: "33333333-3333-4333-8333-333333333333",
      user_id: USER_A,
      name: "Gravel Bike",
      kind: "bike",
      brand: "Canyon",
      model: "Grail",
      color: "#4fd1c5",
      // Defaults are applied through set_default_gear after the row exists, so
      // the plain upsert can never trip the one-default-per-user index.
      is_default: false,
      retired_at: null,
      mileage_m: 12345.7,
      appearance: { frame: "#123456" },
    });
    expect(result.row).not.toHaveProperty("created_at");
    expect(result.row).not.toHaveProperty("updated_at");
    expect(result.row).not.toHaveProperty("user_id_override");
    // Appearance is cloned, never shared with the input object.
    expect(result.row.appearance).not.toBe(gear.appearance);
  });

  it("clamps/cleans optional fields and retired timestamps, and rejects invalid owners/ids", () => {
    const result = mapLocalGearToCloud(
      localGear({
        name: "N".repeat(120),
        kind: "shoes",
        brand: "B".repeat(90),
        model: "   ",
        color: "not-a-color",
        retiredAt: "2026-12-03T10:00:00+02:00",
        appearance: ["not", "object"] as unknown as Record<string, unknown>,
        totalMileageM: -25,
      }),
      USER_B,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.row).toMatchObject({
      user_id: USER_B,
      name: "N".repeat(80),
      kind: "shoes",
      brand: "B".repeat(60),
      model: null,
      color: null,
      is_default: false,
      retired_at: "2026-12-03T08:00:00.000Z",
      mileage_m: 0,
      appearance: {},
    });
    const huge = mapLocalGearToCloud(localGear({ totalMileageM: 1e15 }), USER_A);
    expect(huge.ok && huge.row.mileage_m).toBe(GEAR_MILEAGE_MAX_M);
    expect(mapLocalGearToCloud(localGear(), "bad")).toEqual({ ok: false, reason: "invalid_user" });
    expect(mapLocalGearToCloud(localGear({ id: "bad" }), USER_A)).toEqual({ ok: false, reason: "invalid_id" });
    expect(mapLocalGearToCloud(localGear({ name: "   " }), USER_A)).toEqual({
      ok: false,
      reason: "invalid_name",
    });
  });
});

describe("cloud gear download mapping (cloud row -> local gear)", () => {
  it("maps valid rows, normalizes types/colors and clones appearance", () => {
    const raw = cloudGearRow({ is_default: true, mileage_m: "4321.26", color: "#ABCDEF" });
    const result = mapCloudGearRow(raw, USER_A);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.gear).toEqual({
      id: raw.id,
      name: "Cloud Bike",
      kind: "bike",
      brand: "Trek",
      model: "Domane",
      color: "#abcdef",
      isDefault: true,
      retiredAt: null,
      mileageM: 4321.3,
      appearance: { frame: "#abcdef" },
      createdAt: "2026-12-01T09:00:00.000Z",
      cloudUpdatedAt: "2026-12-05T09:00:00.000Z",
    });
    expect(result.gear.appearance).not.toBe(raw.appearance);
    // Defensive normalization of odd but usable values.
    const odd = mapCloudGearRow(
      cloudGearRow({
        name: "  " + "X".repeat(100) + "  ",
        kind: "spaceship",
        brand: "b".repeat(80),
        model: null,
        color: "red",
        is_default: true,
        retired_at: "2026-12-02T00:00:00.000Z",
        mileage_m: -5,
        appearance: null,
        created_at: "not-a-date",
      }),
      USER_A,
    );
    expect(odd.ok).toBe(true);
    if (!odd.ok) return;
    expect(odd.gear).toMatchObject({
      name: "X".repeat(80),
      kind: "bike",
      brand: "b".repeat(60),
      model: null,
      color: null,
      // Retired gear can never be default locally either.
      isDefault: false,
      retiredAt: "2026-12-02T00:00:00.000Z",
      mileageM: 0,
      appearance: {},
      createdAt: "2026-12-05T09:00:00.000Z",
    });
  });

  it("rejects malformed, unowned and wrong-user cloud rows", () => {
    expect(mapCloudGearRow(null, USER_A)).toEqual({ ok: false, reason: "invalid_row" });
    expect(mapCloudGearRow(cloudGearRow(), "bad")).toEqual({ ok: false, reason: "invalid_user" });
    expect(mapCloudGearRow(cloudGearRow({ id: "nope" }), USER_A)).toEqual({ ok: false, reason: "invalid_id" });
    expect(mapCloudGearRow(cloudGearRow({ user_id: USER_B }), USER_A)).toEqual({
      ok: false,
      reason: "wrong_user",
    });
    expect(mapCloudGearRow(cloudGearRow({ user_id: null }), USER_A)).toEqual({
      ok: false,
      reason: "wrong_user",
    });
    expect(mapCloudGearRow(cloudGearRow({ name: "  " }), USER_A)).toEqual({
      ok: false,
      reason: "invalid_name",
    });
    expect(mapCloudGearRow(cloudGearRow({ updated_at: "bad" }), USER_A)).toEqual({
      ok: false,
      reason: "invalid_updated_at",
    });
  });
});

describe("gear merge decisions", () => {
  const incoming = { cloudUpdatedAt: "2026-12-10T00:00:00.000Z" };
  const base = {
    userId: USER_A,
    uploadState: "synced" as const,
    deletedAt: null,
    cloudUpdatedAt: "2026-12-09T00:00:00.000Z",
  };

  it("inserts unknown gear and updates only newer cloud revisions of synced rows", () => {
    expect(decideGearMerge(null, incoming, USER_A)).toEqual({ action: "insert" });
    expect(decideGearMerge(base, incoming, USER_A)).toEqual({ action: "update" });
    expect(
      decideGearMerge({ ...base, cloudUpdatedAt: "2026-12-10T00:00:00.000Z" }, incoming, USER_A),
    ).toEqual({ action: "noop", reason: "same_version" });
    expect(
      decideGearMerge({ ...base, cloudUpdatedAt: "2026-12-11T00:00:00.000Z" }, incoming, USER_A),
    ).toEqual({ action: "noop", reason: "cloud_older" });
    expect(decideGearMerge({ ...base, cloudUpdatedAt: null }, incoming, USER_A)).toEqual({
      action: "update",
    });
    expect(decideGearMerge({ ...base, cloudUpdatedAt: "garbage" }, incoming, USER_A)).toEqual({
      action: "update",
    });
    expect(decideGearMerge(base, { cloudUpdatedAt: "garbage" }, USER_A)).toEqual({
      action: "noop",
      reason: "same_version",
    });
  });

  it("skips tombstones, other owners, guest rows and dirty/local-only gear", () => {
    expect(decideGearMerge({ ...base, deletedAt: "2026-12-10T00:00:00.000Z" }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "deleted_locally",
    });
    expect(decideGearMerge({ ...base, userId: null }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "unowned_local",
    });
    expect(decideGearMerge({ ...base, userId: USER_B }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "other_owner",
    });
    expect(decideGearMerge({ ...base, uploadState: "local" }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "local_only",
    });
    expect(decideGearMerge({ ...base, uploadState: "pending" }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "local_unsynced",
    });
    expect(decideGearMerge({ ...base, uploadState: "failed" }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "local_unsynced",
    });
  });
});

describe("rider profile mapping and merge decisions", () => {
  function localProfile(overrides: Partial<LocalProfile> = {}): LocalProfile {
    return {
      scope: USER_A,
      userId: USER_A,
      handle: "rider_a",
      displayName: "Ada Rider",
      avatarKey: null,
      weightKg: 68.54,
      ftpW: 245.4,
      units: "imperial",
      visibility: "private",
      leaderboardOptOut: true,
      appearance: {
        version: 1,
        rider: { jersey: "#AABBCC", helmet: "#445566", shorts: "#778899" },
        bike: { frame: "#123456", accent: "#abcdef", wheels: "#fedcba" },
      },
      origin: "local",
      uploadState: "pending",
      cloudUpdatedAt: null,
      syncedAt: null,
      claimedAt: null,
      createdAt: "2026-12-01T09:00:00.000Z",
      updatedAt: "2026-12-10T09:00:00.000Z",
      ...overrides,
    };
  }

  it("maps a local profile to a cloud UPDATE patch, clamping values and normalizing appearance", () => {
    const mapped = mapLocalProfileToCloud(
      localProfile({
        displayName: "x".repeat(80),
        handle: null,
        weightKg: 999,
        ftpW: 9000,
        appearance: {
          version: 9,
          rider: { jersey: "#AABBCC", unknown: "#fff" },
          bike: { frame: "bad" },
          extra: true,
        } as unknown as LocalProfile["appearance"],
      }),
      USER_A,
    );
    expect(mapped.ok).toBe(true);
    if (!mapped.ok) return;
    expect(mapped.row).toEqual({
      display_name: "x".repeat(60),
      weight_kg: 250,
      ftp_w: 600,
      units: "imperial",
      visibility: "private",
      leaderboard_opt_out: true,
      appearance: {
        version: 1,
        rider: { jersey: "#aabbcc", helmet: "#4fd1c5", shorts: "#1f2937" },
        bike: { frame: "#60a5fa", accent: "#fb7185", wheels: "#e5e7eb" },
      },
    });
    expect("handle" in mapped.row).toBe(false);

    const withHandle = mapLocalProfileToCloud(localProfile({ weightKg: 20, ftpW: 10 }), USER_A);
    expect(withHandle).toEqual({
      ok: true,
      row: expect.objectContaining({
        handle: "rider_a",
        weight_kg: 30,
        ftp_w: 50,
        appearance: {
          version: 1,
          rider: { jersey: "#aabbcc", helmet: "#445566", shorts: "#778899" },
          bike: { frame: "#123456", accent: "#abcdef", wheels: "#fedcba" },
        },
      }),
    });
    expect(mapLocalProfileToCloud(localProfile(), USER_B)).toEqual({
      ok: false,
      reason: "wrong_user",
    });
    expect(mapLocalProfileToCloud(localProfile(), "nope")).toEqual({
      ok: false,
      reason: "invalid_user",
    });
  });

  it("maps a cloud profile row defensively (owner, timestamps, clamps, appearance cleanup)", () => {
    const raw = {
      id: USER_A,
      handle: "RIDER_A",
      display_name: "Cloud\nRider",
      avatar_key: "avatars/a.png",
      weight_kg: "68.25",
      ftp_w: 255.6,
      units: "imperial",
      visibility: "public",
      leaderboard_opt_out: true,
      appearance: {
        version: 2,
        rider: { jersey: "#FF0000", bogus: "#000000" },
        bike: { wheels: "#00FF00" },
        future: { skin: "gold" },
      },
      created_at: "2026-12-01T09:00:00+00:00",
      updated_at: "2026-12-05T09:00:00+00:00",
    };
    const mapped = mapCloudProfileRow(raw, USER_A);
    expect(mapped).toEqual({
      ok: true,
      profile: {
        handle: "rider_a",
        displayName: "Cloud Rider",
        avatarKey: "avatars/a.png",
        weightKg: 68.3,
        ftpW: 256,
        units: "imperial",
        visibility: "public",
        leaderboardOptOut: true,
        appearance: {
          version: 1,
          rider: { jersey: "#ff0000", helmet: "#4fd1c5", shorts: "#1f2937" },
          bike: { frame: "#60a5fa", accent: "#fb7185", wheels: "#00ff00" },
        },
        createdAt: "2026-12-01T09:00:00.000Z",
        cloudUpdatedAt: "2026-12-05T09:00:00.000Z",
      },
    });

    // Null/out-of-range cloud values fall back to local-safe defaults/bounds.
    expect(
      mapCloudProfileRow(
        {
          ...raw,
          display_name: 42,
          avatar_key: "",
          weight_kg: null,
          ftp_w: null,
          units: "stones",
          visibility: "everyone",
          leaderboard_opt_out: false,
          appearance: [],
        },
        USER_A,
      ),
    ).toMatchObject({
      ok: true,
      profile: {
        displayName: "",
        avatarKey: null,
        weightKg: 75,
        ftpW: 200,
        units: "metric",
        visibility: "friends",
        leaderboardOptOut: false,
        appearance: {
          rider: { jersey: "#f6c85f", helmet: "#4fd1c5", shorts: "#1f2937" },
          bike: { frame: "#60a5fa", accent: "#fb7185", wheels: "#e5e7eb" },
        },
      },
    });
    expect(mapCloudProfileRow({ ...raw, id: USER_B }, USER_A)).toEqual({
      ok: false,
      reason: "wrong_user",
    });
    expect(mapCloudProfileRow({ ...raw, updated_at: "bad" }, USER_A)).toEqual({
      ok: false,
      reason: "invalid_updated_at",
    });
    expect(mapCloudProfileRow(null, USER_A)).toEqual({ ok: false, reason: "invalid_row" });
  });

  it("decides profile merge with LWW and never clobbers dirty/local-only/other-owner rows", () => {
    const incoming = { cloudUpdatedAt: "2026-12-10T00:00:00.000Z" };
    const base = {
      userId: USER_A,
      uploadState: "synced" as const,
      cloudUpdatedAt: "2026-12-09T00:00:00.000Z",
    };
    expect(decideProfileMerge(null, incoming, USER_A)).toEqual({ action: "insert" });
    expect(decideProfileMerge(base, incoming, USER_A)).toEqual({ action: "update" });
    expect(
      decideProfileMerge({ ...base, cloudUpdatedAt: "2026-12-10T00:00:00.000Z" }, incoming, USER_A),
    ).toEqual({ action: "noop", reason: "same_version" });
    expect(
      decideProfileMerge({ ...base, cloudUpdatedAt: "2026-12-11T00:00:00.000Z" }, incoming, USER_A),
    ).toEqual({ action: "noop", reason: "cloud_older" });
    expect(decideProfileMerge({ ...base, cloudUpdatedAt: null }, incoming, USER_A)).toEqual({
      action: "update",
    });
    expect(decideProfileMerge({ ...base, cloudUpdatedAt: "garbage" }, incoming, USER_A)).toEqual({
      action: "update",
    });
    for (const uploadState of ["pending", "failed"] as const) {
      expect(decideProfileMerge({ ...base, uploadState }, incoming, USER_A)).toEqual({
        action: "skip",
        reason: "local_unsynced",
      });
    }
    expect(decideProfileMerge({ ...base, uploadState: "local" }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "local_only",
    });
    expect(decideProfileMerge({ ...base, userId: null }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "unowned_local",
    });
    expect(decideProfileMerge({ ...base, userId: USER_B }, incoming, USER_A)).toEqual({
      action: "skip",
      reason: "other_owner",
    });
  });
});
