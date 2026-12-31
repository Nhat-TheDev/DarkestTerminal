import type { AbilityEffect, AbilityFightState, ArtifactEffect, Character, CombatState, CounterId, Id, LogEntry, Monster, SkillDefinition, SkillEffect, FaceStat, Summon } from "../types";
import { isSummon, type Actor, type ResolveContext } from "./actors";
import { t } from "../data/strings";
import { BALANCE } from "../data/balanceConfig";
import { getClass } from "../data/classes";
import { getStatusEffect, isInert } from "../data/statusEffects";
import { counterFillCount, counterLimit, counterValue, emptyCounter, fillCounter, takeFromCounter } from "./abilityCounters";
import { legacyAbilityEntries } from "./abilityEffects";
import { drillSteps, guardPercent } from "./abilityDrill";
import { shellLeft, shellOf } from "./abilityShell";
import { grantArtifactShield } from "./artifactEffects";
import { combinePercents, legacyCombatEffects, raisedHealing, totalLifestealPercent, totalReflectDamagePercent } from "./artifacts";
import { harmfulStatusKinds, outcome } from "./damageMath";
import { noteAffected, noteFearChange } from "./logSession";
import { characterBaseStats } from "./party";
import type { EngineContext } from "./combatRefs";
import { QUARTERS, quartersGone } from "./monsterBars";
import { applyStatusEffectToActor, resolveSkillEffect } from "./resolver";
import { bothersMonsters } from "./statusRoles";

// Not an instance id, so no Artifact takes this shield for its own.
const OVERHEAL_SHIELD_ID = "overheal";
const COUNTER_SHIELD_ID = "ability-counter";

export interface CastPower {
  outputPercent: number;
  directDamagePercent: number;
  statusTurns: number;
  /** The action takes no accuracy roll. */
  sureHit?: true;
}

/** The resolve context of a status the cast leaves. `potencyBase` is the potency it lands at, output included. */
export function abilityStatusContext(power: CastPower, potencyBase: number): Pick<ResolveContext, "abilityOutputPercent" | "abilityStatusTurns" | "abilityPotencyShare"> {
  return { abilityOutputPercent: power.outputPercent, abilityStatusTurns: power.statusTurns, abilityPotencyShare: potencyBase / (potencyBase - power.outputPercent) };
}

export function fightStateOf(heroId: Id, combat: CombatState): AbilityFightState {
  return ((combat.abilityFight ??= {})[heroId] ??= { damagingActions: 0 });
}

function cameAfter(state: AbilityFightState | undefined, after: "basicAttack" | "dodge"): boolean {
  return !!(after === "basicAttack" ? state?.afterBasic : state?.afterDodge);
}

function waitsFor(effects: readonly (AbilityEffect | ArtifactEffect)[], after: "basicAttack" | "dodge"): boolean {
  return effects.some((effect) => "after" in effect && effect.after === after);
}

function isReady(effect: { after?: "basicAttack" | "dodge" }, state: AbilityFightState | undefined): boolean {
  return effect.after === undefined || cameAfter(state, effect.after);
}

/** The share of `skill`'s MP taken off for what came before it. Reading it spends nothing. */
export function skillDiscountPercent(owner: Character, skill: SkillDefinition, combat: CombatState | null): number {
  const state = combat?.abilityFight?.[owner.id];
  if (!state || skill.mpCost === 0) return 0;
  return legacyCombatEffects(owner).reduce((total, effect) => (effect.kind === "skillDiscount" && cameAfter(state, effect.after) ? total + effect.percent : total), 0);
}

/** The MP the owner's basic attack recovers by itself; their effects raise it by at least 1 point when they do. */
export function basicAttackRecovery(owner: Character): number {
  const { isMagic } = getClass(owner.classId).skills.find((skill) => skill.slot === 0)!;
  const share = isMagic ? BALANCE.combat.magicBasicAttackMpPercent : BALANCE.combat.basicAttackMpPercent;
  const amount = Math.max(1, Math.round((owner.maxMp * share) / 100));
  const percent = legacyCombatEffects(owner).reduce((total, effect) => (effect.kind === "basicAttackMp" ? total + effect.percent : total), 0);
  return percent > 0 ? Math.max(amount + 1, Math.round((amount * (100 + percent)) / 100)) : amount;
}

/** The output the hero's own counters give them as they stand, from `counter` alone when given. */
export function counterOutputPercent(hero: Character, combat: CombatState, counter?: CounterId): number {
  let percent = 0;
  for (const effect of legacyCombatEffects(hero)) {
    if (effect.kind !== "counterOutput" || (counter && effect.counter !== counter)) continue;
    const held = counterValue(hero, effect.counter, combat);
    percent += effect.percent * (effect.atFull ? held / counterLimit(hero, effect.counter) : held);
  }
  return percent;
}

function sharedOutputPercent(owner: Character, party: readonly Character[], combat: CombatState): number {
  let percent = 0;
  for (const bearer of party) {
    if (bearer.id === owner.id || !standing(bearer)) continue;
    for (const effect of legacyCombatEffects(bearer)) {
      if (effect.kind === "shareCounterOutput") percent += (counterOutputPercent(bearer, combat, effect.counter) * effect.percent) / 100;
    }
  }
  return percent;
}

