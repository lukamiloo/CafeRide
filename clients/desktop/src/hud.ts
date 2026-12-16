// CafeRide HUD — compact always-on-top overlay. Read-only: shows metrics and
// workout progress; sensor registration and workout setup live in the main
// window (the dashboard). Telemetry transport lives in @caferide/core.
import {
  TelemetryClient,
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
  type TrainerState,
  type WorkoutState,
  type Workout,
} from "@caferide/core";

declare global {
  interface Window {
    caferideHud?: { setHeight(height: number): void };
  }
}

const WS_URL = `ws://${location.hostname || "localhost"}:9002`;

function el(id: string): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}

const hudEl = el("hud");
const workoutBlockEl = el("hud-workout");
const progressEl = el("hud-progress");

// Metric code -> value element, with a display converter.
const valueEls: Record<number, HTMLElement> = {
  [METRIC_POWER]: el("v-power"),
  [METRIC_HEART_RATE]: el("v-hr"),
  [METRIC_CADENCE]: el("v-cad"),
  [METRIC_SPEED]: el("v-spd"),
  [METRIC_DISTANCE]: el("v-dist"),
};

const statusDotEl = el("status-dot");
const elapsedEl = el("elapsed");
const ergStatusEl = el("erg-status");

const hudStepEl = el("hud-step");
const hudStepLabelEl = el("hud-step-label");
const hudPausedEl = el("hud-paused");
const hudTotalEl = el("hud-total");
const hudRemainingEl = el("hud-remaining");
const hudTargetEl = el("hud-target");
const hudCadenceEl = el("hud-cadence");
const hudCadenceSubEl = el("hud-cadence-sub");
const hudNextEl = el("hud-next");

let sourceConnected = false;
let uptimeS = 0;
let trainerState: TrainerState | null = null;
let workoutState: WorkoutState | null = null;
let workoutLibrary: Workout[] = [];
let latestCadence: number | null = null;

// Wire values are SI; convert to the display units shown in the HUD.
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

function formatClock(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

function renderNext(st: WorkoutState, steps: Workout["steps"], peak: number): void {
  hudNextEl.innerHTML = "";
  const nextIndex = st.stepIndex + 1;
  if (nextIndex >= steps.length) {
    const fin = document.createElement("span");
    fin.className = "next-label";
    fin.textContent = "Final step";
    hudNextEl.append(fin);
    hudNextEl.hidden = false;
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

  const power =
    next.startPowerW === next.endPowerW
      ? `${next.startPowerW} W`
      : `${next.startPowerW}→${next.endPowerW} W`;
  const cadence = next.targetCadenceRpm > 0 ? ` · ${next.targetCadenceRpm} rpm` : "";
  const tail = document.createElement("span");
  tail.textContent = ` · ${formatClock(next.durationS)} · ${power}${cadence}`;

  hudNextEl.append(dot, pre, label, tail);
  hudNextEl.hidden = false;
}

function paint(): void {
  const active =
    workoutState !== null &&
    (workoutState.status === WORKOUT_STATUS_RUNNING ||
      workoutState.status === WORKOUT_STATUS_PAUSED);

  statusDotEl.classList.toggle("on", sourceConnected);
  workoutBlockEl.hidden = !active;
  progressEl.hidden = active;

  if (active && workoutState) {
    const st = workoutState;
    const paused = st.status === WORKOUT_STATUS_PAUSED;
    const steps = workoutLibrary.find((w) => w.id === st.workoutId)?.steps ?? [];
    const peak = workoutPeakPower(steps);
    hudEl.style.setProperty("--effort", effortColor(powerRatio(st.targetPowerW, peak)));

    hudStepEl.textContent = `Step ${st.stepIndex + 1}/${st.stepCount}`;
    hudStepLabelEl.textContent = st.stepLabel;
    hudPausedEl.hidden = !paused;
    hudTotalEl.textContent = `Total ${formatClock(st.totalElapsedS)}`;
    hudRemainingEl.textContent = formatClock(st.stepRemainingS);
    hudTargetEl.textContent = String(st.targetPowerW);

    if (st.targetCadenceRpm > 0) {
      hudCadenceEl.textContent = String(st.targetCadenceRpm);
      if (latestCadence !== null) {
        const diff = Math.abs(latestCadence - st.targetCadenceRpm);
        const on = diff <= 5;
        hudCadenceSubEl.textContent = `live ${Math.round(latestCadence)} · ${on ? "on target" : "off target"}`;
        hudCadenceSubEl.classList.toggle("on", on);
      } else {
        hudCadenceSubEl.textContent = "live —";
        hudCadenceSubEl.classList.remove("on");
      }
    } else {
      hudCadenceEl.textContent = "—";
      hudCadenceSubEl.textContent = "no cue";
      hudCadenceSubEl.classList.remove("on");
    }

    if (steps.length > 0) {
      renderNext(st, steps, peak);
    } else {
      hudNextEl.hidden = true;
      hudNextEl.innerHTML = "";
    }
    return;
  }

  // Idle / finished: simple elapsed + free-ride/ERG status line.
  elapsedEl.textContent = formatClock(uptimeS);
  if (!sourceConnected) {
    ergStatusEl.textContent = "no trainer";
    ergStatusEl.classList.remove("on");
    return;
  }
  if (!trainerState || trainerState.mode !== TRAINER_MODE_ERG) {
    ergStatusEl.textContent = "free ride";
    ergStatusEl.classList.remove("on");
    return;
  }
  if (trainerState.controlState === TRAINER_CONTROL_ACQUIRED) {
    ergStatusEl.textContent = `ERG ${trainerState.targetW} W`;
  } else {
    ergStatusEl.textContent = "ERG …";
  }
  ergStatusEl.classList.add("on");
}

// Paint, then ask for a layout sync (also covers the HUD being shown after it
// was created hidden, when a content-size ResizeObserver may not have fired).
function render(): void {
  paint();
  requestAnimationFrame(syncHeight);
}

// Ask the Electron shell to shrink-wrap the HUD window to its content.
let lastHeight = 0;
function syncHeight(): void {
  const height = Math.ceil(hudEl.getBoundingClientRect().height);
  if (height > 0 && height !== lastHeight) {
    lastHeight = height;
    window.caferideHud?.setHeight(height);
  }
}

const resizeObserver = new ResizeObserver(() => syncHeight());
resizeObserver.observe(hudEl);

const client = new TelemetryClient(WS_URL, {
  onStatus(_wsConnected, srcConnected) {
    sourceConnected = srcConnected;
    render();
  },
  onSamples(samples) {
    for (const s of samples) {
      const valueEl = valueEls[s.metric];
      if (valueEl) valueEl.textContent = displayValue(s.metric, s.value).toFixed(1);
      if (s.metric === METRIC_CADENCE) latestCadence = s.value;
    }
    render();
  },
  onTrainerState(state) {
    trainerState = state;
    render();
  },
  onWorkoutList(list) {
    workoutLibrary = list;
    render();
  },
  onWorkoutState(state) {
    workoutState = state;
    render();
  },
  onHeartbeat(uptime) {
    uptimeS = uptime;
    render();
  },
});

render();
client.start();
