import type { Character, Monster, Summon, SkillEffect, CombatStat, SurvivalStats, ActiveStatusEffect, LogEntry, StatusEffectDefinition, GameState, DamageType, Id } from "../types";
import { COMBAT_FX, getBasicAttackVisual, getStatusVisual, getReactionVisual } from "../data/combatFx";
import { getStatusEffect, statusDisplayName, statusSatisfiesRequirement, statusFamilyOf, rankLevelOf, COMBAT_STAT_LABEL, isInert } from "../data/statusEffects";
import { t } from "../data/strings";
import { BALANCE } from "../data/balanceConfig";
import { resolveRaceProfile } from "../data/monsterRaces";
import { getClass, ownPassiveRank, passiveFormBonus, passiveRankDef } from "../data/classes";
import { activeStatusCombatStatSum } from "./party";
import { adjustFear, formatFear, resistedFearGain } from "./survival";
import { noteShellHit, shellAdjustedDamage } from "./monsterShell";
import { advanceBar } from "./monsterBars";

export function isHelpfulStatusEffect(def: StatusEffectDefinition): boolean {
  if (def.harmful) return false;
  if (def.stuns || def.inert || def.vulnerableTo || def.accuracyPenaltyPercent) return false;
  if (def.perTurnEffects.some((e) => e.kind === "damage")) return false;
  if (def.perTurnEffects.some((e) => e.kind === "modifyCombatStat" && statDirection(e) < 0)) return false;
  return true;
}

/** Sign of `amount`, or of `minPercent` when `amount` is 0. */
export function statDirection(effect: { amount?: number; minPercent?: number }): number {
  return Math.sign(effect.amount ?? 0) || Math.sign(effect.minPercent ?? 0);
}

export type StatusRole = "buff" | "debuff" | "heal";

export function statusRole(def: StatusEffectDefinition): StatusRole | null {
  const statChanges = def.perTurnEffects.filter((e) => e.kind === "modifyCombatStat");
  if (statChanges.length > 0) return statChanges.some((e) => statDirection(e) < 0) ? "debuff" : "buff";
  if (def.stuns || def.inert || def.accuracyPenaltyPercent) return "debuff";
  if (def.dodgePercent) return "buff";
  if (def.perTurnEffects.some((e) => e.kind === "heal" || e.kind === "restoreMp")) return "heal";
  return null;
}

export type StatusCategory = "dot" | "statMod" | "special";

export function statusCategory(def: StatusEffectDefinition): StatusCategory {
  if (def.tickCategory) return def.tickCategory;
  if (def.perTurnEffects.some((e) => e.kind === "damage" || e.kind === "heal" || e.kind === "restoreMp")) return "dot";
  if (def.perTurnEffects.some((e) => e.kind === "modifyCombatStat")) return "statMod";
  return "special";
}

const SURVIVAL_STAT_LABEL: Record<keyof SurvivalStats, string> = {
  fear: t("resolver.statLabelFear"),
};

export type Actor = Character | Monster | Summon;

export function isCharacter(actor: Actor): actor is Character {
  return "classId" in actor;
}

export function isSummon(actor: Actor): actor is Summon {
  return "ownerId" in actor;
}

export function isMonster(actor: Actor): actor is Monster {
  return "archetypeId" in actor && !isSummon(actor);
}

/** Use for side checks; `isCharacter` is only for what real characters alone have (MP, fear, abilities, skill ranks). */
export function isPlayerSide(actor: Actor): boolean {
  return isCharacter(actor) || isSummon(actor);
}

export function isActorAlive(actor: Actor): boolean {
  return isCharacter(actor) ? actor.isAlive && actor.hp > 0 : actor.hp > 0;
}

export type FearTier = 1 | 2 | 3 | 4;

export function getFearTier(fear: number): FearTier {
  const [tier2, tier3, tier4] = BALANCE.combat.fearTierThresholds;
  if (fear >= tier4) return 4;
  if (fear >= tier3) return 3;
  if (fear >= tier2) return 2;
  return 1;
}

export function getFearAccuracyPenalty(tier: FearTier): number {
  return BALANCE.combat.fearAccuracyPenaltyByTier[tier - 1]!;
}

export function getFearDamagePenalty(tier: FearTier): number {
  return BALANCE.combat.fearDamagePenaltyByTier[tier - 1]!;
}

export function rollLosesControl(fear: number, roll: () => number): boolean {
  return getFearTier(fear) === 4 && roll() < BALANCE.combat.fearLoseControlChance;
}

/** Paladin's passive — fear still builds on the bearer, but none of its combat penalties apply. */
export function ignoresFearEffects(actor: Actor): boolean {
  return isCharacter(actor) && passiveRankDef(getClass(actor.classId).passiveSkill, actor.level) !== null && getClass(actor.classId).passiveSkill.ignoresFearEffects === true;
}

/** The fear tier whose combat penalties apply to `actor`: its own, or the calmest one if it ignores fear. */
export function combatFearTier(actor: Character): FearTier {
  return ignoresFearEffects(actor) ? 1 : getFearTier(actor.survival.fear);
}

function statusAccuracyPenaltyPercent(source: Actor): number {
  let total = 0;
  for (const active of source.activeStatusEffects) {
    const def = getStatusEffect(active.statusEffectId);
    if (def.accuracyPenaltyPercent) total += def.accuracyPenaltyPercent;
  }
  return total;
}

