import { getArchetype } from "../data/monsters";
import { noteDirectHit } from "./emergencyRepair";
import { combinePercents, debuffResistPercent, artifactDotReduction, artifactSkillHealingReceived, blocksConsumableMp, healingBonusPercent } from "./artifacts";
import { directDamagePercent, drainLife, sharedDebuffResistPercent, noteEnemyHit, noteHpLost } from "./abilityFight";
import { absorbArtifactShield, totalArtifactShield } from "./artifactEffects";
import type { PeriodicDamageContribution } from "./artifactEffects";
import type { SkillEffect, ActiveStatusEffect, Character, Id, LogEntry, Monster, ArtifactShieldContribution } from "../types";
import { getBasicAttackVisual, getReactionVisual } from "../data/combatFx";
import { getStatusEffect, statusDisplayName, COMBAT_STAT_LABEL, heldStacks, isInert, statusSatisfiesRequirement } from "../data/statusEffects";
import { t } from "../data/strings";
import { BALANCE } from "../data/balanceConfig";
import { ownPassiveRank, passiveFormBonus } from "../data/classes";
import { adjustFear, formatFear, resistedFearGain } from "./survival";
import { breakShell, shellAdjustedDamage } from "./monsterShell";
import { advanceBar, entryProtected, noteQuartersLost } from "./monsterBars";
import { type Actor, isCharacter, isSummon, isMonster, isPlayerSide, isActorAlive, type ResolveContext, clamp, nameOf, noteDamageTaken } from "./actors";
import { artifactDirectDamageExposure, effectiveNormalHeal, damageMultiplierFor, damageTakenMultiplier, outsiderMultiplier, withPercentOfCurrent, getCombatStatValue, computeCombatStatDelta, offensiveStatFor, critRolled, critMultiplierOf, mitigatedOffense, statusDamageAfterDefense, raceMultiplierFor, outcome, damageReaction, placedOffense, harmfulStatusCount, lowHpHealBonusPercent, highFearHealBonusPercent, vulnerabilityMultiplier, healingReceivedMultiplier, afflictedExposurePercent, webExposurePercent } from "./damageMath";
import { SURVIVAL_STAT_LABEL, applyCombatStatDelta, openWounds, preserveRankTokens, applyStatusEffectToActor, removeStatusEffectFromActor, removeStatusStacks, expireStatusEffect, isImmuneToStatus, statusHealTick } from "./statuses";
import { isHelpfulStatusEffect, statusCategory } from "./statusRoles";

export { type Actor, isCharacter, isSummon, isMonster, isPlayerSide, isActorAlive, type FearTier, getFearTier, getFearAccuracyPenalty, getFearDamagePenalty, rollLosesControl, type ResolveContext, noteDamageTaken } from "./actors";
export { artifactDirectDamageExposure, rollHits, missText, damageTakenMultiplier, getCombatStatValue, mitigatedOffense, damageReaction, placedOffense, harmfulStatusCount, highFearHealBonusPercent } from "./damageMath";
export { applyCombatStatDelta, openWounds, preserveRankTokens, applyStatusEffectToActor, removeStatusStacks, expireStatusEffect } from "./statuses";
import { catchFall, isHeld } from "./abilitySaves";
export { isHelpfulStatusEffect, statDirection, statusRole, statusCategory } from "./statusRoles";

export function passiveDebuffResistPercent(target: Character): number {
  return ownPassiveRank(target)?.debuffResistPercent ?? 0;
}

function statusDebuffResistPercent(target: Character): number {
  return target.activeStatusEffects.reduce((total, s) => combinePercents(total, getStatusEffect(s.statusEffectId).debuffResistPercent ?? 0), 0);
}

export function totalDebuffResistPercent(target: Character): number {
  return combinePercents(combinePercents(debuffResistPercent(target), passiveDebuffResistPercent(target)), statusDebuffResistPercent(target));
}

function applyContactStatus(monster: Monster, hero: Character, ctx: ResolveContext): void {
  const contact = getArchetype(monster.archetypeId).contactStatus;
  if (!contact || !isActorAlive(hero)) return;
  const def = getStatusEffect(contact.statusEffectId);
  // Repeated hits must not replace the current turn snapshot or restart incubation.
  if (hero.activeStatusEffects.some(s => s.statusEffectId === def.id || s.statusEffectId === def.onTimeout?.statusEffectId)) return;
  if (isImmuneToStatus(hero, def)) return;
  const effect: SkillEffect = { kind: "applyStatusEffect", ...contact };
  if (ctx.shutsOutContact?.(hero, effect)) return;
  const resist = combinePercents(totalDebuffResistPercent(hero), sharedDebuffResistPercent(hero, ctx.party ?? []));
  if (resist > 0 && (resist >= 100 || (ctx.rollDamage && ctx.rollDamage() * 100 >= 100 - resist))) {
    ctx.log.push({ text: t("combat.debuffResisted", { target: hero.name, status: statusDisplayName(def) }), kind: "info" });
    return;
  }
  resolveSkillEffect(effect, monster, hero, {
    log: ctx.log, party: ctx.party, cancelHostileStatus: ctx.cancelHostileStatus,
  });
}

function damageAmount(effect: SkillEffect, source: Actor, target: Actor, ctx: Omit<ResolveContext, "log">, isCrit: boolean): number {
  const isSelfTick = source === target;
      const hostile = isPlayerSide(source) !== isPlayerSide(target);
      const offense = hostile && isMonster(target) ? ctx.artifactOffense?.modifierFor(target, ctx.isMagic === true) : undefined;
      const ignoreDefense = effect.ignoreDefensePercent ?? 0;
      const effectiveDefense = offense?.armorBypass
        ? Math.max(0, target.defense) * (1 - Math.min(100, Math.max(0, ignoreDefense + offense.armorBypass)) / 100)
        : target.defense * (1 - ignoreDefense / 100);
  const critMultiplier = isCrit ? critMultiplierOf(effect) : 1;
  const stacks = effect.scalesWithStatusStacks ? heldStacks(target, effect.scalesWithStatusStacks.statusEffectId) : 0;
  const stackOffenseBonusPercent = effect.scalesWithStatusStacks ? stacks * effect.scalesWithStatusStacks.percentPerStack : 0;
  const debuffOffenseBonusPercent = effect.scalesWithDebuffCount ? harmfulStatusCount(target) * effect.scalesWithDebuffCount.percentPerDebuff : 0;
  const offenseMultiplier = ((effect.offenseMultiplierPercent ?? 100) + stackOffenseBonusPercent + debuffOffenseBonusPercent) / 100;
  const isExecuteTarget =
    !isSelfTick && ctx.executeBonus !== undefined && (ctx.executeHpFraction ?? target.hp / target.maxHp) < ctx.executeBonus.hpPercentThreshold / 100;
  const executeMultiplier = isExecuteTarget && ctx.executeBonus?.bonusDamagePercent ? 1 + ctx.executeBonus.bonusDamagePercent / 100 : 1;
  const executeFlat = isExecuteTarget ? ctx.executeBonus?.bonusDamageFlat ?? 0 : 0;
  const bonusMultiplier = !isSelfTick && ctx.bonusDamagePercent ? 1 + ctx.bonusDamagePercent / 100 : 1;
  const raceMultiplier = raceMultiplierFor(target, effect.damageType ?? "physical", ctx.ignoreStatusResistance);
  const variancePercent = !isSelfTick && ctx.rollDamage ? BALANCE.combat.damageVariancePercent : 0;
  const varianceMultiplier = variancePercent > 0 ? 1 + ((ctx.rollDamage!() * 2 - 1) * variancePercent) / 100 : 1;
  // A varied hit rounds up with the odds of its fraction, so a small hit still moves and the average stays exact.
  const roundDamage = (value: number) => (variancePercent > 0 ? Math.floor(value + ctx.rollDamage!()) : Math.round(value));
  const rawDamage = isSelfTick
    ? Math.round((effect.amount ?? 0) * raceMultiplier)
    : roundDamage(
        ((effect.amount ?? 0) +
          executeFlat +
          mitigatedOffense((ctx.offensiveStatOverride ?? offensiveStatFor(source, ctx.isMagic, effect)) * offenseMultiplier, effectiveDefense, ctx.floorDepth)) *
          damageMultiplierFor(source) *
          damageTakenMultiplier(target) *
          outsiderMultiplier(target, source, ctx.party) *
          critMultiplier *
          executeMultiplier *
          bonusMultiplier *
          (1 + Math.min(BALANCE.artifacts.damageBonusCapPercent, ownDirectDamagePercent(source, target, ctx)) / 100) *
          raceMultiplier *
          varianceMultiplier
      );
  const isStatusTick = isSelfTick && ctx.statusEffectName !== undefined;
  return shellAdjustedDamage(target, raceMultiplier === 0 ? 0 : Math.max(1, rawDamage), isStatusTick);
}

