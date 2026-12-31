import { growthBonusForDepth } from "../data/levelGrowth";
import { artifactWearerDirectDamageBonus } from "./artifactEffects";
import type { SkillEffect, CombatStat, LogEntry, DamageType, Id, Character } from "../types";
import { getArchetype } from "../data/monsters";
import { t } from "../data/strings";
import { COMBAT_FX } from "../data/combatFx";
import { getStatusEffect, isInert, statusFamilyOf, statusSatisfiesRequirement } from "../data/statusEffects";
import { BALANCE } from "../data/balanceConfig";
import { resolveRaceProfile } from "../data/monsterRaces";
import { isPlayerSide, type Actor, isCharacter, isSummon, isMonster, getFearAccuracyPenalty, getFearDamagePenalty, getFearTier, type ResolveContext, clamp } from "./actors";
import { isHelpfulStatusEffect } from "./statusRoles";
import { healingBonusPercent, legacyCombatEffects } from "./artifacts";

function statusAccuracyPenaltyPercent(source: Actor): number {
  let total = 0;
  for (const active of source.activeStatusEffects) {
    const def = getStatusEffect(active.statusEffectId);
    if (def.accuracyPenaltyPercent) total += def.accuracyPenaltyPercent;
  }
  return total;
}

/** Hit chance, 0 to 1, for a gap of target speed minus attacker accuracy. */
export function gapHitChance(gap: number): number {
  const { baseHitPercent, floorHitPercent, neutralBand, floorGap, certainHitGap } = BALANCE.combat.accuracy;
  const eased = (distance: number, limit: number) => clamp((distance - neutralBand) / (limit - neutralBand), 0, 1) ** 2;
  const percent = gap > 0
    ? baseHitPercent - (baseHitPercent - floorHitPercent) * eased(gap, floorGap)
    : baseHitPercent + (100 - baseHitPercent) * eased(-gap, certainHitGap);
  return percent / 100;
}

export function raisedDebuffChance(chance: number, accuracy: number): number {
  const { debuffThreshold, debuffPercentPerPoint } = BALANCE.combat.accuracy;
  return Math.min(1, chance * (1 + (Math.max(0, accuracy - debuffThreshold) * debuffPercentPerPoint) / 100));
}

/** A minion attacks with its owner's accuracy, fallen or not. */
export function attackAccuracy(source: Actor, party: readonly Character[]): number {
  if (isCharacter(source)) return source.accuracy;
  if (isSummon(source)) return party.find((c) => c.id === source.ownerId)!.accuracy;
  return getArchetype(source.archetypeId).baseAccuracy;
}

export function ignoresFearPenalty(hero: Character): boolean {
  return legacyCombatEffects(hero).some((effect) => effect.kind === "ignoreFearPenalty");
}

function fearAccuracyPenaltyOf(source: Actor): number {
  return isCharacter(source) && !ignoresFearPenalty(source) ? getFearAccuracyPenalty(getFearTier(source.survival.fear)) : 0;
}

export function rollHits(source: Actor, target: Actor, party: readonly Character[], roll: () => number): boolean {
  const penalty = Math.min(1, fearAccuracyPenaltyOf(source) + statusAccuracyPenaltyPercent(source) / 100);
  return roll() >= 1 - gapHitChance(target.speed - attackAccuracy(source, party)) * (1 - penalty);
}

export function missText(source: Actor, target: Actor): string {
  return t(fearAccuracyPenaltyOf(source) > 0 ? "combat.missedFear" : "combat.missed", { source: source.name, target: target.name });
}

export function damageMultiplierFor(source: Actor): number {
  if (!isCharacter(source) || ignoresFearPenalty(source)) return 1;
  return 1 - getFearDamagePenalty(getFearTier(source.survival.fear));
}

/** What `target`'s `resistsOutsiders` statuses leave of a direct hit by `source`; the strongest one counts alone. */
export function outsiderMultiplier(target: Actor, source: Actor, party: readonly Actor[] = []): number {
  let multiplier = 1;
  for (const active of target.activeStatusEffects) {
    const resist = getStatusEffect(active.statusEffectId).resistsOutsiders;
    if (!resist) continue;
    const carries = (a: Actor) => a.hp > 0 && a.activeStatusEffects.some((s) => statusSatisfiesRequirement(s.statusEffectId, resist.statusEffectId));
    if (!carries(source) && party.some(carries)) multiplier = Math.min(multiplier, 1 - resist.percent / 100);
  }
  return multiplier;
}

export function damageTakenMultiplier(target: Actor): number {
  return 1 + target.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId).damageTakenPercent ?? 0), 0) / 100;
}

