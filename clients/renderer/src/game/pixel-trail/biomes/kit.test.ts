import { describe, expect, it } from "vitest";
import type { BiomeElement, Ctx } from "../types";
import { pickBiomeElement, pixelWordWidth } from "./kit";

const noop = (_ctx: Ctx, _x: number, _base: number, _variant: number): void => {};

function element(id: string, weights: number[]): BiomeElement {
  return { id, weights, draw: noop };
}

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

  it("measures pixel word widths for signage", () => {
    expect(pixelWordWidth("")).toBe(0);
    expect(pixelWordWidth("A", 1)).toBe(4);
    expect(pixelWordWidth("AB", 1)).toBe(9);
    expect(pixelWordWidth("TORONTO", 2)).toBe(7 * 5 * 2 - 2);
  });
});
