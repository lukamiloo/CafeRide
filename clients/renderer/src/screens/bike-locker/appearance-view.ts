// Bike Locker → Appearance: registry-driven rider/bike colour customisation.
// Buffers a validated draft over the preferences store (localStorage cache ->
// main profile row -> cloud profiles.appearance), updates a live pixel-art
// preview and saves through updatePreferences so Settings/HUD/Pixel Trail apply
// the new colours immediately on the next scene update. A profile sync strip
// mirrors cloud state with Sync now while signed in.
import {
  loadPreferences,
  onPreferencesChange,
  updatePreferences,
  type UserPreferences,
} from "../../app/preferences";
import {
  APPEARANCE_SLOTS,
  APPEARANCE_GROUPS,
  APPEARANCE_FIELD_IDS,
  APPEARANCE_LABELS,
  APPEARANCE_PALETTE,
  appearanceDraftDirty,
  appearanceDraftErrors,
  appearanceDraftFromAppearance,
  applySwatch,
  defaultAppearanceDraft,
  previewAppearance,
  validateAppearanceDraft,
  type AppearanceDraft,
  type AppearanceErrors,
  type AppearanceTouched,
} from "./appearance-model";
import { drawRiderPreview } from "./appearance-preview";
import { ProfileSyncStrip } from "./profile-sync-strip";
import { normalizeAppearanceHex } from "../../../../desktop/electron/appearance-contract";

type StatusKind = "dirty" | "saved" | null;

function emptyErrors(): AppearanceErrors {
  return { jersey: null, helmet: null, shorts: null, frame: null, accent: null, wheels: null };
}

function untouched(): AppearanceTouched {
  return { jersey: false, helmet: false, shorts: false, frame: false, accent: false, wheels: false };
}

function slotFieldId(slot: string): string {
  return `locker-appearance-${slot}`;
}

function slotErrorId(slot: string): string {
  return `locker-appearance-${slot}-error`;
}

function swatchesHtml(slot: string, label: string): string {
  return APPEARANCE_PALETTE.map(
    (swatch) => `
      <button class="appearance-swatch-btn" type="button" data-appearance-slot="${slot}"
        data-appearance-color="${swatch.hex}" aria-pressed="false"
        aria-label="${label}: ${swatch.label}" title="${swatch.label}"
        style="--swatch: ${swatch.hex}"></button>`,
  ).join("");
}

function groupsHtml(): string {
  return APPEARANCE_GROUPS.map(
    (group) => `
      <section class="appearance-group" data-appearance-group="${group.id}"
        aria-labelledby="locker-appearance-${group.id}-title">
        <header class="appearance-group-head">
          <h3 id="locker-appearance-${group.id}-title">${group.title}</h3>
          <p>${group.description}</p>
        </header>
        ${group.slots
          .map((slot) => {
            const label = APPEARANCE_LABELS[slot];
            const id = APPEARANCE_FIELD_IDS[slot];
            return `
              <div class="appearance-row">
                <div class="appearance-row-label">
                  <label for="${id}">${label}</label>
                  <span id="${id}-desc">${
                    APPEARANCE_SLOTS.find((entry) => entry.slot === slot)?.hint ?? ""
                  }</span>
                </div>
                <div class="appearance-field">
                  <div class="appearance-field-line">
                    <span class="appearance-current-swatch" data-appearance-current="${slot}"
                      aria-hidden="true"></span>
                    <div class="appearance-swatches" role="group"
                      aria-label="${label} colour palette">
                      ${swatchesHtml(slot, label)}
                    </div>
                    <input id="${id}" class="locker-text appearance-hex" type="text"
                      maxlength="7" autocomplete="off" spellcheck="false" placeholder="#4fd1c5"
                      aria-describedby="${id}-desc ${slotErrorId(slot)}" />
                  </div>
                  <p class="locker-error appearance-error" id="${slotErrorId(slot)}"
                    role="alert" hidden></p>
                </div>
              </div>`;
          })
          .join("")}
      </section>`,
  ).join("");
}

export class AppearanceView {
  readonly el: HTMLElement;

  private readonly form: HTMLFormElement;
  private readonly previewCanvas: HTMLCanvasElement;
  private readonly inputs: Record<string, HTMLInputElement> = {};
  private readonly errorEls: Record<string, HTMLElement> = {};
  private readonly currentSwatches: Record<string, HTMLElement> = {};
  private readonly swatchButtons: HTMLButtonElement[];
  private readonly saveBtn: HTMLButtonElement;
  private readonly discardBtn: HTMLButtonElement;
  private readonly resetBtn: HTMLButtonElement;
  private readonly statusEl: HTMLElement;
  private readonly strip: ProfileSyncStrip;

