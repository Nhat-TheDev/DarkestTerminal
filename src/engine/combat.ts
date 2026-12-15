import type {
  ActiveStatusEffect,
  PassiveSkillDefinition,
  Character,
  Monster,
  Summon,
  CombatState,
  Combatant,
  CombatantRef,
  QueuedAction,
  SkillTarget,
  SkillDefinition,
  StatusEffectDefinition,
  SkillEffect,
  SummonStatFormula,
  SummonSourceStat,
  ActionSource,
  CommandOrder,
  Id,
  LogEntry,
  LogEntryKind,
  CombatantSnapshot,
  PartyStateSnapshot,
  GrowthSwapStat,
} from "../types";
import { getSkill, getEffectiveSkill, activeFormId, passiveFormBonus, effectiveCombatRole, skillInForm, effectiveSkillRank, getClass, ownPassiveRank, passiveRankDef, upgradedSkill, type UpgradedSkill, basicAttackUpgrade, rankTokenCost } from "../data/classes";
import { classGrowthBonus } from "../data/levelGrowth";
import { GROWTH_WEIGHTS } from "../data/growthWeights";
import { characterBaseStats, activeStatusCombatStatSum } from "./party";
import { getItem } from "../data/items";
import { basicAttackOverrideOf, formStrikeOf } from "../data/forms";
import { leaveForm, tickOverlay, wearOverlay, wearShape } from "./forms";
import { getStatusEffect, statusSatisfiesRequirement, statusDisplayName, statusAtRankLevel, COMBAT_STAT_LABEL, isInert } from "../data/statusEffects";
import { SUMMON_CASTS, getSummonArchetype, getSummonSkill, getSummonCast } from "../data/summons";
import { spawnMonster } from "../data/monsters";
import { formShell } from "./monsterShell";
import { rollDodge, autoDamageEntries, totalCooldownReduction, alwaysHitChance, debuffResistPercent, combinePercents } from "./artifacts";
import { Rng } from "./rng";
import { t } from "../data/strings";
import { BALANCE } from "../data/balanceConfig";
import { applyRoundFear, applyHitFear, applyVictoryFearRelief, isPartyDying, applyDyingDamage } from "./survival";
import { combatHooks } from "./combatHooks";
import { initPartyResource, absorbFearGain, drainPartyResourceOnHit, gainPartyResourceOnCast, partyResourcePowerPercent } from "./partyResource";
import { advanceBar } from "./monsterBars";
import { runMonsterTurn, finishMonsterTurn, fadeDamageMemory, fillTelegraphMeter } from "./monsterAI";
import { noteAffected, noteBasicAttack, noteDotEffect, noteFearChange, noteLifesteal, noteLostTurn, noteMiss, noteResisted, noteSkillTarget, noteSummonActor, runInSession, runTicksInSession, unitId } from "./logSession";
import { COMBAT_FX, getBasicAttackVisual, getDamageAttackVisual, getReactionVisual } from "../data/combatFx";
import {
  type Actor,
  isCharacter,
  isMonster,
  isSummon,
  isPlayerSide,
  isActorAlive,
  resolveSkillEffect,
  applyStatusEffectToActor,
  placedOffense,
  tickDotEffects,
  tickStatModEffects,
  tickSpecialEffects,
  specialStatusSnapshot,
  rollHits,
  rollLosesControl,
  ignoresFearEffects,
  combatFearTier,
  getFearTier,
  expireStatusEffect,
  isHelpfulStatusEffect,
  removeStatusStacks,
  noteDamageTaken,
  damageTakenMultiplier,
  damageReaction,
  preserveRankTokens,
} from "./resolver";

export interface EngineContext {
  party: Character[];
  monsters: Monster[];
  summons: Summon[];
  rng: Rng;
  inventory: Record<Id, number>;
  /** Set for the length of one `resolveRound`, so fear gained mid-round scales with the floor. */
  floorDepth?: number;
  /** Set beside `floorDepth`, so fear gained mid-round scales with the party's Faith. */
  faith?: number;
}

function actionDefinition(source: ActionSource, actor?: Actor, ctx?: EngineContext): SkillDefinition {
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
function orderableSummons(owner: Character, combat: CombatState, ctx: EngineContext): Summon[] {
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
    isMagic: override.isMagic ?? basic.isMagic,
    effects: [{ kind: "damage", animation: getDamageAttackVisual(override.damageType ?? (override.isMagic ? "magic" : "physical")), amount: override.amount, offenseMultiplierPercent: override.offenseMultiplierPercent, damageType: override.damageType }],
  };
}

export function getActorByRef(ref: CombatantRef, ctx: EngineContext): Actor {
  if (ref.kind === "character") {
    const c = ctx.party.find((p) => p.id === ref.id);
    if (!c) throw new Error(`Unknown character: ${ref.id}`);
    return c;
  }
  if (ref.kind === "summon") {
    const s = ctx.summons.find((su) => su.id === ref.id);
    if (!s) throw new Error(`Unknown summon: ${ref.id}`);
    return s;
  }
  const m = ctx.monsters.find((mo) => mo.id === ref.id);
  if (!m) throw new Error(`Unknown monster: ${ref.id}`);
  return m;
}

function refEquals(a: CombatantRef, b: CombatantRef): boolean {
  return a.kind === b.kind && a.id === b.id;
}

export function startCombat(roomId: string, monsterIds: string[], ctx: EngineContext, isBossFight: boolean): CombatState {
  // A summon never outlives its combat. Emptied in place: a round's context shares this array.
  ctx.summons.length = 0;
  for (const c of ctx.party) {
    preserveRankTokens(c);
    c.usesRemainingThisCombat = {};
    c.cooldownsRemaining = {};
    const hand = getClass(c.classId).dice;
    if (hand) c.dice = hand.startCount;
    else delete c.dice;
    const shape = getClass(c.classId).defaultFormId;
    if (shape) wearShape(c, shape, []);
  }
  const combatants: Combatant[] = [
    ...ctx.party.filter((c) => c.isAlive).map((c) => ({ ref: { kind: "character" as const, id: c.id }, speed: c.speed })),
    ...monsterIds.map((id) => {
      const m = ctx.monsters.find((mo) => mo.id === id)!;
      return { ref: { kind: "monster" as const, id: m.id }, speed: m.speed };
    }),
  ];
  for (const id of monsterIds) formShell(ctx.monsters.find((m) => m.id === id)!, ctx.rng);
  const combat: CombatState = {
    roomId,
    combatants,
    roundNumber: 1,
    phase: "command",
    queuedActions: [],
    turnQueue: [],
    activeTurnIndex: 0,
    isBossFight,
    log: [{ text: t("combat.started"), kind: "info" }],
  };
  initPartyResource(combat, ctx);
  rollSummonPools(combat, ctx);
  return combat;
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
function rollSummonPools(combat: CombatState, ctx: EngineContext): void {
  const rolled: Record<Id, Id> = {};
  for (const c of ctx.party) {
    const pool = summonPoolOf(c);
    if (pool) rolled[c.id] = ctx.rng.pick(pool);
  }
  if (Object.keys(rolled).length > 0) combat.rolledSummonCasts = rolled;
  else delete combat.rolledSummonCasts;
}

/** The cast a `summon` effect spawns this round: the caster's roll for a pool, else `summonCastId`, else the pool's first cast. */
export function rolledSummonCast(effect: SkillEffect, caster: Character, combat: CombatState): Id | undefined {
  const rolled = combat.rolledSummonCasts?.[caster.id];
  return rolled !== undefined && effect.summonCastIds?.includes(rolled) ? rolled : (effect.summonCastId ?? effect.summonCastIds?.[0]);
}

export function livingCharacterRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return combat.combatants
    .filter((c) => c.ref.kind === "character")
    .map((c) => c.ref)
    .filter((ref) => isActorAlive(getActorByRef(ref, ctx)));
}

export function livingSummonRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return combat.combatants
    .filter((c) => c.ref.kind === "summon")
    .map((c) => c.ref)
    .filter((ref) => isActorAlive(getActorByRef(ref, ctx)));
}

export function livingPlayerSideRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return [...livingCharacterRefs(combat, ctx), ...livingSummonRefs(combat, ctx)];
}

export function livingPlayerCastTargetRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return livingPlayerSideRefs(combat, ctx).filter((ref) => !isInert(getActorByRef(ref, ctx)));
}

export function livingMonsterRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return combat.combatants
    .filter((c) => c.ref.kind === "monster")
    .map((c) => c.ref)
    .filter((ref) => isActorAlive(getActorByRef(ref, ctx)));
}

/** The pool monsters target from: minus anyone `untargetable`. Player-side casts use `livingPlayerCastTargetRefs`. */
export function livingPlayerSideEnemyFacingRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return livingPlayerSideRefs(combat, ctx).filter((ref) => !isUntargetable(getActorByRef(ref, ctx)));
}

/** Whether the actor currently carries a status that excludes it from the opposing side's target picking (a stealthed Ninja, an airborne Dragon). */
export function isUntargetable(actor: Actor): boolean {
  return actor.activeStatusEffects.some((s) => getStatusEffect(s.statusEffectId).untargetable);
}

/** `livingMonsterRefs` minus any monster currently `untargetable` — what the party can aim at. `isCombatOver` keeps using `livingMonsterRefs`: an airborne monster is still in the fight. */
export function livingTargetableMonsterRefs(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  return livingMonsterRefs(combat, ctx).filter((ref) => !isUntargetable(getActorByRef(ref, ctx)) && !isInert(getActorByRef(ref, ctx)));
}

export function autoResolveTargets(target: SkillTarget, actor: CombatantRef, combat: CombatState, ctx: EngineContext): CombatantRef[] | null {
  const actorIsPlayerSide = actor.kind !== "monster";
  switch (target) {
    case "self":
      return actorIsPlayerSide && isInert(getActorByRef(actor, ctx)) ? [] : [actor];
    case "allAllies":
      return actorIsPlayerSide ? livingPlayerCastTargetRefs(combat, ctx) : livingMonsterRefs(combat, ctx);
    case "allEnemies":
      return actorIsPlayerSide ? livingTargetableMonsterRefs(combat, ctx) : livingPlayerSideEnemyFacingRefs(combat, ctx);
    case "allAlliesAndEnemies": {
      const allies = actorIsPlayerSide ? livingPlayerCastTargetRefs(combat, ctx) : livingMonsterRefs(combat, ctx);
      const enemies = actorIsPlayerSide ? livingTargetableMonsterRefs(combat, ctx) : livingPlayerSideEnemyFacingRefs(combat, ctx);
      return [...allies, ...enemies];
    }
    default:
      return null;
  }
}

export interface QueueActionError {
  reason: string;
}

export function checkSkillUsable(actor: Actor, skill: SkillDefinition): QueueActionError | null {
  if (!isCharacter(actor)) return { reason: t("errors.characterPhaseOnly") };
  if (!actor.unlockedSkillIds.includes(skill.id)) return { reason: t("errors.skillLocked") };
  if (!skillInForm(skill, activeFormId(actor))) return { reason: t("errors.skillWrongForm") };
  if (actor.mp < skill.mpCost) return { reason: t("errors.notEnoughMp") };
  if (skill.usesPerCombat !== undefined) {
    const used = actor.usesRemainingThisCombat[skill.id] ?? skill.usesPerCombat;
    if (used <= 0) return { reason: t("errors.skillUsesExhausted") };
  }
  const cooldownLeft = skill.slot === 0 && skill.cooldownTurns === undefined ? 0 : actor.cooldownsRemaining[skill.id] ?? 0;
  if (cooldownLeft > 0) return { reason: t("errors.skillOnCooldown", { turns: cooldownLeft }) };
  return null;
}

