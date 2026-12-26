// Pure Account-tab model: client-side validation mirroring the server
// password policy, magic-link e-mail checks, avatar initials and the
// signed-out / signed-in display + header-pill projections.
import { describe, expect, it } from "vitest";
import {
  AUTH_INPUT_MESSAGES,
  type AuthState,
} from "../../../desktop/electron/auth-contract";
import {
  accountDisplayName,
  accountEmail,
  accountHandle,
  accountInitials,
  accountPillLabel,
  validateAccountDisplayName,
  validateAccountEmail,
  validateAccountForm,
  validateAccountPassword,
  validateMagicLinkEmail,
} from "../../src/screens/bike-locker/account-model";

function state(overrides: Partial<AuthState> = {}): AuthState {
  return {
    status: "signed_out",
    configured: true,
    providers: { password: true, magicLink: true, google: false },
    user: null,
    profile: null,
    profileError: null,
    pending: null,
    flowError: null,
    ...overrides,
  };
}

describe("account form validation", () => {
  it("validates e-mail addresses and trims/lowercases them", () => {
    expect(validateAccountEmail("  Rider@Example.TEST ")).toBeNull();
    expect(validateAccountEmail("")).toBe(AUTH_INPUT_MESSAGES.emailRequired);
    expect(validateAccountEmail("   ")).toBe(AUTH_INPUT_MESSAGES.emailRequired);
    expect(validateAccountEmail("nope")).toBe(AUTH_INPUT_MESSAGES.emailInvalid);
    expect(validateAccountEmail("a@b")).toBe(AUTH_INPUT_MESSAGES.emailInvalid);
    expect(validateAccountEmail("a b@example.test")).toBe(AUTH_INPUT_MESSAGES.emailInvalid);
    expect(validateAccountEmail(`${"a".repeat(250)}@example.test`)).toBe(AUTH_INPUT_MESSAGES.emailInvalid);
  });

  it("requires a password to sign in but only the server policy when creating an account", () => {
    expect(validateAccountPassword("", "sign_in")).toBe(AUTH_INPUT_MESSAGES.passwordRequired);
    expect(validateAccountPassword("x", "sign_in")).toBeNull();
    expect(validateAccountPassword("x".repeat(201), "sign_in")).toBe(AUTH_INPUT_MESSAGES.passwordTooLong);

    expect(validateAccountPassword("", "sign_up")).toBe(AUTH_INPUT_MESSAGES.passwordWeak);
    expect(validateAccountPassword("short1A", "sign_up")).toBe(AUTH_INPUT_MESSAGES.passwordWeak);
    expect(validateAccountPassword("alllowercase1", "sign_up")).toBe(AUTH_INPUT_MESSAGES.passwordWeak);
    expect(validateAccountPassword("ALLUPPERCASE1", "sign_up")).toBe(AUTH_INPUT_MESSAGES.passwordWeak);
    expect(validateAccountPassword("NoDigitsHere", "sign_up")).toBe(AUTH_INPUT_MESSAGES.passwordWeak);
    expect(validateAccountPassword("ProbePass123", "sign_up")).toBeNull();
    expect(validateAccountPassword(`Aa1${"x".repeat(201)}`, "sign_up")).toBe(AUTH_INPUT_MESSAGES.passwordTooLong);
  });

  it("limits optional display names and sanitizes whitespace", () => {
    expect(validateAccountDisplayName("")).toBeNull();
    expect(validateAccountDisplayName("Luka Milošević")).toBeNull();
    expect(validateAccountDisplayName("x".repeat(60))).toBeNull();
    expect(validateAccountDisplayName("x".repeat(61))).toBe(AUTH_INPUT_MESSAGES.displayNameTooLong);
  });

  it("validates whole sign-in / create-account forms and returns normalized values", () => {
    const invalid = validateAccountForm({
      mode: "sign_in",
      email: "bad",
      password: "",
      displayName: "ignored on sign-in",
    });
    expect(invalid.ok).toBe(false);
    expect(invalid.errors).toEqual({
      email: AUTH_INPUT_MESSAGES.emailInvalid,
      password: AUTH_INPUT_MESSAGES.passwordRequired,
      displayName: null,
    });

    const signIn = validateAccountForm({
      mode: "sign_in",
      email: "  Rider@Example.TEST ",
      password: "Probe Pass 123",
      displayName: "ignored",
    });
    expect(signIn.ok).toBe(true);
    expect(signIn.normalized).toEqual({
      email: "rider@example.test",
      password: "Probe Pass 123", // never trimmed
      displayName: null,
    });

    const create = validateAccountForm({
      mode: "sign_up",
      email: " New@Example.test ",
      password: "ProbePass123",
      displayName: "  Luka \u0000 Milošević  ",
    });
    expect(create.ok).toBe(true);
    expect(create.normalized).toEqual({
      email: "new@example.test",
      password: "ProbePass123",
      displayName: "Luka Milošević",
    });

    const longName = validateAccountForm({
      mode: "sign_up",
      email: "new@example.test",
      password: "ProbePass123",
      displayName: "x".repeat(61),
    });
    expect(longName.ok).toBe(false);
    expect(longName.errors.displayName).toBe(AUTH_INPUT_MESSAGES.displayNameTooLong);

    const emptyNameCreate = validateAccountForm({
      mode: "sign_up",
      email: "new@example.test",
      password: "ProbePass123",
      displayName: "   ",
    });
    expect(emptyNameCreate.ok).toBe(true);
    expect(emptyNameCreate.normalized.displayName).toBeNull();
  });

  it("validates the magic-link e-mail only", () => {
    expect(validateMagicLinkEmail(" Magic@Example.test ")).toEqual({
      ok: true,
      error: null,
      email: "magic@example.test",
    });
    expect(validateMagicLinkEmail("")).toEqual({
      ok: false,
      error: AUTH_INPUT_MESSAGES.emailRequired,
      email: "",
    });
    expect(validateMagicLinkEmail("not-an-email").ok).toBe(false);
  });
});