  private prefs: UserPreferences = loadPreferences();
  private savedAppearance = appearanceDraftFromAppearance(this.prefs.appearance);
  private draft: AppearanceDraft = { ...this.savedAppearance };
  private errors: AppearanceErrors = emptyErrors();
  private touched: AppearanceTouched = untouched();
  private applyingSave = false;
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "appearance";
    this.el.innerHTML = `
      <div class="appearance-sync-slot" data-appearance-sync-slot></div>
      <form class="locker-card appearance-card" novalidate data-appearance-form>
        <header class="locker-card-head appearance-head">
          <div>
            <h2>Rider &amp; bike colours</h2>
            <p>Pick palette swatches or type a hex colour for Cade and your bike. Changes apply live to Free Ride, Game mode and the pop-out HUD.</p>
          </div>
          <div class="appearance-preview-wrap">
            <canvas class="appearance-preview" width="240" height="128"
              data-appearance-preview role="img"
              aria-label="Live preview of Cade and bike in the selected colours"></canvas>
            <span class="appearance-preview-tag">Live preview</span>
          </div>
        </header>

        ${groupsHtml()}

        <div class="rider-foot appearance-foot">
          <p class="rider-note" data-appearance-note>Rider and bike colours are saved on this device and sync with your account when signed in.</p>
          <div class="rider-actions appearance-actions">
            <span class="rider-status" role="status" aria-live="polite" data-appearance-status></span>
            <button class="locker-btn" type="button" data-appearance-action="reset">Reset to defaults</button>
            <button class="locker-btn" type="button" data-appearance-action="discard" disabled>Discard</button>
            <button class="primary" type="submit" data-appearance-action="save" disabled>Save changes</button>
          </div>
        </div>
      </form>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.form = q<HTMLFormElement>("[data-appearance-form]");
    this.previewCanvas = q<HTMLCanvasElement>("[data-appearance-preview]");
    this.saveBtn = q<HTMLButtonElement>('[data-appearance-action="save"]');
    this.discardBtn = q<HTMLButtonElement>('[data-appearance-action="discard"]');
    this.resetBtn = q<HTMLButtonElement>('[data-appearance-action="reset"]');
    this.statusEl = q("[data-appearance-status]");
    this.swatchButtons = [...this.el.querySelectorAll<HTMLButtonElement>("[data-appearance-slot]")];
    for (const meta of APPEARANCE_SLOTS) {
      this.inputs[meta.slot] = q<HTMLInputElement>(`#${slotFieldId(meta.slot)}`);
      this.errorEls[meta.slot] = q(`#${slotErrorId(meta.slot)}`);
      this.currentSwatches[meta.slot] = q(`[data-appearance-current="${meta.slot}"]`);
    }

    const onSubmit = (ev: SubmitEvent): void => {
      ev.preventDefault();
      this.save();
    };
    const onDiscard = (): void => this.discard();
    const onReset = (): void => {
      this.draft = defaultAppearanceDraft();
      this.errors = emptyErrors();
      this.touched = untouched();
      this.applyDraftToInputs();
      this.renderErrors();
      this.renderPreview();
      this.afterEdit();
    };
    this.form.addEventListener("submit", onSubmit);
    this.discardBtn.addEventListener("click", onDiscard);
    this.resetBtn.addEventListener("click", onReset);
    this.disposers.push(() => {
      this.form.removeEventListener("submit", onSubmit);
      this.discardBtn.removeEventListener("click", onDiscard);
      this.resetBtn.removeEventListener("click", onReset);
    });

    for (const meta of APPEARANCE_SLOTS) {
      const input = this.inputs[meta.slot];
      const onInput = (): void => {
        this.draft = { ...this.draft, [meta.slot]: input.value };
        this.errors = appearanceDraftErrors(this.draft);
        this.renderErrors();
        this.renderPreview();
        this.afterEdit();
      };
      const onBlur = (): void => {
        this.touched = { ...this.touched, [meta.slot]: true };
        this.errors = appearanceDraftErrors(this.draft);
        this.renderErrors();
      };
      input.addEventListener("input", onInput);
      input.addEventListener("blur", onBlur);
      this.disposers.push(() => {
        input.removeEventListener("input", onInput);
        input.removeEventListener("blur", onBlur);
      });
    }

    const onSwatchClick = (ev: MouseEvent): void => {
      const btn = ev.currentTarget as HTMLButtonElement | null;
      if (!btn) return;
      const slot = btn.dataset.appearanceSlot as keyof AppearanceDraft;
      const color = btn.dataset.appearanceColor ?? "";
      if (!(slot in APPEARANCE_FIELD_IDS)) return;
      this.draft = applySwatch(this.draft, slot, color);
      this.touched = { ...this.touched, [slot]: true };
      this.inputs[slot].value = color;
      this.errors = appearanceDraftErrors(this.draft);
      this.renderErrors();
      this.applySwatchPressed();
      this.renderPreview();
      this.afterEdit();
    };
    for (const btn of this.swatchButtons) {
      btn.addEventListener("click", onSwatchClick);
      this.disposers.push(() => btn.removeEventListener("click", onSwatchClick));
    }

    this.strip = new ProfileSyncStrip(() => {
      if (!this.disposed) this.syncFromPreferences();
    });
    q("[data-appearance-sync-slot]").appendChild(this.strip.el);

    this.disposers.push(
      onPreferencesChange((prefs) => {
        this.prefs = prefs;
        if (this.applyingSave) return;
        // Keep unsaved edits; sync external changes (e.g. cloud hydration or
        // Settings edits) only when the form has nothing pending.
        if (appearanceDraftDirty(this.draft, this.savedAppearance)) return;
        this.resetFromPreferences(prefs);
      }),
    );

    this.resetFromPreferences(this.prefs);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.strip.dispose();
  }

  onShow(): void {
    if (this.disposed) return;
    this.strip.onShow();
    if (appearanceDraftDirty(this.draft, this.savedAppearance)) return;
    const prefs = loadPreferences();
    this.prefs = prefs;
    this.resetFromPreferences(prefs);
  }

  private syncFromPreferences(): void {
    if (this.disposed) return;
    if (appearanceDraftDirty(this.draft, this.savedAppearance)) return;
    const prefs = loadPreferences();
    this.prefs = prefs;
    this.resetFromPreferences(prefs);
  }

  // ---- State -----------------------------------------------------------------

  private resetFromPreferences(prefs: UserPreferences): void {
    this.savedAppearance = appearanceDraftFromAppearance(prefs.appearance);
    this.draft = { ...this.savedAppearance };
    this.errors = emptyErrors();
    this.touched = untouched();
    this.applyDraftToInputs();
    this.renderErrors();
    this.renderPreview();
    this.setStatus("", null);
    this.updateButtons();
  }

  private afterEdit(): void {
    const dirty = appearanceDraftDirty(this.draft, this.savedAppearance);
    if (dirty) this.setStatus("Unsaved changes", "dirty");
    else this.setStatus("", null);
    this.updateButtons();
  }

  private updateButtons(): void {
    const dirty = appearanceDraftDirty(this.draft, this.savedAppearance);
    this.saveBtn.disabled = !dirty;
    this.discardBtn.disabled = !dirty;
  }

  private setStatus(text: string, kind: StatusKind): void {
    this.statusEl.textContent = text;
    this.statusEl.classList.toggle("is-dirty", kind === "dirty");
    this.statusEl.classList.toggle("is-saved", kind === "saved");
  }

  private applyDraftToInputs(): void {
    for (const meta of APPEARANCE_SLOTS) {
      this.inputs[meta.slot].value = this.draft[meta.slot];
    }
    this.applySwatchPressed();
  }

  private applySwatchPressed(): void {
    for (const btn of this.swatchButtons) {
      const slot = btn.dataset.appearanceSlot as AppearanceSlotKey;
      const color = btn.dataset.appearanceColor ?? "";
      const current = normalizeAppearanceHex(this.draft[slot] ?? "");
      btn.setAttribute("aria-pressed", String(current !== null && current === color));
    }
    for (const meta of APPEARANCE_SLOTS) {
      const hex = normalizeAppearanceHex(this.draft[meta.slot]) ?? "#1f2937";
      this.currentSwatches[meta.slot].style.setProperty("--swatch", hex);
    }
  }

  private renderErrors(): void {
    for (const meta of APPEARANCE_SLOTS) {
      const error = this.touched[meta.slot] ? this.errors[meta.slot] : null;
      const errorEl = this.errorEls[meta.slot];
      errorEl.hidden = error === null;
      errorEl.textContent = error ?? "";
      if (error === null) this.inputs[meta.slot].removeAttribute("aria-invalid");
      else this.inputs[meta.slot].setAttribute("aria-invalid", "true");
    }
  }

  private renderPreview(): void {
    drawRiderPreview(
      this.previewCanvas,
      previewAppearance(this.draft, this.prefs.appearance),
    );
  }

  private discard(): void {
    this.draft = { ...this.savedAppearance };
    this.errors = emptyErrors();
    this.touched = untouched();
    this.applyDraftToInputs();
    this.renderErrors();
    this.renderPreview();
    this.setStatus("", null);
    this.updateButtons();
  }

  private save(): void {
    this.touched = untouched();
    for (const meta of APPEARANCE_SLOTS) this.touched[meta.slot] = true;
    const result = validateAppearanceDraft(this.draft);
    if (!result.ok) {
      this.errors = result.errors;
      this.renderErrors();
      this.updateButtons();
      const firstInvalid = APPEARANCE_SLOTS.find((meta) => result.errors[meta.slot] !== null);
      if (firstInvalid) this.inputs[firstInvalid.slot].focus();
      return;
    }
    const normalized = appearanceDraftFromAppearance(result.appearance);
    this.applyingSave = true;
    let saved: UserPreferences;
    try {
      saved = updatePreferences({ appearance: result.appearance });
    } finally {
      this.applyingSave = false;
    }
    this.prefs = saved;
    this.savedAppearance = normalized;
    this.draft = { ...normalized };
    this.errors = emptyErrors();
    this.touched = untouched();
    this.applyDraftToInputs();
    this.renderErrors();
    this.renderPreview();
    this.setStatus("Saved to this device", "saved");
    this.updateButtons();
  }
}

type AppearanceSlotKey = keyof AppearanceDraft;
