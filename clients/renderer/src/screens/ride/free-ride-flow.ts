// Free Ride flow controller: owns the TrailPicker and PixelTrail stage, the
// picker/riding mode, in-frame navigation buttons and trail pane visibility.
// RideScreen drives root-level layout (free-ride class / workout vs Free Ride)
// and hooks picker opening to release ERG and clear pop-out HUD state.
import type { AppStore } from "../../app/store";
import { routeElevationGainM } from "../../app/ride-summary";
import type { RiderTelemetry } from "../../game/pixel-trail/rider-telemetry";
import {
  PixelTrail,
  type PixelTrailRideSignal,
  type PixelTrailRideStatus,
} from "../../game/pixel-trail/pixel-trail";
import type { Trail } from "../../game/pixel-trail/types";
import { TrailPicker } from "../trail-picker";

// Live Free Ride trail state surfaced to the Ride screen for trainer
// simulation orchestration (grade is the raw trail grade in percent) and
// ride-summary capture (route identity, cumulative distance/time/ascent).
export interface FreeRideRideState {
  riding: boolean;
  finished: boolean;
  gradePct: number;
  trailId: string;
  trailName: string;
  distanceM: number;
  elapsedS: number;
  elevationGainM: number;
}

export interface FreeRideCallbacks {
  onHome(): void;
  // Invoked when the rider asks for the Trails / Choose trail picker from the
  // game; the owner decides whether to prompt before opening it (embeds that
  // omit it open the picker directly).
  onRequestPicker?(): void;
  // Invoked before the trail picker opens (release manual ERG/simulation, clear HUD).
  onOpenPicker(): void;
  // Trail start/grade tick/finish/idle changes for resistance mirroring.
  onRideState?(state: FreeRideRideState): void;
  // Completion overlay "Loop forever" continues the same ride session.
  onResumeRide?(): void;
  // A brand-new trail session begins (fresh capture, clearing stale suppression).
  onTrailStart?(): void;
}

export class FreeRideFlow {
  private readonly trailPicker: TrailPicker;
  private readonly pixelTrail: PixelTrail;
  private trailMode: "picker" | "riding" = "picker";
  private screenVisible = false;
  private workoutActive = false;
  private rideStatus: PixelTrailRideStatus = "idle";
  private gradePct = 0;

  private readonly onHomeClick = (): void => this.callbacks.onHome();
  private readonly onPickerClick = (): void => {
    if (this.callbacks.onRequestPicker) this.callbacks.onRequestPicker();
    else this.openPicker();
  };

  constructor(
    private readonly root: HTMLElement,
    store: AppStore,
    private readonly callbacks: FreeRideCallbacks,
    telemetry?: RiderTelemetry,
  ) {
    this.pixelTrail = new PixelTrail(store, {
      ...(telemetry ? { telemetry } : {}),
      onRideSignal: (signal) => this.handleRideSignal(signal),
      onResumeFromFinish: () => this.callbacks.onResumeRide?.(),
    });
    this.trailPicker = new TrailPicker({
      onHome: () => this.callbacks.onHome(),
      onSelect: (trail) => this.startTrail(trail),
    });

    this.pixelTrail.homeBtn.addEventListener("click", this.onHomeClick);
    this.pixelTrail.trailsBtn.addEventListener("click", this.onPickerClick);
    this.pixelTrail.finishTrailsBtn.addEventListener("click", this.onPickerClick);
    this.pixelTrail.finishHomeBtn.addEventListener("click", this.onHomeClick);
  }

  get ergSlot(): HTMLElement {
    return this.pixelTrail.ergSlot;
  }

  get hudSlot(): HTMLElement {
    return this.pixelTrail.hudSlot;
  }

  get currentGradePct(): number {
    return this.gradePct;
  }

  get isRiding(): boolean {
    return this.trailMode === "riding" && this.rideStatus === "riding";
  }

  get isFinished(): boolean {
    return this.rideStatus === "finished";
  }

  get isPickerOpen(): boolean {
    return this.trailMode === "picker" && this.screenVisible && !this.workoutActive;
  }

  private handleRideSignal(signal: PixelTrailRideSignal): void {
    this.rideStatus = signal.status;
    this.gradePct = signal.gradePct;
    const trail = this.pixelTrail.trail;
    const distanceM = this.pixelTrail.totalDistanceM;
    this.callbacks.onRideState?.({
      riding: signal.status === "riding",
      finished: signal.status === "finished",
      gradePct: signal.gradePct,
      trailId: trail.id,
      trailName: trail.name,
      distanceM,
      elapsedS: this.pixelTrail.elapsedS,
      elevationGainM: routeElevationGainM(trail, distanceM),
    });
  }

  // Insert the picker and game stage into the Ride screen before the metrics
  // grid (same DOM position as the Free Ride panes always had).
  mount(before: HTMLElement): void {
    this.root.insertBefore(this.trailPicker.el, before);
    this.root.insertBefore(this.pixelTrail.el, before);
  }

  refreshPicker(): void {
    this.trailPicker.refresh();
  }

  // Show the trail picker from anywhere in Free Ride, releasing manual ERG /
  // simulation and clearing pop-out HUD route state through the orchestrator
  // hook. Picker mode is set and the game deactivated first (emitting an idle
  // signal) so the orchestrator's eligibility sync can never resend a grade
  // during the release.
  openPicker(): void {
    this.trailMode = "picker";
    this.pixelTrail.setActive(false);
    this.callbacks.onOpenPicker();
    this.syncTrailVisibility();
  }

  startTrail(trail: Trail): void {
    this.trailMode = "riding";
    this.trailPicker.hide();
    // Clear any post-save/discard stale-signal suppression before the fresh
    // trail emits its first riding state.
    this.callbacks.onTrailStart?.();
    this.pixelTrail.startTrail(trail);
    this.syncTrailVisibility();
  }

  // RideScreen onShow/onHide: entering Free Ride with no active workout always
  // reopens the picker; active workouts keep the game hidden.
  show(visible: boolean): void {
    this.screenVisible = visible;
    if (!visible) {
      this.pixelTrail.setActive(false);
      this.syncTrailVisibility();
      return;
    }
    if (this.workoutActive) {
      this.syncTrailVisibility();
    } else {
      this.openPicker();
    }
  }

  // Single place for trail pane visibility + the trail-picking class. The
  // root free-ride class / panel toggles are applied once by RideScreen.
  syncTrailVisibility(activeWorkout: boolean = this.workoutActive): void {
    this.workoutActive = activeWorkout;
    this.root.classList.toggle("trail-picking", !activeWorkout && this.trailMode === "picker");
    if (activeWorkout) {
      this.trailPicker.hide();
      this.pixelTrail.setActive(false);
    } else if (this.trailMode === "picker") {
      this.pixelTrail.setActive(false);
      if (this.screenVisible) this.trailPicker.show();
      else this.trailPicker.hide();
    } else if (this.screenVisible) {
      this.trailPicker.hide();
      this.pixelTrail.setActive(true);
    } else {
      this.trailPicker.hide();
      this.pixelTrail.setActive(false);
    }
  }

  dispose(): void {
    this.pixelTrail.homeBtn.removeEventListener("click", this.onHomeClick);
    this.pixelTrail.trailsBtn.removeEventListener("click", this.onPickerClick);
    this.pixelTrail.finishTrailsBtn.removeEventListener("click", this.onPickerClick);
    this.pixelTrail.finishHomeBtn.removeEventListener("click", this.onHomeClick);
    this.pixelTrail.dispose();
    this.trailPicker.dispose();
  }
}
