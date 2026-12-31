import type { Character, CombatState, Id, LogEntry, SkillEffect } from "../types";
import { type Actor, applyReflectedDamage, isActorAlive, isCharacter, isPlayerSide, resolveSkillEffect, type ResolveContext } from "./resolver";
import { raceMultiplierFor } from "./damageMath";
import { isImmuneToStatus } from "./statuses";
import { getReactionVisual } from "../data/combatFx";
import { rollPoisonOnHit, totalHealOnKill, raisedHealing } from "./artifacts";
import { getStatusEffect, statusSatisfiesRequirement, isInert, rankLevelOf, statusFamilyOf } from "../data/statusEffects";
import { t } from "../data/strings";
import type { EngineContext } from "./combat";
import { characterBaseStats } from "./party";
import { getClass, passiveRankDef } from "../data/classes";
import { drainLife, reflectPercentFor } from "./abilityFight";

/** One cast, as far as its on-hit statuses care. */
export interface HitCast {
  rng: EngineContext["rng"];
  fromItem: boolean;
  /** The skill's own effects: a poison among them lands together with the on-hit ones. */
  effects: readonly SkillEffect[];
  applyContext: Omit<ResolveContext, "log">;
  /** Added to `applyContext` when the application carries the skill's own status. */
  ownContext?(target: Actor): Pick<ResolveContext, "abilityOutputPercent" | "abilityStatusTurns" | "abilityPotencyShare" | "potencyPercent"> | undefined;
  firstTickBonus(target: Actor): ResolveContext["artifactFirstTickBonus"];
  hit: Set<Actor>;
  /** The skill effects already applied to each target as part of its on-hit poison. */
  merged: Map<Actor, Set<SkillEffect>>;
}

export interface SkillEffectHooks {
  /** Fires per hit against a living target, even when it deals nothing. */
  onHit?(source: Actor, target: Actor, log: LogEntry[], cast: HitCast): void;
  /** Fires when a direct hit lands, with the damage that got through (0 when a shield took it all). */
  onDamageDealt?(source: Actor, target: Actor, damage: number, ctx: EngineContext, log: LogEntry[], combat?: CombatState): void;
  onKill?(source: Actor, target: Actor, log: LogEntry[]): void;
}

function onHitRiders(source: Character): { statusEffectId: Id; durationTurns: number | undefined }[] {
  return source.activeStatusEffects.flatMap((active) => {
    const id = getStatusEffect(active.statusEffectId).onHitStatusEffectId;
    return id ? [{ statusEffectId: id, durationTurns: active.onHitDurationTurns }] : [];
  });
}

export function applyOnHitRider(source: Character, target: Actor, log: LogEntry[]): void {
  for (const rider of onHitRiders(source)) resolveSkillEffect({ kind: "applyStatusEffect", ...rider }, source, target, { log });
}

const familyOf = (statusEffectId: Id) => statusFamilyOf(getStatusEffect(statusEffectId));

// An effect carrying anything else (a chance, a filter, its own target, a rolled level) resolves on its own.
const PLAIN_APPLICATION = new Set(["kind", "statusEffectId", "durationTurns", "animation"]);

function mergesIntoPoison(effect: SkillEffect, family: Id): boolean {
  return effect.kind === "applyStatusEffect" && effect.statusEffectId !== undefined && familyOf(effect.statusEffectId) === family
    && Object.keys(effect).every((key) => PLAIN_APPLICATION.has(key));
}

/**
 * On-hit statuses of a passive with `swiftVenom`. On the first hit of a cast on a target, the rider's poison,
 * the passive's and the skill's own land as one application at the highest level and longest duration among them.
 */
function applyVenomOnHit(source: Character, target: Actor, log: LogEntry[], cast: HitCast): void {
  const passive = getClass(source.classId).passiveSkill;
  const swift = passive.swiftVenom!;
  const family = familyOf(swift.statusEffectId);
  const riders = onHitRiders(source);
  for (const rider of riders.filter((r) => familyOf(r.statusEffectId) !== family)) {
    resolveSkillEffect({ kind: "applyStatusEffect", ...rider }, source, target, { log });
  }
  if (cast.hit.has(target) || !isActorAlive(target)) return;
  cast.hit.add(target);
  const coat = riders.filter((r) => familyOf(r.statusEffectId) === family);
  const rank = passiveRankDef(passive, source.level);
  const chance = rank?.swiftVenomChancePercent ?? 0;
  const swiftLands = !cast.fromItem && chance > 0 && isPlayerSide(source) !== isPlayerSide(target) && source.speed > target.speed
    && (coat.length > 0 || cast.rng.chance(chance / 100));
  if (!swiftLands && coat.length === 0) return;
  const lineAt = log.length;
  if (swiftLands) {
    if (rank?.exposureStatusEffectId) {
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: rank.exposureStatusEffectId, durationTurns: swift.exposureDurationTurns }, source, target, { ...cast.applyContext, log });
    }
  }
  const own = cast.effects.filter((e) => mergesIntoPoison(e, family));
  const applications = [
    ...coat,
    ...(swiftLands ? [{ statusEffectId: swift.statusEffectId, durationTurns: swift.durationTurns }] : []),
    ...own.map((e) => ({ statusEffectId: e.statusEffectId!, durationTurns: e.durationTurns })),
  ];
  const level = (id: Id) => rankLevelOf(getStatusEffect(id));
  const strongest = applications.reduce((top, next) => (level(next.statusEffectId) > level(top.statusEffectId) ? next : top));
  const durationTurns = Math.max(...applications.map((a) => a.durationTurns ?? 1));
  // Read after Exposure, which is what lets the poison through a resistant target.
  if (swiftLands && !isImmuneToStatus(target, getStatusEffect(strongest.statusEffectId))) {
    log.splice(lineAt, 0, { text: t("combat.swiftVenom", { actor: source.name, target: target.name }), kind: "debuff" });
  }
  resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: strongest.statusEffectId, durationTurns }, source, target, { ...cast.applyContext, ...(own.length > 0 ? cast.ownContext?.(target) : {}), artifactFirstTickBonus: cast.firstTickBonus(target), log });
  cast.merged.set(target, new Set(own));
}

