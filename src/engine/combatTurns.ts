import type { Character, CombatantRef, CombatState, Id, LogEntry, LogEntryKind, Monster, QueuedAction, SkillDefinition, SkillEffect, Summon } from "../types";
import { activeFormId, basicAttackUpgrade, getEffectiveSkill, getSkill, rankTokenCost, skillInForm, upgradedSkill } from "../data/classes";
import { getItem } from "../data/items";
import { getStatusEffect, isInert, statusDisplayName } from "../data/statusEffects";
import { getSummonArchetype, getSummonSkill } from "../data/summons";
import { totalCooldownReduction } from "./artifacts";
import { Rng } from "./rng";
import { t } from "../data/strings";
import { gainPartyResourceOnCast } from "./partyResource";
import { noteBasicAttack, noteDotEffect, noteLostTurn, noteMiss, noteSummonActor, runInSession } from "./logSession";
import {
  expireStatusEffect,
  ignoresFearEffects,
  isActorAlive,
  removeStatusStacks,
  resolveSkillEffect,
  rollHits,
  rollLosesControl,
  type Actor,
} from "./resolver";
import {
  autoResolveTargets,
  getActorByRef,
  hasStunningStatus,
  isCombatOver,
  isUntargetable,
  livingCharacterRefs,
  livingTargetableMonsterRefs,
  refEquals,
  sessionSnapshot,
  type EngineContext,
} from "./combatRefs";
import { expireSummonIfDone, pruneDeadSummons, rolledSummonCast, summonCastUnavailable } from "./combatSummons";
import { addDice } from "./combatHits";
import { applySkillEffects } from "./combatCast";
import { placeFieldStatus } from "./combatDevices";
import { actionDefinition, channelStatus, heldRankTokens, orderableSummons } from "./combatQueue";

/**
 * Ends `character`'s channel at once: the channel status goes, and with it every status the
 * channeled skill put on the party (Vigil's light), so the character can act this round.
 */
export function breakChannel(character: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const active = channelStatus(character);
  if (!active) return;
  const skill = getSkill(getStatusEffect(active.statusEffectId).channelSkillId!);
  const allEffects: SkillEffect[] = skill.ranks ? skill.ranks.flatMap((r) => r.effects ?? []) : (skill.effects ?? []);
  const partyStatusIds = new Set(
    allEffects.flatMap((e) => (e.kind === "applyStatusEffect" && e.statusEffectId && e.statusEffectId !== active.statusEffectId && !getStatusEffect(e.statusEffectId).outlastsChannelBreak ? [e.statusEffectId] : []))
  );
  expireStatusEffect(character, active, { log });
  for (const member of ctx.party) {
    for (const s of [...member.activeStatusEffects]) if (partyStatusIds.has(s.statusEffectId)) expireStatusEffect(member, s, { log });
  }
  endChannelBoundStatuses(combat, ctx, log);
  log.push({ text: t("combat.channelBroken", { actor: character.name, skill: skill.name }), kind: "info" });
}

/** Takes every `endsWithChannel` status off its bearer once whoever applied it is down or no longer channeling — checked at the end of each round and when a channel is broken. */
export function endChannelBoundStatuses(combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  for (const bearer of combat.combatants.map((c) => getActorByRef(c.ref, ctx))) {
    for (const active of [...bearer.activeStatusEffects]) {
      if (!getStatusEffect(active.statusEffectId).endsWithChannel) continue;
      const source = ctx.party.find((c) => c.id === active.sourceId);
      if (source && source.isAlive && channelStatus(source)) continue;
      expireStatusEffect(bearer, active, { log });
    }
  }
}

/** One pulse of a channel: the channeled skill's heal and damage effects (and any `repeatsOnChannelPulse` effect) again, at the caster's current rank, free. */
function runChannelPulse(actor: Character, combat: CombatState, ctx: EngineContext): void {
  const active = channelStatus(actor)!;
  const skill = getEffectiveSkill(getSkill(getStatusEffect(active.statusEffectId).channelSkillId!), actor.level);
  const pulse: SkillDefinition = { ...skill, effects: (skill.effects ?? []).filter((e) => e.kind === "heal" || e.kind === "damage" || e.repeatsOnChannelPulse) };
  const targets = (autoResolveTargets(skill.target, { kind: "character", id: actor.id }, combat, ctx) ?? []).map((r) => getActorByRef(r, ctx));
  combat.log.push({ text: t("combat.channelPulse", { actor: actor.name, skill: skill.name }), kind: "info" });
  applySkillEffects(pulse, actor, targets, combat, ctx, combat.log);
  gainPartyResourceOnCast(actor, skill, combat, ctx);
}

