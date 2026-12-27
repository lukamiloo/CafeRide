// Thin adapter from the authenticated @supabase/supabase-js client (owned by
// auth-service.ts in Electron main) to the StravaCloudClient surface used by
// strava-service.ts. Reads use the owner-scoped RPC/RLS paths (connection
// metadata via list_external_connections(), own external_activity_links);
// OAuth exchange/upload/disconnect invoke server-side Edge Functions with the
// signed-in rider's JWT. The desktop client never holds Strava tokens, the
// Strava client secret, token encryption keys or the service-role key.
import type { StravaCloudClient, StravaCloudResponse } from "./strava-service";

interface SupabaseResult {
  data?: unknown;
  error?: unknown;
}

interface SupabaseLinksFilter {
  eq(column: string, value: string): PromiseLike<SupabaseResult>;
}

interface SupabaseLinksTable {
  select(columns: string): {
    eq(column: string, value: string): SupabaseLinksFilter;
  };
}

interface SupabaseFunctionsSource {
  invoke(
    name: string,
    options: { body?: unknown },
  ): Promise<{ data?: unknown; error?: unknown }>;
}

interface SupabaseStravaSource {
  rpc(fn: "list_external_connections"): PromiseLike<SupabaseResult>;
  from(table: "external_activity_links"): SupabaseLinksTable;
  functions: SupabaseFunctionsSource;
}

function wrap(result: SupabaseResult): StravaCloudResponse {
  return { data: result.data ?? null, error: result.error ?? null };
}

export function createSupabaseStravaClient(source: unknown): StravaCloudClient {
  const db = source as SupabaseStravaSource;
  return {
    async listConnections() {
      return wrap(await db.rpc("list_external_connections"));
    },
    async listActivityLinks(userId: string) {
      const result = await db
        .from("external_activity_links")
        .select("*")
        .eq("provider", "strava")
        .eq("user_id", userId);
      return wrap(result);
    },
    async invokeFunction(name, body) {
      try {
        const result = await db.functions.invoke(name, { body });
        return wrap({ data: result?.data, error: result?.error });
      } catch (error) {
        return { data: null, error };
      }
    },
  };
}
