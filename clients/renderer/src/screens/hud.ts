import {
  METRIC_POWER,
  METRIC_HEART_RATE,
  METRIC_CADENCE,
  METRIC_SPEED,
  METRIC_DISTANCE,
  TRAINER_CONTROL_ACQUIRED,
  TRAINER_MODE_ERG,
  WORKOUT_STATUS_RUNNING,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_IDLE,
  effortColor,
  workoutPeakPower,
  powerRatio,
  type Workout,
  type WorkoutState,
} from "@caferide/core";
import { formatClock, formatPowerRange } from "../app/format";
import { parseHudRideState, type HudRideState } from "../app/hud-state";
import {
  displayedDistance,
  displayedSpeed,
  distanceUnitLabel,
  elevationUnitLabel,
  formatDistanceValue,
  formatElevationValue,
  formatSpeedValue,
  loadPreferences,
  parsePreferencesJson,
  speedUnitLabel,
  type Units,
  type UserPreferences,
} from "../app/preferences";
import type { AppStore } from "../app/store";
import { cadenceGuidance, powerGuidance } from "../app/targets";
import {
  drawHudCadeScene,
  HUD_CADE_HEIGHT,
  HUD_CADE_WIDTH,
} from "../game/pixel-trail/hud-scene";
import { TRAILS, getTrail } from "../game/pixel-trail/trails";
import type { VisualState } from "../game/pixel-trail/types";
import {
  CHARACTER_NAME,
  inclinePercentAt,
  PEDAL_ANIM_FACTOR,
  VISUAL_PX_PER_M,
  WHEEL_SPIN_PER_MPS,
} from "../game/pixel-trail/world";

const clamp01 = (v: number): number => Math.max(0, Math.min(1, v));

// HUD — compact, always-on-top, read-only overlay. One column of content:
// workout hero (when active) + Cade live cam & metrics grid + idle status line.
export class HudScreen {
  readonly el: HTMLElement;

  private readonly workoutBlockEl: HTMLElement;
  private readonly progressEl: HTMLElement;
  private readonly statusDotEl: HTMLElement;
  private readonly elapsedEl: HTMLElement;
  private readonly ergStatusEl: HTMLElement;
  private readonly stepEl: HTMLElement;
  private readonly stepLabelEl: HTMLElement;
  private readonly pausedEl: HTMLElement;
  private readonly totalEl: HTMLElement;
  private readonly remainingEl: HTMLElement;
  private readonly targetEl: HTMLElement;
  private readonly cadenceEl: HTMLElement;
  private readonly livePowerEl: HTMLElement;
  private readonly liveCadenceEl: HTMLElement;
  private readonly powerCardEl: HTMLElement;
  private readonly cadenceCardEl: HTMLElement;
  private readonly powerGuideEl: HTMLElement;
  private readonly cadenceGuideEl: HTMLElement;
  private readonly nextEl: HTMLElement;

  private readonly valueEls: Record<number, HTMLElement>;
  private readonly cadeCanvas: HTMLCanvasElement;
  private readonly cadeCtx: CanvasRenderingContext2D;
  private readonly inclineValueEl: HTMLElement;
  private readonly inclineTileEl: HTMLElement;
  private readonly cadeEl: HTMLElement;
  private readonly speedUnitEl: HTMLElement;
  private readonly distUnitEl: HTMLElement;
  private readonly hudEndedEl: HTMLElement;
  private readonly endedKickerEl: HTMLElement;
  private readonly endedTitleEl: HTMLElement;
  private readonly endedMetaEl: HTMLElement;
  private prefs: UserPreferences = loadPreferences();
  private routeInclinePct: number | null = null;
  private routeTrailId: string | null = null;
  private routeRide: HudRideState | null = null;
  private latestCadence: number | null = null;
  private latestPower: number | null = null;
  private latestHeartRate: number | null = null;
  private latestSpeedMps = 0;
  private distanceBaseM: number | null = null;
  private hudDistanceM = 0;

