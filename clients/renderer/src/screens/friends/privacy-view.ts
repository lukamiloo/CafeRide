// Privacy & sharing view: default profile/activity visibility, leaderboard
// opt-out and the blocked-riders list with Unblock. Settings persist through
// the existing preferences store + Step 7 profile bridge/SQLite cache and sync
// to the account's cloud `profiles` row; when signed in a change also runs a
// sync pass so the server immediately enforces the new privacy/opt-out rules.
// Works locally (honest device-only copy) when signed out or without a bridge.
import type {
  AuthState,
  CaferideAuthBridge,
} from "../../../../desktop/electron/auth-contract";
import type { ProfileVisibility } from "../../../../desktop/electron/profile-contract";
import type {
  BlockedUser,
  CaferideSocialBridge,
  SocialActionResult,
  SocialSnapshot,
} from "../../../../desktop/electron/social-contract";
import type { CaferideSyncBridge } from "../../../../desktop/electron/sync-contract";
import { localAuthBridge } from "../../app/auth-bridge";
import { localProfileBridge } from "../../app/profile-bridge";
import {
  loadPreferences,
  onPreferencesChange,
  updatePreferences,
  type UserPreferences,
} from "../../app/preferences";
import { localSocialBridge } from "../../app/social-bridge";
import { localSyncBridge } from "../../app/sync-bridge";
import { ProfileSyncStrip } from "../bike-locker/profile-sync-strip";
import {
  VISIBILITY_OPTIONS,
  friendHandle,
  friendInitials,
  privacyVisibilityLabel,
  socialErrorMessage,
  visibilityDescription,
} from "./model";

type PrivacyBusy = { kind: "visibility" | "optout" } | { kind: "unblock"; userId: string } | null;

