// Shared Friends + leaderboards contract: IPC channel names, projected social
// snapshot/leaderboard types, input validators and the typed preload bridge.
// Pure TypeScript with zero runtime imports so Electron main, the sandbox-safe
// preload (type-only imports) and the Vite renderer share one definition.
//
// All social operations run in Electron main with the signed-in user's JWT and
// RPCs; no tokens/keys/raw server errors cross this boundary. Local cached
// lists and leaderboards are account-scoped and hidden while signed out.

export const SOCIAL_CHANNELS = {
  getState: "social:get-state",
  refresh: "social:refresh",
  getLeaderboard: "social:get-leaderboard",
  refreshLeaderboard: "social:refresh-leaderboard",
  sendRequest: "social:send-request",
  respondRequest: "social:respond-request",
  removeFriend: "social:remove-friend",
  blockUser: "social:block-user",
  unblockUser: "social:unblock-user",
  changed: "social:changed",
} as const;

export type SocialChannel = (typeof SOCIAL_CHANNELS)[keyof typeof SOCIAL_CHANNELS];

export const LEADERBOARD_METRICS = [
  "distance_m",
  "duration_s",
  "elevation_gain_m",
  "tss_load",
  "rides",
] as const;

export type LeaderboardMetric = (typeof LEADERBOARD_METRICS)[number];

export const LEADERBOARD_PERIODS = ["weekly", "monthly", "all_time"] as const;

export type LeaderboardPeriod = (typeof LEADERBOARD_PERIODS)[number];

export interface LeaderboardInput {
  metric: LeaderboardMetric;
  period: LeaderboardPeriod;
}

export interface SocialFriend {
  friendshipId: string;
  userId: string;
  handle: string;
  displayName: string;
  avatarKey: string | null;
  friendsSince: string | null;
}

export interface SocialRequest {
  friendshipId: string;
  direction: "incoming" | "outgoing";
  userId: string;
  handle: string;
  displayName: string;
  avatarKey: string | null;
  createdAt: string | null;
}

export interface BlockedUser {
  userId: string;
  handle: string;
  displayName: string;
  avatarKey: string | null;
  blockedAt: string | null;
}

export interface SocialSnapshot {
  configured: boolean;
  signedIn: boolean;
  friends: SocialFriend[];
  incomingRequests: SocialRequest[];
  outgoingRequests: SocialRequest[];
  blocked: BlockedUser[];
  friendsUpdatedAt: string | null;
  requestsUpdatedAt: string | null;
  blockedUpdatedAt: string | null;
}

export interface LeaderboardRow {
  rank: number;
  userId: string;
  handle: string;
  displayName: string;
  avatarKey: string | null;
  value: number;
  isSelf: boolean;
}

export interface LeaderboardSnapshot {
  metric: LeaderboardMetric;
  period: LeaderboardPeriod;
  rows: LeaderboardRow[];
  // ISO timestamp of the cached/fetched snapshot; null means no cache yet.
  fetchedAt: string | null;
}

export interface SocialChangeEvent {
  state: SocialSnapshot;
  leaderboardInvalidated: boolean;
}

export type SocialErrorCode =
  | "invalid_input"
  | "not_signed_in"
  | "not_found"
  | "conflict"
  | "already_friends"
  | "incoming_exists"
  | "not_allowed"
  | "unauthorized"
  | "network"
  | "unavailable"
  | "disabled"
  | "storage_error"
  | "rejected"
  | "unknown";

export interface SocialError {
  code: SocialErrorCode;
  message: string;
}

export type SocialStateResult =
  | { ok: true; state: SocialSnapshot }
  | { ok: false; error: SocialError };

export type SocialLeaderboardResult =
  | { ok: true; leaderboard: LeaderboardSnapshot }
  | { ok: false; error: SocialError };

export type SocialActionResult =
  | { ok: true; state: SocialSnapshot; message?: string }
  | { ok: false; error: SocialError };

export interface SendRequestInput {
  handle: string;
}

export interface RespondRequestInput {
  friendshipId: string;
  accept: boolean;
}

export interface RemoveFriendInput {
  friendshipId: string;
}

export interface UserIdInput {
  userId: string;
}

// Bridge exposed as `window.caferide.social` by the preload script. Absent in
// a plain browser/older preload, where Friends shows its unavailable state.
export interface CaferideSocialBridge {
  getState(): Promise<SocialStateResult>;
  refresh(): Promise<SocialStateResult>;
  getLeaderboard(input: LeaderboardInput): Promise<SocialLeaderboardResult>;
  refreshLeaderboard(input: LeaderboardInput): Promise<SocialLeaderboardResult>;
  sendRequest(input: SendRequestInput): Promise<SocialActionResult>;
  respondRequest(input: RespondRequestInput): Promise<SocialActionResult>;
  removeFriend(input: RemoveFriendInput): Promise<SocialActionResult>;
  blockUser(input: UserIdInput): Promise<SocialActionResult>;
  unblockUser(input: UserIdInput): Promise<SocialActionResult>;
  onChange(callback: (event: SocialChangeEvent) => void): () => void;
}

