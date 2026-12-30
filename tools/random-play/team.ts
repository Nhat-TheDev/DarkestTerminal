import type { App } from "../../src/ui/app";
import type { Game } from "../../src/engine/game";
import { getActorByRef, channelStatus, checkSkillUsable, coinFlipWinChance, isCommandSkill, withBasicAttackOverride } from "../../src/engine/combat";
import { getForm } from "../../src/data/forms";
import { tickOverlay, wearOverlay, wearShape } from "../../src/engine/forms";
import { activeFormId, getClass, getEffectiveSkill, getSkill, skillInForm, ownPassiveRank, passiveFormBonus, effectiveCombatRole } from "../../src/data/classes";
import { bloodGift, templeActionsAvailable } from "../../src/engine/temple";
import { forecastDamage, resolveSkillEffect, getFearTier, getFearAccuracyPenalty, isCharacter, openWounds, placedOffense, tickDotEffects, tickStatModEffects, tickSpecialEffects, specialStatusSnapshot, expireStatusEffect, type Actor } from "../../src/engine/resolver";
import { sacrificeSkill } from "../../src/engine/monsterAI";
import { getArchetype, getBossTelegraph, getMonsterSkill } from "../../src/data/monsters";
import { barsOf } from "../../src/engine/monsterBars";
import type { Rng } from "../../src/engine/rng";
import { pendingReflectionOptions } from "../../src/ui/screens/events";
import { getRoom } from "../../src/engine/dungeon";
import { focusDraw } from "../../src/engine/focus";
import { forgeTargetError } from "../../src/engine/forge";
import { forgePaymentOptions } from "../../src/ui/screens/forge";
import { getArtifact } from "../../src/data/artifacts";
import { getStatusEffect, isInert, statusSatisfiesRequirement } from "../../src/data/statusEffects";
import { BALANCE } from "../../src/data/balanceConfig";
import { CAMP_KIT_ITEM_ID } from "../../src/data/items";
import { getSummonArchetype, getSummonCast, getSummonSkill } from "../../src/data/summons";
import { combatInventoryEntries, ownedArtifactEntries, skillEntries } from "../../src/ui/state";
import { ITEM_PAGE_SIZE, PAGE_SIZE } from "../../src/ui/pagination";
import type { Character, CombatantRef, Id, ItemDefinition, Monster, Room, SkillDefinition, SkillEffect, StatusEffectDefinition, ActiveStatusEffect, Summon } from "../../src/types";
import type { FooterInfo } from "./checks";
import { SATIETY_TARGET } from "./curve";

export type Role = "tank" | "healer" | "striker";

export interface Team {
  name: string;
  /** A member does what each of its roles asks: a healer heals early and keeps MP for it, a tank opens with support. */
  members: { classId: Id; roles: Role[] }[];
}

export const TEAMS: Team[] = [
  { name: "Bulwark", members: [{ classId: "knight", roles: ["tank"] }, { classId: "acolyte", roles: ["healer"] }, { classId: "mage", roles: ["striker"] }, { classId: "rogue", roles: ["striker"] }] },
  { name: "Oath", members: [{ classId: "paladin", roles: ["tank"] }, { classId: "plague-doctor", roles: ["healer"] }, { classId: "archer", roles: ["striker"] }, { classId: "warlock", roles: ["striker"] }] },
  { name: "Conjurers", members: [{ classId: "viking", roles: ["tank"] }, { classId: "acolyte", roles: ["healer"] }, { classId: "summoner", roles: ["striker"] }, { classId: "ninja", roles: ["striker"] }] },
  { name: "Blight", members: [{ classId: "knight", roles: ["tank"] }, { classId: "plague-doctor", roles: ["healer"] }, { classId: "jester", roles: ["striker"] }, { classId: "warlock", roles: ["striker"] }] },
  { name: "Tempo", members: [{ classId: "paladin", roles: ["tank", "healer"] }, { classId: "summoner", roles: ["striker", "healer"] }, { classId: "mage", roles: ["striker"] }, { classId: "archer", roles: ["striker"] }] },
  { name: "Chorus", members: [{ classId: "viking", roles: ["tank"] }, { classId: "bard", roles: ["healer"] }, { classId: "ninja", roles: ["striker"] }, { classId: "mage", roles: ["striker"] }] },
  { name: "Workshop", members: [{ classId: "paladin", roles: ["tank"] }, { classId: "acolyte", roles: ["healer"] }, { classId: "clockmaker", roles: ["striker"] }, { classId: "rogue", roles: ["striker"] }] },
  { name: "Grove", members: [{ classId: "druid", roles: ["striker", "healer"] }, { classId: "knight", roles: ["tank"] }, { classId: "archer", roles: ["striker"] }, { classId: "warlock", roles: ["striker"] }] },
];

/** Below this share of max MP a character conserves: heals and fear relief only, or an item, or the free basic attack. */
export const LOW_MP_SHARE = 0.3;
export const HURT_HP_SHARE = 0.5;
/** A healer tops the party up earlier than anyone else heals. */
export const HEALER_HP_SHARE = 0.7;
const DANGER_HP_SHARE = 0.35;
const REST_HP_SHARE = 0.6;
/** Combat penalties start here, so the bot acts before reaching `FEAR_TARGET`. */
export const FEAR_ACT_AT = BALANCE.combat.fearTierThresholds[0]!;
/** A shape is worth a turn only when its bar offers this many times what the worn shape's bar does. */
export const SHIFT_MARGIN = 1.3;
/** Stands in for any attack when a shape's bar meets a healer's need, so it beats every bar that does not. */
const NEED_MET_VALUE = 1e6;
/** A tank prefers a shape that counts as a guard, among shapes close in value. */
const GUARD_SHAPE_PREFERENCE = 1.05;

export type TurnPlan =
  | { kind: "skill"; skill: SkillDefinition; target: CombatantRef | null; starved: boolean; /** The shape a `shiftForm` skill takes. */ form?: Id }
  | { kind: "item"; item: ItemDefinition; target: CombatantRef | null };

const hpShare = (c: Character) => c.hp / Math.max(1, c.maxHp);
const supportTargets = (game: Game) => game.state.party.filter((c) => c.isAlive && !isInert(c));
const refOf = (c: Character): CombatantRef => ({ kind: "character", id: c.id });
const has = (effects: SkillEffect[] | undefined, kind: SkillEffect["kind"]) => (effects ?? []).some((e) => e.kind === kind);

function relievesFear(effect: SkillEffect): boolean {
  if (effect.kind === "modifyStat") return effect.stat === "fear" && (effect.amount ?? 0) < 0;
  if (effect.kind !== "applyStatusEffect" || !effect.statusEffectId) return false;
  const status = getStatusEffect(effect.statusEffectId);
  return (status.fearResistPercent ?? 0) > 0 || status.perTurnEffects.some((e) => e.kind === "modifyStat" && e.stat === "fear" && (e.amount ?? 0) < 0);
}

const shiftEffect = (skill: SkillDefinition) => (skill.effects ?? []).find((e) => e.kind === "shiftForm");

/** `actor` as it would stand in the shape. */
function inShape(actor: Character, formId: Id): Character {
  const shaped = structuredClone(actor);
  wearShape(shaped, formId, []);
  return shaped;
}

/** What a bar offers the situation: the need of a healer when a skill ready in it meets it, else the power of its best attack, whether or not that attack is cooling down, so a shape is not left for another just while its skills recover. */
function barValue(bar: SkillDefinition[], actor: Character, mp: number, enemyCount: number, need: { heal: boolean; relief: boolean }): number {
  const affordable = bar.filter((s) => s.mpCost <= mp && (s.usesPerCombat === undefined || (actor.usesRemainingThisCombat[s.id] ?? s.usesPerCombat) > 0));
  const ready = affordable.filter((s) => (actor.cooldownsRemaining[s.id] ?? 0) <= 0);
  if ((need.heal && ready.some(isHeal)) || (need.relief && ready.some(isFearRelief))) return NEED_MET_VALUE;
  return Math.max(0, ...affordable.filter((s) => hitsEnemies(s) || s.slot === 0).map((s) => skillValue(s, actor, enemyCount)));
}

/** The shape worth taking with `shift` now, if any: its bar must beat the worn shape's by `SHIFT_MARGIN`. */
function chooseShape(actor: Character, shift: SkillDefinition, bar: SkillDefinition[], roles: Role[], enemyCount: number, need: { heal: boolean; relief: boolean }): Id | undefined {
  const worn = activeFormId(actor);
  const now = barValue(bar, actor, actor.mp, enemyCount, need);
  let best: { pick: Id; value: number; rank: number } | undefined;
  for (const choice of shiftEffect(shift)!.formChoices ?? []) {
    const form = choice.formId;
    if (form === worn) continue;
    const shaped = inShape(actor, form);
    const skills = actor.unlockedSkillIds
      .map((id) => getEffectiveSkill(getSkill(id), actor.level))
      .filter((s) => skillInForm(s, form))
      .map((s) => (s.slot === 0 ? withBasicAttackOverride(s, shaped) : s));
    const value = barValue(skills, shaped, actor.mp - shift.mpCost, enemyCount, need);
    if (enemyCount === 0 && value !== NEED_MET_VALUE) continue;
    const rank = roles.includes("tank") && getForm(form).combatRole === "guard" ? value * GUARD_SHAPE_PREFERENCE : value;
    if (!best || rank > best.rank) best = { pick: form, value, rank };
  }
  return best && best.value > now * SHIFT_MARGIN ? best.pick : undefined;
}

