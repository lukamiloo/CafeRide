// Supabase Edge Function: disconnects the caller's own Strava connection by
// deleting the encrypted token row and cancelling queued/running upload jobs
// (service_role). Idempotent; requires the caller's Supabase user JWT.
import { createClient } from "npm:@supabase/supabase-js@2";
import { disconnectStravaAccount } from "../_shared/strava-worker.ts";
import {
  createSupabaseAdminStore,
  json,
  readServerEnv,
  requireUserId,
} from "../_shared/supabase-store.ts";

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);
  const env = readServerEnv();
  if (!env.url || !env.anonKey || !env.serviceKey) {
    return json({ ok: false, error: "not_configured" }, 503);
  }
  const userId = await requireUserId(req, env);
  if (!userId) return json({ ok: false, error: "unauthorized" }, 401);
  try {
    const admin = createClient(env.url, env.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    await disconnectStravaAccount({
      store: createSupabaseAdminStore(admin),
      userId,
      provider: "strava",
    });
    return json({ ok: true }, 200);
  } catch {
    return json({ ok: false, error: "server_error" }, 500);
  }
});
