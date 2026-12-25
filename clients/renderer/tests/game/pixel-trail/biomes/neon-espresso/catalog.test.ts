import { NEON_ESPRESSO } from "../../../../../src/game/pixel-trail/biomes/neon-espresso";
import { describeBiomeContract } from "../biome-contract";

describeBiomeContract(NEON_ESPRESSO, {
  id: "neon",
  name: "Neon Espresso",
  minElements: 3,
  requiresPropSpacing: false,
});
