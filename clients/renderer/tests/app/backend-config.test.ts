import { afterEach, describe, expect, it } from "vitest";
import * as net from "node:net";
import * as path from "node:path";
import {
  BackendRestartPolicy,
  buildBackendEnvironment,
  classifyFatalBackendFailure,
  devBackendBinaryPath,
  isPortAvailable,
  managedBackendWsUrl,
  normalizeBackendWsUrl,
  packagedBackendBinaryPath,
  parseBackendArgs,
  parseBackendPort,
  pickFreePort,
  resolveBackendBinaryPath,
  resolveBackendLogPath,
  resolveBackendRuntimeConfig,
} from "../../../desktop/electron/backend-config";
import {
  asBackendState,
  defaultBackendState,
  isBackendErrorCode,
  isBackendStatus,
} from "../../../desktop/electron/backend-contract";

const HOME = "/home/rider";
const USER_DATA = "/home/rider/.config/CafeRide";
const RESOURCES = "/opt/CafeRide/resources";
const APP_PATH = "/repo/clients/desktop";

function baseInput(overrides: Partial<Parameters<typeof resolveBackendRuntimeConfig>[0]> = {}) {
  return {
    isPackaged: false,
    env: {},
    platform: "linux" as NodeJS.Platform,
    resourcesPath: RESOURCES,
    appPath: APP_PATH,
    userDataDir: USER_DATA,
    homeDir: HOME,
    ...overrides,
  };
}