/** The share of a hit a hero sends back, their counters included. */
function ownReflectPercent(hero: Character, combat: CombatState | undefined): number {
  return legacyCombatEffects(hero).reduce(
    (total, effect) => (effect.kind === "counterReflect" && combat ? total + effect.percent * counterValue(hero, effect.counter, combat) : total),
    totalReflectDamagePercent(hero),
  );
}

/** Who sends back part of a hit on `target`, and what share of it. */
export function reflectPercentFor(target: Character, party: readonly Character[], combat: CombatState | undefined): { bearer: Character; percent: number }[] {
  const shares = [{ bearer: target, percent: ownReflectPercent(target, combat) }];
  for (const bearer of party) {
    if (bearer === target || !standing(bearer)) continue;
    for (const effect of legacyCombatEffects(bearer)) {
      if (effect.kind === "reflectForAllies") shares.push({ bearer, percent: (ownReflectPercent(bearer, combat) * effect.percent) / 100 });
    }
  }
  return shares.filter((share) => share.percent > 0);
}

/** "own" is the bearer's full counter, "given" a free skill another hero passed on. */
export type FreeCast = "own" | "given" | null;

/** Only a skill with an MP cost can be free. */
export function freeCastOf(hero: Character, skill: SkillDefinition, party: readonly Character[], combat: CombatState): FreeCast {
  return freeCastSource(hero, skill, party, combat)?.cast ?? null;
}

function freeCastSource(hero: Character, skill: SkillDefinition, party: readonly Character[], combat: CombatState) {
  if (skill.slot === 0 || skill.mpCost <= 0) return null;
  for (const effect of legacyCombatEffects(hero)) {
    if (effect.kind !== "fullCounterFree") continue;
    if (counterValue(hero, effect.counter, combat) < counterLimit(hero, effect.counter) / counterFillCount(hero, effect.counter)) continue;
    return { cast: "own" as const, bearer: hero, effect };
  }
  for (const bearer of party) {
    if (bearer === hero) continue;
    const free = combat.abilityFight?.[bearer.id]?.freeSkills;
    if (free !== "nextAlly" && !free?.includes(hero.id)) continue;
    const effect = legacyCombatEffects(bearer).find((e) => e.kind === "fullCounterFree");
    if (effect) return { cast: "given" as const, bearer, effect };
  }
  return null;
}

/** The output a free skill of the bearer's own gains. */
export function freeCastOutput(hero: Character): string {
  return t("ui.freeCastOutput", { percent: legacyCombatEffects(hero).reduce((total, e) => (e.kind === "fullCounterFree" ? total + e.percent : total), 0) });
}

/** Says where a free skill's MP came from. */
export function noteFreeCast(hero: Character, skill: SkillDefinition, party: readonly Character[], combat: CombatState): void {
  const free = freeCastSource(hero, skill, party, combat);
  if (!free) return;
  const key = free.cast === "own" ? "combat.freeCast" : "combat.freeCastGiven";
  combat.log.push({ text: t(`${key}.${free.effect.counter}`, { actor: hero.name }), kind: "info" });
}

function spendFreeCast(hero: Character, skill: SkillDefinition, party: readonly Character[], combat: CombatState): void {
  const free = freeCastSource(hero, skill, party, combat);
  if (!free) return;
  const state = fightStateOf(free.bearer.id, combat);
  if (free.cast === "given") {
    const left = state.freeSkills === "nextAlly" ? [] : state.freeSkills!.filter((id) => id !== hero.id);
    if (left.length > 0) state.freeSkills = left;
    else delete state.freeSkills;
    return;
  }
  const { counter } = free.effect;
  const fill = counterLimit(hero, counter) / counterFillCount(hero, counter);
  if (counterValue(hero, counter, combat) >= fill * 2) {
    takeFromCounter(hero, counter, fill * 2, combat);
    state.freeSkills = party.filter((ally) => ally !== hero).map((ally) => ally.id);
    return;
  }
  takeFromCounter(hero, counter, fill, combat);
  if (!Array.isArray(state.freeSkills) && legacyCombatEffects(hero).some((e) => e.kind === "freeNextAlly")) state.freeSkills = "nextAlly";
}

/** `ownSkill` is a skill the hero uses themselves: neither a basic attack nor a Command. */
export function castPower(owner: Character, skill: SkillDefinition, combat: CombatState, ownSkill: boolean, party: readonly Character[]): CastPower {
  const state = combat.abilityFight?.[owner.id];
  const paid = skill.mpCost > 0;
  const actions = state?.damagingActions ?? 0;
  const banked = (state?.readyOutput ?? 0) + (ownSkill ? state?.readySkillOutput ?? 0 : 0);
  const power: CastPower = { outputPercent: banked, directDamagePercent: 0, statusTurns: 0 };
  for (const effect of legacyCombatEffects(owner)) {
    if (effect.kind === "countedStrike") {
      const due = effect.every === undefined ? actions === 0 : actions > 0 && actions % effect.every === 0;
      if (due) power.directDamagePercent += effect.percent;
    } else if (effect.kind === "output") {
      if (isReady(effect, state) && (!effect.paidSkillOnly || paid)) power.outputPercent += effect.percent;
    } else if (effect.kind === "statusTurns" && effect.on === undefined && paid && isReady(effect, state)) power.statusTurns += effect.turns;
    else if (effect.kind === "counterDamage") power.directDamagePercent += effect.percent * counterValue(owner, effect.counter, combat);
  }
  for (const step of drillSteps(owner, combat)) if (step.step === "strike") power.directDamagePercent += step.percent;
  power.outputPercent += counterOutputPercent(owner, combat) + sharedOutputPercent(owner, party, combat);
  const shell = state?.shell && shellOf(owner);
  if (shell && shellLeft(owner) === 0) power.outputPercent += shell.outputPercent;
  power.outputPercent += missingHpPercent(owner, "output");
  const free = freeCastSource(owner, skill, party, combat);
  if (free?.cast === "own") power.outputPercent += free.effect.percent;
  return power;
}

