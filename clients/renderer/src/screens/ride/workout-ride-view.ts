// Active workout panel view for the Ride screen: owns the external workout
// panel DOM, its controls, progress/profile/next-step rendering and live
// power/cadence guidance. Global layout visibility (panel hidden in Free Ride,
// metric cards, ERG slot) is driven by the RideScreen orchestrator.
import {
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_FINISHED,
  WORKOUT_PAUSE_USER,
  WORKOUT_PAUSE_TRAINER,
  effortColor,
  workoutPeakPower,
  powerRatio,
  type TelemetryClient,
} from "@caferide/core";
import { formatClock, formatPowerRange } from "../../app/format";
import type { AppStore } from "../../app/store";
import { cadenceGuidance, powerGuidance } from "../../app/targets";
import { drawPowerProfile } from "../../components/power-profile";

export interface WorkoutRideCallbacks {
  onHome(): void;
}

export class WorkoutRideView {
  readonly el: HTMLElement;

  private readonly nameEl: HTMLElement;
  private readonly runningEl: HTMLElement;
  private readonly completeEl: HTMLElement;
  private readonly stepEl: HTMLElement;
  private readonly stepLabelEl: HTMLElement;
  private readonly profileEl: HTMLCanvasElement;
  private readonly nextEl: HTMLElement;
  private readonly barFillEl: HTMLElement;
  private readonly remainingEl: HTMLElement;
  private readonly elapsedEl: HTMLElement;
  private readonly totalRemainingEl: HTMLElement;
  private readonly targetEl: HTMLElement;
  private readonly cadenceEl: HTMLElement;
  private readonly powerCardEl: HTMLElement;
  private readonly cadenceCardEl: HTMLElement;
  private readonly livePowerEl: HTMLElement;
  private readonly liveCadenceEl: HTMLElement;
  private readonly powerGuideEl: HTMLElement;
  private readonly cadenceGuideEl: HTMLElement;
  private readonly pauseBtnEl: HTMLButtonElement;
  private readonly stopBtnEl: HTMLButtonElement;
  private readonly pauseReasonEl: HTMLElement;
  private readonly repeatBtnEl: HTMLButtonElement;
  private readonly homeBtnEl: HTMLButtonElement;

  private latestPower: number | null = null;
  private latestCadence: number | null = null;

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

