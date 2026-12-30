import levelGrowthJson from "../../data/level-growth.json";
import type { GrowthWeights } from "../types";

export type GrowthStat = "attack" | "defense" | "maxHp" | "maxMp" | "magicPower";

interface Tier {
  maxLevel: number;
  attack: number;
  defense: number;
  maxHp: number;
  maxMp: number;
  magicPower: number;
}

interface ExpTier {
  maxLevel: number;
  expCost: number;
}

interface TierMultiplier {
  maxHp: number;
  attack: number;
  defense: number;
  exp: number;
}

interface DepthBuffStatCoefficients {
  maxHp: number;
  attack: number;
  defense: number;
}

interface LevelGrowthFile {
  maxLevel: number;
  tiers: Tier[];
  expTiers: ExpTier[];
  eliteMultiplier: TierMultiplier;
  bossMultiplier: TierMultiplier;
  expRewardDepthRate: number;
  bossFloorInterval: number;
  monsterDepthBuffBracketFloors: number;
  monsterDepthBuffBracketIncrements: number[];
  monsterDepthBuffStatCoefficients: DepthBuffStatCoefficients;
}

const DATA = levelGrowthJson as unknown as LevelGrowthFile;

export const GROWTH_TIERS = DATA.tiers;
export const MAX_LEVEL = DATA.maxLevel;
export const ELITE_MULTIPLIER: TierMultiplier = DATA.eliteMultiplier;
export const BOSS_MULTIPLIER: TierMultiplier = DATA.bossMultiplier;
export const EXP_REWARD_DEPTH_RATE = DATA.expRewardDepthRate;
export const BOSS_FLOOR_INTERVAL = DATA.bossFloorInterval;
export const MONSTER_DEPTH_BUFF_STAT_COEFFICIENTS: DepthBuffStatCoefficients = DATA.monsterDepthBuffStatCoefficients;

/** Past the configured increments the last one repeats every bracket, so the bonus never plateaus on uncapped depth. */
export function monsterDepthBuffPercent(floorDepth: number): number {
  const bracketFloors = DATA.monsterDepthBuffBracketFloors;
  const increments = DATA.monsterDepthBuffBracketIncrements;
  const bracketIndex = Math.floor((floorDepth - 1) / bracketFloors);
  if (bracketIndex <= 0) return 0;

  if (bracketIndex <= increments.length) {
    return increments.slice(0, bracketIndex).reduce((sum, inc) => sum + inc, 0);
  }
  const lastIncrement = increments[increments.length - 1]!;
  const allIncrementsTotal = increments.reduce((sum, inc) => sum + inc, 0);
  return allIncrementsTotal + (bracketIndex - increments.length) * lastIncrement;
}

function tierFor(level: number): Tier {
  return DATA.tiers.find((t) => level <= t.maxLevel) ?? DATA.tiers[DATA.tiers.length - 1]!;
}

function expTierFor(level: number): ExpTier {
  return DATA.expTiers.find((t) => level <= t.maxLevel) ?? DATA.expTiers[DATA.expTiers.length - 1]!;
}

export function growthBonus(stat: GrowthStat, level: number): number {
  const clamped = Math.max(1, Math.min(MAX_LEVEL, level));
  if (clamped <= 1) return 0;
  let total = 0;
  for (let l = 2; l <= clamped; l++) {
    total += tierFor(l)[stat];
  }
  return Math.floor(total);
}

export function growthBonusForDepth(stat: GrowthStat, floorDepth: number): number {
  // Damage forecasts call this per hit. Count the levels in each tier once, including uncapped floors.
  const depth = Math.max(1, Math.floor(floorDepth));
  let total = 0;
  let previous = 1;
  for (const tier of GROWTH_TIERS) {
    const end = tier === GROWTH_TIERS.at(-1) ? depth : Math.min(depth, tier.maxLevel);
    total += (end - previous) * tier[stat];
    if (end >= depth) break;
    previous = end;
  }
  return Math.floor(total);
}

export function classGrowthBonus(stat: GrowthStat, level: number, weights: GrowthWeights): number {
  return Math.round(growthBonus(stat, level) * weights[stat]);
}

export function monsterGrowthBonus(stat: GrowthStat, floorDepth: number, typeWeight: number): number {
  return Math.round(growthBonusForDepth(stat, floorDepth) * typeWeight);
}

export function expCostForLevel(level: number): number {
  const clamped = Math.max(1, Math.min(MAX_LEVEL, level));
  if (clamped <= 1) return 0;
  let total = 0;
  for (let l = 2; l <= clamped; l++) {
    total += expTierFor(l).expCost;
  }
  return Math.floor(total);
}

export function levelForTotalExp(totalExp: number): number {
  let level = 1;
  for (let l = 2; l <= MAX_LEVEL; l++) {
    if (totalExp >= expCostForLevel(l)) level = l;
    else break;
  }
  return level;
}
