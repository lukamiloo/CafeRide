#!/usr/bin/env node
// CafeRide packaged app smoke test (Linux).
//
// Launches the packaged Electron app with fully isolated temp data (HOME,
// XDG dirs, TMPDIR, --user-data-dir, CAFERIDE_DB_FILE, CAFERIDE_WORKOUTS_FILE,
// backend log and mock backend), drives it through the Chrome DevTools
// Protocol, and verifies:
//   - the bundled backend spawns on a dynamic loopback port and stays managed
//   - the packaged renderer + preload bridges load and reach the ready UI state
//   - renderer consoles are clean and reduced-motion is honored
//   - local ride history records, shows in History, and survives an app restart
//   - the pop-out HUD window loads, replays snapshotted state, and receives live
//     preferences/incline/ride-state updates, then hides cleanly
//   - closing the window quits Electron and the backend with no orphan processes
//
// Usage:
//   node scripts/package_smoke.mjs [--skip-build] [--app <executable>]
//
// Without --skip-build the script first runs `npm run package:dir`. Headless
// Linux runs need DISPLAY/WAYLAND_DISPLAY or an installed `Xvfb` binary (the
// script starts a private Xvfb automatically when no display is available).
// Exit code 0 = all checks passed, 1 = at least one failed/launch error.

import { spawn, spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_APP = path.join(
  root,
  "clients",
  "desktop",
  "release",
  "linux-unpacked",
  "caferide",
);
const MAX_LOG_CAPTURE = 32_768;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const usage = `Usage: node scripts/package_smoke.mjs [options]

Options:
  --skip-build     Reuse the existing unpacked build instead of running package:dir
  --app <path>     Packaged executable to launch (default: linux-unpacked/caferide)
  --help           Show this help

Environment:
  DISPLAY / WAYLAND_DISPLAY  Existing display; otherwise Xvfb is started when installed.
`;

function parseArgs(argv) {
  const options = { skipBuild: false, app: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--skip-build") {
      options.skipBuild = true;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--app") {
      const value = argv[i + 1];
      if (!value) throw new Error("--app requires a path");
      options.app = value;
      i += 1;
    } else if (arg.startsWith("--app=")) {
      options.app = arg.slice("--app=".length);
      if (!options.app) throw new Error("--app requires a path");
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  return options;
}

function findExecutable(name) {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      // Keep looking.
    }
  }
  return null;
}

function appendTail(current, chunk) {
  const text = current + (typeof chunk === "string" ? chunk : chunk.toString("utf8"));
  return text.length > MAX_LOG_CAPTURE ? text.slice(-MAX_LOG_CAPTURE) : text;
}

function freeTcpPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : 0;
      server.close((error) => {
        if (error) reject(error);
        else if (port > 0) resolve(port);
        else reject(new Error("no free loopback port assigned"));
      });
    });
  });
}

async function waitForValue(fn, timeoutMs, label, intervalMs = 125) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await delay(intervalMs);
  }
  const suffix = lastError ? `: ${lastError.message}` : "";
  throw new Error(`timed out waiting for ${label}${suffix}`);
}

// ---- process discovery / isolated environment cleanup ---------------------

function readProcSnapshot() {
  let entries;
  try {
    entries = fs.readdirSync("/proc");
  } catch {
    return [];
  }
  const procs = [];
  for (const entry of entries) {
    if (!/^[0-9]+$/.test(entry)) continue;
    const pid = Number(entry);
    if (pid === process.pid) continue;
    let cmdline = "";
    try {
      const raw = fs.readFileSync(`/proc/${pid}/cmdline`);
      cmdline = raw.toString("utf8").split("\0").filter(Boolean).join(" ");
    } catch {
      continue;
    }
    let ppid = 0;
    try {
      const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
      const afterComm = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      ppid = Number(afterComm[1]) || 0;
    } catch {
      // Parent info is best-effort.
    }
    let env = null;
    try {
      const raw = fs.readFileSync(`/proc/${pid}/environ`);
      env = new Map();
      for (const pair of raw.toString("utf8").split("\0")) {
        const eq = pair.indexOf("=");
        if (eq > 0) env.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
    } catch {
      env = null;
    }
    procs.push({ pid, ppid, cmdline, env });
  }
  return procs;
}

function processDescendsFrom(procs, pid, ancestors) {
  const byPid = new Map(procs.map((proc) => [proc.pid, proc]));
  const seen = new Set();
  let current = byPid.get(pid);
  while (current && current.ppid > 1 && !seen.has(current.pid)) {
    seen.add(current.pid);
    if (ancestors.has(current.ppid)) return true;
    current = byPid.get(current.ppid);
  }
  return false;
}

function listIsolatedProcesses(iso, rootPids = []) {
  const procs = readProcSnapshot();
  const roots = new Set(rootPids.filter((pid) => Number.isInteger(pid) && pid > 1));
  return procs.filter((proc) => {
    if (proc.cmdline.includes("package_smoke.mjs")) return false;
    const env = proc.env;
    const envIsolated =
      !!env &&
      env.get("HOME") === iso.homeDir &&
      env.get("CAFERIDE_WORKOUTS_FILE") === iso.workoutsFile;
    const cmdIsolated = proc.cmdline.includes(`--user-data-dir=${iso.userDataDir}`);
    const isDescendant = roots.size > 0 && processDescendsFrom(procs, proc.pid, roots);
    return envIsolated || cmdIsolated || isDescendant;
  });
}

function findBackendProcesses(iso) {
  return listIsolatedProcesses(iso).filter((proc) =>
    proc.cmdline.includes("caferide-backend"),
  );
}

function processAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// ---- Electron launch / Xvfb ------------------------------------------------

async function ensureDisplay(env) {
  if (env.DISPLAY || env.WAYLAND_DISPLAY) return { child: null, env };
  const xvfb = findExecutable("Xvfb");
  if (!xvfb) {
    throw new Error(
      "no DISPLAY/WAYLAND_DISPLAY is set and Xvfb was not found; " +
        "run under a desktop session or install xvfb (e.g. sudo apt-get install -y xvfb)",
    );
  }
  let displayNumber = -1;
  for (let n = 90; n < 130; n += 1) {
    if (!fs.existsSync(`/tmp/.X11-unix/X${n}`) && !fs.existsSync(`/tmp/.X${n}-lock`)) {
      displayNumber = n;
      break;
    }
  }
  if (displayNumber < 0) throw new Error("could not find a free Xvfb display number");
  try {
    fs.mkdirSync("/tmp/.X11-unix", { recursive: true, mode: 0o1777 });
  } catch {
    // Xvfb may still create the socket directory itself.
  }
  const display = `:${displayNumber}`;
  const child = spawn(
    xvfb,
    [display, "-screen", "0", "1440x900x24", "-nolisten", "tcp"],
    { stdio: "ignore" },
  );
  let spawnError = null;
  child.once("error", (error) => {
    spawnError = error;
  });
  try {
    await waitForValue(() => {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null) throw new Error(`Xvfb exited with code ${child.exitCode}`);
      return fs.existsSync(`/tmp/.X11-unix/X${displayNumber}`);
    }, 5000, `Xvfb display ${display}`);
  } catch (error) {
    try {
      child.kill("SIGKILL");
    } catch {
      // Already exited.
    }
    throw error;
  }
  return { child, env: { ...env, DISPLAY: display } };
}

