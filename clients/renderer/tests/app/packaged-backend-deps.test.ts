import { describe, expect, it } from "vitest";
import {
  buildWindowsDllSearchDirs,
  isAppleSystemDylib,
  isSimplebleLibraryName,
  isWindowsMsvcRuntimeDll,
  isWindowsSystemDll,
  parseDumpbinDependents,
  parseObjdumpPeImports,
  parseOtoolId,
  parseOtoolLDependencies,
  parseOtoolRpaths,
  parsePeImportDllNames,
  resolveMachODependency,
  resolveWindowsDllDependency,
} from "../../../../scripts/packaged_backend_deps.mjs";

describe("otool output parsing", () => {
  it("parses dependencies from otool -L output", () => {
    const output = [
      "/build/caferide-backend:",
      "\t/usr/lib/libSystem.B.dylib (compatibility version 1.0.0, current version 1351.0.0)",
      "\t@rpath/libsimpleble.1.dylib (compatibility version 1.4.0, current version 1.4.0)",
      "\t/opt/homebrew/opt/openssl@3/lib/libcrypto.3.dylib (compatibility version 3.0.0, current version 3.4.0)",
      "",
    ].join("\n");
    expect(parseOtoolLDependencies(output)).toEqual([
      "/usr/lib/libSystem.B.dylib",
      "@rpath/libsimpleble.1.dylib",
      "/opt/homebrew/opt/openssl@3/lib/libcrypto.3.dylib",
    ]);
  });

  it("parses LC_RPATH entries from otool -l output", () => {
    const output = [
      "Load command 9",
      "          cmd LC_RPATH",
      "      cmdsize 40",
      "         path @loader_path/../../lib (offset 12)",
      "Load command 10",
      "          cmd LC_LOAD_DYLIB",
      "      cmdsize 56",
      "         name /usr/lib/libSystem.B.dylib (offset 24)",
      "Load command 11",
      "          cmd LC_RPATH",
      "      cmdsize 48",
      "         path /opt/My Prefix/lib (offset 12)",
    ].join("\n");
    expect(parseOtoolRpaths(output)).toEqual([
      "@loader_path/../../lib",
      "/opt/My Prefix/lib",
    ]);
  });

  it("parses the install name from otool -D output", () => {
    expect(
      parseOtoolId("/usr/local/lib/libsimpleble.1.dylib:\n@rpath/libsimpleble.1.dylib\n"),
    ).toBe("@rpath/libsimpleble.1.dylib");
    expect(parseOtoolId("")).toBeNull();
  });
});

describe("macOS dependency classification and resolution", () => {
  it("recognizes Apple system libraries and SimpleBLE-family names", () => {
    expect(isAppleSystemDylib("/usr/lib/libSystem.B.dylib")).toBe(true);
    expect(
      isAppleSystemDylib(
        "/System/Library/Frameworks/CoreBluetooth.framework/Versions/A/CoreBluetooth",
      ),
    ).toBe(true);
    expect(isAppleSystemDylib("/opt/homebrew/lib/libcrypto.3.dylib")).toBe(false);
    expect(isAppleSystemDylib("@rpath/libsimpleble.1.dylib")).toBe(false);

    expect(isSimplebleLibraryName("libsimpleble.1.dylib")).toBe(true);
    expect(isSimplebleLibraryName("libSimpleDBus.dylib")).toBe(true);
    expect(isSimplebleLibraryName("/opt/homebrew/lib/libsimplebluez.0.dylib")).toBe(true);
    expect(isSimplebleLibraryName("libcrypto.3.dylib")).toBe(false);
    expect(isSimplebleLibraryName("libssl.3.dylib")).toBe(false);
  });

  it("resolves @loader_path relative to the packaged backend layout", () => {
    const binary = "/Applications/CafeRide.app/Contents/Resources/backend/darwin/caferide-backend";
    const existing = new Set(["/Applications/CafeRide.app/Contents/Resources/lib/libcrypto.3.dylib"]);
    expect(
      resolveMachODependency("@loader_path/../../lib/libcrypto.3.dylib", {
        referencingFile: binary,
        executablePath: binary,
        exists: (candidate) => existing.has(candidate),
      }),
    ).toBe("/Applications/CafeRide.app/Contents/Resources/lib/libcrypto.3.dylib");
  });

  it("resolves @rpath and @executable_path against parsed search paths", () => {
    const binary = "/opt/build/caferide-backend";
    const prefixLib = "/opt/simpleble/lib/libsimpleble.1.dylib";
    const existing = new Set([prefixLib, "/opt/Frameworks/libfoo.dylib"]);
    const options = {
      referencingFile: binary,
      executablePath: binary,
      rpaths: ["@loader_path/../../lib", "/opt/simpleble/lib"],
      exists: (candidate: string) => existing.has(candidate),
    };
    expect(resolveMachODependency("@rpath/libsimpleble.1.dylib", options)).toBe(prefixLib);
    expect(resolveMachODependency("@rpath/libmissing.dylib", options)).toBeNull();
    expect(
      resolveMachODependency("@executable_path/../Frameworks/libfoo.dylib", options),
    ).toBe("/opt/Frameworks/libfoo.dylib");
  });

  it("uses fallback search directories and checks absolute paths", () => {
    const existing = new Set(["/usr/local/lib/libcrypto.3.dylib", "/abs/libssl.3.dylib"]);
    const options = {
      referencingFile: "/app/caferide-backend",
      executablePath: "/app/caferide-backend",
      rpaths: ["@loader_path/../../lib"],
      searchDirs: ["/usr/local/lib"],
      exists: (candidate: string) => existing.has(candidate),
    };
    expect(resolveMachODependency("@rpath/libcrypto.3.dylib", options)).toBe(
      "/usr/local/lib/libcrypto.3.dylib",
    );
    expect(resolveMachODependency("/abs/libssl.3.dylib", options)).toBe(
      "/abs/libssl.3.dylib",
    );
    expect(resolveMachODependency("/abs/missing.dylib", options)).toBeNull();
    expect(resolveMachODependency("relative/libfoo.dylib", options)).toBeNull();
  });
});

