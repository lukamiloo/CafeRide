// Pure launch-choice, last-map persistence, workout-game world and target math.
// No DOM or canvas dependencies so the launch dialog, the in-game workout
// view, RideScreen routing and unit tests can all share the same rules.

// ---- Launch choice ----------------------------------------------------------

export type WorkoutRideMode = "standard" | "game";

export const WORKOUT_RIDE_MODES: readonly WorkoutRideMode[] = ["standard", "game"];
export const WORKOUT_RIDE_MODE_LABELS: Record<WorkoutRideMode, string> = {
  standard: "No-nonsense mode",
  game: "Game mode",
};

// New riders see the game-mode option first because map choice is the new
// experience; "standard" remains the classic full-screen workout panel.
export const DEFAULT_WORKOUT_RIDE_MODE: WorkoutRideMode = "game";

export interface WorkoutLaunchChoice {
  mode: WorkoutRideMode;
  // Present only for game mode: the map/trail the workout is ridden in.
  trailId?: string;
}

export interface TrailRef {
  readonly id: string;
}

export function isWorkoutRideMode(value: unknown): value is WorkoutRideMode {
  return value === "standard" || value === "game";
}

export function isKnownTrailId(
  trailId: unknown,
  trails: readonly TrailRef[],
): trailId is string {
  return (
    typeof trailId === "string" &&
    trailId.length > 0 &&
    trails.some((trail) => trail.id === trailId)
  );
}

// Pick a usable map for game mode: the requested id when it exists, else a
// caller-provided fallback (e.g. the last used map), else the first map.
export function resolveWorkoutTrailId(
  trailId: unknown,
  trails: readonly TrailRef[],
  fallbackId?: unknown,
): string | undefined {
  if (isKnownTrailId(trailId, trails)) return trailId;
  if (isKnownTrailId(fallbackId, trails)) return fallbackId;
  return trails.length > 0 ? trails[0].id : undefined;
}

// Build the validated choice handed to RideScreen once the rider confirms.
// Standard mode never carries a map; game mode always resolves to a known map
// or refuses when the catalog is empty.
export function createWorkoutLaunchChoice(
  mode: WorkoutRideMode,
  trailId: unknown,
  trails: readonly TrailRef[],
  fallbackTrailId?: unknown,
): WorkoutLaunchChoice | null {
  if (mode === "standard") return { mode: "standard" };
  if (mode !== "game" || trails.length === 0) return null;
  const resolved = resolveWorkoutTrailId(trailId, trails, fallbackTrailId);
  return resolved ? { mode: "game", trailId: resolved } : null;
}

// ---- Last-used map / mode persistence (localStorage-safe) --------------------

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const LAST_WORKOUT_TRAIL_KEY = "caferide.workoutGame.lastTrail.v1";
export const LAST_WORKOUT_MODE_KEY = "caferide.workoutGame.lastMode.v1";

function resolveStorage(storage: StorageLike | null | undefined): StorageLike | null {
  if (storage !== undefined) return storage;
  try {
    if (typeof window !== "undefined") return window.localStorage ?? null;
  } catch {
    // Access to localStorage can throw (privacy mode, sandboxed frames).
  }
  try {
    const candidate = (globalThis as { localStorage?: StorageLike }).localStorage;
    return candidate ?? null;
  } catch {
    return null;
  }
}

function readKey(key: string, storage?: StorageLike | null): string | null {
  const store = resolveStorage(storage);
  if (!store) return null;
  try {
    return store.getItem(key);
  } catch {
    return null;
  }
}

