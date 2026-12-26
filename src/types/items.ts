import type { Monster } from "./monsters";
import type { LogEntry, Summon } from "./combat";
import type { Character } from "./characters";
import type { Id } from "./base";
import type { DamageType, SkillDefinition, SkillEffect, SkillTarget } from "./skills";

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

export interface ArtifactInstance {
  instanceId: string;
  artifactId: Id;
  grade: 0 | 1;
}

export interface ArtifactShieldOptions {
  durationTurns?: number;
  capacityPercent?: number;
}

export interface ArtifactShieldContribution {
  artifactInstanceId: string;
  amount: number;
  originalAmount?: number;
  turnsRemaining?: number;
  originalTurnsRemaining?: number;
  capacityPercent?: number;
  repairable?: false;
}

export type ArtifactActivationLimit =
  | { kind: "continuous" }
  | { kind: "room"; uses: 1 | 2 | 3; oncePerRound?: boolean }
  | { kind: "ownerTurn"; turns: 1 | 2 | 3 | 4 };

export interface ArtifactScaledStat {
  flat: number;
  percent: number;
  penalty?: true;
}

export type ArtifactStatPackage = Partial<
  Record<"attack" | "defense" | "magicPower" | "maxHp" | "maxMp", ArtifactScaledStat> &
  Record<"speed" | "accuracy" | "aggro", number>
>;

export type ArtifactCondition =
  | { kind: "fearAbove"; threshold: number }
  | { kind: "fearAtMost"; threshold: number }
  | { kind: "hpPercentAtMost"; threshold: number }
  | { kind: "hpPercentBeforeHitAtMost"; threshold: number }
  | { kind: "roundAtMost"; rounds: number }
  | { kind: "ownerTurnAtLeast" | "ownerTurnAtMost"; turns: number };
export type ArtifactAnimations = {
  animation?: string | null;
  healAnimation?: string | null;
  manaAnimation?: string | null;
  shieldAnimation?: string | null;
};

