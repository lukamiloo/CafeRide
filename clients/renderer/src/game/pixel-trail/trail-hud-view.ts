// DOM/HUD view for the Free Ride game. Owns the game card's elements and all
// text/innerHTML/class/style presentation so the PixelTrail controller only
// orchestrates the session, telemetry, canvas and IPC. Exposes intent methods
// plus the buttons/slots wired by RideScreen.
import { formatClock } from "../../app/format";
import {
  distanceUnitLabel,
  elevationUnitLabel,
  formatDistanceValue,
  formatElevationValue,
  formatSpeedValue,
  speedUnitLabel,
  type UserPreferences,
} from "../../app/preferences";
import { connectionStatusText } from "../../app/status";
import type { AppState } from "../../app/store";
import { stampSvg } from "./biomes";
import { trailTemplate } from "./trail-template";
import { drawElevationProfile } from "./trail-profile";
import type { Trail, WorldInfo } from "./types";
import {
  CHARACTER_NAME,
  effortColorForPower,
  hrColorForBpm,
  LANDMARK_M,
  milestoneMessage,
  rewardForLevel,
  STAMP_SLOTS,
  XP_PER_LEVEL,
} from "./world";

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

// Snapshot of the smoothed rider telemetry the HUD displays.
export interface HudTelemetry {
  powerW: number;
  cadenceRpm: number;
  heartRateBpm: number | null;
  speedMps: number;
}

export class TrailHudView {
  readonly el: HTMLElement;
  readonly canvas: HTMLCanvasElement;
  // Placeholder inside the game stage where RideScreen mounts the ERG control
  // pod (and future workout controls can reuse the same slot).
  readonly ergSlot: HTMLElement;
  // In-frame Free Ride menu pieces wired by RideScreen: back to Home and the
  // slot where the pop-out HUD button mounts.
  readonly homeBtn: HTMLButtonElement;
  readonly trailsBtn: HTMLButtonElement;
  readonly finishTrailsBtn: HTMLButtonElement;
  readonly finishHomeBtn: HTMLButtonElement;
  readonly hudSlot: HTMLElement;

  private readonly biomeIconEl: HTMLElement;
  private readonly biomeKickerEl: HTMLElement;
  private readonly biomeNameEl: HTMLElement;
  private readonly beanCountEl: HTMLElement;
  private readonly passTitleEl: HTMLElement;
  private readonly xpTextEl: HTMLElement;
  private readonly xpFillEl: HTMLElement;
  private readonly passNextEl: HTMLElement;
  private readonly mugEl: HTMLElement;
  private readonly mugFillEl: HTMLElement;
  private readonly nextLandmarkEl: HTMLElement;
  private readonly postcardCountEl: HTMLElement;
  private readonly stampRowEl: HTMLElement;
  private readonly biomeFillEl: HTMLElement;
  private readonly biomePctEl: HTMLElement;
  private readonly toastEl: HTMLElement;
  private readonly offlineEl: HTMLElement;
  private readonly statPowerEl: HTMLElement;
  private readonly statHrEl: HTMLElement;
  private readonly statCadenceEl: HTMLElement;
  private readonly statSpeedEl: HTMLElement;
  private readonly statDistEl: HTMLElement;
  private readonly statSpeedUnitEl: HTMLElement;
  private readonly statDistUnitEl: HTMLElement;
  private readonly barPowerEl: HTMLElement;
  private readonly barHrEl: HTMLElement;
  private readonly barCadenceEl: HTMLElement;
  private readonly barSpeedEl: HTMLElement;
  private readonly barDistEl: HTMLElement;
  private readonly statGradeEl: HTMLElement;
  private readonly barGradeEl: HTMLElement;
  private readonly gradeStatEl: HTMLElement;
  private readonly telemetryEl: HTMLElement;
  private readonly powerStatEl: HTMLElement;
  private readonly hrStatEl: HTMLElement;
  private readonly targetMarkerEl: HTMLElement;
  private readonly connDotEl: HTMLElement;
  private readonly connTextEl: HTMLElement;
  private readonly finishChipEl: HTMLElement;
  private readonly elevNameEl: HTMLElement;
  private readonly elevKmEl: HTMLElement;
  private readonly elevGainEl: HTMLElement;
  private readonly elevGradeEl: HTMLElement;
  private readonly elevNextEl: HTMLElement;
  private readonly elevCanvas: HTMLCanvasElement;
  private readonly finishEl: HTMLElement;
  private readonly finishNameEl: HTMLElement;
  private readonly finishTaglineEl: HTMLElement;
  private readonly finishDistEl: HTMLElement;
  private readonly finishClimbEl: HTMLElement;
  private readonly finishTimeEl: HTMLElement;
  private readonly finishPostcardsEl: HTMLElement;
  private readonly finishAgainBtn: HTMLButtonElement;
  private readonly finishLoopBtn: HTMLButtonElement;
  private readonly loopBtn: HTMLButtonElement;