function writeKey(key: string, value: string, storage?: StorageLike | null): boolean {
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

// Last map chosen in game mode, or undefined when nothing valid was stored.
// The value is validated against the catalog by resolveWorkoutTrailId.
export function loadLastWorkoutTrailId(storage?: StorageLike | null): string | undefined {
  const raw = readKey(LAST_WORKOUT_TRAIL_KEY, storage);
  if (typeof raw !== "string") return undefined;
  const id = raw.trim();
  return id.length > 0 ? id : undefined;
}

export function saveLastWorkoutTrailId(
  trailId: string,
  storage?: StorageLike | null,
): boolean {
  const id = typeof trailId === "string" ? trailId.trim() : "";
  if (id.length === 0) return false;
  return writeKey(LAST_WORKOUT_TRAIL_KEY, id, storage);
}

export function loadLastWorkoutMode(
  storage?: StorageLike | null,
  fallback: WorkoutRideMode = DEFAULT_WORKOUT_RIDE_MODE,
): WorkoutRideMode {
  const raw = readKey(LAST_WORKOUT_MODE_KEY, storage);
  if (isWorkoutRideMode(raw)) return raw;
  return isWorkoutRideMode(fallback) ? fallback : DEFAULT_WORKOUT_RIDE_MODE;
}

export function saveLastWorkoutMode(
  mode: WorkoutRideMode,
  storage?: StorageLike | null,
): boolean {
  return isWorkoutRideMode(mode) ? writeKey(LAST_WORKOUT_MODE_KEY, mode, storage) : false;
}

export interface WorkoutLaunchPrefs {
  mode: WorkoutRideMode;
  trailId: string | undefined;
}

// Initial dialog state: remembered mode (or fallback) plus the remembered map
// when it still exists, otherwise the catalog's first map.
export function loadWorkoutLaunchPrefs(
  trails: readonly TrailRef[],
  storage?: StorageLike | null,
  fallbackMode: WorkoutRideMode = DEFAULT_WORKOUT_RIDE_MODE,
): WorkoutLaunchPrefs {
  const storedTrailId = loadLastWorkoutTrailId(storage);
  return {
    mode: trails.length === 0 ? "standard" : loadLastWorkoutMode(storage, fallbackMode),
    trailId: resolveWorkoutTrailId(storedTrailId, trails),
  };
}

export function rememberWorkoutLaunchChoice(
  choice: WorkoutLaunchChoice,
  storage?: StorageLike | null,
): void {
  if (!isWorkoutRideMode(choice.mode)) return;
  saveLastWorkoutMode(choice.mode, storage);
  if (choice.mode === "game" && typeof choice.trailId === "string") {
    saveLastWorkoutTrailId(choice.trailId, storage);
  }
}

// ---- RideScreen routing state ------------------------------------------------

// The choice made for a workout that is currently being launched/ridden.
export interface ActiveWorkoutLaunch extends WorkoutLaunchChoice {
  workoutId: string;
}

export function isGameWorkoutLaunch(
  launch: ActiveWorkoutLaunch | null | undefined,
  workoutId: string | undefined,
): launch is ActiveWorkoutLaunch & { mode: "game"; trailId: string } {
  return (
    launch !== null &&
    launch !== undefined &&
    launch.mode === "game" &&
    typeof launch.trailId === "string" &&
    launch.trailId.length > 0 &&
    workoutId !== undefined &&
    launch.workoutId === workoutId
  );
}

// ---- Workout-game world scroll / lap math ------------------------------------

export interface LapPosition {
  lap: number; // 1-based lap counter
  lapsCompleted: number;
  lapLengthM: number;
  lapDistanceM: number; // 0..lapLengthM within the current lap
  lapProgress: number; // 0..1 within the current lap
}

const clampNum = (value: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, value));

const clamp01 = (value: number): number => clampNum(value, 0, 1);

function finiteNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

