import type { CombatStat, Monster } from "../types";
import { getArchetype } from "../data/monsters";
import { getStatusEffect } from "../data/statusEffects";
import { t } from "../data/strings";
import { activeStatusCombatStatSum } from "./party";
import type { Rng } from "./rng";
import { getCombatStatValue } from "./damageMath";
import { applyStatusEffectToActor, expireStatusEffect, isHelpfulStatusEffect, isMonster, type Actor, type ResolveContext } from "./resolver";

function shellOf(monster: Monster) {
  return monster.tier === "normal" ? undefined : getArchetype(monster.archetypeId).shell;
}

export function applyShellState(monster: Monster, ctx: ResolveContext): void {
  const def = shellOf(monster)!;
  const id = monster.shell!.state === "intact" ? def.shieldStatusId : def.brokenStatusId;
  const unbuffed = (stat: CombatStat) => getCombatStatValue(monster, stat) - activeStatusCombatStatSum(monster, stat);
  const amountByStat: Partial<Record<CombatStat, number>> = {};
  for (const e of getStatusEffect(id).perTurnEffects) {
    if (e.combatStat) amountByStat[e.combatStat] = Math.round((unbuffed(e.combatStat) * (e.minPercent ?? 0)) / 100);
  }
  applyStatusEffectToActor(monster, id, null, ctx, { amountByStat, minPercent: 0 }, undefined, undefined, undefined, undefined, undefined, undefined, unbuffed("defense"));
}

export function formShell(monster: Monster, _rng: Rng): void {
  if (!shellOf(monster) || monster.shell) return;
  monster.shell = { state: "intact", ownTurnsSinceBreak: 0 };
  applyShellState(monster, { log: [] });
}

export function shellAdjustedDamage(target: Actor, damage: number, isTick: boolean): number {
  return isTick && isMonster(target) && target.shell?.state === "intact" ? 0 : damage;
}

export function breakShell(target: Actor, ctx: ResolveContext): void {
  if (!isMonster(target) || target.shell?.state !== "intact") return;
  const def = shellOf(target)!;
  target.shell = { state: "broken", ownTurnsSinceBreak: 0 };
  ctx.log.push({ text: t("combat.shellBreaks", { actor: target.name }), kind: "info" });
  applyStatusEffectToActor(target, def.breakStatusId, def.breakDurationTurns, { ...ctx, rollDamage: undefined });
  applyShellState(target, ctx);
}

/** Counts the monster's own turns since breaking (the stunned one included); on the configured one the shell re-forms and placed devices survive the cleanse. */
export function advanceShellAfterOwnTurn(monster: Monster, _rng: Rng, ctx: ResolveContext): void {
  if (monster.shell?.state !== "broken" || monster.hp <= 0) return;
  monster.shell.ownTurnsSinceBreak += 1;
  if (monster.shell.ownTurnsSinceBreak < shellOf(monster)!.reformAfterOwnTurns) return;
  for (const active of [...monster.activeStatusEffects]) {
    const status = getStatusEffect(active.statusEffectId);
    if (!status.detonation && !status.stepTrigger && !isHelpfulStatusEffect(status)) expireStatusEffect(monster, active, ctx);
  }
  monster.shell = { state: "intact", ownTurnsSinceBreak: 0 };
  applyShellState(monster, ctx);
  ctx.log.push({ text: t("combat.shellReforms", { actor: monster.name }), kind: "info" });
}
