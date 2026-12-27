// Pure view-model tests for cloud-sync status copy in History/Account.
import { describe, expect, it } from "vitest";
import type { SyncStatus } from "../../../desktop/electron/sync-contract";
import {
  accountSyncModel,
  failedCountLabel,
  failedRidesLabel,
  pendingRidesLabel,
  syncAccountDetail,
  syncHeadline,
  syncRelativeTime,
  syncStripModel,
} from "../../src/screens/bike-locker/sync-model";

const NOW = Date.parse("2026-12-26T12:00:00.000Z");
const AGO = (ms: number): string => new Date(NOW - ms).toISOString();

function status(overrides: Partial<SyncStatus> = {}): SyncStatus {
  return {
    configured: true,
    signedIn: true,
    state: "synced",
    pendingCount: 0,
    failedCount: 0,
    pendingGearCount: 0,
    failedGearCount: 0,
    lastSyncedAt: AGO(10_000),
    lastRunAt: AGO(10_000),
    lastError: null,
    ...overrides,
  };
}

describe("sync copy helpers", () => {
  it("pluralizes pending and failed ride labels", () => {
    expect(pendingRidesLabel(0)).toBe("0 rides waiting to upload");
    expect(pendingRidesLabel(1)).toBe("1 ride waiting to upload");
    expect(pendingRidesLabel(3)).toBe("3 rides waiting to upload");
    expect(failedRidesLabel(1)).toBe("1 ride couldn't upload");
    expect(failedRidesLabel(2)).toBe("2 rides couldn't upload");
    expect(failedCountLabel(1)).toBe("1 ride failed");
    expect(failedCountLabel(4)).toBe("4 rides failed");
  });

  it("formats relative sync times", () => {
    expect(syncRelativeTime(null, NOW)).toBe("");
    expect(syncRelativeTime("nope", NOW)).toBe("");
    expect(syncRelativeTime(AGO(0), NOW)).toBe("just now");
    expect(syncRelativeTime(AGO(59_000), NOW)).toBe("just now");
    expect(syncRelativeTime(AGO(60_000), NOW)).toBe("1 min ago");
    expect(syncRelativeTime(AGO(59 * 60_000), NOW)).toBe("59 min ago");
    expect(syncRelativeTime(AGO(60 * 60_000), NOW)).toBe("1 hr ago");
    expect(syncRelativeTime(AGO(23 * 3600_000), NOW)).toBe("23 hr ago");
    expect(syncRelativeTime(AGO(24 * 3600_000), NOW)).toBe("1 day ago");
    expect(syncRelativeTime(AGO(3 * 24 * 3600_000), NOW)).toBe("3 days ago");
    // Future timestamps (clock skew) clamp to "just now".
    expect(syncRelativeTime(AGO(-5000), NOW)).toBe("just now");
  });
});