export function rollHits(source: Actor, roll: () => number): boolean {
  const fearPenalty = isCharacter(source) ? getFearAccuracyPenalty(combatFearTier(source)) : 0;
  const penalty = Math.min(1, fearPenalty + statusAccuracyPenaltyPercent(source) / 100);
  return roll() >= penalty;
}

function damageMultiplierFor(source: Actor): number {
  if (!isCharacter(source)) return 1;
  return 1 - getFearDamagePenalty(combatFearTier(source));
}

export function damageTakenMultiplier(target: Actor): number {
  return 1 + target.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId).damageTakenPercent ?? 0), 0) / 100;
}

function withPercentOfCurrent(effect: SkillEffect, current: number): number {
  const amount = effect.amount ?? 0;
  return amount + Math.sign(amount) * current * ((effect.percentOfCurrent ?? 0) / 100);
}

function applyCombatStatDelta(actor: Actor, stat: CombatStat, amount: number): void {
  if (stat === "aggro") {
    // Monsters have no aggro or magicPower field, so the change is dropped for them.
    if (isCharacter(actor) || isSummon(actor)) actor.aggro += amount;
    return;
  }
  if (stat === "magicPower") {
    if (isCharacter(actor) || isSummon(actor)) actor.magicPower += amount;
    return;
  }
  if (stat === "maxHp") {
    // Gaining max HP raises HP by the same amount (a fallen actor stays at 0); losing it only clamps.
    actor.maxHp += amount;
    actor.hp = amount > 0 ? (actor.hp > 0 && !isInert(actor) ? actor.hp + amount : actor.hp) : Math.min(actor.hp, actor.maxHp);
    return;
  }
  actor[stat] += amount;
}

function applyProfileDeltas(actor: Actor, active: ActiveStatusEffect, sign: 1 | -1): void {
  const amounts = active.profileAmounts!;
  for (const stat of Object.keys(amounts) as CombatStat[]) {
    const delta = amounts[stat]!;
    if (stat !== "maxHp") {
      applyCombatStatDelta(actor, stat, sign * delta);
      continue;
    }
    const oldMax = actor.maxHp;
    const hpBefore = actor.hp;
    actor.maxHp = Math.max(1, oldMax + sign * delta);
    if (actor.hp <= 0 || oldMax <= 0) continue;
    if (sign === 1) {
      const numerator = actor.hp * actor.maxHp;
      actor.hp = Math.max(1, Math.round(numerator / oldMax));
      const remainder = numerator - actor.hp * oldMax;
      if (remainder !== 0) {
        active.profileHpRemainder = remainder;
        active.profileHpAtShift = actor.hp;
      }
    } else {
      const remainder = actor.hp === active.profileHpAtShift ? active.profileHpRemainder ?? 0 : 0;
      const numerator = actor.hp * actor.maxHp + remainder;
      actor.hp = Math.min(actor.maxHp, Math.max(1, Math.floor(numerator / oldMax)));
    }
    if (isInert(actor)) actor.hp = Math.min(actor.hp, hpBefore);
  }
}

/** Read before any delta of the status lands; the bearer's current statuses are not copied into the form. */
function computeProfileAmounts(actor: Actor, profile: NonNullable<StatusEffectDefinition["statProfile"]>, bonusMaxHpPercent: number): Partial<Record<CombatStat, number>> {
  const base = (stat: CombatStat) => getCombatStatValue(actor, stat) - activeStatusCombatStatSum(actor, stat);
  const amounts: Partial<Record<CombatStat, number>> = {};
  const percents = { ...profile.percent };
  if (bonusMaxHpPercent) percents.maxHp = (percents.maxHp ?? 100) + bonusMaxHpPercent;
  for (const [stat, percent] of Object.entries(percents) as [CombatStat, number][]) {
    amounts[stat] = Math.round((base(stat) * percent) / 100) - base(stat);
  }
  for (const gain of profile.gains ?? []) amounts[gain.to] = (amounts[gain.to] ?? 0) + Math.round((base(gain.from) * gain.percent) / 100);
  if (amounts.maxHp !== undefined) amounts.maxHp = Math.max(1 - actor.maxHp, amounts.maxHp);
  for (const stat of Object.keys(amounts) as CombatStat[]) if (amounts[stat] === 0) delete amounts[stat];
  return amounts;
}

function getCombatStatValue(actor: Actor, stat: CombatStat): number {
  if (stat === "aggro") return isCharacter(actor) || isSummon(actor) ? actor.aggro : 0;
  if (stat === "magicPower") return isCharacter(actor) || isSummon(actor) ? actor.magicPower : 0;
  return actor[stat];
}

/** `amount`, unless `minPercent` of the stat (read before this delta lands) has the larger magnitude. */
function computeCombatStatDelta(actor: Actor, effect: SkillEffect): number {
  const amount = effect.amount ?? 0;
  if (!effect.minPercent || !effect.combatStat) return amount;
  const floor = Math.round((getCombatStatValue(actor, effect.combatStat) * effect.minPercent) / 100);
  return Math.abs(floor) > Math.abs(amount) ? floor : amount;
}

