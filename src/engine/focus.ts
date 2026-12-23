import { getClass, ownPassiveRank } from "../data/classes";
import type { Character, LogEntry, SkillDefinition } from "../types";
import { BALANCE } from "../data/balanceConfig";
import { applyStatusEffectToActor, removeStatusStacks } from "./resolver";

/** What one cast draws from the focus held before it. */
export interface FocusDraw {
  stacks: number;
  damagePercent: number;
  critChancePercent: number;
  critMultiplierPercent?: number;
}

function focusStacks(actor: Character): number {
  const statusEffectId = getClass(actor.classId).passiveSkill.focus?.statusEffectId;
  const held = actor.activeStatusEffects.find((s) => s.statusEffectId === statusEffectId);
  return held ? held.stacks ?? 1 : 0;
}

/** Undefined unless `skill` is the owner's own damaging skill with an MP cost, whether or not this cast pays it. */
export function focusDraw(actor: Character, skill: SkillDefinition): FocusDraw | undefined {
  const { passiveSkill, skills } = getClass(actor.classId);
  const focus = passiveSkill.focus;
  if (!focus || skill.fromItem || !skill.mpCost || !skills.some((s) => s.id === skill.id)) return undefined;
  const stacks = focusStacks(actor);
  if (stacks === 0 || !skill.effects?.some((e) => e.kind === "damage")) return undefined;
  const rank = ownPassiveRank(actor);
  const aoe = skill.target === "allEnemies" ? focus.aoeDamageScalePercent / 100 : 1;
  return {
    stacks,
    damagePercent: stacks * (rank?.focusDamagePercent ?? 0) * aoe,
    critChancePercent: stacks * (rank?.focusCritChancePercent ?? 0),
    critMultiplierPercent: rank?.focusCritMultiplierPercent,
  };
}

/** A stack per point, up to the rank's cap. */
export function gainFocus(actor: Character, points: number, log: LogEntry[]): void {
  const statusEffectId = getClass(actor.classId).passiveSkill.focus?.statusEffectId;
  if (!statusEffectId || !actor.isAlive) return;
  const max = ownPassiveRank(actor)?.focusMax ?? 0;
  for (let i = 0; i < points && focusStacks(actor) < max; i++) {
    applyStatusEffectToActor(actor, statusEffectId, BALANCE.combat.statusLastsFightFromTurns, { log });
  }
}

/** A hit spends every stack drawn, less those a kill keeps; a cast that lands nothing loses a set number. */
export function settleFocus(actor: Character, draw: FocusDraw, landed: boolean, killed: boolean, log: LogEntry[]): void {
  const focus = getClass(actor.classId).passiveSkill.focus!;
  const kept = killed ? ownPassiveRank(actor)?.focusKeptOnKill ?? 0 : 0;
  const spent = landed ? draw.stacks - kept : focus.lostOnTotalMiss;
  if (spent > 0) removeStatusStacks(actor, focus.statusEffectId, spent, { log });
}
