// In-app post-ride Strava upload prompt. Opens only after a ride was saved
// successfully AND a Strava account is connected; follows the local device
// preference (ask/auto/skip) once per saved activity UUID, renders honest
// uploading/outcome states, never fakes a connection and never touches tokens.
// The dialog lives at document.body level above completion overlays so it works
// for natural finishes and End & Save.
import type { LocalActivity } from "../../../../desktop/electron/activity-contract";
import type {
  CaferideStravaBridge,
  StravaActionResult,
  StravaState,
} from "../../../../desktop/electron/strava-contract";
import { normalizeStravaActivityId } from "../../../../desktop/electron/strava-contract";
import { loadPreferences, onPreferencesChange, type UserPreferences } from "../../app/preferences";
import {
  normalizeStravaPromptMode,
  type StravaPromptMode,
} from "../../app/strava-prompt-mode";
import { Modal, type ModalButton } from "../../components/modal";
import { rideTitle } from "../bike-locker/history-model";
import {
  STRAVA_PROMPT_NOTE,
  stravaPromptRideLine,
} from "../bike-locker/strava-model";

export type StravaPromptPhase =
  | "closed"
  | "auto"
  | "ask"
  | "uploading"
  | "uploaded"
  | "pending"
  | "failed";

interface PromptFailure {
  message: string;
  retryable: boolean;
}

const NON_RETRYABLE_CODES = new Set([
  "not_connected",
  "not_signed_in",
  "not_configured",
  "invalid_activity",
  "activity_not_found",
  "already_connected",
  "disconnected",
]);

export class StravaUploadPrompt {
  readonly modal: Modal;

  private state: StravaState | null = null;
  private stateLoaded = false;
  private stateLoading: Promise<void> | null = null;
  private readonly prompted = new Set<string>();
  private queue: LocalActivity[] = [];
  private current: LocalActivity | null = null;
  private phase: StravaPromptPhase = "closed";
  private failure: PromptFailure | null = null;
  private disposed = false;
  private promptMode: StravaPromptMode = loadPreferences().stravaPromptMode;
  private unsubscribePrefs: (() => void) | null = null;
  private readonly bridge: CaferideStravaBridge | null;

  constructor(bridge: CaferideStravaBridge | null) {
    this.bridge = bridge;
    this.modal = new Modal({
      overlay: "strava-upload-modal",
      title: "strava-upload-title",
      body: "strava-upload-body",
      note: "strava-upload-note",
    });
    this.modal.el.classList.add("strava-upload-overlay");
    const noteEl = this.modal.el.querySelector(".modal-note");
    if (noteEl) {
      noteEl.setAttribute("role", "status");
      noteEl.setAttribute("aria-live", "polite");
    }
    if (bridge) {
      try {
        const unsubscribe = bridge.onChange((state) => this.handleState(state));
        if (typeof unsubscribe === "function") this.unsubscribe = unsubscribe;
      } catch {
        // Fall back to the one-shot state read below.
      }
      void this.ensureState();
    }
    try {
      const unsubscribe = onPreferencesChange((prefs) => this.handlePreferences(prefs));
      if (typeof unsubscribe === "function") this.unsubscribePrefs = unsubscribe;
    } catch {
      // Preference changes are non-fatal; the latest stored mode is read per save.
    }
  }

  private unsubscribe: (() => void) | null = null;

  // A prompt dialog is only open for ask/uploading/result phases; "auto" is a
  // silent background upload with no dialog.
  get isOpen(): boolean {
    return this.phase !== "closed" && this.phase !== "auto";
  }

  get currentPhase(): StravaPromptPhase {
    return this.phase;
  }

  get currentActivityId(): string | null {
    return this.current?.id ?? null;
  }

