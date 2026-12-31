import { isPlayerSide, isSummon } from "./actors";
import type { ResolveContext } from "./actors";
import type { Character, CombatState, Id, LogEntry, Monster, SkillDefinition, SkillEffect, DiceCommand, FaceStat } from "../types";
import { diceCap, diceHandOf, gambleCannotLose, rollDie } from "./dice";
import { getClass, passiveFormBonus, passiveRankDef } from "../data/classes";
import { getStatusEffect, isInert, statusAtRankLevel, statusDisplayName, statusSatisfiesRequirement } from "../data/statusEffects";
import { alwaysHitChance, combinePercents, legacyCombatEffects, raisedHealing } from "./artifacts";
import { fillCounter, shutsOutHarm } from "./abilityCounters";
import { sealWards } from "./abilitySeals";
import { certainOnWatched, noteDamageDealt, noteStatusRoll, sharedDebuffResistPercent, takeEnemyHit, takeAffliction, noteAffliction, ownDamagePercentOn } from "./abilityFight";
import { t } from "../data/strings";
import { attackAccuracy, ignoresFearPenalty, raisedDebuffChance } from "./damageMath";
import { BALANCE } from "../data/balanceConfig";
import { fearGainForHit, applyHitFear } from "./survival";
import { combatHooks } from "./combatHooks";
import { absorbFearGain, drainPartyResourceOnHit } from "./partyResource";
import type { FocusDraw } from "./focus";
import { noteAffected, noteBasicAttack, noteFearChange, noteSkillTarget, runInSession } from "./logSession";
import { COMBAT_FX, getBasicAttackVisual, getDamageAttackVisual, getReactionVisual } from "../data/combatFx";
import {
  applyStatusEffectToActor,
  totalDebuffResistPercent,
  getFearTier,
  expireStatusEffect,
  isActorAlive,
  isCharacter,
  isHelpfulStatusEffect,
  isMonster,
  preserveRankTokens,
  resolveSkillEffect,
  type Actor,
} from "./resolver";
import { getActorByRef, isUntargetable, livingTargetableMonsterRefs, sessionSnapshot, type EngineContext } from "./combatRefs";

/** A stack per point, up to the status's cap. */
export function gainRankTokens(actor: Character, points: number, log: LogEntry[]): void {
  const tokens = getClass(actor.classId).passiveSkill.rankTokens;
  if (!tokens || points <= 0 || !actor.isAlive || isInert(actor)) return;
  const def = getStatusEffect(tokens.statusEffectId);
  preserveRankTokens(actor);
  for (let i = 0; i < points; i++) {
    const held = actor.activeStatusEffects.find((s) => s.statusEffectId === def.id)?.stacks ?? 0;
    if (held >= (def.maxStacks ?? 1)) return;
    applyStatusEffectToActor(actor, def.id, tokens.persistsBetweenCombats ? null : BALANCE.combat.statusLastsFightFromTurns, { log });
  }
}

/**
 * A monster's action is over: each hero it hit takes their `statusOnHitTaken` statuses and fills their counters,
 * once however many hits landed. The rest of the party fills what waits on a blow to an ally, and a hero it only
 * tried to afflict what waits on that. Returns those hit.
 */
export function answerEnemyHits(party: Character[], combat: CombatState): Character[] {
  const hit = party.filter(takeEnemyHit);
  const afflicted = party.filter(takeAffliction);
  if (hit.length > 0) {
    for (const c of party) fillCounter(c, hit.includes(c) ? "hitTaken" : "allyHitTaken", combat);
  }
  for (const c of party) {
    if (hit.length > 0 || afflicted.includes(c)) fillCounter(c, "partyHitOrAfflicted", combat);
  }
  for (const c of hit) {
    if (!isActorAlive(c) || isInert(c)) continue;
    for (const effect of legacyCombatEffects(c)) {
      if (effect.kind !== "statusOnHitTaken") continue;
      noteAffected(combat, c);
      applyStatusEffectToActor(c, effect.statusEffectId, effect.durationTurns, { log: combat.log });
    }
  }
  return hit;
}