type SupportAction = Pick<SkillDefinition, "target" | "effects">;
const helpsAllies = (skill: SupportAction) => skill.target === "singleAlly" || skill.target === "allAllies" || skill.target === "allAlliesAndEnemies" || skill.target === "self";
const isHeal = (skill: SupportAction) => helpsAllies(skill) && (skill.effects ?? []).some((effect) =>
  effect.appliesToRelation !== "enemy" && (effect.kind === "heal" ||
    (effect.kind === "applyStatusEffect" && effect.healOnApply && effect.statusEffectId && getStatusEffect(effect.statusEffectId).perTurnEffects.some((tick) => tick.kind === "heal")))
);
/** The minion a skill calls up, when that minion has a healing skill of its own. */
function healingMinionOf(skill: SkillDefinition): Id | null {
  for (const e of skill.effects ?? []) {
    if (e.kind !== "summon" || !e.summonCastId) continue;
    const archetype = getSummonArchetype(getSummonCast(e.summonCastId).archetypeId);
    if ((archetype.signatureSkillIds ?? []).some((id) => has(getSummonSkill(id).effects, "heal"))) return archetype.id;
  }
  return null;
}
const isFearRelief = (skill: SkillDefinition) => helpsAllies(skill) && (skill.effects ?? []).some(relievesFear);
const laysFieldStatus = (skill: SkillDefinition) => (skill.effects ?? []).some((e) => e.kind === "placeFieldStatus");
const hitsEnemies = (skill: SkillDefinition) => skill.target === "singleEnemy" || skill.target === "allEnemies" || skill.target === "allAlliesAndEnemies" || laysFieldStatus(skill);
const hitsAll = (skill: SkillDefinition) => skill.target === "allEnemies" || skill.target === "allAlliesAndEnemies" || laysFieldStatus(skill);

function accuracy(skill: SkillDefinition, actor: Character): number {
  if (skill.isUltimate || skill.alwaysHits) return 1;
  const penalty = actor.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId).accuracyPenaltyPercent ?? 0), 0) / 100;
  return Math.max(0, 1 - getFearAccuracyPenalty(getFearTier(actor.survival.fear)) - penalty);
}

function effectShare(effect: SkillEffect, skill: SkillDefinition, index: number, enemies: number): number {
  if (effect.appliesToRelation === "ally" || effect.target === "self") return 0;
  const target = effect.target ?? skill.target;
  if (target === "randomOtherEnemy") return enemies === 1 ? 1 : index > 0 ? 1 / (enemies - 1) : 0;
  return target === "allEnemies" || target === "allAlliesAndEnemies" || effect.kind === "placeFieldStatus" ? 1 : index === 0 ? 1 : 0;
}

/** Scores direct hits without changing either actor. */
function damagePower(skill: SkillDefinition, actor: Character, target: Actor, enemies: number, index: number, minimum = false, floorDepth = 1): number {
  const ownEffects = (skill.effects ?? []).filter((e) => e.kind === "overlayForm" || (e.kind === "applyStatusEffect" && e.target === "self" && (e.chance ?? 1) === 1));
  if (ownEffects.length > 0) {
    actor = structuredClone(actor);
    for (const effect of ownEffects) {
      if (effect.kind === "overlayForm") wearOverlay(actor, effect.formId!, effect.durationTurns!, []);
      else resolveSkillEffect(effect, actor, actor, { log: [], isMagic: skill.isMagic });
    }
  }
  const hitChance = accuracy(skill, actor);
  if (minimum && hitChance < 1) return 0;
  const statuses = actor.activeStatusEffects.map((s) => getStatusEffect(s.statusEffectId));
  const focus = focusDraw(actor, skill);
  const critBonus = ((focus?.critChancePercent ?? 0) + (passiveFormBonus(actor)?.critChancePercent ?? 0) + statuses.reduce((sum, s) => sum + (s.critChancePercent ?? 0), 0)) / 100;
  const breakBonus = statuses.find((s) => s.breakBonus)?.breakBonus;
  const conditional = skill.conditionalBonus && actor.activeStatusEffects.some((s) => statusSatisfiesRequirement(s.statusEffectId, skill.conditionalBonus!.requiresStatusId));
  const ultimate = skill.isUltimate ? BALANCE.combat.ultimateMultiplierByFearTier[getFearTier(actor.survival.fear) - 1]! : 1;
  const scaled = (e: SkillEffect, factor: number): SkillEffect => factor === 1 ? e : { ...e, ...(e.amount !== undefined ? { amount: Math.round(e.amount * factor) } : {}), ...(e.offenseMultiplierPercent !== undefined ? { offenseMultiplierPercent: Math.round(e.offenseMultiplierPercent * factor) } : {}) };
  let total = 0;
  for (const effect of skill.effects ?? []) {
    if (effect.kind !== "damage" && effect.kind !== "throwDice") continue;
    const share = effectShare(effect, skill, index, enemies);
    if (share === 0 || (minimum && (share !== 1 || (effect.chance ?? 1) < 1))) continue;
    const dice = effect.kind === "throwDice";
    if (dice && minimum) continue;
    const diceCount = dice ? Math.min(actor.dice ?? 0, (getClass(actor.classId).dice?.maxPerTarget ?? 0) * enemies) : 0;
    const hits = dice ? diceCount / enemies : (effect.hitCount ?? (effect.hitCountRange ? minimum ? effect.hitCountRange.min : (effect.hitCountRange.min + effect.hitCountRange.max) / 2 : 1)) * (1 + (minimum ? effect.extraHitChance === 1 ? 1 : 0 : effect.extraHitChance ?? 0));
    const critChance = skill.fromItem ? 0 : !dice && skill.slot === 0 && breakBonus?.basicAttackGuaranteedCrit ? 1 : Math.max(0, Math.min(1, (dice ? 0 : effect.critChance ?? 0) + critBonus + BALANCE.combat.baseCritChancePercent / 100));
    const critMultiplierPercent = Math.max((dice ? undefined : effect.critMultiplierPercent) ?? BALANCE.combat.defaultCritMultiplierPercent, focus?.critMultiplierPercent ?? BALANCE.combat.defaultCritMultiplierPercent);
    const faces = effect.damageRollFaces?.length ? effect.damageRollFaces : [100];
    const outcomes: number[] = [];
    for (const face of faces) {
      let hit: SkillEffect = dice ? { kind: "damage", amount: effect.amount, offenseMultiplierPercent: effect.offenseMultiplierPercent, damageType: effect.damageType } : effect;
      let offense = Math.round((hit.offenseMultiplierPercent ?? 100) * face / 100);
      if (!dice && skill.casterHpBelowBonus && actor.hp / actor.maxHp < skill.casterHpBelowBonus.hpPercentThreshold / 100) offense += skill.casterHpBelowBonus.offenseMultiplierPercentBonus;
      hit = { ...hit, kind: "damage", offenseMultiplierPercent: offense, critMultiplierPercent, ...(hit.amount !== undefined ? { amount: Math.round(hit.amount * face / 100) } : {}) };
      if (!dice) {
        const population = 1 + Math.min(effect.scalesWithEnemyCount?.maxPercent ?? 0, (effect.scalesWithEnemyCount?.percentPerExtraEnemy ?? 0) * Math.max(0, enemies - 1)) / 100;
        const summoned = "summonerId" in target && target.summonerId && effect.summonedMonsterDamagePercent !== undefined ? effect.summonedMonsterDamagePercent / 100 : 1;
        hit = scaled(scaled(hit, population * summoned), ultimate);
        if (conditional) hit.ignoreDefensePercent = (hit.ignoreDefensePercent ?? 0) + skill.conditionalBonus!.ignoreDefensePercentBonus;
      }
      const probe = (critical: boolean, magic = skill.isMagic) => {
        return forecastDamage(dice && effect.alternatesWithMagic && magic ? { ...hit, damageType: "magic" } : hit, actor, target, { floorDepth, isCrit: critical, isMagic: magic, executeBonus: skill.executeBonus, bonusDamagePercent: !dice && skill.slot !== 0 ? (breakBonus?.skillDamageBonusPercent ?? 0) + (focus?.damagePercent ?? 0) || undefined : undefined, ...(minimum ? { rollDamage: () => 0 } : {}) });
      };
      const value = (magic = skill.isMagic) => minimum ? probe(critChance >= 1, magic) : probe(false, magic) * (1 - critChance) + probe(true, magic) * critChance;
      outcomes.push(dice && effect.alternatesWithMagic && diceCount > 0 ? (value(false) * Math.ceil(diceCount / 2) + value(true) * Math.floor(diceCount / 2)) / diceCount : value());
    }
    const damage = minimum ? Math.min(...outcomes) : outcomes.reduce((a, b) => a + b, 0) / outcomes.length;
    total += damage * hits * share * (minimum ? 1 : effect.chance ?? 1) * (minimum || dice ? 1 : hitChance);
  }
  return total;
}

interface ForecastPass {
  counts?: { forecasts: number; repeats: number };
  baselines: {
    target: Actor;
    opponents: readonly Actor[];
    friendly: boolean;
    turns: number;
    receivers: number;
    actions: boolean;
    value: number;
  }[];
}

