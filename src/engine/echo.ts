import { getClass, ownPassiveRank } from "../data/classes";
import { getReactionVisual } from "../data/combatFx";
import { getSummonCast } from "../data/summons";
import { t } from "../data/strings";
import type { Character, CombatState, LogEntry, Monster, SkillDefinition, SkillEffect, Summon } from "../types";
import { hasStunningStatus, type EngineContext } from "./combatRefs";
import { rollDebuffResist, withAccuracyBonus } from "./combatHits";
import { expireSummonIfDone, ownedClones, spawnAdditionalSummon } from "./combatSummons";
import { damageMultiplierFor, offensiveStatFor } from "./damageMath";
import { noteAffected, noteSkillTarget } from "./logSession";
import { isActorAlive, resolveSkillEffect } from "./resolver";

/** What the clones repeat: the target, the owner's hit before DEF and crit, and how many times it swung. */
export interface EchoDraw {
  target: Monster;
  damage: number;
  hits: number;
}

export function echoDraw(source: Character, skill: SkillDefinition, effect: SkillEffect, target: Monster): EchoDraw | undefined {
  if (skill.fromItem || !getClass(source.classId).passiveSkill.echo?.skillIds.includes(skill.id) || !ownPassiveRank(source)?.echoPercent) return undefined;
  const offense = (offensiveStatFor(source, skill.isMagic, effect) * (effect.offenseMultiplierPercent ?? 100)) / 100;
  return { target, damage: ((effect.amount ?? 0) + offense) * damageMultiplierFor(source), hits: 0 };
}

/** Each clone that has not attacked this round copies the owner's hits, for one of its actions. */
export function resolveEchoes(source: Character, skill: SkillDefinition, draw: EchoDraw, statuses: SkillEffect[], combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const echo = getClass(source.classId).passiveSkill.echo!;
  const percent = ownPassiveRank(source)!.echoPercent!;
  const { target } = draw;
  for (const clone of ownedClones(source, ctx)) {
    if (draw.hits === 0 || !isActorAlive(target)) return;
    if (clone.attackedRound === combat.roundNumber || clone.actionsTaken >= clone.maxActions || hasStunningStatus(clone)) continue;
    log.push({ text: t("combat.echo", { clone: clone.name, skill: skill.name }), kind: "attack" });
    noteSkillTarget(combat, clone, target, [{ kind: "damage" }, ...statuses], true);
    for (let hit = 0; hit < draw.hits && isActorAlive(target) && isActorAlive(clone); hit++) {
      resolveSkillEffect(
        { kind: "damage", amount: 0, ignoreDefensePercent: echo.ignoreDefensePercent },
        clone,
        target,
        { log, floorDepth: ctx.floorDepth, party: ctx.party, isCrit: false, ignoreFearDamagePenalty: true, offensiveStatOverride: (draw.damage * percent) / 100, nativeSummonMultiplier: ctx.artifactSummonMultiplier?.(source.id) }
      );
    }
    applyEchoStatuses(clone, skill, statuses, echo.statusChanceScalePercent, target, combat, ctx, log);
    clone.actionsTaken += 1;
    clone.echoedRound = combat.roundNumber;
    noteAffected(combat, clone);
    expireSummonIfDone(clone, combat, ctx, log);
  }
}

function applyEchoStatuses(clone: Summon, skill: SkillDefinition, statuses: SkillEffect[], scalePercent: number, target: Monster, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  for (const status of statuses) {
    if (!isActorAlive(target)) return;
    const scaled = { ...status, chance: ((status.chance ?? 1) * scalePercent) / 100 };
    const effect = withAccuracyBonus(scaled, clone, target, false, ctx);
    const resist = rollDebuffResist(effect, target, true, ctx, log, combat);
    if (resist === null ? !ctx.rng.chance(effect.chance!) : resist !== "landed") continue;
    resolveSkillEffect(effect, clone, target, { log, isMagic: skill.isMagic });
  }
}

/** At most one a cast, and only for an owner that already had a clone when it attacked. */
export function spawnBonusClone(source: Character, brokeStealth: boolean, combat: CombatState, ctx: EngineContext, log: LogEntry[]): void {
  const passive = getClass(source.classId).passiveSkill;
  const rank = ownPassiveRank(source);
  if (!passive.cloneSummonCastId || !rank) return;
  const clones = ownedClones(source, ctx);
  if (clones.length >= (rank.maxClones ?? 0)) return;
  const chance = (rank.secondCloneChancePercent ?? 0) / 100;
  if (!(brokeStealth && rank.cloneOnStealthBreak) && !(chance > 0 && ctx.rng.chance(chance))) return;
  const cast = getSummonCast(passive.cloneSummonCastId);
  spawnAdditionalSummon({ kind: "summon", animation: getReactionVisual("passiveSummon", passive.secondCloneAnimation), summonCastId: cast.id }, source, combat, ctx, log, {
    name: passive.bonusCloneNames?.find((name) => !clones.some((clone) => clone.name === name)),
    fromPassive: true,
    logKey: "combat.passiveCloneSpawned",
  });
}
