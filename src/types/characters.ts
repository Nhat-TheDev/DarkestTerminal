import type { ArtifactInstance, ArtifactShieldContribution } from "./items";
import type { Id, SurvivalStats } from "./base";
import type { AttackRange, MonsterType } from "./monsters";
import type { DamageType, CombatStat, CombatRole, PartyResourceDefinition, SkillDefinition, ActiveStatusEffect } from "./skills";

export interface PassiveRankDefinition {
  rank: 1 | 2 | 3;
  partyResourcePowerPercentPerPoint?: number;
  unlockLevel: number;
  maxHpPercent?: number;
  defensePercent?: number;
  interceptWeakestChancePercent?: number; // chance per round to take a hit aimed at the lowest-HP-percent ally
  onHitStatusEffectId?: Id;
  durationTurns?: number;
  bonusPercent?: number;
  bonusFlat?: number;
  healBoostPercent?: number;
  /** Standing bonuses that apply only while `formId` is the owner's active form; `name` is that form's display name in the passive's text. `healBoostPercent` also scales the size of a shield the owner places. */
  formBonuses?: { formId: Id; name: string; maxHpPercent?: number; healBoostPercent?: number; critChancePercent?: number }[];
  debuffResistPercent?: number;
  hpThresholdPercent?: number;
  thresholdStatusEffectId?: Id; // kept applied while HP is below hpThresholdPercent
  procChancePercent?: number;
  critChancePercent?: number;
  critMultiplierPercent?: number;
  dodgePercent?: number;
  secondCloneChancePercent?: number;
  bonusRankTokenChancePercent?: number;
  rankTokenCostReduction?: number;
  maxSummonCores?: number;
  deathSave?: { hpPercent: number; stunStatusId: Id; stunTurns: number };
  minionMaxHpPercent?: number;
  minionAttackPercent?: number;
  maxActiveMinions?: number;
  growthSwapWeights?: { low: number; high: number }; // the two growth weights `growthSwapStats` trade between each round
  reflectPercent?: number;
  stackBurstPowerPercent?: number; // the free cast's power, as a percent of the skill's own damage
  deathSpreadChancePercentPerStack?: number; // chance per stack the fallen enemy carried that `deathSpread` lands
}

/** A stat a class passive can shift the level growth of mid-fight (`PassiveSkillDefinition.growthSwapStats`). */
export type GrowthSwapStat = "attack" | "magicPower";

export interface PassiveSkillDefinition {
  id: Id;
  partyResource?: PartyResourceDefinition;
  /** A stackable resource spent to raise a cast's rank or overcharge it. */
  rankTokens?: { statusEffectId: Id; gainOnBasicAttackHit: number; gainPerRound: number; gainOnKill?: number; persistsBetweenCombats?: boolean; upgradeCostsBySlot?: number[]; overchargePercent: number };
  name: string;
  description: string;
  ranks: PassiveRankDefinition[]; // exactly 3
  requiresTargetStatusId?: Id; // also matches a rankOf variant of this status
  bonusDamageType?: DamageType;
  bonusDamageAnimation?: string | null;
  selfDamagePerHitMaxHPPercent?: number;
  maxClones?: number;
  cloneSummonCastId?: Id; // the cast the second-clone proc spawns; maxClones counts its archetype
  secondCloneName?: string;
  secondCloneAnimation?: string | null;
  debuffPool?: Id[];
  procRolls?: number; // times per hit `procChancePercent` is rolled for a debuff from `debuffPool`; 1 if absent
  ignoresFearEffects?: boolean; // fear still builds, but none of its combat penalties apply
  stackBurst?: { statusEffectId: Id; atStacks: number; removeStacks: number; skillId: Id }; // a target reaching `atStacks` of the status loses `removeStacks` of them and takes a free cast of `skillId`
  deathSpread?: { statusEffectId: Id; stacks: number; durationTurns: number }; // when an enemy carrying the status falls, `stacks` of it may pass to another random enemy
  growthSwapStats?: [GrowthSwapStat, GrowthSwapStat]; // the two stats whose growth weights trade places at random each round
  growthSwapStatusIds?: Record<GrowthSwapStat, { up: Id; down: Id }>; // the round-long statuses that carry each stat's shift, one per direction
}

export interface GrowthWeights {
  attack: number;
  defense: number;
  maxHp: number;
  maxMp: number;
  magicPower: number;
}

export interface GrowthWeightsData {
  classGrowthWeights: Record<Id, GrowthWeights>;
  monsterGrowthWeights: Record<MonsterType, { attack: number; defense: number; maxHp: number }>;
}

/** A unit's chip label and color in the party and enemy panels. */
export interface UnitStyle {
  abbr: string;
  color: string;
}

