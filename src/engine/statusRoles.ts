import { getStatusEffect, statusFamilyOf } from "../data/statusEffects";
import type { ActiveStatusEffect, StatusEffectDefinition } from "../types";

export function isHelpfulStatusEffect(def: StatusEffectDefinition): boolean {
  if (def.harmful) return false;
  if (def.stuns || def.inert || def.vulnerableTo || def.accuracyPenaltyPercent || def.resistReductionPercent || def.damageTakenByTypePercent || def.healingReceivedReductionPercent) return false;
  if (def.perTurnEffects.some((e) => e.kind === "damage")) return false;
  if (def.perTurnEffects.some((e) => e.kind === "modifyCombatStat" && statDirection(e) < 0)) return false;
  return true;
}

/** Sign of `amount`, or of `minPercent` when `amount` is 0. */
export function statDirection(effect: { amount?: number; minPercent?: number }): number {
  return Math.sign(effect.amount ?? 0) || Math.sign(effect.minPercent ?? 0);
}

/** True for a status whose bearer loses actions to it. */
export function costsActions(def: StatusEffectDefinition): boolean {
  return !!(def.stuns || def.selfHarmOnAct);
}

/** True for a status that means something on a monster. */
export function bothersMonsters(def: StatusEffectDefinition): boolean {
  if (def.stuns || def.silences || def.vulnerableTo || def.accuracyPenaltyPercent || def.resistReductionPercent || def.damageTakenByTypePercent || (def.damageTakenPercent ?? 0) > 0) return true;
  return def.perTurnEffects.some((e) => e.kind === "damage" || (e.kind === "modifyCombatStat" && e.combatStat !== "aggro" && statDirection(e) < 0));
}

export type StatusRole = "buff" | "debuff" | "heal";

export function statusRole(def: StatusEffectDefinition): StatusRole | null {
  const statChanges = def.perTurnEffects.filter((e) => e.kind === "modifyCombatStat");
  if (statChanges.length > 0) return statChanges.some((e) => statDirection(e) < 0) ? "debuff" : "buff";
  if (def.stuns || def.inert || def.accuracyPenaltyPercent) return "debuff";
  if (def.dodgePercent) return "buff";
  if (def.perTurnEffects.some((e) => e.kind === "heal" || e.kind === "restoreMp")) return "heal";
  return null;
}

export type StatusCategory = "dot" | "statMod" | "special";

export function statusCategory(def: StatusEffectDefinition): StatusCategory {
  if (def.tickCategory) return def.tickCategory;
  if (def.perTurnEffects.some((e) => e.kind === "damage" || e.kind === "heal" || e.kind === "restoreMp")) return "dot";
  if (def.perTurnEffects.some((e) => e.kind === "modifyCombatStat")) return "statMod";
  return "special";
}

/** A status of the same family on `held` with more turns left than `turns`, which a new one must not cut short. */
export function longerHeld(def: StatusEffectDefinition, held: ActiveStatusEffect[], turns: number): ActiveStatusEffect | undefined {
  const family = statusFamilyOf(def);
  return held.find((active) => statusFamilyOf(getStatusEffect(active.statusEffectId)) === family && (active.turnsRemaining ?? 0) > turns);
}

/** True when one more stack on a bearer of `held` would turn `def` into a status that costs actions. */
export function completesLostTurn(def: StatusEffectDefinition, held: ActiveStatusEffect[]): boolean {
  return !!def.onMaxStacks && costsActions(getStatusEffect(def.onMaxStacks.statusEffectId))
    && held.some((active) => active.statusEffectId === def.id && (active.stacks ?? 1) + 1 === def.maxStacks);
}
