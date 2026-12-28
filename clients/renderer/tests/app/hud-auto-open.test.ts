// @vitest-environment jsdom
// Auto-open HUD preference: pure session state machine plus HudLauncher wiring
// for Free Ride/workout start, user-hide suppression and next-session reset.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  WORKOUT_STEP_MODE_ERG,
  type WorkoutState,
} from "@caferide/core";
import {
  INITIAL_HUD_AUTO_OPEN_STATE,
  markHudAutoOpenUserHidden,
  resolveHudAutoOpen,
  resolveHudAutoOpenSessionKey,
} from "../../src/app/hud-auto-open";
import { PREFERENCES_STORAGE_KEY } from "../../src/app/preferences";
import { AppStore } from "../../src/app/store";
import { HudLauncher } from "../../src/screens/ride/hud-launcher";

function workout(patch: Partial<WorkoutState> = {}): WorkoutState {
  return {
    status: WORKOUT_STATUS_RUNNING,
    pauseReason: 0,
    workoutId: "w1",
    workoutName: "Tempo",
    stepIndex: 0,
    stepCount: 2,
    stepLabel: "Steady",
    stepDurationS: 120,
    stepRemainingS: 60,
    targetPowerW: 150,
    targetMode: WORKOUT_STEP_MODE_ERG,
    targetGradeCentiPct: 0,
    targetCadenceRpm: 85,
    totalElapsedS: 60,
    workoutRemainingS: 180,
    ...patch,
  };
}

const launchers: HudLauncher[] = [];

afterEach(() => {
  while (launchers.length > 0) launchers.pop()?.dispose();
  document.body.innerHTML = "";
  delete (window as unknown as { caferide?: unknown }).caferide;
  window.localStorage.clear();
  vi.restoreAllMocks();
});

function mountLauncher(options: { autoOpen?: boolean; screenVisible?: boolean } = {}) {
  const showHud = vi.fn();
  const hideHud = vi.fn();
  const setHudRideState = vi.fn();
  const setHudIncline = vi.fn();
  (window as unknown as { caferide: unknown }).caferide = {
    showHud,
    hideHud,
    setHudRideState,
    setHudIncline,
  };
  window.localStorage.setItem(
    PREFERENCES_STORAGE_KEY,
    JSON.stringify({ hudAutoOpen: options.autoOpen ?? true }),
  );
  const store = new AppStore();
  const bar = document.createElement("div");
  const slot = document.createElement("div");
  document.body.append(bar, slot);
  const launcher = new HudLauncher(store, bar, slot, {
    hudAutoOpen: options.autoOpen ?? true,
  });
  launchers.push(launcher);
  if (options.screenVisible ?? true) launcher.setScreenVisible(true);
  return { launcher, store, showHud, hideHud, setHudRideState, setHudIncline };
}

describe("resolveHudAutoOpenSessionKey", () => {
  it("tracks running/paused workouts over Free Ride and resets on idle/finished", () => {
    expect(resolveHudAutoOpenSessionKey(null, false)).toBeNull();
    expect(resolveHudAutoOpenSessionKey(null, true)).toBe("freeride");
    expect(resolveHudAutoOpenSessionKey(workout({ workoutId: "a" }), false)).toBe(
      "workout:a",
    );
    expect(
      resolveHudAutoOpenSessionKey(workout({ status: WORKOUT_STATUS_PAUSED }), true),
    ).toBe("workout:w1");
    expect(
      resolveHudAutoOpenSessionKey(workout({ status: WORKOUT_STATUS_FINISHED }), false),
    ).toBeNull();
    expect(
      resolveHudAutoOpenSessionKey(workout({ status: WORKOUT_STATUS_IDLE }), false),
    ).toBeNull();
    expect(
      resolveHudAutoOpenSessionKey(workout({ status: WORKOUT_STATUS_FINISHED }), true),
    ).toBe("freeride");
  });
});

