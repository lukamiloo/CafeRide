// Relative power-profile graph used by the workout library strip and the
// active workout panel. X is time (proportional to step duration), Y is power
// scaled to the workout's peak so blocks are comparable at a glance. Steps are
// coloured by relative effort: blue → teal → amber → coral.
import { effortColor, powerRatio } from "@caferide/core";
import type { WorkoutStep } from "@caferide/core";

export interface ProfileProgress {
  stepIndex: number;
  progress: number; // 0..1 elapsed within the current step
}

export function drawPowerProfile(
  canvas: HTMLCanvasElement,
  steps: WorkoutStep[],
  progress?: ProfileProgress,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  if (steps.length === 0) return;

  let total = 0;
  let maxPower = 1;
  for (const s of steps) {
    total += Math.max(0, s.durationS);
    maxPower = Math.max(maxPower, s.startPowerW, s.endPowerW);
  }
  if (total <= 0) return;

  const padTop = progress ? 12 : 4;
  const padBottom = 4;
  const baseline = h - padBottom;
  const usable = Math.max(1, baseline - padTop);
  const yFor = (p: number): number => {
    const v = Math.max(0, Math.min(p, maxPower));
    return baseline - (v / maxPower) * usable;
  };
  const xFor = (t: number): number => (t / total) * w;

  // Subtle baseline.
  ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
  ctx.fillRect(0, baseline, w, 1);

  let elapsed = 0;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const dur = Math.max(0, s.durationS);
    const x0 = xFor(elapsed);
    const x1 = xFor(elapsed + dur);
    elapsed += dur;

    const startColor = effortColor(powerRatio(s.startPowerW, maxPower));
    const endColor = effortColor(powerRatio(s.endPowerW, maxPower));

    let alpha = 0.85;
    if (progress) {
      if (i < progress.stepIndex) alpha = 0.22;
      else if (i === progress.stepIndex) alpha = 1;
      else if (i === progress.stepIndex + 1) alpha = 0.68;
      else alpha = 0.38;
    }

    // Tiny minimum height so 0 W rests still read as a low bar.
    const y0 = Math.min(yFor(s.startPowerW), baseline - 2);
    const y1 = Math.min(yFor(s.endPowerW), baseline - 2);
    ctx.beginPath();
    ctx.moveTo(x0, baseline);
    ctx.lineTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.lineTo(x1, baseline);
    ctx.closePath();

    if (startColor === endColor) {
      ctx.fillStyle = startColor;
    } else {
      const grad = ctx.createLinearGradient(x0, 0, x1, 0);
      grad.addColorStop(0, startColor);
      grad.addColorStop(1, endColor);
      ctx.fillStyle = grad;
    }
    ctx.globalAlpha = alpha;
    ctx.fill();
    ctx.globalAlpha = 1;

    if (progress && i > 0) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, padTop - 4);
      ctx.lineTo(x0, baseline);
      ctx.stroke();
    }
  }

  if (progress) {
    const idx = Math.max(0, Math.min(progress.stepIndex, steps.length - 1));
    let before = 0;
    for (let i = 0; i < idx; i++) before += Math.max(0, steps[i].durationS);
    const curDur = Math.max(0, steps[idx].durationS);
    const frac = Math.max(0, Math.min(1, progress.progress));
    const xp = xFor(before + curDur * frac);
    ctx.strokeStyle = "#e8ecf4";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(xp, padTop - 6);
    ctx.lineTo(xp, baseline);
    ctx.stroke();
    ctx.fillStyle = "#e8ecf4";
    ctx.beginPath();
    ctx.arc(xp, padTop - 7, 3, 0, Math.PI * 2);
    ctx.fill();
  }
}