/** A direct hit landed on `target`: its `debuffsAttackerOnHit` statuses mark whoever struck it. */
export function markAttacker(target: Actor, attacker: Actor, combat: CombatState, ctx: EngineContext): void {
  if (!isActorAlive(target)) return;
  for (const active of target.activeStatusEffects) {
    const mark = getStatusEffect(active.statusEffectId).debuffsAttackerOnHit;
    if (!mark) continue;
    for (const statusEffectId of mark.statusEffectIds) {
      if (!isActorAlive(attacker)) continue;
      const effect: SkillEffect = { kind: "applyStatusEffect", statusEffectId, durationTurns: mark.durationTurns };
      if (isCharacter(attacker) && shutOut(effect, attacker, ctx.party, combat, combat.log)) {
        noteStatusRoll(attacker, effect, "resisted", ctx.party, combat);
        continue;
      }
      const landed = new Set<Id>();
      resolveSkillEffect(effect, target, attacker, { log: combat.log, onStatusLanded: (id) => landed.add(id) });
      if (isCharacter(attacker)) noteStatusRoll(attacker, effect, landed, ctx.party, combat);
    }
  }
}

/** A monster's direct hit landed on `target`: it marks the attacker, then a `counterAttack` status answers. */
export function onStruckByMonster(target: Actor, attacker: Monster, combat: CombatState, ctx: EngineContext): void {
  if (!isActorAlive(target)) return;
  markAttacker(target, attacker, combat, ctx);
  triggerCounterAttack(target, attacker, combat, ctx);
}

/**
 * A monster's direct hit landed on `bearer`: a status with `counterAttack` strikes back, at `attacker` alone or
 * at every targetable enemy; the status ends once it has struck its `maxCounters`. The counter is the bearer's own action.
 */
function triggerCounterAttack(bearer: Actor, attacker: Monster, combat: CombatState, ctx: EngineContext): void {
  if (!isCharacter(bearer) || !isActorAlive(bearer) || isInert(bearer)) return;
  const active = bearer.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId).counterAttack);
  if (!active) return;
  const def = getStatusEffect(active.statusEffectId);
  const counter = def.counterAttack!;
  if ((active.countersStruck ?? 0) >= counter.maxCounters) return;
  const enemies: Actor[] =
    counter.target === "attacker"
      ? isActorAlive(attacker) && !isUntargetable(attacker) ? [attacker] : []
      : livingTargetableMonsterRefs(combat, ctx).map((r) => getActorByRef(r, ctx));
  if (enemies.length === 0) return;
  active.countersStruck = (active.countersStruck ?? 0) + 1;
  runInSession(
    combat,
    bearer.id,
    () => {
      combat.log.push({ text: t("combat.counterAttack", { actor: bearer.name, status: statusDisplayName(def) }), kind: "attack" });
      for (const enemy of enemies) {
        if (!isActorAlive(enemy)) continue;
        noteBasicAttack(combat, bearer, enemy);
        resolveSkillEffect({ kind: "damage", animation: getReactionVisual("counterAttack", counter.animation), amount: counter.amount, offenseMultiplierPercent: counter.offenseMultiplierPercent }, bearer, enemy, {
          log: combat.log,
          skillName: statusDisplayName(def),
          floorDepth: ctx.floorDepth, party: ctx.party, rollDamage: () => ctx.rng.next(), ownStrike: true,
          shutsOutContact: (hero, touch) => shutOut(touch, hero, ctx.party, combat, combat.log),
          castDamagePercent: (foe) => ownDamagePercentOn(bearer, foe, combat),
        });
        noteDamageDealt(bearer);
      }
    },
    { snapshot: sessionSnapshot(combat, ctx) }
  );
  if ((active.countersStruck ?? 0) >= counter.maxCounters && bearer.activeStatusEffects.includes(active)) expireStatusEffect(bearer, active, { log: combat.log });
}

