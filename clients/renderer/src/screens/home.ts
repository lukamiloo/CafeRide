import { loadPreferences, onPreferencesChange } from "../app/preferences";
import type { AppStore } from "../app/store";
import { BIKE_LOCKER_ICON } from "./bike-locker/icon";
import { drawHomeBackdrop, HOME_BG_HEIGHT, HOME_BG_WIDTH } from "./home-backdrop";
import { pixelWordmarkSvg } from "./home-wordmark";

// Cade — the coffee-cup mascot — as a 24×24 pixel-art head. Used as the app logo.
const CADE_HEAD = `
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <!-- steam -->
    <rect x="7" y="1" width="1" height="2" fill="#f1e4cf" opacity=".5"/>
    <rect x="6" y="3" width="1" height="1" fill="#f1e4cf" opacity=".34"/>
    <rect x="11" y="0" width="1" height="1" fill="#f1e4cf" opacity=".36"/>
    <rect x="12" y="1" width="1" height="2" fill="#f1e4cf" opacity=".46"/>
    <rect x="11" y="3" width="1" height="1" fill="#f1e4cf" opacity=".3"/>
    <rect x="15" y="1" width="1" height="2" fill="#f1e4cf" opacity=".44"/>
    <rect x="16" y="3" width="1" height="1" fill="#f1e4cf" opacity=".3"/>
    <!-- lid -->
    <rect x="11" y="3" width="3" height="2" fill="#101624"/>
    <rect x="12" y="3" width="1" height="2" fill="#6b452d"/>
    <rect x="11" y="3" width="1" height="2" fill="#f6c85f"/>
    <rect x="4" y="5" width="16" height="1" fill="#101624"/>
    <rect x="5" y="5" width="14" height="1" fill="#6b452d"/>
    <rect x="6" y="5" width="5" height="1" fill="#a16a45"/>
    <rect x="3" y="6" width="18" height="1" fill="#101624"/>
    <rect x="4" y="6" width="16" height="1" fill="#6b452d"/>
    <rect x="5" y="6" width="7" height="1" fill="#a16a45"/>
    <!-- cup face -->
    <rect x="4" y="7" width="16" height="5" fill="#101624"/>
    <rect x="5" y="7" width="14" height="5" fill="#f1e4cf"/>
    <rect x="17" y="7" width="2" height="5" fill="#cbb89d"/>
    <rect x="8" y="9" width="2" height="2" fill="#101624"/>
    <rect x="8" y="9" width="1" height="1" fill="#ffffff"/>
    <rect x="14" y="9" width="2" height="2" fill="#101624"/>
    <rect x="14" y="9" width="1" height="1" fill="#ffffff"/>
    <rect x="10" y="11" width="1" height="1" fill="#101624"/>
    <rect x="11" y="11" width="2" height="1" fill="#101624"/>
    <rect x="13" y="11" width="1" height="1" fill="#101624"/>
    <!-- sleeve band -->
    <rect x="4" y="12" width="16" height="1" fill="#101624"/>
    <rect x="5" y="12" width="14" height="1" fill="#4fd1c5"/>
    <rect x="4" y="13" width="16" height="3" fill="#101624"/>
    <rect x="5" y="13" width="14" height="3" fill="#fb7185"/>
    <rect x="17" y="13" width="2" height="3" fill="#d95769"/>
    <rect x="11" y="13" width="3" height="3" fill="#f6c85f"/>
    <rect x="12" y="13" width="1" height="3" fill="#6b452d"/>
    <rect x="7" y="14" width="2" height="1" fill="#4fd1c5"/>
    <rect x="15" y="14" width="1" height="1" fill="#4fd1c5"/>
    <rect x="4" y="16" width="16" height="1" fill="#101624"/>
    <rect x="5" y="16" width="14" height="1" fill="#d95769"/>
    <!-- tapered base -->
    <rect x="5" y="17" width="14" height="2" fill="#101624"/>
    <rect x="6" y="17" width="12" height="2" fill="#f1e4cf"/>
    <rect x="16" y="17" width="2" height="2" fill="#cbb89d"/>
    <rect x="6" y="19" width="12" height="1" fill="#101624"/>
    <rect x="7" y="19" width="10" height="1" fill="#f1e4cf"/>
    <rect x="15" y="19" width="2" height="1" fill="#cbb89d"/>
    <rect x="7" y="20" width="10" height="1" fill="#101624"/>
    <!-- handle -->
    <rect x="20" y="9" width="3" height="1" fill="#101624"/>
    <rect x="22" y="9" width="1" height="8" fill="#101624"/>
    <rect x="20" y="16" width="3" height="1" fill="#101624"/>
    <rect x="20" y="10" width="2" height="1" fill="#f1e4cf"/>
    <rect x="21" y="10" width="1" height="6" fill="#f1e4cf"/>
    <rect x="20" y="15" width="2" height="1" fill="#f1e4cf"/>
    <rect x="21" y="12" width="1" height="3" fill="#cbb89d"/>
  </svg>`;

