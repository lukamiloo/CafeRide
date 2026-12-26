// Static layout contract for the No-nonsense (classic) workout cockpit
// (Option 3, header-less stats card): one top strip holds the centered
// interval card, the Power/Cadence guidance cards and a header-less stats card
// whose centered cells carry Heart Rate, Speed, Distance, Avg Watts, Avg Speed
// and the SIM-only Gradient strip — no bottom metrics dock, graph at the very
// bottom. Pure source/CSS text checks so the suite stays DOM-free in the node
// test environment.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { snapProfileFontPx } from "../../src/components/power-profile";
import { HR_LINE_COLOR } from "../../src/app/workout-zones";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(
  path.resolve(here, "../../src/styles/workout-ride.css"),
  "utf8",
);
const view = readFileSync(
  path.resolve(here, "../../src/screens/ride/workout-ride-view.ts"),
  "utf8",
);
const ride = readFileSync(
  path.resolve(here, "../../src/screens/ride.ts"),
  "utf8",
);

// First declaration list for a selector (top-level stylesheet or media body;
// works for selectors that open a rule or sit in a selector list).
function declarations(source: string, selector: string): string {
  const index = source.indexOf(selector);
  expect(index, `missing CSS rule for ${selector}`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", index);
  const start = open + 1;
  const end = source.indexOf("}", start);
  return source.slice(start, end);
}

// Body of an at-rule block (brace-matched, so nested rules are included).
function atRuleBody(source: string, prelude: string): string {
  const index = source.indexOf(prelude);
  expect(index, `missing at-rule ${prelude}`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", index);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(open + 1, i);
    }
  }
  throw new Error(`unbalanced at-rule ${prelude}`);
}

// Matches `property: <valuePattern>;` inside a declaration list. The value is a
// regex fragment (escaped for CSS punctuation such as parentheses or dots).
function has(source: string, property: string, valuePattern: string): boolean {
  return new RegExp(`${property}:\\s*${valuePattern}\\s*;`).test(source);
}

