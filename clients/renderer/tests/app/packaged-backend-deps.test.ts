import { describe, expect, it } from "vitest";
import {
  isAppleSystemDylib,
  isSimplebleLibraryName,
  parseOtoolId,
  parseOtoolLDependencies,
  parseOtoolRpaths,
  resolveMachODependency,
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
