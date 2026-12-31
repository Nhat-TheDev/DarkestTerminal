import balanceConfigJson from "../../data/balance-config.json";
import type { ArtifactRarity, AttackRange, Id, ItemTier, MonsterTier, ReflectionEffectSize, ReflectionEffectStat } from "../types";

/** The factors a monster weighs when it picks a target — `docs/gameplay-decisions/02-monster.md`, "Targeting". */
export const TARGETING_FACTORS = ["aggro", "lowHp", "damage", "range", "fear"] as const;
export type TargetingFactor = (typeof TARGETING_FACTORS)[number];

export const ATTACK_RANGES: readonly AttackRange[] = ["melee", "ranged"];

export interface TargetingConfig {
  /** Score by HP-share rank, lowest HP share first; every rank past the end takes the last score. */
  lowHpRankScores: number[];
  /** Score by fear rank, highest fear first; every rank past the end takes the last score. */
  fearRankScores: number[];
  /** Score by rank of HP taken off the monster, most first; anyone who has dealt none takes the last score. */
  damageRankScores: number[];
  /** What each remembered amount of damage is multiplied by at the end of every round, 0 to 1. */
  damageMemoryDecay: number;
  /** The `range` score of a target whose `attackRange` matches the attack's, and of one whose does not. */
  rangeScores: { sameRange: number; otherRange: number };
  /** One weight per factor for each `aiPattern`; every profile's weights sum to 1. */
  profiles: Record<string, Record<TargetingFactor, number>>;
}

export interface ResistanceConfig {
  /** Ceiling on the summed reductions of one damage type, in points. */
  maxReductionPercent: number;
  minPercent: number;
  maxPercent: number;
}

export interface AccuracyConfig {
  /** Hit chance while the gap (target speed minus accuracy) is inside `neutralBand`. */
  baseHitPercent: number;
  /** Lowest chance the gap can cause, reached at `floorGap`. */
  floorHitPercent: number;
  neutralBand: number;
  floorGap: number;
  /** Accuracy above target speed where a hit is certain. */
  certainHitGap: number;
  /** Accuracy up to here gives no debuff bonus. */
  debuffThreshold: number;
  /** Relative debuff chance bonus per point of accuracy above the threshold. */
  debuffPercentPerPoint: number;
}

