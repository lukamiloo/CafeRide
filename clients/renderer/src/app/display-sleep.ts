// Pure resolution of whether a ride/workout is currently active for
// display-sleep prevention (Electron main-process `powerSaveBlocker`). Kept
// dependency-free so the rules are unit-tested apart from RideScreen/bridge.
import {
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  type WorkoutState,
} from "@caferide/core";

export interface RideActivityForDisplaySleep {
  workoutState: WorkoutState | null;
  freeRideRiding: boolean;
}

// Active = a Free Ride is actually riding (not picker/finished/idle) OR a live
// workout is running/paused (a brief pause, including trainer auto-pause, is
// still an active session). Finished workouts/Free Rides and idle are
// inactive so the main process releases the blocker immediately.
export function isRideActiveForDisplaySleep(input: RideActivityForDisplaySleep): boolean {
  const status = input.workoutState?.status;
  if (status === WORKOUT_STATUS_RUNNING || status === WORKOUT_STATUS_PAUSED) {
    return true;
  }
  if (status === WORKOUT_STATUS_FINISHED) return false;
  return input.freeRideRiding;
}
