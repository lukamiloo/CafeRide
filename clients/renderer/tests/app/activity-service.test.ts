import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  normalizeActivityListQuery,
  normalizeActivitySummaryInput,
  type ActivitySummaryInput,
} from "../../../desktop/electron/activity-contract";
import { ActivityService } from "../../../desktop/electron/activity-service";

const tempDirs: string[] = [];
const services: ActivityService[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-activity-service-"));
  tempDirs.push(dir);
  return dir;
}

function makeService(dbPath: string): ActivityService {
  const service = new ActivityService(dbPath);
  services.push(service);
  return service;
}

afterEach(() => {
  while (services.length > 0) {
    try {
      services.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

function input(overrides: Partial<ActivitySummaryInput> = {}): ActivitySummaryInput {
  return {
    id: randomUUID(),
    startedAt: "2026-12-02T09:00:00.000Z",
    endedAt: "2026-12-02T09:20:00.000Z",
    durationS: 1200,
    distanceM: 8000,
    elevationGainM: 40,
    avgPowerW: 175,
    maxPowerW: 400,
    avgHrBpm: 138,
    maxHrBpm: 165,
    avgCadenceRpm: 85,
    maxCadenceRpm: 105,
    avgSpeedMps: 6.66,
    maxSpeedMps: 9.1,
    summary: { kind: "workout", completed: true },
    ...overrides,
  };
}

describe("activity contract normalization", () => {
  it("canonicalizes a complete summary and drops unknown/extra fields", () => {
    const result = normalizeActivitySummaryInput({
      ...input(),
      startedAt: "2026-12-02T09:00:00+02:00",
      workoutName: "  Sweet Spot  ",
      source: "spoofed",
      uploadState: "synced",
      userId: "someone",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.startedAt).toBe("2026-12-02T07:00:00.000Z");
    expect(result.value.workoutName).toBe("Sweet Spot");
    expect(result.value.avgPowerW).toBe(175);
    expect(result.value).not.toHaveProperty("source");
    expect(result.value).not.toHaveProperty("uploadState");
    expect(result.value).not.toHaveProperty("userId");
    expect(result.value.id).toBe(result.value.id.toLowerCase());
  });

  it("treats optional metrics as null, not zero, when omitted", () => {
    const result = normalizeActivitySummaryInput({
      id: randomUUID(),
      startedAt: "2026-12-02T09:00:00.000Z",
      endedAt: "2026-12-02T09:20:00.000Z",
      durationS: 1200,
      distanceM: 0,
      elevationGainM: 0,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      avgPowerW: null,
      maxPowerW: null,
      avgHrBpm: null,
      maxHrBpm: null,
      avgCadenceRpm: null,
      maxCadenceRpm: null,
      avgSpeedMps: null,
      maxSpeedMps: null,
      calories: null,
      tssLoad: null,
      workoutId: null,
      workoutName: null,
      routeId: null,
      routeName: null,
      gearId: null,
      summary: {},
    });
  });

  it("rejects invalid summaries at the boundary", () => {
    for (const bad of [
      { ...input(), id: "nope" },
      { ...input(), durationS: -1 },
      { ...input(), distanceM: Number.NaN },
      { ...input(), avgPowerW: 99_999 },
      { ...input(), avgHrBpm: 0 },
      { ...input(), maxHrBpm: 301 },
      { ...input(), routeName: "x".repeat(201) },
      { ...input(), gearId: "gear-1" },
      { ...input(), summary: "not-an-object" },
      { ...input(), summary: { big: "x".repeat(20_000) } },
      { ...input(), startedAt: "not-a-date" },
    ]) {
      const result = normalizeActivitySummaryInput(bad);
      expect(result.ok, JSON.stringify(bad).slice(0, 120)).toBe(false);
    }
  });

  it("clamps list queries into a safe page window", () => {
    expect(normalizeActivityListQuery(undefined)).toEqual({
      ok: true,
      value: { limit: 50, offset: 0 },
    });
    expect(normalizeActivityListQuery({ limit: 9999, offset: 12.9 })).toEqual({
      ok: true,
      value: { limit: 200, offset: 12 },
    });
    expect(normalizeActivityListQuery({ limit: 0, offset: -2 }).ok).toBe(true);
    expect(normalizeActivityListQuery({ limit: "10" }).ok).toBe(false);
    expect(normalizeActivityListQuery({ offset: Number.POSITIVE_INFINITY }).ok).toBe(false);
    expect(normalizeActivityListQuery([]).ok).toBe(false);
  });
});

describe("ActivityService IPC result isolation", () => {
  it("records, lists, gets and aggregates through typed result objects", () => {
    const service = makeService(path.join(tempDir(), "data", "ride-history.db"));
    const first = input({ startedAt: "2026-12-01T10:00:00.000Z", endedAt: "2026-12-01T10:30:00.000Z" });
    const second = input({ startedAt: "2026-12-02T10:00:00.000Z", endedAt: "2026-12-02T10:30:00.000Z" });

    const recorded = service.record(first);
    expect(recorded).toMatchObject({ ok: true, created: true });
    const duplicate = service.record({ ...first, distanceM: 8500 });
    expect(duplicate).toMatchObject({ ok: true, created: false });

    const listed = service.list({ limit: 10, offset: 0 });
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.total).toBe(1);
      expect(listed.activities[0].distanceM).toBe(8500);
    }

    service.record(second);
    const page = service.list({ limit: 1, offset: 0 });
    expect(page.ok && page.activities[0].startedAt).toBe("2026-12-02T10:00:00.000Z");

    const fetched = service.get(first.id);
    expect(fetched.ok).toBe(true);
    if (fetched.ok) expect(fetched.activity?.id).toBe(first.id);
    const missing = service.get(randomUUID());
    expect(missing).toEqual({ ok: true, activity: null });

    const stats = service.stats();
    expect(stats).toMatchObject({
      ok: true,
      stats: {
        activityCount: 2,
        totalDurationS: 2400,
        totalDistanceM: 16500,
        totalElevationGainM: 80,
      },
    });
  });

  it("returns typed errors instead of throwing for invalid payloads", () => {
    const service = makeService(path.join(tempDir(), "ride-history.db"));
    const recorded = service.record({ id: "not-a-uuid" });
    expect(recorded).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(service.record(null)).toMatchObject({ ok: false, error: { code: "invalid_input" } });

    const listed = service.list({ limit: "nope" });
    expect(listed).toMatchObject({ ok: false, error: { code: "invalid_input" } });
    expect(service.get("not-a-uuid")).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
  });

  it("degrades safely when the database path cannot be opened", () => {
    const dir = tempDir();
    const blockingFile = path.join(dir, "not-a-directory");
    writeFileSync(blockingFile, "x");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const service = makeService(path.join(blockingFile, "nested", "ride-history.db"));

    expect(service.record(input())).toMatchObject({
      ok: false,
      error: { code: "unavailable" },
    });
    expect(service.list()).toMatchObject({ ok: false, error: { code: "unavailable" } });
    expect(service.get(randomUUID())).toMatchObject({
      ok: false,
      error: { code: "unavailable" },
    });
    expect(service.stats()).toMatchObject({ ok: false, error: { code: "unavailable" } });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    service.close();
    service.close();
  });
});