interface SkillContext {
  floorDepth?: number;
  pass?: ForecastPass;
  party?: readonly Character[];
  allyTarget?: Character;
  field?: readonly ActiveStatusEffect[];
  summons?: readonly Summon[];
}

function hitOutput(floorDepth: number, source: Actor, target: Actor, effect: SkillEffect, offense?: number, potency = 100): number {
  const probe = (isCrit: boolean) => {
    return forecastDamage(effect, source, target, { floorDepth, isCrit, offensiveStatOverride: offense, bonusDamagePercent: potency - 100 });
  };
  const chance = BALANCE.combat.baseCritChancePercent / 100;
  return probe(false) * (1 - chance) + probe(true) * chance;
}

/** Forecast the next release once. Future reinforcements and later meter cycles are unknown. */
function upcomingRelease(source: Actor, turn: number): SkillDefinition | undefined {
  if (!("tier" in source) || source.tier !== "boss" || source.barEntryPending) return;
  const tell = getBossTelegraph(getArchetype(source.archetypeId), source.barIndex);
  if (!tell || turn !== Math.max(0, tell.meterLength - (source.telegraphMeter ?? 0) - 1)) return;
  if (source.activeStatusEffects.some(s => getStatusEffect(s.statusEffectId).silences)) return;
  return getMonsterSkill(tell.skillId);
}

/** One basic action per fighter per forecast round; silence also removes a ready monster skill's extra threat. */
export function actionOutput(floorDepth: number, source: Actor, target: Actor, foes: readonly Actor[], turn = 0): number {
  if (target.activeStatusEffects.some((s) => getStatusEffect(s.statusEffectId).untargetable)) return 0;
  const statuses = source.activeStatusEffects.map((s) => getStatusEffect(s.statusEffectId));
  if (statuses.some((s) => s.stuns || s.inert)) return 0;
  let output: number;
  if (isCharacter(source)) {
    const basic = withBasicAttackOverride(getEffectiveSkill(getClass(source.classId).skills.find((s) => s.slot === 0)!, source.level), source);
    output = damagePower(basic, source, target, 1, 0, false, floorDepth);
  } else {
    output = hitOutput(floorDepth, source, target, { kind: "damage", amount: 0, offenseMultiplierPercent: 100 });
    if ("tier" in source && !statuses.some((s) => s.silences)) {
      const kit = getArchetype(source.archetypeId);
      const release = upcomingRelease(source, turn);
      const choices = release ? [release.id] : Object.keys(kit.actionWeights?.[source.tier] ?? {}).filter(id => id !== "basicAttack");
      if (release) output = 0;
      for (const id of choices) {
        if ((source.skillCooldowns?.[id] ?? 0) > 0) continue;
        const base = getMonsterSkill(id);
        const skill = base.sacrificeSummonsAttackPercent
          ? sacrificeSkill(base, foes.filter(m => "tier" in m && m.summonerId === source.id && m.hp > 0).length)
          : base;
        if (skill.usesPerCombat !== undefined && (source.skillUses?.[id] ?? 0) >= skill.usesPerCombat) continue;
        const damage = (skill.effects ?? []).filter((e) => e.kind === "damage").reduce((sum, e) => sum + hitOutput(floorDepth, source, target, e) * (e.hitCount ?? 1) * (e.chance ?? 1), 0);
        output = Math.max(output, damage);
      }
    }
    output *= Math.max(0, 1 - statuses.reduce((sum, s) => sum + (s.accuracyPenaltyPercent ?? 0), 0) / 100);
  }
  const undodged = target.activeStatusEffects.reduce((chance, s) => chance * (1 - (getStatusEffect(s.statusEffectId).dodgePercent ?? 0) / 100), 1 - (isCharacter(target) ? ownPassiveRank(target)?.dodgePercent ?? 0 : 0) / 100);
  return output * Math.max(0, undodged);
}

/** A status is valued over at most this many rounds, whatever its duration. */
export const MAX_FORECAST_TURNS = 4;

function forecastTurns(target: Actor, effect: SkillEffect): number {
  const durations = [...target.activeStatusEffects.map((s) => s.turnsRemaining), effect.durationTurns].filter((n): n is number => n !== undefined && n > 0 && n < BALANCE.combat.statusLastsFightFromTurns);
  return Math.min(MAX_FORECAST_TURNS, Math.max(1, ...durations));
}

function statusStream(floorDepth: number, target: Actor, friendly: boolean, opponents: readonly Actor[], foes: readonly Actor[], turns: number, receivers: number, actions = true): number {
  const projected = structuredClone(target);
  let value = 0;
  for (let turn = 0; turn < turns; turn++) {
    const before = projected.hp;
    if (actions && turn === 0 && isCharacter(projected)) for (const active of projected.activeStatusEffects) {
      const def = getStatusEffect(active.statusEffectId);
      if (!def.onHitStatusEffectId) continue;
      const basic = withBasicAttackOverride(getEffectiveSkill(getClass(projected.classId).skills.find((s) => s.slot === 0)!, projected.level), projected);
      const probability = 1 - (1 - accuracy(basic, projected)) ** Math.min(turns, active.turnsRemaining ?? turns);
      value += (friendly ? 1 : -1) * probability * opponents.reduce((sum, other) => sum + statusOutput(floorDepth, { kind: "applyStatusEffect", statusEffectId: def.onHitStatusEffectId, durationTurns: (active.onHitDurationTurns ?? 1) + Math.min(turns, active.turnsRemaining ?? turns) - 1 }, projected, other, basic, false, opponents, [projected]), 0) / Math.max(1, opponents.length);
    }
    tickDotEffects(projected, { floorDepth, log: [] });
    value += (friendly ? 1 : -1) * (projected.hp - before);
    if (projected.hp <= 0) break;
    if (!actions) {
      tickStatModEffects(projected, { log: [] });
      tickSpecialEffects(projected, specialStatusSnapshot(projected), { log: [] });
      if (isCharacter(projected)) for (const when of ["ownTurn", "roundEnd"] as const) tickOverlay(projected, when, projected.form?.overlay, []);
      continue;
    }
    const defs = projected.activeStatusEffects.map((s) => getStatusEffect(s.statusEffectId));
    const sleeping = defs.some((s) => s.stuns && s.removeOnDirectHit);
    const awake = sleeping ? { ...projected, activeStatusEffects: projected.activeStatusEffects.filter((s) => !getStatusEffect(s.statusEffectId).removeOnDirectHit) } : projected;
    const actsBeforeHit = !sleeping || opponents.every((other) => other.speed < projected.speed);
    const acting = actsBeforeHit ? projected : awake;
    const spread = upcomingRelease(acting, turn)?.target === "allEnemies" ? 1 : Math.max(1, opponents.length);
    const outgoing = opponents.reduce((sum, other) => sum + actionOutput(floorDepth, acting, other, foes, turn), 0) / spread;
    let positiveHits = 0;
    const incoming = opponents.reduce((sum, other) => {
      const damage = actionOutput(floorDepth, other, projected, foes, turn);
      if (damage > 0) positiveHits++;
      return sum + (upcomingRelease(other, turn)?.target === "allEnemies" ? damage : damage / Math.max(1, receivers));
    }, 0);
    value += (friendly ? 1 : -1) * (outgoing - incoming);
    const shield = projected.activeStatusEffects.find((s) => s.shieldRemaining !== undefined);
    const absorbed = Math.min(incoming, shield?.shieldRemaining ?? 0);
    if (shield) shield.shieldRemaining! -= absorbed;
    value += (friendly ? 1 : -1) * absorbed;
    value += (friendly ? 1 : -1) * incoming * defs.reduce((sum, def) => sum + (def.reflectDamagePercent ?? 0), 0) / 100;
    if (opponents.length > 0 && defs.some((def) => def.woundOnHit)) {
      const hits = positiveHits / Math.max(1, receivers);
      const probe = structuredClone(projected);
      openWounds(probe, opponents[0]!, { floorDepth, log: [] }, 0);
      const torn = (projected.hp - probe.hp) * hits;
      value += (friendly ? -1 : 1) * torn;
      projected.hp = Math.max(1, projected.hp - torn);
    }
    const revive = projected.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId).reviveHpPercent);
    if (revive && incoming - absorbed >= projected.hp) {
      const hp = Math.max(1, Math.round(projected.maxHp * getStatusEffect(revive.statusEffectId).reviveHpPercent! / 100));
      value += (friendly ? 1 : -1) * hp;
      expireStatusEffect(projected, revive, { log: [] });
      projected.hp = hp;
    } else projected.hp = Math.max(1, projected.hp - (incoming - absorbed));
    if (outgoing > 0) for (const active of [...projected.activeStatusEffects]) if (getStatusEffect(active.statusEffectId).breakBonus) expireStatusEffect(projected, active, { log: [] });
    if (incoming > 0) for (const active of [...projected.activeStatusEffects]) if (getStatusEffect(active.statusEffectId).removeOnDirectHit) expireStatusEffect(projected, active, { log: [] });
    tickStatModEffects(projected, { log: [] });
    tickSpecialEffects(projected, specialStatusSnapshot(projected), { log: [] });
    if (isCharacter(projected)) for (const when of ["ownTurn", "roundEnd"] as const) tickOverlay(projected, when, projected.form?.overlay, []);
  }
  return value;
}

