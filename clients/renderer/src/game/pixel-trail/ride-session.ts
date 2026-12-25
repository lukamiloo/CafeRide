// Pure route model for a Free Ride trail. Owns the active trail, distance
// progress, elapsed ride time and finish state, and derives WorldInfo for the
// HUD/renderer. No DOM or canvas dependencies.
import { TRAILS } from "./trails";
import type { Trail, WorldInfo } from "./types";
import { loopedWorldInfo } from "./world";

export class RideSession {
  private currentTrail: Trail;
  // Position within the current lap (0..trail.distanceM). Rendering, gates and
  // elevation UI use this so each lap replays the same map from the start.
  private progressM = 0;
  private rideTimeS = 0;
  private completed = false;
  private completedLaps = 0;
  private loopEnabled = false;

  constructor(initialTrail: Trail = TRAILS[0]) {
    this.currentTrail = initialTrail;
  }

  get trail(): Trail {
    return this.currentTrail;
  }

  // Current lap progress in metres (0..trail.distanceM).
  get distanceM(): number {
    return this.progressM;
  }

  // Cumulative distance across all completed laps + current progress.
  get totalDistanceM(): number {
    return this.completedLaps * this.currentTrail.distanceM + this.progressM;
  }

  // 1-based lap counter (lap 2 starts after the first loop wraps).
  get lap(): number {
    return this.completedLaps + 1;
  }

  get loop(): boolean {
    return this.loopEnabled;
  }

  get elapsedS(): number {
    return this.rideTimeS;
  }

  get finished(): boolean {
    return this.completed;
  }

  // Cumulative rewards/postcards with lap-local elevation, grade and sections.
  get info(): WorldInfo {
    return loopedWorldInfo(
      this.currentTrail,
      this.progressM,
      this.totalDistanceM,
    );
  }

  // Start a fresh ride on the given trail (or replay the current one).
  start(trail: Trail = this.currentTrail): void {
    this.currentTrail = trail;
    this.reset();
  }

  // Reset progress/time/finish/loop state while keeping the selected trail.
  reset(): void {
    this.progressM = 0;
    this.rideTimeS = 0;
    this.completed = false;
    this.completedLaps = 0;
    this.loopEnabled = false;
  }

  // Toggle endless laps during a ride. Turning it on before the finish wraps
  // at the finish line instead of showing the completion summary.
  setLoopEnabled(enabled: boolean): void {
    if (this.completed) return;
    this.loopEnabled = enabled;
  }

  // Advance the ride by modelled speed. Callers only invoke this while online,
  // so elapsed ride time pauses when the session is offline. In loop mode,
  // distance wraps into the next lap (carrying any leftover distance); in
  // normal mode it clamps to the route end.
  advance(dt: number, speedMps: number): WorldInfo {
    if (this.completed) return this.info;
    this.rideTimeS += dt;
    const step = Math.max(0, speedMps) * dt;
    const distance = this.currentTrail.distanceM;
    if (this.loopEnabled && distance > 0) {
      let next = Math.max(0, this.progressM) + step;
      while (next >= distance) {
        next -= distance;
        this.completedLaps += 1;
      }
      this.progressM = next;
    } else {
      this.progressM = Math.min(distance, Math.max(0, this.progressM + step));
    }
    return this.info;
  }

  // Finish trigger: distance is within half a millimetre of the route end.
  get reachedFinish(): boolean {
    return this.progressM >= this.currentTrail.distanceM - 0.0005;
  }

  // Clamp to the exact finish and mark the session completed.
  complete(): WorldInfo {
    this.progressM = this.currentTrail.distanceM;
    this.completed = true;
    return this.info;
  }

  // From the completion overlay, keep the ride going as an endless loop:
  // count the finished lap, wrap to the start and re-enable loop mode.
  continueLoopingFromFinish(): boolean {
    if (!this.completed) return false;
    this.completedLaps += 1;
    this.progressM = 0;
    this.completed = false;
    this.loopEnabled = true;
    return true;
  }
}
