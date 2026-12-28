// Pure ride-capture lifecycle: decides when a workout or Free Ride session
// starts, accumulates telemetry/progress while it runs, saves natural
// completions once and handles the explicit End & Save / discard / loop-forever
// exit paths. No DOM dependencies so the policies are unit-testable; RideScreen
// feeds it store/workout/Free Ride signals and injects the IPC save callback.
import {
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_IDLE,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  type SensorSample,
  type Workout,
  type WorkoutState,
} from "@caferide/core";
import type { ActivitySummaryInput } from "../../../desktop/electron/activity-contract";
import {
  RideSummaryAccumulator,
  type RideSummaryAccumulatorOptions,
  type RideSummaryIdentity,
} from "./ride-summary";

export type FreeRideCaptureStatus = "idle" | "riding" | "finished";

// Snapshot of the active Free Ride route/session fed by FreeRideFlow.
export interface FreeRideCaptureState {
  status: FreeRideCaptureStatus;
  trailId: string | null;
  trailName: string | null;
  distanceM: number;
  elapsedS: number;
  elevationGainM: number;
}

export interface WorkoutCaptureContext {
  library?: readonly Workout[];
  // Selected map when the workout is ridden in game mode.
  route?: { id: string; name: string } | null;
}

export interface RideCaptureOptions extends RideSummaryAccumulatorOptions {
  // Called at most once per session finalization (natural finish, End & Save,
  // or a resumed Free Ride loop ending). Must never throw into ride flow.
  save(summary: ActivitySummaryInput): void;
}

