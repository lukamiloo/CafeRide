// Bike Locker → Account view. Renders one of four states from the main-process
// auth bridge: loading, unavailable (no bridge / server not configured),
// signed out (sign in / create account, magic link, Google) and signed in
// (projected rider profile + Sign out). All auth work happens in Electron main;
// this view never sees tokens or keys and never talks to Supabase directly.
import type {
  AuthError,
  AuthState,
  CaferideAuthBridge,
} from "../../../../desktop/electron/auth-contract";
import type {
  CaferideStravaBridge,
  StravaState,
} from "../../../../desktop/electron/strava-contract";
import type {
  CaferideSyncBridge,
  SyncStatus,
} from "../../../../desktop/electron/sync-contract";
import { localAuthBridge } from "../../app/auth-bridge";
import {
  loadPreferences,
  onPreferencesChange,
  updatePreferences,
} from "../../app/preferences";
import { localStravaBridge } from "../../app/strava-bridge";
import {
  STRAVA_PROMPT_MODE_OPTIONS,
  isStravaPromptMode,
  type StravaPromptMode,
} from "../../app/strava-prompt-mode";
import { localSyncBridge } from "../../app/sync-bridge";
import { stravaAccountModel, type StravaRequestBusy } from "./strava-model";
import { accountSyncModel } from "./sync-model";
import {
  EMPTY_ACCOUNT_ERRORS,
  accountDisplayName,
  accountEmail,
  accountHandle,
  accountInitials,
  validateAccountForm,
  validateMagicLinkEmail,
  type AccountFieldErrors,
  type AccountMode,
} from "./account-model";

type BusyKind = "sign_in" | "sign_up" | "magic_link" | "google" | "sign_out";
type AccountPanel = "loading" | "unavailable" | "signed_out" | "signed_in";

const ACCOUNT_ICON = `
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect x="5" y="2" width="6" height="1" fill="currentColor"/>
    <rect x="4" y="3" width="1" height="4" fill="currentColor"/>
    <rect x="11" y="3" width="1" height="4" fill="currentColor"/>
    <rect x="5" y="7" width="6" height="1" fill="currentColor"/>
    <rect x="3" y="10" width="10" height="1" fill="currentColor"/>
    <rect x="2" y="11" width="1" height="3" fill="currentColor"/>
    <rect x="13" y="11" width="1" height="3" fill="currentColor"/>
    <rect x="3" y="14" width="10" height="1" fill="currentColor"/>
    <rect x="7" y="4" width="2" height="2" fill="#f6c85f"/>
    <rect x="6" y="12" width="4" height="1" fill="#4fd1c5"/>
  </svg>`;

const UNAVAILABLE_TITLE = "Cloud accounts aren't configured in this build";
const UNAVAILABLE_NOT_CONFIGURED =
  "This build isn't connected to a CafeRide account server, so signing in is turned off. Everything in Bike Locker still works locally — rides, gear, rider details and appearance are saved on this device; friends, leaderboards and Strava upload are unavailable.";
const UNAVAILABLE_NO_BRIDGE =
  "Signing in is available in the desktop app when it's connected to an account server. Local rides, gear, rider details and appearance keep working on this device; Strava upload is unavailable here.";
const UNAVAILABLE_BRIDGE_FAILED =
  "Cloud accounts aren't reachable right now. Local rides, gear, rider details and appearance keep working on this device; Strava upload is unavailable until the account server is back.";

export class AccountView {
  readonly el: HTMLElement;

  private readonly bridge: CaferideAuthBridge | null;
  private readonly syncBridge: CaferideSyncBridge | null;
  private readonly panels: Record<AccountPanel, HTMLElement>;
  private readonly unavailableCopyEl: HTMLElement;
  private readonly form: HTMLFormElement;
  private readonly formTitleEl: HTMLElement;
  private readonly formCopyEl: HTMLElement;
  private readonly modeButtons: HTMLButtonElement[];
  private readonly errorEl: HTMLElement;
  private readonly infoEl: HTMLElement;
  private readonly emailInput: HTMLInputElement;
  private readonly emailErrorEl: HTMLElement;
  private readonly nameField: HTMLElement;
  private readonly nameInput: HTMLInputElement;
  private readonly nameErrorEl: HTMLElement;
  private readonly passwordInput: HTMLInputElement;
  private readonly passwordHintEl: HTMLElement;
  private readonly passwordErrorEl: HTMLElement;
  private readonly submitBtn: HTMLButtonElement;
  private readonly magicBtn: HTMLButtonElement;
  private readonly googleBtn: HTMLButtonElement;
  private readonly googleHintEl: HTMLElement;
  private readonly pendingEl: HTMLElement;
  private readonly pendingTitleEl: HTMLElement;
  private readonly pendingCopyEl: HTMLElement;
  private readonly cancelBtn: HTMLButtonElement;
  private readonly avatarEl: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly handleEl: HTMLElement;
  private readonly emailEl: HTMLElement;
  private readonly profileStatusEl: HTMLElement;
  private readonly visibilityEl: HTMLElement;
  private readonly profileErrorEl: HTMLElement;
  private readonly signOutBtn: HTMLButtonElement;
  private readonly signOutErrorEl: HTMLElement;
  private readonly syncStatusEl: HTMLElement;
  private readonly syncRowEl: HTMLElement;
  private readonly syncDetailEl: HTMLElement;
  private readonly syncBtn: HTMLButtonElement;
  private readonly syncErrorEl: HTMLElement;
  private readonly stravaBridge: CaferideStravaBridge | null;
  private readonly stravaChipEl: HTMLElement;
  private readonly stravaHeadlineEl: HTMLElement;
  private readonly stravaDetailEl: HTMLElement;
  private readonly stravaErrorEl: HTMLElement;
  private readonly stravaInfoEl: HTMLElement;
  private readonly stravaStatusNoteEl: HTMLElement;
  private readonly stravaDetailsEl: HTMLElement;
  private readonly stravaUploadsEl: HTMLElement;
  private readonly stravaActionsEl: HTMLElement;
  private readonly stravaConnectBtn: HTMLButtonElement;
  private readonly stravaCancelBtn: HTMLButtonElement;
  private readonly stravaRetryBtn: HTMLButtonElement;
  private readonly stravaDisconnectBtn: HTMLButtonElement;
  private readonly stravaPromptButtons: HTMLButtonElement[];
  private readonly stravaPromptHintEl: HTMLElement;
  private stravaPromptMode: StravaPromptMode = loadPreferences().stravaPromptMode;

