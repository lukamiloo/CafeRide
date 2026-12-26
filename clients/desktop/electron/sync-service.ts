// Main-process cloud ride sync service. Electron-free and unit-testable with an
// injected cloud client, clock and temp SQLite store; the real Supabase adapter
// lives in sync-client.ts and is wired in sync-runtime.ts.
//
// One pass per trigger:
//   1. upload due local rides owned by the signed-in rider (upsert by UUID,
//      per-ride retry/backoff through sync_queue, race-safe state updates);
//   2. download the rider's own cloud summaries (paginated, RLS-scoped) and
//      merge them into SQLite with deterministic rules.
// Only one pass runs at a time per session; a change of account bumps a
// generation so an in-flight pass can never write to local state afterwards.
// Tokens, raw server errors and PII never leave this module (logs are generic
// codes, stored last_error is a short tag, status carries generic messages).
import { normalizeUuid, type LocalActivity } from "./activity-contract";
import type { LocalActivityStore } from "./local-store";
import type { SyncState, SyncStatus } from "./sync-contract";
import {
  SYNC_BACKOFF_BASE_MS,
  SYNC_BACKOFF_MAX_MS,
  SYNC_FOCUS_THROTTLE_MS,
  SYNC_MAX_CLOUD_ACTIVITIES,
  SYNC_MAX_UPLOAD_ATTEMPTS,
  SYNC_MAX_UPLOADS_PER_RUN,
  SYNC_PAGE_SIZE,
  SYNC_POLL_INTERVAL_MS,
  classifySyncError,
  computeBackoffMs,
  mapCloudActivityRow,
  mapLocalActivityToCloud,
  type CloudActivityUpsertRow,
  type MappedCloudActivity,
} from "./sync-mapping";

export interface SyncCloudErrorShape {
  message?: string | null;
  code?: string | null;
  status?: number | null;
}

export interface SyncUpsertResponse {
  data?: Array<{ id?: unknown; updated_at?: unknown }> | null;
  error: unknown | null;
}

export interface SyncListResponse {
  data?: unknown[] | null;
  error: unknown | null;
}

// Minimal cloud surface the sync service needs. The real implementation wraps
// the authenticated @supabase/supabase-js client (see createSupabaseSyncClient).
export interface SyncCloudClient {
  upsertActivities(rows: CloudActivityUpsertRow[]): Promise<SyncUpsertResponse>;
  listActivitiesPage(params: {
    userId: string;
    limit: number;
    offset: number;
  }): Promise<SyncListResponse>;
}

export interface SyncAuthState {
  configured: boolean;
  status: "unavailable" | "signed_out" | "signed_in";
  userId: string | null;
}

export type SyncRunOutcome = "none" | "success" | "retrying" | "failed";

export interface SyncStatusDerivationInput {
  configured: boolean;
  signedIn: boolean;
  running: boolean;
  pendingCount: number;
  failedCount: number;
  outcome: SyncRunOutcome;
}

// Pure status state machine:
//   signed out / unconfigured -> idle
//   pass in flight            -> syncing
//   failed ride/pass          -> error (manual retry resets failed rides)
//   transient failure/pending -> offline (automatic retry scheduled)
//   clean successful pass     -> synced
export function deriveSyncState(input: SyncStatusDerivationInput): SyncState {
  if (!input.configured || !input.signedIn) return "idle";
  if (input.running) return "syncing";
  if (input.failedCount > 0 || input.outcome === "failed") return "error";
  if (input.outcome === "retrying") return "offline";
  if (input.pendingCount > 0) return "idle";
  if (input.outcome === "success") return "synced";
  return "idle";
}

export function deriveSyncError(
  state: SyncState,
  input: { failedCount: number },
): string | null {
  if (state === "error") {
    return input.failedCount > 0
      ? "Some rides couldn't be uploaded."
      : "Couldn't sync with the cloud.";
  }
  if (state === "offline") return "Can't reach the cloud right now. We'll retry automatically.";
  return null;
}

export interface SyncServiceOptions {
  store: LocalActivityStore;
  getClient: () => SyncCloudClient | null;
  now?: () => number;
  log?: (message: string) => void;
  onStatusChange?: (status: SyncStatus) => void;
  pageSize?: number;
  maxCloudActivities?: number;
  maxUploadsPerRun?: number;
  maxAttempts?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  pollIntervalMs?: number;
  focusThrottleMs?: number;
  // Floor for timer-driven retries (keeps a broken local queue from tight-looping).
  minRetryDelayMs?: number;
}

