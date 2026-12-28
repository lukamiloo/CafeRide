import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_CONTROL_AVAILABLE,
  TRAINER_CONTROL_UNAVAILABLE,
  TRAINER_MODE_ERG,
  TRAINER_MODE_OFF,
  TRAINER_MODE_SIM,
  type TelemetryClient,
  type TrainerState,
} from "@caferide/core";
import {
  TrainerClient,
  clampTrainerDifficultyPct,
  quantizeSimGradeCentiPct,
  scaleSimGradePct,
} from "../../src/app/trainer-client";

function makeTelemetry() {
  const sendSetTargetPower = vi.fn((_mode: number, _watts: number) => {});
  const sendSetTrainerSimGrade = vi.fn((_centiPct: number) => {});
  const client = {
    sendSetTargetPower,
    sendSetTrainerSimGrade,
  } as unknown as TelemetryClient;
  return { client, sendSetTargetPower, sendSetTrainerSimGrade };
}

function trainerState(overrides: Partial<TrainerState> = {}): TrainerState {
  return {
    mode: TRAINER_MODE_OFF,
    targetW: 0,
    controlState: TRAINER_CONTROL_ACQUIRED,
    simGradeCentiPct: 0,
    ...overrides,
  };
}

function simCalls(fn: ReturnType<typeof vi.fn>): number[] {
  return fn.mock.calls.map((call) => call[0] as number);
}

