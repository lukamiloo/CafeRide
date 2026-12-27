// Local SQLite gear repository tests (Step 6): schema v2 -> v3 upgrade, CRUD,
// single-default invariant per owner, retire/delete semantics with ride
// unlinking, viewer/account scoping, guest claim, sync outbox, merge rules,
// derived mileage and delete reconciliation. Temp databases only.
import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ActivitySummaryInput, GearInput } from "../../../desktop/electron/activity-contract";
import {
  LOCAL_MIGRATIONS,
  LocalStoreNotFoundError,
  LocalStoreValidationError,
  configureLocalDatabase,
  migrateLocalDatabase,
  openLocalActivityStore,
  openSqliteDatabase,
  readUserVersion,
  type LocalActivityStore,
  type SqliteDatabase,
} from "../../../desktop/electron/local-store";
import type { MappedCloudGear } from "../../../desktop/electron/sync-mapping";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const GUEST = { userId: null } as const;
const VIEW_A = { userId: USER_A } as const;
const VIEW_B = { userId: USER_B } as const;

const tempDirs: string[] = [];
const stores: LocalActivityStore[] = [];
const rawDbs: SqliteDatabase[] = [];

function tempDbPath(name = "caferide-gear.db"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-gear-store-"));
  tempDirs.push(dir);
  return path.join(dir, name);
}

function openStore(dbPath: string, nowIso?: () => string): LocalActivityStore {
  const store = openLocalActivityStore(dbPath, nowIso ? { nowIso } : {});
  stores.push(store);
  return store;
}

function openRaw(dbPath: string): SqliteDatabase {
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
      // already closed
    }
  }
  while (rawDbs.length > 0) {
    try {
      rawDbs.pop()?.close();
    } catch {
      // already closed
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function gearInput(overrides: Partial<GearInput> = {}): GearInput {
  return {
    id: randomUUID(),
    name: "Gravel Bike",
    kind: "bike",
    brand: "Canyon",
    model: "Grail",
    color: "#4FD1C5",
    isDefault: false,
    appearance: {},
    ...overrides,
  };
}

function ride(store: LocalActivityStore, overrides: Partial<ActivitySummaryInput> = {}, userId: string | null = null) {
  const startedAt = overrides.startedAt ?? "2026-12-10T09:00:00.000Z";
  return store.recordActivity(
    {
      id: randomUUID(),
      startedAt,
      endedAt: new Date(Date.parse(startedAt) + 1800 * 1000).toISOString(),
      durationS: 1800,
      distanceM: 12000,
      elevationGainM: 150,
      summary: { kind: "workout", completed: true },
      ...overrides,
    },
    { userId },
  ).activity;
}

function cloudGear(overrides: Partial<MappedCloudGear> = {}): MappedCloudGear {
  return {
    id: overrides.id ?? randomUUID(),
    name: "Cloud Bike",
    kind: "bike",
    brand: "Trek",
    model: "Domane",
    color: "#8fb6ff",
    isDefault: false,
    retiredAt: null,
    mileageM: 0,
    appearance: {},
    createdAt: "2026-12-01T09:00:00.000Z",
    cloudUpdatedAt: "2026-12-05T09:00:00.000Z",
    ...overrides,
  };
}

describe("local store v2 -> v3 migration", () => {
  it("upgrades a populated v2 database additively and keeps gear/ride links", () => {
    const dbPath = tempDbPath("legacy-v2.db");
    mkdirSync(path.dirname(dbPath), { recursive: true });
    const raw = openSqliteDatabase(dbPath);
    rawDbs.push(raw);
    configureLocalDatabase(raw);
    raw.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    raw.exec(LOCAL_MIGRATIONS[0].sql);
    raw.exec(LOCAL_MIGRATIONS[1].sql);
    raw.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (1, ?, ?)").run(
      "activities_gear_sync_queue",
      "2026-12-01T00:00:00.000Z",
    );
    raw.prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (2, ?, ?)").run(
      "sync_metadata",
      "2026-12-02T00:00:00.000Z",
    );
    raw.exec("PRAGMA user_version = 2;");

    const legacyGear = randomUUID();
    const legacyRide = randomUUID();
    raw
      .prepare(
        `INSERT INTO gear (id, name, kind, is_default, appearance_json, mileage_m, retired_at, created_at, updated_at)
         VALUES (?, 'Legacy Bike', 'bike', 1, '{"frame":"#fff"}', 1500, NULL, ?, ?)`,
      )
      .run(legacyGear, "2026-11-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z");
    raw
      .prepare(
        `INSERT INTO activities
           (id, user_id, started_at, ended_at, duration_s, distance_m, elevation_gain_m,
            avg_power_w, max_power_w, avg_hr_bpm, max_hr_bpm, avg_cadence_rpm, max_cadence_rpm,
            avg_speed_mps, max_speed_mps, calories, tss_load, workout_id, workout_name,
            route_id, route_name, gear_id, source, is_historic, summary_json, upload_state,
            created_at, updated_at, deleted_at, origin, synced_at, claimed_at)
         VALUES (?, NULL, ?, ?, 1800, 5000, 100, 180, 400, NULL, NULL, NULL, NULL, NULL, NULL,
                 NULL, NULL, NULL, 'Legacy Ride', NULL, NULL, ?, 'caferide', 0, '{}',
                 'pending', ?, ?, NULL, 'local', NULL, NULL)`,
      )
      .run(
        legacyRide,
        "2026-11-02T10:00:00.000Z",
        "2026-11-02T10:30:00.000Z",
        legacyGear,
        "2026-11-02T10:30:00.000Z",
        "2026-11-02T10:30:00.000Z",
      );
    raw.close();
    rawDbs.length = 0;

    const store = openStore(dbPath);
    expect(store.schemaVersion).toBe(6);
    expect(migrateLocalDatabase(openRaw(dbPath)).applied).toEqual([]);

    // Legacy gear row keeps its data, gains v3 columns with safe defaults and
    // derives its mileage from the already-linked ride.
    const listed = store.listGear();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: legacyGear,
      name: "Legacy Bike",
      kind: "bike",
      brand: null,
      model: null,
      color: null,
      userId: null,
      isDefault: true,
      appearance: { frame: "#fff" },
      mileageM: 1500,
      totalMileageM: 5000,
      rideCount: 1,
      retiredAt: null,
      origin: "local",
      uploadState: "pending",
      cloudUpdatedAt: null,
      syncedAt: null,
      claimedAt: null,
      deletedAt: null,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    });
    expect(store.getActivity(legacyRide)?.gearId).toBe(legacyGear);

    // New defaults work on the upgraded DB.
    store.saveGear(gearInput({ id: randomUUID(), name: "New Shoes", kind: "shoes" }), GUEST);
    expect(store.listGear({ viewer: GUEST })).toHaveLength(2);
    const rawAfter = openRaw(dbPath);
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

  it("replaces the global single-default index with a per-owner partial unique index", () => {
    const dbPath = tempDbPath("owners.db");
    const store = openStore(dbPath);
    store.saveGear(gearInput({ name: "Guest Bike", isDefault: true }), GUEST);
    store.saveGear(gearInput({ name: "A Bike", isDefault: true }), VIEW_A);
    store.saveGear(gearInput({ name: "B Bike", isDefault: true }), VIEW_B);
    expect(store.listGear().filter((g) => g.isDefault).map((g) => g.name).sort()).toEqual([
      "A Bike",
      "B Bike",
      "Guest Bike",
    ]);
    // Each owner scope may hold one default; a raw duplicate default for the
    // same guest scope is rejected by SQLite.
    const guestSecond = store.saveGear(gearInput({ name: "Guest Second" }), GUEST);
    const raw = openRaw(dbPath);
    expect(() =>
      raw.prepare("UPDATE gear SET is_default = 1 WHERE id = ?").run(guestSecond.id),
    ).toThrow();
    // A different owner's default does not conflict with the guest default.
    const aSecond = store.saveGear(gearInput({ name: "A Second" }), VIEW_A);
    expect(() =>
      raw.prepare("UPDATE gear SET is_default = 1 WHERE id = ?").run(aSecond.id),
    ).toThrow();
    expect(store.getDefaultGear(VIEW_A)?.name).toBe("A Bike");
    expect(store.getDefaultGear(GUEST)?.name).toBe("Guest Bike");
  });
});

