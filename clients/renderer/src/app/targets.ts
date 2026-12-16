// Live-vs-target guidance. "Off by more than 5" turns the live readout red and
// tells the rider what to do about it.
export const TARGET_TOLERANCE = 5;

export interface TargetGuidance {
  active: boolean; // live value and a target are both available
  off: boolean; // |live - target| > TARGET_TOLERANCE
  guide: string; // "On target" / corrective prompt, or "" when unavailable
}

function evaluate(
  live: number | null,
  target: number | null,
  lowGuide: string,
  highGuide: string,
): TargetGuidance {
  if (live === null || target === null) {
    return { active: false, off: false, guide: "" };
  }
  if (live < target - TARGET_TOLERANCE) {
    return { active: true, off: true, guide: lowGuide };
  }
  if (live > target + TARGET_TOLERANCE) {
    return { active: true, off: true, guide: highGuide };
  }
  return { active: true, off: false, guide: "On target" };
}

export function powerGuidance(live: number | null, target: number | null): TargetGuidance {
  return evaluate(live, target, "More power", "Less power");
}

// Pass target = null when the step has no cadence cue (target 0).
export function cadenceGuidance(live: number | null, target: number | null): TargetGuidance {
  return evaluate(live, target, "Pedal faster", "Pedal slower");
}
