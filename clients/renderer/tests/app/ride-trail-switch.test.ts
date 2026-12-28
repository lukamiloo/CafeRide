// @vitest-environment jsdom
// Integration coverage for the Free Ride trail-switch leave guard: the real
// RideScreen/FreeRideFlow/PixelTrail stack with the shared Modal and the
// RideLeaveController. Verifies Trails clicks prompt mid-ride, Cancel keeps
// riding, Exit/End & Save open the picker without navigating or double-saving,
// completed trails open the picker directly, and Home still guards leaving.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ActivitySummaryInput } from "../../../desktop/electron/activity-contract";
import {
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_IDLE,
  type TelemetryClient,
} from "@caferide/core";
import { RideLeaveController, type RideLeaveHost } from "../../src/app/ride-leave";
import type { ScreenName } from "../../src/app/router";
import { AppStore } from "../../src/app/store";
import { Modal } from "../../src/components/modal";
import { RideScreen } from "../../src/screens/ride";

function fakeContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const target: Record<PropertyKey, unknown> = { canvas };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (prop === "measureText") return () => ({ width: 0 });
      if (
        prop === "createLinearGradient" ||
        prop === "createRadialGradient" ||
        prop === "createPattern"
      ) {
        return () => ({ addColorStop() {} });
      }
      if (prop === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
      if (prop === "setTransform") {
        const fn = () => {};
        t[prop] = fn;
        return fn;
      }
      const fn = () => {};
      t[prop] = fn;
      return fn;
    },
    set(t, prop, value) {
      t[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

function button(root: ParentNode, selector: string): HTMLButtonElement {
  const el = root.querySelector<HTMLButtonElement>(selector);
  if (!el) throw new Error(`missing button ${selector}`);
  return el;
}

function modalButton(id: string): HTMLButtonElement {
  const el = document.querySelector<HTMLButtonElement>(`#${id}`);
  if (!el) throw new Error(`missing modal button #${id}`);
  return el;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

interface Harness {
  store: AppStore;
  ride: RideScreen;
  leave: RideLeaveController;
  modal: Modal;
  currentScreen: () => ScreenName;
  navigated: ScreenName[];
  recorded: ActivitySummaryInput[];
  rideSaved: string[];
  client: TelemetryClient;
  pickTrail(index?: number): string;
  finishCurrentTrail(): void;
}

function makeHarness(): Harness {
  const recorded: ActivitySummaryInput[] = [];
  const rideSaved: string[] = [];
  const record = vi.fn(async (summary: ActivitySummaryInput) => {
    recorded.push(summary);
    return { ok: true as const, activity: { id: summary.id } };
  });
  const bridge = {
    activities: { record },
    showHud: vi.fn(),
    hideHud: vi.fn(),
    setHudRideState: vi.fn(),
    setHudIncline: vi.fn(),
  };
  (window as unknown as { caferide: unknown }).caferide = bridge;

  const store = new AppStore();
  const modal = new Modal({
    overlay: "end-workout-modal",
    title: "end-workout-title",
    body: "end-workout-body",
  });

  const client = {
    sendSetTargetPower: vi.fn(),
    sendSetTrainerSimGrade: vi.fn(),
    stopWorkout: vi.fn(),
    setWorkoutPaused: vi.fn(),
    startWorkout: vi.fn(),
  } as unknown as TelemetryClient;

  let currentScreen: ScreenName = "ride";
  const navigated: ScreenName[] = [];
  let rideScreen!: RideScreen;
  let leave!: RideLeaveController;

  const navigate = (target: ScreenName): void => {
    navigated.push(target);
    currentScreen = target;
    if (target !== "ride") rideScreen.onHide();
  };

  rideScreen = new RideScreen(store, client, {
    onHome: () => {
      if (leave.beforeNavigate("home", false)) navigate("home");
    },
    onRequestTrailPicker: () => {
      leave.requestTrailPicker();
    },
    onRideSaved: (activity) => {
      rideSaved.push(activity.id);
    },
  });
  document.body.append(rideScreen.el);

  const host: RideLeaveHost = {
    currentScreen: () => currentScreen,
    hasActiveWorkout: () => {
      const ws = store.state.workoutState;
      return ws !== null && ws.status !== WORKOUT_STATUS_IDLE;
    },
    isWorkoutFinished: () =>
      store.state.workoutState?.status === WORKOUT_STATUS_FINISHED,
    hasSavableFreeRide: () => rideScreen.hasSavableFreeRide(),
    isPickerOpen: () => rideScreen.isTrailPickerOpen(),
    saveActiveWorkoutRide: () => rideScreen.saveActiveWorkoutRide(),
    saveActiveFreeRide: () => rideScreen.saveActiveFreeRide(),
    discardActiveRide: () => rideScreen.discardActiveRide(),
    stopWorkoutForLeave: () => {
      client.stopWorkout();
      store.update({ workoutState: null });
    },
    clearRideError: () => rideScreen.clearError(),
    navigate,
    openTrailPicker: () => rideScreen.openTrailPicker(),
  };
  leave = new RideLeaveController(modal, host);
  rideScreen.onShow();

  const pickTrail = (index = 0): string => {
    const cards = [...rideScreen.el.querySelectorAll<HTMLButtonElement>(".trail-choice")];
    const card = cards[index];
    if (!card) throw new Error(`missing trail card ${index}`);
    card.click();
    return card.dataset.trail ?? "";
  };

  const finishCurrentTrail = (): void => {
    const flow = (rideScreen as unknown as {
      freeRide: { pixelTrail: Record<string, unknown> };
    }).freeRide;
    const pt = flow.pixelTrail as unknown as {
      session: { complete(): unknown };
      completeTrail(info: unknown): void;
    };
    const finalInfo = pt.session.complete();
    pt.completeTrail(finalInfo);
  };

  return {
    store,
    ride: rideScreen,
    leave,
    modal,
    currentScreen: () => currentScreen,
    navigated,
    recorded,
    rideSaved,
    client,
    pickTrail,
    finishCurrentTrail,
  };
}

let harness: Harness | null = null;
let modalInstance: Modal | null = null;

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  vi.stubGlobal("ResizeObserver", class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  });
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return fakeContext(this);
  } as unknown as HTMLCanvasElement["getContext"]);
  Object.defineProperty(window, "caferide", { configurable: true, writable: true, value: undefined });
});

