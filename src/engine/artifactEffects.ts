import { BALANCE } from "../data/balanceConfig";
import { getArtifactAtGrade } from "../data/artifacts";
import type { ArtifactEventToken, ArtifactShieldContribution, Character, CleansedArtifactStatus, Id, Monster } from "../types";
import type { Actor } from "./resolver";

export type ArtifactEffectSource =
  | { kind: "skill"; actorId: Id; ownerId?: Id; skillId: Id; mpPaid: number }
  | { kind: "basicAttack"; actorId: Id }
  | { kind: "item"; actorId: Id; itemId: Id }
  | { kind: "ability"; actorId: Id; abilityId: Id }
  | { kind: "artifact"; actorId: Id; artifactInstanceId: string }
  | { kind: "periodic"; actorId?: Id; statusEffectId: Id; artifactInstanceId?: string }
  | { kind: "passive" | "selfCost"; actorId: Id };

export interface PeriodicDamageContribution {
  actorId?: Id;
  artifactInstanceId?: Id;
  hpLost: number;
}

export type ArtifactObservation = {
  source: ArtifactEffectSource;
  token?: ArtifactEventToken;
  targetId: Id;
} & (
  | {
      kind: "damage";
      hpBefore?: number;
      hpAfter?: number;
      transferred?: true;
      hpLost: number;
      shieldAbsorbed: number;
      shieldBefore?: number;
      brokenArtifactShieldInstanceIds?: string[];
      hostile: boolean;
      targetSpeed: number;
      magic: boolean;
      periodicContributions?: PeriodicDamageContribution[];
      outcome: "immune" | "absorbed" | "damaged" | "barTransition" | "killed";
    }
  | { kind: "fear"; delta: number }
  | { kind: "heal"; effectiveHp: number; effectiveNoncriticalHp: number; preHealHpShare: number }
  | { kind: "status"; statusEffectId: Id; outcome: "applied" | "extended" | "unchanged" | "immune" }
  | ({ kind: "statusRemoved"; harmful: boolean } & CleansedArtifactStatus)
);

/** The shield HP Artifact rules see: an ability's shield is left out. */
export function totalArtifactShield(target: Actor): number {
  return target.artifactShields?.reduce((sum, contribution) => sum + (contribution.ofAbility ? 0 : contribution.amount), 0) ?? 0;
}

export function artifactWearerDirectDamageBonus(owner: Character, target: Monster): number {
  let bonus = 0;
  for (const instance of owner.equippedArtifacts) {
    for (const rule of getArtifactAtGrade(instance.artifactId, instance.grade).rules ?? []) {
      const operation = rule.operations[0];
      if (operation?.kind === "holyBurnPaidSkill" && target.activeStatusEffects.some((status) =>
        status.statusEffectId === operation.statusEffectId && status.artifactOriginInstanceId === instance.instanceId)) {
        bonus += operation.wearerDamageBonusPercent;
      }
    }
  }
  return bonus;
}

export function artifactShieldCapacity(
  target: Actor,
  baseMaxHp: number,
  ceiling: "baseHp" | "currentMaxHp" = "baseHp",
  capacityPercent?: number,
): number {
  if (target.hp <= 0) return 0;
  const balance = BALANCE.artifacts;
  const limit = ceiling === "currentMaxHp"
    ? Math.floor(target.maxHp * balance.shieldCeilingCurrentMaxHpPercent / 100)
    : Math.floor(baseMaxHp * Math.max(balance.shieldCeilingBaseHpPercent, capacityPercent ?? 0) / 100);
  return Math.max(0, limit - (target.artifactShields?.reduce((sum, contribution) => sum + contribution.amount, 0) ?? 0));
}

export function grantArtifactShield(
  target: Actor,
  contribution: ArtifactShieldContribution,
  baseMaxHp: number,
  ceiling: "baseHp" | "currentMaxHp" = "baseHp",
): number {
  if (target.hp <= 0) return 0;
  const capacity = contribution.capacityPercent === undefined
    ? artifactShieldCapacity(target, baseMaxHp, ceiling)
    : Math.floor(baseMaxHp * contribution.capacityPercent / 100);
  const amount = Math.min(Math.floor(contribution.amount), capacity);
  if (amount <= 0) return 0;
  (target.artifactShields ??= []).push({ ...contribution, amount, originalAmount: amount });
  return amount;
}

export function absorbArtifactShield(target: Actor, damage: number): number {
  const shields = target.artifactShields;
  if (!shields || damage <= 0) return 0;

  let remaining = damage;
  while (remaining > 0 && shields.length > 0) {
    const contribution = shields[0]!;
    const spent = Math.min(remaining, contribution.amount);
    remaining -= spent;
    contribution.amount -= spent;
    if (contribution.amount === 0) shields.shift();
  }
  if (shields.length === 0) delete target.artifactShields;
  return damage - remaining;
}
