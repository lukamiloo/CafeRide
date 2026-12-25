// Workouts screen: library list + inline editor. Pure presentation — all
// persistence/validation authority lives in the backend; this mirrors the
// checks for instant feedback and sends SAVE_WORKOUT / DELETE_WORKOUT.
import {
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  type Workout,
  type WorkoutStep,
} from "@caferide/core";
import { formatClock } from "../app/format";
import type { AppState, AppStore } from "../app/store";
import { drawPowerProfile } from "../components/power-profile";

export interface WorkoutCallbacks {
  onSave(workout: Workout): void;
  onDelete(id: string): void;
  onStart(id: string): void;
}

interface DraftStep extends WorkoutStep {
  ramp: boolean;
}

interface Draft {
  id: string;
  name: string;
  steps: DraftStep[];
}

function div(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

function totalDuration(steps: WorkoutStep[]): number {
  let total = 0;
  for (const s of steps) total += Math.max(0, s.durationS);
  return total;
}

export class WorkoutsScreen {
  readonly el: HTMLElement;

  private readonly listEl: HTMLElement;
  private readonly emptyEl: HTMLElement;
  private readonly editorEl: HTMLElement;
  private readonly errorEl: HTMLElement;
  private readonly newBtn: HTMLButtonElement;

  private workouts: Workout[] = [];
  private activeId: string | null = null;
  private connected = false;
  private draft: Draft | null = null;
  private saving = false;

  private editorErrorEl: HTMLElement | null = null;
  private saveBtn: HTMLButtonElement | null = null;
  private stepsContainer: HTMLElement | null = null;
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  constructor(
    store: AppStore,
    private readonly callbacks: WorkoutCallbacks,
  ) {
    this.el = document.createElement("section");
    this.el.id = "screen-workouts";
    this.el.className = "screen";
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="bar">
        <button class="back" type="button" data-screen="home">‹ Home</button>
        <span class="spacer"></span>
        <button id="new-workout-btn" class="primary" type="button">New workout</button>
      </div>
      <div class="error-banner" hidden></div>
      <div class="workout-library"></div>
      <div class="placeholder" hidden>
        <h2>No workouts yet</h2>
        <p>Create a structured ERG workout to get started.</p>
        <button class="primary" type="button" data-new-workout>New workout</button>
      </div>
      <div class="workout-editor" hidden></div>
    `;

    this.listEl = this.el.querySelector(".workout-library") as HTMLElement;
    this.emptyEl = this.el.querySelector(".placeholder") as HTMLElement;
    this.editorEl = this.el.querySelector(".workout-editor") as HTMLElement;
    this.errorEl = this.el.querySelector(".error-banner") as HTMLElement;
    this.newBtn = this.el.querySelector("#new-workout-btn") as HTMLButtonElement;

    const onNew = (): void => this.openNew();
    const emptyNewBtn = this.el.querySelector("[data-new-workout]");
    this.newBtn.addEventListener("click", onNew);
    emptyNewBtn?.addEventListener("click", onNew);
    this.disposers.push(
      () => this.newBtn.removeEventListener("click", onNew),
      () => emptyNewBtn?.removeEventListener("click", onNew),
      store.watch(
        ["connected", "workoutLibrary", "workoutState"],
        (state, prev) => this.sync(state, prev),
      ),
    );
    this.sync(store.state);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
  }

  private sync(state: AppState, prev?: AppState): void {
    const connectedChanged = this.connected !== state.connected;
    this.connected = state.connected;
    if (this.saveBtn) this.saveBtn.disabled = !state.connected || this.saving;

    const libraryChanged = state.workoutLibrary !== prev?.workoutLibrary;
    if (libraryChanged) {
      this.workouts = state.workoutLibrary;
      if (this.saving) this.closeEditor();
      this.clearBanner();
    }

    const ws = state.workoutState;
    const activeId =
      ws && (ws.status === WORKOUT_STATUS_RUNNING || ws.status === WORKOUT_STATUS_PAUSED)
        ? ws.workoutId
        : null;
    const activeChanged = activeId !== this.activeId;
    this.activeId = activeId;

    if (
      !this.draft &&
      (prev === undefined || libraryChanged || activeChanged || connectedChanged)
    ) {
      this.renderLibrary();
    }
  }

  showError(message: string): void {
    this.saving = false;
    if (this.saveBtn) {
      this.saveBtn.disabled = !this.connected;
      this.saveBtn.textContent = "Save";
    }
    if (this.draft) {
      this.setEditorError(message);
    } else {
      this.errorEl.textContent = message;
      this.errorEl.hidden = false;
    }
  }

  // ---- Library -------------------------------------------------------------

  private renderLibrary(): void {
    if (this.draft) return;
    this.listEl.hidden = false;
    this.newBtn.hidden = false;
    this.newBtn.disabled = !this.connected;
    this.listEl.innerHTML = "";
    this.emptyEl.hidden = this.workouts.length > 0;

    for (const w of this.workouts) {
      this.listEl.appendChild(this.buildItem(w));
    }
  }

  private buildItem(w: Workout): HTMLElement {
    const item = div("workout-item");

    const info = div("workout-info");
    const nameRow = div("workout-name");
    nameRow.append(document.createTextNode(w.name));
    if (w.id.startsWith("preset-")) {
      const badge = document.createElement("span");
      badge.className = "badge preset";
      badge.textContent = "preset";
      nameRow.append(badge);
    }
    const meta = div("workout-meta");
    meta.textContent = `${formatClock(totalDuration(w.steps))} · ${w.steps.length} step${
      w.steps.length === 1 ? "" : "s"
    }`;
    info.append(nameRow, meta);

    const canvas = document.createElement("canvas");
    canvas.className = "workout-profile";
    canvas.width = 150;
    canvas.height = 42;
    drawPowerProfile(canvas, w.steps);

    const actions = div("workout-actions");

    const startBtn = document.createElement("button");
    startBtn.type = "button";
    startBtn.className = "primary";
    startBtn.textContent = "Start";
    startBtn.disabled = !this.connected;
    startBtn.addEventListener("click", () => this.callbacks.onStart(w.id));

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.textContent = "Edit";
    editBtn.disabled = !this.connected || w.id === this.activeId;
    editBtn.title = w.id === this.activeId ? "Stop the active workout to edit it" : "";
    editBtn.addEventListener("click", () => this.openEdit(w));

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.textContent = "Delete";
    deleteBtn.disabled = !this.connected;
    deleteBtn.addEventListener("click", () => {
      if (window.confirm(`Delete "${w.name}"?`)) this.callbacks.onDelete(w.id);
    });

    actions.append(startBtn, editBtn, deleteBtn);
    item.append(info, canvas, actions);
    return item;
  }

  // ---- Editor --------------------------------------------------------------

  private defaultStep(): DraftStep {
    return {
      label: "",
      durationS: 300,
      startPowerW: 100,
      endPowerW: 100,
      targetCadenceRpm: 0,
      ramp: false,
    };
  }

  private openNew(): void {
    if (!this.connected) return;
    this.clearBanner();
    this.saving = false;
    this.draft = { id: "", name: "", steps: [this.defaultStep()] };
    this.renderEditor();
  }

  private openEdit(w: Workout): void {
    if (!this.connected) return;
    this.clearBanner();
    this.saving = false;
    this.draft = {
      id: w.id,
      name: w.name,
      steps: w.steps.map((s) => ({ ...s, ramp: s.startPowerW !== s.endPowerW })),
    };
    this.renderEditor();
  }

  private closeEditor(): void {
    this.draft = null;
    this.saving = false;
    this.editorErrorEl = null;
    this.saveBtn = null;
    this.stepsContainer = null;
    this.editorEl.hidden = true;
    this.editorEl.innerHTML = "";
    this.renderLibrary();
  }

  private renderEditor(): void {
    const draft = this.draft;
    if (!draft) return;

    this.listEl.hidden = true;
    this.emptyEl.hidden = true;
    this.newBtn.hidden = true;
    this.editorEl.hidden = false;
    this.editorEl.innerHTML = "";

    const card = div("editor-card");
    const h2 = document.createElement("h2");
    h2.textContent = draft.id ? "Edit workout" : "New workout";

    const nameLabel = document.createElement("label");
    nameLabel.className = "field";
    nameLabel.textContent = "Name";
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.id = "wk-name";
    nameInput.placeholder = "Workout name";
    nameInput.maxLength = 48;
    nameInput.style.width = "17.5rem";
    nameInput.value = draft.name;
    nameInput.addEventListener("input", () => {
      if (this.draft) this.draft.name = nameInput.value;
    });

    const stepsLabel = document.createElement("label");
    stepsLabel.className = "field";
    stepsLabel.style.marginTop = "0.9rem";
    stepsLabel.textContent = "Steps";

    const stepsContainer = div("step-rows");
    this.stepsContainer = stepsContainer;
    this.renderStepRows();

    const addBtn = document.createElement("button");
    addBtn.type = "button";
    addBtn.textContent = "+ Add step";
    addBtn.addEventListener("click", () => {
      if (!this.draft) return;
      this.draft.steps.push(this.defaultStep());
      this.renderStepRows();
    });

    const actions = div("editor-actions");
    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "primary";
    saveBtn.textContent = "Save";
    saveBtn.disabled = !this.connected || this.saving;
    this.saveBtn = saveBtn;
    saveBtn.addEventListener("click", () => this.handleSave());

    const cancelBtn = document.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => this.closeEditor());

    actions.append(saveBtn, cancelBtn);

    const errEl = div("editor-error");
    this.editorErrorEl = errEl;

    card.append(h2, nameLabel, nameInput, stepsLabel, stepsContainer, addBtn, actions, errEl);
    this.editorEl.append(card);
  }

  private renderStepRows(): void {
    const container = this.stepsContainer;
    const draft = this.draft;
    if (!container || !draft) return;
    container.innerHTML = "";

    const makeNum = (
      value: number | string,
      opts: { min?: number; max?: number; placeholder?: string; cls?: string },
    ): HTMLInputElement => {
      const inp = document.createElement("input");
      inp.type = "number";
      if (opts.min !== undefined) inp.min = String(opts.min);
      if (opts.max !== undefined) inp.max = String(opts.max);
      inp.step = "1";
      inp.className = opts.cls ?? "";
      if (opts.placeholder) inp.placeholder = opts.placeholder;
      inp.value = String(value);
      return inp;
    };

    const unit = (text: string): HTMLElement => {
      const el = document.createElement("span");
      el.className = "unit";
      el.textContent = text;
      return el;
    };

    draft.steps.forEach((step, index) => {
      const row = div("step-row");

      const labelInput = document.createElement("input");
      labelInput.type = "text";
      labelInput.className = "step-label";
      labelInput.placeholder = "Label";
      labelInput.maxLength = 32;
      labelInput.value = step.label;
      labelInput.addEventListener("input", () => {
        step.label = labelInput.value;
      });

      const mins = makeNum(Math.floor(step.durationS / 60), {
        min: 0,
        max: 60,
        cls: "num",
      });
      mins.title = "Minutes";
      const secs = makeNum(step.durationS % 60, { min: 0, max: 59, cls: "num" });
      secs.title = "Seconds";
      const updateDuration = (): void => {
        const m = Number(mins.value);
        const s = Number(secs.value);
        step.durationS =
          (Number.isFinite(m) ? Math.trunc(m) : 0) * 60 +
          (Number.isFinite(s) ? Math.trunc(s) : 0);
      };
      mins.addEventListener("input", updateDuration);
      secs.addEventListener("input", updateDuration);

      const rampLabel = document.createElement("label");
      rampLabel.className = "ramp-toggle";
      const rampCb = document.createElement("input");
      rampCb.type = "checkbox";
      rampCb.checked = step.ramp;
      rampCb.addEventListener("change", () => {
        step.ramp = rampCb.checked;
        if (!step.ramp) step.endPowerW = step.startPowerW;
        this.renderStepRows();
      });
      rampLabel.append(rampCb, document.createTextNode("Ramp"));

      const powerInput = (value: number, onChange: (v: number) => void): HTMLInputElement => {
        const inp = makeNum(value, { min: 0, max: 2000, cls: "step-power" });
        inp.title = "Power (W)";
        inp.addEventListener("input", () => {
          const v = Number(inp.value);
          onChange(Number.isFinite(v) ? Math.trunc(v) : 0);
        });
        return inp;
      };

      const powerEls: HTMLElement[] = [];
      if (step.ramp) {
        const startInp = powerInput(step.startPowerW, (v) => {
          step.startPowerW = v;
        });
        const arrow = document.createElement("span");
        arrow.className = "arrow";
        arrow.textContent = "→";
        const endInp = powerInput(step.endPowerW, (v) => {
          step.endPowerW = v;
        });
        powerEls.push(startInp, arrow, endInp, unit("W"));
      } else {
        const flatInp = powerInput(step.startPowerW, (v) => {
          step.startPowerW = v;
          step.endPowerW = v;
        });
        powerEls.push(flatInp, unit("W"));
      }

      const cadence = makeNum(step.targetCadenceRpm > 0 ? step.targetCadenceRpm : "", {
        min: 30,
        max: 200,
        placeholder: "cue",
        cls: "num",
      });
      cadence.title = "Cadence cue (rpm, optional)";
      cadence.addEventListener("input", () => {
        const raw = cadence.value.trim();
        if (raw === "") {
          step.targetCadenceRpm = 0;
        } else {
          const v = Number(raw);
          step.targetCadenceRpm = Number.isFinite(v) ? Math.trunc(v) : 0;
        }
      });

      const spacer = document.createElement("span");
      spacer.className = "spacer";

      const upBtn = document.createElement("button");
      upBtn.type = "button";
      upBtn.textContent = "↑";
      upBtn.title = "Move up";
      upBtn.disabled = index === 0;
      upBtn.addEventListener("click", () => {
        if (!this.draft || index === 0) return;
        const arr = this.draft.steps;
        [arr[index - 1], arr[index]] = [arr[index], arr[index - 1]];
        this.renderStepRows();
      });

      const downBtn = document.createElement("button");
      downBtn.type = "button";
      downBtn.textContent = "↓";
      downBtn.title = "Move down";
      downBtn.disabled = index === draft.steps.length - 1;
      downBtn.addEventListener("click", () => {
        if (!this.draft) return;
        const arr = this.draft.steps;
        if (index >= arr.length - 1) return;
        [arr[index], arr[index + 1]] = [arr[index + 1], arr[index]];
        this.renderStepRows();
      });

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.textContent = "✕";
      removeBtn.title = "Remove step";
      removeBtn.disabled = draft.steps.length <= 1;
      removeBtn.addEventListener("click", () => {
        if (!this.draft || this.draft.steps.length <= 1) return;
        this.draft.steps.splice(index, 1);
        this.renderStepRows();
      });

      row.append(
        labelInput,
        mins,
        unit("m"),
        secs,
        unit("s"),
        rampLabel,
        ...powerEls,
        cadence,
        unit("rpm"),
        spacer,
        upBtn,
        downBtn,
        removeBtn,
      );
      container.append(row);
    });
  }

  private validate(): string | null {
    const draft = this.draft;
    if (!draft) return "No workout";
    const name = draft.name.trim();
    if (!name) return "Workout name is required.";
    if (name.length > 48) return "Name is too long (max 48).";
    if (/[|\r\n]/.test(name)) return "Name cannot contain | or newlines.";
    if (draft.steps.length < 1) return "Add at least one step.";
    if (draft.steps.length > 100) return "Too many steps (max 100).";
    for (let i = 0; i < draft.steps.length; ++i) {
      const s = draft.steps[i];
      const p = `Step ${i + 1}: `;
      if (!Number.isInteger(s.durationS) || s.durationS < 1 || s.durationS > 3600) {
        return p + "duration must be 1-3600 s.";
      }
      if (
        !Number.isInteger(s.startPowerW) ||
        !Number.isInteger(s.endPowerW) ||
        s.startPowerW < 0 ||
        s.startPowerW > 2000 ||
        s.endPowerW < 0 ||
        s.endPowerW > 2000
      ) {
        return p + "power must be 0-2000 W.";
      }
      if (
        s.targetCadenceRpm !== 0 &&
        (!Number.isInteger(s.targetCadenceRpm) ||
          s.targetCadenceRpm < 30 ||
          s.targetCadenceRpm > 200)
      ) {
        return p + "cadence cue must be blank or 30-200 rpm.";
      }
      if (s.label.length > 32) return p + "label is too long (max 32).";
      if (/[|\r\n]/.test(s.label)) return p + "label cannot contain | or newlines.";
    }
    return null;
  }

  private handleSave(): void {
    const draft = this.draft;
    if (!draft || this.saving) return;
    if (!this.connected) {
      this.setEditorError("Not connected to the server.");
      return;
    }
    const err = this.validate();
    if (err) {
      this.setEditorError(err);
      return;
    }
    this.setEditorError("");
    this.saving = true;
    if (this.saveBtn) {
      this.saveBtn.disabled = true;
      this.saveBtn.textContent = "Saving…";
    }
    const workout: Workout = {
      id: draft.id,
      name: draft.name.trim(),
      steps: draft.steps.map((s) => ({
        label: s.label,
        durationS: s.durationS,
        startPowerW: s.startPowerW,
        endPowerW: s.endPowerW,
        targetCadenceRpm: s.targetCadenceRpm,
      })),
    };
    this.callbacks.onSave(workout);
  }

  private setEditorError(message: string): void {
    if (!this.editorErrorEl) return;
    this.editorErrorEl.textContent = message;
  }

  private clearBanner(): void {
    this.errorEl.hidden = true;
    this.errorEl.textContent = "";
  }
}
