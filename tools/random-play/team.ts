import type { App } from "../../src/ui/app";
import type { Game } from "../../src/engine/game";
import { getActorByRef, channelStatus, checkSkillUsable, coinFlipWinChance, isCommandSkill, withBasicAttackOverride } from "../../src/engine/combat";
import { activeFormId, getClass, getEffectiveSkill, getSkill, skillInForm, ownPassiveRank, passiveFormBonus } from "../../src/data/classes";
import { bloodGift, templeActionsAvailable } from "../../src/engine/temple";
import { resolveSkillEffect, combatFearTier, getFearAccuracyPenalty, type Actor } from "../../src/engine/resolver";
import { barsOf } from "../../src/engine/monsterBars";
import type { Rng } from "../../src/engine/rng";
import { pendingReflectionOptions } from "../../src/ui/screens/events";
import { getRoom } from "../../src/engine/dungeon";
import { getArtifact } from "../../src/data/artifacts";
import { getStatusEffect, isInert, statusSatisfiesRequirement } from "../../src/data/statusEffects";
import { BALANCE } from "../../src/data/balanceConfig";
import { CAMP_KIT_ITEM_ID } from "../../src/data/items";
import { getSummonArchetype, getSummonCast, getSummonSkill } from "../../src/data/summons";
import { combatInventoryEntries, skillEntries } from "../../src/ui/state";
import { ITEM_PAGE_SIZE } from "../../src/ui/pagination";
import type { Character, CombatantRef, Id, ItemDefinition, Monster, Room, SkillDefinition, SkillEffect, StatusEffectDefinition, LogEntry } from "../../src/types";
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
/** What a status on an enemy is worth, as a share of the caster's offense, when ranking skills. */
const STATUS_VALUE = 0.4;

export type TurnPlan =
  | { kind: "skill"; skill: SkillDefinition; target: CombatantRef | null; starved: boolean; /** The shape a `shiftForm` skill takes; null is the class's own. */ form?: Id | null }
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

type FormChoice = NonNullable<SkillEffect["formChoices"]>[number];
const shiftEffect = (skill: SkillDefinition) => (skill.effects ?? []).find((e) => e.kind === "shiftForm");
const formOfChoice = (actor: Character, choice: FormChoice) => (choice.formStatusId === undefined ? getClass(actor.classId).defaultFormId : getStatusEffect(choice.formStatusId).formId);

/** `actor` as it would stand in the shape: its attack and magic power rebuilt from the base under that form's stat profile, and only that form's status worn. */
function inShape(actor: Character, choice: FormChoice): Character {
  const worn = actor.activeStatusEffects.filter((s) => getStatusEffect(s.statusEffectId).formId !== undefined);
  const base = { attack: actor.attack, magicPower: actor.magicPower };
  for (const form of worn) for (const stat of ["attack", "magicPower"] as const) base[stat] -= form.profileAmounts?.[stat] ?? 0;
  const profile = choice.formStatusId === undefined ? undefined : getStatusEffect(choice.formStatusId).statProfile;
  const stats = { ...base };
  for (const stat of ["attack", "magicPower"] as const) stats[stat] = Math.round((base[stat] * (profile?.percent?.[stat] ?? 100)) / 100);
  for (const gain of profile?.gains ?? []) {
    if ((gain.to === "attack" || gain.to === "magicPower") && (gain.from === "attack" || gain.from === "magicPower")) stats[gain.to] += Math.round((base[gain.from] * gain.percent) / 100);
  }
  const wearing = actor.activeStatusEffects.filter((s) => !worn.includes(s));
  if (choice.formStatusId !== undefined) wearing.push({ statusEffectId: choice.formStatusId } as Character["activeStatusEffects"][number]);
  return { ...actor, ...stats, activeStatusEffects: wearing };
}

/** What a bar offers the situation: the need of a healer when a skill ready in it meets it, else the power of its best attack, whether or not that attack is cooling down, so a shape is not left for another just while its skills recover. */
function barValue(bar: SkillDefinition[], actor: Character, mp: number, enemyCount: number, need: { heal: boolean; relief: boolean }): number {
  const affordable = bar.filter((s) => s.mpCost <= mp && (s.usesPerCombat === undefined || (actor.usesRemainingThisCombat[s.id] ?? s.usesPerCombat) > 0));
  const ready = affordable.filter((s) => (actor.cooldownsRemaining[s.id] ?? 0) <= 0);
  if ((need.heal && ready.some(isHeal)) || (need.relief && ready.some(isFearRelief))) return NEED_MET_VALUE;
  return Math.max(0, ...affordable.filter((s) => hitsEnemies(s) || s.slot === 0).map((s) => skillValue(s, actor, enemyCount)));
}

