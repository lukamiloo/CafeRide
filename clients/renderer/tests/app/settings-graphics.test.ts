// @vitest-environment jsdom
// Settings → Graphics: Rider profile removal, default Graphics tab, theme
// cards, density/CRT controls, persistence, live DOM application and HUD sync.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PREFERENCES_STORAGE_KEY,
  loadPreferences,
  updatePreferences,
} from "../../src/app/preferences";
import { AppStore } from "../../src/app/store";
import { SettingsScreen } from "../../src/screens/settings";

const screens: SettingsScreen[] = [];
const syncHudPreferences = vi.fn();

afterEach(() => {
  while (screens.length > 0) screens.pop()?.dispose();
  document.body.innerHTML = "";
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-density");
  document.documentElement.removeAttribute("data-crt");
  document.documentElement.removeAttribute("data-motion");
  document.documentElement.removeAttribute("data-hud-opacity");
  document.documentElement.removeAttribute("data-hud-click-through");
  document.documentElement.style.removeProperty("--hud-opacity");
  window.localStorage.clear();
  delete (window as unknown as { caferide?: unknown }).caferide;
  syncHudPreferences.mockReset();
  vi.restoreAllMocks();
});

function mount(store = new AppStore()): SettingsScreen {
  const screen = new SettingsScreen(store, {
    onScan: vi.fn(),
    onSelectDevice: vi.fn(),
  });
  screens.push(screen);
  document.body.appendChild(screen.el);
  return screen;
}

