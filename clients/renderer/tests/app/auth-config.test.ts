// Auth configuration validation, boundary input normalizers and safe error
// mapping for the main-process account service (Step 4).
import { describe, expect, it } from "vitest";
import {
  DEFAULT_AUTH_REDIRECT,
  authConfigDiagnostic,
  classifyAnonKey,
  normalizeAuthUrl,
  parseRedirectOverride,
  resolveAuthConfig,
} from "../../../desktop/electron/auth-config";
import {
  AUTH_CHANNELS,
  AUTH_INPUT_MESSAGES,
  AUTH_LIMITS,
  cloneAuthState,
  normalizeAuthDisplayName,
  normalizeAuthEmail,
  normalizeMagicLinkInput,
  normalizeSignInInput,
  normalizeSignUpInput,
  passwordPolicyError,
  unavailableAuthState,
} from "../../../desktop/electron/auth-contract";
import {
  AUTH_ERROR_MESSAGES,
  authError,
  isInvalidSessionError,
  mapAuthError,
  mapCallbackError,
  mapExchangeError,
} from "../../../desktop/electron/auth-errors";

function base64Url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function jwt(payload: Record<string, unknown>): string {
  return `${base64Url({ alg: "HS256", typ: "JWT" })}.${base64Url(payload)}.signature`;
}

const ANON_JWT = jwt({ role: "anon", iss: "supabase-demo", exp: 1983812996 });
const SERVICE_JWT = jwt({ role: "service_role", iss: "supabase-demo", exp: 1983812996 });
const ENV = {
  CAFERIDE_SUPABASE_URL: "http://127.0.0.1:54321",
  CAFERIDE_SUPABASE_ANON_KEY: ANON_JWT,
};