function ultimateEffectivenessMultiplier(source: Character): number {
  const tier = ignoresFearPenalty(source) ? 1 : getFearTier(source.survival.fear);
  return BALANCE.combat.ultimateMultiplierByFearTier[tier - 1]!;
}

export function scaleEffectForUltimate(effect: SkillEffect, source: Actor): SkillEffect {
  if (!isCharacter(source)) return effect;
  if (effect.kind !== "damage" && effect.kind !== "heal") return effect;
  return scaleDamageAndHeal(effect, ultimateEffectivenessMultiplier(source));
}

export function scaleDamageAndHeal(effect: SkillEffect, mult: number): SkillEffect {
  if (mult === 1 || (effect.kind !== "damage" && effect.kind !== "heal")) return effect;
  return {
    ...effect,
    amount: effect.amount !== undefined ? Math.round(effect.amount * mult) : effect.amount,
    offenseMultiplierPercent: effect.offenseMultiplierPercent !== undefined ? Math.round(effect.offenseMultiplierPercent * mult) : effect.offenseMultiplierPercent,
  };
}

export function applyOnHitAoeDamage(source: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  for (const active of source.activeStatusEffects) {
    const def = getStatusEffect(active.statusEffectId);
    if (!def.onHitAoeDamage) continue;
    for (const ref of livingTargetableMonsterRefs(combat, ctx)) {
      const enemy = getActorByRef(ref, ctx);
      noteBasicAttack(combat, source, enemy);
      resolveSkillEffect(
        {
          kind: "damage",
          animation: getReactionVisual("onHitAoeDamage", def.onHitAoeDamage.animation),
          amount: def.onHitAoeDamage.amount,
          ignoreDefensePercent: def.onHitAoeDamage.ignoreDefensePercent,
          offenseMultiplierPercent: def.onHitAoeDamage.offenseMultiplierPercent,
          damageType: def.onHitAoeDamage.damageType,
        },
        source,
        enemy,
        { log, isMagic: def.onHitAoeDamage.isMagic, skillName: statusDisplayName(def).replace(/-/g, " "), floorDepth: ctx.floorDepth, party: ctx.party, rollDamage: () => ctx.rng.next(), ownStrike: true, castDamagePercent: (foe) => ownDamagePercentOn(source, foe, combat), shutsOutContact: (hero, touch) => shutOut(touch, hero, ctx.party, combat, log) }
      );
    }
  }
}

export function hasConditionalBonusStatus(skill: SkillDefinition, source: Actor): boolean {
  return (
    skill.conditionalBonus !== undefined &&
    isCharacter(source) &&
    source.activeStatusEffects.some((a) => statusSatisfiesRequirement(a.statusEffectId, skill.conditionalBonus!.requiresStatusId))
  );
}

export function applyConditionalBonus(skill: SkillDefinition, effect: SkillEffect, hasBonus: boolean): SkillEffect {
  if (!hasBonus || effect.kind !== "damage") return effect;
  return { ...effect, ignoreDefensePercent: (effect.ignoreDefensePercent ?? 0) + skill.conditionalBonus!.ignoreDefensePercentBonus };
}

export function consumeConditionalBonusStatus(skill: SkillDefinition, source: Actor, bonusLanded: boolean): void {
  if (!bonusLanded || !skill.conditionalBonus?.consumesStatus || !isCharacter(source)) return;
  const requiredId = skill.conditionalBonus.requiresStatusId;
  source.activeStatusEffects = source.activeStatusEffects.filter((a) => !statusSatisfiesRequirement(a.statusEffectId, requiredId));
}

/**
 * Enemy-facing only. A success skips the roll it guards; a failure falls through to that roll. `ownAction` marks the
 * hero's own action, which alone needs no roll against the enemy they watch.
 */
