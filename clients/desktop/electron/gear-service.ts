// Main-process Bike Locker gear service: lazily opens the local SQLite store,
// wraps every gear repository call with boundary validation, viewer scoping
// and turns all failures into `{ ok: false, error }` results. Nothing here
// throws to IPC callers or crashes the app when the database is unavailable.
import { randomUUID } from "node:crypto";
import { normalizeUuid } from "./activity-contract";
import type {
  GearError,
  GearListResult,
  GearRemoveResult,
  GearSaveResult,
} from "./gear-contract";
import {
  isLocalStoreNotFoundError,
  isLocalStoreValidationError,
  openLocalActivityStore,
  resolveLocalDbPath,
  type ActivityViewer,
  type LocalActivityStore,
} from "./local-store";

const UNAVAILABLE_MESSAGE = "Gear storage is unavailable.";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

export class GearService {
  private store: LocalActivityStore | null = null;
  private openFailureLogged = false;
  // Main-process account scope: null = signed out (guest gear only), uuid =
  // signed in as that account. Updated synchronously from auth changes so the
  // renderer can never read or mutate another account's gear.
  private viewerUserId: string | null = null;

  constructor(private readonly dbPath: string = resolveLocalDbPath()) {}

  setViewer(userId: string | null): void {
    this.viewerUserId = typeof userId === "string" && userId.length > 0 ? userId : null;
  }

  getViewer(): ActivityViewer {
    return { userId: this.viewerUserId };
  }

  list(): GearListResult {
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      return { ok: true, gear: store.listGear({ viewer: this.getViewer() }) };
    } catch (error) {
      return this.storageFailure(error);
    }
  }

  // Creates (generating a UUID when `id` is absent) or edits one gear item in
  // the viewer's scope. Retire is a boolean toggle from the form; the stored
  // timestamp is preserved when an already-retired item stays retired.
  save(payload: unknown): GearSaveResult {
    if (!isPlainObject(payload)) {
      return this.invalid("Gear must be an object.");
    }
    let id: string;
    if (payload.id === undefined || payload.id === null || payload.id === "") {
      id = randomUUID();
    } else {
      const normalized = normalizeUuid(payload.id);
      if (!normalized) return this.invalid("id must be a UUID.");
      id = normalized;
    }
    if (payload.retired !== undefined && typeof payload.retired !== "boolean") {
      return this.invalid("retired must be a boolean.");
    }
    if (payload.isDefault !== undefined && typeof payload.isDefault !== "boolean") {
      return this.invalid("isDefault must be a boolean.");
    }
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      const viewer = this.getViewer();
      const existing = store.getGear(id, viewer);
      if (payload.id !== undefined && payload.id !== null && payload.id !== "" && !existing) {
        return notFound();
      }
      const retired =
        payload.retired === true ||
        (payload.retired === undefined && existing !== null && existing?.retiredAt !== null);
      const retiredAt = retired ? (existing?.retiredAt ?? new Date().toISOString()) : null;
      const isDefault =
        !retired &&
        (payload.isDefault === true ||
          (payload.isDefault === undefined && existing?.isDefault === true));
      const saved = store.saveGear(
        {
          id,
          name: payload.name,
          kind: payload.kind,
          brand: payload.brand,
          model: payload.model,
          color: payload.color,
          isDefault,
          retiredAt,
          appearance: payload.appearance ?? existing?.appearance ?? {},
          mileageM: existing?.mileageM ?? 0,
        },
        viewer,
      );
      return { ok: true, gear: saved };
    } catch (error) {
      return this.storageFailure(error);
    }
  }

  setDefault(id: unknown): GearSaveResult {
    if (typeof id !== "string" || normalizeUuid(id) === null) {
      return this.invalid("Gear id must be a UUID.");
    }
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      return { ok: true, gear: store.setDefaultGear(id, this.getViewer()) };
    } catch (error) {
      return this.storageFailure(error);
    }
  }

  remove(id: unknown): GearRemoveResult {
    if (typeof id !== "string" || normalizeUuid(id) === null) {
      return this.invalid("Gear id must be a UUID.");
    }
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      const removed = store.removeGear(id, this.getViewer());
      return { ok: true, id: removed.id };
    } catch (error) {
      return this.storageFailure(error);
    }
  }

  close(): void {
    const store = this.store;
    this.store = null;
    if (!store) return;
    try {
      store.close();
    } catch {
      // Closing on quit is best-effort.
    }
  }

  private ensureStore(): LocalActivityStore | null {
    if (this.store) return this.store;
    try {
      this.store = openLocalActivityStore(this.dbPath);
      this.openFailureLogged = false;
      return this.store;
    } catch (error) {
      if (!this.openFailureLogged) {
        this.openFailureLogged = true;
        console.error("[caferide] local gear storage unavailable:", error);
      }
      return null;
    }
  }

  private invalid(message: string): { ok: false; error: GearError } {
    return { ok: false, error: { code: "invalid_input", message } };
  }

  private unavailable(): { ok: false; error: GearError } {
    return { ok: false, error: { code: "unavailable", message: UNAVAILABLE_MESSAGE } };
  }

  private storageFailure(error: unknown): { ok: false; error: GearError } {
    if (isLocalStoreNotFoundError(error)) return notFound();
    if (isLocalStoreValidationError(error)) return this.invalid(error.message);
    console.error("[caferide] local gear storage error:", error);
    return {
      ok: false,
      error: { code: "storage_error", message: "Gear couldn't be saved." },
    };
  }
}

function notFound(): { ok: false; error: GearError } {
  return { ok: false, error: { code: "not_found", message: "Gear not found." } };
}
