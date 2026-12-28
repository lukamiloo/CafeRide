// Main-process backend process manager. Electron-free (paths/env/lifecycle
// injected by main.ts) so its pure planning helpers and restart rules are
// unit-tested in clients/renderer/tests. Owns spawning the bundled backend in
// packaged builds (or opt-in dev builds), waiting for WebSocket readiness,
// piping output to a rotating log, restarting unexpected crashes with capped
// backoff, and terminating the child cleanly on app quit.
import { spawn, type ChildProcess } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import {
  BACKEND_READY_TIMEOUT_MS,
  BACKEND_STOP_TIMEOUT_MS,
  BackendRestartPolicy,
  buildBackendEnvironment,
  classifyFatalBackendFailure,
  isPortAvailable,
  managedBackendWsUrl,
  pickFreePort,
  resolveBackendRuntimeConfig,
  type BackendRuntimeConfig,
} from "./backend-config";
import type { BackendErrorCode, BackendState, BackendStatus } from "./backend-contract";
import { RotatingLogFile } from "./backend-log";

export interface BackendProcessManagerOptions {
  isPackaged: boolean;
  env: Record<string, string | undefined>;
  platform: NodeJS.Platform;
  resourcesPath: string;
  appPath: string;
  userDataDir: string;
  homeDir: string;
  onStateChange?: (state: BackendState) => void;
  readinessTimeoutMs?: number;
  stopTimeoutMs?: number;
  logMaxBytes?: number;
  logMaxFiles?: number;
  // Test seam for spawning a fake backend; defaults to node:child_process.spawn.
  spawnProcess?: typeof spawn;
}

const STDERR_TAIL_LIMIT = 8_192;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function canConnect(
  port: number,
  host: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const socket = net.connect({ port, host });
    let settled = false;
    const finish = (value: boolean): void => {
      if (settled) return;
      settled = true;
      socket.removeAllListeners();
      socket.destroy();
      signal?.removeEventListener("abort", onAbort);
      resolve(value);
    };
    const onAbort = (): void => finish(false);
    signal?.addEventListener("abort", onAbort, { once: true });
    socket.setTimeout(Math.max(50, timeoutMs));
    socket.once("connect", () => finish(true));
    socket.once("timeout", () => finish(false));
    socket.once("error", () => finish(false));
  });
}

async function waitForBackendPort(
  port: number,
  host: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (signal?.aborted) return false;
    if (await canConnect(port, host, 500, signal)) return true;
    if (signal?.aborted) return false;
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await delay(Math.min(100, remaining));
  }
  return false;
}

export class BackendProcessManager {
  private readonly config: BackendRuntimeConfig;
  private readonly log: RotatingLogFile;
  private readonly restartPolicy = new BackendRestartPolicy();
  private readonly host = "127.0.0.1";
  private state: BackendState;
  private started = false;
  private stopping = false;
  private stopPromise: Promise<void> | null = null;
  private port: number | null = null;
  private child: ChildProcess | null = null;
  private generation = 0;
  private probeAbort: AbortController | null = null;
  private restartTimer: NodeJS.Timeout | null = null;
  private stderrTail = "";

  constructor(private readonly options: BackendProcessManagerOptions) {
    this.config = resolveBackendRuntimeConfig({
      isPackaged: options.isPackaged,
      env: options.env,
      platform: options.platform,
      resourcesPath: options.resourcesPath,
      appPath: options.appPath,
      userDataDir: options.userDataDir,
      homeDir: options.homeDir,
    });
    this.log = new RotatingLogFile(this.config.logPath, {
      maxBytes: options.logMaxBytes,
      maxFiles: options.logMaxFiles,
    });
    const initialPort = this.config.fixedPort ?? 9002;
    this.state = {
      status: this.config.mode === "external" ? "external" : "starting",
      managed: this.config.mode === "managed",
      wsUrl: this.config.wsUrl ?? managedBackendWsUrl(initialPort),
      error: null,
      restartAttempt: 0,
    };
  }

  getState(): BackendState {
    return { ...this.state };
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.stopping = false;
    for (const warning of this.config.warnings) this.logLine(`config warning: ${warning}`);

    if (this.config.mode === "external") {
      const wsUrl = this.config.wsUrl ?? "ws://localhost:9002";
      this.logLine(`using external backend at ${wsUrl}`);
      this.setState({
        status: "external",
        managed: false,
        wsUrl,
        error: null,
        restartAttempt: 0,
      });
      return;
    }

    await this.startManaged();
  }

