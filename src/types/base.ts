export type Id = string;

export interface SurvivalStats {
  /** 0.0-100.0, one decimal place. */
  fear: number;
}

/**
 * A gamble on the cast's die (`sides` faces): `winFromFace` or higher wins, and a `coinFlipAlwaysWins`
 * status cannot roll below it. A win resolves the skill as written; a loss skips every `damage` effect, puts each `loseSelfStatuses`
 * entry on the caster and, with `resetCooldownOnLose`, leaves the skill ready again.
 */
export interface CoinFlip {
  sides: number;
  winFromFace: number;
  loseSelfStatuses?: { statusEffectId: Id; durationTurns: number }[];
  resetCooldownOnLose?: boolean;
}
