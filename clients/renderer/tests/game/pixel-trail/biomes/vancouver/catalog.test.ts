import { VANCOUVER_BIOME } from "../../../../../src/game/pixel-trail/biomes/vancouver";
import { describeBiomeContract } from "../biome-contract";

describeBiomeContract(VANCOUVER_BIOME, {
  id: "vancouver",
  name: "Vancouver",
  requiresStreetSign: true,
  requiresStartSign: true,
});
