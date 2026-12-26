// Bike Locker → Rider: local rider-details form on top of the existing
// preferences store (riderName, units, weightKg, ftpW). Edits are buffered as a
// draft with inline validation; Save writes through updatePreferences() so
// Settings, Home and the pop-out HUD stay in sync via onPreferencesChange().
import type { AuthState } from "../../../../desktop/electron/auth-contract";
import {
  loadPreferences,
  onPreferencesChange,
  updatePreferences,
  type Units,
  type UserPreferences,
} from "../../app/preferences";

const RIDER_NOTE_SIGNED_OUT =
  "Signed out · saved on this device. Rider profile sync comes in a later step.";
const RIDER_NOTE_SIGNED_IN =
  "Signed in · rider details saved on this device. Profile sync comes in a later step.";
import {
  changeRiderDraftUnits,
  riderDraftDirty,
  riderDraftErrors,
  riderDraftFromPreferences,
  riderWeightRange,
  sanitizeRiderName,
  validateRiderDraft,
  type RiderDraft,
  type RiderFieldErrors,
} from "./rider-model";

type StatusKind = "dirty" | "saved" | null;

export class RiderView {
  readonly el: HTMLElement;

  private readonly form: HTMLFormElement;
  private readonly nameInput: HTMLInputElement;
  private readonly unitButtons: HTMLButtonElement[];
  private readonly weightInput: HTMLInputElement;
  private readonly weightUnitEl: HTMLElement;
  private readonly weightDescEl: HTMLElement;
  private readonly weightErrorEl: HTMLElement;
  private readonly ftpInput: HTMLInputElement;
  private readonly ftpErrorEl: HTMLElement;
  private readonly saveBtn: HTMLButtonElement;
  private readonly discardBtn: HTMLButtonElement;
  private readonly statusEl: HTMLElement;
  private readonly noteEl: HTMLElement;

