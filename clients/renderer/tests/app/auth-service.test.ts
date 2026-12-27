// Main-process account service tests with a fake Supabase client, fake
// reversible cipher and temp session files (never the real home directory).
// Covers config/state mapping, sign-up/sign-in, error mapping, encrypted
// restore/revoke/sign-out, magic-link + Google loopback PKCE flows, cancel and
// timeout handling, and the guarantee that tokens/keys never reach state/logs.
import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { AuthError, AuthState } from "../../../desktop/electron/auth-contract";
import {
  AUTH_STORAGE_KEY,
  AuthService,
  type AuthServiceClient,
  type AuthServiceOptions,
  type AuthSessionRecord,
  type AuthUserRecord,
} from "../../../desktop/electron/auth-service";
import type {
  AuthEncryption,
  AuthTokenStorage,
} from "../../../desktop/electron/auth-session-store";

const tempDirs: string[] = [];
const services: AuthService[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-auth-service-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (services.length > 0) {
    try {
      services.pop()?.dispose();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function base64Url(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function jwt(payload: Record<string, unknown>): string {
  return `${base64Url({ alg: "HS256", typ: "JWT" })}.${base64Url(payload)}.sig`;
}

const ANON_KEY = jwt({ role: "anon", iss: "supabase-demo" });
const ENV = {
  CAFERIDE_SUPABASE_URL: "http://127.0.0.1:54321",
  CAFERIDE_SUPABASE_ANON_KEY: ANON_KEY,
};

const XOR_KEY = 0x5a;

function makeEncryption(available = true): AuthEncryption {
  return {
    isAvailable: () => available,
    encrypt: (plain) => Buffer.from(Buffer.from(plain, "utf8").map((byte) => byte ^ XOR_KEY)),
    decrypt: (data) => {
      if (!available) throw new Error("decrypt failed");
      return Buffer.from(data.map((byte) => byte ^ XOR_KEY)).toString("utf8");
    },
  };
}

// ---- Fake Supabase client ---------------------------------------------------

interface FakeCall {
  method: string;
  args: unknown[];
}

class FakeClient implements AuthServiceClient {
  readonly url: string;
  readonly storage: AuthTokenStorage;
  calls: FakeCall[] = [];
  profiles = new Map<string, Record<string, unknown>>();
  codes = new Map<string, { user: AuthUserRecord; session: AuthSessionRecord }>();
  private users = new Map<string, { user: AuthUserRecord; password: string }>();
  private tokenCounter = 0;

  skipAutoProfile = false;
  signUpMode: "session" | "confirmation" | "obfuscated" = "session";
  signUpError: unknown = null;
  signInError: unknown = null;
  otpError: unknown = null;
  oauthError: unknown = null;
  oauthUrlOverride: string | null = null;
  exchangeError: unknown = null;
  exchangeThrows: Error | null = null;
  getUserError: unknown = null;
  getUserThrows: Error | null = null;
  getSessionError: unknown = null;
  profileError: unknown = null;
  signOutError: unknown = null;
  signOutThrows: Error | null = null;

  constructor(url: string, storage: AuthTokenStorage) {
    this.url = url;
    this.storage = storage;
  }

  seedUser(input: {
    email: string;
    displayName?: string;
    handle?: string | null;
    password?: string;
  }): { user: AuthUserRecord; profile: Record<string, unknown> } {
    const email = input.email.toLowerCase();
    const local = email.split("@")[0] ?? "rider";
    const user: AuthUserRecord = {
      id: randomUUID(),
      email,
      user_metadata: input.displayName ? { display_name: input.displayName } : {},
      identities: [{ id: "seed" }],
    };
    this.users.set(email, { user, password: input.password ?? "ProbePass123" });
    const profile: Record<string, unknown> = {
      id: user.id,
      handle: input.handle === undefined ? `${local.replace(/[^a-z0-9]/g, "_").slice(0, 16)}_ab12` : input.handle,
      display_name: input.displayName ?? local,
      avatar_key: null,
      units: "metric",
      visibility: "friends",
    };
    if (!this.skipAutoProfile) this.profiles.set(user.id, profile);
    return { user, profile };
  }

  makeSession(user: AuthUserRecord): AuthSessionRecord {
    this.tokenCounter++;
    return {
      access_token: `access-secret-${this.tokenCounter}`,
      refresh_token: `refresh-secret-${this.tokenCounter}`,
      user,
    };
  }

  prepareCode(code: string, user: AuthUserRecord): AuthSessionRecord {
    const session = this.makeSession(user);
    this.codes.set(code, { user, session });
    return session;
  }

  private writeSession(session: AuthSessionRecord): void {
    this.storage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  }

  private readSession(): AuthSessionRecord | null {
    const raw = this.storage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as AuthSessionRecord;
      return parsed && typeof parsed === "object" && parsed.user ? parsed : null;
    } catch {
      return null;
    }
  }

  private ensureProfile(user: AuthUserRecord, displayNameOverride?: string): void {
    if (this.skipAutoProfile || this.profiles.has(user.id)) return;
    const email = user.email ?? "";
    const local = email.split("@")[0] ?? "rider";
    const localHandle = local.replace(/[^a-z0-9_]+/g, "_").slice(0, 16) || "rider";
    this.profiles.set(user.id, {
      id: user.id,
      handle: `${localHandle}_${user.id.slice(0, 4)}`,
      display_name: displayNameOverride ?? local,
      avatar_key: null,
      units: "metric",
      visibility: "friends",
    });
  }

  readonly auth: AuthServiceClient["auth"] = {
    signUp: async (input) => {
      this.calls.push({ method: "signUp", args: [input] });
      if (this.signUpError) return { data: {}, error: this.signUpError };
      const email = input.email.toLowerCase();
      if (this.signUpMode === "obfuscated") {
        return {
          data: { user: { id: randomUUID(), email, identities: [], user_metadata: {} }, session: null },
          error: null,
        };
      }
      if (this.users.has(email)) {
        return {
          data: {},
          error: { code: "user_already_exists", status: 422, message: "User already registered" },
        };
      }
      const meta = input.options?.data ?? {};
      const metaName = typeof meta.display_name === "string" ? meta.display_name : undefined;
      const user: AuthUserRecord = {
        id: randomUUID(),
        email,
        user_metadata: metaName ? { display_name: metaName } : {},
        identities: [{ id: "new" }],
      };
      this.users.set(email, { user, password: input.password });
      this.ensureProfile(user, metaName);
      if (this.signUpMode === "confirmation") return { data: { user, session: null }, error: null };
      const session = this.makeSession(user);
      this.writeSession(session);
      return { data: { user, session }, error: null };
    },
    signInWithPassword: async (input) => {
      this.calls.push({ method: "signInWithPassword", args: [input] });
      if (this.signInError) return { data: {}, error: this.signInError };
      const email = input.email.toLowerCase();
      const entry = this.users.get(email);
      if (!entry || entry.password !== input.password) {
        return {
          data: {},
          error: { code: "invalid_credentials", status: 400, message: "Invalid login credentials" },
        };
      }
      this.ensureProfile(entry.user);
      const session = this.makeSession(entry.user);
      this.writeSession(session);
      return { data: { user: entry.user, session }, error: null };
    },
    signInWithOtp: async (input) => {
      this.calls.push({ method: "signInWithOtp", args: [input] });
      if (this.otpError) return { data: null, error: this.otpError };
      return { data: {}, error: null };
    },
    signInWithOAuth: async (input) => {
      this.calls.push({ method: "signInWithOAuth", args: [input] });
      if (this.oauthError) return { data: {}, error: this.oauthError };
      const redirectTo = input.options?.redirectTo ?? "";
      const url =
        this.oauthUrlOverride ??
        `${this.url}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectTo)}`;
      return { data: { url, provider: "google" }, error: null };
    },
    exchangeCodeForSession: async (code, options) => {
      this.calls.push({ method: "exchangeCodeForSession", args: [code, options] });
      if (this.exchangeThrows) throw this.exchangeThrows;
      if (this.exchangeError) return { data: {}, error: this.exchangeError };
      const entry = this.codes.get(code);
      if (!entry) {
        return {
          data: {},
          error: { code: "flow_state_not_found", status: 400, message: "invalid flow state" },
        };
      }
      this.codes.delete(code);
      this.ensureProfile(entry.user);
      this.writeSession(entry.session);
      return { data: { user: entry.user, session: entry.session }, error: null };
    },
    getSession: async () => {
      this.calls.push({ method: "getSession", args: [] });
      if (this.getSessionError) return { data: { session: null }, error: this.getSessionError };
      return { data: { session: this.readSession() }, error: null };
    },
    getUser: async () => {
      this.calls.push({ method: "getUser", args: [] });
      if (this.getUserThrows) throw this.getUserThrows;
      if (this.getUserError) return { data: { user: null }, error: this.getUserError };
      const session = this.readSession();
      if (!session) {
        return { data: { user: null }, error: { code: "session_not_found", status: 403, message: "no session" } };
      }
      return { data: { user: session.user }, error: null };
    },
    signOut: async (options) => {
      this.calls.push({ method: "signOut", args: [options] });
      const local = options?.scope === "local";
      if (!local) {
        if (this.signOutThrows) throw this.signOutThrows;
        if (this.signOutError) return { error: this.signOutError };
      }
      this.storage.removeItem(AUTH_STORAGE_KEY);
      return { error: null };
    },
  };

  from(_table: "profiles") {
    return {
      select: (_columns: string) => ({
        eq: (_column: string, value: string) => ({
          maybeSingle: async () => {
            this.calls.push({ method: "profiles.select", args: [value] });
            if (this.profileError) return { data: null, error: this.profileError };
            return { data: this.profiles.get(value) ?? null, error: null };
          },
        }),
      }),
    };
  }
}

// ---- Harness ----------------------------------------------------------------

interface HarnessOptions {
  dir?: string;
  env?: Record<string, string | undefined>;
  encryption?: AuthEncryption | null;
  setup?: (fake: FakeClient) => void;
  openExternal?: (url: string) => Promise<void> | void;
  timeouts?: AuthServiceOptions["timeouts"];
  now?: () => number;
}

function createHarness(options: HarnessOptions = {}) {
  const dir = options.dir ?? tempDir();
  const filePath = path.join(dir, "auth-session.enc");
  const states: AuthState[] = [];
  const logs: string[] = [];
  const opened: string[] = [];
  let current: FakeClient | null = null;
  const factory = (url: string, _anonKey: string, storage: AuthTokenStorage): AuthServiceClient => {
    const fake = new FakeClient(url, storage);
    options.setup?.(fake);
    current = fake;
    return fake;
  };
  const service = new AuthService({
    env: options.env ?? ENV,
    filePath,
    encryption: options.encryption === undefined ? makeEncryption() : options.encryption,
    createClient: factory,
    openExternal:
      options.openExternal ??
      ((url: string) => {
        opened.push(url);
      }),
    onStateChange: (state) => states.push(state),
    log: (message) => logs.push(message),
    timeouts: options.timeouts ?? { magicLinkMs: 5000, oauthMs: 5000 },
    now: options.now,
  });
  services.push(service);
  return {
    service,
    dir,
    filePath,
    states,
    logs,
    opened,
    fake: (): FakeClient => {
      if (!current) throw new Error("fake client was not created");
      return current;
    },
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function expectError(result: { ok: boolean; error?: AuthError }, code: string): void {
  expect(result.ok).toBe(false);
  expect(result.error?.code).toBe(code);
}

function expectSignedIn(result: { ok: boolean; state?: AuthState; error?: AuthError }): AuthState {
  expect(result.ok).toBe(true);
  if (!result.ok || !result.state) throw new Error("expected ok result with state");
  expect(result.state.status).toBe("signed_in");
  return result.state;
}

// ---- Tests ------------------------------------------------------------------

describe("auth service: configuration & unavailable mode", () => {
  it("reports unavailable with every provider off when env is missing or invalid", async () => {
    for (const env of [
      {},
      { CAFERIDE_SUPABASE_URL: ENV.CAFERIDE_SUPABASE_URL },
      { CAFERIDE_SUPABASE_URL: "http://evil.example", CAFERIDE_SUPABASE_ANON_KEY: ANON_KEY },
      { CAFERIDE_SUPABASE_URL: ENV.CAFERIDE_SUPABASE_URL, CAFERIDE_SUPABASE_ANON_KEY: jwt({ role: "service_role" }) },
      { CAFERIDE_SUPABASE_URL: ENV.CAFERIDE_SUPABASE_URL, CAFERIDE_SUPABASE_ANON_KEY: "garbage" },
    ]) {
      const h = createHarness({ env });
      const state = await h.service.init();
      expect(state).toMatchObject({
        status: "unavailable",
        configured: false,
        providers: { password: false, magicLink: false, google: false },
        user: null,
        profile: null,
        pending: null,
        flowError: null,
      });
      expectError(await h.service.signUp({ email: "a@b.co", password: "ProbePass123" }), "not_configured");
      expectError(
        await h.service.signInWithPassword({ email: "a@b.co", password: "ProbePass123" }),
        "not_configured",
      );
      expectError(await h.service.signInWithMagicLink({ email: "a@b.co" }), "not_configured");
      expectError(await h.service.signInWithGoogle(), "not_configured");
      expectError(await h.service.signOut(), "not_configured");
      expect((await h.service.cancelPending()).status).toBe("unavailable");
      // No client/storage was ever created for a missing, non-loopback or invalid config.
      expect(() => h.fake()).toThrow();
      expect(existsSync(h.filePath)).toBe(false);
    }
  });

  it("starts signed out with password + magic link enabled and Google only when flagged", async () => {
    const plain = createHarness();
    expect(await plain.service.init()).toMatchObject({
      status: "signed_out",
      configured: true,
      providers: { password: true, magicLink: true, google: false },
      user: null,
      profile: null,
    });
    const google = createHarness({ env: { ...ENV, CAFERIDE_SUPABASE_GOOGLE_ENABLED: "1" } });
    expect((await google.service.init()).providers).toEqual({
      password: true,
      magicLink: true,
      google: true,
    });
    expect(google.fake().url).toBe(ENV.CAFERIDE_SUPABASE_URL);
  });
});

describe("auth service: email/password accounts", () => {
  it("signs up with auto-confirm, auto-creates the profile and never exposes tokens", async () => {
    const h = createHarness();
    await h.service.init();
    const result = await h.service.signUp({
      email: " Rider@Example.test ",
      password: "ProbePass123",
      displayName: "  Luka   Milošević ",
    });
    const state = expectSignedIn(result);
    expect(result.ok && result.message).toContain("Account created");
    expect(state.user).toMatchObject({ email: "rider@example.test", displayName: "Luka Milošević" });
    expect(state.profile).toMatchObject({
      displayName: "Luka Milošević",
      units: "metric",
      visibility: "friends",
      id: state.user?.id,
    });
    expect(state.profile?.handle).toMatch(/^rider_[0-9a-f]{4}$/);
    expect(state.user?.handle).toBe(state.profile?.handle);
    expect(state.providers).toEqual({ password: true, magicLink: true, google: false });
    expect(h.states.at(-1)?.status).toBe("signed_in");

    // The persisted session file is encrypted: no token, e-mail or key text.
    expect(existsSync(h.filePath)).toBe(true);
    const raw = readFileSync(h.filePath, "utf8");
    for (const secret of ["access-secret-", "refresh-secret-", "rider@example.test", "Luka", ANON_KEY]) {
      expect(raw).not.toContain(secret);
    }
    const wrapper = JSON.parse(raw) as { version: number; data: string };
    expect(wrapper.version).toBe(1);
    const decrypted = makeEncryption().decrypt(Buffer.from(wrapper.data, "base64"));
    expect(decrypted).toContain("refresh-secret-");
    expect(decrypted).toContain(AUTH_STORAGE_KEY);

    // Projected state and results never carry session tokens or the anon key.
    const serialized = JSON.stringify({ state, states: h.states });
    expect(serialized).not.toContain("access-secret-");
    expect(serialized).not.toContain("refresh-secret-");
    expect(serialized).not.toContain("refresh_token");
    expect(serialized).not.toContain("access_token");
    expect(serialized).not.toContain(ANON_KEY);

    const signUpCall = h.fake().calls.find((call) => call.method === "signUp")?.args[0] as {
      email: string;
      options: { data: Record<string, unknown> };
    };
    expect(signUpCall.email).toBe("rider@example.test");
    expect(signUpCall.options.data).toEqual({ display_name: "Luka Milošević" });
  });

  it("maps duplicate sign-up, weak passwords and invalid input to friendly errors", async () => {
    const h = createHarness();
    await h.service.init();
    const first = await h.service.signUp({ email: "rider@example.test", password: "ProbePass123" });
    expect(first.ok).toBe(true);
    const duplicate = await h.service.signUp({ email: "rider@example.test", password: "ProbePass123" });
    expectError(duplicate, "email_in_use");
    expect(!duplicate.ok && duplicate.error.message).toContain("already exists");

    const weak = await h.service.signUp({ email: "new@example.test", password: "password" });
    expectError(weak, "weak_password");
    const invalidEmail = await h.service.signUp({ email: "not-an-email", password: "ProbePass123" });
    expectError(invalidEmail, "invalid_email");
    const missing = await h.service.signUp(null);
    expectError(missing, "invalid_input");
    // Validation failures never hit the network client (only the two real
    // sign-up attempts above reach it).
    expect(h.fake().calls.filter((call) => call.method === "signUp")).toHaveLength(2);

    h.fake().signUpMode = "obfuscated";
    expectError(
      await h.service.signUp({ email: "other@example.test", password: "ProbePass123" }),
      "email_in_use",
    );
  });

  it("surfaces 'check your email' when the server requires confirmation", async () => {
    const h = createHarness({ setup: (fake) => (fake.signUpMode = "confirmation") });
    await h.service.init();
    const result = await h.service.signUp({ email: "confirm@example.test", password: "ProbePass123" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.pendingConfirmation).toBe(true);
    expect(result.message).toContain("confirm your account");
    expect(result.state.status).toBe("signed_out");
    expect(result.state.pending).toBeNull();
    expect(existsSync(h.filePath)).toBe(false);
  });

  it("signs out, rejects wrong passwords and signs back in with the profile", async () => {
    const h = createHarness();
    await h.service.init();
    const created = expectSignedIn(
      await h.service.signUp({ email: "signin@example.test", password: "ProbePass123", displayName: "Sign In Rider" }),
    );
    const signOut = await h.service.signOut();
    expect(signOut.ok).toBe(true);
    if (!signOut.ok) return;
    expect(signOut.state.status).toBe("signed_out");
    expect(signOut.state.user).toBeNull();
    expect(signOut.state.profile).toBeNull();
    expect(signOut.message).toContain("Signed out");
    expect(existsSync(h.filePath)).toBe(false);
    expect(h.fake().calls.some((call) => call.method === "signOut" && (call.args[0] as { scope?: string } | undefined)?.scope === "local")).toBe(true);

    const wrong = await h.service.signInWithPassword({ email: "signin@example.test", password: "WrongPass123" });
    expectError(wrong, "invalid_credentials");
    expect(!wrong.ok && wrong.error.message).toBe("Email or password is incorrect.");
    expect((await h.service.getState()).status).toBe("signed_out");
    expect(existsSync(h.filePath)).toBe(false);

    const invalid = await h.service.signInWithPassword({ email: "signin@example.test", password: "" });
    expectError(invalid, "invalid_input");

    const signedIn = await h.service.signInWithPassword({ email: "SignIn@Example.test", password: "ProbePass123" });
    const state = expectSignedIn(signedIn);
    expect(state.user?.id).toBe(created.user?.id);
    expect(state.profile?.handle).toBe(created.profile?.handle);
    expect(state.profile?.displayName).toBe("Sign In Rider");
    expect(existsSync(h.filePath)).toBe(true);
  });

  it("maps network failures, rate limits and still signs out locally when offline", async () => {
    const h = createHarness();
    await h.service.init();
    h.fake().signInError = new TypeError("fetch failed: connect ECONNREFUSED 127.0.0.1:54321");
    const offline = await h.service.signInWithPassword({ email: "rider@example.test", password: "ProbePass123" });
    expectError(offline, "network");
    expect(!offline.ok && offline.error.message).toContain("Can't reach the account server");
    h.fake().signInError = { code: "over_request_rate_limit", status: 429, message: "Request rate limit reached" };
    expectError(
      await h.service.signInWithPassword({ email: "rider@example.test", password: "ProbePass123" }),
      "rate_limited",
    );
    h.fake().signInError = { code: "email_not_confirmed", status: 400, message: "Email not confirmed" };
    const unconfirmed = await h.service.signInWithPassword({ email: "rider@example.test", password: "ProbePass123" });
    expectError(unconfirmed, "email_not_confirmed");
    h.fake().signInError = null;

    // Offline sign-out: the server call fails/throws, local tokens still go.
    await h.service.signUp({ email: "offline@example.test", password: "ProbePass123" });
    expect(existsSync(h.filePath)).toBe(true);
    h.fake().signOutError = { code: "request_timeout", status: 0, message: "timeout" };
    const signedOut = await h.service.signOut();
    expect(signedOut.ok).toBe(true);
    expect((await h.service.getState()).status).toBe("signed_out");
    expect(existsSync(h.filePath)).toBe(false);

    await h.service.signUp({ email: "offline2@example.test", password: "ProbePass123" });
    h.fake().signOutError = null;
    h.fake().signOutThrows = new TypeError("fetch failed");
    const signedOut2 = await h.service.signOut();
    expect(signedOut2.ok).toBe(true);
    expect((await h.service.getState()).status).toBe("signed_out");
    expect(existsSync(h.filePath)).toBe(false);
  });

  it("keeps the rider signed in with a non-fatal note when the profile is missing or fails", async () => {
    const missing = createHarness({ setup: (fake) => (fake.skipAutoProfile = true) });
    await missing.service.init();
    const state = expectSignedIn(
      await missing.service.signUp({ email: "noprofile@example.test", password: "ProbePass123", displayName: "No Profile" }),
    );
    expect(state.profile).toBeNull();
    expect(state.user).toMatchObject({ email: "noprofile@example.test", displayName: "No Profile" });
    expect(state.profileError).toContain("hasn't been set up");

    const failing = createHarness({
      setup: (fake) => (fake.profileError = { code: "boom", status: 500, message: "internal db detail" }),
    });
    await failing.service.init();
    const failedState = expectSignedIn(
      await failing.service.signUp({ email: "profilefail@example.test", password: "ProbePass123" }),
    );
    expect(failedState.profile).toBeNull();
    expect(failedState.profileError).toBe("Some rider profile details couldn't be loaded from the cloud.");
    expect(JSON.stringify(failedState)).not.toContain("internal db detail");
  });

  it("logs only generic codes — never tokens, e-mails or keys", async () => {
    const h = createHarness();
    await h.service.init();
    h.fake().signInError = { code: "unexpected_failure", status: 400, message: "rider@example.test stack trace" };
    await h.service.signInWithPassword({ email: "logcheck@example.test", password: "WrongPass123" });
    await h.service.signUp({ email: "logcheck@example.test", password: "ProbePass123" });
    await h.service.signOut();
    const joined = h.logs.join("\n");
    expect(joined).toContain("auth request failed: unknown");
    expect(joined).not.toContain("logcheck@example.test");
    expect(joined).not.toContain("access-secret-");
    expect(joined).not.toContain("refresh-secret-");
    expect(joined).not.toContain(ANON_KEY);
    expect(joined).not.toContain("WrongPass123");
  });
});

describe("auth service: encrypted session restore", () => {
  it("restores and validates a persisted session on startup", async () => {
    const dir = tempDir();
    const first = createHarness({ dir });
    await first.service.init();
    const created = expectSignedIn(
      await first.service.signUp({ email: "persist@example.test", password: "ProbePass123", displayName: "Persist Rider" }),
    );
    const userId = created.user?.id ?? "";
    const handle = created.profile?.handle ?? "";
    // Simulate app restart: same encrypted file, fresh client + service.
    const second = createHarness({
      dir,
      setup: (fake) => {
        fake.profiles.set(userId, {
          id: userId,
          handle,
          display_name: "Persist Rider",
          avatar_key: null,
          units: "metric",
          visibility: "friends",
        });
      },
    });
    const restored = await second.service.init();
    expect(restored.status).toBe("signed_in");
    expect(restored.user).toMatchObject({ id: userId, email: "persist@example.test", displayName: "Persist Rider" });
    expect(restored.profile).toMatchObject({ id: userId, handle, displayName: "Persist Rider", units: "metric" });
    expect(restored.profileError).toBeNull();
    expect(restored.pending).toBeNull();
    expect(restored.flowError).toBeNull();
    expect(second.fake().calls.map((call) => call.method)).toContain("getSession");
    expect(second.fake().calls.map((call) => call.method)).toContain("getUser");
  });

  it("clears revoked or invalid sessions gracefully without crashing", async () => {
    const dir = tempDir();
    const first = createHarness({ dir });
    await first.service.init();
    await first.service.signUp({ email: "revoked@example.test", password: "ProbePass123" });
    expect(existsSync(first.filePath)).toBe(true);

    const revoked = createHarness({
      dir,
      setup: (fake) => {
        fake.getUserError = { code: "session_not_found", status: 403, message: "Session not found" };
      },
    });
    const state = await revoked.service.init();
    expect(state.status).toBe("signed_out");
    expect(state.user).toBeNull();
    expect(existsSync(revoked.filePath)).toBe(false);

    // Refresh-token revocation surfaces from getSession() instead.
    const second = createHarness({ dir });
    await second.service.init();
    await second.service.signUp({ email: "revoked2@example.test", password: "ProbePass123" });
    const refreshRevoked = createHarness({
      dir,
      setup: (fake) => {
        fake.getSessionError = {
          code: "refresh_token_not_found",
          status: 400,
          message: "Invalid Refresh Token: Refresh Token Not Found",
        };
      },
    });
    expect((await refreshRevoked.service.init()).status).toBe("signed_out");
    expect(existsSync(refreshRevoked.filePath)).toBe(false);
  });

  it("keeps a cached rider signed in when validation fails transiently", async () => {
    const dir = tempDir();
    const first = createHarness({ dir });
    await first.service.init();
    const created = expectSignedIn(
      await first.service.signUp({ email: "offline@example.test", password: "ProbePass123", displayName: "Offline Rider" }),
    );
    const userId = created.user?.id ?? "";
    const handle = created.profile?.handle ?? "";
    const offline = createHarness({
      dir,
      setup: (fake) => {
        fake.profiles.set(userId, {
          id: userId,
          handle,
          display_name: "Offline Rider",
          avatar_key: null,
          units: "metric",
          visibility: "friends",
        });
        fake.getUserError = { name: "AuthRetryableFetchError", status: 0, message: "Failed to fetch" };
      },
    });
    const restored = await offline.service.init();
    expect(restored.status).toBe("signed_in");
    expect(restored.user?.email).toBe("offline@example.test");
    expect(restored.profile?.handle).toBe(handle);
    expect(restored.profileError).toContain("Couldn't refresh account details");
  });

  it("discards a corrupt session file and starts signed out", async () => {
    const dir = tempDir();
    const filePath = path.join(dir, "auth-session.enc");
    writeFileSync(filePath, "{corrupt");
    const h = createHarness({ dir });
    const state = await h.service.init();
    expect(state.status).toBe("signed_out");
    expect(existsSync(filePath)).toBe(false);
    expect(h.logs.join("\n")).toContain("session storage: corrupt_file_discarded");
  });

  it("keeps sessions memory-only (no plaintext file) when OS encryption is unavailable", async () => {
    const dir = tempDir();
    const h = createHarness({ dir, encryption: makeEncryption(false) });
    await h.service.init();
    const state = expectSignedIn(
      await h.service.signUp({ email: "memory@example.test", password: "ProbePass123" }),
    );
    expect(state.user?.email).toBe("memory@example.test");
    expect(existsSync(path.join(dir, "auth-session.enc"))).toBe(false);
    expect(h.logs.join("\n")).toContain("session storage: encryption_unavailable");
    expect((await h.service.getState()).status).toBe("signed_in");
    const out = await h.service.signOut();
    expect(out.ok).toBe(true);
    expect(existsSync(path.join(dir, "auth-session.enc"))).toBe(false);
  });
});

describe("auth service: magic link + loopback PKCE", () => {
  it("sends a magic link with a loopback redirect and signs in when the code is exchanged", async () => {
    const h = createHarness({ now: () => 1700000000000 });
    await h.service.init();
    const seeded = h.fake().seedUser({ email: "magic@example.test", displayName: "Magic Rider" });
    const result = await h.service.signInWithMagicLink({ email: "Magic@Example.test" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message).toBe("Check your email for a sign-in link.");
    expect(result.state.status).toBe("signed_out");
    expect(result.state.pending).toEqual({ kind: "magic_link", since: 1700000000000 });
    expect(result.state.flowError).toBeNull();

    const otp = h.fake().calls.find((call) => call.method === "signInWithOtp")?.args[0] as {
      email: string;
      options: { emailRedirectTo: string; shouldCreateUser: boolean };
    };
    expect(otp.email).toBe("magic@example.test");
    expect(otp.options.shouldCreateUser).toBe(true);
    expect(otp.options.emailRedirectTo).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(h.states.at(-1)?.pending?.kind).toBe("magic_link");

    // Clicking the e-mail link lands on GoTrue, which redirects here with a code.
    const redirectUrl = otp.options.emailRedirectTo;
    h.fake().prepareCode("magic-code-1", seeded.user);
    const response = await fetch(`${redirectUrl}?code=magic-code-1`);
    expect(response.status).toBe(200);
    const page = await response.text();
    expect(page).toContain("You&#39;re signed in");
    expect(page).toContain("close this tab");

    await waitFor(() => h.states.some((state) => state.status === "signed_in"));
    const state = await h.service.getState();
    expect(state.status).toBe("signed_in");
    expect(state.pending).toBeNull();
    expect(state.flowError).toBeNull();
    expect(state.user).toMatchObject({ id: seeded.user.id, email: "magic@example.test", displayName: "Magic Rider" });
    expect(state.profile?.handle).toBe(seeded.profile.handle);
    const exchange = h.fake().calls.find((call) => call.method === "exchangeCodeForSession");
    expect(exchange?.args[0]).toBe("magic-code-1");
    expect(existsSync(h.filePath)).toBe(true);
    // Listener is closed after the flow.
    await expect(fetch(`${redirectUrl}?code=second`)).rejects.toThrow();
  });

  it("cancels a pending magic-link wait and closes the listener", async () => {
    const h = createHarness();
    await h.service.init();
    const sent = await h.service.signInWithMagicLink({ email: "cancel@example.test" });
    expect(sent.ok).toBe(true);
    const redirectUrl = (h.fake().calls.find((call) => call.method === "signInWithOtp")?.args[0] as {
      options: { emailRedirectTo: string };
    }).options.emailRedirectTo;
    const cancelled = await h.service.cancelPending();
    expect(cancelled.pending).toBeNull();
    expect(cancelled.status).toBe("signed_out");
    await expect(fetch(`${redirectUrl}?code=late`)).rejects.toThrow();
    expect((await h.service.getState()).pending).toBeNull();
  });

  it("times out a pending magic-link wait with a retryable message", async () => {
    const h = createHarness({ timeouts: { magicLinkMs: 30, oauthMs: 5000 } });
    await h.service.init();
    const sent = await h.service.signInWithMagicLink({ email: "slow@example.test" });
    expect(sent.ok).toBe(true);
    const redirectUrl = (h.fake().calls.find((call) => call.method === "signInWithOtp")?.args[0] as {
      options: { emailRedirectTo: string };
    }).options.emailRedirectTo;
    await waitFor(() => h.states.some((state) => state.flowError !== null));
    const state = await h.service.getState();
    expect(state.pending).toBeNull();
    expect(state.flowError).toMatchObject({ code: "oauth_timeout" });
    expect(state.flowError?.message).toContain("timed out");
    await expect(fetch(`${redirectUrl}?code=late`)).rejects.toThrow();
  });

  it("shows a safe error page when the code exchange fails", async () => {
    const h = createHarness();
    await h.service.init();
    const sent = await h.service.signInWithMagicLink({ email: "exchange@example.test" });
    expect(sent.ok).toBe(true);
    const redirectUrl = (h.fake().calls.find((call) => call.method === "signInWithOtp")?.args[0] as {
      options: { emailRedirectTo: string };
    }).options.emailRedirectTo;
    const response = await fetch(`${redirectUrl}?code=unknown-or-used`);
    expect(response.status).toBe(400);
    const page = await response.text();
    expect(page).toContain("Sign-in didn&#39;t finish");
    expect(page).not.toContain("flow state");
    await waitFor(() => h.states.some((state) => state.flowError !== null));
    const state = await h.service.getState();
    expect(state.status).toBe("signed_out");
    expect(state.pending).toBeNull();
    expect(state.flowError).toMatchObject({ code: "oauth_failed" });
  });

  it("reports rate limits/callback-busy failures and leaves no pending listener", async () => {
    const h = createHarness();
    await h.service.init();
    h.fake().otpError = { code: "over_email_send_rate_limit", status: 429, message: "limit" };
    const limited = await h.service.signInWithMagicLink({ email: "rate@example.test" });
    expectError(limited, "rate_limited");
    expect((await h.service.getState()).pending).toBeNull();
    const redirectUrl = (h.fake().calls.find((call) => call.method === "signInWithOtp")?.args[0] as {
      options: { emailRedirectTo: string };
    }).options.emailRedirectTo;
    await expect(fetch(`${redirectUrl}?code=late`)).rejects.toThrow();

    expectError(await h.service.signInWithMagicLink({ email: "bad" }), "invalid_email");
  });

  it("rejects a duplicate magic-link request cleanly and keeps only the newest listener", async () => {
    const h = createHarness();
    await h.service.init();
    await h.service.signInWithMagicLink({ email: "first@example.test" });
    await h.service.signInWithMagicLink({ email: "second@example.test" });
    const otpCalls = h.fake().calls.filter((call) => call.method === "signInWithOtp");
    expect(otpCalls).toHaveLength(2);
    const firstUrl = (otpCalls[0]?.args[0] as { options: { emailRedirectTo: string } }).options.emailRedirectTo;
    const secondUrl = (otpCalls[1]?.args[0] as { options: { emailRedirectTo: string } }).options.emailRedirectTo;
    await expect(fetch(`${firstUrl}?code=old`)).rejects.toThrow();
    const pending = (await h.service.getState()).pending;
    expect(pending?.kind).toBe("magic_link");
    // New listener is still alive.
    expect(new URL(secondUrl).port).not.toBe(new URL(firstUrl).port);
    await h.service.cancelPending();
  });
});

describe("auth service: Google OAuth gating + PKCE loopback", () => {
  const googleEnv = { ...ENV, CAFERIDE_SUPABASE_GOOGLE_ENABLED: "1" };

  it("keeps Google disabled cleanly when not flagged", async () => {
    const h = createHarness();
    await h.service.init();
    h.fake().seedUser({ email: "google@example.test" });
    const result = await h.service.signInWithGoogle();
    expectError(result, "provider_disabled");
    expect(!result.ok && result.error.message).toContain("Google sign-in isn't configured");
    expect(h.opened).toEqual([]);
    expect(h.fake().calls.some((call) => call.method === "signInWithOAuth")).toBe(false);
    expect((await h.service.getState()).pending).toBeNull();
  });

  it("opens the system browser with a loopback PKCE URL and signs in on callback", async () => {
    const h = createHarness({ env: googleEnv });
    await h.service.init();
    const seeded = h.fake().seedUser({ email: "google@example.test", displayName: "Google Rider" });
    const result = await h.service.signInWithGoogle();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.message).toContain("Finish signing in with Google");
    expect(result.state.pending?.kind).toBe("google");

    const oauthCall = h.fake().calls.find((call) => call.method === "signInWithOAuth")?.args[0] as {
      provider: string;
      options: { redirectTo: string; skipBrowserRedirect: boolean };
    };
    expect(oauthCall.provider).toBe("google");
    expect(oauthCall.options.skipBrowserRedirect).toBe(true);
    const redirectTo = oauthCall.options.redirectTo;
    expect(redirectTo).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
    expect(h.opened).toHaveLength(1);
    const openedUrl = new URL(h.opened[0] ?? "");
    expect(openedUrl.origin).toBe(ENV.CAFERIDE_SUPABASE_URL);
    expect(openedUrl.searchParams.get("provider")).toBe("google");
    expect(openedUrl.searchParams.get("redirect_to")).toBe(redirectTo);

    h.fake().prepareCode("google-code-1", seeded.user);
    const response = await fetch(`${redirectTo}?code=google-code-1`);
    expect(response.status).toBe(200);
    expect(await response.text()).toContain("You&#39;re signed in");
    await waitFor(() => h.states.some((state) => state.status === "signed_in"));
    const state = await h.service.getState();
    expect(state.status).toBe("signed_in");
    expect(state.pending).toBeNull();
    expect(state.user).toMatchObject({ id: seeded.user.id, email: "google@example.test", displayName: "Google Rider" });
    expect(state.profile?.handle).toBe(seeded.profile.handle);
  });

  it("maps an access_denied callback to a cancelled flow error and clears it on the next try", async () => {
    const h = createHarness({ env: googleEnv });
    await h.service.init();
    const result = await h.service.signInWithGoogle();
    expect(result.ok).toBe(true);
    const redirectTo = (h.fake().calls.find((call) => call.method === "signInWithOAuth")?.args[0] as {
      options: { redirectTo: string };
    }).options.redirectTo;
    const response = await fetch(
      `${redirectTo}?error=access_denied&error_code=otp_expired&error_description=User+denied+consent`,
    );
    expect(response.status).toBe(400);
    expect(await response.text()).toContain("Sign-in was cancelled.");
    await waitFor(() => h.states.some((state) => state.flowError !== null));
    const state = await h.service.getState();
    expect(state.status).toBe("signed_out");
    expect(state.pending).toBeNull();
    expect(state.flowError).toMatchObject({ code: "oauth_cancelled", message: "Sign-in was cancelled." });
    expect(h.logs.join("\n")).not.toContain("User denied consent");

    // Starting another flow clears the previous flow error.
    const retry = await h.service.signInWithMagicLink({ email: "retry@example.test" });
    expect(retry.ok && retry.state.flowError).toBeNull();
    await h.service.cancelPending();
  });

  it("maps exchange failures to oauth_failed without leaking server details", async () => {
    const h = createHarness({ env: googleEnv });
    await h.service.init();
    await h.service.signInWithGoogle();
    const redirectTo = (h.fake().calls.find((call) => call.method === "signInWithOAuth")?.args[0] as {
      options: { redirectTo: string };
    }).options.redirectTo;
    h.fake().exchangeError = { code: "flow_state_not_found", status: 400, message: "invalid flow state" };
    const response = await fetch(`${redirectTo}?code=bad`);
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain("flow state");
    await waitFor(() => h.states.some((state) => state.flowError !== null));
    const state = await h.service.getState();
    expect(state.pending).toBeNull();
    expect(state.flowError).toMatchObject({ code: "oauth_failed" });
  });

  it("refuses unexpected authorize URLs and handles browser-launch failures", async () => {
    const wrongOrigin = createHarness({
      env: googleEnv,
      setup: (fake) => (fake.oauthUrlOverride = "https://evil.example/authorize?provider=google"),
    });
    await wrongOrigin.service.init();
    expectError(await wrongOrigin.service.signInWithGoogle(), "oauth_failed");
    expect(wrongOrigin.opened).toEqual([]);
    expect((await wrongOrigin.service.getState()).pending).toBeNull();

    const noBrowser = createHarness({
      env: googleEnv,
      openExternal: () => {
        throw new Error("no browser available");
      },
    });
    await noBrowser.service.init();
    expectError(await noBrowser.service.signInWithGoogle(), "oauth_failed");
    const state = await noBrowser.service.getState();
    expect(state.pending).toBeNull();
    expect(state.flowError?.message).toBe("Couldn't open your browser to finish signing in.");
    const redirectTo = (noBrowser.fake().calls.find((call) => call.method === "signInWithOAuth")?.args[0] as {
      options: { redirectTo: string };
    }).options.redirectTo;
    await expect(fetch(`${redirectTo}?code=late`)).rejects.toThrow();

    const providerDown = createHarness({
      env: googleEnv,
      setup: (fake) => (fake.oauthError = { code: "provider_disabled", status: 400, message: "provider is not enabled" }),
    });
    await providerDown.service.init();
    expectError(await providerDown.service.signInWithGoogle(), "provider_disabled");
    expect(providerDown.opened).toEqual([]);
    expect((await providerDown.service.getState()).pending).toBeNull();
  });

  it("cancels a pending Google wait and closes the loopback listener", async () => {
    const h = createHarness({ env: googleEnv, timeouts: { magicLinkMs: 5000, oauthMs: 5000 } });
    await h.service.init();
    await h.service.signInWithGoogle();
    const redirectTo = (h.fake().calls.find((call) => call.method === "signInWithOAuth")?.args[0] as {
      options: { redirectTo: string };
    }).options.redirectTo;
    const cancelled = await h.service.cancelPending();
    expect(cancelled.pending).toBeNull();
    await expect(fetch(`${redirectTo}?code=late`)).rejects.toThrow();
  });
});

describe("auth service: main-process cloud client accessor", () => {
  it("exposes the authenticated client only while configured and signed in", async () => {
    const unconfigured = createHarness({ env: {} });
    await unconfigured.service.init();
    expect(unconfigured.service.getCloudClient()).toBeNull();

    const h = createHarness();
    await h.service.init();
    expect(h.fake().calls.some((call) => call.method === "getSession")).toBe(true);
    // Signed out: no client leaks to the sync service.
    expect(h.service.getCloudClient()).toBeNull();

    const signedUp = await h.service.signUp({
      email: "sync-rider@example.test",
      password: "ProbePass123",
      displayName: "Sync Rider",
    });
    expect(signedUp.ok).toBe(true);
    if (signedUp.ok) expect(signedUp.state.status).toBe("signed_in");
    // While signed in, sync borrows the same authenticated client (same JWT).
    expect(h.service.getCloudClient()).toBe(h.fake());

    await h.service.signOut();
    expect(h.service.getCloudClient()).toBeNull();

    const signedIn = await h.service.signInWithPassword({
      email: "sync-rider@example.test",
      password: "ProbePass123",
    });
    expect(signedIn.ok).toBe(true);
    expect(h.service.getCloudClient()).toBe(h.fake());
    h.service.dispose();
    expect(h.service.getCloudClient()).toBeNull();
  });
});

describe("auth service: profile projection refresh (Step 7)", () => {
  it("updates projected display name/handle/units/visibility without network calls or touching session", async () => {
    const h = createHarness();
    await h.service.init();
    h.fake().seedUser({
      email: "ada@example.test",
      displayName: "Cloud Ada",
      handle: "ada_ab12",
      password: "ProbePass123",
    });
    await h.service.signInWithPassword({ email: "ada@example.test", password: "ProbePass123" });
    const callsBefore = h.fake().calls.length;
    const statesBefore = h.states.length;

    h.service.updateProfileProjection({
      displayName: "Account Ada",
      handle: "@ADA_UPDATED",
      units: "imperial",
      visibility: "public",
    });
    const state = await h.service.getState();
    expect(state.profile).toMatchObject({
      handle: "ada_updated",
      displayName: "Account Ada",
      units: "imperial",
      visibility: "public",
    });
    expect(state.user).toMatchObject({
      displayName: "Account Ada",
      handle: "ada_updated",
    });
    expect(h.states.length).toBeGreaterThan(statesBefore);
    // No extra Supabase calls; same-values update is a no-op event.
    expect(h.fake().calls.length).toBe(callsBefore);
    const afterUpdate = h.states.length;
    h.service.updateProfileProjection({
      displayName: "Account Ada",
      handle: "ada_updated",
      units: "imperial",
      visibility: "public",
    });
    expect(h.states.length).toBe(afterUpdate);
    // Invalid handle/units/visibility keep existing projections safely.
    h.service.updateProfileProjection({
      handle: "Bad Handle!",
      units: "stones",
      visibility: "everyone",
    });
    expect((await h.service.getState()).profile).toMatchObject({
      handle: "ada_updated",
      units: "imperial",
      visibility: "public",
    });
    // Signed-out service ignores projection updates.
    await h.service.signOut();
    const signedOutStates = h.states.length;
    h.service.updateProfileProjection({ displayName: "Nope" });
    expect(h.states.length).toBe(signedOutStates);
  });
});