describe("auth config validation", () => {
  it("accepts an https API origin with an anon JWT or publishable key", () => {
    const config = resolveAuthConfig({
      CAFERIDE_SUPABASE_URL: "https://api.caferide.example/",
      CAFERIDE_SUPABASE_ANON_KEY: ANON_JWT,
    });
    expect(config).toMatchObject({
      configured: true,
      url: "https://api.caferide.example",
      anonKey: ANON_JWT,
      googleEnabled: false,
      reason: "ok",
    });
    expect(config.redirect).toEqual(DEFAULT_AUTH_REDIRECT);
    expect(resolveAuthConfig({
      CAFERIDE_SUPABASE_URL: "https://api.caferide.example",
      CAFERIDE_SUPABASE_ANON_KEY: "sb_publishable_abc123",
    }).configured).toBe(true);
    expect(resolveAuthConfig(ENV).configured).toBe(true);
  });

  it("reports missing configuration without throwing and keeps local mode intact", () => {
    expect(resolveAuthConfig({})).toMatchObject({
      configured: false,
      url: null,
      anonKey: null,
      reason: "missing_url",
    });
    expect(resolveAuthConfig({ CAFERIDE_SUPABASE_URL: "   " }).reason).toBe("missing_url");
    expect(resolveAuthConfig({ CAFERIDE_SUPABASE_URL: "https://api.caferide.example" }).reason).toBe(
      "missing_key",
    );
    expect(authConfigDiagnostic(resolveAuthConfig({}))).toContain("local-only");
    expect(authConfigDiagnostic(resolveAuthConfig(ENV))).toBeNull();
  });

  it("rejects remote plain-http URLs, credentials, paths and junk", () => {
    expect(normalizeAuthUrl("http://api.caferide.example")).toBeNull();
    expect(normalizeAuthUrl("https://user:pass@api.caferide.example")).toBeNull();
    expect(normalizeAuthUrl("https://api.caferide.example/rest/v1")).toBeNull();
    expect(normalizeAuthUrl("https://api.caferide.example?x=1")).toBeNull();
    expect(normalizeAuthUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeAuthUrl("not a url")).toBeNull();
    expect(normalizeAuthUrl("https://api.caferide.example")).toBe("https://api.caferide.example");
    expect(normalizeAuthUrl("http://127.0.0.1:54321/")).toBe("http://127.0.0.1:54321");
    expect(normalizeAuthUrl("http://localhost:54321")).toBe("http://localhost:54321");
    expect(normalizeAuthUrl("http://[::1]:54321")).toBe("http://[::1]:54321");
    const config = resolveAuthConfig({ ...ENV, CAFERIDE_SUPABASE_URL: "http://evil.example" });
    expect(config.configured).toBe(false);
    expect(config.reason).toBe("invalid_url");
  });

  it("never accepts service-role/secret keys as the desktop anon key", () => {
    expect(classifyAnonKey(ANON_JWT)).toBe("anon");
    expect(classifyAnonKey(SERVICE_JWT)).toBe("service_role");
    expect(classifyAnonKey("sb_secret_abc")).toBe("service_role");
    expect(classifyAnonKey("sb_publishable_")).toBe("invalid");
    expect(classifyAnonKey("sb_publishable_abc")).toBe("anon");
    expect(classifyAnonKey("not-a-jwt")).toBe("invalid");
    expect(classifyAnonKey(jwt({ role: "authenticated" }))).toBe("invalid");
    expect(classifyAnonKey("")).toBe("invalid");

    const serviceConfig = resolveAuthConfig({
      ...ENV,
      CAFERIDE_SUPABASE_ANON_KEY: SERVICE_JWT,
    });
    expect(serviceConfig).toMatchObject({ configured: false, anonKey: null, reason: "service_role_key" });
    expect(authConfigDiagnostic(serviceConfig)).not.toContain(SERVICE_JWT.slice(0, 12));
    const secretConfig = resolveAuthConfig({ ...ENV, CAFERIDE_SUPABASE_ANON_KEY: "sb_secret_xyz" });
    expect(secretConfig).toMatchObject({ configured: false, reason: "service_role_key" });
    expect(authConfigDiagnostic(secretConfig)).not.toContain("sb_secret_xyz");
    const invalidConfig = resolveAuthConfig({ ...ENV, CAFERIDE_SUPABASE_ANON_KEY: "garbage" });
    expect(invalidConfig.reason).toBe("invalid_key");
  });

  it("enables Google only when flagged and otherwise keeps it off", () => {
    expect(resolveAuthConfig({ ...ENV, CAFERIDE_SUPABASE_GOOGLE_ENABLED: "1" }).googleEnabled).toBe(true);
    expect(resolveAuthConfig({ ...ENV, CAFERIDE_SUPABASE_GOOGLE_ENABLED: "true" }).googleEnabled).toBe(true);
    expect(resolveAuthConfig({ ...ENV, CAFERIDE_SUPABASE_GOOGLE_ENABLED: "0" }).googleEnabled).toBe(false);
    // Disabled even when flagged if the server config is invalid.
    expect(
      resolveAuthConfig({ CAFERIDE_SUPABASE_GOOGLE_ENABLED: "1" }).googleEnabled,
    ).toBe(false);
  });

  it("parses optional loopback redirect overrides and ignores unsafe ones", () => {
    expect(parseRedirectOverride(undefined)).toBeNull();
    expect(parseRedirectOverride("")).toBeNull();
    expect(parseRedirectOverride("http://127.0.0.1:43117/auth/callback")).toEqual({
      host: "127.0.0.1",
      port: 43117,
      path: "/auth/callback",
    });
    expect(parseRedirectOverride("http://localhost/cb")).toEqual({
      host: "localhost",
      port: 0,
      path: "/cb",
    });
    expect(parseRedirectOverride("https://127.0.0.1:43117/cb")).toBeNull();
    expect(parseRedirectOverride("http://example.com:43117/cb")).toBeNull();
    expect(parseRedirectOverride("caferide://auth/callback")).toBeNull();
    expect(parseRedirectOverride("http://127.0.0.1:99999/cb")).toBeNull();
    expect(parseRedirectOverride("http://127.0.0.1:43117/cb?x=1")).toBeNull();
    const config = resolveAuthConfig({
      ...ENV,
      CAFERIDE_SUPABASE_REDIRECT_URL: "http://127.0.0.1:43117/callback",
    });
    expect(config.redirect).toEqual({ host: "127.0.0.1", port: 43117, path: "/callback" });
    const fallback = resolveAuthConfig({
      ...ENV,
      CAFERIDE_SUPABASE_REDIRECT_URL: "http://evil.example/callback",
    });
    expect(fallback.redirect).toEqual(DEFAULT_AUTH_REDIRECT);
  });
});

