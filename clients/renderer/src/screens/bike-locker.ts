// Bike Locker — the rider's personal hub. This step ships the shell, local
// History / Progress and Rider views. Gear, Appearance and Account are added
// later as extra LOCKER_SECTIONS entries + panels; the shell only renders
// sections that actually exist so there are no dead tabs.
import type { ScreenHandle } from "../app/router";
import { HistoryView } from "./bike-locker/history-view";
import { BIKE_LOCKER_ICON } from "./bike-locker/icon";
import { RiderView } from "./bike-locker/rider-view";
import {
  DEFAULT_LOCKER_SECTION,
  LOCKER_SECTIONS,
  type LockerSectionId,
} from "./bike-locker/sections";

export class BikeLockerScreen implements ScreenHandle {
  readonly el: HTMLElement;

  private readonly tabButtons: HTMLButtonElement[] = [];
  private readonly panels: HTMLElement[] = [];
  private readonly history: HistoryView;
  private readonly rider: RiderView;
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
          <p>Your rides, progress and rider details — saved on this device.</p>
        </div>
        <span class="locker-mode"><span class="locker-mode-dot" aria-hidden="true"></span>Local · signed out</span>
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
    this.history = new HistoryView();
    this.rider = new RiderView();
    historyPanel.appendChild(this.history.el);
    riderPanel.appendChild(this.rider.el);

    for (const btn of this.el.querySelectorAll<HTMLButtonElement>(".locker-tab")) {
      this.tabButtons.push(btn);
      const onTabClick = (): void => {
        const id = btn.dataset.lockerTab;
        if (id === "history" || id === "rider") this.setSection(id);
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
  }

  onShow(): void {
    this.visible = true;
    if (this.activeSection === "rider") this.rider.onShow();
    if (this.activeSection === "history") this.history.onShown();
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
  }
}