/** Only items are pre-committed; skills commit nothing until they execute. */
export function refundQueuedAction(queued: QueuedAction, ctx: EngineContext): void {
  if (queued.source.kind !== "item") return;
  ctx.inventory[queued.source.itemId] = (ctx.inventory[queued.source.itemId] ?? 0) + 1;
}

export function runCharacterTurn(ref: CombatantRef, combat: CombatState, ctx: EngineContext): void {
  const actor = getActorByRef(ref, ctx) as Character;
  const queued = combat.queuedActions.find((qa) => refEquals(qa.actor, ref));
  if (!queued) {
    if (!channelStatus(actor)) return;
    if (hasStunningStatus(actor)) {
      combat.log.push({ text: t("combat.stunnedSkipTurn", { actor: actor.name }), kind: "info" });
      noteLostTurn(combat, actor);
      return;
    }
    runChannelPulse(actor, combat, ctx);
    return;
  }

  if (hasStunningStatus(actor)) {
    refundQueuedAction(queued, ctx);
    combat.log.push({ text: t("combat.stunnedSkipTurn", { actor: actor.name }), kind: "info" });
    noteLostTurn(combat, actor);
    return;
  }

  if (!ignoresFearEffects(actor) && rollLosesControl(actor.survival.fear, () => ctx.rng.next())) {
    refundQueuedAction(queued, ctx);
    combat.log.push({ text: t("combat.fearLoseControl", { actor: actor.name }), kind: "info" });
    noteLostTurn(combat, actor);
    return;
  }

  if (queued.source.kind === "skill" && rollSelfHarmOnAct(actor, combat, ctx)) return;

  applyOnActStatuses(actor, combat, ctx);
  if (!isActorAlive(actor)) return;

  const command = queued.source.kind === "skill" ? queued.source.command : undefined;
  const commanded = command ? orderableSummons(actor, combat, ctx).find((s) => s.id === command.summonId) : undefined;
  if (command && !commanded) {
    combat.log.push({ text: t("combat.commandLost", { actor: actor.name }), kind: "info" });
    return;
  }
  // A minion stunned by the time the order comes cancels it, with nothing paid.
  if (commanded && hasStunningStatus(commanded)) {
    combat.log.push({ text: t("combat.commandStunned", { actor: actor.name, summon: commanded.name }), kind: "info" });
    return;
  }
  const baseSkill = actionDefinition(queued.source, actor, ctx);
  if (queued.source.kind === "skill" && !skillInForm(baseSkill, activeFormId(actor))) {
    refundQueuedAction(queued, ctx);
    combat.log.push({ text: t("combat.wastedWrongShape", { actor: actor.name, skill: baseSkill.name }), kind: "info" });
    return;
  }
  const tokens = queued.source.kind === "skill" && queued.upgraded && !command && (baseSkill.slot !== 0 || basicAttackUpgrade(actor)) ? heldRankTokens(actor, baseSkill) : undefined;
  const upgrade = tokens && queued.source.kind === "skill" ? upgradedSkill(actor, baseSkill) : undefined;
  const skill = upgrade?.skill ?? baseSkill;
  const summonEffect = skill.effects?.find((e) => e.kind === "summon");
  const summonCastId = summonEffect ? (upgrade && queued.summonCastId && summonEffect.summonCastIds?.includes(queued.summonCastId) ? queued.summonCastId : rolledSummonCast(summonEffect, actor, combat)) : undefined;
  const summonError = summonCastId && summonCastUnavailable(actor, summonCastId, ctx);
  if (summonError) {
    refundQueuedAction(queued, ctx);
    combat.log.push({ text: summonError, kind: "info" });
    return;
  }
  const targets = resolveExecutionTargets(skill, queued, combat, ctx);
  if (targets === "fizzle") {
    refundQueuedAction(queued, ctx);
    combat.log.push({ text: t("combat.wastedAction", { actor: actor.name, skill: skill.name }), kind: "info" });
    return;
  }

  // Committed only now that the skill is confirmed to execute.
  if (queued.source.kind === "skill") {
    if (tokens) {
      const cost = rankTokenCost(actor, baseSkill);
      removeStatusStacks(actor, tokens.statusEffectId, cost, { log: [] });
      combat.log.push({ text: t(cost === 1 ? "combat.rankTokenSpent" : "combat.rankTokensSpent", { amount: cost, actor: actor.name, token: statusDisplayName(getStatusEffect(tokens.statusEffectId)) }), kind: "info" });
    }
    actor.mp -= skill.mpCost;
    if (skill.hpCost) payHpCost(actor, skill.hpCost, combat.log);
    if (skill.usesPerCombat !== undefined) {
      const used = actor.usesRemainingThisCombat[queued.source.skillId] ?? skill.usesPerCombat;
      actor.usesRemainingThisCombat[queued.source.skillId] = used - 1;
    }
    if (skill.cooldownTurns !== undefined) {
      const turns = Math.max(0, skill.cooldownTurns - totalCooldownReduction(actor));
      actor.cooldownsRemaining[queued.source.skillId] = turns;
      if (skill.sharedCooldownWith) actor.cooldownsRemaining[skill.sharedCooldownWith] = turns;
    }
  }

  const soloTarget = targets.length === 1 && targets[0] !== actor ? targets[0] : null;
  const announceKind: LogEntryKind = queued.source.kind === "item" ? "item" : "info";
  combat.log.push({
    text: soloTarget
      ? t("combat.useSkillOnTarget", { actor: actor.name, skill: skill.name, target: soloTarget.name })
      : t("combat.useSkillPlain", { actor: actor.name, skill: skill.name }),
    kind: announceKind,
  });
  if (queued.source.kind === "item" && getItem(queued.source.itemId).effects.length === 0) combat.log.push({ text: t("game.itemNoEffect"), kind: "item" });
  if (commanded) noteSummonActor(combat, commanded.id);
  const spawnedSummon = applySkillEffects(skill, actor, targets, combat, ctx, combat.log, { upgrade, formId: queued.formId, summonCastId });
  if (queued.source.kind === "skill") gainPartyResourceOnCast(actor, skill, combat, ctx);
  if (queued.source.kind === "skill" && skill.grantsDice && actor.isAlive) addDice(actor, skill.grantsDice, combat.log);
  // A summon spawned mid-round isn't in this round's turnQueue, so it acts once right after the cast,
  // in its own session, then takes normal turns from next round.
  if (spawnedSummon && !getSummonArchetype(spawnedSummon.archetypeId).passive && !isCombatOver(combat, ctx)) {
    runInSession(
      combat,
      spawnedSummon.ownerId,
      () => {
        runSummonTurn({ kind: "summon", id: spawnedSummon.id }, combat, ctx);
        pruneDeadSummons(combat, ctx, combat.log);
      },
      { snapshot: sessionSnapshot(combat, ctx), bySummon: true, summonActorId: spawnedSummon.id }
    );
  }
  if (commanded) {
    commanded.actionsTaken += 1;
    expireSummonIfDone(commanded, combat, ctx, combat.log);
  }
}