  // Called after activities:record succeeded. Processes each saved ride at
  // most once and only while a Strava connection is active: "ask" opens the
  // Upload/Skip dialog, "auto" uploads silently (surfacing failures), and
  // "skip" leaves the ride untouched for manual upload from History/Account.
  async onRideSaved(activity: LocalActivity | null | undefined): Promise<void> {
    if (this.disposed || !this.bridge || !activity) return;
    const id = normalizeStravaActivityId(activity.id);
    if (!id) return;
    if (this.promptMode === "skip") return;
    if (this.prompted.has(id)) return;
    await this.ensureState();
    if (this.disposed || !this.bridge) return;
    if (this.prompted.has(id)) return;
    if (!this.isConnected()) return;
    const mode = this.promptMode as StravaPromptMode;
    if (mode === "skip") return;
    this.prompted.add(id);
    if (mode === "auto" && this.isAlreadyUploadedOrPending(id)) return;
    this.queue.push({ ...activity, id });
    this.processQueue();
  }

  handleState(state: StravaState): void {
    if (this.disposed || !state || typeof state !== "object") return;
    this.state = state;
    this.stateLoaded = true;
    if (this.phase === "ask" && !this.isConnected()) {
      // Connection disappeared while asking: never show/perform a fake upload.
      this.queue = [];
      this.closeCurrent();
      return;
    }
    if (
      this.phase !== "closed" &&
      this.phase !== "uploading" &&
      this.phase !== "auto" &&
      this.phase !== "ask" &&
      !this.isConnected()
    ) {
      this.queue = [];
      this.closeCurrent();
      return;
    }
    if (this.phase === "closed" && this.queue.length > 0 && this.isConnected()) {
      this.processQueue();
    }
  }