export function isWatched(hero: Character, target: Actor, combat: CombatState): boolean {
  return combat.abilityFight?.[hero.id]?.watched?.targetId === target.id && target.hp > 0;
}

/** True when the hero's own hits and statuses on `target` take no roll. */
export function certainOnWatched(hero: Character, target: Actor, combat: CombatState): boolean {
  return isWatched(hero, target, combat) && legacyCombatEffects(hero).some((effect) => effect.kind === "alwaysHit" && effect.on === "watched");
}

/** Extra turns for the statuses of the hero's own action on `target`. */
export function watchedStatusTurns(hero: Character, target: Actor, combat: CombatState): number {
  if (!isWatched(hero, target, combat)) return 0;
  return legacyCombatEffects(hero).reduce((total, effect) => (effect.kind === "statusTurns" && effect.on === "watched" ? total + effect.turns : total), 0);
}

/** Call when monsters may have fallen or left: nothing is remembered about them. */
export function forgetFallen(combat: CombatState, monsters: readonly Monster[]): void {
  const standing = new Set(monsters.filter((monster) => monster.hp > 0).map((monster) => monster.id));
  for (const state of Object.values(combat.abilityFight ?? {})) {
    if (state.watched && !standing.has(state.watched.targetId)) delete state.watched;
    if (state.opponent?.targetId !== undefined && !standing.has(state.opponent.targetId)) delete state.opponent.targetId;
    for (const marks of [state.hitByOthers, state.called, state.threads]) {
      for (const id of Object.keys(marks ?? {})) if (!standing.has(id)) delete marks![id];
    }
  }
}

// Transient: set for what is left of a round once its statuses have counted down.
const countedDown = new WeakSet<CombatState>();

export function noteRoundCountdown(combat: CombatState): void {
  countedDown.add(combat);
}

export function forgetRoundCountdown(combat: CombatState): void {
  countedDown.delete(combat);
}

/** Call when monsters may have lost HP: pays for each quarter an Elite or Boss newly lost and each other enemy newly fallen. */
export function settleBrokenEnemies(combat: CombatState, ctx: EngineContext): void {
  const bearers = ctx.party.filter((hero) => legacyCombatEffects(hero).some((effect) => effect.kind === "brokenEnemyMp" || effect.kind === "brokenEnemyStatus"));
  if (bearers.length === 0) return;
  let moments = 0;
  for (const { ref } of combat.combatants) {
    const monster = ref.kind === "monster" ? ctx.monsters.find((m) => m.id === ref.id) : undefined;
    if (!monster) continue;
    const gone = Math.max(monster.quartersLost ?? 0, quartersGone(monster));
    const counted = combat.brokenQuarters?.[monster.id];
    const lost = gone - (counted ? counted.bar * QUARTERS + counted.quarters : 0);
    if (lost <= 0) continue;
    const bar = Math.floor((gone - 1) / QUARTERS);
    (combat.brokenQuarters ??= {})[monster.id] = { bar, quarters: gone - bar * QUARTERS };
    moments += monster.tier === "normal" ? 1 : lost;
  }
  if (moments === 0) return;
  for (const bearer of bearers.filter(standing)) {
    for (const effect of legacyCombatEffects(bearer)) {
      if (effect.kind === "brokenEnemyMp") recoverMp(bearer, moments * Math.round((characterBaseStats(bearer).maxMp * effect.percent) / 100), combat);
      else if (effect.kind === "brokenEnemyStatus") {
        // This round has no countdown left, so one turn fewer still ends with the next.
        const turns = countedDown.has(combat) ? effect.durationTurns - 1 : effect.durationTurns;
        if (turns < 1) continue;
        for (const hero of ctx.party.filter(standing)) {
          applyStatusEffectToActor(hero, effect.statusEffectId, turns, { log: combat.log });
          noteAffected(combat, hero);
        }
      }
    }
  }
}

function recoverMp(hero: Character, amount: number, combat: CombatState): void {
  const before = hero.mp;
  hero.mp = Math.min(hero.maxMp, hero.mp + amount);
  if (hero.mp === before) return;
  noteAffected(combat, hero);
  combat.log.push({ text: t("resolver.restoreMp", { target: hero.name, amount: hero.mp - before }), kind: "heal", ...outcome(hero, "mana", hero.id) });
}

function packPercent(bearer: Character, kind: "packHunt" | "packHuntEach" | "packCall"): number {
  return legacyCombatEffects(bearer).reduce((total, effect) => (effect.kind === kind ? total + effect.percent : total), 0);
}

