// Deno Edge Function glue: env config, user-JWT verification and a service-role
// Supabase adapter implementing StravaAdminStore. This file is only imported
// by Edge Function entrypoints (never by the desktop app); service-role and
// Strava secrets stay in server environment variables.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import type {
  StravaActivityDbRow,
  StravaAdminStore,
  StravaConnectionDbRow,
  StravaJobDbRow,
  StravaJobPatch,
  StravaLinkDbRow,
  StravaServerConfig,
} from "./strava-worker.ts";

export interface ServerEnv {
  url: string;
  anonKey: string;
  serviceKey: string;
  strava: StravaServerConfig | null;
}

export function readServerEnv(): ServerEnv {
  const url = Deno.env.get("SUPABASE_URL") ?? "";
  const anonKey =
    Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SB_PUBLISHABLE_KEY") ?? "";
  const serviceKey =
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SB_SECRET_KEY") ?? "";
  const clientId = Deno.env.get("STRAVA_CLIENT_ID") ?? "";
  const clientSecret = Deno.env.get("STRAVA_CLIENT_SECRET") ?? "";
  const encryptionKey = Deno.env.get("STRAVA_TOKEN_ENCRYPTION_KEY") ?? "";
  const allowedRedirectUri = Deno.env.get("STRAVA_REDIRECT_URI") ?? null;
  const strava: StravaServerConfig | null =
    clientId && clientSecret && encryptionKey.length >= 16
      ? { clientId, clientSecret, encryptionKey, allowedRedirectUri }
      : null;
  return { url, anonKey, serviceKey, strava };
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function requireUserId(
  req: Request,
  env: Pick<ServerEnv, "url" | "anonKey">,
): Promise<string | null> {
  const authorization = req.headers.get("Authorization") ?? "";
  if (!env.url || !env.anonKey || !authorization.startsWith("Bearer ")) return null;
  const token = authorization.slice("Bearer ".length).trim();
  if (token.length === 0) return null;
  try {
    const userClient = createClient(env.url, env.anonKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data, error } = await userClient.auth.getUser(token);
    if (error || !data.user?.id) return null;
    return data.user.id;
  } catch {
    return null;
  }
}

function errorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string") return message;
  }
  return "database error";
}

export function createSupabaseAdminStore(supabase: SupabaseClient): StravaAdminStore {
  const fail = (context: string, error: unknown): never => {
    throw new Error(`${context}: ${errorMessage(error)}`);
  };
  return {
    async upsertConnection(input) {
      const { data, error } = await supabase
        .from("external_connections")
        .upsert(
          {
            user_id: input.user_id,
            provider: input.provider,
            provider_user_id: input.provider_user_id,
            access_token_encrypted: input.access_token_encrypted,
            refresh_token_encrypted: input.refresh_token_encrypted,
            expires_at: input.expires_at,
            scopes: input.scopes,
            status: input.status,
            metadata: input.metadata ?? {},
            last_sync_at: input.last_sync_at ?? null,
          },
          { onConflict: "user_id,provider" },
        )
        .select("*")
        .single();
      if (error || !data) return fail("upsert connection", error);
      return data as StravaConnectionDbRow;
    },
    async getConnection(userId, provider) {
      const { data, error } = await supabase
        .from("external_connections")
        .select("*")
        .eq("user_id", userId)
        .eq("provider", provider)
        .maybeSingle();
      if (error) return fail("get connection", error);
      return (data as StravaConnectionDbRow | null) ?? null;
    },
    async updateConnection(id, patch) {
      const { error } = await supabase.from("external_connections").update(patch).eq("id", id);
      if (error) return fail("update connection", error);
    },
    async deleteConnection(userId, provider) {
      const { error } = await supabase
        .from("external_connections")
        .delete()
        .eq("user_id", userId)
        .eq("provider", provider);
      if (error) return fail("delete connection", error);
    },
    async getProfileVisibility(userId) {
      const { data, error } = await supabase
        .from("profiles")
        .select("visibility")
        .eq("id", userId)
        .maybeSingle();
      if (error) return fail("get profile visibility", error);
      const visibility = (data as { visibility?: unknown } | null)?.visibility;
      return typeof visibility === "string" ? visibility : null;
    },
    async getActivity(activityId, userId) {
      const { data, error } = await supabase
        .from("activities")
        .select(
          "id,user_id,started_at,duration_s,distance_m,elevation_gain_m,avg_power_w,avg_hr_bpm,avg_cadence_rpm,workout_name,route_name,summary_json,visibility",
        )
        .eq("id", activityId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) return fail("get activity", error);
      return (data as StravaActivityDbRow | null) ?? null;
    },
    async getLink(activityId, provider) {
      const { data, error } = await supabase
        .from("external_activity_links")
        .select("*")
        .eq("activity_id", activityId)
        .eq("provider", provider)
        .maybeSingle();
      if (error) return fail("get activity link", error);
      return (data as StravaLinkDbRow | null) ?? null;
    },
    async upsertLink(input) {
      const { error } = await supabase
        .from("external_activity_links")
        .upsert(
          {
            user_id: input.user_id,
            activity_id: input.activity_id,
            provider: input.provider,
            external_activity_id: input.external_activity_id,
            uploaded_at: input.uploaded_at,
            status: input.status,
            last_error: input.last_error,
          },
          { onConflict: "activity_id,provider" },
        );
      if (error) return fail("upsert activity link", error);
    },
    async getJob(provider, activityId, kind) {
      const { data, error } = await supabase
        .from("external_sync_jobs")
        .select("*")
        .eq("provider", provider)
        .eq("activity_id", activityId)
        .eq("kind", kind)
        .maybeSingle();
      if (error) return fail("get sync job", error);
      return (data as StravaJobDbRow | null) ?? null;
    },
    async createJob(input) {
      const { data, error } = await supabase
        .from("external_sync_jobs")
        .insert({
          user_id: input.user_id,
          activity_id: input.activity_id,
          provider: input.provider,
          kind: input.kind,
          status: input.status,
          attempts: input.attempts,
          max_attempts: input.max_attempts,
          next_attempt_at: input.next_attempt_at,
          last_error: input.last_error,
          payload: input.payload ?? {},
        })
        .select("*")
        .single();
      if (error || !data) return fail("create sync job", error);
      return data as StravaJobDbRow;
    },
    async updateJob(id, patch: StravaJobPatch) {
      const { error } = await supabase.from("external_sync_jobs").update(patch).eq("id", id);
      if (error) return fail("update sync job", error);
    },
    async claimJob(id, attempts) {
      const { data, error } = await supabase
        .from("external_sync_jobs")
        .update({ status: "running", attempts })
        .eq("id", id)
        .eq("status", "queued")
        .select("id");
      if (error) return fail("claim sync job", error);
      return Array.isArray(data) && data.length > 0;
    },
    async cancelJobsForUser(userId, provider) {
      const { error } = await supabase
        .from("external_sync_jobs")
        .update({ status: "cancelled", last_error: "disconnected" })
        .eq("user_id", userId)
        .eq("provider", provider)
        .in("status", ["queued", "running"]);
      if (error) return fail("cancel sync jobs", error);
    },
    async listDueJobs(provider, nowIso, limit) {
      const { data, error } = await supabase
        .from("external_sync_jobs")
        .select("*")
        .eq("provider", provider)
        .eq("status", "queued")
        .lte("next_attempt_at", nowIso)
        .order("next_attempt_at", { ascending: true })
        .limit(limit);
      if (error) return fail("list due sync jobs", error);
      return Array.isArray(data) ? (data as StravaJobDbRow[]) : [];
    },
  };
}
