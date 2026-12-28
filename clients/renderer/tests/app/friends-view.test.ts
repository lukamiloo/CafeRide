// @vitest-environment jsdom
// Friends / leaderboard / privacy view tests against mocked preload bridges:
// signed-out/unavailable/loading/error/empty/list states, request actions,
// block confirm/unblock, leaderboard metrics/periods/units/privacy, and
// privacy persistence through preferences + profile/sync bridges.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type AuthState,
  type CaferideAuthBridge,
} from "../../../desktop/electron/auth-contract";
import type {
  CaferideProfileBridge,
  LocalProfile,
} from "../../../desktop/electron/profile-contract";
import type {
  BlockedUser,
  CaferideSocialBridge,
  LeaderboardInput,
  LeaderboardSnapshot,
  SocialActionResult,
  SocialChangeEvent,
  SocialFriend,
  SocialLeaderboardResult,
  SocialRequest,
  SocialSnapshot,
  SocialStateResult,
} from "../../../desktop/electron/social-contract";
import type {
  CaferideSyncBridge,
  SyncStatus,
} from "../../../desktop/electron/sync-contract";
import { loadPreferences, updatePreferences } from "../../src/app/preferences";
import { FriendsListView } from "../../src/screens/friends/friends-list-view";
import { LeaderboardView } from "../../src/screens/friends/leaderboard-view";
import { PrivacyView } from "../../src/screens/friends/privacy-view";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const FRIEND_USER = "33333333-3333-4333-8333-333333333333";
const FRIEND_ID = "44444444-4444-4444-8444-444444444444";
const REQUEST_ID = "55555555-5555-4555-8555-555555555555";
const OUTGOING_ID = "66666666-6666-4666-8666-666666666666";
const BLOCKED_USER = "77777777-7777-4777-8777-777777777777";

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

function signedInAuth(userId = USER_A, handle = "alice_ab12"): AuthState {
  return signedOutAuth({
    status: "signed_in",
    user: { id: userId, email: "alice@example.test", displayName: "Alice", handle, avatarKey: null },
    profile: {
      id: userId,
      handle,
      displayName: "Alice",
      avatarKey: null,
      units: "metric",
      visibility: "friends",
    },
  });
}

function unavailableAuth(): AuthState {
  return signedOutAuth({
    status: "unavailable",
    configured: false,
    providers: { password: false, magicLink: false, google: false },
  });
}

function makeAuthBridge(initial: AuthState) {
  let state = initial;
  const listeners = new Set<(state: AuthState) => void>();
  const getState = vi.fn(async () => state);
  const onChange = vi.fn((callback: (state: AuthState) => void) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  });
  const stub = vi.fn(async () => ({ ok: true as const, state }));
  const bridge: CaferideAuthBridge = {
    getState,
    onChange,
    signUp: stub,
    signInWithPassword: stub,
    signInWithMagicLink: stub,
    signInWithGoogle: stub,
    signOut: stub,
    cancelPending: async () => state,
  };
  return {
    bridge,
    getState,
    setState(next: AuthState) {
      state = next;
    },
    emit(next: AuthState) {
      state = next;
      for (const listener of [...listeners]) listener(next);
    },
  };
}

function friend(overrides: Partial<SocialFriend> = {}): SocialFriend {
  return {
    friendshipId: FRIEND_ID,
    userId: FRIEND_USER,
    handle: "bob_ride",
    displayName: "Bob Rider",
    avatarKey: null,
    friendsSince: "2026-12-20T10:00:00.000Z",
    ...overrides,
  };
}

function incoming(overrides: Partial<SocialRequest> = {}): SocialRequest {
  return {
    friendshipId: REQUEST_ID,
    direction: "incoming",
    userId: "88888888-8888-4888-8888-888888888888",
    handle: "carol_k",
    displayName: "Carol K",
    avatarKey: null,
    createdAt: "2026-12-21T10:00:00.000Z",
    ...overrides,
  };
}

function outgoing(overrides: Partial<SocialRequest> = {}): SocialRequest {
  return {
    friendshipId: OUTGOING_ID,
    direction: "outgoing",
    userId: "99999999-9999-4999-8999-999999999999",
    handle: "dave_out",
    displayName: "Dave Out",
    avatarKey: null,
    createdAt: "2026-12-22T10:00:00.000Z",
    ...overrides,
  };
}

function blocked(overrides: Partial<BlockedUser> = {}): BlockedUser {
  return {
    userId: BLOCKED_USER,
    handle: "erin_blocked",
    displayName: "Erin Blocked",
    avatarKey: null,
    blockedAt: "2026-12-23T10:00:00.000Z",
    ...overrides,
  };
}

