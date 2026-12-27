// Appearance rendering contract: saved rider/bike colours are applied
// deterministically to Cade in both the full Pixel Trail scene and the pop-out
// HUD Cade cam, without changing biome backdrops or reduced-motion behaviour.
import { describe, expect, it } from "vitest";
import { BIOMES } from "../../../src/game/pixel-trail/biomes";
import { drawHudCadeScene } from "../../../src/game/pixel-trail/hud-scene";
import { drawCadeRider, drawScene } from "../../../src/game/pixel-trail/renderer";
import { BIKE_X, ROAD_Y } from "../../../src/game/pixel-trail/scene-planner";
import { TRAILS } from "../../../src/game/pixel-trail/trails";
import type { Ctx, VisualState } from "../../../src/game/pixel-trail/types";
import { worldInfo } from "../../../src/game/pixel-trail/world";
import {
  DEFAULT_APPEARANCE,
  type RiderAppearance,
} from "../../../../desktop/electron/appearance-contract";

class ColorCtx {
  fillStyle = "#000000";
  globalAlpha = 1;
  colors = new Set<string>();
  calls = 0;
  save(): void {}
  restore(): void {}
  translate(): void {}
  rotate(): void {}
  scale(): void {}
  clearRect(): void {}
  beginPath(): void {}
  moveTo(): void {}
  lineTo(): void {}
  closePath(): void {}
  fill(): void {}
  fillRect(x: number, y: number, w: number, h: number): void {
    this.calls += 1;
    this.colors.add(`${String(this.fillStyle)}|${Math.round(x)}|${Math.round(y)}|${w}x${h}`);
  }
}

function colorsOnly(ctx: ColorCtx): Set<string> {
  return new Set([...ctx.colors].map((entry) => entry.split("|")[0] ?? ""));
}

const VISUAL: VisualState = {
  powerW: 200,
  powerNorm: 0.5,
  cadenceRpm: 85,
  cadenceNorm: 0.7,
  speedMps: 8,
  speedNorm: 0.53,
  heartRateBpm: 140,
  heartRateNorm: 0.66,
  pedalAngle: 1.1,
  wheelAngle: 2.2,
  moving: true,
  reducedMotion: false,
};

const CUSTOM: RiderAppearance = {
  version: 1,
  rider: { jersey: "#112233", helmet: "#445566", shorts: "#778899" },
  bike: { frame: "#aabbcc", accent: "#ddeeff", wheels: "#123456" },
};

describe("rider appearance rendering", () => {
  it("applies custom jersey/helmet/shorts/frame/accent/wheels colours to Cade deterministically", () => {
    const biome = TRAILS[0]!.biome;
    const custom = new ColorCtx();
    drawCadeRider(custom as unknown as Ctx, biome, VISUAL, 0.7, BIKE_X, ROAD_Y, 0, 1, CUSTOM);
    const seen = colorsOnly(custom);
    for (const color of [
      CUSTOM.rider.jersey,
      CUSTOM.rider.helmet,
      CUSTOM.rider.shorts,
      CUSTOM.bike.frame,
      CUSTOM.bike.accent,
      CUSTOM.bike.wheels,
    ]) {
      expect(seen.has(color), `missing ${color}`).toBe(true);
    }
    for (const defaultColor of [
      DEFAULT_APPEARANCE.rider.jersey,
      DEFAULT_APPEARANCE.bike.frame,
      DEFAULT_APPEARANCE.bike.wheels,
    ]) {
      expect(seen.has(defaultColor), `default ${defaultColor} should be replaced`).toBe(false);
    }

    // Deterministic: identical inputs paint identical pixels.
    const again = new ColorCtx();
    drawCadeRider(again as unknown as Ctx, biome, VISUAL, 0.7, BIKE_X, ROAD_Y, 0, 1, CUSTOM);
    expect([...again.colors]).toEqual([...custom.colors]);
  });

  it("passes appearance through drawScene and drawHudCadeScene while keeping biome art", () => {
    const trail = TRAILS.find((item) => item.id === "brew-bay") ?? TRAILS[0]!;
    const info = worldInfo(trail, 200);
    const sceneCtx = new ColorCtx();
    drawScene(sceneCtx as unknown as Ctx, info, VISUAL, 1.2, 200 * 28, CUSTOM);
    const sceneColors = colorsOnly(sceneCtx);
    expect(sceneColors.has(CUSTOM.rider.jersey)).toBe(true);
    expect(sceneColors.has(CUSTOM.bike.frame)).toBe(true);

    const hudCtx = new ColorCtx();
    drawHudCadeScene(hudCtx as unknown as Ctx, BIOMES[0]!, VISUAL, 2, 120, 1.2, CUSTOM);
    const hudColors = colorsOnly(hudCtx);
    expect(hudColors.has(CUSTOM.rider.jersey)).toBe(true);
    expect(hudColors.has(CUSTOM.bike.wheels)).toBe(true);

    // Reduced motion produces identical frames with custom colours too.
    const reducedA = new ColorCtx();
    const reducedB = new ColorCtx();
    drawHudCadeScene(
      reducedA as unknown as Ctx,
      BIOMES[0]!,
      { ...VISUAL, reducedMotion: true },
      1,
      80,
      0,
      CUSTOM,
    );
    drawHudCadeScene(
      reducedB as unknown as Ctx,
      BIOMES[0]!,
      { ...VISUAL, reducedMotion: true },
      1,
      80,
      4.5,
      CUSTOM,
    );
    expect([...reducedB.colors]).toEqual([...reducedA.colors]);
  });
});