function ownDirectDamagePercent(source: Actor, target: Actor, ctx: Pick<ResolveContext, "ownStrike" | "castDamagePercent">): number {
  const always = ctx.ownStrike && isCharacter(source) && !isPlayerSide(target) ? directDamagePercent(source) : 0;
  return always + (ctx.castDamagePercent?.(target) ?? 0);
}

/** Amount reported by an unapplied direct hit, without rendering a combat log entry. */
export function forecastDamage(effect: SkillEffect, source: Actor, target: Actor, ctx: Omit<ResolveContext, "log"> & { isCrit: boolean }): number {
  if (source === target || effect.kind !== "damage") return 0;
  if (effect.requiresTargetStatusId && !hasStatusFor(target, effect.requiresTargetStatusId)) return 0;
  return damageAmount(effect, source, target, ctx, ctx.isCrit);
}

function drainShield(target: Actor, shield: ActiveStatusEffect, absorbed: number, ctx: ResolveContext): void {
  shield.shieldRemaining! -= absorbed;
  if (shield.shieldRemaining! > 0) return;
  expireStatusEffect(target, shield, ctx);
  breakShell(target, { log: ctx.log });
}

function givenHealingPercent(source: Actor, target: Actor, ctx: ResolveContext): number {
  if (ctx.castByOwnClassSkill && isCharacter(source)) return source === target ? 0 : healingBonusPercent(source);
  return ctx.healingGivenPercent ?? 0;
}

