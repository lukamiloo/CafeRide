// @vitest-environment jsdom
// Browser-level tests (jsdom, mocked preload bridge) for cloud ride-sync UI in
// Bike Locker History and Account: status strip copy/tones, Sync now busy and
// retry states, automatic History refresh after a sync completes, scope refresh
// on account changes, plain-browser/no-sync-bridge fallbacks and Account rows.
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
import type { CaferideSyncBridge, SyncStatus } from "../../../desktop/electron/sync-contract";
import { HistoryView } from "../../src/screens/bike-locker/history-view";
import { AccountView } from "../../src/screens/bike-locker/account-view";
import { makeActivity, makeFreeRide, nextRideId } from "./bike-locker-fixtures";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

afterEach(() => {
  document.body.innerHTML = "";
  delete (window as { caferide?: unknown }).caferide;
  vi.restoreAllMocks();
});

async function until(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function signedOutAuth(overrides: Partial<AuthState> = {}): AuthState {
  return {
    status: "signed_out",
    configured: true,
    providers: { password: true, magicLink: true, google: false },
    user: null,
    profile: null,
    profileError: null,
    pending: null,
    flowError: null,
    ...overrides,
  };
}

function signedInAuth(userId = USER_A, overrides: Partial<AuthState> = {}): AuthState {
  return signedOutAuth({
    status: "signed_in",
    user: {
      id: userId,
      email: userId === USER_A ? "a@example.test" : "b@example.test",
      displayName: userId === USER_A ? "Rider A" : "Rider B",
      handle: userId === USER_A ? "rider_a" : "rider_b",
      avatarKey: null,
    },
    profile: {
      id: userId,
      handle: userId === USER_A ? "rider_a" : "rider_b",
      displayName: userId === USER_A ? "Rider A" : "Rider B",
      avatarKey: null,
      units: "metric",
      visibility: "friends",
    },
    ...overrides,
  });
}

function syncStatus(overrides: Partial<SyncStatus> = {}): SyncStatus {
  return {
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
    ...overrides,
  };
}

function makeAuthBridge(initial: AuthState) {
  let state = initial;
  const listeners = new Set<(state: AuthState) => void>();
  const getState = vi.fn(async () => state);
  const ok = async (): Promise<AuthActionResult> => ({ ok: true, state });
  const bridge: CaferideAuthBridge = {
    getState,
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
    getState,
    emit(next: AuthState) {
      state = next;
      for (const callback of [...listeners]) callback(next);
    },
    listenerCount: () => listeners.size,
  };
}

function makeSyncBridge(initial: SyncStatus, options: { withOnChange?: boolean } = {}) {
  let state = initial;
  const listeners = new Set<(status: SyncStatus) => void>();
  const getStatus = vi.fn(async () => state);
  const syncNow = vi.fn(async (): Promise<SyncStatus> => state);
  const onChange = vi.fn((callback: (status: SyncStatus) => void) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  });
  const bridge: CaferideSyncBridge =
    options.withOnChange === false ? { getStatus, syncNow, onChange } : { getStatus, syncNow, onChange };
  return {
    bridge,
    getStatus,
    syncNow,
    onChange,
    setState(next: SyncStatus) {
      state = next;
    },
    emit(next: SyncStatus) {
      state = next;
      for (const callback of [...listeners]) callback(next);
    },
    listenerCount: () => listeners.size,
  };
}

function statsFor(rides: LocalActivity[]): ActivityStats {
  return {
    activityCount: rides.length,
    totalDurationS: rides.reduce((sum, r) => sum + r.durationS, 0),
    totalDistanceM: rides.reduce((sum, r) => sum + r.distanceM, 0),
    totalElevationGainM: rides.reduce((sum, r) => sum + r.elevationGainM, 0),
    avgPowerW: null,
    avgHeartRateBpm: null,
    maxPowerW: null,
    totalCalories: null,
    totalTssLoad: null,
  };
}

