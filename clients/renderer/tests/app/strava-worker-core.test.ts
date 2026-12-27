// Server-side Strava worker/core unit tests: token encryption, provider mapper,
// OAuth token exchange/refresh, Strava create-activity classification, upload
// idempotency/backoff/reconnect handling and the due-job worker. Uses pure
// shared modules with an in-memory store + fake fetch (no network/Deno).
import { describe, expect, it } from "vitest";
import {
  STRAVA_ACTIVITIES_URL,
  STRAVA_TOKEN_URL,
  buildStravaAuthorizeUrl,
  computeStravaBackoffSeconds,
  createStravaActivity,
  decryptProviderToken,
  encryptProviderToken,
  exchangeStravaAuthCode,
  getExternalProviderMapper,
  isAllowedLoopbackRedirectUri,
  isAllowedStravaRedirectUri,
  mapVisibilityToStrava,
  parseStravaTokenResponse,
  refreshStravaAccessToken,
  stravaProviderMapper,
  type ExternalActivityRecord,
  type StravaFetch,
} from "../../../../supabase/functions/_shared/strava-core";
import {
  connectStravaAccount,
  disconnectStravaAccount,
  processDueStravaJobs,
  processStravaUpload,
  type StravaActivityDbRow,
  type StravaAdminStore,
  type StravaConnectionDbRow,
  type StravaConnectionPatch,
  type StravaJobDbRow,
  type StravaJobPatch,
  type StravaLinkDbRow,
  type StravaServerConfig,
} from "../../../../supabase/functions/_shared/strava-worker";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const RIDE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RIDE_A2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RIDE_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const NOW = Date.parse("2026-12-21T10:00:00.000Z");
const CONFIG: StravaServerConfig = {
  clientId: "12345",
  clientSecret: "super-secret-client-secret",
  encryptionKey: "test-encryption-key-at-least-16-chars",
};

interface FakeResponseInit {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}

function response({ status, body, headers }: FakeResponseInit): Response {
  const headerMap = new Headers(headers ?? {});
  if (body !== undefined && !headerMap.has("content-type")) {
    headerMap.set("content-type", "application/json");
  }
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: headerMap,
  });
}

function makeFetch(handler: (url: string, init: RequestInit) => FakeResponseInit | Promise<FakeResponseInit>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const requestInit = init ?? {};
    calls.push({ url, init: requestInit });
    return response(await handler(url, requestInit));
  }) as StravaFetch;
  return { fetchImpl, calls };
}

function tokenBody(overrides: Record<string, unknown> = {}) {
  return {
    access_token: "strava-access-token",
    refresh_token: "strava-refresh-token",
    expires_at: Math.floor(NOW / 1000) + 3600,
    athlete: { id: 98765 },
    ...overrides,
  };
}

class MemoryStore implements StravaAdminStore {
  connections = new Map<string, StravaConnectionDbRow>();
  activities = new Map<string, StravaActivityDbRow>();
  links = new Map<string, StravaLinkDbRow>();
  jobs = new Map<string, StravaJobDbRow>();
  profiles = new Map<string, string>();
  private nextId = 0;

  private key(userId: string, provider: string): string {
    return `${userId}:${provider}`;
  }

  private linkKey(provider: string, activityId: string): string {
    return `${provider}:${activityId}`;
  }

  private jobKey(provider: string, activityId: string, kind: string): string {
    return `${provider}:${activityId}:${kind}`;
  }

  async upsertConnection(input: Omit<StravaConnectionDbRow, "id">): Promise<StravaConnectionDbRow> {
    const existing = this.connections.get(this.key(input.user_id, input.provider));
    const row: StravaConnectionDbRow = {
      id: existing?.id ?? `conn-${++this.nextId}`,
      ...input,
      created_at: existing?.created_at ?? input.created_at ?? new Date(NOW).toISOString(),
    };
    this.connections.set(this.key(input.user_id, input.provider), row);
    return { ...row };
  }

  async getConnection(userId: string, provider: string) {
    return this.connections.get(this.key(userId, provider)) ?? null;
  }

