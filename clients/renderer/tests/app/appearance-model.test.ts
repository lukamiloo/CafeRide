// Pure Appearance view-model tests: draft mapping, palette swatches, inline
// validation, dirty tracking, preview fallback and reset defaults.
import { describe, expect, it } from "vitest";
import { DEFAULT_APPEARANCE } from "../../../desktop/electron/appearance-contract";
import {
  APPEARANCE_FIELD_IDS,
  APPEARANCE_SLOTS,
  appearanceDraftDirty,
  appearanceDraftErrors,
  appearanceDraftFromAppearance,
  appearanceDraftToDocument,
  applySwatch,
  defaultAppearanceDraft,
  isDefaultAppearanceDraft,
  previewAppearance,
  validateAppearanceDraft,
  type AppearanceDraft,
} from "../../src/screens/bike-locker/appearance-model";

function draft(overrides: Partial<AppearanceDraft> = {}): AppearanceDraft {
  return {
    jersey: "#f6c85f",
    helmet: "#4fd1c5",
    shorts: "#1f2937",
    frame: "#60a5fa",
    accent: "#fb7185",
    wheels: "#e5e7eb",
    ...overrides,
  };
}

describe("appearance draft helpers", () => {
  it("maps the versioned document to/from stable draft slots and labels every field", () => {
    const fromDoc = appearanceDraftFromAppearance(DEFAULT_APPEARANCE);
    expect(fromDoc).toEqual(draft());
    expect(appearanceDraftToDocument(fromDoc)).toEqual(DEFAULT_APPEARANCE);
    expect(defaultAppearanceDraft()).toEqual(draft());
    expect(isDefaultAppearanceDraft(draft())).toBe(true);
    expect(isDefaultAppearanceDraft(draft({ jersey: "#ff0000" }))).toBe(false);
    expect(APPEARANCE_SLOTS.map((slot) => slot.slot)).toEqual([
      "jersey",
      "helmet",
      "shorts",
      "frame",
      "accent",
      "wheels",
    ]);
    expect(APPEARANCE_FIELD_IDS).toEqual({
      jersey: "locker-appearance-jersey",
      helmet: "locker-appearance-helmet",
      shorts: "locker-appearance-shorts",
      frame: "locker-appearance-frame",
      accent: "locker-appearance-accent",
      wheels: "locker-appearance-wheels",
    });
  });

  it("normalizes and validates hex inputs, reporting per-field errors", () => {
    expect(appearanceDraftErrors(draft())).toEqual({
      jersey: null,
      helmet: null,
      shorts: null,
      frame: null,
      accent: null,
      wheels: null,
    });
    const errors = appearanceDraftErrors(draft({ jersey: "red", wheels: "#fff" }));
    expect(errors.jersey).toBe("Use a hex color like #4fd1c5.");
    expect(errors.wheels).toBe("Use a hex color like #4fd1c5.");
    expect(errors.helmet).toBeNull();

    const valid = validateAppearanceDraft(
      draft({ jersey: "#FF0000", helmet: " #00FF00 ", accent: "#123ABC" }),
    );
    expect(valid).toEqual({
      ok: true,
      appearance: {
        version: 1,
        rider: { jersey: "#ff0000", helmet: "#00ff00", shorts: "#1f2937" },
        bike: { frame: "#60a5fa", accent: "#123abc", wheels: "#e5e7eb" },
      },
    });
    const invalid = validateAppearanceDraft(draft({ frame: "", accent: "#12345" }));
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.errors.frame).toBe("Use a hex color like #4fd1c5.");
      expect(invalid.errors.accent).toBe("Use a hex color like #4fd1c5.");
    }
  });

  it("tracks dirty state by normalized colour values and applies swatches", () => {
    const base = draft();
    expect(appearanceDraftDirty(base, base)).toBe(false);
    expect(appearanceDraftDirty(draft({ jersey: "#F6C85F" }), base)).toBe(false);
    expect(appearanceDraftDirty(draft({ jersey: "#ff0000" }), base)).toBe(true);
    expect(appearanceDraftDirty(draft({ wheels: "" }), base)).toBe(true);
    expect(applySwatch(base, "frame", "#ABCDEF")).toEqual({ ...base, frame: "#abcdef" });
    expect(base.frame).toBe("#60a5fa");
  });

  it("builds a safe live preview while some fields are mid-edit", () => {
    const fallback = appearanceDraftToDocument(
      draft({ jersey: "#123456", frame: "#654321" }),
    );
    const preview = previewAppearance(
      draft({ jersey: "not-yet", frame: "#abcdef", wheels: "#111" }),
      fallback,
    );
    expect(preview.rider.jersey).toBe("#123456");
    expect(preview.bike.frame).toBe("#abcdef");
    expect(preview.bike.wheels).toBe(DEFAULT_APPEARANCE.bike.wheels);
  });
});
