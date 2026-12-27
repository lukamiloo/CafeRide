// Bike Locker → Gear view: list bikes/shoes/trainers with default badge,
// kind, brand/model, color swatch, mileage (derived from linked rides) and
// retired state; add/edit form with inline validation; quick set-default,
// retire/reactivate and inline-confirmed delete. All data flows through the
// main-process gear bridge (`window.caferide.gear`) and stays in the viewer's
// account scope (guest gear while signed out). A subtle sync strip reflects
// cloud sync state and can run Sync now while signed in.
import { loadPreferences, onPreferencesChange, type Units } from "../../app/preferences";
import { localAuthBridge } from "../../app/auth-bridge";
import { localGearBridge } from "../../app/gear-bridge";
import { localSyncBridge } from "../../app/sync-bridge";
import type { GearKind, LocalGear } from "../../../../desktop/electron/activity-contract";
import type { AuthState, CaferideAuthBridge } from "../../../../desktop/electron/auth-contract";
import type {
  CaferideGearBridge,
  GearError,
  GearSaveInput,
} from "../../../../desktop/electron/gear-contract";
import type { CaferideSyncBridge, SyncStatus } from "../../../../desktop/electron/sync-contract";
import {
  EMPTY_GEAR_ERRORS,
  GEAR_COLOR_PALETTE,
  GEAR_KIND_OPTIONS,
  UNTOUCHED_GEAR,
  applyDefaultToggle,
  applyRetiredToggle,
  gearBrandModel,
  gearDraftErrors,
  gearDraftFromGear,
  gearErrorMessage,
  gearKindLabel,
  gearMileageText,
  gearRideCountLabel,
  gearSyncModel,
  newGearDraft,
  validateGearDraft,
  type GearDraft,
  type GearFieldErrors,
  type GearTouched,
} from "./gear-model";

type GearState = "idle" | "loading" | "unavailable" | "error" | "ready";
type FormMode = "closed" | "add" | "edit";
type CardAction = "default" | "delete" | "retire";

const GEAR_ART_ICON = `
  <svg viewBox="0 0 34 24" aria-hidden="true">
    <rect x="2" y="14" width="5" height="1" fill="#4fd1c5"/>
    <rect x="1" y="15" width="1" height="5" fill="#4fd1c5"/>
    <rect x="7" y="15" width="1" height="5" fill="#4fd1c5"/>
    <rect x="2" y="20" width="5" height="1" fill="#4fd1c5"/>
    <rect x="26" y="14" width="5" height="1" fill="#4fd1c5"/>
    <rect x="25" y="15" width="1" height="5" fill="#4fd1c5"/>
    <rect x="31" y="15" width="1" height="5" fill="#4fd1c5"/>
    <rect x="26" y="20" width="5" height="1" fill="#4fd1c5"/>
    <rect x="8" y="5" width="6" height="1" fill="#f6c85f"/>
    <rect x="11" y="6" width="1" height="9" fill="#fb7185"/>
    <rect x="12" y="10" width="9" height="1" fill="#fb7185"/>
    <rect x="11" y="13" width="9" height="1" fill="#fb7185"/>
    <rect x="20" y="6" width="1" height="11" fill="#fb7185"/>
    <rect x="17" y="5" width="6" height="1" fill="#f6c85f"/>
    <rect x="25" y="10" width="2" height="1" fill="#fb7185"/>
    <rect x="26" y="11" width="1" height="4" fill="#fb7185"/>
    <rect x="16" y="11" width="2" height="1" fill="#f6c85f"/>
    <rect x="16" y="12" width="1" height="3" fill="#f6c85f"/>
    <rect x="15" y="14" width="3" height="1" fill="#4fd1c5"/>
  </svg>`;

const DESKTOP_ICON = `
  <svg viewBox="0 0 28 22" aria-hidden="true">
    <rect x="3" y="2" width="22" height="14" fill="#4fd1c5"/>
    <rect x="4" y="3" width="20" height="12" fill="#101624"/>
    <rect x="6" y="5" width="7" height="1" fill="#4fd1c5"/>
    <rect x="6" y="7" width="12" height="1" fill="#f1e4cf" opacity=".45"/>
    <rect x="6" y="9" width="9" height="1" fill="#f1e4cf" opacity=".3"/>
    <rect x="6" y="11" width="5" height="1" fill="#f6c85f"/>
    <rect x="2" y="16" width="24" height="2" fill="#4fd1c5"/>
    <rect x="1" y="18" width="26" height="1" fill="#101624"/>
    <rect x="11" y="16" width="6" height="1" fill="#101624"/>
  </svg>`;

function swatchesHtml(): string {
  const palette = GEAR_COLOR_PALETTE.map(
    (swatch) => `
      <button class="gear-swatch-btn" type="button" data-gear-color="${swatch.hex}"
        aria-pressed="false" aria-label="${swatch.label}" title="${swatch.label}"
        style="--swatch: ${swatch.hex}"></button>`,
  ).join("");
  return `
    ${palette}
    <button class="gear-swatch-btn gear-swatch-btn--none" type="button" data-gear-color=""
      aria-pressed="true" aria-label="No color" title="No color">∅</button>`;
}

function kindButtonsHtml(): string {
  return GEAR_KIND_OPTIONS.map(
    (option, index) => `
      <button type="button" data-gear-kind="${option.id}" aria-pressed="${index === 0 ? "true" : "false"}"
        class="${index === 0 ? "active" : ""}">${option.label}</button>`,
  ).join("");
}

export class GearView {
  readonly el: HTMLElement;

  private readonly bridge: CaferideGearBridge | null;
  private readonly syncBridge: CaferideSyncBridge | null;
  private readonly authBridge: CaferideAuthBridge | null;