export function rollsAlwaysHit(source: Actor, target: Actor, isEnemyFacing: boolean, combat: CombatState, ctx: EngineContext, ownAction: boolean): boolean {
  if (!isEnemyFacing || !isCharacter(source)) return false;
  if (ownAction && certainOnWatched(source, target, combat)) return true;
  // `Rng.chance` draws even at p = 0; skipping it keeps seeded streams unchanged without alwaysHit.
  const chance = alwaysHitChance(source);
  return chance > 0 && ctx.rng.chance(chance / 100);
}

function harmfulStatusOf(effect: SkillEffect) {
  if (effect.kind !== "applyStatusEffect") return null;
  const ids = [effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? [])].filter((id): id is Id => id !== undefined);
  return ids.map((id) => getStatusEffect(id)).find((def) => !isHelpfulStatusEffect(def)) ?? null;
}

/** Raises the chance of a skill's harmful status on the other side with the attacker's accuracy. */
export function withAccuracyBonus(effect: SkillEffect, source: Actor, target: Actor, fromItem: boolean, ctx: EngineContext): SkillEffect {
  if (fromItem || effect.chance === undefined || isPlayerSide(source) === isPlayerSide(target) || !harmfulStatusOf(effect)) return effect;
  return { ...effect, chance: raisedDebuffChance(effect.chance, attackAccuracy(source, ctx.party)) };
}

export { passiveDebuffResistPercent } from "./resolver";

/** True when `target` holds off every harmful status of an enemy and `effect` carries one, which is then logged as thrown off. */
export function shutOut(effect: SkillEffect, target: Character, party: readonly Character[], combat: CombatState, log: LogEntry[]): boolean {
  const harmfulStatus = harmfulStatusOf(effect);
  if (!harmfulStatus || !(shutsOutHarm(target, combat) || sealWards(target, party, combat))) return false;
  log.push({ text: t("combat.debuffResisted", { target: target.name, status: statusDisplayName(harmfulStatus) }), kind: "info" });
  return true;
}

/**
 * `debuffResist` scales the effect's land chance down (an absent `chance` counts as 1). One draw serves both the roll
 * and the "threw it off" log, and none is spent at 0% so seeded streams stay put. Null means nothing resists it.
 */
export function rollDebuffResist(effect: SkillEffect, target: Actor, isEnemyFacing: boolean, ctx: EngineContext, log: LogEntry[], combat: CombatState): "landed" | "failed" | "resisted" | null {
  if (!isEnemyFacing || !isCharacter(target)) return null;
  // `debuffResist` reduces only a harmful status.
  const harmfulStatus = harmfulStatusOf(effect);
  if (!harmfulStatus) return null;
  noteAffliction(target);
  if (shutOut(effect, target, ctx.party, combat, log)) return "resisted";
  const resistPercent = combinePercents(totalDebuffResistPercent(target), sharedDebuffResistPercent(target, ctx.party));
  if (resistPercent <= 0) return null;
  const baseChance = effect.chance ?? 1;
  const roll = ctx.rng.next();
  if (roll < baseChance * (1 - resistPercent / 100)) return "landed";
  if (roll >= baseChance) return "failed";
  log.push({ text: t("combat.debuffResisted", { target: target.name, status: statusDisplayName(harmfulStatus) }), kind: "info" });
  return "resisted";
}

/** Applies or removes the rank's threshold status from the live HP ratio; returns whether it is active. */
export function syncPassiveThresholdStatus(source: Actor, log: LogEntry[]): boolean {
  if (!isCharacter(source)) return false;
  const passive = getClass(source.classId).passiveSkill;
  if (!passive.ranks.some((r) => r.thresholdStatusEffectId)) return false;
  const rankDef = passiveRankDef(passive, source.level);
  const belowThreshold = rankDef !== null && source.hp / source.maxHp < (rankDef.hpThresholdPercent ?? 0) / 100;
  const ownStatusIds = passive.ranks.flatMap((r) => (r.thresholdStatusEffectId ? [r.thresholdStatusEffectId] : []));
  const active = source.activeStatusEffects.find((s) => ownStatusIds.includes(s.statusEffectId));
  // Only on a transition: re-applying while active would log a spurious refresh every turn.
  if (belowThreshold && !active && rankDef?.thresholdStatusEffectId) {
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: rankDef.thresholdStatusEffectId, durationTurns: 99 }, source, source, { log });
  } else if (!belowThreshold && active) {
    resolveSkillEffect({ kind: "removeStatusEffect", statusEffectId: active.statusEffectId }, source, source, { log, removalVisuals: false });
  }
  return belowThreshold;
}