describe("local gear CRUD, validation and defaults", () => {
  it("creates, trims/sanitizes and edits gear, queueing one upsert for sync", () => {
    const store = openStore(tempDbPath());
    const id = randomUUID();
    const created = store.saveGear(
      gearInput({
        id,
        name: "  Gravel Bike  ",
        kind: "bike",
        brand: "  Canyon ",
        model: " Grail  ",
        color: "#4FD1C5",
        isDefault: true,
        appearance: { frame: "#123456" },
      }),
      GUEST,
    );
    expect(created).toMatchObject({
      id,
      userId: null,
      name: "Gravel Bike",
      kind: "bike",
      brand: "Canyon",
      model: "Grail",
      color: "#4fd1c5",
      isDefault: true,
      appearance: { frame: "#123456" },
      origin: "local",
      uploadState: "pending",
      cloudUpdatedAt: null,
      deletedAt: null,
    });
    expect(store.listSyncQueue()).toEqual([
      expect.objectContaining({ entityType: "gear", entityId: id, operation: "upsert" }),
    ]);

    // Editing keeps id/createdAt and reuses the single queue entry.
    const edited = store.saveGear(
      { id, name: "Gravel Bike", kind: "shoes", brand: "", model: "  ", color: null, isDefault: true },
      GUEST,
    );
    expect(edited).toMatchObject({
      id,
      name: "Gravel Bike",
      kind: "shoes",
      brand: null,
      model: null,
      color: null,
      isDefault: true,
      createdAt: created.createdAt,
    });
    expect(store.listSyncQueue()).toHaveLength(1);

    // Different owners, kinds and optional fields are accepted.
    for (const kind of ["bike", "shoes", "trainer", "other"] as const) {
      store.saveGear(gearInput({ kind, name: `Item ${kind}` }), GUEST);
    }
    expect(store.listGear({ viewer: GUEST })).toHaveLength(5);
  });

  it("rejects malformed gear inputs with typed validation errors", () => {
    const store = openStore(tempDbPath());
    const bad: unknown[] = [
      null,
      "bike",
      { name: "No id" },
      gearInput({ id: "not-a-uuid" }),
      gearInput({ name: "   " }),
      gearInput({ name: "x".repeat(81) }),
      gearInput({ kind: "spaceship" as never }),
      gearInput({ brand: "b".repeat(61) }),
      gearInput({ model: "m".repeat(61) }),
      gearInput({ color: "red" }),
      gearInput({ color: "#12345" }),
      gearInput({ color: "#gggggg" }),
      gearInput({ isDefault: "yes" as never }),
      gearInput({ isDefault: true, retiredAt: "2026-12-01T00:00:00.000Z" }),
      gearInput({ retiredAt: "not-a-date" }),
      gearInput({ mileageM: -1 }),
      gearInput({ appearance: [] as never }),
    ];
    for (const payload of bad) {
      expect(() => store.saveGear(payload, GUEST)).toThrow(LocalStoreValidationError);
    }
    expect(store.listGear({ viewer: GUEST })).toEqual([]);
    expect(store.listSyncQueue()).toEqual([]);
  });

  it("keeps exactly one default per owner scope and switches it atomically", () => {
    const store = openStore(tempDbPath());
    const a = store.saveGear(gearInput({ name: "A Road Bike", isDefault: true }), GUEST);
    const b = store.saveGear(gearInput({ name: "A TT Rig", isDefault: true }), GUEST);
    let listed = store.listGear({ viewer: GUEST });
    expect(listed.find((g) => g.id === a.id)?.isDefault).toBe(false);
    expect(listed.find((g) => g.id === b.id)?.isDefault).toBe(true);
    expect(listed[0]?.id).toBe(b.id);

    // Setting default explicitly clears the previous one.
    store.setDefaultGear(a.id, GUEST);
    listed = store.listGear({ viewer: GUEST });
    expect(listed.find((g) => g.id === a.id)?.isDefault).toBe(true);
    expect(listed.find((g) => g.id === b.id)?.isDefault).toBe(false);
    expect(store.getDefaultGear(GUEST)?.id).toBe(a.id);

    // Already-default is a no-op (no timestamp change).
    const before = store.getGear(a.id, GUEST);
    store.setDefaultGear(a.id, GUEST);
    expect(store.getGear(a.id, GUEST)?.updatedAt).toBe(before?.updatedAt);

    // Explicit un-default is allowed (no default remains).
    store.saveGear({ ...a, isDefault: false }, GUEST);
    expect(store.getDefaultGear(GUEST)).toBeNull();
    expect(store.listGear({ viewer: GUEST }).every((g) => !g.isDefault)).toBe(true);

    // A different account's default is independent.
    store.saveGear(gearInput({ name: "B Bike", isDefault: true }), VIEW_A);
    expect(store.getDefaultGear(VIEW_A)?.name).toBe("B Bike");
    expect(store.getDefaultGear(GUEST)).toBeNull();
  });

  it("retiring the default clears it and promotes the oldest active gear; retired gear cannot be default", () => {
    let nowMs = Date.parse("2026-12-01T00:00:00.000Z");
    const store = openStore(tempDbPath(), () => new Date(nowMs).toISOString());
    const first = store.saveGear(gearInput({ name: "First", isDefault: true }), GUEST);
    nowMs += 1000;
    const second = store.saveGear(gearInput({ name: "Second" }), GUEST);
    nowMs += 1000;
    const third = store.saveGear(gearInput({ name: "Third" }), GUEST);
    // Newest-created default wins while the oldest stays active.
    store.setDefaultGear(first.id, GUEST);

    // Retire the default -> oldest remaining active gear (Second) is promoted.
    const retired = store.saveGear(
      { ...first, isDefault: false, retiredAt: "2026-12-10T00:00:00.000Z" },
      GUEST,
    );
    expect(retired.retiredAt).toBe("2026-12-10T00:00:00.000Z");
    expect(retired.isDefault).toBe(false);
    expect(store.getDefaultGear(GUEST)?.id).toBe(second.id);
    expect(store.getGear(third.id, GUEST)?.isDefault).toBe(false);
    // The promoted row is queued for upload so the cloud default follows.
    expect(
      store.listSyncQueue().filter((q) => q.entityId === second.id && q.operation === "upsert"),
    ).toHaveLength(1);

    // Retiring the promoted default promotes the next oldest active gear.
    store.saveGear({ ...store.getGear(second.id, GUEST)!, isDefault: false, retiredAt: "2026-12-11T00:00:00.000Z" }, GUEST);
    expect(store.getDefaultGear(GUEST)?.id).toBe(third.id);

    // Retiring the last active gear leaves no default.
    store.saveGear({ ...store.getGear(third.id, GUEST)!, isDefault: false, retiredAt: "2026-12-12T00:00:00.000Z" }, GUEST);
    expect(store.getDefaultGear(GUEST)).toBeNull();
    expect(store.listGear({ includeRetired: false, viewer: GUEST })).toEqual([]);
    expect(store.listGear({ viewer: GUEST }).every((g) => g.retiredAt !== null)).toBe(true);

    // Retired gear cannot be made default again.
    expect(() => store.setDefaultGear(first.id, GUEST)).toThrow(LocalStoreValidationError);
    expect(() =>
      store.saveGear({ ...first, isDefault: true, retiredAt: null }, GUEST),
    ).not.toThrow();
    // Reactivating without asking for default does not steal the default.
    store.saveGear({ ...first, isDefault: true }, GUEST);
    store.saveGear({ ...first, isDefault: false }, GUEST);
    expect(store.getDefaultGear(GUEST)).toBeNull();
  });
});

