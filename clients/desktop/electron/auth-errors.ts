// Safe auth error mapping. Supabase/GoTrue/network errors are reduced to a
// small code + generic user-facing message so server internals (raw SQL/HTTP
// text, tokens, e-mail addresses) never reach the renderer.
import type { AuthError, AuthErrorCode } from "./auth-contract";

export const AUTH_ERROR_MESSAGES: Record<AuthErrorCode, string> = {
  not_configured: "Cloud accounts aren't configured in this build.",
  invalid_input: "Check the highlighted fields and try again.",
  invalid_email: "Enter a valid email address.",
  weak_password: "Use at least 8 characters with upper and lower case letters and a digit.",
  invalid_credentials: "Email or password is incorrect.",
  email_not_confirmed:
    "Confirm your email address before signing in. Check your inbox for the confirmation link.",
  email_in_use: "An account with this email already exists. Try signing in instead.",
  rate_limited: "Too many attempts. Wait a moment and try again.",
  network: "Can't reach the account server. Check your connection and try again.",
  server_error: "The account server is having trouble right now. Try again shortly.",
  provider_disabled: "Google sign-in isn't configured on this server.",
  signup_disabled: "New account sign-ups are disabled on this server.",
  callback_failed: "Couldn't start the local sign-in listener. Try again.",
  oauth_cancelled: "Sign-in was cancelled.",
  oauth_timeout: "Sign-in timed out. Try again.",
  oauth_failed: "Couldn't complete sign-in. Try again.",
  unknown: "Something went wrong signing in. Try again.",
};

export function authError(code: AuthErrorCode, message?: string): AuthError {
  return { code, message: message ?? AUTH_ERROR_MESSAGES[code] };
}

interface ErrorShape {
  code: string;
  status: number | null;
  message: string;
  name: string;
}

function readError(error: unknown): ErrorShape | null {
  if (error === null || error === undefined) return null;
  if (typeof error === "string") {
    return { code: "", status: null, message: error, name: "" };
  }
  if (typeof error !== "object") return null;
  const raw = error as Record<string, unknown>;
  const code = typeof raw.code === "string" ? raw.code : typeof raw.error_code === "string" ? raw.error_code : "";
  const status = typeof raw.status === "number" && Number.isFinite(raw.status) ? raw.status : null;
  const message = typeof raw.message === "string" ? raw.message : typeof raw.msg === "string" ? raw.msg : "";
  const name = typeof raw.name === "string" ? raw.name : "";
  return { code, status, message, name };
}

const CODE_MAP: Record<string, AuthErrorCode> = {
  invalid_credentials: "invalid_credentials",
  email_not_confirmed: "email_not_confirmed",
  email_exists: "email_in_use",
  user_already_exists: "email_in_use",
  weak_password: "weak_password",
  email_address_invalid: "invalid_email",
  email_address_not_authorized: "invalid_email",
  validation_failed: "invalid_input",
  signup_disabled: "signup_disabled",
  provider_disabled: "provider_disabled",
  otp_disabled: "provider_disabled",
  over_request_rate_limit: "rate_limited",
  over_email_send_rate_limit: "rate_limited",
  over_sms_send_rate_limit: "rate_limited",
  request_timeout: "network",
};

function isNetworkFailure(shape: ErrorShape): boolean {
  if (shape.name === "AuthRetryableFetchError") return true;
  if (shape.status === 0) return true;
  if (/failed to fetch|fetch failed|networkerror|network request failed|load failed|econnrefused|enotfound|econnreset|etimedout/i.test(shape.message)) {
    return true;
  }
  return false;
}

function heuristicCode(shape: ErrorShape): AuthErrorCode | null {
  const message = shape.message.toLowerCase();
  if (/invalid login credentials|invalid credentials/.test(message)) return "invalid_credentials";
  if (/email not confirmed|email.*not.*confirmed/.test(message)) return "email_not_confirmed";
  if (/already registered|already exists|already been registered/.test(message)) return "email_in_use";
  if (/rate limit|too many requests|too many attempts/.test(message)) return "rate_limited";
  if (/password/.test(message) && /weak|short|character|lowercase|uppercase|digit/.test(message)) {
    return "weak_password";
  }
  if (/unable to validate email|invalid email|email address.*invalid/.test(message)) return "invalid_email";
  if (/signups? (are )?(not allowed|disabled)/.test(message)) return "signup_disabled";
  if (/provider.*(disabled|not enabled)/.test(message)) return "provider_disabled";
  return null;
}

export function mapAuthError(error: unknown): AuthError {
  const shape = readError(error);
  if (!shape) return authError("unknown");
  if (shape.code && CODE_MAP[shape.code]) return authError(CODE_MAP[shape.code]!);
  if (shape.status === 429) return authError("rate_limited");
  if (shape.status !== null && shape.status >= 500) return authError("server_error");
  if (isNetworkFailure(shape)) return authError("network");
  const heuristic = heuristicCode(shape);
  if (heuristic) return authError(heuristic);
  if (shape.status === 401 || shape.status === 403) return authError("invalid_credentials");
  return authError("unknown");
}

// True when a restored session is definitively dead (revoked/expired/invalid)
// as opposed to a transient network or server failure. Transient failures keep
// the cached rider signed in; definitive failures clear local tokens.
export function isInvalidSessionError(error: unknown): boolean {
  const shape = readError(error);
  if (!shape) return false;
  if (isNetworkFailure(shape)) return false;
  if (shape.status === 401 || shape.status === 403) return true;
  if (shape.status !== null && shape.status >= 500) return false;
  if (shape.code === "session_not_found" || shape.code === "user_not_found") return true;
  if (shape.code === "bad_jwt" || shape.code === "no_authorization") return true;
  if (
    shape.code === "refresh_token_not_found" ||
    shape.code === "refresh_token_already_used" ||
    shape.code === "session_expired"
  ) {
    return true;
  }
  if (shape.status === 400 && /invalid refresh token|refresh token/i.test(shape.message)) return true;
  return false;
}

// Provider/callback `error=` query values → safe user-facing error.
export function mapCallbackError(error: string | null, description?: string | null): AuthError {
  const code = (error ?? "").toLowerCase();
  const desc = (description ?? "").toLowerCase();
  if (code === "access_denied" || desc.includes("denied") || desc.includes("cancel")) {
    return authError("oauth_cancelled");
  }
  if (code === "otp_expired" || desc.includes("expired")) {
    return authError("oauth_failed", "This sign-in link has expired. Request a new one in CafeRide.");
  }
  return authError("oauth_failed");
}

// Code-exchange failures inside a browser/email flow: keep useful network
// mapping, otherwise report a generic flow failure (never raw server text).
export function mapExchangeError(error: unknown): AuthError {
  const mapped = mapAuthError(error);
  if (mapped.code === "network" || mapped.code === "rate_limited" || mapped.code === "server_error") {
    return mapped;
  }
  return authError("oauth_failed");
}
