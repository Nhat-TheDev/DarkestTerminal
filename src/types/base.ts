export type Id = string;

export interface SurvivalStats {
  /** 0.0-100.0, one decimal place. */
  fear: number;
}

/**
 * One roll per cast, at `winChance` times the caster's `coinFlipWinChanceMultiplier` statuses (at most 1).
 * A win resolves the skill as written; a loss skips every `damage` effect, puts each `loseSelfStatuses`
 * entry on the caster and, with `resetCooldownOnLose`, leaves the skill ready again.
 */
export interface CoinFlip {
  winChance: number;
  loseSelfStatuses?: { statusEffectId: Id; durationTurns: number }[];
  resetCooldownOnLose?: boolean;
}