function buildChildEnvironment(iso, baseDisplayEnv) {
  const env = {};
  for (const [key, value] of Object.entries(baseDisplayEnv)) {
    if (typeof value !== "string") continue;
    // Strip inherited CafeRide/Electron overrides so the packaged app runs with
    // its bundled config and isolated paths only.
    if (key.startsWith("CAFERIDE_")) continue;
    if (key === "WITH_SUPABASE" || key === "ELECTRON_RUN_AS_NODE") continue;
    env[key] = value;
  }
  env.HOME = iso.homeDir;
  env.XDG_CONFIG_HOME = path.join(iso.homeDir, ".config");
  env.XDG_CACHE_HOME = path.join(iso.homeDir, ".cache");
  env.XDG_DATA_HOME = path.join(iso.homeDir, ".local", "share");
  env.XDG_STATE_HOME = path.join(iso.homeDir, ".local", "state");
  env.TMPDIR = iso.tmpDir;
  env.CAFERIDE_DB_FILE = iso.dbFile;
  env.CAFERIDE_WORKOUTS_FILE = iso.workoutsFile;
  env.CAFERIDE_BACKEND_LOG_FILE = iso.backendLogFile;
  env.CAFERIDE_BACKEND_ARGS = "--mock";
  return env;
}

async function launchElectron(appPath, iso, displayEnv) {
  const remotePort = await freeTcpPort();
  const env = buildChildEnvironment(iso, displayEnv);
  const args = [
    "--no-sandbox", // unpacked chrome-sandbox has no setuid bit for ad-hoc test runs
    "--disable-gpu",
    "--disable-dev-shm-usage",
    `--user-data-dir=${iso.userDataDir}`,
    `--remote-debugging-port=${remotePort}`,
    "--remote-debugging-address=127.0.0.1",
  ];
  const child = spawn(appPath, args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  const session = {
    child,
    remotePort,
    stdout: "",
    stderr: "",
    exited: null,
  };
  child.stdout?.on("data", (chunk) => {
    session.stdout = appendTail(session.stdout, chunk);
  });
  child.stderr?.on("data", (chunk) => {
    session.stderr = appendTail(session.stderr, chunk);
  });
  child.on("exit", (code, signal) => {
    session.exited = { code, signal };
  });
  const spawned = await new Promise((resolve, reject) => {
    child.once("spawn", () => resolve(true));
    child.once("error", (error) => reject(error));
  }).catch((error) => {
    throw new Error(`failed to launch ${appPath}: ${error.message}`);
  });
  void spawned;
  return session;
}

async function fetchCdpTargets(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(1500),
  });
  if (!response.ok) throw new Error(`CDP list returned HTTP ${response.status}`);
  const list = await response.json();
  return Array.isArray(list) ? list : [];
}

async function waitForCdpTarget(session, predicate, timeoutMs, label) {
  return waitForValue(async () => {
    if (session.exited) {
      throw new Error(
        `app exited early (code=${session.exited.code}, signal=${session.exited.signal})`,
      );
    }
    const targets = await fetchCdpTargets(session.remotePort);
    return targets.find(predicate) ?? null;
  }, timeoutMs, label, 150);
}

// ---- minimal CDP client ----------------------------------------------------

