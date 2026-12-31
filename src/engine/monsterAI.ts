import type { ArtifactGuardRecovery, ArtifactHostileTarget, AttackRange, Character, Monster, Summon, MonsterArchetype, CombatState, CombatantRef, SkillDefinition, Id } from "../types";
import { settleBrokenSeals } from "./abilitySeals";
import { answerEnemyAction } from "./abilityAnswers";
import { getArchetype, getBossTelegraph, getMonsterSkill } from "../data/monsters";
import { BALANCE, TARGETING_FACTORS, type TargetingFactor } from "../data/balanceConfig";
import { rollDodge } from "./artifacts";
import { mitigationPercent, noteDodge, strikeAfterimage, takeStruckAfterimages } from "./abilityFight";
import { resolveSkillEffect, isHelpfulStatusEffect, rollHits, missText, isCharacter, isSummon, type Actor } from "./resolver";
import { t } from "../data/strings";
import { applyArtifactReflectDamage } from "./combatHooks";
import { shutOut } from "./combatHits";
import {
  getActorByRef,
  livingPlayerSideEnemyFacingRefs,
  livingMonsterRefs,
  livingTargetableMonsterRefs,
  hasStunningStatus,
  applySkillEffects,
  applyMonsterHitFear,
  applyOnActStatuses,
  rollSelfHarmOnAct,
  rollMineStep,
  onStruckByMonster,
  answerEnemyHits,
  recordHostileHpLoss,
  type ArtifactRoundHooks,
  type EngineContext,
} from "./combat";
import { formTrait, wornForms } from "../data/forms";
import { getStatusEffect } from "../data/statusEffects";
import { getClass } from "../data/classes";
import { getSummonArchetype } from "../data/summons";
import { Rng } from "./rng";
import { noteAffected, noteBasicAttack, noteLostTurn, noteMiss } from "./logSession";
import { predicateHolds, scoreWeight, type AiView } from "./monsterAiRules";
import { advanceShellAfterOwnTurn } from "./monsterShell";
import { interceptTarget } from "./interception";
import { planDamageShare } from "./protection";

type Targetable = Character | Summon;

/** `null` = the basic attack; anything else is a skill id straight out of `actionWeights`. */
type MonsterAction = Id | null;

/** What the acting monster's rules can see: the targetable party side and the monster side's living allies (never itself). */
export function monsterAiView(actor: Monster, combat: CombatState, ctx: EngineContext): AiView {
  const enemies = livingPlayerSideEnemyFacingRefs(combat, ctx).map((r) => getActorByRef(r, ctx));
  const allies = livingMonsterRefs(combat, ctx)
    .map((r) => getActorByRef(r, ctx) as Monster)
    .filter((m) => m.id !== actor.id);
  return { self: actor, enemies, allies };
}

/** Counted at the end of each of the monster's own turns, stunned or not — the same once-per-turn pace a character's cooldowns run at. */
export function advanceMonsterCooldowns(actor: Monster): void {
  for (const id of Object.keys(actor.skillCooldowns ?? {})) {
    if (actor.skillCooldowns![id]! > 0) actor.skillCooldowns![id]! -= 1;
  }
}

/** The tier's own table, replaced by the latest phase of that tier the monster has entered, with the first of its rules that holds laid over it. */
function currentWeights(archetype: MonsterArchetype, actor: Monster, view: AiView): Record<string, number> | undefined {
  const bar = archetype.bars?.[actor.barIndex ?? 0];
  let table = { weights: archetype.actionWeights?.[actor.tier], rules: archetype.weightRules?.[actor.tier] };
  if (bar?.weights && actor.tier === "boss") table = { weights: bar.weights, rules: bar.weightRules };
  for (const [i, phase] of (archetype.phases ?? []).entries()) {
    if (phase.tier === actor.tier && actor.enteredPhaseIndexes?.includes(i)) table = { weights: phase.weights, rules: phase.weightRules };
  }
  const rule = table.rules?.find((r) => predicateHolds(r.if, view));
  return rule ? { ...table.weights, ...rule.weights } : table.weights;
}

function phaseToEnter(archetype: MonsterArchetype, actor: Monster): number | undefined {
  const i = (archetype.phases ?? []).findIndex(
    (p, idx) => p.tier === actor.tier && !actor.enteredPhaseIndexes?.includes(idx) && (actor.hp / actor.maxHp) * 100 < p.hpBelowPercent
  );
  return i === -1 ? undefined : i;
}