function tabs(screen: SettingsScreen): HTMLButtonElement[] {
  return [...screen.el.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
}

function themeCard(screen: SettingsScreen, id: string): HTMLButtonElement {
  return screen.el.querySelector(`[data-theme-option="${id}"]`) as HTMLButtonElement;
}

describe("Settings → Graphics tab shell", () => {
  it("removes the Rider panel and defaults to the Graphics tab with ARIA wiring", () => {
    const screen = mount();

    // Rider profile controls now live only in Bike Locker → Rider.
    expect(screen.el.querySelector('[data-tab="rider"]')).toBeNull();
    expect(screen.el.querySelector("#settings-panel-rider")).toBeNull();
    for (const id of ["#set-name", "#set-units", "#set-weight", "#set-weight-unit", "#set-ftp"]) {
      expect(screen.el.querySelector(id)).toBeNull();
    }

    const nav = screen.el.querySelector(".settings-nav") as HTMLElement;
    expect(nav.getAttribute("role")).toBe("tablist");
    expect(nav.getAttribute("aria-label")).toBe("Settings sections");
    expect(nav.getAttribute("aria-orientation")).toBe("vertical");

    const allTabs = tabs(screen);
    expect(allTabs.map((tab) => tab.dataset.tab)).toEqual(["graphics", "ride", "sensors"]);
    expect(allTabs[0]?.id).toBe("settings-tab-graphics");
    expect(allTabs[0]?.getAttribute("aria-controls")).toBe("settings-panel-graphics");
    expect(allTabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(allTabs[0]?.tabIndex).toBe(0);
    expect(allTabs[0]?.classList.contains("active")).toBe(true);
    for (const tab of allTabs.slice(1)) {
      expect(tab.getAttribute("aria-selected")).toBe("false");
      expect(tab.tabIndex).toBe(-1);
    }

    const graphicsPanel = screen.el.querySelector("#settings-panel-graphics") as HTMLElement;
    expect(graphicsPanel.getAttribute("role")).toBe("tabpanel");
    expect(graphicsPanel.getAttribute("aria-labelledby")).toBe("settings-tab-graphics");
    expect(graphicsPanel.hidden).toBe(false);
    expect(screen.el.querySelector('[data-panel="ride"]')?.hasAttribute("hidden")).toBe(true);
    expect(screen.el.querySelector('[data-panel="sensors"]')?.hasAttribute("hidden")).toBe(true);

    // Default graphics preferences apply immediately on construction.
    expect(document.documentElement.dataset.theme).toBe("coffee");
    expect(document.documentElement.dataset.density).toBe("comfortable");
    expect(document.documentElement.dataset.crt).toBe("off");
    expect(document.documentElement.dataset.motion).toBe("system");
  });

  it("keeps arrow/Home/End keyboard tab navigation", () => {
    const screen = mount();
    const nav = screen.el.querySelector(".settings-nav") as HTMLElement;
    const allTabs = tabs(screen);

    nav.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(allTabs[1]?.getAttribute("aria-selected")).toBe("true");
    expect(allTabs[1]?.tabIndex).toBe(0);
    expect((screen.el.querySelector("#settings-panel-ride") as HTMLElement).hidden).toBe(false);
    expect((screen.el.querySelector("#settings-panel-graphics") as HTMLElement).hidden).toBe(true);

    nav.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    expect(allTabs[2]?.getAttribute("aria-selected")).toBe("true");
    expect(allTabs[2]?.tabIndex).toBe(0);

    nav.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(allTabs[0]?.getAttribute("aria-selected")).toBe("true");

    nav.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    expect(allTabs[2]?.getAttribute("aria-selected")).toBe("true");

    nav.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    expect(allTabs[0]?.getAttribute("aria-selected")).toBe("true");
  });

  it("still wires the Ride tab HUD customization controls", () => {
    const screen = mount();
    const allTabs = tabs(screen);
    allTabs[1]?.click();
    expect((screen.el.querySelector("#settings-panel-ride") as HTMLElement).hidden).toBe(false);

    const large = screen.el.querySelector('[data-hud-size="large"]') as HTMLButtonElement;
    large.click();
    expect(loadPreferences().hudSize).toBe("large");
    expect(large.getAttribute("aria-pressed")).toBe("true");

    const gradient = screen.el.querySelector("#set-hud-gradient") as HTMLInputElement;
    gradient.checked = false;
    gradient.dispatchEvent(new Event("change", { bubbles: true }));
    expect(loadPreferences().hudGradientMap).toBe(false);
  });

  it("renders an accessible trainer difficulty slider with live readout and persistence", () => {
    (window as unknown as { caferide: unknown }).caferide = { syncHudPreferences };
    const screen = mount();
    tabs(screen)[1]?.click();

    const slider = screen.el.querySelector("#set-trainer-difficulty") as HTMLInputElement;
    const output = screen.el.querySelector("#set-trainer-difficulty-value") as HTMLOutputElement;
    const label = screen.el.querySelector('label[for="set-trainer-difficulty"]') as HTMLLabelElement;
    expect(slider.type).toBe("range");
    expect(slider.min).toBe("50");
    expect(slider.max).toBe("150");
    expect(slider.step).toBe("5");
    expect(slider.value).toBe("100");
    expect(slider.getAttribute("aria-valuetext")).toBe("100%");
    expect(slider.getAttribute("aria-describedby")).toBe(
      "set-trainer-difficulty-hint set-trainer-difficulty-scale",
    );
    expect(label.textContent).toBe("Trainer difficulty");
    expect(output.textContent).toBe("100%");
    expect(screen.el.querySelector("#set-trainer-difficulty-hint")?.textContent).toContain(
      "50%",
    );
    expect(screen.el.querySelector("#set-trainer-difficulty-scale")?.textContent).toContain(
      "150% · Amplify",
    );

    slider.value = "75";
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    expect(loadPreferences().trainerDifficultyPct).toBe(75);
    expect(slider.getAttribute("aria-valuetext")).toBe("75%");
    expect(output.textContent).toBe("75%");
    expect(JSON.parse(window.localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null").trainerDifficultyPct).toBe(75);
    expect(syncHudPreferences).toHaveBeenCalledTimes(1);
    expect(syncHudPreferences.mock.calls[0]?.[0]).toContain('"trainerDifficultyPct":75');

    // Re-dispatching the same slider value is a no-op (no redundant write/sync).
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    expect(syncHudPreferences).toHaveBeenCalledTimes(1);

    // External preference updates (e.g. profile hydration/another window) sync live.
    updatePreferences({ trainerDifficultyPct: 130 });
    expect(slider.value).toBe("130");
    expect(slider.getAttribute("aria-valuetext")).toBe("130%");
    expect(output.textContent).toBe("130%");
  });

  it("hydrates a stored trainer difficulty value on mount", () => {
    window.localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ trainerDifficultyPct: 125 }),
    );
    const screen = mount();
    const slider = screen.el.querySelector("#set-trainer-difficulty") as HTMLInputElement;
    const output = screen.el.querySelector("#set-trainer-difficulty-value") as HTMLOutputElement;
    expect(loadPreferences().trainerDifficultyPct).toBe(125);
    expect(slider.value).toBe("125");
    expect(slider.getAttribute("aria-valuetext")).toBe("125%");
    expect(output.textContent).toBe("125%");
  });
});

describe("Settings → Graphics controls", () => {
  it("renders theme preview cards and applies/persists a selected theme live", () => {
    (window as unknown as { caferide: unknown }).caferide = { syncHudPreferences };
    const screen = mount();

    const cards = [...screen.el.querySelectorAll<HTMLButtonElement>("[data-theme-option]")];
    expect(cards.map((card) => card.dataset.themeOption)).toEqual([
      "coffee",
      "daylight",
      "contrast",
    ]);
    expect(
      [...cards[0]!.querySelectorAll(".theme-swatches span")].map(
        (swatch) => (swatch as HTMLElement).style.background,
      ),
    ).toHaveLength(4);
    expect(cards.map((card) => card.querySelector(".theme-card-name")?.textContent)).toEqual([
      "Coffee",
      "Daylight",
      "High Contrast",
    ]);
    expect(themeCard(screen, "coffee").getAttribute("aria-pressed")).toBe("true");
    expect(themeCard(screen, "daylight").getAttribute("aria-pressed")).toBe("false");

    themeCard(screen, "daylight").click();
    expect(document.documentElement.dataset.theme).toBe("daylight");
    expect(themeCard(screen, "daylight").getAttribute("aria-pressed")).toBe("true");
    expect(themeCard(screen, "coffee").getAttribute("aria-pressed")).toBe("false");
    expect(themeCard(screen, "daylight").classList.contains("active")).toBe(true);
    expect(loadPreferences().theme).toBe("daylight");
    expect(JSON.parse(window.localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null").theme).toBe(
      "daylight",
    );
    expect(syncHudPreferences).toHaveBeenCalledTimes(1);
    expect(syncHudPreferences.mock.calls[0]?.[0]).toBe(JSON.stringify(loadPreferences()));

    themeCard(screen, "contrast").click();
    expect(document.documentElement.dataset.theme).toBe("contrast");
    expect(themeCard(screen, "contrast").getAttribute("aria-pressed")).toBe("true");
    expect(loadPreferences().theme).toBe("contrast");
    expect(syncHudPreferences).toHaveBeenCalledTimes(2);

    // Re-selecting the active theme is a no-op (no redundant write/sync).
    themeCard(screen, "contrast").click();
    expect(syncHudPreferences).toHaveBeenCalledTimes(2);
  });

  it("applies and persists density and CRT scanline preferences", () => {
    (window as unknown as { caferide: unknown }).caferide = { syncHudPreferences };
    const screen = mount();

    const densityButtons = [
      ...screen.el.querySelectorAll<HTMLButtonElement>("[data-density]"),
    ];
    expect(densityButtons.map((btn) => btn.dataset.density)).toEqual([
      "comfortable",
      "compact",
    ]);
    expect(densityButtons[0]?.getAttribute("aria-pressed")).toBe("true");

    densityButtons[1]!.click();
    expect(document.documentElement.dataset.density).toBe("compact");
    expect(densityButtons[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(densityButtons[0]!.getAttribute("aria-pressed")).toBe("false");
    expect(loadPreferences().density).toBe("compact");
    expect(syncHudPreferences.mock.calls.at(-1)?.[0]).toContain('"density":"compact"');

    const crt = screen.el.querySelector("#set-crt") as HTMLInputElement;
    expect(crt.checked).toBe(false);
    crt.checked = true;
    crt.dispatchEvent(new Event("change", { bubbles: true }));
    expect(document.documentElement.dataset.crt).toBe("on");
    expect(loadPreferences().crtEffect).toBe(true);
    expect(syncHudPreferences.mock.calls.at(-1)?.[0]).toContain('"crtEffect":true');

    crt.checked = false;
    crt.dispatchEvent(new Event("change", { bubbles: true }));
    expect(document.documentElement.dataset.crt).toBe("off");
    expect(loadPreferences().crtEffect).toBe(false);
  });

  it("applies, persists and HUD-syncs the Manual Reduce motion override", () => {
    (window as unknown as { caferide: unknown }).caferide = { syncHudPreferences };
    const screen = mount();

    const motionButtons = [
      ...screen.el.querySelectorAll<HTMLButtonElement>("[data-motion-option]"),
    ];
    expect(motionButtons.map((btn) => btn.dataset.motionOption)).toEqual([
      "system",
      "reduce",
    ]);
    expect(motionButtons.map((btn) => btn.textContent)).toEqual([
      "System default",
      "Reduce motion",
    ]);
    expect(
      screen.el.querySelector("#set-motion")?.getAttribute("aria-labelledby"),
    ).toBe("set-motion-label");
    expect(motionButtons[0]?.getAttribute("aria-pressed")).toBe("true");
    expect(motionButtons[1]?.getAttribute("aria-pressed")).toBe("false");
    expect(document.documentElement.dataset.motion).toBe("system");

    motionButtons[1]!.click();
    expect(document.documentElement.dataset.motion).toBe("reduce");
    expect(loadPreferences().motion).toBe("reduce");
    expect(motionButtons[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(motionButtons[0]!.getAttribute("aria-pressed")).toBe("false");
    expect(motionButtons[1]!.classList.contains("active")).toBe(true);
    expect(syncHudPreferences.mock.calls.at(-1)?.[0]).toContain('"motion":"reduce"');

    // Re-selecting the active option is a no-op (no redundant write/sync).
    const syncCount = syncHudPreferences.mock.calls.length;
    motionButtons[1]!.click();
    expect(syncHudPreferences.mock.calls.length).toBe(syncCount);

    motionButtons[0]!.click();
    expect(document.documentElement.dataset.motion).toBe("system");
    expect(loadPreferences().motion).toBe("system");
    expect(motionButtons[0]!.getAttribute("aria-pressed")).toBe("true");
  });

  it("loads stored graphics preferences on mount and syncs external changes live", () => {
    window.localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        theme: "contrast",
        density: "compact",
        crtEffect: true,
        motion: "reduce",
      }),
    );
    const screen = mount();

    expect(document.documentElement.dataset.theme).toBe("contrast");
    expect(document.documentElement.dataset.density).toBe("compact");
    expect(document.documentElement.dataset.crt).toBe("on");
    expect(document.documentElement.dataset.motion).toBe("reduce");
    expect(themeCard(screen, "contrast").getAttribute("aria-pressed")).toBe("true");
    expect(
      screen.el.querySelector('[data-density="compact"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect((screen.el.querySelector("#set-crt") as HTMLInputElement).checked).toBe(true);
    expect(
      screen.el.querySelector('[data-motion-option="reduce"]')?.getAttribute("aria-pressed"),
    ).toBe("true");

    // A profile/cloud hydration or another consumer updating preferences
    // re-themes the dashboard and updates the Graphics controls.
    updatePreferences({
      theme: "daylight",
      density: "comfortable",
      crtEffect: false,
      motion: "system",
    });
    expect(document.documentElement.dataset.theme).toBe("daylight");
    expect(document.documentElement.dataset.density).toBe("comfortable");
    expect(document.documentElement.dataset.crt).toBe("off");
    expect(document.documentElement.dataset.motion).toBe("system");
    expect(themeCard(screen, "daylight").getAttribute("aria-pressed")).toBe("true");
    expect(themeCard(screen, "contrast").getAttribute("aria-pressed")).toBe("false");
    expect(
      screen.el.querySelector('[data-density="comfortable"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect((screen.el.querySelector("#set-crt") as HTMLInputElement).checked).toBe(false);
    expect(
      screen.el.querySelector('[data-motion-option="system"]')?.getAttribute("aria-pressed"),
    ).toBe("true");
  });
});