function applyProjected(effect: SkillEffect, actor: Actor, target: Actor, skill: Pick<SkillDefinition, "isMagic" | "fromItem">): void {
  if (effect.kind === "overlayForm") {
    if (isCharacter(target)) wearOverlay(target, effect.formId!, effect.durationTurns!, []);
    return;
  }
  resolveSkillEffect({ ...effect, chance: undefined }, actor, target, { log: [], isMagic: skill.isMagic, castByOwnClassSkill: !skill.fromItem });
}

/** Distribution of landed riders, including a follow-up only when its base damage effect landed. */
function riderCounts(effect: SkillEffect): Map<number, number> {
  const min = effect.hitCount ?? effect.hitCountRange?.min ?? 1;
  const max = effect.hitCount ?? effect.hitCountRange?.max ?? 1;
  const outerChance = effect.hitCountRange ? effect.chance ?? 1 : 1;
  const hit = effect.hitCountRange ? 1 : effect.chance ?? 1, status = effect.onHitStatus?.chance ?? 1, extra = effect.extraHitChance ?? 0;
  const perHit = [1 - hit + hit * ((1 - extra) * (1 - status) + extra * (1 - status) ** 2), hit * ((1 - extra) * status + extra * 2 * status * (1 - status)), hit * extra * status ** 2];
  const counts = new Map<number, number>();
  for (let n = min; n <= max; n++) {
    let distribution = [1];
    for (let i = 0; i < n; i++) {
      const next = Array.from({ length: distribution.length + 2 }, () => 0);
      for (const [j, probability] of distribution.entries()) for (const [k, chance] of perHit.entries()) next[j + k]! += probability * chance;
      distribution = next;
    }
    for (const [n, probability] of distribution.entries()) if (probability > 0) counts.set(n, (counts.get(n) ?? 0) + probability * outerChance / (max - min + 1));
  }
  counts.set(0, (counts.get(0) ?? 0) + 1 - outerChance);
  return counts;
}

interface StatusApplication {
  source?: Actor;
  effect: SkillEffect;
  counts: Map<number, number>;
  population: string;
  weight: number;
}

function statusSequence(floorDepth: number, applications: StatusApplication[], actor: Actor, target: Actor, skill: Pick<SkillDefinition, "isMagic" | "fromItem">, friendly: boolean, foes: readonly Actor[], party: readonly Character[], field?: readonly ActiveStatusEffect[], pass?: ForecastPass): number {
  const opponents: readonly Actor[] = friendly ? foes : party;
  const turns = Math.max(...applications.map((a) => forecastTurns(target, a.effect)));
  const receivers = friendly ? party.length : foes.length;
  const actions = applications.some(({ effect }) => {
    if (effect.kind === "overlayForm") return true;
    return [effect.statusEffectId!, ...(effect.alsoApplyStatusEffectIds ?? [])].some((id) => {
      const def = getStatusEffect(id);
      return def.perTurnEffects.some((e) => e.kind !== "damage") || !!(def.stuns || def.inert || def.silences || def.accuracyPenaltyPercent || def.dodgePercent || def.critChancePercent || def.damageTakenPercent || def.weakPercent || def.resistReductionPercent || def.damageTakenByTypePercent || def.reflectDamagePercent || def.woundOnHit || def.onHitStatusEffectId || def.onMaxStacks || def.basicAttackOverride || def.shield || def.reviveHpPercent);
    });
  });
  const cached = pass?.baselines.find(b => b.target === target && b.opponents === opponents && b.friendly === friendly &&
    b.turns === turns && b.receivers === receivers && b.actions === actions);
  const before = cached?.value ?? statusStream(floorDepth, target, friendly, opponents, foes, turns, receivers, actions);
  if (pass && !cached) pass.baselines.push({ target, opponents, friendly, turns, receivers, actions, value: before });
  if (pass?.counts) {
    pass.counts.forecasts++;
    if (cached) pass.counts.repeats++;
  }
  const devices = field && isCharacter(actor) ? deviceOutput(floorDepth, actor, foes, field, party) : 0;
  let states = [{ target, probability: 1, populations: {} as Record<string, boolean> }];
  for (const application of applications) {
    const next = new Map<string, typeof states[number]>();
    const add = (state: typeof states[number]) => {
      if (state.probability <= 0) return;
      const key = JSON.stringify([state.target, state.populations]);
      const existing = next.get(key);
      if (existing) existing.probability += state.probability;
      else next.set(key, state);
    };
    for (const state of states) {
      const known = state.populations[application.population];
      if (known === false) { add(state); continue; }
      if (known === undefined && application.weight < 1) add({ ...state, probability: state.probability * (1 - application.weight), populations: { ...state.populations, [application.population]: false } });
      for (const [count, probability] of application.counts) {
        const projected = count > 0 ? structuredClone(state.target) : state.target;
        const source = application.source ?? actor;
        for (let i = 0; i < count; i++) applyProjected(application.effect, source.id === projected.id ? projected : source, projected, skill);
        add({ target: projected, probability: state.probability * probability * (known === undefined ? application.weight : 1), populations: { ...state.populations, [application.population]: true } });
      }
    }
    states = [...next.values()];
  }
  return states.reduce((value, state) => {
    const deviceDelta = field && isCharacter(actor) ? deviceOutput(floorDepth, actor, foes.map((v) => v === target ? state.target : v), field, party) - devices : 0;
    return value + state.probability * ((friendly ? 1 : -1) * (state.target.hp - target.hp) + statusStream(floorDepth, state.target, friendly, opponents, foes, turns, receivers, actions) - before + deviceDelta);
  }, 0);
}

function statusOutput(floorDepth: number, effect: SkillEffect, actor: Actor, target: Actor, skill: Pick<SkillDefinition, "isMagic" | "fromItem">, friendly: boolean, foes: readonly Actor[], party: readonly Character[]): number {
  return statusSequence(floorDepth, [{ effect, counts: new Map([[1, 1]]), population: "status", weight: 1 }], actor, target, skill, friendly, foes, party);
}

function blastOutput(floorDepth: number, actor: Actor, primary: Actor, victims: readonly Actor[], active: ActiveStatusEffect, mine: boolean, share: number, party: readonly Character[]): number {
  const def = getStatusEffect(active.statusEffectId);
  const trigger = mine ? def.stepTrigger! : def.detonation!;
  const hit = "primary" in trigger ? trigger.primary : trigger;
  let output = 0;
  for (const target of victims) {
    const reach = target.id === primary.id ? 1 : trigger.splashPercent / 100;
    output += hitOutput(floorDepth, actor, target, { kind: "damage", amount: hit.amount * share * reach, offenseMultiplierPercent: hit.offenseMultiplierPercent * share * reach, damageType: trigger.damageType }, active.sourceOffense ?? 0, active.potencyPercent);
  }
  return output;
}

/** Base archetype weights filtered by cooldowns/uses supply a trigger opportunity; future choices and cooldown changes are held fixed. */
function damagingActionChance(target: Actor): number {
  if (!("tier" in target)) return 1;
  if (target.activeStatusEffects.some((s) => getStatusEffect(s.statusEffectId).silences)) return 1;
  const archetype = getArchetype(target.archetypeId);
  const telegraph = archetype.bossTelegraph;
  if (target.tier === "boss" && telegraph && (target.telegraphMeter ?? 0) >= telegraph.meterLength) return getMonsterSkill(telegraph.skillId).effects?.some((e) => e.kind === "damage") ? 1 : 0;
  let total = 0, damage = 0;
  for (const [id, weight] of Object.entries(archetype.actionWeights?.[target.tier] ?? { basicAttack: 1 })) {
    if (id !== "basicAttack") {
      if ((target.skillCooldowns?.[id] ?? 0) > 0) continue;
      const skill = getMonsterSkill(id);
      if (skill.usesPerCombat !== undefined && (target.skillUses?.[id] ?? 0) >= skill.usesPerCombat) continue;
      if (skill.effects?.some((e) => e.kind === "damage")) damage += weight;
    } else damage += weight;
    total += weight;
  }
  return total > 0 ? damage / total : 1;
}

