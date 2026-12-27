import { describe, expect, it } from "vitest";
import { DEFAULT_PREFERENCES, type UserPreferences } from "../../src/app/preferences";
import {
  FTP_MAX_W,
  FTP_MIN_W,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  changeRiderDraftUnits,
  formatWeightInput,
  riderDraftDirty,
  riderDraftErrors,
  riderDraftFromPreferences,
  riderWeightRange,
  sanitizeRiderName,
  validateRiderDraft,
  validateRiderFtp,
  validateRiderWeight,
  type RiderDraft,
} from "../../src/screens/bike-locker/rider-model";

function prefs(overrides: Partial<UserPreferences> = {}): UserPreferences {
  return { ...DEFAULT_PREFERENCES, ...overrides };
}

function draft(overrides: Partial<RiderDraft> = {}): RiderDraft {
  return {
    riderName: "Ada",
    units: "metric",
    weightText: "75",
    ftpText: "200",
    visibility: "friends",
    leaderboardOptOut: false,
    ...overrides,
  };
}

describe("rider draft from preferences", () => {
  it("mirrors the existing preferences fields without forking the store", () => {
    const base = prefs();
    expect(riderDraftFromPreferences(base)).toEqual({
      riderName: "",
      units: "metric",
      weightText: "75",
      ftpText: "200",
      visibility: "friends",
      leaderboardOptOut: false,
    });
    expect(
      riderDraftFromPreferences(
        prefs({
          riderName: "Ada",
          units: "imperial",
          weightKg: 68,
          ftpW: 260,
          visibility: "private",
          leaderboardOptOut: true,
        }),
      ),
    ).toEqual({
      riderName: "Ada",
      units: "imperial",
      weightText: formatWeightInput(68, "imperial"),
      ftpText: "260",
      visibility: "private",
      leaderboardOptOut: true,
    });
  });

  it("formats weights in the active unit using the existing kg/lb conversion", () => {
    expect(formatWeightInput(75, "metric")).toBe("75");
    expect(formatWeightInput(75, "imperial")).toBe("165.3");
    expect(formatWeightInput(82.5, "metric")).toBe("82.5");
    expect(formatWeightInput(30, "imperial")).toBe("66.1");
    expect(formatWeightInput(250, "imperial")).toBe("551.2");
    expect(formatWeightInput(Number.NaN, "metric")).toBe("");
  });

  it("uses weight bounds consistent with the preferences clamps", () => {
    expect(riderWeightRange("metric")).toEqual({ min: 30, max: 250, step: 0.5, unit: "kg" });
    expect(riderWeightRange("imperial")).toEqual({ min: 66.1, max: 551.2, step: 1, unit: "lb" });
    // Both ends of the saved preferences range are valid in either unit.
    expect(validateRiderWeight("30", "metric").ok).toBe(true);
    expect(validateRiderWeight("250", "metric").ok).toBe(true);
    expect(validateRiderWeight("66.1", "imperial").ok).toBe(true);
    expect(validateRiderWeight("551.2", "imperial").ok).toBe(true);
  });

  it("sanitises rider names like the preferences store", () => {
    expect(sanitizeRiderName("Ada\nLovelace")).toBe("Ada Lovelace");
    expect(sanitizeRiderName("x".repeat(40))).toHaveLength(32);
    expect(sanitizeRiderName("  Ada  ")).toBe("  Ada  ");
  });
});

