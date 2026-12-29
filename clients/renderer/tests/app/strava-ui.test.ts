// @vitest-environment jsdom
// Bike Locker Account Strava card + History Strava status/action tests against
// mocked preload bridges (no network/Supabase). Covers connect/cancel/
// disconnect/retry UI, copy for local-only/unavailable states, account
// changes, History expandable status rows and retry/upload actions.
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ActivityListQuery,
  ActivityListResult,
  ActivityStats,
  ActivityStatsResult,
  CaferideActivitiesBridge,
  LocalActivity,
} from "../../../desktop/electron/activity-contract";
import type {
  AuthActionResult,
  AuthState,
  CaferideAuthBridge,
} from "../../../desktop/electron/auth-contract";
import type {
  CaferideStravaBridge,
  StravaActionResult,
  StravaState,
  StravaUploadStatus,
} from "../../../desktop/electron/strava-contract";
import type { CaferideSyncBridge, SyncStatus } from "../../../desktop/electron/sync-contract";
import {
  PREFERENCES_STORAGE_KEY,
  loadPreferences,
  updatePreferences,
} from "../../src/app/preferences";
import { AccountView } from "../../src/screens/bike-locker/account-view";
import { HistoryView } from "../../src/screens/bike-locker/history-view";
import { makeActivity, nextRideId } from "./bike-locker-fixtures";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

const views: Array<{ dispose(): void; el: HTMLElement }> = [];

afterEach(() => {
  while (views.length > 0) {
    const view = views.pop();
    try {
      view?.dispose();
    } catch {
      // ignore
    }
    view?.el.remove();
  }
  document.body.innerHTML = "";
  window.localStorage.clear();
  delete (window as { caferide?: unknown }).caferide;
  vi.restoreAllMocks();
});

async function until(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for UI state");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function signedInAuth(userId = USER_A): AuthState {
  return {
    status: "signed_in",
    configured: true,
    providers: { password: true, magicLink: true, google: false },
    user: {
      id: userId,
      email: "rider@example.test",
      displayName: "Rider",
      handle: "rider_1",
      avatarKey: null,
    },
    profile: {
      id: userId,
      handle: "rider_1",
      displayName: "Rider",
      avatarKey: null,
      units: "metric",
      visibility: "friends",
    },
    profileError: null,
    pending: null,
    flowError: null,
  };
}

function revokedAuth(): AuthState {
  return {
    status: "signed_out",
    configured: true,
    providers: { password: true, magicLink: true, google: false },
    user: null,
    profile: null,
    profileError: null,
    pending: null,
    flowError: null,
  };
}

