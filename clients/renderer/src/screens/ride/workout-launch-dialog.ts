// Launch dialog shown when the rider starts a workout: pick the classic
// no-nonsense workout panel or ride the same workout inside the Pixel Trail
// map of their choice. DOM-only; launch validation and last-map persistence
// rules live in app/workout-launch.ts.
import { formatClock } from "../../app/format";
import {
  distanceUnitLabel,
  formatDistanceValue,
  loadPreferences,
} from "../../app/preferences";
import {
  createWorkoutLaunchChoice,
  loadWorkoutLaunchPrefs,
  rememberWorkoutLaunchChoice,
  resolveWorkoutTrailId,
  type StorageLike,
  type WorkoutLaunchChoice,
  type WorkoutLaunchSummary,
  type WorkoutRideMode,
} from "../../app/workout-launch";
import { renderTrailPreview } from "../../game/pixel-trail/trail-preview";
import { TRAILS } from "../../game/pixel-trail/trails";
import type { Trail } from "../../game/pixel-trail/types";
import "../../styles/workout-game.css";

export interface WorkoutLaunchDialogCallbacks {
  onStart(choice: WorkoutLaunchChoice): void;
  onCancel(): void;
}

export interface WorkoutLaunchDialogOptions {
  // Map catalog offered in game mode; defaults to the live trail catalog.
  trails?: readonly Trail[];
  // Storage for the remembered mode/map; defaults to window.localStorage.
  storage?: StorageLike | null;
  // Mode used when nothing has been remembered yet.
  initialMode?: WorkoutRideMode;
}

type Focusable = HTMLElement;

function modeTemplate(): string {
  return `
    <div class="wl-modes" role="radiogroup" aria-label="Workout mode">
      <label class="wl-mode wl-mode-standard">
        <input type="radio" name="wl-mode" value="standard" />
        <span class="wl-mode-body">
          <span class="wl-mode-top">
            <span class="wl-mode-kicker">No-nonsense</span>
            <span class="wl-mode-tag">Classic</span>
          </span>
          <span class="wl-mode-title">No-nonsense mode</span>
          <span class="wl-mode-desc">The regular full-screen workout panel: big countdown, target guidance and live power &amp; cadence, exactly as before.</span>
        </span>
      </label>
      <label class="wl-mode wl-mode-game">
        <input type="radio" name="wl-mode" value="game" />
        <span class="wl-mode-body">
          <span class="wl-mode-top">
            <span class="wl-mode-kicker">In the world</span>
            <span class="wl-mode-tag">New</span>
          </span>
          <span class="wl-mode-title">Game mode</span>
          <span class="wl-mode-desc">Ride your workout inside Cade's pixel world on a map of your choice, with the workout details overlaid on the game.</span>
        </span>
      </label>
    </div>
  `;
}

export class WorkoutLaunchDialog {
  readonly el: HTMLElement;

  private readonly dialogEl: HTMLElement;
  private readonly nameEl: HTMLElement;
  private readonly metaEl: HTMLElement;
  private readonly formEl: HTMLFormElement;
  private readonly modeInputs: HTMLInputElement[];
  private readonly mapsEl: HTMLElement;
  private readonly mapGridEl: HTMLElement;
  private readonly footNoteEl: HTMLElement;
  private readonly cancelBtn: HTMLButtonElement;
  private readonly startBtn: HTMLButtonElement;

  private readonly trails: readonly Trail[];
  private readonly storage: StorageLike | null | undefined;
  private readonly initialMode: WorkoutRideMode;

  private mode: WorkoutRideMode = "standard";
  private selectedTrailId: string | null = null;
  private mapsRendered = false;
  private mapPreviews: Array<{ canvas: HTMLCanvasElement; trail: Trail }> = [];
  private activeCallbacks: WorkoutLaunchDialogCallbacks | null = null;
  private previousFocus: Focusable | null = null;
  private disposed = false;

  private readonly onOverlayClick = (ev: MouseEvent): void => {
    if (ev.target === this.el) this.cancel();
  };

  // Clicking dialog chrome (headings, map preview text, padding) must not
  // blur focus to <body>, otherwise Tab could leave the modal and reach the
  // screen behind it. Controls keep their native focus behaviour.
  private readonly onOverlayMouseDown = (ev: MouseEvent): void => {
    if (!this.isOpen) return;
    const target = ev.target instanceof Element ? ev.target : null;
    if (target?.closest("input, button, label")) return;
    ev.preventDefault();
  };

  private readonly onFormSubmit = (ev: SubmitEvent): void => {
    ev.preventDefault();
    this.submit();
  };

