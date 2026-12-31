import type { AbilityEffect, AbilityFightState, ActiveStatusEffect, Character, CombatState, LogEntry, Monster, SkillDefinition, SkillEffect } from "../types";
import type { ActionOutcome, CastPower } from "./abilityFight";
import { isCharacter, isMonster, type Actor } from "./actors";
import { getActorByRef, livingTargetableMonsterRefs, type EngineContext } from "./combatRefs";
import { BALANCE } from "../data/balanceConfig";
import { effectiveCombatRole } from "../data/classes";
import { getStatusEffect, isInert, statusDisplayName, statusSatisfiesRequirement } from "../data/statusEffects";
import { t } from "../data/strings";
import { addedStrikes, counterLimit, counterValue, emptyCounter, fillCounter, pendingHeal, takeFromCounter } from "./abilityCounters";
import { abilityStatusContext, fightStateOf, mostWounded } from "./abilityFight";
import { releaseShell } from "./abilityShell";
import { releaseBlast } from "./abilityStrikes";
import { artifactStackCap, legacyCombatEffects } from "./artifacts";
import { applySkillEffects, creditDrainKill, hasOwnPopulation } from "./combatCast";
import { scaleDamageAndHeal } from "./combatHits";
import { healingReceivedMultiplier, outcome } from "./damageMath";
import { noteAffected } from "./logSession";
import { costsActions, isHelpfulStatusEffect, completesLostTurn, longerHeld } from "./statusRoles";
import { isImmuneToStatus } from "./statuses";
import { applyStatusEffectToActor, drainRemaining, isActorAlive, resolveSkillEffect } from "./resolver";

/** A hero's own cast once everything it set off is over, a new summon's first turn aside. */
export interface FinishedAction extends ActionOutcome {
  skill: SkillDefinition;
  targets: readonly Actor[];
  mpPaid: number;
  /** What the hero's MP rose by since the payment. */
  mpReturned: number;
  /** What the action was cast with. */
  power: CastPower;
  /** What the hero held when the action began: what it throws off on the way waits for the next one. */
  held?: AbilityFightState["heldStatuses"];
}

/** What the hero's ability adds to a finished action. */
export function followUpAction(hero: Character, action: FinishedAction, combat: CombatState, ctx: EngineContext): void {
  if (!hero.isAlive || isInert(hero)) return;
  exposeWatched(hero, action, combat);
  if (action.skill.slot !== 0) {
    const budget = Math.floor((action.mpPaid * BALANCE.artifacts.mpRefundCapPercent) / 100) - action.mpReturned;
    fillCounter(hero, "mpPaid", combat, action.mpPaid, budget);
    fillCounter(hero, "skillUsed", combat);
  } else if (action.struck.length > 0) {
    strikeAgain(hero, action, combat, ctx);
    releaseBlast(hero, action, combat, ctx);
    releaseShell(hero, action.power.outputPercent, combat, ctx);
    drawCounter(hero, combat, ctx);
    pourCounter(hero, combat, ctx);
  }
  markStruck(hero, action, combat, ctx);
  putHeld(hero, action, combat, ctx);
  spread(hero, action, combat, ctx);
}

