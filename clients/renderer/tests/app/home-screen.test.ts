// Home screen contracts: centered five-card menu layout, arcade typography/
// motion CSS rules and the deterministic Pixel Trail attract-mode backdrop
// (real trail catalog, rider appearance, crossfade schedule and reduced-motion
// freeze). Canvas rendering is exercised against a recording 2D context.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_APPEARANCE,
  type RiderAppearance,
} from "../../../desktop/electron/appearance-contract";
import type { Ctx } from "../../src/game/pixel-trail/types";
import { TRAILS } from "../../src/game/pixel-trail/trails";
import {
  drawHomeBackdrop,
  HOME_BG_HEIGHT,
  HOME_BG_WIDTH,
  HOME_REEL_FADE_S,
  HOME_REEL_ORDER,
  HOME_REEL_SEGMENT_S,
  HOME_REEL_SPEED_MPS,
  homeReelFrame,
  homeReelStartM,
} from "../../src/screens/home-backdrop";
import { pixelWordmarkSvg } from "../../src/screens/home-wordmark";

const here = path.dirname(fileURLToPath(import.meta.url));
const rendererSrc = (relative: string): string =>
  readFileSync(path.resolve(here, "../../src", relative), "utf8");

const CUSTOM: RiderAppearance = {
  version: 1,
  rider: { jersey: "#112233", helmet: "#445566", shorts: "#778899" },
  bike: { frame: "#aabbcc", accent: "#ddeeff", wheels: "#123456" },
};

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

function ruleBody(source: string, selector: string): string {
  const index = source.indexOf(selector);
  expect(index, `missing CSS rule for ${selector}`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", index);
  const end = source.indexOf("}", open + 1);
  return source.slice(open + 1, end);
}

class RecordingCtx {
  fillStyle = "#000000";
  globalAlpha = 1;
  font = "";
  textAlign = "left";
  textBaseline = "alphabetic";
  imageSmoothingEnabled = true;
  readonly colors = new Set<string>();
  readonly ops: string[] = [];
  private readonly alphaStack: number[] = [];

  save(): void {
    this.alphaStack.push(this.globalAlpha);
  }
  restore(): void {
    this.globalAlpha = this.alphaStack.pop() ?? 1;
  }
  translate(x: number, y: number): void {
    this.ops.push(`translate:${x.toFixed(1)},${y.toFixed(1)}`);
  }
  rotate(angle: number): void {
    this.ops.push(`rotate:${angle.toFixed(3)}`);
  }
  scale(x: number, y: number): void {
    this.ops.push(`scale:${x.toFixed(2)},${y.toFixed(2)}`);
  }
  clearRect(x: number, y: number, w: number, h: number): void {
    this.ops.push(`clear:${x},${y},${w},${h}`);
  }
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}
  fill(): void {}
  measureText(text: string): { width: number } {
    return { width: text.length * 5 };
  }
  fillText(text: string, x: number, y: number): void {
    this.colors.add(String(this.fillStyle));
    this.ops.push(`text:${text}@${x.toFixed(1)},${y.toFixed(1)}:${String(this.fillStyle)}`);
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    const color = String(this.fillStyle);
    this.colors.add(color);
    this.ops.push(`rect:${Math.round(x)},${Math.round(y)},${w},${h}:${color}`);
  }
  drawImage(image: unknown): void {
    const buffer = image as { readonly tag?: string };
    this.ops.push(
      `drawImage:${buffer.tag ?? "?"}:${this.globalAlpha.toFixed(2)}`,
    );
  }
}

function fakeCanvas(tag: string): {
  canvas: HTMLCanvasElement;
  ctx: RecordingCtx;
} {
  const ctx = new RecordingCtx();
  const canvas = {
    tag,
    width: HOME_BG_WIDTH,
    height: HOME_BG_HEIGHT,
    getContext: () => ctx,
  } as unknown as HTMLCanvasElement;
  return { canvas, ctx };
}