function deviceOutput(floorDepth: number, actor: Character, victims: readonly Actor[], field: readonly ActiveStatusEffect[], party: readonly Character[], immediate = false): number {
  let output = 0;
  const burns: StatusApplication[] = [];
  for (const bearer of victims) {
    let share = 1;
    const bombs = bearer.activeStatusEffects.filter((s) => s.sourceId === actor.id && getStatusEffect(s.statusEffectId).detonation);
    for (const [index, bomb] of bombs.entries()) {
      const def = getStatusEffect(bomb.statusEffectId);
      if (index > 0) share *= 1 - (def.volleyFalloffPercent ?? 0) / 100;
      output += blastOutput(floorDepth, actor, bearer, victims, bomb, false, share, party);
      const blast = def.detonation!;
      if (blast.statusEffectId) burns.push({ effect: { kind: "applyStatusEffect", statusEffectId: blast.statusEffectId, durationTurns: blast.statusDurationTurns }, counts: new Map([[0, 1 - (blast.statusChance ?? 1)], [1, blast.statusChance ?? 1]]), population: `${bearer.id}:${index}`, weight: 1 });
    }
  }
  if (burns.length) for (const target of victims) output += statusSequence(floorDepth, burns, actor, target, {}, false, victims, party);
  const mines = field.filter((s) => s.sourceId === actor.id && getStatusEffect(s.statusEffectId).stepTrigger);
  const volley = (primary: Actor, entries: readonly ActiveStatusEffect[]) => {
    let share = 1;
    return entries.reduce((sum, mine, index) => {
      if (index > 0) share *= 1 - (getStatusEffect(mine.statusEffectId).volleyFalloffPercent ?? 0) / 100;
      return sum + blastOutput(floorDepth, actor, primary, victims, mine, true, share, party);
    }, 0);
  };
  if (immediate) return output + (victims.length ? victims.reduce((sum, target) => sum + volley(target, mines), 0) / victims.length : 0);
  let untriggered = 1;
  for (let turn = 0; turn < Math.max(0, ...mines.map((s) => s.turnsRemaining ?? 1)); turn++) {
    const present = mines.filter((s) => (s.turnsRemaining ?? 1) > turn);
    const chance = 1 - present.reduce((p, s) => p * (1 - getStatusEffect(s.statusEffectId).stepTrigger!.chance), 1);
    for (const target of victims) {
      if (target.activeStatusEffects.some((s) => getStatusEffect(s.statusEffectId).stuns && (s.turnsRemaining ?? 1) > turn)) continue;
      const trigger = chance * damagingActionChance(target);
      output += untriggered * trigger * volley(target, present);
      untriggered *= 1 - trigger;
    }
  }
  return output;
}

/** Expected direct damage, device output and incremental status benefit in HP-equivalent units. */
export function skillPower(skill: SkillDefinition, actor: Character, enemyCount: number, targets?: readonly Monster[], context: SkillContext = {}): number {
  const fallback: Character = { ...actor, hp: actor.maxHp, defense: 0, activeStatusEffects: [] };
  const victims: readonly Actor[] = targets?.length ? targets : Array.from({ length: Math.max(0, enemyCount) }, (_, i) => ({ ...fallback, id: `${actor.id}-forecast-${i}` }));
  const party = context.party ?? [actor];
  const { floorDepth = 1 } = context;
  let power = 0;
  for (const [index, target] of victims.entries()) power += damagePower(skill, actor, target, victims.length, index, false, floorDepth);
  const statusGroups = new Map<Actor, { friendly: boolean; applications: StatusApplication[] }>();
  const field = context.field ?? [];
  const laidField = [...field];
  const usesDevices = (skill.effects ?? []).some((e) => e.kind === "detonateDevices" || (e.statusEffectId && (getStatusEffect(e.statusEffectId).detonation || getStatusEffect(e.statusEffectId).stepTrigger)));
  const existingDevices = usesDevices ? deviceOutput(floorDepth, actor, victims, field, party) : 0;
  for (const effect of skill.effects ?? []) {
    if (effect.kind === "detonateDevices") {
      const delay = Math.max(1, ...field.filter((s) => s.sourceId === actor.id).map((s) => s.turnsRemaining ?? 1), ...victims.flatMap((v) => v.activeStatusEffects.filter((s) => s.sourceId === actor.id && getStatusEffect(s.statusEffectId).detonation).map((s) => s.turnsRemaining ?? 1)));
      power += deviceOutput(floorDepth, actor, victims, field, party, true) - existingDevices / (1 + delay);
      const bursts: StatusApplication[] = [];
      let previousRiders = 0;
      for (const summon of context.summons ?? []) if (summon.ownerId === actor.id && summon.hp > 0 && summon.deathBurst) {
        const burst = summon.deathBurst;
        const reach = burst.target === "random" ? 1 / Math.max(1, victims.length) : 1;
        const value = reach * victims.reduce((sum, target) => sum + hitOutput(floorDepth, summon, target, { kind: "damage", amount: burst.amount, offenseMultiplierPercent: burst.offenseMultiplierPercent }, burst.offensiveStatOverride), 0);
        if (burst.statusEffectId) bursts.push({ source: summon, effect: { kind: "applyStatusEffect", statusEffectId: burst.statusEffectId, durationTurns: burst.durationTurns }, counts: new Map([[0, 1 - burst.statusEffectChance], [1, burst.statusEffectChance]]), population: summon.id, weight: reach });
        const riders = bursts.length ? victims.reduce((sum, target) => sum + statusSequence(floorDepth, bursts, actor, target, skill, false, victims, party), 0) : 0;
        power += (value + riders - previousRiders) * (1 - 1 / (1 + Math.max(1, Math.min(summon.maxActions - summon.actionsTaken, summon.lifeTurnsLeft ?? Infinity))));
        previousRiders = riders;
      }
      continue;
    }
    if (effect.kind === "overlayForm") {
      const group = statusGroups.get(actor) ?? { friendly: true, applications: [] };
      group.applications.push({ effect, counts: new Map([[1, 1]]), population: "self", weight: 1 });
      statusGroups.set(actor, group);
      continue;
    }
    const rider = effect.kind === "damage" ? effect.onHitStatus : undefined;
    if (effect.kind !== "applyStatusEffect" && effect.kind !== "placeFieldStatus" && !rider) continue;
    const status: SkillEffect = rider ? { kind: "applyStatusEffect", ...rider } : effect;
    const friendly = status.appliesToRelation === "ally" || (status.appliesToRelation !== "enemy" && (effect.target === "self" || (effect.target === undefined && helpsAllies(skill) && !laysFieldStatus(skill) && skill.target !== "allAlliesAndEnemies")));
    const receivers: readonly Actor[] = friendly ? (effect.target === "self" || skill.target === "self" ? [actor] : skill.target === "singleAlly" ? [context.allyTarget ?? party.filter((c) => !skill.targetsOtherAlliesOnly || c.id !== actor.id).sort((a, b) => hpShare(a) - hpShare(b))[0] ?? actor] : party) : victims;
    for (const [index, target] of receivers.entries()) {
      if ((effect.excludesCaster && target.id === actor.id) || (effect.excludesSummonTargets && "ownerId" in target)) continue;
      const share = friendly ? 1 : effectShare(effect, skill, index, victims.length);
      if (!share || (rider && effect.requiresTargetStatusId && !target.activeStatusEffects.some((s) => statusSatisfiesRequirement(s.statusEffectId, effect.requiresTargetStatusId!)))) continue;
      const roleId = status.statusByTargetRole && isCharacter(target) ? status.statusByTargetRole[effectiveCombatRole(target)] : undefined;
      const id = roleId ?? status.statusEffectId;
      if (!id) continue;
      const entry = { ...status, statusEffectId: id };
      const def = getStatusEffect(id);
      const chance = friendly || effect.kind === "placeFieldStatus" ? 1 : accuracy(skill, actor);
      if (def.stepTrigger && effect.kind === "placeFieldStatus") {
        laidField.push({ statusEffectId: id, sourceId: actor.id, sourceOffense: placedOffense(id, actor, entry, { log: [] }), turnsRemaining: entry.durationTurns ?? 1 });
      } else {
        const counts = rider ? riderCounts(effect) : new Map<number, number>();
        if (!rider) {
          const probability = status.chance ?? 1;
          counts.set(0, 1 - probability);
          const min = status.stackCount?.min ?? 1, max = status.stackCount?.max ?? 1;
          for (let n = min; n <= max; n++) counts.set(n, (counts.get(n) ?? 0) + probability / (max - min + 1));
        }
        const group = statusGroups.get(target) ?? { friendly, applications: [] };
        group.applications.push({ effect: entry, counts, population: String(effect.target ?? skill.target), weight: share * chance });
        statusGroups.set(target, group);
      }
      if (effect.kind === "placeFieldStatus") break;
    }
  }
  if (laidField.length !== field.length) power += deviceOutput(floorDepth, actor, victims, laidField, party) - existingDevices;
  for (const [target, group] of statusGroups) power += statusSequence(floorDepth, group.applications, actor, target, skill, group.friendly, victims, party, field, context.pass);
  return skill.coinFlip ? power * coinFlipWinChance(skill, actor) : power;
}

export function skillValue(skill: SkillDefinition, actor: Character, enemyCount: number, targets?: readonly Monster[], context: SkillContext = {}): number {
  const share = actor.mp / Math.max(1, actor.maxMp);
  const costWeight = share >= 0.7 ? 2 : share >= LOW_MP_SHARE ? 4 : 8;
  return skillPower(skill, actor, enemyCount, targets, context) / (1 + costWeight * skill.mpCost / Math.max(1, actor.maxMp));
}

const raisesOffense = (e: StatusEffectDefinition["perTurnEffects"][number]) =>
  e.kind === "modifyCombatStat" && (e.combatStat === "attack" || e.combatStat === "magicPower") && (e.amount ?? 0) > 0;

/** An attack/magic buff for allies; a self buff (Poison Coat) is not timed, since its worth is often the rest of its kit. */
const buffsOffense = (skill: SkillDefinition) =>
  skill.target !== "self" &&
  (skill.effects ?? []).some((e) => e.kind === "applyStatusEffect" && !!e.statusEffectId && getStatusEffect(e.statusEffectId).perTurnEffects.some(raisesOffense));