/** Call with the enemies a direct hit landed on: a hero's action or channel pulse, or a summon's turn. */
export function notePackHit(hitter: Character | Summon, struck: readonly Monster[], party: readonly Character[], combat: CombatState): void {
  for (const bearer of party) {
    if (bearer === hitter || !bearer.isAlive || isInert(bearer) || packPercent(bearer, "packHunt") === 0) continue;
    for (const monster of struck) {
      if (monster.hp <= 0) continue;
      const hitters = ((fightStateOf(bearer.id, combat).hitByOthers ??= {})[monster.id] ??= []);
      if (!hitters.includes(hitter.id)) hitters.push(hitter.id);
    }
  }
}

/** What the pack that hit `target` adds to `striker`, the bearer or one of their summons, whose own hits do not count. */
function packHuntPercent(bearer: Character, striker: Character | Summon, target: Actor, combat: CombatState): number {
  const hitters = combat.abilityFight?.[bearer.id]?.hitByOthers?.[target.id]?.filter((id) => id !== striker.id).length ?? 0;
  return hitters > 0 ? packPercent(bearer, "packHunt") + packPercent(bearer, "packHuntEach") * (hitters - 1) : 0;
}

export function opponentLimit(hero: Character): number {
  return legacyCombatEffects(hero).reduce((total, effect) => (effect.kind === "opponent" ? total + effect.limit : total), 0);
}

/** `kind`'s share for each Form, when `enemyId` is the hero's opponent. */
function formPercent(hero: Character, enemyId: Id | undefined, kind: "opponentDamage" | "opponentMitigation", combat: CombatState): number {
  const opponent = combat.abilityFight?.[hero.id]?.opponent;
  if (enemyId === undefined || opponent?.targetId !== enemyId) return 0;
  return legacyCombatEffects(hero).reduce((total, effect) => (effect.kind === kind ? total + effect.percent * opponent.form : total), 0);
}

/** The enemy the action hit becomes the opponent, unless it hit the current one too. */
function takeOpponent(owner: Character, struck: readonly Monster[], combat: CombatState): void {
  if (opponentLimit(owner) === 0 || struck.length === 0) return;
  const state = fightStateOf(owner.id, combat);
  const current = state.opponent ?? { form: 0 };
  const open = struck.filter((monster) => monster.hp > 0);
  if (open.some((monster) => monster.id === current.targetId)) return;
  const [next] = open;
  if (!next) {
    if (struck.some((monster) => monster.id === current.targetId)) delete current.targetId;
    return;
  }
  const costs = legacyCombatEffects(owner).flatMap((effect) => (effect.kind === "opponentKeeps" ? [effect.cost] : []));
  state.opponent = { targetId: next.id, form: costs.length > 0 ? Math.max(0, current.form - costs[0]!) : 0 };
}

/** Call as a round ends, before cooldowns count down. */
export function buildForm(party: readonly Character[], combat: CombatState): void {
  for (const hero of party) {
    const limit = opponentLimit(hero);
    const opponent = combat.abilityFight?.[hero.id]?.opponent;
    if (!opponent || !standing(hero)) continue;
    if (opponent.targetId !== undefined) opponent.form = Math.min(limit, opponent.form + 1);
    if (opponent.form < limit) continue;
    const turns = legacyCombatEffects(hero).reduce((total, effect) => (effect.kind === "opponentCooldown" ? total + effect.turns : total), 0);
    for (const [skillId, left] of Object.entries(hero.cooldownsRemaining)) hero.cooldownsRemaining[skillId] = Math.max(0, left - turns);
  }
}

/** What the hero's own effects add against `target`, which every direct hit of theirs takes. */
export function ownDamagePercentOn(hero: Character, target: Actor, combat: CombatState): number {
  const perStatus = legacyCombatEffects(hero).reduce((total, effect) => (effect.kind === "afflictedDamage" ? total + effect.percent : total), 0);
  return formPercent(hero, target.id, "opponentDamage", combat) + packHuntPercent(hero, hero, target, combat) + perStatus * harmfulStatusKinds(target) + targetMissingHpPercent(hero, target);
}

function targetMissingHpPercent(hero: Character, target: Actor): number {
  const percent = legacyCombatEffects(hero).reduce((total, effect) => (effect.kind === "targetMissingHp" ? total + effect.percent : total), 0);
  return percent * Math.min(1, Math.max(0, 1 - target.hp / target.maxHp));
}

/** The extra direct damage of `source`, a hero or a summon, against `target`, as the pack stands now. */
export function packDamagePercent(source: Actor, target: Actor, party: readonly Character[], combat: CombatState): number {
  let percent = 0;
  for (const bearer of party) {
    if (!bearer.isAlive || isInert(bearer)) continue;
    if (source === bearer) {
      percent += ownDamagePercentOn(bearer, target, combat);
      continue;
    }
    const state = combat.abilityFight?.[bearer.id];
    if (!state) continue;
    if (!isSummon(source)) {
      const share = legacyCombatEffects(bearer).reduce((total, effect) => (effect.kind === "opponentShare" ? total + effect.percent : total), 0);
      percent += (formPercent(bearer, target.id, "opponentDamage", combat) * share) / 100;
    }
    const called = state.called?.[target.id];
    const ownSummon = isSummon(source) && source.ownerId === bearer.id;
    if (ownSummon && legacyCombatEffects(bearer).some((effect) => effect.kind === "packHunt" && effect.summonsToo)) percent += packHuntPercent(bearer, source, target, combat);
    if (isSummon(source) ? called && ownSummon : called === "allyAndSummons") percent += packPercent(bearer, "packCall");
  }
  return percent;
}