function simState(centiPct: number): TrainerState {
  return trainerState({ mode: TRAINER_MODE_SIM, simGradeCentiPct: centiPct });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(0));
  // TrainerClient uses window.setTimeout/clearTimeout so tests and the browser
  // share the same timer path; route them to the fake-timer globals.
  vi.stubGlobal("window", {
    setTimeout: (fn: () => void, ms?: number) =>
      globalThis.setTimeout(fn, ms) as unknown as number,
    clearTimeout: (id: number) => globalThis.clearTimeout(id),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("grade quantization", () => {
  it("rounds percent grades to integer centi-percent and clamps at ±20 %", () => {
    expect(quantizeSimGradeCentiPct(3.9)).toBe(390);
    expect(quantizeSimGradeCentiPct(-2.5)).toBe(-250);
    expect(quantizeSimGradeCentiPct(0)).toBe(0);
    expect(quantizeSimGradeCentiPct(1.004)).toBe(100);
    expect(quantizeSimGradeCentiPct(1.006)).toBe(101);
    expect(quantizeSimGradeCentiPct(20)).toBe(2000);
    expect(quantizeSimGradeCentiPct(25.7)).toBe(2000);
    expect(quantizeSimGradeCentiPct(-20)).toBe(-2000);
    expect(quantizeSimGradeCentiPct(-99)).toBe(-2000);
    expect(quantizeSimGradeCentiPct(Number.NaN)).toBe(0);
    expect(quantizeSimGradeCentiPct(Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe("trainer difficulty grade scaling", () => {
  it("clamps and rounds difficulty percentages to 50..150 with default 100", () => {
    expect(clampTrainerDifficultyPct(50)).toBe(50);
    expect(clampTrainerDifficultyPct(100)).toBe(100);
    expect(clampTrainerDifficultyPct(150)).toBe(150);
    expect(clampTrainerDifficultyPct(124.6)).toBe(125);
    expect(clampTrainerDifficultyPct(-10)).toBe(50);
    expect(clampTrainerDifficultyPct(999)).toBe(150);
    expect(clampTrainerDifficultyPct(Number.NaN)).toBe(100);
    expect(clampTrainerDifficultyPct(Number.POSITIVE_INFINITY)).toBe(100);
  });

  it("scales only the sent grade and clamps after scaling to ±20 %", () => {
    expect(scaleSimGradePct(4, 100)).toBeCloseTo(4, 10);
    expect(scaleSimGradePct(4, 50)).toBeCloseTo(2, 10);
    expect(scaleSimGradePct(4, 150)).toBeCloseTo(6, 10);
    expect(scaleSimGradePct(-4, 150)).toBeCloseTo(-6, 10);
    expect(scaleSimGradePct(3.9, 125)).toBeCloseTo(4.875, 10);
    expect(scaleSimGradePct(4, 10)).toBeCloseTo(2, 10);
    expect(scaleSimGradePct(4, 999)).toBeCloseTo(6, 10);
    expect(scaleSimGradePct(Number.NaN, 150)).toBe(0);
    expect(scaleSimGradePct(4, Number.NaN)).toBeCloseTo(4, 10);

    // 13.7 % * 150 % = 20.55 %, clamped after scaling to +20.00 %.
    expect(scaleSimGradePct(13.7, 150)).toBeCloseTo(20.55, 10);
    expect(quantizeSimGradeCentiPct(scaleSimGradePct(13.7, 150))).toBe(2000);
    expect(quantizeSimGradeCentiPct(scaleSimGradePct(-13.7, 150))).toBe(-2000);
    // 25 % at 50 % = 12.5 %, below the ±20 % clamp after scaling.
    expect(quantizeSimGradeCentiPct(scaleSimGradePct(25, 50))).toBe(1250);
    expect(quantizeSimGradeCentiPct(scaleSimGradePct(3.9, 50))).toBe(195);
    expect(quantizeSimGradeCentiPct(scaleSimGradePct(3.9, 150))).toBe(585);
  });

  it("sends, throttles, retries and confirms against the scaled grade actually sent", () => {
    const { client, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);
    const sync = (gradePct: number, state: TrainerState, difficultyPct?: number) =>
      tc.syncSimulationGrade({
        gradePct,
        eligible: true,
        trainerState: state,
        ...(difficultyPct === undefined ? {} : { difficultyPct }),
      });

    // 50 % difficulty sends +1.95 % for a +3.90 % route grade.
    sync(3.9, trainerState(), 50);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([195]);

    // An echo of the unscaled route grade does not confirm the scaled target;
    // the bounded 1 Hz retry still fires.
    vi.advanceTimersByTime(100);
    sync(3.9, simState(390), 50);
    vi.advanceTimersByTime(900);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([195, 195]);

    // Backend echo of the scaled grade confirms and stops retries.
    sync(3.9, simState(195), 50);
    vi.advanceTimersByTime(5000);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([195, 195]);

    // Changing difficulty while confirmed updates the target with the normal
    // 500 ms throttle, then confirms against the new scaled grade.
    vi.advanceTimersByTime(100);
    sync(3.9, simState(195), 100);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([195, 195, 390]);
    sync(3.9, simState(390), 100);
    vi.advanceTimersByTime(5000);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([195, 195, 390]);

    // 150 % difficulty scales and clamps after scaling: 16 % -> 24 % -> +20 %.
    sync(16, simState(390), 150);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([195, 195, 390, 2000]);
    sync(16, simState(2000), 150);
    vi.advanceTimersByTime(5000);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([195, 195, 390, 2000]);

    // 50 % difficulty on a steep route stays below the clamp: 25 % -> 12.5 %.
    sync(25, trainerState(), 50);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([195, 195, 390, 2000, 1250]);
  });

  it("throttles a live difficulty change while the route grade is unchanged", () => {
    const { client, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);
    const sync = (gradePct: number, state: TrainerState, difficultyPct: number) =>
      tc.syncSimulationGrade({
        gradePct,
        eligible: true,
        trainerState: state,
        difficultyPct,
      });

    sync(4, trainerState(), 100);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([400]);
    sync(4, simState(400), 100);

    vi.advanceTimersByTime(100);
    sync(4, simState(400), 50);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([400]);
    vi.advanceTimersByTime(399);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([400]);
    vi.advanceTimersByTime(1);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([400, 200]);

    sync(4, simState(200), 50);
    vi.advanceTimersByTime(5000);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([400, 200]);
  });
});

describe("ERG slider coalescing", () => {
  it("sends only the latest target after the 120 ms debounce", () => {
    const { client, sendSetTargetPower } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.queueTarget(140);
    tc.queueTarget(155);
    tc.queueTarget(170);
    expect(tc.hasPendingTarget).toBe(true);
    expect(sendSetTargetPower).not.toHaveBeenCalled();

    vi.advanceTimersByTime(119);
    expect(sendSetTargetPower).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(sendSetTargetPower).toHaveBeenCalledTimes(1);
    expect(sendSetTargetPower).toHaveBeenCalledWith(TRAINER_MODE_ERG, 170);
    expect(tc.hasPendingTarget).toBe(false);
  });

  it("cancels a queued slider target when ERG is stopped explicitly", () => {
    const { client, sendSetTargetPower } = makeTelemetry();
    const tc = new TrainerClient(client);
    tc.queueTarget(200);
    tc.setErgEnabled(false, 0);
    vi.advanceTimersByTime(500);
    expect(sendSetTargetPower).toHaveBeenCalledTimes(1);
    expect(sendSetTargetPower).toHaveBeenCalledWith(TRAINER_MODE_OFF, 0);
  });
});

describe("simulation sends: initial, eligibility, throttle, retry", () => {
  it("sends the first grade immediately while eligible, even before control is ACQUIRED", () => {
    const { client, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.syncSimulationGrade({
      gradePct: 3.9,
      eligible: true,
      trainerState: trainerState({ controlState: TRAINER_CONTROL_AVAILABLE }),
    });
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);
  });

  it("skips sends when ineligible, disconnected, trainer unknown or control unavailable", () => {
    const { client, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.syncSimulationGrade({ gradePct: 3.9, eligible: false, trainerState: trainerState() });
    tc.syncSimulationGrade({ gradePct: 3.9, eligible: true, trainerState: null });
    tc.syncSimulationGrade({
      gradePct: 3.9,
      eligible: true,
      trainerState: trainerState({ controlState: TRAINER_CONTROL_UNAVAILABLE }),
    });
    vi.advanceTimersByTime(5000);
    expect(sendSetTrainerSimGrade).not.toHaveBeenCalled();
    expect(tc.hasPendingSimulation).toBe(false);
  });

  it("quantizes and clamps grades sent over the wire", () => {
    const { client, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.syncSimulationGrade({ gradePct: 25.4, eligible: true, trainerState: trainerState() });
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([2000]);

    tc.release();
    tc.syncSimulationGrade({ gradePct: -25.4, eligible: true, trainerState: trainerState() });
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([2000, -2000]);

    tc.release();
    tc.syncSimulationGrade({ gradePct: 3.904, eligible: true, trainerState: trainerState() });
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([2000, -2000, 390]);
  });

  it("throttles updates to >= 0.1 % delta and >= 500 ms between sends, coalescing the latest", () => {
    const { client, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);
    const sync = (gradePct: number, state: TrainerState) =>
      tc.syncSimulationGrade({ gradePct, eligible: true, trainerState: state });

    sync(3.9, trainerState());
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);

    // Confirmed at 3.90 %: a sub-0.1 % move is ignored even after 500 ms.
    vi.advanceTimersByTime(100);
    sync(3.9, simState(390));
    vi.advanceTimersByTime(100);
    sync(3.95, simState(390)); // +5 centi-pct: below delta threshold
    vi.advanceTimersByTime(2000);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);

    // >= 0.1 % but too soon after the last send: scheduled for 500 ms after it.
    sync(4.02, simState(390)); // +12 centi-pct, now t=2200 (well past t=500)
    // This one is allowed immediately because > 500 ms since the last send.
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 402]);

    // Now rapid changes inside the 500 ms window coalesce to the latest value.
    vi.advanceTimersByTime(100);
    sync(4.12, simState(402)); // +10 -> scheduled for +400 ms
    vi.advanceTimersByTime(100);
    sync(4.25, simState(402)); // +23 -> still due at t+400 from last send
    vi.advanceTimersByTime(299);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 402]);
    vi.advanceTimersByTime(1);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 402, 425]);
    expect(simCalls(sendSetTrainerSimGrade)).toHaveLength(3);

    // Confirmed at 4.25 %: no retry timers fire.
    sync(4.25, simState(425));
    vi.advanceTimersByTime(5000);
    expect(sendSetTrainerSimGrade).toHaveBeenCalledTimes(3);
  });

  it("retries an unconfirmed grade at <= 1 Hz and stops once SIM confirms it", () => {
    const { client, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);
    const sync = (gradePct: number, state: TrainerState) =>
      tc.syncSimulationGrade({ gradePct, eligible: true, trainerState: state });

    sync(3.9, trainerState());
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);

    // Many grade syncs arrive while the trainer still reports OFF: never flood.
    for (let i = 0; i < 9; i++) {
      vi.advanceTimersByTime(100);
      sync(3.9, trainerState());
    }
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);

    // At 1 s the single bounded retry fires.
    vi.advanceTimersByTime(100);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 390]);

    // Another failure cycle retries once more at 2 s.
    for (let i = 0; i < 9; i++) {
      vi.advanceTimersByTime(100);
      sync(3.9, trainerState());
    }
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 390]);
    vi.advanceTimersByTime(100);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 390, 390]);

    // Confirmation cancels the retry timer.
    sync(3.9, simState(390));
    vi.advanceTimersByTime(5000);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 390, 390]);
  });

  it("keeps resends at <= 1 Hz while unconfirmed even when the grade keeps moving", () => {
    const { client, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);
    const sync = (gradePct: number) =>
      tc.syncSimulationGrade({ gradePct, eligible: true, trainerState: trainerState() });

    sync(3.9);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);

    // Grade changes by > 0.1 % repeatedly while the trainer never confirms.
    vi.advanceTimersByTime(200);
    sync(4.1);
    vi.advanceTimersByTime(300);
    sync(4.2);
    vi.advanceTimersByTime(499);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);
    // At 1 s the latest coalesced grade is sent once.
    vi.advanceTimersByTime(1);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 420]);

    // No additional send before the next 1 s window.
    vi.advanceTimersByTime(999);
    sync(4.3);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 420]);
    vi.advanceTimersByTime(1);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 420, 430]);
  });

  it("retries immediately when control state changes but waits for confirmation otherwise", () => {
    const { client, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.syncSimulationGrade({
      gradePct: 3.9,
      eligible: true,
      trainerState: trainerState({ controlState: TRAINER_CONTROL_AVAILABLE }),
    });
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);

    // Worker now has control but the write failed (state still OFF): retry now.
    vi.advanceTimersByTime(100);
    tc.syncSimulationGrade({
      gradePct: 3.9,
      eligible: true,
      trainerState: trainerState({ controlState: TRAINER_CONTROL_ACQUIRED }),
    });
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 390]);

    // No extra sends before the next 1 s retry window (even with sync churn).
    for (let i = 0; i < 9; i++) {
      vi.advanceTimersByTime(100);
      tc.syncSimulationGrade({
        gradePct: 3.9,
        eligible: true,
        trainerState: trainerState({ controlState: TRAINER_CONTROL_ACQUIRED }),
      });
    }
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 390]);
  });

  it("does not resend when the trainer already reports the current grade", () => {
    const { client, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.syncSimulationGrade({
      gradePct: 3.9,
      eligible: true,
      trainerState: simState(390),
    });
    vi.advanceTimersByTime(100);
    expect(sendSetTrainerSimGrade).not.toHaveBeenCalled();

    // A >= 0.1 % change is still throttled to >= 500 ms between sends.
    tc.syncSimulationGrade({ gradePct: 4.0, eligible: true, trainerState: simState(390) });
    expect(sendSetTrainerSimGrade).not.toHaveBeenCalled();
    vi.advanceTimersByTime(399);
    expect(sendSetTrainerSimGrade).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([400]);
  });

  it("resets tracking on disconnect and resends immediately on reconnect", () => {
    const { client, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.syncSimulationGrade({ gradePct: 3.9, eligible: true, trainerState: trainerState() });
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);

    vi.advanceTimersByTime(100);
    tc.syncSimulationGrade({ gradePct: 3.9, eligible: false, trainerState: null });
    expect(tc.hasPendingSimulation).toBe(false);

    tc.syncSimulationGrade({ gradePct: 3.9, eligible: true, trainerState: trainerState() });
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 390]);

    // Reconnect must not wait for the 500 ms throttle or a retry tick.
    vi.advanceTimersByTime(50);
    tc.syncSimulationGrade({ gradePct: 3.9, eligible: false, trainerState: null });
    tc.syncSimulationGrade({ gradePct: 3.9, eligible: true, trainerState: trainerState() });
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 390, 390]);
  });
});

