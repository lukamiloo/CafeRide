// Pre-ride trail picker: choose a finite Free Ride route by distance / climbing.
import {
  distanceUnitLabel,
  elevationUnitLabel,
  formatDistanceValue,
  formatElevationValue,
  loadPreferences,
} from "../app/preferences";
import { CHARACTER_NAME } from "../game/pixel-trail/world";
import { TRAILS } from "../game/pixel-trail/trails";
import {
  drawElevationProfile,
} from "../game/pixel-trail/trail-profile";
import { renderTrailPreview } from "../game/pixel-trail/trail-preview";
import type { Trail } from "../game/pixel-trail/types";

export interface TrailPickerCallbacks {
  onSelect(trail: Trail): void;
  onHome(): void;
}

export class TrailPicker {
  readonly el: HTMLElement;
  private readonly gridEl: HTMLElement;
  private readonly homeBtn: HTMLButtonElement;
  private readonly homeHandler = (): void => this.callbacks.onHome();

  constructor(private readonly callbacks: TrailPickerCallbacks) {
    this.el = document.createElement("section");
    this.el.id = "trail-picker";
    this.el.className = "trail-picker";
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="trail-picker-inner">
        <div class="trail-picker-top">
          <button class="back" id="trail-picker-home" type="button">‹ Home</button>
          <span class="trail-picker-brand">${CHARACTER_NAME}'s trails</span>
        </div>
        <header class="trail-picker-head">
          <h1>Choose a trail</h1>
          <p>Pick a route by distance and climb.</p>
        </header>
        <div class="trail-picker-grid" id="trail-picker-grid"></div>
      </div>
    `;
    this.gridEl = this.el.querySelector("#trail-picker-grid") as HTMLElement;
    this.homeBtn = this.el.querySelector("#trail-picker-home") as HTMLButtonElement;
    this.homeBtn.addEventListener("click", this.homeHandler);
  }

  dispose(): void {
    this.homeBtn.removeEventListener("click", this.homeHandler);
  }

  show(): void {
    // Idempotent: store/heartbeat updates re-enter sync frequently; rebuilding
    // the cards while already visible would drop :hover and swallow clicks.
    if (!this.el.hidden) return;
    this.renderCards();
    this.el.hidden = false;
  }

  hide(): void {
    this.el.hidden = true;
  }

  refresh(): void {
    if (!this.el.hidden) this.renderCards();
  }

  private renderCards(): void {
    const prefs = loadPreferences();
    const distUnit = distanceUnitLabel(prefs.units);
    const elevUnit = elevationUnitLabel(prefs.units);
    this.gridEl.innerHTML = "";

    for (const trail of TRAILS) {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "trail-choice";
      card.dataset.trail = trail.id;
      card.style.setProperty("--trail-accent", trail.accent);
      card.innerHTML = `
        <span class="trail-choice-preview">
          <canvas class="trail-preview-canvas" width="260" height="180" aria-hidden="true"></canvas>
          <span class="trail-diff trail-diff-${trail.difficulty.toLowerCase()}"></span>
        </span>
        <span class="trail-choice-body">
          <span class="trail-choice-head">
            <span class="trail-choice-name"></span>
            <span class="trail-choice-time"></span>
          </span>
          <span class="trail-choice-tagline"></span>
          <span class="trail-choice-stats">
            <span><b class="js-dist"></b> ${distUnit}</span>
            <span><b class="js-gain"></b> ${elevUnit} climb</span>
            <span><b>${trail.maxGradePct.toFixed(1)}%</b> max grade</span>
          </span>
          <span class="trail-choice-profile">
            <canvas class="trail-profile-canvas" width="360" height="68"
              aria-hidden="true"></canvas>
          </span>
          <span class="trail-choice-cta">Ride this trail <b>→</b></span>
        </span>
      `;
      (card.querySelector(".trail-diff") as HTMLElement).textContent = trail.difficulty;
      (card.querySelector(".trail-choice-name") as HTMLElement).textContent = trail.name;
      (card.querySelector(".trail-choice-time") as HTMLElement).textContent =
        `~${trail.estimatedMin} min`;
      (card.querySelector(".trail-choice-tagline") as HTMLElement).textContent = trail.tagline;
      (card.querySelector(".js-dist") as HTMLElement).textContent = formatDistanceValue(
        trail.distanceM,
        prefs.units,
        1,
      );
      (card.querySelector(".js-gain") as HTMLElement).textContent =
        `+${formatElevationValue(trail.elevationGainM, prefs.units, 0)}`;

      const preview = card.querySelector(".trail-preview-canvas") as HTMLCanvasElement;
      renderTrailPreview(preview, trail);
      const profile = card.querySelector(".trail-profile-canvas") as HTMLCanvasElement;
      drawElevationProfile(profile, trail, { showSections: true, showMarker: false });

      card.addEventListener("click", () => {
        this.callbacks.onSelect(trail);
      });
      this.gridEl.appendChild(card);
    }
  }
}
