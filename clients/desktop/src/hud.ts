// CafeRide HUD — compact always-on-top overlay. Read-only: it shows metrics and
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
  type TrainerState,
} from "@caferide/core";

const WS_URL = `ws://${location.hostname || "localhost"}:9002`;

function el(id: string): HTMLElement {
  return document.getElementById(id) as HTMLElement;
}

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

let sourceConnected = false;
let uptimeS = 0;
let trainerState: TrainerState | null = null;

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

function formatElapsed(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  const mm = String(m).padStart(2, "0");
  const ss = String(s).padStart(2, "0");
  return h > 0 ? `${h}:${mm}:${ss}` : `${m}:${ss}`;
}

function render(): void {
  statusDotEl.classList.toggle("on", sourceConnected);
  elapsedEl.textContent = formatElapsed(uptimeS);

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

const client = new TelemetryClient(WS_URL, {
  onStatus(_wsConnected, srcConnected) {
    sourceConnected = srcConnected;
    render();
  },
  onSamples(samples) {
    for (const s of samples) {
      const valueEl = valueEls[s.metric];
      if (valueEl) valueEl.textContent = displayValue(s.metric, s.value).toFixed(1);
    }
  },
  onTrainerState(state) {
    trainerState = state;
    render();
  },
  onHeartbeat(uptime) {
    uptimeS = uptime;
    render();
  },
});

render();
client.start();