export interface ResolveContext {
  log: LogEntry[];
  party?: readonly Character[];
  attackVisual?: string | null;
  animation?: string | null;
  removalVisuals?: boolean;
  statusEffectName?: string;
  statusSourceId?: Id;
  skillName?: string;
  isMagic?: boolean;
  /** Required for a `modifyStat` on satiety, which is party-wide. */
  gameState?: GameState;
  /** The party's Faith, which scales a fear gain. */
  faith?: number;
  /** Takes a fear gain after resistance and returns the part that lands. */
  absorbFearGain?: (character: Character, gain: number) => number;
  /** An immediate heal-over-time pulse shows its cast animation even at full HP. */
  showHealAtFullHp?: boolean;
  /** The caller's own crit roll. Undefined with `rollDamage` set: the base crit chance is rolled here. */
  isCrit?: boolean;
  executeBonus?: { hpPercentThreshold: number; bonusDamagePercent?: number; bonusDamageFlat?: number };
  bonusDamagePercent?: number;
  /** Replaces the source's live attack/magicPower as the stat `offenseMultiplierPercent` scales. */
  offensiveStatOverride?: number;
  /** The effect came from the source's own class skill; only these heals get the Acolyte passive boost. */
  castByOwnClassSkill?: boolean;
  /** A shield status placed with this context is this percent larger. */
  shieldBoostPercent?: number;
  /** For a `linksToCasterSummon` status: the summon whose departure expires it. */
  linkedSummonId?: Id;
  /** Called per over-time effect that actually moved the bearer's HP. */
  onDotEffect?: (kind: "damage" | "heal") => void;
  /** Uniform [0, 1) draw for a direct hit or heal (crit, then variance and its rounding). Absent for over-time ticks: no crit, no variance. */
  rollDamage?: () => number;
  /** A multi-hit follow-up after the target fell: rolled and logged as overkill, but nothing is dealt. */
  unapplied?: true;
  /** HP share (0-1) tested against `executeBonus` instead of current HP; an `unapplied` hit passes the share before the felling hit. */
  executeHpFraction?: number;
  /** A status this effect applies is scaled by this percent (100 = unchanged). */
  potencyPercent?: number;
  /** Sets off a detonating status that ran out, in place of a silent expiry. */
  detonate?: (bearer: Actor, active: ActiveStatusEffect) => void;
  /** A device blast: the hit is not turned back on its source by a reflect. */
  noReflect?: boolean;
  /** Adds up the damage a shield soaked from the direct hits resolved with this context. */
  shieldAbsorbed?: { total: number };
}

function offensiveStatFor(source: Actor, isMagic: boolean | undefined, effect: SkillEffect): number {
  if (effect.scalesWithAttackAndMagic && (isCharacter(source) || isSummon(source))) return source.attack + source.magicPower;
  if (isMagic && (isCharacter(source) || isSummon(source))) return source.magicPower;
  return source.attack;
}

/** Draws only when `rollDamage` is passed, so an over-time tick never crits. */
function critRolled(ctx: ResolveContext): boolean {
  if (ctx.isCrit !== undefined) return ctx.isCrit;
  const chance = BALANCE.combat.baseCritChancePercent / 100;
  return ctx.rollDamage !== undefined && chance > 0 && ctx.rollDamage() < chance;
}

function critMultiplierOf(effect: SkillEffect): number {
  return (effect.critMultiplierPercent ?? BALANCE.combat.defaultCritMultiplierPercent) / 100;
}

export function mitigatedOffense(off: number, def: number): number {
  return off - off * (def / (BALANCE.combat.defenseMitigationX + def)) - def / BALANCE.combat.defenseMitigationY;
}

/** A monster's defense, at its tier's share, blunts damage a status deals it; anyone else takes it whole. */
function statusDamageAfterDefense(actor: Actor, amount: number, ignoreDefensePercent = 0): number {
  if (!isMonster(actor)) return amount;
  const defense = actor.defense * (1 - ignoreDefensePercent / 100);
  return mitigatedOffense(amount, (defense * BALANCE.combat.statusDamageDefensePercentByTier[actor.tier]) / 100);
}

function raceMultiplierFor(target: Actor, damageType: DamageType): number {
  if (!isMonster(target)) return 1;
  const profile = resolveRaceProfile(target.race, target.subRace, target.traitIds ?? []);
  const resist = profile.resistPercent[damageType];
  const statusWeak = target.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId).weakPercent?.[damageType] ?? 0), 0);
  const weak = clamp(profile.weakPercent[damageType] + statusWeak, 0, 100);
  return (1 - resist / 100) * (1 + weak / 100);
}

function outcome(actor: Actor, kind: keyof typeof COMBAT_FX.outcomes, sourceId?: Id, visual: string | null = COMBAT_FX.outcomes[kind]): Pick<LogEntry, "effect"> {
  if (visual === null) return {};
  return { effect: { targetId: actor.id, ...(sourceId ? { sourceId } : {}), visual } };
}

export function damageReaction(actor: Actor, damage: number, visual: string | null, sourceId?: Id): Pick<LogEntry, "effect"> {
  return damage > 0 && visual ? { effect: { targetId: actor.id, ...(sourceId ? { sourceId } : {}), visual, damage } } : {};
}

