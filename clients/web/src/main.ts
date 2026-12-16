// CafeRide dashboard — screen shell (Home / Ride / Workouts / Settings).
// Telemetry transport lives in @caferide/core; this file is presentation +
// navigation only.
import {
  TelemetryClient,
  METRIC_NAMES,
  METRIC_UNITS,
  METRIC_SPEED,
  METRIC_DISTANCE,
  METRIC_CADENCE,
  DEVICE_KIND_TRAINER,
  DEVICE_KIND_HR,
  DEVICE_KIND_CADENCE,
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_CONTROL_AVAILABLE,
  TRAINER_CONTROL_UNAVAILABLE,
  TRAINER_MODE_ERG,
  TRAINER_MODE_OFF,
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_RUNNING,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_FINISHED,
  WORKOUT_PAUSE_USER,
  WORKOUT_PAUSE_TRAINER,
  effortColor,
  workoutPeakPower,
  powerRatio,
  type SensorSample,
  type TrainerState,
  type DeviceInfo,
  type ServerError,
  type Workout,
  type WorkoutState,
} from "@caferide/core";
import { WorkoutsScreen } from "./workouts";
import { drawPowerProfile } from "./profile";

declare global {
  interface Window {
    caferide?: { showHud(): void; hideHud(): void };
  }
}

const WS_URL = `ws://${location.hostname || "localhost"}:9002`;
const HISTORY_LEN = 120; // ~12s at 10 Hz

// ---- Element references ---------------------------------------------------
const screens = {
  home: document.getElementById("screen-home") as HTMLElement,
  ride: document.getElementById("screen-ride") as HTMLElement,
  workouts: document.getElementById("screen-workouts") as HTMLElement,
  settings: document.getElementById("screen-settings") as HTMLElement,
};
type ScreenName = keyof typeof screens;

const homeStatusEl = document.getElementById("home-status") as HTMLSpanElement;
const statusEl = document.getElementById("status") as HTMLSpanElement;
const gridEl = document.getElementById("metrics") as HTMLElement;

const ergEl = document.getElementById("erg") as HTMLElement;
const ergToggleEl = document.getElementById("erg-toggle") as HTMLButtonElement;
const ergSliderEl = document.getElementById("erg-slider") as HTMLInputElement;
const ergTargetEl = document.getElementById("erg-target") as HTMLSpanElement;
const ergStatusEl = document.getElementById("erg-status") as HTMLSpanElement;

const hudBtnEl = document.getElementById("hud-btn") as HTMLButtonElement;

// Leave-workout confirmation modal.
const endWorkoutModalEl = document.getElementById("end-workout-modal") as HTMLElement;
const endWorkoutTitleEl = document.getElementById("end-workout-title") as HTMLElement;
const endWorkoutBodyEl = document.getElementById("end-workout-body") as HTMLElement;
const endWorkoutCancelBtnEl = document.getElementById("end-workout-cancel") as HTMLButtonElement;
const endWorkoutDiscardBtnEl = document.getElementById("end-workout-discard") as HTMLButtonElement;
const endWorkoutConfirmBtnEl = document.getElementById("end-workout-confirm") as HTMLButtonElement;

// Sensor-disconnected modal (active workout: trainer dropped → auto-paused).
const sensorModalEl = document.getElementById("sensor-modal") as HTMLElement;
const sensorScanBtnEl = document.getElementById("sensor-scan") as HTMLButtonElement;
const sensorDismissBtnEl = document.getElementById("sensor-dismiss") as HTMLButtonElement;
const sensorModalStatusEl = document.getElementById("sensor-modal-status") as HTMLElement;
const SENSOR_MODAL_NOTE = "Your workout will resume automatically once the sensor is back.";
const SENSOR_SCANNING_NOTE = "Scanning for sensors… keep your trainer awake.";

