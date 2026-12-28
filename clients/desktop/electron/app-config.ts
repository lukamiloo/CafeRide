// Single runtime app-configuration resolver for the Electron main process.
// Electron-free (only Node fs/path for loading the bundled JSON resource) so
// every parsing/merging/validation rule is unit-testable in the renderer test
// workspace.
//
// Precedence (lowest -> highest):
//   1. Built-in local-only defaults (accounts/friends/strava off, no server,
//      no key, no Strava client id).
//   2. Bundled resources/app-config.json in packaged builds (or an explicit
//      CAFERIDE_APP_CONFIG_FILE override in dev/E2E). Dev without that
//      override stays purely env-driven, as before.
//   3. Environment overrides for dev/E2E:
//        CAFERIDE_SUPABASE_URL / CAFERIDE_SUPABASE_ANON_KEY
//        CAFERIDE_SUPABASE_GOOGLE_ENABLED / CAFERIDE_SUPABASE_REDIRECT_URL
//        CAFERIDE_STRAVA_CLIENT_ID / CAFERIDE_STRAVA_REDIRECT_URL
//        CAFERIDE_FEATURE_ACCOUNTS / CAFERIDE_FEATURE_FRIENDS /
//        CAFERIDE_FEATURE_STRAVA (optional explicit feature switches)
//      Providing Supabase credentials via env explicitly enables accounts and
//      friends (legacy dev/E2E behaviour); providing a Strava client id enables
//      Strava. Explicit CAFERIDE_FEATURE_* values are applied last and win.
//
// Secrets: only a publishable/anon Supabase key is accepted (reusing
// classifyAnonKey from auth-config.ts); service_role JWTs and sb_secret_ keys
// are rejected. Unknown/secret-shaped fields in the config file are ignored,
// never copied into the resolved config, and diagnostics only ever contain
// reason codes/phrases — never the URL, key, client id or raw file contents.
import * as fs from "node:fs";
import * as path from "node:path";
import {
  classifyAnonKey,
  normalizeAuthUrl,
  parseBooleanFlag,
  parseRedirectOverride,
  resolveAuthConfig,
  type ResolvedAuthConfig,
} from "./auth-config";
import {
  normalizeStravaClientId,
  resolveStravaConfig,
  type ResolvedStravaConfig,
} from "./strava-config";

export interface AppFeatureFlags {
  accounts: boolean;
  friends: boolean;
  strava: boolean;
}

export interface ResolvedAppConfig {
  features: AppFeatureFlags;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  googleEnabled: boolean;
  stravaClientId: string | null;
  supabaseRedirectUrl: string | null;
  stravaRedirectUrl: string | null;
  // Service-facing configs resolved from effectiveEnv (feature gating applied).
  auth: ResolvedAuthConfig;
  strava: ResolvedStravaConfig;
  // Copy of the environment with cloud/secret fields normalized/removed; pass
  // this to auth/sync/Strava runtimes so they see exactly the resolved config.
  effectiveEnv: Record<string, string | undefined>;
  // Safe, reason-code-only diagnostics (never contain secrets or raw values).
  diagnostics: string[];
  configFileLoaded: boolean;
}

export interface ResolveAppConfigInput {
  env?: Record<string, string | undefined>;
  // Parsed JSON value from resources/app-config.json (ignored when undefined).
  bundledConfig?: unknown;
  bundledConfigFound?: boolean;
  // Safe diagnostics already produced while locating/parsing the file.
  initialDiagnostics?: string[];
}

export interface LoadAppConfigInput {
  isPackaged: boolean;
  resourcesPath: string;
  env?: Record<string, string | undefined>;
}

// Shipped default packaged config (clients/desktop/resources/app-config.json).
// The packaged beta runs local-only until a build/config change opts in.
export const DEFAULT_PACKAGED_APP_CONFIG = {
  features: {
    accounts: false,
    friends: false,
    strava: false,
  },
  supabaseUrl: null,
  supabaseAnonKey: null,
  googleEnabled: false,
  stravaClientId: null,
} as const;