export function resolveSkillEffect(effect: SkillEffect, source: Actor, target: Actor, ctx: ResolveContext): number {
  if (isInert(target) && (effect.kind === "heal" || effect.kind === "applyStatusEffect" || effect.kind === "modifyCombatStat" || effect.kind === "removeStatusEffect")) return 0;
  if (effect.requiresTargetStatusId && !target.activeStatusEffects.some((s) => s.statusEffectId === effect.requiresTargetStatusId)) return 0;
  switch (effect.kind) {
    case "damage": {
      const isSelfTick = source === target;
      const effectiveDefense = target.defense * (1 - (effect.ignoreDefensePercent ?? 0) / 100);
      const isCrit = !isSelfTick && critRolled(ctx);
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
      const finalDamage = shellAdjustedDamage(target, raceMultiplier === 0 ? 0 : Math.max(1, rawDamage), isStatusTick);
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
      const shield = isSelfTick ? undefined : target.activeStatusEffects.find((s) => s.shieldRemaining !== undefined);
      const absorbed = shield ? Math.min(shield.shieldRemaining!, finalDamage) : 0;
      const dealt = finalDamage - absorbed;
      if (shield && absorbed > 0) {
        shield.shieldRemaining! -= absorbed;
        if (ctx.shieldAbsorbed) ctx.shieldAbsorbed.total += absorbed;
        const wholeHit = dealt === 0 ? { hit: { targetId: target.id, amount: absorbed, overkill: absorbed, ...critMark, ...hitSource } } : {};
        ctx.log.push({ text: t("resolver.shieldAbsorbs", { target: nameOf(target), shield: statusDisplayName(getStatusEffect(shield.statusEffectId)), amount: absorbed, source: nameOf(source) }), kind: "attack", ...wholeHit });
        if (shield.shieldRemaining! <= 0) expireStatusEffect(target, shield, ctx);
      }
      const hpBefore = target.hp;
      target.hp = Math.max(0, target.hp - dealt);
      const shellLog: LogEntry[] = [];
      if (!isSelfTick) noteShellHit(target, { ...ctx, log: shellLog });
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
        applyStatusEffectToActor(target, id, effect.durationTurns, { ...ctx, animation: pulsed ? null : effect.animation, shieldBoostPercent: ctx.castByOwnClassSkill && isCharacter(source) ? passiveFormBonus(source)?.healBoostPercent : undefined }, magnitudeOverride, linkedSummonId, casterMagicPower, effect.onHitDurationTurns, landedOf, source.id, placedOffense(id, source, effect, ctx), def.shield ? getCombatStatValue(source, def.shield.stat) : undefined);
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
    case "shiftForm": {
      // Intercepted by `applySkillEffects` (combat.ts), which has the CombatState to register or run it.
      return 0;
    }
  }
}

/** Each `woundOnHit` status on a bearer that survived a direct hit tears it for more, the more so the lower its HP; the hit's own defense ignore carries over. */
export function openWounds(bearer: Actor, attacker: Actor, ctx: ResolveContext, ignoreDefensePercent: number): void {
  for (const active of bearer.activeStatusEffects) {
    const def = getStatusEffect(active.statusEffectId);
    const wound = def.woundOnHit;
    if (!wound || bearer.hp <= 0) continue;
    const progress = Math.min(1, Math.max(0, (1 - bearer.hp / bearer.maxHp) / (1 - wound.fullAtHpPercent / 100)));
    const percent = wound.minMaxHpPercent + (wound.maxMaxHpPercent - wound.minMaxHpPercent) * progress;
    const raceMultiplier = raceMultiplierFor(bearer, wound.damageType);
    const raw = raceMultiplier === 0 ? 0 : Math.max(1, Math.round(statusDamageAfterDefense(bearer, wound.amount + (bearer.maxHp * percent) / 100, ignoreDefensePercent) * raceMultiplier));
    const amount = shellAdjustedDamage(bearer, raw, true);
    if (amount <= 0) continue;
    const hpBefore = bearer.hp;
    bearer.hp = Math.max(0, bearer.hp - amount);
    noteDamageTaken(bearer, attacker.id, hpBefore - bearer.hp);
    ctx.log.push({ text: t("resolver.woundOnHit", { target: nameOf(bearer), status: statusDisplayName(def), amount }), kind: "attack", ...damageReaction(bearer, hpBefore - bearer.hp, getReactionVisual("woundOnHit", wound.animation), attacker.id) });
  }
}

/** Statuses that turn part of a direct hit back on whoever landed it. Applied straight to HP, never through resolveSkillEffect, so a reflect can never be reflected again. */
function reflectDamage(bearer: Actor, attacker: Actor, damage: number, ctx: ResolveContext): void {
  const percent = bearer.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId).reflectDamagePercent ?? 0), 0) + passiveReflectPercent(bearer);
  if (percent <= 0 || attacker === bearer) return;
  const amount = Math.round(((damage * percent) / 100) * damageTakenMultiplier(attacker));
  if (amount <= 0) return;
  const hpBefore = attacker.hp;
  attacker.hp = Math.max(0, attacker.hp - amount);
  noteDamageTaken(attacker, bearer.id, hpBefore - attacker.hp);
  ctx.log.push({ text: t("combat.statusReflectDamage", { attacker: nameOf(attacker), amount, bearer: nameOf(bearer) }), kind: "attack", ...damageReaction(attacker, hpBefore - attacker.hp, getReactionVisual("reflectDamage"), bearer.id) });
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