describe("account display projections", () => {
  it("derives avatar initials from first/last words or one word", () => {
    expect(accountInitials("Luka Milošević")).toBe("LM");
    expect(accountInitials("  luka   milošević  ")).toBe("LM");
    expect(accountInitials("Luka")).toBe("LU");
    expect(accountInitials("Rider")).toBe("RI");
    expect(accountInitials("Ólafur Þór")).toBe("ÓÞ");
    expect(accountInitials("")).toBe("?");
    expect(accountInitials("   ")).toBe("?");
  });

  it("resolves display name, handle and e-mail from profile → user → fallbacks", () => {
    const full = state({
      status: "signed_in",
      user: { id: "u1", email: "luka@example.test", displayName: "Auth Name", handle: null, avatarKey: null },
      profile: {
        id: "u1",
        handle: "Luka_Rides",
        displayName: "Luka Milošević",
        avatarKey: null,
        units: "metric",
        visibility: "friends",
      },
    });
    expect(accountDisplayName(full)).toBe("Luka Milošević");
    expect(accountHandle(full)).toBe("@luka_rides");
    expect(accountEmail(full)).toBe("luka@example.test");

    const metadataOnly = state({
      status: "signed_in",
      user: { id: "u2", email: "meta@example.test", displayName: "Meta Name", handle: null, avatarKey: null },
    });
    expect(accountDisplayName(metadataOnly)).toBe("Meta Name");
    expect(accountHandle(metadataOnly)).toBeNull();

    const emailOnly = state({
      status: "signed_in",
      user: { id: "u3", email: "Local.Part@example.test", displayName: null, handle: null, avatarKey: null },
    });
    expect(accountDisplayName(emailOnly)).toBe("Local.Part");
    expect(accountEmail(emailOnly)).toBe("Local.Part@example.test");

    const handleOnly = state({
      status: "signed_in",
      user: { id: "u4", email: null, displayName: null, handle: "@Solo_Handle", avatarKey: null },
    });
    expect(accountDisplayName(handleOnly)).toBe("Rider");
    expect(accountHandle(handleOnly)).toBe("@solo_handle");
    expect(accountEmail(handleOnly)).toBeNull();

    expect(accountDisplayName(null)).toBe("Rider");
    expect(accountHandle(null)).toBeNull();
    expect(accountEmail(null)).toBeNull();
    expect(accountHandle(state({ profile: { id: "x", handle: "@@", displayName: null, avatarKey: null, units: null, visibility: null } }))).toBeNull();
  });

  it("builds the header pill label and truncates long names", () => {
    expect(accountPillLabel(null)).toBe("Local · signed out");
    expect(accountPillLabel(state())).toBe("Local · signed out");
    expect(accountPillLabel({ ...state(), status: "unavailable" })).toBe("Local · signed out");
    const signedIn = state({
      status: "signed_in",
      user: { id: "u1", email: "luka@example.test", displayName: "Luka Milošević", handle: null, avatarKey: null },
    });
    expect(accountPillLabel(signedIn)).toBe("Signed in · Luka Milošević");
    const handleOnly = state({
      status: "signed_in",
      user: { id: "u1", email: "solo@example.test", displayName: null, handle: "solo_rider", avatarKey: null },
      profile: { id: "u1", handle: "solo_rider", displayName: null, avatarKey: null, units: null, visibility: null },
    });
    expect(accountPillLabel(handleOnly)).toBe("Signed in · solo_rider");
    const longName = state({
      status: "signed_in",
      user: {
        id: "u1",
        email: "long@example.test",
        displayName: "A Very Long Rider Display Name That Should Clip",
        handle: null,
        avatarKey: null,
      },
    });
    const label = accountPillLabel(longName);
    expect(Array.from(label.replace("Signed in · ", ""))).toHaveLength(28);
    expect(label.endsWith("…")).toBe(true);
  });
});