describe("Home attract reel schedule", () => {
  it("uses every offered trail and visits every biome in a round-robin order", () => {
    expect(HOME_REEL_ORDER.map((trail) => trail.id).sort()).toEqual(
      TRAILS.map((trail) => trail.id).sort(),
    );
    expect(new Set(HOME_REEL_ORDER.map((trail) => trail.biome.id))).toEqual(
      new Set(TRAILS.map((trail) => trail.biome.id)),
    );
    for (let i = 1; i < HOME_REEL_ORDER.length; i++) {
      expect(HOME_REEL_ORDER[i]!.biome.id).not.toBe(HOME_REEL_ORDER[i - 1]!.biome.id);
    }
    expect(
      HOME_REEL_ORDER.filter((trail) => trail.biome.id === "alpine")
        .map((trail) => trail.id)
        .sort(),
    ).toEqual(["mount-neverest", "mount-sometimesest"]);
  });

  it("keeps every clip's travel inside its trail with margin for the fade pre-roll", () => {
    for (let i = 0; i < HOME_REEL_ORDER.length; i++) {
      const trail = HOME_REEL_ORDER[i]!;
      const startM = homeReelStartM(trail, i);
      expect(startM).toBeGreaterThan(HOME_REEL_FADE_S * HOME_REEL_SPEED_MPS);
      expect(startM + HOME_REEL_SEGMENT_S * HOME_REEL_SPEED_MPS).toBeLessThan(
        trail.distanceM,
      );
    }
  });

  it("cycles clips deterministically and crossfades into the next trail", () => {
    const first = homeReelFrame(0, false);
    expect(first.index).toBe(0);
    expect(first.count).toBe(HOME_REEL_ORDER.length);
    expect(first.trail).toBe(HOME_REEL_ORDER[0]);
    expect(first.segmentT).toBe(0);
    expect(first.fade).toBe(0);

    const next = homeReelFrame(HOME_REEL_SEGMENT_S, false);
    expect(next.index).toBe(1);
    expect(next.trail).toBe(HOME_REEL_ORDER[1]);
    expect(next.segmentT).toBe(0);
    expect(next.fade).toBe(0);

    const midFade = homeReelFrame(
      HOME_REEL_SEGMENT_S - HOME_REEL_FADE_S / 2,
      false,
    );
    expect(midFade.index).toBe(0);
    expect(midFade.nextTrail).toBe(HOME_REEL_ORDER[1]);
    expect(midFade.fade).toBeCloseTo(0.5, 5);
    expect(midFade.nextSegmentT).toBeLessThan(0);

    const wrapped = homeReelFrame(
      HOME_REEL_SEGMENT_S * HOME_REEL_ORDER.length,
      false,
    );
    expect(wrapped.index).toBe(0);
    expect(wrapped.trail).toBe(HOME_REEL_ORDER[0]);
    expect(wrapped.fade).toBe(0);
  });

  it("freezes a single representative frame independent of time under reduced motion", () => {
    const a = homeReelFrame(0.1, true);
    const b = homeReelFrame(987.6, true);
    expect(b).toEqual(a);
    expect(a.index).toBe(0);
    expect(a.trail).toBe(HOME_REEL_ORDER[0]);
    expect(a.fade).toBe(0);
  });
});

