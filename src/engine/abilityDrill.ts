import type { AbilityEffect, Character, CombatState, DrillStep } from "../types";
import { isInert } from "../data/statusEffects";
import { t } from "../data/strings";
import { fightStateOf, mostWounded, mostWoundedOther } from "./abilityFight";
import { legacyCombatEffects } from "./artifacts";
import { characterBaseStats } from "./party";
import { resolveSkillEffect } from "./resolver";

type Step = Extract<AbilityEffect, { kind: "drillStep" }>;

function stepsOf(hero: Character): Step[] {
  return legacyCombatEffects(hero).filter((effect): effect is Step => effect.kind === "drillStep");
}

/** How many turns a full drill takes, 0 for a hero who has none. */
export function drillTurns(hero: Character): number {
  const steps = stepsOf(hero).length;
  return steps + (steps > 0 && legacyCombatEffects(hero).some((effect) => effect.kind === "drillFinale") ? 1 : 0);
}

/** The steps the hero's next action holds. */
export function drillSteps(hero: Character, combat: CombatState): Step[] {
  const steps = stepsOf(hero);
  const turn = combat.abilityFight?.[hero.id]?.drillTurn ?? 0;
  return turn < steps.length ? [steps[turn]!] : steps;
}

/** The name of the `value`th turn of the hero's drill, null for a hero without one. */
export function drillPositionName(hero: Character, value: number): string | null {
  const steps = stepsOf(hero);
  return steps.length === 0 ? null : t(`ui.drill.${value > steps.length ? "full" : steps[value - 1]!.step}`);
}

/** Where the drill stands. */
export function shownDrill(hero: Character, combat: CombatState): { name: string; value: number; max: number } | null {
  const max = drillTurns(hero);
  if (max === 0) return null;
  const value = (combat.abilityFight?.[hero.id]?.drillTurn ?? 0) + 1;
  return { name: drillPositionName(hero, value)!, value, max };
}

/** Call once an action of the hero's is over: its Guard starts, its Mend heals, and the drill moves on. */
export function finishDrillTurn(hero: Character, party: readonly Character[], combat: CombatState): void {
  const turns = drillTurns(hero);
  if (turns === 0) return;
  const held = drillSteps(hero, combat);
  const state = fightStateOf(hero.id, combat);
  state.drillTurn = ((state.drillTurn ?? 0) + 1) % turns;
  if (!hero.isAlive || isInert(hero)) return;
  const step = (name: DrillStep) => held.find((effect) => effect.step === name);
  const share = legacyCombatEffects(hero).reduce((total, effect) => (effect.kind === "drillShare" ? total + effect.percent : total), 0);
  if (step("guard")) {
    const ally = share > 0 ? mostWounded(party.filter((member) => member !== hero && member.isAlive && !isInert(member))) : undefined;
    state.guarding = ally ? [hero.id, ally.id] : [hero.id];
    const line = ally ? t("combat.drillGuardShared", { actor: hero.name, target: ally.name }) : t("combat.drillGuard", { actor: hero.name });
    combat.log.push({ text: line, kind: "buff" });
  }
  const mend = step("mend");
  if (!mend) return;
  const ally = share > 0 ? mostWoundedOther(hero, party) : undefined;
  recover(hero, hero, mend.percent, combat);
  if (ally) recover(hero, ally, (mend.percent * share) / 100, combat);
}

function recover(source: Character, target: Character, percent: number, combat: CombatState): void {
  if (target.hp >= target.maxHp) return;
  const amount = Math.max(1, Math.round((characterBaseStats(target).maxHp * percent) / 100));
  resolveSkillEffect({ kind: "heal", amount }, source, target, { log: combat.log });
}

/** The share of a direct hit a standing bearer's Guard takes off `hero`. */
export function guardPercent(hero: Character, party: readonly Character[], combat: CombatState): number {
  let total = 0;
  for (const bearer of party) {
    if (!bearer.isAlive || bearer.hp <= 0 || isInert(bearer) || !combat.abilityFight?.[bearer.id]?.guarding?.includes(hero.id)) continue;
    const guard = stepsOf(bearer).find((effect) => effect.step === "guard")?.percent ?? 0;
    const share = legacyCombatEffects(bearer).reduce((sum, effect) => (effect.kind === "drillShare" ? sum + effect.percent : sum), 0);
    total += bearer === hero ? guard : (guard * share) / 100;
  }
  return total;
}
