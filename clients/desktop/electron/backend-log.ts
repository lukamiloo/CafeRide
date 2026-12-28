// Small rotating backend log owned by Electron main. Backend stdout/stderr and
// main-process lifecycle lines are appended under the app's userData/logs
// directory; rotation keeps bounded disk usage across sessions. Logging is
// best-effort and must never crash the app when the filesystem is unavailable.
import * as fs from "node:fs";
import * as path from "node:path";

export interface RotatingLogOptions {
  maxBytes?: number;
  maxFiles?: number;
}

export class RotatingLogFile {
  private readonly maxBytes: number;
  private readonly maxFiles: number;
  private size = 0;
  private initialized = false;
  private broken = false;

  constructor(
    readonly filePath: string,
    options: RotatingLogOptions = {},
  ) {
    this.maxBytes = Math.max(64, Math.floor(options.maxBytes ?? 1_048_576));
    this.maxFiles = Math.max(1, Math.floor(options.maxFiles ?? 3));
  }

  append(chunk: string | Buffer): void {
    if (this.broken) return;
    const data = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    if (data.length === 0) return;
    try {
      this.ensureInitialized();
      if (this.size > 0 && this.size + data.length > this.maxBytes) {
        this.rotate();
      }
      fs.appendFileSync(this.filePath, data);
      this.size += data.length;
    } catch {
      this.broken = true;
    }
  }

  appendLine(message: string, now: Date = new Date()): void {
    this.append(`[${now.toISOString()}] ${message}\n`);
  }

  private ensureInitialized(): void {
    if (this.initialized) return;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    try {
      const stat = fs.statSync(this.filePath);
      this.size = stat.isFile() ? stat.size : 0;
    } catch {
      this.size = 0;
    }
    this.initialized = true;
  }

  private rotate(): void {
    const base = this.filePath;
    try {
      fs.rmSync(`${base}.${this.maxFiles}`, { force: true });
      for (let index = this.maxFiles - 1; index >= 1; index -= 1) {
        const from = `${base}.${index}`;
        const to = `${base}.${index + 1}`;
        if (fs.existsSync(from)) fs.renameSync(from, to);
      }
      if (fs.existsSync(base)) fs.renameSync(base, `${base}.1`);
    } catch {
      // Rotation failure should not stop new log lines; keep appending.
    }
    this.size = 0;
  }
}
