import { blocksConsumableMp } from "./artifacts";
import type {
  ActionSource,
  ActiveStatusEffect,
  Character,
  CombatantRef,
  CombatState,
  CommandOrder,
  DiceCommand,
  Id,
  PassiveSkillDefinition,
  SkillDefinition,
  Summon,
} from "../types";
import { activeFormId, basicAttackUpgrade, getClass, getEffectiveSkill, getSkill, rankTokenCost, skillInForm, upgradedSkill } from "../data/classes";
import { getItem } from "../data/items";
import { basicAttackOverrideOf } from "../data/forms";
import { getStatusEffect, isInert } from "../data/statusEffects";
import { getSummonArchetype, getSummonSkill } from "../data/summons";
import { t } from "../data/strings";
import { getDamageAttackVisual } from "../data/combatFx";
import { applyStatusEffectToActor, isCharacter, preserveRankTokens, removeStatusStacks, type Actor } from "./resolver";
import { BALANCE } from "../data/balanceConfig";
import { diceCommandBlocked, throwsDice } from "./dice";
import { getActorByRef, hasStunningStatus, livingCharacterRefs, livingPlayerSideRefs, refEquals, type EngineContext } from "./combatRefs";
import { ownedSummons, rolledSummonCast, summonCastUnavailable } from "./combatSummons";

export function actionDefinition(source: ActionSource, actor?: Actor, ctx?: EngineContext): SkillDefinition {
  if (source.kind === "skill") {
    const skill = getSkill(source.skillId);
    if (!actor || !isCharacter(actor)) return skill;
    const effective = getEffectiveSkill(skill, actor.level);
    const summon = source.command && ctx?.summons.find((s) => s.id === source.command!.summonId);
    if (summon) return commandedSkill(effective, summon, source.command!.skillId);
    return effective.slot === 0 ? withBasicAttackOverride(effective, actor) : effective;
  }
  const item = getItem(source.itemId);
  return { id: item.id, name: item.name, description: item.description, mpCost: 0, target: item.target, effects: item.effects, slot: 0, unlockLevel: 0, fromItem: true };
}

/**
 * A Command cast (`commandSummons`) as the caster's own skill: the Command's costs and cooldown, the
 * minion skill's target and effects, its damage and healing at the cast's `powerPercent`, scaled off
 * the caster's MAG in place of the minion's own stats.
 */
export function commandedSkill(command: SkillDefinition, summon: Summon, summonSkillId: Id): SkillDefinition {
  const power = ((command.effects ?? []).find((e) => e.kind === "commandSummons")?.powerPercent ?? 100) / 100;
  const minionSkill = getSummonSkill(summonSkillId);
  const scale = (v: number) => Math.round(v * power);
  return {
    ...command,
    name: t("combat.commandedSkillName", { summon: summon.name, skill: minionSkill.name }),
    target: minionSkill.target,
    isMagic: true,
    effects: (minionSkill.effects ?? []).map((e) =>
      e.kind === "damage" || e.kind === "heal" ? { ...e, amount: scale(e.amount ?? 0), offenseMultiplierPercent: scale(e.offenseMultiplierPercent ?? 100) } : e
    ),
  };
}

/** `owner`'s minions an order can name: out in this fight, taking turns, with a signature skill to cast. */
export function orderableSummons(owner: Character, combat: CombatState, ctx: EngineContext): Summon[] {
  return ownedSummons(owner.id, ctx).filter((s) => {
    const archetype = getSummonArchetype(s.archetypeId);
    return !archetype.passive && (archetype.signatureSkillIds ?? []).length > 0 && combat.combatants.some((c) => c.ref.kind === "summon" && c.ref.id === s.id);
  });
}

/** The minions `owner` can Command right now: orderable and not stunned. */
export function commandableSummons(owner: Character, combat: CombatState, ctx: EngineContext): Summon[] {
  return orderableSummons(owner, combat, ctx).filter((s) => !hasStunningStatus(s));
}

/** A worn form, or a `basicAttackOverride` status, turns the character's basic attack into its own strike. */
export function withBasicAttackOverride(basic: SkillDefinition, actor: Character): SkillDefinition {
  const override = basicAttackOverrideOf(actor);
  if (!override) return basic;
  return {
    ...basic,
    name: override.name,
    description: override.description ?? basic.description,
    shortDescription: override.shortDescription ?? basic.shortDescription,
    isMagic: override.isMagic ?? basic.isMagic,
    effects: [{ kind: "damage", animation: override.animation !== undefined ? override.animation : getDamageAttackVisual(override.damageType ?? (override.isMagic ? "magic" : "physical")), amount: override.amount, offenseMultiplierPercent: override.offenseMultiplierPercent, damageType: override.damageType }],
  };
}

