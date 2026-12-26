// Static layout contract for the Game mode workout overlay: the current
// interval box (.wg-workout) and the Workout map card (#wg-profile-card) must
// render as matched-size cards in the top HUD. Pure CSS/DOM-text checks so the
// suite stays DOM-free in the node test environment.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const css = readFileSync(
  path.resolve(here, "../../src/styles/workout-game.css"),
  "utf8",
);
const view = readFileSync(
  path.resolve(here, "../../src/screens/ride/workout-game-view.ts"),
  "utf8",
);

// First declaration list for a top-level selector in the stylesheet.
function declarations(source: string, selector: string): string {
  const marker = `\n${selector} {`;
  const index = source.indexOf(marker);
  expect(index, `missing CSS rule for ${selector}`).toBeGreaterThanOrEqual(0);
  const start = index + marker.length;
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

describe("game mode top HUD: matched Workout map and current interval cards", () => {
  it("lays both cards out as equal-width, equal-height grid cells", () => {
    const hudTop = declarations(css, ".wg-hud-top");
    expect(has(hudTop, "display", "grid")).toBe(true);
    // Two identical columns: neither card gets a wider track than the other.
    expect(has(hudTop, "grid-template-columns", "repeat\\(2, minmax\\(0, 1fr\\)\\)")).toBe(true);
    // Stretch makes the shorter card grow to the taller card's height.
    expect(has(hudTop, "align-items", "stretch")).toBe(true);
    // Regression guards: the old 1.08fr / 0.92fr split and start alignment.
    expect(hudTop).not.toMatch(/1\.08fr|0\.92fr/);
    expect(hudTop).not.toMatch(/align-items:\s*(start|center)/);
  });

  it("lets the interval card fill the shared row height without cropping content", () => {
    const workout = declarations(css, ".wg-workout");
    expect(has(workout, "display", "flex")).toBe(true);
    expect(has(workout, "flex-direction", "column")).toBe(true);
    // The hero grows into the card's leftover height and centres the clock.
    expect(has(declarations(css, ".wg-hero"), "flex", "1 1 auto")).toBe(true);
    expect(has(declarations(css, ".wg-time"), "justify-content", "center")).toBe(true);
    // No fixed height or self-alignment that would opt out of the stretch.
    expect(workout).not.toMatch(/(^|[^-])height\s*:/);
    expect(workout).not.toMatch(/align-self\s*:/);
  });

  it("keeps the Workout map card stretched and pins Next set to its bottom edge", () => {
    const profile = declarations(css, ".wg-profile-card");
    expect(has(profile, "display", "flex")).toBe(true);
    expect(has(profile, "flex-direction", "column")).toBe(true);
    expect(profile).not.toMatch(/(^|[^-])height\s*:/);
    expect(profile).not.toMatch(/align-self\s*:/);
    expect(
      has(declarations(css, ".wg-profile-card .wg-next"), "margin-top", "auto"),
    ).toBe(true);
  });

  it("gives both cards the same panel chrome from the shared .wg-panel rule", () => {
    const panel = declarations(css, ".wg-panel");
    expect(has(panel, "padding", "0\\.42rem 0\\.55rem 0\\.45rem")).toBe(true);
    expect(has(panel, "border", "2px solid var\\(--wg-panel-border\\)")).toBe(true);
    expect(has(panel, "background", "var\\(--wg-panel-bg\\)")).toBe(true);
    expect(has(panel, "box-shadow", "var\\(--wg-shadow\\)")).toBe(true);
    // Only the left accent strip differs on the interval card; the map card
    // must not override the shared box chrome or it would no longer match.
    expect(declarations(css, ".wg-workout")).toMatch(/border-left:/);
    for (const prop of ["padding", "border", "border-width", "background", "box-shadow", "border-radius"]) {
      expect(declarations(css, ".wg-profile-card")).not.toMatch(
        new RegExp(`(^|[\\s;{])${prop}\\s*:`),
      );
    }
  });

  it("keeps both cards in the top HUD template with their live hooks", () => {
    const template = view.slice(view.indexOf("this.el.innerHTML = `"), view.indexOf("const q = <T extends HTMLElement>"));
    const hudTopStart = template.indexOf('<div class="wg-hud-top">');
    const centerStart = template.indexOf('<div class="wg-center"');
    expect(hudTopStart).toBeGreaterThanOrEqual(0);
    expect(centerStart).toBeGreaterThan(hudTopStart);
    const topHud = template.slice(hudTopStart, centerStart);
    expect(topHud).toMatch(/<section class="wg-panel wg-workout" aria-label="Workout progress">/);
    expect(topHud).toMatch(/<section class="wg-panel wg-profile-card" id="wg-profile-card" aria-label="Workout profile">/);
    expect(topHud).toContain('id="wg-remaining"');
    expect(topHud).toContain('id="wg-target-current"');
    expect(topHud).toContain('id="wg-profile"');
    expect(topHud).toContain('id="wg-next"');
    // Both cards are direct siblings in the top HUD grid (no wrapper column
    // that could decouple their widths) and the profile card comes second.
    expect(topHud).toMatch(
      /<div class="wg-hud-top">\s*<section class="wg-panel wg-workout"[\s\S]*?<\/section>\s*<section class="wg-panel wg-profile-card"/,
    );
    // Live controls, telemetry and completion overlay stay outside the top HUD.
    expect(template).toContain('id="wg-pause-btn"');
    expect(template).toContain('id="wg-stop-btn"');
    expect(template).toContain('id="wg-telemetry"');
    expect(template).toContain('id="wg-complete"');
  });

  it("keeps the responsive collapse and map canvas size intact", () => {
    const narrow = atRuleBody(css, "@media (max-width: 880px)");
    expect(narrow).toMatch(/\.wg-hud-top\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
    expect(narrow).toMatch(/\.wg-profile-card\s*\{\s*display:\s*none;\s*\}/);
    const canvas = declarations(css, ".wg-profile");
    expect(has(canvas, "width", "100%")).toBe(true);
    expect(has(canvas, "height", "6rem")).toBe(true);
  });
});
