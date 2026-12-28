// Friends & requests view: add a friend by handle, accept/decline incoming
// requests, cancel outgoing requests, remove friends, block/unblock riders and
// list blocked riders. All cloud work happens in main through the typed
// `window.caferide.social` bridge; cached snapshots are shown immediately and
// refreshed on entry/Refresh/after mutations.
import type {
  AuthState,
  CaferideAuthBridge,
} from "../../../../desktop/electron/auth-contract";
import type {
  BlockedUser,
  CaferideSocialBridge,
  SocialActionResult,
  SocialFriend,
  SocialRequest,
  SocialSnapshot,
} from "../../../../desktop/electron/social-contract";
import { localAuthBridge } from "../../app/auth-bridge";
import { localSocialBridge } from "../../app/social-bridge";
import {
  FRIENDS_SIGNED_OUT_COPY,
  FRIENDS_UNAVAILABLE_DISABLED,
  FRIENDS_UNAVAILABLE_NO_BRIDGE,
  FRIENDS_UNAVAILABLE_NOT_CONFIGURED,
  friendHandle,
  friendInitials,
  friendSinceLabel,
  normalizeFriendHandle,
  socialErrorMessage,
  socialUpdatedLabel,
} from "./model";

type ListState = "loading" | "unavailable" | "signed_out" | "error" | "ready";

const DESKTOP_ICON = `
  <svg viewBox="0 0 28 22" aria-hidden="true">
    <rect x="3" y="2" width="22" height="14" fill="#4fd1c5"/>
    <rect x="4" y="3" width="20" height="12" fill="#101624"/>
    <rect x="6" y="5" width="7" height="1" fill="#4fd1c5"/>
    <rect x="6" y="7" width="12" height="1" fill="#f1e4cf" opacity=".45"/>
    <rect x="6" y="9" width="9" height="1" fill="#f1e4cf" opacity=".3"/>
    <rect x="6" y="11" width="5" height="1" fill="#f6c85f"/>
    <rect x="2" y="16" width="24" height="2" fill="#4fd1c5"/>
    <rect x="1" y="18" width="26" height="1" fill="#101624"/>
    <rect x="11" y="16" width="6" height="1" fill="#101624"/>
  </svg>`;

