import {
  METRIC_POWER,
  METRIC_HEART_RATE,
  METRIC_CADENCE,
  METRIC_SPEED,
  METRIC_DISTANCE,
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  WORKOUT_STEP_MODE_SIM,
  SIM_GRADE_COLOR,
  effortColor,
  isSimStep,
  workoutPeakPower,
  powerRatio,
  type SensorSample,
  type Workout,
  type WorkoutState,
} from "@caferide/core";
import { formatClock, formatStepTargetWithMode } from "../app/format";
import { applyGraphicsPreferences } from "../app/graphics";
import { applyHudOverlayPreferences } from "../app/hud-overlay";
import {
  currentReducedMotion,
  watchReducedMotion,
  type ReducedMotionWatcher,
} from "../app/motion";
import {
  hudCadePedaling,
  isHudClassicWorkoutContext,
  resolveHudActivityPhase,
  resolveHudCadeVisible,
  resolveHudProgressLine,
  type HudActivityPhase,
} from "../app/hud-activity";
import { resolveHudWorkoutTrailId } from "../app/hud-biome";
import { hudPauseControl } from "../app/hud-controls";
import { resolveHudGradientMap } from "../app/hud-gradient";
import { parseHudRideState, type HudRideState } from "../app/hud-state";
import {
  displayedDistance,
  displayedSpeed,
  distanceUnitLabel,
  elevationUnitLabel,
  formatDistanceValue,
  formatElevationValue,
  formatSpeedValue,
  loadPreferences,
  parsePreferencesJson,
  speedUnitLabel,
  type Units,
  type UserPreferences,
} from "../app/preferences";
import type { AppStore } from "../app/store";
import { cadenceGuidance, powerGuidance } from "../app/targets";
import { drawPowerProfile } from "../components/power-profile";
import {
  drawHudCadeScene,
  HUD_CADE_HEIGHT,
  HUD_CADE_WIDTH,
} from "../game/pixel-trail/hud-scene";
import { describeWorkoutStepTarget } from "../app/workout-launch";
import { RiderTelemetry } from "../game/pixel-trail/rider-telemetry";
import { drawElevationProfile } from "../game/pixel-trail/trail-profile";
import { TRAILS, getTrail } from "../game/pixel-trail/trails";
import type { Biome } from "../game/pixel-trail/types";
import {
  CHARACTER_NAME,
  inclinePercentAt,
  VISUAL_PX_PER_M,
} from "../game/pixel-trail/world";

// HUD distance is measured from the first sample (and rebased if the trainer
// counter restarts), mirroring the original inline baseline logic.
class HudDistanceTracker {
  private baseM: number | null = null;
  private travelledM = 0;

  ingest(valueM: number): void {
    if (this.baseM === null) this.baseM = valueM;
    else if (valueM < this.baseM) this.baseM = 0;
    this.travelledM = Math.max(0, valueM - this.baseM);
  }

  reset(): void {
    this.baseM = null;
    this.travelledM = 0;
  }

  get distanceM(): number {
    return this.travelledM;
  }
}

// HUD — compact, always-on-top overlay. Wide, short cockpit strip of aligned
// equal-height cards: step/timer + combined Target & Power + next set +
// gradient map + compact Cade cam (hidden for classic/No-nonsense workouts and
// whenever the Cade-cam preference is off), with a full-width metrics row and
// idle/Free Ride status line in the footer.
export interface HudCallbacks {
  onSetPaused(paused: boolean): void;
}

export class HudScreen {
  readonly el: HTMLElement;

  private readonly workoutBlockEl: HTMLElement;
  private readonly footerEl: HTMLElement;
  private readonly progressEl: HTMLElement;
  private readonly statusDotEl: HTMLElement;
  private readonly elapsedEl: HTMLElement;
  private readonly ergStatusEl: HTMLElement;
  private readonly stepEl: HTMLElement;
  private readonly stepLabelEl: HTMLElement;
  private readonly pausedEl: HTMLElement;
  private readonly pauseBtnEl: HTMLButtonElement;
  private readonly modeEl: HTMLElement;
  private readonly totalEl: HTMLElement;
  private readonly remainingEl: HTMLElement;
  private readonly targetCardEl: HTMLElement;
  private readonly targetValueEl: HTMLElement;
  private readonly targetRangeEl: HTMLElement;
  private readonly targetGuideEl: HTMLElement;
  private readonly targetDeltaEl: HTMLElement;
  private readonly targetCadenceEl: HTMLElement;
  private readonly cadenceEl: HTMLElement;
  private readonly livePowerEl: HTMLElement;
  private readonly liveCadenceEl: HTMLElement;
  private readonly powerCardEl: HTMLElement;
  private readonly cadenceCardEl: HTMLElement;
  private readonly powerGuideEl: HTMLElement;
  private readonly cadenceGuideEl: HTMLElement;
  private readonly nextEl: HTMLElement;

