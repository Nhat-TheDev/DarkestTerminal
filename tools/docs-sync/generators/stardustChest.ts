import { formatNumber } from "../format";
import type { GeneratorSpec } from "../types";

export const stardustChest: GeneratorSpec = {
  source: "`data/balance-config.json` (`events.stardustChest`)",
  args: [],
  generate: ({ balance }) => {
    const { sizes, weightsAtWeakest, weightsAtStrongest } = balance.events.stardustChest;
    return {
      columns: ["Chest (Stardust)", "Weight, weakest pair", "Weight, strongest pair"],
      rows: sizes.map((size, i) => [size, weightsAtWeakest[i]!, weightsAtStrongest[i]!].map((n) => formatNumber(n))),
    };
  },
};