describe("Home attract reel rendering", () => {
  it("draws real Pixel Trail scenes with the rider's saved appearance", () => {
    const ctx = new RecordingCtx();
    const frame = drawHomeBackdrop(ctx as unknown as Ctx, 1.2, false, CUSTOM);
    expect(frame.trail).toBe(HOME_REEL_ORDER[0]);
    expect(frame.fade).toBe(0);
    for (const color of [
      CUSTOM.rider.jersey,
      CUSTOM.rider.helmet,
      CUSTOM.rider.shorts,
      CUSTOM.bike.frame,
      CUSTOM.bike.accent,
      CUSTOM.bike.wheels,
    ]) {
      expect(ctx.colors.has(color), `missing ${color}`).toBe(true);
    }
    // The default jersey colour is supplied by normalized defaults when omitted.
    expect(DEFAULT_APPEARANCE.rider.jersey).toBe("#f6c85f");
  });

  it("crossfades the next trail over the current clip when a buffer is provided", () => {
    const ctx = new RecordingCtx();
    const { canvas, ctx: bufferCtx } = fakeCanvas("scratch");
    const t = HOME_REEL_SEGMENT_S - HOME_REEL_FADE_S / 2;
    const frame = drawHomeBackdrop(
      ctx as unknown as Ctx,
      t,
      false,
      CUSTOM,
      canvas,
    );
    expect(frame.nextTrail).toBe(HOME_REEL_ORDER[1]);
    expect(bufferCtx.colors.has(CUSTOM.rider.jersey)).toBe(true);
    expect(ctx.ops).toContain("drawImage:scratch:0.50");
    expect(ctx.globalAlpha).toBe(1);
  });

  it("paints an identical frozen frame at any time when reduced motion is on", () => {
    const a = new RecordingCtx();
    const b = new RecordingCtx();
    drawHomeBackdrop(a as unknown as Ctx, 0.1, true, CUSTOM);
    drawHomeBackdrop(b as unknown as Ctx, 512.3, true, CUSTOM);
    expect(b.ops).toEqual(a.ops);
    expect(a.colors.has(CUSTOM.rider.jersey)).toBe(true);
  });
});

