import type { ArtifactEffectSource, ArtifactObservation } from "./artifactEffects";
import type { ArtifactDamageTarget, ArtifactEventToken, ArtifactOffense, ArtifactRecovery, Character, Monster, Summon, ActiveStatusEffect, LogEntry, GameState, Id } from "../types";
import { BALANCE } from "../data/balanceConfig";
import { getClass, passiveRankDef } from "../data/classes";

export type Actor = Character | Monster | Summon;

export function isCharacter(actor: Actor): actor is Character {
  return "classId" in actor;
}

export function isSummon(actor: Actor): actor is Summon {
  return "ownerId" in actor;
}

export function isMonster(actor: Actor): actor is Monster {
  return "archetypeId" in actor && !isSummon(actor);
}

/** Use for side checks; `isCharacter` is only for what real characters alone have (MP, fear, abilities, skill ranks). */
export function isPlayerSide(actor: Actor): boolean {
  return isCharacter(actor) || isSummon(actor);
}

export function isActorAlive(actor: Actor): boolean {
  return isCharacter(actor) ? actor.isAlive && actor.hp > 0 : actor.hp > 0;
}

export type FearTier = 1 | 2 | 3 | 4;

export function getFearTier(fear: number): FearTier {
  const [tier2, tier3, tier4] = BALANCE.combat.fearTierThresholds;
  if (fear >= tier4) return 4;
  if (fear >= tier3) return 3;
  if (fear >= tier2) return 2;
  return 1;
}

export function getFearAccuracyPenalty(tier: FearTier): number {
  return BALANCE.combat.fearAccuracyPenaltyByTier[tier - 1]!;
}

export function getFearDamagePenalty(tier: FearTier): number {
  return BALANCE.combat.fearDamagePenaltyByTier[tier - 1]!;
}

export function rollLosesControl(fear: number, roll: () => number): boolean {
  return getFearTier(fear) === 4 && roll() < BALANCE.combat.fearLoseControlChance;
}

/** Paladin's passive — fear still builds on the bearer, but none of its combat penalties apply. */
export function ignoresFearEffects(actor: Actor): boolean {
  return isCharacter(actor) && passiveRankDef(getClass(actor.classId).passiveSkill, actor.level) !== null && getClass(actor.classId).passiveSkill.ignoresFearEffects === true;
}

/** The fear tier whose combat penalties apply to `actor`: its own, or the calmest one if it ignores fear. */
export function combatFearTier(actor: Character): FearTier {
  return ignoresFearEffects(actor) ? 1 : getFearTier(actor.survival.fear);
}

export interface ResolveContext {
  log: LogEntry[];
  party?: readonly Character[];
  effectSource?: ArtifactEffectSource;
  artifactEventToken?: ArtifactEventToken;
  artifactStatusDamageBonus?: number;
  artifactFirstTickBonus?: ActiveStatusEffect["artifactFirstTickBonus"];
  periodicHealingBonus?: number;
  ignoreStatusResistance?: boolean;
  onArtifactObservation?: (observation: ArtifactObservation) => void;
  attackVisual?: string | null;
  animation?: string | null;
  removalVisuals?: boolean;
  statusEffectName?: string;
  statusSourceId?: Id;
  skillName?: string;
  isMagic?: boolean;
  /** Required for a `modifyStat` on satiety, which is party-wide. */
  gameState?: GameState;
  /** The party's Faith, which scales a fear gain. */
  faith?: number;
  /** Takes a fear gain after resistance and returns the part that lands. */
  absorbFearGain?: (character: Character, gain: number) => number;
  /** An immediate heal-over-time pulse shows its cast animation even at full HP. */
  showHealAtFullHp?: boolean;
  /** The caller's own crit roll. Undefined with `rollDamage` set: the base crit chance is rolled here. */
  isCrit?: boolean;
  executeBonus?: { hpPercentThreshold: number; bonusDamagePercent?: number; bonusDamageFlat?: number };
  bonusDamagePercent?: number;
  evadeIncomingArtifactHit?: (targetId: Id) => boolean;
  onEvadedHit?: () => void;
  splitIncomingHit?: (target: Character, rawDamage: number) => { recipient: Character; rawDamage: number }[] | undefined;
  ignoreFearDamagePenalty?: boolean;
  reduceIncomingArtifactHit?: (targetId: Id, damage: number, transferred?: true) => number;
  artifactIncomingReaction?: {
    mitigate(target: Character, damage: number): number;
    resolved(source: Monster, hit: ArtifactDamageTarget): void;
  };
  artifactDirectDamageBonusPercent?: number;
  artifactOffense?: ArtifactOffense;
  fixedArtifactDamage?: number;
  transferred?: true;
  fromConsumable?: boolean;
  fromSkillRecovery?: boolean;
  artifactRecovery?: ArtifactRecovery;
  nativeSummonMultiplier?: number;
  applyOrdinaryFear?: (target: Character, gain: number, hostile: boolean) => number;
  allowArtifactDispel?: boolean;
  cancelHostileStatus?: (target: Character) => boolean;
  stackSource?: Character;
  artifactNoncriticalHealHp?: (targetId: Id) => number | undefined;
  /** Replaces the source's live attack/magicPower as the stat `offenseMultiplierPercent` scales. */
  offensiveStatOverride?: number;
  /** The effect came from the source's own class skill; only these heals get the Acolyte passive boost. */
  castByOwnClassSkill?: boolean;
  /** A shield status placed with this context is this percent larger. */
  shieldBoostPercent?: number;
  /** For a `linksToCasterSummon` status: the summon whose departure expires it. */
  linkedSummonId?: Id;
  /** Called per over-time effect that actually moved the bearer's HP. */
  onDotEffect?: (kind: "damage" | "heal") => void;
  /** Uniform [0, 1) draw for a direct hit or heal (crit, then variance and its rounding). Absent for over-time ticks: no crit, no variance. */
  rollDamage?: () => number;
  /** A multi-hit follow-up after the target fell: rolled and logged as overkill, but nothing is dealt. */
  unapplied?: true;
  /** HP share (0-1) tested against `executeBonus` instead of current HP; an `unapplied` hit passes the share before the felling hit. */
  executeHpFraction?: number;
  /** A status this effect applies is scaled by this percent (100 = unchanged). */
  potencyPercent?: number;
  /** Sets off a detonating status that ran out, in place of a silent expiry. */
  detonate?: (bearer: Actor, active: ActiveStatusEffect) => void;
  /** A device blast: the hit is not turned back on its source by a reflect. */
  noReflect?: boolean;
  /** Adds up the damage a shield soaked from the direct hits resolved with this context. */
  shieldAbsorbed?: { total: number };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function nameOf(actor: Actor): string {
  return actor.name;
}

/** Records monster damage for targeting and the source of a lethal hit for kill rewards. */
export function noteDamageTaken(target: Actor, attackerId: Id | undefined, hpLost: number): void {
  if (!isMonster(target) || hpLost <= 0) return;
  if (target.hp <= 0) target.pendingKillSourceId = attackerId;
  else delete target.pendingKillSourceId;
  if (attackerId === undefined || attackerId === target.id) return;
  target.damageTakenFrom = { ...target.damageTakenFrom, [attackerId]: (target.damageTakenFrom?.[attackerId] ?? 0) + hpLost };
}