// Ride workout panel + error banner.
const rideErrorEl = document.getElementById("ride-error") as HTMLElement;
const workoutPanelEl = document.getElementById("workout-panel") as HTMLElement;
const wpNameEl = document.getElementById("wp-name") as HTMLElement;
const wpRunningEl = document.getElementById("wp-running") as HTMLElement;
const wpCompleteEl = document.getElementById("wp-complete") as HTMLElement;
const wpStepEl = document.getElementById("wp-step") as HTMLElement;
const wpStepLabelEl = document.getElementById("wp-step-label") as HTMLElement;
const wpProfileEl = document.getElementById("wp-profile") as HTMLCanvasElement;
const wpNextEl = document.getElementById("wp-next") as HTMLElement;
const wpBarFillEl = document.getElementById("wp-bar-fill") as HTMLElement;
const wpRemainingEl = document.getElementById("wp-remaining") as HTMLElement;
const wpElapsedEl = document.getElementById("wp-elapsed") as HTMLElement;
const wpTotalRemainingEl = document.getElementById("wp-total-remaining") as HTMLElement;
const wpTargetEl = document.getElementById("wp-target") as HTMLElement;
const wpCadenceEl = document.getElementById("wp-cadence") as HTMLElement;
const wpCadenceSubEl = document.getElementById("wp-cadence-sub") as HTMLElement;
const wpPauseBtnEl = document.getElementById("wp-pause") as HTMLButtonElement;
const wpStopBtnEl = document.getElementById("wp-stop") as HTMLButtonElement;
const wpPauseReasonEl = document.getElementById("wp-pause-reason") as HTMLElement;
const wpRepeatBtnEl = document.getElementById("wp-repeat") as HTMLButtonElement;
const wpHomeBtnEl = document.getElementById("wp-home") as HTMLButtonElement;

// ---- State ----------------------------------------------------------------
interface MetricState {
  latest: SensorSample | null;
  history: Float64Array; // ring buffer: O(1) writes, constant memory
  head: number;
  count: number;
  valueEl: HTMLElement;
  spark: HTMLCanvasElement;
}

const metrics = new Map<number, MetricState>();

let connected = false;
let sourceConnected = false;
let sensorCount = 0;
let uptimeS = 0;
let devices: DeviceInfo[] = [];
let trainerState: TrainerState | null = null;
let workoutState: WorkoutState | null = null;
let workoutLibrary: Workout[] = [];
let latestCadence: number | null = null;
let sliderDragging = false;
let pendingTarget: number | null = null;
let targetTimer: number | undefined;
let currentScreen: ScreenName = "home";
let client: TelemetryClient;

// ---- Navigation -----------------------------------------------------------
function showScreen(name: ScreenName): void {
  currentScreen = name;
  for (const [key, el] of Object.entries(screens)) {
    el.hidden = key !== name;
  }
  if (name === "ride") render();
  if (name === "settings") renderDevices();
}

document.addEventListener("click", (ev) => {
  const target = (ev.target as HTMLElement).closest<HTMLElement>("[data-screen]");
  if (!target?.dataset.screen) return;
  const screen = target.dataset.screen as ScreenName;
  const isHomeCard = target.classList.contains("home-card");
  navigateTo(screen, { freeRide: isHomeCard && screen === "ride" });
});

// ---- Leaving a workout ----------------------------------------------------
type PendingNavigation = { target: ScreenName; freeRide: boolean };
let pendingNavigation: PendingNavigation | null = null;

function hasActiveWorkout(): boolean {
  return workoutState !== null && workoutState.status !== WORKOUT_STATUS_IDLE;
}

// Placeholder for persisting/exporting a ride. Saving will be implemented later.
function saveRidePlaceholder(): void {
  // TODO: save the current ride once ride recording exists.
}

function openEndWorkoutModal(next: PendingNavigation): void {
  pendingNavigation = next;
  const finished = workoutState?.status === WORKOUT_STATUS_FINISHED;
  endWorkoutTitleEl.textContent = finished ? "Save your ride?" : "End workout?";
  endWorkoutBodyEl.textContent = finished
    ? "Your workout is complete. Do you want to save this ride before leaving?"
    : "Do you want to end this workout and save your ride before leaving?";
  endWorkoutConfirmBtnEl.textContent = finished ? "Save & exit" : "End & Save";
  endWorkoutModalEl.hidden = false;
  endWorkoutCancelBtnEl.focus();
}

function closeEndWorkoutModal(): void {
  endWorkoutModalEl.hidden = true;
  pendingNavigation = null;
}

