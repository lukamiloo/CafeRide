// Static contract tests for display-sleep prevention across the renderer
// Settings/Ride lifecycle and the Electron main/preload wiring.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererSrc = (relative: string): string =>
  readFileSync(path.resolve(here, "../../src", relative), "utf8");
const repoFile = (relative: string): string =>
  readFileSync(path.resolve(here, "../../../..", relative), "utf8");

const mainTs = repoFile("clients/desktop/electron/main.ts");
const mainWindowTs = repoFile("clients/desktop/electron/main-window.ts");
const preloadTs = repoFile("clients/desktop/electron/preload.ts");
const preloadHudTs = repoFile("clients/desktop/electron/preload-hud.ts");
const hudContractTs = repoFile("clients/desktop/electron/hud-contract.ts");
const powerContractTs = repoFile("clients/desktop/electron/power-contract.ts");
const powerRuntimeTs = repoFile("clients/desktop/electron/power-runtime.ts");
const rendererMainTs = rendererSrc("main.ts");
const rideTs = rendererSrc("screens/ride.ts");
const settingsTs = rendererSrc("screens/settings.ts");
const preferencesTs = rendererSrc("app/preferences.ts");

describe("display-sleep main/preload bridge contract", () => {
  it("defines a narrow typed ride-active channel and preference parser", () => {
    expect(powerContractTs).toContain('rideActive: "power:ride-active"');
    expect(powerContractTs).toContain("PREVENT_SLEEP_DURING_RIDES_DEFAULT = true");
    expect(powerContractTs).toContain("normalizePreventSleepDuringRides");
    expect(powerContractTs).toContain("parsePreventSleepDuringRides");
    expect(powerContractTs).toContain("asRideActive");
    expect(powerContractTs).not.toMatch(/from ["']electron["']/);
    expect(powerRuntimeTs).not.toMatch(/from ["']electron["']/);
    expect(powerRuntimeTs).toContain("createPowerRuntime");
    expect(powerRuntimeTs).toContain("POWER_CHANNELS.rideActive");
    expect(powerRuntimeTs).toContain("controller.setPreferencesJson(json)");
    expect(powerRuntimeTs).toContain("controller.setRideActive(false)");
  });

  it("exposes only setRideActive on the dashboard preload with literal channel names", () => {
    expect(hudContractTs).toContain("setRideActive(active: boolean): void;");
    expect(preloadTs).toContain('import type { PowerChannel } from "./power-contract";');
    expect(preloadTs).toContain('const CH_POWER_RIDE_ACTIVE: PowerChannel = "power:ride-active";');
    expect(preloadTs).toContain("ipcRenderer.send(CH_POWER_RIDE_ACTIVE, active)");
    expect(preloadTs).toContain("setRideActive: (active: boolean): void =>");
    // HUD renderer does not report ride activity; only the dashboard owns it.
    expect(preloadHudTs).not.toContain("power:ride-active");
    expect(preloadHudTs).not.toContain("setRideActive");
  });
});

describe("display-sleep Electron main wiring", () => {
  it("owns powerSaveBlocker via createPowerRuntime and applies preference JSON", () => {
    expect(mainTs).toContain(
      'import { app, BrowserWindow, ipcMain, Menu, powerSaveBlocker } from "electron";',
    );
    expect(mainTs).toContain('import { createPowerRuntime } from "./power-runtime";');
    expect(mainTs).toContain("const powerRuntime = createPowerRuntime({");
    expect(mainTs).toContain("blocker: powerSaveBlocker,");
    expect(mainTs).toContain("ipc: ipcMain,");
    expect(mainTs).toContain("logger: console,");
    expect(mainTs).toContain("powerRuntime.applyPreferencesJson(prefs)");
    // Both hud:preferences and hud:show carry the shared preference document.
    expect(mainTs.match(/powerRuntime\.applyPreferencesJson\(prefs\)/g)).toHaveLength(2);
  });

  it("resets ride activity on renderer reload/crash, window close and quit", () => {
    expect(mainWindowTs).toContain("onRendererReset(callback: () => void): void");
    expect(mainWindowTs).toContain('this.win.webContents.on("did-start-loading", callback);');
    expect(mainWindowTs).toContain('this.win.webContents.on("render-process-gone", callback);');
    expect(mainWindowTs).toContain('this.win.webContents.on("destroyed", callback);');
    expect(mainTs).toContain("main.onRendererReset(() => powerRuntime.resetRideActivity());");
    expect(mainTs).toContain("powerRuntime.resetRideActivity();");
    expect(mainTs).toContain("powerRuntime.dispose();");
    expect(mainTs).toContain('app.on("before-quit", (event) => {');
    // Dispose appears in both disposeAppServices and before-quit.
    expect(mainTs.match(/powerRuntime\.dispose\(\);/g)?.length).toBeGreaterThanOrEqual(2);
  });
});

describe("display-sleep renderer preference + active-state wiring", () => {
  it("persists the preference in UserPreferences and forwards it on boot", () => {
    expect(preferencesTs).toContain("preventSleepDuringRides: boolean;");
    expect(preferencesTs).toContain("preventSleepDuringRides: PREVENT_SLEEP_DURING_RIDES_DEFAULT");
    expect(preferencesTs).toContain(
      "preventSleepDuringRides: normalizePreventSleepDuringRides(r.preventSleepDuringRides)",
    );
    expect(preferencesTs).toContain("export function syncPreferencesToMain(): void");
    expect(rendererMainTs).toContain('import { syncPreferencesToMain } from "./app/preferences";');
    expect(rendererMainTs).toContain("syncPreferencesToMain();");
  });

  it("renders the Settings → Ride toggle with accessible label/help and live save", () => {
    expect(settingsTs).toContain('for="set-prevent-sleep">Keep display awake during rides</label>');
    expect(settingsTs).toContain('id="set-prevent-sleep-hint"');
    expect(settingsTs).toContain('aria-describedby="set-prevent-sleep-hint"');
    expect(settingsTs).toContain("preventSleepDuringRides: this.preventSleepInput.checked");
    expect(settingsTs).toContain("this.preventSleepInput.checked = prefs.preventSleepDuringRides");
  });

  it("reports ride/workout active transitions and teardown from RideScreen", () => {
    expect(rideTs).toContain(
      'import { isRideActiveForDisplaySleep } from "../app/display-sleep";',
    );
    expect(rideTs).toContain("isRideActiveForDisplaySleep({");
    expect(rideTs).toContain("window.caferide?.setRideActive?.(active);");
    expect(rideTs).toContain("this.reportDisplaySleep(false, true);");
    expect(rideTs).toContain("this.freeRideRiding = state.riding;");
    expect(rideTs).toContain("this.freeRideRiding = false;");
  });
});