function socialSnapshot(overrides: Partial<SocialSnapshot> = {}): SocialSnapshot {
  const now = new Date().toISOString();
  return {
    configured: true,
    signedIn: true,
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
    blocked: [],
    friendsUpdatedAt: now,
    requestsUpdatedAt: now,
    blockedUpdatedAt: now,
    ...overrides,
  };
}

function makeSocialBridge(initialState: SocialSnapshot) {
  let state = initialState;
  const listeners = new Set<(event: SocialChangeEvent) => void>();
  const getState = vi.fn(
    async (): Promise<SocialStateResult> => ({ ok: true, state }),
  );
  const refresh = vi.fn(async (): Promise<SocialStateResult> => ({ ok: true, state }));
  const getLeaderboard = vi.fn(async (input: LeaderboardInput): Promise<SocialLeaderboardResult> => ({
    ok: true,
    leaderboard: {
      metric: input.metric,
      period: input.period,
      rows: [],
      fetchedAt: null,
    } as LeaderboardSnapshot,
  }));
  const refreshLeaderboard = vi.fn(
    async (input: LeaderboardInput): Promise<SocialLeaderboardResult> => ({
      ok: true,
      leaderboard: {
        metric: input.metric,
        period: input.period,
        rows: [],
        fetchedAt: new Date().toISOString(),
      } as LeaderboardSnapshot,
    }),
  );
  const okAction = vi.fn(async (): Promise<SocialActionResult> => ({ ok: true as const, state }));
  const sendRequest = vi.fn(async (_input: { handle: string }): Promise<SocialActionResult> => ({
    ok: true,
    state,
  }));
  const respondRequest = vi.fn(async (): Promise<SocialActionResult> => ({ ok: true, state }));
  const removeFriend = vi.fn(async (): Promise<SocialActionResult> => ({ ok: true, state }));
  const blockUser = vi.fn(async (): Promise<SocialActionResult> => ({ ok: true, state }));
  const unblockUser = vi.fn(async (): Promise<SocialActionResult> => ({ ok: true, state }));
  const onChange = vi.fn((callback: (event: SocialChangeEvent) => void) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  });
  const bridge: CaferideSocialBridge = {
    getState,
    refresh,
    getLeaderboard,
    refreshLeaderboard,
    sendRequest,
    respondRequest,
    removeFriend,
    blockUser,
    unblockUser,
    onChange,
  };
  return {
    bridge,
    getState,
    refresh,
    getLeaderboard,
    refreshLeaderboard,
    sendRequest,
    respondRequest,
    removeFriend,
    blockUser,
    blockUnused: okAction,
    unblockUser,
    setState(next: SocialSnapshot) {
      state = next;
    },
    getStateValue: () => state,
    emitChange(event: SocialChangeEvent) {
      state = event.state;
      for (const listener of [...listeners]) listener(event);
    },
  };
}

function localProfile(overrides: Partial<LocalProfile> = {}): LocalProfile {
  return {
    scope: USER_A,
    userId: USER_A,
    handle: "alice_ab12",
    displayName: "Alice",
    avatarKey: null,
    weightKg: 70,
    ftpW: 220,
    units: "metric",
    visibility: "friends",
    leaderboardOptOut: false,
    appearance: {
      version: 1,
      rider: { jersey: "#f6c85f", helmet: "#4fd1c5", shorts: "#1f2937" },
      bike: { frame: "#60a5fa", accent: "#fb7185", wheels: "#e5e7eb" },
    },
    origin: "local",
    uploadState: "synced",
    cloudUpdatedAt: null,
    syncedAt: null,
    claimedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeProfileBridge() {
  const save = vi.fn(
    async (): Promise<{ ok: true; profile: LocalProfile } | { ok: false; error: { code: "invalid_input"; message: string } }> => ({
      ok: true,
      profile: localProfile(),
    }),
  );
  const getState = vi.fn(async () => ({
    ok: true as const,
    profile: localProfile(),
    signedIn: true,
  }));
  const onChange = vi.fn(() => () => {});
  const bridge: CaferideProfileBridge = { getState, save, onChange };
  return { bridge, getState, save, onChange };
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
    pendingProfileCount: 0,
    failedProfileCount: 0,
    lastSyncedAt: new Date().toISOString(),
    lastRunAt: new Date().toISOString(),
    lastError: null,
    ...overrides,
  };
}

function makeSyncBridge(initial = syncStatus()) {
  let status = initial;
  const listeners = new Set<(status: SyncStatus) => void>();
  const getStatus = vi.fn(async () => status);
  const syncNow = vi.fn(async () => status);
  const onChange = vi.fn((callback: (status: SyncStatus) => void) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  });
  const bridge: CaferideSyncBridge = { getStatus, syncNow, onChange };
  return {
    bridge,
    getStatus,
    syncNow,
    setStatus(next: SyncStatus) {
      status = next;
    },
    emit(next: SyncStatus) {
      status = next;
      for (const listener of [...listeners]) listener(next);
    },
  };
}

