// @vitest-environment jsdom
// Custom Linux/Windows Electron titlebar: mounted only for linux/win32 bridge
// platforms, exposes three accessible window controls and follows maximize /
// fullscreen state without touching the native macOS frame path.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

describe("Linux titlebar layout reservation", () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const css = readFileSync(path.resolve(here, "../../src/styles/window-titlebar.css"), "utf8");

  it("reserves the titlebar height for the fixed bar and full-viewport ride/game surfaces", () => {
    expect(css).toContain("--window-titlebar-height: 2.1rem;");
    expect(css).toContain("position: fixed;");
    expect(css).toContain("height: var(--window-titlebar-height);");
    expect(css).toContain("padding-top: calc(var(--window-titlebar-height) + 1.1rem);");
    expect(css).toContain("body.has-window-titlebar #screen-ride.free-ride {");
    expect(css).toContain("top: var(--window-titlebar-height);");
    expect(css).toContain("height: auto;");
    // Overlays start below the titlebar rather than covering its buttons.
    expect(css).toContain("body.has-window-titlebar .modal-overlay,");
    expect(css).toContain("body.has-window-titlebar .wl-overlay {");
    // Sticky navigation stays clear of the fixed bar.
    expect(css).toContain("body.has-window-titlebar .settings-nav,");
    expect(css).toContain("body.has-window-titlebar .locker-nav {");
    expect(css).toContain("top: calc(var(--window-titlebar-height) + 1rem);");
  });

  it("collapses the reserved band in fullscreen", () => {
    expect(css).toContain("body.has-window-titlebar.window-is-fullscreen {");
    expect(css).toContain("--window-titlebar-height: 0px;");
    expect(css).toContain("body.window-is-fullscreen .window-titlebar {");
    expect(css).toContain("display: none;");
  });
});
