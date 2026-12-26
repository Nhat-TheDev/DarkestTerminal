import type { StatusEffectDefinition } from "../types";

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
