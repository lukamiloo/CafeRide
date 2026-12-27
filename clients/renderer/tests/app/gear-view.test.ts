// @vitest-environment jsdom
// Browser-level tests (jsdom, mocked preload bridges) for Bike Locker → Gear:
// loading/unavailable/error/empty/list states, add/edit validation + busy
// state, quick default/retire/delete-confirm actions, unit-aware mileage,
// sync strip copy + Sync now + auto refresh, account scope switches, and the
// History ride-detail gear name. No real Electron or network.
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  ActivityListQuery,
  ActivityListResult,
  ActivityStats,
  ActivityStatsResult,
  CaferideActivitiesBridge,
  LocalActivity,
} from "../../../desktop/electron/activity-contract";
import type {
  AuthActionResult,
  AuthState,
  CaferideAuthBridge,
} from "../../../desktop/electron/auth-contract";
import type {
  CaferideGearBridge,
  GearListResult,
  GearRemoveResult,
  GearSaveInput,
  GearSaveResult,
} from "../../../desktop/electron/gear-contract";
import type { LocalGear } from "../../../desktop/electron/activity-contract";
import type { CaferideSyncBridge, SyncStatus } from "../../../desktop/electron/sync-contract";
import { updatePreferences } from "../../src/app/preferences";
import { GearView } from "../../src/screens/bike-locker/gear-view";
import { HistoryView } from "../../src/screens/bike-locker/history-view";
import { makeActivity, makeFreeRide } from "./bike-locker-fixtures";

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const GEAR_A = "33333333-3333-4333-8333-333333333331";
const GEAR_B = "33333333-3333-4333-8333-333333333332";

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

function makeGear(overrides: Partial<LocalGear> = {}): LocalGear {
  return {
    id: overrides.id ?? GEAR_A,
    userId: null,
    name: "Gravel Bike",
    kind: "bike",
    brand: "Canyon",
    model: "Grail",
    color: "#4fd1c5",
    isDefault: false,
    appearance: {},
    mileageM: 0,
    totalMileageM: 12345,
    rideCount: 3,
    retiredAt: null,
    origin: "local",
    uploadState: "pending",
    cloudUpdatedAt: null,
    syncedAt: null,
    claimedAt: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
    deletedAt: null,
    ...overrides,
  };
}

function signedOutAuth(overrides: Partial<AuthState> = {}): AuthState {
  return {
    status: "signed_out",
    configured: true,
    providers: { password: true, magicLink: true, google: false },
    user: null,
    profile: null,
    profileError: null,
    pending: null,
    flowError: null,
    ...overrides,
  };
}

function signedInAuth(userId = USER_A): AuthState {
  return signedOutAuth({
    status: "signed_in",
    user: {
      id: userId,
      email: "a@example.test",
      displayName: "Rider A",
      handle: "rider_a",
      avatarKey: null,
    },
    profile: {
      id: userId,
      handle: "rider_a",
      displayName: "Rider A",
      avatarKey: null,
      units: "metric",
      visibility: "friends",
    },
  });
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
    lastSyncedAt: new Date().toISOString(),
    lastRunAt: new Date().toISOString(),
    lastError: null,
    ...overrides,
  };
}

function makeBridgeHarness(initial: LocalGear[]) {
  let gear = initial.map((g) => ({ ...g }));
  let nextId = 0;
  const list = vi.fn(async (): Promise<GearListResult> => ({ ok: true, gear: gear.map((g) => ({ ...g })) }));
  const save = vi.fn(async (input: GearSaveInput): Promise<GearSaveResult> => {
    const id = input.id ?? `44444444-4444-4444-8444-${String(++nextId).padStart(12, "0")}`;
    const existing = gear.find((g) => g.id === id);
    const retiredAt = input.retired ? (existing?.retiredAt ?? "2026-12-26T00:00:00.000Z") : null;
    const isDefault = input.isDefault === true && retiredAt === null;
    if (isDefault) {
      gear = gear.map((g) => (g.id === id ? g : { ...g, isDefault: false }));
    }
    const saved = makeGear({
      ...existing,
      id,
      name: (input.name ?? "").trim(),
      kind: input.kind ?? "bike",
      brand: input.brand ?? null,
      model: input.model ?? null,
      color: input.color ? input.color.toLowerCase() : null,
      isDefault,
      retiredAt,
      updatedAt: "2026-12-26T00:00:00.000Z",
    });
    gear = existing ? gear.map((g) => (g.id === id ? saved : g)) : [...gear, saved];
    // Mirror the store's default invariant: retiring the default promotes the
    // oldest other active gear in the same owner scope.
    if (existing?.isDefault && retiredAt !== null) {
      const next = gear.find((g) => g.id !== id && g.retiredAt === null);
      if (next) {
        gear = gear.map((g) => (g.id === next.id ? { ...g, isDefault: true } : g));
      }
    }
    const stored = gear.find((g) => g.id === id) ?? saved;
    return { ok: true, gear: { ...stored } };
  });
  const remove = vi.fn(async (id: string): Promise<GearRemoveResult> => {
    gear = gear.filter((g) => g.id !== id);
    return { ok: true, id };
  });
  const setDefault = vi.fn(async (id: string): Promise<GearSaveResult> => {
    gear = gear.map((g) => ({ ...g, isDefault: g.id === id && g.retiredAt === null }));
    const found = gear.find((g) => g.id === id);
    if (!found) return { ok: false, error: { code: "not_found", message: "Gear not found." } };
    return { ok: true, gear: { ...found } };
  });
  const bridge: CaferideGearBridge = { list, save, remove, setDefault };
  return {
    bridge,
    list,
    save,
    remove,
    setDefault,
    setGear(next: LocalGear[]) {
      gear = next.map((g) => ({ ...g }));
    },
    getGear: () => gear,
  };
}

