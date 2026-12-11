export const SKILL_RULES = {
  targets: ["self", "singleAlly", "allAllies", "singleEnemy", "allEnemies", "singleAllyOrEnemy", "allAlliesAndEnemies"],
  effectTargets: ["self", "allAllies", "allEnemies", "allAlliesAndEnemies"],
  probabilityFields: ["chance", "critChance", "extraHitChance", "winChance"],
  percentChanceFields: ["interceptWeakestChancePercent", "procChancePercent", "critChancePercent", "dodgePercent", "secondCloneChancePercent"],
  integerFieldMinimums: { unlockLevel: 1, procRolls: 1, mpCost: 0, cooldownTurns: 0, usesPerCombat: 0, durationTurns: 0 } as Record<string, number>,
  lockedGroups: ["rankWeights", "debuffPool", "growthSwapStatusIds"],
};