function endWorkoutAndExit(save: boolean): void {
  const next = pendingNavigation;
  pendingNavigation = null;
  endWorkoutModalEl.hidden = true;

  // Ride-saving placeholder: replace with real persistence/export later.
  // "Exit without saving" skips this.
  if (save) saveRidePlaceholder();

  // End the workout and clear local state optimistically so the destination
  // screen never flashes the old workout panel while the server's Idle state
  // is in flight.
  client.stopWorkout();
  workoutState = null;
  workoutsScreen.setActiveWorkoutId(null);
  clearRideError();
  updateWorkoutPanel();
  updateSensorPopup();

  if (next) showScreen(next.target);
}

function confirmEndWorkout(): void {
  endWorkoutAndExit(true);
}

function discardEndWorkout(): void {
  endWorkoutAndExit(false);
}

function navigateTo(target: ScreenName, options: { freeRide?: boolean } = {}): void {
  const freeRide = options.freeRide ?? false;
  const leavingRide = currentScreen === "ride" && target !== "ride";
  const needsEnd = (leavingRide || freeRide) && hasActiveWorkout();
  if (needsEnd) {
    openEndWorkoutModal({ target, freeRide });
    return;
  }
  if (target === "ride" && freeRide) {
    // Free Ride always presents the free-ride view (ERG controls + metrics),
    // never a workout panel.
    workoutState = null;
    updateWorkoutPanel();
  }
  showScreen(target);
}

endWorkoutCancelBtnEl.addEventListener("click", () => closeEndWorkoutModal());
endWorkoutDiscardBtnEl.addEventListener("click", () => discardEndWorkout());
endWorkoutConfirmBtnEl.addEventListener("click", () => confirmEndWorkout());
endWorkoutModalEl.addEventListener("click", (ev) => {
  if (ev.target === endWorkoutModalEl) closeEndWorkoutModal();
});

// ---- Sensor-disconnected popup (during an active workout) -----------------
let sensorPopupDismissed = false;

function updateSensorPopup(): void {
  const inProgress =
    workoutState !== null &&
    (workoutState.status === WORKOUT_STATUS_RUNNING ||
      workoutState.status === WORKOUT_STATUS_PAUSED);
  const trainerPaused =
    workoutState !== null &&
    workoutState.status === WORKOUT_STATUS_PAUSED &&
    workoutState.pauseReason === WORKOUT_PAUSE_TRAINER;
  const disconnected = inProgress && (!sourceConnected || trainerPaused);

  if (!disconnected) {
    sensorPopupDismissed = false;
    sensorModalEl.hidden = true;
    sensorModalStatusEl.textContent = SENSOR_MODAL_NOTE;
    return;
  }
  if (sensorPopupDismissed) {
    sensorModalEl.hidden = true;
    return;
  }
  if (sensorModalEl.hidden) {
    sensorModalStatusEl.textContent = SENSOR_MODAL_NOTE;
    sensorModalEl.hidden = false;
  }
}

sensorScanBtnEl.addEventListener("click", () => {
  client.sendScan();
  sensorModalStatusEl.textContent = SENSOR_SCANNING_NOTE;
});
sensorDismissBtnEl.addEventListener("click", () => {
  sensorPopupDismissed = true;
  sensorModalEl.hidden = true;
});

document.addEventListener("keydown", (ev) => {
  if (ev.key !== "Escape") return;
  if (!endWorkoutModalEl.hidden) {
    closeEndWorkoutModal();
  } else if (!sensorModalEl.hidden) {
    sensorPopupDismissed = true;
    sensorModalEl.hidden = true;
  }
});

// ---- Status ---------------------------------------------------------------
function updateStatus(): void {
  const text = !connected
    ? "disconnected"
    : [
        "connected",
        !sourceConnected ? "waiting for sensors" : "",
        sensorCount > 0 ? `${sensorCount} sensors` : "",
        uptimeS > 0 ? `${uptimeS}s` : "",
      ]
        .filter(Boolean)
        .join(" · ");

  homeStatusEl.textContent = text;
  homeStatusEl.classList.toggle("connected", connected);
  statusEl.textContent = text;
  statusEl.classList.toggle("connected", connected);
}

