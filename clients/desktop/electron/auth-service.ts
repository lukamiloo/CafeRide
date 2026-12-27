// Main-process account service. Owns the Supabase client (anon key + user
// session), encrypted session persistence, e-mail/password, magic-link and
// Google PKCE flows, profile projection and the renderer-facing auth state.
//
// Deliberately Electron-free: `safeStorage`, `shell.openExternal` and IPC
// wiring are injected by auth-runtime.ts, so every path here is unit-testable
// with a fake client/cipher in temp directories. No tokens, e-mails, keys or
// raw server errors are ever logged or returned to the renderer.
import { createClient } from "@supabase/supabase-js";
import { normalizeUuid } from "./activity-contract";
import {
  cloneAuthState,
  normalizeMagicLinkInput,
  normalizeSignInInput,
  normalizeSignUpInput,
  unavailableAuthState,
  type AuthActionResult,
  type AuthError,
  type AuthPendingKind,
  type AuthProfile,
  type AuthProviders,
  type AuthState,
  type AuthUser,
} from "./auth-contract";
import { resolveAuthConfig, type ResolvedAuthConfig } from "./auth-config";
import {
  authError,
  isInvalidSessionError,
  mapAuthError,
  mapCallbackError,
  mapExchangeError,
} from "./auth-errors";
import {
  LoopbackCallbackServer,
  MAGIC_LINK_TIMEOUT_MS,
  OAUTH_TIMEOUT_MS,
  type CallbackPage,
  type CallbackQuery,
  type LoopbackOutcome,
} from "./auth-redirect";
import {
  createAuthTokenStorage,
  resolveAuthSessionPath,
  type AuthEncryption,
  type AuthTokenStorage,
  type AuthStorageWarning,
} from "./auth-session-store";

export const AUTH_STORAGE_KEY = "caferide-auth";
const PROFILE_COLUMNS = "id, handle, display_name, avatar_key, units, visibility";
const PROFILE_RESTORE_TIMEOUT_MS = 8000;
const SIGN_OUT_TIMEOUT_MS = 6000;
const TRANSIENT_PROFILE_NOTE = "Couldn't refresh account details right now. You're still signed in.";

// ---- Minimal structural client types (real SupabaseClient is cast in the factory) ----

export interface AuthUserRecord {
  id: string;
  email?: string | null;
  user_metadata?: Record<string, unknown> | null;
  app_metadata?: Record<string, unknown> | null;
  identities?: unknown[] | null;
}

export interface AuthSessionRecord {
  access_token?: string;
  refresh_token?: string;
  user: AuthUserRecord;
}

export interface AuthOpData {
  user?: AuthUserRecord | null;
  session?: AuthSessionRecord | null;
}

export interface AuthOpResult {
  data: AuthOpData;
  error: unknown | null;
}

export interface AuthServiceClient {
  auth: {
    signUp(input: {
      email: string;
      password: string;
      options?: { data?: Record<string, unknown> };
    }): Promise<AuthOpResult>;
    signInWithPassword(input: { email: string; password: string }): Promise<AuthOpResult>;
    signInWithOtp(input: {
      email: string;
      options?: { emailRedirectTo?: string; shouldCreateUser?: boolean };
    }): Promise<{ data: unknown; error: unknown | null }>;
    signInWithOAuth(input: {
      provider: "google";
      options?: { redirectTo?: string; skipBrowserRedirect?: boolean };
    }): Promise<{ data: { url?: string | null; provider?: string }; error: unknown | null }>;
    exchangeCodeForSession(
      code: string,
      options?: { flowId?: string },
    ): Promise<AuthOpResult>;
    getSession(): Promise<{ data: { session: AuthSessionRecord | null }; error: unknown | null }>;
    getUser(): Promise<{ data: { user: AuthUserRecord | null }; error: unknown | null }>;
    signOut(options?: { scope?: "global" | "local" | "others" }): Promise<{ error: unknown | null }>;
  };
  from(table: "profiles"): {
    select(columns: string): {
      eq(column: string, value: string): {
        maybeSingle(): Promise<{ data: unknown; error: unknown | null }>;
      };
    };
  };
}

export interface AuthFlowTimeouts {
  magicLinkMs?: number;
  oauthMs?: number;
}

