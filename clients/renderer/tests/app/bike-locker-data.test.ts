import { describe, expect, it, vi } from "vitest";
import type {
  ActivityListQuery,
  ActivityListResult,
  ActivityStats,
  ActivityStatsResult,
  CaferideActivitiesBridge,
  LocalActivity,
} from "../../../desktop/electron/activity-contract";
import {
  HISTORY_MAX_RIDES,
  HISTORY_PAGE_SIZE,
  loadHistoryData,
} from "../../src/screens/bike-locker/history-data";
import { makeActivity } from "./bike-locker-fixtures";

const ZERO_STATS: ActivityStats = {
  activityCount: 0,
  totalDurationS: 0,
  totalDistanceM: 0,
  totalElevationGainM: 0,
  avgPowerW: null,
  avgHeartRateBpm: null,
  maxPowerW: null,
  totalCalories: null,
  totalTssLoad: null,
};

function rides(count: number): LocalActivity[] {
  return Array.from({ length: count }, (_, index) =>
    makeActivity({ id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}` }),
  );
}

function statsResult(stats: ActivityStats = ZERO_STATS): ActivityStatsResult {
  return { ok: true, stats };
}

function makeBridge(options: {
  rides: LocalActivity[];
  total?: number;
  stats?: () => Promise<ActivityStatsResult>;
  onList?: (query: ActivityListQuery | undefined) => ActivityListResult | Promise<ActivityListResult>;
}): CaferideActivitiesBridge {
  return {
    record: vi.fn(),
    get: vi.fn(),
    stats: vi.fn(options.stats ?? (async () => statsResult())),
    list: vi.fn(async (query?: ActivityListQuery) => {
      if (options.onList) return options.onList(query);
      const offset = query?.offset ?? 0;
      const limit = query?.limit ?? HISTORY_PAGE_SIZE;
      return {
        ok: true,
        activities: options.rides.slice(offset, offset + limit),
        total: options.total ?? options.rides.length,
      } as ActivityListResult;
    }),
  };
}

describe("loadHistoryData", () => {
  it("returns an empty history with lifetime stats when there are no rides", async () => {
    const bridge = makeBridge({ rides: [] });
    const result = await loadHistoryData(bridge);
    expect(result).toEqual({
      ok: true,
      activities: [],
      total: 0,
      truncated: false,
      stats: ZERO_STATS,
      statsError: null,
    });
    expect(bridge.list).toHaveBeenCalledTimes(1);
    expect(bridge.list).toHaveBeenCalledWith({ limit: 200, offset: 0 });
    expect(bridge.stats).toHaveBeenCalledTimes(1);
    expect(HISTORY_PAGE_SIZE).toBe(200);
    expect(HISTORY_MAX_RIDES).toBe(1000);
  });

  it("pages newest-first through a history larger than one IPC page", async () => {
    const all = rides(450);
    const bridge = makeBridge({ rides: all });
    const result = await loadHistoryData(bridge);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.activities).toHaveLength(450);
    expect(result.activities[0]?.id).toBe(all[0]?.id);
    expect(result.activities[449]?.id).toBe(all[449]?.id);
    expect(result.total).toBe(450);
    expect(result.truncated).toBe(false);
    expect(bridge.list).toHaveBeenCalledTimes(3);
    expect(bridge.list).toHaveBeenNthCalledWith(1, { limit: 200, offset: 0 });
    expect(bridge.list).toHaveBeenNthCalledWith(2, { limit: 200, offset: 200 });
    // The loader keeps its page size fixed; the final page returns the 50 remaining rows.
    expect(bridge.list).toHaveBeenNthCalledWith(3, { limit: 200, offset: 400 });
  });

  it("stops at the ride cap, reports truncation and asks for no more than the remaining allowance", async () => {
    const bridge = makeBridge({ rides: rides(2300) });
    const result = await loadHistoryData(bridge);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.activities).toHaveLength(HISTORY_MAX_RIDES);
    expect(result.total).toBe(2300);
    expect(result.truncated).toBe(true);
    expect(bridge.list).toHaveBeenCalledTimes(5);
    for (let call = 0; call < 5; call++) {
      expect(bridge.list).toHaveBeenNthCalledWith(call + 1, { limit: 200, offset: call * 200 });
    }
  });

  it("honours custom page and cap options and counts an exact cap as not truncated", async () => {
    const capped = await loadHistoryData(makeBridge({ rides: rides(10) }), {
      pageSize: 2,
      maxRides: 5,
    });
    expect(capped.ok).toBe(true);
    if (capped.ok) {
      expect(capped.activities).toHaveLength(5);
      expect(capped.total).toBe(10);
      expect(capped.truncated).toBe(true);
    }

    const exact = await loadHistoryData(makeBridge({ rides: rides(10) }), {
      pageSize: 5,
      maxRides: 10,
    });
    expect(exact.ok).toBe(true);
    if (exact.ok) {
      expect(exact.activities).toHaveLength(10);
      expect(exact.total).toBe(10);
      expect(exact.truncated).toBe(false);
    }

    const overByOne = await loadHistoryData(makeBridge({ rides: rides(11) }), {
      pageSize: 5,
      maxRides: 10,
    });
    expect(overByOne.ok).toBe(true);
    if (overByOne.ok) {
      expect(overByOne.activities).toHaveLength(10);
      expect(overByOne.total).toBe(11);
      expect(overByOne.truncated).toBe(true);
    }
  });

  it("requests the cap as the final page limit instead of over-fetching", async () => {
    const bridge = makeBridge({ rides: rides(1200) });
    await loadHistoryData(bridge, { pageSize: 400, maxRides: 900 });
    expect(bridge.list).toHaveBeenNthCalledWith(1, { limit: 400, offset: 0 });
    expect(bridge.list).toHaveBeenNthCalledWith(2, { limit: 400, offset: 400 });
    expect(bridge.list).toHaveBeenNthCalledWith(3, { limit: 100, offset: 800 });
  });

  it("returns the IPC error unchanged when the first list page fails", async () => {
    const error = { code: "storage_error" as const, message: "Ride history could not be updated." };
    const bridge = makeBridge({
      rides: [],
      onList: () => ({ ok: false, error }),
    });
    await expect(loadHistoryData(bridge)).resolves.toEqual({ ok: false, error });
  });

  it("fails the whole load when a later page fails instead of showing partial history", async () => {
    const error = { code: "storage_error" as const, message: "Disk is full." };
    const all = rides(250);
    const onList = (query: ActivityListQuery | undefined): ActivityListResult => {
      const offset = query?.offset ?? 0;
      if (offset >= 200) return { ok: false, error };
      return {
        ok: true,
        activities: all.slice(offset, offset + (query?.limit ?? 200)),
        total: all.length,
      };
    };
    const result = await loadHistoryData(makeBridge({ rides: all, onList }));
    expect(result).toEqual({ ok: false, error });
  });

  it("converts a thrown bridge exception into a typed unavailable error", async () => {
    const bridge = makeBridge({
      rides: [],
      onList: () => {
        throw new Error("ipc exploded");
      },
    });
    await expect(loadHistoryData(bridge)).resolves.toEqual({
      ok: false,
      error: { code: "unavailable", message: "Local ride history is unavailable right now." },
    });
  });

  it("keeps history usable when only stats() fails or throws", async () => {
    const failed = await loadHistoryData(
      makeBridge({
        rides: rides(3),
        stats: async () => ({
          ok: false,
          error: { code: "storage_error", message: "Stats unavailable." },
        }),
      }),
    );
    expect(failed.ok).toBe(true);
    if (failed.ok) {
      expect(failed.activities).toHaveLength(3);
      expect(failed.stats).toBeNull();
      expect(failed.statsError).toBe("Stats unavailable.");
    }

    const thrown = await loadHistoryData(
      makeBridge({
        rides: rides(2),
        stats: async () => {
          throw new Error("ipc exploded");
        },
      }),
    );
    expect(thrown.ok).toBe(true);
    if (thrown.ok) {
      expect(thrown.activities).toHaveLength(2);
      expect(thrown.stats).toBeNull();
      expect(thrown.statsError).toBe("Lifetime stats are unavailable.");
    }
  });

  it("passes lifetime stats through alongside a truncated list", async () => {
    const stats: ActivityStats = {
      ...ZERO_STATS,
      activityCount: 1500,
      totalDurationS: 9_000_000,
      totalDistanceM: 42_000_000,
      totalElevationGainM: 300_000,
      avgPowerW: 176.5,
    };
    const result = await loadHistoryData(
      makeBridge({ rides: rides(1500), stats: async () => statsResult(stats) }),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.truncated).toBe(true);
    expect(result.activities).toHaveLength(1000);
    expect(result.total).toBe(1500);
    expect(result.stats).toEqual(stats);
    expect(result.statsError).toBeNull();
  });

  it("handles missing or nonsense totals and empty trailing pages without looping forever", async () => {
    const all = rides(3);
    const bridge = makeBridge({
      rides: all,
      onList: () => ({
        ok: true,
        activities: all,
        total: Number.NaN,
      }),
    });
    const result = await loadHistoryData(bridge);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.activities).toHaveLength(3);
      expect(result.total).toBe(3);
      expect(result.truncated).toBe(false);
    }
    expect(bridge.list).toHaveBeenCalledTimes(1);

    const emptyPageBridge = makeBridge({
      rides: [],
      onList: () => ({ ok: true, activities: [], total: 50 }),
    });
    const emptyPage = await loadHistoryData(emptyPageBridge);
    expect(emptyPage.ok).toBe(true);
    if (emptyPage.ok) {
      expect(emptyPage.activities).toHaveLength(0);
      expect(emptyPage.truncated).toBe(true);
    }
    expect(emptyPageBridge.list).toHaveBeenCalledTimes(1);
  });
});
