import { diceCommandBlocked, payDiceCommand, rollFace, throwsDice } from "./dice";
import { isHelpfulStatusEffect } from "./statusRoles";
import { isCharacter, isMonster } from "./actors";
import type { ArtifactRoundHooks } from "./combat";
import type { ArtifactResolution } from "./combatHits";
import type { ArtifactHealRecipient, CleansedArtifactStatus, Character, CombatantRef, CombatState, Id, LogEntry, LogEntryKind, Monster, QueuedAction, SkillDefinition, SkillEffect, Summon } from "../types";
import { getClass, activeFormId, basicAttackUpgrade, getEffectiveSkill, getSkill, skillInForm, upgradedSkill } from "../data/classes";
import { getItem } from "../data/items";
import { getStatusEffect, isInert, statusDisplayName } from "../data/statusEffects";
import { getSummonArchetype, getSummonSkill } from "../data/summons";
import { legacyCombatEffects, totalCooldownReduction } from "./artifacts";
import { characterBaseStats } from "./party";
import { Rng } from "./rng";
import { t } from "../data/strings";
import { gainPartyResourceOnCast, partyResourcePowerPercent } from "./partyResource";
import { noteBasicAttack, noteDotEffect, noteLostTurn, noteMiss, noteSummonActor, runInSession } from "./logSession";
import {
  expireStatusEffect,
  isActorAlive,
  resolveSkillEffect,
  rollHits,
  missText,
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
import { addDice, withAccuracyBonus } from "./combatHits";
import { hasOwnPopulation, applySkillEffects } from "./combatCast";
import { finishDrillTurn } from "./abilityDrill";
import { layThreads } from "./abilityWeb";
import { carryOutOrder, giveOrder, waitingOrder } from "./abilityOrders";
import { castPower, freeCastOf, noteFreeCast, settleAction, settleHelp, noteDamageDealt, notePackHit, packDamagePercent, leaveAfterimage, type ActionOutcome, type CastPower } from "./abilityFight";
import { fillCounter, noteHeroStruck } from "./abilityCounters";
import { followUpAction } from "./abilityFollowUp";
import { countAction, isRepeatable, repeatAction, repeatDue, repeatOf } from "./abilityStrikes";
import { placeFieldStatus } from "./combatDevices";
import { actionDefinition, channelStatus, orderableSummons } from "./combatQueue";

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
function runChannelPulse(actor: Character, combat: CombatState, ctx: EngineContext, hooks?: ArtifactRoundHooks): void {
  const active = channelStatus(actor)!;
  const skill = getEffectiveSkill(getSkill(getStatusEffect(active.statusEffectId).channelSkillId!), actor.level);
  const pulse: SkillDefinition = { ...skill, effects: (skill.effects ?? []).filter((e) => e.kind === "heal" || e.kind === "damage" || e.repeatsOnChannelPulse) };
  const targets = (autoResolveTargets(skill.target, { kind: "character", id: actor.id }, combat, ctx) ?? []).map((r) => getActorByRef(r, ctx));
  combat.log.push({ text: t("combat.channelPulse", { actor: actor.name, skill: skill.name }), kind: "info" });
  const token = hooks?.beginAction();
  let killedEnemy = false;
  const observation: ArtifactResolution | undefined = token && {
    artifactEventToken: token,
    ignoreFearDamagePenalty: ctx.ignoreArtifactFearPenalty?.(actor),
    effectSource: { kind: "skill", actorId: actor.id, skillId: skill.id, mpPaid: 0 },
    onArtifactObservation(result) {
      if (result.kind !== "damage" || !result.hostile || result.outcome !== "killed") return;
      killedEnemy = true;
      ctx.recordArtifactDeathSource?.(result.targetId, "direct");
    },
  };
  // A pulse is no action: it has the output of the cast and nothing that waits on one.
  const power = { outputPercent: active.castOutputPercent ?? 0, directDamagePercent: 0, statusTurns: 0 };
  applySkillEffects(pulse, actor, targets, combat, ctx, combat.log, {
    observation, takeDirectDamageBonus: hooks?.takeDirectDamageBonus, power,
    onResolved: ({ struck }) => {
      if (struck.length > 0) noteDamageDealt(actor);
      notePackHit(actor, struck, ctx.party, combat);
    },
  });
  if (token && killedEnemy) hooks?.onSkillKilled(actor.id, skill.id, false, token, combat.log, true);
  gainPartyResourceOnCast(actor, skill, combat, ctx);
}

/** A cast that is the hero's own action: it takes the ability's power, then spends and records what the action used. */
export function castOwnAction(
  skill: SkillDefinition, hero: Character, targets: Actor[], combat: CombatState, ctx: EngineContext, log: LogEntry[],
  { onSettled, ...options }: Parameters<typeof applySkillEffects>[6] & { onSettled?: (outcome: ActionOutcome, power: CastPower) => void } = {}
): Summon | undefined {
  const commanded = options.commandedOwnerId !== undefined;
  const ownSkill = !commanded && skill.slot !== 0;
  const power = castPower(hero, skill, combat, ownSkill, ctx.party);
  const order = waitingOrder(hero, ctx.party, combat);
  if (order) {
    power.outputPercent += order.percent;
    power.sureHit = true;
  }
  return applySkillEffects(skill, hero, targets, combat, ctx, log, {
    ...options,
    power,
    ownAction: commanded ? undefined : true,
    onResolved: (outcome) => {
      settleAction(hero, skill, commanded ? { landedDamageHit: false, helped: [], aimedAtEnemy: false, reached: [], struck: [] } : outcome, combat, ownSkill, ctx.party);
      const hitter = commanded ? options.minion : hero;
      if (hitter) notePackHit(hitter, outcome.struck, ctx.party, combat);
      if (ownSkill) settleHelp(hero, outcome.helped, combat);
      onSettled?.(outcome, power);
    },
  });
}

/** Refunds a pre-committed item; an upgraded skill's held tokens are released by `releaseReservedTokens`. */
export function refundQueuedAction(queued: QueuedAction, ctx: EngineContext): void {
  if (queued.source.kind !== "item") return;
  ctx.inventory[queued.source.itemId] = (ctx.inventory[queued.source.itemId] ?? 0) + 1;
}

/** A cancelled order is no longer one the caster gave this round. */
function cancelOrder(order: QueuedAction, combat: CombatState): void {
  combat.queuedActions = combat.queuedActions.filter((qa) => qa !== order);
}

export function runCharacterTurn(ref: CombatantRef, combat: CombatState, ctx: EngineContext, artifactHooks?: ArtifactRoundHooks): void {
  const actor = getActorByRef(ref, ctx) as Character;
  delete combat.abilityFight?.[actor.id]?.guarding;
  const queued = combat.queuedActions.find((qa) => refEquals(qa.actor, ref));
  if (!queued) {
    if (!channelStatus(actor)) return;
    if (hasStunningStatus(actor)) {
      combat.log.push({ text: t("combat.stunnedSkipTurn", { actor: actor.name }), kind: "info" });
      noteLostTurn(combat, actor);
      return;
    }
    runChannelPulse(actor, combat, ctx, artifactHooks);
    return;
  }

  if (hasStunningStatus(actor)) {
    refundQueuedAction(queued, ctx);
    combat.log.push({ text: t("combat.stunnedSkipTurn", { actor: actor.name }), kind: "info" });
    noteLostTurn(combat, actor);
    return;
  }

  if (rollLosesControl(actor.survival.fear, () => ctx.rng.next())
    && !artifactHooks?.onFearLossRolled(actor.id, combat.log)) {
    refundQueuedAction(queued, ctx);
    combat.log.push({ text: t("combat.fearLoseControl", { actor: actor.name }), kind: "info" });
    noteLostTurn(combat, actor);
    artifactHooks?.onFearActionLost(actor.id, combat.log);
    return;
  }

  if (queued.source.kind === "skill" && rollSelfHarmOnAct(actor, combat, ctx)) return;

  applyOnActStatuses(actor, combat, ctx);
  if (!isActorAlive(actor)) return;

  const command = queued.source.kind === "skill" ? queued.source.command : undefined;
  const commanded = command ? orderableSummons(actor, combat, ctx).find((s) => s.id === command.summonId) : undefined;
  if (command && !commanded) {
    cancelOrder(queued, combat);
    combat.log.push({ text: t("combat.commandLost", { actor: actor.name }), kind: "info" });
    return;
  }
  // A minion stunned by the time the order comes cancels it, with nothing paid.
  if (commanded && hasStunningStatus(commanded)) {
    cancelOrder(queued, combat);
    combat.log.push({ text: t("combat.commandStunned", { actor: actor.name, summon: commanded.name }), kind: "info" });
    return;
  }
  const baseSkill = actionDefinition(queued.source, actor, ctx);
  if (queued.source.kind === "skill" && !skillInForm(baseSkill, activeFormId(actor))) {
    refundQueuedAction(queued, ctx);
    combat.log.push({ text: t("combat.wastedWrongShape", { actor: actor.name, skill: baseSkill.name }), kind: "info" });
    return;
  }
  const reserved = queued.upgraded && !command && (baseSkill.slot !== 0 || basicAttackUpgrade(actor)) ? queued.reservedTokens : undefined;
  const tokens = reserved ? getClass(actor.classId).passiveSkill.rankTokens : undefined;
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
  const source = queued.source;
  const isSkill = source.kind === "skill";
  const repeat = isSkill && repeatDue(actor, combat) ? repeatOf(actor) : undefined;
  const repeatable = !commanded && isRepeatable(skill);
  const payment = isSkill ? ctx.artifactPayment?.(actor, skill, false, targets.some(isMonster)) : undefined;
  const free = isSkill ? freeCastOf(actor, skill, ctx.party, combat) : null;
  const mpPaid = isSkill && !free ? payment?.mp ?? skill.mpCost : 0;
  if (actor.mp < mpPaid || (payment?.hp && actor.hp <= payment.hp)) {
    combat.log.push({ text: t("combat.wastedAction", { actor: actor.name, skill: skill.name }), kind: "info" });
    return;
  }
  if (queued.diceCommand && diceCommandBlocked(actor, skill, queued.diceCommand)) {
    combat.log.push({ text: t("combat.wastedAction", { actor: actor.name, skill: skill.name }), kind: "info" });
    return;
  }
  let startCooldown: (() => void) | undefined;
  const eventToken = artifactHooks?.beginAction();
  const token = isSkill ? eventToken : undefined;
  const startingHp = actor.hp;
  const recovery = eventToken && !commanded && artifactHooks?.prepareRecovery(actor, !isSkill, eventToken) || undefined;
  const mpAfterPayment = actor.mp - mpPaid;
  if (isSkill) {
    countAction(actor, combat);
    leaveAfterimage(actor, combat);
    if (tokens) {
      const cost = reserved!;
      delete queued.reservedTokens;
      combat.log.push({ text: t(cost === 1 ? "combat.rankTokenSpent" : "combat.rankTokensSpent", { amount: cost, actor: actor.name, token: statusDisplayName(getStatusEffect(tokens.statusEffectId)) }), kind: "info" });
    }
    if (free) noteFreeCast(actor, skill, ctx.party, combat);
    actor.mp -= mpPaid;
    if (queued.diceCommand) payDiceCommand(actor, queued.diceCommand, combat.log);
    if (token) payment?.commit(token, () => ctx.rng.next());
    if (payment?.hp) {
      actor.hp -= payment.hp;
      combat.log.push({ text: t("combat.hpCostPaid", { actor: actor.name, amount: payment.hp }), kind: "debuff" });
    }
    if (skill.hpCost) payHpCost(actor, skill.hpCost, combat.log);
    if (skill.usesPerCombat !== undefined) {
      const used = actor.usesRemainingThisCombat[source.skillId] ?? skill.usesPerCombat;
      actor.usesRemainingThisCombat[source.skillId] = used - 1;
    }
    const keepsReady = repeat && repeatable && legacyCombatEffects(actor).some((effect) => effect.kind === "repeatKeepsReady");
    if (skill.cooldownTurns !== undefined) {
      const turns = Math.max(0, skill.cooldownTurns - totalCooldownReduction(actor));
      startCooldown = () => {
        actor.cooldownsRemaining[source.skillId] = turns;
        if (skill.sharedCooldownWith) actor.cooldownsRemaining[skill.sharedCooldownWith] = turns;
      };
      if (!keepsReady) {
        startCooldown();
        startCooldown = undefined;
      }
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

  let enemyHpLost = 0;
  const hpDamaged = new Set<Id>();
  const landedEnemyTargets = new Map<Id, Monster>();
  const targetedEnemies = new Set(targets.filter(isMonster));
  const magicDamagedEnemies = new Set<Id>();
  const killedEnemyIds = new Set<Id>();
  let physicalDamage = false;
  let killedEnemy = false;
  let killedSlowerEnemy = false;
  const debuffTargets = new Map<Id, Monster>();
  const inflictedStatuses = new Set<Id>();
  const fearRelieved = new Set<Id>();
  const buffedAllies = new Set<Id>();
  const healing = new Map<Id, ArtifactHealRecipient>();
  const normalHp = token && skill.effects?.some((effect) => effect.kind === "heal")
    ? new Map(ctx.party.filter(isActorAlive).map((member) => [member.id, member.hp])) : undefined;
  const throwing = (actor.dice ?? 0) > 0 && throwsDice(skill);
  const removed: CleansedArtifactStatus[] = [];
  // A throw that alternates its dice is magic with two or more; with one, the face decides, so it turns before artifacts read the cast.
  const alternating = !!skill.effects?.some((effect) => effect.kind === "throwDice" && effect.alternatesWithMagic);
  const face = alternating && actor.dice === 1 ? rollFace(actor, skill, queued.diceCommand, ctx.rng) : undefined;
  const observation: ArtifactResolution | undefined = token && !commanded ? {
    artifactEventToken: token,
    ignoreFearDamagePenalty: ctx.ignoreArtifactFearPenalty?.(actor),
    artifactDirectDamageBonusPercent: payment?.bonus,
    effectSource: { kind: "skill", actorId: actor.id, skillId: skill.id, mpPaid },
    artifactOffense: artifactHooks?.prepareOffense(actor, ctx.hostileDamageByOwner?.get(actor.id) ?? new Set(), token, {
      basic: skill.slot === 0, startingHp, mpPaid, skillId: skill.id, draw: () => ctx.rng.next(),
      magic: skill.isMagic === true || (alternating && ((actor.dice ?? 0) > 1 || face === "magicPower")),
      damaging: throwing || (targets.some(isMonster) && !!skill.effects?.some((effect) => effect.kind === "damage" && effect.appliesToRelation !== "ally")),
      healing: normalHp !== undefined,
    }),
    artifactNoncriticalHealHp: normalHp && ((id) => normalHp.get(id)),
    onArtifactObservation: (effect) => {
      if ((effect.kind === "damage" && effect.outcome !== "immune") || (effect.kind === "status" && (effect.outcome === "applied" || effect.outcome === "extended"))) {
        const enemy = ctx.monsters.find((monster) => monster.id === effect.targetId);
        if (enemy) landedEnemyTargets.set(enemy.id, enemy);
      }
      if (effect.kind === "damage" && effect.hostile && effect.hpLost > 0) {
        enemyHpLost += effect.hpLost;
        hpDamaged.add(effect.targetId);
        if (effect.magic) magicDamagedEnemies.add(effect.targetId);
        else physicalDamage = true;
        if (effect.outcome === "killed") {
          if (ctx.monsters.some((monster) => monster.id === effect.targetId)) ctx.recordArtifactDeathSource?.(effect.targetId, "direct");
          killedEnemy = true;
          if (ctx.monsters.some((monster) => monster.id === effect.targetId)) killedEnemyIds.add(effect.targetId);
          if (actor.speed > effect.targetSpeed) killedSlowerEnemy = true;
        }
      }
      if (effect.kind === "status" && (effect.outcome === "applied" || effect.outcome === "extended")) {
        const helpful = isHelpfulStatusEffect(getStatusEffect(effect.statusEffectId));
        if (!helpful) {
          const enemy = ctx.monsters.find((monster) => monster.id === effect.targetId);
          if (enemy) {
            inflictedStatuses.add(effect.statusEffectId);
            debuffTargets.set(enemy.id, enemy);
          }
        }
        if (helpful && effect.targetId !== actor.id && ctx.party.some((member) => member.id === effect.targetId)) buffedAllies.add(effect.targetId);
      }
      if (effect.kind === "fear" && effect.delta < 0) fearRelieved.add(effect.targetId);
      if (effect.kind === "heal" && normalHp?.has(effect.targetId)) {
        const recipient = healing.get(effect.targetId) ?? { targetId: effect.targetId, effectiveHp: 0, effectiveNoncriticalHp: 0 };
        if (recipient.effectiveHp === 0 && effect.effectiveHp > 0) recipient.preHealHpShare = effect.preHealHpShare;
        recipient.effectiveHp += effect.effectiveHp;
        recipient.effectiveNoncriticalHp += effect.effectiveNoncriticalHp;
        healing.set(effect.targetId, recipient);
        normalHp.set(effect.targetId, normalHp.get(effect.targetId)! + effect.effectiveNoncriticalHp);
      }
      if (effect.kind === "statusRemoved" && effect.harmful) removed.push({
        targetId: effect.targetId, statusEffectId: effect.statusEffectId, remainingTurns: effect.remainingTurns,
        originalDuration: effect.originalDuration,
      });
    },
  } : undefined;
  let cast: { outcome: ActionOutcome; power: CastPower } | undefined;
  const options = {
    observation, recovery, commandedOwnerId: commanded?.ownerId, minion: commanded, takeDirectDamageBonus: commanded ? undefined : artifactHooks?.takeDirectDamageBonus,
    targetedEnemies, upgrade, formId: queued.formId, summonCastId, diceCommand: queued.diceCommand, face,
  };
  const held = combat.abilityFight?.[actor.id]?.heldStatuses;
  // Read before the cast's own gain, for a second cast to match the first.
  const resourcePercent = partyResourcePowerPercent(actor, skill, combat, ctx);
  const spawnedSummon = isSkill
    ? castOwnAction(skill, actor, targets, combat, ctx, combat.log, { ...options, onSettled: (outcome, power) => { cast = { outcome, power }; } })
    : applySkillEffects(skill, actor, targets, combat, ctx, combat.log, options);
  recovery?.finish(combat.log);
  observation?.artifactOffense?.finish(combat.log);
  if (token && healing.size) {
    for (const target of targets) {
      if (normalHp?.has(target.id) && !healing.has(target.id)
        && skill.effects?.some((effect) => effect.kind === "heal" && effect.appliesToRelation !== "enemy" && !hasOwnPopulation(effect, skill))) {
        healing.set(target.id, { targetId: target.id, effectiveHp: 0, effectiveNoncriticalHp: 0 });
      }
    }
    artifactHooks?.onSkillHealed(actor.id, !skill.isUltimate, [...healing.values()], token, combat.log);
  }
  if (token && !skill.isUltimate && fearRelieved.size) {
    const attackers = ctx.party.flatMap((member) => {
      const next = combat.queuedActions.find(({ actor: selected, source: queuedSource }) =>
        selected.id === member.id && queuedSource.kind === "skill" && !queuedSource.command);
      if (!next || !member.isAlive || !next.targets.some((target) => target.kind === "monster")) return [];
      const damage = actionDefinition(next.source, member, ctx);
      if (damage.isUltimate || !damage.effects?.some((effect) => effect.kind === "damage" && effect.appliesToRelation !== "ally")) return [];
      return [{ id: member.id, acted: ctx.charactersThatActed?.has(member.id) ?? false, offense: damage.isMagic ? member.magicPower : member.attack }];
    });
    artifactHooks?.onSkillRelievedFear({ kind: "skillRelievedFear", ownerId: actor.id, recipients: [...fearRelieved], attackers, token }, combat.log);
  }
  if (token && debuffTargets.size) artifactHooks?.onPaidDebuffResolved({
    kind: "paidDebuffResolved", ownerId: actor.id, skillId: skill.id, mpPaid, ordinary: !skill.isUltimate,
    targets: [...debuffTargets.values()], token,
  }, combat.log);
  if (token && killedEnemy) artifactHooks?.onSkillKilled(actor.id, skill.id, skill.slot === 0, token, combat.log);
  if (token && !commanded && (enemyHpLost > 0 || skill.isUltimate)) artifactHooks?.onDirectActionResolved(actor.id, {
    ultimate: skill.isUltimate, magicDamagedEnemies: [...magicDamagedEnemies],
    mpPaid, magic: magicDamagedEnemies.size > 0, physicalDamage, basic: skill.slot === 0, killed: killedEnemy,
    hpLost: enemyHpLost, affected: [...hpDamaged], enemiesAlreadyActing: ctx.monstersThatBeganTurn,
    previousDamageBy: ctx.directDamageHistory, killedSlowerEnemy,
    enemies: livingTargetableMonsterRefs(combat, ctx).map((ref) => getActorByRef(ref, ctx) as Monster),
    targets: [...landedEnemyTargets.values()], killedEnemyIds: [...killedEnemyIds], skillTargetType: skill.target, ownClassSkill: true, draw: () => ctx.rng.next(),
  }, token, combat.log);
  if (ctx.directDamageHistory) {
    for (const id of hpDamaged) {
      const previous = ctx.directDamageHistory.get(id) ?? [];
      ctx.directDamageHistory.set(id, [actor.id, ...previous.filter((attacker) => attacker !== actor.id)]);
    }
  }
  if (token && enemyHpLost > 0 && skill.slot === 0) artifactHooks?.onBasicAttackHit(actor.id, token, combat.log);
  if (token && removed.length) artifactHooks?.onStatusesCleansed(actor.id, !skill.isUltimate, removed, token, combat.log);
  if (mpPaid > 0) artifactHooks?.onPaidSkillExecuted({
    kind: "paidSkillExecuted", ownerId: actor.id, mpPaid, killedEnemy, skillId: skill.id, ordinary: !skill.isUltimate, buffedAllies: [...buffedAllies], inflictedStatuses: [...inflictedStatuses],
  }, combat.log);
  if (token && skill.slot !== 0 && !commanded && getClass(actor.classId).skills.some(({ id }) => id === skill.id)) artifactHooks?.onOwnSkillExecuted?.({
    kind: "ownSkillExecuted", ownerId: actor.id, skillId: skill.id, mpPaid, targets: [...landedEnemyTargets.values()],
    targetedEnemies: [...targetedEnemies],
    allyRecipient: targets.length === 1 && isCharacter(targets[0]!) ? targets[0] as Character : undefined,
    allyTargetIds: targets.filter(isCharacter).map((target) => target.id), buffedAllyIds: [...buffedAllies],
    skillTargetType: skill.target, ordinary: !skill.isUltimate, draw: () => ctx.rng.next(),
  }, token, combat.log);
  if (queued.source.kind === "skill") gainPartyResourceOnCast(actor, skill, combat, ctx);
  if (queued.source.kind === "skill" && skill.grantsDice && actor.isAlive) addDice(actor, skill.grantsDice, combat.log);
  if (cast && !commanded) followUpAction(actor, { ...cast.outcome, held, skill, targets, mpPaid, mpReturned: Math.max(0, actor.mp - mpAfterPayment), power: cast.power }, combat, ctx);
  if (cast && !commanded) layThreads(actor, cast.outcome.struck, combat, ctx);
  if (cast) {
    carryOutOrder(actor, ctx.party, combat);
    giveOrder(actor, ctx.party, combat);
    finishDrillTurn(actor, ctx.party, combat);
  }
  // After the release, which strikes with what was held before this action.
  if (cast) for (const member of ctx.party) fillCounter(member, "partyAction", combat);
  if (cast) fillCounter(actor, "action", combat);
  if (mpPaid > 0) for (const member of ctx.party) fillCounter(member, "partyMpPaid", combat, mpPaid);
  if (cast && !commanded && cast.outcome.struck.length > 0) noteHeroStruck(actor, ctx.party, combat);
  let repeated = false;
  if (repeat && cast) {
    const again = repeatable ? skill : actionDefinition({ kind: "skill", skillId: getClass(actor.classId).skills.find((own) => own.slot === 0)!.id }, actor, ctx);
    repeated = repeatAction(actor, {
      skill: again,
      targets: repeatable ? targets : [],
      percent: repeat.percent,
      power: cast.power,
      resourcePercent,
      line: t("combat.repeat", { actor: actor.name, skill: again.name }),
      ...(repeatable ? { face: cast.outcome.face, die: cast.outcome.die, upgrade } : {}),
    }, combat, ctx);
  }
  if (!repeated) startCooldown?.();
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

export function healAtTurnStart(actor: Character, log: LogEntry[]): void {
  const percent = legacyCombatEffects(actor).reduce((total, effect) => (effect.kind === "turnStartHeal" ? total + effect.percent : total), 0);
  if (percent <= 0 || actor.hp >= actor.maxHp) return;
  const amount = Math.max(1, Math.round((characterBaseStats(actor).maxHp * percent) / 100));
  resolveSkillEffect({ kind: "heal", amount }, actor, actor, { log });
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
  resolveSkillEffect({ kind: "damage", amount: harm.amount + Math.round((actor.maxHp * harm.maxHpPercent) / 100) }, actor, actor, { log: combat.log, floorDepth: ctx.floorDepth, party: ctx.party });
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
  if (summon.echoedRound === combat.roundNumber) return;
  // A minion named in a Command this round gives its turn to the caster: the order spends its action, whoever moves first.
  const order = combat.queuedActions.find((qa) => qa.source.kind === "skill" && qa.source.command?.summonId === summon.id);
  if (order) {
    const owner = getActorByRef(order.actor, ctx);
    if (hasStunningStatus(summon)) {
      // The stun takes the turn the order was owed, so the order goes with it, unpaid.
      cancelOrder(order, combat);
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
  summon.attackedRound = combat.roundNumber;
  if (skillId !== null) {
    const skill = getSummonSkill(skillId);
    const targets = resolveSummonSkillTargets(skill, ref, combat, ctx).map((r) => getActorByRef(r, ctx));
    if (targets.length === 0) return;
    combat.log.push({ text: t("combat.monsterSkillOnTarget", { actor: summon.name, skill: skill.name, target: targets[0]!.name }), kind: "attack" });
    applySkillEffects(skill, summon, targets, combat, ctx, combat.log, { onResolved: ({ struck }) => notePackHit(summon, struck, ctx.party, combat) });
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
    if (!rollHits(summon, target, ctx.party, () => ctx.rng.next())) {
      noteMiss(combat, target);
      combat.log.push({ text: missText(summon, target), kind: "info" });
    } else {
      combat.log.push({ text: t("combat.basicAttack", { actor: summon.name, target: target.name }), kind: "attack" });
      resolveSkillEffect({ kind: "damage", amount: 0 }, summon, target, {
        log: combat.log, floorDepth: ctx.floorDepth, party: ctx.party, nativeSummonMultiplier: ctx.artifactSummonMultiplier?.(summon.ownerId), rollDamage: () => ctx.rng.next(),
        castDamagePercent: (foe) => packDamagePercent(summon, foe, ctx.party, combat),
      });
      notePackHit(summon, [target], ctx.party, combat);
      const onHit = archetype.basicAttackOnHit;
      if (onHit && isActorAlive(target)) {
        const rider = withAccuracyBonus({ kind: "applyStatusEffect", ...onHit }, summon, target, false, ctx);
        if (ctx.rng.chance(rider.chance!)) resolveSkillEffect(rider, summon, target, { log: combat.log, rollDamage: () => ctx.rng.next() });
      }
    }
  }
  summon.actionsTaken += 1;
  expireSummonIfDone(summon, combat, ctx, combat.log);
}
