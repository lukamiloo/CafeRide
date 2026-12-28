// Main-process social service tests: real temp SQLite cache, fake RPC client,
// injected clock and logs. Covers stale-while-revalidate lists/leaderboards,
// friend request lifecycle/domain error mapping, block/unblock, cache
// invalidation, account isolation, stale in-flight guards and log hygiene.
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import {
  openLocalActivityStore,
  type LocalActivityStore,
} from "../../../desktop/electron/local-store";
import type {
  LeaderboardMetric,
  LeaderboardPeriod,
  SocialChangeEvent,
} from "../../../desktop/electron/social-contract";
import {
  SocialService,
  type SocialCloudClient,
  type SocialRpcResponse,
} from "../../../desktop/electron/social-service";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const FRIEND_USER = "33333333-3333-4333-8333-333333333333";
const FRIEND_ID = "44444444-4444-4444-8444-444444444444";
const REQUEST_ID = "55555555-5555-4555-8555-555555555555";
const T0 = Date.parse("2026-12-27T12:00:00.000Z");

const tempDirs: string[] = [];
const stores: LocalActivityStore[] = [];
const services: SocialService[] = [];

afterEach(() => {
  while (services.length > 0) {
    try {
      services.pop()?.dispose();
    } catch {
      // ignore
    }
  }
  while (stores.length > 0) {
    try {
      stores.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

interface FakeState {
  friends: unknown[];
  requests: unknown[];
  blocked: unknown[];
  leaderboard: unknown[];
  errors: Record<string, unknown>;
  removeResult: unknown;
  unblockResult: unknown;
  gateFn: string | null;
  gate: Promise<void> | null;
  started: string[];
  calls: Array<{ fn: string; args?: unknown }>;
}

function createFakeCloud(): { client: SocialCloudClient; state: FakeState } {
  const state: FakeState = {
    friends: [],
    requests: [],
    blocked: [],
    leaderboard: [],
    errors: {},
    removeResult: true,
    unblockResult: true,
    gateFn: null,
    gate: null,
    started: [],
    calls: [],
  };
  const run = async (fn: string, args?: unknown): Promise<SocialRpcResponse> => {
    state.calls.push({ fn, args });
    state.started.push(fn);
    if (state.gateFn === fn && state.gate) await state.gate;
    const error = state.errors[fn];
    if (error) return { data: null, error };
    switch (fn) {
      case "list_friends":
        return { data: state.friends, error: null };
      case "list_friend_requests":
        return { data: state.requests, error: null };
      case "list_blocked_users":
        return { data: state.blocked, error: null };
      case "send_friend_request":
        return { data: { id: FRIEND_ID }, error: null };
      case "respond_friend_request":
        return { data: { id: FRIEND_ID, status: "accepted" }, error: null };
      case "remove_friend":
        return { data: state.removeResult, error: null };
      case "block_user":
        return { data: null, error: null };
      case "unblock_user":
        return { data: state.unblockResult, error: null };
      case "friend_leaderboard":
        return { data: state.leaderboard, error: null };
      default:
        return { data: null, error: { code: "P0001", message: "unknown fake rpc" } };
    }
  };
  const client: SocialCloudClient = {
    listFriends: () => run("list_friends"),
    listFriendRequests: () => run("list_friend_requests"),
    listBlockedUsers: () => run("list_blocked_users"),
    sendFriendRequest: (handle) => run("send_friend_request", { p_handle: handle }),
    respondFriendRequest: (friendshipId, accept) =>
      run("respond_friend_request", { p_friendship_id: friendshipId, p_accept: accept }),
    removeFriend: (friendshipId) => run("remove_friend", { p_friendship_id: friendshipId }),
    blockUser: (userId) => run("block_user", { p_user_id: userId }),
    unblockUser: (userId) => run("unblock_user", { p_user_id: userId }),
    friendLeaderboard: (metric: LeaderboardMetric, period: LeaderboardPeriod) =>
      run("friend_leaderboard", { p_metric: metric, p_period: period }),
  };
  return { client, state };
}

function setup(options: {
  configured?: boolean;
  signedIn?: boolean;
  userId?: string | null;
  featureEnabled?: boolean;
} = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-social-service-"));
  tempDirs.push(dir);
  const store = openLocalActivityStore(path.join(dir, "social.db"));
  stores.push(store);
  const fake = createFakeCloud();
  const events: SocialChangeEvent[] = [];
  const logs: string[] = [];
  let client: SocialCloudClient | null = fake.client;
  let now = T0;
  const service = new SocialService({
    store,
    getClient: () => client,
    featureEnabled: options.featureEnabled,
    now: () => now,
    log: (message) => logs.push(message),
    onChange: (event) => events.push(event),
  });
  services.push(service);
  service.applyAuthState({
    configured: options.configured ?? true,
    status: options.configured === false
      ? "unavailable"
      : options.signedIn === false
        ? "signed_out"
        : "signed_in",
    userId: options.signedIn === false ? null : (options.userId ?? USER_A),
  });
  return {
    store,
    fake,
    state: fake.state,
    events,
    logs,
    service,
    setClient(next: SocialCloudClient | null) {
      client = next;
    },
    advance(ms: number) {
      now += ms;
    },
  };
}

function friendRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    friendship_id: FRIEND_ID,
    user_id: FRIEND_USER,
    handle: "bob_ride",
    display_name: "Bob Rider",
    avatar_key: null,
    friends_since: "2026-12-20T10:00:00.000Z",
    ...overrides,
  };
}

function requestRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    friendship_id: REQUEST_ID,
    direction: "incoming",
    user_id: "66666666-6666-4666-8666-666666666666",
    handle: "carol_k",
    display_name: "Carol K",
    avatar_key: "avatars/carol.png",
    created_at: "2026-12-21T10:00:00.000Z",
    ...overrides,
  };
}

function blockedRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    user_id: "77777777-7777-4777-8777-777777777777",
    handle: "erin_blocked",
    display_name: "Erin",
    avatar_key: null,
    blocked_at: "2026-12-23T10:00:00.000Z",
    ...overrides,
  };
}

function lbRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    rank: 1,
    user_id: USER_A,
    handle: "alice",
    display_name: "Alice",
    avatar_key: null,
    value: 12500.5,
    is_self: true,
    ...overrides,
  };
}

describe("social service: states and stale-while-revalidate lists", () => {
  it("disables all social reads/actions cleanly when the friends feature flag is off", async () => {
    const h = setup({ featureEnabled: false });
    expect(h.service.getState()).toEqual({
      ok: true,
      state: expect.objectContaining({
        configured: false,
        signedIn: false,
        friends: [],
        incomingRequests: [],
        outgoingRequests: [],
        blocked: [],
      }),
    });
    await expect(h.service.refresh()).resolves.toMatchObject({
      ok: false,
      error: { code: "disabled" },
    });
    await expect(h.service.sendRequest({ handle: "bob" })).resolves.toMatchObject({
      ok: false,
      error: { code: "disabled" },
    });
    expect(
      h.service.getLeaderboard({ metric: "distance_m", period: "weekly" }),
    ).toMatchObject({ ok: false, error: { code: "disabled" } });
    await expect(
      h.service.refreshLeaderboard({ metric: "distance_m", period: "weekly" }),
    ).resolves.toMatchObject({ ok: false, error: { code: "disabled" } });
    await expect(h.service.removeFriend({ friendshipId: FRIEND_ID })).resolves.toMatchObject({
      ok: false,
      error: { code: "disabled" },
    });
    await expect(h.service.blockUser({ userId: FRIEND_USER })).resolves.toMatchObject({
      ok: false,
      error: { code: "disabled" },
    });
    // Even a signed-in auth push cannot activate social calls when disabled.
    h.service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    expect(h.service.getState()).toEqual({
      ok: true,
      state: expect.objectContaining({ configured: false, signedIn: false }),
    });
    expect(h.state.calls).toEqual([]);
  });

  it("reports unconfigured/signed-out snapshots and refuses cloud actions", async () => {
    const h = setup({ configured: false });
    expect(h.service.getState()).toEqual({
      ok: true,
      state: expect.objectContaining({ configured: false, signedIn: false, friends: [] }),
    });
    await expect(h.service.refresh()).resolves.toMatchObject({
      ok: false,
      error: { code: "unavailable" },
    });
    const signedOut = setup({ signedIn: false });
    expect(signedOut.service.getState()).toEqual({
      ok: true,
      state: expect.objectContaining({ configured: true, signedIn: false }),
    });
    await expect(signedOut.service.refresh()).resolves.toMatchObject({
      ok: false,
      error: { code: "not_signed_in" },
    });
    await expect(signedOut.service.sendRequest({ handle: "bob" })).resolves.toMatchObject({
      ok: false,
      error: { code: "not_signed_in" },
    });
    await expect(signedOut.service.refreshLeaderboard({ metric: "distance_m", period: "weekly" })).resolves.toMatchObject({
      ok: false,
      error: { code: "not_signed_in" },
    });
  });

  it("refreshes lists into the account cache and serves stale cache immediately afterwards", async () => {
    const h = setup();
    h.state.friends = [friendRow(), friendRow({ user_id: "bad", handle: "bad" })];
    h.state.requests = [
      requestRow(),
      requestRow({
        friendship_id: "88888888-8888-4888-8888-888888888888",
        direction: "outgoing",
        handle: "dave_out",
        created_at: "2026-12-22T10:00:00.000Z",
      }),
    ];
    h.state.blocked = [blockedRow()];

    const refreshed = await h.service.refresh();
    expect(refreshed.ok).toBe(true);
    if (!refreshed.ok) return;
    expect(refreshed.state.friends).toEqual([
      {
        friendshipId: FRIEND_ID,
        userId: FRIEND_USER,
        handle: "bob_ride",
        displayName: "Bob Rider",
        avatarKey: null,
        friendsSince: "2026-12-20T10:00:00.000Z",
      },
    ]);
    expect(refreshed.state.incomingRequests.map((item) => item.handle)).toEqual(["carol_k"]);
    expect(refreshed.state.outgoingRequests.map((item) => item.handle)).toEqual(["dave_out"]);
    expect(refreshed.state.blocked.map((item) => item.handle)).toEqual(["erin_blocked"]);
    expect(refreshed.state.friendsUpdatedAt).toBe("2026-12-27T12:00:00.000Z");
    expect(h.events.at(-1)).toMatchObject({ leaderboardInvalidated: false });
    // Malformed row was skipped without leaking details into the generic log.
    expect(h.logs).toContain("skipped malformed friend row");

    // Stale-while-revalidate: no cloud client needed to return cached state.
    h.setClient(null);
    const cached = h.service.getState();
    expect(cached.ok).toBe(true);
    if (cached.ok) {
      expect(cached.state.friends).toHaveLength(1);
      expect(cached.state.incomingRequests).toHaveLength(1);
    }
    await expect(h.service.refresh()).resolves.toMatchObject({
      ok: false,
      error: { code: "unavailable" },
    });
  });

  it("keeps caches account-scoped and hides them while signed out", async () => {
    const h = setup();
    h.state.friends = [friendRow()];
    await h.service.refresh();
    expect(h.service.getState()).toMatchObject({
      ok: true,
      state: { signedIn: true, friends: [expect.objectContaining({ handle: "bob_ride" })] },
    });

    h.service.applyAuthState({ configured: true, status: "signed_in", userId: USER_B });
    const other = h.service.getState();
    expect(other).toMatchObject({
      ok: true,
      state: { signedIn: true, friends: [], friendsUpdatedAt: null },
    });

    h.service.applyAuthState({ configured: true, status: "signed_out", userId: null });
    expect(h.service.getState()).toMatchObject({
      ok: true,
      state: { signedIn: false, friends: [], blocked: [] },
    });

    h.service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    expect(h.service.getState()).toMatchObject({
      ok: true,
      state: { friends: [expect.objectContaining({ handle: "bob_ride" })] },
    });
  });

  it("maps list refresh errors to fixed messages and never exposes raw server text", async () => {
    const h = setup();
    h.state.errors.list_friends = {
      code: "XX000",
      status: 500,
      message: "secret database detail bob@example.test",
    };
    const result = await h.service.refresh();
    expect(result).toEqual({
      ok: false,
      error: { code: "unavailable", message: "The cloud is unavailable right now. Try again." },
    });
    expect(JSON.stringify(result)).not.toContain("secret database");
    expect(h.logs.join("\n")).not.toContain("secret database");
    expect(h.logs.join("\n")).not.toContain("bob@example.test");
  });
});

