// Main-process Strava service tests (Electron-free): config/state transitions,
// connection metadata refresh, OAuth loopback flow, disconnect, upload
// idempotency by activity UUID, retry/backoff, account isolation and cloud
// link reconciliation. Uses a fake cloud client + real loopback listener +
// temp SQLite store; tokens never enter the desktop state/logs.
import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ActivitySummaryInput } from "../../../desktop/electron/activity-contract";
import { openLocalActivityStore, type LocalActivityStore } from "../../../desktop/electron/local-store";
import { resolveStravaConfig } from "../../../desktop/electron/strava-config";
import type { StravaState } from "../../../desktop/electron/strava-contract";
import {
  StravaService,
  type StravaCloudClient,
  type StravaCloudResponse,
} from "../../../desktop/electron/strava-service";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const RIDE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const RIDE_A2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RIDE_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const tempDirs: string[] = [];
const stores: LocalActivityStore[] = [];
const services: StravaService[] = [];

function tempDbPath(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-strava-service-"));
  tempDirs.push(dir);
  return path.join(dir, "caferide.db");
}

function openStore(): LocalActivityStore {
  const store = openLocalActivityStore(tempDbPath());
  stores.push(store);
  return store;
}

async function until(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function summary(id: string, overrides: Partial<ActivitySummaryInput> = {}): ActivitySummaryInput {
  return {
    id,
    startedAt: "2026-12-20T10:00:00.000Z",
    endedAt: "2026-12-20T10:30:00.000Z",
    durationS: 1800,
    distanceM: 12000,
    elevationGainM: 150,
    workoutName: "Sweet Spot",
    ...overrides,
  };
}

function seedRide(
  store: LocalActivityStore,
  id: string,
  userId: string,
  uploadState: "pending" | "synced" = "synced",
): void {
  store.recordActivity(summary(id), { userId, uploadState });
}

function activeConnectionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "conn-1",
    user_id: USER_A,
    provider: "strava",
    provider_user_id: "athlete-1",
    status: "active",
    scopes: ["activity:write", "read"],
    expires_at: "2099-01-01T00:00:00.000Z",
    last_sync_at: null,
    created_at: "2026-12-01T00:00:00.000Z",
    ...overrides,
  };
}

class FakeCloud implements StravaCloudClient {
  connections: StravaCloudResponse = { data: [], error: null };
  links: StravaCloudResponse = { data: [], error: null };
  onInvoke: (
    name: string,
    body: Record<string, unknown>,
  ) => StravaCloudResponse | Promise<StravaCloudResponse> = () => ({
    data: { ok: true },
    error: null,
  });
  calls: Array<{ type: "connections" | "links" | "invoke"; name?: string; body?: Record<string, unknown>; userId?: string }> = [];

  async listConnections(): Promise<StravaCloudResponse> {
    this.calls.push({ type: "connections" });
    return this.connections;
  }

  async listActivityLinks(userId: string): Promise<StravaCloudResponse> {
    this.calls.push({ type: "links", userId });
    return this.links;
  }

  async invokeFunction(name: string, body: Record<string, unknown>): Promise<StravaCloudResponse> {
    this.calls.push({ type: "invoke", name, body });
    return this.onInvoke(name, body);
  }

  invokeCalls(name?: string) {
    return this.calls.filter((call) => call.type === "invoke" && (!name || call.name === name));
  }
}

function makeService(options: {
  clientId?: string | null;
  accountsConfigured?: boolean;
  cloud?: FakeCloud;
  store?: LocalActivityStore;
  openExternal?: (url: string) => Promise<void> | void;
  syncNow?: () => Promise<unknown>;
  maxAttempts?: number;
  backoffBaseMs?: number;
  backoffMaxMs?: number;
  minRetryDelayMs?: number;
  connectTimeoutMs?: number;
} = {}) {
  const store = options.store ?? openStore();
  const cloud = options.cloud ?? new FakeCloud();
  const accountsConfigured = options.accountsConfigured ?? true;
  const env: Record<string, string | undefined> =
    options.clientId === null
      ? {}
      : { CAFERIDE_STRAVA_CLIENT_ID: options.clientId ?? "12345" };
  const config = resolveStravaConfig(env, accountsConfigured);
  const states: StravaState[] = [];
  const logs: string[] = [];
  const service = new StravaService({
    store,
    getClient: () => (accountsConfigured ? cloud : null),
    config,
    accountsConfigured,
    openExternal: options.openExternal,
    syncNow: options.syncNow,
    connectTimeoutMs: options.connectTimeoutMs ?? 500,
    maxAttempts: options.maxAttempts ?? 3,
    backoffBaseMs: options.backoffBaseMs ?? 10,
    backoffMaxMs: options.backoffMaxMs ?? 40,
    minRetryDelayMs: options.minRetryDelayMs ?? 5,
    log: (message) => logs.push(message),
    onChange: (state) => states.push(state),
  });
  services.push(service);
  return { service, cloud, store, states, logs };
}

