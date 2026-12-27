// Supabase Edge Function: exchanges a one-time Strava authorization code for
// tokens, encrypts them with STRAVA_TOKEN_ENCRYPTION_KEY and stores the
// connection (service_role). Requires the caller's Supabase user JWT; never
// returns token material.
import { createClient } from "npm:@supabase/supabase-js@2";
import { connectStravaAccount } from "../_shared/strava-worker.ts";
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
  if (!env.strava) return json({ ok: false, error: "not_configured" }, 503);
  const userId = await requireUserId(req, env);
  if (!userId) return json({ ok: false, error: "unauthorized" }, 401);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, error: "provider_rejected" }, 200);
  }
  const payload =
    typeof body === "object" && body !== null && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const code = typeof payload.code === "string" ? payload.code : "";
  const redirectUri = typeof payload.redirectUri === "string" ? payload.redirectUri : "";
  try {
    const admin = createClient(env.url, env.serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
    const outcome = await connectStravaAccount({
      store: createSupabaseAdminStore(admin),
      userId,
      code,
      redirectUri,
      config: env.strava,
      fetchImpl: fetch,
      nowMs: Date.now(),
    });
    return json(outcome, 200);
  } catch {
    return json({ ok: false, error: "server_error" }, 500);
  }
});