/** Carries a share of what a single-target action did to others on that side; with none, back to the same target. */
function spread(hero: Character, action: FinishedAction, combat: CombatState, ctx: EngineContext): void {
  const effects = legacyCombatEffects(hero);
  const { received } = action;
  const share = effects.find((effect) => effect.kind === "spread");
  if (!share || !received) return;
  const { target } = received;
  const side: Actor[] = isMonster(target)
    ? livingTargetableMonsterRefs(combat, ctx).map((ref) => getActorByRef(ref, ctx))
    : ctx.party.filter((c) => c.isAlive && !isInert(c) && !(c === hero && action.skill.targetsOtherAlliesOnly));
  const others = side.filter((other) => other !== target);
  if (others.length === 0) {
    if (isActorAlive(target)) carryAmounts(hero, action, target, share.percent, combat, ctx);
    return;
  }
  const harmful = effects.find((effect) => effect.kind === "spreadHarmful");
  for (const other of effects.some((effect) => effect.kind === "spreadToAll") ? others : [mostWounded(others)!]) {
    carryAmounts(hero, action, other, share.percent, combat, ctx);
    for (const effect of received.statuses) {
      const statusEffectId = effect.statusByTargetRole ? isCharacter(other) ? effect.statusByTargetRole[effectiveCombatRole(other)] : undefined : effect.statusEffectId;
      if (!statusEffectId || !isActorAlive(other)) continue;
      const def = getStatusEffect(statusEffectId);
      const durationTurns = isHelpfulStatusEffect(def) ? share.durationTurns : harmful?.durationTurns;
      if (durationTurns === undefined || costsActions(def) || def.detonation || def.stepTrigger || def.standsForOne) continue;
      const longer = longerHeld(def, other.activeStatusEffects, durationTurns);
      // A longer one is left as it is, unless this adds a stack to it.
      if (longer && !(def.stackable && (longer.stacks ?? 1) < artifactStackCap(hero, def))) continue;
      if (completesLostTurn(def, other.activeStatusEffects)) continue;
      // A status that times each stack keeps the longest by itself.
      const turns = longer && !def.trackStackSources ? longer.turnsRemaining : durationTurns;
      noteAffected(combat, other);
      resolveSkillEffect({ ...effect, statusEffectId, statusByTargetRole: undefined, chance: undefined, durationTurns: turns }, hero, other, {
        log: combat.log,
        party: ctx.party,
        isMagic: action.skill.isMagic,
        castByOwnClassSkill: true,
        fromSkillRecovery: true,
        ...abilityStatusContext(action.power, received.potencyPercent),
        // A shield has nothing for its potency to raise but its size.
        potencyPercent: def.shield ? (received.potencyPercent * share.percent) / 100 : received.potencyPercent,
      });
    }
  }
}

/** The damage is a fixed amount: the first hit already met defense, rolled its critical and set off what a hit does. */
function carryAmounts(hero: Character, { skill, received }: FinishedAction, other: Actor, percent: number, combat: CombatState, ctx: EngineContext): void {
  const damage = Math.round((received!.damage * percent) / 100);
  const healing = Math.round((received!.healing * percent) / 100);
  if (damage <= 0 && healing <= 0) return;
  noteAffected(combat, other);
  if (damage > 0) {
    resolveSkillEffect({ kind: "damage" }, hero, other, { log: combat.log, party: ctx.party, skillName: skill.name, fixedArtifactDamage: damage, noDirectExposure: true, noReflect: true, indirect: true });
    if (isMonster(other) && !isActorAlive(other)) creditDrainKill(hero, other, ctx, combat.log, "direct");
  }
  if (healing > 0) resolveSkillEffect({ kind: "heal", amount: healing }, hero, other, { log: combat.log, fromSkillRecovery: true });
}

/** Held statuses go on the first enemy the action hit that still stands, for the turns they came with. */
function putHeld(hero: Character, action: FinishedAction, combat: CombatState, ctx: EngineContext): void {
  const target = action.struck.find(isActorAlive);
  const { held } = action;
  if (!target || !held?.length) return;
  const state = fightStateOf(hero.id, combat);
  state.heldStatuses = state.heldStatuses?.filter((entry) => !held.includes(entry));
  if (!state.heldStatuses?.length) delete state.heldStatuses;
  const lines: LogEntry[] = [];
  const landed = held.filter(({ statusEffectId, durationTurns }) => {
    let immune = false;
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId, durationTurns }, hero, target, {
      log: lines,
      party: ctx.party,
      rollDamage: () => ctx.rng.next(),
      effectSource: { kind: "skill", actorId: hero.id, skillId: action.skill.id, mpPaid: 0 },
      onArtifactObservation: (seen) => { immune ||= seen.kind === "status" && seen.outcome === "immune"; },
    });
    return !immune;
  });
  if (landed.length > 0) {
    const statuses = landed.map((entry) => statusDisplayName(getStatusEffect(entry.statusEffectId))).join(", ");
    combat.log.push({ text: t("combat.statusesTurned", { actor: hero.name, statuses, target: target.name }), kind: "debuff" });
  }
  combat.log.push(...lines);
}