  // Returns true when the prompt consumed Escape (caller should not also exit
  // fullscreen or close another modal).
  handleEscape(): boolean {
    if (this.phase === "closed") return false;
    if (this.phase === "auto") return false;
    if (this.phase === "ask") {
      this.skipCurrent();
      return true;
    }
    if (this.phase === "uploading") return true;
    this.done();
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.unsubscribe?.();
    } catch {
      // ignore
    }
    this.unsubscribe = null;
    try {
      this.unsubscribePrefs?.();
    } catch {
      // ignore
    }
    this.unsubscribePrefs = null;
    this.queue = [];
    this.current = null;
    this.phase = "closed";
    this.modal.close();
    this.modal.el.remove();
  }

  // ---- State / flow --------------------------------------------------------

  private async ensureState(): Promise<void> {
    if (this.stateLoaded || !this.bridge) return;
    if (this.stateLoading) {
      await this.stateLoading;
      return;
    }
    const bridge = this.bridge;
    this.stateLoading = Promise.resolve(bridge.getState())
      .then((state) => {
        if (!this.disposed) this.handleState(state);
      })
      .catch(() => {
        // Status read failed: stay closed (no fake connected state).
      })
      .finally(() => {
        this.stateLoaded = true;
        this.stateLoading = null;
      });
    await this.stateLoading;
  }

  private isConnected(): boolean {
    const state = this.state;
    return (
      state !== null &&
      state.configured === true &&
      state.status === "signed_in" &&
      state.connected === true &&
      state.connection !== null &&
      state.connection.status === "active"
    );
  }

  private isAlreadyUploadedOrPending(id: string): boolean {
    const uploads = this.state?.uploads ?? [];
    return uploads.some((upload) => {
      if (upload.provider !== "strava") return false;
      if (normalizeStravaActivityId(upload.activityId) !== id) return false;
      return upload.status === "uploaded" || upload.status === "pending";
    });
  }

  private handlePreferences(prefs: UserPreferences): void {
    if (this.disposed) return;
    const next = normalizeStravaPromptMode(prefs.stravaPromptMode);
    if (next === this.promptMode) return;
    this.promptMode = next;
    if (next === "skip") {
      this.queue = [];
      if (this.phase === "ask") this.closeCurrent();
      return;
    }
    if (next === "auto" && this.phase === "ask") {
      const current = this.current;
      if (current) {
        this.beginAutoUpload(current);
      } else {
        this.phase = "closed";
        this.modal.close();
        this.processQueue();
      }
      return;
    }
    if (next === "ask" && this.phase === "closed" && this.queue.length > 0) {
      this.processQueue();
    }
  }

  private get rideTitle(): string {
    return this.current ? rideTitle(this.current) : "this ride";
  }

  private processQueue(): void {
    if (this.disposed) return;
    if (this.current !== null) return;
    while (this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next) continue;
      if (!this.isConnected()) {
        this.queue = [];
        break;
      }
      const mode = this.promptMode;
      if (mode === "skip") {
        this.queue = [];
        break;
      }
      if (mode === "auto") {
        if (this.isAlreadyUploadedOrPending(next.id)) continue;
        this.current = next;
        this.failure = null;
        this.beginAutoUpload(next);
        return;
      }
      this.current = next;
      this.failure = null;
      this.phase = "ask";
      this.renderAsk();
      return;
    }
    this.current = null;
    this.failure = null;
    this.phase = "closed";
    this.modal.close();
  }

  private closeCurrent(): void {
    this.current = null;
    this.failure = null;
    this.phase = "closed";
    this.modal.close();
    if (this.queue.length > 0 && this.isConnected()) this.processQueue();
  }

  private finishAuto(): void {
    this.current = null;
    this.failure = null;
    this.phase = "closed";
    this.modal.close();
    if (this.queue.length > 0 && this.isConnected()) this.processQueue();
  }

  private beginAutoUpload(activity: LocalActivity): void {
    const bridge = this.bridge;
    if (!bridge || !this.isConnected()) {
      this.finishAuto();
      return;
    }
    this.current = activity;
    this.failure = null;
    this.phase = "auto";
    this.modal.close();
    void this.performUpload(bridge, activity, "auto");
  }

  private done(): void {
    this.closeCurrent();
  }

  private skipCurrent(): void {
    if (this.phase !== "ask") return;
    this.closeCurrent();
  }

  private renderAsk(): void {
    this.setBusyAttribute(false);
    this.modal.open({
      title: "Upload ride to Strava?",
      body: stravaPromptRideLine(this.rideTitle),
      note: STRAVA_PROMPT_NOTE,
      buttons: [
        {
          id: "strava-prompt-skip",
          label: "Skip",
          onClick: () => this.skipCurrent(),
        },
        {
          id: "strava-prompt-upload",
          label: "Upload to Strava",
          variant: "primary",
          onClick: () => this.beginUpload(),
        },
      ],
      onDismiss: () => this.skipCurrent(),
    });
  }

  private beginUpload(): void {
    const bridge = this.bridge;
    const activity = this.current;
    if (!bridge || !activity) return;
    if (this.phase !== "ask" && this.phase !== "failed") return;
    if (!this.isConnected()) {
      this.failure = {
        message: "Strava isn't connected right now. Reconnect it in Bike Locker → Account.",
        retryable: false,
      };
      this.phase = "failed";
      this.renderFailed();
      return;
    }
    this.phase = "uploading";
    this.renderUploading();
    void this.performUpload(bridge, activity);
  }

  private retryUpload(): void {
    const bridge = this.bridge;
    const activity = this.current;
    if (!bridge || !activity || this.phase !== "failed") return;
    if (!this.isConnected()) {
      this.failure = {
        message: "Strava isn't connected right now. Reconnect it in Bike Locker → Account.",
        retryable: false,
      };
      this.renderFailed();
      return;
    }
    this.phase = "uploading";
    this.renderUploading();
    void this.performUpload(bridge, activity);
  }

  private async performUpload(
    bridge: CaferideStravaBridge,
    activity: LocalActivity,
    origin: "manual" | "auto" = "manual",
  ): Promise<void> {
    const silent = origin === "auto";
    let result: StravaActionResult | null = null;
    try {
      result = await Promise.resolve(bridge.upload(activity.id));
    } catch {
      result = null;
    }
    if (this.disposed || this.current?.id !== activity.id) return;
    if (!result || typeof result !== "object" || !("ok" in result)) {
      this.failure = {
        message: "Couldn't upload to Strava right now. Try again.",
        retryable: this.isConnected(),
      };
      this.phase = "failed";
      this.renderFailed();
      return;
    }
    if (result.state && typeof result.state === "object") {
      this.state = result.state;
    }
    if (!result.ok) {
      this.failure = {
        message: result.error.message,
        retryable: !NON_RETRYABLE_CODES.has(result.error.code) && this.isConnected(),
      };
      this.phase = "failed";
      this.renderFailed();
      return;
    }
    const upload = result.upload;
    if (upload?.status === "uploaded") {
      this.failure = null;
      if (silent) {
        this.finishAuto();
        return;
      }
      this.phase = "uploaded";
      this.renderUploaded();
      return;
    }
    if (upload?.status === "pending") {
      this.failure = null;
      if (silent) {
        this.finishAuto();
        return;
      }
      this.phase = "pending";
      this.renderPending();
      return;
    }
    if (upload?.status === "failed") {
      this.failure = {
        message: result.message ?? "Couldn't upload to Strava right now. Try again.",
        retryable: this.isConnected(),
      };
      this.phase = "failed";
      this.renderFailed();
      return;
    }
    if (typeof result.message === "string" && /already uploaded/i.test(result.message)) {
      this.failure = null;
      if (silent) {
        this.finishAuto();
        return;
      }
      this.phase = "uploaded";
      this.renderUploaded();
      return;
    }
    this.failure = {
      message: "Couldn't upload to Strava right now. Try again.",
      retryable: this.isConnected(),
    };
    this.phase = "failed";
    this.renderFailed();
  }

  private renderUploading(): void {
    this.setBusyAttribute(true);
    this.modal.open({
      title: "Upload ride to Strava?",
      body: stravaPromptRideLine(this.rideTitle),
      note: "Uploading to Strava…",
      buttons: [
        {
          id: "strava-prompt-uploading",
          label: "Uploading…",
          variant: "primary",
          onClick: () => {},
        },
      ],
    });
    const button = this.modal.el.querySelector<HTMLButtonElement>("#strava-prompt-uploading");
    if (button) button.disabled = true;
  }

  private renderUploaded(): void {
    this.setBusyAttribute(false);
    this.modal.open({
      title: "Uploaded to Strava",
      body: `“${this.rideTitle}” was uploaded to your Strava account.`,
      note: "Uploaded rides count once — skipping or closing this dialog won't upload a duplicate.",
      buttons: [
        {
          id: "strava-prompt-done",
          label: "Done",
          variant: "primary",
          onClick: () => this.done(),
        },
      ],
      onDismiss: () => this.done(),
    });
  }

  private renderPending(): void {
    this.setBusyAttribute(false);
    this.modal.open({
      title: "Strava upload queued",
      body: `“${this.rideTitle}” is waiting to upload to Strava. CafeRide will retry automatically if the connection drops.`,
      note: "Check progress any time in Bike Locker → Account or History.",
      buttons: [
        {
          id: "strava-prompt-done",
          label: "Done",
          variant: "primary",
          onClick: () => this.done(),
        },
      ],
      onDismiss: () => this.done(),
    });
  }

  private renderFailed(): void {
    this.setBusyAttribute(false);
    const failure = this.failure ?? {
      message: "Couldn't upload to Strava right now. Try again.",
      retryable: this.isConnected(),
    };
    const buttons: ModalButton[] = [
      {
        id: "strava-prompt-close",
        label: "Close",
        onClick: () => this.done(),
      },
    ];
    if (failure.retryable) {
      buttons.push({
        id: "strava-prompt-retry",
        label: "Try again",
        variant: "primary",
        onClick: () => this.retryUpload(),
      });
    }
    this.modal.open({
      title: "Couldn't upload to Strava",
      body: `“${this.rideTitle}” wasn't uploaded. ${failure.message}`,
      note: "You can also retry later from Bike Locker → History or Account.",
      buttons,
      onDismiss: () => this.done(),
    });
  }

  private setBusyAttribute(busy: boolean): void {
    const dialog = this.modal.el.querySelector(".modal");
    if (!dialog) return;
    if (busy) dialog.setAttribute("aria-busy", "true");
    else dialog.removeAttribute("aria-busy");
  }
}
