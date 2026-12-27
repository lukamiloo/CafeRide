// Electron glue for Bike Locker gear: registers the typed gear IPC handlers
// (gear:list / gear:save / gear:remove / gear:set-default) against GearService.
// Every handler returns a result object and never rejects, so a broken local
// database or invalid renderer payload can never throw across the bridge.
import { ipcMain } from "electron";
import { GEAR_CHANNELS, type GearChannel } from "./gear-contract";
import type { GearService } from "./gear-service";

export interface GearIpcHooks {
  // Called after any successful gear mutation so main can trigger a sync pass
  // while signed in (errors are swallowed by the caller).
  onChanged?: () => void;
}

export function registerGearIpc(service: GearService, hooks: GearIpcHooks = {}): () => void {
  const notifyChanged = (): void => {
    try {
      hooks.onChanged?.();
    } catch {
      // Sync triggering must never break gear mutations.
    }
  };

  ipcMain.removeHandler(GEAR_CHANNELS.list);
  ipcMain.handle(GEAR_CHANNELS.list, () => service.list());
  ipcMain.removeHandler(GEAR_CHANNELS.save);
  ipcMain.handle(GEAR_CHANNELS.save, (_event, payload: unknown) => {
    const result = service.save(payload);
    if (result.ok) notifyChanged();
    return result;
  });
  ipcMain.removeHandler(GEAR_CHANNELS.remove);
  ipcMain.handle(GEAR_CHANNELS.remove, (_event, id: unknown) => {
    const result = service.remove(id);
    if (result.ok) notifyChanged();
    return result;
  });
  ipcMain.removeHandler(GEAR_CHANNELS.setDefault);
  ipcMain.handle(GEAR_CHANNELS.setDefault, (_event, id: unknown) => {
    const result = service.setDefault(id);
    if (result.ok) notifyChanged();
    return result;
  });

  const channels: GearChannel[] = [
    GEAR_CHANNELS.list,
    GEAR_CHANNELS.save,
    GEAR_CHANNELS.remove,
    GEAR_CHANNELS.setDefault,
  ];
  return () => {
    for (const channel of channels) ipcMain.removeHandler(channel);
    service.close();
  };
}
