// @vitest-environment jsdom
// Renderer profile-client glue: preferences <-> main profile bridge mirroring,
// guest seeding, sign-in/cloud hydration, account switch, no echo loops and
// disposal. Uses localStorage/jsdom with a mocked bridge.
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CaferideProfileBridge,
  LocalProfile,
  ProfileGetResult,
  ProfileSaveInput,
  ProfileSaveResult,
  ProfileSnapshot,
} from "../../../desktop/electron/profile-contract";
import { DEFAULT_APPEARANCE } from "../../../desktop/electron/appearance-contract";
import {
  loadPreferences,
  updatePreferences,
  savePreferences,
  DEFAULT_PREFERENCES,
} from "../../src/app/preferences";
import { startProfileSync } from "../../src/app/profile-client";

const USER_A = "11111111-1111-4111-8111-111111111111";

afterEach(() => {
  window.localStorage.clear();
  delete (window as { caferide?: unknown }).caferide;
  vi.restoreAllMocks();
});

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function localProfile(overrides: Partial<LocalProfile> = {}): LocalProfile {
  return {
    scope: "guest",
    userId: null,
    handle: null,
    displayName: "Cloud Rider",
    avatarKey: null,
    weightKg: 68.5,
    ftpW: 255,
    units: "imperial",
    visibility: "private",
    leaderboardOptOut: true,
    appearance: {
      version: 1,
      rider: { jersey: "#112233", helmet: "#445566", shorts: "#778899" },
      bike: { frame: "#aabbcc", accent: "#ddeeff", wheels: "#123456" },
    },
    origin: "cloud",
    uploadState: "synced",
    cloudUpdatedAt: "2026-12-05T09:00:00.000Z",
    syncedAt: "2026-12-05T09:00:00.000Z",
    claimedAt: null,
    createdAt: "2026-12-01T09:00:00.000Z",
    updatedAt: "2026-12-05T09:00:00.000Z",
    ...overrides,
  };
}

function makeBridge(initial: ProfileGetResult) {
  let snapshot: ProfileSnapshot | null = initial.ok
    ? { profile: initial.profile, signedIn: initial.signedIn }
    : null;
  const listeners = new Set<(snapshot: ProfileSnapshot) => void>();
  const getState = vi.fn(async () => initial);
  const save = vi.fn(async (input: ProfileSaveInput): Promise<ProfileSaveResult> => {
    const existing = snapshot?.profile;
    const merged = localProfile({
      ...existing,
      ...(input.displayName !== undefined ? { displayName: input.displayName } : {}),
      ...(input.handle !== undefined ? { handle: input.handle } : {}),
      ...(input.weightKg !== undefined ? { weightKg: input.weightKg } : {}),
      ...(input.ftpW !== undefined ? { ftpW: input.ftpW } : {}),
      ...(input.units !== undefined ? { units: input.units } : {}),
      ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
      ...(input.leaderboardOptOut !== undefined
        ? { leaderboardOptOut: input.leaderboardOptOut }
        : {}),
      ...(input.appearance !== undefined
        ? { appearance: input.appearance as LocalProfile["appearance"] }
        : {}),
      scope: existing?.scope ?? "guest",
      userId: existing?.userId ?? null,
      uploadState: existing?.userId ? "pending" : "local",
    });
    snapshot = { profile: merged, signedIn: merged.userId !== null };
    return { ok: true, profile: merged };
  });
  const onChange = vi.fn((callback: (snapshot: ProfileSnapshot) => void) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  });
  const bridge: CaferideProfileBridge = { getState, save, onChange };
  return {
    bridge,
    getState,
    save,
    onChange,
    emit(next: ProfileSnapshot) {
      snapshot = next;
      for (const callback of [...listeners]) callback(next);
    },
    listenerCount: () => listeners.size,
  };
}

