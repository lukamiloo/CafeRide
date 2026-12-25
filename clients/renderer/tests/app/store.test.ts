import { describe, expect, it, vi } from "vitest";
import type { SensorSample, ServerError } from "@caferide/core";
import { AppStore, initialAppState, type AppState } from "../../src/app/store";

const sample = (value: number): SensorSample => ({
  sensorId: 1,
  metric: 0,
  value,
  timestampMs: 1000,
});

describe("initialAppState", () => {
  it("provides the disconnected baseline with fresh containers", () => {
    const a = initialAppState();
    expect(a).toEqual({
      connected: false,
      sourceConnected: false,
      sensorCount: 0,
      uptimeS: 0,
      devices: [],
      trainerState: null,
      workoutLibrary: [],
      workoutState: null,
    });
    const b = initialAppState();
    expect(b).not.toBe(a);
    expect(b.devices).not.toBe(a.devices);
    expect(b.workoutLibrary).not.toBe(a.workoutLibrary);
  });
});

describe("AppStore state updates", () => {
  it("starts with the initial state and merges patches immutably", () => {
    const store = new AppStore();
    const initial = store.state;
    expect(initial).toEqual(initialAppState());

    store.update({ connected: true, uptimeS: 7 });
    const next = store.state;
    expect(next).not.toBe(initial);
    expect(next.connected).toBe(true);
    expect(next.uptimeS).toBe(7);
    expect(next.sensorCount).toBe(0);
    expect(next.trainerState).toBeNull();
    // The previous snapshot is untouched.
    expect(initial.connected).toBe(false);
    expect(initial.uptimeS).toBe(0);
  });

  it("notifies broad subscribers on every update with new and previous state", () => {
    const store = new AppStore();
    const initial = store.state;
    const calls: Array<[AppState, AppState]> = [];
    const off = store.subscribe((state, prev) => calls.push([state, prev]));

    store.update({ uptimeS: 1 });
    store.update({ uptimeS: 2 });
    store.update({});

    expect(calls).toHaveLength(3);
    expect(calls[0][0].uptimeS).toBe(1);
    expect(calls[0][1]).toBe(initial);
    expect(calls[1][0].uptimeS).toBe(2);
    expect(calls[1][1]).toBe(calls[0][0]);
    // An empty patch still publishes a new snapshot.
    expect(calls[2][0]).not.toBe(calls[1][0]);
    expect(calls[2][1]).toBe(calls[1][0]);
    expect(calls[2][0]).toBe(store.state);

    off();
    store.update({ uptimeS: 3 });
    expect(calls).toHaveLength(3);
  });

  it("keeps listener invocation order within state subscribers and watchers", () => {
    const store = new AppStore();
    const order: string[] = [];
    store.subscribe(() => order.push("s1"));
    store.subscribe(() => order.push("s2"));
    store.select("uptimeS", () => order.push("select"));
    store.watch(["uptimeS"], () => order.push("watch1"));
    store.watch(["connected"], () => order.push("watch2"));

    store.update({ uptimeS: 1 });
    expect(order.slice(0, 2)).toEqual(["s1", "s2"]);
    expect(order.filter((x) => x === "select")).toHaveLength(1);
    expect(order.filter((x) => x === "watch1")).toHaveLength(1);
    // Unrelated watcher stays silent.
    expect(order).not.toContain("watch2");
  });
});

