// Pure state machine for the "Auto-open HUD when a ride/workout starts"
// preference. Keeps the rules testable without DOM/store/Electron imports:
// auto-open at most once per ride/workout session, never reopen during the
// same session after the rider hides the HUD manually, and reset on idle/
// finish so the next ride/workout can auto-open again.
import {
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  type WorkoutState,
} from "@caferide/core";

export interface HudAutoOpenState {
  // Identity of the active ride/workout session being tracked; null when idle.
  sessionKey: string | null;
  // Whether the one automatic-open opportunity for this session was consumed
  // (either opened automatically, already visible, or disabled).
  handled: boolean;
  // The rider manually hid the HUD during this session; do not reopen until a
  // new session starts.
  suppressed: boolean;
}

export const INITIAL_HUD_AUTO_OPEN_STATE: HudAutoOpenState = {
  sessionKey: null,
  handled: false,
  suppressed: false,
};

export interface HudAutoOpenInput {
  sessionKey: string | null;
  preference: boolean;
  // Whether the pop-out HUD is currently open (manually or automatically).
  visible: boolean;
  // Whether auto-open is allowed right now (the Ride screen is visible).
  allowOpen: boolean;
}

export interface HudAutoOpenDecision {
  state: HudAutoOpenState;
  open: boolean;
}

// A workout (running or paused) wins over Free Ride, matching the HUD's
// activity resolution. Finished workouts/rides are inactive so the next
// session resets and can auto-open again.
export function resolveHudAutoOpenSessionKey(
  workoutState: Pick<WorkoutState, "status" | "workoutId"> | null,
  freeRideRiding: boolean,
): string | null {
  if (
    workoutState &&
    (workoutState.status === WORKOUT_STATUS_RUNNING ||
      workoutState.status === WORKOUT_STATUS_PAUSED)
  ) {
    return `workout:${workoutState.workoutId ?? ""}`;
  }
  if (freeRideRiding) return "freeride";
  return null;
}

export function resolveHudAutoOpen(
  state: HudAutoOpenState,
  input: HudAutoOpenInput,
): HudAutoOpenDecision {
  if (input.sessionKey === null) {
    return {
      state: INITIAL_HUD_AUTO_OPEN_STATE,
      open: false,
    };
  }

  const visible = input.visible;
  if (state.sessionKey !== input.sessionKey) {
    if (visible) {
      return {
        state: {
          sessionKey: input.sessionKey,
          handled: true,
          suppressed: false,
        },
        open: false,
      };
    }
    if (!input.preference) {
      // Preference was off when the session started; toggling it on mid-ride
      // does not pop the HUD out unexpectedly.
      return {
        state: { sessionKey: input.sessionKey, handled: true, suppressed: false },
        open: false,
      };
    }
    if (!input.allowOpen) {
      // Ride screen not visible yet: wait until it is shown (e.g. navigation
      // arrives just after the workout state), without consuming the chance.
      return {
        state: { sessionKey: input.sessionKey, handled: false, suppressed: false },
        open: false,
      };
    }
    return {
      state: { sessionKey: input.sessionKey, handled: true, suppressed: false },
      open: true,
    };
  }

  if (visible) {
    return {
      state: { ...state, handled: true, suppressed: false },
      open: false,
    };
  }

  if (input.preference && input.allowOpen && !state.handled && !state.suppressed) {
    return {
      state: { ...state, handled: true },
      open: true,
    };
  }

  return { state, open: false };
}

// Records a manual user hide for the current session so auto-open will not
// reopen the HUD until a new ride/workout begins.
export function markHudAutoOpenUserHidden(
  state: HudAutoOpenState,
  sessionKey: string | null,
): HudAutoOpenState {
  if (sessionKey === null) return state;
  return { sessionKey, handled: true, suppressed: true };
}
