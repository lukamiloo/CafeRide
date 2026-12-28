// Main-process Friends + leaderboards service. Electron-free and unit-testable
// with a fake cloud client and temp SQLite store; the real Supabase adapter is
// social-client.ts and IPC/Electron wiring lives in social-runtime.ts.
//
// Reads are stale-while-revalidate: getState/getLeaderboard return the
// account-scoped local cache immediately, while refresh/refreshLeaderboard hit
// the cloud RPCs and replace the cache. Every mutation goes through an RPC,
// then refreshes the friend lists, invalidates cached leaderboards and
// broadcasts a projected snapshot. Privacy/visibility/opt-out filtering is
// enforced server-side by the SQL RPCs; the client never trusts itself.
//
// Tokens, raw server errors and PII never leave this module (logs are short
// tags, errors are fixed generic/domain messages, snapshots only carry safe
// profile projections returned by the RPCs).
import { normalizeUuid } from "./activity-contract";
import type { LocalActivityStore, SocialListCacheData } from "./local-store";
import {
  emptySocialSnapshot,
  normalizeFriendIdInput,
  normalizeLeaderboardInput,
  normalizeRespondRequestInput,
  normalizeSendRequestInput,
  normalizeUserIdInput,
  socialError,
  type BlockedUser,
  type LeaderboardMetric,
  type LeaderboardPeriod,
  type LeaderboardRow,
  type SocialActionResult,
  type SocialChangeEvent,
  type SocialError,
  type SocialFriend,
  type SocialLeaderboardResult,
  type SocialRequest,
  type SocialSnapshot,
  type SocialStateResult,
} from "./social-contract";

export interface SocialRpcResponse {
  data?: unknown;
  error?: unknown;
}

// Minimal cloud surface the social service needs; the real implementation
// wraps the authenticated Supabase client's rpc() calls.
export interface SocialCloudClient {
  listFriends(): Promise<SocialRpcResponse>;
  listFriendRequests(): Promise<SocialRpcResponse>;
  listBlockedUsers(): Promise<SocialRpcResponse>;
  sendFriendRequest(handle: string): Promise<SocialRpcResponse>;
  respondFriendRequest(friendshipId: string, accept: boolean): Promise<SocialRpcResponse>;
  removeFriend(friendshipId: string): Promise<SocialRpcResponse>;
  blockUser(userId: string): Promise<SocialRpcResponse>;
  unblockUser(userId: string): Promise<SocialRpcResponse>;
  friendLeaderboard(
    metric: LeaderboardMetric,
    period: LeaderboardPeriod,
  ): Promise<SocialRpcResponse>;
}

export interface SocialAuthState {
  configured: boolean;
  status: "unavailable" | "signed_out" | "signed_in";
  userId: string | null;
}

export interface SocialServiceOptions {
  store: LocalActivityStore | null;
  getClient: () => SocialCloudClient | null;
  // App-config feature gate (`features.friends`). When false the service stays
  // safely unavailable/disabled without changing accounts or local data.
  featureEnabled?: boolean;
  now?: () => number;
  log?: (message: string) => void;
  onChange?: (event: SocialChangeEvent) => void;
}

type ActionContext = "send" | "respond" | "remove" | "block" | "unblock";

const SIGN_IN_MESSAGE = "Sign in to use Friends.";
const NETWORK_MESSAGE = "Can't reach the cloud right now. Try again.";
const STALE_MESSAGE = "Your account changed. Try again.";
const GENERIC_ACTION_ERROR = "Couldn't update Friends right now. Try again.";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length === 0) return null;
  return cleaned.slice(0, max);
}

function cleanAvatarKey(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 512) : null;
}

function normalizeTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || value.trim().length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function numberFrom(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseFriends(data: unknown, log: (message: string) => void): SocialFriend[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const friends: SocialFriend[] = [];
  for (const raw of data) {
    if (!isPlainObject(raw)) continue;
    const friendshipId = normalizeUuid(raw.friendship_id);
    const userId = normalizeUuid(raw.user_id);
    const handle = cleanText(raw.handle, 24);
    if (!friendshipId || !userId || !handle) {
      log("skipped malformed friend row");
      continue;
    }
    if (seen.has(userId)) continue;
    seen.add(userId);
    friends.push({
      friendshipId,
      userId,
      handle,
      displayName: cleanText(raw.display_name, 80) ?? handle,
      avatarKey: cleanAvatarKey(raw.avatar_key),
      friendsSince: normalizeTimestamp(raw.friends_since),
    });
  }
  return friends.sort(
    (a, b) =>
      a.displayName.localeCompare(b.displayName, undefined, { sensitivity: "base" }) ||
      a.handle.localeCompare(b.handle) ||
      a.userId.localeCompare(b.userId),
  );
}

function parseRequests(data: unknown, log: (message: string) => void): SocialRequest[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const requests: SocialRequest[] = [];
  for (const raw of data) {
    if (!isPlainObject(raw)) continue;
    const friendshipId = normalizeUuid(raw.friendship_id);
    const userId = normalizeUuid(raw.user_id);
    const handle = cleanText(raw.handle, 24);
    const direction = raw.direction === "incoming" || raw.direction === "outgoing"
      ? raw.direction
      : null;
    if (!friendshipId || !userId || !handle || !direction) {
      log("skipped malformed friend request row");
      continue;
    }
    if (seen.has(friendshipId)) continue;
    seen.add(friendshipId);
    requests.push({
      friendshipId,
      direction,
      userId,
      handle,
      displayName: cleanText(raw.display_name, 80) ?? handle,
      avatarKey: cleanAvatarKey(raw.avatar_key),
      createdAt: normalizeTimestamp(raw.created_at),
    });
  }
  return requests.sort((a, b) => {
    const aMs = a.createdAt ? Date.parse(a.createdAt) : 0;
    const bMs = b.createdAt ? Date.parse(b.createdAt) : 0;
    return bMs - aMs || a.friendshipId.localeCompare(b.friendshipId);
  });
}

function parseBlockedUsers(data: unknown, log: (message: string) => void): BlockedUser[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const blocked: BlockedUser[] = [];
  for (const raw of data) {
    if (!isPlainObject(raw)) continue;
    const userId = normalizeUuid(raw.user_id);
    const handle = cleanText(raw.handle, 24);
    if (!userId || !handle) {
      log("skipped malformed blocked-user row");
      continue;
    }
    if (seen.has(userId)) continue;
    seen.add(userId);
    blocked.push({
      userId,
      handle,
      displayName: cleanText(raw.display_name, 80) ?? handle,
      avatarKey: cleanAvatarKey(raw.avatar_key),
      blockedAt: normalizeTimestamp(raw.blocked_at),
    });
  }
  return blocked.sort((a, b) => {
    const aMs = a.blockedAt ? Date.parse(a.blockedAt) : 0;
    const bMs = b.blockedAt ? Date.parse(b.blockedAt) : 0;
    return bMs - aMs || a.handle.localeCompare(b.handle) || a.userId.localeCompare(b.userId);
  });
}

function parseLeaderboardRows(
  data: unknown,
  log: (message: string) => void,
): LeaderboardRow[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const rows: LeaderboardRow[] = [];
  for (const raw of data) {
    if (!isPlainObject(raw)) continue;
    const rank = numberFrom(raw.rank);
    const userId = normalizeUuid(raw.user_id);
    const handle = cleanText(raw.handle, 24);
    const value = numberFrom(raw.value);
    if (
      rank === null ||
      rank < 0 ||
      !userId ||
      !handle ||
      value === null ||
      value < 0
    ) {
      log("skipped malformed leaderboard row");
      continue;
    }
    if (seen.has(userId)) continue;
    seen.add(userId);
    rows.push({
      rank: Math.floor(rank),
      userId,
      handle,
      displayName: cleanText(raw.display_name, 80) ?? handle,
      avatarKey: cleanAvatarKey(raw.avatar_key),
      value,
      isSelf: raw.is_self === true,
    });
  }
  return rows.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.handle.localeCompare(b.handle, undefined, { sensitivity: "base" }) ||
      a.userId.localeCompare(b.userId),
  );
}