  private syncStatus: SyncStatus | null = null;
  private syncBusy = false;
  private syncError: string | null = null;
  private stravaState: StravaState | null = null;
  private stravaBusy: StravaRequestBusy = null;
  private stravaRequestError: string | null = null;
  private stravaInfo: string | null = null;
  private state: AuthState | null = null;
  private mode: AccountMode = "sign_in";
  private busy: BusyKind | null = null;
  private formError: string | null = null;
  private infoMessage: string | null = null;
  private fieldErrors: AccountFieldErrors = { ...EMPTY_ACCOUNT_ERRORS };
  private bridgeFailed = false;
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "account";
    this.el.dataset.accountState = "loading";
    this.el.innerHTML = `
      <div class="locker-state account-loading" data-account-panel="loading" role="status">
        <span class="locker-spinner" aria-hidden="true"></span>
        <p>Checking your account…</p>
      </div>

      <div class="locker-state account-unavailable" data-account-panel="unavailable" hidden>
        <span class="locker-state-art" aria-hidden="true">${ACCOUNT_ICON}</span>
        <h2>${UNAVAILABLE_TITLE}</h2>
        <p data-account-unavailable-copy>${UNAVAILABLE_NOT_CONFIGURED}</p>
      </div>

      <div class="account-auth" data-account-panel="signed_out" hidden>
        <form class="locker-card account-card" novalidate data-account-form>
          <header class="locker-card-head account-head">
            <div class="account-head-text">
              <h2 data-account-form-title>Sign in to CafeRide</h2>
              <p data-account-form-copy>Use your email and password, a one-time email link, or Google.</p>
            </div>
            <div class="locker-seg account-modes" role="group" aria-label="Account action">
              <button type="button" data-account-mode="sign_in" aria-pressed="true" class="active">Sign in</button>
              <button type="button" data-account-mode="sign_up" aria-pressed="false">Create account</button>
            </div>
          </header>

          <p class="account-banner is-error" data-account-error role="alert" hidden></p>
          <p class="account-banner is-info" data-account-info role="status" aria-live="polite" hidden></p>

          <div class="account-field">
            <label for="locker-account-email">Email</label>
            <input id="locker-account-email" class="locker-text account-input" type="email"
              inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false"
              maxlength="254" placeholder="you@example.com"
              aria-describedby="locker-account-email-error" />
            <p class="locker-error account-error" id="locker-account-email-error" role="alert" hidden></p>
          </div>

          <div class="account-field" data-account-name-field hidden>
            <label for="locker-account-name">Display name <span class="account-optional">(optional)</span></label>
            <input id="locker-account-name" class="locker-text account-input" type="text"
              maxlength="60" autocomplete="nickname" placeholder="How you appear to friends"
              aria-describedby="locker-account-name-desc locker-account-name-error" />
            <p class="account-hint" id="locker-account-name-desc">Shown on your rider profile. We'll generate your @handle for you.</p>
            <p class="locker-error account-error" id="locker-account-name-error" role="alert" hidden></p>
          </div>

          <div class="account-field">
            <label for="locker-account-password">Password</label>
            <input id="locker-account-password" class="locker-text account-input" type="password"
              autocomplete="current-password" maxlength="200"
              aria-describedby="locker-account-password-desc locker-account-password-error" />
            <p class="account-hint" id="locker-account-password-desc" data-account-password-hint hidden></p>
            <p class="locker-error account-error" id="locker-account-password-error" role="alert" hidden></p>
          </div>

          <div class="account-submit-row">
            <button class="primary account-submit" type="submit" data-account-submit>Sign in</button>
          </div>

          <div class="account-divider" aria-hidden="true"><span>or</span></div>

          <div class="account-alt">
            <button class="locker-btn account-alt-btn" type="button" data-account-action="magic-link">Email me a magic link</button>
            <p class="account-hint" data-account-magic-hint>No password needed — we'll email you a one-time sign-in link.</p>
          </div>

          <div class="account-alt">
            <button class="locker-btn account-alt-btn" type="button" data-account-action="google">Continue with Google</button>
            <p class="account-hint" data-account-google-hint></p>
          </div>

          <div class="account-pending" data-account-pending hidden>
            <span class="locker-spinner" aria-hidden="true"></span>
            <div class="account-pending-text">
              <p class="account-pending-title" data-account-pending-title></p>
              <p class="account-hint" data-account-pending-copy></p>
            </div>
            <button class="locker-btn" type="button" data-account-action="cancel">Cancel</button>
          </div>

          <p class="account-footnote">Sign in to back up your rides, gear, rider profile, appearance and privacy to your account and join friends leaderboards. Strava upload is optional after you sign in. Without an account, everything stays on this device and CafeRide keeps working offline.</p>
        </form>
      </div>

      <div class="account-signed-in" data-account-panel="signed_in" hidden>
        <div class="locker-card account-card account-profile-card">
          <header class="locker-card-head account-signed-head">
            <div class="account-head-text">
              <h2>Your account</h2>
              <p>You're signed in on this device.</p>
            </div>
            <span class="account-chip" data-account-chip>
              <span class="account-chip-dot" aria-hidden="true"></span>Signed in
            </span>
          </header>

          <div class="account-identity">
            <span class="account-avatar" data-account-avatar aria-hidden="true"></span>
            <div class="account-identity-text">
              <p class="account-name" data-account-name></p>
              <p class="account-handle" data-account-handle hidden></p>
            </div>
          </div>

          <dl class="account-details">
            <div class="account-detail-row">
              <dt>Email</dt>
              <dd data-account-email></dd>
            </div>
            <div class="account-detail-row">
              <dt>Rider profile</dt>
              <dd data-account-profile-status></dd>
            </div>
            <div class="account-detail-row">
              <dt>Profile visibility</dt>
              <dd data-account-visibility>—</dd>
            </div>
            <div class="account-detail-row">
              <dt>Ride sync</dt>
              <dd data-account-sync-status>—</dd>
            </div>
          </dl>

          <p class="account-banner is-info" data-account-profile-error role="status" hidden></p>

          <div class="account-sync" data-account-sync>
            <p class="account-hint account-sync-detail" data-account-sync-detail></p>
            <button class="locker-btn account-sync-btn" type="button" data-account-action="sync-now">Sync now</button>
          </div>
          <p class="account-banner is-error" data-account-sync-error role="alert" hidden></p>

          <p class="account-footnote">Ride history, gear, rider profile, appearance and privacy sync to your account while you're signed in. Manage friends, leaderboards and blocked riders in Friends.</p>

          <div class="account-signout-row">
            <button class="locker-btn account-signout" type="button" data-account-action="sign-out">Sign out</button>
          </div>
          <p class="account-banner is-error" data-account-signout-error role="alert" hidden></p>
        </div>

        <div class="locker-card account-card strava-card" data-strava-card>
          <header class="locker-card-head account-head">
            <div class="account-head-text">
              <h2>Strava upload</h2>
              <p data-strava-detail></p>
            </div>
            <span class="account-chip strava-chip" data-strava-chip data-strava-tone="local">
              <span class="account-chip-dot" aria-hidden="true"></span>
              <span data-strava-headline>Not connected</span>
            </span>
          </header>

          <p class="account-banner is-error" data-strava-error role="alert" hidden></p>
          <p class="account-banner is-info" data-strava-info role="status" aria-live="polite" hidden></p>
          <p class="account-hint strava-status-note" data-strava-status-note hidden></p>

          <div class="strava-preference" data-strava-preference>
            <div class="strava-preference-head">
              <span class="strava-preference-label" id="locker-strava-prompt-label">After each saved ride</span>
              <span class="strava-preference-device">Saved on this device</span>
            </div>
            <div class="locker-seg strava-prompt-modes" role="group"
              aria-labelledby="locker-strava-prompt-label"
              aria-describedby="locker-strava-prompt-hint">
              ${STRAVA_PROMPT_MODE_OPTIONS.map(
                (option) =>
                  `<button type="button" data-strava-prompt-mode="${option.id}" aria-pressed="false">${option.label}</button>`,
              ).join("")}
            </div>
            <p class="account-hint strava-preference-hint" id="locker-strava-prompt-hint" data-strava-prompt-hint></p>
          </div>

          <dl class="account-details strava-details" data-strava-details hidden>
            <div class="account-detail-row">
              <dt>Uploads</dt>
              <dd data-strava-uploads>—</dd>
            </div>
          </dl>

          <div class="account-sync strava-actions" data-strava-actions>
            <button class="locker-btn" type="button" data-strava-action="connect">Connect Strava</button>
            <button class="locker-btn" type="button" data-strava-action="cancel" hidden>Cancel</button>
            <button class="locker-btn" type="button" data-strava-action="retry" hidden>Retry uploads</button>
            <button class="locker-btn strava-disconnect" type="button" data-strava-action="disconnect" hidden>Disconnect</button>
          </div>
          <p class="account-hint strava-note">Strava upload follows the saved-ride setting above. Only your own saved rides are sent; discarded rides are never uploaded. Strava tokens stay encrypted on the CafeRide server, never in this app.</p>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.panels = {
      loading: q('[data-account-panel="loading"]'),
      unavailable: q('[data-account-panel="unavailable"]'),
      signed_out: q('[data-account-panel="signed_out"]'),
      signed_in: q('[data-account-panel="signed_in"]'),
    };
    this.unavailableCopyEl = q("[data-account-unavailable-copy]");
    this.form = q<HTMLFormElement>("[data-account-form]");
    this.formTitleEl = q("[data-account-form-title]");
    this.formCopyEl = q("[data-account-form-copy]");
    this.modeButtons = [...this.el.querySelectorAll<HTMLButtonElement>("[data-account-mode]")];
    this.errorEl = q("[data-account-error]");
    this.infoEl = q("[data-account-info]");
    this.emailInput = q<HTMLInputElement>("#locker-account-email");
    this.emailErrorEl = q("#locker-account-email-error");
    this.nameField = q("[data-account-name-field]");
    this.nameInput = q<HTMLInputElement>("#locker-account-name");
    this.nameErrorEl = q("#locker-account-name-error");
    this.passwordInput = q<HTMLInputElement>("#locker-account-password");
    this.passwordHintEl = q("[data-account-password-hint]");
    this.passwordErrorEl = q("#locker-account-password-error");
    this.submitBtn = q<HTMLButtonElement>("[data-account-submit]");
    this.magicBtn = q<HTMLButtonElement>('[data-account-action="magic-link"]');
    this.googleBtn = q<HTMLButtonElement>('[data-account-action="google"]');
    this.googleHintEl = q("[data-account-google-hint]");
    this.pendingEl = q("[data-account-pending]");
    this.pendingTitleEl = q("[data-account-pending-title]");
    this.pendingCopyEl = q("[data-account-pending-copy]");
    this.cancelBtn = q<HTMLButtonElement>('[data-account-action="cancel"]');
    this.avatarEl = q("[data-account-avatar]");
    this.nameEl = q("[data-account-name]");
    this.handleEl = q("[data-account-handle]");
    this.emailEl = q("[data-account-email]");
    this.profileStatusEl = q("[data-account-profile-status]");
    this.visibilityEl = q("[data-account-visibility]");
    this.profileErrorEl = q("[data-account-profile-error]");
    this.signOutBtn = q<HTMLButtonElement>('[data-account-action="sign-out"]');
    this.signOutErrorEl = q("[data-account-signout-error]");
    this.syncStatusEl = q("[data-account-sync-status]");
    this.syncRowEl = q("[data-account-sync]");
    this.syncDetailEl = q("[data-account-sync-detail]");
    this.syncBtn = q<HTMLButtonElement>('[data-account-action="sync-now"]');
    this.syncErrorEl = q("[data-account-sync-error]");
    this.stravaChipEl = q("[data-strava-chip]");
    this.stravaHeadlineEl = q("[data-strava-headline]");
    this.stravaDetailEl = q("[data-strava-detail]");
    this.stravaErrorEl = q("[data-strava-error]");
    this.stravaInfoEl = q("[data-strava-info]");
    this.stravaStatusNoteEl = q("[data-strava-status-note]");
    this.stravaDetailsEl = q("[data-strava-details]");
    this.stravaUploadsEl = q("[data-strava-uploads]");
    this.stravaActionsEl = q("[data-strava-actions]");
    this.stravaConnectBtn = q<HTMLButtonElement>('[data-strava-action="connect"]');
    this.stravaCancelBtn = q<HTMLButtonElement>('[data-strava-action="cancel"]');
    this.stravaRetryBtn = q<HTMLButtonElement>('[data-strava-action="retry"]');
    this.stravaDisconnectBtn = q<HTMLButtonElement>('[data-strava-action="disconnect"]');
    this.stravaPromptButtons = [
      ...this.el.querySelectorAll<HTMLButtonElement>("[data-strava-prompt-mode]"),
    ];
    this.stravaPromptHintEl = q("[data-strava-prompt-hint]");

    const onSubmit = (ev: SubmitEvent): void => {
      ev.preventDefault();
      void this.submitPassword();
    };
    const onEmailInput = (): void => this.onFieldInput("email");
    const onPasswordInput = (): void => this.onFieldInput("password");
    const onNameInput = (): void => this.onFieldInput("displayName");
    const onMagicClick = (): void => {
      void this.submitMagicLink();
    };
    const onGoogleClick = (): void => {
      void this.submitGoogle();
    };
    const onCancelClick = (): void => {
      void this.cancelPending();
    };
    const onSignOutClick = (): void => {
      void this.signOut();
    };
    const onSyncNowClick = (): void => {
      void this.runSyncNow();
    };
    const onStravaConnect = (): void => {
      void this.runStravaConnect();
    };
    const onStravaCancel = (): void => {
      void this.runStravaCancel();
    };
    const onStravaRetry = (): void => {
      void this.runStravaRetry();
    };
    const onStravaDisconnect = (): void => {
      void this.runStravaDisconnect();
    };
    this.form.addEventListener("submit", onSubmit);
    this.emailInput.addEventListener("input", onEmailInput);
    this.passwordInput.addEventListener("input", onPasswordInput);
    this.nameInput.addEventListener("input", onNameInput);
    this.magicBtn.addEventListener("click", onMagicClick);
    this.googleBtn.addEventListener("click", onGoogleClick);
    this.cancelBtn.addEventListener("click", onCancelClick);
    this.signOutBtn.addEventListener("click", onSignOutClick);
    this.syncBtn.addEventListener("click", onSyncNowClick);
    this.stravaConnectBtn.addEventListener("click", onStravaConnect);
    this.stravaCancelBtn.addEventListener("click", onStravaCancel);
    this.stravaRetryBtn.addEventListener("click", onStravaRetry);
    this.stravaDisconnectBtn.addEventListener("click", onStravaDisconnect);
    this.disposers.push(() => {
      this.form.removeEventListener("submit", onSubmit);
      this.emailInput.removeEventListener("input", onEmailInput);
      this.passwordInput.removeEventListener("input", onPasswordInput);
      this.nameInput.removeEventListener("input", onNameInput);
      this.magicBtn.removeEventListener("click", onMagicClick);
      this.googleBtn.removeEventListener("click", onGoogleClick);
      this.cancelBtn.removeEventListener("click", onCancelClick);
      this.signOutBtn.removeEventListener("click", onSignOutClick);
      this.syncBtn.removeEventListener("click", onSyncNowClick);
      this.stravaConnectBtn.removeEventListener("click", onStravaConnect);
      this.stravaCancelBtn.removeEventListener("click", onStravaCancel);
      this.stravaRetryBtn.removeEventListener("click", onStravaRetry);
      this.stravaDisconnectBtn.removeEventListener("click", onStravaDisconnect);
    });

    for (const btn of this.modeButtons) {
      const onModeClick = (): void => {
        const mode = btn.dataset.accountMode;
        if (mode === "sign_in" || mode === "sign_up") this.setMode(mode);
      };
      btn.addEventListener("click", onModeClick);
      this.disposers.push(() => btn.removeEventListener("click", onModeClick));
    }

    for (const btn of this.stravaPromptButtons) {
      const onPromptModeClick = (): void => {
        const mode = btn.dataset.stravaPromptMode;
        if (!isStravaPromptMode(mode) || this.stravaPromptMode === mode) return;
        const updated = updatePreferences({ stravaPromptMode: mode });
        this.stravaPromptMode = updated.stravaPromptMode;
        if (this.state?.status === "signed_in") this.render();
      };
      btn.addEventListener("click", onPromptModeClick);
      this.disposers.push(() => btn.removeEventListener("click", onPromptModeClick));
    }

    const unsubscribePrefs = onPreferencesChange((prefs) => {
      if (this.disposed) return;
      if (prefs.stravaPromptMode !== this.stravaPromptMode) {
        this.stravaPromptMode = prefs.stravaPromptMode;
        if (this.state?.status === "signed_in") this.render();
      }
    });
    if (typeof unsubscribePrefs === "function") this.disposers.push(unsubscribePrefs);

    this.bridge = localAuthBridge();
    if (this.bridge) {
      try {
        const unsubscribe = this.bridge.onChange((state) => this.handleStateChange(state));
        if (typeof unsubscribe === "function") this.disposers.push(unsubscribe);
      } catch {
        // A broken subscription leaves the one-shot getState refresh below.
      }
      this.refreshState();
    }
    this.syncBridge = localSyncBridge();
    if (this.syncBridge) {
      try {
        const unsubscribe = this.syncBridge.onChange((status) => this.handleSyncStatus(status));
        if (typeof unsubscribe === "function") this.disposers.push(unsubscribe);
      } catch {
        // A broken subscription leaves the one-shot getStatus refresh below.
      }
      this.refreshSyncStatus();
    }
    this.stravaBridge = localStravaBridge();
    if (this.stravaBridge) {
      try {
        const unsubscribe = this.stravaBridge.onChange((state) => this.handleStravaState(state));
        if (typeof unsubscribe === "function") this.disposers.push(unsubscribe);
      } catch {
        // A broken subscription leaves the one-shot getState refresh below.
      }
      this.refreshStravaState();
    }
    this.render();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  // Re-read state when the Account tab is shown again (cheap; keeps the view
  // correct even if a state broadcast was missed while the screen was hidden).
  onShow(): void {
    if (this.disposed || this.busy !== null) return;
    if (this.bridge && this.state?.status !== "signed_in") this.refreshState();
    if (this.syncBridge && this.state?.status === "signed_in") this.refreshSyncStatus();
    if (this.stravaBridge && this.state?.status === "signed_in") this.refreshStravaState(true);
  }

  // ---- Sync status -----------------------------------------------------------

  private refreshSyncStatus(): void {
    const bridge = this.syncBridge;
    if (!bridge || this.disposed) return;
    try {
      void Promise.resolve(bridge.getStatus())
        .then((status) => {
          if (!this.disposed) this.handleSyncStatus(status);
        })
        .catch(() => {
          // Sync status is non-fatal; keep whatever the last broadcast said.
        });
    } catch {
      // Ignore a throwing bridge; the panel stays usable.
    }
  }

  private handleSyncStatus(status: SyncStatus): void {
    if (this.disposed || !status || typeof status !== "object") return;
    this.syncStatus = status;
    // Only the signed-in panel shows sync; avoid re-rendering the auth form
    // unnecessarily while signed out/unavailable.
    if (this.state?.status === "signed_in") this.render();
  }

  // ---- Strava status/actions ------------------------------------------------

  private refreshStravaState(refreshCloud = false): void {
    const bridge = this.stravaBridge;
    if (!bridge || this.disposed) return;
    try {
      const pending = refreshCloud ? bridge.refresh() : bridge.getState();
      void Promise.resolve(pending)
        .then((state) => {
          if (!this.disposed) this.handleStravaState(state);
        })
        .catch(() => {
          // Status refresh is non-fatal; keep the last broadcast state.
        });
    } catch {
      // Ignore a throwing bridge; the card shows the last known state.
    }
  }

  private handleStravaState(state: StravaState): void {
    if (this.disposed || !state || typeof state !== "object") return;
    const wasConnected = this.stravaState?.connected === true;
    this.stravaState = state;
    if (this.state?.status === "signed_in") {
      if (!wasConnected && state.connected) {
        this.stravaInfo = "Strava connected.";
        this.stravaRequestError = null;
      }
      if (state.flowError) this.stravaInfo = null;
      this.render();
    }
  }

  private async runStravaConnect(): Promise<void> {
    const bridge = this.stravaBridge;
    if (!bridge || this.stravaBusy !== null || this.state?.status !== "signed_in") return;
    this.stravaBusy = "connect";
    this.stravaRequestError = null;
    this.stravaInfo = null;
    this.render();
    try {
      const result = await Promise.resolve(bridge.connect());
      if (this.disposed) return;
      if (result && typeof result === "object" && "ok" in result) {
        if (result.ok) {
          this.handleStravaState(result.state);
          this.stravaInfo = result.message ?? "Finish connecting Strava in your browser.";
        } else {
          if (result.state) this.stravaState = result.state;
          this.stravaRequestError = result.error.message;
        }
      } else {
        this.stravaRequestError = "Couldn't connect Strava right now. Try again.";
      }
    } catch {
      if (this.disposed) return;
      this.stravaRequestError = "Couldn't connect Strava right now. Try again.";
    } finally {
      if (!this.disposed) {
        this.stravaBusy = null;
        this.render();
      }
    }
  }

  private async runStravaCancel(): Promise<void> {
    const bridge = this.stravaBridge;
    if (!bridge || this.stravaBusy !== null || this.state?.status !== "signed_in") return;
    this.stravaRequestError = null;
    try {
      const state = await Promise.resolve(bridge.cancelConnect());
      if (this.disposed) return;
      if (state && typeof state === "object" && "status" in state) {
        this.handleStravaState(state);
      }
    } catch {
      // Cancelling is best-effort; the listener also times out on its own.
    }
  }

  private async runStravaDisconnect(): Promise<void> {
    const bridge = this.stravaBridge;
    if (!bridge || this.stravaBusy !== null || this.state?.status !== "signed_in") return;
    this.stravaBusy = "disconnect";
    this.stravaRequestError = null;
    this.stravaInfo = null;
    this.render();
    try {
      const result = await Promise.resolve(bridge.disconnect());
      if (this.disposed) return;
      if (result && typeof result === "object" && "ok" in result) {
        if (result.ok) {
          this.handleStravaState(result.state);
          this.stravaInfo = result.message ?? "Strava disconnected.";
        } else {
          if (result.state) this.stravaState = result.state;
          this.stravaRequestError = result.error.message;
        }
      } else {
        this.stravaRequestError = "Couldn't disconnect Strava right now. Try again.";
      }
    } catch {
      if (this.disposed) return;
      this.stravaRequestError = "Couldn't disconnect Strava right now. Try again.";
    } finally {
      if (!this.disposed) {
        this.stravaBusy = null;
        this.render();
      }
    }
  }

  private async runStravaRetry(): Promise<void> {
    const bridge = this.stravaBridge;
    if (!bridge || this.stravaBusy !== null || this.state?.status !== "signed_in") return;
    this.stravaBusy = "retry";
    this.stravaRequestError = null;
    this.stravaInfo = null;
    this.render();
    try {
      const result = await Promise.resolve(bridge.retry());
      if (this.disposed) return;
      if (result && typeof result === "object" && "ok" in result) {
        if (result.ok) {
          this.handleStravaState(result.state);
          this.stravaInfo = result.message ?? "Retrying Strava uploads.";
        } else {
          if (result.state) this.stravaState = result.state;
          this.stravaRequestError = result.error.message;
        }
      } else {
        this.stravaRequestError = "Couldn't retry Strava uploads right now. Try again.";
      }
    } catch {
      if (this.disposed) return;
      this.stravaRequestError = "Couldn't retry Strava uploads right now. Try again.";
    } finally {
      if (!this.disposed) {
        this.stravaBusy = null;
        this.render();
      }
    }
  }

  // Manual "Sync now" from the signed-in Account panel. Never throws.
  private async runSyncNow(): Promise<void> {
    const bridge = this.syncBridge;
    if (!bridge || this.syncBusy || this.state?.status !== "signed_in") return;
    this.syncBusy = true;
    this.syncError = null;
    this.render();
    try {
      const status = await Promise.resolve(bridge.syncNow());
      if (this.disposed) return;
      if (status && typeof status === "object") this.syncStatus = status;
    } catch {
      if (this.disposed) return;
      this.syncError = "Couldn't sync right now. Try again.";
    } finally {
      if (!this.disposed) {
        this.syncBusy = false;
        this.render();
      }
    }
  }

  // ---- State -----------------------------------------------------------------

  private refreshState(): void {
    const bridge = this.bridge;
    if (!bridge || this.disposed) return;
    let pendingResult: Promise<AuthState>;
    try {
      pendingResult = Promise.resolve(bridge.getState());
    } catch {
      this.bridgeFailed = true;
      this.render();
      return;
    }
    void pendingResult
      .then((state) => {
        if (this.disposed) return;
        this.bridgeFailed = false;
        this.handleStateChange(state);
      })
      .catch(() => {
        if (this.disposed) return;
        this.bridgeFailed = true;
        this.render();
      });
  }

  private handleStateChange(state: AuthState): void {
    if (this.disposed || !state || typeof state !== "object") return;
    const previousStatus = this.state?.status ?? null;
    this.state = state;
    if (state.status === "signed_in") {
      this.formError = null;
      this.infoMessage = null;
      this.fieldErrors = { ...EMPTY_ACCOUNT_ERRORS };
      this.passwordInput.value = "";
      this.busy = null;
      if (previousStatus !== "signed_in") {
        this.stravaState = null;
        this.stravaRequestError = null;
        this.stravaInfo = null;
        this.stravaBusy = null;
        this.refreshStravaState();
      }
    } else if (state.status === "signed_out" && previousStatus === "signed_in") {
      this.formError = null;
    }
    if (state.status !== "signed_in") {
      this.syncError = null;
      this.syncBusy = false;
      this.stravaState = null;
      this.stravaRequestError = null;
      this.stravaInfo = null;
      this.stravaBusy = null;
    }
    this.render();
  }

  private render(): void {
    const state = this.state;
    let panel: AccountPanel;
    let unavailableCopy = UNAVAILABLE_NOT_CONFIGURED;
    if (!this.bridge) {
      panel = "unavailable";
      unavailableCopy = UNAVAILABLE_NO_BRIDGE;
    } else if (this.bridgeFailed) {
      panel = "unavailable";
      unavailableCopy = UNAVAILABLE_BRIDGE_FAILED;
    } else if (!state) {
      panel = "loading";
    } else if (state.status === "unavailable") {
      panel = "unavailable";
      unavailableCopy = UNAVAILABLE_NOT_CONFIGURED;
    } else if (state.status === "signed_out") {
      panel = "signed_out";
    } else {
      panel = "signed_in";
    }

    this.el.dataset.accountState = panel;
    for (const key of Object.keys(this.panels) as AccountPanel[]) {
      this.panels[key].hidden = key !== panel;
    }
    if (panel === "unavailable") {
      this.unavailableCopyEl.textContent = unavailableCopy;
      return;
    }
    if (panel !== "signed_out") {
      // Hidden-panel state stays tidy: banners belong to the signed-out form.
      this.errorEl.hidden = true;
      this.infoEl.hidden = true;
      this.pendingEl.hidden = true;
      this.form.setAttribute("aria-busy", "false");
    }
    if (panel === "signed_out" && state) this.renderSignedOut(state);
    if (panel === "signed_in" && state) this.renderSignedIn(state);
  }

  private renderSignedOut(state: AuthState): void {
    const pending = state.pending;
    const creating = this.mode === "sign_up";
    const locked = this.busy !== null || pending !== null;

    this.formTitleEl.textContent = creating ? "Create your CafeRide account" : "Sign in to CafeRide";
    this.formCopyEl.textContent = creating
      ? "Pick an email and password. Your rider profile is created automatically."
      : "Use your email and password, a one-time email link, or Google.";

    for (const btn of this.modeButtons) {
      const active = btn.dataset.accountMode === this.mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
      btn.disabled = locked;
    }

    this.nameField.hidden = !creating;
    this.passwordInput.autocomplete = creating ? "new-password" : "current-password";
    this.passwordHintEl.hidden = !creating;
    this.passwordHintEl.textContent = creating
      ? "At least 8 characters with upper and lower case letters and a digit."
      : "";

    this.emailInput.disabled = locked;
    this.nameInput.disabled = locked;
    this.passwordInput.disabled = locked;
    this.form.setAttribute("aria-busy", String(this.busy !== null));

    this.submitBtn.disabled = locked || !state.providers.password;
    this.submitBtn.textContent =
      this.busy === "sign_in"
        ? "Signing in…"
        : this.busy === "sign_up"
          ? "Creating account…"
          : creating
            ? "Create account"
            : "Sign in";

    this.magicBtn.disabled = locked || !state.providers.magicLink;
    this.magicBtn.textContent = this.busy === "magic_link" ? "Sending link…" : "Email me a magic link";

    this.googleBtn.disabled = locked || !state.providers.google;
    this.googleBtn.textContent = this.busy === "google" ? "Opening Google…" : "Continue with Google";
    if (state.providers.google) {
      this.googleBtn.removeAttribute("title");
      this.googleHintEl.textContent = "Opens Google in your browser to finish signing in.";
    } else {
      this.googleBtn.title = "Google sign-in isn't configured on this server.";
      this.googleHintEl.textContent = "Google sign-in isn't configured on this server.";
    }

    this.pendingEl.hidden = pending === null;
    if (pending) {
      this.pendingTitleEl.textContent =
        pending.kind === "magic_link"
          ? "Check your email for a sign-in link"
          : "Finish signing in with Google";
      this.pendingCopyEl.textContent =
        pending.kind === "magic_link"
          ? "Open the link in your email to finish signing in. Keep this window open — we'll sign you in automatically."
          : "Complete sign-in in your browser. This window will update automatically once you're back.";
    }
    this.cancelBtn.disabled = this.busy !== null;

    this.errorEl.hidden = (this.formError ?? state.flowError?.message ?? null) === null;
    this.errorEl.textContent = this.formError ?? state.flowError?.message ?? "";
    this.infoEl.hidden = this.infoMessage === null;
    this.infoEl.textContent = this.infoMessage ?? "";

    this.applyFieldError(this.emailInput, this.emailErrorEl, this.fieldErrors.email);
    this.applyFieldError(
      this.nameInput,
      this.nameErrorEl,
      creating ? this.fieldErrors.displayName : null,
    );
    this.applyFieldError(this.passwordInput, this.passwordErrorEl, this.fieldErrors.password);
  }

  private renderSignedIn(state: AuthState): void {
    const displayName = accountDisplayName(state);
    const handle = accountHandle(state);
    const email = accountEmail(state);
    this.avatarEl.textContent = accountInitials(displayName);
    this.nameEl.textContent = displayName;
    this.handleEl.hidden = handle === null;
    this.handleEl.textContent = handle ?? "";
    this.emailEl.textContent = email ?? "Not provided";
    this.profileStatusEl.textContent = state.profileError
      ? "Unavailable right now — you're still signed in"
      : "Loaded from the cloud";
    const visibility = state.profile?.visibility;
    this.visibilityEl.textContent =
      visibility === "private"
        ? "Private · only you"
        : visibility === "public"
          ? "Public · any signed-in rider"
          : visibility === "friends"
            ? "Friends · accepted friends"
            : "—";
    this.profileErrorEl.hidden = state.profileError === null;
    this.profileErrorEl.textContent = state.profileError ?? "";
    this.signOutBtn.disabled = this.busy !== null;
    this.signOutBtn.textContent = this.busy === "sign_out" ? "Signing out…" : "Sign out";
    this.signOutErrorEl.hidden = this.formError === null;
    this.signOutErrorEl.textContent = this.formError ?? "";
    this.renderSignedInSync();
    this.renderSignedInStrava(state);
  }

  private renderSignedInStrava(state: AuthState): void {
    const model = stravaAccountModel({
      state: this.stravaState,
      hasBridge: this.stravaBridge !== null,
      authStatus: state.status,
      requestBusy: this.stravaBusy,
      nowMs: Date.now(),
      promptMode: this.stravaPromptMode,
    });
    this.stravaChipEl.dataset.stravaTone = model.tone;
    this.stravaHeadlineEl.textContent = model.headline;
    this.stravaDetailEl.textContent = model.detail;
    this.stravaStatusNoteEl.hidden = model.statusNote === null;
    this.stravaStatusNoteEl.textContent = model.statusNote ?? "";
    this.stravaDetailsEl.hidden = model.uploadSummary.length === 0;
    this.stravaUploadsEl.textContent = model.uploadSummary || "—";
    this.stravaActionsEl.hidden =
      !model.showConnect &&
      !model.showCancel &&
      !model.showRetryUploads &&
      !model.showDisconnect;
    this.stravaConnectBtn.hidden = !model.showConnect;
    this.stravaConnectBtn.disabled = model.connectDisabled;
    this.stravaConnectBtn.textContent = model.connectBusy ? "Opening browser…" : model.connectLabel;
    this.stravaConnectBtn.setAttribute("aria-busy", String(model.connectBusy));
    this.stravaCancelBtn.hidden = !model.showCancel;
    this.stravaCancelBtn.disabled = model.cancelDisabled;
    this.stravaRetryBtn.hidden = !model.showRetryUploads;
    this.stravaRetryBtn.disabled = model.retryDisabled;
    this.stravaRetryBtn.textContent = model.retryBusy ? "Retrying…" : "Retry uploads";
    this.stravaRetryBtn.setAttribute("aria-busy", String(model.retryBusy));
    this.stravaDisconnectBtn.hidden = !model.showDisconnect;
    this.stravaDisconnectBtn.disabled = model.disconnectDisabled;
    this.stravaDisconnectBtn.textContent = model.disconnectBusy
      ? "Disconnecting…"
      : "Disconnect";
    this.stravaDisconnectBtn.setAttribute("aria-busy", String(model.disconnectBusy));
    for (const btn of this.stravaPromptButtons) {
      const active = btn.dataset.stravaPromptMode === model.promptMode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
      btn.disabled = model.promptModeDisabled;
      if (model.promptModeDisabled) btn.title = model.promptHint;
      else btn.removeAttribute("title");
    }
    this.stravaPromptHintEl.textContent = model.promptHint;

    const errorMessage =
      this.stravaRequestError ?? this.stravaState?.flowError?.message ?? "";
    this.stravaErrorEl.hidden = errorMessage.length === 0;
    this.stravaErrorEl.textContent = errorMessage;
    this.stravaInfoEl.hidden = this.stravaInfo === null;
    this.stravaInfoEl.textContent = this.stravaInfo ?? "";
  }

  private renderSignedInSync(): void {
    if (!this.syncBridge) {
      this.syncStatusEl.textContent = "Unavailable in this build";
      this.syncRowEl.hidden = true;
      this.syncErrorEl.hidden = true;
      this.syncErrorEl.textContent = "";
      return;
    }
    const model = accountSyncModel({
      status: this.syncStatus,
      requestBusy: this.syncBusy,
      requestError: this.syncError,
      nowMs: Date.now(),
    });
    this.syncStatusEl.textContent = model.headline;
    this.syncRowEl.hidden = false;
    this.syncDetailEl.hidden = model.detail.length === 0;
    this.syncDetailEl.textContent = model.detail;
    this.syncBtn.hidden = false;
    this.syncBtn.disabled = model.actionDisabled || this.busy !== null;
    this.syncBtn.textContent = model.actionLabel;
    this.syncBtn.setAttribute("aria-busy", String(model.busy));
    this.syncErrorEl.hidden = this.syncError === null;
    this.syncErrorEl.textContent = this.syncError ?? "";
  }

  private applyFieldError(
    input: HTMLInputElement,
    errorEl: HTMLElement,
    message: string | null,
  ): void {
    errorEl.hidden = message === null;
    errorEl.textContent = message ?? "";
    if (message === null) input.removeAttribute("aria-invalid");
    else input.setAttribute("aria-invalid", "true");
  }

  private locked(): boolean {
    return this.busy !== null || (this.state?.pending ?? null) !== null;
  }

  private setMode(mode: AccountMode): void {
    if (this.mode === mode || this.locked()) return;
    this.mode = mode;
    this.fieldErrors = { ...EMPTY_ACCOUNT_ERRORS };
    this.formError = null;
    this.infoMessage = null;
    this.render();
  }

  private onFieldInput(field: keyof AccountFieldErrors): void {
    if (this.fieldErrors[field] !== null) {
      this.fieldErrors = { ...this.fieldErrors, [field]: null };
    }
    if (this.formError !== null) this.formError = null;
    if (this.infoMessage !== null) this.infoMessage = null;
    this.render();
  }

  // Routes a server error to the matching inline field or the alert banner.
  // Returns the field to focus once the busy state has unlocked the inputs.
  private routeError(error: AuthError): "email" | "password" | null {
    if (error.code === "invalid_email") {
      this.fieldErrors = { ...this.fieldErrors, email: error.message };
      return "email";
    }
    if (error.code === "weak_password") {
      this.fieldErrors = { ...this.fieldErrors, password: error.message };
      return "password";
    }
    this.formError = error.message;
    return null;
  }

  // ---- Actions ---------------------------------------------------------------

  private async submitPassword(): Promise<void> {
    const bridge = this.bridge;
    const state = this.state;
    if (!bridge || !state || state.status !== "signed_out" || this.locked()) return;
    this.formError = null;
    this.infoMessage = null;
    const validation = validateAccountForm({
      mode: this.mode,
      email: this.emailInput.value,
      password: this.passwordInput.value,
      displayName: this.nameInput.value,
    });
    this.fieldErrors = validation.errors;
    if (!validation.ok) {
      this.render();
      if (validation.errors.email) this.emailInput.focus();
      else if (validation.errors.displayName) this.nameInput.focus();
      else if (validation.errors.password) this.passwordInput.focus();
      return;
    }
    const mode = this.mode;
    let focusField: "email" | "password" | null = null;
    this.busy = mode === "sign_in" ? "sign_in" : "sign_up";
    this.render();
    try {
      const result =
        mode === "sign_in"
          ? await bridge.signInWithPassword({
              email: validation.normalized.email,
              password: validation.normalized.password,
            })
          : await bridge.signUp({
              email: validation.normalized.email,
              password: validation.normalized.password,
              displayName: validation.normalized.displayName,
            });
      if (this.disposed) return;
      if (result.ok) {
        this.state = result.state;
        this.formError = null;
        this.fieldErrors = { ...EMPTY_ACCOUNT_ERRORS };
        this.infoMessage = result.message ?? null;
        // Never keep a typed password around after a successful auth call
        // (covers both immediate sign-in and the confirmation-required case).
        this.passwordInput.value = "";
      } else {
        focusField = this.routeError(result.error);
      }
    } catch {
      this.formError = "Something went wrong signing in. Try again.";
    } finally {
      this.busy = null;
      if (!this.disposed) {
        this.render();
        if (focusField === "email") this.emailInput.focus();
        else if (focusField === "password") this.passwordInput.focus();
      }
    }
  }

  private async submitMagicLink(): Promise<void> {
    const bridge = this.bridge;
    const state = this.state;
    if (
      !bridge ||
      !state ||
      state.status !== "signed_out" ||
      this.locked() ||
      !state.providers.magicLink
    ) {
      return;
    }
    this.formError = null;
    this.infoMessage = null;
    const validation = validateMagicLinkEmail(this.emailInput.value);
    this.fieldErrors = { ...this.fieldErrors, email: validation.error };
    if (!validation.ok) {
      this.render();
      this.emailInput.focus();
      return;
    }
    let focusField: "email" | "password" | null = null;
    this.busy = "magic_link";
    this.render();
    try {
      const result = await bridge.signInWithMagicLink({ email: validation.email });
      if (this.disposed) return;
      if (result.ok) {
        this.state = result.state;
        this.infoMessage = result.message ?? "Check your email for a sign-in link.";
      } else {
        focusField = this.routeError(result.error);
      }
    } catch {
      this.formError = "Couldn't send the sign-in link. Try again.";
    } finally {
      this.busy = null;
      if (!this.disposed) {
        this.render();
        if (focusField === "email") this.emailInput.focus();
        else if (focusField === "password") this.passwordInput.focus();
      }
    }
  }

  private async submitGoogle(): Promise<void> {
    const bridge = this.bridge;
    const state = this.state;
    if (
      !bridge ||
      !state ||
      state.status !== "signed_out" ||
      this.locked() ||
      !state.providers.google
    ) {
      return;
    }
    this.formError = null;
    this.infoMessage = null;
    this.fieldErrors = { ...EMPTY_ACCOUNT_ERRORS };
    this.busy = "google";
    this.render();
    try {
      const result = await bridge.signInWithGoogle();
      if (this.disposed) return;
      if (result.ok) {
        this.state = result.state;
        this.infoMessage = result.message ?? null;
      } else {
        this.formError = result.error.message;
      }
    } catch {
      this.formError = "Couldn't open your browser to finish signing in.";
    } finally {
      this.busy = null;
      if (!this.disposed) this.render();
    }
  }

  private async cancelPending(): Promise<void> {
    const bridge = this.bridge;
    if (!bridge || this.busy !== null) return;
    this.busy = null;
    this.formError = null;
    try {
      await bridge.cancelPending();
      // The returned state (and the main-process broadcast) clears pending.
      if (this.disposed) return;
      if (this.state) {
        this.state = { ...this.state, pending: null, flowError: null };
      }
    } catch {
      // Cancelling is best-effort; the listener also times out on its own.
    }
    if (!this.disposed) this.render();
  }

  private async signOut(): Promise<void> {
    const bridge = this.bridge;
    if (!bridge || this.busy !== null || this.state?.status !== "signed_in") return;
    this.formError = null;
    this.busy = "sign_out";
    this.render();
    try {
      const result = await bridge.signOut();
      if (this.disposed) return;
      if (result.ok) {
        this.state = result.state;
        this.formError = null;
        this.infoMessage = result.message ?? "Signed out. Your rides, gear and rider details are still saved on this device.";
        this.fieldErrors = { ...EMPTY_ACCOUNT_ERRORS };
        this.mode = "sign_in";
      } else {
        this.formError = result.error.message;
      }
    } catch {
      this.formError = "Couldn't sign out. Try again.";
    } finally {
      this.busy = null;
      if (!this.disposed) this.render();
    }
  }
}