export type ArtifactOperation = ArtifactAnimations & (
  | { kind: "reduceFear"; amount: number }
  | { kind: "preventFearLoss"; amount?: number; freezeFearGainTurns?: number }
  | { kind: "reduceFearAtFaith"; amount: number; faithThreshold: number }
  | { kind: "shieldAfterFearLoss"; amount: number; percent: number }
  | { kind: "purgeAndHealAtTurnStart"; percent: number }
  | { kind: "reduceFearOfHealedAlly"; amount: number }
  | { kind: "reducePartyFearOnKill"; amount: number }
  | { kind: "refundMpOnKill" | "healFromSkillRecovery"; percent: number; maxPercent: number }
  | ({ kind: "shieldInjuredAlly"; percent: number; hpThreshold: number } & ArtifactShieldOptions)
  | { kind: "restoreMpAfterCalmHit" | "mitigateFasterAttacker" | "blockSingleTargetHit"; percent: number }
  | { kind: "healFromDirectDamage"; percent: number; maxPercent: number }
  | ({ kind: "healAndShieldOnKill"; percent: number; maxPercent: number; storeExcessHeal?: true } & ArtifactShieldOptions)
  | { kind: "applyStatusAfterDirectHit"; statusEffectId: Id; turns: number; basicOnly?: true; dotDamageBonusPercent?: number;
      chance?: number; chanceByExistingStacks?: number[]; ignoreStatusResistance?: true;
      secondStatusEffectId?: Id; secondStatusPercent?: number; secondStatusTurns?: number }
  | { kind: "shortenDebuffCooldown"; turns: number }
  | { kind: "transferPaidMp" | "restoreMpOnAllyBuff"; percent: number }
  | { kind: "shortenOtherCooldownsAndRefund"; turns: number; percent: number; requireOtherCooldown?: true }
  | { kind: "discountSkillMp"; percent: number; threshold: number; low?: true }
  | { kind: "surchargeSkillMp"; percent: number; damageBonus: number }
  | { kind: "payHpForDamage"; percent: number; damageBonus: number }
  | { kind: "conductSummons"; percent: number; perSummon: number }
  | ({ kind: "strikeOnSummonEnd"; percent: number; shieldPercent: number } & ArtifactShieldOptions)
  | { kind: "magicalResonance"; statusEffectId: Id; percent: number; turns: number }
  | { kind: "evadeAndReadyStrike"; percent: number; turns: number }
  | { kind: "amplifyItemRecovery" | "amplifyAfflictedHeal"; percent: number }
  | { kind: "mitigateAtLowHp"; percent: number; hpThreshold: number }
  | { kind: "dispelListedBuff"; statuses: Id[] }
  | { kind: "coordinateHit"; percent: number; allyHealPercent: number }
  | { kind: "speedKillMomentum"; percent: number; attackStatus: Id; speedStatus: Id }
  | { kind: "transferFearThreshold"; amount?: number }
  | { kind: "fearGainRelief"; amount: number; threshold: number; hostileOnly?: true; crossingOnly?: true; shieldPercent?: number; seal?: true }
  | { kind: "cancelHarmfulStatus" }
  | { kind: "shareFearRelief"; amount: number }
  | { kind: "inspireQueuedAttacker"; percent: number; turns: number }
  | { kind: "burnAfterDebuff"; statusEffectId: Id; faithThreshold: number; turns: number; dotDamageBonusPercent?: number }
  | { kind: "refundMpOnStatus"; statusEffectId: Id; percent: number; maxPercent: number }
  | { kind: "selfAfflictAndSpread"; percent: number; turns: number; pool: { id: Id; weight: number }[] }
  | { kind: "deathPower"; required?: Id[]; mode?: "any" | "all"; anyDotExceptHex?: true; percent: number; damageType?: DamageType; allEnemies?: true; statusEffectId?: Id; followUpDamage?: number }
  | { kind: "armDamageAfterHostileHit"; percent: number; turns: number }
  | { kind: "armWard"; percent: number; hpThreshold: number }
  | { kind: "extendStackedStatus"; statusEffectId: Id; maxTurns: number; ordinaryCap: number }
  | { kind: "tradeStatusTickForHeal"; statusEffectId: Id; percent: number; allowFullHp?: true }
  | { kind: "statusFinisher"; statusEffectId: Id; percent: number; stacksToConsume?: number }
  | { kind: "boostAfterHit"; statusEffectId: Id; stat: "attack" | "defense"; percent: number }
  | { kind: "statusAfterEnemyTurn"; statusEffectId: Id; percent?: number; secondStatusEffectId?: Id; secondStatusPercent?: number; secondStatusTurns?: number }
  | { kind: "retaliate"; percent: number; scaling: "attack" | "power"; damageType: DamageType; afflictedOnly?: true; statusEffectId?: Id; statusTurns?: number }
  | { kind: "heatRetaliation"; percent: number; threshold: number; statusEffectId?: Id; statusChance?: number }
  | { kind: "ultimateBlast"; percent: number; damageType?: DamageType }
  | { kind: "openingLightning"; percent: number; stunStatusEffectId?: Id; stunChance?: number }
  | ({ kind: "healAndShieldVulnerable"; percent: number; hpThreshold: number; shieldPercent: number } & ArtifactShieldOptions)
  | { kind: "cleanseSelfAndShield"; percent: number }
  | { kind: "targetOffense"; gate: "fullHp" | "hpAbove" | "hpAtMost" | "harmfulFamilies" | "defenseDebuff" | "poison";
      percent: number; threshold?: number; paid?: "magic" | "physical"; defenseBypass?: true; cooldownReduction?: number; damageType?: DamageType; statusEffectId?: Id }
  | { kind: "actionOffense"; gate: "cleanPaidMagic" | "wounded" | "basic" | "lowFaith";
      percent: number; threshold?: number; paidPenalty?: number; healingPercent?: number }
  | { kind: "fasterWearerBonus"; percent: number; gapPercent: number; slowerPenalty: number }
  | { kind: "retaliatoryDamageBonus"; percent: number; fasterBonus: number; priorAttackerBonus: number }
  | { kind: "bonusVictoryCoins"; percent: number }
  | { kind: "convertManaToShield"; hpThreshold: number; currentMpPercent: number; maxMpPercent: number; shieldPerMp: number }
  | { kind: "shieldAndMitigateAtLowHp"; percent: number; shieldPercent: number }
  | { kind: "strikeAfterBasicKill" | "strikeDamagedMagicTarget"; percent: number }
  | { kind: "mitigateHeavyHit"; percent: number; hpThreshold: number }
  | ({ kind: "guardInjuredAlly"; hpThreshold: number } & ArtifactGuardRecovery)
  | { kind: "rationAtRoomCompletion"; satietyThreshold: number; healPercent: number; drainReductionPercent: number }
  | { kind: "healBaseHpPercent" | "refundPaidMpPercent" | "restoreBaseMpPercent"; percent: number }
  | { kind: "refundMpForRemovedTurns"; percentPerTurn: number; maxPercent: number; permanentTurns: number }
  | { kind: "shortenCleansedCooldown"; turns: number }
  | { kind: "shortenKillingCooldown"; turns: number }
  | { kind: "spreadSkillHeal" | "healWearerAfterDamage"; percent: number }
  | { kind: "shieldHighestAggro"; percent: number; currentHpPercent?: true; durationTurns?: number }
  | ({ kind: "shieldHealedAlly" | "shieldPartyAfterCleanse" | "shieldWearerAfterDamage"; percent: number; currentHpPercent?: true } & ArtifactShieldOptions)
  | { kind: "recycleBrokenShield" | "mitigateInterception" | "healInterceptedAlly" | "rallyAfterInterception"; percent: number }
  | ({ kind: "shieldBeforeHostileAction"; percent: number } & ArtifactShieldOptions)
  | { kind: "shieldInjuredSummon"; percent: number; hpThreshold: number }
  | { kind: "healWhileShielded"; percent: number }
  | { kind: "skillSealOnHit"; statusEffectId: Id; chance: number; turns: number; teamMpPercent: number; wearerMpPercent: number }
  | { kind: "holyBurnPaidSkill"; statusEffectId: Id; turns: number; faithCost: number; singleTargetChance: number; multiTargetChance: number; refundFaith: number; wearerDamageBonusPercent: number }
  | { kind: "poisonGatedBurst"; selfPoisonStatusEffectId: Id; poisonRankStatusEffectIds: [Id, Id, Id]; turns: number; damagePercent: number }
  | { kind: "armBasicAfterHostileHit"; flatDamage: number; attackPercent: number; turns: number }
  | { kind: "applyRandomStatusAtTurnStart"; statusEffectId: Id; turns: number }
  | { kind: "markRandomEnemy"; statusEffectId: Id; turns?: number; replaceOnDeath?: true }
  | { kind: "bonusAgainstMarkedTarget"; statusEffectId: Id; percent: number; halfForBossElite?: true }
  | { kind: "bonusAgainstStatus"; statusEffectId: Id; percent: number }
  | { kind: "repairPartialShield" }
  | { kind: "growShieldOnBreak"; basePercent: number; growthPercent: number; capacityPercent: number }
  | ({ kind: "shieldAfterEnemyHit"; damagePercent: number } & ArtifactShieldOptions)
  | { kind: "healOnSummonKilledByEnemy"; percent: number }
  | { kind: "splitDamageWithLinkedAlly"; percent: number }
  | { kind: "skillOutputAfterKill"; percent: number; maxPercent: number; turns: number }
  | { kind: "mitigateFirstHits"; percent: number; hits: number; durationTurns: number }
  | { kind: "markAttackerAfterInterception"; statusEffectId: Id; percent: number; turns: number }
  | { kind: "destroyingSkillProc"; chance: number; totalDamageBonusPercent: number; loseGrantedMpBonusHp: true }
  | { kind: "statsAtSatiety"; threshold: number; attackPercent: number; magicPowerPercent: number; defensePenaltyPercent: number }
  | { kind: "shieldOnHpCrossing"; hpThreshold: number; shieldPercent: number; durationTurns: number }
  | { kind: "mitigateWhileShielded"; percent: number }
  | { kind: "storeOverhealing"; percent: number }
  | { kind: "fearGainOnAllyBuff"; percent: number; turns: number; maxPercent?: number }
  | { kind: "healMissingHpAtRoomStart"; percent: number }
  | { kind: "roomStartFearShield"; amount: number; turns: number }
  | { kind: "shieldBearerMaxHp"; percent: number; durationTurns: number }
  | { kind: "healCooldownOutputBuff"; cooldownTurns: number; outputPercent: number; expiresAfterRounds: number }
  | { kind: "freezeFearGain"; turns: number }
  | { kind: "refreshDebuffCooldown" }
  | { kind: "markAttackerAfterDodge"; statusEffectId: Id; turns: number; percent: number }
  | { kind: "restoreMpOnSingleAllySkill"; percent: number }
);
export interface ArtifactGuardRecovery {
  healAnimation?: string | null;
  basePercent: number;
  lossPercent: number;
  fear: number;
}
export interface ArtifactHostileTarget {
  target: Character | Summon;
  interceptedAlly?: Character;
  highestAggro?: boolean;
}
export interface ArtifactDamageTarget extends ArtifactHostileTarget {
  hpBefore?: number;
  hpAfter?: number;
  transferred?: true;
  shieldBefore?: number;
  hpLost: number;
  shieldAbsorbed: number;
  brokenArtifactShieldInstanceIds?: string[];
  guardRecovery?: ArtifactGuardRecovery;
  afflicted?: boolean;
}
export interface ArtifactSkillPayment {
  mp: number;
  hp: number;
  bonus: number;
  commit(token: ArtifactEventToken, draw?: () => number): void;
}
export interface ArtifactAttackProfile {
  draw?: () => number;
  basic: boolean;
  startingHp?: number;
  mpPaid: number;
  magic: boolean;
  damaging: boolean;
  healing: boolean;
  skillId?: Id;
}
export interface ArtifactRecovery {
  modifier(target: Character, resource: "hp" | "mp", amount: number): number;
  finish(log: LogEntry[]): void;
}
export interface ArtifactOffense {
  modifierFor(target: Monster, magic?: boolean): { bonus: number; penalty: number; armorBypass?: number; offensiveStatBonus?: number };
  healingBonus?: number;
  skillOutputBonus?: number;
  finishHit?(target: Monster, unboosted: number, damageWithBonus: (bonus: number) => number, log: LogEntry[]): number;
  recordHpDamage(targetId: Id, magic?: boolean): void;
  finish(log: LogEntry[]): void;
}
export interface DirectArtifactAction {
  actionId?: ArtifactEventToken;
  ultimate?: boolean;
  mpPaid: number;
  magicDamagedEnemies?: Id[];
  physicalDamage?: boolean;
  magic: boolean;
  basic: boolean;
  killed: boolean;
  hpLost: number;
  enemiesAlreadyActing?: ReadonlySet<Id>;
  previousDamageBy?: ReadonlyMap<Id, readonly Id[]>;
  killedSlowerEnemy?: boolean;
  affected: Id[];
  enemies: Monster[];
  targets?: Monster[];
  hits?: DirectArtifactHit[];
  killedEnemyIds?: Id[];
  skillTargetType?: SkillDefinition["target"];
  ownClassSkill?: boolean;
  draw?: () => number;
}
export interface DirectArtifactHit {
  targetId: Id;
  damageBeforeDefense: number;
  hpLost: number;
  magic: boolean;
  hitIndex: number;
  killed: boolean;
  barTransition: boolean;
}
export interface ArtifactHealRecipient {
  preHealHpShare?: number;
  targetId: Id;
  effectiveHp: number;
  effectiveNoncriticalHp: number;
  overheal?: number;
}
export interface CleansedArtifactStatus {
  targetId: Id;
  statusEffectId: Id;
  remainingTurns: number;
  originalDuration?: number;
}
export type ArtifactEvent = { token: ArtifactEventToken } & (
  | { kind: "roomStarted"; ownerId?: Id; enemies?: Monster[]; chooseEnemy?: (enemies: Monster[]) => Monster; draw?: () => number }
  | { kind: "roundEnded" }
  | { kind: "recoveryModifier"; ownerId: Id }
  | { kind: "skillPayment"; ownerId: Id }
  | { kind: "outgoingAttack"; ownerId: Id }
  | { kind: "summonEnded"; ownerId: Id; enemies: Monster[]; cause?: "enemyAttack" | "dot" | "expired" | "manualDismiss" | "selfCost" | "summonerDeath" }
  | { kind: "enemyDied"; enemy: Monster; enemies: Monster[]; deathBy?: "dot" | "direct" | "other"; deathStatusEffectId?: Id; artifactTerminalDeath?: true; draw?: () => number }
  | { kind: "combatVictory"; baseCoins: number; bonusCoins: number }
  | { kind: "roomCompleted"; satiety: number; drain: number }
  | { kind: "ownerTurnStarted"; ownerId: Id; summons?: Summon[]; enemies?: Monster[]; chooseEnemy?: (enemies: Monster[]) => Monster; draw?: () => number }
  | { kind: "hostileFearPending"; target: Character; amount: number; spent: Set<Id> }
  | { kind: "fearGained"; ownerId: Id; before: number; hostile: boolean }
  | { kind: "harmfulStatusLanding"; ownerId: Id; canceled: boolean; attackId?: number }
  | { kind: "skillRelievedFear"; ownerId: Id; recipients: Id[]; attackers: { id: Id; acted: boolean; offense: number }[] }
  | { kind: "fearLossRolled"; ownerId: Id; prevented: boolean }
  | { kind: "fearActionLost"; ownerId: Id }
  | { kind: "ownerTurnEnded"; ownerId: Id }
  | { kind: "paidSkillExecuted"; ownerId: Id; mpPaid: number; killedEnemy?: boolean; skillId?: Id; ordinary?: boolean; buffedAllies?: Id[]; inflictedStatuses?: Id[] }
  | { kind: "ownSkillExecuted"; ownerId: Id; skillId: Id; mpPaid: number; targets: Monster[]; targetedEnemies?: Monster[]; hits?: DirectArtifactHit[]; allyTargetIds?: Id[]; buffedAllyIds?: Id[]; skillTargetType: SkillDefinition["target"]; allyRecipient?: Character; ordinary?: boolean; draw?: () => number }
  | ({ kind: "directActionResolved"; ownerId: Id } & DirectArtifactAction)
  | { kind: "basicAttackHit"; ownerId: Id }
  | { kind: "paidDebuffResolved"; ownerId: Id; skillId: Id; mpPaid?: number; ordinary?: boolean; targets?: Monster[] }
  | { kind: "skillKilled"; ownerId: Id; skillId: Id; basic?: boolean; channelPulse?: true }
  | { kind: "skillHealed"; ownerId: Id; ordinary: boolean; recipients: ArtifactHealRecipient[] }
  | { kind: "statusesCleansed"; ownerId: Id; ordinary: boolean; removed: CleansedArtifactStatus[] }
  | { kind: "hostileActionStarted"; targets: ArtifactHostileTarget[]; mitigation: Map<Id, number>; attackerSpeed?: number }
  | { kind: "interceptionProposed"; ally: Character; candidates: Character[]; selection?: { guardian: Character; recovery: ArtifactGuardRecovery } }
  | { kind: "evadableHit"; ownerId: Id; evaded: boolean; attacker?: Monster; naturalDodge?: true }
  | { kind: "hostileHit"; ownerId: Id; singleTarget: boolean; damage: number; blocked: number; used: Set<string> }
  | { kind: "hostileDamage"; direct: boolean; targets: ArtifactDamageTarget[]; attacker?: Monster; enemies?: Monster[]; attackId?: number; sourceKind?: "enemy" | "dot" | "reaction" | "selfCost" | "artifact"; enemyHit?: boolean; draw?: () => number }
);

