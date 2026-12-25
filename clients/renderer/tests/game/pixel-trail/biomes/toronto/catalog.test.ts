import { TORONTO_BIOME } from "../../../../../src/game/pixel-trail/biomes/toronto";
import { describeBiomeContract } from "../biome-contract";

describeBiomeContract(TORONTO_BIOME, {
  id: "toronto",
  name: "Toronto",
  requiresStreetSign: true,
  requiresStartSign: true,
});
