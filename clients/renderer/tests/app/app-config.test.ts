// Runtime app config parsing/merging, packaged local-only defaults, env
// overrides, validation (including service-role rejection), feature gating and
// no-secret guarantees for the Electron main process.
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_PACKAGED_APP_CONFIG,
  appConfigDiagnostics,
  loadAppConfig,
  normalizeRedirectSetting,
  parseAppConfigJson,
  resolveAppConfig,
} from "../../../desktop/electron/app-config";
import { classifyAnonKey } from "../../../desktop/electron/auth-config";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
const defaultConfigPath = path.resolve(
  repoRoot,
  "clients/desktop/resources/app-config.json",
);
const defaultConfigText = fs.readFileSync(defaultConfigPath, "utf8");
const defaultConfig = JSON.parse(defaultConfigText) as unknown;

function base64Url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function jwt(payload: Record<string, unknown>): string {
  return `${base64Url({ alg: "HS256", typ: "JWT" })}.${base64Url(payload)}.signature`;
}

const ANON_JWT = jwt({ role: "anon", iss: "supabase-demo", exp: 1983812996 });
const SERVICE_JWT = jwt({ role: "service_role", iss: "supabase-demo", exp: 1983812996 });
const LOCAL_URL = "http://127.0.0.1:54321";

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "caferide-app-config-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("packaged default config", () => {
  it("ships local-only defaults in resources/app-config.json with no secrets", () => {
    expect(defaultConfig).toEqual(DEFAULT_PACKAGED_APP_CONFIG);
    expect(defaultConfigText).not.toMatch(/service_role|sb_secret_|SERVICE_ROLE|secret/i);
    expect(JSON.parse(defaultConfigText)).toEqual({
      features: { accounts: false, friends: false, strava: false },
      supabaseUrl: null,
      supabaseAnonKey: null,
      googleEnabled: false,
      stravaClientId: null,
    });
  });

  it("resolves packaged defaults to all features off and unavailable services", () => {
    const config = resolveAppConfig({
      env: {},
      bundledConfig: defaultConfig,
      bundledConfigFound: true,
    });
    expect(config.configFileLoaded).toBe(true);
    expect(config.features).toEqual({ accounts: false, friends: false, strava: false });
    expect(config.supabaseUrl).toBeNull();
    expect(config.supabaseAnonKey).toBeNull();
    expect(config.googleEnabled).toBe(false);
    expect(config.stravaClientId).toBeNull();
    expect(config.auth).toMatchObject({ configured: false, url: null, anonKey: null });
    expect(config.strava).toMatchObject({ configured: false, clientId: null });
    expect(config.effectiveEnv.CAFERIDE_SUPABASE_URL).toBeUndefined();
    expect(config.effectiveEnv.CAFERIDE_SUPABASE_ANON_KEY).toBeUndefined();
    expect(config.effectiveEnv.CAFERIDE_STRAVA_CLIENT_ID).toBeUndefined();
  });

  it("loads resources/app-config.json for packaged builds and ignores it in dev", () => {
    const resourcesPath = tempDir();
    fs.writeFileSync(
      path.join(resourcesPath, "app-config.json"),
      JSON.stringify(DEFAULT_PACKAGED_APP_CONFIG),
      "utf8",
    );
    const packaged = loadAppConfig({ isPackaged: true, resourcesPath, env: {} });
    expect(packaged.configFileLoaded).toBe(true);
    expect(packaged.features.accounts).toBe(false);
    expect(packaged.auth.configured).toBe(false);

    const dev = loadAppConfig({ isPackaged: false, resourcesPath, env: {} });
    expect(dev.configFileLoaded).toBe(false);
    expect(dev.features).toEqual({ accounts: false, friends: false, strava: false });
    expect(dev.auth.configured).toBe(false);
  });

  it("falls back safely when the packaged file is missing or malformed", () => {
    const resourcesPath = tempDir();
    const missing = loadAppConfig({
      isPackaged: true,
      resourcesPath,
      env: { CAFERIDE_SUPABASE_URL: LOCAL_URL, CAFERIDE_SUPABASE_ANON_KEY: ANON_JWT },
    });
    expect(missing.features.accounts).toBe(true);
    expect(missing.diagnostics.some((line) => line.includes("missing_config_file"))).toBe(true);
    expect(missing.diagnostics.join("\n")).not.toContain(ANON_JWT);

    fs.writeFileSync(path.join(resourcesPath, "app-config.json"), "{ not json", "utf8");
    const malformed = loadAppConfig({ isPackaged: true, resourcesPath, env: {} });
    expect(malformed.configFileLoaded).toBe(false);
    expect(malformed.features.accounts).toBe(false);
    expect(malformed.diagnostics.some((line) => line.includes("invalid_json"))).toBe(true);
    expect(parseAppConfigJson("{")).toEqual({ ok: false, reason: "invalid_json" });
  });
});

