// Ride leave / trail-switch guard: pure decisions for when a navigation or
// picker request must prompt, plus the modal controller shared by Home/nav
// leaving and mid-ride Free Ride trail switching. Keeps the modal flow
// deterministic (one pending action, save/discard once) and testable without
// booting the whole dashboard.
import type { Modal } from "../components/modal";
import type { ScreenName } from "./router";

export type RideLeaveKind = "workout" | "free-ride";

export interface RideLeaveState {
  isOnRideScreen: boolean;
  target: ScreenName;
  freeRide: boolean;
  hasActiveWorkout: boolean;
  workoutFinished: boolean;
  hasSavableFreeRide: boolean;
}

export type RideLeaveDecision =
  | { action: "allow" }
  | { action: "prompt"; rideKind: RideLeaveKind; finishedWorkout: boolean };

export function decideRideLeave(state: RideLeaveState): RideLeaveDecision {
  const leavingRide = state.isOnRideScreen && state.target !== "ride";
  const workoutNeedsEnd = (leavingRide || state.freeRide) && state.hasActiveWorkout;
  if (workoutNeedsEnd) {
    return {
      action: "prompt",
      rideKind: "workout",
      finishedWorkout: state.workoutFinished,
    };
  }
  // Leaving an in-progress Free Ride via Home/navigation asks before
  // discarding; a completed trail has already been saved and leaves directly.
  if (leavingRide && state.hasSavableFreeRide) {
    return { action: "prompt", rideKind: "free-ride", finishedWorkout: false };
  }
  return { action: "allow" };
}

export interface TrailPickerGuardState {
  pickerOpen: boolean;
  hasSavableFreeRide: boolean;
}

export type TrailPickerGuardDecision = "ignore" | "prompt" | "open";

export function decideTrailPickerRequest(
  state: TrailPickerGuardState,
): TrailPickerGuardDecision {
  if (state.pickerOpen) return "ignore";
  if (state.hasSavableFreeRide) return "prompt";
  return "open";
}

export type PendingRideLeave =
  | {
      kind: "navigation";
      target: ScreenName;
      freeRide: boolean;
      rideKind: RideLeaveKind;
      finishedWorkout: boolean;
    }
  | {
      kind: "trail-picker";
      rideKind: "free-ride";
    };

export interface RideLeaveHost {
  currentScreen(): ScreenName;
  hasActiveWorkout(): boolean;
  isWorkoutFinished(): boolean;
  hasSavableFreeRide(): boolean;
  isPickerOpen(): boolean;
  saveActiveWorkoutRide(): boolean;
  saveActiveFreeRide(): boolean;
  discardActiveRide(): void;
  stopWorkoutForLeave(): void;
  clearRideError(): void;
  navigate(target: ScreenName): void;
  openTrailPicker(): void;
}

const LOCAL_SAVE_NOTE = "Your ride summary is saved locally on this computer.";

export class RideLeaveController {
  private pending: PendingRideLeave | null = null;

  private readonly onCancel = (): void => this.cancel();
  private readonly onConfirm = (): void => this.finish(true);
  private readonly onDiscard = (): void => this.finish(false);

  constructor(
    private readonly modal: Modal,
    private readonly host: RideLeaveHost,
  ) {}

  get isModalOpen(): boolean {
    return this.modal.isOpen;
  }

  beforeNavigate(target: ScreenName, freeRide: boolean): boolean {
    if (this.pending !== null) return false;
    const decision = decideRideLeave({
      isOnRideScreen: this.host.currentScreen() === "ride",
      target,
      freeRide,
      hasActiveWorkout: this.host.hasActiveWorkout(),
      workoutFinished: this.host.isWorkoutFinished(),
      hasSavableFreeRide: this.host.hasSavableFreeRide(),
    });
    if (decision.action === "allow") return true;
    this.openModal({
      kind: "navigation",
      target,
      freeRide,
      rideKind: decision.rideKind,
      finishedWorkout: decision.finishedWorkout,
    });
    return false;
  }

  // In-game Trails / Choose trail request: prompt before discarding an
  // in-progress Free Ride; completed/no-ride states open the picker directly.
  requestTrailPicker(): boolean {
    if (this.pending !== null) return false;
    const decision = decideTrailPickerRequest({
      pickerOpen: this.host.isPickerOpen(),
      hasSavableFreeRide: this.host.hasSavableFreeRide(),
    });
    if (decision === "ignore") return false;
    if (decision === "open") {
      this.host.openTrailPicker();
      return true;
    }
    this.openModal({ kind: "trail-picker", rideKind: "free-ride" });
    return false;
  }

  cancel(): void {
    this.pending = null;
    this.modal.close();
  }

  private openModal(next: PendingRideLeave): void {
    this.pending = next;
    if (next.rideKind === "workout" && next.finishedWorkout) {
      // Completed workouts are saved automatically when the runner finishes;
      // leaving must not pretend it can discard or re-save the same ride.
      this.modal.open({
        title: "Leave ride?",
        body: "Your workout is complete and saved to ride history.",
        note: LOCAL_SAVE_NOTE,
        buttons: [
          { id: "end-workout-cancel", label: "Cancel", onClick: this.onCancel },
          {
            id: "end-workout-confirm",
            label: "Leave",
            variant: "primary",
            onClick: this.onConfirm,
          },
        ],
        onDismiss: this.onCancel,
      });
      return;
    }

    const freeRide = next.rideKind === "free-ride";
    this.modal.open({
      title: freeRide ? "End Free Ride?" : "End workout?",
      body: freeRide
        ? "Save this Free Ride before leaving? Rides left without saving are not added to history."
        : "Save this workout before leaving? Unfinished workouts are only kept if you choose End & Save.",
      note: LOCAL_SAVE_NOTE,
      buttons: [
        { id: "end-workout-cancel", label: "Cancel", onClick: this.onCancel },
        {
          id: "end-workout-discard",
          label: "Exit without saving",
          variant: "discard",
          onClick: this.onDiscard,
        },
        {
          id: "end-workout-confirm",
          label: "End & Save",
          variant: "primary",
          onClick: this.onConfirm,
        },
      ],
      onDismiss: this.onCancel,
    });
  }

  private finish(save: boolean): void {
    const next = this.pending;
    this.pending = null;
    this.modal.close();
    if (!next) return;

    if (save) {
      if (next.rideKind === "workout") this.host.saveActiveWorkoutRide();
      else this.host.saveActiveFreeRide();
    } else {
      this.host.discardActiveRide();
    }

    if (next.rideKind === "workout") {
      // End the workout and clear local state optimistically so the
      // destination screen never flashes the old workout panel while the
      // server's Idle state is in flight.
      this.host.stopWorkoutForLeave();
    }
    this.host.clearRideError();

    if (next.kind === "navigation") this.host.navigate(next.target);
    else this.host.openTrailPicker();
  }
}
