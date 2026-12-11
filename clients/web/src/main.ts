// CafeRide frontend: WebSocket client + live stats renderer.
import {
  decodeFrame,
  encodeSetTargetPower,
  encodeScan,
  encodeSelectDevice,
  METRIC_NAMES,
  METRIC_UNITS,
  METRIC_SPEED,
  METRIC_DISTANCE,
  MSG_SENSOR_DATA,
  MSG_SENSOR_LIST,
  MSG_HEARTBEAT,
  MSG_TRAINER_STATE,
  MSG_DEVICE_LIST,
  MSG_ERROR,
  ERR_SENSOR_DISCONNECTED,
  DEVICE_KIND_TRAINER,
  DEVICE_KIND_HR,
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_CONTROL_AVAILABLE,
  TRAINER_CONTROL_UNAVAILABLE,
  TRAINER_MODE_ERG,
  TRAINER_MODE_OFF,
  type SensorSample,
  type TrainerState,
  type DeviceInfo,
} from "./protocol";

const WS_URL = `ws://${location.hostname || "localhost"}:9002`;
const RECONNECT_MS = 1500;
const HISTORY_LEN = 120; // ~12s at 10 Hz

interface MetricState {
  latest: SensorSample | null;
  // Fixed-size ring buffer: O(1) writes and constant memory over any ride.
  history: Float64Array;
  head: number; // next write index
  count: number; // valid samples, saturates at history.length
  valueEl: HTMLElement;
  spark: HTMLCanvasElement;
}

const metrics = new Map<number, MetricState>();
const statusEl = document.getElementById("status") as HTMLSpanElement;
const gridEl = document.getElementById("metrics") as HTMLElement;

const ergEl = document.getElementById("erg") as HTMLElement;
const ergToggleEl = document.getElementById("erg-toggle") as HTMLButtonElement;
const ergSliderEl = document.getElementById("erg-slider") as HTMLInputElement;
const ergTargetEl = document.getElementById("erg-target") as HTMLSpanElement;
const ergStatusEl = document.getElementById("erg-status") as HTMLSpanElement;

const deviceListEl = document.getElementById("device-list") as HTMLUListElement;
const deviceEmptyEl = document.getElementById("device-empty") as HTMLDivElement;
const scanBtnEl = document.getElementById("scan-btn") as HTMLButtonElement;

let connected = false;
let sourceConnected = false;
let sensorCount = 0;
let uptimeS = 0;
let devices: DeviceInfo[] = [];

let socket: WebSocket | null = null;
let trainerState: TrainerState | null = null;
let sliderDragging = false;
let pendingTarget: number | null = null;
let targetTimer: number | undefined;

function updateStatus(): void {
  statusEl.classList.toggle("connected", connected);

  if (!connected) {
    statusEl.textContent = "disconnected";
    return;
  }

  const parts = ["connected"];
  if (!sourceConnected) parts.push("waiting for sensors");
  if (sensorCount > 0) parts.push(`${sensorCount} sensors`);
  if (uptimeS > 0) parts.push(`${uptimeS}s`);
  statusEl.textContent = parts.join(" · ");
}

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

  // While off, keep the slider where the user left it; while on, mirror the
  // target the trainer confirmed (unless the user is currently dragging).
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
    return;
  }
  if (!trainerState) {
    ergStatusEl.textContent = "waiting for trainer…";
    return;
  }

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

// Coalesce slider drags into ~8 updates/s; the backend keeps only the newest.
function queueTarget(watts: number): void {
  pendingTarget = watts;
  if (targetTimer !== undefined) return;
  targetTimer = window.setTimeout(() => {
    targetTimer = undefined;
    const target = pendingTarget;
    pendingTarget = null;
    if (target !== null && socket?.readyState === WebSocket.OPEN) {
      socket.send(encodeSetTargetPower(TRAINER_MODE_ERG, target));
    }
  }, 120);
}

function setErgEnabled(on: boolean): void {
  if (!socket || socket.readyState !== WebSocket.OPEN) return;
  if (on) {
    const watts = Number(ergSliderEl.value) || 150;
    socket.send(encodeSetTargetPower(TRAINER_MODE_ERG, watts));
  } else {
    socket.send(encodeSetTargetPower(TRAINER_MODE_OFF, 0));
  }
}

ergToggleEl.addEventListener("click", () => setErgEnabled(trainerState?.mode !== TRAINER_MODE_ERG));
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