export function queueAction(
  combat: CombatState,
  actorRef: CombatantRef,
  skillId: string,
  chosenTargets: CombatantRef[],
  ctx: EngineContext,
  options: { upgraded?: boolean; formId?: Id; summonCastId?: Id } = {}
): QueueActionError | null {
  const actor = getActorByRef(actorRef, ctx);
  const normal = isCharacter(actor) ? getEffectiveSkill(getSkill(skillId), actor.level) : getSkill(skillId);
  const skill = normal.slot === 0 && isCharacter(actor) ? withBasicAttackOverride(normal, actor) : normal;
  const upgradedBasic = options.upgraded && skill.slot === 0 && isCharacter(actor) && basicAttackUpgrade(actor);
  const err = checkSkillUsable(actor, upgradedBasic ? upgradedSkill(actor, skill).skill : skill);
  if (err) return err;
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
  combat.queuedActions.push({ actor: actorRef, source: { kind: "skill", skillId }, targets: chosenTargets, ...(options.upgraded ? { upgraded: true } : {}), ...(options.formId !== undefined ? { formId: options.formId } : {}), ...(options.summonCastId !== undefined ? { summonCastId: options.summonCastId } : {}) });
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

/** The actor's class tokens, when enough are held to pay for this upgrade. */
function heldRankTokens(actor: Character, skill: SkillDefinition): NonNullable<PassiveSkillDefinition["rankTokens"]> | undefined {
  const tokens = getClass(actor.classId).passiveSkill.rankTokens;
  return tokens && actor.activeStatusEffects.some((s) => s.statusEffectId === tokens.statusEffectId && (s.stacks ?? 1) >= rankTokenCost(actor, skill)) ? tokens : undefined;
}

/** A stack per point, up to the status's cap; only for a character whose passive is unlocked. */
function gainRankTokens(actor: Character, points: number, log: LogEntry[]): void {
  const tokens = getClass(actor.classId).passiveSkill.rankTokens;
  if (!tokens || points <= 0 || !actor.isAlive || isInert(actor) || !ownPassiveRank(actor)) return;
  const def = getStatusEffect(tokens.statusEffectId);
  preserveRankTokens(actor);
  for (let i = 0; i < points; i++) {
    const held = actor.activeStatusEffects.find((s) => s.statusEffectId === def.id)?.stacks ?? 0;
    if (held >= (def.maxStacks ?? 1)) return;
    applyStatusEffectToActor(actor, def.id, tokens.persistsBetweenCombats ? null : BALANCE.combat.statusLastsFightFromTurns, { log });
  }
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
  const err = checkSkillUsable(actor, skill);
  if (err) return err;
  if (!isCommandSkill(skill)) return { reason: t("errors.notACommand") };
  if (chosenTargets.some((ref) => isInert(getActorByRef(ref, ctx)))) return { reason: t("errors.inertTarget") };
  const summon = commandableSummons(actor, combat, ctx).find((s) => s.id === order.summonId);
  if (!summon) return { reason: t("errors.commandNeedsMinion") };
  if (!(getSummonArchetype(summon.archetypeId).signatureSkillIds ?? []).includes(order.skillId)) return { reason: t("errors.notMinionSkill") };
  combat.queuedActions.push({ actor: actorRef, source: { kind: "skill", skillId, command: order }, targets: chosenTargets });
  return null;
}

export function checkItemUsable(actor: Actor, itemId: Id, inventory: Record<Id, number>): QueueActionError | null {
  if (!isCharacter(actor)) return { reason: t("errors.characterPhaseOnly") };
  if ((inventory[itemId] ?? 0) <= 0) return { reason: t("errors.noItem") };
  if (getItem(itemId).combatUsable === false) return { reason: t("errors.itemNotUsableInCombat") };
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
function endChannelBoundStatuses(combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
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

function isSummonSkill(def: SkillDefinition): boolean {
  return (def.effects ?? []).some((e) => e.kind === "summon");
}

function turnOrderSortKey(c: Combatant, combat: CombatState): number {
  if (c.ref.kind !== "character") return c.speed;
  // An ally's queued `allyTurnOrderBonus` skill (Battle Ballad) moves the rest of the party up this round.
  const allyBonus = combat.queuedActions
    .filter((qa) => qa.actor.kind === "character" && !refEquals(qa.actor, c.ref))
    .reduce((sum, qa) => sum + (actionDefinition(qa.source).allyTurnOrderBonus ?? 0), 0);
  const queued = combat.queuedActions.find((qa) => refEquals(qa.actor, c.ref));
  if (!queued) return c.speed + allyBonus;
  const def = actionDefinition(queued.source);
  const ownBonus = def.turnOrderSpeedBonus ?? 0;
  if (def.isBuff && !isSummonSkill(def)) return c.speed + allyBonus + ownBonus + BALANCE.combat.buffTurnOrderSpeedBonus;
  return c.speed + allyBonus + ownBonus;
}

function buildTurnQueue(combat: CombatState, ctx: EngineContext): CombatantRef[] {
  const living = combat.combatants.filter((c) => isActorAlive(getActorByRef(c.ref, ctx)));
  for (const c of living) c.speed = getActorByRef(c.ref, ctx).speed;
  const sorted = [...living].sort((a, b) => {
    const bKey = turnOrderSortKey(b, combat);
    const aKey = turnOrderSortKey(a, combat);
    if (bKey !== aKey) return bKey - aKey;
    if (a.ref.kind !== b.ref.kind) return a.ref.kind === "character" ? -1 : 1;
    return 0;
  });
  return sorted.map((c) => c.ref);
}

/** Which characters would pass a foe at next round's base speed if the cast's tempo effects land. */
export function previewTempoCrossings(skill: SkillDefinition, source: Actor, combat: CombatState, ctx: EngineContext): Character[] | undefined {
  if (skill.target !== "allAlliesAndEnemies") return undefined;
  const speedEffects = (skill.effects ?? []).filter((effect) => {
    if (effect.kind !== "applyStatusEffect" || !effect.statusEffectId || (effect.durationTurns ?? 1) < 2 ||
      effect.target !== undefined || effect.statusByTargetRole || effect.alsoApplyStatusEffectIds?.length || effect.rankWeights) return false;
    const def = getStatusEffect(effect.statusEffectId);
    return (!def.tickCategory || def.tickCategory === "statMod") && def.perTurnEffects.length > 0 &&
      def.perTurnEffects.every((tick) => tick.kind === "modifyCombatStat" && tick.combatStat === "speed");
  });
  if (speedEffects.length === 0) return undefined;
  const potencyPercent = 100 + partyResourcePowerPercent(source, skill, combat, ctx);
  const estimate = (actor: Actor, apply: boolean) => {
    const projected = structuredClone(actor);
    const log: LogEntry[] = [];
    if (apply) for (const effect of speedEffects) {
      if (effect.appliesToRelation && (effect.appliesToRelation === "ally") !== isPlayerSide(actor)) continue;
      if (effect.excludesCaster && source.id === actor.id) continue;
      resolveSkillEffect(effect, source, projected, { log, potencyPercent });
    }
    tickStatModEffects(projected, { log });
    return projected.speed;
  };
  const foes = livingTargetableMonsterRefs(combat, ctx).map((ref) => getActorByRef(ref, ctx))
    .map((actor) => ({ before: estimate(actor, false), after: estimate(actor, true) }));
  return livingCharacterRefs(combat, ctx).map((ref) => getActorByRef(ref, ctx) as Character).filter((actor) => {
    const before = estimate(actor, false), after = estimate(actor, true);
    return foes.some((foe) => before < foe.before && after >= foe.after);
  });
}

export function snapshotCombatants(combat: CombatState, ctx: EngineContext): CombatantSnapshot[] {
  const departed: CombatantSnapshot[] = (combat.departedSummons ?? []).map((d) => ({ id: d.id, hp: d.hp, maxHp: d.maxHp, isAlive: false, activeStatusEffects: [] }));
  const present = combat.combatants.map((c): CombatantSnapshot => {
    const actor = getActorByRef(c.ref, ctx);
    const isCharacter = c.ref.kind === "character";
    return {
      id: actor.id,
      hp: actor.hp,
      maxHp: actor.maxHp,
      isAlive: isActorAlive(actor),
      level: isCharacter ? (actor as Character).level : undefined,
      mp: isCharacter ? (actor as Character).mp : undefined,
      maxMp: isCharacter ? (actor as Character).maxMp : undefined,
      fear: isCharacter ? (actor as Character).survival.fear : undefined,
      activeStatusEffects: actor.activeStatusEffects.map((s) => ({ ...s })),
      form: isCharacter ? structuredClone((actor as Character).form) : undefined,
      shell: c.ref.kind === "monster" && (actor as Monster).shell ? { ...(actor as Monster).shell! } : undefined,
      telegraphMeter: c.ref.kind === "monster" ? (actor as Monster).telegraphMeter : undefined,
      barIndex: c.ref.kind === "monster" ? (actor as Monster).barIndex : undefined,
    };
  });
  const field: CombatantSnapshot = { id: FIELD_SNAPSHOT_ID, hp: 0, maxHp: 0, isAlive: true, activeStatusEffects: (combat.field ?? []).map((s) => ({ ...s })) };
  return [...present, ...departed, field];
}

/** The id of the entry every combat snapshot carries for the statuses laid on the battlefield. */
export const FIELD_SNAPSHOT_ID = "field";

/** Skips entries a session already tagged with its own snapshot. */
export function tagLogRange(combat: CombatState, fromIndex: number, snapshot: CombatantSnapshot[]): void {
  for (let i = fromIndex; i < combat.log.length; i++) {
    const entry = combat.log[i];
    if (entry && !entry.snapshot) entry.snapshot = snapshot;
  }
}

function sessionSnapshot(combat: CombatState, ctx: EngineContext): () => CombatantSnapshot[] {
  return () => snapshotCombatants(combat, ctx);
}

/** Party-wide fear has no actor or line of its own, so a hidden entry carries the session. */
function runFearSession(combat: CombatState, ctx: EngineContext, changeFear: () => Character[]): void {
  runInSession(
    combat,
    null,
    () => {
      const changed = changeFear();
      for (const c of changed) {
        noteAffected(combat, c);
        noteFearChange(combat, c);
      }
      if (changed.length > 0) combat.log.push({ text: "", kind: "info", hidden: true });
    },
    { cause: "fear", snapshot: sessionSnapshot(combat, ctx) }
  );
}

export function tagPartySnapshotRange(combat: CombatState, fromIndex: number, partySnapshot: PartyStateSnapshot): void {
  for (let i = fromIndex; i < combat.log.length; i++) {
    const entry = combat.log[i];
    if (entry) entry.partySnapshot = partySnapshot;
  }
}

function runArtifactAutoDamage(combat: CombatState, ctx: EngineContext): void {
  runInSession(
    combat,
    null,
    () => {
      for (const character of ctx.party) {
        if (!character.isAlive) continue;
        for (const { effect, sourceName } of autoDamageEntries(character)) {
          const alive = livingTargetableMonsterRefs(combat, ctx);
          if (alive.length === 0) return;
          const target = getActorByRef(ctx.rng.pick(alive), ctx) as Monster;
          noteAffected(combat, character);
          noteBasicAttack(combat, character, target);
          if (effect.offenseMultiplierPercent !== undefined) {
            const base = characterBaseStats(character);
            resolveSkillEffect(
              { kind: "damage", animation: getReactionVisual("autoDamage", effect.animation), amount: effect.amount, offenseMultiplierPercent: effect.offenseMultiplierPercent },
              character,
              target,
              {
                log: combat.log,
                isMagic: effect.isMagic,
                skillName: sourceName,
                offensiveStatOverride: effect.isMagic ? base.magicPower : base.attack,
                isCrit: false,
                party: ctx.party, rollDamage: () => ctx.rng.next(),
              }
            );
            continue;
          }
          const amount = Math.round(effect.amount * damageTakenMultiplier(target));
          const hpBefore = target.hp;
          target.hp = Math.max(0, target.hp - amount);
          const hpLost = hpBefore - target.hp;
          noteDamageTaken(target, character.id, hpBefore - target.hp);
          if (target.hp <= 0) advanceBar(target);
          combat.log.push({ text: t("combat.artifactAutoDamage", { character: character.name, amount, target: target.name }), kind: "attack", ...damageReaction(target, hpLost, getReactionVisual("autoDamage", effect.animation), character.id) });
        }
      }
    },
    { cause: "artifact", snapshot: sessionSnapshot(combat, ctx) }
  );
}

/** Fires before the monster's turn. True when that turn must be skipped (interrupted or killed); the status is consumed either way. */
function tryTriggerOverwatch(monsterRef: CombatantRef, combat: CombatState, ctx: EngineContext): boolean {
  const watcher = ctx.party.find((c) => c.isAlive && !isInert(c) && c.activeStatusEffects.some((s) => getStatusEffect(s.statusEffectId).triggersOverwatch));
  if (!watcher) return false;
  // A monster that cannot be targeted (airborne) is not shot at, and the primed shot waits for one that can be.
  if (isUntargetable(getActorByRef(monsterRef, ctx))) return false;
  const active = watcher.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId).triggersOverwatch)!;
  const def = getStatusEffect(active.statusEffectId);

  return runInSession(
    combat,
    watcher.id,
    () => {
      const target = getActorByRef(monsterRef, ctx) as Monster;
      if (!isActorAlive(target)) {
        expireStatusEffect(watcher, active, { log: combat.log });
        return false;
      }
      // Before the accuracy roll: a missed shot still marks its target.
      noteBasicAttack(combat, watcher, target);
      if (!rollHits(watcher, () => ctx.rng.next())) {
        noteMiss(combat, target);
        expireStatusEffect(watcher, active, { log: combat.log });
        combat.log.push({ text: t("combat.overwatchMiss", { actor: watcher.name, target: target.name }), kind: "info" });
        return false;
      }
      const interrupts = def.interruptChance === undefined || ctx.rng.chance(def.interruptChance);
      const hitText = interrupts ? "combat.overwatchHit" : "combat.overwatchHitNoInterrupt";
      combat.log.push({ text: t(hitText, { actor: watcher.name, target: target.name }), kind: "attack" });
      resolveSkillEffect({ kind: "damage", animation: getBasicAttackVisual("classes", watcher.classId), amount: def.overwatchShot?.amount ?? 0, offenseMultiplierPercent: def.overwatchShot?.offenseMultiplierPercent }, watcher, target, {
        log: combat.log,
        party: ctx.party, rollDamage: () => ctx.rng.next(),
      });
      expireStatusEffect(watcher, active, { log: combat.log });
      // A killed monster has no turn left to lose.
      if (interrupts && isActorAlive(target)) noteLostTurn(combat, target);
      return interrupts || !isActorAlive(target);
    },
    { snapshot: sessionSnapshot(combat, ctx) }
  );
}

export function resolveRound(combat: CombatState, roundCtx: EngineContext, floorDepth = 1, satiety = 100, faith = BALANCE.faith.initial): void {
  const ctx: EngineContext = { ...roundCtx, floorDepth, faith };
  combat.phase = "resolution";
  combat.turnQueue = buildTurnQueue(combat, ctx);
  combat.activeTurnIndex = 0;
  combat.roundStartSnapshot = snapshotCombatants(combat, ctx);

  const combatActors = () => combat.combatants.map((c) => getActorByRef(c.ref, ctx));
  const snapshot = sessionSnapshot(combat, ctx);
  const detonate = (bearer: Actor, active: ActiveStatusEffect) => detonateStatus(bearer, active, combat, ctx, combat.log);
  for (const c of ctx.party) rollGrowthSwap(c, combat, ctx);

  runTicksInSession(
    combat,
    combatActors(),
    (actor) => {
      if (isActorAlive(actor)) tickDotEffects(actor, { party: ctx.party, log: combat.log, onDotEffect: (kind) => noteDotEffect(combat, actor, kind), detonate });
    },
    { cause: "dot", snapshot }
  );
  runInSession(combat, null, () => afterDeaths(combat, ctx), { snapshot });
  runArtifactAutoDamage(combat, ctx);
  // Auto-damage can kill a summoner before anyone acts; its adds fall before they get a turn.
  runInSession(combat, null, () => afterDeaths(combat, ctx), { snapshot });

  const actedRefs: CombatantRef[] = [];
  for (const ref of combat.turnQueue) {
    const actor = getActorByRef(ref, ctx);
    if (!isActorAlive(actor)) continue;

    let eligibleSpecial = specialStatusSnapshot(actor);
    const overlay = isCharacter(actor) ? actor.form?.overlay : undefined;
    runInSession(
      combat,
      unitId(actor),
      () => {
        if (ref.kind === "character") {
          runCharacterTurn(ref, combat, ctx);
          actedRefs.push(ref);
        } else if (ref.kind === "summon") {
          runSummonTurn(ref, combat, ctx);
        } else {
          // An Overwatch shot lands before the monster's own turn, so a status it causes (a broken
          // shell's stun) already counts as present for that turn.
          fillTelegraphMeter(actor as Monster, combat, ctx);
          const interrupted = tryTriggerOverwatch(ref, combat, ctx);
          eligibleSpecial = specialStatusSnapshot(actor);
          if (interrupted) {
            if (isActorAlive(actor)) finishMonsterTurn(actor as Monster, combat, ctx);
          } else {
            runMonsterTurn(ref, combat, ctx);
          }
        }
        if (isActorAlive(actor)) {
          tickSpecialEffects(actor, eligibleSpecial, { log: combat.log, detonate });
          if (isCharacter(actor)) tickOverlay(actor, "ownTurn", overlay, combat.log);
        }
        afterDeaths(combat, ctx);
      },
      { snapshot, bySummon: ref.kind === "summon", summonActorId: ref.kind === "summon" ? ref.id : undefined }
    );

    if (isCombatOver(combat, ctx)) break;
  }

  if (isCombatOver(combat, ctx)) {
    // Refund what was pre-committed for characters who never got to act.
    for (const queued of combat.queuedActions) {
      if (queued.actor.kind !== "character") continue;
      if (actedRefs.some((ref) => refEquals(ref, queued.actor))) continue;
      const actor = getActorByRef(queued.actor, ctx) as Character;
      if (!isActorAlive(actor)) continue;
      refundQueuedAction(queued, ctx);
    }
  }

  if (!isCombatOver(combat, ctx)) {
    // A channel that ended this round (its last pulse, or its caster falling) takes its zone with it now, before the round's countdowns.
    runInSession(combat, null, () => endChannelBoundStatuses(combat, ctx, combat.log), { snapshot });
    runTicksInSession(
      combat,
      combatActors(),
      (actor) => {
        if (!isActorAlive(actor)) return;
        tickStatModEffects(actor, { log: combat.log, detonate });
        if (isCharacter(actor)) tickOverlay(actor, "roundEnd", actor.form?.overlay, combat.log);
      },
      { snapshot }
    );
    tickField(combat);
    if (!isCombatOver(combat, ctx)) {
      runInSession(
        combat,
        null,
        () => {
          tickSummonLife(combat, ctx, combat.log);
          afterDeaths(combat, ctx);
        },
        { snapshot }
      );
    }
    if (!isCombatOver(combat, ctx)) {
      runInSession(
        combat,
        null,
        () => {
          for (const c of ctx.party) gainRankTokens(c, getClass(c.classId).passiveSkill.rankTokens?.gainPerRound ?? 0, combat.log);
        },
        { snapshot }
      );
    }
    for (const c of ctx.party) {
      if (!c.isAlive) continue;
      for (const skillId of Object.keys(c.cooldownsRemaining)) {
        if (c.cooldownsRemaining[skillId]! > 0) c.cooldownsRemaining[skillId]! -= 1;
      }
    }
    for (const ref of livingMonsterRefs(combat, ctx)) fadeDamageMemory(getActorByRef(ref, ctx) as Monster);
    if (!isCombatOver(combat, ctx)) {
      runFearSession(combat, ctx, () => ctx.party.filter((c) => applyRoundFear(c, floorDepth, faith, (ch, gain) => absorbFearGain(ch, gain, combat, ctx)) !== 0));
      if (isPartyDying(satiety)) {
        runInSession(combat, null, () => applyDyingDamage(ctx.party, combat.log), {
          affectedIds: ctx.party.filter((c) => c.isAlive).map((c) => c.id),
          cause: "dying",
          snapshot,
        });
      }
    }
  }

  // Every entry above belongs to a session that tagged its own state; finalizeRound's lines belong to none.
  const blockStart = combat.log.length;
  finalizeRound(combat, ctx);
  tagLogRange(combat, blockStart, snapshotCombatants(combat, ctx));
}

/** What follows anyone falling: dead summons go, a detonating status on the fallen goes off, and a cursed enemy's curse may pass on. */
function afterDeaths(combat: CombatState, ctx: EngineContext): void {
  pruneDeadSummons(combat, ctx, combat.log);
  while (detonateOneFromFallen(combat, ctx, combat.log)) pruneDeadSummons(combat, ctx, combat.log);
  spreadCurseFromFallen(combat, ctx, combat.log);
  for (const { ref } of combat.combatants) {
    if (ref.kind !== "monster") continue;
    const target = getActorByRef(ref, ctx) as Monster;
    const sourceId = target.pendingKillSourceId;
    delete target.pendingKillSourceId;
    if (target.hp > 0 || sourceId === undefined) continue;
    const source = ctx.party.find((c) => c.id === sourceId);
    if (source) gainRankTokens(source, getClass(source.classId).passiveSkill.rankTokens?.gainOnKill ?? 0, combat.log);
  }
}

/** Sets off one detonating status still carried by a fallen actor; false once none is left. A blast that fells another bearer leaves its status for the next pass. */
function detonateOneFromFallen(combat: CombatState, ctx: EngineContext, log: LogEntry[]): boolean {
  for (const { ref } of combat.combatants) {
    const bearer = getActorByRef(ref, ctx);
    if (isActorAlive(bearer)) continue;
    const active = bearer.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId).detonation);
    if (!active) continue;
    detonateStatus(bearer, active, combat, ctx, log);
    return true;
  }
  return false;
}