/** A bearer of `selfHarmOnAct` rolls the highest chance when it uses a skill; on success the action is lost and the bearer takes the hit. */
export function rollSelfHarmOnAct(actor: Actor, combat: CombatState, ctx: EngineContext): boolean {
  const harms = actor.activeStatusEffects.flatMap((s) => getStatusEffect(s.statusEffectId).selfHarmOnAct ?? []);
  if (harms.length === 0) return false;
  const harm = harms.reduce((best, h) => (h.chance > best.chance ? h : best));
  if (!ctx.rng.chance(harm.chance)) return false;
  combat.log.push({ text: t("combat.frenziedSelfHarm", { actor: actor.name }), kind: "info" });
  noteLostTurn(combat, actor);
  noteDotEffect(combat, actor, "damage");
  resolveSkillEffect({ kind: "damage", amount: harm.amount + Math.round((actor.maxHp * harm.maxHpPercent) / 100) }, actor, actor, { log: combat.log, party: ctx.party });
  return true;
}

/** Each status with `onActStatus` on an actor that is about to act rolls to put its status on that actor. */
export function applyOnActStatuses(actor: Actor, combat: CombatState, ctx: EngineContext): void {
  for (const active of [...actor.activeStatusEffects]) {
    const onAct = getStatusEffect(active.statusEffectId).onActStatus;
    if (!onAct || !isActorAlive(actor) || !ctx.rng.chance(onAct.chance)) continue;
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: onAct.statusEffectId, durationTurns: onAct.durationTurns }, actor, actor, { log: combat.log });
  }
}

type ExecutionTargets = Actor[] | "fizzle";