describe("No-nonsense cockpit DOM: Option 3 top strip, no bottom dock", () => {
  const heroAt = view.indexOf('class="wp-hero"');
  const stepAt = view.indexOf('class="wp-step-block"');
  const powerAt = view.indexOf('id="wp-power-card"');
  const cadenceAt = view.indexOf('id="wp-cadence-card"');
  const statsAt = view.indexOf('class="wp-stats-card"');
  const metricsAt = view.indexOf('id="wp-metrics"');
  const avgWattsAt = view.indexOf('id="wp-stat-avg-watts"');
  const avgSpeedAt = view.indexOf('id="wp-stat-avg-speed"');
  const gradientAt = view.indexOf('id="card-gradient"');
  const mainAt = view.indexOf('class="wp-main"');
  const graphAt = view.indexOf('id="wp-graph-slot"');

  it("stacks interval, Power, Cadence and the stats card in one top strip", () => {
    for (const [name, index] of [
      ["wp-hero", heroAt],
      ["wp-step-block", stepAt],
      ["wp-power-card", powerAt],
      ["wp-cadence-card", cadenceAt],
      ["wp-stats-card", statsAt],
      ["wp-metrics", metricsAt],
      ["wp-stat-avg-watts", avgWattsAt],
      ["wp-stat-avg-speed", avgSpeedAt],
      ["card-gradient", gradientAt],
      ["wp-main", mainAt],
      ["wp-graph-slot", graphAt],
    ] as const) {
      expect(index, `missing ${name}`).toBeGreaterThanOrEqual(0);
    }
    // Hero → interval → Power → Cadence → stats card (avg cells + Gradient
    // inside #wp-metrics) → workout map → bottom graph.
    expect(heroAt).toBeLessThan(stepAt);
    expect(stepAt).toBeLessThan(powerAt);
    expect(powerAt).toBeLessThan(cadenceAt);
    expect(cadenceAt).toBeLessThan(statsAt);
    expect(statsAt).toBeLessThan(metricsAt);
    expect(metricsAt).toBeLessThan(avgWattsAt);
    expect(avgWattsAt).toBeLessThan(avgSpeedAt);
    expect(avgSpeedAt).toBeLessThan(gradientAt);
    expect(gradientAt).toBeLessThan(mainAt);
    expect(mainAt).toBeLessThan(graphAt);
    // One metrics grid, no stray wrapper from the old layouts.
    expect((view.match(/id="wp-metrics"/g) ?? []).length).toBe(1);
    expect(view).not.toContain("wp-live-pair");
  });

  it("keeps the stats card header-less (no Ride stats / Live label) and removes the bottom dock", () => {
    expect(view).not.toContain("Ride stats");
    expect(view).not.toContain("RIDE STATS");
    expect(view).not.toContain(">Live<");
    expect(view).not.toContain("stats-head");
    expect(css).not.toContain("stats-head");
    expect(view).not.toContain("wp-metrics-wrap");
    expect(view).not.toContain("wp-section-head");
    expect(view).not.toContain("wp-section-hint");
    expect(view).not.toContain("From your sensors");
    expect(css).not.toContain("wp-metrics-wrap");
    expect(css).not.toContain("wp-section-");
    expect(css).not.toContain("wp-stats-head");
  });

  it("mounts external sensor tiles in the stats card ahead of the average cells", () => {
    expect(view).toContain(
      "this.metricsEl.insertBefore(tile, this.avgWattsEl);",
    );
    expect(view).toContain('this.metricsEl = q("#wp-metrics");');
    expect(view).toContain('this.avgWattsEl = q("#wp-stat-avg-watts");');
  });

  it("omits SIM-grade captions/badges from the metrics (step header badge stays)", () => {
    // No user-visible SIM-grade strings in the view's templates/literals.
    expect(view).not.toContain('"SIM grade"');
    expect(view).not.toContain("SIM grade<");
    expect(view).not.toContain('"Grade sim');
    expect(view).not.toContain(">SIM<");
    expect(view).not.toContain("wp-grad-card sim");
    expect(view).not.toContain("wp-grad-card erg");
    expect(view).not.toContain("gradientCardEl.dataset.state");
    // SIM target line hides the prefix so only "+0.0% → +0.5%" shows; the
    // guidance pill reads a neutral "Power free".
    expect(view).toContain("this.targetPrefixEl.hidden = true;");
    expect(view).toContain("this.targetPrefixEl.hidden = false;");
    expect(view).toContain('this.powerGuideEl.textContent = "Power free";');
    // The ERG/SIM mode badge on the step header is still rendered.
    expect(view).toContain('this.modeBadgeEl.textContent = sim ? "SIM" : "ERG";');
  });

  it("keeps Gradient hidden on ERG / shown on SIM and the graph at the bottom", () => {
    expect(view).toContain("this.gradientCardEl.hidden = !model.visible;");
    expect(view).toContain(
      'this.metricsEl.classList.toggle("has-gradient", model.visible);',
    );
    expect(view).toContain('q("#wp-graph-slot").appendChild(this.graph.el);');
  });
});

describe("RideScreen external cards: no duplicate Power/Cadence tiles", () => {
  it("creates MetricCards only for Heart Rate, Speed and Distance", () => {
    const start = ride.indexOf("const COCKPIT_METRICS");
    expect(start).toBeGreaterThanOrEqual(0);
    const end = ride.indexOf("];", start);
    const block = ride.slice(start, end);
    expect(block).toContain("METRIC_HEART_RATE");
    expect(block).toContain("METRIC_SPEED");
    expect(block).toContain("METRIC_DISTANCE");
    expect(block).not.toContain("METRIC_POWER");
    expect(block).not.toContain("METRIC_CADENCE");
  });

  it("ignores power/cadence samples for external cards", () => {
    expect(ride).toContain("if (!COCKPIT_METRICS.includes(metric)) return null;");
    expect(ride).toContain("const card = this.ensureCard(s.metric);");
    expect(ride).toContain("if (card) card.ingest(s);");
  });
});