describe("Home screen source + styling contracts", () => {
  const homeTs = rendererSrc("screens/home.ts");
  const homeCss = rendererSrc("styles/home.css");
  const backdropTs = rendererSrc("screens/home-backdrop.ts");
  const wordmarkTs = rendererSrc("screens/home-wordmark.ts");

  it("reuses the shared Pixel Trail renderer/catalog and honors preferences + lifecycle", () => {
    expect(backdropTs).toContain('from "../game/pixel-trail/renderer"');
    expect(backdropTs).toContain("drawScene(");
    expect(backdropTs).toContain('from "../game/pixel-trail/trails"');
    expect(backdropTs).toContain("TRAILS");
    expect(backdropTs).not.toContain("Math.random");
    expect(backdropTs).not.toContain("Date.now");
    expect(backdropTs).not.toContain("performance.now");

    expect(homeTs).toContain("drawHomeBackdrop(");
    expect(homeTs).toContain("this.appearance = prefs.appearance");
    expect(homeTs).toContain('from "../app/motion"');
    expect(homeTs).toContain("currentReducedMotion()");
    expect(homeTs).toContain("watchReducedMotion(");
    expect(homeTs).not.toContain('matchMedia("(prefers-reduced-motion: reduce)")');
    expect(homeTs).toContain("if (this.reducedMotion) return;");
    expect(homeTs).toContain("this.visible = false;");
    expect(homeTs).toContain("this.visible = true;");
    expect(homeTs).toContain('document.addEventListener("visibilitychange", onVisibilityChange)');
    expect(homeTs).toContain("this.stopBackdrop();");
    expect(homeTs).toContain("pixelWordmarkSvg()");
    expect(homeTs).toContain("Indoor cycling, freshly brewed");
    expect(homeTs).toContain("Spin, sip, repeat.");
    expect(homeTs).not.toContain("home-reel");
  });

  it("uses a custom pixel wordmark title and simpler Cade logo without a reel caption", () => {
    const screen = ruleBody(homeCss, ".screen-home {");
    expect(screen).toContain("--home-pixel-font:");
    expect(screen).not.toContain("--home-title-font:");
    expect(homeTs).toContain("pixelWordmarkSvg()");
    expect(homeTs).toContain('<span class="home-title-sr">CafeRide</span>');
    expect(wordmarkTs).toContain("CAFERIDE");
    expect(wordmarkTs).toContain('R: ["####.", "#...#", "#...#", "####.", "#.#..", "#..#.", "#...#"]');
    expect(wordmarkTs).not.toMatch(/@font-face|@import|https?:\/\//);
    const svg = pixelWordmarkSvg();
    expect(svg).toContain('class="home-wordmark-svg"');
    expect(svg).toContain('fill="#f1e4cf"');
    expect(svg).toContain('fill="#f6c85f"');
    expect(svg.match(/<path /g)?.length).toBe(4);
    expect(homeCss).not.toContain(".home-reel");
    const title = ruleBody(homeCss, ".home-wordmark-svg {");
    expect(title).toContain("width: clamp(");
    expect(ruleBody(homeCss, ".home-title {")).toContain("margin: 0;");
    expect(ruleBody(homeCss, ".home-title-sr {")).toContain("clip-path: inset(50%);");
    const tagline = ruleBody(homeCss, ".home-tagline {");
    expect(tagline).toContain("font-family: var(--home-pixel-font);");
    expect(tagline).toContain("text-transform: uppercase;");
    const kicker = ruleBody(homeCss, ".home-kicker {");
    expect(kicker).toContain("font-family: var(--home-pixel-font);");
    const cardTitle = ruleBody(homeCss, ".card-title {");
    expect(cardTitle).toContain("font-family: var(--home-pixel-font);");
    expect(cardTitle).toContain("text-transform: uppercase;");
    expect(homeCss).not.toMatch(/@import|https?:\/\/|url\(/);
    expect(ruleBody(homeCss, ".home-bg {")).toContain("image-rendering: pixelated;");
    // Cade logo stands on its own: no tile background, border, glow or shadow box.
    const cade = ruleBody(homeCss, ".home-cade {");
    expect(cade).not.toMatch(/background|border|box-shadow|border-radius/);
    expect(homeCss).not.toContain(".home-cade::after");
  });

  it("centers Settings + Friends at the same card width and stacks cleanly on narrow screens", () => {
    expect(ruleBody(homeCss, ".home-cards {")).toContain(
      "grid-template-columns: repeat(6, minmax(0, 1fr));",
    );
    expect(ruleBody(homeCss, ".home-card {")).toContain("grid-column: span 2;");
    expect(homeCss).toContain(".home-card:nth-child(4) { grid-column: 2 / span 2; }");
    expect(homeCss).toContain(".home-card:nth-child(5) { grid-column: 4 / span 2; }");
    const mobile = atRuleBody(homeCss, "@media (max-width: 760px)");
    expect(mobile).toContain(".home-cards { grid-template-columns: 1fr; max-width: 25rem; }");
    expect(mobile).toContain(
      ".home-card, .home-card:nth-child(4), .home-card:nth-child(5) { grid-column: auto; }",
    );
    // Arrow stays vertically centered on the row layout when hover is disabled.
    expect(homeCss).toContain(
      "@media (max-width: 760px) and (prefers-reduced-motion: reduce)",
    );
    expect(atRuleBody(homeCss, "@media (max-width: 760px) and (prefers-reduced-motion: reduce)")).toContain(
      ".home-card:hover .card-arrow { transform: translateY(-50%); }",
    );
  });

  it("disables Home transitions and hover motion under prefers-reduced-motion and the manual override", () => {
    const reduced = atRuleBody(homeCss, "@media (prefers-reduced-motion: reduce)");
    expect(reduced).toContain(".home-card, .card-icon, .card-arrow { transition: none; }");
    expect(reduced).toContain(".home-card:hover { transform: none; }");
    expect(reduced).toContain(".home-card:hover .card-icon { transform: none; }");
    expect(reduced).toContain(".home-card:hover .card-arrow { transform: none; }");
    expect(homeCss).toContain('html[data-motion="reduce"] .home-card:hover { transform: none; }');
    expect(homeCss).toContain(
      'html[data-motion="reduce"] .home-card:hover .card-icon { transform: none; }',
    );
  });
});
