// @vitest-environment jsdom
// Ride leave / trail-switch guard: pure leave decisions and the shared modal
// controller covering Home/navigation leave plus mid-ride Free Ride trail
// switching (Cancel, Exit without saving, End & Save, no double actions).
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScreenName } from "../../src/app/router";
import {
  RideLeaveController,
  decideRideLeave,
  decideTrailPickerRequest,
  type RideLeaveHost,
} from "../../src/app/ride-leave";
import { Modal } from "../../src/components/modal";

function makeModal(): Modal {
  return new Modal({
    overlay: "end-workout-modal",
    title: "end-workout-title",
    body: "end-workout-body",
  });
}

function makeHost(initial: {
  currentScreen?: ScreenName;
  activeWorkout?: boolean;
  workoutFinished?: boolean;
  savableFreeRide?: boolean;
  pickerOpen?: boolean;
}) {
  const state = {
    currentScreen: initial.currentScreen ?? "ride",
    activeWorkout: initial.activeWorkout ?? false,
    workoutFinished: initial.workoutFinished ?? false,
    savableFreeRide: initial.savableFreeRide ?? false,
    pickerOpen: initial.pickerOpen ?? false,
    savedWorkout: 0,
    savedFreeRide: 0,
    discarded: 0,
    stoppedWorkout: 0,
    clearedErrors: 0,
    navigated: [] as ScreenName[],
    openedPicker: 0,
  };
  const host: RideLeaveHost = {
    currentScreen: () => state.currentScreen,
    hasActiveWorkout: () => state.activeWorkout,
    isWorkoutFinished: () => state.workoutFinished,
    hasSavableFreeRide: () => state.savableFreeRide,
    isPickerOpen: () => state.pickerOpen,
    saveActiveWorkoutRide: () => {
      state.savedWorkout += 1;
      return true;
    },
    saveActiveFreeRide: () => {
      state.savedFreeRide += 1;
      state.savableFreeRide = false;
      return true;
    },
    discardActiveRide: () => {
      state.discarded += 1;
      state.savableFreeRide = false;
      state.activeWorkout = false;
    },
    stopWorkoutForLeave: () => {
      state.stoppedWorkout += 1;
      state.activeWorkout = false;
    },
    clearRideError: () => {
      state.clearedErrors += 1;
    },
    navigate: (target) => {
      state.navigated.push(target);
    },
    openTrailPicker: () => {
      state.openedPicker += 1;
      state.pickerOpen = true;
    },
  };
  return { state, host };
}