function skillReady(skill: SkillDefinition, actor: Monster, view: AiView): boolean {
  if ((actor.skillCooldowns?.[skill.id] ?? 0) > 0) return false;
  if (skill.usesPerCombat !== undefined && (actor.skillUses?.[skill.id] ?? 0) >= skill.usesPerCombat) return false;
  return !skill.aiCondition || predicateHolds(skill.aiCondition, view);
}

function pickMonsterAction(archetype: MonsterArchetype, actor: Monster, view: AiView, rng: Rng): MonsterAction {
  const weights = currentWeights(archetype, actor, view);
  if (!weights) return null;
  const candidates: [MonsterAction, number][] = [];
  for (const [key, weight] of Object.entries(weights)) {
    if (!weight || weight <= 0) continue;
    if (key === "basicAttack") {
      candidates.push([null, weight]);
      continue;
    }
    const skill = getMonsterSkill(key);
    if (!skillReady(skill, actor, view)) continue;
    candidates.push([key, weight]);
  }
  if (candidates.length === 0) return null;
  return rng.weightedPick(candidates, ([, weight]) => weight)[0];
}

/**
 * Scores by rank: the first score goes to whoever ranks first under `compare`, ties share a rank, and
 * every rank past the end of `scores` takes the last score.
 */
function rankScores(pool: Targetable[], compare: (a: Targetable, b: Targetable) => number, scores: number[]): Map<Targetable, number> {
  const sorted = [...pool].sort(compare);
  const result = new Map<Targetable, number>();
  let rank = 0;
  for (const [i, c] of sorted.entries()) {
    if (i > 0 && compare(sorted[i - 1]!, c) !== 0) rank++;
    result.set(c, scores[Math.min(rank, scores.length - 1)]!);
  }
  return result;
}

function hpShare(c: Targetable): number {
  return c.hp / c.maxHp;
}

/** A summon has no fear of its own, so it ranks as fearless. */
function fearOf(c: Targetable): number {
  return isCharacter(c) ? c.survival.fear : 0;
}

export function effectiveAttackRange(c: Targetable): AttackRange {
  return isCharacter(c) ? formTrait(c, "attackRange") ?? getClass(c.classId).attackRange : getSummonArchetype(c.archetypeId).attackRange;
}

/** Ranks whoever has taken HP off `actor`, most first; anyone who has taken none scores the last score. */
function damageScores(actor: Monster, pool: Targetable[]): Map<Targetable, number> {
  const { damageRankScores } = BALANCE.targeting;
  const taken = (c: Targetable) => actor.damageTakenFrom?.[c.id] ?? 0;
  const dealers = rankScores(pool.filter((c) => taken(c) > 0), (a, b) => taken(b) - taken(a), damageRankScores);
  return new Map(pool.map((c) => [c, dealers.get(c) ?? damageRankScores[damageRankScores.length - 1]!]));
}

/** Each factor's raw score per candidate. A factor that scores everyone the same spreads its weight evenly. */
function factorScores(factor: TargetingFactor, actor: Monster, pool: Targetable[], attackRange: AttackRange): (c: Targetable) => number {
  const { lowHpRankScores, fearRankScores, rangeScores } = BALANCE.targeting;
  switch (factor) {
    case "aggro":
      return (c) => Math.max(1, c.aggro);
    case "lowHp": {
      const scores = rankScores(pool, (a, b) => hpShare(a) - hpShare(b), lowHpRankScores);
      return (c) => scores.get(c)!;
    }
    case "fear": {
      const scores = rankScores(pool, (a, b) => fearOf(b) - fearOf(a), fearRankScores);
      return (c) => scores.get(c)!;
    }
    case "damage": {
      const scores = damageScores(actor, pool);
      return (c) => scores.get(c)!;
    }
    case "range":
      return (c) => (effectiveAttackRange(c) === attackRange ? rangeScores.sameRange : rangeScores.otherRange);
  }
}

/**
 * The chance each living candidate is picked under the actor's `aiPattern`, before any skill's
 * `targetRules`: every factor turns its scores into shares of 1, and the profile's weights (which
 * sum to 1) mix those shares. `attackRange` is how the attack reaches its target (the `range` factor):
 * the skill's own, or the archetype's for the basic attack and a skill without one. A `targetPull` status or form hands its bearer that share of the pick first and
 * the profile splits what is left; pulls summing past 1 are scaled down to share the whole pick.
 */
