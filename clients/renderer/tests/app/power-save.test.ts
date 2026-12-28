// Pure main-process display-sleep controller against a mocked powerSaveBlocker:
// single blocker, preference/activity reconciliation, safe errors and dispose.
import { describe, expect, it } from "vitest";
import {
  PREVENT_SLEEP_DURING_RIDES_DEFAULT,
  asRideActive,
  normalizePreventSleepDuringRides,
  parsePreventSleepDuringRides,
} from "../../../desktop/electron/power-contract";
import {
  DISPLAY_SLEEP_BLOCKER_TYPE,
  DisplaySleepController,
  type PowerSaveBlockerLike,
} from "../../../desktop/electron/power-save";

class MockBlocker implements PowerSaveBlockerLike {
  readonly started: Array<{ id: number; type: string }> = [];
  readonly stopped: number[] = [];
  readonly running = new Set<number>();
  startCalls = 0;
  stopCalls = 0;
  nextId = 1;
  failStart: Error | null = null;
  failStop: Error | null = null;
  failIsStarted: Error | null = null;
  reportStarted = true;

  start(type: "prevent-display-sleep"): number {
    this.startCalls++;
    if (this.failStart) throw this.failStart;
    const id = this.nextId++;
    this.started.push({ id, type });
    if (this.reportStarted) this.running.add(id);
    return id;
  }

  stop(id: number): void {
    this.stopCalls++;
    this.stopped.push(id);
    this.running.delete(id);
    if (this.failStop) throw this.failStop;
  }

  isStarted(id: number): boolean {
    if (this.failIsStarted) throw this.failIsStarted;
    return this.running.has(id);
  }

  simulateExternalStop(id: number): void {
    this.running.delete(id);
  }
}

function setup() {
  const blocker = new MockBlocker();
  const logs = { info: [] as string[], warn: [] as string[] };
  const controller = new DisplaySleepController(blocker, {
    logger: {
      info: (message) => logs.info.push(message),
      warn: (message) => logs.warn.push(message),
    },
  });
  return { blocker, logs, controller };
}

describe("display-sleep preference contract helpers", () => {
  it("defaults on, accepts only explicit false and tolerates legacy/corrupt JSON", () => {
    expect(PREVENT_SLEEP_DURING_RIDES_DEFAULT).toBe(true);
    expect(normalizePreventSleepDuringRides(true)).toBe(true);
    expect(normalizePreventSleepDuringRides(false)).toBe(false);
    for (const bad of [undefined, null, 0, 1, "false", "true", {}, []]) {
      expect(normalizePreventSleepDuringRides(bad)).toBe(true);
    }

    expect(parsePreventSleepDuringRides(JSON.stringify({ preventSleepDuringRides: false }))).toBe(
      false,
    );
    expect(parsePreventSleepDuringRides(JSON.stringify({ preventSleepDuringRides: true }))).toBe(
      true,
    );
    for (const json of [
      null,
      undefined,
      "",
      "{oops",
      "null",
      "[]",
      "42",
      JSON.stringify({ hudSize: "compact" }),
      JSON.stringify({ preventSleepDuringRides: "false" }),
    ]) {
      expect(parsePreventSleepDuringRides(json)).toBe(true);
    }
    expect(asRideActive(true)).toBe(true);
    expect(asRideActive(false)).toBe(false);
    for (const bad of [undefined, null, 1, 0, "true", {}, []]) {
      expect(asRideActive(bad)).toBeNull();
    }
  });
});