const ICON_BIKE = `
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1" y="9" width="6" height="1" fill="currentColor"/>
    <rect x="1" y="12" width="6" height="1" fill="currentColor"/>
    <rect x="1" y="10" width="1" height="2" fill="currentColor" opacity=".65"/>
    <rect x="6" y="10" width="1" height="2" fill="currentColor" opacity=".65"/>
    <rect x="9" y="9" width="6" height="1" fill="currentColor"/>
    <rect x="9" y="12" width="6" height="1" fill="currentColor"/>
    <rect x="9" y="10" width="1" height="2" fill="currentColor" opacity=".65"/>
    <rect x="14" y="10" width="1" height="2" fill="currentColor" opacity=".65"/>
    <rect x="4" y="7" width="1" height="2" fill="#fb7185"/>
    <rect x="5" y="6" width="5" height="1" fill="#fb7185"/>
    <rect x="7" y="7" width="1" height="3" fill="#f6c85f"/>
    <rect x="9" y="7" width="1" height="2" fill="#f6c85f"/>
    <rect x="10" y="6" width="3" height="1" fill="#4fd1c5"/>
    <rect x="12" y="7" width="1" height="2" fill="#4fd1c5"/>
    <rect x="6" y="4" width="3" height="1" fill="#f6c85f"/>
  </svg>`;