function findActor(id: Id | undefined, ctx: EngineContext): Actor | undefined {
  return id === undefined ? undefined : [...ctx.party, ...ctx.summons, ...ctx.monsters].find((a) => a.id === id);
}

/** Everyone a blast on `side`'s own side can reach: the living, targetable members of that side. */
function sideTargets(side: Actor, combat: CombatState, ctx: EngineContext): Actor[] {
  const refs = isPlayerSide(side) ? livingPlayerSideEnemyFacingRefs(combat, ctx) : livingTargetableMonsterRefs(combat, ctx);
  return refs.map((ref) => getActorByRef(ref, ctx));
}

interface PlacedBlast {
  damageType?: SkillEffect["damageType"];
  isMagic?: boolean;
  statusDisplayName: string;
  offense: number;
  potencyPercent?: number;
}

/** `share` scales the whole hit, the flat amount and the offense alike. */
function blastTarget(source: Actor, target: Actor, hit: { amount: number; offenseMultiplierPercent: number }, blast: PlacedBlast, combat: CombatState, ctx: EngineContext, log: LogEntry[], share = 1): void {
  noteBasicAttack(combat, source, target);
  resolveSkillEffect({ kind: "damage", amount: hit.amount * share, offenseMultiplierPercent: hit.offenseMultiplierPercent * share, damageType: blast.damageType }, source, target, {
    log,
    isMagic: blast.isMagic,
    skillName: blast.statusDisplayName,
    attackVisual: getDamageAttackVisual(blast.damageType ?? (blast.isMagic ? "magic" : "physical")),
    offensiveStatOverride: blast.offense,
    bonusDamagePercent: blast.potencyPercent === undefined ? undefined : blast.potencyPercent - 100,
    party: ctx.party, rollDamage: () => ctx.rng.next(),
    noReflect: true,
  });
}

/**
 * Sets off a `detonation` status and every other one of the same caster on its bearer, together: they leave the bearer, then
 * hit its whole side (the bearer too while alive) in the order they were placed, each with the offense and potency frozen
 * on it. The bearer takes the full blast, everyone else `splashPercent` of it, and each bomb after the first is
 * `volleyFalloffPercent` weaker than the one before. Gone before they hit, so a blast can never set the same status off twice.
 */
export function detonateStatus(bearer: Actor, active: ActiveStatusEffect, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  if (!getStatusEffect(active.statusEffectId).detonation || !bearer.activeStatusEffects.includes(active)) return;
  const volley = bearer.activeStatusEffects.filter((s) => getStatusEffect(s.statusEffectId).detonation && s.sourceId === active.sourceId);
  for (const bomb of volley) expireStatusEffect(bearer, bomb, { log: [] });
  const source = findActor(active.sourceId, ctx) ?? bearer;
  const targets = sideTargets(bearer, combat, ctx);
  if (isActorAlive(bearer) && !targets.includes(bearer)) targets.push(bearer);
  runInSession(
    combat,
    unitId(source),
    () => {
      let share = 1;
      volley.forEach((bomb, index) => {
        const def = getStatusEffect(bomb.statusEffectId);
        if (index > 0) share *= 1 - (def.volleyFalloffPercent ?? 0) / 100;
        const detonation = def.detonation!;
        const blast: PlacedBlast = { ...detonation, statusDisplayName: statusDisplayName(def), offense: bomb.sourceOffense ?? 0, potencyPercent: bomb.potencyPercent };
        log.push({ text: t("combat.detonation", { status: statusDisplayName(def), bearer: bearer.name }), kind: "attack" });
        for (const target of targets) {
          if (!isActorAlive(target)) continue;
          const reach = target === bearer ? 1 : detonation.splashPercent / 100;
          blastTarget(source, target, detonation, blast, combat, ctx, log, share * reach);
          if (detonation.statusEffectId && isActorAlive(target) && (detonation.statusChance === undefined || ctx.rng.chance(detonation.statusChance))) {
            resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: detonation.statusEffectId, durationTurns: detonation.statusDurationTurns }, source, target, { log, potencyPercent: bomb.potencyPercent });
          }
        }
      });
    },
    { snapshot: sessionSnapshot(combat, ctx) }
  );
}

/** Lays a status on the battlefield: its own entry, with its own turns, strength frozen as for a bomb. */
function placeFieldStatus(effect: SkillEffect, source: Actor, combat: CombatState, ctx: EngineContext, log: LogEntry[], potencyPercent: number): void {
  if (!effect.statusEffectId) return;
  const def = getStatusEffect(effect.statusEffectId);
  const turns = effect.durationTurns ?? 1;
  const entry: ActiveStatusEffect = {
    statusEffectId: def.id,
    turnsRemaining: turns,
    durationTurns: turns,
    appliedAmounts: {},
    sourceId: source.id,
    sourceOffense: placedOffense(def.id, source, effect, { log }),
    ...(potencyPercent !== 100 ? { potencyPercent } : {}),
  };
  (combat.field ??= []).push(entry);
  log.push({ text: t("combat.fieldPlaced", { actor: source.name, status: statusDisplayName(def) }), kind: "info", ...(effect.animation ? { effect: { targetId: source.id, sourceId: source.id, visual: effect.animation } } : {}) });
}

/** Every status on the field counts down once at the round's end, like a status on an actor, and leaves at zero without going off. */
function tickField(combat: CombatState): void {
  if (!combat.field?.length) return;
  for (const entry of combat.field) {
    if (entry.turnsRemaining !== undefined) entry.turnsRemaining -= 1;
  }
  combat.field = combat.field.filter((entry) => (entry.turnsRemaining ?? 0) > 0);
}

/**
 * After a monster's damaging action, every `stepTrigger` status on the field rolls its chance, in the order they were placed,
 * so the more mines are out the likelier it is that one goes off; the first hit sets them off with that monster standing on them.
 */
export function rollMineStep(monster: Monster, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  if (!isActorAlive(monster)) return;
  for (const entry of (combat.field ?? []).filter((s) => getStatusEffect(s.statusEffectId).stepTrigger)) {
    if (!ctx.rng.chance(getStatusEffect(entry.statusEffectId).stepTrigger!.chance)) continue;
    detonateMine(entry.sourceId, monster, combat, ctx, log);
    return;
  }
}

function laidMines(sourceId: Id | undefined, combat: CombatState): ActiveStatusEffect[] {
  return (combat.field ?? []).filter((s) => getStatusEffect(s.statusEffectId).stepTrigger && s.sourceId === sourceId);
}

/**
 * Takes every `stepTrigger` status `sourceId` laid off the field, then the stepped-on actor takes them as one volley, in the order
 * they were placed, each `volleyFalloffPercent` weaker than the one before, and the rest of its side takes `splashPercent` of each.
 * With nobody named, a random one of the monsters stands on them.
 */
export function detonateMine(sourceId: Id | undefined, steppedOn: Actor | undefined, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const volley = laidMines(sourceId, combat);
  if (volley.length === 0) return;
  combat.field = combat.field!.filter((s) => !volley.includes(s));
  const stepper = steppedOn ?? (() => {
    const monsters = livingTargetableMonsterRefs(combat, ctx);
    return monsters.length > 0 ? getActorByRef(ctx.rng.pick(monsters), ctx) : undefined;
  })();
  if (!stepper) return;
  const targets = sideTargets(stepper, combat, ctx);
  if (isActorAlive(stepper) && !targets.includes(stepper)) targets.push(stepper);
  const source = findActor(sourceId, ctx) ?? stepper;
  runInSession(
    combat,
    unitId(source),
    () => {
      log.push({ text: t("combat.mineDetonation", { actor: stepper.name }), kind: "attack" });
      let share = 1;
      volley.forEach((mine, index) => {
        const def = getStatusEffect(mine.statusEffectId);
        if (index > 0) share *= 1 - (def.volleyFalloffPercent ?? 0) / 100;
        const trigger = def.stepTrigger!;
        const blast: PlacedBlast = { ...trigger, statusDisplayName: statusDisplayName(def), offense: mine.sourceOffense ?? 0, potencyPercent: mine.potencyPercent };
        for (const target of targets) {
          if (!isActorAlive(target)) continue;
          const reach = target === stepper ? 1 : trigger.splashPercent / 100;
          blastTarget(source, target, trigger.primary, blast, combat, ctx, log, share * reach);
        }
      });
    },
    { snapshot: sessionSnapshot(combat, ctx) }
  );
}

