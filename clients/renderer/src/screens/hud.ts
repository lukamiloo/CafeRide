import {
  METRIC_POWER,
  METRIC_HEART_RATE,
  METRIC_CADENCE,
  METRIC_SPEED,
  METRIC_DISTANCE,
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_MODE_ERG,
  WORKOUT_STATUS_RUNNING,
  WORKOUT_STATUS_PAUSED,
  effortColor,
  workoutPeakPower,
  powerRatio,
  type Workout,
  type WorkoutState,
} from "@caferide/core";
import { formatClock, formatPowerRange } from "../app/format";
import type { AppStore } from "../app/store";
import { cadenceGuidance, powerGuidance } from "../app/targets";

// HUD — compact, always-on-top, read-only overlay. One narrow column of
// content: workout hero (when active) + metrics row + idle status line.
export class HudScreen {
  readonly el: HTMLElement;

  private readonly workoutBlockEl: HTMLElement;
  private readonly progressEl: HTMLElement;
  private readonly statusDotEl: HTMLElement;
  private readonly elapsedEl: HTMLElement;
  private readonly ergStatusEl: HTMLElement;
  private readonly stepEl: HTMLElement;
  private readonly stepLabelEl: HTMLElement;
  private readonly pausedEl: HTMLElement;
  private readonly totalEl: HTMLElement;
  private readonly remainingEl: HTMLElement;
  private readonly targetEl: HTMLElement;
  private readonly cadenceEl: HTMLElement;
  private readonly livePowerEl: HTMLElement;
  private readonly liveCadenceEl: HTMLElement;
  private readonly powerCardEl: HTMLElement;
  private readonly cadenceCardEl: HTMLElement;
  private readonly powerGuideEl: HTMLElement;
  private readonly cadenceGuideEl: HTMLElement;
  private readonly nextEl: HTMLElement;

  private readonly valueEls: Record<number, HTMLElement>;
  private latestCadence: number | null = null;
  private latestPower: number | null = null;