function readErrorParts(error: unknown): {
  code: string | null;
  message: string;
  status: number | null;
  isNetworkError: boolean;
} {
  if (error instanceof Error) {
    const record = error as Error & { code?: unknown; status?: unknown };
    return {
      code: typeof record.code === "string" ? record.code : null,
      message: error.message ?? "",
      status: typeof record.status === "number" ? record.status : null,
      isNetworkError: error.name === "TypeError" || error.name === "AbortError",
    };
  }
  if (isPlainObject(error)) {
    return {
      code: typeof error.code === "string" ? error.code : null,
      message: typeof error.message === "string" ? error.message : "",
      status: typeof error.status === "number" ? error.status : null,
      isNetworkError: false,
    };
  }
  return { code: null, message: "", status: null, isNetworkError: false };
}

export function mapSocialCloudError(error: unknown, context: ActionContext | "refresh" | "leaderboard"): SocialError {
  const info = readErrorParts(error);
  const message = info.message.toLowerCase();
  const code = info.code ?? "";
  const status = info.status;

  if (
    info.isNetworkError ||
    /failed to fetch|fetch failed|networkerror|network error|econn|enotfound|etimedout|timeout|timed out|aborted|abort/.test(
      message,
    ) ||
    status === 408 ||
    code === "ETIMEDOUT" ||
    code === "ECONNRESET"
  ) {
    return socialError("network", NETWORK_MESSAGE);
  }
  if (
    status === 401 ||
    code === "28000" ||
    code === "PGRST301" ||
    code === "PGRST302" ||
    /jwt expired|invalid jwt|not authenticated|refresh token/.test(message)
  ) {
    return socialError("unauthorized", "Your session expired. Sign in again.");
  }
  if (status === 429) {
    return socialError("unavailable", "Too many requests. Wait a moment and try again.");
  }
  if (status !== null && status >= 500) {
    return socialError("unavailable", "The cloud is unavailable right now. Try again.");
  }

  if (context === "send") {
    if (/no rider with that handle/.test(message)) {
      return socialError("not_found", "No rider with that handle.");
    }
    if (/cannot send a friend request to yourself/.test(message)) {
      return socialError("invalid_input", "You can't send a friend request to yourself.");
    }
    if (/friend request not allowed/.test(message)) {
      return socialError("not_allowed", "You can't send a friend request to this rider.");
    }
    if (/already friends with this rider/.test(message)) {
      return socialError("already_friends", "You're already friends with this rider.");
    }
    if (/already sent you a friend request/.test(message)) {
      return socialError(
        "incoming_exists",
        "This rider already sent you a friend request. Accept it in Requests.",
      );
    }
    if (/friend request for this rider is already in progress/.test(message)) {
      return socialError("conflict", "A friend request for this rider is already in progress.");
    }
  }
  if (context === "respond") {
    if (/friend request not found or already handled/.test(message)) {
      return socialError("not_found", "That friend request is no longer available.");
    }
    if (/friend request not allowed/.test(message)) {
      return socialError("not_allowed", "Friend request not allowed.");
    }
  }
  if (context === "block") {
    if (/cannot block yourself/.test(message)) {
      return socialError("invalid_input", "You can't block yourself.");
    }
    if (/rider not found/.test(message)) {
      return socialError("not_found", "Rider not found.");
    }
  }

  if (code === "23505") {
    return socialError("conflict", "That friendship already exists or is pending.");
  }
  if (code === "42501") {
    return socialError("not_allowed", "That action isn't allowed.");
  }
  if (code === "22023" || code === "23514") {
    return socialError("invalid_input", "That request couldn't be completed.");
  }
  if (code === "P0001") {
    return socialError("not_found", "That item is no longer available.");
  }
  return socialError("unknown", context === "refresh" || context === "leaderboard"
    ? "Couldn't refresh Friends right now. Try again."
    : GENERIC_ACTION_ERROR);
}

export class SocialService {
  private readonly store: LocalActivityStore | null;
  private readonly getClient: () => SocialCloudClient | null;
  private readonly featureEnabled: boolean;
  private readonly now: () => number;
  private readonly log: (message: string) => void;
  private readonly onChange?: (event: SocialChangeEvent) => void;
  private configured = false;
  private signedIn = false;
  private userId: string | null = null;
  private generation = 0;
  private disposed = false;

