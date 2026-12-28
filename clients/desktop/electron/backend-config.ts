// Pure backend runtime configuration + lifecycle policy helpers for the
// Electron main process (no Electron imports). Resolves the backend binary
// layout, dev overrides, WebSocket URL, child environment, port selection and
// crash-restart backoff so every rule is unit-testable in the renderer test
// workspace.
//
// Packaged layout (prepared by Step 3 packaging):
//   <process.resourcesPath>/backend/<process.platform>/caferide-backend[.exe]
//   <process.resourcesPath>/lib/  (optional SimpleBLE runtime libraries)
//
// Dev workflow compatibility:
//   CAFERIDE_BACKEND_WS_URL   explicit external ws:// URL (used by dev.sh / E2E)
//   CAFERIDE_BACKEND_PORT     fallback external port for plain dev (default 9002)
//   CAFERIDE_BACKEND_SPAWN=1  opt-in to manage repo build/bin/caferide-backend
//   CAFERIDE_BACKEND_BIN      explicit backend binary path override
//   CAFERIDE_BACKEND_ARGS     extra CLI args (e.g. "--mock")
//   CAFERIDE_BACKEND_LIB_DIR  optional bundled library directory
//   CAFERIDE_WORKOUTS_FILE    workout library path override
//   CAFERIDE_BACKEND_LOG_FILE backend log path override
import * as net from "node:net";
import * as path from "node:path";
import {
  DEFAULT_BACKEND_PORT,
  type BackendErrorCode,
} from "./backend-contract";

export const BACKEND_READY_TIMEOUT_MS = 15_000;
export const BACKEND_STOP_TIMEOUT_MS = 3_000;
export const BACKEND_LOG_MAX_BYTES = 1_048_576; // 1 MiB
export const BACKEND_LOG_MAX_FILES = 3;

export interface BackendRuntimeInput {
  isPackaged: boolean;
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  resourcesPath: string;
  // In Electron dev this is app.getAppPath() (clients/desktop).
  appPath: string;
  userDataDir: string;
  homeDir: string;
}

export interface BackendRuntimeConfig {
  mode: "external" | "managed";
  // Set for external backends; managed URLs are built once the port is chosen.
  wsUrl: string | null;
  // Managed pinned port (null = pick a free port dynamically).
  fixedPort: number | null;
  dynamicPort: boolean;
  binaryPath: string | null;
  logPath: string;
  libDir: string | null;
  args: string[];
  warnings: string[];
  homeDir: string;
  workoutsFile: string;
}

export interface BackendEnvironmentInput {
  config: BackendRuntimeConfig;
  baseEnv: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  libDirExists: boolean;
}

export function backendBinaryName(platform: string): string {
  return platform === "win32" ? "caferide-backend.exe" : "caferide-backend";
}

// Platform subfolder names stay identical to Node's process.platform so the
// packaged layout is deterministic from the Electron main process.
export function backendPlatformDir(platform: string): string {
  return platform;
}

export function packagedBackendBinaryPath(
  resourcesPath: string,
  platform: string,
): string {
  return path.join(
    resourcesPath,
    "backend",
    backendPlatformDir(platform),
    backendBinaryName(platform),
  );
}

export function devBackendBinaryPath(appPath: string, platform: string): string {
  // appPath is clients/desktop in dev; the CMake output lives at <root>/build.
  return path.resolve(appPath, "../../build/bin", backendBinaryName(platform));
}

export function resolveBackendBinaryPath(input: {
  isPackaged: boolean;
  resourcesPath: string;
  appPath: string;
  platform: string;
  env: Record<string, string | undefined>;
}): string {
  const override = (input.env.CAFERIDE_BACKEND_BIN ?? "").trim();
  if (override.length > 0) return path.resolve(override);
  if (input.isPackaged) {
    return packagedBackendBinaryPath(input.resourcesPath, input.platform);
  }
  return devBackendBinaryPath(input.appPath, input.platform);
}

export function parseBooleanFlag(value: string | undefined): boolean {
  if (!value) return false;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

export function parseBackendPort(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^[0-9]{1,5}$/.test(trimmed)) return null;
  const port = Number(trimmed);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return port;
}

