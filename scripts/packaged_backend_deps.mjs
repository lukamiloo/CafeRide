// Pure helpers for inspecting packaged backend dependencies produced by
// `otool -L` / `otool -l` / `otool -D` on macOS and by `dumpbin /DEPENDENTS` /
// `llvm-objdump -p` / `objdump -p` on Windows. Kept separate from the build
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

// ---- Windows PE dependency helpers ----------------------------------------

// Parse imported DLL names directly from a PE32/PE32+ image (import and delay
// import tables). Parsing the executable keeps Windows staging independent of
// dumpbin/objdump being installed or on PATH.
export function parsePeImportDllNames(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ensure = (offset, length) => {
    if (offset < 0 || length < 0 || offset + length > bytes.length) {
      throw new Error("truncated PE image");
    }
  };
  const u16 = (offset) => {
    ensure(offset, 2);
    return view.getUint16(offset, true);
  };
  const u32 = (offset) => {
    ensure(offset, 4);
    return view.getUint32(offset, true);
  };
  if (bytes.length < 0x40 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
    throw new Error("not a PE file (missing MZ header)");
  }
  const peOffset = u32(0x3c);
  if (peOffset + 24 > bytes.length || u32(peOffset) !== 0x00004550) {
    throw new Error("not a PE file (missing PE signature)");
  }
  const coffOffset = peOffset + 4;
  const sectionCount = u16(coffOffset + 2);
  const optionalSize = u16(coffOffset + 16);
  const optionalOffset = peOffset + 24;
  const magic = u16(optionalOffset);
  if (magic !== 0x10b && magic !== 0x20b) {
    throw new Error(`unsupported PE optional header magic 0x${magic.toString(16)}`);
  }
  const pe32Plus = magic === 0x20b;
  const imageBase = pe32Plus
    ? Number(view.getBigUint64(optionalOffset + 24, true))
    : u32(optionalOffset + 28);
  const dataDirectoryCount = u32(optionalOffset + (pe32Plus ? 108 : 92));
  const dataDirectoryOffset = optionalOffset + (pe32Plus ? 112 : 96);
  const sectionTableOffset = optionalOffset + optionalSize;
  const sections = [];
  for (let index = 0; index < sectionCount; index += 1) {
    const offset = sectionTableOffset + index * 40;
    if (offset + 40 > bytes.length) break;
    sections.push({
      virtualSize: u32(offset + 8),
      virtualAddress: u32(offset + 12),
      rawSize: u32(offset + 16),
      rawPointer: u32(offset + 20),
    });
  }
  const rvaToOffset = (rva, minSize = 1) => {
    if (!rva) return null;
    for (const section of sections) {
      const span = Math.max(section.virtualSize, section.rawSize);
      if (rva >= section.virtualAddress && rva < section.virtualAddress + span) {
        const offset = section.rawPointer + (rva - section.virtualAddress);
        ensure(offset, minSize);
        return offset;
      }
    }
    return null;
  };
  const readCStringAtRva = (rva) => {
    const offset = rvaToOffset(rva, 1);
    if (offset === null) return null;
    let end = offset;
    const limit = Math.min(bytes.length, offset + 512);
    while (end < limit && bytes[end] !== 0) end += 1;
    if (end === offset || end >= limit) return null;
    let value = "";
    for (let index = offset; index < end; index += 1) {
      value += String.fromCharCode(bytes[index]);
    }
    return value;
  };

  const names = [];
  const seen = new Set();
  const addName = (name) => {
    if (!name) return;
    const key = name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    names.push(name);
  };

  const directoryRva = (index) => {
    if (dataDirectoryCount <= index) return 0;
    const offset = dataDirectoryOffset + index * 8;
    if (offset + 8 > bytes.length) return 0;
    return u32(offset);
  };

  const importRva = directoryRva(1);
  if (importRva) {
    for (let index = 0; index < 1024; index += 1) {
      const rva = importRva + index * 20;
      const offset = rvaToOffset(rva, 20);
      if (offset === null) break;
      const originalFirstThunk = u32(offset);
      const firstThunk = u32(offset + 16);
      const nameRva = u32(offset + 12);
      if (!originalFirstThunk && !firstThunk && !nameRva) break;
      if (nameRva) addName(readCStringAtRva(nameRva));
    }
  }

  const delayImportRva = directoryRva(13);
  if (delayImportRva) {
    for (let index = 0; index < 1024; index += 1) {
      const rva = delayImportRva + index * 32;
      const offset = rvaToOffset(rva, 32);
      if (offset === null) break;
      const attributes = u32(offset);
      const nameField = u32(offset + 4);
      const moduleHandle = u32(offset + 8);
      const importAddressTable = u32(offset + 12);
      if (!nameField && !moduleHandle && !importAddressTable) break;
      let nameRva = nameField;
      if ((attributes & 1) === 0) {
        if (nameField >= imageBase) nameRva = nameField - imageBase;
      }
      if (nameRva) addName(readCStringAtRva(nameRva));
    }
  }

  return names;
}