export function withRecoveryVisual(source: Actor, log: LogEntry[], apply: () => void): void {
  const before = source.hp, start = log.length;
  apply();
  if (source.hp <= before) return;
  const entry = log.slice(start).find((line) => line.kind === "heal" && !line.effect);
  if (entry) entry.effect = { targetId: source.id, sourceId: source.id, visual: COMBAT_FX.outcomes.heal };
}

/**
 * `throwDice`: every die in the caster's hand is thrown, each at a random enemy that has taken fewer
 * than the hand's `maxPerTarget` this cast, and each rolls one of the effect's `damageRollFaces` to
 * scale the effect's own damage; with `alternatesWithMagic`, every second die scales off magic power.
 * Dice with no enemy left to take them are lost with the rest; the hand is empty afterwards. An ultimate's fear scaling applies to every die. Returns the enemy of each die that landed.
 */
export function throwDice(effect: SkillEffect, skill: SkillDefinition, source: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[], observation?: ArtifactResolution, roll: { face?: FaceStat; command?: DiceCommand; critOn?: (target: Actor) => boolean } = {}, outputPercent = 0): Monster[] {
  const hand = getClass(source.classId).dice;
  const count = source.dice ?? 0;
  if (!hand || count === 0) {
    log.push({ text: t("combat.diceHandEmpty", { actor: source.name }), kind: "info" });
    return [];
  }
  source.dice = 0;
  log.push({ text: t("combat.diceThrown", { actor: source.name, count }), kind: "attack" });
  const faces = effect.damageRollFaces?.length ? effect.damageRollFaces : [100];
  const base = skill.isUltimate ? scaleEffectForUltimate(effect, source) : effect;
  const landedOn = new Map<Id, number>();
  const hitTargets: Monster[] = [];
  for (let die = 0; die < count; die++) {
    const open = livingTargetableMonsterRefs(combat, ctx).filter((r) => (landedOn.get(r.id) ?? 0) < hand.maxPerTarget);
    if (open.length === 0 || !isActorAlive(source)) break;
    const target = getActorByRef(ctx.rng.pick(open), ctx);
    landedOn.set(target.id, (landedOn.get(target.id) ?? 0) + 1);
    const percent = faces[rollDie(source, skill, faces.length, roll.command, ctx.rng, log, false) - 1]!;
    // The first die takes the cast's High stat.
    const magic = effect.alternatesWithMagic === true && (die % 2 === 1) !== (roll.face === "magicPower");
    const hit = scaleDamageAndHeal({
      kind: "damage",
      animation: effect.animation,
      amount: base.amount,
      offenseMultiplierPercent: base.offenseMultiplierPercent ?? 100,
      damageType: magic ? "magic" : base.damageType,
    }, (percent / 100) * (1 + outputPercent / 100));
    noteSkillTarget(combat, source, target, [hit], true);
    const wasAlive = isActorAlive(target);
    const absorbed = { total: 0 };
    const dealt = resolveOneDamageEffect(hit, { ...skill, isMagic: magic || (!effect.alternatesWithMagic && skill.isMagic) }, source, target, ctx, log, { guaranteedCrit: roll.critOn?.(target) ?? false, damageBonusPercent: 0 }, { absorbed, observation, combat, ability: { abilityOutputPercent: outputPercent } });
    hitTargets.push(target as Monster);
    if (dealt > 0) {
      for (const hook of combatHooks) withRecoveryVisual(source, log, () => hook.onDamageDealt?.(source, target, dealt - absorbed.total, ctx, log, combat));
      if (wasAlive && !isActorAlive(target)) for (const hook of combatHooks) withRecoveryVisual(source, log, () => hook.onKill?.(source, target, log));
    }
  }
  return hitTargets;
}