function clean(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function finiteNonNegative(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

export class RideCaptureController {
  private readonly accumulator: RideSummaryAccumulator;
  private readonly now: () => number;
  private workoutStatus: number = WORKOUT_STATUS_IDLE;
  private workoutId: string | null = null;
  private workoutElapsedS = 0;
  private freeRideStatus: FreeRideCaptureStatus = "idle";
  // After an explicit End & Save / Exit without saving, a late RUNNING or
  // FINISHED frame for the same still-stopping workout must not start a new
  // capture or auto-save the old one.
  private suppressedWorkout: { id: string | null; elapsedS: number } | null = null;
  // After an explicit Free Ride End & Save / discard (e.g. mid-ride trail
  // switch), stale riding/finished/idle signals from the closing game must not
  // resurrect or overwrite the saved capture until a new trail explicitly starts.
  private freeRideSuppressed = false;

  constructor(private readonly options: RideCaptureOptions) {
    this.accumulator = new RideSummaryAccumulator(options);
    this.now = options.now ?? (() => Date.now());
  }

  get hasSavableFreeRide(): boolean {
    return (
      this.freeRideStatus === "riding" &&
      this.accumulator.isActive &&
      this.accumulator.kind === "free-ride"
    );
  }

  clearWorkoutEndSuppression(): void {
    this.suppressedWorkout = null;
  }

  // Forward live samples only while they belong to an actively running ride
  // (paused workouts and finished/offline Free Ride are excluded).
  onSamples(samples: readonly SensorSample[]): void {
    if (!this.accumulator.isActive) return;
    if (this.accumulator.kind === "workout") {
      if (this.workoutStatus === WORKOUT_STATUS_RUNNING) this.accumulator.ingestSamples(samples);
    } else if (this.accumulator.kind === "free-ride") {
      if (this.freeRideStatus === "riding") this.accumulator.ingestSamples(samples);
    }
  }

  // Called from RideScreen whenever the workout state or library changes.
  onWorkoutState(state: WorkoutState | null, context: WorkoutCaptureContext = {}): void {
    const status = state?.status ?? WORKOUT_STATUS_IDLE;
    const id = clean(state?.workoutId);
    const elapsed = finiteNonNegative(state?.totalElapsedS) ? state.totalElapsedS : 0;
    const prevStatus = this.workoutStatus;
    const prevId = this.workoutId;
    const prevElapsed = this.workoutElapsedS;
    const active = status === WORKOUT_STATUS_RUNNING || status === WORKOUT_STATUS_PAUSED;
    const finished = status === WORKOUT_STATUS_FINISHED;

    if (active) {
      const suppressed = this.isSuppressedWorkout(id, elapsed);
      if (!suppressed) {
        if (this.suppressedWorkout !== null) this.suppressedWorkout = null;
        const fresh =
          !(this.accumulator.isActive && this.accumulator.kind === "workout") ||
          prevStatus === WORKOUT_STATUS_IDLE ||
          prevStatus === WORKOUT_STATUS_FINISHED ||
          prevId !== id ||
          elapsed + 1 < prevElapsed;
        if (fresh) {
          this.accumulator.begin(this.workoutIdentity(state, id, context));
        }
        if (context.route) {
          this.accumulator.setRouteInfo(context.route.id, context.route.name);
        }
        this.accumulator.updateProgress({ elapsedS: elapsed });
      }
    } else if (finished) {
      if (!this.isSuppressedWorkout(id, elapsed) && prevStatus !== WORKOUT_STATUS_FINISHED) {
        if (this.suppressedWorkout !== null) this.suppressedWorkout = null;
        const continuing =
          this.accumulator.isActive && this.accumulator.kind === "workout";
        if (!continuing) {
          // The ride was already in progress before this screen observed it
          // (e.g. restored runner state): reconstruct a sensible start time
          // from the runner's active elapsed seconds.
          const startedAtMs = this.now() - Math.max(0, elapsed) * 1000;
          this.accumulator.begin(this.workoutIdentity(state, id, context), { startedAtMs });
        }
        if (context.route) {
          this.accumulator.setRouteInfo(context.route.id, context.route.name);
        }
        this.accumulator.updateProgress({ elapsedS: elapsed });
        this.publish(this.accumulator.finish({ completed: true }));
      }
    } else {
      // Idle / cleared: an in-progress workout stopped without End & Save is
      // discarded, never auto-saved. A finished-and-saved workout is cleared.
      if (this.accumulator.kind === "workout") {
        this.accumulator.discard();
      }
    }

    this.workoutStatus = status;
    this.workoutId = id;
    this.workoutElapsedS = elapsed;
  }

  // Game-mode workouts ride a map: feed the world distance/elevation the stage
  // has actually covered. Classic workouts rely on telemetry distance samples.
  updateWorkoutRouteProgress(distanceM: number, elevationGainM: number): void {
    if (!(this.accumulator.isActive && this.accumulator.kind === "workout")) return;
    if (this.workoutStatus !== WORKOUT_STATUS_RUNNING && this.workoutStatus !== WORKOUT_STATUS_PAUSED) {
      return;
    }
    this.accumulator.updateProgress({ distanceM, elevationGainM });
  }

  // A fresh trail selection begins a new Free Ride capture; clears any stale
  // suppression left by the previous ride's explicit End & Save / discard.
  onFreeRideStart(): void {
    this.freeRideSuppressed = false;
  }

  // Free Ride lifecycle from FreeRideFlow: riding progress, natural finish or
  // idle (picker opened / screen left without saving => discard).
  onFreeRideState(state: FreeRideCaptureState): void {
    if (this.freeRideSuppressed) return;
    if (state.status === "idle") {
      if (this.accumulator.kind === "free-ride") this.accumulator.discard();
      this.freeRideStatus = "idle";
      return;
    }

    // A workout owns the ride; Free Ride idle/layout signals must not steal it.
    if (this.accumulator.isActive && this.accumulator.kind === "workout") return;

    if (state.status === "riding") {
      if (!(this.accumulator.isActive && this.accumulator.kind === "free-ride")) {
        this.accumulator.begin({
          kind: "free-ride",
          workoutId: null,
          workoutName: null,
          routeId: state.trailId,
          routeName: state.trailName,
          gearId: null,
        });
      } else if (state.trailId !== null || state.trailName !== null) {
        this.accumulator.setRouteInfo(state.trailId, state.trailName);
      }
      this.accumulator.updateProgress({
        elapsedS: state.elapsedS,
        distanceM: state.distanceM,
        elevationGainM: state.elevationGainM,
      });
      this.freeRideStatus = "riding";
      return;
    }

    // finished
    if (this.accumulator.isActive && this.accumulator.kind === "free-ride") {
      this.accumulator.updateProgress({
        elapsedS: state.elapsedS,
        distanceM: state.distanceM,
        elevationGainM: state.elevationGainM,
      });
      this.publish(this.accumulator.finish({ completed: true }));
    }
    this.freeRideStatus = "finished";
  }

  // Free Ride "Loop forever" keeps the same ride going after the finish line.
  // Resume the finalized session so later End & Save extends the same activity.
  onFreeRideResume(): void {
    if (this.freeRideStatus !== "finished") return;
    if (this.accumulator.isFinished && this.accumulator.kind === "free-ride") {
      if (this.accumulator.resume()) this.freeRideStatus = "riding";
    }
  }

  // Leave modal "End & Save" for an active (unfinished) workout. Finished
  // workouts were already saved naturally, so this is a no-op for them.
  saveActiveWorkoutRide(): boolean {
    if (!(this.accumulator.isActive && this.accumulator.kind === "workout")) return false;
    const summary = this.accumulator.finish({ completed: false });
    if (!summary) return false;
    this.suppressedWorkout = { id: this.workoutId, elapsedS: this.workoutElapsedS };
    this.publish(summary);
    return true;
  }

  // Leave modal "End & Save" for an in-progress Free Ride (including a resumed
  // loop). A trail that already completed naturally was saved once and must
  // only be saved again if "Loop forever" resumed it.
  saveActiveFreeRide(): boolean {
    if (this.freeRideSuppressed) return false;
    if (!(this.accumulator.isActive && this.accumulator.kind === "free-ride")) return false;
    const summary = this.accumulator.finish({ completed: false });
    if (!summary) return false;
    this.freeRideSuppressed = true;
    this.freeRideStatus = "idle";
    this.publish(summary);
    return true;
  }

  // Leave modal "Exit without saving" / Cancel-equivalent discard: drop the
  // in-progress capture without writing anything. Already-saved rows stay.
  discardActiveRide(): void {
    const kind = this.accumulator.kind;
    if (!kind) return;
    if (kind === "workout" && this.accumulator.isActive) {
      this.suppressedWorkout = { id: this.workoutId, elapsedS: this.workoutElapsedS };
    }
    if (kind === "free-ride") {
      this.freeRideSuppressed = true;
      this.freeRideStatus = "idle";
    }
    this.accumulator.discard();
  }

  private isSuppressedWorkout(id: string | null, elapsed: number): boolean {
    const suppressed = this.suppressedWorkout;
    if (!suppressed) return false;
    return suppressed.id === id && elapsed + 1 >= suppressed.elapsedS;
  }

  private workoutIdentity(
    state: WorkoutState | null,
    id: string | null,
    context: WorkoutCaptureContext,
  ): RideSummaryIdentity {
    const libraryName = id
      ? context.library?.find((workout) => workout.id === id)?.name ?? null
      : null;
    return {
      kind: "workout",
      workoutId: id,
      workoutName: clean(state?.workoutName) ?? clean(libraryName),
      routeId: context.route?.id ?? null,
      routeName: context.route?.name ?? null,
      gearId: null,
    };
  }

  private publish(summary: ActivitySummaryInput | null): void {
    if (!summary) return;
    try {
      this.options.save(summary);
    } catch (error) {
      // Persistence is best-effort at the capture boundary; a failing save can
      // never be allowed to interrupt ride completion/exit flow.
      console.warn("[caferide] ride summary could not be queued for saving", error);
    }
  }
}