export function applyArtifactReflectDamage(target: Character, attacker: Actor, damageDealt: number, log: LogEntry[], party?: readonly Character[], combat?: CombatState): void {
  for (const { bearer, percent } of reflectPercentFor(target, party ?? [target], combat)) {
    applyReflectedDamage(bearer, attacker, damageDealt, percent, { log, party }, "combat.reflectDamage");
  }
}

export function applyArtifactLifesteal(bearer: Character, damageDealt: number, log: LogEntry[], combat?: CombatState): void {
  drainLife(bearer, "lifesteal", damageDealt, log, undefined, combat);
}

export function applyArtifactHealOnKill(bearer: Character, log: LogEntry[]): void {
  if (isInert(bearer)) return;
  const amount = raisedHealing(bearer, totalHealOnKill(bearer, characterBaseStats(bearer).maxHp));
  if (amount <= 0) return;
  const before = bearer.hp;
  bearer.hp = Math.min(bearer.maxHp, bearer.hp + amount);
  if (bearer.hp > before) log.push({ text: t("combat.healOnKill", { bearer: bearer.name, amount: bearer.hp - before }), kind: "heal" });
}

const onHitStatusRiderHook: SkillEffectHooks = {
  onHit(source, target, log, cast) {
    if (!isCharacter(source)) return;
    if (getClass(source.classId).passiveSkill.swiftVenom) applyVenomOnHit(source, target, log, cast);
    else applyOnHitRider(source, target, log);
  },
};

const reflectDamageHook: SkillEffectHooks = {
  onDamageDealt(source, target, damage, ctx, log, combat) {
    if (isCharacter(target) && isCharacter(source) !== isCharacter(target)) {
      applyArtifactReflectDamage(target, source, damage, log, ctx.party, combat);
    }
  },
};

const lifestealHook: SkillEffectHooks = {
  onDamageDealt(source, _target, damage, _ctx, log, combat) {
    if (isCharacter(source)) applyArtifactLifesteal(source, damage, log, combat);
  },
};

const poisonOnHitHook: SkillEffectHooks = {
  onDamageDealt(source, target, _damage, ctx, log) {
    const proc = isCharacter(source) ? rollPoisonOnHit(source, ctx.rng) : undefined;
    if (proc) resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: proc.statusEffectId, durationTurns: proc.durationTurns }, source, target, { log });
  },
};

const healOnKillHook: SkillEffectHooks = {
  onKill(source, _target, log) {
    if (isCharacter(source)) applyArtifactHealOnKill(source, log);
  },
};

// Class passives fire on the fields their class declares in data/classes.json, never on a class id.

const targetStatusBonusHook: SkillEffectHooks = {
  onDamageDealt(source, target, damage, ctx, log) {
    if (!isCharacter(source)) return;
    const passive = getClass(source.classId).passiveSkill;
    if (!passive.requiresTargetStatusId || damage <= 0 || !isActorAlive(target)) return;
    const targetHasRequiredStatus = target.activeStatusEffects.some((s) => statusSatisfiesRequirement(s.statusEffectId, passive.requiresTargetStatusId!));
    if (!targetHasRequiredStatus) return;
    const rankDef = passiveRankDef(passive, source.level);
    const percent = rankDef?.bonusPercent ?? 0;
    const flat = rankDef?.bonusFlat ?? 0;
    if (percent === 0 && flat === 0) return;
    const bonusAmount = Math.round(damage * (percent / 100)) + flat;
    // Figured from damage already dealt, so only the target's answer to the damage type applies.
    const multiplier = raceMultiplierFor(target, passive.bonusDamageType ?? "physical");
    resolveSkillEffect(
      { kind: "damage", animation: getReactionVisual("bonusDamage", passive.bonusDamageAnimation), damageType: passive.bonusDamageType },
      source,
      target,
      // The hit it rides on has already met what the enemy's touch leaves.
      { log, noDirectExposure: true, shutsOutContact: () => true, fixedArtifactDamage: multiplier === 0 ? 0 : Math.max(1, Math.round(bonusAmount * multiplier)) }
    );
  },
};

const passiveOnHitStatusHook: SkillEffectHooks = {
  onDamageDealt(source, target, _damage, _ctx, log) {
    if (!isCharacter(source)) return;
    const rankDef = passiveRankDef(getClass(source.classId).passiveSkill, source.level);
    if (!rankDef?.onHitStatusEffectId) return;
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: rankDef.onHitStatusEffectId, durationTurns: rankDef.durationTurns }, source, target, { log });
  },
};

// Execution order matters.
export const combatHooks: SkillEffectHooks[] = [
  onHitStatusRiderHook,
  reflectDamageHook,
  lifestealHook,
  poisonOnHitHook,
  healOnKillHook,
  targetStatusBonusHook,
  passiveOnHitStatusHook,
];
