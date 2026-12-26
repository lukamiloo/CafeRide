import { describe, expect, it } from "vitest";
import type {
  Biome,
  BiomeElement,
  Ctx,
  ElementAnim,
} from "../../../../src/game/pixel-trail/types";
import {
  animTime,
  drawBiomeElement,
  drawBiomeProp,
  effectiveAnim,
  pickBiomeElement,
  pixelWordWidth,
} from "../../../../src/game/pixel-trail/biomes/kit";

const noop = (_ctx: Ctx, _x: number, _base: number, _variant: number): void => {};

function element(id: string, weights: number[]): BiomeElement {
  return { id, weights, draw: noop };
}

function fakeCtx(): { ctx: Ctx; calls: unknown[] } {
  const calls: unknown[] = [];
  const target: Record<string, unknown> = {};
  const ctx = new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop as string];
      if (typeof prop === "string" && !["fillStyle", "font", "globalAlpha"].includes(prop)) {
        return (...args: unknown[]) => {
          calls.push([prop, ...args]);
          return { width: 8 };
        };
      }
      return undefined;
    },
    set(t, prop, value) {
      t[prop as string] = value;
      calls.push(["set", prop, value]);
      return true;
    },
  }) as unknown as Ctx;
  return { ctx, calls };
}

function fakeBiome(elements: BiomeElement[]): Biome {
  return { elements } as unknown as Biome;
}

const MOTION: ElementAnim = { t: 2.5, scrollPx: 42, reducedMotion: false };
const FROZEN: ElementAnim = { t: 2.5, scrollPx: 42, reducedMotion: true };

describe("biome element catalog selection", () => {
  it("picks deterministically with variants 0..3", () => {
    const els = [element("a", [1]), element("b", [1]), element("c", [1]), element("d", [1])];
    const a = pickBiomeElement(els, 0, 42);
    expect(pickBiomeElement(els, 0, 42)).toEqual(a);
    expect(a).not.toBeNull();
    for (let zone = 0; zone < 5; zone++) {
      for (let index = 0; index < 60; index++) {
        const picked = pickBiomeElement(els, zone, index);
        expect(picked).not.toBeNull();
        expect(picked?.variant).toBeGreaterThanOrEqual(0);
        expect(picked?.variant).toBeLessThanOrEqual(3);
        expect(Number.isInteger(picked?.variant)).toBe(true);
      }
    }
  });

  it("honours per-zone weights and wraps zones past the weight list", () => {
    const els = [element("flat", [0, 100]), element("climb", [100, 0])];
    for (let i = 0; i < 40; i++) {
      expect(pickBiomeElement(els, 0, i)?.element.id).toBe("climb");
      expect(pickBiomeElement(els, 1, i)?.element.id).toBe("flat");
      // Zone 2 wraps to zone 0 weights, zone 3 to zone 1.
      expect(pickBiomeElement(els, 2, i)?.element.id).toBe("climb");
      expect(pickBiomeElement(els, 3, i)?.element.id).toBe("flat");
    }
  });

  it("gives every weighted element a chance to appear and falls back safely", () => {
    const els = [element("a", [1]), element("b", [1]), element("c", [1]), element("d", [1])];
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const picked = pickBiomeElement(els, 0, i);
      if (picked) seen.add(picked.element.id);
    }
    expect([...seen].sort()).toEqual(["a", "b", "c", "d"]);

    expect(pickBiomeElement([], 0, 0)).toBeNull();
    const zero = [element("z", [0, 0]), element("y", [0, 0])];
    expect(pickBiomeElement(zero, 0, 0)?.element.id).toBe("z");
    const single = [element("only", [0])];
    expect(pickBiomeElement(single, 3, 7)?.element.id).toBe("only");
  });

  it("excludes start-only elements from the repeating scatter pick", () => {
    const startSign: BiomeElement = {
      id: "city-sign",
      weights: [100, 100],
      placement: "start",
      draw: noop,
    };
    const tree = element("tree", [1, 1]);
    const rock = element("rock", [1, 1]);
    for (let zone = 0; zone < 4; zone++) {
      for (let i = 0; i < 80; i++) {
        const picked = pickBiomeElement([startSign, tree, rock], zone, i);
        expect(picked?.element.id).not.toBe("city-sign");
        expect(["tree", "rock"]).toContain(picked?.element.id);
      }
    }
    // A catalog containing only start elements has nothing to scatter.
    expect(pickBiomeElement([startSign], 0, 0)).toBeNull();
    // Explicit scatter placement behaves like the default.
    const explicit = { ...tree, placement: "scatter" as const };
    const onlyStartAndExplicit = [startSign, explicit];
    for (let i = 0; i < 30; i++) {
      expect(pickBiomeElement(onlyStartAndExplicit, 0, i)?.element.id).toBe("tree");
    }
  });

  it("measures pixel word widths for signage", () => {
    expect(pixelWordWidth("")).toBe(0);
    expect(pixelWordWidth("A", 1)).toBe(4);
    expect(pixelWordWidth("AB", 1)).toBe(9);
    expect(pixelWordWidth("TORONTO", 2)).toBe(7 * 5 * 2 - 2);
  });
});