/** The offense a detonating or stepping status freezes when placed; undefined for any other status. */
export function placedOffense(statusEffectId: string, source: Actor, effect: SkillEffect, ctx: ResolveContext): number | undefined {
  const def = getStatusEffect(statusEffectId);
  const trigger = def.detonation ?? def.stepTrigger;
  return trigger ? (ctx.offensiveStatOverride ?? offensiveStatFor(source, trigger.isMagic, effect)) : undefined;
}

/** Harmful statuses on `actor`, each counted once however many stacks it has. */
export function harmfulStatusCount(actor: Actor): number {
  return actor.activeStatusEffects.filter((s) => !isHelpfulStatusEffect(getStatusEffect(s.statusEffectId))).length;
}

/** `lowHpHealBonus`'s share for this recipient: 0 at full HP, rising evenly to `maxBonusPercent` at `fullBonusBelowHpPercent` of max HP and below. */
export function lowHpHealBonusPercent(target: Actor, bonus: { maxBonusPercent: number; fullBonusBelowHpPercent: number }): number {
  const hpPercent = (target.hp / target.maxHp) * 100;
  const span = 100 - bonus.fullBonusBelowHpPercent;
  const progress = span <= 0 ? 1 : clamp((100 - hpPercent) / span, 0, 1);
  return bonus.maxBonusPercent * progress;
}

