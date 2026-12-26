// Workouts screen: library list + universal inline creator. Pure presentation
// and DOM wiring — all draft logic lives in ./workouts/workout-draft.ts, while
// persistence/validation authority stays in the backend. The creator supports
// both data-entry and drag & drop map modes over the exact same draft.
import {
  DEFAULT_RIDER_FTP_W,
  MAX_WORKOUT_DESCRIPTION_LEN,
  WORKOUT_CATEGORIES,
  WORKOUT_DIFFICULTIES,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  WORKOUT_STEP_MODE_ERG,
  WORKOUT_STEP_MODE_SIM,
  workoutCategoryInfo,
  workoutClassification,
  workoutDifficultyInfo,
  workoutEffort,
  workoutEffortSummary,
  type Workout,
} from "@caferide/core";
import {
  formatClock,
  formatGradePct,
  formatPowerRange,
  formatStepTarget,
  formatStepTargetWithMode,
} from "../app/format";
import { loadPreferences, onPreferencesChange } from "../app/preferences";
import type { AppState, AppStore } from "../app/store";
import { drawPowerProfile } from "../components/power-profile";
import {
  STEP_TEMPLATES,
  addStep,
  createDraft,
  draftFromWorkout,
  duplicateStep,
  insertTemplate,
  moveStep,
  removeStep,
  reorderStepToGap,
  setDraftCategory,
  setDraftDescription,
  setDraftName,
  setStepMode,
  summarizeDraft,
  summarizeSteps,
  toWorkout,
  updateStep,
  validateDraft,
  validateDraftIssues,
  withDerivedDifficulty,
  type DraftStep,
  type DraftStepInput,
  type StepTemplate,
  type WorkoutDraft,
} from "./workouts/workout-draft";
import {
  DURATION_BUCKETS,
  clearWorkoutFilters,
  pruneExpandedSections,
  selectWorkoutLibrary,
  toggleExpandedSection,
  workoutDurationS,
  type DurationBucketId,
  type WorkoutDifficultyCounts,
  type WorkoutFilters,
  type WorkoutGroup,
  type WorkoutSubgroup,
} from "./workouts/workout-filters";

export interface WorkoutCallbacks {
  onSave(workout: Workout): void;
  onDelete(id: string): void;
  onStart(id: string): void;
}

type EditorMode = "data" | "drag";
type DragState =
  | { kind: "step"; from: number }
  | { kind: "template"; templateId: string }
  | null;

interface EditorEls {
  nameField: HTMLElement;
  nameInput: HTMLInputElement;
  descriptionField: HTMLElement;
  descriptionInput: HTMLInputElement;
  summaryEl: HTMLElement;
  difficultyEl: HTMLElement;
  chartCanvas: HTMLCanvasElement;
  viewEl: HTMLElement;
  saveBtn: HTMLButtonElement;
  errorEl: HTMLElement;
  tabs: Record<EditorMode, HTMLButtonElement>;
}

function div(className: string): HTMLDivElement {
  const el = document.createElement("div");
  el.className = className;
  return el;
}

