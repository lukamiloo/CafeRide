// Adapter tests for createSupabaseSyncClient: verifies the exact PostgREST
// calls for rides (upsert onConflict id + returning id/updated_at; own-row
// select with user_id filter, deterministic ordering and inclusive range
// pagination) and gear (upsert, set_default_gear RPC, owner-filtered delete,
// paginated own-row select, mileage PATCH), and that errors are passed through
// untouched for the sync service to classify.
import { describe, expect, it } from "vitest";
import { createSupabaseSyncClient } from "../../../desktop/electron/sync-client";
import type {
  CloudActivityUpsertRow,
  CloudGearUpsertRow,
  CloudProfileUpdateRow,
} from "../../../desktop/electron/sync-mapping";

const USER_A = "11111111-1111-4111-8111-111111111111";
const GEAR_ID = "33333333-3333-4333-8333-333333333333";

function upsertRow(id: string): CloudActivityUpsertRow {
  return {
    id,
    user_id: USER_A,
    started_at: "2026-12-10T09:00:00.000Z",
    ended_at: "2026-12-10T09:30:00.000Z",
    duration_s: 1800,
    distance_m: 12000,
    elevation_gain_m: 150,
    avg_power_w: 180,
    max_power_w: 400,
    avg_hr_bpm: 140,
    max_hr_bpm: 170,
    avg_cadence_rpm: 85,
    max_cadence_rpm: 110,
    calories: null,
    tss_load: null,
    workout_id: null,
    workout_name: "Sweet Spot",
    route_id: null,
    route_name: null,
    gear_id: null,
    source: "caferide",
    is_historic: false,
    summary_json: { kind: "workout", completed: true },
  };
}

function gearRow(id: string): CloudGearUpsertRow {
  return {
    id,
    user_id: USER_A,
    name: "Gravel Bike",
    kind: "bike",
    brand: "Canyon",
    model: "Grail",
    color: "#4fd1c5",
    is_default: false,
    retired_at: null,
    mileage_m: 12000.5,
    appearance: {},
  };
}

interface FakeOptions {
  upsertResponse?: { data?: unknown; error?: unknown };
  listResponse?: { data?: unknown; error?: unknown };
  gearUpsertResponse?: { data?: unknown; error?: unknown };
  gearListResponse?: { data?: unknown; error?: unknown };
  gearDeleteResponse?: { data?: unknown; error?: unknown };
  gearUpdateResponse?: { data?: unknown; error?: unknown };
  profileUpdateResponse?: { data?: unknown; error?: unknown };
  profileGetResponse?: { data?: unknown; error?: unknown };
  rpcResponse?: { data?: unknown; error?: unknown };
}

function profilePatch(): CloudProfileUpdateRow {
  return {
    display_name: "Ada",
    handle: "ada_ab12",
    weight_kg: 68.5,
    ftp_w: 240,
    units: "imperial",
    visibility: "friends",
    leaderboard_opt_out: false,
    appearance: {
      version: 1,
      rider: { jersey: "#f6c85f", helmet: "#4fd1c5", shorts: "#1f2937" },
      bike: { frame: "#60a5fa", accent: "#fb7185", wheels: "#e5e7eb" },
    },
  };
}

