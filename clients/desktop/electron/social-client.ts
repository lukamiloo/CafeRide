// Thin adapter from the authenticated @supabase/supabase-js client (owned by
// auth-service.ts in Electron main) to the SocialCloudClient surface used by
// social-service.ts. Every call goes through one of the reviewed SQL RPCs in
// supabase/migrations 0003/0004; the user JWT is attached by the Supabase
// client and all visibility/privacy filtering stays server-side.
import type {
  LeaderboardMetric,
  LeaderboardPeriod,
} from "./social-contract";
import type { SocialCloudClient, SocialRpcResponse } from "./social-service";

interface SupabaseRpcSource {
  rpc(fn: string, args?: Record<string, unknown>): PromiseLike<{
    data?: unknown;
    error?: unknown;
  }>;
}

function wrap(result: { data?: unknown; error?: unknown }): SocialRpcResponse {
  return { data: result.data ?? null, error: result.error ?? null };
}

export function createSupabaseSocialClient(source: unknown): SocialCloudClient {
  const db = source as SupabaseRpcSource;
  return {
    async listFriends() {
      return wrap(await db.rpc("list_friends"));
    },
    async listFriendRequests() {
      return wrap(await db.rpc("list_friend_requests"));
    },
    async listBlockedUsers() {
      return wrap(await db.rpc("list_blocked_users"));
    },
    async sendFriendRequest(handle: string) {
      return wrap(await db.rpc("send_friend_request", { p_handle: handle }));
    },
    async respondFriendRequest(friendshipId: string, accept: boolean) {
      return wrap(
        await db.rpc("respond_friend_request", {
          p_friendship_id: friendshipId,
          p_accept: accept,
        }),
      );
    },
    async removeFriend(friendshipId: string) {
      return wrap(await db.rpc("remove_friend", { p_friendship_id: friendshipId }));
    },
    async blockUser(userId: string) {
      return wrap(await db.rpc("block_user", { p_user_id: userId }));
    },
    async unblockUser(userId: string) {
      return wrap(await db.rpc("unblock_user", { p_user_id: userId }));
    },
    async friendLeaderboard(metric: LeaderboardMetric, period: LeaderboardPeriod) {
      return wrap(
        await db.rpc("friend_leaderboard", {
          p_metric: metric,
          p_period: period,
        }),
      );
    },
  };
}