afterEach(() => {
  harness?.ride.dispose();
  harness?.store.dispose();
  harness?.leave.cancel();
  harness = null;
  modalInstance?.el.remove();
  modalInstance = null;
  document.body.innerHTML = "";
  delete (window as unknown as { caferide?: unknown }).caferide;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function startRide(h: Harness, index = 0): string {
  return h.pickTrail(index);
}

describe("Free Ride mid-ride trail switch guard", () => {
  it("Trails click mid-ride opens the end/leave prompt and Cancel keeps riding", () => {
    harness = makeHarness();
    modalInstance = harness.modal;
    const h = harness;
    startRide(h);
    expect(h.ride.hasSavableFreeRide()).toBe(true);
    expect(h.modal.isOpen).toBe(false);

    button(h.ride.el, "#trail-trails-btn").click();
    expect(h.modal.isOpen).toBe(true);
    expect(document.querySelector("#end-workout-title")?.textContent).toBe("End Free Ride?");
    expect(modalButton("end-workout-cancel").textContent).toBe("Cancel");
    expect(modalButton("end-workout-discard").textContent).toBe("Exit without saving");
    expect(modalButton("end-workout-confirm").textContent).toBe("End & Save");
    // Still on the ride/game, picker not shown, capture untouched.
    expect(h.ride.el.classList.contains("trail-picking")).toBe(false);
    expect(button(h.ride.el, "#trail-picker").hidden).toBe(true);
    expect(h.ride.hasSavableFreeRide()).toBe(true);
    expect(h.recorded).toHaveLength(0);
    expect(h.navigated).toEqual([]);

    modalButton("end-workout-cancel").click();
    expect(h.modal.isOpen).toBe(false);
    expect(h.ride.hasSavableFreeRide()).toBe(true);
    expect(button(h.ride.el, "#free-ride-trail").hidden).toBe(false);
    expect(button(h.ride.el, "#trail-picker").hidden).toBe(true);
    expect(h.recorded).toHaveLength(0);
    expect(h.navigated).toEqual([]);
  }, 20_000);

  it("Exit without saving discards the capture then opens the trail picker", () => {
    harness = makeHarness();
    modalInstance = harness.modal;
    const h = harness;
    startRide(h, 0);

    button(h.ride.el, "#trail-trails-btn").click();
    expect(h.modal.isOpen).toBe(true);
    modalButton("end-workout-discard").click();

    expect(h.modal.isOpen).toBe(false);
    expect(h.ride.hasSavableFreeRide()).toBe(false);
    expect(h.recorded).toHaveLength(0);
    expect(h.rideSaved).toHaveLength(0);
    expect(h.navigated).toEqual([]);
    expect(h.ride.el.classList.contains("trail-picking")).toBe(true);
    expect(button(h.ride.el, "#trail-picker").hidden).toBe(false);
    expect(button(h.ride.el, "#free-ride-trail").hidden).toBe(true);

    // Starting another trail begins a fresh capture.
    h.pickTrail(1);
    expect(h.ride.hasSavableFreeRide()).toBe(true);
    expect(h.recorded).toHaveLength(0);
  }, 20_000);

  it("End & Save saves once, opens the picker without navigating, and the next trail is fresh", async () => {
    harness = makeHarness();
    modalInstance = harness.modal;
    const h = harness;
    const firstTrail = startRide(h, 0);

    button(h.ride.el, "#trail-trails-btn").click();
    modalButton("end-workout-confirm").click();

    expect(h.modal.isOpen).toBe(false);
    expect(h.ride.hasSavableFreeRide()).toBe(false);
    expect(h.navigated).toEqual([]);
    expect(h.ride.el.classList.contains("trail-picking")).toBe(true);
    expect(button(h.ride.el, "#trail-picker").hidden).toBe(false);
    expect(button(h.ride.el, "#free-ride-trail").hidden).toBe(true);
    expect(h.recorded).toHaveLength(1);
    expect(h.recorded[0]).toMatchObject({
      routeId: firstTrail,
      summary: { kind: "free-ride", completed: false },
    });

    await flushMicrotasks();
    expect(h.rideSaved).toHaveLength(1);

    // Stale clicks / signals cannot double-save or navigate away; the picker
    // remains open and selecting another trail starts a distinct new activity.
    h.leave.requestTrailPicker();
    expect(h.modal.isOpen).toBe(false);
    expect(h.recorded).toHaveLength(1);

    const secondTrail = startRide(h, 1);
    expect(secondTrail).not.toBe(firstTrail);
    expect(h.ride.hasSavableFreeRide()).toBe(true);
    button(h.ride.el, "#trail-trails-btn").click();
    expect(h.modal.isOpen).toBe(true);
    modalButton("end-workout-confirm").click();
    expect(h.recorded).toHaveLength(2);
    expect(h.recorded[1]).toMatchObject({
      routeId: secondTrail,
      summary: { kind: "free-ride", completed: false },
    });
    expect(h.recorded[1].id).not.toBe(h.recorded[0].id);
    expect(h.navigated).toEqual([]);
    await flushMicrotasks();
    expect(h.rideSaved).toHaveLength(2);
  }, 20_000);

  it("a naturally finished trail Choose trail opens the picker without prompting", async () => {
    harness = makeHarness();
    modalInstance = harness.modal;
    const h = harness;
    const trailId = startRide(h, 0);
    h.finishCurrentTrail();

    expect(h.ride.hasSavableFreeRide()).toBe(false);
    expect(h.recorded).toHaveLength(1);
    expect(h.recorded[0]).toMatchObject({
      routeId: trailId,
      summary: { kind: "free-ride", completed: true },
    });
    await flushMicrotasks();

    button(h.ride.el, "#trail-finish-trails").click();
    expect(h.modal.isOpen).toBe(false);
    expect(h.navigated).toEqual([]);
    expect(h.recorded).toHaveLength(1);
    expect(h.ride.el.classList.contains("trail-picking")).toBe(true);
    expect(button(h.ride.el, "#trail-picker").hidden).toBe(false);
    expect(h.rideSaved).toHaveLength(1);

    // Ride again / new trail still starts a fresh ride after the completion.
    h.pickTrail(1);
    expect(h.ride.hasSavableFreeRide()).toBe(true);
    expect(h.recorded).toHaveLength(1);
  }, 20_000);

  it("keeps the normal Home leave guard working mid-ride", () => {
    harness = makeHarness();
    modalInstance = harness.modal;
    const h = harness;
    const trailId = startRide(h, 0);

    button(h.ride.el, "#trail-home-btn").click();
    expect(h.modal.isOpen).toBe(true);
    expect(document.querySelector("#end-workout-title")?.textContent).toBe("End Free Ride?");
    expect(h.currentScreen()).toBe("ride");
    expect(h.navigated).toEqual([]);
    modalButton("end-workout-cancel").click();
    expect(h.modal.isOpen).toBe(false);
    expect(h.currentScreen()).toBe("ride");
    expect(h.ride.hasSavableFreeRide()).toBe(true);
    expect(h.recorded).toHaveLength(0);

    button(h.ride.el, "#trail-home-btn").click();
    modalButton("end-workout-confirm").click();
    expect(h.currentScreen()).toBe("home");
    expect(h.navigated).toEqual(["home"]);
    expect(h.recorded).toHaveLength(1);
    expect(h.recorded[0]).toMatchObject({
      routeId: trailId,
      summary: { kind: "free-ride", completed: false },
    });
    expect(h.ride.hasSavableFreeRide()).toBe(false);
  }, 20_000);
});