  private lastTrailKey = "";
  private lastStampKey = "";
  private lastSectionKey = "";
  private lastMilestoneCount = 0;
  private toastTimer: number | undefined;
  private rideAgainHandler: (() => void) | null = null;
  private loopToggleHandler: (() => void) | null = null;
  private finishLoopHandler: (() => void) | null = null;

  constructor() {
    this.el = document.createElement("section");
    this.el.id = "free-ride-trail";
    this.el.className = "trail-card";
    this.el.dataset.character = CHARACTER_NAME;
    this.el.hidden = true;
    this.el.innerHTML = trailTemplate();

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.canvas = q<HTMLCanvasElement>("#trail-canvas");
    this.biomeIconEl = q("#trail-biome-icon");
    this.biomeKickerEl = q("#trail-biome-kicker");
    this.biomeNameEl = q("#trail-biome-name");
    this.beanCountEl = q("#trail-bean-count");
    this.passTitleEl = q("#trail-pass-title");
    this.xpTextEl = q("#trail-xp-text");
    this.xpFillEl = q("#trail-xp-fill");
    this.passNextEl = q("#trail-pass-next");
    this.mugEl = q("#trail-mug");
    this.mugFillEl = q("#trail-mug-fill");
    this.nextLandmarkEl = q("#trail-next-landmark");
    this.postcardCountEl = q("#trail-postcard-count");
    this.stampRowEl = q("#trail-stamp-row");
    this.biomeFillEl = q("#trail-biome-fill");
    this.biomePctEl = q("#trail-biome-pct");
    this.toastEl = q("#trail-toast");
    this.offlineEl = q("#trail-offline");
    this.ergSlot = q("#trail-erg-slot");
    this.statPowerEl = q("#trail-stat-power");
    this.statHrEl = q("#trail-stat-hr");
    this.statCadenceEl = q("#trail-stat-cadence");
    this.statSpeedEl = q("#trail-stat-speed");
    this.statDistEl = q("#trail-stat-dist");
    this.statSpeedUnitEl = q("#trail-speed-unit");
    this.statDistUnitEl = q("#trail-dist-unit");
    this.barPowerEl = q("#trail-bar-power");
    this.barHrEl = q("#trail-bar-hr");
    this.barCadenceEl = q("#trail-bar-cadence");
    this.barSpeedEl = q("#trail-bar-speed");
    this.barDistEl = q("#trail-bar-dist");
    this.statGradeEl = q("#trail-stat-grade");
    this.barGradeEl = q("#trail-bar-grade");
    this.gradeStatEl = q(".trail-stat.grade");
    this.telemetryEl = q("#trail-telemetry");
    this.powerStatEl = q(".trail-stat.power");
    this.hrStatEl = q(".trail-stat.hr");
    this.targetMarkerEl = q("#trail-bar-target");
    this.connDotEl = q("#trail-conn-dot");
    this.connTextEl = q("#trail-conn-text");
    this.homeBtn = q<HTMLButtonElement>("#trail-home-btn");
    this.hudSlot = q("#trail-hud-slot");
    this.trailsBtn = q<HTMLButtonElement>("#trail-trails-btn");
    this.finishChipEl = q("#trail-finish-chip");
    this.elevNameEl = q("#trail-elev-name");
    this.elevKmEl = q("#trail-elev-km");
    this.elevGainEl = q("#trail-elev-gain");
    this.elevGradeEl = q("#trail-elev-grade");
    this.elevNextEl = q("#trail-elev-next");
    this.elevCanvas = q<HTMLCanvasElement>("#trail-elev-canvas");
    this.finishEl = q("#trail-finish");
    this.finishNameEl = q("#trail-finish-name");
    this.finishTaglineEl = q("#trail-finish-tagline");
    this.finishDistEl = q("#trail-finish-dist");
    this.finishClimbEl = q("#trail-finish-climb");
    this.finishTimeEl = q("#trail-finish-time");
    this.finishPostcardsEl = q("#trail-finish-postcards");
    this.finishAgainBtn = q<HTMLButtonElement>("#trail-finish-again");
    this.finishLoopBtn = q<HTMLButtonElement>("#trail-finish-loop");
    this.finishTrailsBtn = q("#trail-finish-trails");
    this.finishHomeBtn = q("#trail-finish-home");
    this.loopBtn = q<HTMLButtonElement>("#trail-loop-toggle");
  }