describe("auth contract normalizers", () => {
  it("normalizes e-mails and rejects malformed addresses", () => {
    expect(normalizeAuthEmail("  Rider@Example.TEST ")).toBe("rider@example.test");
    expect(normalizeAuthEmail("")).toBeNull();
    expect(normalizeAuthEmail("no-at-sign")).toBeNull();
    expect(normalizeAuthEmail("a@b")).toBeNull();
    expect(normalizeAuthEmail("a b@example.test")).toBeNull();
    expect(normalizeAuthEmail(`${"a".repeat(250)}@example.test`)).toBeNull();
    expect(normalizeAuthEmail(42)).toBeNull();
  });

  it("enforces the server password policy on sign-up only", () => {
    expect(passwordPolicyError("ProbePass123")).toBeNull();
    expect(passwordPolicyError("short1A")).toBe(AUTH_INPUT_MESSAGES.passwordWeak);
    expect(passwordPolicyError("alllowercase1")).toBe(AUTH_INPUT_MESSAGES.passwordWeak);
    expect(passwordPolicyError("ALLUPPERCASE1")).toBe(AUTH_INPUT_MESSAGES.passwordWeak);
    expect(passwordPolicyError("NoDigitsHere")).toBe(AUTH_INPUT_MESSAGES.passwordWeak);
    expect(passwordPolicyError(`Aa1${"x".repeat(AUTH_LIMITS.passwordMax)}`)).toBe(
      AUTH_INPUT_MESSAGES.passwordTooLong,
    );

    const weak = normalizeSignUpInput({ email: "a@b.co", password: "password" });
    expect(weak).toMatchObject({ ok: false, error: { code: "weak_password" } });
    const badEmail = normalizeSignUpInput({ email: "nope", password: "ProbePass123" });
    expect(badEmail).toMatchObject({ ok: false, error: { code: "invalid_email" } });
    const ok = normalizeSignUpInput({
      email: " Rider@Example.test ",
      password: "Probe Pass 123", // passwords are never trimmed or rewritten
      displayName: "  Luka   Milošević ",
    });
    expect(ok).toEqual({
      ok: true,
      value: {
        email: "rider@example.test",
        password: "Probe Pass 123",
        displayName: "Luka Milošević",
      },
    });
    expect(normalizeSignUpInput(null)).toMatchObject({ ok: false, error: { code: "invalid_input" } });
  });

  it("validates display names, sign-in inputs and magic-link inputs", () => {
    expect(normalizeAuthDisplayName(undefined)).toEqual({ ok: true, value: null });
    expect(normalizeAuthDisplayName("   ")).toEqual({ ok: true, value: null });
    expect(normalizeAuthDisplayName("A\u0000B\nC")).toEqual({ ok: true, value: "A B C" });
    expect(normalizeAuthDisplayName("x".repeat(61))).toMatchObject({ ok: false });
    expect(normalizeAuthDisplayName(12)).toMatchObject({ ok: false });

    // Sign-in does not apply the sign-up policy (existing accounts may differ).
    expect(normalizeSignInInput({ email: "rider@example.test", password: "x" })).toEqual({
      ok: true,
      value: { email: "rider@example.test", password: "x" },
    });
    expect(normalizeSignInInput({ email: "rider@example.test", password: "" })).toMatchObject({
      ok: false,
      error: { code: "invalid_input", message: AUTH_INPUT_MESSAGES.passwordRequired },
    });
    expect(normalizeSignInInput({ email: "bad", password: "x" })).toMatchObject({
      ok: false,
      error: { code: "invalid_email" },
    });
    expect(normalizeMagicLinkInput({ email: "Rider@Example.test" })).toEqual({
      ok: true,
      value: { email: "rider@example.test" },
    });
    expect(normalizeMagicLinkInput({ email: "bad" })).toMatchObject({
      ok: false,
      error: { code: "invalid_email" },
    });
  });

  it("projects an unavailable state with every provider off and clones defensively", () => {
    const state = unavailableAuthState();
    expect(state).toMatchObject({
      status: "unavailable",
      configured: false,
      providers: { password: false, magicLink: false, google: false },
      user: null,
      profile: null,
      profileError: null,
      pending: null,
      flowError: null,
    });
    const copy = cloneAuthState(state);
    copy.providers.google = true;
    expect(state.providers.google).toBe(false);
    expect(AUTH_CHANNELS.getState).toBe("auth:get-state");
    expect(AUTH_CHANNELS.stateChanged).toBe("auth:state-changed");
  });
});