  private readonly onChange = (ev: Event): void => {
    const target = ev.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.name === "wl-mode" && (target.value === "standard" || target.value === "game")) {
      this.mode = target.value;
      if (this.mode === "game" && this.selectedTrailId === null) {
        this.selectedTrailId = resolveWorkoutTrailId(null, this.trails) ?? null;
        this.syncMapChecks();
      }
      this.syncControls();
    } else if (target.name === "wl-map") {
      this.selectedTrailId = resolveWorkoutTrailId(target.value, this.trails) ?? null;
      this.syncControls();
    }
  };

  private readonly onKeydown = (ev: KeyboardEvent): void => {
    if (!this.isOpen) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      this.cancel();
      return;
    }
    if (ev.key === "Tab") this.trapFocus(ev);
  };

  private readonly onCancelClick = (): void => {
    this.cancel();
  };

  constructor(options: WorkoutLaunchDialogOptions = {}) {
    this.trails = options.trails ?? TRAILS;
    this.storage = options.storage;
    this.initialMode = options.initialMode ?? "game";

    this.el = document.createElement("div");
    this.el.className = "wl-overlay";
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="wl-dialog" role="dialog" aria-modal="true" aria-labelledby="wl-title" aria-describedby="wl-workout" tabindex="-1">
        <header class="wl-head">
          <span class="wl-kicker">Start workout</span>
          <h2 id="wl-title">No-nonsense or game mode?</h2>
          <p class="wl-workout" id="wl-workout">
            <b class="wl-workout-name"></b>
            <span class="wl-workout-meta"></span>
          </p>
        </header>
        <form class="wl-form" novalidate>
          ${modeTemplate()}
          <section class="wl-maps" aria-labelledby="wl-maps-title" hidden>
            <div class="wl-maps-head">
              <h3 id="wl-maps-title">Choose your map</h3>
              <span class="wl-maps-note">Scenery loops for the whole workout</span>
            </div>
            <div class="wl-map-grid" role="radiogroup" aria-label="Workout map"></div>
          </section>
          <footer class="wl-foot">
            <button type="button" class="wl-cancel" id="wl-cancel">Cancel</button>
            <span class="wl-foot-note" id="wl-foot-note"></span>
            <button type="submit" class="primary wl-start" id="wl-start">Start game workout</button>
          </footer>
        </form>
      </div>
    `;

    const q = <T extends HTMLElement>(selector: string): T =>
      this.el.querySelector(selector) as T;
    this.dialogEl = q(".wl-dialog");
    this.nameEl = q(".wl-workout-name");
    this.metaEl = q(".wl-workout-meta");
    this.formEl = q<HTMLFormElement>(".wl-form");
    this.modeInputs = Array.from(
      this.el.querySelectorAll<HTMLInputElement>('input[name="wl-mode"]'),
    );
    this.mapsEl = q(".wl-maps");
    this.mapGridEl = q(".wl-map-grid");
    this.footNoteEl = q("#wl-foot-note");
    this.cancelBtn = q<HTMLButtonElement>("#wl-cancel");
    this.startBtn = q<HTMLButtonElement>("#wl-start");

    // Game mode needs at least one map to ride in.
    const gameInput = this.modeInputs.find((input) => input.value === "game");
    if (gameInput && this.trails.length === 0) {
      gameInput.disabled = true;
      gameInput.closest(".wl-mode")?.classList.add("is-disabled");
    }

    this.el.addEventListener("click", this.onOverlayClick);
    this.el.addEventListener("mousedown", this.onOverlayMouseDown);
    this.formEl.addEventListener("submit", this.onFormSubmit);
    this.el.addEventListener("change", this.onChange);
    this.el.addEventListener("keydown", this.onKeydown);
    this.cancelBtn.addEventListener("click", this.onCancelClick);

    document.body.append(this.el);
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  // Open for a specific workout; the callbacks apply to this launch only.
  open(workout: WorkoutLaunchSummary, callbacks: WorkoutLaunchDialogCallbacks): void {
    if (this.disposed) return;
    if (!this.isOpen) {
      this.previousFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    this.activeCallbacks = callbacks;
    this.nameEl.textContent = workout.name || "Workout";

    const parts: string[] = [];
    if (workout.stepCount > 0) {
      parts.push(`${workout.stepCount} step${workout.stepCount === 1 ? "" : "s"}`);
    }
    if (workout.durationS > 0) parts.push(formatClock(workout.durationS));
    this.metaEl.textContent = parts.join(" · ");

    const prefs = loadWorkoutLaunchPrefs(this.trails, this.storage, this.initialMode);
    this.mode = this.trails.length === 0 ? "standard" : prefs.mode;
    this.selectedTrailId = prefs.trailId ?? null;
    this.mapsRendered = false;
    this.mapPreviews = [];
    this.mapGridEl.innerHTML = "";
    this.renderMaps();
    this.syncModeInputs();
    this.el.hidden = false;
    this.syncControls();

    const checkedMode = this.modeInputs.find((input) => input.checked && !input.disabled);
    (checkedMode ?? this.dialogEl).focus({ preventScroll: true });
  }

  close(): void {
    if (!this.isOpen) return;
    this.el.hidden = true;
    this.activeCallbacks = null;
    const previous = this.previousFocus;
    this.previousFocus = null;
    if (previous && previous.isConnected) previous.focus({ preventScroll: true });
  }

  cancel(): void {
    if (!this.isOpen) return;
    const callbacks = this.activeCallbacks;
    this.close();
    callbacks?.onCancel();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.el.hidden = true;
    this.activeCallbacks = null;
    this.el.removeEventListener("click", this.onOverlayClick);
    this.el.removeEventListener("mousedown", this.onOverlayMouseDown);
    this.formEl.removeEventListener("submit", this.onFormSubmit);
    this.el.removeEventListener("change", this.onChange);
    this.el.removeEventListener("keydown", this.onKeydown);
    this.cancelBtn.removeEventListener("click", this.onCancelClick);
    this.mapPreviews = [];
    this.el.remove();
  }

  private submit(): void {
    if (!this.isOpen) return;
    const choice = createWorkoutLaunchChoice(
      this.mode,
      this.selectedTrailId,
      this.trails,
      this.selectedTrailId,
    );
    if (!choice) return;
    rememberWorkoutLaunchChoice(choice, this.storage);
    const callbacks = this.activeCallbacks;
    this.close();
    callbacks?.onStart(choice);
  }

  private renderMaps(): void {
    const units = loadPreferences().units;
    const distUnit = distanceUnitLabel(units);
    this.mapPreviews = [];

    for (const trail of this.trails) {
      const card = document.createElement("label");
      card.className = "wl-map";
      card.style.setProperty("--trail-accent", trail.accent);
      card.dataset.trail = trail.id;
      card.title = trail.tagline;

      const input = document.createElement("input");
      input.type = "radio";
      input.name = "wl-map";
      input.value = trail.id;
      input.checked = trail.id === this.selectedTrailId;

      const art = document.createElement("span");
      art.className = "wl-map-art";
      const canvas = document.createElement("canvas");
      canvas.width = 260;
      canvas.height = 180;
      canvas.setAttribute("aria-hidden", "true");
      const diff = document.createElement("span");
      diff.className = `wl-map-diff wl-map-diff-${trail.difficulty.toLowerCase()}`;
      diff.textContent = trail.difficulty;
      art.append(canvas, diff);

      const body = document.createElement("span");
      body.className = "wl-map-body";
      const name = document.createElement("span");
      name.className = "wl-map-name";
      name.textContent = trail.name;
      const meta = document.createElement("span");
      meta.className = "wl-map-meta";
      meta.textContent = `${formatDistanceValue(trail.distanceM, units, 1)} ${distUnit} · ~${trail.estimatedMin} min`;
      body.append(name, meta);

      card.append(input, art, body);
      this.mapGridEl.append(card);
      this.mapPreviews.push({ canvas, trail });
    }
  }

  private renderPreviews(): void {
    if (this.mapsRendered) return;
    this.mapsRendered = true;
    for (const { canvas, trail } of this.mapPreviews) {
      renderTrailPreview(canvas, trail);
    }
  }

  private syncModeInputs(): void {
    for (const input of this.modeInputs) {
      input.checked = input.value === this.mode;
    }
  }

  private syncMapChecks(): void {
    const inputs = this.el.querySelectorAll<HTMLInputElement>('input[name="wl-map"]');
    for (const input of inputs) input.checked = input.value === this.selectedTrailId;
  }

  private selectedTrail(): Trail | undefined {
    return this.trails.find((trail) => trail.id === this.selectedTrailId);
  }

  private syncControls(): void {
    const game = this.mode === "game" && this.trails.length > 0;
    this.mapsEl.hidden = !game;
    if (game) this.renderPreviews();

    const trail = game ? this.selectedTrail() : undefined;
    if (game) {
      this.startBtn.textContent = trail ? `Start in ${trail.name}` : "Start game workout";
      this.footNoteEl.textContent = "Map loops while you train · Esc cancels";
    } else {
      this.startBtn.textContent = "Start no-nonsense workout";
      this.footNoteEl.textContent = "Classic full-screen workout panel · Esc cancels";
    }
  }

  private focusableElements(): Focusable[] {
    const selector =
      'button:not([disabled]), input:not([disabled]), [href], select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(this.dialogEl.querySelectorAll<HTMLElement>(selector)).filter((el) => {
      if (el.hidden || el.closest("[hidden]")) return false;
      // Native radio groups only tab to the checked option.
      if (el instanceof HTMLInputElement && el.type === "radio" && !el.checked) return false;
      return true;
    });
  }

  private trapFocus(ev: KeyboardEvent): void {
    const items = this.focusableElements();
    if (items.length === 0) {
      ev.preventDefault();
      this.dialogEl.focus({ preventScroll: true });
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (active === this.dialogEl) {
      // Focus on the dialog container itself (e.g. after clicking chrome):
      // step explicitly to the first/last control inside the trap.
      ev.preventDefault();
      (ev.shiftKey ? last : first).focus({ preventScroll: true });
      return;
    }
    const inside = active !== null && this.dialogEl.contains(active);
    if (ev.shiftKey) {
      if (!inside || active === first) {
        ev.preventDefault();
        last.focus({ preventScroll: true });
      }
    } else if (!inside || active === last) {
      ev.preventDefault();
      first.focus({ preventScroll: true });
    }
  }
}