// ---- ERG ------------------------------------------------------------------
function updateErgUi(): void {
  const on = trainerState?.mode === TRAINER_MODE_ERG;
  const unavailable =
    trainerState !== null &&
    trainerState.controlState === TRAINER_CONTROL_UNAVAILABLE;
  const disabled =
    !connected || !sourceConnected || trainerState === null || unavailable;

  ergToggleEl.disabled = disabled;
  ergSliderEl.disabled = disabled;
  ergEl.classList.toggle("disabled", disabled);

  if (connected && !sliderDragging && trainerState && trainerState.targetW > 0) {
    ergSliderEl.value = String(trainerState.targetW);
  }
  ergTargetEl.textContent = `${ergSliderEl.value} W`;
  ergToggleEl.textContent = unavailable
    ? "ERG unavailable"
    : on
      ? "Stop ERG"
      : "Start ERG";
  ergToggleEl.classList.toggle("active", on && !unavailable);

  if (!connected) {
    ergStatusEl.textContent = "disconnected";
  } else if (!trainerState) {
    ergStatusEl.textContent = "waiting for trainer…";
  } else {
    switch (trainerState.controlState) {
      case TRAINER_CONTROL_ACQUIRED:
        ergStatusEl.textContent = on ? `ERG on · ${trainerState.targetW} W` : "ERG off";
        break;
      case TRAINER_CONTROL_AVAILABLE:
        ergStatusEl.textContent = on ? "requesting control…" : "ERG off";
        break;
      default:
        ergStatusEl.textContent = sourceConnected
          ? "ERG not supported by this trainer"
          : "trainer disconnected";
        break;
    }
  }
}

function queueTarget(watts: number): void {
  pendingTarget = watts;
  if (targetTimer !== undefined) return;
  targetTimer = window.setTimeout(() => {
    targetTimer = undefined;
    const target = pendingTarget;
    pendingTarget = null;
    if (target !== null) client.sendSetTargetPower(TRAINER_MODE_ERG, target);
  }, 120);
}

function setErgEnabled(on: boolean): void {
  if (on) {
    const watts = Number(ergSliderEl.value) || 150;
    client.sendSetTargetPower(TRAINER_MODE_ERG, watts);
  } else {
    client.sendSetTargetPower(TRAINER_MODE_OFF, 0);
  }
}

ergToggleEl.addEventListener("click", () =>
  setErgEnabled(trainerState?.mode !== TRAINER_MODE_ERG),
);
ergSliderEl.addEventListener("pointerdown", () => {
  sliderDragging = true;
});
window.addEventListener("pointerup", () => {
  sliderDragging = false;
  updateErgUi();
});
ergSliderEl.addEventListener("input", () => {
  ergTargetEl.textContent = `${ergSliderEl.value} W`;
  if (trainerState?.mode === TRAINER_MODE_ERG) queueTarget(Number(ergSliderEl.value));
});

// ---- HUD pop-out (desktop only) ------------------------------------------
if (window.caferide) {
  hudBtnEl.hidden = false;
  let hudVisible = false;
  hudBtnEl.addEventListener("click", () => {
    hudVisible = !hudVisible;
    if (hudVisible) window.caferide!.showHud();
    else window.caferide!.hideHud();
    hudBtnEl.textContent = hudVisible ? "Hide HUD" : "Pop out HUD";
  });
}

// ---- Metrics --------------------------------------------------------------
function displayValue(metric: number, value: number): number {
  switch (metric) {
    case METRIC_SPEED:
      return value * 3.6;
    case METRIC_DISTANCE:
      return value / 1000;
    default:
      return value;
  }
}

function createMetricState(metric: number): MetricState {
  const card = document.createElement("div");
  card.className = "card";
  card.id = `card-${metric}`;
  card.innerHTML = `
    <div class="label">${METRIC_NAMES[metric] ?? `metric ${metric}`}</div>
    <div><span class="value" data-role="value">--</span> <span class="unit">${METRIC_UNITS[metric] ?? ""}</span></div>
    <canvas data-role="spark" width="200" height="48"></canvas>
  `;
  gridEl.appendChild(card);
  return {
    latest: null,
    history: new Float64Array(HISTORY_LEN),
    head: 0,
    count: 0,
    valueEl: card.querySelector('[data-role="value"]') as HTMLElement,
    spark: card.querySelector('[data-role="spark"]') as HTMLCanvasElement,
  };
}