  onRideAgain(handler: () => void): void {
    if (this.rideAgainHandler) {
      this.finishAgainBtn.removeEventListener("click", this.rideAgainHandler);
    }
    this.rideAgainHandler = handler;
    this.finishAgainBtn.addEventListener("click", handler);
  }

  onLoopToggle(handler: () => void): void {
    if (this.loopToggleHandler) {
      this.loopBtn.removeEventListener("click", this.loopToggleHandler);
    }
    this.loopToggleHandler = handler;
    this.loopBtn.addEventListener("click", handler);
  }

  onFinishLoop(handler: () => void): void {
    if (this.finishLoopHandler) {
      this.finishLoopBtn.removeEventListener("click", this.finishLoopHandler);
    }
    this.finishLoopHandler = handler;
    this.finishLoopBtn.addEventListener("click", handler);
  }

  setLoop(enabled: boolean): void {
    this.loopBtn.textContent = enabled ? "LOOP: ON" : "LOOP: OFF";
    this.loopBtn.setAttribute("aria-pressed", String(enabled));
    this.loopBtn.classList.toggle("on", enabled);
  }

  dispose(): void {
    this.hideToast();
    if (this.rideAgainHandler) {
      this.finishAgainBtn.removeEventListener("click", this.rideAgainHandler);
      this.rideAgainHandler = null;
    }
    if (this.loopToggleHandler) {
      this.loopBtn.removeEventListener("click", this.loopToggleHandler);
      this.loopToggleHandler = null;
    }
    if (this.finishLoopHandler) {
      this.finishLoopBtn.removeEventListener("click", this.finishLoopHandler);
      this.finishLoopHandler = null;
    }
  }

  applyUnits(prefs: UserPreferences): void {
    this.statSpeedUnitEl.textContent = speedUnitLabel(prefs.units);
    this.statDistUnitEl.textContent = distanceUnitLabel(prefs.units);
  }

  setVisible(visible: boolean): void {
    this.el.hidden = !visible;
  }

  updateConnection(state: AppState): void {
    const online = state.connected && state.sourceConnected;
    this.connTextEl.textContent = connectionStatusText(state);
    this.connDotEl.classList.toggle("online", online);
    this.connDotEl.classList.toggle("offline", !online);
  }

  setOffline(online: boolean): void {
    this.offlineEl.hidden = online;
    this.el.classList.toggle("trail-card-offline", !online);
  }

