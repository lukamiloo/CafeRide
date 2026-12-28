// Dashboard banner for the main-process backend lifecycle. Shows a quiet
// startup/restarting status while the managed backend comes up and a clear,
// user-facing error (never raw stderr/stack output) when the bundled backend
// is missing, cannot load a library, or crashes repeatedly.
import type {
  BackendState,
  CaferideBackendBridge,
} from "../../../desktop/electron/backend-contract";

export interface BackendStatusMessage {
  tone: "info" | "error";
  text: string;
}

export function backendStatusMessage(
  state: BackendState | null | undefined,
): BackendStatusMessage | null {
  if (!state) return null;
  if (state.status === "error") {
    switch (state.error) {
      case "binary_missing":
        return {
          tone: "error",
          text: "The CafeRide sensor service is missing from this installation. Reinstall CafeRide to restore it.",
        };
      case "binary_not_executable":
        return {
          tone: "error",
          text: "The CafeRide sensor service can't run from this installation. Reinstall CafeRide to restore it.",
        };
      case "library_missing":
        return {
          tone: "error",
          text: "The CafeRide sensor service couldn't load a required system library. Reinstall CafeRide to restore it.",
        };
      case "port_conflict":
        return {
          tone: "error",
          text: "The CafeRide sensor service couldn't open a local port. Close other apps using that port and restart CafeRide.",
        };
      case "crashed_repeatedly":
      case "start_failed":
      default:
        return {
          tone: "error",
          text: "The CafeRide sensor service couldn't start. Restart CafeRide, or reinstall it if the problem continues.",
        };
    }
  }
  if (state.status === "starting") {
    return { tone: "info", text: "Starting the CafeRide sensor service…" };
  }
  if (state.status === "restarting") {
    return {
      tone: "info",
      text: "The CafeRide sensor service stopped unexpectedly — restarting…",
    };
  }
  return null;
}

export interface BackendStatusView {
  dispose(): void;
}

export function mountBackendStatus(
  bridge: CaferideBackendBridge | undefined,
  parent: HTMLElement,
): BackendStatusView {
  if (!bridge) return { dispose: () => {} };
  const el = document.createElement("div");
  el.className = "backend-status";
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  el.hidden = true;
  parent.append(el);

  const render = (state: BackendState | null): void => {
    const message = backendStatusMessage(state);
    if (!message) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.dataset.tone = message.tone;
    el.setAttribute("role", message.tone === "error" ? "alert" : "status");
    el.textContent = message.text;
  };

  render(bridge.initialState);
  const off = bridge.onChange(render);
  return {
    dispose() {
      off();
      el.remove();
    },
  };
}