  private readonly valueEls: Record<number, HTMLElement>;
  private readonly cadeCanvas: HTMLCanvasElement;
  private readonly cadeCtx: CanvasRenderingContext2D;
  private readonly cadeTagEl: HTMLElement;
  private readonly gradientEl: HTMLElement;
  private readonly gradientTitleEl: HTMLElement;
  private readonly gradientMetaEl: HTMLElement;
  private readonly gradientCanvas: HTMLCanvasElement;
  private readonly fallbackBiome: Biome;
  private readonly inclineValueEl: HTMLElement;
  private readonly inclineTileEl: HTMLElement;
  private readonly cadeEl: HTMLElement;
  private readonly speedUnitEl: HTMLElement;
  private readonly distUnitEl: HTMLElement;
  private readonly hudEndedEl: HTMLElement;
  private readonly endedKickerEl: HTMLElement;
  private readonly endedTitleEl: HTMLElement;
  private readonly endedMetaEl: HTMLElement;
  private prefs: UserPreferences = loadPreferences();
  private routeInclinePct: number | null = null;
  private routeTrailId: string | null = null;
  private routeRide: HudRideState | null = null;
  // Distance that actually drives the Cade scene scroll/incline fallback. It
  // only follows live samples while a ride is actively running so the scene
  // freezes (stops pedalling/scroll) at a pause, finish or close.
  private sceneDistanceM = 0;
  private readonly telemetry = new RiderTelemetry({ speedSource: "sensor" });
  private readonly distance = new HudDistanceTracker();

  // Animation state for the Cade cam. Telemetry smoothing/phases live in the
  // shared RiderTelemetry model (sensor-speed mode for the HUD).
  private reducedMotion = currentReducedMotion();
  private motionWatch: ReducedMotionWatcher | null = null;
  private animTimeS = 0;
  private lastFrame = 0;
  private rafId = 0;
  private heightRaf = 0;
  private resizeObserver: ResizeObserver | null = null;
  private readonly disposers: Array<() => void> = [];
  private disposed = false;
  private lastAria = 0;
  private lastInclineUi = Number.NaN;
  private lastBiomeId: string | null = null;
  private lastGradientKey = "";
  private pausePending = false;
  private pausePendingStatus: number | null = null;
  private pausePendingTimer = 0;

  private readonly onPauseClick = (): void => {
    const control = hudPauseControl(this.store.state.workoutState, {
      connected: this.store.state.connected,
      sourceConnected: this.store.state.sourceConnected,
      pending: this.pausePending,
    });
    if (control.disabled || !control.action) return;
    this.pausePending = true;
    this.pausePendingStatus = this.store.state.workoutState?.status ?? null;
    this.armPausePendingTimeout();
    this.callbacks.onSetPaused(control.action === "pause");
    this.render();
  };