/** On each enemy the action hit: tears what it still carries, then puts a new one on. */
function markStruck(hero: Character, action: FinishedAction, combat: CombatState, ctx: EngineContext): void {
  const effects = legacyCombatEffects(hero);
  for (const target of action.struck) {
    for (const effect of effects) {
      if (effect.kind !== "tearStatus") continue;
      const active = target.activeStatusEffects.find((s) => s.statusEffectId === effect.statusEffectId);
      if (active && isActorAlive(target)) tear(hero, target, active, combat, ctx);
    }
    for (const effect of effects) {
      if (effect.kind !== "statusOnStrike" || !isActorAlive(target)) continue;
      // The strength of the ticks, what an ally lent the action included.
      const bonus = (effect.percent * (100 + action.power.outputPercent)) / 100 - 100;
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: effect.statusEffectId, durationTurns: effect.durationTurns }, hero, target, { log: combat.log, abilityOutputPercent: bonus });
    }
    for (const effect of effects) if (effect.kind === "afflict" && isActorAlive(target)) afflict(hero, target, effect, action, combat);
  }
}

/** The first listed status the enemy neither carries nor is immune to goes on, with no chance roll. */
function afflict(hero: Character, target: Monster, effect: Extract<AbilityEffect, { kind: "afflict" }>, action: FinishedAction, combat: CombatState): void {
  const statusEffectId = effect.statusEffectIds.find((id) => !isImmuneToStatus(target, getStatusEffect(id))
    && !target.activeStatusEffects.some((s) => statusSatisfiesRequirement(s.statusEffectId, id)));
  if (!statusEffectId) return;
  // A stat cut reads the potency, a tick the output bonus.
  const strength = (effect.percent * (100 + action.power.outputPercent)) / 100;
  resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId, durationTurns: effect.durationTurns }, hero, target, { log: combat.log, potencyPercent: strength, abilityOutputPercent: strength - 100 });
}

function tear(hero: Character, target: Monster, active: ActiveStatusEffect, combat: CombatState, ctx: EngineContext): void {
  const status = statusDisplayName(getStatusEffect(active.statusEffectId));
  drainRemaining(target, active, { log: combat.log, floorDepth: ctx.floorDepth, party: ctx.party }, (amount, ticks) => {
    const shown = ticks[0]!.effect;
    return {
      text: t("combat.statusTears", { status, target: target.name, amount }),
      // One number for the whole drain, not the first tick's.
      ...(shown ? { effect: { ...shown, damage: ticks.reduce((total, tick) => total + (tick.effect?.damage ?? 0), 0) } } : {}),
    };
  });
  if (!isActorAlive(target)) creditDrainKill(hero, target, ctx, combat.log);
}

/** Each added strike is a cast of the basic attack's damage, at whoever it was aimed at or, once they fall, a random enemy. */
function strikeAgain(hero: Character, action: FinishedAction, combat: CombatState, ctx: EngineContext): void {
  const { count, percent } = addedStrikes(hero, combat);
  if (count === 0) return;
  const effects = legacyCombatEffects(hero);
  const observation = { ignoreFearDamagePenalty: ctx.ignoreArtifactFearPenalty?.(hero) };
  for (const effect of effects) if (effect.kind === "counterStrikes") emptyCounter(hero, effect.counter, combat);
  const skill: SkillDefinition = {
    ...action.skill,
    effects: [
      ...(action.skill.effects ?? [])
        .filter((effect) => effect.kind === "damage" && !hasOwnPopulation(effect, action.skill))
        .map((effect) => scaleDamageAndHeal({ ...effect, offenseMultiplierPercent: effect.offenseMultiplierPercent ?? 100 }, percent / 100)),
      ...effects.flatMap((effect): SkillEffect[] => effect.kind === "strikeStatus"
        ? [{ kind: "applyStatusEffect", statusEffectId: effect.statusEffectId, durationTurns: effect.durationTurns }]
        : []),
    ],
  };
  for (let strike = 0; strike < count && hero.isAlive && !isInert(hero); strike++) {
    const open = livingTargetableMonsterRefs(combat, ctx).map((ref) => getActorByRef(ref, ctx));
    if (open.length === 0) return;
    const aimed = action.targets.filter((target) => open.includes(target));
    applySkillEffects(skill, hero, aimed.length > 0 ? aimed : [ctx.rng.pick(open)], combat, ctx, combat.log, { addedStrike: true, observation, power: action.power, face: action.face, die: action.die });
  }
}