type WindowWithBridges = {
  caferide?: {
    auth?: CaferideAuthBridge;
    social?: CaferideSocialBridge;
    profile?: CaferideProfileBridge;
    sync?: CaferideSyncBridge;
    syncHudPreferences?: (json: string) => void;
    exitFullscreen?: () => void;
  };
};

function setBridges(bridges: {
  auth?: CaferideAuthBridge;
  social?: CaferideSocialBridge;
  profile?: CaferideProfileBridge;
  sync?: CaferideSyncBridge;
}): void {
  const target = window as unknown as WindowWithBridges;
  if (Object.keys(bridges).length === 0) {
    delete target.caferide;
    return;
  }
  target.caferide = {
    syncHudPreferences: () => {},
    exitFullscreen: () => {},
    ...bridges,
  };
}

const mounted: Array<{ dispose(): void; el: HTMLElement }> = [];

function mount<T extends { el: HTMLElement; dispose(): void }>(view: T): T {
  document.body.appendChild(view.el);
  mounted.push(view);
  return view;
}

function q<T extends HTMLElement>(root: HTMLElement, selector: string): T {
  const el = root.querySelector(selector);
  if (!el) throw new Error(`missing element ${selector}`);
  return el as T;
}

async function until(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for UI state");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

afterEach(() => {
  while (mounted.length > 0) {
    const view = mounted.pop();
    view?.dispose();
    view?.el.remove();
  }
  delete (window as unknown as WindowWithBridges).caferide;
  window.localStorage.clear();
  vi.restoreAllMocks();
});

function buffer(ms = 10): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe("FriendsListView", () => {
  it("shows unavailable and signed-out states without faking social actions", async () => {
    setBridges({});
    const noBridge = mount(new FriendsListView());
    expect(noBridge.el.dataset.friendsView).toBe("unavailable");
    expect(noBridge.el.textContent).toContain("desktop app");

    const auth = makeAuthBridge(signedOutAuth());
    const social = makeSocialBridge(socialSnapshot({ signedIn: false }));
    setBridges({ auth: auth.bridge, social: social.bridge });
    const signedOut = mount(new FriendsListView());
    await until(() => signedOut.el.dataset.friendsView === "signed_out");
    expect(q(signedOut.el, '[data-friends-panel="signed_out"]').hidden).toBe(false);
    expect(signedOut.el.textContent).toContain("Sign in to add friends");
    expect(signedOut.el.textContent).toContain("Bike Locker → Account");
    expect(social.getState).not.toHaveBeenCalled();

    auth.emit(unavailableAuth());
    await until(() => signedOut.el.dataset.friendsView === "unavailable");
    expect(q(signedOut.el, "[data-friends-unavailable-copy]").textContent).toContain(
      "isn't connected to a CafeRide account server",
    );
  });

  it("shows an honest disabled state when accounts are on but the friends feature is off", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const social = makeSocialBridge(socialSnapshot({ configured: false, signedIn: false }));
    setBridges({ auth: auth.bridge, social: social.bridge });
    const view = mount(new FriendsListView());
    await until(() => view.el.dataset.friendsView === "unavailable");
    expect(q(view.el, "[data-friends-unavailable-copy]").textContent).toContain(
      "Friends and leaderboards are turned off in this build",
    );
    expect(social.refresh).not.toHaveBeenCalled();
  });

  it("renders cached friends, requests and blocked riders, then refreshes on entry", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const social = makeSocialBridge(
      socialSnapshot({
        friends: [friend()],
        incomingRequests: [incoming()],
        outgoingRequests: [outgoing()],
        blocked: [blocked()],
      }),
    );
    setBridges({ auth: auth.bridge, social: social.bridge });
    const view = mount(new FriendsListView());
    await until(() => view.el.dataset.friendsView === "ready");
    await until(() => social.refresh.mock.calls.length === 1);
    expect(q(view.el, '[data-friends-panel="ready"]').hidden).toBe(false);
    expect(q(view.el, "[data-friends-friends-count]").textContent).toContain("1");
    expect(q(view.el, "[data-friends-friends-list]").textContent).toContain("Bob Rider");
    expect(q(view.el, "[data-friends-friends-list]").textContent).toContain("@bob_ride");
    expect(q(view.el, "[data-friends-incoming-list]").textContent).toContain("Carol K");
    expect(q(view.el, "[data-friends-outgoing-list]").textContent).toContain("Dave Out");
    expect(q(view.el, '[data-friends-section="blocked"]').hidden).toBe(false);
    expect(q(view.el, "[data-friends-blocked-list]").textContent).toContain("Erin Blocked");
    expect(q(view.el, "#friends-handle-desc").textContent).toContain("Bike Locker");
    expect(view.el.textContent).toContain("Send a friend request by rider handle");
    view.onShow();
    await until(() => social.refresh.mock.calls.length === 2);
  });

  it("validates friend handles, sends normalized requests and shows domain errors", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const social = makeSocialBridge(socialSnapshot());
    setBridges({ auth: auth.bridge, social: social.bridge });
    const view = mount(new FriendsListView());
    await until(() => view.el.dataset.friendsView === "ready");
    const input = q<HTMLInputElement>(view.el, "#friends-handle-input");
    const form = q<HTMLFormElement>(view.el, "[data-friends-add-form]");
    q<HTMLButtonElement>(view.el, "[data-friends-send]");
    form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    expect(q(view.el, "#friends-handle-error").hidden).toBe(false);
    expect(q(view.el, "#friends-handle-error").textContent).toContain("Enter a rider handle");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(social.sendRequest).not.toHaveBeenCalled();

    input.value = " @BoB_Ride ";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    social.sendRequest.mockResolvedValueOnce({
      ok: true,
      state: socialSnapshot({ friends: [friend()] }),
    });
    form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    await until(() => social.sendRequest.mock.calls.length === 1);
    expect(social.sendRequest).toHaveBeenCalledWith({ handle: "bob_ride" });
    await until(() => view.el.textContent?.includes("Friend request sent to @bob_ride") === true);
    expect(input.value).toBe("");
    expect(q(view.el, "[data-friends-friends-list]").textContent).toContain("Bob Rider");

    input.value = "nobody_here";
    social.sendRequest.mockResolvedValueOnce({
      ok: false,
      error: { code: "not_found", message: "No rider with that handle." },
    });
    form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    await until(() => q(view.el, "[data-friends-banner]").hidden === false);
    expect(q(view.el, "[data-friends-banner]").textContent).toBe("No rider with that handle.");
    expect(q(view.el, "[data-friends-banner]").getAttribute("role")).toBe("alert");
    expect(input.value).toBe("nobody_here");
  });

  it("handles accept/decline/cancel/remove, two-step block, unblock and not_found refresh", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const social = makeSocialBridge(
      socialSnapshot({
        friends: [friend()],
        incomingRequests: [incoming()],
        outgoingRequests: [outgoing()],
        blocked: [blocked()],
      }),
    );
    setBridges({ auth: auth.bridge, social: social.bridge });
    const view = mount(new FriendsListView());
    await until(() => view.el.dataset.friendsView === "ready");
    social.refresh.mockClear();

    const next = socialSnapshot({
      friends: [friend()],
      blocked: [blocked()],
    });
    social.respondRequest.mockResolvedValueOnce({ ok: true, state: next });
    q<HTMLButtonElement>(view.el, '[data-friends-action="accept"]').click();
    await until(() => social.respondRequest.mock.calls.length === 1);
    expect(social.respondRequest).toHaveBeenCalledWith({
      friendshipId: REQUEST_ID,
      accept: true,
    });
    await until(() => view.el.textContent?.includes("You're now friends") === true);
    expect(q(view.el, "[data-friends-incoming-list]").children.length).toBe(0);

    social.removeFriend.mockResolvedValueOnce({ ok: true, state: socialSnapshot() });
    q<HTMLButtonElement>(view.el, '[data-friends-action="remove"]').click();
    await until(() => social.removeFriend.mock.calls.length === 1);
    expect(social.removeFriend).toHaveBeenCalledWith({ friendshipId: FRIEND_ID });
    await until(() => view.el.textContent?.includes("Removed @bob_ride") === true);

    // Two-step block confirmation.
    social.setState(
      socialSnapshot({ friends: [friend()], blocked: [blocked()] }),
    );
    auth.emit(signedInAuth());
    // Force a fresh snapshot via social change event.
    social.emitChange({
      state: socialSnapshot({ friends: [friend()], blocked: [blocked()] }),
      leaderboardInvalidated: false,
    });
    q<HTMLButtonElement>(view.el, '[data-friends-action="block"]').click();
    expect(social.blockUser).not.toHaveBeenCalled();
    const actions = q(view.el, "[data-friends-friends-list]");
    expect(actions.textContent).toContain("Block @bob_ride?");
    q<HTMLButtonElement>(view.el, '[data-friends-action="block-cancel"]').click();
    expect(social.blockUser).not.toHaveBeenCalled();

    q<HTMLButtonElement>(view.el, '[data-friends-action="block"]').click();
    const blockedNext = socialSnapshot({ blocked: [blocked(), blocked({ userId: FRIEND_USER, handle: "bob_ride", displayName: "Bob Rider" })] });
    social.blockUser.mockResolvedValueOnce({ ok: true, state: blockedNext });
    q<HTMLButtonElement>(view.el, '[data-friends-action="block-confirm"]').click();
    await until(() => social.blockUser.mock.calls.length === 1);
    expect(social.blockUser).toHaveBeenCalledWith({ userId: FRIEND_USER });
    await until(() => view.el.textContent?.includes("Blocked @bob_ride") === true);

    const unblockedNext = socialSnapshot({ blocked: [blocked()] });
    social.unblockUser.mockResolvedValueOnce({ ok: true, state: unblockedNext });
    // Find the unblock button for Bob (second row) and click it.
    const unblockButtons = [...view.el.querySelectorAll<HTMLButtonElement>('[data-friends-action="unblock"]')];
    unblockButtons[unblockButtons.length - 1]?.click();
    await until(() => social.unblockUser.mock.calls.length === 1);
    expect(social.unblockUser).toHaveBeenCalledWith({ userId: FRIEND_USER });
    await until(() => view.el.textContent?.includes("Unblocked @bob_ride") === true);

    // not_found action error displays message and triggers a list refresh.
    social.emitChange({
      state: socialSnapshot({ friends: [friend()], blocked: [blocked()] }),
      leaderboardInvalidated: false,
    });
    social.refresh.mockClear();
    social.removeFriend.mockResolvedValueOnce({
      ok: false,
      error: { code: "not_found", message: "That friend or request was already removed." },
    });
    const remove = q<HTMLButtonElement>(view.el, '[data-friends-action="remove"]');
    remove.click();
    await until(() => q(view.el, "[data-friends-banner]").hidden === false);
    expect(q(view.el, "[data-friends-banner]").textContent).toBe(
      "That friend or request was already removed.",
    );
    await until(() => social.refresh.mock.calls.length >= 1);
  });

  it("keeps cached lists and shows a refresh banner when refresh fails, and isolates accounts on switch", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const social = makeSocialBridge(socialSnapshot({ friends: [friend()] }));
    social.refresh.mockResolvedValue({
      ok: false,
      error: { code: "network", message: "Can't reach the cloud right now. Try again." },
    });
    setBridges({ auth: auth.bridge, social: social.bridge });
    const view = mount(new FriendsListView());
    await until(() => view.el.dataset.friendsView === "ready");
    await until(() => social.refresh.mock.calls.length === 1);
    await until(() => q(view.el, "[data-friends-banner]").hidden === false);
    expect(q(view.el, "[data-friends-banner]").textContent).toContain("Can't reach the cloud");
    expect(q(view.el, "[data-friends-friends-list]").textContent).toContain("Bob Rider");

    // Account B gets its own snapshot and A's cached list is cleared during load.
    const emptyB = socialSnapshot({ friends: [] });
    social.setState(emptyB);
    social.getState.mockResolvedValueOnce({ ok: true, state: emptyB });
    social.refresh.mockResolvedValue({ ok: true, state: emptyB });
    auth.emit(signedInAuth(USER_B, "bob_other"));
    expect(view.el.dataset.friendsView).toBe("loading");
    expect(q(view.el, '[data-friends-panel="ready"]').textContent).not.toContain("Bob Rider");
    await until(() => view.el.dataset.friendsView === "ready");
    expect(q(view.el, "[data-friends-friends-list]").textContent).not.toContain("Bob Rider");
    expect(q(view.el, "[data-friends-friends-empty]").hidden).toBe(false);

    auth.emit(signedOutAuth());
    await until(() => view.el.dataset.friendsView === "signed_out");
    expect(view.el.textContent).not.toContain("Bob Rider");
  });
});

