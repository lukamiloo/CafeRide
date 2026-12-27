// @vitest-environment jsdom
// Bike Locker → Rider profile controls (jsdom): handle row from auth state,
// visibility/leaderboard opt-out edits saved through preferences, profile sync
// strip copy and no sign-in controls.
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AuthActionResult,
  AuthState,
  CaferideAuthBridge,
} from "../../../desktop/electron/auth-contract";
import type { CaferideSyncBridge, SyncStatus } from "../../../desktop/electron/sync-contract";
import { RiderView } from "../../src/screens/bike-locker/rider-view";
import { DEFAULT_PREFERENCES, loadPreferences, savePreferences } from "../../src/app/preferences";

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
  const ok = async (): Promise<AuthActionResult> => ({ ok: true, state });
  const bridge: CaferideAuthBridge = {
    getState: vi.fn(async () => state),
    onChange: vi.fn(() => () => {}),
    signUp: vi.fn(ok),
    signInWithPassword: vi.fn(ok),
    signInWithMagicLink: vi.fn(ok),
    signInWithGoogle: vi.fn(ok),
    signOut: vi.fn(ok),
    cancelPending: vi.fn(async () => state),
  };
  return { bridge, setState: (next: AuthState) => (state = next) };
}

function makeSyncBridge(initial: SyncStatus) {
  const bridge: CaferideSyncBridge = {
    getStatus: vi.fn(async () => initial),
    syncNow: vi.fn(async () => initial),
    onChange: vi.fn(() => () => {}),
  };
  return bridge;
}

describe("RiderView profile controls", () => {
  it("shows the read-only handle when signed in and saves visibility/leaderboard edits", () => {
    const auth = makeAuthBridge(signedInAuth());
    (window as { caferide?: unknown }).caferide = {
      auth: auth.bridge,
      sync: makeSyncBridge(syncStatus()),
      syncHudPreferences: vi.fn(),
    };
    const view = new RiderView();
    document.body.appendChild(view.el);
    const handleRow = view.el.querySelector<HTMLElement>("[data-rider-handle-row]")!;
    const handle = view.el.querySelector<HTMLElement>("[data-rider-handle]")!;
    expect(handleRow.hidden).toBe(true);
    view.setAuthState(signedInAuth());
    expect(handleRow.hidden).toBe(false);
    expect(handle.textContent).toBe("@rider_a");
    expect(view.el.querySelector("[data-rider-note]")?.textContent).toContain("sync with your account");

    const privateBtn = view.el.querySelector<HTMLButtonElement>(
      '[data-rider-visibility="private"]',
    )!;
    privateBtn.click();
    const leaderboard = view.el.querySelector<HTMLInputElement>("#locker-rider-leaderboard")!;
    expect(leaderboard.checked).toBe(true);
    leaderboard.checked = false;
    leaderboard.dispatchEvent(new Event("change", { bubbles: true }));
    expect(view.el.querySelector("[data-rider-status]")?.textContent).toBe("Unsaved changes");

    const form = view.el.querySelector("form")!;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    expect(loadPreferences()).toMatchObject({
      visibility: "private",
      leaderboardOptOut: true,
    });
    expect(view.el.querySelector("[data-rider-status]")?.textContent).toBe("Saved to this device");
    view.dispose();
  });

  it("hides the handle row when signed out and updates the note from auth state", () => {
    const auth = makeAuthBridge(signedOutAuth());
    (window as { caferide?: unknown }).caferide = {
      auth: auth.bridge,
      sync: makeSyncBridge(syncStatus({ signedIn: false, state: "idle" })),
      syncHudPreferences: vi.fn(),
    };
    savePreferences({ ...DEFAULT_PREFERENCES, riderName: "Guest Rider" });
    const view = new RiderView();
    document.body.appendChild(view.el);
    view.setAuthState(signedOutAuth());
    expect(view.el.querySelector<HTMLElement>("[data-rider-handle-row]")!.hidden).toBe(true);
    expect(view.el.querySelector("[data-rider-note]")?.textContent).toContain("Signed out");
    view.dispose();
  });

  it("shows the profile sync strip with signed-in Sync now", async () => {
    const auth = makeAuthBridge(signedInAuth());
    const sync = makeSyncBridge(syncStatus());
    (window as { caferide?: unknown }).caferide = {
      auth: auth.bridge,
      sync,
      syncHudPreferences: vi.fn(),
    };
    const view = new RiderView();
    document.body.appendChild(view.el);
    await until(() =>
      /^Synced · /.test(view.el.querySelector("[data-profile-sync-text]")?.textContent ?? ""),
    );
    const button = view.el.querySelector<HTMLButtonElement>('[data-profile-action="sync"]')!;
    expect(button.hidden).toBe(false);
    expect(button.textContent).toBe("Sync now");
    view.dispose();
  });
});