  constructor(options: SocialServiceOptions) {
    this.store = options.store;
    this.getClient = options.getClient;
    this.featureEnabled = options.featureEnabled !== false;
    this.now = options.now ?? (() => Date.now());
    this.log = options.log ?? ((message) => console.warn(`[caferide] social: ${message}`));
    this.onChange = options.onChange;
  }

  private nowIso(): string {
    return new Date(this.now()).toISOString();
  }

  private isCurrent(generation: number, userId: string): boolean {
    return !this.disposed && this.signedIn && this.userId === userId && this.generation === generation;
  }

  private fail(code: SocialError["code"], message: string): { ok: false; error: SocialError } {
    return { ok: false, error: socialError(code, message) };
  }

  private notConfigured(): { ok: false; error: SocialError } {
    if (!this.featureEnabled) {
      return this.fail("disabled", "Friends and leaderboards are turned off in this build.");
    }
    return this.fail("unavailable", "Cloud accounts aren't configured in this build.");
  }

  private broadcast(state: SocialSnapshot, leaderboardInvalidated: boolean): void {
    try {
      this.onChange?.({ state, leaderboardInvalidated });
    } catch {
      // A broken broadcast listener must never break social operations.
    }
  }

  // Called synchronously from main's auth state callback (and once at startup).
  applyAuthState(state: SocialAuthState): void {
    if (this.disposed) return;
    const configured =
      this.featureEnabled && state.configured === true && state.status !== "unavailable";
    const userId =
      state.status === "signed_in" ? normalizeUuid(state.userId ?? "") : null;
    const signedIn = configured && userId !== null;
    const nextUserId = signedIn ? userId : null;
    if (
      configured === this.configured &&
      signedIn === this.signedIn &&
      nextUserId === this.userId
    ) {
      return;
    }
    this.generation += 1;
    this.configured = configured;
    this.signedIn = signedIn;
    this.userId = nextUserId;
    this.broadcast(this.cachedSnapshot(), true);
  }

  private cachedSnapshot(): SocialSnapshot {
    const base = emptySocialSnapshot({ configured: this.configured, signedIn: this.signedIn });
    if (!this.signedIn || !this.userId || !this.store) return base;
    try {
      const cache = this.store.getSocialCache(this.userId);
      return { ...base, ...cache };
    } catch {
      this.log("social cache read failed");
      return base;
    }
  }

  getState(): SocialStateResult {
    return { ok: true, state: this.cachedSnapshot() };
  }

  async refresh(): Promise<SocialStateResult> {
    if (!this.configured) {
      return this.notConfigured();
    }
    if (!this.signedIn || !this.userId) {
      return this.fail("not_signed_in", SIGN_IN_MESSAGE);
    }
    const client = this.getClient();
    if (!client) return this.fail("unavailable", NETWORK_MESSAGE);
    const generation = this.generation;
    const userId = this.userId;
    const fetched = await this.fetchLists(client, generation, userId);
    if (!fetched.ok) return fetched;
    const state = this.commitLists(userId, fetched.data, this.nowIso());
    this.broadcast(state, false);
    return { ok: true, state };
  }

  private async fetchLists(
    client: SocialCloudClient,
    generation: number,
    userId: string,
  ): Promise<{ ok: true; data: SocialListCacheData } | { ok: false; error: SocialError }> {
    try {
      const [friendsRes, requestsRes, blockedRes] = await Promise.all([
        client.listFriends(),
        client.listFriendRequests(),
        client.listBlockedUsers(),
      ]);
      if (!this.isCurrent(generation, userId)) {
        return this.fail("unavailable", STALE_MESSAGE);
      }
      const error = friendsRes.error ?? requestsRes.error ?? blockedRes.error;
      if (error) {
        const mapped = mapSocialCloudError(error, "refresh");
        this.log(`friend list refresh failed (${mapped.code})`);
        return { ok: false, error: mapped };
      }
      const requests = parseRequests(requestsRes.data, this.log);
      return {
        ok: true,
        data: {
          friends: parseFriends(friendsRes.data, this.log),
          incomingRequests: requests.filter((request) => request.direction === "incoming"),
          outgoingRequests: requests.filter((request) => request.direction === "outgoing"),
          blocked: parseBlockedUsers(blockedRes.data, this.log),
        },
      };
    } catch (error) {
      const mapped = mapSocialCloudError(error, "refresh");
      this.log(`friend list refresh failed (${mapped.code})`);
      return { ok: false, error: mapped };
    }
  }

