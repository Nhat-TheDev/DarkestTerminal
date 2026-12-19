import type { SkillEffect, ActiveStatusEffect, LogEntry } from "../types";
import { getBasicAttackVisual, getReactionVisual } from "../data/combatFx";
import { getStatusEffect, statusDisplayName, COMBAT_STAT_LABEL, isInert } from "../data/statusEffects";
import { t } from "../data/strings";
import { BALANCE } from "../data/balanceConfig";
import { ownPassiveRank, passiveFormBonus } from "../data/classes";
import { adjustFear, formatFear, resistedFearGain } from "./survival";
import { breakShell, shellAdjustedDamage } from "./monsterShell";
import { advanceBar } from "./monsterBars";
import { type Actor, isCharacter, isSummon, isMonster, isPlayerSide, isActorAlive, type ResolveContext, clamp, nameOf, noteDamageTaken } from "./actors";
import { damageMultiplierFor, damageTakenMultiplier, withPercentOfCurrent, getCombatStatValue, computeCombatStatDelta, offensiveStatFor, critRolled, critMultiplierOf, mitigatedOffense, statusDamageAfterDefense, raceMultiplierFor, outcome, damageReaction, placedOffense, harmfulStatusCount, lowHpHealBonusPercent, highFearHealBonusPercent, vulnerabilityMultiplier } from "./damageMath";
import { SURVIVAL_STAT_LABEL, applyCombatStatDelta, openWounds, preserveRankTokens, applyStatusEffectToActor, removeStatusEffectFromActor, removeStatusStacks, expireStatusEffect, statusHealTick } from "./statuses";
import { statusCategory } from "./statusRoles";

export { type Actor, isCharacter, isSummon, isMonster, isPlayerSide, isActorAlive, type FearTier, getFearTier, getFearAccuracyPenalty, getFearDamagePenalty, rollLosesControl, ignoresFearEffects, combatFearTier, type ResolveContext, noteDamageTaken } from "./actors";
export { rollHits, damageTakenMultiplier, getCombatStatValue, mitigatedOffense, damageReaction, placedOffense, harmfulStatusCount, highFearHealBonusPercent } from "./damageMath";
export { applyCombatStatDelta, openWounds, preserveRankTokens, applyStatusEffectToActor, removeStatusStacks, expireStatusEffect } from "./statuses";
export { isHelpfulStatusEffect, statDirection, statusRole, statusCategory } from "./statusRoles";

function damageAmount(effect: SkillEffect, source: Actor, target: Actor, ctx: Omit<ResolveContext, "log">, isCrit: boolean): number {
  const isSelfTick = source === target;
  const effectiveDefense = target.defense * (1 - (effect.ignoreDefensePercent ?? 0) / 100);
  const critMultiplier = isCrit ? critMultiplierOf(effect) : 1;
  const stacks = effect.scalesWithStatusStacks
    ? target.activeStatusEffects.find((s) => s.statusEffectId === effect.scalesWithStatusStacks!.statusEffectId)?.stacks ?? 0
    : 0;
  const stackOffenseBonusPercent = effect.scalesWithStatusStacks ? stacks * effect.scalesWithStatusStacks.percentPerStack : 0;
  const debuffOffenseBonusPercent = effect.scalesWithDebuffCount ? harmfulStatusCount(target) * effect.scalesWithDebuffCount.percentPerDebuff : 0;
  const offenseMultiplier = ((effect.offenseMultiplierPercent ?? 100) + stackOffenseBonusPercent + debuffOffenseBonusPercent) / 100;
  const isExecuteTarget =
    !isSelfTick && ctx.executeBonus !== undefined && (ctx.executeHpFraction ?? target.hp / target.maxHp) < ctx.executeBonus.hpPercentThreshold / 100;
  const executeMultiplier = isExecuteTarget && ctx.executeBonus?.bonusDamagePercent ? 1 + ctx.executeBonus.bonusDamagePercent / 100 : 1;
  const executeFlat = isExecuteTarget ? ctx.executeBonus?.bonusDamageFlat ?? 0 : 0;
  const bonusMultiplier = !isSelfTick && ctx.bonusDamagePercent ? 1 + ctx.bonusDamagePercent / 100 : 1;
  const raceMultiplier = raceMultiplierFor(target, effect.damageType ?? "physical");
  const variancePercent = !isSelfTick && ctx.rollDamage ? BALANCE.combat.damageVariancePercent : 0;
  const varianceMultiplier = variancePercent > 0 ? 1 + ((ctx.rollDamage!() * 2 - 1) * variancePercent) / 100 : 1;
  // A varied hit rounds up with the odds of its fraction, so a small hit still moves and the average stays exact.
  const roundDamage = (value: number) => (variancePercent > 0 ? Math.floor(value + ctx.rollDamage!()) : Math.round(value));
  const rawDamage = isSelfTick
    ? Math.round((effect.amount ?? 0) * raceMultiplier)
    : roundDamage(
        ((effect.amount ?? 0) +
          executeFlat +
          mitigatedOffense((ctx.offensiveStatOverride ?? offensiveStatFor(source, ctx.isMagic, effect)) * offenseMultiplier, effectiveDefense)) *
          damageMultiplierFor(source) *
          damageTakenMultiplier(target) *
          critMultiplier *
          executeMultiplier *
          bonusMultiplier *
          raceMultiplier *
          varianceMultiplier
      );
  const isStatusTick = isSelfTick && ctx.statusEffectName !== undefined;
  return shellAdjustedDamage(target, raceMultiplier === 0 ? 0 : Math.max(1, rawDamage), isStatusTick);
}