function makeAuthBridge(initial: AuthState) {
  let state = initial;
  const listeners = new Set<(state: AuthState) => void>();
  const ok = async (): Promise<AuthActionResult> => ({ ok: true, state });
  const bridge: CaferideAuthBridge = {
    getState: vi.fn(async () => state),
    onChange: (callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    signUp: vi.fn(ok),
    signInWithPassword: vi.fn(ok),
    signInWithMagicLink: vi.fn(ok),
    signInWithGoogle: vi.fn(ok),
    signOut: vi.fn(ok),
    cancelPending: vi.fn(async () => state),
  };
  return {
    bridge,
    emit(next: AuthState) {
      state = next;
      for (const callback of [...listeners]) callback(next);
    },
  };
}

function makeSyncBridge(): CaferideSyncBridge {
  const status: SyncStatus = {
    configured: true,
    signedIn: true,
    state: "synced",
    pendingCount: 0,
    failedCount: 0,
    pendingGearCount: 0,
    failedGearCount: 0,
    lastSyncedAt: new Date().toISOString(),
    lastRunAt: new Date().toISOString(),
    lastError: null,
  };
  return {
    getStatus: vi.fn(async () => status),
    syncNow: vi.fn(async () => status),
    onChange: vi.fn(() => () => {}),
  };
}

function connectedState(uploads: StravaUploadStatus[] = []): StravaState {
  return {
    status: "signed_in",
    configured: true,
    checking: false,
    connected: true,
    connection: {
      status: "active",
      scopes: ["activity:write", "read"],
      connectedAt: "2026-12-01T00:00:00.000Z",
      lastSyncAt: null,
      expiresAt: null,
    },
    pending: null,
    flowError: null,
    statusError: null,
    uploads,
  };
}

function disconnectedState(overrides: Partial<StravaState> = {}): StravaState {
  return {
    ...connectedState(),
    connected: false,
    connection: null,
    ...overrides,
  };
}

function makeStravaBridge(initial: StravaState) {
  let state = initial;
  const listeners = new Set<(state: StravaState) => void>();
  const getState = vi.fn(async () => state);
  const refresh = vi.fn(async () => state);
  const connect = vi.fn(async (): Promise<StravaActionResult> => ({
    ok: true,
    state,
    message: "Finish connecting Strava in your browser.",
  }));
  const cancelConnect = vi.fn(async () => state);
  const disconnect = vi.fn(async (): Promise<StravaActionResult> => ({
    ok: true,
    state,
    message: "Strava disconnected. Encrypted tokens were removed from your account.",
  }));
  const upload = vi.fn(async (_id: string): Promise<StravaActionResult> => ({
    ok: true,
    state,
    message: "Uploaded to Strava.",
  }));
  const retry = vi.fn(async (): Promise<StravaActionResult> => ({
    ok: true,
    state,
    message: "Retrying Strava uploads.",
  }));
  const bridge: CaferideStravaBridge = {
    getState,
    refresh,
    connect,
    cancelConnect,
    disconnect,
    upload,
    retry,
    onChange: (callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
  return {
    bridge,
    getState,
    refresh,
    connect,
    cancelConnect,
    disconnect,
    upload,
    retry,
    emit(next: StravaState) {
      state = next;
      for (const callback of [...listeners]) callback(next);
    },
    set(next: StravaState) {
      state = next;
    },
  };
}

function setBridge(parts: {
  auth?: CaferideAuthBridge;
  sync?: CaferideSyncBridge;
  strava?: CaferideStravaBridge;
  activities?: CaferideActivitiesBridge;
}): void {
  (window as { caferide?: unknown }).caferide = {
    syncHudPreferences: vi.fn(),
    ...parts,
  };
}

function mountAccount(): AccountView {
  const view = new AccountView();
  document.body.appendChild(view.el);
  views.push(view);
  return view;
}

function q<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const el = root.querySelector(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el as T;
}

describe("Account Strava card (jsdom)", () => {
  it("shows Connect when configured/not connected and drives connect/cancel actions", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const strava = makeStravaBridge(disconnectedState());
    const pendingState: StravaState = {
      ...disconnectedState(),
      pending: { kind: "connect", since: 1 },
    };
    strava.connect.mockImplementationOnce(async () => {
      strava.set(pendingState);
      return { ok: true, state: pendingState, message: "Finish connecting Strava in your browser." };
    });
    setBridge({ auth: auth.bridge, sync: makeSyncBridge(), strava: strava.bridge });
    const view = mountAccount();
    await until(() => q(view.el, "[data-strava-headline]").textContent === "Not connected");
    expect(q(view.el, "[data-strava-detail]").textContent).toContain("Upload or Skip prompt");
    const connectBtn = q<HTMLButtonElement>(view.el, '[data-strava-action="connect"]');
    expect(connectBtn.hidden).toBe(false);
    expect(connectBtn.disabled).toBe(false);
    expect(connectBtn.textContent).toBe("Connect Strava");
    expect(q<HTMLButtonElement>(view.el, '[data-strava-action="disconnect"]').hidden).toBe(true);
    expect(q<HTMLButtonElement>(view.el, '[data-strava-action="cancel"]').hidden).toBe(true);

    connectBtn.click();
    await until(() => strava.connect.mock.calls.length === 1);
    await until(() => q(view.el, "[data-strava-headline]").textContent === "Finish connecting Strava in your browser");
    expect(q(view.el, "[data-strava-card]").textContent).toContain(
      "This window will update automatically",
    );
    expect(q<HTMLButtonElement>(view.el, '[data-strava-action="cancel"]').hidden).toBe(false);
    expect(q<HTMLButtonElement>(view.el, '[data-strava-action="connect"]').hidden).toBe(true);
    expect(q(view.el, "[data-strava-info]").textContent).toContain("browser");

    strava.cancelConnect.mockImplementationOnce(async () => {
      const next = disconnectedState({ status: "signed_in", configured: true });
      strava.set(next);
      return next;
    });
    q<HTMLButtonElement>(view.el, '[data-strava-action="cancel"]').click();
    await until(() => q(view.el, "[data-strava-headline]").textContent === "Not connected");
    expect(strava.cancelConnect).toHaveBeenCalledTimes(1);
  });

  it("shows connected status, upload summary, retry and disconnect busy/error handling", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const failed: StravaUploadStatus = {
      activityId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      provider: "strava",
      status: "failed",
      attempts: 2,
      nextAttemptAt: null,
      lastError: "rejected",
      uploadedAt: null,
      updatedAt: null,
    };
    const strava = makeStravaBridge(connectedState([failed]));
    setBridge({ auth: auth.bridge, sync: makeSyncBridge(), strava: strava.bridge });
    const view = mountAccount();
    await until(() => q(view.el, "[data-strava-headline]").textContent === "Connected to Strava");
    expect(q(view.el, "[data-strava-chip]").dataset.stravaTone).toBe("ok");
    expect(q(view.el, "[data-strava-uploads]").textContent).toBe("1 upload failed");
    expect(q<HTMLButtonElement>(view.el, '[data-strava-action="connect"]').hidden).toBe(true);
    const disconnectBtn = q<HTMLButtonElement>(view.el, '[data-strava-action="disconnect"]');
    const retryBtn = q<HTMLButtonElement>(view.el, '[data-strava-action="retry"]');
    expect(disconnectBtn.hidden).toBe(false);
    expect(retryBtn.hidden).toBe(false);

    // Busy state disables the action buttons while the bridge is resolving.
    let releaseRetry!: (result: StravaActionResult) => void;
    strava.retry.mockImplementationOnce(
      () =>
        new Promise<StravaActionResult>((resolve) => {
          releaseRetry = resolve;
        }),
    );
    retryBtn.click();
    await until(() => retryBtn.disabled);
    expect(retryBtn.textContent).toBe("Retrying…");
    expect(retryBtn.getAttribute("aria-busy")).toBe("true");
    expect(disconnectBtn.disabled).toBe(true);
    const retriedState = connectedState([]);
    releaseRetry({ ok: true, state: retriedState, message: "Retrying Strava uploads." });
    await until(() => q(view.el, "[data-strava-uploads]").textContent === "No Strava uploads yet.");
    expect(q(view.el, "[data-strava-info]").textContent).toBe("Retrying Strava uploads.");
    expect(q<HTMLButtonElement>(view.el, '[data-strava-action="retry"]').hidden).toBe(true);

    strava.disconnect.mockImplementationOnce(async () => ({
      ok: false,
      error: { code: "network", message: "Can't reach your account right now. Try again." },
      state: retriedState,
    }));
    disconnectBtn.click();
    await until(() => q(view.el, "[data-strava-error]").hidden === false);
    expect(q(view.el, "[data-strava-error]").textContent).toBe(
      "Can't reach your account right now. Try again.",
    );
    expect(q(view.el, "[data-strava-headline]").textContent).toBe("Connected to Strava");

    strava.disconnect.mockImplementationOnce(async () => {
      const next = disconnectedState();
      strava.set(next);
      return {
        ok: true,
        state: next,
        message: "Strava disconnected. Encrypted tokens were removed from your account.",
      };
    });
    disconnectBtn.click();
    await until(() => q(view.el, "[data-strava-headline]").textContent === "Not connected");
    expect(strava.disconnect).toHaveBeenCalledTimes(2);
    expect(q(view.el, "[data-strava-info]").textContent).toContain("Strava disconnected");
    expect(q<HTMLButtonElement>(view.el, '[data-strava-action="connect"]').hidden).toBe(false);
  });

  it("shows honest unconfigured/no-bridge copy and handles flow/status errors", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const unconfigured = makeStravaBridge(disconnectedState({ configured: false }));
    setBridge({ auth: auth.bridge, sync: makeSyncBridge(), strava: unconfigured.bridge });
    const view = mountAccount();
    await until(() => q(view.el, "[data-strava-headline]").textContent === "Not configured in this build");
    expect(q(view.el, "[data-strava-detail]").textContent).toContain("CAFERIDE_STRAVA_CLIENT_ID");
    expect(q<HTMLButtonElement>(view.el, '[data-strava-action="connect"]').hidden).toBe(true);
    expect(q(view.el, "[data-strava-actions]").hidden).toBe(true);

    view.dispose();
    views.pop();
    unconfigured.emit(connectedState());
    setBridge({ auth: auth.bridge, sync: makeSyncBridge() });
    const noBridge = mountAccount();
    await until(() => q(noBridge.el, "[data-strava-headline]").textContent === "Unavailable in this build");
    expect(q(noBridge.el, "[data-strava-detail]").textContent).toContain("desktop app");

    // Flow error + revoked connection are shown with reconnect copy.
    view.dispose();
    views.pop();
    noBridge.dispose();
    views.pop();
    const base = connectedState();
    const revoked = makeStravaBridge({
      ...base,
      connected: false,
      connection: { ...base.connection!, status: "revoked" },
      flowError: { code: "oauth_cancelled", message: "Strava connection was cancelled." },
    });
    setBridge({ auth: auth.bridge, sync: makeSyncBridge(), strava: revoked.bridge });
    const revokedView = mountAccount();
    await until(() => q(revokedView.el, "[data-strava-headline]").textContent === "Strava connection revoked");
    expect(q(revokedView.el, "[data-strava-detail]").textContent).toContain("Reconnect Strava");
    expect(q(revokedView.el, "[data-strava-error]").textContent).toBe(
      "Strava connection was cancelled.",
    );
    expect(q<HTMLButtonElement>(revokedView.el, '[data-strava-action="connect"]').textContent).toBe(
      "Reconnect Strava",
    );

    // Signing out clears the Strava card state; signing in as another account
    // triggers a fresh getState refresh and never shows the previous data.
    auth.emit(revokedAuth());
    await until(() => revokedView.el.dataset.accountState === "signed_out");
    revoked.set(disconnectedState());
    auth.emit(signedInAuth(USER_B));
    await until(() => revokedView.el.dataset.accountState === "signed_in");
    await until(() => q(revokedView.el, "[data-strava-headline]").textContent === "Not connected");
    expect(q(revokedView.el, "[data-strava-error]").hidden).toBe(true);
  });

  it("refreshes Strava status when the tab is shown", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const strava = makeStravaBridge(disconnectedState());
    setBridge({ auth: auth.bridge, sync: makeSyncBridge(), strava: strava.bridge });
    const view = mountAccount();
    await until(() => q(view.el, "[data-strava-headline]").textContent === "Not connected");
    const before = strava.refresh.mock.calls.length;
    const next = connectedState();
    strava.refresh.mockImplementationOnce(async () => {
      strava.set(next);
      return next;
    });
    view.onShow();
    await until(() => q(view.el, "[data-strava-headline]").textContent === "Connected to Strava");
    expect(strava.refresh.mock.calls.length).toBe(before + 1);
  });

  it("renders an accessible saved-ride mode control, persists live and updates card copy", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const strava = makeStravaBridge(connectedState());
    setBridge({ auth: auth.bridge, sync: makeSyncBridge(), strava: strava.bridge });
    const view = mountAccount();
    await until(() => q(view.el, "[data-strava-headline]").textContent === "Connected to Strava");

    const group = q<HTMLElement>(view.el, ".strava-prompt-modes");
    expect(group.getAttribute("role")).toBe("group");
    expect(group.getAttribute("aria-labelledby")).toBe("locker-strava-prompt-label");
    expect(group.getAttribute("aria-describedby")).toBe("locker-strava-prompt-hint");
    expect(q(view.el, "#locker-strava-prompt-label").textContent).toBe("After each saved ride");
    expect(q(view.el, "[data-strava-preference]").textContent).toContain("Saved on this device");
    const buttons = [
      ...view.el.querySelectorAll<HTMLButtonElement>("[data-strava-prompt-mode]"),
    ];
    expect(buttons.map((btn) => btn.dataset.stravaPromptMode)).toEqual([
      "ask",
      "auto",
      "skip",
    ]);
    expect(buttons.map((btn) => btn.textContent)).toEqual([
      "Ask after each ride",
      "Always upload saved rides",
      "Always skip",
    ]);
    expect(buttons.map((btn) => btn.getAttribute("aria-pressed"))).toEqual([
      "true",
      "false",
      "false",
    ]);
    expect(buttons.every((btn) => !btn.disabled)).toBe(true);
    expect(q(view.el, "[data-strava-prompt-hint]").textContent).toContain(
      "asks whether to upload",
    );
    expect(q(view.el, "[data-strava-detail]").textContent).toContain(
      "Choose Upload or Skip after each saved ride",
    );

    buttons[1]!.click();
    expect(loadPreferences().stravaPromptMode).toBe("auto");
    expect(
      JSON.parse(window.localStorage.getItem(PREFERENCES_STORAGE_KEY) ?? "null").stravaPromptMode,
    ).toBe("auto");
    expect(buttons.map((btn) => btn.getAttribute("aria-pressed"))).toEqual([
      "false",
      "true",
      "false",
    ]);
    expect(buttons[1]!.classList.contains("active")).toBe(true);
    expect(q(view.el, "[data-strava-prompt-hint]").textContent).toContain(
      "upload automatically",
    );
    expect(q(view.el, "[data-strava-detail]").textContent).toContain("upload automatically");

    buttons[2]!.click();
    expect(loadPreferences().stravaPromptMode).toBe("skip");
    expect(q(view.el, "[data-strava-prompt-hint]").textContent).toContain(
      "manually from History or Account",
    );
    expect(q(view.el, "[data-strava-detail]").textContent).toContain(
      "won't prompt or upload automatically",
    );

    // External preference changes rehydrate the control live.
    updatePreferences({ stravaPromptMode: "ask" });
    expect(buttons[0]!.getAttribute("aria-pressed")).toBe("true");
    expect(q(view.el, "[data-strava-prompt-hint]").textContent).toContain(
      "asks whether to upload",
    );
  });

  it("hydrates a stored Strava prompt mode and handles disconnected/unconfigured/signed-out states honestly", async () => {
    window.localStorage.setItem(
      PREFERENCES_STORAGE_KEY,
      JSON.stringify({ stravaPromptMode: "skip" }),
    );
    const auth = makeAuthBridge(signedInAuth());
    const strava = makeStravaBridge(disconnectedState());
    strava.upload.mockResolvedValue({ ok: true, state: disconnectedState(), message: "Uploaded." });
    setBridge({ auth: auth.bridge, sync: makeSyncBridge(), strava: strava.bridge });
    const view = mountAccount();
    await until(() => q(view.el, "[data-strava-headline]").textContent === "Not connected");
    const buttons = [
      ...view.el.querySelectorAll<HTMLButtonElement>("[data-strava-prompt-mode]"),
    ];
    expect(buttons[2]!.getAttribute("aria-pressed")).toBe("true");
    expect(buttons[2]!.classList.contains("active")).toBe(true);
    expect(q(view.el, "[data-strava-prompt-hint]").textContent).toContain(
      "Nothing uploads while disconnected",
    );
    expect(buttons.every((btn) => !btn.disabled)).toBe(true);

    // A configured but disconnected account can still pre-set the local
    // preference; no upload is attempted or promised while disconnected.
    buttons[1]!.click();
    expect(loadPreferences().stravaPromptMode).toBe("auto");
    expect(q(view.el, "[data-strava-prompt-hint]").textContent).toContain(
      "Applies once Strava is connected",
    );
    expect(strava.upload).not.toHaveBeenCalled();

    // Unconfigured builds show honest disabled copy instead of pretending to
    // upload; the stored preference is still hydrated.
    view.dispose();
    views.pop();
    const unconfigured = makeStravaBridge(disconnectedState({ configured: false }));
    setBridge({ auth: auth.bridge, sync: makeSyncBridge(), strava: unconfigured.bridge });
    const unconfiguredView = mountAccount();
    await until(
      () =>
        q(unconfiguredView.el, "[data-strava-headline]").textContent ===
        "Not configured in this build",
    );
    const unconfiguredButtons = [
      ...unconfiguredView.el.querySelectorAll<HTMLButtonElement>("[data-strava-prompt-mode]"),
    ];
    expect(unconfiguredButtons.every((btn) => btn.disabled)).toBe(true);
    expect(unconfiguredButtons[1]!.getAttribute("aria-pressed")).toBe("true");
    expect(q(unconfiguredView.el, "[data-strava-prompt-hint]").textContent).toContain(
      "won't upload any rides",
    );
    unconfiguredButtons[0]!.click();
    expect(loadPreferences().stravaPromptMode).toBe("auto");

    // Without a desktop bridge the preference is disabled with unavailable copy.
    unconfiguredView.dispose();
    views.pop();
    setBridge({ auth: auth.bridge, sync: makeSyncBridge() });
    const noBridgeView = mountAccount();
    await until(
      () =>
        q(noBridgeView.el, "[data-strava-headline]").textContent === "Unavailable in this build",
    );
    const noBridgeButtons = [
      ...noBridgeView.el.querySelectorAll<HTMLButtonElement>("[data-strava-prompt-mode]"),
    ];
    expect(noBridgeButtons.every((btn) => btn.disabled)).toBe(true);
    expect(q(noBridgeView.el, "[data-strava-prompt-hint]").textContent).toContain(
      "unavailable in this build",
    );

    // Signed-out Account hides the Strava card entirely (no preference or
    // upload actions are offered) and points to signing in first.
    noBridgeView.dispose();
    views.pop();
    const signedOutAuth = makeAuthBridge(revokedAuth());
    setBridge({
      auth: signedOutAuth.bridge,
      sync: makeSyncBridge(),
      strava: makeStravaBridge(disconnectedState()).bridge,
    });
    const signedOutView = mountAccount();
    await until(() => signedOutView.el.dataset.accountState === "signed_out");
    expect(q<HTMLElement>(signedOutView.el, '[data-account-panel="signed_in"]').hidden).toBe(true);
    expect(signedOutView.el.textContent).toContain("Strava upload is optional after you sign in");
  });
});

