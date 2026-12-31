import type { ArtifactDefinition, ArtifactInstance, ArtifactRarity, ArtifactEffect, ArtifactRestrictedSource, ArtifactRule, Character, Id } from "../types";
import artifactsJson from "../../data/artifacts.json";
import type { Rng } from "../engine/rng";
import { t } from "./strings";
import { signed } from "./items";
import { BALANCE } from "./balanceConfig";
import { abilityEffectSummary, autoDamageSummary, poisonOnHitSummary } from "./abilities";
import { getStatusEffect, statusDisplayName } from "./statusEffects";
import { ARTIFACT_SCALED_STATS, validateArtifactCatalog } from "./artifactRules";

export const ARTIFACTS = artifactsJson as unknown as ArtifactDefinition[];
validateArtifactCatalog(ARTIFACTS);

export function getArtifact(id: Id): ArtifactDefinition {
  const found = ARTIFACTS.find((a) => a.id === id);
  if (!found) throw new Error(`Unknown artifact: ${id}`);
  return found;
}

export function getArtifactAtGrade(id: Id, grade: 0 | 1): ArtifactDefinition {
  const base = getArtifact(id);
  if (grade === 0) return base;
  const profile = base.upgradeProfile;
  if (!profile) throw new Error(`Artifact ${id}: no approved upgrade profile`);
  return {
    ...base,
    statPackage: profile.statPackage ? { ...base.statPackage, ...profile.statPackage } : base.statPackage,
    rules: base.rules?.map((rule) => {
      const override = profile.rules?.[rule.key];
      const limit = profile.limits?.[rule.key];
      const conditions = profile.conditions?.[rule.key];
      return { ...rule, ...(conditions ? { conditions } : {}), limit: { ...(limit ?? rule.limit) },
        operations: override ? rule.operations.map((operation) => ({ ...operation, ...override })) : rule.operations };
    }),
  };
}

export function artifactInstanceName(instance: ArtifactInstance): string {
  const { name } = getArtifact(instance.artifactId);
  return instance.grade === 1 ? t("ui.forgeTemperedName", { name }) : name;
}

const STAT_LABEL: Record<string, string> = {
  attack: t("resolver.statLabelAttack"),
  defense: t("resolver.statLabelDefense"),
  maxHp: t("artifact.statLabelMaxHp"),
  maxMp: t("artifact.statLabelMaxMp"),
  magicPower: t("ability.statLabelMagicPower"),
  speed: t("resolver.statLabelSpeed"),
  accuracy: t("resolver.statLabelAccuracy"),
  aggro: t("resolver.statLabelAggro"),
};

function artifactEffectSummary(effect: ArtifactEffect): string {
  switch (effect.kind) {
    case "statBoost":
      return t("effect.signedStat", { amount: signed(effect.amount), stat: STAT_LABEL[effect.stat] ?? effect.stat });
    case "reflectDamage":
      return t("artifact.effectReflectDamage", { percent: effect.percent });
    case "poisonOnHit":
      return poisonOnHitSummary(effect);
    case "lifesteal":
      return t("artifact.effectLifesteal", { percent: effect.percent });
    case "dodgeChance":
      return t("artifact.effectDodgeChance", { chance: effect.chance });
    case "healOnKill":
      return t("artifact.effectHealOnKill", { amount: effect.amount });
    case "autoDamage":
      return autoDamageSummary(effect);
    case "expBoost":
      return t("artifact.effectExpBoost", { percent: effect.percent });
    case "fearResist":
      return t("artifact.effectFearResist", { percent: effect.percent });
    case "cooldownReduction":
      return t("artifact.effectCooldownReduction", { turns: effect.turns });
    case "debuffResist":
      return t("ability.effectDebuffResist", { percent: effect.percent });
    case "curseAggroBoost":
      return t("artifact.effectCurseAggroBoost", { amount: effect.amount });
    case "alwaysHit":
    case "statusLifesteal":
    case "summonLifesteal":
    case "overhealShield":
    case "partyFearResist":
    case "easeFear":
    case "helpedOutput":
    case "directDamage":
    case "countedStrike":
    case "output":
    case "statusTurns":
    case "watchedExposure":
    case "basicAttackMp":
    case "skillDiscount":
    case "statusOnHitTaken":
    case "turnStartHeal":
    case "healingBonus":
    case "missingHp":
    case "counter":
    case "counterOutput":
    case "seenSkillMitigation":
    case "shareCounterOutput":
    case "counterImmunity":
    case "counterBlast":
    case "counterBlastToAll":
    case "blastStatus":
    case "counterHeal":
    case "counterDamage":
    case "counterShieldAllies":
    case "counterMitigation":
    case "answer":
    case "answerAimed":
    case "answerStatus":
    case "counterMp":
    case "counterMpShare":
    case "fullCounterOutput":
    case "counterDodge":
    case "actFirst":
    case "sureCrit":
    case "extraStrike":
    case "repeatAction":
    case "repeatKeepsReady":
    case "afterimage":
    case "afterimageRepeat":
    case "afterimageForAllies":
    case "stoneShell":
    case "shellShards":
    case "shellRelease":
    case "counterStrikes":
    case "strikeStatus":
    case "statusOnStrike":
    case "tearStatus":
    case "holdStatus":
    case "shareDebuffResist":
    case "roundHeal":
    case "roundHealShare":
    case "packHunt":
    case "packHuntEach":
    case "packCall":
    case "spread":
    case "spreadToAll":
    case "spreadHarmful":
    case "afflict":
    case "afflictedDamage":
    case "afflictedExposure":
    case "targetMissingHp":
    case "brokenEnemyMp":
    case "brokenEnemyStatus":
    case "orderToAll":
    case "orderEasesFear":
    case "order":
    case "ignoreFearPenalty":
    case "counterFills":
    case "freeNextAlly":
    case "fullCounterFree":
    case "blastBurst":
    case "blastAllyStatus":
    case "blastCleanse":
    case "counterSave":
    case "blastHealShare":
    case "blastHeal":
    case "blastKeeps":
    case "blastShield":
    case "reflectForAllies":
    case "counterReflect":
      return abilityEffectSummary(effect);
    default:
      return t("effect.default");
  }
}