export interface BalanceConfig {
  temple: {
    /** Chance a floor opens with a temple room in front of its entrance fight; 0 disables and draws nothing from the rng. */
    chance: number;
    giveBlood: {
      /** Share of max HP Give blood never takes anyone below; at least 1 HP always stays. */
      hpFloor: number;
      /** A member of the temple's religion. */
      matching: {
        /** At or above this share of max HP the member gives `hpCost` of max HP. */
        minHpFraction: number;
        hpCost: number;
        faithGain: number;
        /** From this share up to `minHpFraction` the member is brought down to `hpFloor`. */
        lowMinHpFraction: number;
        lowFaithGain: number;
      };
      /** A member of another religion; under `minHpFraction` the temple refuses them. */
      other: {
        minHpFraction: number;
        hpCost: number;
        faithGain: number;
      };
    };
    boon: {
      faithCost: number;
      /** Percent added to Attack, Magic Power, Defense and Speed. */
      statPercent: number;
      matchingStatPercent: number;
      /** Percent added to the stats the religion emphasises, instead of `statPercent`. */
      emphasisPercent: number;
      matchingEmphasisPercent: number;
      /** Share of max HP and MP a recovering boon restores per room entered. */
      recoveryPerRoom: number;
      matchingRecoveryPerRoom: number;
      /** Faith decay multiplier for the rest of the floor. */
      decayMultiplier: number;
    };
  };
  combat: {
    /** A status lasting at least this many turns is shown as (∞). */
    basicAttackMpPercent: number;
    magicBasicAttackMpPercent: number;
    statusLastsFightFromTurns: number;
    defenseGroundBase: number;
    maxDefenseReductionPercent: number;
    defenseMitigationY: number;
    defensiveLowHpSkillChance: number;
    /** The most living monsters one summoner can have summoned at once. */
    maxSummonedMonsters: number;
    /** Used when an effect sets no `critMultiplierPercent`. */
    defaultCritMultiplierPercent: number;
    /** Added to every direct hit's and heal's own `critChance`; 0 disables. */
    baseCritChancePercent: number;
    /** ± spread on every direct hit, rounded at random so small hits still vary; 0 disables. */
    damageVariancePercent: number;
    defensiveLowHpThresholdFraction: number;
    /** Initiative of a hero whose queued skill `isBuff` and is not a summon. */
    buffInitiativeBonus: number;
    /** Turns a lower level of a status family adds to a higher level already on the target, up to that level's own applied duration. */
    lowerRankStatusExtendTurns: number;
    /** That cap when the higher level's applied duration is not known. */
    lowerRankStatusExtendDefaultCapTurns: number;
    /** Share of a monster's defense, by tier, that blunts damage from a status: DoT ticks and `woundOnHit`. */
    statusDamageDefensePercentByTier: Record<MonsterTier, number>;
    /** Chance, by tier, that a monster throws off a status that costs it its turn. */
    stunResistPercentByTier: Record<MonsterTier, number>;
    /** At the end of every `everyRounds`-th round each living boss gains a stack of this status, held until the fight ends. */
    bossRage: { everyRounds: number; statusEffectId: Id };
    resistance: ResistanceConfig;
    accuracy: AccuracyConfig;
    /** Fear values at which tiers 2, 3 and 4 begin. */
    fearTierThresholds: [number, number, number];
    /** Indexed by fear tier - 1. */
    fearAccuracyPenaltyByTier: [number, number, number, number];
    fearDamagePenaltyByTier: [number, number, number, number];
    /** Per turn, at fear tier 4 only. */
    fearLoseControlChance: number;
    ultimateMultiplierByFearTier: [number, number, number, number];
  };
  targeting: TargetingConfig;
  faith: {
    initial: number;
    /** The Faith a party typically carries into a guard fight; dev tools that measure fights start there. */
    typicalLevel: number;
    decayFlatPerRoom: number;
    /** Share of the current Faith lost on top of the flat amount. */
    decayPercentPerRoom: number;
    fearGainMultiplierAtZero: number;
    fearGainMultiplierAtFull: number;
    /** The lowest Faith that still shows each torch frame, brightest first. */
    torchFrameThresholds: number[];
  };
  reflection: {
    /** Per stat and size. Faith, Fear and Satiety are points; HP and MP are fractions of the target's maximum. */
    effectSizes: Record<ReflectionEffectStat, Record<ReflectionEffectSize, number>>;
  };
  rest: {
    pray: {
      faith: number;
      fearRelief: number;
    };
    chat: {
      /** Faith a religion group of this many living members adds; groups of 4 or more use the "4" entry. */
      faithByGroupSize: Record<"2" | "3" | "4", number>;
    };
  };
  survival: {
    initialSatiety: number;
    initialFear: number;
    satietyDrainCombat: number;
    satietyDrainEvent: number;
    exhaustedThreshold: number;
    exhaustedStatMultiplier: number;
    dyingThreshold: number;
    /** Flat part of the Dying tick; `dyingDamageMaxHpFraction` of max HP is added to it. */
    dyingDamagePerRound: number;
    dyingDamageMaxHpFraction: number;
    campSatietyRestore: number;
    eatDrinkRestoreFraction: number;
    eatDrinkSatietyRestore: number;
    chatRestoreFraction: number;
    chatFearRelief: number;
    campReflectionTier1Threshold: number;
    campReflectionTier2Threshold: number;
    campReflectionTier3Threshold: number;
    campReflectionTier4Threshold: number;
    fearPerRoundBase: number;
    fearPerRoundLowHp: number;
    fearPerRoundBaseCap: number;
    fearPerRoundLowHpCap: number;
    fearPerRoundDepthGrowth: number;
    fearLowHpThresholdFraction: number;
    /** Per landed monster damage effect, before depth growth and fearResist. */
    fearPerHitTaken: number;
    fearPerHitTakenCap: number;
    fearVictoryRelief: number;
    fearVictoryReliefQuick: number;
    fearQuickVictoryRoundThreshold: number;
    fearEliteOrBossVictoryRelief: number;
    fearEliteOrBossVictoryReliefQuick: number;
    fearEliteOrBossQuickVictoryRoundThreshold: number;
  };
  party: {
    size: number;
    maxEquippedArtifacts: number;
    startingExplorationKits: number;
    /** The most camp kits the inventory holds; a kit gained past it is lost. */
    maxExplorationKits: number;
    /** Item id to count, added to every new run's inventory. */
    startingItems: Record<string, number>;
    startingCoins: number;
  };
  /** `blessingRooms` counts floor-1 rooms; `blessingDurationTurns` is per fight. */
  gatekeeper: {
    tollCoins: number;
    blessingRooms: number;
    blessingStatusId: string;
    blessingDurationTurns: number;
  };
  currency: {
    coinDropByTier: {
      weak: [number, number];
      medium: [number, number];
      strong: [number, number];
      elite: [number, number];
      boss: [number, number];
    };
  };
  events: {
    commonTierWeight: number;
    rareTierWeight: number;
    merchantPriceCoins: Record<ArtifactRarity, number>;
    merchantOfferCount: number;
    merchantRefreshCostCoins: number;
    merchantMaxRefreshes: number;
    bloodAltarHpPercent: number;
    collapsedFloorHpPercent: number;
    collapsedFloorSuccessChance: number;
    eventGuardianStatMultiplier: { maxHp: number; attack: number; defense: number };
    /** Skips of guardian-fight/desecrated-altar that force the next one (no Skip offered). */
    guardianGrudgeForcedThreshold: number;
    /** Chain thresholds are cumulative counters and permanent once crossed. */
    circleRemembersThreshold: number;
    circleRemembersThreshold2: number;
    /** Counts altarPaymentsCount (bloodAltarPay + collapsedFloorAttempt). */
    bloodDebtThreshold: number;
    bloodDebtThreshold2: number;
    /** Every chain's tier 2 also needs this floor depth, so a lucky early run can't reach it by counter alone. */
    chainTier2MinFloorDepth: number;
    circleRemembersThreshold3: number;
    bloodDebtThreshold3: number;
    /** As `chainTier2MinFloorDepth`, for tier 3. */
    chainTier3MinFloorDepth: number;
    /** Counts freeRewardsTakenCount; only applies while altarPaymentsCount and artifactsSacrificed are both 0. Single tier, no depth gate. */
    freeTakenThreshold: number;
    /** The first encounter with an event id always shows its reflection; this is the chance for later ones. */
    reflectionRepeatChance: number;
    gamblingDenRounds: {
      stake: number;
      winChance: number;
      jackpotArtifactCount?: number;
      jackpotRarity?: ArtifactRarity;
    }[];
    wanderingHermitExchangeCostCoins: number;
    gamblingDenPotMultiplier: number;
    /** Not depth-scaled. */
    exchangeRarityWeights: Record<ArtifactRarity, number>;
    cursedArtifactChance: number;
    /** Inclusive. */
    eventGuardianCount: { min: number; max: number };
    /** The elite pair's chest: Stardust by size, and each size's weight at the weakest and at the strongest pair. */
    stardustChest: { sizes: number[]; weightsAtWeakest: number[]; weightsAtStrongest: number[] };
  };
  endings: {
    checkpointFloorDepth: number;
    founderFloorDepth: number;
  };
  journal: {
    /** Fragments one room clear can copy into the journal. */
    maxFragmentsPerRoom: number;
    /** Floor depth a line with a `minDepth` gate is first offered at. */
    deepLineMinDepth: number;
    /** Floor depth the deep journal echoes start at. */
    deepEchoMinDepth: number;
    /** Fear each other living party member takes when someone speaks a journal line in their bad side. */
    badFaceFearCost: number;
    /** Floors a dropped journal moves up for each run that dies without reaching it. */
    driftFloorsPerMissedRun: number;
    /** The shallowest floor a dropped journal drifts to. */
    driftMinDepth: number;
    /** Merge screens one found journal shows; the rest merge silently. */
    maxMergeScreensPerFind: number;
    /** Echoes one ending shows on its Last page. */
    maxEndingEchoes: number;
  };
  items: {
    itemDropChance: number;
    /** Share of a trophy monster's drops that come from its trophies. */
    trophyDropShare: number;
    /** Applied to a group trophy's drop weight. */
    groupDropMultiplier: number;
    /** General pool: a tier is rolled by these shares, then its items split it evenly. */
    generalTierShare: Partial<Record<ItemTier, number>>;
    tierWeights: Record<ItemTier, number>;
  };
  /** Odds by floor depth; see `tierWeightsByDepth`. */
  artifacts: {
    permanentSpeedBonusCap: number;
    permanentAccuracyBonusCap: number;
    mpRefundCapPercent: number;
    mpDiscountCapPercent: number;
    mitigationCapPercent: number;
    damageBonusCapPercent: number;
    forgeMilestoneInterval: number;
    forgeCoinFees: Record<ArtifactRarity, number>;
    forgeSuccessPercent: number;
    forgeDestructionPercent: number;
    shieldCeilingBaseHpPercent: number;
    shieldCeilingCurrentMaxHpPercent: number;
    floorsPerStep: number;
    anchorFirstFloor: number;
    tilt: number;
    maxStepsFromAnchor: number;
    anchorWeights: Record<"elite" | "boss" | "treasureOrEvent", Record<ArtifactRarity, number>>;
  };
  runner: {
    appearChance: number;
    noticeVariantCount: number;
    offerCount: number;
    singleChance: number;
    trophyOfferChance: number;
    /** Rolled once per visit; a refresh keeps the visit's kit offer as it is. */
    campKitOfferChance: number;
    lotSize: number;
    /** Buyback pays the single price divided by this. */
    buybackDivisor: number;
    priceByTier: Partial<Record<ItemTier, { single: number; lot: number }>>;
  };
  barter: {
    defenseBonusBase: number;
    offerCount: number;
    inventoryMaxWeight: number;
    inventoryHalfSaturation: number;
    /** The buff expires on victory, so this only needs to outlast a fight. */
    activeDurationTurns: number;
    statStatusIds: Record<"attack" | "magicPower" | "defense" | "speed", string>;
    regenStatusIdByTier: Record<ItemTier, string>;
  };
  /** Odds by floor depth; see `tierWeightsByDepth`. */
  shop: {
    floorsPerStep: number;
    anchorFirstFloor: number;
    tilt: number;
    maxStepsFromAnchor: number;
    anchorWeights: { consumable: Partial<Record<ItemTier, number>>; trophy: Partial<Record<ItemTier, number>> };
  };
  abilities: {
    dropChance: Record<"elite" | "boss", number>;
    /** How often a Rare drop is the guard's own and not a deeper guard's. */
    ownRareShare: number;
    depthCap: number;
    rarityWeightsByDepth: Record<"elite" | "boss", { atDepth1: Record<ArtifactRarity, number>; atDepthCap: Record<ArtifactRarity, number> }>;
    /** Copies Memory holds, main copies and spares alike. */
    capacity: number;
    /** Inclusive; every value between is as likely. */
    stardustPerGuard: Record<"elite" | "boss", { min: number; max: number }>;
    /** Entry n is the price of going from level n to n + 1. */
    mergeCost: Record<ArtifactRarity, number[]>;
    letGoStardust: Record<ArtifactRarity, { copy: number; perLevel: number }>;
    /** The price of changing to an ability is the last step at or below its level. */
    changeCost: Record<ArtifactRarity, { fromLevel: number; cost: number }[]>;
  };
  floorGeneration: {
    minRouteRooms: number;
    maxRouteRooms: number;
    minRestRoomsPerRoute: number;
    maxRestRoomsPerRoute: number;
    minEventRoomsPerRoute: number;
    /** The event cap on most floors; a floor rolls `manyEventsFloorChance` to raise it to `maxEventRoomsPerRoute`. */
    commonMaxEventRoomsPerRoute: number;
    maxEventRoomsPerRoute: number;
    manyEventsFloorChance: number;
    maxParallelLanes: number;
    /** The most lanes a single split opens; a lane can still split again inside up to `maxParallelLanes`. */
    maxLanesPerSplit: number;
    /** Chance a split with spare width gets a branch that leaves one lane and merges into the lane below it. */
    crossMergeChance: number;
    /** A cross branch holds `minLaneRooms` to this many rooms. */
    maxCrossBranchRooms: number;
    minLaneRooms: number;
    splitChance: number;
    nestedSplitChance: number;
    eventRoomWeight: number;
    restRoomWeight: number;
    generationAttempts: number;
    /** Room-type draws tried on one shape before a new shape is drawn. */
    typeAttemptsPerShape: number;
    unknownRoomsMeanAtFirstFloor: number;
    unknownRoomsMeanGrowthPerFloor: number;
    /** Depth past which the unknown-room mean stops growing. */
    unknownRoomsMeanCapDepth: number;
    unknownRoomsSpread: number;
    /** Each template is one possible combat room's monster tiers. */
    roomCompositionTemplates: ("weak" | "medium" | "strong")[][];
  };
}