function ensureMetricState(metric: number): MetricState {
  let state = metrics.get(metric);
  if (!state) {
    state = createMetricState(metric);
    metrics.set(metric, state);
  }
  return state;
}

function drawSparkline(state: MetricState): void {
  const ctx = state.spark.getContext("2d");
  if (!ctx) return;
  const w = state.spark.width;
  const h = state.spark.height;
  ctx.clearRect(0, 0, w, h);
  if (state.count < 2) return;

  const len = state.history.length;
  const at = (i: number) => state.history[(state.head - state.count + i + len) % len];

  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < state.count; ++i) {
    const v = at(i);
    if (v < min) min = v;
    if (v > max) max = v;
  }
  if (max - min < 1e-6) {
    min -= 0.5;
    max += 0.5;
  }

  ctx.beginPath();
  const step = w / (HISTORY_LEN - 1);
  for (let i = 0; i < state.count; ++i) {
    const v = at(i);
    const x = i * step;
    const y = h - ((v - min) / (max - min)) * (h - 4) - 2;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = "#4fd1c5";
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function render(): void {
  for (const [metric, state] of metrics) {
    if (state.latest) {
      state.valueEl.textContent = displayValue(metric, state.latest.value).toFixed(1);
    }
    drawSparkline(state);
  }
}

function ingest(samples: SensorSample[]): void {
  for (const s of samples) {
    const state = ensureMetricState(s.metric);
    state.latest = s;
    state.history[state.head] = s.value;
    state.head = (state.head + 1) % state.history.length;
    if (state.count < state.history.length) ++state.count;
  }
}

// ---- Settings: sensor groups ---------------------------------------------
interface SensorGroup {
  kind: number;
  listEl: HTMLUListElement;
  emptyEl: HTMLElement;
  scanBtn: HTMLButtonElement;
}

const SENSOR_KINDS: { kind: number; title: string }[] = [
  { kind: DEVICE_KIND_TRAINER, title: "Trainer / Power Meter" },
  { kind: DEVICE_KIND_HR, title: "Heart Rate" },
  { kind: DEVICE_KIND_CADENCE, title: "Cadence" },
];

function buildSensorGroups(): Map<number, SensorGroup> {
  const container = document.getElementById("sensors") as HTMLElement;
  const groups = new Map<number, SensorGroup>();

  for (const { kind, title } of SENSOR_KINDS) {
    const section = document.createElement("section");
    section.className = "sensor-group";
    section.innerHTML = `
      <div class="sensor-head">
        <h3></h3>
        <button class="scan" type="button">Scan</button>
      </div>
      <ul class="device-list"></ul>
      <div class="empty">No devices found. Click Scan.</div>
    `;
    (section.querySelector("h3") as HTMLElement).textContent = title;
    container.appendChild(section);

    const scanBtn = section.querySelector(".scan") as HTMLButtonElement;
    scanBtn.addEventListener("click", () => client.sendScan());

    groups.set(kind, {
      kind,
      listEl: section.querySelector(".device-list") as HTMLUListElement,
      emptyEl: section.querySelector(".empty") as HTMLElement,
      scanBtn,
    });
  }
  return groups;
}

const sensorGroups = buildSensorGroups();

function renderDevices(): void {
  for (const group of sensorGroups.values()) {
    group.scanBtn.disabled = !connected;
    const list = devices.filter((d) => d.kind === group.kind);
    group.listEl.innerHTML = "";
    group.emptyEl.hidden = list.length > 0;
    group.emptyEl.textContent = connected
      ? "No devices found. Click Scan."
      : "Not connected to the server.";

    for (const d of list) {
      const li = document.createElement("li");

      const name = document.createElement("span");
      name.className = "name";
      name.textContent = d.name && d.name !== d.id ? d.name : d.id;

      const status = document.createElement("span");
      status.className = `badge${d.connected ? " connected" : ""}`;
      status.textContent = d.connected ? "connected" : "available";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = d.connected ? "Active" : "Select";
      btn.disabled = d.connected || !connected;
      btn.addEventListener("click", () => client.sendSelectDevice(d.kind, d.id));

      li.append(name, status, btn);
      group.listEl.appendChild(li);
    }
  }
}

// ---- Active workout UI ----------------------------------------------------
function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

function setRideError(message: string): void {
  rideErrorEl.textContent = message;
  rideErrorEl.hidden = false;
}

function clearRideError(): void {
  rideErrorEl.hidden = true;
  rideErrorEl.textContent = "";
}

function updateCadenceCue(): void {
  const st = workoutState;
  if (!st || st.status === WORKOUT_STATUS_IDLE || st.status === WORKOUT_STATUS_FINISHED) return;
  if (st.targetCadenceRpm <= 0) {
    wpCadenceEl.textContent = "—";
    wpCadenceSubEl.textContent = "no cue";
    wpCadenceSubEl.classList.remove("on");
    return;
  }
  wpCadenceEl.textContent = String(st.targetCadenceRpm);
  if (latestCadence !== null) {
    const diff = Math.abs(latestCadence - st.targetCadenceRpm);
    const on = diff <= 5;
    wpCadenceSubEl.textContent = `live ${Math.round(latestCadence)} · ${on ? "on target" : "off target"}`;
    wpCadenceSubEl.classList.toggle("on", on);
  } else {
    wpCadenceSubEl.textContent = "live —";
    wpCadenceSubEl.classList.remove("on");
  }
}

function updateWorkoutPanel(): void {
  const st = workoutState;
  const known = st !== null && st.status !== WORKOUT_STATUS_IDLE;
  workoutPanelEl.hidden = !known;
  ergEl.hidden = known; // manual ERG controls only in free ride
  if (!known || !st) {
    workoutPanelEl.classList.remove("paused", "complete");
    return;
  }

  wpNameEl.textContent = st.workoutName;

  if (st.status === WORKOUT_STATUS_FINISHED) {
    workoutPanelEl.classList.add("complete");
    workoutPanelEl.classList.remove("paused");
    wpRunningEl.hidden = true;
    wpCompleteEl.hidden = false;
    return;
  }
  workoutPanelEl.classList.remove("complete");
  const paused = st.status === WORKOUT_STATUS_PAUSED;
  workoutPanelEl.classList.toggle("paused", paused);
  wpRunningEl.hidden = false;
  wpCompleteEl.hidden = true;

  wpStepEl.textContent = `Step ${st.stepIndex + 1} / ${st.stepCount}`;
  wpStepLabelEl.textContent = st.stepLabel;
  const frac =
    st.stepDurationS > 0
      ? Math.min(1, Math.max(0, 1 - st.stepRemainingS / st.stepDurationS))
      : 0;
  wpBarFillEl.style.width = `${(frac * 100).toFixed(1)}%`;
  wpRemainingEl.textContent = formatClock(st.stepRemainingS);
  wpElapsedEl.textContent = formatClock(st.totalElapsedS);
  wpTotalRemainingEl.textContent = formatClock(st.workoutRemainingS);
  wpTargetEl.textContent = String(st.targetPowerW);

  // Effort colour for the active target, step chip and progress bar.
  const steps = workoutLibrary.find((w) => w.id === st.workoutId)?.steps ?? [];
  const peak = workoutPeakPower(steps);
  const color = effortColor(powerRatio(st.targetPowerW, peak));
  workoutPanelEl.style.setProperty("--effort", color);

  // Whole-workout relative power profile with the live position, plus a
  // next-up card so upcoming blocks are obvious.
  if (steps.length > 0) {
    drawPowerProfile(wpProfileEl, steps, {
      stepIndex: Math.min(st.stepIndex, steps.length - 1),
      progress: frac,
    });
    wpNextEl.hidden = false;
    wpNextEl.innerHTML = "";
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
      power.textContent =
        next.startPowerW === next.endPowerW
          ? `${next.startPowerW} W`
          : `${next.startPowerW} → ${next.endPowerW} W`;
      wpNextEl.append(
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
        wpNextEl.append(document.createTextNode("·"), cad);
      }
    } else {
      const finalEl = document.createElement("span");
      finalEl.className = "next-final";
      finalEl.textContent = "Final step — finish strong";
      wpNextEl.append(finalEl);
    }
  } else {
    wpProfileEl.getContext("2d")?.clearRect(0, 0, wpProfileEl.width, wpProfileEl.height);
    wpNextEl.hidden = true;
    wpNextEl.innerHTML = "";
  }

  wpPauseBtnEl.textContent = paused ? "Resume" : "Pause";
  if (paused) {
    wpPauseReasonEl.textContent =
      st.pauseReason === WORKOUT_PAUSE_USER
        ? "Paused"
        : st.pauseReason === WORKOUT_PAUSE_TRAINER
          ? "Paused — trainer disconnected"
          : "Paused";
  } else {
    wpPauseReasonEl.textContent = "";
  }
  updateCadenceCue();
}

