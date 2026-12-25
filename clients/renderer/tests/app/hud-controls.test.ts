import { describe, expect, it } from "vitest";
import {
  WORKOUT_PAUSE_NONE,
  WORKOUT_PAUSE_TRAINER,
  WORKOUT_PAUSE_USER,
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  type WorkoutState,
} from "@caferide/core";
import { hudPauseControl } from "../../src/app/hud-controls";

function state(patch: Partial<WorkoutState> = {}): WorkoutState {
  return {
    status: WORKOUT_STATUS_RUNNING,
    pauseReason: WORKOUT_PAUSE_NONE,
    workoutId: "w1",
    workoutName: "Tempo",
    stepIndex: 0,
    stepCount: 3,
    stepLabel: "Warm up",
    stepDurationS: 300,
    stepRemainingS: 200,
    targetPowerW: 140,
    targetMode: 0,
    targetGradeCentiPct: 0,
    targetCadenceRpm: 90,
    totalElapsedS: 100,
    workoutRemainingS: 900,
    ...patch,
  };
}

const online = { connected: true, sourceConnected: true };

describe("hudPauseControl", () => {
  it("shows Pause while a workout is running and online", () => {
    expect(hudPauseControl(state(), online)).toEqual({
      visible: true,
      label: "Pause",
      pressed: false,
      disabled: false,
      title: "Pause workout",
      action: "pause",
    });
  });

  it("shows Resume while user-paused and sends resume", () => {
    const control = hudPauseControl(
      state({ status: WORKOUT_STATUS_PAUSED, pauseReason: WORKOUT_PAUSE_USER }),
      online,
    );
    expect(control).toEqual({
      visible: true,
      label: "Resume",
      pressed: true,
      disabled: false,
      title: "Resume workout",
      action: "resume",
    });
  });

  it("waits for the trainer on trainer auto-pause instead of offering a dead Resume", () => {
    const control = hudPauseControl(
      state({ status: WORKOUT_STATUS_PAUSED, pauseReason: WORKOUT_PAUSE_TRAINER }),
      online,
    );
    expect(control.visible).toBe(true);
    expect(control.label).toBe("Waiting for trainer");
    expect(control.pressed).toBe(true);
    expect(control.disabled).toBe(true);
    expect(control.action).toBeNull();
    expect(control.title.toLowerCase()).toContain("trainer");
  });

  it("hides and disables for finished, idle, and missing workout states", () => {
    for (const workoutState of [
      null,
      state({ status: WORKOUT_STATUS_FINISHED }),
      state({ status: WORKOUT_STATUS_IDLE }),
    ]) {
      const control = hudPauseControl(workoutState, online);
      expect(control.visible).toBe(false);
      expect(control.disabled).toBe(true);
      expect(control.action).toBeNull();
      expect(control.pressed).toBe(false);
    }
  });

  it("disables while the server or trainer source is offline", () => {
    const wsDown = hudPauseControl(state(), {
      connected: false,
      sourceConnected: false,
    });
    expect(wsDown.visible).toBe(true);
    expect(wsDown.disabled).toBe(true);
    expect(wsDown.action).toBeNull();
    expect(wsDown.title).toContain("server");

    const trainerDown = hudPauseControl(
      state({ status: WORKOUT_STATUS_PAUSED, pauseReason: WORKOUT_PAUSE_USER }),
      { connected: true, sourceConnected: false },
    );
    expect(trainerDown.visible).toBe(true);
    expect(trainerDown.label).toBe("Resume");
    expect(trainerDown.pressed).toBe(true);
    expect(trainerDown.disabled).toBe(true);
    expect(trainerDown.action).toBeNull();
    expect(trainerDown.title).toContain("trainer");
  });

  it("disables while a pause/resume command is in flight", () => {
    const pending = hudPauseControl(state(), { ...online, pending: true });
    expect(pending.visible).toBe(true);
    expect(pending.label).toBe("Pause");
    expect(pending.disabled).toBe(true);
    expect(pending.action).toBeNull();
    expect(pending.title).toBe("Pausing…");

    const pendingResume = hudPauseControl(
      state({ status: WORKOUT_STATUS_PAUSED, pauseReason: WORKOUT_PAUSE_USER }),
      { ...online, pending: true },
    );
    expect(pendingResume.label).toBe("Resume");
    expect(pendingResume.disabled).toBe(true);
    expect(pendingResume.title).toBe("Resuming…");
  });
});
