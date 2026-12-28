// Guards the macOS beta packaging configuration that can be validated without
// a Mac: electron-builder settings, icon asset, Bluetooth Info.plist keys and
// the CI job contract.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");

function readRepo(relative: string): string {
  return fs.readFileSync(path.resolve(repoRoot, relative), "utf8");
}

function plistStringValue(xml: string, key: string): string | null {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(
    `<key>${escaped}</key>\\s*<string>([^<]+)</string>`,
  ).exec(xml);
  return match ? match[1] : null;
}

const desktopPackage = JSON.parse(readRepo("clients/desktop/package.json")) as {
  scripts: Record<string, string>;
  build: {
    mac: {
      target: string[];
      category: string;
      icon: string;
      identity: string | null;
      hardenedRuntime: boolean;
      notarize: boolean;
      extendInfo: Record<string, string>;
    };
  };
};
const rootPackage = JSON.parse(readRepo("package.json")) as {
  scripts: Record<string, string>;
};
const serverPlist = readRepo("server/Info.plist");

describe("macOS electron-builder configuration", () => {
  it("configures an ad-hoc dmg beta build with explicit arm64/x64 scripts", () => {
    const mac = desktopPackage.build.mac;
    expect(mac.target).toEqual(["dmg"]);
    expect(mac.category).toBe("public.app-category.healthcare-fitness");
    expect(mac.identity).toBe("-");
    expect(mac.hardenedRuntime).toBe(false);
    expect(mac.notarize).toBe(false);

    for (const script of ["package:mac", "package:mac:arm64", "package:mac:x64"]) {
      expect(desktopPackage.scripts[script]).toContain("electron-builder --mac");
      expect(rootPackage.scripts[script]).toContain("package:prepare");
    }
    expect(desktopPackage.scripts["package:mac:arm64"]).toContain("--arm64");
    expect(desktopPackage.scripts["package:mac:x64"]).toContain("--x64");
  });

  it("ships a real .icns generated from the 512px source icon", () => {
    expect(desktopPackage.build.mac.icon).toBe("icon.icns");
    const iconPath = path.resolve(repoRoot, "clients/desktop/resources/icon.icns");
    const icon = fs.readFileSync(iconPath);
    expect(icon.subarray(0, 4).toString("ascii")).toBe("icns");
    expect(icon.readUInt32BE(4)).toBe(icon.length);
    // TOC entries include the 128/256/512 sizes used by modern macOS.
    const text = icon.subarray(0, 256).toString("latin1");
    for (const type of ["ic07", "ic08", "ic09", "ic11", "ic12"]) {
      expect(text).toContain(type);
    }
    const png = fs.readFileSync(
      path.resolve(repoRoot, "clients/desktop/resources/icon.png"),
    );
    expect(png.readUInt32BE(16)).toBe(512);
    expect(png.readUInt32BE(20)).toBe(512);
  });

  it("adds Bluetooth usage descriptions to the Electron app Info.plist and keeps the backend plist keys", () => {
    const always = desktopPackage.build.mac.extendInfo.NSBluetoothAlwaysUsageDescription;
    const peripheral =
      desktopPackage.build.mac.extendInfo.NSBluetoothPeripheralUsageDescription;
    expect(always).toBe(
      "CafeRide needs Bluetooth to connect to your cycling trainer and heart-rate strap.",
    );
    expect(peripheral).toBe(always);
    expect(plistStringValue(serverPlist, "NSBluetoothAlwaysUsageDescription")).toBe(
      always,
    );
    expect(plistStringValue(serverPlist, "NSBluetoothPeripheralUsageDescription")).toBe(
      always,
    );
    expect(plistStringValue(serverPlist, "CFBundleIdentifier")).toBe(
      "com.caferide.backend",
    );
  });

  it("embeds the backend Info.plist on every macOS build and keeps the macOS CI check name", () => {
    const cmake = readRepo("server/CMakeLists.txt");
    const simplebleBlockStart = cmake.indexOf("if(simpleble_FOUND)");
    const cmakePlist = cmake.indexOf("__info_plist");
    expect(simplebleBlockStart).toBeGreaterThanOrEqual(0);
    expect(cmakePlist).toBeGreaterThan(simplebleBlockStart);
    // The Apple block sits after the SimpleBLE conditional's closing endif().
    const blockEnd = cmake.indexOf("endif()", simplebleBlockStart);
    expect(cmakePlist).toBeGreaterThan(blockEnd);

    const ci = readRepo(".github/workflows/ci.yml");
    expect(ci).toContain("name: TypeScript & desktop (macOS)");
    expect(ci).toContain("Desktop packaging check (macOS unpacked)");
    expect(ci).toContain("NSBluetoothAlwaysUsageDescription");
  });
});