/** The stat a religion's boon leans on; `offense` is attack and magic power. */
export type BoonStat = "offense" | "defense" | "speed";

export interface Religion {
  id: Id;
  name: string;
  templeDescription: string;
  templeSpriteId: Id;
  narration: Record<string, string>;
  style: UnitStyle;
  boon: { emphasis: BoonStat | null; recoversHpMp: boolean };
}

export interface CharacterClass {
  id: Id;
  combatRole: CombatRole;
  name: string;
  style: UnitStyle;
  description: string;
  roleTags: string[];
  baseMaxHp: number;
  baseMaxMp: number;
  baseAttack: number;
  baseDefense: number;
  baseAggro: number;
  baseSpeed: number;
  baseMagicPower: number;
  attackRange: AttackRange;
  /** Its hidden personality (`data/personalities.json`): what it notices, and when its bad side shows in the journal. */
  personalityId: Id;
  /** Its religion (`data/religions.json`), shown at party select and on the character info screen. */
  religionId: Id;
  /** Abilities the party-select screen marks as a good fit for this class. */
  recommendedAbilityIds: Id[];
  skills: SkillDefinition[];
  /** The shape the class enters every combat in; absent for a class without forms. */
  defaultFormId?: Id;
  passiveSkill: PassiveSkillDefinition;
  /** A hand of dice the class carries through a fight: `startCount` at the start of every combat, at most `maxCount`; a `throwDice` effect lands at most `maxPerTarget` of them on one enemy. */
  dice?: { startCount: number; maxCount: number; maxPerTarget: number };
}

export interface Character {
  id: Id;
  name: string;
  classId: Id;
  level: number;
  hp: number;
  maxHp: number;
  mp: number;
  maxMp: number;
  attack: number;
  defense: number;
  magicPower: number;
  aggro: number;
  speed: number;
  survival: SurvivalStats;
  unlockedSkillIds: Id[];
  activeStatusEffects: ActiveStatusEffect[];
  /** Only during a combat, for a class with a `defaultFormId`. */
  form?: CharacterForm;
  isAlive: boolean;
  usesRemainingThisCombat: Record<Id, number>;
  cooldownsRemaining: Record<Id, number>;
  /** Dice in hand during a fight, for a class with `CharacterClass.dice`; absent outside combat. */
  dice?: number;
  deathSaveUsed?: boolean;
  equippedArtifacts: ArtifactInstance[];
  artifactShields?: ArtifactShieldContribution[];
  /** Fixed at character select for the whole run; `null`/absent = none. */
  equippedAbilityId?: Id | null;
}

/** Every form declares every field. A `null` falls back: a shape to its class, an overlay to the shape beneath it. */
export interface DurationOverride {
  groups: Id[];
  turns: { min: number; max: number };
}

export interface FormDefinition {
  durationOverrides?: DurationOverride[];
  id: Id;
  name: string;
  description: string;
  /** A character wears one `shape` at a time; an `overlay` lies on top of it for a few turns. */
  kind: "shape" | "overlay";
  /** 100 = unchanged. A shape's percents are of the character's own stats, an overlay's of the stats in the shape beneath. Temporary statuses never count. */
  statPercent: Record<CombatStat, number>;
  combatRole: CombatRole | null;
  attackRange: AttackRange | null;
  /** Replaces the class's basic attack (slot 0). */
  basicAttack: {
    animation?: string | null;
    name: string;
    description?: string;
    shortDescription?: string;
    amount: number;
    offenseMultiplierPercent: number;
    damageType: DamageType;
    isMagic: boolean;
    /** Controls the guaranteed gain on hit. The passive bonus rolls separately. */
    grantsRankTokens: boolean;
    /** The stronger strike a rank token buys, on a cooldown of its own. */
    upgrade: { amount: number; offenseMultiplierPercent: number; cooldownTurns: number } | null;
  } | null;
  /** A key of the `forms` section of data/sprites.json. */
  spriteId: Id | null;
  /** This share (0–1) of every monster's targeting chance goes to the wearer, as with a status's `targetPull`. */
  targetPull: number;
  /** When an overlay loses a turn: after the wearer's own turn (never the one that laid it) or at the end of every round. Null for a shape. */
  countdown: "ownTurn" | "roundEnd" | null;
}

export interface WornForm {
  formId: Id;
  /** The deltas it applied, undone exactly when it comes off. */
  statAmounts: Partial<Record<CombatStat, number>>;
  /** Rounding remainder from the max HP conversion, carried until the form comes off. */
  hpRemainder?: number;
  /** HP just after the change, used to recognize an unchanged HP total when the form comes off. */
  hpAtShift?: number;
}

export interface CharacterForm {
  shape: WornForm;
  overlay?: WornForm & { turnsRemaining: number };
}
