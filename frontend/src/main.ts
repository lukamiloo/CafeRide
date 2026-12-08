// CafeRide frontend: WebSocket client + live stats renderer.
import {
  decodeFrame,
  METRIC_NAMES,
  METRIC_UNITS,
  type SensorSample,
} from "./protocol";

const WS_URL = `ws://${location.hostname || "localhost"}:9002`;
const RECONNECT_MS = 1500;
const HISTORY_LEN = 120; // ~12s at 10 Hz

interface MetricState {
  latest: SensorSample | null;
  history: number[];
}

const metrics = new Map<number, MetricState>();
const statusEl = document.getElementById("status") as HTMLSpanElement;
const gridEl = document.getElementById("metrics") as HTMLElement;

function setStateConnected(connected: boolean): void {
  statusEl.textContent = connected ? "connected" : "disconnected";
  statusEl.classList.toggle("connected", connected);
}

function ensureCard(metric: number): HTMLElement {
  let card = document.getElementById(`card-${metric}`);
  if (card) return card;

  card = document.createElement("div");
  card.className = "card";
  card.id = `card-${metric}`;
  card.innerHTML = `
    <div class="label">${METRIC_NAMES[metric] ?? `metric ${metric}`}</div>
    <div><span class="value" data-role="value">--</span> <span class="unit">${METRIC_UNITS[metric] ?? ""}</span></div>
    <canvas data-role="spark" width="200" height="48"></canvas>
  `;
  gridEl.appendChild(card);
  return card;
}

function drawSparkline(canvas: HTMLCanvasElement, history: number[]): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (history.length < 2) return;

  let min = Math.min(...history);
  let max = Math.max(...history);
  if (max - min < 1e-6) {
    min -= 0.5;
    max += 0.5;
  }

  ctx.beginPath();
  const step = w / (HISTORY_LEN - 1);
  history.forEach((v, i) => {
    const x = i * step;
    const y = h - ((v - min) / (max - min)) * (h - 4) - 2;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.strokeStyle = "#4fd1c5";
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function render(): void {
  for (const [metric, state] of metrics) {
    const card = ensureCard(metric);
    const valueEl = card.querySelector('[data-role="value"]');
    const spark = card.querySelector('[data-role="spark"]') as HTMLCanvasElement;

    if (state.latest) {
      valueEl.textContent = state.latest.value.toFixed(1);
    }
    drawSparkline(spark, state.history);
  }
}

function ingest(samples: SensorSample[]): void {
  for (const s of samples) {
    let state = metrics.get(s.metric);
    if (!state) {
      state = { latest: null, history: [] };
      metrics.set(s.metric, state);
    }
    state.latest = s;
    state.history.push(s.value);
    if (state.history.length > HISTORY_LEN) state.history.shift();
  }
}

function connect(): void {
  const ws = new WebSocket(WS_URL);
  ws.binaryType = "arraybuffer";

  ws.onopen = () => {
    setStateConnected(true);
  };

  ws.onmessage = (ev: MessageEvent) => {
    if (typeof ev.data !== "string") return;
    const msg = decodeFrame(ev.data);
    if (msg && msg.samples.length) {
      ingest(msg.samples);
      render();
    }
  };

  ws.onclose = () => {
    setStateConnected(false);
    metrics.clear();
    gridEl.innerHTML = "";
    setTimeout(connect, RECONNECT_MS);
  };

  ws.onerror = () => ws.close();
}

connect();