// @vitest-environment jsdom
// Theme-switch regression coverage for Free Ride: switching High Contrast back
// to Coffee/Daylight must restore the active theme before the trail picker and
// in-game Pixel Trail map open, and every theme override for trail/map UI must
// stay scoped to non-default themes so Coffee keeps its base styles.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TelemetryClient } from "@caferide/core";
import {
  PREFERENCES_STORAGE_KEY,
  loadPreferences,
} from "../../src/app/preferences";
import { AppStore } from "../../src/app/store";
import { RideScreen } from "../../src/screens/ride";
import { SettingsScreen } from "../../src/screens/settings";

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererSrc = (relative: string): string =>
  readFileSync(path.resolve(here, "../../src", relative), "utf8");

function fakeContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const target: Record<PropertyKey, unknown> = { canvas };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (prop === "measureText") return () => ({ width: 0 });
      if (
        prop === "createLinearGradient" ||
        prop === "createRadialGradient" ||
        prop === "createPattern"
      ) {
        return () => ({ addColorStop() {} });
      }
      if (prop === "getImageData") return () => ({ data: new Uint8ClampedArray(4) });
      if (prop === "setTransform") {
        const fn = () => {};
        t[prop] = fn;
        return fn;
      }
      const fn = () => {};
      t[prop] = fn;
      return fn;
    },
    set(t, prop, value) {
      t[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

interface Harness {
  store: AppStore;
  settings: SettingsScreen;
  ride: RideScreen;
}

let harness: Harness | null = null;

function makeHarness(): Harness {
  const store = new AppStore();
  const client = {
    sendSetTargetPower: vi.fn(),
    sendSetTrainerSimGrade: vi.fn(),
    stopWorkout: vi.fn(),
    setWorkoutPaused: vi.fn(),
    startWorkout: vi.fn(),
  } as unknown as TelemetryClient;
  const settings = new SettingsScreen(store, {
    onScan: vi.fn(),
    onSelectDevice: vi.fn(),
  });
  const ride = new RideScreen(store, client, {
    onHome: vi.fn(),
    onRequestTrailPicker: () => ride.openTrailPicker(),
  });
  document.body.append(settings.el, ride.el);
  return { store, settings, ride };
}

function themeCard(root: ParentNode, id: string): HTMLButtonElement {
  const card = root.querySelector(`[data-theme-option="${id}"]`);
  if (!card) throw new Error(`missing theme card ${id}`);
  return card as HTMLButtonElement;
}

function trailCards(ride: RideScreen): HTMLButtonElement[] {
  return [...ride.el.querySelectorAll<HTMLButtonElement>(".trail-choice")];
}

beforeEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-density");
  document.documentElement.removeAttribute("data-crt");
  document.documentElement.removeAttribute("data-motion");
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    },
  );
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (
    this: HTMLCanvasElement,
  ) {
    return fakeContext(this);
  } as unknown as HTMLCanvasElement["getContext"]);
  Object.defineProperty(window, "caferide", {
    configurable: true,
    writable: true,
    value: undefined,
  });
});