export function targetingWeight(actor: Monster, living: Targetable[], attackRange: AttackRange = getArchetype(actor.archetypeId).attackRange): (c: Targetable) => number {
  const profile = BALANCE.targeting.profiles[actor.aiPattern]!;
  const chance = new Map<Targetable, number>(living.map((c) => [c, 0]));
  for (const factor of TARGETING_FACTORS) {
    const weight = profile[factor];
    if (weight === 0) continue;
    const score = factorScores(factor, actor, living, attackRange);
    const total = living.reduce((sum, c) => sum + score(c), 0);
    for (const c of living) chance.set(c, chance.get(c)! + (weight * score(c)) / total);
  }
  const pullOf = (c: Targetable) => [...c.activeStatusEffects.map((s) => getStatusEffect(s.statusEffectId)), ...(isCharacter(c) ? wornForms(c) : [getSummonArchetype(c.archetypeId)])].reduce((sum, { targetPull }) => sum + (targetPull ?? 0), 0);
  const pull = new Map(living.map((c) => [c, pullOf(c)]));
  const totalPull = living.reduce((sum, c) => sum + pull.get(c)!, 0);
  if (totalPull > 0) {
    const scale = totalPull > 1 ? 1 / totalPull : 1;
    for (const c of living) chance.set(c, pull.get(c)! * scale + (1 - Math.min(1, totalPull)) * chance.get(c)!);
  }
  return (c) => chance.get(c) ?? 0;
}

/** The end of every round dims what the monster remembers of who hurt it, so the `damage` factor follows the recent fight. */
export function fadeDamageMemory(actor: Monster): void {
  if (!actor.damageTakenFrom) return;
  const decay = BALANCE.targeting.damageMemoryDecay;
  actor.damageTakenFrom = Object.fromEntries(Object.entries(actor.damageTakenFrom).map(([id, amount]) => [id, amount * decay]));
}

/**
 * Whoever a `forcesTargetOnSource` status on the monster names, when they are in the targetable pool. A loose one
 * comes after the others, and not at all for a telegraphed attack or a monster in a duel.
 */
function provokedBy(actor: Monster, pool: Targetable[], telegraphed: boolean): Targetable | undefined {
  const inDuel = actor.activeStatusEffects.some((active) => getStatusEffect(active.statusEffectId).resistsOutsiders);
  let loose: Targetable | undefined;
  for (const active of actor.activeStatusEffects) {
    const def = getStatusEffect(active.statusEffectId);
    if (!active.sourceId || !def.forcesTargetOnSource) continue;
    const source = pool.find((c) => c.id === active.sourceId);
    if (!source) continue;
    if (!def.forcesLoosely) return source;
    if (!telegraphed && !inDuel) loose ??= source;
  }
  return loose;
}

/**
 * A `redirectToAlliesChance` status turns the attack on the monster's own side: every other living
 * monster for an area attack, or as many of them as the attack had targets, picked at random. A monster
 * with no ally left hits itself. Null when no such status rolls true.
 */
function confusedTargets(actor: Monster, targetCount: number, isArea: boolean, combat: CombatState, ctx: EngineContext): Monster[] | null {
  const chance = Math.max(0, ...actor.activeStatusEffects.map((s) => getStatusEffect(s.statusEffectId).redirectToAlliesChance ?? 0));
  if (chance === 0 || !ctx.rng.chance(chance)) return null;
  const allies = livingMonsterRefs(combat, ctx)
    .map((r) => getActorByRef(r, ctx) as Monster)
    .filter((m) => m.id !== actor.id);
  if (allies.length === 0) return [actor];
  if (isArea) return allies;
  const pool = [...allies];
  const picked: Monster[] = [];
  while (picked.length < Math.max(1, targetCount) && pool.length > 0) picked.push(pool.splice(pool.indexOf(ctx.rng.pick(pool)), 1)[0]!);
  return picked;
}

/** Distinct targets, picked one at a time from the weighted pool. A skill without `targetCount` (and the basic attack) picks one; `count` overrides the roll. */
function pickTargets(
  skill: SkillDefinition | null,
  archetype: MonsterArchetype,
  actor: Monster,
  living: Targetable[],
  view: AiView,
  rng: Rng,
  count: number = (skill?.targetCount ? rng.int(skill.targetCount.min, skill.targetCount.max) : 1) + (skill?.extraTargetPerAlly ? view.allies.length : 0)
): Targetable[] {
  const base = targetingWeight(actor, living, skill?.attackRange ?? archetype.attackRange);
  const pool = [...living];
  const picked: Targetable[] = [];
  const forced = provokedBy(actor, pool, skill?.telegraph === true);
  if (forced && count > 0) {
    picked.push(forced);
    pool.splice(pool.indexOf(forced), 1);
  }
  while (picked.length < count && pool.length > 0) {
    // A tag rule nobody satisfies scores everyone 0; the base targeting decides then.
    const rulesApply = pool.some((c) => scoreWeight(base(c), skill?.targetRules, view, c) > 0);
    const next = archetype.targeting === "random" ? rng.pick(pool) : rng.weightedPick(pool, (c) => (rulesApply ? scoreWeight(base(c), skill?.targetRules, view, c) : base(c)));
    picked.push(next);
    pool.splice(pool.indexOf(next), 1);
  }
  return picked;
}

