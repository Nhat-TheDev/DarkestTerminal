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
  /** An ability's shield: it takes damage and counts toward the ceiling, and no Artifact rule sees it. */
  ofAbility?: true;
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
  /** An Artifact's or ability's shield took a whole blow: still a hit, though both amounts read 0 for an ability's. A status shield does not count. */
  absorbedWhole?: boolean;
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

/** Something a hero's ability stores during a fight and later spends or holds. */
export type CounterId = "stance" | "footing" | "strikes" | "wellspring" | "marrow" | "blood" | "insight" | "charge" | "thorns" | "souls" | "heat" | "font";

export type CounterTrigger = "hitTaken" | "allyHitTaken" | "skillUsed" | "mpPaid" | "partyHitOrAfflicted" | "overheal" | "newAction" | "partyAction" | "heroStruck" | "action" | "partyMpPaid";

export type LegacyEquipmentEffect =
  /** `minPercent`: boost is the larger of `amount` or `base * minPercent / 100`, `base` being the class-plus-level stat before any modifier. */
  | { kind: "statBoost"; stat: "attack" | "defense" | "maxHp" | "maxMp" | "magicPower" | "speed"; amount: number; minPercent?: number }
  | { kind: "reflectDamage"; percent: number }
  /** `chance` is a percent per damaging hit. */
  | { kind: "poisonOnHit"; chance: number; statusEffectId: Id; durationTurns: number }
  | { kind: "lifesteal"; percent: number }
  /** `lifesteal` for the damage over time the bearer inflicted. */
  | { kind: "statusLifesteal"; percent: number; statusEffectId?: Id }
  /** `lifesteal` for the damage of the bearer's summons and devices. */
  | { kind: "summonLifesteal"; percent: number }
  /** `percent` of the lifesteal full HP turns away becomes a shield, up to `capPercent` of base max HP held at once. */
  | { kind: "overhealShield"; percent: number; capPercent: number }
  | { kind: "dodgeChance"; chance: number }
  /** `minPercent` floors the heal at `baseMaxHp * minPercent / 100` (class-plus-level max HP, not the live one). */
  | { kind: "healOnKill"; amount: number; minPercent?: number }
  /** With `offenseMultiplierPercent`, a mitigated hit scaling off the bearer's base attack/magicPower; absent = fixed, unmitigated `amount`. */
  | { kind: "autoDamage"; animation?: string | null; amount: number; offenseMultiplierPercent?: number; isMagic?: boolean }
  | { kind: "expBoost"; percent: number }
  | { kind: "fearResist"; percent: number }
  /** `fearResist` for every living hero, while the bearer lives. */
  | { kind: "partyFearResist"; percent: number }
  /** Fear taken off each ally the bearer's own skill helped. */
  | { kind: "easeFear"; amount: number }
  /** Output percent for the next action of each ally the bearer's own skill helped; several do not add up. */
  | { kind: "helpedOutput"; percent: number }
  | { kind: "cooldownReduction"; turns: number }
  /** Percent chance the bearer's hit and debuff rolls succeed outright; independent chances across sources. */
  | { kind: "alwaysHit"; chance: number; on?: "watched" }
  /** Relative cut to enemy debuff land chance (60% at 30 becomes 42%; no `chance` counts as 100%); stacks multiplicatively. */
  | { kind: "debuffResist"; percent: number }
  | { kind: "directDamage"; percent: number }
  /** The first damaging action of a fight, or with `every` each nth one after it. */
  | { kind: "countedStrike"; percent: number; every?: number }
  /** Stronger damage, healing and shields, statuses left behind, summons and devices. `after` waits for what came before. */
  | { kind: "output"; percent: number; paidSkillOnly?: true; after?: "basicAttack" | "dodge" }
  /** With `on: "watched"`, for any action, not paid skills alone. */
  | { kind: "statusTurns"; turns: number; after?: "basicAttack" | "dodge"; on?: "watched" }
  /** Each attack in a row on the watched enemy leaves it exposed: `percent` per attack, up to `limit`. */
  | { kind: "watchedExposure"; statusEffectId: Id; percent: number; limit: number; durationTurns: number }
  /** Relative raise of the MP a basic attack recovers. */
  | { kind: "basicAttackMp"; percent: number }
  /** MP off the next paid skill once `after` has happened, on top of any Artifact discount. */
  | { kind: "skillDiscount"; percent: number; after: "basicAttack" | "dodge" }
  /** A status the bearer takes once for each enemy action that hits them. */
  | { kind: "statusOnHitTaken"; statusEffectId: Id; durationTurns: number }
  /** `percent` of base max HP. */
  | { kind: "turnStartHeal"; percent: number }
  /** Heals the bearer receives, and those their own skills give others. */
  | { kind: "healingBonus"; percent: number }
  /** Nothing at full HP, `percent` at 0 HP, a straight line between. */
  | { kind: "missingHp"; benefit: "mitigation" | "output" | "debuffResist"; percent: number }
  /**
   * Fills `counter`: `amount` for each `on`, or that percent of the MP paid for "mpPaid". One effect of a counter
   * names its `limit`, a percent of that base stat with `limitOf`.
   */
  | { kind: "counter"; counter: CounterId; on: CounterTrigger; amount: number; limit?: number; limitOf?: "maxMp" | "maxHp" }
  /** Stronger actions for each point held; with `atFull`, `percent` at the limit and a share of it below. */
  | { kind: "counterOutput"; counter: CounterId; percent: number; atFull?: true }
  /** Less direct damage for the party from an enemy skill already used in this fight. */
  | { kind: "seenSkillMitigation"; percent: number }
  /** The other heroes gain `percent` of the output `counter` gives the bearer. */
  | { kind: "shareCounterOutput"; counter: CounterId; percent: number }
  /** At the limit, no new harmful status from an enemy lands on the bearer. */
  | { kind: "counterImmunity"; counter: CounterId }
  /** A landed basic attack gives the counter to the most wounded ally as HP. */
  | { kind: "counterHeal"; counter: CounterId }
  /** A basic attack that lands spends `counter`: `percent` of the higher offense for each point; `needsFull` waits for the limit. */
  | { kind: "counterBlast"; counter: CounterId; percent: number; reach: "target" | "all"; needsFull?: true; spends?: number; damageType?: DamageType; animation: string | null }
  /** `counterBlast` strikes every enemy when the counter was full. */
  | { kind: "counterBlastToAll"; counter: CounterId }
  /** Put on whoever a blast strikes; an Elite or Boss gets the guard pair instead. */
  | { kind: "blastStatus"; statusEffectId: Id; durationTurns: number; guardStatusEffectId: Id; guardDurationTurns: number }
  /** Raises what `reflectDamage` sends back by `percent` for each point held. */
  | { kind: "counterReflect"; counter: CounterId; percent: number }
  /** A hit on another hero sends back `percent` of what the bearer's own reflection would. */
  | { kind: "reflectForAllies"; percent: number }
  /** A blast shields the bearer for `percent` of base max HP. */
  | { kind: "blastShield"; percent: number }
  /** A blast leaves `percent` of what it spent in the counter, rounded down. */
  | { kind: "blastKeeps"; percent: number }
  /** A blast heals the bearer for `percent` of the HP it took. */
  | { kind: "blastHeal"; percent: number }
  /** Every other hero recovers `percent` of that heal. */
  | { kind: "blastHealShare"; percent: number }
  /** A blast takes `count` harmful statuses off each other hero. */
  | { kind: "blastCleanse"; count: number }
  /** A blast puts the status on each other hero. */
  | { kind: "blastAllyStatus"; statusEffectId: Id; durationTurns: number }
  /** While `counter` holds a fill, the bearer's next skill with an MP cost is free and has that much more output. */
  | { kind: "fullCounterFree"; counter: CounterId; percent: number }
  /** After that free skill, the next ally's costs no MP either. */
  | { kind: "freeNextAlly" }
  /** `counter` holds this many fills; a use at two or more frees every ally's next skill. */
  | { kind: "counterFills"; counter: CounterId; count: number }
  /** As each round starts, the enemy longest left alone is struck and takes the status. */
  | { kind: "drag"; percent: number; statusEffectId: Id }
  /** Less direct damage to the bearer from an enemy pulled this round. */
  | { kind: "dragMitigation"; percent: number }
  /** More enemies are pulled, and a lone one takes `percent` more from the pull. */
  | { kind: "dragMore"; count: number; percent: number }
  /** Harmful statuses enemies aim at allies land on the bearer. */
  | { kind: "bearStatuses" }
  /** The pull is this much stronger for each harmful status on the bearer. */
  | { kind: "dragPerHarm"; percent: number }
  /** As each round begins, a shield on the bearer and the most wounded other hero, a share of the bearer's base max HP. */
  | { kind: "seal"; percent: number }
  /** A hero under a Seal throws off one harmful status a round. */
  | { kind: "sealWard" }
  /** On the enemy that broke a Seal. */
  | { kind: "sealBreakStatus"; statusEffectId: Id; durationTurns: number }
  /** What is left of a Seal joins the next, up to this share of the bearer's base max HP. */
  | { kind: "sealCarries"; percent: number }
  /** Each damaging action leaves a Thread on each enemy hit; at `count` the web closes, and that enemy needs one more. */
  | { kind: "web"; count: number; percent: number; statusEffectId: Id; durationTurns: number; guardStatusEffectId: Id; guardDurationTurns: number }
  /** The first other hero to hit an enemy each round leaves a Thread too. */
  | { kind: "webFromAllies" }
  /** Extra direct damage from everyone on an enemy the web holds. */
  | { kind: "webExposure"; percent: number }
  /** The last enemy the hero hit; `limit` is the most Form it builds. */
  | { kind: "opponent"; limit: number }
  /** For each Form. */
  | { kind: "opponentDamage"; percent: number }
  | { kind: "opponentMitigation"; percent: number }
  /** At full Form, at each round's end. */
  | { kind: "opponentCooldown"; turns: number }
  /** A new opponent costs this much Form, instead of all of it. */
  | { kind: "opponentKeeps"; cost: number }
  /** The share of `opponentDamage` the other heroes gain. */
  | { kind: "opponentShare"; percent: number }
  /** The steps of a drill follow each other in the order they are listed. */
  | { kind: "drillStep"; step: DrillStep; percent: number }
  /** Guard and mend, for the most wounded other hero. */
  | { kind: "drillShare"; percent: number }
  /** One more turn that holds every step. */
  | { kind: "drillFinale" }
  /** Fear lowers neither the bearer's accuracy nor their damage. */
  | { kind: "ignoreFearPenalty" }
  /** Each of the bearer's actions orders the next ally's: it cannot miss and has `percent` more output. */
  | { kind: "order"; percent: number }
  /** A hero who carries out an order loses `amount` Fear. */
  | { kind: "orderEasesFear"; amount: number }
  /** After `every` orders carried out, the next goes to every other hero. */
  | { kind: "orderToAll"; every: number }
  /** What the status still holds on an enemy is drained at once, before the blast strikes. */
  | { kind: "blastBurst"; statusEffectId: Id }
  /** Another hero who would fall stays at 1 HP for `amount` of `counter`, `step` more with each save of the fight. */
  | { kind: "counterSave"; counter: CounterId; amount: number; step: number }
  /** More direct damage for each point held, on the next damaging action, which spends them all. */
  | { kind: "counterDamage"; counter: CounterId; percent: number }
  /** Spending the counter through `counterDamage` also shields every other hero for `percent` of base max HP for each point. */
  | { kind: "counterShieldAllies"; counter: CounterId; percent: number }
  /** Less direct damage taken for each point held. */
  | { kind: "counterMitigation"; counter: CounterId; percent: number }
  /** A basic attack that lands turns what `counter` holds into MP, as far as it fits. */
  | { kind: "counterMp"; counter: CounterId }
  /** The ally with the smallest share of MP recovers `percent` of what the bearer drew. */
  | { kind: "counterMpShare"; percent: number }
  /** Drawing a full `counter` makes the next skill stronger. */
  | { kind: "fullCounterOutput"; counter: CounterId; percent: number }
  /** Each point held raises the `dodgeChance` declared beside it; a dodge empties the counter. */
  | { kind: "counterDodge"; counter: CounterId; chance: number }
  /** After a dodge: first in the next round's turn order. */
  | { kind: "actFirst"; after: "dodge" }
  /** After a dodge: the next direct hit of the bearer's own action that lands is critical. */
  | { kind: "sureCrit"; after: "dodge" }
  /** A basic attack that lands strikes once more, at `percent` strength. */
  | { kind: "extraStrike"; percent: number }
  /** Every `every`th action happens twice, the second time at `percent` strength. */
  | { kind: "repeatAction"; every: number; percent: number }
  /** The action that happens twice starts no cooldown. */
  | { kind: "repeatKeepsReady" }
  /** Each action leaves an afterimage, one at a time; an enemy action that would hit the bearer may strike it instead. */
  | { kind: "afterimage"; chance: number }
  /** A struck afterimage repeats the bearer's last damaging action on the attacker, at `percent` strength. */
  | { kind: "afterimageRepeat"; percent: number }
  /** The afterimage can take a hit meant for an ally, with a chance of its own. */
  | { kind: "afterimageForAllies"; chance: number }
  /** A shield of `percent` of base max HP the fight begins with; broken, it grows back `regrowRounds` rounds later and until then output is `outputPercent` higher. */
  | { kind: "stoneShell"; percent: number; regrowRounds: number; outputPercent: number }
  /** A breaking shell strikes every enemy for `percent` of the bearer's higher offense. */
  | { kind: "shellShards"; percent: number }
  /** A landed basic attack breaks the shell and adds `percent` of what was left to each shard. */
  | { kind: "shellRelease"; percent: number }
  /** One more strike for each point of `counter`, all spent by that basic attack. */
  | { kind: "counterStrikes"; counter: CounterId }
  /** Each added strike puts the status on the enemy it hits. */
  | { kind: "strikeStatus"; statusEffectId: Id; durationTurns: number }
  /** A damaging action puts the status on each enemy it hits, its ticks at `percent` strength. */
  | { kind: "statusOnStrike"; statusEffectId: Id; durationTurns: number; percent: number }
  /** A damaging action first drains at once what the status still holds on each enemy it hits. */
  | { kind: "tearStatus"; statusEffectId: Id }
  /** Keeps the statuses `on` names for the next damaging action; one effect of a kit names the `limit`. */
  | { kind: "holdStatus"; on: "thrownOff" | "landed" | "allyThrownOff"; limit?: number }
  /** Allies gain this share of the bearer's own ability `debuffResist`. */
  | { kind: "shareDebuffResist"; percent: number }
  /** At each round's end, heals the share of the HP lost to damage in it. */
  | { kind: "roundHeal"; percent: number; when?: "dealtNoDamage" }
  /** The most wounded ally heals this percent of what `roundHeal` gave the bearer. */
  | { kind: "roundHealShare"; percent: number }
  /** More direct damage to an enemy an ally or summon has hit since the bearer's last action; with `summonsToo`, the bearer's summons deal it as well. */
  | { kind: "packHunt"; percent: number; summonsToo?: true }
  /** More of `packHunt` for each hitter after the first. */
  | { kind: "packHuntEach"; percent: number }
  /** More direct damage of the bearer's summons and of the next ally to hit an enemy the bearer's last action hit. */
  | { kind: "packCall"; percent: number }
  /** A share of what a single-target action did reaches the most wounded other target on that side, helpful statuses included. */
  | { kind: "spread"; percent: number; durationTurns: number }
  /** `spread` reaches every other target. */
  | { kind: "spreadToAll" }
  /** `spread` takes harmful statuses along too. */
  | { kind: "spreadHarmful"; durationTurns: number }
  /** The first enemy action of a round that hits a hero is answered: the attacker takes this share of the bearer's higher offense. */
  | { kind: "answer"; percent: number }
  /** Added to the answer when the bearer's order this round names that enemy. */
  | { kind: "answerAimed"; percent: number }
  /** Put on whoever is answered. */
  | { kind: "answerStatus"; statusEffectId: Id; durationTurns: number }
  /** A damaging action puts on each enemy it hits the first of these it does not carry, at `percent` strength. */
  | { kind: "afflict"; statusEffectIds: Id[]; durationTurns: number; percent: number }
  /** More direct damage of the bearer for each harmful status on the target. */
  | { kind: "afflictedDamage"; percent: number }
  /** From `count` harmful statuses up, the enemy takes more direct damage from everyone. */
  | { kind: "afflictedExposure"; count: number; percent: number }
  /** More direct damage the less HP the target has, up to `percent` at none. */
  | { kind: "targetMissingHp"; percent: number }
  /** A share of base max MP each time an enemy falls, or an Elite or Boss loses a quarter of its HP. */
  | { kind: "brokenEnemyMp"; percent: number }
  /** Put on every living hero at those moments. */
  | { kind: "brokenEnemyStatus"; statusEffectId: Id; durationTurns: number };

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