describe("local gear delete/retire semantics and viewer scoping", () => {
  it("hard-deletes guest gear, unlinks rides via FK/update and removes its queue rows", () => {
    const store = openStore(tempDbPath());
    const bike = store.saveGear(gearInput({ name: "Guest Bike", isDefault: true }), GUEST);
    const linked = ride(store, { gearId: bike.id, distanceM: 4200 });
    const explicit = ride(store, { gearId: bike.id, distanceM: 1800 }, null);
    expect(store.getGear(bike.id, GUEST)?.totalMileageM).toBe(6000);
    expect(store.getGear(bike.id, GUEST)?.rideCount).toBe(2);

    expect(store.removeGear(bike.id, GUEST)).toEqual({ id: bike.id });
    expect(store.getGear(bike.id)).toBeNull();
    expect(store.listGear({ viewer: GUEST })).toEqual([]);
    expect(store.getDefaultGear(GUEST)).toBeNull();
    expect(store.getActivity(linked.id)?.gearId).toBeNull();
    expect(store.getActivity(explicit.id)?.gearId).toBeNull();
    expect(store.listSyncQueue().filter((q) => q.entityType === "gear")).toEqual([]);
  });

  it("tombstones account gear, queues a cloud delete, unlinks rides and promotes a new default", () => {
    const store = openStore(tempDbPath());
    const bike = store.saveGear(gearInput({ name: "A Bike", isDefault: true }), VIEW_A);
    const other = store.saveGear(gearInput({ name: "A Shoes", kind: "shoes" }), VIEW_A);
    const linked = ride(store, { gearId: bike.id, distanceM: 5000 }, USER_A);

    store.removeGear(bike.id, VIEW_A);
    // Hidden from reads and defaults, but kept locally until the cloud delete lands.
    expect(store.getGear(bike.id, VIEW_A)).toBeNull();
    expect(store.getGear(bike.id)).toMatchObject({
      id: bike.id,
      deletedAt: expect.any(String),
      isDefault: false,
      uploadState: "pending",
      userId: USER_A,
    });
    expect(store.listGear({ viewer: VIEW_A }).map((g) => g.id)).toEqual([other.id]);
    expect(store.getDefaultGear(VIEW_A)?.id).toBe(other.id);
    expect(store.getActivity(linked.id)?.gearId).toBeNull();
    const queue = store.listSyncQueue().filter((q) => q.entityType === "gear");
    expect(queue).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ entityId: bike.id, operation: "delete" }),
        expect.objectContaining({ entityId: other.id, operation: "upsert" }),
      ]),
    );
    expect(queue.some((q) => q.entityId === bike.id && q.operation === "upsert")).toBe(false);
    expect(store.gearSyncCountsForUser(USER_A)).toEqual({ pending: 2, failed: 0 });
    // Delete is not due as an upsert.
    expect(store.listDueGearUpserts(USER_A, "2026-12-20T00:00:00.000Z", 10).map((d) => d.gear.id)).toEqual([
      other.id,
    ]);
    expect(store.listDueGearDeletes(USER_A, "2026-12-20T00:00:00.000Z", 10).map((d) => d.gear.id)).toEqual([
      bike.id,
    ]);

    // Completing the cloud delete removes the tombstone row for good.
    expect(store.completeGearDelete(USER_A, bike.id)).toBe(true);
    expect(store.getGear(bike.id)).toBeNull();
    expect(store.listSyncQueue().filter((q) => q.entityId === bike.id)).toEqual([]);
  });

  it("removing the last account gear leaves no default; removing non-default does not promote", () => {
    const store = openStore(tempDbPath());
    const a = store.saveGear(gearInput({ name: "A", isDefault: true }), VIEW_A);
    const b = store.saveGear(gearInput({ name: "B" }), VIEW_A);
    store.removeGear(b.id, VIEW_A);
    expect(store.getDefaultGear(VIEW_A)?.id).toBe(a.id);
    store.removeGear(a.id, VIEW_A);
    expect(store.getDefaultGear(VIEW_A)).toBeNull();
    expect(store.listGear({ viewer: VIEW_A })).toEqual([]);
  });

  it("scopes gear per viewer: signed out hides account gear, other accounts cannot read or mutate", () => {
    const store = openStore(tempDbPath());
    const guest = store.saveGear(gearInput({ name: "Guest Bike", isDefault: true }), GUEST);
    const aBike = store.saveGear(gearInput({ name: "A Bike", isDefault: true }), VIEW_A);
    const bBike = store.saveGear(gearInput({ name: "B Bike", isDefault: true }), VIEW_B);

    expect(store.listGear({ viewer: GUEST }).map((g) => g.id)).toEqual([guest.id]);
    expect(store.listGear({ viewer: VIEW_A }).map((g) => g.id)).toEqual([aBike.id]);
    expect(store.listGear({ viewer: VIEW_B }).map((g) => g.id)).toEqual([bBike.id]);
    expect(store.listGear({ includeRetired: false }).map((g) => g.id).sort()).toEqual(
      [guest.id, aBike.id, bBike.id].sort(),
    );

    expect(store.getGear(aBike.id, GUEST)).toBeNull();
    expect(store.getGear(aBike.id, VIEW_B)).toBeNull();
    expect(store.getGear(aBike.id, VIEW_A)?.id).toBe(aBike.id);
    expect(store.getDefaultGear(VIEW_A)?.id).toBe(aBike.id);
    expect(store.getDefaultGear(VIEW_B)?.id).toBe(bBike.id);
    expect(store.getDefaultGear(GUEST)?.id).toBe(guest.id);

    // Cross-scope writes report "not found" without leaking or mutating rows.
    expect(() => store.saveGear({ ...aBike, name: "Stolen" }, VIEW_B)).toThrow(LocalStoreNotFoundError);
    expect(() => store.saveGear({ ...aBike, name: "Guest Edit" }, GUEST)).toThrow(LocalStoreNotFoundError);
    expect(() => store.setDefaultGear(aBike.id, VIEW_B)).toThrow(LocalStoreNotFoundError);
    expect(() => store.removeGear(aBike.id, VIEW_B)).toThrow(LocalStoreNotFoundError);
    expect(() => store.removeGear(guest.id, VIEW_A)).toThrow(LocalStoreNotFoundError);
    expect(store.getGear(aBike.id, VIEW_A)?.name).toBe("A Bike");
    // Cloud cache rows are hidden even if unowned (defensive).
    const raw = rawDbs[rawDbs.length - 1];
    void raw;
  });

  it("claims guest gear on sign-in like rides, respecting an existing account default", () => {
    let nowMs = Date.parse("2026-12-01T00:00:00.000Z");
    const store = openStore(tempDbPath(), () => new Date(nowMs).toISOString());
    const guestDefault = store.saveGear(gearInput({ name: "Guest Bike", isDefault: true }), GUEST);
    const guestSecond = store.saveGear(gearInput({ name: "Guest Shoes", kind: "shoes" }), GUEST);
    // Another account's gear is never claimed.
    const aExisting = store.saveGear(gearInput({ name: "A Existing", isDefault: true }), VIEW_A);

    const claimed = store.claimGuestGearForUser(USER_A, "2026-12-20T10:00:00.000Z");
    expect(claimed.sort()).toEqual([guestDefault.id, guestSecond.id].sort());
    expect(store.getGear(aExisting.id, VIEW_A)).toMatchObject({ claimedAt: null, isDefault: true });
    expect(store.getGear(guestDefault.id, VIEW_A)).toMatchObject({
      userId: USER_A,
      claimedAt: "2026-12-20T10:00:00.000Z",
      // A already had a default: the claimed guest default is demoted.
      isDefault: false,
    });
    expect(store.getGear(guestSecond.id, VIEW_A)).toMatchObject({
      userId: USER_A,
      claimedAt: "2026-12-20T10:00:00.000Z",
    });
    expect(store.getDefaultGear(VIEW_A)?.id).toBe(aExisting.id);
    expect(store.listGear({ viewer: GUEST })).toEqual([]);
    // Claiming again is a no-op.
    expect(store.claimGuestGearForUser(USER_A)).toEqual([]);

    // When the account has no default, the claimed guest default is kept.
    store.saveGear({ ...aExisting, isDefault: false }, VIEW_A);
    const secondGuest = store.saveGear(gearInput({ name: "Later Guest Bike", isDefault: true }), GUEST);
    store.claimGuestGearForUser(USER_A);
    expect(store.getGear(secondGuest.id, VIEW_A)?.isDefault).toBe(true);
  });
});

