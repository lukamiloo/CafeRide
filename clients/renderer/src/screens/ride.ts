import {
  TelemetryClient,
  METRIC_POWER,
  METRIC_CADENCE,
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_CONTROL_AVAILABLE,
  TRAINER_CONTROL_UNAVAILABLE,
  TRAINER_MODE_ERG,
  TRAINER_MODE_OFF,
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_FINISHED,
  WORKOUT_PAUSE_USER,
  WORKOUT_PAUSE_TRAINER,
  effortColor,
  workoutPeakPower,
  powerRatio,
  type SensorSample,
} from "@caferide/core";
import { formatClock, formatPowerRange } from "../app/format";
import {
  loadPreferences,
  onPreferencesChange,
  preferencesJson,
  type UserPreferences,
} from "../app/preferences";
import { connectionStatusText } from "../app/status";
import type { AppStore } from "../app/store";
import { cadenceGuidance, powerGuidance } from "../app/targets";
import { MetricCard } from "../components/metric-card";
import { drawPowerProfile } from "../components/power-profile";
import { PixelTrail } from "../game/pixel-trail";
import type { Trail } from "../game/pixel-trail/types";
import { TrailPicker } from "./trail-picker";

export interface RideCallbacks {
  onHome(): void;
}

export class RideScreen {
  readonly el: HTMLElement;

  private readonly statusEl: HTMLElement;
  private readonly rideErrorEl: HTMLElement;

  private readonly workoutPanelEl: HTMLElement;
  private readonly wpNameEl: HTMLElement;
  private readonly wpRunningEl: HTMLElement;
  private readonly wpCompleteEl: HTMLElement;
  private readonly wpStepEl: HTMLElement;
  private readonly wpStepLabelEl: HTMLElement;
  private readonly wpProfileEl: HTMLCanvasElement;
  private readonly wpNextEl: HTMLElement;
  private readonly wpBarFillEl: HTMLElement;
  private readonly wpRemainingEl: HTMLElement;
  private readonly wpElapsedEl: HTMLElement;
  private readonly wpTotalRemainingEl: HTMLElement;
  private readonly wpTargetEl: HTMLElement;
  private readonly wpCadenceEl: HTMLElement;
  private readonly wpPowerCardEl: HTMLElement;
  private readonly wpCadenceCardEl: HTMLElement;
  private readonly wpLivePowerEl: HTMLElement;
  private readonly wpLiveCadenceEl: HTMLElement;
  private readonly wpPowerGuideEl: HTMLElement;
  private readonly wpCadenceGuideEl: HTMLElement;
  private readonly wpPauseBtnEl: HTMLButtonElement;
  private readonly wpStopBtnEl: HTMLButtonElement;
  private readonly wpPauseReasonEl: HTMLElement;
  private readonly wpRepeatBtnEl: HTMLButtonElement;
  private readonly wpHomeBtnEl: HTMLButtonElement;

  private readonly ergEl: HTMLElement;
  private readonly ergToggleEl: HTMLButtonElement;
  private readonly ergSliderEl: HTMLInputElement;
  private readonly ergTargetEl: HTMLElement;
  private readonly ergStatusEl: HTMLElement;
  private readonly metricsGridEl: HTMLElement;
  private readonly hudBtnEl: HTMLButtonElement;
  private readonly trailHudBtnEl: HTMLButtonElement;
  private readonly trailPicker: TrailPicker;
  private readonly pixelTrail: PixelTrail;
  private trailMode: "picker" | "riding" = "picker";
  private screenVisible = false;

  private readonly cards = new Map<number, MetricCard>();
  private prefs: UserPreferences = loadPreferences();
  private latestCadence: number | null = null;
  private latestPower: number | null = null;

  private sliderDragging = false;
  private pendingTarget: number | null = null;
  private targetTimer: number | undefined;
  private hudVisible = false;
  private hudContext: "workout" | "freeride" | null = null;

