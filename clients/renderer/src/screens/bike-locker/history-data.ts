// Loads local ride history for Bike Locker through the typed Step 1 IPC bridge.
// Pages the newest-first list up to a sensible cap and reads the database-wide
// lifetime stats; every failure becomes a typed result instead of throwing.
import type {
  ActivityError,
  ActivityStats,
  ActivityStatsResult,
  CaferideActivitiesBridge,
  LocalActivity,
} from "../../../../desktop/electron/activity-contract";

export const HISTORY_PAGE_SIZE = 200;
export const HISTORY_MAX_RIDES = 1000;

export interface HistoryLoadOptions {
  pageSize?: number;
  maxRides?: number;
}

export type HistoryLoadResult =
  | {
      ok: true;
      activities: LocalActivity[];
      total: number;
      // True when the database holds more rides than the loaded cap.
      truncated: boolean;
      stats: ActivityStats | null;
      statsError: string | null;
    }
  | { ok: false; error: ActivityError };

export function localHistoryBridge(): CaferideActivitiesBridge | null {
  if (typeof window === "undefined") return null;
  return window.caferide?.activities ?? null;
}

const UNAVAILABLE_ERROR: ActivityError = {
  code: "unavailable",
  message: "Local ride history is unavailable right now.",
};

async function readStats(
  bridge: CaferideActivitiesBridge,
): Promise<{ stats: ActivityStats | null; error: string | null }> {
  try {
    const result: ActivityStatsResult = await bridge.stats();
    if (result.ok) return { stats: result.stats, error: null };
    return { stats: null, error: result.error.message };
  } catch {
    return { stats: null, error: "Lifetime stats are unavailable." };
  }
}

export async function loadHistoryData(
  bridge: CaferideActivitiesBridge,
  options: HistoryLoadOptions = {},
): Promise<HistoryLoadResult> {
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? HISTORY_PAGE_SIZE));
  const maxRides = Math.max(1, Math.floor(options.maxRides ?? HISTORY_MAX_RIDES));

  // Stats are fetched alongside the list so "All time" stays exact even when
  // the list is capped; a stats failure alone never fails the history view.
  const statsPromise = readStats(bridge);

  const activities: LocalActivity[] = [];
  let total = 0;
  let offset = 0;
  let receivedFirstPage = false;

  try {
    while (activities.length < maxRides) {
      const limit = Math.min(pageSize, maxRides - activities.length);
      const result = await bridge.list({ limit, offset });
      if (!result.ok) return { ok: false, error: result.error };
      const reportedTotal = Number.isFinite(result.total)
        ? Math.max(0, Math.floor(result.total))
        : 0;
      total = receivedFirstPage ? Math.max(total, reportedTotal) : reportedTotal;
      receivedFirstPage = true;
      if (result.activities.length === 0) break;
      activities.push(...result.activities);
      offset += result.activities.length;
      if (offset >= total) break;
    }
  } catch {
    return { ok: false, error: UNAVAILABLE_ERROR };
  }

  total = Math.max(total, activities.length);
  const statsResult = await statsPromise;
  return {
    ok: true,
    activities,
    total,
    truncated: activities.length < total,
    stats: statsResult.stats,
    statsError: statsResult.error,
  };
}