  // Clear per-ride HUD caches so the next ride re-renders stamps/header and
  // doesn't replay stale section/milestone announcements.
  resetRideState(): void {
    this.lastMilestoneCount = 0;
    this.lastTrailKey = "";
    this.lastStampKey = "";
    this.lastSectionKey = "";
    this.hideToast();
  }

  hideFinish(): void {
    this.finishEl.hidden = true;
    this.el.classList.remove("trail-card-finished");
  }

  showFinish(
    trail: Trail,
    info: WorldInfo,
    elapsedS: number,
    prefs: UserPreferences,
  ): void {
    const units = prefs.units;
    this.finishNameEl.textContent = trail.name;
    this.finishTaglineEl.textContent = trail.tagline;
    this.finishDistEl.textContent = `${formatDistanceValue(trail.distanceM, units, 1)} ${distanceUnitLabel(units)}`;
    this.finishClimbEl.textContent = `+${formatElevationValue(trail.elevationGainM, units, 0)} ${elevationUnitLabel(units)}`;
    this.finishTimeEl.textContent = formatClock(elapsedS);
    this.finishPostcardsEl.textContent = String(info.postcardCount);
    this.hideToast();
    this.finishEl.hidden = false;
    this.el.classList.add("trail-card-finished");
    this.finishAgainBtn.focus();
  }

  updateRoute(
    info: WorldInfo,
    distanceM: number,
    prefs: UserPreferences,
    lap = 1,
  ): void {
    const b = info.biome;
    const trail = info.trail;
    this.biomeKickerEl.textContent = `${CHARACTER_NAME.toUpperCase()} RIDES · ${trail.difficulty.toUpperCase()}`;
    this.biomeNameEl.textContent = trail.name.toUpperCase();
    if (this.lastTrailKey !== trail.id) {
      this.lastTrailKey = trail.id;
      this.biomeIconEl.innerHTML = stampSvg(b);
      this.lastStampKey = "";
    }
    this.beanCountEl.textContent = String(info.beans);

    this.passTitleEl.textContent = `TRAIL PASS · LV ${info.level}`;
    this.xpTextEl.textContent = `${info.xpInLevel} / ${XP_PER_LEVEL} XP`;
    const levelPct = (info.xpInLevel / XP_PER_LEVEL) * 100;
    this.xpFillEl.style.width = `${levelPct.toFixed(1)}%`;
    // The coffee mug fills with progress toward the next Trail Pass level.
    this.mugFillEl.style.height = `${levelPct.toFixed(1)}%`;
    this.mugEl.setAttribute(
      "aria-label",
      `Ride mug: ${Math.round(levelPct)}% toward next Trail Pass reward`,
    );
    this.mugEl.classList.toggle("trail-mug-full", levelPct >= 96);
    this.passNextEl.textContent = `NEXT: ${rewardForLevel(info.level).toUpperCase()}`;

    const units = prefs.units;
    const distUnit = distanceUnitLabel(units);
    const lm = Math.ceil(info.nextLandmarkM);
    this.nextLandmarkEl.textContent =
      info.remainingM <= 0.01 ? "FINISH" : lm >= 1000 ? "1.0 KM" : `${lm} M`;

    this.postcardCountEl.textContent = String(info.postcardCount);

    // District/section transitions: announce the new area as the rider reaches
    // it, reinforcing that the route is a finite map of places.
    const secIdx = trail.sections.indexOf(info.section);
    const secKey = `${trail.id}:${secIdx}`;
    if (this.lastSectionKey !== secKey) {
      const hadSection = this.lastSectionKey !== "";
      this.lastSectionKey = secKey;
      if (hadSection) {
        const climbHint =
          info.section.maxGradePct >= 1.2
            ? ` · CLIMB ${info.section.maxGradePct.toFixed(1)}%`
            : "";
        this.showToast(`NOW ENTERING · ${info.section.name.toUpperCase()}${climbHint}`);
      }
    }

    const stampKey = `${trail.id}:${info.postcardCount}`;
    if (stampKey !== this.lastStampKey) {
      this.lastStampKey = stampKey;
      let html = "";
      const startIdx = Math.max(0, info.postcardCount - STAMP_SLOTS);
      for (let i = 0; i < STAMP_SLOTS; i++) {
        const idx = startIdx + i;
        if (idx < info.postcardCount) {
          html += `<span class="trail-stamp filled" title="Postcard #${idx + 1}">${stampSvg(
            b,
          )}</span>`;
        } else {
          html += '<span class="trail-stamp empty"></span>';
        }
      }
      this.stampRowEl.innerHTML = html;
    }

    this.biomeFillEl.style.width = `${(info.p * 100).toFixed(1)}%`;
    this.biomePctEl.textContent = `${Math.round(info.p * 100)}%`;
    this.finishChipEl.textContent = `FINISH AT ${formatDistanceValue(
      trail.distanceM,
      units,
      1,
    )} ${distUnit}`.toUpperCase();
    this.updateElevationPanel(info, distanceM, prefs, lap);
  }