  async updateConnection(id: string, patch: StravaConnectionPatch) {
    for (const [key, row] of this.connections) {
      if (row.id === id) this.connections.set(key, { ...row, ...patch });
    }
  }

  async deleteConnection(userId: string, provider: string) {
    this.connections.delete(this.key(userId, provider));
  }

  async getProfileVisibility(userId: string) {
    return this.profiles.get(userId) ?? "friends";
  }

  async getActivity(activityId: string, userId: string) {
    const activity = this.activities.get(activityId);
    return activity && activity.user_id === userId ? activity : null;
  }

  async getLink(activityId: string, provider: string) {
    return this.links.get(this.linkKey(provider, activityId)) ?? null;
  }

  async upsertLink(input: Omit<StravaLinkDbRow, "id">) {
    const key = this.linkKey(input.provider, input.activity_id);
    const existing = this.links.get(key);
    this.links.set(key, { id: existing?.id ?? `link-${++this.nextId}`, ...input });
  }

  async getJob(provider: string, activityId: string, kind: string) {
    return this.jobs.get(this.jobKey(provider, activityId, kind)) ?? null;
  }

  async createJob(input: Omit<StravaJobDbRow, "id">) {
    const row: StravaJobDbRow = { id: `job-${++this.nextId}`, ...input };
    this.jobs.set(this.jobKey(input.provider, input.activity_id, input.kind), row);
    return { ...row };
  }

  async updateJob(id: string, patch: StravaJobPatch) {
    for (const [key, row] of this.jobs) {
      if (row.id === id) this.jobs.set(key, { ...row, ...patch });
    }
  }

  async claimJob(id: string, attempts: number) {
    for (const [key, row] of this.jobs) {
      if (row.id === id && row.status === "queued") {
        this.jobs.set(key, { ...row, status: "running", attempts });
        return true;
      }
    }
    return false;
  }

  async cancelJobsForUser(userId: string, provider: string) {
    for (const [key, row] of this.jobs) {
      if (row.user_id === userId && row.provider === provider && (row.status === "queued" || row.status === "running")) {
        this.jobs.set(key, { ...row, status: "cancelled", last_error: "disconnected" });
      }
    }
  }

  async listDueJobs(provider: string, nowIso: string, limit: number) {
    return [...this.jobs.values()]
      .filter(
        (job) =>
          job.provider === provider &&
          job.status === "queued" &&
          Date.parse(job.next_attempt_at) <= Date.parse(nowIso),
      )
      .slice(0, limit)
      .map((job) => ({ ...job }));
  }

  seedActivity(activity: Partial<StravaActivityDbRow> & { id: string; user_id: string }): void {
    this.activities.set(activity.id, {
      started_at: "2026-12-20T10:00:00.000Z",
      duration_s: 1800,
      distance_m: 12000,
      elevation_gain_m: 150,
      workout_name: "Sweet Spot",
      route_name: null,
      visibility: null,
      ...activity,
    });
  }
}

async function seedConnection(store: MemoryStore, userId = USER_A) {
  const access = await encryptProviderToken("strava-access-token", CONFIG.encryptionKey);
  const refresh = await encryptProviderToken("strava-refresh-token", CONFIG.encryptionKey);
  return store.upsertConnection({
    user_id: userId,
    provider: "strava",
    provider_user_id: "98765",
    access_token_encrypted: access,
    refresh_token_encrypted: refresh,
    expires_at: new Date(NOW + 3600_000).toISOString(),
    scopes: ["activity:write", "read"],
    status: "active",
    metadata: {},
    last_sync_at: null,
  });
}