export const BALANCE = balanceConfigJson as unknown as BalanceConfig;

const FEAR_TIER_ARRAYS = {
  fearTierThresholds: 3,
  fearAccuracyPenaltyByTier: 4,
  fearDamagePenaltyByTier: 4,
  ultimateMultiplierByFearTier: 4,
} as const;
for (const [key, length] of Object.entries(FEAR_TIER_ARRAYS)) {
  const value = BALANCE.combat[key as keyof typeof FEAR_TIER_ARRAYS];
  if (!Array.isArray(value) || value.length !== length) throw new Error(`balance-config combat.${key} must list ${length} numbers`);
}
if (BALANCE.combat.fearTierThresholds.some((v, i, all) => i > 0 && v <= all[i - 1]!)) {
  throw new Error("balance-config combat.fearTierThresholds must be strictly ascending");
}

for (const [tier, percent] of Object.entries(BALANCE.combat.stunResistPercentByTier)) {
  if (!(percent >= 0 && percent <= 100)) throw new Error(`balance-config combat.stunResistPercentByTier.${tier} must be between 0 and 100`);
}
if (!(Number.isInteger(BALANCE.combat.bossRage.everyRounds) && BALANCE.combat.bossRage.everyRounds >= 1)) {
  throw new Error("balance-config combat.bossRage.everyRounds must be a positive integer");
}