export function resolveSkillEffect(effect: SkillEffect, source: Actor, target: Actor, ctx: ResolveContext): number {
  if (isInert(target) && (effect.kind === "heal" || effect.kind === "applyStatusEffect" || effect.kind === "modifyCombatStat" || effect.kind === "removeStatusEffect")) return 0;
  if (effect.requiresTargetStatusId && !hasStatusFor(target, effect.requiresTargetStatusId)) return 0;
  switch (effect.kind) {
    case "damage": {
      if (isCharacter(target) && isHeld(target)) return 0;
      const isSelfTick = source === target;
      const hostile = isPlayerSide(source) !== isPlayerSide(target);
      const offense = hostile && isMonster(target) ? ctx.artifactOffense?.modifierFor(target, ctx.isMagic === true) : undefined;
      const ignoreDefense = effect.ignoreDefensePercent ?? 0;
      const effectiveDefense = offense?.armorBypass
        ? Math.max(0, target.defense) * (1 - Math.min(100, Math.max(0, ignoreDefense + offense.armorBypass)) / 100)
        : target.defense * (1 - ignoreDefense / 100);
      const isCrit = !isSelfTick && critRolled(ctx);
      const critMultiplier = isCrit ? critMultiplierOf(effect) : 1;
      const stacks = effect.scalesWithStatusStacks ? heldStacks(target, effect.scalesWithStatusStacks.statusEffectId) : 0;
      const stackOffenseBonusPercent = effect.scalesWithStatusStacks ? stacks * effect.scalesWithStatusStacks.percentPerStack : 0;
      const debuffOffenseBonusPercent = effect.scalesWithDebuffCount ? harmfulStatusCount(target) * effect.scalesWithDebuffCount.percentPerDebuff : 0;
      const offenseMultiplier = ((effect.offenseMultiplierPercent ?? 100) + stackOffenseBonusPercent + debuffOffenseBonusPercent) / 100;
      const isExecuteTarget =
        !isSelfTick && ctx.executeBonus !== undefined && (ctx.executeHpFraction ?? target.hp / target.maxHp) < ctx.executeBonus.hpPercentThreshold / 100;
      const executeMultiplier = isExecuteTarget && ctx.executeBonus?.bonusDamagePercent ? 1 + ctx.executeBonus.bonusDamagePercent / 100 : 1;
      const executeFlat = isExecuteTarget ? ctx.executeBonus?.bonusDamageFlat ?? 0 : 0;
      const ownNativeDirect = isCharacter(source) && (ctx.castByOwnClassSkill || ctx.effectSource?.kind === "skill" || ctx.effectSource?.kind === "basicAttack");
      // A device blast and a death burst cannot be reflected either, which is what sets them apart from a summon's own hit.
      const strike = isSummon(source) ? !ctx.noReflect : ctx.ownStrike === true || ctx.commanded === true;
      const directExposure = hostile && ctx.effectSource?.kind !== "periodic" && !ctx.noDirectExposure
        ? artifactDirectDamageExposure(source, target, ownNativeDirect, strike) + (strike && ctx.party ? afflictedExposurePercent(target, ctx.party) + webExposurePercent(target, ctx.party) : 0)
        : 0;
      const positiveBonus = (ctx.artifactDirectDamageBonusPercent ?? 0) + (offense?.bonus ?? 0) + directExposure
        + ownDirectDamagePercent(source, target, ctx);
      const artifactMultiplier = (extra: number) => hostile
        ? Math.max(0, 1 + (Math.min(BALANCE.artifacts.damageBonusCapPercent, positiveBonus + extra) - (offense?.penalty ?? 0)) / 100)
        : 1;
      const bonusMultiplier = !isSelfTick && ctx.bonusDamagePercent ? 1 + ctx.bonusDamagePercent / 100 : 1;
      const raceMultiplier = raceMultiplierFor(target, effect.damageType ?? "physical", ctx.ignoreStatusResistance);
      const variancePercent = !isSelfTick && ctx.rollDamage ? BALANCE.combat.damageVariancePercent : 0;
      const varianceMultiplier = variancePercent > 0 ? 1 + ((ctx.rollDamage!() * 2 - 1) * variancePercent) / 100 : 1;
      // A varied hit rounds up with the odds of its fraction, so a small hit still moves and the average stays exact.
      const rounding = variancePercent > 0 ? ctx.rollDamage!() : 0;
      const roundDamage = (value: number) => variancePercent > 0 ? Math.floor(value + rounding) : Math.round(value);
      const offenseStat = (ctx.offensiveStatOverride ?? offensiveStatFor(source, ctx.isMagic, effect)) * offenseMultiplier
        + (offense?.offensiveStatBonus ?? 0);
      const strength = (ctx.strengthPercent ?? 100) / 100;
      const sourceMultiplier = (ctx.ignoreFearDamagePenalty ? 1 : damageMultiplierFor(source))
        * critMultiplier * executeMultiplier * bonusMultiplier * (ctx.nativeSummonMultiplier ?? 1) * strength * varianceMultiplier;
      const rawDamage = (extra: number) => isSelfTick
        ? Math.round((effect.amount ?? 0) * raceMultiplier)
        : roundDamage(
            ((effect.amount ?? 0) +
              executeFlat +
              mitigatedOffense(offenseStat, effectiveDefense, ctx.floorDepth)) *
              (ctx.ignoreFearDamagePenalty ? 1 : damageMultiplierFor(source)) *
              damageTakenMultiplier(target) *
              outsiderMultiplier(target, source, ctx.party) *
              critMultiplier *
              executeMultiplier *
              bonusMultiplier *
              artifactMultiplier(extra) *
              (ctx.nativeSummonMultiplier ?? 1) *
              strength *
              raceMultiplier *
              varianceMultiplier
          );
      const isStatusTick = isSelfTick && ctx.statusEffectName !== undefined;
      const fixedDamage = ctx.fixedArtifactDamage === undefined ? undefined
        : directExposure ? Math.round(ctx.fixedArtifactDamage * (1 + directExposure / 100)) : ctx.fixedArtifactDamage;
      const damageWithBonus = (extra: number) =>
        shellAdjustedDamage(target, fixedDamage ?? (raceMultiplier === 0 ? 0 : Math.max(1, rawDamage(extra))), isStatusTick);
      const unboosted = damageWithBonus(0);
      if (!ctx.unapplied && hostile && unboosted > 0 && ctx.evadeIncomingArtifactHit?.(target.id)) {
        ctx.onEvadedHit?.();
        return 0;
      }
      if (ctx.splitIncomingHit && !ctx.unapplied && hostile && isCharacter(target)) {
        const raw = ((effect.amount ?? 0) + executeFlat + offenseStat) * sourceMultiplier * artifactMultiplier(0);
        const portions = ctx.splitIncomingHit(target, raw);
        if (portions) {
          let targetDamage = 0;
          for (const { recipient, rawDamage } of portions) {
            const resistance = raceMultiplierFor(recipient, effect.damageType ?? "physical", ctx.ignoreStatusResistance);
            const afterDefense = mitigatedOffense(rawDamage, recipient.defense * (1 - ignoreDefense / 100), ctx.floorDepth);
            const amount = resistance === 0 ? 0 : Math.max(1, roundDamage(afterDefense * damageTakenMultiplier(recipient) * resistance));
            const applied = resolveSkillEffect({ ...effect, requiresTargetStatusId: undefined }, source, recipient, {
              ...ctx, isCrit, rollDamage: undefined, fixedArtifactDamage: amount, splitIncomingHit: undefined,
              evadeIncomingArtifactHit: undefined, ...(recipient !== target ? { transferred: true } : {}),
            });
            if (recipient === target) targetDamage = applied;
          }
          return targetDamage;
        }
      }
      const mitigatedDamage = !ctx.unapplied && hostile && isMonster(target)
        ? ctx.artifactOffense?.finishHit?.(target, unboosted, damageWithBonus, ctx.log) ?? unboosted
        : unboosted;
      const reducedDamage = hostile && !ctx.unapplied
        ? ctx.reduceIncomingArtifactHit?.(target.id, mitigatedDamage, ctx.transferred) ?? mitigatedDamage
        : mitigatedDamage;
      const shared = !ctx.unapplied && !ctx.transferred && hostile && isMonster(source) && isCharacter(target)
        ? ctx.shareIncomingHit?.(target, reducedDamage, ctx) ?? 0
        : 0;
      const damageBeforeShield = reducedDamage - shared;
      if (!isSelfTick) ctx.onRolled?.(damageBeforeShield);
      if (!ctx.unapplied && hostile && isMonster(source) && isCharacter(target)) noteEnemyHit(target);
      const critMark = isCrit ? { crit: true as const } : {};
      const basicAttack = !isCharacter(source) && !ctx.skillName && !ctx.statusEffectName;
      const visual = effect.animation !== undefined ? effect.animation : ctx.attackVisual !== undefined ? ctx.attackVisual : basicAttack
        ? getBasicAttackVisual(isSummon(source) ? "summons" : "monsters", source.archetypeId)
        : null;
      const hitSource = effect.animation !== undefined || ctx.attackVisual !== undefined || basicAttack ? { sourceId: source.id, ...(visual ? { visual } : {}) } : {};
      if (ctx.unapplied && !isSelfTick) {
        const overkillKey = ctx.skillName ? (isCrit ? "resolver.overkillWithSkillCrit" : "resolver.overkillWithSkill") : isCrit ? "resolver.overkillCrit" : "resolver.overkill";
        const text = t(overkillKey, { target: nameOf(target), amount: damageBeforeShield, source: nameOf(source), skill: ctx.skillName ?? "" });
        ctx.log.push({ text, kind: "attack", hit: { targetId: target.id, amount: damageBeforeShield, overkill: damageBeforeShield, ...critMark, ...hitSource } });
        return 0;
      }
      const shellLog: LogEntry[] = [];
      const terminal = ctx.effectSource?.kind === "artifact" || (ctx.effectSource?.kind === "periodic" && !!ctx.effectSource.artifactInstanceId);
      const barBefore = isMonster(target) ? target.barIndex : undefined;
      const shieldsBefore = ctx.onArtifactObservation ? target.artifactShields?.slice() : undefined;
      const shieldBefore = shieldsBefore && totalArtifactShield(target);
      const shieldAbsorbed = ctx.effectSource?.kind !== "selfCost" && (isStatusTick || hostile)
        ? absorbArtifactShield(target, damageBeforeShield)
        : 0;
      const seenShieldAbsorbed = shieldsBefore ? shieldBefore! - totalArtifactShield(target) : 0;
      let finalDamage = damageBeforeShield - shieldAbsorbed;
      const shield = isSelfTick ? undefined : target.activeStatusEffects.find((s) => s.shieldRemaining !== undefined);
      const absorbed = shield ? Math.min(shield.shieldRemaining!, finalDamage) : 0;
      if (isMonster(target) && entryProtected(target)) finalDamage = Math.min(finalDamage, absorbed + target.hp - 1);
      const dealt = finalDamage - absorbed;
      if (shield && absorbed > 0) {
        if (ctx.shieldAbsorbed) ctx.shieldAbsorbed.total += absorbed;
        const wholeHit = dealt === 0 ? { hit: { targetId: target.id, amount: absorbed, overkill: absorbed, ...critMark, ...hitSource } } : {};
        ctx.log.push({ text: t("resolver.shieldAbsorbs", { target: nameOf(target), shield: statusDisplayName(getStatusEffect(shield.statusEffectId)), amount: absorbed, source: nameOf(source) }), kind: "attack", ...wholeHit });
        drainShield(target, shield, absorbed, isMonster(target) && target.shell ? { log: shellLog } : ctx);
      }
      const hpBefore = target.hp;
      const targetSpeed = target.speed;
      target.hp = Math.max(0, target.hp - dealt);
      noteQuartersLost(target);
      const hpAfter = target.hp;
      const sourceLabel = isSelfTick && ctx.statusEffectName ? ctx.statusEffectName : nameOf(source);
      const damageText =
        !isSelfTick && ctx.skillName
          ? t(isCrit ? "resolver.damageWithSkillCrit" : "resolver.damageWithSkill", { target: nameOf(target), amount: dealt, source: sourceLabel, skill: ctx.skillName })
          : t(isCrit ? "resolver.damageCrit" : "resolver.damage", { target: nameOf(target), amount: dealt, source: sourceLabel });
      const hpLost = hpBefore - target.hp;
      if (!isSelfTick) noteDamageTaken(target, source.id, hpLost);
      if (isCharacter(target)) noteHpLost(target, hpLost);
      if (!isSelfTick && !ctx.transferred && hpLost > 0 && isCharacter(target) && isMonster(source)) noteDirectHit(target, hpLost);
      const overkill = dealt - hpLost;
      const hit = !isSelfTick && hpLost > 0 ? { hit: { targetId: target.id, amount: dealt, ...(overkill > 0 ? { overkill } : {}), ...critMark, ...hitSource } } : {};
      if (absorbed === 0 || dealt > 0) ctx.log.push({ text: damageText, kind: "attack", ...hit, ...(isSelfTick ? damageReaction(target, hpLost, effect.animation ?? null, ctx.statusSourceId) : {}) });
      ctx.log.push(...shellLog);
      if (!terminal && !isSelfTick && !ctx.indirect && finalDamage > 0 && target.hp > 0) openWounds(target, source, ctx, effect.ignoreDefensePercent ?? 0);
      if (target.hp <= 0) reviveIfGuarded(target, ctx);
      if (target.hp <= 0 && isCharacter(target)) target.isAlive = false;
      if (hpLost > 0 && hostile && !terminal && !ctx.noReflect && !ctx.transferred && !ctx.statusEffectName) {
        if (isMonster(source) && isCharacter(target)) applyContactStatus(source, target, ctx);
        if (isCharacter(source) && isMonster(target)) applyContactStatus(target, source, ctx);
      }
      if (target.hp <= 0 && terminal && isMonster(target)) target.artifactTerminalDeath = true;
      if (target.hp <= 0 && hostile && isSummon(target) && isMonster(source)) target.hostileDeath = true;
      if (target.hp <= 0) ctx.log.push({ text: t("resolver.defeated", { target: nameOf(target) }), kind: "death" });
      else if (!terminal && !isSelfTick && hpLost > 0) healOnHit(target, hpLost, ctx);
      if (!isSelfTick && !ctx.indirect && finalDamage > 0 && target.hp > 0) {
        for (const active of [...target.activeStatusEffects]) if (getStatusEffect(active.statusEffectId).removeOnDirectHit) expireStatusEffect(target, active, ctx);
      }
      if (!terminal && !isSelfTick && !ctx.noReflect && dealt > 0) reflectDamage(target, source, dealt, ctx);
      if (shield && absorbed > 0 && !ctx.noReflect && isCharacter(target) && isMonster(source) && isActorAlive(source)) {
        const def = getStatusEffect(shield.statusEffectId);
        const blast = def.shield?.onAbsorb;
        if (blast) resolveSkillEffect({ kind: "damage", ...blast }, target, source, {
          log: ctx.log, floorDepth: ctx.floorDepth, party: ctx.party, skillName: statusDisplayName(def), noReflect: true,
        });
      }
      if (!terminal && !isSelfTick && effect.lifestealPercent && isActorAlive(source) && !isInert(source)) {
        const healed = Math.min(source.maxHp - source.hp, Math.round(dealt * (effect.lifestealPercent / 100) * healingReceivedMultiplier(source)));
        if (healed > 0) {
          source.hp += healed;
          ctx.log.push({ text: t("resolver.heal", { target: nameOf(source), amount: healed }), kind: "heal", ...outcome(source, "heal", source.id) });
        }
      }
      if (!isSelfTick && hpLost > 0 && isMonster(target)) drainFromServant(source, hpLost, ctx);
      if (offense && hpLost > 0) ctx.artifactOffense?.recordHpDamage(target.id, ctx.isMagic === true);
      if (ctx.effectSource && ctx.onArtifactObservation) {
        const outcome = hpBefore > 0 && target.hp <= 0 ? "killed"
          : isMonster(target) && target.barIndex !== barBefore ? "barTransition"
            : hpLost > 0 ? "damaged" : shieldAbsorbed > 0 ? "absorbed" : "immune";
        ctx.onArtifactObservation({
          source: ctx.effectSource, token: ctx.artifactEventToken, targetId: target.id,
          kind: "damage", hpBefore, hpAfter, hpLost, shieldBefore, shieldAbsorbed: seenShieldAbsorbed, transferred: ctx.transferred,
          brokenArtifactShieldInstanceIds: brokenShieldIds(shieldsBefore),
          hostile, outcome, targetSpeed, magic: ctx.isMagic === true,
        });
      }
      return finalDamage;
    }
    case "heal": {
      const before = target.hp;
      const healPower =
        ctx.isMagic && (isCharacter(source) || isSummon(source)) ? source.magicPower * ((effect.offenseMultiplierPercent ?? 100) / 100) : 0;
      const passiveHealBoost = ctx.castByOwnClassSkill && isCharacter(source) ? 1 + ((ownPassiveRank(source)?.healBoostPercent ?? 0) + (passiveFormBonus(source)?.healBoostPercent ?? 0)) / 100 : 1;
      const baseHeal =
        Math.max(effect.amount ?? 0, (target.maxHp * (effect.maxHpPercent ?? 0)) / 100) +
        (source.maxHp * (effect.casterMaxHpPercent ?? 0)) / 100;
      const lowHpBoost = effect.lowHpHealBonus ? 1 + lowHpHealBonusPercent(target, effect.lowHpHealBonus) / 100 : 1;
      const highFearBoost = effect.highFearHealBonus ? 1 + highFearHealBonusPercent(target, effect.highFearHealBonus) / 100 : 1;
      const crit = critRolled(ctx);
      const critMultiplier = crit ? critMultiplierOf(effect) : 1;
      const received = (ctx.fromSkillRecovery && isCharacter(target) ? artifactSkillHealingReceived(target) : 1) * healingReceivedMultiplier(target);
      const given = 1 + givenHealingPercent(source, target, ctx) / 100;
      let artifactHealBoost = (1 + ((ctx.artifactOffense?.healingBonus ?? 0) + (ctx.periodicHealingBonus ?? 0)) / 100) * received * given * (ctx.nativeSummonMultiplier ?? 1) * ((ctx.strengthPercent ?? 100) / 100);
      const normal = (baseHeal + healPower) * passiveHealBoost * lowHpBoost * highFearBoost * artifactHealBoost;
      const recovery = ctx.artifactRecovery && isCharacter(target) ? 1 + ctx.artifactRecovery.modifier(target, "hp", normal * critMultiplier) / 100 : 1;
      artifactHealBoost *= recovery;
      const normalHeal = (baseHeal + healPower) * passiveHealBoost * lowHpBoost * highFearBoost * artifactHealBoost;
      // The healer's side of the boost alone.
      ctx.onRolled?.(Math.round((baseHeal + healPower) * passiveHealBoost * lowHpBoost * highFearBoost * (1 + ((ctx.artifactOffense?.healingBonus ?? 0) + (ctx.periodicHealingBonus ?? 0)) / 100) * given * (ctx.nativeSummonMultiplier ?? 1) * ((ctx.strengthPercent ?? 100) / 100) * recovery * critMultiplier));
      target.hp = Math.min(target.maxHp, target.hp + Math.round(normalHeal * critMultiplier));
      const healed = target.hp - before;
      ctx.log.push({ text: t(crit ? "resolver.healCrit" : "resolver.heal", { target: nameOf(target), amount: healed }), kind: "heal", ...(crit ? { healCritOf: target.id } : {}), ...(healed > 0 || ctx.showHealAtFullHp ? outcome(target, "heal", source.id, effect.animation) : {}) });
      if (ctx.effectSource && ctx.onArtifactObservation) {
        ctx.onArtifactObservation({
          source: ctx.effectSource, token: ctx.artifactEventToken, targetId: target.id, kind: "heal",
          effectiveHp: healed, preHealHpShare: before / target.maxHp,
          effectiveNoncriticalHp: effectiveNormalHeal(target, effect, ctx.artifactNoncriticalHealHp?.(target.id) ?? before, baseHeal + healPower, passiveHealBoost * highFearBoost * artifactHealBoost),
        });
      }
      return healed;
    }
    case "restoreMp": {
      if (isCharacter(target) && (ctx.fromConsumable || ctx.effectSource?.kind === "item") && blocksConsumableMp(target)) return 0;
      if (!isCharacter(target)) return 0;
      const before = target.mp;
      const amount = effect.amount ?? 0;
      const bonus = isCharacter(target) ? ctx.artifactRecovery?.modifier(target, "mp", amount) ?? 0 : 0;
      target.mp = Math.min(target.maxMp, target.mp + Math.round(amount * (1 + bonus / 100) * ((ctx.strengthPercent ?? 100) / 100)));
      ctx.log.push({ text: t("resolver.restoreMp", { target: nameOf(target), amount: target.mp - before }), kind: "heal", ...(target.mp > before ? outcome(target, "mana", source.id, effect.animation) : {}) });
      return 0;
    }
    case "applyStatusEffect": {
      if (!effect.statusEffectId) return 0;
      // amount/minPercent on this effect override the status's own modifyCombatStat magnitude, so
      // one status id can carry a different magnitude per rank.
      const magnitudeOverride =
        effect.amount !== undefined || effect.minPercent !== undefined ? { amount: effect.amount, minPercent: effect.minPercent } : undefined;
      const linkedSummonId = effect.linksToCasterSummon ? ctx.linkedSummonId : undefined;
      const casterMagicPower = ctx.isMagic && (isCharacter(source) || isSummon(source)) ? source.magicPower : undefined;
      const landedOf = isPlayerSide(source) !== isPlayerSide(target) ? (isSummon(target) ? target.ownerId : target.id) : undefined;
      const healingGivenPercent = givenHealingPercent(source, target, ctx);
      for (const id of [effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? [])]) {
        const def = getStatusEffect(id);
        let pulsed = false;
        if (effect.healOnApply && id === effect.statusEffectId && isActorAlive(target)) {
          for (const tick of def.perTurnEffects) {
            if (tick.kind !== "heal") continue;
            const heal = statusHealTick(tick, casterMagicPower, ctx.potencyPercent);
            resolveSkillEffect({ ...heal, animation: pulsed ? null : effect.animation }, source, target, { log: ctx.log, showHealAtFullHp: !pulsed, healingGivenPercent, strengthPercent: ctx.strengthPercent });
            pulsed = true;
          }
        }
        // The opening pulse and the status landing are one beat, not two animations.
        const duration = def.shield?.endsWithOverlay && isCharacter(target) ? target.form?.overlay?.turnsRemaining : effect.durationTurns;
        applyStatusEffectToActor(target, id, duration, { ...ctx, healingGivenPercent, stackSource: isCharacter(source) ? source : undefined, animation: pulsed ? null : effect.animation, shieldBoostPercent: ctx.castByOwnClassSkill && isCharacter(source) ? passiveFormBonus(source)?.healBoostPercent : undefined }, magnitudeOverride, linkedSummonId, casterMagicPower, effect.onHitDurationTurns, landedOf, source.id, placedOffense(id, source, effect, ctx), def.shield ? getCombatStatValue(source, def.shield.stat) : undefined);
      }
      return 0;
    }
    case "removeStatusEffect": {
      ctx = { ...ctx, animation: effect.animation, removalVisuals: ctx.removalVisuals ?? true };
      const previous = ctx.effectSource && ctx.onArtifactObservation ? [...target.activeStatusEffects] : [];
      if (effect.removesHarmfulDots) {
        for (const active of [...target.activeStatusEffects]) {
          const def = getStatusEffect(active.statusEffectId);
          if (def.perTurnEffects.some((e) => e.kind === "damage")) expireStatusEffect(target, active, ctx);
        }
      } else if (effect.stacks !== undefined && effect.statusEffectId) removeStatusStacks(target, effect.statusEffectId, effect.stacks, ctx);
      else removeStatusEffectFromActor(target, effect.statusEffectId, ctx);
      for (const status of previous) {
        if (!target.activeStatusEffects.includes(status)) ctx.onArtifactObservation?.({
          kind: "statusRemoved", source: ctx.effectSource!, token: ctx.artifactEventToken,
          targetId: target.id, statusEffectId: status.statusEffectId, remainingTurns: status.turnsRemaining ?? 0,
          originalDuration: status.durationTurns,
          harmful: !isHelpfulStatusEffect(getStatusEffect(status.statusEffectId)),
        });
      }
      return 0;
    }
    case "modifyStat": {
      if (!effect.stat) return 0;
      if (effect.stat === "satiety") {
        if (!ctx.gameState) return 0;
        const before = ctx.gameState.satiety;
        ctx.gameState.satiety = clamp(before + Math.round(withPercentOfCurrent(effect, before)), 0, 100);
        const delta = ctx.gameState.satiety - before;
        if (delta !== 0) {
          const verb = delta < 0 ? t("resolver.verbDecrease") : t("resolver.verbIncrease");
          ctx.log.push({
            text: t("resolver.statChange", { target: t("resolver.partyTarget"), verb, amount: Math.abs(delta), stat: t("resolver.statLabelSatiety") }),
            kind: delta < 0 ? "debuff" : "buff",
          });
        }
        return 0;
      }
      if (!isCharacter(target)) return 0;
      const amount = withPercentOfCurrent(effect, target.survival.fear);
      const gain = amount > 0 ? resistedFearGain(target, amount, ctx.faith ?? BALANCE.faith.initial, ctx.party ?? ctx.gameState?.party ?? []) : amount;
      const remaining = gain > 0 && ctx.absorbFearGain ? ctx.absorbFearGain(target, gain) : gain;
      const delta = remaining > 0 && ctx.applyOrdinaryFear ? ctx.applyOrdinaryFear(target, remaining, isMonster(source)) : adjustFear(target, remaining);
      if (delta !== 0 && ctx.effectSource) ctx.onArtifactObservation?.({
        kind: "fear", delta, source: ctx.effectSource, targetId: target.id, token: ctx.artifactEventToken,
      });
      if (delta !== 0) {
        const verb = delta < 0 ? t("resolver.verbDecrease") : t("resolver.verbIncrease");
        ctx.log.push({
          text: t("resolver.statChange", { target: nameOf(target), verb, amount: formatFear(Math.abs(delta)), stat: SURVIVAL_STAT_LABEL[effect.stat] }),
          kind: delta < 0 ? "buff" : "debuff",
          ...outcome(target, delta < 0 ? "buff" : "debuff", source.id, effect.animation),
        });
      }
      return 0;
    }
    case "modifyCombatStat": {
      if (!effect.combatStat) return 0;
      const delta = computeCombatStatDelta(target, effect);
      applyCombatStatDelta(target, effect.combatStat, delta);
      if (delta !== 0) {
        const verb = delta < 0 ? t("resolver.verbDecrease") : t("resolver.verbIncrease");
        ctx.log.push({
          text: t("resolver.statChange", { target: nameOf(target), verb, amount: Math.abs(delta), stat: COMBAT_STAT_LABEL[effect.combatStat] }),
          kind: delta < 0 ? "debuff" : "buff",
          ...outcome(target, delta < 0 ? "debuff" : "buff", source.id, effect.animation),
        });
      }
      return 0;
    }
    case "summon":
    case "summonMonster":
    case "commandSummons":
    case "throwDice":
    case "detonateDevices":
    case "placeFieldStatus":
    case "shiftForm":
    case "overlayForm": {
      // Intercepted by `applySkillEffects` (combatCast.ts), which has the CombatState to register or run it.
      return 0;
    }
  }
}