/** `highFearHealBonus`'s share for this recipient: 0 at no fear, rising evenly to `maxBonusPercent` at `fullBonusAtFear`. Only characters carry fear. */
export function highFearHealBonusPercent(target: Actor, bonus: { maxBonusPercent: number; fullBonusAtFear: number }): number {
  if (!isCharacter(target)) return 0;
  const progress = bonus.fullBonusAtFear <= 0 ? 1 : clamp(target.survival.fear / bonus.fullBonusAtFear, 0, 1);
  return bonus.maxBonusPercent * progress;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function nameOf(actor: Actor): string {
  return actor.name;
}

interface StatusMagnitudeOverride {
  amount?: number;
  minPercent?: number;
}

function modifyCombatStatEffects(def: StatusEffectDefinition, override: StatusMagnitudeOverride | undefined): SkillEffect[] {
  return def.perTurnEffects
    .filter((e) => e.kind === "modifyCombatStat" && e.combatStat)
    .map((e) => (override ? { ...e, amount: override.amount ?? e.amount, minPercent: override.minPercent ?? e.minPercent } : e));
}

/** Only a status that does nothing but damage the race fully resists; one with any role still lands. */
function isImmuneToStatus(actor: Actor, def: StatusEffectDefinition): boolean {
  const resists = (type: DamageType) => raceMultiplierFor(actor, type) === 0;
  return (
    statusRole(def) === null &&
    (def.perTurnEffects.length > 0 || def.woundOnHit !== undefined) &&
    def.perTurnEffects.every((e) => e.kind === "damage" && resists(e.damageType ?? "physical")) &&
    (def.woundOnHit === undefined || resists(def.woundOnHit.damageType))
  );
}

function statusLandedTag(def: StatusEffectDefinition, landedOf: Id | undefined): Pick<LogEntry, "statusLandedOf" | "statusLanded"> {
  if (landedOf === undefined) return {};
  if (statusRole(def) === "debuff") return { statusLandedOf: landedOf, statusLanded: "debuff" };
  if (def.perTurnEffects.some((e) => e.kind === "damage")) return { statusLandedOf: landedOf, statusLanded: "dot" };
  return {};
}

/**
 * Whether an applied status remembers who applied it: a taunt needs it to force the target, an
 * intercept or a landed-hit or channel status to reach its source, a damage-over-time tick to credit the damage.
 */
function statusKeepsSource(def: StatusEffectDefinition): boolean {
  return (
    def.forcesTargetOnSource === true ||
    def.interceptsForSource === true ||
    def.onLandedHitSourceStatus !== undefined ||
    def.buffsAttackerOnHit !== undefined ||
    def.endsWithChannel === true ||
    def.detonation !== undefined ||
    def.stepTrigger !== undefined ||
    def.perTurnEffects.some((e) => e.kind === "damage")
  );
}

/** Records monster damage for targeting and the source of a lethal hit for kill rewards. */
export function noteDamageTaken(target: Actor, attackerId: Id | undefined, hpLost: number): void {
  if (!isMonster(target) || hpLost <= 0) return;
  if (target.hp <= 0) target.pendingKillSourceId = attackerId;
  else delete target.pendingKillSourceId;
  if (attackerId === undefined || attackerId === target.id) return;
  target.damageTakenFrom = { ...target.damageTakenFrom, [attackerId]: (target.damageTakenFrom?.[attackerId] ?? 0) + hpLost };
}

/** Removes the old finite lifetime from a persistent class resource, including one restored from a save. */
export function preserveRankTokens(actor: Character): void {
  const tokens = getClass(actor.classId).passiveSkill.rankTokens;
  if (!tokens?.persistsBetweenCombats) return;
  const active = actor.activeStatusEffects.find((s) => s.statusEffectId === tokens.statusEffectId);
  if (!active) return;
  delete active.turnsRemaining;
  delete active.durationTurns;
}

function scaledDelta(delta: number, potencyPercent: number | undefined): number {
  return potencyPercent === undefined || potencyPercent === 100 ? delta : Math.round((delta * potencyPercent) / 100);
}

export function applyStatusEffectToActor(
  actor: Actor,
  statusEffectId: string,
  durationTurns: number | null | undefined,
  ctx: ResolveContext,
  magnitudeOverride?: StatusMagnitudeOverride,
  linkedSummonId?: Id,
  casterMagicPower?: number,
  onHitDurationTurns?: number,
  landedOf?: Id,
  sourceId?: Id,
  sourceOffense?: number,
  shieldSourceStat?: number
): void {
  const def = getStatusEffect(statusEffectId);
  if (def.eliteBossMaxTurns !== undefined && durationTurns != null && isMonster(actor) && actor.tier !== "normal") {
    durationTurns = Math.min(durationTurns, def.eliteBossMaxTurns);
  }
  if (isInert(actor) || isImmuneToStatus(actor, def)) {
    ctx.log.push({
      text: t("resolver.statusImmune", { actor: nameOf(actor), effect: statusDisplayName(def) }),
      kind: "info",
      ...(landedOf !== undefined ? { statusImmuneOf: landedOf } : {}),
    });
    return;
  }
  const shieldSize = def.shield ? scaledDelta(scaledDelta(Math.round(def.shield.amount + ((shieldSourceStat ?? 0) * def.shield.percent) / 100), ctx.potencyPercent), ctx.shieldBoostPercent === undefined ? undefined : 100 + ctx.shieldBoostPercent) : undefined;
  if (shieldSize !== undefined) {
    const rival = actor.activeStatusEffects.find((s) => s.shieldRemaining !== undefined && s.statusEffectId !== statusEffectId);
    if (rival) {
      if (rival.shieldRemaining! >= shieldSize) {
        ctx.log.push({ text: t("resolver.shieldHolds", { target: nameOf(actor), shield: statusDisplayName(getStatusEffect(rival.statusEffectId)) }), kind: "info" });
        return;
      }
      expireStatusEffect(actor, rival, ctx);
    }
  }
  const sourceMagicPower = def.perTurnEffects.some((e) => e.kind === "heal" && e.offenseMultiplierPercent !== undefined) ? casterMagicPower : undefined;
  const family = statusFamilyOf(def);
  const kin = def.separateInstances || getStatusEffect(family).levelsStack ? [] : actor.activeStatusEffects.filter((s) => statusFamilyOf(getStatusEffect(s.statusEffectId)) === family);
  const highest = kin.reduce<ActiveStatusEffect | undefined>((top, s) => (!top || rankLevelOf(getStatusEffect(s.statusEffectId)) > rankLevelOf(getStatusEffect(top.statusEffectId)) ? s : top), undefined);
  const keepHighest = highest !== undefined && rankLevelOf(getStatusEffect(highest.statusEffectId)) > rankLevelOf(def);
  // Every other level goes; the new level's own entry stays only when it is the one being refreshed.
  for (const s of kin) {
    if (keepHighest ? s === highest : s.statusEffectId === statusEffectId) continue;
    undoStatusDeltas(actor, s);
    actor.activeStatusEffects = actor.activeStatusEffects.filter((other) => other !== s);
  }
  if (keepHighest) {
    const highestDef = getStatusEffect(highest.statusEffectId);
    const cap = highest.durationTurns ?? BALANCE.combat.lowerRankStatusExtendDefaultCapTurns;
    const remaining = highest.turnsRemaining;
    const extended = remaining === undefined ? undefined : Math.min(cap, remaining + BALANCE.combat.lowerRankStatusExtendTurns);
    const grew = remaining !== undefined && extended !== undefined && extended > remaining;
    if (grew) highest.turnsRemaining = extended;
    ctx.log.push({
      text: grew
        ? t("resolver.statusExtendedByLowerRank", { actor: nameOf(actor), effect: statusDisplayName(highestDef) })
        : t("resolver.statusRefresh", { actor: nameOf(actor), effect: statusDisplayName(highestDef) }),
      kind: isHelpfulStatusEffect(highestDef) ? "buff" : "debuff",
      ...statusLandedTag(highestDef, landedOf),
      ...(grew ? outcome(actor, isHelpfulStatusEffect(highestDef) ? "buff" : "debuff", sourceId, ctx.animation !== undefined ? ctx.animation : getStatusVisual(highestDef.id, isHelpfulStatusEffect(highestDef))) : {}),
    });
    return;
  }
  const statEffects = modifyCombatStatEffects(def, magnitudeOverride);
  const existingIndex = def.separateInstances ? -1 : actor.activeStatusEffects.findIndex((s) => s.statusEffectId === statusEffectId);
  if (existingIndex !== -1) {
    // Replaced, not mutated: the new identity drops a refreshed special status out of
    // specialStatusSnapshot, so it doesn't tick on the turn that refreshed it.
    const existing = actor.activeStatusEffects[existingIndex]!;
    const stackedBefore = existing.stacks ?? 1;
    const stackedAfter = def.stackable ? Math.min(def.maxStacks ?? 1, stackedBefore + 1) : existing.stacks;
    const gainedANewStack = def.stackable && stackedAfter !== undefined && stackedAfter > stackedBefore;
    const keptOffense = sourceOffense ?? existing.sourceOffense;
    const appliedAmounts = { ...existing.appliedAmounts };
    if (!def.stackable && ctx.potencyPercent !== undefined && ctx.potencyPercent !== (existing.potencyPercent ?? 100)) {
      for (const e of statEffects) {
        const stat = e.combatStat!;
        applyCombatStatDelta(actor, stat, -(appliedAmounts[stat] ?? e.amount ?? 0));
      }
      for (const e of statEffects) {
        const stat = e.combatStat!;
        appliedAmounts[stat] = scaledDelta(computeCombatStatDelta(actor, e), ctx.potencyPercent);
      }
      for (const e of statEffects) applyCombatStatDelta(actor, e.combatStat!, appliedAmounts[e.combatStat!]!);
    } else if (gainedANewStack) {
      // Accumulated, not overwritten, so expireStatusEffect undoes the running total.
      for (const e of statEffects) {
        const delta = scaledDelta(computeCombatStatDelta(actor, e), ctx.potencyPercent);
        applyCombatStatDelta(actor, e.combatStat!, delta);
        appliedAmounts[e.combatStat!] = (appliedAmounts[e.combatStat!] ?? 0) + delta;
      }
    }
    actor.activeStatusEffects[existingIndex] = {
      statusEffectId,
      ...(durationTurns !== null ? { turnsRemaining: durationTurns ?? existing.turnsRemaining, durationTurns: durationTurns ?? existing.durationTurns } : {}),
      stacks: stackedAfter,
      appliedAmounts,
      ...(existing.profileAmounts ? { profileAmounts: existing.profileAmounts } : {}),
      ...(existing.profileHpRemainder !== undefined ? { profileHpRemainder: existing.profileHpRemainder, profileHpAtShift: existing.profileHpAtShift } : {}),
      linkedSummonId: linkedSummonId ?? existing.linkedSummonId,
      sourceMagicPower: sourceMagicPower ?? existing.sourceMagicPower,
      onHitDurationTurns: onHitDurationTurns ?? existing.onHitDurationTurns,
      ...(keptOffense !== undefined ? { sourceOffense: keptOffense } : {}),
      ...(shieldSize !== undefined ? { shieldRemaining: Math.max(existing.shieldRemaining ?? 0, shieldSize), shieldMax: Math.max(existing.shieldMax ?? 0, shieldSize) } : {}),
      ...(ctx.potencyPercent !== undefined && ctx.potencyPercent !== 100
        ? { potencyPercent: ctx.potencyPercent }
        : ctx.potencyPercent === undefined && existing.potencyPercent !== undefined && !(def.detonation || def.stepTrigger)
          ? { potencyPercent: existing.potencyPercent }
          : {}),
      ...(statusKeepsSource(def) ? { sourceId: sourceId ?? existing.sourceId } : {}),
    };
    ctx.log.push({
      text: gainedANewStack
        ? t("resolver.statusStack", { actor: nameOf(actor), effect: statusDisplayName(def), stacks: stackedAfter })
        : t("resolver.statusRefresh", { actor: nameOf(actor), effect: statusDisplayName(def) }),
      kind: isHelpfulStatusEffect(def) ? "buff" : "debuff",
      ...statusLandedTag(def, landedOf),
      ...outcome(actor, isHelpfulStatusEffect(def) ? "buff" : "debuff", sourceId, ctx.animation !== undefined ? ctx.animation : getStatusVisual(def.id, isHelpfulStatusEffect(def))),
    });
    if (def.onMaxStacks && gainedANewStack && stackedAfter === def.maxStacks) {
      expireStatusEffect(actor, actor.activeStatusEffects[existingIndex]!, ctx);
      applyStatusEffectToActor(actor, def.onMaxStacks.statusEffectId, def.onMaxStacks.durationTurns, ctx, undefined, undefined, undefined, undefined, landedOf, sourceId);
    }
    return;
  }
  // All deltas computed before any lands, so one entry's delta never shifts another's minPercent floor.
  const appliedAmounts: Partial<Record<CombatStat, number>> = {};
  for (const e of statEffects) appliedAmounts[e.combatStat!] = scaledDelta(computeCombatStatDelta(actor, e), ctx.potencyPercent);
  const formBonusMaxHp = isCharacter(actor) && def.formId !== undefined ? ownPassiveRank(actor)?.formBonuses?.find((b) => b.formId === def.formId)?.maxHpPercent ?? 0 : 0;
  const profileAmounts = def.statProfile ? computeProfileAmounts(actor, def.statProfile, formBonusMaxHp) : undefined;
  const entry: ActiveStatusEffect = {
    statusEffectId,
    ...(durationTurns !== null ? { turnsRemaining: durationTurns ?? 1, durationTurns: durationTurns ?? 1 } : {}),
    stacks: def.stackable ? 1 : undefined,
    appliedAmounts,
    ...(profileAmounts ? { profileAmounts } : {}),
    linkedSummonId,
    sourceMagicPower,
    onHitDurationTurns,
    ...(sourceOffense !== undefined ? { sourceOffense } : {}),
    ...(shieldSize !== undefined ? { shieldRemaining: shieldSize, shieldMax: shieldSize } : {}),
    ...(ctx.potencyPercent !== undefined && ctx.potencyPercent !== 100 ? { potencyPercent: ctx.potencyPercent } : {}),
    ...(statusKeepsSource(def) && sourceId !== undefined ? { sourceId } : {}),
  };
  actor.activeStatusEffects.push(entry);
  if (def.inert && isCharacter(actor)) {
    const tokens = getClass(actor.classId).passiveSkill.rankTokens;
    if (tokens) removeStatusEffectFromActor(actor, tokens.statusEffectId, ctx);
  }
  for (const e of statEffects) applyCombatStatDelta(actor, e.combatStat!, appliedAmounts[e.combatStat!]!);
  if (profileAmounts) applyProfileDeltas(actor, entry, 1);
  ctx.log.push({
    text: t("resolver.statusApply", { actor: nameOf(actor), effect: statusDisplayName(def) }),
    kind: isHelpfulStatusEffect(def) ? "buff" : "debuff",
    ...statusLandedTag(def, landedOf),
      ...outcome(actor, isHelpfulStatusEffect(def) ? "buff" : "debuff", sourceId, ctx.animation !== undefined ? ctx.animation : getStatusVisual(def.id, isHelpfulStatusEffect(def))),
  });
}

function removeStatusEffectFromActor(actor: Actor, statusEffectId: string | undefined, ctx: ResolveContext): void {
  // No id means cleanse: the first harmful status it can take, never whatever buff sits at index 0.
  const target = statusEffectId
    ? actor.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId)
    : actor.activeStatusEffects.find((s) => {
        const def = getStatusEffect(s.statusEffectId);
        return !isHelpfulStatusEffect(def) && !def.uncleansable;
      });
  if (!target) return;
  expireStatusEffect(actor, target, ctx);
}