/** Amount reported by an unapplied direct hit, without rendering a combat log entry. */
export function forecastDamage(effect: SkillEffect, source: Actor, target: Actor, ctx: Omit<ResolveContext, "log"> & { isCrit: boolean }): number {
  if (source === target || effect.kind !== "damage") return 0;
  if (effect.requiresTargetStatusId && !target.activeStatusEffects.some(s => s.statusEffectId === effect.requiresTargetStatusId)) return 0;
  return damageAmount(effect, source, target, ctx, ctx.isCrit);
}

function drainShield(target: Actor, shield: ActiveStatusEffect, absorbed: number, ctx: ResolveContext): void {
  shield.shieldRemaining! -= absorbed;
  if (shield.shieldRemaining! > 0) return;
  expireStatusEffect(target, shield, ctx);
  breakShell(target, { log: ctx.log });
}

export function resolveSkillEffect(effect: SkillEffect, source: Actor, target: Actor, ctx: ResolveContext): number {
  if (isInert(target) && (effect.kind === "heal" || effect.kind === "applyStatusEffect" || effect.kind === "modifyCombatStat" || effect.kind === "removeStatusEffect")) return 0;
  if (effect.requiresTargetStatusId && !target.activeStatusEffects.some((s) => s.statusEffectId === effect.requiresTargetStatusId)) return 0;
  switch (effect.kind) {
    case "damage": {
      const isSelfTick = source === target;
      const isCrit = !isSelfTick && critRolled(ctx);
      const finalDamage = damageAmount(effect, source, target, ctx, isCrit);
      const critMark = isCrit ? { crit: true as const } : {};
      const basicAttack = !isCharacter(source) && !ctx.skillName && !ctx.statusEffectName;
      const visual = effect.animation !== undefined ? effect.animation : ctx.attackVisual !== undefined ? ctx.attackVisual : basicAttack
        ? getBasicAttackVisual(isSummon(source) ? "summons" : "monsters", source.archetypeId)
        : null;
      const hitSource = effect.animation !== undefined || ctx.attackVisual !== undefined || basicAttack ? { sourceId: source.id, ...(visual ? { visual } : {}) } : {};
      if (ctx.unapplied && !isSelfTick) {
        const overkillKey = ctx.skillName ? (isCrit ? "resolver.overkillWithSkillCrit" : "resolver.overkillWithSkill") : isCrit ? "resolver.overkillCrit" : "resolver.overkill";
        const text = t(overkillKey, { target: nameOf(target), amount: finalDamage, source: nameOf(source), skill: ctx.skillName ?? "" });
        ctx.log.push({ text, kind: "attack", hit: { targetId: target.id, amount: finalDamage, overkill: finalDamage, ...critMark, ...hitSource } });
        return 0;
      }
      const shellLog: LogEntry[] = [];
      const shield = isSelfTick ? undefined : target.activeStatusEffects.find((s) => s.shieldRemaining !== undefined);
      const absorbed = shield ? Math.min(shield.shieldRemaining!, finalDamage) : 0;
      const dealt = finalDamage - absorbed;
      if (shield && absorbed > 0) {
        if (ctx.shieldAbsorbed) ctx.shieldAbsorbed.total += absorbed;
        const wholeHit = dealt === 0 ? { hit: { targetId: target.id, amount: absorbed, overkill: absorbed, ...critMark, ...hitSource } } : {};
        ctx.log.push({ text: t("resolver.shieldAbsorbs", { target: nameOf(target), shield: statusDisplayName(getStatusEffect(shield.statusEffectId)), amount: absorbed, source: nameOf(source) }), kind: "attack", ...wholeHit });
        drainShield(target, shield, absorbed, isMonster(target) && target.shell ? { log: shellLog } : ctx);
      }
      const hpBefore = target.hp;
      target.hp = Math.max(0, target.hp - dealt);
      const sourceLabel = isSelfTick && ctx.statusEffectName ? ctx.statusEffectName : nameOf(source);
      const damageText =
        !isSelfTick && ctx.skillName
          ? t(isCrit ? "resolver.damageWithSkillCrit" : "resolver.damageWithSkill", { target: nameOf(target), amount: dealt, source: sourceLabel, skill: ctx.skillName })
          : t(isCrit ? "resolver.damageCrit" : "resolver.damage", { target: nameOf(target), amount: dealt, source: sourceLabel });
      const hpLost = hpBefore - target.hp;
      noteDamageTaken(target, isSelfTick ? ctx.statusSourceId : source.id, hpLost);
      const overkill = dealt - hpLost;
      const hit = !isSelfTick && hpLost > 0 ? { hit: { targetId: target.id, amount: dealt, ...(overkill > 0 ? { overkill } : {}), ...critMark, ...hitSource } } : {};
      if (absorbed === 0 || dealt > 0) ctx.log.push({ text: damageText, kind: "attack", ...hit, ...(isSelfTick ? damageReaction(target, hpLost, effect.animation ?? null, ctx.statusSourceId) : {}) });
      ctx.log.push(...shellLog);
      if (!isSelfTick && finalDamage > 0 && target.hp > 0) openWounds(target, source, ctx, effect.ignoreDefensePercent ?? 0);
      if (target.hp <= 0) reviveIfGuarded(target, ctx);
      if (target.hp <= 0 && isCharacter(target)) target.isAlive = false;
      if (target.hp <= 0) ctx.log.push({ text: t("resolver.defeated", { target: nameOf(target) }), kind: "death" });
      else if (!isSelfTick && hpLost > 0) healOnHit(target, hpLost, ctx);
      if (!isSelfTick && finalDamage > 0 && target.hp > 0) {
        for (const active of [...target.activeStatusEffects]) if (getStatusEffect(active.statusEffectId).removeOnDirectHit) expireStatusEffect(target, active, ctx);
      }
      if (!isSelfTick && !ctx.noReflect && dealt > 0) reflectDamage(target, source, dealt, ctx);
      if (shield && absorbed > 0 && !ctx.noReflect && isCharacter(target) && isMonster(source) && isActorAlive(source)) {
        const def = getStatusEffect(shield.statusEffectId);
        const blast = def.shield?.onAbsorb;
        if (blast) resolveSkillEffect({ kind: "damage", ...blast }, target, source, {
          log: ctx.log, party: ctx.party, skillName: statusDisplayName(def), noReflect: true,
        });
      }
      if (!isSelfTick && effect.lifestealPercent && isActorAlive(source) && !isInert(source)) {
        const healed = Math.min(source.maxHp - source.hp, Math.round(dealt * (effect.lifestealPercent / 100)));
        if (healed > 0) {
          source.hp += healed;
          ctx.log.push({ text: t("resolver.heal", { target: nameOf(source), amount: healed }), kind: "heal", ...outcome(source, "heal", source.id) });
        }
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
      target.hp = Math.min(target.maxHp, target.hp + Math.round((baseHeal + healPower) * passiveHealBoost * lowHpBoost * highFearBoost * critMultiplier));
      const healed = target.hp - before;
      ctx.log.push({ text: t(crit ? "resolver.healCrit" : "resolver.heal", { target: nameOf(target), amount: healed }), kind: "heal", ...(crit ? { healCritOf: target.id } : {}), ...(healed > 0 || ctx.showHealAtFullHp ? outcome(target, "heal", source.id, effect.animation) : {}) });
      return healed;
    }
    case "restoreMp": {
      if (!isCharacter(target)) return 0;
      const before = target.mp;
      target.mp = Math.min(target.maxMp, target.mp + (effect.amount ?? 0));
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
      for (const id of [effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? [])]) {
        const def = getStatusEffect(id);
        let pulsed = false;
        if (effect.healOnApply && id === effect.statusEffectId && isActorAlive(target)) {
          for (const tick of def.perTurnEffects) {
            if (tick.kind !== "heal") continue;
            const heal = statusHealTick(tick, casterMagicPower, ctx.potencyPercent);
            resolveSkillEffect({ ...heal, animation: pulsed ? null : effect.animation }, source, target, { log: ctx.log, showHealAtFullHp: !pulsed });
            pulsed = true;
          }
        }
        // The opening pulse and the status landing are one beat, not two animations.
        const duration = def.shield?.endsWithOverlay && isCharacter(target) ? target.form?.overlay?.turnsRemaining : effect.durationTurns;
        applyStatusEffectToActor(target, id, duration, { ...ctx, animation: pulsed ? null : effect.animation, shieldBoostPercent: ctx.castByOwnClassSkill && isCharacter(source) ? passiveFormBonus(source)?.healBoostPercent : undefined }, magnitudeOverride, linkedSummonId, casterMagicPower, effect.onHitDurationTurns, landedOf, source.id, placedOffense(id, source, effect, ctx), def.shield ? getCombatStatValue(source, def.shield.stat) : undefined);
      }
      return 0;
    }
    case "removeStatusEffect": {
      ctx = { ...ctx, animation: effect.animation, removalVisuals: ctx.removalVisuals ?? true };
      if (effect.removesHarmfulDots) {
        for (const active of [...target.activeStatusEffects]) {
          const def = getStatusEffect(active.statusEffectId);
          if (def.perTurnEffects.some((e) => e.kind === "damage")) expireStatusEffect(target, active, ctx);
        }
      } else if (effect.stacks !== undefined && effect.statusEffectId) removeStatusStacks(target, effect.statusEffectId, effect.stacks, ctx);
      else removeStatusEffectFromActor(target, effect.statusEffectId, ctx);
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
      const gain = amount > 0 ? resistedFearGain(target, amount, ctx.faith ?? BALANCE.faith.initial) : amount;
      const delta = adjustFear(target, amount > 0 && ctx.absorbFearGain ? ctx.absorbFearGain(target, gain) : gain);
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

/** Statuses that turn part of a direct hit back on whoever landed it. Applied straight to HP, never through resolveSkillEffect, so a reflect can never be reflected again. */
function reflectDamage(bearer: Actor, attacker: Actor, damage: number, ctx: ResolveContext): void {
  const percent = bearer.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId).reflectDamagePercent ?? 0), 0) + passiveReflectPercent(bearer);
  applyReflectedDamage(bearer, attacker, damage, percent, ctx, "combat.statusReflectDamage");
}