/** The Artifact shields an absorb emptied, out of those held before it. */
function brokenShieldIds(before: readonly ArtifactShieldContribution[] | undefined): Id[] | undefined {
  return before?.filter((shield) => !shield.ofAbility && shield.amount === 0).map((shield) => shield.artifactInstanceId);
}

/** A summon's damage, or a device's, heals the hero it belongs to. */
function drainFromServant(source: Actor, hpLost: number, ctx: ResolveContext): void {
  const owner = isSummon(source) ? ctx.party?.find((member) => member.id === source.ownerId)
    : ctx.fromDevice && isCharacter(source) ? source : undefined;
  if (owner) drainLife(owner, "summonLifesteal", hpLost, ctx.log);
}

/** Heals each hero for the HP their damage over time just took. */
function drainFromStatuses(taken: ReadonlyMap<Id, number>, statusEffectId: Id, ctx: ResolveContext): void {
  for (const [id, hpLost] of taken) {
    const hero = (ctx.party ?? ctx.gameState?.party)?.find((member) => member.id === id);
    if (hero && drainLife(hero, "statusLifesteal", hpLost, ctx.log, statusEffectId)) ctx.onDrain?.(hero);
  }
}

/** Damage moved off `ally` onto `bearer`: already mitigated, so only the bearer's shields meet it, and nothing else reacts to it. */
export function applyTransferredDamage(bearer: Character, ally: Character, attacker: Monster, damage: number, ctx: ResolveContext): void {
  noteEnemyHit(bearer);
  const shieldsBefore = ctx.onArtifactObservation ? bearer.artifactShields?.slice() : undefined;
  const shieldBefore = shieldsBefore && totalArtifactShield(bearer);
  const shieldAbsorbed = absorbArtifactShield(bearer, damage);
  const seenShieldAbsorbed = shieldsBefore ? shieldBefore! - totalArtifactShield(bearer) : 0;
  let left = damage - shieldAbsorbed;
  const shown: LogEntry = { text: t("combat.painShare", { bearer: bearer.name, amount: damage, ally: ally.name }), kind: "attack" };
  ctx.log.push(shown);
  const shield = bearer.activeStatusEffects.find((s) => s.shieldRemaining !== undefined);
  if (shield && left > 0) {
    const absorbed = Math.min(shield.shieldRemaining!, left);
    ctx.log.push({ text: t("resolver.shieldAbsorbs", { target: bearer.name, shield: statusDisplayName(getStatusEffect(shield.statusEffectId)), amount: absorbed, source: attacker.name }), kind: "attack" });
    drainShield(bearer, shield, absorbed, ctx);
    left -= absorbed;
  }
  const hpBefore = bearer.hp;
  bearer.hp = Math.max(0, bearer.hp - left);
  const hpLost = hpBefore - bearer.hp;
  noteHpLost(bearer, hpLost);
  const visual = ctx.attackVisual !== undefined ? ctx.attackVisual : getBasicAttackVisual("monsters", attacker.archetypeId);
  if (hpLost > 0) shown.hit = { targetId: bearer.id, amount: hpLost, sourceId: attacker.id, ...(visual ? { visual } : {}) };
  if (ctx.effectSource) ctx.onArtifactObservation?.({
    source: ctx.effectSource, token: ctx.artifactEventToken, targetId: bearer.id, kind: "damage", hpBefore, hpAfter: bearer.hp, hpLost,
    shieldBefore, shieldAbsorbed: seenShieldAbsorbed, transferred: true,
    brokenArtifactShieldInstanceIds: brokenShieldIds(shieldsBefore),
    hostile: true, outcome: hpLost > 0 ? "damaged" : shieldAbsorbed > 0 ? "absorbed" : "immune", targetSpeed: bearer.speed, magic: ctx.isMagic === true,
  });
}

