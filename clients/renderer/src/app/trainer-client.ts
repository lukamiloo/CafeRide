// TrainerClient: one boundary for resistance commands sent by the Ride screen —
// manual ERG targets and Free Ride trail simulation grade. Trailing-coalesces
// slider targets, throttles simulation-grade updates (>= 0.1 % delta and
// >= 500 ms between sends, retrying unconfirmed grades at <= 1 Hz) and
// guarantees that pending frames are dropped (and an OFF frame is sent when
// appropriate) whenever manual ERG is stopped, the trail picker opens, the
// rider leaves Ride, a trail finishes, or a workout takes over the trainer.
// ERG and simulation are mutually exclusive; ERG always wins. TelemetryClient
// remains the raw transport.
import {
  TRAINER_CONTROL_UNAVAILABLE,
  TRAINER_MODE_ERG,
  TRAINER_MODE_OFF,
  TRAINER_MODE_SIM,
  type TelemetryClient,
  type TrainerState,
} from "@caferide/core";

const TARGET_DEBOUNCE_MS = 120;
const SIM_MIN_DELTA_CENTI_PCT = 10; // 0.1 % grade
const SIM_MIN_INTERVAL_MS = 500;
const SIM_RETRY_INTERVAL_MS = 1000;
const SIM_MIN_GRADE_PCT = -20;
const SIM_MAX_GRADE_PCT = 20;
const SIM_MAX_CENTI_PCT = 2000;

export const TRAINER_DIFFICULTY_MIN_PCT = 50;
export const TRAINER_DIFFICULTY_MAX_PCT = 150;
export const TRAINER_DIFFICULTY_STEP_PCT = 5;
export const TRAINER_DIFFICULTY_DEFAULT_PCT = 100;

// Normalizes a trainer difficulty percentage to a whole 50..150 value.
export function clampTrainerDifficultyPct(pct: number): number {
  if (!Number.isFinite(pct)) return TRAINER_DIFFICULTY_DEFAULT_PCT;
  return Math.round(
    Math.max(TRAINER_DIFFICULTY_MIN_PCT, Math.min(TRAINER_DIFFICULTY_MAX_PCT, pct)),
  );
}

// Scales ONLY the grade sent to FTMS simulation mode. Route grade, HUD labels,
// game physics, distance/elevation and workout targets stay unscaled;
// quantizeSimGradeCentiPct clamps the scaled result to ±20 % afterward.
export function scaleSimGradePct(
  gradePct: number,
  difficultyPct = TRAINER_DIFFICULTY_DEFAULT_PCT,
): number {
  if (!Number.isFinite(gradePct)) return 0;
  return (gradePct * clampTrainerDifficultyPct(difficultyPct)) / 100;
}

// Quantize a grade in percent to signed integer centi-percent clamped to
// ±20 % (±2000), matching the FTMS 0x11 / SET_TRAINER_SIM wire range.
export function quantizeSimGradeCentiPct(gradePct: number): number {
  if (!Number.isFinite(gradePct)) return 0;
  const clamped = Math.max(SIM_MIN_GRADE_PCT, Math.min(SIM_MAX_GRADE_PCT, gradePct));
  return Math.max(
    -SIM_MAX_CENTI_PCT,
    Math.min(SIM_MAX_CENTI_PCT, Math.round(clamped * 100)),
  );
}

// Eligibility + live data snapshot pushed by RideScreen whenever the trail
// grade, lifecycle state, connection, trainer state, trainer difficulty or
// workout state changes.
export interface SimulationGradeSync {
  // Current live trail grade in percent (e.g. 3.9 for +3.9 %), unscaled.
  gradePct: number;
  // True only while Free Ride is riding and visible, connected, trainer
  // controllable, ERG is off and no workout owns the trainer.
  eligible: boolean;
  // Latest TRAINER_STATE observed by the orchestrator (null while offline).
  trainerState: TrainerState | null;
  // Trainer difficulty percentage (50..150, default 100) applied only to the
  // grade sent to simulation mode; expected-grade tracking uses the scaled value.
  difficultyPct?: number;
}

export class TrainerClient {
  private pendingTarget: number | null = null;
  private targetTimer: number | undefined;
  // True while the last ERG command we sent was an ON target (until an OFF is
  // sent or the trainer is handed to a workout). Lets release() stop ERG even
  // if the trainer state hasn't echoed the mode back yet.
  private ergRequested = false;

  // ---- Simulation mode state ----------------------------------------------
  private simTimer: number | undefined;
  private simTimerDueAt: number | null = null;
  private simEligible = false;
  private simGradeCenti = 0;
  private simTrainerState: TrainerState | null = null;
  private simControlState: number | null = null;
  private simLastSentCenti: number | null = null;
  private simLastSentAt = 0;
  // Set on transitions that should bypass throttle (ride/trail start,
  // returning from ERG, reconnect, control-state change).
  private simForceSend = false;
  // True once we sent a simulation frame that may still be active on the
  // backend (until released or superseded by ERG/workout takeover). Lets
  // release() send OFF even if TRAINER_STATE hasn't echoed SIM yet.
  private simRequested = false;

