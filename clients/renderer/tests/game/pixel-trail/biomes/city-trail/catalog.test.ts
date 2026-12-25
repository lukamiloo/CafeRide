import { CITY_TRAIL } from "../../../../../src/game/pixel-trail/biomes/city-trail";
import { describeBiomeContract } from "../biome-contract";

describeBiomeContract(CITY_TRAIL, {
  id: "city",
  name: "London",
  requiresStreetSign: true,
  requiresStartSign: true,
});