function makeActivitiesBridge(rides: LocalActivity[]) {
  const bridge: CaferideActivitiesBridge = {
    record: vi.fn(),
    get: vi.fn(),
    list: vi.fn(async (query?: ActivityListQuery): Promise<ActivityListResult> => {
      const offset = query?.offset ?? 0;
      const limit = query?.limit ?? 50;
      return { ok: true, activities: rides.slice(offset, offset + limit), total: rides.length };
    }),
    stats: vi.fn(async (): Promise<ActivityStatsResult> => {
      const stats: ActivityStats = {
        activityCount: rides.length,
        totalDurationS: rides.reduce((sum, ride) => sum + ride.durationS, 0),
        totalDistanceM: rides.reduce((sum, ride) => sum + ride.distanceM, 0),
        totalElevationGainM: rides.reduce((sum, ride) => sum + ride.elevationGainM, 0),
        avgPowerW: null,
        avgHeartRateBpm: null,
        maxPowerW: null,
        totalCalories: null,
        totalTssLoad: null,
      };
      return { ok: true, stats };
    }),
  };
  return bridge;
}

function mountHistory(rides: LocalActivity[]): HistoryView {
  setBridge({
    auth: makeAuthBridge(signedInAuth()).bridge,
    sync: makeSyncBridge(),
    activities: makeActivitiesBridge(rides),
  });
  const view = new HistoryView();
  document.body.appendChild(view.el);
  views.push(view);
  return view;
}