/** A hero's action answers what they remember of the pack and calls it anew; an ally's takes the call left for the next one. */
function settlePack(owner: Character, struck: readonly Monster[], combat: CombatState): void {
  for (const [heroId, state] of Object.entries(combat.abilityFight ?? {})) {
    if (heroId === owner.id) {
      delete state.hitByOthers;
      delete state.called;
      continue;
    }
    for (const monster of struck) if (state.called?.[monster.id] === "allyAndSummons") state.called[monster.id] = "summons";
  }
  if (packPercent(owner, "packCall") === 0) return;
  for (const monster of struck) if (monster.hp > 0) (fightStateOf(owner.id, combat).called ??= {})[monster.id] = "allyAndSummons";
}

/** The gaze stays on the watched enemy the action hit, else takes the first one hit, of those still standing; with none it ends. */
function moveGaze(owner: Character, { aimedAtEnemy, reached }: ActionOutcome, combat: CombatState): void {
  if (!aimedAtEnemy && reached.length === 0) return;
  const state = fightStateOf(owner.id, combat);
  const standing = reached.filter((monster) => monster.hp > 0);
  const kept = standing.find((monster) => monster.id === state.watched?.targetId);
  const next = kept ?? standing[0];
  if (next) state.watched = { targetId: next.id, streak: kept ? state.watched!.streak + 1 : 1 };
  else delete state.watched;
}

/** What the owner adds to every direct hit of their own, whether or not an action of theirs lands it. */
export function directDamagePercent(owner: Character): number {
  const fromStatuses = owner.activeStatusEffects.reduce((total, active) => total + (getStatusEffect(active.statusEffectId).directDamagePercent ?? 0), 0);
  return legacyCombatEffects(owner).reduce((total, effect) => (effect.kind === "directDamage" ? total + effect.percent : total), fromStatuses);
}

export function missingHpPercent(character: Character, benefit: "mitigation" | "output" | "debuffResist"): number {
  const percent = legacyCombatEffects(character).reduce((total, effect) => (effect.kind === "missingHp" && effect.benefit === benefit ? total + effect.percent : total), 0);
  return percent * Math.min(1, Math.max(0, 1 - character.hp / character.maxHp));
}

/** What the owner's effects take off a direct hit on them, as they stand now. */
export function mitigationPercent(hero: Character, combat: CombatState, against?: { party: readonly Character[]; skillId?: Id; attackerId?: Id }): number {
  const seen = against?.skillId ? seenSkillPercent(against.party, against.skillId, combat) : 0;
  const form = formPercent(hero, against?.attackerId, "opponentMitigation", combat);
  const pulled = draggedPercent(hero, against?.attackerId, combat);
  return seen + form + pulled + guardPercent(hero, against?.party ?? [hero], combat) + legacyCombatEffects(hero).reduce(
    (total, effect) => (effect.kind === "counterMitigation" ? total + effect.percent * counterValue(hero, effect.counter, combat) : total),
    missingHpPercent(hero, "mitigation"),
  );
}

function draggedPercent(hero: Character, attackerId: Id | undefined, combat: CombatState): number {
  if (attackerId === undefined || combat.abilityFight?.[hero.id]?.dragged?.[attackerId] !== combat.roundNumber) return 0;
  return legacyCombatEffects(hero).reduce((total, effect) => (effect.kind === "dragMitigation" ? total + effect.percent : total), 0);
}

function seenSkillPercent(party: readonly Character[], skillId: Id, combat: CombatState): number {
  let percent = 0;
  for (const bearer of party) {
    if (!standing(bearer) || !combat.abilityFight?.[bearer.id]?.seenSkills?.includes(skillId)) continue;
    for (const effect of legacyCombatEffects(bearer)) if (effect.kind === "seenSkillMitigation") percent += effect.percent;
  }
  return percent;
}

/** Call once an enemy's use of a skill is over. */
export function noteSeenSkill(skillId: Id, party: readonly Character[], combat: CombatState): void {
  for (const bearer of party) {
    if (!legacyCombatEffects(bearer).some((effect) => effect.kind === "seenSkillMitigation")) continue;
    const state = fightStateOf(bearer.id, combat);
    const seen = state.seenSkills ?? [];
    if (!seen.includes(skillId)) state.seenSkills = [...seen, skillId];
  }
}

/** Fills what waits on an action the hero has not used before in this fight. */
function noteNewAction(owner: Character, skillId: Id, combat: CombatState): void {
  if (!legacyCombatEffects(owner).some((effect) => effect.kind === "counter" && effect.on === "newAction")) return;
  const state = fightStateOf(owner.id, combat);
  const used = state.usedActions ?? [];
  if (used.includes(skillId)) return;
  state.usedActions = [...used, skillId];
  fillCounter(owner, "newAction", combat);
}

