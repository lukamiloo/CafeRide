// @vitest-environment jsdom
// Custom Linux/Windows Electron titlebar: mounted only for linux/win32 bridge
// platforms, exposes three accessible window controls and follows maximize /
// fullscreen state without touching the native macOS frame path.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  asWindowControlState,
  type WindowControlState,
} from "../../../desktop/electron/window-contract";
import {
  mountWindowTitlebar,
  usesCustomWindowTitlebar,
} from "../../src/app/window-chrome";

function makeBridge(platform: string, initial: WindowControlState = { maximized: false, fullscreen: false }) {
  let state = initial;
  const listeners = new Set<(next: WindowControlState) => void>();
  const minimize = vi.fn();
  const toggleMaximize = vi.fn();
  const close = vi.fn();
  const getState = vi.fn(async () => state);
  const onStateChange = vi.fn((callback: (next: WindowControlState) => void) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  });
  return {
    bridge: {
      platform,
      windowControls: { minimize, toggleMaximize, close, getState, onStateChange },
    },
    minimize,
    toggleMaximize,
    close,
    getState,
    onStateChange,
    emit(next: WindowControlState) {
      state = next;
      for (const callback of [...listeners]) callback(next);
    },
    listenerCount: () => listeners.size,
  };
}

afterEach(() => {
  document.body.innerHTML = "";
  document.body.className = "";
});

describe("usesCustomWindowTitlebar", () => {
  it("enables the custom titlebar only on Linux and Windows", () => {
    expect(usesCustomWindowTitlebar(undefined)).toBe(false);
    expect(usesCustomWindowTitlebar(makeBridge("darwin").bridge)).toBe(false);
    expect(usesCustomWindowTitlebar(makeBridge("linux").bridge)).toBe(true);
    expect(usesCustomWindowTitlebar(makeBridge("win32").bridge)).toBe(true);
  });
});

describe("mountWindowTitlebar", () => {
  it("does nothing on macOS or when the preload bridge is absent", () => {
    expect(mountWindowTitlebar(undefined)).toBeNull();
    expect(mountWindowTitlebar(makeBridge("darwin").bridge)).toBeNull();
    expect(document.querySelector(".window-titlebar")).toBeNull();
    expect(document.body.classList.contains("has-window-titlebar")).toBe(false);
  });

  it("renders CafeRide and the usual three controls on Linux/Windows", async () => {
    const fake = makeBridge("linux");
    const handle = mountWindowTitlebar(fake.bridge);
    expect(handle).not.toBeNull();
    const titlebar = document.querySelector<HTMLElement>(".window-titlebar")!;
    expect(titlebar.dataset.platform).toBe("linux");
    expect(titlebar.querySelector(".window-titlebar-title")?.textContent).toBe("CafeRide");
    const labels = [...titlebar.querySelectorAll<HTMLButtonElement>(".window-control")].map(
      (button) => button.getAttribute("aria-label"),
    );
    expect(labels).toEqual(["Minimize", "Maximize", "Close"]);
    expect(document.body.classList.contains("has-window-titlebar")).toBe(true);

    titlebar.querySelector<HTMLButtonElement>('[data-window-action="minimize"]')!.click();
    titlebar.querySelector<HTMLButtonElement>('[data-window-action="maximize"]')!.click();
    titlebar.querySelector<HTMLButtonElement>('[data-window-action="close"]')!.click();
    expect(fake.minimize).toHaveBeenCalledTimes(1);
    expect(fake.toggleMaximize).toHaveBeenCalledTimes(1);
    expect(fake.close).toHaveBeenCalledTimes(1);

    await Promise.resolve();
    expect(fake.getState).toHaveBeenCalledTimes(1);
  });

  it("toggles maximize on titlebar double-click but not on a control", () => {
    const fake = makeBridge("win32");
    const handle = mountWindowTitlebar(fake.bridge)!;
    const titlebar = handle.el;
    titlebar.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(fake.toggleMaximize).toHaveBeenCalledTimes(1);
    titlebar
      .querySelector<HTMLButtonElement>('[data-window-action="close"]')!
      .dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(fake.toggleMaximize).toHaveBeenCalledTimes(1);
  });

  it("updates maximize/fullscreen state and restores it on dispose", async () => {
    const fake = makeBridge("win32", { maximized: true, fullscreen: false });
    const handle = mountWindowTitlebar(fake.bridge)!;
    await Promise.resolve();
    const maximizeButton = () =>
      handle.el.querySelector<HTMLButtonElement>('[data-window-action="maximize"]')!;
    expect(maximizeButton().getAttribute("aria-label")).toBe("Restore");
    expect(document.body.classList.contains("window-is-fullscreen")).toBe(false);

    fake.emit({ maximized: false, fullscreen: true });
    expect(maximizeButton().getAttribute("aria-label")).toBe("Maximize");
    expect(document.body.classList.contains("window-is-fullscreen")).toBe(true);

    handle.dispose();
    expect(document.querySelector(".window-titlebar")).toBeNull();
    expect(document.body.classList.contains("has-window-titlebar")).toBe(false);
    expect(document.body.classList.contains("window-is-fullscreen")).toBe(false);
    expect(fake.listenerCount()).toBe(0);
  });
});

describe("asWindowControlState", () => {
  it("accepts only concrete boolean state objects", () => {
    expect(asWindowControlState({ maximized: true, fullscreen: false })).toEqual({
      maximized: true,
      fullscreen: false,
    });
    for (const bad of [null, undefined, "x", 42, {}, { maximized: 1, fullscreen: false }]) {
      expect(asWindowControlState(bad)).toBeNull();
    }
  });
});