export function withPercentOfCurrent(effect: SkillEffect, current: number): number {
  const amount = effect.amount ?? 0;
  return amount + Math.sign(amount) * current * ((effect.percentOfCurrent ?? 0) / 100);
}

export function getCombatStatValue(actor: Actor, stat: CombatStat): number {
  if (stat === "aggro") return isCharacter(actor) || isSummon(actor) ? actor.aggro : 0;
  if (stat === "magicPower") return isCharacter(actor) || isSummon(actor) ? actor.magicPower : 0;
  if (stat === "accuracy") return isCharacter(actor) ? actor.accuracy : 0;
  return actor[stat];
}

/** `amount`, unless `minPercent` of the stat (read before this delta lands) has the larger magnitude. */
export function computeCombatStatDelta(actor: Actor, effect: SkillEffect): number {
  const amount = effect.amount ?? 0;
  if (!effect.minPercent || !effect.combatStat) return amount;
  const floor = Math.round((getCombatStatValue(actor, effect.combatStat) * effect.minPercent) / 100);
  return Math.abs(floor) > Math.abs(amount) ? floor : amount;
}

export function offensiveStatFor(source: Actor, isMagic: boolean | undefined, effect: SkillEffect): number {
  if (effect.scalesWithAttackAndMagic && (isCharacter(source) || isSummon(source))) return source.attack + source.magicPower;
  if (isMagic && (isCharacter(source) || isSummon(source))) return source.magicPower;
  return source.attack;
}

/** Draws only when `rollDamage` is passed, so an over-time tick never crits. */
export function critRolled(ctx: ResolveContext): boolean {
  if (ctx.isCrit !== undefined) return ctx.isCrit;
  const chance = BALANCE.combat.baseCritChancePercent / 100;
  return ctx.rollDamage !== undefined && chance > 0 && ctx.rollDamage() < chance;
}

export function critMultiplierOf(effect: SkillEffect): number {
  return (effect.critMultiplierPercent ?? BALANCE.combat.defaultCritMultiplierPercent) / 100;
}

export function mitigatedOffense(off: number, def: number, floorDepth = 1): number {
  const { defenseGroundBase, maxDefenseReductionPercent, defenseMitigationY } = BALANCE.combat;
  const ground = defenseGroundBase + growthBonusForDepth("defense", floorDepth);
  const defense = Math.max(0, def);
  const reduction = (maxDefenseReductionPercent / 100) * defense ** 2 / (defense ** 2 + ground ** 2);
  return off * (1 - reduction) - defense / defenseMitigationY;
}

/** A monster's defense, at its tier's share, blunts damage a status deals it; anyone else takes it whole. */
export function statusDamageAfterDefense(actor: Actor, amount: number, ignoreDefensePercent = 0, floorDepth = 1): number {
  if (!isMonster(actor)) return amount;
  const defense = actor.defense * (1 - ignoreDefensePercent / 100);
  return mitigatedOffense(amount, (defense * BALANCE.combat.statusDamageDefensePercentByTier[actor.tier]) / 100, floorDepth);
}

function statusPercentOfType(actor: Actor, field: "weakPercent" | "resistReductionPercent" | "damageTakenByTypePercent", damageType: DamageType): number {
  return actor.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId)[field]?.[damageType] ?? 0), 0);
}

function raceProfileOf(actor: Actor) {
  return isMonster(actor) ? resolveRaceProfile(actor.race, actor.subRace, actor.traitIds ?? []) : undefined;
}

/** Resistance after every reduction. A source that ignores resistance gets no protection from it, only what a cut below zero adds. */
export function effectiveResistPercent(target: Actor, damageType: DamageType, ignoreResistance = false): number {
  const { maxReductionPercent, minPercent, maxPercent } = BALANCE.combat.resistance;
  const reduction = Math.min(maxReductionPercent, statusPercentOfType(target, "resistReductionPercent", damageType));
  const resist = clamp((raceProfileOf(target)?.resistPercent[damageType] ?? 0) - reduction, minPercent, maxPercent);
  return ignoreResistance ? Math.min(0, resist) : resist;
}

/** Everything `damageType` itself multiplies a hit on `target` by: resistance, then weakness, then status vulnerability. */
export function raceMultiplierFor(target: Actor, damageType: DamageType, ignoreResistance = false): number {
  const race = raceProfileOf(target);
  const weak = race ? clamp(race.weakPercent[damageType] + statusPercentOfType(target, "weakPercent", damageType), 0, 100) : 0;
  const taken = 1 + statusPercentOfType(target, "damageTakenByTypePercent", damageType) / 100;
  return (1 - effectiveResistPercent(target, damageType, ignoreResistance) / 100) * (1 + weak / 100) * taken;
}