function artifactRuleSummary(rule: ArtifactRule): string {
  const operation = rule.operations[0]!;
  const hpThresholds = rule.conditions.filter((condition) => condition.kind === "hpPercentAtMost" || condition.kind === "hpPercentBeforeHitAtMost")
    .map((condition) => condition.threshold);
  const fearThresholds = rule.conditions.filter((condition) => condition.kind === "fearAbove").map((condition) => condition.threshold);
  let effect: string;
  if (operation.kind === "reduceFear") {
    effect = fearThresholds.length
      ? t("artifact.roundEndFearAbove", { threshold: Math.max(...fearThresholds), amount: operation.amount })
      : t("artifact.roundEndFear", { amount: operation.amount });
  } else if (operation.kind === "healBaseHpPercent") {
    effect = hpThresholds.length
      ? t("artifact.turnEndHealBelow", { threshold: Math.min(...hpThresholds), percent: operation.percent })
      : t("artifact.turnEndHeal", { percent: operation.percent });
  } else if (operation.kind === "refundPaidMpPercent") {
    effect = t("artifact.paidSkillRefund", { percent: operation.percent });
  } else if (operation.kind === "restoreBaseMpPercent") {
    effect = t("artifact.basicAttackMpRestore", { percent: operation.percent });
  } else if (operation.kind === "refundMpForRemovedTurns") {
    effect = t("artifact.cleanseManaRecovery", { percent: operation.percentPerTurn, cap: operation.maxPercent });
  } else if (operation.kind === "shortenCleansedCooldown") {
    effect = t("artifact.cleanseCooldownRecovery", { turns: operation.turns });
  } else if (operation.kind === "spreadSkillHeal" || operation.kind === "shieldHealedAlly" || operation.kind === "shieldHighestAggro") {
    const keys = { spreadSkillHeal: "artifact.spreadSkillHeal", shieldHealedAlly: "artifact.shieldHealedAlly", shieldHighestAggro: "artifact.shieldHighestAggro" } as const;
    effect = t(keys[operation.kind], { percent: operation.percent });
    if (operation.kind === "shieldHighestAggro" && operation.durationTurns) effect += `. ${t("artifact.shieldDuration", { turns: operation.durationTurns })}`;
  } else if (operation.kind === "shortenKillingCooldown") {
    effect = t("artifact.shortenKillingCooldown", { turns: operation.turns });
  } else if (operation.kind === "reduceFearOfHealedAlly" || operation.kind === "reducePartyFearOnKill") {
    const key = operation.kind === "reduceFearOfHealedAlly" ? "artifact.reduceFearOfHealedAlly" : "artifact.reducePartyFearOnKill";
    effect = t(key, { amount: operation.amount });
  } else if (operation.kind === "transferPaidMp" || operation.kind === "restoreMpOnAllyBuff") {
    const key = operation.kind === "transferPaidMp" ? "artifact.transferPaidMp" : "artifact.restoreMpOnAllyBuff";
    effect = t(key, { percent: operation.percent });
  } else if (operation.kind === "shortenOtherCooldownsAndRefund") {
    effect = t("artifact.shortenOtherCooldownsAndRefund", { turns: operation.turns, percent: operation.percent });
  } else if (operation.kind === "applyStatusAfterDirectHit") {
    effect = t(operation.basicOnly ? "artifact.afterBasicStatus" : "artifact.afterDirectStatus", {
      status: statusDisplayName(getStatusEffect(operation.statusEffectId)), turns: operation.turns,
    });
    if (operation.chance !== undefined && operation.chance < 100) effect += `. ${t("artifact.statusApplicationChance", { chance: operation.chance })}`;
    if (operation.chanceByExistingStacks) effect += `. ${t("artifact.statusChanceByStacks", { chances: operation.chanceByExistingStacks.join(" / ") })}`;
    if (operation.dotDamageBonusPercent !== undefined) {
      const status = getStatusEffect(operation.statusEffectId);
      const key = status.trackStackSources ? "artifact.ownStatusStackDamage" : "artifact.ownStatusDamage";
      effect += `. ${t(key, { status: statusDisplayName(status), percent: operation.dotDamageBonusPercent })}`;
    }
  } else if (operation.kind === "shortenDebuffCooldown") {
    effect = t("artifact.shortenDebuffCooldown", { turns: operation.turns });
  } else if (operation.kind === "bonusVictoryCoins") {
    effect = t("artifact.bonusVictoryCoins", { percent: operation.percent });
  } else if (operation.kind === "healFromDirectDamage" || operation.kind === "healAndShieldOnKill") {
    const key = operation.kind === "healFromDirectDamage" ? "artifact.healFromDirectDamage" : "artifact.healAndShieldOnKill";
    effect = t(key, { percent: operation.percent, cap: operation.maxPercent });
    if (operation.kind === "healAndShieldOnKill" && operation.storeExcessHeal) effect += `. ${t("artifact.storeExcessHeal")}`;
  } else if (operation.kind === "strikeAfterBasicKill" || operation.kind === "strikeDamagedMagicTarget") {
    const key = operation.kind === "strikeAfterBasicKill" ? "artifact.strikeAfterBasicKill" : "artifact.strikeDamagedMagicTarget";
    effect = t(key, { percent: operation.percent });
  } else if (operation.kind === "refundMpOnKill" || operation.kind === "healFromSkillRecovery") {
    const key = operation.kind === "refundMpOnKill" ? "artifact.refundMpOnKill" : "artifact.healFromSkillRecovery";
    effect = operation.kind === "refundMpOnKill" && rule.event === "directActionResolved"
      ? t("artifact.refundMpOnDirectKill", { percent: operation.percent, cap: operation.maxPercent })
      : t(key, { percent: operation.percent, cap: operation.maxPercent });
  } else if (operation.kind === "shieldInjuredAlly") {
    effect = t("artifact.shieldInjuredAlly", { percent: operation.percent, threshold: operation.hpThreshold });
    if (operation.durationTurns) effect += `. ${t("artifact.shieldDuration", { turns: operation.durationTurns })}`;
  } else if (operation.kind === "extendStackedStatus") {
    effect = t("artifact.extendStackedStatus", { status: statusDisplayName(getStatusEffect(operation.statusEffectId)), cap: operation.ordinaryCap + 1, turns: operation.maxTurns });
  } else if (operation.kind === "tradeStatusTickForHeal" || operation.kind === "statusFinisher") {
    const key = operation.kind === "tradeStatusTickForHeal"
      ? operation.allowFullHp ? "artifact.tradeStatusTickForHealFullHp" : "artifact.tradeStatusTickForHeal"
      : "artifact.statusFinisher";
    effect = t(key, { status: statusDisplayName(getStatusEffect(operation.statusEffectId)), percent: operation.percent,
      stacks: operation.kind === "statusFinisher" ? operation.stacksToConsume ?? 1 : 1 });
  } else if (operation.kind === "conductSummons") {
    effect = t("artifact.conductSummons", { percent: operation.percent, extra: operation.perSummon });
  } else if (operation.kind === "strikeOnSummonEnd") {
    effect = t("artifact.strikeOnSummonEnd", { percent: operation.percent, shield: operation.shieldPercent });
  } else if (operation.kind === "magicalResonance" || operation.kind === "evadeAndReadyStrike") {
    const key = operation.kind === "magicalResonance" ? "artifact.magicalResonance" : "artifact.evadeAndReadyStrike";
    effect = t(key, { percent: operation.percent, turns: operation.turns });
  } else if (operation.kind === "amplifyItemRecovery" || operation.kind === "amplifyAfflictedHeal") {
    const key = operation.kind === "amplifyItemRecovery" ? "artifact.amplifyItemRecovery" : "artifact.amplifyAfflictedHeal";
    effect = t(key, { percent: operation.percent });
  } else if (operation.kind === "mitigateAtLowHp") {
    effect = t("artifact.mitigateAtLowHp", { threshold: operation.hpThreshold, percent: operation.percent });
  } else if (operation.kind === "dispelListedBuff") {
    effect = t("artifact.dispelListedBuff", { statuses: operation.statuses.map((id) => statusDisplayName(getStatusEffect(id))).join(", ") });
  } else if (operation.kind === "coordinateHit") {
    effect = t("artifact.coordinateHit", { percent: operation.percent, heal: operation.allyHealPercent });
  } else if (operation.kind === "speedKillMomentum") {
    effect = t("artifact.speedKillMomentum", { percent: operation.percent });
  } else if (operation.kind === "transferFearThreshold" || operation.kind === "shareFearRelief") {
    effect = operation.kind === "transferFearThreshold"
      ? t("artifact.transferFearThreshold") : t("artifact.shareFearRelief", { amount: operation.amount });
  } else if (operation.kind === "fearGainRelief") {
    effect = t(operation.seal ? "artifact.fearGainSeal" : "artifact.fearCrossingWard", { threshold: operation.threshold, amount: operation.amount, shield: operation.shieldPercent ?? 0 });
  } else if (operation.kind === "cancelHarmfulStatus") {
    effect = t("artifact.cancelHarmfulStatus");
  } else if (operation.kind === "inspireQueuedAttacker") {
    effect = t("artifact.inspireQueuedAttacker", { percent: operation.percent, turns: operation.turns });
  } else if (operation.kind === "selfAfflictAndSpread") {
    effect = t("artifact.selfAfflictAndSpread", { percent: operation.percent, turns: operation.turns,
      statuses: operation.pool.map(({ id }) => statusDisplayName(getStatusEffect(id))).join(", ") });
  } else if (operation.kind === "burnAfterDebuff") {
    effect = t("artifact.burnAfterDebuff", { threshold: operation.faithThreshold, turns: operation.turns,
      status: statusDisplayName(getStatusEffect(operation.statusEffectId)) });
    if (operation.dotDamageBonusPercent !== undefined) effect += `. ${t("artifact.ownStatusDamage", { status: statusDisplayName(getStatusEffect(operation.statusEffectId)), percent: operation.dotDamageBonusPercent })}`;
  } else if (operation.kind === "refundMpOnStatus") {
    effect = t("artifact.refundMpOnStatus", { percent: operation.percent, cap: operation.maxPercent,
      status: statusDisplayName(getStatusEffect(operation.statusEffectId)) });
  } else if (operation.kind === "armWard") {
    effect = t("artifact.armWard", { percent: operation.percent, threshold: operation.hpThreshold });
  } else if (operation.kind === "armDamageAfterHostileHit") {
    effect = t("artifact.armDamageAfterHostileHit", { percent: operation.percent, turns: operation.turns });
  } else if (operation.kind === "deathPower") {
    const key = operation.anyDotExceptHex ? "artifact.deathAnyDotExceptHex"
      : operation.followUpDamage ? "artifact.deathPoisonRally" : operation.allEnemies ? "artifact.deathMixedDotStrike" : "artifact.deathDotStrike";
    effect = t(key, { bonus: operation.followUpDamage ?? 0, percent: operation.percent });
  } else if (operation.kind === "boostAfterHit") {
    effect = t(rule.event === "hostileDamage" ? "artifact.boostAfterEnemyHit" : "artifact.boostAfterPhysicalHit", { percent: operation.percent });
  } else if (operation.kind === "statusAfterEnemyTurn") {
    const status = getStatusEffect(operation.statusEffectId);
    const exposure = operation.percent ?? status.artifactDirectExposurePercent;
    const description = exposure === undefined ? status.description.replace(/\.$/, "")
      : t("artifact.exposureUntilNextRound", { percent: exposure });
    effect = t("artifact.statusAfterEnemyTurn", { status: statusDisplayName(status), description });
    if (operation.secondStatusEffectId) effect += `. ${t("artifact.secondStatusAfterEnemyTurn", {
      status: statusDisplayName(getStatusEffect(operation.secondStatusEffectId)), percent: operation.secondStatusPercent ?? 0,
      turns: operation.secondStatusTurns ?? 1,
    })}`;
  } else if (operation.kind === "retaliate") {
    const key = operation.afflictedOnly ? "artifact.afflictedRetaliation" : "artifact.thornRetaliation";
    effect = t(key, { percent: operation.percent });
    if (operation.statusEffectId) effect += `. ${t("artifact.retaliationStatus", {
      status: statusDisplayName(getStatusEffect(operation.statusEffectId)), turns: operation.statusTurns ?? 1,
    })}`;
  } else if (operation.kind === "heatRetaliation") {
    effect = t("artifact.heatRetaliation", { percent: operation.percent, threshold: operation.threshold });
    if (operation.statusEffectId) effect += `. ${t("artifact.retaliationStatusChance", {
      status: statusDisplayName(getStatusEffect(operation.statusEffectId)), chance: operation.statusChance ?? 100,
    })}`;
  } else if (operation.kind === "ultimateBlast" || operation.kind === "openingLightning" || operation.kind === "cleanseSelfAndShield") {
    const key = operation.kind === "ultimateBlast" ? "artifact.ultimateBlast" : operation.kind === "openingLightning" ? "artifact.openingLightning" : "artifact.cleanseSelfAndShield";
    effect = operation.kind === "ultimateBlast" && operation.damageType
      ? t("artifact.ultimateBlastTyped", { percent: operation.percent, type: operation.damageType })
      : t(key, { percent: operation.percent });
    if (operation.kind === "openingLightning" && operation.stunStatusEffectId) effect += `. ${t("artifact.openingLightningStun", {
      status: statusDisplayName(getStatusEffect(operation.stunStatusEffectId)), chance: operation.stunChance ?? 100,
    })}`;
  } else if (operation.kind === "healAndShieldVulnerable") {
    effect = t("artifact.healAndShieldVulnerable", { percent: operation.percent, threshold: operation.hpThreshold, shield: operation.shieldPercent });
  } else if (operation.kind === "discountSkillMp") {
    effect = t(operation.low ? "artifact.lowMpDiscount" : "artifact.highMpDiscount", { threshold: operation.threshold, percent: operation.percent });
  } else if (operation.kind === "surchargeSkillMp" || operation.kind === "payHpForDamage") {
    effect = t(operation.kind === "surchargeSkillMp" ? (operation.percent ? "artifact.surchargeSkillMp" : "artifact.paidSkillDamageBonus") : "artifact.payHpForDamage", {
      damage: operation.damageBonus, percent: operation.percent,
    });
  } else if (operation.kind === "targetOffense") {
    const keys = { fullHp: "artifact.fullHpOffense", hpAbove: "artifact.highHpOffense", hpAtMost: "artifact.lowHpBypass",
      harmfulFamilies: "artifact.debuffFamilyOffense", defenseDebuff: "artifact.armorBreakOffense", poison: "artifact.poisonOffense" } as const;
    const key = operation.gate === "fullHp" && !operation.paid ? "artifact.fullHpOffenseAny" : keys[operation.gate];
    effect = t(key, { percent: operation.percent, threshold: operation.threshold ?? 0,
      maximum: operation.percent * (operation.threshold ?? 1), turns: operation.cooldownReduction ?? 0 });
  } else if (operation.kind === "actionOffense") {
    const keys = { cleanPaidMagic: "artifact.cleanPaidMagicOffense", wounded: "artifact.woundedOffense",
      basic: "artifact.basicOffense", lowFaith: "artifact.lowFaithOffense" } as const;
    effect = t(keys[operation.gate], { percent: operation.percent, threshold: operation.threshold ?? 0,
      penalty: operation.paidPenalty ?? 0, heal: operation.healingPercent ?? 0 });
  } else if (operation.kind === "fasterWearerBonus") {
    effect = t("artifact.fasterWearerBonus", { percent: operation.percent, gap: operation.gapPercent, penalty: operation.slowerPenalty });
  } else if (operation.kind === "retaliatoryDamageBonus") {
    effect = t("artifact.retaliatoryDamageBonus", { percent: operation.percent, faster: operation.fasterBonus, attacker: operation.priorAttackerBonus });
  } else if (operation.kind === "convertManaToShield") {
    effect = t("artifact.convertManaToShield", { threshold: operation.hpThreshold, current: operation.currentMpPercent,
      maximum: operation.maxMpPercent, perMp: operation.shieldPerMp, cap: BALANCE.artifacts.shieldCeilingCurrentMaxHpPercent });
  } else if (operation.kind === "shieldAndMitigateAtLowHp") {
    effect = t("artifact.shieldAndMitigateAtLowHp", { threshold: Math.min(...hpThresholds), shield: operation.shieldPercent, percent: operation.percent });
  } else if (operation.kind === "guardInjuredAlly") {
    effect = t("artifact.guardInjuredAlly", { threshold: operation.hpThreshold, base: operation.basePercent, loss: operation.lossPercent, fear: operation.fear });
  } else if (operation.kind === "blockSingleTargetHit") {
    effect = t("artifact.blockSingleTargetHit", { percent: operation.percent, cap: BALANCE.artifacts.mitigationCapPercent });
  } else if (operation.kind === "mitigateHeavyHit") {
    effect = t("artifact.mitigateHeavyHit", { percent: operation.percent, threshold: operation.hpThreshold });
  } else if (operation.kind === "mitigateFasterAttacker") {
    effect = t("artifact.mitigateFasterAttacker", { percent: operation.percent });
  } else if (operation.kind === "restoreMpAfterCalmHit") {
    effect = t("artifact.restoreMpAfterCalmHit", { percent: operation.percent });
  } else if (operation.kind === "rationAtRoomCompletion") {
    effect = t("artifact.rationAtRoomCompletion", { threshold: operation.satietyThreshold, heal: operation.healPercent, drain: operation.drainReductionPercent });
  } else if (operation.kind === "reduceFearAtFaith") {
    effect = t("artifact.reduceFearAtFaith", { amount: operation.amount, threshold: operation.faithThreshold });
  } else if (operation.kind === "purgeAndHealAtTurnStart") {
    effect = t("artifact.purgeAndHealAtTurnStart", { percent: operation.percent });
  } else if (operation.kind === "preventFearLoss") {
    effect = operation.amount === undefined ? t("artifact.preventFearLossNoRelief")
      : t("artifact.preventFearLoss", { amount: operation.amount });
    if (operation.freezeFearGainTurns) effect += `. ${t("artifact.freezeFearGain", { turns: operation.freezeFearGainTurns })}`;
  } else if (operation.kind === "shieldAfterFearLoss") {
    effect = t("artifact.shieldAfterFearLoss", { amount: operation.amount, percent: operation.percent });
  } else if (operation.kind === "healWearerAfterDamage") {
    effect = t("artifact.healWearerAfterDamage", { percent: operation.percent, threshold: Math.min(...hpThresholds) });
  } else if (operation.kind === "shieldWearerAfterDamage") {
    effect = operation.currentHpPercent
      ? t("artifact.shieldAfterDamageCurrentHp", { percent: operation.percent })
      : t("artifact.shieldAfterDamage", { percent: operation.percent, threshold: Math.min(...hpThresholds) });
    if (operation.durationTurns) effect += `. ${t("artifact.shieldDuration", { turns: operation.durationTurns })}`;
  } else if (operation.kind === "recycleBrokenShield") {
    effect = t("artifact.recycleBrokenShield", { percent: operation.percent });
  } else if (operation.kind === "shieldInjuredSummon") {
    effect = t("artifact.shieldInjuredSummon", { percent: operation.percent, threshold: operation.hpThreshold });
  } else if (operation.kind === "shieldBeforeHostileAction") {
    effect = t("artifact.openingShield", { percent: operation.percent });
    if (operation.durationTurns) effect += `. ${t("artifact.shieldDuration", { turns: operation.durationTurns })}`;
  } else if (operation.kind === "mitigateInterception") {
    effect = t("artifact.wardInterception", { percent: operation.percent });
  } else if (operation.kind === "healInterceptedAlly") {
    effect = t("artifact.healInterceptedAlly", { percent: operation.percent });
  } else if (operation.kind === "rallyAfterInterception") {
    effect = t("artifact.rallyAfterInterception", { percent: operation.percent });
  } else if (operation.kind === "healWhileShielded") {
    effect = t("artifact.healWhileShielded", { percent: operation.percent });
  } else if (operation.kind === "skillSealOnHit") {
    effect = t("artifact.skillSealOnHit", { status: statusDisplayName(getStatusEffect(operation.statusEffectId)), chance: operation.chance,
      turns: operation.turns, team: operation.teamMpPercent, wearer: operation.wearerMpPercent });
  } else if (operation.kind === "holyBurnPaidSkill") {
    effect = t("artifact.holyBurnPaidSkill", { status: statusDisplayName(getStatusEffect(operation.statusEffectId)), turns: operation.turns,
      cost: operation.faithCost, single: operation.singleTargetChance, multi: operation.multiTargetChance,
      refund: operation.refundFaith, damage: operation.wearerDamageBonusPercent });
  } else if (operation.kind === "poisonGatedBurst") {
    effect = t("artifact.poisonGatedBurst", { percent: operation.damagePercent,
      poison: operation.poisonRankStatusEffectIds.map((id) => statusDisplayName(getStatusEffect(id))).join(" / "), turns: operation.turns });
  } else if (operation.kind === "armBasicAfterHostileHit") {
    effect = t("artifact.armBasicAfterHostileHit", { flat: operation.flatDamage, percent: operation.attackPercent, turns: operation.turns });
  } else if (operation.kind === "applyRandomStatusAtTurnStart") {
    effect = t("artifact.applyRandomStatusAtTurnStart", { status: statusDisplayName(getStatusEffect(operation.statusEffectId)), turns: operation.turns });
  } else if (operation.kind === "markRandomEnemy") {
    effect = t("artifact.markRandomEnemy", { status: statusDisplayName(getStatusEffect(operation.statusEffectId)) });
  } else if (operation.kind === "bonusAgainstMarkedTarget") {
    effect = t("artifact.bonusAgainstMarkedTarget", { status: statusDisplayName(getStatusEffect(operation.statusEffectId)), percent: operation.percent,
      boss: operation.halfForBossElite ? t("artifact.markedTargetHalfBoss") : "" });
  } else if (operation.kind === "bonusAgainstStatus") {
    effect = t("artifact.bonusAgainstStatus", { status: statusDisplayName(getStatusEffect(operation.statusEffectId)), percent: operation.percent });
  } else if (operation.kind === "repairPartialShield") {
    effect = t("artifact.repairPartialShield");
  } else if (operation.kind === "growShieldOnBreak") {
    effect = t("artifact.growShieldOnBreak", { base: operation.basePercent, growth: operation.growthPercent, cap: operation.capacityPercent });
  } else if (operation.kind === "shieldAfterEnemyHit") {
    effect = t("artifact.shieldAfterEnemyHit", { percent: operation.damagePercent, cap: operation.capacityPercent ?? 30 });
  } else if (operation.kind === "healOnSummonKilledByEnemy") {
    effect = t("artifact.healOnSummonKilledByEnemy", { percent: operation.percent });
  } else if (operation.kind === "splitDamageWithLinkedAlly") {
    effect = t("artifact.splitDamageWithLinkedAlly", { percent: operation.percent });
  } else if (operation.kind === "skillOutputAfterKill") {
    effect = t("artifact.skillOutputAfterKill", { percent: operation.percent, max: operation.maxPercent, turns: operation.turns });
  } else if (operation.kind === "mitigateFirstHits") {
    effect = t("artifact.mitigateFirstHits", { percent: operation.percent, hits: operation.hits, turns: operation.durationTurns });
  } else if (operation.kind === "markAttackerAfterInterception") {
    effect = t("artifact.markAttackerAfterInterception", { status: statusDisplayName(getStatusEffect(operation.statusEffectId)), percent: operation.percent, turns: operation.turns });
  } else if (operation.kind === "destroyingSkillProc") {
    effect = t("artifact.destroyingSkillProc", { chance: operation.chance, percent: operation.totalDamageBonusPercent });
  } else if (operation.kind === "statsAtSatiety") {
    effect = t("artifact.statsAtSatiety", { threshold: operation.threshold, attack: operation.attackPercent,
      magic: operation.magicPowerPercent, defense: operation.defensePenaltyPercent });
  } else if (operation.kind === "shieldOnHpCrossing") {
    effect = t("artifact.shieldOnHpCrossing", { threshold: operation.hpThreshold, percent: operation.shieldPercent, turns: operation.durationTurns });
  } else if (operation.kind === "mitigateWhileShielded") {
    effect = t("artifact.mitigateWhileShielded", { percent: operation.percent });
  } else if (operation.kind === "fearGainOnAllyBuff") {
    effect = t("artifact.fearGainOnAllyBuff", { percent: operation.percent, turns: operation.turns, max: operation.maxPercent ?? operation.percent });
  } else if (operation.kind === "healMissingHpAtRoomStart") {
    effect = t("artifact.healMissingHpAtRoomStart", { percent: operation.percent });
  } else if (operation.kind === "roomStartFearShield") {
    effect = t("artifact.roomStartFearShield", { amount: operation.amount, turns: operation.turns });
  } else if (operation.kind === "shieldBearerMaxHp") {
    effect = t("artifact.shieldBearerMaxHp", { percent: operation.percent, turns: operation.durationTurns });
  } else if (operation.kind === "healCooldownOutputBuff") {
    effect = t("artifact.healCooldownOutputBuff", { turns: operation.cooldownTurns, percent: operation.outputPercent, rounds: operation.expiresAfterRounds });
  } else if (operation.kind === "refreshDebuffCooldown") {
    effect = t("artifact.refreshDebuffCooldown");
  } else if (operation.kind === "markAttackerAfterDodge") {
    effect = t("artifact.markAttackerAfterDodge", { status: statusDisplayName(getStatusEffect(operation.statusEffectId)), turns: operation.turns, percent: operation.percent });
  } else if (operation.kind === "restoreMpOnSingleAllySkill") {
    effect = t("artifact.restoreMpOnSingleAllySkill", { percent: operation.percent });
  } else if (operation.kind === "freezeFearGain") {
    effect = t("artifact.freezeFearGain", { turns: operation.turns });
  } else if (operation.kind === "storeOverhealing") {
    effect = t("artifact.storeOverhealing", { percent: operation.percent });
  } else {
    throw new Error(`Missing Artifact operation summary: ${JSON.stringify(operation)}`);
  }
  const limit = rule.limit.kind === "room"
    ? t("artifact.limitPerRoom", { count: rule.limit.uses })
    : rule.limit.kind === "ownerTurn" ? t("artifact.limitOwnerCooldown", { count: rule.limit.turns }) : t("artifact.limitContinuous");
  const conditions = rule.conditions.map((condition) => {
    if (condition.kind === "ownerTurnAtLeast") return t("artifact.conditionOwnerTurnAtLeast", { turns: condition.turns });
    if (condition.kind === "ownerTurnAtMost") return t("artifact.conditionOwnerTurnAtMost", { turns: condition.turns });
    if (condition.kind === "roundAtMost") return t("artifact.conditionRoundAtMost", { rounds: condition.rounds });
    if (condition.kind === "fearAtMost") return t("artifact.conditionFearAtMost", { threshold: condition.threshold });
    if (condition.kind === "hpPercentBeforeHitAtMost") return t("artifact.conditionHpBeforeHitAtMost", { threshold: condition.threshold });
    if (condition.kind === "hpPercentAtMost") return t("artifact.conditionHpAtMost", { threshold: condition.threshold });
    return "threshold" in condition ? t("artifact.conditionFearAbove", { threshold: condition.threshold }) : "";
  });
  return `${effect}${conditions.length ? ` (${conditions.join(", ")})` : ""} (${limit}${rule.limit.kind === "room" && rule.limit.oncePerRound ? `, ${t("artifact.limitPerRound")}` : ""})`;
}

