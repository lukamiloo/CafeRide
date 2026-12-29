import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/window-titlebar.css";
import "./styles/backend-status.css";
import "./styles/home.css";
import "./styles/ride.css";
import "./styles/workouts.css";
import "./styles/settings.css";
import "./styles/bike-locker.css";
import "./styles/friends.css";
import "./styles/trail-picker.css";

import {
  TelemetryClient,
  WORKOUT_PAUSE_TRAINER,
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  type ServerError,
} from "@caferide/core";
import { Router, type ScreenName } from "./app/router";
import { RideLeaveController } from "./app/ride-leave";
import { AppStore } from "./app/store";
import { startProfileSync } from "./app/profile-client";
import { syncPreferencesToMain } from "./app/preferences";
import { localStravaBridge } from "./app/strava-bridge";
import { mountWindowTitlebar } from "./app/window-chrome";
import { mountBackendStatus } from "./app/backend-status";
import { createTelemetryClient } from "./app/telemetry";
import {
  summarizeWorkoutForLaunch,
  type ActiveWorkoutLaunch,
} from "./app/workout-launch";
import { Modal } from "./components/modal";
import { BikeLockerScreen } from "./screens/bike-locker";
import { FriendsScreen } from "./screens/friends";
import { HomeScreen } from "./screens/home";
import { RideScreen } from "./screens/ride";
import { StravaUploadPrompt } from "./screens/ride/strava-upload-prompt";
import { WorkoutLaunchDialog } from "./screens/ride/workout-launch-dialog";
import { SettingsScreen } from "./screens/settings";
import { WorkoutsScreen } from "./screens/workouts";

const root = document.getElementById("app") as HTMLElement;
const windowTitlebar = mountWindowTitlebar(window.caferide);
const backendStatus = mountBackendStatus(window.caferide?.backend, document.body);
// Mirror rider profile + appearance between localStorage preferences and main
// (owner-scoped SQLite + cloud sync); hydrates Settings/Home/HUD/game live.
startProfileSync();
// Forward stored shell-relevant preferences (e.g. display-sleep prevention) to
// the main process on startup/reload before any ride or HUD window opens.
syncPreferencesToMain();
const store = new AppStore();
// Post-ride Strava prompt: only opens when main projects an active Strava
// connection, and only after activities:record succeeds (never on discard).
const stravaPrompt = new StravaUploadPrompt(localStravaBridge());
let client: TelemetryClient;
let router: Router;
let rideScreen: RideScreen;
let workoutsScreen: WorkoutsScreen;

// ---- Modals -----------------------------------------------------------------
const endWorkoutModal = new Modal({
  overlay: "end-workout-modal",
  title: "end-workout-title",
  body: "end-workout-body",
});
const sensorModal = new Modal({
  overlay: "sensor-modal",
  title: "sensor-modal-title",
  note: "sensor-modal-status",
});
const workoutLaunchDialog = new WorkoutLaunchDialog();
const SENSOR_MODAL_NOTE = "Your workout will resume automatically once the sensor is back.";
const SENSOR_SCANNING_NOTE = "Scanning for sensors… keep your trainer awake.";

// ---- Leaving a ride (workout or Free Ride) -----------------------------------
function hasActiveWorkout(): boolean {
  const ws = store.state.workoutState;
  return ws !== null && ws.status !== WORKOUT_STATUS_IDLE;
}

let rideLeave: RideLeaveController;
// Assigned below once rideScreen/router exist; beforeNavigate is only invoked
// from user navigation after startup, so the late binding is safe.
function beforeNavigate(target: ScreenName, freeRide: boolean): boolean {
  if (!rideLeave.beforeNavigate(target, freeRide)) return false;
  if (target === "ride" && freeRide) {
    // Free Ride always presents the free-ride view (ERG controls + metrics),
    // never a workout panel.
    store.update({ workoutState: null });
  }
  return true;
}

// ---- Sensor-disconnected popup (during an active workout) -------------------
let sensorPopupDismissed = false;

function updateSensorPopup(): void {
  const state = store.state;
  const ws = state.workoutState;
  const inProgress =
    ws !== null && (ws.status === WORKOUT_STATUS_RUNNING || ws.status === WORKOUT_STATUS_PAUSED);
  const trainerPaused =
    ws !== null && ws.status === WORKOUT_STATUS_PAUSED && ws.pauseReason === WORKOUT_PAUSE_TRAINER;
  const disconnected = inProgress && (!state.sourceConnected || trainerPaused);

  if (!disconnected) {
    sensorPopupDismissed = false;
    if (sensorModal.isOpen) sensorModal.close();
    return;
  }
  if (sensorPopupDismissed) {
    if (sensorModal.isOpen) sensorModal.close();
    return;
  }
  if (!sensorModal.isOpen) {
    sensorModal.open({
      title: "Sensor disconnected",
      body: "Your sensor disconnected, so the workout has been paused. Reconnect your trainer to continue.",
      note: SENSOR_MODAL_NOTE,
      buttons: [
        { id: "sensor-dismiss", label: "Dismiss", onClick: dismissSensorPopup },
        { id: "sensor-scan", label: "Scan", variant: "primary", onClick: scanForSensors },
      ],
      onDismiss: dismissSensorPopup,
    });
  }
}

function dismissSensorPopup(): void {
  sensorPopupDismissed = true;
  sensorModal.close();
}