describe("Live metric tile contents", () => {
  it("renders Heart Rate, Speed and Distance as clean label/value/unit tiles without sparklines", () => {
    const card = readFileSync(
      path.resolve(here, "../../src/components/metric-card.ts"),
      "utf8",
    );
    expect(card).not.toContain("<canvas");
    expect(card).not.toContain("drawSparkline");
    expect(card).not.toContain("HISTORY_LEN");
    expect(card).toContain('data-role="value"');
    expect(card).toContain('data-role="unit"');
    expect(css).not.toContain(".wp-metrics .card canvas");
  });

  it("snaps workout-map label fonts to whole device pixels on 1x and keeps design sizes on 2x", () => {
    // DPR 1 at 1280px: 10.5px / 9px labels round to whole pixels (11 / 9).
    expect(snapProfileFontPx(10.5, 1)).toBe(11);
    expect(snapProfileFontPx(9, 1)).toBe(9);
    // DPR 2: 10.5 × 2 = 21px and 9 × 2 = 18px device pixels (crisp at 2x).
    expect(snapProfileFontPx(10.5, 2)).toBe(21);
    expect(snapProfileFontPx(9, 2)).toBe(18);
    // Large displays stop snapping and keep the exact scaled size.
    expect(snapProfileFontPx(10.5, 3)).toBeCloseTo(31.5, 6);
    expect(snapProfileFontPx(9, 4)).toBe(36);
    // Mid-size device text (< 30px) still snaps to a whole pixel.
    expect(snapProfileFontPx(9, 2.25)).toBe(20);
  });

  it("draws workout-map labels crisply in device space and redraws on DPR changes", () => {
    const profile = readFileSync(
      path.resolve(here, "../../src/components/power-profile.ts"),
      "utf8",
    );
    expect(profile).toContain("ctx.setTransform(1, 0, 0, 1, 0, 0);");
    expect(profile).toContain("const titleY = Math.round(10 * scaleY);");
    expect(profile).toContain("const subY = Math.round(23 * scaleY);");
    expect(profile).toContain("const cx = Math.round((x0 + x1) / 2);");
    expect(profile).toContain("ctx.restore();");
    expect(profile).toContain("trackedDpr.set(canvas, dpr);");
    expect(profile).toContain(
      'window.addEventListener("resize", refreshStaleDprCanvases);',
    );
  });

  it("renders target values larger and brighter than the old metadata line", () => {
    const target = declarations(
      css,
      ".workout-panel.wp-cockpit .wp-live-target",
    );
    expect(has(target, "font-size", "0\\.72rem")).toBe(true);
    expect(has(target, "font-weight", "700")).toBe(true);
    const targetValue = declarations(
      css,
      ".workout-panel.wp-cockpit .wp-live-target b",
    );
    expect(has(targetValue, "font-size", "1\\.2rem")).toBe(true);
    expect(has(targetValue, "font-weight", "900")).toBe(true);
    const ramp = declarations(css, ".workout-panel.wp-cockpit #wp-target-end");
    expect(has(ramp, "font-size", "0\\.96rem")).toBe(true);
    expect(has(ramp, "color", "var\\(--text\\)")).toBe(true);
    expect(
      has(
        declarations(css, ".workout-panel.wp-cockpit #wp-target-unit"),
        "font-size",
        "0\\.86rem",
      ),
    ).toBe(true);
  });
});

