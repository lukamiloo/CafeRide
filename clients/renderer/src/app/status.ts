import type { AppState } from "./store";

// The connection summary shown on Home and Ride.
export function connectionStatusText(state: AppState): string {
  if (!state.connected) return "disconnected";
  return [
    "connected",
    !state.sourceConnected ? "waiting for sensors" : "",
    state.sensorCount > 0 ? `${state.sensorCount} sensors` : "",
    state.uptimeS > 0 ? `${state.uptimeS}s` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}