class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.consoleErrors = [];
    this.closed = false;
  }

  async connect() {
    await new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      let opened = false;
      ws.onopen = () => {
        opened = true;
        resolve();
      };
      ws.onerror = (event) => {
        if (!opened) reject(new Error(`CDP WebSocket error: ${event?.message ?? "unknown"}`));
      };
      ws.onclose = () => {
        this.closed = true;
        for (const { reject: rejectPending, timer } of this.pending.values()) {
          clearTimeout(timer);
          rejectPending(new Error("CDP connection closed"));
        }
        this.pending.clear();
        this.emit("__closed__", {});
      };
      ws.onmessage = (event) => {
        let message;
        try {
          const text =
            typeof event.data === "string"
              ? event.data
              : new TextDecoder().decode(event.data);
          message = JSON.parse(text);
        } catch {
          return;
        }
        if (message.id !== undefined) {
          const pending = this.pending.get(message.id);
          if (!pending) return;
          this.pending.delete(message.id);
          clearTimeout(pending.timer);
          if (message.error) {
            pending.reject(
              new Error(`CDP ${pending.method}: ${message.error.message ?? "error"}`),
            );
          } else {
            pending.resolve(message.result ?? {});
          }
          return;
        }
        if (message.method) {
          if (message.method === "Runtime.consoleAPICalled") {
            const params = message.params ?? {};
            if (params.type === "error" || params.type === "assert") {
              const text = (params.args ?? [])
                .map((arg) => {
                  if (arg.value !== undefined) {
                    return typeof arg.value === "string"
                      ? arg.value
                      : JSON.stringify(arg.value);
                  }
                  return arg.description ?? arg.type ?? "";
                })
                .join(" ");
              this.consoleErrors.push(`console.${params.type}: ${text}`);
            }
          } else if (message.method === "Runtime.exceptionThrown") {
            const details = message.params?.exceptionDetails ?? {};
            const text =
              details.exception?.description ?? details.text ?? "uncaught exception";
            this.consoleErrors.push(`exception: ${text}`);
          } else if (message.method === "Log.entryAdded") {
            const entry = message.params?.entry ?? {};
            if (entry.level === "error" && entry.source !== "network") {
              this.consoleErrors.push(`log.${entry.source ?? "unknown"}: ${entry.text ?? ""}`);
            }
          }
          this.emit(message.method, message.params ?? {});
        }
      };
    });
  }

  async initCollectors() {
    await this.send("Runtime.enable");
    await this.send("Log.enable");
    await this.send("Page.enable");
  }

  send(method, params = {}, timeoutMs = 15000) {
    if (this.closed || !this.ws) {
      return Promise.reject(new Error(`CDP connection closed before ${method}`));
    }
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout for ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  on(method, callback) {
    let set = this.listeners.get(method);
    if (!set) {
      set = new Set();
      this.listeners.set(method, set);
    }
    set.add(callback);
    return () => set.delete(callback);
  }

  emit(method, params) {
    const set = this.listeners.get(method);
    if (!set) return;
    for (const callback of [...set]) {
      try {
        callback(params);
      } catch {
        // Listener failures must not break CDP message dispatch.
      }
    }
  }

  waitForEvent(method, timeoutMs) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        off();
        reject(new Error(`timed out waiting for CDP event ${method}`));
      }, timeoutMs);
      const off = this.on(method, (params) => {
        clearTimeout(timer);
        off();
        resolve(params);
      });
    });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.ws?.close();
    } catch {
      // Best effort.
    }
  }
}

async function evaluate(client, expression, timeoutMs = 15000) {
  const result = await client.send(
    "Runtime.evaluate",
    {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    },
    timeoutMs,
  );
  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    const description =
      details.exception?.description ?? details.text ?? "unknown evaluation error";
    throw new Error(`renderer evaluation failed: ${description}`);
  }
  return result.result?.value;
}

async function reloadPage(client, readyExpression, label, timeoutMs = 15000) {
  // Set a marker on the old document so we never mistake it for the newly
  // navigated page before the reload actually commits.
  try {
    await evaluate(client, `window.__caferideSmokeReloadMarker = true; true`);
  } catch {
    // Marker is best-effort if the page is already navigating.
  }
  const loaded = client.waitForEvent("Page.loadEventFired", timeoutMs).catch(() => null);
  try {
    await client.send("Page.reload", { ignoreCache: true });
  } catch (error) {
    // Navigation can drop the response when the renderer swaps documents.
    if (!/closed|destroyed|context/i.test(error.message)) throw error;
  }
  await loaded;
  await waitForValue(
    async () =>
      (await evaluate(
        client,
        `window.__caferideSmokeReloadMarker !== true && (${readyExpression})`,
      )) === true,
    timeoutMs,
    label,
  );
}

function isZeroTransitionDuration(value) {
  if (typeof value !== "string" || value.trim() === "") return false;
  return value
    .split(",")
    .map((part) => part.trim())
    .every((part) => parseFloat(part) === 0);
}

// ---- smoke checks ----------------------------------------------------------

