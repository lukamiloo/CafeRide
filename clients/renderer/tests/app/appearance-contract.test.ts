// Shared appearance contract: versioned rider/bike colour document defaults,
// forgiving normalization (unknown keys / future versions ignored), strict
// boundary validation and palette/hex helpers.
import { describe, expect, it } from "vitest";
import {
  APPEARANCE_PALETTE,
  APPEARANCE_VERSION,
  DEFAULT_APPEARANCE,
  appearanceEquals,
  cloneAppearance,
  isDefaultAppearance,
  normalizeAppearance,
  normalizeAppearanceHex,
  validateAppearanceInput,
  type RiderAppearance,
} from "../../../desktop/electron/appearance-contract";

describe("appearance contract defaults and normalization", () => {
  it("matches the documented §8.3 version-1 defaults", () => {
    expect(APPEARANCE_VERSION).toBe(1);
    expect(DEFAULT_APPEARANCE).toEqual({
      version: 1,
      rider: { jersey: "#f6c85f", helmet: "#4fd1c5", shorts: "#1f2937" },
      bike: { frame: "#60a5fa", accent: "#fb7185", wheels: "#e5e7eb" },
    });
    expect(APPEARANCE_PALETTE.length).toBeGreaterThanOrEqual(8);
    expect(cloneAppearance(DEFAULT_APPEARANCE)).toEqual(DEFAULT_APPEARANCE);
    expect(cloneAppearance(DEFAULT_APPEARANCE)).not.toBe(DEFAULT_APPEARANCE);
  });

  it("normalizes hex colors to lowercase and rejects malformed values", () => {
    expect(normalizeAppearanceHex("#4FD1C5")).toBe("#4fd1c5");
    expect(normalizeAppearanceHex("  #Fb7185 ")).toBe("#fb7185");
    for (const bad of ["#fff", "4fd1c5", "#gggggg", "red", "", null, 42, undefined]) {
      expect(normalizeAppearanceHex(bad)).toBeNull();
    }
  });

  it("falls back per slot for missing/invalid values and ignores unknown keys", () => {
    expect(normalizeAppearance(null)).toEqual(DEFAULT_APPEARANCE);
    expect(normalizeAppearance("nope")).toEqual(DEFAULT_APPEARANCE);
    expect(normalizeAppearance([])).toEqual(DEFAULT_APPEARANCE);
    expect(
      normalizeAppearance({
        version: 99,
        rider: { jersey: "#AABBCC", helmet: "not-a-color", extra: "#fff" },
        bike: { frame: "#112233", future: { skin: "gold" } },
        inventory: ["hat"],
      }),
    ).toEqual({
      version: 1,
      rider: {
        jersey: "#aabbcc",
        helmet: DEFAULT_APPEARANCE.rider.helmet,
        shorts: DEFAULT_APPEARANCE.rider.shorts,
      },
      bike: {
        frame: "#112233",
        accent: DEFAULT_APPEARANCE.bike.accent,
        wheels: DEFAULT_APPEARANCE.bike.wheels,
      },
    });
  });

  it("compares and detects default appearance", () => {
    const custom: RiderAppearance = {
      ...DEFAULT_APPEARANCE,
      rider: { ...DEFAULT_APPEARANCE.rider, jersey: "#ff0000" },
    };
    expect(isDefaultAppearance(DEFAULT_APPEARANCE)).toBe(true);
    expect(isDefaultAppearance(normalizeAppearance({}))).toBe(true);
    expect(isDefaultAppearance(custom)).toBe(false);
    expect(appearanceEquals(normalizeAppearance(custom), normalizeAppearance(custom))).toBe(true);
    expect(appearanceEquals(custom, DEFAULT_APPEARANCE)).toBe(false);
  });
});

describe("validateAppearanceInput strict boundary validation", () => {
  it("accepts a full or partial document, normalizing lowercase and filling defaults", () => {
    expect(
      validateAppearanceInput({
        version: 1,
        rider: { jersey: "#FF0000", helmet: "#00FF00", shorts: "#0000FF" },
        bike: { frame: "#111111", accent: "#222222", wheels: "#333333" },
        extra: "ignored",
      }),
    ).toEqual({
      ok: true,
      value: {
        version: 1,
        rider: { jersey: "#ff0000", helmet: "#00ff00", shorts: "#0000ff" },
        bike: { frame: "#111111", accent: "#222222", wheels: "#333333" },
      },
    });
    expect(validateAppearanceInput({ rider: { jersey: "#ABCDEF" } })).toEqual({
      ok: true,
      value: {
        ...DEFAULT_APPEARANCE,
        rider: { ...DEFAULT_APPEARANCE.rider, jersey: "#abcdef" },
      },
    });
  });

  it("rejects non-objects, wrong nested shapes, bad versions and invalid colors", () => {
    const invalid: unknown[] = [
      null,
      "colors",
      [],
      { version: "1" },
      { rider: [] },
      { bike: "red" },
      { rider: { jersey: "#fff" } },
      { rider: { helmet: "teal" } },
      { bike: { frame: 42 } },
      { bike: { wheels: "#12345g" } },
    ];
    for (const payload of invalid) {
      expect(validateAppearanceInput(payload).ok, JSON.stringify(payload)).toBe(false);
    }
    const result = validateAppearanceInput({ bike: { accent: "orange" } });
    expect(result).toEqual({
      ok: false,
      error: "Accent: Use a hex color like #4fd1c5.",
    });
  });
});
