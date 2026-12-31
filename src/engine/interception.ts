import type { Character, CombatState, Monster, Summon } from "../types";
import { getClass, ownPassiveRank } from "../data/classes";
import { getStatusEffect } from "../data/statusEffects";
import { t } from "../data/strings";
import { isCharacter, type Actor } from "./resolver";
import { weakestAlly } from "./protection";
import { hasStunningStatus, type EngineContext } from "./combat";
import { mostSpentClone, ownedClones } from "./combatSummons";
import { noteDodge } from "./abilityFight";

/**
 * Who takes a monster's single-target hit aimed at `target`: the actor that applied an `interceptsForSource`
 * status to it, while that actor is alive and not stunned, or `target` itself. An actor already in
 * `alreadyTargeted` never takes a second hit from the same cast. Failing that, a passive may redirect it: a Watchful
 * character takes a hit aimed at the lowest-HP-percent ally, or a clone takes a single-target attack.
 */
export function interceptTarget(attacker: Monster, target: Actor, alreadyTargeted: readonly Actor[], combat: CombatState, ctx: EngineContext, singleTarget = true): Actor {
  if (!isCharacter(target)) return target;
  let assigned: Character | null = null;
  for (const active of target.activeStatusEffects) {
    if (!active.sourceId || !getStatusEffect(active.statusEffectId).interceptsForSource) continue;
    const guardian = ctx.party.find((c) => c.id === active.sourceId);
    if (!guardian || !guardian.isAlive || guardian.hp <= 0 || guardian.id === target.id) continue;
    if (hasStunningStatus(guardian) || alreadyTargeted.some((a) => a.id === guardian.id)) continue;
    assigned = guardian;
    break;
  }
  if (!assigned) {
    const guard = passiveGuardian(target, singleTarget, alreadyTargeted, combat, ctx);
    // Artifacts only guard and recover characters, and a hit is redirected once.
    if (guard && !isCharacter(guard)) {
      combat.log.push({ text: t("combat.interpose", { guardian: guard.name, ally: target.name }), kind: "info" });
      noteDodge(target, combat);
      return guard;
    }
    assigned = guard;
  }
  if (singleTarget && ctx.monsterArtifactGuard) {
    const candidates = assigned ? [assigned] : ctx.party.filter((member) =>
      member !== target && member.isAlive && member.hp > 0 && !hasStunningStatus(member)
        && !alreadyTargeted.some((other) => other.id === member.id));
    assigned = ctx.monsterArtifactGuard(target, candidates) ?? assigned;
  }
  if (!assigned) return target;
  combat.log.push({ text: t("combat.interpose", { guardian: assigned.name, ally: target.name }), kind: "info" });
  ctx.monsterIntercepted?.(target, assigned);
  return assigned;
}

interface Protector {
  owner: Character;
  chancePercent: number;
  guard: Character | Summon;
  spend(): void;
}

/** What `owner`'s passive offers against a hit on `target`: its own body for the weakest ally, or a clone. */
function protectorFor(owner: Character, target: Character, weakest: boolean, singleTarget: boolean, alreadyTargeted: readonly Actor[], combat: CombatState, ctx: EngineContext): Protector | null {
  const rank = ownPassiveRank(owner);
  const taken = (actor: Actor) => alreadyTargeted.some((a) => a.id === actor.id);
  if (rank?.interceptWeakestChancePercent) {
    if (!weakest || owner.id === target.id || taken(owner) || combat.watchfulRound?.[owner.id] === combat.roundNumber) return null;
    return { owner, chancePercent: rank.interceptWeakestChancePercent, guard: owner, spend: () => void ((combat.watchfulRound ??= {})[owner.id] = combat.roundNumber) };
  }
  const chancePercent = owner.id === target.id ? rank?.substitutionSelfPercent : rank?.substitutionAllyPercent;
  const substitution = getClass(owner.classId).passiveSkill.substitution;
  const used = combat.substitutions?.[owner.id];
  const uses = used?.round === combat.roundNumber ? used.uses : 0;
  if (!singleTarget || !chancePercent || !substitution || uses >= substitution.perRound) return null;
  const clone = mostSpentClone(ownedClones(owner, ctx).filter((s) => !taken(s)));
  return clone ? { owner, chancePercent, guard: clone, spend: () => void ((combat.substitutions ??= {})[owner.id] = { round: combat.roundNumber, uses: uses + 1 }) } : null;
}

function passiveGuardian(target: Character, singleTarget: boolean, alreadyTargeted: readonly Actor[], combat: CombatState, ctx: EngineContext): Character | Summon | null {
  const living = ctx.party.filter((c) => c.isAlive && c.hp > 0);
  const weakest = weakestAlly(living, ctx.rng)?.id === target.id;
  const protectors = living.flatMap((c) => {
    if (hasStunningStatus(c)) return [];
    return protectorFor(c, target, weakest, singleTarget, alreadyTargeted, combat, ctx) ?? [];
  });
  // Passive protectors try fastest first; equal speeds are drawn.
  while (protectors.length > 0) {
    const speed = Math.max(...protectors.map((p) => p.owner.speed));
    const fastest = protectors.filter((p) => p.owner.speed === speed);
    const protector = fastest.length > 1 ? ctx.rng.pick(fastest) : fastest[0]!;
    protectors.splice(protectors.indexOf(protector), 1);
    if (!ctx.rng.chance(protector.chancePercent / 100)) continue;
    protector.spend();
    return protector.guard;
  }
  return null;
}
