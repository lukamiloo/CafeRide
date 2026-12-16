import { TelemetryClient } from "@caferide/core";
import type { AppState, AppStore } from "./store";

const WS_URL = `ws://${location.hostname || "localhost"}:9002`;

// Creates a TelemetryClient wired to the AppStore. The caller starts it after
// screens/subscriptions are set up.
export function createTelemetryClient(store: AppStore): TelemetryClient {
  return new TelemetryClient(WS_URL, {
    onStatus(wsConnected, srcConnected) {
      const patch: Partial<AppState> = {
        connected: wsConnected,
        sourceConnected: srcConnected,
      };
      if (!wsConnected) {
        patch.sensorCount = 0;
        patch.uptimeS = 0;
        patch.trainerState = null;
        patch.workoutState = null;
        patch.workoutLibrary = [];
      }
      store.update(patch);
    },
    onSamples(samples) {
      store.emitSamples(samples);
    },
    onSensorList(sensors) {
      store.update({ sensorCount: sensors.length });
    },
    onTrainerState(state) {
      store.update({ trainerState: state });
    },
    onDeviceList(devices) {
      store.update({ devices });
    },
    onWorkoutList(workouts) {
      store.update({ workoutLibrary: workouts });
    },
    onWorkoutState(state) {
      store.update({ workoutState: state });
    },
    onError(error) {
      store.emitError(error);
    },
    onHeartbeat(uptime) {
      store.update({ uptimeS: uptime });
    },
  });
}