function resolveMonsterSkillTargets(skill: SkillDefinition, archetype: MonsterArchetype, actor: Monster, living: Targetable[], view: AiView, rng: Rng): Actor[] {
  // Without this, a self-targeted skill falls through to the enemy case and heals or buffs a party member.
  if (skill.target === "self") return [actor];
  if (skill.target === "allEnemies") return living;
  if (skill.target === "allAllies") return [actor, ...view.allies];
  return pickTargets(skill, archetype, actor, living, view, rng);
}

/** Each single-target hit goes to whoever guards its target; one cast never lands on the same guardian twice. */
function interceptAll(attacker: Monster, targets: Actor[], combat: CombatState, ctx: EngineContext): Actor[] {
  const mapped: Actor[] = [];
  for (const [i, target] of targets.entries()) mapped.push(interceptTarget(attacker, target, [...mapped, ...targets.slice(i + 1)], combat, ctx, targets.length === 1));
  return mapped;
}

function joinNames(actors: Actor[]): string {
  const names = actors.map((a) => a.name);
  return names.length <= 1 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")}${t("combat.targetListJoiner")}${names[names.length - 1]}`;
}

function monsterSkillLogLine(actor: Monster, skill: SkillDefinition, targets: Actor[]): string {
  if (skill.target === "allEnemies" && !(skill.effects ?? []).some((e) => e.kind === "damage")) return t("combat.useSkillPlain", { actor: actor.name, skill: skill.name });
  if (skill.target === "allEnemies") return t("combat.monsterSkillAoe", { actor: actor.name, skill: skill.name });
  if (skill.target === "self" || skill.target === "allAllies") return t("combat.useSkillPlain", { actor: actor.name, skill: skill.name });
  return t("combat.monsterSkillOnTargets", { actor: actor.name, skill: skill.name, targets: joinNames(targets) });
}

/** Starts the skill's cooldown and spends one of its uses. */
function commitSkill(actor: Monster, skill: SkillDefinition): void {
  if (skill.cooldownTurns) actor.skillCooldowns = { ...actor.skillCooldowns, [skill.id]: skill.cooldownTurns };
  if (skill.usesPerCombat !== undefined) actor.skillUses = { ...actor.skillUses, [skill.id]: (actor.skillUses?.[skill.id] ?? 0) + 1 };
}

function dealsDamage(skill: SkillDefinition): boolean {
  return (skill.effects ?? []).some((e) => e.kind === "damage");
}

function useMonsterSkill(skill: SkillDefinition, archetype: MonsterArchetype, actor: Monster, living: Targetable[], view: AiView, combat: CombatState, ctx: EngineContext): boolean {
  let targets = resolveMonsterSkillTargets(skill, archetype, actor, living, view, ctx.rng);
  let turned: Actor[] | null | undefined;
  if (skill.target === "singleEnemy" || skill.target === "allEnemies") {
    turned = confusedTargets(actor, targets.length, skill.target === "allEnemies", combat, ctx);
    if (turned) {
      combat.log.push({ text: t("combat.confusedAttack", { actor: actor.name }), kind: "info" });
      targets = turned;
    } else if (skill.target === "singleEnemy" && !skill.cannotBeIntercepted && dealsDamage(skill)) {
      targets = interceptAll(actor, targets, combat, ctx);
    }
  }
  if (dealsDamage(skill)) ctx.monsterActionStarted?.(targets, skill.target === "singleEnemy" && targets.length === 1);
  commitSkill(actor, skill);
  combat.log.push({ text: monsterSkillLogLine(actor, skill, targets), kind: skill.target === "self" || skill.target === "allAllies" ? "info" : "attack" });
  if (skill.alliesStrikeFirst && !turned) {
    for (const [i, ally] of view.allies.entries()) {
      const target = targets[i % targets.length]!;
      if (ally.hp <= 0 || target.hp <= 0 || hasStunningStatus(ally)) continue;
      noteAffected(combat, target);
      ctx.monsterStrikes?.(ally);
      landBasicAttack(ally, target, skill.alliesStrikeFirst.offenseMultiplierPercent, combat, ctx);
      settleBrokenSeals(ally, combat, ctx);
    }
    ctx.monsterStrikes?.(actor);
  }
  ctx.monsterSkillStarted?.(skill.id);
  applySkillEffects(skill, actor, targets, combat, { ...ctx, allowArtifactDispel: true }, combat.log);
  return dealsDamage(skill);
}

