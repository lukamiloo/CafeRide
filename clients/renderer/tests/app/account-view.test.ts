// @vitest-environment jsdom
// Account-tab rendering and state transitions against a mocked preload auth
// bridge: loading/unavailable/no-bridge, configured signed-out forms and
// validation, busy states, errors, magic-link + Google pending/cancel, and
// signed-in profile / sign-out. Uses jsdom only in this file; every other
// renderer test stays in the fast node environment.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUTH_INPUT_MESSAGES,
  type AuthActionResult,
  type AuthSignInInput,
  type AuthSignUpInput,
  type AuthState,
  type CaferideAuthBridge,
} from "../../../desktop/electron/auth-contract";
import { AccountView } from "../../src/screens/bike-locker/account-view";

function signedOutState(overrides: Partial<AuthState> = {}): AuthState {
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

function signedInState(overrides: Partial<AuthState> = {}): AuthState {
  return signedOutState({
    status: "signed_in",
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      email: "luka@example.test",
      displayName: "Auth Name",
      handle: null,
      avatarKey: null,
    },
    profile: {
      id: "11111111-1111-4111-8111-111111111111",
      handle: "luka_ab12",
      displayName: "Luka Milošević",
      avatarKey: null,
      units: "metric",
      visibility: "friends",
    },
    profileError: null,
    pending: null,
    flowError: null,
    ...overrides,
  });
}

function unavailableState(): AuthState {
  return {
    status: "unavailable",
    configured: false,
    providers: { password: false, magicLink: false, google: false },
    user: null,
    profile: null,
    profileError: null,
    pending: null,
    flowError: null,
  };
}

function makeBridge(initial: AuthState) {
  let state = initial;
  const listeners = new Set<(state: AuthState) => void>();
  const getState = vi.fn(async () => state);
  const signUp = vi.fn(
    async (_input: AuthSignUpInput): Promise<AuthActionResult> => ({ ok: true, state }),
  );
  const signInWithPassword = vi.fn(
    async (_input: AuthSignInInput): Promise<AuthActionResult> => ({ ok: true, state }),
  );
  const signInWithMagicLink = vi.fn(
    async (_input: { email: string }): Promise<AuthActionResult> => ({ ok: true, state }),
  );
  const signInWithGoogle = vi.fn(async (): Promise<AuthActionResult> => ({ ok: true, state }));
  const signOut = vi.fn(async (): Promise<AuthActionResult> => ({ ok: true, state }));
  const cancelPending = vi.fn(async () => state);
  const onChange = vi.fn((callback: (next: AuthState) => void) => {
    listeners.add(callback);
    return () => {
      listeners.delete(callback);
    };
  });
  const bridge: CaferideAuthBridge = {
    getState,
    onChange,
    signUp,
    signInWithPassword,
    signInWithMagicLink,
    signInWithGoogle,
    signOut,
    cancelPending,
  };
  return {
    bridge,
    getState,
    onChange,
    signUp,
    signInWithPassword,
    signInWithMagicLink,
    signInWithGoogle,
    signOut,
    cancelPending,
    setState(next: AuthState) {
      state = next;
    },
    emit(next: AuthState) {
      state = next;
      for (const callback of [...listeners]) callback(next);
    },
    listenerCount: () => listeners.size,
  };
}

const views: AccountView[] = [];

function mount(bridge: CaferideAuthBridge | null): AccountView {
  const target = window as unknown as { caferide?: { auth?: CaferideAuthBridge } };
  if (bridge) target.caferide = { auth: bridge };
  else delete target.caferide;
  const view = new AccountView();
  document.body.appendChild(view.el);
  views.push(view);
  return view;
}

function q<T extends HTMLElement>(view: AccountView, selector: string): T {
  const el = view.el.querySelector(selector);
  if (!el) throw new Error(`missing element ${selector}`);
  return el as T;
}

async function until(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for UI state");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function submitForm(view: AccountView): void {
  q<HTMLFormElement>(view, "[data-account-form]").dispatchEvent(
    new Event("submit", { cancelable: true, bubbles: true }),
  );
}

