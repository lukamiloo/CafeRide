// Friends — top-level social screen (Home card 5) with registry-driven
// Friends & requests, Leaderboards and Privacy tabs. Cloud social work lives in
// Electron main (RPCs + account-scoped cache); this screen only talks through
// the narrow typed preload bridges and never sees tokens/keys.
import type { AuthState, CaferideAuthBridge } from "../../../desktop/electron/auth-contract";
import { localAuthBridge } from "../app/auth-bridge";
import type { ScreenHandle } from "../app/router";
import { accountDisplayName, accountPillLabel } from "./bike-locker/account-model";
import { FriendsListView } from "./friends/friends-list-view";
import { LeaderboardView } from "./friends/leaderboard-view";
import { PrivacyView } from "./friends/privacy-view";
import {
  DEFAULT_FRIENDS_SECTION,
  FRIENDS_SECTIONS,
  isFriendsSectionId,
  type FriendsSectionId,
} from "./friends/sections";

const FRIENDS_ICON = `
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1" y="4" width="5" height="4" fill="currentColor"/>
    <rect x="2" y="8" width="3" height="4" fill="currentColor" opacity=".7"/>
    <rect x="10" y="4" width="5" height="4" fill="currentColor"/>
    <rect x="11" y="8" width="3" height="4" fill="currentColor" opacity=".7"/>
    <rect x="2" y="3" width="3" height="1" fill="#f6c85f"/>
    <rect x="11" y="3" width="3" height="1" fill="#4fd1c5"/>
  </svg>`;

export class FriendsScreen implements ScreenHandle {
  readonly el: HTMLElement;

  private readonly tabButtons: HTMLButtonElement[] = [];
  private readonly panels: HTMLElement[] = [];
  private readonly listView: FriendsListView;
  private readonly leaderboardView: LeaderboardView;
  private readonly privacyView: PrivacyView;
  private readonly authBridge: CaferideAuthBridge | null;
  private readonly authPillEl: HTMLElement;
  private readonly authPillTextEl: HTMLElement;
  private activeSection: FriendsSectionId = DEFAULT_FRIENDS_SECTION;
  private visible = false;
  private lastFocusRefreshMs = 0;
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor() {
    this.el = document.createElement("section");
    this.el.id = "screen-friends";
    this.el.className = "screen screen-friends";
    this.el.hidden = true;

    const tabsHtml = FRIENDS_SECTIONS.map(
      (section, index) => `
        <button class="friends-tab${index === 0 ? " active" : ""}" type="button" role="tab"
          id="friends-tab-${section.id}" aria-controls="friends-panel-${section.id}"
          aria-selected="${index === 0 ? "true" : "false"}" data-friends-tab="${section.id}"
          tabindex="${index === 0 ? "0" : "-1"}">
          <span class="friends-tab-title">${section.title}</span>
          <small>${section.hint}</small>
        </button>`,
    ).join("");
    const panelsHtml = FRIENDS_SECTIONS.map(
      (section, index) => `
        <section class="friends-panel" id="friends-panel-${section.id}" role="tabpanel"
          aria-labelledby="friends-tab-${section.id}" data-friends-panel-section="${section.id}"${
            index === 0 ? "" : " hidden"
          }></section>`,
    ).join("");

    this.el.innerHTML = `
      <div class="bar">
        <button class="back" type="button" data-screen="home">‹ Home</button>
        <span class="spacer"></span>
        <span class="muted">Friends</span>
      </div>
      <header class="locker-head friends-head">
        <div class="locker-heading">
          <h1><span class="locker-head-icon friends-head-icon" aria-hidden="true">${FRIENDS_ICON}</span>Friends</h1>
          <p>Friends, friends-only leaderboards and sharing privacy.</p>
        </div>
        <span class="locker-mode" data-friends-auth-pill data-auth-status="signed_out">
          <span class="locker-mode-dot" aria-hidden="true"></span>
          <span class="locker-mode-text" data-friends-auth-pill-text aria-live="polite">Local · signed out</span>
        </span>
      </header>
      <div class="friends-shell">
        <nav class="friends-tabs" role="tablist" aria-label="Friends sections" aria-orientation="horizontal">
          ${tabsHtml}
        </nav>
        <div class="friends-panels">
          ${panelsHtml}
        </div>
      </div>
    `;

    const friendsPanel = this.el.querySelector('[data-friends-panel-section="friends"]') as HTMLElement;
    const leaderboardPanel = this.el.querySelector(
      '[data-friends-panel-section="leaderboards"]',
    ) as HTMLElement;
    const privacyPanel = this.el.querySelector(
      '[data-friends-panel-section="privacy"]',
    ) as HTMLElement;
    this.listView = new FriendsListView();
    this.leaderboardView = new LeaderboardView(
      () => this.setSection("privacy"),
      () => this.setSection("friends"),
    );
    this.privacyView = new PrivacyView();
    friendsPanel.appendChild(this.listView.el);
    leaderboardPanel.appendChild(this.leaderboardView.el);
    privacyPanel.appendChild(this.privacyView.el);

    this.authPillEl = this.el.querySelector("[data-friends-auth-pill]") as HTMLElement;
    this.authPillTextEl = this.el.querySelector("[data-friends-auth-pill-text]") as HTMLElement;

    for (const btn of this.el.querySelectorAll<HTMLButtonElement>(".friends-tab")) {
      this.tabButtons.push(btn);
      const onTabClick = (): void => {
        const id = btn.dataset.friendsTab;
        if (isFriendsSectionId(id)) this.setSection(id);
      };
      btn.addEventListener("click", onTabClick);
      this.disposers.push(() => btn.removeEventListener("click", onTabClick));
    }
    for (const section of FRIENDS_SECTIONS) {
      this.panels.push(
        this.el.querySelector(`[data-friends-panel-section="${section.id}"]`) as HTMLElement,
      );
    }

    const nav = this.el.querySelector(".friends-tabs") as HTMLElement;
    const onNavKeydown = (ev: KeyboardEvent): void => {
      const order = FRIENDS_SECTIONS.map((section) => section.id);
      const current = order.indexOf(this.activeSection);
      let next = current;
      if (ev.key === "ArrowRight" || ev.key === "ArrowDown") next = (current + 1) % order.length;
      else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") {
        next = (current - 1 + order.length) % order.length;
      } else if (ev.key === "Home") next = 0;
      else if (ev.key === "End") next = order.length - 1;
      else return;
      ev.preventDefault();
      const id = order[next];
      if (!id) return;
      this.setSection(id);
      this.tabButtons[next]?.focus();
    };
    nav.addEventListener("keydown", onNavKeydown);
    this.disposers.push(() => nav.removeEventListener("keydown", onNavKeydown));

