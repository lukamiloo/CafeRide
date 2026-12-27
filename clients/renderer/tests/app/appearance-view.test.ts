// @vitest-environment jsdom
// Browser-level tests (jsdom, mocked preload bridges) for Bike Locker →
// Appearance: swatches/hex inputs, live preview hook, inline validation, save
// via preferences, reset/discard, external/cloud hydration, sync strip states
// and Sync now. No real Electron or network.
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AuthActionResult,
  AuthState,
  CaferideAuthBridge,
} from "../../../desktop/electron/auth-contract";
import type { CaferideSyncBridge, SyncStatus } from "../../../desktop/electron/sync-contract";
import { DEFAULT_APPEARANCE } from "../../../desktop/electron/appearance-contract";
import { AppearanceView } from "../../src/screens/bike-locker/appearance-view";
import {
  DEFAULT_PREFERENCES,
  loadPreferences,
  savePreferences,
  updatePreferences,
} from "../../src/app/preferences";

afterEach(() => {
  document.body.innerHTML = "";
  delete (window as { caferide?: unknown }).caferide;
  window.localStorage.clear();
  vi.restoreAllMocks();
});

async function until(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function signedOutAuth(): AuthState {
  return {
    status: "signed_out",
    configured: true,
    providers: { password: true, magicLink: true, google: false },
    user: null,
    profile: null,
    profileError: null,
    pending: null,
    flowError: null,
  };
}

function signedInAuth(): AuthState {
  return {
    ...signedOutAuth(),
    status: "signed_in",
    user: {
      id: "11111111-1111-4111-8111-111111111111",
      email: "a@example.test",
      displayName: "Rider A",
      handle: "rider_a",
      avatarKey: null,
    },
    profile: {
      id: "11111111-1111-4111-8111-111111111111",
      handle: "rider_a",
      displayName: "Rider A",
      avatarKey: null,
      units: "metric",
      visibility: "friends",
    },
  };
}

function syncStatus(overrides: Partial<SyncStatus> = {}): SyncStatus {
  return {
    configured: true,
    signedIn: true,
    state: "synced",
    pendingCount: 0,
    failedCount: 0,
    pendingGearCount: 0,
    failedGearCount: 0,
    pendingProfileCount: 0,
    failedProfileCount: 0,
    lastSyncedAt: new Date().toISOString(),
    lastRunAt: new Date().toISOString(),
    lastError: null,
    ...overrides,
  };
}

function makeAuthBridge(initial: AuthState) {
  let state = initial;
  const listeners = new Set<(state: AuthState) => void>();
  const ok = async (): Promise<AuthActionResult> => ({ ok: true, state });
  const bridge: CaferideAuthBridge = {
    getState: vi.fn(async () => state),
    onChange: (callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
    signUp: vi.fn(ok),
    signInWithPassword: vi.fn(ok),
    signInWithMagicLink: vi.fn(ok),
    signInWithGoogle: vi.fn(ok),
    signOut: vi.fn(ok),
    cancelPending: vi.fn(async () => state),
  };
  return {
    bridge,
    emit(next: AuthState) {
      state = next;
      for (const callback of [...listeners]) callback(next);
    },
    listenerCount: () => listeners.size,
  };
}

function makeSyncBridge(initial: SyncStatus) {
  let state = initial;
  const listeners = new Set<(status: SyncStatus) => void>();
  const getStatus = vi.fn(async () => state);
  const syncNow = vi.fn(async () => state);
  const bridge: CaferideSyncBridge = {
    getStatus,
    syncNow,
    onChange: (callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
  return {
    bridge,
    getStatus,
    syncNow,
    emit(next: SyncStatus) {
      state = next;
      for (const callback of [...listeners]) callback(next);
    },
    listenerCount: () => listeners.size,
  };
}

function mount(options: {
  auth?: CaferideAuthBridge;
  sync?: CaferideSyncBridge;
} = {}) {
  const syncHudPreferences = vi.fn();
  (window as { caferide?: unknown }).caferide = {
    ...(options.auth ? { auth: options.auth } : {}),
    ...(options.sync ? { sync: options.sync } : {}),
    syncHudPreferences,
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const view = new AppearanceView();
  document.body.appendChild(view.el);
  const q = <T extends HTMLElement>(sel: string): T => view.el.querySelector(sel) as T;
  return { view, q, syncHudPreferences };
}

describe("AppearanceView rendering and editing", () => {
  it("renders labelled hex inputs and palette swatches from saved preferences", () => {
    savePreferences({
      ...DEFAULT_PREFERENCES,
      appearance: {
        ...DEFAULT_APPEARANCE,
        rider: { ...DEFAULT_APPEARANCE.rider, jersey: "#fb7185" },
      },
    });
    const { view, q } = mount();
    expect(q<HTMLInputElement>("#locker-appearance-jersey").value).toBe("#fb7185");
    expect(q<HTMLInputElement>("#locker-appearance-frame").value).toBe("#60a5fa");
    expect(view.el.textContent).toContain("Rider & bike colours");
    expect(view.el.textContent).toContain("Live preview");
    for (const slot of ["jersey", "helmet", "shorts", "frame", "accent", "wheels"]) {
      expect(view.el.querySelector(`label[for="locker-appearance-${slot}"]`)).not.toBeNull();
      expect(view.el.querySelector(`[data-appearance-slot="${slot}"]`)).not.toBeNull();
    }
    expect(
      q<HTMLButtonElement>('[data-appearance-slot="jersey"][data-appearance-color="#fb7185"]').getAttribute(
        "aria-pressed",
      ),
    ).toBe("true");
    view.dispose();
  });

  it("edits by hex and swatch, shows dirty state, validates inline, and saves to preferences", () => {
    const { view, q, syncHudPreferences } = mount();
    const jersey = q<HTMLInputElement>("#locker-appearance-jersey");
    const save = q<HTMLButtonElement>('[data-appearance-action="save"]');
    const discard = q<HTMLButtonElement>('[data-appearance-action="discard"]');
    expect(save.disabled).toBe(true);
    expect(discard.disabled).toBe(true);

    jersey.value = "#ff0000";
    jersey.dispatchEvent(new Event("input", { bubbles: true }));
    expect(q("[data-appearance-status]").textContent).toBe("Unsaved changes");
    expect(save.disabled).toBe(false);
    expect(discard.disabled).toBe(false);

    // Invalid hex shows inline alert after blur and blocks save.
    jersey.value = "red";
    jersey.dispatchEvent(new Event("input", { bubbles: true }));
    jersey.dispatchEvent(new Event("blur", { bubbles: true }));
    const error = q("#locker-appearance-jersey-error");
    expect(error.hidden).toBe(false);
    expect(error.textContent).toBe("Use a hex color like #4fd1c5.");
    expect(jersey.getAttribute("aria-invalid")).toBe("true");
    save.click();
    expect(loadPreferences().appearance.rider.jersey).toBe(DEFAULT_APPEARANCE.rider.jersey);
    expect(document.activeElement).toBe(jersey);

    // Swatch click fixes it and save updates preferences + HUD JSON payload.
    q<HTMLButtonElement>('[data-appearance-slot="jersey"][data-appearance-color="#4fd1c5"]').click();
    expect(jersey.value).toBe("#4fd1c5");
    expect(error.hidden).toBe(true);
    q<HTMLButtonElement>('[data-appearance-slot="frame"][data-appearance-color="#f97316"]').click();
    save.click();
    const saved = loadPreferences();
    expect(saved.appearance.rider.jersey).toBe("#4fd1c5");
    expect(saved.appearance.bike.frame).toBe("#f97316");
    expect(saved.hudSize).toBe("standard");
    expect(q("[data-appearance-status]").textContent).toBe("Saved to this device");
    expect(save.disabled).toBe(true);
    expect(syncHudPreferences).toHaveBeenLastCalledWith(JSON.stringify(saved));
    view.dispose();
  });

  it("discards drafts, resets to defaults as a draft, and syncs external changes only when clean", () => {
    savePreferences({
      ...DEFAULT_PREFERENCES,
      appearance: {
        ...DEFAULT_APPEARANCE,
        bike: { ...DEFAULT_APPEARANCE.bike, frame: "#112233" },
      },
    });
    const { view, q } = mount();
    const frame = q<HTMLInputElement>("#locker-appearance-frame");
    frame.value = "#ff0000";
    frame.dispatchEvent(new Event("input", { bubbles: true }));
    q<HTMLButtonElement>('[data-appearance-action="discard"]').click();
    expect(frame.value).toBe("#112233");
    expect(q("[data-appearance-status]").textContent).toBe("");

    // Reset sets defaults as an unsaved draft; Save persists it.
    q<HTMLButtonElement>('[data-appearance-action="reset"]').click();
    expect(frame.value).toBe("#60a5fa");
    expect(q("[data-appearance-status]").textContent).toBe("Unsaved changes");
    expect(loadPreferences().appearance.bike.frame).toBe("#112233");

    // External update while dirty is preserved in the draft.
    updatePreferences({
      appearance: {
        ...DEFAULT_APPEARANCE,
        bike: { ...DEFAULT_APPEARANCE.bike, frame: "#abcdef" },
      },
    });
    expect(frame.value).toBe("#60a5fa");
    q<HTMLButtonElement>('[data-appearance-action="save"]').click();
    expect(loadPreferences().appearance).toEqual(DEFAULT_APPEARANCE);

    // External update while clean hydrates the form.
    const cloudAppearance = {
      ...DEFAULT_APPEARANCE,
      rider: { ...DEFAULT_APPEARANCE.rider, helmet: "#ff00ff" },
    };
    updatePreferences({ appearance: cloudAppearance });
    expect(q<HTMLInputElement>("#locker-appearance-helmet").value).toBe("#ff00ff");
    view.dispose();
  });
});

describe("AppearanceView profile sync strip", () => {
  it("shows honest local copy signed out with no action", async () => {
    const auth = makeAuthBridge(signedOutAuth());
    const sync = makeSyncBridge(syncStatus({ signedIn: false, state: "idle" }));
    const { view, q } = mount({ auth: auth.bridge, sync: sync.bridge });
    await until(() =>
      q("[data-profile-sync-text]").textContent?.includes("sync when signed in") ?? false,
    );
    expect(q<HTMLButtonElement>('[data-profile-action="sync"]').hidden).toBe(true);
    view.dispose();
    expect(auth.listenerCount()).toBe(0);
    expect(sync.listenerCount()).toBe(0);
  });

  it("mirrors signed-in profile sync status and runs Sync now with busy/error states", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const sync = makeSyncBridge(syncStatus());
    const { view, q } = mount({ auth: auth.bridge, sync: sync.bridge });
    const text = q<HTMLElement>("[data-profile-sync-text]");
    const button = q<HTMLButtonElement>('[data-profile-action="sync"]');
    await until(() => /^Synced · /.test(text.textContent ?? ""));
    expect(button.hidden).toBe(false);
    expect(button.textContent).toBe("Sync now");

    sync.emit(syncStatus({ state: "idle", pendingProfileCount: 1, lastSyncedAt: null, lastRunAt: null }));
    await until(() => text.textContent === "Profile waiting to sync");

    sync.emit(
      syncStatus({
        state: "offline",
        pendingProfileCount: 1,
        lastError: "Can't reach the cloud right now. We'll retry automatically.",
      }),
    );
    await until(() => text.textContent === "Offline · Profile waiting to sync");

    sync.emit(
      syncStatus({
        state: "error",
        failedProfileCount: 1,
        lastError: "Couldn't sync your rider profile.",
      }),
    );
    await until(() => text.textContent === "Rider profile couldn't sync");
    expect(button.textContent).toBe("Retry sync");

    let resolveSync!: (status: SyncStatus) => void;
    sync.syncNow.mockImplementationOnce(
      () => new Promise<SyncStatus>((resolve) => (resolveSync = resolve)),
    );
    button.click();
    await until(() => button.textContent === "Syncing…");
    expect(button.disabled).toBe(true);
    expect(button.getAttribute("aria-busy")).toBe("true");
    resolveSync(syncStatus({ state: "synced", lastSyncedAt: new Date().toISOString() }));
    await until(() => /^Synced · /.test(text.textContent ?? "") && !button.disabled);

    sync.syncNow.mockRejectedValueOnce(new Error("bridge failed"));
    button.click();
    await until(() => text.textContent === "Couldn't sync right now. Try again.");
    expect(button.textContent).toBe("Retry sync");
    view.dispose();
  });
});