function activeWorkoutId(): string | null {
  if (!workoutState) return null;
  return workoutState.status === WORKOUT_STATUS_RUNNING ||
    workoutState.status === WORKOUT_STATUS_PAUSED
    ? workoutState.workoutId
    : null;
}

wpPauseBtnEl.addEventListener("click", () => {
  if (!workoutState) return;
  client.setWorkoutPaused(workoutState.status !== WORKOUT_STATUS_PAUSED);
});
wpStopBtnEl.addEventListener("click", () => client.stopWorkout());
wpRepeatBtnEl.addEventListener("click", () => {
  if (workoutState?.workoutId) client.startWorkout(workoutState.workoutId);
});
wpHomeBtnEl.addEventListener("click", () => {
  // Leaving the completed workout asks the user to save the ride first.
  navigateTo("home");
});

// ---- Telemetry wiring -----------------------------------------------------
const workoutsScreen = new WorkoutsScreen({
  onSave: (workout) => client.saveWorkout(workout),
  onDelete: (id) => client.deleteWorkout(id),
  onStart: (id) => {
    clearRideError();
    client.startWorkout(id);
    showScreen("ride");
  },
});

client = new TelemetryClient(WS_URL, {
  onStatus(wsConnected, srcConnected) {
    connected = wsConnected;
    sourceConnected = srcConnected;
    workoutsScreen.setConnected(wsConnected);
    if (!wsConnected) {
      metrics.clear();
      gridEl.innerHTML = "";
      sensorCount = 0;
      uptimeS = 0;
      trainerState = null;
      workoutState = null;
      workoutLibrary = [];
      latestCadence = null;
      updateWorkoutPanel();
    }
    updateStatus();
    updateErgUi();
    renderDevices();
    updateSensorPopup();
  },
  onSamples(samples) {
    for (const s of samples) {
      if (s.metric === METRIC_CADENCE) latestCadence = s.value;
    }
    ingest(samples);
    if (currentScreen === "ride") render();
    updateCadenceCue();
  },
  onSensorList(sensors) {
    sensorCount = sensors.length;
    updateStatus();
  },
  onTrainerState(state) {
    trainerState = state;
    updateErgUi();
  },
  onDeviceList(list) {
    devices = list;
    renderDevices();
  },
  onWorkoutList(list) {
    workoutLibrary = list;
    workoutsScreen.setWorkoutList(list);
    updateWorkoutPanel();
  },
  onWorkoutState(state) {
    workoutState = state;
    clearRideError();
    workoutsScreen.setActiveWorkoutId(activeWorkoutId());
    updateWorkoutPanel();
    updateSensorPopup();
  },
  onError(error: ServerError) {
    console.error(`[caferide] server error ${error.code}: ${error.message}`);
    statusEl.textContent = `error: ${error.message}`;
    if (currentScreen === "workouts") {
      workoutsScreen.showError(error.message);
    } else if (currentScreen === "ride") {
      setRideError(error.message);
    }
  },
  onHeartbeat(uptime) {
    uptimeS = uptime;
    updateStatus();
  },
});

showScreen("home");
updateStatus();
updateErgUi();
updateWorkoutPanel();
renderDevices();
workoutsScreen.setConnected(false);
client.start();
