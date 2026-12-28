// Static contracts for Step 9 Strava upload-only integration: main-only token/
// service-role boundary, sandbox-safe preload literals, post-ride prompt
// wiring after successful ride saves (never discard), Account/History UI
// placement, local SQLite migration v6, Edge Function scaffold security and
// CSS/motion/accessibility rules.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererSrc = (relative: string): string =>
  readFileSync(path.resolve(here, "../../src", relative), "utf8");
const repoFile = (relative: string): string =>
  readFileSync(path.resolve(here, "../../../..", relative), "utf8");
const repoExists = (relative: string): boolean =>
  existsSync(path.resolve(here, "../../../..", relative));

const preloadTs = repoFile("clients/desktop/electron/preload.ts");
const hudContractTs = repoFile("clients/desktop/electron/hud-contract.ts");
const desktopMainTs = repoFile("clients/desktop/electron/main.ts");
const stravaServiceTs = repoFile("clients/desktop/electron/strava-service.ts");
const stravaRuntimeTs = repoFile("clients/desktop/electron/strava-runtime.ts");
const stravaClientTs = repoFile("clients/desktop/electron/strava-client.ts");
const stravaConfigTs = repoFile("clients/desktop/electron/strava-config.ts");
const stravaContractTs = repoFile("clients/desktop/electron/strava-contract.ts");
const localStoreTs = repoFile("clients/desktop/electron/local-store.ts");
const accountViewTs = rendererSrc("screens/bike-locker/account-view.ts");
const historyViewTs = rendererSrc("screens/bike-locker/history-view.ts");
const promptTs = rendererSrc("screens/ride/strava-upload-prompt.ts");
const rideTs = rendererSrc("screens/ride.ts");
const rendererMainTs = rendererSrc("main.ts");
const lockerCss = rendererSrc("styles/bike-locker.css");

