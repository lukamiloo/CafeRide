// Shared account/auth contract: IPC channel names, typed state and result
// shapes, boundary validators and sanitizers. Pure TypeScript with zero
// runtime imports so Electron main, the sandbox-safe preload (type-only
// imports) and the Vite-bundled renderer share one contract.
//
// Tokens, refresh tokens, keys and raw provider payloads never appear in these
// types: the main process keeps the Supabase session and only projects a small
// user/profile view to the renderer.

export const AUTH_CHANNELS = {
  getState: "auth:get-state",
  signUp: "auth:sign-up",
  signInPassword: "auth:sign-in-password",
  signInMagicLink: "auth:sign-in-magic-link",
  signInGoogle: "auth:sign-in-google",
  signOut: "auth:sign-out",
  cancelPending: "auth:cancel-pending",
  stateChanged: "auth:state-changed",
} as const;

export type AuthChannel = (typeof AUTH_CHANNELS)[keyof typeof AUTH_CHANNELS];

export type AuthStatus = "unavailable" | "signed_out" | "signed_in";
export type AuthPendingKind = "magic_link" | "google";

export type AuthErrorCode =
  | "not_configured"
  | "invalid_input"
  | "invalid_email"
  | "weak_password"
  | "invalid_credentials"
  | "email_not_confirmed"
  | "email_in_use"
  | "rate_limited"
  | "network"
  | "server_error"
  | "provider_disabled"
  | "signup_disabled"
  | "callback_failed"
  | "oauth_cancelled"
  | "oauth_timeout"
  | "oauth_failed"
  | "unknown";

export interface AuthError {
  code: AuthErrorCode;
  // Generic, user-facing text. Never carries server internals or secrets.
  message: string;
}

export interface AuthProviders {
  password: boolean;
  magicLink: boolean;
  google: boolean;
}

// The signed-in rider as projected to the renderer. No tokens, no metadata
// bag, no email verification flags — just what the Account UI renders.
export interface AuthUser {
  id: string;
  email: string | null;
  displayName: string | null;
  handle: string | null;
  avatarKey: string | null;
}

// Own `public.profiles` row read through RLS (select-own policy).
export interface AuthProfile {
  id: string;
  handle: string | null;
  displayName: string | null;
  avatarKey: string | null;
  units: string | null;
  visibility: string | null;
}

export interface AuthPending {
  kind: AuthPendingKind;
  since: number;
}

export interface AuthState {
  status: AuthStatus;
  configured: boolean;
  providers: AuthProviders;
  user: AuthUser | null;
  profile: AuthProfile | null;
  // Non-fatal note when the cloud profile row is missing/unavailable; the
  // rider stays signed in with whatever the auth user record provides.
  profileError: string | null;
  pending: AuthPending | null;
  // Failure from a browser/email flow that completed outside an invoke call.
  flowError: AuthError | null;
}

export type AuthActionResult =
  | {
      ok: true;
      state: AuthState;
      message?: string;
      // Sign-up succeeded but the server requires email confirmation first.
      pendingConfirmation?: boolean;
    }
  | { ok: false; error: AuthError };

export interface AuthSignUpInput {
  email: string;
  password: string;
  displayName?: string | null;
}

export interface AuthSignInInput {
  email: string;
  password: string;
}

export interface AuthMagicLinkInput {
  email: string;
}

export interface CaferideAuthBridge {
  getState(): Promise<AuthState>;
  onChange(callback: (state: AuthState) => void): () => void;
  signUp(input: AuthSignUpInput): Promise<AuthActionResult>;
  signInWithPassword(input: AuthSignInInput): Promise<AuthActionResult>;
  signInWithMagicLink(input: AuthMagicLinkInput): Promise<AuthActionResult>;
  signInWithGoogle(): Promise<AuthActionResult>;
  signOut(): Promise<AuthActionResult>;
  cancelPending(): Promise<AuthState>;
}

// ---- Shared limits / messages ----------------------------------------------

export const AUTH_LIMITS = {
  emailMax: 254,
  passwordMin: 8,
  passwordMax: 200,
  displayNameMax: 60,
} as const;

export const AUTH_INPUT_MESSAGES = {
  emailRequired: "Enter your email address.",
  emailInvalid: "Enter a valid email address.",
  passwordRequired: "Enter your password.",
  passwordWeak: "Use at least 8 characters with upper and lower case letters and a digit.",
  passwordTooLong: "Password is too long.",
  displayNameTooLong: "Keep the display name to 60 characters or fewer.",
} as const;

// Basic shape check only (one @, no spaces, a dot in the domain); the server
// remains the authority on deliverability.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]+/g;