/** Why `config` is not a usable `combat.resistance` section, or `null` when it is. */
export function resistanceConfigError(config: ResistanceConfig): string | null {
  for (const key of ["maxReductionPercent", "minPercent", "maxPercent"] as const) {
    if (!Number.isFinite(config?.[key])) return `combat.resistance.${key} must be a finite number`;
  }
  if (config.maxReductionPercent < 0) return "combat.resistance.maxReductionPercent must not be negative";
  if (config.minPercent > 0 || config.maxPercent < 0) return "combat.resistance needs minPercent <= 0 <= maxPercent";
  if (config.maxPercent > 100) return "combat.resistance.maxPercent must not exceed 100";
  return null;
}

export function defenseConfigError(config: Pick<typeof BALANCE.combat, "defenseGroundBase" | "maxDefenseReductionPercent" | "defenseMitigationY">): string | null {
  for (const key of ["defenseGroundBase", "defenseMitigationY"] as const) {
    if (!Number.isFinite(config[key]) || config[key] <= 0) return `combat.${key} must be positive`;
  }
  const cap = config.maxDefenseReductionPercent;
  return Number.isFinite(cap) && cap >= 0 && cap <= 100 ? null : "combat.maxDefenseReductionPercent must be between 0 and 100";
}

const defenseError = defenseConfigError(BALANCE.combat);
if (defenseError) throw new Error(`balance-config ${defenseError}`);
if (!Number.isFinite(BALANCE.barter.defenseBonusBase) || BALANCE.barter.defenseBonusBase < 0) {
  throw new Error("balance-config barter.defenseBonusBase must be nonnegative");
}

