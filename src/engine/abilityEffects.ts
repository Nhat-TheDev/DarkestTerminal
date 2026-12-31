import { getAbilityAtLevel } from "../data/abilities";
import type { AbilityEffect, Character, LegacyEquipmentEffect } from "../types";

export type AbilityStatBoostTarget = Extract<AbilityEffect, { kind: "statBoost" }>["stat"];

export function amountWithFloor(base: number, effect: { amount: number; minPercent?: number }): number {
  const floor = Math.round((base * (effect.minPercent ?? 0)) / 100);
  return Math.abs(floor) > Math.abs(effect.amount) ? floor : effect.amount;
}

export function abilityWidenedStatBoost(character: Character, stat: AbilityStatBoostTarget, base: number): number {
  if (!character.equippedAbilityId) return 0;
  return getAbilityAtLevel(character.equippedAbilityId, character.equippedAbilityLevel ?? 0).effects.reduce((sum, effect) => {
    return effect.kind === "statBoost" && effect.stat === stat ? sum + amountWithFloor(base, effect) : sum;
  }, 0);
}

function isLegacyEquipmentEffect(effect: AbilityEffect): effect is LegacyEquipmentEffect {
  return effect.kind !== "statBoost" || effect.stat !== "aggro";
}

export function legacyAbilityEntries(character: Character): { effect: LegacyEquipmentEffect; sourceName: string }[] {
  if (!character.equippedAbilityId) return [];
  const ability = getAbilityAtLevel(character.equippedAbilityId, character.equippedAbilityLevel ?? 0);
  return ability.effects.filter(isLegacyEquipmentEffect).map((effect) => ({ effect, sourceName: ability.name }));
}
