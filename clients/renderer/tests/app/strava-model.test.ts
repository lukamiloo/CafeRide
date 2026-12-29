import { describe, expect, it } from "vitest";
import type {
  StravaConnection,
  StravaState,
  StravaUploadStatus,
} from "../../../desktop/electron/strava-contract";
import { initialStravaState } from "../../../desktop/electron/strava-contract";
import {
  STRAVA_PROMPT_NOTE,
  stravaAccountModel,
  stravaPromptRideLine,
  stravaUploadCounts,
  stravaUploadStatusLabel,
  stravaUploadSummary,
  stravaUploadTone,
} from "../../src/screens/bike-locker/strava-model";

const NOW = Date.parse("2026-12-21T10:00:00.000Z");

function state(overrides: Partial<StravaState> = {}): StravaState {
  return { ...initialStravaState("signed_in", true), ...overrides };
}

function connection(overrides: Partial<StravaConnection> = {}): StravaConnection {
  return {
    status: "active",
    scopes: ["activity:write", "read"],
    connectedAt: "2026-12-01T00:00:00.000Z",
    lastSyncAt: null,
    expiresAt: "2099-01-01T00:00:00.000Z",
    ...overrides,
  };
}

function upload(overrides: Partial<StravaUploadStatus> = {}): StravaUploadStatus {
  return {
    activityId: "11111111-1111-4111-8111-111111111111",
    provider: "strava",
    status: "pending",
    attempts: 0,
    nextAttemptAt: null,
    lastError: null,
    uploadedAt: null,
    updatedAt: null,
    ...overrides,
  };
}

describe("Strava upload status copy", () => {
  it("labels every upload state/error tag honestly and uses tones", () => {
    expect(stravaUploadStatusLabel(null, NOW)).toBe("Not uploaded to Strava");
    expect(stravaUploadStatusLabel(upload({ status: "uploaded", uploadedAt: "2026-12-21T09:58:00.000Z" }), NOW)).toBe(
      "Uploaded to Strava · 2 min ago",
    );
    expect(stravaUploadStatusLabel(upload({ status: "uploaded" }), NOW)).toBe("Uploaded to Strava");
    expect(stravaUploadStatusLabel(upload({ lastError: "not_synced" }), NOW)).toBe(
      "Waiting for CafeRide sync before Strava upload",
    );
    expect(stravaUploadStatusLabel(upload({ lastError: "rate_limited" }), NOW)).toBe(
      "Strava rate limit · retrying automatically",
    );
    expect(stravaUploadStatusLabel(upload({ lastError: "network" }), NOW)).toBe(
      "Waiting to retry Strava upload",
    );
    expect(stravaUploadStatusLabel(upload({ lastError: null }), NOW)).toBe(
      "Waiting to upload to Strava",
    );
    expect(stravaUploadStatusLabel(upload({ status: "failed", lastError: "reconnect_required" }), NOW)).toBe(
      "Reconnect Strava in Account to upload",
    );
    expect(stravaUploadStatusLabel(upload({ status: "failed", lastError: "disconnected" }), NOW)).toBe(
      "Strava disconnected · not uploaded",
    );
    expect(stravaUploadStatusLabel(upload({ status: "failed", lastError: "service_unavailable" }), NOW)).toBe(
      "Strava upload service isn't available",
    );
    expect(stravaUploadStatusLabel(upload({ status: "failed", lastError: "rejected" }), NOW)).toBe(
      "Strava couldn't accept this ride",
    );
    expect(stravaUploadStatusLabel(upload({ status: "failed", lastError: "network" }), NOW)).toBe(
      "Strava upload failed · try again",
    );
    expect(stravaUploadTone(null)).toBe("local");
    expect(stravaUploadTone(upload({ status: "uploaded" }))).toBe("ok");
    expect(stravaUploadTone(upload({ status: "pending" }))).toBe("busy");
    expect(stravaUploadTone(upload({ status: "failed" }))).toBe("error");
  });

  it("summarizes counts and latest upload time", () => {
    expect(stravaUploadSummary([], NOW)).toBe("No Strava uploads yet.");
    expect(stravaUploadCounts([
      upload({ status: "uploaded" }),
      upload({ status: "uploaded" }),
      upload({ status: "pending" }),
      upload({ status: "failed" }),
    ])).toEqual({ uploaded: 2, pending: 1, failed: 1 });
    expect(
      stravaUploadSummary(
        [
          upload({ status: "uploaded", uploadedAt: "2026-12-21T09:30:00.000Z" }),
          upload({ status: "pending" }),
        ],
        NOW,
      ),
    ).toBe("1 ride uploaded · 1 upload waiting · last upload 30 min ago");
    expect(stravaUploadSummary([upload({ status: "failed" })], NOW)).toBe("1 upload failed");
  });
});

