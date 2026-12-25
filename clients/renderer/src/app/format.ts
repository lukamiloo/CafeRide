// Shared display formatters.
import { isSimStep } from "@caferide/core";

export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const ss = String(sec).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export function formatPowerRange(startW: number, endW: number): string {
  return startW === endW ? `${startW} W` : `${startW} → ${endW} W`;
}

// Format a signed grade in centi-percent units with just enough precision:
// 350 -> "+3.5%", 425 -> "+4.25%", -250 -> "-2.5%", 0 -> "0.0%".
export function formatGradePct(centiPct: number): string {
  const rounded = Math.round(Number.isFinite(centiPct) ? centiPct : 0);
  const abs = Math.abs(rounded);
  const whole = Math.floor(abs / 100);
  const frac2 = abs % 100;
  const frac =
    frac2 === 0 ? "0" : frac2 % 10 === 0 ? String(frac2 / 10) : String(frac2).padStart(2, "0");
  const sign = rounded > 0 ? "+" : rounded < 0 ? "-" : "";
  return `${sign}${whole}.${frac}%`;
}

export function formatGradeRange(startCentiPct: number, endCentiPct: number): string {
  return startCentiPct === endCentiPct
    ? formatGradePct(startCentiPct)
    : `${formatGradePct(startCentiPct)} → ${formatGradePct(endCentiPct)}`;
}

export interface StepTargetLike {
  mode?: number;
  startPowerW: number;
  endPowerW: number;
  startGradeCentiPct?: number;
  endGradeCentiPct?: number;
}

export function formatStepTarget(step: StepTargetLike): string {
  if (isSimStep(step)) {
    return formatGradeRange(step.startGradeCentiPct ?? 0, step.endGradeCentiPct ?? 0);
  }
  return formatPowerRange(step.startPowerW, step.endPowerW);
}

// Mode-aware summary for next-step cards: "SIM +3.5% → +6.0%" or "180 W".
export function formatStepTargetWithMode(step: StepTargetLike): string {
  const target = formatStepTarget(step);
  return isSimStep(step) ? `SIM ${target}` : target;
}