// Where an accumulating workout-world distance sits on a looping map. At an
// exact map-length boundary the ride is at the start of the next lap (so the
// lap-local scroll wraps to 0 without skipping or pausing a frame).
export function lapPosition(totalDistanceM: number, lapLengthM: number): LapPosition {
  const total = Math.max(0, finiteNumber(totalDistanceM));
  const length = finiteNumber(lapLengthM);
  if (length <= 0) {
    return { lap: 1, lapsCompleted: 0, lapLengthM: 0, lapDistanceM: 0, lapProgress: 0 };
  }
  let lapsCompleted = Math.floor(total / length);
  let lapDistanceM = total - lapsCompleted * length;
  if (lapDistanceM >= length - 1e-9) {
    lapsCompleted += 1;
    lapDistanceM = 0;
  }
  lapDistanceM = Math.max(0, Math.min(length, lapDistanceM));
  const lap = lapsCompleted + 1;
  return {
    lap,
    lapsCompleted,
    lapLengthM: length,
    lapDistanceM,
    lapProgress: clamp01(lapDistanceM / length),
  };
}

// World distance accumulated while the workout/world is running (paused and
// offline frames must pass 0 speed/dt so the scene freezes).
export function advanceWorkoutWorldDistance(
  totalDistanceM: number,
  speedMps: number,
  dtS: number,
): number {
  const total = Math.max(0, finiteNumber(totalDistanceM));
  const speed = Math.max(0, finiteNumber(speedMps));
  const dt = Math.max(0, finiteNumber(dtS));
  return total + speed * dt;
}

// ---- Workout progress -------------------------------------------------------

export interface WorkoutProgressInput {
  stepDurationS: number;
  stepRemainingS: number;
  totalElapsedS: number;
  workoutRemainingS: number;
  totalDurationS?: number;
}

export interface WorkoutProgressState {
  stepElapsedFrac: number; // 0..1 elapsed within the current interval
  workoutElapsedFrac: number; // 0..1 elapsed across the whole workout
  stepRemainingS: number;
  workoutRemainingS: number;
  totalElapsedS: number;
  totalDurationS: number;
}

// Progress fractions for the game HUD: the step bar uses the interval clock,
// the profile/whole-workout bar uses the full workout clock. Clamped and
// NaN-safe so stale or odd server values never produce a broken bar.
export function workoutProgress(input: WorkoutProgressInput): WorkoutProgressState {
  const stepDurationS = Math.max(0, finiteNumber(input.stepDurationS));
  const stepRemainingS = clampNum(finiteNumber(input.stepRemainingS), 0, stepDurationS);
  const stepElapsedFrac =
    stepDurationS > 0 ? clamp01(1 - stepRemainingS / stepDurationS) : 0;
  const totalElapsedS = Math.max(0, finiteNumber(input.totalElapsedS));
  const workoutRemainingS = Math.max(0, finiteNumber(input.workoutRemainingS));
  const declaredTotal = finiteNumber(input.totalDurationS);
  const totalDurationS =
    declaredTotal > 0 ? declaredTotal : totalElapsedS + workoutRemainingS;
  const elapsedForBar = declaredTotal > 0 ? declaredTotal - workoutRemainingS : totalElapsedS;
  const workoutElapsedFrac =
    totalDurationS > 0 ? clamp01(elapsedForBar / totalDurationS) : 0;
  return {
    stepElapsedFrac,
    workoutElapsedFrac,
    stepRemainingS,
    workoutRemainingS,
    totalElapsedS,
    totalDurationS,
  };
}

export function totalWorkoutDurationS(
  steps: readonly { durationS?: number }[] | null | undefined,
): number {
  if (!steps) return 0;
  let total = 0;
  for (const step of steps) {
    const duration = finiteNumber(step.durationS);
    if (duration > 0) total += duration;
  }
  return total;
}

// ---- Target display (ERG watts / SIM grade, flat or ramp) --------------------

export type WorkoutTargetMode = "erg" | "sim";
export type WorkoutTargetModeLabel = "ERG" | "SIM";

