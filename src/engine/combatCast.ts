import { periodicSkillOutputBonus } from "./combatHits";
import { dieSides, dropFace, rollDie, turnFace } from "./dice";
import type { ArtifactResolution } from "./combatHits";
import type { ArtifactRecovery, Character, CombatantRef, CombatState, Id, LogEntry, Monster, SkillDefinition, SkillEffect, Summon, DiceCommand, FaceStat } from "../types";
import { effectiveCombatRole, getClass, getEffectiveSkill, getSkill, ownPassiveRank, passiveRankDef, type UpgradedSkill } from "../data/classes";
import { formStrikeOf } from "../data/forms";
import { resolveDuration, wearOverlay, wearShape } from "./forms";
import { getStatusEffect, isInert, statusDisplayName, statusSatisfiesRequirement } from "../data/statusEffects";
import { BALANCE } from "../data/balanceConfig";
import { artifactStackCap, rollDodge } from "./artifacts";
import { t } from "../data/strings";
import { combatHooks, type HitCast } from "./combatHooks";
import { partyResourcePowerPercent } from "./partyResource";
import { echoDraw, resolveEchoes, spawnBonusClone, type EchoDraw } from "./echo";
import { isReactive, settleFormula } from "./formula";
import { focusDraw, gainFocus, settleFocus, type FocusDraw } from "./focus";
import { isHelpfulStatusEffect } from "./statusRoles";
import { abilityStatusContext, basicAttackRecovery, noteDodge, takeCritReady, noteStatusRoll, certainOnWatched, watchedStatusTurns, forgetFallen, packDamagePercent, ownDamagePercentOn, settleBrokenEnemies, strikeAfterimage, type ActionOutcome, type CastPower, type Received } from "./abilityFight";
import { drawsStatuses, statusBearer } from "./abilityPull";
import { placeWoundGrace, planDamageShare, woundGraceRecipients } from "./protection";
import { noteAffected, noteFearChange, noteLifesteal, noteMiss, noteResisted, noteSkillTarget, sameSideRole } from "./logSession";
import { getReactionVisual } from "../data/combatFx";
import {
  applyStatusEffectToActor,
  burstStatuses,
  expireStatusEffect,
  isActorAlive,
  isCharacter,
  isMonster,
  isPlayerSide,
  isSummon,
  removeStatusStacks,
  resolveSkillEffect,
  rollHits,
  missText,
  type Actor,
  type ResolveContext,
} from "./resolver";
import { autoResolveTargets, getActorByRef, livingMonsterRefs, livingTargetableMonsterRefs, sourceName, type EngineContext } from "./combatRefs";
import { syncConductedAuras, endSummon, ownedSummons, ownedClones, pruneDeadSummons, spawnMonsterSummons, spawnSummon } from "./combatSummons";
import { detonateMine, detonateOneFromFallen, detonateStatus, placedBombs, placeFieldStatus } from "./combatDevices";
import {
  applyAttackerBuffsOnHit,
  applyConditionalBonus,
  applyLandedHitFollowUps,
  applyMonsterHitFear,
  applyOnHitAoeDamage,
  consumeConditionalBonusStatus,
  findBreakBonusStatus,
  gainRankTokens,
  hasConditionalBonusStatus,
  markAttacker,
  onStruckByMonster,
  resolveOneDamageEffect,
  rollDebuffResist,
  withAccuracyBonus,
  rollsAlwaysHit,
  rollStatusLevel,
  scaleDamageAndHeal,
  scaleEffectForUltimate,
  shareLifesteal,
  syncPassiveThresholdStatus,
  throwDice,
  withRecoveryVisual,
} from "./combatHits";