describe("auth error mapping", () => {
  it("maps Supabase/GoTrue error codes to generic, user-facing messages", () => {
    expect(mapAuthError({ code: "invalid_credentials", status: 400, message: "Invalid login credentials" })).toEqual({
      code: "invalid_credentials",
      message: "Email or password is incorrect.",
    });
    expect(mapAuthError({ code: "email_not_confirmed", status: 400, message: "Email not confirmed" }).code).toBe(
      "email_not_confirmed",
    );
    expect(mapAuthError({ code: "user_already_exists", status: 422, message: "User already registered" }).code).toBe(
      "email_in_use",
    );
    expect(mapAuthError({ code: "weak_password", status: 422, message: "Password is too weak" }).code).toBe(
      "weak_password",
    );
    expect(mapAuthError({ code: "over_request_rate_limit", status: 429 }).code).toBe("rate_limited");
    expect(mapAuthError({ status: 429, message: "slow down" }).code).toBe("rate_limited");
    expect(mapAuthError({ code: "signup_disabled", status: 422 }).code).toBe("signup_disabled");
    expect(mapAuthError({ code: "provider_disabled", status: 400 }).code).toBe("provider_disabled");
    expect(mapAuthError({ code: "email_address_invalid", status: 400 }).code).toBe("invalid_email");
    expect(mapAuthError({ status: 503, message: "upstream down" }).code).toBe("server_error");
  });

  it("recognizes network failures and never leaks raw server messages", () => {
    const network = mapAuthError(new TypeError("fetch failed: connect ECONNREFUSED 127.0.0.1:54321"));
    expect(network).toEqual({ code: "network", message: AUTH_ERROR_MESSAGES.network });
    expect(mapAuthError({ name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" }).code).toBe(
      "network",
    );
    expect(mapAuthError({ name: "AuthApiError", status: 500, message: "relation auth.users exploded" })).toEqual({
      code: "server_error",
      message: AUTH_ERROR_MESSAGES.server_error,
    });
    const unknown = mapAuthError({ code: "unexpected_failure", status: 400, message: "internal stack trace" });
    expect(unknown).toEqual({ code: "unknown", message: AUTH_ERROR_MESSAGES.unknown });
    expect(unknown.message).not.toContain("internal");
    // Heuristic fallbacks for servers that omit structured codes.
    expect(mapAuthError({ status: 400, message: "Invalid login credentials" }).code).toBe("invalid_credentials");
    expect(mapAuthError({ status: 400, message: "Email not confirmed" }).code).toBe("email_not_confirmed");
    expect(mapAuthError({ status: 422, message: "User already registered" }).code).toBe("email_in_use");
    expect(mapAuthError({ status: 400, message: "Password should be at least 8 characters" }).code).toBe(
      "weak_password",
    );
    expect(mapAuthError(null).code).toBe("unknown");
  });

  it("distinguishes dead sessions from transient failures", () => {
    expect(isInvalidSessionError({ status: 401, code: "bad_jwt" })).toBe(true);
    expect(isInvalidSessionError({ status: 403, code: "session_not_found" })).toBe(true);
    expect(isInvalidSessionError({ status: 400, code: "refresh_token_not_found" })).toBe(true);
    expect(isInvalidSessionError({ status: 400, message: "Invalid Refresh Token: Refresh Token Not Found" })).toBe(
      true,
    );
    expect(isInvalidSessionError(new TypeError("fetch failed"))).toBe(false);
    expect(isInvalidSessionError({ name: "AuthRetryableFetchError", status: 0 })).toBe(false);
    expect(isInvalidSessionError({ status: 503 })).toBe(false);
    expect(isInvalidSessionError({ status: 400, code: "validation_failed" })).toBe(false);
    expect(isInvalidSessionError(null)).toBe(false);
  });

  it("maps callback/provider errors and exchange failures safely", () => {
    expect(mapCallbackError("access_denied", "User denied")).toEqual({
      code: "oauth_cancelled",
      message: "Sign-in was cancelled.",
    });
    expect(mapCallbackError("otp_expired", "Email link is invalid")).toMatchObject({ code: "oauth_failed" });
    expect(mapCallbackError("otp_expired", "Email link is invalid").message).toContain("expired");
    expect(mapCallbackError("server_error", null).code).toBe("oauth_failed");
    expect(mapCallbackError(null, null).code).toBe("oauth_failed");
    expect(mapExchangeError({ code: "flow_state_not_found", status: 400 }).code).toBe("oauth_failed");
    expect(mapExchangeError({ name: "AuthRetryableFetchError", status: 0 }).code).toBe("network");
    expect(authError("invalid_input", "Custom")).toEqual({ code: "invalid_input", message: "Custom" });
  });
});
