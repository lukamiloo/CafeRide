import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  normalizeActivityListQuery,
  normalizeActivitySummaryInput,
  type ActivitySummaryInput,
} from "../../../desktop/electron/activity-contract";
import { ActivityService } from "../../../desktop/electron/activity-service";
import { openLocalActivityStore } from "../../../desktop/electron/local-store";
import type { MappedCloudActivity } from "../../../desktop/electron/sync-mapping";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

function mappedCloud(overrides: Partial<MappedCloudActivity> = {}): MappedCloudActivity {
  const startedAt = overrides.startedAt ?? "2026-12-05T09:00:00.000Z";
  return {
    id: overrides.id ?? randomUUID(),
    startedAt,
    endedAt: new Date(Date.parse(startedAt) + 1800 * 1000).toISOString(),
    durationS: 1800,
    distanceM: 4000,
    elevationGainM: 50,
    avgPowerW: 150,
    maxPowerW: 300,
    avgHrBpm: 130,
    maxHrBpm: 160,
    avgCadenceRpm: 82,
    maxCadenceRpm: 100,
    avgSpeedMps: null,
    maxSpeedMps: null,
    calories: null,
    tssLoad: null,
    workoutId: "cloud-workout",
    workoutName: "Cloud Workout",
    routeId: null,
    routeName: null,
    gearId: null,
    isHistoric: false,
    summary: { kind: "workout", completed: true },
    createdAt: startedAt,
    cloudUpdatedAt: "2026-12-05T09:40:00.000Z",
    ...overrides,
  };
}

const tempDirs: string[] = [];
const services: ActivityService[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-activity-service-"));
  tempDirs.push(dir);
  return dir;
}

function makeService(dbPath: string): ActivityService {
  const service = new ActivityService(dbPath);
  services.push(service);
  return service;
}

