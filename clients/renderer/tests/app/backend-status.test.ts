// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  backendStatusMessage,
  mountBackendStatus,
} from "../../src/app/backend-status";
import type {
  BackendState,
  CaferideBackendBridge,
} from "../../../desktop/electron/backend-contract";

function state(overrides: Partial<BackendState> = {}): BackendState {
  return {
    status: "ready",
    managed: true,
    wsUrl: "ws://127.0.0.1:54321",
    error: null,
    restartAttempt: 0,
    ...overrides,
  };
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("backendStatusMessage", () => {
  it("hides ready, external, stopped and missing states", () => {
    expect(backendStatusMessage(state({ status: "ready" }))).toBeNull();
    expect(backendStatusMessage(state({ status: "external" }))).toBeNull();
    expect(backendStatusMessage(state({ status: "stopped" }))).toBeNull();
    expect(backendStatusMessage(null)).toBeNull();
  });

  it("shows quiet startup and restarting status", () => {
    expect(backendStatusMessage(state({ status: "starting" }))).toEqual({
      tone: "info",
      text: "Starting the CafeRide sensor service…",
    });
    expect(
      backendStatusMessage(state({ status: "restarting", restartAttempt: 2 })),
    ).toEqual({
      tone: "info",
      text: "The CafeRide sensor service stopped unexpectedly — restarting…",
    });
  });

  it("maps every error code to a clear user-facing message without raw details", () => {
    const missing = backendStatusMessage(
      state({ status: "error", error: "binary_missing" }),
    );
    expect(missing?.tone).toBe("error");
    expect(missing?.text).toContain("Reinstall CafeRide");

    const library = backendStatusMessage(
      state({ status: "error", error: "library_missing" }),
    );
    expect(library?.text).toContain("required system library");

    const port = backendStatusMessage(
      state({ status: "error", error: "port_conflict" }),
    );
    expect(port?.text).toContain("local port");

    const crashed = backendStatusMessage(
      state({ status: "error", error: "crashed_repeatedly", restartAttempt: 4 }),
    );
    expect(crashed?.text).toContain("couldn't start");

    const executable = backendStatusMessage(
      state({ status: "error", error: "binary_not_executable" }),
    );
    expect(executable?.text).toContain("can't run");

    const fallback = backendStatusMessage(
      state({ status: "error", error: "start_failed" }),
    );
    expect(fallback?.text).toBe(crashed?.text);
    for (const message of [missing, library, port, crashed, executable, fallback]) {
      expect(message?.text).not.toMatch(/Error:|stack|stderr|\.js:\d+/i);
    }
  });
});

describe("mountBackendStatus", () => {
  function makeBridge(initial: BackendState) {
    let listener: ((next: BackendState) => void) | null = null;
    const unsubscribe = { called: 0 };
    const bridge: CaferideBackendBridge = {
      initialState: initial,
      getState: async () => initial,
      onChange: (callback) => {
        listener = callback;
        return () => {
          unsubscribe.called += 1;
          listener = null;
        };
      },
    };
    return {
      bridge,
      emit(next: BackendState) {
        listener?.(next);
      },
      unsubscribe,
    };
  }

  it("is a no-op without a desktop bridge", () => {
    const view = mountBackendStatus(undefined, document.body);
    view.dispose();
    expect(document.querySelector(".backend-status")).toBeNull();
  });

  it("renders startup then error updates and cleans up on dispose", () => {
    const fake = makeBridge(state({ status: "starting" }));
    const view = mountBackendStatus(fake.bridge, document.body);
    const el = document.querySelector(".backend-status") as HTMLElement;
    expect(el).not.toBeNull();
    expect(el.hidden).toBe(false);
    expect(el.dataset.tone).toBe("info");
    expect(el.getAttribute("role")).toBe("status");
    expect(el.textContent).toContain("Starting");

    fake.emit(state({ status: "error", error: "binary_missing" }));
    expect(el.dataset.tone).toBe("error");
    expect(el.getAttribute("role")).toBe("alert");
    expect(el.textContent).toContain("Reinstall CafeRide");

    fake.emit(state({ status: "ready" }));
    expect(el.hidden).toBe(true);
    expect(el.textContent).toBe("");

    view.dispose();
    expect(fake.unsubscribe.called).toBe(1);
    expect(document.querySelector(".backend-status")).toBeNull();
  });
});