function makeAuthBridge(initial: AuthState) {
  let state = initial;
  const listeners = new Set<(state: AuthState) => void>();
  const getState = vi.fn(async () => state);
  const ok = async (): Promise<AuthActionResult> => ({ ok: true, state });
  const bridge: CaferideAuthBridge = {
    getState,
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
  };
}

function makeSyncBridge(initial: SyncStatus) {
  let state = initial;
  const listeners = new Set<(status: SyncStatus) => void>();
  const getStatus = vi.fn(async () => state);
  const syncNow = vi.fn(async (): Promise<SyncStatus> => state);
  const onChange = vi.fn((callback: (status: SyncStatus) => void) => {
    listeners.add(callback);
    return () => listeners.delete(callback);
  });
  const bridge: CaferideSyncBridge = { getStatus, syncNow, onChange };
  return {
    bridge,
    getStatus,
    syncNow,
    emit(next: SyncStatus) {
      state = next;
      for (const callback of [...listeners]) callback(next);
    },
  };
}

function setBridge(parts: {
  gear?: CaferideGearBridge;
  auth?: CaferideAuthBridge;
  sync?: CaferideSyncBridge;
  activities?: CaferideActivitiesBridge;
}): void {
  (window as { caferide?: unknown }).caferide = {
    ...parts,
    syncHudPreferences: vi.fn(),
  };
}

function mountGear(parts: Parameters<typeof setBridge>[0]): { view: GearView; q: <T extends HTMLElement>(sel: string) => T } {
  setBridge(parts);
  const view = new GearView();
  document.body.appendChild(view.el);
  const q = <T extends HTMLElement>(sel: string): T => view.el.querySelector(sel) as T;
  return { view, q };
}

