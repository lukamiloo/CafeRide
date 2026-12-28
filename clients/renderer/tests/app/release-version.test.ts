import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkTagMatchesVersion,
  checkWorkspaceVersions,
  nextVersion,
  parseSemver,
} from "../../../../scripts/release_version.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../../..");
const scriptPath = path.resolve(repoRoot, "scripts/release_version.mjs");
const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-release-version-"));
  tempDirs.push(dir);
  return dir;
}

function writeJson(file: string, value: unknown): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(value, null, 2));
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("release version parsing", () => {
  it("accepts stable and supported prerelease versions only", () => {
    expect(parseSemver("0.1.0")).toEqual({
      major: 0,
      minor: 1,
      patch: 0,
      prerelease: null,
    });
    expect(parseSemver("0.2.0-beta.12")).toEqual({
      major: 0,
      minor: 2,
      patch: 0,
      prerelease: { channel: "beta", number: 12 },
    });
    for (const invalid of [
      "v0.1.0",
      "01.2.3",
      "0.2.0-beta.01",
      "0.2.0-preview.1",
      "0.2.0+build",
      "1.2",
      "",
      null,
    ]) {
      expect(parseSemver(invalid)).toBeNull();
    }
  });
});

describe("nextVersion", () => {
  it("computes stable increments from a stable base", () => {
    expect(nextVersion("0.1.0", "patch")).toBe("0.1.1");
    expect(nextVersion("0.1.0", "minor")).toBe("0.2.0");
    expect(nextVersion("0.1.0", "major")).toBe("1.0.0");
    expect(nextVersion("1.4.9", "minor")).toBe("1.5.0");
  });

  it("handles prerelease series, channel promotion and stable finalization", () => {
    expect(nextVersion("0.2.0-beta.1", "beta")).toBe("0.2.0-beta.2");
    expect(nextVersion("0.2.0-beta.2", "rc")).toBe("0.2.0-rc.1");
    expect(nextVersion("0.2.0-rc.1", "rc")).toBe("0.2.0-rc.2");
    expect(nextVersion("0.2.0-rc.2", "stable")).toBe("0.2.0");
    expect(nextVersion("0.1.0", "beta", { core: "0.2.0" })).toBe("0.2.0-beta.1");
    expect(nextVersion("0.2.0-beta.1", "rc", { core: "0.2.0" })).toBe("0.2.0-rc.1");
  });

  it("rejects invalid transitions and inputs", () => {
    expect(() => nextVersion("0.2.0-beta.1", "patch")).toThrow(/prerelease/);
    expect(() => nextVersion("0.2.0-rc.1", "beta")).toThrow(/cannot move/);
    expect(() => nextVersion("0.1.0", "beta")).toThrow(/--core/);
    expect(() => nextVersion("0.1.0", "stable")).toThrow(/already stable/);
    expect(() => nextVersion("0.1.0", "preview")).toThrow(/unknown/);
    expect(() => nextVersion("bad", "minor")).toThrow(/invalid/);
    expect(() => nextVersion("0.1.0", "beta", { core: "0.2.0-beta.1" })).toThrow(
      /invalid --core/,
    );
  });
});

describe("workspace version checks", () => {
  it("validates the checked-out repository and tag matching", () => {
    const result = checkWorkspaceVersions(repoRoot);
    expect(result.ok).toBe(true);
    expect(result.version).toBe("0.1.0");
    expect(result.manifests).toEqual(
      expect.arrayContaining([
        "package.json",
        "clients/desktop/package.json",
        "clients/renderer/package.json",
        "packages/core/package.json",
      ]),
    );
    expect(checkTagMatchesVersion("0.1.0", "v0.1.0")).toBeNull();
    expect(checkTagMatchesVersion("0.2.0", "v0.2.0-beta.1")).toMatch(/does not match/);
    expect(checkTagMatchesVersion("0.1.0", "0.1.0")).toMatch(/start with v/);
  });

  it("reports mismatched workspaces and lockfile entries", () => {
    const root = tempDir();
    writeJson(path.join(root, "package.json"), {
      name: "caferide",
      version: "0.2.0",
      workspaces: ["clients/*"],
    });
    writeJson(path.join(root, "clients/desktop/package.json"), {
      name: "caferide-desktop",
      version: "0.2.1",
    });
    writeJson(path.join(root, "package-lock.json"), {
      version: "0.2.2",
      packages: {
        "": { version: "0.2.2" },
        "clients/desktop": { version: "0.2.2" },
      },
    });
    const result = checkWorkspaceVersions(root);
    expect(result.ok).toBe(false);
    expect(result.errors.join("\n")).toMatch(/does not match root 0.2.0/);
    expect(result.errors.join("\n")).toMatch(/package-lock.json/);
  });

  it("runs the CLI check and next commands", () => {
    const check = spawnSync(process.execPath, [scriptPath, "check"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(check.status).toBe(0);
    expect(check.stdout).toContain("Release version OK: 0.1.0");

    const tagOk = spawnSync(process.execPath, [scriptPath, "check", "--tag", "v0.1.0"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(tagOk.status).toBe(0);

    const tagBad = spawnSync(process.execPath, [scriptPath, "check", "--tag", "v9.9.9"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(tagBad.status).toBe(1);
    expect(tagBad.stderr).toContain("does not match package version");

    const next = spawnSync(process.execPath, [scriptPath, "next", "minor"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    expect(next.status).toBe(0);
    expect(next.stdout.trim()).toBe("0.2.0");
  });
});
