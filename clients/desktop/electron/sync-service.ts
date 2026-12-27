// Main-process cloud ride + gear sync service. Electron-free and unit-testable
// with an injected cloud client, clock and temp SQLite store; the real
// Supabase adapter lives in sync-client.ts and is wired in sync-runtime.ts.
//
// One pass per trigger (order matters — gear exists in the cloud before rides
// reference it, and gear is downloaded before rides resolve gear names):
//   1. upload due local gear deletes (tombstones) and gear upserts owned by
//      the signed-in rider (default switches go through set_default_gear RPC);
//   2. download the rider's own cloud gear, merge it and reconcile deletes;
//   3. upload due local rides (upsert by UUID, gear_id only for gear that
//      exists in the cloud, per-ride retry/backoff through sync_queue);
//   4. push best-effort cloud gear mileage snapshots for affected gear;
//   5. download the rider's own cloud summaries (paginated, RLS-scoped) and
//      merge them into SQLite with deterministic rules.
// Only one pass runs at a time per session; a change of account bumps a
// generation so an in-flight pass can never write to local state afterwards.
// Tokens, raw server errors and PII never leave this module (logs are generic
// codes, stored last_error is a short tag, status carries generic messages).
import { normalizeUuid, type LocalActivity, type LocalGear } from "./activity-contract";
import type { DueGearUpload, DueProfileUpload, LocalActivityStore } from "./local-store";
import type { SyncState, SyncStatus } from "./sync-contract";
import {
  GEAR_MILEAGE_MAX_M,
  SYNC_BACKOFF_BASE_MS,
  SYNC_BACKOFF_MAX_MS,
  SYNC_FOCUS_THROTTLE_MS,
  SYNC_MAX_CLOUD_ACTIVITIES,
  SYNC_MAX_CLOUD_GEAR,
  SYNC_MAX_UPLOAD_ATTEMPTS,
  SYNC_MAX_UPLOADS_PER_RUN,
  SYNC_PAGE_SIZE,
  SYNC_POLL_INTERVAL_MS,
  classifySyncError,
  computeBackoffMs,
  mapCloudActivityRow,
  mapCloudGearRow,
  mapCloudProfileRow,
  mapLocalActivityToCloud,
  mapLocalGearToCloud,
  mapLocalProfileToCloud,
  type CloudActivityUpsertRow,
  type CloudGearUpsertRow,
  type CloudProfileUpdateRow,
  type MappedCloudActivity,
  type MappedCloudGear,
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

export interface SyncSingleResponse {
  data?: unknown;
  error: unknown | null;
}

export interface SyncDeleteResponse {
  error: unknown | null;
}

export interface SyncPageParams {
  userId: string;
  limit: number;
  offset: number;
}

export interface SyncGearMileageParams {
  gearId: string;
  userId: string;
  // Derived total mileage snapshot in metres (one decimal).
  mileageM: number;
}

// Minimal cloud surface the sync service needs. The real implementation wraps
// the authenticated @supabase/supabase-js client (see createSupabaseSyncClient).
export interface SyncCloudClient {
  upsertActivities(rows: CloudActivityUpsertRow[]): Promise<SyncUpsertResponse>;
  listActivitiesPage(params: SyncPageParams): Promise<SyncListResponse>;
  upsertGear(rows: CloudGearUpsertRow[]): Promise<SyncUpsertResponse>;
  // public.set_default_gear(p_gear_id): atomically clears the previous default
  // and marks this gear item default (owner-only via RLS).
  setDefaultGear(gearId: string): Promise<SyncSingleResponse>;
  deleteGear(gearId: string, userId: string): Promise<SyncDeleteResponse>;
  listGearPage(params: SyncPageParams): Promise<SyncListResponse>;
  updateGearMileage(params: SyncGearMileageParams): Promise<SyncUpsertResponse>;
  // public.profiles: owner-scoped UPDATE patch returning id/updated_at, plus
  // own-row read (RLS owner select) for last-write-wins download.
  updateProfile(userId: string, row: CloudProfileUpdateRow): Promise<SyncUpsertResponse>;
  getProfile(userId: string): Promise<SyncSingleResponse>;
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
  pendingGearCount?: number;
  failedGearCount?: number;
  pendingProfileCount?: number;
  failedProfileCount?: number;
  outcome: SyncRunOutcome;
}

// Pure status state machine:
//   signed out / unconfigured -> idle
//   pass in flight            -> syncing
//   failed ride/gear/profile/pass -> error (manual retry resets failed items)
//   transient failure/pending -> offline (automatic retry scheduled)
//   clean successful pass     -> synced
export function deriveSyncState(input: SyncStatusDerivationInput): SyncState {
  if (!input.configured || !input.signedIn) return "idle";
  if (input.running) return "syncing";
  const failed =
    input.failedCount + (input.failedGearCount ?? 0) + (input.failedProfileCount ?? 0);
  const pending =
    input.pendingCount + (input.pendingGearCount ?? 0) + (input.pendingProfileCount ?? 0);
  if (failed > 0 || input.outcome === "failed") return "error";
  if (input.outcome === "retrying") return "offline";
  if (pending > 0) return "idle";
  if (input.outcome === "success") return "synced";
  return "idle";
}

export function deriveSyncError(
  state: SyncState,
  input: { failedCount: number; failedGearCount?: number; failedProfileCount?: number },
): string | null {
  if (state === "error") {
    if (input.failedCount > 0) return "Some rides couldn't be uploaded.";
    if ((input.failedGearCount ?? 0) > 0) return "Some gear couldn't be synced.";
    if ((input.failedProfileCount ?? 0) > 0) return "Couldn't sync your rider profile.";
    return "Couldn't sync with the cloud.";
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
  // Called after a profile claim/download changes the active profile row so
  // main can broadcast the hydrated profile to the renderer.
  onProfileChanged?: () => void;
  // Called after a local profile edit uploads cleanly so main can invalidate
  // privacy-dependent caches (e.g. friends leaderboards) immediately.
  onProfileUploaded?: () => void;
  pageSize?: number;
  maxCloudActivities?: number;
  maxCloudGear?: number;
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

// The set_default_gear RPC returns a single composite row; accept either the
// object or a one-row array and read its server updated_at.
function readSingleUpdatedAt(data: unknown): string | null {
  if (Array.isArray(data)) return readServerUpdatedAt(data, "");
  if (typeof data !== "object" || data === null) return null;
  const record = data as { updated_at?: unknown };
  if (typeof record.updated_at !== "string") return null;
  const ms = Date.parse(record.updated_at);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function clampGearMileage(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  const clamped = Math.min(GEAR_MILEAGE_MAX_M, Math.max(0, value));
  return Math.round(clamped * 10) / 10;
}

function earliestIso(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  if (!Number.isFinite(aMs)) return b;
  if (!Number.isFinite(bMs)) return a;
  return aMs <= bMs ? a : b;
}

type GearFailureOutcome = "transient" | "permanent" | "superseded" | "ignored";

export class SyncService {
  private readonly store: LocalActivityStore;
  private readonly getClient: () => SyncCloudClient | null;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private readonly onStatusChange?: (status: SyncStatus) => void;
  private readonly onProfileChanged?: () => void;
  private readonly onProfileUploaded?: () => void;
  private readonly pageSize: number;
  private readonly maxCloudActivities: number;
  private readonly maxCloudGear: number;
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
    this.onProfileChanged = options.onProfileChanged;
    this.onProfileUploaded = options.onProfileUploaded;
    this.pageSize = safePositiveInt(options.pageSize, SYNC_PAGE_SIZE);
    this.maxCloudActivities = safePositiveInt(options.maxCloudActivities, SYNC_MAX_CLOUD_ACTIVITIES);
    this.maxCloudGear = safePositiveInt(options.maxCloudGear, SYNC_MAX_CLOUD_GEAR);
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
    let pendingGearCount = 0;
    let failedGearCount = 0;
    let pendingProfileCount = 0;
    let failedProfileCount = 0;
    let lastSyncedAt: string | null = null;
    try {
      const signedInOwner = this.signedIn && this.currentUserId ? this.currentUserId : null;
      const counts = signedInOwner
        ? this.store.syncCountsForUser(signedInOwner)
        : this.store.syncCountsForGuest();
      pendingCount = counts.pending;
      failedCount = counts.failed;
      const gearCounts = signedInOwner
        ? this.store.gearSyncCountsForUser(signedInOwner)
        : this.store.gearSyncCountsForGuest();
      pendingGearCount = gearCounts.pending;
      failedGearCount = gearCounts.failed;
      const profileCounts = signedInOwner
        ? this.store.profileSyncCountsForUser(signedInOwner)
        : this.store.profileSyncCountsForGuest();
      pendingProfileCount = profileCounts.pending;
      failedProfileCount = profileCounts.failed;
      if (signedInOwner) {
        lastSyncedAt = this.store.latestSyncedAt(signedInOwner);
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
      pendingGearCount,
      failedGearCount,
      pendingProfileCount,
      failedProfileCount,
      outcome: this.outcome,
    });
    return {
      configured: this.configured,
      signedIn: this.signedIn,
      state,
      pendingCount,
      failedCount,
      pendingGearCount,
      failedGearCount,
      pendingProfileCount,
      failedProfileCount,
      lastSyncedAt,
      lastRunAt: this.signedIn ? this.lastRunAt : null,
      lastError: deriveSyncError(state, {
        failedCount,
        failedGearCount,
        failedProfileCount,
      }),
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
        const claimedGear = this.store.claimGuestGearForUser(userId, this.nowIso());
        if (claimedGear.length > 0) this.log(`claimed ${claimedGear.length} guest gear item(s)`);
      } catch {
        this.log("guest gear claim failed");
      }
      try {
        const claimedProfile = this.store.claimGuestProfileForUser(userId, this.nowIso());
        if (claimedProfile) {
          this.log("claimed guest rider profile");
          this.notifyProfileChanged();
        }
      } catch {
        this.log("guest profile claim failed");
      }
      try {
        this.store.cleanupSyncQueue();
        this.store.cleanupGearSyncQueue();
        this.store.cleanupProfileSyncQueue();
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

  // Called after gear is created/edited/deleted locally; same coalescing rules
  // as rides so gear uploads before any ride that links to it.
  notifyLocalGearChanged(): void {
    if (this.disposed || !this.signedIn) return;
    if (this.runPromise) {
      this.rerunRequested = true;
      return;
    }
    void this.kick(false);
  }

  // Called after the rider profile or appearance is saved locally.
  notifyLocalProfileChanged(): void {
    if (this.disposed || !this.signedIn) return;
    if (this.runPromise) {
      this.rerunRequested = true;
      return;
    }
    void this.kick(false);
  }

  private notifyProfileChanged(): void {
    try {
      this.onProfileChanged?.();
    } catch {
      // A broken broadcast listener must never break sync.
    }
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
          if (this.currentUserId) {
            failed =
              this.store.syncCountsForUser(this.currentUserId).failed +
              this.store.gearSyncCountsForUser(this.currentUserId).failed +
              this.store.profileSyncCountsForUser(this.currentUserId).failed;
          }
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
            let revivedGear = 0;
            let revivedProfile = 0;
            try {
              revivedGear = this.store.resetFailedGearForUser(userId, this.nowIso());
            } catch {
              this.log("failed gear reset skipped");
            }
            try {
              revivedProfile = this.store.resetFailedProfileForUser(userId, this.nowIso());
            } catch {
              this.log("failed profile reset skipped");
            }
            if (revived > 0 || revivedGear > 0 || revivedProfile > 0) {
              this.log(
                `retrying ${revived} failed ride(s), ${revivedGear} gear item(s) and ${revivedProfile} profile`,
              );
            }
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

    // ---- 0. Rider profile first: upload dirty, then download/merge --------
    const profileUpload = await this.uploadProfile(client, userId, generation);
    if (profileUpload.aborted) return;
    if (profileUpload.transient) sawTransient = true;
    if (profileUpload.permanent) sawPermanent = true;

    const profileDownload = await this.downloadAndMergeProfile(client, userId, generation);
    if (profileDownload.aborted) return;
    if (profileDownload.transient) sawTransient = true;
    if (profileDownload.permanent) sawPermanent = true;
    if (!this.isCurrent(generation, userId)) return;

    // ---- 1. Gear: pending deletes, then upserts ----------------------------
    const gearPhase = await this.uploadGear(client, userId, generation);
    if (gearPhase.aborted) return;
    if (gearPhase.transient) sawTransient = true;
    if (gearPhase.permanent) sawPermanent = true;

    // ---- 2. Download + merge the rider's gear (before rides) --------------
    const gearDownload = await this.downloadAndMergeGear(client, userId, generation);
    if (gearDownload.aborted) return;
    if (gearDownload.transient) sawTransient = true;
    if (gearDownload.permanent) sawPermanent = true;
    if (!this.isCurrent(generation, userId)) return;

    // Gear ids that exist in the cloud for this rider: uploaded/downloaded and
    // still present, or edited locally but already present from an earlier
    // upload. Rides only ever reference these ids in the cloud.
    const syncedGearIds = new Set<string>();
    try {
      for (const gear of this.store.listGear({ includeRetired: true, viewer: { userId } })) {
        if (gear.deletedAt !== null) continue;
        if (gear.uploadState === "synced" || gear.cloudUpdatedAt !== null) {
          syncedGearIds.add(gear.id);
        }
      }
    } catch {
      this.log("gear list read failed");
      sawPermanent = true;
    }

    // ---- 3. Upload due local rides (oldest first) --------------------------
    let due: Array<{ activity: LocalActivity; attempts: number }> = [];
    try {
      due = this.store.listDueUploads(userId, this.nowIso(), this.maxUploadsPerRun);
    } catch {
      this.log("upload queue read failed");
      sawPermanent = true;
    }
    if (due.length >= this.maxUploadsPerRun) this.rerunRequested = true;
    const gearMileageDirty = new Set<string>();

    for (const item of due) {
      if (!this.isCurrent(generation, userId)) return;
      const mapped = mapLocalActivityToCloud(item.activity, userId, { syncedGearIds });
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
          else if (item.activity.gearId && syncedGearIds.has(item.activity.gearId)) {
            gearMileageDirty.add(item.activity.gearId);
          }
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

    // ---- 4. Best-effort cloud gear mileage snapshot ------------------------
    await this.pushGearMileage(client, userId, generation, gearMileageDirty);
    if (!this.isCurrent(generation, userId)) return;

    // ---- 5. Download + merge the rider's cloud summaries --------------------
    const download = await this.downloadAndMerge(client, userId, generation);
    if (download.aborted) return;
    if (download.transient) sawTransient = true;
    if (download.permanent) sawPermanent = true;
    if (!this.isCurrent(generation, userId)) return;

    let counts = { pending: 0, failed: 0 };
    let gearCounts = { pending: 0, failed: 0 };
    let profileCounts = { pending: 0, failed: 0 };
    try {
      counts = this.store.syncCountsForUser(userId);
      gearCounts = this.store.gearSyncCountsForUser(userId);
      profileCounts = this.store.profileSyncCountsForUser(userId);
    } catch {
      this.log("sync counts unavailable");
      sawPermanent = true;
    }
    if (!this.isCurrent(generation, userId)) return;
    if (
      counts.failed > 0 ||
      gearCounts.failed > 0 ||
      profileCounts.failed > 0 ||
      sawPermanent
    ) {
      this.outcome = "failed";
    } else if (
      sawTransient ||
      counts.pending > 0 ||
      gearCounts.pending > 0 ||
      profileCounts.pending > 0
    ) {
      this.outcome = "retrying";
    } else {
      this.outcome = "success";
      this.lastRunAt = this.nowIso();
    }
  }

  // ---- Rider profile sync ----------------------------------------------------

  private async uploadProfile(
    client: SyncCloudClient,
    userId: string,
    generation: number,
  ): Promise<{ aborted?: boolean; transient: boolean; permanent: boolean }> {
    let transient = false;
    let permanent = false;
    let item: DueProfileUpload | null = null;
    try {
      item = this.store.listDueProfileUpload(userId, this.nowIso());
    } catch {
      this.log("profile upload queue read failed");
      permanent = true;
    }
    if (!item) return { transient, permanent };
    if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };

    const mapped = mapLocalProfileToCloud(item.profile, userId);
    if (!mapped.ok) {
      try {
        this.store.recordProfileUploadFailure({
          userId,
          expectedUpdatedAt: item.profile.updatedAt,
          attempts: item.attempts + 1,
          nextAttemptAt: null,
          lastError: "invalid",
          failed: true,
          nowIso: this.nowIso(),
        });
      } catch {
        this.log("profile upload state update failed");
      }
      this.log(`profile rejected locally (${mapped.reason})`);
      this.publishStatus();
      return { transient, permanent: true };
    }

    let response: SyncUpsertResponse;
    try {
      response = await client.updateProfile(userId, mapped.row);
    } catch (error) {
      response = { data: null, error };
    }
    if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };

    try {
      if (!response.error) {
        const rows = Array.isArray(response.data) ? response.data : [];
        const cloudUpdatedAt = readServerUpdatedAt(response.data, userId) ?? this.nowIso();
        if (rows.length === 0) {
          // No profile row was updated (missing row / RLS hid it). Keep the
          // local edit pending so a later retry can succeed after repair.
          const outcome = this.handleProfileUploadFailure({
            userId,
            item,
            error: { code: "profile_missing", status: 404 },
            currentAttempts: item.attempts,
          });
          if (outcome === "transient") transient = true;
          if (outcome === "permanent") permanent = true;
        } else {
          const applied = this.store.completeProfileUpload(
            userId,
            item.profile.updatedAt,
            this.nowIso(),
            cloudUpdatedAt,
          );
          if (!applied) this.rerunRequested = true;
          else {
            try {
              this.onProfileUploaded?.();
            } catch {
              // Cache invalidation listener failures must never break sync.
            }
          }
        }
      } else {
        const outcome = this.handleProfileUploadFailure({
          userId,
          item,
          error: response.error,
          currentAttempts: item.attempts,
        });
        if (outcome === "superseded") this.rerunRequested = true;
        if (outcome === "transient") transient = true;
        if (outcome === "permanent") permanent = true;
      }
    } catch {
      this.log("profile upload state update failed");
      permanent = true;
    }
    this.publishStatus();
    return { transient, permanent };
  }

  private handleProfileUploadFailure(input: {
    userId: string;
    item: DueProfileUpload;
    error: unknown;
    currentAttempts: number;
  }): GearFailureOutcome {
    const info = classifySyncError(input.error);
    const attempts = input.currentAttempts + 1;
    const permanent = info.kind === "permanent";
    const failed = permanent || attempts >= this.maxAttempts;
    const nextAttemptAt = failed
      ? null
      : new Date(
          this.now() + computeBackoffMs(attempts, this.backoffBaseMs, this.backoffMaxMs),
        ).toISOString();
    const recorded = this.store.recordProfileUploadFailure({
      userId: input.userId,
      expectedUpdatedAt: input.item.profile.updatedAt,
      attempts,
      nextAttemptAt,
      lastError: info.tag,
      failed,
      nowIso: this.nowIso(),
    });
    this.log(
      `profile upload failed (${info.tag}, ${permanent ? "permanent" : failed ? "gave up" : "will retry"})`,
    );
    if (recorded === "superseded") return "superseded";
    if (recorded === "ignored") return "ignored";
    return failed ? "permanent" : "transient";
  }

  private async downloadAndMergeProfile(
    client: SyncCloudClient,
    userId: string,
    generation: number,
  ): Promise<{ aborted?: boolean; transient: boolean; permanent: boolean }> {
    let transient = false;
    let permanent = false;
    if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
    let response: SyncSingleResponse;
    try {
      response = await client.getProfile(userId);
    } catch (error) {
      response = { data: null, error };
    }
    if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
    if (response.error) {
      const info = classifySyncError(response.error);
      if (info.kind === "transient") transient = true;
      else permanent = true;
      this.log(`cloud profile download failed (${info.tag})`);
      return { transient, permanent };
    }
    if (response.data === null || response.data === undefined) {
      // Missing profile row (unavailable trigger/repair case) is non-fatal;
      // local edits stay pending and retry on the next pass.
      return { transient, permanent };
    }
    const mapped = mapCloudProfileRow(response.data, userId);
    if (!mapped.ok) {
      this.log(`skipped unreadable cloud profile row (${mapped.reason})`);
      return { transient, permanent };
    }
    try {
      const merged = this.store.mergeCloudProfile(userId, mapped.profile, this.nowIso());
      if (merged.inserted + merged.updated > 0) {
        this.log(
          `merged cloud profile: ${merged.inserted} new, ${merged.updated} updated, ${merged.unchanged} unchanged, ${merged.skipped} skipped`,
        );
        this.notifyProfileChanged();
        this.publishStatus();
      }
    } catch {
      this.log("cloud profile merge failed");
      permanent = true;
    }
    return { transient, permanent };
  }

  // ---- Gear sync -------------------------------------------------------------

  private async uploadGear(
    client: SyncCloudClient,
    userId: string,
    generation: number,
  ): Promise<{ aborted?: boolean; transient: boolean; permanent: boolean }> {
    let transient = false;
    let permanent = false;

    // Pending deletes (hidden tombstones) first so deleted gear is gone before
    // anything else references it.
    let dueDeletes: DueGearUpload[] = [];
    try {
      dueDeletes = this.store.listDueGearDeletes(userId, this.nowIso(), this.maxUploadsPerRun);
    } catch {
      this.log("gear upload queue read failed");
      permanent = true;
    }
    if (dueDeletes.length >= this.maxUploadsPerRun) this.rerunRequested = true;

    for (const item of dueDeletes) {
      if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
      let response: SyncDeleteResponse;
      try {
        response = await client.deleteGear(item.gear.id, userId);
      } catch (error) {
        response = { error };
      }
      if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
      try {
        if (!response.error) {
          this.store.completeGearDelete(userId, item.gear.id);
        } else {
          const outcome = this.handleGearUploadFailure({
            userId,
            item,
            operation: "delete",
            error: response.error,
            currentAttempts: item.attempts,
          });
          if (outcome === "superseded") this.rerunRequested = true;
          if (outcome === "transient") transient = true;
          if (outcome === "permanent") permanent = true;
        }
      } catch {
        this.log("gear delete state update failed");
        permanent = true;
      }
      this.publishStatus();
    }

    let dueGear: DueGearUpload[] = [];
    try {
      dueGear = this.store.listDueGearUpserts(userId, this.nowIso(), this.maxUploadsPerRun);
    } catch {
      this.log("gear upload queue read failed");
      permanent = true;
    }
    if (dueGear.length >= this.maxUploadsPerRun) this.rerunRequested = true;

    for (const item of dueGear) {
      if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
      const mapped = mapLocalGearToCloud(item.gear, userId);
      if (!mapped.ok) {
        try {
          this.store.recordGearUploadFailure({
            userId,
            gearId: item.gear.id,
            operation: "upsert",
            expectedUpdatedAt: item.gear.updatedAt,
            attempts: item.attempts + 1,
            nextAttemptAt: null,
            lastError: "invalid",
            failed: true,
            nowIso: this.nowIso(),
          });
        } catch {
          this.log("gear upload state update failed");
        }
        this.log(`gear rejected locally (${mapped.reason})`);
        permanent = true;
        this.publishStatus();
        continue;
      }

      // Upload the row with is_default=false first: the cloud unique index
      // allows only one default per rider, so the switch goes through the RPC.
      let response: SyncUpsertResponse;
      try {
        response = await client.upsertGear([mapped.row]);
      } catch (error) {
        response = { data: null, error };
      }
      if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
      if (response.error) {
        try {
          const outcome = this.handleGearUploadFailure({
            userId,
            item,
            operation: "upsert",
            error: response.error,
            currentAttempts: item.attempts,
          });
          if (outcome === "superseded") this.rerunRequested = true;
          if (outcome === "transient") transient = true;
          if (outcome === "permanent") permanent = true;
        } catch {
          this.log("gear upload state update failed");
          permanent = true;
        }
        this.publishStatus();
        continue;
      }

      let cloudUpdatedAt = readServerUpdatedAt(response.data, item.gear.id) ?? this.nowIso();
      if (item.gear.isDefault) {
        let rpc: SyncSingleResponse;
        try {
          rpc = await client.setDefaultGear(item.gear.id);
        } catch (error) {
          rpc = { data: null, error };
        }
        if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
        if (rpc.error) {
          // The gear row exists (non-default) in the cloud; keep the local item
          // pending so the next attempt retries the atomic default switch.
          try {
            const outcome = this.handleGearUploadFailure({
              userId,
              item,
              operation: "upsert",
              error: rpc.error,
              currentAttempts: item.attempts,
            });
            if (outcome === "superseded") this.rerunRequested = true;
            if (outcome === "transient") transient = true;
            if (outcome === "permanent") permanent = true;
          } catch {
            this.log("gear upload state update failed");
            permanent = true;
          }
          this.publishStatus();
          continue;
        }
        cloudUpdatedAt = readSingleUpdatedAt(rpc.data) ?? cloudUpdatedAt;
      }

      try {
        const completed = this.store.completeGearUpload(
          userId,
          item.gear.id,
          item.gear.updatedAt,
          this.nowIso(),
          cloudUpdatedAt,
        );
        if (!completed.applied) this.rerunRequested = true;
        else if (completed.firstSync) {
          try {
            const requeued = this.store.requeueSyncedActivitiesForGear(
              userId,
              item.gear.id,
              this.nowIso(),
            );
            if (requeued > 0) this.log(`requeued ${requeued} ride(s) to link synced gear`);
          } catch {
            this.log("gear ride backfill queue failed");
          }
        }
      } catch {
        this.log("gear upload state update failed");
        permanent = true;
      }
      this.publishStatus();
    }

    return { transient, permanent };
  }

  private handleGearUploadFailure(input: {
    userId: string;
    item: DueGearUpload;
    operation: "upsert" | "delete";
    error: unknown;
    currentAttempts: number;
  }): GearFailureOutcome {
    const info = classifySyncError(input.error);
    const attempts = input.currentAttempts + 1;
    const permanent = info.kind === "permanent";
    const failed = permanent || attempts >= this.maxAttempts;
    const nextAttemptAt = failed
      ? null
      : new Date(
          this.now() + computeBackoffMs(attempts, this.backoffBaseMs, this.backoffMaxMs),
        ).toISOString();
    const recorded = this.store.recordGearUploadFailure({
      userId: input.userId,
      gearId: input.item.gear.id,
      operation: input.operation,
      expectedUpdatedAt: input.item.gear.updatedAt,
      attempts,
      nextAttemptAt,
      lastError: info.tag,
      failed,
      nowIso: this.nowIso(),
    });
    const label = input.operation === "delete" ? "gear delete" : "gear upload";
    this.log(
      `${label} failed (${info.tag}, ${permanent ? "permanent" : failed ? "gave up" : "will retry"})`,
    );
    if (recorded === "superseded") return "superseded";
    if (recorded === "ignored") return "ignored";
    return failed ? "permanent" : "transient";
  }

  private async downloadAndMergeGear(
    client: SyncCloudClient,
    userId: string,
    generation: number,
  ): Promise<{ aborted?: boolean; transient: boolean; permanent: boolean }> {
    let transient = false;
    let permanent = false;
    let offset = 0;
    let fetched = 0;
    let complete = false;
    const cloudGearIds = new Set<string>();
    while (fetched < this.maxCloudGear) {
      if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
      const limit = Math.min(this.pageSize, this.maxCloudGear - fetched);
      let page: SyncListResponse;
      try {
        page = await client.listGearPage({ userId, limit, offset });
      } catch (error) {
        page = { data: null, error };
      }
      if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
      if (page.error) {
        const info = classifySyncError(page.error);
        if (info.kind === "transient") transient = true;
        else permanent = true;
        this.log(`cloud gear download failed (${info.tag})`);
        break;
      }
      const rows = Array.isArray(page.data) ? page.data : [];
      const mapped: MappedCloudGear[] = [];
      let skipped = 0;
      for (const row of rows) {
        const result = mapCloudGearRow(row, userId);
        if (result.ok) {
          mapped.push(result.gear);
          cloudGearIds.add(result.gear.id);
        } else {
          skipped += 1;
        }
      }
      if (skipped > 0) this.log(`skipped ${skipped} unreadable cloud gear row(s)`);
      if (mapped.length > 0) {
        try {
          const merged = this.store.mergeCloudGear(userId, mapped, this.nowIso());
          if (merged.inserted + merged.updated + skipped > 0) {
            this.log(
              `merged cloud gear: ${merged.inserted} new, ${merged.updated} updated, ${merged.unchanged} unchanged, ${merged.skipped + skipped} skipped`,
            );
          }
        } catch {
          this.log("cloud gear merge failed");
          permanent = true;
          break;
        }
        if (!this.isCurrent(generation, userId)) return { aborted: true, transient, permanent };
        this.publishStatus();
      }
      fetched += rows.length;
      offset += rows.length;
      if (rows.length < limit) {
        complete = true;
        break;
      }
    }
    // Only a complete, error-free listing is authoritative for deletes.
    if (complete && !transient && !permanent) {
      try {
        const reconciled = this.store.reconcileCloudGearDeletes(userId, cloudGearIds);
        if (reconciled.deleted > 0) {
          this.log(`removed ${reconciled.deleted} gear item(s) deleted in the cloud`);
        }
      } catch {
        this.log("cloud gear delete reconcile failed");
        permanent = true;
      }
    }
    return { transient, permanent };
  }

  // Pushes the locally derived mileage total (linked rides, local + cloud) to
  // the matching cloud gear row after rides upload. Best-effort: the UI always
  // computes mileage from rides, so a failed snapshot never fails the pass.
  private async pushGearMileage(
    client: SyncCloudClient,
    userId: string,
    generation: number,
    gearIds: ReadonlySet<string>,
  ): Promise<void> {
    for (const gearId of gearIds) {
      if (!this.isCurrent(generation, userId)) return;
      let gear: LocalGear | null = null;
      try {
        gear = this.store.getGear(gearId, { userId });
      } catch {
        gear = null;
      }
      if (!gear || gear.deletedAt !== null || gear.uploadState !== "synced") continue;
      const mileageM = clampGearMileage(gear.totalMileageM);
      if (Math.abs(gear.mileageM - mileageM) < 0.05) continue;
      let response: SyncUpsertResponse;
      try {
        response = await client.updateGearMileage({ gearId, userId, mileageM });
      } catch (error) {
        response = { data: null, error };
      }
      if (!this.isCurrent(generation, userId)) return;
      if (response.error) {
        const info = classifySyncError(response.error);
        this.log(`gear mileage update failed (${info.tag})`);
      }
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
    let next: { pending: number; immediate: boolean; earliest: string | null } = {
      pending: 0,
      immediate: false,
      earliest: null,
    };
    try {
      const rides = this.store.nextPendingUpload(userId);
      const gear = this.store.nextPendingGearUpload(userId);
      const profile = this.store.nextPendingProfileUpload(userId);
      next = {
        pending: rides.pending + gear.pending + profile.pending,
        immediate: rides.immediate || gear.immediate || profile.immediate,
        earliest: earliestIso(earliestIso(rides.earliest, gear.earliest), profile.earliest),
      };
    } catch {
      // A broken local store leaves no retry timer; polling still applies.
    }
    if (next.pending > 0) {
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
