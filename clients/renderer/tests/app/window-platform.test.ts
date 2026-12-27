import { describe, expect, it } from "vitest";
import {
  LINUX_WAYLAND_DISABLED_FEATURES,
  linuxDisabledFeatures,
  mergeDisabledFeatures,
} from "../../../desktop/electron/window-platform";

describe("dedicated window platform switches", () => {
  it("disables Wayland fractional scaling on Linux only", () => {
    expect(linuxDisabledFeatures("linux", "")).toBe("WaylandFractionalScaleV1");
    expect(linuxDisabledFeatures("darwin", "Foo")).toBeNull();
    expect(linuxDisabledFeatures("win32", "Foo")).toBeNull();
    expect(LINUX_WAYLAND_DISABLED_FEATURES).toEqual(["WaylandFractionalScaleV1"]);
  });

  it("preserves existing Chromium disabled features and avoids duplicates", () => {
    expect(mergeDisabledFeatures("", ["A", "B"])).toBe("A,B");
    expect(mergeDisabledFeatures("Foo,Bar", ["Bar", "Baz"])).toBe("Foo,Bar,Baz");
    expect(mergeDisabledFeatures(" Foo , ,WaylandFractionalScaleV1 ", [
      "WaylandFractionalScaleV1",
    ])).toBe("Foo,WaylandFractionalScaleV1");
    expect(linuxDisabledFeatures("linux", "Foo")).toBe(
      "Foo,WaylandFractionalScaleV1",
    );
  });
});
