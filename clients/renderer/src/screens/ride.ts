// Ride screen orchestrator: owns the shell (status, error banner, metric
// cards), sensor sample routing and store/preferences subscriptions, and
// composes focused views/controllers for the ERG pod, active workout panel,
// Free Ride trail flow and pop-out HUD lifecycle. Public API consumed by
// main.ts/router stays constructor(store, client, callbacks), el, onShow,
// onHide, setError and clearError.
import {
  METRIC_POWER,
  METRIC_CADENCE,
  TRAINER_MODE_ERG,
  WORKOUT_STATUS_IDLE,
  type SensorSample,
  type TelemetryClient,
} from "@caferide/core";
import {
  loadPreferences,
  onPreferencesChange,
  type UserPreferences,
} from "../app/preferences";
import { connectionStatusText } from "../app/status";
import type { AppStore } from "../app/store";
import { TrainerClient } from "../app/trainer-client";
import { MetricCard } from "../components/metric-card";
import { ErgPodView } from "./ride/erg-pod-view";
import { FreeRideFlow } from "./ride/free-ride-flow";
import { HudLauncher } from "./ride/hud-launcher";
import { WorkoutRideView } from "./ride/workout-ride-view";

export interface RideCallbacks {
  onHome(): void;
}

export class RideScreen {
  readonly el: HTMLElement;

  private readonly statusEl: HTMLElement;
  private readonly rideErrorEl: HTMLElement;
  private readonly metricsGridEl: HTMLElement;

  private readonly trainerClient: TrainerClient;
  private readonly ergPod: ErgPodView;
  private readonly workoutView: WorkoutRideView;
  private readonly freeRide: FreeRideFlow;
  private readonly hud: HudLauncher;

  private readonly cards = new Map<number, MetricCard>();
  private readonly disposers: Array<() => void> = [];
  private prefs: UserPreferences = loadPreferences();
  private latestCadence: number | null = null;
  private latestPower: number | null = null;

  constructor(
    private readonly store: AppStore,
    client: TelemetryClient,
    private readonly callbacks: RideCallbacks,
  ) {
    this.el = document.createElement("section");
    this.el.id = "screen-ride";
    this.el.className = "screen";
    this.el.hidden = true;
    this.el.innerHTML = `
      <div class="bar">
        <button class="back" type="button" data-screen="home">‹ Home</button>
        <span class="spacer"></span>
        <span id="status">disconnected</span>
      </div>
      <div id="ride-error" class="error-banner" hidden></div>
      <main class="grid" id="metrics"></main>
    `;

    this.statusEl = this.el.querySelector("#status") as HTMLElement;
    this.rideErrorEl = this.el.querySelector("#ride-error") as HTMLElement;
    this.metricsGridEl = this.el.querySelector("#metrics") as HTMLElement;
    const barEl = this.el.querySelector(".bar") as HTMLElement;

    this.trainerClient = new TrainerClient(client);
    this.ergPod = new ErgPodView(this.trainerClient);
    this.workoutView = new WorkoutRideView(store, client, {
      onHome: () => this.callbacks.onHome(),
    });
    this.el.insertBefore(this.workoutView.el, this.metricsGridEl);

    this.freeRide = new FreeRideFlow(this.el, store, {
      onHome: () => this.callbacks.onHome(),
      onOpenPicker: () => this.handlePickerOpen(),
    });
    this.freeRide.mount(this.metricsGridEl);
    // ERG controls live inside the game frame in Free Ride (and the slot can
    // later host workout controls when workouts are rendered in-game).
    this.ergPod.mount(this.freeRide.ergSlot);
    this.hud = new HudLauncher(store, barEl, this.freeRide.hudSlot);

    this.disposers.push(
      store.subscribe(() => this.syncFromStore()),
      store.onSamples((samples) => this.onSamples(samples)),
      onPreferencesChange((prefs) => {
        this.prefs = prefs;
        for (const card of this.cards.values()) card.setUnits(prefs.units);
        this.freeRide.refreshPicker();
      }),
    );
    this.syncFromStore();
  }

  onShow(): void {
    this.freeRide.show(true);
  }

  onHide(): void {
    this.hud.clearRideState();
    if (this.isWorkoutActive()) {
      // An active workout owns the trainer; only drop any queued manual target.
      this.trainerClient.release(this.isErgActive(), false);
    } else {
      this.trainerClient.release(this.isErgActive());
    }
    this.freeRide.show(false);
  }

  // ---- Errors --------------------------------------------------------------

  setError(message: string): void {
    this.rideErrorEl.textContent = message;
    this.rideErrorEl.hidden = false;
    this.statusEl.textContent = `error: ${message}`;
  }

  clearError(): void {
    this.rideErrorEl.hidden = true;
    this.rideErrorEl.textContent = "";
  }

  dispose(): void {
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.trainerClient.release(this.isErgActive(), !this.isWorkoutActive());
    this.ergPod.dispose();
    this.workoutView.dispose();
    this.freeRide.dispose();
    this.hud.dispose();
    this.trainerClient.dispose();
  }

  // ---- Orchestration -------------------------------------------------------

  private handlePickerOpen(): void {
    this.trainerClient.release(this.isErgActive());
    this.hud.clearRideState();
  }

  private isWorkoutActive(): boolean {
    const st = this.store.state.workoutState;
    return st !== null && st.status !== WORKOUT_STATUS_IDLE;
  }

  private isErgActive(): boolean {
    return this.store.state.trainerState?.mode === TRAINER_MODE_ERG;
  }

  private syncFromStore(): void {
    // Last known metric values stay visible across transient WebSocket
    // reconnects (they refresh automatically as soon as samples resume).
    this.updateStatus();
    const activeWorkout = this.isWorkoutActive();
    if (activeWorkout) {
      // Starting (or running) a workout takes over trainer control; cancel any
      // stale manual ERG target without sending an OFF frame the backend rejects.
      this.trainerClient.release(this.isErgActive(), false);
    }
    this.ergPod.update(this.store.state);
    this.applyLayout(activeWorkout);
    this.workoutView.update(this.latestPower, this.latestCadence);
    this.hud.syncLifecycle();
  }

  // Single place for root/layout visibility: workout panel vs Free Ride stage,
  // ERG slot vs workout panel, metric cards, and the free-ride screen class.
  private applyLayout(activeWorkout: boolean): void {
    this.el.classList.toggle("free-ride", !activeWorkout);
    this.workoutView.setVisible(activeWorkout);
    this.ergPod.setVisible(!activeWorkout);
    this.metricsGridEl.hidden = !activeWorkout;
    this.freeRide.syncTrailVisibility(activeWorkout);
  }

  private updateStatus(): void {
    const state = this.store.state;
    this.statusEl.textContent = connectionStatusText(state);
    this.statusEl.classList.toggle("connected", state.connected);
  }

  // ---- Metrics --------------------------------------------------------------

  private onSamples(samples: SensorSample[]): void {
    for (const s of samples) {
      if (s.metric === METRIC_POWER) this.latestPower = s.value;
      if (s.metric === METRIC_CADENCE) this.latestCadence = s.value;
      this.ensureCard(s.metric).ingest(s);
    }
    for (const card of this.cards.values()) card.render();
    this.workoutView.updateLive(this.latestPower, this.latestCadence);
  }

  private ensureCard(metric: number): MetricCard {
    let card = this.cards.get(metric);
    if (!card) {
      card = new MetricCard(metric, this.prefs.units);
      this.cards.set(metric, card);
      this.metricsGridEl.appendChild(card.el);
    }
    return card;
  }
}