afterEach(() => {
  while (services.length > 0) {
    try {
      services.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

function input(overrides: Partial<ActivitySummaryInput> = {}): ActivitySummaryInput {
  return {
    id: randomUUID(),
    startedAt: "2026-12-02T09:00:00.000Z",
    endedAt: "2026-12-02T09:20:00.000Z",
    durationS: 1200,
    distanceM: 8000,
    elevationGainM: 40,
    avgPowerW: 175,
    maxPowerW: 400,
    avgHrBpm: 138,
    maxHrBpm: 165,
    avgCadenceRpm: 85,
    maxCadenceRpm: 105,
    avgSpeedMps: 6.66,
    maxSpeedMps: 9.1,
    summary: { kind: "workout", completed: true },
    ...overrides,
  };
}

describe("activity contract normalization", () => {
  it("canonicalizes a complete summary and drops unknown/extra fields", () => {
    const result = normalizeActivitySummaryInput({
      ...input(),
      startedAt: "2026-12-02T09:00:00+02:00",
      workoutName: "  Sweet Spot  ",
      source: "spoofed",
      uploadState: "synced",
      userId: "someone",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.startedAt).toBe("2026-12-02T07:00:00.000Z");
    expect(result.value.workoutName).toBe("Sweet Spot");
    expect(result.value.avgPowerW).toBe(175);
    expect(result.value).not.toHaveProperty("source");
    expect(result.value).not.toHaveProperty("uploadState");
    expect(result.value).not.toHaveProperty("userId");
    expect(result.value.id).toBe(result.value.id.toLowerCase());
  });

  it("treats optional metrics as null, not zero, when omitted", () => {
    const result = normalizeActivitySummaryInput({
      id: randomUUID(),
      startedAt: "2026-12-02T09:00:00.000Z",
      endedAt: "2026-12-02T09:20:00.000Z",
      durationS: 1200,
      distanceM: 0,
      elevationGainM: 0,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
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
      workoutId: null,
      workoutName: null,
      routeId: null,
      routeName: null,
      gearId: null,
      summary: {},
    });
  });

  it("rejects invalid summaries at the boundary", () => {
    for (const bad of [
      { ...input(), id: "nope" },
      { ...input(), durationS: -1 },
      { ...input(), distanceM: Number.NaN },
      { ...input(), avgPowerW: 99_999 },
      { ...input(), avgHrBpm: 0 },
      { ...input(), maxHrBpm: 301 },
      { ...input(), routeName: "x".repeat(201) },
      { ...input(), gearId: "gear-1" },
      { ...input(), summary: "not-an-object" },
      { ...input(), summary: { big: "x".repeat(20_000) } },
      { ...input(), startedAt: "not-a-date" },
    ]) {
      const result = normalizeActivitySummaryInput(bad);
      expect(result.ok, JSON.stringify(bad).slice(0, 120)).toBe(false);
    }
  });

  it("clamps list queries into a safe page window", () => {
    expect(normalizeActivityListQuery(undefined)).toEqual({
      ok: true,
      value: { limit: 50, offset: 0 },
    });
    expect(normalizeActivityListQuery({ limit: 9999, offset: 12.9 })).toEqual({
      ok: true,
      value: { limit: 200, offset: 12 },
    });
    expect(normalizeActivityListQuery({ limit: 0, offset: -2 }).ok).toBe(true);
    expect(normalizeActivityListQuery({ limit: "10" }).ok).toBe(false);
    expect(normalizeActivityListQuery({ offset: Number.POSITIVE_INFINITY }).ok).toBe(false);
    expect(normalizeActivityListQuery([]).ok).toBe(false);
  });
});

describe("ActivityService IPC result isolation", () => {
  it("records, lists, gets and aggregates through typed result objects", () => {
    const service = makeService(path.join(tempDir(), "data", "ride-history.db"));
    const first = input({ startedAt: "2026-12-01T10:00:00.000Z", endedAt: "2026-12-01T10:30:00.000Z" });
    const second = input({ startedAt: "2026-12-02T10:00:00.000Z", endedAt: "2026-12-02T10:30:00.000Z" });

    const recorded = service.record(first);
    expect(recorded).toMatchObject({ ok: true, created: true });
    const duplicate = service.record({ ...first, distanceM: 8500 });
    expect(duplicate).toMatchObject({ ok: true, created: false });

    const listed = service.list({ limit: 10, offset: 0 });
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.total).toBe(1);
      expect(listed.activities[0].distanceM).toBe(8500);
    }

    service.record(second);
    const page = service.list({ limit: 1, offset: 0 });
    expect(page.ok && page.activities[0].startedAt).toBe("2026-12-02T10:00:00.000Z");

    const fetched = service.get(first.id);
    expect(fetched.ok).toBe(true);
    if (fetched.ok) expect(fetched.activity?.id).toBe(first.id);
    const missing = service.get(randomUUID());
    expect(missing).toEqual({ ok: true, activity: null });

    const stats = service.stats();
    expect(stats).toMatchObject({
      ok: true,
      stats: {
        activityCount: 2,
        totalDurationS: 2400,
        totalDistanceM: 16500,
        totalElevationGainM: 80,
      },
    });
  });

  it("returns typed errors instead of throwing for invalid payloads", () => {
    const service = makeService(path.join(tempDir(), "ride-history.db"));
    const recorded = service.record({ id: "not-a-uuid" });
    expect(recorded).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(service.record(null)).toMatchObject({ ok: false, error: { code: "invalid_input" } });

    const listed = service.list({ limit: "nope" });
    expect(listed).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(service.get("not-a-uuid")).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("degrades safely when the database path cannot be opened", () => {
    const dir = tempDir();
    const blockingFile = path.join(dir, "not-a-directory");
    writeFileSync(blockingFile, "x");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const service = makeService(path.join(blockingFile, "nested", "ride-history.db"));

    expect(service.record(input())).toMatchObject({
      ok: false,
      error: { code: "unavailable" },
    });
    expect(service.list()).toMatchObject({ ok: false, error: { code: "unavailable" } });
    expect(service.get(randomUUID())).toMatchObject({
      ok: false,
      error: { code: "unavailable" },
    });
    expect(service.stats()).toMatchObject({ ok: false, error: { code: "unavailable" } });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    service.close();
    service.close();
  });
});

describe("ActivityService account viewer scope", () => {
  it("records for the signed-in owner and scopes list/get/stats per account and signed-out view", () => {
    const dbPath = path.join(tempDir(), "viewer.db");
    const service = makeService(dbPath);

    // Signed out: a guest ride is recorded unowned and visible locally.
    const guestId = randomUUID();
    expect(service.record(input({ id: guestId, distanceM: 1000 }))).toMatchObject({
      ok: true,
      created: true,
      activity: { userId: null, origin: "local", uploadState: "pending" },
    });
    expect(service.list()).toMatchObject({ ok: true, total: 1 });

    // Signed in as A: guest ride is hidden until the sync claim attaches it;
    // rides recorded now belong to A and get queued for upload.
    service.setViewer(USER_A);
    expect(service.list()).toMatchObject({ ok: true, activities: [], total: 0 });
    expect(service.stats()).toMatchObject({ ok: true, stats: { activityCount: 0 } });
    const a1 = randomUUID();
    const a2 = randomUUID();
    expect(service.record(input({ id: a1, distanceM: 2000 }))).toMatchObject({
      ok: true,
      activity: { userId: USER_A, origin: "local", uploadState: "pending" },
    });
    expect(service.record(input({ id: a2, distanceM: 3000 }))).toMatchObject({
      ok: true,
      activity: { userId: USER_A },
    });
    expect(service.list()).toMatchObject({
      ok: true,
      total: 2,
      activities: [{ userId: USER_A }, { userId: USER_A }],
    });
    expect(service.stats()).toMatchObject({
      ok: true,
      stats: { activityCount: 2, totalDistanceM: 5000 },
    });

    // A cloud cache copy downloaded for A (origin cloud, synced, no queue).
    const cloudId = randomUUID();
    const store = openLocalActivityStore(dbPath);
    try {
      expect(store.mergeCloudActivities(USER_A, [mappedCloud({ id: cloudId })]).inserted).toBe(1);
    } finally {
      store.close();
    }
    expect(service.list()).toMatchObject({ ok: true, total: 3 });
    expect(service.get(cloudId)).toMatchObject({
      ok: true,
      activity: { id: cloudId, userId: USER_A, origin: "cloud", uploadState: "synced" },
    });
    expect(service.stats()).toMatchObject({
      ok: true,
      stats: { activityCount: 3, totalDistanceM: 9000 },
    });

    // Signed in as B: none of A's local or cloud rides leak; B records its own.
    service.setViewer(USER_B);
    expect(service.list()).toMatchObject({ ok: true, activities: [], total: 0 });
    expect(service.stats()).toMatchObject({ ok: true, stats: { activityCount: 0 } });
    expect(service.get(a1)).toEqual({ ok: true, activity: null });
    expect(service.get(cloudId)).toEqual({ ok: true, activity: null });
    const b1 = randomUUID();
    expect(service.record(input({ id: b1, distanceM: 500 }))).toMatchObject({
      ok: true,
      activity: { userId: USER_B },
    });
    expect(service.list()).toMatchObject({
      ok: true,
      total: 1,
      activities: [{ id: b1, userId: USER_B }],
    });

    // Signed out again: local recordings on this device (all owners + guest)
    // remain visible, while account cloud cache copies stay hidden.
    service.setViewer(null);
    const signedOut = service.list();
    expect(signedOut.ok).toBe(true);
    if (signedOut.ok) {
      expect(signedOut.total).toBe(4);
      expect(signedOut.activities.map((a) => a.id).sort()).toEqual([guestId, a1, a2, b1].sort());
      expect(signedOut.activities.every((a) => a.origin === "local")).toBe(true);
    }
    expect(service.get(cloudId)).toEqual({ ok: true, activity: null });
    expect(service.stats()).toMatchObject({
      ok: true,
      stats: { activityCount: 4, totalDistanceM: 6500 },
    });
  });
});

describe("ActivityService default gear linking", () => {
  it("fills the scoped default gear for new rides, keeps explicit links and never backfills old rides", () => {
    const dbPath = path.join(tempDir(), "gear-default.db");
    const service = makeService(dbPath);
    const withStore = <T>(fn: (store: ReturnType<typeof openLocalActivityStore>) => T): T => {
      const store = openLocalActivityStore(dbPath);
      try {
        return fn(store);
      } finally {
        store.close();
      }
    };

    // No gear yet: a new ride stays unlinked.
    const unlinkedId = randomUUID();
    expect(service.record(input({ id: unlinkedId }))).toMatchObject({
      ok: true,
      activity: { gearId: null, userId: null },
    });

    // Guest default gear: new guest rides inherit it; an explicit gear id wins.
    const guestBike = withStore((store) =>
      store.saveGear({ id: randomUUID(), name: "Guest Bike", isDefault: true }, { userId: null }),
    );
    const otherGuestBike = withStore((store) =>
      store.saveGear({ id: randomUUID(), name: "Other Guest Bike" }, { userId: null }),
    );
    const guestRideId = randomUUID();
    expect(service.record(input({ id: guestRideId }))).toMatchObject({
      ok: true,
      activity: { gearId: guestBike.id, userId: null },
    });
    expect(service.record(input({ id: randomUUID(), gearId: otherGuestBike.id }))).toMatchObject({
      ok: true,
      activity: { gearId: otherGuestBike.id },
    });
    // Existing ride recorded before gear existed stays unlinked.
    expect(service.get(unlinkedId)).toEqual({
      ok: true,
      activity: expect.objectContaining({ gearId: null }),
    });

    // Signed in as A with no gear yet: A's ride stays unlinked (guest gear is
    // not visible to a signed-in account).
    service.setViewer(USER_A);
    expect(service.record(input({ id: randomUUID() }))).toMatchObject({
      ok: true,
      activity: { gearId: null, userId: USER_A },
    });
    const aFirst = withStore((store) =>
      store.saveGear({ id: randomUUID(), name: "A First", isDefault: true }, { userId: USER_A }),
    );
    const aSecond = withStore((store) =>
      store.saveGear({ id: randomUUID(), name: "A Second" }, { userId: USER_A }),
    );
    const firstRideId = randomUUID();
    expect(service.record(input({ id: firstRideId }))).toMatchObject({
      ok: true,
      activity: { gearId: aFirst.id, userId: USER_A },
    });

    // Changing the default affects future rides only; the earlier ride keeps
    // the gear it was recorded with.
    withStore((store) => store.setDefaultGear(aSecond.id, { userId: USER_A }));
    expect(service.record(input({ id: randomUUID() }))).toMatchObject({
      ok: true,
      activity: { gearId: aSecond.id, userId: USER_A },
    });
    expect(service.get(firstRideId)).toEqual({
      ok: true,
      activity: expect.objectContaining({ gearId: aFirst.id }),
    });
    // Explicit gear id is never overwritten by the default.
    expect(service.record(input({ id: randomUUID(), gearId: aFirst.id }))).toMatchObject({
      ok: true,
      activity: { gearId: aFirst.id },
    });

    // Account B does not inherit A's default gear, and an explicit id from A's
    // scope or an unknown/deleted gear is dropped at the boundary.
    service.setViewer(USER_B);
    expect(service.record(input({ id: randomUUID(), gearId: aFirst.id }))).toMatchObject({
      ok: true,
      activity: { gearId: null, userId: USER_B },
    });
    expect(service.record(input({ id: randomUUID(), gearId: randomUUID() }))).toMatchObject({
      ok: true,
      activity: { gearId: null, userId: USER_B },
    });
    expect(service.record(input({ id: randomUUID() }))).toMatchObject({
      ok: true,
      activity: { gearId: null, userId: USER_B },
    });

    // Retiring A's default promotes another A gear for future A rides.
    service.setViewer(USER_A);
    const promoted = withStore((store) => {
      const current = store.getGear(aSecond.id, { userId: USER_A })!;
      store.saveGear(
        { ...current, isDefault: false, retiredAt: "2026-12-20T00:00:00.000Z" },
        { userId: USER_A },
      );
      return store.getDefaultGear({ userId: USER_A });
    });
    expect(promoted?.id).toBe(aFirst.id);
    expect(service.record(input({ id: randomUUID() }))).toMatchObject({
      ok: true,
      activity: { gearId: promoted!.id },
    });

    // Invalid payloads keep returning typed errors (nothing recorded).
    expect(service.record({ id: "bad" })).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });
});