/** One plain blow by `actor` at `target`: the rolls to hit and to dodge, the damage, and everything a landed monster hit sets off. */
function landBasicAttack(actor: Monster, target: Actor, offenseMultiplierPercent: number, combat: CombatState, ctx: EngineContext): void {
  if (!rollHits(actor, target, ctx.party, () => ctx.rng.next())) {
    noteMiss(combat, target);
    combat.log.push({ text: missText(actor, target), kind: "info" });
    return;
  }
  if (isCharacter(target) && rollDodge(target, ctx.rng, combat)) {
    ctx.artifactNaturalDodge?.(target.id, actor);
    noteMiss(combat, target);
    combat.log.push({ text: t("combat.dodge", { target: target.name, actor: actor.name }), kind: "info" });
    noteDodge(target, combat);
    return;
  }
  if (isCharacter(target) && strikeAfterimage(target, actor, combat, ctx)) {
    ctx.artifactNaturalDodge?.(target.id, actor);
    noteMiss(combat, target);
    return;
  }
  combat.log.push({ text: t("combat.basicAttack", { actor: actor.name, target: target.name }), kind: "attack" });
  const absorbed = { total: 0 };
  const damageDealt = resolveSkillEffect({ kind: "damage", amount: 0, offenseMultiplierPercent }, actor, target, {
    log: combat.log, floorDepth: ctx.floorDepth, party: ctx.party, ...ctx.monsterArtifactObservation,
    cancelHostileStatus: ctx.cancelHostileStatus && (hero => ctx.cancelHostileStatus!(hero, combat.log)),
    shutsOutContact: (hero, touch) => shutOut(touch, hero, ctx.party, combat, combat.log),
    shareIncomingHit: planDamageShare(actor, [target], ctx.party, combat, ctx.rng).share,
    rollDamage: () => ctx.rng.next(), shieldAbsorbed: absorbed,
  });
  if (damageDealt > 0 && isCharacter(target)) applyArtifactReflectDamage(target, actor, damageDealt - absorbed.total, combat.log, ctx.party, combat);
  if (damageDealt > 0) applyMonsterHitFear(actor, target, combat, ctx);
  if (damageDealt > 0) onStruckByMonster(target, actor, combat, ctx);
}

/**
 * Fills one icon of a boss's telegraph meter at the start of each of its own turns, lost ones included.
 * The icon before the last resolves the telegraph's `chargeEffects` on the boss and warns the party.
 */
export function fillTelegraphMeter(actor: Monster, combat: CombatState, ctx: EngineContext): void {
  if (actor.tier !== "boss") return;
  const telegraph = getBossTelegraph(getArchetype(actor.archetypeId), actor.barIndex);
  if (!telegraph || (actor.telegraphMeter ?? 0) >= telegraph.meterLength) return;
  actor.telegraphMeter = (actor.telegraphMeter ?? 0) + 1;
  if (actor.telegraphMeter !== telegraph.meterLength - 1) return;
  const skill = getMonsterSkill(telegraph.skillId);
  if (!skill.chargeEffects?.length) return;
  combat.log.push({ text: t("combat.telegraphChargeAoe", { actor: actor.name, skill: skill.name }), kind: "info" });
  applySkillEffects({ ...skill, target: "self", effects: skill.chargeEffects }, actor, [actor], combat, ctx, combat.log);
}

/** Use the same attack contribution for the actual release and the bot's preview. */
export function sacrificeSkill(skill: SkillDefinition, count: number): SkillDefinition {
  const tribute = skill.sacrificeSummonsAttackPercent;
  if (!tribute || !count) return skill;
  return { ...skill, effects: skill.effects?.map(e => e.kind === "damage"
    ? { ...e, offenseMultiplierPercent: (e.offenseMultiplierPercent ?? 100) + count * tribute }
    : e) };
}

