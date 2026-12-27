// Local SQLite rider profile repository tests (Step 7): v3 -> v4 additive
// migration, guest/account scoping, no-op writes, queued upserts, guest claim
// rules, cloud LWW merge, retry/backoff and queue cleanup. Temp databases only.
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DEFAULT_APPEARANCE } from "../../../desktop/electron/appearance-contract";
import {
  LOCAL_MIGRATIONS,
  LocalStoreValidationError,
  configureLocalDatabase,
  migrateLocalDatabase,
  openLocalActivityStore,
  openSqliteDatabase,
  readUserVersion,
  type LocalActivityStore,
  type SqliteDatabase,
} from "../../../desktop/electron/local-store";
import type { MappedCloudProfile } from "../../../desktop/electron/sync-mapping";
import type { LocalProfile } from "../../../desktop/electron/profile-contract";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const VIEW_A = { userId: USER_A } as const;
const VIEW_B = { userId: USER_B } as const;
const GUEST = { userId: null } as const;

const tempDirs: string[] = [];
const stores: LocalActivityStore[] = [];
const rawDbs: SqliteDatabase[] = [];

function tempDbPath(name = "caferide-profile.db"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-profile-store-"));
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
      // ignore
    }
  }
  while (rawDbs.length > 0) {
    try {
      rawDbs.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function customAppearance() {
  return {
    version: 1,
    rider: { jersey: "#112233", helmet: "#445566", shorts: "#778899" },
    bike: { frame: "#aabbcc", accent: "#ddeeff", wheels: "#123456" },
  };
}

function cloudProfile(overrides: Partial<MappedCloudProfile> = {}): MappedCloudProfile {
  return {
    handle: "rider_a",
    displayName: "Cloud Rider",
    avatarKey: "avatars/a.png",
    weightKg: 66.5,
    ftpW: 255,
    units: "imperial",
    visibility: "private",
    leaderboardOptOut: true,
    appearance: customAppearance(),
    createdAt: "2026-12-01T09:00:00.000Z",
    cloudUpdatedAt: "2026-12-05T09:00:00.000Z",
    ...overrides,
  };
}

function expectProfile(profile: LocalProfile | null, expected: Record<string, unknown>) {
  expect(profile).not.toBeNull();
  expect(profile).toMatchObject(expected);
}

describe("local store v3 -> v4 migration", () => {
  it("upgrades a populated v3 database additively and keeps gear/rides/queue", () => {
    const dbPath = tempDbPath("legacy-v3.db");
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
    for (const migration of LOCAL_MIGRATIONS.slice(0, 3)) raw.exec(migration.sql);
    for (const migration of LOCAL_MIGRATIONS.slice(0, 3)) {
      raw
        .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
        .run(migration.version, migration.name, "2026-12-01T00:00:00.000Z");
    }
    raw.exec("PRAGMA user_version = 3;");
    raw
      .prepare(
        `INSERT INTO gear (id, user_id, name, kind, brand, model, color, is_default,
           appearance_json, mileage_m, retired_at, origin, upload_state, created_at, updated_at)
         VALUES ('33333333-3333-4333-8333-333333333333', NULL, 'Legacy Bike', 'bike',
           NULL, NULL, NULL, 1, '{}', 0, NULL, 'local', 'pending', ?, ?)`,
      )
      .run("2026-11-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z");
    raw.close();
    rawDbs.length = 0;

    const store = openStore(dbPath);
    expect(store.schemaVersion).toBe(5);
    expect(migrateLocalDatabase(openRaw(dbPath)).applied).toEqual([]);
    expect(store.listGear()).toHaveLength(1);
    expect(store.getProfile(GUEST)).toBeNull();
    expect(store.profileSyncCountsForGuest()).toEqual({ pending: 0, failed: 0 });
    expect(readUserVersion(openRaw(dbPath))).toBe(5);
  });
});

describe("local profile save/read scoping and validation", () => {
  it("saves guest profiles locally without queue and accounts with one pending upsert", () => {
    const store = openStore(tempDbPath());
    const guest = store.saveProfile(
      {
        displayName: "Guest Racer",
        units: "imperial",
        weightKg: 81.26,
        ftpW: 234.6,
        visibility: "private",
        leaderboardOptOut: true,
        appearance: customAppearance(),
      },
      GUEST,
    );
    expect(guest).toMatchObject({
      scope: "guest",
      userId: null,
      displayName: "Guest Racer",
      units: "imperial",
      weightKg: 81.3,
      ftpW: 235,
      visibility: "private",
      leaderboardOptOut: true,
      appearance: customAppearance(),
      origin: "local",
      uploadState: "local",
    });
    expect(store.listSyncQueue()).toEqual([]);
    expect(store.getProfile({ userId: USER_A })).toBeNull();

    const account = store.saveProfile(
      { displayName: "A Rider", weightKg: 70, ftpW: 250, appearance: customAppearance() },
      VIEW_A,
    );
    expect(account).toMatchObject({
      scope: USER_A,
      userId: USER_A,
      displayName: "A Rider",
      weightKg: 70,
      ftpW: 250,
      units: "metric",
      visibility: "friends",
      leaderboardOptOut: false,
      origin: "local",
      uploadState: "pending",
    });
    expect(store.listSyncQueue()).toEqual([
      expect.objectContaining({
        entityType: "profile",
        entityId: USER_A,
        operation: "upsert",
        attempts: 0,
      }),
    ]);
    expectProfile(store.getProfile(VIEW_A), { displayName: "A Rider" });
    // B sees neither A nor guest.
    expect(store.getProfile(VIEW_B)).toBeNull();
    expect(store.profileSyncCountsForUser(USER_A)).toEqual({ pending: 1, failed: 0 });
    expect(store.profileSyncCountsForUser(USER_B)).toEqual({ pending: 0, failed: 0 });
  });

  it("treats identical writes as no-ops (no queue row / timestamp churn) and merges partial updates", () => {
    let now = "2026-12-10T10:00:00.000Z";
    const store = openStore(tempDbPath(), () => now);
    const first = store.saveProfile(
      { displayName: "Ada", units: "metric", weightKg: 75, ftpW: 200, appearance: DEFAULT_APPEARANCE },
      VIEW_A,
    );
    store.completeProfileUpload(USER_A, first.updatedAt, now, "2026-12-10T10:01:00.000Z");
    expect(store.listSyncQueue()).toEqual([]);

    now = "2026-12-10T10:05:00.000Z";
    const same = store.saveProfile(
      { displayName: "Ada", units: "metric", weightKg: 75, ftpW: 200, appearance: DEFAULT_APPEARANCE },
      VIEW_A,
    );
    expect(same.updatedAt).toBe(first.updatedAt);
    expect(same.uploadState).toBe("synced");
    expect(store.listSyncQueue()).toEqual([]);

    // Partial appearance edit keeps the other fields.
    const edited = store.saveProfile({ appearance: customAppearance() }, VIEW_A);
    expect(edited).toMatchObject({
      displayName: "Ada",
      weightKg: 75,
      ftpW: 200,
      units: "metric",
      appearance: customAppearance(),
      uploadState: "pending",
      updatedAt: now,
    });
    expect(store.listSyncQueue()).toHaveLength(1);
  });

  it("rejects invalid fields with LocalStoreValidationError", () => {
    const store = openStore(tempDbPath());
    const bad: unknown[] = [
      null,
      "profile",
      [],
      { displayName: "x".repeat(61) },
      { displayName: 5 },
      { handle: "ab" },
      { handle: "Bad Handle" },
      { weightKg: 29.9 },
      { weightKg: 250.1 },
      { weightKg: "75" },
      { ftpW: 49 },
      { ftpW: 601 },
      { units: "stones" },
      { visibility: "everyone" },
      { leaderboardOptOut: "yes" },
      { appearance: { rider: { jersey: "red" } } },
      { appearance: [] },
      { handle: 42 },
    ];
    for (const payload of bad) {
      expect(() => store.saveProfile(payload, VIEW_A), JSON.stringify(payload)).toThrow(
        LocalStoreValidationError,
      );
    }
    // Unknown extra fields are ignored.
    expect(store.saveProfile({ displayName: "Ada", extra: "ignored" }, VIEW_A).displayName).toBe("Ada");
  });
});

describe("guest profile claim rules", () => {
  it("claims edited guest profiles for the next account without touching cloud cache/other accounts", () => {
    let now = "2026-12-10T10:00:00.000Z";
    const store = openStore(tempDbPath(), () => now);
    // Pristine default guest row is never claimed.
    store.saveProfile({ displayName: "", weightKg: 75, ftpW: 200, units: "metric", appearance: DEFAULT_APPEARANCE }, GUEST);
    expect(store.claimGuestProfileForUser(USER_A, now)).toBeNull();
    expect(store.getProfile(VIEW_A)).toBeNull();

    // Guest edits make it claimable.
    now = "2026-12-10T10:05:00.000Z";
    store.saveProfile(
      { displayName: "Guest Racer", weightKg: 68, ftpW: 260, appearance: customAppearance() },
      GUEST,
    );
    const claimed = store.claimGuestProfileForUser(USER_A, now);
    expect(claimed).toMatchObject({
      scope: USER_A,
      userId: USER_A,
      displayName: "Guest Racer",
      weightKg: 68,
      ftpW: 260,
      appearance: customAppearance(),
      origin: "local",
      uploadState: "pending",
      claimedAt: "2026-12-10T10:05:00.000Z",
    });
    expect(store.listSyncQueue()).toEqual([
      expect.objectContaining({ entityType: "profile", entityId: USER_A, operation: "upsert" }),
    ]);
    // Guest row stays on device for signed-out use but is marked claimed.
    expect(store.getProfile(GUEST)).toMatchObject({
      displayName: "Guest Racer",
      claimedAt: "2026-12-10T10:05:00.000Z",
    });
    // Never claimed a second time, never overwrites an existing account row.
    expect(store.claimGuestProfileForUser(USER_B, now)).toBeNull();
    expect(store.getProfile(VIEW_B)).toBeNull();
    expect(store.claimGuestProfileForUser(USER_A, now)).toBeNull();
    // A later guest edit resets claimed_at and is claimable by the next account.
    now = "2026-12-10T10:10:00.000Z";
    store.saveProfile({ displayName: "Guest Again" }, GUEST);
    expect(store.claimGuestProfileForUser(USER_A, now)).toBeNull();
    const claimedByB = store.claimGuestProfileForUser(USER_B, now);
    expect(claimedByB).toMatchObject({ userId: USER_B, displayName: "Guest Again", uploadState: "pending" });
    expect(store.getProfile(VIEW_A)).toMatchObject({ displayName: "Guest Racer" });
  });
});

describe("cloud profile merge, LWW and upload retry semantics", () => {
  it("inserts cloud-only rows, updates only newer synced revisions and never clobbers dirty work", () => {
    let now = "2026-12-10T10:00:00.000Z";
    const store = openStore(tempDbPath(), () => now);
    // Cloud-only insert.
    expect(store.mergeCloudProfile(USER_A, cloudProfile(), now)).toEqual({
      inserted: 1,
      updated: 0,
      unchanged: 0,
      skipped: 0,
    });
    expectProfile(store.getProfile(VIEW_A), {
      handle: "rider_a",
      displayName: "Cloud Rider",
      avatarKey: "avatars/a.png",
      weightKg: 66.5,
      ftpW: 255,
      units: "imperial",
      visibility: "private",
      leaderboardOptOut: true,
      appearance: customAppearance(),
      origin: "cloud",
      uploadState: "synced",
      cloudUpdatedAt: "2026-12-05T09:00:00.000Z",
      syncedAt: now,
      claimedAt: null,
    });
    // Same/older cloud revision is a no-op.
    expect(store.mergeCloudProfile(USER_A, cloudProfile(), now)).toMatchObject({ unchanged: 1 });
    expect(
      store.mergeCloudProfile(
        USER_A,
        cloudProfile({ cloudUpdatedAt: "2026-12-04T09:00:00.000Z", displayName: "Older" }),
        now,
      ),
    ).toMatchObject({ unchanged: 1 });
    // Newer cloud revision updates (LWW).
    const newer = store.mergeCloudProfile(
      USER_A,
      cloudProfile({
        cloudUpdatedAt: "2026-12-06T09:00:00.000Z",
        displayName: "Cloud Rider v2",
        weightKg: 70,
      }),
      now,
    );
    expect(newer).toMatchObject({ updated: 1 });
    expectProfile(store.getProfile(VIEW_A), {
      displayName: "Cloud Rider v2",
      weightKg: 70,
      cloudUpdatedAt: "2026-12-06T09:00:00.000Z",
    });

    // Dirty pending local edit wins over a newer cloud row until it uploads.
    now = "2026-12-10T10:05:00.000Z";
    const dirty = store.saveProfile({ displayName: "Local Pending" }, VIEW_A);
    expect(dirty.uploadState).toBe("pending");
    expect(
      store.mergeCloudProfile(
        USER_A,
        cloudProfile({ cloudUpdatedAt: "2026-12-07T09:00:00.000Z", displayName: "Cloud v3" }),
        now,
      ),
    ).toMatchObject({ skipped: 1 });
    expectProfile(store.getProfile(VIEW_A), {
      displayName: "Local Pending",
      uploadState: "pending",
    });

    // Failed local edit also wins; other accounts are never affected.
    store.recordProfileUploadFailure({
      userId: USER_A,
      expectedUpdatedAt: dirty.updatedAt,
      attempts: 1,
      nextAttemptAt: null,
      lastError: "rejected",
      failed: true,
      nowIso: now,
    });
    expect(store.getProfile(VIEW_A)?.uploadState).toBe("failed");
    expect(store.mergeCloudProfile(USER_A, cloudProfile({ cloudUpdatedAt: "2026-12-08T09:00:00.000Z" }), now)).toMatchObject({ skipped: 1 });
    expect(store.getProfile(VIEW_B)).toBeNull();
  });

  it("handles upload completion guards, failure backoff, manual revive and queue cleanup", () => {
    let now = "2026-12-10T10:00:00.000Z";
    const store = openStore(tempDbPath(), () => now);
    const first = store.saveProfile({ displayName: "A1" }, VIEW_A);
    expect(store.listDueProfileUpload(USER_A, now)).toMatchObject({
      profile: { displayName: "A1" },
      attempts: 0,
    });
    // Superseded: edited while upload in flight -> queue reset and returns false.
    now = "2026-12-10T10:00:01.000Z";
    store.saveProfile({ displayName: "A2" }, VIEW_A);
    expect(
      store.completeProfileUpload(USER_A, first.updatedAt, now, "2026-12-10T10:00:01.000Z"),
    ).toBe(false);
    expect(store.getProfile(VIEW_A)?.uploadState).toBe("pending");
    expect(store.listSyncQueue()).toHaveLength(1);

    // Failure with backoff keeps pending until due, respects retry timer data.
    const current = store.getProfile(VIEW_A)!;
    expect(
      store.recordProfileUploadFailure({
        userId: USER_A,
        expectedUpdatedAt: current.updatedAt,
        attempts: 1,
        nextAttemptAt: "2026-12-10T10:00:16.000Z",
        lastError: "network",
        failed: false,
        nowIso: now,
      }),
    ).toBe("recorded");
    expect(store.listDueProfileUpload(USER_A, "2026-12-10T10:00:05.000Z")).toBeNull();
    expect(store.listDueProfileUpload(USER_A, "2026-12-10T10:00:16.000Z")).not.toBeNull();
    expect(store.nextPendingProfileUpload(USER_A)).toEqual({
      pending: 1,
      immediate: false,
      earliest: "2026-12-10T10:00:16.000Z",
    });
    expect(store.listSyncQueue()[0]).toMatchObject({
      entityType: "profile",
      attempts: 1,
      nextAttemptAt: "2026-12-10T10:00:16.000Z",
      lastError: "network",
    });

    // Exhaust retries -> failed; cleanup keeps queue while failed and manual
    // revive resets attempts/backoff.
    expect(
      store.recordProfileUploadFailure({
        userId: USER_A,
        expectedUpdatedAt: current.updatedAt,
        attempts: 5,
        nextAttemptAt: null,
        lastError: "network",
        failed: true,
        nowIso: now,
      }),
    ).toBe("recorded");
    expect(store.getProfile(VIEW_A)?.uploadState).toBe("failed");
    expect(store.profileSyncCountsForUser(USER_A)).toEqual({ pending: 0, failed: 1 });
    expect(store.listDueProfileUpload(USER_A, now)).toBeNull();
    expect(store.nextPendingProfileUpload(USER_A).pending).toBe(0);
    expect(store.resetFailedProfileForUser(USER_A, now)).toBe(1);
    expect(store.getProfile(VIEW_A)?.uploadState).toBe("pending");
    expect(store.listSyncQueue()[0]).toMatchObject({ attempts: 0, nextAttemptAt: null, lastError: null });

    // Success applies expected revision and clears queue; cleanup removes stale rows.
    const revived = store.getProfile(VIEW_A)!;
    now = "2026-12-10T10:00:20.000Z";
    expect(
      store.completeProfileUpload(USER_A, revived.updatedAt, now, "2026-12-10T10:00:21.000Z"),
    ).toBe(true);
    expectProfile(store.getProfile(VIEW_A), {
      uploadState: "synced",
      syncedAt: now,
      cloudUpdatedAt: "2026-12-10T10:00:21.000Z",
    });
    expect(store.listSyncQueue()).toEqual([]);
    // Orphaned queue row cleanup.
    store.enqueueSync({ entityType: "profile", entityId: USER_B, operation: "upsert" });
    expect(store.listSyncQueue()).toHaveLength(1);
    expect(store.cleanupProfileSyncQueue()).toBe(1);
    expect(store.listSyncQueue()).toEqual([]);
  });
});