function setInput(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

afterEach(() => {
  while (views.length > 0) {
    const view = views.pop();
    view?.dispose();
    view?.el.remove();
  }
  delete (window as unknown as { caferide?: unknown }).caferide;
  vi.restoreAllMocks();
});

describe("Account view: loading and unavailable states", () => {
  it("shows a graceful unavailable panel without a preload bridge (plain browser dev)", () => {
    const view = mount(null);
    expect(view.el.dataset.accountState).toBe("unavailable");
    expect(q(view, '[data-account-panel="unavailable"]').hidden).toBe(false);
    expect(q(view, '[data-account-panel="unavailable"] h2').textContent).toBe(
      "Cloud accounts aren't configured in this build",
    );
    expect(q(view, "[data-account-unavailable-copy]").textContent).toContain("desktop app");
    expect(q(view, '[data-account-panel="signed_out"]').hidden).toBe(true);
    expect(q(view, '[data-account-panel="signed_in"]').hidden).toBe(true);
    expect(q(view, '[data-account-panel="loading"]').hidden).toBe(true);
  });

  it("shows loading, then the not-configured panel when the build has no account server", async () => {
    let resolveGet!: (state: AuthState) => void;
    const h = makeBridge(unavailableState());
    h.getState.mockImplementationOnce(
      () => new Promise<AuthState>((resolve) => (resolveGet = resolve)),
    );
    const view = mount(h.bridge);
    expect(view.el.dataset.accountState).toBe("loading");
    expect(q(view, '[data-account-panel="loading"]').hidden).toBe(false);
    resolveGet(unavailableState());
    await until(() => view.el.dataset.accountState === "unavailable");
    expect(q(view, "[data-account-unavailable-copy]").textContent).toContain(
      "isn't connected to a CafeRide account server",
    );
    expect(q(view, "[data-account-unavailable-copy]").textContent).toContain("saved on this device");
    expect(q(view, '[data-account-panel="signed_out"]').hidden).toBe(true);
  });

  it("falls back to the unavailable panel when the bridge cannot be reached", async () => {
    const h = makeBridge(signedOutState());
    h.getState.mockRejectedValueOnce(new Error("ipc down"));
    const view = mount(h.bridge);
    await until(() => view.el.dataset.accountState === "unavailable");
    expect(q(view, "[data-account-unavailable-copy]").textContent).toContain(
      "Cloud accounts aren't reachable right now",
    );
  });
});

describe("Account view: signed-out forms", () => {
  async function mountSignedOut(overrides: Partial<AuthState> = {}) {
    const h = makeBridge(signedOutState(overrides));
    const view = mount(h.bridge);
    await until(() => view.el.dataset.accountState === "signed_out");
    return { h, view };
  }

  it("renders the configured signed-out form with Google disabled and hinted", async () => {
    const { h, view } = await mountSignedOut();
    expect(q(view, '[data-account-panel="signed_out"]').hidden).toBe(false);
    expect(q(view, '[data-account-panel="loading"]').hidden).toBe(true);
    expect(q(view, '[data-account-panel="unavailable"]').hidden).toBe(true);
    expect(q(view, '[data-account-panel="signed_in"]').hidden).toBe(true);
    expect(q(view, "[data-account-form-title]").textContent).toBe("Sign in to CafeRide");
    expect(q(view, "[data-account-form-copy]").textContent).toContain("one-time email link");

    const signInMode = q<HTMLButtonElement>(view, '[data-account-mode="sign_in"]');
    const signUpMode = q<HTMLButtonElement>(view, '[data-account-mode="sign_up"]');
    expect(signInMode.getAttribute("aria-pressed")).toBe("true");
    expect(signUpMode.getAttribute("aria-pressed")).toBe("false");
    expect(signInMode.classList.contains("active")).toBe(true);

    expect(q(view, "[data-account-name-field]").hidden).toBe(true);
    expect(q(view, "[data-account-password-hint]").hidden).toBe(true);
    const submit = q<HTMLButtonElement>(view, "[data-account-submit]");
    expect(submit.textContent).toBe("Sign in");
    expect(submit.disabled).toBe(false);
    const magic = q<HTMLButtonElement>(view, '[data-account-action="magic-link"]');
    expect(magic.disabled).toBe(false);
    expect(magic.textContent).toBe("Email me a magic link");
    const google = q<HTMLButtonElement>(view, '[data-account-action="google"]');
    expect(google.disabled).toBe(true);
    expect(google.title).toBe("Google sign-in isn't configured on this server.");
    expect(q(view, "[data-account-google-hint]").textContent).toBe(
      "Google sign-in isn't configured on this server.",
    );
    expect(q(view, "[data-account-error]").hidden).toBe(true);
    expect(q(view, "[data-account-info]").hidden).toBe(true);
    expect(q(view, "[data-account-pending]").hidden).toBe(true);
    // Accessible wiring: labelled fields, autocomplete, live/alert regions.
    expect(q(view, "[data-account-error]").getAttribute("role")).toBe("alert");
    expect(q(view, "[data-account-info]").getAttribute("role")).toBe("status");
    expect(q(view, "[data-account-error]").hidden).toBe(true);
    expect(q(view, "#locker-account-email").getAttribute("autocomplete")).toBe("email");
    expect(q(view, "#locker-account-password").getAttribute("autocomplete")).toBe("current-password");
    expect(h.getState).toHaveBeenCalledTimes(1);
    expect(h.listenerCount()).toBe(1);
  });

  it("switches between Sign in and Create account modes", async () => {
    const { view } = await mountSignedOut();
    const signUpMode = q<HTMLButtonElement>(view, '[data-account-mode="sign_up"]');
    const signInMode = q<HTMLButtonElement>(view, '[data-account-mode="sign_in"]');
    signUpMode.click();
    expect(signUpMode.getAttribute("aria-pressed")).toBe("true");
    expect(signInMode.getAttribute("aria-pressed")).toBe("false");
    expect(q(view, "[data-account-form-title]").textContent).toBe("Create your CafeRide account");
    expect(q(view, "[data-account-name-field]").hidden).toBe(false);
    expect(q(view, "[data-account-password-hint]").hidden).toBe(false);
    expect(q(view, "[data-account-password-hint]").textContent).toContain("At least 8 characters");
    expect(q(view, "#locker-account-password").getAttribute("autocomplete")).toBe("new-password");
    expect(q(view, "[data-account-submit]").textContent).toBe("Create account");

    signInMode.click();
    expect(signInMode.getAttribute("aria-pressed")).toBe("true");
    expect(q(view, "[data-account-name-field]").hidden).toBe(true);
    expect(q(view, "[data-account-password-hint]").hidden).toBe(true);
    expect(q(view, "#locker-account-password").getAttribute("autocomplete")).toBe("current-password");
    expect(q(view, "[data-account-submit]").textContent).toBe("Sign in");
  });

  it("validates sign-in fields inline, focuses the first invalid field and clears errors on input", async () => {
    const { h, view } = await mountSignedOut();
    const email = q<HTMLInputElement>(view, "#locker-account-email");
    const password = q<HTMLInputElement>(view, "#locker-account-password");
    setInput(email, "bad");
    setInput(password, "");
    submitForm(view);

    expect(h.signInWithPassword).not.toHaveBeenCalled();
    const emailError = q(view, "#locker-account-email-error");
    const passwordError = q(view, "#locker-account-password-error");
    expect(emailError.hidden).toBe(false);
    expect(emailError.textContent).toBe(AUTH_INPUT_MESSAGES.emailInvalid);
    expect(passwordError.hidden).toBe(false);
    expect(passwordError.textContent).toBe(AUTH_INPUT_MESSAGES.passwordRequired);
    expect(email.getAttribute("aria-invalid")).toBe("true");
    expect(password.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(email);

    setInput(email, " Rider@Example.test ");
    expect(emailError.hidden).toBe(true);
    expect(email.hasAttribute("aria-invalid")).toBe(false);
    // Password error remains until that field is edited.
    expect(passwordError.hidden).toBe(false);
    setInput(password, "ProbePass123");
    expect(passwordError.hidden).toBe(true);
  });

  it("submits normalized credentials, locks the form while busy and transitions to signed-in", async () => {
    const { h, view } = await mountSignedOut();
    const email = q<HTMLInputElement>(view, "#locker-account-email");
    const password = q<HTMLInputElement>(view, "#locker-account-password");
    setInput(email, " Rider@Example.test ");
    setInput(password, "ProbePass123");

    let resolveSignIn!: (result: AuthActionResult) => void;
    h.signInWithPassword.mockImplementationOnce(
      () => new Promise<AuthActionResult>((resolve) => (resolveSignIn = resolve)),
    );
    submitForm(view);

    expect(h.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(h.signInWithPassword).toHaveBeenCalledWith({
      email: "rider@example.test",
      password: "ProbePass123",
    });
    const submit = q<HTMLButtonElement>(view, "[data-account-submit]");
    expect(submit.disabled).toBe(true);
    expect(submit.textContent).toBe("Signing in…");
    expect(email.disabled).toBe(true);
    expect(password.disabled).toBe(true);
    expect(q<HTMLButtonElement>(view, '[data-account-mode="sign_up"]').disabled).toBe(true);
    expect(q<HTMLButtonElement>(view, '[data-account-action="magic-link"]').disabled).toBe(true);
    expect(q(view, "[data-account-form]").getAttribute("aria-busy")).toBe("true");
    // A second submit while busy is ignored.
    submitForm(view);
    expect(h.signInWithPassword).toHaveBeenCalledTimes(1);

    resolveSignIn({ ok: true, state: signedInState(), message: "Signed in." });
    await until(() => view.el.dataset.accountState === "signed_in");
    expect(q(view, '[data-account-panel="signed_in"]').hidden).toBe(false);
    expect(q(view, '[data-account-panel="signed_out"]').hidden).toBe(true);
    expect(q(view, "[data-account-name]").textContent).toBe("Luka Milošević");
    expect(password.value).toBe("");
    expect(q(view, "[data-account-form]").getAttribute("aria-busy")).toBe("false");
  });

  it("creates an account with the shared password policy and an optional display name", async () => {
    const { h, view } = await mountSignedOut();
    q<HTMLButtonElement>(view, '[data-account-mode="sign_up"]').click();
    const email = q<HTMLInputElement>(view, "#locker-account-email");
    const password = q<HTMLInputElement>(view, "#locker-account-password");
    const name = q<HTMLInputElement>(view, "#locker-account-name");
    setInput(email, " New@Example.test ");
    setInput(password, "password");
    setInput(name, "  Luka   Milošević ");
    submitForm(view);

    expect(h.signUp).not.toHaveBeenCalled();
    const passwordError = q(view, "#locker-account-password-error");
    expect(passwordError.hidden).toBe(false);
    expect(passwordError.textContent).toBe(AUTH_INPUT_MESSAGES.passwordWeak);
    expect(password.getAttribute("aria-invalid")).toBe("true");
    expect(passwordError.getAttribute("role")).toBe("alert");
    expect(document.activeElement).toBe(password);

    setInput(password, "ProbePass123");
    const created = signedInState({
      user: {
        id: "22222222-2222-4222-8222-222222222222",
        email: "new@example.test",
        displayName: "Luka Milošević",
        handle: null,
        avatarKey: null,
      },
      profile: {
        id: "22222222-2222-4222-8222-222222222222",
        handle: "new_ab12",
        displayName: "Luka Milošević",
        avatarKey: null,
        units: "metric",
        visibility: "friends",
      },
    });
    h.signUp.mockResolvedValueOnce({
      ok: true,
      state: created,
      message: "Account created. You're signed in.",
    });
    submitForm(view);
    expect(h.signUp).toHaveBeenCalledTimes(1);
    expect(h.signUp).toHaveBeenCalledWith({
      email: "new@example.test",
      password: "ProbePass123",
      displayName: "Luka Milošević",
    });
    await until(() => view.el.dataset.accountState === "signed_in");
    expect(q(view, "[data-account-name]").textContent).toBe("Luka Milošević");
    expect(q(view, "[data-account-handle]").textContent).toBe("@new_ab12");
    expect(h.signInWithPassword).not.toHaveBeenCalled();
  });

  it("surfaces 'check your email' for confirmation-required sign-ups and stays signed out", async () => {
    const { h, view } = await mountSignedOut();
    q<HTMLButtonElement>(view, '[data-account-mode="sign_up"]').click();
    setInput(q(view, "#locker-account-email"), "confirm@example.test");
    setInput(q(view, "#locker-account-password"), "ProbePass123");
    h.signUp.mockResolvedValueOnce({
      ok: true,
      state: signedOutState(),
      message: "Check your email to confirm your account, then sign in.",
      pendingConfirmation: true,
    });
    submitForm(view);
    await until(() => !q(view, "[data-account-info]").hidden);
    expect(q(view, "[data-account-info]").textContent).toContain("confirm your account");
    expect(view.el.dataset.accountState).toBe("signed_out");
    expect(q<HTMLInputElement>(view, "#locker-account-password").value).toBe("");
    expect(q<HTMLButtonElement>(view, "[data-account-submit]").disabled).toBe(false);
    expect(h.signInWithPassword).not.toHaveBeenCalled();
  });

  it("shows server errors in the alert banner or on the matching field, then recovers", async () => {
    const { h, view } = await mountSignedOut();
    const email = q<HTMLInputElement>(view, "#locker-account-email");
    const password = q<HTMLInputElement>(view, "#locker-account-password");
    setInput(email, "rider@example.test");
    setInput(password, "WrongPass123");

    h.signInWithPassword.mockResolvedValueOnce({
      ok: false,
      error: { code: "invalid_credentials", message: "Email or password is incorrect." },
    });
    submitForm(view);
    await until(() => !q(view, "[data-account-error]").hidden);
    expect(q(view, "[data-account-error]").textContent).toBe("Email or password is incorrect.");
    expect(q<HTMLButtonElement>(view, "[data-account-submit]").disabled).toBe(false);
    expect(q<HTMLButtonElement>(view, "[data-account-submit]").textContent).toBe("Sign in");
    expect(email.disabled).toBe(false);
    expect(password.disabled).toBe(false);
    expect(view.el.dataset.accountState).toBe("signed_out");

    // Editing clears the general error banner.
    setInput(password, "WrongPass124");
    expect(q(view, "[data-account-error]").hidden).toBe(true);

    h.signInWithPassword.mockResolvedValueOnce({
      ok: false,
      error: { code: "invalid_email", message: "Enter a valid email address." },
    });
    submitForm(view);
    await until(() => !q(view, "#locker-account-email-error").hidden);
    expect(q(view, "#locker-account-email-error").textContent).toBe("Enter a valid email address.");
    expect(q(view, "[data-account-error]").hidden).toBe(true);
    expect(document.activeElement).toBe(email);

    h.signInWithPassword.mockResolvedValueOnce({
      ok: false,
      error: { code: "weak_password", message: AUTH_INPUT_MESSAGES.passwordWeak },
    });
    submitForm(view);
    await until(() => !q(view, "#locker-account-password-error").hidden);
    expect(q(view, "#locker-account-password-error").textContent).toBe(AUTH_INPUT_MESSAGES.passwordWeak);
    expect(document.activeElement).toBe(password);

    // Rejected IPC promise is caught and shown generically.
    h.signInWithPassword.mockRejectedValueOnce(new Error("ipc crashed"));
    submitForm(view);
    await until(() => !q(view, "[data-account-error]").hidden);
    expect(q(view, "[data-account-error]").textContent).toContain("Something went wrong signing in");
    expect(view.el.dataset.accountState).toBe("signed_out");
  });

  it("sends a magic link, shows the waiting panel, locks the form and completes on a state broadcast", async () => {
    const { h, view } = await mountSignedOut();
    const magic = q<HTMLButtonElement>(view, '[data-account-action="magic-link"]');
    magic.click();
    expect(h.signInWithMagicLink).not.toHaveBeenCalled();
    expect(q(view, "#locker-account-email-error").textContent).toBe(AUTH_INPUT_MESSAGES.emailRequired);
    expect(document.activeElement).toBe(q(view, "#locker-account-email"));

    const email = q<HTMLInputElement>(view, "#locker-account-email");
    setInput(email, " Magic@Example.test ");
    const pendingState = signedOutState({ pending: { kind: "magic_link", since: 1700000000000 } });
    h.signInWithMagicLink.mockResolvedValueOnce({
      ok: true,
      state: pendingState,
      message: "Check your email for a sign-in link.",
    });
    magic.click();
    await until(() => !q(view, "[data-account-pending]").hidden);

    expect(h.signInWithMagicLink).toHaveBeenCalledWith({ email: "magic@example.test" });
    expect(q(view, "[data-account-pending-title]").textContent).toBe(
      "Check your email for a sign-in link",
    );
    expect(q(view, "[data-account-pending-copy]").textContent).toContain("Keep this window open");
    const info = q(view, "[data-account-info]");
    expect(info.hidden).toBe(false);
    expect(info.textContent).toBe("Check your email for a sign-in link.");
    expect(email.disabled).toBe(true);
    expect(q<HTMLInputElement>(view, "#locker-account-password").disabled).toBe(true);
    expect(q<HTMLButtonElement>(view, "[data-account-submit]").disabled).toBe(true);
    expect(magic.disabled).toBe(true);
    expect(q<HTMLButtonElement>(view, '[data-account-action="google"]').disabled).toBe(true);
    expect(q<HTMLButtonElement>(view, '[data-account-mode="sign_up"]').disabled).toBe(true);
    expect(q<HTMLButtonElement>(view, '[data-account-action="cancel"]').disabled).toBe(false);
    // Mode switches are ignored while waiting for the link.
    q<HTMLButtonElement>(view, '[data-account-mode="sign_up"]').click();
    expect(q(view, "[data-account-form-title]").textContent).toBe("Sign in to CafeRide");

    // The browser callback signs in: main broadcasts the new state.
    h.emit(signedInState());
    expect(view.el.dataset.accountState).toBe("signed_in");
    expect(q(view, '[data-account-panel="signed_in"]').hidden).toBe(false);
    expect(q(view, "[data-account-name]").textContent).toBe("Luka Milošević");
    expect(info.hidden).toBe(true);
  });

  it("cancels a pending magic-link wait and unlocks the form", async () => {
    const { h, view } = await mountSignedOut();
    const pendingState = signedOutState({ pending: { kind: "magic_link", since: 1 } });
    h.emit(pendingState);
    expect(q(view, "[data-account-pending]").hidden).toBe(false);
    const cancel = q<HTMLButtonElement>(view, '[data-account-action="cancel"]');
    expect(cancel.textContent).toBe("Cancel");
    h.cancelPending.mockResolvedValueOnce(signedOutState());
    cancel.click();
    await until(() => q(view, "[data-account-pending]").hidden);
    expect(h.cancelPending).toHaveBeenCalledTimes(1);
    expect(q<HTMLInputElement>(view, "#locker-account-email").disabled).toBe(false);
    expect(q<HTMLButtonElement>(view, "[data-account-submit]").disabled).toBe(false);
  });

  it("shows main-process flow errors as an alert and clears them when the state changes", async () => {
    const { h, view } = await mountSignedOut();
    h.emit(
      signedOutState({
        flowError: { code: "oauth_timeout", message: "The sign-in link timed out. Request a new one." },
      }),
    );
    const error = q(view, "[data-account-error]");
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe("The sign-in link timed out. Request a new one.");
    h.emit(signedOutState());
    expect(error.hidden).toBe(true);
  });

  it("enables Google only when configured, starts the pending flow and supports cancel", async () => {
    const providers = { password: true, magicLink: true, google: true };
    const { h, view } = await mountSignedOut({ providers });
    const google = q<HTMLButtonElement>(view, '[data-account-action="google"]');
    expect(google.disabled).toBe(false);
    expect(google.hasAttribute("title")).toBe(false);
    expect(q(view, "[data-account-google-hint]").textContent).toBe(
      "Opens Google in your browser to finish signing in.",
    );

    const pendingGoogle = signedOutState({ providers, pending: { kind: "google", since: 42 } });
    h.signInWithGoogle.mockResolvedValueOnce({
      ok: true,
      state: pendingGoogle,
      message: "Finish signing in with Google in your browser.",
    });
    google.click();
    await until(() => !q(view, "[data-account-pending]").hidden);
    expect(h.signInWithGoogle).toHaveBeenCalledTimes(1);
    expect(q(view, "[data-account-pending-title]").textContent).toBe("Finish signing in with Google");
    expect(q(view, "[data-account-pending-copy]").textContent).toContain("browser");
    expect(q(view, "[data-account-info]").textContent).toBe(
      "Finish signing in with Google in your browser.",
    );
    expect(google.disabled).toBe(true);
    expect(q<HTMLButtonElement>(view, "[data-account-submit]").disabled).toBe(true);

    h.cancelPending.mockResolvedValueOnce(signedOutState({ providers }));
    q<HTMLButtonElement>(view, '[data-account-action="cancel"]').click();
    await until(() => q(view, "[data-account-pending]").hidden);
    expect(h.cancelPending).toHaveBeenCalledTimes(1);
    expect(google.disabled).toBe(false);
  });

  it("shows Google start failures in the alert banner and keeps the form usable", async () => {
    const providers = { password: true, magicLink: true, google: true };
    const { h, view } = await mountSignedOut({ providers });
    h.signInWithGoogle.mockResolvedValueOnce({
      ok: false,
      error: { code: "oauth_failed", message: "Couldn't open your browser to finish signing in." },
    });
    q<HTMLButtonElement>(view, '[data-account-action="google"]').click();
    await until(() => !q(view, "[data-account-error]").hidden);
    expect(q(view, "[data-account-error]").textContent).toBe(
      "Couldn't open your browser to finish signing in.",
    );
    expect(q(view, "[data-account-pending]").hidden).toBe(true);
    expect(q<HTMLButtonElement>(view, "[data-account-submit]").disabled).toBe(false);
    expect(q(view, "[data-account-form]").getAttribute("aria-busy")).toBe("false");

    h.signInWithGoogle.mockRejectedValueOnce(new Error("ipc down"));
    q<HTMLButtonElement>(view, '[data-account-action="google"]').click();
    await until(() => q(view, "[data-account-error]").textContent === "Couldn't open your browser to finish signing in.");
  });
});

describe("Account view: signed-in profile and sign-out", () => {
  it("renders display name initials, handle, e-mail and 'Signed in' status", async () => {
    const h = makeBridge(signedInState());
    const view = mount(h.bridge);
    await until(() => view.el.dataset.accountState === "signed_in");
    expect(q(view, '[data-account-panel="signed_in"]').hidden).toBe(false);
    expect(q(view, '[data-account-panel="signed_out"]').hidden).toBe(true);
    expect(q(view, '[data-account-panel="unavailable"]').hidden).toBe(true);
    expect(q(view, "[data-account-avatar]").textContent).toBe("LM");
    expect(q(view, "[data-account-name]").textContent).toBe("Luka Milošević");
    const handle = q(view, "[data-account-handle]");
    expect(handle.hidden).toBe(false);
    expect(handle.textContent).toBe("@luka_ab12");
    expect(q(view, "[data-account-email]").textContent).toBe("luka@example.test");
    expect(q(view, "[data-account-chip]").textContent).toContain("Signed in");
    expect(q(view, "[data-account-profile-status]").textContent).toBe("Loaded from the cloud");
    expect(q(view, "[data-account-profile-error]").hidden).toBe(true);
    const signOut = q<HTMLButtonElement>(view, '[data-account-action="sign-out"]');
    expect(signOut.disabled).toBe(false);
    expect(signOut.textContent).toBe("Sign out");
    expect(view.el.textContent).toContain("Ride history, gear, rider profile, appearance and privacy sync to your account while you're signed in. Manage friends, leaderboards and blocked riders in Friends.");
    expect(q(view, "[data-account-visibility]").textContent).toBe("Friends · accepted friends");
    // Without the sync bridge (auth-only fake preload) the row reports that
    // sync is unavailable and hides the action; no dead button.
    expect(q(view, "[data-account-sync-status]").textContent).toBe("Unavailable in this build");
    expect(q(view, "[data-account-sync]").hidden).toBe(true);
  });

  it("keeps the rider signed in and shows a non-fatal note when the profile is missing", async () => {
    const missingProfile = signedInState({
      user: {
        id: "33333333-3333-4333-8333-333333333333",
        email: "newrider@example.test",
        displayName: null,
        handle: null,
        avatarKey: null,
      },
      profile: null,
      profileError: "Your rider profile hasn't been set up in the cloud yet.",
    });
    const h = makeBridge(missingProfile);
    const view = mount(h.bridge);
    await until(() => view.el.dataset.accountState === "signed_in");
    expect(q(view, "[data-account-name]").textContent).toBe("newrider");
    expect(q(view, "[data-account-avatar]").textContent).toBe("NE");
    expect(q(view, "[data-account-handle]").hidden).toBe(true);
    expect(q(view, "[data-account-email]").textContent).toBe("newrider@example.test");
    expect(q(view, "[data-account-profile-status]").textContent).toContain("Unavailable right now");
    const note = q(view, "[data-account-profile-error]");
    expect(note.hidden).toBe(false);
    expect(note.textContent).toBe("Your rider profile hasn't been set up in the cloud yet.");
    expect(q<HTMLButtonElement>(view, '[data-account-action="sign-out"]').disabled).toBe(false);
  });

  it("falls back to handle-only identity when e-mail and display name are absent", async () => {
    const handleOnly = signedInState({
      user: {
        id: "44444444-4444-4444-8444-444444444444",
        email: null,
        displayName: null,
        handle: "solo_rider",
        avatarKey: null,
      },
      profile: {
        id: "44444444-4444-4444-8444-444444444444",
        handle: "solo_rider",
        displayName: null,
        avatarKey: null,
        units: null,
        visibility: null,
      },
    });
    const view = mount(makeBridge(handleOnly).bridge);
    await until(() => view.el.dataset.accountState === "signed_in");
    expect(q(view, "[data-account-name]").textContent).toBe("Rider");
    expect(q(view, "[data-account-avatar]").textContent).toBe("RI");
    expect(q(view, "[data-account-handle]").textContent).toBe("@solo_rider");
    expect(q(view, "[data-account-email]").textContent).toBe("Not provided");
  });

  it("signs out with busy feedback, clears the profile and returns to the signed-out form", async () => {
    const h = makeBridge(signedInState());
    const view = mount(h.bridge);
    await until(() => view.el.dataset.accountState === "signed_in");
    const signOut = q<HTMLButtonElement>(view, '[data-account-action="sign-out"]');
    let resolveSignOut!: (result: AuthActionResult) => void;
    h.signOut.mockImplementationOnce(
      () => new Promise<AuthActionResult>((resolve) => (resolveSignOut = resolve)),
    );
    signOut.click();
    expect(h.signOut).toHaveBeenCalledTimes(1);
    expect(signOut.disabled).toBe(true);
    expect(signOut.textContent).toBe("Signing out…");

    resolveSignOut({
      ok: true,
      state: signedOutState(),
      message: "Signed out. Your rides, gear and rider details are still saved on this device.",
    });
    await until(() => view.el.dataset.accountState === "signed_out");
    expect(q(view, '[data-account-panel="signed_out"]').hidden).toBe(false);
    expect(q(view, '[data-account-panel="signed_in"]').hidden).toBe(true);
    const info = q(view, "[data-account-info]");
    expect(info.hidden).toBe(false);
    expect(info.textContent).toBe(
      "Signed out. Your rides, gear and rider details are still saved on this device.",
    );
    expect(q(view, "[data-account-form-title]").textContent).toBe("Sign in to CafeRide");
    expect(q<HTMLButtonElement>(view, '[data-account-mode="sign_in"]').getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(q<HTMLButtonElement>(view, "[data-account-submit]").disabled).toBe(false);
  });

  it("shows sign-out failures on the signed-in panel and keeps the rider signed in", async () => {
    const h = makeBridge(signedInState());
    const view = mount(h.bridge);
    await until(() => view.el.dataset.accountState === "signed_in");
    h.signOut.mockResolvedValueOnce({
      ok: false,
      error: { code: "unknown", message: "Couldn't sign out. Try again." },
    });
    q<HTMLButtonElement>(view, '[data-account-action="sign-out"]').click();
    await until(() => !q(view, "[data-account-signout-error]").hidden);
    expect(q(view, "[data-account-signout-error]").textContent).toBe("Couldn't sign out. Try again.");
    expect(view.el.dataset.accountState).toBe("signed_in");
    expect(q<HTMLButtonElement>(view, '[data-account-action="sign-out"]').disabled).toBe(false);

    h.signOut.mockRejectedValueOnce(new Error("ipc down"));
    q<HTMLButtonElement>(view, '[data-account-action="sign-out"]').click();
    await until(
      () => q(view, "[data-account-signout-error]").textContent === "Couldn't sign out. Try again.",
    );
  });
});

describe("Account view: lifecycle", () => {
  it("unsubscribes from bridge updates on dispose and refreshes state on show", async () => {
    const h = makeBridge(signedOutState());
    const view = mount(h.bridge);
    await until(() => view.el.dataset.accountState === "signed_out");
    expect(h.listenerCount()).toBe(1);
    view.onShow();
    expect(h.getState).toHaveBeenCalledTimes(2);
    await until(() => h.getState.mock.calls.length === 2);
    view.dispose();
    expect(h.listenerCount()).toBe(0);
    // State changes after dispose are ignored (no throw, no DOM change).
    h.emit(signedInState());
    expect(view.el.dataset.accountState).toBe("signed_out");
    view.dispose();
  });

  it("ignores duplicate broadcasts while signed in and clears the password field after sign-in", async () => {
    const h = makeBridge(signedOutState());
    const view = mount(h.bridge);
    await until(() => view.el.dataset.accountState === "signed_out");
    setInput(q(view, "#locker-account-email"), "rider@example.test");
    setInput(q(view, "#locker-account-password"), "ProbePass123");
    h.signInWithPassword.mockResolvedValueOnce({ ok: true, state: signedInState() });
    submitForm(view);
    await until(() => view.el.dataset.accountState === "signed_in");
    h.emit(signedInState());
    expect(view.el.dataset.accountState).toBe("signed_in");
    expect(q<HTMLInputElement>(view, "#locker-account-password").value).toBe("");
  });
});
