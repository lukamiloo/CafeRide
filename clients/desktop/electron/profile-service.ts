// Main-process rider profile service: lazily opens the shared local SQLite
// store, scopes reads/writes to the active viewer (guest while signed out, one
// account while signed in), validates payloads via normalizeProfilePatch and
// returns typed IPC results. Nothing here throws across IPC or crashes the app
// when the database is unavailable.
import {
  isLocalStoreValidationError,
  openLocalActivityStore,
  resolveLocalDbPath,
  type ActivityViewer,
  type LocalActivityStore,
} from "./local-store";
import type {
  ProfileError,
  ProfileGetResult,
  ProfileSaveResult,
  ProfileSnapshot,
} from "./profile-contract";

const UNAVAILABLE_MESSAGE = "Rider profile storage is unavailable.";

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
  );
}

export class ProfileService {
  private store: LocalActivityStore | null = null;
  private openFailureLogged = false;
  private viewerUserId: string | null = null;

  constructor(private readonly dbPath: string = resolveLocalDbPath()) {}

  setViewer(userId: string | null): void {
    this.viewerUserId = typeof userId === "string" && userId.length > 0 ? userId : null;
  }

  getViewer(): ActivityViewer {
    return { userId: this.viewerUserId };
  }

  isSignedIn(): boolean {
    return this.viewerUserId !== null;
  }

  getState(): ProfileGetResult {
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      return {
        ok: true,
        profile: store.getProfile(this.getViewer()),
        signedIn: this.isSignedIn(),
      };
    } catch (error) {
      return this.storageFailure(error);
    }
  }

  // Best-effort broadcast snapshot: never throws and reports signed-out/empty
  // state when local storage cannot open.
  getSnapshot(): ProfileSnapshot {
    const result = this.getState();
    if (!result.ok) return { profile: null, signedIn: this.isSignedIn() };
    return { profile: result.profile, signedIn: result.signedIn };
  }

  save(payload: unknown): ProfileSaveResult {
    if (!isPlainObject(payload)) {
      return this.invalid("Profile must be an object.");
    }
    const store = this.ensureStore();
    if (!store) return this.unavailable();
    try {
      const profile = store.saveProfile(payload, this.getViewer());
      return { ok: true, profile };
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
        console.error("[caferide] local rider profile storage unavailable:", error);
      }
      return null;
    }
  }

  private invalid(message: string): { ok: false; error: ProfileError } {
    return { ok: false, error: { code: "invalid_input", message } };
  }

  private unavailable(): { ok: false; error: ProfileError } {
    return { ok: false, error: { code: "unavailable", message: UNAVAILABLE_MESSAGE } };
  }

  private storageFailure(error: unknown): { ok: false; error: ProfileError } {
    if (isLocalStoreValidationError(error)) return this.invalid(error.message);
    console.error("[caferide] local rider profile storage error:", error);
    return {
      ok: false,
      error: { code: "storage_error", message: "Rider profile couldn't be saved." },
    };
  }
}