describe("renderer profile client", () => {
  it("is a no-op without a profile bridge (plain browser dev)", () => {
    const handle = startProfileSync(null);
    expect(updatePreferences({ riderName: "Local Only" }).riderName).toBe("Local Only");
    handle.dispose();
  });

  it("hydrates preferences from the main profile snapshot on startup", async () => {
    const h = makeBridge({ ok: true, profile: localProfile(), signedIn: false });
    const handle = startProfileSync(h.bridge);
    await flush();
    const prefs = loadPreferences();
    expect(prefs).toMatchObject({
      riderName: "Cloud Rider",
      units: "imperial",
      weightKg: 68.5,
      ftpW: 255,
      visibility: "private",
      leaderboardOptOut: true,
      appearance: localProfile().appearance,
      hudCadeCam: true,
    });
    // Hydration must not echo a save back to main.
    expect(h.save).not.toHaveBeenCalled();
    expect(h.listenerCount()).toBe(1);
    handle.dispose();
    expect(h.listenerCount()).toBe(0);
  });

  it("seeds a fresh guest row from existing preferences once", async () => {
    window.localStorage.setItem(
      "caferide.preferences.v1",
      JSON.stringify({
        ...DEFAULT_PREFERENCES,
        riderName: "Existing Local",
        weightKg: 82,
        appearance: { rider: { jersey: "#abcdef" } },
      }),
    );
    const h = makeBridge({ ok: true, profile: null, signedIn: false });
    const handle = startProfileSync(h.bridge);
    await flush();
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.save.mock.calls[0]?.[0]).toMatchObject({
      displayName: "Existing Local",
      weightKg: 82,
      units: "metric",
      visibility: "friends",
      leaderboardOptOut: false,
      appearance: { rider: { jersey: "#abcdef" } },
    });
    handle.dispose();
  });

  it("does not seed a guest row while signed in with a not-yet-downloaded profile", async () => {
    savePreferences({ ...DEFAULT_PREFERENCES, riderName: "Local" });
    const h = makeBridge({ ok: true, profile: null, signedIn: true });
    const handle = startProfileSync(h.bridge);
    await flush();
    expect(h.save).not.toHaveBeenCalled();
    // A later cloud profile broadcast hydrates preferences.
    h.emit({ profile: localProfile({ scope: USER_A, userId: USER_A, displayName: "Account A" }), signedIn: true });
    await flush();
    expect(loadPreferences().riderName).toBe("Account A");
    expect(loadPreferences().units).toBe("imperial");
    expect(h.save).not.toHaveBeenCalled();
    handle.dispose();
  });

  it("pushes local preference edits (including appearance/visibility) to main profile save", async () => {
    const h = makeBridge({ ok: true, profile: null, signedIn: false });
    const handle = startProfileSync(h.bridge);
    await flush();
    h.save.mockClear();
    savePreferences({
      ...loadPreferences(),
      riderName: "Ada",
      units: "imperial",
      weightKg: 70.5,
      ftpW: 260,
      visibility: "public",
      leaderboardOptOut: true,
      appearance: {
        ...DEFAULT_APPEARANCE,
        rider: { ...DEFAULT_APPEARANCE.rider, jersey: "#ff0000" },
      },
    });
    expect(h.save).toHaveBeenCalledTimes(1);
    expect(h.save.mock.calls[0]?.[0]).toMatchObject({
      displayName: "Ada",
      units: "imperial",
      weightKg: 70.5,
      ftpW: 260,
      visibility: "public",
      leaderboardOptOut: true,
      appearance: { rider: { jersey: "#ff0000" } },
    });
    handle.dispose();
    h.save.mockClear();
    updatePreferences({ riderName: "After dispose" });
    expect(h.save).not.toHaveBeenCalled();
  });

  it("hydrates live on remote profile broadcasts, handles account switches and truncates long names", async () => {
    const h = makeBridge({ ok: true, profile: null, signedIn: false });
    const handle = startProfileSync(h.bridge);
    await flush();
    h.save.mockClear();

    h.emit({
      profile: localProfile({ displayName: "x".repeat(60), scope: USER_A, userId: USER_A }),
      signedIn: true,
    });
    await flush();
    expect(loadPreferences().riderName).toHaveLength(32);
    expect(h.save).not.toHaveBeenCalled();

    // Sign-out snapshot with a guest row restores guest prefs.
    h.emit({
      profile: localProfile({ displayName: "Guest Pal", units: "metric", weightKg: 75 }),
      signedIn: false,
    });
    await flush();
    expect(loadPreferences()).toMatchObject({
      riderName: "Guest Pal",
      units: "metric",
      weightKg: 75,
    });
    expect(h.save).not.toHaveBeenCalled();
    handle.dispose();
  });
});
