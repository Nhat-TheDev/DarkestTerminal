import type { ArtifactDefinition, ArtifactOperation, ArtifactRule, ArtifactStatPackage } from "../types";
import { getStatusEffect } from "./statusEffects";

export const ARTIFACT_SCALED_STATS = ["attack", "defense", "maxHp", "maxMp", "magicPower"] as const;
const STAT_NAMES = new Set<string>([...ARTIFACT_SCALED_STATS, "speed", "accuracy", "aggro"]);

function validateStatPackage(stats: ArtifactStatPackage, id: string): void {
  for (const [stat, scale] of Object.entries(stats)) {
    const valid = STAT_NAMES.has(stat) && (stat === "speed" || stat === "accuracy" || stat === "aggro"
      ? Number.isInteger(scale)
      : scale && typeof scale === "object" && Number.isInteger(scale.flat) && scale.flat >= 0
        && Number.isFinite(scale.percent) && scale.percent >= 0 && (scale.penalty === undefined || scale.penalty === true));
    if (!valid) throw new Error(`Artifact ${id}: invalid ${stat} stat package`);
  }
}

function validateRule(rule: ArtifactRule, id: string): void {
  const label = `Artifact ${id}, rule ${rule.key}`;
  const eventShape = {
    recoveryModifier: { condition: undefined, operations: ["amplifyItemRecovery", "amplifyAfflictedHeal"] },
    skillPayment: { condition: undefined, operations: ["discountSkillMp", "surchargeSkillMp", "payHpForDamage"] },
    outgoingAttack: { condition: undefined, operations: ["fasterWearerBonus", "retaliatoryDamageBonus", "targetOffense", "actionOffense", "statusFinisher", "bonusAgainstMarkedTarget", "bonusAgainstStatus", "destroyingSkillProc"] },
    summonEnded: { condition: undefined, operations: ["strikeOnSummonEnd", "healOnSummonKilledByEnemy"] },
    enemyDied: { condition: undefined, operations: ["deathPower", "markRandomEnemy"] },
    combatVictory: { condition: undefined, operations: ["bonusVictoryCoins"] },
    roomCompleted: { condition: undefined, operations: ["rationAtRoomCompletion", "storeOverhealing"] },
    roundEnded: { condition: "fearAbove", operations: ["reduceFear"] },
    roomStarted: { condition: undefined, operations: ["markRandomEnemy", "healMissingHpAtRoomStart", "roomStartFearShield"] },
    ownerTurnStarted: { condition: undefined, operations: ["reduceFearAtFaith", "purgeAndHealAtTurnStart", "openingLightning", "armWard", "selfAfflictAndSpread", "conductSummons", "healWhileShielded", "poisonGatedBurst", "applyRandomStatusAtTurnStart", "repairPartialShield", "mitigateFirstHits", "markRandomEnemy", "statsAtSatiety", "freezeFearGain"] },
    hostileFearPending: { condition: undefined, operations: ["transferFearThreshold"] },
    fearGained: { condition: undefined, operations: ["fearGainRelief", "freezeFearGain"] },
    harmfulStatusLanding: { condition: undefined, operations: ["cancelHarmfulStatus"] },
    skillRelievedFear: { condition: undefined, operations: ["shareFearRelief", "inspireQueuedAttacker"] },
    fearLossRolled: { condition: undefined, operations: ["preventFearLoss"] },
    fearActionLost: { condition: undefined, operations: ["shieldAfterFearLoss"] },
    ownerTurnEnded: { condition: "hpPercentAtMost", operations: ["healBaseHpPercent", "freezeFearGain"] },
    paidSkillExecuted: { condition: undefined, operations: ["refundPaidMpPercent", "refundMpOnKill", "refundMpOnStatus", "transferPaidMp", "restoreMpOnAllyBuff", "shortenOtherCooldownsAndRefund", "fearGainOnAllyBuff"] },
    ownSkillExecuted: { condition: undefined, operations: ["holyBurnPaidSkill", "skillSealOnHit", "restoreMpOnSingleAllySkill", "fearGainOnAllyBuff"] },
    directActionResolved: { condition: undefined, operations: ["healFromDirectDamage", "healAndShieldOnKill", "refundMpOnKill", "strikeAfterBasicKill", "strikeDamagedMagicTarget", "applyStatusAfterDirectHit", "ultimateBlast", "boostAfterHit", "statusAfterEnemyTurn", "extendStackedStatus", "tradeStatusTickForHeal", "dispelListedBuff", "coordinateHit", "speedKillMomentum", "magicalResonance", "skillSealOnHit", "storeOverhealing"] },
    basicAttackHit: { condition: undefined, operations: ["restoreBaseMpPercent"] },
    paidDebuffResolved: { condition: undefined, operations: ["shortenDebuffCooldown", "burnAfterDebuff", "refreshDebuffCooldown"] },
    skillKilled: { condition: undefined, operations: ["shortenKillingCooldown", "reducePartyFearOnKill", "skillOutputAfterKill"] },
    skillHealed: { condition: undefined, operations: ["spreadSkillHeal", "shieldHealedAlly", "healFromSkillRecovery", "reduceFearOfHealedAlly", "healAndShieldVulnerable", "storeOverhealing", "fearGainOnAllyBuff", "healCooldownOutputBuff"] },
    statusesCleansed: { condition: undefined, operations: ["refundMpForRemovedTurns", "shortenCleansedCooldown", "shieldPartyAfterCleanse", "cleanseSelfAndShield", "shieldBearerMaxHp"] },
    hostileActionStarted: { condition: "hpPercentAtMost", operations: ["shieldBeforeHostileAction", "mitigateInterception", "mitigateFasterAttacker", "shieldAndMitigateAtLowHp", "mitigateAtLowHp", "mitigateFirstHits", "mitigateWhileShielded"] },
    interceptionProposed: { condition: undefined, operations: ["guardInjuredAlly"] },
    evadableHit: { condition: undefined, operations: ["evadeAndReadyStrike", "markAttackerAfterDodge"] },
    hostileHit: { condition: undefined, operations: ["blockSingleTargetHit", "mitigateHeavyHit"] },
    hostileDamage: { condition: "hpPercentAtMost", operations: ["shieldWearerAfterDamage", "recycleBrokenShield", "shieldInjuredSummon", "healInterceptedAlly", "rallyAfterInterception", "healWearerAfterDamage", "shieldHighestAggro", "shieldInjuredAlly", "restoreMpAfterCalmHit", "convertManaToShield", "retaliate", "heatRetaliation", "boostAfterHit", "armDamageAfterHostileHit", "armBasicAfterHostileHit", "markAttackerAfterInterception", "shieldAfterEnemyHit", "growShieldOnBreak", "shieldOnHpCrossing", "statsAtSatiety", "splitDamageWithLinkedAlly", "repairPartialShield"] },
  } as const;
  if (!Object.hasOwn(eventShape, rule.event)) throw new Error(`${label}: unknown event`);
  const shape = eventShape[rule.event];
  const { limit } = rule;
  if (limit?.kind !== "continuous" && !(limit?.kind === "room" && [1, 2, 3].includes(limit.uses) && (limit.oncePerRound === undefined || typeof limit.oncePerRound === "boolean"))
    && !(limit?.kind === "ownerTurn" && [1, 2, 3, 4].includes(limit.turns))) throw new Error(`${label}: invalid activation limit`);
  if (!Array.isArray(rule.conditions) || rule.conditions.some((condition) => {
    if (condition.kind === "ownerTurnAtLeast" || condition.kind === "ownerTurnAtMost") return !Number.isInteger(condition.turns) || condition.turns < 1 || condition.turns > 100;
    if (condition.kind === "roundAtMost") return !Number.isInteger(condition.rounds) || condition.rounds < 1 || condition.rounds > 100;
    if (condition.kind === "fearAbove" || condition.kind === "fearAtMost" || condition.kind === "hpPercentAtMost" || condition.kind === "hpPercentBeforeHitAtMost") {
      return !Number.isFinite(condition.threshold) || condition.threshold < 0 || condition.threshold > 100
        || condition.kind === "hpPercentAtMost" && shape.condition !== "hpPercentAtMost"
        || condition.kind === "hpPercentBeforeHitAtMost" && rule.event !== "hostileDamage"
        || condition.kind === "fearAbove" && shape.condition !== "fearAbove";
    }
    return true;
  })) throw new Error(`${label}: invalid condition`);
  if (!Array.isArray(rule.operations) || rule.operations.length !== 1) throw new Error(`${label}: expected one operation`);
  const [operation] = rule.operations;
  if (!operation || !shape.operations.some((kind) => kind === operation.kind)) throw new Error(`${label}: invalid operation`);
  if ((operation.kind === "shieldWearerAfterDamage" || operation.kind === "healWearerAfterDamage" || operation.kind === "shieldAndMitigateAtLowHp") && rule.conditions.length === 0) throw new Error(`${label}: missing HP condition`);
  if ("turns" in operation && !Number.isInteger(operation.turns)) throw new Error(`${label}: turns must be an integer`);
  if (operation.kind === "applyStatusAfterDirectHit" || operation.kind === "burnAfterDebuff") {
    if (operation.kind === "applyStatusAfterDirectHit" && operation.basicOnly !== undefined && operation.basicOnly !== true) throw new Error(`${label}: invalid hit status`);
    const bonus = operation.dotDamageBonusPercent;
    if (bonus !== undefined && (!Number.isFinite(bonus) || bonus <= 0 || bonus > 100
      || !getStatusEffect(operation.statusEffectId).perTurnEffects.some((effect) => effect.kind === "damage"))) {
      throw new Error(`${label}: invalid periodic damage bonus`);
    }
    if (operation.kind === "applyStatusAfterDirectHit" && (operation.chance !== undefined
      && (!Number.isFinite(operation.chance) || operation.chance <= 0 || operation.chance > 100)
      || operation.chanceByExistingStacks !== undefined && (!Array.isArray(operation.chanceByExistingStacks)
        || !operation.chanceByExistingStacks.length || operation.chanceByExistingStacks.some((chance) => !Number.isFinite(chance) || chance < 0 || chance > 100))
      || operation.ignoreStatusResistance !== undefined && operation.ignoreStatusResistance !== true)) {
      throw new Error(`${label}: invalid hit status application`);
    }
  }
  if (operation.kind === "statusFinisher" && operation.stacksToConsume !== undefined
    && (!Number.isInteger(operation.stacksToConsume) || operation.stacksToConsume <= 0)) throw new Error(`${label}: invalid finisher stack count`);
  if (operation.kind === "shieldHighestAggro" && (operation.durationTurns !== undefined
    && (!Number.isInteger(operation.durationTurns) || operation.durationTurns <= 0)
    || operation.currentHpPercent !== undefined && operation.currentHpPercent !== true)) throw new Error(`${label}: invalid shield settings`);
  if (operation.kind === "convertManaToShield" && !Number.isInteger(operation.shieldPerMp)) throw new Error(`${label}: invalid shield per MP`);
  if (operation.kind === "surchargeSkillMp" && (!Number.isFinite(operation.percent) || operation.percent < 0 || operation.percent > 100)) throw new Error(`${label}: invalid MP surcharge`);
  if (operation.kind === "targetOffense") {
    if (!["fullHp", "hpAbove", "hpAtMost", "harmfulFamilies", "defenseDebuff", "poison"].includes(operation.gate)
      || (operation.paid !== undefined && !["magic", "physical"].includes(operation.paid))
      || (["hpAbove", "hpAtMost", "harmfulFamilies"].includes(operation.gate) && !Number.isFinite(operation.threshold))
      || (operation.defenseBypass !== undefined && operation.defenseBypass !== true)
      || (operation.cooldownReduction !== undefined && (!Number.isInteger(operation.cooldownReduction) || operation.cooldownReduction <= 0))) {
      throw new Error(`${label}: invalid target modifier`);
    }
  }
  if (operation.kind === "actionOffense"
    && (!["cleanPaidMagic", "wounded", "basic", "lowFaith"].includes(operation.gate)
      || (["wounded", "lowFaith"].includes(operation.gate) && !Number.isFinite(operation.threshold)))) {
    throw new Error(`${label}: invalid action modifier`);
  }
  switch (operation.kind) {
    case "applyStatusAfterDirectHit":
    case "burnAfterDebuff":
    case "magicalResonance":
    case "refundMpOnStatus":
    case "extendStackedStatus":
    case "tradeStatusTickForHeal":
    case "statusFinisher":
    case "boostAfterHit":
      if (!operation.statusEffectId) throw new Error(`${label}: missing status reference`);
      getStatusEffect(operation.statusEffectId);
      break;
    case "statusAfterEnemyTurn":
      if (!operation.statusEffectId) throw new Error(`${label}: missing status reference`);
      getStatusEffect(operation.statusEffectId);
      if (operation.secondStatusEffectId) getStatusEffect(operation.secondStatusEffectId);
      break;
    case "markRandomEnemy":
    case "bonusAgainstMarkedTarget":
    case "bonusAgainstStatus":
    case "markAttackerAfterInterception":
    case "markAttackerAfterDodge":
      getStatusEffect(operation.statusEffectId);
      break;
    case "holyBurnPaidSkill":
    case "skillSealOnHit":
      if (!operation.statusEffectId) throw new Error(`${label}: missing status reference`);
      getStatusEffect(operation.statusEffectId);
      break;
    case "poisonGatedBurst":
      getStatusEffect(operation.selfPoisonStatusEffectId);
      for (const id of operation.poisonRankStatusEffectIds) getStatusEffect(id);
      break;
    case "openingLightning":
      if (operation.stunStatusEffectId) getStatusEffect(operation.stunStatusEffectId);
      if (operation.stunChance !== undefined && (operation.stunChance <= 0 || operation.stunChance > 100)) throw new Error(`${label}: invalid stun chance`);
      break;
    case "deathPower":
      if (operation.statusEffectId !== undefined) getStatusEffect(operation.statusEffectId);
      break;
  }
  if (operation.kind === "statusAfterEnemyTurn") {
    if (operation.percent !== undefined && (!getStatusEffect(operation.statusEffectId).artifactDirectExposurePercent
      || !Number.isFinite(operation.percent) || operation.percent <= 0 || operation.percent > 100)) {
      throw new Error(`${label}: invalid direct exposure`);
    }
    return;
  }
  if (operation.kind === "selfAfflictAndSpread") {
    if (!Array.isArray(operation.pool) || !operation.pool.length || new Set(operation.pool.map((entry) => entry.id)).size !== operation.pool.length
      || operation.pool.some((entry) => !Number.isFinite(entry.weight) || entry.weight <= 0 || !getStatusEffect(entry.id).perTurnEffects.some((effect) => effect.kind === "damage"))) {
      throw new Error(`${label}: invalid status pool`);
    }
  }
  if (operation.kind === "deathPower") {
    if (operation.anyDotExceptHex) {
      if (operation.required !== undefined || operation.mode !== undefined) throw new Error(`${label}: incompatible DoT death filter`);
    } else {
      if (!operation.mode || !["any", "all"].includes(operation.mode) || !Array.isArray(operation.required) || !operation.required.length) throw new Error(`${label}: missing death status`);
      for (const id of operation.required) getStatusEffect(id);
    }
  }
  if (operation.kind === "cancelHarmfulStatus") return;
  if (operation.kind === "dispelListedBuff") {
    if (!operation.statuses.length) throw new Error(`${label}: missing dispel allowlist`);
    for (const status of operation.statuses) getStatusEffect(status);
    return;
  }
  if (operation.kind === "speedKillMomentum") {
    getStatusEffect(operation.attackStatus);
    getStatusEffect(operation.speedStatus);
  }
  if (operation.kind === "strikeOnSummonEnd" && (!Number.isFinite(operation.percent) || operation.percent <= 0 || operation.percent > 125)) {
    throw new Error(`${label}: invalid summon departure damage multiplier`);
  }
  const values = operation.kind === "conductSummons" ? [operation.percent, operation.perSummon]
    : operation.kind === "strikeOnSummonEnd" ? [operation.shieldPercent]
    : operation.kind === "magicalResonance" || operation.kind === "evadeAndReadyStrike" ? [operation.percent, operation.turns]
    : operation.kind === "coordinateHit" ? [operation.percent, operation.allyHealPercent]
    : operation.kind === "fearGainRelief" ? [operation.amount, operation.threshold, ...("shieldPercent" in operation ? [operation.shieldPercent] : [])]
    : operation.kind === "inspireQueuedAttacker" ? [operation.percent, operation.turns]
    : operation.kind === "selfAfflictAndSpread" ? [operation.percent, operation.turns]
    : operation.kind === "burnAfterDebuff" ? [operation.faithThreshold, operation.turns]
    : operation.kind === "deathPower" ? (operation.followUpDamage === undefined ? [operation.percent] : [operation.followUpDamage])
    : operation.kind === "armDamageAfterHostileHit" ? [operation.percent, operation.turns]
    : operation.kind === "extendStackedStatus" ? [operation.maxTurns, operation.ordinaryCap]
    : operation.kind === "retaliate" ? [operation.percent]
    : operation.kind === "heatRetaliation" ? [operation.percent, operation.threshold, ...(operation.statusChance === undefined ? [] : [operation.statusChance])]
    : operation.kind === "openingLightning" ? [operation.percent, ...(operation.stunChance === undefined ? [] : [operation.stunChance])]
    : operation.kind === "armBasicAfterHostileHit" ? [operation.flatDamage, operation.attackPercent, operation.turns]
    : operation.kind === "shieldAfterEnemyHit" ? [operation.damagePercent, ...(operation.capacityPercent === undefined ? [] : [operation.capacityPercent])]
    : operation.kind === "growShieldOnBreak" ? [operation.basePercent, operation.growthPercent, operation.capacityPercent]
    : operation.kind === "bonusAgainstMarkedTarget" || operation.kind === "bonusAgainstStatus" ? [operation.percent]
    : operation.kind === "markAttackerAfterInterception" || operation.kind === "markAttackerAfterDodge" ? [operation.percent, operation.turns]
    : operation.kind === "skillSealOnHit" ? [operation.chance, operation.turns, operation.teamMpPercent, operation.wearerMpPercent]
    : operation.kind === "holyBurnPaidSkill" ? [operation.turns, operation.faithCost, operation.singleTargetChance, operation.multiTargetChance, operation.refundFaith, operation.wearerDamageBonusPercent]
    : operation.kind === "poisonGatedBurst" ? [operation.turns, operation.damagePercent]
    : operation.kind === "mitigateFirstHits" ? [operation.percent, operation.hits, operation.durationTurns]
    : operation.kind === "statsAtSatiety" ? [operation.threshold, operation.attackPercent, operation.magicPowerPercent, operation.defensePenaltyPercent]
    : operation.kind === "shieldOnHpCrossing" ? [operation.hpThreshold, operation.shieldPercent, operation.durationTurns]
    : operation.kind === "mitigateWhileShielded" ? [operation.percent]
    : operation.kind === "fearGainOnAllyBuff" ? [operation.percent, operation.turns, ...(operation.maxPercent === undefined ? [] : [operation.maxPercent])]
    : operation.kind === "roomStartFearShield" ? [operation.amount, operation.turns]
    : operation.kind === "shieldBearerMaxHp" ? [operation.percent, operation.durationTurns]
    : operation.kind === "healCooldownOutputBuff" ? [operation.cooldownTurns, operation.outputPercent, operation.expiresAfterRounds]
    : operation.kind === "destroyingSkillProc" ? [operation.chance, operation.totalDamageBonusPercent]
    : operation.kind === "splitDamageWithLinkedAlly" ? [operation.percent]
    : operation.kind === "skillOutputAfterKill" ? [operation.percent, operation.maxPercent, operation.turns]
    : operation.kind === "storeOverhealing" || operation.kind === "healMissingHpAtRoomStart" ? [operation.percent]
    : operation.kind === "healWhileShielded" ? [operation.percent]
    : operation.kind === "refreshDebuffCooldown" || operation.kind === "repairPartialShield" ? []
    : operation.kind === "healAndShieldVulnerable" ? [operation.percent, operation.hpThreshold, operation.shieldPercent]
    : operation.kind === "discountSkillMp" ? [operation.percent, operation.threshold]
    : operation.kind === "surchargeSkillMp" ? [operation.damageBonus]
    : "damageBonus" in operation ? [operation.percent, operation.damageBonus]
    : operation.kind === "targetOffense" || operation.kind === "actionOffense"
    ? [operation.percent, ...("threshold" in operation ? [operation.threshold] : []),
      ...("paidPenalty" in operation ? [operation.paidPenalty] : []), ...("healingPercent" in operation ? [operation.healingPercent] : [])]
    : operation.kind === "fasterWearerBonus" ? [operation.percent, operation.gapPercent, operation.slowerPenalty]
    : operation.kind === "retaliatoryDamageBonus" ? [operation.percent, operation.fasterBonus, operation.priorAttackerBonus]
    : operation.kind === "shortenOtherCooldownsAndRefund" ? [operation.turns, operation.percent]
    : operation.kind === "convertManaToShield" ? [operation.hpThreshold, operation.currentMpPercent, operation.maxMpPercent, operation.shieldPerMp]
    : operation.kind === "shieldAndMitigateAtLowHp" ? [operation.percent, operation.shieldPercent]
    : operation.kind === "reduceFearAtFaith" ? [operation.amount, operation.faithThreshold]
    : operation.kind === "shieldAfterFearLoss" ? [operation.amount, operation.percent]
    : operation.kind === "guardInjuredAlly" ? [operation.hpThreshold, operation.basePercent, operation.lossPercent, operation.fear]
    : operation.kind === "rationAtRoomCompletion" ? [operation.satietyThreshold, operation.healPercent, operation.drainReductionPercent]
    : "amount" in operation ? [operation.amount]
    : "turns" in operation ? (operation.turns === undefined ? [] : [operation.turns])
      : operation.kind === "refundMpForRemovedTurns" ? [operation.percentPerTurn, operation.maxPercent, operation.permanentTurns]
        : "hpThreshold" in operation ? [operation.percent, operation.hpThreshold]
          : "maxPercent" in operation ? [operation.percent, operation.maxPercent] : "percent" in operation ? [operation.percent] : [];
  const maxValue = operation.kind === "shieldAfterEnemyHit" ? 500
    : operation.kind === "retaliate" || operation.kind === "targetOffense" || operation.kind === "bonusAgainstMarkedTarget" || operation.kind === "fasterWearerBonus" ? 300
      : operation.kind === "evadeAndReadyStrike" || operation.kind === "markAttackerAfterDodge" ? 200 : 100;
  if (values.some((value) => typeof value !== "number" || !Number.isFinite(value) || value <= 0 || value > maxValue)) throw new Error(`${label}: invalid operation`);
}