export function formatArtifactEffect(artifact: ArtifactDefinition): string {
  const parts = artifact.effects.map(artifactEffectSummary);
  for (const stat of ARTIFACT_SCALED_STATS) {
    const scale = artifact.statPackage?.[stat];
    if (!scale) continue;
    const sign = scale.penalty ? -1 : 1;
    parts.push(t("artifact.scaledStat", {
      flat: signed(sign * scale.flat), percent: signed(sign * scale.percent), stat: STAT_LABEL[stat]!,
    }));
  }
  for (const stat of ["speed", "accuracy", "aggro"] as const) {
    const amount = artifact.statPackage?.[stat];
    if (amount) parts.push(t("effect.signedStat", { amount: signed(amount), stat: STAT_LABEL[stat]! }));
  }
  for (const rule of artifact.rules ?? []) parts.push(artifactRuleSummary(rule));
  if (artifact.partyFaithLossReductionPercent) parts.push(t("artifact.partyFaithLossReduction", { percent: artifact.partyFaithLossReductionPercent }));
  if (artifact.skillCostIncreasePercent) parts.push(t("artifact.skillCostIncrease", { percent: artifact.skillCostIncreasePercent }));
  if (artifact.satietyDrain) parts.push(t("artifact.satietyDrain", { percent: artifact.satietyDrain.percent,
    threshold: artifact.satietyDrain.belowThreshold, below: artifact.satietyDrain.belowPercent }));
  if (artifact.summonActionBonus) parts.push(t("artifact.summonActionBonus", { amount: artifact.summonActionBonus }));
  const summary = parts.join(". ") + ".";
  if (artifact.skillHealingPenaltyPercent) return `${summary} ${t("artifact.skillHealingPenalty", { percent: artifact.skillHealingPenaltyPercent })}`;
  if (artifact.dotDamageReductionPercent) return `${summary} ${t("artifact.dotReduction", { percent: artifact.dotDamageReductionPercent })}`;
  return artifact.blocksConsumableMp ? `${summary} ${t("artifact.blocksConsumableMp")}` : summary;
}

