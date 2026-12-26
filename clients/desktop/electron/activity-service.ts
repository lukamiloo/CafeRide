// Main-process activity service: lazily opens the local SQLite store, wraps
// every repository call with boundary validation and turns all failures into
// `{ ok: false, error }` results. Nothing here throws to IPC callers or crashes
// the app when the database file is unavailable.
import {
  normalizeActivityListQuery,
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
  type LocalActivityStore,
} from "./local-store";

const UNAVAILABLE_MESSAGE = "Ride history storage is unavailable.";

export class ActivityService {
  private store: LocalActivityStore | null = null;
  private openFailureLogged = false;

  constructor(private readonly dbPath: string = resolveLocalDbPath()) {}

  record(payload: unknown): ActivityRecordResult {
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      const result = store.recordActivity(payload);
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
      const activities = store.listActivities(normalized.value);
      return { ok: true, activities, total: store.countActivities() };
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
      return { ok: true, activity: store.getActivity(id) };
    } catch (error) {
      return this.storageFailure(error);
    }
  }

  stats(): ActivityStatsResult {
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      return { ok: true, stats: store.activityStats() };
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