export function applyReflectedDamage(
  bearer: Actor, attacker: Actor, damage: number, percent: number, ctx: ResolveContext,
  message: "combat.statusReflectDamage" | "combat.reflectDamage",
): void {
  if (percent <= 0 || attacker === bearer || attacker.hp <= 0) return;
  let amount = Math.round(((damage * percent) / 100) * damageTakenMultiplier(attacker));
  if (amount <= 0) return;
  if (isMonster(attacker) && attacker.shell?.state === "intact") {
    const shield = attacker.activeStatusEffects.find(s => s.shieldRemaining !== undefined)!;
    const absorbed = Math.min(amount, shield.shieldRemaining!);
    ctx.log.push({ text: t("resolver.shieldAbsorbs", { target: nameOf(attacker), shield: statusDisplayName(getStatusEffect(shield.statusEffectId)), amount: absorbed, source: nameOf(bearer) }), kind: "attack" });
    drainShield(attacker, shield, absorbed, { log: ctx.log });
    amount -= absorbed;
    if (amount === 0) return;
  }
  const hpBefore = attacker.hp;
  attacker.hp = Math.max(0, attacker.hp - amount);
  noteDamageTaken(attacker, bearer.id, hpBefore - attacker.hp);
  ctx.log.push({ text: t(message, { attacker: nameOf(attacker), amount, bearer: nameOf(bearer) }), kind: "attack", ...damageReaction(attacker, hpBefore - attacker.hp, getReactionVisual("reflectDamage"), bearer.id) });
  if (attacker.hp <= 0) reviveIfGuarded(attacker, ctx);
  if (attacker.hp <= 0 && isCharacter(attacker)) attacker.isAlive = false;
  if (attacker.hp <= 0) ctx.log.push({ text: t("resolver.defeated", { target: nameOf(attacker) }), kind: "death" });
}

