// Ride screen orchestrator: owns the shell (status, error banner, metric
// cards), sensor sample routing and store/preferences subscriptions, and
// composes focused views/controllers for the ERG pod, active workout panel,
// Free Ride trail flow and pop-out HUD lifecycle. Public API consumed by
// main.ts/router stays constructor(store, client, callbacks), el, onShow,
// onHide, setError and clearError.
import {
  METRIC_DISTANCE,
  METRIC_HEART_RATE,
  METRIC_SPEED,
  TRAINER_CONTROL_UNAVAILABLE,
  TRAINER_MODE_ERG,
  TRAINER_MODE_SIM,
  WORKOUT_STATUS_IDLE,
  type SensorSample,
  type TelemetryClient,
} from "@caferide/core";
import type {
  ActivitySummaryInput,
  LocalActivity,
} from "../../../desktop/electron/activity-contract";
import { RideCaptureController } from "../app/ride-capture";
import { routeElevationGainM } from "../app/ride-summary";
import {
  loadPreferences,
  onPreferencesChange,
  type UserPreferences,
} from "../app/preferences";
import { connectionStatusText } from "../app/status";
import type { AppStore } from "../app/store";
import { TrainerClient } from "../app/trainer-client";
import { resolveHudWorkoutTrailId } from "../app/hud-biome";
import { isRideActiveForDisplaySleep } from "../app/display-sleep";
import {
  loadLastWorkoutTrailId,
  resolveGameWorkoutTrailId,
  type ActiveWorkoutLaunch,
} from "../app/workout-launch";
import { MetricCard } from "../components/metric-card";
import { RiderTelemetry } from "../game/pixel-trail/rider-telemetry";
import { TRAILS, getTrail } from "../game/pixel-trail/trails";
import type { Trail } from "../game/pixel-trail/types";
import { ErgPodView } from "./ride/erg-pod-view";
import { FreeRideFlow, type FreeRideRideState } from "./ride/free-ride-flow";
import { HudLauncher } from "./ride/hud-launcher";
import { WorkoutGameView } from "./ride/workout-game-view";
import { WorkoutRideView } from "./ride/workout-ride-view";

export interface RideCallbacks {
  onHome(): void;
  // Trails / Choose trail request from the Free Ride game: the app-level
  // leave guard decides whether to prompt (savable ride) or open the picker.
  // Optional for isolated embeds; without it the picker opens directly.
  onRequestTrailPicker?(): void;
  // Called only after the local activity was saved successfully, so the
  // Strava prompt can follow the same natural-finish / End & Save lifecycle
  // and never fire for discarded rides or failed saves.
  onRideSaved?(activity: LocalActivity): void;
}

// Fixed order for the classic-workout cockpit's hero sensor tiles. Power and
// cadence already live in the hero as live guidance cards, so the external
// MetricCards cover only the remaining sensors; the SIM-only Gradient tile is
// owned by WorkoutRideView as the final tile. Cards are created up front so
// tiles never shuffle as samples arrive.
const COCKPIT_METRICS: readonly number[] = [
  METRIC_HEART_RATE,
  METRIC_SPEED,
  METRIC_DISTANCE,
];

export class RideScreen {
  readonly el: HTMLElement;

  private readonly statusEl: HTMLElement;
  private readonly rideErrorEl: HTMLElement;
  private readonly flowAnchorEl: HTMLElement;

  private readonly trainerClient: TrainerClient;
  private readonly ergPod: ErgPodView;
  private readonly workoutView: WorkoutRideView;
  private readonly gameView: WorkoutGameView;
  private readonly freeRide: FreeRideFlow;
  private readonly hud: HudLauncher;
  // Ride-summary capture: pure lifecycle controller fed by store/sample/Free
  // Ride signals and backed by the Electron main-process local store.
  private readonly capture: RideCaptureController;
  // Launch-dialog choice for the current/next workout: standard keeps the
  // classic workout panel, game rides it inside the chosen Pixel Trail map.
  // Pending choices wait for the backend WORKOUT_STATE that starts the ride;
  // once that session ends (stop / state cleared) the choice is dropped.
  private workoutLaunch: ActiveWorkoutLaunch | null = null;
  private workoutWasActive = false;
  // Trail id last pushed to the HUD for a classic (no-nonsense) workout so the
  // Cade cam shows a sensible biome; null when no classic workout owns it.
  private standardHudTrailId: string | null = null;

