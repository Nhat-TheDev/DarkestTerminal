import type { GrowthWeights, GrowthWeightsData } from "../types";
import growthWeightsJson from "../../data/growth-weights.json";
import classesJson from "../../data/classes.json";

export const GROWTH_WEIGHTS = growthWeightsJson as unknown as GrowthWeightsData;

const GROWTH_WEIGHT_STATS = ["attack", "defense", "maxHp", "maxMp", "magicPower", "speed", "accuracy"] as const satisfies readonly (keyof GrowthWeights)[];

export function validateGrowthWeights(classId: string, weights: GrowthWeights): void {
  for (const stat of GROWTH_WEIGHT_STATS) {
    if (!(Number.isFinite(weights[stat]) && weights[stat] >= 0)) {
      throw new Error(`data/growth-weights.json: class "${classId}" needs a non-negative "${stat}" weight`);
    }
  }
}

for (const cls of classesJson as { id: string }[]) {
  const weights = GROWTH_WEIGHTS.classGrowthWeights[cls.id];
  if (!weights) {
    throw new Error(`data/growth-weights.json: missing classGrowthWeights for class "${cls.id}"`);
  }
  validateGrowthWeights(cls.id, weights);
}
