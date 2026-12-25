import {
  METRIC_CADENCE,
  METRIC_HEART_RATE,
  METRIC_POWER,
  TRAINER_MODE_ERG,
  type SensorSample,
} from "@caferide/core";
import { formatClock } from "../../app/format";
import type { HudRideState } from "../../app/hud-state";
import {
  distanceUnitLabel,
  elevationUnitLabel,
  formatDistanceValue,
  formatElevationValue,
  formatSpeedValue,
  loadPreferences,
  onPreferencesChange,
  speedUnitLabel,
  type UserPreferences,
} from "../../app/preferences";
import { connectionStatusText } from "../../app/status";
import type { AppStore } from "../../app/store";
import { stampSvg } from "./biomes";
import "./pixel-trail.css";
import { drawScene, TRAIL_HEIGHT, TRAIL_WIDTH } from "./renderer";
import { TRAILS } from "./trails";
import { drawElevationProfile } from "./trail-profile";
import type { Ctx, Trail, VisualState, WorldInfo } from "./types";
import {
  advanceRideSpeed,
  CHARACTER_NAME,
  effortColorForPower,
  estimatedSpeedMps,
  hrColorForBpm,
  LANDMARK_M,
  milestoneMessage,
  PEDAL_ANIM_FACTOR,
  rewardForLevel,
  STAMP_SLOTS,
  VISUAL_PX_PER_M,
  WHEEL_SPIN_PER_MPS,
  worldInfo as computeWorldInfo,
  XP_PER_LEVEL,
} from "./world";

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

// Free Ride pixel trail module: DOM/HUD controller + telemetry + game loop.
// World definitions live in biomes/, progression tuning in world.ts and canvas
// rendering in renderer.ts so new biomes/world features stay modular.
export class PixelTrail {
  readonly el: HTMLElement;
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

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: Ctx;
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
  private resizeObserver: ResizeObserver | null = null;
  private readonly finishEl: HTMLElement;
  private readonly finishNameEl: HTMLElement;
  private readonly finishTaglineEl: HTMLElement;
  private readonly finishDistEl: HTMLElement;
  private readonly finishClimbEl: HTMLElement;
  private readonly finishTimeEl: HTMLElement;
  private readonly finishPostcardsEl: HTMLElement;
  private readonly finishAgainBtn: HTMLButtonElement;

  private trail: Trail = TRAILS[0];
  private finished = false;
  private elapsedS = 0;
  private lastTrailKey = "";
  private lastHudIncline: number | null = null;
  private lastHudTrailId: string | null = null;

  private prefs: UserPreferences = loadPreferences();

  private readonly reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  private reducedMotion = this.reducedQuery.matches;

  private sessionActive = false;
  private rafId = 0;
  private lastNow = 0;
  private lastHud = 0;
  private animTimeS = 0;
  private pedalAngle = 0;
  private wheelAngle = 0;
  private lastMilestoneCount = 0;
  private lastStampKey = "";
  private lastSectionKey = "";
  private toastTimer: number | undefined;

  private latestPowerW = 0;
  private latestCadenceRpm = 0;
  private latestHeartRateBpm: number | null = null;
  private hasPowerSignal = false;

  // Smoothed simulation values: telemetry arrives in steps, but motion, the
  // telemetry HUD and metric-driven visuals are all driven from these so the
  // game glides continuously between sensor updates.
  private smoothPowerW = 0;
  private smoothCadenceRpm = 0;
  private smoothSpeedMps = 0;
  private smoothHrBpm: number | null = null;
  private visualDistanceM = 0;

