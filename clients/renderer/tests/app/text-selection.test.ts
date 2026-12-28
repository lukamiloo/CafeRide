import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererSrc = (relative: string): string =>
  readFileSync(path.resolve(here, "../../src", relative), "utf8");

interface CssRule {
  selector: string;
  body: string;
}

function parseRules(css: string): CssRule[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules: CssRule[] = [];
  for (const match of withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const body = match[2];
    for (const selector of match[1].split(",")) {
      const normalized = selector.trim().replace(/\s+/g, " ");
      if (normalized) rules.push({ selector: normalized, body });
    }
  }
  return rules;
}

function declarationsFor(css: string, selector: string): string {
  return parseRules(css)
    .filter((rule) => rule.selector === selector)
    .map((rule) => rule.body)
    .join("\n");
}

const EDITABLE_SELECTORS = ["input", "textarea", '[contenteditable="true"]', ".selectable"];

function expectNonSelectableUi(css: string): void {
  const body = declarationsFor(css, "body");
  expect(body).toMatch(/user-select:\s*none;/);
  expect(body).toMatch(/-webkit-user-select:\s*none;/);

  for (const selector of EDITABLE_SELECTORS) {
    const block = declarationsFor(css, selector);
    expect(block, `expected a rule for ${selector}`).toMatch(/user-select:\s*text;/);
    expect(block, `expected a -webkit rule for ${selector}`).toMatch(
      /-webkit-user-select:\s*text;/,
    );
  }
}

describe("non-selectable desktop UI text", () => {
  const baseCss = rendererSrc("styles/base.css");
  const hudCss = rendererSrc("styles/hud.css");

  it("disables accidental UI text selection in the dashboard while keeping editable controls selectable", () => {
    expectNonSelectableUi(baseCss);
  });

  it("keeps the pop-out HUD UI non-selectable with the same editable-control exceptions", () => {
    expectNonSelectableUi(hudCss);
  });

  it("loads the shared styles in both renderer entry points", () => {
    const mainTs = rendererSrc("main.ts");
    const hudMainTs = rendererSrc("hud-main.ts");
    expect(mainTs).toContain('import "./styles/base.css";');
    expect(hudMainTs).toContain('import "./styles/hud.css";');
  });
});
