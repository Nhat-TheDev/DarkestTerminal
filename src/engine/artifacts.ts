import type { Character, ArtifactEffect, CombatState, StatusEffectDefinition } from "../types";
import { getArtifact, getArtifactAtGrade } from "../data/artifacts";
import { BALANCE } from "../data/balanceConfig";
import { ARTIFACT_SCALED_STATS } from "../data/artifactRules";
import { ownPassiveRank } from "../data/classes";
import { getStatusEffect } from "../data/statusEffects";
import type { Rng } from "./rng";
import { amountWithFloor, legacyAbilityEntries } from "./abilityEffects";
import { missingHpPercent } from "./abilityFight";
import { counterValue } from "./abilityCounters";

function artifactEntries(character: Character): { effect: ArtifactEffect; sourceName: string }[] {
  return character.equippedArtifacts.flatMap(({ artifactId }) => {
    const artifact = getArtifact(artifactId);
    return artifact.effects.map((effect) => ({ effect, sourceName: artifact.name }));
  });
}

export function legacyCombatEntries(character: Character): { effect: ArtifactEffect; sourceName: string }[] {
  return [...artifactEntries(character), ...legacyAbilityEntries(character)];
}

export function legacyCombatEffects(character: Character): ArtifactEffect[] {
  return legacyCombatEntries(character).map((entry) => entry.effect);
}

/** Percent chance that at least one of two independent percent chances succeeds. */
export function combinePercents(a: number, b: number): number {
  return a + b - (a * b) / 100;
}

export function artifactStackCap(character: Character, definition: StatusEffectDefinition): number {
  const extra = character.equippedArtifacts.some(({ artifactId }) => getArtifact(artifactId).statusStackBonus?.statusEffectId === definition.id);
  return (definition.maxStacks ?? 1) + (extra ? 1 : 0);
}

export function artifactDotReduction(character: Character): number {
  const unique = new Set(character.equippedArtifacts.map(({ artifactId }) => artifactId));
  let multiplier = 1;
  for (const id of unique) multiplier *= 1 - (getArtifact(id).dotDamageReductionPercent ?? 0) / 100;
  return multiplier;
}

export function artifactSkillHealingReceived(character: Character): number {
  const unique = new Set(character.equippedArtifacts.map(({ artifactId }) => artifactId));
  let multiplier = 1;
  for (const id of unique) multiplier *= 1 - (getArtifact(id).skillHealingPenaltyPercent ?? 0) / 100;
  return multiplier;
}

export function blocksConsumableMp(character: Character): boolean {
  return character.equippedArtifacts.some(({ artifactId }) => getArtifact(artifactId).blocksConsumableMp === true);
}

export function alwaysHitChance(character: Character): number {
  return legacyCombatEffects(character).reduce((total, e) => (e.kind === "alwaysHit" && e.on === undefined ? combinePercents(total, e.chance) : total), 0);
}

export function debuffResistPercent(character: Character): number {
  const flat = legacyCombatEffects(character).reduce((total, e) => (e.kind === "debuffResist" ? combinePercents(total, e.percent) : total), 0);
  return combinePercents(flat, missingHpPercent(character, "debuffResist"));
}

function sumOf<K extends ArtifactEffect["kind"]>(character: Character, kind: K, field: "amount" | "percent" | "turns"): number {
  return legacyCombatEffects(character)
    .filter((e): e is Extract<ArtifactEffect, { kind: K }> => e.kind === kind)
    .reduce((sum, e) => sum + ((e as unknown as Record<string, number>)[field] ?? 0), 0);
}

type StatBoostStat = Extract<ArtifactEffect, { kind: "statBoost" }>["stat"];