const MANAGED_ENV_KEYS = [
  "CAFERIDE_SUPABASE_URL",
  "CAFERIDE_SUPABASE_ANON_KEY",
  "CAFERIDE_SUPABASE_GOOGLE_ENABLED",
  "CAFERIDE_SUPABASE_REDIRECT_URL",
  "CAFERIDE_STRAVA_CLIENT_ID",
  "CAFERIDE_STRAVA_REDIRECT_URL",
] as const;

// Server-only/secret-shaped environment variables are never forwarded into the
// resolved/effective config snapshot.
const SECRET_ENV_KEY_RE = /SERVICE_ROLE|SECRET|PASSWORD|TOKEN/i;
const SECRET_FIELD_RE = /service[_-]?role|secret/i;

interface MutableConfig {
  features: AppFeatureFlags;
  supabaseUrl: string | null;
  supabaseAnonKey: string | null;
  googleEnabled: boolean;
  stravaClientId: string | null;
  supabaseRedirectUrl: string | null;
  stravaRedirectUrl: string | null;
}

function createDefaults(): MutableConfig {
  return {
    features: { accounts: false, friends: false, strava: false },
    supabaseUrl: null,
    supabaseAnonKey: null,
    googleEnabled: false,
    stravaClientId: null,
    supabaseRedirectUrl: null,
    stravaRedirectUrl: null,
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface DiagnosticSink {
  list: string[];
  add: (message: string) => void;
}

function createDiagnostics(initial: string[] = []): DiagnosticSink {
  const list = [...initial];
  const seen = new Set(list);
  return {
    list,
    add(message: string): void {
      if (seen.has(message)) return;
      seen.add(message);
      list.push(message);
    },
  };
}

// Validate an optional loopback redirect and return its canonical http URL.
export function normalizeRedirectSetting(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const parsed = parseRedirectOverride(raw);
  if (!parsed) return null;
  const port = parsed.port > 0 ? `:${parsed.port}` : "";
  return `http://${parsed.host}${port}${parsed.path}`;
}

function parseClientIdValue(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return normalizeStravaClientId(String(raw));
  }
  return normalizeStravaClientId(raw);
}

function parseFeatureFlagEnv(
  raw: string | undefined,
  variable: string,
  diagnostics: DiagnosticSink,
): boolean | undefined {
  if (typeof raw !== "string") return undefined;
  const value = raw.trim().toLowerCase();
  if (value.length === 0) return undefined;
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  diagnostics.add(
    `app config: ${variable} must be a boolean flag (1/0); ignoring it (invalid_feature_flag)`,
  );
  return undefined;
}

function applyBundledConfig(
  raw: unknown,
  config: MutableConfig,
  diagnostics: DiagnosticSink,
): boolean {
  if (!isPlainObject(raw)) {
    diagnostics.add(
      "app config: app-config.json must be a JSON object; using local-only defaults (invalid_config)",
    );
    return false;
  }

  if (Object.keys(raw).some((key) => SECRET_FIELD_RE.test(key))) {
    diagnostics.add(
      "app config: secret/role fields are not allowed and were ignored (secret_field_ignored)",
    );
  }

  if (raw.features !== undefined) {
    if (!isPlainObject(raw.features)) {
      diagnostics.add(
        "app config: features must be an object; ignoring it (invalid_feature_flag)",
      );
    } else {
      for (const key of ["accounts", "friends", "strava"] as const) {
        const value = raw.features[key];
        if (value === undefined) continue;
        if (typeof value === "boolean") config.features[key] = value;
        else {
          diagnostics.add(
            `app config: features.${key} must be a boolean; ignoring it (invalid_feature_flag)`,
          );
        }
      }
    }
  }

  if (raw.supabaseUrl !== undefined && raw.supabaseUrl !== null) {
    if (typeof raw.supabaseUrl === "string" && raw.supabaseUrl.trim().length > 0) {
      const normalized = normalizeAuthUrl(raw.supabaseUrl);
      if (normalized) config.supabaseUrl = normalized;
      else {
        config.supabaseUrl = null;
        diagnostics.add(
          "app config: supabaseUrl is not a valid https (or loopback http) URL; ignoring it (invalid_url)",
        );
      }
    } else if (typeof raw.supabaseUrl !== "string") {
      config.supabaseUrl = null;
      diagnostics.add(
        "app config: supabaseUrl must be a string or null; ignoring it (invalid_url)",
      );
    } else {
      config.supabaseUrl = null;
    }
  }

  if (raw.supabaseAnonKey !== undefined && raw.supabaseAnonKey !== null) {
    if (typeof raw.supabaseAnonKey === "string") {
      const kind = classifyAnonKey(raw.supabaseAnonKey);
      if (kind === "anon") config.supabaseAnonKey = raw.supabaseAnonKey.trim();
      else {
        config.supabaseAnonKey = null;
        if (kind === "service_role") {
          diagnostics.add(
            "app config: supabaseAnonKey is a service-role/secret key; refusing it (service_role_key)",
          );
        } else {
          diagnostics.add(
            "app config: supabaseAnonKey must be a publishable/anon key; ignoring it (invalid_key)",
          );
        }
      }
    } else {
      config.supabaseAnonKey = null;
      diagnostics.add(
        "app config: supabaseAnonKey must be a publishable/anon key; ignoring it (invalid_key)",
      );
    }
  }

  if (raw.googleEnabled !== undefined) {
    if (typeof raw.googleEnabled === "boolean") config.googleEnabled = raw.googleEnabled;
    else {
      diagnostics.add(
        "app config: googleEnabled must be a boolean; ignoring it (invalid_config)",
      );
    }
  }

  if (raw.stravaClientId !== undefined && raw.stravaClientId !== null) {
    const clientId = parseClientIdValue(raw.stravaClientId);
    if (clientId) config.stravaClientId = clientId;
    else {
      config.stravaClientId = null;
      diagnostics.add(
        "app config: stravaClientId must be a numeric Strava app id; ignoring it (invalid_strava_client_id)",
      );
    }
  }

  for (const [field, key] of [
    ["supabaseRedirectUrl", "supabaseRedirectUrl"],
    ["stravaRedirectUrl", "stravaRedirectUrl"],
  ] as const) {
    const value = raw[key];
    if (value === undefined || value === null) continue;
    const normalized = normalizeRedirectSetting(value);
    if (normalized) config[field] = normalized;
    else {
      config[field] = null;
      diagnostics.add(
        "app config: redirect URL must be a plain http loopback URL; ignoring it (invalid_redirect)",
      );
    }
  }

  return true;
}

function applyEnvOverrides(
  env: Record<string, string | undefined>,
  config: MutableConfig,
  diagnostics: DiagnosticSink,
): void {
  const envString = (key: string): string | undefined =>
    typeof env[key] === "string" ? env[key] : undefined;

  let supabaseCredentialOverride = false;
  const envUrl = envString("CAFERIDE_SUPABASE_URL");
  if (envUrl !== undefined && envUrl.trim().length > 0) {
    supabaseCredentialOverride = true;
    const normalized = normalizeAuthUrl(envUrl);
    if (normalized) config.supabaseUrl = normalized;
    else {
      config.supabaseUrl = null;
      diagnostics.add(
        "app config: CAFERIDE_SUPABASE_URL is not a valid https (or loopback http) URL; ignoring it (invalid_url)",
      );
    }
  }
  const envKey = envString("CAFERIDE_SUPABASE_ANON_KEY");
  if (envKey !== undefined && envKey.trim().length > 0) {
    supabaseCredentialOverride = true;
    const kind = classifyAnonKey(envKey);
    if (kind === "anon") config.supabaseAnonKey = envKey.trim();
    else {
      config.supabaseAnonKey = null;
      if (kind === "service_role") {
        diagnostics.add(
          "app config: CAFERIDE_SUPABASE_ANON_KEY is a service-role/secret key; refusing it (service_role_key)",
        );
      } else {
        diagnostics.add(
          "app config: CAFERIDE_SUPABASE_ANON_KEY must be a publishable/anon key; ignoring it (invalid_key)",
        );
      }
    }
  }
  if (supabaseCredentialOverride) {
    config.features.accounts = true;
    config.features.friends = true;
  }

  if (typeof env.CAFERIDE_SUPABASE_GOOGLE_ENABLED === "string") {
    config.googleEnabled = parseBooleanFlag(env.CAFERIDE_SUPABASE_GOOGLE_ENABLED);
  }

  const envSupabaseRedirect = envString("CAFERIDE_SUPABASE_REDIRECT_URL");
  if (envSupabaseRedirect !== undefined && envSupabaseRedirect.trim().length > 0) {
    const normalized = normalizeRedirectSetting(envSupabaseRedirect);
    if (normalized) config.supabaseRedirectUrl = normalized;
    else {
      config.supabaseRedirectUrl = null;
      diagnostics.add(
        "app config: CAFERIDE_SUPABASE_REDIRECT_URL must be a plain http loopback URL; ignoring it (invalid_redirect)",
      );
    }
  }

  const envStravaClient = envString("CAFERIDE_STRAVA_CLIENT_ID");
  if (envStravaClient !== undefined && envStravaClient.trim().length > 0) {
    const clientId = normalizeStravaClientId(envStravaClient);
    if (clientId) {
      config.stravaClientId = clientId;
      config.features.strava = true;
    } else {
      config.stravaClientId = null;
      diagnostics.add(
        "app config: CAFERIDE_STRAVA_CLIENT_ID must be a numeric Strava app id; ignoring it (invalid_strava_client_id)",
      );
    }
  }

  const envStravaRedirect = envString("CAFERIDE_STRAVA_REDIRECT_URL");
  if (envStravaRedirect !== undefined && envStravaRedirect.trim().length > 0) {
    const normalized = normalizeRedirectSetting(envStravaRedirect);
    if (normalized) config.stravaRedirectUrl = normalized;
    else {
      config.stravaRedirectUrl = null;
      diagnostics.add(
        "app config: CAFERIDE_STRAVA_REDIRECT_URL must be a plain http loopback URL; ignoring it (invalid_redirect)",
      );
    }
  }

  // Explicit feature flags are applied last so they can disable/enable
  // individually even when credentials are present (or override file flags).
  const accountsOverride = parseFeatureFlagEnv(
    env.CAFERIDE_FEATURE_ACCOUNTS,
    "CAFERIDE_FEATURE_ACCOUNTS",
    diagnostics,
  );
  if (accountsOverride !== undefined) config.features.accounts = accountsOverride;
  const friendsOverride = parseFeatureFlagEnv(
    env.CAFERIDE_FEATURE_FRIENDS,
    "CAFERIDE_FEATURE_FRIENDS",
    diagnostics,
  );
  if (friendsOverride !== undefined) config.features.friends = friendsOverride;
  const stravaOverride = parseFeatureFlagEnv(
    env.CAFERIDE_FEATURE_STRAVA,
    "CAFERIDE_FEATURE_STRAVA",
    diagnostics,
  );
  if (stravaOverride !== undefined) config.features.strava = stravaOverride;
}

function buildEffectiveEnv(
  baseEnv: Record<string, string | undefined>,
  config: MutableConfig,
): Record<string, string | undefined> {
  const effectiveEnv: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (typeof value !== "string") continue;
    if (SECRET_ENV_KEY_RE.test(key)) continue;
    effectiveEnv[key] = value;
  }
  for (const key of MANAGED_ENV_KEYS) delete effectiveEnv[key];

  const setOrDelete = (key: string, value: string | null): void => {
    if (value) effectiveEnv[key] = value;
    else delete effectiveEnv[key];
  };

  const accountsOn = config.features.accounts;
  setOrDelete("CAFERIDE_SUPABASE_URL", accountsOn ? config.supabaseUrl : null);
  setOrDelete("CAFERIDE_SUPABASE_ANON_KEY", accountsOn ? config.supabaseAnonKey : null);
  if (accountsOn && config.googleEnabled) {
    effectiveEnv.CAFERIDE_SUPABASE_GOOGLE_ENABLED = "1";
  }
  setOrDelete(
    "CAFERIDE_SUPABASE_REDIRECT_URL",
    accountsOn ? config.supabaseRedirectUrl : null,
  );

  const stravaOn = config.features.strava && accountsOn;
  setOrDelete("CAFERIDE_STRAVA_CLIENT_ID", stravaOn ? config.stravaClientId : null);
  setOrDelete(
    "CAFERIDE_STRAVA_REDIRECT_URL",
    stravaOn ? config.stravaRedirectUrl : null,
  );

  return effectiveEnv;
}