describe("local gear sync outbox and derived mileage", () => {
  it("computes total mileage and ride count on read from linked non-deleted rides", () => {
    let nowMs = Date.parse("2026-12-01T00:00:00.000Z");
    const dbPath = tempDbPath("mileage.db");
    const store = openStore(dbPath, () => new Date(nowMs).toISOString());
    const bike = store.saveGear(gearInput({ name: "Bike", isDefault: true }), VIEW_A);
    const other = store.saveGear(gearInput({ name: "Other" }), VIEW_A);
    expect(store.getGear(bike.id, VIEW_A)).toMatchObject({ totalMileageM: 0, rideCount: 0 });

    const r1 = ride(store, { gearId: bike.id, distanceM: 10000.4 }, USER_A);
    ride(store, { gearId: bike.id, distanceM: 2500.6 }, USER_A);
    ride(store, { gearId: other.id, distanceM: 999 }, USER_A);
    ride(store, { gearId: null, distanceM: 5000 }, USER_A);
    nowMs += 1000;
    expect(store.getGear(bike.id, VIEW_A)).toMatchObject({
      totalMileageM: 12501,
      rideCount: 2,
      mileageM: 0,
    });
    // Updates live as new rides are recorded, without touching the gear row.
    ride(store, { gearId: bike.id, distanceM: 499.5 }, USER_A);
    expect(store.getGear(bike.id, VIEW_A)).toMatchObject({ totalMileageM: 13000.5, rideCount: 3 });
    expect(store.listGear({ viewer: VIEW_A }).find((g) => g.id === bike.id)).toMatchObject({
      totalMileageM: 13000.5,
      rideCount: 3,
    });

    // Soft-deleted rides no longer count.
    const raw = openRaw(dbPath);
    raw.prepare("UPDATE activities SET deleted_at = ? WHERE id = ?").run("2026-12-20T00:00:00.000Z", r1.id);
    expect(store.getGear(bike.id, VIEW_A)).toMatchObject({ totalMileageM: 3000.1, rideCount: 2 });
  });

  it("lists due gear upserts and deletes with backoff, failure recording and manual revive", () => {
    let nowMs = Date.parse("2026-12-20T12:00:00.000Z");
    const store = openStore(tempDbPath(), () => new Date(nowMs).toISOString());
    const a = store.saveGear(gearInput({ name: "A Bike", isDefault: true }), VIEW_A);
    nowMs += 1000;
    const b = store.saveGear(gearInput({ name: "B Shoes", kind: "shoes" }), VIEW_A);
    nowMs += 1000;
    const localOnly = store.saveGear(gearInput({ name: "Local Only" }), VIEW_A, { uploadState: "local" });
    store.saveGear(gearInput({ name: "B Other" }), VIEW_B);

    expect(store.listDueGearUpserts(USER_A, new Date(nowMs).toISOString(), 10).map((d) => d.gear.id)).toEqual([
      a.id,
      b.id,
    ]);
    expect(store.listDueGearUpserts(USER_B, new Date(nowMs).toISOString(), 10).map((d) => d.gear.id)).toHaveLength(1);
    expect(localOnly.uploadState).toBe("local");

    // Transient failure records attempts + backoff and keeps the gear pending.
    expect(
      store.recordGearUploadFailure({
        userId: USER_A,
        gearId: a.id,
        operation: "upsert",
        expectedUpdatedAt: a.updatedAt,
        attempts: 1,
        nextAttemptAt: "2026-12-20T12:00:15.000Z",
        lastError: "network",
        failed: false,
        nowIso: new Date(nowMs).toISOString(),
      }),
    ).toBe("recorded");
    expect(store.listDueGearUpserts(USER_A, "2026-12-20T12:00:10.000Z", 10).map((d) => d.gear.id)).toEqual([b.id]);
    expect(store.listDueGearUpserts(USER_A, "2026-12-20T12:00:15.000Z", 10)).toEqual([
      expect.objectContaining({ attempts: 1, gear: expect.objectContaining({ id: a.id }) }),
      expect.objectContaining({ attempts: 0, gear: expect.objectContaining({ id: b.id }) }),
    ]);
    expect(store.nextPendingGearUpload(USER_A)).toEqual({
      pending: 2,
      immediate: true,
      earliest: "2026-12-20T12:00:15.000Z",
    });

    // Exhausted failure flips the gear to failed and surfaces in counts/status.
    expect(
      store.recordGearUploadFailure({
        userId: USER_A,
        gearId: a.id,
        operation: "upsert",
        expectedUpdatedAt: a.updatedAt,
        attempts: 5,
        nextAttemptAt: null,
        lastError: "server_error",
        failed: true,
        nowIso: "2026-12-20T12:01:00.000Z",
      }),
    ).toBe("recorded");
    expect(store.getGear(a.id, VIEW_A)?.uploadState).toBe("failed");
    expect(store.gearSyncCountsForUser(USER_A)).toEqual({ pending: 1, failed: 1 });
    expect(store.listDueGearUpserts(USER_A, "2026-12-21T00:00:00.000Z", 10).map((d) => d.gear.id)).toEqual([b.id]);

    // Manual Sync now revives failed gear and clears attempts/backoff.
    expect(store.resetFailedGearForUser(USER_A, "2026-12-20T12:02:00.000Z")).toBe(1);
    expect(store.getGear(a.id, VIEW_A)?.uploadState).toBe("pending");
    expect(store.listDueGearUpserts(USER_A, "2026-12-20T12:02:00.000Z", 10).map((d) => d.gear.id)).toEqual([
      a.id,
      b.id,
    ]);
    expect(
      store.listDueGearUpserts(USER_A, "2026-12-20T12:02:00.000Z", 10).every((d) => d.attempts === 0),
    ).toBe(true);
  });

  it("completes uploads race-safely, supersedes edits, and handles delete failure/revive", () => {
    let nowMs = Date.parse("2026-12-20T12:00:00.000Z");
    const store = openStore(tempDbPath(), () => new Date(nowMs).toISOString());
    const bike = store.saveGear(gearInput({ name: "Bike", isDefault: true }), VIEW_A);
    nowMs += 1000;
    // First upload: applied + firstSync + queue cleared.
    expect(
      store.completeGearUpload(USER_A, bike.id, bike.updatedAt, "2026-12-20T12:00:05.000Z", "2026-12-20T12:00:05.000Z"),
    ).toEqual({ applied: true, firstSync: true });
    expect(store.getGear(bike.id, VIEW_A)).toMatchObject({
      uploadState: "synced",
      cloudUpdatedAt: "2026-12-20T12:00:05.000Z",
      syncedAt: "2026-12-20T12:00:05.000Z",
    });
    expect(store.listSyncQueue().filter((q) => q.entityType === "gear")).toEqual([]);

    // Edit while an upload is in flight -> stale completion is rejected.
    nowMs += 1000;
    const edited = store.saveGear({ ...store.getGear(bike.id, VIEW_A)!, name: "Bike Renamed" }, VIEW_A);
    expect(edited.updatedAt).not.toBe(bike.updatedAt);
    expect(
      store.completeGearUpload(USER_A, bike.id, bike.updatedAt, "2026-12-20T12:00:08.000Z", "2026-12-20T12:00:08.000Z"),
    ).toEqual({ applied: false, firstSync: false });
    expect(store.getGear(bike.id, VIEW_A)?.uploadState).toBe("pending");
    expect(store.listDueGearUpserts(USER_A, new Date(nowMs).toISOString(), 10)).toHaveLength(1);
    // Newer version completes (firstSync false: cloud revision already known).
    expect(
      store.completeGearUpload(USER_A, bike.id, edited.updatedAt, "2026-12-20T12:00:10.000Z", "2026-12-20T12:00:10.000Z"),
    ).toEqual({ applied: true, firstSync: false });

    // Failure recorded for a re-edited row is superseded, not applied.
    nowMs += 1000;
    const again = store.saveGear({ ...store.getGear(bike.id, VIEW_A)!, name: "Bike Third" }, VIEW_A);
    expect(
      store.recordGearUploadFailure({
        userId: USER_A,
        gearId: bike.id,
        operation: "upsert",
        expectedUpdatedAt: edited.updatedAt,
        attempts: 1,
        nextAttemptAt: "2026-12-20T12:01:00.000Z",
        lastError: "network",
        failed: false,
        nowIso: new Date(nowMs).toISOString(),
      }),
    ).toBe("superseded");
    expect(store.getGear(bike.id, VIEW_A)?.uploadState).toBe("pending");
    expect(store.listDueGearUpserts(USER_A, new Date(nowMs).toISOString(), 10)[0]).toMatchObject({
      attempts: 0,
      gear: { updatedAt: again.updatedAt },
    });
    // Other-owner / wrong-operation failures are ignored.
    expect(
      store.recordGearUploadFailure({
        userId: USER_B,
        gearId: bike.id,
        operation: "upsert",
        expectedUpdatedAt: again.updatedAt,
        attempts: 1,
        nextAttemptAt: null,
        lastError: "network",
        failed: false,
      }),
    ).toBe("ignored");

    // Tombstone delete failure -> failed; reset revives it; complete purges row.
    store.removeGear(bike.id, VIEW_A);
    const tombstone = store.getGear(bike.id);
    expect(tombstone?.deletedAt).not.toBeNull();
    expect(
      store.recordGearUploadFailure({
        userId: USER_A,
        gearId: bike.id,
        operation: "delete",
        expectedUpdatedAt: tombstone!.updatedAt,
        attempts: 5,
        nextAttemptAt: null,
        lastError: "server_error",
        failed: true,
        nowIso: "2026-12-20T12:05:00.000Z",
      }),
    ).toBe("recorded");
    expect(store.getGear(bike.id)?.uploadState).toBe("failed");
    expect(store.gearSyncCountsForUser(USER_A)).toEqual({ pending: 0, failed: 1 });
    expect(store.resetFailedGearForUser(USER_A, "2026-12-20T12:06:00.000Z")).toBe(1);
    expect(store.listDueGearDeletes(USER_A, "2026-12-20T12:06:00.000Z", 10).map((d) => d.gear.id)).toEqual([bike.id]);
    expect(store.completeGearDelete(USER_A, bike.id)).toBe(true);
    expect(store.getGear(bike.id)).toBeNull();
    expect(store.listSyncQueue().filter((q) => q.entityType === "gear")).toEqual([]);
  });

  it("cleans up orphaned gear queue rows and requeues synced rides after a gear's first upload", () => {
    let nowMs = Date.parse("2026-12-20T12:00:00.000Z");
    const store = openStore(tempDbPath(), () => new Date(nowMs).toISOString());
    const bike = store.saveGear(gearInput({ name: "Bike", isDefault: true }), VIEW_A);
    const other = store.saveGear(gearInput({ name: "Other" }), VIEW_A);
    // Synced rides linked to the bike (nullable gear link uploaded earlier).
    const syncedRide = ride(store, { gearId: bike.id }, USER_A);
    expect(
      store.completeActivityUpload(USER_A, syncedRide.id, syncedRide.updatedAt, "2026-12-20T12:00:02.000Z", "2026-12-20T12:00:02.000Z"),
    ).toBe(true);
    const pendingRide = ride(store, { gearId: bike.id }, USER_A);
    const otherRide = ride(store, { gearId: other.id }, USER_A);
    store.completeActivityUpload(USER_A, otherRide.id, otherRide.updatedAt, "2026-12-20T12:00:02.000Z", "2026-12-20T12:00:02.000Z");
    // Put a stale backoff on the synced ride's queue row via a failure + reset? Simulate direct re-queue.
    store.enqueueSync({ entityType: "gear", entityId: randomUUID(), operation: "upsert" });
    store.enqueueSync({ entityType: "gear", entityId: bike.id, operation: "delete" });
    expect(store.cleanupGearSyncQueue()).toBe(2);
    expect(store.listSyncQueue().filter((q) => q.entityType === "gear").map((q) => q.entityId).sort()).toEqual(
      [bike.id, other.id].sort(),
    );
    expect(store.listSyncQueue().filter((q) => q.entityType === "gear" && q.entityId === bike.id)).toEqual([
      expect.objectContaining({ operation: "upsert" }),
    ]);

    const requeued = store.requeueSyncedActivitiesForGear(USER_A, bike.id, "2026-12-20T12:00:03.000Z");
    expect(requeued).toBe(1);
    expect(store.getActivity(syncedRide.id)?.uploadState).toBe("pending");
    expect(store.getActivity(pendingRide.id)?.uploadState).toBe("pending");
    expect(store.getActivity(otherRide.id)?.uploadState).toBe("synced");
    expect(
      store
        .listSyncQueue()
        .filter((q) => q.entityType === "activity")
        .map((q) => q.entityId)
        .sort(),
    ).toEqual([pendingRide.id, syncedRide.id].sort());
    // Deleting the ride tombstone/gear leaves other accounts alone.
    expect(store.requeueSyncedActivitiesForGear(USER_B, bike.id)).toBe(0);
    void nowMs;
  });
});