describe("rider weight validation", () => {
  it("accepts in-range metric weights and clamps tiny floating point drift", () => {
    expect(validateRiderWeight("75", "metric")).toEqual({ ok: true, kg: 75 });
    expect(validateRiderWeight(" 82.5 ", "metric")).toEqual({ ok: true, kg: 82.5 });
    expect(validateRiderWeight("30", "metric")).toEqual({ ok: true, kg: WEIGHT_MIN_KG });
    expect(validateRiderWeight("250", "metric")).toEqual({ ok: true, kg: WEIGHT_MAX_KG });
    expect(validateRiderWeight("75.26", "metric")).toEqual({ ok: true, kg: 75.3 });
  });

  it("converts imperial pounds through the existing weightToKg helper", () => {
    expect(validateRiderWeight("165.3", "imperial")).toEqual({ ok: true, kg: 75 });
    expect(validateRiderWeight("150", "imperial")).toEqual({ ok: true, kg: 68 });
    expect(validateRiderWeight("66.1", "imperial")).toEqual({ ok: true, kg: 30 });
    expect(validateRiderWeight("551.2", "imperial")).toEqual({ ok: true, kg: 250 });
  });

  it("rejects empty, non-numeric and out-of-range weights with inline-friendly messages", () => {
    expect(validateRiderWeight("", "metric")).toEqual({
      ok: false,
      error: "Enter a weight between 30 and 250 kg.",
    });
    expect(validateRiderWeight("abc", "metric")).toEqual({
      ok: false,
      error: "Enter a weight between 30 and 250 kg.",
    });
    expect(validateRiderWeight("29.9", "metric")).toEqual({
      ok: false,
      error: "Weight must be between 30 and 250 kg.",
    });
    expect(validateRiderWeight("250.1", "metric")).toEqual({
      ok: false,
      error: "Weight must be between 30 and 250 kg.",
    });
    expect(validateRiderWeight("66", "imperial")).toEqual({
      ok: false,
      error: "Weight must be between 66.1 and 551.2 lb.",
    });
    expect(validateRiderWeight("551.3", "imperial")).toEqual({
      ok: false,
      error: "Weight must be between 66.1 and 551.2 lb.",
    });
    expect(validateRiderWeight("Infinity", "metric").ok).toBe(false);
  });
});

describe("rider FTP validation", () => {
  it("accepts 50–600 W and rounds to a whole watt like the preferences store", () => {
    expect(validateRiderFtp("50")).toEqual({ ok: true, ftpW: 50 });
    expect(validateRiderFtp("200")).toEqual({ ok: true, ftpW: 200 });
    expect(validateRiderFtp(" 254.6 ")).toEqual({ ok: true, ftpW: 255 });
    expect(validateRiderFtp("600")).toEqual({ ok: true, ftpW: 600 });
    expect(validateRiderFtp(String(FTP_MIN_W)).ok).toBe(true);
    expect(validateRiderFtp(String(FTP_MAX_W)).ok).toBe(true);
  });

  it("rejects empty, non-numeric and out-of-range FTP values", () => {
    expect(validateRiderFtp("")).toEqual({
      ok: false,
      error: "Enter an FTP between 50 and 600 W.",
    });
    expect(validateRiderFtp("  ")).toEqual({
      ok: false,
      error: "Enter an FTP between 50 and 600 W.",
    });
    expect(validateRiderFtp("watts")).toEqual({
      ok: false,
      error: "Enter an FTP between 50 and 600 W.",
    });
    expect(validateRiderFtp("49.9")).toEqual({
      ok: false,
      error: "FTP must be between 50 and 600 W.",
    });
    expect(validateRiderFtp("600.1")).toEqual({
      ok: false,
      error: "FTP must be between 50 and 600 W.",
    });
    expect(validateRiderFtp("-100").ok).toBe(false);
  });
});