describe("All content centered in each box", () => {
  it("centers the interval card (step line, countdown row, totals, bar)", () => {
    const step = declarations(css, ".workout-panel.wp-cockpit .wp-step-block");
    expect(has(step, "align-items", "center")).toBe(true);
    expect(has(step, "text-align", "center")).toBe(true);
    expect(
      has(
        declarations(css, ".workout-panel.wp-cockpit .wp-step-line"),
        "justify-content",
        "center",
      ),
    ).toBe(true);
    expect(
      has(declarations(css, ".wp-countdown-row"), "justify-content", "center"),
    ).toBe(true);
    expect(
      has(declarations(css, ".workout-panel.wp-cockpit .wp-totals"), "justify-content", "center"),
    ).toBe(true);
    // The progress bar still spans the card width.
    expect(
      has(declarations(css, ".workout-panel.wp-cockpit .wp-bar"), "align-self", "stretch"),
    ).toBe(true);
    // The countdown row never wraps, so the paused reason pill stays inside
    // the totals column and cannot push the hero row taller while paused.
    expect(
      has(declarations(css, ".wp-countdown-row"), "flex-wrap", "nowrap"),
    ).toBe(true);
  });

  it("centers Power/Cadence guidance cards, targets and guide pills", () => {
    const live = declarations(css, ".workout-panel.wp-cockpit .wp-live");
    expect(has(live, "align-items", "center")).toBe(true);
    expect(has(live, "text-align", "center")).toBe(true);
    expect(has(live, "justify-content", "center")).toBe(true);
    expect(
      has(declarations(css, ".workout-panel.wp-cockpit .wp-live-target"), "justify-content", "center"),
    ).toBe(true);
    expect(
      has(declarations(css, ".workout-panel.wp-cockpit .wp-live-guide"), "justify-content", "center"),
    ).toBe(true);
  });

  it("centers every stats-card cell (labels, values, units)", () => {
    const cell = declarations(
      css,
      ".workout-panel.wp-cockpit .wp-metrics .metric-card,",
    );
    expect(has(cell, "display", "flex")).toBe(true);
    expect(has(cell, "flex-direction", "column")).toBe(true);
    expect(has(cell, "align-items", "center")).toBe(true);
    expect(has(cell, "justify-content", "center")).toBe(true);
    expect(has(cell, "text-align", "center")).toBe(true);
    const read = declarations(
      css,
      ".workout-panel.wp-cockpit .wp-metrics .metric-card .metric-read,",
    );
    expect(has(read, "justify-content", "center")).toBe(true);
  });
});

describe("Session averages: Avg Watts / Avg Speed stat cells", () => {
  it("places Avg Watts and Avg Speed cells inside the stats card grid", () => {
    expect(view).toContain('id="wp-stat-avg-watts"');
    expect(view).toContain('id="wp-stat-avg-speed"');
    expect(view).toContain('<span class="wp-stat-label">Avg Watts</span>');
    expect(view).toContain('<span class="wp-stat-label">Avg Speed</span>');
    expect(view).toContain('id="wp-avg-power-value"');
    expect(view).toContain('id="wp-avg-speed-value"');
    // Avg lines moved out of the Power card into the stats card.
    expect(view).not.toContain('id="wp-avg-power"');
    expect(view).not.toContain("wp-live-avg");
    expect(css).not.toContain("wp-live-avg");
    expect(css).not.toContain("wp-tile-avg");
    // Placeholder before data arrives.
    expect(view).toContain('<b id="wp-avg-power-value">—</b>');
    expect(view).toContain('<b id="wp-avg-speed-value">—</b>');
  });

  it("feeds averages from running samples and resets them with the session", () => {
    expect(view).toContain("ingestWorkoutAverages(this.averages, samples);");
    expect(view).toContain("resetWorkoutAverages(this.averages);");
    expect(view).toContain(
      "const speed = formatAverageSpeed(this.averages, this.prefs.units);",
    );
    expect((view.match(/this\.resetAverages\(\);/g) ?? []).length).toBeGreaterThanOrEqual(2);
    const prefsBlock = view.slice(
      view.indexOf("this.prefsUnsub = onPreferencesChange"),
      view.indexOf("this.pauseBtnEl.addEventListener"),
    );
    expect(prefsBlock).toContain("this.renderAverages();");
    const liveStart = view.indexOf("if (allowIngest && st.status === WORKOUT_STATUS_RUNNING)");
    const ingestAt = view.indexOf("ingestWorkoutAverages(this.averages, samples);");
    expect(ingestAt).toBeGreaterThan(liveStart);
  });
});

