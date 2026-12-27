// Bike Locker — the rider's personal hub. Ships the shell, local History /
// Progress, Rider, Gear (bikes/shoes/trainers with mileage + cloud sync),
// Appearance (rider/bike colour customisation) and the Account tab (sign in /
// create account / cloud profile, backed by the main-process auth bridge).
// Tabs/panels are generated from LOCKER_SECTIONS so only implemented sections
// exist (no dead tabs).
import type { AuthState, CaferideAuthBridge } from "../../../desktop/electron/auth-contract";
import { localAuthBridge } from "../app/auth-bridge";
import type { ScreenHandle } from "../app/router";
import { AccountView } from "./bike-locker/account-view";
import { accountDisplayName, accountPillLabel } from "./bike-locker/account-model";
import { AppearanceView } from "./bike-locker/appearance-view";
import { GearView } from "./bike-locker/gear-view";
import { HistoryView } from "./bike-locker/history-view";
import { BIKE_LOCKER_ICON } from "./bike-locker/icon";
import { RiderView } from "./bike-locker/rider-view";
import {
  DEFAULT_LOCKER_SECTION,
  LOCKER_SECTIONS,
  isLockerSectionId,
  type LockerSectionId,
} from "./bike-locker/sections";

export class BikeLockerScreen implements ScreenHandle {
  readonly el: HTMLElement;

