import { connectionStatusText } from "../app/status";
import type { AppStore } from "../app/store";

export class HomeScreen {
  readonly el: HTMLElement;
  private readonly statusEl: HTMLElement;

  constructor(private readonly store: AppStore) {
    this.el = document.createElement("section");
    this.el.id = "screen-home";
    this.el.className = "screen";
    this.el.innerHTML = `
      <div class="home-head">
        <h1>CafeRide</h1>
        <p class="home-sub">Indoor cycling trainer dashboard</p>
        <span id="home-status">connecting…</span>
      </div>
      <div class="home-cards">
        <button class="home-card" type="button" data-screen="ride">
          <span class="card-icon">▶</span>
          <span class="card-title">Free Ride</span>
          <span class="card-sub">Jump straight onto the trainer</span>
        </button>
        <button class="home-card" type="button" data-screen="workouts">
          <span class="card-icon">☰</span>
          <span class="card-title">Workouts</span>
          <span class="card-sub">Create or select a structured ERG workout</span>
        </button>
        <button class="home-card" type="button" data-screen="settings">
          <span class="card-icon">⚙</span>
          <span class="card-title">Settings</span>
          <span class="card-sub">Sensors &amp; connections</span>
        </button>
      </div>
    `;
    this.statusEl = this.el.querySelector("#home-status") as HTMLElement;
    store.subscribe(() => this.update());
    this.update();
  }

  private update(): void {
    const state = this.store.state;
    this.statusEl.textContent = connectionStatusText(state);
    this.statusEl.classList.toggle("connected", state.connected);
  }
}
