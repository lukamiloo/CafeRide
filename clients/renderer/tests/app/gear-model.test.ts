// Pure Gear view-model tests: labels, palette/hex handling, unit-aware
// mileage, draft <-> form conversion, validation mirroring the main process
// contract and retired/default toggles. No DOM involved.
import { describe, expect, it } from "vitest";
import type { GearKind, LocalGear } from "../../../desktop/electron/activity-contract";
import {
  EMPTY_GEAR_ERRORS,
  GEAR_COLOR_PALETTE,
  GEAR_KIND_OPTIONS,
  applyDefaultToggle,
  applyRetiredToggle,
  gearBrandModel,
  gearDraftErrors,
  gearDraftFromGear,
  gearErrorMessage,
  gearKindLabel,
  gearMileageDetail,
  gearMileageText,
  gearRideCountLabel,
  gearStatusLabel,
  newGearDraft,
  normalizeHexColor,
  validateGearDraft,
  type GearDraft,
} from "../../src/screens/bike-locker/gear-model";

function makeGear(overrides: Partial<LocalGear> = {}): LocalGear {
  return {
    id: "33333333-3333-4333-8333-333333333333",
    userId: null,
    name: "Gravel Bike",
    kind: "bike",
    brand: "Canyon",
    model: "Grail",
    color: "#4fd1c5",
    isDefault: false,
    appearance: {},
    mileageM: 0,
    totalMileageM: 12345,
    rideCount: 3,
    retiredAt: null,
    origin: "local",
    uploadState: "pending",
    cloudUpdatedAt: null,
    syncedAt: null,
    claimedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    deletedAt: null,
    ...overrides,
  };
}

function draft(overrides: Partial<GearDraft> = {}): GearDraft {
  return {
    name: "Gravel Bike",
    kind: "bike",
    brand: "Canyon",
    model: "Grail",
    color: "#4fd1c5",
    isDefault: false,
    retired: false,
    ...overrides,
  };
}

