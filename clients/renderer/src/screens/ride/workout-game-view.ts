// In-game workout view: renders the active structured workout inside the
// Pixel Trail world of the chosen map and overlays a compact workout HUD
// (interval, target, profile, next step, live metrics and controls). Trainer
// control stays with the backend workout runner — this view only sends the
// same pause/resume/stop/repeat intent calls as the classic workout panel.
import {
  SIM_GRADE_COLOR,
  WORKOUT_PAUSE_TRAINER,
  WORKOUT_PAUSE_USER,
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  effortColor,
  isSimStep,
  powerRatio,
  workoutPeakPower,
  type TelemetryClient,
  type WorkoutState,
  type WorkoutStep,
} from "@caferide/core";
import { formatClock, formatGradePct, formatStepTargetWithMode } from "../../app/format";
import {
  distanceUnitLabel,
  formatDistanceValue,
  formatSpeedValue,
  loadPreferences,
  onPreferencesChange,
  speedUnitLabel,
  type UserPreferences,
} from "../../app/preferences";
import { connectionStatusText } from "../../app/status";
import type { AppStore } from "../../app/store";
import { cadenceGuidance, powerGuidance } from "../../app/targets";
import {
  advanceWorkoutWorldDistance,
  describeWorkoutStepTarget,
  lapPosition,
  totalWorkoutDurationS,
  workoutProgress,
  type LiveWorkoutTargetFields,
  type WorkoutTargetDisplay,
} from "../../app/workout-launch";
import { drawPowerProfile } from "../../components/power-profile";
import { drawScene, TRAIL_HEIGHT, TRAIL_WIDTH } from "../../game/pixel-trail/renderer";
import type { RiderTelemetry } from "../../game/pixel-trail/rider-telemetry";
import { TRAILS } from "../../game/pixel-trail/trails";
import type { Ctx, Trail } from "../../game/pixel-trail/types";
import { loopedWorldInfo, VISUAL_PX_PER_M } from "../../game/pixel-trail/world";
import "../../styles/workout-game.css";

export interface WorkoutGameViewCallbacks {
  onHome(): void;
}

const HUD_LIVE_INTERVAL_MS = 90;

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

function span(className: string, text: string): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = className;
  el.textContent = text;
  return el;
}

function separator(): Text {
  return document.createTextNode("·");
}

function bold(text: string): HTMLElement {
  const el = document.createElement("b");
  el.textContent = text;
  return el;
}

// Same effort colour language as the classic workout panel: ERG targets use
// the workout-relative effort palette, SIM steps always use the SIM grade
// accent so a grade target never reads as an ERG colour.
function targetAccent(display: WorkoutTargetDisplay, peakPowerW: number): string {
  return display.mode === "sim"
    ? SIM_GRADE_COLOR
    : effortColor(powerRatio(display.value, peakPowerW));
}

function nextStepAccent(step: WorkoutStep, peakPowerW: number): string {
  if (isSimStep(step)) return SIM_GRADE_COLOR;
  const midPower = (step.startPowerW + step.endPowerW) / 2;
  return effortColor(powerRatio(midPower, peakPowerW));
}

export class WorkoutGameView {
  readonly el: HTMLElement;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: Ctx;
  private readonly telemetryEl: HTMLElement;
  private readonly hudSlotEl: HTMLElement;
  private readonly connDotEl: HTMLElement;
  private readonly connTextEl: HTMLElement;
  private readonly mapNameEl: HTMLElement;
  private readonly homeBtnEl: HTMLButtonElement;
  private readonly nameEl: HTMLElement;
  private readonly stepChipEl: HTMLElement;
  private readonly stepLabelEl: HTMLElement;
  private readonly remainingEl: HTMLElement;
  private readonly stepFracEl: HTMLElement;
  private readonly elapsedEl: HTMLElement;
  private readonly totalRemainingEl: HTMLElement;
  private readonly barFillEl: HTMLElement;
  private readonly targetEl: HTMLElement;
  private readonly targetModeEl: HTMLElement;
  private readonly targetTagEl: HTMLElement;
  private readonly targetCurrentEl: HTMLElement;
  private readonly targetRangeEl: HTMLElement;
  private readonly powerGuideEl: HTMLElement;
  private readonly profileCardEl: HTMLElement;
  private readonly profileMetaEl: HTMLElement;
  private readonly profileEl: HTMLCanvasElement;
  private readonly nextEl: HTMLElement;
  private readonly pausedBannerEl: HTMLElement;
  private readonly pauseReasonEl: HTMLElement;
  private readonly offlineBannerEl: HTMLElement;
  private readonly pauseBtnEl: HTMLButtonElement;
  private readonly stopBtnEl: HTMLButtonElement;
  private readonly powerStatEl: HTMLElement;
  private readonly livePowerEl: HTMLElement;
  private readonly powerBarEl: HTMLElement;
  private readonly powerMarkerEl: HTMLElement;
  private readonly hrStatEl: HTMLElement;
  private readonly liveHrEl: HTMLElement;
  private readonly hrBarEl: HTMLElement;
  private readonly cadenceStatEl: HTMLElement;
  private readonly liveCadenceEl: HTMLElement;
  private readonly cadenceBarEl: HTMLElement;
  private readonly liveSpeedEl: HTMLElement;
  private readonly speedBarEl: HTMLElement;
  private readonly speedUnitEl: HTMLElement;
  private readonly gradeStatEl: HTMLElement;
  private readonly liveGradeEl: HTMLElement;
  private readonly gradeBarEl: HTMLElement;
  private readonly liveDistEl: HTMLElement;
  private readonly distUnitEl: HTMLElement;
  private readonly completeEl: HTMLElement;
  private readonly completeTitleEl: HTMLElement;
  private readonly completeTimeEl: HTMLElement;
  private readonly completeStepsEl: HTMLElement;
  private readonly completeMapEl: HTMLElement;
  private readonly completeDistEl: HTMLElement;
  private readonly repeatBtnEl: HTMLButtonElement;
  private readonly completeHomeBtnEl: HTMLButtonElement;