describe("sync headlines and History strip model", () => {
  it("shows local-only copy when signed out, unconfigured or without a status", () => {
    expect(syncHeadline({ status: status(), signedIn: false, nowMs: NOW })).toEqual({
      text: "Saved on this device",
      tone: "local",
    });
    expect(
      syncHeadline({ status: status({ configured: false, signedIn: false }), signedIn: true, nowMs: NOW }),
    ).toEqual({ text: "Saved on this device", tone: "local" });
    expect(
      syncHeadline({ status: status({ signedIn: false, state: "idle" }), signedIn: true, nowMs: NOW }),
    ).toEqual({ text: "Saved on this device", tone: "local" });
    expect(syncHeadline({ status: null, signedIn: true, nowMs: NOW })).toEqual({
      text: "Checking sync status…",
      tone: "local",
    });
    expect(
      syncStripModel({ status: null, signedIn: false, requestBusy: false, requestError: null, nowMs: NOW }),
    ).toEqual({
      text: "Saved on this device",
      tone: "local",
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    });
  });

  it("maps each signed-in state to concise status copy", () => {
    expect(syncHeadline({ status: status(), signedIn: true, nowMs: NOW })).toEqual({
      text: "Synced · just now",
      tone: "ok",
    });
    expect(
      syncHeadline({
        status: status({ lastSyncedAt: AGO(5 * 60_000), lastRunAt: null }),
        signedIn: true,
        nowMs: NOW,
      }),
    ).toEqual({ text: "Synced · 5 min ago", tone: "ok" });
    expect(
      syncHeadline({
        status: status({ lastSyncedAt: null, lastRunAt: null, state: "synced" }),
        signedIn: true,
        nowMs: NOW,
      }),
    ).toEqual({ text: "Synced", tone: "ok" });
    expect(
      syncHeadline({ status: status({ state: "syncing" }), signedIn: true, nowMs: NOW }),
    ).toEqual({ text: "Syncing…", tone: "busy" });
    expect(
      syncHeadline({
        status: status({
          state: "idle",
          pendingCount: 3,
          lastSyncedAt: null,
          lastRunAt: null,
        }),
        signedIn: true,
        nowMs: NOW,
      }),
    ).toEqual({ text: "3 rides waiting to upload", tone: "warn" });
    expect(
      syncHeadline({
        status: status({ state: "idle", pendingCount: 0, lastSyncedAt: null, lastRunAt: null }),
        signedIn: true,
        nowMs: NOW,
      }),
    ).toEqual({ text: "Connected", tone: "ok" });
    expect(
      syncHeadline({
        status: status({
          state: "offline",
          pendingCount: 2,
          lastError: "Can't reach the cloud right now. We'll retry automatically.",
        }),
        signedIn: true,
        nowMs: NOW,
      }),
    ).toEqual({ text: "Offline · 2 rides waiting to upload", tone: "warn" });
    expect(
      syncHeadline({
        status: status({
          state: "offline",
          pendingCount: 0,
          lastError: "Can't reach the cloud right now. We'll retry automatically.",
        }),
        signedIn: true,
        nowMs: NOW,
      }),
    ).toEqual({
      text: "Can't reach the cloud right now. We'll retry automatically.",
      tone: "warn",
    });
    expect(
      syncHeadline({
        status: status({ state: "offline", pendingCount: 0, lastError: null }),
        signedIn: true,
        nowMs: NOW,
      }),
    ).toEqual({ text: "Offline — will retry", tone: "warn" });
    expect(
      syncHeadline({
        status: status({
          state: "error",
          failedCount: 1,
          lastError: "Some rides couldn't be uploaded.",
        }),
        signedIn: true,
        nowMs: NOW,
      }),
    ).toEqual({ text: "1 ride couldn't upload", tone: "error" });
    expect(
      syncHeadline({
        status: status({
          state: "error",
          failedCount: 0,
          lastError: "Couldn't sync with the cloud.",
        }),
        signedIn: true,
        nowMs: NOW,
      }),
    ).toEqual({ text: "Couldn't sync with the cloud.", tone: "error" });
  });

  it("derives the History strip action label, disabled/busy state and manual errors", () => {
    const synced = syncStripModel({
      status: status(),
      signedIn: true,
      requestBusy: false,
      requestError: null,
      nowMs: NOW,
    });
    expect(synced).toEqual({
      text: "Synced · just now",
      tone: "ok",
      showAction: true,
      actionLabel: "Sync now",
      actionDisabled: false,
      busy: false,
    });

    expect(
      syncStripModel({
        status: status({ state: "syncing" }),
        signedIn: true,
        requestBusy: false,
        requestError: null,
        nowMs: NOW,
      }),
    ).toMatchObject({
      text: "Syncing…",
      tone: "busy",
      actionLabel: "Syncing…",
      actionDisabled: true,
      busy: true,
    });

    expect(
      syncStripModel({
        status: status({ state: "error", failedCount: 2 }),
        signedIn: true,
        requestBusy: false,
        requestError: null,
        nowMs: NOW,
      }),
    ).toMatchObject({ text: "2 rides couldn't upload", actionLabel: "Retry sync", actionDisabled: false });

    // Manual request in flight (before any status broadcast): busy override.
    expect(
      syncStripModel({
        status: status(),
        signedIn: true,
        requestBusy: true,
        requestError: null,
        nowMs: NOW,
      }),
    ).toMatchObject({ text: "Syncing…", tone: "busy", actionLabel: "Syncing…", actionDisabled: true, busy: true });

    // Manual failure with signed-in account keeps a retry action.
    expect(
      syncStripModel({
        status: status(),
        signedIn: true,
        requestBusy: false,
        requestError: "Couldn't sync right now. Try again.",
        nowMs: NOW,
      }),
    ).toEqual({
      text: "Couldn't sync right now. Try again.",
      tone: "error",
      showAction: true,
      actionLabel: "Retry sync",
      actionDisabled: false,
      busy: false,
    });
    // Signed out never shows an action even if a stale error is present.
    expect(
      syncStripModel({
        status: status({ signedIn: false, state: "idle" }),
        signedIn: false,
        requestBusy: false,
        requestError: null,
        nowMs: NOW,
      }),
    ).toMatchObject({ showAction: false, actionDisabled: true });
  });
});