describe("gear display helpers", () => {
  it("exposes kind labels/options in a stable order and a palette of valid swatches", () => {
    expect(GEAR_KIND_OPTIONS).toEqual([
      { id: "bike", label: "Bike" },
      { id: "shoes", label: "Shoes" },
      { id: "trainer", label: "Trainer" },
      { id: "other", label: "Other" },
    ]);
    for (const kind of ["bike", "shoes", "trainer", "other"] as GearKind[]) {
      expect(gearKindLabel(kind)).toBe(
        { bike: "Bike", shoes: "Shoes", trainer: "Trainer", other: "Other" }[kind],
      );
    }
    expect(GEAR_COLOR_PALETTE.length).toBeGreaterThanOrEqual(6);
    for (const swatch of GEAR_COLOR_PALETTE) {
      expect(swatch.hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(swatch.label.length).toBeGreaterThan(0);
    }
  });

  it("normalizes hex colors and rejects anything that isn't #rrggbb", () => {
    expect(normalizeHexColor("#4FD1C5")).toBe("#4fd1c5");
    expect(normalizeHexColor("  #fb7185 ")).toBe("#fb7185");
    expect(normalizeHexColor("4fd1c5")).toBeNull();
    expect(normalizeHexColor("#4fd1c")).toBeNull();
    expect(normalizeHexColor("#gggggg")).toBeNull();
    expect(normalizeHexColor("teal")).toBeNull();
    expect(normalizeHexColor("")).toBeNull();
    expect(normalizeHexColor(null)).toBeNull();
    expect(normalizeHexColor(123)).toBeNull();
  });

  it("joins brand and model, skipping blanks", () => {
    expect(gearBrandModel({ brand: "Canyon", model: "Grail" })).toBe("Canyon · Grail");
    expect(gearBrandModel({ brand: "Canyon", model: null })).toBe("Canyon");
    expect(gearBrandModel({ brand: null, model: " Grail " })).toBe("Grail");
    expect(gearBrandModel({ brand: "  ", model: "" })).toBe("");
    expect(gearBrandModel({ brand: null, model: null })).toBe("");
  });

  it("formats mileage and ride counts in metric and imperial units", () => {
    expect(gearMileageText({ totalMileageM: 12345 }, "metric")).toBe("12.3 km");
    expect(gearMileageText({ totalMileageM: 12345 }, "imperial")).toBe("7.7 mi");
    expect(gearMileageText({ totalMileageM: 0 }, "metric")).toBe("0.0 km");
    expect(gearMileageText({ totalMileageM: 160934.4 }, "imperial")).toBe("100.0 mi");
    expect(gearMileageText({ totalMileageM: Number.NaN }, "metric")).toBe("0.0 km");
    expect(gearMileageDetail({ totalMileageM: 12345, rideCount: 3 }, "metric")).toBe(
      "12.3 km · 3 rides",
    );
    expect(gearMileageDetail({ totalMileageM: 1000, rideCount: 1 }, "imperial")).toBe(
      "0.6 mi · 1 ride",
    );
    expect(gearRideCountLabel(0)).toBe("0 rides");
    expect(gearRideCountLabel(1)).toBe("1 ride");
    expect(gearRideCountLabel(1234)).toBe("1,234 rides");
    expect(gearRideCountLabel(-3)).toBe("0 rides");
  });

  it("labels gear status from default/retired flags", () => {
    expect(gearStatusLabel({ isDefault: true, retiredAt: null })).toBe("Default");
    expect(gearStatusLabel({ isDefault: false, retiredAt: null })).toBe("Active");
    expect(gearStatusLabel({ isDefault: false, retiredAt: "2026-12-01T00:00:00.000Z" })).toBe(
      "Retired",
    );
    // Retired always wins even if a stale default flag was passed.
    expect(gearStatusLabel({ isDefault: true, retiredAt: "2026-12-01T00:00:00.000Z" })).toBe(
      "Retired",
    );
  });

  it("maps bridge errors to user-facing copy without leaking internals", () => {
    expect(gearErrorMessage({ code: "not_found", message: "Gear not found." }, "fallback")).toBe(
      "That gear item no longer exists.",
    );
    expect(gearErrorMessage({ code: "unavailable", message: "Gear storage is unavailable." }, "fallback")).toBe(
      "Gear storage is unavailable right now.",
    );
    expect(gearErrorMessage({ code: "invalid_input", message: "name is required." }, "fallback")).toBe(
      "name is required.",
    );
    expect(gearErrorMessage({ code: "invalid_input", message: "  " }, "fallback")).toBe("fallback");
    expect(gearErrorMessage({ code: "storage_error", message: "Gear couldn't be saved." }, "Try again.")).toBe(
      "Try again.",
    );
    expect(gearErrorMessage(null as never, "fallback")).toBe("fallback");
  });
});

describe("gear draft and validation", () => {
  it("defaults new gear to the first-default state and converts stored gear back to a draft", () => {
    expect(newGearDraft(false)).toEqual({
      name: "",
      kind: "bike",
      brand: "",
      model: "",
      color: "",
      isDefault: true,
      retired: false,
    });
    expect(newGearDraft(true)).toMatchObject({ isDefault: false, retired: false, kind: "bike" });
    expect(gearDraftFromGear(makeGear({ isDefault: true }))).toEqual({
      name: "Gravel Bike",
      kind: "bike",
      brand: "Canyon",
      model: "Grail",
      color: "#4fd1c5",
      isDefault: true,
      retired: false,
    });
    expect(
      gearDraftFromGear(makeGear({ brand: null, model: null, color: null, retiredAt: "2026-12-02T00:00:00.000Z" })),
    ).toMatchObject({ brand: "", model: "", color: "", retired: true, isDefault: false });
  });

  it("reports field errors for name, brand/model length, color and retired+default", () => {
    expect(gearDraftErrors(draft())).toEqual(EMPTY_GEAR_ERRORS);
    expect(gearDraftErrors(draft({ name: "   " })).name).toBe("Give your gear a name.");
    expect(gearDraftErrors(draft({ name: "x".repeat(81) })).name).toBe(
      "Keep the name to 80 characters or fewer.",
    );
    expect(gearDraftErrors(draft({ name: "x".repeat(80) })).name).toBeNull();
    expect(gearDraftErrors(draft({ brand: "b".repeat(61) })).brand).toBe(
      "Keep the brand to 60 characters or fewer.",
    );
    expect(gearDraftErrors(draft({ model: "m".repeat(61) })).model).toBe(
      "Keep the model to 60 characters or fewer.",
    );
    expect(gearDraftErrors(draft({ color: "orange" })).color).toBe(
      "Use a hex color like #4fd1c5, or leave it empty.",
    );
    expect(gearDraftErrors(draft({ color: "" })).color).toBeNull();
    expect(gearDraftErrors(draft({ color: "#ABCDEF" })).color).toBeNull();
    expect(gearDraftErrors(draft({ retired: true, isDefault: true })).retired).toBe(
      "Retired gear can't be the default.",
    );
  });

  it("builds a sanitized save input only when the draft is valid", () => {
    const valid = validateGearDraft(
      draft({ name: "  Gravel Bike  ", brand: "  Canyon ", model: "   ", color: " #4FD1C5 ", isDefault: true }),
      "33333333-3333-4333-8333-333333333333",
    );
    expect(valid).toEqual({
      ok: true,
      input: {
        id: "33333333-3333-4333-8333-333333333333",
        name: "Gravel Bike",
        kind: "bike",
        brand: "Canyon",
        model: null,
        color: "#4fd1c5",
        isDefault: true,
        retired: false,
      },
    });
    const newGear = validateGearDraft(draft({ brand: "", model: "", color: "" }));
    expect(newGear).toEqual({
      ok: true,
      input: {
        name: "Gravel Bike",
        kind: "bike",
        brand: null,
        model: null,
        color: null,
        isDefault: false,
        retired: false,
      },
    });
    if (newGear.ok) expect("id" in newGear.input).toBe(false);

    const retired = validateGearDraft(draft({ retired: true, isDefault: true }));
    expect(retired.ok).toBe(false);
    if (!retired.ok) expect(retired.errors.retired).toBe("Retired gear can't be the default.");

    const invalid = validateGearDraft(draft({ name: "", color: "nope" }));
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.errors.name).not.toBeNull();
      expect(invalid.errors.color).not.toBeNull();
    }
  });

  it("toggling retired clears default; toggling default clears retired", () => {
    expect(applyRetiredToggle(draft({ isDefault: true }), true)).toMatchObject({
      retired: true,
      isDefault: false,
    });
    expect(applyRetiredToggle(draft({ retired: true, isDefault: false }), false)).toMatchObject({
      retired: false,
      isDefault: false,
    });
    expect(applyDefaultToggle(draft({ retired: true, isDefault: false }), true)).toMatchObject({
      retired: false,
      isDefault: true,
    });
    expect(applyDefaultToggle(draft({ retired: false, isDefault: true }), false)).toMatchObject({
      retired: false,
      isDefault: false,
    });
  });
});
