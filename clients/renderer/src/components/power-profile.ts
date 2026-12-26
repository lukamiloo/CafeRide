// Relative power-profile graph used by the workout library strip and the
// active workout panel. X is time (proportional to step duration), Y is power
// scaled to the workout's peak so blocks are comparable at a glance. Steps are
// coloured by relative effort: blue → teal → amber → coral.
import { effortColor, isSimStep, powerRatio, SIM_GRADE_COLOR } from "@caferide/core";
import type { WorkoutStep } from "@caferide/core";
import { formatClock, formatGradeRange, formatPowerRange } from "../app/format";

export interface ProfileProgress {
  stepIndex: number;
  progress: number; // 0..1 elapsed within the current step
}

export interface PowerProfileOptions {
  // Per-set label rows above each bar (default true when progress is given).
  // The pop-out HUD's compact gradient map turns these off to give the bars
  // and live marker the full chart height.
  labels?: boolean;
  // Auto-redraw when layout size changes (default true). The pop-out HUD
  // disables this because it owns its redraw/resize cadence and reuses the same
  // canvas for trail elevation profiles.
  observeResize?: boolean;
}

// Snap a design-unit text size to whole device pixels while small so canvas
// labels rasterize hinted and sharp on 1x displays (10.5px / 9px are blurry at
// DPR 1); on 2x+ displays the rounded size still matches the scaled design
// size (e.g. 10.5 × 2 = 21 device px = 10.5 CSS px).
export function snapProfileFontPx(designPx: number, scaleY: number): number {
  const px = designPx * scaleY;
  return px < 30 ? Math.max(1, Math.round(px)) : px;
}

// Fit a label into maxWidth, truncating with an ellipsis ("" when too narrow).
function fitLabel(
  ctx: CanvasRenderingContext2D,
  raw: string,
  maxWidth: number,
): string {
  if (ctx.measureText(raw).width <= maxWidth) return raw;
  const ellipsis = "…";
  let text = raw;
  while (text.length > 1 && ctx.measureText(text + ellipsis).width > maxWidth) {
    text = text.slice(0, -1);
  }
  const result = text.trimEnd() + ellipsis;
  return ctx.measureText(result).width <= maxWidth ? result : "";
}

const trackedDraws = new WeakMap<HTMLCanvasElement, () => void>();
const trackedDpr = new WeakMap<HTMLCanvasElement, number>();
const observedCanvases = new Set<HTMLCanvasElement>();
let resizeObserver: ResizeObserver | null = null;
let dprListenerAttached = false;
let pruneScheduled = false;

function releaseCanvas(canvas: HTMLCanvasElement): void {
  resizeObserver?.unobserve(canvas);
  observedCanvases.delete(canvas);
  trackedDraws.delete(canvas);
  trackedDpr.delete(canvas);
}

// Moving the window to a display with a different pixel density changes
// window.devicePixelRatio without changing the canvas's CSS box, so the
// ResizeObserver never fires and the old bitmap would stay undersized
// (blurry). Redraw observed canvases whose last render used another DPR.
function refreshStaleDprCanvases(): void {
  const dpr = window.devicePixelRatio || 1;
  for (const canvas of observedCanvases) {
    if (!canvas.isConnected) continue;
    if (trackedDpr.get(canvas) !== dpr) trackedDraws.get(canvas)?.();
  }
}

function pruneDisconnectedCanvases(): void {
  for (const canvas of observedCanvases) {
    if (!canvas.isConnected) releaseCanvas(canvas);
  }
}

// Prune asynchronously so a canvas drawn before insertion (list items are
// built detached, then appended) stays observed through its first layout.
function schedulePrune(): void {
  if (pruneScheduled) return;
  pruneScheduled = true;
  queueMicrotask(() => {
    pruneScheduled = false;
    pruneDisconnectedCanvases();
  });
}

// Redraw a canvas whenever its laid-out size changes (fluid fullscreen scaling).
function trackResize(canvas: HTMLCanvasElement, redraw: () => void): void {
  trackedDraws.set(canvas, redraw);
  if (typeof ResizeObserver === "undefined") return;
  if (!resizeObserver) {
    resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const el = entry.target as HTMLCanvasElement;
        if (el.isConnected) trackedDraws.get(el)?.();
        else releaseCanvas(el);
      }
      schedulePrune();
    });
  }
  if (!dprListenerAttached && typeof window !== "undefined") {
    dprListenerAttached = true;
    window.addEventListener("resize", refreshStaleDprCanvases);
  }
  if (!observedCanvases.has(canvas)) {
    observedCanvases.add(canvas);
    resizeObserver.observe(canvas);
  }
  schedulePrune();
}

