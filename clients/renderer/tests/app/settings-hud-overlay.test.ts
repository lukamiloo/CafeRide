// @vitest-environment jsdom
// Settings → Ride → Pop-out HUD overlay controls: opacity slider, auto-open and
// click-through switches, ARIA wiring, live persistence, HUD sync and root state.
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

function mount(): SettingsScreen {
  (window as unknown as { caferide: unknown }).caferide = { syncHudPreferences };
  const screen = new SettingsScreen(new AppStore(), {
    onScan: vi.fn(),
    onSelectDevice: vi.fn(),
  });
  screens.push(screen);
  document.body.appendChild(screen.el);
  const rideTab = screen.el.querySelector('[data-tab="ride"]') as HTMLButtonElement;
  rideTab.click();
  return screen;
}

describe("Settings → Ride → HUD overlay controls", () => {
  it("renders an accessible HUD opacity slider with live readout and persistence", () => {
    const screen = mount();
    const slider = screen.el.querySelector("#set-hud-opacity") as HTMLInputElement;
    const output = screen.el.querySelector("#set-hud-opacity-value") as HTMLOutputElement;
    const label = screen.el.querySelector('label[for="set-hud-opacity"]') as HTMLLabelElement;

    expect(slider.type).toBe("range");
    expect(slider.min).toBe("60");
    expect(slider.max).toBe("100");
    expect(slider.step).toBe("5");
    expect(slider.value).toBe("100");
    expect(slider.getAttribute("aria-valuetext")).toBe("100%");
    expect(slider.getAttribute("aria-describedby")).toBe(
      "set-hud-opacity-hint set-hud-opacity-scale",
    );
    expect(label.textContent).toBe("HUD opacity");
    expect(output.textContent).toBe("100%");
    expect(screen.el.querySelector("#set-hud-opacity-hint")?.textContent).toContain(
      "transparent",
    );
    expect(screen.el.querySelector("#set-hud-opacity-scale")?.textContent).toContain(
      "60% · Translucent",
    );
    expect(screen.el.querySelector("#set-hud-opacity-scale")?.textContent).toContain(
      "100% · Solid",
    );

    expect(document.documentElement.style.getPropertyValue("--hud-opacity")).toBe("1");
    expect(document.documentElement.dataset.hudOpacity).toBe("100");

    slider.value = "70";
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    expect(loadPreferences().hudOpacityPct).toBe(70);
    expect(slider.getAttribute("aria-valuetext")).toBe("70%");
    expect(output.textContent).toBe("70%");
    expect(document.documentElement.style.getPropertyValue("--hud-opacity")).toBe("0.7");
    expect(document.documentElement.dataset.hudOpacity).toBe("70");
    expect(
      JSON.parse(window.localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null").hudOpacityPct,
    ).toBe(70);
    expect(syncHudPreferences).toHaveBeenCalledTimes(1);
    expect(syncHudPreferences.mock.calls[0]?.[0]).toContain('"hudOpacityPct":70');

    // Re-dispatching the same value is a no-op (no redundant write/sync).
    slider.dispatchEvent(new Event("input", { bubbles: true }));
    expect(syncHudPreferences).toHaveBeenCalledTimes(1);

    // External preference updates sync live to the slider, root style and output.
    updatePreferences({ hudOpacityPct: 85 });
    expect(slider.value).toBe("85");
    expect(slider.getAttribute("aria-valuetext")).toBe("85%");
    expect(output.textContent).toBe("85%");
    expect(document.documentElement.style.getPropertyValue("--hud-opacity")).toBe("0.85");
  });

  it("wires auto-open and click-through switches with labels, ARIA and live sync", () => {
    const screen = mount();
    const autoOpenLabel = screen.el.querySelector(
      'label[for="set-hud-auto-open"]',
    ) as HTMLLabelElement;
    const autoOpen = screen.el.querySelector("#set-hud-auto-open") as HTMLInputElement;
    const clickLabel = screen.el.querySelector(
      'label[for="set-hud-click-through"]',
    ) as HTMLLabelElement;
    const clickThrough = screen.el.querySelector("#set-hud-click-through") as HTMLInputElement;

    expect(autoOpenLabel.textContent).toBe("Auto-open when a ride starts");
    expect(autoOpen.type).toBe("checkbox");
    expect(autoOpen.checked).toBe(false);
    expect(
      autoOpen.closest(".settings-row")?.querySelector(".settings-row-label span")?.textContent,
    ).toContain("without stealing focus");
    expect(clickLabel.textContent).toBe("Click-through overlay");
    expect(clickThrough.type).toBe("checkbox");
    expect(clickThrough.checked).toBe(false);
    expect(clickThrough.getAttribute("aria-describedby")).toBe("set-hud-click-through-hint");
    expect(screen.el.querySelector("#set-hud-click-through-hint")?.textContent).toContain(
      "Turn this off here in Settings to regain control",
    );
    expect(document.documentElement.dataset.hudClickThrough).toBe("off");

    autoOpen.checked = true;
    autoOpen.dispatchEvent(new Event("change", { bubbles: true }));
    expect(loadPreferences().hudAutoOpen).toBe(true);
    expect(syncHudPreferences.mock.calls.at(-1)?.[0]).toContain('"hudAutoOpen":true');

    clickThrough.checked = true;
    clickThrough.dispatchEvent(new Event("change", { bubbles: true }));
    expect(loadPreferences().hudClickThrough).toBe(true);
    expect(document.documentElement.dataset.hudClickThrough).toBe("on");
    expect(syncHudPreferences.mock.calls.at(-1)?.[0]).toContain('"hudClickThrough":true');

    clickThrough.checked = false;
    clickThrough.dispatchEvent(new Event("change", { bubbles: true }));
    expect(loadPreferences().hudClickThrough).toBe(false);
    expect(document.documentElement.dataset.hudClickThrough).toBe("off");

    // External updates rehydrate both switches live.
    updatePreferences({ hudAutoOpen: false, hudClickThrough: true });
    expect(autoOpen.checked).toBe(false);
    expect(clickThrough.checked).toBe(true);
    expect(document.documentElement.dataset.hudClickThrough).toBe("on");
  });

  it("hydrates stored overlay preferences on mount and keeps existing HUD controls intact", () => {
    window.localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({
        hudOpacityPct: 65,
        hudAutoOpen: true,
        hudClickThrough: true,
      }),
    );
    const screen = mount();

    const slider = screen.el.querySelector("#set-hud-opacity") as HTMLInputElement;
    const output = screen.el.querySelector("#set-hud-opacity-value") as HTMLOutputElement;
    const autoOpen = screen.el.querySelector("#set-hud-auto-open") as HTMLInputElement;
    const clickThrough = screen.el.querySelector("#set-hud-click-through") as HTMLInputElement;
    expect(slider.value).toBe("65");
    expect(slider.getAttribute("aria-valuetext")).toBe("65%");
    expect(output.textContent).toBe("65%");
    expect(autoOpen.checked).toBe(true);
    expect(clickThrough.checked).toBe(true);
    expect(document.documentElement.style.getPropertyValue("--hud-opacity")).toBe("0.65");
    expect(document.documentElement.dataset.hudClickThrough).toBe("on");

    // Existing size/visibility controls remain present and functional.
    for (const id of [
      "#set-hud-gradient",
      "#set-hud-cade",
      "#set-hud-next",
      "#set-hud-metrics",
      "#set-trainer-difficulty",
      "[data-hud-size]",
    ]) {
      expect(screen.el.querySelector(id)).not.toBeNull();
    }
  });
});