  private commitLists(
    userId: string,
    data: SocialListCacheData,
    fetchedAt: string,
  ): SocialSnapshot {
    const base = emptySocialSnapshot({ configured: this.configured, signedIn: this.signedIn });
    if (this.store) {
      try {
        const cache = this.store.replaceSocialLists(userId, data, fetchedAt);
        return { ...base, ...cache };
      } catch {
        this.log("social cache write failed");
      }
    }
    return {
      ...base,
      friends: data.friends.map((friend) => ({ ...friend })),
      incomingRequests: data.incomingRequests.map((request) => ({ ...request })),
      outgoingRequests: data.outgoingRequests.map((request) => ({ ...request })),
      blocked: data.blocked.map((user) => ({ ...user })),
      friendsUpdatedAt: fetchedAt,
      requestsUpdatedAt: fetchedAt,
      blockedUpdatedAt: fetchedAt,
    };
  }

  getLeaderboard(payload: unknown): SocialLeaderboardResult {
    const normalized = normalizeLeaderboardInput(payload);
    if (!normalized.ok) return this.fail("invalid_input", normalized.error);
    if (!this.configured) {
      return this.notConfigured();
    }
    if (!this.signedIn || !this.userId) {
      return this.fail("not_signed_in", SIGN_IN_MESSAGE);
    }
    const { metric, period } = normalized.value;
    let rows: LeaderboardRow[] = [];
    let fetchedAt: string | null = null;
    if (this.store) {
      try {
        const cache = this.store.getLeaderboardCache(this.userId, metric, period);
        rows = cache.rows;
        fetchedAt = cache.fetchedAt;
      } catch {
        this.log("leaderboard cache read failed");
      }
    }
    return {
      ok: true,
      leaderboard: { metric, period, rows, fetchedAt },
    };
  }

  async refreshLeaderboard(payload: unknown): Promise<SocialLeaderboardResult> {
    const normalized = normalizeLeaderboardInput(payload);
    if (!normalized.ok) return this.fail("invalid_input", normalized.error);
    if (!this.configured) {
      return this.notConfigured();
    }
    if (!this.signedIn || !this.userId) {
      return this.fail("not_signed_in", SIGN_IN_MESSAGE);
    }
    const client = this.getClient();
    if (!client) return this.fail("unavailable", NETWORK_MESSAGE);
    const generation = this.generation;
    const userId = this.userId;
    const { metric, period } = normalized.value;
    let response: SocialRpcResponse;
    try {
      response = await client.friendLeaderboard(metric, period);
    } catch (error) {
      const mapped = mapSocialCloudError(error, "leaderboard");
      this.log(`leaderboard refresh failed (${mapped.code})`);
      return { ok: false, error: mapped };
    }
    if (!this.isCurrent(generation, userId)) {
      return this.fail("unavailable", STALE_MESSAGE);
    }
    if (response.error) {
      const mapped = mapSocialCloudError(response.error, "leaderboard");
      this.log(`leaderboard refresh failed (${mapped.code})`);
      return { ok: false, error: mapped };
    }
    let rows = parseLeaderboardRows(response.data, this.log);
    let fetchedAt = this.nowIso();
    if (this.store) {
      try {
        const cache = this.store.replaceLeaderboardCache(userId, metric, period, rows, fetchedAt);
        rows = cache.rows;
        fetchedAt = cache.fetchedAt ?? fetchedAt;
      } catch {
        this.log("leaderboard cache write failed");
      }
    }
    return {
      ok: true,
      leaderboard: { metric, period, rows: rows.map((row) => ({ ...row })), fetchedAt },
    };
  }