export interface ArtifactRule {
  key: string;
  event: ArtifactEvent["kind"];
  limit: ArtifactActivationLimit;
  conditions: ArtifactCondition[];
  operations: ArtifactOperation[];
}

export interface ArtifactUpgradeProfile {
  limits?: Record<string, ArtifactRule["limit"]>;
  conditions?: Record<string, ArtifactCondition[]>;
  statPackage?: ArtifactStatPackage;
  rules?: Record<string, ArtifactRuleOverride>;
}

export interface ArtifactRuleOverride {
  amount?: number;
  turns?: number;
  percent?: number;
  maxPercent?: number;
  shieldPercent?: number;
  healingPercent?: number;
  allyHealPercent?: number;
  perSummon?: number;
  flatDamage?: number;
  attackPercent?: number;
  chance?: number;
  dotDamageBonusPercent?: number;
  stacksToConsume?: number;
  teamMpPercent?: number;
  wearerMpPercent?: number;
  capacityPercent?: number;
  growthPercent?: number;
  damagePercent?: number;
  followUpDamage?: number;
  basePercent?: number;
  statusEffectId?: Id;
  secondStatusEffectId?: Id;
  secondStatusPercent?: number;
  secondStatusTurns?: number;
  totalDamageBonusPercent?: number;
  magicPowerPercent?: number;
  defensePenaltyPercent?: number;
  hpThreshold?: number;
  durationTurns?: number;
  faithCost?: number;
  singleTargetChance?: number;
  multiTargetChance?: number;
  refundFaith?: number;
  wearerDamageBonusPercent?: number;
  cooldownTurns?: number;
  outputPercent?: number;
  expiresAfterRounds?: number;
}

