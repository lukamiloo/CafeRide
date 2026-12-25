import { describe, expect, it } from "vitest";
import { BIOMES } from "../../../src/game/pixel-trail/biomes";
import { NEON_ESPRESSO } from "../../../src/game/pixel-trail/biomes/neon-espresso";
import {
  drawHudCadeScene,
  HUD_CADE_HEIGHT,
  HUD_CADE_WIDTH,
} from "../../../src/game/pixel-trail/hud-scene";
import type { Ctx, VisualState } from "../../../src/game/pixel-trail/types";

interface FillRecord {
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  alpha: number;
}

class FakeCtx {
  fillStyle: string | CanvasGradient = "#000000";
  globalAlpha = 1;
  records: FillRecord[] = [];
  private readonly stack: number[] = [];

  clearRect(): void {
    // The scene clears the whole canvas (and resets the recorded frame).
    this.records = [];
    this.stack.length = 0;
    this.globalAlpha = 1;
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    // Mimic canvas clipping to the 192×88 bitmap so tests can assert bounds.
    const x0 = Math.max(0, Math.round(x));
    const y0 = Math.max(0, Math.round(y));
    const x1 = Math.min(HUD_CADE_WIDTH, Math.round(x + w));
    const y1 = Math.min(HUD_CADE_HEIGHT, Math.round(y + h));
    if (x1 <= x0 || y1 <= y0) return;
    this.records.push({
      x: x0,
      y: y0,
      w: x1 - x0,
      h: y1 - y0,
      color: String(this.fillStyle),
      alpha: this.globalAlpha,
    });
  }
  save(): void {
    this.stack.push(this.globalAlpha);
  }
  restore(): void {
    this.globalAlpha = this.stack.pop() ?? 1;
  }
  translate(): void {}
  rotate(): void {}
  scale(): void {}
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}
  fill(): void {}
}

const VISUAL: VisualState = {
  powerW: 180,
  powerNorm: 0.45,
  cadenceRpm: 88,
  cadenceNorm: 0.73,
  speedMps: 7.5,
  speedNorm: 0.5,
  heartRateBpm: 142,
  heartRateNorm: 0.68,
  pedalAngle: 1.2,
  wheelAngle: 4.4,
  moving: true,
  reducedMotion: false,
};

function render(biome: (typeof BIOMES)[number], scrollPx = 120, t = 1.5, reducedMotion = false) {
  const ctx = new FakeCtx();
  drawHudCadeScene(
    ctx as unknown as Ctx,
    biome,
    { ...VISUAL, reducedMotion },
    -1.5,
    scrollPx,
    t,
  );
  return ctx.records;
}

function colors(records: readonly FillRecord[]): Set<string> {
  return new Set(records.map((r) => r.color));
}

describe("drawHudCadeScene biome backdrops", () => {
  const allBiomes = [...BIOMES, NEON_ESPRESSO];

  it("keeps the 192×88 logical canvas contract", () => {
    expect(HUD_CADE_WIDTH).toBe(192);
    expect(HUD_CADE_HEIGHT).toBe(88);
  });

  it("draws a distinct biome backdrop for every biome without errors", () => {
    const signatures = new Set<string>();
    for (const biome of allBiomes) {
      const records = render(biome);
      expect(records.length, biome.id).toBeGreaterThan(100);
      // Everything stays inside the logical canvas.
      for (const r of records) {
        expect(r.x, `${biome.id} x`).toBeGreaterThanOrEqual(0);
        expect(r.y, `${biome.id} y`).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w, `${biome.id} right`).toBeLessThanOrEqual(HUD_CADE_WIDTH);
        expect(r.y + r.h, `${biome.id} bottom`).toBeLessThanOrEqual(HUD_CADE_HEIGHT);
      }
      signatures.add([...colors(records)].sort().join(","));
    }
    // Every biome paints its own palette/silhouettes, not one shared scene.
    expect(signatures.size).toBe(allBiomes.length);
  });

  it("paints the signature backdrop colors per biome", () => {
    const expected: Record<string, string[]> = {
      brew: ["#dfe9f2", "#fb7185", "#ffe7a3"],
      city: ["#fff1c9", "#2b405c", "#f6d38c"],
      pine: ["#3d7188", "#133a35", "#1b4a43"],
      forest: ["#4f3a30", "#3d8270", "#d0ead6"],
      alpine: ["#ffffff", "#6f93b8", "#bfd6ea"],
      aurora: ["#b7f7ef", "#1b3d57", "#f4faff"],
      toronto: ["#e0564b", "#8fd0e3", "#9fb0c4"],
      vancouver: ["#f8fbfd", "#8aa9a1", "#cfe1ef"],
      montreal: ["#fff6d6", "#b9a892", "#8fae9e"],
      flatlands: ["#dfe3d8", "#c9bfb0", "#d3dfc7"],
      neon: ["#4fd1c5", "#fb7185"],
    };
    for (const biome of allBiomes) {
      const seen = colors(render(biome));
      for (const color of expected[biome.id] ?? []) {
        expect(seen.has(color), `${biome.id} should draw ${color}`).toBe(true);
      }
    }
  });

  it("keeps reduced-motion frames static across animation time", () => {
    for (const biome of allBiomes) {
      const a = render(biome, 150, 0, true);
      const b = render(biome, 150, 4.2, true);
      expect(b, biome.id).toEqual(a);
    }
        // Time-animated biomes do react to animation time when motion is allowed.
    expect(render(NEON_ESPRESSO, 150, 0)).not.toEqual(render(NEON_ESPRESSO, 150, 4.2));
  });
});