/** The shape worth taking with `shift` now, or null: its bar must beat the worn shape's by `SHIFT_MARGIN`. */
function chooseShape(actor: Character, shift: SkillDefinition, bar: SkillDefinition[], roles: Role[], enemyCount: number, need: { heal: boolean; relief: boolean }): Id | null | undefined {
  const worn = activeFormId(actor);
  const now = barValue(bar, actor, actor.mp, enemyCount, need);
  let best: { pick: Id | null; value: number; rank: number } | undefined;
  for (const choice of shiftEffect(shift)!.formChoices ?? []) {
    const form = formOfChoice(actor, choice);
    if (form === worn) continue;
    const shaped = inShape(actor, choice);
    const skills = actor.unlockedSkillIds
      .map((id) => getEffectiveSkill(getSkill(id), actor.level))
      .filter((s) => skillInForm(s, form))
      .map((s) => (s.slot === 0 ? withBasicAttackOverride(s, shaped) : s));
    const value = barValue(skills, shaped, actor.mp - shift.mpCost, enemyCount, need);
    if (enemyCount === 0 && value !== NEED_MET_VALUE) continue;
    const rank = roles.includes("tank") && choice.formStatusId !== undefined && getStatusEffect(choice.formStatusId).combatRole === "guard" ? value * GUARD_SHAPE_PREFERENCE : value;
    if (!best || rank > best.rank) best = { pick: choice.formStatusId ?? null, value, rank };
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
  return Math.max(0, 1 - getFearAccuracyPenalty(combatFearTier(actor)) - penalty);
}

function effectShare(effect: SkillEffect, skill: SkillDefinition, index: number, enemies: number): number {
  if (effect.appliesToRelation === "ally" || effect.target === "self") return 0;
  const target = effect.target ?? skill.target;
  if (target === "randomOtherEnemy") return enemies === 1 ? 1 : index > 0 ? 1 / (enemies - 1) : 0;
  return target === "allEnemies" || target === "allAlliesAndEnemies" || effect.kind === "placeFieldStatus" ? 1 : index === 0 ? 1 : 0;
}

/** Uses the resolver's unapplied hit path: the hit is calculated but never changes either actor. */
function damagePower(skill: SkillDefinition, actor: Character, target: Actor, enemies: number, index: number, minimum = false): number {
  const ownEffects = (skill.effects ?? []).filter((e) => e.kind === "applyStatusEffect" && e.target === "self" && (e.chance ?? 1) === 1);
  if (ownEffects.length > 0) {
    actor = structuredClone(actor);
    for (const effect of ownEffects) resolveSkillEffect(effect, actor, actor, { log: [], isMagic: skill.isMagic });
  }
  const hitChance = accuracy(skill, actor);
  if (minimum && hitChance < 1) return 0;
  const passive = ownPassiveRank(actor);
  const statuses = actor.activeStatusEffects.map((s) => getStatusEffect(s.statusEffectId));
  const critBonus = ((passive?.critChancePercent ?? 0) + (passive ? passiveFormBonus(actor)?.critChancePercent ?? 0 : 0) + statuses.reduce((sum, s) => sum + (s.critChancePercent ?? 0), 0)) / 100;
  const breakBonus = statuses.find((s) => s.breakBonus)?.breakBonus;
  const conditional = skill.conditionalBonus && actor.activeStatusEffects.some((s) => statusSatisfiesRequirement(s.statusEffectId, skill.conditionalBonus!.requiresStatusId));
  const ultimate = skill.isUltimate ? BALANCE.combat.ultimateMultiplierByFearTier[combatFearTier(actor) - 1]! : 1;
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
    const critMultiplierPercent = Math.max((dice ? undefined : effect.critMultiplierPercent) ?? BALANCE.combat.defaultCritMultiplierPercent, passive?.critMultiplierPercent ?? BALANCE.combat.defaultCritMultiplierPercent);
    const faces = effect.damageRollFaces?.length ? effect.damageRollFaces : [100];
    const outcomes: number[] = [];
    for (const face of faces) {
      let hit: SkillEffect = dice ? { kind: "damage", amount: effect.amount, offenseMultiplierPercent: effect.offenseMultiplierPercent, damageType: effect.damageType } : effect;
      let offense = Math.round((hit.offenseMultiplierPercent ?? 100) * face / 100);
      if (!dice && skill.casterHpBelowBonus && actor.hp / actor.maxHp < skill.casterHpBelowBonus.hpPercentThreshold / 100) offense += skill.casterHpBelowBonus.offenseMultiplierPercentBonus;
      hit = { ...hit, kind: "damage", offenseMultiplierPercent: offense, critMultiplierPercent };
      if (!dice) {
        const population = 1 + Math.min(effect.scalesWithEnemyCount?.maxPercent ?? 0, (effect.scalesWithEnemyCount?.percentPerExtraEnemy ?? 0) * Math.max(0, enemies - 1)) / 100;
        const summoned = "summonerId" in target && target.summonerId && effect.summonedMonsterDamagePercent !== undefined ? effect.summonedMonsterDamagePercent / 100 : 1;
        hit = scaled(scaled(hit, population * summoned), ultimate);
        if (conditional) hit.ignoreDefensePercent = (hit.ignoreDefensePercent ?? 0) + skill.conditionalBonus!.ignoreDefensePercentBonus;
      }
      const probe = (critical: boolean, magic = skill.isMagic) => {
        const log: LogEntry[] = [];
        resolveSkillEffect(dice && effect.alternatesWithMagic && magic ? { ...hit, damageType: "magic" } : hit, actor, target, { log, unapplied: true, isCrit: critical, isMagic: magic, executeBonus: skill.executeBonus, bonusDamagePercent: !dice && skill.slot !== 0 ? breakBonus?.skillDamageBonusPercent : undefined, ...(minimum ? { rollDamage: () => 0 } : {}) });
        return log.find((entry) => entry.hit)?.hit?.amount ?? 0;
      };
      const value = (magic = skill.isMagic) => minimum ? probe(critChance >= 1, magic) : probe(false, magic) * (1 - critChance) + probe(true, magic) * critChance;
      outcomes.push(dice && effect.alternatesWithMagic && diceCount > 0 ? (value(false) * Math.ceil(diceCount / 2) + value(true) * Math.floor(diceCount / 2)) / diceCount : value());
    }
    const damage = minimum ? Math.min(...outcomes) : outcomes.reduce((a, b) => a + b, 0) / outcomes.length;
    total += damage * hits * share * (minimum ? 1 : effect.chance ?? 1) * (minimum || dice ? 1 : hitChance);
  }
  return total;
}

