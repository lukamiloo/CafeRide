// @vitest-environment jsdom
// Settings → Sensors groups: device status, selection callback and the
// trainer-cadence automatic fallback hint.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEVICE_KIND_CADENCE,
  DEVICE_KIND_HR,
  DEVICE_KIND_TRAINER,
  type DeviceInfo,
} from "@caferide/core";
import { AppStore } from "../../src/app/store";
import { SettingsScreen } from "../../src/screens/settings";

const screens: SettingsScreen[] = [];

afterEach(() => {
  while (screens.length > 0) screens.pop()?.dispose();
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function device(
  kind: number,
  id: string,
  name: string,
  connected: boolean,
): DeviceInfo {
  return { kind, rssi: -55, connected, id, name };
}

describe("Settings sensor groups", () => {
  it("explains trainer cadence fallback and renders connected/available state", () => {
    const store = new AppStore();
    store.update({
      connected: true,
      devices: [
        device(DEVICE_KIND_TRAINER, "trainer-1", "Trainer One", true),
        device(DEVICE_KIND_HR, "hr-1", "Strap One", false),
        device(DEVICE_KIND_CADENCE, "cad-1", "Cadence One", true),
        device(DEVICE_KIND_CADENCE, "cad-2", "Cadence Two", false),
      ],
    });
    const onSelectDevice = vi.fn();
    const screen = new SettingsScreen(store, {
      onScan: vi.fn(),
      onSelectDevice,
    });
    screens.push(screen);
    document.body.appendChild(screen.el);

    const groups = [...screen.el.querySelectorAll<HTMLElement>(".sensor-group")];
    expect(groups).toHaveLength(3);
    expect(groups[0]?.querySelector(".sensor-hint")?.textContent).toContain(
      "built-in cadence",
    );
    expect(groups[2]?.querySelector("h3")?.textContent).toBe("Cadence");
    expect(groups[2]?.querySelector(".sensor-hint")?.textContent).toContain(
      "trainer cadence is used automatically",
    );

    const cadenceRows = [
      ...(groups[2]?.querySelectorAll<HTMLLIElement>(".device-list li") ?? []),
    ];
    expect(cadenceRows).toHaveLength(2);
    expect(cadenceRows[0]?.querySelector(".name")?.textContent).toBe("Cadence One");
    expect(cadenceRows[0]?.querySelector(".badge")?.textContent).toBe("connected");
    expect(cadenceRows[0]?.querySelector("button")?.textContent).toBe("Active");
    expect(cadenceRows[0]?.querySelector("button")?.disabled).toBe(true);

    expect(cadenceRows[1]?.querySelector(".badge")?.textContent).toBe("available");
    const selectBtn = cadenceRows[1]?.querySelector("button") as HTMLButtonElement;
    expect(selectBtn.textContent).toBe("Select");
    expect(selectBtn.disabled).toBe(false);
    selectBtn.click();
    expect(onSelectDevice).toHaveBeenCalledWith(DEVICE_KIND_CADENCE, "cad-2");

    // Live device updates re-render the group without rebuilding the screen.
    store.update({
      devices: [
        device(DEVICE_KIND_CADENCE, "cad-1", "Cadence One", false),
        device(DEVICE_KIND_CADENCE, "cad-2", "Cadence Two", true),
      ],
    });
    const updatedRows = [
      ...(groups[2]?.querySelectorAll<HTMLLIElement>(".device-list li") ?? []),
    ];
    expect(updatedRows[0]?.querySelector("button")?.textContent).toBe("Select");
    expect(updatedRows[1]?.querySelector("button")?.textContent).toBe("Active");
  });
});