interface TimerHandle {
  unref?: () => void;
}

function unrefTimer(timer: ReturnType<typeof setTimeout>): void {
  (timer as unknown as TimerHandle).unref?.();
}

function safePositiveInt(value: number | undefined, fallback: number, min = 1): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.floor(value));
}

function readServerUpdatedAt(data: unknown, activityId: string): string | null {
  if (!Array.isArray(data)) return null;
  const wanted = activityId.toLowerCase();
  let fallback: string | null = null;
  for (const entry of data) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as { id?: unknown; updated_at?: unknown };
    if (typeof record.updated_at !== "string") continue;
    const ms = Date.parse(record.updated_at);
    if (!Number.isFinite(ms)) continue;
    const iso = new Date(ms).toISOString();
    if (typeof record.id === "string" && record.id.toLowerCase() === wanted) return iso;
    if (fallback === null) fallback = iso;
  }
  return fallback;
}

export class SyncService {
  private readonly store: LocalActivityStore;
  private readonly getClient: () => SyncCloudClient | null;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private readonly onStatusChange?: (status: SyncStatus) => void;
  private readonly pageSize: number;
  private readonly maxCloudActivities: number;
  private readonly maxUploadsPerRun: number;
  private readonly maxAttempts: number;
  private readonly backoffBaseMs: number;
  private readonly backoffMaxMs: number;
  private readonly pollIntervalMs: number;
  private readonly focusThrottleMs: number;
  private readonly minRetryDelayMs: number;

  private configured = false;
  private signedIn = false;
  private currentUserId: string | null = null;
  private sessionGeneration = 0;

  private running = false;
  private runPromise: Promise<void> | null = null;
  private rerunRequested = false;
  private manualResetRequested = false;
  private outcome: SyncRunOutcome = "none";
  private lastRunAt: string | null = null;

  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private lastRunFinishedMs = 0;
  private lastPublishedKey = "";
  private disposed = false;