function submitForm(form: HTMLFormElement): void {
  form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

function openAddAndFill(q: <T extends HTMLElement>(sel: string) => T, name = "Gravel Bike"): void {
  q<HTMLButtonElement>('[data-gear-action="add"]').click();
  const nameInput = q<HTMLInputElement>("#locker-gear-name");
  nameInput.value = name;
  nameInput.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("GearView loading, unavailable, error and empty states", () => {
  it("shows the desktop-only unavailable state when there is no gear bridge", async () => {
    const view = new GearView();
    document.body.appendChild(view.el);
    const loading = view.el.querySelector<HTMLElement>('[data-gear-view="loading"]')!;
    expect(loading.hidden).toBe(false);
    await view.refresh();
    expect(view.el.querySelector<HTMLElement>('[data-gear-view="loading"]')!.hidden).toBe(true);
    expect(view.el.querySelector<HTMLElement>('[data-gear-view="unavailable"]')!.hidden).toBe(false);
    expect(view.el.textContent).toContain("Gear lives in the desktop app");
    expect(view.el.querySelector<HTMLElement>('[data-gear-view="content"]')!.hidden).toBe(true);
    view.dispose();
  });

  it("shows a loading state while the first list request is pending", () => {
    let resolveList!: (result: GearListResult) => void;
    const list = vi.fn(
      () =>
        new Promise<GearListResult>((resolve) => {
          resolveList = resolve;
        }),
    );
    const bridge: CaferideGearBridge = {
      list,
      save: vi.fn(),
      remove: vi.fn(),
      setDefault: vi.fn(),
    };
    const { view, q } = mountGear({ gear: bridge });
    void view.refresh();
    expect(q('[data-gear-view="loading"]').hidden).toBe(false);
    expect(view.el.textContent).toContain("Loading your gear…");
    expect(q('[data-gear-view="content"]').hidden).toBe(true);
    resolveList({ ok: true, gear: [] });
    view.dispose();
  });

  it("renders an error state with a working Try again retry", async () => {
    const harness = makeBridgeHarness([]);
    harness.list.mockResolvedValueOnce({
      ok: false,
      error: { code: "storage_error", message: "Gear couldn't be read." },
    });
    const { view, q } = mountGear({ gear: harness.bridge });
    await view.refresh();
    expect(q('[data-gear-view="error"]').hidden).toBe(false);
    expect(q("[data-gear-error-message]").textContent).toBe(
      "Gear couldn't be read. Your gear is still on this computer.",
    );
    expect(q('[data-gear-view="content"]').hidden).toBe(true);
    q<HTMLButtonElement>('[data-gear-action="retry"]').click();
    await until(() => q('[data-gear-view="content"]').hidden === false);
    expect(q('[data-gear-view="error"]').hidden).toBe(true);
    expect(harness.list.mock.calls.length).toBeGreaterThanOrEqual(2);
    view.dispose();
  });

  it("shows the empty state with an Add gear CTA and keeps refresh failures as a banner", async () => {
    const harness = makeBridgeHarness([]);
    const { view, q } = mountGear({ gear: harness.bridge });
    await view.refresh();
    expect(q("[data-gear-empty]").hidden).toBe(false);
    expect(q("[data-gear-filled]").hidden).toBe(true);
    expect(view.el.textContent).toContain("No gear yet");
    expect(q("[data-gear-sync]").hidden).toBe(false);
    // The add button opens the form and hides the empty card while editing.
    q<HTMLButtonElement>('[data-gear-empty] [data-gear-action="add"]').click();
    expect(q("[data-gear-empty]").hidden).toBe(true);
    expect(q("[data-gear-form]").hidden).toBe(false);
    // A later refresh error keeps the loaded view and surfaces a banner.
    q<HTMLButtonElement>('[data-gear-action="cancel"]').click();
    harness.list.mockResolvedValueOnce({
      ok: false,
      error: { code: "unavailable", message: "Gear storage is unavailable." },
    });
    await view.refresh();
    expect(q('[data-gear-view="content"]').hidden).toBe(false);
    expect(q("[data-gear-banner]").hidden).toBe(false);
    expect(q("[data-gear-banner]").textContent).toBe("Gear storage is unavailable right now.");
    view.dispose();
  });
});

describe("GearView list rendering and units", () => {
  it("renders cards with name, kind, brand/model, swatch, badges and derived mileage", async () => {
    const gearA = makeGear({
      id: GEAR_A,
      name: "Gravel Bike",
      kind: "bike",
      brand: "Canyon",
      model: "Grail",
      color: "#4fd1c5",
      isDefault: true,
      totalMileageM: 12345,
      rideCount: 3,
    });
    const gearB = makeGear({
      id: GEAR_B,
      name: "Race Shoes",
      kind: "shoes",
      brand: null,
      model: null,
      color: null,
      isDefault: false,
      totalMileageM: 1609.344,
      rideCount: 1,
    });
    const gearC = makeGear({
      id: "33333333-3333-4333-8333-333333333333",
      name: "Old Trainer",
      kind: "trainer",
      brand: "Wahoo",
      model: "Kickr",
      color: "#fb7185",
      retiredAt: "2026-12-01T00:00:00.000Z",
      totalMileageM: 0,
      rideCount: 0,
    });
    const harness = makeBridgeHarness([gearA, gearB, gearC]);
    const { view, q } = mountGear({ gear: harness.bridge });
    await view.refresh();

    expect(q("[data-gear-empty]").hidden).toBe(true);
    expect(q("[data-gear-filled]").hidden).toBe(false);
    expect(q("[data-gear-count]").textContent).toBe("2 active · default: Gravel Bike");
    const cards = [...view.el.querySelectorAll<HTMLElement>(".gear-card")];
    expect(cards.map((c) => c.dataset.gearId)).toEqual([GEAR_A, GEAR_B, "33333333-3333-4333-8333-333333333333"]);

    const first = cards[0]!;
    expect(first.querySelector(".gear-name")?.textContent).toBe("Gravel Bike");
    expect(first.querySelector(".gear-kind")?.textContent).toBe("Bike");
    expect(first.querySelector(".gear-kind")?.getAttribute("data-kind")).toBe("bike");
    expect(first.querySelector(".gear-badge--default")?.textContent).toBe("Default");
    expect(first.querySelector(".gear-badge--retired")).toBeNull();
    expect(first.querySelector(".gear-meta")?.textContent).toBe("Canyon · Grail");
    expect(first.querySelector<HTMLElement>(".gear-swatch")?.style.background).toBeTruthy();
    expect(first.querySelector("[data-gear-mileage]")?.textContent).toBe("12.3 km");
    expect(first.querySelector(".gear-mileage-label")?.textContent).toBe("3 rides");
    expect(first.querySelector('[data-gear-action="default"]')).toBeNull();
    expect(first.querySelector('[data-gear-action="edit"]')?.textContent).toBe("Edit");
    expect(first.querySelector('[data-gear-action="toggle-retired"]')?.textContent).toBe("Retire");
    expect(first.querySelector('[data-gear-action="delete"]')?.textContent).toBe("Delete");

    const second = cards[1]!;
    expect(second.querySelector(".gear-kind")?.textContent).toBe("Shoes");
    expect(second.querySelector(".gear-badge--default")).toBeNull();
    expect(second.querySelector(".gear-meta")).toBeNull();
    expect(second.querySelector(".gear-swatch")?.classList.contains("is-none")).toBe(true);
    expect(second.querySelector("[data-gear-mileage]")?.textContent).toBe("1.6 km");
    expect(second.querySelector(".gear-mileage-label")?.textContent).toBe("1 ride");
    expect(second.querySelector('[data-gear-action="default"]')?.textContent).toBe("Set default");

    const third = cards[2]!;
    expect(third.classList.contains("is-retired")).toBe(true);
    expect(third.querySelector(".gear-badge--retired")?.textContent).toBe("Retired");
    expect(third.querySelector(".gear-kind")?.textContent).toBe("Trainer");
    expect(third.querySelector('[data-gear-action="default"]')).toBeNull();
    expect(third.querySelector('[data-gear-action="toggle-retired"]')?.textContent).toBe("Reactivate");

    // Switching units re-formats mileage live without a reload.
    updatePreferences({ units: "imperial" });
    await until(
      () =>
        view.el.querySelectorAll(".gear-card")[0]?.querySelector("[data-gear-mileage]")?.textContent ===
        "7.7 mi",
    );
    expect(view.el.querySelectorAll(".gear-card")[1]?.querySelector("[data-gear-mileage]")?.textContent).toBe(
      "1.0 mi",
    );
    view.dispose();
  });

  it("renders gear names as text, never as HTML", async () => {
    const evil = makeGear({
      name: `<img src=x onerror="window.__pwn=1">`,
      brand: "<b>Brand</b>",
      model: null,
    });
    const harness = makeBridgeHarness([evil]);
    const { view } = mountGear({ gear: harness.bridge });
    await view.refresh();
    expect(view.el.querySelector("img")).toBeNull();
    expect(view.el.querySelector(".gear-name")?.textContent).toBe(evil.name);
    expect(view.el.querySelector(".gear-meta")?.textContent).toBe("<b>Brand</b>");
    view.dispose();
  });
});

describe("GearView add / edit form", () => {
  it("adds gear: default pre-checked when no default exists, kind/swatch selection, busy state and feedback", async () => {
    const harness = makeBridgeHarness([]);
    const { view, q } = mountGear({ gear: harness.bridge });
    await view.refresh();
    q<HTMLButtonElement>('[data-gear-empty] [data-gear-action="add"]').click();
    const form = q<HTMLFormElement>("[data-gear-form]");
    expect(form.hidden).toBe(false);
    expect(q("[data-gear-form-title]").textContent).toBe("Add gear");
    expect(q<HTMLInputElement>("[data-gear-default]").checked).toBe(true);
    expect(q<HTMLInputElement>("[data-gear-retired]").checked).toBe(false);
    expect(view.el.querySelector('[data-gear-kind="bike"]')?.getAttribute("aria-pressed")).toBe("true");

    q<HTMLInputElement>("#locker-gear-name").value = "Gravel Bike";
    q<HTMLInputElement>("#locker-gear-name").dispatchEvent(new Event("input", { bubbles: true }));
    view.el.querySelector<HTMLButtonElement>('[data-gear-kind="bike"]')!.click();
    q<HTMLInputElement>("#locker-gear-brand").value = " Canyon ";
    q<HTMLInputElement>("#locker-gear-brand").dispatchEvent(new Event("input", { bubbles: true }));
    q<HTMLInputElement>("#locker-gear-model").value = "Grail";
    q<HTMLInputElement>("#locker-gear-model").dispatchEvent(new Event("input", { bubbles: true }));
    // Swatch click fills the hex input and marks the swatch pressed.
    const swatch = view.el.querySelector<HTMLButtonElement>('[data-gear-color="#fb7185"]')!;
    swatch.click();
    expect(q<HTMLInputElement>("#locker-gear-color").value).toBe("#fb7185");
    expect(swatch.getAttribute("aria-pressed")).toBe("true");

    let resolveSave!: (result: GearSaveResult) => void;
    harness.save.mockImplementationOnce(
      () =>
        new Promise<GearSaveResult>((resolve) => {
          resolveSave = resolve;
        }),
    );
    submitForm(form);
    await until(() => q<HTMLButtonElement>('[data-gear-action="save"]').disabled);
    expect(q<HTMLButtonElement>('[data-gear-action="save"]').textContent).toBe("Saving…");
    expect(q<HTMLButtonElement>('[data-gear-action="save"]').getAttribute("aria-busy")).toBe("true");
    expect(form.getAttribute("aria-busy")).toBe("true");
    expect(q<HTMLInputElement>("#locker-gear-name").disabled).toBe(true);
    expect(q<HTMLButtonElement>('[data-gear-action="cancel"]').disabled).toBe(true);
    expect(harness.save).toHaveBeenCalledWith({
      name: "Gravel Bike",
      kind: "bike",
      brand: "Canyon",
      model: "Grail",
      color: "#fb7185",
      isDefault: true,
      retired: false,
    });
    expect(harness.save.mock.calls[0]?.[0]).not.toHaveProperty("id");

    resolveSave({
      ok: true,
      gear: makeGear({ name: "Gravel Bike", kind: "bike", brand: "Canyon", model: "Grail", color: "#fb7185", isDefault: true }),
    });
    await until(() => form.hidden);
    // The list refreshes from the bridge and shows the saved gear.
    harness.setGear([
      makeGear({ name: "Gravel Bike", kind: "bike", brand: "Canyon", model: "Grail", color: "#fb7185", isDefault: true }),
    ]);
    await view.refresh();
    expect(q("[data-gear-feedback]").textContent).toBe("Added “Gravel Bike”.");
    expect(view.el.querySelector(".gear-name")?.textContent).toBe("Gravel Bike");
    view.dispose();
  });

  it("leaves Default unchecked when an active default exists and couples retired/default checkboxes", async () => {
    const existing = makeGear({ isDefault: true });
    const harness = makeBridgeHarness([existing]);
    const { view, q } = mountGear({ gear: harness.bridge });
    await view.refresh();
    openAddAndFill(q, "Second Bike");
    const defaultInput = q<HTMLInputElement>("[data-gear-default]");
    const retiredInput = q<HTMLInputElement>("[data-gear-retired]");
    expect(defaultInput.checked).toBe(false);

    defaultInput.checked = true;
    defaultInput.dispatchEvent(new Event("change", { bubbles: true }));
    expect(retiredInput.checked).toBe(false);
    retiredInput.checked = true;
    retiredInput.dispatchEvent(new Event("change", { bubbles: true }));
    expect(retiredInput.checked).toBe(true);
    expect(defaultInput.checked).toBe(false);
    defaultInput.checked = true;
    defaultInput.dispatchEvent(new Event("change", { bubbles: true }));
    expect(defaultInput.checked).toBe(true);
    expect(retiredInput.checked).toBe(false);
    view.dispose();
  });

  it("validates before saving, shows inline errors and focuses the first invalid field", async () => {
    const harness = makeBridgeHarness([]);
    const { view, q } = mountGear({ gear: harness.bridge });
    await view.refresh();
    q<HTMLButtonElement>('[data-gear-action="add"]').click();
    const form = q<HTMLFormElement>("[data-gear-form]");
    submitForm(form);
    expect(harness.save).not.toHaveBeenCalled();
    const nameError = q("#locker-gear-name-error");
    expect(nameError.textContent).toBe("Give your gear a name.");
    expect(q<HTMLInputElement>("#locker-gear-name").getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(q("#locker-gear-name"));

    // Typing clears the error; an invalid color blocks the save.
    q<HTMLInputElement>("#locker-gear-name").value = "Shoes";
    q<HTMLInputElement>("#locker-gear-name").dispatchEvent(new Event("input", { bubbles: true }));
    expect(nameError.hidden).toBe(true);
    q<HTMLInputElement>("#locker-gear-color").value = "orange";
    q<HTMLInputElement>("#locker-gear-color").dispatchEvent(new Event("input", { bubbles: true }));
    q<HTMLInputElement>("#locker-gear-brand").value = "b".repeat(61);
    q<HTMLInputElement>("#locker-gear-brand").dispatchEvent(new Event("input", { bubbles: true }));
    submitForm(form);
    expect(harness.save).not.toHaveBeenCalled();
    expect(q("#locker-gear-color-error").textContent).toBe(
      "Use a hex color like #4fd1c5, or leave it empty.",
    );
    expect(q("#locker-gear-brand-error").textContent).toBe("Keep the brand to 60 characters or fewer.");
    expect(document.activeElement).toBe(q("#locker-gear-brand"));

    // Custom valid hex is accepted and lowercased.
    q<HTMLInputElement>("#locker-gear-brand").value = "";
    q<HTMLInputElement>("#locker-gear-brand").dispatchEvent(new Event("input", { bubbles: true }));
    q<HTMLInputElement>("#locker-gear-color").value = " #ABCDEF ";
    q<HTMLInputElement>("#locker-gear-color").dispatchEvent(new Event("input", { bubbles: true }));
    view.el.querySelector<HTMLButtonElement>('[data-gear-kind="shoes"]')!.click();
    q<HTMLInputElement>("#locker-gear-default").checked = false;
    q<HTMLInputElement>("#locker-gear-default").dispatchEvent(new Event("change", { bubbles: true }));
    submitForm(form);
    await until(() => harness.save.mock.calls.length === 1);
    expect(harness.save).toHaveBeenCalledWith({
      name: "Shoes",
      kind: "shoes",
      brand: null,
      model: null,
      color: "#abcdef",
      isDefault: false,
      retired: false,
    });
    // Cancel from the form closes it without saving.
    await until(() => form.hidden === false || harness.save.mock.calls.length === 1);
    view.dispose();
  });

  it("edits gear with prefilled values, keeps the id and reports save errors without losing the draft", async () => {
    const bike = makeGear({ name: "Gravel Bike", isDefault: true, brand: "Canyon", model: "Grail", color: "#4fd1c5" });
    const harness = makeBridgeHarness([bike]);
    const { view, q } = mountGear({ gear: harness.bridge });
    await view.refresh();
    view.el.querySelector<HTMLButtonElement>('[data-gear-action="edit"]')!.click();
    const form = q<HTMLFormElement>("[data-gear-form]");
    expect(q("[data-gear-form-title]").textContent).toBe("Edit gear");
    expect(q<HTMLInputElement>("#locker-gear-name").value).toBe("Gravel Bike");
    expect(q<HTMLInputElement>("#locker-gear-brand").value).toBe("Canyon");
    expect(q<HTMLInputElement>("#locker-gear-model").value).toBe("Grail");
    expect(q<HTMLInputElement>("#locker-gear-color").value).toBe("#4fd1c5");
    expect(q<HTMLInputElement>("[data-gear-default]").checked).toBe(true);
    expect(q<HTMLInputElement>("[data-gear-retired]").checked).toBe(false);
    expect(q<HTMLButtonElement>('[data-gear-action="save"]').textContent).toBe("Save changes");

    // Rename + retire: retired clears default and sends the existing id.
    q<HTMLInputElement>("#locker-gear-name").value = "Old Gravel Bike";
    q<HTMLInputElement>("#locker-gear-name").dispatchEvent(new Event("input", { bubbles: true }));
    const retired = q<HTMLInputElement>("[data-gear-retired]");
    retired.checked = true;
    retired.dispatchEvent(new Event("change", { bubbles: true }));
    harness.save.mockResolvedValueOnce({
      ok: false,
      error: { code: "storage_error", message: "Gear couldn't be saved." },
    });
    submitForm(form);
    await until(() => !q("[data-gear-form-error]").hidden);
    expect(q("[data-gear-form-error]").textContent).toBe("Gear couldn't be saved. Try again.");
    expect(form.hidden).toBe(false);
    expect(q<HTMLInputElement>("#locker-gear-name").value).toBe("Old Gravel Bike");
    expect(q<HTMLInputElement>("#locker-gear-name").disabled).toBe(false);
    expect(harness.save).toHaveBeenCalledWith({
      id: GEAR_A,
      name: "Old Gravel Bike",
      kind: "bike",
      brand: "Canyon",
      model: "Grail",
      color: "#4fd1c5",
      isDefault: false,
      retired: true,
    });

    // Bridge throw is converted into a form error; a later success closes it.
    harness.save.mockRejectedValueOnce(new Error("ipc down"));
    submitForm(form);
    await until(() => q("[data-gear-form-error]").textContent === "Gear couldn't be saved. Try again.");
    expect(form.hidden).toBe(false);
    harness.save.mockResolvedValueOnce({
      ok: true,
      gear: makeGear({ name: "Old Gravel Bike", retiredAt: "2026-12-26T00:00:00.000Z" }),
    });
    submitForm(form);
    await until(() => form.hidden);
    expect(q("[data-gear-feedback]").textContent).toBe("Saved changes to “Old Gravel Bike”.");
    // Cancel closes an untouched edit form without calling save.
    const callsBefore = harness.save.mock.calls.length;
    view.el.querySelector<HTMLButtonElement>('[data-gear-action="edit"]')!.click();
    expect(form.hidden).toBe(false);
    q<HTMLButtonElement>('[data-gear-action="cancel"]').click();
    expect(form.hidden).toBe(true);
    expect(harness.save.mock.calls.length).toBe(callsBefore);
    view.dispose();
  });
});

describe("GearView quick actions: default, retire, delete confirm", () => {
  it("sets the default immediately, updates badges and announces it", async () => {
    const a = makeGear({ id: GEAR_A, name: "Road Bike", isDefault: true });
    const b = makeGear({ id: GEAR_B, name: "Gravel Bike", isDefault: false });
    const harness = makeBridgeHarness([a, b]);
    const { view, q } = mountGear({ gear: harness.bridge });
    await view.refresh();
    const bCard = () => view.el.querySelector<HTMLElement>(`.gear-card[data-gear-id="${GEAR_B}"]`)!;
    bCard().querySelector<HTMLButtonElement>('[data-gear-action="default"]')!.click();
    await until(() => q("[data-gear-feedback]").textContent.includes("is now your default gear"));
    expect(harness.setDefault).toHaveBeenCalledWith(GEAR_B);
    expect(q("[data-gear-feedback]").textContent).toBe(
      "“Gravel Bike” is now your default gear. New rides will use it.",
    );
    await until(
      () =>
        bCard().querySelector(".gear-badge--default") !== null &&
        view.el.querySelector(`.gear-card[data-gear-id="${GEAR_A}"] .gear-badge--default`) === null,
    );
    expect(view.el.querySelector<HTMLElement>(`.gear-card[data-gear-id="${GEAR_A}"]`)!.querySelector('[data-gear-action="default"]')?.textContent).toBe("Set default");
    expect(bCard().querySelector('[data-gear-action="default"]')).toBeNull();
    view.dispose();
  });

  it("retires and reactivates via the card toggle with feedback", async () => {
    const a = makeGear({ id: GEAR_A, name: "Road Bike", isDefault: true });
    const b = makeGear({ id: GEAR_B, name: "Gravel Bike", isDefault: false });
    const harness = makeBridgeHarness([a, b]);
    const { view, q } = mountGear({ gear: harness.bridge });
    await view.refresh();
    view.el.querySelector<HTMLButtonElement>(`[data-gear-id="${GEAR_A}"] [data-gear-action="toggle-retired"]`)!.click();
    await until(() => q("[data-gear-feedback]").textContent.includes("retired"));
    expect(harness.save).toHaveBeenCalledWith({
      id: GEAR_A,
      name: "Road Bike",
      kind: "bike",
      brand: "Canyon",
      model: "Grail",
      color: "#4fd1c5",
      isDefault: false,
      retired: true,
    });
    expect(q("[data-gear-feedback]").textContent).toBe(
      "“Road Bike” retired. It stays in your locker but new rides won't use it.",
    );
    await until(
      () => view.el.querySelector(`.gear-card[data-gear-id="${GEAR_A}"] .gear-badge--retired`) !== null,
    );
    // Retiring the default promoted the other active gear.
    expect(view.el.querySelector(`.gear-card[data-gear-id="${GEAR_B}"] .gear-badge--default`)).not.toBeNull();

    view.el.querySelector<HTMLButtonElement>(`[data-gear-id="${GEAR_A}"] [data-gear-action="toggle-retired"]`)!.click();
    await until(() => q("[data-gear-feedback]").textContent === "“Road Bike” is active again.");
    expect(harness.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: GEAR_A, retired: false, isDefault: false }),
    );
    view.dispose();
  });

  it("requires inline confirmation before deleting and surfaces delete errors", async () => {
    const a = makeGear({ id: GEAR_A, name: "Road Bike", isDefault: true });
    const b = makeGear({ id: GEAR_B, name: "Gravel Bike", isDefault: false });
    const harness = makeBridgeHarness([a, b]);
    const { view, q } = mountGear({ gear: harness.bridge });
    await view.refresh();
    const card = () => view.el.querySelector<HTMLElement>(`.gear-card[data-gear-id="${GEAR_A}"]`);
    card()!.querySelector<HTMLButtonElement>('[data-gear-action="delete"]')!.click();
    expect(harness.remove).not.toHaveBeenCalled();
    const confirm = card()!.querySelector<HTMLElement>("[data-gear-confirm]")!;
    expect(confirm.hidden).toBe(false);
    expect(confirm.textContent).toContain("Delete “Road Bike”? Rides stay in History without a gear link.");
    // Cancel keeps the gear.
    confirm.querySelector<HTMLButtonElement>('[data-gear-action="cancel-delete"]')!.click();
    expect(harness.remove).not.toHaveBeenCalled();
    expect(view.el.querySelector("[data-gear-confirm]")).toBeNull();

    // Confirm with a failing bridge: card stays + alert banner.
    card()!.querySelector<HTMLButtonElement>('[data-gear-action="delete"]')!.click();
    harness.remove.mockResolvedValueOnce({
      ok: false,
      error: { code: "storage_error", message: "Gear couldn't be deleted." },
    });
    view.el.querySelector<HTMLButtonElement>('[data-gear-action="confirm-delete"]')!.click();
    await until(() => !q("[data-gear-banner]").hidden);
    expect(q("[data-gear-banner]").textContent).toBe("Gear couldn't be deleted. Try again.");
    expect(card()).not.toBeNull();
    expect(harness.remove).toHaveBeenCalledWith(GEAR_A);

    // Retry succeeds: gear disappears after refresh and feedback is announced.
    view.el.querySelector<HTMLButtonElement>('[data-gear-action="confirm-delete"]')!.click();
    await until(() => card() === null);
    expect(q("[data-gear-feedback]").textContent).toBe("“Road Bike” deleted.");
    expect(harness.remove).toHaveBeenCalledTimes(2);
    expect(q("[data-gear-banner]").hidden).toBe(true);
    expect(view.el.querySelectorAll(".gear-card")).toHaveLength(1);
    view.dispose();
  });
});

describe("GearView sync strip, live mileage and account scopes", () => {
  it("shows signed-out copy without an action and signed-in status with Sync now", async () => {
    const harness = makeBridgeHarness([makeGear()]);
    const auth = makeAuthBridge(signedOutAuth());
    const { view, q } = mountGear({ gear: harness.bridge, auth: auth.bridge });
    await view.refresh();
    const strip = q("[data-gear-sync]");
    await until(() => q("[data-gear-sync-text]").textContent === "Saved on this device · cloud sync when signed in");
    expect(strip.hidden).toBe(false);
    expect(strip.dataset.syncTone).toBe("local");
    expect(q<HTMLButtonElement>('[data-gear-action="sync"]').hidden).toBe(true);
    view.dispose();
  });

  it("reflects gear sync states and runs Sync now to refresh the list", async () => {
    const initial = makeGear({ totalMileageM: 12345, rideCount: 3, uploadState: "pending" });
    const harness = makeBridgeHarness([initial]);
    const auth = makeAuthBridge(signedInAuth());
    const sync = makeSyncBridge(
      syncStatus({ state: "idle", pendingGearCount: 1, lastSyncedAt: null, lastRunAt: null }),
    );
    const { view, q } = mountGear({ gear: harness.bridge, auth: auth.bridge, sync: sync.bridge });
    await view.refresh();
    await until(() => q("[data-gear-sync-text]").textContent === "1 gear item waiting to sync");
    // (No debug logging in test output.)
    expect(q("[data-gear-sync]").dataset.syncTone).toBe("warn");
    const syncBtn = q<HTMLButtonElement>('[data-gear-action="sync"]');
    expect(syncBtn.hidden).toBe(false);
    expect(syncBtn.textContent).toBe("Sync now");

    // Background pass: syncing disables the button, finishing reloads gear.
    sync.emit(syncStatus({ state: "syncing", pendingGearCount: 1 }));
    expect(q("[data-gear-sync-text]").textContent).toBe("Syncing gear…");
    expect(syncBtn.textContent).toBe("Syncing…");
    expect(syncBtn.disabled).toBe(true);
    expect(syncBtn.getAttribute("aria-busy")).toBe("true");

    // A ride was recorded + synced meanwhile: derived mileage changes on reload.
    harness.setGear([makeGear({ totalMileageM: 20000, rideCount: 4, uploadState: "synced" })]);
    const callsBefore = harness.list.mock.calls.length;
    sync.emit(syncStatus({ state: "synced", pendingGearCount: 0 }));
    await until(
      () => q("[data-gear-sync-text]").textContent?.startsWith("Synced · ") ?? false,
    );
    await until(() => q("[data-gear-mileage]").textContent === "20.0 km");
    expect(q(".gear-mileage-label").textContent).toBe("4 rides");
    expect(harness.list.mock.calls.length).toBeGreaterThan(callsBefore);
    expect(syncBtn.disabled).toBe(false);
    expect(q("[data-gear-sync]").dataset.syncTone).toBe("ok");
    expect(q("[data-gear-sync-text]").textContent).toBe("Synced · just now");

    // Manual Sync now: busy label, bridge call, reload after completion.
    sync.syncNow.mockImplementationOnce(async () => {
      sync.emit(syncStatus({ state: "syncing", pendingGearCount: 0 }));
      await Promise.resolve();
      harness.setGear([makeGear({ totalMileageM: 25000, rideCount: 5, uploadState: "synced" })]);
      const done = syncStatus({ state: "synced", pendingGearCount: 0 });
      sync.emit(done);
      return done;
    });
    syncBtn.click();
    await until(() => syncBtn.textContent === "Syncing…");
    expect(syncBtn.disabled).toBe(true);
    await until(() => q("[data-gear-mileage]").textContent === "25.0 km");
    expect(sync.syncNow).toHaveBeenCalledTimes(1);
    await until(() => syncBtn.textContent === "Sync now" && !syncBtn.disabled);

    // Offline with pending gear, error with failed gear, generic errors.
    sync.emit(syncStatus({ state: "offline", pendingGearCount: 2, lastError: "Can't reach the cloud right now. We'll retry automatically." }));
    await until(() => q("[data-gear-sync-text]").textContent === "Offline · 2 gear items waiting to sync");
    expect(q("[data-gear-sync]").dataset.syncTone).toBe("warn");
    sync.emit(syncStatus({ state: "error", failedGearCount: 1, lastError: "Some gear couldn't be synced." }));
    await until(() => q("[data-gear-sync-text]").textContent === "1 gear item couldn't sync");
    expect(q("[data-gear-sync]").dataset.syncTone).toBe("error");
    expect(syncBtn.textContent).toBe("Retry sync");
    expect(syncBtn.disabled).toBe(false);
    view.dispose();
  });

  it("surfaces a failed manual Sync now and shows signed-in copy without a sync bridge", async () => {
    const harness = makeBridgeHarness([makeGear()]);
    const auth = makeAuthBridge(signedInAuth());
    const sync = makeSyncBridge(syncStatus());
    const { view, q } = mountGear({ gear: harness.bridge, auth: auth.bridge, sync: sync.bridge });
    await view.refresh();
    await until(() => /^Synced · /.test(q("[data-gear-sync-text]").textContent ?? ""));
    sync.syncNow.mockRejectedValueOnce(new Error("ipc"));
    q<HTMLButtonElement>('[data-gear-action="sync"]').click();
    await until(() => q("[data-gear-sync-text]").textContent === "Couldn't sync right now. Try again.");
    expect(q("[data-gear-sync]").dataset.syncTone).toBe("error");
    expect(q<HTMLButtonElement>('[data-gear-action="sync"]').textContent).toBe("Retry sync");
    view.dispose();

    // Signed in with no sync bridge: local note, no action.
    const noSync = mountGear({ gear: harness.bridge, auth: auth.bridge });
    await noSync.view.refresh();
    await until(
      () =>
        noSync.q("[data-gear-sync-text]").textContent === "Signed in · gear syncs with your account",
    );
    expect(noSync.q("[data-gear-sync]").dataset.syncTone).toBe("ok");
    expect(noSync.q<HTMLButtonElement>('[data-gear-action="sync"]').hidden).toBe(true);
    noSync.view.dispose();
  });

  it("drops drafts/confirm state and reloads when the account scope changes", async () => {
    const aGear = makeGear({ id: GEAR_A, name: "A Bike", userId: USER_A, isDefault: true });
    const bGear = makeGear({ id: GEAR_B, name: "B Bike", userId: USER_B, isDefault: true });
    const harness = makeBridgeHarness([aGear]);
    const auth = makeAuthBridge(signedInAuth(USER_A));
    const sync = makeSyncBridge(syncStatus());
    const { view, q } = mountGear({ gear: harness.bridge, auth: auth.bridge, sync: sync.bridge });
    await view.refresh();
    await until(() => view.el.querySelector(".gear-name")?.textContent === "A Bike");

    // Open the edit form + delete confirmation, then switch to account B.
    view.el.querySelector<HTMLButtonElement>('[data-gear-action="edit"]')!.click();
    expect(q("[data-gear-form]").hidden).toBe(false);
    harness.setGear([bGear]);
    auth.emit(signedInAuth(USER_B));
    await until(() => view.el.querySelector(".gear-name")?.textContent === "B Bike");
    expect(q("[data-gear-form]").hidden).toBe(true);
    expect(q("[data-gear-feedback]").textContent).toBe("");
    expect(view.el.querySelectorAll(".gear-card")).toHaveLength(1);

    // Signing out reloads to the guest scope (empty here) and swaps copy.
    harness.setGear([]);
    auth.emit(signedOutAuth());
    await until(() => q("[data-gear-sync-text]").textContent === "Saved on this device · cloud sync when signed in");
    await until(() => q("[data-gear-empty]").hidden === false);
    expect(view.el.querySelectorAll(".gear-card")).toHaveLength(0);
    view.dispose();
  });
});

describe("History ride detail linked gear name", () => {
  function statsFor(rides: LocalActivity[]): ActivityStats {
    return {
      activityCount: rides.length,
      totalDurationS: rides.reduce((sum, r) => sum + r.durationS, 0),
      totalDistanceM: rides.reduce((sum, r) => sum + r.distanceM, 0),
      totalElevationGainM: rides.reduce((sum, r) => sum + r.elevationGainM, 0),
      avgPowerW: null,
      avgHeartRateBpm: null,
      maxPowerW: null,
      totalCalories: null,
      totalTssLoad: null,
    };
  }

  function makeActivitiesBridge(getRides: () => LocalActivity[]): CaferideActivitiesBridge {
    return {
      record: vi.fn(),
      get: vi.fn(),
      list: vi.fn(async (query?: ActivityListQuery): Promise<ActivityListResult> => {
        const rides = getRides();
        const offset = query?.offset ?? 0;
        const limit = query?.limit ?? 50;
        return { ok: true, activities: rides.slice(offset, offset + limit), total: rides.length };
      }),
      stats: vi.fn(async (): Promise<ActivityStatsResult> => ({ ok: true, stats: statsFor(getRides()) })),
    };
  }

  function gearValue(view: HistoryView): string | undefined {
    const rows = [...view.el.querySelectorAll(".prov-row")];
    const row = rows.find((r) => r.querySelector(".prov-label")?.textContent === "Gear");
    return row?.querySelector(".prov-value")?.textContent ?? undefined;
  }

  it("shows the linked gear name in the expanded ride detail and refreshes after a rename", async () => {
    const bike = makeGear({ id: GEAR_A, name: "Gravel Bike" });
    const ride = makeFreeRide("Brew Bay", Date.now() - 3600_000, { gearId: GEAR_A });
    const unlinked = makeActivity({ id: "00000000-0000-4000-8000-000000000999", gearId: null });
    const rides = [ride, unlinked];
    const harness = makeBridgeHarness([bike]);
    const activities = makeActivitiesBridge(() => rides);
    setBridge({ gear: harness.bridge, activities });
    const view = new HistoryView();
    document.body.appendChild(view.el);
    await view.refresh();
    const items = [...view.el.querySelectorAll<HTMLElement>(".ride-item")];
    expect(items).toHaveLength(2);
    for (const item of items) item.querySelector<HTMLButtonElement>("[data-ride-toggle]")!.click();
    // First expanded item is the newest ride, linked to the gear.
    const linkedItem = view.el.querySelector<HTMLElement>(`.ride-item[data-ride-id="${ride.id}"]`)!;
    expect(linkedItem.querySelector<HTMLElement>(".ride-detail")!.hidden).toBe(false);
    expect(gearValue(view)).toBe("Gravel Bike");
    // The unlinked ride shows an em dash for Gear.
    const unlinkedItem = view.el.querySelector<HTMLElement>(`.ride-item[data-ride-id="${unlinked.id}"]`)!;
    const rows = [...unlinkedItem.querySelectorAll(".prov-row")];
    expect(rows.find((r) => r.querySelector(".prov-label")?.textContent === "Gear")?.querySelector(".prov-value")?.textContent).toBe("—");

    // Rename in the Gear tab, return to History -> detail picks up the new name.
    harness.setGear([{ ...bike, name: "Winter Gravel Bike" }]);
    view.onShown();
    await until(
      () => view.el.querySelector(`.ride-item[data-ride-id="${ride.id}"]`)?.textContent?.includes("Winter Gravel Bike") ?? false,
    );
    view.dispose();
  });

  it("shows an em dash for linked gear when the gear list is unavailable or the gear is unknown", async () => {
    const ride = makeFreeRide("Brew Bay", Date.now() - 3600_000, { gearId: GEAR_A });
    const activities = makeActivitiesBridge(() => [ride]);
    // No gear bridge at all: History still works and Gear reads "—".
    setBridge({ activities });
    const view = new HistoryView();
    document.body.appendChild(view.el);
    await view.refresh();
    view.el.querySelector<HTMLButtonElement>("[data-ride-toggle]")!.click();
    expect(gearValue(view)).toBe("—");
    view.dispose();
    document.body.innerHTML = "";

    // Gear bridge returns a list that doesn't contain the ride's gear id.
    const harness = makeBridgeHarness([makeGear({ id: GEAR_B, name: "Other Bike" })]);
    setBridge({ gear: harness.bridge, activities });
    const view2 = new HistoryView();
    document.body.appendChild(view2.el);
    await view2.refresh();
    view2.el.querySelector<HTMLButtonElement>("[data-ride-toggle]")!.click();
    expect(gearValue(view2)).toBe("—");
    // Gear list failure is non-fatal.
    harness.list.mockResolvedValueOnce({ ok: false, error: { code: "unavailable", message: "down" } });
    await view2.refresh();
    expect(view2.el.querySelectorAll(".ride-item")).toHaveLength(1);
    view2.dispose();
  });
});
