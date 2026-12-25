// Pure state mapping for the pop-out HUD's pause/resume control. Kept free of
// DOM/store dependencies so the HUD view stays thin and the rules are unit-tested.
import {
  WORKOUT_PAUSE_TRAINER,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  type WorkoutState,
} from "@caferide/core";

export type HudPauseAction = "pause" | "resume";

export interface HudConnectionState {
  connected: boolean;
  sourceConnected: boolean;
  // True while a pause/resume command has been sent and the next workout state
  // broadcast has not arrived yet.
  pending?: boolean;
}

export interface HudPauseControl {
  visible: boolean;
  label: "Pause" | "Resume" | "Waiting for trainer";
  pressed: boolean;
  disabled: boolean;
  title: string;
  action: HudPauseAction | null;
}

const HIDDEN: HudPauseControl = {
  visible: false,
  label: "Pause",
  pressed: false,
  disabled: true,
  title: "",
  action: null,
};

export function hudPauseControl(
  workoutState: WorkoutState | null,
  connection: HudConnectionState,
): HudPauseControl {
  if (!workoutState) return HIDDEN;
  const status = workoutState.status;
  if (status !== WORKOUT_STATUS_RUNNING && status !== WORKOUT_STATUS_PAUSED) {
    return HIDDEN;
  }

  const paused = status === WORKOUT_STATUS_PAUSED;
  const label = paused ? "Resume" : "Pause";

  // The backend auto-pauses when the trainer goes away and resumes on its own
  // once the trainer is back; a manual Resume here would be a no-op at best.
  if (paused && workoutState.pauseReason === WORKOUT_PAUSE_TRAINER) {
    return {
      visible: true,
      label: "Waiting for trainer",
      pressed: true,
      disabled: true,
      title: "Trainer disconnected — the workout resumes automatically when it reconnects",
      action: null,
    };
  }

  if (!connection.connected) {
    return {
      visible: true,
      label,
      pressed: paused,
      disabled: true,
      title: "Reconnecting to the server…",
      action: null,
    };
  }
  if (!connection.sourceConnected) {
    return {
      visible: true,
      label,
      pressed: paused,
      disabled: true,
      title: "Waiting for trainer connection…",
      action: null,
    };
  }
  if (connection.pending) {
    return {
      visible: true,
      label,
      pressed: paused,
      disabled: true,
      title: paused ? "Resuming…" : "Pausing…",
      action: null,
    };
  }

  return {
    visible: true,
    label,
    pressed: paused,
    disabled: false,
    title: paused ? "Resume workout" : "Pause workout",
    action: paused ? "resume" : "pause",
  };
}