describe("config file parsing and merging", () => {
  it("accepts a full cloud-enabled config and resolves auth + Strava services", () => {
    const config = resolveAppConfig({
      env: {},
      bundledConfig: {
        features: { accounts: true, friends: true, strava: true },
        supabaseUrl: "https://api.caferide.example/",
        supabaseAnonKey: ANON_JWT,
        googleEnabled: true,
        stravaClientId: "12345",
        supabaseRedirectUrl: "http://127.0.0.1:43117/callback",
        stravaRedirectUrl: "http://127.0.0.1:43210/strava/cb",
      },
      bundledConfigFound: true,
    });
    expect(config.features).toEqual({ accounts: true, friends: true, strava: true });
    expect(config.supabaseUrl).toBe("https://api.caferide.example");
    expect(config.supabaseAnonKey).toBe(ANON_JWT);
    expect(config.googleEnabled).toBe(true);
    expect(config.stravaClientId).toBe("12345");
    expect(config.supabaseRedirectUrl).toBe("http://127.0.0.1:43117/callback");
    expect(config.stravaRedirectUrl).toBe("http://127.0.0.1:43210/strava/cb");
    expect(config.auth).toMatchObject({
      configured: true,
      url: "https://api.caferide.example",
      anonKey: ANON_JWT,
      googleEnabled: true,
      reason: "ok",
    });
    expect(config.auth.redirect).toEqual({ host: "127.0.0.1", port: 43117, path: "/callback" });
    expect(config.strava).toMatchObject({
      configured: true,
      clientId: "12345",
      reason: "ok",
    });
    expect(config.strava.redirect).toEqual({ host: "127.0.0.1", port: 43210, path: "/strava/cb" });
    expect(config.effectiveEnv.CAFERIDE_SUPABASE_URL).toBe("https://api.caferide.example");
    expect(config.effectiveEnv.CAFERIDE_SUPABASE_ANON_KEY).toBe(ANON_JWT);
    expect(config.effectiveEnv.CAFERIDE_SUPABASE_GOOGLE_ENABLED).toBe("1");
    expect(config.effectiveEnv.CAFERIDE_STRAVA_CLIENT_ID).toBe("12345");
  });

  it("accepts publishable keys, loopback http URLs and numeric client ids", () => {
    const config = resolveAppConfig({
      env: {},
      bundledConfig: {
        features: { accounts: true, friends: true, strava: true },
        supabaseUrl: "http://127.0.0.1:54321/",
        supabaseAnonKey: "sb_publishable_abc123",
        stravaClientId: 98765,
      },
    });
    expect(config.auth).toMatchObject({
      configured: true,
      url: "http://127.0.0.1:54321",
      anonKey: "sb_publishable_abc123",
    });
    expect(config.strava).toMatchObject({ configured: true, clientId: "98765" });
    expect(classifyAnonKey(config.supabaseAnonKey ?? "")).toBe("anon");
  });

  it("ignores unknown/secret fields and invalid values without throwing", () => {
    const config = resolveAppConfig({
      env: {},
      bundledConfig: {
        features: { accounts: "yes", friends: true, strava: false, bogus: true },
        supabaseUrl: "http://remote.example",
        supabaseAnonKey: "garbage",
        googleEnabled: "true",
        stravaClientId: "abc",
        supabaseRedirectUrl: "https://remote.example/callback",
        serviceRoleKey: "should-never-be-copied",
        secret: "also-never-copied",
      },
      bundledConfigFound: true,
    });
    expect(config.features).toEqual({ accounts: false, friends: false, strava: false });
    expect(config.supabaseUrl).toBeNull();
    expect(config.supabaseAnonKey).toBeNull();
    expect(config.googleEnabled).toBe(false);
    expect(config.stravaClientId).toBeNull();
    expect(config.auth.configured).toBe(false);
    const diagnostics = appConfigDiagnostics(config).join("\n");
    expect(diagnostics).toContain("invalid_url");
    expect(diagnostics).toContain("invalid_key");
    expect(diagnostics).toContain("invalid_strava_client_id");
    expect(diagnostics).toContain("invalid_redirect");
    expect(diagnostics).toContain("invalid_feature_flag");
    expect(diagnostics).toContain("secret_field_ignored");
    expect(diagnostics).not.toContain("should-never-be-copied");
    expect(diagnostics).not.toContain("also-never-copied");
    const serialized = JSON.stringify(config);
    expect(serialized).not.toContain("should-never-be-copied");
    expect(serialized).not.toContain("also-never-copied");
    expect(config).not.toHaveProperty("serviceRoleKey");
    expect(config).not.toHaveProperty("secret");
  });

  it("normalizes redirect settings and rejects non-loopback/plain-http violations", () => {
    expect(normalizeRedirectSetting("http://127.0.0.1:43117/cb")).toBe("http://127.0.0.1:43117/cb");
    expect(normalizeRedirectSetting("http://localhost/cb")).toBe("http://localhost/cb");
    expect(normalizeRedirectSetting("https://127.0.0.1:43117/cb")).toBeNull();
    expect(normalizeRedirectSetting("http://example.test/cb")).toBeNull();
    expect(normalizeRedirectSetting("javascript:alert(1)")).toBeNull();
    expect(normalizeRedirectSetting(12)).toBeNull();
  });
});