/** The party member hitting hardest on its stronger stat: where a single-target attack/magic buff counts most. */
export function mainStriker(skill: SkillDefinition, actor: Character, party: Character[]): Character {
  const pool = party.filter((c) => !(skill.targetsOtherAlliesOnly && c.id === actor.id));
  const offense = (c: Character) => Math.max(c.attack, c.magicPower);
  return pool.reduce((top, c) => (offense(c) > offense(top) ? c : top), pool[0] ?? actor);
}


function itemWith(game: Game, matches: (item: ItemDefinition) => boolean): ItemDefinition | undefined {
  return combatInventoryEntries(game.state.inventory).map((e) => e.item).find(matches);
}

/** The strongest potion the wound can use in full, or else the weakest one held. */
function healingPotion(game: Game, actor: Character): ItemDefinition | undefined {
  const amount = (item: ItemDefinition) => item.effects.find((e) => e.kind === "heal")?.amount ?? 0;
  const potions = combatInventoryEntries(game.state.inventory)
    .map((e) => e.item)
    .filter((item) => item.target === "self" && has(item.effects, "heal"))
    .sort((a, b) => amount(a) - amount(b));
  return potions.filter((item) => amount(item) <= actor.maxHp - actor.hp).pop() ?? potions[0];
}

function chooseCombatItem(game: Game, actor: Character, party: Character[], enemyCount: number, focus: CombatantRef | null, guardFight: boolean): TurnPlan | null {
  const plan = (item: ItemDefinition | undefined, target: CombatantRef | null): TurnPlan | null => (item ? { kind: "item", item, target } : null);
  const self = refOf(actor);
  const tonicHelps = party.filter((c) => hpShare(c) < HURT_HP_SHARE).length >= 2;
  return (
    (tonicHelps ? plan(itemWith(game, (i) => i.target === "allAllies" && has(i.effects, "heal")), null) : null) ??
    (hpShare(actor) < HURT_HP_SHARE ? plan(healingPotion(game, actor), self) : null) ??
    (actor.survival.fear >= FEAR_ACT_AT ? plan(itemWith(game, (i) => i.effects.some(relievesFear)), self) : null) ??
    (guardFight ? plan(itemWith(game, (i) => has(i.effects, "restoreMp")), self) : null) ??
    (enemyCount >= 2 ? plan(itemWith(game, (i) => i.target === "allEnemies" && has(i.effects, "damage")), null) : null) ??
    (enemyCount > 0 ? plan(itemWith(game, (i) => i.target === "singleEnemy" && has(i.effects, "damage")), focus) : null)
  );
}

/** A caster buffs attack or magic at most once in this many rounds, on top of the skill's cooldown. */
export const BUFF_GAP_ROUNDS = 3;
/** The guard is open when debuffs have cut at least this share of its defense: buffs are worth most then. */
export const OPENING_DEFENSE_CUT = 0.1;
/** Inside an opening, a pure attack/magic buff only has to add this share of the caster's own attack. */
const OPENING_BUFF_BAR = 0.5;

/** What one fight remembers between turns: the round each member last cast an attack/magic buff. */
export interface FightMemory {
  lastBuffRound: Map<Id, number>;
}

export const newFightMemory = (): FightMemory => ({ lastBuffRound: new Map() });

/** Share of a monster's defense its statuses are holding down right now. */
export function defenseCut(monster: Monster): number {
  const cut = monster.activeStatusEffects.reduce((sum, s) => sum + Math.max(0, -(s.appliedAmounts?.defense ?? 0)), 0);
  const base = monster.defense + cut;
  return base > 0 ? cut / base : 0;
}