describe("No-nonsense cockpit CSS: Option 3 top strip, graph at the bottom", () => {
  it("lays out [interval | Power | Cadence | stats card] in one hero row", () => {
    const hero = declarations(css, ".workout-panel.wp-cockpit .wp-hero");
    expect(has(hero, "display", "grid")).toBe(true);
    expect(
      has(
        hero,
        "grid-template-columns",
        "16rem minmax\\(0, 1\\.08fr\\) minmax\\(0, 0\\.96fr\\) minmax\\(0, 2fr\\)",
      ),
    ).toBe(true);
    expect(has(hero, "align-items", "stretch")).toBe(true);
    // Taller hero row on desktop for the roomier metrics cards.
    expect(has(hero, "min-height", "8rem")).toBe(true);
  });

  it("widens the classic workout screen (panel + top bar) without touching other screens", () => {
    // Scoped to the active No-nonsense workout screen only.
    const wide = declarations(css, "#screen-ride.workout-standard-mode");
    expect(has(wide, "max-width", "min\\(74rem, calc\\(100vw - 3rem\\)\\)")).toBe(true);
    // RideScreen toggles the class only for a standard (non-game) active workout.
    expect(ride).toContain('this.el.classList.toggle("workout-standard-mode", activeWorkout && !gameMode);');
    // Shared .screen stays at 65rem for Home / Workouts / Settings / game mode.
    const base = readFileSync(
      path.resolve(here, "../../src/styles/base.css"),
      "utf8",
    );
    expect(base).toContain(".screen { max-width: 65rem; margin: 0 auto; }");
    // Free Ride / game mode still take the full viewport.
    const rideCss = readFileSync(
      path.resolve(here, "../../src/styles/ride.css"),
      "utf8",
    );
    expect(rideCss).toContain("max-width: none;");
  });

  it("builds the stats card as a 6-column, 2-row grid: 3 + 2 cells on ERG, 3 + 3 on SIM", () => {
    const metrics = declarations(css, ".workout-panel.wp-cockpit .wp-metrics");
    expect(has(metrics, "display", "grid")).toBe(true);
    expect(
      has(metrics, "grid-template-columns", "repeat\\(6, minmax\\(0, 1fr\\)\\)"),
    ).toBe(true);
    expect(
      has(metrics, "grid-template-rows", "repeat\\(2, minmax\\(0, 1fr\\)\\)"),
    ).toBe(true);
    // HR / Speed / Distance span 2 columns each (row 1); Avg Watts / Avg Speed
    // span 3 each (row 2) on ERG.
    expect(
      has(
        declarations(css, ".workout-panel.wp-cockpit .wp-metrics > .metric-card"),
        "grid-column",
        "span 2",
      ),
    ).toBe(true);
    expect(
      has(
        declarations(css, ".workout-panel.wp-cockpit .wp-metrics > .wp-stat"),
        "grid-column",
        "span 3",
      ),
    ).toBe(true);
    // SIM: the Gradient cell joins row 2 and all three cells share it evenly
    // (no third row / no Strip / no holes).
    const withGradient = declarations(
      css,
      ".workout-panel.wp-cockpit .wp-metrics.has-gradient > .wp-stat,",
    );
    expect(has(withGradient, "grid-column", "span 2")).toBe(true);
    const gradientSim = declarations(
      css,
      ".workout-panel.wp-cockpit .wp-metrics.has-gradient > .wp-grad-card",
    );
    expect(has(gradientSim, "grid-column", "span 2")).toBe(true);
    expect(css).not.toContain("grid-template-rows: minmax(0, 1fr) minmax(0, 1fr) auto");
  });

  it("renders the Gradient cell as a plain centered label + value (no badge, gauge, needle or ramp detail)", () => {
    const gradientHtml = view.slice(
      view.indexOf('id="card-gradient"'),
      view.indexOf("</section>", view.indexOf('id="card-gradient"')),
    );
    expect(gradientHtml).toContain('<div class="label">Gradient</div>');
    expect(gradientHtml).toContain('id="wp-gradient-value"');
    for (const removed of [
      "wp-grad-badge",
      "wp-grad-label-row",
      "wp-grad-detail",
      "wp-gradient-gauge",
      "wp-gradient-needle",
      "wp-gradient-zero",
    ]) {
      expect(view, `view still references ${removed}`).not.toContain(removed);
      expect(css, `css still styles ${removed}`).not.toContain(removed);
    }
    // Gradient uses the shared centered stat-cell surface + centered readout.
    expect(
      has(
        declarations(css, ".workout-panel.wp-cockpit .wp-grad-read"),
        "justify-content",
        "center",
      ),
    ).toBe(true);
    // The dedicated gradient rule (after the shared value rule) tints its value.
    expect(css).toContain(
      ".workout-panel.wp-cockpit .wp-grad-card .value {\n  color: var(--accent);\n}",
    );
    // renderGradient only toggles visibility/state and sets the value text.
    const renderGradient = view.slice(view.indexOf("private renderGradient"));
    expect(renderGradient).toContain("this.gradientCardEl.hidden = !model.visible;");
    expect(renderGradient).toContain("this.gradientValueEl.textContent = model.text;");
    expect(renderGradient).not.toContain("needle");
    expect(renderGradient).not.toContain("detail");
    expect(renderGradient).not.toContain("badge");
  });

  it("has no dead tile-accent rules for Power (0) or Cadence (2) MetricCards", () => {
    expect(css).not.toContain('.wp-metric-card[data-metric="0"]');
    expect(css).not.toContain('> .metric-card[data-metric="0"]');
    expect(css).not.toContain('> .metric-card[data-metric="2"]');
  });

  it("keeps the full-width graph and compacts responsively", () => {
    expect(css).toContain(".wp-graph-slot {");
    expect(css).toContain(".wp-graph-card {");
    expect(css).toContain(".workout-panel.wp-cockpit .wp-live-graph {");

    // Short desktop windows keep the single strip and the taller hero while
    // giving the freed height to the map/graph canvases instead of stacking.
    const short = atRuleBody(
      css,
      "@media (max-height: 790px) and (min-width: 941px)",
    );
    expect(
      has(
        declarations(short, ".workout-panel.wp-cockpit .wp-hero"),
        "grid-template-columns",
        "15\\.4rem minmax\\(0, 1\\.08fr\\) minmax\\(0, 0\\.96fr\\) minmax\\(0, 2fr\\)",
      ),
    ).toBe(true);
    expect(
      has(
        declarations(short, ".workout-panel.wp-cockpit .wp-hero"),
        "min-height",
        "7\\.8rem",
      ),
    ).toBe(true);
    // Shorter laptop windows (≤720px tall) tighten further so 1280×700/650
    // still fit without scrolling while keeping enlarged targets.
    const shorter = atRuleBody(
      css,
      "@media (max-height: 720px) and (min-width: 941px)",
    );
    expect(
      has(
        declarations(shorter, ".workout-panel.wp-cockpit .wp-live-target b"),
        "font-size",
        "1\\.14rem",
      ),
    ).toBe(true);
    // Very short windows (≤670px tall) shrink the map/graph canvases further
    // so 1280×650 keeps the graph above the fold.
    const veryShort = atRuleBody(
      css,
      "@media (max-height: 670px) and (min-width: 941px)",
    );
    expect(
      has(
        declarations(veryShort, ".workout-panel.wp-cockpit .wp-live-graph"),
        "height",
        "clamp\\(4\\.2rem, 20\\.5vh, 8\\.6rem\\)",
      ),
    ).toBe(true);

    // Below ~800px the strip wraps: interval + stats card span the width and
    // Power/Cadence sit side by side; the wrapped rows are compacted so the
    // stacked layout still fits 760×768 without scrolling.
    const narrow = atRuleBody(css, "@media (max-width: 800px)");
    expect(
      has(
        declarations(narrow, ".workout-panel.wp-cockpit .wp-hero"),
        "grid-template-columns",
        "repeat\\(2, minmax\\(0, 1fr\\)\\)",
      ),
    ).toBe(true);
    expect(
      has(
        declarations(narrow, ".workout-panel.wp-cockpit .wp-hero"),
        "min-height",
        "0",
      ),
    ).toBe(true);
    expect(
      has(
        declarations(narrow, ".workout-panel.wp-cockpit .wp-step-block,"),
        "grid-column",
        "1 / -1",
      ),
    ).toBe(true);
    // Old single-row metric-grid breakpoints are gone.
    expect(css).not.toContain("@media (max-width: 760px)");
    expect(css).not.toContain("@media (max-width: 940px)");
  });
});