  sendRequest(payload: unknown): Promise<SocialActionResult> {
    const normalized = normalizeSendRequestInput(payload);
    if (!normalized.ok) return Promise.resolve(this.fail("invalid_input", normalized.error));
    return this.runAction("send", (client) => client.sendFriendRequest(normalized.value));
  }

  respondRequest(payload: unknown): Promise<SocialActionResult> {
    const normalized = normalizeRespondRequestInput(payload);
    if (!normalized.ok) return Promise.resolve(this.fail("invalid_input", normalized.error));
    return this.runAction("respond", (client) =>
      client.respondFriendRequest(normalized.value.friendshipId, normalized.value.accept),
    );
  }

  removeFriend(payload: unknown): Promise<SocialActionResult> {
    const normalized = normalizeFriendIdInput(payload);
    if (!normalized.ok) return Promise.resolve(this.fail("invalid_input", normalized.error));
    return this.runAction("remove", (client) =>
      client.removeFriend(normalized.value.friendshipId),
    );
  }

  blockUser(payload: unknown): Promise<SocialActionResult> {
    const normalized = normalizeUserIdInput(payload);
    if (!normalized.ok) return Promise.resolve(this.fail("invalid_input", normalized.error));
    return this.runAction("block", (client) => client.blockUser(normalized.value.userId));
  }

  unblockUser(payload: unknown): Promise<SocialActionResult> {
    const normalized = normalizeUserIdInput(payload);
    if (!normalized.ok) return Promise.resolve(this.fail("invalid_input", normalized.error));
    return this.runAction("unblock", (client) => client.unblockUser(normalized.value.userId));
  }

  private async runAction(
    context: ActionContext,
    call: (client: SocialCloudClient) => Promise<SocialRpcResponse>,
  ): Promise<SocialActionResult> {
    if (!this.configured) {
      return this.notConfigured();
    }
    if (!this.signedIn || !this.userId) {
      return this.fail("not_signed_in", SIGN_IN_MESSAGE);
    }
    const client = this.getClient();
    if (!client) return this.fail("unavailable", NETWORK_MESSAGE);
    const generation = this.generation;
    const userId = this.userId;
    let response: SocialRpcResponse;
    try {
      response = await call(client);
    } catch (error) {
      const mapped = mapSocialCloudError(error, context);
      this.log(`${context} action failed (${mapped.code})`);
      return { ok: false, error: mapped };
    }
    if (!this.isCurrent(generation, userId)) {
      return this.fail("unavailable", STALE_MESSAGE);
    }
    if (response.error) {
      const mapped = mapSocialCloudError(response.error, context);
      this.log(`${context} action failed (${mapped.code})`);
      return { ok: false, error: mapped };
    }
    if (context === "remove" && response.data !== true) {
      const mapped = socialError("not_found", "That friend or request was already removed.");
      this.log("remove action failed (not_found)");
      return { ok: false, error: mapped };
    }
    // Friend graph changed: cached leaderboards may no longer be valid.
    this.invalidateLeaderboardsFor(userId);
    const fetched = await this.fetchLists(client, generation, userId);
    if (!this.isCurrent(generation, userId)) {
      return this.fail("unavailable", STALE_MESSAGE);
    }
    let state: SocialSnapshot;
    if (fetched.ok) {
      state = this.commitLists(userId, fetched.data, this.nowIso());
    } else {
      this.log("friend list refresh after action failed");
      state = this.cachedSnapshot();
    }
    this.broadcast(state, true);
    return { ok: true, state };
  }

  private invalidateLeaderboardsFor(userId: string): void {
    if (!this.store) return;
    try {
      this.store.invalidateLeaderboards(userId);
    } catch {
      this.log("leaderboard cache invalidation failed");
    }
  }

  // Called after local privacy/profile edits or a finished profile upload/merge
  // so cached leaderboards refresh immediately (server rules remain authoritative).
  notifyProfileChanged(): void {
    if (this.disposed || !this.signedIn || !this.userId) return;
    this.invalidateLeaderboardsFor(this.userId);
    this.broadcast(this.cachedSnapshot(), true);
  }

  dispose(): void {
    this.disposed = true;
    this.generation += 1;
  }
}