  private async startManaged(): Promise<void> {
    const binaryPath = this.config.binaryPath;
    if (!binaryPath) {
      this.fail("binary_missing", "no backend binary path resolved");
      return;
    }

    if (this.config.dynamicPort) {
      try {
        this.port = await pickFreePort(this.host);
      } catch {
        this.fail("port_conflict", "no free localhost port could be reserved");
        return;
      }
    } else {
      const fixed = this.config.fixedPort;
      if (fixed === null) {
        this.fail("start_failed", "managed backend started without a port");
        return;
      }
      if (!(await isPortAvailable(fixed, this.host))) {
        this.fail("port_conflict", `fixed backend port ${fixed} is already in use`);
        return;
      }
      this.port = fixed;
    }

    if (this.stopping) return;
    this.setState({
      wsUrl: managedBackendWsUrl(this.port, this.host),
      error: null,
    });
    if (!this.ensureExecutable(binaryPath)) return;
    this.spawnManaged();
  }

  private ensureExecutable(binaryPath: string): boolean {
    try {
      const stat = fs.statSync(binaryPath);
      if (!stat.isFile()) {
        this.fail("binary_missing", `backend path is not a file: ${binaryPath}`);
        return false;
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code;
      if (code === "EACCES" || code === "EPERM") {
        this.fail("binary_not_executable", `backend binary is not readable: ${binaryPath}`);
      } else {
        this.fail("binary_missing", `backend binary was not found: ${binaryPath}`);
      }
      return false;
    }
    try {
      fs.accessSync(binaryPath, fs.constants.X_OK);
      return true;
    } catch {
      this.fail("binary_not_executable", `backend binary is not executable: ${binaryPath}`);
      return false;
    }
  }

  private spawnManaged(): void {
    if (this.stopping) return;
    const binaryPath = this.config.binaryPath;
    const port = this.port;
    if (!binaryPath || port === null) return;

    let libDirExists = false;
    if (this.config.libDir) {
      try {
        libDirExists = fs.statSync(this.config.libDir).isDirectory();
      } catch {
        libDirExists = false;
      }
    }
    const env = buildBackendEnvironment({
      config: this.config,
      baseEnv: this.options.env,
      platform: this.options.platform,
      libDirExists,
    });
    const args = [String(port), ...this.config.args];
    this.generation += 1;
    const generation = this.generation;
    this.stderrTail = "";

    this.logLine(
      `starting backend attempt ${this.restartPolicy.attemptCount + 1}: ${binaryPath} ${args.join(" ")}`,
    );
    let child: ChildProcess;
    try {
      const spawnProcess = this.options.spawnProcess ?? spawn;
      child = spawnProcess(binaryPath, args, {
        env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
      });
    } catch (error) {
      this.logLine(
        `backend spawn threw: ${error instanceof Error ? error.message : String(error)}`,
      );
      this.fail(
        "start_failed",
        error instanceof Error ? error.message : String(error),
      );
      return;
    }
    this.child = child;

    let spawnErrorCode: string | null = null;
    let settled = false;
    const finish = (code: number | null, errorCode: string | null): void => {
      if (settled) return;
      settled = true;
      this.handleChildExit(generation, child, code, errorCode);
    };

    child.on("error", (error) => {
      spawnErrorCode = (error as NodeJS.ErrnoException | null)?.code ?? "start_failed";
      this.logLine(`backend spawn error: ${spawnErrorCode}`);
      finish(null, spawnErrorCode);
    });
    child.on("close", (code) => {
      finish(code, spawnErrorCode);
    });
    child.stdout?.on("data", (chunk: Buffer | string) => {
      this.log.append(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      this.log.append(chunk);
      const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
      this.stderrTail = (this.stderrTail + text).slice(-STDERR_TAIL_LIMIT);
    });

    this.beginReadinessCheck(generation, port, child);
  }

  private beginReadinessCheck(
    generation: number,
    port: number,
    child: ChildProcess,
  ): void {
    this.probeAbort?.abort();
    const controller = new AbortController();
    this.probeAbort = controller;
    const timeoutMs = this.options.readinessTimeoutMs ?? BACKEND_READY_TIMEOUT_MS;
    void waitForBackendPort(port, this.host, timeoutMs, controller.signal).then((ready) => {
      if (
        generation !== this.generation ||
        this.stopping ||
        this.probeAbort !== controller ||
        this.child !== child
      ) {
        return;
      }
      this.probeAbort = null;
      if (!ready) {
        this.logLine("backend did not become ready before the timeout; restarting");
        this.terminateChild(child);
        return;
      }
      this.restartPolicy.markReady(Date.now());
      this.logLine(`backend ready at ${managedBackendWsUrl(port, this.host)}`);
      this.setState({
        status: "ready",
        error: null,
        restartAttempt: 0,
      });
    });
  }

  private handleChildExit(
    generation: number,
    child: ChildProcess | null,
    exitCode: number | null,
    spawnErrorCode: string | null,
  ): void {
    if (generation !== this.generation) return;
    if (child !== null && this.child === child) this.child = null;
    this.probeAbort?.abort();
    this.probeAbort = null;
    if (this.stopping) return;

    const fatal = classifyFatalBackendFailure({
      spawnErrorCode,
      exitCode,
      stderrTail: this.stderrTail,
    });
    if (fatal) {
      this.fail(
        fatal,
        `backend exited fatally (code=${exitCode ?? "none"}, spawn=${spawnErrorCode ?? "none"})`,
      );
      return;
    }

    const decision = this.restartPolicy.noteExit(Date.now());
    if (decision.action === "give_up") {
      this.fail(
        "crashed_repeatedly",
        `backend crashed ${decision.attempt} times; giving up`,
      );
      return;
    }
    this.logLine(
      `backend exited unexpectedly (code=${exitCode ?? "none"}); restarting in ${decision.delayMs}ms (attempt ${decision.attempt})`,
    );
    this.setState({
      status: "restarting",
      error: null,
      restartAttempt: decision.attempt,
    });
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.stopping) return;
      this.spawnManaged();
    }, decision.delayMs);
  }

  private terminateChild(child: ChildProcess): void {
    try {
      if (child.exitCode === null && !child.killed) child.kill("SIGTERM");
    } catch {
      // Ignore races while the child exits on its own.
    }
    const timer = setTimeout(() => {
      try {
        if (child.exitCode === null) child.kill("SIGKILL");
      } catch {
        // Best-effort kill.
      }
    }, 1_000);
    timer.unref?.();
  }

  private fail(code: BackendErrorCode, detail: string): void {
    this.logLine(`backend failure (${code}): ${detail}`);
    this.setState({
      status: "error",
      error: code,
      restartAttempt: this.restartPolicy.attemptCount,
    });
  }

  private logLine(message: string): void {
    this.log.appendLine(`[main] ${message}`);
  }

  private setState(patch: Partial<BackendState>): void {
    const next: BackendState = { ...this.state, ...patch };
    if (
      next.status === this.state.status &&
      next.managed === this.state.managed &&
      next.wsUrl === this.state.wsUrl &&
      next.error === this.state.error &&
      next.restartAttempt === this.state.restartAttempt
    ) {
      return;
    }
    this.state = next;
    this.options.onStateChange?.({ ...next });
  }

  // Stop the managed backend, escalating to SIGKILL after the timeout. Safe to
  // call multiple times and when no managed process is running (external mode).
  stop(): Promise<void> {
    if (this.stopPromise) return this.stopPromise;
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.probeAbort?.abort();
    this.probeAbort = null;
    this.generation += 1;

    const child = this.child;
    this.child = null;
    if (this.config.mode === "external" || !child) {
      this.setState({ status: "stopped" });
      this.stopPromise = Promise.resolve();
      return this.stopPromise;
    }

    this.logLine("stopping backend");
    this.stopPromise = new Promise((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        clearTimeout(killTimer);
        clearTimeout(hardKillTimer);
        this.setState({ status: "stopped" });
        resolve();
      };
      let hardKillTimer: NodeJS.Timeout | undefined;
      const killTimer: NodeJS.Timeout = setTimeout(() => {
        try {
          if (child.exitCode === null) child.kill("SIGKILL");
        } catch {
          // Best-effort kill.
        }
        hardKillTimer = setTimeout(finish, 500);
        hardKillTimer.unref?.();
      }, this.options.stopTimeoutMs ?? BACKEND_STOP_TIMEOUT_MS);
      killTimer.unref?.();
      child.once("close", finish);
      try {
        child.kill("SIGTERM");
      } catch {
        finish();
      }
    });
    return this.stopPromise;
  }

  // Synchronous last-resort cleanup for process exit/signal handlers so a
  // normal quit never leaves an orphan backend process behind.
  terminateSync(): void {
    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    this.probeAbort?.abort();
    this.probeAbort = null;
    const child = this.child;
    this.child = null;
    if (!child) return;
    try {
      if (child.exitCode === null) child.kill("SIGKILL");
    } catch {
      // Best-effort cleanup during exit.
    }
  }
}

export type { BackendStatus };