export function formatEquippedArtifactEffect(artifact: ArtifactDefinition, owner: Character, party: readonly Character[]): string {
  const description = formatArtifactEffect(artifact);
  if (!artifact.rules?.some((rule) => rule.operations.some((operation) => operation.kind === "recycleBrokenShield"))) return description;
  const hasShieldSource = owner.artifactShields?.some((shield) => !shield.ofAbility && shield.amount > 0)
    || party.some((member) => member.isAlive && member.equippedArtifacts.some((instance) =>
      getArtifactAtGrade(instance.artifactId, instance.grade).rules?.some((rule) => rule.operations.some((operation) =>
        (operation.kind === "shieldPartyAfterCleanse" || (member !== owner && (operation.kind === "shieldHealedAlly" || operation.kind === "shieldInjuredAlly")))
        || (member === owner && (operation.kind === "shieldBeforeHostileAction" || operation.kind === "shieldWearerAfterDamage" || operation.kind === "shieldHighestAggro" || operation.kind === "shieldAfterFearLoss" || operation.kind === "healAndShieldOnKill" || operation.kind === "convertManaToShield" || operation.kind === "shieldAndMitigateAtLowHp" || operation.kind === "cleanseSelfAndShield"))))));
  return hasShieldSource ? description : `${description} ${t("artifact.shieldSignatureInactive")}`;
}

