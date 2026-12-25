// Pure route model for a Free Ride trail. Owns the active trail, distance
// progress, elapsed ride time and finish state, and derives WorldInfo for the
// HUD/renderer. No DOM or canvas dependencies.
import { TRAILS } from "./trails";
import type { Trail, WorldInfo } from "./types";
import { worldInfo as computeWorldInfo } from "./world";

export class RideSession {
  private currentTrail: Trail;
  private progressM = 0;
  private rideTimeS = 0;
  private completed = false;

  constructor(initialTrail: Trail = TRAILS[0]) {
    this.currentTrail = initialTrail;
  }

  get trail(): Trail {
    return this.currentTrail;
  }

  get distanceM(): number {
    return this.progressM;
  }

  get elapsedS(): number {
    return this.rideTimeS;
  }

  get finished(): boolean {
    return this.completed;
  }

  get info(): WorldInfo {
    return computeWorldInfo(this.currentTrail, this.progressM);
  }

  // Start a fresh ride on the given trail (or replay the current one).
  start(trail: Trail = this.currentTrail): void {
    this.currentTrail = trail;
    this.reset();
  }

  // Reset progress/time/finish state while keeping the selected trail.
  reset(): void {
    this.progressM = 0;
    this.rideTimeS = 0;
    this.completed = false;
  }

  // Advance the ride by modelled speed. Callers only invoke this while online,
  // so elapsed ride time pauses when the session is offline. Progress is
  // clamped to the route bounds and the derived route info is returned.
  advance(dt: number, speedMps: number): WorldInfo {
    if (this.completed) return this.info;
    this.rideTimeS += dt;
    this.progressM = Math.min(
      this.currentTrail.distanceM,
      Math.max(0, this.progressM + Math.max(0, speedMps) * dt),
    );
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
}