const checks = [];
function check(name, ok, detail = "") {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? "  PASS" : "  FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

function makeActivity(id) {
  return {
    id,
    startedAt: "2026-12-27T10:00:00.000Z",
    endedAt: "2026-12-27T10:30:00.000Z",
    durationS: 1800,
    distanceM: 12500,
    elevationGainM: 420,
    avgPowerW: 185,
    maxPowerW: 410,
    avgHrBpm: 142,
    maxHrBpm: 177,
    avgCadenceRpm: 88,
    maxCadenceRpm: 112,
    avgSpeedMps: 6.94,
    maxSpeedMps: 9.1,
    calories: 480,
    tssLoad: 54,
    workoutId: null,
    workoutName: null,
    routeId: "city-trail",
    routeName: "London Trail",
    summary: { kind: "free-ride", completed: true, source: "packaged-smoke" },
  };
}

const HUD_PREFS = JSON.stringify({
  hudSize: "compact",
  hudCadeCam: true,
  hudNextSet: true,
  hudMetrics: true,
  hudGradientMap: true,
  units: "metric",
});
const HUD_RIDE_STATE = JSON.stringify({
  status: "riding",
  trailName: "London Trail",
  distanceM: 1234,
  totalDistanceM: 5000,
  climbM: 42,
  elapsedS: 125,
  postcards: 1,
});

async function bootSession({ label, appPath, iso, displayEnv, sessions }) {
  const session = await launchElectron(appPath, iso, displayEnv);
  sessions.push(session);

  const target = await waitForCdpTarget(
    session,
    (candidate) =>
      candidate.type === "page" && /\/index\.html(?:$|[?#])/.test(candidate.url),
    30000,
    `${label} dashboard CDP target`,
  );
  const client = new CdpClient(target.webSocketDebuggerUrl);
  await client.connect();
  await client.initCollectors();
  await reloadPage(
    client,
    `document.readyState === "complete" && typeof window.caferide === "object" && !!document.querySelector("#home-status")`,
    `${label} dashboard loaded`,
    20000,
  );

  const backendState = await waitForValue(async () => {
    const state = await evaluate(client, `window.caferide.backend.getState()`);
    return state && state.status === "ready" ? state : null;
  }, 20000, `${label} managed backend ready`);

  const homeStatus = await waitForValue(async () => {
    const text = await evaluate(
      client,
      `document.querySelector("#home-status")?.textContent?.trim() ?? ""`,
    );
    return /^Ready · 5 sensors$/.test(text) ? text : null;
  }, 25000, `${label} dashboard Ready · 5 sensors`);

  return { session, client, backendState, homeStatus };
}

async function runSmoke({ appPath, iso, displayEnv, sessions, clients }) {
  const backendBinarySuffix = path.join(
    "resources",
    "backend",
    "linux",
    "caferide-backend",
  );
  const activityId = crypto.randomUUID();
  const activity = makeActivity(activityId);

  // ---- first launch --------------------------------------------------------
  const first = await bootSession({
    label: "first launch",
    appPath,
    iso,
    displayEnv,
    sessions,
  });
  clients.push(first.client);
  const { client } = first;
  const backendUrl = first.backendState.wsUrl;
  let backendPort = 0;
  try {
    backendPort = Number(new URL(backendUrl).port);
  } catch {
    backendPort = 0;
  }

  check(
    "packaged renderer loaded from resources/renderer/dist/index.html",
    await evaluate(
      client,
      `location.protocol === "file:" && location.href.includes("/resources/renderer/dist/index.html") && document.querySelectorAll(".home-card[data-screen]").length >= 5`,
    ),
  );
  check(
    "managed bundled backend reaches ready on a dynamic loopback port",
    first.backendState.managed === true &&
      first.backendState.error === null &&
      /^ws:\/\/127\.0\.0\.1:[0-9]+$/.test(backendUrl) &&
      backendPort >= 1024 &&
      backendPort <= 65535 &&
      backendPort !== 9002,
    JSON.stringify(first.backendState),
  );
  check(
    "dashboard WebSocket reaches ready UI over the bundled backend",
    first.homeStatus === "Ready · 5 sensors",
    first.homeStatus,
  );

  const backendLog = await waitForValue(async () => {
    if (!fs.existsSync(iso.backendLogFile)) return null;
    const text = fs.readFileSync(iso.backendLogFile, "utf8");
    return text.includes(`backend ready at ${backendUrl}`) ? text : null;
  }, 5000, "backend log readiness line");
  check(
    "backend log records bundled spawn with mock args on the dynamic port",
    backendLog.includes(`${backendPort} --mock`) &&
      backendLog.includes("sensor source: mock") &&
      backendLog.includes(`backend ready at ${backendUrl}`),
  );
  check(
    "backend log has no lifecycle failures",
    !/backend failure|did not become ready|exited unexpectedly/.test(backendLog),
  );

  const backendProcs = findBackendProcesses(iso);
  check(
    "bundled backend process is running from packaged resources",
    backendProcs.length === 1 &&
      backendProcs[0].cmdline.includes(backendBinarySuffix) &&
      backendProcs[0].cmdline.includes(`${backendPort} --mock`),
    backendProcs.map((proc) => `${proc.pid}: ${proc.cmdline}`).join(" | "),
  );

  check(
    "dashboard shows no backend error banner",
    await evaluate(
      client,
      `(() => {
        const el = document.querySelector(".backend-status");
        return !el || el.hidden === true || el.dataset.tone !== "error";
      })()`,
    ),
  );

  // ---- reduced motion (dashboard) -----------------------------------------
  await client.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  const reducedDashboard = await evaluate(
    client,
    `(() => {
      const card = document.querySelector(".home-card");
      const style = card ? getComputedStyle(card) : null;
      return {
        matches: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        transitionDuration: style ? style.transitionDuration : null,
        animationName: style ? style.animationName : null,
      };
    })()`,
  );
  check(
    "dashboard honors prefers-reduced-motion",
    reducedDashboard?.matches === true &&
      isZeroTransitionDuration(reducedDashboard.transitionDuration) &&
      reducedDashboard.animationName === "none",
    JSON.stringify(reducedDashboard),
  );
  await client.send("Emulation.setEmulatedMedia", { features: [] });

  // ---- local history record + UI ------------------------------------------
  const recordResult = await evaluate(
    client,
    `(async () => {
      const payload = ${JSON.stringify(activity)};
      const recorded = await window.caferide.activities.record(payload);
      const listed = await window.caferide.activities.list({ limit: 20, offset: 0 });
      const stats = await window.caferide.activities.stats();
      return { recorded, listed, stats };
    })()`,
  );
  const recorded = recordResult?.recorded;
  const listed = recordResult?.listed;
  const stats = recordResult?.stats;
  const listedIds = Array.isArray(listed?.activities)
    ? listed.activities.map((item) => item?.id)
    : [];
  check(
    "local ride history IPC records the activity",
    recorded?.ok === true &&
      recorded?.created === true &&
      recorded?.activity?.id === activityId &&
      recorded?.activity?.distanceM === 12500 &&
      recorded?.activity?.avgPowerW === 185,
    JSON.stringify(recorded),
  );
  check(
    "local ride history list/stats include the recorded activity",
    listed?.ok === true &&
      listedIds.includes(activityId) &&
      listed?.total >= 1 &&
      stats?.ok === true &&
      stats?.stats?.activityCount >= 1 &&
      stats?.stats?.totalDistanceM >= 12500,
    `total=${listed?.total} items=${listedIds.length} stats=${JSON.stringify(stats?.stats)}`,
  );
  check(
    "history SQLite database is created in the isolated temp path",
    fs.existsSync(iso.dbFile) && fs.statSync(iso.dbFile).size > 0 && iso.dbFile.startsWith(iso.tempRoot),
    iso.dbFile,
  );

  await evaluate(
    client,
    `(() => {
      const card = document.querySelector('.home-card[data-screen="bike-locker"]');
      if (!card) return false;
      card.click();
      return true;
    })()`,
  );
  const historyTitle = await waitForValue(async () => {
    return evaluate(
      client,
      `(() => {
        const screen = document.querySelector("#screen-bike-locker");
        if (!screen || screen.hidden) return null;
        const titles = Array.from(screen.querySelectorAll(".ride-title")).map(
          (el) => (el.textContent || "").trim(),
        );
        return titles.includes("London Trail") ? "London Trail" : null;
      })()`,
    );
  }, 10000, "History UI to show recorded ride");
  check("History UI displays the recorded ride", historyTitle === "London Trail");

  // ---- pop-out HUD ---------------------------------------------------------
  await evaluate(
    client,
    `(() => {
      window.caferide.setHudIncline(4.2, "city-trail");
      window.caferide.setHudRideState(${JSON.stringify(HUD_RIDE_STATE)});
      window.caferide.showHud(${JSON.stringify(HUD_PREFS)});
      return true;
    })()`,
  );
  const hudTarget = await waitForCdpTarget(
    first.session,
    (candidate) => candidate.type === "page" && /\/hud\.html(?:$|[?#])/.test(candidate.url),
    15000,
    "pop-out HUD CDP target",
  );
  const hudClient = new CdpClient(hudTarget.webSocketDebuggerUrl);
  await hudClient.connect();
  clients.push(hudClient);
  await hudClient.initCollectors();

  const readHudState = () =>
    evaluate(
      hudClient,
      `(() => {
        const hud = document.querySelector("#hud");
        if (!hud) return null;
        const gradient = document.querySelector("#hud-gradient");
        return {
          href: location.href,
          size: hud.dataset.size,
          status: document.querySelector("#erg-status")?.textContent?.trim() ?? "",
          elapsed: document.querySelector("#elapsed")?.textContent?.trim() ?? "",
          incline: document.querySelector("#v-incline")?.textContent?.trim() ?? "",
          gradientHidden: gradient ? gradient.hidden : true,
          gradientTitle: document.querySelector("#hud-gradient-title")?.textContent?.trim() ?? "",
        };
      })()`,
    );
  const hudSnapshot = await waitForValue(async () => {
    const state = await readHudState();
    return state &&
      state.size === "compact" &&
      state.status === "free ride · London Trail" &&
      state.incline === "+4.2" &&
      state.elapsed === "2:05" &&
      state.gradientHidden === false &&
      state.gradientTitle === "London Trail"
      ? state
      : null;
  }, 10000, "HUD snapshot replay");
  check(
    "pop-out HUD loads packaged hud.html and replays cached state",
    hudSnapshot.href.startsWith("file:") &&
      hudSnapshot.href.includes("/resources/renderer/dist/hud.html"),
    JSON.stringify(hudSnapshot),
  );
  const hudBackend = await evaluate(hudClient, `window.caferideHud.backend.getState()`);
  check(
    "pop-out HUD backend bridge reports the same ready dynamic backend",
    hudBackend?.status === "ready" && hudBackend?.wsUrl === backendUrl,
    JSON.stringify(hudBackend),
  );

  // Reload the HUD page after attaching collectors so its startup console is
  // captured, then push fresh live IPC updates from the dashboard.
  await reloadPage(
    hudClient,
    `document.readyState === "complete" && typeof window.caferideHud === "object" && !!document.querySelector("#hud")`,
    "HUD reload",
  );
  const livePrefs = JSON.stringify({ ...JSON.parse(HUD_PREFS), hudSize: "large" });
  const liveRideState = JSON.stringify({
    status: "riding",
    trailName: "Pinewood Pump",
    distanceM: 2100,
    totalDistanceM: 5000,
    climbM: 55,
    elapsedS: 185,
    postcards: 2,
  });
  await evaluate(
    client,
    `(() => {
      window.caferide.syncHudPreferences(${JSON.stringify(livePrefs)});
      window.caferide.setHudIncline(6.5, "pinewood-pump");
      window.caferide.setHudRideState(${JSON.stringify(liveRideState)});
      return true;
    })()`,
  );
  // After a CDP reload the HUD's rAF-driven canvas loop may be throttled by the
  // non-focused test window, so verify live IPC updates through the DOM fields
  // updated synchronously by the IPC callbacks (size, progress line, gradient
  // map title). Incline display itself is covered by the initial replay check.
  const hudLive = await waitForValue(async () => {
    const state = await readHudState();
    return state &&
      state.size === "large" &&
      state.status === "free ride · Pinewood Pump" &&
      state.elapsed === "3:05" &&
      state.gradientHidden === false &&
      state.gradientTitle === "Pinewood Pump"
      ? state
      : null;
  }, 10000, "HUD live state updates");
  check(
    "pop-out HUD receives live IPC preferences/incline/ride state",
    hudLive.size === "large" &&
      hudLive.status === "free ride · Pinewood Pump" &&
      hudLive.gradientTitle === "Pinewood Pump",
    JSON.stringify(hudLive),
  );

  await hudClient.send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-reduced-motion", value: "reduce" }],
  });
  const reducedHud = await evaluate(
    hudClient,
    `(() => {
      const el = document.querySelector("#hud .hw-pause-btn") || document.querySelector("#hud *");
      const style = el ? getComputedStyle(el) : null;
      return {
        matches: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        transitionDuration: style ? style.transitionDuration : null,
        animationName: style ? style.animationName : null,
      };
    })()`,
  );
  check(
    "HUD honors prefers-reduced-motion",
    reducedHud?.matches === true &&
      isZeroTransitionDuration(reducedHud.transitionDuration) &&
      reducedHud.animationName === "none",
    JSON.stringify(reducedHud),
  );

  await evaluate(
    client,
    `(() => {
      window.caferide.hideHud();
      window.caferide.setHudRideState(null);
      window.caferide.setHudIncline(null, null);
      return true;
    })()`,
  );
  const hudClosed = await waitForValue(async () => {
    const targets = await fetchCdpTargets(first.session.remotePort);
    return !targets.some(
      (candidate) => candidate.type === "page" && /\/hud\.html(?:$|[?#])/.test(candidate.url),
    );
  }, 5000, "HUD window to close").catch(() => false);
  check("pop-out HUD hides cleanly (window destroyed)", hudClosed === true);
  hudClient.close();

  check(
    "HUD renderer console has no errors",
    hudClient.consoleErrors.length === 0,
    hudClient.consoleErrors.join(" | "),
  );
  check(
    "dashboard renderer console has no errors (first launch)",
    client.consoleErrors.length === 0,
    client.consoleErrors.join(" | "),
  );

  // ---- clean quit 1 --------------------------------------------------------
  await closeAppWindow(client);
  const firstExit = await waitForProcessExit(first.session, 15000);
  check(
    "closing the dashboard window quits Electron cleanly",
    firstExit !== null && (firstExit.code === 0 || firstExit.code === null),
    firstExit ? JSON.stringify(firstExit) : "timed out",
  );
  const orphanPids1 = await drainIsolatedProcesses(iso, [first.session.child.pid]);
  check(
    "first quit leaves no orphan backend/Electron processes",
    orphanPids1.length === 0,
    orphanPids1.map((proc) => `${proc.pid}: ${proc.cmdline}`).join(" | "),
  );
  const logAfterFirst = fs.existsSync(iso.backendLogFile)
    ? fs.readFileSync(iso.backendLogFile, "utf8")
    : "";
  check(
    "backend log records clean stop on quit",
    logAfterFirst.includes("stopping backend"),
  );
  first.client.close();

  // ---- restart: history persistence ---------------------------------------
  const second = await bootSession({
    label: "restart",
    appPath,
    iso,
    displayEnv,
    sessions,
  });
  clients.push(second.client);
  const secondClient = second.client;

  check(
    "restart spawns a fresh managed bundled backend and reaches ready UI",
    second.backendState.managed === true &&
      second.backendState.error === null &&
      /^ws:\/\/127\.0\.0\.1:[0-9]+$/.test(second.backendState.wsUrl) &&
      second.homeStatus === "Ready · 5 sensors" &&
      findBackendProcesses(iso).length === 1,
    `${JSON.stringify(second.backendState)} / ${second.homeStatus}`,
  );

  const persisted = await evaluate(
    secondClient,
    `(async () => {
      const listed = await window.caferide.activities.list({ limit: 20, offset: 0 });
      const got = await window.caferide.activities.get(${JSON.stringify(activityId)});
      const stats = await window.caferide.activities.stats();
      return { listed, got, stats };
    })()`,
  );
  const persistedIds = Array.isArray(persisted?.listed?.activities)
    ? persisted.listed.activities.map((item) => item?.id)
    : [];
  check(
    "local ride history persists across packaged app restart",
    persisted?.listed?.ok === true &&
      persistedIds.includes(activityId) &&
      persisted?.got?.ok === true &&
      persisted?.got?.activity?.id === activityId &&
      persisted?.got?.activity?.distanceM === 12500 &&
      persisted?.got?.activity?.routeName === "London Trail" &&
      persisted?.stats?.ok === true &&
      persisted?.stats?.stats?.activityCount >= 1 &&
      persisted?.stats?.stats?.totalDistanceM >= 12500,
    `listed=${persistedIds.length} got=${JSON.stringify(persisted?.got?.ok)} stats=${JSON.stringify(persisted?.stats?.stats)}`,
  );

  await evaluate(
    secondClient,
    `(() => {
      const card = document.querySelector('.home-card[data-screen="bike-locker"]');
      if (!card) return false;
      card.click();
      return true;
    })()`,
  );
  const persistedTitle = await waitForValue(async () => {
    return evaluate(
      secondClient,
      `(() => {
        const screen = document.querySelector("#screen-bike-locker");
        if (!screen || screen.hidden) return null;
        const titles = Array.from(screen.querySelectorAll(".ride-title")).map(
          (el) => (el.textContent || "").trim(),
        );
        return titles.includes("London Trail") ? "London Trail" : null;
      })()`,
    );
  }, 10000, "History UI after restart to show persisted ride");
  check("History UI still displays the ride after restart", persistedTitle === "London Trail");
  check(
    "restart dashboard renderer console has no errors",
    secondClient.consoleErrors.length === 0,
    secondClient.consoleErrors.join(" | "),
  );

  // ---- clean quit 2 --------------------------------------------------------
  await closeAppWindow(secondClient);
  const secondExit = await waitForProcessExit(second.session, 15000);
  check(
    "second quit exits Electron cleanly",
    secondExit !== null && (secondExit.code === 0 || secondExit.code === null),
    secondExit ? JSON.stringify(secondExit) : "timed out",
  );
  const orphanPids2 = await drainIsolatedProcesses(iso, [second.session.child.pid]);
  check(
    "final quit leaves no orphan backend/Electron processes",
    orphanPids2.length === 0,
    orphanPids2.map((proc) => `${proc.pid}: ${proc.cmdline}`).join(" | "),
  );
  const finalLog = fs.existsSync(iso.backendLogFile)
    ? fs.readFileSync(iso.backendLogFile, "utf8")
    : "";
  check(
    "backend log shows two clean managed lifecycles",
    countOccurrences(finalLog, "backend ready at ") >= 2 &&
      countOccurrences(finalLog, "stopping backend") >= 2 &&
      !/backend failure|crashed repeatedly/.test(finalLog),
    `ready=${countOccurrences(finalLog, "backend ready at ")} stop=${countOccurrences(finalLog, "stopping backend")}`,
  );
  secondClient.close();
}

function countOccurrences(text, needle) {
  let count = 0;
  let index = 0;
  while ((index = text.indexOf(needle, index)) !== -1) {
    count += 1;
    index += needle.length;
  }
  return count;
}

async function closeAppWindow(client) {
  try {
    await evaluate(
      client,
      `(() => {
        window.caferide.windowControls.close();
        return true;
      })()`,
      5000,
    );
  } catch {
    // The page may be torn down before the CDP response is delivered.
  }
}

function waitForProcessExit(session, timeoutMs) {
  if (session.exited) return Promise.resolve(session.exited);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs);
    session.child.once("exit", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal });
    });
  });
}