export function validateArtifactCatalog(definitions: readonly ArtifactDefinition[]): void {
  const ids = new Set<string>();
  for (const definition of definitions) {
    const { id, effects, statPackage, rules, upgradeProfile } = definition;
    if (!id || ids.has(id)) throw new Error(`Artifact ${id}: missing or duplicate id`);
    ids.add(id);
    if (statPackage) validateStatPackage(statPackage, id);
    for (const percent of [definition.dotDamageReductionPercent, definition.skillHealingPenaltyPercent, definition.skillCostIncreasePercent]) {
      if (percent !== undefined && (!Number.isFinite(percent) || percent <= 0 || percent > 100)) throw new Error(`Artifact ${id}: invalid continuous percentage`);
    }
    if (definition.statusStackBonus) {
      const { extra, statusEffectId } = definition.statusStackBonus;
      if (extra !== 1 || !getStatusEffect(statusEffectId).trackStackSources) throw new Error(`Artifact ${id}: invalid stack bonus`);
    }
    if (effects.length === 0 && !rules?.length && (!statPackage || Object.keys(statPackage).length === 0)) {
      throw new Error(`Artifact ${id}: missing mechanics`);
    }
    const abilityOnly = effects.find((effect) => effect.kind === "holdStatus" || effect.kind === "shareDebuffResist");
    if (abilityOnly) throw new Error(`Artifact ${id}: ${abilityOnly.kind} works on an Ability only`);
    const keys = new Set<string>();
    for (const rule of rules ?? []) {
      if (!rule.key || keys.has(rule.key)) throw new Error(`Artifact ${id}: missing or duplicate rule key ${rule.key}`);
      keys.add(rule.key);
      validateRule(rule, id);
    }
    if (definition.forgeExclusion !== undefined && !["cursed", "narrative", "specialist", "design"].includes(definition.forgeExclusion)) {
      throw new Error(`Artifact ${id}: invalid Forge exclusion`);
    }
    if (!upgradeProfile) continue;
    if (definition.isCursed || definition.escapesLeaveAmbush || definition.forgeExclusion) throw new Error(`Artifact ${id}: ineligible for an upgrade profile`);
    const statOverrides = upgradeProfile.statPackage ?? {};
    const ruleOverrides = upgradeProfile.rules ?? {};
    if (!Object.keys(statOverrides).length && !Object.keys(ruleOverrides).length && !Object.keys(upgradeProfile.limits ?? {}).length
      && !Object.keys(upgradeProfile.conditions ?? {}).length) throw new Error(`Artifact ${id}: empty upgrade profile`);
    validateStatPackage(statOverrides, id);
    for (const [stat, scale] of Object.entries(statOverrides)) {
      const original = statPackage?.[stat as keyof ArtifactStatPackage];
      if (original === undefined || (typeof original === "number"
        ? typeof scale !== "number" || Math.sign(scale) !== Math.sign(original)
        : typeof scale !== "object" || scale.penalty !== original.penalty)) throw new Error(`Artifact ${id}: invalid upgrade stat ${stat}`);
    }
    for (const [key, limit] of Object.entries(upgradeProfile.limits ?? {})) {
      const rule = rules?.find((candidate) => candidate.key === key);
      if (!rule || limit.kind !== rule.limit.kind) throw new Error(`Artifact ${id}: incompatible upgrade limit ${key}`);
      validateRule({ ...rule, limit }, id);
    }
    for (const [key, conditions] of Object.entries(upgradeProfile.conditions ?? {})) {
      const rule = rules?.find((candidate) => candidate.key === key);
      if (!rule) throw new Error(`Artifact ${id}: upgrade names unknown condition rule ${key}`);
      validateRule({ ...rule, conditions }, id);
    }
    for (const [key, override] of Object.entries(ruleOverrides)) {
      const rule = rules?.find((candidate) => candidate.key === key);
      if (!rule) throw new Error(`Artifact ${id}: upgrade names unknown rule ${key}`);
      const operation = rule.operations[0]!;
      const allowed = new Set(Object.keys(operation));
      allowed.delete("kind");
      allowed.delete("gate");
      const optionalByKind: Partial<Record<ArtifactOperation["kind"], string[]>> = {
        applyStatusAfterDirectHit: ["dotDamageBonusPercent", "chance", "chanceByExistingStacks", "ignoreStatusResistance", "secondStatusEffectId", "secondStatusPercent", "secondStatusTurns"],
        statusAfterEnemyTurn: ["percent", "secondStatusEffectId", "secondStatusPercent", "secondStatusTurns"],
        statusFinisher: ["stacksToConsume"],
        bonusAgainstStatus: [],
        healFromDirectDamage: ["maxPercent"],
        healAndShieldOnKill: ["maxPercent"],
        healFromSkillRecovery: ["maxPercent"],
        refundMpOnStatus: ["maxPercent"],
        refundMpOnKill: ["maxPercent"],
        retaliate: ["statusEffectId", "statusTurns"],
        targetOffense: ["threshold", "damageType", "statusEffectId"],
        actionOffense: ["threshold", "paidPenalty", "healingPercent"],
        coordinateHit: ["allyHealPercent"],
        shieldAfterFearLoss: ["amount"],
        conductSummons: ["perSummon"],
        deathPower: ["followUpDamage"],
      };
      for (const field of optionalByKind[operation.kind] ?? []) allowed.add(field);
      if (!override || Object.keys(override).length === 0 || Object.entries(override).some(([field, value]) =>
        !allowed.has(field) || !(typeof value === "number" || field === "statusEffectId" && typeof value === "string"))) {
        throw new Error(`Artifact ${id}: incompatible upgrade parameter for ${key}`);
      }
      validateRule({ ...rule, operations: [{ ...operation, ...override }] }, id);
    }
  }
}