export interface ArtifactEventToken {
  floorDepth: number;
  roomId: Id;
  sequence: number;
  round: number;
}

export interface ArtifactRuleClock {
  uses: number;
  readyAtOwnerTurn: number;
  lastRound: number;
  lastEvent: number;
}

export interface ArtifactPreparedEffect {
  ownerId: Id;
  kind: "damage" | "ward" | "strike" | "basicStrike" | "cancelStatus" | "conducting";
  percent: number;
  expiry?: number;
  artifactId: Id;
  instanceId: string;
  consumeOnHpDamage?: true;
  perSummon?: number;
  targetId?: Id;
  flatDamage?: number;
}
export interface ArtifactRoomClock {
  round: number;
  eventSequence: number;
  ownerTurns: Record<Id, number>;
  rules: Record<string, ArtifactRuleClock>;
  completionSampled?: true;
  roomStarted?: true;
  enemiesInitialized?: true;
  firstHitWards?: Record<Id, { percent: number; hits: number; expiresAt: number }>;
  markedEnemies?: Record<Id, Id>;
  fearShields?: Record<Id, { amount: number; expiresAt: number }>;
  fearReduction?: Record<Id, { percent: number; expiresAt: number }>;
  canceledDebuffAction?: Record<Id, number>;
  skillOutput?: Record<string, { ownerId: Id; skillId: Id; percent: number; round?: number; expiry?: number; consumedAt?: number }>;
  heat?: Record<Id, number>;
  prepared?: Record<string, ArtifactPreparedEffect>;
  rallies?: Record<Id, { percent: number; expiresAfterRound: number }>;
  shieldGrowth?: Record<Id, { initial: number; breaks: number }>;
  linkedCharacters?: Record<Id, Id>;
  linkedTransfer?: Record<Id, { round: number; attackId: number }>;
  overhealBank?: Record<Id, number>;
  fearFreezeUntilOwnerTurn?: Record<Id, number>;
}