  updateTelemetry(
    info: WorldInfo,
    distanceM: number,
    prefs: UserPreferences,
    telemetry: HudTelemetry,
    ergTargetW: number | null,
  ): void {
    // In-world telemetry stats (smoothed values, transform-scaled bars).
    const hr = telemetry.heartRateBpm;
    const powerColor = effortColorForPower(telemetry.powerW);
    const hrColor = hrColorForBpm(hr);
    this.powerStatEl.style.setProperty("--stat-color", powerColor);
    this.hrStatEl.style.setProperty("--stat-color", hrColor);
    if (hr !== null && hr > 0) {
      this.telemetryEl.style.setProperty("--beat-s", `${(60 / hr).toFixed(3)}s`);
      this.telemetryEl.classList.add("has-hr");
    } else {
      this.telemetryEl.classList.remove("has-hr");
    }

    this.statPowerEl.textContent = String(Math.round(telemetry.powerW));
    this.barPowerEl.style.transform = `scaleX(${clamp01(telemetry.powerW / 400).toFixed(3)})`;
    this.statHrEl.textContent = hr !== null ? String(Math.round(hr)) : "--";
    this.barHrEl.style.transform = `scaleX(${clamp01((hr === null ? 0 : (hr - 60) / 120)).toFixed(3)})`;
    this.statCadenceEl.textContent = String(Math.round(telemetry.cadenceRpm));
    this.barCadenceEl.style.transform = `scaleX(${clamp01(telemetry.cadenceRpm / 120).toFixed(3)})`;
    this.statSpeedEl.textContent = formatSpeedValue(telemetry.speedMps, prefs.units, 1);
    this.barSpeedEl.style.transform = `scaleX(${clamp01(telemetry.speedMps / 15).toFixed(3)})`;
    this.statDistEl.textContent = formatDistanceValue(distanceM, prefs.units, 2);
    this.barDistEl.style.transform = `scaleX(${clamp01(1 - info.nextLandmarkM / LANDMARK_M).toFixed(3)})`;
    const grade = info.gradePct;
    const gradeAbs = Math.abs(grade);
    this.statGradeEl.textContent = `${grade > 0.05 ? "+" : grade < -0.05 ? "-" : ""}${gradeAbs.toFixed(1)}%`;
    this.gradeStatEl.classList.toggle("up", grade > 0.35);
    this.gradeStatEl.classList.toggle("down", grade < -0.35);
    this.barGradeEl.style.transform = `scaleX(${clamp01(gradeAbs / 6).toFixed(3)})`;

    // ERG target tick on the power bar + on-target highlight.
    if (ergTargetW !== null) {
      this.targetMarkerEl.hidden = false;
      this.targetMarkerEl.style.left = `${(clamp01(ergTargetW / 400) * 100).toFixed(1)}%`;
      const onTarget = Math.abs(telemetry.powerW - ergTargetW) <= 12;
      this.powerStatEl.classList.toggle("on-target", onTarget);
    } else {
      this.targetMarkerEl.hidden = true;
      this.powerStatEl.classList.remove("on-target");
    }
  }