  constructor(
    private readonly store: AppStore,
    private readonly client: TelemetryClient,
    private readonly callbacks: WorkoutRideCallbacks,
  ) {
    this.el = document.createElement("section");
    this.el.id = "workout-panel";
    this.el.className = "workout-panel";
    this.el.hidden = true;
    this.el.innerHTML = `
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
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.nameEl = q("#wp-name");
    this.runningEl = q("#wp-running");
    this.completeEl = q("#wp-complete");
    this.stepEl = q("#wp-step");
    this.stepLabelEl = q("#wp-step-label");
    this.profileEl = q<HTMLCanvasElement>("#wp-profile");
    this.nextEl = q("#wp-next");
    this.barFillEl = q("#wp-bar-fill");
    this.remainingEl = q("#wp-remaining");
    this.elapsedEl = q("#wp-elapsed");
    this.totalRemainingEl = q("#wp-total-remaining");
    this.targetEl = q("#wp-target");
    this.cadenceEl = q("#wp-cadence");
    this.powerCardEl = q("#wp-power-card");
    this.cadenceCardEl = q("#wp-cadence-card");
    this.livePowerEl = q("#wp-live-power");
    this.liveCadenceEl = q("#wp-live-cadence");
    this.powerGuideEl = q("#wp-power-guide");
    this.cadenceGuideEl = q("#wp-cadence-guide");
    this.pauseBtnEl = q<HTMLButtonElement>("#wp-pause");
    this.stopBtnEl = q<HTMLButtonElement>("#wp-stop");
    this.pauseReasonEl = q("#wp-pause-reason");
    this.repeatBtnEl = q<HTMLButtonElement>("#wp-repeat");
    this.homeBtnEl = q<HTMLButtonElement>("#wp-home");

    this.pauseBtnEl.addEventListener("click", this.onPauseClick);
    this.stopBtnEl.addEventListener("click", this.onStopClick);
    this.repeatBtnEl.addEventListener("click", this.onRepeatClick);
    this.homeBtnEl.addEventListener("click", this.onHomeClick);
  }

  setVisible(visible: boolean): void {
    this.el.hidden = !visible;
  }

  // Re-render the workout panel for store changes and the latest telemetry.
  update(latestPower: number | null, latestCadence: number | null): void {
    this.latestPower = latestPower;
    this.latestCadence = latestCadence;
    this.renderPanel();
  }

  // Update only the live power/cadence readouts + guidance (sample stream).
  updateLive(latestPower: number | null, latestCadence: number | null): void {
    this.latestPower = latestPower;
    this.latestCadence = latestCadence;
    this.renderLive();
  }

  private renderPanel(): void {
    const { workoutState: st, workoutLibrary } = this.store.state;
    if (!st || st.status === WORKOUT_STATUS_IDLE) {
      this.el.classList.remove("paused", "complete");
      return;
    }

    this.nameEl.textContent = st.workoutName;

    if (st.status === WORKOUT_STATUS_FINISHED) {
      this.el.classList.add("complete");
      this.el.classList.remove("paused");
      this.runningEl.hidden = true;
      this.completeEl.hidden = false;
      return;
    }
    this.el.classList.remove("complete");
    const paused = st.status === WORKOUT_STATUS_PAUSED;
    this.el.classList.toggle("paused", paused);
    this.runningEl.hidden = false;
    this.completeEl.hidden = true;

    this.stepEl.textContent = `Step ${st.stepIndex + 1} / ${st.stepCount}`;
    this.stepLabelEl.textContent = st.stepLabel;
    const frac =
      st.stepDurationS > 0
        ? Math.min(1, Math.max(0, 1 - st.stepRemainingS / st.stepDurationS))
        : 0;
    this.barFillEl.style.width = `${(frac * 100).toFixed(1)}%`;
    this.remainingEl.textContent = formatClock(st.stepRemainingS);
    this.elapsedEl.textContent = formatClock(st.totalElapsedS);
    this.totalRemainingEl.textContent = formatClock(st.workoutRemainingS);
    this.targetEl.textContent = String(st.targetPowerW);
    this.cadenceEl.textContent = st.targetCadenceRpm > 0 ? String(st.targetCadenceRpm) : "—";

    // Effort colour for the active target, step chip and progress bar.
    const steps = workoutLibrary.find((w) => w.id === st.workoutId)?.steps ?? [];
    const peak = workoutPeakPower(steps);
    const color = effortColor(powerRatio(st.targetPowerW, peak));
    this.el.style.setProperty("--effort", color);

    // Whole-workout relative power profile with the live position, plus a
    // next-up card so upcoming blocks are obvious.
    if (steps.length > 0) {
      drawPowerProfile(this.profileEl, steps, {
        stepIndex: Math.min(st.stepIndex, steps.length - 1),
        progress: frac,
      });
      this.nextEl.hidden = false;
      this.nextEl.innerHTML = "";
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
        this.nextEl.append(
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
          this.nextEl.append(document.createTextNode("·"), cad);
        }
      } else {
        const finalEl = document.createElement("span");
        finalEl.className = "next-final";
        finalEl.textContent = "Final step — finish strong";
        this.nextEl.append(finalEl);
      }
    } else {
      this.profileEl
        .getContext("2d")
        ?.clearRect(0, 0, this.profileEl.width, this.profileEl.height);
      this.nextEl.hidden = true;
      this.nextEl.innerHTML = "";
    }

    this.pauseBtnEl.textContent = paused ? "Resume" : "Pause";
    if (paused) {
      this.pauseReasonEl.textContent =
        st.pauseReason === WORKOUT_PAUSE_USER
          ? "Paused"
          : st.pauseReason === WORKOUT_PAUSE_TRAINER
            ? "Paused — trainer disconnected"
            : "Paused";
    } else {
      this.pauseReasonEl.textContent = "";
    }
    this.renderLive();
  }

  private renderLive(): void {
    const st = this.store.state.workoutState;
    if (!st || st.status === WORKOUT_STATUS_IDLE || st.status === WORKOUT_STATUS_FINISHED) return;

    // Live power + guidance.
    this.livePowerEl.textContent =
      this.latestPower !== null ? String(Math.round(this.latestPower)) : "--";
    const power = powerGuidance(this.latestPower, st.targetPowerW);
    this.powerCardEl.classList.toggle("off", power.off);
    this.powerGuideEl.textContent = power.guide;
    this.powerGuideEl.classList.toggle("off", power.off);
    this.powerGuideEl.classList.toggle("on", power.active && !power.off);

    // Live cadence + guidance (no target cue when targetCadenceRpm is 0).
    this.liveCadenceEl.textContent =
      this.latestCadence !== null ? String(Math.round(this.latestCadence)) : "--";
    const cadenceTarget = st.targetCadenceRpm > 0 ? st.targetCadenceRpm : null;
    const cadence = cadenceGuidance(this.latestCadence, cadenceTarget);
    this.cadenceCardEl.classList.toggle("off", cadence.off);
    this.cadenceGuideEl.textContent = cadence.guide;
    this.cadenceGuideEl.classList.toggle("off", cadence.off);
    this.cadenceGuideEl.classList.toggle("on", cadence.active && !cadence.off);
  }

  dispose(): void {
    this.pauseBtnEl.removeEventListener("click", this.onPauseClick);
    this.stopBtnEl.removeEventListener("click", this.onStopClick);
    this.repeatBtnEl.removeEventListener("click", this.onRepeatClick);
    this.homeBtnEl.removeEventListener("click", this.onHomeClick);
  }
}