export function resolveAppConfig(input: ResolveAppConfigInput = {}): ResolvedAppConfig {
  const env = input.env ?? process.env;
  const diagnostics = createDiagnostics(input.initialDiagnostics);
  const config = createDefaults();

  let configFileLoaded = false;
  if (input.bundledConfig !== undefined) {
    configFileLoaded = applyBundledConfig(input.bundledConfig, config, diagnostics);
  } else if (input.bundledConfigFound === true) {
    diagnostics.add(
      "app config: app-config.json could not be read; using local-only defaults (invalid_config)",
    );
  }

  applyEnvOverrides(env, config, diagnostics);

  // Friends and Strava are account-backed features; they can never be active
  // while accounts are disabled.
  if (!config.features.accounts) {
    if (config.features.friends) {
      config.features.friends = false;
      diagnostics.add(
        "app config: friends requires accounts; disabling friends (friends_requires_accounts)",
      );
    }
    if (config.features.strava) {
      config.features.strava = false;
      diagnostics.add(
        "app config: strava requires accounts; disabling strava (strava_requires_accounts)",
      );
    }
  }

  const effectiveEnv = buildEffectiveEnv(env, config);
  const auth = resolveAuthConfig(effectiveEnv);
  const strava = resolveStravaConfig(effectiveEnv, config.features.accounts && auth.configured);

  return {
    features: { ...config.features },
    supabaseUrl: config.supabaseUrl,
    supabaseAnonKey: config.supabaseAnonKey,
    googleEnabled: config.googleEnabled,
    stravaClientId: config.stravaClientId,
    supabaseRedirectUrl: config.supabaseRedirectUrl,
    stravaRedirectUrl: config.stravaRedirectUrl,
    auth,
    strava,
    effectiveEnv,
    diagnostics: diagnostics.list,
    configFileLoaded,
  };
}