/** Boss bars and revival statuses resolve before once-per-floor passive recovery. */
export function reviveIfGuarded(actor: Actor, ctx: ResolveContext): void {
  if (isMonster(actor) && advanceBar(actor)) return;
  const guard = isInert(actor) ? undefined : actor.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId).reviveHpPercent);
  if (!guard) {
    if (!isCharacter(actor) || actor.deathSaveUsed) return;
    const save = ownPassiveRank(actor)?.deathSave;
    if (!save) return;
    if (getStatusEffect(save.stunStatusId).inert && !(ctx.party ?? ctx.gameState?.party)?.some((ally) => ally.id !== actor.id && ally.isAlive && ally.hp > 0)) return;
    const previous = actor.activeStatusEffects.find((s) => s.statusEffectId === save.stunStatusId);
    if (previous && getStatusEffect(save.stunStatusId).inert) expireStatusEffect(actor, previous, { log: [] });
    actor.deathSaveUsed = true;
    actor.hp = Math.max(1, Math.round(actor.maxHp * save.hpPercent / 100));
    actor.isAlive = true;
    ctx.log.push({ text: t("combat.passiveDeathSave", { actor: actor.name, hp: actor.hp }), kind: "heal", ...outcome(actor, "heal") });
    applyStatusEffectToActor(actor, save.stunStatusId, save.stunTurns, ctx);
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
  actor.hp = Math.min(actor.maxHp, actor.hp + Math.round((hpLost * percent) / 100));
  if (actor.hp > before) ctx.log.push({ text: t("resolver.heal", { target: nameOf(actor), amount: actor.hp - before }), kind: "heal", ...outcome(actor, "heal") });
}

