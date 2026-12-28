#!/usr/bin/env node
// Build caferide-backend in a packaging Release tree and stage it for
// electron-builder under clients/desktop/staging:
//
//   staging/backend/<process.platform>/caferide-backend[.exe] -> resources/backend/...
//   staging/lib/                                              -> resources/lib
//
// SimpleBLE is optional at build time (matching the normal CMake build):
//   - installed/pinned SimpleBLE is detected through CMake and linked when found
//   - absent SimpleBLE falls back to mock-only with a clear warning
//   - CAFERIDE_REQUIRE_SIMPLEBLE=1 turns the fallback into a hard failure
//   - SIMPLEBLE_PREFIX=<prefix> points CMake at a local/bootstrap install
//
// RPATHs are relative to the packaged layout:
//   Linux:   $ORIGIN/../../lib
//   macOS:   @loader_path/../../lib
//   Windows: DLLs are loaded from resources/lib via PATH (set by Electron main).
//
// Runtime libraries are staged only when they are genuinely needed: a static
// libsimpleble.a has no shared SimpleBLE runtime libraries to bundle.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const platform = process.platform;
const binaryName = platform === "win32" ? "caferide-backend.exe" : "caferide-backend";
const buildDir = process.env.CAFERIDE_PACKAGED_BACKEND_BUILD_DIR
  ? path.resolve(process.env.CAFERIDE_PACKAGED_BACKEND_BUILD_DIR)
  : path.join(root, "build", "packaged-backend");
const stagingRoot = path.join(root, "clients", "desktop", "staging");
const stagedBackendDir = path.join(stagingRoot, "backend", platform);
const stagedBinary = path.join(stagedBackendDir, binaryName);
const stagedLibDir = path.join(stagingRoot, "lib");

function fail(message) {
  process.stderr.write(`error: ${message}\n`);
  process.exit(1);
}

function isTruthy(value) {
  return ["1", "true", "yes", "on"].includes((value ?? "").trim().toLowerCase());
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? root,
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  if (result.error) {
    if (options.allowMissing) return null;
    fail(`failed to run ${command}: ${result.error.message}`);
  }
  if (options.capture) {
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
  }
  if (result.status !== 0 && !options.allowFailure) {
    fail(`${command} ${args.join(" ")} exited with code ${result.status ?? "unknown"}`);
  }
  return result;
}

function firstExisting(paths) {
  return paths.find((candidate) => fs.existsSync(candidate)) ?? null;
}

const requireSimpleble = isTruthy(process.env.CAFERIDE_REQUIRE_SIMPLEBLE);
const disableSimpleble = isTruthy(process.env.CAFERIDE_DISABLE_SIMPLEBLE);
const simpleblePrefix = (process.env.SIMPLEBLE_PREFIX ?? "").trim();
const jobs = process.env.CAFERIDE_BUILD_JOBS || String(Math.max(1, os.cpus().length));

process.stdout.write("==> Configuring packaged backend (Release)\n");
const configureArgs = [
  "-S",
  root,
  "-B",
  buildDir,
  "-DCMAKE_BUILD_TYPE=Release",
];
if (platform === "linux") {
  configureArgs.push("-DCMAKE_BUILD_RPATH=$ORIGIN/../../lib");
} else if (platform === "darwin") {
  configureArgs.push("-DCMAKE_BUILD_RPATH=@loader_path/../../lib");
}
if (disableSimpleble) {
  configureArgs.push("-DCMAKE_DISABLE_FIND_PACKAGE_simpleble=TRUE");
} else if (simpleblePrefix.length > 0) {
  const prefixPath = path.resolve(simpleblePrefix);
  if (!fs.existsSync(prefixPath)) {
    fail(`SIMPLEBLE_PREFIX does not exist: ${prefixPath}`);
  }
  configureArgs.push(`-DCMAKE_PREFIX_PATH=${prefixPath}`);
}

const configure = run("cmake", configureArgs, { capture: true });
const configureOutput = `${configure.stdout ?? ""}\n${configure.stderr ?? ""}`;
const simplebleFound = configureOutput.includes("SimpleBLE found: real BLE source enabled");

if (!simplebleFound) {
  if (requireSimpleble) {
    fail(
      "SimpleBLE was not found by CMake and CAFERIDE_REQUIRE_SIMPLEBLE is set. " +
        "Install SimpleBLE 1.4.0 (e.g. ./scripts/bootstrap_simpleble.sh) and pass " +
        "SIMPLEBLE_PREFIX, or unset CAFERIDE_REQUIRE_SIMPLEBLE for a mock-only package.",
    );
  }
  process.stderr.write(
    "warning: SimpleBLE was not found; packaging a mock-only backend (real BLE disabled). " +
      "Install SimpleBLE 1.4.0 or set SIMPLEBLE_PREFIX for real BLE.\n",
  );
} else {
  process.stdout.write("==> SimpleBLE found; packaged backend enables real BLE\n");
}