describe("Strava core: encryption, mapper and provider abstraction", () => {
  it("encrypts/decrypts tokens with AES-GCM and rejects tampering/wrong keys", async () => {
    const ciphertext = await encryptProviderToken("secret-access-token", CONFIG.encryptionKey);
    expect(ciphertext).toMatch(/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    expect(ciphertext).not.toContain("secret-access-token");
    await expect(decryptProviderToken(ciphertext, CONFIG.encryptionKey)).resolves.toBe(
      "secret-access-token",
    );
    await expect(
      decryptProviderToken(ciphertext, "another-encryption-key-at-least-16"),
    ).resolves.toBeNull();
    await expect(decryptProviderToken("v1.a.b", CONFIG.encryptionKey)).resolves.toBeNull();
    const [version, iv, body] = ciphertext.split(".");
    const tamperedBody = `${body!.startsWith("A") ? "B" : "A"}${body!.slice(1)}`;
    await expect(
      decryptProviderToken(`${version}.${iv}.${tamperedBody}`, CONFIG.encryptionKey),
    ).resolves.toBeNull();
    await expect(encryptProviderToken("token", "short")).rejects.toThrow();
  });

  it("maps CafeRide activity summaries to explicit Strava payloads and privacy", () => {
    const activity: ExternalActivityRecord = {
      id: RIDE_A,
      user_id: USER_A,
      started_at: "2026-12-20T10:00:00.000Z",
      duration_s: 1800.6,
      distance_m: 12000.4,
      elevation_gain_m: 150.2,
      avg_power_w: 185.4,
      avg_hr_bpm: 140,
      avg_cadence_rpm: 88,
      workout_name: "Sweet Spot",
      route_name: "Brew Bay",
      visibility: null,
    };
    const friends = stravaProviderMapper.buildUploadPayload(activity, "friends");
    expect(friends.ok).toBe(true);
    if (!friends.ok) throw new Error("expected payload");
    expect(friends.payload).toMatchObject({
      name: "Sweet Spot",
      sport_type: "VirtualRide",
      type: "Ride",
      start_date_local: "2026-12-20T10:00:00.000Z",
      elapsed_time: 1801,
      distance: 12000.4,
      trainer: true,
      visibility: "followers_only",
    });
    expect(friends.payload.description).toContain("Uploaded from CafeRide");
    expect(friends.payload.description).toContain("Workout: Sweet Spot");
    expect(friends.payload.description).toContain("Route: Brew Bay");
    expect(friends.payload.description).toContain("Elevation gain: 150 m");

    const privatePayload = stravaProviderMapper.buildUploadPayload(
      { ...activity, visibility: "private" },
      "public",
    );
    expect(privatePayload.ok && privatePayload.payload.visibility).toBe("only_me");
    const publicPayload = stravaProviderMapper.buildUploadPayload(
      { ...activity, visibility: "public" },
      "friends",
    );
    expect(publicPayload.ok && publicPayload.payload.visibility).toBeUndefined();
    expect(mapVisibilityToStrava("friends")).toBe("followers_only");
    expect(mapVisibilityToStrava("private")).toBe("only_me");
    expect(mapVisibilityToStrava("public")).toBeUndefined();

    // Fallbacks + invalid activities.
    const fallback = stravaProviderMapper.buildUploadPayload(
      { ...activity, workout_name: null, route_name: null },
      "friends",
    );
    expect(fallback.ok && fallback.payload.name).toBe("CafeRide ride");
    expect(stravaProviderMapper.buildUploadPayload({ ...activity, duration_s: 0 }, "friends")).toEqual({
      ok: false,
      error: "invalid_activity",
    });
    expect(stravaProviderMapper.buildUploadPayload({ ...activity, started_at: "bad" }, "friends").ok).toBe(false);
    expect(stravaProviderMapper.buildUploadPayload({ ...activity, workout_name: "x".repeat(200) }, "friends").ok).toBe(true);
    // TrainingPeaks is intentionally not implemented.
    expect(getExternalProviderMapper("trainingpeaks")).toBeNull();
    expect(getExternalProviderMapper("strava")).toBe(stravaProviderMapper);
  });

  it("builds strictly loopback redirect URIs and the Strava authorize URL", () => {
    expect(isAllowedLoopbackRedirectUri("http://127.0.0.1:43123/callback")).toBe(true);
    expect(isAllowedLoopbackRedirectUri("http://localhost:43123/callback")).toBe(true);
    expect(isAllowedLoopbackRedirectUri("https://127.0.0.1:43123/callback")).toBe(false);
    expect(isAllowedLoopbackRedirectUri("http://evil.example/callback")).toBe(false);
    expect(isAllowedLoopbackRedirectUri("http://127.0.0.1:43123/callback?x=1")).toBe(false);
    expect(isAllowedStravaRedirectUri("http://127.0.0.1:43123/callback")).toBe(true);
    expect(
      isAllowedStravaRedirectUri(
        "https://api.example/strava/callback",
        "https://api.example/strava/callback",
      ),
    ).toBe(true);
    expect(
      isAllowedStravaRedirectUri("http://127.0.0.1:43123/callback", "https://api.example/cb"),
    ).toBe(false);

    const url = new URL(buildStravaAuthorizeUrl({ clientId: "12345", redirectUri: "http://127.0.0.1:9/cb", state: "st" }));
    expect(url.origin).toBe("https://www.strava.com");
    expect(url.searchParams.get("client_id")).toBe("12345");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("st");
    expect(url.searchParams.get("scope")).toBe("activity:write,read");
  });
});

describe("Strava core: token + API fetch behaviour", () => {
  it("parses token responses and classifies Strava token/API responses", async () => {
    expect(parseStravaTokenResponse(tokenBody(), NOW)).toMatchObject({
      accessToken: "strava-access-token",
      refreshToken: "strava-refresh-token",
      providerUserId: "98765",
    });
    expect(parseStravaTokenResponse({ access_token: "a" }, NOW)).toBeNull();
    const relative = parseStravaTokenResponse(
      { access_token: "a", refresh_token: "r", expires_in: 600 },
      NOW,
    );
    expect(relative?.expiresAt).toBe(new Date(NOW + 600_000).toISOString());

    const exchange = makeFetch(() => ({ status: 200, body: tokenBody() }));
    const token = await exchangeStravaAuthCode({
      clientId: "12345",
      clientSecret: "secret",
      code: "code-1",
      fetchImpl: exchange.fetchImpl,
      nowMs: NOW,
    });
    expect(token.ok).toBe(true);
    expect(exchange.calls[0]?.url).toBe(STRAVA_TOKEN_URL);
    expect(String(exchange.calls[0]?.init.body)).toContain("grant_type=authorization_code");
    expect(String(exchange.calls[0]?.init.body)).toContain("client_secret=secret");

    const authFail = makeFetch(() => ({ status: 400, body: { message: "bad code" } }));
    expect(
      await exchangeStravaAuthCode({
        clientId: "12345",
        clientSecret: "secret",
        code: "bad",
        fetchImpl: authFail.fetchImpl,
        nowMs: NOW,
      }),
    ).toEqual({ ok: false, kind: "auth" });
    const rate = makeFetch(() => ({ status: 429, headers: { "retry-after": "15" } }));
    expect(
      await refreshStravaAccessToken({
        clientId: "12345",
        clientSecret: "secret",
        refreshToken: "r",
        fetchImpl: rate.fetchImpl,
        nowMs: NOW,
      }),
    ).toEqual({ ok: false, kind: "rate_limited", retryAfterSeconds: 15 });
    const server = makeFetch(() => ({ status: 500 }));
    expect(
      (await refreshStravaAccessToken({
        clientId: "1",
        clientSecret: "s",
        refreshToken: "r",
        fetchImpl: server.fetchImpl,
        nowMs: NOW,
      })).ok,
    ).toBe(false);
    const offline = (async () => {
      throw new TypeError("fetch failed");
    }) as unknown as StravaFetch;
    expect(
      await refreshStravaAccessToken({
        clientId: "1",
        clientSecret: "s",
        refreshToken: "r",
        fetchImpl: offline,
        nowMs: NOW,
      }),
    ).toEqual({ ok: false, kind: "network" });
  });

  it("classifies Strava create-activity results and computes bounded backoff", async () => {
    const payload = {
      name: "Ride",
      sport_type: "VirtualRide" as const,
      type: "Ride" as const,
      start_date_local: "2026-12-20T10:00:00.000Z",
      elapsed_time: 600,
      trainer: true as const,
    };
    const ok = makeFetch(() => ({ status: 201, body: { id: 123456 } }));
    await expect(
      createStravaActivity({ accessToken: "token", payload, fetchImpl: ok.fetchImpl }),
    ).resolves.toEqual({ ok: true, externalActivityId: "123456" });
    expect(ok.calls[0]?.url).toBe(STRAVA_ACTIVITIES_URL);
    expect(ok.calls[0]?.init.headers).toMatchObject({ Authorization: "Bearer token" });

    for (const [status, expected] of [
      [401, { ok: false, kind: "auth" }],
      [400, { ok: false, kind: "rejected" }],
      [403, { ok: false, kind: "rejected" }],
      [422, { ok: false, kind: "rejected" }],
      [500, { ok: false, kind: "server_error" }],
    ] as const) {
      const fake = makeFetch(() => ({ status }));
      await expect(
        createStravaActivity({ accessToken: "token", payload, fetchImpl: fake.fetchImpl }),
      ).resolves.toEqual(expected);
    }
    const limited = makeFetch(() => ({ status: 429, headers: { "retry-after": "120" } }));
    await expect(
      createStravaActivity({ accessToken: "token", payload, fetchImpl: limited.fetchImpl }),
    ).resolves.toEqual({ ok: false, kind: "rate_limited", retryAfterSeconds: 120 });
    const offline = (async () => {
      throw new TypeError("offline");
    }) as unknown as StravaFetch;
    await expect(
      createStravaActivity({ accessToken: "token", payload, fetchImpl: offline }),
    ).resolves.toEqual({ ok: false, kind: "network" });

    expect(computeStravaBackoffSeconds(1)).toBe(15);
    expect(computeStravaBackoffSeconds(2)).toBe(30);
    expect(computeStravaBackoffSeconds(3)).toBe(60);
    expect(computeStravaBackoffSeconds(20)).toBe(1800);
  });
});

describe("Strava worker core: connect/disconnect/upload", () => {
  it("exchanges a code, encrypts tokens at rest and returns metadata only", async () => {
    const store = new MemoryStore();
    const fetchMock = makeFetch((url) => {
      expect(url).toBe(STRAVA_TOKEN_URL);
      return { status: 200, body: tokenBody() };
    });
    const outcome = await connectStravaAccount({
      store,
      userId: USER_A,
      code: "one-time-code",
      redirectUri: "http://127.0.0.1:43210/callback",
      config: CONFIG,
      fetchImpl: fetchMock.fetchImpl,
      nowMs: NOW,
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.connection).toMatchObject({
        provider: "strava",
        status: "active",
        scopes: ["activity:write", "read"],
        connectedAt: new Date(NOW).toISOString(),
      });
      expect(JSON.stringify(outcome)).not.toMatch(/access_token|refresh_token|strava-access|super-secret/);
    }
    const stored = await store.getConnection(USER_A, "strava");
    expect(stored?.status).toBe("active");
    expect(stored?.provider_user_id).toBe("98765");
    expect(stored?.access_token_encrypted).toMatch(/^v1\./);
    expect(stored?.access_token_encrypted).not.toContain("strava-access-token");
    await expect(
      decryptProviderToken(stored!.access_token_encrypted!, CONFIG.encryptionKey),
    ).resolves.toBe("strava-access-token");
    await expect(
      decryptProviderToken(stored!.refresh_token_encrypted!, CONFIG.encryptionKey),
    ).resolves.toBe("strava-refresh-token");

    const invalidRedirect = await connectStravaAccount({
      store,
      userId: USER_A,
      code: "code",
      redirectUri: "https://evil.example/cb",
      config: CONFIG,
      fetchImpl: fetchMock.fetchImpl,
      nowMs: NOW,
    });
    expect(invalidRedirect).toEqual({ ok: false, error: "invalid_redirect" });
    const rejected = await connectStravaAccount({
      store,
      userId: USER_A,
      code: "bad",
      redirectUri: "http://127.0.0.1:43210/callback",
      config: CONFIG,
      fetchImpl: makeFetch(() => ({ status: 400 })).fetchImpl,
      nowMs: NOW,
    });
    expect(rejected).toEqual({ ok: false, error: "provider_rejected" });
    const missingConfig = await connectStravaAccount({
      store,
      userId: USER_A,
      code: "code",
      redirectUri: "http://127.0.0.1:43210/callback",
      config: null,
      fetchImpl: fetchMock.fetchImpl,
      nowMs: NOW,
    });
    expect(missingConfig).toEqual({ ok: false, error: "not_configured" });
  });

  it("uploads once per activity UUID, refreshes expired tokens and records links/jobs", async () => {
    const store = new MemoryStore();
    await seedConnection(store);
    store.seedActivity({ id: RIDE_A, user_id: USER_A });
    const fetchMock = makeFetch((url, init) => {
      expect(url).toBe(STRAVA_ACTIVITIES_URL);
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      expect(body).toMatchObject({
        name: "Sweet Spot",
        sport_type: "VirtualRide",
        elapsed_time: 1800,
        trainer: true,
        visibility: "followers_only",
      });
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer strava-access-token");
      return { status: 201, body: { id: 777 } };
    });

    const first = await processStravaUpload({
      store,
      userId: USER_A,
      activityId: RIDE_A,
      config: CONFIG,
      fetchImpl: fetchMock.fetchImpl,
      nowMs: NOW,
    });
    expect(first).toEqual({
      ok: true,
      status: "uploaded",
      externalActivityId: "777",
      uploadedAt: new Date(NOW).toISOString(),
    });
    expect(fetchMock.calls).toHaveLength(1);
    const link = await store.getLink(RIDE_A, "strava");
    expect(link).toMatchObject({
      user_id: USER_A,
      activity_id: RIDE_A,
      provider: "strava",
      status: "uploaded",
      external_activity_id: "777",
      uploaded_at: new Date(NOW).toISOString(),
      last_error: null,
    });
    const job = await store.getJob("strava", RIDE_A, "upload_activity");
    expect(job).toMatchObject({ status: "done", attempts: 1, last_error: null });
    expect((await store.getConnection(USER_A, "strava"))?.last_sync_at).toBe(
      new Date(NOW).toISOString(),
    );

    const second = await processStravaUpload({
      store,
      userId: USER_A,
      activityId: RIDE_A,
      config: CONFIG,
      fetchImpl: fetchMock.fetchImpl,
      nowMs: NOW + 1000,
    });
    expect(second).toMatchObject({ ok: true, status: "uploaded", already: true });
    expect(fetchMock.calls).toHaveLength(1);

    // Expired access token is refreshed before creating the activity.
    store.seedActivity({ id: RIDE_A2, user_id: USER_A });
    await store.updateConnection((await store.getConnection(USER_A, "strava"))!.id, {
      expires_at: new Date(NOW - 60_000).toISOString(),
    });
    const refreshedFetch = makeFetch((url, init) => {
      if (url === STRAVA_TOKEN_URL) {
        expect(String(init.body)).toContain("grant_type=refresh_token");
        return {
          status: 200,
          body: tokenBody({
            access_token: "new-access-token",
            refresh_token: "new-refresh-token",
            expires_at: Math.floor(NOW / 1000) + 7200,
          }),
        };
      }
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer new-access-token");
      return { status: 201, body: { id: 888 } };
    });
    const refreshed = await processStravaUpload({
      store,
      userId: USER_A,
      activityId: RIDE_A2,
      config: CONFIG,
      fetchImpl: refreshedFetch.fetchImpl,
      nowMs: NOW,
    });
    expect(refreshed).toMatchObject({ ok: true, status: "uploaded", externalActivityId: "888" });
    expect(refreshedFetch.calls.map((c) => c.url)).toEqual([STRAVA_TOKEN_URL, STRAVA_ACTIVITIES_URL]);
    const conn = await store.getConnection(USER_A, "strava");
    await expect(
      decryptProviderToken(conn!.access_token_encrypted!, CONFIG.encryptionKey),
    ).resolves.toBe("new-access-token");
  });

  it("retries 401 with one refresh and otherwise handles rate limits/backoff/permanent rejection", async () => {
    const store = new MemoryStore();
    await seedConnection(store);
    store.seedActivity({ id: RIDE_A, user_id: USER_A });

    // 401 then successful refresh + retry.
    const authRetry = makeFetch((url) => {
      if (url === STRAVA_TOKEN_URL) return { status: 200, body: tokenBody({ access_token: "fresh" }) };
      if (authRetry.calls.length === 1) return { status: 401 };
      return { status: 201, body: { id: 101 } };
    });
    const authOutcome = await processStravaUpload({
      store,
      userId: USER_A,
      activityId: RIDE_A,
      config: CONFIG,
      fetchImpl: authRetry.fetchImpl,
      nowMs: NOW,
    });
    expect(authOutcome).toMatchObject({ ok: true, status: "uploaded", externalActivityId: "101" });

    // Rate-limited: queued with backoff; not retried before due; exhausted -> failed.
    store.seedActivity({ id: RIDE_A2, user_id: USER_A });
    let limitedFetch = makeFetch(() => ({ status: 429, headers: { "retry-after": "45" } }));
    const first = await processStravaUpload({
      store,
      userId: USER_A,
      activityId: RIDE_A2,
      config: CONFIG,
      fetchImpl: limitedFetch.fetchImpl,
      nowMs: NOW,
    });
    expect(first).toEqual({ ok: true, status: "pending", retryAfterSeconds: 45 });
    expect(limitedFetch.calls).toHaveLength(1);
    const pendingLink = await store.getLink(RIDE_A2, "strava");
    expect(pendingLink).toMatchObject({ status: "pending", last_error: "rate_limited" });
    const queuedJob = await store.getJob("strava", RIDE_A2, "upload_activity");
    expect(queuedJob).toMatchObject({
      status: "queued",
      attempts: 1,
      last_error: "rate_limited",
      next_attempt_at: new Date(NOW + 45_000).toISOString(),
    });
    const early = await processStravaUpload({
      store,
      userId: USER_A,
      activityId: RIDE_A2,
      config: CONFIG,
      fetchImpl: limitedFetch.fetchImpl,
      nowMs: NOW + 5_000,
    });
    expect(early).toEqual({ ok: true, status: "pending", retryAfterSeconds: 40 });
    expect(limitedFetch.calls).toHaveLength(1);
    const second = await processStravaUpload({
      store,
      userId: USER_A,
      activityId: RIDE_A2,
      config: CONFIG,
      fetchImpl: limitedFetch.fetchImpl,
      nowMs: NOW + 46_000,
    });
    expect(second.ok && second.status).toBe("pending");
    expect(limitedFetch.calls).toHaveLength(2);
    // Exhaust remaining attempts (max 5) -> failed.
    let nowMs = NOW + 2 * 60 * 60_000;
    for (let i = 0; i < 3; i += 1) {
      await processStravaUpload({
        store,
        userId: USER_A,
        activityId: RIDE_A2,
        config: CONFIG,
        fetchImpl: limitedFetch.fetchImpl,
        nowMs,
      });
      nowMs += 2 * 60 * 60_000;
    }
    expect(await store.getLink(RIDE_A2, "strava")).toMatchObject({
      status: "failed",
      last_error: "rate_limited",
    });
    expect(await store.getJob("strava", RIDE_A2, "upload_activity")).toMatchObject({
      status: "failed",
      last_error: "rate_limited",
    });

    // Permanent 400 rejection fails immediately and manual retry resets the job.
    store.seedActivity({ id: RIDE_B, user_id: USER_A });
    const rejected = await processStravaUpload({
      store,
      userId: USER_A,
      activityId: RIDE_B,
      config: CONFIG,
      fetchImpl: makeFetch(() => ({ status: 400 })).fetchImpl,
      nowMs: NOW,
    });
    expect(rejected).toEqual({ ok: true, status: "failed", errorCode: "rejected" });
    expect(await store.getLink(RIDE_B, "strava")).toMatchObject({
      status: "failed",
      last_error: "rejected",
    });
    expect(await store.getJob("strava", RIDE_B, "upload_activity")).toMatchObject({
      status: "failed",
      last_error: "rejected",
    });
  });

  it("requires an owned activity and connection, and revokes tokens on refresh auth failure", async () => {
    const store = new MemoryStore();
    store.seedActivity({ id: RIDE_A, user_id: USER_B });
    expect(
      await processStravaUpload({
        store,
        userId: USER_A,
        activityId: RIDE_A,
        config: CONFIG,
        fetchImpl: makeFetch(() => ({ status: 201, body: { id: 1 } })).fetchImpl,
        nowMs: NOW,
      }),
    ).toEqual({ ok: false, error: "not_connected" });

    await seedConnection(store);
    expect(
      await processStravaUpload({
        store,
        userId: USER_A,
        activityId: RIDE_A,
        config: CONFIG,
        fetchImpl: makeFetch(() => ({ status: 201, body: { id: 1 } })).fetchImpl,
        nowMs: NOW,
      }),
    ).toEqual({ ok: false, error: "activity_not_found" });
    expect(
      await processStravaUpload({
        store,
        userId: USER_A,
        activityId: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
        config: CONFIG,
        fetchImpl: makeFetch(() => ({ status: 201, body: { id: 1 } })).fetchImpl,
        nowMs: NOW,
      }),
    ).toEqual({ ok: false, error: "activity_not_found" });

    // Expired token + rejected refresh revokes the connection and clears tokens.
    store.seedActivity({ id: RIDE_A2, user_id: USER_A });
    const conn = await store.getConnection(USER_A, "strava");
    await store.updateConnection(conn!.id, { expires_at: new Date(NOW - 60_000).toISOString() });
    const outcome = await processStravaUpload({
      store,
      userId: USER_A,
      activityId: RIDE_A2,
      config: CONFIG,
      fetchImpl: makeFetch((url) => (url === STRAVA_TOKEN_URL ? { status: 400 } : { status: 201, body: { id: 2 } })).fetchImpl,
      nowMs: NOW,
    });
    expect(outcome).toEqual({ ok: false, error: "reconnect_required" });
    expect(await store.getConnection(USER_A, "strava")).toMatchObject({
      status: "revoked",
      access_token_encrypted: null,
      refresh_token_encrypted: null,
    });
    expect(await store.getLink(RIDE_A2, "strava")).toMatchObject({
      status: "failed",
      last_error: "reconnect_required",
    });
  });

  it("processes due queued jobs and disconnects by deleting tokens + cancelling jobs", async () => {
    const store = new MemoryStore();
    await seedConnection(store);
    store.seedActivity({ id: RIDE_A, user_id: USER_A });
    const fetchMock = makeFetch(() => ({ status: 201, body: { id: 55 } }));
    await processStravaUpload({
      store,
      userId: USER_A,
      activityId: RIDE_A,
      config: CONFIG,
      fetchImpl: fetchMock.fetchImpl,
      nowMs: NOW,
    });
    // Simulate a queued retry job from another device/attempt.
    await store.createJob({
      user_id: USER_A,
      activity_id: RIDE_A2,
      provider: "strava",
      kind: "upload_activity",
      status: "queued",
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date(NOW).toISOString(),
      last_error: null,
      payload: {},
    });
    store.seedActivity({ id: RIDE_A2, user_id: USER_A });
    const summary = await processDueStravaJobs({
      store,
      config: CONFIG,
      fetchImpl: makeFetch(() => ({ status: 201, body: { id: 66 } })).fetchImpl,
      nowMs: NOW,
    });
    expect(summary).toEqual({ processed: 1, uploaded: 1, pending: 0, failed: 0, errors: 0 });
    expect((await store.getLink(RIDE_A2, "strava"))?.status).toBe("uploaded");

    // Queue another job then disconnect: tokens removed and jobs cancelled.
    await store.createJob({
      user_id: USER_A,
      activity_id: RIDE_B,
      provider: "strava",
      kind: "upload_activity",
      status: "queued",
      attempts: 0,
      max_attempts: 5,
      next_attempt_at: new Date(NOW).toISOString(),
      last_error: null,
      payload: {},
    });
    await disconnectStravaAccount({ store, userId: USER_A });
    expect(await store.getConnection(USER_A, "strava")).toBeNull();
    expect(await store.getJob("strava", RIDE_B, "upload_activity")).toMatchObject({
      status: "cancelled",
      last_error: "disconnected",
    });
  });
});