/** Puts `count` dice in the caster's hand, up to its limit — a no-op for a class without one. */
export function addDice(source: Character, count: number, log: LogEntry[]): void {
  if (!diceHandOf(source)) return;
  const before = source.dice ?? 0;
  source.dice = Math.min(diceCap(source), before + count);
  if (source.dice > before) log.push({ text: t("combat.diceGained", { actor: source.name, count: source.dice - before, total: source.dice }), kind: "buff" });
}

/** A `coinFlip`'s win chance for this caster, ignoring Dice commands. */
export function coinFlipWinChance(skill: SkillDefinition, source: Actor): number {
  const { sides, winFromFace } = skill.coinFlip!;
  return isCharacter(source) && gambleCannotLose(source) ? 1 : (sides - winFromFace + 1) / sides;
}

export function findBreakBonusStatus(source: Actor) {
  return source.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId).breakBonus);
}

export type ArtifactResolution = Pick<ResolveContext, "ignoreFearDamagePenalty" | "splitIncomingHit" | "artifactEventToken" | "effectSource" | "onArtifactObservation" | "reduceIncomingArtifactHit" | "evadeIncomingArtifactHit" | "artifactDirectDamageBonusPercent" | "artifactNoncriticalHealHp" | "artifactOffense" | "artifactRecovery" | "nativeSummonMultiplier" | "strengthPercent" | "keepsLostTurn" | "ownStrike" | "commanded" | "castDamagePercent">;

export function periodicSkillOutputBonus(skill: SkillDefinition, target: Actor, bonus?: number): ResolveContext["artifactFirstTickBonus"] {
  if (!bonus) return undefined;
  const effects = skill.effects?.filter((effect) => !effect.appliesToRelation || (effect.appliesToRelation === "ally") === isPlayerSide(target)) ?? [];
  const damage = effects.some((effect) => effect.kind === "damage" || effect.kind === "throwDice") ? undefined : bonus;
  const heal = effects.some((effect) => effect.kind === "heal") ? undefined : bonus;
  return damage === undefined && heal === undefined ? undefined : { damage, heal };
}

function strengthenedExecute(bonus: SkillDefinition["executeBonus"], outputPercent = 0): SkillDefinition["executeBonus"] {
  if (!outputPercent || !bonus?.bonusDamageFlat) return bonus;
  return { ...bonus, bonusDamageFlat: bonus.bonusDamageFlat * (1 + outputPercent / 100) };
}

interface OneHitOptions {
  potencyPercent?: number;
  ability?: Pick<ResolveContext, "abilityOutputPercent" | "abilityStatusTurns" | "abilityPotencyShare">;
  observation?: ArtifactResolution;
  linkedSummonId?: Id;
  unapplied?: boolean;
  executeHpFraction?: number;
  combat?: CombatState;
  absorbed?: { total: number };
  onEvadedHit?: () => void;
  onStatusLanded?: ResolveContext["onStatusLanded"];
  onRolled?: ResolveContext["onRolled"];
  focus?: FocusDraw;
  share?: ResolveContext["shareIncomingHit"];
}