// Validate/normalize the runtime WebSocket URL override. Accepts plain ws/wss
// URLs only (no credentials, query, hash or non-root path), returning the
// canonical URL string or null.
export function normalizeBackendWsUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 512) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "ws:" && parsed.protocol !== "wss:") return null;
  if (parsed.username || parsed.password) return null;
  if (!parsed.hostname) return null;
  if (parsed.search || parsed.hash) return null;
  if (parsed.pathname !== "/" && parsed.pathname !== "") return null;
  return `${parsed.protocol}//${parsed.host}`;
}

export function managedBackendWsUrl(port: number, host = "127.0.0.1"): string {
  return `ws://${host}:${port}`;
}

export function parseBackendArgs(raw: string | undefined): string[] {
  if (!raw) return [];
  const args: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(raw)) !== null) {
    const value = match[1] ?? match[2] ?? match[3] ?? "";
    if (value.length > 0) args.push(value);
  }
  return args;
}

export function resolveBackendLogPath(
  env: Record<string, string | undefined>,
  userDataDir: string,
): string {
  const override = (env.CAFERIDE_BACKEND_LOG_FILE ?? "").trim();
  if (override.length > 0) return path.resolve(override);
  return path.join(userDataDir, "logs", "backend.log");
}

export function resolveBackendLibDir(input: {
  isPackaged: boolean;
  env: Record<string, string | undefined>;
  resourcesPath: string;
}): string | null {
  const override = (input.env.CAFERIDE_BACKEND_LIB_DIR ?? "").trim();
  if (override.length > 0) return path.resolve(override);
  if (input.isPackaged) return path.join(input.resourcesPath, "lib");
  return null;
}

export function resolveBackendRuntimeConfig(
  input: BackendRuntimeInput,
): BackendRuntimeConfig {
  const { env } = input;
  const warnings: string[] = [];

  const overrideRaw = env.CAFERIDE_BACKEND_WS_URL;
  let overrideUrl: string | null = null;
  if (typeof overrideRaw === "string" && overrideRaw.trim().length > 0) {
    overrideUrl = normalizeBackendWsUrl(overrideRaw);
    if (overrideUrl === null) {
      warnings.push(
        "CAFERIDE_BACKEND_WS_URL is not a valid ws:// URL; ignoring it",
      );
    }
  }

  let portOverride: number | null = null;
  if (typeof env.CAFERIDE_BACKEND_PORT === "string" && env.CAFERIDE_BACKEND_PORT.trim().length > 0) {
    portOverride = parseBackendPort(env.CAFERIDE_BACKEND_PORT);
    if (portOverride === null) {
      warnings.push(
        "CAFERIDE_BACKEND_PORT must be an integer between 1 and 65535; ignoring it",
      );
    }
  }

  const workoutsOverride = (env.CAFERIDE_WORKOUTS_FILE ?? "").trim();
  const workoutsFile =
    workoutsOverride.length > 0
      ? path.resolve(workoutsOverride)
      : path.join(input.homeDir, ".caferide", "workouts");
  const logPath = resolveBackendLogPath(env, input.userDataDir);
  const libDir = resolveBackendLibDir(input);
  const args = parseBackendArgs(env.CAFERIDE_BACKEND_ARGS);

  const spawnInDev = parseBooleanFlag(env.CAFERIDE_BACKEND_SPAWN);
  const useExternal =
    overrideUrl !== null || (!input.isPackaged && !spawnInDev);

  if (useExternal) {
    const wsUrl =
      overrideUrl ?? `ws://localhost:${portOverride ?? DEFAULT_BACKEND_PORT}`;
    return {
      mode: "external",
      wsUrl,
      fixedPort: null,
      dynamicPort: false,
      binaryPath: null,
      logPath,
      libDir,
      args,
      warnings,
      homeDir: input.homeDir,
      workoutsFile,
    };
  }

  return {
    mode: "managed",
    wsUrl: null,
    fixedPort: portOverride,
    dynamicPort: portOverride === null,
    binaryPath: resolveBackendBinaryPath({
      isPackaged: input.isPackaged,
      resourcesPath: input.resourcesPath,
      appPath: input.appPath,
      platform: input.platform,
      env,
    }),
    logPath,
    libDir,
    args,
    warnings,
    homeDir: input.homeDir,
    workoutsFile,
  };
}

function prependPathEntry(existing: string | undefined, entry: string, delimiter: string): string {
  if (!existing || existing.length === 0) return entry;
  return `${entry}${delimiter}${existing}`;
}