/**
 * Warlock's passive — each fallen enemy still carrying the passive's `deathSpread` status rolls once,
 * at the rank's `deathSpreadChancePercentPerStack` times the stacks it carried (at most 100%), to put
 * `deathSpread.stacks` of it on another random living enemy of the same fight, which may ripen there like
 * any other stack. The status leaves the body either way, so a death rolls only once. Needs a living
 * Warlock with the passive unlocked; the best rank among them rolls.
 */
function spreadCurseFromFallen(combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  let caster: Character | undefined;
  let perStack = 0;
  for (const c of ctx.party) {
    const percent = c.isAlive && getClass(c.classId).passiveSkill.deathSpread ? (passiveRankDef(getClass(c.classId).passiveSkill, c.level)?.deathSpreadChancePercentPerStack ?? 0) : 0;
    if (percent > perStack) [caster, perStack] = [c, percent];
  }
  if (!caster) return;
  const spread = getClass(caster.classId).passiveSkill.deathSpread!;
  for (const ref of combat.combatants) {
    if (ref.ref.kind !== "monster") continue;
    const fallen = getActorByRef(ref.ref, ctx);
    if (isActorAlive(fallen)) continue;
    const active = fallen.activeStatusEffects.find((s) => s.statusEffectId === spread.statusEffectId);
    if (!active) continue;
    fallen.activeStatusEffects = fallen.activeStatusEffects.filter((s) => s !== active);
    const open = livingTargetableMonsterRefs(combat, ctx);
    if (open.length === 0 || !ctx.rng.chance(Math.min(1, (perStack * (active.stacks ?? 1)) / 100))) continue;
    const next = getActorByRef(ctx.rng.pick(open), ctx);
    const stacksOf = () => next.activeStatusEffects.find((s) => s.statusEffectId === spread.statusEffectId)?.stacks ?? 0;
    const before = stacksOf();
    const applied: LogEntry[] = [];
    for (let i = 0; i < spread.stacks; i++) {
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: spread.statusEffectId, durationTurns: spread.durationTurns }, caster, next, { log: applied, isMagic: true });
    }
    // An immune target keeps only its immunity line, so the log never claims a curse it refused.
    if (stacksOf() > before) log.push({ text: t("combat.curseSpreads", { status: statusDisplayName(getStatusEffect(spread.statusEffectId)), fallen: fallen.name, target: next.name }), kind: "debuff" });
    log.push(...applied);
    noteAffected(combat, next);
    stackBurst(caster, next, combat, ctx, log);
  }
}

export function hasStunningStatus(actor: Actor): boolean {
  return actor.activeStatusEffects.some((a) => getStatusEffect(a.statusEffectId).stuns === true);
}

/** Only items are pre-committed; skills commit nothing until they execute. */
function refundQueuedAction(queued: QueuedAction, ctx: EngineContext): void {
  if (queued.source.kind !== "item") return;
  ctx.inventory[queued.source.itemId] = (ctx.inventory[queued.source.itemId] ?? 0) + 1;
}

function runCharacterTurn(ref: CombatantRef, combat: CombatState, ctx: EngineContext): void {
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
      actor.cooldownsRemaining[queued.source.skillId] = Math.max(0, skill.cooldownTurns - totalCooldownReduction(actor));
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

/** A monster's direct hit landed on `target`: its `debuffsAttackerOnHit` statuses mark the attacker, then a `counterAttack` status answers. */
export function onStruckByMonster(target: Actor, attacker: Monster, combat: CombatState, ctx: EngineContext): void {
  if (!isActorAlive(target)) return;
  for (const active of target.activeStatusEffects) {
    const mark = getStatusEffect(active.statusEffectId).debuffsAttackerOnHit;
    if (!mark) continue;
    for (const statusEffectId of mark.statusEffectIds) {
      if (isActorAlive(attacker)) resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId, durationTurns: mark.durationTurns }, target, attacker, { log: combat.log });
    }
  }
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
          party: ctx.party, rollDamage: () => ctx.rng.next(),
        });
      }
    },
    { snapshot: sessionSnapshot(combat, ctx) }
  );
  if ((active.countersStruck ?? 0) >= counter.maxCounters && bearer.activeStatusEffects.includes(active)) expireStatusEffect(bearer, active, { log: combat.log });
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

function ultimateEffectivenessMultiplier(source: Character): number {
  return BALANCE.combat.ultimateMultiplierByFearTier[combatFearTier(source) - 1]!;
}

function scaleEffectForUltimate(effect: SkillEffect, source: Actor): SkillEffect {
  if (!isCharacter(source)) return effect;
  if (effect.kind !== "damage" && effect.kind !== "heal") return effect;
  return scaleDamageAndHeal(effect, ultimateEffectivenessMultiplier(source));
}

function scaleDamageAndHeal(effect: SkillEffect, mult: number): SkillEffect {
  if (mult === 1 || (effect.kind !== "damage" && effect.kind !== "heal")) return effect;
  return {
    ...effect,
    amount: effect.amount !== undefined ? Math.round(effect.amount * mult) : effect.amount,
    offenseMultiplierPercent: effect.offenseMultiplierPercent !== undefined ? Math.round(effect.offenseMultiplierPercent * mult) : effect.offenseMultiplierPercent,
  };
}

function applyOnHitAoeDamage(source: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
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
        { log, isMagic: def.onHitAoeDamage.isMagic, skillName: statusDisplayName(def).replace(/-/g, " "), party: ctx.party, rollDamage: () => ctx.rng.next() }
      );
    }
  }
}

function hasConditionalBonusStatus(skill: SkillDefinition, source: Actor): boolean {
  return (
    skill.conditionalBonus !== undefined &&
    isCharacter(source) &&
    source.activeStatusEffects.some((a) => statusSatisfiesRequirement(a.statusEffectId, skill.conditionalBonus!.requiresStatusId))
  );
}

function applyConditionalBonus(skill: SkillDefinition, effect: SkillEffect, hasBonus: boolean): SkillEffect {
  if (!hasBonus || effect.kind !== "damage") return effect;
  return { ...effect, ignoreDefensePercent: (effect.ignoreDefensePercent ?? 0) + skill.conditionalBonus!.ignoreDefensePercentBonus };
}

function consumeConditionalBonusStatus(skill: SkillDefinition, source: Actor, bonusLanded: boolean): void {
  if (!bonusLanded || !skill.conditionalBonus?.consumesStatus || !isCharacter(source)) return;
  const requiredId = skill.conditionalBonus.requiresStatusId;
  source.activeStatusEffects = source.activeStatusEffects.filter((a) => !statusSatisfiesRequirement(a.statusEffectId, requiredId));
}

/** Enemy-facing only. A success skips the roll it guards; a failure falls through to that roll. */
function rollsAlwaysHit(source: Actor, isEnemyFacing: boolean, ctx: EngineContext): boolean {
  if (!isEnemyFacing || !isCharacter(source)) return false;
  // `Rng.chance` draws even at p = 0; skipping it keeps seeded streams unchanged without alwaysHit.
  const chance = alwaysHitChance(source);
  return chance > 0 && ctx.rng.chance(chance / 100);
}

/** The only kind of application `debuffResist` reduces. */
function harmfulStatusOnCharacter(effect: SkillEffect, target: Actor, isEnemyFacing: boolean) {
  if (!isEnemyFacing || !isCharacter(target) || effect.kind !== "applyStatusEffect") return null;
  const ids = [effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? [])].filter((id): id is Id => id !== undefined);
  return ids.map((id) => getStatusEffect(id)).find((def) => !isHelpfulStatusEffect(def)) ?? null;
}

export function passiveDebuffResistPercent(target: Character): number {
  return ownPassiveRank(target)?.debuffResistPercent ?? 0;
}

function statusDebuffResistPercent(target: Character): number {
  return target.activeStatusEffects.reduce((total, s) => combinePercents(total, getStatusEffect(s.statusEffectId).debuffResistPercent ?? 0), 0);
}

/**
 * `debuffResist` scales the effect's land chance down (an absent `chance` counts as 1). One draw serves both the roll
 * and the "threw it off" log, and none is spent at 0% so seeded streams stay put. Null means nothing resists it.
 */
function rollDebuffResist(effect: SkillEffect, target: Actor, isEnemyFacing: boolean, ctx: EngineContext, log: LogEntry[]): "landed" | "failed" | "resisted" | null {
  const harmfulStatus = harmfulStatusOnCharacter(effect, target, isEnemyFacing);
  if (!harmfulStatus || !isCharacter(target)) return null;
  const resistPercent = combinePercents(combinePercents(debuffResistPercent(target), passiveDebuffResistPercent(target)), statusDebuffResistPercent(target));
  if (resistPercent <= 0) return null;
  const baseChance = effect.chance ?? 1;
  const roll = ctx.rng.next();
  if (roll < baseChance * (1 - resistPercent / 100)) return "landed";
  if (roll >= baseChance) return "failed";
  log.push({ text: t("combat.debuffResisted", { target: target.name, status: statusDisplayName(harmfulStatus) }), kind: "info" });
  return "resisted";
}

