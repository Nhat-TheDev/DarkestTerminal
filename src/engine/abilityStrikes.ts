import type { AbilityEffect, Character, CombatState, CounterId, DamageType, FaceStat, Monster, SkillDefinition, SkillEffect, SkillEffectKind } from "../types";
import { getStatusEffect, isInert, statusDisplayName } from "../data/statusEffects";
import { t } from "../data/strings";
import { counterLimit, counterValue, takeFromCounter } from "./abilityCounters";
import { legacyAbilityEntries } from "./abilityEffects";
import { fightStateOf, type CastPower } from "./abilityFight";
import { isMonster, type Actor } from "./actors";
import { legacyCombatEffects } from "./artifacts";
import { applySkillEffects, creditDrainKill, hasOwnPopulation } from "./combatCast";
import { getActorByRef, isCombatOver, isUntargetable, livingTargetableMonsterRefs, type EngineContext } from "./combatRefs";
import { scaleDamageAndHeal } from "./combatHits";
import { noteAffected, noteBasicAttack } from "./logSession";
import { grantArtifactShield } from "./artifactEffects";
import { outcome } from "./damageMath";
import { characterBaseStats } from "./party";
import { drainRemaining, expireStatusEffect, isActorAlive, resolveSkillEffect } from "./resolver";
import { costsActions, isHelpfulStatusEffect, longerHeld } from "./statusRoles";
import type { UpgradedSkill } from "../data/classes";

export interface AbilityHit {
  /** Share of the hero's higher offense. */
  percent: number;
  flat?: number;
  outputPercent?: number;
  animation: string | null;
  name: string;
  /** Left out, the higher offense picks physical or magic. */
  damageType?: DamageType;
}

/** The damage effect such a hit resolves. */
export function abilityHitEffect(hero: Character, hit: Pick<AbilityHit, "percent" | "flat" | "outputPercent" | "animation" | "damageType">): { effect: SkillEffect; isMagic: boolean } {
  const isMagic = hero.magicPower > hero.attack;
  const effect: SkillEffect = { kind: "damage", amount: hit.flat, offenseMultiplierPercent: hit.percent, damageType: hit.damageType ?? (isMagic ? "magic" : "physical"), animation: hit.animation };
  return { effect: scaleDamageAndHeal(effect, 1 + (hit.outputPercent ?? 0) / 100), isMagic };
}

/** A kill is credited to the hero. Returns the HP the hit took. */
export function strikeWith(hero: Character, target: Monster, hit: AbilityHit, combat: CombatState, ctx: EngineContext): number {
  const { effect, isMagic } = abilityHitEffect(hero, hit);
  noteBasicAttack(combat, hero, target);
  const before = target.hp;
  const absorbed = { total: 0 };
  const dealt = resolveSkillEffect(effect, hero, target, {
    log: combat.log,
    floorDepth: ctx.floorDepth,
    party: ctx.party,
    rollDamage: () => ctx.rng.next(),
    isCrit: false,
    isMagic,
    skillName: hit.name,
    indirect: true,
    noReflect: true,
    noDirectExposure: true,
    shieldAbsorbed: absorbed,
  });
  if (!isActorAlive(target)) creditDrainKill(hero, target, ctx, combat.log, "direct");
  return Math.min(before, dealt - absorbed.total);
}

/** Every enemy that can be targeted, in the order they stand; the list is read once, before the first hit. */
export function strikeAll(hero: Character, hit: AbilityHit, combat: CombatState, ctx: EngineContext): number {
  let taken = 0;
  for (const ref of livingTargetableMonsterRefs(combat, ctx)) {
    const target = getActorByRef(ref, ctx) as Monster;
    if (isActorAlive(target)) taken += strikeWith(hero, target, hit, combat, ctx);
  }
  return taken;
}