describe("ERG <-> SIM precedence and release", () => {
  it("cancels pending SIM synchronously when ERG starts and never sends a late 0x11", () => {
    const { client, sendSetTargetPower, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.syncSimulationGrade({ gradePct: 3.9, eligible: true, trainerState: trainerState() });
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);

    // A throttle timer is pending for the next grade update.
    vi.advanceTimersByTime(100);
    tc.syncSimulationGrade({
      gradePct: 4.2,
      eligible: true,
      trainerState: simState(390),
    });
    expect(tc.hasPendingSimulation).toBe(true);

    // Starting ERG drops the pending SIM send immediately.
    tc.setErgEnabled(true, 150);
    expect(sendSetTargetPower).toHaveBeenCalledWith(TRAINER_MODE_ERG, 150);
    expect(tc.hasPendingSimulation).toBe(false);

    // Stale store state still says SIM-eligible; TrainerClient must not send.
    tc.syncSimulationGrade({
      gradePct: 4.2,
      eligible: true,
      trainerState: simState(390),
    });
    tc.syncSimulationGrade({
      gradePct: 4.4,
      eligible: true,
      trainerState: simState(390),
    });
    vi.advanceTimersByTime(5000);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);
    expect(sendSetTargetPower).toHaveBeenCalledTimes(1);
  });

  it("returns ERG-off to simulation at the current grade with no OFF landing after SIM", () => {
    const { client, sendSetTargetPower, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);
    const events: string[] = [];
    sendSetTargetPower.mockImplementation((mode: number, watts: number) => {
      events.push(`erg:${mode}:${watts}`);
    });
    sendSetTrainerSimGrade.mockImplementation((centi: number) => {
      events.push(`sim:${centi}`);
    });

    // Start ERG.
    tc.setErgEnabled(true, 150);
    // While ERG owns the trainer, eligible=false from observed ERG state.
    tc.syncSimulationGrade({
      gradePct: 3.9,
      eligible: false,
      trainerState: trainerState({ mode: TRAINER_MODE_ERG, targetW: 150 }),
    });
    expect(events).toEqual(["erg:1:150"]);

    // Stop ERG -> OFF.
    tc.setErgEnabled(false, 0);
    expect(events).toEqual(["erg:1:150", "erg:0:0"]);

    // Backend now reports OFF: RideScreen syncs eligible grade -> immediate SIM.
    tc.syncSimulationGrade({
      gradePct: 4.1,
      eligible: true,
      trainerState: trainerState({ mode: TRAINER_MODE_OFF }),
    });
    expect(events).toEqual(["erg:1:150", "erg:0:0", "sim:410"]);

    // Confirmed SIM: no further OFF/SIM frames from periodic syncs.
    tc.syncSimulationGrade({ gradePct: 4.1, eligible: true, trainerState: simState(410) });
    vi.advanceTimersByTime(5000);
    expect(events).toEqual(["erg:1:150", "erg:0:0", "sim:410"]);
  });

  it("cancels pending simulation when a workout takes over without sending OFF", () => {
    const { client, sendSetTargetPower, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.syncSimulationGrade({ gradePct: 3.9, eligible: true, trainerState: trainerState() });
    expect(tc.hasPendingSimulation).toBe(true);

    // Workout takeover: drop pending sends, do not send an OFF the backend rejects.
    tc.release(false, false);
    expect(tc.hasPendingSimulation).toBe(false);
    expect(sendSetTargetPower).not.toHaveBeenCalled();

    tc.syncSimulationGrade({
      gradePct: 3.9,
      eligible: true,
      trainerState: trainerState(),
    });
    // After release with no re-eligibility transition, tracking was reset, but
    // sync arrives eligible=true directly and is treated as a fresh send.
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390, 390]);
  });

  it("release sends OFF only when ERG/SIM was active, requested or pending", () => {
    const { client, sendSetTargetPower, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    // Idle release: no needless OFF.
    tc.release(false);
    tc.release(false);
    expect(sendSetTargetPower).not.toHaveBeenCalled();

    // External/pending ERG active flag sends OFF.
    tc.release(true);
    expect(sendSetTargetPower).toHaveBeenCalledTimes(1);
    expect(sendSetTargetPower).toHaveBeenLastCalledWith(TRAINER_MODE_OFF, 0);

    // Pending slider target counts as active and is cancelled.
    tc.queueTarget(180);
    tc.release(false);
    expect(sendSetTargetPower).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(500);
    expect(sendSetTargetPower).toHaveBeenCalledTimes(2);

    // Pending SIM timer is cancelled and OFF is sent even if state hasn't echoed.
    tc.syncSimulationGrade({ gradePct: 3.9, eligible: true, trainerState: trainerState() });
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);
    tc.release(false);
    expect(sendSetTargetPower).toHaveBeenCalledTimes(3);
    vi.advanceTimersByTime(5000);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);
    expect(sendSetTargetPower).toHaveBeenCalledTimes(3);

    // Releasing again with nothing active is a no-op.
    tc.release(false);
    expect(sendSetTargetPower).toHaveBeenCalledTimes(3);
  });

  it("release(..., false) cancels timers and clears requested state without OFF", () => {
    const { client, sendSetTargetPower, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.syncSimulationGrade({ gradePct: 3.9, eligible: true, trainerState: trainerState() });
    tc.queueTarget(200);
    tc.release(false, false);
    expect(tc.hasPendingTarget).toBe(false);
    expect(tc.hasPendingSimulation).toBe(false);
    vi.advanceTimersByTime(5000);
    expect(sendSetTargetPower).not.toHaveBeenCalled();
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);
  });

  it("keeps ERG/workout takeover and release priority while scaling SIM grades", () => {
    const { client, sendSetTargetPower, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);
    const sync = (gradePct: number, eligible: boolean, state: TrainerState) =>
      tc.syncSimulationGrade({
        gradePct,
        eligible,
        trainerState: state,
        difficultyPct: 50,
      });

    sync(10, true, trainerState());
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([500]);

    // Manual ERG takes over synchronously; pending scaled SIM frames stop and
    // later eligible syncs cannot leak a scaled grade while ERG owns control.
    tc.setErgEnabled(true, 180);
    expect(sendSetTargetPower).toHaveBeenLastCalledWith(TRAINER_MODE_ERG, 180);
    sync(12, true, simState(500));
    sync(14, true, simState(500));
    vi.advanceTimersByTime(5000);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([500]);

    // ERG off -> OFF, then returning to SIM sends the scaled current grade.
    tc.setErgEnabled(false, 0);
    expect(sendSetTargetPower).toHaveBeenLastCalledWith(TRAINER_MODE_OFF, 0);
    sync(12, true, trainerState());
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([500, 600]);

    // A workout takeover releases without sending OFF or leaking SIM frames.
    const offCallsBefore = sendSetTargetPower.mock.calls.length;
    sync(14, true, simState(600));
    tc.release(false, false);
    sync(16, false, simState(600));
    vi.advanceTimersByTime(5000);
    expect(sendSetTargetPower).toHaveBeenCalledTimes(offCallsBefore);
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([500, 600]);

    // Explicit release after an active scaled SIM sends one OFF frame.
    sync(16, true, trainerState());
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([500, 600, 800]);
    tc.release(true);
    expect(sendSetTargetPower).toHaveBeenLastCalledWith(TRAINER_MODE_OFF, 0);
  });

  it("starting manual ERG via a queued slider target also cancels simulation", () => {
    const { client, sendSetTargetPower, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.syncSimulationGrade({ gradePct: 3.9, eligible: true, trainerState: trainerState() });
    tc.queueTarget(210);
    tc.syncSimulationGrade({
      gradePct: 4.3,
      eligible: true,
      trainerState: simState(390),
    });
    vi.advanceTimersByTime(1000);

    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);
    expect(sendSetTargetPower).toHaveBeenCalledTimes(1);
    expect(sendSetTargetPower).toHaveBeenCalledWith(TRAINER_MODE_ERG, 210);
  });

  it("dispose cancels timers and suppresses all further sends", () => {
    const { client, sendSetTargetPower, sendSetTrainerSimGrade } = makeTelemetry();
    const tc = new TrainerClient(client);

    tc.syncSimulationGrade({ gradePct: 3.9, eligible: true, trainerState: trainerState() });
    tc.queueTarget(150);
    tc.dispose();
    vi.advanceTimersByTime(5000);
    expect(sendSetTargetPower).not.toHaveBeenCalled();
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);
    expect(tc.hasPendingSimulation).toBe(false);
    expect(tc.hasPendingTarget).toBe(false);

    tc.syncSimulationGrade({ gradePct: 4.5, eligible: true, trainerState: trainerState() });
    tc.setErgEnabled(true, 150);
    tc.setErgEnabled(false, 0);
    tc.release(true);
    vi.advanceTimersByTime(5000);
    expect(sendSetTargetPower).not.toHaveBeenCalled();
    expect(simCalls(sendSetTrainerSimGrade)).toEqual([390]);
  });
});