/** Empties the meter and lands the telegraph: an area one on everyone alive, a single-target one on whoever normal targeting picks now. */
function releaseTelegraph(skill: SkillDefinition, archetype: MonsterArchetype, actor: Monster, living: Targetable[], view: AiView, combat: CombatState, ctx: EngineContext): boolean {
  let targets = resolveMonsterSkillTargets(skill, archetype, actor, living, view, ctx.rng);
  if (skill.target === "singleEnemy" && !skill.cannotBeIntercepted && dealsDamage(skill)) targets = interceptAll(actor, targets, combat, ctx);
  if (dealsDamage(skill)) ctx.monsterActionStarted?.(targets, skill.target === "singleEnemy" && targets.length === 1);
  const tribute = skill.sacrificeSummonsAttackPercent;
  if (tribute) {
    const soldiers = livingMonsterRefs(combat, ctx).map(ref => getActorByRef(ref, ctx) as Monster)
      .filter(add => add.summonerId === actor.id);
    for (const soldier of soldiers) {
      soldier.hp = 0;
      combat.log.push({ text: t("combat.monsterSacrifice", { actor: actor.name, summon: soldier.name }), kind: "death" });
    }
    skill = sacrificeSkill(skill, soldiers.length);
  }
  actor.telegraphMeter = 0;
  combat.log.push({ text: t("combat.telegraphRelease", { actor: actor.name, skill: skill.name }), kind: "attack" });
  ctx.monsterSkillStarted?.(skill.id);
  applySkillEffects(skill, actor, targets, combat, ctx, combat.log);
  return dealsDamage(skill);
}

