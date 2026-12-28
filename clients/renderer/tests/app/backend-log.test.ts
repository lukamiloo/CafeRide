import { afterEach, describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { RotatingLogFile } from "../../../desktop/electron/backend-log";

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "caferide-backend-log-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("RotatingLogFile", () => {
  it("creates missing directories and appends timestamped lines", () => {
    const dir = tempDir();
    const file = path.join(dir, "nested", "logs", "backend.log");
    const log = new RotatingLogFile(file);
    log.appendLine("[main] starting", new Date("2026-12-27T12:00:00.000Z"));
    log.append("backend stdout\n");
    const content = fs.readFileSync(file, "utf8");
    expect(content).toContain("[2026-12-27T12:00:00.000Z] [main] starting\n");
    expect(content).toContain("backend stdout\n");
  });

  it("rotates bounded backup files when the size limit is crossed", () => {
    const dir = tempDir();
    const file = path.join(dir, "backend.log");
    const log = new RotatingLogFile(file, { maxBytes: 64, maxFiles: 2 });
    log.append("a".repeat(40) + "\n");
    log.append("b".repeat(40) + "\n"); // rotates the first line to .1
    log.append("c".repeat(40) + "\n"); // rotates .1 -> .2, b line -> .1
    log.append("d".repeat(40) + "\n"); // rotates again, drops old .2

    expect(fs.existsSync(file)).toBe(true);
    expect(fs.existsSync(`${file}.1`)).toBe(true);
    expect(fs.existsSync(`${file}.2`)).toBe(true);
    expect(fs.existsSync(`${file}.3`)).toBe(false);
    expect(fs.readFileSync(file, "utf8")).toBe("d".repeat(40) + "\n");
    expect(fs.readFileSync(`${file}.1`, "utf8")).toBe("c".repeat(40) + "\n");
    expect(fs.readFileSync(`${file}.2`, "utf8")).toBe("b".repeat(40) + "\n");
  });

  it("never throws when the log location is unusable", () => {
    const dir = tempDir();
    const file = path.join(dir, "as-directory");
    fs.mkdirSync(file);
    const log = new RotatingLogFile(file);
    expect(() => log.append("hello\n")).not.toThrow();
    expect(() => log.append("still broken\n")).not.toThrow();
  });
});