  constructor(private readonly store: AppStore) {
    this.el = document.createElement("div");
    this.el.className = "hud";
    this.el.id = "hud";
    this.el.innerHTML = `
      <div id="hud-workout" hidden>
        <div class="hw-head">
          <span id="hud-step" class="hw-step">Step 1/1</span>
          <span id="hud-step-label"></span>
          <span class="hw-spacer"></span>
          <span id="hud-paused" class="hw-paused" hidden>PAUSED</span>
          <span id="hud-total"></span>
          <span id="hud-remaining">0:00</span>
        </div>
        <div class="hw-targets">
          <div class="hw-target" id="hud-power-card">
            <div class="hw-target-label">Power</div>
            <div class="hw-target-value"><span id="hud-live-power">--</span><span class="hw-unit">W</span></div>
            <div class="hw-target-sub">Target <b id="hud-target">0</b> W</div>
            <div class="hw-guide" id="hud-power-guide"></div>
          </div>
          <div class="hw-target" id="hud-cadence-card">
            <div class="hw-target-label">Cadence</div>
            <div class="hw-target-value"><span id="hud-live-cadence">--</span><span class="hw-unit">rpm</span></div>
            <div class="hw-target-sub">Target <b id="hud-cadence">—</b> rpm</div>
            <div class="hw-guide" id="hud-cadence-guide"></div>
          </div>
        </div>
        <div id="hud-next"></div>
      </div>
      <div class="metrics">
        <div class="metric"><div class="label">Power</div><div><span class="value" id="v-power">--</span><span class="unit">W</span></div></div>
        <div class="metric"><div class="label">HR</div><div><span class="value" id="v-hr">--</span><span class="unit">bpm</span></div></div>
        <div class="metric"><div class="label">Cadence</div><div><span class="value" id="v-cad">--</span><span class="unit">rpm</span></div></div>
        <div class="metric"><div class="label">Speed</div><div><span class="value" id="v-spd">--</span><span class="unit">km/h</span></div></div>
        <div class="metric"><div class="label">Dist</div><div><span class="value" id="v-dist">--</span><span class="unit">km</span></div></div>
      </div>
      <div class="progress" id="hud-progress">
        <span id="status-dot"></span>
        <span id="elapsed">0:00</span>
        <span id="erg-status">connecting…</span>
      </div>
    `;

    const q = (sel: string): HTMLElement => this.el.querySelector(sel) as HTMLElement;
    this.workoutBlockEl = q("#hud-workout");
    this.progressEl = q("#hud-progress");
    this.statusDotEl = q("#status-dot");
    this.elapsedEl = q("#elapsed");
    this.ergStatusEl = q("#erg-status");
    this.stepEl = q("#hud-step");
    this.stepLabelEl = q("#hud-step-label");
    this.pausedEl = q("#hud-paused");
    this.totalEl = q("#hud-total");
    this.remainingEl = q("#hud-remaining");
    this.targetEl = q("#hud-target");
    this.cadenceEl = q("#hud-cadence");
    this.livePowerEl = q("#hud-live-power");
    this.liveCadenceEl = q("#hud-live-cadence");
    this.powerCardEl = q("#hud-power-card");
    this.cadenceCardEl = q("#hud-cadence-card");
    this.powerGuideEl = q("#hud-power-guide");
    this.cadenceGuideEl = q("#hud-cadence-guide");
    this.nextEl = q("#hud-next");

    this.valueEls = {
      [METRIC_POWER]: q("#v-power"),
      [METRIC_HEART_RATE]: q("#v-hr"),
      [METRIC_CADENCE]: q("#v-cad"),
      [METRIC_SPEED]: q("#v-spd"),
      [METRIC_DISTANCE]: q("#v-dist"),
    };

    store.subscribe(() => this.render());
    store.onSamples((samples) => this.onSamples(samples));

    const resizeObserver = new ResizeObserver(() => this.syncHeight());
    resizeObserver.observe(this.el);
    this.render();
  }

  private onSamples(samples: { metric: number; value: number }[]): void {
    for (const s of samples) {
      const valueEl = this.valueEls[s.metric];
      if (valueEl) valueEl.textContent = displayValue(s.metric, s.value).toFixed(1);
      if (s.metric === METRIC_POWER) this.latestPower = s.value;
      if (s.metric === METRIC_CADENCE) this.latestCadence = s.value;
    }
    this.render();
  }

  private render(): void {
    this.paint();
    requestAnimationFrame(() => this.syncHeight());
  }

  private paint(): void {
    const state = this.store.state;
    const workoutState = state.workoutState;
    const active =
      workoutState !== null &&
      (workoutState.status === WORKOUT_STATUS_RUNNING ||
        workoutState.status === WORKOUT_STATUS_PAUSED);

    this.statusDotEl.classList.toggle("on", state.sourceConnected);
    this.workoutBlockEl.hidden = !active;
    this.progressEl.hidden = active;

    if (active && workoutState) {
      this.paintWorkout(workoutState);
      return;
    }

    // Idle / finished: simple elapsed + free-ride/ERG status line.
    this.elapsedEl.textContent = formatClock(state.uptimeS);
    if (!state.sourceConnected) {
      this.ergStatusEl.textContent = "no trainer";
      this.ergStatusEl.classList.remove("on");
      return;
    }
    const trainerState = state.trainerState;
    if (!trainerState || trainerState.mode !== TRAINER_MODE_ERG) {
      this.ergStatusEl.textContent = "free ride";
      this.ergStatusEl.classList.remove("on");
      return;
    }
    if (trainerState.controlState === TRAINER_CONTROL_ACQUIRED) {
      this.ergStatusEl.textContent = `ERG ${trainerState.targetW} W`;
    } else {
      this.ergStatusEl.textContent = "ERG …";
    }
    this.ergStatusEl.classList.add("on");
  }