/** Call when `bearer` dodges, evades an attack, or a clone takes a blow meant for them. */
export function noteDodge(bearer: Character, combat: CombatState): void {
  const effects = legacyCombatEffects(bearer);
  for (const effect of effects) if (effect.kind === "counterDodge") emptyCounter(bearer, effect.counter, combat);
  if (!waitsFor(effects, "dodge")) return;
  const state = fightStateOf(bearer.id, combat);
  state.afterDodge = true;
  if (effects.some((effect) => effect.kind === "sureCrit")) state.critReady = true;
  if (!state.actsFirst && effects.some((effect) => effect.kind === "actFirst")) {
    state.actsFirst = true;
    combat.log.push({ text: t("combat.actsFirstNextRound", { actor: bearer.name }), kind: "info" });
  }
}

function afterimageOf(hero: Character): Extract<AbilityEffect, { kind: "afterimage" }> | undefined {
  return legacyCombatEffects(hero).find((effect) => effect.kind === "afterimage");
}

function alliesAfterimageOf(hero: Character): Extract<AbilityEffect, { kind: "afterimageForAllies" }> | undefined {
  return legacyCombatEffects(hero).find((effect) => effect.kind === "afterimageForAllies");
}

/** Call once for each action a hero carries out. */
export function leaveAfterimage(hero: Character, combat: CombatState): void {
  if (afterimageOf(hero)) fightStateOf(hero.id, combat).afterimage = true;
}

export interface StruckAfterimage {
  hero: Character;
  /** Whoever dealt the blow it took, an ally striking first included. */
  attacker: Monster;
}

// Transient: what the enemy action under way has done to afterimages.
const afterimageBlows = new WeakMap<CombatState, { rolled: Set<Id>; struck: StruckAfterimage[] }>();

/** True when an afterimage took the blow aimed at `target`; it is spent, and `target` has dodged. */
export function strikeAfterimage(target: Character, attacker: Monster, combat: CombatState, ctx: EngineContext): boolean {
  const bearer = [target, ...ctx.party.filter((hero) => hero !== target)].find((hero) => standing(hero) && combat.abilityFight?.[hero.id]?.afterimage
    && (hero === target || alliesAfterimageOf(hero)));
  const effect = bearer && (bearer === target ? afterimageOf(bearer) : alliesAfterimageOf(bearer));
  if (!bearer || !effect) return false;
  const blows = afterimageBlows.get(combat) ?? { rolled: new Set<Id>(), struck: [] };
  afterimageBlows.set(combat, blows);
  if (blows.rolled.has(target.id)) return false;
  blows.rolled.add(target.id);
  if (!ctx.rng.chance(effect.chance / 100)) return false;
  delete combat.abilityFight![bearer.id]!.afterimage;
  blows.struck.push({ hero: bearer, attacker });
  combat.log.push({ text: t("combat.afterimageStruck", { actor: attacker.name, target: bearer.name }), kind: "info" });
  noteDodge(target, combat);
  return true;
}

/** The afterimages the enemy action just over struck. Call when every enemy action ends. */
export function takeStruckAfterimages(combat: CombatState): StruckAfterimage[] {
  const struck = afterimageBlows.get(combat)?.struck ?? [];
  afterimageBlows.delete(combat);
  return struck;
}

/** True for the one hit that takes a waiting critical. */
export function takeCritReady(hero: Character, combat: CombatState): boolean {
  const state = combat.abilityFight?.[hero.id];
  if (!state?.critReady) return false;
  delete state.critReady;
  return true;
}

type LifestealKind = "lifesteal" | "statusLifesteal" | "summonLifesteal";

/** A `statusLifesteal` that names a status draws from that one alone. */
function drawsFrom(effect: ArtifactEffect, kind: LifestealKind, statusEffectId?: Id): effect is Extract<ArtifactEffect, { kind: LifestealKind }> {
  if (effect.kind !== kind) return false;
  return effect.kind !== "statusLifesteal" || !effect.statusEffectId || effect.statusEffectId === statusEffectId;
}

/** Heals `bearer` for their `kind` share of `damage`; what full HP turns away may become a shield or, with `combat`, fill a counter. True when HP was gained. */
export function drainLife(bearer: Character, kind: LifestealKind, damage: number, log: LogEntry[], statusEffectId?: Id, combat?: CombatState): boolean {
  if (!bearer.isAlive || isInert(bearer)) return false;
  const percent = kind === "lifesteal" ? totalLifestealPercent(bearer)
    : legacyCombatEffects(bearer).reduce((total, effect) => (drawsFrom(effect, kind, statusEffectId) ? total + effect.percent : total), 0);
  const healed = raisedHealing(bearer, Math.round((damage * percent) / 100));
  if (healed <= 0) return false;
  const before = bearer.hp;
  bearer.hp = Math.min(bearer.maxHp, bearer.hp + healed);
  const gained = bearer.hp - before;
  if (gained > 0) log.push({ text: t("combat.lifesteal", { bearer: bearer.name, amount: gained }), kind: "heal", ...outcome(bearer, "heal", bearer.id) });
  shieldOverheal(bearer, healed - gained, log);
  if (combat) fillCounter(bearer, "overheal", combat, healed - gained);
  return gained > 0;
}

