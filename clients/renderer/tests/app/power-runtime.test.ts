// Main-process power runtime with mocked powerSaveBlocker + IPC hub: narrow
// active-ride channel, preference JSON updates, renderer reset and dispose.
import { describe, expect, it } from "vitest";
import { POWER_CHANNELS } from "../../../desktop/electron/power-contract";
import {
  createPowerRuntime,
  type PowerIpcListener,
  type PowerIpcLike,
} from "../../../desktop/electron/power-runtime";
import type { PowerSaveBlockerLike } from "../../../desktop/electron/power-save";

class FakeIpc implements PowerIpcLike {
  private readonly listeners = new Map<string, Set<PowerIpcListener>>();
  on(channel: string, listener: PowerIpcListener): void {
    const set = this.listeners.get(channel) ?? new Set<PowerIpcListener>();
    set.add(listener);
    this.listeners.set(channel, set);
  }
  removeListener(channel: string, listener: PowerIpcListener): void {
    this.listeners.get(channel)?.delete(listener);
  }
  listenerCount(channel: string): number {
    return this.listeners.get(channel)?.size ?? 0;
  }
  emit(channel: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(channel) ?? [])]) {
      listener({}, ...args);
    }
  }
}

class MockPowerSaveBlocker implements PowerSaveBlockerLike {
  readonly started: Array<{ id: number; type: string }> = [];
  readonly stopped: number[] = [];
  readonly running = new Set<number>();
  private nextId = 1;

  start(type: "prevent-display-sleep"): number {
    const id = this.nextId++;
    this.started.push({ id, type });
    this.running.add(id);
    return id;
  }
  stop(id: number): void {
    this.stopped.push(id);
    this.running.delete(id);
  }
  isStarted(id: number): boolean {
    return this.running.has(id);
  }
}

function setup() {
  const ipc = new FakeIpc();
  const blocker = new MockPowerSaveBlocker();
  const runtime = createPowerRuntime({ blocker, ipc });
  return { ipc, blocker, runtime };
}

describe("createPowerRuntime main-process wiring", () => {
  it("starts on ride-active true, ignores malformed payloads and stops on false", () => {
    const { ipc, blocker, runtime } = setup();
    expect(ipc.listenerCount(POWER_CHANNELS.rideActive)).toBe(1);

    // Malformed payloads are ignored.
    for (const bad of ["true", 1, 0, null, undefined, {}]) {
      ipc.emit(POWER_CHANNELS.rideActive, bad);
    }
    expect(blocker.started).toEqual([]);

    ipc.emit(POWER_CHANNELS.rideActive, true);
    expect(blocker.started).toEqual([{ id: 1, type: "prevent-display-sleep" }]);
    expect(runtime.controller.isBlocking()).toBe(true);

    // Duplicate true keeps a single blocker.
    ipc.emit(POWER_CHANNELS.rideActive, true);
    expect(blocker.started).toHaveLength(1);

    ipc.emit(POWER_CHANNELS.rideActive, false);
    expect(blocker.stopped).toEqual([1]);
    expect(runtime.controller.isBlocking()).toBe(false);
    expect(blocker.running.size).toBe(0);
  });

  it("applies preference JSON updates live, including mid-ride toggle-off/on", () => {
    const { ipc, blocker, runtime } = setup();
    runtime.applyPreferencesJson(JSON.stringify({ preventSleepDuringRides: false }));
    ipc.emit(POWER_CHANNELS.rideActive, true);
    expect(blocker.started).toEqual([]);

    // Toggling on mid-ride starts immediately because active=true is remembered.
    runtime.applyPreferencesJson(JSON.stringify({ preventSleepDuringRides: true }));
    expect(blocker.started).toHaveLength(1);

    // Toggling off stops immediately.
    runtime.applyPreferencesJson(JSON.stringify({ preventSleepDuringRides: false }));
    expect(blocker.stopped).toEqual([1]);
    expect(blocker.running.size).toBe(0);

    // Legacy/missing field defaults back to enabled.
    runtime.applyPreferencesJson(JSON.stringify({ hudSize: "compact" }));
    expect(blocker.started).toHaveLength(2);
    expect(runtime.controller.isBlocking()).toBe(true);
  });

  it("resets ride activity on renderer reload/close without losing the preference", () => {
    const { ipc, blocker, runtime } = setup();
    runtime.applyPreferencesJson(JSON.stringify({ preventSleepDuringRides: false }));
    ipc.emit(POWER_CHANNELS.rideActive, true);
    // Preference off: nothing starts. Reset is a safe no-op.
    runtime.resetRideActivity();
    expect(blocker.started).toEqual([]);

    runtime.applyPreferencesJson(JSON.stringify({ preventSleepDuringRides: true }));
    runtime.resetRideActivity();
    expect(blocker.started).toEqual([]);

    ipc.emit(POWER_CHANNELS.rideActive, true);
    expect(blocker.started).toHaveLength(1);
    runtime.resetRideActivity();
    expect(blocker.stopped).toEqual([1]);
    expect(blocker.running.size).toBe(0);

    // A new renderer session reporting active starts cleanly again.
    ipc.emit(POWER_CHANNELS.rideActive, true);
    expect(blocker.started).toHaveLength(2);
    expect(runtime.controller.activeBlockerId).toBe(2);
  });

  it("dispose releases the blocker and removes the IPC listener (idempotent)", () => {
    const { ipc, blocker, runtime } = setup();
    ipc.emit(POWER_CHANNELS.rideActive, true);
    expect(blocker.running.size).toBe(1);

    runtime.dispose();
    expect(blocker.stopped).toEqual([1]);
    expect(blocker.running.size).toBe(0);
    expect(ipc.listenerCount(POWER_CHANNELS.rideActive)).toBe(0);

    // Later IPC/preferences cannot re-arm after dispose.
    ipc.emit(POWER_CHANNELS.rideActive, true);
    runtime.applyPreferencesJson(JSON.stringify({ preventSleepDuringRides: true }));
    runtime.dispose();
    expect(blocker.started).toHaveLength(1);
    expect(blocker.stopped).toEqual([1]);
  });

  it("unregister removes only the IPC listener while keeping controller state intact", () => {
    const { ipc, blocker, runtime } = setup();
    ipc.emit(POWER_CHANNELS.rideActive, true);
    runtime.unregister();
    expect(ipc.listenerCount(POWER_CHANNELS.rideActive)).toBe(0);
    expect(blocker.running.size).toBe(1);
    runtime.dispose();
    expect(blocker.running.size).toBe(0);
  });
});