describe("LeaderboardView", () => {
  function lbRows() {
    return [
      {
        rank: 1,
        userId: USER_A,
        handle: "alice_ab12",
        displayName: "Alice",
        avatarKey: null,
        value: 12400,
        isSelf: true,
      },
      {
        rank: 2,
        userId: FRIEND_USER,
        handle: "bob_ride",
        displayName: "Bob Rider",
        avatarKey: null,
        value: 8200,
        isSelf: false,
      },
    ];
  }

  it("loads cached rows on show, refreshes, switches metrics/periods and updates units live", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const social = makeSocialBridge(socialSnapshot({ friends: [friend()] }));
    const cached: LeaderboardSnapshot = {
      metric: "distance_m",
      period: "weekly",
      rows: lbRows(),
      fetchedAt: "2026-12-27T12:00:00.000Z",
    };
    social.getLeaderboard.mockResolvedValueOnce({ ok: true, leaderboard: cached });
    social.refreshLeaderboard.mockResolvedValueOnce({ ok: true, leaderboard: cached });
    setBridges({ auth: auth.bridge, social: social.bridge });
    const privacy = vi.fn();
    const openFriends = vi.fn();
    const view = mount(new LeaderboardView(privacy, openFriends));
    await buffer();
    auth.emit(signedInAuth());
    view.onShow();
    await until(() => view.el.dataset.leaderboardView === "ready");
    await until(() => social.refreshLeaderboard.mock.calls.length >= 1);
    expect(social.getLeaderboard).toHaveBeenCalledWith({ metric: "distance_m", period: "weekly" });
    expect(social.refreshLeaderboard).toHaveBeenCalledWith({ metric: "distance_m", period: "weekly" });
    expect(q(view.el, "[data-leaderboard-list]").textContent).toContain("12.4 km");
    expect(q(view.el, "[data-leaderboard-list]").textContent).toContain("#1");
    expect(q(view.el, "[data-leaderboard-list]").textContent).toContain("You");
    expect(q(view.el, ".leaderboard-row.is-self")).toBeTruthy();
    expect(q(view.el, '[data-leaderboard-metric="distance_m"]').getAttribute("aria-pressed")).toBe("true");
    expect(q(view.el, '[data-leaderboard-period="weekly"]').getAttribute("aria-pressed")).toBe("true");

    // Imperial switch re-renders values without refetching.
    updatePreferences({ units: "imperial" });
    await until(() => q(view.el, "[data-leaderboard-list]").textContent?.includes("7.7 mi") === true);
    expect(social.refreshLeaderboard).toHaveBeenCalledTimes(1);

    // Metric/period change requests the new combination.
    social.getLeaderboard.mockResolvedValue({
      ok: true,
      leaderboard: { metric: "rides", period: "monthly", rows: [], fetchedAt: null },
    });
    social.refreshLeaderboard.mockResolvedValue({
      ok: true,
      leaderboard: {
        metric: "rides",
        period: "monthly",
        rows: [],
        fetchedAt: "2026-12-27T12:05:00.000Z",
      },
    });
    q<HTMLButtonElement>(view.el, '[data-leaderboard-metric="rides"]').click();
    await until(() => social.getLeaderboard.mock.calls.length >= 2);
    social.refreshLeaderboard.mockResolvedValueOnce({
      ok: true,
      leaderboard: {
        metric: "rides",
        period: "monthly",
        rows: [
          {
            rank: 1,
            userId: FRIEND_USER,
            handle: "bob_ride",
            displayName: "Bob Rider",
            avatarKey: null,
            value: 12,
            isSelf: false,
          },
        ],
        fetchedAt: "2026-12-27T12:05:00.000Z",
      },
    });
    q<HTMLButtonElement>(view.el, '[data-leaderboard-period="monthly"]').click();
    await until(() =>
      social.refreshLeaderboard.mock.calls.some(
        (call) => call[0].metric === "rides" && call[0].period === "monthly",
      ),
    );
    await until(() => view.el.textContent?.includes("12 rides") === true);
    expect(q(view.el, "[data-leaderboard-empty]").hidden).toBe(true);
  });

  it("shows privacy/opt-out notice, empty copy and opens the privacy tab", async () => {
    updatePreferences({ leaderboardOptOut: true });
    const auth = makeAuthBridge(signedInAuth());
    const social = makeSocialBridge(socialSnapshot());
    social.getLeaderboard.mockResolvedValue({
      ok: true,
      leaderboard: { metric: "distance_m", period: "weekly", rows: [], fetchedAt: "2026-12-27T12:00:00.000Z" },
    });
    social.refreshLeaderboard.mockResolvedValue({
      ok: true,
      leaderboard: { metric: "distance_m", period: "weekly", rows: [], fetchedAt: "2026-12-27T12:00:00.000Z" },
    });
    setBridges({ auth: auth.bridge, social: social.bridge });
    const onOpenPrivacy = vi.fn();
    const view = mount(new LeaderboardView(onOpenPrivacy));
    await buffer();
    auth.emit(signedInAuth());
    view.onShow();
    await until(() => view.el.dataset.leaderboardView === "ready");
    await until(() => q(view.el, "[data-leaderboard-empty]").hidden === false);
    expect(q(view.el, "[data-leaderboard-privacy]").hidden).toBe(false);
    expect(q(view.el, "[data-leaderboard-privacy-text]").textContent).toContain("opted out");
    expect(q(view.el, "[data-leaderboard-empty-body]").textContent).toContain("opted out");
    q<HTMLButtonElement>(view.el, '[data-leaderboard-action="open-privacy"]').click();
    expect(onOpenPrivacy).toHaveBeenCalledTimes(1);
  });

  it("shows loading, error/retry, keeps cached rows on refresh error, and refreshes on social invalidation", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const social = makeSocialBridge(socialSnapshot({ friends: [friend()] }));
    let release!: (value: Awaited<ReturnType<typeof social.getLeaderboard>>) => void;
    social.getLeaderboard.mockImplementationOnce(
      () => new Promise((resolve) => (release = resolve)),
    );
    setBridges({ auth: auth.bridge, social: social.bridge });
    const view = mount(new LeaderboardView());
    await buffer();
    auth.emit(signedInAuth());
    view.onShow();
    await until(() => q(view.el, "[data-leaderboard-loading]").hidden === false);
    release({
      ok: true,
      leaderboard: { metric: "distance_m", period: "weekly", rows: [], fetchedAt: null },
    });
    social.refreshLeaderboard.mockResolvedValueOnce({
      ok: false,
      error: { code: "network", message: "Can't reach the cloud right now. Try again." },
    });
    await until(() => view.el.dataset.leaderboardView === "error");
    expect(q(view.el, "[data-leaderboard-error-message]").textContent).toContain("Can't reach");
    social.getLeaderboard.mockResolvedValueOnce({
      ok: true,
      leaderboard: {
        metric: "distance_m",
        period: "weekly",
        rows: lbRows(),
        fetchedAt: "2026-12-27T12:00:00.000Z",
      },
    });
    social.refreshLeaderboard.mockResolvedValueOnce({
      ok: true,
      leaderboard: {
        metric: "distance_m",
        period: "weekly",
        rows: lbRows(),
        fetchedAt: "2026-12-27T12:00:00.000Z",
      },
    });
    q<HTMLButtonElement>(view.el, '[data-leaderboard-action="retry"]').click();
    await until(() => view.el.dataset.leaderboardView === "ready");
    await until(() => q(view.el, "[data-leaderboard-list]").textContent?.includes("Alice") === true);

    // A failed refresh keeps cached rows + banner.
    social.getLeaderboard.mockResolvedValueOnce({
      ok: true,
      leaderboard: {
        metric: "distance_m",
        period: "weekly",
        rows: lbRows(),
        fetchedAt: "2026-12-27T12:00:00.000Z",
      },
    });
    social.refreshLeaderboard.mockResolvedValueOnce({
      ok: false,
      error: { code: "unavailable", message: "The cloud is unavailable right now. Try again." },
    });
    view.onShow();
    await until(() => q(view.el, "[data-leaderboard-banner]").hidden === false);
    expect(q(view.el, "[data-leaderboard-list]").textContent).toContain("Alice");
    expect(q(view.el, "[data-leaderboard-banner]").textContent).toContain("unavailable");

    // Friend graph / privacy invalidation while active triggers a reload.
    const callsBefore = social.getLeaderboard.mock.calls.length;
    social.emitChange({ state: socialSnapshot({ friends: [] }), leaderboardInvalidated: true });
    await until(() => social.getLeaderboard.mock.calls.length > callsBefore);
  });

  it("handles signed-out auth state and bridge unavailable state cleanly", async () => {
    setBridges({});
    const noBridge = mount(new LeaderboardView());
    expect(noBridge.el.dataset.leaderboardView).toBe("unavailable");
    const auth = makeAuthBridge(signedOutAuth());
    const social = makeSocialBridge(socialSnapshot({ signedIn: false }));
    setBridges({ auth: auth.bridge, social: social.bridge });
    const view = mount(new LeaderboardView());
    await until(() => view.el.dataset.leaderboardView === "signed_out");
    expect(view.el.textContent).toContain("Sign in to see friends leaderboards");
    expect(social.getLeaderboard).not.toHaveBeenCalled();
  });

  it("shows the disabled state when the friends feature is off", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const social = makeSocialBridge(socialSnapshot({ configured: false, signedIn: false }));
    social.getLeaderboard.mockResolvedValue({
      ok: false,
      error: { code: "disabled", message: "Friends and leaderboards are turned off in this build." },
    });
    social.refreshLeaderboard.mockResolvedValue({
      ok: false,
      error: { code: "disabled", message: "Friends and leaderboards are turned off in this build." },
    });
    setBridges({ auth: auth.bridge, social: social.bridge });
    const view = mount(new LeaderboardView());
    await buffer();
    auth.emit(signedInAuth());
    view.onShow();
    await until(() => view.el.dataset.leaderboardView === "unavailable");
    expect(q(view.el, "[data-leaderboard-unavailable-copy]").textContent).toContain(
      "Friends and leaderboards are turned off in this build",
    );
    expect(social.refreshLeaderboard).not.toHaveBeenCalled();
  });
});