function makeFakeSource(options: FakeOptions = {}) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const selectChain = (
    prefix: string,
    columns: string,
    response: { data?: unknown; error?: unknown } | undefined,
  ) => {
    const name = (suffix: string): string => (prefix ? `${prefix}.${suffix}` : suffix);
    calls.push({ method: name("select"), args: [columns] });
    return {
      eq(column: string, value: string) {
        calls.push({ method: name("eq"), args: [column, value] });
        return {
          order(column2: string, opts: { ascending: boolean }) {
            calls.push({ method: name("order"), args: [column2, opts] });
            return {
              order(column3: string, opts3: { ascending: boolean }) {
                calls.push({ method: name("order"), args: [column3, opts3] });
                return {
                  range(from: number, to: number) {
                    calls.push({ method: name("range"), args: [from, to] });
                    return Promise.resolve(response ?? { data: [], error: null });
                  },
                };
              },
            };
          },
        };
      },
    };
  };
  const activitiesTable = {
    select(columns: string) {
      return selectChain("", columns, options.listResponse);
    },
    upsert(rows: CloudActivityUpsertRow[], opts: { onConflict: string }) {
      calls.push({ method: "upsert", args: [rows, opts] });
      return {
        select(columns: string) {
          calls.push({ method: "upsert.select", args: [columns] });
          return Promise.resolve(options.upsertResponse ?? { data: [], error: null });
        },
      };
    },
  };
  const gearTable = {
    select(columns: string) {
      return selectChain("gear", columns, options.gearListResponse);
    },
    upsert(rows: CloudGearUpsertRow[], opts: { onConflict: string }) {
      calls.push({ method: "gear.upsert", args: [rows, opts] });
      return {
        select(columns: string) {
          calls.push({ method: "gear.upsert.select", args: [columns] });
          return Promise.resolve(options.gearUpsertResponse ?? { data: [], error: null });
        },
      };
    },
    delete() {
      calls.push({ method: "gear.delete", args: [] });
      return {
        eq(column: string, value: string) {
          calls.push({ method: "gear.delete.eq", args: [column, value] });
          return {
            eq(column2: string, value2: string) {
              calls.push({ method: "gear.delete.eq", args: [column2, value2] });
              return Promise.resolve(options.gearDeleteResponse ?? { data: null, error: null });
            },
          };
        },
      };
    },
    update(patch: { mileage_m: number }) {
      calls.push({ method: "gear.update", args: [patch] });
      return {
        eq(column: string, value: string) {
          calls.push({ method: "gear.update.eq", args: [column, value] });
          return {
            eq(column2: string, value2: string) {
              calls.push({ method: "gear.update.eq", args: [column2, value2] });
              return {
                select(columns: string) {
                  calls.push({ method: "gear.update.select", args: [columns] });
                  return Promise.resolve(options.gearUpdateResponse ?? { data: [], error: null });
                },
              };
            },
          };
        },
      };
    },
  };
  const profilesTable = {
    update(patch: CloudProfileUpdateRow) {
      calls.push({ method: "profile.update", args: [patch] });
      return {
        eq(column: string, value: string) {
          calls.push({ method: "profile.update.eq", args: [column, value] });
          return {
            select(columns: string) {
              calls.push({ method: "profile.update.select", args: [columns] });
              return Promise.resolve(options.profileUpdateResponse ?? { data: [], error: null });
            },
          };
        },
      };
    },
    select(columns: string) {
      calls.push({ method: "profile.select", args: [columns] });
      return {
        eq(column: string, value: string) {
          calls.push({ method: "profile.select.eq", args: [column, value] });
          return {
            maybeSingle() {
              calls.push({ method: "profile.select.maybeSingle", args: [] });
              return Promise.resolve(options.profileGetResponse ?? { data: null, error: null });
            },
          };
        },
      };
    },
  };
  const source = {
    from(table: "activities" | "gear" | "profiles") {
      calls.push({ method: "from", args: [table] });
      if (table === "profiles") return profilesTable;
      return table === "gear" ? gearTable : activitiesTable;
    },
    rpc(fn: string, args: { p_gear_id: string }) {
      calls.push({ method: "rpc", args: [fn, args] });
      return Promise.resolve(options.rpcResponse ?? { data: null, error: null });
    },
  };
  return { source, calls };
}