export function resolveOneDamageEffect(
  effect: SkillEffect,
  skill: SkillDefinition,
  source: Actor,
  target: Actor,
  ctx: EngineContext,
  log: LogEntry[],
  stealthBreak: { guaranteedCrit: boolean; damageBonusPercent: number },
  options: OneHitOptions = {}
): number {
  // An item's effects never crit; passive crit lifts damage only, not a heal.
  const focus = effect.kind === "damage" ? options.focus : undefined;
  const formCrit = effect.kind === "damage" && isCharacter(source) ? passiveFormBonus(source)?.critChancePercent ?? 0 : 0;
  const baseCritChance = (effect.kind === "damage" || effect.kind === "heal") && !skill.fromItem ? BALANCE.combat.baseCritChancePercent / 100 : 0;
  const statusCrit = effect.kind === "damage" ? source.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId).critChancePercent ?? 0), 0) / 100 : 0;
  const totalCritChance = skill.fromItem ? 0 : (effect.critChance ?? 0) + (formCrit + (focus?.critChancePercent ?? 0)) / 100 + statusCrit + baseCritChance;
  const isCrit = stealthBreak.guaranteedCrit || (totalCritChance > 0 && ctx.rng.chance(totalCritChance));
  const effectiveCritMultiplierPercent = Math.max(effect.critMultiplierPercent ?? BALANCE.combat.defaultCritMultiplierPercent, focus?.critMultiplierPercent ?? BALANCE.combat.defaultCritMultiplierPercent);
  const castByOwnClassSkill = isCharacter(source) && getClass(source.classId).skills.some((s) => s.id === skill.id);
  return resolveSkillEffect(
    { ...effect, critMultiplierPercent: effectiveCritMultiplierPercent },
    source,
    target,
    {
      log,
      ownStrike: !skill.fromItem,
      ...options.observation,
      shareIncomingHit: options.share,
      faith: ctx.faith,
      isMagic: skill.isMagic,
      skillName: skill.name,
      attackVisual: effect.animation !== undefined ? effect.animation : skill.fromItem ? COMBAT_FX.items[skill.id] ?? null : castByOwnClassSkill && skill.slot === 0 && isCharacter(source)
        ? getBasicAttackVisual("classes", source.classId)
        : getDamageAttackVisual(effect.damageType ?? (skill.isMagic ? "magic" : "physical")),
      isCrit,
      executeBonus: strengthenedExecute(skill.executeBonus, options.ability?.abilityOutputPercent),
      bonusDamagePercent: stealthBreak.damageBonusPercent + (focus?.damagePercent ?? 0) || undefined,
      castByOwnClassSkill,
      evadeIncomingArtifactHit: skill.alwaysHits ? undefined : options.observation?.evadeIncomingArtifactHit,
      onEvadedHit: options.onEvadedHit,
      fromConsumable: skill.fromItem,
      fromSkillRecovery: !skill.fromItem,
      artifactFirstTickBonus: effect.kind === "applyStatusEffect" ? periodicSkillOutputBonus(skill, target, options.observation?.artifactOffense?.skillOutputBonus) : undefined,
      nativeSummonMultiplier: options.observation?.nativeSummonMultiplier
        ?? (isSummon(source) ? ctx.artifactSummonMultiplier?.(source.ownerId) : undefined),
      allowArtifactDispel: ctx.allowArtifactDispel,
      applyOrdinaryFear: ctx.ordinaryFear && ((target, amount, hostile) => ctx.ordinaryFear!(target, amount, hostile, log)),
      artifactIncomingReaction: ctx.artifactIncomingReaction,
      cancelHostileStatus: ctx.cancelHostileStatus && ((target) => ctx.cancelHostileStatus!(target, log)),
      shutsOutContact: options.combat && ((hero, touch) => shutOut(touch, hero, ctx.party, options.combat!, log)),
      onStatusLanded: options.onStatusLanded,
      onRolled: options.onRolled,
      linkedSummonId: options.linkedSummonId,
      potencyPercent: options.potencyPercent,
      ...(effect.kind === "applyStatusEffect" ? options.ability : {}),
      shieldAbsorbed: options.absorbed,
      absorbFearGain: options.combat && ((character, gain) => absorbFearGain(character, gain, options.combat!, ctx)),
      floorDepth: ctx.floorDepth, party: ctx.party, rollDamage: () => ctx.rng.next(),
      ...(options.unapplied ? { unapplied: true as const, executeHpFraction: options.executeHpFraction } : {}),
    }
  );
}