async function connectService(
  service: StravaService,
  cloud: FakeCloud,
  userId = USER_A,
): Promise<void> {
  service.applyAuthState({ configured: true, status: "signed_in", userId });
  await until(() => {
    const state = service.getState();
    return state.status === "signed_in" && !state.checking;
  });
  void cloud;
}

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

describe("Strava service: configuration, auth scope and connection state", () => {
  it("stays unconfigured/local-only without a client id or account server and never fakes actions", async () => {
    const unconfigured = makeService({ clientId: null });
    unconfigured.service.applyAuthState({
      configured: true,
      status: "signed_in",
      userId: USER_A,
    });
    expect(unconfigured.service.getState()).toMatchObject({
      status: "signed_in",
      configured: false,
      connected: false,
      connection: null,
    });
    const connect = await unconfigured.service.connect();
    expect(connect.ok).toBe(false);
    if (!connect.ok) expect(connect.error.code).toBe("not_configured");
    const upload = await unconfigured.service.upload(RIDE_A);
    expect(upload.ok).toBe(false);
    if (!upload.ok) expect(upload.error.code).toBe("not_configured");
    expect(unconfigured.cloud.calls).toEqual([]);

    const noAccounts = makeService({ accountsConfigured: false });
    expect(noAccounts.service.getState()).toMatchObject({
      status: "unavailable",
      configured: false,
    });
    const result = await noAccounts.service.connect();
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("not_configured");
      expect(result.error.message).toContain("account server");
    }
  });

  it("refreshes connection metadata + own links on sign-in without leaking tokens", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    cloud.links = {
      data: [
        {
          user_id: USER_A,
          activity_id: RIDE_A,
          provider: "strava",
          status: "uploaded",
          external_activity_id: "strava-77",
          uploaded_at: "2026-12-21T09:00:00.000Z",
          last_error: null,
          updated_at: "2026-12-21T09:00:00.000Z",
        },
        {
          user_id: USER_B,
          activity_id: RIDE_B,
          provider: "strava",
          status: "uploaded",
          external_activity_id: "strava-other",
          uploaded_at: "2026-12-21T09:00:00.000Z",
          last_error: null,
          updated_at: "2026-12-21T09:00:00.000Z",
        },
      ],
      error: null,
    };
    const { service, store, logs } = makeService({ cloud });
    seedRide(store, RIDE_A, USER_A);
    service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    expect(service.getState().checking).toBe(true);
    await until(() => !service.getState().checking);
    const state = service.getState();
    expect(state).toMatchObject({
      status: "signed_in",
      configured: true,
      connected: true,
      connection: {
        status: "active",
        scopes: ["activity:write", "read"],
        connectedAt: "2026-12-01T00:00:00.000Z",
        lastSyncAt: null,
      },
    });
    expect(state.uploads).toHaveLength(1);
    expect(state.uploads[0]).toMatchObject({
      activityId: RIDE_A,
      status: "uploaded",
      uploadedAt: "2026-12-21T09:00:00.000Z",
    });
    expect(cloud.invokeCalls()).toEqual([]);
    const serialized = JSON.stringify(service.getState()) + logs.join("\n");
    expect(serialized).not.toMatch(/access_token|refresh_token|client_secret|encrypted/i);

    // Inactive/revoked connections are projected honestly and never connected.
    cloud.connections = {
      data: [activeConnectionRow({ status: "revoked", scopes: [] })],
      error: null,
    };
    await service.refresh();
    expect(service.getState()).toMatchObject({
      connected: false,
      connection: { status: "revoked" },
    });
    const upload = await service.upload(RIDE_A);
    expect(upload.ok).toBe(false);
    if (!upload.ok) expect(upload.error.code).toBe("not_connected");
  });

  it("keeps previous state on failed metadata checks and reports a generic status error", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [], error: { message: "raw secret token detail" } };
    const { service } = makeService({ cloud });
    service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    await until(() => !service.getState().checking);
    expect(service.getState().statusError).toBe("Couldn't check your Strava connection right now.");
    expect(service.getState().connected).toBe(false);
    expect(JSON.stringify(service.getState())).not.toContain("raw secret");
  });

  it("clears account-scoped state and listeners on sign-out/account switch", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    const { service, store } = makeService({ cloud });
    seedRide(store, RIDE_A, USER_A);
    await connectService(service, cloud);
    await until(() => service.getState().connected);
    service.applyAuthState({ configured: true, status: "signed_out", userId: null });
    expect(service.getState()).toMatchObject({
      status: "signed_out",
      connected: false,
      connection: null,
      uploads: [],
    });
    const callsAfterSignOut = cloud.calls.length;
    await service.refresh();
    expect(cloud.calls.length).toBe(callsAfterSignOut);
  });
});