// SIM targets are stored and interpolated in centi-percent units (0.01 %),
// matching WorkoutStep/WorkoutState and the protocol.
export type WorkoutTarget =
  | {
      mode: "erg";
      startPowerW: number;
      endPowerW: number;
      isRamp: boolean;
    }
  | {
      mode: "sim";
      startGradeCentiPct: number;
      endGradeCentiPct: number;
      isRamp: boolean;
    };

export interface WorkoutTargetDisplay {
  mode: WorkoutTargetMode;
  modeLabel: WorkoutTargetModeLabel;
  value: number; // current target in mode units (W or centi-% grade)
  currentText: string; // "165 W" / "+3.5%"
  rangeText: string; // "150 → 180 W" / "+2.0% → +5.0%"
  isRamp: boolean;
  ariaLabel: string;
}

export const MIN_GRADE_CENTI_PCT = -2000;
export const MAX_GRADE_CENTI_PCT = 2000;

export function ergTarget(startPowerW: number, endPowerW?: number): WorkoutTarget {
  const start = Math.max(0, Math.round(finiteNumber(startPowerW)));
  const end = Math.max(0, Math.round(finiteNumber(endPowerW, start)));
  return { mode: "erg", startPowerW: start, endPowerW: end, isRamp: start !== end };
}

export function simTarget(
  startGradeCentiPct: number,
  endGradeCentiPct?: number,
): WorkoutTarget {
  const start = clampNum(
    Math.round(finiteNumber(startGradeCentiPct)),
    MIN_GRADE_CENTI_PCT,
    MAX_GRADE_CENTI_PCT,
  );
  const end = clampNum(
    Math.round(finiteNumber(endGradeCentiPct, start)),
    MIN_GRADE_CENTI_PCT,
    MAX_GRADE_CENTI_PCT,
  );
  return {
    mode: "sim",
    startGradeCentiPct: start,
    endGradeCentiPct: end,
    isRamp: start !== end,
  };
}

// Workout steps carry an optional `mode` (0 = ERG watts, 1 = SIM grade) and,
// for SIM steps, a start/end grade ramp in centi-percent units. Older pure-ERG
// steps omit `mode` and grade fields, so everything defaults to ERG and this
// structural shape stays compatible with both protocol versions.
export const STEP_MODE_ERG = 0;
export const STEP_MODE_SIM = 1;

export interface WorkoutStepTargetSource {
  mode?: number;
  startPowerW?: number;
  endPowerW?: number;
  startGradeCentiPct?: number;
  endGradeCentiPct?: number;
}

export function isSimWorkoutStep(step: { mode?: number }): boolean {
  return step.mode === STEP_MODE_SIM;
}

export function workoutStepTarget(step: WorkoutStepTargetSource): WorkoutTarget {
  if (isSimWorkoutStep(step)) {
    const start = finiteNumber(step.startGradeCentiPct);
    const end = finiteNumber(step.endGradeCentiPct, start);
    return simTarget(start, end);
  }
  return ergTarget(finiteNumber(step.startPowerW), finiteNumber(step.endPowerW));
}

// Live runner state for the current target. Older pure-ERG servers omit
// targetMode/targetGradeCentiPct, so both are optional and only trusted when
// they agree with the step's mode.
export interface LiveWorkoutTargetFields {
  targetMode?: number;
  targetPowerW?: number;
  targetGradeCentiPct?: number;
}

export function interpolateWorkoutTarget(target: WorkoutTarget, progress: number): number {
  const frac = clamp01(finiteNumber(progress));
  if (target.mode === "erg") {
    return Math.max(
      0,
      Math.round(
        target.startPowerW + (target.endPowerW - target.startPowerW) * frac,
      ),
    );
  }
  return clampNum(
    Math.round(
      target.startGradeCentiPct +
        (target.endGradeCentiPct - target.startGradeCentiPct) * frac,
    ),
    MIN_GRADE_CENTI_PCT,
    MAX_GRADE_CENTI_PCT,
  );
}