/** What `actor` does this round. Reads the game; the keypresses that carry it out are `TeamPolicy.chooseKey`'s. */
export function planTurn(game: Game, actor: Character, roles: Role[], memory: FightMemory = newFightMemory(), counts?: ForecastPass["counts"]): TurnPlan {
  const party = supportTargets(game);
  const enemyRefs = game.livingEnemyRefs();
  const enemies = enemyRefs.map((ref) => ({ ref, monster: getActorByRef(ref, game.ctx) as Monster }));
  const focus = enemies.reduce<(typeof enemies)[number] | null>((best, e) => (!best || e.monster.hp < best.monster.hp ? e : best), null)?.ref ?? null;
  const guardFight = getRoom(game.state.floor, game.state.currentRoomId).type === "boss";

  const known = skillEntries(actor);
  const hasOtherAlly = party.some((c) => c.id !== actor.id);
  const usable = known.filter((s) => checkSkillUsable(actor, s, game.ctx) === null && !isCommandSkill(s) && (!s.targetsOtherAlliesOnly || hasOtherAlly));
  const healer = roles.includes("healer");
  // A healer counts calling up a healing minion as a heal, while that minion is not already on the field.
  const minionHeals = (skills: SkillDefinition[]) =>
    healer
      ? skills.filter((s) => {
          const minion = healingMinionOf(s);
          return minion !== null && !game.ctx.summons.some((m) => m.ownerId === actor.id && m.archetypeId === minion && m.hp > 0);
        })
      : [];
  const healsFor = (skills: SkillDefinition[]) => [...skills.filter(isHeal), ...minionHeals(skills)];
  const healCosts = healsFor(known).map((s) => s.mpCost);
  const healReserve = healer && healCosts.length > 0 ? Math.min(...healCosts) : 0;
  const lowMp = actor.mp < actor.maxMp * LOW_MP_SHARE;

  const heals = healsFor(usable);
  const threshold = heals.length > 0 && healer ? HEALER_HP_SHARE : HURT_HP_SHARE;
  const wounded = [...party].sort((a, b) => hpShare(a) - hpShare(b)).filter((c) => hpShare(c) < threshold);
  const skillOn = (skill: SkillDefinition, target: CombatantRef | null): TurnPlan => ({ kind: "skill", skill, target, starved: false });
  const allyTarget = (skill: SkillDefinition, ordered: Character[]): CombatantRef | null => {
    if (skill.target !== "singleAlly") return null;
    return refOf(ordered.find((c) => !(skill.targetsOtherAlliesOnly && c.id === actor.id)) ?? actor);
  };

  if (lowMp) {
    const item = chooseCombatItem(game, actor, party, enemyRefs.length, focus, guardFight);
    if (item && (hpShare(actor) < HURT_HP_SHARE || heals.length === 0 || wounded.length === 0)) return item;
  }

  if (wounded.length > 0) {
    const sweeping = heals.find((s) => s.target === "allAllies" || s.target === "allAlliesAndEnemies");
    const single = heals.find((s) => s.target === "singleAlly" || (s.target === "self" && wounded.includes(actor)));
    const heal = (wounded.length >= 2 ? sweeping ?? single : single ?? sweeping) ?? heals.find((s) => healingMinionOf(s) !== null);
    if (heal) return skillOn(heal, allyTarget(heal, wounded));
  }

  const affordable = usable.filter((s) => actor.mp - s.mpCost >= (heals.includes(s) ? 0 : healReserve));
  const frightened = [...party].sort((a, b) => b.survival.fear - a.survival.fear).filter((c) => c.survival.fear >= FEAR_ACT_AT);
  if (frightened.length > 0) {
    const relief = affordable.find(isFearRelief);
    if (relief) return skillOn(relief, allyTarget(relief, frightened));
  }

  if (!lowMp || guardFight) {
    const item = hpShare(actor) < HURT_HP_SHARE ? healingPotion(game, actor) : undefined;
    if (item && heals.length === 0) return { kind: "item", item, target: refOf(actor) };
  }

  if (enemyRefs.length === 0) {
    const need = { heal: healer && party.some((c) => hpShare(c) < HURT_HP_SHARE), relief: healer && frightened.length > 0 };
    const shift = (lowMp && !guardFight) || usable.some((s) => s.isUltimate) ? undefined : usable.find(shiftEffect);
    if (shift && (need.heal || need.relief)) {
      const form = chooseShape(actor, shift, known, roles, 0, need);
      if (form !== undefined) return { kind: "skill", skill: shift, target: null, starved: false, form };
    }
    const basic = known[0]!;
    return { kind: "skill", skill: basic, target: null, starved: lowMp };
  }

  const conserving = lowMp && !guardFight;
  const inDanger = party.some((c) => hpShare(c) < DANGER_HP_SHARE) || party.length < game.state.party.length;

  const orderedEnemies = [...enemies].sort((a, b) => a.ref.id === focus?.id ? -1 : b.ref.id === focus?.id ? 1 : 0).map((e) => e.monster);
  if (orderedEnemies.length === 1) {
    const target = orderedEnemies[0]!;
    const revives = (target.barBaseHp && (target.barIndex ?? 0) + 1 < (barsOf(target)?.length ?? 0)) || target.activeStatusEffects.some((s) => getStatusEffect(s.statusEffectId).reviveHpPercent);
    const hp = target.hp + (target.activeStatusEffects.find((s) => s.shieldRemaining !== undefined)?.shieldRemaining ?? 0);
    const finishers = revives ? [] : affordable.filter((s) => (hitsEnemies(s) || s.slot === 0) && (!s.coinFlip || coinFlipWinChance(s, actor) >= 1) && damagePower(s, actor, target, 1, 0, true, game.state.floor.depth) >= hp);
    const cheapest = finishers.reduce<SkillDefinition | undefined>((best, s) => !best || s.mpCost < best.mpCost ? s : best, undefined);
    if (cheapest) return skillOn(cheapest, cheapest.target === "singleEnemy" ? focus : null);
  }

  if (guardFight && !game.ctx.summons.some((s) => s.ownerId === actor.id && s.hp > 0)) {
    const summon = affordable.find((skill) => (skill.effects ?? []).some((effect) => {
      if (effect.kind !== "summon") return false;
      const ids = effect.summonCastIds ?? (effect.summonCastId ? [effect.summonCastId] : []);
      return ids.some((id) => {
        const archetype = getSummonArchetype(getSummonCast(id).archetypeId);
        return !archetype.passive && !(archetype.signatureSkillIds ?? []).some((skillId) => has(getSummonSkill(skillId).effects, "heal"));
      });
    }));
    if (summon) return skillOn(summon, summon.target === "singleEnemy" ? focus : null);
  }

  const costliest = Math.max(0, ...usable.map((s) => s.mpCost));
  const attacks = affordable
    .filter((s) => hitsEnemies(s) || s.slot === 0)
    .filter((s) => !conserving || s.mpCost === 0)
    .filter((s) => guardFight || inDanger || s.mpCost === 0 || (!s.isUltimate && s.mpCost < costliest));
  const pass: ForecastPass = { counts, baselines: [] };
  const attackValues = new Map<SkillDefinition, number>();
  const attackValue = (s: SkillDefinition) => {
    let value = attackValues.get(s);
    if (value === undefined) {
      value = skillValue(s, actor, enemyRefs.length, orderedEnemies, { pass, floorDepth: game.state.floor.depth, party, field: game.state.combat?.field, summons: game.ctx.summons });
      attackValues.set(s, value);
    }
    return value;
  };
  const best = attacks.reduce<SkillDefinition | undefined>((top, s) => (!top || attackValue(s) > attackValue(top) ? s : top), undefined);
  const basic = known[0]!;
  const chosen = best ?? basic;

  const shift = conserving || usable.some((s) => s.isUltimate) ? undefined : usable.find(shiftEffect);
  if (shift) {
    const need = { heal: healer && party.some((c) => hpShare(c) < HURT_HP_SHARE), relief: healer && frightened.length > 0 };
    const form = chooseShape(actor, shift, known, roles, enemyRefs.length, need);
    if (form !== undefined) return { kind: "skill", skill: shift, target: null, starved: false, form };
  }

  if (!conserving && (roles.includes("tank") || guardFight)) {
    const weakestFirst = [...party].sort((a, b) => hpShare(a) - hpShare(b));
    const singleTargets = new Map<SkillDefinition, Character>();
    const supportValues = new Map<SkillDefinition, number>();
    const singleTarget = (s: SkillDefinition): Character => {
      const cached = singleTargets.get(s);
      if (cached) return cached;
      const pool = weakestFirst.filter((c) => !(s.targetsOtherAlliesOnly && c.id === actor.id));
      if (!buffsOffense(s)) return pool[0] ?? actor;
      const gain = (allyTarget: Character) => skillValue(s, actor, enemyRefs.length, orderedEnemies, { pass, party, allyTarget, field: game.state.combat?.field, summons: game.ctx.summons });
      let best = pool[0] ?? actor;
      let value = gain(best);
      for (const ally of pool.slice(1)) {
        const next = gain(ally);
        if (next > value) { best = ally; value = next; }
      }
      singleTargets.set(s, best);
      supportValues.set(s, value);
      return best;
    };
    const receivers = (s: SkillDefinition, e: SkillEffect) =>
      s.target === "self" ? [actor] : s.target === "singleAlly" ? [singleTarget(s)] : party.filter((c) => !(e.excludesCaster && c.id === actor.id));
    const alreadyOn = (s: SkillDefinition) =>
      (s.effects ?? []).every(
        (e) => e.kind !== "applyStatusEffect" || receivers(s, e).every((c) => c.activeStatusEffects.some((a) => a.statusEffectId === e.statusEffectId))
      );
    const round = game.state.combat?.roundNumber ?? 0;
    const lastBuff = memory.lastBuffRound.get(actor.id);
    const gapPassed = lastBuff === undefined || round - lastBuff >= BUFF_GAP_ROUNDS;
    // Without an opening a buff still goes out now and then, counting from the start of the fight.
    const longWait = round - (lastBuff ?? 0) >= 2 * BUFF_GAP_ROUNDS;
    const guard = enemies.reduce<Monster | null>((top, e) => (!top || e.monster.maxHp > top.maxHp ? e.monster : top), null);
    const opening = guard !== null && defenseCut(guard) >= OPENING_DEFENSE_CUT;
    const buffed = (s: SkillDefinition, target: Character | null): TurnPlan => {
      memory.lastBuffRound.set(actor.id, round);
      return skillOn(s, target ? refOf(target) : null);
    };

    // MP for an ally is worth most to a hitter running dry: the hardest of them gets it, opening or not.
    const restoresAllyMp = (s: SkillDefinition) => s.target === "singleAlly" && has(s.effects, "restoreMp");
    const dry = party.filter((c) => c.mp < c.maxMp * LOW_MP_SHARE);
    const refill = gapPassed ? affordable.find(restoresAllyMp) : undefined;
    if (refill) {
      const pool = dry.filter((c) => !(refill.targetsOtherAlliesOnly && c.id === actor.id));
      if (pool.length > 0) return buffed(refill, mainStriker(refill, actor, pool));
    }

    const supportValue = (s: SkillDefinition) => {
      const allyTarget = s.target === "singleAlly" ? singleTarget(s) : undefined;
      let value = supportValues.get(s);
      if (value === undefined) {
        value = skillValue(s, actor, enemyRefs.length, orderedEnemies, { pass, party, allyTarget, field: game.state.combat?.field, summons: game.ctx.summons });
        supportValues.set(s, value);
      }
      return value;
    };
    const support = affordable.find((s) => {
      if (!helpsAllies(s) || isHeal(s) || has(s.effects, "damage")) return false;
      if (!buffsOffense(s)) return !alreadyOn(s);
      if (!gapPassed || !(opening || longWait)) return false;
      return !alreadyOn(s) && supportValue(s) > attackValue(chosen) * (opening ? OPENING_BUFF_BAR : 1);
    });
    if (support) {
      const target = support.target === "singleAlly" ? singleTarget(support) : null;
      return buffsOffense(support) ? buffed(support, target) : skillOn(support, target ? refOf(target) : null);
    }
  }

  return { kind: "skill", skill: chosen, target: chosen.target === "singleEnemy" ? focus : null, starved: lowMp && chosen.mpCost === 0 };
}

export function shouldHoldChannel(game: Game, actor: Character, roles: Role[]): boolean {
  const active = channelStatus(actor);
  if (!active) return false;
  const channel = getEffectiveSkill(getSkill(getStatusEffect(active.statusEffectId).channelSkillId!), actor.level);
  const pulse = { ...channel, effects: channel.effects?.filter((e) => e.kind === "heal" || e.kind === "damage" || e.repeatsOnChannelPulse) };
  const alternative = planTurn(game, actor, roles);
  const action = alternative.kind === "skill" ? alternative.skill : alternative.item;
  const party = supportTargets(game);
  const targets = alternative.target ? party.filter((c) => c.id === alternative.target!.id) : action.target === "self" ? party.filter((c) => c.id === actor.id) : party;
  return !(targets.some((c) => hpShare(c) < HURT_HP_SHARE) && isHeal(action) && !isHeal(pulse));
}

function partyNeedsRest(game: Game): boolean {
  const party = game.state.party.filter((c) => c.isAlive);
  const totalMp = party.reduce((sum, c) => sum + c.mp, 0);
  const totalMaxMp = party.reduce((sum, c) => sum + c.maxMp, 0);
  return (
    game.state.satiety <= SATIETY_TARGET ||
    party.some((c) => c.survival.fear >= FEAR_ACT_AT || hpShare(c) < REST_HP_SHARE) ||
    totalMp < totalMaxMp * LOW_MP_SHARE
  );
}

const ROOM_ORDER_RESTED: Room["type"][] = ["combat", "event", "rest", "boss"];
const ROOM_ORDER_TIRED: Room["type"][] = ["rest", "event", "combat", "boss"];

/** 1-based choice on the room screen. An unknown room is ranked by what the player sees, after every known type. */
export function chooseRoom(game: Game): number {
  const choices = game.connectedRoomChoices();
  const order = partyNeedsRest(game) ? ROOM_ORDER_TIRED : ROOM_ORDER_RESTED;
  const rank = (room: Room) => (room.cleared ? order.length + 1 : room.hidden ? order.length : order.indexOf(room.type));
  return choices.reduce((best, room, i) => (rank(room) < rank(choices[best]!) ? i : best), 0) + 1;
}

/** Below this Faith the party prays at a rest, unless it is hungry. */
export const PRAY_FAITH_BELOW = 50;
/** A donor the bot picks keeps more than this share of max HP after giving. */
export const TEMPLE_KEEP_HP_FRACTION = 0.3;
/** Chance to leave an exit scene without answering. */
export const LEAVE_SILENT_CHANCE = 0.25;

/** 1 eats, 2 talks, 3 prays; Enter once rested, the only key the footer then offers besides Trade. */
export function chooseRest(game: Game): "1" | "2" | "3" | "RETURN" {
  const s = game.state;
  if (getRoom(s.floor, s.currentRoomId).rested) return "RETURN";
  if (s.satiety <= SATIETY_TARGET) return "1";
  if (s.faith < PRAY_FAITH_BELOW) return "3";
  return s.party.some((c) => c.isAlive && c.survival.fear >= FEAR_ACT_AT) ? "2" : "1";
}