describe("Strava Account model", () => {
  it("shows honest local/unavailable copy without a bridge or sign-in", () => {
    expect(
      stravaAccountModel({
        state: null,
        hasBridge: false,
        authStatus: "signed_in",
        requestBusy: null,
        nowMs: NOW,
      }),
    ).toMatchObject({
      tone: "local",
      headline: "Unavailable in this build",
      showConnect: false,
      showDisconnect: false,
    });
    expect(
      stravaAccountModel({
        state: null,
        hasBridge: true,
        authStatus: "signed_out",
        requestBusy: null,
        nowMs: NOW,
      }),
    ).toMatchObject({ headline: "Sign in to connect Strava", showConnect: false });
    expect(
      stravaAccountModel({
        state: null,
        hasBridge: true,
        authStatus: "signed_in",
        requestBusy: null,
        nowMs: NOW,
      }),
    ).toMatchObject({ headline: "Checking Strava connection…", checking: true });
  });

  it("covers unconfigured, pending, inactive, connected and disconnected states", () => {
    expect(
      stravaAccountModel({
        state: state({ status: "unavailable", configured: false }),
        hasBridge: true,
        authStatus: "signed_in",
        requestBusy: null,
        nowMs: NOW,
      }),
    ).toMatchObject({ headline: "Unavailable without an account server" });
    expect(
      stravaAccountModel({
        state: state({ configured: false }),
        hasBridge: true,
        authStatus: "signed_in",
        requestBusy: null,
        nowMs: NOW,
      }),
    ).toMatchObject({ headline: "Not configured in this build", showConnect: false });

    const pending = stravaAccountModel({
      state: state({ pending: { kind: "connect", since: 1 } }),
      hasBridge: true,
      authStatus: "signed_in",
      requestBusy: null,
      nowMs: NOW,
    });
    expect(pending).toMatchObject({
      tone: "busy",
      headline: "Finish connecting Strava in your browser",
      showCancel: true,
      showConnect: false,
    });

    const revoked = stravaAccountModel({
      state: state({ connected: false, connection: connection({ status: "revoked" }) }),
      hasBridge: true,
      authStatus: "signed_in",
      requestBusy: null,
      nowMs: NOW,
    });
    expect(revoked).toMatchObject({
      headline: "Strava connection revoked",
      showConnect: true,
      connectLabel: "Reconnect Strava",
      showDisconnect: true,
    });
    expect(
      stravaAccountModel({
        state: state({ connected: false, connection: connection({ status: "error" }) }),
        hasBridge: true,
        authStatus: "signed_in",
        requestBusy: null,
        nowMs: NOW,
      }),
    ).toMatchObject({ tone: "error", headline: "Strava connection needs attention" });

    const connected = stravaAccountModel({
      state: state({
        connected: true,
        connection: connection(),
        uploads: [upload({ status: "failed", lastError: "rejected" })],
        statusError: "Couldn't refresh Strava upload status right now.",
      }),
      hasBridge: true,
      authStatus: "signed_in",
      requestBusy: null,
      nowMs: NOW,
    });
    expect(connected).toMatchObject({
      tone: "ok",
      headline: "Connected to Strava",
      showDisconnect: true,
      showConnect: false,
      showRetryUploads: true,
      uploadSummary: "1 upload failed",
      statusNote: "Couldn't refresh Strava upload status right now.",
    });
    expect(
      stravaAccountModel({
        state: state({ connected: false, connection: null }),
        hasBridge: true,
        authStatus: "signed_in",
        requestBusy: "connect",
        nowMs: NOW,
      }),
    ).toMatchObject({
      headline: "Not connected",
      showConnect: true,
      connectBusy: true,
      connectDisabled: true,
    });
  });

  it("provides pure prompt copy", () => {
    expect(stravaPromptRideLine("Sweet Spot")).toContain("Sweet Spot");
    expect(stravaPromptRideLine("Sweet Spot")).toContain("Strava");
    expect(STRAVA_PROMPT_NOTE).toContain("Only this saved ride");
  });

  it("updates Account copy and prompt hints for ask/auto/skip modes", () => {
    const connected = { connected: true, connection: connection() };
    const ask = stravaAccountModel({
      state: state(connected),
      hasBridge: true,
      authStatus: "signed_in",
      requestBusy: null,
      nowMs: NOW,
      promptMode: "ask",
    });
    const auto = stravaAccountModel({
      state: state(connected),
      hasBridge: true,
      authStatus: "signed_in",
      requestBusy: null,
      nowMs: NOW,
      promptMode: "auto",
    });
    const skip = stravaAccountModel({
      state: state(connected),
      hasBridge: true,
      authStatus: "signed_in",
      requestBusy: null,
      nowMs: NOW,
      promptMode: "skip",
    });
    expect(ask.detail).toContain("Choose Upload or Skip after each saved ride");
    expect(auto.detail).toContain("upload automatically");
    expect(skip.detail).toContain("won't prompt or upload automatically");
    expect(ask.promptMode).toBe("ask");
    expect(auto.promptMode).toBe("auto");
    expect(skip.promptMode).toBe("skip");
    expect(ask.promptModeDisabled).toBe(false);
    expect(auto.promptHint).toContain("If an upload fails");
    expect(skip.promptHint).toContain("manually from History or Account");
    expect(ask.promptHint).toContain("asks whether to upload");

    const disconnectedAuto = stravaAccountModel({
      state: state({ connected: false, connection: null }),
      hasBridge: true,
      authStatus: "signed_in",
      requestBusy: null,
      nowMs: NOW,
      promptMode: "auto",
    });
    expect(disconnectedAuto.detail).toContain("upload saved rides automatically");
    expect(disconnectedAuto.promptModeDisabled).toBe(false);
    expect(disconnectedAuto.promptHint).toContain("Nothing uploads while disconnected");

    const unconfigured = stravaAccountModel({
      state: state({ configured: false }),
      hasBridge: true,
      authStatus: "signed_in",
      requestBusy: null,
      nowMs: NOW,
      promptMode: "auto",
    });
    expect(unconfigured.promptModeDisabled).toBe(true);
    expect(unconfigured.promptHint).toContain("won't upload any rides");

    const noBridge = stravaAccountModel({
      state: null,
      hasBridge: false,
      authStatus: "signed_in",
      requestBusy: null,
      nowMs: NOW,
      promptMode: "skip",
    });
    expect(noBridge.promptModeDisabled).toBe(true);
    expect(noBridge.promptHint).toContain("unavailable in this build");

    const signedOut = stravaAccountModel({
      state: null,
      hasBridge: true,
      authStatus: "signed_out",
      requestBusy: null,
      nowMs: NOW,
      promptMode: "ask",
    });
    expect(signedOut.promptModeDisabled).toBe(true);
    expect(signedOut.promptHint).toContain("Sign in to connect Strava");
  });
});
