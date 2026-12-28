// Pop-out HUD launcher and lifecycle owner for the Ride screen: owns the
// top-bar #hud-btn and in-frame #trail-hud-btn, contextual pop-out visibility,
// button labels/aria and ride HUD state/incline resets. Context is recomputed
// from store state on every sync so it can't drift if a workout starts/stops
// while the HUD is already open.
import { WORKOUT_STATUS_IDLE } from "@caferide/core";
import {
  INITIAL_HUD_AUTO_OPEN_STATE,
  markHudAutoOpenUserHidden,
  resolveHudAutoOpen,
  resolveHudAutoOpenSessionKey,
  type HudAutoOpenState,
} from "../../app/hud-auto-open";
import { loadPreferences, preferencesJson } from "../../app/preferences";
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
  private freeRideRiding = false;
  private screenVisible = false;
  private autoOpenEnabled: boolean;
  private autoOpenState: HudAutoOpenState = INITIAL_HUD_AUTO_OPEN_STATE;
  private bound = false;
  private disposed = false;

  private readonly onToggleClick = (): void => {
    this.show(!this.hudVisible);
  };

  constructor(
    private readonly store: AppStore,
    barEl: HTMLElement,
    hudSlot: HTMLElement,
    prefs: { hudAutoOpen: boolean } = loadPreferences(),
  ) {
    this.autoOpenEnabled = prefs.hudAutoOpen;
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

  // The Ride screen tells the launcher when it is visible so auto-open only
  // pops the HUD while the rider is actually looking at the ride screen.
  setScreenVisible(visible: boolean): void {
    this.screenVisible = visible;
    if (visible) this.syncAutoOpen();
  }

  // Settings → Ride → Auto-open HUD applies from the next ride/workout start;
  // toggling it mid-session never force-opens or closes an already-open HUD.
  setAutoOpenEnabled(enabled: boolean): void {
    this.autoOpenEnabled = enabled;
  }

  // Open/close the pop-out HUD. Opening snapshots the current context; later
  // store updates keep it fresh via syncLifecycle().
  show(visible: boolean): void {
    if (visible === this.hudVisible) return;
    if (!visible) {
      this.autoOpenState = markHudAutoOpenUserHidden(
        this.autoOpenState,
        this.currentAutoOpenSessionKey(),
      );
      this.hideHud();
      return;
    }
    if (!window.caferide) return;
    this.hudVisible = true;
    this.hudContext = this.currentContext();
    this.autoOpenState = resolveHudAutoOpen(this.autoOpenState, {
      sessionKey: this.currentAutoOpenSessionKey(),
      preference: this.autoOpenEnabled,
      visible: true,
      allowOpen: this.screenVisible,
    }).state;
    window.caferide.showHud(preferencesJson());
    this.syncHudButtons();
  }

  // Close the pop-out HUD when a workout ends without a completion state
  // (e.g. Stop). Finished workouts keep it open so the HUD can show WORKOUT
  // COMPLETE until the rider leaves the ride. Also tracks freeride -> workout
  // transitions while the HUD is already open.
  syncLifecycle(): void {
    if (this.hudVisible) {
      const activeWorkout = this.isWorkoutActive();
      if (this.hudContext === "workout" && !activeWorkout) {
        this.hideHud();
      } else {
        this.hudContext = activeWorkout ? "workout" : "freeride";
      }
    }
    this.syncAutoOpen();
  }

  // Free Ride reporter: the game pushes a riding/finished ride state over IPC.
  // `riding` is separate from active/finished so auto-open only triggers for
  // an actually riding Free Ride, never its finished overlay.
  markFreeRideRideState(active: boolean, riding: boolean = active): void {
    const ridingChanged = this.freeRideRiding !== riding;
    this.freeRideStateActive = active;
    this.freeRideRiding = riding;
    if (ridingChanged) this.syncAutoOpen();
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
    this.freeRideRiding = false;
    this.hudVisible = false;
    this.hudContext = null;
    window.caferide?.hideHud();
    window.caferide?.setHudRideState(null);
    window.caferide?.setHudIncline(null, null);
    this.syncHudButtons();
    // A finished/cleared Free Ride resets the auto-open session so the next
    // ride can auto-open again (an active workout keeps its session state).
    this.syncAutoOpen();
  }

  dispose(): void {
    // Leaving the Ride screen / reloading the dashboard must also clear the
    // shell's cached Free Ride snapshot so reopening HUD later starts clean.
    this.disposed = true;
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

  private currentAutoOpenSessionKey(): string | null {
    return resolveHudAutoOpenSessionKey(
      this.store.state.workoutState,
      this.freeRideRiding,
    );
  }

  private syncAutoOpen(): void {
    if (this.disposed) return;
    const sessionKey = this.currentAutoOpenSessionKey();
    const decision = resolveHudAutoOpen(this.autoOpenState, {
      sessionKey,
      preference: this.autoOpenEnabled,
      visible: this.hudVisible,
      allowOpen: this.screenVisible,
    });
    this.autoOpenState = decision.state;
    if (decision.open && !this.hudVisible && window.caferide) {
      // Reuse the normal manual-open path (showInactive in the shell, no focus
      // stealing) so context, cached preferences and button labels stay in sync.
      this.show(true);
    }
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