  constructor(options: SyncServiceOptions) {
    this.store = options.store;
    this.getClient = options.getClient;
    this.now = options.now ?? (() => Date.now());
    this.log = options.log ?? (() => {});
    this.onStatusChange = options.onStatusChange;
    this.pageSize = safePositiveInt(options.pageSize, SYNC_PAGE_SIZE);
    this.maxCloudActivities = safePositiveInt(options.maxCloudActivities, SYNC_MAX_CLOUD_ACTIVITIES);
    this.maxUploadsPerRun = safePositiveInt(options.maxUploadsPerRun, SYNC_MAX_UPLOADS_PER_RUN);
    this.maxAttempts = safePositiveInt(options.maxAttempts, SYNC_MAX_UPLOAD_ATTEMPTS);
    this.backoffBaseMs = safePositiveInt(options.backoffBaseMs, SYNC_BACKOFF_BASE_MS, 0);
    this.backoffMaxMs = safePositiveInt(options.backoffMaxMs, SYNC_BACKOFF_MAX_MS, 0);
    this.pollIntervalMs =
      typeof options.pollIntervalMs === "number" && Number.isFinite(options.pollIntervalMs)
        ? Math.max(0, Math.floor(options.pollIntervalMs))
        : SYNC_POLL_INTERVAL_MS;
    this.focusThrottleMs = safePositiveInt(options.focusThrottleMs, SYNC_FOCUS_THROTTLE_MS, 0);
    this.minRetryDelayMs = safePositiveInt(options.minRetryDelayMs, 2000, 0);
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  // ---- Public API ----------------------------------------------------------

  getStatus(): SyncStatus {
    let pendingCount = 0;
    let failedCount = 0;
    let lastSyncedAt: string | null = null;
    try {
      const counts =
        this.signedIn && this.currentUserId
          ? this.store.syncCountsForUser(this.currentUserId)
          : this.store.syncCountsForGuest();
      pendingCount = counts.pending;
      failedCount = counts.failed;
      if (this.signedIn && this.currentUserId) {
        lastSyncedAt = this.store.latestSyncedAt(this.currentUserId);
      }
    } catch {
      // A broken local store must never crash status reads.
    }
    const state = deriveSyncState({
      configured: this.configured,
      signedIn: this.signedIn,
      running: this.running,
      pendingCount,
      failedCount,
      outcome: this.outcome,
    });
    return {
      configured: this.configured,
      signedIn: this.signedIn,
      state,
      pendingCount,
      failedCount,
      lastSyncedAt,
      lastRunAt: this.signedIn ? this.lastRunAt : null,
      lastError: deriveSyncError(state, { failedCount }),
    };
  }

  // Called synchronously from the auth state broadcast. Claims guest rides for
  // a newly signed-in rider, stops timers on sign-out and starts a pass on
  // sign-in. Never throws.
  applyAuthState(state: SyncAuthState): void {
    if (this.disposed) return;
    const configured = state.configured === true && state.status !== "unavailable";
    const userId =
      state.status === "signed_in" ? normalizeUuid(state.userId ?? "") : null;
    const signedIn = configured && userId !== null;
    if (
      configured === this.configured &&
      signedIn === this.signedIn &&
      (signedIn ? userId : null) === this.currentUserId
    ) {
      return;
    }
    // Abandon anything in flight for the previous session: its generation no
    // longer matches, so it can never write to local state.
    this.sessionGeneration += 1;
    this.clearTimers();
    this.running = false;
    this.runPromise = null;
    this.rerunRequested = false;
    this.manualResetRequested = false;
    this.outcome = "none";
    this.lastRunAt = null;
    this.configured = configured;
    this.signedIn = signedIn;
    this.currentUserId = signedIn ? userId : null;

    if (signedIn && userId) {
      try {
        const claimed = this.store.claimGuestActivitiesForUser(userId, this.nowIso());
        if (claimed.length > 0) this.log(`claimed ${claimed.length} local ride(s)`);
      } catch {
        this.log("guest ride claim failed");
      }
      try {
        this.store.cleanupSyncQueue();
      } catch {
        this.log("sync queue cleanup failed");
      }
    }
    this.publishStatus(true);
    if (signedIn) void this.kick(false);
  }

  // Called after a ride is recorded locally; coalesces into the current pass or
  // starts a new one when signed in.
  notifyLocalActivityRecorded(): void {
    if (this.disposed || !this.signedIn) return;
    if (this.runPromise) {
      this.rerunRequested = true;
      return;
    }
    void this.kick(false);
  }

  // Window-focus trigger, throttled so alt-tabbing does not poll the server.
  notifyWindowFocus(): void {
    if (this.disposed || !this.signedIn || this.running) return;
    if (this.now() - this.lastRunFinishedMs < this.focusThrottleMs) return;
    void this.kick(false);
  }

  // Manual "Sync now": revives failed rides, clears retry backoff for pending
  // rides and resolves once every queued pass has finished. Never rejects.
  async syncNow(): Promise<SyncStatus> {
    if (this.disposed || !this.signedIn) {
      this.publishStatus(true);
      return this.getStatus();
    }
    try {
      await this.kick(true);
    } catch {
      this.log("manual sync failed unexpectedly");
    }
    return this.getStatus();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.sessionGeneration += 1;
    this.clearTimers();
    this.runPromise = null;
    this.running = false;
  }

  // ---- Pass orchestration --------------------------------------------------

  private isCurrent(generation: number, userId: string): boolean {
    return (
      !this.disposed &&
      generation === this.sessionGeneration &&
      this.signedIn &&
      this.currentUserId === userId
    );
  }

  private kick(manual: boolean): Promise<void> {
    if (this.disposed || !this.signedIn || !this.currentUserId) return Promise.resolve();
    if (this.runPromise) {
      // In-flight guard: never overlap passes. A manual sync only asks for a
      // follow-up pass when failed rides need reviving; otherwise waiting for
      // the pass already in flight is enough.
      if (manual && !this.manualResetRequested) {
        let failed = 0;
        try {
          failed = this.currentUserId
            ? this.store.syncCountsForUser(this.currentUserId).failed
            : 0;
        } catch {
          failed = 0;
        }
        if (failed > 0) {
          this.manualResetRequested = true;
          this.rerunRequested = true;
        }
      }
      return this.runPromise;
    }
    this.clearTimers();
    this.running = true;
    if (manual) this.manualResetRequested = true;
    const generation = this.sessionGeneration;
    const userId = this.currentUserId;
    this.publishStatus(true);

    const run = (async (): Promise<void> => {
      for (;;) {
        if (this.disposed || generation !== this.sessionGeneration) return;
        if (!this.signedIn || this.currentUserId !== userId) return;
        const manualPass = this.manualResetRequested;
        this.manualResetRequested = false;
        this.rerunRequested = false;
        if (manualPass) {
          try {
            const revived = this.store.resetFailedUploadsForUser(userId, this.nowIso());
            if (revived > 0) this.log(`retrying ${revived} failed ride(s)`);
          } catch {
            this.log("failed ride reset skipped");
          }
        }
        await this.runOnce(userId, generation);
        if (this.disposed || generation !== this.sessionGeneration) return;
        if (!this.rerunRequested && !this.manualResetRequested) return;
      }
    })();

    const tracker: { promise: Promise<void> | null } = { promise: null };
    const tracked = run.finally(() => {
      if (this.disposed || generation !== this.sessionGeneration) return;
      if (this.runPromise === tracker.promise) this.runPromise = null;
      this.running = false;
      this.lastRunFinishedMs = this.now();
      this.publishStatus(true);
      this.scheduleTimers();
    });
    tracker.promise = tracked;
    this.runPromise = tracked;
    return tracked;
  }

  private async runOnce(userId: string, generation: number): Promise<void> {
    let sawTransient = false;
    let sawPermanent = false;
    let client: SyncCloudClient | null = null;
    try {
      client = this.getClient();
    } catch {
      client = null;
    }
    if (!client) {
      if (!this.isCurrent(generation, userId)) return;
      this.outcome = "retrying";
      return;
    }

    // ---- 1. Upload due local rides (oldest first) --------------------------
    let due: Array<{ activity: LocalActivity; attempts: number }> = [];
    try {
      due = this.store.listDueUploads(userId, this.nowIso(), this.maxUploadsPerRun);
    } catch {
      this.log("upload queue read failed");
      sawPermanent = true;
    }
    if (due.length >= this.maxUploadsPerRun) this.rerunRequested = true;

    for (const item of due) {
      if (!this.isCurrent(generation, userId)) return;
      const mapped = mapLocalActivityToCloud(item.activity, userId);
      if (!mapped.ok) {
        try {
          this.store.recordUploadFailure({
            userId,
            activityId: item.activity.id,
            expectedUpdatedAt: item.activity.updatedAt,
            attempts: item.attempts + 1,
            nextAttemptAt: null,
            lastError: "invalid",
            failed: true,
            nowIso: this.nowIso(),
          });
        } catch {
          this.log("upload state update failed");
        }
        this.log(`ride rejected locally (${mapped.reason})`);
        sawPermanent = true;
        this.publishStatus();
        continue;
      }

      let response: SyncUpsertResponse;
      try {
        response = await client.upsertActivities([mapped.row]);
      } catch (error) {
        response = { data: null, error };
      }
      if (!this.isCurrent(generation, userId)) return;

      try {
        if (!response.error) {
          const cloudUpdatedAt =
            readServerUpdatedAt(response.data, item.activity.id) ?? this.nowIso();
          const applied = this.store.completeActivityUpload(
            userId,
            item.activity.id,
            item.activity.updatedAt,
            this.nowIso(),
            cloudUpdatedAt,
          );
          if (!applied) this.rerunRequested = true;
        } else {
          const info = classifySyncError(response.error);
          const attempts = item.attempts + 1;
          const permanent = info.kind === "permanent";
          const failed = permanent || attempts >= this.maxAttempts;
          const nextAttemptAt = failed
            ? null
            : new Date(
                this.now() +
                  computeBackoffMs(attempts, this.backoffBaseMs, this.backoffMaxMs),
              ).toISOString();
          const recorded = this.store.recordUploadFailure({
            userId,
            activityId: item.activity.id,
            expectedUpdatedAt: item.activity.updatedAt,
            attempts,
            nextAttemptAt,
            lastError: info.tag,
            failed,
            nowIso: this.nowIso(),
          });
          if (recorded === "superseded") this.rerunRequested = true;
          if (failed) sawPermanent = true;
          else sawTransient = true;
          this.log(`ride upload failed (${info.tag}, ${permanent ? "permanent" : failed ? "gave up" : "will retry"})`);
        }
      } catch {
        this.log("upload state update failed");
        sawPermanent = true;
      }
      this.publishStatus();
    }

    // ---- 2. Download + merge the rider's cloud summaries --------------------
    const download = await this.downloadAndMerge(client, userId, generation);
    if (download.aborted) return;
    if (download.transient) sawTransient = true;
    if (download.permanent) sawPermanent = true;
    if (!this.isCurrent(generation, userId)) return;

    let counts = { pending: 0, failed: 0 };
    try {
      counts = this.store.syncCountsForUser(userId);
    } catch {
      this.log("sync counts unavailable");
      sawPermanent = true;
    }
    if (!this.isCurrent(generation, userId)) return;
    if (counts.failed > 0 || sawPermanent) {
      this.outcome = "failed";
    } else if (sawTransient || counts.pending > 0) {
      this.outcome = "retrying";
    } else {
      this.outcome = "success";
      this.lastRunAt = this.nowIso();
    }
  }

  private async downloadAndMerge(
    client: SyncCloudClient,
    userId: string,
    generation: number,
  ): Promise<{ aborted?: boolean; transient: boolean; permanent: boolean }> {
    let transient = false;
    let permanent = false;
    let offset = 0;
    let fetched = 0;
    while (fetched < this.maxCloudActivities) {
      if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
      const limit = Math.min(this.pageSize, this.maxCloudActivities - fetched);
      let page: SyncListResponse;
      try {
        page = await client.listActivitiesPage({ userId, limit, offset });
      } catch (error) {
        page = { data: null, error };
      }
      if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
      if (page.error) {
        const info = classifySyncError(page.error);
        if (info.kind === "transient") transient = true;
        else permanent = true;
        this.log(`cloud ride download failed (${info.tag})`);
        break;
      }
      const rows = Array.isArray(page.data) ? page.data : [];
      const mapped: MappedCloudActivity[] = [];
      let skipped = 0;
      for (const row of rows) {
        const result = mapCloudActivityRow(row, userId);
        if (result.ok) mapped.push(result.activity);
        else skipped += 1;
      }
      if (skipped > 0) this.log(`skipped ${skipped} unreadable cloud ride row(s)`);
      if (mapped.length > 0) {
        try {
          const merged = this.store.mergeCloudActivities(userId, mapped, this.nowIso());
          if (merged.inserted + merged.updated + skipped > 0) {
            this.log(
              `merged cloud rides: ${merged.inserted} new, ${merged.updated} updated, ${merged.unchanged} unchanged, ${merged.skipped + skipped} skipped`,
            );
          }
        } catch {
          this.log("cloud ride merge failed");
          permanent = true;
          break;
        }
        if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
        this.publishStatus();
      }
      fetched += rows.length;
      offset += rows.length;
      if (rows.length === 0 || rows.length < limit) break;
    }
    return { transient, permanent };
  }

  // ---- Status broadcast + timers -------------------------------------------

  private publishStatus(force = false): void {
    if (this.disposed) return;
    const status = this.getStatus();
    const key = JSON.stringify(status);
    if (!force && key === this.lastPublishedKey) return;
    this.lastPublishedKey = key;
    try {
      this.onStatusChange?.(status);
    } catch {
      // A broken listener must never break sync.
    }
  }

  private clearTimers(): void {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.pollTimer !== null) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
  }

  private scheduleTimers(): void {
    this.clearTimers();
    if (this.disposed || !this.signedIn || !this.currentUserId) return;
    const generation = this.sessionGeneration;
    const userId = this.currentUserId;
    let next: { pending: number; immediate: boolean; earliest: string | null } | null = null;
    try {
      next = this.store.nextPendingUpload(userId);
    } catch {
      next = null;
    }
    if (next && next.pending > 0) {
      let delay = this.minRetryDelayMs;
      if (!next.immediate && next.earliest !== null) {
        const dueMs = Date.parse(next.earliest);
        if (Number.isFinite(dueMs)) delay = Math.max(this.minRetryDelayMs, dueMs - this.now());
      }
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        if (this.isCurrent(generation, userId)) void this.kick(false);
      }, delay);
      unrefTimer(this.retryTimer);
    }
    if (this.pollIntervalMs > 0) {
      this.pollTimer = setTimeout(() => {
        this.pollTimer = null;
        if (this.isCurrent(generation, userId)) void this.kick(false);
      }, this.pollIntervalMs);
      unrefTimer(this.pollTimer);
    }
  }
}