/** Renewed by each attack on the watched enemy, so it fades once the hero turns away. */
function exposeWatched(hero: Character, action: FinishedAction, combat: CombatState): void {
  const watched = combat.abilityFight?.[hero.id]?.watched;
  const target = action.reached.find((monster) => monster.id === watched?.targetId);
  if (!watched || !target || target.hp <= 0) return;
  for (const effect of legacyCombatEffects(hero)) {
    if (effect.kind !== "watchedExposure") continue;
    applyStatusEffectToActor(target, effect.statusEffectId, effect.durationTurns, { log: combat.log });
    const applied = target.activeStatusEffects.find((status) => status.statusEffectId === effect.statusEffectId);
    if (!applied) continue;
    applied.artifactDirectExposurePercent = Math.min(effect.limit, effect.percent * watched.streak);
    applied.exposesToAll = true;
    noteAffected(combat, target);
  }
}

function drawCounter(hero: Character, combat: CombatState, ctx: EngineContext): void {
  const effects = legacyCombatEffects(hero);
  for (const effect of effects) {
    if (effect.kind !== "counterMp") continue;
    const held = counterValue(hero, effect.counter, combat);
    const drawn = Math.min(held, hero.maxMp - hero.mp);
    if (drawn <= 0) continue;
    const full = held >= counterLimit(hero, effect.counter);
    takeFromCounter(hero, effect.counter, drawn, combat);
    hero.mp += drawn;
    combat.log.push({ text: t("combat.counterDraw", { actor: hero.name, amount: drawn, counter: t(`ability.counter.${effect.counter}`) }), kind: "heal", ...outcome(hero, "mana", hero.id) });
    for (const bonus of effects) {
      if (full && bonus.kind === "fullCounterOutput" && bonus.counter === effect.counter) {
        const state = fightStateOf(hero.id, combat);
        state.readySkillOutput = Math.max(state.readySkillOutput ?? 0, bonus.percent);
      } else if (bonus.kind === "counterMpShare") shareMp(hero, Math.round((drawn * bonus.percent) / 100), combat, ctx);
    }
  }
}

/** Healed by hand: nothing that answers a heal or a hero's help is set off. */
function pourCounter(hero: Character, combat: CombatState, ctx: EngineContext): void {
  const heal = pendingHeal(hero, ctx.party, combat);
  if (!heal) return;
  const { ally, amount, counter, drawn } = heal;
  takeFromCounter(hero, counter, drawn, combat);
  ally.hp += amount;
  noteAffected(combat, ally);
  combat.log.push({ text: t("combat.counterHeal", { actor: hero.name, counter: t(`ability.counter.${counter}`), target: ally.name, amount }), kind: "heal", ...outcome(ally, "heal", hero.id) });
}

/** To the other hero with the smallest share of their MP, the first in party order on a tie. */
function shareMp(hero: Character, mp: number, combat: CombatState, ctx: EngineContext): void {
  const [ally] = ctx.party.filter((c) => c !== hero && c.isAlive && !isInert(c)).sort((a, b) => a.mp / a.maxMp - b.mp / b.maxMp);
  const amount = ally ? Math.min(mp, ally.maxMp - ally.mp) : 0;
  if (!ally || amount <= 0) return;
  ally.mp += amount;
  combat.log.push({ text: t("resolver.restoreMp", { target: ally.name, amount }), kind: "heal", ...outcome(ally, "mana", hero.id) });
}