/** What statuses and the bearer's own bonus make of any healing `actor` receives. Revival and a new HP bar are not healing. */
export function healingReceivedMultiplier(actor: Actor): number {
  const cut = actor.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId).healingReceivedReductionPercent ?? 0), 0);
  const bonus = isCharacter(actor) ? healingBonusPercent(actor) : 0;
  return (1 - Math.min(100, cut) / 100) * (1 + bonus / 100);
}

export function outcome(actor: Actor, kind: keyof typeof COMBAT_FX.outcomes, sourceId?: Id, visual: string | null = COMBAT_FX.outcomes[kind]): Pick<LogEntry, "effect"> {
  if (visual === null) return {};
  return { effect: { targetId: actor.id, ...(sourceId ? { sourceId } : {}), visual } };
}

export function damageReaction(actor: Actor, damage: number, visual: string | null, sourceId?: Id): Pick<LogEntry, "effect"> {
  return damage > 0 && visual ? { effect: { targetId: actor.id, ...(sourceId ? { sourceId } : {}), visual, damage } } : {};
}

/** `strike`: a direct hit that an exposure open to all also reaches. */
export function artifactDirectDamageExposure(source: Actor, target: Actor, ownNativeDirect = false, strike = false): number {
  if (!isPlayerSide(source) || !isMonster(target)) return 0;
  return target.activeStatusEffects.reduce((sum, active) => active.artifactMark || (active.exposesToAll ? strike : ownNativeDirect)
    ? sum + (active.artifactDirectExposurePercent ?? getStatusEffect(active.statusEffectId).artifactDirectExposurePercent ?? 0)
    : sum,
  ownNativeDirect && isCharacter(source) ? artifactWearerDirectDamageBonus(source, target) : 0);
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

/** As `harmfulStatusCount`, with every instance and rank of one status counted together. */
export function harmfulStatusKinds(actor: Actor): number {
  const harmful = actor.activeStatusEffects.map((s) => getStatusEffect(s.statusEffectId)).filter((def) => !isHelpfulStatusEffect(def));
  return new Set(harmful.map(statusFamilyOf)).size;
}

/** What the standing heroes' effects add to every direct hit on an enemy that carries enough harmful statuses. */
export function afflictedExposurePercent(target: Actor, party: readonly Character[]): number {
  if (!isMonster(target)) return 0;
  const kinds = harmfulStatusKinds(target);
  let percent = 0;
  for (const bearer of party) {
    if (!bearer.isAlive || isInert(bearer)) continue;
    for (const effect of legacyCombatEffects(bearer)) if (effect.kind === "afflictedExposure" && kinds >= effect.count) percent += effect.percent;
  }
  return percent;
}

/** What the standing heroes' webs add to every direct hit on an enemy they hold. */
export function webExposurePercent(target: Actor, party: readonly Character[]): number {
  if (!isMonster(target)) return 0;
  let percent = 0;
  for (const bearer of party) {
    if (!bearer.isAlive || isInert(bearer)) continue;
    const effects = legacyCombatEffects(bearer);
    const held = effects.some((effect) => effect.kind === "web" && target.activeStatusEffects.some((s) => s.statusEffectId === effect.statusEffectId || s.statusEffectId === effect.guardStatusEffectId));
    if (held) for (const effect of effects) if (effect.kind === "webExposure") percent += effect.percent;
  }
  return percent;
}

/** `lowHpHealBonus`'s share for this recipient: 0 at full HP, rising evenly to `maxBonusPercent` at `fullBonusBelowHpPercent` of max HP and below. */
export function effectiveNormalHeal(target: Actor, effect: SkillEffect, hp: number, base: number, multiplier: number): number {
  const lowHpBoost = effect.lowHpHealBonus ? 1 + lowHpHealBonusPercent({ ...target, hp }, effect.lowHpHealBonus) / 100 : 1;
  return Math.max(0, Math.min(target.maxHp - hp, Math.round(base * multiplier * lowHpBoost)));
}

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

export function scaledDelta(delta: number, potencyPercent: number | undefined): number {
  return potencyPercent === undefined || potencyPercent === 100 ? delta : Math.round((delta * potencyPercent) / 100);
}

export function vulnerabilityMultiplier(actor: Actor, statusEffectId: string): number {
  let multiplier = 1;
  for (const active of actor.activeStatusEffects) {
    const def = getStatusEffect(active.statusEffectId);
    if (def.vulnerableTo && statusSatisfiesRequirement(statusEffectId, def.vulnerableTo.statusEffectId)) multiplier *= def.vulnerableTo.multiplier;
  }
  return multiplier;
}