export function runMonsterTurn(ref: CombatantRef, combat: CombatState, ctx: EngineContext,
  hooks?: Pick<ArtifactRoundHooks, "beginAction" | "splitIncomingHit" | "onHostileStatus" | "onHostileActionStarted" | "onHostileDamage" | "onHostileHit" | "onInterceptionProposed" | "onOrdinaryFear" | "onEvadableHit">): void {
  const actor = getActorByRef(ref, ctx) as Monster;
  const damage = new Map<Id, { hpLost: number; shieldAbsorbed: number; absorbedWhole: boolean }>();
  const interceptions = new Map<Id, Character>();
  const guardRecovery = new Map<Id, ArtifactGuardRecovery>();
  const highestAggroTargets = new Set<Id>();
  let mitigation: Map<Id, number> | undefined;
  let singleTarget = false;
  let attackId: number | undefined;
  let striker = actor;
  const usedBlocks = new Set<string>();
  const evaded = new Set<Id>();
  const fearTransfers = new Set<Id>();
  const afflictedWearers = new Set<Id>();
  const actionCtx: EngineContext = hooks ? {
    ...ctx,
    cancelHostileStatus: (target, log) => hooks.onHostileStatus(target, log, attackId),
    ordinaryFear: (target, amount, hostile, log) => hooks.onOrdinaryFear(target, amount, hostile, log, fearTransfers),
    monsterArtifactGuard: (ally, candidates) => {
      const selection = hooks.onInterceptionProposed(ally, candidates);
      if (!selection) return undefined;
      guardRecovery.set(selection.guardian.id, selection.recovery);
      return selection.guardian;
    },
    monsterIntercepted: (target, guardian) => interceptions.set(guardian.id, target),
    monsterStrikes: (monster) => (striker = monster),
    monsterActionStarted: (actors, aimedAtOne) => {
      attackId = hooks.beginAction().sequence;
      singleTarget = aimedAtOne;
      const highestAggro = Math.max(-Infinity, ...ctx.party.filter((member) => member.isAlive && member.hp > 0).map((member) => member.aggro));
      for (const target of actors) {
        if (isCharacter(target) && target.aggro === highestAggro) highestAggroTargets.add(target.id);
      }
      const targets: ArtifactHostileTarget[] = actors.filter((target) => isCharacter(target) || isSummon(target))
        .map((target) => ({ target, interceptedAlly: interceptions.get(target.id) }));
      if (targets.length) mitigation = hooks.onHostileActionStarted(targets, actor.speed, combat.log);
    },
    monsterArtifactObservation: {
      effectSource: { kind: "basicAttack", actorId: actor.id },
      splitIncomingHit: (target, rawDamage) => attackId === undefined ? undefined : hooks.splitIncomingHit?.(attackId, target, rawDamage),
      evadeIncomingArtifactHit: (targetId) => {
        const target = ctx.party.find((member) => member.id === targetId);
        if (!singleTarget || evaded.has(targetId) || !target) return false;
        if (!hooks.onEvadableHit(targetId, combat.log, actor)) return false;
        evaded.add(targetId);
        noteDodge(target, combat);
        noteMiss(combat, target);
        return true;
      },
      reduceIncomingArtifactHit: (targetId, damage, transferred) => {
        if (damage <= 0) return damage;
        const cap = Math.floor(damage * BALANCE.artifacts.mitigationCapPercent / 100);
        const multiplier = mitigation?.get(targetId) ?? 1;
        let blocked = Math.min(cap, damage - Math.round(damage * multiplier));
        const hero = ctx.party.find((member) => member.id === targetId);
        if (!hero) return damage - blocked;
        blocked = Math.min(cap, blocked + Math.round(((damage - blocked) * mitigationPercent(hero, combat, { party: ctx.party, skillId, attackerId: striker.id })) / 100));
        return damage - hooks.onHostileHit(targetId, singleTarget && !transferred, damage, blocked, usedBlocks);
      },
      onArtifactObservation: (observation) => {
        if (observation.kind !== "damage" || !observation.hostile) return;
        const absorbedWhole = observation.outcome === "absorbed";
        if (!observation.hpLost && !absorbedWhole) return;
        if (observation.outcome === "killed" && ctx.monsters.some((monster) => monster.id === observation.targetId)) ctx.recordArtifactDeathSource?.(observation.targetId, "direct");
        const recipient = [...ctx.party, ...ctx.summons].find((member) => member.id === observation.targetId);
        if (recipient) {
          if (observation.transferred) noteAffected(combat, recipient);
          if (observation.outcome === "killed" && isSummon(recipient)) ctx.summonEndCauses?.set(recipient.id, "enemyAttack");
          hooks.onHostileDamage([{ target: recipient, hpBefore: observation.hpBefore, hpAfter: observation.hpAfter, hpLost: observation.hpLost,
            shieldBefore: observation.shieldBefore, shieldAbsorbed: observation.shieldAbsorbed, absorbedWhole,
            brokenArtifactShieldInstanceIds: observation.brokenArtifactShieldInstanceIds, transferred: observation.transferred,
            highestAggro: highestAggroTargets.has(recipient.id) }],
          true, combat.log, actor, undefined, { attackId, enemyHit: true, sourceKind: "enemy" });
        }
        const total = damage.get(observation.targetId) ?? { hpLost: 0, shieldAbsorbed: 0, absorbedWhole: false };
        if (observation.hpLost > 0) {
          recordHostileHpLoss(ctx, observation.targetId, actor.id);
          const bearer = ctx.party.find((member) => member.id === observation.targetId);
          if (bearer?.activeStatusEffects.some((status) => !isHelpfulStatusEffect(getStatusEffect(status.statusEffectId)))) afflictedWearers.add(bearer.id);
        }
        total.hpLost += observation.hpLost;
        total.shieldAbsorbed += observation.shieldAbsorbed;
        total.absorbedWhole ||= absorbedWhole;
        damage.set(observation.targetId, total);
      },
    },
  } : { ...ctx };
  let skillId: Id | undefined;
  actionCtx.monsterSkillStarted = (id) => (skillId = id);
  let completed = false;
  try {
    const action = takeMonsterTurn(actor, combat, actionCtx);
    if (action !== null) rollMineStep(actor, combat, ctx, combat.log, action);
    if (hooks && (damage.size || guardRecovery.size)) {
      const targets = [...ctx.party, ...ctx.summons].flatMap((target) => {
        const total = damage.get(target.id);
        const recovery = guardRecovery.get(target.id);
        return total || recovery ? [{
          target, hpLost: total?.hpLost ?? 0, shieldAbsorbed: total?.shieldAbsorbed ?? 0, absorbedWhole: total?.absorbedWhole,
          interceptedAlly: interceptions.get(target.id), highestAggro: highestAggroTargets.has(target.id), guardRecovery: recovery, afflicted: afflictedWearers.has(target.id),
        }] : [];
      });
      if (targets.length) hooks.onHostileDamage(targets, true, combat.log, actor, livingTargetableMonsterRefs(combat, ctx).map((ref) => getActorByRef(ref, ctx) as Monster));
    }
    completed = true;
  } finally {
    // Here so that a turn that throws leaves no hit mark behind.
    const hit = answerEnemyHits(ctx.party, combat);
    const afterimages = takeStruckAfterimages(combat);
    if (completed) answerEnemyAction({ attacker: actor, hit, skillId, afterimages }, combat, ctx);
    finishMonsterTurn(actor, combat, ctx);
  }
}

/** What passes with every one of a monster's own turns, whether it acted, was stunned, or lost the turn to an Overwatch shot. */
export function finishMonsterTurn(actor: Monster, combat: CombatState, ctx: EngineContext): void {
  advanceMonsterCooldowns(actor);
  advanceShellAfterOwnTurn(actor, ctx.rng, { log: combat.log });
}

