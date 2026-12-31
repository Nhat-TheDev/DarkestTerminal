import type { Character, CombatState } from "../types";
import { t } from "../data/strings";
import { effectOf, fightStateOf } from "./abilityFight";
import { resolveSkillEffect } from "./resolver";

/** The order `hero`'s next action would carry out, from a bearer still standing. */
export function waitingOrder(hero: Character, party: readonly Character[], combat: CombatState): { bearer: Character; percent: number } | null {
  for (const bearer of party) {
    if (bearer === hero || !bearer.isAlive || bearer.hp <= 0) continue;
    const waiting = combat.abilityFight?.[bearer.id]?.order;
    if (waiting !== "nextAlly" && !waiting?.includes(hero.id)) continue;
    const order = effectOf(bearer, "order");
    if (order) return { bearer, percent: order.percent };
  }
  return null;
}

/** A new order replaces one still waiting. */
export function giveOrder(bearer: Character, party: readonly Character[], combat: CombatState): void {
  if (!bearer.isAlive || bearer.hp <= 0 || !effectOf(bearer, "order")) return;
  const state = fightStateOf(bearer.id, combat);
  const toAll = effectOf(bearer, "orderToAll");
  if (toAll && (state.ordersCarried ?? 0) >= toAll.every) {
    state.order = party.filter((ally) => ally !== bearer).map((ally) => ally.id);
    delete state.ordersCarried;
  } else state.order = "nextAlly";
  combat.log.push({ text: t("combat.orderGiven", { actor: bearer.name }), kind: "info" });
}

export function carryOutOrder(hero: Character, party: readonly Character[], combat: CombatState): void {
  const waiting = waitingOrder(hero, party, combat);
  if (!waiting) return;
  const { bearer } = waiting;
  const state = fightStateOf(bearer.id, combat);
  if (state.order === "nextAlly") {
    delete state.order;
    const toAll = effectOf(bearer, "orderToAll");
    if (toAll) state.ordersCarried = Math.min(toAll.every, (state.ordersCarried ?? 0) + 1);
  } else {
    const left = state.order!.filter((id) => id !== hero.id);
    if (left.length > 0) state.order = left;
    else delete state.order;
  }
  combat.log.push({ text: t("combat.orderCarried", { actor: hero.name }), kind: "info" });
  const ease = effectOf(bearer, "orderEasesFear");
  if (ease && hero.isAlive) resolveSkillEffect({ kind: "modifyStat", stat: "fear", amount: -ease.amount }, bearer, hero, { log: combat.log });
}