function scanForSensors(): void {
  client.sendScan();
  sensorModal.setNote(SENSOR_SCANNING_NOTE);
}

// ---- Starting a workout from the library --------------------------------------
// Ask No-nonsense vs Game mode (and the map for game mode) before starting the
// backend workout, then hand the launch choice to RideScreen for stage layout.
function requestWorkoutStart(id: string): void {
  const workout = store.state.workoutLibrary.find((w) => w.id === id);
  if (!workout) {
    // Entry vanished between render and click: fall back to the direct start
    // path so the server reports the real error.
    rideScreen.setWorkoutLaunch(null);
    rideScreen.clearError();
    client.startWorkout(id);
    router.request("ride");
    return;
  }
  workoutLaunchDialog.open(summarizeWorkoutForLaunch(workout), {
    onStart: (choice) => {
      const launch: ActiveWorkoutLaunch = { workoutId: id, ...choice };
      rideScreen.setWorkoutLaunch(launch);
      rideScreen.clearError();
      client.startWorkout(id);
      router.request("ride");
    },
    onCancel: () => {
      // Cancelled: nothing starts; any active workout keeps running untouched.
    },
  });
}

// ---- Wire everything together -------------------------------------------------
client = createTelemetryClient(store);

const homeScreen = new HomeScreen(store);
rideScreen = new RideScreen(store, client, {
  onHome: () => router.request("home"),
  onRequestTrailPicker: () => {
    rideLeave.requestTrailPicker();
  },
  onRideSaved: (activity) => {
    void stravaPrompt.onRideSaved(activity);
  },
});
rideLeave = new RideLeaveController(endWorkoutModal, {
  currentScreen: () => router.current,
  hasActiveWorkout,
  isWorkoutFinished: () => store.state.workoutState?.status === WORKOUT_STATUS_FINISHED,
  hasSavableFreeRide: () => rideScreen.hasSavableFreeRide(),
  isPickerOpen: () => rideScreen.isTrailPickerOpen(),
  saveActiveWorkoutRide: () => rideScreen.saveActiveWorkoutRide(),
  saveActiveFreeRide: () => rideScreen.saveActiveFreeRide(),
  discardActiveRide: () => rideScreen.discardActiveRide(),
  stopWorkoutForLeave: () => {
    // End the workout and clear local state optimistically so the destination
    // screen never flashes the old workout panel while the server's Idle state
    // is in flight.
    client.stopWorkout();
    store.update({ workoutState: null });
  },
  clearRideError: () => rideScreen.clearError(),
  navigate: (target) => router.show(target),
  openTrailPicker: () => rideScreen.openTrailPicker(),
});
const settingsScreen = new SettingsScreen(store, {
  onScan: () => client.sendScan(),
  onSelectDevice: (kind, id) => client.sendSelectDevice(kind, id),
});
workoutsScreen = new WorkoutsScreen(store, {
  onSave: (workout) => client.saveWorkout(workout),
  onDelete: (id) => client.deleteWorkout(id),
  onStart: (id) => requestWorkoutStart(id),
});
const bikeLockerScreen = new BikeLockerScreen();
const friendsScreen = new FriendsScreen();

root.append(
  homeScreen.el,
  rideScreen.el,
  workoutsScreen.el,
  settingsScreen.el,
  bikeLockerScreen.el,
  friendsScreen.el,
);

router = new Router(
  {
    home: homeScreen,
    ride: rideScreen,
    workouts: workoutsScreen,
    settings: settingsScreen,
    "bike-locker": bikeLockerScreen,
    friends: friendsScreen,
  },
  beforeNavigate,
);

const mainDisposers: Array<() => void> = [];
mainDisposers.push(
  () => windowTitlebar?.dispose(),
  () => backendStatus.dispose(),
  store.watch(["workoutState", "sourceConnected"], (state, prev) => {
    if (state.workoutState !== prev.workoutState) rideScreen.clearError();
    updateSensorPopup();
  }),
  store.onError((error: ServerError) => {
    console.error(`[caferide] server error ${error.code}: ${error.message}`);
    if (router.current === "workouts") {
      workoutsScreen.showError(error.message);
    } else if (router.current === "ride") {
      rideScreen.setError(error.message);
    }
  }),
);
updateSensorPopup();

const onKeydown = (ev: KeyboardEvent): void => {
  if (ev.key !== "Escape") return;
  if (stravaPrompt.handleEscape()) return;
  if (workoutLaunchDialog.isOpen) {
    // The dialog itself handles Escape first; this is the safety net if the
    // event reaches document (e.g. focus left the dialog).
    workoutLaunchDialog.cancel();
  } else if (endWorkoutModal.isOpen) {
    rideLeave.cancel();
  } else if (sensorModal.isOpen) {
    dismissSensorPopup();
  } else {
    // Escape leaves fullscreen when no modal consumed it.
    window.caferide?.exitFullscreen();
  }
};
document.addEventListener("keydown", onKeydown);
mainDisposers.push(() => document.removeEventListener("keydown", onKeydown));

let appDisposed = false;

export function disposeApp(): void {
  if (appDisposed) return;
  appDisposed = true;
  window.removeEventListener("beforeunload", disposeApp);
  for (const dispose of mainDisposers) dispose();
  mainDisposers.length = 0;
  stravaPrompt.dispose();
  workoutLaunchDialog.dispose();
  client.stop();
  router.dispose();
  store.dispose();
}

window.addEventListener("beforeunload", disposeApp);

client.start();