describe("Supabase sync client adapter (rides)", () => {
  it("upserts by UUID with merge-duplicates and returns representation rows", async () => {
    const rows = [
      { id: "11111111-1111-4111-8111-111111111111", updated_at: "2026-12-20T12:00:00+00:00" },
    ];
    const { source, calls } = makeFakeSource({ upsertResponse: { data: rows, error: null } });
    const client = createSupabaseSyncClient(source);
    const row = upsertRow("11111111-1111-4111-8111-111111111111");
    const result = await client.upsertActivities([row]);
    expect(result).toEqual({ data: rows, error: null });
    expect(calls).toEqual([
      { method: "from", args: ["activities"] },
      { method: "upsert", args: [[row], { onConflict: "id" }] },
      { method: "upsert.select", args: ["id, updated_at"] },
    ]);
  });

  it("paginates the signed-in rider's own rows ordered by started_at/id desc", async () => {
    const data = [{ id: "a" }, { id: "b" }];
    const { source, calls } = makeFakeSource({ listResponse: { data, error: null } });
    const client = createSupabaseSyncClient(source);
    const result = await client.listActivitiesPage({ userId: USER_A, limit: 200, offset: 400 });
    expect(result).toEqual({ data, error: null });
    expect(calls).toEqual([
      { method: "from", args: ["activities"] },
      { method: "select", args: ["*"] },
      { method: "eq", args: ["user_id", USER_A] },
      { method: "order", args: ["started_at", { ascending: false }] },
      { method: "order", args: ["id", { ascending: false }] },
      { method: "range", args: [400, 599] },
    ]);
  });

  it("handles single-row pages, non-array payloads and passes errors through", async () => {
    const error = { code: "42501", status: 403, message: "permission denied" };
    const failed = makeFakeSource({
      upsertResponse: { data: null, error },
      listResponse: { data: null, error },
    });
    const client = createSupabaseSyncClient(failed.source);
    expect(await client.upsertActivities([upsertRow("11111111-1111-4111-8111-111111111111")])).toEqual({
      data: null,
      error,
    });
    expect(await client.listActivitiesPage({ userId: USER_A, limit: 1, offset: 0 })).toEqual({
      data: null,
      error,
    });
    expect(failed.calls).toContainEqual({ method: "range", args: [0, 0] });

    const odd = makeFakeSource({ listResponse: { data: { not: "an array" }, error: undefined } });
    const oddClient = createSupabaseSyncClient(odd.source);
    expect(await oddClient.listActivitiesPage({ userId: USER_A, limit: 10.9, offset: -5 })).toEqual({
      data: null,
      error: null,
    });
    expect(odd.calls).toContainEqual({ method: "range", args: [0, 9] });
  });
});

describe("Supabase sync client adapter (gear)", () => {
  it("upserts gear by UUID, calls set_default_gear RPC and deletes scoped to the owner", async () => {
    const serverRow = [{ id: GEAR_ID, updated_at: "2026-12-20T12:00:00+00:00" }];
    const rpcRow = { id: GEAR_ID, is_default: true, updated_at: "2026-12-20T12:00:01+00:00" };
    const ok = makeFakeSource({
      gearUpsertResponse: { data: serverRow, error: null },
      rpcResponse: { data: rpcRow, error: null },
    });
    const client = createSupabaseSyncClient(ok.source);
    const row = gearRow(GEAR_ID);
    expect(await client.upsertGear([row])).toEqual({ data: serverRow, error: null });
    expect(await client.setDefaultGear(GEAR_ID)).toEqual({ data: rpcRow, error: null });
    expect(await client.deleteGear(GEAR_ID, USER_A)).toEqual({ error: null });
    expect(ok.calls).toEqual([
      { method: "from", args: ["gear"] },
      { method: "gear.upsert", args: [[row], { onConflict: "id" }] },
      { method: "gear.upsert.select", args: ["id, updated_at"] },
      { method: "rpc", args: ["set_default_gear", { p_gear_id: GEAR_ID }] },
      { method: "from", args: ["gear"] },
      { method: "gear.delete", args: [] },
      { method: "gear.delete.eq", args: ["id", GEAR_ID] },
      { method: "gear.delete.eq", args: ["user_id", USER_A] },
    ]);
  });

  it("paginates the rider's own gear by created_at/id asc and patches mileage scoped to the owner", async () => {
    const data = [{ id: GEAR_ID }];
    const updated = [{ id: GEAR_ID, updated_at: "2026-12-20T12:05:00+00:00" }];
    const { source, calls } = makeFakeSource({
      gearListResponse: { data, error: null },
      gearUpdateResponse: { data: updated, error: null },
    });
    const client = createSupabaseSyncClient(source);
    expect(await client.listGearPage({ userId: USER_A, limit: 100, offset: 200 })).toEqual({
      data,
      error: null,
    });
    expect(await client.updateGearMileage({ gearId: GEAR_ID, userId: USER_A, mileageM: 12345.6 })).toEqual({
      data: updated,
      error: null,
    });
    expect(calls).toEqual([
      { method: "from", args: ["gear"] },
      { method: "gear.select", args: ["*"] },
      { method: "gear.eq", args: ["user_id", USER_A] },
      { method: "gear.order", args: ["created_at", { ascending: true }] },
      { method: "gear.order", args: ["id", { ascending: true }] },
      { method: "gear.range", args: [200, 299] },
      { method: "from", args: ["gear"] },
      { method: "gear.update", args: [{ mileage_m: 12345.6 }] },
      { method: "gear.update.eq", args: ["id", GEAR_ID] },
      { method: "gear.update.eq", args: ["user_id", USER_A] },
      { method: "gear.update.select", args: ["id, updated_at"] },
    ]);
  });

  it("passes gear errors through untouched and normalizes odd payloads/paging", async () => {
    const error = { code: "42501", status: 403, message: "permission denied" };
    const failed = makeFakeSource({
      gearUpsertResponse: { data: null, error },
      gearListResponse: { data: null, error },
      gearDeleteResponse: { data: null, error },
      gearUpdateResponse: { data: null, error },
      rpcResponse: { data: null, error },
    });
    const client = createSupabaseSyncClient(failed.source);
    expect(await client.upsertGear([gearRow(GEAR_ID)])).toEqual({ data: null, error });
    expect(await client.setDefaultGear(GEAR_ID)).toEqual({ data: null, error });
    expect(await client.deleteGear(GEAR_ID, USER_A)).toEqual({ error });
    expect(await client.listGearPage({ userId: USER_A, limit: 10, offset: 0 })).toEqual({ data: null, error });
    expect(await client.updateGearMileage({ gearId: GEAR_ID, userId: USER_A, mileageM: 0 })).toEqual({
      data: null,
      error,
    });

    const odd = makeFakeSource({
      gearListResponse: { data: { not: "an array" }, error: undefined },
      rpcResponse: { data: undefined, error: undefined },
      gearDeleteResponse: { data: null, error: undefined },
    });
    const oddClient = createSupabaseSyncClient(odd.source);
    expect(await oddClient.listGearPage({ userId: USER_A, limit: 10.9, offset: -5 })).toEqual({
      data: null,
      error: null,
    });
    expect(odd.calls).toContainEqual({ method: "gear.range", args: [0, 9] });
    expect(await oddClient.setDefaultGear(GEAR_ID)).toEqual({ data: null, error: null });
    expect(await oddClient.deleteGear(GEAR_ID, USER_A)).toEqual({ error: null });
  });
});

