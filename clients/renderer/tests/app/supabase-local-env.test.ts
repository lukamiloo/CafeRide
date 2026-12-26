// Local-dev Supabase helper used by `WITH_SUPABASE=1 ./scripts/dev.sh`:
// parses `supabase status -o json` without hardcoding keys, never forwards a
// secret/service key, and fails with actionable guidance when the stack is
// down. Runs the real Node script as a child process with temp status files.
import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "../../../..");
const helperPath = path.resolve(root, "scripts/supabase-local-env.mjs");
const devShPath = path.resolve(root, "scripts/dev.sh");

const tempDirs: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-supabase-env-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

const LOCAL_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24ifQ.signature";
const LOCAL_SECRET_KEY = "sb_secret_do-not-forward-this";

function statusFile(value: unknown): string {
  const file = path.join(tempDir(), "status.json");
  writeFileSync(file, typeof value === "string" ? value : JSON.stringify(value));
  return file;
}

function runHelper(args: string[], env: NodeJS.ProcessEnv = process.env) {
  return spawnSync(process.execPath, [helperPath, ...args], {
    cwd: root,
    env,
    encoding: "utf8",
  });
}

describe("supabase-local-env helper", () => {
  it("prints eval-able exports with the API URL and anon key only", () => {
    const file = statusFile({
      API_URL: "http://127.0.0.1:54321",
      ANON_KEY: LOCAL_ANON_KEY,
      SERVICE_ROLE_KEY: LOCAL_SECRET_KEY,
      SECRET_KEY: LOCAL_SECRET_KEY,
      PUBLISHABLE_KEY: "sb_publishable_unused",
      DB_URL: "postgresql://postgres:postgres@127.0.0.1:54322/postgres",
    });
    const result = runHelper(["--from-file", file]);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe(
      `export CAFERIDE_SUPABASE_URL='http://127.0.0.1:54321'\n` +
        `export CAFERIDE_SUPABASE_ANON_KEY='${LOCAL_ANON_KEY}'\n`,
    );
    // Service-role/secret keys never appear in the output.
    expect(result.stdout).not.toContain(LOCAL_SECRET_KEY);
    expect(result.stdout).not.toContain("SERVICE_ROLE_KEY");
    expect(result.stdout).not.toContain("postgresql://");
    expect(result.stderr).toBe("");

    // The output is valid shell and exports both variables when eval'd.
    const shell = spawnSync(
      "bash",
      [
        "-c",
        `eval "$(node '${helperPath}' --from-file '${file}')" && printf '%s|%s' "$CAFERIDE_SUPABASE_URL" "$CAFERIDE_SUPABASE_ANON_KEY"`,
      ],
      { encoding: "utf8" },
    );
    expect(shell.status).toBe(0);
    expect(shell.stdout).toBe(`http://127.0.0.1:54321|${LOCAL_ANON_KEY}`);
  });

  it("falls back to PUBLISHABLE_KEY when ANON_KEY is absent and tolerates stray notices", () => {
    const file = statusFile(
      `npm notice something\n${JSON.stringify({
        API_URL: "http://127.0.0.1:54321",
        PUBLISHABLE_KEY: "sb_publishable_local_123",
      })}\n`,
    );
    const result = runHelper(["--from-file", file]);
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("export CAFERIDE_SUPABASE_URL='http://127.0.0.1:54321'");
    expect(result.stdout).toContain("export CAFERIDE_SUPABASE_ANON_KEY='sb_publishable_local_123'");
  });

  it("refuses secret keys, malformed JSON and missing fields without echoing secrets", () => {
    const secret = runHelper(["--from-file", statusFile({ API_URL: "http://127.0.0.1:54321", ANON_KEY: LOCAL_SECRET_KEY })]);
    expect(secret.status).toBe(1);
    expect(secret.stdout).toBe("");
    expect(secret.stderr).toContain("refusing to use a secret key");
    expect(secret.stderr).not.toContain(LOCAL_SECRET_KEY);

    const malformed = runHelper(["--from-file", statusFile("{not json")]);
    expect(malformed.status).toBe(1);
    expect(malformed.stdout).toBe("");
    expect(malformed.stderr).toContain("could not read the local Supabase status");

    const noUrl = runHelper(["--from-file", statusFile({ ANON_KEY: LOCAL_ANON_KEY })]);
    expect(noUrl.status).toBe(1);
    expect(noUrl.stdout).toBe("");
    expect(noUrl.stderr).toContain("API_URL");

    const noKey = runHelper(["--from-file", statusFile({ API_URL: "http://127.0.0.1:54321" })]);
    expect(noKey.status).toBe(1);
    expect(noKey.stderr).toContain("anon/publishable key");

    const badUrl = runHelper(["--from-file", statusFile({ API_URL: "javascript:alert(1)", ANON_KEY: LOCAL_ANON_KEY })]);
    expect(badUrl.status).toBe(1);
    expect(badUrl.stderr).toContain("API_URL");

    const missingArg = runHelper(["--from-file"]);
    expect(missingArg.status).toBe(1);
    expect(missingArg.stderr).toContain("needs a path");

    const missingFile = runHelper(["--from-file", path.join(tempDir(), "nope.json")]);
    expect(missingFile.status).toBe(1);
    expect(missingFile.stdout).toBe("");
  });

  it("gives actionable guidance when the Supabase CLI/stack is unreachable", () => {
    const emptyBin = tempDir();
    const result = runHelper([], { ...process.env, PATH: emptyBin });
    expect(result.status).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("local Supabase stack is not reachable");
    expect(result.stderr).toContain("npx supabase@latest start");
  });

  it("contains no hardcoded keys and is wired into dev.sh via WITH_SUPABASE=1", () => {
    const helper = readFileSync(helperPath, "utf8");
    expect(helper).not.toContain("eyJhbGciOi");
    expect(helper).not.toContain("CRXP1A7");
    expect(helper).not.toContain("sb_secret_N7UND0U");
    expect(helper).toContain("Docker.app/Contents/Resources/bin");
    expect(helper).toContain("supabase@latest");

    const devSh = readFileSync(devShPath, "utf8");
    expect(devSh).toContain('WITH_SUPABASE=1 ./scripts/dev.sh');
    expect(devSh).toContain("WITH_SUPABASE only accepts 1");
    expect(devSh).toContain('node "$ROOT/scripts/supabase-local-env.mjs"');
    expect(devSh).toContain('eval "$SUPABASE_ENV_OUTPUT"');
    expect(devSh).toContain("npx supabase@latest start");
    // Never echoes the key variable; only the URL is printed.
    expect(devSh).not.toMatch(/echo[^\n]*ANON_KEY/);
    const syntax = spawnSync("bash", ["-n", devShPath], { encoding: "utf8" });
    expect(syntax.status).toBe(0);
  });
});