describe("resolveHudAutoOpen state machine", () => {
  it("opens once per session when preference is on and not already visible", () => {
    const first = resolveHudAutoOpen(INITIAL_HUD_AUTO_OPEN_STATE, {
      sessionKey: "freeride",
      preference: true,
      visible: false,
      allowOpen: true,
    });
    expect(first.open).toBe(true);
    expect(first.state).toEqual({
      sessionKey: "freeride",
      handled: true,
      suppressed: false,
    });

    const second = resolveHudAutoOpen(first.state, {
      sessionKey: "freeride",
      preference: true,
      visible: false,
      allowOpen: true,
    });
    expect(second.open).toBe(false);
    expect(second.state).toBe(first.state);
  });

  it("does not open when preference is off, HUD is already visible or screen is hidden", () => {
    const off = resolveHudAutoOpen(INITIAL_HUD_AUTO_OPEN_STATE, {
      sessionKey: "freeride",
      preference: false,
      visible: false,
      allowOpen: true,
    });
    expect(off.open).toBe(false);
    expect(off.state.handled).toBe(true);
    // Toggling the preference on mid-session does not unexpectedly pop open.
    expect(
      resolveHudAutoOpen(off.state, {
        sessionKey: "freeride",
        preference: true,
        visible: false,
        allowOpen: true,
      }).open,
    ).toBe(false);

    const visible = resolveHudAutoOpen(INITIAL_HUD_AUTO_OPEN_STATE, {
      sessionKey: "workout:w1",
      preference: true,
      visible: true,
      allowOpen: true,
    });
    expect(visible.open).toBe(false);
    expect(visible.state.handled).toBe(true);

    const hidden = resolveHudAutoOpen(INITIAL_HUD_AUTO_OPEN_STATE, {
      sessionKey: "workout:w1",
      preference: true,
      visible: false,
      allowOpen: false,
    });
    expect(hidden.open).toBe(false);
    expect(hidden.state.handled).toBe(false);
    expect(
      resolveHudAutoOpen(hidden.state, {
        sessionKey: "workout:w1",
        preference: true,
        visible: false,
        allowOpen: true,
      }),
    ).toEqual({
      state: { sessionKey: "workout:w1", handled: true, suppressed: false },
      open: true,
    });
  });

  it("suppresses reopen after a manual hide and resets on idle/new session", () => {
    const opened = resolveHudAutoOpen(INITIAL_HUD_AUTO_OPEN_STATE, {
      sessionKey: "freeride",
      preference: true,
      visible: false,
      allowOpen: true,
    });
    const hidden = markHudAutoOpenUserHidden(opened.state, "freeride");
    expect(hidden).toEqual({ sessionKey: "freeride", handled: true, suppressed: true });
    expect(
      resolveHudAutoOpen(hidden, {
        sessionKey: "freeride",
        preference: true,
        visible: false,
        allowOpen: true,
      }),
    ).toEqual({ state: hidden, open: false });

    const reset = resolveHudAutoOpen(hidden, {
      sessionKey: null,
      preference: true,
      visible: false,
      allowOpen: true,
    });
    expect(reset.open).toBe(false);
    expect(reset.state).toEqual(INITIAL_HUD_AUTO_OPEN_STATE);

    const next = resolveHudAutoOpen(reset.state, {
      sessionKey: "workout:w2",
      preference: true,
      visible: false,
      allowOpen: true,
    });
    expect(next.open).toBe(true);
  });

  it("manual visible state clears suppression and marks the session handled", () => {
    const hidden = markHudAutoOpenUserHidden(
      { sessionKey: "freeride", handled: false, suppressed: false },
      "freeride",
    );
    const shown = resolveHudAutoOpen(hidden, {
      sessionKey: "freeride",
      preference: true,
      visible: true,
      allowOpen: true,
    });
    expect(shown.open).toBe(false);
    expect(shown.state).toEqual({ sessionKey: "freeride", handled: true, suppressed: false });
  });
});

describe("HudLauncher auto-open", () => {
  it("auto-opens once for a Free Ride, respects manual hide, and reopens on the next ride", () => {
    const { launcher, showHud, hideHud } = mountLauncher();
    launcher.markFreeRideRideState(true, true);
    expect(showHud).toHaveBeenCalledTimes(1);
    expect(JSON.parse(showHud.mock.calls[0]?.[0] as string).hudAutoOpen).toBe(true);
    // Repeated state ticks in the same ride never duplicate the pop-out.
    launcher.markFreeRideRideState(true, true);
    launcher.syncLifecycle();
    expect(showHud).toHaveBeenCalledTimes(1);

    // Manual hide suppresses auto-open for the rest of this ride.
    launcher.show(false);
    expect(hideHud).toHaveBeenCalledTimes(1);
    launcher.markFreeRideRideState(true, true);
    launcher.syncLifecycle();
    expect(showHud).toHaveBeenCalledTimes(1);

    // Finishing resets the session; a fresh ride auto-opens again.
    launcher.markFreeRideRideState(false, false);
    launcher.markFreeRideRideState(true, true);
    expect(showHud).toHaveBeenCalledTimes(2);
  });

  it("auto-opens for a new workout session, ignores pause transitions, and suppresses after hide", () => {
    const { launcher, store, showHud } = mountLauncher();
    store.update({ workoutState: workout() });
    launcher.syncLifecycle();
    expect(showHud).toHaveBeenCalledTimes(1);

    store.update({ workoutState: workout({ status: WORKOUT_STATUS_PAUSED }) });
    launcher.syncLifecycle();
    expect(showHud).toHaveBeenCalledTimes(1);

    launcher.show(false);
    store.update({ workoutState: workout({ status: WORKOUT_STATUS_RUNNING }) });
    launcher.syncLifecycle();
    expect(showHud).toHaveBeenCalledTimes(1);

    // Finishing resets; starting a different workout auto-opens again.
    store.update({ workoutState: workout({ status: WORKOUT_STATUS_FINISHED }) });
    launcher.syncLifecycle();
    store.update({ workoutState: workout({ workoutId: "w2" }) });
    launcher.syncLifecycle();
    expect(showHud).toHaveBeenCalledTimes(2);
  });

  it("does nothing when the preference is off, and waits for the ride screen to be visible", () => {
    const off = mountLauncher({ autoOpen: false });
    off.launcher.markFreeRideRideState(true, true);
    expect(off.showHud).not.toHaveBeenCalled();
    // Manual open still works with auto-open off.
    off.launcher.show(true);
    expect(off.showHud).toHaveBeenCalledTimes(1);

    const hiddenScreen = mountLauncher({ screenVisible: false });
    hiddenScreen.launcher.markFreeRideRideState(true, true);
    expect(hiddenScreen.showHud).not.toHaveBeenCalled();
    hiddenScreen.launcher.setScreenVisible(true);
    expect(hiddenScreen.showHud).toHaveBeenCalledTimes(1);
  });

  it("manual open during an active session prevents a duplicate auto-open", () => {
    const { launcher, showHud } = mountLauncher();
    launcher.show(true);
    launcher.markFreeRideRideState(true, true);
    launcher.syncLifecycle();
    expect(showHud).toHaveBeenCalledTimes(1);
  });
});