/** Applies or removes the rank's threshold status from the live HP ratio; returns whether it is active. */
function syncPassiveThresholdStatus(source: Actor, log: LogEntry[]): boolean {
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

/** Uses `spawnAdditionalSummon` because the normal summon path replaces a same-archetype summon. */
function passiveSecondCloneProc(source: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const passive = getClass(source.classId).passiveSkill;
  const chance = (passiveRankDef(passive, source.level)?.secondCloneChancePercent ?? 0) / 100;
  if (chance === 0) return;
  if (!passive.cloneSummonCastId) return;
  const cast = getSummonCast(passive.cloneSummonCastId);
  const existingClones = ownedSummons(source.id, ctx).filter((s) => s.archetypeId === cast.archetypeId);
  if (existingClones.length >= (passive.maxClones ?? 0) || existingClones.length === 0) return;
  // At most 1 passive clone at a time, beside the 1 the skill casts.
  if (existingClones.some((s) => s.fromPassive)) return;
  if (!ctx.rng.chance(chance)) return;
  spawnAdditionalSummon({ kind: "summon", animation: getReactionVisual("passiveSummon", passive.secondCloneAnimation), summonCastId: cast.id }, source, combat, ctx, log, {
    name: passive.secondCloneName,
    fromPassive: true,
    logKey: "combat.passiveCloneSpawned",
  });
}

function withRecoveryVisual(source: Actor, log: LogEntry[], apply: () => void): void {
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
 * Dice with no enemy left to take them are lost with the rest; the hand is empty afterwards. An ultimate's fear scaling applies to every die. Returns whether any die landed.
 */
function throwDice(effect: SkillEffect, skill: SkillDefinition, source: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[]): boolean {
  const hand = getClass(source.classId).dice;
  const count = source.dice ?? 0;
  if (!hand || count === 0) {
    log.push({ text: t("combat.diceHandEmpty", { actor: source.name }), kind: "info" });
    return false;
  }
  source.dice = 0;
  log.push({ text: t("combat.diceThrown", { actor: source.name, count }), kind: "attack" });
  const faces = effect.damageRollFaces?.length ? effect.damageRollFaces : [100];
  const base = skill.isUltimate ? scaleEffectForUltimate(effect, source) : effect;
  const landedOn = new Map<Id, number>();
  let landed = false;
  for (let die = 0; die < count; die++) {
    const open = livingTargetableMonsterRefs(combat, ctx).filter((r) => (landedOn.get(r.id) ?? 0) < hand.maxPerTarget);
    if (open.length === 0 || !isActorAlive(source)) break;
    const target = getActorByRef(ctx.rng.pick(open), ctx);
    landedOn.set(target.id, (landedOn.get(target.id) ?? 0) + 1);
    const face = ctx.rng.pick(faces);
    const magic = effect.alternatesWithMagic === true && die % 2 === 1;
    const hit: SkillEffect = {
      kind: "damage",
      animation: effect.animation,
      amount: base.amount,
      offenseMultiplierPercent: Math.round(((base.offenseMultiplierPercent ?? 100) * face) / 100),
      damageType: magic ? "magic" : base.damageType,
    };
    noteSkillTarget(combat, source, target, [hit], true);
    const wasAlive = isActorAlive(target);
    const absorbed = { total: 0 };
    const dealt = resolveOneDamageEffect(hit, { ...skill, isMagic: magic || (!effect.alternatesWithMagic && skill.isMagic) }, source, target, ctx, log, { guaranteedCrit: false, damageBonusPercent: 0 }, { absorbed });
    landed = true;
    if (dealt > 0) {
      for (const hook of combatHooks) withRecoveryVisual(source, log, () => hook.onDamageDealt?.(source, target, dealt - absorbed.total, ctx, log));
      if (wasAlive && !isActorAlive(target)) for (const hook of combatHooks) withRecoveryVisual(source, log, () => hook.onKill?.(source, target, log));
    }
  }
  return landed;
}

/** Puts `count` dice in the caster's hand, up to its limit — a no-op for a class without one. */
function addDice(source: Character, count: number, log: LogEntry[]): void {
  const hand = getClass(source.classId).dice;
  if (!hand) return;
  const before = source.dice ?? 0;
  source.dice = Math.min(hand.maxCount, before + count);
  if (source.dice > before) log.push({ text: t("combat.diceGained", { actor: source.name, count: source.dice - before, total: source.dice }), kind: "buff" });
}

/** Drops every combat-only resource the party carried through the fight that just ended. */
export function clearCombatResources(ctx: EngineContext): void {
  for (const c of ctx.party) {
    preserveRankTokens(c);
    delete c.dice;
    leaveForm(c, []);
    for (const active of [...c.activeStatusEffects]) {
      if (getStatusEffect(active.statusEffectId).endsWithCombat) expireStatusEffect(c, active, { log: [] });
    }
  }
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

/**
 * An `applyStatusEffect` with `stackCount`: one application adds that many stacks. With
 * `overflowDamage`, every stack past the status's `maxStacks` strikes another random enemy instead
 * (never the target itself), at most `maxHitsPerTarget` times each; stacks with nowhere to go are lost.
 * An ultimate's fear scaling applies to the strikes.
 */
function applyStacks(effect: SkillEffect, skill: SkillDefinition, source: Actor, target: Actor, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const def = getStatusEffect(effect.statusEffectId!);
  const count = ctx.rng.int(effect.stackCount!.min, effect.stackCount!.max);
  const before = target.activeStatusEffects.find((s) => s.statusEffectId === def.id)?.stacks ?? 0;
  const single: SkillEffect = { ...effect, stackCount: undefined, overflowDamage: undefined };
  for (let i = 0; i < count; i++) resolveSkillEffect(single, source, target, { log, isMagic: skill.isMagic });
  const overflow = effect.overflowDamage;
  const spare = Math.max(0, before + count - (def.maxStacks ?? 1));
  if (!overflow || spare === 0) return;
  const hitsOn = new Map<Id, number>();
  for (let i = 0; i < spare; i++) {
    const open = livingTargetableMonsterRefs(combat, ctx).filter((r) => r.id !== target.id && (hitsOn.get(r.id) ?? 0) < overflow.maxHitsPerTarget);
    if (open.length === 0) break;
    const other = getActorByRef(ctx.rng.pick(open), ctx);
    hitsOn.set(other.id, (hitsOn.get(other.id) ?? 0) + 1);
    const strike: SkillEffect = { kind: "damage", amount: overflow.amount, offenseMultiplierPercent: overflow.offenseMultiplierPercent, damageType: effect.damageType ?? "magic" };
    const scaled = skill.isUltimate ? scaleEffectForUltimate(strike, source) : strike;
    noteSkillTarget(combat, source, other, [scaled], true);
    resolveOneDamageEffect(scaled, skill, source, other, ctx, log, { guaranteedCrit: false, damageBonusPercent: 0 });
  }
}

/**
 * Warlock's passive — once a target reaches the passive's `stackBurst.atStacks` of its status, it
 * loses `removeStacks` of them and takes a free cast of `stackBurst.skillId` at the rank's
 * `stackBurstPowerPercent` of that skill's damage. Unlocked at level 5/20/35.
 */
function stackBurst(source: Character, target: Actor, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  if (!isActorAlive(target)) return;
  const passive = getClass(source.classId).passiveSkill;
  const burst = passive.stackBurst;
  const rankDef = passiveRankDef(passive, source.level);
  if (!burst || !rankDef?.stackBurstPowerPercent) return;
  const stacks = target.activeStatusEffects.find((s) => s.statusEffectId === burst.statusEffectId)?.stacks ?? 0;
  if (stacks < burst.atStacks) return;
  log.push({ text: t("combat.stackBurst", { actor: source.name, target: target.name }), kind: "attack" });
  removeStatusStacks(target, burst.statusEffectId, burst.removeStacks, { log });
  const power = rankDef.stackBurstPowerPercent / 100;
  const skill = getEffectiveSkill(getSkill(burst.skillId), source.level);
  const free: SkillDefinition = {
    ...skill,
    effects: (skill.effects ?? []).map((e) =>
      e.kind === "damage" ? { ...e, amount: Math.round((e.amount ?? 0) * power), offenseMultiplierPercent: Math.round((e.offenseMultiplierPercent ?? 100) * power) } : e
    ),
  };
  // The free cast cannot set off another burst.
  applySkillEffects(free, source, [target], combat, ctx, log, { noStackBurst: true });
}

/** A `coinFlip`'s win chance for this caster: its own, times every `coinFlipWinChanceMultiplier` status the caster carries, at most 1. */
export function coinFlipWinChance(skill: SkillDefinition, source: Actor): number {
  const multiplier = source.activeStatusEffects.reduce((mult, s) => mult * (getStatusEffect(s.statusEffectId).coinFlipWinChanceMultiplier ?? 1), 1);
  return Math.min(1, skill.coinFlip!.winChance * multiplier);
}

/**
 * Jester's passive — at the start of every round, once the party's actions are already chosen, the
 * two `growthSwapStats` trade growth weights at random: one takes the rank's `high`, the other its
 * `low`, in place of the class's own weights (`data/growth-weights.json`). Each stat's difference from
 * the class's own growth rides on a round-long status (`growthSwapStatusIds`, the `up` one for a gain,
 * the `down` one for a loss) whose magnitude is that difference, so the log names it, the party panel
 * shows it, and the base stats stay at the class's own growth. Unlocked at level 5/20/35.
 */
function rollGrowthSwap(character: Character, combat: CombatState, ctx: EngineContext): void {
  const passive = getClass(character.classId).passiveSkill;
  const rankDef = passiveRankDef(passive, character.level);
  if (!passive.growthSwapStats || !passive.growthSwapStatusIds || !rankDef?.growthSwapWeights || !character.isAlive) return;
  const [first, second] = passive.growthSwapStats;
  const { low, high } = rankDef.growthSwapWeights;
  const firstHigh = ctx.rng.chance(0.5);
  const classWeights = GROWTH_WEIGHTS.classGrowthWeights[character.classId]!;
  const shiftOf = (stat: GrowthSwapStat, weight: number) =>
    classGrowthBonus(stat, character.level, { ...classWeights, [stat]: weight }) - classGrowthBonus(stat, character.level, classWeights);
  const shifts: [GrowthSwapStat, number][] = [
    [first, shiftOf(first, firstHigh ? high : low)],
    [second, shiftOf(second, firstHigh ? low : high)],
  ];
  combat.log.push({
    text: t("combat.growthSwap", {
      actor: character.name,
      changes: shifts.map(([stat, shift]) => `${COMBAT_STAT_LABEL[stat]} ${shift >= 0 ? "+" : ""}${shift}`).join(", "),
    }),
    kind: "buff",
  });
  for (const [stat, shift] of shifts) {
    if (shift === 0) continue;
    const ids = passive.growthSwapStatusIds[stat];
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: shift > 0 ? ids.up : ids.down, durationTurns: 1, amount: shift }, character, character, { log: combat.log });
  }
}

function findBreakBonusStatus(source: Actor) {
  return source.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId).breakBonus);
}

interface OneHitOptions {
  potencyPercent?: number;
  linkedSummonId?: Id;
  unapplied?: boolean;
  executeHpFraction?: number;
  combat?: CombatState;
  absorbed?: { total: number };
}

function resolveOneDamageEffect(
  effect: SkillEffect,
  skill: SkillDefinition,
  source: Actor,
  target: Actor,
  ctx: EngineContext,
  log: LogEntry[],
  stealthBreak: { guaranteedCrit: boolean; damageBonusPercent: number },
  options: OneHitOptions = {}
): number {
  // An item's effects never crit; a crit passive (the Archer's) lifts damage only, not a heal.
  const critRank = effect.kind === "damage" && isCharacter(source) ? ownPassiveRank(source) : null;
  const passiveCrit = {
    critChancePercent: (critRank?.critChancePercent ?? 0) + (critRank && isCharacter(source) ? passiveFormBonus(source)?.critChancePercent ?? 0 : 0),
    critMultiplierPercent: critRank?.critMultiplierPercent ?? BALANCE.combat.defaultCritMultiplierPercent,
  };
  const baseCritChance = (effect.kind === "damage" || effect.kind === "heal") && !skill.fromItem ? BALANCE.combat.baseCritChancePercent / 100 : 0;
  const statusCrit = effect.kind === "damage" ? source.activeStatusEffects.reduce((sum, s) => sum + (getStatusEffect(s.statusEffectId).critChancePercent ?? 0), 0) / 100 : 0;
  const totalCritChance = skill.fromItem ? 0 : (effect.critChance ?? 0) + passiveCrit.critChancePercent / 100 + statusCrit + baseCritChance;
  const isCrit = stealthBreak.guaranteedCrit || (totalCritChance > 0 && ctx.rng.chance(totalCritChance));
  const effectiveCritMultiplierPercent = Math.max(effect.critMultiplierPercent ?? BALANCE.combat.defaultCritMultiplierPercent, passiveCrit.critMultiplierPercent);
  const castByOwnClassSkill = isCharacter(source) && getClass(source.classId).skills.some((s) => s.id === skill.id);
  return resolveSkillEffect(
    { ...effect, critMultiplierPercent: effectiveCritMultiplierPercent },
    source,
    target,
    {
      log,
      faith: ctx.faith,
      isMagic: skill.isMagic,
      skillName: skill.name,
      attackVisual: effect.animation !== undefined ? effect.animation : skill.fromItem ? COMBAT_FX.items[skill.id] ?? null : castByOwnClassSkill && skill.slot === 0 && isCharacter(source)
        ? getBasicAttackVisual("classes", source.classId)
        : getDamageAttackVisual(effect.damageType ?? (skill.isMagic ? "magic" : "physical")),
      isCrit,
      executeBonus: skill.executeBonus,
      bonusDamagePercent: stealthBreak.damageBonusPercent || undefined,
      castByOwnClassSkill,
      linkedSummonId: options.linkedSummonId,
      potencyPercent: options.potencyPercent,
      shieldAbsorbed: options.absorbed,
      absorbFearGain: options.combat && ((character, gain) => absorbFearGain(character, gain, options.combat!, ctx)),
      party: ctx.party, rollDamage: () => ctx.rng.next(),
      ...(options.unapplied ? { unapplied: true as const, executeHpFraction: options.executeHpFraction } : {}),
    }
  );
}

// Dead summons stay in `ctx.summons` (and in saves) until the next fight starts, so ids count past every
// existing one, dead included: a reused id would make getActorByRef resolve to the stale dead entry.
function nextSummonId(ownerId: Id, archetypeId: Id, ctx: EngineContext): Id {
  const prefix = `${ownerId}-${archetypeId}-`;
  let highest = 0;
  for (const s of ctx.summons) {
    if (!s.id.startsWith(prefix)) continue;
    const n = Number(s.id.slice(prefix.length));
    if (Number.isInteger(n) && n > highest) highest = n;
  }
  return `${prefix}${highest + 1}`;
}

export function summonCoreUsage(owner: Character, ctx: EngineContext): { used: number; max: number } {
  const used = ownedSummons(owner.id, ctx).filter((s) => !s.fromPassive).reduce((total, s) => {
    const cost = s.coreCost ?? SUMMON_CASTS.find((c) => c.archetypeId === s.archetypeId && getClass(owner.classId).skills.some((skill) => skill.id === c.skillId))?.coreCost ?? 0;
    return total + cost;
  }, 0);
  return { used, max: ownPassiveRank(owner)?.maxSummonCores ?? 0 };
}

export function summonCastUnavailable(owner: Character, castId: Id, ctx: EngineContext): string | undefined {
  const cast = getSummonCast(castId);
  const owned = ownedSummons(owner.id, ctx).filter((s) => !s.fromPassive);
  if (cast.maxActivePerType !== undefined && owned.filter((s) => s.archetypeId === cast.archetypeId).length >= cast.maxActivePerType) return t("errors.summonTypeLimit", { max: cast.maxActivePerType });
  const cores = summonCoreUsage(owner, ctx);
  if (cast.coreCost !== undefined && cores.used + cast.coreCost > cores.max) return t("errors.notEnoughCores");
  return undefined;
}

function maxActiveMinionsFor(owner: Character): number {
  return ownPassiveRank(owner)?.maxActiveMinions ?? 1;
}

function ownedSummons(ownerId: Id, ctx: EngineContext): Summon[] {
  return ctx.summons.filter((s) => s.ownerId === ownerId && s.hp > 0);
}

/** Called wherever a summon leaves combat: death, out of actions, eviction or replacement. */
function expireLinkedAllyBuffs(summon: Summon, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  for (const character of ctx.party) {
    for (const active of [...character.activeStatusEffects]) {
      if (active.linkedSummonId !== summon.id) continue;
      expireStatusEffect(character, active, { log });
      noteAffected(combat, character);
    }
  }
}

function recordDeparture(summon: Summon, combat: CombatState): void {
  (combat.departedSummons ??= []).push({ id: summon.id, hp: summon.hp, maxHp: summon.maxHp });
}

function dismissSummon(summon: Summon, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  log.push({ text: t("combat.summonDismissed", { summon: summon.name }), kind: "info" });
  recordDeparture(summon, combat);
  summon.hp = 0;
  combat.combatants = combat.combatants.filter((c) => !(c.ref.kind === "summon" && c.ref.id === summon.id));
  expireLinkedAllyBuffs(summon, combat, ctx, log);
}

function empowermentBonusFor(owner: Character): { maxHpPercent: number; attackPercent: number } {
  const rankDef = ownPassiveRank(owner);
  return { maxHpPercent: rankDef?.minionMaxHpPercent ?? 0, attackPercent: rankDef?.minionAttackPercent ?? 0 };
}

function resolveRankValue(value: number | [number, number, number] | [number, number, number, number], rank: number): number {
  return Array.isArray(value) ? value[Math.min(value.length - 1, Math.max(0, rank - 1))]! : value;
}

function resolveStatPercent(formula: SummonStatFormula, rank: number): number {
  return resolveRankValue(formula.percent, rank);
}

/** Without the owner's status deltas, so a short buff or debuff isn't frozen into a longer-lived minion. */
function ownerSourceStat(owner: Character, stat: SummonSourceStat): number {
  return owner[stat] - activeStatusCombatStatSum(owner, stat);
}

