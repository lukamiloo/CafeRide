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
