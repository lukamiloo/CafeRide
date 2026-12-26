#!/usr/bin/env node
// Generate wire-protocol constants from protocol/spec.json.
//
// Usage:
//   node scripts/gen_protocol.mjs           # write generated files
//   node scripts/gen_protocol.mjs --check   # exit non-zero if files are stale
//
// Zero dependencies; Node ESM.

import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SPEC_PATH = join(ROOT, "protocol", "spec.json");
const CPP_OUT = join(ROOT, "server", "include", "protocol_generated.hpp");
const TS_OUT = join(ROOT, "packages", "core", "src", "protocol.generated.ts");

const BANNER = [
  "AUTO-GENERATED FILE — DO NOT EDIT.",
  "Source: protocol/spec.json",
  "Regenerate: npm run protocol:gen",
  "Check freshness: npm run protocol:check",
];

function readSpec() {
  const spec = JSON.parse(readFileSync(SPEC_PATH, "utf8"));
  // Basic sanity: unique message values and canonical names.
  const seen = new Set();
  for (const [name, msg] of Object.entries(spec.messageTypes)) {
    if (typeof msg.value !== "number") throw new Error(`message ${name} has no numeric value`);
    if (seen.has(msg.value)) throw new Error(`duplicate message value ${msg.value}`);
    seen.add(msg.value);
  }
  return spec;
}

function cppLines(spec) {
  const lines = [];
  for (const b of BANNER) lines.push(`// ${b}`);
  lines.push("#pragma once", "", "#include <cstdint>", "", "namespace caferide {", "");

  const groups = [
    ["Message types (type:u8)", "messageTypes", "uint8_t", true],
    ["Error codes (ERROR payload code:u16)", "errorCodes", "uint16_t", false],
    ["Trainer modes", "trainerModes", "uint8_t", false],
    ["Trainer control states", "trainerControlStates", "uint8_t", false],
    ["Device kinds", "deviceKinds", "uint8_t", false],
    ["Metric codes", "metrics", "uint8_t", false],
    ["Workout statuses", "workoutStatuses", "uint8_t", false],
    ["Workout pause reasons", "workoutPauseReasons", "uint8_t", false],
    ["Workout step modes", "workoutStepModes", "uint8_t", false],
    ["Workout categories", "workoutCategories", "uint8_t", false],
    ["Workout difficulties", "workoutDifficulties", "uint8_t", false],
  ];

  for (const [heading, key, underlying, isMessage] of groups) {
    const entries = spec.enums[key] ?? spec[key];
    if (!entries) throw new Error(`spec is missing ${key}`);
    lines.push(`// ---- ${heading} ${"-".repeat(Math.max(1, 66 - heading.length))}`);
    lines.push(`enum : ${underlying} {`);
    for (const [name, entry] of Object.entries(entries)) {
      const value = typeof entry === "number" ? entry : entry.value;
      const description = typeof entry === "object" ? entry.description : undefined;
      const suffix = description
        ? ` // ${isMessage ? `${entry.direction}: ` : ""}${description}`
        : "";
      const rendered = isMessage
        ? `0x${value.toString(16).toUpperCase().padStart(2, "0")}`
        : String(value);
      lines.push(`    ${name} = ${rendered},${suffix}`);
    }
    lines.push("};", "");
  }

  lines.push("} // namespace caferide", "");
  return lines.join("\n");
}

function tsLines(spec) {
  const lines = [];
  for (const b of BANNER) lines.push(`// ${b}`);
  lines.push("");

  const groups = [
    ["Message types", spec.messageTypes],
    ["Error codes", spec.enums.errorCodes],
    ["Trainer modes and control states", { ...spec.enums.trainerModes, ...spec.enums.trainerControlStates }],
    ["Device kinds", spec.enums.deviceKinds],
    ["Metric codes", spec.enums.metrics],
    ["Workout statuses and pause reasons", { ...spec.enums.workoutStatuses, ...spec.enums.workoutPauseReasons }],
    ["Workout step modes", spec.enums.workoutStepModes],
    ["Workout categories", spec.enums.workoutCategories],
    ["Workout difficulties", spec.enums.workoutDifficulties],
  ];

  for (const [heading, entries] of groups) {
    lines.push(`// ---- ${heading} ${"-".repeat(Math.max(1, 60 - heading.length))}`);
    for (const [name, entry] of Object.entries(entries)) {
      const value = typeof entry === "number" ? entry : entry.value;
      const isMessage = name.startsWith("MSG_");
      lines.push(
        isMessage
          ? `export const ${name} = 0x${value.toString(16).padStart(2, "0")};`
          : `export const ${name} = ${value};`
      );
    }
    lines.push("");
  }

  const metrics = Object.entries(spec.enums.metrics);
  lines.push("// ---- Metric display metadata " + "-".repeat(32));
  lines.push("export const METRIC_NAMES: Record<number, string> = {");
  for (const [name, m] of metrics) {
    lines.push(`  [${name}]: ${JSON.stringify(m.name)},`);
  }
  lines.push("};", "");
  lines.push("// Display units. Wire values are SI (m/s, m, kJ); the renderer converts.");
  lines.push("export const METRIC_UNITS: Record<number, string> = {");
  for (const [name, m] of metrics) {
    lines.push(`  [${name}]: ${JSON.stringify(m.unit)},`);
  }
  lines.push("};", "");

  return lines.join("\n");
}

const spec = readSpec();
const outputs = [
  { path: CPP_OUT, content: cppLines(spec) },
  { path: TS_OUT, content: tsLines(spec) },
];

if (process.argv.includes("--check")) {
  const stale = [];
  for (const out of outputs) {
    let actual = null;
    try {
      actual = readFileSync(out.path, "utf8");
    } catch {
      // missing counts as stale
    }
    if (actual !== out.content) stale.push(relative(ROOT, out.path));
  }
  if (stale.length > 0) {
    console.error("Protocol generated files are stale:");
    for (const f of stale) console.error(`  - ${f}`);
    console.error("Run `npm run protocol:gen` (from the repo root) to regenerate them.");
    process.exit(1);
  }
  console.log("Protocol generated files are up to date.");
} else {
  for (const out of outputs) {
    mkdirSync(dirname(out.path), { recursive: true });
    writeFileSync(out.path, out.content);
    console.log(`wrote ${relative(ROOT, out.path)}`);
  }
}