/** The pool of the first unlocked skill that has one: a character's roll is one cast per round, shared by all their pool skills. */
function summonPoolOf(character: Character): Id[] | undefined {
  for (const id of character.unlockedSkillIds) {
    const skill = getSkill(id);
    for (const effect of [...(skill.effects ?? []), ...(skill.ranks ?? []).flatMap((r) => r.effects ?? [])]) {
      if (effect.kind === "summon" && effect.summonCastIds?.length) return effect.summonCastIds;
    }
  }
  return undefined;
}

/** Once per command phase, so the variant a skill shows is the one it casts. Draws only for a character who has a pool. */
export function rollSummonPools(combat: CombatState, ctx: EngineContext): void {
  const rolled: Record<Id, Id> = {};
  for (const c of ctx.party) {
    const pool = summonPoolOf(c);
    if (pool) rolled[c.id] = ctx.rng.pick(pool);
  }
  if (Object.keys(rolled).length > 0) combat.rolledSummonCasts = rolled;
  else delete combat.rolledSummonCasts;
}

export interface QueueActionError {
  reason: string;
}

export function checkSkillUsable(actor: Actor, skill: SkillDefinition, ctx?: EngineContext, hasHostileTarget?: boolean): QueueActionError | null {
  if (!isCharacter(actor)) return { reason: t("errors.characterPhaseOnly") };
  if (!actor.unlockedSkillIds.includes(skill.id)) return { reason: t("errors.skillLocked") };
  if (!skillInForm(skill, activeFormId(actor))) return { reason: t("errors.skillWrongForm") };
  if (getClass(actor.classId).dice && throwsDice(skill) && (actor.dice ?? 0) < 1) return { reason: t("errors.noDiceToThrow") };
  const payment = ctx?.artifactPayment?.(actor, skill, true, hasHostileTarget);
  if (actor.mp < (payment?.mp ?? skill.mpCost)) return { reason: t("errors.notEnoughMp") };
  if (payment?.hp && actor.hp <= payment.hp) return { reason: t("errors.notEnoughHpToPay") };
  if (skill.usesPerCombat !== undefined) {
    const used = actor.usesRemainingThisCombat[skill.id] ?? skill.usesPerCombat;
    if (used <= 0) return { reason: t("errors.skillUsesExhausted") };
  }
  const cooldownLeft = skill.slot === 0 && skill.cooldownTurns === undefined ? 0 : Math.max(
    actor.cooldownsRemaining[skill.id] ?? 0,
    skill.sharedCooldownWith ? actor.cooldownsRemaining[skill.sharedCooldownWith] ?? 0 : 0,
  );
  if (cooldownLeft > 0) return { reason: t("errors.skillOnCooldown", { turns: cooldownLeft }) };
  return null;
}

export function queueAction(
  combat: CombatState,
  actorRef: CombatantRef,
  skillId: string,
  chosenTargets: CombatantRef[],
  ctx: EngineContext,
  options: { upgraded?: boolean; formId?: Id; summonCastId?: Id; diceCommand?: DiceCommand } = {}
): QueueActionError | null {
  const actor = getActorByRef(actorRef, ctx);
  const normal = isCharacter(actor) ? getEffectiveSkill(getSkill(skillId), actor.level) : getSkill(skillId);
  const skill = normal.slot === 0 && isCharacter(actor) ? withBasicAttackOverride(normal, actor) : normal;
  const upgradedBasic = options.upgraded && skill.slot === 0 && isCharacter(actor) && basicAttackUpgrade(actor);
  const err = checkSkillUsable(actor, upgradedBasic ? upgradedSkill(actor, skill).skill : skill, ctx, chosenTargets.some((target) => target?.kind === "monster"));
  if (err) return err;
  const refused = options.diceCommand && isCharacter(actor) ? diceCommandBlocked(actor, skill, options.diceCommand) : null;
  if (refused) return { reason: refused };
  if (skill.targetsOtherAlliesOnly && chosenTargets.some((t) => refEquals(t, actorRef))) return { reason: t("errors.cannotTargetSelf") };
  if (skillExcludesSummons(skill) && chosenTargets.some((t) => t.kind === "summon")) return { reason: t("errors.cannotTargetSummon") };
  if (skill.target.startsWith("single") && chosenTargets.some((ref) => ref && livingPlayerSideRefs(combat, ctx).some((target) => refEquals(target, ref)) && isInert(getActorByRef(ref, ctx)))) return { reason: t("errors.inertTarget") };
  if (isCommandSkill(skill)) return { reason: t("errors.commandNeedsMinion") };
  if (options.upgraded && !(isCharacter(actor) && heldRankTokens(actor, skill))) return { reason: t("errors.noRankToken") };
  if (options.upgraded && skill.slot === 0 && !upgradedBasic) return { reason: t("errors.noUpgradeForBasicAttack") };
  const formErr = isCharacter(actor) ? checkFormPick(actor, skill, options.formId) : null;
  if (formErr) return formErr;

  const summonEffect = (options.upgraded && isCharacter(actor) ? upgradedSkill(actor, skill).skill : skill).effects?.find((e) => e.kind === "summon");
  const pool = summonEffect?.summonCastIds;
  if (options.summonCastId !== undefined && (!options.upgraded || !pool?.includes(options.summonCastId))) return { reason: t("errors.summonNotOffered") };
  if (options.upgraded && pool?.length && options.summonCastId === undefined) return { reason: t("errors.summonChoiceNeeded") };
  if (summonEffect && isCharacter(actor)) {
    const castId = options.summonCastId ?? rolledSummonCast(summonEffect, actor, combat);
    const reason = castId && summonCastUnavailable(actor, castId, ctx);
    if (reason) return { reason };
  }

  // MP, uses and cooldown are committed when the skill executes (runCharacterTurn), so they don't
  // look spent before the character's turn comes up during the round's reveal.
  const reservedTokens = options.upgraded && isCharacter(actor) ? reserveRankTokens(actor, skill) : undefined;
  combat.queuedActions.push({ actor: actorRef, source: { kind: "skill", skillId }, targets: chosenTargets, ...(options.upgraded ? { upgraded: true } : {}), ...(reservedTokens ? { reservedTokens } : {}), ...(options.formId !== undefined ? { formId: options.formId } : {}), ...(options.summonCastId !== undefined ? { summonCastId: options.summonCastId } : {}), ...(options.diceCommand ? { diceCommand: options.diceCommand } : {}) });
  return null;
}