function dueBlast(hero: Character, combat: CombatState) {
  const entries = legacyAbilityEntries(hero);
  for (const { effect, sourceName } of entries) {
    if (effect.kind !== "counterBlast") continue;
    const held = counterValue(hero, effect.counter, combat);
    const full = held >= counterLimit(hero, effect.counter);
    if (held === 0 || (effect.needsFull && !full) || held < (effect.spends ?? 0)) continue;
    const points = effect.spends ?? held;
    const widened = full && entries.some((entry) => entry.effect.kind === "counterBlastToAll" && entry.effect.counter === effect.counter);
    return { effect, points, name: sourceName, widened, reach: widened ? "all" as const : effect.reach };
  }
  return null;
}

/** What the next landed basic attack would release, null when nothing. `widened` when a full counter reaches past the usual. */
export function pendingBlast(hero: Character, combat: CombatState): { counter: CounterId; points: number; percent: number; reach: Extract<AbilityEffect, { kind: "counterBlast" }>["reach"]; widened?: true } | null {
  const due = dueBlast(hero, combat);
  return due && { counter: due.effect.counter, points: due.points, percent: due.effect.percent, reach: due.reach, ...(due.widened ? { widened: true as const } : {}) };
}

/** Call once a basic attack has landed. A blast that reaches its target takes a random enemy when that one is gone. */
export function releaseBlast(hero: Character, attack: { targets: readonly Actor[]; power: CastPower }, combat: CombatState, ctx: EngineContext): void {
  const due = dueBlast(hero, combat);
  const open = livingTargetableMonsterRefs(combat, ctx).map((ref) => getActorByRef(ref, ctx) as Monster);
  if (!due || open.length === 0) return;
  const { effect, points, name, reach } = due;
  const kept = legacyCombatEffects(hero).reduce((total, e) => (e.kind === "blastKeeps" ? total + Math.floor((points * e.percent) / 100) : total), 0);
  takeFromCounter(hero, effect.counter, points - kept, combat);
  combat.log.push({ text: t(`combat.blast.${effect.counter}`, { actor: hero.name, points }), kind: "attack" });
  const hit: AbilityHit = { percent: effect.percent * points, outputPercent: attack.power.outputPercent, animation: effect.animation, name, damageType: effect.damageType };
  const struck = reach === "all" ? open : [open.find((monster) => attack.targets.includes(monster)) ?? ctx.rng.pick(open)];
  burnOff(hero, struck, combat, ctx);
  const taken = reach === "all" ? strikeAll(hero, hit, combat, ctx) : isActorAlive(struck[0]!) ? strikeWith(hero, struck[0]!, hit, combat, ctx) : 0;
  afterBlast(hero, struck, combat);
  warmAllies(hero, combat, ctx);
  healFromBlast(hero, taken, combat, ctx);
}

function burnOff(hero: Character, struck: readonly Monster[], combat: CombatState, ctx: EngineContext): void {
  for (const effect of legacyCombatEffects(hero)) {
    if (effect.kind !== "blastBurst") continue;
    const status = statusDisplayName(getStatusEffect(effect.statusEffectId));
    for (const target of struck) {
      const active = target.activeStatusEffects.find((s) => s.statusEffectId === effect.statusEffectId);
      if (!active || !isActorAlive(target)) continue;
      drainRemaining(target, active, { log: combat.log, floorDepth: ctx.floorDepth, party: ctx.party }, (amount) => ({ text: t("combat.statusBurnsOff", { status, target: target.name, amount }) }));
      if (!isActorAlive(target)) creditDrainKill(hero, target, ctx, combat.log);
    }
  }
}

/** What a blast does for the other heroes. */
function warmAllies(hero: Character, combat: CombatState, ctx: EngineContext): void {
  const effects = legacyCombatEffects(hero);
  const allies = ctx.party.filter((ally) => ally !== hero && ally.isAlive && !isInert(ally));
  for (const effect of effects) {
    if (effect.kind === "blastCleanse") {
      for (const ally of allies) cleanseWorst(ally, effect.count, combat);
    } else if (effect.kind === "blastAllyStatus") {
      for (const ally of allies) {
        noteAffected(combat, ally);
        resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: effect.statusEffectId, durationTurns: effect.durationTurns }, hero, ally, { log: combat.log });
      }
    }
  }
}