function makeActivitiesBridge(getRides: () => LocalActivity[]) {
  const list = vi.fn(async (query?: ActivityListQuery): Promise<ActivityListResult> => {
    const rides = getRides();
    const offset = query?.offset ?? 0;
    const limit = query?.limit ?? 50;
    return { ok: true, activities: rides.slice(offset, offset + limit), total: rides.length };
  });
  const stats = vi.fn(async (): Promise<ActivityStatsResult> => ({
    ok: true,
    stats: statsFor(getRides()),
  }));
  const bridge: CaferideActivitiesBridge = {
    record: vi.fn(),
    get: vi.fn(),
    list,
    stats,
  };
  return { bridge, list, stats };
}

function setWindowBridge(parts: {
  activities?: CaferideActivitiesBridge;
  auth?: CaferideAuthBridge;
  sync?: CaferideSyncBridge;
}): void {
  (window as { caferide?: unknown }).caferide = parts;
}

describe("History sync strip (jsdom)", () => {
  it("shows 'Saved on this device' with no action when signed out while history keeps working", async () => {
    const rides = [makeFreeRide("Brew Bay", Date.now() - 3600_000)];
    const activities = makeActivitiesBridge(() => rides);
    const auth = makeAuthBridge(signedOutAuth());
    const sync = makeSyncBridge(
      syncStatus({ signedIn: false, state: "idle", pendingCount: 1, lastSyncedAt: null, lastRunAt: null }),
    );
    setWindowBridge({ activities: activities.bridge, auth: auth.bridge, sync: sync.bridge });

    const view = new HistoryView();
    document.body.appendChild(view.el);
    await view.refresh();
    const strip = view.el.querySelector<HTMLElement>("[data-history-sync]")!;
    const text = view.el.querySelector<HTMLElement>("[data-history-sync-text]")!;
    const button = view.el.querySelector<HTMLButtonElement>('[data-history-action="sync"]')!;
    await until(() => text.textContent === "Saved on this device");
    expect(strip.hidden).toBe(false);
    expect(strip.dataset.syncTone).toBe("local");
    expect(button.hidden).toBe(true);
    expect(view.el.textContent).toContain("Brew Bay");
    expect(view.el.querySelectorAll(".ride-item")).toHaveLength(1);
    view.dispose();
  });

  it("runs Sync now, shows busy state and reloads rides after the sync completes", async () => {
    const first = makeActivity({ id: nextRideId(), workoutName: "First Ride" });
    const rides = [first];
    const activities = makeActivitiesBridge(() => rides);
    const auth = makeAuthBridge(signedInAuth());
    const synced = syncStatus();
    const sync = makeSyncBridge(synced);
    setWindowBridge({ activities: activities.bridge, auth: auth.bridge, sync: sync.bridge });

    const view = new HistoryView();
    document.body.appendChild(view.el);
    await view.refresh();
    const strip = view.el.querySelector<HTMLElement>("[data-history-sync]")!;
    const text = view.el.querySelector<HTMLElement>("[data-history-sync-text]")!;
    const button = view.el.querySelector<HTMLButtonElement>('[data-history-action="sync"]')!;
    await until(() => /^Synced · /.test(text.textContent ?? ""));
    expect(strip.hidden).toBe(false);
    expect(strip.dataset.syncTone).toBe("ok");
    expect(button.hidden).toBe(false);
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe("Sync now");
    expect(view.el.textContent).toContain("First Ride");

    // Manual sync: emits syncing, downloads a ride from another device, then
    // completes; the list must reload without an app restart.
    sync.syncNow.mockImplementation(async () => {
      sync.emit(syncStatus({ state: "syncing" }));
      await Promise.resolve();
      rides.push(makeFreeRide("Downloaded Ride", Date.now() - 1800_000));
      const done = syncStatus({ state: "synced", lastSyncedAt: new Date().toISOString() });
      sync.emit(done);
      return done;
    });
    const listCallsBefore = activities.list.mock.calls.length;
    button.click();
    await until(() => button.textContent === "Syncing…");
    expect(button.disabled).toBe(true);
    expect(text.textContent).toBe("Syncing…");
    await until(() => view.el.textContent?.includes("Downloaded Ride") ?? false);
    expect(sync.syncNow).toHaveBeenCalledTimes(1);
    expect(activities.list.mock.calls.length).toBeGreaterThan(listCallsBefore);
    await until(() => button.textContent === "Sync now" && !button.disabled);
    expect(strip.dataset.syncTone).toBe("ok");
    view.dispose();
  });

  it("disables Sync now while a background pass is syncing and refreshes when it finishes", async () => {
    const rides: LocalActivity[] = [makeActivity({ id: nextRideId(), workoutName: "Local Ride" })];
    const activities = makeActivitiesBridge(() => rides);
    const auth = makeAuthBridge(signedInAuth());
    const sync = makeSyncBridge(syncStatus());
    setWindowBridge({ activities: activities.bridge, auth: auth.bridge, sync: sync.bridge });

    const view = new HistoryView();
    document.body.appendChild(view.el);
    await view.refresh();
    const text = view.el.querySelector<HTMLElement>("[data-history-sync-text]")!;
    const button = view.el.querySelector<HTMLButtonElement>('[data-history-action="sync"]')!;
    await until(() => /^Synced · /.test(text.textContent ?? ""));
    const listCallsBefore = activities.list.mock.calls.length;

    sync.emit(syncStatus({ state: "syncing" }));
    expect(text.textContent).toBe("Syncing…");
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe("Syncing…");
    expect(button.getAttribute("aria-busy")).toBe("true");

    rides.push(makeFreeRide("Cloud Synced Ride", Date.now() - 7200_000));
    sync.emit(syncStatus({ state: "synced", lastSyncedAt: new Date().toISOString() }));
    await until(() => view.el.textContent?.includes("Cloud Synced Ride") ?? false);
    expect(activities.list.mock.calls.length).toBeGreaterThan(listCallsBefore);
    await until(() => button.disabled === false && button.textContent === "Sync now");
    expect(text.textContent).toMatch(/^Synced · /);
    view.dispose();
  });

  it("surfaces pending, offline and failed states with clear copy and a retry action", async () => {
    const activities = makeActivitiesBridge(() => [makeActivity({ id: nextRideId() })]);
    const auth = makeAuthBridge(signedInAuth());
    const sync = makeSyncBridge(syncStatus({ state: "idle", pendingCount: 3, lastSyncedAt: null, lastRunAt: null }));
    setWindowBridge({ activities: activities.bridge, auth: auth.bridge, sync: sync.bridge });

    const view = new HistoryView();
    document.body.appendChild(view.el);
    await view.refresh();
    const strip = view.el.querySelector<HTMLElement>("[data-history-sync]")!;
    const text = view.el.querySelector<HTMLElement>("[data-history-sync-text]")!;
    const button = view.el.querySelector<HTMLButtonElement>('[data-history-action="sync"]')!;
    await until(() => text.textContent === "3 rides waiting to upload");
    expect(strip.dataset.syncTone).toBe("warn");
    expect(button.hidden).toBe(false);
    expect(button.textContent).toBe("Sync now");

    sync.emit(
      syncStatus({
        state: "offline",
        pendingCount: 2,
        lastError: "Can't reach the cloud right now. We'll retry automatically.",
      }),
    );
    await until(() => text.textContent === "Offline · 2 rides waiting to upload");
    expect(strip.dataset.syncTone).toBe("warn");
    expect(button.disabled).toBe(false);

    sync.emit(
      syncStatus({
        state: "error",
        pendingCount: 0,
        failedCount: 2,
        lastError: "Some rides couldn't be uploaded.",
      }),
    );
    await until(() => text.textContent === "2 rides couldn't upload");
    expect(strip.dataset.syncTone).toBe("error");
    expect(button.textContent).toBe("Retry sync");
    expect(button.disabled).toBe(false);

    sync.emit(
      syncStatus({
        state: "error",
        failedCount: 0,
        lastError: "Couldn't sync with the cloud.",
      }),
    );
    await until(() => text.textContent === "Couldn't sync with the cloud.");
    expect(strip.dataset.syncTone).toBe("error");
    view.dispose();
  });

  it("shows a recoverable error when manual sync rejects", async () => {
    const activities = makeActivitiesBridge(() => [makeActivity({ id: nextRideId() })]);
    const auth = makeAuthBridge(signedInAuth());
    const sync = makeSyncBridge(syncStatus());
    sync.syncNow.mockRejectedValueOnce(new Error("bridge failure"));
    setWindowBridge({ activities: activities.bridge, auth: auth.bridge, sync: sync.bridge });

    const view = new HistoryView();
    document.body.appendChild(view.el);
    await view.refresh();
    const text = view.el.querySelector<HTMLElement>("[data-history-sync-text]")!;
    const button = view.el.querySelector<HTMLButtonElement>('[data-history-action="sync"]')!;
    await until(() => /^Synced · /.test(text.textContent ?? ""));
    button.click();
    await until(() => text.textContent === "Couldn't sync right now. Try again.");
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe("Retry sync");

    sync.syncNow.mockResolvedValueOnce(syncStatus({ state: "synced", lastSyncedAt: new Date().toISOString() }));
    button.click();
    await until(() => /^Synced · /.test(text.textContent ?? ""));
    expect(sync.syncNow).toHaveBeenCalledTimes(2);
    expect(button.textContent).toBe("Sync now");
    view.dispose();
  });

  it("reloads scoped rides and hides the action when the account signs out or switches", async () => {
    let rides: LocalActivity[] = [makeFreeRide("A Ride", Date.now() - 3600_000, { userId: USER_A })];
    const activities = makeActivitiesBridge(() => rides);
    const auth = makeAuthBridge(signedInAuth(USER_A));
    const sync = makeSyncBridge(syncStatus({ signedIn: true }));
    setWindowBridge({ activities: activities.bridge, auth: auth.bridge, sync: sync.bridge });

    const view = new HistoryView();
    document.body.appendChild(view.el);
    await view.refresh();
    const text = view.el.querySelector<HTMLElement>("[data-history-sync-text]")!;
    const button = view.el.querySelector<HTMLButtonElement>('[data-history-action="sync"]')!;
    await until(() => /^Synced · /.test(text.textContent ?? ""));
    expect(view.el.textContent).toContain("A Ride");

    // Sign out: scope refreshes to the local recordings and the action hides.
    const callsBeforeSignOut = activities.list.mock.calls.length;
    rides = [makeFreeRide("Guest Ride", Date.now() - 1800_000)];
    sync.emit(syncStatus({ signedIn: false, state: "idle", pendingCount: 1, lastSyncedAt: null, lastRunAt: null }));
    auth.emit(signedOutAuth());
    await until(() => text.textContent === "Saved on this device");
    await until(() => view.el.textContent?.includes("Guest Ride") ?? false);
    expect(button.hidden).toBe(true);
    expect(view.el.textContent).not.toContain("A Ride");
    expect(activities.list.mock.calls.length).toBeGreaterThan(callsBeforeSignOut);

    // Another account signs in: scope refreshes again to that account's rides.
    const callsBeforeB = activities.list.mock.calls.length;
    rides = [makeFreeRide("B Ride", Date.now() - 900_000, { userId: USER_B })];
    sync.emit(syncStatus({ signedIn: true, state: "synced", lastSyncedAt: new Date().toISOString() }));
    auth.emit(signedInAuth(USER_B));
    await until(() => view.el.textContent?.includes("B Ride") ?? false);
    expect(activities.list.mock.calls.length).toBeGreaterThan(callsBeforeB);
    await until(() => button.hidden === false && /^Synced · /.test(text.textContent ?? ""));
    expect(view.el.textContent).not.toContain("Guest Ride");
    view.dispose();
  });

  it("keeps the strip hidden and history working when the preload has no sync bridge", async () => {
    const rides = [makeActivity({ id: nextRideId(), workoutName: "Plain History Ride" })];
    const activities = makeActivitiesBridge(() => rides);
    const auth = makeAuthBridge(signedInAuth());
    setWindowBridge({ activities: activities.bridge, auth: auth.bridge });
    const view = new HistoryView();
    document.body.appendChild(view.el);
    await view.refresh();
    expect(view.el.querySelector<HTMLElement>("[data-history-sync]")!.hidden).toBe(true);
    expect(view.el.textContent).toContain("Plain History Ride");
    view.dispose();
  });

  it("disposes bridge subscriptions cleanly", async () => {
    const activities = makeActivitiesBridge(() => [makeActivity({ id: nextRideId() })]);
    const auth = makeAuthBridge(signedInAuth());
    const sync = makeSyncBridge(syncStatus());
    setWindowBridge({ activities: activities.bridge, auth: auth.bridge, sync: sync.bridge });
    const view = new HistoryView();
    document.body.appendChild(view.el);
    await view.refresh();
    expect(auth.listenerCount()).toBe(1);
    expect(sync.listenerCount()).toBe(1);
    view.dispose();
    expect(auth.listenerCount()).toBe(0);
    expect(sync.listenerCount()).toBe(0);
  });
});

