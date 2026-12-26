import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ActivitySummaryInput } from "../../../desktop/electron/activity-contract";
import {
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
  it("creates schema v1 in WAL mode and records the migration idempotently", () => {
    const dbPath = tempDbPath();
    const store = openTempStore(dbPath);
    expect(store.schemaVersion).toBe(1);

    const raw = rawOpen(dbPath);
    expect(raw.prepare("PRAGMA journal_mode").get()).toMatchObject({ journal_mode: "wal" });
    expect(readUserVersion(raw)).toBe(1);
    const migrations = raw.prepare("SELECT version, name FROM schema_migrations").all();
    expect(migrations).toEqual([
      expect.objectContaining({ version: 1, name: "activities_gear_sync_queue" }),
    ]);

    expect(migrateLocalDatabase(raw).applied).toEqual([]);
    expect(readUserVersion(raw)).toBe(1);

    store.close();
    stores.length = 0;
    // Re-opening an already migrated database is a no-op that keeps data.
    const reopened = openTempStore(dbPath);
    expect(reopened.schemaVersion).toBe(1);
    const rawAfter = rawOpen(dbPath);
    expect(rawAfter.prepare("SELECT COUNT(*) AS count FROM schema_migrations").get()).toEqual(
      expect.objectContaining({ count: 1 }),
    );
  });

  it("applies pending migrations once on a fresh database through the runner", () => {
    const db = rawOpen(tempDbPath("runner.db"));
    configureLocalDatabase(db);
    expect(readUserVersion(db)).toBe(0);
    expect(migrateLocalDatabase(db).applied).toEqual([1]);
    expect(migrateLocalDatabase(db).applied).toEqual([]);
    expect(readUserVersion(db)).toBe(1);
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
      source: "caderide",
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
    expect(reopened.schemaVersion).toBe(1);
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