describe("Strava service: OAuth browser + loopback connection flow", () => {
  it("opens the Strava authorize URL, validates state, exchanges via Edge Function and connects", async () => {
    const cloud = new FakeCloud();
    let callbackResponse: Response | null = null;
    const { service, logs } = makeService({
      cloud,
      openExternal: async (url) => {
        const parsed = new URL(url);
        expect(parsed.origin).toBe("https://www.strava.com");
        expect(parsed.searchParams.get("client_id")).toBe("12345");
        expect(parsed.searchParams.get("response_type")).toBe("code");
        expect(parsed.searchParams.get("scope")).toContain("activity:write");
        expect(parsed.searchParams.get("scope")).not.toContain("activity:read");
        const redirectUri = parsed.searchParams.get("redirect_uri")!;
        const state = parsed.searchParams.get("state")!;
        void fetch(`${redirectUri}?code=one-time-code&state=${state}&scope=read%2Cactivity%3Awrite`)
          .then((response) => {
            callbackResponse = response;
          });
      },
    });
    cloud.onInvoke = (name, body) => {
      if (name === "strava-connect") {
        expect(body).toMatchObject({ code: "one-time-code" });
        expect(typeof body.redirectUri).toBe("string");
        return {
          data: {
            ok: true,
            connection: {
              status: "active",
              scopes: ["activity:write", "read"],
              connectedAt: "2026-12-21T10:00:00.000Z",
              lastSyncAt: null,
              expiresAt: "2099-01-01T00:00:00.000Z",
            },
          },
          error: null,
        };
      }
      return { data: { ok: true }, error: null };
    };
    service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    await until(() => !service.getState().checking);

    const result = await service.connect();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.state.pending).toMatchObject({ kind: "connect" });
    await until(() => service.getState().connected && service.getState().pending === null);
    const state = service.getState();
    expect(state.connection).toMatchObject({
      status: "active",
      scopes: ["activity:write", "read"],
      connectedAt: "2026-12-21T10:00:00.000Z",
    });
    await until(() => callbackResponse !== null);
    expect(callbackResponse!.status).toBe(200);
    const page = await callbackResponse!.text();
    expect(page).toContain("Strava connected");
    expect(page).not.toContain("one-time-code");
    expect(cloud.invokeCalls("strava-connect")).toHaveLength(1);
    const serialized = JSON.stringify(service.getState()) + logs.join("\n");
    expect(serialized).not.toContain("one-time-code");
    expect(serialized).not.toMatch(/access_token|refresh_token|client_secret/i);
  });

  it("handles denial, state mismatch, cancel, timeout and browser failures honestly", async () => {
    // Denied by rider.
    const deniedCloud = new FakeCloud();
    const denied = makeService({
      cloud: deniedCloud,
      openExternal: async (url) => {
        const parsed = new URL(url);
        await fetch(
          `${parsed.searchParams.get("redirect_uri")}?error=access_denied&state=${parsed.searchParams.get("state")}`,
        );
      },
    });
    denied.service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    await until(() => !denied.service.getState().checking);
    await denied.service.connect();
    await until(() => denied.service.getState().pending === null && denied.service.getState().flowError !== null);
    expect(denied.service.getState().flowError).toMatchObject({ code: "oauth_cancelled" });
    expect(deniedCloud.invokeCalls()).toEqual([]);

    // State mismatch: rejected before any code exchange.
    const mismatchCloud = new FakeCloud();
    let mismatchStatus = 0;
    let mismatchText = "";
    const mismatch = makeService({
      cloud: mismatchCloud,
      openExternal: async (url) => {
        const parsed = new URL(url);
        const response = await fetch(
          `${parsed.searchParams.get("redirect_uri")}?code=abc&state=wrong-state`,
        );
        mismatchStatus = response.status;
        mismatchText = await response.text();
      },
    });
    mismatch.service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    await until(() => !mismatch.service.getState().checking);
    await mismatch.service.connect();
    await until(() => mismatch.service.getState().pending === null && mismatch.service.getState().flowError !== null);
    expect(mismatchStatus).toBe(400);
    expect(mismatchText).toContain("didn&#39;t match");
    expect(mismatch.service.getState().flowError?.code).toBe("oauth_failed");
    expect(mismatchCloud.invokeCalls()).toEqual([]);

    // Cancel closes the loopback listener.
    let cancelledRedirect = "";
    const cancel = makeService({
      openExternal: async (url) => {
        cancelledRedirect = new URL(url).searchParams.get("redirect_uri")!;
      },
    });
    cancel.service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    await until(() => !cancel.service.getState().checking);
    await cancel.service.connect();
    expect(cancel.service.getState().pending).not.toBeNull();
    await cancel.service.cancelConnect();
    expect(cancel.service.getState().pending).toBeNull();
    await expect(fetch(`${cancelledRedirect}?code=x`)).rejects.toThrow();

    // Timeout sets a recoverable flow error.
    const timeout = makeService({
      openExternal: () => {},
      connectTimeoutMs: 25,
    });
    timeout.service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    await until(() => !timeout.service.getState().checking);
    await timeout.service.connect();
    await until(() => timeout.service.getState().flowError?.code === "oauth_timeout");
    expect(timeout.service.getState().pending).toBeNull();

    // Browser launch failure clears pending and returns a typed error.
    const browserFail = makeService({
      openExternal: () => {
        throw new Error("no browser");
      },
    });
    browserFail.service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    await until(() => !browserFail.service.getState().checking);
    const failed = await browserFail.service.connect();
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.error.code).toBe("oauth_failed");
    expect(browserFail.service.getState().pending).toBeNull();
  });

  it("maps Edge Function failures to generic flow errors without raw server text", async () => {
    const cloud = new FakeCloud();
    cloud.onInvoke = async () => ({
      data: null,
      error: { status: 404, message: "raw internal function path secret" },
    });
    let callbackStatus = 0;
    let page = "";
    const { service } = makeService({
      cloud,
      openExternal: async (url) => {
        const parsed = new URL(url);
        const response = await fetch(
          `${parsed.searchParams.get("redirect_uri")}?code=c&state=${parsed.searchParams.get("state")}`,
        );
        callbackStatus = response.status;
        page = await response.text();
      },
    });
    service.applyAuthState({ configured: true, status: "signed_in", userId: USER_A });
    await until(() => !service.getState().checking);
    await service.connect();
    await until(() => service.getState().flowError !== null && service.getState().pending === null);
    expect(callbackStatus).toBe(400);
    expect(page).toContain("isn&#39;t available");
    expect(page).not.toContain("secret");
    expect(service.getState().flowError).toMatchObject({ code: "service_unavailable" });
  });

  it("disconnect calls the server function, clears the connection and cancels pending uploads", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    let disconnectCalls = 0;
    cloud.onInvoke = (name) => {
      if (name === "strava-disconnect") {
        disconnectCalls += 1;
        return { data: { ok: true }, error: null };
      }
      if (name === "strava-upload") {
        return { data: null, error: { status: 503 } };
      }
      return { data: { ok: true }, error: null };
    };
    const { service, store } = makeService({ cloud, maxAttempts: 5, backoffBaseMs: 60_000 });
    seedRide(store, RIDE_A, USER_A);
    await connectService(service, cloud);
    await until(() => service.getState().connected);
    await service.upload(RIDE_A);
    expect(service.getState().uploads[0]?.status).toBe("pending");

    const result = await service.disconnect();
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.message).toContain("Strava disconnected");
    expect(disconnectCalls).toBe(1);
    expect(cloud.invokeCalls("strava-disconnect")[0]?.body).toEqual({ provider: "strava" });
    expect(service.getState()).toMatchObject({
      connected: false,
      connection: null,
    });
    expect(service.getState().uploads[0]).toMatchObject({
      status: "failed",
      lastError: "disconnected",
    });
    const second = await service.disconnect();
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.error.code).toBe("not_connected");

    // Server error keeps the connection instead of faking a disconnect.
    cloud.connections = { data: [activeConnectionRow()], error: null };
    await service.refresh();
    await until(() => service.getState().connected);
    cloud.onInvoke = (name) => {
      if (name === "strava-disconnect") return { data: null, error: { status: 500 } };
      return { data: { ok: true }, error: null };
    };
    const failed = await service.disconnect();
    expect(failed.ok).toBe(false);
    expect(service.getState().connected).toBe(true);
  });
});

