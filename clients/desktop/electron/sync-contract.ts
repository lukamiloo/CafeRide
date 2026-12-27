// Shared cloud-sync contract: IPC channel names, projected sync status and the
// preload bridge surface. Pure TypeScript with zero runtime imports so Electron
// main, the sandbox-safe preload (type-only imports) and the Vite renderer can
// share one contract.
//
// The renderer only ever sees counts, timestamps and generic messages here.
// Supabase clients, JWTs, refresh tokens, keys and raw server errors stay in
// Electron main and never cross this boundary.

export const SYNC_CHANNELS = {
  getStatus: "sync:get-status",
  syncNow: "sync:sync-now",
  statusChanged: "sync:status-changed",
} as const;

export type SyncChannel = (typeof SYNC_CHANNELS)[keyof typeof SYNC_CHANNELS];

// idle    — signed out/unconfigured, or signed in and waiting for the first run
// syncing — a sync pass is in flight (uploads and/or downloads)
// synced  — last pass finished cleanly with nothing waiting
// offline — transient failure; rides stay queued and retry automatically
// error   — a ride was rejected/failed for good or a sync pass failed
export type SyncState = "idle" | "syncing" | "synced" | "offline" | "error";

export interface SyncStatus {
  // Account server configuration is present in this build.
  configured: boolean;
  signedIn: boolean;
  state: SyncState;
  // Rides waiting to upload in the current scope (signed-in owner, or guest
  // rides on this device while signed out).
  pendingCount: number;
  // Rides whose upload was rejected or ran out of retries (manual retry resets).
  failedCount: number;
  // Bike Locker gear items (including pending deletes) waiting to sync for the
  // current scope.
  pendingGearCount: number;
  // Gear items whose upload/delete was rejected or ran out of retries.
  failedGearCount: number;
  // Rider profile/appearance row waiting to sync for the signed-in owner.
  pendingProfileCount?: number;
  // Rider profile that was rejected or ran out of retries.
  failedProfileCount?: number;
  // Newest local sync timestamp for the signed-in owner (ISO) — null if none.
  lastSyncedAt: string | null;
  // When the last fully successful pass finished in this app run (ISO).
  lastRunAt: string | null;
  // Safe generic message only — never raw server text, tokens or PII.
  lastError: string | null;
}

export interface CaferideSyncBridge {
  getStatus(): Promise<SyncStatus>;
  syncNow(): Promise<SyncStatus>;
  onChange(callback: (status: SyncStatus) => void): () => void;
}

export function idleSyncStatus(overrides: Partial<SyncStatus> = {}): SyncStatus {
  return {
    configured: false,
    signedIn: false,
    state: "idle",
    pendingCount: 0,
    failedCount: 0,
    pendingGearCount: 0,
    failedGearCount: 0,
    pendingProfileCount: 0,
    failedProfileCount: 0,
    lastSyncedAt: null,
    lastRunAt: null,
    lastError: null,
    ...overrides,
  };
}

export function cloneSyncStatus(status: SyncStatus): SyncStatus {
  return { ...status };
}