export interface ArtifactRuntimeState {
  floorDepth: number;
  rooms: Record<Id, ArtifactRoomClock>;
}

export type LegacyEquipmentEffect =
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
  | { kind: "debuffResist"; percent: number };

export type ArtifactEffect = LegacyEquipmentEffect | { kind: "curseAggroBoost"; amount: number };

export interface ArtifactDefinition {
  id: Id;
  name: string;
  description: string;
  rarity: ArtifactRarity;
  effects: ArtifactEffect[];
  statPackage?: ArtifactStatPackage;
  rules?: ArtifactRule[];
  upgradeProfile?: ArtifactUpgradeProfile;
  forgeExclusion?: "cursed" | "narrative" | "specialist" | "design";
  isCursed?: boolean;
  partyFaithLossReductionPercent?: number;
  satietyDrain?: { percent: number; belowThreshold: number; belowPercent: number };
  summonActionBonus?: 1;
  skillCostIncreasePercent?: number;
  blocksConsumableMp?: true;
  dotDamageReductionPercent?: number;
  skillHealingPenaltyPercent?: number;
  statusStackBonus?: { statusEffectId: Id; extra: 1 };
  /** Excluded from every roll except these sources, opted into via `rollArtifact`'s `allowRestrictedSource` (the "boss" table alone doesn't imply a Boss kill). */
  restrictedDropSources?: ArtifactRestrictedSource[];
  /** While equipped, the Leave ending's ambush never lands. */
  escapesLeaveAmbush?: boolean;
}

/** A source that can roll a restricted artifact: a Boss kill, or an `hpGamble` event payment. */
export type ArtifactRestrictedSource = "boss" | "hpGamble";

/** An `aggro` statBoost, which `ArtifactEffect` reserves for the cursed `curseAggroBoost`. */
export type AbilityOnlyEffect = { kind: "statBoost"; stat: "aggro"; amount: number; minPercent?: number };

export type AbilityEffect = LegacyEquipmentEffect | AbilityOnlyEffect;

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
