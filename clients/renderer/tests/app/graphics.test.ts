import { describe, expect, it } from "vitest";
import {
  DEFAULT_DENSITY,
  DEFAULT_THEME,
  DENSITY_IDS,
  THEMES,
  THEME_IDS,
  applyGraphicsPreferences,
  isInterfaceDensity,
  isThemeId,
  themeOption,
} from "../../src/app/graphics";

describe("graphics catalog", () => {
  it("exposes the supported themes, density options and defaults", () => {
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
  });

  it("guards theme and density ids", () => {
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
  });
});

describe("applyGraphicsPreferences", () => {
  it("writes theme, density and CRT attributes onto the supplied document root", () => {
    const root = { dataset: {} } as unknown as HTMLElement;
    applyGraphicsPreferences({ theme: "daylight", density: "compact", crtEffect: true }, root);
    expect(root.dataset.theme).toBe("daylight");
    expect(root.dataset.density).toBe("compact");
    expect(root.dataset.crt).toBe("on");

    applyGraphicsPreferences({ theme: "coffee", density: "comfortable", crtEffect: false }, root);
    expect(root.dataset.theme).toBe("coffee");
    expect(root.dataset.density).toBe("comfortable");
    expect(root.dataset.crt).toBe("off");
  });
});