/** Statuses that turn part of a direct hit back on whoever landed it. Applied straight to HP, never through resolveSkillEffect, so a reflect can never be reflected again. */
function reflectDamage(bearer: Actor, attacker: Actor, damage: number, ctx: ResolveContext): void {
  const percent = bearer.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId).reflectDamagePercent ?? 0), 0);
  applyReflectedDamage(bearer, attacker, damage, percent, ctx, "combat.statusReflectDamage");
}

export function applyReflectedDamage(
  bearer: Actor, attacker: Actor, damage: number, percent: number, ctx: ResolveContext,
  message: "combat.statusReflectDamage" | "combat.reflectDamage",
): void {
  if (percent <= 0 || attacker === bearer || attacker.hp <= 0 || (isCharacter(attacker) && isHeld(attacker))) return;
  const original = Math.round(((damage * percent) / 100) * damageTakenMultiplier(attacker) * (1 + artifactDirectDamageExposure(bearer, attacker) / 100));
  const monsterRiposte = message === "combat.statusReflectDamage" && isCharacter(attacker) && isMonster(bearer);
  const reaction = monsterRiposte ? ctx.artifactIncomingReaction : undefined;
  const reflected = reaction && monsterRiposte ? reaction.mitigate(attacker, original) : original;
  const shieldsBefore = reaction ? attacker.artifactShields?.slice() : undefined;
  const shieldBefore = shieldsBefore && totalArtifactShield(attacker);
  const shieldAbsorbed = absorbArtifactShield(attacker, reflected);
  const seenShieldAbsorbed = shieldsBefore ? shieldBefore! - totalArtifactShield(attacker) : 0;
  let amount = reflected - shieldAbsorbed;
  if (amount <= 0 && (!reaction || shieldAbsorbed <= 0)) return;
  if (amount > 0 && isMonster(attacker) && attacker.shell?.state === "intact") {
    const shield = attacker.activeStatusEffects.find(s => s.shieldRemaining !== undefined)!;
    const absorbed = Math.min(amount, shield.shieldRemaining!);
    ctx.log.push({ text: t("resolver.shieldAbsorbs", { target: nameOf(attacker), shield: statusDisplayName(getStatusEffect(shield.statusEffectId)), amount: absorbed, source: nameOf(bearer) }), kind: "attack" });
    drainShield(attacker, shield, absorbed, { log: ctx.log });
    amount -= absorbed;
    if (amount === 0 && (!reaction || shieldAbsorbed <= 0)) return;
  }
  const hpBefore = attacker.hp;
  attacker.hp = Math.max(0, attacker.hp - amount);
  noteQuartersLost(attacker);
  const hpAfter = attacker.hp;
  const hpLost = hpBefore - hpAfter;
  if (isCharacter(attacker)) noteHpLost(attacker, hpLost);
  if (amount > 0) {
    noteDamageTaken(attacker, bearer.id, hpLost);
    if (hpLost > 0 && isCharacter(attacker) && isMonster(bearer)) noteDirectHit(attacker);
    ctx.log.push({ text: t(message, { attacker: nameOf(attacker), amount, bearer: nameOf(bearer) }), kind: "attack", ...damageReaction(attacker, hpLost, getReactionVisual("reflectDamage"), bearer.id) });
  }
  if (attacker.hp <= 0) reviveIfGuarded(attacker, ctx);
  if (attacker.hp <= 0 && isCharacter(attacker)) attacker.isAlive = false;
  if (attacker.hp <= 0) ctx.log.push({ text: t("resolver.defeated", { target: nameOf(attacker) }), kind: "death" });
  if (reaction && monsterRiposte) reaction.resolved(bearer, {
    target: attacker, hpBefore, hpAfter, hpLost, shieldBefore, shieldAbsorbed: seenShieldAbsorbed, absorbedWhole: hpLost === 0 && shieldAbsorbed > 0,
    brokenArtifactShieldInstanceIds: brokenShieldIds(shieldsBefore),
  });
}

