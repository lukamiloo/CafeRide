import { TRAINER_MODE_ERG } from "@caferide/core";
import { serializeHudRideState, type HudRideState } from "../../app/hud-state";
import { currentReducedMotion, watchReducedMotion } from "../../app/motion";
import {
  loadPreferences,
  onPreferencesChange,
  type UserPreferences,
} from "../../app/preferences";
import type { AppStore } from "../../app/store";
import "./pixel-trail.css";
import { drawScene, TRAIL_HEIGHT, TRAIL_WIDTH } from "./renderer";
import { RideSession } from "./ride-session";
import { RiderTelemetry } from "./rider-telemetry";
import { TrailHudView } from "./trail-hud-view";
import { TRAILS } from "./trails";
import type { Ctx, Trail, WorldInfo } from "./types";
import { VISUAL_PX_PER_M } from "./world";

export type PixelTrailRideStatus = "idle" | "riding" | "finished";

export interface PixelTrailRideSignal {
  status: PixelTrailRideStatus;
  // Live trail grade in percent, sourced from trail.gradePctAt(distanceM).
  gradePct: number;
}

export interface PixelTrailOptions {
  // Shared telemetry instance fed by its owner (e.g. RideScreen feeds one for
  // both the game and workout live guidance). When omitted PixelTrail creates
  // and feeds its own instance from the store sample stream.
  telemetry?: RiderTelemetry;
  // Live ride status/grade changes for an owner that mirrors resistance (e.g.
  // the trainer simulation coordinator). PixelTrail stays transport-agnostic.
  onRideSignal?: (signal: PixelTrailRideSignal) => void;
  // Completion overlay "Loop forever": the same ride session continues. Lets
  // the owner resume ride-summary capture under the original activity id.
  onResumeFromFinish?: () => void;
}

// Free Ride pixel trail module: lifecycle/controller glue. Route state lives in
// RideSession, sensor smoothing/physics in RiderTelemetry, DOM presentation in
// TrailHudView and world layout in scene-planner/renderer (biomes paint art).
export class PixelTrail {
  private readonly hud: TrailHudView;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: Ctx;
  private readonly session: RideSession;
  private readonly telemetry: RiderTelemetry;
  private resizeObserver: ResizeObserver | null = null;
  private readonly disposers: Array<() => void> = [];
  private disposed = false;

  private lastHudIncline: number | null = null;
  private lastHudTrailId: string | null = null;

  private prefs: UserPreferences = loadPreferences();
  private reducedMotion = currentReducedMotion();

  private sessionActive = false;
  private rideState: PixelTrailRideStatus = "idle";
  private readonly onRideSignal: PixelTrailOptions["onRideSignal"];
  private readonly onResumeFromFinish: PixelTrailOptions["onResumeFromFinish"];
  private rafId = 0;
  private lastNow = 0;
  private lastHud = 0;
  private animTimeS = 0;

  // Public accessors wired by RideScreen: game card, ERG control slot and
  // in-frame menu buttons/slot.
  get el(): HTMLElement {
    return this.hud.el;
  }

  get ergSlot(): HTMLElement {
    return this.hud.ergSlot;
  }

  get homeBtn(): HTMLButtonElement {
    return this.hud.homeBtn;
  }

  get trailsBtn(): HTMLButtonElement {
    return this.hud.trailsBtn;
  }

  get finishTrailsBtn(): HTMLButtonElement {
    return this.hud.finishTrailsBtn;
  }

  get finishHomeBtn(): HTMLButtonElement {
    return this.hud.finishHomeBtn;
  }

  get hudSlot(): HTMLElement {
    return this.hud.hudSlot;
  }

  get rideStatus(): PixelTrailRideStatus {
    return this.rideState;
  }

  get trail(): Trail {
    return this.session.trail;
  }

  // Cumulative distance across completed loops + current lap (metres).
  get totalDistanceM(): number {
    return this.session.totalDistanceM;
  }

  // Active ride time in seconds (excludes offline/frozen stretches).
  get elapsedS(): number {
    return this.session.elapsedS;
  }

