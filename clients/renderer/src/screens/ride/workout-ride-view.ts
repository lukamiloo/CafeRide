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
  WORKOUT_STEP_MODE_SIM,
  SIM_GRADE_COLOR,
  effortColor,
  isSimStep,
  stepIsRamp,
  workoutPeakPower,
  powerRatio,
  type TelemetryClient,
} from "@caferide/core";
import {
  formatClock,
  formatGradePct,
  formatStepTargetWithMode,
} from "../../app/format";
import type { AppStore } from "../../app/store";
import { cadenceGuidance, powerGuidance } from "../../app/targets";
import { drawPowerProfile } from "../../components/power-profile";
import type { RiderTelemetry } from "../../game/pixel-trail/rider-telemetry";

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
  private readonly modeBadgeEl: HTMLElement;
  private readonly targetPrefixEl: HTMLElement;
  private readonly targetEl: HTMLElement;
  private readonly targetUnitEl: HTMLElement;
  private readonly targetEndEl: HTMLElement;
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
    private readonly telemetry: RiderTelemetry,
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
              <span id="wp-mode" class="wp-mode-badge" hidden></span>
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
            <div class="wp-live-target" id="wp-target-line">
              <span id="wp-target-prefix">Target</span>
              <b id="wp-target">0</b><span id="wp-target-unit"> W</span><span id="wp-target-end"></span>
            </div>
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
    this.modeBadgeEl = q("#wp-mode");
    this.targetPrefixEl = q("#wp-target-prefix");
    this.targetEl = q("#wp-target");
    this.targetUnitEl = q("#wp-target-unit");
    this.targetEndEl = q("#wp-target-end");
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

  // Re-render the workout panel for store changes (latest telemetry is read
  // straight from the shared RiderTelemetry instance).
  update(): void {
    this.renderPanel();
  }

  // Update only the live power/cadence readouts + guidance (sample stream).
  updateLive(): void {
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

    // Mode-aware target line: ERG power vs SIM grade, including ramp end target.
    const sim = st.targetMode === WORKOUT_STEP_MODE_SIM;
    this.el.dataset.mode = sim ? "SIM" : "ERG";
    this.modeBadgeEl.hidden = false;
    this.modeBadgeEl.textContent = sim ? "SIM" : "ERG";
    this.modeBadgeEl.classList.toggle("sim", sim);
    this.modeBadgeEl.classList.toggle("erg", !sim);
    const steps = workoutLibrary.find((w) => w.id === st.workoutId)?.steps ?? [];
    const curStep = steps[st.stepIndex];
    if (sim) {
      this.targetPrefixEl.textContent = "SIM grade";
      this.targetEl.textContent = formatGradePct(st.targetGradeCentiPct);
      this.targetUnitEl.textContent = "";
      const curSim = curStep && isSimStep(curStep) ? curStep : null;
      this.targetEndEl.textContent =
        curSim && stepIsRamp(curSim)
          ? ` → ${formatGradePct(curSim.endGradeCentiPct ?? 0)}`
          : "";
    } else {
      this.targetPrefixEl.textContent = "Target";
      this.targetEl.textContent = String(st.targetPowerW);
      this.targetUnitEl.textContent = " W";
      const curErg = curStep && !isSimStep(curStep) ? curStep : null;
      this.targetEndEl.textContent =
        curErg && stepIsRamp(curErg) ? ` → ${curErg.endPowerW} W` : "";
    }
    this.powerCardEl.classList.toggle("sim", sim);
    this.cadenceEl.textContent = st.targetCadenceRpm > 0 ? String(st.targetCadenceRpm) : "—";

    // Effort colour for the active target, step chip and progress bar. SIM
    // steps use the grade accent so they never read as an ERG colour.
    const peak = workoutPeakPower(steps);
    const color = sim ? SIM_GRADE_COLOR : effortColor(powerRatio(st.targetPowerW, peak));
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
        const nextSim = isSimStep(next);
        const midPower = (next.startPowerW + next.endPowerW) / 2;
        const badge = document.createElement("span");
        badge.className = "next-badge";
        badge.textContent = "NEXT";
        const dot = document.createElement("span");
        dot.className = "next-dot";
        dot.style.background = nextSim
          ? SIM_GRADE_COLOR
          : effortColor(powerRatio(midPower, peak));
        const inLabel = document.createElement("span");
        inLabel.textContent = `in ${formatClock(st.stepRemainingS)}`;
        const label = document.createElement("span");
        label.className = "next-label";
        label.textContent = next.label || `Step ${nextIndex + 1}`;
        const dur = document.createElement("b");
        dur.textContent = formatClock(next.durationS);
        const target = document.createElement("b");
        target.textContent = formatStepTargetWithMode(next);
        this.nextEl.append(
          badge,
          dot,
          inLabel,
          document.createTextNode("·"),
          label,
          document.createTextNode("·"),
          dur,
          document.createTextNode("·"),
          target,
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

    const latestPower = this.telemetry.powerWOrNull;
    const latestCadence = this.telemetry.cadenceRpmOrNull;

    // Live power + guidance. ERG steps compare power to the target; SIM steps
    // target grade, so power is advisory only and must not read as off-target.
    const sim = st.targetMode === WORKOUT_STEP_MODE_SIM;
    this.livePowerEl.textContent =
      latestPower !== null ? String(Math.round(latestPower)) : "--";
    if (sim) {
      this.powerCardEl.classList.remove("off");
      this.powerCardEl.classList.add("sim");
      this.powerGuideEl.textContent = "Grade sim · power free";
      this.powerGuideEl.classList.remove("off", "on");
    } else {
      this.powerCardEl.classList.remove("sim");
      const power = powerGuidance(latestPower, st.targetPowerW);
      this.powerCardEl.classList.toggle("off", power.off);
      this.powerGuideEl.textContent = power.guide;
      this.powerGuideEl.classList.toggle("off", power.off);
      this.powerGuideEl.classList.toggle("on", power.active && !power.off);
    }

    // Live cadence + guidance (no target cue when targetCadenceRpm is 0).
    this.liveCadenceEl.textContent =
      latestCadence !== null ? String(Math.round(latestCadence)) : "--";
    const cadenceTarget = st.targetCadenceRpm > 0 ? st.targetCadenceRpm : null;
    const cadence = cadenceGuidance(latestCadence, cadenceTarget);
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
