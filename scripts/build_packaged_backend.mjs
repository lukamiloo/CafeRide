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
// On macOS every non-Apple dynamic dependency of the backend (SimpleBLE-family
// dylibs and e.g. Homebrew OpenSSL's libcrypto) is copied into staging/lib and
// rewritten to load through @loader_path/@rpath, so a clean Mac needs no build
// machine prefix. The Electron backend manager also prepends resources/lib to
// DYLD_LIBRARY_PATH as a fallback.
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  isAppleSystemDylib,
  isSimplebleLibraryName,
  parseOtoolId,
  parseOtoolLDependencies,
  parseOtoolRpaths,
  resolveMachODependency,
} from "./packaged_backend_deps.mjs";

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
  if (options.capture && options.echo !== false) {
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
  const ldd = run("ldd", [builtBinary], {
    capture: true,
    allowMissing: true,
    allowFailure: true,
    echo: false,
  });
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
      if (!isSimplebleLibraryName(soname)) continue;
      fs.copyFileSync(resolved, path.join(stagedLibDir, soname));
      stagedLibs.push(soname);
    }
  } else {
    process.stderr.write("warning: ldd not available; skipped SimpleBLE runtime library inspection\n");
  }
} else if (platform === "darwin") {
  stageMacDependencies();
}

function runOtool(args) {
  const result = run("otool", args, {
    capture: true,
    allowMissing: true,
    allowFailure: true,
    echo: false,
  });
  if (!result || result.status !== 0) return null;
  return result.stdout ?? "";
}

function runMacTool(command, args, options = {}) {
  run(command, args, {
    capture: true,
    allowMissing: options.allowMissing ?? false,
    allowFailure: options.allowFailure ?? false,
    echo: false,
  });
}

function stageMacDependencies() {
  const rpathDeps = "@loader_path/../../lib";
  const searchDirs = [];
  const addSearchDir = (dir) => {
    if (dir && fs.existsSync(dir) && !searchDirs.includes(dir)) searchDirs.push(dir);
  };
  if (simpleblePrefix.length > 0) {
    const prefix = path.resolve(simpleblePrefix);
    addSearchDir(path.join(prefix, "lib"));
    addSearchDir(path.join(prefix, "lib64"));
  }
  const opensslRoot = (process.env.OPENSSL_ROOT_DIR ?? "").trim();
  if (opensslRoot.length > 0) {
    addSearchDir(path.join(opensslRoot, "lib"));
    addSearchDir(path.join(opensslRoot, "lib64"));
  }
  for (const dir of [
    "/opt/homebrew/lib",
    "/opt/homebrew/opt/openssl@3/lib",
    "/usr/local/lib",
    "/usr/local/opt/openssl@3/lib",
  ]) {
    addSearchDir(dir);
  }

  const records = new Map();
  const bundledByBase = new Map();
  const queue = [];
  const otoolLCache = new Map();
  const otoolDCache = new Map();

  const depsOf = (file) => {
    if (!otoolLCache.has(file)) {
      const output = runOtool(["-L", file]);
      if (output === null) fail(`otool -L failed for ${file}`);
      otoolLCache.set(file, parseOtoolLDependencies(output));
    }
    return otoolLCache.get(file);
  };
  const idOf = (file) => {
    if (!otoolDCache.has(file)) {
      const output = runOtool(["-D", file]);
      otoolDCache.set(file, output === null ? null : parseOtoolId(output));
    }
    return otoolDCache.get(file);
  };
  const rpathsOf = (file) => {
    const output = runOtool(["-l", file]);
    if (output === null) fail(`otool -l failed for ${file}`);
    return parseOtoolRpaths(output);
  };

  const scan = (sourceFile, isRoot) => {
    if (records.has(sourceFile)) return records.get(sourceFile);
    const record = {
      sourceFile,
      base: path.basename(sourceFile),
      isRoot,
      id: idOf(sourceFile),
      depMap: new Map(),
    };
    records.set(sourceFile, record);
    for (const dep of depsOf(sourceFile)) {
      if (!isRoot && record.id !== null && dep === record.id) continue;
      if (isAppleSystemDylib(dep)) continue;
      const resolved = resolveMachODependency(dep, {
        referencingFile: sourceFile,
        executablePath: builtBinary,
        rpaths: rpathsOf(sourceFile),
        searchDirs,
        exists: (candidate) => fs.existsSync(candidate),
      });
      if (!resolved) {
        fail(
          `macOS backend dependency could not be resolved: ${dep} ` +
            `(required by ${sourceFile}). Install SimpleBLE/OpenSSL or set ` +
            "SIMPLEBLE_PREFIX/OPENSSL_ROOT_DIR so the build machine can find it.",
        );
      }
      if (isAppleSystemDylib(resolved)) continue;
      const base = path.basename(resolved);
      const existing = bundledByBase.get(base);
      if (existing && existing.sourceFile !== resolved) {
        fail(
          `macOS runtime library name collision for ${base}: ` +
            `${existing.sourceFile} and ${resolved}`,
        );
      }
      if (!existing) {
        const recordForLib = scan(resolved, false);
        bundledByBase.set(base, recordForLib);
        queue.push(recordForLib);
      }
      record.depMap.set(dep, base);
    }
    return record;
  };

  const rootRecord = scan(builtBinary, true);

  const stripSignature = (file) => {
    runMacTool("codesign", ["--remove-signature", file], {
      allowMissing: true,
      allowFailure: true,
    });
  };
  const ensureRpath = (file, rpath) => {
    if (rpathsOf(file).includes(rpath)) return;
    runMacTool("install_name_tool", ["-add_rpath", rpath, file]);
  };
  const rewriteDependencies = (file, depMap, prefix) => {
    for (const [oldDep, base] of depMap) {
      const nextDep = `${prefix}${base}`;
      if (oldDep !== nextDep) {
        runMacTool("install_name_tool", ["-change", oldDep, nextDep, file]);
      }
    }
  };

  stripSignature(stagedBinary);
  ensureRpath(stagedBinary, rpathDeps);
  rewriteDependencies(stagedBinary, rootRecord.depMap, "@loader_path/../../lib/");

  for (const record of queue) {
    const stagedFile = path.join(stagedLibDir, record.base);
    fs.copyFileSync(record.sourceFile, stagedFile);
    fs.chmodSync(stagedFile, 0o755);
    stripSignature(stagedFile);
    const desiredId = `@rpath/${record.base}`;
    if (record.id !== desiredId) {
      runMacTool("install_name_tool", ["-id", desiredId, stagedFile]);
    }
    rewriteDependencies(stagedFile, record.depMap, "@loader_path/");
    stagedLibs.push(record.base);
  }

  // Verify the rewritten graph: every non-Apple dependency must live in
  // staging/lib under a relative @loader_path reference.
  const verifyStaged = (file, isRoot) => {
    const deps = depsOf(file);
    const id = isRoot ? null : idOf(file);
    for (const dep of deps) {
      if (!isRoot && id !== null && dep === id) continue;
      if (isAppleSystemDylib(dep)) continue;
      if (!dep.startsWith("@loader_path/")) {
        fail(
          `macOS backend has a non-relocatable dependency after staging: ${dep} (${file})`,
        );
      }
      const located = resolveMachODependency(dep, {
        referencingFile: file,
        executablePath: stagedBinary,
        exists: (candidate) => fs.existsSync(candidate),
      });
      if (!located) {
        fail(`staged macOS dependency is missing: ${dep} (required by ${file})`);
      }
    }
  };
  verifyStaged(stagedBinary, true);
  for (const base of stagedLibs) {
    verifyStaged(path.join(stagedLibDir, base), false);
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
