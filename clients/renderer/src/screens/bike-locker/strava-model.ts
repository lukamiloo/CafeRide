// Pure view-model helpers for Strava connection/upload status in Bike Locker
// Account, History and the post-ride prompt. Turns the projected StravaState
// into concise copy/tones; no DOM, bridge or clock access.
import type {
  StravaState,
  StravaUploadStatus,
} from "../../../../desktop/electron/strava-contract";
import { syncRelativeTime, type SyncTone } from "./sync-model";
import {
  STRAVA_PROMPT_MODE_DEFAULT,
  normalizeStravaPromptMode,
  type StravaPromptMode,
} from "../../app/strava-prompt-mode";

export type StravaTone = SyncTone;
export type StravaRequestBusy = "connect" | "disconnect" | "retry" | null;

export function stravaUploadCounts(uploads: readonly StravaUploadStatus[]): {
  pending: number;
  failed: number;
  uploaded: number;
} {
  let pending = 0;
  let failed = 0;
  let uploaded = 0;
  for (const upload of uploads) {
    if (upload.status === "pending") pending += 1;
    else if (upload.status === "failed") failed += 1;
    else if (upload.status === "uploaded") uploaded += 1;
  }
  return { pending, failed, uploaded };
}

// Short generic label for one ride's Strava upload state (History detail).
export function stravaUploadStatusLabel(
  upload: StravaUploadStatus | null | undefined,
  nowMs: number,
): string {
  if (!upload) return "Not uploaded to Strava";
  if (upload.status === "uploaded") {
    const when = syncRelativeTime(upload.uploadedAt, nowMs);
    return when ? `Uploaded to Strava · ${when}` : "Uploaded to Strava";
  }
  if (upload.status === "pending") {
    switch (upload.lastError) {
      case "not_synced":
        return "Waiting for CafeRide sync before Strava upload";
      case "rate_limited":
        return "Strava rate limit · retrying automatically";
      case "network":
      case "timeout":
      case "server_error":
      case "unauthorized":
        return "Waiting to retry Strava upload";
      default:
        return "Waiting to upload to Strava";
    }
  }
  switch (upload.lastError) {
    case "reconnect_required":
      return "Reconnect Strava in Account to upload";
    case "not_connected":
    case "disconnected":
      return "Strava disconnected · not uploaded";
    case "service_unavailable":
      return "Strava upload service isn't available";
    case "rejected":
    case "invalid_activity":
    case "unauthorized":
      return "Strava couldn't accept this ride";
    case "network":
    case "timeout":
    case "server_error":
    case "unknown":
    default:
      return "Strava upload failed · try again";
  }
}

export function stravaUploadTone(
  upload: StravaUploadStatus | null | undefined,
): StravaTone {
  if (!upload) return "local";
  if (upload.status === "uploaded") return "ok";
  if (upload.status === "pending") return "busy";
  return "error";
}

export function stravaUploadSummary(
  uploads: readonly StravaUploadStatus[],
  nowMs: number,
): string {
  if (uploads.length === 0) return "No Strava uploads yet.";
  const { pending, failed, uploaded } = stravaUploadCounts(uploads);
  const parts: string[] = [];
  if (uploaded > 0) {
    parts.push(uploaded === 1 ? "1 ride uploaded" : `${uploaded} rides uploaded`);
  }
  if (pending > 0) {
    parts.push(pending === 1 ? "1 upload waiting" : `${pending} uploads waiting`);
  }
  if (failed > 0) {
    parts.push(failed === 1 ? "1 upload failed" : `${failed} uploads failed`);
  }
  let latestUploaded: string | null = null;
  for (const upload of uploads) {
    if (upload.status !== "uploaded" || !upload.uploadedAt) continue;
    if (latestUploaded === null || upload.uploadedAt > latestUploaded) {
      latestUploaded = upload.uploadedAt;
    }
  }
  if (latestUploaded) {
    const when = syncRelativeTime(latestUploaded, nowMs);
    if (when) parts.push(`last upload ${when}`);
  }
  return parts.join(" · ");
}

export interface StravaAccountModel {
  tone: StravaTone;
  headline: string;
  detail: string;
  checking: boolean;
  showConnect: boolean;
  connectLabel: string;
  connectDisabled: boolean;
  connectBusy: boolean;
  showCancel: boolean;
  cancelDisabled: boolean;
  showDisconnect: boolean;
  disconnectDisabled: boolean;
  disconnectBusy: boolean;
  showRetryUploads: boolean;
  retryDisabled: boolean;
  retryBusy: boolean;
  uploadSummary: string;
  statusNote: string | null;
  promptMode: StravaPromptMode;
  promptModeDisabled: boolean;
  promptHint: string;
}

