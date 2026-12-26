// Active workout panel view for the No-nonsense (classic) Ride experience:
// owns the workout cockpit DOM — one top strip with the centered interval
// card, the Power and Cadence guidance cards, and a header-less stats card
// whose centered cells hold the external MetricCards (heart rate, speed,
// distance), the Avg Watts/Avg Speed readouts and the SIM-only Gradient cell —
// then the whole-workout profile, next-up card, live Power × Heart Rate graph
// and the completion state. Global layout visibility (panel hidden in Free
// Ride / game mode) is driven by the RideScreen orchestrator.
import {
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_RUNNING,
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
  type SensorSample,
  type TelemetryClient,
  type WorkoutState,
} from "@caferide/core";
import {
  formatClock,
  formatGradePct,
  formatStepTargetWithMode,
} from "../../app/format";
import {
  loadPreferences,
  onPreferencesChange,
  type UserPreferences,
} from "../../app/preferences";
import type { AppStore } from "../../app/store";
import { cadenceGuidance, powerGuidance } from "../../app/targets";
import {
  createWorkoutAverages,
  formatAveragePower,
  formatAverageSpeed,
  ingestWorkoutAverages,
  resetWorkoutAverages,
} from "../../app/workout-averages";
import { gradientMetric } from "../../app/workout-gradient";
import { LiveChartHistory } from "../../app/workout-live-chart";
import { drawPowerProfile } from "../../components/power-profile";
import { WorkoutLiveGraph } from "../../components/workout-live-graph";
import type { RiderTelemetry } from "../../game/pixel-trail/rider-telemetry";
import "../../styles/workout-ride.css";

export interface WorkoutRideCallbacks {
  onHome(): void;
}

export class WorkoutRideView {
  readonly el: HTMLElement;

  private readonly metricsEl: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly runningEl: HTMLElement;
  private readonly completeEl: HTMLElement;
  private readonly completeNameEl: HTMLElement;
  private readonly completeTimeEl: HTMLElement;
  private readonly completeStepsEl: HTMLElement;
  private readonly stepEl: HTMLElement;
  private readonly stepLabelEl: HTMLElement;
  private readonly profileEl: HTMLCanvasElement;
  private readonly profileMetaEl: HTMLElement;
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
  private readonly avgPowerValueEl: HTMLElement;
  private readonly avgPowerUnitEl: HTMLElement;
  private readonly avgSpeedValueEl: HTMLElement;
  private readonly avgSpeedUnitEl: HTMLElement;
  /** First built-in stats cell: external sensor tiles mount ahead of it. */
  private readonly avgWattsEl: HTMLElement;
  private readonly gradientCardEl: HTMLElement;
  private readonly gradientValueEl: HTMLElement;
  private readonly gradientUnitEl: HTMLElement;
  private readonly pauseBtnEl: HTMLButtonElement;
  private readonly stopBtnEl: HTMLButtonElement;
  private readonly pauseReasonEl: HTMLElement;
  private readonly repeatBtnEl: HTMLButtonElement;
  private readonly homeBtnEl: HTMLButtonElement;

  private readonly history = new LiveChartHistory();
  private readonly graph: WorkoutLiveGraph;
  // Session averages (Avg W / Avg speed) since the current workout started.
  private readonly averages = createWorkoutAverages();
  private avgPowerKey = "";
  private avgSpeedKey = "";
  private prefs: UserPreferences = loadPreferences();
  private readonly prefsUnsub: () => void;