function keepsTempleHp(game: Game, character: Character): boolean {
  const gift = bloodGift(game.state, character);
  return gift !== null && gift.hpAfter > character.maxHp * TEMPLE_KEEP_HP_FRACTION;
}

/** Gives blood when some member would keep more than `TEMPLE_KEEP_HP_FRACTION` of max HP, which is what raises Faith; the boon costs Faith, so it is left to the random keys. */
export function chooseTemple(game: Game): "1" | "RETURN" {
  return templeActionsAvailable(game.state).giveBlood === "open" && game.state.party.some((c) => keepsTempleHp(game, c)) ? "1" : "RETURN";
}

/** Picks every member who keeps more than `TEMPLE_KEEP_HP_FRACTION` of max HP after giving, then gives; with no such member it backs out. */
export function chooseTempleDonors(game: Game, selectedIds: readonly Id[]): string {
  const next = supportTargets(game).findIndex((c) => keepsTempleHp(game, c) && !selectedIds.includes(c.id));
  if (next >= 0) return String(next + 1);
  return selectedIds.length > 0 ? "RETURN" : "ESCAPE";
}

/** A random shown answer, or leaving without a word. */
export function chooseExit(game: Game, rng: Rng): string {
  const shown = pendingReflectionOptions(game.state).length;
  if (shown === 0 || rng.next() < LEAVE_SILENT_CHANCE) return "RETURN";
  return String(1 + Math.floor(rng.next() * shown));
}

/** Backs out of the screens only a stray key opens. */
const SIDE_SCREENS = new Set(["characterInfo", "fullLog", "saveMenu", "memory", "journal", "artifactMenu", "artifactDetail", "pickItemOutOfCombat", "floorMap", "monsterInfo", "bestiary"]);

export class TeamPolicy {
  itemsUsed = 0;
  starvedTurns = 0;
  private plan: { actorId: Id; turn: TurnPlan; counted: boolean } | null = null;
  private memory = newFightMemory();
  private memoryCombat: unknown = null;
  private itemPage = 0;

  constructor(private readonly team: Team, private readonly rng: Rng, private readonly forgePayment?: "artifact" | "coins") {}

  private rolesOf(actor: Character): Role[] {
    return this.team.members.find((m) => m.classId === actor.classId)?.roles ?? ["striker"];
  }

  private turnFor(game: Game, actorRef: CombatantRef): TurnPlan {
    if (this.plan?.actorId === actorRef.id) return this.plan.turn;
    const actor = getActorByRef(actorRef, game.ctx) as Character;
    if (game.state.combat !== this.memoryCombat) {
      this.memoryCombat = game.state.combat;
      this.memory = newFightMemory();
    }
    const turn = planTurn(game, actor, this.rolesOf(actor), this.memory);
    this.plan = { actorId: actorRef.id, turn, counted: false };
    this.itemPage = 0;
    return turn;
  }

  /** Called on the keypress that queues the turn, so a turn replanned or abandoned on the way is not counted. */
  private countTurn(): void {
    if (!this.plan || this.plan.counted) return;
    this.plan.counted = true;
    if (this.plan.turn.kind === "item") this.itemsUsed++;
    else if (this.plan.turn.starved) this.starvedTurns++;
  }

  /** The key this team would press now, or null when the screen has no decision to make. */
  chooseKey(app: App, footer: FooterInfo): string | null {
    const ui = app.debugUiState;
    const game = app.debugGame;
    const s = game.state;
    if (SIDE_SCREENS.has(ui.kind)) return "ESCAPE";
    switch (ui.kind) {
      case "room":
        return String(chooseRoom(game));
      case "rest":
        return chooseRest(game);
      case "temple":
        return chooseTemple(game);
      case "templeDonors":
        return chooseTempleDonors(game, ui.selectedIds);
      case "choiceNarration":
        return "RETURN";
      case "eventExit":
        return chooseExit(game, this.rng);
      case "campPrompt":
        return s.satiety <= SATIETY_TARGET && (s.inventory[CAMP_KIT_ITEM_ID] ?? 0) > 0 ? "1" : "RETURN";
      case "pickAction": {
        this.plan = null;
        const actor = getActorByRef(ui.actorRef, game.ctx) as Character;
        if (channelStatus(actor)) return shouldHoldChannel(game, actor, this.rolesOf(actor)) ? "1" : "2";
        return this.turnFor(game, ui.actorRef).kind === "skill" ? "1" : "2";
      }
      case "pickSkill": {
        const turn = this.turnFor(game, ui.actorRef);
        if (turn.kind !== "skill") return "ESCAPE";
        const index = skillEntries(getActorByRef(ui.actorRef, game.ctx) as Character).findIndex((sk) => sk.id === turn.skill.id);
        return String(Math.max(0, index) + 1);
      }
      case "pickForm": {
        const turn = this.turnFor(game, ui.actorRef);
        if (turn.kind !== "skill" || turn.skill.id !== ui.skill.id || turn.form === undefined) return "ESCAPE";
        const actor = getActorByRef(ui.actorRef, game.ctx) as Character;
        const worn = activeFormId(actor);
        const offered = (shiftEffect(ui.skill)?.formChoices ?? []).filter((c) => c.formId !== worn);
        const index = offered.findIndex((c) => c.formId === turn.form);
        return index < 0 ? "ESCAPE" : String(index + 1);
      }
      case "skillDetail":
        if (ui.skill.target === "singleEnemy" && ui.skill.slot !== 0 && game.livingEnemyRefs().length === 0) {
          this.plan = null;
          return "ESCAPE";
        }
        if (!this.turnFor(game, ui.actorRef).target) this.countTurn();
        return "RETURN";
      case "pickItemInCombat": {
        const turn = this.turnFor(game, ui.actorRef);
        if (turn.kind !== "item") return "ESCAPE";
        const index = combatInventoryEntries(s.inventory).findIndex((e) => e.item.id === turn.item.id);
        if (index < 0) return "ESCAPE";
        const page = Math.floor(index / ITEM_PAGE_SIZE);
        if (page !== this.itemPage) {
          const forward = page > this.itemPage;
          this.itemPage += forward ? 1 : -1;
          return forward ? "ARROW_RIGHT" : "ARROW_LEFT";
        }
        return String((index % ITEM_PAGE_SIZE) + 1);
      }
      case "itemDetail":
        if (ui.origin.kind !== "combat") return "ESCAPE";
        if (!this.turnFor(game, ui.origin.actorRef).target) this.countTurn();
        return "1";
      case "pickTarget": {
        const target = this.turnFor(game, ui.actorRef).target;
        const index = target ? ui.candidates.findIndex((c) => c.kind === target.kind && c.id === target.id) : 0;
        if (!ui.candidates[index]) {
          this.plan = null;
          return "ESCAPE";
        }
        this.countTurn();
        return String(index + 1);
      }
      case "roomReward":
        return ui.viewing ? "1" : "RETURN";
      case "forgeTarget": {
        const index = ownedArtifactEntries(s.party).findIndex(({ instance }) => !forgeTargetError(s, instance.instanceId)
          && forgePaymentOptions(game, instance.instanceId).some((option) => !option.reason));
        return index < 0 ? "RETURN" : this.forgeListKey(index, app.getListPage());
      }
      case "forgePayment": {
        const options = forgePaymentOptions(game, ui.targetInstanceId);
        const preferred = this.forgePayment ?? (this.rng.next() < 0.5 ? "artifact" : "coins");
        const preferredIndex = options.findIndex((option) => !option.reason && option.payment.kind === preferred);
        const index = preferredIndex < 0 ? options.findIndex((option) => !option.reason) : preferredIndex;
        return index < 0 ? "RETURN" : this.forgeListKey(index, app.getListPage());
      }
      case "forgePreview":
        return "1";
      case "forgeResult":
        return "RETURN";
      case "artifactDecision": {
        const pending = s.pendingArtifactDecision;
        return pending && !pending.forceEquip && getArtifact(pending.artifact.artifactId).isCursed ? "2" : "1";
      }
      case "artifactDecisionPickCharacter": {
        const counts = s.party.filter((c) => c.isAlive).map((c) => c.equippedArtifacts.length);
        if (counts.length === 0) return "ESCAPE";
        return String(counts.indexOf(Math.min(...counts)) + 1);
      }
      case "eventArtifactShop":
        return ui.viewingOfferIndex !== null ? "2" : "ESCAPE";
      case "eventCursedOffer":
      case "eventHpGamble":
      case "eventFortuneExchange":
        return "2";
      case "eventCoinGamble":
        return s.activeEvent?.gambleState ? "1" : "2";
      case "eventArtifactSacrifice":
        return String(Math.max(...footer.digits));
      case "eventCombatReward":
        return partyNeedsRest(game) ? "2" : "1";
      default:
        return null;
    }
  }

  private forgeListKey(index: number, currentPage: number): string {
    const page = Math.floor(index / PAGE_SIZE);
    if (page === currentPage) return String(index % PAGE_SIZE + 1);
    return page > currentPage ? "ARROW_RIGHT" : "ARROW_LEFT";
  }
}
