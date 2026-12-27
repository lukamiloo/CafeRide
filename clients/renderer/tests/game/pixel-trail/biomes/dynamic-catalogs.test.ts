import { describe, expect, it } from "vitest";
import { BIOMES } from "../../../../src/game/pixel-trail/biomes";
import { animTime } from "../../../../src/game/pixel-trail/biomes/kit";
import { TRAILS } from "../../../../src/game/pixel-trail/trails";
import type {
  Biome,
  BiomeElement,
  Ctx,
  ElementAnim,
} from "../../../../src/game/pixel-trail/types";

// Recording canvas stand-in: every fillRect / save / translate / ... call and
// every style assignment is captured in order, so rendering the same element
// with different animation contexts can be compared byte-for-byte without a
// DOM canvas (node vitest has no 2D context).
function recordingCtx(): { ctx: Ctx; calls: unknown[] } {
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

function recordElement(
  el: BiomeElement,
  variant: number,
  anim: ElementAnim | undefined,
): unknown[] {
  const { ctx, calls } = recordingCtx();
  // The renderer hands elements the effective anim; reduced-motion scenes get
  // none. Elements reading animTime(anim) therefore land on t = 0.
  el.draw(ctx, 0, 0, variant, anim && !anim.reducedMotion ? anim : undefined);
  return calls;
}

function recordDraw(el: BiomeElement, variant: number, anim: ElementAnim | undefined): unknown[] {
  const { ctx, calls } = recordingCtx();
  // Mirrors the catalog closures, which always call animTime(anim) on the
  // fifth argument: reduced motion / missing anim both evaluate to t = 0.
  el.draw(ctx, 0, 0, variant, anim);
  return calls;
}

const SAMPLE_TIMES = [0.8, 1.7, 2.6, 3.9] as const;

function isDynamic(el: BiomeElement): boolean {
  for (let variant = 0; variant < 4; variant++) {
    const rest = recordElement(el, variant, undefined);
    for (const t of SAMPLE_TIMES) {
      const moving = recordElement(el, variant, { t, scrollPx: 0, reducedMotion: false });
      if (JSON.stringify(moving) !== JSON.stringify(rest)) return true;
    }
  }
  return false;
}

// New non-building / living additions shipped per biome. The first group are
// clearly dynamic (time-animated); static additions are listed separately.
const DYNAMIC_ADDITIONS: Record<string, readonly string[]> = {
  brew: ["crab", "gulls", "beach_ball", "kite", "beach_dog"],
  city: [
    "double_decker",
    "black_cab",
    "tube_station",
    "telephone_box",
    "royal_guard",
    "london_pigeons",
    "thames_swan",
    "thames_barge",
    "bus_stop",
    "street_musician",
  ],
  pine: ["deer", "rabbit", "woodpecker", "butterfly", "campfire"],
  aurora: ["snowy_owl", "arctic_fox", "skier", "snow_lantern"],
  toronto: ["raccoon", "canada_geese", "hockey_net", "cyclist"],
  vancouver: ["orca", "sea_kayaker", "harbor_seal", "seaplane"],
  montreal: ["jazz_musician", "pigeon_flock", "caleche", "squirrel", "river_ferry"],
  forest: ["deer", "owl", "squirrel", "woodpecker", "butterflies", "falling_leaves"],
  alpine: [
    "mountain_goat",
    "golden_eagle",
    "alpine_skier",
    "snow_hare",
    "route_flags",
    "marmot_friend",
  ],
  flatlands: ["tractor", "pumpjack", "crop_duster", "farm_dog", "laundry_line"],
};

// Elements that were already in the catalog and became dynamic in this pass.
const UPGRADED_DYNAMIC: Record<string, readonly string[]> = {
  flatlands: ["wind_turbine", "grazing_cow", "tumbleweed"],
};

const biomeById = (id: string): Biome => {
  const biome = BIOMES.find((b) => b.id === id);
  if (!biome) throw new Error(`missing biome ${id}`);
  return biome;
};

describe("gameplay element catalogs are rich, animated and reduced-motion safe", () => {
  it("every active biome ships at least 14 elements (10 biome themes, 18 routes)", () => {
    expect(BIOMES).toHaveLength(10);
    expect(TRAILS).toHaveLength(18);
    for (const biome of BIOMES) {
      expect(biome.elements.length).toBeGreaterThanOrEqual(14);
      const ids = biome.elements.map((el) => el.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("every active biome adds several non-building/dynamic elements with working anim", () => {
    for (const biome of BIOMES) {
      const expected = DYNAMIC_ADDITIONS[biome.id];
      expect(expected, `expected additions for biome ${biome.id}`).toBeDefined();
      expect(expected!.length).toBeGreaterThanOrEqual(4);
      for (const id of [...expected!, ...(UPGRADED_DYNAMIC[biome.id] ?? [])]) {
        const el = biome.elements.find((item) => item.id === id);
        expect(el, `${biome.id} catalog includes ${id}`).toBeDefined();
        expect(isDynamic(el!), `${biome.id} element ${id} animates over time`).toBe(true);
      }
    }
  });

  it("only intended animated elements read the clock; static scenery stays rock-solid", () => {
    for (const biome of BIOMES) {
      const intended = new Set([
        ...(DYNAMIC_ADDITIONS[biome.id] ?? []),
        ...(UPGRADED_DYNAMIC[biome.id] ?? []),
      ]);
      for (const el of biome.elements) {
        if (intended.has(el.id)) {
          // Intentionally animated cast members (animals, vehicles, flags,
          // beach ball, tumbleweed, etc.) still move over time.
          expect(isDynamic(el), `${biome.id}/${el.id} keeps its intended animation`).toBe(true);
          continue;
        }
        // Every other roadside element is static scenery: it must never react
        // to the animation clock in any variant. Its only vertical motion is
        // recovering the world-anchored terrain while scrolling.
        for (let variant = 0; variant < 4; variant++) {
          const rest = recordElement(el, variant, undefined);
          for (const t of SAMPLE_TIMES) {
            expect(
              recordElement(el, variant, { t, scrollPx: 120, reducedMotion: false }),
              `${biome.id}/${el.id} variant ${variant} stays static`,
            ).toEqual(rest);
          }
        }
      }
    }
  });

  it("draws every element in every variant without crashing, at rest and under motion", () => {
    for (const biome of BIOMES) {
      for (const el of biome.elements) {
        for (let variant = 0; variant < 4; variant++) {
          expect(() => recordDraw(el, variant, undefined)).not.toThrow();
          expect(() =>
            recordDraw(el, variant, { t: 1.3, scrollPx: 0, reducedMotion: false }),
          ).not.toThrow();
          expect(() =>
            recordDraw(el, variant, { t: 1.3, scrollPx: 0, reducedMotion: true }),
          ).not.toThrow();
        }
      }
    }
  });

  it("freezes every animated element to its rest pose under reduced motion", () => {
    for (const biome of BIOMES) {
      for (const el of biome.elements) {
        for (const variant of [0, 1]) {
          const rest = recordDraw(el, variant, undefined);
          for (const t of SAMPLE_TIMES) {
            const frozen = recordDraw(el, variant, { t, scrollPx: 0, reducedMotion: true });
            expect(
              JSON.stringify(frozen),
              `${biome.id}/${el.id} reduced motion holds rest pose`,
            ).toBe(JSON.stringify(rest));
          }
          // animTime is the single gate used by catalog closures.
          expect(animTime({ t: 4, scrollPx: 0, reducedMotion: true })).toBe(0);
        }
      }
    }
  });

  it("animation is deterministic: identical anim contexts paint identical frames", () => {
    const anim: ElementAnim = { t: 2.2, scrollPx: 120, reducedMotion: false };
    for (const biome of BIOMES) {
      for (const el of biome.elements) {
        expect(JSON.stringify(recordDraw(el, 1, anim))).toBe(
          JSON.stringify(recordDraw(el, 1, anim)),
        );
      }
    }
  });
});

describe("animated backdrops (London + all biomes)", () => {
  it("London's backdrop animates its landmarks over time and freezes for reduced motion", () => {
    const london = biomeById("city");
    const render = (t: number | undefined, reduced?: boolean): string => {
      const { ctx, calls } = recordingCtx();
      london.drawFar(ctx, 140, 114, t, reduced);
      return JSON.stringify(calls);
    };
    const rest = render(undefined);
    expect(render(0, false)).toBe(rest);
    expect(render(0, true)).toBe(rest);
    // The London Eye, Big Ben's hands, the buses/cabs on the embankment and
    // the Thames ripples all move with time.
    expect(render(2.6, false)).not.toBe(rest);
    expect(render(5.1, false)).not.toBe(render(2.6, false));
    // Reduced motion freezes the backdrop at its rest pose for any t.
    expect(render(2.6, true)).toBe(rest);
    expect(render(5.1, true)).toBe(rest);
  });

  it("every biome backdrop still accepts the legacy 3-arg call plus anim args", () => {
    for (const biome of BIOMES) {
      const legacy = recordingCtx();
      expect(() => biome.drawFar(legacy.ctx, 80, 114)).not.toThrow();
      const animated = recordingCtx();
      expect(() => biome.drawFar(animated.ctx, 80, 114, 1.7, false)).not.toThrow();
      const frozen = recordingCtx();
      expect(() => biome.drawFar(frozen.ctx, 80, 114, 1.7, true)).not.toThrow();
      // Existing 3-arg backdrops remain valid; animated ones hold their rest
      // pose for reduced motion and for the legacy call.
      expect(JSON.stringify(legacy.calls)).toBe(JSON.stringify(frozen.calls));
    }
  });
});