  private readonly loadingEl: HTMLElement;
  private readonly unavailableEl: HTMLElement;
  private readonly errorEl: HTMLElement;
  private readonly errorMessageEl: HTMLElement;
  private readonly contentEl: HTMLElement;
  private readonly syncStripEl: HTMLElement;
  private readonly syncTextEl: HTMLElement;
  private readonly syncBtn: HTMLButtonElement;
  private readonly feedbackEl: HTMLElement;
  private readonly bannerEl: HTMLElement;
  private readonly emptyEl: HTMLElement;
  private readonly filledEl: HTMLElement;
  private readonly countEl: HTMLElement;
  private readonly listEl: HTMLUListElement;
  private readonly formEl: HTMLFormElement;
  private readonly formTitleEl: HTMLElement;
  private readonly formErrorEl: HTMLElement;
  private readonly nameInput: HTMLInputElement;
  private readonly nameErrorEl: HTMLElement;
  private readonly kindButtons: HTMLButtonElement[];
  private readonly brandInput: HTMLInputElement;
  private readonly brandErrorEl: HTMLElement;
  private readonly modelInput: HTMLInputElement;
  private readonly modelErrorEl: HTMLElement;
  private readonly colorInput: HTMLInputElement;
  private readonly colorErrorEl: HTMLElement;
  private readonly swatchButtons: HTMLButtonElement[];
  private readonly defaultInput: HTMLInputElement;
  private readonly retiredInput: HTMLInputElement;
  private readonly retiredErrorEl: HTMLElement;
  private readonly saveBtn: HTMLButtonElement;
  private readonly cancelBtn: HTMLButtonElement;
  private readonly addButtons: HTMLButtonElement[];

  private state: GearState = "idle";
  private gear: LocalGear[] = [];
  private loaded = false;
  private loadSeq = 0;
  private loadError: string | null = null;

  private formMode: FormMode = "closed";
  private editingId: string | null = null;
  private draft: GearDraft = newGearDraft(true);
  private errors: GearFieldErrors = { ...EMPTY_GEAR_ERRORS };
  private touched: GearTouched = { ...UNTOUCHED_GEAR };
  private saving = false;
  private saveError: string | null = null;

  private busyCard: { id: string; action: CardAction } | null = null;
  private pendingDeleteId: string | null = null;
  private feedback: string | null = null;
  private actionError: string | null = null;

