import { MONTREAL_BIOME } from "../../../../../src/game/pixel-trail/biomes/montreal";
import { describeBiomeContract } from "../biome-contract";

describeBiomeContract(MONTREAL_BIOME, {
  id: "montreal",
  name: "Montreal",
  requiresStreetSign: true,
  requiresStartSign: true,
});