function buildSyntheticPe32Plus(): Uint8Array {
  const bytes = new Uint8Array(0x600);
  const view = new DataView(bytes.buffer);
  const writeAscii = (offset: number, value: string) => {
    for (let index = 0; index < value.length; index += 1) {
      bytes[offset + index] = value.charCodeAt(index);
    }
    bytes[offset + value.length] = 0;
  };
  bytes[0] = 0x4d; // MZ
  bytes[1] = 0x5a;
  view.setUint32(0x3c, 0x80, true);
  view.setUint32(0x80, 0x00004550, true); // PE\0\0
  view.setUint16(0x84, 0x8664, true); // machine (x64)
  view.setUint16(0x86, 1, true); // one section
  view.setUint16(0x94, 240, true); // optional header size
  const optional = 0x98;
  view.setUint16(optional, 0x20b, true); // PE32+
  view.setBigUint64(optional + 24, 0x140000000n, true); // image base
  view.setUint32(optional + 108, 16, true); // number of data directories
  const dataDirs = optional + 112;
  view.setUint32(dataDirs + 1 * 8, 0x1000, true); // import table RVA
  view.setUint32(dataDirs + 1 * 8 + 4, 64, true);
  view.setUint32(dataDirs + 13 * 8, 0x1200, true); // delay import RVA
  view.setUint32(dataDirs + 13 * 8 + 4, 64, true);
  const section = optional + 240;
  for (let index = 0; index < ".idata".length; index += 1) {
    bytes[section + index] = ".idata".charCodeAt(index);
  }
  view.setUint32(section + 8, 0x1000, true); // virtual size
  view.setUint32(section + 12, 0x1000, true); // virtual address
  view.setUint32(section + 16, 0x400, true); // raw size
  view.setUint32(section + 20, 0x200, true); // raw pointer

  // Import descriptors at RVA 0x1000 (file offset 0x200).
  const rvaToOffset = (rva: number) => 0x200 + (rva - 0x1000);
  writeAscii(rvaToOffset(0x1080), "KERNEL32.dll");
  writeAscii(rvaToOffset(0x10a0), "libcrypto-3-x64.dll");
  writeAscii(rvaToOffset(0x10c0), "simpleble.dll");
  view.setUint32(0x200 + 0, 0x1100, true); // original first thunk
  view.setUint32(0x200 + 12, 0x1080, true); // name RVA
  view.setUint32(0x200 + 16, 0x1100, true); // first thunk
  view.setUint32(0x214 + 0, 0x1100, true);
  view.setUint32(0x214 + 12, 0x10a0, true);
  view.setUint32(0x214 + 16, 0x1100, true);
  // Zero descriptor follows at 0x228.

  // Delay import descriptor at RVA 0x1200 (file offset 0x400).
  view.setUint32(0x400 + 0, 1, true); // attributes: RVAs
  view.setUint32(0x400 + 4, 0x10c0, true); // DLL name RVA
  view.setUint32(0x400 + 8, 0x1300, true); // module handle
  view.setUint32(0x400 + 12, 0x1308, true); // import address table
  return bytes;
}

