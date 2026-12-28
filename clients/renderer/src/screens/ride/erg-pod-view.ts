// ERG pod view for Free Ride: owns the #erg DOM, status/toggle/slider UI and
// the coalesced target sends through TrainerClient. Mounted by RideScreen into
// PixelTrail's ergSlot; hidden by RideScreen during active workouts.
import {
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_CONTROL_AVAILABLE,
  TRAINER_CONTROL_UNAVAILABLE,
  TRAINER_MODE_ERG,
  TRAINER_MODE_SIM,
} from "@caferide/core";
import type { AppState } from "../../app/store";
import {
  TRAINER_DIFFICULTY_DEFAULT_PCT,
  clampTrainerDifficultyPct,
  type TrainerClient,
} from "../../app/trainer-client";

type ErgUiState = Pick<AppState, "connected" | "sourceConnected" | "trainerState">;

// Format a simulation grade (0.01 % units) like the in-game/HUD grade label:
// signed one decimal, e.g. 390 -> "+3.9%", -250 -> "-2.5%", 0 -> "0.0%".
export function formatSimGrade(centiPct: number): string {
  const grade = centiPct / 100;
  const abs = Math.abs(grade).toFixed(1);
  const sign = grade > 0.05 ? "+" : grade < -0.05 ? "-" : "";
  return `${sign}${abs}%`;
}

// The pod reports the backend-confirmed SIM grade actually applied to the
// trainer. When trainer difficulty scales it away from the route grade, append
// the active percentage so riders can tell why the two differ.
export function formatSimStatus(
  centiPct: number,
  difficultyPct = TRAINER_DIFFICULTY_DEFAULT_PCT,
): string {
  const grade = formatSimGrade(centiPct);
  const pct = clampTrainerDifficultyPct(difficultyPct);
  return pct === TRAINER_DIFFICULTY_DEFAULT_PCT
    ? `SIM · ${grade}`
    : `SIM · ${grade} (${pct}% difficulty)`;
}

export class ErgPodView {
  readonly el: HTMLElement;

  private readonly toggleBtn: HTMLButtonElement;
  private readonly sliderEl: HTMLInputElement;
  private readonly targetEl: HTMLElement;
  private readonly statusEl: HTMLElement;

  private state: ErgUiState = {
    connected: false,
    sourceConnected: false,
    trainerState: null,
  };
  private trainerOn = false;
  private sliderDragging = false;
  private trainerDifficultyPct = TRAINER_DIFFICULTY_DEFAULT_PCT;

  private readonly onToggleClick = (): void => {
    this.setErgEnabled(!this.trainerOn);
  };

  private readonly onSliderPointerDown = (): void => {
    this.sliderDragging = true;
  };

  private readonly onSliderInput = (): void => {
    this.targetEl.textContent = `${this.sliderEl.value} W`;
    if (this.trainerOn) {
      this.trainer.queueTarget(Number(this.sliderEl.value));
    }
  };

  // Stop treating the slider as dragged when the pointer is released, cancelled,
  // or the window loses focus, so server target sync can resume.
  private readonly onSliderDragEnd = (): void => {
    this.sliderDragging = false;
    this.updateErgUi();
  };

  constructor(private readonly trainer: TrainerClient) {
    this.el = document.createElement("section");
    this.el.id = "erg";
    this.el.className = "erg disabled";
    this.el.innerHTML = `
      <div class="erg-head">
        <span class="label">ERG mode</span>
        <span id="erg-status">disconnected</span>
      </div>
      <div class="erg-controls">
        <button id="erg-toggle" type="button" disabled>Start ERG</button>
        <div class="erg-slider">
          <input id="erg-slider" type="range" min="50" max="600" step="5" value="150" disabled />
          <span id="erg-target">150 W</span>
        </div>
      </div>
    `;
    this.toggleBtn = this.el.querySelector("#erg-toggle") as HTMLButtonElement;
    this.sliderEl = this.el.querySelector("#erg-slider") as HTMLInputElement;
    this.targetEl = this.el.querySelector("#erg-target") as HTMLElement;
    this.statusEl = this.el.querySelector("#erg-status") as HTMLElement;

    this.toggleBtn.addEventListener("click", this.onToggleClick);
    this.sliderEl.addEventListener("pointerdown", this.onSliderPointerDown);
    this.sliderEl.addEventListener("input", this.onSliderInput);
    window.addEventListener("pointerup", this.onSliderDragEnd);
    window.addEventListener("pointercancel", this.onSliderDragEnd);
    window.addEventListener("blur", this.onSliderDragEnd);
  }