// ---- Device list ----------------------------------------------------------

function renderDevices(): void {
  scanBtnEl.disabled = !connected;
  deviceListEl.innerHTML = "";
  deviceEmptyEl.hidden = devices.length > 0;

  for (const d of devices) {
    const li = document.createElement("li");

    const badge = document.createElement("span");
    badge.className = "badge";
    if (d.kind === DEVICE_KIND_TRAINER) badge.classList.add("trainer");
    let kindLabel: string;
    switch (d.kind) {
      case DEVICE_KIND_TRAINER:
        kindLabel = "trainer";
        break;
      case DEVICE_KIND_HR:
        kindLabel = "heart rate";
        break;
      default:
        kindLabel = "device";
        break;
    }
    badge.textContent = kindLabel + (d.rssi !== 0 ? ` · ${d.rssi} dBm` : "");

    const meta = document.createElement("span");
    meta.className = "meta";

    const name = document.createElement("span");
    name.className = "name";
    // SimpleBLE has no friendly name, so `name` is the identifier there; skip
    // it when it duplicates the id to avoid showing the same string twice.
    if (d.name && d.name !== d.id) {
      name.textContent = d.name;
      meta.appendChild(name);
    }

    const idEl = document.createElement("span");
    idEl.className = "id";
    idEl.textContent = d.id;
    meta.appendChild(idEl);

    const status = document.createElement("span");
    status.className = `badge${d.connected ? " connected" : ""}`;
    status.textContent = d.connected ? "connected" : "available";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = d.connected ? "Active" : "Select";
    btn.disabled = d.connected || !connected;
    btn.addEventListener("click", () => {
      if (socket?.readyState === WebSocket.OPEN) {
        socket.send(encodeSelectDevice(d.kind, d.id));
      }
    });

    li.append(badge, meta, status, btn);
    deviceListEl.appendChild(li);
  }
}

scanBtnEl.addEventListener("click", () => {
  if (socket?.readyState === WebSocket.OPEN) socket.send(encodeScan());
});

// Wire values are SI; convert to the display units advertised in METRIC_UNITS.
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

function resetView(): void {
  metrics.clear();
  gridEl.innerHTML = "";
  sensorCount = 0;
  uptimeS = 0;
  sourceConnected = false;
  trainerState = null;
  devices = [];
  renderDevices();
  updateErgUi();
}

function connect(): void {
  const ws = new WebSocket(WS_URL);
  socket = ws;
  ws.binaryType = "arraybuffer";

  ws.onopen = () => {
    connected = true;
    updateStatus();
    updateErgUi();
    renderDevices();
  };

  ws.onmessage = (ev: MessageEvent) => {
    // The server only sends binary frames; ignore anything else.
    if (!(ev.data instanceof ArrayBuffer)) return;

    const msg = decodeFrame(ev.data);
    if (!msg) return;

    switch (msg.type) {
      case MSG_SENSOR_DATA:
        if (msg.samples.length > 0) {
          if (!sourceConnected) {
            sourceConnected = true;
            updateErgUi();
          }
          ingest(msg.samples);
          render();
        }
        break;

      case MSG_SENSOR_LIST:
        sensorCount = msg.sensors.length;
        updateStatus();
        break;

      case MSG_HEARTBEAT:
        if (msg.uptimeS !== null) {
          uptimeS = msg.uptimeS;
          updateStatus();
        }
        break;

      case MSG_TRAINER_STATE:
        trainerState = msg.trainerState;
        updateErgUi();
        break;

      case MSG_DEVICE_LIST:
        devices = msg.devices;
        renderDevices();
        break;

      case MSG_ERROR:
        if (msg.error) {
          if (msg.error.code === ERR_SENSOR_DISCONNECTED) {
            // A sleeping trainer is expected; the status line already shows
            // "waiting for sensors". Don't spam the console for it.
            if (sourceConnected) {
              sourceConnected = false;
              updateErgUi();
              updateStatus();
            }
            break;
          }
          console.error(`[caferide] server error ${msg.error.code}: ${msg.error.message}`);
          statusEl.textContent = `error: ${msg.error.message}`;
        }
        break;
    }
  };

  ws.onclose = () => {
    socket = null;
    connected = false;
    resetView();
    updateStatus();
    setTimeout(connect, RECONNECT_MS);
  };

  ws.onerror = () => ws.close();
}

updateStatus();
updateErgUi();
connect();
