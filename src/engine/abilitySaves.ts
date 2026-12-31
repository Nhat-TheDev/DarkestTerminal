import type { Character, CombatState, LogEntry } from "../types";
import { isInert } from "../data/statusEffects";
import { t } from "../data/strings";
import { counterValue, takeFromCounter } from "./abilityCounters";
import { fightStateOf } from "./abilityFight";
import { legacyCombatEffects } from "./artifacts";
import { outcome } from "./damageMath";

// Transient: set while a round resolves, never saved.
const watched = new WeakMap<Character, { party: readonly Character[]; combat: CombatState }>();
const held = new WeakSet<Character>();

/** Sets who can be caught while a round resolves. */
export function watchFalls(party: readonly Character[], combat: CombatState): void {
  for (const hero of party) watched.set(hero, { party, combat });
}

export function forgetFalls(party: readonly Character[]): void {
  releaseHeld(party);
  for (const hero of party) watched.delete(hero);
}

/** True while a hero just caught takes no more damage. */
export function isHeld(hero: Character): boolean {
  return held.has(hero);
}

export function releaseHeld(party: readonly Character[]): void {
  for (const hero of party) held.delete(hero);
}

/** True when `hero`, at 0 HP, is held at 1. */
export function catchFall(hero: Character, log: LogEntry[]): boolean {
  const fight = watched.get(hero);
  if (!fight || hero.hp > 0 || !hero.isAlive) return false;
  for (const bearer of fight.party) {
    if (bearer === hero || !bearer.isAlive || bearer.hp <= 0 || isInert(bearer)) continue;
    for (const effect of legacyCombatEffects(bearer)) {
      if (effect.kind !== "counterSave") continue;
      const price = effect.amount + effect.step * (fight.combat.abilityFight?.[bearer.id]?.saves ?? 0);
      if (counterValue(bearer, effect.counter, fight.combat) < price) continue;
      takeFromCounter(bearer, effect.counter, price, fight.combat);
      const state = fightStateOf(bearer.id, fight.combat);
      state.saves = (state.saves ?? 0) + 1;
      hero.hp = 1;
      held.add(hero);
      log.push({ text: t(`combat.save.${effect.counter}`, { actor: bearer.name, target: hero.name }), kind: "heal", ...outcome(hero, "heal", bearer.id) });
      return true;
    }
  }
  return false;
}