/** What follows anyone falling: dead summons go, a detonating status on the fallen goes off, and a cursed enemy's curse may pass on. */
export function afterDeaths(combat: CombatState, ctx: EngineContext): void {
  pruneDeadSummons(combat, ctx, combat.log);
  syncConductedAuras(ctx);
  ctx.reportArtifactEnemyDeaths?.(combat);
  while (detonateOneFromFallen(combat, ctx, combat.log)) pruneDeadSummons(combat, ctx, combat.log);
  spreadCurseFromFallen(combat, ctx, combat.log);
  for (const { ref } of combat.combatants) {
    if (ref.kind !== "monster") continue;
    const target = getActorByRef(ref, ctx) as Monster;
    const sourceId = target.pendingKillSourceId;
    delete target.pendingKillSourceId;
    if (target.hp > 0 || sourceId === undefined) continue;
    const source = ctx.party.find((c) => c.id === sourceId);
    if (source) gainRankTokens(source, ownPassiveRank(source)?.rankTokensOnKill ?? 0, combat.log);
  }
  settleBrokenEnemies(combat, ctx);
  forgetFallen(combat, ctx.monsters);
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
    if (isActorAlive(fallen) || (isMonster(fallen) && fallen.artifactTerminalDeath)) continue;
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

function rollCastStatus(effect: SkillEffect, source: Actor, ctx: EngineContext): SkillEffect {
  const rolled = rollStatusLevel(effect, ctx);
  if (rolled.kind !== "applyStatusEffect" || !rolled.statusEffectId) return rolled;
  const group = getStatusEffect(rolled.statusEffectId).durationGroup;
  return group ? { ...rolled, durationTurns: resolveDuration(source, group, rolled.durationTurns ?? 1, ctx) } : rolled;
}

/**
 * An `applyStatusEffect` with `stackCount`: one application adds that many stacks. With
 * `overflowDamage`, every stack past the status's `maxStacks` strikes another random enemy instead
 * (never the target itself), at most `maxHitsPerTarget` times each; stacks with nowhere to go are lost.
 * An ultimate's fear scaling applies to the strikes.
 */
function applyStacks(effect: SkillEffect, cast: Cast, target: Actor, onStatusLanded: ResolveContext["onStatusLanded"]): void {
  const { skill, source, combat, ctx, log, observation } = cast;
  const def = getStatusEffect(effect.statusEffectId!);
  const count = ctx.rng.int(effect.stackCount!.min, effect.stackCount!.max);
  const before = target.activeStatusEffects.find((s) => s.statusEffectId === def.id)?.stacks ?? 0;
  const single: SkillEffect = { ...effect, stackCount: undefined, overflowDamage: undefined };
  const artifactFirstTickBonus = periodicSkillOutputBonus(skill, target, observation?.artifactOffense?.skillOutputBonus);
  for (let i = 0; i < count; i++) resolveSkillEffect(single, source, target, { log, isMagic: skill.isMagic, ...observation, artifactFirstTickBonus, ...leftBehind(cast, target),
    onStatusLanded, cancelHostileStatus: ctx.cancelHostileStatus && ((bearer) => ctx.cancelHostileStatus!(bearer, log)) });
  const overflow = effect.overflowDamage;
  const spare = Math.max(0, before + count - (isCharacter(source) ? artifactStackCap(source, def) : def.maxStacks ?? 1));
  if (!overflow || spare === 0) return;
  const hitsOn = new Map<Id, number>();
  for (let i = 0; i < spare; i++) {
    const open = livingTargetableMonsterRefs(combat, ctx).filter((r) => r.id !== target.id && (hitsOn.get(r.id) ?? 0) < overflow.maxHitsPerTarget);
    if (open.length === 0) break;
    const other = getActorByRef(ctx.rng.pick(open), ctx);
    hitsOn.set(other.id, (hitsOn.get(other.id) ?? 0) + 1);
    const strike: SkillEffect = { kind: "damage", amount: overflow.amount, offenseMultiplierPercent: overflow.offenseMultiplierPercent, damageType: effect.damageType ?? "magic" };
    const ultimate = skill.isUltimate ? scaleEffectForUltimate(strike, source) : strike;
    const scaled = scaleDamageAndHeal(ultimate, 1 + (cast.ability?.outputPercent ?? 0) / 100);
    noteSkillTarget(combat, source, other, [scaled], true);
    if (isMonster(other)) {
      cast.reachedMonsters.add(other);
      cast.struckMonsters.add(other);
    }
    resolveOneDamageEffect(scaled, skill, source, other, ctx, log, { guaranteedCrit: cast.critOn(other), damageBonusPercent: 0 }, { observation, combat });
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

/** What one cast's phases share: what was settled before any effect resolved, and what they found out. */
interface Cast {
  /** By status id, the hero each one the statuses' bearer has taken from this cast was aimed at. */
  borne?: Map<Id, Id>;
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
  /** Percent added to the source's damage, heals and the statuses it applies: party resource, overcharge and ability. */
  powerPercent: number;
  /** What the source's ability gives this cast. */
  ability?: CastPower;
  /** The hero's own action: not an item's, a Command's, a pulse's or a free cast's. */
  ownAction: boolean;
  aimedAtEnemy: boolean;
  /** A Gear-upgraded cast: the rank its summons spawn at and the overcharge they carry. */
  upgrade?: Pick<UpgradedSkill, "rank" | "overchargePercent">;
  /** The shape picked for a `shiftForm` effect. */
  formId?: Id;
  summonCastId?: Id;
  extraEnemies: number;
  /** Living monsters beside a monster caster, for `scalesWithAllyCount`. */
  monsterAllies: number;
  /** Damage reaching the opposing side marks every opposing target as attacked, whatever its own effects. */
  skillDealsDamage: boolean;
  allowStackBurst: boolean;
  landedDamageHit: boolean;
  targetedEnemies?: Set<Monster>;
  bonusEffectLanded: boolean;
  brokeStealthThisCast: boolean;
  attackerBuffRolledOn: Set<Actor>;
  hitStatuses: HitCast;
  spawnedSummon?: Summon;
  /** Read before the cast, so every hit draws the same. */
  focus?: FocusDraw;
  killedEnemy: boolean;
  /** The monsters whose accuracy roll this cast passed or that it hit without one. */
  reachedMonsters: Set<Monster>;
  /** The monsters a damaging hit of this cast landed on. */
  struckMonsters: Set<Monster>;
  received?: Received;
  /** Set by a damaging hit of a skill the caster's clones repeat. */
  echo?: EchoDraw;
  observation?: ArtifactResolution;
  graceRecipients: Character[];
  /** Allies an effect of this cast gave something. */
  helped: Set<Character>;
  /** The stat this cast's face turned High, and the die it rolled. */
  face?: FaceStat;
  die?: number;
  diceCommand?: DiceCommand;
  /** Set for a monster's attack. */
  share?: ResolveContext["shareIncomingHit"];
  /** True for the one direct hit that takes the caster's waiting critical. */
  critOn: (target: Actor) => boolean;
  /** A strike an ability adds to a basic attack that landed. */
  addedStrike?: true;
  /** An action done again: its effects resolve, and nothing follows from them. */
  repeated?: true;
}

/** An effect with its own `target`, and every effect that lands on the caster's side by nature, resolves against its own population instead of the skill's targets. */
export function hasOwnPopulation(e: SkillEffect, skill: SkillDefinition): boolean {
  return e.kind === "summon" || e.kind === "summonMonster" || e.kind === "commandSummons" || e.kind === "throwDice" || e.kind === "shiftForm" || e.kind === "overlayForm" || e.kind === "placeFieldStatus" || (e.target !== undefined && e.target !== skill.target);
}

function noteHeroStatus(cast: Cast, effect: SkillEffect, target: Actor, result: "resisted" | ReadonlySet<Id>): void {
  if (isCharacter(target)) noteStatusRoll(target, effect, result, cast.ctx.party, cast.combat);
}

/** Who takes a status aimed at `aimed`; null when the bearer drawing it has had it from this cast already. */
function takerOf(cast: Cast, effect: SkillEffect, aimed: Actor): Actor | null {
  if (effect.kind !== "applyStatusEffect" || !isCharacter(aimed) || isPlayerSide(cast.source)) return aimed;
  const taker = statusBearer(effect, aimed, cast.skill.telegraph === true, cast.ctx.party);
  if (!effect.statusEffectId || !drawsStatuses(taker)) return taker;
  const from = (cast.borne ??= new Map()).get(effect.statusEffectId);
  if (from !== undefined && from !== aimed.id) return null;
  cast.borne.set(effect.statusEffectId, aimed.id);
  return taker;
}

/** Call once a status aimed at `aimed` has had its rolls on `taker`. */
function noteTaken(cast: Cast, aimed: Actor, taker: Actor, landed: ReadonlySet<Id>): void {
  if (taker === aimed) return;
  noteAffected(cast.combat, taker);
  for (const id of landed) cast.log.push({ text: t("combat.takesStatus", { actor: taker.name, status: statusDisplayName(getStatusEffect(id)), target: aimed.name }), kind: "info" });
}

/** Records an ally the effect, past its rolls, gives something. */
function noteHelp(cast: Cast, effect: SkillEffect, target: Actor): void {
  if (!isCharacter(target) || target === cast.source) return;
  const helps = effect.kind === "applyStatusEffect"
    ? [effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? [])].some((id) => id !== undefined && isHelpfulStatusEffect(getStatusEffect(id)))
    : sameSideRole(effect) !== null;
  if (helps) cast.helped.add(target);
}

/** Adds a status that just landed on the main target; one that does not stack is kept once. */
function noteReceived(received: Received, effect: SkillEffect, statusEffectId: Id): void {
  if (![effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? [])].includes(statusEffectId)) return;
  const kept = getStatusEffect(statusEffectId).stackable ? received.statuses : received.statuses.filter((other) => other.statusEffectId !== statusEffectId);
  received.statuses = [...kept, { ...effect, statusEffectId, alsoApplyStatusEffectIds: undefined, healOnApply: effect.healOnApply && statusEffectId === effect.statusEffectId }];
}

/** The status an enemy's reaction puts on ahead of the hit. */
function applyReactionLead(cast: Cast, lead: NonNullable<SkillEffect["onReaction"]>["precededBy"] & {}, target: Actor, received: Received | undefined): void {
  const effect: SkillEffect = { kind: "applyStatusEffect", ...lead };
  resolveSkillEffect(effect, cast.source, target, { ...cast.hitStatuses.applyContext, ...leftBehind(cast, target), log: cast.log, onStatusLanded: received && ((id) => noteReceived(received, effect, id)) });
}

/** What the ability gives this cast against `target`. */
function powerOn(cast: Cast, target?: Actor): CastPower | undefined {
  const { ability, source, combat } = cast;
  if (!ability || !target || !cast.ownAction || !isCharacter(source)) return ability;
  return { ...ability, statusTurns: ability.statusTurns + watchedStatusTurns(source, target, combat) };
}

/** What the ability gives a status applied at the cast's own potency. */
function raisedBy(cast: Cast, target: Actor) {
  const power = powerOn(cast, target);
  return power && abilityStatusContext(power, 100 + cast.powerPercent);
}

/** The same for a status the cast leaves without a potency of its own, which then takes the ability's alone. */
function leftBehind(cast: Cast, target?: Actor) {
  const power = powerOn(cast, target);
  const percent = power?.outputPercent;
  return power && {
    ...abilityStatusContext(power, 100 + power.outputPercent),
    ...(percent ? { potencyPercent: 100 + percent } : {}),
  };
}

/** Fills in what a heal or hit leaves to defaults or adds later, so ability output reaches every part of it. */
function openToOutput(effect: SkillEffect, cast: Cast): SkillEffect {
  const percent = cast.ability?.outputPercent;
  if (!percent || (effect.kind !== "damage" && effect.kind !== "heal")) return effect;
  const scale = (value: number) => value * (1 + percent / 100);
  const { scalesWithStatusStacks: stacks, scalesWithDebuffCount: debuffs, casterMaxHpPercent } = effect;
  return {
    ...effect,
    offenseMultiplierPercent: effect.offenseMultiplierPercent ?? 100,
    ...(stacks ? { scalesWithStatusStacks: { ...stacks, percentPerStack: scale(stacks.percentPerStack) } } : {}),
    ...(debuffs ? { scalesWithDebuffCount: { percentPerDebuff: scale(debuffs.percentPerDebuff) } } : {}),
    ...(casterMaxHpPercent ? { casterMaxHpPercent: scale(casterMaxHpPercent) } : {}),
  };
}

/**
 * A party-side caster can fall mid-cast to damage turned back on it (riposte); the cast stops
 * there. Monsters are exempt: Self-Destruct's self-hit resolves before its area hit by design.
 */
function casterFell(cast: Cast): boolean {
  return isInert(cast.source) || (isPlayerSide(cast.source) && !isActorAlive(cast.source));
}

export function applySkillEffects(
  skill: SkillDefinition,
  source: Actor,
  targets: Actor[],
  combat: CombatState,
  ctx: EngineContext,
  log: LogEntry[],
  options: { noStackBurst?: boolean; observation?: ArtifactResolution; recovery?: ArtifactRecovery; commandedOwnerId?: Id; minion?: Summon; takeDirectDamageBonus?: (ownerId: Id) => number; targetedEnemies?: Set<Monster>; upgrade?: Pick<UpgradedSkill, "rank" | "overchargePercent">; formId?: Id; summonCastId?: Id; diceCommand?: DiceCommand; face?: FaceStat; die?: number; power?: CastPower; addedStrike?: true; repeated?: true; resourcePercent?: number; ownAction?: true; onResolved?: (outcome: ActionOutcome) => void } = {}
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
  // One face and one die for the whole cast, before any target is hit. An added strike or a repeat takes the first one's, unannounced.
  const secondary = options.addedStrike || options.repeated;
  const turnsFace = isCharacter(source) && (!secondary || options.face !== undefined);
  const face = turnsFace ? turnFace(source, skill, options.diceCommand, ctx.rng, secondary ? [] : log, options.face) : undefined;
  const sides = isCharacter(source) && !secondary ? dieSides(skill) : undefined;
  const die = sides ? rollDie(source as Character, skill, sides, options.diceCommand, ctx.rng, log, true) : options.die;
  const coinWon = skill.coinFlip && die !== undefined ? die >= skill.coinFlip.winFromFace : undefined;
  const casterLowHp = skill.casterHpBelowBonus !== undefined && source.hp / source.maxHp < skill.casterHpBelowBonus.hpPercentThreshold / 100;
  // `appliesToRelation` names a board side ("ally" = the player's side), not one relative to the caster.
  const skillDealsDamage = (skill.effects ?? []).some((e) => e.kind === "damage" && (!e.appliesToRelation || (e.appliesToRelation === "ally") !== isPlayerSide(source)));
  const artifactDirectDamageBonusPercent = options.takeDirectDamageBonus && skillDealsDamage
    && targets.some((target) => isActorAlive(target) && isPlayerSide(target) !== isPlayerSide(source))
    ? options.takeDirectDamageBonus(source.id) : undefined;
  const ability = options.power;
  const directDamageBonus = (artifactDirectDamageBonusPercent ?? 0) + (ability?.directDamagePercent ?? 0);
  const plan = isMonster(source) && skillDealsDamage ? planDamageShare(source, targets, ctx.party, combat, ctx.rng) : undefined;
  // Only a hit of the hero's own action takes a waiting critical: not an item's, a Command's or a free cast's.
  const critHolder = options.ownAction && isCharacter(source) ? source : undefined;
  // Whose hits these are for the bonus against a target, which is fixed here for each enemy: a Command's are the minion's.
  const striker = options.minion ?? (options.ownAction || isSummon(source) ? source : undefined);
  // A free cast or a channel pulse is nobody's action: it takes the caster's own part alone.
  const targetBonus = new Map(ctx.monsters.map((monster) => [monster.id, striker ? packDamagePercent(striker, monster, ctx.party, combat)
    : isCharacter(source) && !skill.fromItem ? ownDamagePercentOn(source, monster, combat) : 0]));
  const cast: Cast = {
    critOn: (target) => !!critHolder && isMonster(target) && isActorAlive(target) && takeCritReady(critHolder, combat),
    skill,
    source,
    combat,
    ctx,
    log,
    hasBonus,
    stealthBreak,
    coinWon,
    casterLowHp,
    powerPercent: (options.resourcePercent ?? partyResourcePowerPercent(source, skill, combat, ctx)) + (options.upgrade?.overchargePercent ?? 0) + (ability?.outputPercent ?? 0),
    ability,
    ownAction: options.ownAction === true,
    aimedAtEnemy: false,
    upgrade: options.upgrade,
    formId: options.formId,
    summonCastId: options.summonCastId,
    extraEnemies: isPlayerSide(source) && skill.effects?.some((e) => e.scalesWithEnemyCount)
      ? Math.max(0, livingTargetableMonsterRefs(combat, ctx).length - 1)
      : 0,
    monsterAllies: isMonster(source) ? livingMonsterRefs(combat, ctx).length - 1 : 0,
    skillDealsDamage,
    allowStackBurst: !options.noStackBurst && !secondary,
    addedStrike: options.addedStrike,
    repeated: options.repeated,
    landedDamageHit: false,
    targetedEnemies: options.targetedEnemies,
    bonusEffectLanded: false,
    brokeStealthThisCast: false,
    attackerBuffRolledOn: new Set(),
    hitStatuses: {
      rng: ctx.rng,
      fromItem: skill.fromItem === true,
      effects: skill.effects ?? [],
      applyContext: {},
      firstTickBonus: (target) => periodicSkillOutputBonus(skill, target, cast.observation?.artifactOffense?.skillOutputBonus),
      hit: new Set(),
      merged: new Map(),
    },
    focus: isCharacter(source) && !options.repeated ? focusDraw(source, skill) : undefined,
    killedEnemy: false,
    reachedMonsters: new Set(),
    struckMonsters: new Set(),
    received: (skill.target === "singleEnemy" || skill.target === "singleAlly" || skill.target === "singleAllyOrEnemy") && targets[0] ? { target: targets[0], damage: 0, healing: 0, statuses: [], potencyPercent: 100 } : undefined,
    graceRecipients: woundGraceRecipients(skill, source, targets, ctx.party, ctx.rng),
    helped: new Set(),
    share: plan?.share,
    face,
    die,
    diceCommand: options.diceCommand,
    observation: options.commandedOwnerId ? { nativeSummonMultiplier: ctx.artifactSummonMultiplier?.(options.commandedOwnerId), ownStrike: false, commanded: true }
      : options.recovery ? { ...options.observation, artifactRecovery: options.recovery,
      artifactDirectDamageBonusPercent: (options.observation?.artifactDirectDamageBonusPercent ?? 0) + directDamageBonus }
      : directDamageBonus ? { ...options.observation,
      artifactDirectDamageBonusPercent: (options.observation?.artifactDirectDamageBonusPercent ?? 0) + directDamageBonus }
      : options.observation ?? (isMonster(source) && ctx.monsterArtifactObservation ? {
      ...ctx.monsterArtifactObservation,
      effectSource: { kind: "skill", actorId: source.id, skillId: skill.id, mpPaid: 0 },
    } : undefined),
  };
  if (cast.received) cast.received.potencyPercent += cast.powerPercent;
  if ([...targetBonus.values()].some((percent) => percent > 0)) cast.observation = { ...cast.observation, castDamagePercent: (target) => targetBonus.get(target.id) ?? 0 };
  cast.hitStatuses.applyContext = { ...cast.observation, party: ctx.party };
  cast.hitStatuses.ownContext = (target) => leftBehind(cast, target);
  castOwnPopulationEffects(cast);
  for (const target of plan?.order ?? targets) {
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
  options.onResolved?.({ landedDamageHit: cast.landedDamageHit, helped: [...cast.helped], aimedAtEnemy: cast.aimedAtEnemy, reached: [...cast.reachedMonsters], struck: [...cast.struckMonsters], face, die, received: cast.received });
  if (isCharacter(source)) dropFace(source);
  syncConductedAuras(ctx);
  return cast.spawnedSummon;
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
function shiftForm(effect: SkillEffect, caster: Character, pick: Id | undefined, log: LogEntry[], context: ReturnType<typeof leftBehind>): void {
  const choice = effect.formChoices?.find((c) => c.formId === pick);
  if (!choice) return;
  wearShape(caster, choice.formId, log, effect.animation);
  applyStatusEffectToActor(caster, choice.buffStatusId, choice.buffDurationTurns, { log, ...context });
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
      if (isCharacter(source)) shiftForm(effect, source, cast.formId, log, leftBehind(cast));
      continue;
    }
    if (effect.kind === "overlayForm") {
      if (isCharacter(source)) wearOverlay(source, effect.formId!, effect.durationTurns!, log, effect.animation);
      continue;
    }
    if (effect.kind === "placeFieldStatus") {
      placeFieldStatus(effect, source, combat, ctx, log, 100 + cast.powerPercent, cast.ability?.outputPercent);
      continue;
    }
    if (effect.kind === "throwDice") {
      if (!isCharacter(source)) continue;
      cast.aimedAtEnemy = true;
      for (const hit of throwDice(effect, skill, source, combat, ctx, log, cast.observation, { face: cast.face, command: cast.diceCommand, critOn: cast.critOn }, cast.ability?.outputPercent)) {
        cast.landedDamageHit = true;
        cast.reachedMonsters.add(hit);
        cast.struckMonsters.add(hit);
      }
      continue;
    }
    if (effect.kind === "summonMonster") {
      if (isMonster(source)) spawnMonsterSummons(effect, source, combat, ctx, log);
      continue;
    }
    const overrideTarget = effect.kind === "summon" ? (effect.target ?? "self") : effect.target!;
    const overrideTargets = (autoResolveTargets(overrideTarget, sourceRef, combat, ctx) ?? []).map((r) => getActorByRef(r, ctx));
    for (const aimed of overrideTargets) {
      const resolved = takerOf(cast, effect, aimed);
      if (!resolved) continue;
      if (isPlayerSide(source) && isInert(resolved)) continue;
      if (effect.kind === "summon") {
        if (isCharacter(source)) {
          const overchargePercent = (cast.upgrade?.overchargePercent ?? 0) + (cast.ability?.outputPercent ?? 0);
          cast.spawnedSummon = spawnSummon(effect, source, combat, ctx, log, { castId: cast.summonCastId, rank: cast.upgrade?.rank, overchargePercent, outputPercent: cast.ability?.outputPercent });
          spawnedSummonId = cast.spawnedSummon?.id;
        }
        continue;
      }
      if (effect.excludesSummonTargets && isSummon(resolved)) continue;
      noteSkillTarget(combat, source, resolved, [effect], skillDealsDamage);
      const overrideEnemyFacing = isPlayerSide(source) !== isPlayerSide(resolved);
      if (overrideEnemyFacing && isMonster(resolved)) cast.targetedEnemies?.add(resolved);
      if (overrideEnemyFacing) cast.aimedAtEnemy = true;
      if (overrideEnemyFacing && !skill.isUltimate && !skill.alwaysHits && !cast.ability?.sureHit && !rollsAlwaysHit(source, resolved, overrideEnemyFacing, combat, ctx, cast.ownAction) && !rollHits(source, resolved, ctx.party, () => ctx.rng.next())) {
        noteMiss(combat, resolved);
        continue;
      }
      if (overrideEnemyFacing && isMonster(resolved)) cast.reachedMonsters.add(resolved);
      const raised = withAccuracyBonus(effect, source, resolved, skill.fromItem === true, ctx);
      const resistRoll = rollDebuffResist(raised, resolved, overrideEnemyFacing, ctx, log, combat);
      if (resistRoll === "resisted") noteHeroStatus(cast, raised, resolved, "resisted");
      const certain = cast.ownAction && isCharacter(source) && certainOnWatched(source, resolved, combat);
      if (resistRoll === null ? raised.chance !== undefined && !certain && !ctx.rng.chance(raised.chance) : resistRoll !== "landed") continue;
      const rolled = rollCastStatus(raised, source, ctx);
      noteHelp(cast, rolled, resolved);
      const landed = new Set<Id>();
      resolveOneDamageEffect(
        scaleDamageAndHeal(openToOutput(rolled, cast), 1 + cast.powerPercent / 100),
        skill,
        source,
        resolved,
        ctx,
        log,
        { guaranteedCrit: rolled.kind === "damage" && cast.critOn(resolved), damageBonusPercent: 0 },
        { observation: cast.observation, share: cast.share, focus: cast.focus, linkedSummonId: effect.linksToCasterSummon ? spawnedSummonId : undefined, combat, potencyPercent: 100 + cast.powerPercent, ability: raisedBy(cast, resolved), onStatusLanded: (id) => landed.add(id) }
      );
      if (overrideEnemyFacing) noteHeroStatus(cast, rolled, resolved, landed);
      noteTaken(cast, aimed, resolved, landed);
    }
  }
}

/** The skill's remaining effects against one of its targets (or, with `randomOther`, only its `randomOtherEnemy` effects against the target picked for them): accuracy and dodge once, then each effect in order. */
function castOnTarget(cast: Cast, intended: Actor, randomOther = false): void {
  let skipAttachedStatus = false;
  if (isPlayerSide(cast.source) && isInert(intended)) return;
  const { skill, source, combat, ctx, log, hasBonus, stealthBreak, coinWon, casterLowHp, skillDealsDamage } = cast;
  const isEnemyFacing = isPlayerSide(source) !== isPlayerSide(intended);
  const activeEffects = (skill.effects ?? []).filter((e) => (randomOther ? e.target === "randomOtherEnemy" : !hasOwnPopulation(e, skill))).flatMap<{ effect: SkillEffect; linkedStatus: boolean; extraChance?: number; rangeFollowup?: boolean }>((effect) => {
    if (effect.requiresTargetControl && !intended.activeStatusEffects.some(({ statusEffectId }) => {
      const status = getStatusEffect(statusEffectId);
      return status.stuns || status.silences || status.forcesTargetOnSource || status.redirectToAlliesChance ||
        status.perTurnEffects.some((tick) => tick.kind === "modifyCombatStat" && tick.combatStat === "speed" && (tick.amount ?? 0) < 0);
    })) return [];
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
  const aimed = activeEffects.map(({ effect }) => effect).filter((e) => !e.appliesToRelation || (e.appliesToRelation === "ally") === isPlayerSide(intended));
  // Before the accuracy roll: a missed or dodged target is still the one the action was aimed at.
  noteSkillTarget(combat, source, intended, aimed, skillDealsDamage);
  if (isEnemyFacing && aimed.length > 0) cast.aimedAtEnemy = true;
  if (isEnemyFacing && !cast.addedStrike && !skill.isUltimate && !skill.alwaysHits && !cast.ability?.sureHit && !rollsAlwaysHit(source, intended, isEnemyFacing, combat, ctx, cast.ownAction) && !rollHits(source, intended, ctx.party, () => ctx.rng.next())) {
    noteMiss(combat, intended);
    log.push({ text: missText(source, intended), kind: "info" });
    return;
  }
  if (isEnemyFacing && !skill.alwaysHits && isCharacter(intended) && activeEffects.some(({ effect }) => effect.kind === "damage") && rollDodge(intended, ctx.rng, combat)) {
    if (isMonster(source)) ctx.artifactNaturalDodge?.(intended.id, source);
    noteMiss(combat, intended);
    log.push({ text: t("combat.dodge", { target: intended.name, actor: sourceName(source) }), kind: "info" });
    noteDodge(intended, combat);
    return;
  }
  if (isMonster(source) && !skill.alwaysHits && isCharacter(intended) && activeEffects.some(({ effect }) => effect.kind === "damage") && strikeAfterimage(intended, source, combat, ctx)) {
    ctx.artifactNaturalDodge?.(intended.id, source);
    noteMiss(combat, intended);
    return;
  }

  if (isEnemyFacing && isMonster(intended) && aimed.length > 0) cast.reachedMonsters.add(intended);

  const reactive = !cast.addedStrike && !cast.repeated && isCharacter(source) && isMonster(intended) && isReactive(source, skill, intended);
  if (reactive) log.push({ text: t("combat.reaction", { target: intended.name, reaction: skill.toxicity!.reaction.name }), kind: "debuff" });

  // A target that threw off a status and took nothing else from the action counts as missed.
  let resisted = false;
  let landed = false;
  let hitLanded = false;
  let struck = false;
  let previousHitHpFraction = 0;
  const received = cast.received?.target === intended ? cast.received : undefined;
  for (let effectIndex = 0; effectIndex < activeEffects.length; effectIndex++) {
    const { effect: authored, linkedStatus, extraChance, rangeFollowup } = activeEffects[effectIndex]!;
    const onReaction = reactive ? authored.onReaction : undefined;
    const shifted = dieShiftedChance(authored, cast);
    const reacted = onReaction ? { ...shifted, chance: onReaction.chance ?? shifted.chance, rankWeights: onReaction.rankWeights ?? shifted.rankWeights } : shifted;
    let resolvedEffect = reacted;
    // The condition is on the hero aimed at, whoever ends up taking the status.
    if (reacted.kind === "applyStatusEffect" && reacted.requiresTargetStatusId) {
      const required = reacted.requiresTargetStatusId;
      if (!intended.activeStatusEffects.some((s) => statusSatisfiesRequirement(s.statusEffectId, required))) continue;
      resolvedEffect = { ...reacted, requiresTargetStatusId: undefined };
    }
    if (reacted.kind === "applyStatusEffect" && reacted.statusByTargetRole) {
      if (!isCharacter(intended)) continue;
      resolvedEffect = { ...resolvedEffect, statusEffectId: reacted.statusByTargetRole[effectiveCombatRole(intended)] };
    }
    let effect = withAccuracyBonus(resolvedEffect, source, intended, skill.fromItem === true, ctx);
    if (linkedStatus && !hitLanded) continue;
    if (extraChance !== undefined && (!hitLanded || casterFell(cast) || !ctx.rng.chance(extraChance))) { hitLanded = false; continue; }
    if (effect.kind === "damage") hitLanded = false;
    if (casterFell(cast) || (isPlayerSide(source) && isInert(intended))) break;
    if (skipAttachedStatus && effect.kind === "applyStatusEffect" && !effect.independentOfDirectHit) continue;
    if (effect.excludesCaster && intended === source) continue;
    if (effect.excludesSummonTargets && isSummon(intended)) continue;
    if (coinWon === false && effect.kind === "damage") continue;
    if (effect.appliesToRelation) {
      const targetIsAlly = isPlayerSide(intended);
      if ((effect.appliesToRelation === "ally") !== targetIsAlly) continue;
    }
    // A target felled by an earlier effect of this cast takes nothing more from it, statuses included.
    if (!isActorAlive(intended) && extraChance === undefined && !rangeFollowup) continue;
    const target = takerOf(cast, effect, intended);
    if (!target) continue;
    // A status that moved to another hero follows the taker's role.
    if (target !== intended && effect.statusByTargetRole && isCharacter(target)) effect = { ...effect, statusEffectId: effect.statusByTargetRole[effectiveCombatRole(target)] };
    if (cast.hitStatuses.merged.get(target)?.has(authored)) { landed = true; continue; }
    const resistRoll = rollDebuffResist(effect, target, isEnemyFacing, ctx, log, combat);
    if (resistRoll === "resisted") {
      if (target === intended) resisted = true;
      else noteResisted(combat, target);
      noteHeroStatus(cast, effect, target, "resisted");
    }
    if (resistRoll === null ? effect.chance !== undefined && !rollsAlwaysHit(source, target, isEnemyFacing, combat, ctx, cast.ownAction) && !ctx.rng.chance(effect.chance) : resistRoll !== "landed") continue;
    if (effect.kind === "damage" && effect.requiresTargetStatusId && !target.activeStatusEffects.some((status) => statusSatisfiesRequirement(status.statusEffectId, effect.requiresTargetStatusId!))) continue;
    if (effect.kind === "damage" && effect.onHitStatus && effect.hitCountRange) {
      const { hitCountRange, onHitStatus, extraHitChance, damageRollFaces, ...damage } = effect;
      if (onReaction?.precededBy) applyReactionLead(cast, onReaction.precededBy, target, received);
      const hit = scaleDamageAndHeal({ ...damage, onReaction: undefined, offenseMultiplierPercent: damage.offenseMultiplierPercent ?? 100 }, dieDamageScale(damageRollFaces, cast));
      const extraHits = onReaction?.extraHits ?? 0;
      const count = ctx.rng.int(hitCountRange.min + extraHits, hitCountRange.max + extraHits);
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
    if (target === intended) landed = true;
    if (onReaction?.precededBy) applyReactionLead(cast, onReaction.precededBy, target, received);
    let rolledEffect = effect;
    if (effect.kind === "damage") {
      let offense = effect.offenseMultiplierPercent ?? 100;
      if (casterLowHp) offense += skill.casterHpBelowBonus!.offenseMultiplierPercentBonus;
      let damageScale = 1;
      if (effect.scalesWithEnemyCount && isPlayerSide(source)) {
        const { percentPerExtraEnemy, maxPercent } = effect.scalesWithEnemyCount;
        damageScale *= 1 + Math.min(maxPercent, percentPerExtraEnemy * cast.extraEnemies) / 100;
      }
      if (effect.scalesWithAllyCount) damageScale *= 1 + (effect.scalesWithAllyCount.percentPerAlly * cast.monsterAllies) / 100;
      if (effect.summonedMonsterDamagePercent !== undefined && isMonster(target) && target.summonerId) damageScale *= effect.summonedMonsterDamagePercent / 100;
      const lifestealPercent = casterLowHp && skill.casterHpBelowBonus!.lifestealPercent ? (effect.lifestealPercent ?? 0) + skill.casterHpBelowBonus!.lifestealPercent : effect.lifestealPercent;
      rolledEffect = scaleDamageAndHeal({ ...effect, offenseMultiplierPercent: offense, lifestealPercent, damageRollFaces: undefined }, damageScale * dieDamageScale(effect.damageRollFaces, cast));
    }
    if (effect.kind === "applyStatusEffect") rolledEffect = rollCastStatus(effect, source, ctx);
    let totalSwings = 0;
    let evadedSwings = 0;
    const finalEffect = scaleDamageAndHeal(openToOutput(applyConditionalBonus(skill, skill.isUltimate ? scaleEffectForUltimate(rolledEffect, source) : rolledEffect, hasBonus), cast), 1 + cast.powerPercent / 100);

    noteHelp(cast, finalEffect, target);
    const landedStatuses = new Set<Id>();
    const onStatusLanded = (id: Id) => {
      landedStatuses.add(id);
      if (received && finalEffect.kind === "applyStatusEffect") noteReceived(received, finalEffect, id);
    };
    const onRolled = received && ((amount: number) => {
      if (finalEffect.kind === "damage") received.damage += amount;
      else if (finalEffect.kind === "heal") received.healing += amount;
    });
    if (finalEffect.kind === "applyStatusEffect" && finalEffect.stackCount) {
      applyStacks(finalEffect, cast, target, onStatusLanded);
      if (isEnemyFacing) noteHeroStatus(cast, finalEffect, target, landedStatuses);
      noteTaken(cast, intended, target, landedStatuses);
      continue;
    }
    const extraHits = onReaction?.extraHits ?? 0;
    const hitCount = finalEffect.kind === "damage" && finalEffect.hitCountRange ? ctx.rng.int(finalEffect.hitCountRange.min + extraHits, finalEffect.hitCountRange.max + extraHits) : 1;
    const fearBefore = isCharacter(target) ? target.survival.fear : 0;
    // Hits after the target falls are shown, not dealt, and test execute against the HP share before the felling hit.
    let hpFraction = (extraChance !== undefined || rangeFollowup) && !isActorAlive(target) ? previousHitHpFraction : target.hp / target.maxHp;
    if (effect.kind === "damage" && isActorAlive(target)) previousHitHpFraction = hpFraction;
    if (finalEffect.kind === "damage" && isCharacter(source) && isMonster(target)) cast.echo ??= echoDraw(source, skill, finalEffect, target);
    const swing = (): void => {
      const fallen = !isActorAlive(target);
      totalSwings++;
      if (!fallen) hpFraction = target.hp / target.maxHp;
      const sourceHpBefore = source.hp;
      const absorbed = { total: 0 };
      const breakWith = finalEffect.kind === "damage" && cast.critOn(target) ? { ...stealthBreak, guaranteedCrit: true } : stealthBreak;
      const appliedAmount = resolveOneDamageEffect(finalEffect, skill, source, target, ctx, log, breakWith, { unapplied: fallen, executeHpFraction: hpFraction, observation: cast.observation, share: cast.share, focus: cast.focus, onEvadedHit: () => { evadedSwings++; }, combat, potencyPercent: diePotency(finalEffect, cast), ability: raisedBy(cast, target), absorbed, onStatusLanded, onRolled });
      if (finalEffect.kind !== "damage") return;
      if (cast.echo?.target === target) cast.echo.hits++;
      if (fallen) return;
      if (isMonster(target)) cast.struckMonsters.add(target);
      // What a hit sets off beyond itself; a kill is still the caster's.
      const onHit = cast.repeated ? [] : combatHooks;
      for (const hook of onHit) hook.onHit?.(source, target, log, cast.hitStatuses);
      if (isCharacter(source)) {
        cast.landedDamageHit = true;
        if (hasBonus) cast.bonusEffectLanded = true;
      }
      if (appliedAmount <= 0) return;
      struck = true;
      for (const hook of onHit) withRecoveryVisual(source, log, () => hook.onDamageDealt?.(source, target, appliedAmount - absorbed.total, ctx, log, combat));
      applyMonsterHitFear(source, target, combat, ctx);
      if (isMonster(source)) onStruckByMonster(target, source, combat, ctx);
      else if (isMonster(target)) markAttacker(target, source, combat, ctx);
      if (isCharacter(source) && !skill.fromItem && !cast.repeated && !cast.attackerBuffRolledOn.has(target)) {
        cast.attackerBuffRolledOn.add(target);
        applyAttackerBuffsOnHit(source, target, ctx, log);
      }
      if (source !== target && source.hp > sourceHpBefore) noteLifesteal(combat, source);
      if (finalEffect.lifestealPercent && finalEffect.lifestealPartySharePercent && isCharacter(source)) {
        const shared = shareLifesteal(source, Math.round(((appliedAmount - absorbed.total) * finalEffect.lifestealPercent) / 100), finalEffect.lifestealPartySharePercent, combat, ctx, log);
        for (const ally of shared) cast.helped.add(ally);
      }
      if (!isActorAlive(target)) {
        if (isPlayerSide(source) !== isPlayerSide(target)) cast.killedEnemy = true;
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
    if (isEnemyFacing) noteHeroStatus(cast, finalEffect, target, landedStatuses);
    noteTaken(cast, intended, target, landedStatuses);
    if (finalEffect.kind === "damage") skipAttachedStatus = totalSwings > 0 && evadedSwings === totalSwings;
    if (finalEffect.kind === "modifyStat" && isCharacter(target) && target.survival.fear !== fearBefore) noteFearChange(combat, target);
  }
  // After every effect on the target, so a weakness this cast applied counts.
  if (struck && !cast.repeated && !skill.fromItem && isCharacter(source) && isMonster(intended) && !casterFell(cast)) burstOwnStatuses(cast, source, intended);
  if (resisted && !landed) noteResisted(combat, intended);
  if (cast.allowStackBurst && landed && isCharacter(source) && !casterFell(cast)) stackBurst(source, intended, combat, ctx, log);
}

/** The face's points on the die's tables, when the cast turned the skill's preferred face. */
function faceBonus(cast: Cast): number {
  return cast.face !== undefined && cast.face === cast.skill.preferredFace ? cast.skill.die?.preferredFaceBonus ?? 0 : 0;
}

function dieDamageScale(faces: number[] | undefined, cast: Cast): number {
  return faces?.length && cast.die !== undefined ? faces[cast.die - 1]! / 100 : 1;
}

function dieShiftedChance(effect: SkillEffect, cast: Cast): SkillEffect {
  const shift = cast.skill.die?.chanceShift;
  if (!shift || cast.die === undefined || effect.kind !== "applyStatusEffect" || effect.statusEffectId !== shift.statusEffectId) return effect;
  const chance = (effect.chance ?? 1) + (shift.points[cast.die - 1]! + faceBonus(cast)) / 100;
  return { ...effect, chance: Math.min(1, Math.max(0, chance)) };
}

function diePotency(effect: SkillEffect, cast: Cast): number {
  const percents = cast.skill.die?.potencyPercents;
  const potency = 100 + cast.powerPercent;
  if (!percents || cast.die === undefined || effect.kind !== "applyStatusEffect") return potency;
  return (potency * (percents[cast.die - 1]! + faceBonus(cast))) / 100;
}

function burstOwnStatuses(cast: Cast, source: Character, target: Monster): void {
  const { ctx, log } = cast;
  if (!isActorAlive(target)) return;
  burstStatuses(target, source.id, { log, floorDepth: ctx.floorDepth, party: ctx.party });
  if (isActorAlive(target)) return;
  cast.killedEnemy = true;
  creditDrainKill(source, target, ctx, log);
}

/** A kill outside the cast, by a drain or a carried share, is still the hero's. */
export function creditDrainKill(source: Character, target: Monster, ctx: EngineContext, log: LogEntry[], deathBy: "dot" | "direct" = "dot"): void {
  ctx.recordArtifactDeathSource?.(target.id, deathBy);
  for (const hook of combatHooks) withRecoveryVisual(source, log, () => hook.onKill?.(source, target, log));
}

function settleCastFocus(cast: Cast, source: Character): void {
  const { skill, log } = cast;
  if (cast.focus) return settleFocus(source, cast.focus, cast.landedDamageHit, cast.killedEnemy, log);
  const cls = getClass(source.classId);
  if (skill.fromItem || !cls.skills.some((s) => s.id === skill.id)) return;
  if (skill.slot === 0 && cast.landedDamageHit) gainFocus(source, cls.passiveSkill.focus?.gainOnBasicAttackHit ?? 0, log);
  if (skill.effects?.some((e) => e.kind === "applyStatusEffect" && e.statusEffectId && getStatusEffect(e.statusEffectId).triggersOverwatch)) {
    gainFocus(source, ownPassiveRank(source)?.focusPerOverwatchCast ?? 0, log);
  }
}

/** What a finished cast sets off on its caster: a spent stealth, on-hit splash, passive follow-ups and a lost coin flip. */
function finishCast(cast: Cast, breakStatus: ReturnType<typeof findBreakBonusStatus>, thresholdStatusActive: boolean): void {
  const { skill, source, combat, ctx, log, coinWon } = cast;
  if (breakStatus && cast.brokeStealthThisCast) expireStatusEffect(source, breakStatus, { log });
  if (cast.repeated) return;
  if (cast.landedDamageHit && isCharacter(source) && !casterFell(cast)) applyOnHitAoeDamage(source, combat, ctx, log);
  // An added strike sets off nothing that follows the hero's own cast.
  if (cast.addedStrike) return;
  if (cast.landedDamageHit && isCharacter(source) && thresholdStatusActive && !casterFell(cast)) {
    const selfDamage = Math.round(source.maxHp * ((ownPassiveRank(source)?.selfDamagePerHitMaxHPPercent ?? 0) / 100));
    source.hp = Math.max(1, source.hp - selfDamage);
  }
  if (cast.landedDamageHit && isCharacter(source) && !casterFell(cast)) {
    // Read before the Echo, which may spend the last action of the only clone.
    const hadClone = ownedClones(source, ctx).length > 0;
    if (cast.echo) resolveEchoes(source, skill, cast.echo, (skill.effects ?? []).filter((e) => e.kind === "applyStatusEffect" && !hasOwnPopulation(e, skill)), combat, ctx, log);
    if (hadClone) spawnBonusClone(source, breakStatus !== undefined && cast.brokeStealthThisCast, combat, ctx, log);
  }
  if (cast.landedDamageHit && isCharacter(source) && !casterFell(cast)) applyLandedHitFollowUps(source, ctx, log);
  if (isCharacter(source) && !skill.fromItem && !casterFell(cast) && (skill.slot !== 0 || cast.landedDamageHit)) {
    const cls = getClass(source.classId);
    const classSkill = cls.skills.find((s) => s.id === skill.id);
    if (skill.slot === 0 && classSkill && source.mp < source.maxMp) {
      resolveSkillEffect({ kind: "restoreMp", amount: basicAttackRecovery(source) }, source, source, { log });
    }
    const tokens = cls.passiveSkill.rankTokens;
    if (tokens && classSkill) {
      const base = skill.slot === 0 && !cast.upgrade && formStrikeOf(source)?.grantsRankTokens !== false ? tokens.gainOnBasicAttackHit : 0;
      const chance = ownPassiveRank(source)?.bonusRankTokenChancePercent ?? 0;
      gainRankTokens(source, base + (chance > 0 && ctx.rng.chance(chance / 100) ? 1 : 0), log);
    }
  }
  if (isCharacter(source)) settleFormula(source, skill, cast.struckMonsters, !casterFell(cast), { ...cast.hitStatuses.applyContext, rng: ctx.rng }, log);
  if (isCharacter(source) && !casterFell(cast)) settleCastFocus(cast, source);
  if (isCharacter(source) && !casterFell(cast)) placeWoundGrace(source, cast.graceRecipients, log);
  if (coinWon === false && !casterFell(cast)) {
    log.push({ text: t("combat.coinFlipLost", { actor: sourceName(source), skill: skill.name }), kind: "info" });
    for (const lose of skill.coinFlip!.loseSelfStatuses ?? []) {
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: lose.statusEffectId, durationTurns: lose.durationTurns }, source, source, { log });
    }
    if (skill.coinFlip!.resetCooldownOnLose && isCharacter(source)) source.cooldownsRemaining[skill.id] = 0;
  }
  consumeConditionalBonusStatus(skill, source, cast.bonusEffectLanded);
}
