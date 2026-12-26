// Pure Account-tab logic: sign-in / create-account form validation matching the
// server password policy, magic-link e-mail checks and the small display
// projections (display name, handle, initials, header pill label). DOM-free so
// it is unit-tested directly; account-view.ts owns the DOM.
import {
  AUTH_INPUT_MESSAGES,
  AUTH_LIMITS,
  type AuthState,
} from "../../../../desktop/electron/auth-contract";

export type AccountMode = "sign_in" | "sign_up";

export interface AccountFieldErrors {
  email: string | null;
  password: string | null;
  displayName: string | null;
}

export const EMPTY_ACCOUNT_ERRORS: AccountFieldErrors = {
  email: null,
  password: null,
  displayName: null,
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]+/g;

export function validateAccountEmail(value: string): string | null {
  const email = value.trim();
  if (email.length === 0) return AUTH_INPUT_MESSAGES.emailRequired;
  if (email.length > AUTH_LIMITS.emailMax || !EMAIL_RE.test(email)) {
    return AUTH_INPUT_MESSAGES.emailInvalid;
  }
  return null;
}

export function validateAccountPassword(value: string, mode: AccountMode): string | null {
  if (value.length > AUTH_LIMITS.passwordMax) return AUTH_INPUT_MESSAGES.passwordTooLong;
  if (mode === "sign_in") {
    return value.length === 0 ? AUTH_INPUT_MESSAGES.passwordRequired : null;
  }
  if (value.length < AUTH_LIMITS.passwordMin) return AUTH_INPUT_MESSAGES.passwordWeak;
  if (!/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/[0-9]/.test(value)) {
    return AUTH_INPUT_MESSAGES.passwordWeak;
  }
  return null;
}

export function validateAccountDisplayName(value: string): string | null {
  const cleaned = value.replace(CONTROL_RE, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length > AUTH_LIMITS.displayNameMax) return AUTH_INPUT_MESSAGES.displayNameTooLong;
  return null;
}

export interface AccountFormValues {
  mode: AccountMode;
  email: string;
  password: string;
  displayName: string;
}

export interface AccountFormValidation {
  ok: boolean;
  errors: AccountFieldErrors;
  normalized: {
    email: string;
    password: string;
    displayName: string | null;
  };
}

export function validateAccountForm(values: AccountFormValues): AccountFormValidation {
  const creating = values.mode === "sign_up";
  const errors: AccountFieldErrors = {
    email: validateAccountEmail(values.email),
    password: validateAccountPassword(values.password, values.mode),
    displayName: creating ? validateAccountDisplayName(values.displayName) : null,
  };
  const cleanedName = values.displayName.replace(CONTROL_RE, " ").replace(/\s+/g, " ").trim();
  return {
    ok: errors.email === null && errors.password === null && errors.displayName === null,
    errors,
    normalized: {
      email: values.email.trim().toLowerCase(),
      password: values.password,
      displayName: creating && cleanedName.length > 0 ? cleanedName : null,
    },
  };
}

export interface MagicLinkValidation {
  ok: boolean;
  error: string | null;
  email: string;
}

export function validateMagicLinkEmail(value: string): MagicLinkValidation {
  const error = validateAccountEmail(value);
  return { ok: error === null, error, email: value.trim().toLowerCase() };
}

function firstChar(part: string): string {
  return Array.from(part)[0] ?? "";
}

// Avatar initials: first letters of the first and last word ("Luka Milošević"
// → "LM"); a single word contributes its first two characters ("Rider" → "RI").
export function accountInitials(name: string): string {
  const cleaned = name.replace(CONTROL_RE, " ").trim();
  if (cleaned.length === 0) return "?";
  const parts = cleaned.split(/\s+/).filter((part) => part.length > 0);
  if (parts.length >= 2) {
    const first = parts[0] ?? "";
    const last = parts[parts.length - 1] ?? "";
    return `${firstChar(first)}${firstChar(last)}`.toUpperCase();
  }
  const chars = Array.from(parts[0] ?? "");
  return chars.slice(0, 2).join("").toUpperCase() || "?";
}

function truncateLabel(value: string, max: number): string {
  const chars = Array.from(value);
  if (chars.length <= max) return value;
  return `${chars.slice(0, max - 1).join("")}…`;
}

export function accountHandle(state: AuthState | null): string | null {
  const raw = state?.profile?.handle ?? state?.user?.handle ?? null;
  if (typeof raw !== "string") return null;
  const handle = raw.trim().replace(/^@+/, "").toLowerCase();
  return handle.length > 0 ? `@${handle}` : null;
}

export function accountEmail(state: AuthState | null): string | null {
  const email = state?.user?.email ?? null;
  return email && email.trim().length > 0 ? email.trim() : null;
}

// Display name resolution: cloud profile row → auth metadata → email local
// part → "Rider". Never throws on missing/mismatched profile data.
export function accountDisplayName(state: AuthState | null): string {
  const fromProfile = state?.profile?.displayName?.trim();
  if (fromProfile) return fromProfile;
  const fromUser = state?.user?.displayName?.trim();
  if (fromUser) return fromUser;
  const email = accountEmail(state);
  if (email) {
    const local = email.split("@")[0]?.trim();
    if (local) return local;
  }
  return "Rider";
}

// Header pill copy: "Local · signed out" offline/unconfigured, otherwise
// "Signed in · <name>" — prefers an explicit display name, then the handle,
// then the e-mail local-part fallback, truncated to keep the pill compact.
export function accountPillLabel(state: AuthState | null): string {
  if (!state || state.status !== "signed_in") return "Local · signed out";
  const explicitName =
    state.profile?.displayName?.trim() || state.user?.displayName?.trim() || "";
  const handle = accountHandle(state)?.replace(/^@+/, "") ?? "";
  const label = explicitName || handle || accountDisplayName(state);
  return `Signed in · ${truncateLabel(label, 28)}`;
}