function shieldOverheal(bearer: Character, lost: number, log: LogEntry[]): void {
  if (lost <= 0) return;
  for (const effect of legacyCombatEffects(bearer)) {
    if (effect.kind !== "overhealShield") continue;
    const baseMaxHp = characterBaseStats(bearer).maxHp;
    const held = (bearer.artifactShields ?? []).reduce((total, shield) => (shield.artifactInstanceId === OVERHEAL_SHIELD_ID ? total + shield.amount : total), 0);
    const amount = Math.min(Math.round((lost * effect.percent) / 100), Math.floor((baseMaxHp * effect.capPercent) / 100) - held);
    // Not repairable: a repaired one would push the held total past the cap.
    const added = grantArtifactShield(bearer, { artifactInstanceId: OVERHEAL_SHIELD_ID, amount, repairable: false, ofAbility: true }, baseMaxHp);
    if (added > 0) log.push({ text: t("artifact.shieldGranted", { target: bearer.name, amount: added }), kind: "buff", ...outcome(bearer, "buff", bearer.id) });
  }
}

// Transient: marked and read within one monster turn, never saved.
const hitByEnemy = new WeakSet<Character>();

export function noteEnemyHit(target: Character): void {
  hitByEnemy.add(target);
}

export function takeEnemyHit(target: Character): boolean {
  return hitByEnemy.delete(target);
}

const afflictedByEnemy = new WeakSet<Character>();

export function noteAffliction(target: Character): void {
  afflictedByEnemy.add(target);
}

export function takeAffliction(target: Character): boolean {
  return afflictedByEnemy.delete(target);
}

// Transient: gathered over one round and read at its end, never saved.
const hpLostThisRound = new WeakMap<Character, number>();
const dealtThisRound = new WeakSet<Character>();

export function noteHpLost(hero: Character, hpLost: number): void {
  if (hpLost > 0) hpLostThisRound.set(hero, (hpLostThisRound.get(hero) ?? 0) + hpLost);
}

export function noteDamageDealt(hero: Character): void {
  dealtThisRound.add(hero);
}

export function forgetRound(hero: Character): void {
  hpLostThisRound.delete(hero);
  dealtThisRound.delete(hero);
}

/** The one with the smallest share of their max HP; the first of them on a tie. */
export function mostWounded<T extends Actor>(actors: readonly T[]): T | undefined {
  let best: T | undefined;
  for (const actor of actors) if (!best || actor.hp / actor.maxHp < best.hp / best.maxHp) best = actor;
  return best;
}

/** The other hero with the smallest share of their max HP, among those who can take a heal. */
export function mostWoundedOther(hero: Character, party: readonly Character[]): Character | undefined {
  return mostWounded(party.filter((member) => member !== hero && member.isAlive && !isInert(member) && member.hp < member.maxHp));
}

export function healAtRoundEnd(party: Character[], combat: CombatState): void {
  for (const hero of party) {
    const lost = hpLostThisRound.get(hero) ?? 0;
    const idle = !dealtThisRound.has(hero);
    forgetRound(hero);
    if (lost === 0 || !hero.isAlive || isInert(hero)) continue;
    const effects = legacyCombatEffects(hero);
    const percent = effects.reduce((total, effect) => (effect.kind === "roundHeal" && (effect.when === undefined || idle) ? total + effect.percent : total), 0);
    const amount = Math.round((lost * percent) / 100);
    healAsRoundEnds(hero, hero, amount, combat);
    const sharePercent = effects.reduce((total, effect) => (effect.kind === "roundHealShare" ? total + effect.percent : total), 0);
    const ally = mostWoundedOther(hero, party);
    if (ally) healAsRoundEnds(hero, ally, Math.round((amount * sharePercent) / 100), combat);
  }
}

function healAsRoundEnds(source: Character, target: Character, amount: number, combat: CombatState): void {
  if (amount <= 0) return;
  const lines: LogEntry[] = [];
  const before = target.hp;
  resolveSkillEffect({ kind: "heal", amount }, source, target, { log: lines });
  const gained = target.hp - before;
  if (gained <= 0) return;
  noteAffected(combat, target);
  combat.log.push({ ...lines[0]!, text: t("combat.roundHeal", { actor: target.name, amount: gained }) });
}

/** Allies a hero's own skill reached, the hero left out: healed, buffed, cleansed, shielded or calmed. */
export function settleHelp(owner: Character, helped: readonly Character[], combat: CombatState): void {
  const effects = legacyCombatEffects(owner);
  for (const ally of helped) {
    for (const effect of effects) {
      if (effect.kind === "easeFear") {
        const before = ally.survival.fear;
        resolveSkillEffect({ kind: "modifyStat", stat: "fear", amount: -effect.amount }, owner, ally, { log: combat.log });
        if (ally.survival.fear !== before) noteFearChange(combat, ally);
      } else if (effect.kind === "helpedOutput") {
        const state = fightStateOf(ally.id, combat);
        state.readyOutput = Math.max(state.readyOutput ?? 0, effect.percent);
      }
    }
  }
}

export interface ActionOutcome {
  landedDamageHit: boolean;
  helped: readonly Character[];
  /** An effect of the action was aimed at an enemy, hit or not. */
  aimedAtEnemy: boolean;
  /** Enemies whose accuracy roll the action passed or that it hit without one, in order. */
  reached: readonly Monster[];
  /** Enemies a direct hit of the action landed on, in order; thrown dice included. */
  struck: readonly Monster[];
  /** The face it turned and the die it rolled, which an added strike repeats. */
  face?: FaceStat;
  die?: number;
  /** What a single-target skill did to its target. */
  received?: Received;
}

export interface Received {
  target: Actor;
  /** Before HP limits, overkill and overheal included. */
  damage: number;
  healing: number;
  /** The status effects that landed. */
  statuses: readonly SkillEffect[];
  /** The potency they landed at. */
  potencyPercent: number;
}

