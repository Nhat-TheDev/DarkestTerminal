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

/** The weights of every monster type add up to this. */
export const MONSTER_TYPE_WEIGHT_SUM = 3;

export function validateMonsterGrowth({ monsterGrowthTotal, fixedStatRates, monsterGrowthWeights }: GrowthWeightsData): void {
  if (!(Number.isFinite(monsterGrowthTotal) && monsterGrowthTotal > 0)) {
    throw new Error('data/growth-weights.json: "monsterGrowthTotal" must be a positive number');
  }
  for (const stat of ["speed", "accuracy"] as const) {
    if (!(Number.isFinite(fixedStatRates?.[stat]) && fixedStatRates[stat] > 0)) {
      throw new Error(`data/growth-weights.json: "fixedStatRates.${stat}" must be a positive number`);
    }
  }
  for (const [type, { attack, defense, maxHp }] of Object.entries(monsterGrowthWeights)) {
    if (![attack, defense, maxHp].every((w) => w >= 0) || !(Math.abs(attack + defense + maxHp - MONSTER_TYPE_WEIGHT_SUM) < 1e-6)) {
      throw new Error(`data/growth-weights.json: monster type "${type}" needs non-negative weights that add up to ${MONSTER_TYPE_WEIGHT_SUM}`);
    }
  }
}

validateMonsterGrowth(GROWTH_WEIGHTS);

for (const cls of classesJson as { id: string }[]) {
  const weights = GROWTH_WEIGHTS.classGrowthWeights[cls.id];
  if (!weights) {
    throw new Error(`data/growth-weights.json: missing classGrowthWeights for class "${cls.id}"`);
  }
  validateGrowthWeights(cls.id, weights);
}
