// Guards the Windows local-only beta packaging configuration that can be
// validated without a Windows host: electron-builder NSIS settings, multi-size
// icon asset, packaging host guard and the Windows staging-seam contract.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { packagingHostError } from "../../../../scripts/check_packaging_host.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");

function readRepo(relative: string): string {
  return fs.readFileSync(path.resolve(repoRoot, relative), "utf8");
}

const desktopPackage = JSON.parse(readRepo("clients/desktop/package.json")) as {
  scripts: Record<string, string>;
  build: {
    appId: string;
    productName: string;
    copyright: string;
    linux: { target: string[]; icon: string; executableName: string };
    mac: { target: string[]; icon: string; identity: string | null };
    win: {
      target: string[];
      icon: string;
      executableName: string;
      requestedExecutionLevel: string;
      signAndEditExecutable: boolean;
      signExecutable: boolean;
      forceCodeSigning: boolean;
    };
    nsis: {
      artifactName: string;
      oneClick: boolean;
      perMachine: boolean;
      selectPerMachineByDefault: boolean;
      allowElevation: boolean;
      allowToChangeInstallationDirectory: boolean;
      createDesktopShortcut: boolean;
      createStartMenuShortcut: boolean;
      shortcutName: string;
      installerIcon: string;
      uninstallerIcon: string;
      runAfterFinish: boolean;
      deleteAppDataOnUninstall: boolean;
    };
  };
};
const rootPackage = JSON.parse(readRepo("package.json")) as {
  scripts: Record<string, string>;
};

describe("Windows electron-builder NSIS configuration", () => {
  it("configures an unsigned per-user-default assisted NSIS installer", () => {
    const build = desktopPackage.build;
    expect(build.appId).toBe("app.caferide.desktop");
    expect(build.productName).toBe("CafeRide");
    expect(build.copyright).toBe(
      "Copyright (C) 2026 Luka Milosevic. All rights reserved.",
    );

    const win = build.win;
    expect(win.target).toEqual(["nsis"]);
    expect(win.icon).toBe("icon.ico");
    expect(win.executableName).toBe("CafeRide");
    expect(win.requestedExecutionLevel).toBe("asInvoker");
    expect(win.signAndEditExecutable).toBe(true);
    // Code signing/SmartScreen are deferred for the local-only beta.
    expect(win.signExecutable).toBe(false);
    expect(win.forceCodeSigning).toBe(false);

    const nsis = build.nsis;
    expect(nsis.artifactName).toBe("CafeRide-Setup-${version}.${ext}");
    expect(nsis.oneClick).toBe(false);
    expect(nsis.perMachine).toBe(false);
    expect(nsis.selectPerMachineByDefault).toBe(false);
    expect(nsis.allowElevation).toBe(true);
    expect(nsis.allowToChangeInstallationDirectory).toBe(true);
    expect(nsis.createDesktopShortcut).toBe(true);
    expect(nsis.createStartMenuShortcut).toBe(true);
    expect(nsis.shortcutName).toBe("CafeRide");
    expect(nsis.installerIcon).toBe("icon.ico");
    expect(nsis.uninstallerIcon).toBe("icon.ico");
    expect(nsis.runAfterFinish).toBe(true);
    // Keep local ride history/config across uninstall/reinstall.
    expect(nsis.deleteAppDataOnUninstall).toBe(false);
  });

  it("keeps the Linux and macOS targets intact", () => {
    const build = desktopPackage.build;
    expect(build.linux.target).toEqual(["AppImage", "deb"]);
    expect(build.linux.icon).toBe("icon.png");
    expect(build.linux.executableName).toBe("caferide");
    expect(build.mac.target).toEqual(["dmg"]);
    expect(build.mac.icon).toBe("icon.icns");
    expect(build.mac.identity).toBe("-");
  });

  it("fails Windows packaging clearly on the wrong host and guards workspace scripts", () => {
    expect(packagingHostError("win32", "win32")).toBeNull();
    expect(packagingHostError("linux", "linux")).toBeNull();
    expect(packagingHostError("darwin", "darwin")).toBeNull();
    expect(packagingHostError("win32", "linux")).toContain(
      "packaging for Windows requires a Windows build host",
    );
    expect(packagingHostError("win32", "linux")).toContain("current host: Linux");
    expect(packagingHostError("mystery", "linux")).toContain("unknown packaging target");

    expect(desktopPackage.scripts["package:win"]).toContain(
      "check_packaging_host.mjs win32",
    );
    expect(desktopPackage.scripts["package:win"]).toContain("electron-builder --win");
    expect(rootPackage.scripts["package:win"]).toContain(
      "check_packaging_host.mjs win32",
    );
    expect(rootPackage.scripts["package:win"]).toContain("package:win -w caferide-desktop");
  });

  it("ships a real multi-size .ico generated from the 512px source icon", () => {
    const iconPath = path.resolve(repoRoot, "clients/desktop/resources/icon.ico");
    const ico = fs.readFileSync(iconPath);
    // ICONDIR: reserved 0, type 1 (icon), image count.
    expect(ico.readUInt16LE(0)).toBe(0);
    expect(ico.readUInt16LE(2)).toBe(1);
    const count = ico.readUInt16LE(4);
    expect(count).toBe(7);
    const sizes: number[] = [];
    for (let index = 0; index < count; index += 1) {
      const entry = 6 + index * 16;
      const width = ico[entry] === 0 ? 256 : ico[entry];
      const height = ico[entry + 1] === 0 ? 256 : ico[entry + 1];
      const bitCount = ico.readUInt16LE(entry + 6);
      const byteSize = ico.readUInt32LE(entry + 8);
      const imageOffset = ico.readUInt32LE(entry + 12);
      expect(width).toBe(height);
      expect(bitCount).toBe(32);
      expect(imageOffset + byteSize).toBeLessThanOrEqual(ico.length);
      const payload = ico.subarray(imageOffset, imageOffset + 4);
      if (width >= 256) {
        // 256px frame is PNG-compressed inside the ICO.
        expect([...payload]).toEqual([0x89, 0x50, 0x4e, 0x47]);
      } else {
        // Smaller frames use BITMAPINFOHEADER DIB data for Windows/NSIS compatibility.
        expect(payload.readUInt32LE(0)).toBe(40);
      }
      sizes.push(width);
    }
    expect(sizes.sort((a, b) => a - b)).toEqual([16, 24, 32, 48, 64, 128, 256]);

    const png = fs.readFileSync(
      path.resolve(repoRoot, "clients/desktop/resources/icon.png"),
    );
    expect(png.readUInt32BE(16)).toBe(512);
    expect(png.readUInt32BE(20)).toBe(512);
  });

  it("keeps the Windows staging seam wired without claiming a Windows backend build", () => {
    const buildScript = readRepo("scripts/build_packaged_backend.mjs");
    expect(buildScript).toContain("caferide-backend.exe");
    expect(buildScript).toContain("parsePeImportDllNames");
    expect(buildScript).toContain("stageWindowsDependencies");
    expect(buildScript).toContain("isWindowsSystemDll");
    expect(buildScript).toContain("isWindowsMsvcRuntimeDll");
    expect(buildScript).toContain("POSIX sockets");
  });
});
