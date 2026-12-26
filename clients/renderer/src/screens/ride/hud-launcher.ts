// Pop-out HUD launcher and lifecycle owner for the Ride screen: owns the
// top-bar #hud-btn and in-frame #trail-hud-btn, contextual pop-out visibility,
// button labels/aria and ride HUD state/incline resets. Context is recomputed
// from store state on every sync so it can't drift if a workout starts/stops
// while the HUD is already open.
import { WORKOUT_STATUS_IDLE } from "@caferide/core";
import { preferencesJson } from "../../app/preferences";
import type { AppStore } from "../../app/store";

type HudContext = "workout" | "freeride" | null;

export class HudLauncher {
  private readonly topBtn: HTMLButtonElement;
  private readonly trailBtn: HTMLButtonElement;
  private hudVisible = false;
  private hudContext: HudContext = null;
  // Whether the pop-out HUD (or the shell's cached snapshot) currently holds a
  // Free Ride riding/finished payload. Lets syncWorkout drop it when a workout
  // takes over without re-sending null on every store update.
  private freeRideStateActive = false;
  private bound = false;

  private readonly onToggleClick = (): void => {
    this.show(!this.hudVisible);
  };

  constructor(
    private readonly store: AppStore,
    barEl: HTMLElement,
    hudSlot: HTMLElement,
  ) {
    this.topBtn = document.createElement("button");
    this.topBtn.id = "hud-btn";
    this.topBtn.type = "button";
    this.topBtn.hidden = true;
    this.topBtn.textContent = "Pop out HUD";
    barEl.appendChild(this.topBtn);

    // Pop-out HUD button inside the game frame's menu bar (Free Ride only;
    // workouts keep the version in the top bar).
    this.trailBtn = document.createElement("button");
    this.trailBtn.type = "button";
    this.trailBtn.id = "trail-hud-btn";
    this.trailBtn.className = "trail-menu-btn trail-menu-hud";
    this.trailBtn.textContent = "Pop out HUD";
    this.trailBtn.setAttribute("aria-pressed", "false");
    this.trailBtn.hidden = true;
    hudSlot.appendChild(this.trailBtn);

    // HUD pop-out buttons only exist inside the Electron shell.
    if (window.caferide) {
      this.topBtn.hidden = false;
      this.trailBtn.hidden = false;
      this.topBtn.addEventListener("click", this.onToggleClick);
      this.trailBtn.addEventListener("click", this.onToggleClick);
      this.bound = true;
    }
  }

  // The in-frame button element so RideScreen can move it between the Free
  // Ride frame and the game-mode workout frame (whichever is visible).
  get trailBtnElement(): HTMLButtonElement {
    return this.trailBtn;
  }

  // Open/close the pop-out HUD. Opening snapshots the current context; later
  // store updates keep it fresh via syncLifecycle().
  show(visible: boolean): void {
    if (visible === this.hudVisible) return;
    if (!visible) {
      this.hideHud();
      return;
    }
    if (!window.caferide) return;
    this.hudVisible = true;
    this.hudContext = this.currentContext();
    window.caferide.showHud(preferencesJson());
    this.syncHudButtons();
  }

  // Close the pop-out HUD when a workout ends without a completion state
  // (e.g. Stop). Finished workouts keep it open so the HUD can show WORKOUT
  // COMPLETE until the rider leaves the ride. Also tracks freeride -> workout
  // transitions while the HUD is already open.
  syncLifecycle(): void {
    if (!this.hudVisible) return;
    const activeWorkout = this.isWorkoutActive();
    if (this.hudContext === "workout" && !activeWorkout) {
      this.hideHud();
      return;
    }
    this.hudContext = activeWorkout ? "workout" : "freeride";
  }

  // Free Ride reporter: the game pushes a riding/finished ride state over IPC.
  markFreeRideRideState(active: boolean): void {
    this.freeRideStateActive = active;
  }

  // A workout now owns the HUD: drop any Free Ride ride state from the HUD
  // and the shell cache without closing the window (the workout pushes its own
  // trail/biome/incline right after). Never touches the incline channel so
  // game-mode/classic workout biome context is preserved.
  endFreeRideState(): void {
    if (!this.freeRideStateActive) return;
    this.freeRideStateActive = false;
    window.caferide?.setHudRideState(null);
  }

  // Clear pop-out HUD route state when leaving Free Ride or the Ride screen.
  // Always sends hide + nulls (no `hudVisible` guard) so a shell window that
  // outlived a stale renderer flag, or a snapshot cached from a previous page
  // load, can never keep showing/replaying a Free Ride session.
  clearRideState(): void {
    this.freeRideStateActive = false;
    this.hudVisible = false;
    this.hudContext = null;
    window.caferide?.hideHud();
    window.caferide?.setHudRideState(null);
    window.caferide?.setHudIncline(null, null);
    this.syncHudButtons();
  }

  dispose(): void {
    // Leaving the Ride screen / reloading the dashboard must also clear the
    // shell's cached Free Ride snapshot so reopening HUD later starts clean.
    this.clearRideState();
    if (this.bound) {
      this.topBtn.removeEventListener("click", this.onToggleClick);
      this.trailBtn.removeEventListener("click", this.onToggleClick);
    }
  }

  private hideHud(): void {
    this.hudVisible = false;
    this.hudContext = null;
    window.caferide?.hideHud();
    this.syncHudButtons();
  }

  private currentContext(): Exclude<HudContext, null> {
    return this.isWorkoutActive() ? "workout" : "freeride";
  }

  private isWorkoutActive(): boolean {
    const st = this.store.state.workoutState;
    return st !== null && st.status !== WORKOUT_STATUS_IDLE;
  }

  private syncHudButtons(): void {
    const label = this.hudVisible ? "Hide HUD" : "Pop out HUD";
    this.topBtn.textContent = label;
    this.trailBtn.textContent = label;
    this.trailBtn.classList.toggle("on", this.hudVisible);
    this.trailBtn.setAttribute("aria-pressed", String(this.hudVisible));
  }
}