/** Boss bars, then revival statuses, then an ally's save. */
export function reviveIfGuarded(actor: Actor, ctx: ResolveContext): void {
  if (isMonster(actor) && (advanceBar(actor, ctx.log) || actor.hp > 0)) return;
  const guard = isInert(actor) ? undefined : actor.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId).reviveHpPercent);
  if (!guard) {
    if (isCharacter(actor)) catchFall(actor, ctx.log);
    return;
  }
  const def = getStatusEffect(guard.statusEffectId);
  actor.hp = Math.max(1, Math.round((actor.maxHp * def.reviveHpPercent!) / 100));
  actor.activeStatusEffects = actor.activeStatusEffects.filter((s) => s !== guard);
  ctx.log.push({ text: t("resolver.revived", { target: nameOf(actor), status: statusDisplayName(def), hp: actor.hp }), kind: "heal", ...outcome(actor, "heal") });
}

/** A `healOnHitPercent` status heals the bearer for a share of the HP a hit it survived just took. */
function healOnHit(actor: Actor, hpLost: number, ctx: ResolveContext): void {
  if (isInert(actor)) return;
  const percent = actor.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId).healOnHitPercent ?? 0), 0);
  if (percent <= 0) return;
  const before = actor.hp;
  actor.hp = Math.min(actor.maxHp, actor.hp + Math.round(((hpLost * percent) / 100) * healingReceivedMultiplier(actor)));
  if (actor.hp > before) ctx.log.push({ text: t("resolver.heal", { target: nameOf(actor), amount: actor.hp - before }), kind: "heal", ...outcome(actor, "heal") });
}