function computeSummonStat(formula: SummonStatFormula, owner: Character, rank: number, bonusPercent: number): number {
  return formula.base + (resolveStatPercent(formula, rank) / 100) * ownerSourceStat(owner, formula.sourceStat) * (1 + bonusPercent / 100);
}

interface SummonSpawnOptions {
  /** A rank forced by a Gear-upgraded cast, in place of the one the owner's level gives. */
  rank?: number;
  /** A Gear overcharge frozen onto the summon's hit points, attack, magic power and burst. */
  overchargePercent?: number;
  name?: string;
  fromPassive?: boolean;
  logKey?: string;
  castId?: Id;
}

/** Core and per-type limits apply here; count-based eviction belongs to the caller. */
function addSummon(effect: SkillEffect, owner: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[], opts: SummonSpawnOptions = {}): Summon | undefined {
  if (opts.castId !== undefined && opts.castId !== effect.summonCastId && !effect.summonCastIds?.includes(opts.castId)) return undefined;
  const castId = opts.castId ?? rolledSummonCast(effect, owner, combat);
  if (!castId) return undefined;
  if (summonCastUnavailable(owner, castId, ctx)) return undefined;
  const cast = getSummonCast(castId);
  const archetype = getSummonArchetype(cast.archetypeId);
  // A cast is shared by all ranks of its skill, so the rank comes from the caster's level.
  const rank = opts.rank ?? (effectiveSkillRank(getSkill(cast.skillId), owner.level) || 1);
  const { stat } = cast;
  const overcharge = opts.overchargePercent ?? 0;
  const { maxHpPercent, attackPercent } = empowermentBonusFor(owner);
  const maxHp = Math.max(1, Math.round(computeSummonStat(stat.maxHp, owner, rank, maxHpPercent + overcharge)));
  const { onDeath, healTriage } = cast;
  const deathBurst = onDeath
    ? {
        amount: Math.round((resolveRankValue(onDeath.amount, rank) * (100 + overcharge)) / 100),
        offenseMultiplierPercent: Math.round((resolveRankValue(onDeath.offenseMultiplierPercent, rank) * (100 + overcharge)) / 100),
        offensiveStatOverride: ownerSourceStat(owner, onDeath.sourceStat),
        statusEffectId: onDeath.statusEffectId,
        statusEffectChance: resolveRankValue(onDeath.statusEffectChance, rank),
        durationTurns: onDeath.durationTurns,
        ...(onDeath.target ? { target: onDeath.target } : {}),
      }
    : undefined;
  const summon: Summon = {
    id: nextSummonId(owner.id, archetype.id, ctx),
    ownerId: owner.id,
    archetypeId: archetype.id,
    name: opts.name ?? archetype.name,
    hp: maxHp,
    maxHp,
    attack: Math.round(computeSummonStat(stat.attack, owner, rank, attackPercent + overcharge)),
    defense: Math.round(computeSummonStat(stat.defense, owner, rank, 0)),
    magicPower: Math.round(computeSummonStat(stat.magicPower, owner, rank, overcharge)),
    aggro: cast.aggro,
    speed: archetype.speed,
    activeStatusEffects: [],
    actionsTaken: 0,
    maxActions: cast.maxActions,
    ...(cast.coreCost !== undefined ? { coreCost: cast.coreCost } : {}),
    deathBurst,
    ...(healTriage && rank >= healTriage.fromRank ? { healTriage } : {}),
    ...(cast.lifeTurns !== undefined ? { lifeTurnsLeft: cast.lifeTurns } : {}),
    ...(cast.burstsWhenEvicted ? { burstsWhenEvicted: true } : {}),
    ...(opts.fromPassive ? { fromPassive: true } : {}),
  };
  ctx.summons.push(summon);
  combat.combatants.push({ ref: { kind: "summon", id: summon.id }, speed: summon.speed });
  log.push({ text: t(opts.logKey ?? "combat.summonSpawned", { owner: owner.name, summon: summon.name }), kind: "info", ...(effect.animation ? { effect: { targetId: owner.id, sourceId: owner.id, visual: effect.animation } } : {}) });
  return summon;
}

function spawnSummon(effect: SkillEffect, owner: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[], opts: Pick<SummonSpawnOptions, "rank" | "overchargePercent" | "castId"> = {}): Summon | undefined {
  if (opts.castId !== undefined && opts.castId !== effect.summonCastId && !effect.summonCastIds?.includes(opts.castId)) return undefined;
  const castId = opts.castId ?? rolledSummonCast(effect, owner, combat);
  if (!castId) return undefined;
  if (summonCastUnavailable(owner, castId, ctx)) return undefined;
  const cast = getSummonCast(castId);
  const archetype = getSummonArchetype(cast.archetypeId);
  // A passive's clone sits outside both rules: a recast never replaces it and it never fills the cap.
  const owned = ownedSummons(owner.id, ctx).filter((s) => !s.fromPassive);
  if (cast.coreCost !== undefined) return addSummon(effect, owner, combat, ctx, log, opts);
  const sameType = cast.stacksWithSameType ? undefined : owned.find((s) => s.archetypeId === archetype.id);
  const evicted = sameType ?? (owned.length >= maxActiveMinionsFor(owner) ? owned[0] : undefined);
  if (evicted?.burstsWhenEvicted) endSummon(evicted, combat, ctx, log);
  else if (evicted) dismissSummon(evicted, combat, ctx, log);
  return addSummon(effect, owner, combat, ctx, log, opts);
}

/** Bypasses replacement and count limits; Core and per-type limits still apply. */
export function spawnAdditionalSummon(effect: SkillEffect, owner: Character, combat: CombatState, ctx: EngineContext, log: LogEntry[], opts: SummonSpawnOptions = {}): Summon | undefined {
  return addSummon(effect, owner, combat, ctx, log, opts);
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

/** Fires once, right before the summon leaves, off the owner's stat frozen at spawn. */
function triggerSummonDeathBurst(summon: Summon, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const burst = summon.deathBurst;
  if (!burst) return;
  const open = livingTargetableMonsterRefs(combat, ctx).map((r) => getActorByRef(r, ctx) as Monster);
  if (open.length === 0) return;
  const targets = burst.target === "random" ? [ctx.rng.pick(open)] : open;
  // The burst gets its own session.
  runInSession(
    combat,
    summon.ownerId,
    () => {
      log.push({ text: burst.target === "random" ? t("combat.summonDeathBurstOne", { summon: summon.name, target: targets[0]!.name }) : t("combat.summonDeathBurst", { summon: summon.name }), kind: "attack" });
      for (const target of targets) {
        noteBasicAttack(combat, summon, target);
        resolveSkillEffect(
          { kind: "damage", amount: burst.amount, offenseMultiplierPercent: burst.offenseMultiplierPercent },
          summon,
          target,
          { log, offensiveStatOverride: burst.offensiveStatOverride, party: ctx.party, rollDamage: () => ctx.rng.next(), noReflect: true }
        );
        if (burst.statusEffectId && ctx.rng.chance(burst.statusEffectChance)) {
          resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: burst.statusEffectId, durationTurns: burst.durationTurns }, summon, target, { log });
        }
      }
    },
    { snapshot: sessionSnapshot(combat, ctx), bySummon: true, summonActorId: summon.id }
  );
}

/** Idempotent: a finished summon leaves `combat.combatants`, so later sweeps skip it. A dismiss never bursts. */
function expireSummonIfDone(summon: Summon, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  if (summon.actionsTaken < summon.maxActions && summon.hp > 0) return;
  endSummon(summon, combat, ctx, log);
}

/** Ends a summon with its burst: out of actions, out of life, dead, set off or evicted from a full cap. */
function endSummon(summon: Summon, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  noteAffected(combat, summon);
  // A deathBurst's own line announces the departure.
  if (!summon.deathBurst) log.push({ text: t("combat.summonExpired", { summon: summon.name }), kind: "info" });
  triggerSummonDeathBurst(summon, combat, ctx, log);
  combat.combatants = combat.combatants.filter((c) => !(c.ref.kind === "summon" && c.ref.id === summon.id));
  // Without hp 0, ownedSummons keeps counting an action-expired summon toward the minion cap.
  recordDeparture(summon, combat);
  summon.hp = 0;
  expireLinkedAllyBuffs(summon, combat, ctx, log);
}

/** Zeroes every summon still alive, or it would linger in `ctx.summons` and count in `ownedSummons`. No deathBurst. */
export function dismissSummonsAtCombatEnd(ctx: EngineContext): void {
  for (const summon of ctx.summons) {
    if (summon.hp > 0) summon.hp = 0;
  }
}

/** At the end of a round every living summon with a life counter loses one turn of it; at none left it ends with its burst. */
function tickSummonLife(combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  for (const summon of ctx.summons) {
    if (summon.hp <= 0 || summon.lifeTurnsLeft === undefined) continue;
    summon.lifeTurnsLeft -= 1;
    if (summon.lifeTurnsLeft <= 0) endSummon(summon, combat, ctx, log);
  }
}

function pruneDeadSummons(combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  for (const c of combat.combatants) {
    if (c.ref.kind !== "summon") continue;
    const summon = ctx.summons.find((s) => s.id === c.ref.id);
    if (summon) expireSummonIfDone(summon, combat, ctx, log);
  }
  dismissOrphanedMonsterSummons(combat, ctx, log);
}

/**
 * Spawns up to `effect.count` of the named normal archetype next to the summoner, scaled to the
 * current floor depth, stopping at the cap on adds it already has alive. The add takes its first
 * turn next round (this round's turn queue was built before it existed). Its id is derived from
 * the summoner's: `spawnMonster`'s counter restarts after a save is loaded, so a counter id could
 * collide with a monster the floor already holds.
 */
function spawnMonsterSummons(effect: SkillEffect, summoner: Monster, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const alive = livingMonsterRefs(combat, ctx).filter((r) => (getActorByRef(r, ctx) as Monster).summonerId === summoner.id);
  const count = Math.min(effect.count ?? 1, BALANCE.combat.maxSummonedMonsters - alive.length);
  for (let i = 0; i < count; i++) {
    const add = spawnMonster(effect.monsterArchetypeId!, ctx.floorDepth ?? 1);
    add.id = `${add.archetypeId}-${summoner.id}-${ctx.monsters.filter((m) => m.summonerId === summoner.id).length + 1}`;
    add.summonerId = summoner.id;
    add.expReward = 0;
    ctx.monsters.push(add);
    combat.combatants.push({ ref: { kind: "monster", id: add.id }, speed: add.speed });
    log.push({ text: t("combat.monsterSummoned", { actor: summoner.name, summon: add.name }), kind: "info", ...(i === 0 && effect.animation ? { effect: { targetId: summoner.id, sourceId: summoner.id, visual: effect.animation } } : {}) });
  }
}