describe("social service: friend actions and domain errors", () => {
  it("sends a friend request, normalizes the handle, refreshes lists and invalidates leaderboards", async () => {
    const h = setup();
    h.state.leaderboard = [lbRow()];
    await h.service.refreshLeaderboard({ metric: "distance_m", period: "weekly" });
    h.events.length = 0;
    h.state.friends = [friendRow()];
    const result = await h.service.sendRequest({ handle: "  @BoB_Ride " });
    expect(result.ok).toBe(true);
    expect(h.state.calls.find((call) => call.fn === "send_friend_request")?.args).toEqual({
      p_handle: "bob_ride",
    });
    if (result.ok) expect(result.state.friends).toHaveLength(1);
    expect(h.events.at(-1)).toMatchObject({ leaderboardInvalidated: true });
    // Cache was invalidated for the account.
    expect(h.service.getLeaderboard({ metric: "distance_m", period: "weekly" })).toMatchObject({
      ok: true,
      leaderboard: { rows: [], fetchedAt: null },
    });
  });

  it("rejects invalid handles and ids at the boundary before calling the cloud", async () => {
    const h = setup();
    await expect(h.service.sendRequest({ handle: "no spaces!" })).resolves.toEqual({
      ok: false,
      error: { code: "invalid_input", message: "Handles are 3–24 letters, digits or underscores." },
    });
    await expect(h.service.sendRequest({ handle: "   " })).resolves.toEqual({
      ok: false,
      error: { code: "invalid_input", message: "Enter a rider handle." },
    });
    await expect(h.service.respondRequest({ friendshipId: "nope", accept: true })).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    await expect(h.service.removeFriend({ friendshipId: "nope" })).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    await expect(h.service.blockUser({ userId: "nope" })).resolves.toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(h.service.getLeaderboard({ metric: "calories", period: "weekly" })).toMatchObject({
      ok: false,
      error: { code: "invalid_input" },
    });
    expect(h.state.calls).toHaveLength(0);
  });

  it("maps send_friend_request domain errors to clean fixed messages", async () => {
    const cases: Array<[Record<string, unknown>, string, string]> = [
      [{ code: "P0001", message: "No rider with that handle" }, "not_found", "No rider with that handle."],
      [
        { code: "22023", message: "You cannot send a friend request to yourself" },
        "invalid_input",
        "You can't send a friend request to yourself.",
      ],
      [
        { code: "42501", message: "Friend request not allowed" },
        "not_allowed",
        "You can't send a friend request to this rider.",
      ],
      [
        { code: "23505", message: "You are already friends with this rider" },
        "already_friends",
        "You're already friends with this rider.",
      ],
      [
        { code: "23505", message: "This rider has already sent you a friend request" },
        "incoming_exists",
        "This rider already sent you a friend request. Accept it in Requests.",
      ],
      [
        { code: "23505", message: "A friend request for this rider is already in progress" },
        "conflict",
        "A friend request for this rider is already in progress.",
      ],
    ];
    for (const [error, code, message] of cases) {
      const h = setup();
      h.state.errors.send_friend_request = error;
      const result = await h.service.sendRequest({ handle: "bob_ride" });
      expect(result).toEqual({ ok: false, error: { code, message } });
    }
  });

  it("response/remove/block/unblock actions pass exact ids and update state", async () => {
    const h = setup();
    h.state.requests = [requestRow()];
    await h.service.refresh();

    h.state.requests = [];
    h.state.friends = [friendRow()];
    const accepted = await h.service.respondRequest({
      friendshipId: REQUEST_ID,
      accept: true,
    });
    expect(accepted.ok).toBe(true);
    expect(h.state.calls.find((call) => call.fn === "respond_friend_request")?.args).toEqual({
      p_friendship_id: REQUEST_ID,
      p_accept: true,
    });
    if (accepted.ok) expect(accepted.state.incomingRequests).toEqual([]);

    h.state.friends = [];
    const removed = await h.service.removeFriend({ friendshipId: FRIEND_ID });
    expect(removed.ok).toBe(true);
    h.state.removeResult = false;
    const removedAgain = await h.service.removeFriend({ friendshipId: FRIEND_ID });
    expect(removedAgain).toEqual({
      ok: false,
      error: { code: "not_found", message: "That friend or request was already removed." },
    });
    h.state.removeResult = true;

    h.state.friends = [friendRow()];
    await h.service.refresh();
    h.state.friends = [];
    h.state.blocked = [blockedRow({ user_id: FRIEND_USER, handle: "bob_ride", display_name: "Bob Rider" })];
    const blocked = await h.service.blockUser({ userId: FRIEND_USER });
    expect(blocked.ok).toBe(true);
    if (blocked.ok) expect(blocked.state.blocked.map((item) => item.handle)).toEqual(["bob_ride"]);
    expect(h.state.calls.find((call) => call.fn === "block_user")?.args).toEqual({
      p_user_id: FRIEND_USER,
    });

    h.state.blocked = [];
    const unblocked = await h.service.unblockUser({ userId: FRIEND_USER });
    expect(unblocked.ok).toBe(true);
    expect(h.state.calls.find((call) => call.fn === "unblock_user")?.args).toEqual({
      p_user_id: FRIEND_USER,
    });
    // unblock false is still idempotent success.
    h.state.unblockResult = false;
    const unblockedAgain = await h.service.unblockUser({ userId: FRIEND_USER });
    expect(unblockedAgain.ok).toBe(true);
  });

  it("maps respond/block errors and network errors without leaking raw text", async () => {
    const h = setup();
    h.state.errors.respond_friend_request = {
      code: "P0001",
      message: "Friend request not found or already handled",
    };
    await expect(
      h.service.respondRequest({ friendshipId: REQUEST_ID, accept: false }),
    ).resolves.toEqual({
      ok: false,
      error: { code: "not_found", message: "That friend request is no longer available." },
    });
    h.state.errors.block_user = { code: "22023", message: "You cannot block yourself" };
    await expect(h.service.blockUser({ userId: USER_A })).resolves.toEqual({
      ok: false,
      error: { code: "invalid_input", message: "You can't block yourself." },
    });
    h.state.errors.block_user = {
      code: "42501",
      status: 403,
      message: "raw permission detail",
    };
    await expect(h.service.blockUser({ userId: FRIEND_USER })).resolves.toEqual({
      ok: false,
      error: { code: "not_allowed", message: "That action isn't allowed." },
    });
    h.state.errors.remove_friend = new TypeError("Failed to fetch");
    await expect(h.service.removeFriend({ friendshipId: FRIEND_ID })).resolves.toEqual({
      ok: false,
      error: { code: "network", message: "Can't reach the cloud right now. Try again." },
    });
    expect(h.logs.join("\n")).not.toContain("raw permission");
    expect(h.logs.join("\n")).not.toContain("Failed to fetch");
  });

  it("discards stale action results after an account switch", async () => {
    let release: () => void = () => {};
    const h = setup();
    h.state.gateFn = "send_friend_request";
    h.state.gate = new Promise<void>((resolve) => (release = resolve));
    const pending = h.service.sendRequest({ handle: "bob_ride" });
    await Promise.resolve();
    h.service.applyAuthState({ configured: true, status: "signed_in", userId: USER_B });
    h.events.length = 0;
    release();
    await expect(pending).resolves.toMatchObject({
      ok: false,
      error: { code: "unavailable" },
    });
    expect(h.events.filter((event) => event.state.signedIn && event.leaderboardInvalidated)).toHaveLength(0);
    expect(h.service.getState()).toMatchObject({ ok: true, state: { friends: [] } });
  });
});