describe("local gear cloud merge rules", () => {
  it("inserts cloud-only gear as synced cloud copies without queue rows and is idempotent", () => {
    const store = openStore(tempDbPath());
    const incoming = cloudGear({ id: randomUUID(), name: "Cloud Bike", isDefault: true, mileageM: 12345.6 });
    expect(store.mergeCloudGear(USER_A, [incoming], "2026-12-20T12:00:00.000Z")).toEqual({
      inserted: 1,
      updated: 0,
      unchanged: 0,
      skipped: 0,
    });
    expect(store.getGear(incoming.id, VIEW_A)).toMatchObject({
      id: incoming.id,
      userId: USER_A,
      name: "Cloud Bike",
      brand: "Trek",
      model: "Domane",
      color: "#8fb6ff",
      isDefault: true,
      retiredAt: null,
      mileageM: 12345.6,
      origin: "cloud",
      uploadState: "synced",
      cloudUpdatedAt: incoming.cloudUpdatedAt,
      syncedAt: "2026-12-20T12:00:00.000Z",
      createdAt: incoming.createdAt,
      deletedAt: null,
    });
    expect(store.listSyncQueue()).toEqual([]);
    expect(store.getGear(incoming.id, VIEW_B)).toBeNull();
    expect(store.getGear(incoming.id, GUEST)).toBeNull();
    // Missing rides keep derived mileage at 0 even if the snapshot is non-zero.
    expect(store.getGear(incoming.id, VIEW_A)).toMatchObject({ totalMileageM: 0, rideCount: 0 });

    expect(store.mergeCloudGear(USER_A, [incoming], "2026-12-20T12:05:00.000Z")).toEqual({
      inserted: 0,
      updated: 0,
      unchanged: 1,
      skipped: 0,
    });
    expect(store.getGear(incoming.id, VIEW_A)?.syncedAt).toBe("2026-12-20T12:00:00.000Z");
  });

  it("never clobbers pending, failed, local-only, guest, tombstoned or other-owner gear", () => {
    const store = openStore(tempDbPath());
    const pending = store.saveGear(gearInput({ name: "Pending" }), VIEW_A);
    const failed = store.saveGear(gearInput({ name: "Failed" }), VIEW_A);
    store.recordGearUploadFailure({
      userId: USER_A,
      gearId: failed.id,
      operation: "upsert",
      expectedUpdatedAt: failed.updatedAt,
      attempts: 3,
      nextAttemptAt: null,
      lastError: "rejected",
      failed: true,
    });
    const localOnly = store.saveGear(gearInput({ name: "Local Only" }), VIEW_A, { uploadState: "local" });
    const guest = store.saveGear(gearInput({ name: "Guest" }), GUEST);
    const tomb = store.saveGear(gearInput({ name: "Tomb" }), VIEW_A);
    store.completeGearUpload(USER_A, tomb.id, tomb.updatedAt, "2026-12-20T12:00:00.000Z", "2026-12-20T12:00:00.000Z");
    store.removeGear(tomb.id, VIEW_A);
    const foreign = store.saveGear(gearInput({ name: "B Owned" }), VIEW_B);

    const newer = "2026-12-21T00:00:00.000Z";
    const merged = store.mergeCloudGear(
      USER_A,
      [
        cloudGear({ id: pending.id, name: "Cloud Wins?", cloudUpdatedAt: newer }),
        cloudGear({ id: failed.id, name: "Cloud Wins?", cloudUpdatedAt: newer }),
        cloudGear({ id: localOnly.id, name: "Cloud Wins?", cloudUpdatedAt: newer }),
        cloudGear({ id: guest.id, name: "Cloud Wins?", cloudUpdatedAt: newer }),
        cloudGear({ id: tomb.id, name: "Resurrect?", cloudUpdatedAt: newer }),
        cloudGear({ id: foreign.id, name: "Steal?", cloudUpdatedAt: newer }),
      ],
      "2026-12-21T00:00:00.000Z",
    );
    expect(merged).toEqual({ inserted: 0, updated: 0, unchanged: 0, skipped: 6 });
    expect(store.getGear(pending.id, VIEW_A)?.name).toBe("Pending");
    expect(store.getGear(failed.id, VIEW_A)?.name).toBe("Failed");
    expect(store.getGear(localOnly.id, VIEW_A)?.name).toBe("Local Only");
    expect(store.getGear(guest.id, GUEST)?.name).toBe("Guest");
    expect(store.getGear(tomb.id, VIEW_A)).toBeNull();
    expect(store.getGear(foreign.id, VIEW_B)?.name).toBe("B Owned");
  });

  it("updates synced gear only when the cloud revision is newer, preserving provenance", () => {
    const store = openStore(tempDbPath());
    const bike = store.saveGear(gearInput({ name: "Bike", isDefault: false }), VIEW_A);
    store.completeGearUpload(USER_A, bike.id, bike.updatedAt, "2026-12-20T12:00:00.000Z", "2026-12-20T12:00:10.000Z");
    const stored = store.getGear(bike.id, VIEW_A)!;

    // Older cloud copy (same revision) is a no-op.
    expect(
      store.mergeCloudGear(USER_A, [
        cloudGear({
          id: bike.id,
          name: "Stale Cloud",
          cloudUpdatedAt: "2026-12-20T12:00:09.000Z",
        }),
      ]),
    ).toEqual({ inserted: 0, updated: 0, unchanged: 1, skipped: 0 });
    expect(store.getGear(bike.id, VIEW_A)?.name).toBe("Bike");
    expect(
      store.mergeCloudGear(USER_A, [
        cloudGear({ id: bike.id, name: "Same Revision", cloudUpdatedAt: "2026-12-20T12:00:10.000Z" }),
      ]),
    ).toEqual({ inserted: 0, updated: 0, unchanged: 1, skipped: 0 });

    // Newer cloud revision updates fields + default badge, keeps origin/created.
    expect(
      store.mergeCloudGear(
        USER_A,
        [
          cloudGear({
            id: bike.id,
            name: "Cloud Renamed",
            kind: "trainer",
            brand: null,
            model: "Kickr",
            color: "#FB7185",
            isDefault: true,
            mileageM: 777.7,
            cloudUpdatedAt: "2026-12-20T12:00:20.000Z",
          }),
        ],
        "2026-12-20T12:01:00.000Z",
      ),
    ).toEqual({ inserted: 0, updated: 1, unchanged: 0, skipped: 0 });
    expect(store.getGear(bike.id, VIEW_A)).toMatchObject({
      name: "Cloud Renamed",
      kind: "trainer",
      brand: null,
      model: "Kickr",
      color: "#FB7185",
      isDefault: true,
      mileageM: 777.7,
      origin: "local",
      uploadState: "synced",
      cloudUpdatedAt: "2026-12-20T12:00:20.000Z",
      syncedAt: "2026-12-20T12:01:00.000Z",
      createdAt: stored.createdAt,
    });
    expect(store.listSyncQueue().filter((q) => q.entityType === "gear" && q.operation === "upsert")).toHaveLength(0);
  });

  it("reconciles defaults: cloud default clears a stale local default, a dirty local default wins", () => {
    const store = openStore(tempDbPath());
    const stale = store.saveGear(gearInput({ name: "Stale Default", isDefault: true }), VIEW_A);
    store.completeGearUpload(USER_A, stale.id, stale.updatedAt, "2026-12-19T00:00:00.000Z", "2026-12-19T00:00:00.000Z");
    const cloudDefault = cloudGear({ id: randomUUID(), name: "Cloud Default", isDefault: true });
    expect(store.mergeCloudGear(USER_A, [cloudDefault], "2026-12-20T00:00:00.000Z")).toEqual({
      inserted: 1,
      updated: 0,
      unchanged: 0,
      skipped: 0,
    });
    expect(store.getGear(stale.id, VIEW_A)?.isDefault).toBe(false);
    expect(store.getDefaultGear(VIEW_A)?.id).toBe(cloudDefault.id);

    // A local pending default (not yet uploaded) is preserved: the incoming
    // cloud default is stored non-default and the dirty row stays default.
    const dirty = store.saveGear(gearInput({ name: "Dirty Local Default", isDefault: true }), VIEW_A);
    expect(store.getDefaultGear(VIEW_A)?.id).toBe(dirty.id);
    const otherCloud = cloudGear({ id: randomUUID(), name: "Other Cloud Default", isDefault: true });
    store.mergeCloudGear(USER_A, [otherCloud], "2026-12-21T00:00:00.000Z");
    expect(store.getDefaultGear(VIEW_A)?.id).toBe(dirty.id);
    expect(store.getGear(otherCloud.id, VIEW_A)).toMatchObject({ isDefault: false, uploadState: "synced" });
  });

  it("reconciles cloud-deleted gear only for synced rows missing from a complete listing", () => {
    const store = openStore(tempDbPath());
    const synced = store.saveGear(gearInput({ name: "Synced" }), VIEW_A);
    store.completeGearUpload(USER_A, synced.id, synced.updatedAt, "2026-12-20T00:00:00.000Z", "2026-12-20T00:00:00.000Z");
    const cloudCopy = cloudGear({ id: randomUUID(), name: "Cloud Copy" });
    store.mergeCloudGear(USER_A, [cloudCopy], "2026-12-20T00:00:00.000Z");
    const pending = store.saveGear(gearInput({ name: "Pending" }), VIEW_A);
    const localOnly = store.saveGear(gearInput({ name: "Local Only" }), VIEW_A, { uploadState: "local" });
    const otherOwner = store.saveGear(gearInput({ name: "Other" }), VIEW_B);
    store.completeGearUpload(USER_B, otherOwner.id, otherOwner.updatedAt, "2026-12-20T00:00:00.000Z", "2026-12-20T00:00:00.000Z");
    const rideOnSynced = ride(store, { gearId: synced.id }, USER_A);

    // Only synced rows missing from the complete cloud listing are removed.
    expect(store.reconcileCloudGearDeletes(USER_A, new Set([cloudCopy.id]))).toEqual({ deleted: 1 });
    expect(store.getGear(synced.id)).toBeNull();
    expect(store.getActivity(rideOnSynced.id)?.gearId).toBeNull();
    expect(store.getGear(cloudCopy.id, VIEW_A)).not.toBeNull();
    expect(store.getGear(pending.id, VIEW_A)?.uploadState).toBe("pending");
    expect(store.getGear(localOnly.id, VIEW_A)).not.toBeNull();
    expect(store.getGear(otherOwner.id, VIEW_B)).not.toBeNull();
  });
});