  private trail: Trail;
  private worldDistanceM = 0;
  private animTimeS = 0;
  private visible = false;
  private disposed = false;
  private rafId = 0;
  private lastNow = 0;
  private lastLive = 0;
  private lastStatus = WORKOUT_STATUS_IDLE;
  private lastWorkoutId: string | null = null;
  private lastHudIncline: number | null = null;
  private lastHudTrailId: string | null = null;
  private guideTargetW: number | null = null;
  private guideCadenceRpm: number | null = null;
  private guideSim = false;

  private prefs: UserPreferences = loadPreferences();
  private resizeObserver: ResizeObserver | null = null;
  private readonly reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  private reducedMotion = this.reducedQuery.matches;
  private readonly disposers: Array<() => void> = [];

  private readonly onPauseClick = (): void => {
    const st = this.store.state.workoutState;
    if (!st) return;
    this.client.setWorkoutPaused(st.status !== WORKOUT_STATUS_PAUSED);
  };

  private readonly onStopClick = (): void => {
    this.client.stopWorkout();
  };

  private readonly onRepeatClick = (): void => {
    const id = this.store.state.workoutState?.workoutId;
    if (id) this.client.startWorkout(id);
  };

  private readonly onHomeClick = (): void => {
    this.callbacks.onHome();
  };

  private readonly onVisibilityChange = (): void => {
    this.syncLoop();
  };

  private readonly onReducedMotionChange = (ev: MediaQueryListEvent): void => {
    this.reducedMotion = ev.matches;
  };

  private readonly onWindowResize = (): void => {
    this.resizeCanvas();
  };