/** A reflect passive (the Paladin's) — a share of every direct hit taken goes back to the attacker, unlocked at level 5/20/35. */
function passiveReflectPercent(bearer: Actor): number {
  if (!isCharacter(bearer)) return 0;
  return ownPassiveRank(bearer)?.reflectPercent ?? 0;
}

/** Tracked by object identity: a refresh replaces the entry, so it falls out like a first cast would. */
export function specialStatusSnapshot(actor: Actor): ReadonlySet<ActiveStatusEffect> {
  return new Set(actor.activeStatusEffects.filter((s) => statusCategory(getStatusEffect(s.statusEffectId)) === "special"));
}

function decrementAndMaybeExpire(actor: Actor, active: ActiveStatusEffect, ctx: ResolveContext): void {
  if (isCharacter(actor)) preserveRankTokens(actor);
  if (active.turnsRemaining === undefined) return;
  active.turnsRemaining -= 1;
  if (active.turnsRemaining <= 0) {
    if (ctx.detonate && getStatusEffect(active.statusEffectId).detonation) ctx.detonate(actor, active);
    else expireStatusEffect(actor, active, ctx);
  }
}

function tickCategoryUnconditionally(actor: Actor, category: "dot" | "statMod", ctx: ResolveContext): void {
  for (const active of [...actor.activeStatusEffects]) {
    if (!actor.activeStatusEffects.includes(active)) continue;
    const def = getStatusEffect(active.statusEffectId);
    if (statusCategory(def) !== category) continue;
    if (category === "dot") {
      for (const e of def.perTurnEffects) {
        if (e.kind !== "damage" && e.kind !== "heal" && e.kind !== "restoreMp") continue;
        let amount = e.amount ?? 0;
        if (e.kind === "damage") {
          if (e.maxHpPercent) amount += (actor.maxHp * e.maxHpPercent) / 100;
          if (def.stackable) amount *= 1 + ((active.stacks ?? 1) - 1) * ((def.perStackBonusPercent ?? 0) / 100);
          amount = statusDamageAfterDefense(actor, amount);
          amount *= vulnerabilityMultiplier(actor, active.statusEffectId);
        }
        const effectToApply = e.kind === "heal" ? statusHealTick(e, active.sourceMagicPower, active.potencyPercent) : { ...e, amount, maxHpPercent: undefined };
        const hpBefore = actor.hp;
        if (effectToApply.kind === "damage") effectToApply.animation = getReactionVisual("damageOverTime", e.animation, def.id);
        resolveSkillEffect(effectToApply, actor, actor, { log: ctx.log, party: ctx.party ?? ctx.gameState?.party, statusEffectName: statusDisplayName(def), statusSourceId: active.sourceId });
        if (actor.hp < hpBefore) ctx.onDotEffect?.("damage");
        else if (actor.hp > hpBefore) ctx.onDotEffect?.("heal");
      }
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
