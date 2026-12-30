import { periodicSkillOutputBonus } from "./combatHits";
import { dieSides, dropFace, rollDie, turnFace } from "./dice";
import type { ArtifactResolution } from "./combatHits";
import type { ArtifactRecovery, Character, CombatantRef, CombatState, Id, LogEntry, Monster, SkillDefinition, SkillEffect, Summon, DiceCommand, FaceStat } from "../types";
import { effectiveCombatRole, getClass, getEffectiveSkill, getSkill, ownPassiveRank, passiveRankDef, type UpgradedSkill } from "../data/classes";
import { formStrikeOf } from "../data/forms";
import { resolveDuration, wearOverlay, wearShape } from "./forms";
import { getStatusEffect, isInert, statusDisplayName } from "../data/statusEffects";
import { BALANCE } from "../data/balanceConfig";
import { artifactStackCap, rollDodge } from "./artifacts";
import { t } from "../data/strings";
import { combatHooks, type HitCast } from "./combatHooks";
import { partyResourcePowerPercent } from "./partyResource";
import { echoDraw, resolveEchoes, spawnBonusClone, type EchoDraw } from "./echo";
import { isReactive, settleFormula } from "./formula";
import { focusDraw, gainFocus, settleFocus, type FocusDraw } from "./focus";
import { placeWoundGrace, planDamageShare, woundGraceRecipients } from "./protection";
import { noteAffected, noteFearChange, noteLifesteal, noteMiss, noteResisted, noteSkillTarget } from "./logSession";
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
function applyStacks(effect: SkillEffect, skill: SkillDefinition, source: Actor, target: Actor, combat: CombatState, ctx: EngineContext, log: LogEntry[], observation?: ArtifactResolution): void {
  const def = getStatusEffect(effect.statusEffectId!);
  const count = ctx.rng.int(effect.stackCount!.min, effect.stackCount!.max);
  const before = target.activeStatusEffects.find((s) => s.statusEffectId === def.id)?.stacks ?? 0;
  const single: SkillEffect = { ...effect, stackCount: undefined, overflowDamage: undefined };
  const artifactFirstTickBonus = periodicSkillOutputBonus(skill, target, observation?.artifactOffense?.skillOutputBonus);
  for (let i = 0; i < count; i++) resolveSkillEffect(single, source, target, { log, isMagic: skill.isMagic, ...observation, artifactFirstTickBonus,
    cancelHostileStatus: ctx.cancelHostileStatus && ((bearer) => ctx.cancelHostileStatus!(bearer, log)) });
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
    const scaled = skill.isUltimate ? scaleEffectForUltimate(strike, source) : strike;
    noteSkillTarget(combat, source, other, [scaled], true);
    resolveOneDamageEffect(scaled, skill, source, other, ctx, log, { guaranteedCrit: false, damageBonusPercent: 0 }, { observation });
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
  /** The monsters a damaging hit of this cast reached. */
  struckMonsters: Set<Monster>;
  /** Set by a damaging hit of a skill the caster's clones repeat. */
  echo?: EchoDraw;
  observation?: ArtifactResolution;
  graceRecipients: Character[];
  /** The stat this cast's face turned High, and the die it rolled. */
  face?: FaceStat;
  die?: number;
  diceCommand?: DiceCommand;
  /** Set for a monster's attack. */
  share?: ResolveContext["shareIncomingHit"];
}