  constructor(
    private readonly store: AppStore,
    private readonly client: TelemetryClient,
    private readonly callbacks: RideCallbacks,
  ) {
    this.el = document.createElement("section");
    this.el.id = "screen-ride";
    this.el.className = "screen";
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="bar">
        <button class="back" type="button" data-screen="home">‹ Home</button>
        <span class="spacer"></span>
        <span id="status">disconnected</span>
        <button id="hud-btn" type="button" hidden>Pop out HUD</button>
      </div>
      <div id="ride-error" class="error-banner" hidden></div>
      <section id="workout-panel" class="workout-panel" hidden>
        <div class="wp-head">
          <div class="wp-title">
            <span class="wp-eyebrow">Workout</span>
            <span id="wp-name"></span>
          </div>
          <div class="wp-controls">
            <button id="wp-pause" type="button">Pause</button>
            <button id="wp-stop" type="button">Stop</button>
          </div>
        </div>
        <div id="wp-running">
          <div class="wp-hero">
            <div class="wp-step-block">
              <div class="wp-step-line">
                <span id="wp-step" class="wp-chip"></span>
                <span id="wp-step-label"></span>
              </div>
              <div class="wp-countdown" id="wp-remaining">0:00</div>
              <div class="wp-totals">
                <span>Total <b id="wp-elapsed">0:00</b> / <b id="wp-total-remaining">0:00</b></span>
                <span id="wp-pause-reason"></span>
              </div>
              <div class="wp-bar"><div id="wp-bar-fill"></div></div>
            </div>
            <div class="wp-live" id="wp-power-card">
              <div class="wp-live-label">Power</div>
              <div class="wp-live-value"><span id="wp-live-power">--</span><span class="wp-live-unit">W</span></div>
              <div class="wp-live-target">Target <b id="wp-target">0</b> W</div>
              <div class="wp-live-guide" id="wp-power-guide"></div>
            </div>
            <div class="wp-live" id="wp-cadence-card">
              <div class="wp-live-label">Cadence</div>
              <div class="wp-live-value"><span id="wp-live-cadence">--</span><span class="wp-live-unit">rpm</span></div>
              <div class="wp-live-target">Target <b id="wp-cadence">—</b> rpm</div>
              <div class="wp-live-guide" id="wp-cadence-guide"></div>
            </div>
          </div>
          <canvas id="wp-profile" class="wp-profile" width="960" height="108"></canvas>
          <div id="wp-next" class="wp-next"></div>
        </div>
        <div id="wp-complete" hidden>
          <div class="wp-complete-title">Workout complete</div>
          <div class="wp-controls">
            <button id="wp-repeat" class="primary" type="button">Repeat</button>
            <button id="wp-home" type="button">Back to Home</button>
          </div>
        </div>
      </section>
      <section id="erg" class="erg disabled">
        <div class="erg-head">
          <span class="label">ERG mode</span>
          <span id="erg-status">disconnected</span>
        </div>
        <div class="erg-controls">
          <button id="erg-toggle" type="button" disabled>Start ERG</button>
          <div class="erg-slider">
            <input id="erg-slider" type="range" min="50" max="600" step="5" value="150" disabled />
            <span id="erg-target">150 W</span>
          </div>
        </div>
      </section>
      <main class="grid" id="metrics"></main>
    `;

    this.statusEl = this.q("#status");
    this.rideErrorEl = this.q("#ride-error");
    this.workoutPanelEl = this.q("#workout-panel");
    this.wpNameEl = this.q("#wp-name");
    this.wpRunningEl = this.q("#wp-running");
    this.wpCompleteEl = this.q("#wp-complete");
    this.wpStepEl = this.q("#wp-step");
    this.wpStepLabelEl = this.q("#wp-step-label");
    this.wpProfileEl = this.q("#wp-profile") as HTMLCanvasElement;
    this.wpNextEl = this.q("#wp-next");
    this.wpBarFillEl = this.q("#wp-bar-fill");
    this.wpRemainingEl = this.q("#wp-remaining");
    this.wpElapsedEl = this.q("#wp-elapsed");
    this.wpTotalRemainingEl = this.q("#wp-total-remaining");
    this.wpTargetEl = this.q("#wp-target");
    this.wpCadenceEl = this.q("#wp-cadence");
    this.wpPowerCardEl = this.q("#wp-power-card");
    this.wpCadenceCardEl = this.q("#wp-cadence-card");
    this.wpLivePowerEl = this.q("#wp-live-power");
    this.wpLiveCadenceEl = this.q("#wp-live-cadence");
    this.wpPowerGuideEl = this.q("#wp-power-guide");
    this.wpCadenceGuideEl = this.q("#wp-cadence-guide");
    this.wpPauseBtnEl = this.q("#wp-pause") as HTMLButtonElement;
    this.wpStopBtnEl = this.q("#wp-stop") as HTMLButtonElement;
    this.wpPauseReasonEl = this.q("#wp-pause-reason");
    this.wpRepeatBtnEl = this.q("#wp-repeat") as HTMLButtonElement;
    this.wpHomeBtnEl = this.q("#wp-home") as HTMLButtonElement;

    this.ergEl = this.q("#erg");
    this.ergToggleEl = this.q("#erg-toggle") as HTMLButtonElement;
    this.ergSliderEl = this.q("#erg-slider") as HTMLInputElement;
    this.ergTargetEl = this.q("#erg-target");
    this.ergStatusEl = this.q("#erg-status");
    this.metricsGridEl = this.q("#metrics");
    this.hudBtnEl = this.q("#hud-btn") as HTMLButtonElement;

    this.pixelTrail = new PixelTrail(store);
    this.trailPicker = new TrailPicker({
      onHome: () => this.callbacks.onHome(),
      onSelect: (trail) => this.startTrail(trail),
    });
    this.el.insertBefore(this.trailPicker.el, this.metricsGridEl);
    this.el.insertBefore(this.pixelTrail.el, this.metricsGridEl);
    // ERG controls live inside the game frame in Free Ride (and the slot can
    // later host workout controls when workouts are rendered in-game).
    this.pixelTrail.ergSlot.appendChild(this.ergEl);

    // Pop-out HUD button inside the game frame's menu bar (Free Ride only;
    // workouts keep the version in the top bar).
    this.trailHudBtnEl = document.createElement("button");
    this.trailHudBtnEl.type = "button";
    this.trailHudBtnEl.id = "trail-hud-btn";
    this.trailHudBtnEl.className = "trail-menu-btn trail-menu-hud";
    this.trailHudBtnEl.textContent = "Pop out HUD";
    this.trailHudBtnEl.setAttribute("aria-pressed", "false");
    this.trailHudBtnEl.hidden = true;
    this.pixelTrail.hudSlot.appendChild(this.trailHudBtnEl);
    this.pixelTrail.homeBtn.addEventListener("click", () => this.callbacks.onHome());
    this.pixelTrail.trailsBtn.addEventListener("click", () => this.openTrailPicker());
    this.pixelTrail.finishTrailsBtn.addEventListener("click", () => this.openTrailPicker());
    this.pixelTrail.finishHomeBtn.addEventListener("click", () => this.callbacks.onHome());

    this.bindEvents();
    store.subscribe(() => this.syncFromStore());
    store.onSamples((samples) => this.onSamples(samples));
    onPreferencesChange((prefs) => {
      this.prefs = prefs;
      for (const card of this.cards.values()) card.setUnits(prefs.units);
      this.trailPicker.refresh();
    });
    this.syncFromStore();
  }

  private openTrailPicker(): void {
    const trainer = this.store.state.trainerState;
    if (trainer && trainer.mode === TRAINER_MODE_ERG) {
      this.client.sendSetTargetPower(TRAINER_MODE_OFF, 0);
    }
    this.hideHud();
    window.caferide?.setHudRideState(null);
    window.caferide?.setHudIncline(null, null);
    this.trailMode = "picker";
    this.pixelTrail.setActive(false);
    this.syncTrailVisibility();
  }

  private startTrail(trail: Trail): void {
    this.trailMode = "riding";
    this.trailPicker.hide();
    this.pixelTrail.startTrail(trail);
    this.syncTrailVisibility();
  }

  onShow(): void {
    this.screenVisible = true;
    const st = this.store.state.workoutState;
    const activeWorkout = st !== null && st.status !== WORKOUT_STATUS_IDLE;
    if (!activeWorkout) {
      this.openTrailPicker();
    } else {
      this.syncTrailVisibility(true);
    }
  }

  onHide(): void {
    this.hideHud();
    window.caferide?.setHudRideState(null);
    window.caferide?.setHudIncline(null, null);
    this.screenVisible = false;
    this.pixelTrail.setActive(false);
    this.syncTrailVisibility();
  }

  private syncTrailVisibility(known?: boolean): void {
    const st = this.store.state.workoutState;
    const activeWorkout =
      known ?? (st !== null && st.status !== WORKOUT_STATUS_IDLE);
    this.el.classList.toggle("free-ride", !activeWorkout);
    this.el.classList.toggle(
      "trail-picking",
      !activeWorkout && this.trailMode === "picker",
    );
    if (activeWorkout) {
      this.trailPicker.hide();
      this.pixelTrail.setActive(false);
    } else if (this.trailMode === "picker") {
      this.pixelTrail.setActive(false);
      if (this.screenVisible) this.trailPicker.show();
      else this.trailPicker.hide();
    } else if (this.screenVisible) {
      this.trailPicker.hide();
      this.pixelTrail.setActive(true);
    } else {
      this.trailPicker.hide();
      this.pixelTrail.setActive(false);
    }
  }

  private q(selector: string): HTMLElement {
    return this.el.querySelector(selector) as HTMLElement;
  }

  // ---- Errors --------------------------------------------------------------

  setError(message: string): void {
    this.rideErrorEl.textContent = message;
    this.rideErrorEl.hidden = false;
    this.statusEl.textContent = `error: ${message}`;
  }

  clearError(): void {
    this.rideErrorEl.hidden = true;
    this.rideErrorEl.textContent = "";
  }

  // ---- Events --------------------------------------------------------------

  private bindEvents(): void {
    this.ergToggleEl.addEventListener("click", () =>
      this.setErgEnabled(this.store.state.trainerState?.mode !== TRAINER_MODE_ERG),
    );
    this.ergSliderEl.addEventListener("pointerdown", () => {
      this.sliderDragging = true;
    });
    window.addEventListener("pointerup", () => {
      this.sliderDragging = false;
      this.updateErgUi();
    });
    this.ergSliderEl.addEventListener("input", () => {
      this.ergTargetEl.textContent = `${this.ergSliderEl.value} W`;
      if (this.store.state.trainerState?.mode === TRAINER_MODE_ERG) {
        this.queueTarget(Number(this.ergSliderEl.value));
      }
    });

    this.wpPauseBtnEl.addEventListener("click", () => {
      const st = this.store.state.workoutState;
      if (!st) return;
      this.client.setWorkoutPaused(st.status !== WORKOUT_STATUS_PAUSED);
    });
    this.wpStopBtnEl.addEventListener("click", () => this.client.stopWorkout());
    this.wpRepeatBtnEl.addEventListener("click", () => {
      const id = this.store.state.workoutState?.workoutId;
      if (id) this.client.startWorkout(id);
    });
    this.wpHomeBtnEl.addEventListener("click", () => this.callbacks.onHome());

    // HUD pop-out button only exists inside the Electron shell.
    if (window.caferide) {
      this.hudBtnEl.hidden = false;
      this.trailHudBtnEl.hidden = false;
      const toggleHud = (): void => this.toggleHud();
      this.hudBtnEl.addEventListener("click", toggleHud);
      this.trailHudBtnEl.addEventListener("click", toggleHud);
    }
  }

  private toggleHud(): void {
    if (!window.caferide) return;
    if (this.hudVisible) {
      this.hideHud();
      return;
    }
    const st = this.store.state.workoutState;
    const activeWorkout = st !== null && st.status !== WORKOUT_STATUS_IDLE;
    this.hudVisible = true;
    this.hudContext = activeWorkout ? "workout" : "freeride";
    window.caferide.showHud(preferencesJson());
    this.syncHudButtons();
  }

  private hideHud(): void {
    if (!this.hudVisible) return;
    this.hudVisible = false;
    this.hudContext = null;
    window.caferide?.hideHud();
    this.syncHudButtons();
  }

  private syncHudButtons(): void {
    const label = this.hudVisible ? "Hide HUD" : "Pop out HUD";
    this.hudBtnEl.textContent = label;
    this.trailHudBtnEl.textContent = label;
    this.trailHudBtnEl.classList.toggle("on", this.hudVisible);
    this.trailHudBtnEl.setAttribute("aria-pressed", String(this.hudVisible));
  }

  // Close the pop-out HUD when a workout/ride ends without a completion state
  // (e.g. Stop). Finished workouts and finished trails keep it open so the HUD
  // can show WORKOUT COMPLETE / TRAIL COMPLETE until the rider leaves the ride.
  private syncHudLifecycle(): void {
    if (!this.hudVisible || this.hudContext !== "workout") return;
    const st = this.store.state.workoutState;
    const status = st?.status ?? WORKOUT_STATUS_IDLE;
    if (status === WORKOUT_STATUS_IDLE || st === null) {
      this.hideHud();
    }
  }

  // ---- State sync ----------------------------------------------------------

  private syncFromStore(): void {
    // Last known metric values stay visible across transient WebSocket
    // reconnects (they refresh automatically as soon as samples resume).
    this.updateStatus();
    this.updateErgUi();
    this.updateWorkoutPanel();
    this.syncHudLifecycle();
  }

  private updateStatus(): void {
    const state = this.store.state;
    this.statusEl.textContent = connectionStatusText(state);
    this.statusEl.classList.toggle("connected", state.connected);
  }

  // ---- ERG ------------------------------------------------------------------

  private updateErgUi(): void {
    const { connected, sourceConnected, trainerState } = this.store.state;
    const on = trainerState?.mode === TRAINER_MODE_ERG;
    const unavailable =
      trainerState !== null && trainerState.controlState === TRAINER_CONTROL_UNAVAILABLE;
    const disabled = !connected || !sourceConnected || trainerState === null || unavailable;

    this.ergToggleEl.disabled = disabled;
    this.ergSliderEl.disabled = disabled;
    this.ergEl.classList.toggle("disabled", disabled);

    if (connected && !this.sliderDragging && trainerState && trainerState.targetW > 0) {
      this.ergSliderEl.value = String(trainerState.targetW);
    }
    this.ergTargetEl.textContent = `${this.ergSliderEl.value} W`;
    this.ergToggleEl.textContent = unavailable
      ? "ERG unavailable"
      : on
        ? "Stop ERG"
        : "Start ERG";
    this.ergToggleEl.classList.toggle("active", on && !unavailable);

    if (!connected) {
      this.ergStatusEl.textContent = "disconnected";
    } else if (!trainerState) {
      this.ergStatusEl.textContent = "waiting for trainer…";
    } else {
      switch (trainerState.controlState) {
        case TRAINER_CONTROL_ACQUIRED:
          this.ergStatusEl.textContent = on ? `ERG on · ${trainerState.targetW} W` : "ERG off";
          break;
        case TRAINER_CONTROL_AVAILABLE:
          this.ergStatusEl.textContent = on ? "requesting control…" : "ERG off";
          break;
        default:
          this.ergStatusEl.textContent = sourceConnected
            ? "ERG not supported by this trainer"
            : "trainer disconnected";
          break;
      }
    }
  }

  private queueTarget(watts: number): void {
    this.pendingTarget = watts;
    if (this.targetTimer !== undefined) return;
    this.targetTimer = window.setTimeout(() => {
      this.targetTimer = undefined;
      const target = this.pendingTarget;
      this.pendingTarget = null;
      if (target !== null) this.client.sendSetTargetPower(TRAINER_MODE_ERG, target);
    }, 120);
  }

  private setErgEnabled(on: boolean): void {
    if (on) {
      const watts = Number(this.ergSliderEl.value) || 150;
      this.client.sendSetTargetPower(TRAINER_MODE_ERG, watts);
    } else {
      this.client.sendSetTargetPower(TRAINER_MODE_OFF, 0);
    }
  }

  // ---- Metrics --------------------------------------------------------------

  private onSamples(samples: SensorSample[]): void {
    for (const s of samples) {
      if (s.metric === METRIC_POWER) this.latestPower = s.value;
      if (s.metric === METRIC_CADENCE) this.latestCadence = s.value;
      this.ensureCard(s.metric).ingest(s);
    }
    for (const card of this.cards.values()) card.render();
    this.updateWorkoutLive();
  }

  private ensureCard(metric: number): MetricCard {
    let card = this.cards.get(metric);
    if (!card) {
      card = new MetricCard(metric, this.prefs.units);
      this.cards.set(metric, card);
      this.metricsGridEl.appendChild(card.el);
    }
    return card;
  }

  // ---- Active workout panel -------------------------------------------------

  private updateWorkoutLive(): void {
    const st = this.store.state.workoutState;
    if (!st || st.status === WORKOUT_STATUS_IDLE || st.status === WORKOUT_STATUS_FINISHED) return;

    // Live power + guidance.
    this.wpLivePowerEl.textContent =
      this.latestPower !== null ? String(Math.round(this.latestPower)) : "--";
    const power = powerGuidance(this.latestPower, st.targetPowerW);
    this.wpPowerCardEl.classList.toggle("off", power.off);
    this.wpPowerGuideEl.textContent = power.guide;
    this.wpPowerGuideEl.classList.toggle("off", power.off);
    this.wpPowerGuideEl.classList.toggle("on", power.active && !power.off);

    // Live cadence + guidance (no target cue when targetCadenceRpm is 0).
    this.wpLiveCadenceEl.textContent =
      this.latestCadence !== null ? String(Math.round(this.latestCadence)) : "--";
    const cadenceTarget = st.targetCadenceRpm > 0 ? st.targetCadenceRpm : null;
    const cadence = cadenceGuidance(this.latestCadence, cadenceTarget);
    this.wpCadenceCardEl.classList.toggle("off", cadence.off);
    this.wpCadenceGuideEl.textContent = cadence.guide;
    this.wpCadenceGuideEl.classList.toggle("off", cadence.off);
    this.wpCadenceGuideEl.classList.toggle("on", cadence.active && !cadence.off);
  }

  private updateWorkoutPanel(): void {
    const { workoutState: st, workoutLibrary } = this.store.state;
    const known = st !== null && st.status !== WORKOUT_STATUS_IDLE;
    this.workoutPanelEl.hidden = !known;
    this.ergEl.hidden = known; // manual ERG controls only in free ride
    // Free Ride is a full game frame with in-world stats; workouts keep the
    // detailed metric cards below their panel for now.
    this.metricsGridEl.hidden = !known;
    this.el.classList.toggle("free-ride", !known);
    this.syncTrailVisibility(known);
    if (!known || !st) {
      this.workoutPanelEl.classList.remove("paused", "complete");
      return;
    }

    this.wpNameEl.textContent = st.workoutName;

    if (st.status === WORKOUT_STATUS_FINISHED) {
      this.workoutPanelEl.classList.add("complete");
      this.workoutPanelEl.classList.remove("paused");
      this.wpRunningEl.hidden = true;
      this.wpCompleteEl.hidden = false;
      return;
    }
    this.workoutPanelEl.classList.remove("complete");
    const paused = st.status === WORKOUT_STATUS_PAUSED;
    this.workoutPanelEl.classList.toggle("paused", paused);
    this.wpRunningEl.hidden = false;
    this.wpCompleteEl.hidden = true;

    this.wpStepEl.textContent = `Step ${st.stepIndex + 1} / ${st.stepCount}`;
    this.wpStepLabelEl.textContent = st.stepLabel;
    const frac =
      st.stepDurationS > 0
        ? Math.min(1, Math.max(0, 1 - st.stepRemainingS / st.stepDurationS))
        : 0;
    this.wpBarFillEl.style.width = `${(frac * 100).toFixed(1)}%`;
    this.wpRemainingEl.textContent = formatClock(st.stepRemainingS);
    this.wpElapsedEl.textContent = formatClock(st.totalElapsedS);
    this.wpTotalRemainingEl.textContent = formatClock(st.workoutRemainingS);
    this.wpTargetEl.textContent = String(st.targetPowerW);
    this.wpCadenceEl.textContent = st.targetCadenceRpm > 0 ? String(st.targetCadenceRpm) : "—";

    // Effort colour for the active target, step chip and progress bar.
    const steps = workoutLibrary.find((w) => w.id === st.workoutId)?.steps ?? [];
    const peak = workoutPeakPower(steps);
    const color = effortColor(powerRatio(st.targetPowerW, peak));
    this.workoutPanelEl.style.setProperty("--effort", color);

    // Whole-workout relative power profile with the live position, plus a
    // next-up card so upcoming blocks are obvious.
    if (steps.length > 0) {
      drawPowerProfile(this.wpProfileEl, steps, {
        stepIndex: Math.min(st.stepIndex, steps.length - 1),
        progress: frac,
      });
      this.wpNextEl.hidden = false;
      this.wpNextEl.innerHTML = "";
      const nextIndex = st.stepIndex + 1;
      if (nextIndex < steps.length) {
        const next = steps[nextIndex];
        const midPower = (next.startPowerW + next.endPowerW) / 2;
        const badge = document.createElement("span");
        badge.className = "next-badge";
        badge.textContent = "NEXT";
        const dot = document.createElement("span");
        dot.className = "next-dot";
        dot.style.background = effortColor(powerRatio(midPower, peak));
        const inLabel = document.createElement("span");
        inLabel.textContent = `in ${formatClock(st.stepRemainingS)}`;
        const label = document.createElement("span");
        label.className = "next-label";
        label.textContent = next.label || `Step ${nextIndex + 1}`;
        const dur = document.createElement("b");
        dur.textContent = formatClock(next.durationS);
        const power = document.createElement("b");
        power.textContent = formatPowerRange(next.startPowerW, next.endPowerW);
        this.wpNextEl.append(
          badge,
          dot,
          inLabel,
          document.createTextNode("·"),
          label,
          document.createTextNode("·"),
          dur,
          document.createTextNode("·"),
          power,
        );
        if (next.targetCadenceRpm > 0) {
          const cad = document.createElement("b");
          cad.textContent = `${next.targetCadenceRpm} rpm`;
          this.wpNextEl.append(document.createTextNode("·"), cad);
        }
      } else {
        const finalEl = document.createElement("span");
        finalEl.className = "next-final";
        finalEl.textContent = "Final step — finish strong";
        this.wpNextEl.append(finalEl);
      }
    } else {
      this.wpProfileEl
        .getContext("2d")
        ?.clearRect(0, 0, this.wpProfileEl.width, this.wpProfileEl.height);
      this.wpNextEl.hidden = true;
      this.wpNextEl.innerHTML = "";
    }

    this.wpPauseBtnEl.textContent = paused ? "Resume" : "Pause";
    if (paused) {
      this.wpPauseReasonEl.textContent =
        st.pauseReason === WORKOUT_PAUSE_USER
          ? "Paused"
          : st.pauseReason === WORKOUT_PAUSE_TRAINER
            ? "Paused — trainer disconnected"
            : "Paused";
    } else {
      this.wpPauseReasonEl.textContent = "";
    }
    this.updateWorkoutLive();
  }
}
