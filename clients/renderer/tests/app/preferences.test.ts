import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_APPEARANCE } from "../../../desktop/electron/appearance-contract";
import {
  DEFAULT_PREFERENCES,
  PREFERENCES_EVENT,
  PREFERENCES_STORAGE_KEY,
  distanceUnitLabel,
  displayedDistance,
  displayedSpeed,
  elevationUnitLabel,
  formatDistanceValue,
  formatElevation,
  formatElevationValue,
  formatSpeedValue,
  loadPreferences,
  normalizePreferences,
  onPreferencesChange,
  parsePreferencesJson,
  preferencesJson,
  savePreferences,
  speedUnitLabel,
  syncPreferencesToMain,
  updatePreferences,
  weightFromKg,
  weightToKg,
  weightUnitLabel,
  type UserPreferences,
} from "../../src/app/preferences";

class FakeStorage {
  readonly data = new Map<string, string>();
  failGet = false;
  failSet = false;

  getItem(key: string): string | null {
    if (this.failGet) throw new Error("storage unavailable");
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    if (this.failSet) throw new Error("quota exceeded");
    this.data.set(key, String(value));
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }
}

function installWindow(options: { bridge?: boolean } = {}) {
  const storage = new FakeStorage();
  const events = new EventTarget();
  const syncHudPreferences = vi.fn();
  const win = {
    localStorage: storage,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    dispatchEvent: (event: Event) => events.dispatchEvent(event),
    ...(options.bridge === false ? {} : { caferide: { syncHudPreferences } }),
  };
  vi.stubGlobal("window", win);
  return { storage, events, syncHudPreferences, win };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("preference defaults", () => {
  it("exposes stable storage/event keys and defaults", () => {
    expect(PREFERENCES_STORAGE_KEY).toBe("caferide.preferences.v1");
    expect(PREFERENCES_EVENT).toBe("caferide:preferences");
    expect(DEFAULT_PREFERENCES).toEqual({
      riderName: "",
      units: "metric",
      weightKg: 75,
      ftpW: 200,
      visibility: "friends",
      leaderboardOptOut: false,
      appearance: DEFAULT_APPEARANCE,
      hudCadeCam: true,
      hudSize: "standard",
      hudNextSet: true,
      hudMetrics: true,
      hudGradientMap: true,
      hudOpacityPct: 100,
      hudAutoOpen: false,
      hudClickThrough: false,
      theme: "coffee",
      density: "comfortable",
      crtEffect: false,
      motion: "system",
      trainerDifficultyPct: 100,
      preventSleepDuringRides: true,
      stravaPromptMode: "ask",
    });
  });
});

describe("normalizePreferences", () => {
  it("falls back to defaults for non-object input", () => {
    for (const raw of [null, undefined, 42, "text", true]) {
      expect(normalizePreferences(raw)).toEqual(DEFAULT_PREFERENCES);
    }
  });

  it("sanitises rider name: newlines to spaces, trimmed length cap of 32", () => {
    expect(normalizePreferences({ riderName: "Ada\nLovelace" }).riderName).toBe("Ada Lovelace");
    expect(normalizePreferences({ riderName: "a\r\nb" }).riderName).toBe("a  b");
    expect(normalizePreferences({ riderName: "x".repeat(40) }).riderName).toBe("x".repeat(32));
    expect(normalizePreferences({ riderName: 123 }).riderName).toBe("");
    // Whitespace is preserved, only newlines are rewritten.
    expect(normalizePreferences({ riderName: "  Ada  " }).riderName).toBe("  Ada  ");
  });

  it("accepts only the imperial/metric units values", () => {
    expect(normalizePreferences({ units: "imperial" }).units).toBe("imperial");
    expect(normalizePreferences({ units: "metric" }).units).toBe("metric");
    expect(normalizePreferences({ units: "stones" }).units).toBe("metric");
    expect(normalizePreferences({ units: null }).units).toBe("metric");
  });

  it("clamps weight to 30..250 kg rounded to one decimal", () => {
    expect(normalizePreferences({ weightKg: 75.26 }).weightKg).toBe(75.3);
    expect(normalizePreferences({ weightKg: 29.99 }).weightKg).toBe(30);
    expect(normalizePreferences({ weightKg: -10 }).weightKg).toBe(30);
    expect(normalizePreferences({ weightKg: 999 }).weightKg).toBe(250);
    expect(normalizePreferences({ weightKg: 250 }).weightKg).toBe(250);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "80", null]) {
      expect(normalizePreferences({ weightKg: bad }).weightKg).toBe(75);
    }
  });

  it("clamps and rounds FTP to an integer 50..600 W", () => {
    expect(normalizePreferences({ ftpW: 150.6 }).ftpW).toBe(151);
    expect(normalizePreferences({ ftpW: 49 }).ftpW).toBe(50);
    expect(normalizePreferences({ ftpW: -100 }).ftpW).toBe(50);
    expect(normalizePreferences({ ftpW: 600.4 }).ftpW).toBe(600);
    expect(normalizePreferences({ ftpW: 9999 }).ftpW).toBe(600);
    for (const bad of [Number.NaN, Number.NEGATIVE_INFINITY, "250", undefined]) {
      expect(normalizePreferences({ ftpW: bad }).ftpW).toBe(200);
    }
  });

  it("defaults hudCadeCam to true unless explicitly false", () => {
    expect(normalizePreferences({ hudCadeCam: false }).hudCadeCam).toBe(false);
    expect(normalizePreferences({ hudCadeCam: true }).hudCadeCam).toBe(true);
    expect(normalizePreferences({ hudCadeCam: undefined }).hudCadeCam).toBe(true);
    expect(normalizePreferences({ hudCadeCam: 0 }).hudCadeCam).toBe(true);
    expect(normalizePreferences({ hudCadeCam: "false" }).hudCadeCam).toBe(true);
  });

  it("normalizes HUD size to compact/standard/large and defaults unknown values to standard", () => {
    expect(normalizePreferences({ hudSize: "compact" }).hudSize).toBe("compact");
    expect(normalizePreferences({ hudSize: "standard" }).hudSize).toBe("standard");
    expect(normalizePreferences({ hudSize: "large" }).hudSize).toBe("large");
    for (const bad of ["huge", "Compact", "", null, 3, undefined]) {
      expect(normalizePreferences({ hudSize: bad }).hudSize).toBe("standard");
    }
  });

  it("defaults HUD next-set, metrics and gradient map toggles to true unless explicitly false", () => {
    expect(normalizePreferences({ hudNextSet: false }).hudNextSet).toBe(false);
    expect(normalizePreferences({ hudMetrics: false }).hudMetrics).toBe(false);
    expect(normalizePreferences({ hudGradientMap: false }).hudGradientMap).toBe(false);
    expect(normalizePreferences({ hudGradientMap: true }).hudGradientMap).toBe(true);
    for (const bad of [undefined, 0, "false", null, true]) {
      expect(normalizePreferences({ hudNextSet: bad }).hudNextSet).toBe(true);
      expect(normalizePreferences({ hudMetrics: bad }).hudMetrics).toBe(true);
    }
    for (const bad of [undefined, 0, "false", null]) {
      expect(normalizePreferences({ hudGradientMap: bad }).hudGradientMap).toBe(true);
    }
  });

  it("normalizes HUD overlay opacity, auto-open and click-through with safe defaults", () => {
    expect(normalizePreferences({ hudOpacityPct: 60 }).hudOpacityPct).toBe(60);
    expect(normalizePreferences({ hudOpacityPct: 100 }).hudOpacityPct).toBe(100);
    expect(normalizePreferences({ hudOpacityPct: 77.6 }).hudOpacityPct).toBe(78);
    expect(normalizePreferences({ hudOpacityPct: 10 }).hudOpacityPct).toBe(60);
    expect(normalizePreferences({ hudOpacityPct: -25 }).hudOpacityPct).toBe(60);
    expect(normalizePreferences({ hudOpacityPct: 999 }).hudOpacityPct).toBe(100);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "75", null, undefined, {}]) {
      expect(normalizePreferences({ hudOpacityPct: bad }).hudOpacityPct).toBe(100);
    }

    expect(normalizePreferences({ hudAutoOpen: true }).hudAutoOpen).toBe(true);
    expect(normalizePreferences({ hudAutoOpen: false }).hudAutoOpen).toBe(false);
    for (const bad of [undefined, 1, "true", null, {}]) {
      expect(normalizePreferences({ hudAutoOpen: bad }).hudAutoOpen).toBe(false);
    }

    expect(normalizePreferences({ hudClickThrough: true }).hudClickThrough).toBe(true);
    expect(normalizePreferences({ hudClickThrough: false }).hudClickThrough).toBe(false);
    for (const bad of [undefined, 1, "true", null, {}]) {
      expect(normalizePreferences({ hudClickThrough: bad }).hudClickThrough).toBe(false);
    }
  });

  it("normalizes graphics theme, density and CRT toggle with safe defaults", () => {
    expect(normalizePreferences({ theme: "coffee" }).theme).toBe("coffee");
    expect(normalizePreferences({ theme: "daylight" }).theme).toBe("daylight");
    expect(normalizePreferences({ theme: "contrast" }).theme).toBe("contrast");
    for (const bad of ["neon", "Daylight", "", null, 1, undefined]) {
      expect(normalizePreferences({ theme: bad }).theme).toBe("coffee");
    }

    expect(normalizePreferences({ density: "comfortable" }).density).toBe("comfortable");
    expect(normalizePreferences({ density: "compact" }).density).toBe("compact");
    for (const bad of ["dense", "Compact", "", null, true, undefined]) {
      expect(normalizePreferences({ density: bad }).density).toBe("comfortable");
    }

    expect(normalizePreferences({ crtEffect: true }).crtEffect).toBe(true);
    expect(normalizePreferences({ crtEffect: false }).crtEffect).toBe(false);
    for (const bad of [undefined, 1, "true", null, {}]) {
      expect(normalizePreferences({ crtEffect: bad }).crtEffect).toBe(false);
    }

    expect(normalizePreferences({ motion: "system" }).motion).toBe("system");
    expect(normalizePreferences({ motion: "reduce" }).motion).toBe("reduce");
    for (const bad of ["Reduce", "on", true, false, 1, null, undefined, {}]) {
      expect(normalizePreferences({ motion: bad }).motion).toBe("system");
    }
  });

  it("clamps and rounds trainer difficulty percentage to 50..150 with default 100", () => {
    expect(normalizePreferences({ trainerDifficultyPct: 50 }).trainerDifficultyPct).toBe(50);
    expect(normalizePreferences({ trainerDifficultyPct: 100 }).trainerDifficultyPct).toBe(100);
    expect(normalizePreferences({ trainerDifficultyPct: 150 }).trainerDifficultyPct).toBe(150);
    expect(normalizePreferences({ trainerDifficultyPct: 124.6 }).trainerDifficultyPct).toBe(125);
    expect(normalizePreferences({ trainerDifficultyPct: 10 }).trainerDifficultyPct).toBe(50);
    expect(normalizePreferences({ trainerDifficultyPct: -50 }).trainerDifficultyPct).toBe(50);
    expect(normalizePreferences({ trainerDifficultyPct: 999 }).trainerDifficultyPct).toBe(150);
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, "125", null, undefined, {}]) {
      expect(normalizePreferences({ trainerDifficultyPct: bad }).trainerDifficultyPct).toBe(100);
    }
  });

  it("defaults preventSleepDuringRides to true and accepts only explicit false to disable", () => {
    expect(normalizePreferences({ preventSleepDuringRides: true }).preventSleepDuringRides).toBe(
      true,
    );
    expect(normalizePreferences({ preventSleepDuringRides: false }).preventSleepDuringRides).toBe(
      false,
    );
    for (const bad of [undefined, 0, 1, "false", "true", null, {}, []]) {
      expect(normalizePreferences({ preventSleepDuringRides: bad }).preventSleepDuringRides).toBe(
        true,
      );
    }
  });

  it("normalizes stravaPromptMode to ask/auto/skip and defaults unknown values to ask", () => {
    expect(normalizePreferences({ stravaPromptMode: "ask" }).stravaPromptMode).toBe("ask");
    expect(normalizePreferences({ stravaPromptMode: "auto" }).stravaPromptMode).toBe("auto");
    expect(normalizePreferences({ stravaPromptMode: "skip" }).stravaPromptMode).toBe("skip");
    for (const bad of ["Auto", "SKIP", "manual", "", null, undefined, true, 1, {}, []]) {
      expect(normalizePreferences({ stravaPromptMode: bad }).stravaPromptMode).toBe("ask");
    }
  });

  it("keeps existing saved preferences backward compatible with HUD defaults", () => {
    const legacy = normalizePreferences({
      riderName: "Ada",
      units: "imperial",
      weightKg: 68,
      ftpW: 250,
      hudCadeCam: false,
    });
    expect(legacy).toEqual({
      riderName: "Ada",
      units: "imperial",
      weightKg: 68,
      ftpW: 250,
      visibility: "friends",
      leaderboardOptOut: false,
      appearance: DEFAULT_APPEARANCE,
      hudCadeCam: false,
      hudSize: "standard",
      hudNextSet: true,
      hudMetrics: true,
      hudGradientMap: true,
      hudOpacityPct: 100,
      hudAutoOpen: false,
      hudClickThrough: false,
      theme: "coffee",
      density: "comfortable",
      crtEffect: false,
      motion: "system",
      trainerDifficultyPct: 100,
      preventSleepDuringRides: true,
      stravaPromptMode: "ask",
    });
  });

  it("keeps only known fields", () => {
    const normalized = normalizePreferences({ riderName: "Ada", extra: "drop me" });
    expect(Object.keys(normalized).sort()).toEqual([
      "appearance",
      "crtEffect",
      "density",
      "ftpW",
      "hudAutoOpen",
      "hudCadeCam",
      "hudClickThrough",
      "hudGradientMap",
      "hudMetrics",
      "hudNextSet",
      "hudOpacityPct",
      "hudSize",
      "leaderboardOptOut",
      "motion",
      "preventSleepDuringRides",
      "riderName",
      "stravaPromptMode",
      "theme",
      "trainerDifficultyPct",
      "units",
      "visibility",
      "weightKg",
    ]);
  });
});