  private readonly tabButtons: HTMLButtonElement[] = [];
  private readonly panels: HTMLElement[] = [];
  private readonly history: HistoryView;
  private readonly rider: RiderView;
  private readonly gear: GearView;
  private readonly appearance: AppearanceView;
  private readonly account: AccountView;
  private readonly authBridge: CaferideAuthBridge | null;
  private readonly authPillEl: HTMLElement;
  private readonly authPillTextEl: HTMLElement;
  private activeSection: LockerSectionId = DEFAULT_LOCKER_SECTION;
  private visible = false;
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor() {
    this.el = document.createElement("section");
    this.el.id = "screen-bike-locker";
    this.el.className = "screen screen-bike-locker";
    this.el.hidden = true;

    const tabsHtml = LOCKER_SECTIONS.map(
      (section, index) => `
        <button class="locker-tab${index === 0 ? " active" : ""}" type="button" role="tab"
          id="locker-tab-${section.id}" aria-controls="locker-panel-${section.id}"
          aria-selected="${index === 0 ? "true" : "false"}" data-locker-tab="${section.id}"
          tabindex="${index === 0 ? "0" : "-1"}">
          <span class="locker-tab-title">${section.title}</span>
          <small>${section.hint}</small>
        </button>`,
    ).join("");
    const panelsHtml = LOCKER_SECTIONS.map(
      (section, index) => `
        <section class="locker-panel" id="locker-panel-${section.id}" role="tabpanel"
          aria-labelledby="locker-tab-${section.id}" data-locker-panel="${section.id}"${
            index === 0 ? "" : " hidden"
          }></section>`,
    ).join("");

    this.el.innerHTML = `
      <div class="bar">
        <button class="back" type="button" data-screen="home">‹ Home</button>
        <span class="spacer"></span>
        <span class="muted">Bike Locker</span>
      </div>
      <header class="locker-head">
        <div class="locker-heading">
          <h1><span class="locker-head-icon" aria-hidden="true">${BIKE_LOCKER_ICON}</span>Bike Locker</h1>
          <p>Your rides, progress and rider profile — saved on this device.</p>
        </div>
        <span class="locker-mode" data-auth-pill data-auth-status="signed_out">
          <span class="locker-mode-dot" aria-hidden="true"></span>
          <span class="locker-mode-text" data-auth-pill-text aria-live="polite">Local · signed out</span>
        </span>
      </header>
      <div class="locker-shell">
        <nav class="locker-nav" role="tablist" aria-label="Bike Locker sections" aria-orientation="vertical">
          ${tabsHtml}
        </nav>
        <div class="locker-panels">
          ${panelsHtml}
        </div>
      </div>
    `;

    const historyPanel = this.el.querySelector('[data-locker-panel="history"]') as HTMLElement;
    const riderPanel = this.el.querySelector('[data-locker-panel="rider"]') as HTMLElement;
    const gearPanel = this.el.querySelector('[data-locker-panel="gear"]') as HTMLElement;
    const appearancePanel = this.el.querySelector(
      '[data-locker-panel="appearance"]',
    ) as HTMLElement;
    const accountPanel = this.el.querySelector('[data-locker-panel="account"]') as HTMLElement;
    this.history = new HistoryView();
    this.rider = new RiderView();
    this.gear = new GearView();
    this.appearance = new AppearanceView();
    this.account = new AccountView();
    historyPanel.appendChild(this.history.el);
    riderPanel.appendChild(this.rider.el);
    gearPanel.appendChild(this.gear.el);
    appearancePanel.appendChild(this.appearance.el);
    accountPanel.appendChild(this.account.el);

    this.authPillEl = this.el.querySelector("[data-auth-pill]") as HTMLElement;
    this.authPillTextEl = this.el.querySelector("[data-auth-pill-text]") as HTMLElement;

    for (const btn of this.el.querySelectorAll<HTMLButtonElement>(".locker-tab")) {
      this.tabButtons.push(btn);
      const onTabClick = (): void => {
        const id = btn.dataset.lockerTab;
        if (isLockerSectionId(id)) this.setSection(id);
      };
      btn.addEventListener("click", onTabClick);
      this.disposers.push(() => btn.removeEventListener("click", onTabClick));
    }
    for (const section of LOCKER_SECTIONS) {
      this.panels.push(
        this.el.querySelector(`[data-locker-panel="${section.id}"]`) as HTMLElement,
      );
    }

    const nav = this.el.querySelector(".locker-nav") as HTMLElement;
    const onNavKeydown = (ev: KeyboardEvent): void => {
      const order = LOCKER_SECTIONS.map((section) => section.id);
      const current = order.indexOf(this.activeSection);
      let next = current;
      if (ev.key === "ArrowDown" || ev.key === "ArrowRight") next = (current + 1) % order.length;
      else if (ev.key === "ArrowUp" || ev.key === "ArrowLeft") {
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

    // Account state drives the header pill ("Local · signed out" vs
    // "Signed in · <name>") and the Rider tab's sync note. The Account view
    // keeps its own subscription for forms/profile; both are cleaned up here.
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
            // Keep the signed-out pill; the Account tab explains unavailable.
          });
      } catch {
        // Keep the signed-out pill.
      }
    }

    // Refresh ride history when the window regains focus (cheap no-op if a
    // refresh just ran or the screen is hidden).
    window.addEventListener("focus", this.onWindowFocus);
    this.disposers.push(() => window.removeEventListener("focus", this.onWindowFocus));
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.history.dispose();
    this.rider.dispose();
    this.gear.dispose();
    this.appearance.dispose();
    this.account.dispose();
  }

  onShow(): void {
    this.visible = true;
    if (this.activeSection === "rider") this.rider.onShow();
    if (this.activeSection === "history") this.history.onShown();
    if (this.activeSection === "gear") this.gear.onShow();
    if (this.activeSection === "appearance") this.appearance.onShow();
    if (this.activeSection === "account") this.account.onShow();
    // Refresh on every entry so a ride finished since last visit appears
    // without restarting the app; the active section selection is preserved.
    void this.history.refresh();
  }

  onHide(): void {
    this.visible = false;
  }

  private onWindowFocus = (): void => {
    if (this.disposed || !this.visible) return;
    this.history.refreshIfStale(3000);
  };

  private applyAuthState(state: AuthState | null): void {
    if (this.disposed) return;
    const signedIn = state?.status === "signed_in";
    this.authPillEl.classList.toggle("is-signed-in", signedIn);
    this.authPillEl.dataset.authStatus = state?.status ?? "unavailable";
    this.authPillTextEl.textContent = accountPillLabel(state);
    if (signedIn && state) this.authPillEl.title = `Signed in as ${accountDisplayName(state)}`;
    else this.authPillEl.removeAttribute("title");
    this.rider.setAuthState(state);
  }

  private setSection(section: LockerSectionId): void {
    this.activeSection = section;
    for (const btn of this.tabButtons) {
      const active = btn.dataset.lockerTab === section;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
      btn.tabIndex = active ? 0 : -1;
    }
    for (const panel of this.panels) {
      panel.hidden = panel.dataset.lockerPanel !== section;
    }
    if (section === "history") this.history.onShown();
    if (section === "rider") this.rider.onShow();
    if (section === "gear") this.gear.onShow();
    if (section === "appearance") this.appearance.onShow();
    if (section === "account") this.account.onShow();
  }
}