describe("Windows PE dependency parsing", () => {
  it("parses import and delay-import DLL names directly from a PE image", () => {
    const names = parsePeImportDllNames(buildSyntheticPe32Plus());
    expect(names).toEqual([
      "KERNEL32.dll",
      "libcrypto-3-x64.dll",
      "simpleble.dll",
    ]);
  });

  it("rejects non-PE input with a clear error", () => {
    expect(() => parsePeImportDllNames(new Uint8Array(64))).toThrow(/not a PE file/);
  });

  it("parses dumpbin and objdump import output", () => {
    const dumpbin = [
      "Dump of file caferide-backend.exe",
      "",
      "File Type: EXECUTABLE IMAGE",
      "",
      "  Image has the following dependencies:",
      "",
      "    KERNEL32.dll",
      "    libcrypto-3-x64.dll",
      "    kernel32.dll",
      "",
      "  Summary",
      "        1000 .text",
      "",
    ].join("\r\n");
    expect(parseDumpbinDependents(dumpbin)).toEqual([
      "KERNEL32.dll",
      "libcrypto-3-x64.dll",
    ]);

    const objdump = [
      "The Import Tables (interpreted .idata section contents)",
      "  vma:            Hint    Time      Forward  DLL       First",
      "",
      "\tDLL Name: KERNEL32.dll",
      "\tvma:  Hint/Ord Member-Name Bound-To",
      "\tDLL Name: simpleble.dll",
      "\tDLL Name: kernel32.dll",
      "",
    ].join("\n");
    expect(parseObjdumpPeImports(objdump)).toEqual([
      "KERNEL32.dll",
      "simpleble.dll",
    ]);
  });
});

describe("Windows DLL classification and resolution", () => {
  it("classifies Windows system and MSVC runtime DLLs case-insensitively", () => {
    expect(isWindowsSystemDll("KERNEL32.dll")).toBe(true);
    expect(isWindowsSystemDll("C:\\Windows\\System32\\user32.dll")).toBe(true);
    expect(isWindowsSystemDll("api-ms-win-crt-runtime-l1-1-0.dll")).toBe(true);
    expect(isWindowsSystemDll("ext-ms-win-ntuser-window-l1-1-0.dll")).toBe(true);
    expect(isWindowsSystemDll("simpleble.dll")).toBe(false);
    expect(isWindowsSystemDll("libcrypto-3-x64.dll")).toBe(false);
    expect(isWindowsSystemDll("vcruntime140.dll")).toBe(false);

    expect(isWindowsMsvcRuntimeDll("VCRUNTIME140.dll")).toBe(true);
    expect(isWindowsMsvcRuntimeDll("vcruntime140_1.dll")).toBe(true);
    expect(isWindowsMsvcRuntimeDll("MSVCP140.dll")).toBe(true);
    expect(isWindowsMsvcRuntimeDll("concrt140.dll")).toBe(true);
    expect(isWindowsMsvcRuntimeDll("libcrypto-3-x64.dll")).toBe(false);
    expect(isWindowsMsvcRuntimeDll("simpleble.dll")).toBe(false);
  });

  it("resolves Windows DLLs beside the referencing file before search dirs", () => {
    const binary = "C:\\build\\bin\\Release\\caferide-backend.exe";
    const existing = new Set([
      "C:\\build\\bin\\Release\\libcrypto-3-x64.dll",
      "C:\\vcpkg\\installed\\x64-windows\\bin\\simpleble.dll",
    ]);
    const options = {
      referencingFile: binary,
      searchDirs: [
        "C:\\build\\bin\\Release",
        "C:\\vcpkg\\installed\\x64-windows\\bin",
      ],
      exists: (candidate: string) => existing.has(candidate),
    };
    expect(resolveWindowsDllDependency("libcrypto-3-x64.dll", options)).toBe(
      "C:\\build\\bin\\Release\\libcrypto-3-x64.dll",
    );
    expect(resolveWindowsDllDependency("simpleble.dll", options)).toBe(
      "C:\\vcpkg\\installed\\x64-windows\\bin\\simpleble.dll",
    );
    expect(resolveWindowsDllDependency("missing.dll", options)).toBeNull();
  });

  it("builds deduplicated Windows search dirs from prefixes, redist and PATH", () => {
    const dirs = buildWindowsDllSearchDirs({
      simpleblePrefix: "C:\\prefix\\simpleble",
      opensslRoot: "C:\\Program Files\\OpenSSL",
      vcRedistDirs: ["C:\\VC\\Redist\\x64\\Microsoft.VC143.CRT"],
      pathEnv: "C:\\Windows\\System32;C:\\Tools\\bin;;\"C:\\Quoted\\bin\"",
      extraDirs: ["C:\\ExtraDLLs", "c:\\tools\\BIN", "c:\\vcpkg\\bin"],
    });
    expect(dirs).toEqual([
      "C:\\prefix\\simpleble\\bin",
      "C:\\prefix\\simpleble\\lib",
      "C:\\prefix\\simpleble\\lib64",
      "C:\\Program Files\\OpenSSL\\bin",
      "C:\\Program Files\\OpenSSL\\lib",
      "C:\\Program Files\\OpenSSL\\lib64",
      "C:\\VC\\Redist\\x64\\Microsoft.VC143.CRT",
      "C:\\Windows\\System32",
      "C:\\Tools\\bin",
      "C:\\Quoted\\bin",
      "C:\\ExtraDLLs",
      "c:\\vcpkg\\bin",
    ]);
  });
});
