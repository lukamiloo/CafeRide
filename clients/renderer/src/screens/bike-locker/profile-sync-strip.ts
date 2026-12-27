// Compact profile-sync strip shared by Bike Locker → Rider and Appearance.
// Mirrors the History/Gear strip contract: signed-out local copy, signed-in
// status from the projected SyncStatus (no fake sync states), Sync now action
// that coalesces with the main sync pass and runs an optional refresh hook.
import { localAuthBridge } from "../../app/auth-bridge";
import { localSyncBridge } from "../../app/sync-bridge";
import type { AuthState, CaferideAuthBridge } from "../../../../desktop/electron/auth-contract";
import type { CaferideSyncBridge, SyncStatus } from "../../../../desktop/electron/sync-contract";
import { profileSyncModel } from "./sync-model";

export class ProfileSyncStrip {
  readonly el: HTMLElement;

  private readonly authBridge: CaferideAuthBridge | null;
  private readonly syncBridge: CaferideSyncBridge | null;
  private readonly textEl: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly disposers: Array<() => void> = [];
  private authState: AuthState | null = null;
  private syncStatus: SyncStatus | null = null;
  private requestBusy = false;
  private requestError: string | null = null;
  private disposed = false;

  constructor(private readonly onSynced?: () => void) {
    this.el = document.createElement("div");
    this.el.className = "history-sync profile-sync";
    this.el.dataset.profileSync = "true";
    this.el.dataset.syncTone = "local";
    this.el.hidden = true;
    this.el.innerHTML = `
      <span class="history-sync-dot" aria-hidden="true"></span>
      <span class="history-sync-text" data-profile-sync-text role="status" aria-live="polite"></span>
      <button class="locker-btn history-sync-btn profile-sync-btn" type="button"
        data-profile-action="sync" hidden>Sync now</button>
    `;
    this.textEl = this.el.querySelector("[data-profile-sync-text]") as HTMLElement;
    this.button = this.el.querySelector('[data-profile-action="sync"]') as HTMLButtonElement;
    const onSyncNow = (): void => {
      void this.runSyncNow();
    };
    this.button.addEventListener("click", onSyncNow);
    this.disposers.push(() => this.button.removeEventListener("click", onSyncNow));

    this.authBridge = localAuthBridge();
    this.syncBridge = localSyncBridge();
    this.subscribeAuth();
    this.subscribeSync();
    this.render();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  onShow(): void {
    if (this.disposed || !this.syncBridge) return;
    try {
      void Promise.resolve(this.syncBridge.getStatus())
        .then((status) => {
          if (!this.disposed) this.handleSyncStatus(status, true);
        })
        .catch(() => {
          // Keep the last broadcast status.
        });
    } catch {
      // Keep the last broadcast status.
    }
  }

  private subscribeAuth(): void {
    const bridge = this.authBridge;
    if (!bridge) return;
    try {
      const unsubscribe = bridge.onChange((state) => {
        if (!this.disposed) this.handleAuthState(state);
      });
      if (typeof unsubscribe === "function") this.disposers.push(unsubscribe);
    } catch {
      // Fall back to the one-shot read below.
    }
    try {
      void Promise.resolve(bridge.getState())
        .then((state) => {
          if (!this.disposed) this.handleAuthState(state);
        })
        .catch(() => {
          // Keep the local copy.
        });
    } catch {
      // Keep the local copy.
    }
  }

  private subscribeSync(): void {
    const bridge = this.syncBridge;
    if (!bridge) return;
    try {
      const unsubscribe = bridge.onChange((status) => {
        if (!this.disposed) this.handleSyncStatus(status);
      });
      if (typeof unsubscribe === "function") this.disposers.push(unsubscribe);
    } catch {
      // Fall back to the one-shot read below.
    }
    try {
      void Promise.resolve(bridge.getStatus())
        .then((status) => {
          if (!this.disposed) this.handleSyncStatus(status, true);
        })
        .catch(() => {
          // Keep the local copy.
        });
    } catch {
      // Keep the local copy.
    }
  }

  private handleAuthState(state: AuthState | null): void {
    if (!state || typeof state !== "object") return;
    this.authState = state;
    this.render();
  }

  private handleSyncStatus(status: SyncStatus | null, initial = false): void {
    if (!status || typeof status !== "object") return;
    const previous = this.syncStatus;
    this.syncStatus = status;
    this.render();
    if (
      !initial &&
      previous &&
      previous.state === "syncing" &&
      status.state !== "syncing"
    ) {
      try {
        this.onSynced?.();
      } catch {
        // Refresh hook failures are non-fatal.
      }
    }
  }

  private isSignedIn(): boolean {
    if (this.authState) return this.authState.status === "signed_in";
    return this.syncStatus?.signedIn ?? false;
  }

  private render(): void {
    const model = profileSyncModel({
      status: this.syncStatus,
      signedIn: this.isSignedIn(),
      hasSyncBridge: this.syncBridge !== null,
      requestBusy: this.requestBusy,
      requestError: this.requestError,
      nowMs: Date.now(),
    });
    this.el.hidden = false;
    this.el.dataset.syncTone = model.tone;
    this.textEl.textContent = model.text;
    this.button.hidden = !model.showAction;
    this.button.disabled = model.actionDisabled;
    this.button.textContent = model.actionLabel;
    this.button.setAttribute("aria-busy", String(model.busy));
  }

  private async runSyncNow(): Promise<void> {
    const bridge = this.syncBridge;
    if (!bridge || this.requestBusy || !this.isSignedIn()) return;
    this.requestBusy = true;
    this.requestError = null;
    this.render();
    let failed = false;
    try {
      const status = await Promise.resolve(bridge.syncNow());
      if (this.disposed) return;
      if (status && typeof status === "object") this.syncStatus = status;
    } catch {
      failed = true;
    }
    if (this.disposed) return;
    this.requestBusy = false;
    if (failed) this.requestError = "Couldn't sync right now. Try again.";
    this.render();
    if (!failed) {
      try {
        this.onSynced?.();
      } catch {
        // Refresh hook failures are non-fatal.
      }
    }
  }
}