function make(tag: string, className: string | null, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function visibilityButtonsHtml(): string {
  return VISIBILITY_OPTIONS.map(
    (option) => `
      <button type="button" data-privacy-visibility="${option.id}" aria-pressed="false">${option.label}</button>`,
  ).join("");
}

export class PrivacyView {
  readonly el: HTMLElement;

  private readonly authBridge: CaferideAuthBridge | null;
  private readonly profileBridge = localProfileBridge();
  private readonly syncBridge: CaferideSyncBridge | null;
  private readonly socialBridge: CaferideSocialBridge | null;
  private readonly strip: ProfileSyncStrip;
  private readonly visibilityButtons: HTMLButtonElement[];
  private readonly visibilityDescEl: HTMLElement;
  private readonly leaderboardInput: HTMLInputElement;
  private readonly errorEl: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly authNoteEl: HTMLElement;
  private readonly handleRowEl: HTMLElement;
  private readonly handleEl: HTMLElement;
  private readonly blockedNoteEl: HTMLElement;
  private readonly blockedListEl: HTMLUListElement;
  private readonly accountBtn: HTMLButtonElement;

  private prefs: UserPreferences = loadPreferences();
  private authState: AuthState | null = null;
  private signedInUserId: string | null = null;
  private snapshot: SocialSnapshot | null = null;
  private busy: PrivacyBusy = null;
  private error: string | null = null;
  private status: string | null = null;
  private socialError: string | null = null;
  private socialLoading = false;
  private socialDisabled = false;
  private sessionToken = 0;
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "friends-view privacy-view";
    this.el.innerHTML = `
      <div class="profile-sync-slot" data-privacy-sync-slot></div>
      <div class="locker-card privacy-card">
        <header class="locker-card-head">
          <h2>Privacy &amp; sharing</h2>
          <p>Your profile and rides are shared only as you allow. These settings save automatically with your rider profile and sync to your account when you're signed in.</p>
        </header>

        <p class="error-banner friends-banner" data-privacy-error role="alert" hidden></p>
        <p class="friends-feedback" data-privacy-status role="status" aria-live="polite"></p>

        <div class="locker-row privacy-row">
          <div class="locker-row-label">
            <span id="privacy-visibility-label" class="locker-row-title">Default visibility</span>
            <span>Who can see your profile and new rides by default</span>
          </div>
          <div class="locker-seg" id="privacy-visibility" role="group"
            aria-labelledby="privacy-visibility-label" data-privacy-visibility-group>
            ${visibilityButtonsHtml()}
          </div>
        </div>
        <p class="privacy-description" data-privacy-visibility-desc></p>

        <div class="locker-row privacy-row">
          <div class="locker-row-label">
            <label for="privacy-leaderboard">Appear on friends leaderboards</label>
            <span>Turn off to hide yourself from every friends leaderboard (yours and theirs)</span>
          </div>
          <label class="switch rider-switch">
            <input id="privacy-leaderboard" type="checkbox" />
            <span class="switch-track" aria-hidden="true"></span>
          </label>
        </div>

        <div class="locker-row privacy-row" data-privacy-handle-row hidden>
          <div class="locker-row-label">
            <span class="locker-row-title">Your rider handle</span>
            <span>Share this with friends so they can send you a request</span>
          </div>
          <span class="rider-handle" data-privacy-handle>—</span>
        </div>

        <p class="privacy-note" data-privacy-note>Changes save automatically. Visibility and leaderboard rules are enforced server-side for friends and leaderboards.</p>
        <p class="privacy-note" data-privacy-auth-note>Saved on this device. Sign in to sync privacy settings and manage blocked riders.</p>
        <div class="privacy-actions">
          <button class="locker-btn" type="button" data-screen="bike-locker" data-privacy-open-account>Open Bike Locker</button>
        </div>
      </div>

      <div class="locker-card privacy-blocked" data-privacy-blocked>
        <header class="locker-card-head">
          <h2>Blocked riders</h2>
          <p>Blocking hides your profile and rides both ways and removes any friendship. You can block a friend from the Friends list and unblock here.</p>
        </header>
        <p class="friends-empty" data-privacy-blocked-note></p>
        <ul class="friends-list privacy-blocked-list" data-privacy-blocked-list></ul>
      </div>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.visibilityButtons = [
      ...this.el.querySelectorAll<HTMLButtonElement>("[data-privacy-visibility]"),
    ];
    this.visibilityDescEl = q("[data-privacy-visibility-desc]");
    this.leaderboardInput = q<HTMLInputElement>("#privacy-leaderboard");
    this.errorEl = q("[data-privacy-error]");
    this.statusEl = q("[data-privacy-status]");
    this.authNoteEl = q("[data-privacy-auth-note]");
    this.handleRowEl = q("[data-privacy-handle-row]");
    this.handleEl = q("[data-privacy-handle]");
    this.blockedNoteEl = q("[data-privacy-blocked-note]");
    this.blockedListEl = q<HTMLUListElement>("[data-privacy-blocked-list]");
    this.accountBtn = q<HTMLButtonElement>("[data-privacy-open-account]");

    this.strip = new ProfileSyncStrip(() => {
      if (!this.disposed) this.onShow();
    });
    q("[data-privacy-sync-slot]").appendChild(this.strip.el);

    const onClick = (ev: MouseEvent): void => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>("button");
      if (!target || target.disabled) return;
      const visibility = target.dataset.privacyVisibility;
      if (
        visibility === "friends" ||
        visibility === "private" ||
        visibility === "public"
      ) {
        this.changeVisibility(visibility);
        return;
      }
      const userId = target.dataset.privacyUnblock;
      if (userId) void this.unblock(userId);
    };
    const onLeaderboardChange = (): void => {
      const optOut = !this.leaderboardInput.checked;
      if (optOut === this.prefs.leaderboardOptOut) return;
      void this.applyPrivacyChange({ leaderboardOptOut: optOut });
    };
    this.el.addEventListener("click", onClick);
    this.leaderboardInput.addEventListener("change", onLeaderboardChange);
    this.disposers.push(() => {
      this.el.removeEventListener("click", onClick);
      this.leaderboardInput.removeEventListener("change", onLeaderboardChange);
    });

    this.disposers.push(
      onPreferencesChange((prefs) => {
        this.prefs = prefs;
        if (!this.disposed) this.render();
      }),
    );

    this.authBridge = localAuthBridge();
    this.syncBridge = localSyncBridge();
    this.socialBridge = localSocialBridge();

    this.subscribeAuth();
    this.subscribeSocial();
    this.render();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sessionToken += 1;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.strip.dispose();
  }

  onShow(): void {
    if (this.disposed) return;
    this.strip.onShow();
    this.prefs = loadPreferences();
    if (this.authState?.status === "signed_in") void this.loadSocial(true);
    this.render();
  }

  private subscribeAuth(): void {
    const bridge = this.authBridge;
    if (!bridge) return;
    try {
      const off = bridge.onChange((state) => {
        if (!this.disposed) this.handleAuthState(state);
      });
      if (typeof off === "function") this.disposers.push(off);
    } catch {
      // Fall back to the one-shot read below.
    }
    try {
      void Promise.resolve(bridge.getState())
        .then((state) => {
          if (!this.disposed) this.handleAuthState(state);
        })
        .catch(() => {
          // Keep the signed-out local copy.
        });
    } catch {
      // Keep the signed-out local copy.
    }
  }

  private subscribeSocial(): void {
    const bridge = this.socialBridge;
    if (!bridge) return;
    try {
      const off = bridge.onChange((event) => {
        if (this.disposed) return;
        if (event.state && event.state.signedIn) {
          this.snapshot = event.state;
          this.socialError = null;
          this.socialLoading = false;
          this.render();
        }
      });
      if (typeof off === "function") this.disposers.push(off);
    } catch {
      // Ignore a malformed bridge subscription.
    }
  }

  private handleAuthState(state: AuthState | null): void {
    if (this.disposed || !state || typeof state !== "object") return;
    this.authState = state;
    const signedIn = state.status === "signed_in";
    const userId = signedIn ? (state.user?.id ?? null) : null;
    if (signedIn && userId !== this.signedInUserId) {
      this.sessionToken += 1;
      this.signedInUserId = userId;
      this.snapshot = null;
      this.socialError = null;
      this.busy = null;
      this.error = null;
      this.status = null;
      void this.loadSocial(false);
    } else if (!signedIn) {
      if (this.signedInUserId !== null) {
        this.sessionToken += 1;
        this.signedInUserId = null;
        this.snapshot = null;
        this.busy = null;
        this.error = null;
        this.status = null;
      }
    }
    const rawHandle =
      state.profile?.handle ?? state.user?.handle ?? null;
    const handle = typeof rawHandle === "string" ? rawHandle.replace(/^@+/, "").trim() : "";
    this.handleRowEl.hidden = !signedIn || handle.length === 0;
    this.handleEl.textContent = handle.length > 0 ? `@${handle}` : "—";
    this.accountBtn.hidden = signedIn;
    if (state.status === "unavailable" || !state.configured) {
      this.authNoteEl.textContent =
        "Cloud accounts aren't configured in this build. Privacy settings still save on this device.";
    } else if (signedIn) {
      this.authNoteEl.textContent =
        "Saved with your rider profile and synced to your account. Changes are enforced for friends and leaderboards immediately after sync.";
    } else {
      this.authNoteEl.textContent =
        "Saved on this device. Sign in to sync privacy settings and manage blocked riders.";
    }
    this.render();
  }

  private async loadSocial(refresh: boolean): Promise<void> {
    const bridge = this.socialBridge;
    if (!bridge || this.authState?.status !== "signed_in") return;
    const token = this.sessionToken;
    this.socialLoading = true;
    this.socialError = null;
    this.render();
    try {
      const result = refresh
        ? await Promise.resolve(bridge.refresh())
        : await Promise.resolve(bridge.getState());
      if (this.disposed || token !== this.sessionToken) return;
      if (result.ok && !result.state.configured) {
        this.socialDisabled = true;
        this.snapshot = null;
        this.socialError = null;
      } else if (result.ok && result.state.signedIn) {
        this.socialDisabled = false;
        this.snapshot = result.state;
      } else if (result.ok) {
        this.socialDisabled = false;
      } else if (result.error.code === "disabled") {
        this.socialDisabled = true;
        this.snapshot = null;
        this.socialError = null;
      } else if (!result.ok) {
        if (result.error.code === "not_signed_in") this.snapshot = null;
        else this.socialError = socialErrorMessage(result.error, "Couldn't load blocked riders.");
      }
    } catch {
      if (this.disposed || token !== this.sessionToken) return;
      this.socialError = "Couldn't load blocked riders right now.";
    }
    if (this.disposed || token !== this.sessionToken) return;
    this.socialLoading = false;
    this.render();
  }

  private async applyPrivacyChange(patch: {
    visibility?: ProfileVisibility;
    leaderboardOptOut?: boolean;
  }): Promise<void> {
    if (this.busy !== null) return;
    const signedIn = this.authState?.status === "signed_in";
    const token = this.sessionToken;
    this.prefs = updatePreferences(patch);
    this.error = null;
    this.status = "Saving…";
    this.busy = patch.visibility !== undefined ? { kind: "visibility" } : { kind: "optout" };
    this.render();

    let saveFailed = false;
    if (this.profileBridge) {
      try {
        const result = await Promise.resolve(this.profileBridge.save(patch));
        if (!result.ok) {
          saveFailed = true;
          this.error = result.error.message;
        }
      } catch {
        saveFailed = true;
        this.error = "Couldn't save privacy settings right now. Try again.";
      }
    }
    if (this.disposed || token !== this.sessionToken) return;

    if (!saveFailed) {
      if (signedIn && this.syncBridge) {
        this.status = "Syncing with your account…";
        this.render();
        try {
          const syncStatus = await Promise.resolve(this.syncBridge.syncNow());
          if (this.disposed || token !== this.sessionToken) return;
          this.status =
            syncStatus && syncStatus.state === "synced"
              ? "Saved and synced with your account."
              : "Saved on this device · profile sync will retry.";
        } catch {
          if (this.disposed || token !== this.sessionToken) return;
          this.status = "Saved on this device · profile sync will retry.";
        }
      } else if (signedIn) {
        this.status = "Saved on this device.";
      } else {
        this.status = "Saved on this device · syncs when you sign in.";
      }
    } else {
      this.status = null;
    }
    this.busy = null;
    this.render();
  }

  private changeVisibility(visibility: ProfileVisibility): void {
    if (this.busy !== null || visibility === this.prefs.visibility) return;
    void this.applyPrivacyChange({ visibility });
  }

  private async unblock(userId: string): Promise<void> {
    const bridge = this.socialBridge;
    if (!bridge || this.busy !== null) return;
    const blocked = this.snapshot?.blocked.find((user) => user.userId === userId);
    const token = this.sessionToken;
    this.error = null;
    this.status = null;
    this.busy = { kind: "unblock", userId };
    this.render();
    let result: SocialActionResult;
    try {
      result = await Promise.resolve(bridge.unblockUser({ userId }));
    } catch {
      result = {
        ok: false as const,
        error: { code: "unknown" as const, message: "Couldn't unblock that rider right now. Try again." },
      };
    }
    if (this.disposed || token !== this.sessionToken) return;
    this.busy = null;
    if (result.ok) {
      this.snapshot = result.state;
      this.socialError = null;
      this.status = blocked ? `Unblocked ${friendHandle(blocked.handle)}.` : "Rider unblocked.";
    } else {
      this.error = socialErrorMessage(
        result.error,
        "Couldn't unblock that rider right now. Try again.",
      );
    }
    this.render();
  }

  // ---- Rendering -------------------------------------------------------------

  private render(): void {
    if (this.disposed) return;
    const busy = this.busy !== null;
    this.el.setAttribute("aria-busy", String(busy));
    for (const button of this.visibilityButtons) {
      const active = button.dataset.privacyVisibility === this.prefs.visibility;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
      button.disabled = busy;
    }
    this.leaderboardInput.checked = !this.prefs.leaderboardOptOut;
    this.leaderboardInput.disabled = busy;
    this.errorEl.hidden = this.error === null;
    this.errorEl.textContent = this.error ?? "";
    this.statusEl.textContent = this.status ?? "";

    const signedIn = this.authState?.status === "signed_in";
    this.handleRowEl.hidden =
      !signedIn ||
      this.handleEl.textContent === "—" ||
      this.handleEl.textContent.trim().length === 0;
    this.accountBtn.hidden = signedIn;
    this.visibilityDescEl.dataset.visibility = this.prefs.visibility;
    this.visibilityDescEl.textContent = `${privacyVisibilityLabel(this.prefs.visibility)} — ${visibilityDescription(this.prefs.visibility)}`;
    this.renderBlocked(signedIn, busy);
  }

  private renderBlocked(signedIn: boolean, busy: boolean): void {
    this.blockedListEl.replaceChildren();
    if (!signedIn) {
      this.blockedNoteEl.hidden = false;
      this.blockedNoteEl.textContent = "Sign in to see and unblock riders you've blocked.";
      return;
    }
    if (!this.socialBridge) {
      this.blockedNoteEl.hidden = false;
      this.blockedNoteEl.textContent =
        "Blocked riders are available in the desktop app when it's connected to an account server.";
      return;
    }
    if (this.socialDisabled) {
      this.blockedNoteEl.hidden = false;
      this.blockedNoteEl.textContent =
        "Friends and leaderboards are turned off in this build, so there are no blocked riders to show.";
      return;
    }
    if (this.socialLoading && !this.snapshot) {
      this.blockedNoteEl.hidden = false;
      this.blockedNoteEl.textContent = "Loading blocked riders…";
      return;
    }
    if (this.socialError && !this.snapshot) {
      this.blockedNoteEl.hidden = false;
      this.blockedNoteEl.textContent = this.socialError;
      return;
    }
    const blocked: BlockedUser[] = this.snapshot?.blocked ?? [];
    if (blocked.length === 0) {
      this.blockedNoteEl.hidden = false;
      this.blockedNoteEl.textContent =
        "You haven't blocked anyone. Block a friend from the Friends list if needed.";
      return;
    }
    this.blockedNoteEl.hidden = true;
    this.blockedNoteEl.textContent = "";
    for (const user of blocked) {
      const item = make("li", "friend-item") as HTMLLIElement;
      item.dataset.blockedUserId = user.userId;
      const avatar = make("span", "friend-avatar", friendInitials(user.displayName, user.handle));
      avatar.setAttribute("aria-hidden", "true");
      const info = make("div", "friend-info");
      info.appendChild(make("p", "friend-name", user.displayName));
      info.appendChild(make("p", "friend-handle", friendHandle(user.handle)));
      const actions = make("div", "friend-actions");
      const button = document.createElement("button");
      button.type = "button";
      button.className = "locker-btn";
      button.textContent = "Unblock";
      button.dataset.privacyUnblock = user.userId;
      button.setAttribute("aria-label", `Unblock ${friendHandle(user.handle)}`);
      button.disabled = busy;
      actions.appendChild(button);
      item.append(avatar, info, actions);
      this.blockedListEl.appendChild(item);
    }
  }
}