/** Expected direct output plus a rough status value; actual targets supply defense, race and status context. */
export function skillPower(skill: SkillDefinition, actor: Character, enemyCount: number, targets?: readonly Monster[]): number {
  const offense = skill.isMagic ? actor.magicPower : actor.attack;
  const fallback: Character = { ...actor, hp: actor.maxHp, defense: 0, activeStatusEffects: [] };
  const victims: readonly Actor[] = targets?.length ? targets : Array.from({ length: Math.max(1, enemyCount) }, () => fallback);
  let power = 0;
  for (const [index, target] of victims.entries()) {
    power += damagePower(skill, actor, target, victims.length, index);
    for (const e of skill.effects ?? []) if (e.kind === "applyStatusEffect" || e.kind === "placeFieldStatus") power += offense * STATUS_VALUE * effectShare(e, skill, index, victims.length) * (e.chance ?? 1) * accuracy(skill, actor);
  }
  return skill.coinFlip ? power * coinFlipWinChance(skill, actor) : power;
}

export function skillValue(skill: SkillDefinition, actor: Character, enemyCount: number, targets?: readonly Monster[]): number {
  const share = actor.mp / Math.max(1, actor.maxMp);
  const costWeight = share >= 0.7 ? 2 : share >= LOW_MP_SHARE ? 4 : 8;
  return skillPower(skill, actor, enemyCount, targets) / (1 + costWeight * skill.mpCost / Math.max(1, actor.maxMp));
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

/**
 * Points of attack or magic a pure offense buff adds, summed over the allies it lands on, each ally counted on
 * its own stronger stat. Null for any skill that does anything else as well (fear relief, MP, an on-hit status),
 * since its worth is then more than the raw stat points.
 */
export function allyOffenseGain(skill: SkillDefinition, actor: Character, party: Character[]): number | null {
  const effects = skill.effects ?? [];
  const pure =
    effects.length > 0 &&
    effects.every((e) => {
      if (e.kind !== "applyStatusEffect" || !e.statusEffectId) return false;
      const status = getStatusEffect(e.statusEffectId);
      return !status.onHitStatusEffectId && status.perTurnEffects.length > 0 && status.perTurnEffects.every(raisesOffense);
    });
  if (!pure) return null;
  let gain = 0;
  for (const effect of effects) {
    const raises = getStatusEffect(effect.statusEffectId!).perTurnEffects;
    const targets = skill.target === "self" ? [actor] : party.filter((c) => !(effect.excludesCaster && c.id === actor.id));
    const gains = targets.map((ally) => {
      const stat = ally.attack >= ally.magicPower ? "attack" : "magicPower";
      const e = raises.find((r) => r.combatStat === stat);
      return e ? Math.max(effect.amount ?? e.amount ?? 0, (ally[stat] * (effect.minPercent ?? e.minPercent ?? 0)) / 100) : 0;
    });
    gain += skill.target === "singleAlly" ? Math.max(0, ...gains) : gains.reduce((x, y) => x + y, 0);
  }
  return gain;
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
export function planTurn(game: Game, actor: Character, roles: Role[], memory: FightMemory = newFightMemory()): TurnPlan {
  const party = supportTargets(game);
  const enemyRefs = game.livingEnemyRefs();
  const enemies = enemyRefs.map((ref) => ({ ref, monster: getActorByRef(ref, game.ctx) as Monster }));
  const focus = enemies.reduce<(typeof enemies)[number] | null>((best, e) => (!best || e.monster.hp < best.monster.hp ? e : best), null)?.ref ?? null;
  const guardFight = getRoom(game.state.floor, game.state.currentRoomId).type === "boss";

  const known = skillEntries(actor);
  const usable = known.filter((s) => checkSkillUsable(actor, s) === null && !isCommandSkill(s));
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
    const finishers = revives ? [] : affordable.filter((s) => (hitsEnemies(s) || s.slot === 0) && (!s.coinFlip || coinFlipWinChance(s, actor) >= 1) && damagePower(s, actor, target, 1, 0, true) >= hp);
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
  const attackValue = (s: SkillDefinition) => skillValue(s, actor, enemyRefs.length, orderedEnemies);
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
    // An attack/magic buff is worth a turn only when it adds more than the caster's own attack would; it is
    // judged on its gain, since a buff that skips the caster never shows on the caster as already active.
    const ownAttack = skillPower(chosen, actor, enemyRefs.length);
    const weakestFirst = [...party].sort((a, b) => hpShare(a) - hpShare(b));
    // A single-target attack/magic buff goes on the main striker; any other single-target support on the weakest.
    const singleTarget = (s: SkillDefinition) => (buffsOffense(s) ? mainStriker(s, actor, party) : weakestFirst.find((c) => !(s.targetsOtherAlliesOnly && c.id === actor.id)) ?? actor);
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

    const support = affordable.find((s) => {
      if (!helpsAllies(s) || isHeal(s) || has(s.effects, "damage")) return false;
      if (buffsOffense(s)) {
        if (!gapPassed || !(opening || longWait)) return false;
        const gain = allyOffenseGain(s, actor, party);
        if (gain !== null) return gain > ownAttack * (opening ? OPENING_BUFF_BAR : 1);
      }
      return !alreadyOn(s);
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

  constructor(private readonly team: Team, private readonly rng: Rng) {}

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
        const offered = (shiftEffect(ui.skill)?.formChoices ?? []).filter((c) => formOfChoice(actor, c) !== worn);
        const index = offered.findIndex((c) => (c.formStatusId ?? null) === turn.form);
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
      case "artifactDecision": {
        const pending = s.pendingArtifactDecision;
        return pending && !pending.forceEquip && getArtifact(pending.artifactId).isCursed ? "2" : "1";
      }
      case "artifactDecisionPickCharacter": {
        const counts = s.party.filter((c) => c.isAlive).map((c) => c.equippedArtifactIds.length);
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
}
