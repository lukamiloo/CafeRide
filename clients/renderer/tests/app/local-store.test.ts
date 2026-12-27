import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ActivitySummaryInput } from "../../../desktop/electron/activity-contract";
import {
  LOCAL_MIGRATIONS,
  LocalStoreValidationError,
  LocalActivityStore,
  configureLocalDatabase,
  migrateLocalDatabase,
  openLocalActivityStore,
  openSqliteDatabase,
  readUserVersion,
  resolveLocalDbPath,
  type SqliteDatabase,
} from "../../../desktop/electron/local-store";
import type { MappedCloudActivity } from "../../../desktop/electron/sync-mapping";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

function cloudActivity(overrides: Partial<MappedCloudActivity> = {}): MappedCloudActivity {
  const startedAt = overrides.startedAt ?? "2026-12-10T09:00:00.000Z";
  return {
    id: overrides.id ?? randomUUID(),
    startedAt,
    endedAt: overrides.endedAt ?? new Date(Date.parse(startedAt) + 1800 * 1000).toISOString(),
    durationS: 1800,
    distanceM: 12000,
    elevationGainM: 150,
    avgPowerW: 181.5,
    maxPowerW: 400,
    avgHrBpm: 142,
    maxHrBpm: 170,
    avgCadenceRpm: 85,
    maxCadenceRpm: 110,
    avgSpeedMps: 6.5,
    maxSpeedMps: 9.2,
    calories: null,
    tssLoad: null,
    workoutId: "sweet-spot-3x12",
    workoutName: "Sweet Spot 3×12",
    routeId: null,
    routeName: null,
    gearId: null,
    isHistoric: false,
    summary: { kind: "workout", completed: true },
    createdAt: startedAt,
    cloudUpdatedAt: overrides.cloudUpdatedAt ?? "2026-12-10T09:35:00.000Z",
    ...overrides,
  };
}

const tempDirs: string[] = [];
const stores: LocalActivityStore[] = [];
const rawDbs: SqliteDatabase[] = [];

function tempDbPath(name = "caferide-test.db"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-local-store-"));
  tempDirs.push(dir);
  return path.join(dir, "nested", name);
}

function openTempStore(dbPath = tempDbPath(), nowIso?: () => string): LocalActivityStore {
  const store = openLocalActivityStore(dbPath, nowIso ? { nowIso } : {});
  stores.push(store);
  return store;
}

function rawOpen(dbPath: string): SqliteDatabase {
  mkdirSync(path.dirname(dbPath), { recursive: true });
  const db = openSqliteDatabase(dbPath);
  rawDbs.push(db);
  return db;
}

