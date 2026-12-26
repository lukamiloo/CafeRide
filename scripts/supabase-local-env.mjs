#!/usr/bin/env node
// Resolve the local Supabase CLI stack's API URL + anon key and print shell
// `export` lines for scripts/dev.sh (WITH_SUPABASE=1). The caller captures the
// output (eval) and never echoes the key. No secrets are hardcoded here: the
// values come from `npx supabase@latest status -o json` (or --from-file).
//
// Usage:
//   node scripts/supabase-local-env.mjs                  # run Supabase CLI status
//   node scripts/supabase-local-env.mjs --from-file f    # parse saved status JSON
//
// Docker Desktop's CLI is not always on PATH (e.g. non-login shells on macOS),
// so its default app-bundle path is prepended only when `docker` is missing.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DOCKER_FALLBACK_DIRS = ["/Applications/Docker.app/Contents/Resources/bin"];
const STATUS_TIMEOUT_MS = 30_000;

function hasDockerOnPath(pathValue) {
  return pathValue
    .split(":")
    .filter(Boolean)
    .some((dir) => existsSync(join(dir, "docker")));
}

export function buildDockerPath(env = process.env) {
  const current = env.PATH ?? "";
  if (hasDockerOnPath(current)) return current;
  const extras = DOCKER_FALLBACK_DIRS.filter((dir) => existsSync(join(dir, "docker")));
  if (extras.length === 0) return current;
  return current ? `${extras.join(":")}:${current}` : extras.join(":");
}

function extractJsonObject(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    // Tolerate stray npm notices around the JSON payload.
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start < 0 || end <= start) return null;
    try {
      return JSON.parse(text.slice(start, end + 1));
    } catch {
      return null;
    }
  }
}

// Accept only what the desktop app needs: a plain http(s) API URL and a
// publishable/anon key (never the service-role/secret key).
export function parseSupabaseStatus(raw) {
  const status = extractJsonObject(raw);
  if (!status || typeof status !== "object" || Array.isArray(status)) {
    return { ok: false, error: "could not read the local Supabase status output" };
  }
  const url = typeof status.API_URL === "string" ? status.API_URL.trim() : "";
  if (!/^https?:\/\/[^\s]+$/i.test(url)) {
    return { ok: false, error: "local Supabase status did not include an API_URL" };
  }
  const jwtKey = typeof status.ANON_KEY === "string" ? status.ANON_KEY.trim() : "";
  const publishableKey =
    typeof status.PUBLISHABLE_KEY === "string" && status.PUBLISHABLE_KEY.startsWith("sb_publishable_")
      ? status.PUBLISHABLE_KEY.trim()
      : "";
  const anonKey = jwtKey || publishableKey;
  if (!anonKey) {
    return { ok: false, error: "local Supabase status did not include an anon/publishable key" };
  }
  if (anonKey.startsWith("sb_secret_")) {
    return { ok: false, error: "refusing to use a secret key for the desktop app" };
  }
  return { ok: true, value: { url, anonKey } };
}

export function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

export function formatExports({ url, anonKey }) {
  return [
    `export CAFERIDE_SUPABASE_URL=${shellQuote(url)}`,
    `export CAFERIDE_SUPABASE_ANON_KEY=${shellQuote(anonKey)}`,
    "",
  ].join("\n");
}

function runStatus() {
  const env = { ...process.env, PATH: buildDockerPath(process.env) };
  const result = spawnSync(
    "npx",
    ["--yes", "supabase@latest", "status", "-o", "json"],
    { cwd: ROOT, env, encoding: "utf8", timeout: STATUS_TIMEOUT_MS },
  );
  if (result.error || result.status !== 0) return null;
  return result.stdout;
}

export function main(argv = process.argv.slice(2)) {
  let raw = null;
  if (argv[0] === "--from-file") {
    const file = argv[1];
    if (!file) {
      console.error("supabase-local-env: --from-file needs a path");
      return 1;
    }
    try {
      raw = readFileSync(file, "utf8");
    } catch {
      console.error("supabase-local-env: could not read the status file");
      return 1;
    }
  } else {
    raw = runStatus();
    if (raw === null) {
      console.error(
        "supabase-local-env: local Supabase stack is not reachable. Start it first (Docker Desktop must be running): npx supabase@latest start",
      );
      return 1;
    }
  }
  const parsed = parseSupabaseStatus(raw);
  if (!parsed.ok) {
    console.error(`supabase-local-env: ${parsed.error}`);
    return 1;
  }
  process.stdout.write(formatExports(parsed.value));
  return 0;
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (invokedDirectly) {
  process.exitCode = main();
}