/** An effect with its own `target`, and every effect that lands on the caster's side by nature, resolves against its own population instead of the skill's targets. */
export function hasOwnPopulation(e: SkillEffect, skill: SkillDefinition): boolean {
  return e.kind === "summon" || e.kind === "summonMonster" || e.kind === "commandSummons" || e.kind === "throwDice" || e.kind === "shiftForm" || e.kind === "overlayForm" || e.kind === "placeFieldStatus" || (e.target !== undefined && e.target !== skill.target);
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
  options: { noStackBurst?: boolean; observation?: ArtifactResolution; recovery?: ArtifactRecovery; commandedOwnerId?: Id; takeDirectDamageBonus?: (ownerId: Id) => number; targetedEnemies?: Set<Monster>; upgrade?: Pick<UpgradedSkill, "rank" | "overchargePercent">; formId?: Id; summonCastId?: Id; diceCommand?: DiceCommand; face?: FaceStat } = {}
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
  // One face and one die for the whole cast, before any target is hit.
  const face = isCharacter(source) ? turnFace(source, skill, options.diceCommand, ctx.rng, log, options.face) : undefined;
  const sides = isCharacter(source) ? dieSides(skill) : undefined;
  const die = sides ? rollDie(source as Character, skill, sides, options.diceCommand, ctx.rng, log, true) : undefined;
  const coinWon = skill.coinFlip && die !== undefined ? die >= skill.coinFlip.winFromFace : undefined;
  const casterLowHp = skill.casterHpBelowBonus !== undefined && source.hp / source.maxHp < skill.casterHpBelowBonus.hpPercentThreshold / 100;
  // `appliesToRelation` names a board side ("ally" = the player's side), not one relative to the caster.
  const skillDealsDamage = (skill.effects ?? []).some((e) => e.kind === "damage" && (!e.appliesToRelation || (e.appliesToRelation === "ally") !== isPlayerSide(source)));
  const artifactDirectDamageBonusPercent = options.takeDirectDamageBonus && skillDealsDamage
    && targets.some((target) => isActorAlive(target) && isPlayerSide(target) !== isPlayerSide(source))
    ? options.takeDirectDamageBonus(source.id) : undefined;
  const plan = isMonster(source) && skillDealsDamage ? planDamageShare(source, targets, ctx.party, combat, ctx.rng) : undefined;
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
    extraEnemies: isPlayerSide(source) && skill.effects?.some((e) => e.scalesWithEnemyCount)
      ? Math.max(0, livingTargetableMonsterRefs(combat, ctx).length - 1)
      : 0,
    monsterAllies: isMonster(source) ? livingMonsterRefs(combat, ctx).length - 1 : 0,
    skillDealsDamage,
    allowStackBurst: !options.noStackBurst,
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
    focus: isCharacter(source) ? focusDraw(source, skill) : undefined,
    killedEnemy: false,
    struckMonsters: new Set(),
    graceRecipients: woundGraceRecipients(skill, source, targets, ctx.party, ctx.rng),
    share: plan?.share,
    face,
    die,
    diceCommand: options.diceCommand,
    observation: options.commandedOwnerId ? { nativeSummonMultiplier: ctx.artifactSummonMultiplier?.(options.commandedOwnerId) }
      : options.recovery ? { ...options.observation, artifactRecovery: options.recovery,
      artifactDirectDamageBonusPercent: (options.observation?.artifactDirectDamageBonusPercent ?? 0) + (artifactDirectDamageBonusPercent ?? 0) }
      : artifactDirectDamageBonusPercent ? { ...options.observation,
      artifactDirectDamageBonusPercent: (options.observation?.artifactDirectDamageBonusPercent ?? 0) + artifactDirectDamageBonusPercent }
      : options.observation ?? (isMonster(source) && ctx.monsterArtifactObservation ? {
      ...ctx.monsterArtifactObservation,
      effectSource: { kind: "skill", actorId: source.id, skillId: skill.id, mpPaid: 0 },
    } : undefined),
  };
  cast.hitStatuses.applyContext = { ...cast.observation, party: ctx.party };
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
function shiftForm(effect: SkillEffect, caster: Character, pick: Id | undefined, log: LogEntry[]): void {
  const choice = effect.formChoices?.find((c) => c.formId === pick);
  if (!choice) return;
  wearShape(caster, choice.formId, log, effect.animation);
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
      if (isCharacter(source) && throwDice(effect, skill, source, combat, ctx, log, cast.observation, { face: cast.face, command: cast.diceCommand })) cast.landedDamageHit = true;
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
      if (overrideEnemyFacing && isMonster(resolved)) cast.targetedEnemies?.add(resolved);
      if (overrideEnemyFacing && !skill.isUltimate && !skill.alwaysHits && !rollsAlwaysHit(source, overrideEnemyFacing, ctx) && !rollHits(source, resolved, ctx.party, () => ctx.rng.next())) {
        noteMiss(combat, resolved);
        continue;
      }
      const raised = withAccuracyBonus(effect, source, resolved, skill.fromItem === true, ctx);
      const resistRoll = rollDebuffResist(raised, resolved, overrideEnemyFacing, ctx, log);
      if (resistRoll === null ? raised.chance !== undefined && !ctx.rng.chance(raised.chance) : resistRoll !== "landed") continue;
      resolveOneDamageEffect(
        scaleDamageAndHeal(rollCastStatus(raised, source, ctx), 1 + cast.powerPercent / 100),
        skill,
        source,
        resolved,
        ctx,
        log,
        { guaranteedCrit: false, damageBonusPercent: 0 },
        { observation: cast.observation, share: cast.share, focus: cast.focus, linkedSummonId: effect.linksToCasterSummon ? spawnedSummonId : undefined, combat, potencyPercent: 100 + cast.powerPercent }
      );
    }
  }
}