// Parse `dumpbin /DEPENDENTS` (regular and delay-load dependency sections).
export function parseDumpbinDependents(output) {
  const deps = [];
  const seen = new Set();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s+([A-Za-z0-9._+-]+\.dll)\s*$/i.exec(line);
    if (!match) continue;
    const name = match[1];
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deps.push(name);
  }
  return deps;
}

// Parse `llvm-objdump -p` / GNU `objdump -p` PE import tables.
export function parseObjdumpPeImports(output) {
  const deps = [];
  const seen = new Set();
  for (const line of output.split(/\r?\n/)) {
    const match = /^\s*DLL Name:\s*([^\s]+\.dll)\s*$/i.exec(line);
    if (!match) continue;
    const name = match[1];
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deps.push(name);
  }
  return deps;
}

// Windows OS DLLs that every supported Windows install provides. API-set and
// extension DLLs are shipped by Windows too and never need bundling.
const WINDOWS_SYSTEM_DLLS = new Set([
  "advapi32.dll",
  "bcrypt.dll",
  "bcryptprimitives.dll",
  "cfgmgr32.dll",
  "combase.dll",
  "comctl32.dll",
  "comdlg32.dll",
  "credui.dll",
  "crypt32.dll",
  "cryptsp.dll",
  "dbghelp.dll",
  "dnsapi.dll",
  "dwmapi.dll",
  "gdi32.dll",
  "imagehlp.dll",
  "imm32.dll",
  "iphlpapi.dll",
  "kernel32.dll",
  "kernelbase.dll",
  "mpr.dll",
  "msvcrt.dll",
  "mswsock.dll",
  "ncrypt.dll",
  "netapi32.dll",
  "ntdll.dll",
  "ole32.dll",
  "oleacc.dll",
  "oleaut32.dll",
  "powrprof.dll",
  "propsys.dll",
  "psapi.dll",
  "rpcrt4.dll",
  "secur32.dll",
  "setupapi.dll",
  "shell32.dll",
  "shlwapi.dll",
  "sspicli.dll",
  "ucrtbase.dll",
  "urlmon.dll",
  "user32.dll",
  "userenv.dll",
  "uxtheme.dll",
  "version.dll",
  "wintrust.dll",
  "winhttp.dll",
  "wininet.dll",
  "winmm.dll",
  "wldap32.dll",
  "ws2_32.dll",
  "wsock32.dll",
]);

export function isWindowsSystemDll(name) {
  const base = path.win32.basename(String(name)).toLowerCase();
  if (/^(api-ms-win-|ext-ms-win-)/.test(base)) return true;
  return WINDOWS_SYSTEM_DLLS.has(base);
}

// MSVC C/C++ runtime redistributable DLLs. They are not part of a clean
// Windows install, so stage them when found (e.g. from VCToolsRedistDir) and
// expect them next to the packaged app when built with the dynamic CRT.
export function isWindowsMsvcRuntimeDll(name) {
  const base = path.win32.basename(String(name)).toLowerCase();
  return /^(vcruntime140(_[0-9]+)?|msvcp140(_[0-9]+)?|concrt140|vccorlib140)\.dll$/.test(
    base,
  );
}

export function resolveWindowsDllDependency(dllName, options) {
  if (!dllName) return null;
  const base = path.win32.basename(String(dllName));
  if (!base) return null;
  const dirs = [];
  if (options.referencingFile) {
    dirs.push(path.win32.dirname(options.referencingFile));
  }
  for (const dir of options.searchDirs ?? []) {
    if (dir) dirs.push(dir);
  }
  const seen = new Set();
  for (const dir of dirs) {
    const normalizedDir = path.win32.normalize(dir);
    const key = normalizedDir.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const candidate = path.win32.normalize(path.win32.join(normalizedDir, base));
    if (options.exists(candidate)) return candidate;
  }
  return null;
}

// Build the Windows DLL search path for staging: SimpleBLE/OpenSSL bin/lib
// install prefixes, the MSVC redistributable directories, the inherited PATH
// and explicit extra directories. Order is preserved and duplicates are
// removed case-insensitively.
export function buildWindowsDllSearchDirs(options = {}) {
  const dirs = [];
  const add = (dir) => {
    if (typeof dir !== "string") return;
    const trimmed = dir.trim().replace(/^"(.*)"$/, "$1");
    if (!trimmed) return;
    const normalized = path.win32.normalize(trimmed);
    const key = normalized.toLowerCase();
    if (dirs.some((existing) => existing.toLowerCase() === key)) return;
    dirs.push(normalized);
  };
  const addPrefix = (prefix) => {
    if (typeof prefix !== "string" || prefix.trim().length === 0) return;
    const root = path.win32.normalize(prefix.trim());
    add(path.win32.join(root, "bin"));
    add(path.win32.join(root, "lib"));
    add(path.win32.join(root, "lib64"));
  };
  addPrefix(options.simpleblePrefix);
  addPrefix(options.opensslRoot);
  for (const dir of options.vcRedistDirs ?? []) add(dir);
  for (const dir of String(options.pathEnv ?? "").split(";")) add(dir);
  for (const dir of options.extraDirs ?? []) add(dir);
  return dirs;
}