  mount(slot: HTMLElement): void {
    slot.appendChild(this.el);
  }

  setVisible(visible: boolean): void {
    this.el.hidden = !visible;
  }

  update(state: ErgUiState): void {
    this.state = {
      connected: state.connected,
      sourceConnected: state.sourceConnected,
      trainerState: state.trainerState,
    };
    this.trainerOn = state.trainerState?.mode === TRAINER_MODE_ERG;
    this.updateErgUi();
  }

  setTrainerDifficultyPct(pct: number): void {
    const next = clampTrainerDifficultyPct(pct);
    if (next === this.trainerDifficultyPct) return;
    this.trainerDifficultyPct = next;
    this.updateErgUi();
  }

  private updateErgUi(): void {
    const { connected, sourceConnected, trainerState } = this.state;
    const on = this.trainerOn;
    const unavailable =
      trainerState !== null && trainerState.controlState === TRAINER_CONTROL_UNAVAILABLE;
    const disabled = !connected || !sourceConnected || trainerState === null || unavailable;

    this.toggleBtn.disabled = disabled;
    this.sliderEl.disabled = disabled;
    this.el.classList.toggle("disabled", disabled);

    if (connected && !this.sliderDragging && trainerState && trainerState.targetW > 0) {
      this.sliderEl.value = String(trainerState.targetW);
    }
    this.targetEl.textContent = `${this.sliderEl.value} W`;
    this.toggleBtn.textContent = unavailable
      ? "ERG unavailable"
      : on
        ? "Stop ERG"
        : "Start ERG";
    this.toggleBtn.classList.toggle("active", on && !unavailable);

    if (!connected) {
      this.statusEl.textContent = "disconnected";
    } else if (!trainerState) {
      this.statusEl.textContent = "waiting for trainer…";
    } else {
      const sim = trainerState.mode === TRAINER_MODE_SIM;
      switch (trainerState.controlState) {
        case TRAINER_CONTROL_ACQUIRED:
          this.statusEl.textContent = on
            ? `ERG on · ${trainerState.targetW} W`
            : sim
              ? formatSimStatus(trainerState.simGradeCentiPct, this.trainerDifficultyPct)
              : "ERG off";
          break;
        case TRAINER_CONTROL_AVAILABLE:
          this.statusEl.textContent = on || sim ? "requesting control…" : "ERG off";
          break;
        default:
          this.statusEl.textContent = sourceConnected
            ? "ERG not supported by this trainer"
            : "trainer disconnected";
          break;
      }
    }
  }

  private setErgEnabled(on: boolean): void {
    if (on) {
      const watts = Number(this.sliderEl.value) || 150;
      this.trainer.setErgEnabled(true, watts);
    } else {
      this.trainer.setErgEnabled(false, 0);
    }
  }

  dispose(): void {
    this.toggleBtn.removeEventListener("click", this.onToggleClick);
    this.sliderEl.removeEventListener("pointerdown", this.onSliderPointerDown);
    this.sliderEl.removeEventListener("input", this.onSliderInput);
    window.removeEventListener("pointerup", this.onSliderDragEnd);
    window.removeEventListener("pointercancel", this.onSliderDragEnd);
    window.removeEventListener("blur", this.onSliderDragEnd);
  }
}