export function emptySocialSnapshot(input: {
  configured: boolean;
  signedIn: boolean;
}): SocialSnapshot {
  return {
    configured: input.configured,
    signedIn: input.signedIn,
    friends: [],
    incomingRequests: [],
    outgoingRequests: [],
    blocked: [],
    friendsUpdatedAt: null,
    requestsUpdatedAt: null,
    blockedUpdatedAt: null,
  };
}

export function cloneSocialSnapshot(snapshot: SocialSnapshot): SocialSnapshot {
  return {
    configured: snapshot.configured,
    signedIn: snapshot.signedIn,
    friends: snapshot.friends.map((friend) => ({ ...friend })),
    incomingRequests: snapshot.incomingRequests.map((request) => ({ ...request })),
    outgoingRequests: snapshot.outgoingRequests.map((request) => ({ ...request })),
    blocked: snapshot.blocked.map((user) => ({ ...user })),
    friendsUpdatedAt: snapshot.friendsUpdatedAt,
    requestsUpdatedAt: snapshot.requestsUpdatedAt,
    blockedUpdatedAt: snapshot.blockedUpdatedAt,
  };
}

export function cloneLeaderboardSnapshot(snapshot: LeaderboardSnapshot): LeaderboardSnapshot {
  return {
    metric: snapshot.metric,
    period: snapshot.period,
    rows: snapshot.rows.map((row) => ({ ...row })),
    fetchedAt: snapshot.fetchedAt,
  };
}

export const SOCIAL_HANDLE_RE = /^[a-z0-9_]{3,24}$/;

export type NormalizeResult<T> = { ok: true; value: T } | { ok: false; error: string };

export function normalizeFriendHandleInput(value: unknown): NormalizeResult<string> {
  if (typeof value !== "string") {
    return { ok: false, error: "Enter a rider handle." };
  }
  const trimmed = value.trim().replace(/^@+/, "").toLowerCase();
  if (trimmed.length === 0) {
    return { ok: false, error: "Enter a rider handle." };
  }
  if (!SOCIAL_HANDLE_RE.test(trimmed)) {
    return { ok: false, error: "Handles are 3–24 letters, digits or underscores." };
  }
  return { ok: true, value: trimmed };
}

export function normalizeSendRequestInput(value: unknown): NormalizeResult<string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "Friend request must be an object." };
  }
  return normalizeFriendHandleInput((value as { handle?: unknown }).handle);
}

export function normalizeRespondRequestInput(
  value: unknown,
): NormalizeResult<{ friendshipId: string; accept: boolean }> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "Friend request response must be an object." };
  }
  const record = value as { friendshipId?: unknown; accept?: unknown };
  if (typeof record.friendshipId !== "string" || !isUuid(record.friendshipId)) {
    return { ok: false, error: "Friend request id must be a UUID." };
  }
  if (typeof record.accept !== "boolean") {
    return { ok: false, error: "accept must be true or false." };
  }
  return {
    ok: true,
    value: { friendshipId: record.friendshipId.toLowerCase(), accept: record.accept },
  };
}

export function normalizeFriendIdInput(
  value: unknown,
): NormalizeResult<{ friendshipId: string }> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "Friendship id must be an object." };
  }
  const friendshipId = (value as { friendshipId?: unknown }).friendshipId;
  if (typeof friendshipId !== "string" || !isUuid(friendshipId)) {
    return { ok: false, error: "Friendship id must be a UUID." };
  }
  return { ok: true, value: { friendshipId: friendshipId.toLowerCase() } };
}

export function normalizeUserIdInput(value: unknown): NormalizeResult<{ userId: string }> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "Rider id must be an object." };
  }
  const userId = (value as { userId?: unknown }).userId;
  if (typeof userId !== "string" || !isUuid(userId)) {
    return { ok: false, error: "Rider id must be a UUID." };
  }
  return { ok: true, value: { userId: userId.toLowerCase() } };
}

export function normalizeLeaderboardInput(value: unknown): NormalizeResult<LeaderboardInput> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "Leaderboard query must be an object." };
  }
  const record = value as { metric?: unknown; period?: unknown };
  const metric = record.metric;
  const period = record.period;
  if (
    typeof metric !== "string" ||
    !(LEADERBOARD_METRICS as readonly string[]).includes(metric)
  ) {
    return { ok: false, error: "Unsupported leaderboard metric." };
  }
  if (
    typeof period !== "string" ||
    !(LEADERBOARD_PERIODS as readonly string[]).includes(period)
  ) {
    return { ok: false, error: "Unsupported leaderboard period." };
  }
  return {
    ok: true,
    value: {
      metric: metric as LeaderboardMetric,
      period: period as LeaderboardPeriod,
    },
  };
}

export function isLeaderboardMetric(value: unknown): value is LeaderboardMetric {
  return (
    typeof value === "string" &&
    (LEADERBOARD_METRICS as readonly string[]).includes(value)
  );
}

export function isLeaderboardPeriod(value: unknown): value is LeaderboardPeriod {
  return (
    typeof value === "string" &&
    (LEADERBOARD_PERIODS as readonly string[]).includes(value)
  );
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function socialError(code: SocialErrorCode, message: string): SocialError {
  return { code, message };
}