describe("biome element animation context plumbing", () => {
  it("animTime freezes to zero without an anim or under reduced motion", () => {
    expect(animTime(undefined)).toBe(0);
    expect(animTime(MOTION)).toBe(2.5);
    expect(animTime(FROZEN)).toBe(0);
    expect(animTime({ t: -3, scrollPx: 0, reducedMotion: false })).toBe(-3);
    expect(effectiveAnim(undefined)).toBeUndefined();
    expect(effectiveAnim(MOTION)).toBe(MOTION);
    // Reduced motion drops the context entirely so elements paint rest poses.
    expect(effectiveAnim(FROZEN)).toBeUndefined();
  });

  it("drawBiomeProp forwards the anim context (5th arg) to the picked element", () => {
    const seen: Array<ElementAnim | undefined> = [];
    const animated: BiomeElement = {
      id: "flag",
      weights: [1],
      draw: (ctx, x, base, variant, anim) => {
        seen.push(anim);
        void ctx;
        void x;
        void base;
        void variant;
      },
    };
    const biome = fakeBiome([animated]);
    const { ctx } = fakeCtx();

    // Static / preview call (no anim): element receives undefined -> rest pose.
    drawBiomeProp(ctx, biome, 3, 0);
    expect(seen[0]).toBeUndefined();
    // Animated scene: the same context object reaches the element painter.
    drawBiomeProp(ctx, biome, 3, 0, MOTION);
    expect(seen[1]).toBe(MOTION);
    // Reduced motion: no anim context reaches the element (frozen rest pose).
    drawBiomeProp(ctx, biome, 3, 0, FROZEN);
    expect(seen[2]).toBeUndefined();
    // Backwards compatible: a 4-arg element still draws with the anim around.
    const legacy: BiomeElement = { id: "tree", weights: [1], draw: noop };
    expect(() => drawBiomeProp(ctx, fakeBiome([legacy]), 1, 0, MOTION)).not.toThrow();
  });

  it("drawBiomeElement resolves by id, falls back, and forwards anim", () => {
    const seen: Array<[string, number, number, number, ElementAnim | undefined]> = [];
    const make = (id: string): BiomeElement => ({
      id,
      weights: [1],
      draw: (_ctx, x, base, variant, anim) => {
        seen.push([id, x, base, variant, anim]);
      },
    });
    const biome = fakeBiome([make("tree"), make("london-sign")]);
    const { ctx } = fakeCtx();

    drawBiomeElement(ctx, biome, "london-sign", 10, 20, 2, 0, MOTION);
    expect(seen[0]).toEqual(["london-sign", 10, 20, 2, MOTION]);
    // Ghost id falls back to the catalog index (used by curated scenes).
    drawBiomeElement(ctx, biome, "missing", 0, 0, 0, 1, FROZEN);
    expect(seen[1]).toEqual(["london-sign", 0, 0, 0, undefined]);
    // Omitting anim keeps static callers deterministic.
    drawBiomeElement(ctx, biome, "tree", 1, 2);
    expect(seen[2]).toEqual(["tree", 1, 2, 0, undefined]);
  });
});
