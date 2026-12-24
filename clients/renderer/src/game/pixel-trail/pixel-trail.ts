import {
  METRIC_CADENCE,
  METRIC_DISTANCE,
  METRIC_HEART_RATE,
  METRIC_POWER,
  METRIC_SPEED,
  TRAINER_MODE_ERG,
  type SensorSample,
} from "@caferide/core";
import {
  distanceUnitLabel,
  formatDistanceValue,
  formatSpeedValue,
  loadPreferences,
  onPreferencesChange,
  speedUnitLabel,
  updatePreferences,
  type UserPreferences,
} from "../../app/preferences";
import { connectionStatusText } from "../../app/status";
import type { AppStore } from "../../app/store";
import { BIOMES, stampSvg } from "./biomes";
import "./pixel-trail.css";
import { drawScene, TRAIL_HEIGHT, TRAIL_WIDTH } from "./renderer";
import { drawChaseScene } from "./renderer-chase";
import type { Ctx, TrailCamera, VisualState, WorldInfo } from "./types";
import {
  BIOME_LENGTH_M,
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
  private readonly nextBiomeEl: HTMLElement;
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
  private readonly viewToggleEl: HTMLButtonElement;
  private readonly telemetryEl: HTMLElement;
  private readonly powerStatEl: HTMLElement;
  private readonly hrStatEl: HTMLElement;
  private readonly targetMarkerEl: HTMLElement;
  private readonly connDotEl: HTMLElement;
  private readonly connTextEl: HTMLElement;

  private camera: TrailCamera = "chase";
  private lookTargetX = 0;
  private lookX = 0;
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
  private sessionDistanceM = 0;
  private lastMilestoneCount = 0;
  private lastBiomeSlot = -1;
  private lastStampKey = "";
  private toastTimer: number | undefined;

  private latestPowerW = 0;
  private latestCadenceRpm = 0;
  private latestSpeedMps = 0;
  private latestHeartRateBpm: number | null = null;
  private latestDistanceM: number | null = null;
  private baseDistanceM: number | null = null;
  private hasBackendDistance = false;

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
          aria-label="${CHARACTER_NAME}, the coffee-cup rider, pedalling along an endless pixel café trail"></canvas>
        <div class="trail-menubar">
          <button class="trail-menu-btn" id="trail-home-btn" type="button" aria-label="Back to Home">‹ Home</button>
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
              <div class="trail-chip-kicker" id="trail-biome-kicker">CADE RIDES · LOOP 1</div>
              <div class="trail-chip-title" id="trail-biome-name">BREW BAY</div>
              <div class="trail-chip-sub">GOLDEN BEANS <span class="trail-bean-count" id="trail-bean-count">0</span></div>
            </div>
          </div>
          <div class="trail-chip trail-next-chip">
            <div class="trail-chip-kicker">NEXT POSTCARD</div>
            <div class="trail-chip-title"><b id="trail-next-landmark">1.0 km</b></div>
            <div class="trail-chip-sub trail-next-biome-line" id="trail-next-biome">NEXT BIOME IN 4.0 KM</div>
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
          </div>
          <div class="trail-chip trail-stamps-chip">
            <div class="trail-stamps-label">RIDE POSTCARDS · <b id="trail-postcard-count">0</b></div>
            <div class="trail-stamp-row" id="trail-stamp-row"></div>
          </div>
        </div>
      </div>
      <div class="trail-caption">
        <div class="trail-legend-item"><span class="trail-legend-dot amber"></span>Golden bean +25 XP</div>
        <div class="trail-legend-item"><span class="trail-legend-dot teal"></span>1 km landmark → postcard</div>
        <div class="trail-legend-item"><span class="trail-legend-dot coral"></span>New biome every 4 km</div>
        <span class="trail-legend-spacer"></span>
        <button class="trail-view-toggle" id="trail-view-toggle" type="button"
          aria-label="Toggle camera view">VIEW: CHASE</button>
        <div class="trail-biome-progress">
          <span>BIOME</span>
          <div class="trail-biome-bar"><div id="trail-biome-fill"></div></div>
          <span id="trail-biome-pct">0%</span>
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
    this.nextBiomeEl = q("#trail-next-biome");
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
    this.viewToggleEl = q<HTMLButtonElement>("#trail-view-toggle");
    this.telemetryEl = q("#trail-telemetry");
    this.powerStatEl = q(".trail-stat.power");
    this.hrStatEl = q(".trail-stat.hr");
    this.targetMarkerEl = q("#trail-bar-target");
    this.connDotEl = q("#trail-conn-dot");
    this.connTextEl = q("#trail-conn-text");
    this.homeBtn = q<HTMLButtonElement>("#trail-home-btn");
    this.hudSlot = q("#trail-hud-slot");

    this.prefs = loadPreferences();
    this.camera = this.prefs.camera;
    this.applyCameraLabel();
    this.applyUnits();

    this.viewToggleEl.addEventListener("click", () => {
      this.setCamera(this.camera === "chase" ? "side" : "chase");
    });
    this.canvas.addEventListener("pointermove", (ev) => {
      const rect = this.canvas.getBoundingClientRect();
      if (rect.width <= 0) return;
      const x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      this.lookTargetX = Math.max(-1, Math.min(1, x));
    });
    this.canvas.addEventListener("pointerleave", () => {
      this.lookTargetX = 0;
    });

    this.reducedQuery.addEventListener("change", (ev) => {
      this.reducedMotion = ev.matches;
    });
    document.addEventListener("visibilitychange", () => this.syncLoop());
    this.store.onSamples((samples) => this.onSamples(samples));
    this.store.subscribe(() => this.updateConnection());
    onPreferencesChange((prefs) => {
      this.prefs = prefs;
      this.applyUnits();
      if (this.camera !== prefs.camera) this.setCamera(prefs.camera, false);
      this.updateHud(this.worldInfo());
    });

    this.updateConnection();
    this.updateHud(this.worldInfo());
  }

  private applyUnits(): void {
    this.statSpeedUnitEl.textContent = speedUnitLabel(this.prefs.units);
    this.statDistUnitEl.textContent = distanceUnitLabel(this.prefs.units);
  }

  private updateConnection(): void {
    const state = this.store.state;
    const online = state.connected && state.sourceConnected;
    this.connTextEl.textContent = connectionStatusText(state);
    this.connDotEl.classList.toggle("online", online);
    this.connDotEl.classList.toggle("offline", !online);
  }

  private setCamera(camera: TrailCamera, persist = true): void {
    this.camera = camera;
    this.lookTargetX = 0;
    this.lookX = 0;
    this.applyCameraLabel();
    if (persist) {
      this.prefs = updatePreferences({ camera });
    } else {
      try {
        window.localStorage.setItem("caferide.trail.camera", camera);
      } catch {
        // ignore persistence failure
      }
    }
  }

  private applyCameraLabel(): void {
    this.viewToggleEl.textContent = `VIEW: ${this.camera.toUpperCase()}`;
    this.viewToggleEl.title = "Toggle side-scroller / third-person chase camera";
    // Lets the full-screen canvas crop keep the side-view rider in frame.
    this.el.dataset.camera = this.camera;
  }

  // Called by RideScreen when Free Ride is visible and no workout is active.
  setActive(active: boolean): void {
    this.el.hidden = !active;
    if (this.sessionActive === active) return;
    this.sessionActive = active;
    if (active) {
      this.resetSession();
      this.lastNow = performance.now();
      this.syncLoop();
    } else {
      this.stopLoop();
      this.hideToast();
    }
  }

  private resetSession(): void {
    this.sessionDistanceM = 0;
    this.visualDistanceM = 0;
    this.animTimeS = 0;
    this.pedalAngle = 0;
    this.wheelAngle = 0;
    this.lastMilestoneCount = 0;
    this.baseDistanceM = this.latestDistanceM;
    this.hasBackendDistance = this.latestDistanceM !== null;
    this.lastBiomeSlot = -1;
    this.lastStampKey = "";
    this.lastHud = 0;
    this.smoothPowerW = Math.max(0, this.latestPowerW);
    this.smoothCadenceRpm = Math.max(0, this.latestCadenceRpm);
    this.smoothSpeedMps =
      this.latestSpeedMps > 0.05
        ? this.latestSpeedMps
        : estimatedSpeedMps(this.latestPowerW, this.latestCadenceRpm);
    this.smoothHrBpm = this.latestHeartRateBpm;
    this.hideToast();
    this.updateHud(this.worldInfo());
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
          break;
        case METRIC_CADENCE:
          this.latestCadenceRpm = s.value;
          break;
        case METRIC_SPEED:
          this.latestSpeedMps = s.value;
          break;
        case METRIC_HEART_RATE:
          this.latestHeartRateBpm = s.value;
          break;
        case METRIC_DISTANCE:
          this.latestDistanceM = s.value;
          if (!this.sessionActive) break;
          if (this.baseDistanceM === null) {
            this.baseDistanceM = s.value;
          } else if (s.value < this.baseDistanceM) {
            // The backend/source restarted its distance integrator.
            this.baseDistanceM = 0;
          }
          this.hasBackendDistance = true;
          this.sessionDistanceM = Math.max(0, s.value - this.baseDistanceM);
          break;
        default:
          break;
      }
    }
  }

  private worldInfo(): WorldInfo {
    return computeWorldInfo(this.visualDistanceM);
  }

  private updateHud(info: WorldInfo): void {
    const b = info.biome;
    this.biomeKickerEl.textContent = `${CHARACTER_NAME.toUpperCase()} RIDES · LOOP ${info.loop}`;
    this.biomeNameEl.textContent = b.name.toUpperCase();
    if (this.lastBiomeSlot !== info.biomeSlot) {
      this.lastBiomeSlot = info.biomeSlot;
      this.biomeIconEl.innerHTML = stampSvg(b);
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

    const lm = Math.ceil(info.nextLandmarkM);
    this.nextLandmarkEl.textContent = lm >= 1000 ? "1.0 KM" : `${lm} m`;
    const nb = Math.ceil(info.nextBiomeM);
    this.nextBiomeEl.innerHTML = `<b>${info.nextBiome.name.toUpperCase()}</b> IN ${
      nb >= 1000 ? `${(nb / 1000).toFixed(1)} KM` : `${nb} m`
    }`;

    this.postcardCountEl.textContent = String(info.postcardCount);
    const stampKey = String(info.postcardCount);
    if (stampKey !== this.lastStampKey) {
      this.lastStampKey = stampKey;
      let html = "";
      const startIdx = Math.max(0, info.postcardCount - STAMP_SLOTS);
      for (let i = 0; i < STAMP_SLOTS; i++) {
        const idx = startIdx + i;
        if (idx < info.postcardCount) {
          const metersBefore = Math.max(0, idx * LANDMARK_M - 1);
          const stampSlot =
            ((Math.floor(metersBefore / BIOME_LENGTH_M) % BIOMES.length) + BIOMES.length) %
            BIOMES.length;
          html += `<span class="trail-stamp filled" title="Postcard #${idx + 1}">${stampSvg(
            BIOMES[stampSlot],
          )}</span>`;
        } else {
          html += '<span class="trail-stamp empty"></span>';
        }
      }
      this.stampRowEl.innerHTML = html;
    }

    this.biomeFillEl.style.width = `${(info.p * 100).toFixed(1)}%`;
    this.biomePctEl.textContent = `${Math.round(info.p * 100)}%`;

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
      this.showToast(milestoneMessage(info.postcardCount * LANDMARK_M));
    }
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
      const targetPower = Math.max(0, this.latestPowerW);
      const targetCadence = Math.max(0, this.latestCadenceRpm);
      const measuredSpeed = Math.max(0, this.latestSpeedMps);
      const targetSpeed =
        measuredSpeed > 0.05
          ? measuredSpeed
          : estimatedSpeedMps(this.latestPowerW, this.latestCadenceRpm);
      this.smoothPowerW += (targetPower - this.smoothPowerW) * ease(4.0);
      // Cadence follows almost immediately so the crank/legs never lag the
      // number shown in the HUD.
      this.smoothCadenceRpm += (targetCadence - this.smoothCadenceRpm) * ease(10.0);
      this.smoothSpeedMps += (targetSpeed - this.smoothSpeedMps) * ease(4.6);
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

      // Advance the visual odometer continuously from smoothed speed and
      // reconcile with backend distance samples, so scrolling never steps
      // when DISTANCE arrives in chunks.
      if (this.hasBackendDistance) {
        this.visualDistanceM += this.smoothSpeedMps * dt;
        const err = this.sessionDistanceM - this.visualDistanceM;
        if (Math.abs(err) > 80) {
          this.visualDistanceM = this.sessionDistanceM;
        } else {
          this.visualDistanceM += err * Math.min(1, dt * 3.2);
        }
        if (this.visualDistanceM < 0) this.visualDistanceM = 0;
      } else {
        this.sessionDistanceM += this.smoothSpeedMps * dt;
        this.visualDistanceM = this.sessionDistanceM;
      }
    } else {
      // Ease telemetry down while disconnected so the scene settles softly.
      const relax = Math.min(1, dt * 4);
      this.smoothPowerW += (0 - this.smoothPowerW) * relax;
      this.smoothCadenceRpm += (0 - this.smoothCadenceRpm) * relax;
      this.smoothSpeedMps += (0 - this.smoothSpeedMps) * relax;
    }

    this.lookX += (this.lookTargetX - this.lookX) * Math.min(1, dt * 5);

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
      lookX: this.lookX,
    };
    const scrollPx = this.visualDistanceM * VISUAL_PX_PER_M;
    if (this.camera === "chase") {
      drawChaseScene(this.ctx, info, visual, this.animTimeS, scrollPx);
    } else {
      drawScene(this.ctx, info, visual, this.animTimeS, scrollPx);
    }

    if (now - this.lastHud > 80 || this.lastHud === 0) {
      this.lastHud = now;
      this.updateHud(info);
    }
    this.rafId = requestAnimationFrame(this.frame);
  };
}