  // Session bookkeeping for the live graph: reset on a fresh workout/repeat,
  // freeze while paused and shift history forward on resume.
  private lastStatus: number = WORKOUT_STATUS_IDLE;
  private lastWorkoutId: string | null = null;
  private lastElapsedS = 0;
  private lastStepIndex = 0;
  private pausedAtMs: number | null = null;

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
    this.el.className = "workout-panel wp-cockpit";
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="wp-head">
        <div class="wp-title">
          <span class="wp-eyebrow">No-nonsense workout</span>
          <span id="wp-name"></span>
        </div>
        <div class="wp-controls" role="group" aria-label="Workout controls">
          <button id="wp-pause" type="button" aria-pressed="false">Pause</button>
          <button id="wp-stop" type="button">Stop</button>
        </div>
      </div>
      <div id="wp-running">
        <div class="wp-hero">
          <section class="wp-step-block" aria-label="Current interval">
            <div class="wp-step-line">
              <span id="wp-step" class="wp-chip"></span>
              <span id="wp-mode" class="wp-mode-badge" hidden></span>
              <span id="wp-step-label"></span>
            </div>
            <div class="wp-countdown-row">
              <div class="wp-countdown" id="wp-remaining">0:00</div>
              <div class="wp-countdown-side">
                <span class="wp-countdown-caption">remaining in interval</span>
                <div class="wp-totals">
                  <span>Total <b id="wp-elapsed">0:00</b> / <b id="wp-total-remaining">0:00</b></span>
                  <span id="wp-pause-reason"></span>
                </div>
              </div>
            </div>
            <div class="wp-bar"><div id="wp-bar-fill"></div></div>
          </section>
          <div class="wp-live" id="wp-power-card">
            <div class="wp-live-label">Power</div>
            <div class="wp-live-value"><span id="wp-live-power">--</span><span class="wp-live-unit">W</span></div>
            <div class="wp-live-target" id="wp-target-line">
              <span id="wp-target-prefix">Target</span>
              <b id="wp-target">0</b><span id="wp-target-unit"> W</span><span id="wp-target-end"></span>
            </div>
            <div class="wp-live-guide" id="wp-power-guide" aria-live="off"></div>
          </div>
          <div class="wp-live" id="wp-cadence-card">
            <div class="wp-live-label">Cadence</div>
            <div class="wp-live-value"><span id="wp-live-cadence">--</span><span class="wp-live-unit">rpm</span></div>
            <div class="wp-live-target">Target <b id="wp-cadence">—</b> rpm</div>
            <div class="wp-live-guide" id="wp-cadence-guide" aria-live="off"></div>
          </div>
          <section class="wp-stats-card" id="wp-stats-card" aria-label="Workout stats">
            <div id="wp-metrics" class="wp-metrics" role="group" aria-label="Live ride metrics">
              <div class="wp-stat wp-stat-avg" id="wp-stat-avg-watts">
                <span class="wp-stat-label">Avg Watts</span>
                <span class="wp-stat-read"><b id="wp-avg-power-value">—</b><span class="wp-stat-unit" id="wp-avg-power-unit"></span></span>
              </div>
              <div class="wp-stat wp-stat-avg" id="wp-stat-avg-speed">
                <span class="wp-stat-label">Avg Speed</span>
                <span class="wp-stat-read"><b id="wp-avg-speed-value">—</b><span class="wp-stat-unit" id="wp-avg-speed-unit"></span></span>
              </div>
              <div class="card wp-grad-card" id="card-gradient" data-metric="grade"
                role="group" aria-label="Gradient" hidden>
                <div class="label">Gradient</div>
                <div class="wp-grad-read"><span class="value" id="wp-gradient-value">—</span><span class="unit" id="wp-gradient-unit"></span></div>
              </div>
            </div>
          </section>
        </div>
        <div class="wp-main">
          <section class="wp-profile-card" id="wp-profile-card" aria-label="Workout profile">
            <div class="wp-card-head">
              <span class="wp-eyebrow">Workout map</span>
              <span class="wp-card-meta" id="wp-profile-meta"></span>
            </div>
            <canvas id="wp-profile" class="wp-profile" width="960" height="108" role="img"
              aria-label="Whole-workout effort profile"></canvas>
            <div id="wp-next" class="wp-next"></div>
          </section>
        </div>
        <div class="wp-graph-slot" id="wp-graph-slot"></div>
      </div>
      <div id="wp-complete" hidden>
        <div class="wp-complete-card">
          <span class="wp-eyebrow">Session summary</span>
          <div class="wp-complete-title" id="wp-complete-title">Workout complete</div>
          <div class="wp-complete-name" id="wp-complete-name"></div>
          <div class="wp-complete-stats">
            <div><span>Total time</span><b id="wp-complete-time">0:00</b></div>
            <div><span>Steps</span><b id="wp-complete-steps">0 / 0</b></div>
          </div>
          <div class="wp-controls" role="group" aria-label="Workout complete actions">
            <button id="wp-repeat" class="primary" type="button">Repeat</button>
            <button id="wp-home" type="button">Back to Home</button>
          </div>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.nameEl = q("#wp-name");
    this.runningEl = q("#wp-running");
    this.completeEl = q("#wp-complete");
    this.completeNameEl = q("#wp-complete-name");
    this.completeTimeEl = q("#wp-complete-time");
    this.completeStepsEl = q("#wp-complete-steps");
    this.stepEl = q("#wp-step");
    this.stepLabelEl = q("#wp-step-label");
    this.profileEl = q<HTMLCanvasElement>("#wp-profile");
    this.profileMetaEl = q("#wp-profile-meta");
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
    this.avgPowerValueEl = q("#wp-avg-power-value");
    this.avgPowerUnitEl = q("#wp-avg-power-unit");
    this.avgSpeedValueEl = q("#wp-avg-speed-value");
    this.avgSpeedUnitEl = q("#wp-avg-speed-unit");
    this.avgWattsEl = q("#wp-stat-avg-watts");
    this.pauseBtnEl = q<HTMLButtonElement>("#wp-pause");
    this.stopBtnEl = q<HTMLButtonElement>("#wp-stop");
    this.pauseReasonEl = q("#wp-pause-reason");
    this.repeatBtnEl = q<HTMLButtonElement>("#wp-repeat");
    this.homeBtnEl = q<HTMLButtonElement>("#wp-home");
    this.gradientCardEl = q("#card-gradient");
    this.gradientValueEl = q("#wp-gradient-value");
    this.gradientUnitEl = q("#wp-gradient-unit");
    this.metricsEl = q("#wp-metrics");

