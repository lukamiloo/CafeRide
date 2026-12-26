// Electron glue for the account service: OS-keychain encryption via
// safeStorage, system-browser launch via shell.openExternal and the typed auth
// IPC handlers. All auth logic lives in auth-service.ts (Electron-free).
import { ipcMain, safeStorage, shell } from "electron";
import { AUTH_CHANNELS, type AuthChannel, type AuthState } from "./auth-contract";
import { authConfigDiagnostic } from "./auth-config";
import { AuthService } from "./auth-service";
import type { AuthEncryption } from "./auth-session-store";

// safeStorage is only consulted after the app is ready (storage is created on
// the first auth call). If OS encryption is unavailable the storage layer
// keeps the session in memory only — plaintext tokens are never written.
function safeStorageEncryption(): AuthEncryption {
  return {
    isAvailable: (): boolean => {
      try {
        return safeStorage.isEncryptionAvailable();
      } catch {
        return false;
      }
    },
    encrypt: (plain: string): Buffer => safeStorage.encryptString(plain),
    decrypt: (data: Buffer): string => safeStorage.decryptString(data),
  };
}

export interface AuthRuntimeOptions {
  env?: Record<string, string | undefined>;
  onStateChange?: (state: AuthState) => void;
  log?: (message: string) => void;
}

export interface AuthRuntime {
  service: AuthService;
  dispose: () => void;
}

export function registerAuthIpc(options: AuthRuntimeOptions = {}): AuthRuntime {
  const log = options.log ?? ((message: string) => console.warn(`[caferide] auth: ${message}`));
  const service = new AuthService({
    env: options.env ?? process.env,
    encryption: safeStorageEncryption(),
    openExternal: (url) => shell.openExternal(url),
    onStateChange: options.onStateChange,
    log,
  });
  const diagnostic = authConfigDiagnostic(service.config);
  if (diagnostic) log(diagnostic);

  // Every handler resolves to a typed result/state object and never rejects:
  // account failures must not crash the main process or the Account panel.
  const handlers: Array<[AuthChannel, (event: unknown, ...args: unknown[]) => unknown]> = [
    [AUTH_CHANNELS.getState, () => service.getState()],
    [AUTH_CHANNELS.signUp, (_event, payload) => service.signUp(payload)],
    [AUTH_CHANNELS.signInPassword, (_event, payload) => service.signInWithPassword(payload)],
    [AUTH_CHANNELS.signInMagicLink, (_event, payload) => service.signInWithMagicLink(payload)],
    [AUTH_CHANNELS.signInGoogle, () => service.signInWithGoogle()],
    [AUTH_CHANNELS.signOut, () => service.signOut()],
    [AUTH_CHANNELS.cancelPending, () => service.cancelPending()],
  ];
  for (const [channel, handler] of handlers) {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, handler);
  }

  return {
    service,
    dispose: () => {
      for (const [channel] of handlers) ipcMain.removeHandler(channel);
      service.dispose();
    },
  };
}