function resolveExecutionTargets(skill: SkillDefinition, queued: QueuedAction, combat: CombatState, ctx: EngineContext): ExecutionTargets {
  if (skill.target === "singleEnemy") {
    const original = queued.targets[0];
    if (original && isActorAlive(getActorByRef(original, ctx)) && !isUntargetable(getActorByRef(original, ctx)) && !isInert(getActorByRef(original, ctx))) return [getActorByRef(original, ctx)];
    const alive = livingTargetableMonsterRefs(combat, ctx);
    if (alive.length === 0) return "fizzle";
    return [getActorByRef(ctx.rng.pick(alive), ctx)];
  }
  if (skill.target === "singleAlly") {
    const original = queued.targets[0];
    if (original && isActorAlive(getActorByRef(original, ctx)) && !isInert(getActorByRef(original, ctx))) return [getActorByRef(original, ctx)];
    return "fizzle";
  }
  if (skill.target === "singleAllyOrEnemy") {
    const original = queued.targets[0];
    if (original && isActorAlive(getActorByRef(original, ctx)) && !isInert(getActorByRef(original, ctx)) && !(original.kind === "monster" && isUntargetable(getActorByRef(original, ctx)))) {
      return [getActorByRef(original, ctx)];
    }
    if (!original) return "fizzle";
    if (original.kind === "monster") {
      const alive = livingTargetableMonsterRefs(combat, ctx);
      if (alive.length === 0) return "fizzle";
      return [getActorByRef(ctx.rng.pick(alive), ctx)];
    }
    return "fizzle";
  }
  // Only a monster can be untargetable to the party; a stealthed ally is still a valid ally target.
  const alive = queued.targets.filter((t) => {
    const actor = getActorByRef(t, ctx);
    return isActorAlive(actor) && !isInert(actor) && !(t.kind === "monster" && isUntargetable(actor));
  });
  if (alive.length === 0) return "fizzle";
  return alive.map((t) => getActorByRef(t, ctx));
}

/** `hpCost`: a share of max HP that shrinks evenly from `atFullHpPercent` at full HP to `atLowHpPercent` at `lowHpBelowPercent`, never below 1 HP left. */
function payHpCost(actor: Character, cost: NonNullable<SkillDefinition["hpCost"]>, log: LogEntry[]): void {
  const hpPercent = (actor.hp / actor.maxHp) * 100;
  const span = 100 - cost.lowHpBelowPercent;
  const progress = span <= 0 ? 1 : Math.min(1, Math.max(0, (100 - hpPercent) / span));
  const percent = cost.atFullHpPercent - (cost.atFullHpPercent - cost.atLowHpPercent) * progress;
  const paid = Math.min(actor.hp - 1, Math.round((actor.maxHp * percent) / 100));
  if (paid <= 0) return;
  actor.hp -= paid;
  log.push({ text: t("combat.hpCostPaid", { actor: actor.name, amount: paid }), kind: "debuff" });
}

function pickSummonAction(archetype: ReturnType<typeof getSummonArchetype>, rng: Rng): Id | null {
  const weights = archetype.actionWeights;
  if (!weights) return null;
  const candidates: [Id | null, number][] = [];
  for (const [key, weight] of Object.entries(weights)) {
    if (!weight || weight <= 0) continue;
    candidates.push([key === "basicAttack" ? null : key, weight]);
  }
  if (candidates.length === 0) return null;
  return rng.weightedPick(candidates, ([, weight]) => weight)[0];
}

function pickLowestHpCharacter(combat: CombatState, ctx: EngineContext): CombatantRef | null {
  const characters = livingCharacterRefs(combat, ctx).filter((ref) => !isInert(getActorByRef(ref, ctx)));
  let best: CombatantRef | null = null;
  let bestRatio = Infinity;
  for (const ref of characters) {
    const a = getActorByRef(ref, ctx);
    const ratio = a.maxHp > 0 ? a.hp / a.maxHp : 0;
    if (ratio < bestRatio) {
      bestRatio = ratio;
      best = ref;
    }
  }
  return best;
}

function isHealSkill(skill: SkillDefinition): boolean {
  return (skill.effects ?? []).some((e) => e.kind === "heal");
}

function resolveSummonSkillTargets(skill: SkillDefinition, ref: CombatantRef, combat: CombatState, ctx: EngineContext): CombatantRef[] {
  const auto = autoResolveTargets(skill.target, ref, combat, ctx);
  if (auto) {
    return isHealSkill(skill) ? auto.filter((r) => r.kind === "character") : auto;
  }
  if (skill.target === "singleEnemy") {
    const enemies = livingTargetableMonsterRefs(combat, ctx);
    return enemies.length > 0 ? [ctx.rng.pick(enemies)] : [];
  }
  if (skill.target === "singleAlly") {
    const ally = pickLowestHpCharacter(combat, ctx);
    return ally ? [ally] : [];
  }
  return [];
}