describe("Account sync model", () => {
  it("shows primary status plus last-sync/pending/failure detail", () => {
    expect(
      accountSyncModel({ status: status(), requestBusy: false, requestError: null, nowMs: NOW }),
    ).toEqual({
      headline: "Synced · just now",
      detail: "Last synced just now",
      actionLabel: "Sync now",
      actionDisabled: false,
      busy: false,
    });
    expect(syncAccountDetail(status({ pendingCount: 2 }), NOW)).toBe(
      "Last synced just now · 2 rides waiting to upload",
    );
    expect(syncAccountDetail(status({ state: "error", failedCount: 1, lastSyncedAt: AGO(5 * 60_000) }), NOW)).toBe(
      "Last synced 5 min ago · 1 ride failed",
    );
    expect(
      syncAccountDetail(
        status({
          state: "offline",
          pendingCount: 0,
          lastSyncedAt: null,
          lastRunAt: null,
          lastError: "Can't reach the cloud right now. We'll retry automatically.",
        }),
        NOW,
      ),
    ).toBe("Not synced yet · Can't reach the cloud right now. We'll retry automatically.");
    expect(
      syncAccountDetail(status({ state: "error", failedCount: 0, lastError: "Couldn't sync with the cloud." }), NOW),
    ).toBe("Last synced just now · Couldn't sync with the cloud.");
    expect(syncAccountDetail(null, NOW)).toBe("Waiting for sync status.");
    expect(syncAccountDetail(status({ configured: false, signedIn: false }), NOW)).toBe(
      "Cloud sync isn't configured in this build.",
    );
    expect(syncAccountDetail(status({ signedIn: false, state: "idle" }), NOW)).toBe("");
  });

  it("handles syncing, manual failure, null status and unconfigured sync", () => {
    expect(
      accountSyncModel({
        status: status({ state: "syncing" }),
        requestBusy: false,
        requestError: null,
        nowMs: NOW,
      }),
    ).toMatchObject({ headline: "Syncing…", actionLabel: "Syncing…", actionDisabled: true, busy: true });
    expect(
      accountSyncModel({
        status: status(),
        requestBusy: true,
        requestError: null,
        nowMs: NOW,
      }),
    ).toMatchObject({ headline: "Syncing…", actionLabel: "Syncing…", actionDisabled: true, busy: true });
    expect(
      accountSyncModel({
        status: status(),
        requestBusy: false,
        requestError: "Couldn't sync right now. Try again.",
        nowMs: NOW,
      }),
    ).toMatchObject({
      headline: "Couldn't sync right now. Try again.",
      actionLabel: "Retry sync",
      actionDisabled: false,
      busy: false,
    });
    expect(
      accountSyncModel({ status: null, requestBusy: false, requestError: null, nowMs: NOW }),
    ).toMatchObject({ headline: "Checking sync status…", actionDisabled: true, detail: "Waiting for sync status." });
    expect(
      accountSyncModel({
        status: status({ configured: false, signedIn: false }),
        requestBusy: false,
        requestError: null,
        nowMs: NOW,
      }),
    ).toMatchObject({
      headline: "Cloud sync isn't configured",
      actionDisabled: true,
      detail: "Cloud sync isn't configured in this build.",
    });
    expect(
      accountSyncModel({
        status: status({ state: "error", failedCount: 2 }),
        requestBusy: false,
        requestError: null,
        nowMs: NOW,
      }),
    ).toMatchObject({ headline: "2 rides couldn't upload", actionLabel: "Retry sync" });
  });
});

