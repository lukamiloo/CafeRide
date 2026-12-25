import { describe, expect, it } from "vitest";
import {
  parseHudRideState,
  serializeHudRideState,
  type HudRideState,
} from "../../src/app/hud-state";
import {
  asHudHeight,
  asHudRideStateJson,
  asPreferencesJson,
  normalizeIncline,
} from "../../../desktop/electron/hud-contract";

const sampleState: HudRideState = {
  status: "riding",
  trailName: "Brew Bay",
  distanceM: 1234.5,
  totalDistanceM: 6000,
  climbM: 18,
  elapsedS: 245,
  postcards: 1,
};

describe("parseHudRideState", () => {
  it("returns null for missing, malformed, or status-less payloads", () => {
    expect(parseHudRideState(null)).toBeNull();
    expect(parseHudRideState(undefined)).toBeNull();
    expect(parseHudRideState("")).toBeNull();
    expect(parseHudRideState("{not json")).toBeNull();
    expect(parseHudRideState("null")).toBeNull();
    expect(parseHudRideState("[]")).toBeNull();
    expect(parseHudRideState("42")).toBeNull();
    expect(parseHudRideState(JSON.stringify({ trailName: "No status" }))).toBeNull();
    expect(parseHudRideState(JSON.stringify({ status: "paused" }))).toBeNull();
  });

  it("accepts both statuses and fills safe defaults for missing fields", () => {
    expect(parseHudRideState(JSON.stringify({ status: "riding" }))).toEqual({
      status: "riding",
      trailName: "",
      distanceM: 0,
      totalDistanceM: 0,
      climbM: 0,
      elapsedS: 0,
      postcards: 0,
    });
    expect(parseHudRideState(JSON.stringify({ status: "finished" }))?.status).toBe("finished");
  });

  it("coerces bad numeric fields to 0 and rounds postcards", () => {
    const parsed = parseHudRideState(
      JSON.stringify({
        status: "riding",
        trailName: 99,
        distanceM: "120",
        totalDistanceM: null,
        climbM: 1e999,
        elapsedS: true,
        postcards: 2.6,
      }),
    );
    expect(parsed).toEqual({
      status: "riding",
      trailName: "",
      distanceM: 0,
      totalDistanceM: 0,
      climbM: 0,
      elapsedS: 0,
      postcards: 3,
    });
  });

  it("ignores unknown fields and keeps finite numbers including negatives", () => {
    const parsed = parseHudRideState(
      JSON.stringify({ ...sampleState, extra: { nested: true }, postcards: -1.4 }),
    );
    expect(parsed).toEqual({ ...sampleState, postcards: -1 });
    expect(Object.keys(parsed ?? {}).sort()).toEqual([
      "climbM",
      "distanceM",
      "elapsedS",
      "postcards",
      "status",
      "totalDistanceM",
      "trailName",
    ]);
  });

  it("round-trips through serializeHudRideState", () => {
    const json = serializeHudRideState(sampleState);
    expect(typeof json).toBe("string");
    expect(JSON.parse(json)).toEqual(sampleState);
    expect(parseHudRideState(json)).toEqual(sampleState);
    expect(serializeHudRideState(sampleState)).toBe(serializeHudRideState(sampleState));
  });
});

describe("shared HUD contract guards", () => {
  it("normalizeIncline keeps finite numbers and strings, otherwise null", () => {
    expect(normalizeIncline(4.5, "brew-bay")).toEqual({ pct: 4.5, trailId: "brew-bay" });
    expect(normalizeIncline(0, "")).toEqual({ pct: 0, trailId: "" });
    expect(normalizeIncline(-3.2, "city-trail")).toEqual({ pct: -3.2, trailId: "city-trail" });
    expect(normalizeIncline(Number.NaN, "x")).toEqual({ pct: null, trailId: "x" });
    expect(normalizeIncline(Number.POSITIVE_INFINITY, "x")).toEqual({ pct: null, trailId: "x" });
    expect(normalizeIncline("5", 123)).toEqual({ pct: null, trailId: null });
    expect(normalizeIncline(null, undefined)).toEqual({ pct: null, trailId: null });
  });

  it("asPreferencesJson accepts only strings", () => {
    expect(asPreferencesJson('{"ftpW":200}')).toBe('{"ftpW":200}');
    expect(asPreferencesJson("")).toBe("");
    for (const bad of [null, undefined, 42, true, {}, []]) {
      expect(asPreferencesJson(bad)).toBeNull();
    }
  });

  it("asHudRideStateJson accepts only strings", () => {
    expect(asHudRideStateJson('{"status":"riding"}')).toBe('{"status":"riding"}');
    expect(asHudRideStateJson("")).toBe("");
    for (const bad of [null, undefined, 42, true, {}, []]) {
      expect(asHudRideStateJson(bad)).toBeNull();
    }
  });

  it("asHudHeight accepts only finite numbers", () => {
    expect(asHudHeight(0)).toBe(0);
    expect(asHudHeight(720.5)).toBe(720.5);
    expect(asHudHeight(-1)).toBe(-1);
    for (const bad of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, "720"]) {
      expect(asHudHeight(bad)).toBeNull();
    }
  });
});
