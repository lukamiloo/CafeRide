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
  subcategoryInfo,
  workoutSubcategory,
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
  workoutDurationS,
  type DurationBucketId,
} from "./workouts/workout-filters";
import {
  createDefaultExplorerState,
  selectWorkoutExplorer,
  type WorkoutExplorerState,
  type WorkoutExplorerView,
} from "./workouts/workout-explorer";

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
  /** Split-pane Explorer state: search query, selected section and selects. */
  private explorerState: WorkoutExplorerState = createDefaultExplorerState();
  /** Persistent Explorer shell; rebuilt only after leaving the editor. */
  private explorerEl: HTMLElement | null = null;
  private catListEl: HTMLElement | null = null;
  private searchInput: HTMLInputElement | null = null;
  private difficultySelect: HTMLSelectElement | null = null;
  private durationSelect: HTMLSelectElement | null = null;
  private paneTitleEl: HTMLElement | null = null;
  private paneBlurbEl: HTMLElement | null = null;
  private paneCountEl: HTMLElement | null = null;
  private cardsEl: HTMLElement | null = null;
  /** Selector of the rebuilt Explorer control to re-focus after a render. */
  private pendingExplorerFocus: string | null = null;
  /** Rider FTP used for effective difficulty labels (Bike Locker → Rider). */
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
      const savedDraft = this.draft;
      this.workouts = state.workoutLibrary;
      if (this.saving) {
        // Show the newly saved/updated workout by resetting the Explorer to its
        // defaults (search cleared, difficulty/time All) and selecting the
        // saved workout's category + section so it is immediately visible.
        const saved = savedDraft
          ? savedDraft.id
            ? state.workoutLibrary.find((w) => w.id === savedDraft.id)
            : [...state.workoutLibrary]
                .reverse()
                .find((w) => w.name === savedDraft.name.trim())
          : undefined;
        const defaults = createDefaultExplorerState();
        this.explorerState = saved
          ? { ...defaults, sectionId: workoutSubcategory(saved).id }
          : defaults;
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

  // ---- Library (split-pane Explorer) ----------------------------------------

  private renderLibrary(): void {
    if (this.draft) return;
    this.newBtn.hidden = false;
    this.newBtn.disabled = !this.connected;
    const hasWorkouts = this.workouts.length > 0;
    this.emptyEl.hidden = hasWorkouts;
    this.listEl.hidden = !hasWorkouts;
    if (!hasWorkouts) {
      this.listEl.innerHTML = "";
      this.resetExplorerDom();
      this.pendingExplorerFocus = null;
      return;
    }
    if (!this.explorerEl) this.buildExplorerShell();
    this.refreshExplorer();
  }

  private resetExplorerDom(): void {
    this.explorerEl = null;
    this.catListEl = null;
    this.searchInput = null;
    this.difficultySelect = null;
    this.durationSelect = null;
    this.paneTitleEl = null;
    this.paneBlurbEl = null;
    this.paneCountEl = null;
    this.cardsEl = null;
  }

  // Builds the persistent Explorer frame once: the search box, selects, pane
  // header and cards container keep their element identity across refreshes so
  // typing in the search box never loses focus or caret position.
  private buildExplorerShell(): void {
    this.listEl.innerHTML = "";

    const explorer = div("library-explorer");

    const sidebar = document.createElement("aside");
    sidebar.className = "library-sidebar";
    sidebar.setAttribute("aria-label", "Workout browser");

    const search = div("library-search");
    search.innerHTML =
      '<svg class="library-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"></circle><path d="M20 20l-3.5-3.5"></path></svg>';
    const searchInput = document.createElement("input");
    searchInput.type = "search";
    searchInput.id = "wk-explorer-search";
    searchInput.className = "library-search-input";
    searchInput.placeholder = "Search workouts…";
    searchInput.autocomplete = "off";
    searchInput.spellcheck = false;
    searchInput.setAttribute("aria-label", "Search workouts");
    searchInput.addEventListener("input", () => {
      this.setExplorerQuery(searchInput.value);
    });
    searchInput.addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape" || searchInput.value === "") return;
      ev.preventDefault();
      searchInput.value = "";
      this.setExplorerQuery("");
    });
    search.append(searchInput);

    const categoryLabel = div("library-side-label");
    categoryLabel.id = "wk-explorer-categories-label";
    categoryLabel.textContent = "Categories";
    const catList = div("library-cats");
    catList.setAttribute("role", "group");
    catList.setAttribute("aria-labelledby", categoryLabel.id);

    const filterLabel = div("library-side-label");
    filterLabel.id = "wk-explorer-filters-label";
    filterLabel.textContent = "Filters";
    const filters = div("library-side-filters");
    filters.setAttribute("role", "group");
    filters.setAttribute("aria-labelledby", filterLabel.id);
    filters.append(filterLabel);

    const makeSelect = (
      id: string,
      label: string,
      onChange: (value: string) => void,
    ): HTMLSelectElement => {
      const row = div("library-select");
      const text = document.createElement("label");
      text.className = "library-select-label";
      text.htmlFor = id;
      text.textContent = label;
      const control = span("library-select-control");
      const select = document.createElement("select");
      select.id = id;
      select.className = "library-select-input";
      select.addEventListener("change", () => onChange(select.value));
      const caret = span("library-select-caret", "▾");
      caret.setAttribute("aria-hidden", "true");
      control.append(select, caret);
      row.append(text, control);
      filters.append(row);
      return select;
    };

    const difficultySelect = makeSelect(
      "wk-explorer-difficulty",
      "Difficulty",
      (value) => {
        this.explorerState = {
          ...this.explorerState,
          filters: {
            ...this.explorerState.filters,
            difficulty: value === "all" ? "all" : Number(value),
          },
        };
        this.refreshExplorer();
      },
    );
    const durationSelect = makeSelect("wk-explorer-time", "Time", (value) => {
      this.explorerState = {
        ...this.explorerState,
        filters: {
          ...this.explorerState.filters,
          duration: value === "all" ? "all" : (value as DurationBucketId),
        },
      };
      this.refreshExplorer();
    });

    sidebar.append(search, categoryLabel, catList, filters);

    const pane = div("library-pane");
    const head = div("library-pane-head");
    const titles = div("library-pane-titles");
    const title = document.createElement("h2");
    title.className = "library-pane-title";
    const blurb = document.createElement("p");
    blurb.className = "library-pane-blurb";
    titles.append(title, blurb);
    const count = span("library-pane-count");
    count.setAttribute("aria-live", "polite");
    head.append(titles, count);
    const cards = div("library-cards");
    pane.append(head, cards);

    explorer.append(sidebar, pane);
    this.listEl.append(explorer);
    this.explorerEl = explorer;
    this.catListEl = catList;
    this.searchInput = searchInput;
    this.difficultySelect = difficultySelect;
    this.durationSelect = durationSelect;
    this.paneTitleEl = title;
    this.paneBlurbEl = blurb;
    this.paneCountEl = count;
    this.cardsEl = cards;
  }

  private setExplorerQuery(query: string): void {
    if (this.explorerState.query === query) return;
    this.explorerState = { ...this.explorerState, query };
    this.refreshExplorer();
  }

  private refreshExplorer(): void {
    if (!this.explorerEl || !this.catListEl || !this.cardsEl) return;
    const view = selectWorkoutExplorer(this.workouts, this.explorerState, this.ftpW);
    // Persist the resolved selection so an automatic fallback sticks while the
    // rider keeps searching or filtering.
    if (view.state.sectionId !== this.explorerState.sectionId) {
      this.explorerState = { ...this.explorerState, sectionId: view.state.sectionId };
    }
    // Sync persistent controls when state changed from code (clear action, save
    // reset, FTP re-rate); while typing, the DOM value already matches so the
    // caret is never touched.
    if (this.searchInput && this.searchInput.value !== this.explorerState.query) {
      this.searchInput.value = this.explorerState.query;
    }
    this.updateExplorerSelects(view);
    this.renderExplorerCategories(view);
    this.renderExplorerPane(view);
    this.restoreExplorerFocus();
  }

  private updateExplorerSelects(view: WorkoutExplorerView): void {
    const difficulty = this.difficultySelect;
    if (difficulty) {
      const options: Array<[string, string]> = [
        ["all", `All (${view.difficultyAllCount})`],
        ...WORKOUT_DIFFICULTIES.map(
          (d): [string, string] => [
            String(d.id),
            `${d.label} (${view.difficultyCounts[d.id] ?? 0})`,
          ],
        ),
      ];
      difficulty.replaceChildren(
        ...options.map(([value, label]) => {
          const opt = document.createElement("option");
          opt.value = value;
          opt.textContent = label;
          return opt;
        }),
      );
      difficulty.value = String(this.explorerState.filters.difficulty);
    }
    const duration = this.durationSelect;
    if (duration) {
      const options: Array<[string, string]> = [
        ["all", "Any length"],
        ...DURATION_BUCKETS.map((b): [string, string] => [b.id, b.label]),
      ];
      duration.replaceChildren(
        ...options.map(([value, label]) => {
          const opt = document.createElement("option");
          opt.value = value;
          opt.textContent = label;
          return opt;
        }),
      );
      duration.value = this.explorerState.filters.duration;
    }
  }

  private renderExplorerCategories(view: WorkoutExplorerView): void {
    const root = this.catListEl;
    if (!root) return;
    const fragment = document.createDocumentFragment();
    const activeCategoryId = view.category.category.id;
    const activeSectionId = view.section.subcategory.id;

    for (const entry of view.categories) {
      const active = entry.category.id === activeCategoryId;
      const multiSection = entry.sections.length > 1;
      const expanded = active && multiSection;
      const group = div(`library-cat-group${expanded ? " is-expanded" : ""}`);

      const catBtn = document.createElement("button");
      catBtn.type = "button";
      catBtn.className = "library-cat";
      catBtn.dataset.catId = entry.category.key;
      catBtn.classList.toggle("active", active);
      catBtn.classList.toggle("is-empty", entry.count === 0);
      catBtn.disabled = entry.count === 0;
      catBtn.setAttribute("aria-pressed", String(active));
      if (multiSection) {
        catBtn.setAttribute("aria-expanded", String(expanded));
        catBtn.setAttribute("aria-controls", `wk-sublist-${entry.category.key}`);
      }
      catBtn.setAttribute(
        "aria-label",
        `${entry.category.label}, ${entry.count} ${entry.count === 1 ? "workout" : "workouts"}`,
      );
      const main = span("library-cat-main");
      const chevron = span("library-cat-chev", expanded ? "▾" : "▸");
      chevron.setAttribute("aria-hidden", "true");
      main.append(chevron, span("library-cat-label", entry.category.label));
      const pill = span("library-count", String(entry.count));
      pill.setAttribute("aria-hidden", "true");
      catBtn.append(main, pill);
      catBtn.addEventListener("click", () => {
        const firstSectionId = entry.sections[0]?.subcategory.id;
        if (active || !firstSectionId) return;
        this.pendingExplorerFocus = `[data-cat-id="${entry.category.key}"]`;
        this.explorerState = { ...this.explorerState, sectionId: firstSectionId };
        this.refreshExplorer();
      });
      group.append(catBtn);

      if (expanded) {
        const sublist = div("library-sublist");
        sublist.id = `wk-sublist-${entry.category.key}`;
        for (const section of entry.sections) {
          const activeSection = section.subcategory.id === activeSectionId;
          const subBtn = document.createElement("button");
          subBtn.type = "button";
          subBtn.className = "library-sub";
          subBtn.dataset.sectionId = section.subcategory.id;
          subBtn.classList.toggle("active", activeSection);
          subBtn.classList.toggle("is-empty", section.count === 0);
          subBtn.disabled = section.count === 0;
          subBtn.setAttribute("aria-pressed", String(activeSection));
          subBtn.setAttribute(
            "aria-label",
            `${section.subcategory.label}, ${section.count} ${section.count === 1 ? "workout" : "workouts"}`,
          );
          const subPill = span("library-count", String(section.count));
          subPill.setAttribute("aria-hidden", "true");
          subBtn.append(span("library-sub-label", section.subcategory.label), subPill);
          subBtn.addEventListener("click", () => {
            if (activeSection) return;
            this.pendingExplorerFocus = `[data-section-id="${section.subcategory.id}"]`;
            this.explorerState = { ...this.explorerState, sectionId: section.subcategory.id };
            this.refreshExplorer();
          });
          sublist.append(subBtn);
        }
        group.append(sublist);
      }
      fragment.append(group);
    }
    root.replaceChildren(fragment);
  }

  private renderExplorerPane(view: WorkoutExplorerView): void {
    if (this.paneTitleEl) this.paneTitleEl.textContent = view.category.category.label;
    if (this.paneBlurbEl) this.paneBlurbEl.textContent = view.category.category.blurb;
    if (this.paneCountEl) {
      const total = view.total;
      this.paneCountEl.textContent = `Showing ${view.section.count} of ${total} workout${total === 1 ? "" : "s"}`;
    }
    const cards = this.cardsEl;
    if (!cards) return;
    if (view.section.count === 0) {
      cards.replaceChildren(this.buildExplorerEmpty(view));
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const workout of view.workouts) fragment.append(this.buildItem(workout));
    cards.replaceChildren(fragment);
  }

  private buildExplorerEmpty(view: WorkoutExplorerView): HTMLElement {
    const box = div("library-empty");
    box.setAttribute("role", "status");
    const heading = document.createElement("h3");
    const copy = document.createElement("p");
    const query = this.explorerState.query.trim();
    const hasFilters = view.activeFilters > 0;
    if (query && hasFilters) {
      heading.textContent = "No workouts match your search and filters";
      copy.textContent = `Nothing in the library matches “${query}” with the selected difficulty and time. Try another search or clear both.`;
    } else if (query) {
      heading.textContent = "No workouts match your search";
      copy.textContent = `No saved workout matches “${query}”. Try a workout name, category, section or training focus, or clear the search.`;
    } else {
      heading.textContent = "No workouts match these filters";
      copy.textContent = `None of the ${view.total} saved workout${view.total === 1 ? "" : "s"} fit the selected difficulty and time. Try a different combination or clear the filters.`;
    }
    const clearBtn = makeButton(
      query && hasFilters ? "Clear search & filters" : query ? "Clear search" : "Clear filters",
      { className: "primary" },
    );
    clearBtn.addEventListener("click", () => {
      this.pendingExplorerFocus = query ? "#wk-explorer-search" : "#wk-explorer-difficulty";
      this.explorerState = {
        ...createDefaultExplorerState(),
        // Stay in the same category when clearing; the resolver falls back to
        // the first matching section if this one has no workouts at all.
        sectionId: this.explorerState.sectionId,
      };
      this.refreshExplorer();
    });
    box.append(heading, copy, clearBtn);
    return box;
  }

  private restoreExplorerFocus(): void {
    const selector = this.pendingExplorerFocus;
    this.pendingExplorerFocus = null;
    if (!selector) return;
    this.explorerEl?.querySelector<HTMLElement>(selector)?.focus();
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
    metaParts.forEach((part, index) => {
      if (index > 0) metaLine.append(document.createTextNode(" · "));
      metaLine.append(span("workout-meta-part", part));
    });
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
    // The Explorer DOM is rebuilt when the creator closes: return focus to the
    // search box when a query is active, otherwise to the selected category.
    const activeSection = subcategoryInfo(this.explorerState.sectionId);
    this.pendingExplorerFocus = this.explorerState.query.trim()
      ? "#wk-explorer-search"
      : `[data-cat-id="${workoutCategoryInfo(activeSection.category).key}"]`;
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
    // Drop the Explorer DOM while the creator is open; renderLibrary rebuilds
    // it from state when the creator closes.
    this.listEl.innerHTML = "";
    this.resetExplorerDom();
    this.pendingExplorerFocus = null;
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