function span(className: string, text?: string): HTMLSpanElement {
  const el = document.createElement("span");
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

function makeButton(
  text: string,
  opts: { className?: string; title?: string; ariaLabel?: string } = {},
): HTMLButtonElement {
  const btn = document.createElement("button");
  btn.type = "button";
  if (opts.className) btn.className = opts.className;
  if (opts.title) btn.title = opts.title;
  if (opts.ariaLabel) btn.setAttribute("aria-label", opts.ariaLabel);
  btn.textContent = text;
  return btn;
}

function centiToGradeInput(centiPct: number): string {
  return String(Math.round(centiPct) / 100);
}

function modeBadge(mode: number, text?: string): HTMLSpanElement {
  const sim = mode === WORKOUT_STEP_MODE_SIM;
  const badge = span(`mode-badge ${sim ? "sim" : "erg"}`, text ?? (sim ? "SIM" : "ERG"));
  return badge;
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
  private draft: WorkoutDraft | null = null;
  private saving = false;
  private filters: WorkoutFilters = clearWorkoutFilters();
  private pendingFilterFocus: string | null = null;
  /** Subcategory sections currently showing their detailed list mode. */
  private expandedSections = new Set<string>();
  private pendingListToggle: string | null = null;
  /** Rider FTP used for effective difficulty labels (Settings → Rider). */
  private ftpW: number = DEFAULT_RIDER_FTP_W;

  private editor: EditorEls | null = null;
  private editorMode: EditorMode = "data";
  private selectedIndex = 0;
  private dragState: DragState = null;
  private dragAnnouncement = "";
  private showValidation = false;
  private serverErrorActive = false;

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
        <p>Create a structured ERG and/or grade workout to get started.</p>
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
    this.ftpW = loadPreferences().ftpW;
    this.disposers.push(
      () => this.newBtn.removeEventListener("click", onNew),
      () => emptyNewBtn?.removeEventListener("click", onNew),
      store.watch(
        ["connected", "workoutLibrary", "workoutState"],
        (state, prev) => this.sync(state, prev),
      ),
      onPreferencesChange((prefs) => {
        if (prefs.ftpW === this.ftpW) return;
        this.ftpW = prefs.ftpW;
        // Re-rate every label, facet count and the active filter live.
        if (this.draft) this.refreshChrome();
        else this.renderLibrary();
      }),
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
    if (this.editor) this.editor.saveBtn.disabled = !state.connected || this.saving;

    const libraryChanged = state.workoutLibrary !== prev?.workoutLibrary;
    if (libraryChanged) {
      this.workouts = state.workoutLibrary;
      if (this.saving) {
        // Show the newly saved/updated workout by returning to the full library.
        this.filters = clearWorkoutFilters();
        this.closeEditor();
      }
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
    if (this.editor) {
      this.editor.saveBtn.disabled = !this.connected;
      this.editor.saveBtn.textContent = "Save";
    }
    if (this.draft) {
      this.serverErrorActive = true;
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
    if (this.workouts.length === 0) return;

    const result = selectWorkoutLibrary(this.workouts, this.filters, this.ftpW);
    // Keep expanded sections across re-renders (filters, FTP re-rating), but
    // drop ids whose section is no longer visible.
    this.expandedSections = pruneExpandedSections(this.expandedSections, result.groups);
    const controls = this.buildLibraryControls(
      result.total,
      result.shown,
      result.activeFilters,
      result.difficultyCounts,
    );
    this.listEl.append(controls);
    this.restoreFilterFocus(controls);

    if (result.shown === 0) {
      this.pendingListToggle = null;
      this.listEl.append(this.buildFilteredEmpty(result.total));
      return;
    }
    for (const group of result.groups) {
      this.listEl.append(this.buildGroup(group));
    }
    this.restoreListToggleFocus();
  }

  private restoreListToggleFocus(): void {
    const subcategoryId = this.pendingListToggle;
    this.pendingListToggle = null;
    if (!subcategoryId) return;
    this.listEl
      .querySelector<HTMLButtonElement>(`[data-list-toggle="${subcategoryId}"]`)
      ?.focus();
  }

  private restoreFilterFocus(controls: HTMLElement): void {
    const filterKey = this.pendingFilterFocus;
    this.pendingFilterFocus = null;
    if (!filterKey) return;
    controls
      .querySelector<HTMLButtonElement>(`[data-filter-key="${filterKey}"]`)
      ?.focus();
  }

  private buildLibraryControls(
    total: number,
    shown: number,
    activeFilters: number,
    difficultyCounts: WorkoutDifficultyCounts,
  ): HTMLElement {
    const controls = div("library-controls");
    controls.setAttribute("role", "region");
    controls.setAttribute("aria-label", "Workout library filters");

    const makeRow = (
      label: string,
      id: string,
      keyPrefix: string,
      options: ReadonlyArray<{ value: string; label: string }>,
      selected: string,
      onSelect: (value: string) => void,
    ): HTMLElement => {
      const row = div("filter-row");
      const labelEl = span("filter-label", label);
      labelEl.id = id;
      const chips = div("filter-chips");
      chips.setAttribute("role", "group");
      chips.setAttribute("aria-labelledby", id);
      for (const option of options) {
        const chip = makeButton(option.label, { className: "filter-chip" });
        const active = option.value === selected;
        chip.classList.toggle("active", active);
        chip.setAttribute("aria-pressed", String(active));
        chip.dataset.filterKey = `${keyPrefix}:${option.value}`;
        chip.addEventListener("click", () => {
          this.pendingFilterFocus = `${keyPrefix}:${option.value}`;
          onSelect(option.value);
          this.renderLibrary();
        });
        chips.append(chip);
      }
      row.append(labelEl, chips);
      return row;
    };

    const categoryRow = makeRow(
      "Category",
      "wk-filter-category",
      "category",
      [
        { value: "all", label: "All" },
        ...WORKOUT_CATEGORIES.map((c) => ({ value: String(c.id), label: c.label })),
      ],
      String(this.filters.category),
      (value) => {
        this.filters = {
          ...this.filters,
          category: value === "all" ? "all" : Number(value),
        };
      },
    );

    const difficultyRow = makeRow(
      "Difficulty",
      "wk-filter-difficulty",
      "difficulty",
      [
        { value: "all", label: `All (${shown})` },
        ...WORKOUT_DIFFICULTIES.map((d) => ({
          value: String(d.id),
          label: `${d.label} (${difficultyCounts[d.id] ?? 0})`,
        })),
      ],
      String(this.filters.difficulty),
      (value) => {
        this.filters = {
          ...this.filters,
          difficulty: value === "all" ? "all" : Number(value),
        };
      },
    );

    const durationRow = makeRow(
      "Time",
      "wk-filter-duration",
      "duration",
      [
        { value: "all", label: "Any length" },
        ...DURATION_BUCKETS.map((b) => ({ value: b.id, label: b.label })),
      ],
      this.filters.duration,
      (value) => {
        this.filters = {
          ...this.filters,
          duration: value === "all" ? "all" : (value as DurationBucketId),
        };
      },
    );

    const status = div("filter-status");
    const statusInfo = div("filter-status-info");
    const countEl = span(
      "filter-count",
      `Showing ${shown} of ${total} workout${total === 1 ? "" : "s"}`,
    );
    countEl.setAttribute("aria-live", "polite");
    statusInfo.append(countEl);
    status.append(statusInfo);
    if (activeFilters > 0) {
      const clearBtn = makeButton(
        activeFilters === 1 ? "Clear filter" : `Clear ${activeFilters} filters`,
        { className: "clear-filters" },
      );
      clearBtn.dataset.filterKey = "clear";
      clearBtn.addEventListener("click", () => {
        this.pendingFilterFocus = "category:all";
        this.filters = clearWorkoutFilters();
        this.renderLibrary();
      });
      status.append(clearBtn);
    }

    controls.append(categoryRow, difficultyRow, durationRow, status);
    return controls;
  }

  private buildFilteredEmpty(total: number): HTMLElement {
    const box = div("library-empty");
    box.setAttribute("role", "status");
    const heading = document.createElement("h3");
    heading.textContent = "No workouts match these filters";
    const copy = document.createElement("p");
    copy.textContent = `None of the ${total} saved workout${total === 1 ? "" : "s"} fit the selected category, difficulty and time. Try clearing a filter.`;
    const clearBtn = makeButton("Clear filters", { className: "primary" });
    clearBtn.addEventListener("click", () => {
      this.pendingFilterFocus = "category:all";
      this.filters = clearWorkoutFilters();
      this.renderLibrary();
    });
    box.append(heading, copy, clearBtn);
    return box;
  }

  private buildGroup(group: WorkoutGroup): HTMLElement {
    const section = document.createElement("section");
    section.className = "workout-group";
    section.setAttribute("aria-label", `${group.category.label} workouts`);

    const head = div("workout-group-head");
    const title = document.createElement("h3");
    title.className = "workout-group-title";
    title.textContent = group.category.label;
    const count = span("workout-group-count", String(group.workouts.length));
    count.setAttribute("aria-label", `${group.workouts.length} workout${group.workouts.length === 1 ? "" : "s"}`);
    const blurb = span("workout-group-blurb", group.category.blurb);
    head.append(title, count, blurb);

    const subgroups = div("workout-subgroups");
    for (const subgroup of group.subgroups) {
      subgroups.append(this.buildSubgroup(subgroup));
    }
    section.append(head, subgroups);
    return section;
  }

  private buildSubgroup(subgroup: WorkoutSubgroup): HTMLElement {
    const sub = subgroup.subcategory;
    const expanded = this.expandedSections.has(sub.id);
    const titleId = `wk-sub-${sub.id}-title`;
    const rowsId = `wk-sub-${sub.id}-rows`;
    const listId = `wk-sub-${sub.id}-list`;

    const section = document.createElement("section");
    section.className = "workout-subgroup";
    section.dataset.subcategory = sub.id;
    section.setAttribute("aria-labelledby", titleId);
    section.classList.toggle("list-open", expanded);

    const head = div("workout-subgroup-head");
    const heading = div("workout-subgroup-heading");
    const title = document.createElement("h4");
    title.className = "workout-subgroup-title";
    title.id = titleId;
    title.textContent = sub.label;
    const count = span("workout-subgroup-count", String(subgroup.workouts.length));
    count.setAttribute(
      "aria-label",
      `${subgroup.workouts.length} workout${subgroup.workouts.length === 1 ? "" : "s"}`,
    );
    const blurb = span("workout-subgroup-blurb", sub.blurb);
    heading.append(title, count, blurb);

    // List mode is gated per subcategory section: defaults to compact rows and
    // reveals the detailed cards for this section only.
    const toggle = makeButton(expanded ? "Hide list" : "List mode", {
      className: "workout-list-toggle",
      ariaLabel: `${expanded ? "Hide" : "Show"} detailed list for ${sub.label}`,
      title: expanded
        ? `Back to compact rows for ${sub.label}`
        : `Show detailed cards for ${sub.label}`,
    });
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.setAttribute("aria-controls", listId);
    toggle.dataset.listToggle = sub.id;
    toggle.addEventListener("click", () => {
      this.expandedSections = toggleExpandedSection(this.expandedSections, sub.id);
      this.pendingListToggle = sub.id;
      this.renderLibrary();
    });
    head.append(heading, toggle);

    const rows = div("workout-subgroup-rows");
    rows.id = rowsId;
    rows.hidden = expanded;
    for (const w of subgroup.workouts) rows.append(this.buildCompactRow(w));

    const list = div("workout-group-list workout-subgroup-list");
    list.id = listId;
    list.hidden = !expanded;
    for (const w of subgroup.workouts) list.append(this.buildItem(w));

    section.append(head, rows, list);
    return section;
  }

  private buildCompactRow(w: Workout): HTMLElement {
    const summary = summarizeSteps(w.steps);
    const effort = workoutEffort(w, this.ftpW);
    const difficulty = workoutDifficultyInfo(effort.difficulty);
    const isActive = w.id === this.activeId;

    const row = div("workout-row");
    row.dataset.workoutId = w.id;
    row.classList.toggle("active", isActive);
    if (isActive) row.dataset.active = "true";

    const modeKind =
      summary.simCount > 0 ? (summary.ergCount > 0 ? "mixed" : "sim") : "erg";
    const mode = span(
      `workout-row-mode ${modeKind}`,
      modeKind === "mixed" ? "ERG+SIM" : modeKind === "sim" ? "SIM" : "ERG",
    );
    mode.title =
      modeKind === "mixed"
        ? "Mixed ERG power and SIM grade workout"
        : modeKind === "sim"
          ? "SIM grade workout"
          : "ERG power workout";

    const info = div("workout-row-info");
    const nameRow = div("workout-name");
    nameRow.append(document.createTextNode(w.name));
    if (w.id.startsWith("preset-")) {
      nameRow.append(span("badge preset", "preset"));
    }
    if (isActive) {
      nameRow.append(span("badge active-badge", "active"));
    }
    info.append(nameRow);

    const difficultyBadge = span(
      `badge difficulty-badge diff-${difficulty.key}`,
      difficulty.label,
    );
    difficultyBadge.title = `Difficulty: ${workoutEffortSummary(effort)}`;
    difficultyBadge.dataset.difficulty = difficulty.key;
    const badges = div("workout-row-badges");
    badges.append(
      difficultyBadge,
      span("badge time-badge", formatClock(workoutDurationS(w))),
    );

    const startBtn = makeButton("Start", {
      className: "primary workout-row-start",
      ariaLabel: `Start ${w.name}`,
      title: `Start ${w.name}`,
    });
    startBtn.disabled = !this.connected;
    startBtn.addEventListener("click", () => this.callbacks.onStart(w.id));

    row.append(mode, info, badges, startBtn);
    return row;
  }

  private buildItem(w: Workout): HTMLElement {
    const item = div("workout-item");
    const summary = summarizeSteps(w.steps);
    const meta = workoutClassification(w);
    const category = workoutCategoryInfo(meta.category);
    const effort = workoutEffort(w, this.ftpW);
    const difficulty = workoutDifficultyInfo(effort.difficulty);
    const isActive = w.id === this.activeId;
    item.classList.toggle("active", isActive);
    if (isActive) item.dataset.active = "true";

    const info = div("workout-info");
    const nameRow = div("workout-name");
    nameRow.append(document.createTextNode(w.name));
    if (w.id.startsWith("preset-")) {
      const badge = document.createElement("span");
      badge.className = "badge preset";
      badge.textContent = "preset";
      nameRow.append(badge);
    }
    if (isActive) {
      nameRow.append(span("badge active-badge", "active"));
    }
    if (summary.simCount > 0) {
      nameRow.append(
        modeBadge(WORKOUT_STEP_MODE_SIM, summary.ergCount > 0 ? "ERG + SIM" : "SIM"),
      );
    }

    const categoryBadge = span(`badge category-badge cat-${category.key}`, category.label);
    categoryBadge.title = category.blurb;
    const difficultyBadge = span(
      `badge difficulty-badge diff-${difficulty.key}`,
      difficulty.label,
    );
    difficultyBadge.title = `Difficulty: ${workoutEffortSummary(effort)}`;
    difficultyBadge.dataset.difficulty = difficulty.key;
    const badges = div("workout-badges");
    badges.append(
      categoryBadge,
      difficultyBadge,
      span("badge time-badge", formatClock(workoutDurationS(w))),
    );

    info.append(nameRow, badges);
    if (meta.description) {
      const description = document.createElement("p");
      description.className = "workout-description";
      description.textContent = meta.description;
      info.append(description);
    }

    const metaLine = div("workout-meta");
    const metaParts = [
      `${w.steps.length} step${w.steps.length === 1 ? "" : "s"}`,
      summary.modeLabel,
    ];
    if (summary.simCount > 0 && summary.gradeMinCentiPct !== null && summary.gradeMaxCentiPct !== null) {
      metaParts.push(
        `${formatGradePct(summary.gradeMinCentiPct)} → ${formatGradePct(summary.gradeMaxCentiPct)}`,
      );
    }
    if (effort.source === "steps") {
      metaParts.push(
        `IF ${effort.intensity.toFixed(2)}`,
        `Peak ${Math.round(effort.peakIntensity * 100)}% FTP`,
        `Load ${Math.round(effort.stressScore)}`,
      );
    }
    metaLine.textContent = metaParts.join(" · ");
    metaLine.title = workoutEffortSummary(effort);
    info.append(metaLine);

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

  // ---- Editor shell --------------------------------------------------------

  private openNew(): void {
    if (!this.connected) return;
    this.clearBanner();
    this.saving = false;
    this.draft = createDraft();
    this.editorMode = "data";
    this.selectedIndex = 0;
    this.showValidation = false;
    this.serverErrorActive = false;
    this.dragState = null;
    this.dragAnnouncement = "";
    this.renderEditor();
  }

  private openEdit(w: Workout): void {
    if (!this.connected) return;
    this.clearBanner();
    this.saving = false;
    this.draft = draftFromWorkout(w);
    this.editorMode = "data";
    this.selectedIndex = 0;
    this.showValidation = false;
    this.serverErrorActive = false;
    this.dragState = null;
    this.dragAnnouncement = "";
    this.renderEditor();
  }

  private closeEditor(): void {
    this.draft = null;
    this.saving = false;
    this.editor = null;
    this.dragState = null;
    this.dragAnnouncement = "";
    this.editorEl.hidden = true;
    this.editorEl.innerHTML = "";
    this.renderLibrary();
  }

  private setEditorError(message: string): void {
    if (!this.editor) return;
    this.editor.errorEl.textContent = message;
  }

  private clearBanner(): void {
    this.errorEl.hidden = true;
    this.errorEl.textContent = "";
  }

  private renderEditor(): void {
    const draft = this.draft;
    if (!draft) return;

    this.listEl.hidden = true;
    this.emptyEl.hidden = true;
    this.newBtn.hidden = true;
    this.editorEl.hidden = false;
    this.editorEl.innerHTML = "";

    const card = div("editor-card workout-creator");

    // Header + data-entry / drag & drop mode switch.
    const head = div("editor-head");
    const titleWrap = div("editor-title");
    const eyebrow = span("editor-eyebrow", draft.id ? "Edit workout" : "New workout");
    const h2 = document.createElement("h2");
    h2.textContent = draft.id ? "Workout creator" : "Build a workout";
    titleWrap.append(eyebrow, h2);

    const tabs = div("editor-tabs");
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Workout editing mode");
    const makeTab = (mode: EditorMode, label: string, id: string): HTMLButtonElement => {
      const btn = makeButton(label, { className: "editor-tab" });
      btn.id = id;
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-controls", "wk-view");
      btn.addEventListener("click", () => {
        if (this.editorMode === mode) return;
        this.editorMode = mode;
        this.dragAnnouncement = "";
        this.renderActiveView();
      });
      return btn;
    };
    const dataTab = makeTab("data", "Data entry", "wk-tab-data");
    const dragTab = makeTab("drag", "Drag & drop map", "wk-tab-drag");
    tabs.append(dataTab, dragTab);
    tabs.addEventListener("keydown", (ev) => {
      if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight") return;
      ev.preventDefault();
      const next: EditorMode = this.editorMode === "data" ? "drag" : "data";
      this.editorMode = next;
      this.dragAnnouncement = "";
      this.renderActiveView();
      this.editor?.tabs[next].focus();
    });
    head.append(titleWrap, tabs);

    // Name + live summary.
    const top = div("editor-top");
    const nameField = document.createElement("label");
    nameField.className = "field name-field";
    const nameLabel = span("field-label", "Workout name");
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.id = "wk-name";
    nameInput.placeholder = "e.g. Rolling Tempo";
    nameInput.maxLength = 48;
    nameInput.autocomplete = "off";
    nameInput.value = draft.name;
    nameInput.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft = setDraftName(this.draft, nameInput.value);
      this.onDraftEdited();
    });
    nameField.append(nameLabel, nameInput);

    const summaryEl = div("draft-summary");
    summaryEl.id = "wk-summary";
    summaryEl.setAttribute("aria-live", "polite");
    top.append(nameField, summaryEl);

    // Classification metadata: category, difficulty and a short focus note.
    const metaRow = div("editor-meta");

    const categoryField = document.createElement("label");
    categoryField.className = "field meta-field";
    categoryField.htmlFor = "wk-category";
    const categoryLabel = span("field-label", "Category");
    const categorySelect = document.createElement("select");
    categorySelect.id = "wk-category";
    for (const category of WORKOUT_CATEGORIES) {
      const opt = document.createElement("option");
      opt.value = String(category.id);
      opt.textContent = category.label;
      categorySelect.append(opt);
    }
    categorySelect.value = String(draft.category);
    categorySelect.addEventListener("change", () => {
      if (!this.draft) return;
      this.draft = setDraftCategory(this.draft, Number(categorySelect.value));
      this.onDraftEdited();
    });
    categoryField.append(categoryLabel, categorySelect);

    // Difficulty is derived live from the step targets at the rider's FTP; the
    // free-form selector is gone so labels cannot be misassigned.
    const difficultyField = div("field meta-field difficulty-field");
    const difficultyLabel = span("field-label", "Difficulty (auto)");
    const difficultyEl = div("difficulty-readout");
    difficultyEl.id = "wk-difficulty";
    difficultyField.append(difficultyLabel, difficultyEl);

    const descriptionField = document.createElement("label");
    descriptionField.className = "field meta-field description-field";
    descriptionField.htmlFor = "wk-description";
    const descriptionLabel = span("field-label", "Focus / description");
    const descriptionInput = document.createElement("input");
    descriptionInput.type = "text";
    descriptionInput.id = "wk-description";
    descriptionInput.placeholder = "What is this workout for? (optional)";
    descriptionInput.maxLength = MAX_WORKOUT_DESCRIPTION_LEN;
    descriptionInput.autocomplete = "off";
    descriptionInput.value = draft.description;
    descriptionInput.addEventListener("input", () => {
      if (!this.draft) return;
      this.draft = setDraftDescription(this.draft, descriptionInput.value);
      this.onDraftEdited();
    });
    descriptionField.append(descriptionLabel, descriptionInput);

    metaRow.append(categoryField, difficultyField, descriptionField);

    // Live mixed-mode profile preview.
    const chartWrap = div("editor-profile-wrap");
    const chartCanvas = document.createElement("canvas");
    chartCanvas.className = "workout-profile editor-profile";
    chartCanvas.width = 900;
    chartCanvas.height = 112;
    chartCanvas.setAttribute("role", "img");
    chartCanvas.setAttribute("aria-label", "Workout profile preview");
    const legend = div("editor-legend");
    legend.append(
      span("legend-item erg", "ERG power"),
      span("legend-item sim", "SIM grade"),
    );
    chartWrap.append(chartCanvas, legend);

    const viewEl = div("editor-view");
    viewEl.id = "wk-view";
    viewEl.setAttribute("role", "tabpanel");

    const actions = div("editor-actions");
    const saveBtn = makeButton("Save", { className: "primary" });
    saveBtn.disabled = !this.connected || this.saving;
    saveBtn.addEventListener("click", () => this.handleSave());
    const cancelBtn = makeButton("Cancel");
    cancelBtn.addEventListener("click", () => this.closeEditor());
    actions.append(saveBtn, cancelBtn);

    const errEl = div("editor-error");
    errEl.setAttribute("role", "alert");

    card.append(head, top, metaRow, chartWrap, viewEl, actions, errEl);
    this.editorEl.append(card);

    this.editor = {
      nameField,
      nameInput,
      descriptionField,
      descriptionInput,
      summaryEl,
      difficultyEl,
      chartCanvas,
      viewEl,
      saveBtn,
      errorEl: errEl,
      tabs: { data: dataTab, drag: dragTab },
    };
    this.renderActiveView();
  }

  private onDraftEdited(): void {
    this.serverErrorActive = false;
    this.refreshChrome();
  }

  private refreshChrome(): void {
    const draft = this.draft;
    const ed = this.editor;
    if (!draft || !ed) return;

    // Live totals and mixed-mode summary.
    const summary = summarizeDraft(draft);
    ed.summaryEl.innerHTML = "";
    const addSummary = (text: string, className = "summary-chip"): void => {
      ed.summaryEl.append(span(className, text));
    };
    addSummary(`${formatClock(summary.totalDurationS)} total`, "summary-chip strong");
    addSummary(`${summary.stepCount} interval${summary.stepCount === 1 ? "" : "s"}`);
    addSummary(summary.modeLabel, `summary-chip mode ${summary.simCount > 0 ? "mixed" : "erg"}`);
    if (summary.powerMinW !== null && summary.powerMaxW !== null) {
      addSummary(`ERG ${formatPowerRange(summary.powerMinW, summary.powerMaxW)}`);
    }
    if (summary.gradeMinCentiPct !== null && summary.gradeMaxCentiPct !== null) {
      const gradeText =
        summary.gradeMinCentiPct === summary.gradeMaxCentiPct
          ? formatGradePct(summary.gradeMinCentiPct)
          : `${formatGradePct(summary.gradeMinCentiPct)} → ${formatGradePct(summary.gradeMaxCentiPct)}`;
      addSummary(`SIM ${gradeText}`);
    }

    this.renderDifficultyReadout(ed.difficultyEl, draft);
    drawPowerProfile(ed.chartCanvas, draft.steps);

    const issues = validateDraftIssues(draft);
    const showIssues = this.showValidation;
    const invalidStep = (index: number): boolean =>
      showIssues && issues.some((i) => (i.path === "step" && i.index === index) || i.path === "steps");
    ed.nameInput.setAttribute(
      "aria-invalid",
      showIssues && issues.some((i) => i.path === "name") ? "true" : "false",
    );
    ed.nameField.classList.toggle(
      "invalid",
      showIssues && issues.some((i) => i.path === "name"),
    );
    const descriptionInvalid =
      showIssues && issues.some((i) => i.path === "description");
    ed.descriptionInput.setAttribute(
      "aria-invalid",
      descriptionInvalid ? "true" : "false",
    );
    ed.descriptionField.classList.toggle("invalid", descriptionInvalid);
    ed.viewEl.querySelectorAll<HTMLElement>("tr.step-row").forEach((row) => {
      row.classList.toggle("invalid", invalidStep(Number(row.dataset.stepIndex)));
    });
    ed.viewEl.querySelectorAll<HTMLElement>(".tl-block").forEach((block) => {
      block.classList.toggle("invalid", invalidStep(Number(block.dataset.stepIndex)));
    });

    if (this.serverErrorActive) return;
    if (showIssues) {
      this.setEditorError(validateDraft(draft) ?? "");
    } else {
      this.setEditorError("");
    }
  }

  private renderDifficultyReadout(el: HTMLElement, draft: WorkoutDraft): void {
    const effort = workoutEffort(
      { steps: draft.steps, difficulty: draft.difficulty },
      this.ftpW,
    );
    const info = workoutDifficultyInfo(effort.difficulty);
    el.innerHTML = "";
    const badge = span(`badge difficulty-badge diff-${info.key}`, info.label);
    const noteText =
      effort.source === "steps"
        ? `${Math.round(effort.averageIntensity * 100)}% FTP avg · IF ${effort.intensity.toFixed(2)} · Peak ${Math.round(effort.peakIntensity * 100)}% FTP`
        : "Add timed steps to compute";
    const note = span("difficulty-note", noteText);
    el.title = `Difficulty: ${workoutEffortSummary(effort)}`;
    el.append(badge, note);
  }

  private renderActiveView(): void {
    const draft = this.draft;
    const ed = this.editor;
    if (!draft || !ed) return;

    for (const mode of ["data", "drag"] as const) {
      const tab = ed.tabs[mode];
      const on = this.editorMode === mode;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
    }
    ed.viewEl.dataset.mode = this.editorMode;
    ed.viewEl.setAttribute(
      "aria-labelledby",
      this.editorMode === "data" ? "wk-tab-data" : "wk-tab-drag",
    );
    this.dragState = null;
    ed.viewEl.innerHTML = "";
    if (this.editorMode === "data") {
      this.renderDataView(ed.viewEl);
    } else {
      this.renderDragView(ed.viewEl);
    }
    this.refreshChrome();
  }

  private applyDraft(next: WorkoutDraft, selected?: number, announcement?: string): void {
    if (!this.draft) return;
    this.draft = next;
    this.serverErrorActive = false;
    const maxIndex = Math.max(0, next.steps.length - 1);
    const wanted = selected !== undefined ? selected : this.selectedIndex;
    this.selectedIndex = Math.max(0, Math.min(wanted, maxIndex));
    if (announcement !== undefined) this.dragAnnouncement = announcement;
    this.renderActiveView();
  }

  private patchStep(index: number, patch: DraftStepInput): void {
    if (!this.draft) return;
    this.draft = updateStep(this.draft, index, patch);
    this.selectedIndex = Math.max(0, Math.min(this.selectedIndex, Math.max(0, this.draft.steps.length - 1)));
    this.onDraftEdited();
  }

  private moveStepBy(index: number, delta: number): void {
    if (!this.draft) return;
    const to = index + delta;
    if (to < 0 || to >= this.draft.steps.length) return;
    const next = moveStep(this.draft, index, to);
    if (next === this.draft) return;
    this.applyDraft(next, to, `Moved interval ${index + 1} to position ${to + 1}.`);
  }

  private duplicateStepAt(index: number): void {
    if (!this.draft) return;
    const next = duplicateStep(this.draft, index);
    if (next === this.draft) return;
    this.applyDraft(next, index + 1, `Duplicated interval ${index + 1}.`);
  }

  private deleteStepAt(index: number): void {
    if (!this.draft) return;
    const next = removeStep(this.draft, index);
    if (next === this.draft) return;
    this.applyDraft(
      next,
      Math.min(index, next.steps.length - 1),
      `Removed interval ${index + 1}.`,
    );
  }

  // ---- Data-entry mode -----------------------------------------------------

  private renderDataView(container: HTMLElement): void {
    const draft = this.draft;
    if (!draft) return;

    const hint = div("view-hint");
    hint.textContent =
      "Edit each interval as a row. Set both start and end targets for a ramp; keep them equal for a steady block. Durations use minutes : seconds.";

    if (draft.steps.length === 0) {
      const empty = div("view-empty");
      empty.textContent = "No intervals yet — add one below to get started.";
      container.append(hint, empty);
    } else {
      const wrap = div("step-table-wrap");
      const table = document.createElement("table");
      table.className = "step-table";
      const thead = document.createElement("thead");
      const headRow = document.createElement("tr");
      const headings: Array<[string, string]> = [
        ["#", "col-num"],
        ["Label", "col-label"],
        ["Duration (mm:ss)", "col-duration"],
        ["Mode", "col-mode"],
        ["Start → end target", "col-target"],
        ["Cadence", "col-cadence"],
        ["", "col-actions"],
      ];
      for (const [label, cls] of headings) {
        const th = document.createElement("th");
        th.scope = "col";
        th.className = cls;
        th.textContent = label;
        headRow.append(th);
      }
      thead.append(headRow);
      const tbody = document.createElement("tbody");
      draft.steps.forEach((step, index) => {
        tbody.append(this.buildDataRow(step, index));
      });
      table.append(thead, tbody);
      wrap.append(table);
      container.append(hint, wrap);
    }

    const footer = div("step-table-footer");
    const addBtn = makeButton("+ Add interval", { className: "add-step-btn" });
    addBtn.addEventListener("click", () => {
      if (!this.draft) return;
      const next = addStep(this.draft);
      this.applyDraft(
        next,
        next.steps.length - 1,
        `Added interval ${next.steps.length}.`,
      );
      const rows = this.editor?.viewEl.querySelectorAll<HTMLTableRowElement>("tr.step-row");
      rows?.[rows.length - 1]?.querySelector<HTMLInputElement>(".step-label")?.focus();
    });
    const tip = span(
      "view-footnote",
      "Tip: switch to Drag & drop map to reorder blocks and insert interval templates.",
    );
    footer.append(addBtn, tip);
    container.append(footer);
  }

  private buildDataRow(step: DraftStep, index: number): HTMLTableRowElement {
    const row = document.createElement("tr");
    row.className = "step-row";
    row.dataset.stepIndex = String(index);
    const n = index + 1;
    const isSim = step.mode === WORKOUT_STEP_MODE_SIM;

    const numCell = document.createElement("td");
    numCell.className = "col-num";
    numCell.append(span("step-index", String(n)));

    const labelCell = document.createElement("td");
    labelCell.className = "col-label";
    const labelInput = document.createElement("input");
    labelInput.type = "text";
    labelInput.className = "step-label";
    labelInput.placeholder = "Label";
    labelInput.maxLength = 32;
    labelInput.value = step.label;
    labelInput.setAttribute("aria-label", `Interval ${n} label`);
    labelInput.addEventListener("input", () => this.patchStep(index, { label: labelInput.value }));
    labelCell.append(labelInput);

    const durationCell = document.createElement("td");
    durationCell.className = "col-duration";
    const durationWrap = div("duration-inputs");
    const mins = document.createElement("input");
    mins.type = "number";
    mins.className = "num dur-min";
    mins.min = "0";
    mins.max = "60";
    mins.step = "1";
    mins.value = String(Math.floor(Math.max(0, step.durationS) / 60));
    mins.title = "Minutes";
    mins.setAttribute("aria-label", `Interval ${n} minutes`);
    const sep = span("duration-sep", ":");
    const secs = document.createElement("input");
    secs.type = "number";
    secs.className = "num dur-sec";
    secs.min = "0";
    secs.max = "59";
    secs.step = "1";
    secs.value = String(Math.max(0, step.durationS) % 60);
    secs.title = "Seconds";
    secs.setAttribute("aria-label", `Interval ${n} seconds`);
    const updateDuration = (): void => {
      const mRaw = mins.value.trim();
      const sRaw = secs.value.trim();
      const m = mRaw === "" ? 0 : Number(mRaw);
      const s = sRaw === "" ? 0 : Number(sRaw);
      const mm = Number.isFinite(m) ? Math.trunc(m) : 0;
      const ss = Number.isFinite(s) ? Math.trunc(s) : 0;
      this.patchStep(index, { durationS: mm * 60 + ss });
    };
    mins.addEventListener("input", updateDuration);
    secs.addEventListener("input", updateDuration);
    durationWrap.append(mins, sep, secs);
    durationCell.append(durationWrap);

    const modeCell = document.createElement("td");
    modeCell.className = "col-mode";
    const modeSelect = document.createElement("select");
    modeSelect.className = "mode-select";
    modeSelect.setAttribute("aria-label", `Interval ${n} target mode`);
    const ergOpt = document.createElement("option");
    ergOpt.value = String(WORKOUT_STEP_MODE_ERG);
    ergOpt.textContent = "ERG power";
    const simOpt = document.createElement("option");
    simOpt.value = String(WORKOUT_STEP_MODE_SIM);
    simOpt.textContent = "SIM grade";
    modeSelect.append(ergOpt, simOpt);
    modeSelect.value = isSim ? String(WORKOUT_STEP_MODE_SIM) : String(WORKOUT_STEP_MODE_ERG);
    modeSelect.addEventListener("change", () => {
      if (!this.draft) return;
      this.draft = setStepMode(this.draft, index, Number(modeSelect.value));
      this.serverErrorActive = false;
      this.renderActiveView();
    });
    modeCell.append(modeSelect);

    const targetCell = document.createElement("td");
    targetCell.className = "col-target";
    const targetWrap = div(`target-ramp ${isSim ? "sim" : "erg"}`);
    const makeTargetInput = (which: "start" | "end"): HTMLInputElement => {
      const inp = document.createElement("input");
      inp.type = "number";
      inp.className = `step-target-input ${which}`;
      const side = which === "start" ? "Start" : "End";
      if (isSim) {
        inp.min = "-20";
        inp.max = "20";
        inp.step = "0.1";
        inp.value = centiToGradeInput(
          which === "start" ? step.startGradeCentiPct : step.endGradeCentiPct,
        );
        inp.title = `${side} grade (%)`;
        inp.setAttribute("aria-label", `Interval ${n} ${which} grade percent`);
      } else {
        inp.min = "0";
        inp.max = "2000";
        inp.step = "1";
        inp.value = String(which === "start" ? step.startPowerW : step.endPowerW);
        inp.title = `${side} power (W)`;
        inp.setAttribute("aria-label", `Interval ${n} ${which} power watts`);
      }
      inp.addEventListener("input", () => {
        const raw = inp.value.trim();
        const parsed = raw === "" ? 0 : Number(raw);
        const num = Number.isFinite(parsed) ? parsed : 0;
        if (isSim) {
          const centi = Math.round(num * 100);
          this.patchStep(
            index,
            which === "start"
              ? { startGradeCentiPct: centi }
              : { endGradeCentiPct: centi },
          );
        } else {
          const watts = Math.trunc(num);
          this.patchStep(
            index,
            which === "start" ? { startPowerW: watts } : { endPowerW: watts },
          );
        }
      });
      return inp;
    };
    targetWrap.append(
      makeTargetInput("start"),
      span("arrow", "→"),
      makeTargetInput("end"),
      span("unit", isSim ? "%" : "W"),
    );
    targetCell.append(targetWrap);

    const cadenceCell = document.createElement("td");
    cadenceCell.className = "col-cadence";
    const cadenceWrap = div("cadence-inputs");
    const cadenceInput = document.createElement("input");
    cadenceInput.type = "number";
    cadenceInput.className = "num cadence-input";
    cadenceInput.min = "30";
    cadenceInput.max = "200";
    cadenceInput.step = "1";
    cadenceInput.placeholder = "—";
    cadenceInput.value = step.targetCadenceRpm > 0 ? String(step.targetCadenceRpm) : "";
    cadenceInput.title = "Cadence cue (rpm, optional)";
    cadenceInput.setAttribute("aria-label", `Interval ${n} cadence cue rpm, optional`);
    cadenceInput.addEventListener("input", () => {
      const raw = cadenceInput.value.trim();
      if (raw === "") {
        this.patchStep(index, { targetCadenceRpm: 0 });
        return;
      }
      const v = Number(raw);
      this.patchStep(index, { targetCadenceRpm: Number.isFinite(v) ? Math.trunc(v) : 0 });
    });
    cadenceWrap.append(cadenceInput, span("unit", "rpm"));
    cadenceCell.append(cadenceWrap);

    const actionsCell = document.createElement("td");
    actionsCell.className = "col-actions";
    const actionsWrap = div("row-actions");
    const upBtn = makeButton("↑", {
      className: "icon-btn",
      title: "Move up",
      ariaLabel: `Move interval ${n} up`,
    });
    upBtn.disabled = index === 0;
    upBtn.addEventListener("click", () => this.moveStepBy(index, -1));
    const downBtn = makeButton("↓", {
      className: "icon-btn",
      title: "Move down",
      ariaLabel: `Move interval ${n} down`,
    });
    downBtn.disabled = index >= (this.draft?.steps.length ?? 1) - 1;
    downBtn.addEventListener("click", () => this.moveStepBy(index, 1));
    const dupBtn = makeButton("⧉", {
      className: "icon-btn",
      title: "Duplicate",
      ariaLabel: `Duplicate interval ${n}`,
    });
    dupBtn.addEventListener("click", () => this.duplicateStepAt(index));
    const delBtn = makeButton("✕", {
      className: "icon-btn danger",
      title: "Remove",
      ariaLabel: `Remove interval ${n}`,
    });
    delBtn.disabled = (this.draft?.steps.length ?? 1) <= 1;
    delBtn.addEventListener("click", () => this.deleteStepAt(index));
    actionsWrap.append(upBtn, downBtn, dupBtn, delBtn);
    actionsCell.append(actionsWrap);

    row.append(numCell, labelCell, durationCell, modeCell, targetCell, cadenceCell, actionsCell);
    return row;
  }

  // ---- Drag & drop map mode ------------------------------------------------

  private renderDragView(container: HTMLElement): void {
    const draft = this.draft;
    if (!draft) return;
    const layout = div("drag-layout");

    // Palette.
    const palette = document.createElement("aside");
    palette.className = "template-palette";
    palette.setAttribute("aria-label", "Interval templates");
    const paletteHead = div("palette-head");
    paletteHead.append(
      span("section-label", "Interval palette"),
      span("palette-hint", "Drag onto a gap, or Add after the selected block"),
    );
    const paletteGrid = div("palette-grid");
    for (const tpl of STEP_TEMPLATES) {
      paletteGrid.append(this.buildPaletteCard(tpl));
    }
    palette.append(paletteHead, paletteGrid);

    // Timeline map.
    const panel = document.createElement("section");
    panel.className = "timeline-panel";
    panel.setAttribute("aria-label", "Workout map");
    const timelineHead = div("timeline-head");
    timelineHead.append(
      span("section-label", "Workout map"),
      span("timeline-hint", "Drag blocks to reorder · drop on a gap line to insert"),
    );
    const scroller = div("timeline-scroll");
    const track = div("timeline-track");
    track.setAttribute("role", "list");
    track.setAttribute("aria-label", "Workout intervals");

    if (draft.steps.length === 0) {
      const empty = div("timeline-empty");
      empty.textContent = "Drop an interval template here to start your workout map.";
      track.append(this.buildTimelineGap(0), empty);
    } else {
      for (let i = 0; i <= draft.steps.length; i++) {
        track.append(this.buildTimelineGap(i));
        if (i < draft.steps.length) track.append(this.buildTimelineBlock(draft.steps[i], i));
      }
    }
    scroller.append(track);
    panel.append(timelineHead, scroller, this.buildSelectedBar(draft));
    const live = div("drag-live");
    live.setAttribute("role", "status");
    live.setAttribute("aria-live", "polite");
    live.textContent = this.dragAnnouncement;
    panel.append(live);

    layout.append(palette, panel);
    container.append(layout);
  }

  private buildPaletteCard(tpl: StepTemplate): HTMLElement {
    const card = div(`palette-item ${tpl.mode === WORKOUT_STEP_MODE_SIM ? "sim" : "erg"}`);
    card.draggable = true;
    card.dataset.templateId = tpl.id;
    card.title = `Drag onto the map to insert ${tpl.name}, or use Add after the selected block`;

    const top = div("palette-top");
    top.append(modeBadge(tpl.mode), span("palette-name", tpl.name));
    const meta = div("palette-meta");
    meta.textContent = `${formatStepTargetWithMode(tpl)} · ${formatClock(tpl.durationS)}`;
    const hint = span("palette-kind", tpl.hint);

    const addBtn = makeButton("Add", {
      className: "palette-add",
      ariaLabel: `Add ${tpl.name} after the selected block`,
    });
    addBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.addTemplateAtSelection(tpl.id);
    });

    card.append(top, meta, hint, addBtn);

    card.addEventListener("click", (ev) => {
      if (ev.target instanceof HTMLElement && ev.target.closest("button")) return;
      this.addTemplateAtSelection(tpl.id);
    });

    card.addEventListener("dragstart", (ev) => {
      this.dragState = { kind: "template", templateId: tpl.id };
      card.classList.add("dragging");
      this.editor?.viewEl.querySelector(".timeline-track")?.classList.add("is-dragging");
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "copy";
        try {
          ev.dataTransfer.setData("text/plain", `template:${tpl.id}`);
        } catch {
          // Some environments disallow setData in synthetic events.
        }
      }
    });
    card.addEventListener("dragend", () => this.clearDragUi());
    return card;
  }

  private buildTimelineGap(gapIndex: number): HTMLElement {
    const gap = div("timeline-gap");
    gap.dataset.gapIndex = String(gapIndex);
    gap.setAttribute("aria-hidden", "true");
    gap.append(span("gap-line"));
    gap.addEventListener("dragover", (ev) => {
      if (!this.dragState) return;
      ev.preventDefault();
      if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = this.dragState.kind === "step" ? "move" : "copy";
      }
      this.setDropIndicator(gapIndex);
    });
    gap.addEventListener("drop", (ev) => {
      if (!this.dragState) return;
      ev.preventDefault();
      ev.stopPropagation();
      this.handleDrop(gapIndex);
    });
    return gap;
  }

  private buildTimelineBlock(step: DraftStep, index: number): HTMLElement {
    const sim = step.mode === WORKOUT_STEP_MODE_SIM;
    const block = div(
      `tl-block ${sim ? "sim" : "erg"}${index === this.selectedIndex ? " selected" : ""}`,
    );
    block.draggable = true;
    block.tabIndex = 0;
    block.dataset.stepIndex = String(index);
    block.setAttribute("role", "listitem");
    block.setAttribute(
      "aria-label",
      `Interval ${index + 1}: ${step.label || "Untitled"}, ${sim ? "SIM grade" : "ERG power"} ${formatStepTarget(step)}, ${formatClock(step.durationS)}`,
    );
    block.style.flexGrow = String(Math.max(1, step.durationS));
    block.style.flexBasis = "0";

    const top = div("tl-top");
    top.append(
      span("tl-index", `#${index + 1}`),
      modeBadge(step.mode, sim ? "SIM" : "ERG"),
    );
    const label = div("tl-label");
    label.textContent = step.label || `Step ${index + 1}`;
    label.title = label.textContent;
    const target = div("tl-target");
    target.textContent = formatStepTarget(step);
    const duration = div("tl-duration");
    duration.textContent = `${formatClock(step.durationS)}${
      step.targetCadenceRpm > 0 ? ` · ${step.targetCadenceRpm} rpm` : ""
    }`;

    const actions = div("tl-actions");
    const n = index + 1;
    const upBtn = makeButton("↑", {
      className: "icon-btn",
      title: "Move up",
      ariaLabel: `Move interval ${n} up`,
    });
    upBtn.disabled = index === 0;
    upBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.moveStepBy(index, -1);
    });
    const downBtn = makeButton("↓", {
      className: "icon-btn",
      title: "Move down",
      ariaLabel: `Move interval ${n} down`,
    });
    const lastIndex = (this.draft?.steps.length ?? 1) - 1;
    downBtn.disabled = index === lastIndex;
    downBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.moveStepBy(index, 1);
    });
    const dupBtn = makeButton("⧉", {
      className: "icon-btn",
      title: "Duplicate",
      ariaLabel: `Duplicate interval ${n}`,
    });
    dupBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.duplicateStepAt(index);
    });
    const delBtn = makeButton("✕", {
      className: "icon-btn danger",
      title: "Remove",
      ariaLabel: `Remove interval ${n}`,
    });
    delBtn.disabled = (this.draft?.steps.length ?? 1) <= 1;
    delBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.deleteStepAt(index);
    });
    actions.append(upBtn, downBtn, dupBtn, delBtn);

    block.append(top, label, target, duration, actions);

    block.addEventListener("click", (ev) => {
      if (ev.target instanceof HTMLElement && ev.target.closest("button")) return;
      if (this.selectedIndex === index) return;
      this.selectedIndex = index;
      this.renderActiveView();
    });
    block.addEventListener("keydown", (ev) => {
      if (ev.target !== block) return;
      if (ev.key !== "Enter" && ev.key !== " ") return;
      ev.preventDefault();
      if (this.selectedIndex === index) return;
      this.selectedIndex = index;
      this.renderActiveView();
    });

    block.addEventListener("dragover", (ev) => {
      if (!this.dragState) return;
      ev.preventDefault();
      if (ev.dataTransfer) {
        ev.dataTransfer.dropEffect = this.dragState.kind === "step" ? "move" : "copy";
      }
      const rect = block.getBoundingClientRect();
      const before = ev.clientX < rect.left + rect.width / 2;
      this.setDropIndicator(before ? index : index + 1);
    });
    block.addEventListener("drop", (ev) => {
      if (!this.dragState) return;
      ev.preventDefault();
      ev.stopPropagation();
      const rect = block.getBoundingClientRect();
      const before = ev.clientX < rect.left + rect.width / 2;
      this.handleDrop(before ? index : index + 1);
    });
    block.addEventListener("dragstart", (ev) => {
      if (ev.target instanceof HTMLElement && ev.target.closest("button")) {
        ev.preventDefault();
        return;
      }
      this.dragState = { kind: "step", from: index };
      block.classList.add("dragging");
      this.editor?.viewEl.querySelector(".timeline-track")?.classList.add("is-dragging");
      if (ev.dataTransfer) {
        ev.dataTransfer.effectAllowed = "move";
        try {
          ev.dataTransfer.setData("text/plain", `step:${index}`);
        } catch {
          // ignore synthetic dataTransfer restrictions
        }
      }
    });
    block.addEventListener("dragend", () => this.clearDragUi());
    return block;
  }

  private buildSelectedBar(draft: WorkoutDraft): HTMLElement {
    const bar = div("selected-bar");
    const info = div("selected-info");
    const selected = draft.steps[this.selectedIndex];
    if (selected) {
      const n = this.selectedIndex + 1;
      info.append(
        span("selected-tag", `Selected #${n}`),
        span("selected-label", selected.label || `Step ${n}`),
        modeBadge(selected.mode),
        span(
          "selected-target",
          `${formatStepTarget(selected)} · ${formatClock(selected.durationS)}`,
        ),
      );
      const actions = div("selected-actions");
      const upBtn = makeButton("↑", {
        className: "icon-btn",
        title: "Move up",
        ariaLabel: `Move interval ${n} up`,
      });
      upBtn.disabled = this.selectedIndex === 0;
      upBtn.addEventListener("click", () => this.moveStepBy(this.selectedIndex, -1));
      const downBtn = makeButton("↓", {
        className: "icon-btn",
        title: "Move down",
        ariaLabel: `Move interval ${n} down`,
      });
      downBtn.disabled = this.selectedIndex >= draft.steps.length - 1;
      downBtn.addEventListener("click", () => this.moveStepBy(this.selectedIndex, 1));
      const dupBtn = makeButton("⧉", {
        className: "icon-btn",
        title: "Duplicate",
        ariaLabel: `Duplicate interval ${n}`,
      });
      dupBtn.addEventListener("click", () => this.duplicateStepAt(this.selectedIndex));
      const delBtn = makeButton("✕", {
        className: "icon-btn danger",
        title: "Remove",
        ariaLabel: `Remove interval ${n}`,
      });
      delBtn.disabled = draft.steps.length <= 1;
      delBtn.addEventListener("click", () => this.deleteStepAt(this.selectedIndex));
      actions.append(upBtn, downBtn, dupBtn, delBtn);
      bar.append(info, actions);
    } else {
      info.append(span("selected-tag", "No intervals"));
      bar.append(info);
    }
    return bar;
  }

  private addTemplateAtSelection(templateId: string): void {
    if (!this.draft) return;
    const before = this.draft.steps.length;
    const insertAt =
      before === 0
        ? 0
        : Math.min(before, Math.max(0, this.selectedIndex) + 1);
    const next = insertTemplate(this.draft, templateId, insertAt);
    if (next === this.draft) return;
    const tpl = STEP_TEMPLATES.find((t) => t.id === templateId);
    this.applyDraft(
      next,
      insertAt,
      `Added ${tpl?.name ?? "interval"} at position ${insertAt + 1}.`,
    );
  }

  private setDropIndicator(gapIndex: number): void {
    const root = this.editor?.viewEl;
    if (!root) return;
    root.querySelectorAll<HTMLElement>(".timeline-gap").forEach((gap) => {
      gap.classList.toggle("active", Number(gap.dataset.gapIndex) === gapIndex);
    });
  }

  private clearDragUi(): void {
    this.dragState = null;
    const root = this.editor?.viewEl;
    if (!root) return;
    root.querySelectorAll(".dragging").forEach((el) => el.classList.remove("dragging"));
    root.querySelectorAll(".timeline-gap.active").forEach((el) => el.classList.remove("active"));
    root.querySelector(".timeline-track")?.classList.remove("is-dragging");
  }

  private handleDrop(gapIndex: number): void {
    const drag = this.dragState;
    const draft = this.draft;
    this.clearDragUi();
    if (!drag || !draft) return;

    if (drag.kind === "template") {
      const tpl = STEP_TEMPLATES.find((t) => t.id === drag.templateId);
      const before = draft.steps.length;
      const at = Math.max(0, Math.min(before, gapIndex));
      const next = insertTemplate(draft, drag.templateId, at);
      if (next === draft) return;
      this.applyDraft(next, at, `Inserted ${tpl?.name ?? "interval"} at position ${at + 1}.`);
      return;
    }

    const len = draft.steps.length;
    const next = reorderStepToGap(draft, drag.from, gapIndex);
    const to = Math.max(0, Math.min(len - 1, drag.from < gapIndex ? gapIndex - 1 : gapIndex));
    const moved = next !== draft;
    this.applyDraft(
      next,
      to,
      moved ? `Moved interval ${drag.from + 1} to position ${to + 1}.` : "",
    );
  }

  // ---- Save ----------------------------------------------------------------

  private handleSave(): void {
    const draft = this.draft;
    if (!draft || this.saving) return;
    if (!this.connected) {
      this.setEditorError("Not connected to the server.");
      return;
    }
    this.showValidation = true;
    const err = validateDraft(draft);
    if (err) {
      this.refreshChrome();
      this.setEditorError(err);
      return;
    }
    this.serverErrorActive = false;
    this.setEditorError("");
    this.saving = true;
    if (this.editor) {
      this.editor.saveBtn.disabled = true;
      this.editor.saveBtn.textContent = "Saving…";
    }
    this.callbacks.onSave(toWorkout(withDerivedDifficulty(draft, this.ftpW)));
  }
}