export type AuthInputResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: AuthError };

function inputError(code: AuthErrorCode, message: string): AuthInputResult<never> {
  return { ok: false, error: { code, message } };
}

export function normalizeAuthEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const email = value.trim().toLowerCase();
  if (email.length === 0 || email.length > AUTH_LIMITS.emailMax) return null;
  if (!EMAIL_RE.test(email)) return null;
  return email;
}

// Raw password: never trimmed or transformed, only length-checked.
export function normalizeAuthPassword(value: unknown): string | null {
  if (typeof value !== "string") return null;
  if (value.length === 0 || value.length > AUTH_LIMITS.passwordMax) return null;
  return value;
}

export function passwordPolicyError(password: string): string | null {
  if (password.length < AUTH_LIMITS.passwordMin) return AUTH_INPUT_MESSAGES.passwordWeak;
  if (password.length > AUTH_LIMITS.passwordMax) return AUTH_INPUT_MESSAGES.passwordTooLong;
  if (!/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return AUTH_INPUT_MESSAGES.passwordWeak;
  }
  return null;
}

// Optional display name: trim, collapse control characters/whitespace. Empty
// becomes null so the server trigger falls back to the email local part.
export function normalizeAuthDisplayName(
  value: unknown,
): AuthInputResult<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };
  if (typeof value !== "string") {
    return inputError("invalid_input", "Display name must be text.");
  }
  const cleaned = value.replace(CONTROL_RE, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) return { ok: true, value: null };
  if (cleaned.length > AUTH_LIMITS.displayNameMax) {
    return inputError("invalid_input", AUTH_INPUT_MESSAGES.displayNameTooLong);
  }
  return { ok: true, value: cleaned };
}

export function normalizeSignUpInput(value: unknown): AuthInputResult<AuthSignUpInput> {
  if (!isPlainObject(value)) return inputError("invalid_input", "Account details are missing.");
  const email = normalizeAuthEmail(value.email);
  if (!email) return inputError("invalid_email", AUTH_INPUT_MESSAGES.emailInvalid);
  const password = normalizeAuthPassword(value.password);
  if (!password) {
    if (typeof value.password === "string" && value.password.length > AUTH_LIMITS.passwordMax) {
      return inputError("invalid_input", AUTH_INPUT_MESSAGES.passwordTooLong);
    }
    return inputError("weak_password", AUTH_INPUT_MESSAGES.passwordWeak);
  }
  const policyError = passwordPolicyError(password);
  if (policyError) return inputError("weak_password", policyError);
  const displayName = normalizeAuthDisplayName(value.displayName);
  if (!displayName.ok) return displayName;
  return { ok: true, value: { email, password, displayName: displayName.value } };
}

export function normalizeSignInInput(value: unknown): AuthInputResult<AuthSignInInput> {
  if (!isPlainObject(value)) return inputError("invalid_input", "Sign-in details are missing.");
  const email = normalizeAuthEmail(value.email);
  if (!email) return inputError("invalid_email", AUTH_INPUT_MESSAGES.emailInvalid);
  const password = normalizeAuthPassword(value.password);
  if (!password) {
    if (typeof value.password === "string" && value.password.length > AUTH_LIMITS.passwordMax) {
      return inputError("invalid_input", AUTH_INPUT_MESSAGES.passwordTooLong);
    }
    return inputError("invalid_input", AUTH_INPUT_MESSAGES.passwordRequired);
  }
  return { ok: true, value: { email, password } };
}

export function normalizeMagicLinkInput(value: unknown): AuthInputResult<AuthMagicLinkInput> {
  if (!isPlainObject(value)) return inputError("invalid_input", "Email address is missing.");
  const email = normalizeAuthEmail(value.email);
  if (!email) return inputError("invalid_email", AUTH_INPUT_MESSAGES.emailInvalid);
  return { ok: true, value: { email } };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

export function emptyAuthProviders(): AuthProviders {
  return { password: false, magicLink: false, google: false };
}

export function unavailableAuthState(): AuthState {
  return {
    status: "unavailable",
    configured: false,
    providers: emptyAuthProviders(),
    user: null,
    profile: null,
    profileError: null,
    pending: null,
    flowError: null,
  };
}

export function cloneAuthState(state: AuthState): AuthState {
  return {
    status: state.status,
    configured: state.configured,
    providers: { ...state.providers },
    user: state.user ? { ...state.user } : null,
    profile: state.profile ? { ...state.profile } : null,
    profileError: state.profileError,
    pending: state.pending ? { ...state.pending } : null,
    flowError: state.flowError ? { ...state.flowError } : null,
  };
}