/** A `shiftForm` skill needs a pick that is one of its choices and not the shape the caster is already in; any other skill takes none. */
function checkFormPick(actor: Character, skill: SkillDefinition, pick: Id | undefined): QueueActionError | null {
  const choices = (skill.effects ?? []).find((e) => e.kind === "shiftForm")?.formChoices;
  if (!choices) return pick === undefined ? null : { reason: t("errors.formNotOffered") };
  if (pick === undefined) return { reason: t("errors.formChoiceNeeded") };
  if (!choices.some((c) => c.formId === pick)) return { reason: t("errors.formNotOffered") };
  return pick === activeFormId(actor) ? { reason: t("errors.formSameShape") } : null;
}

/** Takes an upgrade's cost out of the free tokens and returns it, to be held on the queued action. */
export function reserveRankTokens(actor: Character, skill: SkillDefinition): number | undefined {
  const tokens = heldRankTokens(actor, skill);
  if (!tokens) return undefined;
  const cost = rankTokenCost(actor, skill);
  preserveRankTokens(actor);
  removeStatusStacks(actor, tokens.statusEffectId, cost, { log: [] });
  return cost;
}

/** Gives back what a queued action still holds; one that was performed holds nothing. */
export function releaseReservedTokens(ref: CombatantRef, combat: CombatState, ctx: EngineContext): void {
  for (const queued of combat.queuedActions) {
    if (!queued.reservedTokens || queued.actor.kind !== ref.kind || queued.actor.id !== ref.id) continue;
    const actor = getActorByRef(ref, ctx) as Character;
    const tokens = getClass(actor.classId).passiveSkill.rankTokens;
    preserveRankTokens(actor);
    for (let i = 0; tokens && i < queued.reservedTokens; i++) applyStatusEffectToActor(actor, tokens.statusEffectId, tokens.persistsBetweenCombats ? null : BALANCE.combat.statusLastsFightFromTurns, { log: [] });
    delete queued.reservedTokens;
  }
}

/** The actor's class tokens, when enough are free to pay for this upgrade. */
export function heldRankTokens(actor: Character, skill: SkillDefinition): NonNullable<PassiveSkillDefinition["rankTokens"]> | undefined {
  const tokens = getClass(actor.classId).passiveSkill.rankTokens;
  return tokens && actor.activeStatusEffects.some((s) => s.statusEffectId === tokens.statusEffectId && (s.stacks ?? 1) >= rankTokenCost(actor, skill)) ? tokens : undefined;
}

/** A skill that picks one target and skips summons in every effect has no use for a summon as that target. */
export function skillExcludesSummons(skill: SkillDefinition): boolean {
  const effects = skill.effects ?? [];
  const picksOne = skill.target === "singleAlly" || skill.target === "singleAllyOrEnemy";
  return picksOne && effects.length > 0 && effects.every((e) => e.excludesSummonTargets);
}

export function isCommandSkill(skill: SkillDefinition): boolean {
  return (skill.effects ?? []).some((e) => e.kind === "commandSummons");
}