describe("Strava service: uploads, idempotency, retry/backoff and isolation", () => {
  async function connectedService(options: Parameters<typeof makeService>[0] = {}) {
    const ctx = makeService(options);
    if (!options.cloud) {
      ctx.cloud.connections = { data: [activeConnectionRow()], error: null };
    }
    await connectService(ctx.service, ctx.cloud);
    await until(() => ctx.service.getState().connected || !ctx.service.getState().configured);
    return ctx;
  }

  it("uploads an owned ride once by activity UUID and never calls Strava again for the same ride", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    cloud.onInvoke = (name) => {
      if (name === "strava-upload") {
        return {
          data: {
            ok: true,
            status: "uploaded",
            externalActivityId: "strava-123",
            uploadedAt: "2026-12-21T10:05:00.000Z",
          },
          error: null,
        };
      }
      return { data: { ok: true }, error: null };
    };
    const { service, store } = await connectedService({ cloud });
    seedRide(store, RIDE_A, USER_A);
    const first = await service.upload(RIDE_A);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.upload).toMatchObject({
        activityId: RIDE_A,
        status: "uploaded",
        uploadedAt: "2026-12-21T10:05:00.000Z",
      });
    }
    expect(cloud.invokeCalls("strava-upload")).toHaveLength(1);
    expect(cloud.invokeCalls("strava-upload")[0]?.body).toEqual({ activityId: RIDE_A });
    expect(store.getExternalUpload("strava", RIDE_A, USER_A)).toMatchObject({
      status: "uploaded",
      externalActivityId: "strava-123",
    });

    const second = await service.upload(RIDE_A);
    expect(second.ok).toBe(true);
    if (second.ok) {
      expect(second.message).toContain("already uploaded");
      expect(second.upload?.status).toBe("uploaded");
    }
    expect(cloud.invokeCalls("strava-upload")).toHaveLength(1);
  });

  it("rejects foreign/missing rides and requires an active connection", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    const { service, store } = await connectedService({ cloud });
    seedRide(store, RIDE_B, USER_B);
    const foreign = await service.upload(RIDE_B);
    expect(foreign.ok).toBe(false);
    if (!foreign.ok) expect(foreign.error.code).toBe("activity_not_found");
    const missing = await service.upload(RIDE_A);
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error.code).toBe("activity_not_found");
    const invalid = await service.upload("not-a-uuid");
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) expect(invalid.error.code).toBe("invalid_activity");
    expect(cloud.invokeCalls("strava-upload")).toEqual([]);
    expect(store.listExternalUploads("strava", USER_A)).toEqual([]);
  });

  it("syncs the local ride to the cloud first and queues not_synced rides until sync succeeds", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    cloud.onInvoke = (name) => {
      if (name === "strava-upload") {
        return {
          data: {
            ok: true,
            status: "uploaded",
            externalActivityId: "strava-sync",
            uploadedAt: "2026-12-21T10:10:00.000Z",
          },
          error: null,
        };
      }
      return { data: { ok: true }, error: null };
    };
    let syncCalls = 0;
    let syncShouldWork = false;
    const ctx = makeService({
      cloud,
      backoffBaseMs: 60_000,
      syncNow: async () => {
        syncCalls += 1;
        if (syncShouldWork) {
          ctx.store.recordActivity(summary(RIDE_A), { userId: USER_A, uploadState: "synced" });
        }
      },
    });
    await connectService(ctx.service, cloud);
    await until(() => ctx.service.getState().connected);
    seedRide(ctx.store, RIDE_A, USER_A, "pending");

    const first = await ctx.service.upload(RIDE_A);
    expect(syncCalls).toBe(1);
    expect(cloud.invokeCalls("strava-upload")).toEqual([]);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.upload).toMatchObject({ status: "pending", lastError: "not_synced" });
    }

    syncShouldWork = true;
    const retried = await ctx.service.retry(RIDE_A);
    expect(retried.ok).toBe(true);
    if (retried.ok) expect(retried.upload?.status).toBe("uploaded");
    expect(cloud.invokeCalls("strava-upload")).toHaveLength(1);
  });

  it("retries transient failures automatically with backoff and then uploads", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    let attempts = 0;
    cloud.onInvoke = (name) => {
      if (name === "strava-upload") {
        attempts += 1;
        if (attempts === 1) return { data: null, error: { status: 503 } };
        return {
          data: {
            ok: true,
            status: "uploaded",
            externalActivityId: "strava-retry",
            uploadedAt: "2026-12-21T10:15:00.000Z",
          },
          error: null,
        };
      }
      return { data: { ok: true }, error: null };
    };
    const { service, store, logs } = await connectedService({
      cloud,
      backoffBaseMs: 5,
      minRetryDelayMs: 5,
    });
    seedRide(store, RIDE_A, USER_A);
    const first = await service.upload(RIDE_A);
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.upload?.status).toBe("pending");
      expect(first.upload?.lastError).toBe("server_error");
      expect(first.upload?.nextAttemptAt).not.toBeNull();
    }
    await until(() => service.getState().uploads[0]?.status === "uploaded");
    expect(cloud.invokeCalls("strava-upload")).toHaveLength(2);
    expect(service.getState().uploads[0]).toMatchObject({
      status: "uploaded",
      attempts: 2,
      lastError: null,
    });
    expect(logs.join("\n")).not.toMatch(/token|secret/i);
  });

  it("fails after max attempts and lets a manual retry revive and upload", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    let fail = true;
    cloud.onInvoke = (name) => {
      if (name === "strava-upload") {
        if (fail) return { data: null, error: { status: 429 } };
        return {
          data: {
            ok: true,
            status: "uploaded",
            externalActivityId: "strava-manual",
            uploadedAt: "2026-12-21T10:20:00.000Z",
          },
          error: null,
        };
      }
      return { data: { ok: true }, error: null };
    };
    const { service, store } = await connectedService({
      cloud,
      maxAttempts: 2,
      backoffBaseMs: 5,
      minRetryDelayMs: 5,
    });
    seedRide(store, RIDE_A, USER_A);
    const result = await service.upload(RIDE_A);
    expect(result.ok).toBe(true);
    await until(() => service.getState().uploads[0]?.status === "failed");
    expect(service.getState().uploads[0]).toMatchObject({
      status: "failed",
      lastError: "rate_limited",
      attempts: 2,
    });
    // No further automatic retry after failure.
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(cloud.invokeCalls("strava-upload")).toHaveLength(2);

    fail = false;
    const retried = await service.retry(RIDE_A);
    expect(retried.ok).toBe(true);
    if (retried.ok) expect(retried.upload?.status).toBe("uploaded");
    expect(service.getState().uploads[0]).toMatchObject({
      status: "uploaded",
      attempts: 1,
      lastError: null,
    });
  });

  it("marks permanent Strava rejections failed without auto-retrying and supports retry-all", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    let reject = true;
    cloud.onInvoke = (name) => {
      if (name === "strava-upload") {
        if (reject) {
          return { data: { ok: true, status: "failed", errorCode: "rejected" }, error: null };
        }
        return {
          data: {
            ok: true,
            status: "uploaded",
            externalActivityId: "strava-ok",
            uploadedAt: "2026-12-21T10:25:00.000Z",
          },
          error: null,
        };
      }
      return { data: { ok: true }, error: null };
    };
    const { service, store } = await connectedService({ cloud, backoffBaseMs: 5 });
    seedRide(store, RIDE_A, USER_A);
    seedRide(store, RIDE_A2, USER_A);
    await service.upload(RIDE_A);
    await service.upload(RIDE_A2);
    await until(() =>
      service.getState().uploads.every((upload) => upload.status === "failed"),
    );
    expect(service.getState().uploads.map((u) => u.lastError)).toEqual(["rejected", "rejected"]);
    const callsAfterFailure = cloud.invokeCalls("strava-upload").length;
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(cloud.invokeCalls("strava-upload").length).toBe(callsAfterFailure);

    reject = false;
    const retryAll = await service.retry();
    expect(retryAll.ok).toBe(true);
    await until(() =>
      service.getState().uploads.length === 2 &&
      service.getState().uploads.every((upload) => upload.status === "uploaded"),
    );
    expect(cloud.invokeCalls("strava-upload").length).toBe(callsAfterFailure + 2);
  });

  it("marks reconnect_required failures and refreshes connection status", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    cloud.onInvoke = (name) => {
      if (name === "strava-upload") {
        return { data: { ok: true, status: "failed", errorCode: "reconnect_required" }, error: null };
      }
      return { data: { ok: true }, error: null };
    };
    const { service, store } = await connectedService({ cloud });
    seedRide(store, RIDE_A, USER_A);
    cloud.connections = { data: [activeConnectionRow({ status: "revoked" })], error: null };
    await service.upload(RIDE_A);
    await until(() => service.getState().connection?.status === "revoked");
    expect(service.getState().connected).toBe(false);
    expect(service.getState().uploads[0]).toMatchObject({
      status: "failed",
      lastError: "reconnect_required",
    });
  });

  it("marks missing Edge Function/service failures honestly", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    cloud.onInvoke = (name) => {
      if (name === "strava-upload") return { data: null, error: { status: 404 } };
      return { data: { ok: true }, error: null };
    };
    const { service, store } = await connectedService({ cloud, backoffBaseMs: 5 });
    seedRide(store, RIDE_A, USER_A);
    const result = await service.upload(RIDE_A);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.upload?.status).toBe("failed");
    await until(() => service.getState().uploads[0]?.status === "failed");
    expect(service.getState().uploads[0]).toMatchObject({
      status: "failed",
      lastError: "service_unavailable",
    });
  });

  it("discards in-flight results after sign-out/account switch and keeps account scoping", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    let release!: (response: StravaCloudResponse) => void;
    cloud.onInvoke = (name) => {
      if (name === "strava-upload") {
        return new Promise<StravaCloudResponse>((resolve) => {
          release = resolve;
        });
      }
      return { data: { ok: true }, error: null };
    };
    const { service, store } = await connectedService({ cloud });
    seedRide(store, RIDE_A, USER_A);
    const uploadPromise = service.upload(RIDE_A);
    await until(() => cloud.invokeCalls("strava-upload").length === 1);
    service.applyAuthState({ configured: true, status: "signed_out", userId: null });
    release({
      data: {
        ok: true,
        status: "uploaded",
        externalActivityId: "strava-late",
        uploadedAt: "2026-12-21T10:30:00.000Z",
      },
      error: null,
    });
    const result = await uploadPromise;
    expect(result.ok).toBe(false);
    expect(service.getState().status).toBe("signed_out");
    expect(service.getState().uploads).toEqual([]);
    // The old account's local row must not be marked uploaded by a stale result.
    const row = store.getExternalUpload("strava", RIDE_A, USER_A);
    expect(row?.status).toBe("pending");
  });

  it("reconciles cloud links so already-uploaded rides are never uploaded twice", async () => {
    const cloud = new FakeCloud();
    cloud.connections = { data: [activeConnectionRow()], error: null };
    cloud.links = {
      data: [
        {
          user_id: USER_A,
          activity_id: RIDE_A,
          provider: "strava",
          status: "uploaded",
          external_activity_id: "strava-existing",
          uploaded_at: "2026-12-21T09:30:00.000Z",
          last_error: null,
          updated_at: "2026-12-21T09:30:00.000Z",
        },
      ],
      error: null,
    };
    const { service, store } = await connectedService({ cloud });
    seedRide(store, RIDE_A, USER_A);
    await service.refresh();
    const result = await service.upload(RIDE_A);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.message).toContain("already uploaded");
    expect(cloud.invokeCalls("strava-upload")).toEqual([]);
  });
});