  constructor(
    private readonly store: AppStore,
    private readonly callbacks: HudCallbacks = { onSetPaused: () => {} },
  ) {
    this.el = document.createElement("div");
    this.el.className = "hud";
    this.el.id = "hud";
    this.el.dataset.size = "standard";
    this.el.innerHTML = `
      <div class="hud-columns">
        <div id="hud-workout" class="hud-workout-group" hidden>
          <section class="hud-card hud-step-card" id="hud-step-card" aria-label="Workout step and timer">
            <div class="hud-card-head">
              <span id="hud-step" class="hud-card-kicker hw-step">Step 1/1</span>
              <span id="hud-paused" class="hw-paused" hidden>PAUSED</span>
            </div>
            <div class="hw-step-body">
              <span id="hud-step-label"></span>
              <div class="hw-timer-row">
                <span id="hud-remaining">0:00</span>
                <span id="hud-total"></span>
                <button id="hud-pause-btn" class="hw-pause-btn" type="button" aria-pressed="false" hidden>Pause</button>
              </div>
            </div>
          </section>
          <section class="hud-card hud-target-power" id="hud-target-power" role="group" aria-label="Current target and power">
            <div class="hud-card-head">
              <span class="hud-card-kicker">Target &amp; Power</span>
              <span id="hud-mode" class="hw-mode" hidden></span>
            </div>
            <div class="hw-duo">
              <div class="hw-target-hero" id="hud-target-card" role="group" aria-label="Current target">
                <div class="hw-target-main">
                  <span id="hud-target-value" class="hw-target-value">0 W</span>
                  <span id="hud-target-range" class="hw-target-range" hidden></span>
                </div>
                <div class="hw-target-meta">
                  <span id="hud-target-guide" class="hw-guide"></span>
                  <span id="hud-target-delta" class="hw-target-delta" hidden></span>
                  <span id="hud-target-cadence" class="hw-target-cadence" hidden></span>
                </div>
              </div>
              <div class="hw-live hw-power" id="hud-power-card">
                <div class="hw-live-label">Power</div>
                <div class="hw-live-value"><span id="hud-live-power">--</span><span class="hw-unit">W</span></div>
                <div class="hw-guide" id="hud-power-guide"></div>
              </div>
            </div>
            <div class="hw-live hw-cadence" id="hud-cadence-card">
              <span class="hw-live-label">Cadence</span>
              <span class="hw-cadence-value"><b id="hud-live-cadence">--</b><span class="hw-unit">rpm</span></span>
              <span class="hw-target-sub">Target <b id="hud-cadence">—</b> rpm</span>
              <span class="hw-guide" id="hud-cadence-guide"></span>
            </div>
          </section>
        </div>
        <section class="hud-card hud-next" id="hud-next" role="group" hidden></section>
        <section class="hud-card hud-gradient" id="hud-gradient" role="group" aria-label="Gradient map" hidden>
          <div class="hud-card-head">
            <span class="hud-card-kicker hud-gradient-kicker">Gradient map</span>
            <span class="hud-gradient-title" id="hud-gradient-title"></span>
          </div>
          <div class="hud-gradient-meta" id="hud-gradient-meta"></div>
          <canvas id="hud-gradient-canvas" class="hud-gradient-canvas" width="320" height="76"
            role="img" aria-label="Gradient map"></canvas>
        </section>
        <section class="hud-card hud-cade" aria-label="${CHARACTER_NAME} live cam">
          <div class="hud-card-head">
            <span class="hud-card-kicker hud-cade-kicker">${CHARACTER_NAME} live</span>
            <span class="hud-cade-tag hud-card-meta"></span>
          </div>
          <div class="hud-cade-screen">
            <canvas id="hud-cade-canvas" width="${HUD_CADE_WIDTH}" height="${HUD_CADE_HEIGHT}"
              role="img" aria-label="${CHARACTER_NAME} live avatar"></canvas>
          </div>
        </section>
      </div>
      <div class="hud-footer" id="hud-footer">
        <div class="metrics">
          <div class="metric"><div class="label">Power</div><div><span class="value" id="v-power">--</span><span class="unit">W</span></div></div>
          <div class="metric"><div class="label">HR</div><div><span class="value" id="v-hr">--</span><span class="unit">bpm</span></div></div>
          <div class="metric"><div class="label">Cadence</div><div><span class="value" id="v-cad">--</span><span class="unit">rpm</span></div></div>
          <div class="metric"><div class="label">Speed</div><div><span class="value" id="v-spd">--</span><span class="unit" id="v-speed-unit">km/h</span></div></div>
          <div class="metric"><div class="label">Dist</div><div><span class="value" id="v-dist">--</span><span class="unit" id="v-dist-unit">km</span></div></div>
          <div class="metric incline" id="v-incline-tile"><div class="label">Incline</div><div><span class="value" id="v-incline">0.0</span><span class="unit">%</span></div></div>
        </div>
        <div class="progress" id="hud-progress">
          <span id="status-dot"></span>
          <span id="elapsed">0:00</span>
          <span id="erg-status">connecting…</span>
        </div>
      </div>
      <div class="hud-ended" id="hud-ended" hidden>
        <div class="hud-ended-kicker" id="hud-ended-kicker"></div>
        <div class="hud-ended-title" id="hud-ended-title"></div>
        <div class="hud-ended-meta" id="hud-ended-meta"></div>
      </div>
    `;

    const q = (sel: string): HTMLElement => this.el.querySelector(sel) as HTMLElement;
    this.workoutBlockEl = q("#hud-workout");
    this.footerEl = q("#hud-footer");
    this.progressEl = q("#hud-progress");
    this.statusDotEl = q("#status-dot");
    this.elapsedEl = q("#elapsed");
    this.ergStatusEl = q("#erg-status");
    this.stepEl = q("#hud-step");
    this.stepLabelEl = q("#hud-step-label");
    this.pausedEl = q("#hud-paused");
    this.pauseBtnEl = q("#hud-pause-btn") as HTMLButtonElement;
    this.modeEl = q("#hud-mode");
    this.totalEl = q("#hud-total");
    this.remainingEl = q("#hud-remaining");
    this.targetCardEl = q("#hud-target-card");
    this.targetValueEl = q("#hud-target-value");
    this.targetRangeEl = q("#hud-target-range");
    this.targetGuideEl = q("#hud-target-guide");
    this.targetDeltaEl = q("#hud-target-delta");
    this.targetCadenceEl = q("#hud-target-cadence");
    this.cadenceEl = q("#hud-cadence");
    this.livePowerEl = q("#hud-live-power");
    this.liveCadenceEl = q("#hud-live-cadence");
    this.powerCardEl = q("#hud-power-card");
    this.cadenceCardEl = q("#hud-cadence-card");
    this.powerGuideEl = q("#hud-power-guide");
    this.cadenceGuideEl = q("#hud-cadence-guide");
    this.nextEl = q("#hud-next");

    this.pauseBtnEl.addEventListener("click", this.onPauseClick);
    this.disposers.push(() => this.pauseBtnEl.removeEventListener("click", this.onPauseClick));

    this.valueEls = {
      [METRIC_POWER]: q("#v-power"),
      [METRIC_HEART_RATE]: q("#v-hr"),
      [METRIC_CADENCE]: q("#v-cad"),
      [METRIC_SPEED]: q("#v-spd"),
      [METRIC_DISTANCE]: q("#v-dist"),
    };
    this.cadeCanvas = q("#hud-cade-canvas") as HTMLCanvasElement;
    const cadeCtx = this.cadeCanvas.getContext("2d");
    if (!cadeCtx) throw new Error("2d canvas context unavailable");
    this.cadeCtx = cadeCtx;
    this.cadeCtx.imageSmoothingEnabled = false;
    this.cadeTagEl = q(".hud-cade-tag");
    this.gradientEl = q("#hud-gradient");
    this.gradientTitleEl = q("#hud-gradient-title");
    this.gradientMetaEl = q("#hud-gradient-meta");
    this.gradientCanvas = q("#hud-gradient-canvas") as HTMLCanvasElement;
    const fallbackTrailId = resolveHudWorkoutTrailId(TRAILS, null, null);
    this.fallbackBiome =
      (fallbackTrailId ? getTrail(fallbackTrailId)?.biome : undefined) ?? TRAILS[0].biome;
    this.inclineValueEl = q("#v-incline");
    this.inclineTileEl = q("#v-incline-tile");
    this.cadeEl = q(".hud-cade");
    this.speedUnitEl = q("#v-speed-unit");
    this.distUnitEl = q("#v-dist-unit");
    this.hudEndedEl = q("#hud-ended");
    this.endedKickerEl = q("#hud-ended-kicker");
    this.endedTitleEl = q("#hud-ended-title");
    this.endedMetaEl = q("#hud-ended-meta");
    // HUD preferences arrive over the IPC bridge (not localStorage events), so
    // the watcher reads the applied preference and applyPreferences refreshes it.
    this.motionWatch = watchReducedMotion(
      (reduced) => {
        this.reducedMotion = reduced;
      },
      { getMotion: () => this.prefs.motion, listenToPreferences: false },
    );
    this.reducedMotion = this.motionWatch.reduced;
    this.disposers.push(() => this.motionWatch?.dispose());
    this.applyPreferences(this.prefs);
    const offPreferences = window.caferideHud?.onPreferences((json) => {
      const next = parsePreferencesJson(json);
      if (next) this.applyPreferences(next);
    });
    if (offPreferences) this.disposers.push(offPreferences);
    const offIncline = window.caferideHud?.onIncline((pct, trailId) => {
      const wasClassic = isHudClassicWorkoutContext(this.routeInclinePct, this.routeTrailId);
      const trailChanged = trailId !== this.routeTrailId;
      const cleared = pct === null && trailId === null && this.routeInclinePct !== null;
      this.routeInclinePct = pct;
      this.routeTrailId = trailId;
      const nowClassic = isHudClassicWorkoutContext(pct, trailId);
      // Trail/biome changes and classic ↔ Free Ride/game-mode transitions
      // repaint promptly (including Cade-cam visibility and height); pure grade
      // ticks keep flowing through the frame loop without extra DOM work.
      if (trailChanged || cleared || wasClassic !== nowClassic) {
        this.lastBiomeId = null;
        this.render();
      }
    });
    if (offIncline) this.disposers.push(offIncline);
    const offRideState = window.caferideHud?.onRideState((json) => {
      const next = parseHudRideState(json);
      this.routeRide = next;
      if (!next) {
        // Free Ride closed/cleared: drop its route geometry (incline, trail
        // biome, gradient map) unless a workout owns the HUD — game-mode and
        // standard workouts push their own incline/trail right after this.
        if (!this.workoutOwnsHud()) this.clearRouteState();
      }
      this.render();
    });
    if (offRideState) this.disposers.push(offRideState);

    const onVisibilityChange = (): void => {
      if (document.hidden) this.stopFrame();
      else this.startFrame();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    this.disposers.push(() =>
      document.removeEventListener("visibilitychange", onVisibilityChange),
    );

    this.disposers.push(
      store.watch(
        ["connected", "sourceConnected", "workoutState", "workoutLibrary", "trainerState"],
        () => this.render(),
      ),
      store.onSamples((samples) => this.onSamples(samples)),
    );

    this.resizeObserver = new ResizeObserver(() => {
      this.syncHeight();
      // Any laid-out size change (HUD size preset, window width, panel shown)
      // re-renders the gradient map at the new CSS box.
      this.lastGradientKey = "";
      this.paintGradientMap();
    });
    this.resizeObserver.observe(this.el);
    this.render();
    this.startFrame();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopFrame();
    this.clearPausePending();
    if (this.heightRaf !== 0) {
      cancelAnimationFrame(this.heightRaf);
      this.heightRaf = 0;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  private clearPausePending(): void {
    this.pausePending = false;
    this.pausePendingStatus = null;
    if (this.pausePendingTimer !== 0) {
      window.clearTimeout(this.pausePendingTimer);
      this.pausePendingTimer = 0;
    }
  }

  private armPausePendingTimeout(): void {
    if (this.pausePendingTimer !== 0) window.clearTimeout(this.pausePendingTimer);
    this.pausePendingTimer = window.setTimeout(() => {
      this.pausePendingTimer = 0;
      if (this.disposed) return;
      this.clearPausePending();
      this.render();
    }, 2500);
  }

  private applyPreferences(prefs: UserPreferences): void {
    this.prefs = prefs;
    applyGraphicsPreferences(prefs);
    applyHudOverlayPreferences(prefs);
    this.motionWatch?.refresh();
    this.speedUnitEl.textContent = speedUnitLabel(prefs.units);
    this.distUnitEl.textContent = distanceUnitLabel(prefs.units);
    this.el.dataset.size = prefs.hudSize;
    this.el.classList.toggle("hide-metrics", !prefs.hudMetrics);
    this.el.classList.toggle("hide-next", !prefs.hudNextSet);
    this.el.classList.toggle("hide-gradient-map", !prefs.hudGradientMap);
    // Refresh displayed speed/dist with the new units on the next samples;
    // clear stale numbers now so the old unit never sits beside the new label.
    const spd = this.valueEls[METRIC_SPEED];
    const dist = this.valueEls[METRIC_DISTANCE];
    if (spd) spd.textContent = "--";
    if (dist) dist.textContent = "--";
    // Size/visibility changes reflow the HUD and can change its height; render
    // and ask the shell to shrink-wrap to the new content height.
    this.render();
  }

  private startFrame(): void {
    if (this.rafId !== 0) return;
    this.lastFrame = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  private stopFrame(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private frame = (now: number): void => {
    if (this.disposed) return;
    const dt = Math.min(0.08, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    const state = this.store.state;
    const online = state.connected && state.sourceConnected;
    const phase = resolveHudActivityPhase(state.workoutState, this.routeRide);
    const pedaling = hudCadePedaling(phase, online);
    // Classic / No-nonsense workouts hide the Cade live cam card entirely;
    // skip its scene animation/drawing while hidden, but keep route distance
    // fresh so the Incline metric fallback still advances.
    const cadeVisible = this.cadeVisible();

    if (pedaling) {
      this.sceneDistanceM = this.distance.distanceM;
      if (cadeVisible) {
        // Sensor-speed mode ignores grade/weight; power/cadence/speed easing,
        // offline relax and crank/wheel phases all come from RiderTelemetry.
        this.telemetry.updateOnline(dt, 0, 0);
        this.animTimeS += dt;
      }
    } else if (cadeVisible) {
      // Ride/workout paused, finished, closed or offline: ease telemetry down
      // without advancing crank/wheel angles, scene time or road scroll so
      // Cade coasts to a stop instead of continuing the ride visuals.
      this.telemetry.updateOffline(dt);
    }

    const distanceM = this.sceneDistanceM;
    const inclinePct = this.currentInclinePct(phase);
    this.updateInclineUi(inclinePct);

    if (!cadeVisible) {
      this.rafId = requestAnimationFrame(this.frame);
      return;
    }

    // The HUD cam pulses off the raw latest HR reading (not the game's
    // smoothed HR), matching its pre-shared-model visual behaviour. Passing
    // `pedaling` as the online flag keeps `moving` false whenever Cade is held.
    const visual = this.telemetry.visualState(pedaling, this.reducedMotion, true);
    const biome = this.currentBiome();
    if (biome.id !== this.lastBiomeId) {
      this.lastBiomeId = biome.id;
      this.cadeTagEl.textContent = biome.name;
      this.cadeCanvas.dataset.biome = biome.id;
    }
    drawHudCadeScene(
      this.cadeCtx,
      biome,
      visual,
      inclinePct,
      distanceM * VISUAL_PX_PER_M,
      this.animTimeS,
      this.prefs.appearance,
    );

    if (now - this.lastAria > 500) {
      this.lastAria = now;
      this.cadeCanvas.setAttribute(
        "aria-label",
        `${CHARACTER_NAME} in ${biome.name}: ${Math.round(this.telemetry.smoothCadenceRpm)} rpm, ${formatSpeedValue(
          this.telemetry.smoothSpeedMps,
          this.prefs.units,
          1,
        )} ${speedUnitLabel(this.prefs.units)}, incline ${
          inclinePct >= 0 ? "+" : ""
        }${inclinePct.toFixed(1)}%`,
      );
    }
    this.rafId = requestAnimationFrame(this.frame);
  };

  private cadeVisible(): boolean {
    return resolveHudCadeVisible({
      cadeCam: this.prefs.hudCadeCam,
      inclinePct: this.routeInclinePct,
      trailId: this.routeTrailId,
    });
  }

  // Apply the shared Cade-cam visibility rule (user preference + classic
  // No-nonsense workout context) to the card and root layout hook. Hiding the
  // card removes it from the flex row so remaining cards reflow and the
  // Electron window shrink-wraps via the scheduled height sync.
  private paintCadeVisibility(): void {
    const visible = this.cadeVisible();
    this.el.classList.toggle("hide-cade", !visible);
    this.cadeEl.hidden = !visible;
  }

  private currentBiome(): Biome {
    const trail = this.routeTrailId ? getTrail(this.routeTrailId) : undefined;
    return trail?.biome ?? this.fallbackBiome;
  }

  // A workout (running, paused or showing its completion card) currently owns
  // the HUD's incline/trail context; a Free Ride clear must not wipe it.
  private workoutOwnsHud(): boolean {
    const status = this.store.state.workoutState?.status;
    return (
      status === WORKOUT_STATUS_RUNNING ||
      status === WORKOUT_STATUS_PAUSED ||
      status === WORKOUT_STATUS_FINISHED
    );
  }

  // Free Ride closed/cleared: reset route-specific HUD state to a neutral idle
  // pose so no stale trail biome, incline, gradient map or Cade pedalling pose
  // lingers if the HUD window is still open.
  private clearRouteState(): void {
    this.routeInclinePct = null;
    this.routeTrailId = null;
    this.lastBiomeId = null;
    this.sceneDistanceM = 0;
    this.animTimeS = 0;
    this.lastInclineUi = Number.NaN;
    this.distance.reset();
    this.telemetry.resetForRide();
  }

  // Active/paused/finished ride or workout: use the pushed route grade (Free
  // Ride, game-mode workouts) or the rolling fallback (standard workouts);
  // because sceneDistanceM freezes when not pedalling the fallback stops
  // changing too. Idle/closed: flat (+0.0%) unless a grade is still pushed.
  private currentInclinePct(phase: HudActivityPhase): number {
    if (phase === "idle") return this.routeInclinePct ?? 0;
    return this.routeInclinePct ?? inclinePercentAt(this.sceneDistanceM);
  }

  private updateInclineUi(pct: number): void {
    if (Math.abs(pct - this.lastInclineUi) < 0.05) return;
    this.lastInclineUi = pct;
    this.inclineValueEl.textContent = `${pct >= 0 ? "+" : "-"}${Math.abs(pct).toFixed(1)}`;
    this.inclineTileEl.classList.toggle("up", pct > 0.15);
    this.inclineTileEl.classList.toggle("down", pct < -0.15);
  }

  private onSamples(samples: SensorSample[]): void {
    this.telemetry.onSamples(samples);
    for (const s of samples) {
      const valueEl = this.valueEls[s.metric];
      if (valueEl) {
        valueEl.textContent = displayValue(s.metric, s.value, this.prefs.units).toFixed(1);
      }
      if (s.metric === METRIC_DISTANCE) this.distance.ingest(s.value);
    }
    this.render();
  }

  private render(): void {
    this.paint();
    this.scheduleHeightSync();
  }

  // Coalesce height syncs to at most one per animation frame (sample streams
  // and state bursts can call render several times in one frame).
  private scheduleHeightSync(): void {
    if (this.heightRaf !== 0) return;
    this.heightRaf = requestAnimationFrame(() => {
      this.heightRaf = 0;
      this.syncHeight();
    });
  }

  private paintPauseButton(workoutState: WorkoutState | null): void {
    const control = hudPauseControl(workoutState, {
      connected: this.store.state.connected,
      sourceConnected: this.store.state.sourceConnected,
      pending: this.pausePending,
    });
    this.pauseBtnEl.hidden = !control.visible;
    this.pauseBtnEl.textContent = control.label;
    this.pauseBtnEl.disabled = control.disabled;
    this.pauseBtnEl.setAttribute("aria-pressed", String(control.pressed));
    this.pauseBtnEl.title = control.title;
    this.pauseBtnEl.setAttribute("aria-label", control.title || control.label);
  }

  private paint(): void {
    const state = this.store.state;
    const workoutState = state.workoutState;
    if (this.pausePending && (workoutState?.status ?? null) !== this.pausePendingStatus) {
      this.clearPausePending();
    }
    const phase = resolveHudActivityPhase(workoutState, this.routeRide);
    const active = phase === "workout-running" || phase === "workout-paused";
    const finishedWorkout = phase === "workout-finished";
    const finishedRide = phase === "free-ride-finished";

    this.statusDotEl.classList.toggle("on", state.sourceConnected);
    this.workoutBlockEl.hidden = !active;
    if (!active) {
      // Next set sits beside the gradient map/Cade cam; hide it explicitly
      // whenever no workout owns the HUD (idle/finished/Free Ride).
      this.nextEl.hidden = true;
      this.nextEl.removeAttribute("aria-label");
    }
    this.paintPauseButton(active ? workoutState : null);
    this.progressEl.hidden = active || finishedWorkout || finishedRide;
    // Footer disappears entirely when both metrics and the status line are
    // hidden so the window shrinks instead of leaving an empty strip.
    this.footerEl.hidden = !this.prefs.hudMetrics && this.progressEl.hidden;
    this.hudEndedEl.hidden = !(finishedWorkout || finishedRide);
    this.paintCadeVisibility();
    this.paintGradientMap();

    if (active && workoutState) {
      this.paintWorkout(workoutState);
      return;
    }

    if (finishedWorkout && workoutState) {
      const steps = workoutState.stepCount;
      this.endedKickerEl.textContent = "WORKOUT COMPLETE";
      this.endedTitleEl.textContent = workoutState.workoutName || "Workout";
      this.endedMetaEl.textContent = `TIME ${formatClock(
        workoutState.totalElapsedS,
      )}${steps > 0 ? ` · ${steps} STEP${steps === 1 ? "" : "S"}` : ""}`;
      return;
    }

    if (finishedRide && this.routeRide) {
      const r = this.routeRide;
      const units = this.prefs.units;
      this.endedKickerEl.textContent = "TRAIL COMPLETE";
      this.endedTitleEl.textContent = r.trailName || "Trail";
      const parts = [
        `${formatDistanceValue(r.distanceM, units, 1)} ${distanceUnitLabel(units).toUpperCase()}`,
        `+${formatElevationValue(r.climbM, units, 0)} ${elevationUnitLabel(units).toUpperCase()}`,
        formatClock(r.elapsedS),
      ];
      if (r.postcards > 0) parts.push(`${r.postcards} POSTCARD${r.postcards === 1 ? "" : "S"}`);
      this.endedMetaEl.textContent = parts.join(" · ");
      return;
    }

    // Active Free Ride or neutral idle: elapsed is the ride's own time (0:00
    // when idle — never backend uptime) and idle never reads "free ride".
    const trainerState = state.trainerState;
    const line = resolveHudProgressLine({
      phase,
      ride: this.routeRide,
      sourceConnected: state.sourceConnected,
      trainerMode: trainerState?.mode ?? null,
      trainerControlState: trainerState?.controlState ?? null,
      trainerTargetW: trainerState?.targetW ?? null,
    });
    this.elapsedEl.textContent = formatClock(line.elapsedS);
    this.ergStatusEl.textContent = line.statusText;
    this.ergStatusEl.classList.toggle("on", line.statusOn);
  }

  // Gradient map panel: active workout → live mixed ERG/SIM interval profile
  // with step marker; Free Ride route → trail elevation profile with rider
  // marker. Idle/finished/unresolved states hide the panel entirely.
  private paintGradientMap(): void {
    if (!this.prefs.hudGradientMap) {
      this.gradientEl.hidden = true;
      this.lastGradientKey = "";
      return;
    }
    const state = this.store.state;
    const view = resolveHudGradientMap({
      workoutState: state.workoutState,
      workoutLibrary: state.workoutLibrary,
      ride: this.routeRide,
      trailId: this.routeTrailId,
      units: this.prefs.units,
      resolveTrail: (id) => getTrail(id),
    });
    if (view.mode === "none") {
      this.gradientEl.hidden = true;
      this.lastGradientKey = "";
      return;
    }
    this.gradientEl.hidden = false;
    this.gradientTitleEl.textContent = view.title;
    this.gradientMetaEl.textContent = view.meta;
    this.gradientCanvas.setAttribute("aria-label", view.ariaLabel);
    this.gradientEl.setAttribute("aria-label", `Gradient map: ${view.title}`);

    const rect = this.gradientCanvas.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) {
      // Canvas has no laid-out box yet (e.g. window still waking up); the
      // ResizeObserver repaints once it does.
      this.lastGradientKey = "";
      return;
    }
    const dpr = window.devicePixelRatio || 1;
    const cssW = Math.round(rect.width);
    const cssH = Math.round(rect.height);
    const key =
      view.mode === "workout"
        ? `w|${view.workoutId}|${view.steps.length}|${Math.round(
            view.totalDurationS,
          )}|${view.progress.stepIndex}|${Math.round(view.progress.progress * 500)}|${cssW}x${cssH}@${dpr}`
        : `r|${view.trailId}|${Math.round(view.progress * 1000)}|${cssW}x${cssH}@${dpr}`;
    if (key === this.lastGradientKey) return;
    this.lastGradientKey = key;

    if (view.mode === "workout") {
      // Reuses the shared mixed ERG/SIM profile renderer with per-set labels
      // off so the HUD keeps the bars + live step marker compact.
      drawPowerProfile(this.gradientCanvas, view.steps, view.progress, {
        labels: false,
        observeResize: false,
      });
      return;
    }
    // Route elevation profile: DPR-scaled backing store drawn in CSS-pixel
    // logical space so the shared pixel profile + Cade marker stay crisp.
    const backingW = Math.max(1, Math.round(cssW * dpr));
    const backingH = Math.max(1, Math.round(cssH * dpr));
    if (this.gradientCanvas.width !== backingW) this.gradientCanvas.width = backingW;
    if (this.gradientCanvas.height !== backingH) this.gradientCanvas.height = backingH;
    const ctx = this.gradientCanvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(backingW / cssW, 0, 0, backingH / cssH, 0, 0);
    drawElevationProfile(this.gradientCanvas, view.trail, {
      distanceM: view.distanceM,
      showMarker: true,
      logicalWidth: cssW,
      logicalHeight: cssH,
    });
  }

  private paintWorkout(st: WorkoutState): void {
    const paused = st.status === WORKOUT_STATUS_PAUSED;
    const steps = this.store.state.workoutLibrary.find((w) => w.id === st.workoutId)?.steps ?? [];
    const peak = workoutPeakPower(steps);
    const sim = st.targetMode === WORKOUT_STEP_MODE_SIM;
    this.el.style.setProperty("--effort", sim ? SIM_GRADE_COLOR : effortColor(powerRatio(st.targetPowerW, peak)));

    this.stepEl.textContent = `Step ${st.stepIndex + 1}/${st.stepCount}`;
    this.stepLabelEl.textContent = st.stepLabel;
    this.pausedEl.hidden = !paused;
    this.totalEl.textContent = `Total ${formatClock(st.totalElapsedS)}`;
    this.remainingEl.textContent = formatClock(st.stepRemainingS);

    // Mode-aware target hero: ERG power vs SIM grade, live interpolated
    // value, optional ramp range and mode badge, using the shared workout
    // helpers so the HUD matches the ride panels for mixed ERG/SIM workouts.
    const curStep = steps[st.stepIndex];
    const stepFrac =
      st.stepDurationS > 0
        ? Math.min(1, Math.max(0, 1 - st.stepRemainingS / st.stepDurationS))
        : 0;
    const display = describeWorkoutStepTarget(curStep, stepFrac, {
      targetMode: st.targetMode,
      targetPowerW: st.targetPowerW,
      targetGradeCentiPct: st.targetGradeCentiPct,
    });
    const targetIsSim = display.mode === "sim";
    this.modeEl.hidden = false;
    this.modeEl.textContent = display.modeLabel;
    this.modeEl.classList.toggle("sim", targetIsSim);
    this.modeEl.classList.toggle("erg", !targetIsSim);
    this.targetCardEl.classList.toggle("sim", targetIsSim);
    this.targetValueEl.textContent = display.currentText;
    this.targetRangeEl.textContent = display.rangeText;
    this.targetRangeEl.hidden = !display.isRamp;

    const latestPower = this.telemetry.powerWOrNull;
    const latestCadence = this.telemetry.cadenceRpmOrNull;
    // Live power + guidance.
    this.livePowerEl.textContent =
      latestPower !== null ? String(Math.round(latestPower)) : "--";
    this.powerCardEl.classList.toggle("sim", sim);

    let guideText = "";
    let deltaText = "";
    let guideOff = false;
    let guideOn = false;
    if (sim) {
      this.powerCardEl.classList.remove("off");
      this.powerGuideEl.textContent = "Grade sim";
      this.powerGuideEl.classList.remove("off", "on");
      guideText = "Grade sim · power free";
    } else {
      const power = powerGuidance(latestPower, st.targetPowerW);
      this.powerCardEl.classList.toggle("off", power.off);
      this.powerGuideEl.textContent = power.guide;
      this.powerGuideEl.classList.toggle("off", power.off);
      this.powerGuideEl.classList.toggle("on", power.active && !power.off);
      guideText = power.guide;
      guideOff = power.off;
      guideOn = power.active && !power.off;
      if (power.active && latestPower !== null) {
        const delta = Math.round(latestPower) - Math.round(st.targetPowerW);
        deltaText = `${delta > 0 ? "+" : ""}${delta} W`;
      }
    }
    this.targetGuideEl.textContent = guideText;
    this.targetGuideEl.hidden = guideText === "";
    this.targetGuideEl.classList.toggle("off", guideOff);
    this.targetGuideEl.classList.toggle("on", guideOn);
    this.targetDeltaEl.textContent = deltaText;
    this.targetDeltaEl.hidden = deltaText === "";
    this.targetDeltaEl.classList.toggle("off", guideOff);
    this.targetDeltaEl.classList.toggle("on", guideOn);

    const hasCadenceCue = st.targetCadenceRpm > 0;
    this.targetCadenceEl.textContent = hasCadenceCue ? `Cadence ${st.targetCadenceRpm} rpm` : "";
    this.targetCadenceEl.hidden = !hasCadenceCue;
    const targetAriaParts = [display.ariaLabel];
    if (guideText) targetAriaParts.push(guideText);
    if (deltaText) targetAriaParts.push(deltaText);
    if (hasCadenceCue) targetAriaParts.push(`cadence ${st.targetCadenceRpm} rpm`);
    this.targetCardEl.setAttribute("aria-label", targetAriaParts.join(", "));

    // Live cadence + guidance (no target cue when targetCadenceRpm is 0).
    this.liveCadenceEl.textContent =
      latestCadence !== null ? String(Math.round(latestCadence)) : "--";
    this.cadenceEl.textContent = hasCadenceCue ? String(st.targetCadenceRpm) : "—";
    const cadenceTarget = hasCadenceCue ? st.targetCadenceRpm : null;
    const cadence = cadenceGuidance(latestCadence, cadenceTarget);
    this.cadenceCardEl.classList.toggle("off", cadence.off);
    this.cadenceGuideEl.textContent = cadence.guide;
    this.cadenceGuideEl.classList.toggle("off", cadence.off);
    this.cadenceGuideEl.classList.toggle("on", cadence.active && !cadence.off);

    if (steps.length > 0) {
      this.renderNext(st, steps, peak);
    } else {
      this.nextEl.hidden = true;
      this.nextEl.innerHTML = "";
      this.nextEl.removeAttribute("aria-label");
    }
  }

  private renderNext(
    st: WorkoutState,
    steps: Workout["steps"],
    peak: number,
  ): void {
    this.nextEl.innerHTML = "";
    if (!this.prefs.hudNextSet) {
      this.nextEl.hidden = true;
      this.nextEl.removeAttribute("aria-label");
      return;
    }
    const head = document.createElement("div");
    head.className = "hud-card-head next-head";
    const kicker = document.createElement("span");
    kicker.className = "hud-card-kicker next-kicker";
    kicker.textContent = "Next set";
    head.append(kicker);

    const nextIndex = st.stepIndex + 1;
    if (nextIndex >= steps.length) {
      const fin = document.createElement("div");
      fin.className = "next-final";
      fin.textContent = "Final step — finish strong";
      this.nextEl.append(head, fin);
      this.nextEl.setAttribute("aria-label", "Next set: final step — finish strong");
      this.nextEl.hidden = false;
      return;
    }

    const inEl = document.createElement("span");
    inEl.className = "hud-card-meta next-in";
    inEl.textContent = `in ${formatClock(st.stepRemainingS)}`;
    head.append(inEl);

    const next = steps[nextIndex];
    const nextIsSim = isSimStep(next);
    const body = document.createElement("div");
    body.className = "next-body";
    const dot = document.createElement("span");
    dot.className = "next-dot";
    dot.style.background = nextIsSim
      ? SIM_GRADE_COLOR
      : effortColor(powerRatio((next.startPowerW + next.endPowerW) / 2, peak));

    const info = document.createElement("div");
    info.className = "next-info";
    const titleRow = document.createElement("div");
    titleRow.className = "next-title-row";
    const label = document.createElement("span");
    label.className = "next-label";
    label.textContent = next.label || `Step ${nextIndex + 1}`;
    const meta = document.createElement("span");
    meta.className = "next-meta";
    meta.textContent = `Step ${nextIndex + 1}/${steps.length} · ${formatClock(next.durationS)}`;
    titleRow.append(label, meta);

    const target = document.createElement("div");
    target.className = "next-target";
    target.classList.toggle("sim", nextIsSim);
    const targetText = formatStepTargetWithMode(next);
    const cadenceText = next.targetCadenceRpm > 0 ? ` · ${next.targetCadenceRpm} rpm` : "";
    target.textContent = `${targetText}${cadenceText}`;
    info.append(titleRow, target);
    body.append(dot, info);
    this.nextEl.append(head, body);
    this.nextEl.setAttribute(
      "aria-label",
      `Next set in ${formatClock(st.stepRemainingS)}: ${
        next.label || `Step ${nextIndex + 1}`
      }, ${formatClock(next.durationS)}, ${targetText}${
        next.targetCadenceRpm > 0 ? `, ${next.targetCadenceRpm} rpm` : ""
      }`,
    );
    this.nextEl.hidden = false;
  }

  // Ask the Electron shell to shrink-wrap the HUD window to its content.
  private lastHeight = 0;

  private syncHeight(): void {
    const height = Math.ceil(this.el.getBoundingClientRect().height);
    if (height > 0 && height !== this.lastHeight) {
      this.lastHeight = height;
      window.caferideHud?.setHeight(height);
    }
  }
}

function displayValue(metric: number, value: number, units: Units): number {
  switch (metric) {
    case METRIC_SPEED:
      return displayedSpeed(value, units); // m/s -> km/h or mph
    case METRIC_DISTANCE:
      return displayedDistance(value, units); // m -> km or mi
    default:
      return value;
  }
}
