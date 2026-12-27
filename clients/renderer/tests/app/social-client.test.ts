// Adapter tests for the main-process Supabase social client: exact RPC names
// and argument objects for every Friends/leaderboard operation.
import { describe, expect, it, vi } from "vitest";
import { createSupabaseSocialClient } from "../../../desktop/electron/social-client";

describe("Supabase social client adapter", () => {
  it("calls the reviewed RPCs with exact snake_case arguments", async () => {
    const calls: Array<{ fn: string; args?: Record<string, unknown> }> = [];
    const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
      calls.push({ fn, args });
      return { data: fn === "list_friends" ? [{ user_id: "a" }] : null, error: null };
    });
    const client = createSupabaseSocialClient({ rpc });

    await expect(client.listFriends()).resolves.toEqual({
      data: [{ user_id: "a" }],
      error: null,
    });
    await client.listFriendRequests();
    await client.listBlockedUsers();
    await client.sendFriendRequest("alice_1");
    await client.respondFriendRequest("11111111-1111-4111-8111-111111111111", true);
    await client.removeFriend("22222222-2222-4222-8222-222222222222");
    await client.blockUser("33333333-3333-4333-8333-333333333333");
    await client.unblockUser("44444444-4444-4444-8444-444444444444");
    await client.friendLeaderboard("distance_m", "weekly");

    expect(calls).toEqual([
      { fn: "list_friends", args: undefined },
      { fn: "list_friend_requests", args: undefined },
      { fn: "list_blocked_users", args: undefined },
      { fn: "send_friend_request", args: { p_handle: "alice_1" } },
      {
        fn: "respond_friend_request",
        args: {
          p_friendship_id: "11111111-1111-4111-8111-111111111111",
          p_accept: true,
        },
      },
      {
        fn: "remove_friend",
        args: { p_friendship_id: "22222222-2222-4222-8222-222222222222" },
      },
      { fn: "block_user", args: { p_user_id: "33333333-3333-4333-8333-333333333333" } },
      { fn: "unblock_user", args: { p_user_id: "44444444-4444-4444-8444-444444444444" } },
      { fn: "friend_leaderboard", args: { p_metric: "distance_m", p_period: "weekly" } },
    ]);
  });

  it("passes RPC errors through without throwing", async () => {
    const error = { code: "P0001", message: "No rider with that handle" };
    const client = createSupabaseSocialClient({
      rpc: async () => ({ data: null, error }),
    });
    await expect(client.sendFriendRequest("nobody")).resolves.toEqual({ data: null, error });
    await expect(client.listFriends()).resolves.toEqual({ data: null, error });
  });

  it("normalizes null/undefined data to null", async () => {
    const client = createSupabaseSocialClient({
      rpc: async () => ({ error: null }),
    });
    await expect(client.listBlockedUsers()).resolves.toEqual({ data: null, error: null });
  });
});
