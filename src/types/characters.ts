import type { ArtifactInstance, ArtifactShieldContribution } from "./items";
import type { Id, SurvivalStats } from "./base";
import type { AttackRange, MonsterType } from "./monsters";
import type { DamageType, CombatStat, CombatRole, PartyResourceDefinition, SkillDefinition, ActiveStatusEffect } from "./skills";

export interface PassiveRankDefinition {
  rank: 0 | 1 | 2 | 3;
  partyResourcePowerPercentPerPoint?: number;
  unlockLevel: number;
  maxHpPercent?: number;
  defensePercent?: number;
  interceptWeakestChancePercent?: number; // chance per round to take a hit aimed at the lowest-HP-percent ally
  onHitStatusEffectId?: Id;
  durationTurns?: number;
  bonusPercent?: number;
  bonusFlat?: number;
  /** Chance to poison a slower target on the first hit of a cast that lands on it. */
  swiftVenomChancePercent?: number;
  /** Put on the target ahead of that poison. */
  exposureStatusEffectId?: Id;
  healBoostPercent?: number;
  /** Standing bonuses that apply only while `formId` is the owner's active form; `name` is that form's display name in the passive's text. `healBoostPercent` also scales the size of a shield the owner places. */
  formBonuses?: { formId: Id; name: string; maxHpPercent?: number; healBoostPercent?: number; critChancePercent?: number }[];
  debuffResistPercent?: number;
  hpThresholdPercent?: number;
  thresholdStatusEffectId?: Id; // kept applied while HP is below hpThresholdPercent
  procChancePercent?: number;
  /** Times `procChancePercent` is rolled for a `debuffPool` status on each monster a cast hits; 1 if absent. */
  procRolls?: number;
  /** Toxicity that makes a monster reactive; absent means the rank builds none. */
  toxicityMax?: number;
  /** The `focus` fields below are per stack held, except `focusMax`, `focusPerOverwatchCast` and `focusKeptOnKill`. */
  focusMax?: number;
  focusDamagePercent?: number;
  focusCritChancePercent?: number;
  /** A floor on the crit multiplier of an attack drawing on focus. */
  focusCritMultiplierPercent?: number;
  focusPerOverwatchCast?: number;
  focusKeptOnKill?: number;
  /** The status the owner's `woundGraceSources` skills leave, sized by the rank that placed it. */
  woundGrace?: { durationTurns: number; restorePercent: number; capMaxHpPercent: number; fearRelief: number };
  /** Share of a monster's blow on a hurt ally the owner takes instead; `shareLowHpPercent` applies at `damageShare.fullAtHpPercent`. */
  sharePercent?: number;
  shareLowHpPercent?: number;
  shareCapMaxHpPercent?: number;
  /** Put on the monster whose blow was shared. */
  shareAttackerStatusId?: Id;
  shareAttackerStatusTurns?: number;
  /** Fear gain reduction at full HP, and at or below `fearReduction.fullAtHpPercent`. */
  fearReductionPercent?: number;
  fearReductionLowHpPercent?: number;
  dodgePercent?: number;
  /** Clones the owner may have at once, cast and passive ones alike. */
  maxClones?: number;
  /** Chance per landing cast to add a clone while one stands. */
  secondCloneChancePercent?: number;
  /** Breaking stealth while a clone stands adds one without that roll. */
  cloneOnStealthBreak?: boolean;
  /** Each echoed hit, as a percent of the owner's hit before DEF. */
  echoPercent?: number;
  /** Chance for a clone to take a single-target hit aimed at the owner, or at an ally. */
  substitutionSelfPercent?: number;
  substitutionAllyPercent?: number;
  bonusRankTokenChancePercent?: number;
  rankTokenCostReduction?: number;
  maxSummonCores?: number;
  /** Stacks of the `rankTokens` status for each enemy the owner kills. */
  rankTokensOnKill?: number;
  /** Spends `rankTokens` to restore a share of Max HP when an attack leaves the owner below the threshold. */
  emergencyRepair?: { belowHpPercent: number; restorePercent: number; tokenCost: number; perRound: number; perRoom: number };
  minionMaxHpPercent?: number;
  minionAttackPercent?: number;
  maxActiveMinions?: number;
  faceWeights?: { low: number; high: number }; // multipliers the cast's face puts on the two `faceStats`
  unlocksDice?: boolean; // the class's `dice` hand and its commands are open
  stackBurstPowerPercent?: number; // the free cast's power, as a percent of the skill's own damage
  deathSpreadChancePercentPerStack?: number; // chance per stack the fallen enemy carried that `deathSpread` lands
  selfDamagePerHitMaxHPPercent?: number; // paid per damaging cast while the threshold status is active
  partyResource?: Partial<PartyResourceDefinition>; // overrides of the passive's pool at this rank
}

/** A stat a cast's face can raise or lower (`PassiveSkillDefinition.faceStats`). */
export type FaceStat = "attack" | "magicPower";