describe("environment overrides (dev/E2E compatibility)", () => {
  it("keeps dev env-driven: Supabase env credentials enable accounts + friends", () => {
    const config = resolveAppConfig({
      env: {
        CAFERIDE_SUPABASE_URL: LOCAL_URL,
        CAFERIDE_SUPABASE_ANON_KEY: ANON_JWT,
      },
    });
    expect(config.configFileLoaded).toBe(false);
    expect(config.features).toEqual({ accounts: true, friends: true, strava: false });
    expect(config.auth).toMatchObject({
      configured: true,
      url: LOCAL_URL,
      anonKey: ANON_JWT,
      reason: "ok",
    });
    expect(config.strava).toMatchObject({ configured: false, reason: "missing_client_id" });
    expect(config.diagnostics).toEqual([]);
  });

  it("keeps Google, redirect and Strava env overrides working", () => {
    const config = resolveAppConfig({
      env: {
        CAFERIDE_SUPABASE_URL: LOCAL_URL,
        CAFERIDE_SUPABASE_ANON_KEY: ANON_JWT,
        CAFERIDE_SUPABASE_GOOGLE_ENABLED: "1",
        CAFERIDE_SUPABASE_REDIRECT_URL: "http://127.0.0.1:43117/callback",
        CAFERIDE_STRAVA_CLIENT_ID: "54321",
        CAFERIDE_STRAVA_REDIRECT_URL: "http://localhost:43210/strava/cb",
      },
    });
    expect(config.features).toEqual({ accounts: true, friends: true, strava: true });
    expect(config.googleEnabled).toBe(true);
    expect(config.auth).toMatchObject({ configured: true, googleEnabled: true });
    expect(config.auth.redirect).toEqual({ host: "127.0.0.1", port: 43117, path: "/callback" });
    expect(config.strava).toMatchObject({ configured: true, clientId: "54321" });
    expect(config.strava.redirect).toEqual({ host: "localhost", port: 43210, path: "/strava/cb" });
    expect(config.effectiveEnv.CAFERIDE_SUPABASE_GOOGLE_ENABLED).toBe("1");
  });

  it("env overrides override bundled config values and can re-enable packaged builds", () => {
    const config = resolveAppConfig({
      env: {
        CAFERIDE_SUPABASE_URL: "http://127.0.0.1:54321",
        CAFERIDE_SUPABASE_ANON_KEY: "sb_publishable_env",
        CAFERIDE_SUPABASE_GOOGLE_ENABLED: "1",
        CAFERIDE_STRAVA_CLIENT_ID: "99999",
      },
      bundledConfig: {
        features: { accounts: false, friends: false, strava: false },
        supabaseUrl: "https://bundled.example",
        supabaseAnonKey: "sb_publishable_bundled",
        googleEnabled: false,
        stravaClientId: "11111",
      },
      bundledConfigFound: true,
    });
    expect(config.features).toEqual({ accounts: true, friends: true, strava: true });
    expect(config.supabaseUrl).toBe("http://127.0.0.1:54321");
    expect(config.supabaseAnonKey).toBe("sb_publishable_env");
    expect(config.googleEnabled).toBe(true);
    expect(config.stravaClientId).toBe("99999");
    expect(config.auth.configured).toBe(true);
    expect(config.strava.configured).toBe(true);
  });

  it("supports explicit CAFERIDE_FEATURE_* switches with final precedence", () => {
    const accountsOnly = resolveAppConfig({
      env: {
        CAFERIDE_SUPABASE_URL: LOCAL_URL,
        CAFERIDE_SUPABASE_ANON_KEY: ANON_JWT,
        CAFERIDE_FEATURE_FRIENDS: "0",
        CAFERIDE_FEATURE_STRAVA: "1",
      },
      bundledConfig: {
        features: { accounts: false, friends: true, strava: false },
        supabaseUrl: null,
        supabaseAnonKey: null,
        googleEnabled: false,
        stravaClientId: "12345",
      },
      bundledConfigFound: true,
    });
    expect(accountsOnly.features).toEqual({ accounts: true, friends: false, strava: true });
    expect(accountsOnly.auth.configured).toBe(true);
    expect(accountsOnly.strava.configured).toBe(true);

    const disabled = resolveAppConfig({
      env: {
        CAFERIDE_SUPABASE_URL: LOCAL_URL,
        CAFERIDE_SUPABASE_ANON_KEY: ANON_JWT,
        CAFERIDE_FEATURE_ACCOUNTS: "0",
      },
    });
    expect(disabled.features).toEqual({ accounts: false, friends: false, strava: false });
    expect(disabled.auth.configured).toBe(false);
    expect(disabled.effectiveEnv.CAFERIDE_SUPABASE_URL).toBeUndefined();
    expect(disabled.effectiveEnv.CAFERIDE_SUPABASE_ANON_KEY).toBeUndefined();
    expect(disabled.diagnostics.join("\n")).toContain("friends_requires_accounts");
  });

  it("loads an explicit CAFERIDE_APP_CONFIG_FILE override in dev/E2E", () => {
    const dir = tempDir();
    const file = path.join(dir, "override.json");
    fs.writeFileSync(
      file,
      JSON.stringify({
        features: { accounts: true, friends: false, strava: false },
        supabaseUrl: LOCAL_URL,
        supabaseAnonKey: "sb_publishable_file",
        googleEnabled: false,
        stravaClientId: null,
      }),
      "utf8",
    );
    const config = loadAppConfig({
      isPackaged: false,
      resourcesPath: dir,
      env: { CAFERIDE_APP_CONFIG_FILE: file },
    });
    expect(config.configFileLoaded).toBe(true);
    expect(config.features).toEqual({ accounts: true, friends: false, strava: false });
    expect(config.auth.configured).toBe(true);
  });
});