    this.authBridge = localAuthBridge();
    if (this.authBridge) {
      try {
        const unsubscribe = this.authBridge.onChange((state) => this.applyAuthState(state));
        if (typeof unsubscribe === "function") this.disposers.push(unsubscribe);
      } catch {
        // Fall back to the one-shot state read below.
      }
      try {
        void Promise.resolve(this.authBridge.getState())
          .then((state) => {
            if (!this.disposed) this.applyAuthState(state);
          })
          .catch(() => {
            // Keep signed-out pill; Friends views explain unavailable states.
          });
      } catch {
        // Keep signed-out pill.
      }
    }

    window.addEventListener("focus", this.onWindowFocus);
    this.disposers.push(() => window.removeEventListener("focus", this.onWindowFocus));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.listView.dispose();
    this.leaderboardView.dispose();
    this.privacyView.dispose();
  }

  onShow(): void {
    this.visible = true;
    this.showActiveView();
  }

  onHide(): void {
    this.visible = false;
    this.hideActiveView();
  }

  private onWindowFocus = (): void => {
    if (this.disposed || !this.visible) return;
    const now = Date.now();
    if (now - this.lastFocusRefreshMs < 5000) return;
    this.lastFocusRefreshMs = now;
    this.showActiveView();
  };

  private applyAuthState(state: AuthState | null): void {
    if (this.disposed) return;
    const signedIn = state?.status === "signed_in";
    this.authPillEl.classList.toggle("is-signed-in", signedIn);
    this.authPillEl.dataset.authStatus = state?.status ?? "unavailable";
    this.authPillTextEl.textContent = accountPillLabel(state);
    if (signedIn && state) this.authPillEl.title = `Signed in as ${accountDisplayName(state)}`;
    else this.authPillEl.removeAttribute("title");
  }

  private showActiveView(): void {
    if (this.disposed) return;
    if (this.activeSection === "friends") this.listView.onShow();
    else if (this.activeSection === "leaderboards") this.leaderboardView.onShow();
    else this.privacyView.onShow();
  }

  private hideActiveView(): void {
    if (this.disposed) return;
    if (this.activeSection === "friends") this.listView.onHide();
    else if (this.activeSection === "leaderboards") this.leaderboardView.onHide();
  }

  private setSection(section: FriendsSectionId): void {
    if (this.activeSection === section) {
      if (this.visible) this.showActiveView();
      return;
    }
    if (this.visible) this.hideActiveView();
    this.activeSection = section;
    for (const btn of this.tabButtons) {
      const active = btn.dataset.friendsTab === section;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    for (const panel of this.panels) {
      panel.hidden = panel.dataset.friendsPanelSection !== section;
    }
    if (this.visible) this.showActiveView();
  }
}