    // Live Power × Heart Rate graph is the bottom section of the cockpit.
    this.graph = new WorkoutLiveGraph(this.history, this.prefs.ftpW);
    q("#wp-graph-slot").appendChild(this.graph.el);

    // Power volumes are zoned around the rider's FTP preference; re-render when
    // Settings changes it while a workout is on screen (Avg speed also follows
    // the metric/imperial unit preference).
    this.prefsUnsub = onPreferencesChange((prefs) => {
      this.prefs = prefs;
      this.graph.setFtpW(prefs.ftpW);
      this.graph.render(performance.now());
      this.renderAverages();
    });

    this.pauseBtnEl.addEventListener("click", this.onPauseClick);
    this.stopBtnEl.addEventListener("click", this.onStopClick);
    this.repeatBtnEl.addEventListener("click", this.onRepeatClick);
    this.homeBtnEl.addEventListener("click", this.onHomeClick);
  }

  // Mount an external MetricCard tile in the stats card's first row ahead of
  // the built-in average cells (HR, Speed, Distance then Avg Watts, Avg Speed
  // and the SIM-only Gradient cell).
  addMetricTile(tile: HTMLElement): void {
    this.metricsEl.insertBefore(tile, this.avgWattsEl);
  }

  // Repaint the Avg Watts / Avg Speed stat cells (text only touches the DOM
  // when a formatted value actually changes). Placeholder before data: "—".
  private renderAverages(): void {
    const power = formatAveragePower(this.averages);
    const powerKey = `${power.text}|${power.unit}`;
    if (powerKey !== this.avgPowerKey) {
      this.avgPowerKey = powerKey;
      this.avgPowerValueEl.textContent = power.text;
      this.avgPowerUnitEl.textContent = power.unit;
    }
    const speed = formatAverageSpeed(this.averages, this.prefs.units);
    const speedKey = `${speed.text}|${speed.unit}`;
    if (speedKey !== this.avgSpeedKey) {
      this.avgSpeedKey = speedKey;
      this.avgSpeedValueEl.textContent = speed.text;
      this.avgSpeedUnitEl.textContent = speed.unit;
    }
  }

  private resetAverages(): void {
    resetWorkoutAverages(this.averages);
    this.renderAverages();
  }

  setVisible(visible: boolean): void {
    this.el.hidden = !visible;
    this.graph.setVisible(visible);
  }

  // Re-render the workout panel for store changes (latest telemetry is read
  // straight from the shared RiderTelemetry instance).
  update(): void {
    this.renderPanel();
  }

  // Update live readouts/guidance, ingest the sample batch into the live graph
  // history (while running) and redraw the graph.
  updateLive(samples?: readonly SensorSample[], nowMs: number = performance.now()): void {
    this.renderLive(samples, nowMs, true);
  }

  // Track workout session transitions so the graph history resets for a new
  // workout/repeat, freezes on pause and shifts on resume.
  private syncSession(st: WorkoutState | null, nowMs: number): void {
    const status = st?.status ?? WORKOUT_STATUS_IDLE;
    const prev = this.lastStatus;
    const freshStart =
      status === WORKOUT_STATUS_RUNNING &&
      st !== null &&
      (prev === WORKOUT_STATUS_IDLE ||
        prev === WORKOUT_STATUS_FINISHED ||
        this.lastWorkoutId !== st.workoutId ||
        st.totalElapsedS + 1 < this.lastElapsedS ||
        st.stepIndex < this.lastStepIndex);

    if (freshStart) {
      this.history.reset();
      this.resetAverages();
      this.pausedAtMs = null;
    } else if (status === WORKOUT_STATUS_RUNNING && prev === WORKOUT_STATUS_PAUSED) {
      // Resume: close the gap left by the pause so the frozen window continues
      // from the right edge instead of jumping past the pre-pause history.
      if (this.pausedAtMs !== null) {
        const pausedFor = Math.max(0, nowMs - this.pausedAtMs);
        if (pausedFor > 0) this.history.shift(pausedFor);
      }
      this.pausedAtMs = null;
    } else if (status === WORKOUT_STATUS_PAUSED && prev !== WORKOUT_STATUS_PAUSED) {
      this.pausedAtMs = nowMs;
    }
    if (status === WORKOUT_STATUS_IDLE) {
      if (prev !== WORKOUT_STATUS_IDLE) {
        this.history.reset();
        this.resetAverages();
      }
      this.pausedAtMs = null;
    }
    this.lastStatus = status;
    this.lastWorkoutId = st?.workoutId ?? null;
    this.lastElapsedS = st?.totalElapsedS ?? 0;
    this.lastStepIndex = st?.stepIndex ?? 0;
  }

  private renderPanel(): void {
    const nowMs = performance.now();
    const { workoutState: st, workoutLibrary } = this.store.state;
    this.syncSession(st, nowMs);
    if (!st || st.status === WORKOUT_STATUS_IDLE) {
      this.el.classList.remove("paused", "complete");
      this.graph.setPaused(false);
      return;
    }

    const libraryWorkout = workoutLibrary.find((w) => w.id === st.workoutId);
    const workoutName = st.workoutName || libraryWorkout?.name || "Workout";
    this.nameEl.textContent = workoutName;

    if (st.status === WORKOUT_STATUS_FINISHED) {
      this.el.classList.add("complete");
      this.el.classList.remove("paused");
      this.runningEl.hidden = true;
      this.completeEl.hidden = false;
      this.completeNameEl.textContent = workoutName;
      this.completeTimeEl.textContent = formatClock(st.totalElapsedS);
      this.completeStepsEl.textContent = `${st.stepCount} / ${st.stepCount}`;
      this.pauseBtnEl.textContent = "Pause";
      this.pauseBtnEl.setAttribute("aria-pressed", "false");
      this.graph.setPaused(false);
      return;
    }
    this.el.classList.remove("complete");
    const paused = st.status === WORKOUT_STATUS_PAUSED;
    this.el.classList.toggle("paused", paused);
    this.graph.setPaused(paused);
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
    const steps = libraryWorkout?.steps ?? [];
    const curStep = steps[st.stepIndex];
    if (sim) {
      // SIM steps show just the grade values (e.g. "+0.0% → +0.5%") — no
      // SIM-grade caption on the metrics; the step header keeps its badge.
      this.targetPrefixEl.hidden = true;
      this.targetPrefixEl.textContent = "";
      this.targetEl.textContent = formatGradePct(st.targetGradeCentiPct);
      this.targetUnitEl.textContent = "";
      const curSim = curStep && isSimStep(curStep) ? curStep : null;
      this.targetEndEl.textContent =
        curSim && stepIsRamp(curSim)
          ? ` → ${formatGradePct(curSim.endGradeCentiPct ?? 0)}`
          : "";
    } else {
      this.targetPrefixEl.hidden = false;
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
    const totalS = st.totalElapsedS + st.workoutRemainingS;
    const pct = totalS > 0 ? Math.round((st.totalElapsedS / totalS) * 100) : 0;
    if (steps.length > 0) {
      const totalDurationS = steps.reduce((sum, s) => sum + Math.max(0, s.durationS), 0);
      this.profileMetaEl.textContent = `${formatClock(totalDurationS)} total · ${pct}% done`;
      this.profileEl.setAttribute(
        "aria-label",
        `Whole-workout effort profile: step ${st.stepIndex + 1} of ${st.stepCount}, ${pct} percent complete`,
      );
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
      this.profileMetaEl.textContent = pct > 0 ? `${pct}% done` : "";
      this.profileEl.setAttribute("aria-label", "Whole-workout effort profile");
      this.profileEl
        .getContext("2d")
        ?.clearRect(0, 0, this.profileEl.width, this.profileEl.height);
      this.nextEl.hidden = true;
      this.nextEl.innerHTML = "";
    }

    this.pauseBtnEl.textContent = paused ? "Resume" : "Pause";
    this.pauseBtnEl.setAttribute("aria-pressed", String(paused));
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
    // Store/state driven render: refresh text + redraw the graph for the new
    // status without ingesting anything (samples only arrive via updateLive).
    this.renderLive(undefined, nowMs, false);
  }

  private renderLive(
    samples: readonly SensorSample[] | undefined,
    nowMs: number,
    allowIngest: boolean,
  ): void {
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
      this.powerGuideEl.textContent = "Power free";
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

    this.renderGradient();

    if (allowIngest && st.status === WORKOUT_STATUS_RUNNING) {
      if (samples) {
        this.history.ingestSamples(nowMs, samples);
        ingestWorkoutAverages(this.averages, samples);
      } else {
        // Fallback when called without the raw batch (e.g. a test hook):
        // sample the shared smoothed telemetry channel instead.
        const powerW = this.telemetry.powerWOrNull;
        const heartRateBpm = this.telemetry.heartRateBpm;
        if (powerW !== null || heartRateBpm !== null) {
          this.history.ingest(nowMs, { powerW, heartRateBpm });
        }
      }
    }
    this.renderAverages();

    // Running: redraw at sample cadence. Paused/finished: only redraw when a
    // store render asked for it (frozen history, no per-sample churn).
    if (st.status === WORKOUT_STATUS_RUNNING || !allowIngest) {
      this.graph.render(nowMs);
    }
  }

  // Gradient stat cell: just the live SIM grade value (same clean readout style
  // as the other stats cells). ERG steps hide the cell entirely.
  private renderGradient(): void {
    const { workoutState: st, workoutLibrary, trainerState } = this.store.state;
    if (!st) return;
    const steps = workoutLibrary.find((w) => w.id === st.workoutId)?.steps ?? [];
    const step = steps[st.stepIndex] ?? null;
    const model = gradientMetric({
      targetMode: st.targetMode,
      targetGradeCentiPct: st.targetGradeCentiPct,
      stepDurationS: st.stepDurationS,
      stepRemainingS: st.stepRemainingS,
      step,
      trainerMode: trainerState?.mode ?? null,
      trainerSimGradeCentiPct: trainerState?.simGradeCentiPct ?? null,
    });
    // Gradient only exists while gradient/SIM mode is active; on ERG steps the
    // cell is hidden entirely and the stats card stays a balanced grid: three
    // cells in row 1 (HR/Speed/Distance) and two wider cells in row 2 (Avg
    // Watts/Avg Speed). On SIM the Gradient cell joins row 2 as a third cell.
    this.gradientCardEl.hidden = !model.visible;
    this.metricsEl.classList.toggle("has-gradient", model.visible);
    this.gradientValueEl.textContent = model.text;
    this.gradientUnitEl.textContent = model.unit;
    this.gradientCardEl.setAttribute("aria-label", model.ariaLabel);
    this.gradientCardEl.title = model.title;
  }

  dispose(): void {
    this.pauseBtnEl.removeEventListener("click", this.onPauseClick);
    this.stopBtnEl.removeEventListener("click", this.onStopClick);
    this.repeatBtnEl.removeEventListener("click", this.onRepeatClick);
    this.homeBtnEl.removeEventListener("click", this.onHomeClick);
    this.prefsUnsub();
    this.graph.dispose();
  }
}