export function artifactStatBoostSum(character: Character, base: Record<StatBoostStat, number>): Record<StatBoostStat | "accuracy", number> {
  const sums: Record<StatBoostStat | "accuracy", number> = { attack: 0, defense: 0, maxHp: 0, maxMp: 0, magicPower: 0, speed: 0, accuracy: 0 };
  let positiveSpeed = 0;
  let positiveAccuracy = 0;
  for (const { effect } of artifactEntries(character)) {
    if (effect.kind !== "statBoost") continue;
    const delta = amountWithFloor(base[effect.stat], effect);
    if (effect.stat === "speed" && delta > 0) positiveSpeed += delta;
    else sums[effect.stat] += delta;
  }
  for (const { artifactId, grade } of character.equippedArtifacts) {
    const stats = getArtifactAtGrade(artifactId, grade).statPackage;
    if (!stats) continue;
    for (const stat of ARTIFACT_SCALED_STATS) {
      const scale = stats[stat];
      if (!scale || ((stat === "attack" || stat === "magicPower") && base[stat] === 0)) continue;
      const amount = Math.max(scale.flat, Math.round(base[stat] * scale.percent / 100));
      sums[stat] += scale.penalty ? -amount : amount;
    }
    const speed = stats.speed ?? 0;
    if (speed > 0) positiveSpeed += speed;
    else sums.speed += speed;
    const accuracy = stats.accuracy ?? 0;
    if (accuracy > 0) positiveAccuracy += accuracy;
    else sums.accuracy += accuracy;
  }
  sums.speed += Math.min(positiveSpeed, BALANCE.artifacts.permanentSpeedBonusCap);
  sums.accuracy += Math.min(positiveAccuracy, BALANCE.artifacts.permanentAccuracyBonusCap);
  return sums;
}

export function rollDodge(character: Character, rng: Rng, combat: CombatState): boolean {
  // Kept apart by source: a `counterDodge` raises only the chance declared beside it.
  const sources: ArtifactEffect[][] = [
    ...character.equippedArtifacts.map(({ artifactId }) => getArtifact(artifactId).effects),
    legacyAbilityEntries(character).map((entry) => entry.effect),
  ];
  for (const effects of sources) {
    const raised = effects.reduce((total, e) => (e.kind === "counterDodge" ? total + e.chance * counterValue(character, e.counter, combat) : total), 0);
    if (effects.some((e) => e.kind === "dodgeChance" && rng.chance((e.chance + raised) / 100))) return true;
  }
  for (const active of character.activeStatusEffects) {
    const percent = getStatusEffect(active.statusEffectId).dodgePercent ?? 0;
    if (percent > 0 && rng.chance(percent / 100)) return true;
  }
  const dodgePercent = ownPassiveRank(character)?.dodgePercent ?? 0;
  return dodgePercent > 0 && rng.chance(dodgePercent / 100);
}

export function rollPoisonOnHit(character: Character, rng: Rng): Extract<ArtifactEffect, { kind: "poisonOnHit" }> | undefined {
  return legacyCombatEffects(character).find((e): e is Extract<ArtifactEffect, { kind: "poisonOnHit" }> => e.kind === "poisonOnHit" && rng.chance(e.chance / 100));
}

export function totalReflectDamagePercent(character: Character): number {
  return sumOf(character, "reflectDamage", "percent");
}

export function totalLifestealPercent(character: Character): number {
  return sumOf(character, "lifesteal", "percent");
}

/** `baseMaxHp` (class base plus level) is the `minPercent` reference. */
export function totalHealOnKill(character: Character, baseMaxHp: number): number {
  return legacyCombatEffects(character)
    .filter((e): e is Extract<ArtifactEffect, { kind: "healOnKill" }> => e.kind === "healOnKill")
    .reduce((sum, e) => sum + amountWithFloor(baseMaxHp, e), 0);
}

export function autoDamageEntries(character: Character): { effect: Extract<ArtifactEffect, { kind: "autoDamage" }>; sourceName: string }[] {
  return legacyCombatEntries(character).filter(
    (e): e is { effect: Extract<ArtifactEffect, { kind: "autoDamage" }>; sourceName: string } => e.effect.kind === "autoDamage"
  );
}

export function totalExpBoostPercent(party: Character[]): number {
  return party.reduce((sum, c) => sum + sumOf(c, "expBoost", "percent"), 0);
}

export function fearResistMultiplier(character: Character, party: readonly Character[]): number {
  const shared = party.reduce((total, member) => (member.isAlive ? total + sumOf(member, "partyFearResist", "percent") : total), 0);
  return 1 - Math.min(1, (sumOf(character, "fearResist", "percent") + shared) / 100);
}

export function healingBonusPercent(character: Character): number {
  return sumOf(character, "healingBonus", "percent");
}

export function raisedHealing(character: Character, amount: number): number {
  return Math.round((amount * (100 + healingBonusPercent(character))) / 100);
}

export function totalCooldownReduction(character: Character): number {
  return sumOf(character, "cooldownReduction", "turns");
}

export function curseAggroBoostSum(character: Character): number {
  return sumOf(character, "curseAggroBoost", "amount") + character.equippedArtifacts
    .reduce((total, { artifactId, grade }) => total + (getArtifactAtGrade(artifactId, grade).statPackage?.aggro ?? 0), 0);
}
