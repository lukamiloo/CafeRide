// Pure view-model helpers for cloud ride-sync status in Bike Locker History and
// Account. Turns the projected SyncStatus (counts, timestamps, generic
// messages) into concise copy and tones; no DOM, no bridge, no clock access.
import type { SyncStatus } from "../../../../desktop/electron/sync-contract";

export type SyncTone = "local" | "ok" | "busy" | "warn" | "error";

export function pendingRidesLabel(count: number): string {
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  return n === 1 ? "1 ride waiting to upload" : `${n} rides waiting to upload`;
}

export function failedRidesLabel(count: number): string {
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  return n === 1 ? "1 ride couldn't upload" : `${n} rides couldn't upload`;
}

export function failedCountLabel(count: number): string {
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  return n === 1 ? "1 ride failed" : `${n} rides failed`;
}

// Gear counts are reported separately from rides so ride copy ("3 rides
// waiting to upload") never mislabels Bike Locker gear items.
export function pendingGearLabel(count: number): string {
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  return n === 1 ? "1 gear item waiting to sync" : `${n} gear items waiting to sync`;
}

export function failedGearLabel(count: number): string {
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  return n === 1 ? "1 gear item couldn't sync" : `${n} gear items couldn't sync`;
}

export function pendingProfileLabel(count: number): string {
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  return n === 1 ? "Profile waiting to sync" : `${n} profile changes waiting to sync`;
}

export function failedProfileLabel(count: number): string {
  const n = Math.max(0, Math.floor(Number.isFinite(count) ? count : 0));
  return n === 1 ? "Rider profile couldn't sync" : `${n} profile changes couldn't sync`;
}