export function buildBackendEnvironment(input: BackendEnvironmentInput): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(input.baseEnv)) {
    if (typeof value === "string") env[key] = value;
  }
  env.HOME = input.config.homeDir;
  env.CAFERIDE_WORKOUTS_FILE = input.config.workoutsFile;

  // Optional seam for Step 3 bundled SimpleBLE runtime libraries; only added
  // when the resolved library directory actually exists.
  if (input.libDirExists && input.config.libDir) {
    const libDir = input.config.libDir;
    if (input.platform === "linux") {
      env.LD_LIBRARY_PATH = prependPathEntry(
        env.LD_LIBRARY_PATH,
        libDir,
        path.posix.delimiter,
      );
    } else if (input.platform === "darwin") {
      env.DYLD_LIBRARY_PATH = prependPathEntry(
        env.DYLD_LIBRARY_PATH,
        libDir,
        path.posix.delimiter,
      );
    } else if (input.platform === "win32") {
      const existing = env.PATH ?? env.Path;
      const next = prependPathEntry(existing, libDir, path.win32.delimiter);
      env.PATH = next;
      delete env.Path;
    }
  }
  return env;
}

export function pickFreePort(host = "127.0.0.1"): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", (error) => reject(error));
    server.listen(0, host, () => {
      const address = server.address();
      const port =
        address && typeof address === "object" ? address.port : 0;
      server.close((error) => {
        if (error) {
          reject(error);
          return;
        }
        if (port > 0) resolve(port);
        else reject(new Error("No free port was assigned"));
      });
    });
  });
}

export function isPortAvailable(port: number, host = "127.0.0.1"): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    let settled = false;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    server.once("error", () => finish(false));
    server.listen({ port, host, exclusive: true }, () => {
      server.close((error) => finish(!error));
    });
  });
}

export interface BackendRestartPolicyOptions {
  baseDelayMs?: number;
  maxDelayMs?: number;
  maxAttempts?: number;
  stableResetMs?: number;
}

export interface BackendRestartDecision {
  action: "restart" | "give_up";
  attempt: number;
  delayMs: number;
}

// Capped exponential backoff with a stable-runtime reset. `attempt` is
// 1-based; once maxAttempts restarts have already happened the next exit gives
// up so the app can show a clear user-facing error instead of looping forever.
export class BackendRestartPolicy {
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly maxAttempts: number;
  private readonly stableResetMs: number;
  private attempts = 0;
  private readyAtMs: number | null = null;

  constructor(options: BackendRestartPolicyOptions = {}) {
    this.baseDelayMs = options.baseDelayMs ?? 500;
    this.maxDelayMs = options.maxDelayMs ?? 5_000;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.stableResetMs = options.stableResetMs ?? 30_000;
  }

  get attemptCount(): number {
    return this.attempts;
  }

  markReady(nowMs: number): void {
    this.readyAtMs = nowMs;
  }

  reset(): void {
    this.attempts = 0;
    this.readyAtMs = null;
  }

  noteExit(nowMs: number): BackendRestartDecision {
    if (this.readyAtMs !== null && nowMs - this.readyAtMs >= this.stableResetMs) {
      this.attempts = 0;
    }
    this.readyAtMs = null;
    this.attempts += 1;
    const attempt = this.attempts;
    if (attempt > this.maxAttempts) {
      return { action: "give_up", attempt, delayMs: 0 };
    }
    const delayMs = Math.min(
      this.maxDelayMs,
      this.baseDelayMs * 2 ** (attempt - 1),
    );
    return { action: "restart", attempt, delayMs };
  }
}

// Classify fatal launch failures that retrying cannot fix. Everything else is
// treated as an unexpected crash and handled by the restart policy.
export function classifyFatalBackendFailure(input: {
  spawnErrorCode?: string | null;
  exitCode?: number | null;
  stderrTail?: string;
}): BackendErrorCode | null {
  const code = input.spawnErrorCode ?? null;
  if (code === "ENOENT") return "binary_missing";
  if (code === "EACCES" || code === "EPERM") return "binary_not_executable";
  if (input.exitCode === 127) return "library_missing";
  const stderr = input.stderrTail ?? "";
  if (
    /error while loading shared libraries|cannot open shared object file|Library not loaded|Reason: image not found|dyld:|DLL load failed|symbol lookup error/i.test(
      stderr,
    )
  ) {
    return "library_missing";
  }
  return null;
}