describe("validation, feature gating and secret safety", () => {
  it("rejects service-role JWTs and sb_secret keys from config or env without logging them", () => {
    const fromFile = resolveAppConfig({
      env: {},
      bundledConfig: {
        features: { accounts: true, friends: true, strava: true },
        supabaseUrl: LOCAL_URL,
        supabaseAnonKey: SERVICE_JWT,
        googleEnabled: false,
        stravaClientId: "12345",
      },
      bundledConfigFound: true,
    });
    expect(fromFile.supabaseAnonKey).toBeNull();
    expect(fromFile.auth).toMatchObject({
      configured: false,
      anonKey: null,
      reason: "missing_key",
    });
    expect(fromFile.strava.configured).toBe(false);
    expect(fromFile.features).toEqual({ accounts: true, friends: true, strava: true });
    const fileDiagnostics = appConfigDiagnostics(fromFile).join("\n");
    expect(fileDiagnostics).toContain("service_role_key");
    expect(fileDiagnostics).not.toContain(SERVICE_JWT);
    expect(JSON.stringify(fromFile)).not.toContain(SERVICE_JWT);

    const fromEnv = resolveAppConfig({
      env: {
        CAFERIDE_SUPABASE_URL: LOCAL_URL,
        CAFERIDE_SUPABASE_ANON_KEY: "sb_secret_supersecret",
      },
    });
    expect(fromEnv.supabaseAnonKey).toBeNull();
    expect(fromEnv.auth.configured).toBe(false);
    const envDiagnostics = appConfigDiagnostics(fromEnv).join("\n");
    expect(envDiagnostics).toContain("service_role_key");
    expect(envDiagnostics).not.toContain("sb_secret_supersecret");
    expect(JSON.stringify(fromEnv)).not.toContain("sb_secret_supersecret");
  });

  it("never forwards unrelated secret-shaped env vars into effectiveEnv", () => {
    const config = resolveAppConfig({
      env: {
        CAFERIDE_SUPABASE_URL: LOCAL_URL,
        CAFERIDE_SUPABASE_ANON_KEY: ANON_JWT,
        SUPABASE_SERVICE_ROLE_KEY: SERVICE_JWT,
        STRAVA_CLIENT_SECRET: "super-secret-client-secret",
        CAFERIDE_DB_FILE: "/tmp/caferide-test.db",
      },
    });
    expect(config.effectiveEnv.SUPABASE_SERVICE_ROLE_KEY).toBeUndefined();
    expect(config.effectiveEnv.STRAVA_CLIENT_SECRET).toBeUndefined();
    expect(config.effectiveEnv.CAFERIDE_DB_FILE).toBe("/tmp/caferide-test.db");
    expect(JSON.stringify(config)).not.toContain(SERVICE_JWT);
    expect(JSON.stringify(config)).not.toContain("super-secret-client-secret");
  });

  it("gates friends and Strava behind enabled accounts and removes disabled creds from effectiveEnv", () => {
    const friendsWithoutAccounts = resolveAppConfig({
      env: {},
      bundledConfig: {
        features: { accounts: false, friends: true, strava: false },
        supabaseUrl: LOCAL_URL,
        supabaseAnonKey: ANON_JWT,
        googleEnabled: true,
        stravaClientId: "12345",
      },
    });
    expect(friendsWithoutAccounts.features).toEqual({
      accounts: false,
      friends: false,
      strava: false,
    });
    expect(friendsWithoutAccounts.auth.configured).toBe(false);
    expect(friendsWithoutAccounts.strava.configured).toBe(false);
    expect(friendsWithoutAccounts.effectiveEnv.CAFERIDE_SUPABASE_URL).toBeUndefined();
    expect(friendsWithoutAccounts.effectiveEnv.CAFERIDE_STRAVA_CLIENT_ID).toBeUndefined();
    expect(friendsWithoutAccounts.diagnostics.join("\n")).toContain("friends_requires_accounts");

    const stravaWithoutAccounts = resolveAppConfig({
      env: {
        CAFERIDE_STRAVA_CLIENT_ID: "12345",
      },
    });
    expect(stravaWithoutAccounts.features).toEqual({
      accounts: false,
      friends: false,
      strava: false,
    });
    expect(stravaWithoutAccounts.strava.configured).toBe(false);
    expect(stravaWithoutAccounts.effectiveEnv.CAFERIDE_STRAVA_CLIENT_ID).toBeUndefined();
    expect(stravaWithoutAccounts.diagnostics.join("\n")).toContain("strava_requires_accounts");

    const stravaDisabled = resolveAppConfig({
      env: {
        CAFERIDE_SUPABASE_URL: LOCAL_URL,
        CAFERIDE_SUPABASE_ANON_KEY: ANON_JWT,
        CAFERIDE_STRAVA_CLIENT_ID: "12345",
        CAFERIDE_FEATURE_STRAVA: "0",
      },
    });
    expect(stravaDisabled.features).toEqual({ accounts: true, friends: true, strava: false });
    expect(stravaDisabled.auth.configured).toBe(true);
    expect(stravaDisabled.strava.configured).toBe(false);
    expect(stravaDisabled.effectiveEnv.CAFERIDE_STRAVA_CLIENT_ID).toBeUndefined();
  });

  it("keeps local paths (SQLite/session/workouts) intact in effectiveEnv", () => {
    const config = resolveAppConfig({
      env: {
        HOME: "/tmp/caferide-home",
        CAFERIDE_DB_FILE: "/tmp/caferide-home/custom.db",
        CAFERIDE_AUTH_SESSION_FILE: "/tmp/caferide-home/session.enc",
        CAFERIDE_WORKOUTS_FILE: "/tmp/caferide-home/workouts",
      },
    });
    expect(config.effectiveEnv.HOME).toBe("/tmp/caferide-home");
    expect(config.effectiveEnv.CAFERIDE_DB_FILE).toBe("/tmp/caferide-home/custom.db");
    expect(config.effectiveEnv.CAFERIDE_AUTH_SESSION_FILE).toBe(
      "/tmp/caferide-home/session.enc",
    );
    expect(config.effectiveEnv.CAFERIDE_WORKOUTS_FILE).toBe("/tmp/caferide-home/workouts");
  });
});