/** A summoned monster does not outlive the monster that called it, so killing the summoner always ends the fight. */
export function dismissOrphanedMonsterSummons(combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  for (const ref of livingMonsterRefs(combat, ctx)) {
    const add = getActorByRef(ref, ctx) as Monster;
    if (add.summonerId === undefined) continue;
    const summoner = ctx.monsters.find((m) => m.id === add.summonerId);
    if (summoner && isActorAlive(summoner)) continue;
    add.hp = 0;
    log.push({ text: t("combat.summonedMonsterFalls", { summon: add.name, actor: summoner?.name ?? "" }), kind: "death" });
  }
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

function runSummonTurn(ref: CombatantRef, combat: CombatState, ctx: EngineContext): void {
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
  } else {
    const enemies = livingTargetableMonsterRefs(combat, ctx);
    if (enemies.length === 0) return;
    const target = getActorByRef(ctx.rng.pick(enemies), ctx) as Monster;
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

/** Each status on `source` with `onLandedHitSourceStatus` gives the actor that applied it the follow-up status, if that actor is alive. */
function applyLandedHitFollowUps(source: Character, ctx: EngineContext, log: LogEntry[]): void {
  for (const active of [...source.activeStatusEffects]) {
    const followUp = getStatusEffect(active.statusEffectId).onLandedHitSourceStatus;
    if (!followUp || !active.sourceId) continue;
    const giver = ctx.party.find((c) => c.id === active.sourceId);
    if (giver && isActorAlive(giver)) applyStatusEffectToActor(giver, followUp.statusEffectId, followUp.durationTurns, { log });
  }
}

/** Each status on `target` with `buffsAttackerOnHit` rolls its chance to buff `source`, unless `source` applied it. */
function applyAttackerBuffsOnHit(source: Character, target: Actor, ctx: EngineContext, log: LogEntry[]): void {
  for (const active of [...target.activeStatusEffects]) {
    const buff = getStatusEffect(active.statusEffectId).buffsAttackerOnHit;
    if (!buff || active.sourceId === source.id || !ctx.rng.chance(buff.chance)) continue;
    applyStatusEffectToActor(source, buff.statusEffectId, buff.durationTurns, { log });
  }
}

export function applyMonsterHitFear(source: Actor, target: Actor, combat: CombatState, ctx: EngineContext): void {
  drainPartyResourceOnHit(target, source, combat, ctx);
  if (isCharacter(target) && isMonster(source) && applyHitFear(target, ctx.floorDepth ?? 1, ctx.faith ?? BALANCE.faith.initial, (c, gain) => absorbFearGain(c, gain, combat, ctx)) !== 0) noteFearChange(combat, target);
}

/** Picks the family level a landed `rankWeights` status applies at; `assertRankWeights` vouches that every weighted level exists. */
function rollStatusLevel(effect: SkillEffect, ctx: EngineContext): SkillEffect {
  const weights = effect.rankWeights;
  if (effect.kind !== "applyStatusEffect" || !weights?.length || !effect.statusEffectId) return effect;
  const levels = weights.map((_, index) => index + 1).filter((level) => weights[level - 1]! > 0);
  const level = ctx.rng.weightedPick(levels, (lvl) => weights[lvl - 1]!);
  return { ...effect, statusEffectId: statusAtRankLevel(effect.statusEffectId, level)!.id, rankWeights: undefined };
}

/** What one cast's phases share: what was settled before any effect resolved, and what they found out. */
interface Cast {
  skill: SkillDefinition;
  source: Actor;
  combat: CombatState;
  ctx: EngineContext;
  log: LogEntry[];
  hasBonus: boolean;
  stealthBreak: { guaranteedCrit: boolean; damageBonusPercent: number };
  /** Undefined for a skill with no `coinFlip`. */
  coinWon: boolean | undefined;
  casterLowHp: boolean;
  /** Percent the source's party resource adds to its damage, heals and the statuses it applies. */
  powerPercent: number;
  /** A Gear-upgraded cast: the rank its summons spawn at and the overcharge they carry. */
  upgrade?: Pick<UpgradedSkill, "rank" | "overchargePercent">;
  /** The shape picked for a `shiftForm` effect. */
  formId?: Id;
  summonCastId?: Id;
  deathSaveUsedAtStart: boolean;
  extraEnemies: number;
  /** Damage reaching the opposing side marks every opposing target as attacked, whatever its own effects. */
  skillDealsDamage: boolean;
  allowStackBurst: boolean;
  landedDamageHit: boolean;
  bonusEffectLanded: boolean;
  brokeStealthThisCast: boolean;
  attackerBuffRolledOn: Set<Actor>;
  spawnedSummon?: Summon;
}

/** An effect with its own `target`, and every effect that lands on the caster's side by nature, resolves against its own population instead of the skill's targets. */
function hasOwnPopulation(e: SkillEffect, skill: SkillDefinition): boolean {
  return e.kind === "summon" || e.kind === "summonMonster" || e.kind === "commandSummons" || e.kind === "throwDice" || e.kind === "shiftForm" || e.kind === "overlayForm" || e.kind === "placeFieldStatus" || (e.target !== undefined && e.target !== skill.target);
}

/**
 * A party-side caster can fall mid-cast to damage turned back on it (riposte); the cast stops
 * there. Monsters are exempt: Self-Destruct's self-hit resolves before its area hit by design.
 */
function casterFell(cast: Cast): boolean {
  return isInert(cast.source) || (isPlayerSide(cast.source) && (!isActorAlive(cast.source) || (isCharacter(cast.source) && !cast.deathSaveUsedAtStart && cast.source.deathSaveUsed === true)));
}

export function applySkillEffects(
  skill: SkillDefinition,
  source: Actor,
  targets: Actor[],
  combat: CombatState,
  ctx: EngineContext,
  log: LogEntry[],
  options: { noStackBurst?: boolean; upgrade?: Pick<UpgradedSkill, "rank" | "overchargePercent">; formId?: Id; summonCastId?: Id } = {}
): Summon | undefined {
  if (isInert(source)) return undefined;
  const hasBonus = hasConditionalBonusStatus(skill, source);
  const breakStatus = findBreakBonusStatus(source);
  const breakDef = breakStatus ? getStatusEffect(breakStatus.statusEffectId) : undefined;
  const thresholdStatusActive = !skill.isBuff && syncPassiveThresholdStatus(source, log);
  const stealthBreak = {
    guaranteedCrit: skill.slot === 0 && !skill.fromItem ? (breakDef?.breakBonus?.basicAttackGuaranteedCrit ?? false) : false,
    damageBonusPercent: skill.slot !== 0 ? (breakDef?.breakBonus?.skillDamageBonusPercent ?? 0) : 0,
  };
  // One roll for the whole cast, before any target is hit.
  const coinWon = skill.coinFlip ? ctx.rng.chance(coinFlipWinChance(skill, source)) : undefined;
  const casterLowHp = skill.casterHpBelowBonus !== undefined && source.hp / source.maxHp < skill.casterHpBelowBonus.hpPercentThreshold / 100;
  // `appliesToRelation` names a board side ("ally" = the player's side), not one relative to the caster.
  const skillDealsDamage = (skill.effects ?? []).some((e) => e.kind === "damage" && (!e.appliesToRelation || (e.appliesToRelation === "ally") !== isPlayerSide(source)));
  const cast: Cast = {
    skill,
    source,
    combat,
    ctx,
    log,
    hasBonus,
    stealthBreak,
    coinWon,
    casterLowHp,
    powerPercent: partyResourcePowerPercent(source, skill, combat, ctx) + (options.upgrade?.overchargePercent ?? 0),
    upgrade: options.upgrade,
    formId: options.formId,
    summonCastId: options.summonCastId,
    deathSaveUsedAtStart: isCharacter(source) && source.deathSaveUsed === true,
    extraEnemies: isPlayerSide(source) && skill.effects?.some((e) => e.scalesWithEnemyCount)
      ? Math.max(0, livingTargetableMonsterRefs(combat, ctx).length - 1)
      : 0,
    skillDealsDamage,
    allowStackBurst: !options.noStackBurst,
    landedDamageHit: false,
    bonusEffectLanded: false,
    brokeStealthThisCast: false,
    attackerBuffRolledOn: new Set(),
  };
  castOwnPopulationEffects(cast);
  for (const target of targets) {
    if (casterFell(cast) || (isPlayerSide(source) && isInert(target))) break;
    castOnTarget(cast, target);
  }
  const mainTarget = targets[0];
  if (mainTarget && !casterFell(cast) && (skill.effects ?? []).some((e) => e.target === "randomOtherEnemy")) {
    const sourceRef: CombatantRef = isCharacter(source) ? { kind: "character", id: source.id } : isSummon(source) ? { kind: "summon", id: source.id } : { kind: "monster", id: source.id };
    const others = (autoResolveTargets("allEnemies", sourceRef, combat, ctx) ?? []).map((r) => getActorByRef(r, ctx)).filter((a) => a !== mainTarget);
    const extraTarget = others.length > 0 ? ctx.rng.pick(others) : isActorAlive(mainTarget) ? mainTarget : undefined;
    if (extraTarget) castOnTarget(cast, extraTarget, true);
  }
  if (!casterFell(cast) && (skill.effects ?? []).some((e) => e.kind === "detonateDevices")) detonateDevices(cast);
  finishCast(cast, breakStatus, thresholdStatusActive);
  return cast.spawnedSummon;
}

function placedBombs(sourceId: Id, combat: CombatState, ctx: EngineContext): { bearer: Actor; active: ActiveStatusEffect }[] {
  return combat.combatants.flatMap(({ ref }) => {
    const bearer = getActorByRef(ref, ctx);
    return bearer.activeStatusEffects.filter((s) => getStatusEffect(s.statusEffectId).detonation && s.sourceId === sourceId).map((active) => ({ bearer, active }));
  });
}

/** What is out now, not a prediction of which devices will survive to the cast. */
export function deployedDeviceCounts(sourceId: Id, combat: CombatState, ctx: EngineContext): { bombs: number; mines: number; automata: number } {
  return {
    bombs: placedBombs(sourceId, combat, ctx).length,
    mines: laidMines(sourceId, combat).length,
    automata: ownedSummons(sourceId, ctx).filter((summon) => summon.deathBurst).length,
  };
}

/**
 * Sets off everything the caster has out, in a fixed order: each bearer's bombs as one volley, its mines
 * (a random enemy steps on them) as one volley, then its summons that carry a burst. Runs after the skill's per-target effects.
 */
function detonateDevices(cast: Cast): void {
  const { source, combat, ctx, log } = cast;
  for (const { bearer, active } of placedBombs(source.id, combat, ctx)) detonateStatus(bearer, active, combat, ctx, log);
  detonateMine(source.id, undefined, combat, ctx, log);
  for (const summon of ownedSummons(source.id, ctx)) {
    if (summon.deathBurst && summon.hp > 0) endSummon(summon, combat, ctx, log);
  }
  afterDeaths(combat, ctx);
}

/** Puts on the picked shape and its timed buff. */
function shiftForm(effect: SkillEffect, caster: Character, pick: Id | undefined, log: LogEntry[]): void {
  const choice = effect.formChoices?.find((c) => c.formId === pick);
  if (!choice) return;
  wearShape(caster, choice.formId, log);
  applyStatusEffectToActor(caster, choice.buffStatusId, choice.buffDurationTurns, { log });
}

/** Runs first, in array order, so a `summon` effect's minion exists for a later `linksToCasterSummon` effect. */
function castOwnPopulationEffects(cast: Cast): void {
  const { skill, source, combat, ctx, log, skillDealsDamage } = cast;
  const overrideEffects = (skill.effects ?? []).filter((e) => hasOwnPopulation(e, skill));
  if (overrideEffects.length === 0) return;
  let spawnedSummonId: Id | undefined;
  const sourceRef: CombatantRef = isCharacter(source)
    ? { kind: "character", id: source.id }
    : isSummon(source)
      ? { kind: "summon", id: source.id }
      : { kind: "monster", id: source.id };
  for (const effect of overrideEffects) {
    // A Command cast is resolved as the minion skill it orders (`commandedSkill`); the marker effect itself does nothing.
    if (effect.kind === "commandSummons" || effect.kind === "detonateDevices" || effect.target === "randomOtherEnemy") continue;
    if (effect.kind === "shiftForm") {
      if (isCharacter(source)) shiftForm(effect, source, cast.formId, log);
      continue;
    }
    if (effect.kind === "overlayForm") {
      if (isCharacter(source)) wearOverlay(source, effect.formId!, effect.durationTurns!, log, effect.animation);
      continue;
    }
    if (effect.kind === "placeFieldStatus") {
      placeFieldStatus(effect, source, combat, ctx, log, 100 + cast.powerPercent);
      continue;
    }
    if (effect.kind === "throwDice") {
      if (isCharacter(source) && throwDice(effect, skill, source, combat, ctx, log)) cast.landedDamageHit = true;
      continue;
    }
    if (effect.kind === "summonMonster") {
      if (isMonster(source)) spawnMonsterSummons(effect, source, combat, ctx, log);
      continue;
    }
    const overrideTarget = effect.kind === "summon" ? (effect.target ?? "self") : effect.target!;
    const overrideTargets = (autoResolveTargets(overrideTarget, sourceRef, combat, ctx) ?? []).map((r) => getActorByRef(r, ctx));
    for (const resolved of overrideTargets) {
      if (isPlayerSide(source) && isInert(resolved)) continue;
      if (effect.kind === "summon") {
        if (isCharacter(source)) {
          cast.spawnedSummon = spawnSummon(effect, source, combat, ctx, log, { castId: cast.summonCastId, ...(cast.upgrade ? { rank: cast.upgrade.rank, overchargePercent: cast.upgrade.overchargePercent } : {}) });
          spawnedSummonId = cast.spawnedSummon?.id;
        }
        continue;
      }
      if (effect.excludesSummonTargets && isSummon(resolved)) continue;
      noteSkillTarget(combat, source, resolved, [effect], skillDealsDamage);
      const overrideEnemyFacing = isPlayerSide(source) !== isPlayerSide(resolved);
      if (overrideEnemyFacing && !skill.isUltimate && !skill.alwaysHits && !rollsAlwaysHit(source, overrideEnemyFacing, ctx) && !rollHits(source, () => ctx.rng.next())) {
        noteMiss(combat, resolved);
        continue;
      }
      const resistRoll = rollDebuffResist(effect, resolved, overrideEnemyFacing, ctx, log);
      if (resistRoll === null ? effect.chance !== undefined && !ctx.rng.chance(effect.chance) : resistRoll !== "landed") continue;
      resolveOneDamageEffect(
        scaleDamageAndHeal(rollStatusLevel(effect, ctx), 1 + cast.powerPercent / 100),
        skill,
        source,
        resolved,
        ctx,
        log,
        { guaranteedCrit: false, damageBonusPercent: 0 },
        { linkedSummonId: effect.linksToCasterSummon ? spawnedSummonId : undefined, combat, potencyPercent: 100 + cast.powerPercent }
      );
    }
  }
}

/** The skill's remaining effects against one of its targets (or, with `randomOther`, only its `randomOtherEnemy` effects against the target picked for them): accuracy and dodge once, then each effect in order. */
function castOnTarget(cast: Cast, target: Actor, randomOther = false): void {
  if (isPlayerSide(cast.source) && isInert(target)) return;
  const { skill, source, combat, ctx, log, hasBonus, stealthBreak, coinWon, casterLowHp, skillDealsDamage } = cast;
  const isEnemyFacing = isPlayerSide(source) !== isPlayerSide(target);
  const activeEffects = (skill.effects ?? []).filter((e) => (randomOther ? e.target === "randomOtherEnemy" : !hasOwnPopulation(e, skill))).flatMap<{ effect: SkillEffect; linkedStatus: boolean; extraChance?: number; rangeFollowup?: boolean }>((effect) => {
    if (effect.kind === "damage" && effect.onHitStatus && effect.hitCountRange) return [{ effect, linkedStatus: false }];
    if (effect.kind !== "damage" || (effect.hitCount === undefined && !effect.onHitStatus)) return [{ effect, linkedStatus: false }];
    const { hitCount = 1, onHitStatus, ...hit } = effect;
    if (onHitStatus && hit.extraHitChance) {
      const { extraHitChance, ...single } = hit;
      const status: SkillEffect = { kind: "applyStatusEffect", ...onHitStatus, target: hit.target };
      return Array.from({ length: hitCount }, () => [
        { effect: single, linkedStatus: false },
        { effect: status, linkedStatus: true },
        { effect: { ...single, chance: undefined }, linkedStatus: false, extraChance: extraHitChance },
        { effect: status, linkedStatus: true },
      ]).flat();
    }
    return Array.from({ length: hitCount }, () => [{ effect: hit, linkedStatus: false }, ...(onHitStatus ? [{ effect: { kind: "applyStatusEffect" as const, ...onHitStatus, target: hit.target }, linkedStatus: true }] : [])]).flat();
  });
  // Before the accuracy roll: a missed or dodged target is still the one the action was aimed at.
  noteSkillTarget(
    combat,
    source,
    target,
    activeEffects.map(({ effect }) => effect).filter((e) => !e.appliesToRelation || (e.appliesToRelation === "ally") === isPlayerSide(target)),
    skillDealsDamage
  );
  if (isEnemyFacing && !skill.isUltimate && !skill.alwaysHits && !rollsAlwaysHit(source, isEnemyFacing, ctx) && !rollHits(source, () => ctx.rng.next())) {
    noteMiss(combat, target);
    log.push({ text: t("combat.missedFear", { source: sourceName(source), target: target.name }), kind: "info" });
    return;
  }
  if (isEnemyFacing && !skill.alwaysHits && isCharacter(target) && activeEffects.some(({ effect }) => effect.kind === "damage") && rollDodge(target, ctx.rng)) {
    noteMiss(combat, target);
    log.push({ text: t("combat.dodge", { target: target.name, actor: sourceName(source) }), kind: "info" });
    return;
  }

  // A target that threw off a status and took nothing else from the action counts as missed.
  let resisted = false;
  let landed = false;
  let hitLanded = false;
  let previousHitHpFraction = 0;
  for (let effectIndex = 0; effectIndex < activeEffects.length; effectIndex++) {
    const { effect, linkedStatus, extraChance, rangeFollowup } = activeEffects[effectIndex]!;
    if (linkedStatus && !hitLanded) continue;
    if (extraChance !== undefined && (!hitLanded || casterFell(cast) || !ctx.rng.chance(extraChance))) { hitLanded = false; continue; }
    if (effect.kind === "damage") hitLanded = false;
    if (casterFell(cast) || (isPlayerSide(source) && isInert(target))) break;
    if (effect.excludesCaster && target === source) continue;
    if (effect.excludesSummonTargets && isSummon(target)) continue;
    if (coinWon === false && effect.kind === "damage") continue;
    if (effect.appliesToRelation) {
      const targetIsAlly = isPlayerSide(target);
      if ((effect.appliesToRelation === "ally") !== targetIsAlly) continue;
    }
    // A target felled by an earlier effect of this cast takes nothing more from it, statuses included.
    if (!isActorAlive(target) && extraChance === undefined && !rangeFollowup) continue;
    const resistRoll = rollDebuffResist(effect, target, isEnemyFacing, ctx, log);
    if (resistRoll === "resisted") resisted = true;
    if (resistRoll === null ? effect.chance !== undefined && !rollsAlwaysHit(source, isEnemyFacing, ctx) && !ctx.rng.chance(effect.chance) : resistRoll !== "landed") continue;
    if (effect.kind === "damage" && effect.requiresTargetStatusId && !target.activeStatusEffects.some((status) => status.statusEffectId === effect.requiresTargetStatusId)) continue;
    if (effect.kind === "damage" && effect.onHitStatus && effect.hitCountRange) {
      const { hitCountRange, onHitStatus, extraHitChance, damageRollFaces, ...damage } = effect;
      let hit = damage;
      if (damageRollFaces?.length) {
        const face = ctx.rng.pick(damageRollFaces);
        log.push({ text: t("combat.diceRolled", { actor: sourceName(source), face: damageRollFaces.indexOf(face) + 1 }), kind: "info" });
        hit = { ...damage, offenseMultiplierPercent: Math.round(((damage.offenseMultiplierPercent ?? 100) * face) / 100) };
      }
      const count = ctx.rng.int(hitCountRange.min, hitCountRange.max);
      const status: SkillEffect = { kind: "applyStatusEffect", ...onHitStatus, target: hit.target };
      const hits = Array.from({ length: count }, (_, index) => [
        { effect: { ...hit, chance: undefined }, linkedStatus: false, rangeFollowup: index > 0 },
        { effect: status, linkedStatus: true },
        ...(extraHitChance ? [{ effect: { ...hit, chance: undefined }, linkedStatus: false, extraChance: extraHitChance }, { effect: status, linkedStatus: true }] : []),
      ]).flat();
      activeEffects.splice(effectIndex + 1, 0, ...hits);
      continue;
    }
    if (effect.kind === "damage") hitLanded = true;
    landed = true;
    let rolledEffect = effect;
    if (effect.kind === "damage") {
      let offense = effect.offenseMultiplierPercent ?? 100;
      if (effect.damageRollFaces?.length) {
        const face = ctx.rng.pick(effect.damageRollFaces);
        log.push({ text: t("combat.diceRolled", { actor: sourceName(source), face: effect.damageRollFaces.indexOf(face) + 1 }), kind: "info" });
        offense = Math.round((offense * face) / 100);
      }
      if (casterLowHp) offense += skill.casterHpBelowBonus!.offenseMultiplierPercentBonus;
      let damageScale = 1;
      if (effect.scalesWithEnemyCount && isPlayerSide(source)) {
        const { percentPerExtraEnemy, maxPercent } = effect.scalesWithEnemyCount;
        damageScale *= 1 + Math.min(maxPercent, percentPerExtraEnemy * cast.extraEnemies) / 100;
      }
      if (effect.summonedMonsterDamagePercent !== undefined && isMonster(target) && target.summonerId) damageScale *= effect.summonedMonsterDamagePercent / 100;
      const lifestealPercent = casterLowHp && skill.casterHpBelowBonus!.lifestealPercent ? (effect.lifestealPercent ?? 0) + skill.casterHpBelowBonus!.lifestealPercent : effect.lifestealPercent;
      rolledEffect = scaleDamageAndHeal({ ...effect, offenseMultiplierPercent: offense, lifestealPercent, damageRollFaces: undefined }, damageScale);
    }
    if (effect.kind === "applyStatusEffect") {
      let statusEffect = effect;
      if (effect.statusByTargetRole) {
        if (!isCharacter(target)) continue;
        statusEffect = { ...effect, statusEffectId: effect.statusByTargetRole[effectiveCombatRole(target)] };
      }
      rolledEffect = rollStatusLevel(statusEffect, ctx);
    }
    const finalEffect = scaleDamageAndHeal(applyConditionalBonus(skill, skill.isUltimate ? scaleEffectForUltimate(rolledEffect, source) : rolledEffect, hasBonus), 1 + cast.powerPercent / 100);

    if (finalEffect.kind === "applyStatusEffect" && finalEffect.stackCount) {
      applyStacks(finalEffect, skill, source, target, combat, ctx, log);
      continue;
    }
    const hitCount = finalEffect.kind === "damage" && finalEffect.hitCountRange ? ctx.rng.int(finalEffect.hitCountRange.min, finalEffect.hitCountRange.max) : 1;
    const fearBefore = isCharacter(target) ? target.survival.fear : 0;
    // Hits after the target falls are shown, not dealt, and test execute against the HP share before the felling hit.
    let hpFraction = (extraChance !== undefined || rangeFollowup) && !isActorAlive(target) ? previousHitHpFraction : target.hp / target.maxHp;
    if (effect.kind === "damage" && isActorAlive(target)) previousHitHpFraction = hpFraction;
    const swing = (): void => {
      const fallen = !isActorAlive(target);
      if (!fallen) hpFraction = target.hp / target.maxHp;
      const sourceHpBefore = source.hp;
      const absorbed = { total: 0 };
      const appliedAmount = resolveOneDamageEffect(finalEffect, skill, source, target, ctx, log, stealthBreak, { unapplied: fallen, executeHpFraction: hpFraction, combat, potencyPercent: 100 + cast.powerPercent, absorbed });
      if (finalEffect.kind !== "damage" || fallen) return;
      for (const hook of combatHooks) hook.onHit?.(source, target, log);
      if (isCharacter(source)) {
        cast.landedDamageHit = true;
        if (hasBonus) cast.bonusEffectLanded = true;
      }
      if (appliedAmount <= 0) return;
      for (const hook of combatHooks) withRecoveryVisual(source, log, () => hook.onDamageDealt?.(source, target, appliedAmount - absorbed.total, ctx, log));
      applyMonsterHitFear(source, target, combat, ctx);
      if (isMonster(source)) onStruckByMonster(target, source, combat, ctx);
      if (isCharacter(source) && !skill.fromItem && !cast.attackerBuffRolledOn.has(target)) {
        cast.attackerBuffRolledOn.add(target);
        applyAttackerBuffsOnHit(source, target, ctx, log);
      }
      if (source !== target && source.hp > sourceHpBefore) noteLifesteal(combat, source);
      if (finalEffect.lifestealPercent && finalEffect.lifestealPartySharePercent && isCharacter(source)) {
        shareLifesteal(source, Math.round(((appliedAmount - absorbed.total) * finalEffect.lifestealPercent) / 100), finalEffect.lifestealPartySharePercent, combat, ctx, log);
      }
      if (!isActorAlive(target)) {
        for (const hook of combatHooks) withRecoveryVisual(source, log, () => hook.onKill?.(source, target, log));
      }
    };
    for (let hit = 0; hit < hitCount; hit++) {
      if (casterFell(cast) || (isPlayerSide(source) && isInert(target))) break;
      swing();
      if (finalEffect.kind === "damage") {
        cast.brokeStealthThisCast = true;
        if (finalEffect.extraHitChance && ctx.rng.chance(finalEffect.extraHitChance) && !casterFell(cast)) swing();
      }
    }
    if (finalEffect.kind === "modifyStat" && isCharacter(target) && target.survival.fear !== fearBefore) noteFearChange(combat, target);
  }
  if (resisted && !landed) noteResisted(combat, target);
  if (cast.allowStackBurst && landed && isCharacter(source) && !casterFell(cast)) stackBurst(source, target, combat, ctx, log);
}

/** What a finished cast sets off on its caster: a spent stealth, on-hit splash, passive follow-ups and a lost coin flip. */
function finishCast(cast: Cast, breakStatus: ReturnType<typeof findBreakBonusStatus>, thresholdStatusActive: boolean): void {
  const { skill, source, combat, ctx, log, coinWon } = cast;
  if (breakStatus && cast.brokeStealthThisCast) expireStatusEffect(source, breakStatus, { log });
  if (cast.landedDamageHit && isCharacter(source) && !casterFell(cast)) applyOnHitAoeDamage(source, combat, ctx, log);
  if (cast.landedDamageHit && isCharacter(source) && thresholdStatusActive && !casterFell(cast)) {
    const selfDamage = Math.round(source.maxHp * ((getClass(source.classId).passiveSkill.selfDamagePerHitMaxHPPercent ?? 0) / 100));
    source.hp = Math.max(1, source.hp - selfDamage);
  }
  if (cast.landedDamageHit && isCharacter(source) && !casterFell(cast)) passiveSecondCloneProc(source, combat, ctx, log);
  if (cast.landedDamageHit && isCharacter(source) && !casterFell(cast)) applyLandedHitFollowUps(source, ctx, log);
  if (cast.landedDamageHit && isCharacter(source) && skill.slot === 0 && !skill.fromItem && !cast.upgrade && !casterFell(cast)
    && formStrikeOf(source)?.grantsRankTokens !== false
    && getClass(source.classId).skills.some((s) => s.id === skill.id)) {
    const tokens = getClass(source.classId).passiveSkill.rankTokens;
    const chance = ownPassiveRank(source)?.bonusRankTokenChancePercent ?? 0;
    if (tokens) gainRankTokens(source, tokens.gainOnBasicAttackHit + (chance > 0 && ctx.rng.chance(chance / 100) ? 1 : 0), log);
  }
  if (coinWon === false && !casterFell(cast)) {
    log.push({ text: t("combat.coinFlipLost", { actor: sourceName(source), skill: skill.name }), kind: "info" });
    for (const lose of skill.coinFlip!.loseSelfStatuses ?? []) {
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: lose.statusEffectId, durationTurns: lose.durationTurns }, source, source, { log });
    }
    if (skill.coinFlip!.resetCooldownOnLose && isCharacter(source)) source.cooldownsRemaining[skill.id] = 0;
  }
  consumeConditionalBonusStatus(skill, source, cast.bonusEffectLanded);
}