/**
 * Takes `count` stacks of a stackable status off `actor`, undoing the matching share of the stat
 * deltas those stacks applied; taking off every stack expires the status.
 */
export function removeStatusStacks(actor: Actor, statusEffectId: Id, count: number, ctx: ResolveContext): void {
  const active = actor.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId);
  if (!active || count <= 0) return;
  const stacks = active.stacks ?? 1;
  if (count >= stacks) {
    expireStatusEffect(actor, active, ctx);
    return;
  }
  const appliedAmounts = { ...active.appliedAmounts };
  for (const stat of Object.keys(appliedAmounts) as CombatStat[]) {
    const removed = Math.round((appliedAmounts[stat]! * count) / stacks);
    applyCombatStatDelta(actor, stat, -removed);
    appliedAmounts[stat] = appliedAmounts[stat]! - removed;
  }
  const index = actor.activeStatusEffects.indexOf(active);
  actor.activeStatusEffects[index] = { ...active, stacks: stacks - count, appliedAmounts };
  ctx.log.push({ text: t("resolver.statusStacksRemoved", { actor: nameOf(actor), effect: statusDisplayName(getStatusEffect(statusEffectId)), stacks: stacks - count }), kind: "info", ...(ctx.removalVisuals ? outcome(actor, isHelpfulStatusEffect(getStatusEffect(statusEffectId)) ? "dispel" : "cleanse", undefined, ctx.animation) : {}) });
}