/** A critical ally gets the stronger single heal; otherwise spend a party heal only across meaningful injuries. */
function summonTriageSkill(summon: Summon, combat: CombatState, ctx: EngineContext): Id | undefined {
  const triage = summon.healTriage;
  if (!triage) return undefined;
  const shares = livingCharacterRefs(combat, ctx).filter((ref) => !isInert(getActorByRef(ref, ctx))).map((ref) => {
    const ally = getActorByRef(ref, ctx);
    return ally.hp * 100 / ally.maxHp;
  });
  const critical = shares.some((share) => share <= triage.criticalHpPercent);
  const group = shares.filter((share) => 100 - share >= triage.groupMissingHpPercent).length >= triage.groupMinAllies;
  return !critical && group ? triage.partySkillId : triage.singleSkillId;
}

export function runSummonTurn(ref: CombatantRef, combat: CombatState, ctx: EngineContext): void {
  const summon = getActorByRef(ref, ctx) as Summon;
  // A minion named in a Command this round gives its turn to the caster: the order spends its action, whoever moves first.
  const order = combat.queuedActions.find((qa) => qa.source.kind === "skill" && qa.source.command?.summonId === summon.id);
  if (order) {
    const owner = getActorByRef(order.actor, ctx);
    if (hasStunningStatus(summon)) {
      // The stun takes the turn the order was owed, so the order goes with it, unpaid.
      combat.queuedActions = combat.queuedActions.filter((qa) => qa !== order);
      combat.log.push({ text: t("combat.commandStunned", { actor: owner.name, summon: summon.name }), kind: "info" });
      noteLostTurn(combat, summon);
      return;
    }
    combat.log.push({ text: t("combat.summonAwaitsCommand", { summon: summon.name, owner: owner.name }), kind: "info" });
    return;
  }
  if (hasStunningStatus(summon)) {
    combat.log.push({ text: t("combat.stunnedSkipTurn", { actor: summon.name }), kind: "info" });
    noteLostTurn(combat, summon);
    return;
  }
  const archetype = getSummonArchetype(summon.archetypeId);
  if (archetype.passive) return;
  applyOnActStatuses(summon, combat, ctx);
  if (!isActorAlive(summon)) return;
  const skillId = summonTriageSkill(summon, combat, ctx) ?? pickSummonAction(archetype, ctx.rng);
  if (skillId !== null) {
    const skill = getSummonSkill(skillId);
    const targets = resolveSummonSkillTargets(skill, ref, combat, ctx).map((r) => getActorByRef(r, ctx));
    if (targets.length === 0) return;
    combat.log.push({ text: t("combat.monsterSkillOnTarget", { actor: summon.name, skill: skill.name, target: targets[0]!.name }), kind: "attack" });
    applySkillEffects(skill, summon, targets, combat, ctx, combat.log);
    if (skill.fieldAfterCast) {
      const field = skill.fieldAfterCast;
      for (let i = 0; i < field.count; i++) placeFieldStatus({ kind: "placeFieldStatus", statusEffectId: field.statusEffectId, durationTurns: field.durationTurns }, summon, combat, ctx, combat.log, 100);
    }
  } else {
    const enemies = livingTargetableMonsterRefs(combat, ctx);
    if (enemies.length === 0) return;
    const locked = archetype.targetLowestHp ? enemies.map((r) => getActorByRef(r, ctx) as Monster) : [];
    const target = locked.find((m) => m.id === summon.lockedTargetId) ?? (locked.length ? locked.sort((a, b) => a.hp - b.hp)[0]! : getActorByRef(ctx.rng.pick(enemies), ctx) as Monster);
    if (archetype.targetLowestHp) summon.lockedTargetId = target.id;
    noteBasicAttack(combat, summon, target);
    if (!rollHits(summon, () => ctx.rng.next())) {
      noteMiss(combat, target);
      combat.log.push({ text: t("combat.missedFear", { source: summon.name, target: target.name }), kind: "info" });
    } else {
      combat.log.push({ text: t("combat.basicAttack", { actor: summon.name, target: target.name }), kind: "attack" });
      resolveSkillEffect({ kind: "damage", amount: 0 }, summon, target, { log: combat.log, party: ctx.party, rollDamage: () => ctx.rng.next() });
      const onHit = archetype.basicAttackOnHit;
      if (onHit && isActorAlive(target) && ctx.rng.chance(onHit.chance)) {
        resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: onHit.statusEffectId, durationTurns: onHit.durationTurns }, summon, target, { log: combat.log });
      }
    }
  }
  summon.actionsTaken += 1;
  expireSummonIfDone(summon, combat, ctx, combat.log);
}
