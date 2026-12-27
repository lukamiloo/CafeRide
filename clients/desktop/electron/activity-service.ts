// Main-process activity service: lazily opens the local SQLite store, wraps
// every repository call with boundary validation and turns all failures into
// `{ ok: false, error }` results. Nothing here throws to IPC callers or crashes
// the app when the database file is unavailable.
import {
  normalizeActivityListQuery,
  normalizeActivitySummaryInput,
  normalizeUuid,
  type ActivityError,
  type ActivityGetResult,
  type ActivityListResult,
  type ActivityRecordResult,
  type ActivityStatsResult,
} from "./activity-contract";
import {
  isLocalStoreValidationError,
  openLocalActivityStore,
  resolveLocalDbPath,
  type ActivityViewer,
  type LocalActivityStore,
} from "./local-store";

const UNAVAILABLE_MESSAGE = "Ride history storage is unavailable.";

export class ActivityService {
  private store: LocalActivityStore | null = null;
  private openFailureLogged = false;
  // Main-process account scope: null = signed out (local recordings only),
  // uuid = signed in as that account. Updated synchronously from auth changes
  // so History/stats never show another account's rides or cloud cache.
  private viewerUserId: string | null = null;

  constructor(private readonly dbPath: string = resolveLocalDbPath()) {}

  setViewer(userId: string | null): void {
    this.viewerUserId = typeof userId === "string" && userId.length > 0 ? userId : null;
  }

  getViewer(): ActivityViewer {
    return { userId: this.viewerUserId };
  }

  record(payload: unknown): ActivityRecordResult {
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      const normalized = normalizeActivitySummaryInput(payload);
      if (!normalized.ok) return this.invalid(normalized.error);
      const input = normalized.value;
      // New rides inherit the current default gear of the rider's scope (the
      // signed-in account's default, or the guest default while signed out).
      // An explicit gearId in the summary is kept only when that gear is
      // visible in the rider's scope; foreign/unknown/deleted ids are dropped
      // so untrusted renderer payloads cannot link across accounts.
      let gearId: string | null = input.gearId ?? null;
      if (gearId === null) {
        gearId = store.getDefaultGear(this.getViewer())?.id ?? null;
      } else if (!store.getGear(gearId, this.getViewer())) {
        gearId = null;
      }
      const result = store.recordActivity(
        { ...input, gearId },
        { userId: this.viewerUserId },
      );
      return { ok: true, activity: result.activity, created: result.created };
    } catch (error) {
      return this.storageFailure(error);
    }
  }

  list(query?: unknown): ActivityListResult {
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      const normalized = normalizeActivityListQuery(query);
      if (!normalized.ok) return this.invalid(normalized.error);
      const viewer = this.getViewer();
      const activities = store.listActivities(normalized.value, viewer);
      return { ok: true, activities, total: store.countActivities(viewer) };
    } catch (error) {
      return this.storageFailure(error);
    }
  }

  get(id: unknown): ActivityGetResult {
    if (typeof id !== "string" || normalizeUuid(id) === null) {
      return this.invalid("Activity id must be a UUID.");
    }
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      return { ok: true, activity: store.getActivity(id, this.getViewer()) };
    } catch (error) {
      return this.storageFailure(error);
    }
  }

  stats(): ActivityStatsResult {
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      return { ok: true, stats: store.activityStats(this.getViewer()) };
    } catch (error) {
      return this.storageFailure(error);
    }
  }

  close(): void {
    const store = this.store;
    this.store = null;
    if (!store) return;
    try {
      store.close();
    } catch {
      // Closing on quit is best-effort.
    }
  }

  private ensureStore(): LocalActivityStore | null {
    if (this.store) return this.store;
    try {
      this.store = openLocalActivityStore(this.dbPath);
      this.openFailureLogged = false;
      return this.store;
    } catch (error) {
      if (!this.openFailureLogged) {
        this.openFailureLogged = true;
        console.error("[caferide] local ride history unavailable:", error);
      }
      return null;
    }
  }

  private invalid(message: string): { ok: false; error: ActivityError } {
    return { ok: false, error: { code: "invalid_input", message } };
  }

  private unavailable(): { ok: false; error: ActivityError } {
    return { ok: false, error: { code: "unavailable", message: UNAVAILABLE_MESSAGE } };
  }

  private storageFailure(error: unknown): { ok: false; error: ActivityError } {
    if (isLocalStoreValidationError(error)) return this.invalid(error.message);
    console.error("[caferide] local ride history error:", error);
    return {
      ok: false,
      error: { code: "storage_error", message: "Ride history could not be updated." },
    };
  }
}