  private units: Units = loadPreferences().units;
  private syncStatus: SyncStatus | null = null;
  private authState: AuthState | null = null;
  private authKnown = false;
  private syncRequestBusy = false;
  private syncRequestError: string | null = null;

  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "gear";
    this.el.innerHTML = `
      <div class="locker-state gear-loading" data-gear-view="loading" role="status">
        <span class="locker-spinner" aria-hidden="true"></span>
        <p>Loading your gear…</p>
      </div>

      <div class="locker-state gear-unavailable" data-gear-view="unavailable" hidden>
        <span class="locker-state-art" aria-hidden="true">${DESKTOP_ICON}</span>
        <h2>Gear lives in the desktop app</h2>
        <p>Add your bikes, shoes and trainers in the desktop app to track their mileage and link them to new rides.</p>
      </div>

      <div class="locker-state gear-error" data-gear-view="error" hidden>
        <span class="locker-state-badge is-error" aria-hidden="true">!</span>
        <h2>Couldn't load your gear</h2>
        <p data-gear-error-message></p>
        <div class="locker-state-actions">
          <button class="primary" type="button" data-gear-action="retry">Try again</button>
        </div>
      </div>

      <div class="gear-content" data-gear-view="content" hidden>
        <div class="history-sync gear-sync" data-gear-sync data-sync-tone="local" hidden>
          <span class="history-sync-dot" aria-hidden="true"></span>
          <span class="history-sync-text" data-gear-sync-text role="status" aria-live="polite"></span>
          <button class="locker-btn history-sync-btn gear-sync-btn" type="button" data-gear-action="sync" hidden>Sync now</button>
        </div>
        <p class="gear-feedback" data-gear-feedback role="status" aria-live="polite"></p>
        <div class="error-banner gear-banner" data-gear-banner role="alert" hidden></div>

        <div class="locker-card gear-empty" data-gear-empty hidden>
          <span class="history-empty-art" aria-hidden="true">${GEAR_ART_ICON}</span>
          <h2>No gear yet</h2>
          <p>Add your bike, shoes or trainer to track its mileage and link it to new rides automatically.</p>
          <div class="locker-state-actions">
            <button class="primary" type="button" data-gear-action="add">Add gear</button>
          </div>
        </div>

        <form class="locker-card gear-form" data-gear-form novalidate hidden>
          <header class="locker-card-head">
            <h2 data-gear-form-title>Add gear</h2>
            <p>Saved in your Bike Locker. New rides use your default gear.</p>
          </header>
          <p class="error-banner gear-form-banner" data-gear-form-error role="alert" hidden></p>
          <div class="gear-form-grid">
            <div class="gear-field gear-field--wide">
              <label for="locker-gear-name">Name</label>
              <input id="locker-gear-name" class="locker-text" type="text" maxlength="80"
                placeholder="e.g. Gravel Bike" autocomplete="off" spellcheck="false"
                aria-describedby="locker-gear-name-error locker-gear-form-error" />
              <p class="locker-error" id="locker-gear-name-error" role="alert" hidden></p>
            </div>
            <div class="gear-field gear-field--wide">
              <span id="locker-gear-kind-label" class="gear-field-title">Kind</span>
              <div class="locker-seg gear-kinds" role="group" aria-labelledby="locker-gear-kind-label" data-gear-kinds>
                ${kindButtonsHtml()}
              </div>
            </div>
            <div class="gear-field">
              <label for="locker-gear-brand">Brand <span class="gear-optional">optional</span></label>
              <input id="locker-gear-brand" class="locker-text" type="text" maxlength="60"
                placeholder="e.g. Canyon" autocomplete="off" spellcheck="false"
                aria-describedby="locker-gear-brand-error" />
              <p class="locker-error" id="locker-gear-brand-error" role="alert" hidden></p>
            </div>
            <div class="gear-field">
              <label for="locker-gear-model">Model <span class="gear-optional">optional</span></label>
              <input id="locker-gear-model" class="locker-text" type="text" maxlength="60"
                placeholder="e.g. Grail" autocomplete="off" spellcheck="false"
                aria-describedby="locker-gear-model-error" />
              <p class="locker-error" id="locker-gear-model-error" role="alert" hidden></p>
            </div>
            <div class="gear-field gear-field--wide">
              <label for="locker-gear-color">Color <span class="gear-optional">optional</span></label>
              <div class="gear-swatches" role="group" aria-label="Color swatches" data-gear-swatches>
                ${swatchesHtml()}
              </div>
              <input id="locker-gear-color" class="locker-text gear-color-input" type="text" maxlength="7"
                placeholder="#4fd1c5" autocomplete="off" spellcheck="false"
                aria-describedby="locker-gear-color-hint locker-gear-color-error" />
              <span id="locker-gear-color-hint" class="gear-hint">Pick a swatch or type a hex color.</span>
              <p class="locker-error" id="locker-gear-color-error" role="alert" hidden></p>
            </div>
          </div>
          <div class="gear-toggles">
            <label class="gear-check">
              <input id="locker-gear-default" type="checkbox" data-gear-default />
              <span><strong>Default gear</strong><small>Used automatically for new rides.</small></span>
            </label>
            <label class="gear-check">
              <input id="locker-gear-retired" type="checkbox" data-gear-retired />
              <span><strong>Retired</strong><small>Stays in your locker but is hidden from new rides.</small></span>
            </label>
          </div>
          <p class="locker-error gear-retired-error" data-gear-retired-error role="alert" hidden></p>
          <div class="gear-form-foot">
            <button class="locker-btn" type="button" data-gear-action="cancel">Cancel</button>
            <button class="primary" type="submit" data-gear-action="save">Save gear</button>
          </div>
        </form>

        <div class="gear-filled" data-gear-filled hidden>
          <div class="gear-toolbar">
            <div class="gear-toolbar-text">
              <h2>Your gear</h2>
              <p data-gear-count></p>
            </div>
            <button class="primary gear-add-btn" type="button" data-gear-action="add">Add gear</button>
          </div>
          <ul class="gear-list" data-gear-list></ul>
        </div>
      </div>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.loadingEl = q('[data-gear-view="loading"]');
    this.unavailableEl = q('[data-gear-view="unavailable"]');
    this.errorEl = q('[data-gear-view="error"]');
    this.errorMessageEl = q("[data-gear-error-message]");
    this.contentEl = q('[data-gear-view="content"]');
    this.syncStripEl = q("[data-gear-sync]");
    this.syncTextEl = q("[data-gear-sync-text]");
    this.syncBtn = q<HTMLButtonElement>('[data-gear-action="sync"]');
    this.feedbackEl = q("[data-gear-feedback]");
    this.bannerEl = q("[data-gear-banner]");
    this.emptyEl = q("[data-gear-empty]");
    this.filledEl = q("[data-gear-filled]");
    this.countEl = q("[data-gear-count]");
    this.listEl = q<HTMLUListElement>("[data-gear-list]");
    this.formEl = q<HTMLFormElement>("[data-gear-form]");
    this.formTitleEl = q("[data-gear-form-title]");
    this.formErrorEl = q("[data-gear-form-error]");
    this.nameInput = q<HTMLInputElement>("#locker-gear-name");
    this.nameErrorEl = q("#locker-gear-name-error");
    this.kindButtons = [...this.el.querySelectorAll<HTMLButtonElement>("[data-gear-kind]")];
    this.brandInput = q<HTMLInputElement>("#locker-gear-brand");
    this.brandErrorEl = q("#locker-gear-brand-error");
    this.modelInput = q<HTMLInputElement>("#locker-gear-model");
    this.modelErrorEl = q("#locker-gear-model-error");
    this.colorInput = q<HTMLInputElement>("#locker-gear-color");
    this.colorErrorEl = q("#locker-gear-color-error");
    this.swatchButtons = [...this.el.querySelectorAll<HTMLButtonElement>("[data-gear-color]")];
    this.defaultInput = q<HTMLInputElement>("[data-gear-default]");
    this.retiredInput = q<HTMLInputElement>("[data-gear-retired]");
    this.retiredErrorEl = q("[data-gear-retired-error]");
    this.saveBtn = q<HTMLButtonElement>('[data-gear-action="save"]');
    this.cancelBtn = q<HTMLButtonElement>('[data-gear-action="cancel"]');
    this.addButtons = [...this.el.querySelectorAll<HTMLButtonElement>('[data-gear-action="add"]')];

    const onRetry = (): void => {
      void this.refresh();
    };
    const onSyncNow = (): void => {
      void this.runSyncNow();
    };
    const onAdd = (): void => this.openAdd();
    const onCancel = (): void => this.closeForm();
    const onSubmit = (ev: SubmitEvent): void => {
      ev.preventDefault();
      void this.save();
    };
    const onNameInput = (): void => {
      this.draft = { ...this.draft, name: this.nameInput.value };
      this.afterEdit();
    };
    const onNameBlur = (): void => {
      this.touched = { ...this.touched, name: true };
      this.syncErrors();
    };
    const onBrandInput = (): void => {
      this.draft = { ...this.draft, brand: this.brandInput.value };
      this.afterEdit();
    };
    const onBrandBlur = (): void => {
      this.touched = { ...this.touched, brand: true };
      this.syncErrors();
    };
    const onModelInput = (): void => {
      this.draft = { ...this.draft, model: this.modelInput.value };
      this.afterEdit();
    };
    const onModelBlur = (): void => {
      this.touched = { ...this.touched, model: true };
      this.syncErrors();
    };
    const onColorInput = (): void => {
      this.draft = { ...this.draft, color: this.colorInput.value };
      const normalized = this.draft.color.trim().toLowerCase();
      for (const btn of this.swatchButtons) {
        btn.setAttribute("aria-pressed", String(btn.dataset.gearColor === normalized));
      }
      this.afterEdit();
    };
    const onColorBlur = (): void => {
      this.touched = { ...this.touched, color: true };
      this.syncErrors();
    };
    const onDefaultChange = (): void => {
      this.draft = applyDefaultToggle(this.draft, this.defaultInput.checked);
      this.applyDraftToToggles();
      this.syncErrors();
      this.afterEdit();
    };
    const onRetiredChange = (): void => {
      this.touched = { ...this.touched, retired: true };
      this.draft = applyRetiredToggle(this.draft, this.retiredInput.checked);
      this.applyDraftToToggles();
      this.syncErrors();
      this.afterEdit();
    };
    const onSwatchClick = (ev: MouseEvent): void => {
      const btn = (ev.currentTarget as HTMLElement | null) ?? null;
      if (!btn) return;
      const color = btn.dataset.gearColor ?? "";
      this.draft = { ...this.draft, color };
      this.colorInput.value = color;
      for (const other of this.swatchButtons) {
        other.setAttribute("aria-pressed", String(other.dataset.gearColor === color));
      }
      this.touched = { ...this.touched, color: true };
      this.afterEdit();
    };
    for (const btn of this.kindButtons) {
      const handler = (): void => {
        const kind = btn.dataset.gearKind;
        if (kind !== "bike" && kind !== "shoes" && kind !== "trainer" && kind !== "other") return;
        this.draft = { ...this.draft, kind: kind as GearKind };
        this.applyDraftToKind();
        this.afterEdit();
      };
      btn.addEventListener("click", handler);
      this.disposers.push(() => btn.removeEventListener("click", handler));
    }
    for (const btn of this.swatchButtons) {
      btn.addEventListener("click", onSwatchClick);
      this.disposers.push(() => btn.removeEventListener("click", onSwatchClick));
    }

    const retryBtn = q<HTMLButtonElement>('[data-gear-action="retry"]');
    retryBtn.addEventListener("click", onRetry);
    this.syncBtn.addEventListener("click", onSyncNow);
    for (const btn of this.addButtons) btn.addEventListener("click", onAdd);
    this.cancelBtn.addEventListener("click", onCancel);
    this.formEl.addEventListener("submit", onSubmit);
    this.nameInput.addEventListener("input", onNameInput);
    this.nameInput.addEventListener("blur", onNameBlur);
    this.brandInput.addEventListener("input", onBrandInput);
    this.brandInput.addEventListener("blur", onBrandBlur);
    this.modelInput.addEventListener("input", onModelInput);
    this.modelInput.addEventListener("blur", onModelBlur);
    this.colorInput.addEventListener("input", onColorInput);
    this.colorInput.addEventListener("blur", onColorBlur);
    this.defaultInput.addEventListener("change", onDefaultChange);
    this.retiredInput.addEventListener("change", onRetiredChange);
    this.disposers.push(() => {
      retryBtn.removeEventListener("click", onRetry);
      this.syncBtn.removeEventListener("click", onSyncNow);
      for (const btn of this.addButtons) btn.removeEventListener("click", onAdd);
      this.cancelBtn.removeEventListener("click", onCancel);
      this.formEl.removeEventListener("submit", onSubmit);
      this.nameInput.removeEventListener("input", onNameInput);
      this.nameInput.removeEventListener("blur", onNameBlur);
      this.brandInput.removeEventListener("input", onBrandInput);
      this.brandInput.removeEventListener("blur", onBrandBlur);
      this.modelInput.removeEventListener("input", onModelInput);
      this.modelInput.removeEventListener("blur", onModelBlur);
      this.colorInput.removeEventListener("input", onColorInput);
      this.colorInput.removeEventListener("blur", onColorBlur);
      this.defaultInput.removeEventListener("change", onDefaultChange);
      this.retiredInput.removeEventListener("change", onRetiredChange);
    });

    const onListClick = (ev: MouseEvent): void => {
      this.handleListClick(ev);
    };
    this.listEl.addEventListener("click", onListClick);
    this.disposers.push(() => this.listEl.removeEventListener("click", onListClick));

    this.disposers.push(
      onPreferencesChange((prefs) => {
        if (prefs.units === this.units) return;
        this.units = prefs.units;
        if (this.state === "ready") this.renderList();
      }),
    );

    this.bridge = localGearBridge();
    this.syncBridge = localSyncBridge();
    this.authBridge = localAuthBridge();
    this.subscribeSync();
    this.subscribeAuth();
    this.renderState();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.loadSeq += 1;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  // Called when the Gear tab is selected or the Bike Locker screen is shown.
  // Reloads list + live mileage (a ride may have been recorded or synced).
  onShow(): void {
    if (this.disposed) return;
    if (this.saving) return;
    void this.refresh();
  }

  // ---- Subscriptions ---------------------------------------------------------

  private subscribeSync(): void {
    const bridge = this.syncBridge;
    if (!bridge) return;
    try {
      const unsubscribe = bridge.onChange((status) => this.handleSyncStatus(status));
      if (typeof unsubscribe === "function") this.disposers.push(unsubscribe);
    } catch {
      // Fall back to the one-shot status read below.
    }
    try {
      void Promise.resolve(bridge.getStatus())
        .then((status) => {
          if (!this.disposed) this.handleSyncStatus(status, true);
        })
        .catch(() => {
          // Sync status is non-fatal; keep the last known state.
        });
    } catch {
      // Keep the local copy.
    }
  }

  private subscribeAuth(): void {
    const bridge = this.authBridge;
    if (!bridge) return;
    try {
      const unsubscribe = bridge.onChange((state) => this.handleAuthState(state));
      if (typeof unsubscribe === "function") this.disposers.push(unsubscribe);
    } catch {
      // Fall back to the one-shot state read below.
    }
    try {
      void Promise.resolve(bridge.getState())
        .then((state) => {
          if (!this.disposed) this.handleAuthState(state);
        })
        .catch(() => {
          // Keep the last known scope.
        });
    } catch {
      // Keep the last known scope.
    }
  }

  private handleSyncStatus(status: SyncStatus, initial = false): void {
    if (this.disposed || !status || typeof status !== "object") return;
    const previous = this.syncStatus;
    this.syncStatus = status;
    this.renderSyncStrip();
    // A background/retry/manual pass just finished: reload so newly synced
    // gear, defaults and derived mileage appear without a restart.
    if (!initial && previous && previous.state === "syncing" && status.state !== "syncing") {
      if (!this.saving) void this.refresh();
    }
  }

  private handleAuthState(state: AuthState): void {
    if (this.disposed || !state || typeof state !== "object") return;
    const previous = this.authState;
    const wasSignedIn = previous?.status === "signed_in";
    const wasUserId = previous?.user?.id ?? null;
    const signedIn = state.status === "signed_in";
    const userId = state.user?.id ?? null;
    this.authState = state;
    this.renderSyncStrip();
    if (this.authKnown && (wasSignedIn !== signedIn || wasUserId !== userId)) {
      // Account scope changed: drop drafts/confirmation from the previous
      // scope and reload the viewer's own gear.
      if (!this.saving) {
        this.closeForm(true);
        this.pendingDeleteId = null;
        this.busyCard = null;
        this.feedback = null;
        this.actionError = null;
        this.renderAll();
        void this.refresh();
      }
    }
    this.authKnown = true;
  }

  private isSignedIn(): boolean {
    if (this.authState) return this.authState.status === "signed_in";
    return this.syncStatus?.signedIn ?? false;
  }

  private renderSyncStrip(): void {
    if (this.state !== "ready") {
      this.syncStripEl.hidden = true;
      return;
    }
    const model = gearSyncModel({
      status: this.syncStatus,
      signedIn: this.isSignedIn(),
      hasSyncBridge: this.syncBridge !== null,
      requestBusy: this.syncRequestBusy,
      requestError: this.syncRequestError,
      nowMs: Date.now(),
    });
    this.syncStripEl.hidden = false;
    this.syncStripEl.dataset.syncTone = model.tone;
    this.syncTextEl.textContent = model.text;
    this.syncBtn.hidden = !model.showAction;
    this.syncBtn.disabled = model.actionDisabled;
    this.syncBtn.textContent = model.actionLabel;
    this.syncBtn.setAttribute("aria-busy", String(model.busy));
  }

  private async runSyncNow(): Promise<void> {
    const bridge = this.syncBridge;
    if (!bridge || this.syncRequestBusy || !this.isSignedIn()) return;
    this.syncRequestBusy = true;
    this.syncRequestError = null;
    this.renderSyncStrip();
    let failed = false;
    try {
      const status = await Promise.resolve(bridge.syncNow());
      if (this.disposed) return;
      if (status && typeof status === "object") this.syncStatus = status;
    } catch {
      failed = true;
    }
    if (this.disposed) return;
    this.syncRequestBusy = false;
    if (failed) this.syncRequestError = "Couldn't sync right now. Try again.";
    this.renderSyncStrip();
    if (!failed) await this.refresh();
  }

  // ---- Loading / state -------------------------------------------------------

  async refresh(): Promise<void> {
    if (this.disposed) return;
    const bridge = this.bridge;
    if (!bridge) {
      this.state = "unavailable";
      this.renderState();
      return;
    }
    const seq = ++this.loadSeq;
    if (!this.loaded) {
      this.state = "loading";
      this.renderState();
    }
    let result: Awaited<ReturnType<CaferideGearBridge["list"]>> | null = null;
    try {
      result = await Promise.resolve(bridge.list());
    } catch {
      result = null;
    }
    if (this.disposed || seq !== this.loadSeq) return;
    if (!result || !result.ok) {
      const message = result && !result.ok
        ? gearErrorMessage(result.error, "Gear couldn't be read. Your gear is still on this computer.")
        : "Gear couldn't be read. Your gear is still on this computer.";
      if (this.loaded) {
        // Keep showing the loaded list; surface the refresh failure as a banner.
        this.actionError = message;
        this.state = "ready";
        this.renderAll();
      } else {
        this.loadError = message;
        this.state = "error";
        this.renderState();
      }
      return;
    }
    this.loaded = true;
    this.state = "ready";
    this.gear = Array.isArray(result.gear) ? result.gear : [];
    this.loadError = null;
    if (this.pendingDeleteId !== null && !this.gear.some((g) => g.id === this.pendingDeleteId)) {
      this.pendingDeleteId = null;
    }
    if (
      this.formMode === "edit" &&
      this.editingId !== null &&
      !this.gear.some((g) => g.id === this.editingId)
    ) {
      this.closeForm(true);
    }
    this.renderState();
    this.renderAll();
  }

  private renderState(): void {
    const visible: GearState = this.state === "idle" ? "loading" : this.state;
    this.loadingEl.hidden = visible !== "loading";
    this.unavailableEl.hidden = visible !== "unavailable";
    this.errorEl.hidden = visible !== "error";
    this.contentEl.hidden = visible !== "ready";
    if (visible === "error") {
      this.errorMessageEl.textContent =
        this.loadError && this.loadError.trim().length > 0
          ? this.loadError
          : "Gear couldn't be read. Your gear is still on this computer.";
    }
  }

  private renderAll(): void {
    if (this.state !== "ready") {
      this.renderSyncStrip();
      return;
    }
    this.renderSyncStrip();
    this.renderFeedback();
    this.renderForm();
    this.renderList();
  }

  private renderFeedback(): void {
    this.feedbackEl.textContent = this.feedback ?? "";
    this.bannerEl.hidden = this.actionError === null;
    this.bannerEl.textContent = this.actionError ?? "";
  }

  private clearMessages(): void {
    this.feedback = null;
    this.actionError = null;
  }

  // ---- Form ------------------------------------------------------------------

  private hasActiveDefault(): boolean {
    return this.gear.some((gear) => gear.isDefault && gear.retiredAt === null);
  }

  private openAdd(): void {
    if (this.saving || this.bridge === null) return;
    this.clearMessages();
    this.pendingDeleteId = null;
    this.formMode = "add";
    this.editingId = null;
    this.draft = newGearDraft(this.hasActiveDefault());
    this.errors = { ...EMPTY_GEAR_ERRORS };
    this.touched = { ...UNTOUCHED_GEAR };
    this.saveError = null;
    this.renderAll();
    this.nameInput.focus();
  }

  private openEdit(gear: LocalGear): void {
    if (this.saving || this.bridge === null) return;
    this.clearMessages();
    this.pendingDeleteId = null;
    this.formMode = "edit";
    this.editingId = gear.id;
    this.draft = gearDraftFromGear(gear);
    this.errors = { ...EMPTY_GEAR_ERRORS };
    this.touched = { ...UNTOUCHED_GEAR };
    this.saveError = null;
    this.renderAll();
    this.nameInput.focus();
  }

  private closeForm(silent = false): void {
    if (this.saving) return;
    this.formMode = "closed";
    this.editingId = null;
    this.saveError = null;
    this.errors = { ...EMPTY_GEAR_ERRORS };
    this.touched = { ...UNTOUCHED_GEAR };
    if (silent) return;
    this.renderAll();
  }

  private renderForm(): void {
    const open = this.formMode !== "closed";
    this.formEl.hidden = !open;
    if (!open) {
      this.formEl.setAttribute("aria-busy", "false");
      return;
    }
    this.formTitleEl.textContent = this.formMode === "edit" ? "Edit gear" : "Add gear";
    this.formEl.setAttribute("aria-busy", String(this.saving));
    this.formErrorEl.hidden = this.saveError === null;
    this.formErrorEl.textContent = this.saveError ?? "";
    this.applyDraftToInputs();
    this.applyDraftToKind();
    this.applyDraftToToggles();
    this.applyDraftToSwatches();
    this.renderErrors();
    const disabled = this.saving;
    this.nameInput.disabled = disabled;
    this.brandInput.disabled = disabled;
    this.modelInput.disabled = disabled;
    this.colorInput.disabled = disabled;
    this.defaultInput.disabled = disabled;
    this.retiredInput.disabled = disabled;
    for (const btn of this.kindButtons) btn.disabled = disabled;
    for (const btn of this.swatchButtons) btn.disabled = disabled;
    this.cancelBtn.disabled = disabled;
    this.saveBtn.disabled = disabled;
    this.saveBtn.setAttribute("aria-busy", String(disabled));
    this.saveBtn.textContent = disabled
      ? "Saving…"
      : this.formMode === "edit"
        ? "Save changes"
        : "Save gear";
  }

  private applyDraftToInputs(): void {
    if (this.nameInput.value !== this.draft.name) this.nameInput.value = this.draft.name;
    if (this.brandInput.value !== this.draft.brand) this.brandInput.value = this.draft.brand;
    if (this.modelInput.value !== this.draft.model) this.modelInput.value = this.draft.model;
    if (this.colorInput.value !== this.draft.color) this.colorInput.value = this.draft.color;
  }

  private applyDraftToKind(): void {
    for (const btn of this.kindButtons) {
      const active = btn.dataset.gearKind === this.draft.kind;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
  }

  private applyDraftToToggles(): void {
    this.defaultInput.checked = this.draft.isDefault;
    this.retiredInput.checked = this.draft.retired;
  }

  private applyDraftToSwatches(): void {
    const normalized = this.draft.color.trim().toLowerCase();
    for (const btn of this.swatchButtons) {
      btn.setAttribute("aria-pressed", String(btn.dataset.gearColor === normalized));
    }
  }

  private renderErrors(): void {
    this.applyFieldError(this.nameInput, this.nameErrorEl, this.touched.name ? this.errors.name : null);
    this.applyFieldError(this.brandInput, this.brandErrorEl, this.touched.brand ? this.errors.brand : null);
    this.applyFieldError(this.modelInput, this.modelErrorEl, this.touched.model ? this.errors.model : null);
    this.applyFieldError(this.colorInput, this.colorErrorEl, this.touched.color ? this.errors.color : null);
    const retiredError = this.touched.retired ? this.errors.retired : null;
    this.retiredErrorEl.hidden = retiredError === null;
    this.retiredErrorEl.textContent = retiredError ?? "";
  }

  private applyFieldError(input: HTMLInputElement, errorEl: HTMLElement, message: string | null): void {
    errorEl.hidden = message === null;
    errorEl.textContent = message ?? "";
    if (message === null) input.removeAttribute("aria-invalid");
    else input.setAttribute("aria-invalid", "true");
  }

  private syncErrors(): void {
    this.errors = gearDraftErrors(this.draft);
    this.renderErrors();
  }

  private afterEdit(): void {
    this.errors = gearDraftErrors(this.draft);
    this.renderErrors();
    if (this.saveError !== null) {
      this.saveError = null;
      this.formErrorEl.hidden = true;
      this.formErrorEl.textContent = "";
    }
  }

  private async save(): Promise<void> {
    const bridge = this.bridge;
    if (!bridge || this.saving) return;
    this.touched = { name: true, brand: true, model: true, color: true, retired: true };
    const validation = validateGearDraft(this.draft, this.formMode === "edit" ? this.editingId : null);
    if (!validation.ok) {
      this.errors = validation.errors;
      this.renderErrors();
      if (validation.errors.name) this.nameInput.focus();
      else if (validation.errors.brand) this.brandInput.focus();
      else if (validation.errors.model) this.modelInput.focus();
      else if (validation.errors.color) this.colorInput.focus();
      return;
    }
    const { input } = validation;
    const editingId = this.editingId;
    this.saving = true;
    this.saveError = null;
    this.renderForm();
    let error: GearError | null = null;
    try {
      const result = await Promise.resolve(bridge.save(input));
      if (this.disposed) return;
      if (!result || !result.ok) {
        error = result && !result.ok ? result.error : { code: "storage_error", message: "Gear couldn't be saved." };
      }
    } catch {
      error = { code: "storage_error", message: "Gear couldn't be saved." };
    }
    if (this.disposed) return;
    this.saving = false;
    if (error !== null) {
      this.saveError = gearErrorMessage(error, "Gear couldn't be saved. Try again.");
      this.renderForm();
      return;
    }
    const label = input.name;
    this.formMode = "closed";
    this.editingId = null;
    this.errors = { ...EMPTY_GEAR_ERRORS };
    this.touched = { ...UNTOUCHED_GEAR };
    this.clearMessages();
    this.feedback = editingId !== null ? `Saved changes to “${label}”.` : `Added “${label}”.`;
    this.renderAll();
    await this.refresh();
  }

  // ---- List / card actions ---------------------------------------------------

  private renderList(): void {
    const formOpen = this.formMode !== "closed";
    const hasGear = this.gear.length > 0;
    this.emptyEl.hidden = hasGear || formOpen;
    this.filledEl.hidden = !hasGear;
    if (!hasGear) {
      this.listEl.replaceChildren();
      this.countEl.textContent = "";
      return;
    }
    const defaultGear = this.gear.find((gear) => gear.isDefault && gear.retiredAt === null);
    const activeCount = this.gear.filter((gear) => gear.retiredAt === null).length;
    const parts = [`${activeCount} active`];
    if (defaultGear) parts.push(`default: ${defaultGear.name}`);
    this.countEl.textContent = parts.join(" · ");

    const fragment = document.createDocumentFragment();
    for (const gear of this.gear) fragment.appendChild(this.buildGearCard(gear));
    this.listEl.replaceChildren(fragment);
  }

  private buildGearCard(gear: LocalGear): HTMLLIElement {
    const item = document.createElement("li");
    const retired = gear.retiredAt !== null;
    item.className = `gear-card${retired ? " is-retired" : ""}${gear.isDefault ? " is-default" : ""}`;
    item.dataset.gearId = gear.id;
    item.dataset.kind = gear.kind;
    const busy = this.busyCard?.id === gear.id ? this.busyCard.action : null;
    item.setAttribute("aria-busy", String(busy !== null));
    const locked = this.saving || this.busyCard !== null;

    const head = document.createElement("div");
    head.className = "gear-card-head";

    const swatch = document.createElement("span");
    swatch.className = "gear-swatch";
    swatch.setAttribute("aria-hidden", "true");
    if (gear.color) swatch.style.background = gear.color;
    else swatch.classList.add("is-none");

    const titleWrap = document.createElement("div");
    titleWrap.className = "gear-card-title";
    const name = document.createElement("h3");
    name.className = "gear-name";
    name.textContent = gear.name;

    const badges = document.createElement("div");
    badges.className = "gear-badges";
    const kindBadge = document.createElement("span");
    kindBadge.className = "gear-kind";
    kindBadge.dataset.kind = gear.kind;
    kindBadge.textContent = gearKindLabel(gear.kind);
    badges.appendChild(kindBadge);
    if (gear.isDefault && !retired) {
      const defaultBadge = document.createElement("span");
      defaultBadge.className = "gear-badge gear-badge--default";
      defaultBadge.textContent = "Default";
      badges.appendChild(defaultBadge);
    }
    if (retired) {
      const retiredBadge = document.createElement("span");
      retiredBadge.className = "gear-badge gear-badge--retired";
      retiredBadge.textContent = "Retired";
      badges.appendChild(retiredBadge);
    }
    titleWrap.append(name, badges);

    const mileage = document.createElement("div");
    mileage.className = "gear-mileage";
    const mileageValue = document.createElement("span");
    mileageValue.className = "gear-mileage-value";
    mileageValue.dataset.gearMileage = "true";
    mileageValue.textContent = gearMileageText(gear, this.units, 1);
    const mileageLabel = document.createElement("span");
    mileageLabel.className = "gear-mileage-label";
    mileageLabel.textContent = gearRideCountLabel(gear.rideCount);
    mileage.append(mileageValue, mileageLabel);

    head.append(swatch, titleWrap, mileage);
    item.appendChild(head);

    const metaText = gearBrandModel(gear);
    if (metaText.length > 0) {
      const meta = document.createElement("p");
      meta.className = "gear-meta";
      meta.textContent = metaText;
      item.appendChild(meta);
    }

    const actions = document.createElement("div");
    actions.className = "gear-actions";

    type CardActionButton = CardAction | "edit" | "toggle-retired" | "confirm-delete" | "cancel-delete";
    const actionButton = (action: CardActionButton, label: string, extraClass = ""): HTMLButtonElement => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `locker-btn gear-action${extraClass}`;
      btn.dataset.gearAction = action;
      btn.textContent = label;
      btn.disabled = locked;
      return btn;
    };

    const editBtn = actionButton("edit", "Edit");
    editBtn.disabled = locked || busy !== null;
    actions.appendChild(editBtn);

    if (!retired && !gear.isDefault) {
      const defaultBtn = actionButton("default", busy === "default" ? "Setting…" : "Set default", " gear-action--accent");
      actions.appendChild(defaultBtn);
    }
    const retireLabel = retired
      ? busy === "retire" ? "Reactivating…" : "Reactivate"
      : busy === "retire" ? "Retiring…" : "Retire";
    actions.appendChild(actionButton("toggle-retired", retireLabel));
    const deleteBtn = actionButton("delete", busy === "delete" ? "Deleting…" : "Delete", " gear-action--danger");
    actions.appendChild(deleteBtn);
    item.appendChild(actions);

    if (this.pendingDeleteId === gear.id) {
      const confirm = document.createElement("div");
      confirm.className = "gear-confirm";
      confirm.dataset.gearConfirm = "true";
      const copy = document.createElement("p");
      copy.textContent = `Delete “${gear.name}”? Rides stay in History without a gear link.`;
      const confirmBtn = actionButton("confirm-delete", busy === "delete" ? "Deleting…" : "Delete gear", " gear-action--danger");
      const cancelBtn = actionButton("cancel-delete", "Cancel");
      confirm.append(copy, confirmBtn, cancelBtn);
      item.appendChild(confirm);
    }
    return item;
  }

  private handleListClick(ev: MouseEvent): void {
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    const actionEl = target.closest<HTMLElement>("[data-gear-action]");
    if (!actionEl || actionEl.hasAttribute("disabled")) return;
    const action = actionEl.dataset.gearAction;
    const item = actionEl.closest<HTMLElement>(".gear-card");
    const id = item?.dataset.gearId;
    if (!action || !id) return;
    if (action === "cancel-delete") {
      this.pendingDeleteId = null;
      this.renderList();
      return;
    }
    if (action === "delete") {
      if (this.busyCard !== null || this.saving) return;
      this.pendingDeleteId = id;
      this.clearMessages();
      this.renderAll();
      this.listEl.querySelector<HTMLButtonElement>('[data-gear-action="confirm-delete"]')?.focus();
      return;
    }
    if (action === "confirm-delete") {
      void this.removeGear(id);
      return;
    }
    const gear = this.gear.find((entry) => entry.id === id);
    if (!gear) return;
    if (action === "edit") this.openEdit(gear);
    else if (action === "default") void this.setDefault(gear);
    else if (action === "toggle-retired") void this.toggleRetired(gear);
  }

  private async setDefault(gear: LocalGear): Promise<void> {
    const bridge = this.bridge;
    if (!bridge || this.busyCard !== null || this.saving) return;
    this.clearMessages();
    this.pendingDeleteId = null;
    this.busyCard = { id: gear.id, action: "default" };
    this.renderAll();
    let error: GearError | null = null;
    try {
      const result = await Promise.resolve(bridge.setDefault(gear.id));
      if (this.disposed) return;
      if (!result || !result.ok) {
        error = result && !result.ok ? result.error : { code: "storage_error", message: "Default gear couldn't be updated." };
      }
    } catch {
      error = { code: "storage_error", message: "Default gear couldn't be updated." };
    }
    if (this.disposed) return;
    this.busyCard = null;
    if (error !== null) {
      this.actionError = gearErrorMessage(error, "Default gear couldn't be updated. Try again.");
      this.renderAll();
      return;
    }
    this.feedback = `“${gear.name}” is now your default gear. New rides will use it.`;
    this.renderAll();
    await this.refresh();
  }

  private async toggleRetired(gear: LocalGear): Promise<void> {
    const bridge = this.bridge;
    if (!bridge || this.busyCard !== null || this.saving) return;
    this.clearMessages();
    this.pendingDeleteId = null;
    const retiring = gear.retiredAt === null;
    this.busyCard = { id: gear.id, action: "retire" };
    this.renderAll();
    const input: GearSaveInput = {
      id: gear.id,
      name: gear.name,
      kind: gear.kind,
      brand: gear.brand,
      model: gear.model,
      color: gear.color,
      isDefault: retiring ? false : gear.isDefault,
      retired: retiring,
    };
    let error: GearError | null = null;
    try {
      const result = await Promise.resolve(bridge.save(input));
      if (this.disposed) return;
      if (!result || !result.ok) {
        error = result && !result.ok ? result.error : { code: "storage_error", message: "Gear couldn't be updated." };
      }
    } catch {
      error = { code: "storage_error", message: "Gear couldn't be updated." };
    }
    if (this.disposed) return;
    this.busyCard = null;
    if (error !== null) {
      this.actionError = gearErrorMessage(error, "Gear couldn't be updated. Try again.");
      this.renderAll();
      return;
    }
    this.feedback = retiring
      ? `“${gear.name}” retired. It stays in your locker but new rides won't use it.`
      : `“${gear.name}” is active again.`;
    this.renderAll();
    await this.refresh();
  }

  private async removeGear(id: string): Promise<void> {
    const bridge = this.bridge;
    if (!bridge || this.busyCard !== null || this.saving) return;
    const gear = this.gear.find((entry) => entry.id === id);
    this.clearMessages();
    this.busyCard = { id, action: "delete" };
    this.renderAll();
    let error: GearError | null = null;
    try {
      const result = await Promise.resolve(bridge.remove(id));
      if (this.disposed) return;
      if (!result || !result.ok) {
        error = result && !result.ok ? result.error : { code: "storage_error", message: "Gear couldn't be deleted." };
      }
    } catch {
      error = { code: "storage_error", message: "Gear couldn't be deleted." };
    }
    if (this.disposed) return;
    this.busyCard = null;
    if (error !== null) {
      // Keep the inline confirmation open so the rider can retry or cancel.
      this.actionError = gearErrorMessage(error, "Gear couldn't be deleted. Try again.");
      this.renderAll();
      return;
    }
    this.pendingDeleteId = null;
    if (this.formMode === "edit" && this.editingId === id) this.closeForm(true);
    this.feedback = gear ? `“${gear.name}” deleted.` : "Gear deleted.";
    this.renderAll();
    await this.refresh();
  }
}