  private paintWorkout(st: WorkoutState): void {
    const paused = st.status === WORKOUT_STATUS_PAUSED;
    const steps = this.store.state.workoutLibrary.find((w) => w.id === st.workoutId)?.steps ?? [];
    const peak = workoutPeakPower(steps);
    this.el.style.setProperty("--effort", effortColor(powerRatio(st.targetPowerW, peak)));

    this.stepEl.textContent = `Step ${st.stepIndex + 1}/${st.stepCount}`;
    this.stepLabelEl.textContent = st.stepLabel;
    this.pausedEl.hidden = !paused;
    this.totalEl.textContent = `Total ${formatClock(st.totalElapsedS)}`;
    this.remainingEl.textContent = formatClock(st.stepRemainingS);
    // Live power + guidance (small target underneath).
    this.livePowerEl.textContent =
      this.latestPower !== null ? String(Math.round(this.latestPower)) : "--";
    this.targetEl.textContent = String(st.targetPowerW);
    const power = powerGuidance(this.latestPower, st.targetPowerW);
    this.powerCardEl.classList.toggle("off", power.off);
    this.powerGuideEl.textContent = power.guide;
    this.powerGuideEl.classList.toggle("off", power.off);
    this.powerGuideEl.classList.toggle("on", power.active && !power.off);

    // Live cadence + guidance (no target cue when targetCadenceRpm is 0).
    this.liveCadenceEl.textContent =
      this.latestCadence !== null ? String(Math.round(this.latestCadence)) : "--";
    this.cadenceEl.textContent = st.targetCadenceRpm > 0 ? String(st.targetCadenceRpm) : "—";
    const cadenceTarget = st.targetCadenceRpm > 0 ? st.targetCadenceRpm : null;
    const cadence = cadenceGuidance(this.latestCadence, cadenceTarget);
    this.cadenceCardEl.classList.toggle("off", cadence.off);
    this.cadenceGuideEl.textContent = cadence.guide;
    this.cadenceGuideEl.classList.toggle("off", cadence.off);
    this.cadenceGuideEl.classList.toggle("on", cadence.active && !cadence.off);

    if (steps.length > 0) {
      this.renderNext(st, steps, peak);
    } else {
      this.nextEl.hidden = true;
      this.nextEl.innerHTML = "";
    }
  }

  private renderNext(
    st: WorkoutState,
    steps: Workout["steps"],
    peak: number,
  ): void {
    this.nextEl.innerHTML = "";
    const nextIndex = st.stepIndex + 1;
    if (nextIndex >= steps.length) {
      const fin = document.createElement("span");
      fin.className = "next-label";
      fin.textContent = "Final step";
      this.nextEl.append(fin);
      this.nextEl.hidden = false;
      return;
    }
    const next = steps[nextIndex];
    const dot = document.createElement("span");
    dot.className = "next-dot";
    dot.style.background = effortColor(powerRatio((next.startPowerW + next.endPowerW) / 2, peak));

    const pre = document.createElement("span");
    pre.textContent = `Next in ${formatClock(st.stepRemainingS)} · `;

    const label = document.createElement("span");
    label.className = "next-label";
    label.textContent = next.label || `Step ${nextIndex + 1}`;

    const cadence = next.targetCadenceRpm > 0 ? ` · ${next.targetCadenceRpm} rpm` : "";
    const tail = document.createElement("span");
    tail.textContent = ` · ${formatClock(next.durationS)} · ${formatPowerRange(
      next.startPowerW,
      next.endPowerW,
    )}${cadence}`;

    this.nextEl.append(dot, pre, label, tail);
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

function displayValue(metric: number, value: number): number {
  switch (metric) {
    case METRIC_SPEED:
      return value * 3.6; // m/s -> km/h
    case METRIC_DISTANCE:
      return value / 1000; // m -> km
    default:
      return value;
  }
}