function undoStatusDeltas(actor: Actor, active: ActiveStatusEffect): void {
  for (const e of getStatusEffect(active.statusEffectId).perTurnEffects) {
    if (e.kind === "modifyCombatStat" && e.combatStat) {
      // Undo the stored delta, not a recompute: the stat may have moved since it was applied.
      applyCombatStatDelta(actor, e.combatStat, -(active.appliedAmounts?.[e.combatStat] ?? e.amount ?? 0));
    }
  }
  if (active.profileAmounts) applyProfileDeltas(actor, active, -1);
}

export function expireStatusEffect(actor: Actor, active: ActiveStatusEffect, ctx: ResolveContext): void {
  const def = getStatusEffect(active.statusEffectId);
  undoStatusDeltas(actor, active);
  actor.activeStatusEffects = actor.activeStatusEffects.filter((s) => s !== active);
  ctx.log.push({
    text: t("resolver.statusExpire", { actor: nameOf(actor), effect: statusDisplayName(def) }),
    kind: "info",
    ...(ctx.removalVisuals ? outcome(actor, isHelpfulStatusEffect(def) ? "dispel" : "cleanse", undefined, ctx.animation) : {}),
    ...(statusRole(def) === "buff" ? { buffLostOf: isSummon(actor) ? actor.ownerId : actor.id, ...(isSummon(actor) ? { buffLostOfSummon: true as const } : {}) } : {}),
  });
}

function vulnerabilityMultiplier(actor: Actor, statusEffectId: string): number {
  let multiplier = 1;
  for (const active of actor.activeStatusEffects) {
    const def = getStatusEffect(active.statusEffectId);
    if (def.vulnerableTo && statusSatisfiesRequirement(statusEffectId, def.vulnerableTo.statusEffectId)) multiplier *= def.vulnerableTo.multiplier;
  }
  return multiplier;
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

/** Keeps a max-HP heal floor and scales only the flat amount and the caster's snapshotted MAG. */
function statusHealTick(effect: SkillEffect, sourceMagicPower?: number, potencyPercent?: number): SkillEffect {
  const amount = ((effect.amount ?? 0) + ((sourceMagicPower ?? 0) * (effect.offenseMultiplierPercent ?? 0)) / 100) * ((potencyPercent ?? 100) / 100);
  return { ...effect, amount, offenseMultiplierPercent: undefined };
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