/** A status that costs a turn first, then the ones with the most turns left. */
function cleanseWorst(ally: Character, count: number, combat: CombatState): void {
  const worst = ally.activeStatusEffects
    .filter((active) => {
      const def = getStatusEffect(active.statusEffectId);
      return !isHelpfulStatusEffect(def) && !def.uncleansable;
    })
    .sort((a, b) => Number(costsActions(getStatusEffect(b.statusEffectId))) - Number(costsActions(getStatusEffect(a.statusEffectId)))
      || (b.turnsRemaining ?? Infinity) - (a.turnsRemaining ?? Infinity));
  for (const active of worst.slice(0, count)) {
    noteAffected(combat, ally);
    expireStatusEffect(ally, active, { log: combat.log, removalVisuals: true });
  }
}

function healFromBlast(hero: Character, taken: number, combat: CombatState, ctx: EngineContext): void {
  const effects = legacyCombatEffects(hero);
  const percentOf = (kind: "blastHeal" | "blastHealShare") => effects.reduce((total, effect) => (effect.kind === kind ? total + effect.percent : total), 0);
  const amount = Math.round((taken * percentOf("blastHeal")) / 100);
  const share = Math.round((amount * percentOf("blastHealShare")) / 100);
  for (const target of ctx.party) {
    const healed = target === hero ? amount : share;
    if (healed <= 0 || !target.isAlive || isInert(target) || target.hp >= target.maxHp) continue;
    noteAffected(combat, target);
    resolveSkillEffect({ kind: "heal", amount: healed }, hero, target, { log: combat.log });
  }
}

function afterBlast(hero: Character, struck: readonly Monster[], combat: CombatState): void {
  for (const effect of legacyCombatEffects(hero)) {
    if (effect.kind === "blastShield") shieldFromBlast(hero, effect.percent, combat);
    if (effect.kind !== "blastStatus") continue;
    for (const target of struck.filter(isActorAlive)) {
      const [statusEffectId, turns] = target.tier === "normal" ? [effect.statusEffectId, effect.durationTurns] : [effect.guardStatusEffectId, effect.guardDurationTurns];
      if (longerHeld(getStatusEffect(statusEffectId), target.activeStatusEffects, turns)) continue;
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId, durationTurns: turns }, hero, target, { log: combat.log });
    }
  }
}

// Not an instance id, so no Artifact takes this shield for its own.
const BURST_SHIELD_ID = "ability-burst";

function shieldFromBlast(hero: Character, percent: number, combat: CombatState): void {
  const baseMaxHp = characterBaseStats(hero).maxHp;
  const added = grantArtifactShield(hero, { artifactInstanceId: BURST_SHIELD_ID, amount: Math.round((baseMaxHp * percent) / 100), repairable: false, ofAbility: true }, baseMaxHp);
  if (added <= 0) return;
  noteAffected(combat, hero);
  combat.log.push({ text: t("artifact.shieldGranted", { target: hero.name, amount: added }), kind: "buff", ...outcome(hero, "buff", hero.id) });
}

/** What puts something on the field or changes the caster is not done twice. */
const ONCE_ONLY: ReadonlySet<SkillEffectKind> = new Set(["summon", "summonMonster", "commandSummons", "shiftForm", "overlayForm", "throwDice", "placeFieldStatus", "detonateDevices"]);

function statusesOf(effect: SkillEffect) {
  const ids = [effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? []), ...Object.values(effect.statusByTargetRole ?? {}), effect.onHitStatus?.statusEffectId];
  return ids.flatMap((id) => (id ? [getStatusEffect(id)] : []));
}

function isOnceOnly(effect: SkillEffect): boolean {
  return ONCE_ONLY.has(effect.kind)
    || statusesOf(effect).some((status) => status.channelSkillId || status.detonation || status.stepTrigger || status.triggersOverwatch || status.standsForOne);
}

export function isRepeatable(skill: SkillDefinition): boolean {
  return !(skill.effects ?? []).some(isOnceOnly);
}

/** The skill without what cannot be done again or lands elsewhere, null when no damage is left. */
export function damageLeft(skill: SkillDefinition): SkillDefinition | null {
  const effects = (skill.effects ?? []).filter((effect) => !isOnceOnly(effect) && !hasOwnPopulation(effect, skill) && effect.target !== "randomOtherEnemy");
  return effects.some((effect) => effect.kind === "damage") ? { ...skill, effects } : null;
}