process.stdout.write("==> Building caferide-backend\n");
run("cmake", [
  "--build",
  buildDir,
  "--config",
  "Release",
  "--target",
  "caferide-backend",
  "--parallel",
  jobs,
]);

const builtBinary = firstExisting([
  path.join(buildDir, "bin", binaryName),
  path.join(buildDir, "bin", "Release", binaryName),
  path.join(buildDir, "Release", "bin", binaryName),
  path.join(buildDir, "server", "bin", binaryName),
]);
if (!builtBinary) {
  fail(`built backend binary not found under ${buildDir}`);
}

const help = run(builtBinary, ["--help"], { capture: true });
const helpText = `${help.stdout ?? ""}\n${help.stderr ?? ""}`;
const bleLine = helpText.split("\n").find((line) => line.includes("BLE support:"));
if (!bleLine) {
  fail("built backend --help did not report its BLE support");
}
const reportsSimpleble = /BLE support:\s*SimpleBLE\b/.test(bleLine);
if (reportsSimpleble !== simplebleFound) {
  fail(
    `built backend BLE support mismatch: CMake simpleble_FOUND=${simplebleFound}, ` +
      `binary reports '${bleLine.trim()}'`,
  );
}

// Stage fresh so deleted libs never linger between packages.
fs.rmSync(stagingRoot, { recursive: true, force: true });
fs.mkdirSync(stagedBackendDir, { recursive: true });
fs.mkdirSync(stagedLibDir, { recursive: true });
fs.copyFileSync(builtBinary, stagedBinary);
if (platform !== "win32") fs.chmodSync(stagedBinary, 0o755);

// Copy only shared SimpleBLE-family libraries that the built binary actually
// resolves. A static libsimpleble.a needs nothing here.
const stagedLibs = [];
if (platform === "linux") {
  const ldd = run("ldd", [builtBinary], { capture: true, allowMissing: true, allowFailure: true });
  if (ldd && ldd.status === 0) {
    const output = `${ldd.stdout ?? ""}\n${ldd.stderr ?? ""}`;
    if (output.includes("=> not found")) {
      fail(
        `built backend has unresolved shared libraries:\n${output}`,
      );
    }
    for (const line of output.split("\n")) {
      const match = /^\s*(\S+)\s+=>\s+(\/\S+)/.exec(line);
      if (!match) continue;
      const [, soname, resolved] = match;
      if (!/^lib(simpleble|simplebluez|simpledbus)/i.test(soname)) continue;
      fs.copyFileSync(resolved, path.join(stagedLibDir, soname));
      stagedLibs.push(soname);
    }
  } else {
    process.stderr.write("warning: ldd not available; skipped SimpleBLE runtime library inspection\n");
  }
} else if (platform === "darwin") {
  const otool = run("otool", ["-L", builtBinary], {
    capture: true,
    allowMissing: true,
    allowFailure: true,
  });
  if (otool && otool.status === 0) {
    for (const line of (otool.stdout ?? "").split("\n")) {
      const match = /^\s*(\S+)\s+\(/.exec(line);
      if (!match) continue;
      const resolved = match[1];
      const base = path.basename(resolved);
      if (!/^lib(simpleble|simplebluez|simpledbus)/i.test(base)) continue;
      if (!path.isAbsolute(resolved) || !fs.existsSync(resolved)) continue;
      fs.copyFileSync(resolved, path.join(stagedLibDir, base));
      stagedLibs.push(base);
    }
  }
}

process.stdout.write("==> Packaged backend staged\n");
process.stdout.write(`    binary: ${path.relative(root, stagedBinary)}\n`);
process.stdout.write(`    BLE support: ${reportsSimpleble ? "SimpleBLE (real BLE enabled)" : "mock-only (SimpleBLE not found)"}\n`);
if (stagedLibs.length > 0) {
  process.stdout.write(`    runtime libs: ${stagedLibs.join(", ")}\n`);
} else if (simplebleFound) {
  process.stdout.write(
    "    runtime libs: none (SimpleBLE is statically linked; no shared SimpleBLE libraries required)\n",
  );
} else {
  process.stdout.write("    runtime libs: none (mock-only build)\n");
}