/** Tracked by object identity: a refresh replaces the entry, so it falls out like a first cast would. */
export function specialStatusSnapshot(actor: Actor): ReadonlySet<ActiveStatusEffect> {
  return new Set(actor.activeStatusEffects.filter((s) => statusCategory(getStatusEffect(s.statusEffectId)) === "special"));
}

function decrementAndMaybeExpire(actor: Actor, active: ActiveStatusEffect, ctx: ResolveContext): void {
  const def = getStatusEffect(active.statusEffectId);
  if (def.trackStackSources) {
    const remaining = (active.stackRemainingTurns ?? Array<number>(active.stacks ?? 1).fill(active.turnsRemaining ?? 1)).map((turns) => turns - 1);
    const updated = { ...active, stackRemainingTurns: remaining, turnsRemaining: Math.max(...remaining, 0) };
    const index = actor.activeStatusEffects.indexOf(active);
    if (index !== -1) actor.activeStatusEffects[index] = updated;
    const expired = remaining.filter((turns) => turns <= 0).length;
    if (expired) removeStatusStacks(actor, active.statusEffectId, expired, ctx, "shortestRemaining");
    const current = actor.activeStatusEffects.find((status) => status.statusEffectId === active.statusEffectId);
    if (current) current.turnsRemaining = Math.max(...(current.stackRemainingTurns ?? [current.turnsRemaining ?? 1]));
    return;
  }
  if (isCharacter(actor)) preserveRankTokens(actor);
  if (active.turnsRemaining === undefined) return;
  active.turnsRemaining -= 1;
  if (active.turnsRemaining <= 0) {
    const def = getStatusEffect(active.statusEffectId);
    if (ctx.detonate && def.detonation) ctx.detonate(actor, active);
    else {
      expireStatusEffect(actor, active, ctx);
      if (def.onTimeout && isActorAlive(actor)) {
        applyStatusEffectToActor(actor, def.onTimeout.statusEffectId, def.onTimeout.durationTurns, ctx);
      }
    }
  }
}

function apportionStackDamage(active: ActiveStatusEffect, weights: number[], totalWeight: number, hpLost: number): PeriodicDamageContribution[] {
  const shares = weights.map((weight, index) => {
    const weighted = hpLost * weight;
    return { index, hpLost: Math.floor(weighted / totalWeight), remainder: weighted % totalWeight };
  });
  const left = hpLost - shares.reduce((sum, share) => sum + share.hpLost, 0);
  for (const share of [...shares].sort((a, b) => b.remainder - a.remainder).slice(0, left)) share.hpLost++;
  return shares.filter((share) => share.hpLost > 0).map(({ index, hpLost: loss }) => ({
    actorId: (active.stackSources ? active.stackSources[index] : active.sourceId) ?? undefined,
    artifactInstanceId: (active.artifactStackOrigins ? active.artifactStackOrigins[index] : active.artifactOriginInstanceId) ?? undefined,
    hpLost: loss,
  }));
}