describe("gear sync copy (Gear tab strip)", () => {
  it("pluralizes gear pending/failed labels separately from rides", async () => {
    const { failedGearLabel, pendingGearLabel } = await import(
      "../../src/screens/bike-locker/sync-model"
    );
    expect(pendingGearLabel(0)).toBe("0 gear items waiting to sync");
    expect(pendingGearLabel(1)).toBe("1 gear item waiting to sync");
    expect(pendingGearLabel(3)).toBe("3 gear items waiting to sync");
    expect(failedGearLabel(1)).toBe("1 gear item couldn't sync");
    expect(failedGearLabel(2)).toBe("2 gear items couldn't sync");
  });

  it("shows local copy while signed out, account copy without a sync bridge, and gear-only sync states", async () => {
    const { gearSyncModel } = await import("../../src/screens/bike-locker/gear-model");
    const base = {
      signedIn: true,
      hasSyncBridge: true,
      requestBusy: false,
      requestError: null,
      nowMs: NOW,
    };
    expect(
      gearSyncModel({ ...base, status: null, signedIn: false }),
    ).toEqual({
      text: "Saved on this device · cloud sync when signed in",
      tone: "local",
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    });
    expect(gearSyncModel({ ...base, status: null, hasSyncBridge: false })).toEqual({
      text: "Signed in · gear syncs with your account",
      tone: "ok",
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    });
    expect(gearSyncModel({ ...base, status: null })).toEqual({
      text: "Checking sync status…",
      tone: "local",
      showAction: true,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    });

    // Synced: relative time from lastSyncedAt (falls back to lastRunAt).
    expect(gearSyncModel({ ...base, status: status() })).toEqual({
      text: "Synced · just now",
      tone: "ok",
      showAction: true,
      actionLabel: "Sync now",
      actionDisabled: false,
      busy: false,
    });
    expect(
      gearSyncModel({
        ...base,
        status: status({ lastSyncedAt: null, lastRunAt: AGO(5 * 60_000) }),
      }).text,
    ).toBe("Synced · 5 min ago");
    expect(gearSyncModel({ ...base, status: status({ lastSyncedAt: null, lastRunAt: null }) }).text).toBe(
      "Synced",
    );

    // Syncing locks the action.
    expect(gearSyncModel({ ...base, status: status({ state: "syncing" }) })).toEqual({
      text: "Syncing gear…",
      tone: "busy",
      showAction: true,
      actionLabel: "Syncing…",
      actionDisabled: true,
      busy: true,
    });

    // Pending gear (rides pending too don't leak into gear copy).
    expect(
      gearSyncModel({
        ...base,
        status: status({ state: "idle", pendingCount: 4, pendingGearCount: 2, lastSyncedAt: null }),
      }),
    ).toMatchObject({ text: "2 gear items waiting to sync", tone: "warn", actionLabel: "Sync now" });
    expect(
      gearSyncModel({
        ...base,
        status: status({ state: "idle", pendingCount: 0, pendingGearCount: 1, lastSyncedAt: null }),
      }).text,
    ).toBe("1 gear item waiting to sync");
    expect(
      gearSyncModel({ ...base, status: status({ state: "idle", pendingCount: 0, pendingGearCount: 0 }) }),
    ).toMatchObject({ text: "Connected", tone: "ok" });

    // Offline: gear pending count when present, generic retry note otherwise.
    expect(
      gearSyncModel({
        ...base,
        status: status({
          state: "offline",
          pendingGearCount: 1,
          lastError: "Can't reach the cloud right now. We'll retry automatically.",
        }),
      }),
    ).toMatchObject({ text: "Offline · 1 gear item waiting to sync", tone: "warn", actionLabel: "Sync now" });
    expect(
      gearSyncModel({
        ...base,
        status: status({ state: "offline", pendingGearCount: 0, pendingCount: 3, lastError: null }),
      }),
    ).toMatchObject({ text: "Offline — will retry", tone: "warn" });

    // Error: gear failures get gear copy + Retry sync; ride failures keep the generic note.
    expect(
      gearSyncModel({
        ...base,
        status: status({ state: "error", failedGearCount: 1, lastError: "Some gear couldn't be synced." }),
      }),
    ).toMatchObject({
      text: "1 gear item couldn't sync",
      tone: "error",
      actionLabel: "Retry sync",
      actionDisabled: false,
    });
    expect(
      gearSyncModel({
        ...base,
        status: status({ state: "error", failedCount: 2, failedGearCount: 0, lastError: "Some rides couldn't be uploaded." }),
      }),
    ).toMatchObject({ text: "Some rides couldn't be uploaded.", tone: "error", actionLabel: "Retry sync" });
    expect(
      gearSyncModel({
        ...base,
        status: status({ state: "error", failedGearCount: 0, lastError: null }),
      }).text,
    ).toBe("Couldn't sync gear right now");

    // Signed-in status that says signed out / unconfigured falls back to local copy.
    expect(
      gearSyncModel({ ...base, status: status({ signedIn: false }) }),
    ).toMatchObject({ text: "Saved on this device · cloud sync when signed in", showAction: false });
    expect(
      gearSyncModel({ ...base, status: status({ configured: false }) }),
    ).toMatchObject({ text: "Saved on this device · cloud sync when signed in", showAction: false });

    // Busy + request error states.
    expect(gearSyncModel({ ...base, status: status(), requestBusy: true })).toEqual({
      text: "Syncing gear…",
      tone: "busy",
      showAction: true,
      actionLabel: "Syncing…",
      actionDisabled: true,
      busy: true,
    });
    expect(
      gearSyncModel({ ...base, status: status(), requestError: "Couldn't sync right now. Try again." }),
    ).toEqual({
      text: "Couldn't sync right now. Try again.",
      tone: "error",
      showAction: true,
      actionLabel: "Retry sync",
      actionDisabled: false,
      busy: false,
    });
    expect(
      gearSyncModel({ ...base, status: status(), signedIn: false, requestBusy: true }),
    ).toMatchObject({ showAction: false, actionDisabled: true });
  });
});

