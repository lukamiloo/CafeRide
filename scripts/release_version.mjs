#!/usr/bin/env node
// Release numbering helper for CafeRide.
//
// Scheme (see docs/RELEASE_VERSIONING.md):
//   - Versions are SemVer 2.0.0: MAJOR.MINOR.PATCH or prerelease
//     MAJOR.MINOR.PATCH-(alpha|beta|rc).N (no build metadata, no leading zeros).
//   - Git tags are "v" + version (e.g. v0.2.0, v0.2.0-beta.1).
//   - Every workspace package.json and package-lock.json workspace entry must
//     carry the same version; tag builds must match the tag exactly.
//
// Usage:
//   node scripts/release_version.mjs check [--tag vX.Y.Z] [--root <dir>]
//   node scripts/release_version.mjs next <patch|minor|major|stable|alpha|beta|rc>
//       [--from <version>] [--core <X.Y.Z>] [--root <dir>]
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

// Channel ordering for prerelease transitions.
const CHANNEL_ORDER = { alpha: 0, beta: 1, rc: 2 };

const SEMVER_RE =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(alpha|beta|rc)\.(0|[1-9]\d*))?$/;

function rootFromScript() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
}

export function parseSemver(value) {
  if (typeof value !== "string") return null;
  const match = SEMVER_RE.exec(value);
  if (!match) return null;
  const prerelease = match[4]
    ? { channel: match[4], number: Number(match[5]) }
    : null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
  };
}

export function formatSemver(parsed) {
  const core = `${parsed.major}.${parsed.minor}.${parsed.patch}`;
  return parsed.prerelease
    ? `${core}-${parsed.prerelease.channel}.${parsed.prerelease.number}`
    : core;
}

function parseCore(value) {
  const parsed = parseSemver(value);
  if (!parsed || parsed.prerelease) return null;
  return parsed;
}

// Compute a next version from a current version.
// `kind` is patch/minor/major/stable or a prerelease channel
// (alpha/beta/rc). `options.core` starts a new prerelease series on an
// explicit stable core (required when the current version is stable).
export function nextVersion(current, kind, options = {}) {
  const parsed = parseSemver(current);
  if (!parsed) throw new Error(`invalid current version: ${current}`);

  if (kind === "patch" || kind === "minor" || kind === "major") {
    if (parsed.prerelease) {
      throw new Error(
        `current version ${current} is a prerelease; use "stable" to finalize it before bumping ${kind}`,
      );
    }
    if (kind === "patch") return formatSemver({ ...parsed, patch: parsed.patch + 1 });
    if (kind === "minor") {
      return formatSemver({ ...parsed, minor: parsed.minor + 1, patch: 0 });
    }
    return formatSemver({ ...parsed, major: parsed.major + 1, minor: 0, patch: 0 });
  }

  if (kind === "stable") {
    if (!parsed.prerelease) {
      throw new Error(`current version ${current} is already stable`);
    }
    return formatSemver({ ...parsed, prerelease: null });
  }

  if (!(kind in CHANNEL_ORDER)) {
    throw new Error(`unknown release kind: ${kind}`);
  }

  if (options.core) {
    const core = parseCore(options.core);
    if (!core) throw new Error(`invalid --core version: ${options.core}`);
    if (
      parsed.prerelease &&
      parsed.major === core.major &&
      parsed.minor === core.minor &&
      parsed.patch === core.patch
    ) {
      return nextPrerelease(current, parsed, kind);
    }
    return `${formatSemver(core)}-${kind}.1`;
  }

  if (!parsed.prerelease) {
    throw new Error(
      `current version ${current} is stable; pass --core <X.Y.Z> to start a ${kind} series`,
    );
  }
  return nextPrerelease(current, parsed, kind);
}

function nextPrerelease(current, parsed, channel) {
  const currentChannel = parsed.prerelease.channel;
  if (CHANNEL_ORDER[channel] < CHANNEL_ORDER[currentChannel]) {
    throw new Error(
      `cannot move from ${currentChannel} to ${channel} in the same release series (${current})`,
    );
  }
  const number =
    channel === currentChannel ? parsed.prerelease.number + 1 : 1;
  return formatSemver({
    ...parsed,
    prerelease: { channel, number },
  });
}