async function drainIsolatedProcesses(iso, rootPids, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const remaining = listIsolatedProcesses(iso, rootPids);
    if (remaining.length === 0) return [];
    await delay(150);
  }
  return listIsolatedProcesses(iso, rootPids);
}

async function cleanupAll(state) {
  const { iso, sessions, clients, xvfbChild } = state;
  for (const client of clients) {
    try {
      client.close();
    } catch {
      // Best effort.
    }
  }
  const rootPids = sessions
    .filter((session) => !session.exited && session.child.exitCode === null)
    .map((session) => session.child.pid)
    .filter((pid) => Number.isInteger(pid));
  // Graceful window-close path for any still-running launched app.
  for (const session of sessions) {
    if (session.child.exitCode === null && !session.exited) {
      try {
        session.child.kill("SIGTERM");
      } catch {
        // Best effort.
      }
    }
  }
  if (iso && rootPids.length > 0) {
    await waitForValue(
      () => listIsolatedProcesses(iso, rootPids).length === 0,
      1500,
      "isolated processes to exit",
      100,
    ).catch(() => null);
  }
  // Escalate to process-group / per-process SIGKILL for leftovers.
  if (iso) {
    const remaining = listIsolatedProcesses(iso, rootPids);
    for (const proc of remaining) {
      try {
        process.kill(proc.pid, "SIGKILL");
      } catch {
        // Already exited.
      }
    }
  }
  for (const pid of rootPids) {
    if (!processAlive(pid)) continue;
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Already exited.
      }
    }
  }
  if (xvfbChild && xvfbChild.exitCode === null) {
    try {
      xvfbChild.kill("SIGTERM");
    } catch {
      // Best effort.
    }
    await delay(300);
    if (xvfbChild.exitCode === null) {
      try {
        xvfbChild.kill("SIGKILL");
      } catch {
        // Best effort.
      }
    }
  }
  if (iso?.tempRoot) {
    try {
      fs.rmSync(iso.tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch (error) {
      console.error(`warning: could not remove temp dir ${iso.tempRoot}: ${error.message}`);
    }
  }
}

function printDiagnostics({ sessions, iso }) {
  for (const [index, session] of sessions.entries()) {
    if (session.stderr) {
      console.error(`--- electron stderr (launch ${index + 1}) ---\n${session.stderr.slice(-4000)}`);
    }
    if (session.stdout) {
      console.error(`--- electron stdout (launch ${index + 1}) ---\n${session.stdout.slice(-2000)}`);
    }
  }
  if (iso?.backendLogFile && fs.existsSync(iso.backendLogFile)) {
    try {
      const log = fs.readFileSync(iso.backendLogFile, "utf8");
      console.error(`--- backend log (${iso.backendLogFile}) ---\n${log.slice(-6000)}`);
    } catch {
      // Ignore diagnostic read failures.
    }
  }
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`error: ${error.message}\n\n${usage}`);
    return 1;
  }
  if (options.help) {
    process.stdout.write(usage);
    return 0;
  }
  if (process.platform !== "linux") {
    console.error("error: scripts/package_smoke.mjs currently supports Linux only");
    return 1;
  }

  const appPath = path.resolve(options.app ?? DEFAULT_APP);
  if (!options.skipBuild) {
    console.log("==> Building unpacked packaged app (npm run package:dir)");
    const build = spawnSync("npm", ["run", "package:dir"], {
      cwd: root,
      stdio: "inherit",
      env: process.env,
    });
    if (build.error) {
      console.error(`error: failed to run package:dir: ${build.error.message}`);
      return 1;
    }
    if (build.status !== 0) {
      console.error(`error: package:dir exited with code ${build.status}`);
      return 1;
    }
  }

  try {
    fs.accessSync(appPath, fs.constants.X_OK);
  } catch {
    console.error(
      `error: packaged app executable not found/executable: ${appPath}\n` +
        "Run npm run package:dir first (or omit --skip-build to build it).",
    );
    return 1;
  }

  const state = { iso: null, sessions: [], clients: [], xvfbChild: null };
  let cleaningUp = false;
  let exitCode = 1;
  const runCleanup = async () => {
    if (cleaningUp) return;
    cleaningUp = true;
    try {
      await cleanupAll(state);
    } catch (error) {
      console.error(
        `warning: cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  };
  const onSignal = (signal) => {
    console.error(`\nreceived ${signal}; cleaning up packaged smoke test`);
    void runCleanup().finally(() => process.exit(1));
  };
  process.once("SIGINT", () => onSignal("SIGINT"));
  process.once("SIGTERM", () => onSignal("SIGTERM"));

  try {
    console.log(`==> Launching packaged app with isolated data: ${appPath}`);
    const display = await ensureDisplay(process.env);
    state.xvfbChild = display.child;
    if (display.env.DISPLAY !== process.env.DISPLAY) {
      console.log(`    using private ${display.env.DISPLAY} (Xvfb)`);
    }

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "caferide-pkg-smoke-"));
    const homeDir = path.join(tempRoot, "home");
    const userDataDir = path.join(tempRoot, "user-data");
    const tmpDir = path.join(tempRoot, "tmp");
    for (const dir of [homeDir, userDataDir, tmpDir]) fs.mkdirSync(dir, { recursive: true });
    if (path.resolve(homeDir) === path.resolve(os.homedir())) {
      throw new Error("refusing to run with the real home directory as temp HOME");
    }
    const iso = {
      tempRoot,
      homeDir,
      userDataDir,
      tmpDir,
      dbFile: path.join(tempRoot, "caferide.db"),
      workoutsFile: path.join(tempRoot, "workouts"),
      backendLogFile: path.join(userDataDir, "logs", "backend.log"),
    };
    state.iso = iso;

    await runSmoke({
      appPath,
      iso,
      displayEnv: display.env,
      sessions: state.sessions,
      clients: state.clients,
    });

    const failed = checks.filter((entry) => !entry.ok);
    console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
    if (failed.length > 0) {
      console.error("\nFailed checks:");
      for (const entry of failed) {
        console.error(`  - ${entry.name}${entry.detail ? ` (${entry.detail})` : ""}`);
      }
      printDiagnostics(state);
      exitCode = 1;
    } else {
      exitCode = 0;
    }
  } catch (error) {
    console.error(`\npackaged smoke error: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
    printDiagnostics(state);
    exitCode = 1;
  } finally {
    await runCleanup();
  }
  return exitCode;
}

process.exitCode = await main();