function stravaDisconnectedDetail(mode: StravaPromptMode): string {
  if (mode === "auto") {
    return "Connect your own Strava account to upload saved rides automatically. Strava upload is optional — rides still stay in CafeRide.";
  }
  if (mode === "skip") {
    return "Connect your own Strava account to upload rides manually from History or Account. Strava upload is optional — rides still stay in CafeRide.";
  }
  return "Connect your own Strava account to get an Upload or Skip prompt after each saved ride. Strava upload is optional — rides still stay in CafeRide.";
}

function stravaConnectedDetail(mode: StravaPromptMode): string {
  if (mode === "auto") {
    return "Saved rides upload automatically after they save. Only your own rides are uploaded; CafeRide never imports rides from Strava.";
  }
  if (mode === "skip") {
    return "Saved rides won't prompt or upload automatically — upload manually from History or Account when you want. Only your own rides are uploaded; CafeRide never imports rides from Strava.";
  }
  return "Choose Upload or Skip after each saved ride. Only your own rides are uploaded; CafeRide never imports rides from Strava.";
}

function stravaPromptHint(
  mode: StravaPromptMode,
  state:
    | "unavailable"
    | "unconfigured"
    | "signed_out"
    | "checking"
    | "pending"
    | "inactive"
    | "connected"
    | "disconnected",
): string {
  switch (state) {
    case "unavailable":
      return "Strava upload is unavailable in this build. This local device setting won't upload any rides.";
    case "unconfigured":
      return "Strava upload isn't configured in this build. This local device setting won't upload any rides.";
    case "signed_out":
      return "Sign in to connect Strava. This local device setting only applies while you're signed in and connected.";
    case "checking":
      return "This local device setting applies once Strava is connected. Nothing uploads while checking.";
    case "pending":
      return "Applies once Strava finishes connecting. Nothing uploads while authorization is pending.";
    case "inactive":
      return "Applies once Strava is reconnected. Nothing uploads while the connection is inactive.";
    case "connected":
      if (mode === "auto") {
        return "Saved rides upload automatically after they save. If an upload fails, CafeRide shows the error with a retry option; History and Account also show status.";
      }
      if (mode === "skip") {
        return "CafeRide won't prompt or upload saved rides automatically. You can still upload or retry manually from History or Account while connected.";
      }
      return "After each saved ride, CafeRide asks whether to upload. Skipped or discarded rides are never uploaded.";
    case "disconnected":
      if (mode === "auto") {
        return "Applies once Strava is connected: saved rides upload automatically. Nothing uploads while disconnected.";
      }
      if (mode === "skip") {
        return "Applies once Strava is connected: no prompts or automatic uploads. Nothing uploads while disconnected; manual Upload/Retry in History and Account still works after you connect.";
      }
      return "Applies once Strava is connected: CafeRide asks whether to upload each saved ride. Nothing uploads while disconnected.";
  }
}