  private prefs: UserPreferences = loadPreferences();
  private baseline: RiderDraft = riderDraftFromPreferences(this.prefs);
  private draft: RiderDraft = { ...this.baseline };
  private errors: RiderFieldErrors = { weight: null, ftp: null };
  private touched = { weight: false, ftp: false };
  private applyingSave = false;
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor() {
    this.el = document.createElement("div");
    this.el.className = "rider";
    this.el.innerHTML = `
      <form class="locker-card rider-card" novalidate>
        <header class="locker-card-head">
          <h2>Rider details</h2>
          <p>Powers workout targets, calorie estimates and units across CafeRide. Saving here also updates Settings and the pop-out HUD.</p>
        </header>

        <div class="locker-row">
          <div class="locker-row-label">
            <label for="locker-rider-name">Rider name</label>
            <span id="locker-rider-name-desc">Shown on Home and in your rider profile</span>
          </div>
          <input id="locker-rider-name" class="locker-text" type="text" maxlength="32"
            placeholder="Your name" autocomplete="off" spellcheck="false"
            aria-describedby="locker-rider-name-desc" />
        </div>

        <div class="locker-row">
          <div class="locker-row-label">
            <span id="locker-rider-units-label" class="locker-row-title">Units</span>
            <span>Distance, elevation, speed and weight</span>
          </div>
          <div class="locker-seg" id="locker-rider-units" role="group"
            aria-labelledby="locker-rider-units-label">
            <button type="button" data-units="metric" aria-pressed="true" class="active">Metric</button>
            <button type="button" data-units="imperial" aria-pressed="false">Imperial</button>
          </div>
        </div>

        <div class="locker-row">
          <div class="locker-row-label">
            <label for="locker-rider-weight">Weight</label>
            <span id="locker-rider-weight-desc">For calorie estimates</span>
          </div>
          <div class="locker-field">
            <div class="locker-input-unit">
              <input id="locker-rider-weight" type="number" inputmode="decimal" step="0.5"
                aria-describedby="locker-rider-weight-desc locker-rider-weight-error" />
              <span id="locker-rider-weight-unit">kg</span>
            </div>
            <p class="locker-error" id="locker-rider-weight-error" role="alert" hidden></p>
          </div>
        </div>

        <div class="locker-row">
          <div class="locker-row-label">
            <label for="locker-rider-ftp">FTP</label>
            <span id="locker-rider-ftp-desc">Functional threshold power (50–600 W)</span>
          </div>
          <div class="locker-field">
            <div class="locker-input-unit">
              <input id="locker-rider-ftp" type="number" inputmode="numeric" min="50" max="600" step="5"
                aria-describedby="locker-rider-ftp-desc locker-rider-ftp-error" />
              <span>W</span>
            </div>
            <p class="locker-error" id="locker-rider-ftp-error" role="alert" hidden></p>
          </div>
        </div>

        <div class="rider-foot">
          <p class="rider-note" data-rider-note>${RIDER_NOTE_SIGNED_OUT}</p>
          <div class="rider-actions">
            <span class="rider-status" role="status" aria-live="polite" data-rider-status></span>
            <button class="locker-btn" type="button" data-rider-action="discard" disabled>Discard</button>
            <button class="primary" type="submit" data-rider-action="save" disabled>Save changes</button>
          </div>
        </div>
      </form>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.form = q<HTMLFormElement>("form");
    this.nameInput = q<HTMLInputElement>("#locker-rider-name");
    this.unitButtons = [...this.el.querySelectorAll<HTMLButtonElement>("[data-units]")];
    this.weightInput = q<HTMLInputElement>("#locker-rider-weight");
    this.weightUnitEl = q("#locker-rider-weight-unit");
    this.weightDescEl = q("#locker-rider-weight-desc");
    this.weightErrorEl = q("#locker-rider-weight-error");
    this.ftpInput = q<HTMLInputElement>("#locker-rider-ftp");
    this.ftpErrorEl = q("#locker-rider-ftp-error");
    this.saveBtn = q<HTMLButtonElement>('[data-rider-action="save"]');
    this.discardBtn = q<HTMLButtonElement>('[data-rider-action="discard"]');
    this.statusEl = q("[data-rider-status]");
    this.noteEl = q("[data-rider-note]");

    const onSubmit = (ev: SubmitEvent): void => {
      ev.preventDefault();
      this.save();
    };
    const onNameInput = (): void => {
      this.draft = { ...this.draft, riderName: sanitizeRiderName(this.nameInput.value) };
      this.afterEdit();
    };
    const onWeightInput = (): void => {
      this.draft = { ...this.draft, weightText: this.weightInput.value };
      this.errors = riderDraftErrors(this.draft);
      this.renderErrors();
      this.afterEdit();
    };
    const onWeightBlur = (): void => {
      this.touched = { ...this.touched, weight: true };
      this.errors = riderDraftErrors(this.draft);
      this.renderErrors();
    };
    const onFtpInput = (): void => {
      this.draft = { ...this.draft, ftpText: this.ftpInput.value };
      this.errors = riderDraftErrors(this.draft);
      this.renderErrors();
      this.afterEdit();
    };
    const onFtpBlur = (): void => {
      this.touched = { ...this.touched, ftp: true };
      this.errors = riderDraftErrors(this.draft);
      this.renderErrors();
    };
    const onDiscard = (): void => this.discard();

    this.form.addEventListener("submit", onSubmit);
    this.nameInput.addEventListener("input", onNameInput);
    this.weightInput.addEventListener("input", onWeightInput);
    this.weightInput.addEventListener("blur", onWeightBlur);
    this.ftpInput.addEventListener("input", onFtpInput);
    this.ftpInput.addEventListener("blur", onFtpBlur);
    this.discardBtn.addEventListener("click", onDiscard);
    this.disposers.push(() => {
      this.form.removeEventListener("submit", onSubmit);
      this.nameInput.removeEventListener("input", onNameInput);
      this.weightInput.removeEventListener("input", onWeightInput);
      this.weightInput.removeEventListener("blur", onWeightBlur);
      this.ftpInput.removeEventListener("input", onFtpInput);
      this.ftpInput.removeEventListener("blur", onFtpBlur);
      this.discardBtn.removeEventListener("click", onDiscard);
    });

    for (const btn of this.unitButtons) {
      const onUnitsClick = (): void => {
        const units = btn.dataset.units;
        if (units !== "metric" && units !== "imperial") return;
        this.changeUnits(units);
      };
      btn.addEventListener("click", onUnitsClick);
      this.disposers.push(() => btn.removeEventListener("click", onUnitsClick));
    }

    this.disposers.push(
      onPreferencesChange((prefs) => {
        this.prefs = prefs;
        if (this.applyingSave) return;
        // Keep unsaved edits; sync when the form has nothing pending (e.g. the
        // rider details were changed from Settings while Bike Locker was hidden).
        if (riderDraftDirty(this.draft, this.baseline)) return;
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
  }

  // The shell forwards auth state so the footer note reflects signed-in vs
  // signed-out; rider details still live only on this device until sync ships.
  setAuthState(state: AuthState | null): void {
    if (this.disposed) return;
    this.noteEl.textContent =
      state?.status === "signed_in" ? RIDER_NOTE_SIGNED_IN : RIDER_NOTE_SIGNED_OUT;
  }

  // Called when the Bike Locker screen is shown, so external preference edits
  // made while hidden appear even without an event (e.g. another window).
  onShow(): void {
    if (this.disposed) return;
    const prefs = loadPreferences();
    this.prefs = prefs;
    if (riderDraftDirty(this.draft, this.baseline)) return;
    this.resetFromPreferences(prefs);
  }

  // ---- State -----------------------------------------------------------------

  private resetFromPreferences(prefs: UserPreferences): void {
    this.baseline = riderDraftFromPreferences(prefs);
    this.draft = { ...this.baseline };
    this.errors = { weight: null, ftp: null };
    this.touched = { weight: false, ftp: false };
    this.applyDraftToInputs();
    this.renderErrors();
    this.setStatus("", null);
    this.updateButtons();
  }

  private afterEdit(): void {
    const dirty = riderDraftDirty(this.draft, this.baseline);
    if (dirty) this.setStatus("Unsaved changes", "dirty");
    else this.setStatus("", null);
    this.updateButtons();
  }

  private updateButtons(): void {
    const dirty = riderDraftDirty(this.draft, this.baseline);
    this.saveBtn.disabled = !dirty;
    this.discardBtn.disabled = !dirty;
  }

  private setStatus(text: string, kind: StatusKind): void {
    this.statusEl.textContent = text;
    this.statusEl.classList.toggle("is-dirty", kind === "dirty");
    this.statusEl.classList.toggle("is-saved", kind === "saved");
  }

  private applyDraftToInputs(): void {
    this.nameInput.value = this.draft.riderName;
    this.weightInput.value = this.draft.weightText;
    this.ftpInput.value = this.draft.ftpText;
    this.applyUnitsUi();
  }

  private applyUnitsUi(): void {
    const units = this.draft.units;
    for (const btn of this.unitButtons) {
      const active = btn.dataset.units === units;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    const range = riderWeightRange(units);
    this.weightUnitEl.textContent = range.unit;
    this.weightDescEl.textContent = `For calorie estimates · ${range.min}–${range.max} ${range.unit}`;
    this.weightInput.min = String(range.min);
    this.weightInput.max = String(range.max);
    this.weightInput.step = String(range.step);
  }

  private renderErrors(): void {
    const weightError = this.touched.weight ? this.errors.weight : null;
    this.weightErrorEl.hidden = weightError === null;
    this.weightErrorEl.textContent = weightError ?? "";
    this.setFieldInvalid(this.weightInput, weightError !== null);

    const ftpError = this.touched.ftp ? this.errors.ftp : null;
    this.ftpErrorEl.hidden = ftpError === null;
    this.ftpErrorEl.textContent = ftpError ?? "";
    this.setFieldInvalid(this.ftpInput, ftpError !== null);
  }

  private setFieldInvalid(input: HTMLInputElement, invalid: boolean): void {
    if (invalid) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }

  // ---- Actions ---------------------------------------------------------------

  private changeUnits(units: Units): void {
    if (units === this.draft.units) return;
    this.draft = changeRiderDraftUnits(this.draft, units);
    this.errors = riderDraftErrors(this.draft);
    this.applyDraftToInputs();
    this.renderErrors();
    this.afterEdit();
  }

  private discard(): void {
    this.draft = { ...this.baseline };
    this.errors = { weight: null, ftp: null };
    this.touched = { weight: false, ftp: false };
    this.applyDraftToInputs();
    this.renderErrors();
    this.setStatus("", null);
    this.updateButtons();
  }

  private save(): void {
    this.touched = { weight: true, ftp: true };
    const result = validateRiderDraft(this.draft);
    if (!result.ok) {
      this.errors = result.errors;
      this.renderErrors();
      this.updateButtons();
      if (result.errors.weight) this.weightInput.focus();
      else if (result.errors.ftp) this.ftpInput.focus();
      return;
    }
    this.applyingSave = true;
    let saved: UserPreferences;
    try {
      saved = updatePreferences(result.patch);
    } finally {
      this.applyingSave = false;
    }
    this.prefs = saved;
    this.baseline = riderDraftFromPreferences(saved);
    this.draft = { ...this.baseline };
    this.errors = { weight: null, ftp: null };
    this.touched = { weight: false, ftp: false };
    this.applyDraftToInputs();
    this.renderErrors();
    this.setStatus("Saved to this device", "saved");
    this.updateButtons();
  }
}
