import { connectionStatusText } from "../app/status";
import type { AppStore } from "../app/store";

const ICON_CUP = `
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="2" width="1" height="2" fill="currentColor" opacity=".45"/>
    <rect x="5" y="1" width="1" height="2" fill="currentColor" opacity=".3"/>
    <rect x="2" y="5" width="9" height="8" fill="#f1e4cf"/>
    <rect x="3" y="8" width="7" height="3" fill="#fb7185"/>
    <rect x="4" y="9" width="2" height="1" fill="#f6c85f"/>
    <rect x="7" y="9" width="1" height="1" fill="#6b452d"/>
    <rect x="3" y="6" width="7" height="1" fill="#6b452d"/>
    <rect x="11" y="7" width="2" height="1" fill="#f1e4cf"/>
    <rect x="12" y="7" width="1" height="4" fill="#f1e4cf"/>
    <rect x="11" y="10" width="2" height="1" fill="#f1e4cf"/>
    <rect x="2" y="13" width="9" height="1" fill="#101624"/>
  </svg>`;
const ICON_BARS = `
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1" y="12" width="2" height="2" fill="#4fd1c5"/>
    <rect x="4" y="8" width="2" height="6" fill="#f6c85f"/>
    <rect x="7" y="4" width="2" height="10" fill="#fb7185"/>
    <rect x="10" y="9" width="2" height="5" fill="#f6c85f"/>
    <rect x="13" y="11" width="2" height="3" fill="#4fd1c5"/>
    <rect x="1" y="14" width="14" height="1" fill="rgba(255,255,255,.28)"/>
  </svg>`;
const ICON_GEAR = `
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect x="7" y="1" width="2" height="3" fill="currentColor"/>
    <rect x="7" y="12" width="2" height="3" fill="currentColor"/>
    <rect x="1" y="7" width="3" height="2" fill="currentColor"/>
    <rect x="12" y="7" width="3" height="2" fill="currentColor"/>
    <rect x="4" y="4" width="8" height="8" fill="currentColor"/>
    <rect x="6" y="6" width="4" height="4" fill="#101624"/>
    <rect x="7" y="7" width="2" height="2" fill="currentColor"/>
  </svg>`;

export class HomeScreen {
  readonly el: HTMLElement;
  private readonly statusEl: HTMLElement;

  constructor(private readonly store: AppStore) {
    this.el = document.createElement("section");
    this.el.id = "screen-home";
    this.el.className = "screen screen-home";
    this.el.innerHTML = `
      <div class="home-head">
        <div class="home-kicker"><span class="home-kicker-dot"></span> Pixel café ride</div>
        <div class="home-logo">
          <span class="home-mascot" aria-hidden="true">${ICON_CUP}</span>
          <h1>Cafe<span>Ride</span></h1>
        </div>
        <p class="home-sub">Pick a trail, hop on the trainer and ride alongside Cade on the pixel café coast</p>
        <span id="home-status">connecting…</span>
      </div>
      <div class="home-cards">
        <button class="home-card" type="button" data-screen="ride">
          <span class="card-top">
            <span class="card-icon">${ICON_CUP}</span>
            <span class="card-tag">Endless</span>
          </span>
          <span class="card-title">Free Ride</span>
          <span class="card-sub">Jump straight onto the trainer and cruise Pixel Trail with Cade — live stats, postcards and endless biomes.</span>
          <span class="card-cta">Ride now <b>→</b></span>
        </button>
        <button class="home-card" type="button" data-screen="workouts">
          <span class="card-top">
            <span class="card-icon">${ICON_BARS}</span>
            <span class="card-tag">Structured</span>
          </span>
          <span class="card-title">Workouts</span>
          <span class="card-sub">Build your own intervals or pick a preset — ERG holds the target while you focus on the effort.</span>
          <span class="card-cta">Open library <b>→</b></span>
        </button>
        <button class="home-card" type="button" data-screen="settings">
          <span class="card-top">
            <span class="card-icon">${ICON_GEAR}</span>
            <span class="card-tag">Sensors</span>
          </span>
          <span class="card-title">Settings</span>
          <span class="card-sub">Pair your trainer, heart-rate strap and cadence sensor so every ride gets live telemetry.</span>
          <span class="card-cta">Connect gear <b>→</b></span>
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
