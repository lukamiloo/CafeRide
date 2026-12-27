// Local SQLite social cache tests: v4 -> v5 additive migration, account-scoped
// friends/requests/blocks/leaderboard caches, empty-cache metadata and
// invalidation scope.
import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  LOCAL_MIGRATIONS,
  configureLocalDatabase,
  openLocalActivityStore,
  openSqliteDatabase,
  migrateLocalDatabase,
  readUserVersion,
  type LocalActivityStore,
  type SqliteDatabase,
} from "../../../desktop/electron/local-store";
import type { LeaderboardRow, SocialFriend, SocialRequest } from "../../../desktop/electron/social-contract";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const FRIEND_ID = "33333333-3333-4333-8333-333333333333";
const REQ_ID = "44444444-4444-4444-8444-444444444444";
const FRIEND_USER = "55555555-5555-4555-8555-555555555555";

const tempDirs: string[] = [];
const stores: LocalActivityStore[] = [];
const raws: SqliteDatabase[] = [];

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

function tempDbPath(name = "social.db"): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-social-store-"));
  tempDirs.push(dir);
  return path.join(dir, name);
}

function openStore(dbPath = tempDbPath()): LocalActivityStore {
  const store = openLocalActivityStore(dbPath);
  stores.push(store);
  return store;
}

function openRaw(dbPath: string): SqliteDatabase {
  const db = openSqliteDatabase(dbPath);
  raws.push(db);
  return db;
}

function friend(overrides: Partial<SocialFriend> = {}): SocialFriend {
  return {
    friendshipId: FRIEND_ID,
    userId: FRIEND_USER,
    handle: "bob_ride",
    displayName: "Bob Rider",
    avatarKey: null,
    friendsSince: "2026-12-20T10:00:00.000Z",
    ...overrides,
  };
}

function request(overrides: Partial<SocialRequest> = {}): SocialRequest {
  return {
    friendshipId: REQ_ID,
    direction: "incoming",
    userId: "66666666-6666-4666-8666-666666666666",
    handle: "carol_k",
    displayName: "Carol K",
    avatarKey: "avatars/carol.png",
    createdAt: "2026-12-21T10:00:00.000Z",
    ...overrides,
  };
}

function leaderboardRow(overrides: Partial<LeaderboardRow> = {}): LeaderboardRow {
  return {
    rank: 1,
    userId: USER_A,
    handle: "alice",
    displayName: "Alice",
    avatarKey: null,
    value: 12345.6,
    isSelf: true,
    ...overrides,
  };
}

