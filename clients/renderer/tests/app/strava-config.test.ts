import { describe, expect, it } from "vitest";
import { resolveStravaConfig, stravaConfigDiagnostic } from "../../../desktop/electron/strava-config";
import {
  cloneStravaState,
  initialStravaState,
  normalizeStravaActivityId,
  stravaError,
  unavailableStravaState,
} from "../../../desktop/electron/strava-contract";

describe("Strava desktop config", () => {
  it("requires cloud accounts and a numeric public client id", () => {
    expect(resolveStravaConfig({}, false)).toMatchObject({
      configured: false,
      clientId: null,
      reason: "accounts_unavailable",
    });
    expect(resolveStravaConfig({ CAFERIDE_STRAVA_CLIENT_ID: "12345" }, false).reason).toBe(
      "accounts_unavailable",
    );
    expect(resolveStravaConfig({}, true).reason).toBe("missing_client_id");
    expect(resolveStravaConfig({ CAFERIDE_STRAVA_CLIENT_ID: "abc" }, true).reason).toBe(
      "invalid_client_id",
    );
    expect(resolveStravaConfig({ CAFERIDE_STRAVA_CLIENT_ID: "12345" }, true)).toMatchObject({
      configured: true,
      clientId: "12345",
      reason: "ok",
    });
  });

  it("accepts a loopback redirect override and ignores invalid/remote overrides", () => {
    const pinned = resolveStravaConfig(
      {
        CAFERIDE_STRAVA_CLIENT_ID: "12345",
        CAFERIDE_STRAVA_REDIRECT_URL: "http://127.0.0.1:43210/strava/cb",
      },
      true,
    );
    expect(pinned.redirect).toEqual({ host: "127.0.0.1", port: 43210, path: "/strava/cb" });
    const remote = resolveStravaConfig(
      {
        CAFERIDE_STRAVA_CLIENT_ID: "12345",
        CAFERIDE_STRAVA_REDIRECT_URL: "https://evil.example/callback",
      },
      true,
    );
    expect(remote.redirect).toEqual({ host: "127.0.0.1", port: 0, path: "/callback" });
  });

  it("diagnostics are generic reason phrases only", () => {
    expect(stravaConfigDiagnostic(resolveStravaConfig({ CAFERIDE_STRAVA_CLIENT_ID: "123" }, true))).toBeNull();
    const diagnostic = stravaConfigDiagnostic(resolveStravaConfig({}, true));
    expect(diagnostic).toContain("not configured");
    expect(diagnostic).not.toContain("CAFERIDE_STRAVA_CLIENT_ID=");
  });
});

describe("Strava contract helpers", () => {
  it("validates activity UUIDs and clones state without sharing arrays", () => {
    const id = "11111111-1111-4111-8111-111111111111";
    expect(normalizeStravaActivityId(` ${id.toUpperCase()} `)).toBe(id);
    expect(normalizeStravaActivityId("not-a-uuid")).toBeNull();
    expect(normalizeStravaActivityId(123)).toBeNull();

    const base = {
      ...initialStravaState("signed_in", true),
      connected: true,
      connection: {
        status: "active" as const,
        scopes: ["activity:write"],
        connectedAt: "2026-12-01T00:00:00.000Z",
        lastSyncAt: null,
        expiresAt: null,
      },
      pending: { kind: "connect" as const, since: 1 },
      flowError: stravaError("network", "offline"),
      uploads: [
        {
          activityId: id,
          provider: "strava" as const,
          status: "pending" as const,
          attempts: 1,
          nextAttemptAt: null,
          lastError: "network",
          uploadedAt: null,
          updatedAt: null,
        },
      ],
    };
    const clone = cloneStravaState(base);
    expect(clone).toEqual(base);
    clone.connection?.scopes.push("read");
    clone.uploads[0]!.attempts = 99;
    expect(base.connection?.scopes).toEqual(["activity:write"]);
    expect(base.uploads[0]!.attempts).toBe(1);
    expect(unavailableStravaState()).toMatchObject({
      status: "unavailable",
      configured: false,
      connected: false,
      uploads: [],
    });
  });
});