function make(tag: string, className: string | null, text?: string): HTMLElement {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function makeButton(
  label: string,
  action: string,
  className: string,
  dataset: Record<string, string> = {},
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.dataset.friendsAction = action;
  for (const [key, value] of Object.entries(dataset)) {
    button.dataset[key] = value;
  }
  return button;
}

function makeAvatar(displayName: string, handle: string): HTMLElement {
  const avatar = make("span", "friend-avatar", friendInitials(displayName, handle));
  avatar.setAttribute("aria-hidden", "true");
  return avatar;
}

function makeIdentity(item: { displayName: string; handle: string }): HTMLElement {
  const info = make("div", "friend-info");
  info.appendChild(make("p", "friend-name", item.displayName));
  info.appendChild(make("p", "friend-handle", friendHandle(item.handle)));
  return info;
}

export class FriendsListView {
  readonly el: HTMLElement;

  private readonly bridge: CaferideSocialBridge | null;
  private readonly authBridge: CaferideAuthBridge | null;
  private readonly panels: Record<ListState, HTMLElement>;
  private readonly unavailableCopyEl: HTMLElement;
  private readonly errorMessageEl: HTMLElement;
  private readonly contentEl: HTMLElement;
  private readonly updatedEl: HTMLElement;
  private readonly refreshBtn: HTMLButtonElement;
  private readonly bannerEl: HTMLElement;
  private readonly feedbackEl: HTMLElement;
  private readonly addForm: HTMLFormElement;
  private readonly handleInput: HTMLInputElement;
  private readonly handleErrorEl: HTMLElement;
  private readonly sendBtn: HTMLButtonElement;
  private readonly incomingSectionEl: HTMLElement;
  private readonly incomingCountEl: HTMLElement;
  private readonly incomingEmptyEl: HTMLElement;
  private readonly incomingListEl: HTMLUListElement;
  private readonly outgoingSectionEl: HTMLElement;
  private readonly outgoingCountEl: HTMLElement;
  private readonly outgoingEmptyEl: HTMLElement;
  private readonly outgoingListEl: HTMLUListElement;
  private readonly friendsSectionEl: HTMLElement;
  private readonly friendsCountEl: HTMLElement;
  private readonly friendsEmptyEl: HTMLElement;
  private readonly friendsListEl: HTMLUListElement;
  private readonly blockedSectionEl: HTMLElement;
  private readonly blockedListEl: HTMLUListElement;

  private state: ListState = "loading";
  private authState: AuthState | null = null;
  private signedInUserId: string | null = null;
  private snapshot: SocialSnapshot | null = null;
  private loaded = false;
  private refreshing = false;
  private busyKey: string | null = null;
  private initialError: string | null = null;
  private refreshError: string | null = null;
  private actionError: string | null = null;
  private feedback: string | null = null;
  private handleError: string | null = null;
  private pendingBlock: { userId: string; handle: string } | null = null;
  private sessionToken = 0;
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "friends-view friends-list-view";
    this.el.dataset.friendsView = "loading";
    this.el.innerHTML = `
      <div class="friends-state" data-friends-panel="loading" role="status">
        <span class="locker-spinner" aria-hidden="true"></span>
        <p>Loading your friends…</p>
      </div>

      <div class="friends-state" data-friends-panel="unavailable" hidden>
        <span class="locker-state-art" aria-hidden="true">${DESKTOP_ICON}</span>
        <h2>Friends live in the desktop app</h2>
        <p data-friends-unavailable-copy>${FRIENDS_UNAVAILABLE_NO_BRIDGE}</p>
      </div>

      <div class="locker-state friends-state friends-signed-out" data-friends-panel="signed_out" hidden>
        <h2>Sign in to add friends</h2>
        <p>${FRIENDS_SIGNED_OUT_COPY}</p>
        <div class="locker-state-actions">
          <button class="primary" type="button" data-screen="bike-locker">Open Bike Locker</button>
        </div>
        <p class="friends-hint">Go to Bike Locker → Account to sign in or create an account.</p>
      </div>

      <div class="locker-state friends-state friends-error" data-friends-panel="error" hidden>
        <span class="locker-state-badge is-error" aria-hidden="true">!</span>
        <h2>Couldn't load Friends</h2>
        <p data-friends-error-message></p>
        <div class="locker-state-actions">
          <button class="primary" type="button" data-friends-action="retry">Try again</button>
        </div>
      </div>

      <div class="friends-content" data-friends-panel="ready" hidden>
        <div class="friends-toolbar">
          <p class="friends-updated" data-friends-updated role="status" aria-live="polite"></p>
          <button class="locker-btn" type="button" data-friends-action="refresh">Refresh</button>
        </div>
        <p class="error-banner friends-banner" data-friends-banner role="alert" hidden></p>
        <p class="friends-feedback" data-friends-feedback role="status" aria-live="polite"></p>

        <form class="locker-card friends-add" novalidate data-friends-add-form>
          <header class="locker-card-head">
            <h2>Add a friend</h2>
            <p>Send a friend request by rider handle. Handles are case-insensitive and start with @.</p>
          </header>
          <div class="friends-add-row">
            <div class="friends-add-field">
              <label for="friends-handle-input">Rider handle</label>
              <input id="friends-handle-input" class="locker-text" type="text" maxlength="25"
                placeholder="@handle" autocomplete="off" autocapitalize="off" spellcheck="false"
                aria-describedby="friends-handle-desc friends-handle-error" />
              <p class="friends-hint" id="friends-handle-desc">Ask your friend for their handle in Bike Locker → Rider.</p>
              <p class="locker-error" id="friends-handle-error" role="alert" hidden></p>
            </div>
            <button class="primary friends-send-btn" type="submit" data-friends-send>Send request</button>
          </div>
        </form>

        <section class="locker-card friends-section" data-friends-section="incoming">
          <header class="locker-card-head friends-section-head">
            <h2>Incoming requests <span class="friends-count" data-friends-incoming-count></span></h2>
            <p>Accept to share rides and join each other's friends leaderboards.</p>
          </header>
          <p class="friends-empty" data-friends-incoming-empty>No incoming requests.</p>
          <ul class="friends-list" data-friends-incoming-list></ul>
        </section>

        <section class="locker-card friends-section" data-friends-section="outgoing">
          <header class="locker-card-head friends-section-head">
            <h2>Sent requests <span class="friends-count" data-friends-outgoing-count></span></h2>
            <p>Waiting for them to accept. You can cancel a request anytime.</p>
          </header>
          <p class="friends-empty" data-friends-outgoing-empty>No sent requests.</p>
          <ul class="friends-list" data-friends-outgoing-list></ul>
        </section>

        <section class="locker-card friends-section" data-friends-section="friends">
          <header class="locker-card-head friends-section-head">
            <h2>Friends <span class="friends-count" data-friends-friends-count></span></h2>
            <p>Accepted friends whose profile is visible. Removing or blocking updates leaderboards immediately.</p>
          </header>
          <p class="friends-empty" data-friends-friends-empty>No friends yet. Send a request above with your friend's @handle.</p>
          <ul class="friends-list" data-friends-friends-list></ul>
        </section>

        <section class="locker-card friends-section" data-friends-section="blocked" hidden>
          <header class="locker-card-head friends-section-head">
            <h2>Blocked riders</h2>
            <p>Blocking hides your profile and rides both ways and removes your friendship. Unblock to allow requests again.</p>
          </header>
          <ul class="friends-list" data-friends-blocked-list></ul>
        </section>
      </div>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.panels = {
      loading: q('[data-friends-panel="loading"]'),
      unavailable: q('[data-friends-panel="unavailable"]'),
      signed_out: q('[data-friends-panel="signed_out"]'),
      error: q('[data-friends-panel="error"]'),
      ready: q('[data-friends-panel="ready"]'),
    };
    this.unavailableCopyEl = q("[data-friends-unavailable-copy]");
    this.errorMessageEl = q("[data-friends-error-message]");
    this.contentEl = q('[data-friends-panel="ready"]');
    this.updatedEl = q("[data-friends-updated]");
    this.refreshBtn = q<HTMLButtonElement>('[data-friends-action="refresh"]');
    this.bannerEl = q("[data-friends-banner]");
    this.feedbackEl = q("[data-friends-feedback]");
    this.addForm = q<HTMLFormElement>("[data-friends-add-form]");
    this.handleInput = q<HTMLInputElement>("#friends-handle-input");
    this.handleErrorEl = q("#friends-handle-error");
    this.sendBtn = q<HTMLButtonElement>("[data-friends-send]");
    this.incomingSectionEl = q('[data-friends-section="incoming"]');
    this.incomingCountEl = q("[data-friends-incoming-count]");
    this.incomingEmptyEl = q("[data-friends-incoming-empty]");
    this.incomingListEl = q<HTMLUListElement>("[data-friends-incoming-list]");
    this.outgoingSectionEl = q('[data-friends-section="outgoing"]');
    this.outgoingCountEl = q("[data-friends-outgoing-count]");
    this.outgoingEmptyEl = q("[data-friends-outgoing-empty]");
    this.outgoingListEl = q<HTMLUListElement>("[data-friends-outgoing-list]");
    this.friendsSectionEl = q('[data-friends-section="friends"]');
    this.friendsCountEl = q("[data-friends-friends-count]");
    this.friendsEmptyEl = q("[data-friends-friends-empty]");
    this.friendsListEl = q<HTMLUListElement>("[data-friends-friends-list]");
    this.blockedSectionEl = q('[data-friends-section="blocked"]');
    this.blockedListEl = q<HTMLUListElement>("[data-friends-blocked-list]");

    this.bridge = localSocialBridge();
    this.authBridge = localAuthBridge();

    const onSubmit = (ev: SubmitEvent): void => {
      ev.preventDefault();
      void this.sendRequest();
    };
    const onInput = (): void => {
      if (this.handleError === null) return;
      this.handleError = null;
      this.renderHandleError();
    };
    const onClick = (ev: MouseEvent): void => {
      const target = (ev.target as HTMLElement | null)?.closest<HTMLButtonElement>(
        "[data-friends-action]",
      );
      if (!target || target.disabled) return;
      this.handleActionClick(target);
    };
    this.addForm.addEventListener("submit", onSubmit);
    this.handleInput.addEventListener("input", onInput);
    this.el.addEventListener("click", onClick);
    this.disposers.push(() => {
      this.addForm.removeEventListener("submit", onSubmit);
      this.handleInput.removeEventListener("input", onInput);
      this.el.removeEventListener("click", onClick);
    });

    if (!this.bridge || !this.authBridge) {
      this.state = "unavailable";
      this.unavailableCopyEl.textContent = FRIENDS_UNAVAILABLE_NO_BRIDGE;
      this.render();
      return;
    }

    try {
      const off = this.authBridge.onChange((state) => {
        if (!this.disposed) this.handleAuthState(state);
      });
      if (typeof off === "function") this.disposers.push(off);
    } catch {
      // Fall back to the one-shot read below.
    }
    try {
      const off = this.bridge.onChange((event) => {
        if (this.disposed) return;
        this.handleSocialChange(event.state);
      });
      if (typeof off === "function") this.disposers.push(off);
    } catch {
      // Ignore a malformed bridge subscription.
    }

    this.state = "loading";
    this.render();
    try {
      void Promise.resolve(this.authBridge.getState())
        .then((state) => {
          if (!this.disposed) this.handleAuthState(state);
        })
        .catch(() => {
          if (this.disposed) return;
          this.state = "unavailable";
          this.unavailableCopyEl.textContent =
            "Cloud accounts aren't reachable right now. Try again from Bike Locker → Account.";
          this.render();
        });
    } catch {
      this.state = "unavailable";
      this.unavailableCopyEl.textContent =
        "Cloud accounts aren't reachable right now. Try again from Bike Locker → Account.";
      this.render();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sessionToken += 1;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  onShow(): void {
    if (this.disposed) return;
    if (this.state === "ready") {
      void this.runRefresh();
    } else if (
      this.state === "error" &&
      this.authState?.status === "signed_in" &&
      !this.busyKey
    ) {
      this.state = "loading";
      this.render();
      void this.loadInitial();
    }
  }

  onHide(): void {
    // No background work to pause; refresh state is reconciled on next show.
  }

  private handleAuthState(state: AuthState | null): void {
    if (this.disposed || !state || typeof state !== "object") return;
    this.authState = state;
    if (state.status === "unavailable" || !state.configured) {
      this.sessionToken += 1;
      this.signedInUserId = null;
      this.snapshot = null;
      this.loaded = false;
      this.state = "unavailable";
      this.unavailableCopyEl.textContent = FRIENDS_UNAVAILABLE_NOT_CONFIGURED;
      this.render();
      return;
    }
    if (state.status !== "signed_in") {
      this.sessionToken += 1;
      this.signedInUserId = null;
      this.snapshot = null;
      this.loaded = false;
      this.refreshing = false;
      this.busyKey = null;
      this.initialError = null;
      this.refreshError = null;
      this.actionError = null;
      this.feedback = null;
      this.handleError = null;
      this.pendingBlock = null;
      this.state = "signed_out";
      this.render();
      return;
    }
    const userId = state.user?.id ?? null;
    if (this.signedInUserId === userId && userId !== null && this.state !== "loading") {
      return;
    }
    this.sessionToken += 1;
    this.signedInUserId = userId;
    this.snapshot = null;
    this.loaded = false;
    this.refreshing = false;
    this.busyKey = null;
    this.initialError = null;
    this.refreshError = null;
    this.actionError = null;
    this.feedback = null;
    this.handleError = null;
    this.pendingBlock = null;
    this.state = "loading";
    this.render();
    if (this.bridge) void this.loadInitial();
  }

  private handleSocialChange(state: SocialSnapshot | null): void {
    if (this.disposed || !state || typeof state !== "object") return;
    if (!state.configured) {
      this.snapshot = null;
      this.loaded = false;
      this.state = "unavailable";
      this.unavailableCopyEl.textContent = FRIENDS_UNAVAILABLE_DISABLED;
      this.render();
      return;
    }
    if (!state.signedIn) return;
    if (this.authState?.status !== "signed_in") return;
    // Ignore snapshots that arrive while we are still loading another scope.
    if (this.state === "loading") return;
    this.snapshot = state;
    this.loaded = true;
    this.state = "ready";
    this.render();
  }

  private async loadInitial(): Promise<void> {
    const bridge = this.bridge;
    if (!bridge) return;
    const token = this.sessionToken;
    try {
      const result = await Promise.resolve(bridge.getState());
      if (this.disposed || token !== this.sessionToken) return;
      if (!result || !result.ok) {
        this.initialError = result && !result.ok
          ? socialErrorMessage(result.error, "Couldn't load Friends. Try again.")
          : "Couldn't load Friends. Try again.";
        this.state = "error";
        this.render();
        return;
      }
      if (!result.state.configured) {
        this.snapshot = null;
        this.loaded = false;
        this.state = "unavailable";
        this.unavailableCopyEl.textContent = FRIENDS_UNAVAILABLE_DISABLED;
        this.render();
        return;
      }
      if (!result.state.signedIn) {
        this.snapshot = null;
        this.loaded = false;
        this.state = "signed_out";
        this.render();
        return;
      }
      this.snapshot = result.state;
      this.loaded = true;
      this.state = "ready";
      this.refreshError = null;
      this.render();
      void this.runRefresh();
    } catch {
      if (this.disposed || token !== this.sessionToken) return;
      this.initialError = "Couldn't load Friends. Try again.";
      this.state = "error";
      this.render();
    }
  }

  private async runRefresh(): Promise<void> {
    const bridge = this.bridge;
    if (!bridge || this.refreshing || this.busyKey !== null) return;
    const token = this.sessionToken;
    this.refreshing = true;
    this.render();
    let failedMessage: string | null = null;
    try {
      const result = await Promise.resolve(bridge.refresh());
      if (this.disposed || token !== this.sessionToken) return;
      if (result.ok) {
        if (!result.state.configured) {
          this.snapshot = null;
          this.loaded = false;
          this.state = "unavailable";
          this.unavailableCopyEl.textContent = FRIENDS_UNAVAILABLE_DISABLED;
        } else if (!result.state.signedIn) {
          this.snapshot = null;
          this.loaded = false;
          this.state = "signed_out";
        } else {
          this.snapshot = result.state;
          this.loaded = true;
          this.state = "ready";
          this.refreshError = null;
        }
      } else {
        failedMessage = socialErrorMessage(result.error, "Couldn't refresh Friends. Try again.");
      }
    } catch {
      failedMessage = "Couldn't refresh Friends. Try again.";
    }
    if (this.disposed || token !== this.sessionToken) return;
    if (failedMessage !== null) {
      if (this.loaded && this.state === "ready") {
        this.refreshError = failedMessage;
      } else {
        this.initialError = failedMessage;
        this.state = "error";
      }
    }
    this.refreshing = false;
    this.render();
  }

  private async retry(): Promise<void> {
    if (this.busyKey) return;
    if (this.authState?.status !== "signed_in") {
      // Ask auth again in case the earlier failure was transient.
      try {
        const state = await Promise.resolve(this.authBridge?.getState());
        if (!this.disposed && state) this.handleAuthState(state);
      } catch {
        // Keep the error state.
      }
      return;
    }
    this.state = "loading";
    this.initialError = null;
    this.render();
    await this.loadInitial();
  }

  private async sendRequest(): Promise<void> {
    const bridge = this.bridge;
    if (!bridge || this.busyKey !== null) return;
    const normalized = normalizeFriendHandle(this.handleInput.value);
    if (!normalized.ok) {
      this.handleError = normalized.error;
      this.renderHandleError();
      this.handleInput.focus();
      return;
    }
    this.handleError = null;
    this.renderHandleError();
    this.actionError = null;
    this.feedback = null;
    this.busyKey = "send";
    const token = this.sessionToken;
    this.render();
    let result: SocialActionResult | null = null;
    try {
      result = await Promise.resolve(bridge.sendRequest({ handle: normalized.handle }));
    } catch {
      result = { ok: false, error: { code: "unknown", message: "Couldn't send the request right now. Try again." } };
    }
    if (this.disposed || token !== this.sessionToken) return;
    this.busyKey = null;
    if (result.ok) {
      this.snapshot = result.state;
      this.handleInput.value = "";
      this.feedback = `Friend request sent to ${friendHandle(normalized.handle)}.`;
    } else {
      this.actionError = socialErrorMessage(result.error, "Couldn't send the request right now. Try again.");
      if (result.error.code === "not_found") {
        // No auto-refresh necessary; keep the typed handle so the rider can fix it.
      }
    }
    this.render();
  }

  private handleActionClick(button: HTMLButtonElement): void {
    const action = button.dataset.friendsAction;
    if (action === "retry") {
      void this.retry();
      return;
    }
    if (action === "refresh") {
      void this.runRefresh();
      return;
    }
    if (!this.bridge || this.busyKey !== null) return;
    const requestId = button.dataset.requestId ?? "";
    const friendshipId = button.dataset.friendshipId ?? "";
    const userId = button.dataset.friendUserId ?? "";
    if (action === "accept" && requestId) {
      void this.respondToRequest(requestId, true);
    } else if (action === "decline" && requestId) {
      void this.respondToRequest(requestId, false);
    } else if (action === "cancel" && friendshipId) {
      void this.cancelOutgoing(friendshipId);
    } else if (action === "remove" && friendshipId) {
      void this.removeFriend(friendshipId);
    } else if (action === "block" && userId) {
      const friend = this.snapshot?.friends.find((item) => item.userId === userId);
      if (!friend) return;
      this.pendingBlock = { userId, handle: friend.handle };
      this.actionError = null;
      this.feedback = null;
      this.render();
    } else if (action === "block-cancel") {
      this.pendingBlock = null;
      this.render();
    } else if (action === "block-confirm" && userId) {
      void this.blockUser(userId);
    } else if (action === "unblock" && userId) {
      void this.unblockUser(userId);
    }
  }

  private beginAction(key: string): number {
    this.busyKey = key;
    this.actionError = null;
    this.feedback = null;
    const token = this.sessionToken;
    this.render();
    return token;
  }

  private finishActionError(message: string, token: number, code?: string): void {
    if (this.disposed || token !== this.sessionToken) return;
    this.busyKey = null;
    this.actionError = message;
    this.render();
    if (code === "not_found") void this.runRefresh();
  }

  private async respondToRequest(friendshipId: string, accept: boolean): Promise<void> {
    const bridge = this.bridge;
    if (!bridge) return;
    const request = [...(this.snapshot?.incomingRequests ?? [])].find(
      (item) => item.friendshipId === friendshipId,
    );
    const token = this.beginAction(`respond:${friendshipId}:${accept ? "accept" : "decline"}`);
    let result: SocialActionResult;
    try {
      result = await Promise.resolve(
        bridge.respondRequest({ friendshipId, accept }),
      );
    } catch {
      result = { ok: false, error: { code: "unknown", message: "Couldn't answer that request right now. Try again." } };
    }
    if (this.disposed || token !== this.sessionToken) return;
    if (!result.ok) {
      this.finishActionError(
        socialErrorMessage(result.error, "Couldn't answer that request right now. Try again."),
        token,
        result.error.code,
      );
      return;
    }
    this.busyKey = null;
    this.snapshot = result.state;
    const handle = request ? friendHandle(request.handle) : "that rider";
    this.feedback = accept
      ? `You're now friends with ${handle}.`
      : `Friend request from ${handle} declined.`;
    this.render();
  }

  private async cancelOutgoing(friendshipId: string): Promise<void> {
    const bridge = this.bridge;
    if (!bridge) return;
    const request = this.snapshot?.outgoingRequests.find(
      (item) => item.friendshipId === friendshipId,
    );
    const token = this.beginAction(`cancel:${friendshipId}`);
    let result: SocialActionResult;
    try {
      result = await Promise.resolve(bridge.removeFriend({ friendshipId }));
    } catch {
      result = { ok: false, error: { code: "unknown", message: "Couldn't cancel that request right now. Try again." } };
    }
    if (this.disposed || token !== this.sessionToken) return;
    if (!result.ok) {
      this.finishActionError(
        socialErrorMessage(result.error, "Couldn't cancel that request right now. Try again."),
        token,
        result.error.code,
      );
      return;
    }
    this.busyKey = null;
    this.snapshot = result.state;
    this.feedback = request
      ? `Friend request to ${friendHandle(request.handle)} cancelled.`
      : "Friend request cancelled.";
    this.render();
  }

  private async removeFriend(friendshipId: string): Promise<void> {
    const bridge = this.bridge;
    if (!bridge) return;
    const friend = this.snapshot?.friends.find((item) => item.friendshipId === friendshipId);
    const token = this.beginAction(`remove:${friendshipId}`);
    let result: SocialActionResult;
    try {
      result = await Promise.resolve(bridge.removeFriend({ friendshipId }));
    } catch {
      result = { ok: false, error: { code: "unknown", message: "Couldn't remove that friend right now. Try again." } };
    }
    if (this.disposed || token !== this.sessionToken) return;
    if (!result.ok) {
      this.finishActionError(
        socialErrorMessage(result.error, "Couldn't remove that friend right now. Try again."),
        token,
        result.error.code,
      );
      return;
    }
    this.busyKey = null;
    this.snapshot = result.state;
    this.pendingBlock = null;
    this.feedback = friend
      ? `Removed ${friendHandle(friend.handle)} from friends.`
      : "Friend removed.";
    this.render();
  }

  private async blockUser(userId: string): Promise<void> {
    const bridge = this.bridge;
    if (!bridge) return;
    const pending = this.pendingBlock;
    const friend = this.snapshot?.friends.find((item) => item.userId === userId);
    const handle = pending?.userId === userId ? pending.handle : friend?.handle;
    const token = this.beginAction(`block:${userId}`);
    let result: SocialActionResult;
    try {
      result = await Promise.resolve(bridge.blockUser({ userId }));
    } catch {
      result = { ok: false, error: { code: "unknown", message: "Couldn't block that rider right now. Try again." } };
    }
    if (this.disposed || token !== this.sessionToken) return;
    if (!result.ok) {
      this.finishActionError(
        socialErrorMessage(result.error, "Couldn't block that rider right now. Try again."),
        token,
        result.error.code,
      );
      return;
    }
    this.busyKey = null;
    this.pendingBlock = null;
    this.snapshot = result.state;
    this.feedback = handle ? `Blocked ${friendHandle(handle)}.` : "Rider blocked.";
    this.render();
  }

  private async unblockUser(userId: string): Promise<void> {
    const bridge = this.bridge;
    if (!bridge) return;
    const blocked = this.snapshot?.blocked.find((item) => item.userId === userId);
    const token = this.beginAction(`unblock:${userId}`);
    let result: SocialActionResult;
    try {
      result = await Promise.resolve(bridge.unblockUser({ userId }));
    } catch {
      result = { ok: false, error: { code: "unknown", message: "Couldn't unblock that rider right now. Try again." } };
    }
    if (this.disposed || token !== this.sessionToken) return;
    if (!result.ok) {
      this.finishActionError(
        socialErrorMessage(result.error, "Couldn't unblock that rider right now. Try again."),
        token,
        result.error.code,
      );
      return;
    }
    this.busyKey = null;
    this.snapshot = result.state;
    this.feedback = blocked ? `Unblocked ${friendHandle(blocked.handle)}.` : "Rider unblocked.";
    this.render();
  }

  // ---- Rendering -------------------------------------------------------------

  private renderHandleError(): void {
    this.handleErrorEl.hidden = this.handleError === null;
    this.handleErrorEl.textContent = this.handleError ?? "";
    if (this.handleError !== null) this.handleInput.setAttribute("aria-invalid", "true");
    else this.handleInput.removeAttribute("aria-invalid");
  }

  private render(): void {
    if (this.disposed) return;
    this.el.dataset.friendsView = this.state;
    for (const key of Object.keys(this.panels) as ListState[]) {
      this.panels[key].hidden = key !== this.state;
    }
    if (this.state === "error") {
      this.errorMessageEl.textContent =
        this.initialError ?? this.refreshError ?? "Couldn't load Friends. Try again.";
    }
    if (this.state !== "ready" || !this.snapshot) {
      this.clearRenderedLists();
      this.bannerEl.hidden = true;
      this.bannerEl.textContent = "";
      this.feedbackEl.textContent = "";
      return;
    }

    const busy = this.busyKey !== null;
    const refreshBusy = this.refreshing || busy;
    this.contentEl.setAttribute("aria-busy", String(refreshBusy));
    this.refreshBtn.disabled = refreshBusy;
    this.refreshBtn.setAttribute("aria-busy", String(this.refreshing));
    this.refreshBtn.textContent = this.refreshing ? "Refreshing…" : "Refresh";
    this.sendBtn.disabled = busy;
    this.sendBtn.setAttribute("aria-busy", String(this.busyKey === "send"));
    this.sendBtn.textContent = this.busyKey === "send" ? "Sending…" : "Send request";
    this.addForm.setAttribute("aria-busy", String(busy));
    this.handleInput.disabled = busy;

    const newest = [
      this.snapshot.friendsUpdatedAt,
      this.snapshot.requestsUpdatedAt,
      this.snapshot.blockedUpdatedAt,
    ]
      .filter((value): value is string => typeof value === "string" && value.length > 0)
      .sort()
      .pop() ?? null;
    const updated = socialUpdatedLabel(newest, Date.now());
    this.updatedEl.textContent = this.refreshing
      ? "Refreshing…"
      : updated || "Not refreshed yet";

    const banner = this.actionError ?? this.refreshError;
    this.bannerEl.hidden = banner === null;
    this.bannerEl.textContent = banner ?? "";
    this.feedbackEl.textContent = this.feedback ?? "";
    this.renderHandleError();

    const snapshot = this.snapshot;
    this.renderIncoming(snapshot.incomingRequests, busy);
    this.renderOutgoing(snapshot.outgoingRequests, busy);
    this.renderFriends(snapshot.friends, busy);
    this.renderBlocked(snapshot.blocked, busy);
  }

  // Clear hidden DOM when signed out or switching accounts so a previous
  // account's friends/requests never linger in the page between loads.
  private clearRenderedLists(): void {
    if (!this.friendsListEl) return;
    this.incomingListEl.replaceChildren();
    this.outgoingListEl.replaceChildren();
    this.friendsListEl.replaceChildren();
    this.blockedListEl.replaceChildren();
    this.incomingEmptyEl.hidden = false;
    this.outgoingEmptyEl.hidden = false;
    this.friendsEmptyEl.hidden = false;
    this.incomingCountEl.textContent = "";
    this.outgoingCountEl.textContent = "";
    this.friendsCountEl.textContent = "";
    this.blockedSectionEl.hidden = true;
  }

  private renderIncoming(requests: SocialRequest[], busy: boolean): void {
    this.incomingListEl.replaceChildren();
    this.incomingCountEl.textContent = requests.length > 0 ? `· ${requests.length}` : "";
    this.incomingEmptyEl.hidden = requests.length > 0;
    for (const request of requests) {
      const item = make("li", "friend-item") as HTMLLIElement;
      item.dataset.friendRequest = request.friendshipId;
      item.appendChild(makeAvatar(request.displayName, request.handle));
      item.appendChild(makeIdentity(request));
      const actions = make("div", "friend-actions");
      const accept = makeButton("Accept", "accept", "locker-btn locker-btn--accent", {
        requestId: request.friendshipId,
      });
      accept.setAttribute("aria-label", `Accept friend request from ${friendHandle(request.handle)}`);
      const decline = makeButton("Decline", "decline", "locker-btn", {
        requestId: request.friendshipId,
      });
      decline.setAttribute("aria-label", `Decline friend request from ${friendHandle(request.handle)}`);
      accept.disabled = busy;
      decline.disabled = busy;
      actions.append(accept, decline);
      item.appendChild(actions);
      this.incomingListEl.appendChild(item);
    }
    this.incomingSectionEl.dataset.count = String(requests.length);
  }

  private renderOutgoing(requests: SocialRequest[], busy: boolean): void {
    this.outgoingListEl.replaceChildren();
    this.outgoingCountEl.textContent = requests.length > 0 ? `· ${requests.length}` : "";
    this.outgoingEmptyEl.hidden = requests.length > 0;
    for (const request of requests) {
      const item = make("li", "friend-item") as HTMLLIElement;
      item.dataset.friendRequest = request.friendshipId;
      item.appendChild(makeAvatar(request.displayName, request.handle));
      const info = makeIdentity(request);
      info.appendChild(make("p", "friend-since", "Waiting for them to accept"));
      item.appendChild(info);
      const actions = make("div", "friend-actions");
      const cancel = makeButton("Cancel request", "cancel", "locker-btn", {
        friendshipId: request.friendshipId,
      });
      cancel.setAttribute("aria-label", `Cancel friend request to ${friendHandle(request.handle)}`);
      cancel.disabled = busy;
      actions.appendChild(cancel);
      item.appendChild(actions);
      this.outgoingListEl.appendChild(item);
    }
    this.outgoingSectionEl.dataset.count = String(requests.length);
  }

  private renderFriends(friends: SocialFriend[], busy: boolean): void {
    this.friendsListEl.replaceChildren();
    this.friendsCountEl.textContent = friends.length > 0 ? `· ${friends.length}` : "";
    this.friendsEmptyEl.hidden = friends.length > 0;
    for (const friend of friends) {
      const item = make("li", "friend-item") as HTMLLIElement;
      item.dataset.friendUserId = friend.userId;
      item.appendChild(makeAvatar(friend.displayName, friend.handle));
      const info = makeIdentity(friend);
      const since = friendSinceLabel(friend.friendsSince);
      if (since) info.appendChild(make("p", "friend-since", since));
      item.appendChild(info);
      const actions = make("div", "friend-actions");
      const pending = this.pendingBlock?.userId === friend.userId;
      if (pending) {
        actions.appendChild(
          make("span", "friend-confirm-text", `Block ${friendHandle(friend.handle)}?`),
        );
        const confirm = makeButton("Confirm block", "block-confirm", "locker-btn friend-danger", {
          friendUserId: friend.userId,
        });
        confirm.disabled = busy;
        const cancel = makeButton("Cancel", "block-cancel", "locker-btn");
        cancel.disabled = busy;
        actions.append(confirm, cancel);
      } else {
        const remove = makeButton("Remove", "remove", "locker-btn", {
          friendshipId: friend.friendshipId,
        });
        remove.setAttribute("aria-label", `Remove friend ${friendHandle(friend.handle)}`);
        remove.disabled = busy;
        const block = makeButton("Block", "block", "locker-btn friend-danger", {
          friendUserId: friend.userId,
        });
        block.setAttribute("aria-label", `Block ${friendHandle(friend.handle)}`);
        block.disabled = busy;
        actions.append(remove, block);
      }
      item.appendChild(actions);
      this.friendsListEl.appendChild(item);
    }
    this.friendsSectionEl.dataset.count = String(friends.length);
  }

  private renderBlocked(blocked: BlockedUser[], busy: boolean): void {
    this.blockedListEl.replaceChildren();
    this.blockedSectionEl.hidden = blocked.length === 0;
    for (const user of blocked) {
      const item = make("li", "friend-item") as HTMLLIElement;
      item.dataset.blockedUserId = user.userId;
      item.appendChild(makeAvatar(user.displayName, user.handle));
      const info = makeIdentity(user);
      info.appendChild(make("p", "friend-since", "Blocked · hidden both ways"));
      item.appendChild(info);
      const actions = make("div", "friend-actions");
      const unblock = makeButton("Unblock", "unblock", "locker-btn", {
        friendUserId: user.userId,
      });
      unblock.setAttribute("aria-label", `Unblock ${friendHandle(user.handle)}`);
      unblock.disabled = busy;
      actions.appendChild(unblock);
      item.appendChild(actions);
      this.blockedListEl.appendChild(item);
    }
  }
}