function button(id: string): HTMLButtonElement {
  const el = document.querySelector<HTMLButtonElement>(`#${id}`);
  if (!el) throw new Error(`missing modal button #${id}`);
  return el;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("ride leave policy", () => {
  const base = {
    isOnRideScreen: true,
    target: "home" as ScreenName,
    freeRide: false,
    hasActiveWorkout: false,
    workoutFinished: false,
    hasSavableFreeRide: false,
  };

  it("allows navigation when nothing needs saving or ending", () => {
    expect(decideRideLeave(base)).toEqual({ action: "allow" });
    expect(decideRideLeave({ ...base, target: "workouts" })).toEqual({ action: "allow" });
    // A completed Free Ride no longer counts as savable.
    expect(decideRideLeave({ ...base, hasSavableFreeRide: false })).toEqual({
      action: "allow",
    });
  });

  it("prompts for active workouts on leave or Free Ride entry and marks finished ones", () => {
    expect(
      decideRideLeave({ ...base, hasActiveWorkout: true }),
    ).toEqual({ action: "prompt", rideKind: "workout", finishedWorkout: false });
    expect(
      decideRideLeave({ ...base, hasActiveWorkout: true, workoutFinished: true }),
    ).toEqual({ action: "prompt", rideKind: "workout", finishedWorkout: true });
    // Entering Free Ride while a workout is active still ends the workout.
    expect(
      decideRideLeave({
        ...base,
        isOnRideScreen: false,
        target: "ride",
        freeRide: true,
        hasActiveWorkout: true,
      }),
    ).toEqual({ action: "prompt", rideKind: "workout", finishedWorkout: false });
  });

  it("prompts only for savable Free Rides when leaving the ride screen", () => {
    expect(
      decideRideLeave({ ...base, hasSavableFreeRide: true }),
    ).toEqual({ action: "prompt", rideKind: "free-ride", finishedWorkout: false });
    // A workout leave takes priority over a Free Ride capture.
    expect(
      decideRideLeave({
        ...base,
        hasActiveWorkout: true,
        hasSavableFreeRide: true,
      }),
    ).toEqual({ action: "prompt", rideKind: "workout", finishedWorkout: false });
    // Staying on the ride screen with no active workout is not a leave.
    expect(
      decideRideLeave({ ...base, target: "ride", hasSavableFreeRide: true }),
    ).toEqual({ action: "allow" });
  });

  it("decides trail picker requests by picker state and savable Free Ride", () => {
    expect(decideTrailPickerRequest({ pickerOpen: true, hasSavableFreeRide: true })).toBe(
      "ignore",
    );
    expect(decideTrailPickerRequest({ pickerOpen: true, hasSavableFreeRide: false })).toBe(
      "ignore",
    );
    expect(decideTrailPickerRequest({ pickerOpen: false, hasSavableFreeRide: true })).toBe(
      "prompt",
    );
    expect(decideTrailPickerRequest({ pickerOpen: false, hasSavableFreeRide: false })).toBe(
      "open",
    );
  });
});

describe("RideLeaveController navigation guard", () => {
  it("cancel keeps riding without saving, discarding or navigating", () => {
    const modal = makeModal();
    const { state, host } = makeHost({ savableFreeRide: true });
    const controller = new RideLeaveController(modal, host);

    expect(controller.beforeNavigate("home", false)).toBe(false);
    expect(modal.isOpen).toBe(true);
    expect(document.querySelector("#end-workout-title")?.textContent).toBe("End Free Ride?");
    expect(button("end-workout-cancel").textContent).toBe("Cancel");
    expect(button("end-workout-discard").textContent).toBe("Exit without saving");
    expect(button("end-workout-confirm").textContent).toBe("End & Save");

    button("end-workout-cancel").click();
    expect(modal.isOpen).toBe(false);
    expect(state.savedFreeRide).toBe(0);
    expect(state.discarded).toBe(0);
    expect(state.navigated).toEqual([]);
    expect(state.savableFreeRide).toBe(true);
  });

  it("Exit without saving discards once then navigates", () => {
    const modal = makeModal();
    const { state, host } = makeHost({ savableFreeRide: true });
    const controller = new RideLeaveController(modal, host);

    expect(controller.beforeNavigate("home", false)).toBe(false);
    button("end-workout-discard").click();
    expect(modal.isOpen).toBe(false);
    expect(state.discarded).toBe(1);
    expect(state.savedFreeRide).toBe(0);
    expect(state.navigated).toEqual(["home"]);

    // Repeated click on the stale hidden button cannot double-discard/navigate.
    button("end-workout-discard").click();
    expect(state.discarded).toBe(1);
    expect(state.navigated).toEqual(["home"]);
  });

  it("End & Save saves once, clears errors then navigates", () => {
    const modal = makeModal();
    const { state, host } = makeHost({ savableFreeRide: true });
    const controller = new RideLeaveController(modal, host);

    expect(controller.beforeNavigate("home", false)).toBe(false);
    button("end-workout-confirm").click();
    expect(modal.isOpen).toBe(false);
    expect(state.savedFreeRide).toBe(1);
    expect(state.discarded).toBe(0);
    expect(state.navigated).toEqual(["home"]);
    expect(state.clearedErrors).toBe(1);

    button("end-workout-confirm").click();
    expect(state.savedFreeRide).toBe(1);
    expect(state.navigated).toEqual(["home"]);
  });

  it("keeps active-workout leave behavior and finished-workout modal", () => {
    const modal = makeModal();
    const unfinished = makeHost({ activeWorkout: true });
    let controller = new RideLeaveController(modal, unfinished.host);
    expect(controller.beforeNavigate("home", false)).toBe(false);
    expect(document.querySelector("#end-workout-title")?.textContent).toBe("End workout?");
    expect(button("end-workout-confirm").textContent).toBe("End & Save");
    button("end-workout-confirm").click();
    expect(unfinished.state.savedWorkout).toBe(1);
    expect(unfinished.state.stoppedWorkout).toBe(1);
    expect(unfinished.state.navigated).toEqual(["home"]);

    document.body.innerHTML = "";
    const finishedModal = makeModal();
    const finished = makeHost({ activeWorkout: true, workoutFinished: true });
    controller = new RideLeaveController(finishedModal, finished.host);
    expect(controller.beforeNavigate("home", false)).toBe(false);
    expect(document.querySelector("#end-workout-title")?.textContent).toBe("Leave ride?");
    expect(document.querySelector("#end-workout-discard")).toBeNull();
    expect(button("end-workout-confirm").textContent).toBe("Leave");
    button("end-workout-confirm").click();
    expect(finished.state.savedWorkout).toBe(1);
    expect(finished.state.discarded).toBe(0);
    expect(finished.state.stoppedWorkout).toBe(1);
    expect(finished.state.navigated).toEqual(["home"]);
  });

  it("allows normal navigation when no ride needs guarding", () => {
    const modal = makeModal();
    const { state, host } = makeHost({ savableFreeRide: false });
    const controller = new RideLeaveController(modal, host);
    expect(controller.beforeNavigate("home", false)).toBe(true);
    expect(modal.isOpen).toBe(false);
    expect(state.navigated).toEqual([]);
  });
});

describe("RideLeaveController trail picker guard", () => {
  it("opens the picker without prompting when no ride is savable or picker is open", () => {
    const modal = makeModal();
    const completed = makeHost({ savableFreeRide: false });
    const controller = new RideLeaveController(modal, completed.host);
    expect(controller.requestTrailPicker()).toBe(true);
    expect(modal.isOpen).toBe(false);
    expect(completed.state.openedPicker).toBe(1);
    expect(completed.state.savedFreeRide).toBe(0);
    expect(completed.state.discarded).toBe(0);

    const alreadyOpen = makeHost({ pickerOpen: true, savableFreeRide: true });
    const openController = new RideLeaveController(modal, alreadyOpen.host);
    expect(openController.requestTrailPicker()).toBe(false);
    expect(modal.isOpen).toBe(false);
    expect(alreadyOpen.state.openedPicker).toBe(0);
    expect(alreadyOpen.state.savedFreeRide).toBe(0);
    expect(alreadyOpen.state.discarded).toBe(0);
  });

  it("mid-ride request opens the leave dialog and Cancel keeps riding", () => {
    const modal = makeModal();
    const { state, host } = makeHost({ savableFreeRide: true });
    const controller = new RideLeaveController(modal, host);

    expect(controller.requestTrailPicker()).toBe(false);
    expect(modal.isOpen).toBe(true);
    expect(document.querySelector("#end-workout-title")?.textContent).toBe("End Free Ride?");
    expect(button("end-workout-cancel").textContent).toBe("Cancel");
    expect(button("end-workout-discard").textContent).toBe("Exit without saving");
    expect(button("end-workout-confirm").textContent).toBe("End & Save");

    button("end-workout-cancel").click();
    expect(modal.isOpen).toBe(false);
    expect(state.openedPicker).toBe(0);
    expect(state.savedFreeRide).toBe(0);
    expect(state.discarded).toBe(0);
    expect(state.navigated).toEqual([]);
    expect(state.savableFreeRide).toBe(true);

    // The guard works again after Cancel.
    expect(controller.requestTrailPicker()).toBe(false);
    expect(modal.isOpen).toBe(true);
  });

  it("Exit without saving discards then opens the picker without navigating", () => {
    const modal = makeModal();
    const { state, host } = makeHost({ savableFreeRide: true });
    const order: string[] = [];
    const originalDiscard = host.discardActiveRide;
    host.discardActiveRide = () => {
      order.push("discard");
      originalDiscard();
    };
    const originalOpen = host.openTrailPicker;
    host.openTrailPicker = () => {
      order.push("open");
      originalOpen();
    };
    const controller = new RideLeaveController(modal, host);

    expect(controller.requestTrailPicker()).toBe(false);
    button("end-workout-discard").click();
    expect(order).toEqual(["discard", "open"]);
    expect(modal.isOpen).toBe(false);
    expect(state.discarded).toBe(1);
    expect(state.openedPicker).toBe(1);
    expect(state.savedFreeRide).toBe(0);
    expect(state.navigated).toEqual([]);

    button("end-workout-discard").click();
    expect(state.discarded).toBe(1);
    expect(state.openedPicker).toBe(1);
  });

  it("End & Save saves exactly once then opens the picker without navigating", () => {
    const modal = makeModal();
    const { state, host } = makeHost({ savableFreeRide: true });
    const order: string[] = [];
    const originalSave = host.saveActiveFreeRide;
    host.saveActiveFreeRide = () => {
      order.push("save");
      return originalSave();
    };
    const originalOpen = host.openTrailPicker;
    host.openTrailPicker = () => {
      order.push("open");
      originalOpen();
    };
    const controller = new RideLeaveController(modal, host);

    expect(controller.requestTrailPicker()).toBe(false);
    button("end-workout-confirm").click();
    expect(order).toEqual(["save", "open"]);
    expect(modal.isOpen).toBe(false);
    expect(state.savedFreeRide).toBe(1);
    expect(state.discarded).toBe(0);
    expect(state.openedPicker).toBe(1);
    expect(state.navigated).toEqual([]);
    expect(state.savableFreeRide).toBe(false);

    // Second click (e.g. stale DOM button) cannot save/open/navigate again.
    button("end-workout-confirm").click();
    expect(state.savedFreeRide).toBe(1);
    expect(state.openedPicker).toBe(1);
    expect(state.navigated).toEqual([]);

    // Selecting another trail leaves the picker and starts a new capture; a
    // later mid-ride request prompts again for the new ride.
    state.pickerOpen = false;
    state.savableFreeRide = true;
    expect(controller.requestTrailPicker()).toBe(false);
    expect(modal.isOpen).toBe(true);
    expect(state.savedFreeRide).toBe(1);
  });

  it("ignores repeated requests while a prompt is pending", () => {
    const modal = makeModal();
    const { state, host } = makeHost({ savableFreeRide: true });
    const controller = new RideLeaveController(modal, host);
    expect(controller.requestTrailPicker()).toBe(false);
    expect(controller.requestTrailPicker()).toBe(false);
    expect(controller.beforeNavigate("home", false)).toBe(false);
    button("end-workout-confirm").click();
    expect(state.savedFreeRide).toBe(1);
    expect(state.openedPicker).toBe(1);
    expect(state.navigated).toEqual([]);
  });
});