  constructor(
    private readonly store: AppStore,
    private readonly client: TelemetryClient,
    private readonly callbacks: WorkoutGameViewCallbacks,
    private readonly telemetry: RiderTelemetry,
    trail: Trail = TRAILS[0],
  ) {
    this.trail = trail;

    this.el = document.createElement("section");
    this.el.id = "workout-game";
    this.el.className = "wg";
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="trail-stage wg-stage">
        <canvas id="wg-canvas" class="trail-canvas wg-canvas" width="${TRAIL_WIDTH}" height="${TRAIL_HEIGHT}"
          role="img" aria-label="Pixel Trail workout world"></canvas>

        <div class="trail-menubar wg-menubar">
          <button class="trail-menu-btn" id="wg-home-btn" type="button" aria-label="Back to Home">‹ Home</button>
          <span class="wg-map-chip">
            <span class="wg-map-kicker">Map</span>
            <b id="wg-map-name">—</b>
          </span>
          <span class="trail-conn" aria-live="polite">
            <i class="trail-conn-dot" id="wg-conn-dot"></i>
            <span class="trail-conn-text" id="wg-conn-text">connecting…</span>
          </span>
          <span class="trail-menu-spacer"></span>
          <span class="wg-mode-badge">Game mode</span>
          <span class="trail-hud-slot wg-hud-slot" id="wg-hud-slot"></span>
        </div>

        <div class="wg-hud-top">
          <section class="wg-panel wg-workout" aria-label="Workout progress">
            <div class="wg-workout-head">
              <span class="wg-eyebrow">Workout</span>
              <span class="wg-name" id="wg-name">Workout</span>
              <span class="wg-step-chip" id="wg-step-chip">Step 1 / 1</span>
            </div>
            <div class="wg-step-line">
              <span class="wg-step-label" id="wg-step-label"></span>
            </div>
            <div class="wg-hero">
              <div class="wg-time">
                <div class="wg-countdown" id="wg-remaining">0:00</div>
                <div class="wg-totals">
                  <span>Step <b id="wg-step-frac">0%</b></span>
                  <span>Elapsed <b id="wg-elapsed">0:00</b></span>
                  <span>Left <b id="wg-total-remaining">0:00</b></span>
                </div>
                <div class="wg-bar"><div class="wg-bar-fill" id="wg-bar-fill"></div></div>
              </div>
              <div class="wg-target" id="wg-target" role="group" aria-label="Interval target">
                <div class="wg-target-top">
                  <span class="wg-target-mode" id="wg-target-mode">ERG</span>
                  <span class="wg-target-tag" id="wg-target-tag">Target</span>
                </div>
                <div class="wg-target-value" id="wg-target-current">0 W</div>
                <div class="wg-target-range" id="wg-target-range" hidden></div>
                <div class="wg-target-guide" id="wg-power-guide" aria-live="off"></div>
              </div>
            </div>
          </section>

          <section class="wg-panel wg-profile-card" id="wg-profile-card" aria-label="Workout profile">
            <div class="wg-profile-head">
              <span class="wg-eyebrow">Workout map</span>
              <span class="wg-profile-meta" id="wg-profile-meta">0% complete</span>
            </div>
            <canvas class="wg-profile" id="wg-profile" width="960" height="108"
              role="img" aria-label="Whole-workout effort profile"></canvas>
            <div class="wg-next" id="wg-next"></div>
          </section>
        </div>

        <div class="wg-center" aria-live="polite">
          <div class="wg-banner" id="wg-paused-banner" hidden>
            <span class="wg-banner-kicker">Paused</span>
            <span class="wg-banner-reason" id="wg-pause-reason"></span>
            <span class="wg-banner-hint">The world is frozen until you resume.</span>
          </div>
          <div class="wg-banner wg-banner-offline" id="wg-offline-banner" hidden>
            <span class="wg-banner-kicker">Waiting for trainer…</span>
            <span class="wg-banner-hint">The workout and world resume once your sensors reconnect.</span>
          </div>
        </div>

        <div class="wg-hud-bottom">
          <div class="wg-controls" id="wg-controls" role="group" aria-label="Workout controls">
            <button class="wg-btn" id="wg-pause-btn" type="button" aria-pressed="false">Pause</button>
            <button class="wg-btn wg-btn-danger" id="wg-stop-btn" type="button">Stop</button>
          </div>
          <div class="wg-telemetry" id="wg-telemetry" aria-label="Live ride metrics">
            <div class="wg-stat power" id="wg-stat-power">
              <span class="wg-stat-label">Power</span>
              <div class="wg-stat-read"><b id="wg-live-power">--</b><i>W</i></div>
              <div class="wg-stat-bar">
                <span id="wg-power-bar"></span>
                <span class="wg-stat-marker" id="wg-power-marker" hidden></span>
              </div>
            </div>
            <div class="wg-stat hr" id="wg-stat-hr">
              <span class="wg-stat-label">Heart <i class="wg-heart" aria-hidden="true">♥</i></span>
              <div class="wg-stat-read"><b id="wg-live-hr">--</b><i>bpm</i></div>
              <div class="wg-stat-bar"><span id="wg-hr-bar"></span></div>
            </div>
            <div class="wg-stat cadence" id="wg-stat-cadence">
              <span class="wg-stat-label">Cadence</span>
              <div class="wg-stat-read"><b id="wg-live-cadence">--</b><i>rpm</i></div>
              <div class="wg-stat-bar"><span id="wg-cadence-bar"></span></div>
            </div>
            <div class="wg-stat speed" id="wg-stat-speed">
              <span class="wg-stat-label">Speed</span>
              <div class="wg-stat-read"><b id="wg-live-speed">--</b><i id="wg-speed-unit">km/h</i></div>
              <div class="wg-stat-bar"><span id="wg-speed-bar"></span></div>
            </div>
            <div class="wg-stat grade" id="wg-stat-grade">
              <span class="wg-stat-label">Grade</span>
              <div class="wg-stat-read"><b id="wg-live-grade">0.0%</b></div>
              <div class="wg-stat-bar"><span id="wg-grade-bar"></span></div>
            </div>
            <div class="wg-stat dist" id="wg-stat-dist">
              <span class="wg-stat-label">Distance</span>
              <div class="wg-stat-read"><b id="wg-live-dist">0.00</b><i id="wg-dist-unit">km</i></div>
            </div>
          </div>
        </div>

        <div class="wg-complete" id="wg-complete" hidden>
          <div class="wg-complete-card" role="dialog" aria-modal="true" aria-labelledby="wg-complete-title">
            <div class="wg-complete-kicker">Workout complete</div>
            <h2 id="wg-complete-title">Workout</h2>
            <div class="wg-complete-stats">
              <div><span>Time</span><b id="wg-complete-time">0:00</b></div>
              <div><span>Steps</span><b id="wg-complete-steps">0 / 0</b></div>
              <div><span>Map</span><b id="wg-complete-map">—</b></div>
              <div><span>Distance</span><b id="wg-complete-dist">0.0 km</b></div>
            </div>
            <div class="wg-complete-actions">
              <button class="wg-btn wg-btn-primary" id="wg-repeat-btn" type="button">Repeat</button>
              <button class="wg-btn" id="wg-complete-home-btn" type="button">Back to Home</button>
            </div>
          </div>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.canvas = q<HTMLCanvasElement>("#wg-canvas");
    const context = this.canvas.getContext("2d");
    if (!context) throw new Error("2d canvas context unavailable");
    this.ctx = context;
    this.ctx.imageSmoothingEnabled = false;

    this.telemetryEl = q("#wg-telemetry");
    this.hudSlotEl = q("#wg-hud-slot");
    this.connDotEl = q("#wg-conn-dot");
    this.connTextEl = q("#wg-conn-text");
    this.mapNameEl = q("#wg-map-name");
    this.homeBtnEl = q<HTMLButtonElement>("#wg-home-btn");
    this.nameEl = q("#wg-name");
    this.stepChipEl = q("#wg-step-chip");
    this.stepLabelEl = q("#wg-step-label");
    this.remainingEl = q("#wg-remaining");
    this.stepFracEl = q("#wg-step-frac");
    this.elapsedEl = q("#wg-elapsed");
    this.totalRemainingEl = q("#wg-total-remaining");
    this.barFillEl = q("#wg-bar-fill");
    this.targetEl = q("#wg-target");
    this.targetModeEl = q("#wg-target-mode");
    this.targetTagEl = q("#wg-target-tag");
    this.targetCurrentEl = q("#wg-target-current");
    this.targetRangeEl = q("#wg-target-range");
    this.powerGuideEl = q("#wg-power-guide");
    this.profileCardEl = q("#wg-profile-card");
    this.profileMetaEl = q("#wg-profile-meta");
    this.profileEl = q<HTMLCanvasElement>("#wg-profile");
    this.nextEl = q("#wg-next");
    this.pausedBannerEl = q("#wg-paused-banner");
    this.pauseReasonEl = q("#wg-pause-reason");
    this.offlineBannerEl = q("#wg-offline-banner");
    this.pauseBtnEl = q<HTMLButtonElement>("#wg-pause-btn");
    this.stopBtnEl = q<HTMLButtonElement>("#wg-stop-btn");
    this.powerStatEl = q("#wg-stat-power");
    this.livePowerEl = q("#wg-live-power");
    this.powerBarEl = q("#wg-power-bar");
    this.powerMarkerEl = q("#wg-power-marker");
    this.hrStatEl = q("#wg-stat-hr");
    this.liveHrEl = q("#wg-live-hr");
    this.hrBarEl = q("#wg-hr-bar");
    this.cadenceStatEl = q("#wg-stat-cadence");
    this.liveCadenceEl = q("#wg-live-cadence");
    this.cadenceBarEl = q("#wg-cadence-bar");
    this.liveSpeedEl = q("#wg-live-speed");
    this.speedBarEl = q("#wg-speed-bar");
    this.speedUnitEl = q("#wg-speed-unit");
    this.gradeStatEl = q("#wg-stat-grade");
    this.liveGradeEl = q("#wg-live-grade");
    this.gradeBarEl = q("#wg-grade-bar");
    this.liveDistEl = q("#wg-live-dist");
    this.distUnitEl = q("#wg-dist-unit");
    this.completeEl = q("#wg-complete");
    this.completeTitleEl = q("#wg-complete-title");
    this.completeTimeEl = q("#wg-complete-time");
    this.completeStepsEl = q("#wg-complete-steps");
    this.completeMapEl = q("#wg-complete-map");
    this.completeDistEl = q("#wg-complete-dist");
    this.repeatBtnEl = q<HTMLButtonElement>("#wg-repeat-btn");
    this.completeHomeBtnEl = q<HTMLButtonElement>("#wg-complete-home-btn");

    this.homeBtnEl.addEventListener("click", this.onHomeClick);
    this.completeHomeBtnEl.addEventListener("click", this.onHomeClick);
    this.pauseBtnEl.addEventListener("click", this.onPauseClick);
    this.stopBtnEl.addEventListener("click", this.onStopClick);
    this.repeatBtnEl.addEventListener("click", this.onRepeatClick);

    this.resizeCanvas();
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resizeCanvas());
      this.resizeObserver.observe(this.canvas);
    } else {
      window.addEventListener("resize", this.onWindowResize);
      this.disposers.push(() => window.removeEventListener("resize", this.onWindowResize));
    }

    this.prefs = loadPreferences();
    this.reducedQuery.addEventListener("change", this.onReducedMotionChange);
    this.disposers.push(() => {
      this.reducedQuery.removeEventListener("change", this.onReducedMotionChange);
    });
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.disposers.push(() => {
      document.removeEventListener("visibilitychange", this.onVisibilityChange);
    });
    this.disposers.push(
      this.store.watch(
        ["workoutState", "workoutLibrary", "connected", "sourceConnected"],
        () => this.handleStoreChange(),
      ),
    );
    this.disposers.push(
      onPreferencesChange((prefs) => {
        this.prefs = prefs;
        this.renderLive();
      }),
    );

    this.handleStoreChange();
  }

  // ---- Public API used by RideScreen ----------------------------------------

  // Choose the map the workout is ridden in. Resets the looped scenery to the
  // start of the map; the next active workout session resets telemetry too.
  setTrail(trail: Trail): void {
    if (this.disposed) return;
    this.trail = trail;
    this.worldDistanceM = 0;
    this.animTimeS = 0;
    this.lastNow = performance.now();
    this.lastLive = 0;
    this.lastHudIncline = null;
    this.lastHudTrailId = null;
    this.renderAll();
  }

  get currentTrail(): Trail {
    return this.trail;
  }

  // In-frame menu slot that hosts the pop-out HUD button while the game
  // workout stage owns the full-viewport frame (moved in by RideScreen).
  get hudSlot(): HTMLElement {
    return this.hudSlotEl;
  }

  get distanceM(): number {
    return this.worldDistanceM;
  }

  setVisible(visible: boolean): void {
    if (this.disposed) return;
    if (this.visible === visible) {
      this.el.hidden = !visible;
      return;
    }
    this.visible = visible;
    this.el.hidden = !visible;
    if (visible) {
      // Entering the stage for an active workout starts a fresh ride: world
      // at the map start and telemetry seeded from the rider's live readings.
      const status = this.store.state.workoutState?.status ?? WORKOUT_STATUS_IDLE;
      if (status === WORKOUT_STATUS_RUNNING || status === WORKOUT_STATUS_PAUSED) {
        this.beginSession();
      }
      this.lastNow = performance.now();
      this.lastLive = 0;
      // This stage now owns the pop-out HUD's trail/biome context, so force a
      // fresh incline+trail push even if the cached values look unchanged.
      this.lastHudIncline = null;
      this.lastHudTrailId = null;
      this.resizeCanvas();
      this.renderAll();
      this.pushHudIncline();
      this.syncLoop();
    } else {
      this.stopLoop();
      this.lastHudIncline = null;
      this.lastHudTrailId = null;
      // Leaving the game stage releases its HUD trail context; the next owner
      // (standard workout or Free Ride) replaces it with its own trail id.
      window.caferide?.setHudIncline(null, null);
    }
  }

  // Re-render the HUD for store changes (workout state / library / connection).
  update(): void {
    if (this.disposed) return;
    this.handleStoreChange();
  }

  // Cheap DOM refresh for the sample stream; the internal frame loop also
  // refreshes live metrics while the view is visible.
  updateLive(): void {
    if (this.disposed) return;
    this.renderLive();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.visible = false;
    this.stopLoop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.homeBtnEl.removeEventListener("click", this.onHomeClick);
    this.completeHomeBtnEl.removeEventListener("click", this.onHomeClick);
    this.pauseBtnEl.removeEventListener("click", this.onPauseClick);
    this.stopBtnEl.removeEventListener("click", this.onStopClick);
    this.repeatBtnEl.removeEventListener("click", this.onRepeatClick);
    this.el.remove();
  }

  // ---- Store / lifecycle ------------------------------------------------------

  private handleStoreChange(): void {
    const state = this.store.state;
    const st = state.workoutState;
    const status = st?.status ?? WORKOUT_STATUS_IDLE;
    const prevStatus = this.lastStatus;
    const prevWorkoutId = this.lastWorkoutId;
    const active = status === WORKOUT_STATUS_RUNNING || status === WORKOUT_STATUS_PAUSED;

    // A fresh session starts when an active workout appears from idle/finished
    // or a different workout replaces the current one; pause/resume keeps the
    // world where it is. Only the visible game view touches shared telemetry,
    // so a classic-panel workout never has its smoothing/phases reset here.
    if (
      this.visible &&
      st &&
      active &&
      (prevStatus === WORKOUT_STATUS_IDLE ||
        prevStatus === WORKOUT_STATUS_FINISHED ||
        prevWorkoutId !== st.workoutId)
    ) {
      this.beginSession();
    }

    this.lastStatus = status;
    this.lastWorkoutId = st?.workoutId ?? null;
    this.renderAll();

    if (
      this.visible &&
      status === WORKOUT_STATUS_FINISHED &&
      prevStatus !== WORKOUT_STATUS_FINISHED
    ) {
      this.repeatBtnEl.focus({ preventScroll: true });
    }
  }

  // Mirror the chosen map + live grade to the pop-out HUD (biome + incline)
  // through the same hud:incline channel Free Ride uses, but only while this
  // game stage is the visible ride.
  private pushHudIncline(): void {
    if (!this.visible) return;
    const trail = this.trail;
    const pos = lapPosition(this.worldDistanceM, trail.distanceM);
    const rounded = Math.round(trail.gradePctAt(pos.lapDistanceM) * 10) / 10;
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

  private beginSession(): void {
    this.worldDistanceM = 0;
    this.animTimeS = 0;
    this.lastNow = performance.now();
    this.lastLive = 0;
    this.telemetry.resetForRide();
  }

  private syncLoop(): void {
    const shouldRun = this.visible && !document.hidden;
    if (shouldRun && this.rafId === 0) {
      this.lastNow = performance.now();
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

  // Render into a backing store sized to the displayed canvas so pixel art
  // stays crisp at the device resolution (same approach as PixelTrail). All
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
    this.ctx.setTransform(
      this.canvas.width / TRAIL_WIDTH,
      0,
      0,
      this.canvas.height / TRAIL_HEIGHT,
      0,
      0,
    );
    this.ctx.imageSmoothingEnabled = false;
  }

  // ---- Frame loop ---------------------------------------------------------------

  private frame = (now: number): void => {
    if (!this.visible || this.disposed) {
      this.rafId = 0;
      return;
    }
    const dt = Math.min(0.08, Math.max(0, (now - this.lastNow) / 1000));
    this.lastNow = now;

    const state = this.store.state;
    const ws = state.workoutState;
    const online = state.connected && state.sourceConnected;
    const status = ws?.status ?? WORKOUT_STATUS_IDLE;
    // World and rider only advance while the workout is running and online;
    // paused, finished, idle and offline frames freeze the scene.
    const riding = status === WORKOUT_STATUS_RUNNING && online;
    const trail = this.trail;
    const lapLengthM = trail.distanceM;

    if (riding) {
      this.animTimeS += dt;
      const before = lapPosition(this.worldDistanceM, lapLengthM);
      const gradePct = trail.gradePctAt(before.lapDistanceM);
      this.telemetry.updateOnline(dt, gradePct, this.prefs.weightKg);
      this.worldDistanceM = advanceWorkoutWorldDistance(
        this.worldDistanceM,
        this.telemetry.smoothSpeedMps,
        dt,
      );
    } else {
      this.telemetry.updateOffline(dt);
    }

    const pos = lapPosition(this.worldDistanceM, lapLengthM);
    const info = loopedWorldInfo(trail, pos.lapDistanceM, this.worldDistanceM);
    const visual = this.telemetry.visualState(riding, this.reducedMotion);
    const scrollPx = pos.lapDistanceM * VISUAL_PX_PER_M;

    // Keep the logical 480x270 transform in sync with the backing store.
    this.ctx.setTransform(
      this.canvas.width / TRAIL_WIDTH,
      0,
      0,
      this.canvas.height / TRAIL_HEIGHT,
      0,
      0,
    );
    this.ctx.imageSmoothingEnabled = false;
    drawScene(this.ctx, info, visual, this.animTimeS, scrollPx, this.prefs.appearance);

    if (now - this.lastLive >= HUD_LIVE_INTERVAL_MS || this.lastLive === 0) {
      this.lastLive = now;
      this.renderLive();
    }
    this.rafId = requestAnimationFrame(this.frame);
  };

  // ---- HUD rendering ------------------------------------------------------------

  private renderAll(): void {
    this.renderStructure();
    this.renderLive();
  }

  private clearProfile(): void {
    this.profileEl
      .getContext("2d")
      ?.clearRect(0, 0, this.profileEl.width, this.profileEl.height);
  }

  private renderStructure(): void {
    const state = this.store.state;
    const st = state.workoutState;
    const status = st?.status ?? WORKOUT_STATUS_IDLE;
    const online = state.connected && state.sourceConnected;
    const active = st !== null && status !== WORKOUT_STATUS_IDLE;
    const running = status === WORKOUT_STATUS_RUNNING;
    const paused = status === WORKOUT_STATUS_PAUSED;
    const finished = status === WORKOUT_STATUS_FINISHED;

    this.el.classList.toggle("is-running", running);
    this.el.classList.toggle("is-paused", paused);
    this.el.classList.toggle("is-finished", finished);
    this.el.classList.toggle("is-idle", !active);
    this.el.classList.toggle("is-offline", active && running && !online);

    this.connTextEl.textContent = connectionStatusText(state);
    this.connDotEl.classList.toggle("online", online);
    this.connDotEl.classList.toggle("offline", !online);
    this.mapNameEl.textContent = this.trail.name;

    this.pausedBannerEl.hidden = !paused;
    this.offlineBannerEl.hidden = !(running && !online);
    this.completeEl.hidden = !finished;

    if (!active || !st) {
      this.guideTargetW = null;
      this.guideCadenceRpm = null;
      this.guideSim = false;
      this.nameEl.textContent = "No active workout";
      this.stepChipEl.textContent = "";
      this.stepChipEl.hidden = true;
      this.stepLabelEl.textContent = "Start a workout to ride it here.";
      this.remainingEl.textContent = "0:00";
      this.stepFracEl.textContent = "0%";
      this.elapsedEl.textContent = "0:00";
      this.totalRemainingEl.textContent = "0:00";
      this.barFillEl.style.width = "0%";
      this.targetEl.hidden = true;
      this.profileCardEl.hidden = true;
      this.nextEl.hidden = true;
      this.nextEl.innerHTML = "";
      this.completeEl.hidden = true;
      this.el.style.setProperty("--wg-effort", "var(--accent)");
      this.clearProfile();
      return;
    }

    this.stepChipEl.hidden = false;
    this.targetEl.hidden = false;
    this.profileCardEl.hidden = false;
    this.nextEl.hidden = false;

    const workout = state.workoutLibrary.find((w) => w.id === st.workoutId);
    const steps = workout?.steps ?? [];
    const totalDurationS = totalWorkoutDurationS(steps);
    const progress = workoutProgress({
      stepDurationS: st.stepDurationS,
      stepRemainingS: st.stepRemainingS,
      totalElapsedS: st.totalElapsedS,
      workoutRemainingS: st.workoutRemainingS,
      totalDurationS,
    });
    const step = steps[st.stepIndex];
    const next = steps[st.stepIndex + 1];
    const liveTarget: LiveWorkoutTargetFields = {
      targetMode: st.targetMode,
      targetPowerW: st.targetPowerW,
      targetGradeCentiPct: st.targetGradeCentiPct,
    };
    const display = describeWorkoutStepTarget(
      step,
      progress.stepElapsedFrac,
      liveTarget,
    );
    const peakPowerW = workoutPeakPower(steps);
    this.el.style.setProperty("--wg-effort", targetAccent(display, peakPowerW));

    const name = st.workoutName || workout?.name || "Workout";
    this.nameEl.textContent = name;

    const stepNumber = Math.min(st.stepIndex + 1, Math.max(st.stepCount, 1));
    this.stepChipEl.textContent = `Step ${stepNumber} / ${st.stepCount}`;
    this.stepLabelEl.textContent =
      st.stepLabel || step?.label || `Step ${stepNumber}`;

    this.remainingEl.textContent = formatClock(progress.stepRemainingS);
    this.stepFracEl.textContent = `${Math.round(progress.stepElapsedFrac * 100)}%`;
    this.elapsedEl.textContent = formatClock(progress.totalElapsedS);
    this.totalRemainingEl.textContent = formatClock(progress.workoutRemainingS);
    this.barFillEl.style.width = `${(progress.stepElapsedFrac * 100).toFixed(1)}%`;

    // Current interval target: ERG watts or SIM grade, with ramp range.
    this.targetEl.dataset.mode = display.mode;
    this.targetEl.setAttribute("aria-label", display.ariaLabel);
    this.targetModeEl.textContent = display.modeLabel;
    this.targetTagEl.textContent = display.isRamp ? "Ramp" : "Target";
    this.targetCurrentEl.textContent = display.currentText;
    this.targetRangeEl.textContent = display.isRamp ? display.rangeText : "";
    this.targetRangeEl.hidden = !display.isRamp;

    this.guideSim = display.mode === "sim";
    this.guideTargetW = display.mode === "erg" ? Math.max(0, display.value) : null;
    this.guideCadenceRpm = st.targetCadenceRpm > 0 ? st.targetCadenceRpm : null;

    // Whole-workout profile with the live marker + next interval preview.
    this.profileMetaEl.textContent = `${Math.round(progress.workoutElapsedFrac * 100)}% complete`;
    this.profileEl.setAttribute(
      "aria-label",
      `Whole-workout effort profile: step ${stepNumber} of ${st.stepCount}, ${Math.round(progress.workoutElapsedFrac * 100)} percent complete`,
    );
    if (steps.length > 0) {
      drawPowerProfile(this.profileEl, steps, {
        stepIndex: Math.min(Math.max(st.stepIndex, 0), steps.length - 1),
        progress: progress.stepElapsedFrac,
      });
    } else {
      this.clearProfile();
    }

    this.nextEl.innerHTML = "";
    if (next) {
      const dot = span("wg-next-dot", "");
      dot.style.background = nextStepAccent(next, peakPowerW);
      this.nextEl.append(
        span("wg-next-badge", "Next"),
        dot,
        span("wg-next-in", `in ${formatClock(progress.stepRemainingS)}`),
        separator(),
        span("wg-next-label", next.label || `Step ${stepNumber + 1}`),
        separator(),
        bold(formatClock(next.durationS)),
        separator(),
        bold(formatStepTargetWithMode(next)),
      );
      if (next.targetCadenceRpm > 0) {
        this.nextEl.append(separator(), bold(`${next.targetCadenceRpm} rpm`));
      }
    } else {
      this.nextEl.append(
        span("wg-next-final", "Final step — finish strong"),
      );
    }

    // Pause banner + controls.
    if (paused) {
      this.pauseReasonEl.textContent =
        st.pauseReason === WORKOUT_PAUSE_USER
          ? "Paused by you"
          : st.pauseReason === WORKOUT_PAUSE_TRAINER
            ? "Trainer disconnected"
            : "Workout paused";
    } else {
      this.pauseReasonEl.textContent = "";
    }
    const pausedNow = status === WORKOUT_STATUS_PAUSED;
    this.pauseBtnEl.textContent = pausedNow ? "Resume" : "Pause";
    this.pauseBtnEl.setAttribute("aria-pressed", String(pausedNow));
    this.pauseBtnEl.disabled = finished;
    this.stopBtnEl.disabled = finished;

    // Completion overlay.
    if (finished) {
      this.guideTargetW = null;
      this.guideCadenceRpm = null;
      this.guideSim = false;
      this.completeTitleEl.textContent = name;
      this.completeTimeEl.textContent = formatClock(progress.totalElapsedS);
      this.completeStepsEl.textContent = `${st.stepCount} / ${st.stepCount}`;
      this.completeMapEl.textContent = this.trail.name;
      this.completeDistEl.textContent = `${formatDistanceValue(
        this.worldDistanceM,
        this.prefs.units,
        1,
      )} ${distanceUnitLabel(this.prefs.units)}`;
    }
  }

  private renderLive(): void {
    const state = this.store.state;
    const st: WorkoutState | null = state.workoutState;
    const active =
      st !== null &&
      st.status !== WORKOUT_STATUS_IDLE &&
      st.status !== WORKOUT_STATUS_FINISHED;
    const units = this.prefs.units;

    const power = this.telemetry.powerWOrNull;
    const powerValue = power ?? 0;
    this.livePowerEl.textContent = power !== null ? String(Math.round(power)) : "--";
    const powerTarget = active ? this.guideTargetW : null;
    const simGuide = active && this.guideSim;
    if (simGuide) {
      // SIM steps target grade: power is free, so never show off-target watts.
      this.powerStatEl.classList.remove("off", "on-target");
      this.powerStatEl.classList.add("sim");
      this.powerGuideEl.textContent = "Grade sim · power free";
      this.powerGuideEl.classList.remove("off", "on");
    } else {
      this.powerStatEl.classList.remove("sim");
      const powerGuide = powerGuidance(power, powerTarget);
      this.powerStatEl.classList.toggle("off", active && powerGuide.off);
      this.powerStatEl.classList.toggle(
        "on-target",
        active && powerGuide.active && !powerGuide.off,
      );
      this.powerGuideEl.textContent = active ? powerGuide.guide : "";
      this.powerGuideEl.classList.toggle("on", active && powerGuide.active && !powerGuide.off);
      this.powerGuideEl.classList.toggle("off", active && powerGuide.off);
    }
    this.powerBarEl.style.transform = `scaleX(${clamp01(powerValue / 400).toFixed(3)})`;
    if (powerTarget !== null) {
      this.powerMarkerEl.hidden = false;
      this.powerMarkerEl.style.left = `${(clamp01(powerTarget / 400) * 100).toFixed(1)}%`;
    } else {
      this.powerMarkerEl.hidden = true;
    }

    const hr = this.telemetry.heartRateBpm;
    this.liveHrEl.textContent = hr !== null ? String(Math.round(hr)) : "--";
    this.hrBarEl.style.transform = `scaleX(${clamp01(
      hr === null ? 0 : (hr - 60) / 120,
    ).toFixed(3)})`;
    this.hrStatEl.classList.toggle("off", hr !== null && hr > 0 && hr > 175);
    if (hr !== null && hr > 0) {
      this.telemetryEl.style.setProperty("--beat-s", `${(60 / hr).toFixed(3)}s`);
      this.telemetryEl.classList.add("has-hr");
    } else {
      this.telemetryEl.classList.remove("has-hr");
    }

    const cadence = this.telemetry.cadenceRpmOrNull;
    const cadenceValue = cadence ?? 0;
    this.liveCadenceEl.textContent =
      cadence !== null ? String(Math.round(cadence)) : "--";
    this.cadenceBarEl.style.transform = `scaleX(${clamp01(cadenceValue / 120).toFixed(3)})`;
    const cadenceTarget = active ? this.guideCadenceRpm : null;
    const cadenceGuide = cadenceGuidance(cadence, cadenceTarget);
    this.cadenceStatEl.classList.toggle("off", active && cadenceGuide.off);
    this.cadenceStatEl.classList.toggle(
      "on-target",
      active && cadenceGuide.active && !cadenceGuide.off,
    );
    this.cadenceStatEl.title =
      active && cadenceGuide.guide
        ? cadenceTarget !== null
          ? `${cadenceGuide.guide} · target ${cadenceTarget} rpm`
          : ""
        : "";

    const speedMps = this.telemetry.smoothSpeedMps;
    this.liveSpeedEl.textContent = formatSpeedValue(speedMps, units, 1);
    this.speedUnitEl.textContent = speedUnitLabel(units);
    this.speedBarEl.style.transform = `scaleX(${clamp01(speedMps / 15).toFixed(3)})`;

    const pos = lapPosition(this.worldDistanceM, this.trail.distanceM);
    const gradePct = this.trail.gradePctAt(pos.lapDistanceM);
    const centeredGrade = Math.abs(gradePct) < 0.05 ? 0 : gradePct;
    this.liveGradeEl.textContent = formatGradePct(Math.round(centeredGrade * 100));
    this.gradeStatEl.classList.toggle("up", centeredGrade > 0.35);
    this.gradeStatEl.classList.toggle("down", centeredGrade < -0.35);
    this.gradeBarEl.style.transform = `scaleX(${clamp01(
      Math.abs(centeredGrade) / 6,
    ).toFixed(3)})`;

    this.liveDistEl.textContent = formatDistanceValue(
      this.worldDistanceM,
      units,
      2,
    );
    this.distUnitEl.textContent = distanceUnitLabel(units);
    this.pushHudIncline();
  }
}