/** Each status on `source` with `onLandedHitSourceStatus` gives the actor that applied it the follow-up status, if that actor is alive. */
export function applyLandedHitFollowUps(source: Character, ctx: EngineContext, log: LogEntry[]): void {
  for (const active of [...source.activeStatusEffects]) {
    const followUp = getStatusEffect(active.statusEffectId).onLandedHitSourceStatus;
    if (!followUp || !active.sourceId) continue;
    const giver = ctx.party.find((c) => c.id === active.sourceId);
    if (giver && isActorAlive(giver)) applyStatusEffectToActor(giver, followUp.statusEffectId, followUp.durationTurns, { log });
  }
}

/** Each status on `target` with `buffsAttackerOnHit` rolls its chance to buff `source`, unless `source` applied it. */
export function applyAttackerBuffsOnHit(source: Character, target: Actor, ctx: EngineContext, log: LogEntry[]): void {
  for (const active of [...target.activeStatusEffects]) {
    const buff = getStatusEffect(active.statusEffectId).buffsAttackerOnHit;
    if (!buff || active.sourceId === source.id || !ctx.rng.chance(buff.chance)) continue;
    applyStatusEffectToActor(source, buff.statusEffectId, buff.durationTurns, { log });
  }
}

export function applyMonsterHitFear(source: Actor, target: Actor, combat: CombatState, ctx: EngineContext): void {
  drainPartyResourceOnHit(target, source, combat, ctx);
  if (!isCharacter(target) || !isMonster(source)) return;
  const depth = ctx.floorDepth ?? 1;
  const faith = ctx.faith ?? BALANCE.faith.initial;
  const change = ctx.ordinaryFear ? ctx.ordinaryFear(target, absorbFearGain(target, fearGainForHit(target, depth, faith, ctx.party), combat, ctx), true, combat.log) : applyHitFear(target, depth, faith, ctx.party, (c, gain) => absorbFearGain(c, gain, combat, ctx));
  if (change) noteFearChange(combat, target);
}

/** Picks the family level a landed `rankWeights` status applies at; `assertRankWeights` vouches that every weighted level exists. */
export function rollStatusLevel(effect: SkillEffect, ctx: EngineContext): SkillEffect {
  const weights = effect.rankWeights;
  if (effect.kind !== "applyStatusEffect" || !weights?.length || !effect.statusEffectId) return effect;
  const levels = weights.map((_, index) => index + 1).filter((level) => weights[level - 1]! > 0);
  const level = ctx.rng.weightedPick(levels, (lvl) => weights[lvl - 1]!);
  return { ...effect, statusEffectId: statusAtRankLevel(effect.statusEffectId, level)!.id, rankWeights: undefined };
}

/** Every other living party member heals `percent` of the lifesteal `drawn` by the caster's hit. */
export function shareLifesteal(caster: Character, drawn: number, percent: number, combat: CombatState, ctx: EngineContext, log: LogEntry[]): Character[] {
  const amount = Math.round((drawn * percent) / 100);
  if (amount <= 0) return [];
  const reached = ctx.party.filter((ally) => ally !== caster && ally.isAlive && !isInert(ally));
  for (const ally of reached) {
    const before = ally.hp;
    // Given and received: the drawn HP is what the caster's own skill hands this ally.
    ally.hp = Math.min(ally.maxHp, ally.hp + raisedHealing(caster, raisedHealing(ally, amount)));
    if (ally.hp === before) continue;
    log.push({ text: t("combat.lifestealShared", { target: ally.name, amount: ally.hp - before, caster: caster.name }), kind: "heal", effect: { targetId: ally.id, sourceId: caster.id, visual: COMBAT_FX.outcomes.heal } });
    noteAffected(combat, ally);
  }
  return reached;
}