describe("rider draft validation", () => {
  it("returns a preferences patch for a valid draft", () => {
    expect(
      validateRiderDraft(
        draft({
          riderName: "Ada\nL",
          ftpText: "210.4",
          visibility: "public",
          leaderboardOptOut: true,
        }),
      ),
    ).toEqual({
      ok: true,
      patch: {
        riderName: "Ada L",
        units: "metric",
        weightKg: 75,
        ftpW: 210,
        visibility: "public",
        leaderboardOptOut: true,
      },
    });
    expect(
      validateRiderDraft(draft({ units: "imperial", weightText: "165.3", ftpText: "240" })),
    ).toEqual({
      ok: true,
      patch: {
        riderName: "Ada",
        units: "imperial",
        weightKg: 75,
        ftpW: 240,
        visibility: "friends",
        leaderboardOptOut: false,
      },
    });
    // An empty rider name is allowed (same as Settings).
    expect(validateRiderDraft(draft({ riderName: "" })).ok).toBe(true);
  });

  it("reports field errors together when both fields are invalid", () => {
    const result = validateRiderDraft(draft({ weightText: "10", ftpText: "900" }));
    expect(result).toEqual({
      ok: false,
      errors: {
        weight: "Weight must be between 30 and 250 kg.",
        ftp: "FTP must be between 50 and 600 W.",
      },
    });
    expect(riderDraftErrors(draft({ weightText: "", ftpText: "200" }))).toEqual({
      weight: "Enter a weight between 30 and 250 kg.",
      ftp: null,
    });
    expect(riderDraftErrors(draft())).toEqual({ weight: null, ftp: null });
  });
});

describe("rider draft units conversion", () => {
  it("converts the weight field when switching units and leaves other fields alone", () => {
    const metric = draft({ weightText: "75" });
    const imperial = changeRiderDraftUnits(metric, "imperial");
    expect(imperial).toEqual({ ...metric, units: "imperial", weightText: "165.3" });
    const back = changeRiderDraftUnits(imperial, "metric");
    expect(back).toEqual({ ...metric, units: "metric", weightText: "75" });
    expect(changeRiderDraftUnits(metric, "metric")).toBe(metric);
  });

  it("handles fractional weights, blank and non-numeric input when switching units", () => {
    expect(changeRiderDraftUnits(draft({ weightText: "82.5" }), "imperial").weightText).toBe(
      "181.9",
    );
    expect(changeRiderDraftUnits(draft({ units: "imperial", weightText: "150" }), "metric").weightText).toBe(
      "68",
    );
    expect(changeRiderDraftUnits(draft({ weightText: "" }), "imperial").weightText).toBe("");
    expect(changeRiderDraftUnits(draft({ weightText: "abc" }), "imperial").weightText).toBe("abc");
    expect(changeRiderDraftUnits(draft({ weightText: "999" }), "imperial").weightText).toBe("551.2");
  });
});

describe("rider dirty tracking", () => {
  const baseline = riderDraftFromPreferences(prefs({ riderName: "Ada", weightKg: 75, ftpW: 200 }));

  it("is clean when nothing changed, including equivalent numeric formatting", () => {
    expect(riderDraftDirty(baseline, baseline)).toBe(false);
    expect(riderDraftDirty({ ...baseline, weightText: "75.0" }, baseline)).toBe(false);
    expect(riderDraftDirty({ ...baseline, ftpText: " 200 " }, baseline)).toBe(false);
  });

  it("detects edits to name, units, weight or FTP", () => {
    expect(riderDraftDirty({ ...baseline, riderName: "Ada L" }, baseline)).toBe(true);
    expect(riderDraftDirty({ ...baseline, riderName: "" }, baseline)).toBe(true);
    expect(riderDraftDirty(changeRiderDraftUnits(baseline, "imperial"), baseline)).toBe(true);
    expect(riderDraftDirty({ ...baseline, weightText: "75.5" }, baseline)).toBe(true);
    expect(riderDraftDirty({ ...baseline, ftpText: "201" }, baseline)).toBe(true);
    expect(riderDraftDirty({ ...baseline, weightText: "" }, baseline)).toBe(true);
    expect(riderDraftDirty({ ...baseline, ftpText: "abc" }, baseline)).toBe(true);
    expect(riderDraftDirty({ ...baseline, visibility: "private" }, baseline)).toBe(true);
    expect(riderDraftDirty({ ...baseline, leaderboardOptOut: true }, baseline)).toBe(true);
  });
});
