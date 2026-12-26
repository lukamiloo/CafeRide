// Adapter tests for createSupabaseSyncClient: verifies the exact PostgREST
// calls (upsert onConflict id + returning id/updated_at; own-row select with
// user_id filter, deterministic ordering and inclusive range pagination) and
// that errors are passed through untouched for the sync service to classify.
import { describe, expect, it } from "vitest";
import { createSupabaseSyncClient } from "../../../desktop/electron/sync-client";
import type { CloudActivityUpsertRow } from "../../../desktop/electron/sync-mapping";

const USER_A = "11111111-1111-4111-8111-111111111111";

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
    source: "caferide",
    is_historic: false,
    summary_json: { kind: "workout", completed: true },
  };
}

function makeFakeSource(options: {
  upsertResponse?: { data?: unknown; error?: unknown };
  listResponse?: { data?: unknown; error?: unknown };
} = {}) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const chain = {
    select(columns: string) {
      calls.push({ method: "select", args: [columns] });
      return {
        eq(column: string, value: string) {
          calls.push({ method: "eq", args: [column, value] });
          return {
            order(column: string, opts: { ascending: boolean }) {
              calls.push({ method: "order", args: [column, opts] });
              return {
                order(column2: string, opts2: { ascending: boolean }) {
                  calls.push({ method: "order", args: [column2, opts2] });
                  return {
                    range(from: number, to: number) {
                      calls.push({ method: "range", args: [from, to] });
                      return Promise.resolve(
                        options.listResponse ?? { data: [], error: null },
                      );
                    },
                  };
                },
              };
            },
          };
        },
      };
    },
  };
  const source = {
    from(table: "activities") {
      calls.push({ method: "from", args: [table] });
      return {
        upsert(rows: CloudActivityUpsertRow[], opts: { onConflict: string }) {
          calls.push({ method: "upsert", args: [rows, opts] });
          return {
            select(columns: string) {
              calls.push({ method: "upsert.select", args: [columns] });
              return Promise.resolve(options.upsertResponse ?? { data: [], error: null });
            },
          };
        },
        select: chain.select,
      };
    },
  };
  return { source, calls };
}

describe("Supabase sync client adapter", () => {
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