describe("loadPreferences / savePreferences / updatePreferences", () => {
  it("loads defaults when storage is empty, corrupt, or throws", () => {
    const { storage } = installWindow();
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);

    storage.data.set(PREFERENCES_STORAGE_KEY, "not json {");
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);

    storage.data.set(PREFERENCES_STORAGE_KEY, "42");
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);

    storage.data.set(PREFERENCES_STORAGE_KEY, JSON.stringify({ weightKg: 82, units: "imperial" }));
    expect(loadPreferences()).toEqual({
      ...DEFAULT_PREFERENCES,
      weightKg: 82,
      units: "imperial",
    });

    storage.failGet = true;
    expect(loadPreferences()).toEqual(DEFAULT_PREFERENCES);
  });

  it("normalises, persists, dispatches, and mirrors to the HUD bridge on save", () => {
    const { storage, syncHudPreferences, win } = installWindow();
    const eventListener = vi.fn();
    win.addEventListener(PREFERENCES_EVENT, eventListener as EventListener);

    const saved = savePreferences({
      ...DEFAULT_PREFERENCES,
      riderName: "Ada\nL",
      units: "imperial",
      weightKg: 300,
      ftpW: 10,
      hudCadeCam: false,
      hudSize: "large",
      hudNextSet: false,
      hudMetrics: false,
      hudGradientMap: false,
    });

    expect(saved).toEqual({
      ...DEFAULT_PREFERENCES,
      riderName: "Ada L",
      units: "imperial",
      weightKg: 250,
      ftpW: 50,
      hudCadeCam: false,
      hudSize: "large",
      hudNextSet: false,
      hudMetrics: false,
      hudGradientMap: false,
    });
    expect(JSON.parse(storage.data.get(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual(saved);
    expect(syncHudPreferences).toHaveBeenCalledTimes(1);
    expect(syncHudPreferences).toHaveBeenCalledWith(JSON.stringify(saved));
    expect(eventListener).toHaveBeenCalledTimes(1);
    const event = eventListener.mock.calls[0][0] as CustomEvent<UserPreferences>;
    expect(event.type).toBe(PREFERENCES_EVENT);
    expect(event.detail).toEqual(saved);
  });

  it("still applies and broadcasts when storage or the bridge is unavailable", () => {
    const { storage, syncHudPreferences } = installWindow();
    storage.failSet = true;
    const saved = savePreferences({ ...DEFAULT_PREFERENCES, riderName: "Ada" });
    expect(saved.riderName).toBe("Ada");
    expect(storage.data.has(PREFERENCES_STORAGE_KEY)).toBe(false);
    expect(syncHudPreferences).toHaveBeenCalledWith(JSON.stringify(saved));

    // Plain browser / HUD preview: no window.caferide bridge is fine.
    installWindow({ bridge: false });
    expect(savePreferences(DEFAULT_PREFERENCES)).toEqual(DEFAULT_PREFERENCES);
  });

  it("merges a patch over loaded preferences and normalises the result", () => {
    const { storage, syncHudPreferences } = installWindow();
    storage.data.set(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ riderName: "Ada", weightKg: 68, units: "imperial" }),
    );

    const updated = updatePreferences({ ftpW: 5000, riderName: "Grace\nHopper" });

    expect(updated).toEqual({
      ...DEFAULT_PREFERENCES,
      riderName: "Grace Hopper",
      units: "imperial",
      weightKg: 68,
      ftpW: 600,
    });
    expect(loadPreferences()).toEqual(updated);
    expect(syncHudPreferences).toHaveBeenCalledWith(JSON.stringify(updated));
  });

  it("merges HUD customization patches and mirrors them to the HUD bridge", () => {
    const { syncHudPreferences } = installWindow();
    const updated = updatePreferences({
      hudSize: "compact",
      hudNextSet: false,
      hudMetrics: false,
      hudGradientMap: false,
    });
    expect(updated.hudSize).toBe("compact");
    expect(updated.hudNextSet).toBe(false);
    expect(updated.hudMetrics).toBe(false);
    expect(updated.hudGradientMap).toBe(false);
    expect(parsePreferencesJson(JSON.stringify(updated))).toEqual(updated);
    expect(syncHudPreferences).toHaveBeenLastCalledWith(JSON.stringify(updated));

    // Re-enabling restores true and still round-trips through the HUD JSON.
    const reenabled = updatePreferences({ hudGradientMap: true });
    expect(reenabled.hudGradientMap).toBe(true);
    expect(parsePreferencesJson(JSON.stringify(reenabled))?.hudGradientMap).toBe(true);
  });

  it("merges graphics patches, persists them and mirrors them in the HUD JSON", () => {
    const { storage, syncHudPreferences } = installWindow();
    const updated = updatePreferences({
      theme: "daylight",
      density: "compact",
      crtEffect: true,
      motion: "reduce",
    });
    expect(updated.theme).toBe("daylight");
    expect(updated.density).toBe("compact");
    expect(updated.crtEffect).toBe(true);
    expect(updated.motion).toBe("reduce");
    expect(JSON.parse(storage.data.get(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual(updated);
    expect(syncHudPreferences).toHaveBeenLastCalledWith(JSON.stringify(updated));

    const hudParsed = parsePreferencesJson(JSON.stringify(updated));
    expect(hudParsed).toEqual(updated);
    expect(hudParsed?.theme).toBe("daylight");
    expect(hudParsed?.density).toBe("compact");
    expect(hudParsed?.crtEffect).toBe(true);
    expect(hudParsed?.motion).toBe("reduce");

    // Legacy HUD payloads without graphics keys still parse to defaults.
    const legacyHud = parsePreferencesJson(
      JSON.stringify({ hudSize: "large", hudCadeCam: false }),
    );
    expect(legacyHud?.hudSize).toBe("large");
    expect(legacyHud?.hudCadeCam).toBe(false);
    expect(legacyHud?.theme).toBe("coffee");
    expect(legacyHud?.density).toBe("comfortable");
    expect(legacyHud?.crtEffect).toBe(false);
    expect(legacyHud?.motion).toBe("system");
    expect(legacyHud?.trainerDifficultyPct).toBe(100);
    expect(legacyHud?.preventSleepDuringRides).toBe(true);
    expect(legacyHud?.stravaPromptMode).toBe("ask");
  });

  it("persists stravaPromptMode and mirrors it in HUD JSON", () => {
    const { storage, syncHudPreferences } = installWindow();
    const updated = updatePreferences({ stravaPromptMode: "auto" });
    expect(updated.stravaPromptMode).toBe("auto");
    expect(JSON.parse(storage.data.get(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual(updated);
    expect(syncHudPreferences).toHaveBeenLastCalledWith(JSON.stringify(updated));
    expect(parsePreferencesJson(JSON.stringify(updated))?.stravaPromptMode).toBe("auto");

    const skipped = updatePreferences({ stravaPromptMode: "skip" });
    expect(skipped.stravaPromptMode).toBe("skip");
    expect(loadPreferences().stravaPromptMode).toBe("skip");
    expect(parsePreferencesJson(JSON.stringify(skipped))?.stravaPromptMode).toBe("skip");

    // Legacy HUD payloads without the key default back to ask.
    const legacyHud = parsePreferencesJson(JSON.stringify({ hudSize: "compact" }));
    expect(legacyHud?.stravaPromptMode).toBe("ask");
  });

  it("persists preventSleepDuringRides and mirrors it in HUD JSON", () => {
    const { storage, syncHudPreferences } = installWindow();
    const updated = updatePreferences({ preventSleepDuringRides: false });
    expect(updated.preventSleepDuringRides).toBe(false);
    expect(JSON.parse(storage.data.get(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual(updated);
    expect(syncHudPreferences).toHaveBeenLastCalledWith(JSON.stringify(updated));
    expect(parsePreferencesJson(JSON.stringify(updated))?.preventSleepDuringRides).toBe(false);

    const reenabled = updatePreferences({ preventSleepDuringRides: true });
    expect(reenabled.preventSleepDuringRides).toBe(true);
    expect(parsePreferencesJson(JSON.stringify(reenabled))?.preventSleepDuringRides).toBe(true);
  });

  it("merges HUD overlay patches, persists them and mirrors them in HUD JSON", () => {
    const { storage, syncHudPreferences } = installWindow();
    const updated = updatePreferences({
      hudOpacityPct: 70,
      hudAutoOpen: true,
      hudClickThrough: true,
    });
    expect(updated.hudOpacityPct).toBe(70);
    expect(updated.hudAutoOpen).toBe(true);
    expect(updated.hudClickThrough).toBe(true);
    expect(JSON.parse(storage.data.get(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual(updated);
    expect(syncHudPreferences).toHaveBeenLastCalledWith(JSON.stringify(updated));

    const hudParsed = parsePreferencesJson(JSON.stringify(updated));
    expect(hudParsed?.hudOpacityPct).toBe(70);
    expect(hudParsed?.hudAutoOpen).toBe(true);
    expect(hudParsed?.hudClickThrough).toBe(true);

    // Clamping still round-trips through storage/HUD JSON.
    const clamped = updatePreferences({ hudOpacityPct: 5 });
    expect(clamped.hudOpacityPct).toBe(60);
    expect(parsePreferencesJson(JSON.stringify(clamped))?.hudOpacityPct).toBe(60);

    // Legacy HUD payloads default the new overlay fields backward-compatibly.
    const legacyHud = parsePreferencesJson(JSON.stringify({ hudSize: "compact" }));
    expect(legacyHud?.hudOpacityPct).toBe(100);
    expect(legacyHud?.hudAutoOpen).toBe(false);
    expect(legacyHud?.hudClickThrough).toBe(false);
  });

  it("persists trainer difficulty patches, clamps them and mirrors them in HUD JSON", () => {
    const { storage, syncHudPreferences } = installWindow();
    const updated = updatePreferences({ trainerDifficultyPct: 75 });
    expect(updated.trainerDifficultyPct).toBe(75);
    expect(JSON.parse(storage.data.get(PREFERENCES_STORAGE_KEY) ?? "null")).toEqual(updated);
    expect(syncHudPreferences).toHaveBeenLastCalledWith(JSON.stringify(updated));
    expect(parsePreferencesJson(JSON.stringify(updated))?.trainerDifficultyPct).toBe(75);

    const clamped = updatePreferences({ trainerDifficultyPct: 400 });
    expect(clamped.trainerDifficultyPct).toBe(150);
    expect(loadPreferences().trainerDifficultyPct).toBe(150);
    expect(syncHudPreferences).toHaveBeenLastCalledWith(JSON.stringify(clamped));
  });
});

describe("onPreferencesChange", () => {
  it("delivers saved preference details and can unsubscribe", () => {
    installWindow();
    const seen: UserPreferences[] = [];
    const off = onPreferencesChange((prefs) => seen.push(prefs));

    const saved = savePreferences({ ...DEFAULT_PREFERENCES, riderName: "Ada" });
    expect(seen).toEqual([saved]);

    off();
    savePreferences({ ...DEFAULT_PREFERENCES, riderName: "Grace" });
    expect(seen).toHaveLength(1);
  });

  it("falls back to loading storage when an event carries no detail", () => {
    const { events, storage } = installWindow();
    storage.data.set(PREFERENCES_STORAGE_KEY, JSON.stringify({ riderName: "Stored" }));
    const seen: UserPreferences[] = [];
    const off = onPreferencesChange((prefs) => seen.push(prefs));

    events.dispatchEvent(new Event(PREFERENCES_EVENT));

    expect(seen).toHaveLength(1);
    expect(seen[0]?.riderName).toBe("Stored");
    off();
  });
});

describe("preferences JSON helpers", () => {
  it("parsePreferencesJson accepts only strings with valid JSON", () => {
    for (const bad of [null, undefined, 42, true, {}, []]) {
      expect(parsePreferencesJson(bad)).toBeNull();
    }
    expect(parsePreferencesJson("{oops")).toBeNull();
    expect(parsePreferencesJson("")).toBeNull();

    expect(parsePreferencesJson(JSON.stringify({ riderName: "Ada", ftpW: 9999 }))).toEqual({
      ...DEFAULT_PREFERENCES,
      riderName: "Ada",
      ftpW: 600,
    });
    // Valid JSON primitives normalise to defaults rather than failing to parse.
    expect(parsePreferencesJson("null")).toEqual(DEFAULT_PREFERENCES);
  });

  it("syncPreferencesToMain pushes the stored preference document on boot", () => {
    const { storage, syncHudPreferences } = installWindow();
    storage.data.set(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ preventSleepDuringRides: false, riderName: "Ada" }),
    );
    syncPreferencesToMain();
    expect(syncHudPreferences).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(syncHudPreferences.mock.calls[0]?.[0] as string);
    expect(payload.preventSleepDuringRides).toBe(false);
    expect(payload.riderName).toBe("Ada");

    // Plain browser: no bridge is a quiet no-op.
    installWindow({ bridge: false });
    expect(() => syncPreferencesToMain()).not.toThrow();
  });

  it("preferencesJson serialises the normalised stored preferences", () => {
    const { storage } = installWindow();
    storage.data.set(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ riderName: "x".repeat(40), weightKg: 10, units: "weird" }),
    );
    const json = preferencesJson();
    expect(JSON.parse(json)).toEqual(
      normalizePreferences({ riderName: "x".repeat(40), weightKg: 10, units: "weird" }),
    );
    expect(JSON.parse(json).weightKg).toBe(30);
    expect(JSON.parse(json).riderName).toHaveLength(32);
  });
});

describe("unit conversions and formatting", () => {
  it("converts displayed speed and distance", () => {
    expect(displayedSpeed(10, "metric")).toBeCloseTo(36, 10);
    expect(displayedSpeed(10, "imperial")).toBeCloseTo(22.369362920544, 10);
    expect(displayedDistance(1609.344, "metric")).toBeCloseTo(1.609344, 10);
    expect(displayedDistance(1609.344, "imperial")).toBeCloseTo(1, 10);
    expect(displayedDistance(0, "metric")).toBe(0);
  });

  it("labels units per system", () => {
    expect(speedUnitLabel("metric")).toBe("km/h");
    expect(speedUnitLabel("imperial")).toBe("mph");
    expect(distanceUnitLabel("metric")).toBe("km");
    expect(distanceUnitLabel("imperial")).toBe("mi");
    expect(elevationUnitLabel("metric")).toBe("m");
    expect(elevationUnitLabel("imperial")).toBe("ft");
    expect(weightUnitLabel("metric")).toBe("kg");
    expect(weightUnitLabel("imperial")).toBe("lb");
  });

  it("formats speed and distance values with clamping and digit control", () => {
    expect(formatSpeedValue(10, "metric")).toBe("36.0");
    expect(formatSpeedValue(10, "metric", 0)).toBe("36");
    expect(formatSpeedValue(10, "imperial")).toBe("22.4");
    expect(formatSpeedValue(-5, "metric")).toBe("0.0");

    expect(formatDistanceValue(1500, "metric")).toBe("1.50");
    expect(formatDistanceValue(1500, "metric", 1)).toBe("1.5");
    expect(formatDistanceValue(1609.344, "imperial")).toBe("1.00");
    expect(formatDistanceValue(-100, "imperial")).toBe("0.00");
  });

  it("formats elevation with metres or feet", () => {
    expect(formatElevationValue(100, "metric")).toBe("100");
    expect(formatElevationValue(100, "imperial")).toBe("328");
    expect(formatElevationValue(100, "imperial", 1)).toBe("328.1");
    expect(formatElevation(100, "metric")).toBe("100 m");
    expect(formatElevation(100, "imperial")).toBe("328 ft");
    expect(formatElevation(0, "imperial")).toBe("0 ft");
  });

  it("converts weight between kg and lb", () => {
    expect(weightFromKg(75, "metric")).toBe(75);
    expect(weightFromKg(100, "imperial")).toBeCloseTo(220.462262, 5);
    expect(weightToKg(100, "metric")).toBe(100);
    expect(weightToKg(weightFromKg(82.5, "imperial"), "imperial")).toBeCloseTo(82.5, 10);
  });
});
