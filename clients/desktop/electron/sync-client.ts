// Thin adapter from the authenticated @supabase/supabase-js client (owned by
// auth-service.ts in Electron main) to the SyncCloudClient surface used by
// sync-service.ts. The client carries the rider's JWT automatically, so every
// query runs under owner-only RLS: uploads use upsert on the UUID primary key
// and reads explicitly filter user_id = the signed-in rider (RLS alone would
// also expose friends' public/friends-visible rides).
import type { SyncCloudClient } from "./sync-service";
import type { CloudActivityUpsertRow } from "./sync-mapping";

interface SupabaseResult {
  data?: unknown;
  error?: unknown;
}

export interface SupabaseActivitiesTable {
  upsert(
    rows: CloudActivityUpsertRow[],
    options: { onConflict: string },
  ): { select(columns: string): PromiseLike<SupabaseResult> };
  select(columns: string): {
    eq(column: string, value: string): {
      order(column: string, options: { ascending: boolean }): {
        order(column: string, options: { ascending: boolean }): {
          range(from: number, to: number): PromiseLike<SupabaseResult>;
        };
      };
    };
  };
}

export interface SupabaseActivitiesSource {
  from(table: "activities"): SupabaseActivitiesTable;
}

export function createSupabaseSyncClient(source: unknown): SyncCloudClient {
  const db = source as SupabaseActivitiesSource;
  return {
    async upsertActivities(rows) {
      const result = await db
        .from("activities")
        .upsert(rows, { onConflict: "id" })
        .select("id, updated_at");
      return {
        data: Array.isArray(result.data)
          ? (result.data as Array<{ id?: unknown; updated_at?: unknown }>)
          : null,
        error: result.error ?? null,
      };
    },
    async listActivitiesPage({ userId, limit, offset }) {
      const safeLimit = Math.max(1, Math.floor(limit));
      const safeOffset = Math.max(0, Math.floor(offset));
      const result = await db
        .from("activities")
        .select("*")
        .eq("user_id", userId)
        .order("started_at", { ascending: false })
        .order("id", { ascending: false })
        .range(safeOffset, safeOffset + safeLimit - 1);
      return {
        data: Array.isArray(result.data) ? result.data : null,
        error: result.error ?? null,
      };
    },
  };
}