// Grade percentages from centi-percent units with just enough precision:
// 350 -> "+3.5%", 425 -> "+4.25%", -250 -> "-2.5%", 0 -> "0.0%".
export function formatGradeCentiPct(centiPct: number): string {
  const rounded = Math.round(finiteNumber(centiPct));
  const abs = Math.abs(rounded);
  const whole = Math.floor(abs / 100);
  const frac2 = abs % 100;
  const frac =
    frac2 === 0
      ? "0"
      : frac2 % 10 === 0
        ? String(frac2 / 10)
        : String(frac2).padStart(2, "0");
  const sign = rounded > 0 ? "+" : rounded < 0 ? "-" : "";
  return `${sign}${whole}.${frac}%`;
}

export function formatWorkoutTargetValue(mode: WorkoutTargetMode, value: number): string {
  if (mode === "sim") return formatGradeCentiPct(finiteNumber(value));
  return `${Math.max(0, Math.round(finiteNumber(value)))} W`;
}

export function formatWorkoutTargetRange(target: WorkoutTarget): string {
  if (target.mode === "sim") {
    if (target.startGradeCentiPct === target.endGradeCentiPct) {
      return formatGradeCentiPct(target.startGradeCentiPct);
    }
    return `${formatGradeCentiPct(target.startGradeCentiPct)} → ${formatGradeCentiPct(
      target.endGradeCentiPct,
    )}`;
  }
  if (target.startPowerW === target.endPowerW) return `${target.startPowerW} W`;
  return `${target.startPowerW} → ${target.endPowerW} W`;
}

export function describeWorkoutTarget(
  target: WorkoutTarget,
  currentValue?: number,
): WorkoutTargetDisplay {
  const value =
    currentValue === undefined
      ? target.mode === "erg"
        ? target.startPowerW
        : target.startGradeCentiPct
      : currentValue;
  const currentText = formatWorkoutTargetValue(target.mode, value);
  const rangeText = formatWorkoutTargetRange(target);
  const modeLabel: WorkoutTargetModeLabel = target.mode === "sim" ? "SIM" : "ERG";
  let ariaLabel: string;
  if (target.mode === "sim") {
    ariaLabel = target.isRamp
      ? `SIM grade ramp ${rangeText}, now ${currentText}`
      : `SIM grade target ${currentText}`;
  } else {
    ariaLabel = target.isRamp
      ? `ERG ramp ${rangeText}, now ${currentText}`
      : `ERG target ${currentText}`;
  }
  return {
    mode: target.mode,
    modeLabel,
    value,
    currentText,
    rangeText,
    isRamp: target.isRamp,
    ariaLabel,
  };
}

// Full target description for one step at a given step progress, preferring
// the live interpolated value the backend runner is actually driving.
export function describeWorkoutStepTarget(
  step: WorkoutStepTargetSource | null | undefined,
  progress = 0,
  live?: LiveWorkoutTargetFields,
): WorkoutTargetDisplay {
  let target: WorkoutTarget;
  if (step) {
    target = workoutStepTarget(step);
  } else if (live?.targetMode === STEP_MODE_SIM) {
    target = simTarget(
      finiteNumber(live.targetGradeCentiPct),
      finiteNumber(live.targetGradeCentiPct),
    );
  } else {
    target = ergTarget(
      finiteNumber(live?.targetPowerW),
      finiteNumber(live?.targetPowerW),
    );
  }

  let value = interpolateWorkoutTarget(target, progress);
  if (target.mode === "erg") {
    const livePower = finiteNumber(live?.targetPowerW);
    if (live && live.targetMode !== STEP_MODE_SIM && livePower > 0) {
      value = livePower;
    }
  } else if (
    live &&
    live.targetMode === STEP_MODE_SIM &&
    typeof live.targetGradeCentiPct === "number" &&
    Number.isFinite(live.targetGradeCentiPct)
  ) {
    value = live.targetGradeCentiPct;
  }
  return describeWorkoutTarget(target, value);
}