const openServers: net.Server[] = [];
afterEach(async () => {
  while (openServers.length > 0) {
    const server = openServers.pop();
    if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe("backend binary path resolution", () => {
  it("resolves the packaged per-platform layout", () => {
    expect(packagedBackendBinaryPath(RESOURCES, "linux")).toBe(
      path.join(RESOURCES, "backend", "linux", "caferide-backend"),
    );
    expect(packagedBackendBinaryPath(RESOURCES, "darwin")).toBe(
      path.join(RESOURCES, "backend", "darwin", "caferide-backend"),
    );
    expect(packagedBackendBinaryPath(RESOURCES, "win32")).toBe(
      path.join(RESOURCES, "backend", "win32", "caferide-backend.exe"),
    );
  });

  it("uses the repo build output only in dev and honours the binary override", () => {
    expect(devBackendBinaryPath(APP_PATH, "linux")).toBe(
      "/repo/build/bin/caferide-backend",
    );
    expect(devBackendBinaryPath(APP_PATH, "win32")).toBe(
      "/repo/build/bin/caferide-backend.exe",
    );
    expect(
      resolveBackendBinaryPath({
        isPackaged: false,
        resourcesPath: RESOURCES,
        appPath: APP_PATH,
        platform: "linux",
        env: {},
      }),
    ).toBe("/repo/build/bin/caferide-backend");
    expect(
      resolveBackendBinaryPath({
        isPackaged: true,
        resourcesPath: RESOURCES,
        appPath: APP_PATH,
        platform: "linux",
        env: {},
      }),
    ).toBe(path.join(RESOURCES, "backend", "linux", "caferide-backend"));
    expect(
      resolveBackendBinaryPath({
        isPackaged: true,
        resourcesPath: RESOURCES,
        appPath: APP_PATH,
        platform: "linux",
        env: { CAFERIDE_BACKEND_BIN: "  /custom/backend  " },
      }),
    ).toBe("/custom/backend");
  });
});

describe("backend runtime config resolution", () => {
  it("falls back to the external localhost:9002 backend in plain dev/browser", () => {
    const config = resolveBackendRuntimeConfig(baseInput());
    expect(config.mode).toBe("external");
    expect(config.wsUrl).toBe("ws://localhost:9002");
    expect(config.binaryPath).toBeNull();
    expect(config.dynamicPort).toBe(false);
    expect(config.workoutsFile).toBe(path.join(HOME, ".caferide", "workouts"));
    expect(config.logPath).toBe(path.join(USER_DATA, "logs", "backend.log"));
    expect(config.warnings).toEqual([]);
  });

  it("supports the dev port and explicit WebSocket URL overrides", () => {
    const portConfig = resolveBackendRuntimeConfig(
      baseInput({ env: { CAFERIDE_BACKEND_PORT: "9123" } }),
    );
    expect(portConfig.mode).toBe("external");
    expect(portConfig.wsUrl).toBe("ws://localhost:9123");

    const urlConfig = resolveBackendRuntimeConfig(
      baseInput({
        env: {
          CAFERIDE_BACKEND_WS_URL: "ws://127.0.0.1:19002/",
          CAFERIDE_BACKEND_PORT: "9123",
        },
      }),
    );
    expect(urlConfig.mode).toBe("external");
    expect(urlConfig.wsUrl).toBe("ws://127.0.0.1:19002");

    const invalid = resolveBackendRuntimeConfig(
      baseInput({
        env: {
          CAFERIDE_BACKEND_WS_URL: "http://127.0.0.1:19002",
          CAFERIDE_BACKEND_PORT: "not-a-port",
        },
      }),
    );
    expect(invalid.mode).toBe("external");
    expect(invalid.wsUrl).toBe("ws://localhost:9002");
    expect(invalid.warnings).toHaveLength(2);
  });

  it("validates runtime WebSocket URLs narrowly", () => {
    expect(normalizeBackendWsUrl("ws://127.0.0.1:9002/")).toBe("ws://127.0.0.1:9002");
    expect(normalizeBackendWsUrl("wss://localhost:9443")).toBe("wss://localhost:9443");
    // Default ports are canonicalized away by URL parsing.
    expect(normalizeBackendWsUrl("wss://localhost:443")).toBe("wss://localhost");
    expect(normalizeBackendWsUrl("http://localhost:9002")).toBeNull();
    expect(normalizeBackendWsUrl("ws://user:pass@localhost:9002")).toBeNull();
    expect(normalizeBackendWsUrl("ws://localhost:9002/path")).toBeNull();
    expect(normalizeBackendWsUrl("ws://localhost:9002?x=1")).toBeNull();
    expect(normalizeBackendWsUrl("ws://localhost:9002#frag")).toBeNull();
    expect(normalizeBackendWsUrl("")).toBeNull();
    expect(parseBackendPort("0")).toBeNull();
    expect(parseBackendPort("65536")).toBeNull();
    expect(parseBackendPort("9002")).toBe(9002);
    expect(parseBackendPort(" 12.5 ")).toBeNull();
  });

  it("opts into managing the dev build only with CAFERIDE_BACKEND_SPAWN=1", () => {
    const config = resolveBackendRuntimeConfig(
      baseInput({ env: { CAFERIDE_BACKEND_SPAWN: "1" } }),
    );
    expect(config.mode).toBe("managed");
    expect(config.wsUrl).toBeNull();
    expect(config.dynamicPort).toBe(true);
    expect(config.fixedPort).toBeNull();
    expect(config.binaryPath).toBe("/repo/build/bin/caferide-backend");
  });

  it("manages the bundled backend in packaged builds with a dynamic or pinned port", () => {
    const dynamic = resolveBackendRuntimeConfig(baseInput({ isPackaged: true }));
    expect(dynamic.mode).toBe("managed");
    expect(dynamic.dynamicPort).toBe(true);
    expect(dynamic.fixedPort).toBeNull();
    expect(dynamic.binaryPath).toBe(
      path.join(RESOURCES, "backend", "linux", "caferide-backend"),
    );
    expect(dynamic.libDir).toBe(path.join(RESOURCES, "lib"));

    const pinned = resolveBackendRuntimeConfig(
      baseInput({
        isPackaged: true,
        env: {
          CAFERIDE_BACKEND_PORT: "9210",
          CAFERIDE_BACKEND_ARGS: '--mock --device "Saris H3"',
          CAFERIDE_WORKOUTS_FILE: " /tmp/custom-workouts ",
          CAFERIDE_BACKEND_LOG_FILE: " /tmp/custom-backend.log ",
        },
      }),
    );
    expect(pinned.mode).toBe("managed");
    expect(pinned.dynamicPort).toBe(false);
    expect(pinned.fixedPort).toBe(9210);
    expect(pinned.args).toEqual(["--mock", "--device", "Saris H3"]);
    expect(pinned.workoutsFile).toBe("/tmp/custom-workouts");
    expect(pinned.logPath).toBe("/tmp/custom-backend.log");

    const overridden = resolveBackendRuntimeConfig(
      baseInput({
        isPackaged: true,
        env: { CAFERIDE_BACKEND_WS_URL: "ws://127.0.0.1:19002" },
      }),
    );
    expect(overridden.mode).toBe("external");
    expect(overridden.wsUrl).toBe("ws://127.0.0.1:19002");
  });

  it("parses quoted backend args and resolves the log override helper", () => {
    expect(parseBackendArgs("")).toEqual([]);
    expect(parseBackendArgs("--mock --scan 4")).toEqual(["--mock", "--scan", "4"]);
    expect(parseBackendArgs(`--device 'Saris H3' --hr "Polar H10"`)).toEqual([
      "--device",
      "Saris H3",
      "--hr",
      "Polar H10",
    ]);
    expect(
      resolveBackendLogPath({ CAFERIDE_BACKEND_LOG_FILE: "/tmp/x.log" }, USER_DATA),
    ).toBe("/tmp/x.log");
  });

  it("builds an explicit backend environment with HOME/workouts and optional library paths", () => {
    const config = resolveBackendRuntimeConfig(
      baseInput({
        isPackaged: true,
        env: { CAFERIDE_BACKEND_ARGS: "--mock" },
      }),
    );
    const baseEnv = {
      PATH: "/usr/bin",
      LD_LIBRARY_PATH: "/system/lib",
      SECRET_SHOULD_NOT_MATTER: "kept-out-of-renderer-only",
      UNSET: undefined,
    };

    const linuxEnv = buildBackendEnvironment({
      config,
      baseEnv,
      platform: "linux",
      libDirExists: true,
    });
    expect(linuxEnv.HOME).toBe(HOME);
    expect(linuxEnv.CAFERIDE_WORKOUTS_FILE).toBe(
      path.join(HOME, ".caferide", "workouts"),
    );
    expect(linuxEnv.LD_LIBRARY_PATH).toBe(
      `${path.join(RESOURCES, "lib")}${path.posix.delimiter}/system/lib`,
    );
    expect(linuxEnv.UNSET).toBeUndefined();

    const darwinEnv = buildBackendEnvironment({
      config,
      baseEnv: { DYLD_LIBRARY_PATH: "/old" },
      platform: "darwin",
      libDirExists: true,
    });
    expect(darwinEnv.DYLD_LIBRARY_PATH).toBe(
      `${path.join(RESOURCES, "lib")}:${"/old"}`,
    );

    const winEnv = buildBackendEnvironment({
      config,
      baseEnv: { Path: "C:\\Windows" },
      platform: "win32",
      libDirExists: true,
    });
    expect(winEnv.PATH).toBe(
      `${path.join(RESOURCES, "lib")};C:\\Windows`,
    );
    expect(winEnv.Path).toBeUndefined();

    const noLibs = buildBackendEnvironment({
      config,
      baseEnv: { LD_LIBRARY_PATH: "/system/lib" },
      platform: "linux",
      libDirExists: false,
    });
    expect(noLibs.LD_LIBRARY_PATH).toBe("/system/lib");
    expect(managedBackendWsUrl(12345)).toBe("ws://127.0.0.1:12345");
  });

  it("resolves the packaged macOS backend, resources/lib and DYLD_LIBRARY_PATH seam", () => {
    const macResources = "/Applications/CafeRide.app/Contents/Resources";
    const config = resolveBackendRuntimeConfig(
      baseInput({
        isPackaged: true,
        platform: "darwin",
        resourcesPath: macResources,
      }),
    );
    expect(config.mode).toBe("managed");
    expect(config.binaryPath).toBe(
      path.join(macResources, "backend", "darwin", "caferide-backend"),
    );
    expect(config.libDir).toBe(path.join(macResources, "lib"));

    const macEnv = buildBackendEnvironment({
      config,
      baseEnv: { DYLD_LIBRARY_PATH: "/old/lib" },
      platform: "darwin",
      libDirExists: true,
    });
    expect(macEnv.DYLD_LIBRARY_PATH).toBe(
      `${path.join(macResources, "lib")}:${"/old/lib"}`,
    );
    expect(
      classifyFatalBackendFailure({
        stderrTail: "dyld[123]: Library not loaded: @rpath/libsimpleble.1.dylib",
      }),
    ).toBe("library_missing");
  });
});

describe("backend port selection", () => {
  it("picks a free localhost port and detects a conflicting listener", async () => {
    const freePort = await pickFreePort();
    expect(freePort).toBeGreaterThan(0);
    expect(freePort).toBeLessThanOrEqual(65535);
    expect(await isPortAvailable(freePort)).toBe(true);

    const server = net.createServer();
    openServers.push(server);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    const busyPort =
      address && typeof address === "object" ? address.port : 0;
    expect(busyPort).toBeGreaterThan(0);
    expect(await isPortAvailable(busyPort)).toBe(false);
  });
});

describe("backend restart policy and failure classification", () => {
  it("backs off exponentially with a cap and gives up after max attempts", () => {
    const policy = new BackendRestartPolicy({
      baseDelayMs: 500,
      maxDelayMs: 1200,
      maxAttempts: 3,
      stableResetMs: 30_000,
    });
    expect(policy.attemptCount).toBe(0);
    expect(policy.noteExit(0)).toEqual({
      action: "restart",
      attempt: 1,
      delayMs: 500,
    });
    expect(policy.noteExit(0)).toEqual({
      action: "restart",
      attempt: 2,
      delayMs: 1000,
    });
    expect(policy.noteExit(0)).toEqual({
      action: "restart",
      attempt: 3,
      delayMs: 1200,
    });
    expect(policy.noteExit(0)).toEqual({
      action: "give_up",
      attempt: 4,
      delayMs: 0,
    });
  });

  it("resets the attempt counter after a stable ready period", () => {
    const policy = new BackendRestartPolicy({
      baseDelayMs: 500,
      maxDelayMs: 5000,
      maxAttempts: 3,
      stableResetMs: 30_000,
    });
    expect(policy.noteExit(0).attempt).toBe(1);
    policy.markReady(1_000);
    // Crashed after 5s: not stable, continues attempt 2.
    expect(policy.noteExit(6_000)).toEqual({
      action: "restart",
      attempt: 2,
      delayMs: 1000,
    });
    policy.markReady(10_000);
    // Ran 30s+ before crashing: reset to attempt 1.
    expect(policy.noteExit(40_000)).toEqual({
      action: "restart",
      attempt: 1,
      delayMs: 500,
    });
    policy.reset();
    expect(policy.attemptCount).toBe(0);
    expect(policy.noteExit(50_000).attempt).toBe(1);
  });

  it("classifies fatal missing binary/library failures without retrying", () => {
    expect(classifyFatalBackendFailure({ spawnErrorCode: "ENOENT" })).toBe(
      "binary_missing",
    );
    expect(classifyFatalBackendFailure({ spawnErrorCode: "EACCES" })).toBe(
      "binary_not_executable",
    );
    expect(classifyFatalBackendFailure({ exitCode: 127 })).toBe("library_missing");
    expect(
      classifyFatalBackendFailure({
        stderrTail: "error while loading shared libraries: libsimpleble.so.0",
      }),
    ).toBe("library_missing");
    expect(
      classifyFatalBackendFailure({
        stderrTail: "dyld: Library not loaded: @rpath/libsimpleble.dylib",
      }),
    ).toBe("library_missing");
    expect(
      classifyFatalBackendFailure({ exitCode: 1, stderrTail: "segfault" }),
    ).toBeNull();
  });
});

describe("backend status contract guard", () => {
  it("accepts valid snapshots and rejects malformed ones", () => {
    const state = defaultBackendState({
      status: "ready",
      managed: true,
      wsUrl: "ws://127.0.0.1:53210",
      restartAttempt: 2,
    });
    expect(asBackendState(state)).toEqual(state);
    expect(asBackendState({ ...state, status: "bogus" })).toBeNull();
    expect(asBackendState({ ...state, error: "nope" })).toBeNull();
    expect(asBackendState({ ...state, restartAttempt: -1 })).toBeNull();
    expect(asBackendState({ ...state, managed: "yes" })).toBeNull();
    expect(asBackendState(null)).toBeNull();
    expect(isBackendStatus("error")).toBe(true);
    expect(isBackendStatus("bad")).toBe(false);
    expect(isBackendErrorCode("crashed_repeatedly")).toBe(true);
    expect(isBackendErrorCode("stack_trace")).toBe(false);
  });
});