  private disposed = false;

  constructor(private readonly client: TelemetryClient) {}

  get hasPendingTarget(): boolean {
    return this.targetTimer !== undefined || this.pendingTarget !== null;
  }

  get hasPendingSimulation(): boolean {
    return this.simTimer !== undefined;
  }

  // Explicit ERG toggle: drop any coalesced slider edit and pending simulation
  // sends, then send immediately. Turning ERG on synchronously cancels sim so
  // no late 0x11 frame can override the 0x05 ERG target. Turning ERG off sends
  // OFF; RideScreen's next eligible sync re-enters simulation at the current
  // grade once the backend reports the trainer is no longer in ERG.
  setErgEnabled(on: boolean, watts = 0): void {
    this.cancelPending();
    this.cancelSimulationSends();
    this.simEligible = false;
    if (this.disposed) return;
    if (on) {
      this.ergRequested = true;
      this.simRequested = false;
      this.client.sendSetTargetPower(TRAINER_MODE_ERG, watts);
    } else {
      this.ergRequested = false;
      this.simRequested = false;
      this.client.sendSetTargetPower(TRAINER_MODE_OFF, 0);
    }
  }

  // Trailing 120 ms coalescing for slider drags: rapid input only sends the
  // latest value once the rider pauses briefly. A queued manual ERG target
  // also blocks simulation sends immediately.
  queueTarget(watts: number): void {
    if (this.disposed) return;
    this.cancelSimulationSends();
    this.simEligible = false;
    this.ergRequested = true;
    this.pendingTarget = watts;
    if (this.targetTimer !== undefined) return;
    this.targetTimer = window.setTimeout(() => {
      this.targetTimer = undefined;
      const target = this.pendingTarget;
      this.pendingTarget = null;
      if (target !== null && !this.disposed) {
        this.ergRequested = true;
        this.client.sendSetTargetPower(TRAINER_MODE_ERG, target);
      }
    }, TARGET_DEBOUNCE_MS);
  }

  // Mirror the live Free Ride grade to the trainer while eligible. Called by
  // RideScreen on every grade HUD tick (~12.5 Hz) and on store/lifecycle
  // changes; sends are coalesced/throttled here.
  syncSimulationGrade(sync: SimulationGradeSync): void {
    if (this.disposed) return;
    const trainerState = sync.trainerState;
    const eligible =
      sync.eligible &&
      trainerState !== null &&
      trainerState.controlState !== TRAINER_CONTROL_UNAVAILABLE;
    const prevEligible = this.simEligible;
    const prevControlState = this.simControlState;

    this.simGradeCenti = quantizeSimGradeCentiPct(
      scaleSimGradePct(sync.gradePct, sync.difficultyPct),
    );
    this.simTrainerState = trainerState;

    if (!eligible) {
      this.simEligible = false;
      this.simControlState = null;
      this.simForceSend = false;
      this.cancelSimTimer();
      this.resetSimTracking();
      if (trainerState?.mode === TRAINER_MODE_ERG) this.simRequested = false;
      return;
    }

    this.simEligible = true;
    const controlState = trainerState!.controlState;
    if (!prevEligible) {
      // Trail start / return from ERG / reconnect: send the current grade now.
      this.simForceSend = true;
    } else if (prevControlState !== null && prevControlState !== controlState) {
      // Control granted/lost mid-ride: retry immediately if not yet confirmed.
      this.simForceSend = true;
    }
    this.simControlState = controlState;
    this.evaluateSimulation();
  }

  // Stop manual ERG / simulation: always drop queued ERG and simulation sends,
  // then send OFF when ERG or SIM is active (`trainerActive`), was requested
  // through this client, or had a queued/pending frame. Pass `sendOff = false`
  // when handing the trainer to another owner (e.g. an active workout) — only
  // pending sends are cancelled then.
  release(trainerActive = false, sendOff = true): void {
    const hadPendingTarget =
      this.pendingTarget !== null || this.targetTimer !== undefined;
    const hadPendingSim = this.simTimer !== undefined;
    const simWasRequested = this.simRequested;
    this.cancelPending();
    this.cancelSimTimer();
    this.resetSimTracking();
    this.simEligible = false;
    this.simForceSend = false;
    this.simTrainerState = null;
    this.simControlState = null;
    const shouldSendOff =
      sendOff &&
      (trainerActive || this.ergRequested || simWasRequested || hadPendingTarget || hadPendingSim);
    this.ergRequested = false;
    this.simRequested = false;
    if (shouldSendOff && !this.disposed) {
      this.client.sendSetTargetPower(TRAINER_MODE_OFF, 0);
    }
  }

