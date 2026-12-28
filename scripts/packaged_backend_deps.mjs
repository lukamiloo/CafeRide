// Pure helpers for inspecting packaged backend dependencies produced by
// `otool -L` / `otool -l` / `otool -D` on macOS. Kept separate from the build
// script so the parsing/resolution rules are unit-testable on any host.
import * as path from "node:path";

export function parseOtoolLDependencies(output) {
  const deps = [];
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const marker = " (compatibility version ";
    const index = trimmed.indexOf(marker);
    if (index <= 0) continue;
    deps.push(trimmed.slice(0, index));
  }
  return deps;
}

export function parseOtoolRpaths(output) {
  const rpaths = [];
  let afterLcRpath = false;
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "cmd LC_RPATH") {
      afterLcRpath = true;
      continue;
    }
    if (!afterLcRpath) continue;
    if (trimmed.startsWith("cmd ")) {
      afterLcRpath = false;
      continue;
    }
    const match = /^path (.+) \(offset \d+\)$/.exec(trimmed);
    if (match) {
      rpaths.push(match[1]);
      afterLcRpath = false;
    }
  }
  return rpaths;
}

export function parseOtoolId(output) {
  for (const line of output.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.endsWith(":")) continue;
    return trimmed;
  }
  return null;
}

export function isAppleSystemDylib(installName) {
  return (
    installName.startsWith("/usr/lib/") ||
    installName.startsWith("/System/Library/") ||
    installName.startsWith("/System/iOSSupport/") ||
    installName.startsWith("/Library/Apple/")
  );
}

export function isSimplebleLibraryName(name) {
  return /^lib(simpleble|simplebluez|simpledbus)/i.test(path.posix.basename(name));
}

function expandMachOPath(value, loaderDir, executableDir) {
  if (value === "@loader_path") return loaderDir;
  if (value.startsWith("@loader_path/")) {
    return path.posix.join(loaderDir, value.slice("@loader_path/".length));
  }
  if (value === "@executable_path") return executableDir;
  if (value.startsWith("@executable_path/")) {
    return path.posix.join(executableDir, value.slice("@executable_path/".length));
  }
  if (value.startsWith("@")) return null;
  return path.posix.isAbsolute(value)
    ? value
    : path.posix.join(loaderDir, value);
}

export function resolveMachODependency(installName, options) {
  const loaderDir = path.posix.dirname(options.referencingFile);
  const executableDir = path.posix.dirname(options.executablePath);
  const pick = (candidate) => {
    if (!candidate) return null;
    const normalized = path.posix.normalize(candidate);
    return options.exists(normalized) ? normalized : null;
  };

  if (installName.startsWith("@loader_path/") || installName === "@loader_path") {
    return pick(expandMachOPath(installName, loaderDir, executableDir));
  }
  if (
    installName.startsWith("@executable_path/") ||
    installName === "@executable_path"
  ) {
    return pick(expandMachOPath(installName, loaderDir, executableDir));
  }
  if (installName.startsWith("@rpath/")) {
    const suffix = installName.slice("@rpath/".length);
    const roots = [
      ...(options.rpaths ?? []).map((entry) =>
        expandMachOPath(entry, loaderDir, executableDir),
      ),
      ...(options.searchDirs ?? []),
    ];
    for (const root of roots) {
      if (!root) continue;
      const resolved = pick(path.posix.join(root, suffix));
      if (resolved) return resolved;
    }
    return null;
  }
  if (path.posix.isAbsolute(installName)) {
    return pick(installName);
  }
  return null;
}