describe("AppStore select/watch filtering", () => {
  it("select fires only when the chosen key changes by Object.is", () => {
    const store = new AppStore();
    const seen: Array<[number, number, AppState]> = [];
    const off = store.select("uptimeS", (value, prev, state) =>
      seen.push([value, prev, state]),
    );

    // Not invoked on subscription.
    expect(seen).toHaveLength(0);

    store.update({ connected: true });
    store.update({ uptimeS: 0 });
    expect(seen).toHaveLength(0);

    store.update({ uptimeS: 5 });
    expect(seen).toHaveLength(1);
    expect(seen[0][0]).toBe(5);
    expect(seen[0][1]).toBe(0);
    expect(seen[0][2]).toBe(store.state);

    // Same value by Object.is does not notify.
    store.update({ uptimeS: 5 });
    expect(seen).toHaveLength(1);

    off();
    store.update({ uptimeS: 6 });
    expect(seen).toHaveLength(1);
  });

  it("watch deduplicates keys and fires once when any selected key changes", () => {
    const store = new AppStore();
    const calls: Array<[AppState, AppState]> = [];
    const off = store.watch(
      ["connected", "connected", "sensorCount"],
      (state, prev) => calls.push([state, prev]),
    );

    store.update({ uptimeS: 10 });
    expect(calls).toHaveLength(0);

    store.update({ connected: true });
    expect(calls).toHaveLength(1);
    expect(calls[0][0].connected).toBe(true);
    expect(calls[0][1].connected).toBe(false);

    // Both selected keys change in one patch: still a single notification.
    store.update({ connected: false, sensorCount: 3 });
    expect(calls).toHaveLength(2);
    expect(calls[1][0].sensorCount).toBe(3);
    expect(calls[1][1].sensorCount).toBe(0);

    // Same references do not notify.
    const devices = store.state.devices;
    const unsub = store.watch(["devices"], () => calls.push([store.state, store.state]));
    store.update({ devices });
    expect(calls).toHaveLength(2);
    unsub();

    off();
    store.update({ sensorCount: 4 });
    expect(calls).toHaveLength(2);
  });

  it("uses Object.is so NaN-to-NaN does not retrigger", () => {
    const store = new AppStore();
    const values: number[] = [];
    store.select("uptimeS", (v) => values.push(v));
    store.update({ uptimeS: Number.NaN });
    store.update({ uptimeS: Number.NaN });
    store.update({ uptimeS: 2 });
    expect(values).toHaveLength(2);
    expect(Number.isNaN(values[0])).toBe(true);
    expect(values[1]).toBe(2);
  });
});

describe("AppStore sample/error channels", () => {
  it("delivers samples and errors only to their own listeners", () => {
    const store = new AppStore();
    const samplesA = vi.fn();
    const samplesB = vi.fn();
    const errors = vi.fn();

    const offA = store.onSamples(samplesA);
    const offB = store.onSamples(samplesB);
    const offErr = store.onError(errors);

    const batch = [sample(100), sample(200)];
    store.emitSamples(batch);
    expect(samplesA).toHaveBeenCalledWith(batch);
    expect(samplesB).toHaveBeenCalledWith(batch);
    expect(errors).not.toHaveBeenCalled();

    const err: ServerError = { code: 4, message: "no trainer" };
    store.emitError(err);
    expect(errors).toHaveBeenCalledWith(err);
    expect(samplesA).toHaveBeenCalledTimes(1);

    offA();
    store.emitSamples([sample(300)]);
    expect(samplesA).toHaveBeenCalledTimes(1);
    expect(samplesB).toHaveBeenCalledTimes(2);

    offB();
    offErr();
    store.emitSamples([sample(400)]);
    store.emitError(err);
    expect(samplesB).toHaveBeenCalledTimes(2);
    expect(errors).toHaveBeenCalledTimes(1);
  });
});

describe("AppStore dispose", () => {
  it("drops every listener and watcher", () => {
    const store = new AppStore();
    const broad = vi.fn();
    const chosen = vi.fn();
    const watched = vi.fn();
    const samples = vi.fn();
    const errors = vi.fn();

    store.subscribe(broad);
    store.select("connected", chosen);
    store.watch(["uptimeS"], watched);
    store.onSamples(samples);
    store.onError(errors);

    store.dispose();

    store.update({ connected: true, uptimeS: 12 });
    store.emitSamples([sample(1)]);
    store.emitError({ code: 1, message: "gone" });

    expect(broad).not.toHaveBeenCalled();
    expect(chosen).not.toHaveBeenCalled();
    expect(watched).not.toHaveBeenCalled();
    expect(samples).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
    // State still updates even with listeners removed.
    expect(store.state.connected).toBe(true);
  });
});
