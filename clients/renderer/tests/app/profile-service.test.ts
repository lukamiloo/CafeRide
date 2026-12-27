// Main-process ProfileService tests: typed result objects that never throw
// across IPC, validation/sanitization, viewer account scoping, partial saves
// and the unavailable-store fallback.
import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { ProfileService } from "../../../desktop/electron/profile-service";
import { openLocalActivityStore } from "../../../desktop/electron/local-store";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

const tempDirs: string[] = [];
const services: ProfileService[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "caferide-profile-service-"));
  tempDirs.push(dir);
  return dir;
}

function makeService(dbPath: string): ProfileService {
  const service = new ProfileService(dbPath);
  services.push(service);
  return service;
}

afterEach(() => {
  while (services.length > 0) {
    try {
      services.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

describe("ProfileService local profile over IPC-shaped results", () => {
  it("returns empty guest state, saves rider fields/appearance and scopes accounts", () => {
    const service = makeService(path.join(tempDir(), "profile.db"));
    expect(service.getState()).toEqual({ ok: true, profile: null, signedIn: false });

    const search = service.save({
      displayName: " Ada ",
      units: "imperial",
      weightKg: 70.26,
      ftpW: 240.4,
      visibility: "public",
      leaderboardOptOut: true,
      appearance: {
        version: 1,
        rider: { jersey: "#FF0000", helmet: "#00FF00", shorts: "#0000FF" },
        bike: { frame: "#111111", accent: "#222222", wheels: "#333333" },
        extra: "ignored",
      },
      extra: "ignored",
    });
    expect(search).toMatchObject({
      ok: true,
      profile: {
        scope: "guest",
        userId: null,
        displayName: " Ada ",
        units: "imperial",
        weightKg: 70.3,
        ftpW: 240,
        visibility: "public",
        leaderboardOptOut: true,
        appearance: {
          version: 1,
          rider: { jersey: "#ff0000", helmet: "#00ff00", shorts: "#0000ff" },
          bike: { frame: "#111111", accent: "#222222", wheels: "#333333" },
        },
        uploadState: "local",
      },
    });
    expect(service.getSnapshot()).toMatchObject({ signedIn: false, profile: { displayName: " Ada " } });

    // Signed in as A: guest row is hidden; saves create A's pending row.
    service.setViewer(USER_A);
    expect(service.getState()).toEqual({ ok: true, profile: null, signedIn: true });
    const a = service.save({ displayName: "Rider A", weightKg: 75, ftpW: 210 });
    expect(a).toMatchObject({
      ok: true,
      profile: { userId: USER_A, displayName: "Rider A", uploadState: "pending", origin: "local" },
    });
    if (a.ok) {
      // Partial save merges over the existing row.
      const appearance = service.save({
        appearance: { bike: { frame: "#ABCDEF" } },
      });
      expect(appearance).toMatchObject({
        ok: true,
        profile: { displayName: "Rider A", weightKg: 75, ftpW: 210, appearance: { bike: { frame: "#abcdef" } } },
      });
    }

    // B sees neither A nor guest.
    service.setViewer(USER_B);
    expect(service.getState()).toEqual({ ok: true, profile: null, signedIn: true });
    expect(service.save({ displayName: "Rider B" })).toMatchObject({
      ok: true,
      profile: { userId: USER_B, displayName: "Rider B" },
    });

    // Guest again sees the original guest row, not A/B.
    service.setViewer(null);
    expect(service.getState()).toMatchObject({
      ok: true,
      signedIn: false,
      profile: { userId: null, displayName: " Ada " },
    });
  });

  it("returns typed errors instead of throwing for invalid payloads", () => {
    const service = makeService(path.join(tempDir(), "profile.db"));
    const invalid: unknown[] = [
      null,
      "profile",
      [],
      { displayName: 42 },
      { displayName: "x".repeat(61) },
      { handle: "x" },
      { handle: "@@@" },
      { weightKg: 10 },
      { ftpW: 900 },
      { units: "stones" },
      { visibility: "public-all" },
      { leaderboardOptOut: "yes" },
      { appearance: { rider: { jersey: "#12" } } },
      { appearance: "colors" },
    ];
    for (const payload of invalid) {
      const result = service.save(payload);
      expect(result.ok, JSON.stringify(payload)).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("invalid_input");
    }
    expect(service.save({ handle: "@Rider_A" })).toMatchObject({
      ok: true,
      profile: { handle: "rider_a" },
    });
  });

  it("degrades safely when the database path cannot be opened", () => {
    const dir = tempDir();
    const bogus = path.join(dir, "not-a-db");
    writeFileSync(bogus, "this is not sqlite");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const service = makeService(bogus);
    expect(service.getState()).toMatchObject({
      ok: false,
      error: { code: "unavailable", message: "Rider profile storage is unavailable." },
    });
    expect(service.getSnapshot()).toEqual({ profile: null, signedIn: false });
    expect(service.save({ displayName: "Ada" })).toMatchObject({
      ok: false,
      error: { code: "unavailable" },
    });
    expect(errorSpy).toHaveBeenCalled();
  });

  it("persists across service reopen and exposes claimed guest rows after sync claim", () => {
    const dbPath = path.join(tempDir(), "reopen.db");
    const first = makeService(dbPath);
    first.save(
      { displayName: "Guest Racer", appearance: { rider: { jersey: "#112233" } } },
    );
    // Simulate SyncService claiming the guest row.
    const store = openLocalActivityStore(dbPath);
    try {
      expect(store.claimGuestProfileForUser(USER_A, "2026-12-27T00:00:00.000Z")).not.toBeNull();
    } finally {
      store.close();
    }
    const reopened = makeService(dbPath);
    reopened.setViewer(USER_A);
    expect(reopened.getState()).toMatchObject({
      ok: true,
      signedIn: true,
      profile: {
        userId: USER_A,
        displayName: "Guest Racer",
        appearance: { rider: { jersey: "#112233" } },
        claimedAt: "2026-12-27T00:00:00.000Z",
      },
    });
  });
});