export function workspaceManifestPaths(root) {
  const manifests = ["package.json"];
  for (const group of ["clients", "packages"]) {
    const groupDir = path.join(root, group);
    if (!fs.existsSync(groupDir)) continue;
    const entries = fs
      .readdirSync(groupDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
    for (const name of entries) {
      const rel = path.posix.join(group, name, "package.json");
      if (fs.existsSync(path.join(root, rel))) manifests.push(rel);
    }
  }
  return manifests;
}

// Read and validate all workspace manifests + lockfile versions.
// Returns { ok, version, errors, manifests } without exiting so it is testable.
export function checkWorkspaceVersions(root) {
  const errors = [];
  const manifests = workspaceManifestPaths(root);
  let rootVersion = null;
  for (const rel of manifests) {
    let json;
    try {
      json = JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
    } catch (error) {
      errors.push(`${rel}: cannot read/parse (${error.message})`);
      continue;
    }
    const version = json.version;
    if (typeof version !== "string" || !parseSemver(version)) {
      errors.push(`${rel}: invalid release version "${version}"`);
      continue;
    }
    if (rootVersion === null) rootVersion = version;
    else if (version !== rootVersion) {
      errors.push(`${rel}: version ${version} does not match root ${rootVersion}`);
    }
  }

  if (rootVersion === null) {
    errors.push("root package.json has no valid version");
    return { ok: false, version: null, errors, manifests };
  }

  const lockPath = path.join(root, "package-lock.json");
  if (!fs.existsSync(lockPath)) {
    errors.push("package-lock.json is missing");
  } else {
    try {
      const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      if (lock.version !== rootVersion) {
        errors.push(`package-lock.json version ${lock.version} does not match ${rootVersion}`);
      }
      const rootEntry = lock.packages?.[""];
      if (!rootEntry || rootEntry.version !== rootVersion) {
        errors.push(`package-lock.json packages[""].version does not match ${rootVersion}`);
      }
      for (const rel of manifests.slice(1)) {
        const entry = lock.packages?.[rel];
        if (entry && entry.version !== rootVersion) {
          errors.push(
            `package-lock.json packages["${rel}"].version ${entry.version} does not match ${rootVersion}`,
          );
        }
      }
    } catch (error) {
      errors.push(`package-lock.json: cannot read/parse (${error.message})`);
    }
  }

  return { ok: errors.length === 0, version: rootVersion, errors, manifests };
}

export function checkTagMatchesVersion(version, tag) {
  if (typeof tag !== "string" || !tag.startsWith("v")) {
    return `tag must start with v (got "${tag}")`;
  }
  const expected = `v${version}`;
  if (tag !== expected) {
    return `tag ${tag} does not match package version ${version} (expected ${expected})`;
  }
  return null;
}

function readRootVersion(root) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  return pkg.version;
}

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--tag" || arg === "--root" || arg === "--from" || arg === "--core") {
      const value = argv[i + 1];
      if (!value) throw new Error(`${arg} requires a value`);
      args[arg.slice(2)] = value;
      i += 1;
    } else if (arg === "--help" || arg === "-h") {
      args.help = true;
    } else if (arg.startsWith("--")) {
      throw new Error(`unknown option: ${arg}`);
    } else {
      args._.push(arg);
    }
  }
  return args;
}

function usage() {
  return [
    "Usage:",
    "  node scripts/release_version.mjs check [--tag vX.Y.Z] [--root <dir>]",
    "  node scripts/release_version.mjs next <patch|minor|major|stable|alpha|beta|rc> [--from <version>] [--core <X.Y.Z>] [--root <dir>]",
  ].join("\n");
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`error: ${error.message}\n${usage()}`);
    process.exit(1);
  }
  if (args.help) {
    console.log(usage());
    return;
  }
  const root = path.resolve(args.root ?? rootFromScript());
  const command = args._[0];
  if (command === "check") {
    const result = checkWorkspaceVersions(root);
    if (args.tag && result.version) {
      const tagError = checkTagMatchesVersion(result.version, args.tag);
      if (tagError) result.errors.push(tagError);
    }
    if (result.errors.length > 0) {
      for (const error of result.errors) console.error(`error: ${error}`);
      process.exit(1);
    }
    console.log(
      `Release version OK: ${result.version} (${result.manifests.length} workspace manifests)`,
    );
    return;
  }
  if (command === "next") {
    const kind = args._[1];
    if (!kind) {
      console.error(`error: missing release kind\n${usage()}`);
      process.exit(1);
    }
    try {
      const current = args.from ?? readRootVersion(root);
      const next = nextVersion(current, kind, { core: args.core });
      console.log(next);
    } catch (error) {
      console.error(`error: ${error.message}`);
      process.exit(1);
    }
    return;
  }
  console.error(`error: missing command\n${usage()}`);
  process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