  // Smoothed animation state for the Cade cam (same cadence/speed rules as the game).
  private readonly reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  private reducedMotion = this.reducedQuery.matches;
  private smoothPowerW = 0;
  private smoothCadenceRpm = 0;
  private smoothSpeedMps = 0;
  private pedalAngle = 0;
  private wheelAngle = 0;
  private animTimeS = 0;
  private lastFrame = 0;
  private rafId = 0;
  private lastAria = 0;
  private lastInclineUi = Number.NaN;

  constructor(private readonly store: AppStore) {
    this.el = document.createElement("div");
    this.el.className = "hud";
    this.el.id = "hud";
    this.el.innerHTML = `
      <div id="hud-workout" hidden>
        <div class="hw-head">
          <span id="hud-step" class="hw-step">Step 1/1</span>
          <span id="hud-step-label"></span>
          <span class="hw-spacer"></span>
          <span id="hud-paused" class="hw-paused" hidden>PAUSED</span>
          <span id="hud-total"></span>
          <span id="hud-remaining">0:00</span>
        </div>
        <div class="hw-targets">
          <div class="hw-target" id="hud-power-card">
            <div class="hw-target-label">Power</div>
            <div class="hw-target-value"><span id="hud-live-power">--</span><span class="hw-unit">W</span></div>
            <div class="hw-target-sub">Target <b id="hud-target">0</b> W</div>
            <div class="hw-guide" id="hud-power-guide"></div>
          </div>
          <div class="hw-target" id="hud-cadence-card">
            <div class="hw-target-label">Cadence</div>
            <div class="hw-target-value"><span id="hud-live-cadence">--</span><span class="hw-unit">rpm</span></div>
            <div class="hw-target-sub">Target <b id="hud-cadence">—</b> rpm</div>
            <div class="hw-guide" id="hud-cadence-guide"></div>
          </div>
        </div>
        <div id="hud-next"></div>
      </div>
      <div class="hud-main">
        <div class="hud-cade">
          <canvas id="hud-cade-canvas" width="${HUD_CADE_WIDTH}" height="${HUD_CADE_HEIGHT}"
            role="img" aria-label="${CHARACTER_NAME} live avatar"></canvas>
          <span class="hud-cade-tag">${CHARACTER_NAME.toUpperCase()} LIVE</span>
        </div>
        <div class="metrics">
          <div class="metric"><div class="label">Power</div><div><span class="value" id="v-power">--</span><span class="unit">W</span></div></div>
          <div class="metric"><div class="label">HR</div><div><span class="value" id="v-hr">--</span><span class="unit">bpm</span></div></div>
          <div class="metric"><div class="label">Cadence</div><div><span class="value" id="v-cad">--</span><span class="unit">rpm</span></div></div>
          <div class="metric"><div class="label">Speed</div><div><span class="value" id="v-spd">--</span><span class="unit" id="v-speed-unit">km/h</span></div></div>
          <div class="metric"><div class="label">Dist</div><div><span class="value" id="v-dist">--</span><span class="unit" id="v-dist-unit">km</span></div></div>
          <div class="metric incline" id="v-incline-tile"><div class="label">Incline</div><div><span class="value" id="v-incline">0.0</span><span class="unit">%</span></div></div>
        </div>
      </div>
      <div class="progress" id="hud-progress">
        <span id="status-dot"></span>
        <span id="elapsed">0:00</span>
        <span id="erg-status">connecting…</span>
      </div>
      <div class="hud-ended" id="hud-ended" hidden>
        <div class="hud-ended-kicker" id="hud-ended-kicker"></div>
        <div class="hud-ended-title" id="hud-ended-title"></div>
        <div class="hud-ended-meta" id="hud-ended-meta"></div>
      </div>
    `;

    const q = (sel: string): HTMLElement => this.el.querySelector(sel) as HTMLElement;
    this.workoutBlockEl = q("#hud-workout");
    this.progressEl = q("#hud-progress");
    this.statusDotEl = q("#status-dot");
    this.elapsedEl = q("#elapsed");
    this.ergStatusEl = q("#erg-status");
    this.stepEl = q("#hud-step");
    this.stepLabelEl = q("#hud-step-label");
    this.pausedEl = q("#hud-paused");
    this.totalEl = q("#hud-total");
    this.remainingEl = q("#hud-remaining");
    this.targetEl = q("#hud-target");
    this.cadenceEl = q("#hud-cadence");
    this.livePowerEl = q("#hud-live-power");
    this.liveCadenceEl = q("#hud-live-cadence");
    this.powerCardEl = q("#hud-power-card");
    this.cadenceCardEl = q("#hud-cadence-card");
    this.powerGuideEl = q("#hud-power-guide");
    this.cadenceGuideEl = q("#hud-cadence-guide");
    this.nextEl = q("#hud-next");

    this.valueEls = {
      [METRIC_POWER]: q("#v-power"),
      [METRIC_HEART_RATE]: q("#v-hr"),
      [METRIC_CADENCE]: q("#v-cad"),
      [METRIC_SPEED]: q("#v-spd"),
      [METRIC_DISTANCE]: q("#v-dist"),
    };
    this.cadeCanvas = q("#hud-cade-canvas") as HTMLCanvasElement;
    const cadeCtx = this.cadeCanvas.getContext("2d");
    if (!cadeCtx) throw new Error("2d canvas context unavailable");
    this.cadeCtx = cadeCtx;
    this.cadeCtx.imageSmoothingEnabled = false;
    this.inclineValueEl = q("#v-incline");
    this.inclineTileEl = q("#v-incline-tile");
    this.cadeEl = q(".hud-cade");
    this.speedUnitEl = q("#v-speed-unit");
    this.distUnitEl = q("#v-dist-unit");
    this.hudEndedEl = q("#hud-ended");
    this.endedKickerEl = q("#hud-ended-kicker");
    this.endedTitleEl = q("#hud-ended-title");
    this.endedMetaEl = q("#hud-ended-meta");
    this.applyPreferences(this.prefs);
    window.caferideHud?.onPreferences((json) => {
      const next = parsePreferencesJson(json);
      if (next) this.applyPreferences(next);
    });
    window.caferideHud?.onIncline((pct, trailId) => {
      this.routeInclinePct = pct;
      this.routeTrailId = trailId;
    });
    window.caferideHud?.onRideState((json) => {
      this.routeRide = parseHudRideState(json);
      this.render();
    });

    this.reducedQuery.addEventListener("change", (ev) => {
      this.reducedMotion = ev.matches;
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.stopFrame();
      else this.startFrame();
    });

    store.subscribe(() => this.render());
    store.onSamples((samples) => this.onSamples(samples));

    const resizeObserver = new ResizeObserver(() => this.syncHeight());
    resizeObserver.observe(this.el);
    this.render();
    this.startFrame();
  }

