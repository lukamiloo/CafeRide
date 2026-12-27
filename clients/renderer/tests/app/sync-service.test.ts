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
import type {
  CloudActivityUpsertRow,
  CloudGearUpsertRow,
  CloudProfileUpdateRow,
} from "../../../desktop/electron/sync-mapping";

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
  // ---- Fake cloud gear table (owner-only RLS + one default + FK SET NULL) ----
  const callOrder: string[] = [];
  const gearRows = new Map<string, Record<string, unknown>>();
  const gearUpsertCalls: CloudGearUpsertRow[][] = [];
  const gearDefaultCalls: string[] = [];
  const gearDeleteCalls: Array<{ gearId: string; userId: string }> = [];
  const gearListCalls: Array<{ userId: string; limit: number; offset: number }> = [];
  const gearMileageCalls: Array<{ gearId: string; userId: string; mileageM: number }> = [];
  let gearUpsertError: unknown = null;
  let gearRpcError: unknown = null;
  let gearDeleteError: unknown = null;
  let gearListError: unknown = null;
  let gearMileageError: unknown = null;
  // ---- Fake cloud profiles table (owner select/update via RLS) ----
  const profileRows = new Map<string, Record<string, unknown>>();
  const profileUpdateCalls: Array<{ userId: string; row: CloudProfileUpdateRow }> = [];
  const profileGetCalls: string[] = [];
  let profileUpdateError: unknown = null;
  let profileGetError: unknown = null;

  const client: SyncCloudClient = {
    async upsertActivities(toUpsert): Promise<SyncUpsertResponse> {
      callOrder.push("activity.upsert");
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
    async upsertGear(toUpsert): Promise<SyncUpsertResponse> {
      callOrder.push("gear.upsert");
      gearUpsertCalls.push(toUpsert);
      const error =
        typeof gearUpsertError === "function"
          ? (gearUpsertError as (row: CloudGearUpsertRow) => unknown)(toUpsert[0])
          : gearUpsertError;
      if (error) return { data: null, error };
      const data: Array<{ id: string; updated_at: string }> = [];
      const nowIso = new Date(options.clock()).toISOString();
      for (const row of toUpsert) {
        const existing = gearRows.get(row.id);
        if (existing && existing.user_id !== row.user_id) {
          return { data: null, error: { code: "42501", status: 403, message: "rls" } };
        }
        // Cloud rule: one default per user; rows arrive with is_default=false.
        if (row.is_default === true) {
          for (const other of gearRows.values()) {
            if (other.user_id === row.user_id && other.id !== row.id) other.is_default = false;
          }
        }
        gearRows.set(row.id, {
          ...row,
          created_at: existing?.created_at ?? nowIso,
          updated_at: nowIso,
        });
        data.push({ id: row.id, updated_at: nowIso });
      }
      return { data, error: null };
    },
    async setDefaultGear(gearId): Promise<{ data?: unknown; error: unknown | null }> {
      callOrder.push("gear.default");
      gearDefaultCalls.push(gearId);
      if (gearRpcError) return { data: null, error: gearRpcError };
      const row = gearRows.get(gearId);
      if (!row) return { data: null, error: { code: "P0001", status: 400, message: "Gear not found" } };
      if (row.retired_at !== null) {
        return { data: null, error: { code: "22023", status: 400, message: "Retired gear cannot be the default" } };
      }
      const nowIso = new Date(options.clock()).toISOString();
      for (const other of gearRows.values()) {
        if (other.user_id === row.user_id && other.is_default === true && other.id !== gearId) {
          other.is_default = false;
          other.updated_at = nowIso;
        }
      }
      row.is_default = true;
      row.updated_at = nowIso;
      return { data: { ...row }, error: null };
    },
    async deleteGear(gearId, userId): Promise<{ error: unknown | null }> {
      callOrder.push("gear.delete");
      gearDeleteCalls.push({ gearId, userId });
      if (gearDeleteError) return { error: gearDeleteError };
      const row = gearRows.get(gearId);
      if (row && row.user_id === userId) {
        gearRows.delete(gearId);
        const nowIso = new Date(options.clock()).toISOString();
        // FK activities.gear_id ON DELETE SET NULL (+ updated_at trigger).
        for (const activity of rows.values()) {
          if (activity.user_id === userId && activity.gear_id === gearId) {
            activity.gear_id = null;
            activity.updated_at = nowIso;
          }
        }
      }
      return { error: null };
    },
    async listGearPage(params): Promise<SyncListResponse> {
      callOrder.push("gear.list");
      gearListCalls.push(params);
      if (gearListError) return { data: null, error: gearListError };
      const all = [...gearRows.values()].filter((row) => row.user_id === params.userId);
      all.sort((a, b) => {
        const created = String(a.created_at).localeCompare(String(b.created_at));
        if (created !== 0) return created;
        return String(a.id).localeCompare(String(b.id));
      });
      return { data: all.slice(params.offset, params.offset + params.limit), error: null };
    },
    async updateGearMileage({ gearId, userId, mileageM }): Promise<SyncUpsertResponse> {
      callOrder.push("gear.mileage");
      gearMileageCalls.push({ gearId, userId, mileageM });
      if (gearMileageError) return { data: null, error: gearMileageError };
      const row = gearRows.get(gearId);
      if (!row || row.user_id !== userId) return { data: [], error: null };
      const nowIso = new Date(options.clock()).toISOString();
      row.mileage_m = mileageM;
      row.updated_at = nowIso;
      return { data: [{ id: gearId, updated_at: nowIso }], error: null };
    },
    async updateProfile(userId, row): Promise<SyncUpsertResponse> {
      callOrder.push("profile.update");
      profileUpdateCalls.push({ userId, row });
      if (profileUpdateError) return { data: null, error: profileUpdateError };
      const existing = profileRows.get(userId);
      if (!existing || existing.id !== userId) return { data: [], error: null };
      const nowIso = new Date(options.clock()).toISOString();
      const patch: Record<string, unknown> = { ...row };
      // Schema defaults: handle stays unchanged when omitted from the patch.
      if (patch.handle === undefined) delete patch.handle;
      Object.assign(existing, patch, { updated_at: nowIso });
      return { data: [{ id: userId, updated_at: nowIso }], error: null };
    },
    async getProfile(userId): Promise<{ data?: unknown; error: unknown | null }> {
      callOrder.push("profile.get");
      profileGetCalls.push(userId);
      if (profileGetError) return { data: null, error: profileGetError };
      const existing = profileRows.get(userId);
      return { data: existing ? { ...existing } : null, error: null };
    },
    async listActivitiesPage(params): Promise<SyncListResponse> {
      callOrder.push("activity.list");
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
    callOrder,
    gearRows,
    gearUpsertCalls,
    gearDefaultCalls,
    gearDeleteCalls,
    gearListCalls,
    gearMileageCalls,
    profileRows,
    profileUpdateCalls,
    profileGetCalls,
    client,
    setProfileUpdateError(error: unknown) {
      profileUpdateError = error;
    },
    setProfileGetError(error: unknown) {
      profileGetError = error;
    },
    setGearUpsertError(error: unknown) {
      gearUpsertError = error;
    },
    setGearRpcError(error: unknown) {
      gearRpcError = error;
    },
    setGearDeleteError(error: unknown) {
      gearDeleteError = error;
    },
    setGearListError(error: unknown) {
      gearListError = error;
    },
    setGearMileageError(error: unknown) {
      gearMileageError = error;
    },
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
  onProfileUploaded?: () => void;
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
  const profileUploadedCalls: number[] = [];
  let clientAvailable = true;
  const service = new SyncService({
    store,
    getClient: () => (clientAvailable ? cloud.client : null),
    now: clock,
    log: (message) => logs.push(message),
    onStatusChange: (status) => statuses.push({ ...status }),
    onProfileUploaded: () => {
      profileUploadedCalls.push(1);
      options.onProfileUploaded?.();
    },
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
    profileUploadedCalls,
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
    expect(uploaded.gear_id).toBeNull();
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
      pendingGearCount: 0,
      failedGearCount: 0,
      pendingProfileCount: 0,
      failedProfileCount: 0,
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

// ---------------------------------------------------------------------------
// Step 6: gear sync (gear before rides, defaults via RPC, deletes, mileage)
// ---------------------------------------------------------------------------

function gearSeed(
  name = "Gravel Bike",
  overrides: Partial<{
    id: string;
    kind: "bike" | "shoes" | "trainer" | "other";
    brand: string | null;
    model: string | null;
    color: string | null;
    isDefault: boolean;
  }> = {},
) {
  return {
    id: overrides.id ?? randomUUID(),
    name,
    kind: overrides.kind ?? "bike",
    brand: overrides.brand ?? "Canyon",
    model: overrides.model ?? "Grail",
    color: overrides.color ?? "#4fd1c5",
    isDefault: overrides.isDefault ?? false,
  };
}

function cloudGearSeedRow(
  userId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: randomUUID(),
    user_id: userId,
    name: "Cloud Bike",
    kind: "bike",
    brand: "Trek",
    model: "Domane",
    color: "#8fb6ff",
    is_default: false,
    retired_at: null,
    mileage_m: 0,
    appearance: {},
    created_at: "2026-12-05T09:00:00.000Z",
    updated_at: "2026-12-05T09:40:00.000Z",
    ...overrides,
  };
}

describe("sync service: gear upload, default RPC and ride linking", () => {
  it("uploads gear before rides, sets the default via RPC, links rides and pushes mileage", async () => {
    const h = createHarness();
    await h.signIn(USER_A);
    h.cloud.callOrder.length = 0;

    const bike = h.store.saveGear(gearSeed("Gravel Bike", { isDefault: true }), { userId: USER_A });
    const ride = h.store.recordActivity(summary({ gearId: bike.id, distanceM: 10000 }), {
      userId: USER_A,
    }).activity;
    h.service.notifyLocalGearChanged();
    await h.service.syncNow();

    // Gear upsert (non-default) -> RPC default -> gear download -> ride upload
    // with gear_id -> mileage snapshot -> ride download.
    expect(h.cloud.callOrder.indexOf("gear.upsert")).toBeGreaterThanOrEqual(0);
    expect(h.cloud.callOrder.indexOf("gear.upsert")).toBeLessThan(
      h.cloud.callOrder.indexOf("gear.default"),
    );
    expect(h.cloud.callOrder.indexOf("gear.default")).toBeLessThan(
      h.cloud.callOrder.indexOf("gear.list"),
    );
    expect(h.cloud.callOrder.indexOf("gear.list")).toBeLessThan(
      h.cloud.callOrder.indexOf("activity.upsert"),
    );
    expect(h.cloud.callOrder.indexOf("activity.upsert")).toBeLessThan(
      h.cloud.callOrder.indexOf("gear.mileage"),
    );
    expect(h.cloud.callOrder.indexOf("gear.mileage")).toBeLessThan(
      h.cloud.callOrder.indexOf("activity.list"),
    );

    expect(h.cloud.gearUpsertCalls).toHaveLength(1);
    expect(h.cloud.gearUpsertCalls[0]?.[0]).toMatchObject({
      id: bike.id,
      user_id: USER_A,
      name: "Gravel Bike",
      kind: "bike",
      brand: "Canyon",
      model: "Grail",
      color: "#4fd1c5",
      is_default: false,
      retired_at: null,
      mileage_m: 10000,
    });
    expect(h.cloud.gearDefaultCalls).toEqual([bike.id]);
    expect(h.cloud.gearRows.get(bike.id)).toMatchObject({
      user_id: USER_A,
      is_default: true,
      name: "Gravel Bike",
    });

    expect(h.cloud.upsertCalls).toHaveLength(1);
    expect(h.cloud.upsertCalls[0]?.[0]).toMatchObject({ id: ride.id, gear_id: bike.id });
    expect(h.cloud.rows.get(ride.id)).toMatchObject({ gear_id: bike.id });

    expect(h.cloud.gearMileageCalls).toEqual([{ gearId: bike.id, userId: USER_A, mileageM: 10000 }]);
    expect(h.cloud.gearRows.get(bike.id)?.mileage_m).toBe(10000);

    const localGear = h.store.getGear(bike.id, { userId: USER_A });
    expect(localGear).toMatchObject({
      uploadState: "synced",
      origin: "local",
      isDefault: true,
      cloudUpdatedAt: "2026-12-20T12:00:00.000Z",
      syncedAt: "2026-12-20T12:00:00.000Z",
      totalMileageM: 10000,
      rideCount: 1,
    });
    expect(h.store.getActivity(ride.id, { userId: USER_A })).toMatchObject({
      uploadState: "synced",
      gearId: bike.id,
    });
    expect(h.store.listSyncQueue()).toEqual([]);
    expect(h.lastStatus()).toMatchObject({
      state: "synced",
      pendingCount: 0,
      failedCount: 0,
      pendingGearCount: 0,
      failedGearCount: 0,
      lastError: null,
    });

    // A second pass is a no-op (gear already synced, ride linked, mileage equal).
    await h.service.syncNow();
    expect(h.cloud.gearUpsertCalls).toHaveLength(1);
    expect(h.cloud.gearDefaultCalls).toHaveLength(1);
    expect(h.cloud.upsertCalls).toHaveLength(1);
    expect(h.cloud.gearMileageCalls).toHaveLength(1);
  });

  it("switches the default via RPC when a different gear is made default and reconciles the old one", async () => {
    const h = createHarness();
    await h.signIn(USER_A);
    const first = h.store.saveGear(gearSeed("First Bike", { isDefault: true }), { userId: USER_A });
    await h.service.syncNow();
    const second = h.store.saveGear(gearSeed("Second Bike"), { userId: USER_A });
    await h.service.syncNow();
    expect(h.cloud.gearDefaultCalls).toEqual([first.id]);
    expect(h.cloud.gearRows.get(first.id)?.is_default).toBe(true);
    expect(h.cloud.gearRows.get(second.id)?.is_default).toBe(false);

    // Switch default locally: only the new default is left pending (the RPC
    // clears the old cloud default atomically).
    h.advance(5000);
    h.store.setDefaultGear(second.id, { userId: USER_A });
    expect(h.store.getGear(first.id, { userId: USER_A })).toMatchObject({
      isDefault: false,
      uploadState: "synced",
    });
    expect(h.store.getGear(second.id, { userId: USER_A })).toMatchObject({
      isDefault: true,
      uploadState: "pending",
    });
    await h.service.syncNow();
    expect(h.cloud.gearDefaultCalls).toEqual([first.id, second.id]);
    // The new default row is uploaded non-default first, then the RPC wins.
    const lastUpsert = h.cloud.gearUpsertCalls.at(-1)?.[0];
    expect(lastUpsert).toMatchObject({ id: second.id, is_default: false });
    expect(h.cloud.gearRows.get(second.id)).toMatchObject({ is_default: true });
    expect(h.cloud.gearRows.get(first.id)).toMatchObject({ is_default: false });
    expect(h.store.getGear(second.id, { userId: USER_A })).toMatchObject({
      isDefault: true,
      uploadState: "synced",
    });
    expect(h.store.getGear(first.id, { userId: USER_A })).toMatchObject({
      isDefault: false,
      uploadState: "synced",
    });
    expect(h.store.listSyncQueue()).toEqual([]);
  });

  it("keeps gear pending when set_default_gear fails and retries it on the next pass", async () => {
    const h = createHarness({ backoffBaseMs: 10_000, backoffMaxMs: 60_000 });
    await h.signIn(USER_A);
    h.cloud.setGearRpcError({ status: 503, message: "rpc unavailable" });
    const bike = h.store.saveGear(gearSeed("Bike", { isDefault: true }), { userId: USER_A });
    await h.service.syncNow();

    // Row exists in the cloud non-default; local stays pending with backoff.
    expect(h.cloud.gearUpsertCalls).toHaveLength(1);
    expect(h.cloud.gearRows.get(bike.id)).toMatchObject({ is_default: false });
    expect(h.store.getGear(bike.id, { userId: USER_A })).toMatchObject({
      uploadState: "pending",
      isDefault: true,
      cloudUpdatedAt: null,
    });
    expect(h.store.listSyncQueue().find((q) => q.entityId === bike.id)).toMatchObject({
      entityType: "gear",
      operation: "upsert",
      attempts: 1,
      lastError: "server_error",
    });
    expect(h.lastStatus()).toMatchObject({
      state: "offline",
      pendingGearCount: 1,
      failedGearCount: 0,
    });

    h.cloud.setGearRpcError(null);
    h.advance(10_000);
    await h.service.syncNow();
    expect(h.cloud.gearUpsertCalls).toHaveLength(2);
    // The first pass already attempted the RPC (and failed); this pass retries it.
    expect(h.cloud.gearDefaultCalls).toEqual([bike.id, bike.id]);
    expect(h.cloud.gearRows.get(bike.id)).toMatchObject({ is_default: true });
    expect(h.store.getGear(bike.id, { userId: USER_A })).toMatchObject({
      uploadState: "synced",
      isDefault: true,
    });
    expect(h.lastStatus().state).toBe("synced");
  });

  it("keeps the cloud gear link for a pending gear edit that already exists in the cloud", async () => {
    const h = createHarness({ backoffBaseMs: 10_000, backoffMaxMs: 60_000 });
    await h.signIn(USER_A);
    const bike = h.store.saveGear(gearSeed("Edited Gear", { isDefault: true }), { userId: USER_A });
    await h.service.syncNow();
    expect(h.store.getGear(bike.id, { userId: USER_A })).toMatchObject({
      uploadState: "synced",
      cloudUpdatedAt: expect.any(String),
    });

    // Edit locally (pending, already in cloud), then fail its upload while a
    // new ride linked to it uploads in the same pass.
    h.advance(1000);
    h.store.saveGear(
      { ...h.store.getGear(bike.id, { userId: USER_A })!, name: "Edited Gear v2" },
      { userId: USER_A },
    );
    h.cloud.setGearUpsertError({ status: 503, message: "unavailable" });
    const ride = h.store.recordActivity(summary({ gearId: bike.id, distanceM: 3000 }), {
      userId: USER_A,
    }).activity;
    await h.service.syncNow();
    expect(h.store.getGear(bike.id, { userId: USER_A })).toMatchObject({
      uploadState: "pending",
      cloudUpdatedAt: expect.any(String),
    });
    expect(h.cloud.upsertCalls.at(-1)?.[0]).toMatchObject({ id: ride.id, gear_id: bike.id });
    expect(h.cloud.rows.get(ride.id)).toMatchObject({ gear_id: bike.id });
    // The failed edit keeps its cloud revision; the ride link was not lost.
    expect(h.store.getActivity(ride.id, { userId: USER_A })).toMatchObject({
      uploadState: "synced",
      gearId: bike.id,
    });
  });

  it("backfills ride gear links when a gear upload fails first and succeeds on retry", async () => {
    const h = createHarness({ backoffBaseMs: 10_000, backoffMaxMs: 60_000 });
    await h.signIn(USER_A);
    h.cloud.setGearUpsertError({ status: 503, message: "unavailable" });
    const bike = h.store.saveGear(gearSeed("Late Gear", { isDefault: true }), { userId: USER_A });
    const ride = h.store.recordActivity(summary({ gearId: bike.id, distanceM: 12000 }), {
      userId: USER_A,
    }).activity;
    await h.service.syncNow();

    // Pass 1: gear failed -> ride uploads with gear_id null, mileage not pushed.
    expect(h.cloud.gearRows.size).toBe(0);
    expect(h.cloud.upsertCalls).toHaveLength(1);
    expect(h.cloud.upsertCalls[0]?.[0]).toMatchObject({ id: ride.id, gear_id: null });
    expect(h.cloud.rows.get(ride.id)).toMatchObject({ gear_id: null });
    expect(h.store.getActivity(ride.id, { userId: USER_A })).toMatchObject({
      uploadState: "synced",
      gearId: bike.id,
    });
    expect(h.store.getGear(bike.id, { userId: USER_A })).toMatchObject({
      uploadState: "pending",
      cloudUpdatedAt: null,
    });
    expect(h.cloud.gearMileageCalls).toHaveLength(0);
    expect(h.lastStatus()).toMatchObject({ state: "offline", pendingGearCount: 1 });

    // Pass 2: gear uploads -> linked synced ride is re-queued in the same pass
    // and re-uploaded with gear_id -> mileage snapshot follows.
    h.cloud.setGearUpsertError(null);
    h.advance(10_000);
    await h.service.syncNow();
    expect(h.cloud.gearUpsertCalls).toHaveLength(2);
    expect(h.cloud.gearDefaultCalls).toEqual([bike.id]);
    expect(h.cloud.gearRows.get(bike.id)).toMatchObject({ is_default: true });
    expect(h.cloud.upsertCalls).toHaveLength(2);
    expect(h.cloud.upsertCalls[1]?.[0]).toMatchObject({ id: ride.id, gear_id: bike.id });
    expect(h.cloud.rows.get(ride.id)).toMatchObject({ gear_id: bike.id });
    expect(h.cloud.gearMileageCalls).toEqual([{ gearId: bike.id, userId: USER_A, mileageM: 12000 }]);
    expect(h.store.getGear(bike.id, { userId: USER_A })).toMatchObject({
      uploadState: "synced",
      isDefault: true,
      totalMileageM: 12000,
      rideCount: 1,
    });
    expect(h.store.getActivity(ride.id, { userId: USER_A })).toMatchObject({
      uploadState: "synced",
      gearId: bike.id,
    });
    expect(h.lastStatus().state).toBe("synced");
    expect(h.store.listSyncQueue()).toEqual([]);
  });

  it("claims guest gear on sign-in and uploads it before the guest rides linked to it", async () => {
    const h = createHarness();
    h.service.applyAuthState({ configured: true, status: "signed_out", userId: null });
    const guestBike = h.store.saveGear(gearSeed("Guest Bike", { isDefault: true }), { userId: null });
    const guestRide = h.store.recordActivity(summary({ gearId: guestBike.id }), {}).activity;
    await h.service.syncNow();
    expect(h.cloud.gearUpsertCalls).toHaveLength(0);
    expect(h.cloud.upsertCalls).toHaveLength(0);
    expect(h.lastStatus()).toMatchObject({
      signedIn: false,
      state: "idle",
      pendingCount: 1,
      pendingGearCount: 1,
    });

    h.cloud.callOrder.length = 0;
    await h.signIn(USER_A);
    expect(h.store.getGear(guestBike.id, { userId: USER_A })).toMatchObject({
      userId: USER_A,
      claimedAt: "2026-12-20T12:00:00.000Z",
      uploadState: "synced",
      isDefault: true,
    });
    expect(h.store.getActivity(guestRide.id, { userId: USER_A })).toMatchObject({
      userId: USER_A,
      claimedAt: "2026-12-20T12:00:00.000Z",
      uploadState: "synced",
      gearId: guestBike.id,
    });
    expect(h.cloud.gearRows.get(guestBike.id)).toMatchObject({ user_id: USER_A, is_default: true });
    expect(h.cloud.rows.get(guestRide.id)).toMatchObject({ user_id: USER_A, gear_id: guestBike.id });
    expect(h.cloud.callOrder.indexOf("gear.default")).toBeLessThan(
      h.cloud.callOrder.indexOf("activity.upsert"),
    );
    expect(h.lastStatus()).toMatchObject({
      state: "synced",
      pendingCount: 0,
      pendingGearCount: 0,
    });
  });
});

describe("sync service: gear download, deletes and mileage", () => {
  it("downloads cloud gear and linked rides on a second device with derived mileage and no re-upload", async () => {
    const clock = { now: T0 };
    const cloud = createFakeCloud({ clock: () => clock.now });
    const deviceA = createHarness({ cloud, startMs: T0 });
    await deviceA.signIn(USER_A);
    const bike = deviceA.store.saveGear(gearSeed("A Bike", { isDefault: true }), { userId: USER_A });
    const ride = deviceA.store.recordActivity(summary({ gearId: bike.id, distanceM: 15000 }), {
      userId: USER_A,
    }).activity;
    await deviceA.service.syncNow();
    const gearUpsertsAfterA = cloud.gearUpsertCalls.length;
    const rideUpsertsAfterA = cloud.upsertCalls.length;

    const deviceB = createHarness({ cloud, startMs: T0 + 60_000 });
    await deviceB.signIn(USER_A);
    // No uploads from B: only the owner's own rows were downloaded.
    expect(cloud.gearUpsertCalls).toHaveLength(gearUpsertsAfterA);
    expect(cloud.upsertCalls).toHaveLength(rideUpsertsAfterA);
    expect(cloud.gearDefaultCalls).toEqual([bike.id]);
    const downloaded = deviceB.store.listGear({ viewer: { userId: USER_A } });
    expect(downloaded).toHaveLength(1);
    expect(downloaded[0]).toMatchObject({
      id: bike.id,
      name: "A Bike",
      brand: "Canyon",
      model: "Grail",
      color: "#4fd1c5",
      userId: USER_A,
      isDefault: true,
      origin: "cloud",
      uploadState: "synced",
      totalMileageM: 15000,
      rideCount: 1,
      deletedAt: null,
    });
    expect(downloaded[0]?.cloudUpdatedAt).not.toBeNull();
    expect(deviceB.store.getActivity(ride.id, { userId: USER_A })).toMatchObject({
      origin: "cloud",
      uploadState: "synced",
      gearId: bike.id,
    });
    expect(deviceB.store.listSyncQueue()).toEqual([]);
    expect(deviceB.lastStatus()).toMatchObject({
      state: "synced",
      pendingCount: 0,
      pendingGearCount: 0,
    });

    // A new ride on B inherits the downloaded default gear (ActivityService
    // fills it in main) and uploads with it.
    const defaultOnB = deviceB.store.getDefaultGear({ userId: USER_A });
    expect(defaultOnB?.id).toBe(bike.id);
    const rideB = deviceB.store.recordActivity(summary({ gearId: defaultOnB!.id }), {
      userId: USER_A,
    }).activity;
    expect(rideB.gearId).toBe(bike.id);
    deviceB.service.notifyLocalActivityRecorded();
    // Wall clock moves on, so the mileage PATCH is a newer cloud revision.
    clock.now = T0 + 120_000;
    await deviceB.service.syncNow();
    expect(cloud.rows.get(rideB.id)).toMatchObject({ gear_id: bike.id, user_id: USER_A });
    // Cloud gear mileage snapshot now reflects both linked rides.
    expect(cloud.gearRows.get(bike.id)?.mileage_m).toBe(15000 + 12000);
    // Device A picks up the new ride + mileage on its next pass.
    await deviceA.service.syncNow();
    expect(deviceA.store.getGear(bike.id, { userId: USER_A })).toMatchObject({
      totalMileageM: 27000,
      rideCount: 2,
      mileageM: 27000,
    });
  });

  it("paginates cloud gear downloads and skips unreadable or foreign rows", async () => {
    const h = createHarness({ pageSize: 1 });
    await h.signIn(USER_A);
    h.cloud.gearRows.set(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      cloudGearSeedRow(USER_A, {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        name: "First Cloud Bike",
        is_default: true,
      }),
    );
    h.cloud.gearRows.set(
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      cloudGearSeedRow(USER_A, {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        name: "Second Cloud Bike",
        kind: "shoes",
      }),
    );
    // Foreign + malformed rows are ignored defensively.
    h.cloud.gearRows.set(randomUUID(), cloudGearSeedRow(USER_B, { name: "B Bike" }));
    h.cloud.gearRows.set(randomUUID(), cloudGearSeedRow(USER_A, { name: "   " }));
    h.cloud.gearListCalls.length = 0;
    await h.service.syncNow();

    const listed = h.store.listGear({ viewer: { userId: USER_A } });
    expect(listed.map((g) => g.name).sort()).toEqual(["First Cloud Bike", "Second Cloud Bike"]);
    expect(listed.find((g) => g.name === "First Cloud Bike")?.isDefault).toBe(true);
    // pageSize 1: offset 0, 1, 2 then an empty page to confirm the listing ended.
    expect(h.cloud.gearListCalls.map((call) => call.offset)).toEqual([0, 1, 2, 3]);
    expect(h.cloud.gearListCalls.every((call) => call.userId === USER_A)).toBe(true);
    // The foreign row never reaches the mapper (owner filter on the query);
    // the malformed own row is skipped without failing the pass.
    expect(
      h.logs.filter((line) => line.includes("skipped 1 unreadable cloud gear row(s)")),
    ).toHaveLength(1);
    expect(h.lastStatus().state).toBe("synced");
  });

  it("reconciles cloud-deleted gear only after a complete, error-free listing", async () => {
    const h = createHarness({ pageSize: 1, backoffBaseMs: 10_000, backoffMaxMs: 60_000 });
    await h.signIn(USER_A);
    const cloudId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const keepCloudId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    h.cloud.gearRows.set(cloudId, cloudGearSeedRow(USER_A, { id: cloudId, name: "Cloud One" }));
    h.cloud.gearRows.set(keepCloudId, cloudGearSeedRow(USER_A, { id: keepCloudId, name: "Cloud Two" }));
    await h.service.syncNow();
    expect(h.store.listGear({ viewer: { userId: USER_A } })).toHaveLength(2);

    // Cloud deletes one gear; a transient listing error must NOT wipe local gear.
    h.cloud.gearRows.delete(cloudId);
    h.cloud.setGearListError({ status: 503, message: "down" });
    await h.service.syncNow();
    expect(h.store.listGear({ viewer: { userId: USER_A } })).toHaveLength(2);
    expect(h.lastStatus().state).toBe("offline");

    // Next complete listing reconciles the delete and keeps the other row.
    h.cloud.setGearListError(null);
    await h.service.syncNow();
    expect(h.store.listGear({ viewer: { userId: USER_A } }).map((g) => g.id)).toEqual([keepCloudId]);

    // A pending local gear is never removed by reconciliation, and deleting the
    // synced cloud gear unlinks local rides.
    const cloudRide = cloudSeedRow(USER_A, { id: randomUUID(), gear_id: keepCloudId });
    h.cloud.rows.set(String(cloudRide.id), cloudRide);
    await h.service.syncNow();
    const localRide = h.store.getActivity(String(cloudRide.id), { userId: USER_A });
    expect(localRide?.gearId).toBe(keepCloudId);
    h.cloud.gearRows.delete(keepCloudId);
    await h.service.syncNow();
    expect(h.store.getGear(keepCloudId)).toBeNull();
    expect(h.store.getActivity(String(cloudRide.id), { userId: USER_A })?.gearId).toBeNull();
  });

  it("propagates local gear deletes to the cloud and unlinks rides", async () => {
    const h = createHarness({ backoffBaseMs: 10_000, backoffMaxMs: 60_000 });
    await h.signIn(USER_A);
    const bike = h.store.saveGear(gearSeed("Delete Me", { isDefault: true }), { userId: USER_A });
    const ride = h.store.recordActivity(summary({ gearId: bike.id }), { userId: USER_A }).activity;
    await h.service.syncNow();
    expect(h.cloud.rows.get(ride.id)).toMatchObject({ gear_id: bike.id });

    h.advance(1000);
    h.store.removeGear(bike.id, { userId: USER_A });
    expect(h.store.getActivity(ride.id, { userId: USER_A })?.gearId).toBeNull();
    expect(h.store.getGear(bike.id)).toMatchObject({ deletedAt: expect.any(String) });
    expect(h.lastStatus()).toMatchObject({ pendingGearCount: 1 });

    // Delete is pushed before rides download; the cloud clears ride.gear_id.
    await h.service.syncNow();
    expect(h.cloud.gearDeleteCalls).toEqual([{ gearId: bike.id, userId: USER_A }]);
    expect(h.cloud.gearRows.has(bike.id)).toBe(false);
    expect(h.cloud.rows.get(ride.id)).toMatchObject({ gear_id: null });
    expect(h.store.getGear(bike.id)).toBeNull();
    expect(h.store.getActivity(ride.id, { userId: USER_A })).toMatchObject({
      gearId: null,
      uploadState: "synced",
    });
    expect(h.store.listSyncQueue()).toEqual([]);
    expect(h.lastStatus()).toMatchObject({
      state: "synced",
      pendingGearCount: 0,
      failedGearCount: 0,
    });
  });

  it("retries failed gear deletes, marks permanent failures, and manual Sync now revives them", async () => {
    const h = createHarness({ maxAttempts: 2, backoffBaseMs: 10_000, backoffMaxMs: 60_000 });
    await h.signIn(USER_A);
    const transient = h.store.saveGear(gearSeed("Transient Delete"), { userId: USER_A });
    await h.service.syncNow();
    h.advance(1000);
    h.store.removeGear(transient.id, { userId: USER_A });
    h.cloud.setGearDeleteError({ status: 503, message: "unavailable" });
    await h.service.syncNow();
    expect(h.cloud.gearRows.has(transient.id)).toBe(true);
    expect(h.store.getGear(transient.id)).toMatchObject({
      uploadState: "pending",
      deletedAt: expect.any(String),
    });
    expect(
      h.store.listSyncQueue().find((q) => q.entityId === transient.id && q.operation === "delete"),
    ).toMatchObject({ attempts: 1, lastError: "server_error" });
    expect(h.lastStatus()).toMatchObject({
      state: "offline",
      pendingGearCount: 1,
      failedGearCount: 0,
    });

    h.cloud.setGearDeleteError(null);
    h.advance(10_000);
    await h.service.syncNow();
    expect(h.cloud.gearRows.has(transient.id)).toBe(false);
    expect(h.store.getGear(transient.id)).toBeNull();

    // Permanent rejection -> failed gear delete surfaces as a sync error.
    const permanent = h.store.saveGear(gearSeed("Permanent Delete"), { userId: USER_A });
    await h.service.syncNow();
    h.store.removeGear(permanent.id, { userId: USER_A });
    h.cloud.setGearDeleteError({ code: "42501", status: 403, message: "rls" });
    await h.service.syncNow();
    expect(h.store.getGear(permanent.id)).toMatchObject({ uploadState: "failed" });
    expect(h.store.gearSyncCountsForUser(USER_A)).toEqual({ pending: 0, failed: 1 });
    expect(h.lastStatus()).toMatchObject({
      state: "error",
      failedGearCount: 1,
      lastError: "Some gear couldn't be synced.",
    });

    // Automatic passes leave failed gear alone; manual Sync now revives it.
    h.cloud.setGearDeleteError(null);
    h.advance(120_000);
    await h.service.syncNow();
    expect(h.cloud.gearRows.has(permanent.id)).toBe(false);
    expect(h.store.getGear(permanent.id)).toBeNull();
    expect(h.lastStatus()).toMatchObject({ state: "synced", failedGearCount: 0, lastError: null });
  });

  it("keeps cloud gear mileage best-effort: a failed PATCH never fails the ride upload pass", async () => {
    const h = createHarness();
    await h.signIn(USER_A);
    const bike = h.store.saveGear(gearSeed("Mileage Bike", { isDefault: true }), { userId: USER_A });
    await h.service.syncNow();
    expect(h.cloud.gearRows.get(bike.id)?.mileage_m).toBe(0);

    h.cloud.setGearMileageError({ status: 503, message: "unavailable" });
    const first = h.store.recordActivity(summary({ gearId: bike.id, distanceM: 12000 }), {
      userId: USER_A,
    }).activity;
    h.service.notifyLocalActivityRecorded();
    await h.service.syncNow();
    expect(h.cloud.rows.get(first.id)).toMatchObject({ gear_id: bike.id });
    expect(h.cloud.gearRows.get(bike.id)?.mileage_m).toBe(0);
    expect(h.logs.some((line) => line.includes("gear mileage update failed (server_error)"))).toBe(true);
    expect(h.lastStatus()).toMatchObject({ state: "synced", failedCount: 0, failedGearCount: 0 });
    // Local mileage is derived from rides, so it is already correct.
    expect(h.store.getGear(bike.id, { userId: USER_A })).toMatchObject({
      totalMileageM: 12000,
      mileageM: 0,
      uploadState: "synced",
    });

    h.cloud.setGearMileageError(null);
    h.store.recordActivity(summary({ gearId: bike.id, distanceM: 8000 }), { userId: USER_A });
    await h.service.syncNow();
    expect(h.cloud.gearMileageCalls.at(-1)).toEqual({
      gearId: bike.id,
      userId: USER_A,
      mileageM: 20000,
    });
    expect(h.cloud.gearRows.get(bike.id)?.mileage_m).toBe(20000);
  });

  it("keeps another account's gear private on a shared device (no upload, no download, no claim)", async () => {
    const h = createHarness();
    await h.signIn(USER_A);
    const aBike = h.store.saveGear(gearSeed("A Private Bike", { isDefault: true }), { userId: USER_A });
    const aRide = h.store.recordActivity(summary({ gearId: aBike.id }), { userId: USER_A }).activity;
    await h.service.syncNow();
    const aGearRow = { ...h.cloud.gearRows.get(aBike.id)! };
    h.cloud.gearListCalls.length = 0;

    // Account switch: B sees nothing of A's gear and uploads only B's own.
    h.signOut();
    await h.signIn(USER_B);
    expect(h.store.listGear({ viewer: { userId: USER_B } })).toEqual([]);
    expect(h.store.listGear({ viewer: { userId: USER_A } }).map((g) => g.id)).toEqual([aBike.id]);
    expect(h.cloud.gearListCalls.every((call) => call.userId === USER_B)).toBe(true);
    const bBike = h.store.saveGear(gearSeed("B Bike", { isDefault: true }), { userId: USER_B });
    await h.service.syncNow();
    expect(h.cloud.gearRows.get(bBike.id)).toMatchObject({ user_id: USER_B, is_default: true });
    // A's cloud gear row is untouched (same default, no new upload for A).
    expect(h.cloud.gearRows.get(aBike.id)).toEqual(aGearRow);
    expect(
      h.cloud.gearUpsertCalls.filter((call) => call[0]?.id === aBike.id),
    ).toHaveLength(1);
    expect(h.store.listGear({ viewer: { userId: USER_B } }).map((g) => g.id)).toEqual([bBike.id]);

    // Back to A: B's gear is hidden and A's gear/ride are still intact.
    h.signOut();
    await h.signIn(USER_A);
    expect(h.store.listGear({ viewer: { userId: USER_A } }).map((g) => g.id)).toEqual([aBike.id]);
    expect(h.store.getActivity(aRide.id, { userId: USER_A })).toMatchObject({
      gearId: aBike.id,
      uploadState: "synced",
    });
    expect(h.store.getGear(bBike.id, { userId: USER_B })).not.toBeNull();
  });

  it("retries a transient gear upload automatically when its backoff elapses (timer)", async () => {
    const h = createHarness({
      maxAttempts: 3,
      backoffBaseMs: 30,
      backoffMaxMs: 30,
      pollIntervalMs: 0,
      minRetryDelayMs: 10,
    });
    await h.signIn(USER_A);
    h.cloud.setGearUpsertError({ status: 429, message: "slow down" });
    const bike = h.store.saveGear(gearSeed("Timer Bike", { isDefault: true }), { userId: USER_A });
    h.service.notifyLocalGearChanged();
    await waitFor(() => h.cloud.gearUpsertCalls.length === 1);
    await waitFor(() => h.lastStatus().state === "offline");
    expect(h.store.listSyncQueue().find((q) => q.entityId === bike.id)).toMatchObject({
      attempts: 1,
      lastError: "rate_limited",
    });

    h.cloud.setGearUpsertError(null);
    h.advance(30);
    await waitFor(() => h.cloud.gearUpsertCalls.length === 2, 2000);
    await waitFor(() => h.lastStatus().state === "synced", 2000);
    expect(h.store.getGear(bike.id, { userId: USER_A })).toMatchObject({
      uploadState: "synced",
      isDefault: true,
    });
    expect(h.cloud.gearRows.get(bike.id)).toMatchObject({ is_default: true });
    expect(h.store.listSyncQueue()).toEqual([]);
  });

  it("reports gear-only status derivation and generic gear error/offline messages", () => {
    const base = {
      configured: true,
      signedIn: true,
      running: false,
      pendingCount: 0,
      failedCount: 0,
      outcome: "none" as const,
    };
    expect(deriveSyncState({ ...base, pendingCount: 1 })).toBe("idle");
    expect(deriveSyncState({ ...base, pendingCount: 1, outcome: "retrying" })).toBe("offline");
    expect(deriveSyncState({ ...base, pendingGearCount: 2 })).toBe("idle");
    expect(deriveSyncState({ ...base, pendingGearCount: 2, outcome: "success" })).toBe("idle");
    expect(deriveSyncState({ ...base, failedGearCount: 1 })).toBe("error");
    expect(
      deriveSyncState({ ...base, running: true, failedGearCount: 1, outcome: "failed" }),
    ).toBe("syncing");
    expect(deriveSyncError("error", { failedCount: 0, failedGearCount: 2 })).toBe(
      "Some gear couldn't be synced.",
    );
    expect(deriveSyncError("error", { failedCount: 1, failedGearCount: 2 })).toBe(
      "Some rides couldn't be uploaded.",
    );
    expect(deriveSyncError("error", { failedCount: 0, failedGearCount: 0 })).toBe(
      "Couldn't sync with the cloud.",
    );
  });
});

// ---------------------------------------------------------------------------
// Step 7: rider profile + appearance sync
// ---------------------------------------------------------------------------

function cloudProfileSeedRow(
  userId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: userId,
    handle: "rider_a",
    display_name: "Cloud Rider",
    avatar_key: null,
    weight_kg: 68.5,
    ftp_w: 255,
    units: "imperial",
    visibility: "private",
    leaderboard_opt_out: true,
    appearance: {
      version: 1,
      rider: { jersey: "#112233", helmet: "#445566", shorts: "#778899" },
      bike: { frame: "#aabbcc", accent: "#ddeeff", wheels: "#123456" },
    },
    created_at: "2026-12-01T09:00:00.000Z",
    updated_at: "2026-12-05T09:00:00.000Z",
    ...overrides,
  };
}

describe("sync service: rider profile upload and download", () => {
  it("uploads a pending profile patch before gear/rides, preserves handle and clears the queue", async () => {
    const h = createHarness();
    h.cloud.profileRows.set(USER_A, cloudProfileSeedRow(USER_A, { handle: "ada_ab12" }));
    await h.signIn(USER_A);
    h.cloud.callOrder.length = 0;
    h.cloud.profileUpdateCalls.length = 0;

    h.advance(1000);
    h.store.saveProfile(
      {
        displayName: "Local Ada",
        units: "imperial",
        weightKg: 70.5,
        ftpW: 260,
        visibility: "public",
        leaderboardOptOut: true,
        appearance: {
          version: 1,
          rider: { jersey: "#ff0000", helmet: "#00ff00", shorts: "#0000ff" },
          bike: { frame: "#111111", accent: "#222222", wheels: "#333333" },
        },
      },
      { userId: USER_A },
    );
    const bike = h.store.saveGear(gearSeed("Bike", { isDefault: true }), { userId: USER_A });
    const ride = h.store.recordActivity(summary({ gearId: bike.id }), { userId: USER_A }).activity;
    await h.service.syncNow();

    expect(h.cloud.profileUpdateCalls).toHaveLength(1);
    expect(h.cloud.profileUpdateCalls[0]).toMatchObject({
      userId: USER_A,
      row: {
        display_name: "Local Ada",
        weight_kg: 70.5,
        ftp_w: 260,
        units: "imperial",
        visibility: "public",
        leaderboard_opt_out: true,
        appearance: {
          version: 1,
          rider: { jersey: "#ff0000", helmet: "#00ff00", shorts: "#0000ff" },
          bike: { frame: "#111111", accent: "#222222", wheels: "#333333" },
        },
      },
    });
    // Local handle was null (not downloaded yet? actually cloud download filled it)
    // Either way the cloud's valid handle is never removed.
    expect(h.cloud.profileRows.get(USER_A)?.handle).toBe("ada_ab12");
    expect(h.cloud.profileRows.get(USER_A)).toMatchObject({
      display_name: "Local Ada",
      units: "imperial",
      visibility: "public",
      leaderboard_opt_out: true,
    });
    expect(h.store.getProfile({ userId: USER_A })).toMatchObject({
      displayName: "Local Ada",
      handle: "ada_ab12",
      uploadState: "synced",
      cloudUpdatedAt: "2026-12-20T12:00:01.000Z",
    });
    expect(
      h.store.listSyncQueue().filter((row) => row.entityType === "profile"),
    ).toEqual([]);
    expect(h.lastStatus()).toMatchObject({
      state: "synced",
      pendingProfileCount: 0,
      failedProfileCount: 0,
    });
    // Successful upload notifies main so privacy-dependent caches (friends
    // leaderboards) are invalidated immediately.
    expect(h.profileUploadedCalls).toHaveLength(1);
    // Ordering: profile upload + profile download run before gear and rides.
    expect(h.cloud.callOrder.indexOf("profile.update")).toBeGreaterThanOrEqual(0);
    expect(h.cloud.callOrder.indexOf("profile.update")).toBeLessThan(
      h.cloud.callOrder.indexOf("profile.get"),
    );
    expect(h.cloud.callOrder.indexOf("profile.get")).toBeLessThan(
      h.cloud.callOrder.indexOf("gear.upsert"),
    );
    expect(h.cloud.callOrder.indexOf("gear.upsert")).toBeLessThan(
      h.cloud.callOrder.indexOf("activity.upsert"),
    );
    expect(h.cloud.upsertCalls.at(-1)?.[0]).toMatchObject({ id: ride.id, gear_id: bike.id });
  });

  it("downloads and hydrates a cloud profile on a second device and applies newer LWW revisions", async () => {
    const h = createHarness();
    h.cloud.profileRows.set(USER_A, cloudProfileSeedRow(USER_A));
    await h.signIn(USER_A);

    expect(h.cloud.profileUpdateCalls).toHaveLength(0);
    expect(h.cloud.profileGetCalls).toContain(USER_A);
    expect(h.store.getProfile({ userId: USER_A })).toMatchObject({
      handle: "rider_a",
      displayName: "Cloud Rider",
      weightKg: 68.5,
      ftpW: 255,
      units: "imperial",
      visibility: "private",
      leaderboardOptOut: true,
      appearance: {
        version: 1,
        rider: { jersey: "#112233", helmet: "#445566", shorts: "#778899" },
        bike: { frame: "#aabbcc", accent: "#ddeeff", wheels: "#123456" },
      },
      origin: "cloud",
      uploadState: "synced",
      cloudUpdatedAt: "2026-12-05T09:00:00.000Z",
    });
    expect(h.store.listSyncQueue()).toEqual([]);
    expect(h.lastStatus()).toMatchObject({
      state: "synced",
      pendingProfileCount: 0,
      failedProfileCount: 0,
    });

    // Newer cloud revision updates the synced local row.
    h.cloud.profileRows.set(
      USER_A,
      cloudProfileSeedRow(USER_A, {
        display_name: "Cloud Rider v2",
        updated_at: "2026-12-06T09:00:00.000Z",
        appearance: { rider: { jersey: "#abcdef" }, extra: "ignored" },
      }),
    );
    h.advance(1000);
    await h.service.syncNow();
    expect(h.store.getProfile({ userId: USER_A })).toMatchObject({
      displayName: "Cloud Rider v2",
      cloudUpdatedAt: "2026-12-06T09:00:00.000Z",
      appearance: {
        version: 1,
        rider: { jersey: "#abcdef", helmet: "#4fd1c5", shorts: "#1f2937" },
        bike: { frame: "#60a5fa", accent: "#fb7185", wheels: "#e5e7eb" },
      },
    });
    // Same or older revision is a no-op.
    h.cloud.profileRows.set(
      USER_A,
      cloudProfileSeedRow(USER_A, {
        display_name: "Older",
        updated_at: "2026-12-04T09:00:00.000Z",
      }),
    );
    await h.service.syncNow();
    expect(h.store.getProfile({ userId: USER_A })?.displayName).toBe("Cloud Rider v2");
    expect(h.cloud.profileUpdateCalls).toHaveLength(0);
  });

  it("never lets a cloud download clobber a dirty local profile; local pending uploads and wins", async () => {
    const h = createHarness({ backoffBaseMs: 10_000, backoffMaxMs: 60_000 });
    h.cloud.profileRows.set(USER_A, cloudProfileSeedRow(USER_A));
    await h.signIn(USER_A);

    h.advance(1000);
    h.store.saveProfile({ displayName: "Local Pending" }, { userId: USER_A });
    h.cloud.setProfileUpdateError({ status: 503, message: "unavailable" });
    h.cloud.profileRows.set(
      USER_A,
      cloudProfileSeedRow(USER_A, {
        display_name: "Cloud Newer",
        updated_at: "2026-12-07T09:00:00.000Z",
      }),
    );
    await h.service.syncNow();
    expect(h.store.getProfile({ userId: USER_A })).toMatchObject({
      displayName: "Local Pending",
      uploadState: "pending",
      cloudUpdatedAt: "2026-12-05T09:00:00.000Z",
    });
    expect(h.store.listSyncQueue().find((row) => row.entityType === "profile")).toMatchObject({
      attempts: 1,
      lastError: "server_error",
    });
    expect(h.lastStatus()).toMatchObject({
      state: "offline",
      pendingProfileCount: 1,
      failedProfileCount: 0,
    });

    h.cloud.setProfileUpdateError(null);
    h.advance(10_000);
    await h.service.syncNow();
    expect(h.store.getProfile({ userId: USER_A })).toMatchObject({
      displayName: "Local Pending",
      uploadState: "synced",
      cloudUpdatedAt: "2026-12-20T12:00:11.000Z",
    });
    expect(h.cloud.profileRows.get(USER_A)?.display_name).toBe("Local Pending");
    expect(h.cloud.profileUpdateCalls).toHaveLength(2);
    expect(h.lastStatus().state).toBe("synced");
  });

  it("claims edited guest profiles on sign-in (not pristine ones), then hydrates cloud for existing accounts", async () => {
    const h = createHarness();
    h.service.applyAuthState({ configured: true, status: "signed_out", userId: null });
    // Pristine guest default is not claimed.
    h.store.saveProfile(
      {
        displayName: "",
        units: "metric",
        weightKg: 75,
        ftpW: 200,
        visibility: "friends",
        leaderboardOptOut: false,
        appearance: {
          version: 1,
          rider: { jersey: "#f6c85f", helmet: "#4fd1c5", shorts: "#1f2937" },
          bike: { frame: "#60a5fa", accent: "#fb7185", wheels: "#e5e7eb" },
        },
      },
      { userId: null },
    );
    h.cloud.profileRows.set(USER_A, cloudProfileSeedRow(USER_A));
    await h.signIn(USER_A);
    expect(h.store.getProfile({ userId: USER_A })).toMatchObject({
      displayName: "Cloud Rider",
      origin: "cloud",
      uploadState: "synced",
    });
    expect(h.cloud.profileUpdateCalls).toHaveLength(0);

    // Sign out, edit guest profile, sign into a fresh account with an
    // auto-created cloud profile row -> guest edits are claimed + uploaded.
    h.signOut();
    h.store.saveProfile(
      {
        displayName: "Guest Racer",
        weightKg: 64,
        ftpW: 280,
        appearance: {
          version: 1,
          rider: { jersey: "#ff0000", helmet: "#00ff00", shorts: "#0000ff" },
          bike: { frame: "#111111", accent: "#222222", wheels: "#333333" },
        },
      },
      { userId: null },
    );
    h.cloud.profileRows.set(USER_B, cloudProfileSeedRow(USER_B, { handle: "rider_b" }));
    await h.signIn(USER_B);
    expect(h.store.getProfile({ userId: USER_B })).toMatchObject({
      displayName: "Guest Racer",
      weightKg: 64,
      ftpW: 280,
      claimedAt: "2026-12-20T12:00:00.000Z",
      uploadState: "synced",
    });
    expect(h.cloud.profileRows.get(USER_B)).toMatchObject({
      handle: "rider_b",
      display_name: "Guest Racer",
      weight_kg: 64,
      ftp_w: 280,
      appearance: {
        rider: { jersey: "#ff0000", helmet: "#00ff00", shorts: "#0000ff" },
        bike: { frame: "#111111", accent: "#222222", wheels: "#333333" },
      },
    });
    // Guest row remains local for signed-out use; A's profile was untouched.
    expect(h.store.getProfile({ userId: null })).toMatchObject({ displayName: "Guest Racer" });
    expect(h.cloud.profileRows.get(USER_A)?.display_name).toBe("Cloud Rider");
  });

  it("retries transient profile failures, flags permanent failures and manual Sync now revives them", async () => {
    const h = createHarness({ backoffBaseMs: 10_000, backoffMaxMs: 60_000, maxAttempts: 2 });
    h.cloud.profileRows.set(USER_A, cloudProfileSeedRow(USER_A));
    await h.signIn(USER_A);

    h.advance(1000);
    h.store.saveProfile({ displayName: "Retry Me" }, { userId: USER_A });
    h.cloud.setProfileUpdateError({ code: "42501", status: 403, message: "denied" });
    await h.service.syncNow();
    expect(h.store.getProfile({ userId: USER_A })?.uploadState).toBe("failed");
    expect(h.lastStatus()).toMatchObject({
      state: "error",
      failedProfileCount: 1,
      pendingProfileCount: 0,
      lastError: "Couldn't sync your rider profile.",
    });
    expect(deriveSyncError("error", { failedCount: 0, failedProfileCount: 1 })).toBe(
      "Couldn't sync your rider profile.",
    );

    // Manual Sync now turns failed -> pending, resets backoff and uploads.
    h.cloud.setProfileUpdateError(null);
    await h.service.syncNow();
    expect(h.store.getProfile({ userId: USER_A })).toMatchObject({
      displayName: "Retry Me",
      uploadState: "synced",
    });
    expect(h.cloud.profileRows.get(USER_A)?.display_name).toBe("Retry Me");
    expect(h.lastStatus()).toMatchObject({
      state: "synced",
      failedProfileCount: 0,
      lastError: null,
    });
  });

  it("keeps account profile rows isolated across accounts and sign-out", async () => {
    const h = createHarness();
    h.cloud.profileRows.set(USER_A, cloudProfileSeedRow(USER_A, { display_name: "Account A" }));
    h.cloud.profileRows.set(USER_B, cloudProfileSeedRow(USER_B, { handle: "rider_b", display_name: "Account B" }));
    await h.signIn(USER_A);
    expect(h.store.getProfile({ userId: USER_A })?.displayName).toBe("Account A");
    h.signOut();
    expect(h.store.getProfile({ userId: null })).toBeNull();
    await h.signIn(USER_B);
    expect(h.store.getProfile({ userId: USER_B })?.displayName).toBe("Account B");
    // A's local cache is untouched and hidden behind its own scope.
    expect(h.store.getProfile({ userId: USER_A })?.displayName).toBe("Account A");
    h.signOut();
    expect(h.store.getProfile({ userId: null })).toBeNull();
  });
});