describe("DisplaySleepController", () => {
  it("starts exactly one prevent-display-sleep blocker while enabled and riding", () => {
    const { blocker, controller, logs } = setup();
    expect(controller.isBlocking()).toBe(false);

    controller.setRideActive(true);
    expect(blocker.started).toEqual([{ id: 1, type: DISPLAY_SLEEP_BLOCKER_TYPE }]);
    expect(blocker.started[0]?.type).toBe("prevent-display-sleep");
    expect(controller.activeBlockerId).toBe(1);
    expect(controller.isBlocking()).toBe(true);
    expect(logs.info.at(-1)).toContain("preventing display sleep");

    // Repeated active updates / preference updates never start a duplicate.
    controller.setRideActive(true);
    controller.setPreferencesJson(JSON.stringify({ preventSleepDuringRides: true }));
    expect(blocker.startCalls).toBe(1);
    expect(blocker.stopped).toEqual([]);
    expect(controller.activeBlockerId).toBe(1);
  });

  it("does not block when the preference is off and honors legacy payloads", () => {
    const { blocker, controller } = setup();
    controller.setPreferencesJson(JSON.stringify({ preventSleepDuringRides: false }));
    expect(controller.isEnabled).toBe(false);
    controller.setRideActive(true);
    expect(blocker.startCalls).toBe(0);
    expect(controller.isBlocking()).toBe(false);

    // Legacy payload without the field defaults back on.
    controller.setPreferencesJson(JSON.stringify({ hudSize: "standard" }));
    expect(controller.isEnabled).toBe(true);
    expect(blocker.startCalls).toBe(1);
    expect(controller.isBlocking()).toBe(true);

    // Corrupt/null payload also falls back to the default (on).
    controller.setPreferencesJson("{broken");
    expect(controller.isEnabled).toBe(true);
    expect(blocker.startCalls).toBe(1);
  });

  it("stops immediately when the preference turns off and restarts when re-enabled mid-ride", () => {
    const { blocker, controller } = setup();
    controller.setRideActive(true);
    expect(controller.activeBlockerId).toBe(1);

    controller.setPreferencesJson(JSON.stringify({ preventSleepDuringRides: false }));
    expect(controller.isBlocking()).toBe(false);
    expect(blocker.stopped).toEqual([1]);
    // Repeating off is a no-op (no duplicate stop calls).
    controller.setPreferencesJson(JSON.stringify({ preventSleepDuringRides: false }));
    controller.setRideActive(false);
    expect(blocker.stopCalls).toBe(1);

    // Re-enabling the preference while idle does not start a blocker.
    controller.setPreferencesJson(JSON.stringify({ preventSleepDuringRides: true }));
    expect(controller.isEnabled).toBe(true);
    expect(blocker.startCalls).toBe(1);
    expect(controller.isBlocking()).toBe(false);

    // Starting a ride now starts one fresh blocker; toggling off stops it
    // immediately while still active and toggling back on restarts it.
    controller.setRideActive(true);
    expect(blocker.startCalls).toBe(2);
    expect(blocker.started.at(-1)).toEqual({ id: 2, type: "prevent-display-sleep" });
    controller.setPreferencesJson(JSON.stringify({ preventSleepDuringRides: false }));
    expect(blocker.stopped).toEqual([1, 2]);
    expect(controller.isBlocking()).toBe(false);
    controller.setPreferencesJson(JSON.stringify({ preventSleepDuringRides: true }));
    expect(blocker.startCalls).toBe(3);
    expect(blocker.started.at(-1)).toEqual({ id: 3, type: "prevent-display-sleep" });
    expect(controller.activeBlockerId).toBe(3);
  });

  it("releases on idle/finish and never double-stops", () => {
    const { blocker, controller } = setup();
    controller.setRideActive(true);
    expect(blocker.startCalls).toBe(1);

    controller.setRideActive(false);
    expect(blocker.stopped).toEqual([1]);
    expect(controller.isBlocking()).toBe(false);
    controller.setRideActive(false);
    controller.setRideActive(true);
    controller.setRideActive(false);
    controller.setRideActive(false);
    expect(blocker.stopped).toEqual([1, 2]);
    expect(blocker.running.size).toBe(0);
  });

  it("disposes safely, releasing the blocker and ignoring later updates", () => {
    const { blocker, controller } = setup();
    controller.setRideActive(true);
    expect(controller.isBlocking()).toBe(true);

    controller.dispose();
    expect(controller.isBlocking()).toBe(false);
    expect(blocker.stopped).toEqual([1]);
    expect(blocker.running.size).toBe(0);

    // Later IPC/preference updates cannot re-arm or re-stop.
    controller.setRideActive(true);
    controller.setEnabled(true);
    controller.setPreferencesJson(JSON.stringify({ preventSleepDuringRides: true }));
    controller.dispose();
    expect(blocker.startCalls).toBe(1);
    expect(blocker.stopCalls).toBe(1);
  });

  it("survives start/stop errors without throwing or leaking tracked state", () => {
    const { blocker, controller, logs } = setup();
    blocker.failStart = new Error("dbus unavailable");
    expect(() => controller.setRideActive(true)).not.toThrow();
    expect(controller.isBlocking()).toBe(false);
    expect(controller.activeBlockerId).toBeNull();
    expect(logs.warn.at(-1)).toContain("dbus unavailable");

    // Retry on a later update succeeds.
    blocker.failStart = null;
    controller.setRideActive(true);
    expect(blocker.startCalls).toBe(2);
    expect(controller.activeBlockerId).toBe(1);

    // Stop errors are logged but tracked state is cleared so a later ride can
    // start a fresh blocker rather than keeping an orphan id.
    blocker.failStop = new Error("already gone");
    expect(() => controller.setRideActive(false)).not.toThrow();
    expect(controller.isBlocking()).toBe(false);
    expect(controller.activeBlockerId).toBeNull();
    expect(logs.warn.at(-1)).toContain("already gone");

    blocker.failStop = null;
    controller.setRideActive(true);
    expect(controller.activeBlockerId).toBe(2);
    expect(blocker.started.map((entry) => entry.id)).toEqual([1, 2]);
  });

  it("rejects invalid ids or a start that immediately reports not started", () => {
    const { blocker, controller, logs } = setup();
    const originalStart = blocker.start.bind(blocker);
    blocker.start = ((type: "prevent-display-sleep") => {
      blocker.startCalls++;
      if (blocker.startCalls === 1) return Number.NaN;
      if (blocker.startCalls === 2) return -1;
      return originalStart(type);
    }) as typeof blocker.start;

    controller.setRideActive(true);
    expect(controller.isBlocking()).toBe(false);
    controller.setRideActive(true);
    expect(controller.isBlocking()).toBe(false);
    expect(logs.warn.length).toBeGreaterThanOrEqual(2);

    // Start returns an id but isStarted says false: stop it and track nothing.
    const second = setup();
    second.blocker.reportStarted = false;
    second.controller.setRideActive(true);
    expect(second.controller.isBlocking()).toBe(false);
    expect(second.blocker.started).toEqual([
      { id: 1, type: "prevent-display-sleep" },
    ]);
    expect(second.blocker.stopped).toEqual([1]);
    expect(second.logs.warn.at(-1)).toContain("did not report started");
  });

  it("recovers if the tracked blocker was stopped externally and recovers isStarted errors", () => {
    const { blocker, controller, logs } = setup();
    controller.setRideActive(true);
    expect(controller.activeBlockerId).toBe(1);

    // External stop: reconcile detects it and replaces with one blocker.
    blocker.simulateExternalStop(1);
    controller.setRideActive(true);
    expect(blocker.started.map((entry) => entry.id)).toEqual([1, 2]);
    expect(controller.activeBlockerId).toBe(2);
    expect(logs.warn.some((line) => line.includes("no longer active"))).toBe(true);

    // isStarted throwing is treated as alive so we never stack duplicates.
    blocker.failIsStarted = new Error("query failed");
    controller.setRideActive(true);
    expect(blocker.startCalls).toBe(2);
    expect(controller.activeBlockerId).toBe(2);
    expect(logs.warn.some((line) => line.includes("query failed"))).toBe(true);
  });

  it("simulates multiple windows / reload cleanly: one blocker, reset releases", () => {
    const { blocker, controller } = setup();
    // Multiple renderer reports of the same active state collapse into one blocker.
    for (const active of [true, true, true]) controller.setRideActive(active);
    expect(blocker.started).toHaveLength(1);
    expect(blocker.running.size).toBe(1);

    // Renderer reload/report reset then a new session starts a fresh blocker.
    controller.setRideActive(false);
    controller.setRideActive(true);
    expect(blocker.started).toHaveLength(2);
    expect(blocker.running.size).toBe(1);
    expect(controller.activeBlockerId).toBe(2);
  });
});
