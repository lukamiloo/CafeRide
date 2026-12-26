// Encrypted session persistence for Electron main: temp paths only, fake
// reversible cipher (real runtime uses Electron safeStorage), 0600 file mode,
// no plaintext tokens on disk and safe degradation when encryption/writes fail.
import { afterEach, describe, expect, it } from "vitest";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  AUTH_SESSION_FILE_VERSION,
  createAuthTokenStorage,
  resolveAuthSessionPath,
  type AuthEncryption,
  type AuthStorageWarning,
} from "../../../desktop/electron/auth-session-store";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-auth-store-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const XOR_KEY = 0x5a;

function makeEncryption(options: { available?: boolean; canDecrypt?: boolean } = {}): AuthEncryption {
  const available = options.available ?? true;
  const canDecrypt = options.canDecrypt ?? true;
  return {
    isAvailable: () => available,
    encrypt: (plain) => Buffer.from(Buffer.from(plain, "utf8").map((byte) => byte ^ XOR_KEY)),
    decrypt: (data) => {
      if (!canDecrypt) throw new Error("decrypt failed");
      return Buffer.from(data.map((byte) => byte ^ XOR_KEY)).toString("utf8");
    },
  };
}

function fileMode(filePath: string): number {
  return statSync(filePath).mode & 0o777;
}

describe("auth session path", () => {
  it("defaults under ~/.caferide and honors CAFERIDE_AUTH_SESSION_FILE", () => {
    const fallback = resolveAuthSessionPath({});
    expect(fallback.endsWith(path.join(".caferide", "auth-session.enc"))).toBe(true);
    expect(path.isAbsolute(fallback)).toBe(true);
    expect(resolveAuthSessionPath({ CAFERIDE_AUTH_SESSION_FILE: "   " })).toBe(fallback);
    const dir = tempDir();
    const override = path.join(dir, "nested", "session.enc");
    expect(resolveAuthSessionPath({ CAFERIDE_AUTH_SESSION_FILE: override })).toBe(override);
  });
});

