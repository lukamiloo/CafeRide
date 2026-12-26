// Main-process cloud sync service tests: real local SQLite store in temp dirs,
// fake cloud client and injected clock (no network, never the real home dir).
// Covers upload/idempotency, guest claim, retry/backoff/failure/manual revive,
// paginated download + merge rules, account-switch privacy, in-flight guards,
// timers, status derivation and log hygiene.
import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ActivitySummaryInput } from "../../../desktop/electron/activity-contract";
import type { SyncStatus } from "../../../desktop/electron/sync-contract";
import {
  openLocalActivityStore,
  openSqliteDatabase,
  type LocalActivityStore,
} from "../../../desktop/electron/local-store";
import {
  SyncService,
  deriveSyncError,
  deriveSyncState,
  type SyncCloudClient,
  type SyncUpsertResponse,
  type SyncListResponse,
} from "../../../desktop/electron/sync-service";
import type { CloudActivityUpsertRow } from "../../../desktop/electron/sync-mapping";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const T0 = Date.parse("2026-12-20T12:00:00.000Z");

const tempDirs: string[] = [];
const stores: LocalActivityStore[] = [];
const services: SyncService[] = [];

afterEach(() => {
  while (services.length > 0) {
    try {
      services.pop()?.dispose();
    } catch {
      // ignore
    }
  }
  while (stores.length > 0) {
    try {
      stores.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function summary(overrides: Partial<ActivitySummaryInput> = {}): ActivitySummaryInput {
  const startedAt = overrides.startedAt ?? "2026-12-10T09:00:00.000Z";
  const endedAt =
    overrides.endedAt ?? new Date(Date.parse(startedAt) + 1800 * 1000).toISOString();
  return {
    id: randomUUID(),
    startedAt,
    endedAt,
    durationS: 1800,
    distanceM: 12000,
    elevationGainM: 150,
    avgPowerW: 180.5,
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
    workoutName: "Sweet Spot 3×12",
    routeId: null,
    routeName: null,
    summary: { kind: "workout", completed: true, distanceSource: "samples" },
    ...overrides,
  };
}

function cloudSeedRow(
  userId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const startedAt = (overrides.started_at as string | undefined) ?? "2026-12-05T09:00:00.000Z";
  const endedAt =
    (overrides.ended_at as string | undefined) ??
    new Date(Date.parse(startedAt) + 1800 * 1000).toISOString();
  const updatedAt = (overrides.updated_at as string | undefined) ?? "2026-12-05T09:40:00.000Z";
  return {
    id: randomUUID(),
    user_id: userId,
    started_at: startedAt,
    ended_at: endedAt,
    duration_s: 1800,
    distance_m: 10000,
    elevation_gain_m: 100,
    avg_power_w: 170,
    max_power_w: 380,
    avg_hr_bpm: 138,
    max_hr_bpm: 165,
    avg_cadence_rpm: 84,
    max_cadence_rpm: 108,
    calories: null,
    tss_load: null,
    workout_id: "cloud-workout",
    workout_name: "Cloud Workout",
    route_id: null,
    route_name: null,
    gear_id: null,
    visibility: null,
    source: "caferide",
    is_historic: false,
    summary_json: { kind: "workout", completed: true },
    created_at: startedAt,
    updated_at: updatedAt,
    ...overrides,
  };
}

interface FakeCloudOptions {
  clock: () => number;
}

type UpsertErrorInput =
  | { status?: number; code?: string; message?: string }
  | Error
  | ((row: CloudActivityUpsertRow) => unknown)
  | null;

function createFakeCloud(options: FakeCloudOptions) {
  const rows = new Map<string, Record<string, unknown>>();
  const upsertCalls: CloudActivityUpsertRow[][] = [];
  const listCalls: Array<{ userId: string; limit: number; offset: number }> = [];
  let upsertError: UpsertErrorInput = null;
  let listError: unknown = null;
  let upsertGate: (() => Promise<void>) | null = null;
  let listGate: (() => Promise<void>) | null = null;
  let onUpsertStart: (() => void) | null = null;
  let onListStart: (() => void) | null = null;
  let listOverride: ((params: { userId: string; limit: number; offset: number }) => unknown[] | null) | null =
    null;
  let concurrentUpserts = 0;
  let maxConcurrentUpserts = 0;

  const client: SyncCloudClient = {
    async upsertActivities(toUpsert): Promise<SyncUpsertResponse> {
      upsertCalls.push(toUpsert);
      concurrentUpserts += 1;
      maxConcurrentUpserts = Math.max(maxConcurrentUpserts, concurrentUpserts);
      try {
        onUpsertStart?.();
        if (upsertGate) await upsertGate();
        const error =
          typeof upsertError === "function" ? upsertError(toUpsert[0]) : upsertError;
        if (error) return { data: null, error };
        const data: Array<{ id: string; updated_at: string }> = [];
        for (const row of toUpsert) {
          const existing = rows.get(row.id);
          if (existing && existing.user_id !== row.user_id) {
            return {
              data: null,
              error: {
                code: "42501",
                status: 403,
                message: "new row violates row-level security policy for table activities",
              },
            };
          }
          const nowIso = new Date(options.clock()).toISOString();
          const stored: Record<string, unknown> = {
            ...row,
            created_at: existing?.created_at ?? nowIso,
            updated_at: nowIso,
          };
          rows.set(row.id, stored);
          data.push({ id: row.id, updated_at: nowIso });
        }
        return { data, error: null };
      } finally {
        concurrentUpserts -= 1;
      }
    },
    async listActivitiesPage(params): Promise<SyncListResponse> {
      listCalls.push(params);
      onListStart?.();
      if (listGate) await listGate();
      const override = listOverride?.(params) ?? null;
      if (listError) return { data: null, error: listError };
      let all: unknown[];
      if (override) {
        all = override;
      } else {
        all = [...rows.values()].filter((row) => row.user_id === params.userId);
        all.sort((a, b) => {
          const left = a as Record<string, unknown>;
          const right = b as Record<string, unknown>;
          const started = String(right.started_at).localeCompare(String(left.started_at));
          if (started !== 0) return started;
          return String(right.id).localeCompare(String(left.id));
        });
      }
      const sliced = all.slice(params.offset, params.offset + params.limit);
      return { data: sliced, error: null };
    },
  };

  return {
    rows,
    upsertCalls,
    listCalls,
    client,
    setUpsertError(error: UpsertErrorInput) {
      upsertError = error;
    },
    setListError(error: unknown) {
      listError = error;
    },
    setUpsertGate(gate: (() => Promise<void>) | null) {
      upsertGate = gate;
    },
    setListGate(gate: (() => Promise<void>) | null) {
      listGate = gate;
    },
    setOnUpsertStart(callback: (() => void) | null) {
      onUpsertStart = callback;
    },
    setOnListStart(callback: (() => void) | null) {
      onListStart = callback;
    },
    setListOverride(
      callback:
        | ((params: { userId: string; limit: number; offset: number }) => unknown[] | null)
        | null,
    ) {
      listOverride = callback;
    },
    getMaxConcurrentUpserts: () => maxConcurrentUpserts,
  };
}

type FakeCloud = ReturnType<typeof createFakeCloud>;

interface HarnessOptions {
  pageSize?: number;
  maxAttempts?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  pollIntervalMs?: number;
  focusThrottleMs?: number;
  minRetryDelayMs?: number;
  maxUploadsPerRun?: number;
  maxCloudActivities?: number;
  cloud?: FakeCloud;
  startMs?: number;
}

function createHarness(options: HarnessOptions = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-sync-service-"));
  tempDirs.push(dir);
  let nowMs = options.startMs ?? T0;
  const clock = () => nowMs;
  const store = openLocalActivityStore(path.join(dir, "caferide.db"), {
    nowIso: () => new Date(nowMs).toISOString(),
  });
  stores.push(store);
  const cloud = options.cloud ?? createFakeCloud({ clock });
  const logs: string[] = [];
  const statuses: SyncStatus[] = [];
  let clientAvailable = true;
  const service = new SyncService({
    store,
    getClient: () => (clientAvailable ? cloud.client : null),
    now: clock,
    log: (message) => logs.push(message),
    onStatusChange: (status) => statuses.push({ ...status }),
    pageSize: options.pageSize ?? 200,
    maxCloudActivities: options.maxCloudActivities ?? 5000,
    maxUploadsPerRun: options.maxUploadsPerRun ?? 100,
    maxAttempts: options.maxAttempts ?? 3,
    backoffBaseMs: options.backoffBaseMs ?? 10_000,
    backoffMaxMs: options.backoffMaxMs ?? 60_000,
    pollIntervalMs: options.pollIntervalMs ?? 0,
    focusThrottleMs: options.focusThrottleMs ?? 0,
    minRetryDelayMs: options.minRetryDelayMs ?? 2000,
  });
  services.push(service);
  const advance = (ms: number): void => {
    nowMs += ms;
  };
  const signIn = async (userId: string): Promise<void> => {
    service.applyAuthState({ configured: true, status: "signed_in", userId });
    await service.syncNow();
  };
  const signOut = (): void => {
    service.applyAuthState({ configured: true, status: "signed_out", userId: null });
  };
  return {
    dir,
    store,
    cloud,
    service,
    logs,
    statuses,
    clock,
    advance,
    signIn,
    signOut,
    setClientAvailable: (available: boolean) => {
      clientAvailable = available;
    },
    lastStatus: (): SyncStatus => service.getStatus(),
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

describe("sync status derivation", () => {
  it("maps session, pass and queue state to idle/syncing/synced/offline/error", () => {
    const base = {
      configured: true,
      signedIn: true,
      running: false,
      pendingCount: 0,
      failedCount: 0,
      outcome: "none" as const,
    };
    expect(deriveSyncState({ ...base, configured: false, signedIn: false })).toBe("idle");
    expect(deriveSyncState({ ...base, signedIn: false })).toBe("idle");
    expect(deriveSyncState({ ...base, running: true })).toBe("syncing");
    expect(deriveSyncState({ ...base, outcome: "success" })).toBe("synced");
    expect(deriveSyncState({ ...base, outcome: "retrying" })).toBe("offline");
    expect(deriveSyncState({ ...base, outcome: "failed" })).toBe("error");
    expect(deriveSyncState({ ...base, failedCount: 1 })).toBe("error");
    expect(deriveSyncState({ ...base, pendingCount: 2 })).toBe("idle");
    expect(deriveSyncState({ ...base, pendingCount: 2, outcome: "success" })).toBe("idle");
    expect(deriveSyncState({ ...base, outcome: "none" })).toBe("idle");
    // Error/failed take priority over running=false + pending.
    expect(
      deriveSyncState({ ...base, pendingCount: 2, failedCount: 1, outcome: "retrying" }),
    ).toBe("error");
    // Running always wins while a pass is in flight.
    expect(deriveSyncState({ ...base, running: true, failedCount: 1 })).toBe("syncing");
  });

  it("derives generic error messages only for error/offline states", () => {
    expect(deriveSyncError("synced", { failedCount: 0 })).toBeNull();
    expect(deriveSyncError("idle", { failedCount: 0 })).toBeNull();
    expect(deriveSyncError("syncing", { failedCount: 0 })).toBeNull();
    expect(deriveSyncError("error", { failedCount: 2 })).toBe(
      "Some rides couldn't be uploaded.",
    );
    expect(deriveSyncError("error", { failedCount: 0 })).toBe("Couldn't sync with the cloud.");
    expect(deriveSyncError("offline", { failedCount: 0 })).toBe(
      "Can't reach the cloud right now. We'll retry automatically.",
    );
  });
});

describe("sync service: upload lifecycle", () => {
  it("uploads a ride recorded while signed in, marks it synced, clears the queue and is idempotent", async () => {
    const h = createHarness();
    await h.signIn(USER_A);
    expect(h.lastStatus()).toMatchObject({
      configured: true,
      signedIn: true,
      state: "synced",
      pendingCount: 0,
      failedCount: 0,
      lastError: null,
    });
    expect(h.cloud.upsertCalls).toHaveLength(0);
    expect(h.cloud.listCalls).toHaveLength(1);

    const ride = h.store.recordActivity(summary({ distanceM: 12345.67 }), { userId: USER_A }).activity;
    expect(h.lastStatus()).toMatchObject({ state: "idle", pendingCount: 1 });
    h.service.notifyLocalActivityRecorded();
    await h.service.syncNow();

    expect(h.cloud.upsertCalls).toHaveLength(1);
    const uploaded = h.cloud.upsertCalls[0]?.[0];
    expect(uploaded).toMatchObject({
      id: ride.id,
      user_id: USER_A,
      duration_s: 1800,
      distance_m: 12345.67,
      avg_hr_bpm: 140,
      avg_cadence_rpm: 85,
      source: "caferide",
      is_historic: false,
      summary_json: {
        kind: "workout",
        completed: true,
        distanceSource: "samples",
        avgSpeedMps: 6.5,
        maxSpeedMps: 9.2,
      },
    });
    expect(uploaded).not.toHaveProperty("gear_id");
    expect(h.cloud.rows.get(ride.id)).toMatchObject({ user_id: USER_A, distance_m: 12345.67 });

    const stored = h.store.getActivity(ride.id);
    expect(stored).toMatchObject({
      uploadState: "synced",
      origin: "local",
      syncedAt: "2026-12-20T12:00:00.000Z",
      cloudUpdatedAt: "2026-12-20T12:00:00.000Z",
    });
    expect(h.store.listSyncQueue()).toEqual([]);
    expect(h.lastStatus()).toMatchObject({
      state: "synced",
      pendingCount: 0,
      failedCount: 0,
      lastSyncedAt: "2026-12-20T12:00:00.000Z",
      lastRunAt: "2026-12-20T12:00:00.000Z",
      lastError: null,
    });
    expect(h.statuses.some((s) => s.state === "syncing")).toBe(true);
    expect(h.statuses.at(-1)?.state).toBe("synced");

    // Second pass uploads nothing again; the downloaded copy matches the local one.
    await h.service.syncNow();
    expect(h.cloud.upsertCalls).toHaveLength(1);
    expect(h.store.countActivities({ userId: USER_A })).toBe(1);
    expect(h.store.listSyncQueue()).toEqual([]);
  });

  it("does nothing while signed out or unconfigured; guest rides wait for an account", async () => {
    const h = createHarness();
    const guest = h.store.recordActivity(summary()).activity;
    expect(guest.userId).toBeNull();
    h.service.applyAuthState({ configured: true, status: "signed_out", userId: null });
    await h.service.syncNow();
    expect(h.cloud.upsertCalls).toHaveLength(0);
    expect(h.cloud.listCalls).toHaveLength(0);
    expect(h.lastStatus()).toEqual({
      configured: true,
      signedIn: false,
      state: "idle",
      pendingCount: 1,
      failedCount: 0,
      lastSyncedAt: null,
      lastRunAt: null,
      lastError: null,
    });
    expect(h.store.getActivity(guest.id)?.uploadState).toBe("pending");

    h.service.applyAuthState({ configured: false, status: "unavailable", userId: null });
    await h.service.syncNow();
    expect(h.cloud.upsertCalls).toHaveLength(0);
    expect(h.lastStatus()).toMatchObject({ configured: false, signedIn: false, state: "idle" });

    // A missing client while "signed in" degrades to offline retrying, not a crash.
    h.setClientAvailable(false);
    h.service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    await h.service.syncNow(); // claims the guest ride, then no client -> retrying
    expect(h.cloud.upsertCalls).toHaveLength(0);
    expect(h.store.getActivity(guest.id)?.userId).toBe(USER_A);
    expect(h.lastStatus()).toMatchObject({ state: "offline", pendingCount: 1, signedIn: true });
  });

  it("claims guest rides on sign-in and uploads only that account's uploadable rides", async () => {
    const h = createHarness();
    const guestPending = h.store.recordActivity(summary()).activity;
    const guestLocal = h.store.recordActivity(summary(), { uploadState: "local" }).activity;
    const ownedByB = h.store.recordActivity(summary(), { userId: USER_B }).activity;

    await h.signIn(USER_A);
    expect(h.cloud.upsertCalls.map((call) => call[0]?.id)).toEqual([guestPending.id]);
    expect(h.cloud.upsertCalls[0]?.[0]).toMatchObject({ user_id: USER_A });
    expect(h.cloud.rows.has(guestPending.id)).toBe(true);
    expect(h.cloud.rows.has(guestLocal.id)).toBe(false);
    expect(h.cloud.rows.has(ownedByB.id)).toBe(false);
    expect(h.store.getActivity(guestPending.id)).toMatchObject({
      userId: USER_A,
      uploadState: "synced",
      origin: "local",
    });
    expect(h.store.getActivity(guestLocal.id)).toMatchObject({
      userId: USER_A,
      uploadState: "local",
      origin: "local",
    });
    expect(h.store.getActivity(ownedByB.id)).toMatchObject({
      userId: USER_B,
      uploadState: "pending",
    });
    expect(h.store.listSyncQueue().map((entry) => entry.entityId)).toEqual([ownedByB.id]);
    expect(h.lastStatus()).toMatchObject({ state: "synced", pendingCount: 0, failedCount: 0 });

    // When B signs in later, B's queued ride uploads under B and A's guest-local
    // ride stays local-only for A.
    await h.signIn(USER_B);
    const uploadedB = h.cloud.upsertCalls.filter((call) => call[0]?.user_id === USER_B);
    expect(uploadedB.map((call) => call[0]?.id)).toEqual([ownedByB.id]);
    expect(h.cloud.rows.get(ownedByB.id)?.user_id).toBe(USER_B);
    expect(h.store.getActivity(ownedByB.id)).toMatchObject({ uploadState: "synced", userId: USER_B });
  });
});

describe("sync service: retries, backoff and failures", () => {
  it("backs off exponentially on transient failures, keeps rides pending and recovers", async () => {
    const h = createHarness({ maxAttempts: 3, backoffBaseMs: 10_000, backoffMaxMs: 60_000 });
    await h.signIn(USER_A);
    h.cloud.setUpsertError(new TypeError("Failed to fetch https://example.test?token=secret"));
    const ride = h.store.recordActivity(summary(), { userId: USER_A }).activity;

    await h.service.syncNow();
    expect(h.cloud.upsertCalls).toHaveLength(1);
    expect(h.store.getActivity(ride.id)?.uploadState).toBe("pending");
    expect(h.store.listSyncQueue()[0]).toMatchObject({
      entityId: ride.id,
      attempts: 1,
      nextAttemptAt: new Date(T0 + 10_000).toISOString(),
      lastError: "network",
    });
    expect(h.lastStatus()).toMatchObject({
      state: "offline",
      pendingCount: 1,
      failedCount: 0,
      lastError: "Can't reach the cloud right now. We'll retry automatically.",
    });

    // Not due yet: an automatic pass (focus) still downloads but does not hit
    // the upload endpoint or burn another attempt.
    const listsBefore = h.cloud.listCalls.length;
    h.service.notifyWindowFocus();
    await waitFor(() => h.cloud.listCalls.length === listsBefore + 1);
    await waitFor(() => h.lastStatus().state === "offline");
    expect(h.cloud.upsertCalls).toHaveLength(1);
    expect(h.store.listSyncQueue()[0]).toMatchObject({ attempts: 1 });

    // Due after the first backoff: second failure doubles the wait.
    h.advance(10_000);
    h.service.notifyWindowFocus();
    await waitFor(() => h.cloud.upsertCalls.length === 2);
    await waitFor(() => h.lastStatus().state === "offline");
    expect(h.store.listSyncQueue()[0]).toMatchObject({
      attempts: 2,
      nextAttemptAt: new Date(T0 + 30_000).toISOString(),
      lastError: "network",
    });
    expect(h.lastStatus()).toMatchObject({ state: "offline", pendingCount: 1 });

    // Third attempt succeeds after the second backoff.
    h.advance(20_000);
    h.cloud.setUpsertError(null);
    h.service.notifyWindowFocus();
    await waitFor(() => h.cloud.upsertCalls.length === 3);
    await waitFor(() => h.lastStatus().state === "synced");
    expect(h.cloud.upsertCalls).toHaveLength(3);
    expect(h.store.getActivity(ride.id)).toMatchObject({
      uploadState: "synced",
      syncedAt: new Date(T0 + 30_000).toISOString(),
      cloudUpdatedAt: new Date(T0 + 30_000).toISOString(),
    });
    expect(h.store.listSyncQueue()).toEqual([]);
    expect(h.lastStatus()).toMatchObject({
      state: "synced",
      pendingCount: 0,
      failedCount: 0,
      lastSyncedAt: new Date(T0 + 30_000).toISOString(),
      lastError: null,
    });
    // Logs and stored errors never include raw messages or secrets.
    expect(h.logs.join("\n")).not.toMatch(/secret|Failed to fetch|example\.test/);
    expect(JSON.stringify(h.statuses)).not.toMatch(/secret|Failed to fetch|example\.test/);
  });

  it("marks exhausted transient retries and permanent rejections as failed; manual sync revives them", async () => {
    const h = createHarness({ maxAttempts: 2, backoffBaseMs: 5_000, backoffMaxMs: 20_000 });
    await h.signIn(USER_A);
    const ride = h.store.recordActivity(summary(), { userId: USER_A }).activity;
    h.cloud.setUpsertError({ status: 503, message: "upstream down" });

    // Automatic attempts (record trigger + focus after the backoff) exhaust
    // the two allowed tries; a manual Sync now would have cleared the budget.
    h.service.notifyLocalActivityRecorded();
    await waitFor(() => h.cloud.upsertCalls.length === 1);
    await waitFor(() => h.lastStatus().state === "offline");
    h.advance(5_000);
    h.service.notifyWindowFocus();
    await waitFor(() => h.cloud.upsertCalls.length === 2);
    await waitFor(() => h.lastStatus().state === "error");
    expect(h.store.getActivity(ride.id)?.uploadState).toBe("failed");
    expect(h.store.listSyncQueue()[0]).toMatchObject({
      attempts: 2,
      nextAttemptAt: null,
      lastError: "server_error",
    });
    expect(h.lastStatus()).toMatchObject({
      state: "error",
      pendingCount: 0,
      failedCount: 1,
      lastError: "Some rides couldn't be uploaded.",
    });
    // Automatic passes do not retry failed rides.
    h.advance(120_000);
    const listsBefore = h.cloud.listCalls.length;
    h.service.notifyWindowFocus();
    await waitFor(() => h.cloud.listCalls.length === listsBefore + 1);
    await waitFor(() => h.lastStatus().state === "error");
    expect(h.cloud.upsertCalls).toHaveLength(2);
    expect(h.store.listDueUploads(USER_A, new Date(h.clock()).toISOString(), 50)).toEqual([]);

    // Manual Sync now revives it and clears the backoff budget.
    h.cloud.setUpsertError(null);
    await h.service.syncNow();
    expect(h.cloud.upsertCalls).toHaveLength(3);
    expect(h.store.getActivity(ride.id)?.uploadState).toBe("synced");
    expect(h.store.listSyncQueue()).toEqual([]);
    expect(h.lastStatus()).toMatchObject({ state: "synced", pendingCount: 0, failedCount: 0 });

    // A permanent RLS/constraint rejection fails immediately on the first try.
    const rejected = h.store.recordActivity(summary(), { userId: USER_A }).activity;
    h.cloud.setUpsertError({
      code: "42501",
      status: 403,
      message: "new row violates row-level security policy (token=secret)",
    });
    h.service.notifyLocalActivityRecorded();
    await waitFor(() => h.cloud.upsertCalls.length === 4);
    await waitFor(() => h.lastStatus().state === "error");
    expect(h.store.getActivity(rejected.id)?.uploadState).toBe("failed");
    const rejectedQueue = h.store.listSyncQueue().find((q) => q.entityId === rejected.id);
    expect(rejectedQueue).toMatchObject({
      entityId: rejected.id,
      attempts: 1,
      nextAttemptAt: null,
      lastError: "forbidden",
    });
    expect(rejectedQueue?.lastError).not.toMatch(/secret|row-level/);
    expect(h.store.listSyncQueue()[0]?.lastError).not.toMatch(/secret|row-level/);
    expect(h.logs.join("\n")).not.toMatch(/secret|row-level|upstream down/);
    expect(h.lastStatus()).toMatchObject({ state: "error", failedCount: 1, pendingCount: 0 });
  });

  it("fails a duplicate UUID owned by another rider without overwriting or retrying forever", async () => {
    const h = createHarness();
    await h.signIn(USER_A);
    const sharedId = randomUUID();
    const foreign = cloudSeedRow(USER_B, {
      id: sharedId,
      workout_name: "B Owned Ride",
      distance_m: 1234,
      updated_at: "2026-12-15T00:00:00.000Z",
    });
    h.cloud.rows.set(sharedId, foreign);
    h.store.recordActivity(summary({ id: sharedId, workoutName: "A Attempt", distanceM: 9999 }), {
      userId: USER_A,
    });

    await h.service.syncNow();
    expect(h.cloud.upsertCalls).toHaveLength(1);
    // RLS rejected the conflict: B's cloud row is untouched.
    expect(h.cloud.rows.get(sharedId)).toMatchObject({
      user_id: USER_B,
      workout_name: "B Owned Ride",
      distance_m: 1234,
      updated_at: "2026-12-15T00:00:00.000Z",
    });
    // A's local row is marked failed (not synced), queue keeps a short tag only.
    const localRow = h.store.getActivity(sharedId, { userId: USER_A });
    expect(localRow).toMatchObject({
      userId: USER_A,
      uploadState: "failed",
      distanceM: 9999,
    });
    const queue = h.store.listSyncQueue().find((q) => q.entityId === sharedId);
    expect(queue).toMatchObject({ attempts: 1, nextAttemptAt: null, lastError: "forbidden" });
    expect(h.store.listSyncQueue()).toHaveLength(1);
    // Download merge must not clobber A's failed local row with B's cloud row.
    expect(h.store.getActivity(sharedId, { userId: USER_B })).toBeNull();
    expect(h.lastStatus()).toMatchObject({
      state: "error",
      failedCount: 1,
      pendingCount: 0,
      lastError: "Some rides couldn't be uploaded.",
    });
    // Automatic passes do not retry it or create new upload attempts.
    h.advance(120_000);
    const listsBefore = h.cloud.listCalls.length;
    h.service.notifyWindowFocus();
    await waitFor(() => h.cloud.listCalls.length > listsBefore);
    await waitFor(() => h.lastStatus().state === "error");
    expect(h.cloud.upsertCalls).toHaveLength(1);
    expect(h.cloud.rows.get(sharedId)?.user_id).toBe(USER_B);
  });

  it("automatically retries a transient failure when backoff elapses (no busy polling)", async () => {
    const h = createHarness({
      maxAttempts: 3,
      backoffBaseMs: 30,
      backoffMaxMs: 30,
      pollIntervalMs: 0,
      minRetryDelayMs: 10,
    });
    await h.signIn(USER_A);
    h.cloud.setUpsertError({ status: 429, message: "slow down" });
    const ride = h.store.recordActivity(summary(), { userId: USER_A }).activity;
    h.service.notifyLocalActivityRecorded();
    await waitFor(() => h.cloud.upsertCalls.length === 1);
    await waitFor(() => h.lastStatus().state === "offline");
    expect(h.store.listSyncQueue()[0]).toMatchObject({ attempts: 1, lastError: "rate_limited" });

    h.cloud.setUpsertError(null);
    // Move the injected wall clock past the 30ms backoff: the retry timer (30ms
    // real time, min 10ms) fires on its own; no further trigger is needed.
    h.advance(30);
    await waitFor(() => h.cloud.upsertCalls.length === 2, 2000);
    await waitFor(() => h.lastStatus().state === "synced", 2000);
    expect(h.store.getActivity(ride.id)?.uploadState).toBe("synced");
    expect(h.store.listSyncQueue()).toEqual([]);
    // No pending work -> only the disabled poll timer remains (pollIntervalMs 0).
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(h.cloud.upsertCalls).toHaveLength(2);
    expect(h.cloud.listCalls.length).toBeLessThanOrEqual(3);
  });

  it("stops timers and network activity on sign-out and does not automatically upload while signed out", async () => {
    const h = createHarness({
      backoffBaseMs: 20,
      backoffMaxMs: 20,
      pollIntervalMs: 20,
      minRetryDelayMs: 10,
    });
    await h.signIn(USER_A);
    h.cloud.setUpsertError({ status: 503 });
    h.store.recordActivity(summary(), { userId: USER_A });
    h.service.notifyLocalActivityRecorded();
    await waitFor(() => h.cloud.upsertCalls.length === 1);
    await waitFor(() => h.lastStatus().state === "offline");
    h.signOut();
    const upsertsAtSignOut = h.cloud.upsertCalls.length;
    const listsAtSignOut = h.cloud.listCalls.length;
    expect(h.lastStatus()).toMatchObject({ signedIn: false, state: "idle", lastSyncedAt: null });

    // Record a guest ride while signed out; nothing should hit the network.
    h.store.recordActivity(summary());
    await new Promise((resolve) => setTimeout(resolve, 120));
    expect(h.cloud.upsertCalls).toHaveLength(upsertsAtSignOut);
    expect(h.cloud.listCalls).toHaveLength(listsAtSignOut);
    expect(h.lastStatus()).toMatchObject({ signedIn: false, state: "idle", pendingCount: 1 });
  });
});

describe("sync service: download, merge and pagination", () => {
  it("downloads all pages of the rider's own cloud history and merges idempotently (second device)", async () => {
    const h = createHarness({ pageSize: 2 });
    for (let i = 0; i < 5; i++) {
      const row = cloudSeedRow(USER_A, {
        started_at: `2026-12-0${i + 1}T09:00:00.000Z`,
        workout_name: `Cloud Ride ${i + 1}`,
        distance_m: 5000 + i * 1000,
      });
      h.cloud.rows.set(String(row.id), row);
    }
    // Another rider's row lives in the same cloud table; it must never appear.
    const foreign = cloudSeedRow(USER_B, { workout_name: "Not Yours" });
    h.cloud.rows.set(String(foreign.id), foreign);

    await h.signIn(USER_A);
    expect(h.cloud.listCalls.map((c) => ({ limit: c.limit, offset: c.offset }))).toEqual([
      { limit: 2, offset: 0 },
      { limit: 2, offset: 2 },
      { limit: 2, offset: 4 },
    ]);
    expect(h.cloud.listCalls.every((c) => c.userId === USER_A)).toBe(true);
    const visible = h.store.listActivities({ limit: 50 }, { userId: USER_A });
    expect(visible).toHaveLength(5);
    expect(visible.every((ride) => ride.origin === "cloud" && ride.uploadState === "synced")).toBe(true);
    expect(visible.map((ride) => ride.workoutName)).toContain("Cloud Ride 1");
    expect(visible.map((ride) => ride.workoutName)).not.toContain("Not Yours");
    expect(h.store.listActivities({ limit: 50 }, { userId: USER_B })).toEqual([]);
    expect(h.store.listActivities({ limit: 50 }, { userId: null })).toEqual([]);
    expect(h.store.listSyncQueue()).toEqual([]);
    expect(h.store.activityStats({ userId: USER_A }).activityCount).toBe(5);
    expect(h.lastStatus()).toMatchObject({ state: "synced", pendingCount: 0, failedCount: 0 });
    expect(h.lastStatus().lastSyncedAt).toBe("2026-12-20T12:00:00.000Z");

    // Idempotent repeat: same pages, still 5 local rows, nothing new/download-looped.
    const downloadsBefore = h.cloud.listCalls.length;
    await h.service.syncNow();
    expect(h.cloud.listCalls.length).toBe(downloadsBefore + 3);
    expect(h.store.countActivities({ userId: USER_A })).toBe(5);
    expect(h.store.listSyncQueue()).toEqual([]);

    // "Second device": a brand-new empty local DB signs in to the same cloud.
    const second = createHarness({ cloud: h.cloud, pageSize: 200, startMs: T0 + 60_000 });
    await second.signIn(USER_A);
    const secondVisible = second.store.listActivities({ limit: 50 }, { userId: USER_A });
    expect(secondVisible).toHaveLength(5);
    expect(secondVisible.map((ride) => ride.workoutName).sort()).toEqual([
      "Cloud Ride 1",
      "Cloud Ride 2",
      "Cloud Ride 3",
      "Cloud Ride 4",
      "Cloud Ride 5",
    ]);
    expect(second.store.listActivities({ limit: 50 }, { userId: USER_B })).toEqual([]);
    expect(second.lastStatus()).toMatchObject({ state: "synced", pendingCount: 0 });
  });

  it("merges cloud-only rides with missing metrics/speeds and never clobbers local pending/local-only/deleted rows", async () => {
    const h = createHarness({ maxAttempts: 3, backoffBaseMs: 10_000 });
    await h.signIn(USER_A);

    // Local rows in every merge-relevant state.
    const pending = h.store.recordActivity(
      summary({ startedAt: "2026-12-10T09:00:00.000Z", distanceM: 5000 }),
      { userId: USER_A },
    ).activity;
    const synced = h.store.recordActivity(
      summary({ startedAt: "2026-12-11T09:00:00.000Z", distanceM: 6000 }),
      { userId: USER_A },
    ).activity;
    h.store.completeActivityUpload(
      USER_A,
      synced.id,
      synced.updatedAt,
      "2026-12-11T10:00:00.000Z",
      "2026-12-11T10:00:00.000Z",
    );
    const localOnly = h.store.recordActivity(
      summary({ startedAt: "2026-12-12T09:00:00.000Z", distanceM: 7000 }),
      { userId: USER_A, uploadState: "local" },
    ).activity;
    const deleted = h.store.recordActivity(
      summary({ startedAt: "2026-12-13T09:00:00.000Z", distanceM: 8000 }),
      { userId: USER_A },
    ).activity;

    // Simulate the local tombstone + a synced state for the deleted row via raw SQL.
    const rawPath = path.join(h.dir, "caferide.db");
    const raw = openSqliteDatabase(rawPath);
    raw.prepare("UPDATE activities SET upload_state = 'synced', deleted_at = ? WHERE id = ?").run(
      "2026-12-14T00:00:00.000Z",
      deleted.id,
    );
    raw.prepare("DELETE FROM sync_queue WHERE entity_id = ?").run(deleted.id);
    raw.close();

    // Cloud rows: one new (missing metrics), and newer copies for every local row.
    const cloudOnly = cloudSeedRow(USER_A, {
      id: randomUUID(),
      started_at: "2026-12-01T09:00:00.000Z",
      distance_m: 21000.25,
      elevation_gain_m: 420,
      avg_power_w: null,
      max_power_w: null,
      avg_hr_bpm: null,
      max_hr_bpm: null,
      avg_cadence_rpm: null,
      max_cadence_rpm: null,
      calories: null,
      tss_load: null,
      route_id: "brew-bay",
      route_name: "Brew Bay",
      workout_id: null,
      workout_name: null,
      summary_json: { kind: "free-ride", completed: true, avgSpeedMps: 7.5, maxSpeedMps: 11.25 },
      updated_at: "2026-12-01T09:45:00.000Z",
    });
    const cloudPending = cloudSeedRow(USER_A, {
      id: pending.id,
      started_at: "2026-12-10T09:00:00.000Z",
      distance_m: 999,
      updated_at: "2026-12-15T00:00:00.000Z",
    });
    const cloudSynced = cloudSeedRow(USER_A, {
      id: synced.id,
      started_at: "2026-12-11T09:00:00.000Z",
      distance_m: 7777.5,
      workout_name: "Updated On Other Device",
      avg_hr_bpm: null,
      updated_at: "2026-12-15T00:00:00.000Z",
    });
    const cloudLocalOnly = cloudSeedRow(USER_A, {
      id: localOnly.id,
      distance_m: 888,
      updated_at: "2026-12-15T00:00:00.000Z",
    });
    const cloudDeleted = cloudSeedRow(USER_A, {
      id: deleted.id,
      distance_m: 1234,
      updated_at: "2026-12-15T00:00:00.000Z",
    });
    for (const row of [cloudOnly, cloudPending, cloudSynced, cloudLocalOnly, cloudDeleted]) {
      h.cloud.rows.set(String(row.id), row);
    }

    // Only the pending ride's upload fails transiently so it stays dirty while
    // the download + merge still runs.
    h.cloud.setUpsertError((row) => (row.id === pending.id ? { status: 503 } : null));
    await h.service.syncNow();

    // Cloud-only ride inserted as a synced cloud copy, missing metrics stay null.
    const inserted = h.store.getActivity(String(cloudOnly.id), { userId: USER_A });
    expect(inserted).toMatchObject({
      userId: USER_A,
      uploadState: "synced",
      origin: "cloud",
      workoutId: null,
      workoutName: null,
      routeId: "brew-bay",
      routeName: "Brew Bay",
      distanceM: 21000.25,
      elevationGainM: 420,
      avgPowerW: null,
      maxPowerW: null,
      avgHrBpm: null,
      maxHrBpm: null,
      avgCadenceRpm: null,
      maxCadenceRpm: null,
      calories: null,
      tssLoad: null,
      avgSpeedMps: 7.5,
      maxSpeedMps: 11.25,
      summary: { kind: "free-ride", completed: true },
      cloudUpdatedAt: "2026-12-01T09:45:00.000Z",
      syncedAt: "2026-12-20T12:00:00.000Z",
    });

    // Pending local ride was NOT clobbered by the older/different cloud copy.
    expect(h.store.getActivity(pending.id)).toMatchObject({
      distanceM: 5000,
      uploadState: "pending",
    });
    expect(h.store.listSyncQueue().find((q) => q.entityId === pending.id)).toMatchObject({
      attempts: 1,
      lastError: "server_error",
    });

    // Synced local ride was updated because the cloud revision is newer.
    expect(h.store.getActivity(synced.id)).toMatchObject({
      distanceM: 7777.5,
      workoutName: "Updated On Other Device",
      avgHrBpm: null,
      uploadState: "synced",
      origin: "local",
      cloudUpdatedAt: "2026-12-15T00:00:00.000Z",
      syncedAt: "2026-12-20T12:00:00.000Z",
    });

    // Local-only and tombstoned rows are untouched.
    expect(h.store.getActivity(localOnly.id)).toMatchObject({
      distanceM: 7000,
      uploadState: "local",
      origin: "local",
    });
    expect(h.store.getActivity(deleted.id)).toBeNull();
    expect(h.lastStatus()).toMatchObject({ state: "offline", pendingCount: 1, failedCount: 0 });

    // Recovery: clear the failure and wait out the backoff; the pending ride
    // uploads its own local data (and is not overwritten by the cloud copy).
    h.cloud.setUpsertError(null);
    h.advance(10_000);
    await h.service.syncNow();
    expect(h.store.getActivity(pending.id)).toMatchObject({
      distanceM: 5000,
      uploadState: "synced",
      origin: "local",
      cloudUpdatedAt: new Date(T0 + 10_000).toISOString(),
    });
    expect(h.cloud.rows.get(pending.id)?.distance_m).toBe(5000);
    expect(h.store.listSyncQueue()).toEqual([]);
    expect(h.lastStatus()).toMatchObject({ state: "synced", pendingCount: 0, failedCount: 0 });
  });

  it("skips unreadable or foreign rows and handles download failures without losing uploads", async () => {
    const h = createHarness({ pageSize: 50 });
    await h.signIn(USER_A);
    const ride = h.store.recordActivity(summary(), { userId: USER_A }).activity;

    // Transient download failure: upload still succeeds, status reports offline.
    h.cloud.setListError(new TypeError("Failed to fetch"));
    await h.service.syncNow();
    expect(h.store.getActivity(ride.id)?.uploadState).toBe("synced");
    expect(h.cloud.rows.has(ride.id)).toBe(true);
    expect(h.lastStatus()).toMatchObject({
      state: "offline",
      pendingCount: 0,
      failedCount: 0,
      lastError: "Can't reach the cloud right now. We'll retry automatically.",
    });

    // Recovery + defensive row filtering: foreign and malformed rows are skipped.
    h.cloud.setListError(null);
    const good = cloudSeedRow(USER_A, { workout_name: "Good Row", updated_at: "2026-12-16T00:00:00.000Z" });
    const foreign = cloudSeedRow(USER_B, { id: randomUUID() });
    const malformed = cloudSeedRow(USER_A, { id: "not-a-uuid" });
    const badTime = { ...cloudSeedRow(USER_A), started_at: "yesterday" };
    h.cloud.setListOverride(() => [good, foreign, malformed, badTime]);
    await h.service.syncNow();
    h.cloud.setListOverride(null);
    const rows = h.store.listActivities({ limit: 50 }, { userId: USER_A });
    expect(rows.map((r) => r.id).sort()).toEqual([ride.id, String(good.id)].sort());
    expect(h.lastStatus()).toMatchObject({ state: "synced", pendingCount: 0, failedCount: 0 });

    // Permanent download failure (e.g. RLS/permission) surfaces as error but
    // uploads already completed remain synced.
    const permanent = createHarness();
    await permanent.signIn(USER_A);
    const ride2 = permanent.store.recordActivity(summary(), { userId: USER_A }).activity;
    permanent.cloud.setListError({ code: "42501", status: 403, message: "permission denied" });
    await permanent.service.syncNow();
    expect(permanent.store.getActivity(ride2.id)?.uploadState).toBe("synced");
    expect(permanent.lastStatus()).toMatchObject({
      state: "error",
      pendingCount: 0,
      failedCount: 0,
      lastError: "Couldn't sync with the cloud.",
    });
    expect(permanent.logs.join("\n")).not.toMatch(/permission denied/);
  });

  it("merges partial pages and recovers on the next sync when a later page fails", async () => {
    const h = createHarness({ pageSize: 2 });
    const cloudRows = [1, 2, 3].map((i) =>
      cloudSeedRow(USER_A, {
        started_at: `2026-12-0${i}T09:00:00.000Z`,
        updated_at: "2026-12-16T00:00:00.000Z",
      }),
    );
    for (const row of cloudRows) h.cloud.rows.set(String(row.id), row);
    // Fail only the second page (offset 2) once.
    let failedOnce = false;
    h.cloud.setListOverride((params) => {
      if (params.offset === 2 && !failedOnce) {
        failedOnce = true;
        h.cloud.setListError(new TypeError("Failed to fetch"));
        return [];
      }
      if (params.offset === 2) h.cloud.setListError(null);
      return null;
    });
    await h.signIn(USER_A);
    // Page 1 merged (2 rows), page 2 failed -> offline with partial data kept.
    expect(h.store.countActivities({ userId: USER_A })).toBe(2);
    expect(h.lastStatus()).toMatchObject({ state: "offline", pendingCount: 0, failedCount: 0 });
    h.cloud.setListOverride(null);
    h.cloud.setListError(null);
    await h.service.syncNow();
    expect(h.store.countActivities({ userId: USER_A })).toBe(3);
    expect(h.lastStatus()).toMatchObject({ state: "synced", pendingCount: 0, failedCount: 0 });
  });
});

describe("sync service: account privacy, races and in-flight guards", () => {
  it("scopes uploads/downloads per account across sign-out and account switch", async () => {
    const h = createHarness();
    // Cloud pre-existing data for both riders.
    const aCloud = cloudSeedRow(USER_A, { workout_name: "A Cloud Ride", started_at: "2026-12-01T09:00:00.000Z" });
    const bCloud = cloudSeedRow(USER_B, { workout_name: "B Cloud Ride", started_at: "2026-12-02T09:00:00.000Z" });
    h.cloud.rows.set(String(aCloud.id), aCloud);
    h.cloud.rows.set(String(bCloud.id), bCloud);

    // A signs in, records a ride and syncs it.
    await h.signIn(USER_A);
    const aRide = h.store.recordActivity(summary({ workoutName: "A Local Ride" }), { userId: USER_A }).activity;
    h.service.notifyLocalActivityRecorded();
    await h.service.syncNow();
    expect(h.cloud.rows.get(aRide.id)?.user_id).toBe(USER_A);
    expect(h.store.listActivities({ limit: 50 }, { userId: USER_A }).map((r) => r.workoutName).sort()).toEqual(
      ["A Cloud Ride", "A Local Ride"].sort(),
    );

    // A signs out: local recordings stay visible, A's cloud cache does not.
    h.signOut();
    expect(h.lastStatus()).toMatchObject({ signedIn: false, state: "idle", lastSyncedAt: null });
    expect(
      h.store.listActivities({ limit: 50 }, { userId: null }).map((r) => r.workoutName).sort(),
    ).toEqual(["A Local Ride"]);
    expect(h.store.getActivity(String(aCloud.id), { userId: null })).toBeNull();
    expect(h.store.activityStats({ userId: null }).activityCount).toBe(1);

    // Guest ride recorded while signed out waits; nothing uploads.
    const guest = h.store.recordActivity(summary({ workoutName: "Guest Ride" })).activity;
    const upsertsBeforeSwitch = h.cloud.upsertCalls.length;
    await h.service.syncNow();
    expect(h.cloud.upsertCalls).toHaveLength(upsertsBeforeSwitch);
    expect(h.store.getActivity(guest.id)?.userId).toBeNull();

    // B signs in: claims the guest ride, uploads only it, sees only B's rides.
    await h.signIn(USER_B);
    const bUpserts = h.cloud.upsertCalls.slice(upsertsBeforeSwitch);
    expect(bUpserts.map((call) => call[0]?.id)).toEqual([guest.id]);
    expect(bUpserts.every((call) => call[0]?.user_id === USER_B)).toBe(true);
    expect(h.cloud.rows.get(guest.id)?.user_id).toBe(USER_B);
    expect(h.cloud.rows.get(aRide.id)?.user_id).toBe(USER_A);
    // A's local pending? None. A's local/cloud rows are hidden from B.
    expect(h.store.listActivities({ limit: 50 }, { userId: USER_B }).map((r) => r.id).sort()).toEqual(
      [guest.id, String(bCloud.id)].sort(),
    );
    expect(h.store.getActivity(aRide.id, { userId: USER_B })).toBeNull();
    expect(h.store.getActivity(String(aCloud.id), { userId: USER_B })).toBeNull();
    expect(h.store.activityStats({ userId: USER_B }).activityCount).toBe(2);

    // A signs back in: sees A's rides again, never B's uploaded guest ride.
    await h.signIn(USER_A);
    expect(h.store.listActivities({ limit: 50 }, { userId: USER_A }).map((r) => r.id).sort()).toEqual(
      [aRide.id, String(aCloud.id)].sort(),
    );
    expect(h.store.getActivity(guest.id, { userId: USER_A })).toBeNull();
    // Local A ride was already synced; nothing re-uploaded for A.
    const aUpserts = h.cloud.upsertCalls.filter((call) => call[0]?.user_id === USER_A);
    expect(aUpserts.map((call) => call[0]?.id)).toEqual([aRide.id]);
  });

  it("prevents an in-flight upload from a previous account from writing local state after a switch", async () => {
    const h = createHarness();
    await h.signIn(USER_A);
    const gate = deferred();
    h.cloud.setUpsertGate(() => gate.promise);
    const rideA = h.store.recordActivity(summary({ workoutName: "Slow A Ride" }), { userId: USER_A }).activity;
    const uploadStarted = deferred();
    h.cloud.setOnUpsertStart(() => uploadStarted.resolve());
    h.service.notifyLocalActivityRecorded();
    await uploadStarted.promise;
    expect(h.cloud.upsertCalls).toHaveLength(1);

    // Switch directly to B while A's upload waits on the network.
    h.service.applyAuthState({ configured: true, status: "signed_in", userId: USER_B });
    // B's own pass must finish without touching A's ride.
    await h.service.syncNow();
    expect(h.cloud.upsertCalls).toHaveLength(1);
    expect(h.store.getActivity(rideA.id)).toMatchObject({
      userId: USER_A,
      uploadState: "pending",
    });

    // Now let A's stale request resolve. It must not mark A's ride synced or
    // clear its queue entry, and must not disturb B's status.
    gate.resolve();
    await waitFor(() => h.cloud.upsertCalls.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(h.store.getActivity(rideA.id)).toMatchObject({
      userId: USER_A,
      uploadState: "pending",
    });
    expect(h.store.listSyncQueue().map((q) => q.entityId)).toContain(rideA.id);
    expect(h.lastStatus()).toMatchObject({ signedIn: true, state: "synced", pendingCount: 0 });
    expect(h.store.listActivities({ limit: 50 }, { userId: USER_B })).toEqual([]);
  });

  it("coalesces overlapping sync triggers and re-uploads when a ride changes mid-upload", async () => {
    const h = createHarness({ maxAttempts: 3 });
    await h.signIn(USER_A);
    const gate = deferred();
    h.cloud.setUpsertGate(() => gate.promise);
    const uploadStarted = deferred();
    h.cloud.setOnUpsertStart(() => uploadStarted.resolve());

    const ride = h.store.recordActivity(summary({ distanceM: 1000 }), { userId: USER_A }).activity;
    h.service.notifyLocalActivityRecorded();
    await uploadStarted.promise;
    // Overlapping triggers while the first pass is in flight do not start a second upload.
    const p1 = h.service.syncNow();
    const p2 = h.service.syncNow();
    expect(h.cloud.getMaxConcurrentUpserts()).toBe(1);

    // The ride is extended (re-recorded) while its first upload is in flight.
    h.advance(1000);
    h.store.recordActivity(summary({ id: ride.id, distanceM: 2500 }), { userId: USER_A });
    h.service.notifyLocalActivityRecorded();
    gate.resolve();
    await Promise.all([p1, p2]);
    await h.service.syncNow();

    expect(h.cloud.getMaxConcurrentUpserts()).toBe(1);
    expect(h.cloud.upsertCalls).toHaveLength(2);
    expect(h.cloud.upsertCalls[0]?.[0]?.distance_m).toBe(1000);
    expect(h.cloud.upsertCalls[1]?.[0]?.distance_m).toBe(2500);
    expect(h.cloud.rows.get(ride.id)?.distance_m).toBe(2500);
    const stored = h.store.getActivity(ride.id);
    expect(stored).toMatchObject({ uploadState: "synced", distanceM: 2500 });
    expect(h.store.listSyncQueue()).toEqual([]);
    expect(h.lastStatus()).toMatchObject({ state: "synced", pendingCount: 0 });
    h.cloud.setUpsertGate(null);
    h.cloud.setOnUpsertStart(null);
  });

  it("throttles focus sync and ignores triggers when disposed", async () => {
    const h = createHarness({ focusThrottleMs: 1000 });
    await h.signIn(USER_A);
    expect(h.cloud.listCalls).toHaveLength(1);
    h.advance(500);
    h.service.notifyWindowFocus();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(h.cloud.listCalls).toHaveLength(1);
    h.advance(600);
    h.service.notifyWindowFocus();
    await waitFor(() => h.cloud.listCalls.length === 2);
    await waitFor(() => h.lastStatus().state === "synced");
    await h.service.syncNow();
    h.service.dispose();
    const calls = h.cloud.listCalls.length;
    h.service.notifyWindowFocus();
    h.service.notifyLocalActivityRecorded();
    await h.service.syncNow();
    expect(h.cloud.listCalls).toHaveLength(calls);
  });
});