const resistanceError = resistanceConfigError(BALANCE.combat.resistance);
if (resistanceError) throw new Error(`balance-config ${resistanceError}`);

/** Why `config` is not a usable `events.stardustChest` section, or `null` when it is. */
export function stardustChestConfigError(config: BalanceConfig["events"]["stardustChest"], bossStardust: number): string | null {
  const { sizes, weightsAtWeakest, weightsAtStrongest } = config ?? {};
  if (![sizes, weightsAtWeakest, weightsAtStrongest].every((list) => Array.isArray(list) && list.length > 0 && list.length === sizes.length)) {
    return "events.stardustChest needs three lists of the same length";
  }
  if (!sizes.every((size, i) => Number.isInteger(size) && size > (sizes[i - 1] ?? bossStardust))) {
    return "events.stardustChest.sizes must be rising whole numbers above abilities.stardustPerGuard.boss.max";
  }
  for (const weights of [weightsAtWeakest, weightsAtStrongest]) {
    if (!weights.every((w) => Number.isFinite(w) && w >= 0) || !weights.some((w) => w > 0)) {
      return "events.stardustChest weights must not be negative, with at least one above 0";
    }
  }
  return null;
}

const chestError = stardustChestConfigError(BALANCE.events.stardustChest, BALANCE.abilities.stardustPerGuard.boss.max);
if (chestError) throw new Error(`balance-config ${chestError}`);

