// Supabase Edge Function: idempotently uploads one of the caller's own saved
// activities to Strava. Verifies the user JWT, checks ownership of the cloud
// activity, refreshes/decrypts the connection tokens server-side and calls
// Strava's create-activity endpoint. Writes external_activity_links and
// external_sync_jobs with service_role; returns only status metadata.
import { createClient } from "npm:@supabase/supabase-js@2";
import { processStravaUpload } from "../_shared/strava-worker.ts";
import {
  createSupabaseAdminStore,
  json,
  readServerEnv,
  requireUserId,
} from "../_shared/supabase-store.ts";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const env = readServerEnv();
  if (!env.url || !env.anonKey || !env.serviceKey) {
    return json({ ok: false, error: "not_configured" }, 503);
  }
  if (!env.strava) return json({ ok: false, error: "not_configured" }, 200);
  const userId = await requireUserId(req, env);
  if (!userId) return json({ ok: false, error: "unauthorized" }, 401);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "invalid_input" }, 200);
  }
  const payload =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const activityId =
    typeof payload.activityId === "string" ? payload.activityId.trim().toLowerCase() : "";
  if (!UUID_RE.test(activityId)) {
    return json({ ok: false, error: "invalid_input" }, 200);
  }
  try {
    const admin = createClient(env.url, env.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const outcome = await processStravaUpload({
      store: createSupabaseAdminStore(admin),
      userId,
      activityId,
      config: env.strava,
      fetchImpl: fetch,
      nowMs: Date.now(),
    });
    if (!outcome.ok && outcome.error === "server_error") {
      return json({ ok: false, error: "server_error" }, 500);
    }
    return json(outcome, 200);
  } catch {
    return json({ ok: false, error: "server_error" }, 500);
  }
});