/** The hero's effect that does every nth action twice. */
export function repeatOf(hero: Character): Extract<AbilityEffect, { kind: "repeatAction" }> | undefined {
  return legacyCombatEffects(hero).find((effect) => effect.kind === "repeatAction");
}

/** True when the hero's next action happens twice. */
export function repeatDue(hero: Character, combat: CombatState): boolean {
  const repeat = repeatOf(hero);
  return !!repeat && ((combat.abilityFight?.[hero.id]?.actionsTaken ?? 0) + 1) % repeat.every === 0;
}

/** Call once for each action a hero carries out. */
export function countAction(hero: Character, combat: CombatState): void {
  if (!repeatOf(hero)) return;
  const state = fightStateOf(hero.id, combat);
  state.actionsTaken = (state.actionsTaken ?? 0) + 1;
}

/** The skill as its second time casts it: it drinks nothing back and costs nobody another turn. With `alone`, only what lands on the given targets is left. */
function secondTime(skill: SkillDefinition, alone: boolean): SkillDefinition {
  const effects = (skill.effects ?? []).flatMap((effect): SkillEffect[] => {
    if (alone && (hasOwnPopulation(effect, skill) || effect.target === "randomOtherEnemy")) return [];
    if (effect.kind === "applyStatusEffect" && statusesOf(effect).some(costsActions)) return [];
    const rider = effect.onHitStatus && costsActions(getStatusEffect(effect.onHitStatus.statusEffectId)) ? undefined : effect.onHitStatus;
    return [{ ...effect, onHitStatus: rider, lifestealPercent: undefined, ...(alone ? { overflowDamage: undefined } : {}) }];
  });
  const lowHp = skill.casterHpBelowBonus;
  return { ...skill, effects, ...(lowHp ? { casterHpBelowBonus: { ...lowHp, lifestealPercent: undefined } } : {}) };
}

export interface Repeat {
  skill: SkillDefinition;
  targets: readonly Actor[];
  percent: number;
  power: CastPower;
  /** The party resource's share of the first cast; without it, the share of this moment. */
  resourcePercent?: number;
  onlyTargets?: true;
  /** Logged when the repeat happens. */
  line: string;
  /** The first cast's face, die and upgrade. */
  face?: FaceStat;
  die?: number;
  upgrade?: Pick<UpgradedSkill, "rank" | "overchargePercent">;
}

/**
 * Casts a skill again, free, on whoever of `targets` still stands. A single enemy that fell gives way to a random one,
 * unless `onlyTargets`; with nobody left, nothing happens. Returns whether
 * it was cast.
 */
export function repeatAction(hero: Character, repeat: Repeat, combat: CombatState, ctx: EngineContext): boolean {
  const { skill, targets, onlyTargets } = repeat;
  if (!hero.isAlive || isInert(hero) || isCombatOver(combat, ctx)) return false;
  let standing = targets.filter((target) => isActorAlive(target) && !isInert(target) && !(isMonster(target) && isUntargetable(target)));
  const picksEnemy = skill.target === "singleEnemy" || (skill.target === "singleAllyOrEnemy" && targets.some(isMonster));
  if (standing.length === 0 && picksEnemy && !onlyTargets) {
    const open = livingTargetableMonsterRefs(combat, ctx);
    if (open.length > 0) standing = [getActorByRef(ctx.rng.pick(open), ctx)];
  }
  if (standing.length === 0) return false;
  combat.log.push({ text: repeat.line, kind: "info" });
  applySkillEffects(secondTime(skill, onlyTargets === true), hero, standing, combat, ctx, combat.log, {
    repeated: true,
    power: repeat.power,
    face: repeat.face,
    die: repeat.die,
    upgrade: repeat.upgrade,
    resourcePercent: repeat.resourcePercent,
    observation: { strengthPercent: repeat.percent, keepsLostTurn: true, ignoreFearDamagePenalty: ctx.ignoreArtifactFearPenalty?.(hero) },
  });
  return true;
}