// Compact relative time for "Synced · just now" / "Last synced 5 min ago".
export function syncRelativeTime(iso: string | null, nowMs: number): string {
  if (typeof iso !== "string" || iso.length === 0) return "";
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const diff = Math.max(0, nowMs - ms);
  if (diff < 60_000) return "just now";
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

export interface SyncHeadline {
  text: string;
  tone: SyncTone;
}

// Primary status line shared by the History strip and the Account row.
// Signed out (or no account server) always reads "Saved on this device".
export function syncHeadline(input: {
  status: SyncStatus | null;
  signedIn: boolean;
  nowMs: number;
}): SyncHeadline {
  const status = input.status;
  if (!input.signedIn) return { text: "Saved on this device", tone: "local" };
  if (!status) return { text: "Checking sync status…", tone: "local" };
  if (!status.signedIn || !status.configured) {
    return { text: "Saved on this device", tone: "local" };
  }
  switch (status.state) {
    case "syncing":
      return { text: "Syncing…", tone: "busy" };
    case "synced": {
      const when = syncRelativeTime(status.lastSyncedAt ?? status.lastRunAt, input.nowMs);
      return { text: when ? `Synced · ${when}` : "Synced", tone: "ok" };
    }
    case "offline":
      return {
        text:
          status.pendingCount > 0
            ? `Offline · ${pendingRidesLabel(status.pendingCount)}`
            : (status.pendingProfileCount ?? 0) > 0
              ? `Offline · ${pendingProfileLabel(status.pendingProfileCount ?? 0)}`
              : (status.lastError ?? "Offline — will retry"),
        tone: "warn",
      };
    case "error":
      return {
        text:
          status.failedCount > 0
            ? failedRidesLabel(status.failedCount)
            : (status.failedProfileCount ?? 0) > 0
              ? failedProfileLabel(status.failedProfileCount ?? 0)
              : (status.lastError ?? "Couldn't sync right now"),
        tone: "error",
      };
    case "idle":
    default:
      if (status.pendingCount > 0) {
        return { text: pendingRidesLabel(status.pendingCount), tone: "warn" };
      }
      if ((status.pendingProfileCount ?? 0) > 0) {
        return { text: pendingProfileLabel(status.pendingProfileCount ?? 0), tone: "warn" };
      }
      return { text: "Connected", tone: "ok" };
  }
}

export interface SyncStripModel {
  text: string;
  tone: SyncTone;
  showAction: boolean;
  actionLabel: string;
  actionDisabled: boolean;
  busy: boolean;
}

// History sync strip: status text + Sync now action (only when signed in).
export function syncStripModel(input: {
  status: SyncStatus | null;
  signedIn: boolean;
  requestBusy: boolean;
  requestError: string | null;
  nowMs: number;
}): SyncStripModel {
  const signedIn = input.signedIn;
  if (input.requestBusy) {
    return {
      text: "Syncing…",
      tone: "busy",
      showAction: signedIn,
      actionLabel: "Syncing…",
      actionDisabled: true,
      busy: true,
    };
  }
  if (input.requestError) {
    return {
      text: input.requestError,
      tone: "error",
      showAction: signedIn,
      actionLabel: "Retry sync",
      actionDisabled: false,
      busy: false,
    };
  }
  const headline = syncHeadline({ status: input.status, signedIn, nowMs: input.nowMs });
  if (!signedIn) {
    return {
      text: headline.text,
      tone: headline.tone,
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    };
  }
  const syncing = input.status?.state === "syncing";
  return {
    text: headline.text,
    tone: headline.tone,
    showAction: true,
    actionLabel: syncing ? "Syncing…" : headline.tone === "error" ? "Retry sync" : "Sync now",
    actionDisabled: syncing,
    busy: syncing,
  };
}

// Secondary line under the Account "Ride sync" row: last sync time plus any
// waiting/failed counts and the generic error note.
export function syncAccountDetail(status: SyncStatus | null, nowMs: number): string {
  if (!status) return "Waiting for sync status.";
  if (!status.configured) return "Cloud sync isn't configured in this build.";
  if (!status.signedIn) return "";
  const parts: string[] = [];
  const last = status.lastSyncedAt ?? (status.state === "synced" ? status.lastRunAt : null);
  if (last) {
    const relative = syncRelativeTime(last, nowMs);
    parts.push(relative ? `Last synced ${relative}` : "Last synced");
  } else {
    parts.push("Not synced yet");
  }
  if (status.pendingCount > 0) parts.push(pendingRidesLabel(status.pendingCount));
  if (status.failedCount > 0) parts.push(failedCountLabel(status.failedCount));
  if ((status.pendingProfileCount ?? 0) > 0) {
    parts.push(pendingProfileLabel(status.pendingProfileCount ?? 0));
  }
  if ((status.failedProfileCount ?? 0) > 0) {
    parts.push(failedProfileLabel(status.failedProfileCount ?? 0));
  }
  const note = status.lastError?.trim();
  if (
    note &&
    ((status.state === "error" &&
      status.failedCount === 0 &&
      (status.failedProfileCount ?? 0) === 0) ||
      (status.state === "offline" &&
        status.pendingCount === 0 &&
        (status.pendingProfileCount ?? 0) === 0))
  ) {
    parts.push(note);
  }
  return parts.join(" · ");
}

export interface AccountSyncModel {
  headline: string;
  detail: string;
  actionLabel: string;
  actionDisabled: boolean;
  busy: boolean;
}

// Signed-in Account tab sync summary + Sync now action.
export function accountSyncModel(input: {
  status: SyncStatus | null;
  requestBusy: boolean;
  requestError: string | null;
  nowMs: number;
}): AccountSyncModel {
  const detail = syncAccountDetail(input.status, input.nowMs);
  if (input.requestBusy) {
    return {
      headline: "Syncing…",
      detail,
      actionLabel: "Syncing…",
      actionDisabled: true,
      busy: true,
    };
  }
  if (input.requestError) {
    return {
      headline: input.requestError,
      detail,
      actionLabel: "Retry sync",
      actionDisabled: false,
      busy: false,
    };
  }
  const headline = syncHeadline({ status: input.status, signedIn: true, nowMs: input.nowMs });
  const syncing = input.status?.state === "syncing";
  if (input.status && !input.status.configured) {
    return {
      headline: "Cloud sync isn't configured",
      detail,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    };
  }
  return {
    headline: headline.text,
    detail,
    actionLabel: syncing ? "Syncing…" : headline.tone === "error" ? "Retry sync" : "Sync now",
    actionDisabled: syncing || input.status === null,
    busy: syncing,
  };
}

// Rider/Appearance profile sync strip copy (profile + appearance row only;
// ride/gear copy stays in History/Gear/Account).
export interface ProfileSyncModel {
  text: string;
  tone: SyncTone;
  showAction: boolean;
  actionLabel: string;
  actionDisabled: boolean;
  busy: boolean;
}

export const PROFILE_SYNC_SIGNED_OUT_NOTE =
  "Saved on this device · rider profile and appearance sync when signed in";
export const PROFILE_SYNC_SIGNED_IN_NOTE =
  "Signed in · rider profile and appearance sync with your account";

export function profileSyncModel(input: {
  status: SyncStatus | null;
  signedIn: boolean;
  hasSyncBridge: boolean;
  requestBusy: boolean;
  requestError: string | null;
  nowMs: number;
}): ProfileSyncModel {
  const canSync = input.signedIn && input.hasSyncBridge;
  if (input.requestBusy) {
    return {
      text: "Syncing profile…",
      tone: "busy",
      showAction: canSync,
      actionLabel: "Syncing…",
      actionDisabled: true,
      busy: true,
    };
  }
  if (input.requestError) {
    return {
      text: input.requestError,
      tone: "error",
      showAction: canSync,
      actionLabel: "Retry sync",
      actionDisabled: false,
      busy: false,
    };
  }
  if (!input.signedIn) {
    return {
      text: PROFILE_SYNC_SIGNED_OUT_NOTE,
      tone: "local",
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    };
  }
  if (!input.hasSyncBridge) {
    return {
      text: PROFILE_SYNC_SIGNED_IN_NOTE,
      tone: "ok",
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    };
  }
  const status = input.status;
  if (!status) {
    return {
      text: "Checking sync status…",
      tone: "local",
      showAction: true,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    };
  }
  const pendingProfile = Math.max(0, Math.floor(status.pendingProfileCount ?? 0));
  const failedProfile = Math.max(0, Math.floor(status.failedProfileCount ?? 0));
  const action = (tone: SyncTone): Pick<ProfileSyncModel, "showAction" | "actionLabel" | "actionDisabled" | "busy"> => {
    const syncing = status.state === "syncing";
    return {
      showAction: true,
      actionLabel: syncing ? "Syncing…" : tone === "error" ? "Retry sync" : "Sync now",
      actionDisabled: syncing,
      busy: syncing,
    };
  };
  if (!status.signedIn || !status.configured) {
    return {
      text: PROFILE_SYNC_SIGNED_OUT_NOTE,
      tone: "local",
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    };
  }
  switch (status.state) {
    case "syncing":
      return { text: "Syncing profile…", tone: "busy", ...action("busy") };
    case "synced": {
      const when = syncRelativeTime(status.lastSyncedAt ?? status.lastRunAt, input.nowMs);
      return { text: when ? `Synced · ${when}` : "Synced", tone: "ok", ...action("ok") };
    }
    case "offline":
      return {
        text:
          pendingProfile > 0
            ? `Offline · ${pendingProfileLabel(pendingProfile)}`
            : (status.lastError ?? "Offline — will retry"),
        tone: "warn",
        ...action("warn"),
      };
    case "error":
      return {
        text:
          failedProfile > 0
            ? failedProfileLabel(failedProfile)
            : (status.lastError ?? "Couldn't sync your rider profile right now"),
        tone: "error",
        ...action("error"),
      };
    case "idle":
    default:
      if (pendingProfile > 0) {
        return { text: pendingProfileLabel(pendingProfile), tone: "warn", ...action("warn") };
      }
      return { text: "Connected", tone: "ok", ...action("ok") };
  }
}