/** The skill's remaining effects against one of its targets (or, with `randomOther`, only its `randomOtherEnemy` effects against the target picked for them): accuracy and dodge once, then each effect in order. */
function castOnTarget(cast: Cast, target: Actor, randomOther = false): void {
  let skipAttachedStatus = false;
  if (isPlayerSide(cast.source) && isInert(target)) return;
  const { skill, source, combat, ctx, log, hasBonus, stealthBreak, coinWon, casterLowHp, skillDealsDamage } = cast;
  const isEnemyFacing = isPlayerSide(source) !== isPlayerSide(target);
  const activeEffects = (skill.effects ?? []).filter((e) => (randomOther ? e.target === "randomOtherEnemy" : !hasOwnPopulation(e, skill))).flatMap<{ effect: SkillEffect; linkedStatus: boolean; extraChance?: number; rangeFollowup?: boolean }>((effect) => {
    if (effect.requiresTargetControl && !target.activeStatusEffects.some(({ statusEffectId }) => {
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
  // Before the accuracy roll: a missed or dodged target is still the one the action was aimed at.
  noteSkillTarget(
    combat,
    source,
    target,
    activeEffects.map(({ effect }) => effect).filter((e) => !e.appliesToRelation || (e.appliesToRelation === "ally") === isPlayerSide(target)),
    skillDealsDamage
  );
  if (isEnemyFacing && !skill.isUltimate && !skill.alwaysHits && !rollsAlwaysHit(source, isEnemyFacing, ctx) && !rollHits(source, target, ctx.party, () => ctx.rng.next())) {
    noteMiss(combat, target);
    log.push({ text: missText(source, target), kind: "info" });
    return;
  }
  if (isEnemyFacing && !skill.alwaysHits && isCharacter(target) && activeEffects.some(({ effect }) => effect.kind === "damage") && rollDodge(target, ctx.rng)) {
    if (isMonster(source)) ctx.artifactNaturalDodge?.(target.id, source);
    noteMiss(combat, target);
    log.push({ text: t("combat.dodge", { target: target.name, actor: sourceName(source) }), kind: "info" });
    return;
  }

  const reactive = isCharacter(source) && isMonster(target) && isReactive(source, skill, target);
  if (reactive) log.push({ text: t("combat.reaction", { target: target.name, reaction: skill.toxicity!.reaction.name }), kind: "debuff" });

  // A target that threw off a status and took nothing else from the action counts as missed.
  let resisted = false;
  let landed = false;
  let hitLanded = false;
  let struck = false;
  let previousHitHpFraction = 0;
  for (let effectIndex = 0; effectIndex < activeEffects.length; effectIndex++) {
    const { effect: authored, linkedStatus, extraChance, rangeFollowup } = activeEffects[effectIndex]!;
    const onReaction = reactive ? authored.onReaction : undefined;
    const shifted = dieShiftedChance(authored, cast);
    const reacted = onReaction ? { ...shifted, chance: onReaction.chance ?? shifted.chance, rankWeights: onReaction.rankWeights ?? shifted.rankWeights } : shifted;
    let resolvedEffect = reacted;
    if (reacted.kind === "applyStatusEffect" && reacted.statusByTargetRole) {
      if (!isCharacter(target)) continue;
      if (reacted.requiresTargetStatusId && !target.activeStatusEffects.some(s => s.statusEffectId === reacted.requiresTargetStatusId)) continue;
      resolvedEffect = { ...reacted, statusEffectId: reacted.statusByTargetRole[effectiveCombatRole(target)] };
    }
    const effect = withAccuracyBonus(resolvedEffect, source, target, skill.fromItem === true, ctx);
    if (linkedStatus && !hitLanded) continue;
    if (extraChance !== undefined && (!hitLanded || casterFell(cast) || !ctx.rng.chance(extraChance))) { hitLanded = false; continue; }
    if (effect.kind === "damage") hitLanded = false;
    if (casterFell(cast) || (isPlayerSide(source) && isInert(target))) break;
    if (skipAttachedStatus && effect.kind === "applyStatusEffect" && !effect.independentOfDirectHit) continue;
    if (effect.excludesCaster && target === source) continue;
    if (effect.excludesSummonTargets && isSummon(target)) continue;
    if (coinWon === false && effect.kind === "damage") continue;
    if (effect.appliesToRelation) {
      const targetIsAlly = isPlayerSide(target);
      if ((effect.appliesToRelation === "ally") !== targetIsAlly) continue;
    }
    // A target felled by an earlier effect of this cast takes nothing more from it, statuses included.
    if (!isActorAlive(target) && extraChance === undefined && !rangeFollowup) continue;
    if (cast.hitStatuses.merged.get(target)?.has(authored)) { landed = true; continue; }
    const resistRoll = rollDebuffResist(effect, target, isEnemyFacing, ctx, log);
    if (resistRoll === "resisted") resisted = true;
    if (resistRoll === null ? effect.chance !== undefined && !rollsAlwaysHit(source, isEnemyFacing, ctx) && !ctx.rng.chance(effect.chance) : resistRoll !== "landed") continue;
    if (effect.kind === "damage" && effect.requiresTargetStatusId && !target.activeStatusEffects.some((status) => status.statusEffectId === effect.requiresTargetStatusId)) continue;
    if (effect.kind === "damage" && effect.onHitStatus && effect.hitCountRange) {
      const { hitCountRange, onHitStatus, extraHitChance, damageRollFaces, ...damage } = effect;
      if (onReaction?.precededBy) resolveSkillEffect({ kind: "applyStatusEffect", ...onReaction.precededBy }, source, target, { ...cast.hitStatuses.applyContext, log });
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
    landed = true;
    if (onReaction?.precededBy) resolveSkillEffect({ kind: "applyStatusEffect", ...onReaction.precededBy }, source, target, { ...cast.hitStatuses.applyContext, log });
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
    const finalEffect = scaleDamageAndHeal(applyConditionalBonus(skill, skill.isUltimate ? scaleEffectForUltimate(rolledEffect, source) : rolledEffect, hasBonus), 1 + cast.powerPercent / 100);

    if (finalEffect.kind === "applyStatusEffect" && finalEffect.stackCount) {
      applyStacks(finalEffect, skill, source, target, combat, ctx, log, cast.observation);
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
      const appliedAmount = resolveOneDamageEffect(finalEffect, skill, source, target, ctx, log, stealthBreak, { unapplied: fallen, executeHpFraction: hpFraction, observation: cast.observation, share: cast.share, focus: cast.focus, onEvadedHit: () => { evadedSwings++; }, combat, potencyPercent: diePotency(finalEffect, cast), absorbed });
      if (finalEffect.kind !== "damage") return;
      if (cast.echo?.target === target) cast.echo.hits++;
      if (fallen) return;
      if (isMonster(target)) cast.struckMonsters.add(target);
      for (const hook of combatHooks) hook.onHit?.(source, target, log, cast.hitStatuses);
      if (isCharacter(source)) {
        cast.landedDamageHit = true;
        if (hasBonus) cast.bonusEffectLanded = true;
      }
      if (appliedAmount <= 0) return;
      struck = true;
      for (const hook of combatHooks) withRecoveryVisual(source, log, () => hook.onDamageDealt?.(source, target, appliedAmount - absorbed.total, ctx, log));
      applyMonsterHitFear(source, target, combat, ctx);
      if (isMonster(source)) onStruckByMonster(target, source, combat, ctx);
      else if (isMonster(target)) markAttacker(target, source, log);
      if (isCharacter(source) && !skill.fromItem && !cast.attackerBuffRolledOn.has(target)) {
        cast.attackerBuffRolledOn.add(target);
        applyAttackerBuffsOnHit(source, target, ctx, log);
      }
      if (source !== target && source.hp > sourceHpBefore) noteLifesteal(combat, source);
      if (finalEffect.lifestealPercent && finalEffect.lifestealPartySharePercent && isCharacter(source)) {
        shareLifesteal(source, Math.round(((appliedAmount - absorbed.total) * finalEffect.lifestealPercent) / 100), finalEffect.lifestealPartySharePercent, combat, ctx, log);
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
    if (finalEffect.kind === "damage") skipAttachedStatus = totalSwings > 0 && evadedSwings === totalSwings;
    if (finalEffect.kind === "modifyStat" && isCharacter(target) && target.survival.fear !== fearBefore) noteFearChange(combat, target);
  }
  // After every effect on the target, so a weakness this cast applied counts.
  if (struck && !skill.fromItem && isCharacter(source) && isMonster(target) && !casterFell(cast)) burstOwnStatuses(cast, source, target);
  if (resisted && !landed) noteResisted(combat, target);
  if (cast.allowStackBurst && landed && isCharacter(source) && !casterFell(cast)) stackBurst(source, target, combat, ctx, log);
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
  ctx.recordArtifactDeathSource?.(target.id, "dot");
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
  if (cast.landedDamageHit && isCharacter(source) && !casterFell(cast)) applyOnHitAoeDamage(source, combat, ctx, log);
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
      const percent = classSkill.isMagic ? BALANCE.combat.magicBasicAttackMpPercent : BALANCE.combat.basicAttackMpPercent;
      const amount = Math.max(1, Math.round(source.maxMp * percent / 100));
      resolveSkillEffect({ kind: "restoreMp", amount }, source, source, { log });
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