/** Queues a Command cast (`commandSummons`): `order` names the caster's minion and the signature skill it casts, `chosenTargets` that skill's targets. */
export function queueCommand(
  combat: CombatState,
  actorRef: CombatantRef,
  skillId: string,
  order: CommandOrder,
  chosenTargets: CombatantRef[],
  ctx: EngineContext
): QueueActionError | null {
  const actor = getActorByRef(actorRef, ctx);
  if (!isCharacter(actor)) return { reason: t("errors.characterPhaseOnly") };
  const skill = getEffectiveSkill(getSkill(skillId), actor.level);
  if (!isCommandSkill(skill)) return { reason: t("errors.notACommand") };
  if (chosenTargets.some((ref) => isInert(getActorByRef(ref, ctx)))) return { reason: t("errors.inertTarget") };
  const summon = commandableSummons(actor, combat, ctx).find((s) => s.id === order.summonId);
  if (!summon) return { reason: t("errors.commandNeedsMinion") };
  if (!(getSummonArchetype(summon.archetypeId).signatureSkillIds ?? []).includes(order.skillId)) return { reason: t("errors.notMinionSkill") };
  const err = checkSkillUsable(actor, commandedSkill(skill, summon, order.skillId), ctx, chosenTargets.some((target) => target?.kind === "monster"));
  if (err) return err;
  combat.queuedActions.push({ actor: actorRef, source: { kind: "skill", skillId, command: order }, targets: chosenTargets });
  return null;
}

export function itemManaIsBlocked(itemId: Id, target: Actor): boolean {
  if (!isCharacter(target) || !blocksConsumableMp(target)) return false;
  const { effects } = getItem(itemId);
  return effects.length > 0 && effects.every((effect) => {
    if (effect.kind === "restoreMp") return true;
    if (effect.kind !== "applyStatusEffect" || !effect.statusEffectId) return false;
    return [effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? [])].every((id) => {
      const periodic = getStatusEffect(id).perTurnEffects;
      return periodic.length > 0 && periodic.every((tick) => tick.kind === "restoreMp");
    });
  });
}

export function checkItemUsable(actor: Actor, itemId: Id, inventory: Record<Id, number>): QueueActionError | null {
  if (!isCharacter(actor)) return { reason: t("errors.characterPhaseOnly") };
  if ((inventory[itemId] ?? 0) <= 0) return { reason: t("errors.noItem") };
  const item = getItem(itemId);
  if (item.combatUsable === false) return { reason: t("errors.itemNotUsableInCombat") };
  if (item.target === "self" && itemManaIsBlocked(itemId, actor)) return { reason: t("errors.consumableMpBlocked") };
  return null;
}

export function queueItemAction(
  combat: CombatState,
  actorRef: CombatantRef,
  itemId: Id,
  chosenTargets: CombatantRef[],
  ctx: EngineContext
): QueueActionError | null {
  const actor = getActorByRef(actorRef, ctx);
  const err = checkItemUsable(actor, itemId, ctx.inventory);
  if (err) return err;
  const item = getItem(itemId);
  if (item.target === "singleAlly" && chosenTargets.length === 1 && itemManaIsBlocked(itemId, getActorByRef(chosenTargets[0]!, ctx))) {
    return { reason: t("errors.consumableMpBlocked") };
  }

  if (chosenTargets.some((ref) => isInert(getActorByRef(ref, ctx)))) return { reason: t("errors.inertTarget") };
  ctx.inventory[itemId] = (ctx.inventory[itemId] ?? 0) - 1;
  combat.queuedActions.push({ actor: actorRef, source: { kind: "item", itemId }, targets: chosenTargets });
  return null;
}

export function allLivingCharactersHaveQueuedActions(combat: CombatState, ctx: EngineContext): boolean {
  const living = livingCharacterRefs(combat, ctx);
  // A channeling character keeps channeling unless the channel is broken, so it needs no action.
  return living.every((ref) => combat.queuedActions.some((qa) => refEquals(qa.actor, ref)) || channelStatus(getActorByRef(ref, ctx)) !== undefined);
}

/** The status (if any) through which `actor` is channeling a skill (`channelSkillId`). */
export function channelStatus(actor: Actor) {
  return actor.activeStatusEffects.find((s): s is ActiveStatusEffect & { turnsRemaining: number } =>
    s.turnsRemaining !== undefined && getStatusEffect(s.statusEffectId).channelSkillId !== undefined
  );
}

/** The player chose to keep `ref` channeling this round — recorded so the command screen asks once a round. */
export function holdChannel(combat: CombatState, ref: CombatantRef): void {
  combat.heldChannelIds = [...(combat.heldChannelIds ?? []), ref.id];
}
