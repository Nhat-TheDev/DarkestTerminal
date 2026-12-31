import { getClass, ownPassiveRank, passiveRankDef } from "../data/classes";
import type { Actor, ResolveContext } from "./actors";
import type { Character, LogEntry, Monster, SkillDefinition } from "../types";
import { isActorAlive, resolveSkillEffect } from "./resolver";

/** Whether `skill` sets off its reaction on `target`: it was full before the cast. */
export function isReactive(source: Character, skill: SkillDefinition, target: Monster): boolean {
  const max = passiveRankDef(getClass(source.classId).passiveSkill, source.level)?.toxicityMax;
  return !skill.fromItem && skill.toxicity !== undefined && max !== undefined && (target.toxicity?.value ?? 0) >= max;
}

/** The most Toxicity the party's passives let a monster hold; undefined while none of them builds it. */
export function toxicityCap(party: readonly Character[]): number | undefined {
  for (const c of party) {
    const max = ownPassiveRank(c)?.toxicityMax;
    if (max !== undefined) return max;
  }
  return undefined;
}

/** What `skill` landing on `target` does to its Toxicity; undefined for a cast that leaves it alone. Draws nothing. */
export function toxicityAfter(source: Character, skill: SkillDefinition, target: Monster): { from: number; to: number; reaction?: string } | undefined {
  const max = ownPassiveRank(source)?.toxicityMax;
  if (skill.fromItem || !skill.toxicity || max === undefined) return undefined;
  const from = target.toxicity?.value ?? 0;
  return isReactive(source, skill, target)
    ? { from, to: Math.max(0, from - skill.toxicity.spend), reaction: skill.toxicity.reaction.name }
    : { from, to: Math.min(max, from + skill.toxicity.build) };
}

/**
 * What a finished cast leaves on each monster it hit: the Formula rolls, then the Toxicity it builds or,
 * on a reactive one, spends. Reactivity is read before the Toxicity changes.
 */
export function settleFormula(
  source: Character, skill: SkillDefinition, hit: ReadonlySet<Monster>, rolls: boolean,
  ctx: Omit<ResolveContext, "log"> & { rng: { chance(p: number): boolean; pick<T>(list: readonly T[]): T } }, log: LogEntry[],
): void {
  if (skill.fromItem) return;
  const passive = getClass(source.classId).passiveSkill;
  const rank = passiveRankDef(passive, source.level);
  if (!rank) return;
  const { rng, ...apply } = ctx;
  for (const target of hit) {
    const reactive = isReactive(source, skill, target);
    if (rolls && passive.debuffPool?.length && isActorAlive(target as Actor)) {
      const chance = ((rank.procChancePercent ?? 0) + (reactive ? skill.toxicity!.reaction.procChanceBonusPercent ?? 0 : 0)) / 100;
      for (let roll = 0; chance > 0 && roll < (rank.procRolls ?? 1); roll++) {
        if (!rng.chance(chance)) continue;
        resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: rng.pick(passive.debuffPool), durationTurns: rank.durationTurns }, source, target, { ...apply, log });
      }
    }
    const after = toxicityAfter(source, skill, target);
    if (after) target.toxicity = { value: after.to, idleTurns: 0 };
  }
}

/** Runs at the end of each of the monster's turns, taken or lost. */
export function decayToxicity(monster: Monster, party: readonly Character[]): void {
  const toxicity = monster.toxicity;
  if (!toxicity) return;
  const rule = party.map((c) => getClass(c.classId).passiveSkill.toxicity).find((r) => r !== undefined);
  if (!rule) return;
  toxicity.idleTurns += 1;
  if (toxicity.idleTurns > rule.holdTurns) toxicity.value = Math.max(0, toxicity.value - rule.decayPerTurn);
}