/** Why `config` is not a usable `combat.accuracy` section, or `null` when it is. */
export function accuracyConfigError(config: AccuracyConfig): string | null {
  for (const key of ["baseHitPercent", "floorHitPercent", "neutralBand", "floorGap", "certainHitGap", "debuffThreshold", "debuffPercentPerPoint"] as const) {
    if (!Number.isFinite(config?.[key])) return `combat.accuracy.${key} must be a finite number`;
  }
  if (config.floorHitPercent < 0 || config.floorHitPercent > config.baseHitPercent || config.baseHitPercent > 100) {
    return "combat.accuracy needs 0 <= floorHitPercent <= baseHitPercent <= 100";
  }
  if (config.neutralBand < 0) return "combat.accuracy.neutralBand must not be negative";
  if (config.floorGap <= config.neutralBand || config.certainHitGap <= config.neutralBand) return "combat.accuracy.floorGap and certainHitGap must be above neutralBand";
  if (config.debuffPercentPerPoint < 0) return "combat.accuracy.debuffPercentPerPoint must not be negative";
  return null;
}

const accuracyError = accuracyConfigError(BALANCE.combat.accuracy);
if (accuracyError) throw new Error(`balance-config ${accuracyError}`);

/** Why `config` is not a usable `targeting` section, or `null` when it is. Shared with the game editor's save path. */
export function targetingConfigError(config: TargetingConfig): string | null {
  for (const key of ["lowHpRankScores", "fearRankScores", "damageRankScores"] as const) {
    const scores = config[key];
    if (!Array.isArray(scores) || scores.length === 0 || !scores.every((v) => typeof v === "number" && v > 0)) {
      return `targeting.${key} must be a non-empty list of numbers above 0`;
    }
  }
  if (!(typeof config.damageMemoryDecay === "number" && config.damageMemoryDecay >= 0 && config.damageMemoryDecay <= 1)) {
    return "targeting.damageMemoryDecay must be a number from 0 to 1";
  }
  for (const key of ["sameRange", "otherRange"] as const) {
    const score = config.rangeScores?.[key];
    if (!(typeof score === "number" && score > 0)) return `targeting.rangeScores.${key} must be a number above 0`;
  }
  const profiles = Object.entries(config.profiles ?? {});
  if (profiles.length === 0) return "targeting.profiles must define at least 1 aiPattern";
  for (const [pattern, weights] of profiles) {
    const keys = Object.keys(weights ?? {});
    if (keys.length !== TARGETING_FACTORS.length || !TARGETING_FACTORS.every((f) => keys.includes(f))) {
      return `targeting.profiles.${pattern} must set exactly ${TARGETING_FACTORS.join(", ")}`;
    }
    if (!TARGETING_FACTORS.every((f) => typeof weights[f] === "number" && weights[f] >= 0)) return `targeting.profiles.${pattern}: every weight must be a number >= 0`;
    const sum = TARGETING_FACTORS.reduce((total, f) => total + weights[f], 0);
    if (Math.abs(sum - 1) > 1e-9) return `targeting.profiles.${pattern}: weights must sum to 1 (got ${sum})`;
  }
  return null;
}