describe("profile sync copy (Rider/Appearance strip)", () => {
  it("pluralizes profile pending/failed labels and formats account detail", async () => {
    const {
      failedProfileLabel,
      pendingProfileLabel,
      profileSyncModel,
      PROFILE_SYNC_SIGNED_OUT_NOTE,
      PROFILE_SYNC_SIGNED_IN_NOTE,
    } = await import("../../src/screens/bike-locker/sync-model");
    expect(pendingProfileLabel(0)).toBe("0 profile changes waiting to sync");
    expect(pendingProfileLabel(1)).toBe("Profile waiting to sync");
    expect(pendingProfileLabel(2)).toBe("2 profile changes waiting to sync");
    expect(failedProfileLabel(1)).toBe("Rider profile couldn't sync");
    expect(failedProfileLabel(2)).toBe("2 profile changes couldn't sync");

    const base = {
      status: null,
      signedIn: true,
      hasSyncBridge: true,
      requestBusy: false,
      requestError: null,
      nowMs: NOW,
    };
    expect(PROFILE_SYNC_SIGNED_OUT_NOTE).toContain("Saved on this device");
    expect(PROFILE_SYNC_SIGNED_IN_NOTE).toContain("sync with your account");
    expect(profileSyncModel({ ...base, signedIn: false })).toEqual({
      text: PROFILE_SYNC_SIGNED_OUT_NOTE,
      tone: "local",
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    });
    expect(profileSyncModel({ ...base, hasSyncBridge: false })).toEqual({
      text: PROFILE_SYNC_SIGNED_IN_NOTE,
      tone: "ok",
      showAction: false,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    });
    expect(profileSyncModel(base)).toEqual({
      text: "Checking sync status…",
      tone: "local",
      showAction: true,
      actionLabel: "Sync now",
      actionDisabled: true,
      busy: false,
    });
    expect(profileSyncModel({ ...base, status: status() })).toEqual({
      text: "Synced · just now",
      tone: "ok",
      showAction: true,
      actionLabel: "Sync now",
      actionDisabled: false,
      busy: false,
    });
    expect(
      profileSyncModel({ ...base, status: status({ state: "syncing" }) }),
    ).toMatchObject({
      text: "Syncing profile…",
      tone: "busy",
      actionLabel: "Syncing…",
      actionDisabled: true,
      busy: true,
    });
    expect(
      profileSyncModel({
        ...base,
        status: status({ state: "idle", pendingProfileCount: 1, lastSyncedAt: null, lastRunAt: null }),
      }),
    ).toMatchObject({ text: "Profile waiting to sync", tone: "warn", actionLabel: "Sync now" });
    expect(
      profileSyncModel({
        ...base,
        status: status({
          state: "offline",
          pendingProfileCount: 1,
          lastError: "Can't reach the cloud right now. We'll retry automatically.",
        }),
      }),
    ).toMatchObject({ text: "Offline · Profile waiting to sync", tone: "warn" });
    expect(
      profileSyncModel({
        ...base,
        status: status({
          state: "error",
          failedProfileCount: 1,
          lastError: "Couldn't sync your rider profile.",
        }),
      }),
    ).toMatchObject({ text: "Rider profile couldn't sync", tone: "error", actionLabel: "Retry sync" });
    expect(
      profileSyncModel({
        ...base,
        status: status({ state: "error", failedProfileCount: 0, lastError: "Couldn't sync with the cloud." }),
      }),
    ).toMatchObject({ text: "Couldn't sync with the cloud.", tone: "error" });
    expect(
      profileSyncModel({ ...base, status: status(), requestBusy: true }),
    ).toMatchObject({ text: "Syncing profile…", tone: "busy", actionDisabled: true });
    expect(
      profileSyncModel({ ...base, status: status(), requestError: "Couldn't sync right now. Try again." }),
    ).toMatchObject({ tone: "error", actionLabel: "Retry sync" });

    // Shared account detail and headline include profile counts too.
    expect(syncAccountDetail(status({ pendingProfileCount: 1 }), NOW)).toBe(
      "Last synced just now · Profile waiting to sync",
    );
    expect(syncAccountDetail(status({ failedProfileCount: 1 }), NOW)).toBe(
      "Last synced just now · Rider profile couldn't sync",
    );
    expect(
      syncHeadline({
        status: status({ state: "idle", pendingProfileCount: 1, lastSyncedAt: null, lastRunAt: null }),
        signedIn: true,
        nowMs: NOW,
      }),
    ).toEqual({ text: "Profile waiting to sync", tone: "warn" });
  });
});