describe("encrypted auth token storage", () => {
  it("round-trips entries through an encrypted 0600 file with no plaintext tokens", () => {
    const dir = tempDir();
    const filePath = path.join(dir, "sub", "auth-session.enc");
    const warnings: AuthStorageWarning[] = [];
    const storage = createAuthTokenStorage({
      filePath,
      encryption: makeEncryption(),
      onWarning: (warning) => warnings.push(warning),
    });
    expect(storage.persistent).toBe(true);
    expect(storage.getItem("caferide-auth")).toBeNull();

    const sessionJson = JSON.stringify({
      access_token: "access-token-PLAINTEXT-MARKER",
      refresh_token: "refresh-token-PLAINTEXT-MARKER",
      user: { id: "rider", email: "rider@example.test" },
    });
    storage.setItem("caferide-auth", sessionJson);
    storage.setItem("caferide-auth-flow-x-code-verifier", "verifier-PLAINTEXT-MARKER");

    expect(warnings).toEqual([]);
    expect(existsSync(filePath)).toBe(true);
    expect(fileMode(filePath)).toBe(0o600);
    expect(statSync(path.dirname(filePath)).mode & 0o777).toBe(0o700);

    const raw = readFileSync(filePath, "utf8");
    for (const secret of [
      "access-token-PLAINTEXT-MARKER",
      "refresh-token-PLAINTEXT-MARKER",
      "rider@example.test",
      "verifier-PLAINTEXT-MARKER",
      "refresh_token",
    ]) {
      expect(raw).not.toContain(secret);
      expect(Buffer.from(raw).toString("base64")).not.toContain(secret);
    }
    const wrapper = JSON.parse(raw) as { version: number; data: string };
    expect(wrapper.version).toBe(AUTH_SESSION_FILE_VERSION);
    expect(typeof wrapper.data).toBe("string");

    // A second storage instance on the same file restores every entry.
    const reopened = createAuthTokenStorage({ filePath, encryption: makeEncryption() });
    expect(reopened.persistent).toBe(true);
    expect(reopened.getItem("caferide-auth")).toBe(sessionJson);
    expect(reopened.getItem("caferide-auth-flow-x-code-verifier")).toBe("verifier-PLAINTEXT-MARKER");

    // Removing one key rewrites the file; removing the last key deletes it.
    reopened.removeItem("caferide-auth");
    expect(reopened.getItem("caferide-auth")).toBeNull();
    expect(existsSync(filePath)).toBe(true);
    const reopenedAgain = createAuthTokenStorage({ filePath, encryption: makeEncryption() });
    expect(reopenedAgain.getItem("caferide-auth")).toBeNull();
    expect(reopenedAgain.getItem("caferide-auth-flow-x-code-verifier")).toBe("verifier-PLAINTEXT-MARKER");
    reopenedAgain.removeItem("caferide-auth-flow-x-code-verifier");
    expect(existsSync(filePath)).toBe(false);

    storage.setItem("caferide-auth", sessionJson);
    expect(existsSync(filePath)).toBe(true);
    storage.clear();
    expect(storage.getItem("caferide-auth")).toBeNull();
    expect(existsSync(filePath)).toBe(false);
    expect(warnings).toEqual([]);
  });

  it("keeps the session in memory only when OS encryption is unavailable", () => {
    const dir = tempDir();
    const filePath = path.join(dir, "auth-session.enc");
    const warnings: AuthStorageWarning[] = [];
    const storage = createAuthTokenStorage({
      filePath,
      encryption: makeEncryption({ available: false }),
      onWarning: (warning) => warnings.push(warning),
    });
    expect(storage.persistent).toBe(false);
    expect(warnings).toEqual(["encryption_unavailable"]);
    storage.setItem("caferide-auth", JSON.stringify({ access_token: "secret" }));
    expect(storage.getItem("caferide-auth")).toContain("secret");
    expect(existsSync(filePath)).toBe(false);
    const reopened = createAuthTokenStorage({ filePath, encryption: makeEncryption({ available: false }) });
    expect(reopened.getItem("caferide-auth")).toBeNull();

    // Null encryption behaves the same way (never writes plaintext).
    const noCipher = createAuthTokenStorage({ filePath, encryption: null });
    noCipher.setItem("caferide-auth", "secret");
    expect(noCipher.persistent).toBe(false);
    expect(existsSync(filePath)).toBe(false);
  });

  it("discards corrupt, foreign or undecryptable files with a generic warning", () => {
    const dir = tempDir();
    const filePath = path.join(dir, "auth-session.enc");
    writeFileSync(filePath, "{not valid json");
    chmodSync(filePath, 0o600);
    const warnings: AuthStorageWarning[] = [];
    const storage = createAuthTokenStorage({
      filePath,
      encryption: makeEncryption(),
      onWarning: (warning) => warnings.push(warning),
    });
    expect(storage.getItem("caferide-auth")).toBeNull();
    expect(existsSync(filePath)).toBe(false);
    expect(warnings).toEqual(["corrupt_file_discarded"]);

    // Valid wrapper encrypted by another keychain/OS cannot be decrypted here.
    const first = createAuthTokenStorage({ filePath, encryption: makeEncryption() });
    first.setItem("caferide-auth", "secret");
    expect(existsSync(filePath)).toBe(true);
    const foreignWarnings: AuthStorageWarning[] = [];
    const foreign = createAuthTokenStorage({
      filePath,
      encryption: makeEncryption({ canDecrypt: false }),
      onWarning: (warning) => foreignWarnings.push(warning),
    });
    expect(foreign.getItem("caferide-auth")).toBeNull();
    expect(existsSync(filePath)).toBe(false);
    expect(foreignWarnings).toEqual(["corrupt_file_discarded"]);

    // Shape tampering (wrong version / non-string values) is also rejected.
    writeFileSync(filePath, JSON.stringify({ version: 99, data: Buffer.from("x").toString("base64") }));
    const badVersion = createAuthTokenStorage({ filePath, encryption: makeEncryption() });
    expect(badVersion.getItem("caferide-auth")).toBeNull();
  });

  it("never falls back to plaintext when the encrypted write fails", () => {
    const dir = tempDir();
    // Make the parent path a regular file so mkdir/rename must fail.
    const blocker = path.join(dir, "not-a-directory");
    writeFileSync(blocker, "file");
    const filePath = path.join(blocker, "auth-session.enc");
    const warnings: AuthStorageWarning[] = [];
    const storage = createAuthTokenStorage({
      filePath,
      encryption: makeEncryption(),
      onWarning: (warning) => warnings.push(warning),
    });
    expect(() => storage.setItem("caferide-auth", "session-secret")).not.toThrow();
    expect(storage.getItem("caferide-auth")).toBe("session-secret");
    expect(storage.persistent).toBe(false);
    expect(warnings).toEqual(["write_failed"]);
    // Further writes stay memory-only without spamming warnings.
    storage.setItem("caferide-auth", "updated");
    expect(warnings).toEqual(["write_failed"]);
    expect(readFileSync(blocker, "utf8")).toBe("file");
  });

  it("creates the parent directory with owner-only permissions", () => {
    const dir = tempDir();
    const filePath = path.join(dir, "deep", "nested", "auth-session.enc");
    const storage = createAuthTokenStorage({ filePath, encryption: makeEncryption() });
    storage.setItem("caferide-auth", "value");
    expect(existsSync(filePath)).toBe(true);
    expect(fileMode(filePath)).toBe(0o600);
    expect(statSync(path.dirname(filePath)).mode & 0o777).toBe(0o700);

    // Existing directory with looser permissions is tightened on save.
    const looseDir = path.join(dir, "loose");
    mkdirSync(looseDir, { mode: 0o755 });
    chmodSync(looseDir, 0o755);
    const looseFile = path.join(looseDir, "auth-session.enc");
    const looseStorage = createAuthTokenStorage({ filePath: looseFile, encryption: makeEncryption() });
    looseStorage.setItem("caferide-auth", "value");
    expect(fileMode(looseFile)).toBe(0o600);
    expect(statSync(looseDir).mode & 0o777).toBe(0o700);
  });
});
