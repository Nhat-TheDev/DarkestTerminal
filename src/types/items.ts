import type { Id } from "./base";
import type { SkillEffect, SkillTarget } from "./skills";

export type ItemTier = "common" | "uncommon" | "rare" | "unique" | "epic" | "legendary";

export interface ItemDefinition {
  id: Id;
  name: string;
  description: string;
  target: SkillTarget;
  effects: SkillEffect[];
  tier: ItemTier;
  /** A trophy: an effect-less barter token dropped only by these monsters. */
  archetypeIds?: Id[];
  /** A trophy shared by one race's monsters; drop weight scaled by `BALANCE.items.groupDropMultiplier`. */
  groupItem?: boolean;
  combatUsable?: boolean;
  /** The item Camp spends; exactly one item sets it, and the party starts with `party.startingExplorationKits` of it. */
  campKit?: boolean;
}

export type ArtifactRarity = "common" | "rare" | "unique" | "epic";

export type ArtifactEffect =
  /** `minPercent`: boost is the larger of `amount` or `base * minPercent / 100`, `base` being the class-plus-level stat before any modifier. */
  | { kind: "statBoost"; stat: "attack" | "defense" | "maxHp" | "maxMp" | "magicPower" | "speed"; amount: number; minPercent?: number }
  | { kind: "reflectDamage"; percent: number }
  /** `chance` is a percent per damaging hit. */
  | { kind: "poisonOnHit"; chance: number; statusEffectId: Id; durationTurns: number }
  | { kind: "lifesteal"; percent: number }
  | { kind: "dodgeChance"; chance: number }
  /** `minPercent` floors the heal at `baseMaxHp * minPercent / 100` (class-plus-level max HP, not the live one). */
  | { kind: "healOnKill"; amount: number; minPercent?: number }
  /** With `offenseMultiplierPercent`, a mitigated hit scaling off the bearer's base attack/magicPower; absent = fixed, unmitigated `amount`. */
  | { kind: "autoDamage"; animation?: string | null; amount: number; offenseMultiplierPercent?: number; isMagic?: boolean }
  | { kind: "expBoost"; percent: number }
  | { kind: "fearResist"; percent: number }
  | { kind: "cooldownReduction"; turns: number }
  /** Percent chance the bearer's hit and debuff rolls succeed outright; independent chances across sources. */
  | { kind: "alwaysHit"; chance: number }
  /** Relative cut to enemy debuff land chance (60% at 30 becomes 42%; no `chance` counts as 100%); stacks multiplicatively. */
  | { kind: "debuffResist"; percent: number }
  | { kind: "curseAggroBoost"; amount: number };

export interface ArtifactDefinition {
  id: Id;
  name: string;
  description: string;
  rarity: ArtifactRarity;
  effects: ArtifactEffect[];
  isCursed?: boolean;
  /** Excluded from every roll except these sources, opted into via `rollArtifact`'s `allowRestrictedSource` (the "boss" table alone doesn't imply a Boss kill). */
  restrictedDropSources?: ArtifactRestrictedSource[];
  /** While equipped, the Leave ending's ambush never lands. */
  escapesLeaveAmbush?: boolean;
}

/** A source that can roll a restricted artifact: a Boss kill, or an `hpGamble` event payment. */
export type ArtifactRestrictedSource = "boss" | "hpGamble";

/** An `aggro` statBoost, which `ArtifactEffect` reserves for the cursed `curseAggroBoost`. */
export type AbilityOnlyEffect = { kind: "statBoost"; stat: "aggro"; amount: number; minPercent?: number };

export type AbilityEffect = Exclude<ArtifactEffect, { kind: "curseAggroBoost" }> | AbilityOnlyEffect;

export interface AbilityDefinition {
  id: Id;
  name: string;
  description: string;
  rarity: ArtifactRarity;
  effects: AbilityEffect[];
}

/** Persisted outside any run's `SaveFile`; survives permadeath's `deleteSlot`. */
export interface AbilityProfile {
  version: number;
  unlockedAbilityIds: Id[];
}
