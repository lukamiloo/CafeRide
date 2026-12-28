// Pure resolution of what the pop-out HUD is currently doing: active/paused/
// finished workout vs riding/finished/idle Free Ride, whether the Cade live cam
// should pedal or be shown, and the idle/Free Ride progress line (ride elapsed
// vs neutral status). No DOM/WebSocket/Electron imports so the rules stay
// unit-tested.
import {
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_MODE_ERG,
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  type WorkoutState,
} from "@caferide/core";
import type { HudRideState } from "./hud-state";

export type HudRidePhase = "idle" | "riding" | "finished";

export type HudActivityPhase =
  | "idle"
  | "free-ride-riding"
  | "free-ride-finished"
  | "workout-running"
  | "workout-paused"
  | "workout-finished";

// Free Ride phase derived solely from the last `hud:ride-state` payload:
// null means closed/cleared (no Free Ride owns the HUD).
export function resolveHudRidePhase(ride: HudRideState | null): HudRidePhase {
  if (!ride) return "idle";
  return ride.status === "riding" ? "riding" : "finished";
}

// Workout state always wins over Free Ride (game-mode/classic sessions own the
// HUD while active or showing their completion card). Idle/finished Free Ride
// state never leaks into an idle phase if a stale payload lingers.
export function resolveHudActivityPhase(
  workoutState: WorkoutState | null,
  ride: HudRideState | null,
): HudActivityPhase {
  if (workoutState !== null) {
    if (workoutState.status === WORKOUT_STATUS_RUNNING) return "workout-running";
    if (workoutState.status === WORKOUT_STATUS_PAUSED) return "workout-paused";
    if (workoutState.status === WORKOUT_STATUS_FINISHED) return "workout-finished";
  }
  const ridePhase = resolveHudRidePhase(ride);
  if (ridePhase === "riding") return "free-ride-riding";
  if (ridePhase === "finished") return "free-ride-finished";
  return "idle";
}

// Cade only pedals while a ride/workout is actually running and the HUD is
// online. Paused/finished workouts, finished/closed Free Rides and offline
// sensors hold him still (frozen crank/wheels, no dust/wind streaks).
export function hudCadePedaling(phase: HudActivityPhase, online: boolean): boolean {
  if (!online) return false;
  return phase === "workout-running" || phase === "free-ride-riding";
}

// Classic / No-nonsense workouts have no map route of their own, so the
// dashboard pushes only a fallback biome trail id with a null grade
// (`setHudIncline(null, trailId)`). Free Ride and game-mode workouts always
// push a finite grade, and clearing the route sends `(null, null)`. That keeps
// classic-mode detection explicit, snapshot-replayable and independent of DOM
// guesses (the same payload survives running, paused and completion states).
export function isHudClassicWorkoutContext(
  inclinePct: number | null,
  trailId: string | null,
): boolean {
  return inclinePct === null && typeof trailId === "string" && trailId.length > 0;
}

export interface HudCadeVisibilityInput {
  // The rider's existing Settings → Ride → Cade live cam preference.
  cadeCam: boolean;
  // Latest hud:incline route context received by the HUD window.
  inclinePct: number | null;
  trailId: string | null;
}

// The Cade live cam card is shown for Free Ride, game-mode workouts and idle
// HUD states, subject to the rider preference. It is always hidden while a
// classic / No-nonsense workout owns the HUD and whenever the preference is off.
export function resolveHudCadeVisible(input: HudCadeVisibilityInput): boolean {
  if (!input.cadeCam) return false;
  return !isHudClassicWorkoutContext(input.inclinePct, input.trailId);
}

export interface HudProgressLineInput {
  phase: HudActivityPhase;
  ride: HudRideState | null;
  sourceConnected: boolean;
  trainerMode: number | null;
  trainerControlState: number | null;
  trainerTargetW: number | null;
}

export interface HudProgressLine {
  elapsedS: number;
  statusText: string;
  statusOn: boolean;
}

// Progress line shown for an active Free Ride and when the HUD is idle. The
// elapsed clock is the Free Ride's own elapsed time (never the backend uptime)
// and is 0:00 when no ride is active; idle never claims "free ride".
export function resolveHudProgressLine(input: HudProgressLineInput): HudProgressLine {
  const riding = input.phase === "free-ride-riding";
  const elapsedS = riding && input.ride ? Math.max(0, input.ride.elapsedS) : 0;

  if (!input.sourceConnected) {
    return { elapsedS, statusText: "no trainer", statusOn: false };
  }
  if (input.trainerMode === TRAINER_MODE_ERG) {
    if (input.trainerControlState === TRAINER_CONTROL_ACQUIRED) {
      return {
        elapsedS,
        statusText: `ERG ${input.trainerTargetW ?? 0} W`,
        statusOn: true,
      };
    }
    return { elapsedS, statusText: "ERG …", statusOn: false };
  }
  if (riding) {
    const trailName = input.ride?.trailName;
    return {
      elapsedS,
      statusText: trailName ? `free ride · ${trailName}` : "free ride",
      statusOn: false,
    };
  }
  // Idle / closed / finished: neutral status line, never "free ride".
  return { elapsedS, statusText: "ready", statusOn: false };
}