  constructor(private readonly store: AppStore) {
    this.el = document.createElement("section");
    this.el.id = "free-ride-trail";
    this.el.className = "trail-card";
    this.el.dataset.character = CHARACTER_NAME;
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="trail-stage">
        <canvas id="trail-canvas" class="trail-canvas" width="${TRAIL_WIDTH}" height="${TRAIL_HEIGHT}"
          aria-label="${CHARACTER_NAME}, the coffee-cup rider, pedalling along a pixel trail"></canvas>
        <div class="trail-menubar">
          <button class="trail-menu-btn" id="trail-home-btn" type="button" aria-label="Back to Home">‹ Home</button>
          <button class="trail-menu-btn trail-menu-trails" id="trail-trails-btn" type="button"
            aria-label="Choose another trail">Trails</button>
          <span class="trail-conn" aria-live="polite">
            <i class="trail-conn-dot" id="trail-conn-dot"></i>
            <span class="trail-conn-text" id="trail-conn-text">connecting…</span>
          </span>
          <span class="trail-menu-spacer"></span>
          <span class="trail-hud-slot" id="trail-hud-slot"></span>
        </div>
        <div class="trail-hud-top">
          <div class="trail-chip trail-biome-chip">
            <span class="trail-biome-icon" id="trail-biome-icon"></span>
            <div>
              <div class="trail-chip-kicker" id="trail-biome-kicker">CADE RIDES · MODERATE</div>
              <div class="trail-chip-title" id="trail-biome-name">CITY TRAIL</div>
              <div class="trail-chip-sub">GOLDEN BEANS <span class="trail-bean-count" id="trail-bean-count">0</span></div>
            </div>
          </div>
          <div class="trail-chip trail-pass-chip">
            <div class="trail-pass-layout">
              <span class="trail-mug" id="trail-mug" role="img" aria-label="Ride mug progress">
                <span class="trail-mug-steam" aria-hidden="true"></span>
                <span class="trail-mug-cup"><span class="trail-mug-fill" id="trail-mug-fill"></span></span>
                <span class="trail-mug-handle" aria-hidden="true"></span>
              </span>
              <div class="trail-pass-body">
                <div class="trail-pass-top">
                  <span id="trail-pass-title">TRAIL PASS · LV 1</span>
                  <span id="trail-xp-text">0 / 250 XP</span>
                </div>
                <div class="trail-xp-bar"><div id="trail-xp-fill"></div></div>
                <div class="trail-pass-next" id="trail-pass-next">NEXT: MINT HELMET</div>
              </div>
            </div>
          </div>
        </div>
        <div class="trail-toast" id="trail-toast" hidden></div>
        <div class="trail-offline" id="trail-offline" hidden>WAITING FOR TRAINER…</div>
        <div class="trail-elevation" id="trail-elevation" aria-label="Route elevation profile">
          <div class="trail-elev-head">
            <span class="trail-elev-name" id="trail-elev-name">CITY TRAIL</span>
            <span class="trail-elev-meta">
              <b id="trail-elev-km">0.0 / 8.0 KM</b>
              <i id="trail-elev-gain">↑ 0 M</i>
            </span>
          </div>
          <canvas class="trail-elev-canvas" id="trail-elev-canvas" width="320" height="78"
            role="img" aria-label="Elevation profile of the whole route"></canvas>
          <div class="trail-elev-foot">
            <span class="trail-elev-grade" id="trail-elev-grade">FLAT 0.0%</span>
            <span class="trail-elev-next" id="trail-elev-next">NEXT: RIVERSIDE WARM-UP</span>
          </div>
        </div>
        <div class="trail-hud-bottom">
          <div class="trail-erg-slot" id="trail-erg-slot"></div>
          <div class="trail-telemetry" id="trail-telemetry" aria-label="Ride stats">
            <div class="trail-stat power">
              <span class="trail-stat-label">Power</span>
              <div class="trail-stat-read"><b id="trail-stat-power">--</b><i>W</i></div>
              <div class="trail-stat-bar">
                <span id="trail-bar-power"></span>
                <span class="trail-stat-marker" id="trail-bar-target" hidden></span>
              </div>
            </div>
            <div class="trail-stat hr">
              <span class="trail-stat-label">Heart <i class="trail-heart" aria-hidden="true">♥</i></span>
              <div class="trail-stat-read"><b id="trail-stat-hr">--</b><i>bpm</i></div>
              <div class="trail-stat-bar"><span id="trail-bar-hr"></span></div>
            </div>
            <div class="trail-stat cadence">
              <span class="trail-stat-label">Cadence</span>
              <div class="trail-stat-read"><b id="trail-stat-cadence">--</b><i>rpm</i></div>
              <div class="trail-stat-bar"><span id="trail-bar-cadence"></span></div>
            </div>
            <div class="trail-stat speed">
              <span class="trail-stat-label">Speed</span>
              <div class="trail-stat-read"><b id="trail-stat-speed">--</b><i id="trail-speed-unit">km/h</i></div>
              <div class="trail-stat-bar"><span id="trail-bar-speed"></span></div>
            </div>
            <div class="trail-stat dist">
              <span class="trail-stat-label">Distance</span>
              <div class="trail-stat-read"><b id="trail-stat-dist">0.00</b><i id="trail-dist-unit">km</i></div>
              <div class="trail-stat-bar"><span id="trail-bar-dist"></span></div>
            </div>
            <div class="trail-stat grade">
              <span class="trail-stat-label">Grade</span>
              <div class="trail-stat-read"><b id="trail-stat-grade">0.0%</b></div>
              <div class="trail-stat-bar"><span id="trail-bar-grade"></span></div>
            </div>
          </div>
          <div class="trail-postcards-stack">
            <div class="trail-chip trail-stamps-chip">
              <div class="trail-stamps-label">RIDE POSTCARDS · <b id="trail-postcard-count">0</b></div>
              <div class="trail-stamp-row" id="trail-stamp-row"></div>
            </div>
            <div class="trail-chip trail-next-chip">
              <div class="trail-chip-kicker">NEXT POSTCARD</div>
              <div class="trail-chip-title"><b id="trail-next-landmark">1.0 km</b></div>
            </div>
          </div>
        </div>
      </div>
      <div class="trail-caption">
        <div class="trail-legend-item"><span class="trail-legend-dot amber"></span>Golden bean +25 XP</div>
        <div class="trail-legend-item"><span class="trail-legend-dot teal"></span>1 km landmark → postcard</div>
        <div class="trail-legend-item"><span class="trail-legend-dot coral"></span><span id="trail-finish-chip">FINISH AT 8.0 KM</span></div>
        <span class="trail-legend-spacer"></span>
        <div class="trail-biome-progress">
          <span>TRAIL</span>
          <div class="trail-biome-bar"><div id="trail-biome-fill"></div></div>
          <span id="trail-biome-pct">0%</span>
        </div>
      </div>
      <div class="trail-finish" id="trail-finish" hidden>
        <div class="trail-finish-card" role="dialog" aria-modal="true" aria-labelledby="trail-finish-name">
          <div class="trail-finish-kicker">TRAIL COMPLETE</div>
          <h2 id="trail-finish-name">City Trail</h2>
          <p class="trail-finish-tagline" id="trail-finish-tagline"></p>
          <div class="trail-finish-stats">
            <div><span>Distance</span><b id="trail-finish-dist">0 km</b></div>
            <div><span>Climbed</span><b id="trail-finish-climb">0 m</b></div>
            <div><span>Time</span><b id="trail-finish-time">0:00</b></div>
            <div><span>Postcards</span><b id="trail-finish-postcards">0</b></div>
          </div>
          <div class="trail-finish-actions">
            <button class="trail-finish-btn primary" id="trail-finish-again" type="button">Ride again</button>
            <button class="trail-finish-btn" id="trail-finish-trails" type="button">Choose trail</button>
            <button class="trail-finish-btn" id="trail-finish-home" type="button">Home</button>
          </div>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.canvas = q<HTMLCanvasElement>("#trail-canvas");
    const context = this.canvas.getContext("2d");
    if (!context) throw new Error("2d canvas context unavailable");
    this.ctx = context;
    this.ctx.imageSmoothingEnabled = false;
    this.resizeCanvas();
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resizeCanvas());
      this.resizeObserver.observe(this.canvas);
    } else {
      window.addEventListener("resize", () => this.resizeCanvas());
    }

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
    this.finishTrailsBtn = q<HTMLButtonElement>("#trail-finish-trails");
    this.finishHomeBtn = q<HTMLButtonElement>("#trail-finish-home");
    this.finishAgainBtn.addEventListener("click", () => this.startTrail(this.trail));

    this.prefs = loadPreferences();
    this.applyUnits();

    this.reducedQuery.addEventListener("change", (ev) => {
      this.reducedMotion = ev.matches;
    });
    document.addEventListener("visibilitychange", () => this.syncLoop());
    this.store.onSamples((samples) => this.onSamples(samples));
    this.store.subscribe(() => this.updateConnection());
    onPreferencesChange((prefs) => {
      this.prefs = prefs;
      this.applyUnits();
      this.updateHud(this.worldInfo());
    });

    this.updateConnection();
    this.updateHud(this.worldInfo());
  }

  private applyUnits(): void {
    this.statSpeedUnitEl.textContent = speedUnitLabel(this.prefs.units);
    this.statDistUnitEl.textContent = distanceUnitLabel(this.prefs.units);
  }

  // Render into a backing store sized to the displayed canvas so pixel art
  // stays crisp at the native device resolution instead of being upscaled with
  // nearest-neighbour blocks (which shimmers/blurs while scrolling). All
  // drawing keeps using the 480x270 logical coordinate space.
  private resizeCanvas(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetAspect = TRAIL_WIDTH / TRAIL_HEIGHT;
    let w: number;
    let h: number;
    if (rect.width / rect.height > targetAspect) {
      w = Math.round(rect.width * dpr);
      h = Math.round(w / targetAspect);
    } else {
      h = Math.round(rect.height * dpr);
      w = Math.round(h * targetAspect);
    }
    const maxDim = 2880;
    const largest = Math.max(w, h);
    if (largest > maxDim) {
      const k = maxDim / largest;
      w = Math.round(w * k);
      h = Math.round(h * k);
    }
    w = Math.max(TRAIL_WIDTH, w);
    h = Math.max(TRAIL_HEIGHT, h);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.setTransform(w / TRAIL_WIDTH, 0, 0, h / TRAIL_HEIGHT, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
  }

  private updateConnection(): void {
    const state = this.store.state;
    const online = state.connected && state.sourceConnected;
    this.connTextEl.textContent = connectionStatusText(state);
    this.connDotEl.classList.toggle("online", online);
    this.connDotEl.classList.toggle("offline", !online);
  }

  // Called by RideScreen when a trail is chosen from the trail picker.
  startTrail(trail: Trail): void {
    this.trail = trail;
    this.finished = false;
    this.finishEl.hidden = true;
    this.el.classList.remove("trail-card-finished");
    this.el.hidden = false;
    this.resizeCanvas();
    this.sessionActive = true;
    this.resetSession();
    this.lastNow = performance.now();
    this.syncLoop();
  }

  // Called by RideScreen when the game is shown/hidden (Free Ride active).
  setActive(active: boolean): void {
    this.el.hidden = !active;
    if (this.finished && active) return; // keep finish summary, do not restart
    if (this.sessionActive === active) return;
    this.sessionActive = active;
    if (active) {
      this.resizeCanvas();
      this.resetSession();
      this.lastNow = performance.now();
      this.syncLoop();
    } else {
      this.stopLoop();
      this.hideToast();
    }
  }

  private resetSession(): void {
    this.visualDistanceM = 0;
    this.elapsedS = 0;
    this.animTimeS = 0;
    this.pedalAngle = 0;
    this.wheelAngle = 0;
    this.lastMilestoneCount = 0;
    this.lastTrailKey = "";
    this.lastStampKey = "";
    this.lastSectionKey = "";
    this.lastHud = 0;
    this.finished = false;
    this.finishEl.hidden = true;
    this.el.classList.remove("trail-card-finished");
    this.smoothPowerW = Math.max(0, this.latestPowerW);
    this.smoothCadenceRpm = Math.max(0, this.latestCadenceRpm);
    // The route starts from a standstill and accelerates under the rider's
    // watts against the grade; trainer-reported speed is not used for the ride.
    this.smoothSpeedMps = 0;
    this.smoothHrBpm = this.latestHeartRateBpm;
    this.hideToast();
    this.pushHudRideState("riding");
    this.updateHud(this.worldInfo());
  }

  private pushHudRideState(status: HudRideState["status"]): void {
    const d = Math.min(this.visualDistanceM, this.trail.distanceM);
    const state: HudRideState = {
      status,
      trailName: this.trail.name,
      distanceM: d,
      totalDistanceM: this.trail.distanceM,
      climbM: this.trail.elevationGainM,
      elapsedS: this.elapsedS,
      postcards: Math.floor(d / LANDMARK_M),
    };
    window.caferide?.setHudRideState(JSON.stringify(state));
  }

  private syncLoop(): void {
    const shouldRun = this.sessionActive && !document.hidden;
    if (shouldRun && this.rafId === 0) {
      this.rafId = requestAnimationFrame(this.frame);
    } else if (!shouldRun && this.rafId !== 0) {
      this.stopLoop();
    }
  }

  private stopLoop(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private onSamples(samples: SensorSample[]): void {
    for (const s of samples) {
      switch (s.metric) {
        case METRIC_POWER:
          this.latestPowerW = s.value;
          this.hasPowerSignal = true;
          break;
        case METRIC_CADENCE:
          this.latestCadenceRpm = s.value;
          break;
        case METRIC_HEART_RATE:
          this.latestHeartRateBpm = s.value;
          break;
        default:
          break;
      }
    }
  }

  private worldInfo(): WorldInfo {
    return computeWorldInfo(this.trail, this.visualDistanceM);
  }

  private updateHud(info: WorldInfo): void {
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

    const units = this.prefs.units;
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
      if (hadSection) this.showToast(`NOW ENTERING · ${info.section.name.toUpperCase()}`);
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
    this.updateElevationPanel(info);

    // In-world telemetry stats (smoothed values, transform-scaled bars).
    const hr = this.smoothHrBpm;
    const powerColor = effortColorForPower(this.smoothPowerW);
    const hrColor = hrColorForBpm(hr);
    this.powerStatEl.style.setProperty("--stat-color", powerColor);
    this.hrStatEl.style.setProperty("--stat-color", hrColor);
    if (hr !== null && hr > 0) {
      this.telemetryEl.style.setProperty("--beat-s", `${(60 / hr).toFixed(3)}s`);
      this.telemetryEl.classList.add("has-hr");
    } else {
      this.telemetryEl.classList.remove("has-hr");
    }

    this.statPowerEl.textContent = String(Math.round(this.smoothPowerW));
    this.barPowerEl.style.transform = `scaleX(${clamp01(this.smoothPowerW / 400).toFixed(3)})`;
    this.statHrEl.textContent = hr !== null ? String(Math.round(hr)) : "--";
    this.barHrEl.style.transform = `scaleX(${clamp01((hr === null ? 0 : (hr - 60) / 120)).toFixed(3)})`;
    this.statCadenceEl.textContent = String(Math.round(this.smoothCadenceRpm));
    this.barCadenceEl.style.transform = `scaleX(${clamp01(this.smoothCadenceRpm / 120).toFixed(3)})`;
    this.statSpeedEl.textContent = formatSpeedValue(this.smoothSpeedMps, this.prefs.units, 1);
    this.barSpeedEl.style.transform = `scaleX(${clamp01(this.smoothSpeedMps / 15).toFixed(3)})`;
    this.statDistEl.textContent = formatDistanceValue(this.visualDistanceM, this.prefs.units, 2);
    this.barDistEl.style.transform = `scaleX(${clamp01(1 - info.nextLandmarkM / LANDMARK_M).toFixed(3)})`;
    const grade = info.gradePct;
    const gradeAbs = Math.abs(grade);
    this.statGradeEl.textContent = `${grade > 0.05 ? "+" : grade < -0.05 ? "-" : ""}${gradeAbs.toFixed(1)}%`;
    this.gradeStatEl.classList.toggle("up", grade > 0.35);
    this.gradeStatEl.classList.toggle("down", grade < -0.35);
    this.barGradeEl.style.transform = `scaleX(${clamp01(gradeAbs / 6).toFixed(3)})`;

    // ERG target tick on the power bar + on-target highlight.
    const trainer = this.store.state.trainerState;
    const ergTarget =
      trainer && trainer.mode === TRAINER_MODE_ERG && trainer.targetW > 0 ? trainer.targetW : null;
    if (ergTarget !== null) {
      this.targetMarkerEl.hidden = false;
      this.targetMarkerEl.style.left = `${(clamp01(ergTarget / 400) * 100).toFixed(1)}%`;
      const onTarget = Math.abs(this.smoothPowerW - ergTarget) <= 12;
      this.powerStatEl.classList.toggle("on-target", onTarget);
    } else {
      this.targetMarkerEl.hidden = true;
      this.powerStatEl.classList.remove("on-target");
    }

    if (info.postcardCount > this.lastMilestoneCount) {
      this.lastMilestoneCount = info.postcardCount;
      this.showToast(milestoneMessage(info.trail, info.postcardCount * LANDMARK_M));
    }
  }

  private updateElevationPanel(info: WorldInfo): void {
    const trail = info.trail;
    const units = this.prefs.units;
    const distUnit = distanceUnitLabel(units);
    this.elevNameEl.textContent = trail.name.toUpperCase();
    this.elevKmEl.textContent = `${formatDistanceValue(
      this.visualDistanceM,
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
      const inText = `${formatDistanceValue(Math.max(0, s.startM - this.visualDistanceM), units, 1)} ${distUnit}`;
      this.elevNextEl.textContent = `NEXT: ${s.name.toUpperCase()} IN ${inText}`.toUpperCase();
    } else {
      const left = `${formatDistanceValue(info.remainingM, units, 1)} ${distUnit}`;
      this.elevNextEl.textContent = `FINAL STRETCH · ${left.toUpperCase()} TO FINISH`;
    }

    drawElevationProfile(this.elevCanvas, trail, {
      distanceM: this.visualDistanceM,
      showSections: true,
    });
    this.elevCanvas.setAttribute(
      "aria-label",
      `${trail.name} elevation profile: ${Math.round(info.p * 100)}% complete, elevation ${formatElevationValue(
        info.elevationM,
        units,
        0,
      )} ${elevationUnitLabel(units)} above start, ${label.toLowerCase()} ${abs.toFixed(1)} percent`,
    );

    // Push the real trail grade to the pop-out HUD (falls back gracefully in browser).
    const rounded = Math.round(grade * 10) / 10;
    if (
      this.lastHudIncline === null ||
      Math.abs(rounded - this.lastHudIncline) >= 0.05 ||
      this.lastHudTrailId !== trail.id
    ) {
      this.lastHudIncline = rounded;
      this.lastHudTrailId = trail.id;
      window.caferide?.setHudIncline(rounded, trail.id);
    }
  }

  private completeTrail(info: WorldInfo): void {
    this.finished = true;
    this.sessionActive = false;
    this.stopLoop();
    const trail = info.trail;
    const units = this.prefs.units;
    this.finishNameEl.textContent = trail.name;
    this.finishTaglineEl.textContent = trail.tagline;
    this.finishDistEl.textContent = `${formatDistanceValue(trail.distanceM, units, 1)} ${distanceUnitLabel(units)}`;
    this.finishClimbEl.textContent = `+${formatElevationValue(trail.elevationGainM, units, 0)} ${elevationUnitLabel(units)}`;
    this.finishTimeEl.textContent = formatClock(this.elapsedS);
    this.finishPostcardsEl.textContent = String(info.postcardCount);
    this.pushHudRideState("finished");
    this.hideToast();
    this.finishEl.hidden = false;
    this.el.classList.add("trail-card-finished");
    this.finishAgainBtn.focus();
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

  private hideToast(): void {
    window.clearTimeout(this.toastTimer);
    this.toastTimer = undefined;
    this.toastEl.hidden = true;
  }

  private frame = (now: number): void => {
    const dt = Math.min(0.08, Math.max(0, (now - this.lastNow) / 1000));
    this.lastNow = now;
    const state = this.store.state;
    const online = state.connected && state.sourceConnected;
    this.offlineEl.hidden = online;
    this.el.classList.toggle("trail-card-offline", !online);

    const ease = (rate: number): number => 1 - Math.exp(-rate * dt);
    if (online) {
      this.animTimeS += dt;
      this.elapsedS += dt;
      const targetPower = Math.max(0, this.latestPowerW);
      const targetCadence = Math.max(0, this.latestCadenceRpm);
      this.smoothPowerW += (targetPower - this.smoothPowerW) * ease(4.0);
      // Cadence follows almost immediately so the crank/legs never lag the
      // number shown in the HUD.
      this.smoothCadenceRpm += (targetCadence - this.smoothCadenceRpm) * ease(10.0);
      if (this.hasPowerSignal) {
        // Route physics: watts must overcome rolling + aero drag + gravity from
        // the live trail grade. Climbs slow the rider, descents accelerate even
        // when freewheeling, and more power always produces more speed.
        const gradePct = this.trail.gradePctAt(this.visualDistanceM);
        this.smoothSpeedMps = advanceRideSpeed(
          this.smoothSpeedMps,
          this.smoothPowerW,
          this.prefs.weightKg,
          gradePct,
          dt,
        );
      } else {
        // No power meter (e.g. cadence-only sensor): keep a graceful fallback.
        const targetSpeed = estimatedSpeedMps(this.latestPowerW, this.latestCadenceRpm);
        this.smoothSpeedMps += (targetSpeed - this.smoothSpeedMps) * ease(4.6);
      }
      if (this.latestHeartRateBpm !== null) {
        if (this.smoothHrBpm === null) this.smoothHrBpm = this.latestHeartRateBpm;
        else this.smoothHrBpm += (this.latestHeartRateBpm - this.smoothHrBpm) * ease(1.4);
      }

      // Crank phase = exactly cadence/60 revolutions per second × 2π radians
      // per revolution (1:1 pedal sync). Always advance it while online — even
      // under reduced motion — because the legs/wheels are direct feedback of
      // the rider's effort; reduced motion only removes decorative bob/dust/
      // steam/speed lines.
      this.pedalAngle += dt * (this.smoothCadenceRpm / 60) * PEDAL_ANIM_FACTOR;
      this.wheelAngle += dt * this.smoothSpeedMps * WHEEL_SPIN_PER_MPS;

      // Route progress comes straight from modelled ride speed, so distance,
      // postcard timing and finish time all respond to watts, weight and grade.
      this.visualDistanceM += this.smoothSpeedMps * dt;
      if (this.visualDistanceM > this.trail.distanceM) {
        this.visualDistanceM = this.trail.distanceM;
      }
    } else {
      // Ease telemetry down while disconnected so the scene settles softly.
      const relax = Math.min(1, dt * 4);
      this.smoothPowerW += (0 - this.smoothPowerW) * relax;
      this.smoothCadenceRpm += (0 - this.smoothCadenceRpm) * relax;
      this.smoothSpeedMps += (0 - this.smoothSpeedMps) * relax;
    }

    const info = this.worldInfo();
    const visual: VisualState = {
      powerW: this.smoothPowerW,
      powerNorm: clamp01(this.smoothPowerW / 400),
      cadenceRpm: this.smoothCadenceRpm,
      cadenceNorm: clamp01(this.smoothCadenceRpm / 120),
      speedMps: this.smoothSpeedMps,
      speedNorm: clamp01(this.smoothSpeedMps / 15),
      heartRateBpm: this.smoothHrBpm,
      heartRateNorm: this.smoothHrBpm === null ? 0 : clamp01((this.smoothHrBpm - 60) / 120),
      pedalAngle: this.pedalAngle,
      wheelAngle: this.wheelAngle,
      moving: online && (this.smoothSpeedMps > 0.12 || this.smoothCadenceRpm > 2),
      reducedMotion: this.reducedMotion,
    };
    const scrollPx = this.visualDistanceM * VISUAL_PX_PER_M;
    // Keep the logical 480x270 transform in sync with the backing store size.
    this.ctx.setTransform(
      this.canvas.width / TRAIL_WIDTH,
      0,
      0,
      this.canvas.height / TRAIL_HEIGHT,
      0,
      0,
    );
    drawScene(this.ctx, info, visual, this.animTimeS, scrollPx);

    if (now - this.lastHud > 80 || this.lastHud === 0) {
      this.lastHud = now;
      this.updateHud(info);
    }
    if (online && this.visualDistanceM >= this.trail.distanceM - 0.0005) {
      this.visualDistanceM = this.trail.distanceM;
      const finalInfo = this.worldInfo();
      this.updateHud(finalInfo);
      this.completeTrail(finalInfo);
      return;
    }
    this.rafId = requestAnimationFrame(this.frame);
  };
}