export type DiceCommand = "press" | "switch" | "break";

export interface PassiveSkillDefinition {
  id: Id;
  partyResource?: PartyResourceDefinition;
  /** A stackable resource spent to raise a cast's rank or overcharge it. */
  rankTokens?: { statusEffectId: Id; gainOnBasicAttackHit: number; gainPerRound: number; persistsBetweenCombats?: boolean; upgradeCostsBySlot?: number[]; overchargePercent: number };
  name: string;
  description: string;
  ranks: PassiveRankDefinition[]; // exactly ranks 0 to 3
  /** A stack built by basic hits and drawn on by the next skill that costs MP; the ranks' `focus*` fields size it. */
  focus?: { statusEffectId: Id; gainOnBasicAttackHit: number; lostOnTotalMiss: number; aoeDamageScalePercent: number };
  damageShare?: { allyBelowHpPercent: number; fullAtHpPercent: number; perRound: number };
  fearReduction?: { fullAtHpPercent: number };
  woundGraceSources?: { statusEffectId: Id; grants: { skillId: Id; fromRank: number; recipient: "target" | "weakest" | "party" }[] };
  requiresTargetStatusId?: Id; // also matches a rankOf variant of this status
  /** The poison the ranks' `swiftVenomChancePercent` applies; an on-hit rider of the same family makes it certain. */
  swiftVenom?: { statusEffectId: Id; durationTurns: number; exposureDurationTurns: number };
  bonusDamageType?: DamageType;
  bonusDamageAnimation?: string | null;
  cloneSummonCastId?: Id; // the cast the passive spawns; summons of its archetype are the owner's clones
  bonusCloneNames?: string[]; // the first one no standing clone holds names the next
  /** The skills each clone repeats, for one of its actions; `statusChanceScalePercent` scales the skill's status chance. */
  echo?: { skillIds: Id[]; ignoreDefensePercent: number; statusChanceScalePercent: number };
  substitution?: { perRound: number };
  secondCloneAnimation?: string | null;
  debuffPool?: Id[];
  /** How Toxicity fades: held for `holdTurns` of the monster's turns after a cast touches it, then down by `decayPerTurn` each turn. */
  toxicity?: { holdTurns: number; decayPerTurn: number };
  stackBurst?: { statusEffectId: Id; atStacks: number; removeStacks: number; skillId: Id }; // a target reaching `atStacks` of the status loses `removeStacks` of them and takes a free cast of `skillId`
  deathSpread?: { statusEffectId: Id; stacks: number; durationTurns: number }; // when an enemy carrying the status falls, `stacks` of it may pass to another random enemy
  faceStats?: [FaceStat, FaceStat]; // each cast of an own skill turns one of the two High and the other Low
  faceStatusIds?: Record<FaceStat, { up: Id; down: Id }>; // the statuses that carry each stat's shift for the cast, one per direction
}

/** `speed` and `accuracy` never grow: their weights only take up part of a class's total. */
export interface GrowthWeights {
  attack: number;
  defense: number;
  maxHp: number;
  maxMp: number;
  magicPower: number;
  speed: number;
  accuracy: number;
}

export interface MonsterGrowthWeights {
  attack: number;
  defense: number;
  maxHp: number;
}

export interface GrowthWeightsData {
  classGrowthWeights: Record<Id, GrowthWeights>;
  /** What a monster spends on growth: the shares of its speed and accuracy, then attack, defense and max HP. */
  monsterGrowthTotal: number;
  /** Points of a stat that never grows worth one growth weight, and one Balance Point. */
  fixedStatRates: { speed: number; accuracy: number };
  monsterGrowthWeights: Record<MonsterType, MonsterGrowthWeights>;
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
  baseAccuracy: number;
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
  dice?: {
    startCount: number;
    maxCount: number;
    maxPerTarget: number;
    commands: {
      press: { cost: number; upToFace: number; lift: number; chancePercent: number };
      switch: { cost: number };
      break: { cost: number; capLoss: number; minCap: number; lowestFace: number; perRoom: number };
    };
  };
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
  accuracy: number;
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
  /** Break the Dice: the cap stays `capLoss` lower until the floor ends, and `roomUses` holds the die to its high faces in this room. */
  diceBreak?: { capLoss: number; roomUses: number };
  /** Repairs used in this room, and in round `round` of its fight. */
  emergencyRepair?: { roomUses: number; round: number; roundUses: number };
  equippedArtifacts: ArtifactInstance[];
  artifactShields?: ArtifactShieldContribution[];
  /** Chosen at character select, changed only at the rest stop; `null`/absent = none. */
  equippedAbilityId?: Id | null;
  /** Level of the equipped Ability; absent means 0. */
  equippedAbilityLevel?: number;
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
  statPercent: Record<Exclude<CombatStat, "accuracy">, number>;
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