afterEach(() => {
  harness?.ride.dispose();
  harness?.settings.dispose();
  harness?.store.dispose();
  harness = null;
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-density");
  document.documentElement.removeAttribute("data-crt");
  document.documentElement.removeAttribute("data-motion");
  window.localStorage.clear();
  delete (window as unknown as { caferide?: unknown }).caferide;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Free Ride theme switching", () => {
  it("restores Coffee and Daylight before opening the trail picker and map", () => {
    harness = makeHarness();
    const { settings, ride } = harness;

    expect(document.documentElement.dataset.theme).toBe("coffee");

    // Select High Contrast, then switch back to Coffee before entering Free Ride.
    themeCard(settings.el, "contrast").click();
    expect(document.documentElement.dataset.theme).toBe("contrast");
    expect(loadPreferences().theme).toBe("contrast");
    expect(
      JSON.parse(window.localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null").theme,
    ).toBe("contrast");

    themeCard(settings.el, "coffee").click();
    expect(document.documentElement.dataset.theme).toBe("coffee");
    expect(loadPreferences().theme).toBe("coffee");

    ride.onShow();
    expect(document.documentElement.dataset.theme).toBe("coffee");
    expect((ride.el.querySelector("#trail-picker") as HTMLElement).hidden).toBe(false);
    expect(trailCards(ride).length).toBeGreaterThan(0);

    // Opening the in-game Pixel Trail map must not resurrect the old theme.
    trailCards(ride)[0]!.click();
    expect(document.documentElement.dataset.theme).toBe("coffee");
    expect((ride.el.querySelector("#free-ride-trail") as HTMLElement).hidden).toBe(false);

    // Same flow for High Contrast -> Daylight.
    ride.onHide();
    themeCard(settings.el, "contrast").click();
    expect(document.documentElement.dataset.theme).toBe("contrast");
    themeCard(settings.el, "daylight").click();
    expect(document.documentElement.dataset.theme).toBe("daylight");
    expect(loadPreferences().theme).toBe("daylight");

    ride.onShow();
    expect(document.documentElement.dataset.theme).toBe("daylight");
    expect((ride.el.querySelector("#trail-picker") as HTMLElement).hidden).toBe(false);
    expect(trailCards(ride).length).toBeGreaterThan(0);
    trailCards(ride)[1]!.click();
    expect(document.documentElement.dataset.theme).toBe("daylight");
    expect((ride.el.querySelector("#free-ride-trail") as HTMLElement).hidden).toBe(false);
  }, 20_000);
});

interface ParsedRule {
  prelude: string;
  body: string;
}

function parseStyleRules(css: string): ParsedRule[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: ParsedRule[] = [];
  let cursor = 0;
  const readBlock = (start: number): { body: string; end: number } => {
    let depth = 1;
    let i = start;
    while (i < source.length && depth > 0) {
      if (source[i] === "{") depth++;
      else if (source[i] === "}") depth--;
      i++;
    }
    return { body: source.slice(start, i - 1), end: i };
  };
  while (cursor < source.length) {
    const open = source.indexOf("{", cursor);
    if (open < 0) break;
    const prelude = source
      .slice(cursor, open)
      .replace(/\s+/g, " ")
      .trim();
    const block = readBlock(open + 1);
    cursor = block.end;
    if (prelude.startsWith("@")) {
      // Walk nested rules inside @media / @keyframes so scoped checks still
      // see grouped selectors if any are added later.
      if (prelude.startsWith("@media")) rules.push(...parseStyleRules(block.body));
      continue;
    }
    if (prelude) rules.push({ prelude, body: block.body.replace(/\s+/g, " ") });
  }
  return rules;
}

describe("Free Ride / Pixel Trail theme CSS", () => {
  const themes = rendererSrc("styles/themes.css");
  const rules = parseStyleRules(themes);
  const themeScope = ':root:is([data-theme="daylight"], [data-theme="contrast"])';

  const requiredMapSelectors = [
    ".trail-menubar",
    ".trail-menu-btn",
    ".trail-chip",
    ".trail-elevation",
    ".trail-telemetry",
    ".trail-erg-slot .erg",
    ".trail-caption",
    ".trail-loop-toggle",
    ".trail-toast",
    ".trail-offline",
    ".trail-finish-card",
    ".trail-finish-tagline",
    ".trail-finish-btn",
    ".trail-stamp",
    ".trail-stat.dist",
  ];
  const requiredPickerSelectors = [
    ".trail-picker",
    ".trail-choice",
    ".trail-choice-profile",
    ".trail-picker-top .back",
    ".trail-choice-preview",
  ];

  it("overrides Pixel Trail map and trail picker chrome for non-default themes only", () => {
    for (const selector of [...requiredMapSelectors, ...requiredPickerSelectors]) {
      const selectorRe = new RegExp(
        `(?:^|[\\s>+~,(])${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s,])`,
      );
      const matching = rules.filter((rule) => selectorRe.test(rule.prelude));
      expect(matching.length, `expected theme rules for ${selector}`).toBeGreaterThan(0);
      for (const rule of matching) {
        expect(
          rule.prelude.includes(themeScope),
          `${selector} rule must be scoped to daylight/contrast: ${rule.prelude}`,
        ).toBe(true);
      }
    }
  });

  it("keeps all trail/map theme rules scoped so Coffee falls back to base styles", () => {
    const trailRules = rules.filter((rule) => /\.trail-/.test(rule.prelude));
    expect(trailRules.length).toBeGreaterThan(0);
    for (const rule of trailRules) {
      expect(
        rule.prelude.includes(themeScope),
        `unscoped trail rule would stick in Coffee: ${rule.prelude}`,
      ).toBe(true);
    }
  });

  it("uses theme tokens for map surfaces, ink and controls", () => {
    const ruleFor = (selector: string): ParsedRule => {
      const found = rules.find(
        (rule) =>
          rule.prelude.includes(themeScope) &&
          rule.prelude.endsWith(`body ${selector}`) &&
          (selector !== ".trail-loop-toggle" ||
            !rule.prelude.includes(".trail-loop-toggle.")),
      );
      if (!found) throw new Error(`missing scoped rule for ${selector}`);
      return found;
    };
    expect(ruleFor(".trail-chip").body).toContain("background: var(--surface-chrome)");
    expect(ruleFor(".trail-telemetry").body).toContain("background: var(--surface-chrome)");
    expect(ruleFor(".trail-elevation").body).toContain("background: var(--surface-chrome)");
    expect(ruleFor(".trail-erg-slot .erg").body).toContain("background: var(--surface-chrome)");
    expect(ruleFor(".trail-caption").body).toContain("var(--surface-chrome)");
    expect(ruleFor(".trail-finish-card").body).toContain("var(--panel-grad-a)");
    expect(ruleFor(".trail-toast").body).toContain("color: var(--amber-ink)");
    expect(ruleFor(".trail-loop-toggle.on").body).toContain("color: var(--amber-ink)");
    expect(ruleFor(".trail-stat.dist").body).toContain("--stat-color: var(--cream)");
  });
});