describe("Strava IPC / main-process ownership", () => {
  it("exposes a typed sandbox-safe strava bridge with literal channels and no secrets", () => {
    for (const [name, channel] of [
      ["GET_STATE", "strava:get-state"],
      ["REFRESH", "strava:refresh"],
      ["CONNECT", "strava:connect"],
      ["CANCEL_CONNECT", "strava:cancel-connect"],
      ["DISCONNECT", "strava:disconnect"],
      ["UPLOAD", "strava:upload"],
      ["RETRY", "strava:retry"],
      ["CHANGED", "strava:changed"],
    ] as const) {
      expect(preloadTs).toContain(`const CH_STRAVA_${name}: StravaChannel = "${channel}";`);
    }
    expect(preloadTs).toContain("ipcRenderer.invoke(CH_STRAVA_UPLOAD, activityId)");
    expect(preloadTs).toContain("ipcRenderer.invoke(CH_STRAVA_RETRY, activityId)");
    expect(preloadTs).toContain("ipcRenderer.removeListener(CH_STRAVA_CHANGED, listener)");
    expect(preloadTs).toContain("strava,\n};");
    expect(preloadTs).not.toMatch(/service_role|SERVICE_ROLE|safeStorage|refresh_token|client_secret/);
    expect(hudContractTs).toContain("strava: CaferideStravaBridge;");
    expect(stravaContractTs).toContain("export const STRAVA_CHANNELS");
    expect(stravaContractTs).toContain("export interface CaferideStravaBridge");
    expect(stravaContractTs).toContain("normalizeStravaActivityId");
    expect(stravaContractTs).not.toMatch(/access_token|refresh_token|client_secret/);
  });

  it("keeps Edge Function calls, Supabase client and OAuth launch in Electron main", () => {
    expect(stravaRuntimeTs).toContain("ipcMain.handle");
    expect(stravaRuntimeTs).toContain("options.authService.getCloudClient()");
    expect(stravaRuntimeTs).toContain("createSupabaseStravaClient");
    expect(stravaRuntimeTs).toContain("shell.openExternal");
    expect(stravaRuntimeTs).not.toMatch(/service_role|SERVICE_ROLE|STRAVA_CLIENT_SECRET|STRAVA_TOKEN_ENCRYPTION_KEY/);
    expect(stravaClientTs).toContain('.rpc("list_external_connections")');
    expect(stravaClientTs).toContain('.from("external_activity_links")');
    expect(stravaClientTs).toContain('.eq("provider", "strava")');
    expect(stravaClientTs).toContain('.eq("user_id", userId)');
    expect(stravaClientTs).toContain("db.functions.invoke(name, { body })");
    expect(stravaClientTs).not.toMatch(/service_role|access_token|refresh_token|anon_key/i);
    expect(stravaServiceTs).not.toMatch(/from ["']electron["']/);
    expect(stravaServiceTs).not.toMatch(
      /SUPABASE_SERVICE_ROLE_KEY|STRAVA_CLIENT_SECRET|STRAVA_TOKEN_ENCRYPTION_KEY|createClient|anonKey|process\.env/,
    );
    expect(stravaServiceTs).toContain("STRAVA_UPLOAD_CHANNELS");
    expect(stravaServiceTs).toContain("LoopbackCallbackServer");
    expect(stravaServiceTs).toContain("query.state !== flow.state");
    expect(stravaServiceTs).toContain("listExternalUploads");
    expect(stravaServiceTs).toContain("upsertExternalUploadIntent");
    expect(stravaServiceTs).toContain("cancelPendingExternalUploads");
    expect(stravaConfigTs).toContain("CAFERIDE_STRAVA_CLIENT_ID");
    expect(stravaConfigTs).not.toMatch(/client_secret|service_role|access_token/i);
    expect(desktopMainTs).toContain("registerStravaIpc({");
    expect(desktopMainTs).toContain("stravaRuntime?.handleAuthState(state)");
    expect(desktopMainTs).toContain("stravaRuntime?.dispose()");
    expect(desktopMainTs).toContain("STRAVA_CHANNELS.changed");
    expect(localStoreTs).toContain('name: "external_uploads"');
    expect(localStoreTs).toContain("CREATE TABLE external_uploads");
    expect(localStoreTs).toContain("version: 6,");
    // Existing cloud schema is reused; no new cloud migration was added.
    expect(repoExists("supabase/migrations/0005_strava.sql")).toBe(false);
    expect(repoFile("supabase/migrations/0003_rpcs.sql")).toContain("list_external_connections");
  });
});

describe("Strava post-ride prompt wiring", () => {
  it("prompts only after activities:record succeeds and never on discard/exit-without-saving", () => {
    expect(rideTs).toContain("onRideSaved?(activity: LocalActivity): void;");
    const recordBlock = rideTs.slice(rideTs.indexOf("private recordActivity("));
    expect(recordBlock).toContain("if (!result.ok)");
    expect(recordBlock).toContain("this.callbacks.onRideSaved?.(result.activity)");
    expect(rendererMainTs).toContain("onRideSaved: (activity) =>");
    expect(rendererMainTs).toContain("void stravaPrompt.onRideSaved(activity)");
    // Discard/skip paths never call onRideSaved; prompt's own gate requires connected.
    expect(promptTs).toContain("state.configured === true");
    expect(promptTs).toContain('state.status === "signed_in"');
    expect(promptTs).toContain("state.connected === true");
    expect(promptTs).toContain('state.connection.status === "active"');
    expect(promptTs).toContain("this.prompted.has(id)");
    expect(promptTs).toContain("stravaPromptMode");
    expect(promptTs).toContain('"auto"');
    expect(promptTs).toContain('"skip"');
    expect(accountViewTs).toContain('data-strava-prompt-mode');
    expect(accountViewTs).toContain("data-strava-prompt-hint");
    expect(promptTs).toContain('"strava-prompt-skip"');
    expect(promptTs).toContain('"strava-prompt-upload"');
    expect(promptTs).toContain("Upload to Strava");
    expect(promptTs).toContain('title: "Uploaded to Strava"');
    expect(promptTs).toContain('title: "Couldn\'t upload to Strava"');
    expect(promptTs).not.toMatch(/@supabase|service_role|access_token|refresh_token/);
    expect(rendererMainTs).toContain("if (stravaPrompt.handleEscape()) return;");
    expect(rendererMainTs).toContain("stravaPrompt.dispose()");
    expect(promptTs).toContain("strava-upload-overlay");
    expect(lockerCss).toContain(".strava-upload-overlay { z-index: 120; }");
  });
});

describe("Strava UI in Bike Locker Account + History", () => {
  it("adds connection management to Account with honest local-only/unavailable copy", () => {
    expect(accountViewTs).toContain("localStravaBridge()");
    expect(accountViewTs).toContain("stravaAccountModel");
    expect(accountViewTs).toContain("data-strava-card");
    expect(accountViewTs).toContain('data-strava-action="connect"');
    expect(accountViewTs).toContain('data-strava-action="cancel"');
    expect(accountViewTs).toContain('data-strava-action="disconnect"');
    expect(accountViewTs).toContain('data-strava-action="retry"');
    expect(accountViewTs).toContain("Strava upload is optional after you sign in");
    expect(accountViewTs).toContain("Strava tokens stay encrypted on the CafeRide server");
    expect(accountViewTs).toContain("role=\"alert\"");
    expect(accountViewTs).toContain("aria-live");
    expect(historyViewTs).toContain("localStravaBridge()");
    expect(historyViewTs).toContain("buildStravaDetail");
    expect(historyViewTs).toContain("data-strava-action");
    expect(historyViewTs).toContain("ride-strava");
    expect(lockerCss).toContain(".strava-card");
    expect(lockerCss).toContain(".ride-strava");
    expect(lockerCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(lockerCss).toContain(".strava-upload-overlay .modal-actions button { transition: none; }");
    expect(lockerCss).toMatch(/@media \(max-width: 680px\)[\s\S]*\.strava-actions \{ flex-direction: column/);
  });

  it("keeps the renderer free of Supabase/tokens/network calls", () => {
    const rendererPkg = JSON.parse(repoFile("clients/renderer/package.json")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(rendererPkg.dependencies ?? {}).not.toHaveProperty("@supabase/supabase-js");
    expect(rendererPkg.devDependencies ?? {}).not.toHaveProperty("@supabase/supabase-js");
    for (const source of [
      rendererSrc("app/strava-bridge.ts"),
      rendererSrc("screens/bike-locker/strava-model.ts"),
      promptTs,
    ]) {
      expect(source).not.toMatch(
        /@supabase|safeStorage|ipcRenderer|service_role|access_token|refresh_token/i,
      );
      expect(source).not.toMatch(/\bfetch\(/);
    }
  });
});

describe("Strava server scaffold (Edge Functions)", () => {
  it("ships connect/upload/disconnect/worker functions with service-role-only secrets", () => {
    for (const file of [
      "supabase/functions/_shared/strava-core.ts",
      "supabase/functions/_shared/strava-worker.ts",
      "supabase/functions/_shared/supabase-store.ts",
      "supabase/functions/strava-connect/index.ts",
      "supabase/functions/strava-upload/index.ts",
      "supabase/functions/strava-disconnect/index.ts",
      "supabase/functions/strava-worker/index.ts",
    ]) {
      expect(repoExists(file), file).toBe(true);
    }
    const core = repoFile("supabase/functions/_shared/strava-core.ts");
    expect(core).toContain("AES-GCM");
    expect(core).toContain("encryptProviderToken");
    expect(core).toContain("decryptProviderToken");
    expect(core).toContain('const STRAVA_SCOPES = ["activity:write", "read"]');
    expect(core).toContain("ExternalProviderMapper");
    expect(core).toContain("getExternalProviderMapper");
    expect(core).toContain("trainingpeaks");
    expect(core).not.toContain("activity:read_all");
    const worker = repoFile("supabase/functions/_shared/strava-worker.ts");
    expect(worker).toContain("processStravaUpload");
    expect(worker).toContain("reconnect_required");
    expect(worker).toContain("computeStravaBackoffSeconds");
    const store = repoFile("supabase/functions/_shared/supabase-store.ts");
    expect(store).toContain("external_activity_links");
    expect(store).toContain("SUPABASE_SERVICE_ROLE_KEY");
    expect(store).toContain("STRAVA_TOKEN_ENCRYPTION_KEY");
    expect(store).toContain("STRAVA_CLIENT_SECRET");
    expect(store).toContain("requireUserId");
    expect(store).toContain("createSupabaseAdminStore");
    const upload = repoFile("supabase/functions/strava-upload/index.ts");
    expect(upload).toContain("requireUserId");
    expect(upload).toContain("processStravaUpload");
    const connect = repoFile("supabase/functions/strava-connect/index.ts");
    expect(connect).toContain("connectStravaAccount");
    expect(connect).toContain("requireUserId");
    const workerEntry = repoFile("supabase/functions/strava-worker/index.ts");
    expect(workerEntry).toContain("STRAVA_WORKER_SECRET");
    expect(workerEntry).toContain("processDueStravaJobs");
  });

  it("never references service-role keys from renderer or desktop config files", () => {
    for (const file of [
      "clients/desktop/electron/strava-service.ts",
      "clients/desktop/electron/strava-runtime.ts",
      "clients/desktop/electron/strava-client.ts",
      "clients/desktop/electron/strava-config.ts",
      "clients/desktop/electron/preload.ts",
    ]) {
      expect(repoFile(file), file).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY|sb_secret_/);
    }
    const rendererFiles = [
      "app/strava-bridge.ts",
      "screens/bike-locker/strava-model.ts",
      "screens/ride/strava-upload-prompt.ts",
      "main.ts",
      "screens/ride.ts",
    ];
    for (const file of rendererFiles) {
      expect(rendererSrc(file), file).not.toMatch(/SUPABASE_SERVICE_ROLE_KEY|STRAVA_TOKEN_ENCRYPTION_KEY|STRAVA_CLIENT_SECRET/);
    }
  });
});