export interface AuthServiceOptions {
  env?: Record<string, string | undefined>;
  filePath?: string;
  encryption?: AuthEncryption | null;
  createClient?: (
    url: string,
    anonKey: string,
    storage: AuthTokenStorage,
  ) => AuthServiceClient;
  openExternal?: (url: string) => Promise<void> | void;
  onStateChange?: (state: AuthState) => void;
  log?: (message: string) => void;
  now?: () => number;
  timeouts?: AuthFlowTimeouts;
}

interface PendingFlow {
  token: number;
  kind: AuthPendingKind;
  server: LoopbackCallbackServer;
  exchangeError: AuthError | null;
}

function defaultCreateClient(
  url: string,
  anonKey: string,
  storage: AuthTokenStorage,
): AuthServiceClient {
  return createClient(url, anonKey, {
    auth: {
      flowType: "pkce",
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
      storage,
      storageKey: AUTH_STORAGE_KEY,
    },
  }) as unknown as AuthServiceClient;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeProfileProjectionHandle(value: string): string | null {
  const cleaned = value.trim().replace(/^@+/, "").toLowerCase();
  return /^[a-z0-9_]{3,24}$/.test(cleaned) ? cleaned : null;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) return null;
  return cleaned.slice(0, max);
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  onTimeout: () => T,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(onTimeout());
    }, ms);
    timer.unref?.();
    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export class AuthService {
  readonly config: ResolvedAuthConfig;

  private readonly options: AuthServiceOptions;
  private readonly filePath: string;
  private readonly log: (message: string) => void;
  private storage: AuthTokenStorage | null = null;
  private client: AuthServiceClient | null = null;
  private state: AuthState;
  private initPromise: Promise<void> | null = null;
  private pendingFlow: PendingFlow | null = null;
  private flowToken = 0;
  private disposed = false;
  private readonly magicLinkTimeoutMs: number;
  private readonly oauthTimeoutMs: number;
  private readonly now: () => number;

  constructor(options: AuthServiceOptions = {}) {
    this.options = options;
    const env = options.env ?? process.env;
    this.config = resolveAuthConfig(env);
    this.filePath = options.filePath ?? resolveAuthSessionPath(env);
    this.log = options.log ?? (() => {});
    this.now = options.now ?? (() => Date.now());
    this.magicLinkTimeoutMs = options.timeouts?.magicLinkMs ?? MAGIC_LINK_TIMEOUT_MS;
    this.oauthTimeoutMs = options.timeouts?.oauthMs ?? OAUTH_TIMEOUT_MS;
    this.state = this.config.configured ? this.signedOutState() : unavailableAuthState();
  }

  // ---- Public API (main process / IPC) --------------------------------------

  // Restores + validates a persisted session. Idempotent and never throws.
  async init(): Promise<AuthState> {
    await this.ensureReady();
    return this.snapshot();
  }

  async getState(): Promise<AuthState> {
    await this.ensureReady();
    return this.snapshot();
  }

  async signUp(raw: unknown): Promise<AuthActionResult> {
    if (!this.config.configured) return this.fail(authError("not_configured"));
    const input = normalizeSignUpInput(raw);
    if (!input.ok) return this.fail(input.error);
    const client = await this.ensureReady();
    if (!client) return this.fail(authError("unknown"));
    this.dropPendingFlow();
    this.setState({ pending: null, flowError: null });
    try {
      const result = await client.auth.signUp({
        email: input.value.email,
        password: input.value.password,
        options: {
          data: input.value.displayName ? { display_name: input.value.displayName } : {},
        },
      });
      if (result.error) return this.failFromError(result.error);
      const session = result.data.session ?? null;
      const user = result.data.user ?? null;
      if (session && user) {
        await this.enterSignedIn(client, user, null);
        return this.ok("Account created. You're signed in.");
      }
      // Supabase obfuscates sign-ups for existing confirmed accounts by
      // returning a user with no identities and no session.
      if (user && Array.isArray(user.identities) && user.identities.length === 0) {
        return this.fail(authError("email_in_use"));
      }
      if (user) {
        return this.ok("Check your email to confirm your account, then sign in.", {
          pendingConfirmation: true,
        });
      }
      return this.fail(authError("unknown"));
    } catch (error) {
      return this.failFromError(error);
    }
  }

  async signInWithPassword(raw: unknown): Promise<AuthActionResult> {
    if (!this.config.configured) return this.fail(authError("not_configured"));
    const input = normalizeSignInInput(raw);
    if (!input.ok) return this.fail(input.error);
    const client = await this.ensureReady();
    if (!client) return this.fail(authError("unknown"));
    this.dropPendingFlow();
    this.setState({ pending: null, flowError: null });
    try {
      const result = await client.auth.signInWithPassword({
        email: input.value.email,
        password: input.value.password,
      });
      if (result.error) return this.failFromError(result.error);
      const user = result.data.user ?? null;
      if (!result.data.session || !user) return this.fail(authError("unknown"));
      await this.enterSignedIn(client, user, null);
      return this.ok("Signed in.");
    } catch (error) {
      return this.failFromError(error);
    }
  }

  async signInWithMagicLink(raw: unknown): Promise<AuthActionResult> {
    if (!this.config.configured) return this.fail(authError("not_configured"));
    const input = normalizeMagicLinkInput(raw);
    if (!input.ok) return this.fail(input.error);
    const client = await this.ensureReady();
    if (!client) return this.fail(authError("unknown"));
    this.dropPendingFlow();
    this.setState({ pending: null, flowError: null });
    const started = await this.startLoopback(client, "magic_link", this.magicLinkTimeoutMs);
    if ("error" in started) return this.fail(started.error);
    const { flow, redirectUrl } = started;
    try {
      const { error } = await client.auth.signInWithOtp({
        email: input.value.email,
        options: { emailRedirectTo: redirectUrl, shouldCreateUser: true },
      });
      if (error) {
        this.abortFlow(flow);
        return this.failFromError(error);
      }
    } catch (error) {
      this.abortFlow(flow);
      return this.failFromError(error);
    }
    if (this.disposed) {
      this.abortFlow(flow);
      return this.fail(authError("unknown"));
    }
    this.setState({ pending: { kind: "magic_link", since: this.now() }, flowError: null });
    void this.watchPendingFlow(flow);
    return this.ok("Check your email for a sign-in link.");
  }

  async signInWithGoogle(): Promise<AuthActionResult> {
    if (!this.config.configured) return this.fail(authError("not_configured"));
    if (!this.config.googleEnabled) return this.fail(authError("provider_disabled"));
    const openExternal = this.options.openExternal;
    if (!openExternal) {
      return this.fail(authError("oauth_failed", "Couldn't open your browser to finish signing in."));
    }
    const client = await this.ensureReady();
    if (!client) return this.fail(authError("unknown"));
    this.dropPendingFlow();
    this.setState({ pending: null, flowError: null });
    const started = await this.startLoopback(client, "google", this.oauthTimeoutMs);
    if ("error" in started) return this.fail(started.error);
    const { flow, redirectUrl } = started;
    let url = "";
    try {
      const result = await client.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: redirectUrl, skipBrowserRedirect: true },
      });
      if (result.error) {
        this.abortFlow(flow);
        return this.failFromError(result.error);
      }
      url = typeof result.data?.url === "string" ? result.data.url : "";
    } catch (error) {
      this.abortFlow(flow);
      return this.failFromError(error);
    }
    if (!this.isOwnAuthUrl(url)) {
      this.abortFlow(flow);
      return this.fail(authError("oauth_failed", "Couldn't start Google sign-in. Try again."));
    }
    this.setState({ pending: { kind: "google", since: this.now() }, flowError: null });
    try {
      await openExternal(url);
    } catch {
      this.abortFlow(flow);
      const error = authError("oauth_failed", "Couldn't open your browser to finish signing in.");
      this.setState({ pending: null, flowError: error });
      return this.fail(error);
    }
    if (this.disposed) {
      this.abortFlow(flow);
      return this.fail(authError("unknown"));
    }
    void this.watchPendingFlow(flow);
    return this.ok("Finish signing in with Google in your browser.");
  }

  async cancelPending(): Promise<AuthState> {
    if (!this.config.configured) return this.snapshot();
    await this.ensureReady();
    if (this.pendingFlow) {
      this.dropPendingFlow();
      if (this.state.pending !== null || this.state.flowError !== null) {
        this.setState({ pending: null, flowError: null });
      }
    } else if (this.state.flowError !== null) {
      this.setState({ flowError: null });
    }
    return this.snapshot();
  }

  async signOut(): Promise<AuthActionResult> {
    if (!this.config.configured) return this.fail(authError("not_configured"));
    const client = await this.ensureReady();
    this.dropPendingFlow();
    if (client) {
      // Best-effort server-side revocation; offline sign-out still clears the
      // device's session below so signing out never leaves tokens behind.
      try {
        await withTimeout(client.auth.signOut(), SIGN_OUT_TIMEOUT_MS, () => null);
      } catch {
        // ignore — local sign-out below is authoritative
      }
      try {
        await client.auth.signOut({ scope: "local" });
      } catch {
        // ignore — storage.clear() below still removes tokens
      }
    }
    this.storage?.clear();
    this.setState(this.signedOutState());
    return this.ok("Signed out. Your rides, gear and rider details are still saved on this device.");
  }

  // Keeps the projected AuthState profile in step with the synced local
  // profile row (display name, handle, units, visibility, avatar) without a
  // network round-trip. Called from main after profile saves/claims/merges so
  // the Account tab and header pill never show stale identity after Rider sync.
  updateProfileProjection(input: {
    handle?: string | null;
    displayName?: string | null;
    avatarKey?: string | null;
    units?: string | null;
    visibility?: string | null;
  }): void {
    if (this.state.status !== "signed_in") return;
    const current = this.state.profile;
    const id = this.state.user?.id ?? current?.id ?? null;
    if (!id) return;
    const nextHandle =
      typeof input.handle === "string" ? normalizeProfileProjectionHandle(input.handle) : null;
    const handle = nextHandle ?? (current?.handle ?? null);
    const displayName =
      input.displayName !== undefined
        ? cleanText(input.displayName, 60)
        : (current?.displayName ?? null);
    const avatarKey =
      typeof input.avatarKey === "string" && input.avatarKey.trim().length > 0
        ? input.avatarKey.trim().slice(0, 512)
        : (current?.avatarKey ?? null);
    const units =
      input.units === "metric" || input.units === "imperial"
        ? input.units
        : (current?.units ?? null);
    const visibility =
      input.visibility === "friends" ||
      input.visibility === "private" ||
      input.visibility === "public"
        ? input.visibility
        : (current?.visibility ?? null);
    const nextProfile: AuthProfile = {
      id,
      handle,
      displayName,
      avatarKey,
      units,
      visibility,
    };
    const user = this.state.user;
    const nextUser = user
      ? {
          ...user,
          displayName: displayName ?? user.displayName,
          handle: handle ?? user.handle,
          avatarKey: avatarKey ?? user.avatarKey,
        }
      : null;
    if (
      current &&
      JSON.stringify(current) === JSON.stringify(nextProfile) &&
      (!user ||
        (user.displayName === nextUser?.displayName &&
          user.handle === nextUser?.handle &&
          user.avatarKey === nextUser?.avatarKey))
    ) {
      return;
    }
    this.setState({ profile: nextProfile, user: nextUser });
  }

  // Main-process-only accessor for the authenticated Supabase client, used by
  // the sync service (sync-runtime.ts). Never exposed through preload/IPC to
  // the renderer. Returns null while unavailable or signed out.
  getCloudClient(): AuthServiceClient | null {
    if (!this.config.configured || this.disposed) return null;
    if (this.state.status !== "signed_in") return null;
    return this.client;
  }

  dispose(): void {
    this.disposed = true;
    this.dropPendingFlow();
  }

  // ---- Readiness / restore --------------------------------------------------

  private async ensureReady(): Promise<AuthServiceClient | null> {
    if (!this.config.configured || this.disposed) return this.client;
    if (!this.initPromise) {
      const client = this.ensureClient();
      if (!client) return null;
      this.initPromise = this.restoreSession(client).catch(() => {
        this.log("session restore failed");
        this.dropPendingFlow();
        this.storage?.clear();
        if (this.state.status !== "unavailable") this.setState(this.signedOutState());
      });
    }
    await this.initPromise;
    if (this.state.status === "unavailable") return null;
    return this.client;
  }

  private ensureClient(): AuthServiceClient | null {
    if (this.client) return this.client;
    if (!this.config.configured || !this.config.url || !this.config.anonKey) return null;
    try {
      if (!this.storage) {
        this.storage = createAuthTokenStorage({
          filePath: this.filePath,
          encryption: this.options.encryption ?? null,
          onWarning: (warning: AuthStorageWarning) => this.log(`session storage: ${warning}`),
        });
      }
      const factory = this.options.createClient ?? defaultCreateClient;
      this.client = factory(this.config.url, this.config.anonKey, this.storage);
      return this.client;
    } catch {
      this.log("account client could not be created");
      this.setState(unavailableAuthState());
      return null;
    }
  }

  private async restoreSession(client: AuthServiceClient): Promise<void> {
    let session: AuthSessionRecord | null = null;
    try {
      const { data, error } = await client.auth.getSession();
      if (error) {
        if (isInvalidSessionError(error)) {
          await this.clearLocalSession(client);
          return;
        }
        // Transient failure (offline / server down): keep a cached session
        // usable so the rider stays signed in without a network round-trip.
        const cached = this.readCachedSession();
        if (cached) {
          await this.enterSignedIn(client, cached.user, TRANSIENT_PROFILE_NOTE);
          return;
        }
        await this.clearLocalSession(client);
        return;
      }
      session = data.session ?? null;
    } catch (error) {
      if (isInvalidSessionError(error)) {
        await this.clearLocalSession(client);
        return;
      }
      const cached = this.readCachedSession();
      if (cached) {
        await this.enterSignedIn(client, cached.user, TRANSIENT_PROFILE_NOTE);
        return;
      }
      await this.clearLocalSession(client);
      return;
    }
    if (!session || !isRecord(session.user) || normalizeUuid(session.user.id) === null) {
      await this.clearLocalSession(client);
      return;
    }
    // Validate the restored session against the auth server. Expired access
    // tokens are refreshed by the client before this call; revoked sessions
    // are cleared; transient failures keep the cached rider signed in.
    let validated: AuthUserRecord = session.user;
    try {
      const result = await withTimeout(client.auth.getUser(), PROFILE_RESTORE_TIMEOUT_MS, () => null);
      if (result === null) {
        await this.enterSignedIn(client, session.user, TRANSIENT_PROFILE_NOTE);
        return;
      }
      if (result.error) {
        if (isInvalidSessionError(result.error)) {
          await this.clearLocalSession(client);
          return;
        }
        await this.enterSignedIn(client, session.user, TRANSIENT_PROFILE_NOTE);
        return;
      }
      if (!result.data.user) {
        await this.clearLocalSession(client);
        return;
      }
      validated = result.data.user;
    } catch (error) {
      if (isInvalidSessionError(error)) {
        await this.clearLocalSession(client);
        return;
      }
      await this.enterSignedIn(client, session.user, TRANSIENT_PROFILE_NOTE);
      return;
    }
    await this.enterSignedIn(client, validated, null);
  }

  private readCachedSession(): AuthSessionRecord | null {
    try {
      const raw = this.storage?.getItem(AUTH_STORAGE_KEY);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed) || !isRecord(parsed.user)) return null;
      if (normalizeUuid(parsed.user.id) === null) return null;
      return { user: parsed.user as unknown as AuthUserRecord };
    } catch {
      return null;
    }
  }

  private async clearLocalSession(client: AuthServiceClient): Promise<void> {
    try {
      await client.auth.signOut({ scope: "local" });
    } catch {
      // ignore — storage.clear() below still removes tokens
    }
    this.storage?.clear();
    if (this.state.status !== "unavailable") this.setState(this.signedOutState());
  }

  // ---- Signed-in projection -------------------------------------------------

  private async enterSignedIn(
    client: AuthServiceClient,
    record: AuthUserRecord,
    profileError: string | null,
  ): Promise<void> {
    const user = this.projectUser(record);
    if (!user) {
      this.dropPendingFlow();
      this.storage?.clear();
      this.setState(this.signedOutState());
      return;
    }
    this.dropPendingFlow();
    let profile: AuthProfile | null = null;
    let note = profileError;
    try {
      const result = await withTimeout(
        client
          .from("profiles")
          .select(PROFILE_COLUMNS)
          .eq("id", user.id)
          .maybeSingle(),
        PROFILE_RESTORE_TIMEOUT_MS,
        () => null,
      );
      if (result === null) {
        note = note ?? "Couldn't refresh your rider profile right now.";
      } else if (result.error) {
        note = note ?? "Some rider profile details couldn't be loaded from the cloud.";
      } else if (result.data) {
        profile = normalizeProfileRow(result.data);
        if (!profile) note = note ?? "Some rider profile details couldn't be loaded from the cloud.";
      } else {
        note = note ?? "Your rider profile hasn't been set up in the cloud yet.";
      }
    } catch {
      note = note ?? "Some rider profile details couldn't be loaded from the cloud.";
    }
    if (profile) {
      if (!user.displayName && profile.displayName) user.displayName = profile.displayName;
      if (!user.handle && profile.handle) user.handle = profile.handle;
      if (!user.avatarKey && profile.avatarKey) user.avatarKey = profile.avatarKey;
    }
    this.setState({
      status: "signed_in",
      configured: true,
      providers: this.providers(),
      user,
      profile,
      profileError: note,
      pending: null,
      flowError: null,
    });
  }

  private projectUser(record: AuthUserRecord): AuthUser | null {
    const id = normalizeUuid(record.id);
    if (!id) return null;
    const email =
      typeof record.email === "string" && record.email.includes("@") && record.email.length <= 320
        ? record.email
        : null;
    const metadata = isRecord(record.user_metadata) ? record.user_metadata : {};
    const displayName =
      cleanText(metadata.display_name, 60) ??
      cleanText(metadata.full_name, 60) ??
      cleanText(metadata.name, 60);
    return { id, email, displayName, handle: null, avatarKey: null };
  }

  // ---- Flows: loopback listener + PKCE code exchange ------------------------

  private async startLoopback(
    client: AuthServiceClient,
    kind: AuthPendingKind,
    timeoutMs: number,
  ): Promise<{ flow: PendingFlow; redirectUrl: string } | { error: AuthError }> {
    if (this.pendingFlow) this.dropPendingFlow();
    const token = ++this.flowToken;
    const flow: PendingFlow = {
      token,
      kind,
      server: null as unknown as LoopbackCallbackServer,
      exchangeError: null,
    };
    const server = new LoopbackCallbackServer({
      redirect: this.config.redirect,
      timeoutMs,
      onCallback: (query) => this.handleCallback(client, flow, query),
    });
    flow.server = server;
    try {
      const { redirectUrl } = await server.start();
      this.pendingFlow = flow;
      return { flow, redirectUrl };
    } catch {
      flow.server.close();
      return { error: authError("callback_failed") };
    }
  }

  private async handleCallback(
    client: AuthServiceClient,
    flow: PendingFlow,
    query: CallbackQuery,
  ): Promise<CallbackPage> {
    if (query.error) {
      const error = mapCallbackError(query.error, query.errorDescription);
      flow.exchangeError = error;
      return { ok: false, title: "Sign-in wasn't completed", message: error.message };
    }
    if (!query.code) {
      const error = authError("oauth_failed", "This sign-in link is missing its code. Request a new one in CafeRide.");
      flow.exchangeError = error;
      return { ok: false, title: "Sign-in link didn't work", message: error.message };
    }
    try {
      const result = query.flowId
        ? await client.auth.exchangeCodeForSession(query.code, { flowId: query.flowId })
        : await client.auth.exchangeCodeForSession(query.code);
      if (result.error) {
        const error = mapExchangeError(result.error);
        flow.exchangeError = error;
        return { ok: false, title: "Sign-in didn't finish", message: error.message };
      }
      const user = result.data.user ?? null;
      if (!result.data.session || !user) {
        const error = authError("oauth_failed");
        flow.exchangeError = error;
        return { ok: false, title: "Sign-in didn't finish", message: error.message };
      }
      await this.enterSignedIn(client, user, null);
      return {
        ok: true,
        title: "You're signed in",
        message: "You can close this tab and return to CafeRide.",
      };
    } catch (error) {
      const mapped = mapExchangeError(error);
      flow.exchangeError = mapped;
      return { ok: false, title: "Sign-in didn't finish", message: mapped.message };
    }
  }

  private async watchPendingFlow(flow: PendingFlow): Promise<void> {
    const outcome: LoopbackOutcome = await flow.server.wait();
    flow.server.close();
    if (this.disposed || this.pendingFlow !== flow || this.flowToken !== flow.token) return;
    this.pendingFlow = null;
    this.flowToken++;
    if (outcome.kind === "timeout") {
      const error =
        flow.kind === "magic_link"
          ? authError("oauth_timeout", "The sign-in link timed out. Request a new one.")
          : authError("oauth_timeout");
      this.setState({ pending: null, flowError: error });
      return;
    }
    if (outcome.kind === "cancelled") {
      if (this.state.pending !== null) this.setState({ pending: null });
      return;
    }
    if (outcome.kind === "error") {
      this.setState({
        pending: null,
        flowError: flow.exchangeError ?? mapCallbackError(outcome.error, outcome.description),
      });
      return;
    }
    // Code callback: handleCallback already attempted the exchange and either
    // moved to signed_in or recorded flow.exchangeError.
    if (this.state.status !== "signed_in") {
      this.setState({ pending: null, flowError: flow.exchangeError ?? authError("oauth_failed") });
    } else if (this.state.pending !== null || this.state.flowError !== null) {
      this.setState({ pending: null, flowError: null });
    }
  }

  private abortFlow(flow: PendingFlow): void {
    flow.server.close();
    if (this.pendingFlow === flow) this.pendingFlow = null;
  }

  private dropPendingFlow(): void {
    this.flowToken++;
    const flow = this.pendingFlow;
    this.pendingFlow = null;
    if (flow) flow.server.close();
  }

  private isOwnAuthUrl(raw: string): boolean {
    if (!this.config.url) return false;
    try {
      const url = new URL(raw);
      if (url.protocol !== "https:" && url.protocol !== "http:") return false;
      return url.origin === new URL(this.config.url).origin;
    } catch {
      return false;
    }
  }

  // ---- State helpers --------------------------------------------------------

  private providers(): AuthProviders {
    return {
      password: this.config.configured,
      magicLink: this.config.configured,
      google: this.config.configured && this.config.googleEnabled,
    };
  }

  private signedOutState(): AuthState {
    return {
      status: "signed_out",
      configured: true,
      providers: this.providers(),
      user: null,
      profile: null,
      profileError: null,
      pending: null,
      flowError: null,
    };
  }

  private snapshot(): AuthState {
    return cloneAuthState(this.state);
  }

  private setState(patch: Partial<AuthState>): void {
    const base = this.state;
    this.state = {
      status: patch.status ?? base.status,
      configured: patch.configured ?? base.configured,
      providers: { ...(patch.providers ?? base.providers) },
      user:
        patch.user !== undefined ? (patch.user ? { ...patch.user } : null) : base.user ? { ...base.user } : null,
      profile:
        patch.profile !== undefined
          ? patch.profile
            ? { ...patch.profile }
            : null
          : base.profile
            ? { ...base.profile }
            : null,
      profileError: patch.profileError !== undefined ? patch.profileError : base.profileError,
      pending:
        patch.pending !== undefined
          ? patch.pending
            ? { ...patch.pending }
            : null
          : base.pending
            ? { ...base.pending }
            : null,
      flowError:
        patch.flowError !== undefined
          ? patch.flowError
            ? { ...patch.flowError }
            : null
          : base.flowError
            ? { ...base.flowError }
            : null,
    };
    if (this.options.onStateChange) {
      try {
        this.options.onStateChange(this.snapshot());
      } catch {
        // A broken listener must never break auth state transitions.
      }
    }
  }

  private ok(
    message?: string,
    extra?: { pendingConfirmation?: boolean },
  ): AuthActionResult {
    const result: AuthActionResult = { ok: true, state: this.snapshot() };
    if (message) result.message = message;
    if (extra?.pendingConfirmation) result.pendingConfirmation = true;
    return result;
  }

  private fail(error: AuthError): AuthActionResult {
    return { ok: false, error };
  }

  private failFromError(error: unknown): AuthActionResult {
    const mapped = mapAuthError(error);
    this.log(`auth request failed: ${mapped.code}`);
    return this.fail(mapped);
  }
}

function normalizeProfileRow(data: unknown): AuthProfile | null {
  if (!isRecord(data)) return null;
  const id = normalizeUuid(data.id);
  if (!id) return null;
  const rawHandle = cleanText(data.handle, 32);
  const handle = rawHandle ? rawHandle.replace(/^@+/, "").toLowerCase() || null : null;
  const units =
    data.units === "metric" || data.units === "imperial" ? (data.units as "metric" | "imperial") : null;
  const visibility =
    data.visibility === "friends" || data.visibility === "private" || data.visibility === "public"
      ? (data.visibility as "friends" | "private" | "public")
      : null;
  return {
    id,
    handle,
    displayName: cleanText(data.display_name, 60),
    avatarKey: cleanText(data.avatar_key, 200),
    units,
    visibility,
  };
}