describe("local store v4 -> v5 social cache migration", () => {
  it("upgrades a populated v4 database additively and preserves existing data", () => {
    const dbPath = tempDbPath("legacy-v4.db");
    mkdirSync(path.dirname(dbPath), { recursive: true });
    const raw = openSqliteDatabase(dbPath);
    raws.push(raw);
    configureLocalDatabase(raw);
    raw.exec(`
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);
    for (const migration of LOCAL_MIGRATIONS.slice(0, 4)) raw.exec(migration.sql);
    for (const migration of LOCAL_MIGRATIONS.slice(0, 4)) {
      raw
        .prepare("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)")
        .run(migration.version, migration.name, "2026-12-01T00:00:00.000Z");
    }
    raw.exec("PRAGMA user_version = 4;");
    raw
      .prepare(
        `INSERT INTO gear (id, user_id, name, kind, brand, model, color, is_default,
           appearance_json, mileage_m, retired_at, origin, upload_state, created_at, updated_at)
         VALUES (?, NULL, 'Legacy Bike', 'bike', NULL, NULL, NULL, 1, '{}', 0, NULL,
           'local', 'pending', ?, ?)`,
      )
      .run(FRIEND_ID, "2026-11-01T00:00:00.000Z", "2026-11-01T00:00:00.000Z");
    raw.close();
    raws.length = 0;

    const store = openStore(dbPath);
    expect(store.schemaVersion).toBe(6);
    expect(migrateLocalDatabase(openRaw(dbPath)).applied).toEqual([]);
    expect(readUserVersion(openRaw(dbPath))).toBe(6);
    expect(store.listGear()).toHaveLength(1);
    expect(store.getSocialCache(USER_A)).toEqual({
      friends: [],
      incomingRequests: [],
      outgoingRequests: [],
      blocked: [],
      friendsUpdatedAt: null,
      requestsUpdatedAt: null,
      blockedUpdatedAt: null,
    });
    expect(store.getLeaderboardCache(USER_A, "distance_m", "weekly")).toEqual({
      rows: [],
      fetchedAt: null,
    });
  });

  it("creates schema v6 on a fresh store", () => {
    const freshDbPath = tempDbPath("check.db");
    const fresh = openStore(freshDbPath);
    expect(fresh.schemaVersion).toBe(6);
    const db = openRaw(freshDbPath);
    const names = db
      .prepare("SELECT name FROM schema_migrations ORDER BY version")
      .all()
      .map((row) => String(row.name));
    expect(names).toEqual([
      "activities_gear_sync_queue",
      "sync_metadata",
      "gear_sync_metadata",
      "rider_profile_sync",
      "social_cache",
      "external_uploads",
    ]);
  });
});

describe("local store social lists cache", () => {
  it("replaces and reads account-scoped friends, requests and blocks", () => {
    const store = openStore();
    const state = store.replaceSocialLists(
      USER_A,
      {
        friends: [friend()],
        incomingRequests: [request()],
        outgoingRequests: [
          request({
            friendshipId: "77777777-7777-4777-8777-777777777777",
            direction: "outgoing",
            userId: "88888888-8888-4888-8888-888888888888",
            handle: "dave_out",
            createdAt: "2026-12-22T10:00:00.000Z",
          }),
        ],
        blocked: [
          {
            userId: "99999999-9999-4999-8999-999999999999",
            handle: "erin_blocked",
            displayName: "Erin",
            avatarKey: null,
            blockedAt: "2026-12-23T10:00:00.000Z",
          },
        ],
      },
      "2026-12-27T10:00:00.000Z",
    );
    expect(state.friendsUpdatedAt).toBe("2026-12-27T10:00:00.000Z");
    expect(state.requestsUpdatedAt).toBe("2026-12-27T10:00:00.000Z");
    expect(state.blockedUpdatedAt).toBe("2026-12-27T10:00:00.000Z");
    expect(state.friends).toEqual([friend()]);
    expect(state.incomingRequests).toEqual([request()]);
    expect(state.outgoingRequests.map((item) => item.handle)).toEqual(["dave_out"]);
    expect(state.blocked.map((item) => item.handle)).toEqual(["erin_blocked"]);
    // Another account sees no cache at all (account isolation).
    expect(store.getSocialCache(USER_B).friends).toEqual([]);
    expect(store.getSocialCache(USER_B).friendsUpdatedAt).toBeNull();
    // Empty cached lists keep their fetched timestamp so the UI knows it is
    // a fresh empty state rather than "never loaded".
    const emptied = store.replaceSocialLists(
      USER_A,
      { friends: [], incomingRequests: [], outgoingRequests: [], blocked: [] },
      "2026-12-27T11:00:00.000Z",
    );
    expect(emptied.friendsUpdatedAt).toBe("2026-12-27T11:00:00.000Z");
    expect(emptied.friends).toEqual([]);
  });

  it("deduplicates rows and rejects malformed cache payloads", () => {
    const store = openStore();
    const state = store.replaceSocialLists(
      USER_A,
      {
        friends: [friend(), friend({ displayName: "Bob Updated" })],
        incomingRequests: [],
        outgoingRequests: [],
        blocked: [],
      },
      "2026-12-27T10:00:00.000Z",
    );
    expect(state.friends).toHaveLength(1);
    expect(() =>
      store.replaceSocialLists(
        USER_A,
        {
          friends: [friend({ userId: "not-a-uuid" })],
          incomingRequests: [],
          outgoingRequests: [],
          blocked: [],
        },
        "2026-12-27T10:00:00.000Z",
      ),
    ).toThrow();
    expect(() =>
      store.replaceSocialLists(
        USER_A,
        {
          friends: [],
          incomingRequests: [request({ direction: "sideways" as unknown as "incoming" })],
          outgoingRequests: [],
          blocked: [],
        },
        "2026-12-27T10:00:00.000Z",
      ),
    ).toThrow();
  });
});

describe("local store leaderboard cache", () => {
  it("stores per-account/metric/period rows with empty-cache metadata", () => {
    const store = openStore();
    const snapshot = store.replaceLeaderboardCache(
      USER_A,
      "distance_m",
      "weekly",
      [
        leaderboardRow({ rank: 2, userId: USER_B, handle: "bob", displayName: "Bob", isSelf: false, value: 5000 }),
        leaderboardRow({ rank: 1, userId: USER_A, handle: "alice", displayName: "Alice", value: 9000 }),
      ],
      "2026-12-27T10:00:00.000Z",
    );
    expect(snapshot.fetchedAt).toBe("2026-12-27T10:00:00.000Z");
    expect(snapshot.rows.map((row) => row.handle)).toEqual(["alice", "bob"]);
    expect(snapshot.rows[0]).toMatchObject({ rank: 1, isSelf: true, value: 9000 });
    // Different metric/period or account is a separate cache entry.
    expect(store.getLeaderboardCache(USER_A, "rides", "weekly")).toEqual({
      rows: [],
      fetchedAt: null,
    });
    expect(store.getLeaderboardCache(USER_A, "distance_m", "monthly")).toEqual({
      rows: [],
      fetchedAt: null,
    });
    expect(store.getLeaderboardCache(USER_B, "distance_m", "weekly")).toEqual({
      rows: [],
      fetchedAt: null,
    });
    const empty = store.replaceLeaderboardCache(
      USER_A,
      "rides",
      "weekly",
      [],
      "2026-12-27T10:05:00.000Z",
    );
    expect(empty).toEqual({
      rows: [],
      fetchedAt: "2026-12-27T10:05:00.000Z",
    });
    expect(() =>
      store.replaceLeaderboardCache(
        USER_A,
        "bogus" as unknown as "rides",
        "weekly",
        [],
        "2026-12-27T10:06:00.000Z",
      ),
    ).toThrow();
  });

  it("invalidates only the given account's cached leaderboards", () => {
    const store = openStore();
    store.replaceLeaderboardCache(USER_A, "distance_m", "weekly", [leaderboardRow()], "t1");
    store.replaceLeaderboardCache(USER_A, "rides", "all_time", [leaderboardRow()], "t1");
    store.replaceLeaderboardCache(USER_B, "distance_m", "weekly", [leaderboardRow({ userId: USER_B })], "t1");
    store.replaceSocialLists(
      USER_A,
      { friends: [friend()], incomingRequests: [], outgoingRequests: [], blocked: [] },
      "t1",
    );
    expect(store.invalidateLeaderboards(USER_A)).toBeGreaterThan(0);
    expect(store.getLeaderboardCache(USER_A, "distance_m", "weekly").fetchedAt).toBeNull();
    expect(store.getLeaderboardCache(USER_A, "rides", "all_time").fetchedAt).toBeNull();
    // Friend list cache survives; other account's leaderboard survives.
    expect(store.getSocialCache(USER_A).friends).toHaveLength(1);
    expect(store.getLeaderboardCache(USER_B, "distance_m", "weekly").rows).toHaveLength(1);
  });
});