  private applyPreferences(prefs: UserPreferences): void {
    this.prefs = prefs;
    this.speedUnitEl.textContent = speedUnitLabel(prefs.units);
    this.distUnitEl.textContent = distanceUnitLabel(prefs.units);
    this.cadeEl.hidden = !prefs.hudCadeCam;
    // Refresh displayed speed/dist with the new units on the next samples;
    // clear stale numbers now so the old unit never sits beside the new label.
    const spd = this.valueEls[METRIC_SPEED];
    const dist = this.valueEls[METRIC_DISTANCE];
    if (spd) spd.textContent = "--";
    if (dist) dist.textContent = "--";
    if (!this.hudEndedEl.hidden) this.paint();
  }

  private startFrame(): void {
    if (this.rafId !== 0) return;
    this.lastFrame = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  private stopFrame(): void {
    if (this.rafId !== 0) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
  }

  private frame = (now: number): void => {
    const dt = Math.min(0.08, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    const state = this.store.state;
    const online = state.connected && state.sourceConnected;
    const ease = (rate: number): number => 1 - Math.exp(-rate * dt);

    if (online) {
      const power = Math.max(0, this.latestPower ?? 0);
      const cadence = Math.max(0, this.latestCadence ?? 0);
      const speed = Math.max(0, this.latestSpeedMps);
      this.smoothPowerW += (power - this.smoothPowerW) * ease(4.0);
      this.smoothCadenceRpm += (cadence - this.smoothCadenceRpm) * ease(10.0);
      this.smoothSpeedMps += (speed - this.smoothSpeedMps) * ease(4.6);
      this.animTimeS += dt;
      // Exact 1:1 cadence pedal sync (same rad/s clock as the main game:
      // cadence/60 revolutions per second × 2π radians per revolution).
      this.pedalAngle += dt * (this.smoothCadenceRpm / 60) * PEDAL_ANIM_FACTOR;
      this.wheelAngle += dt * this.smoothSpeedMps * WHEEL_SPIN_PER_MPS;
    } else {
      const relax = Math.min(1, dt * 4);
      this.smoothPowerW += (0 - this.smoothPowerW) * relax;
      this.smoothCadenceRpm += (0 - this.smoothCadenceRpm) * relax;
      this.smoothSpeedMps += (0 - this.smoothSpeedMps) * relax;
    }

    const inclinePct = this.routeInclinePct ?? inclinePercentAt(this.hudDistanceM);
    this.updateInclineUi(inclinePct);

    const visual: VisualState = {
      powerW: this.smoothPowerW,
      powerNorm: clamp01(this.smoothPowerW / 400),
      cadenceRpm: this.smoothCadenceRpm,
      cadenceNorm: clamp01(this.smoothCadenceRpm / 120),
      speedMps: this.smoothSpeedMps,
      speedNorm: clamp01(this.smoothSpeedMps / 15),
      heartRateBpm: this.latestHeartRate,
      heartRateNorm:
        this.latestHeartRate === null ? 0 : clamp01((this.latestHeartRate - 60) / 120),
      pedalAngle: this.pedalAngle,
      wheelAngle: this.wheelAngle,
      moving: online && (this.smoothSpeedMps > 0.12 || this.smoothCadenceRpm > 2),
      reducedMotion: this.reducedMotion,
    };
    if (!this.cadeEl.hidden) {
      const biome = (this.routeTrailId ? getTrail(this.routeTrailId)?.biome : null) ?? TRAILS[0].biome;
      drawHudCadeScene(
        this.cadeCtx,
        biome,
        visual,
        inclinePct,
        this.hudDistanceM * VISUAL_PX_PER_M,
        this.animTimeS,
      );
    }

    if (now - this.lastAria > 500) {
      this.lastAria = now;
      this.cadeCanvas.setAttribute(
        "aria-label",
        `${CHARACTER_NAME}: ${Math.round(this.smoothCadenceRpm)} rpm, ${formatSpeedValue(
          this.smoothSpeedMps,
          this.prefs.units,
          1,
        )} ${speedUnitLabel(this.prefs.units)}, incline ${
          inclinePct >= 0 ? "+" : ""
        }${inclinePct.toFixed(1)}%`,
      );
    }
    this.rafId = requestAnimationFrame(this.frame);
  };

  private updateInclineUi(pct: number): void {
    if (Math.abs(pct - this.lastInclineUi) < 0.05) return;
    this.lastInclineUi = pct;
    this.inclineValueEl.textContent = `${pct >= 0 ? "+" : "-"}${Math.abs(pct).toFixed(1)}`;
    this.inclineTileEl.classList.toggle("up", pct > 0.15);
    this.inclineTileEl.classList.toggle("down", pct < -0.15);
  }

  private onSamples(samples: { metric: number; value: number }[]): void {
    for (const s of samples) {
      const valueEl = this.valueEls[s.metric];
      if (valueEl) {
        valueEl.textContent = displayValue(s.metric, s.value, this.prefs.units).toFixed(1);
      }
      if (s.metric === METRIC_POWER) this.latestPower = s.value;
      else if (s.metric === METRIC_HEART_RATE) this.latestHeartRate = s.value;
      else if (s.metric === METRIC_CADENCE) this.latestCadence = s.value;
      else if (s.metric === METRIC_SPEED) this.latestSpeedMps = s.value;
      else if (s.metric === METRIC_DISTANCE) {
        if (this.distanceBaseM === null) this.distanceBaseM = s.value;
        else if (s.value < this.distanceBaseM) this.distanceBaseM = 0;
        this.hudDistanceM = Math.max(0, s.value - this.distanceBaseM);
      }
    }
    this.render();
  }

  private render(): void {
    this.paint();
    requestAnimationFrame(() => this.syncHeight());
  }

  private paint(): void {
    const state = this.store.state;
    const workoutState = state.workoutState;
    const status = workoutState?.status ?? WORKOUT_STATUS_IDLE;
    const active =
      workoutState !== null &&
      (status === WORKOUT_STATUS_RUNNING || status === WORKOUT_STATUS_PAUSED);
    const finishedWorkout = !active && workoutState !== null && status === WORKOUT_STATUS_FINISHED;
    const finishedRide = !active && !finishedWorkout && this.routeRide?.status === "finished";

    this.statusDotEl.classList.toggle("on", state.sourceConnected);
    this.workoutBlockEl.hidden = !active;
    this.progressEl.hidden = active || finishedWorkout || finishedRide;
    this.hudEndedEl.hidden = !(finishedWorkout || finishedRide);

    if (active && workoutState) {
      this.paintWorkout(workoutState);
      return;
    }

    if (finishedWorkout && workoutState) {
      const steps = workoutState.stepCount;
      this.endedKickerEl.textContent = "WORKOUT COMPLETE";
      this.endedTitleEl.textContent = workoutState.workoutName || "Workout";
      this.endedMetaEl.textContent = `TIME ${formatClock(
        workoutState.totalElapsedS,
      )}${steps > 0 ? ` · ${steps} STEP${steps === 1 ? "" : "S"}` : ""}`;
      return;
    }

    if (finishedRide && this.routeRide) {
      const r = this.routeRide;
      const units = this.prefs.units;
      this.endedKickerEl.textContent = "TRAIL COMPLETE";
      this.endedTitleEl.textContent = r.trailName || "Trail";
      const parts = [
        `${formatDistanceValue(r.distanceM, units, 1)} ${distanceUnitLabel(units).toUpperCase()}`,
        `+${formatElevationValue(r.climbM, units, 0)} ${elevationUnitLabel(units).toUpperCase()}`,
        formatClock(r.elapsedS),
      ];
      if (r.postcards > 0) parts.push(`${r.postcards} POSTCARD${r.postcards === 1 ? "" : "S"}`);
      this.endedMetaEl.textContent = parts.join(" · ");
      return;
    }

    // Idle: simple elapsed + free-ride/ERG status line.
    this.elapsedEl.textContent = formatClock(state.uptimeS);
    if (!state.sourceConnected) {
      this.ergStatusEl.textContent = "no trainer";
      this.ergStatusEl.classList.remove("on");
      return;
    }
    const trainerState = state.trainerState;
    if (!trainerState || trainerState.mode !== TRAINER_MODE_ERG) {
      const trailName = this.routeRide?.trailName;
      this.ergStatusEl.textContent = trailName ? `free ride · ${trailName}` : "free ride";
      this.ergStatusEl.classList.remove("on");
      return;
    }
    if (trainerState.controlState === TRAINER_CONTROL_ACQUIRED) {
      this.ergStatusEl.textContent = `ERG ${trainerState.targetW} W`;
    } else {
      this.ergStatusEl.textContent = "ERG …";
    }
    this.ergStatusEl.classList.add("on");
  }

  private paintWorkout(st: WorkoutState): void {
    const paused = st.status === WORKOUT_STATUS_PAUSED;
    const steps = this.store.state.workoutLibrary.find((w) => w.id === st.workoutId)?.steps ?? [];
    const peak = workoutPeakPower(steps);
    this.el.style.setProperty("--effort", effortColor(powerRatio(st.targetPowerW, peak)));

    this.stepEl.textContent = `Step ${st.stepIndex + 1}/${st.stepCount}`;
    this.stepLabelEl.textContent = st.stepLabel;
    this.pausedEl.hidden = !paused;
    this.totalEl.textContent = `Total ${formatClock(st.totalElapsedS)}`;
    this.remainingEl.textContent = formatClock(st.stepRemainingS);
    // Live power + guidance (small target underneath).
    this.livePowerEl.textContent =
      this.latestPower !== null ? String(Math.round(this.latestPower)) : "--";
    this.targetEl.textContent = String(st.targetPowerW);
    const power = powerGuidance(this.latestPower, st.targetPowerW);
    this.powerCardEl.classList.toggle("off", power.off);
    this.powerGuideEl.textContent = power.guide;
    this.powerGuideEl.classList.toggle("off", power.off);
    this.powerGuideEl.classList.toggle("on", power.active && !power.off);

    // Live cadence + guidance (no target cue when targetCadenceRpm is 0).
    this.liveCadenceEl.textContent =
      this.latestCadence !== null ? String(Math.round(this.latestCadence)) : "--";
    this.cadenceEl.textContent = st.targetCadenceRpm > 0 ? String(st.targetCadenceRpm) : "—";
    const cadenceTarget = st.targetCadenceRpm > 0 ? st.targetCadenceRpm : null;
    const cadence = cadenceGuidance(this.latestCadence, cadenceTarget);
    this.cadenceCardEl.classList.toggle("off", cadence.off);
    this.cadenceGuideEl.textContent = cadence.guide;
    this.cadenceGuideEl.classList.toggle("off", cadence.off);
    this.cadenceGuideEl.classList.toggle("on", cadence.active && !cadence.off);

    if (steps.length > 0) {
      this.renderNext(st, steps, peak);
    } else {
      this.nextEl.hidden = true;
      this.nextEl.innerHTML = "";
    }
  }

  private renderNext(
    st: WorkoutState,
    steps: Workout["steps"],
    peak: number,
  ): void {
    this.nextEl.innerHTML = "";
    const nextIndex = st.stepIndex + 1;
    if (nextIndex >= steps.length) {
      const fin = document.createElement("span");
      fin.className = "next-label";
      fin.textContent = "Final step";
      this.nextEl.append(fin);
      this.nextEl.hidden = false;
      return;
    }
    const next = steps[nextIndex];
    const dot = document.createElement("span");
    dot.className = "next-dot";
    dot.style.background = effortColor(powerRatio((next.startPowerW + next.endPowerW) / 2, peak));

    const pre = document.createElement("span");
    pre.textContent = `Next in ${formatClock(st.stepRemainingS)} · `;

    const label = document.createElement("span");
    label.className = "next-label";
    label.textContent = next.label || `Step ${nextIndex + 1}`;

    const cadence = next.targetCadenceRpm > 0 ? ` · ${next.targetCadenceRpm} rpm` : "";
    const tail = document.createElement("span");
    tail.textContent = ` · ${formatClock(next.durationS)} · ${formatPowerRange(
      next.startPowerW,
      next.endPowerW,
    )}${cadence}`;

    this.nextEl.append(dot, pre, label, tail);
    this.nextEl.hidden = false;
  }

  // Ask the Electron shell to shrink-wrap the HUD window to its content.
  private lastHeight = 0;

  private syncHeight(): void {
    const height = Math.ceil(this.el.getBoundingClientRect().height);
    if (height > 0 && height !== this.lastHeight) {
      this.lastHeight = height;
      window.caferideHud?.setHeight(height);
    }
  }
}

function displayValue(metric: number, value: number, units: Units): number {
  switch (metric) {
    case METRIC_SPEED:
      return displayedSpeed(value, units); // m/s -> km/h or mph
    case METRIC_DISTANCE:
      return displayedDistance(value, units); // m -> km or mi
    default:
      return value;
  }
}
