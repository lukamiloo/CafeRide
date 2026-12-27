// In-app post-ride Strava upload prompt. Opens only after a ride was saved
// successfully AND a Strava account is connected; shows Upload/Skip once per
// saved activity UUID, renders honest uploading/outcome states, never fakes a
// connection and never touches tokens. The dialog lives at document.body level
// above completion overlays so it works for natural finishes and End & Save.
import type { LocalActivity } from "../../../../desktop/electron/activity-contract";
import type {
  CaferideStravaBridge,
  StravaActionResult,
  StravaState,
} from "../../../../desktop/electron/strava-contract";
import { normalizeStravaActivityId } from "../../../../desktop/electron/strava-contract";
import { Modal, type ModalButton } from "../../components/modal";
import { rideTitle } from "../bike-locker/history-model";
import {
  STRAVA_PROMPT_NOTE,
  stravaPromptRideLine,
} from "../bike-locker/strava-model";

export type StravaPromptPhase = "closed" | "ask" | "uploading" | "uploaded" | "pending" | "failed";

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
  }

  private unsubscribe: (() => void) | null = null;

  get isOpen(): boolean {
    return this.phase !== "closed";
  }

  get currentPhase(): StravaPromptPhase {
    return this.phase;
  }

  get currentActivityId(): string | null {
    return this.current?.id ?? null;
  }

  // Called after activities:record succeeded. Prompts at most once per saved
  // ride and only while a Strava connection is active.
  async onRideSaved(activity: LocalActivity | null | undefined): Promise<void> {
    if (this.disposed || !this.bridge || !activity) return;
    const id = normalizeStravaActivityId(activity.id);
    if (!id) return;
    if (this.prompted.has(id)) return;
    await this.ensureState();
    if (this.disposed || !this.bridge) return;
    if (this.prompted.has(id)) return;
    if (!this.isConnected()) return;
    this.prompted.add(id);
    this.queue.push({ ...activity, id });
    if (this.phase === "closed") this.showNext();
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
      this.phase !== "ask" &&
      !this.isConnected()
    ) {
      this.queue = [];
      this.closeCurrent();
      return;
    }
    if (this.phase === "closed" && this.queue.length > 0 && this.isConnected()) {
      this.showNext();
    }
  }

  // Returns true when the prompt consumed Escape (caller should not also exit
  // fullscreen or close another modal).
  handleEscape(): boolean {
    if (this.phase === "closed") return false;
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

  private get rideTitle(): string {
    return this.current ? rideTitle(this.current) : "this ride";
  }

  private showNext(): void {
    if (this.disposed) return;
    while (this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next) continue;
      if (!this.isConnected()) {
        this.queue = [];
        break;
      }
      this.current = next;
      this.failure = null;
      this.phase = "ask";
      this.renderAsk();
      return;
    }
    this.current = null;
    this.phase = "closed";
    this.modal.close();
  }

  private closeCurrent(): void {
    this.current = null;
    this.failure = null;
    this.phase = "closed";
    this.modal.close();
    if (this.queue.length > 0 && this.isConnected()) this.showNext();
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
  ): Promise<void> {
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
      this.phase = "uploaded";
      this.renderUploaded();
      return;
    }
    if (upload?.status === "pending") {
      this.failure = null;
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
