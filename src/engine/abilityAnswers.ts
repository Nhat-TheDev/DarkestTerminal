import type { Character, CombatState, Id, Monster } from "../types";
import { getClass } from "../data/classes";
import { getReactionVisual } from "../data/combatFx";
import { isInert } from "../data/statusEffects";
import { t } from "../data/strings";
import { legacyAbilityEntries } from "./abilityEffects";
import { castPower, fightStateOf, noteSeenSkill, type StruckAfterimage } from "./abilityFight";
import { settleBrokenSeals } from "./abilitySeals";
import { settleBrokenShells } from "./abilityShell";
import { damageLeft, repeatAction, strikeWith } from "./abilityStrikes";
import { legacyCombatEffects } from "./artifacts";
import { actionDefinition } from "./combatQueue";
import { livingTargetableMonsterRefs, sessionSnapshot, type EngineContext } from "./combatRefs";
import { runInSession } from "./logSession";
import { isActorAlive, resolveSkillEffect } from "./resolver";

/** An enemy's action that is over, and the heroes it reached. */
export interface EnemyAction {
  attacker: Monster;
  hit: readonly Character[];
  skillId?: Id;
  afterimages?: readonly StruckAfterimage[];
}

/** What the party's abilities do once an enemy's action is over. */
export function answerEnemyAction(action: EnemyAction, combat: CombatState, ctx: EngineContext): void {
  if (action.skillId) noteSeenSkill(action.skillId, ctx.party, combat);
  settleBrokenShells(combat, ctx);
  settleBrokenSeals(action.attacker, combat, ctx);
  for (const { hero, attacker } of action.afterimages ?? []) repeatFromAfterimage(hero, attacker, combat, ctx);
  if (action.hit.length === 0) return;
  for (const hero of ctx.party) answerBlow(hero, action.attacker, combat, ctx);
}

/** The last damaging action of the hero's, done again on the attacker; a basic attack where no damage is left of it. */
function repeatFromAfterimage(hero: Character, attacker: Monster, combat: CombatState, ctx: EngineContext): void {
  const repeat = legacyCombatEffects(hero).find((effect) => effect.kind === "afterimageRepeat");
  const skillId = combat.abilityFight?.[hero.id]?.lastDamagingSkillId;
  if (!repeat || !skillId) return;
  if (!livingTargetableMonsterRefs(combat, ctx).some((ref) => ref.id === attacker.id)) return;
  const skill = damageLeft(actionDefinition({ kind: "skill", skillId }, hero, ctx))
    ?? actionDefinition({ kind: "skill", skillId: getClass(hero.classId).skills.find((own) => own.slot === 0)!.id }, hero, ctx);
  runInSession(
    combat,
    hero.id,
    () => repeatAction(hero, {
      skill,
      targets: [attacker],
      onlyTargets: true,
      percent: repeat.percent,
      power: castPower(hero, skill, combat, skill.slot !== 0, ctx.party),
      line: t("combat.afterimageRepeat", { skill: skill.name }),
    }, combat, ctx),
    { snapshot: sessionSnapshot(combat, ctx) }
  );
}

/** The first action of a round that hit a hero is answered; one that cannot be struck back leaves the answer ready. */
function answerBlow(hero: Character, attacker: Monster, combat: CombatState, ctx: EngineContext): void {
  if (!hero.isAlive || isInert(hero)) return;
  const entries = legacyAbilityEntries(hero);
  const answer = entries.find((entry) => entry.effect.kind === "answer");
  if (!answer || combat.abilityFight?.[hero.id]?.answeredRound === combat.roundNumber) return;
  if (!livingTargetableMonsterRefs(combat, ctx).some((ref) => ref.id === attacker.id)) return;
  fightStateOf(hero.id, combat).answeredRound = combat.roundNumber;

  const aimed = aimedAt(hero, attacker, combat, ctx);
  const percent = entries.reduce((total, { effect }) => (effect.kind === "answer" || (aimed && effect.kind === "answerAimed") ? total + effect.percent : total), 0);
  runInSession(
    combat,
    hero.id,
    () => {
      combat.log.push({ text: t("combat.abilityAnswer", { actor: hero.name }), kind: "attack" });
      strikeWith(hero, attacker, { percent, animation: getReactionVisual("counterAttack"), name: answer.sourceName }, combat, ctx);
      for (const { effect } of entries) {
        if (effect.kind === "answerStatus" && isActorAlive(attacker)) resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: effect.statusEffectId, durationTurns: effect.durationTurns }, hero, attacker, { log: combat.log });
      }
    },
    { snapshot: sessionSnapshot(combat, ctx) }
  );
}

/** Whether the hero's order this round names `enemy` or every enemy, carried out yet or not. */
function aimedAt(hero: Character, enemy: Monster, combat: CombatState, ctx: EngineContext): boolean {
  return combat.queuedActions.some(({ actor, source, targets }) => {
    if (actor.kind !== "character" || actor.id !== hero.id || source.kind !== "skill") return false;
    if (targets.some((ref) => ref.kind === "monster" && ref.id === enemy.id)) return true;
    const reach = actionDefinition(source, hero, ctx).target;
    return reach === "allEnemies" || reach === "allAlliesAndEnemies";
  });
}