describe("Supabase sync client adapter (profile)", () => {
  it("updates the owner profile row with id filter and reads own row via maybeSingle", async () => {
    const updated = [{ id: USER_A, updated_at: "2026-12-20T12:00:00+00:00" }];
    const seed = {
      id: USER_A,
      handle: "ada_ab12",
      display_name: "Ada",
      weight_kg: 68.5,
      ftp_w: 240,
      units: "imperial",
      visibility: "friends",
      leaderboard_opt_out: false,
      appearance: {},
      created_at: "2026-12-01T09:00:00+00:00",
      updated_at: "2026-12-20T12:00:00+00:00",
    };
    const { source, calls } = makeFakeSource({
      profileUpdateResponse: { data: updated, error: null },
      profileGetResponse: { data: seed, error: null },
    });
    const client = createSupabaseSyncClient(source);
    const patch = profilePatch();
    expect(await client.updateProfile(USER_A, patch)).toEqual({ data: updated, error: null });
    expect(await client.getProfile(USER_A)).toEqual({ data: seed, error: null });
    expect(calls).toEqual([
      { method: "from", args: ["profiles"] },
      { method: "profile.update", args: [patch] },
      { method: "profile.update.eq", args: ["id", USER_A] },
      { method: "profile.update.select", args: ["id, updated_at"] },
      { method: "from", args: ["profiles"] },
      { method: "profile.select", args: ["*"] },
      { method: "profile.select.eq", args: ["id", USER_A] },
      { method: "profile.select.maybeSingle", args: [] },
    ]);
  });

  it("passes profile errors through and normalizes missing/non-array payloads", async () => {
    const error = { code: "42501", status: 403, message: "permission denied" };
    const failed = makeFakeSource({
      profileUpdateResponse: { data: null, error },
      profileGetResponse: { data: null, error },
    });
    const client = createSupabaseSyncClient(failed.source);
    expect(await client.updateProfile(USER_A, profilePatch())).toEqual({ data: null, error });
    expect(await client.getProfile(USER_A)).toEqual({ data: null, error });

    const odd = makeFakeSource({
      profileUpdateResponse: { data: { not: "array" }, error: undefined },
      profileGetResponse: { data: undefined, error: undefined },
    });
    const oddClient = createSupabaseSyncClient(odd.source);
    expect(await oddClient.updateProfile(USER_A, profilePatch())).toEqual({
      data: null,
      error: null,
    });
    expect(await oddClient.getProfile(USER_A)).toEqual({ data: null, error: null });
  });
});