describe("Account tab sync row (jsdom)", () => {
  function mountAccount(authState: AuthState, syncBridge: CaferideSyncBridge | undefined) {
    const auth = makeAuthBridge(authState);
    setWindowBridge({ auth: auth.bridge, sync: syncBridge });
    const view = new AccountView();
    document.body.appendChild(view.el);
    return { view, auth };
  }

  it("shows sync status, last-synced detail and a busy-aware Sync now action when signed in", async () => {
    const status = makeSyncBridge(
      syncStatus({ state: "synced", lastSyncedAt: new Date().toISOString(), pendingCount: 0 }),
    );
    const { view } = mountAccount(signedInAuth(), status.bridge);
    const q = <T extends HTMLElement>(sel: string): T => view.el.querySelector(sel) as T;
    await until(() => view.el.dataset.accountState === "signed_in");
    await until(() => q("[data-account-sync-status]").textContent === "Synced · just now");
    expect(q("[data-account-sync-detail]").textContent).toBe("Last synced just now");
    expect(q("[data-account-sync]").hidden).toBe(false);
    const button = q<HTMLButtonElement>('[data-account-action="sync-now"]');
    expect(button.hidden).toBe(false);
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe("Sync now");
    expect(q("[data-account-sync-error]").hidden).toBe(true);

    let resolveSync!: (status: SyncStatus) => void;
    status.syncNow.mockImplementationOnce(
      () => new Promise<SyncStatus>((resolve) => (resolveSync = resolve)),
    );
    button.click();
    await until(() => button.textContent === "Syncing…");
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    resolveSync(syncStatus({ state: "synced", lastSyncedAt: new Date().toISOString() }));
    await until(() => button.textContent === "Sync now" && !button.disabled);
    expect(status.syncNow).toHaveBeenCalledTimes(1);
    expect(q("[data-account-sync-status]").textContent).toBe("Synced · just now");
    view.dispose();
  });

  it("updates live from status broadcasts and shows pending/failed details", async () => {
    const sync = makeSyncBridge(
      syncStatus({
        state: "error",
        failedCount: 2,
        pendingCount: 0,
        lastSyncedAt: null,
        lastRunAt: null,
      }),
    );
    const { view } = mountAccount(signedInAuth(), sync.bridge);
    const q = <T extends HTMLElement>(sel: string): T => view.el.querySelector(sel) as T;
    await until(() => view.el.dataset.accountState === "signed_in");
    await until(() => q("[data-account-sync-status]").textContent === "2 rides couldn't upload");
    expect(q("[data-account-sync-detail]").textContent).toBe("Not synced yet · 2 rides failed");
    const button = q<HTMLButtonElement>('[data-account-action="sync-now"]');
    expect(button.textContent).toBe("Retry sync");
    expect(button.disabled).toBe(false);

    sync.emit(
      syncStatus({
        state: "offline",
        pendingCount: 3,
        failedCount: 0,
        lastSyncedAt: new Date(Date.now() - 5 * 60_000 - 500).toISOString(),
      }),
    );
    await until(() => q("[data-account-sync-status]").textContent === "Offline · 3 rides waiting to upload");
    expect(q("[data-account-sync-detail]").textContent).toBe(
      "Last synced 5 min ago · 3 rides waiting to upload",
    );

    sync.emit(syncStatus({ state: "syncing" }));
    await until(() => q("[data-account-sync-status]").textContent === "Syncing…");
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe("Syncing…");

    sync.emit(
      syncStatus({
        state: "synced",
        pendingCount: 0,
        failedCount: 0,
        lastSyncedAt: new Date().toISOString(),
      }),
    );
    await until(() => q("[data-account-sync-status]").textContent === "Synced · just now");
    expect(q("[data-account-sync-detail]").textContent).toBe("Last synced just now");
    view.dispose();
  });

  it("surfaces a manual sync failure as an alert and recovers on retry", async () => {
    const sync = makeSyncBridge(syncStatus());
    sync.syncNow.mockRejectedValueOnce(new Error("bridge failure"));
    const { view } = mountAccount(signedInAuth(), sync.bridge);
    const q = <T extends HTMLElement>(sel: string): T => view.el.querySelector(sel) as T;
    await until(() => view.el.dataset.accountState === "signed_in");
    await until(() => /^Synced · /.test(q("[data-account-sync-status]").textContent ?? ""));
    const button = q<HTMLButtonElement>('[data-account-action="sync-now"]');
    button.click();
    await until(() => q("[data-account-sync-error]").hidden === false);
    expect(q("[data-account-sync-error]").textContent).toBe("Couldn't sync right now. Try again.");
    expect(q("[data-account-sync-status]").textContent).toBe("Couldn't sync right now. Try again.");
    expect(button.textContent).toBe("Retry sync");
    expect(button.disabled).toBe(false);

    sync.syncNow.mockResolvedValueOnce(syncStatus({ state: "synced", lastSyncedAt: new Date().toISOString() }));
    button.click();
    await until(() => q("[data-account-sync-error]").hidden === true);
    expect(q("[data-account-sync-status]").textContent).toBe("Synced · just now");
    expect(button.textContent).toBe("Sync now");
    view.dispose();
  });

  it("leaves signed-out and unavailable panels unchanged and refreshes sync status on show", async () => {
    const sync = makeSyncBridge(
      syncStatus({ signedIn: true, state: "synced", lastSyncedAt: new Date().toISOString() }),
    );
    const { view, auth } = mountAccount(signedOutAuth(), sync.bridge);
    const q = <T extends HTMLElement>(sel: string): T => view.el.querySelector(sel) as T;
    await until(() => view.el.dataset.accountState === "signed_out");
    expect(q('[data-account-panel="signed_in"]').hidden).toBe(true);
    expect(q('[data-account-panel="signed_out"]').hidden).toBe(false);
    expect(view.el.textContent).toContain(
      "Sign in to back up your rides, gear, rider profile, appearance and privacy to your account and join friends leaderboards. Strava upload is optional after you sign in. Without an account, everything stays on this device and CafeRide keeps working offline.",
    );
    // Sync status is only rendered in the signed-in panel.
    sync.emit(
      syncStatus({ signedIn: true, state: "error", failedCount: 2, lastSyncedAt: null, lastRunAt: null }),
    );
    expect(q('[data-account-panel="signed_out"]').hidden).toBe(false);
    expect(q('[data-account-panel="signed_in"]').hidden).toBe(true);

    // Signing in shows the latest broadcast status immediately.
    auth.emit(signedInAuth());
    await until(() => view.el.dataset.accountState === "signed_in");
    expect(q("[data-account-sync-status]").textContent).toBe("2 rides couldn't upload");
    expect(q("[data-account-sync-detail]").textContent).toBe("Not synced yet · 2 rides failed");

    // Re-entering the tab re-reads the status from main.
    sync.getStatus.mockResolvedValue(
      syncStatus({ state: "synced", lastSyncedAt: new Date().toISOString() }),
    );
    const callsBefore = sync.getStatus.mock.calls.length;
    view.onShow();
    await until(() => q("[data-account-sync-status]").textContent === "Synced · just now");
    expect(sync.getStatus.mock.calls.length).toBeGreaterThan(callsBefore);
    view.dispose();
    expect(sync.listenerCount()).toBe(0);
  });

  it("explains when the build has no sync bridge while signed in (no dead action)", async () => {
    const { view } = mountAccount(signedInAuth(), undefined);
    const q = <T extends HTMLElement>(sel: string): T => view.el.querySelector(sel) as T;
    await until(() => view.el.dataset.accountState === "signed_in");
    expect(q("[data-account-sync-status]").textContent).toBe("Unavailable in this build");
    expect(q("[data-account-sync]").hidden).toBe(true);
    expect(q("[data-account-sync-error]").hidden).toBe(true);
    view.dispose();
  });
});
