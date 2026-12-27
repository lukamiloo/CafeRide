// Local SQLite external_uploads (Step 9 Strava upload status) tests: additive
// v5 -> v6 migration, account-scoped idempotent intents, retry/backoff failure
// bookkeeping, manual revive/cancel and cloud link reconciliation. Temp DBs.
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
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
import type { ActivitySummaryInput } from "../../../desktop/electron/activity-contract";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const RIDE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RIDE_A2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RIDE_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const tempDirs: string[] = [];
const stores: LocalActivityStore[] = [];
const raws: SqliteDatabase[] = [];

function tempDbPath(name = "caferide-strava.db"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-strava-store-"));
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
  raws.push(db);
  return db;
}

function summary(id: string, overrides: Partial<ActivitySummaryInput> = {}): ActivitySummaryInput {
  return {
    id,
    startedAt: "2026-12-20T10:00:00.000Z",
    endedAt: "2026-12-20T10:30:00.000Z",
    durationS: 1800,
    distanceM: 12000,
    elevationGainM: 150,
    ...overrides,
  };
}

function seedRide(
  store: LocalActivityStore,
  id: string,
  userId: string,
  uploadState: "pending" | "synced" | "local" | "failed" = "synced",
): void {
  store.recordActivity(summary(id), { userId, uploadState });
}

