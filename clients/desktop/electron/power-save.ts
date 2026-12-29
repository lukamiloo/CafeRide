// Pure state machine around Electron's powerSaveBlocker (injected so tests can
// mock it). Prevents display sleep only while the rider preference is enabled
// AND an active ride/workout is reported, keeps at most one blocker alive,
// releases it on finish/idle/preference-off/dispose, and never throws into the
// main process on blocker errors.
import {
  PREVENT_SLEEP_DURING_RIDES_DEFAULT,
  parsePreventSleepDuringRides,
} from "./power-contract";

export const DISPLAY_SLEEP_BLOCKER_TYPE = "prevent-display-sleep" as const;

export interface PowerSaveBlockerLike {
  start(type: typeof DISPLAY_SLEEP_BLOCKER_TYPE): number;
  stop(id: number): void;
  isStarted?(id: number): boolean;
}

export interface PowerSaveLogger {
  info?(message: string): void;
  warn?(message: string): void;
}

export interface DisplaySleepControllerOptions {
  logger?: PowerSaveLogger;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class DisplaySleepController {
  private enabled: boolean = PREVENT_SLEEP_DURING_RIDES_DEFAULT;
  private rideActive = false;
  private blockerId: number | null = null;
  private disposed = false;

  constructor(
    private readonly blocker: PowerSaveBlockerLike,
    private readonly options: DisplaySleepControllerOptions = {},
  ) {}

  get isEnabled(): boolean {
    return this.enabled;
  }

  get isRideActive(): boolean {
    return this.rideActive;
  }

  get activeBlockerId(): number | null {
    return this.blockerId;
  }

  isBlocking(): boolean {
    return this.blockerId !== null;
  }

  setEnabled(enabled: boolean): void {
    if (this.disposed) return;
    this.enabled = enabled;
    this.reconcile();
  }

  // Applies the persisted preference carried by the shared preferences JSON.
  setPreferencesJson(json: string | null | undefined): void {
    this.setEnabled(parsePreventSleepDuringRides(json));
  }

  setRideActive(active: boolean): void {
    if (this.disposed) return;
    this.rideActive = active;
    this.reconcile();
  }

  // Release the blocker and ignore all later updates (app quit / teardown).
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rideActive = false;
    this.reconcile();
  }

  private reconcile(): void {
    const shouldBlock = !this.disposed && this.enabled && this.rideActive;
    if (shouldBlock) {
      if (this.blockerId !== null) {
        if (this.isTrackedBlockerAlive(this.blockerId)) return;
        // Electron reported the tracked blocker as gone (e.g. stopped outside
        // this controller): forget it and start a fresh one below.
        this.warn(`powerSaveBlocker #${this.blockerId} was no longer active`);
        this.blockerId = null;
      }
      this.startBlocker();
      return;
    }
    this.stopTrackedBlocker();
  }

  private startBlocker(): void {
    let id: number;
    try {
      id = this.blocker.start(DISPLAY_SLEEP_BLOCKER_TYPE);
    } catch (error) {
      this.warn(`failed to start display sleep blocker: ${errorMessage(error)}`);
      return;
    }
    if (!Number.isInteger(id) || id < 0) {
      this.warn(`display sleep blocker returned invalid id: ${String(id)}`);
      return;
    }
    if (this.blocker.isStarted && !this.isTrackedBlockerAlive(id)) {
      this.warn(`display sleep blocker #${id} did not report started`);
      this.stopIdQuietly(id);
      return;
    }
    this.blockerId = id;
    this.info(`preventing display sleep (powerSaveBlocker #${id})`);
  }

  private stopTrackedBlocker(): void {
    if (this.blockerId === null) return;
    const id = this.blockerId;
    this.blockerId = null;
    this.stopIdQuietly(id);
    this.info(`released display sleep blocker #${id}`);
  }

  private stopIdQuietly(id: number): void {
    try {
      this.blocker.stop(id);
    } catch (error) {
      this.warn(`failed to stop display sleep blocker #${id}: ${errorMessage(error)}`);
    }
  }

  private isTrackedBlockerAlive(id: number): boolean {
    if (!this.blocker.isStarted) return true;
    try {
      return this.blocker.isStarted(id);
    } catch (error) {
      // Can't tell — keep treating the tracked blocker as alive so we never
      // leak a duplicate blocker on repeated updates.
      this.warn(`failed to query display sleep blocker #${id}: ${errorMessage(error)}`);
      return true;
    }
  }

  private info(message: string): void {
    try {
      this.options.logger?.info?.(`[caferide] display-sleep: ${message}`);
    } catch {
      // Logging must never break blocker lifecycle.
    }
  }

  private warn(message: string): void {
    try {
      this.options.logger?.warn?.(`[caferide] display-sleep: ${message}`);
    } catch {
      // Logging must never break blocker lifecycle.
    }
  }
}
