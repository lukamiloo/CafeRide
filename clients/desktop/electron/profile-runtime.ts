// Electron glue for the Bike Locker rider profile: registers the typed local
// profile IPC handlers (profile:get-state / profile:save) against
// ProfileService. Every handler returns a result object and never rejects.
import { ipcMain } from "electron";
import { PROFILE_CHANNELS, type ProfileChannel } from "./profile-contract";
import type { ProfileService } from "./profile-service";

export interface ProfileIpcHooks {
  // Called after any successful local profile save so main can trigger a sync
  // pass and broadcast the saved snapshot to all windows.
  onChanged?: () => void;
}

export function registerProfileIpc(
  service: ProfileService,
  hooks: ProfileIpcHooks = {},
): () => void {
  const notifyChanged = (): void => {
    try {
      hooks.onChanged?.();
    } catch {
      // Sync/broadcast triggering must never break profile saves.
    }
  };

  ipcMain.removeHandler(PROFILE_CHANNELS.getState);
  ipcMain.handle(PROFILE_CHANNELS.getState, () => service.getState());
  ipcMain.removeHandler(PROFILE_CHANNELS.save);
  ipcMain.handle(PROFILE_CHANNELS.save, (_event, payload: unknown) => {
    const result = service.save(payload);
    if (result.ok) notifyChanged();
    return result;
  });

  const channels: ProfileChannel[] = [PROFILE_CHANNELS.getState, PROFILE_CHANNELS.save];
  return () => {
    for (const channel of channels) ipcMain.removeHandler(channel);
    service.close();
  };
}