export function parseAppConfigJson(
  raw: string,
): { ok: true; value: unknown } | { ok: false; reason: "invalid_json" } {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
}

// Locate + read the bundled config resource. Packaged builds read
// <resourcesPath>/app-config.json; dev stays env-driven unless
// CAFERIDE_APP_CONFIG_FILE points at an explicit file for testing.
export function loadAppConfig(input: LoadAppConfigInput): ResolvedAppConfig {
  const env = input.env ?? process.env;
  const initialDiagnostics: string[] = [];
  const overrideRaw =
    typeof env.CAFERIDE_APP_CONFIG_FILE === "string"
      ? env.CAFERIDE_APP_CONFIG_FILE.trim()
      : "";
  let filePath: string | null = null;
  if (overrideRaw.length > 0) filePath = path.resolve(overrideRaw);
  else if (input.isPackaged) filePath = path.join(input.resourcesPath, "app-config.json");

  let bundledConfig: unknown;
  let bundledConfigFound = false;
  if (filePath !== null) {
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const parsed = parseAppConfigJson(raw);
      if (parsed.ok) {
        bundledConfig = parsed.value;
        bundledConfigFound = true;
      } else {
        initialDiagnostics.push(
          "app config: app-config.json is not valid JSON; using local-only defaults (invalid_json)",
        );
      }
    } catch {
      initialDiagnostics.push(
        overrideRaw.length > 0
          ? "app config: CAFERIDE_APP_CONFIG_FILE is missing or unreadable; using local-only defaults (missing_config_file)"
          : "app config: bundled app-config.json is missing or unreadable; using local-only defaults (missing_config_file)",
      );
    }
  }

  return resolveAppConfig({
    env,
    bundledConfig,
    bundledConfigFound,
    initialDiagnostics,
  });
}

// Safe startup diagnostics: reason phrases only, never config values/secrets.
export function appConfigDiagnostics(config: ResolvedAppConfig): string[] {
  return [...config.diagnostics];
}