describe("PrivacyView", () => {
  it("edits visibility and leaderboard opt-out locally when signed out, through preferences + profile bridge", async () => {
    const auth = makeAuthBridge(signedOutAuth());
    const profile = makeProfileBridge();
    const sync = makeSyncBridge(syncStatus({ signedIn: false }));
    setBridges({ auth: auth.bridge, profile: profile.bridge, sync: sync.bridge });
    const view = mount(new PrivacyView());
    await until(() => view.el.querySelector("[data-privacy-auth-note]")?.textContent?.includes("Saved on this device") === true);
    expect(loadPreferences().visibility).toBe("friends");
    expect(loadPreferences().leaderboardOptOut).toBe(false);
    expect(q(view.el, '[data-privacy-visibility="friends"]').getAttribute("aria-pressed")).toBe("true");
    expect(q<HTMLInputElement>(view.el, "#privacy-leaderboard").checked).toBe(true);
    expect(q(view.el, "[data-privacy-blocked-note]").textContent).toContain("Sign in to see");

    profile.save.mockResolvedValueOnce({ ok: true, profile: localProfile({ visibility: "private" }) });
    q<HTMLButtonElement>(view.el, '[data-privacy-visibility="private"]').click();
    await until(() => profile.save.mock.calls.length === 1);
    expect(profile.save).toHaveBeenCalledWith({ visibility: "private" });
    expect(loadPreferences().visibility).toBe("private");
    await until(() => view.el.textContent?.includes("syncs when you sign in") === true);
    expect(q(view.el, '[data-privacy-visibility="private"]').getAttribute("aria-pressed")).toBe("true");
    expect(q(view.el, "[data-privacy-visibility-desc]").textContent).toContain("Only you");

    const checkbox = q<HTMLInputElement>(view.el, "#privacy-leaderboard");
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    await until(() => profile.save.mock.calls.length === 2);
    expect(profile.save).toHaveBeenLastCalledWith({ leaderboardOptOut: true });
    expect(loadPreferences().leaderboardOptOut).toBe(true);
    expect(sync.syncNow).not.toHaveBeenCalled();
  });

  it("saves and syncs privacy changes while signed in, showing handle and blocked list with Unblock", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const profile = makeProfileBridge();
    const sync = makeSyncBridge(syncStatus());
    const social = makeSocialBridge(
      socialSnapshot({ blocked: [blocked()] }),
    );
    setBridges({
      auth: auth.bridge,
      profile: profile.bridge,
      sync: sync.bridge,
      social: social.bridge,
    });
    const view = mount(new PrivacyView());
    await until(() => view.el.textContent?.includes("@alice_ab12") === true);
    await until(() => q(view.el, "[data-privacy-blocked-list]").textContent?.includes("Erin Blocked") === true);
    expect(q(view.el, "[data-privacy-handle-row]").hidden).toBe(false);
    expect(q(view.el, "[data-privacy-open-account]").hidden).toBe(true);
    expect(q(view.el, "[data-privacy-blocked-note]").hidden).toBe(true);

    social.unblockUser.mockResolvedValueOnce({
      ok: true,
      state: socialSnapshot({ blocked: [] }),
    });
    q<HTMLButtonElement>(view.el, "[data-privacy-unblock]").click();
    await until(() => social.unblockUser.mock.calls.length === 1);
    expect(social.unblockUser).toHaveBeenCalledWith({ userId: BLOCKED_USER });
    await until(() => view.el.textContent?.includes("Unblocked @erin_blocked") === true);
    expect(q(view.el, "[data-privacy-blocked-note]").textContent).toContain("haven't blocked anyone");

    profile.save.mockResolvedValueOnce({ ok: true, profile: localProfile({ visibility: "public" }) });
    q<HTMLButtonElement>(view.el, '[data-privacy-visibility="public"]').click();
    await until(() => sync.syncNow.mock.calls.length === 1);
    expect(profile.save).toHaveBeenCalledWith({ visibility: "public" });
    expect(loadPreferences().visibility).toBe("public");
    await until(() => view.el.textContent?.includes("Saved and synced with your account") === true);
  });

  it("shows permission/save errors without pretending sync succeeded", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const profile = makeProfileBridge();
    const sync = makeSyncBridge(syncStatus());
    setBridges({ auth: auth.bridge, profile: profile.bridge, sync: sync.bridge });
    profile.save.mockResolvedValueOnce({
      ok: false,
      error: { code: "invalid_input", message: "Visibility isn't valid." },
    });
    const view = mount(new PrivacyView());
    await until(() => view.el.textContent?.includes("Privacy & sharing") === true);
    q<HTMLButtonElement>(view.el, '[data-privacy-visibility="private"]').click();
    await until(() => q(view.el, "[data-privacy-error]").hidden === false);
    expect(q(view.el, "[data-privacy-error]").textContent).toBe("Visibility isn't valid.");
    expect(sync.syncNow).not.toHaveBeenCalled();
    expect(q(view.el, "[data-privacy-error]").getAttribute("role")).toBe("alert");
  });
});