/** Whether the monster made a damaging action, the kind that can step on a mine. */
function takeMonsterTurn(actor: Monster, combat: CombatState, ctx: EngineContext): boolean | null {
  if (hasStunningStatus(actor)) {
    combat.log.push({ text: t("combat.stunnedSkipTurn", { actor: actor.name }), kind: "info" });
    noteLostTurn(combat, actor);
    return null;
  }

  const living = livingPlayerSideEnemyFacingRefs(combat, ctx).map((r) => getActorByRef(r, ctx) as Targetable);
  if (living.length === 0) return null;

  if (rollSelfHarmOnAct(actor, combat, ctx)) return null;

  applyOnActStatuses(actor, combat, ctx);
  if (actor.hp <= 0) return null;

  const archetype = getArchetype(actor.archetypeId);
  const view = monsterAiView(actor, combat, ctx);

  // A silenced monster still crosses into a new phase, but every skill of its own choosing is locked.
  const silenced = actor.activeStatusEffects.some((s) => getStatusEffect(s.statusEffectId).silences);

  if (actor.barEntryPending) {
    actor.barEntryPending = false;
    actor.telegraphMeter = archetype.bars![actor.barIndex ?? 0]!.startingMeter ?? 0;
    combat.log.push({ text: t("combat.monsterPhase", { actor: actor.name }), kind: "info" });
    const bar = archetype.bars![actor.barIndex ?? 0]!;
    // Older saves can have an entry pending without the immediate buff.
    if (bar.protectedEntry === "buff" && actor.activeStatusEffects.some(s => s.statusEffectId === bar.expireOnExitStatusId)) return false;
    const onEnter = bar.onEnterSkillId;
    if (onEnter !== undefined) return useMonsterSkill(getMonsterSkill(onEnter), archetype, actor, living, view, combat, ctx);
  }

  const telegraph = actor.tier === "boss" ? getBossTelegraph(archetype, actor.barIndex) : undefined;
  if (telegraph && !silenced && (actor.telegraphMeter ?? 0) >= telegraph.meterLength) {
    return releaseTelegraph(getMonsterSkill(telegraph.skillId), archetype, actor, living, view, combat, ctx);
  }

  const phase = phaseToEnter(archetype, actor);
  if (phase !== undefined) {
    actor.enteredPhaseIndexes = [...(actor.enteredPhaseIndexes ?? []), phase];
    combat.log.push({ text: t("combat.monsterPhase", { actor: actor.name }), kind: "info" });
    const { onEnterSkillId: onEnter, fillMeterOnEntry } = archetype.phases![phase]!;
    // The release check has passed, leaving the party a turn to respond.
    if (fillMeterOnEntry && telegraph) actor.telegraphMeter = telegraph.meterLength;
    if (onEnter !== undefined) return useMonsterSkill(getMonsterSkill(onEnter), archetype, actor, living, view, combat, ctx);
  }

  // skillIds spans every tier, so this must pick a self-targeted skill, not just the first one.
  if (!silenced && actor.tier === "normal" && archetype.aiPattern === "defensive" && actor.hp < actor.maxHp * BALANCE.combat.defensiveLowHpThresholdFraction) {
    const tierWeights = currentWeights(archetype, actor, view) ?? {};
    const selfSkillId = archetype.skillIds.find((id) => id in tierWeights && getMonsterSkill(id).target === "self");
    if (selfSkillId !== undefined) {
      const skill = getMonsterSkill(selfSkillId);
      if (skillReady(skill, actor, view) && ctx.rng.chance(BALANCE.combat.defensiveLowHpSkillChance)) {
        return useMonsterSkill(skill, archetype, actor, living, view, combat, ctx);
      }
    }
  }

  const skillId = silenced ? null : pickMonsterAction(archetype, actor, view, ctx.rng);
  if (skillId !== null) return useMonsterSkill(getMonsterSkill(skillId), archetype, actor, living, view, combat, ctx);

  const turned = confusedTargets(actor, 1, false, combat, ctx);
  if (turned) {
    const victim = turned[0]!;
    combat.log.push({ text: t("combat.confusedAttack", { actor: actor.name }), kind: "info" });
    noteBasicAttack(combat, actor, victim);
    combat.log.push({ text: t("combat.basicAttack", { actor: actor.name, target: victim.name }), kind: "attack" });
    resolveSkillEffect({ kind: "damage", amount: 0 }, actor, victim, { log: combat.log, floorDepth: ctx.floorDepth, party: ctx.party, rollDamage: () => ctx.rng.next() });
    return true;
  }
  const target = interceptTarget(actor, pickTargets(null, archetype, actor, living, view, ctx.rng)[0]!, [], combat, ctx);
  ctx.monsterActionStarted?.([target], true);
  noteBasicAttack(combat, actor, target);
  landBasicAttack(actor, target, 100, combat, ctx);
  return true;
}