afterEach(() => {
  while (stores.length > 0) {
    try {
      stores.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (raws.length > 0) {
    try {
      raws.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("local store v5 -> v6 external uploads migration", () => {
  it("upgrades a populated v5 database additively and keeps rides/queue rows", () => {
    const dbPath = tempDbPath("legacy-v5.db");
    const raw = openRaw(dbPath);
    configureLocalDatabase(raw);
    raw.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    for (const migration of LOCAL_MIGRATIONS.slice(0, 5)) raw.exec(migration.sql);
    for (const migration of LOCAL_MIGRATIONS.slice(0, 5)) {
      raw
        .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
        .run(migration.version, migration.name, "2026-12-01T00:00:00.000Z");
    }
    raw.exec("PRAGMA user_version = 5;");
    raw
      .prepare(
        `INSERT INTO activities
          (id, user_id, started_at, ended_at, duration_s, distance_m, elevation_gain_m,
           source, is_historic, summary_json, upload_state, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1800, 12000, 150, 'caferide', 0, '{}', 'synced', ?, ?)`,
      )
      .run(
        RIDE_A,
        USER_A,
        "2026-12-20T10:00:00.000Z",
        "2026-12-20T10:30:00.000Z",
        "2026-12-20T10:30:00.000Z",
        "2026-12-20T10:30:00.000Z",
      );
    raw.close();
    raws.length = 0;

    const store = openStore(dbPath);
    expect(store.schemaVersion).toBe(6);
    expect(migrateLocalDatabase(openRaw(dbPath)).applied).toEqual([]);
    expect(readUserVersion(openRaw(dbPath))).toBe(6);
    expect(store.getActivity(RIDE_A, { userId: USER_A })).toMatchObject({
      id: RIDE_A,
      userId: USER_A,
    });
    expect(store.listExternalUploads("strava", USER_A)).toEqual([]);
  });
});

describe("external upload intents and account ownership", () => {
  it("creates one idempotent row per activity UUID and rejects foreign/guest rides", () => {
    const store = openStore(tempDbPath());
    seedRide(store, RIDE_A, USER_A);
    seedRide(store, RIDE_B, USER_B);

    const first = store.upsertExternalUploadIntent({
      activityId: RIDE_A,
      userId: USER_A,
      nowIso: "2026-12-21T09:00:00.000Z",
    });
    expect(first.created).toBe(true);
    expect(first.alreadyUploaded).toBe(false);
    expect(first.record).toMatchObject({
      userId: USER_A,
      activityId: RIDE_A,
      provider: "strava",
      status: "pending",
      attempts: 0,
      nextAttemptAt: "2026-12-21T09:00:00.000Z",
      lastError: null,
      uploadedAt: null,
    });

    const again = store.upsertExternalUploadIntent({
      activityId: RIDE_A,
      userId: USER_A,
      nowIso: "2026-12-21T09:05:00.000Z",
    });
    expect(again.created).toBe(false);
    expect(again.record.nextAttemptAt).toBe("2026-12-21T09:05:00.000Z");
    expect(store.listExternalUploads("strava", USER_A)).toHaveLength(1);

    // Recording the same ride again (Loop forever extension) keeps one row.
    store.recordActivity(summary(RIDE_A), { userId: USER_A });
    expect(
      store.upsertExternalUploadIntent({ activityId: RIDE_A, userId: USER_A }).created,
    ).toBe(false);
    expect(store.listExternalUploads("strava", USER_A)).toHaveLength(1);

    expect(() =>
      store.upsertExternalUploadIntent({ activityId: RIDE_B, userId: USER_A }),
    ).toThrow(LocalStoreNotFoundError);
    expect(store.getExternalUpload("strava", RIDE_B, USER_A)).toBeNull();

    const guestId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    store.recordActivity(summary(guestId), { userId: null });
    expect(() =>
      store.upsertExternalUploadIntent({ activityId: guestId, userId: USER_A }),
    ).toThrow(LocalStoreNotFoundError);
  });

  it("keeps uploaded records immutable for repeat intents and reports alreadyUploaded", () => {
    const store = openStore(tempDbPath());
    seedRide(store, RIDE_A, USER_A);
    store.upsertExternalUploadIntent({ activityId: RIDE_A, userId: USER_A });
    const uploaded = store.completeExternalUpload({
      activityId: RIDE_A,
      userId: USER_A,
      externalActivityId: "strava-123",
      uploadedAt: "2026-12-21T09:10:00.000Z",
      nowIso: "2026-12-21T09:10:00.000Z",
    });
    expect(uploaded).toMatchObject({
      status: "uploaded",
      externalActivityId: "strava-123",
      uploadedAt: "2026-12-21T09:10:00.000Z",
      attempts: 1,
    });
    const repeat = store.upsertExternalUploadIntent({
      activityId: RIDE_A,
      userId: USER_A,
      nowIso: "2026-12-21T10:00:00.000Z",
    });
    expect(repeat.alreadyUploaded).toBe(true);
    expect(repeat.record.status).toBe("uploaded");
    expect(repeat.record.externalActivityId).toBe("strava-123");
    expect(() =>
      store.completeExternalUpload({
        activityId: RIDE_A,
        userId: USER_A,
        externalActivityId: "",
      }),
    ).toThrow(LocalStoreValidationError);
  });
});

describe("external upload retry, revive, cancel and failure bookkeeping", () => {
  it("records attempts/backoff/failed state and revives failed or pending rows", () => {
    const store = openStore(tempDbPath());
    seedRide(store, RIDE_A, USER_A);
    seedRide(store, RIDE_A2, USER_A);
    store.upsertExternalUploadIntent({ activityId: RIDE_A, userId: USER_A, nowIso: "2026-12-21T09:00:00.000Z" });
    store.upsertExternalUploadIntent({ activityId: RIDE_A2, userId: USER_A, nowIso: "2026-12-21T09:00:00.000Z" });

    const pending = store.recordExternalUploadFailure({
      activityId: RIDE_A,
      userId: USER_A,
      errorTag: "Network Error!!",
      nextAttemptAt: "2026-12-21T09:00:15.000Z",
      failed: false,
      nowIso: "2026-12-21T09:00:00.000Z",
    });
    expect(pending).toMatchObject({
      status: "pending",
      attempts: 1,
      nextAttemptAt: "2026-12-21T09:00:15.000Z",
      lastError: "network_error",
    });

    const failed = store.recordExternalUploadFailure({
      activityId: RIDE_A,
      userId: USER_A,
      errorTag: "rejected",
      nextAttemptAt: null,
      failed: true,
      nowIso: "2026-12-21T09:01:00.000Z",
    });
    expect(failed).toMatchObject({
      status: "failed",
      attempts: 2,
      nextAttemptAt: null,
      lastError: "rejected",
    });
    // Uploaded rows are never downgraded by a late failure.
    store.completeExternalUpload({
      activityId: RIDE_A2,
      userId: USER_A,
      externalActivityId: "strava-9",
    });
    const untouched = store.recordExternalUploadFailure({
      activityId: RIDE_A2,
      userId: USER_A,
      errorTag: "network",
      nextAttemptAt: null,
      failed: true,
    });
    expect(untouched?.status).toBe("uploaded");
    expect(untouched?.attempts).toBe(1);

    // Due listing only returns pending rows whose backoff elapsed.
    const revivedCount = store.reviveExternalUploads("strava", USER_A, "2026-12-21T09:02:00.000Z");
    expect(revivedCount).toBe(1);
    expect(store.getExternalUpload("strava", RIDE_A, USER_A)).toMatchObject({
      status: "pending",
      attempts: 0,
      nextAttemptAt: "2026-12-21T09:02:00.000Z",
      lastError: null,
    });
    expect(
      store.listDueExternalUploads("strava", USER_A, "2026-12-21T09:01:59.000Z", 10).map((r) => r.activityId),
    ).toEqual([]);
    expect(
      store.listDueExternalUploads("strava", USER_A, "2026-12-21T09:02:00.000Z", 10).map((r) => r.activityId),
    ).toEqual([RIDE_A]);

    // Other accounts never see or affect these rows.
    seedRide(store, RIDE_B, USER_B);
    expect(store.listExternalUploads("strava", USER_B)).toEqual([]);
    expect(store.reviveExternalUploads("strava", USER_B)).toBe(0);
  });

  it("tracks earliest pending backoff and cancels pending uploads on disconnect", () => {
    let now = "2026-12-21T09:00:00.000Z";
    const store = openStore(tempDbPath(), () => now);
    seedRide(store, RIDE_A, USER_A);
    seedRide(store, RIDE_A2, USER_A);
    store.upsertExternalUploadIntent({ activityId: RIDE_A, userId: USER_A, nowIso: now });
    store.upsertExternalUploadIntent({ activityId: RIDE_A2, userId: USER_A, nowIso: now });
    expect(store.nextPendingExternalUpload("strava", USER_A)).toEqual({
      pending: 2,
      immediate: false,
      earliest: "2026-12-21T09:00:00.000Z",
    });
    store.recordExternalUploadFailure({
      activityId: RIDE_A,
      userId: USER_A,
      errorTag: "network",
      nextAttemptAt: "2026-12-21T09:00:30.000Z",
      failed: false,
    });
    store.recordExternalUploadFailure({
      activityId: RIDE_A2,
      userId: USER_A,
      errorTag: "network",
      nextAttemptAt: "2026-12-21T09:00:15.000Z",
      failed: false,
    });
    expect(store.nextPendingExternalUpload("strava", USER_A)).toEqual({
      pending: 2,
      immediate: false,
      earliest: "2026-12-21T09:00:15.000Z",
    });
    expect(
      store
        .listDueExternalUploads("strava", USER_A, "2026-12-21T09:00:20.000Z", 10)
        .map((r) => r.activityId),
    ).toEqual([RIDE_A2]);

    const cancelled = store.cancelPendingExternalUploads(
      "strava",
      USER_A,
      "2026-12-21T09:00:25.000Z",
      "disconnected",
    );
    expect(cancelled).toBe(2);
    for (const row of store.listExternalUploads("strava", USER_A)) {
      expect(row).toMatchObject({
        status: "failed",
        lastError: "disconnected",
        nextAttemptAt: null,
      });
    }
    expect(store.nextPendingExternalUpload("strava", USER_A).pending).toBe(0);
  });
});

describe("cloud external upload link reconciliation", () => {
  it("merges uploaded/pending/failed cloud links into the owner's local status", () => {
    const store = openStore(tempDbPath());
    seedRide(store, RIDE_A, USER_A);
    seedRide(store, RIDE_A2, USER_A);
    seedRide(store, RIDE_B, USER_B);
    store.upsertExternalUploadIntent({ activityId: RIDE_A2, userId: USER_A });

    const applied = store.reconcileExternalUploads(
      "strava",
      USER_A,
      [
        {
          activityId: RIDE_A,
          status: "uploaded",
          externalActivityId: "strava-555",
          uploadedAt: "2026-12-21T09:20:00.000Z",
          lastError: null,
          updatedAt: "2026-12-21T09:20:00.000Z",
        },
        {
          activityId: RIDE_A2,
          status: "pending",
          externalActivityId: null,
          uploadedAt: null,
          lastError: "rate_limited",
          updatedAt: "2026-12-21T09:21:00.000Z",
        },
        // Foreign/missing/uploaded-without-id rows are skipped.
        {
          activityId: RIDE_B,
          status: "uploaded",
          externalActivityId: "strava-b",
          uploadedAt: "2026-12-21T09:20:00.000Z",
          lastError: null,
          updatedAt: "2026-12-21T09:20:00.000Z",
        },
        {
          activityId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          status: "uploaded",
          externalActivityId: "strava-missing",
          uploadedAt: "2026-12-21T09:20:00.000Z",
          lastError: null,
          updatedAt: "2026-12-21T09:20:00.000Z",
        },
        {
          activityId: RIDE_A,
          status: "uploaded",
          externalActivityId: "",
          uploadedAt: "2026-12-21T09:22:00.000Z",
          lastError: null,
          updatedAt: "2026-12-21T09:22:00.000Z",
        },
      ],
      "2026-12-21T09:23:00.000Z",
    );
    expect(applied).toBe(2);
    expect(store.getExternalUpload("strava", RIDE_A, USER_A)).toMatchObject({
      status: "uploaded",
      externalActivityId: "strava-555",
      uploadedAt: "2026-12-21T09:20:00.000Z",
      lastError: null,
    });
    expect(store.getExternalUpload("strava", RIDE_A2, USER_A)).toMatchObject({
      status: "pending",
      lastError: "rate_limited",
      attempts: 0,
    });
    expect(store.getExternalUpload("strava", RIDE_B, USER_A)).toBeNull();
    expect(store.listExternalUploads("strava", USER_B)).toEqual([]);

    // A stale failed cloud link never downgrades an uploaded row.
    store.reconcileExternalUploads("strava", USER_A, [
      {
        activityId: RIDE_A,
        status: "failed",
        externalActivityId: null,
        uploadedAt: null,
        lastError: "network",
        updatedAt: "2026-12-21T09:24:00.000Z",
      },
    ]);
    expect(store.getExternalUpload("strava", RIDE_A, USER_A)?.status).toBe("uploaded");

    // A cloud failed link marks a local pending row failed.
    store.reconcileExternalUploads("strava", USER_A, [
      {
        activityId: RIDE_A2,
        status: "failed",
        externalActivityId: null,
        uploadedAt: null,
        lastError: "rejected",
        updatedAt: "2026-12-21T09:25:00.000Z",
      },
    ]);
    expect(store.getExternalUpload("strava", RIDE_A2, USER_A)).toMatchObject({
      status: "failed",
      lastError: "rejected",
      nextAttemptAt: null,
    });
  });

  it("validates provider/ownership inputs", () => {
    const store = openStore(tempDbPath());
    seedRide(store, RIDE_A, USER_A);
    expect(() => store.upsertExternalUploadIntent({ activityId: "oops", userId: USER_A })).toThrow(
      LocalStoreValidationError,
    );
    expect(() => store.listExternalUploads("trainingpeaks" as "strava", USER_A)).toThrow(
      LocalStoreValidationError,
    );
  });
});