  cancelPending(): void {
    if (this.targetTimer !== undefined) {
      window.clearTimeout(this.targetTimer);
      this.targetTimer = undefined;
    }
    this.pendingTarget = null;
  }

  dispose(): void {
    if (this.disposed) return;
    this.cancelPending();
    this.cancelSimTimer();
    this.simEligible = false;
    this.simForceSend = false;
    this.simRequested = false;
    this.ergRequested = false;
    this.disposed = true;
  }

  // ---- Simulation internals -----------------------------------------------

  private cancelSimulationSends(): void {
    this.cancelSimTimer();
    this.resetSimTracking();
    this.simForceSend = false;
    this.simTrainerState = null;
    this.simControlState = null;
  }

  private resetSimTracking(): void {
    this.simLastSentCenti = null;
    this.simLastSentAt = 0;
  }

  private cancelSimTimer(): void {
    if (this.simTimer !== undefined) {
      window.clearTimeout(this.simTimer);
      this.simTimer = undefined;
    }
    this.simTimerDueAt = null;
  }

  private scheduleSimulation(delayMs: number): void {
    if (this.disposed) return;
    const dueAt = Date.now() + Math.max(0, delayMs);
    // Keep an already-earlier timer; recomputing the same deadline on every
    // 12.5 Hz sync must not churn timers or delay the send.
    if (this.simTimer !== undefined && this.simTimerDueAt !== null && this.simTimerDueAt <= dueAt) {
      return;
    }
    this.cancelSimTimer();
    this.simTimerDueAt = dueAt;
    this.simTimer = window.setTimeout(() => {
      this.simTimer = undefined;
      this.simTimerDueAt = null;
      this.evaluateSimulation();
    }, Math.max(0, dueAt - Date.now()));
  }

  private sendSimulation(centiPct: number, now: number): void {
    if (this.disposed) return;
    this.cancelSimTimer();
    this.client.sendSetTrainerSimGrade(centiPct);
    this.simRequested = true;
    this.simLastSentCenti = centiPct;
    this.simLastSentAt = now;
    this.simForceSend = false;
    // The trainer-state snapshot is pre-send until the next store update.
    // Schedule a bounded confirmation retry so a dropped write or pending
    // control request recovers even if no further sync arrives.
    this.scheduleSimulation(SIM_RETRY_INTERVAL_MS);
  }

  private evaluateSimulation(): void {
    if (this.disposed) return;
    const state = this.simTrainerState;
    if (
      !this.simEligible ||
      this.ergRequested ||
      state === null ||
      state.controlState === TRAINER_CONTROL_UNAVAILABLE
    ) {
      this.cancelSimTimer();
      this.resetSimTracking();
      this.simForceSend = false;
      return;
    }

    const target = this.simGradeCenti;
    const lastSent = this.simLastSentCenti;
    const now = Date.now();

    // Trainer state confirms the current target: nothing to send.
    if (state.mode === TRAINER_MODE_SIM && state.simGradeCentiPct === target) {
      if (lastSent === null) {
        this.simLastSentCenti = target;
        this.simLastSentAt = now;
      }
      this.cancelSimTimer();
      this.simForceSend = false;
      return;
    }

    const settledAtLast =
      lastSent !== null &&
      state.mode === TRAINER_MODE_SIM &&
      state.simGradeCentiPct === lastSent;

    const delta = lastSent === null ? Infinity : Math.abs(target - lastSent);
    if (lastSent !== null && delta < SIM_MIN_DELTA_CENTI_PCT) {
      // Grade moved less than 0.1 %: only retry when the last sent grade was
      // never confirmed; when it is active leave it alone.
      if (settledAtLast) {
        this.cancelSimTimer();
        this.simForceSend = false;
        return;
      }
      const dueAt = this.simForceSend ? now : this.simLastSentAt + SIM_RETRY_INTERVAL_MS;
      if (dueAt <= now) this.sendSimulation(target, now);
      else this.scheduleSimulation(dueAt - now);
      return;
    }

    // Initial send, or grade moved by >= 0.1 %. Normal updates are throttled
    // to >= 500 ms once the previous grade is confirmed; while the trainer
    // still has not confirmed SIM, keep resends at a bounded <= 1 Hz.
    const dueAt =
      this.simForceSend || lastSent === null
        ? now
        : this.simLastSentAt + (settledAtLast ? SIM_MIN_INTERVAL_MS : SIM_RETRY_INTERVAL_MS);
    if (dueAt <= now) this.sendSimulation(target, now);
    else this.scheduleSimulation(dueAt - now);
  }
}
