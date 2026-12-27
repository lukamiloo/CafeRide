// Thin adapter from the authenticated @supabase/supabase-js client (owned by
// auth-service.ts in Electron main) to the SyncCloudClient surface used by
// sync-service.ts. The client carries the rider's JWT automatically, so every
// query runs under owner-only RLS: uploads use upsert on the UUID primary key
// and reads explicitly filter user_id = the signed-in rider (RLS alone would
// also expose friends' public/friends-visible rides).
//
// Gear uses the same owner-only table conventions plus the set_default_gear
// RPC to switch the default atomically (the cloud has a one-default-per-user
// unique index that a plain upsert could trip over).
import type { SyncCloudClient } from "./sync-service";
import type {
  CloudActivityUpsertRow,
  CloudGearUpsertRow,
  CloudProfileUpdateRow,
} from "./sync-mapping";

interface SupabaseResult {
  data?: unknown;
  error?: unknown;
}

interface SupabaseFilteredDelete {
  eq(column: string, value: string): {
    eq(column: string, value: string): PromiseLike<SupabaseResult>;
  };
}

interface SupabaseGearUpdates {
  update(patch: { mileage_m: number }): {
    eq(column: string, value: string): {
      eq(column: string, value: string): {
        select(columns: string): PromiseLike<SupabaseResult>;
      };
    };
  };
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

export interface SupabaseGearTable extends SupabaseGearUpdates {
  upsert(
    rows: CloudGearUpsertRow[],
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
  delete(): SupabaseFilteredDelete;
}

export interface SupabaseProfilesTable {
  update(
    patch: CloudProfileUpdateRow,
  ): {
    eq(column: string, value: string): {
      select(columns: string): PromiseLike<SupabaseResult>;
    };
  };
  select(columns: string): {
    eq(column: string, value: string): {
      maybeSingle(): PromiseLike<SupabaseResult>;
    };
  };
}

export interface SupabaseActivitiesSource {
  from(table: "activities"): SupabaseActivitiesTable;
  from(table: "gear"): SupabaseGearTable;
  from(table: "profiles"): SupabaseProfilesTable;
  rpc(fn: "set_default_gear", args: { p_gear_id: string }): PromiseLike<SupabaseResult>;
}

function safeLimit(limit: number): number {
  return Math.max(1, Math.floor(limit));
}

function safeOffset(offset: number): number {
  return Math.max(0, Math.floor(offset));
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
      const result = await db
        .from("activities")
        .select("*")
        .eq("user_id", userId)
        .order("started_at", { ascending: false })
        .order("id", { ascending: false })
        .range(safeOffset(offset), safeOffset(offset) + safeLimit(limit) - 1);
      return {
        data: Array.isArray(result.data) ? result.data : null,
        error: result.error ?? null,
      };
    },
    async upsertGear(rows) {
      const result = await db
        .from("gear")
        .upsert(rows, { onConflict: "id" })
        .select("id, updated_at");
      return {
        data: Array.isArray(result.data)
          ? (result.data as Array<{ id?: unknown; updated_at?: unknown }>)
          : null,
        error: result.error ?? null,
      };
    },
    async setDefaultGear(gearId) {
      const result = await db.rpc("set_default_gear", { p_gear_id: gearId });
      return { data: result.data ?? null, error: result.error ?? null };
    },
    async deleteGear(gearId, userId) {
      const result = await db.from("gear").delete().eq("id", gearId).eq("user_id", userId);
      return { error: result.error ?? null };
    },
    async listGearPage({ userId, limit, offset }) {
      const result = await db
        .from("gear")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .range(safeOffset(offset), safeOffset(offset) + safeLimit(limit) - 1);
      return {
        data: Array.isArray(result.data) ? result.data : null,
        error: result.error ?? null,
      };
    },
    async updateGearMileage({ gearId, userId, mileageM }) {
      const result = await db
        .from("gear")
        .update({ mileage_m: mileageM })
        .eq("id", gearId)
        .eq("user_id", userId)
        .select("id, updated_at");
      return {
        data: Array.isArray(result.data)
          ? (result.data as Array<{ id?: unknown; updated_at?: unknown }>)
          : null,
        error: result.error ?? null,
      };
    },
    // Owner-scoped profile UPDATE through RLS (profiles_update_own). Returns
    // the updated row's id/updated_at; an empty array means no row matched.
    async updateProfile(userId, row) {
      const result = await db
        .from("profiles")
        .update(row)
        .eq("id", userId)
        .select("id, updated_at");
      return {
        data: Array.isArray(result.data)
          ? (result.data as Array<{ id?: unknown; updated_at?: unknown }>)
          : null,
        error: result.error ?? null,
      };
    },
    async getProfile(userId) {
      const result = await db
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .maybeSingle();
      return {
        data: result.data ?? null,
        error: result.error ?? null,
      };
    },
  };
}