  private readonly cards = new Map<number, MetricCard>();
  private readonly disposers: Array<() => void> = [];
  // Shared with PixelTrail so workout live cards/guidance read the same
  // latest power/cadence as the game, fed once from the sample stream.
  private readonly telemetry = new RiderTelemetry();
  private prefs: UserPreferences = loadPreferences();
  private screenVisible = false;
  private freeRideRiding = false;
  // Last activity flag reported to the main process for display-sleep control.
  private lastDisplaySleepActive: boolean | null = null;
  private disposed = false;

  constructor(
    private readonly store: AppStore,
    client: TelemetryClient,
    private readonly callbacks: RideCallbacks,
  ) {
    this.capture = new RideCaptureController({
      save: (summary) => this.recordActivity(summary),
    });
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
      <div id="ride-flow-anchor" hidden></div>
    `;

    this.statusEl = this.el.querySelector("#status") as HTMLElement;
    this.rideErrorEl = this.el.querySelector("#ride-error") as HTMLElement;
    // Anchor after the workout/game views: Free Ride inserts the trail picker
    // and game stage before it (classic metric tiles now live inside the
    // workout cockpit itself).
    this.flowAnchorEl = this.el.querySelector("#ride-flow-anchor") as HTMLElement;
    const barEl = this.el.querySelector(".bar") as HTMLElement;

    this.trainerClient = new TrainerClient(client);
    this.ergPod = new ErgPodView(this.trainerClient);
    this.ergPod.setTrainerDifficultyPct(this.prefs.trainerDifficultyPct);
    this.workoutView = new WorkoutRideView(
      store,
      client,
      {
        onHome: () => this.callbacks.onHome(),
      },
      this.telemetry,
    );
    this.el.insertBefore(this.workoutView.el, this.flowAnchorEl);
    this.gameView = new WorkoutGameView(
      store,
      client,
      {
        onHome: () => this.callbacks.onHome(),
      },
      this.telemetry,
    );
    this.el.insertBefore(this.gameView.el, this.flowAnchorEl);

    // Create the known sensor tiles up front, in a stable order, inside the
    // workout cockpit's hero metrics row.
    for (const metric of COCKPIT_METRICS) this.ensureCard(metric);

    this.freeRide = new FreeRideFlow(
      this.el,
      store,
      {
        onHome: () => this.callbacks.onHome(),
        onOpenPicker: () => this.handlePickerOpen(),
        onRequestPicker: () => {
          if (this.callbacks.onRequestTrailPicker) this.callbacks.onRequestTrailPicker();
          else this.openTrailPicker();
        },
        onRideState: (state) => this.handleRideState(state),
        onResumeRide: () => this.capture.onFreeRideResume(),
        onTrailStart: () => this.capture.onFreeRideStart(),
      },
      this.telemetry,
    );
    this.freeRide.mount(this.flowAnchorEl);
    // ERG controls live inside the game frame in Free Ride (and the slot can
    // later host workout controls when workouts are rendered in-game).
    this.ergPod.mount(this.freeRide.ergSlot);
    this.hud = new HudLauncher(store, barEl, this.freeRide.hudSlot, this.prefs);

    this.disposers.push(
      // Heartbeat (uptimeS) only refreshes the status text.
      store.watch(["connected", "sourceConnected", "sensorCount", "uptimeS"], () =>
        this.updateStatus(),
      ),
      store.watch(["connected", "sourceConnected", "trainerState"], () =>
        this.syncTrainer(),
      ),
      store.watch(["workoutState", "workoutLibrary"], () => this.syncWorkout()),
      store.onSamples((samples) => this.onSamples(samples)),
      onPreferencesChange((prefs) => {
        const difficultyChanged =
          prefs.trainerDifficultyPct !== this.prefs.trainerDifficultyPct;
        this.prefs = prefs;
        this.hud.setAutoOpenEnabled(prefs.hudAutoOpen);
        for (const card of this.cards.values()) card.setUnits(prefs.units);
        this.ergPod.setTrainerDifficultyPct(prefs.trainerDifficultyPct);
        this.freeRide.refreshPicker();
        // Apply a difficulty change live to the trainer while a ride owns SIM.
        if (difficultyChanged) this.syncTrainerResistance();
      }),
    );
    this.syncFromStore();
  }

  onShow(): void {
    this.screenVisible = true;
    this.hud.setScreenVisible(true);
    this.freeRide.show(true);
    // Re-apply the workout layout so a game-mode workout resumes its stage
    // (and pauses its RAF while the Ride screen was hidden) and end with the
    // usual trainer resistance sync.
    this.syncWorkout();
  }

  onHide(): void {
    this.screenVisible = false;
    this.hud.setScreenVisible(false);
    // A pending launch choice that never turned into an active workout is
    // dropped on leaving the screen; an active session keeps its choice so
    // returning to the Ride screen restores the same stage.
    if (!this.isWorkoutActive()) this.workoutLaunch = null;
    // Stop the Free Ride game/session and the game stage first so no queued
    // frame or telemetry push can re-push riding state, then clear + hide the
    // pop-out HUD's Free Ride state.
    this.freeRide.show(false);
    this.gameView.setVisible(false);
    this.standardHudTrailId = null;
    this.freeRideRiding = false;
    this.syncDisplaySleep();
    this.hud.clearRideState();
    if (this.isWorkoutActive()) {
      // An active workout owns the trainer; only drop any queued manual target
      // or simulation frame.
      this.trainerClient.release(this.isTrainerActive(), false);
    } else {
      this.trainerClient.release(this.isTrainerActive());
    }
    this.syncTrainerResistance();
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

  // main.ts hands over the launch-dialog choice right before starting the
  // backend workout. When a workout is already active the choice applies
  // immediately (e.g. a replacement started from the library while riding);
  // otherwise it waits for the new workout's state to arrive.
  setWorkoutLaunch(launch: ActiveWorkoutLaunch | null): void {
    this.workoutLaunch = launch;
    // A deliberate new launch of the same workout id starts a new capture
    // session even if we were still suppressing a late state from a prior one.
    if (launch) this.capture.clearWorkoutEndSuppression();
    if (this.isWorkoutActive()) this.syncWorkout();
  }

  // ---- Ride capture (leave guard / local ride history) ---------------------

  hasSavableFreeRide(): boolean {
    return this.capture.hasSavableFreeRide;
  }

  isTrailPickerOpen(): boolean {
    return this.freeRide.isPickerOpen;
  }

  // Open the Free Ride trail picker (guard already approved or confirmed),
  // closing any current trail and releasing trainer/HUD state via the flow.
  openTrailPicker(): void {
    this.freeRide.openPicker();
  }

  // Leave-modal "End & Save" for an unfinished workout; already-finished
  // workouts were saved naturally and return false (no duplicate write).
  saveActiveWorkoutRide(): boolean {
    return this.capture.saveActiveWorkoutRide();
  }

  // Leave-modal "End & Save" for an in-progress Free Ride.
  saveActiveFreeRide(): boolean {
    return this.capture.saveActiveFreeRide();
  }

  // Leave-modal "Exit without saving": discard the in-progress capture only.
  discardActiveRide(): void {
    this.capture.discardActiveRide();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.screenVisible = false;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.trainerClient.release(this.isTrainerActive(), !this.isWorkoutActive());
    this.ergPod.dispose();
    this.workoutView.dispose();
    this.gameView.dispose();
    this.freeRide.dispose();
    this.hud.dispose();
    this.trainerClient.dispose();
    // Renderer teardown/reload must release any display-sleep prevention the
    // shell started for this session.
    this.reportDisplaySleep(false, true);
  }

  // ---- Orchestration -------------------------------------------------------

  private handlePickerOpen(): void {
    // Opening the picker releases both manual ERG and active simulation.
    this.trainerClient.release(this.isTrainerActive());
    this.freeRideRiding = false;
    this.syncDisplaySleep();
    this.hud.clearRideState();
    this.standardHudTrailId = null;
    this.syncTrainerResistance();
  }

  private handleRideState(state: FreeRideRideState): void {
    // Capture first so a natural trail completion is saved in the same tick
    // that shows the finish overlay; idle/abandon signals discard unsaved rides.
    this.capture.onFreeRideState({
      status: state.riding ? "riding" : state.finished ? "finished" : "idle",
      trailId: state.trailId,
      trailName: state.trailName,
      distanceM: state.distanceM,
      elapsedS: state.elapsedS,
      elevationGainM: state.elevationGainM,
    });
    this.freeRideRiding = state.riding;
    this.syncDisplaySleep();
    // Track whether Free Ride currently owns the HUD ride state so a workout
    // taking over can drop it without re-sending nulls on every store update.
    this.hud.markFreeRideRideState(state.riding || state.finished, state.riding);
    if (state.finished) {
      // Finishing a trail leaves the trainer neutral immediately; Ride again
      // re-enters simulation once the new ride's grade signal arrives.
      this.trainerClient.release(this.isTrainerActive());
    }
    this.syncTrainerResistance();
  }

  private isWorkoutActive(): boolean {
    const st = this.store.state.workoutState;
    return st !== null && st.status !== WORKOUT_STATUS_IDLE;
  }

  private isTrainerActive(): boolean {
    const mode = this.store.state.trainerState?.mode;
    return mode === TRAINER_MODE_ERG || mode === TRAINER_MODE_SIM;
  }

  // Mirror the live trail grade to the trainer while Free Ride owns it:
  // visible Ride screen, trail riding (not picker/finished), connected with a
  // controllable trainer, manual ERG off and no active/paused/finished workout.
  // TrainerClient handles initial/immediate sends, throttling, retry and
  // synchronous cancellation when ERG/workout/lifecycle takes over.
  private syncTrainerResistance(): void {
    if (this.disposed) return;
    const state = this.store.state;
    const trainerState = state.trainerState;
    const eligible =
      this.screenVisible &&
      !this.isWorkoutActive() &&
      this.freeRide.isRiding &&
      !this.freeRide.isFinished &&
      state.connected &&
      state.sourceConnected &&
      trainerState !== null &&
      trainerState.controlState !== TRAINER_CONTROL_UNAVAILABLE &&
      trainerState.mode !== TRAINER_MODE_ERG;
    this.trainerClient.syncSimulationGrade({
      eligible,
      gradePct: this.freeRide.currentGradePct,
      trainerState,
      difficultyPct: this.prefs.trainerDifficultyPct,
    });
  }

  private syncFromStore(): void {
    this.updateStatus();
    this.syncTrainer();
    this.syncWorkout();
  }

  private syncTrainer(): void {
    if (this.isWorkoutActive()) {
      // Starting (or running) a workout takes over trainer control; cancel any
      // stale manual ERG target or simulation frame without sending an OFF
      // frame the backend rejects.
      this.trainerClient.release(this.isTrainerActive(), false);
    }
    this.ergPod.update(this.store.state);
    this.syncTrainerResistance();
  }

  private syncWorkout(): void {
    // Last known metric values stay visible across transient WebSocket
    // reconnects (they refresh automatically as soon as samples resume).
    const activeWorkout = this.isWorkoutActive();
    // The launch choice only belongs to a live session: when an active
    // workout stops (or its state is cleared) drop it so it cannot leak into
    // a later ride. Finished workouts stay "active" in WorkoutState, keeping
    // the in-game finish overlay on the chosen map until the rider leaves,
    // saves or repeats. A choice made before start stays pending while no
    // workout has become active yet.
    if (!activeWorkout && this.workoutWasActive) this.workoutLaunch = null;
    this.workoutWasActive = activeWorkout;
    if (activeWorkout) {
      this.trainerClient.release(this.isTrainerActive(), false);
      // A workout owns the HUD now: drop any lingering Free Ride ride state
      // before the stage pushes its own trail/biome/incline context.
      this.hud.endFreeRideState();
    }
    const gameTrail = activeWorkout ? this.activeGameTrail() : null;
    // Feed ride-summary capture after the game stage state is known: game-mode
    // workouts carry their map route + world distance, classic ones do not.
    if (gameTrail) this.syncCaptureRouteProgress();
    this.capture.onWorkoutState(this.store.state.workoutState, {
      library: this.store.state.workoutLibrary,
      route: gameTrail ? { id: gameTrail.id, name: gameTrail.name } : null,
    });
    const wantStandardHud = activeWorkout && gameTrail === null;
    // Drop a classic-workout HUD biome before game mode / Free Ride takes over.
    if (!wantStandardHud && this.standardHudTrailId !== null) {
      this.standardHudTrailId = null;
      window.caferide?.setHudIncline(null, null);
    }
    this.applyLayout(activeWorkout, gameTrail);
    if (wantStandardHud) this.pushStandardWorkoutHudTrail();
    this.workoutView.update();
    this.hud.syncLifecycle();
    this.syncDisplaySleep();
    this.syncTrainerResistance();
  }

  // Report active ride/workout state to the Electron main process, which owns
  // the display-sleep blocker and the rider preference. Deduplicated so steady
  // ride ticks don't spam IPC; transitions and teardown always land.
  private syncDisplaySleep(): void {
    const active = isRideActiveForDisplaySleep({
      workoutState: this.store.state.workoutState,
      freeRideRiding: this.freeRideRiding,
    });
    this.reportDisplaySleep(active);
  }

  private reportDisplaySleep(active: boolean, force = false): void {
    if (!force && this.lastDisplaySleepActive === active) return;
    this.lastDisplaySleepActive = active;
    window.caferide?.setRideActive?.(active);
  }

  // Classic/no-nonsense workouts have no map of their own; point the HUD at the
  // last chosen workout map (validated) or a deterministic fallback biome
  // derived from the workout id. Grade stays null so the HUD's rolling incline
  // fallback keeps animating the road tilt, and `(null, trailId)` is also the
  // HUD's explicit classic-mode signal to hide the Cade live cam card.
  private pushStandardWorkoutHudTrail(): void {
    const st = this.store.state.workoutState;
    const activeWorkoutId = st && st.status !== WORKOUT_STATUS_IDLE ? st.workoutId : undefined;
    const trailId = resolveHudWorkoutTrailId(
      TRAILS,
      loadLastWorkoutTrailId(),
      activeWorkoutId,
    );
    if (!trailId || this.standardHudTrailId === trailId) return;
    this.standardHudTrailId = trailId;
    window.caferide?.setHudIncline(null, trailId);
  }

  // The trail for the active workout when the launch choice selected game
  // mode for this exact workout id; otherwise null (classic workout panel).
  private activeGameTrail(): Trail | null {
    const st = this.store.state.workoutState;
    const activeWorkoutId =
      st && st.status !== WORKOUT_STATUS_IDLE ? st.workoutId : undefined;
    const trailId = resolveGameWorkoutTrailId(
      this.workoutLaunch,
      activeWorkoutId,
      (id) => getTrail(id) !== undefined,
    );
    return trailId ? (getTrail(trailId) ?? null) : null;
  }

  // Single place for root/layout visibility: classic workout panel vs game
  // workout stage vs Free Ride stage, ERG slot vs workout panel, metric cards,
  // full-viewport free-ride framing and the pop-out HUD button slot.
  private applyLayout(
    activeWorkout: boolean,
    resolvedGameTrail: Trail | null = activeWorkout ? this.activeGameTrail() : null,
  ): void {
    const gameTrail = resolvedGameTrail;
    const gameMode = gameTrail !== null;
    if (gameTrail && this.gameView.currentTrail.id !== gameTrail.id) {
      this.gameView.setTrail(gameTrail);
    }
    // Game mode keeps the full-viewport game framing (bar hidden), with the
    // in-game workout stage replacing the classic panel, free-ride picker and
    // external metric cards.
    this.el.classList.toggle("free-ride", !activeWorkout || gameMode);
    this.el.classList.toggle("workout-game-mode", gameMode);
    // Classic No-nonsense workout view widens the shared .screen column (and
    // its top bar) so the cockpit uses more of a desktop display; Free Ride,
    // game mode and every other screen keep their own widths.
    this.el.classList.toggle("workout-standard-mode", activeWorkout && !gameMode);
    this.workoutView.setVisible(activeWorkout && !gameMode);
    this.gameView.setVisible(this.screenVisible && gameMode);
    this.ergPod.setVisible(!activeWorkout);
    this.freeRide.syncTrailVisibility(activeWorkout);

    // The pop-out HUD button lives in the visible frame's menu bar: the
    // game stage in game mode, Pixel Trail's frame in Free Ride (and the top
    // bar for the classic workout panel).
    const hudSlot = gameMode ? this.gameView.hudSlot : this.freeRide.hudSlot;
    if (this.hud.trailBtnElement.parentElement !== hudSlot) {
      hudSlot.appendChild(this.hud.trailBtnElement);
    }
  }

  private updateStatus(): void {
    const state = this.store.state;
    this.statusEl.textContent = connectionStatusText(state);
    this.statusEl.classList.toggle("connected", state.connected);
  }

  // ---- Metrics --------------------------------------------------------------

  private onSamples(samples: SensorSample[]): void {
    this.telemetry.onSamples(samples);
    // Ingest before route progress so the batch belongs to the current session.
    this.capture.onSamples(samples);
    this.syncCaptureRouteProgress();
    for (const s of samples) {
      const card = this.ensureCard(s.metric);
      if (card) card.ingest(s);
    }
    for (const card of this.cards.values()) card.render();
    this.workoutView.updateLive(samples);
    this.gameView.updateLive();
  }

  // Game-mode workouts (and only the visible game stage) report their actual
  // world distance/elevation to the ride summary; classic workouts keep the
  // telemetry-distance fallback.
  private syncCaptureRouteProgress(): void {
    if (this.gameView.el.hidden) return;
    const trail = this.activeGameTrail();
    if (!trail) return;
    const distanceM = this.gameView.distanceM;
    this.capture.updateWorkoutRouteProgress(distanceM, routeElevationGainM(trail, distanceM));
  }

  // Best-effort local persistence: plain browser dev has no Electron bridge,
  // and IPC/DB failures are logged only — they never interrupt the ride flow.
  private recordActivity(summary: ActivitySummaryInput): void {
    try {
      const activities = window.caferide?.activities;
      if (!activities) return;
      void activities
        .record(summary)
        .then((result) => {
          if (!result.ok) {
            console.warn(`[caferide] ride summary was not saved: ${result.error.message}`);
            return;
          }
          try {
            this.callbacks.onRideSaved?.(result.activity);
          } catch (error) {
            console.warn("[caferide] ride saved callback failed:", error);
          }
        })
        .catch((error: unknown) => {
          console.warn("[caferide] ride summary was not saved:", error);
        });
    } catch (error) {
      console.warn("[caferide] ride summary was not saved:", error);
    }
  }

  // Power and cadence samples feed the cockpit's guidance cards (via the shared
  // telemetry channel), so they never create an external MetricCard.
  private ensureCard(metric: number): MetricCard | null {
    if (!COCKPIT_METRICS.includes(metric)) return null;
    let card = this.cards.get(metric);
    if (!card) {
      card = new MetricCard(metric, this.prefs.units);
      this.cards.set(metric, card);
      this.workoutView.addMetricTile(card.el);
    }
    return card;
  }
}