export type DrillStep = "strike" | "guard" | "mend";

export type AbilityEffect = LegacyEquipmentEffect | AbilityOnlyEffect;

export type AbilityEffectOverride = Partial<Record<"amount" | "minPercent" | "percent" | "chance" | "offenseMultiplierPercent" | "turns" | "every" | "durationTurns" | "limit", number>>;

/** What one level changes; keys of `effects` are indexes into the ability's `effects`. */
export interface AbilityLevelEntry {
  effects?: Record<string, AbilityEffectOverride>;
  /** Joined to the ability's effects from this level on; later entries reach them by index like any other. */
  adds?: AbilityEffect[];
}

export interface AbilityDefinition {
  id: Id;
  name: string;
  description: string;
  rarity: ArtifactRarity;
  /** The guards that drop it; a common names none and drops from every guard. */
  archetypeIds?: Id[];
  effects: AbilityEffect[];
  /** Entry n - 1 is level n, applied over the entries before it. */
  levels: AbilityLevelEntry[];
}

export interface HeldAbility {
  level: number;
  spares: number;
}

export interface AbilityMemory {
  held: Record<Id, HeldAbility>;
  stardust: number;
  /** Dropped while Memory was full; the player still has to choose what goes. */
  waitingId: Id | null;
  /** The last guard that paid, so a restored run save cannot be paid twice. */
  lastPaid: { runId: Id; depth: number } | null;
  /** The elite-pair rooms of one run that have paid their chest, for the same reason. */
  paidChests: { runId: Id; rooms: string[] } | null;
  startersChosen: boolean;
}