describe("Power × Heart Rate graph: distinct series", () => {
  const graph = readFileSync(
    path.resolve(here, "../../src/components/workout-live-graph.ts"),
    "utf8",
  );
  const zones = readFileSync(
    path.resolve(here, "../../src/app/workout-zones.ts"),
    "utf8",
  );

  it("draws Power as zone-coloured filled volumes and Heart Rate as its own bold magenta line", () => {
    // Power keeps the filled volume columns + crisp solid top edge.
    expect(graph).toContain('this.fillColumns(ctx, powerColumns, "powerFill");');
    expect(graph).toContain("this.strokeRuns(ctx, power.points, powerRuns, 2.2);");
    // Heart rate has its own line renderer with a dark casing, no volume fill,
    // and no dashed zone-coloured stroke anymore.
    expect(graph).toContain("private strokeHrLine(");
    expect(graph).toContain("if (hr.range) this.strokeHrLine(ctx, hr.points);");
    expect(graph).toContain("ctx.strokeStyle = HR_LINE_COLOR;");
    expect(graph).not.toContain("hrFill");
    expect(graph).not.toContain('"hrFill"');
    expect(graph).not.toContain("[4, 2.5]");
    // Current markers: power keeps its live zone colour, HR uses the line colour.
    expect(graph).toContain("this.drawCurrentMarker(ctx, hr, HR_LINE_COLOR, plot);");
    // Neither zones nor graph define an HR volume fill.
    expect(zones).not.toContain("hrFill");
    expect(HR_LINE_COLOR).toBe("#e879f9");
  });

  it("matches the legend swatches and series colours to the canvas styles", () => {
    // The CSS custom property mirrors HR_LINE_COLOR in workout-zones.ts.
    expect(css).toContain(`--wp-hr-line: ${HR_LINE_COLOR};`);
    const hrLegendB = declarations(css, ".wp-legend-item.hr b");
    expect(has(hrLegendB, "color", "var\\(--wp-hr-line, #e879f9\\)")).toBe(true);
    const hrSwatch = declarations(css, ".wp-legend-item.hr .wp-legend-swatch");
    expect(has(hrSwatch, "background", "var\\(--wp-hr-line, #e879f9\\)")).toBe(true);
    // HR legend no longer uses the masked/dashed zone ramp.
    expect(css).not.toContain("repeating-linear-gradient(90deg, #000 0 3px");
    // Power's legend value still follows its live effort zone colour.
    const powerLegendB = declarations(css, ".wp-legend-item b");
    expect(has(powerLegendB, "color", "var\\(--zone-color, var\\(--cream\\)\\)")).toBe(true);
    // Footer names the ramp as power zones and describes volumes vs line.
    expect(graph).toContain('zoneCaption.textContent = "Power zones";');
    expect(graph).toContain("Power volumes % FTP · HR line bpm · last");
    const zoneCaption = declarations(css, ".wp-zone-legend-label");
    expect(has(zoneCaption, "text-transform", "uppercase")).toBe(true);
  });
});
