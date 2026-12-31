import type { Character, CombatState, Id, Monster, SkillEffect } from "../types";
import { getReactionVisual } from "../data/combatFx";
import { getStatusEffect, isInert, STATUS_EFFECTS } from "../data/statusEffects";
import { t } from "../data/strings";
import { legacyCombatEntries } from "./artifacts";
import { effectOf, fightStateOf, standing } from "./abilityFight";
import { strikeWith } from "./abilityStrikes";
import { getActorByRef, isUntargetable, livingMonsterRefs, livingTargetableMonsterRefs, type EngineContext } from "./combatRefs";
import { noteAffected } from "./logSession";
import { isActorAlive, isHelpfulStatusEffect, resolveSkillEffect } from "./resolver";

function harmfulStatuses(hero: Character): number {
  return new Set(hero.activeStatusEffects.map((s) => s.statusEffectId).filter((id) => !isHelpfulStatusEffect(getStatusEffect(id)))).size;
}

/** Call as a round starts: each bearer strikes the enemies longest left alone and draws their aim. */
export function pullEnemies(combat: CombatState, ctx: EngineContext): void {
  for (const bearer of ctx.party) {
    const drag = effectOf(bearer, "drag");
    if (!drag || !standing(bearer)) continue;
    const more = effectOf(bearer, "dragMore");
    const last = combat.abilityFight?.[bearer.id]?.dragged ?? {};
    // Never one taken last round; `sort` keeps the standing order among equals.
    const taken = livingTargetableMonsterRefs(combat, ctx)
      .map((ref) => getActorByRef(ref, ctx) as Monster)
      .filter((enemy) => last[enemy.id] !== combat.roundNumber - 1)
      .sort((a, b) => (last[a.id] ?? 0) - (last[b.id] ?? 0))
      .slice(0, 1 + (more?.count ?? 0));
    if (taken.length === 0) continue;
    const lone = livingMonsterRefs(combat, ctx).length === 1 ? more?.percent ?? 0 : 0;
    const harm = (effectOf(bearer, "dragPerHarm")?.percent ?? 0) * harmfulStatuses(bearer);
    const percent = drag.percent * (1 + lone / 100) * (1 + harm / 100);
    const name = legacyCombatEntries(bearer).find((entry) => entry.effect.kind === "drag")!.sourceName;
    for (const enemy of taken) {
      if (!isActorAlive(enemy)) continue;
      (fightStateOf(bearer.id, combat).dragged ??= {})[enemy.id] = combat.roundNumber;
      combat.log.push({ text: t("combat.drags", { source: name, target: enemy.name }), kind: "attack" });
      noteAffected(combat, bearer);
      noteAffected(combat, enemy);
      strikeWith(bearer, enemy, { percent, animation: getReactionVisual("autoDamage"), name }, combat, ctx);
      if (isActorAlive(enemy)) resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: drag.statusEffectId, durationTurns: 1 }, bearer, enemy, { log: combat.log });
    }
  }
}

/** A status another one reads off a single hero, such as a duel's mark. */
function marksOneHero(id: Id): boolean {
  return STATUS_EFFECTS.some((status) => status.resistsOutsiders?.statusEffectId === id);
}

/** The hero an enemy's status reaches: the one who draws harmful statuses, else the one it was aimed at. */
export function statusBearer(effect: SkillEffect, target: Character, fromTelegraph: boolean, party: readonly Character[]): Character {
  if (fromTelegraph || effect.kind !== "applyStatusEffect") return target;
  const ids = [effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? [])].filter((id): id is Id => id !== undefined);
  if (ids.some(marksOneHero) || ids.every((id) => isHelpfulStatusEffect(getStatusEffect(id)))) return target;
  return party.find((hero) => drawsStatuses(hero) && !isUntargetable(hero)) ?? target;
}

export function drawsStatuses(hero: Character): boolean {
  return standing(hero) && effectOf(hero, "bearStatuses") !== undefined;
}
