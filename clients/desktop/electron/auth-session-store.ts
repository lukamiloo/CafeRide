// Encrypted, app-owned session persistence for Electron main.
//
// The whole Supabase auth storage map (session JSON incl. refresh token and
// the PKCE code verifier) is serialized, encrypted with Electron `safeStorage`
// (OS keychain-backed) and written atomically to a 0600 file under
// `~/.caferide/` (override: CAFERIDE_AUTH_SESSION_FILE). Plaintext tokens are
// never written, and if OS encryption is unavailable the session is kept in
// memory only for the lifetime of the app instead of falling back to disk.
//
// The encryption backend is injected so unit tests run with a fake cipher and
// temp paths; only auth-runtime.ts touches Electron's safeStorage.
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export interface AuthEncryption {
  isAvailable(): boolean;
  encrypt(plain: string): Buffer;
  decrypt(data: Buffer): string;
}

export interface AuthTokenStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
  readonly filePath: string;
  readonly persistent: boolean;
}

export type AuthStorageWarning =
  | "encryption_unavailable"
  | "corrupt_file_discarded"
  | "write_failed"
  | "delete_failed";

export interface AuthTokenStorageOptions {
  filePath: string;
  encryption: AuthEncryption | null;
  onWarning?: (warning: AuthStorageWarning) => void;
}

export const AUTH_SESSION_FILE_VERSION = 1;
const AUTH_SESSION_DIR_MODE = 0o700;
const AUTH_SESSION_FILE_MODE = 0o600;

export function resolveAuthSessionPath(
  env: Record<string, string | undefined> = process.env,
): string {
  const override = (env.CAFERIDE_AUTH_SESSION_FILE ?? "").trim();
  if (override.length > 0) return path.resolve(override);
  return path.join(os.homedir(), ".caferide", "auth-session.enc");
}

function isStringMap(value: unknown): value is Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.values(value as Record<string, unknown>).every((entry) => typeof entry === "string");
}

function readEncryptedFile(
  filePath: string,
  encryption: AuthEncryption,
): { ok: true; entries: Record<string, string> } | { ok: false; missing: boolean } {
  let raw: string;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    // ENOENT/ENOTDIR: there is no session file at this path to load/discard.
    return { ok: false, missing: code === "ENOENT" || code === "ENOTDIR" };
  }
  try {
    const wrapper = JSON.parse(raw) as { version?: unknown; data?: unknown };
    if (
      wrapper.version !== AUTH_SESSION_FILE_VERSION ||
      typeof wrapper.data !== "string" ||
      wrapper.data.length === 0
    ) {
      return { ok: false, missing: false };
    }
    const ciphertext = Buffer.from(wrapper.data, "base64");
    if (ciphertext.length === 0) return { ok: false, missing: false };
    const plain = encryption.decrypt(ciphertext);
    const parsed: unknown = JSON.parse(plain);
    if (!isStringMap(parsed)) return { ok: false, missing: false };
    return { ok: true, entries: parsed };
  } catch {
    // Corrupt file or ciphertext from another machine/keychain: discard it.
    return { ok: false, missing: false };
  }
}

export function createAuthTokenStorage(options: AuthTokenStorageOptions): AuthTokenStorage {
  const { filePath, encryption } = options;
  const warn = options.onWarning ?? (() => {});
  const entries = new Map<string, string>();

  let encrypted = false;
  if (encryption) {
    try {
      encrypted = encryption.isAvailable();
    } catch {
      encrypted = false;
    }
  }
  if (!encrypted) {
    warn("encryption_unavailable");
  } else if (encryption) {
    const loaded = readEncryptedFile(filePath, encryption);
    if (loaded.ok) {
      for (const [key, value] of Object.entries(loaded.entries)) entries.set(key, value);
    } else if (!loaded.missing) {
      warn("corrupt_file_discarded");
      removeFileQuietly(filePath, warn);
    }
  }

  let writable = encrypted;
  let writeFailureWarned = false;

  function removeFileQuietly(target: string, onFail: (warning: AuthStorageWarning) => void): void {
    try {
      fs.unlinkSync(target);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code !== "ENOENT" && code !== "ENOTDIR") onFail("delete_failed");
    }
  }

  function persist(): void {
    if (!encrypted || !encryption) return;
    if (entries.size === 0) {
      removeFileQuietly(filePath, warn);
      return;
    }
    if (!writable) return;
    try {
      const plain = JSON.stringify(Object.fromEntries(entries));
      const ciphertext = encryption.encrypt(plain);
      const wrapper = JSON.stringify({
        version: AUTH_SESSION_FILE_VERSION,
        data: ciphertext.toString("base64"),
      });
      const dir = path.dirname(filePath);
      fs.mkdirSync(dir, { recursive: true, mode: AUTH_SESSION_DIR_MODE });
      try {
        fs.chmodSync(dir, AUTH_SESSION_DIR_MODE);
      } catch {
        // Best-effort (e.g. shared/existing directory); the file itself is 0600.
      }
      const tmp = `${filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
      fs.writeFileSync(tmp, wrapper, { mode: AUTH_SESSION_FILE_MODE });
      fs.chmodSync(tmp, AUTH_SESSION_FILE_MODE);
      fs.renameSync(tmp, filePath);
      try {
        fs.chmodSync(filePath, AUTH_SESSION_FILE_MODE);
      } catch {
        // Best-effort on platforms without POSIX modes.
      }
    } catch {
      // Never log error objects (they can include file contents/paths) and
      // never fall back to plaintext: keep the session in memory only.
      writable = false;
      if (!writeFailureWarned) {
        writeFailureWarned = true;
        warn("write_failed");
      }
    }
  }

  return {
    filePath,
    get persistent(): boolean {
      return encrypted && writable;
    },
    getItem(key: string): string | null {
      return entries.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      entries.set(key, value);
      persist();
    },
    removeItem(key: string): void {
      if (!entries.delete(key)) return;
      persist();
    },
    clear(): void {
      entries.clear();
      removeFileQuietly(filePath, warn);
    },
  };
}
