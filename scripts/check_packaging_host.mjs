#!/usr/bin/env node
// Platform-specific packaging (and the C++ backend binary staged beside the
// app) must be built on the matching host OS. electron-builder can cross-package
// some targets, but that would embed a backend for the wrong platform/format.
import * as path from "node:path";
import { pathToFileURL } from "node:url";

export const PACKAGING_PLATFORM_NAMES = {
  linux: "Linux",
  darwin: "macOS",
  win32: "Windows",
};

export function packagingHostError(targetPlatform, hostPlatform = process.platform) {
  if (!Object.prototype.hasOwnProperty.call(PACKAGING_PLATFORM_NAMES, targetPlatform)) {
    return (
      `unknown packaging target '${targetPlatform ?? ""}' ` +
      "(expected linux, darwin or win32)"
    );
  }
  if (targetPlatform === hostPlatform) return null;
  const targetName = PACKAGING_PLATFORM_NAMES[targetPlatform];
  const hostName = PACKAGING_PLATFORM_NAMES[hostPlatform] ?? hostPlatform;
  return (
    `packaging for ${targetName} requires a ${targetName} build host ` +
    `(current host: ${hostName}). The C++ backend must be built on the ` +
    "matching OS/architecture and staged before electron-builder runs; use a " +
    `${targetName} machine or CI runner.`
  );
}

function main() {
  const target = (process.argv[2] ?? "").trim();
  const error = packagingHostError(target);
  if (error) {
    process.stderr.write(`error: ${error}\n`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