  get currentGradePct(): number {
    return this.session.trail.gradePctAt(this.session.distanceM);
  }

  private readonly onVisibilityChange = (): void => {
    this.syncLoop();
  };

  private readonly onWindowResize = (): void => {
    this.resizeCanvas();
  };

  constructor(private readonly store: AppStore, options: PixelTrailOptions = {}) {
    this.hud = new TrailHudView();
    this.session = new RideSession(TRAILS[0]);
    this.onRideSignal = options.onRideSignal;
    this.onResumeFromFinish = options.onResumeFromFinish;
    const sharedTelemetry = options.telemetry;
    this.telemetry = sharedTelemetry ?? new RiderTelemetry();
    this.canvas = this.hud.canvas;
    const context = this.canvas.getContext("2d");
    if (!context) throw new Error("2d canvas context unavailable");
    this.ctx = context;
    this.ctx.imageSmoothingEnabled = false;
    this.resizeCanvas();
    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.resizeCanvas());
      this.resizeObserver.observe(this.canvas);
    } else {
      window.addEventListener("resize", this.onWindowResize);
      this.disposers.push(() => window.removeEventListener("resize", this.onWindowResize));
    }

    this.hud.onRideAgain(() => this.startTrail(this.session.trail));
    this.hud.onLoopToggle(() => this.toggleLoop());
    this.hud.onFinishLoop(() => this.continueLoopFromFinish());
    this.hud.setLoop(false);

    this.prefs = loadPreferences();
    this.hud.applyUnits(this.prefs);

    const motionWatch = watchReducedMotion((reduced) => {
      this.reducedMotion = reduced;
    });
    this.reducedMotion = motionWatch.reduced;
    this.disposers.push(() => motionWatch.dispose());
    document.addEventListener("visibilitychange", this.onVisibilityChange);
    this.disposers.push(() =>
      document.removeEventListener("visibilitychange", this.onVisibilityChange),
    );
    if (!sharedTelemetry) {
      this.disposers.push(
        this.store.onSamples((samples) => this.telemetry.onSamples(samples)),
      );
    }
    this.disposers.push(
      this.store.watch(
        ["connected", "sourceConnected", "sensorCount", "uptimeS"],
        () => this.updateConnection(),
      ),
    );
    this.disposers.push(
      onPreferencesChange((prefs) => {
        this.prefs = prefs;
        this.hud.applyUnits(prefs);
        // Preference changes refresh displayed units/telemetry but must not
        // re-emit a riding grade signal with stale consumer state (e.g. trainer
        // difficulty updates are synced by RideScreen from the new preferences).
        this.updateHud(this.session.info, false);
      }),
    );

    this.updateConnection();
    this.updateHud(this.session.info);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopLoop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    for (const dispose of this.disposers) dispose();
    this.disposers.length = 0;
    this.hud.dispose();
  }

  // Render into a backing store sized to the displayed canvas so pixel art
  // stays crisp at the native device resolution instead of being upscaled with
  // nearest-neighbour blocks (which shimmers/blurs while scrolling). All
  // drawing keeps using the 480x270 logical coordinate space.
  private resizeCanvas(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetAspect = TRAIL_WIDTH / TRAIL_HEIGHT;
    let w: number;
    let h: number;
    if (rect.width / rect.height > targetAspect) {
      w = Math.round(rect.width * dpr);
      h = Math.round(w / targetAspect);
    } else {
      h = Math.round(rect.height * dpr);
      w = Math.round(h * targetAspect);
    }
    const maxDim = 2880;
    const largest = Math.max(w, h);
    if (largest > maxDim) {
      const k = maxDim / largest;
      w = Math.round(w * k);
      h = Math.round(h * k);
    }
    w = Math.max(TRAIL_WIDTH, w);
    h = Math.max(TRAIL_HEIGHT, h);
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    this.ctx.setTransform(w / TRAIL_WIDTH, 0, 0, h / TRAIL_HEIGHT, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
  }

  private updateConnection(): void {
    this.hud.updateConnection(this.store.state);
  }

  // Called by RideScreen when a trail is chosen from the trail picker.
  startTrail(trail: Trail): void {
    this.session.start(trail);
    this.hud.hideFinish();
    this.hud.setVisible(true);
    this.resizeCanvas();
    this.sessionActive = true;
    this.resetSession();
    this.lastNow = performance.now();
    this.syncLoop();
  }

  // Called by RideScreen when the game is shown/hidden (Free Ride active).
  setActive(active: boolean): void {
    this.hud.setVisible(active);
    if (this.session.finished && active) return; // keep finish summary, do not restart
    if (active) {
      if (this.sessionActive) return;
      this.sessionActive = true;
      this.resizeCanvas();
      this.resetSession();
      this.lastNow = performance.now();
      this.syncLoop();
      return;
    }
    // Leaving/hiding the Free Ride ends the ride and its loop: stop the frame
    // loop first, reset progress/loop/finish state and emit one idle signal so
    // no later frame or HUD update can re-push a riding session.
    const hadSession = this.sessionActive || this.rideState !== "idle";
    this.sessionActive = false;
    this.stopLoop();
    this.hud.hideToast();
    this.hud.hideFinish();
    this.hud.resetRideState();
    this.hud.setLoop(false);
    this.lastHudIncline = null;
    this.lastHudTrailId = null;
    if (hadSession) {
      this.session.reset();
      this.emitRideSignal("idle");
    }
  }

  private emitRideSignal(status: PixelTrailRideStatus): void {
    this.rideState = status;
    this.onRideSignal?.({
      status,
      gradePct: this.session.trail.gradePctAt(this.session.distanceM),
    });
  }

  private toggleLoop(): void {
    if (this.session.finished) {
      this.continueLoopFromFinish();
      return;
    }
    this.session.setLoopEnabled(!this.session.loop);
    this.hud.setLoop(this.session.loop);
  }

  // Completion overlay "Loop forever": keep the elapsed ride and totals, wrap
  // to the start of the map and continue riding with looping enabled.
  private continueLoopFromFinish(): void {
    if (!this.session.continueLoopingFromFinish()) return;
    this.hud.hideFinish();
    this.hud.setLoop(true);
    this.sessionActive = true;
    this.lastHud = 0;
    this.lastNow = performance.now();
    // The same session keeps going: let summary capture resume before the
    // next riding signal is emitted.
    this.onResumeFromFinish?.();
    this.rideState = "riding";
    this.pushHudRideState("riding");
    this.updateHud(this.session.info);
    this.syncLoop();
  }

  private resetSession(): void {
    this.session.reset();
    this.animTimeS = 0;
    this.telemetry.resetForRide();
    this.lastHud = 0;
    // Push the starting grade + trail id fresh: the HUD/cache may have been
    // cleared when the previous ride closed, even on the same trail.
    this.lastHudIncline = null;
    this.lastHudTrailId = null;
    this.hud.hideFinish();
    this.hud.resetRideState();
    this.hud.setLoop(false);
    this.rideState = "riding";
    this.pushHudRideState("riding");
    // updateHud emits the riding signal with the fresh starting grade.
    this.updateHud(this.session.info);
  }

  private pushHudRideState(status: HudRideState["status"]): void {
    const { trail } = this.session;
    const d = Math.min(this.session.distanceM, trail.distanceM);
    const state: HudRideState = {
      status,
      trailName: trail.name,
      distanceM: d,
      totalDistanceM: trail.distanceM,
      climbM: trail.elevationGainM,
      elapsedS: this.session.elapsedS,
      postcards: this.session.info.postcardCount,
    };
    window.caferide?.setHudRideState(serializeHudRideState(state));
  }

  private pushHudIncline(info: WorldInfo): void {
    // Only an active ride owns the pop-out HUD's grade/trail context; the
    // constructor/preference refresh must never seed Brew Bay into the shell
    // cache while Free Ride is closed/idle.
    if (!this.sessionActive) return;
    const trail = info.trail;
    const rounded = Math.round(info.gradePct * 10) / 10;
    if (
      this.lastHudIncline === null ||
      Math.abs(rounded - this.lastHudIncline) >= 0.05 ||
      this.lastHudTrailId !== trail.id
    ) {
      this.lastHudIncline = rounded;
      this.lastHudTrailId = trail.id;
      window.caferide?.setHudIncline(rounded, trail.id);
    }
  }

  private syncLoop(): void {
    const shouldRun = this.sessionActive && !document.hidden;
    if (shouldRun && this.rafId === 0) {
      this.rafId = requestAnimationFrame(this.frame);
    } else if (!shouldRun && this.rafId !== 0) {
      this.stopLoop();
    }
  }

  private stopLoop(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private updateHud(info: WorldInfo, emitSignal = true): void {
    this.hud.updateRoute(
      info,
      this.session.distanceM,
      this.prefs,
      this.session.lap,
    );
    // Push the real trail grade to the pop-out HUD (falls back gracefully in browser).
    this.pushHudIncline(info);
    const trainer = this.store.state.trainerState;
    const ergTarget =
      trainer && trainer.mode === TRAINER_MODE_ERG && trainer.targetW > 0 ? trainer.targetW : null;
    this.hud.updateTelemetry(
      info,
      this.session.totalDistanceM,
      this.prefs,
      {
        powerW: this.telemetry.smoothPowerW,
        cadenceRpm: this.telemetry.smoothCadenceRpm,
        heartRateBpm: this.telemetry.smoothHrBpm,
        speedMps: this.telemetry.smoothSpeedMps,
      },
      ergTarget,
    );
    this.hud.announceMilestone(info);
    if (this.rideState === "riding" && this.sessionActive) {
      // Refresh the HUD ride state at HUD cadence so the pop-out gradient map
      // marker follows the rider in real time (distance/climb/elapsed).
      this.pushHudRideState("riding");
      if (emitSignal) this.emitRideSignal("riding");
    }
  }

  private completeTrail(info: WorldInfo): void {
    this.sessionActive = false;
    this.stopLoop();
    this.pushHudRideState("finished");
    this.emitRideSignal("finished");
    this.hud.showFinish(this.session.trail, info, this.session.elapsedS, this.prefs);
  }

  private frame = (now: number): void => {
    // Defensive guard: a late/queued frame after close must never advance the
    // session or re-push riding HUD state.
    if (this.disposed || !this.sessionActive) {
      this.rafId = 0;
      return;
    }
    const dt = Math.min(0.08, Math.max(0, (now - this.lastNow) / 1000));
    this.lastNow = now;
    const state = this.store.state;
    const online = state.connected && state.sourceConnected;
    this.hud.setOffline(online);

    if (online) {
      this.animTimeS += dt;
      // Route progress comes straight from modelled ride speed, so distance,
      // postcard timing and finish time all respond to watts, weight and grade.
      const gradePct = this.session.trail.gradePctAt(this.session.distanceM);
      this.telemetry.updateOnline(dt, gradePct, this.prefs.weightKg);
      this.session.advance(dt, this.telemetry.smoothSpeedMps);
    } else {
      this.telemetry.updateOffline(dt);
    }

    const info = this.session.info;
    const visual = this.telemetry.visualState(online, this.reducedMotion);
    const scrollPx = this.session.distanceM * VISUAL_PX_PER_M;
    // Keep the logical 480x270 transform in sync with the backing store size.
    this.ctx.setTransform(
      this.canvas.width / TRAIL_WIDTH,
      0,
      0,
      this.canvas.height / TRAIL_HEIGHT,
      0,
      0,
    );
    drawScene(this.ctx, info, visual, this.animTimeS, scrollPx, this.prefs.appearance);

    if (now - this.lastHud > 80 || this.lastHud === 0) {
      this.lastHud = now;
      this.updateHud(info);
    }
    if (online && this.session.reachedFinish) {
      const finalInfo = this.session.complete();
      this.updateHud(finalInfo);
      this.completeTrail(finalInfo);
      return;
    }
    this.rafId = requestAnimationFrame(this.frame);
  };
}
