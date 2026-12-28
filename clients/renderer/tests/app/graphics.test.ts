import { describe, expect, it } from "vitest";
import {
  DEFAULT_DENSITY,
  DEFAULT_MOTION,
  DEFAULT_THEME,
  DENSITY_IDS,
  MOTION_IDS,
  MOTION_OPTIONS,
  THEMES,
  THEME_IDS,
  applyGraphicsPreferences,
  isInterfaceDensity,
  isMotionPreference,
  isThemeId,
  themeOption,
} from "../../src/app/graphics";

describe("graphics catalog", () => {
  it("exposes the supported themes, density options, motion options and defaults", () => {
    expect(THEME_IDS).toEqual(["coffee", "daylight", "contrast"]);
    expect(THEMES.map((theme) => theme.id)).toEqual([...THEME_IDS]);
    expect(THEMES.map((theme) => theme.name)).toEqual(["Coffee", "Daylight", "High Contrast"]);
    for (const theme of THEMES) {
      expect(theme.description.length).toBeGreaterThan(0);
      expect(theme.swatches).toHaveLength(4);
      for (const swatch of theme.swatches) expect(swatch).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(themeOption("daylight").name).toBe("Daylight");
    expect(themeOption("contrast").name).toBe("High Contrast");
    expect(DENSITY_IDS).toEqual(["comfortable", "compact"]);
    expect(DEFAULT_THEME).toBe("coffee");
    expect(DEFAULT_DENSITY).toBe("comfortable");
    expect(MOTION_IDS).toEqual(["system", "reduce"]);
    expect(MOTION_OPTIONS.map((option) => option.id)).toEqual([...MOTION_IDS]);
    expect(MOTION_OPTIONS.map((option) => option.label)).toEqual([
      "System default",
      "Reduce motion",
    ]);
    for (const option of MOTION_OPTIONS) {
      expect(option.description.length).toBeGreaterThan(0);
    }
    expect(DEFAULT_MOTION).toBe("system");
  });

  it("guards theme, density and motion ids", () => {
    expect(isThemeId("coffee")).toBe(true);
    expect(isThemeId("daylight")).toBe(true);
    expect(isThemeId("contrast")).toBe(true);
    for (const bad of ["Coffee", "neon", "", null, undefined, 1]) {
      expect(isThemeId(bad)).toBe(false);
    }
    expect(isInterfaceDensity("comfortable")).toBe(true);
    expect(isInterfaceDensity("compact")).toBe(true);
    for (const bad of ["Compact", "dense", "", null, undefined, true]) {
      expect(isInterfaceDensity(bad)).toBe(false);
    }
    expect(isMotionPreference("system")).toBe(true);
    expect(isMotionPreference("reduce")).toBe(true);
    for (const bad of ["Reduce", "off", "", null, undefined, true, false]) {
      expect(isMotionPreference(bad)).toBe(false);
    }
  });
});

describe("applyGraphicsPreferences", () => {
  it("writes theme, density, CRT and motion attributes onto the supplied document root", () => {
    const root = { dataset: {} } as unknown as HTMLElement;
    applyGraphicsPreferences(
      { theme: "daylight", density: "compact", crtEffect: true, motion: "reduce" },
      root,
    );
    expect(root.dataset.theme).toBe("daylight");
    expect(root.dataset.density).toBe("compact");
    expect(root.dataset.crt).toBe("on");
    expect(root.dataset.motion).toBe("reduce");

    applyGraphicsPreferences(
      { theme: "coffee", density: "comfortable", crtEffect: false, motion: "system" },
      root,
    );
    expect(root.dataset.theme).toBe("coffee");
    expect(root.dataset.density).toBe("comfortable");
    expect(root.dataset.crt).toBe("off");
    expect(root.dataset.motion).toBe("system");
  });
});