describe("History Strava status/actions (jsdom)", () => {
  it("shows per-ride status in expanded detail and retries/uploads through the bridge", async () => {
    const rideId = nextRideId();
    const rides = [makeActivity({ id: rideId, workoutName: "Strava Ride" })];
    setBridge({
      auth: makeAuthBridge(signedInAuth()).bridge,
      sync: makeSyncBridge(),
      activities: makeActivitiesBridge(rides),
    });
    const strava = makeStravaBridge(
      connectedState([
        {
          activityId: rideId,
          provider: "strava",
          status: "failed",
          attempts: 1,
          nextAttemptAt: null,
          lastError: "rejected",
          uploadedAt: null,
          updatedAt: null,
        },
      ]),
    );
    (window as { caferide?: { strava?: CaferideStravaBridge } }).caferide!.strava = strava.bridge;
    const view = new HistoryView();
    document.body.appendChild(view.el);
    views.push(view);
    await view.refresh();
    await until(() => view.el.textContent?.includes("Strava Ride") ?? false);
    q<HTMLButtonElement>(view.el, "[data-ride-toggle]").click();
    await until(() => view.el.querySelector("[data-strava-for]") !== null);
    const block = q<HTMLElement>(view.el, `[data-strava-for="${rideId}"]`);
    expect(block.textContent).toContain("Strava");
    expect(block.textContent).toContain("Strava couldn't accept this ride");
    const retryBtn = q<HTMLButtonElement>(block, '[data-strava-action="retry"]');
    expect(retryBtn.textContent).toBe("Retry upload");

    const uploadedState = connectedState([
      {
        activityId: rideId,
        provider: "strava",
        status: "uploaded",
        attempts: 2,
        nextAttemptAt: null,
        lastError: null,
        uploadedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ]);
    strava.retry.mockImplementationOnce(async () => {
      const next = uploadedState;
      return { ok: true, state: next, upload: next.uploads[0], message: "Uploaded to Strava." };
    });
    retryBtn.click();
    await until(() => strava.retry.mock.calls.length === 1);
    expect(strava.retry).toHaveBeenCalledWith(rideId);
    await until(() => view.el.querySelector('[data-strava-action="upload"]') === null);
    const updated = q<HTMLElement>(view.el, `[data-strava-for="${rideId}"]`);
    expect(updated.textContent).toContain("Uploaded to Strava");
    expect(updated.querySelector("[data-strava-action]")).toBeNull();
  });

  it("offers Upload for not-uploaded rides, shows inline errors and hides Strava when signed out/unconfigured", async () => {
    const rideId = nextRideId();
    const rides = [makeActivity({ id: rideId, workoutName: "Manual Upload Ride" })];
    setBridge({
      auth: makeAuthBridge(signedInAuth()).bridge,
      sync: makeSyncBridge(),
      activities: makeActivitiesBridge(rides),
    });
    const strava = makeStravaBridge(connectedState([]));
    (window as { caferide?: { strava?: CaferideStravaBridge } }).caferide!.strava = strava.bridge;
    const view = new HistoryView();
    document.body.appendChild(view.el);
    views.push(view);
    await view.refresh();
    await until(() => view.el.textContent?.includes("Manual Upload Ride") ?? false);
    q<HTMLButtonElement>(view.el, "[data-ride-toggle]").click();
    await until(() => view.el.querySelector("[data-strava-for]") !== null);
    const uploadBtn = q<HTMLButtonElement>(view.el, `[data-strava-action="upload"]`);
    expect(uploadBtn.textContent).toBe("Upload to Strava");
    strava.upload.mockImplementationOnce(async () => ({
      ok: false,
      error: { code: "not_connected", message: "Strava isn't connected. Reconnect in Bike Locker → Account." },
      state: connectedState(),
    }));
    uploadBtn.click();
    await until(() => view.el.querySelector(".ride-strava-error") !== null);
    expect(view.el.querySelector(".ride-strava-error")?.textContent).toContain("isn't connected");

    // Unconfigured state hides the Strava row entirely; offline/no-upload
    // connected state shows "Not connected" copy instead of a fake button.
    strava.emit(disconnectedState({ configured: false }));
    await until(() => view.el.querySelector("[data-strava-for]") === null);
    strava.emit(disconnectedState({ configured: true }));
    await until(() => view.el.querySelector("[data-strava-for]") !== null);
    const disconnected = q<HTMLElement>(view.el, `[data-strava-for="${rideId}"]`);
    expect(disconnected.textContent).toContain("Not connected · connect in Account");
    expect(disconnected.querySelector("[data-strava-action]")).toBeNull();
  });

  it("hides Strava status without a strava bridge (plain browser/no preload)", async () => {
    const rideId = nextRideId();
    const view = mountHistory([makeActivity({ id: rideId, workoutName: "No Bridge Ride" })]);
    await view.refresh();
    await until(() => view.el.textContent?.includes("No Bridge Ride") ?? false);
    q<HTMLButtonElement>(view.el, "[data-ride-toggle]").click();
    await until(() => view.el.querySelector(".ride-detail:not([hidden])") !== null);
    expect(view.el.querySelector("[data-strava-for]")).toBeNull();
  });
});
