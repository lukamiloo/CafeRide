// Main-process wiring for display-sleep prevention: subscribes to the narrow
// ride-active IPC channel, feeds preference JSON updates from the existing
// HUD/preferences bridge and exposes reset/dispose hooks for renderer reloads,
// window close and app quit. Pure dependency injection (no Electron runtime
// import) so tests can exercise it with a mocked powerSaveBlocker + IPC hub.
import { POWER_CHANNELS, asRideActive } from "./power-contract";
import {
  DisplaySleepController,
  type PowerSaveBlockerLike,
  type PowerSaveLogger,
} from "./power-save";

export type PowerIpcListener = (event: unknown, ...args: unknown[]) => void;

export interface PowerIpcLike {
  on(channel: string, listener: PowerIpcListener): unknown;
  removeListener(channel: string, listener: PowerIpcListener): unknown;
}

export interface PowerRuntimeOptions {
  blocker: PowerSaveBlockerLike;
  ipc: PowerIpcLike;
  logger?: PowerSaveLogger;
}

export interface PowerRuntime {
  readonly controller: DisplaySleepController;
  // Called with every preferences JSON forwarded by the dashboard bridge
  // (`hud:preferences` / `hud:show`) so the toggle applies live.
  applyPreferencesJson(json: string | null | undefined): void;
  // Renderer reload/crash/window close: drop ride activity so an orphan blocker
  // can never outlive the dashboard that reported it.
  resetRideActivity(): void;
  unregister(): void;
  dispose(): void;
}

export function createPowerRuntime(options: PowerRuntimeOptions): PowerRuntime {
  const controller = new DisplaySleepController(options.blocker, {
    logger: options.logger,
  });
  const onRideActive: PowerIpcListener = (_event, active) => {
    const parsed = asRideActive(active);
    if (parsed !== null) controller.setRideActive(parsed);
  };
  options.ipc.on(POWER_CHANNELS.rideActive, onRideActive);

  let unregistered = false;
  const unregister = (): void => {
    if (unregistered) return;
    unregistered = true;
    options.ipc.removeListener(POWER_CHANNELS.rideActive, onRideActive);
  };

  return {
    controller,
    applyPreferencesJson(json) {
      controller.setPreferencesJson(json);
    },
    resetRideActivity() {
      controller.setRideActive(false);
    },
    unregister,
    dispose() {
      unregister();
      controller.dispose();
    },
  };
}
