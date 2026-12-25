// Pure selection/formatting logic for the pop-out HUD's Gradient map panel.
// Decides whether the panel shows an active workout's mixed ERG/SIM interval
// profile, a Free Ride trail's elevation profile, or stays hidden, and builds
// the small header text + screen-reader summary. No DOM/canvas/Electron imports
// so the rules stay unit-tested.
import {
  WORKOUT_STATUS_FINISHED,
  WORKOUT_STATUS_PAUSED,
  WORKOUT_STATUS_RUNNING,
  isSimStep,
  type Workout,
  type WorkoutState,
  type WorkoutStep,
} from "@caferide/core";
import type { Trail } from "../game/pixel-trail/types";
import { formatClock } from "./format";
import type { HudRideState } from "./hud-state";
import {
  distanceUnitLabel,
  elevationUnitLabel,
  formatDistanceValue,
  formatElevationValue,
  type Units,
} from "./preferences";

export interface HudGradientProgress {
  stepIndex: number;
  // 0..1 elapsed within the current step.
  progress: number;
}

export interface HudGradientWorkoutMap {
  mode: "workout";
  workoutId: string;
  steps: Workout["steps"];
  progress: HudGradientProgress;
  // Quantized overall progress (0..1) for aria + cache keys.
  overallProgress: number;
  title: string;
  meta: string;
  ariaLabel: string;
  totalDurationS: number;
  workoutKind: "erg" | "sim" | "mixed" | "empty";
}

export interface HudGradientRouteMap {
  mode: "route";
  trailId: string;
  trail: Trail;
  distanceM: number;
  progress: number;
  title: string;
  meta: string;
  ariaLabel: string;
}

export interface HudGradientNone {
  mode: "none";
}

export type HudGradientMapView =
  | HudGradientNone
  | HudGradientWorkoutMap
  | HudGradientRouteMap;

export interface ResolveHudGradientMapInput {
  workoutState: WorkoutState | null;
  workoutLibrary: readonly Workout[];
  ride: HudRideState | null;
  trailId: string | null;
  units: Units;
  resolveTrail: (trailId: string) => Trail | undefined;
}

export const HUD_GRADIENT_NONE: HudGradientNone = { mode: "none" };

const clamp = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

export function workoutGradientKind(steps: readonly WorkoutStep[]): "erg" | "sim" | "mixed" | "empty" {
  let hasErg = false;
  let hasSim = false;
  for (const step of steps) {
    if (isSimStep(step)) hasSim = true;
    else hasErg = true;
    if (hasErg && hasSim) return "mixed";
  }
  if (hasErg) return "erg";
  if (hasSim) return "sim";
  return "empty";
}

function workoutKindLabel(kind: "erg" | "sim" | "mixed" | "empty"): string {
  if (kind === "mixed") return "mixed ERG power and SIM grade intervals";
  if (kind === "sim") return "SIM grade intervals";
  if (kind === "erg") return "ERG power intervals";
  return "interval profile";
}

function resolveWorkoutMap(
  input: ResolveHudGradientMapInput,
  workoutState: WorkoutState,
): HudGradientWorkoutMap | HudGradientNone {
  const workout = input.workoutLibrary.find((w) => w.id === workoutState.workoutId);
  const steps = workout?.steps ?? [];
  if (steps.length === 0) return HUD_GRADIENT_NONE;

  const stepIndex = clamp(Math.trunc(workoutState.stepIndex), 0, steps.length - 1);
  const current = steps[stepIndex];
  const stepDurationS = Math.max(0, workoutState.stepDurationS);
  const stepRemainingS = Math.max(0, workoutState.stepRemainingS);
  const progress =
    stepDurationS > 0 ? clamp(1 - stepRemainingS / stepDurationS, 0, 1) : 0;

  let totalDurationS = 0;
  let beforeS = 0;
  for (let i = 0; i < steps.length; i++) {
    const dur = Math.max(0, steps[i].durationS);
    if (i < stepIndex) beforeS += dur;
    totalDurationS += dur;
  }
  const elapsedS =
    steps.length === 1 && totalDurationS <= 0
      ? 0
      : beforeS + Math.max(0, current.durationS) * progress;
  const overallProgress =
    totalDurationS > 0 ? clamp(elapsedS / totalDurationS, 0, 1) : 0;
  const pct = Math.round(overallProgress * 100);
  const title = workoutState.workoutName || workout?.name || "Workout";
  const kind = workoutGradientKind(steps);
  const meta = `Step ${stepIndex + 1}/${steps.length} · ${pct}% · ${formatClock(
    stepRemainingS,
  )} left`;
  const ariaLabel = `Workout gradient map: ${title}, step ${
    stepIndex + 1
  } of ${steps.length}, ${pct} percent complete, ${workoutKindLabel(kind)}`;

  return {
    mode: "workout",
    workoutId: workoutState.workoutId,
    steps,
    progress: { stepIndex, progress },
    overallProgress,
    title,
    meta,
    ariaLabel,
    totalDurationS,
    workoutKind: kind,
  };
}

function resolveRouteMap(
  input: ResolveHudGradientMapInput,
  ride: HudRideState,
): HudGradientRouteMap | HudGradientNone {
  if (!input.trailId) return HUD_GRADIENT_NONE;
  const trail = input.resolveTrail(input.trailId);
  if (!trail || trail.distanceM <= 0) return HUD_GRADIENT_NONE;

  const distanceM = clamp(ride.distanceM, 0, trail.distanceM);
  const progress = clamp(distanceM / trail.distanceM, 0, 1);
  const pct = Math.round(progress * 100);
  const units = input.units;
  const climbM = trail.elevationGainM;
  const climbText = `+${formatElevationValue(climbM, units, 0)} ${elevationUnitLabel(
    units,
  )}`;
  const distText = formatDistanceValue(distanceM, units, 1);
  const totalText = formatDistanceValue(trail.distanceM, units, 1);
  const unitText = distanceUnitLabel(units);
  const meta = `${climbText} · ${distText}/${totalText} ${unitText} · ${pct}%`;
  const ariaLabel = `${trail.name} elevation gradient map: ${pct} percent complete, ${distText} of ${totalText} ${unitText}, ${formatElevationValue(
    climbM,
    units,
    0,
  )} ${elevationUnitLabel(units)} route climb`;

  return {
    mode: "route",
    trailId: trail.id,
    trail,
    distanceM,
    progress,
    title: trail.name,
    meta,
    ariaLabel,
  };
}

// Active workouts always win (a game-mode workout's interval map is its
// gradient map even while riding a chosen surrounding map). Finished workouts
// and finished/idle/unresolved rides hide the panel rather than show an empty or
// stale chart.
export function resolveHudGradientMap(
  input: ResolveHudGradientMapInput,
): HudGradientMapView {
  const status = input.workoutState?.status;
  if (status === WORKOUT_STATUS_RUNNING || status === WORKOUT_STATUS_PAUSED) {
    return resolveWorkoutMap(input, input.workoutState as WorkoutState);
  }
  if (status === WORKOUT_STATUS_FINISHED) return HUD_GRADIENT_NONE;
  if (!input.ride || input.ride.status !== "riding") return HUD_GRADIENT_NONE;
  return resolveRouteMap(input, input.ride);
}
