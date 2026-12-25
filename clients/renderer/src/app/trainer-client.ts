// TrainerClient: one boundary for manual ERG commands sent by the Ride screen.
// Trailing-coalesces slider targets and guarantees that pending target frames
// are dropped (and an OFF frame is sent when appropriate) whenever manual ERG
// is stopped, the trail picker opens, the rider leaves Ride, or a workout takes
// over the trainer. TelemetryClient remains the raw transport.
import {
  TRAINER_MODE_ERG,
  TRAINER_MODE_OFF,
  type TelemetryClient,
} from "@caferide/core";

const TARGET_DEBOUNCE_MS = 120;

export class TrainerClient {
  private pendingTarget: number | null = null;
  private targetTimer: number | undefined;
  // True while the last ERG command we sent was an ON target (until an OFF is
  // sent or the trainer is handed to a workout). Lets release() stop ERG even
  // if the trainer state hasn't echoed the mode back yet.
  private ergRequested = false;
  private disposed = false;

  constructor(private readonly client: TelemetryClient) {}

  get hasPendingTarget(): boolean {
    return this.targetTimer !== undefined || this.pendingTarget !== null;
  }

  // Explicit ERG toggle: drop any coalesced slider edit and send immediately.
  setErgEnabled(on: boolean, watts = 0): void {
    this.cancelPending();
    if (this.disposed) return;
    if (on) {
      this.ergRequested = true;
      this.client.sendSetTargetPower(TRAINER_MODE_ERG, watts);
    } else {
      this.ergRequested = false;
      this.client.sendSetTargetPower(TRAINER_MODE_OFF, 0);
    }
  }

  // Trailing 120 ms coalescing for slider drags: rapid input only sends the
  // latest value once the rider pauses briefly.
  queueTarget(watts: number): void {
    if (this.disposed) return;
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

  // Stop manual ERG: always drop a queued target, then send OFF when ERG is
  // reported active (`ergActive`), was requested through this client, or had a
  // queued target. Pass `sendOff = false` when handing the trainer to another
  // owner (e.g. an active workout) — only the queued send is cancelled then.
  release(ergActive = false, sendOff = true): void {
    const hadPending = this.pendingTarget !== null || this.targetTimer !== undefined;
    this.cancelPending();
    const shouldSendOff = sendOff && (ergActive || this.ergRequested || hadPending);
    this.ergRequested = false;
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
    this.cancelPending();
    this.disposed = true;
  }
}