export type ArtifactSource = "elite" | "boss" | "treasureOrEvent";

export const RARITY_ORDER: ArtifactRarity[] = ["common", "rare", "unique", "epic"];

export interface DepthTierCurve {
  floorsPerStep: number;
  anchorFirstFloor: number;
  tilt: number;
  maxStepsFromAnchor: number;
}

/**
 * Weights summing to 100, `order` lowest tier first. Each step away from the anchor's step scales tier `i`
 * by `tilt ^ (i × steps)` before renormalizing; clamping to `maxStepsFromAnchor` also keeps the power finite on deep floors.
 */
export function tierWeightsByDepth<T extends string>(order: readonly T[], anchor: Partial<Record<T, number>>, depth: number, curve: DepthTierCurve): Record<T, number> {
  const { floorsPerStep, anchorFirstFloor, tilt, maxStepsFromAnchor } = curve;
  const rawSteps = Math.floor((depth - 1) / floorsPerStep) - Math.floor((anchorFirstFloor - 1) / floorsPerStep);
  const stepsFromAnchor = Math.max(-maxStepsFromAnchor, Math.min(maxStepsFromAnchor, rawSteps));
  const scaled = order.map((tier, i) => (anchor[tier] ?? 0) * tilt ** (i * stepsFromAnchor));
  const total = scaled.reduce((sum, w) => sum + w, 0);
  return Object.fromEntries(order.map((tier, i) => [tier, (100 * scaled[i]!) / total])) as Record<T, number>;
}

