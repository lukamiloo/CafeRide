// @vitest-environment jsdom
// Shared graphics application for the dashboard and pop-out HUD, plus static
// checks that both documents load the theme/effect CSS.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { applyGraphicsPreferences } from "../../src/app/graphics";
import { parsePreferencesJson } from "../../src/app/preferences";

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererSrc = (relative: string): string =>
  readFileSync(path.resolve(here, "../../src", relative), "utf8");

afterEach(() => {
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-density");
  document.documentElement.removeAttribute("data-crt");
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.removeAttribute("data-hud-opacity");
  document.documentElement.removeAttribute("data-hud-click-through");
  document.documentElement.style.removeProperty("--hud-opacity");
});

describe("HUD graphics sync", () => {
  it("applies the shared preferences JSON payload to the HUD document root", () => {
    const payload = JSON.stringify({
      hudSize: "large",
      theme: "daylight",
      density: "compact",
      crtEffect: true,
      motion: "reduce",
    });
    const prefs = parsePreferencesJson(payload);
    expect(prefs).not.toBeNull();
    applyGraphicsPreferences(prefs!);
    expect(document.documentElement.dataset.theme).toBe("daylight");
    expect(document.documentElement.dataset.density).toBe("compact");
    expect(document.documentElement.dataset.crt).toBe("on");
    expect(document.documentElement.dataset.motion).toBe("reduce");

    const legacy = parsePreferencesJson(JSON.stringify({ hudSize: "compact" }));
    applyGraphicsPreferences(legacy!);
    expect(document.documentElement.dataset.theme).toBe("coffee");
    expect(document.documentElement.dataset.density).toBe("comfortable");
    expect(document.documentElement.dataset.crt).toBe("off");
    expect(document.documentElement.dataset.motion).toBe("system");
  });

  it("wires both dashboard Settings and the HUD screen through the shared helper", () => {
    const hud = rendererSrc("screens/hud.ts");
    expect(hud).toContain('import { applyGraphicsPreferences } from "../app/graphics";');
    expect(hud).toContain("applyGraphicsPreferences(prefs);");
    expect(hud).toContain("onPreferences((json) =>");
    // The HUD refreshes its motion watcher from IPC preference payloads.
    expect(hud).toContain("watchReducedMotion(");
    expect(hud).toContain("this.motionWatch?.refresh();");
    expect(hud).toContain("listenToPreferences: false");

    const settings = rendererSrc("screens/settings.ts");
    expect(settings).toContain("applyGraphicsPreferences(this.prefs)");
    expect(settings).toContain("applyGraphicsPreferences(prefs)");
    expect(settings).toContain("THEMES");
    expect(settings).toContain("MOTION_OPTIONS");
    expect(settings).toContain("data-motion-option");
  });

  it("defines theme tokens, density, CRT and motion-override styles for both documents", () => {
    const themes = rendererSrc("styles/themes.css");
    expect(themes).toContain(':root[data-theme="daylight"]');
    expect(themes).toContain(':root[data-theme="contrast"]');
    expect(themes).toContain("--hud-bg-a");
    expect(themes).toContain('html[data-density="compact"]');
    expect(themes).toContain('html[data-crt="on"] body::after');
    expect(themes).toContain('html[data-motion="reduce"] *');
    expect(rendererSrc("styles/tokens.css")).toContain('@import "./themes.css";');
    expect(rendererSrc("styles/hud.css")).toContain('html[data-crt="on"] .hud::after');
    expect(rendererSrc("styles/hud.css")).toContain('html[data-density="compact"]');
    expect(rendererSrc("styles/hud.css")).toContain('html[data-motion="reduce"] .hud *');
  });
});