  announceMilestone(info: WorldInfo): void {
    if (info.postcardCount > this.lastMilestoneCount) {
      this.lastMilestoneCount = info.postcardCount;
      this.showToast(milestoneMessage(info.trail, info.postcardCount * LANDMARK_M));
    }
  }

  private updateElevationPanel(
    info: WorldInfo,
    distanceM: number,
    prefs: UserPreferences,
    lap = 1,
  ): void {
    const trail = info.trail;
    const units = prefs.units;
    const distUnit = distanceUnitLabel(units);
    this.elevNameEl.textContent = trail.name.toUpperCase();
    const lapPrefix = lap > 1 ? `LAP ${lap} · ` : "";
    this.elevKmEl.textContent = `${lapPrefix}${formatDistanceValue(
      distanceM,
      units,
      1,
    )} / ${formatDistanceValue(trail.distanceM, units, 1)} ${distUnit}`.toUpperCase();
    // Live altitude above the trailhead (total route climb is shown in the
    // picker and finish summary); paired with the sloped terrain in the scene.
    const altArrow = info.elevationM < -0.05 ? "▼" : "▲";
    this.elevGainEl.textContent =
      `${altArrow} ${formatElevationValue(Math.abs(info.elevationM), units, 0)} ${elevationUnitLabel(units)}`.toUpperCase();
    this.elevGainEl.title = `Current elevation · route total climb ${formatElevationValue(
      trail.elevationGainM,
      units,
      0,
    )} ${elevationUnitLabel(units)}`;

    const grade = info.gradePct;
    const abs = Math.abs(grade);
    const label = grade > 0.35 ? "CLIMB" : grade < -0.35 ? "DESCENT" : "FLAT";
    const sign = grade > 0.35 ? "+" : grade < -0.35 ? "-" : "";
    this.elevGradeEl.textContent = `${label} ${sign}${abs.toFixed(1)}%`;
    this.elevGradeEl.classList.toggle("up", grade > 0.35);
    this.elevGradeEl.classList.toggle("down", grade < -0.35);

    if (info.nextSection) {
      const s = info.nextSection;
      const inText = `${formatDistanceValue(Math.max(0, s.startM - distanceM), units, 1)} ${distUnit}`;
      this.elevNextEl.textContent = `NEXT: ${s.name.toUpperCase()} IN ${inText}`.toUpperCase();
    } else {
      const left = `${formatDistanceValue(info.remainingM, units, 1)} ${distUnit}`;
      this.elevNextEl.textContent = `FINAL STRETCH · ${left.toUpperCase()} TO FINISH`;
    }

    drawElevationProfile(this.elevCanvas, trail, {
      distanceM,
      showSections: true,
    });
    this.elevCanvas.setAttribute(
      "aria-label",
      `${trail.name}${lap > 1 ? ` lap ${lap}` : ""} elevation profile: ${Math.round(info.p * 100)}% complete, elevation ${formatElevationValue(
        info.elevationM,
        units,
        0,
      )} ${elevationUnitLabel(units)} above start, ${label.toLowerCase()} ${abs.toFixed(1)} percent`,
    );
  }

  private showToast(text: string): void {
    this.toastEl.textContent = text;
    this.toastEl.hidden = false;
    this.toastEl.style.animation = "none";
    void this.toastEl.offsetWidth;
    this.toastEl.style.animation = "";
    window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.hideToast(), 1850);
  }

  hideToast(): void {
    window.clearTimeout(this.toastTimer);
    this.toastTimer = undefined;
    this.toastEl.hidden = true;
  }
}
