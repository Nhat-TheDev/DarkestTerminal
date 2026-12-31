import { activeStatusCombatStatSum } from "./party";
import { applyStatusEffectToActor, expireStatusEffect } from "./statuses";
import type { LogEntry, Monster, MonsterBar } from "../types";
import { t } from "../data/strings";
import { getArchetype, getMonsterSkill } from "../data/monsters";
import { isMonster, type Actor } from "./actors";

export const QUARTERS = 4;

/** Quarters of HP gone, counted across bars: the last quarter of a bar is its emptying. A normal enemy has none until it falls. */
export function quartersGone(monster: Monster): number {
  const hp = entryProtected(monster) ? Math.max(1, monster.hp) : monster.hp;
  const quarters = hp <= 0 ? QUARTERS : monster.tier === "normal" ? 0 : Math.floor((QUARTERS * (monster.maxHp - hp)) / monster.maxHp);
  return (monster.barIndex ?? 0) * QUARTERS + quarters;
}

/** Call whenever an actor loses HP: what a monster is healed back before anyone counts stays lost. */
export function noteQuartersLost(actor: Actor): void {
  if (!isMonster(actor)) return;
  const gone = quartersGone(actor);
  if (gone > (actor.quartersLost ?? 0)) actor.quartersLost = gone;
}

export function barsOf(monster: Monster): MonsterBar[] | undefined {
  return monster.tier === "boss" ? getArchetype(monster.archetypeId).bars : undefined;
}

export function entryProtected(monster: Monster): boolean {
  return !!monster.barEntryPending && !!barsOf(monster)?.[monster.barIndex ?? 0]?.protectedEntry;
}

/** A boss whose bar just emptied moves to the next bar at full HP and schedules its entry action; false when it is on its last bar (or has none). */
export function advanceBar(monster: Monster, log: LogEntry[] = []): boolean {
  // Reflections and other direct HP losses can bypass normal hit resolution.
  if (entryProtected(monster)) {
    monster.hp = Math.max(1, monster.hp);
    return false;
  }
  const bars = barsOf(monster);
  const next = (monster.barIndex ?? 0) + 1;
  if (!bars || next >= bars.length || !monster.barBaseHp) return false;
  const expired = bars[next - 1]!.expireOnExitStatusId;
  if (expired) {
    for (const active of monster.activeStatusEffects) {
      if (active.statusEffectId === expired) expireStatusEffect(monster, active, { log });
    }
  }
  const bonus = bars[next]!.attackBonusPercent;
  if (bonus) monster.attack += Math.round((monster.attack - activeStatusCombatStatSum(monster, "attack")) * bonus / 100);
  monster.barIndex = next;
  monster.maxHp = Math.round(monster.barBaseHp * bars[next]!.hpMultiplier);
  monster.hp = monster.maxHp;
  monster.telegraphMeter = 0;
  monster.barEntryPending = true;
  const bar = bars[next]!;
  if (bar.protectedEntry) log.push({ text: t("combat.protectedEntry", { actor: monster.name }), kind: "info" });
  if (bar.protectedEntry === "buff") {
    const skill = getMonsterSkill(bar.onEnterSkillId!);
    const effect = skill.effects![0]!;
    log.push({ text: t("combat.useSkillPlain", { actor: monster.name, skill: skill.name }), kind: "info" });
    applyStatusEffectToActor(monster, effect.statusEffectId!, effect.durationTurns, { log, animation: effect.animation });
  }
  return true;
}