export function artifactRarityWeights(source: ArtifactSource, depth: number): Record<ArtifactRarity, number> {
  const { anchorWeights, ...curve } = BALANCE.artifacts;
  return tierWeightsByDepth(RARITY_ORDER, anchorWeights[source], depth, curve);
}

export function rollArtifactRarity(source: ArtifactSource, rng: Rng, depth: number): ArtifactRarity {
  const weights = artifactRarityWeights(source, depth);
  const entries = (Object.entries(weights) as [ArtifactRarity, number][]).filter(([, w]) => w > 0);
  return rng.weightedPick(entries, ([, w]) => w)[0];
}

/** `allowRestrictedSource` must name the source actually rolling, not just its table: Collapsed Floor rolls the "boss" table without being a Boss kill. */
export function pickArtifactOfRarity(rarity: ArtifactRarity, rng: Rng, allowRestrictedSource?: ArtifactRestrictedSource): Id {
  const pool = ARTIFACTS.filter(
    (a) => a.rarity === rarity && (!a.restrictedDropSources || (!!allowRestrictedSource && a.restrictedDropSources.includes(allowRestrictedSource)))
  );
  return rng.pick(pool).id;
}

export function rollArtifact(source: ArtifactSource, rng: Rng, depth: number, allowRestrictedSource?: ArtifactRestrictedSource): Id {
  return pickArtifactOfRarity(rollArtifactRarity(source, rng, depth), rng, allowRestrictedSource);
}

export function rollArtifactWithMinRarity(minRarity: ArtifactRarity, rng: Rng): Id {
  const minIndex = RARITY_ORDER.indexOf(minRarity);
  const weights = BALANCE.events.exchangeRarityWeights;
  const entries = (Object.entries(weights) as [ArtifactRarity, number][]).filter(
    ([rarity, w]) => w > 0 && RARITY_ORDER.indexOf(rarity) >= minIndex
  );
  const rarity = rng.weightedPick(entries, ([, w]) => w)[0];
  return pickArtifactOfRarity(rarity, rng);
}

const CURSED_ARTIFACT_IDS = ARTIFACTS.filter((a) => a.isCursed).map((a) => a.id);

export function rollArtifactOrCursed(rng: Rng, depth: number): Id {
  if (rng.chance(BALANCE.events.cursedArtifactChance)) return rng.pick(CURSED_ARTIFACT_IDS);
  return rollArtifact("treasureOrEvent", rng, depth);
}