/** Every over-time effect of one status, once, until the bearer falls; returns the damage it dealt. Adds to `taken` the HP it took off a monster, by whoever inflicted it, Artifacts left out. */
function tickStatusOnce(actor: Actor, active: ActiveStatusEffect, ctx: ResolveContext, taken: Map<Id, number>): number {
  const def = getStatusEffect(active.statusEffectId);
  let dealt = 0;
  const firstTickBonus = active.artifactFirstTickBonus;
  delete active.artifactFirstTickBonus;
  for (const e of def.perTurnEffects) {
    if (!isActorAlive(actor)) break;
    if (e.kind !== "damage" && e.kind !== "heal" && e.kind !== "restoreMp") continue;
    const weights = def.trackStackSources && e.kind === "damage"
      ? Array.from({ length: active.stacks ?? 1 }, (_, index) => (index === 0 ? 100 : def.perStackBonusPercent ?? 0)
        * (100 + (active.artifactStackDamageBonuses?.[index] ?? 0)))
      : undefined;
    const totalWeight = weights?.reduce((sum, weight) => sum + weight, 0) ?? 0;
    let amount = e.amount ?? 0;
    if (e.kind === "damage") {
      if (e.maxHpPercent) amount += (actor.maxHp * e.maxHpPercent) / 100;
      if (weights) amount *= totalWeight / 10_000;
      else {
        if (def.stackable) amount *= 1 + ((active.stacks ?? 1) - 1) * ((def.perStackBonusPercent ?? 0) / 100);
        if (active.artifactStatusDamageBonus !== undefined) amount *= 1 + active.artifactStatusDamageBonus / 100;
      }
      if (firstTickBonus?.damage !== undefined) amount *= 1 + firstTickBonus.damage / 100;
      amount = statusDamageAfterDefense(actor, amount, 0, ctx.floorDepth);
      amount *= vulnerabilityMultiplier(actor, active.statusEffectId);
      if (isCharacter(actor)) amount *= artifactDotReduction(actor);
    }
    const effectToApply = e.kind === "heal" ? statusHealTick(e, active.sourceMagicPower, active.potencyPercent) : { ...e, amount, maxHpPercent: undefined };
    const hpBefore = actor.hp;
    if (effectToApply.kind === "damage") effectToApply.animation = getReactionVisual("damageOverTime", e.animation, def.id);
    const trackedDamage = weights !== undefined;
    const amountDealt = resolveSkillEffect(effectToApply, actor, actor, {
      log: ctx.log, party: ctx.party ?? ctx.gameState?.party, statusEffectName: statusDisplayName(def), statusSourceId: active.sourceId,
      effectSource: { kind: "periodic", actorId: active.sourceId, statusEffectId: def.id, artifactInstanceId: trackedDamage ? undefined : active.artifactOriginInstanceId },
      artifactEventToken: ctx.artifactEventToken, fromConsumable: active.fromConsumable, fromSkillRecovery: active.fromSkillRecovery,
      periodicHealingBonus: firstTickBonus?.heal,
      healingGivenPercent: active.healingGivenPercent,
      ignoreStatusResistance: def.ignoreStatusResistance,
      onArtifactObservation: trackedDamage ? (observation) => {
        if (observation.kind !== "damage") return;
        const contributions = apportionStackDamage(active, weights, totalWeight, observation.hpLost);
        for (const entry of contributions) noteDamageTaken(actor, entry.actorId, entry.hpLost);
        if (observation.outcome === "killed" && isMonster(actor)
          && contributions.length > 0 && contributions.every((entry) => entry.artifactInstanceId !== undefined)) actor.artifactTerminalDeath = true;
        // A fully absorbed tick still needs its sources for shield reactions.
        const periodicContributions = observation.hpLost === 0 && observation.shieldAbsorbed && active.stackSources
          ? active.stackSources.map(id => ({ actorId: id ?? undefined, hpLost: 0 }))
          : contributions;
        ctx.onArtifactObservation?.({ ...observation, periodicContributions });
      } : ctx.onArtifactObservation,
    });
    dealt += amountDealt;
    if (effectToApply.kind === "damage" && isMonster(actor)) {
      // Read from what was dealt: a new HP bar leaves the monster with more HP than it had.
      const hpLost = Math.min(hpBefore, amountDealt);
      const shares = weights ? apportionStackDamage(active, weights, totalWeight, hpLost)
        : [{ actorId: active.sourceId, artifactInstanceId: active.artifactOriginInstanceId, hpLost }];
      for (const share of shares) {
        if (share.actorId && !share.artifactInstanceId) taken.set(share.actorId, (taken.get(share.actorId) ?? 0) + share.hpLost);
      }
    }
    if (!trackedDamage && actor.hp < hpBefore) noteDamageTaken(actor, active.sourceId, hpBefore - actor.hp);
    if (actor.hp < hpBefore) ctx.onDotEffect?.("damage");
    else if (actor.hp > hpBefore) ctx.onDotEffect?.("heal");
  }
  return dealt;
}

function hasStatusFor(target: Actor, requiredId: Id): boolean {
  return target.activeStatusEffects.some((s) => statusSatisfiesRequirement(s.statusEffectId, requiredId));
}

/** Runs every tick `active` still holds at once and ends it. `line` words the one log entry for them. */
export function drainRemaining(
  target: Monster, active: ActiveStatusEffect, ctx: ResolveContext, line: (amount: number, ticks: readonly LogEntry[]) => Partial<LogEntry>,
): number {
  const ticks: LogEntry[] = [];
  let total = 0;
  const taken = new Map<Id, number>();
  for (let i = active.turnsRemaining ?? 0; i > 0 && isActorAlive(target); i--) total += tickStatusOnce(target, active, { ...ctx, log: ticks }, taken);
  target.activeStatusEffects = target.activeStatusEffects.filter((s) => s !== active);
  const hits = ticks.filter((entry) => entry.kind === "attack");
  if (hits[0]) ctx.log.push({ ...hits[0], ...line(total, hits) });
  ctx.log.push(...ticks.filter((entry) => entry.kind !== "attack"));
  drainFromStatuses(taken, active.statusEffectId, ctx);
  return total;
}

/** A hit by `sourceId` sets off every tick its `burstsOnSourceHit` statuses on `target` still hold, and ends them. */
export function burstStatuses(target: Monster, sourceId: Id, ctx: ResolveContext): void {
  for (const active of [...target.activeStatusEffects]) {
    if (active.sourceId !== sourceId || !getStatusEffect(active.statusEffectId).burstsOnSourceHit) continue;
    drainRemaining(target, active, ctx, (amount) => ({ text: t("combat.flameBursts", { target: target.name, amount }) }));
  }
}

function tickCategoryUnconditionally(actor: Actor, category: "dot" | "statMod", ctx: ResolveContext): void {
  for (const active of [...actor.activeStatusEffects]) {
    if (!actor.activeStatusEffects.includes(active)) continue;
    const def = getStatusEffect(active.statusEffectId);
    if (statusCategory(def) !== category) continue;
    if (category === "dot") {
      const taken = new Map<Id, number>();
      tickStatusOnce(actor, active, ctx, taken);
      drainFromStatuses(taken, def.id, ctx);
      if (!isActorAlive(actor)) continue;
    }
    decrementAndMaybeExpire(actor, active, ctx);
  }
}

/** Runs at round start, so a DoT/HoT applied this round first ticks next round. */
export function tickDotEffects(actor: Actor, ctx: ResolveContext): void {
  tickCategoryUnconditionally(actor, "dot", ctx);
}

/** Runs at round end for every combatant, so a fresh stat modifier ticks in the round it was cast. */
export function tickStatModEffects(actor: Actor, ctx: ResolveContext): void {
  tickCategoryUnconditionally(actor, "statMod", ctx);
}

/**
 * Runs right after the actor's own turn, only for statuses in `eligible` (snapshotted before that
 * turn), so a status never ticks on the turn that applied or refreshed it. A self-cast status starts
 * next round; one inflicted on a slower target ticks after that target's turn this round.
 */
export function tickSpecialEffects(actor: Actor, eligible: ReadonlySet<ActiveStatusEffect>, ctx: ResolveContext): void {
  for (const active of [...actor.activeStatusEffects]) {
    const def = getStatusEffect(active.statusEffectId);
    if (statusCategory(def) !== "special") continue;
    if (!eligible.has(active) || !actor.activeStatusEffects.includes(active)) continue;
    decrementAndMaybeExpire(actor, active, ctx);
  }
}