export function stravaAccountModel(input: {
  state: StravaState | null;
  hasBridge: boolean;
  authStatus: "unavailable" | "signed_out" | "signed_in" | null;
  requestBusy: StravaRequestBusy;
  nowMs: number;
  promptMode?: StravaPromptMode;
}): StravaAccountModel {
  const busy = input.requestBusy;
  const promptMode = normalizeStravaPromptMode(
    input.promptMode ?? STRAVA_PROMPT_MODE_DEFAULT,
  );
  const base: StravaAccountModel = {
    tone: "local",
    headline: "Not connected",
    detail: stravaDisconnectedDetail(promptMode),
    checking: false,
    showConnect: false,
    connectLabel: "Connect Strava",
    connectDisabled: busy !== null,
    connectBusy: busy === "connect",
    showCancel: false,
    cancelDisabled: busy !== null,
    showDisconnect: false,
    disconnectDisabled: busy !== null,
    disconnectBusy: busy === "disconnect",
    showRetryUploads: false,
    retryDisabled: busy !== null,
    retryBusy: busy === "retry",
    uploadSummary: "",
    statusNote: null,
    promptMode,
    promptModeDisabled: false,
    promptHint: stravaPromptHint(promptMode, "disconnected"),
  };

  if (!input.hasBridge) {
    return {
      ...base,
      tone: "local",
      headline: "Unavailable in this build",
      detail:
        "Strava upload is available in the desktop app when connected to a CafeRide account server. Rides stay on this device.",
      promptModeDisabled: true,
      promptHint: stravaPromptHint(promptMode, "unavailable"),
    };
  }
  if (input.authStatus !== "signed_in") {
    return {
      ...base,
      tone: "local",
      headline: "Sign in to connect Strava",
      detail:
        "Strava upload is optional after you sign in. Without an account, rides stay on this device.",
      promptModeDisabled: true,
      promptHint: stravaPromptHint(promptMode, "signed_out"),
    };
  }
  if (!input.state) {
    return {
      ...base,
      tone: "local",
      headline: "Checking Strava connection…",
      detail: "Reading your Strava connection status.",
      checking: true,
      promptHint: stravaPromptHint(promptMode, "checking"),
    };
  }
  const state = input.state;
  const uploadSummary = stravaUploadSummary(state.uploads, input.nowMs);
  const statusNote = state.statusError;
  const counts = stravaUploadCounts(state.uploads);

  if (!state.configured) {
    const unavailable = state.status === "unavailable";
    return {
      ...base,
      tone: "local",
      headline: unavailable ? "Unavailable without an account server" : "Not configured in this build",
      detail: unavailable
        ? "Strava upload needs a CafeRide account server. Rides stay on this device."
        : "Set CAFERIDE_STRAVA_CLIENT_ID or enable Strava in the app config, and deploy the Strava functions on your account server, to enable uploads. Rides stay on this device.",
      uploadSummary,
      statusNote,
      promptModeDisabled: true,
      promptHint: stravaPromptHint(
        promptMode,
        unavailable ? "unavailable" : "unconfigured",
      ),
    };
  }

  if (state.pending) {
    return {
      ...base,
      tone: "busy",
      headline: "Finish connecting Strava in your browser",
      detail:
        "Complete authorization in your browser. This window will update automatically when you're back.",
      checking: false,
      showCancel: true,
      uploadSummary,
      statusNote,
      promptHint: stravaPromptHint(promptMode, "pending"),
    };
  }

  const connection = state.connection;
  if (connection && connection.status !== "active") {
    const statusLabel =
      connection.status === "expired"
        ? "Strava connection expired"
        : connection.status === "revoked"
          ? "Strava connection revoked"
          : "Strava connection needs attention";
    return {
      ...base,
      tone: connection.status === "error" ? "error" : "warn",
      headline: statusLabel,
      detail:
        "Reconnect Strava to keep uploading rides. Nothing is uploaded while the connection is inactive.",
      showConnect: true,
      connectLabel: "Reconnect Strava",
      connectDisabled: busy !== null,
      connectBusy: busy === "connect",
      showDisconnect: true,
      disconnectDisabled: busy !== null,
      disconnectBusy: busy === "disconnect",
      uploadSummary,
      statusNote,
      promptHint: stravaPromptHint(promptMode, "inactive"),
    };
  }

  if (state.connected && connection) {
    return {
      ...base,
      tone: "ok",
      headline: "Connected to Strava",
      detail: stravaConnectedDetail(promptMode),
      showDisconnect: true,
      disconnectDisabled: busy !== null,
      disconnectBusy: busy === "disconnect",
      showRetryUploads: counts.pending > 0 || counts.failed > 0,
      retryDisabled: busy !== null,
      retryBusy: busy === "retry",
      uploadSummary,
      statusNote,
      promptHint: stravaPromptHint(promptMode, "connected"),
    };
  }

  return {
    ...base,
    tone: "local",
    headline: "Not connected",
    showConnect: true,
    connectLabel: "Connect Strava",
    connectDisabled: busy !== null,
    connectBusy: busy === "connect",
    uploadSummary,
    statusNote,
    promptHint: stravaPromptHint(promptMode, "disconnected"),
  };
}

// Prompt copy for the ride-completed dialog. Kept pure so tests can assert the
// exact Upload/Skip and outcome copy without a DOM.
export function stravaPromptRideLine(rideTitle: string): string {
  return `Upload “${rideTitle}” to your Strava account?`;
}

export const STRAVA_PROMPT_NOTE =
  "Only this saved ride is sent to Strava. You can also upload or retry from Bike Locker → History and Account.";