function shieldAlliesFromCounter(owner: Character, counter: CounterId, party: readonly Character[], combat: CombatState): void {
  const percent = legacyCombatEffects(owner).reduce((total, effect) => (effect.kind === "counterShieldAllies" && effect.counter === counter ? total + effect.percent : total), 0);
  const amount = Math.round((characterBaseStats(owner).maxHp * percent * counterValue(owner, counter, combat)) / 100);
  if (amount <= 0) return;
  for (const ally of party) {
    if (ally === owner || !standing(ally)) continue;
    const added = grantArtifactShield(ally, { artifactInstanceId: COUNTER_SHIELD_ID, amount, repairable: false, ofAbility: true }, characterBaseStats(ally).maxHp);
    if (added <= 0) continue;
    noteAffected(combat, ally);
    combat.log.push({ text: t("artifact.shieldGranted", { target: ally.name, amount: added }), kind: "buff", ...outcome(ally, "buff", owner.id) });
  }
}

/** Call once when a hero's own action is over; spends what the action used and records what it was. */
export function settleAction(owner: Character, skill: SkillDefinition, action: ActionOutcome, combat: CombatState, ownSkill: boolean, party: readonly Character[]): void {
  spendFreeCast(owner, skill, party, combat);
  const { landedDamageHit, struck } = action;
  const effects = legacyCombatEffects(owner);
  if (effects.some((effect) => ("on" in effect && effect.on === "watched") || effect.kind === "watchedExposure")) moveGaze(owner, action, combat);
  // `struck` also holds the strikes past a stack cap, which carry the bonus without being the action's own hit.
  if (struck.length > 0) {
    if (effects.some((effect) => effect.kind === "afterimage")) fightStateOf(owner.id, combat).lastDamagingSkillId = skill.id;
    noteDamageDealt(owner);
    for (const effect of effects) {
      if (effect.kind !== "counterDamage") continue;
      shieldAlliesFromCounter(owner, effect.counter, party, combat);
      emptyCounter(owner, effect.counter, combat);
    }
  }
  settlePack(owner, struck, combat);
  takeOpponent(owner, struck, combat);
  noteNewAction(owner, skill.id, combat);
  const counted = landedDamageHit && effects.some((effect) => effect.kind === "countedStrike");
  const basic = skill.slot === 0 && waitsFor(effects, "basicAttack");
  if (!combat.abilityFight?.[owner.id] && !counted && !basic) return;
  const state = fightStateOf(owner.id, combat);
  delete state.afterBasic;
  delete state.afterDodge;
  delete state.readyOutput;
  if (ownSkill) delete state.readySkillOutput;
  if (counted) state.damagingActions++;
  if (basic) state.afterBasic = true;
}

/** The hero's first effect of `kind`. */
export function effectOf<K extends AbilityEffect["kind"]>(hero: Character, kind: K) {
  return legacyCombatEffects(hero).find((effect) => effect.kind === kind) as Extract<AbilityEffect, { kind: K }> | undefined;
}

/** Alive and able to act for others. */
export function standing(hero: Character): boolean {
  return hero.isAlive && hero.hp > 0 && !isInert(hero);
}

/** What the other heroes' effects give `target` against a harmful status. */
export function sharedDebuffResistPercent(target: Character, party: readonly Character[]): number {
  let total = 0;
  for (const bearer of party) {
    if (bearer === target || !standing(bearer)) continue;
    const effects = legacyAbilityEntries(bearer).map((entry) => entry.effect);
    const own = effects.reduce((sum, effect) => (effect.kind === "debuffResist" ? combinePercents(sum, effect.percent) : sum), 0);
    for (const effect of effects) if (effect.kind === "shareDebuffResist") total = combinePercents(total, (own * effect.percent) / 100);
  }
  return total;
}

/** Call when an enemy's status on a hero was thrown off, or once applied, with the ids that went on: whoever holds such statuses keeps it. */
export function noteStatusRoll(target: Character, effect: SkillEffect, result: "resisted" | ReadonlySet<Id>, party: readonly Character[], combat: CombatState): void {
  if (effect.kind !== "applyStatusEffect") return;
  const ids = [effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? [])].filter(
    (id): id is Id => id !== undefined && bothersMonsters(getStatusEffect(id)) && (result === "resisted" || result.has(id)),
  );
  if (ids.length === 0) return;
  for (const holder of party) {
    if (!standing(holder)) continue;
    const on = holder === target ? (result === "resisted" ? "thrownOff" : "landed") : result === "resisted" ? "allyThrownOff" : null;
    const effects = legacyCombatEffects(holder).flatMap((e) => (e.kind === "holdStatus" ? [e] : []));
    if (!effects.some((e) => e.on === on)) continue;
    const limit = effects.find((e) => e.limit !== undefined)!.limit!;
    const state = fightStateOf(holder.id, combat);
    for (const statusEffectId of ids) {
      const others = (state.heldStatuses ?? []).filter((entry) => entry.statusEffectId !== statusEffectId);
      // A new list each time: an action under way keeps the one it started with.
      state.heldStatuses = [...others, { statusEffectId, durationTurns: effect.durationTurns ?? 1 }].slice(-limit);
    }
  }
}
