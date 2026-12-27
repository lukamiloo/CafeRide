import { describe, expect, it } from "vitest";
import { ALPINE_BIOME } from "../../../../../src/game/pixel-trail/biomes/alpine";
import { describeBiomeContract } from "../biome-contract";

describeBiomeContract(ALPINE_BIOME, {
  id: "alpine",
  name: "High Alpine",
});

describe("Alpine welcome catalog additions", () => {
  const WELCOME = ["wildflower_meadow", "picnic_table", "cozy_chalet", "marmot_friend"];

  it("ships sunny, rider-friendly props with five-zone weights", () => {
    for (const id of WELCOME) {
      const el = ALPINE_BIOME.elements.find((item) => item.id === id);
      expect(el, `alpine catalog includes ${id}`).toBeDefined();
      expect(el!.weights).toHaveLength(5);
      // Early meadow/warm-up zones lean into the welcoming props.
      expect(el!.weights[0]!).toBeGreaterThan(0);
      expect(el!.weights[1]!).toBeGreaterThan(0);
      expect(el!.placement ?? "scatter").toBe("scatter");
    }
  });

  it("keeps the harsh high-alpine props alongside the gentler additions", () => {
    const ids = ALPINE_BIOME.elements.map((el) => el.id);
    for (const id of [
      "switchback_sign",
      "refuge_hut",
      "avalanche_fence",
      "summit_sign",
      "ice_spire",
    ]) {
      expect(ids).toContain(id);
    }
  });
});