afterEach(() => {
  while (stores.length > 0) {
    try {
      stores.pop()?.close();
    } catch {
      // already closed by a test
    }
  }
  while (rawDbs.length > 0) {
    try {
      rawDbs.pop()?.close();
    } catch {
      // already closed by a test
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function summary(overrides: Partial<ActivitySummaryInput> = {}): ActivitySummaryInput {
  const startedAt = overrides.startedAt ?? "2026-12-01T10:00:00.000Z";
  const endedAt =
    overrides.endedAt ?? new Date(Date.parse(startedAt) + 30 * 60 * 1000).toISOString();
  return {
    id: randomUUID(),
    startedAt,
    endedAt,
    durationS: 1800,
    distanceM: 12000,
    elevationGainM: 180,
    avgPowerW: 182.5,
    maxPowerW: 420,
    avgHrBpm: 141,
    maxHrBpm: 168,
    avgCadenceRpm: 86,
    maxCadenceRpm: 112,
    avgSpeedMps: 6.67,
    maxSpeedMps: 9.4,
    calories: null,
    tssLoad: null,
    workoutId: "sweet-spot-3x12",
    workoutName: "Sweet Spot 3×12",
    routeId: null,
    routeName: null,
    summary: { kind: "workout", completed: true, distanceSource: "samples" },
    ...overrides,
  };
}

describe("local store schema and migrations", () => {
  it("creates schema v6 in WAL mode and records the migrations idempotently", () => {
    const dbPath = tempDbPath();
    const store = openTempStore(dbPath);
    expect(store.schemaVersion).toBe(6);

    const raw = rawOpen(dbPath);
    expect(raw.prepare("PRAGMA journal_mode").get()).toMatchObject({ journal_mode: "wal" });
    expect(readUserVersion(raw)).toBe(6);
    const migrations = raw.prepare("SELECT version, name FROM schema_migrations").all();
    expect(migrations).toEqual([
      expect.objectContaining({ version: 1, name: "activities_gear_sync_queue" }),
      expect.objectContaining({ version: 2, name: "sync_metadata" }),
      expect.objectContaining({ version: 3, name: "gear_sync_metadata" }),
      expect.objectContaining({ version: 4, name: "rider_profile_sync" }),
      expect.objectContaining({ version: 5, name: "social_cache" }),
      expect.objectContaining({ version: 6, name: "external_uploads" }),
    ]);

    expect(migrateLocalDatabase(raw).applied).toEqual([]);
    expect(readUserVersion(raw)).toBe(6);

    store.close();
    stores.length = 0;
    // Re-opening an already migrated database is a no-op that keeps data.
    const reopened = openTempStore(dbPath);
    expect(reopened.schemaVersion).toBe(6);
    const rawAfter = rawOpen(dbPath);
    expect(rawAfter.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get()).toEqual(
      expect.objectContaining({ count: 6 }),
    );
  });

  it("applies pending migrations once on a fresh database through the runner", () => {
    const db = rawOpen(tempDbPath("runner.db"));
    configureLocalDatabase(db);
    expect(readUserVersion(db)).toBe(0);
    expect(migrateLocalDatabase(db).applied).toEqual([1, 2, 3, 4, 5, 6]);
    expect(migrateLocalDatabase(db).applied).toEqual([]);
    expect(readUserVersion(db)).toBe(6);
  });

  it("upgrades a populated v1 database through v2–v6 additively without losing rides", () => {
    const dbPath = tempDbPath("legacy-v1.db");
    mkdirSync(path.dirname(dbPath), { recursive: true });
    const raw = openSqliteDatabase(dbPath);
    rawDbs.push(raw);
    configureLocalDatabase(raw);
    // Build a genuine v1 database with its recorded migration row.
    raw.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    raw.exec(LOCAL_MIGRATIONS[0].sql);
    raw
      .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, ?, ?)")
      .run("activities_gear_sync_queue", "2026-12-01T00:00:00.000Z");
    raw.exec("PRAGMA user_version = 1;");
    const legacyId = randomUUID();
    const guestId = randomUUID();
    raw
      .prepare(
        `INSERT INTO activities
           (id, user_id, started_at, ended_at, duration_s, distance_m, elevation_gain_m,
            avg_power_w, max_power_w, avg_hr_bpm, max_hr_bpm, avg_cadence_rpm, max_cadence_rpm,
            avg_speed_mps, max_speed_mps, calories, tss_load, workout_id, workout_name,
            route_id, route_name, gear_id, source, is_historic, summary_json, upload_state,
            created_at, updated_at, deleted_at)
         VALUES (?, NULL, ?, ?, 1800, 12000, 150, 180, 400, 140, 170, 85, 110, 6.5, 9.2,
                 NULL, NULL, NULL, 'Legacy Ride', NULL, NULL, NULL, 'caferide', 0, '{}',
                 'pending', ?, ?, NULL)`,
      )
      .run(
        legacyId,
        "2026-11-01T10:00:00.000Z",
        "2026-11-01T10:30:00.000Z",
        "2026-11-01T10:30:00.000Z",
        "2026-11-01T10:30:00.000Z",
      );
    raw
      .prepare(
        `INSERT INTO sync_queue
           (entity_type, entity_id, operation, payload_json, attempts, next_attempt_at, last_error, created_at)
         VALUES ('activity', ?, 'upsert', '{}', 0, NULL, NULL, ?)`,
      )
      .run(legacyId, "2026-11-01T10:30:00.000Z");
    raw.close();
    rawDbs.length = 0;

    const store = openTempStore(dbPath);
    expect(store.schemaVersion).toBe(6);
    const upgraded = store.getActivity(legacyId);
    expect(upgraded).toMatchObject({
      id: legacyId,
      userId: null,
      workoutName: "Legacy Ride",
      uploadState: "pending",
      origin: "local",
      cloudUpdatedAt: null,
      syncedAt: null,
      claimedAt: null,
    });
    expect(store.listSyncQueue()).toHaveLength(1);

    // New v2 behaviour works on the upgraded database: a guest ride can be
    // claimed and cloud rows get their own cache origin.
    const guest = store.recordActivity(summary({ id: guestId }));
    expect(guest.activity.origin).toBe("local");
    expect(store.claimGuestActivitiesForUser(USER_A)).toEqual(
      expect.arrayContaining([legacyId, guestId]),
    );
    expect(store.getActivity(legacyId)?.userId).toBe(USER_A);
    expect(store.getActivity(legacyId)?.claimedAt).not.toBeNull();

    const rawAfter = rawOpen(dbPath);
    expect(readUserVersion(rawAfter)).toBe(6);
    expect(rawAfter.prepare("SELECT version FROM schema_migrations ORDER BY version").all()).toEqual([
      { version: 1 },
      { version: 2 },
      { version: 3 },
      { version: 4 },
      { version: 5 },
      { version: 6 },
    ]);
  });

  it("refuses to open a database written by a newer schema version", () => {
    const dbPath = tempDbPath("future.db");
    const raw = rawOpen(dbPath);
    raw.exec("PRAGMA user_version = 99;");
    expect(() => openLocalActivityStore(dbPath)).toThrow(/newer than supported/);
  });

  it("enforces foreign keys and WAL on the store connection", () => {
    const dbPath = tempDbPath();
    const store = openTempStore(dbPath);
    // Foreign keys are enabled per connection: a non-existent gear reference
    // must fail instead of silently storing a dangling id.
    expect(() => store.recordActivity(summary({ gearId: randomUUID() }))).toThrow();
    // WAL permits a second reader connection while the store is open.
    const raw = rawOpen(dbPath);
    expect(raw.prepare("PRAGMA journal_mode").get()).toMatchObject({ journal_mode: "wal" });
    expect(raw.prepare("SELECT COUNT(*) AS count FROM activities").get()).toEqual(
      expect.objectContaining({ count: 0 }),
    );
  });
});

describe("local store activities", () => {
  it("records and reads back a summary with nullable metrics left null", () => {
    const store = openTempStore();
    const input = summary({
      id: randomUUID(),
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
      summary: { kind: "free-ride", completed: true, distanceSource: "route" },
    });
    const result = store.recordActivity(input);
    expect(result.created).toBe(true);
    expect(result.activity).toMatchObject({
      id: input.id,
      userId: null,
      startedAt: "2026-12-01T10:00:00.000Z",
      endedAt: "2026-12-01T10:30:00.000Z",
      durationS: 1800,
      distanceM: 12000,
      elevationGainM: 180,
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
      source: "caferide",
      isHistoric: false,
      uploadState: "pending",
      deletedAt: null,
      summary: { kind: "free-ride", completed: true, distanceSource: "route" },
    });
    expect(result.activity.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const loaded = store.getActivity(input.id);
    expect(loaded).toEqual(result.activity);
    expect(store.getActivity(randomUUID())).toBeNull();
    expect(store.getActivity("not-a-uuid")).toBeNull();
  });

  it("lists newest-first with deterministic tie-breakers, limit and offset", () => {
    const store = openTempStore();
    const early = summary({ id: randomUUID(), startedAt: "2026-12-01T08:00:00.000Z" });
    const late = summary({ id: randomUUID(), startedAt: "2026-12-03T08:00:00.000Z" });
    const middleA = summary({ id: randomUUID(), startedAt: "2026-12-02T08:00:00.000Z" });
    const middleB = summary({ id: randomUUID(), startedAt: "2026-12-02T08:00:00.000Z" });
    for (const item of [early, middleA, late, middleB]) store.recordActivity(item);

    const all = store.listActivities({ limit: 50, offset: 0 });
    expect(all).toHaveLength(4);
    expect(all[0].id).toBe(late.id);
    expect(new Set([all[1].id, all[2].id])).toEqual(new Set([middleA.id, middleB.id]));
    expect(all[3].id).toBe(early.id);
    expect(all[1].startedAt >= all[2].startedAt).toBe(true);

    const firstPage = store.listActivities({ limit: 2, offset: 0 });
    const secondPage = store.listActivities({ limit: 2, offset: 2 });
    expect(firstPage.map((a) => a.id)).toEqual(all.slice(0, 2).map((a) => a.id));
    expect(secondPage.map((a) => a.id)).toEqual(all.slice(2).map((a) => a.id));
    expect(store.listActivities({ limit: 10, offset: 10 })).toEqual([]);
    expect(store.countActivities()).toBe(4);
    expect(store.listActivities().length).toBe(4);
  });

  it("excludes soft-deleted rows from lists, reads, counts and stats", () => {
    const dbPath = tempDbPath();
    const store = openTempStore(dbPath);
    const kept = summary({ id: randomUUID() });
    const removed = summary({ id: randomUUID() });
    store.recordActivity(kept);
    store.recordActivity(removed);
    const raw = rawOpen(dbPath);
    raw.prepare("UPDATE activities SET deleted_at = ? WHERE id = ?").run(
      "2026-12-04T00:00:00.000Z",
      removed.id,
    );
    expect(store.listActivities().map((a) => a.id)).toEqual([kept.id]);
    expect(store.getActivity(removed.id)).toBeNull();
    expect(store.countActivities()).toBe(1);
    expect(store.activityStats().activityCount).toBe(1);
  });

  it("is idempotent by id: re-recording updates in place without duplicates", () => {
    const timestamps = [
      "2026-12-01T10:31:00.000Z",
      "2026-12-01T10:35:00.000Z",
    ];
    const store = openTempStore(tempDbPath(), () => timestamps.shift() ?? "2026-12-01T10:35:00.000Z");
    const id = randomUUID();
    const first = store.recordActivity(summary({ id, distanceM: 6000, durationS: 600 }));
    const second = store.recordActivity(
      summary({ id, distanceM: 12500, durationS: 1250, endedAt: "2026-12-01T10:40:00.000Z" }),
    );

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(second.activity.createdAt).toBe("2026-12-01T10:31:00.000Z");
    expect(second.activity.updatedAt).toBe("2026-12-01T10:35:00.000Z");
    expect(second.activity.distanceM).toBe(12500);
    expect(second.activity.durationS).toBe(1250);
    expect(store.listActivities()).toHaveLength(1);
    expect(store.countActivities()).toBe(1);
    // One outbox row per activity upsert, even after a re-record.
    expect(store.listSyncQueue()).toHaveLength(1);
    expect(store.listSyncQueue()[0]).toMatchObject({
      entityType: "activity",
      entityId: id,
      operation: "upsert",
    });
  });

  it("defaults upload_state to pending, queues sync, and honours explicit local state", () => {
    const store = openTempStore();
    const pending = store.recordActivity(summary());
    expect(pending.activity.uploadState).toBe("pending");
    const local = store.recordActivity(summary(), { uploadState: "local" });
    expect(local.activity.uploadState).toBe("local");
    const queue = store.listSyncQueue();
    expect(queue).toHaveLength(1);
    expect(queue[0].entityId).toBe(pending.activity.id);
    expect(queue[0].attempts).toBe(0);
    expect(queue[0].nextAttemptAt).toBeNull();
    expect(queue[0].lastError).toBeNull();
    expect(queue[0].payload).toEqual({});
  });

  it("persists activities across close and reopen", () => {
    const dbPath = tempDbPath();
    const store = openTempStore(dbPath);
    const input = summary({ id: randomUUID() });
    const recorded = store.recordActivity(input).activity;
    store.close();
    stores.length = 0;

    const reopened = openTempStore(dbPath);
    expect(reopened.schemaVersion).toBe(6);
    expect(reopened.getActivity(input.id)).toEqual(recorded);
    expect(reopened.listActivities()).toHaveLength(1);
    expect(reopened.listSyncQueue()).toHaveLength(1);
  });

  it("computes aggregate stats with weighted averages and nulls when absent", () => {
    const store = openTempStore();
    expect(store.activityStats()).toEqual({
      activityCount: 0,
      totalDurationS: 0,
      totalDistanceM: 0,
      totalElevationGainM: 0,
      avgPowerW: null,
      avgHeartRateBpm: null,
      maxPowerW: null,
      totalCalories: null,
      totalTssLoad: null,
    });

    store.recordActivity(
      summary({
        durationS: 100,
        distanceM: 1000,
        elevationGainM: 10,
        avgPowerW: 200,
        maxPowerW: 350,
        avgHrBpm: 140,
        maxHrBpm: 170,
        calories: 80,
        tssLoad: 40,
      }),
    );
    store.recordActivity(
      summary({
        durationS: 300,
        distanceM: 5000,
        elevationGainM: 40,
        avgPowerW: 100,
        maxPowerW: 500,
        avgHrBpm: 120,
        maxHrBpm: 150,
        calories: null,
        tssLoad: 30,
      }),
    );
    // No sensors on this ride: contributes totals but not averages.
    store.recordActivity(
      summary({
        durationS: 50,
        distanceM: 500,
        elevationGainM: 5,
        avgPowerW: null,
        maxPowerW: null,
        avgHrBpm: null,
        maxHrBpm: null,
        calories: null,
        tssLoad: null,
      }),
    );

    const stats = store.activityStats();
    expect(stats.activityCount).toBe(3);
    expect(stats.totalDurationS).toBe(450);
    expect(stats.totalDistanceM).toBe(6500);
    expect(stats.totalElevationGainM).toBe(55);
    expect(stats.avgPowerW).toBeCloseTo((200 * 100 + 100 * 300) / 400, 6);
    expect(stats.avgHeartRateBpm).toBeCloseTo((140 * 100 + 120 * 300) / 400, 6);
    expect(stats.maxPowerW).toBe(500);
    expect(stats.totalCalories).toBe(80);
    expect(stats.totalTssLoad).toBe(70);
  });

  it("rejects malformed or missing fields without writing anything", () => {
    const store = openTempStore();
    const base = summary();
    const badInputs: unknown[] = [
      null,
      "ride",
      {},
      { ...base, id: "not-a-uuid" },
      { ...base, startedAt: "yesterday" },
      { ...base, endedAt: "2026-11-30T00:00:00.000Z" },
      { ...base, durationS: -1 },
      { ...base, durationS: Number.NaN },
      { ...base, distanceM: "1000" },
      { ...base, elevationGainM: -5 },
      { ...base, avgPowerW: Number.POSITIVE_INFINITY },
      { ...base, maxHrBpm: 0 },
      { ...base, avgCadenceRpm: -3 },
      { ...base, maxSpeedMps: 9999 },
      { ...base, workoutName: { bad: true } },
      { ...base, gearId: "missing-gear" },
      { ...base, summary: "not-an-object" },
    ];
    for (const bad of badInputs) {
      expect(() => store.recordActivity(bad)).toThrow(LocalStoreValidationError);
    }
    expect(store.countActivities()).toBe(0);
    expect(store.listSyncQueue()).toHaveLength(0);
    expect(store.activityStats().activityCount).toBe(0);
  });
});

describe("local store gear and sync queue", () => {
  it("upserts gear, enforces a single default, and lists active/retired gear", () => {
    const store = openTempStore();
    const bikeA = randomUUID();
    const bikeB = randomUUID();
    const first = store.upsertGear({
      id: bikeA,
      name: "Gravel Bike",
      kind: "bike",
      isDefault: true,
      appearance: { frame: "#60a5fa" },
      mileageM: 1200,
    });
    expect(first).toMatchObject({
      id: bikeA,
      name: "Gravel Bike",
      kind: "bike",
      isDefault: true,
      appearance: { frame: "#60a5fa" },
      mileageM: 1200,
      retiredAt: null,
    });

    store.upsertGear({ id: bikeB, name: "TT Rig", kind: "bike", isDefault: true });
    let listed = store.listGear();
    expect(listed[0]).toMatchObject({ id: bikeB, isDefault: true });
    expect(listed.find((g) => g.id === bikeA)?.isDefault).toBe(false);

    store.upsertGear({ id: bikeA, name: "Gravel Bike", kind: "bike", isDefault: true, mileageM: 1500 });
    listed = store.listGear();
    expect(listed.find((g) => g.id === bikeA)).toMatchObject({ isDefault: true, mileageM: 1500 });
    expect(listed.find((g) => g.id === bikeB)?.isDefault).toBe(false);

    store.upsertGear({
      id: bikeB,
      name: "TT Rig",
      kind: "bike",
      retiredAt: "2026-12-01T00:00:00.000Z",
    });
    expect(store.listGear({ includeRetired: false }).map((g) => g.id)).toEqual([bikeA]);
    expect(store.listGear().map((g) => g.id)).toEqual([bikeA, bikeB]);
    expect(() => store.upsertGear({ id: randomUUID(), name: "Bad", kind: "spaceship" })).toThrow(
      LocalStoreValidationError,
    );
  });

  it("links activities to gear and stores an upsert per queue entry", () => {
    const store = openTempStore();
    const gearId = randomUUID();
    store.upsertGear({ id: gearId, name: "Default Bike", isDefault: true });
    const recorded = store.recordActivity(summary({ gearId }));
    expect(recorded.activity.gearId).toBe(gearId);
    expect(store.getActivity(recorded.activity.id)?.gearId).toBe(gearId);

    const queued = store.enqueueSync({
      entityType: "gear",
      entityId: gearId,
      operation: "upsert",
      payload: { name: "Default Bike" },
    });
    expect(queued.created).toBe(true);
    const duplicate = store.enqueueSync({
      entityType: "gear",
      entityId: gearId,
      operation: "upsert",
      payload: { name: "Changed" },
    });
    expect(duplicate).toEqual({ id: queued.id, created: false });

    const queue = store.listSyncQueue();
    expect(queue).toHaveLength(2);
    expect(queue[1]).toMatchObject({
      id: queued.id,
      entityType: "gear",
      entityId: gearId,
      operation: "upsert",
      payload: { name: "Default Bike" },
    });
    expect(() =>
      store.enqueueSync({ entityType: "gear", entityId: gearId, operation: "merge" }),
    ).toThrow(LocalStoreValidationError);
  });
});

describe("resolveLocalDbPath", () => {
  it("uses CAFERIDE_DB_FILE override and defaults to ~/.caferide/caferide.db", () => {
    expect(resolveLocalDbPath({}, "/home/rider")).toBe("/home/rider/.caferide/caferide.db");
    expect(resolveLocalDbPath({ CAFERIDE_DB_FILE: "  " }, "/home/rider")).toBe(
      "/home/rider/.caferide/caferide.db",
    );
    expect(resolveLocalDbPath({ CAFERIDE_DB_FILE: "/tmp/custom.db" }, "/home/rider")).toBe(
      "/tmp/custom.db",
    );
  });
});

describe("local store viewer scoping (account privacy)", () => {
  it("scopes signed-in reads to the owner and hides cloud cache while signed out", () => {
    const store = openTempStore();
    const guest = store.recordActivity(summary()).activity;
    const ownedA = store.recordActivity(summary(), { userId: USER_A }).activity;
    const cloudA = cloudActivity();
    expect(store.mergeCloudActivities(USER_A, [cloudA]).inserted).toBe(1);
    const cloudRow = store.getActivity(cloudA.id);
    expect(cloudRow).toMatchObject({ userId: USER_A, origin: "cloud", uploadState: "synced" });

    // Unscoped (sync worker / tests) sees everything.
    expect(store.listActivities({ limit: 50 }).map((a) => a.id).sort()).toEqual(
      [guest.id, ownedA.id, cloudA.id].sort(),
    );
    expect(store.countActivities()).toBe(3);
    expect(store.activityStats().activityCount).toBe(3);

    // Signed out: local recordings on this device only; account cloud cache hidden.
    const signedOut = { userId: null };
    expect(store.listActivities({ limit: 50 }, signedOut).map((a) => a.id).sort()).toEqual(
      [guest.id, ownedA.id].sort(),
    );
    expect(store.countActivities(signedOut)).toBe(2);
    expect(store.activityStats(signedOut).activityCount).toBe(2);
    expect(store.getActivity(cloudA.id, signedOut)).toBeNull();
    expect(store.getActivity(guest.id, signedOut)?.id).toBe(guest.id);

    // Signed in as A: own local + own cloud rides only (guest not yet claimed).
    expect(store.listActivities({ limit: 50 }, { userId: USER_A }).map((a) => a.id).sort()).toEqual(
      [ownedA.id, cloudA.id].sort(),
    );
    expect(store.countActivities({ userId: USER_A })).toBe(2);
    expect(store.activityStats({ userId: USER_A }).activityCount).toBe(2);
    expect(store.getActivity(guest.id, { userId: USER_A })).toBeNull();
    expect(store.getActivity(cloudA.id, { userId: USER_A })?.id).toBe(cloudA.id);

    // Signed in as B: nothing of A's (or the guest ride) is visible or countable.
    expect(store.listActivities({ limit: 50 }, { userId: USER_B })).toEqual([]);
    expect(store.countActivities({ userId: USER_B })).toBe(0);
    expect(store.activityStats({ userId: USER_B }).activityCount).toBe(0);
    expect(store.getActivity(cloudA.id, { userId: USER_B })).toBeNull();
    expect(store.getActivity(ownedA.id, { userId: USER_B })).toBeNull();
  });

  it("records rides for the signed-in owner and keeps guest rides unowned", () => {
    const store = openTempStore();
    const guest = store.recordActivity(summary()).activity;
    expect(guest.userId).toBeNull();
    expect(guest.origin).toBe("local");
    const owned = store.recordActivity(summary(), { userId: USER_A }).activity;
    expect(owned.userId).toBe(USER_A);
    expect(owned.origin).toBe("local");
    expect(owned.uploadState).toBe("pending");
    expect(store.listSyncQueue().map((q) => q.entityId).sort()).toEqual(
      [guest.id, owned.id].sort(),
    );
    expect(() => store.recordActivity(summary(), { userId: "nope" })).toThrow(
      LocalStoreValidationError,
    );
  });
});

describe("local store cloud sync outbox", () => {
  it("claims only unowned guest rides for an account and ensures pending queue rows", () => {
    const store = openTempStore();
    const guestPending = store.recordActivity(summary()).activity;
    const guestLocal = store.recordActivity(summary(), { uploadState: "local" }).activity;
    const ownedA = store.recordActivity(summary(), { userId: USER_A }).activity;
    const ownedB = store.recordActivity(summary(), { userId: USER_B }).activity;
    const cloudA = cloudActivity();
    store.mergeCloudActivities(USER_A, [cloudA]);

    const claimed = store.claimGuestActivitiesForUser(USER_A, "2026-12-20T00:00:00.000Z");
    expect(claimed.sort()).toEqual([guestPending.id, guestLocal.id].sort());
    expect(store.getActivity(guestPending.id)).toMatchObject({
      userId: USER_A,
      claimedAt: "2026-12-20T00:00:00.000Z",
      uploadState: "pending",
      origin: "local",
    });
    expect(store.getActivity(guestLocal.id)).toMatchObject({
      userId: USER_A,
      claimedAt: "2026-12-20T00:00:00.000Z",
      uploadState: "local",
    });
    // Exactly one queue row per pending ride; local-only rides stay unqueued.
    const queue = store.listSyncQueue();
    expect(queue.map((q) => q.entityId).sort()).toEqual([guestPending.id, ownedA.id, ownedB.id].sort());
    expect(queue.find((q) => q.entityId === guestLocal.id)).toBeUndefined();
    // Other accounts' rows are untouched.
    expect(store.getActivity(ownedB.id)?.userId).toBe(USER_B);
    expect(store.getActivity(cloudA.id)?.userId).toBe(USER_A);
    // Claiming again is a no-op.
    expect(store.claimGuestActivitiesForUser(USER_B)).toEqual([]);
    expect(store.getActivity(ownedB.id)?.claimedAt).toBeNull();
    expect(() => store.claimGuestActivitiesForUser("bad")).toThrow(LocalStoreValidationError);
  });

  it("lists only due pending uploads for the owner, respecting backoff and state", () => {
    const dbPath = tempDbPath();
    const store = openTempStore(dbPath);
    const dueNull = store.recordActivity(summary({ startedAt: "2026-12-01T10:00:00.000Z" }), {
      userId: USER_A,
    }).activity;
    const dueFuture = store.recordActivity(summary({ startedAt: "2026-12-02T10:00:00.000Z" }), {
      userId: USER_A,
    }).activity;
    const local = store.recordActivity(summary(), { userId: USER_A, uploadState: "local" }).activity;
    const otherUser = store.recordActivity(summary(), { userId: USER_B }).activity;
    const guest = store.recordActivity(summary()).activity;
    const syncedId = randomUUID();
    store.mergeCloudActivities(USER_A, [cloudActivity({ id: syncedId })]);

    // Push one ride's queue row into backoff.
    expect(local.uploadState).toBe("local");

    const attempts = store.recordUploadFailure({
      userId: USER_A,
      activityId: dueFuture.id,
      expectedUpdatedAt: dueFuture.updatedAt,
      attempts: 2,
      nextAttemptAt: "2026-12-31T00:00:00.000Z",
      lastError: "network",
      failed: false,
      nowIso: "2026-12-20T00:00:00.000Z",
    });
    expect(attempts).toBe("recorded");
    expect(store.getActivity(dueFuture.id)?.uploadState).toBe("pending");

    const due = store.listDueUploads(USER_A, "2026-12-20T00:00:00.000Z", 50);
    expect(due.map((d) => d.activity.id)).toEqual([dueNull.id]);
    expect(due[0]?.attempts).toBe(0);

    const afterBackoff = store.listDueUploads(USER_A, "2026-12-31T00:00:01.000Z", 50);
    expect(afterBackoff.map((d) => d.activity.id).sort()).toEqual([dueNull.id, dueFuture.id].sort());
    expect(afterBackoff.find((d) => d.activity.id === dueFuture.id)?.attempts).toBe(2);

    // Never another account, guest, local-only, synced or deleted rides.
    expect(due.map((d) => d.activity.id)).not.toContain(otherUser.id);
    expect(due.map((d) => d.activity.id)).not.toContain(guest.id);
    expect(due.map((d) => d.activity.id)).not.toContain(local.id);
    expect(due.map((d) => d.activity.id)).not.toContain(syncedId);

    const raw = rawOpen(dbPath);
    raw.prepare("UPDATE activities SET deleted_at = ? WHERE id = ?").run(
      "2026-12-20T00:00:00.000Z",
      dueNull.id,
    );
    expect(store.listDueUploads(USER_A, "2026-12-20T00:00:00.000Z", 50).map((d) => d.activity.id)).toEqual(
      [],
    );
  });

  it("records failures with backoff, marks exhausted/permanent failures failed and resets on manual retry", () => {
    const store = openTempStore();
    const ride = store.recordActivity(summary(), { userId: USER_A }).activity;
    expect(store.syncCountsForUser(USER_A)).toEqual({ pending: 1, failed: 0 });

    // Transient failure: still pending, queue carries attempts/next/last_error.
    expect(
      store.recordUploadFailure({
        userId: USER_A,
        activityId: ride.id,
        expectedUpdatedAt: ride.updatedAt,
        attempts: 1,
        nextAttemptAt: "2026-12-20T00:01:00.000Z",
        lastError: "network",
        failed: false,
        nowIso: "2026-12-20T00:00:00.000Z",
      }),
    ).toBe("recorded");
    expect(store.getActivity(ride.id)?.uploadState).toBe("pending");
    expect(store.listSyncQueue()[0]).toMatchObject({
      entityId: ride.id,
      attempts: 1,
      nextAttemptAt: "2026-12-20T00:01:00.000Z",
      lastError: "network",
    });
    expect(store.nextPendingUpload(USER_A)).toEqual({
      pending: 1,
      immediate: false,
      earliest: "2026-12-20T00:01:00.000Z",
    });

    // Final failure: upload_state becomes failed; queue row stays for manual retry.
    expect(
      store.recordUploadFailure({
        userId: USER_A,
        activityId: ride.id,
        expectedUpdatedAt: ride.updatedAt,
        attempts: 5,
        nextAttemptAt: null,
        lastError: "server_error",
        failed: true,
        nowIso: "2026-12-20T00:05:00.000Z",
      }),
    ).toBe("recorded");
    expect(store.getActivity(ride.id)?.uploadState).toBe("failed");
    expect(store.syncCountsForUser(USER_A)).toEqual({ pending: 0, failed: 1 });
    expect(store.listDueUploads(USER_A, "2026-12-21T00:00:00.000Z", 50)).toEqual([]);
    expect(store.listSyncQueue()).toHaveLength(1);
    expect(store.nextPendingUpload(USER_A)).toEqual({
      pending: 0,
      immediate: false,
      earliest: null,
    });

    // Manual retry resets the failed ride and its retry budget.
    expect(store.resetFailedUploadsForUser(USER_A, "2026-12-21T00:00:00.000Z")).toBe(1);
    expect(store.getActivity(ride.id)?.uploadState).toBe("pending");
    expect(store.listSyncQueue()[0]).toMatchObject({
      attempts: 0,
      nextAttemptAt: null,
      lastError: null,
    });
    expect(store.listDueUploads(USER_A, "2026-12-21T00:00:00.000Z", 50).map((d) => d.activity.id)).toEqual([
      ride.id,
    ]);

    // A stale failure for the wrong owner is ignored (never touches A's row).
    expect(
      store.recordUploadFailure({
        userId: USER_B,
        activityId: ride.id,
        expectedUpdatedAt: ride.updatedAt,
        attempts: 1,
        nextAttemptAt: null,
        lastError: "network",
        failed: true,
      }),
    ).toBe("ignored");
    expect(store.getActivity(ride.id)?.uploadState).toBe("pending");
  });

  it("completes uploads race-safely and supersedes stale failures when a ride was re-recorded", () => {
    const timestamps = ["2026-12-20T00:00:00.000Z", "2026-12-20T00:01:00.000Z", "2026-12-20T00:02:00.000Z"];
    const store = openTempStore(tempDbPath(), () => timestamps.shift() ?? "2026-12-20T00:02:00.000Z");
    const id = randomUUID();
    const first = store.recordActivity(summary({ id }), { userId: USER_A }).activity;

    // Wrong owner cannot complete A's upload.
    expect(
      store.completeActivityUpload(USER_B, id, first.updatedAt, "2026-12-20T00:03:00.000Z", "2026-12-20T00:03:00.000Z"),
    ).toBe(false);
    expect(store.getActivity(id)?.uploadState).toBe("pending");
    expect(store.listSyncQueue()).toHaveLength(1);

    expect(
      store.completeActivityUpload(USER_A, id, first.updatedAt, "2026-12-20T00:03:00.000Z", "2026-12-20T00:03:00.000Z"),
    ).toBe(true);
    expect(store.getActivity(id)).toMatchObject({
      uploadState: "synced",
      syncedAt: "2026-12-20T00:03:00.000Z",
      cloudUpdatedAt: "2026-12-20T00:03:00.000Z",
    });
    expect(store.listSyncQueue()).toEqual([]);

    // Re-recording the same ride makes it dirty again (new updated_at + queue row).
    const updated = store.recordActivity(summary({ id, distanceM: 13000 }), { userId: USER_A }).activity;
    expect(updated.uploadState).toBe("pending");
    // First record used 00:00 (queue row insert used 00:01); the re-record uses 00:02.
    expect(updated.updatedAt).toBe("2026-12-20T00:02:00.000Z");
    expect(updated.origin).toBe("local");
    expect(store.listSyncQueue()).toHaveLength(1);

    // An upload of the old version finishing late must not mark the new one synced.
    expect(
      store.completeActivityUpload(USER_A, id, first.updatedAt, "2026-12-20T00:04:00.000Z", "2026-12-20T00:04:00.000Z"),
    ).toBe(false);
    expect(store.getActivity(id)?.uploadState).toBe("pending");

    // Likewise a failure for the old version is superseded and resets the queue.
    expect(
      store.recordUploadFailure({
        userId: USER_A,
        activityId: id,
        expectedUpdatedAt: first.updatedAt,
        attempts: 3,
        nextAttemptAt: "2026-12-20T01:00:00.000Z",
        lastError: "network",
        failed: true,
      }),
    ).toBe("superseded");
    expect(store.getActivity(id)?.uploadState).toBe("pending");
    expect(store.listSyncQueue()[0]).toMatchObject({ attempts: 0, nextAttemptAt: null, lastError: null });

    // The current version completes and clears the outbox.
    expect(
      store.completeActivityUpload(USER_A, id, updated.updatedAt, "2026-12-20T00:05:00.000Z", "2026-12-20T00:05:00.000Z"),
    ).toBe(true);
    expect(store.getActivity(id)?.uploadState).toBe("synced");
    expect(store.listSyncQueue()).toEqual([]);
  });

  it("cleans up queue rows that no longer map to uploadable rides", () => {
    const dbPath = tempDbPath();
    const store = openTempStore(dbPath);
    const pending = store.recordActivity(summary(), { userId: USER_A }).activity;
    const local = store.recordActivity(summary(), { userId: USER_A, uploadState: "local" }).activity;
    const failed = store.recordActivity(summary(), { userId: USER_A }).activity;
    store.recordUploadFailure({
      userId: USER_A,
      activityId: failed.id,
      expectedUpdatedAt: failed.updatedAt,
      attempts: 1,
      nextAttemptAt: null,
      lastError: "rejected",
      failed: true,
    });
    const synced = store.recordActivity(summary(), { userId: USER_A }).activity;
    store.completeActivityUpload(USER_A, synced.id, synced.updatedAt, "2026-12-20T00:00:00.000Z", null);
    // Orphan queue rows and rows whose activity is gone/synced/local/deleted.
    store.enqueueSync({ entityType: "activity", entityId: randomUUID(), operation: "upsert" });
    store.enqueueSync({ entityType: "activity", entityId: local.id, operation: "upsert" });
    store.enqueueSync({ entityType: "activity", entityId: synced.id, operation: "upsert" });
    store.enqueueSync({ entityType: "activity", entityId: randomUUID(), operation: "upsert" });
    store.enqueueSync({ entityType: "gear", entityId: randomUUID(), operation: "upsert" });

    const removed = store.cleanupSyncQueue();
    expect(removed).toBe(4);
    const remaining = store.listSyncQueue();
    expect(remaining.filter((q) => q.entityType === "activity").map((q) => q.entityId).sort()).toEqual(
      [pending.id, failed.id].sort(),
    );
    expect(remaining.some((q) => q.entityType === "gear")).toBe(true);

    // Soft-deleting a pending ride removes its queue row too.
    const raw = rawOpen(dbPath);
    raw.prepare("UPDATE activities SET deleted_at = ? WHERE id = ?").run("2026-12-21T00:00:00.000Z", pending.id);
    store.cleanupSyncQueue();
    expect(store.listSyncQueue().filter((q) => q.entityType === "activity").map((q) => q.entityId)).toEqual([
      failed.id,
    ]);
  });
});

describe("local store cloud merge rules", () => {
  it("inserts cloud-only rides as synced cloud copies with no upload queue entry", () => {
    const store = openTempStore();
    const incoming = cloudActivity({
      distanceM: 21000.5,
      elevationGainM: 420,
      avgHrBpm: null,
      maxHrBpm: null,
      avgSpeedMps: 7.25,
      maxSpeedMps: 11.5,
      calories: null,
      tssLoad: null,
      summary: { kind: "free-ride", completed: true, distanceSource: "route" },
    });
    const first = store.mergeCloudActivities(USER_A, [incoming], "2026-12-20T12:00:00.000Z");
    expect(first).toEqual({ inserted: 1, updated: 0, unchanged: 0, skipped: 0 });
    const row = store.getActivity(incoming.id, { userId: USER_A });
    expect(row).toMatchObject({
      id: incoming.id,
      userId: USER_A,
      startedAt: incoming.startedAt,
      endedAt: incoming.endedAt,
      durationS: 1800,
      distanceM: 21000.5,
      elevationGainM: 420,
      avgPowerW: 181.5,
      avgHrBpm: null,
      avgSpeedMps: 7.25,
      maxSpeedMps: 11.5,
      calories: null,
      tssLoad: null,
      uploadState: "synced",
      origin: "cloud",
      cloudUpdatedAt: incoming.cloudUpdatedAt,
      syncedAt: "2026-12-20T12:00:00.000Z",
      createdAt: incoming.createdAt,
      deletedAt: null,
    });
    expect(store.listSyncQueue()).toEqual([]);
    // Idempotent repeat: no duplicate, no change.
    const second = store.mergeCloudActivities(USER_A, [incoming], "2026-12-20T12:05:00.000Z");
    expect(second).toEqual({ inserted: 0, updated: 0, unchanged: 1, skipped: 0 });
    expect(store.countActivities({ userId: USER_A })).toBe(1);
    expect(store.getActivity(incoming.id)?.syncedAt).toBe("2026-12-20T12:00:00.000Z");
    // Invisible to another account, visible in signed-out local history only as
    // a local-origin row? No: cloud cache copies stay hidden while signed out.
    expect(store.getActivity(incoming.id, { userId: USER_B })).toBeNull();
    expect(store.getActivity(incoming.id, { userId: null })).toBeNull();
  });

  it("never clobbers pending, failed, local-only, guest or soft-deleted local rows", () => {
    const dbPath = tempDbPath();
    const store = openTempStore(dbPath);
    const pending = store.recordActivity(summary({ id: randomUUID(), distanceM: 5000 }), {
      userId: USER_A,
    }).activity;
    const failed = store.recordActivity(summary({ id: randomUUID(), distanceM: 6000 }), {
      userId: USER_A,
    }).activity;
    store.recordUploadFailure({
      userId: USER_A,
      activityId: failed.id,
      expectedUpdatedAt: failed.updatedAt,
      attempts: 5,
      nextAttemptAt: null,
      lastError: "rejected",
      failed: true,
    });
    const localOnly = store.recordActivity(summary({ id: randomUUID(), distanceM: 7000 }), {
      userId: USER_A,
      uploadState: "local",
    }).activity;
    const guest = store.recordActivity(summary({ id: randomUUID(), distanceM: 8000 })).activity;
    const deleted = store.recordActivity(summary({ id: randomUUID(), distanceM: 9000 }), {
      userId: USER_A,
    }).activity;
    const raw = rawOpen(dbPath);
    raw.prepare("UPDATE activities SET deleted_at = ? WHERE id = ?").run(
      "2026-12-20T00:00:00.000Z",
      deleted.id,
    );

    const newer = "2026-12-31T00:00:00.000Z";
    const result = store.mergeCloudActivities(
      USER_A,
      [
        cloudActivity({ id: pending.id, distanceM: 111, cloudUpdatedAt: newer }),
        cloudActivity({ id: failed.id, distanceM: 222, cloudUpdatedAt: newer }),
        cloudActivity({ id: localOnly.id, distanceM: 333, cloudUpdatedAt: newer }),
        cloudActivity({ id: guest.id, distanceM: 444, cloudUpdatedAt: newer }),
        cloudActivity({ id: deleted.id, distanceM: 555, cloudUpdatedAt: newer }),
      ],
      "2026-12-31T00:01:00.000Z",
    );
    expect(result).toEqual({ inserted: 0, updated: 0, unchanged: 0, skipped: 5 });
    // Local content is untouched and queued work kept.
    expect(store.getActivity(pending.id)).toMatchObject({ distanceM: 5000, uploadState: "pending" });
    expect(store.getActivity(failed.id)).toMatchObject({ distanceM: 6000, uploadState: "failed" });
    expect(store.getActivity(localOnly.id)).toMatchObject({ distanceM: 7000, uploadState: "local", origin: "local" });
    expect(store.getActivity(guest.id)).toMatchObject({ distanceM: 8000, userId: null, uploadState: "pending" });
    // Soft-deleted tombstone stays deleted (and hidden from reads).
    expect(store.getActivity(deleted.id)).toBeNull();
    const rawRow = raw.prepare("SELECT distance_m, deleted_at FROM activities WHERE id = ?").get(deleted.id);
    expect(rawRow).toMatchObject({ distance_m: 9000 });
    expect(rawRow?.deleted_at).toBe("2026-12-20T00:00:00.000Z");
    // Pending queue rows stay intact (pending ride, failed ride, guest ride and
    // the locally soft-deleted ride until cleanupSyncQueue runs).
    const queueIds = store.listSyncQueue().map((q) => q.entityId).sort();
    expect(queueIds).toEqual([deleted.id, failed.id, guest.id, pending.id].sort());
  });

  it("updates synced local rows only when the cloud copy is newer, preserving origin/provenance", () => {
    const store = openTempStore();
    const ride = store.recordActivity(summary({ distanceM: 12345.67 }), { userId: USER_A }).activity;
    // Upload completed at cloud revision T1.
    const t1 = "2026-12-20T10:00:00.000Z";
    const t2 = "2026-12-20T11:00:00.000Z";
    expect(store.completeActivityUpload(USER_A, ride.id, ride.updatedAt, "2026-12-20T10:05:00.000Z", t1)).toBe(true);
    const before = store.getActivity(ride.id);

    // Older cloud revision -> no-op.
    expect(
      store.mergeCloudActivities(USER_A, [
        cloudActivity({ id: ride.id, distanceM: 1, cloudUpdatedAt: "2026-12-20T09:00:00.000Z" }),
      ]),
    ).toEqual({ inserted: 0, updated: 0, unchanged: 1, skipped: 0 });
    expect(store.getActivity(ride.id)).toEqual(before);

    // Same revision -> no-op (idempotent repeat).
    expect(
      store.mergeCloudActivities(USER_A, [
        cloudActivity({ id: ride.id, distanceM: 2, cloudUpdatedAt: t1 }),
      ]),
    ).toEqual({ inserted: 0, updated: 0, unchanged: 1, skipped: 0 });
    expect(store.getActivity(ride.id)?.distanceM).toBe(12345.67);

    // Newer cloud revision -> fields updated, origin stays local, created_at and
    // local timestamps/provenance preserved, state stays synced.
    expect(
      store.mergeCloudActivities(
        USER_A,
        [
          cloudActivity({
            id: ride.id,
            distanceM: 15000.25,
            elevationGainM: 222,
            avgPowerW: 205.5,
            avgHrBpm: null,
            maxHrBpm: null,
            avgSpeedMps: null,
            maxSpeedMps: null,
            summary: { kind: "workout", completed: false },
            createdAt: "2026-12-01T00:00:00.000Z",
            cloudUpdatedAt: t2,
          }),
        ],
        "2026-12-20T11:05:00.000Z",
      ),
    ).toEqual({ inserted: 0, updated: 1, unchanged: 0, skipped: 0 });
    const after = store.getActivity(ride.id);
    expect(after).toMatchObject({
      id: ride.id,
      userId: USER_A,
      origin: "local",
      uploadState: "synced",
      distanceM: 15000.25,
      elevationGainM: 222,
      avgPowerW: 205.5,
      avgHrBpm: null,
      maxHrBpm: null,
      avgSpeedMps: null,
      maxSpeedMps: null,
      summary: { kind: "workout", completed: false },
      cloudUpdatedAt: t2,
      syncedAt: "2026-12-20T11:05:00.000Z",
      createdAt: before?.createdAt,
      updatedAt: before?.updatedAt,
      claimedAt: null,
    });
    expect(store.listSyncQueue()).toEqual([]);
  });

  it("updates synced rows with unknown cloud revision and never touches another account's row", () => {
    const store = openTempStore();
    const legacy = store.recordActivity(summary({ distanceM: 1000 }), { userId: USER_A }).activity;
    // Simulate a row marked synced without a stored cloud revision (pre-v2 data).
    const syncedNoRevision = store.recordActivity(summary({ distanceM: 2000 }), { userId: USER_A }).activity;
    store.completeActivityUpload(USER_A, syncedNoRevision.id, syncedNoRevision.updatedAt, "2026-12-20T00:00:00.000Z", null);
    const other = store.recordActivity(summary({ distanceM: 3000 }), { userId: USER_A }).activity;
    store.completeActivityUpload(USER_A, other.id, other.updatedAt, "2026-12-20T00:00:00.000Z", "2026-12-21T00:00:00.000Z");

    expect(
      store.mergeCloudActivities(
        USER_A,
        [
          cloudActivity({ id: legacy.id, distanceM: 1111, cloudUpdatedAt: "2026-12-20T01:00:00.000Z" }),
          cloudActivity({
            id: syncedNoRevision.id,
            distanceM: 2222,
            cloudUpdatedAt: "2026-12-20T01:00:00.000Z",
          }),
          cloudActivity({ id: other.id, distanceM: 3333, cloudUpdatedAt: "2026-12-20T01:00:00.000Z" }),
        ],
        "2026-12-20T01:05:00.000Z",
      ),
    ).toEqual({ inserted: 0, updated: 1, unchanged: 1, skipped: 1 });
    expect(store.getActivity(syncedNoRevision.id)).toMatchObject({
      distanceM: 2222,
      cloudUpdatedAt: "2026-12-20T01:00:00.000Z",
    });
    // `legacy` was pending (dirty), so it must have been skipped not updated.
    expect(store.getActivity(legacy.id)).toMatchObject({ distanceM: 1000, uploadState: "pending" });
    // `other` is synced with a newer local revision than the cloud row -> unchanged.
    expect(store.getActivity(other.id)?.distanceM).toBe(3000);
    expect(store.getActivity(other.id)?.cloudUpdatedAt).toBe("2026-12-21T00:00:00.000Z");

    // A cloud row with the same UUID belonging to a different local owner is
    // never stolen by a merge for user B.
    const resultB = store.mergeCloudActivities(USER_B, [
      cloudActivity({ id: other.id, distanceM: 4444, cloudUpdatedAt: "2026-12-21T00:00:00.000Z" }),
      cloudActivity({ distanceM: 5555 }),
    ]);
    expect(resultB).toEqual({ inserted: 1, updated: 0, unchanged: 0, skipped: 1 });
    expect(store.getActivity(other.id)).toMatchObject({ userId: USER_A, distanceM: 3000 });
  });

  it("keeps local gear links only when the gear exists locally for the same owner", () => {
    const store = openTempStore();
    const localGear = randomUUID();
    const remoteGear = randomUUID();
    const guestGear = randomUUID();
    store.upsertGear({ id: localGear, name: "Gravel Bike", isDefault: true }, { userId: USER_A });
    store.upsertGear({ id: guestGear, name: "Guest Bike" }, { userId: null });

    const unknownGear = cloudActivity({ gearId: remoteGear });
    const foreignGuestGear = cloudActivity({ gearId: guestGear });
    const knownGear = cloudActivity({ gearId: localGear });
    store.mergeCloudActivities(USER_A, [unknownGear, foreignGuestGear, knownGear]);
    expect(store.getActivity(unknownGear.id)?.gearId).toBeNull();
    expect(store.getActivity(foreignGuestGear.id)?.gearId).toBeNull();
    expect(store.getActivity(knownGear.id)?.gearId).toBe(localGear);

    // A later cloud update with no gear keeps the existing local link.
    store.mergeCloudActivities(USER_A, [
      cloudActivity({
        id: knownGear.id,
        gearId: null,
        distanceM: 13000,
        cloudUpdatedAt: "2026-12-20T12:00:00.000Z",
      }),
    ]);
    expect(store.getActivity(knownGear.id)).toMatchObject({ gearId: localGear, distanceM: 13000 });

    // A local synced ride linked to local gear keeps/unlinks per merge: cloud
    // gear id known locally is applied; missing known local gear is preserved.
    const ride = store.recordActivity(summary({ gearId: localGear }), { userId: USER_A }).activity;
    store.completeActivityUpload(USER_A, ride.id, ride.updatedAt, "2026-12-20T12:00:00.000Z", "2026-12-20T12:00:00.000Z");
    store.mergeCloudActivities(USER_A, [
      cloudActivity({ id: ride.id, gearId: remoteGear, cloudUpdatedAt: "2026-12-20T12:30:00.000Z" }),
    ]);
    expect(store.getActivity(ride.id)?.gearId).toBe(localGear);
  });
});
