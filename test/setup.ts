import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.DARKEST_TERMINAL_SAVE_DIR = mkdtempSync(join(tmpdir(), "darkest-terminal-test-"));

import { BALANCE } from "../src/data/balanceConfig";

/** Most tests rely on a floor opening with its entrance fight, so temples are off unless a test turns them on. */
export const CONFIGURED_TEMPLE_CHANCE = BALANCE.temple.chance;
BALANCE.temple.chance = 0;

/** Most tests force their rolls, so the speed gap never causes a miss and accuracy adds no debuff chance; `pinAccuracy` brings both back. */
export const CONFIGURED_ACCURACY = { ...BALANCE.combat.accuracy };
Object.assign(BALANCE.combat.accuracy, { baseHitPercent: 100, floorHitPercent: 100, debuffPercentPerPoint: 0 });

export function withTempleChance<T>(chance: number, fn: () => T): T {
  const saved = BALANCE.temple.chance;
  BALANCE.temple.chance = chance;
  try {
    return fn();
  } finally {
    BALANCE.temple.chance = saved;
  }
}

/** For a check against the shipped values: the docs, or a run compared with a process that never loads this file. */
export function withConfiguredAccuracy<T>(fn: () => T): T {
  const saved = { ...BALANCE.combat.accuracy };
  Object.assign(BALANCE.combat.accuracy, CONFIGURED_ACCURACY);
  try {
    return fn();
  } finally {
    Object.assign(BALANCE.combat.accuracy, saved);
  }
}