const ICON_BARS = `
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect x="2" y="11" width="2" height="3" fill="#60a5fa"/>
    <rect x="5" y="8" width="2" height="6" fill="#4fd1c5"/>
    <rect x="8" y="4" width="2" height="10" fill="#f6c85f"/>
    <rect x="11" y="9" width="2" height="5" fill="#fb7185"/>
    <rect x="1" y="14" width="14" height="1" fill="rgba(255,255,255,.22)"/>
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
const ICON_FRIENDS = `
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <rect x="1" y="4" width="5" height="4" fill="currentColor"/>
    <rect x="2" y="8" width="3" height="4" fill="currentColor" opacity=".7"/>
    <rect x="10" y="4" width="5" height="4" fill="currentColor"/>
    <rect x="11" y="8" width="3" height="4" fill="currentColor" opacity=".7"/>
    <rect x="2" y="3" width="3" height="1" fill="#f6c85f"/>
    <rect x="11" y="3" width="3" height="1" fill="#4fd1c5"/>
  </svg>`;

export class HomeScreen {
  readonly el: HTMLElement;
  private readonly statusEl: HTMLElement;
  private readonly greetingEl: HTMLElement;

  // Attract-mode trail reel (shared Pixel Trail renderer).
  private readonly bgCanvas: HTMLCanvasElement;
  private readonly bgCtx: CanvasRenderingContext2D;
  private readonly bgBuffer: HTMLCanvasElement;
  private readonly reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  private reducedMotion = this.reducedQuery.matches;
  private appearance = loadPreferences().appearance;
  private visible = false;
  private bgRaf = 0;
  private bgLast = 0;
  private bgLastDraw = 0;
  private bgT = 0;
  private readonly disposers: Array<() => void> = [];

  constructor(private readonly store: AppStore) {
    this.el = document.createElement("section");
    this.el.id = "screen-home";
    this.el.className = "screen screen-home";
    this.el.innerHTML = `
      <canvas class="home-bg" id="home-bg" width="${HOME_BG_WIDTH}" height="${HOME_BG_HEIGHT}"
        aria-hidden="true"></canvas>
      <div class="home-scrim" aria-hidden="true"></div>
      <div class="home-head">
        <div class="home-greeting" id="home-greeting" hidden></div>
        <div class="home-lockup">
          <span class="home-cade" aria-hidden="true">${CADE_HEAD}</span>
          <div class="home-wordmark">
            <span class="home-kicker">Indoor cycling, freshly brewed</span>
            <h1 class="home-title">${pixelWordmarkSvg()}<span class="home-title-sr">CafeRide</span></h1>
          </div>
        </div>
        <p class="home-tagline">Spin, sip, repeat.</p>
      </div>
      <div class="home-cards">
        <button class="home-card" type="button" data-screen="ride">
          <span class="card-icon">${ICON_BIKE}</span>
          <span class="card-copy">
            <span class="card-title">Free Ride</span>
            <span class="card-sub">Endless trail with Cade</span>
          </span>
          <span class="card-arrow" aria-hidden="true">→</span>
        </button>
        <button class="home-card" type="button" data-screen="workouts">
          <span class="card-icon">${ICON_BARS}</span>
          <span class="card-copy">
            <span class="card-title">Workouts</span>
            <span class="card-sub">Structured sessions</span>
          </span>
          <span class="card-arrow" aria-hidden="true">→</span>
        </button>
        <button class="home-card" type="button" data-screen="bike-locker">
          <span class="card-icon">${BIKE_LOCKER_ICON}</span>
          <span class="card-copy">
            <span class="card-title">Bike Locker</span>
            <span class="card-sub">Rider, gear &amp; ride history</span>
          </span>
          <span class="card-arrow" aria-hidden="true">→</span>
        </button>
        <button class="home-card" type="button" data-screen="settings">
          <span class="card-icon">${ICON_GEAR}</span>
          <span class="card-copy">
            <span class="card-title">Settings</span>
            <span class="card-sub">Graphics, ride &amp; sensors</span>
          </span>
          <span class="card-arrow" aria-hidden="true">→</span>
        </button>
        <button class="home-card" type="button" data-screen="friends">
          <span class="card-icon">${ICON_FRIENDS}</span>
          <span class="card-copy">
            <span class="card-title">Friends</span>
            <span class="card-sub">Friends &amp; leaderboards</span>
          </span>
          <span class="card-arrow" aria-hidden="true">→</span>
        </button>
      </div>
      <div class="home-foot">
        <span id="home-status">connecting…</span>
      </div>
    `;
    this.statusEl = this.el.querySelector("#home-status") as HTMLElement;
    this.greetingEl = this.el.querySelector("#home-greeting") as HTMLElement;
    this.bgCanvas = this.el.querySelector("#home-bg") as HTMLCanvasElement;
    const bgCtx = this.bgCanvas.getContext("2d");
    if (!bgCtx) throw new Error("2d canvas context unavailable");
    this.bgCtx = bgCtx;
    this.bgCtx.imageSmoothingEnabled = false;
    this.bgBuffer = document.createElement("canvas");
    this.bgBuffer.width = HOME_BG_WIDTH;
    this.bgBuffer.height = HOME_BG_HEIGHT;
    this.renderBackdrop();
    const onReducedMotionChange = (ev: MediaQueryListEvent): void => {
      this.reducedMotion = ev.matches;
      if (this.reducedMotion) this.stopBackdrop();
      this.renderBackdrop();
      if (!this.reducedMotion && this.visible) this.startBackdrop();
    };
    this.reducedQuery.addEventListener("change", onReducedMotionChange);
    this.disposers.push(() =>
      this.reducedQuery.removeEventListener("change", onReducedMotionChange),
    );
    const onVisibilityChange = (): void => {
      if (document.hidden) {
        this.stopBackdrop();
        return;
      }
      if (this.visible) this.startBackdrop();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    this.disposers.push(() =>
      document.removeEventListener("visibilitychange", onVisibilityChange),
    );

    this.disposers.push(
      store.watch(["connected", "sourceConnected", "sensorCount"], () => this.update()),
      onPreferencesChange((prefs) => {
        this.appearance = prefs.appearance;
        this.updateGreeting();
        if (this.visible) this.renderBackdrop();
      }),
    );
    this.updateGreeting();
    this.update();
  }

  dispose(): void {
    this.visible = false;
    this.stopBackdrop();
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  onShow(): void {
    this.visible = true;
    this.startBackdrop();
  }

  onHide(): void {
    this.visible = false;
    this.stopBackdrop();
  }

  private renderBackdrop(): void {
    drawHomeBackdrop(
      this.bgCtx,
      this.bgT,
      this.reducedMotion,
      this.appearance,
      this.bgBuffer,
    );
  }

  private startBackdrop(): void {
    if (this.bgRaf !== 0) return;
    this.renderBackdrop();
    if (this.reducedMotion) return;
    this.bgLast = performance.now();
    this.bgRaf = requestAnimationFrame(this.backdropFrame);
  }

  private stopBackdrop(): void {
    if (this.bgRaf !== 0) {
      cancelAnimationFrame(this.bgRaf);
      this.bgRaf = 0;
    }
  }

  private backdropFrame = (now: number): void => {
    if (!this.visible || this.reducedMotion) {
      this.stopBackdrop();
      return;
    }
    this.bgRaf = requestAnimationFrame(this.backdropFrame);
    const dt = Math.min(0.1, Math.max(0, (now - this.bgLast) / 1000));
    this.bgLast = now;
    if (document.hidden) return;
    this.bgT += dt;
    if (now - this.bgLastDraw < 32) return;
    this.bgLastDraw = now;
    this.renderBackdrop();
  };

  private updateGreeting(): void {
    const name = loadPreferences().riderName.trim();
    this.greetingEl.hidden = name === "";
    this.greetingEl.textContent = name ? `Welcome back, ${name}` : "";
  }

  private update(): void {
    const state = this.store.state;
    let label = "Connecting…";
    if (state.connected) {
      if (!state.sourceConnected) {
        label = "Waiting for sensors";
      } else {
        const n = state.sensorCount;
        label = n > 0 ? `Ready · ${n} sensor${n === 1 ? "" : "s"}` : "Ready";
      }
    }
    this.statusEl.textContent = label;
    this.statusEl.classList.toggle("connected", state.connected && state.sourceConnected);
  }
}
