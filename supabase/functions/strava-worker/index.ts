// Supabase Edge Function: scheduled Strava upload worker. Claims due queued
// jobs from external_sync_jobs and processes them with service_role (used for
// retries/backoff and recovery when the desktop is closed). Call with the
// service-role bearer token or the optional STRAVA_WORKER_SECRET header; never
// expose the service-role key to the desktop build.
import { createClient } from "npm:@supabase/supabase-js@2";
import { processDueStravaJobs } from "../_shared/strava-worker.ts";
import {
  createSupabaseAdminStore,
  json,
  readServerEnv,
} from "../_shared/supabase-store.ts";

function isAuthorized(req: Request, serviceKey: string): boolean {
  const authorization = req.headers.get("Authorization") ?? "";
  if (serviceKey.length > 0 && authorization === `Bearer ${serviceKey}`) return true;
  const workerSecret = Deno.env.get("STRAVA_WORKER_SECRET") ?? "";
  const provided = req.headers.get("x-caferide-worker-secret") ?? "";
  return workerSecret.length > 0 && provided === workerSecret;
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST" && req.method !== "GET") {
    return json({ ok: false, error: "method_not_allowed" }, 405);
  }
  const env = readServerEnv();
  if (!env.url || !env.serviceKey) {
    return json({ ok: false, error: "not_configured" }, 503);
  }
  if (!isAuthorized(req, env.serviceKey)) {
    return json({ ok: false, error: "unauthorized" }, 401);
  }
  if (!env.strava) return json({ ok: false, error: "not_configured" }, 503);
  try {
    const admin = createClient(env.url, env.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const summary = await processDueStravaJobs({
      store: createSupabaseAdminStore(admin),
      config: env.strava,
      fetchImpl: fetch,
      nowMs: Date.now(),
      limit: 20,
    });
    return json({ ok: true, ...summary }, 200);
  } catch {
    return json({ ok: false, error: "server_error" }, 500);
  }
});