describe("social service: leaderboard cache", () => {
  it("refreshes friend_leaderboard for metrics/periods, parses/sorts rows and serves cache", async () => {
    const h = setup();
    h.state.leaderboard = [
      lbRow({ rank: 2, user_id: USER_B, handle: "bob", display_name: "Bob", value: "4500.5", is_self: false }),
      lbRow({ rank: 1, user_id: USER_A, handle: "alice", display_name: "Alice", value: 8500, is_self: true }),
      lbRow({ rank: 3, user_id: "bad", handle: "bad" }),
    ];
    const fresh = await h.service.refreshLeaderboard({
      metric: "distance_m",
      period: "weekly",
    });
    expect(fresh.ok).toBe(true);
    if (!fresh.ok) return;
    expect(fresh.leaderboard.fetchedAt).toBe("2026-12-27T12:00:00.000Z");
    expect(fresh.leaderboard.rows).toEqual([
      {
        rank: 1,
        userId: USER_A,
        handle: "alice",
        displayName: "Alice",
        avatarKey: null,
        value: 8500,
        isSelf: true,
      },
      {
        rank: 2,
        userId: USER_B,
        handle: "bob",
        displayName: "Bob",
        avatarKey: null,
        value: 4500.5,
        isSelf: false,
      },
    ]);
    expect(h.state.calls.find((call) => call.fn === "friend_leaderboard")?.args).toEqual({
      p_metric: "distance_m",
      p_period: "weekly",
    });
    // Cached read does not call the cloud.
    h.state.calls.length = 0;
    const cached = h.service.getLeaderboard({ metric: "distance_m", period: "weekly" });
    expect(cached).toEqual({
      ok: true,
      leaderboard: {
        metric: "distance_m",
        period: "weekly",
        rows: fresh.leaderboard.rows,
        fetchedAt: "2026-12-27T12:00:00.000Z",
      },
    });
    expect(h.state.calls).toHaveLength(0);

    // Other periods/metrics start empty until refreshed.
    expect(h.service.getLeaderboard({ metric: "rides", period: "all_time" })).toEqual({
      ok: true,
      leaderboard: { metric: "rides", period: "all_time", rows: [], fetchedAt: null },
    });
  });

  it("caches an empty leaderboard result distinctly from no cache", async () => {
    const h = setup();
    h.state.leaderboard = [];
    const fresh = await h.service.refreshLeaderboard({
      metric: "rides",
      period: "monthly",
    });
    expect(fresh.ok).toBe(true);
    expect(h.service.getLeaderboard({ metric: "rides", period: "monthly" })).toEqual({
      ok: true,
      leaderboard: {
        metric: "rides",
        period: "monthly",
        rows: [],
        fetchedAt: "2026-12-27T12:00:00.000Z",
      },
    });
  });

  it("invalidates cached leaderboards on profile change and keeps old cache on refresh errors", async () => {
    const h = setup();
    h.state.leaderboard = [lbRow()];
    await h.service.refreshLeaderboard({ metric: "distance_m", period: "weekly" });
    h.events.length = 0;
    h.service.notifyProfileChanged();
    expect(h.events.at(-1)).toMatchObject({ leaderboardInvalidated: true });
    expect(h.service.getLeaderboard({ metric: "distance_m", period: "weekly" })).toMatchObject({
      ok: true,
      leaderboard: { rows: [], fetchedAt: null },
    });

    await h.service.refreshLeaderboard({ metric: "distance_m", period: "weekly" });
    h.state.errors.friend_leaderboard = { code: "42501", message: "permission denied" };
    const failed = await h.service.refreshLeaderboard({
      metric: "distance_m",
      period: "weekly",
    });
    expect(failed).toMatchObject({ ok: false, error: { code: "not_allowed" } });
    // Previous cached snapshot remains readable.
    expect(h.service.getLeaderboard({ metric: "distance_m", period: "weekly" })).toMatchObject({
      ok: true,
      leaderboard: { rows: [expect.objectContaining({ handle: "alice" })], fetchedAt: "2026-12-27T12:00:00.000Z" },
    });
  });

  it("discards stale leaderboard refreshes after sign-out or account switch", async () => {
    let release: () => void = () => {};
    const h = setup();
    h.state.leaderboard = [lbRow()];
    h.state.gateFn = "friend_leaderboard";
    h.state.gate = new Promise<void>((resolve) => (release = resolve));
    const pending = h.service.refreshLeaderboard({
      metric: "distance_m",
      period: "weekly",
    });
    await Promise.resolve();
    h.service.applyAuthState({ configured: true, status: "signed_out", userId: null });
    release();
    await expect(pending).resolves.toMatchObject({
      ok: false,
      error: { code: "unavailable" },
    });
    expect(h.service.getLeaderboard({ metric: "distance_m", period: "weekly" })).toMatchObject({
      ok: false,
      error: { code: "not_signed_in" },
    });
  });
});
