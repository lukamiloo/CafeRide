// @vitest-environment jsdom
// Settings → Ride → Display: "Keep display awake during rides" switch, ARIA
// wiring, live persistence and HUD/main preference bridge sync.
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
  (screen.el.querySelector('[data-tab="ride"]') as HTMLButtonElement).click();
  return screen;
}

describe("Settings → Ride → Keep display awake during rides", () => {
  it("renders an accessible switch defaulting on with help text", () => {
    const screen = mount();
    const label = screen.el.querySelector(
      'label[for="set-prevent-sleep"]',
    ) as HTMLLabelElement;
    const input = screen.el.querySelector("#set-prevent-sleep") as HTMLInputElement;
    const hint = screen.el.querySelector("#set-prevent-sleep-hint") as HTMLElement;

    expect(label.textContent).toBe("Keep display awake during rides");
    expect(input.type).toBe("checkbox");
    expect(input.checked).toBe(true);
    expect(input.getAttribute("aria-describedby")).toBe("set-prevent-sleep-hint");
    expect(hint.textContent).toContain("Free Ride is riding");
    expect(hint.textContent).toContain("running or paused");
    expect(hint.textContent).toContain("Released when the ride finishes");
    expect(hint.textContent).toContain("quit CafeRide");
    expect(hint.textContent).toContain("Desktop app only");
    expect(screen.el.textContent).toContain("Display");
  });

  it("persists toggles live and mirrors them through the preferences bridge", () => {
    const screen = mount();
    const input = screen.el.querySelector("#set-prevent-sleep") as HTMLInputElement;

    input.checked = false;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    expect(loadPreferences().preventSleepDuringRides).toBe(false);
    expect(
      JSON.parse(window.localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null")
        .preventSleepDuringRides,
    ).toBe(false);
    expect(syncHudPreferences).toHaveBeenCalledTimes(1);
    expect(syncHudPreferences.mock.calls[0]?.[0]).toContain('"preventSleepDuringRides":false');

    input.checked = true;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    expect(loadPreferences().preventSleepDuringRides).toBe(true);
    expect(syncHudPreferences).toHaveBeenCalledTimes(2);
    expect(syncHudPreferences.mock.calls[1]?.[0]).toContain('"preventSleepDuringRides":true');

    // External preference updates (e.g. profile hydration) rehydrate live.
    updatePreferences({ preventSleepDuringRides: false });
    expect(input.checked).toBe(false);
    updatePreferences({ preventSleepDuringRides: true });
    expect(input.checked).toBe(true);
  });

  it("hydrates a stored disabled preference on mount and keeps existing Ride controls", () => {
    window.localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ preventSleepDuringRides: false }),
    );
    const screen = mount();
    const input = screen.el.querySelector("#set-prevent-sleep") as HTMLInputElement;
    expect(input.checked).toBe(false);

    for (const id of [
      "#set-hud-opacity",
      "#set-hud-auto-open",
      "#set-hud-click-through",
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
