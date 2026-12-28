// Effort and heart-rate zone helpers for the live Power × Heart Rate graph.
// Power zones are fractions of the rider's FTP preference (Bike Locker → Rider)
// and colour the filled power volumes (five-colour effort ramp, explained by
// the zone chips under the graph). Heart rate is deliberately a different
// colour family and shape — one bold continuous magenta line — so the two
// series never read alike where they overlap, including for common colour-vision
// differences. Heart-rate zones use fixed bpm bands because preferences carry
// no age or max-HR value.

export type EffortZoneId = "recovery" | "endurance" | "tempo" | "threshold" | "vo2";

export interface EffortZone {
  index: number;
  id: EffortZoneId;
  label: string;
  /** Crisp stroke / legend colour. */
  color: string;
  /** Translucent volume fill for the power curve. */
  powerFill: string;
}

/** Heart-rate series line + legend colour (kept in sync with --wp-hr-line). */
export const HR_LINE_COLOR = "#e879f9";

export const DEFAULT_FTP_W = 200;

// Inclusive upper bounds for zones 0..3 as a fraction of FTP (zone 4 is above).
export const POWER_ZONE_FTP_UPPER = [0.55, 0.75, 0.9, 1.05] as const;
// Inclusive upper bounds for zones 0..3 in bpm (zone 4 is above).
export const HR_ZONE_BPM_UPPER = [115, 135, 153, 170] as const;

export const EFFORT_ZONES: readonly EffortZone[] = [
  {
    index: 0,
    id: "recovery",
    label: "Recovery",
    color: "#60a5fa",
    powerFill: "rgba(96, 165, 250, 0.26)",
  },
  {
    index: 1,
    id: "endurance",
    label: "Endurance",
    color: "#4fd1c5",
    powerFill: "rgba(79, 209, 197, 0.26)",
  },
  {
    index: 2,
    id: "tempo",
    label: "Tempo",
    color: "#f6c85f",
    powerFill: "rgba(246, 200, 95, 0.28)",
  },
  {
    index: 3,
    id: "threshold",
    label: "Threshold",
    color: "#fb923c",
    powerFill: "rgba(251, 146, 60, 0.3)",
  },
  {
    index: 4,
    id: "vo2",
    label: "VO2+",
    color: "#fb7185",
    powerFill: "rgba(251, 113, 133, 0.32)",
  },
];

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

// Resolve the FTP reference used for power zones, falling back to a sensible
// default when a preference is missing or invalid.
export function ftpReference(ftpW: number | null | undefined): number {
  return typeof ftpW === "number" && Number.isFinite(ftpW) && ftpW > 0
    ? ftpW
    : DEFAULT_FTP_W;
}

export function clampZoneIndex(index: number): number {
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(EFFORT_ZONES.length - 1, Math.round(index)));
}

export function zoneFor(index: number): EffortZone {
  return EFFORT_ZONES[clampZoneIndex(index)];
}

export function zoneColor(index: number): string {
  return zoneFor(index).color;
}

export function zoneLabel(index: number): string {
  return zoneFor(index).label;
}

// Power zone from watts relative to FTP:
//   <=55% recovery, <=75% endurance, <=90% tempo, <=105% threshold, above VO2+.
export function powerZoneIndex(powerW: number, ftpW: number | null | undefined): number {
  if (!Number.isFinite(powerW) || powerW <= 0) return 0;
  const ratio = powerW / ftpReference(ftpW);
  for (let i = 0; i < POWER_ZONE_FTP_UPPER.length; i++) {
    if (ratio <= POWER_ZONE_FTP_UPPER[i] + 1e-9) return i;
  }
  return EFFORT_ZONES.length - 1;
}

// Heart-rate zone from bpm:
//   <=115 recovery, <=135 endurance, <=153 tempo, <=170 threshold, above VO2+.
export function hrZoneIndex(bpm: number): number {
  if (!Number.isFinite(bpm) || bpm <= 0) return 0;
  for (let i = 0; i < HR_ZONE_BPM_UPPER.length; i++) {
    if (bpm <= HR_ZONE_BPM_UPPER[i] + 1e-9) return i;
  }
  return EFFORT_ZONES.length - 1;
}

// Power as a whole-number percent of FTP (for labels/tooltips), clamped 0..1
// for the common "fraction of FTP" display helper below.
export function powerFtpPercent(powerW: number, ftpW: number | null | undefined): number {
  if (!Number.isFinite(powerW) || powerW <= 0) return 0;
  return Math.round((powerW / ftpReference(ftpW)) * 100);
}

export function powerFtpFraction(powerW: number, ftpW: number | null | undefined): number {
  if (!Number.isFinite(powerW) || powerW <= 0) return 0;
  return clamp01(powerW / ftpReference(ftpW));
}