export function drawPowerProfile(
  canvas: HTMLCanvasElement,
  steps: WorkoutStep[],
  progress?: ProfileProgress,
  options: PowerProfileOptions = {},
): void {
  if (options.observeResize !== false) {
    trackResize(canvas, () => drawPowerProfile(canvas, steps, progress, options));
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  // Measure the laid-out CSS box; hidden canvases keep their previous bitmap
  // and redraw via the ResizeObserver once shown.
  const rect = canvas.getBoundingClientRect();
  if (canvas.isConnected && rect.width < 1) return;
  const cssW = rect.width || canvas.width;
  const cssH = rect.height || canvas.height;

  // Draw in 16px-base design units scaled with the fluid root font-size, at
  // device-pixel resolution so labels stay crisp at any fullscreen size.
  const dpr = window.devicePixelRatio || 1;
  trackedDpr.set(canvas, dpr);
  const rootFont =
    parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const uiScale = rootFont / 16;
  const w = cssW / uiScale;
  const h = cssH / uiScale;
  const backingW = Math.max(1, Math.round(cssW * dpr));
  const backingH = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== backingW) canvas.width = backingW;
  if (canvas.height !== backingH) canvas.height = backingH;
  ctx.setTransform(backingW / w, 0, 0, backingH / h, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (steps.length === 0) return;

  let total = 0;
  let maxPower = 1;
  let maxAbsGrade = 0;
  let hasSim = false;
  let hasErg = false;
  for (const s of steps) {
    total += Math.max(0, s.durationS);
    if (isSimStep(s)) {
      hasSim = true;
      maxAbsGrade = Math.max(
        maxAbsGrade,
        Math.abs(s.startGradeCentiPct ?? 0),
        Math.abs(s.endGradeCentiPct ?? 0),
      );
    } else {
      hasErg = true;
      maxPower = Math.max(maxPower, s.startPowerW, s.endPowerW);
    }
  }
  if (total <= 0) return;

  // Reserve a top strip for the two-line per-set labels when showing a live
  // workout. Compact (label-free) HUD profiles only reserve the marker strip.
  const showLabels = progress !== undefined && options.labels !== false;
  const padTop = progress ? (showLabels ? 40 : 12) : 4;
  const padBottom = 4;
  const baseline = h - padBottom;
  const usable = Math.max(1, baseline - padTop);
  const xFor = (t: number): number => (t / total) * w;

  // Mixed ERG/SIM workouts use two lanes: a teal grade lane on top (centred on
  // a dashed 0 % line, supporting positive and negative grades) and an effort
  // coloured power lane below. Power-only workouts keep the original layout;
  // SIM-only workouts use the full height for the grade lane.
  const showModeBands = hasSim;
  const laneGap = hasErg && hasSim ? 5 : 0;
  const gradeLaneH = hasSim ? (hasErg ? Math.max(8, usable * 0.42) : usable) : 0;
  const gradeTop = padTop;
  const gradeBottom = padTop + gradeLaneH;
  const gradeZeroY = (gradeTop + gradeBottom) / 2;
  const gradeScale = Math.max(100, maxAbsGrade);
  const powerBaseline = baseline;
  const powerLaneH = hasErg
    ? hasSim
      ? Math.max(4, usable - gradeLaneH - laneGap)
      : usable
    : 0;

  const yForPower = (p: number): number => {
    const v = Math.max(0, Math.min(p, maxPower));
    const y = powerBaseline - (v / maxPower) * powerLaneH;
    return Math.min(y, powerBaseline - 2);
  };
  const yForGrade = (g: number): number => {
    const v = Math.max(-gradeScale, Math.min(gradeScale, g));
    const half = Math.max(1, gradeLaneH / 2 - 1);
    return gradeZeroY - (v / gradeScale) * half;
  };

  // Subtle baseline (power lane bottom) and grade zero line.
  ctx.fillStyle = "rgba(255, 255, 255, 0.06)";
  ctx.fillRect(0, powerBaseline, w, 1);
  if (hasSim) {
    ctx.save();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.13)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, Math.round(gradeZeroY) + 0.5);
    ctx.lineTo(w, Math.round(gradeZeroY) + 0.5);
    ctx.stroke();
    ctx.restore();
  }

  const stepAlpha = (i: number): number => {
    if (!progress) return 0.85;
    if (i < progress.stepIndex) return 0.22;
    if (i === progress.stepIndex) return 1;
    if (i === progress.stepIndex + 1) return 0.68;
    return 0.38;
  };

  // Compact HUD profiles highlight the live step with a faint column behind
  // its bars so the current interval reads at a glance even when bars are slim.
  if (progress && !showLabels) {
    const idx = Math.max(0, Math.min(progress.stepIndex, steps.length - 1));
    let before = 0;
    for (let i = 0; i < idx; i++) before += Math.max(0, steps[i].durationS);
    const curDur = Math.max(0, steps[idx].durationS);
    ctx.fillStyle = "rgba(232, 236, 244, 0.065)";
    ctx.fillRect(
      xFor(before),
      padTop - 4,
      Math.max(1, xFor(before + curDur) - xFor(before)),
      baseline - padTop + 4,
    );
  }

  let elapsed = 0;
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    const dur = Math.max(0, s.durationS);
    const x0 = xFor(elapsed);
    const x1 = xFor(elapsed + dur);
    elapsed += dur;
    const alpha = stepAlpha(i);
    const sim = isSimStep(s);

    if (sim) {
      // Teal grade ramp above/below the 0 % line, plus a faint band in the
      // power lane so SIM intervals stay visible there too.
      const g0 = s.startGradeCentiPct ?? 0;
      const g1 = s.endGradeCentiPct ?? g0;
      const y0 = yForGrade(g0);
      const y1 = yForGrade(g1);

      if (hasErg && powerLaneH > 0) {
        ctx.globalAlpha = alpha * 0.5;
        ctx.fillStyle = "rgba(79, 209, 197, 0.12)";
        ctx.fillRect(x0, powerBaseline - powerLaneH, Math.max(0.5, x1 - x0), powerLaneH);
      }

      ctx.beginPath();
      ctx.moveTo(x0, gradeZeroY);
      ctx.lineTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x1, gradeZeroY);
      ctx.closePath();
      ctx.globalAlpha = alpha * 0.42;
      ctx.fillStyle = SIM_GRADE_COLOR;
      ctx.fill();

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = SIM_GRADE_COLOR;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.globalAlpha = 1;
    } else {
      const startColor = effortColor(powerRatio(s.startPowerW, maxPower));
      const endColor = effortColor(powerRatio(s.endPowerW, maxPower));

      const y0 = yForPower(s.startPowerW);
      const y1 = yForPower(s.endPowerW);
      ctx.beginPath();
      ctx.moveTo(x0, powerBaseline);
      ctx.lineTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.lineTo(x1, powerBaseline);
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
    }

    if (showModeBands) {
      // Top mode band: amber = ERG power, teal = SIM grade.
      ctx.globalAlpha = progress ? Math.max(0.25, alpha) : 0.9;
      ctx.fillStyle = sim ? SIM_GRADE_COLOR : "#f6c85f";
      ctx.fillRect(x0, 0, Math.max(0.5, x1 - x0), 2);
      ctx.globalAlpha = 1;
    }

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
  // Per-set labels above each bar, two lines: set name, then target ·
  // cadence · time. Upcoming sets are readable, the next accent-coloured,
  // the current bright, completed ones dim. Narrow bars truncate.
  //
  // Labels render in device-pixel space (identity transform, whole-pixel
  // centers) with text sizes snapped to whole device pixels while small: on
  // 1x displays that keeps 9–11px labels on the pixel grid (hinted and sharp
  // instead of blurry fractional 10.5px/9px glyphs), and on 2x+ displays the
  // snapped size matches the design size × DPR × uiScale.
  if (progress && showLabels) {
    const scaleX = backingW / w;
    const scaleY = backingH / h;
    const family =
      "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";
    const titleFont = `600 ${snapProfileFontPx(10.5, scaleY)}px ${family}`;
    const subFont = `500 ${snapProfileFontPx(9, scaleY)}px ${family}`;
    // Label row centers (design y = 10 / 23) snapped to whole device pixels.
    const titleY = Math.round(10 * scaleY);
    const subY = Math.round(23 * scaleY);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    let t = 0;
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      const dur = Math.max(0, s.durationS);
      const x0 = xFor(t) * scaleX;
      const x1 = xFor(t + dur) * scaleX;
      t += dur;
      const maxWidth = x1 - x0 - 6 * scaleX;
      if (maxWidth < 16 * scaleX) continue;
      const cx = Math.round((x0 + x1) / 2);

      const sim = isSimStep(s);
      const targetText = sim
        ? `SIM ${formatGradeRange(s.startGradeCentiPct ?? 0, s.endGradeCentiPct ?? 0)}`
        : formatPowerRange(s.startPowerW, s.endPowerW);
      const detailParts = [targetText];
      if (s.targetCadenceRpm > 0) detailParts.push(`${s.targetCadenceRpm} rpm`);
      detailParts.push(formatClock(dur));
      const detail = detailParts.join(" · ");

      ctx.font = titleFont;
      const title = fitLabel(ctx, s.label || `Step ${i + 1}`, maxWidth);
      ctx.font = subFont;
      const sub = fitLabel(ctx, detail, maxWidth);

      let titleColor: string;
      let subColor: string;
      if (i === progress.stepIndex) {
        titleColor = "#e8ecf4";
        subColor = "rgba(232, 236, 244, 0.6)";
      } else if (i === progress.stepIndex + 1) {
        titleColor = "#4fd1c5";
        subColor = "rgba(79, 209, 197, 0.78)";
      } else if (i < progress.stepIndex) {
        titleColor = "rgba(232, 236, 244, 0.3)";
        subColor = "rgba(232, 236, 244, 0.22)";
      } else {
        titleColor = "rgba(232, 236, 244, 0.68)";
        subColor = "rgba(232, 236, 244, 0.45)";
      }

      if (title) {
        ctx.font = titleFont;
        ctx.fillStyle = titleColor;
        ctx.fillText(title, cx, titleY);
      }
      if (sub) {
        ctx.font = subFont;
        ctx.fillStyle = subColor;
        ctx.fillText(sub, cx, subY);
      }
    }
    ctx.restore();
  }
}