const targetingError = targetingConfigError(BALANCE.targeting);
if (targetingError) throw new Error(`balance-config ${targetingError}`);

/** Why the Faith sources in `rest` and `temple` are not usable, or `null` when they are. */
export function faithSourcesConfigError(config: Pick<BalanceConfig, "rest" | "temple">): string | null {
  const groups = config.rest?.chat?.faithByGroupSize;
  for (const size of ["2", "3", "4"] as const) {
    if (!(typeof groups?.[size] === "number" && Number.isFinite(groups[size]) && groups[size] >= 0)) return `rest.chat.faithByGroupSize.${size} must be a finite nonnegative number`;
  }
  const blood = config.temple?.giveBlood;
  const fractions: [string, unknown][] = [
    ["hpFloor", blood?.hpFloor],
    ["matching.minHpFraction", blood?.matching?.minHpFraction],
    ["matching.hpCost", blood?.matching?.hpCost],
    ["matching.lowMinHpFraction", blood?.matching?.lowMinHpFraction],
    ["other.minHpFraction", blood?.other?.minHpFraction],
    ["other.hpCost", blood?.other?.hpCost],
  ];
  for (const [key, value] of fractions) {
    if (!(typeof value === "number" && value >= 0 && value <= 1)) return `temple.giveBlood.${key} must be a number from 0 to 1`;
  }
  if (blood.matching.lowMinHpFraction > blood.matching.minHpFraction) return "temple.giveBlood.matching.lowMinHpFraction must not exceed minHpFraction";
  for (const [key, value] of [["matching.faithGain", blood.matching.faithGain], ["matching.lowFaithGain", blood.matching.lowFaithGain], ["other.faithGain", blood.other.faithGain]] as const) {
    if (!(typeof value === "number" && Number.isFinite(value) && value >= 0)) return `temple.giveBlood.${key} must be a finite nonnegative number`;
  }
  return null;
}

const faithSourcesError = faithSourcesConfigError(BALANCE);
if (faithSourcesError) throw new Error(`balance-config ${faithSourcesError}`);