/** Every other living party member heals `percent` of the lifesteal `drawn` by the caster's hit. */
function shareLifesteal(caster: Character, drawn: number, percent: number, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const amount = Math.round((drawn * percent) / 100);
  if (amount <= 0) return;
  for (const ally of ctx.party) {
    if (ally === caster || !ally.isAlive || isInert(ally)) continue;
    const before = ally.hp;
    ally.hp = Math.min(ally.maxHp, ally.hp + amount);
    if (ally.hp === before) continue;
    log.push({ text: t("combat.lifestealShared", { target: ally.name, amount: ally.hp - before, caster: caster.name }), kind: "heal", effect: { targetId: ally.id, sourceId: caster.id, visual: COMBAT_FX.outcomes.heal } });
    noteAffected(combat, ally);
  }
}

function sourceName(source: Actor): string {
  return source.name;
}

export function isCombatOver(combat: CombatState, ctx: EngineContext): boolean {
  return livingCharacterRefs(combat, ctx).length === 0 || livingMonsterRefs(combat, ctx).length === 0;
}

function finalizeRound(combat: CombatState, ctx: EngineContext): void {
  if (livingCharacterRefs(combat, ctx).length === 0) {
    combat.phase = "over";
    combat.outcome = "defeat";
    combat.log.push({ text: t("combat.partyWiped"), kind: "death" });
    return;
  }
  if (livingMonsterRefs(combat, ctx).length === 0) {
    combat.phase = "over";
    combat.outcome = "victory";
    const hasEliteOrBoss = combat.combatants.some((c) => c.ref.kind === "monster" && (getActorByRef(c.ref, ctx) as Monster).tier !== "normal");
    runFearSession(combat, ctx, () => applyVictoryFearRelief(ctx.party, hasEliteOrBoss, combat.roundNumber));
    combat.log.push({ text: t("combat.roomCleared"), kind: "info" });
    return;
  }
  combat.roundNumber += 1;
  combat.queuedActions = [];
  delete combat.heldChannelIds;
  combat.phase = "command";
  rollSummonPools(combat, ctx);
}
