// CafeRide dashboard — screen shell (Home / Ride / Workouts / Settings).
// Telemetry transport lives in @caferide/core; this file is presentation +
// navigation only.
import {
  TelemetryClient,
  METRIC_NAMES,
  METRIC_UNITS,
  METRIC_SPEED,
  METRIC_DISTANCE,
  DEVICE_KIND_TRAINER,
  DEVICE_KIND_HR,
  DEVICE_KIND_CADENCE,
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_CONTROL_AVAILABLE,
  TRAINER_CONTROL_UNAVAILABLE,
  TRAINER_MODE_ERG,
  TRAINER_MODE_OFF,
  type SensorSample,
  type TrainerState,
  type DeviceInfo,
  type ServerError,
} from "@caferide/core";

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
let sliderDragging = false;
let pendingTarget: number | null = null;
let targetTimer: number | undefined;
let currentScreen: ScreenName = "home";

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
  if (target?.dataset.screen) {
    showScreen(target.dataset.screen as ScreenName);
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

// ---- Telemetry wiring -----------------------------------------------------
const client = new TelemetryClient(WS_URL, {
  onStatus(wsConnected, srcConnected) {
    connected = wsConnected;
    sourceConnected = srcConnected;
    if (!wsConnected) {
      metrics.clear();
      gridEl.innerHTML = "";
      sensorCount = 0;
      uptimeS = 0;
      trainerState = null;
    }
    updateStatus();
    updateErgUi();
    renderDevices();
  },
  onSamples(samples) {
    ingest(samples);
    if (currentScreen === "ride") render();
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
  onError(error: ServerError) {
    console.error(`[caferide] server error ${error.code}: ${error.message}`);
    statusEl.textContent = `error: ${error.message}`;
  },
  onHeartbeat(uptime) {
    uptimeS = uptime;
    updateStatus();
  },
});

showScreen("home");
updateStatus();
updateErgUi();
renderDevices();
client.start();
