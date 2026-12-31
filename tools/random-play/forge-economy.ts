import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const saveDir = mkdtempSync(join(tmpdir(), "darkest-terminal-forge-economy-"));
process.env.DARKEST_TERMINAL_SAVE_DIR = saveDir;

try {
  const { playRun, FLOOR_CLEARED } = await import("./bot");
  const { MAX_ROUNDS } = await import("../curve/bench");
  const { levelAt } = await import("./curve");
  const { TEAMS } = await import("./team");
  const { MAX_LEVEL } = await import("../../src/data/levelGrowth");
  const args = process.argv.slice(2);
  const guardOnly = args.at(-1) === "--guard-only";
  if (guardOnly) args.pop();
  const [count = 1, depth = guardOnly ? 75 : 4, firstSeed = 1] = args.map(Number);
  assert(args.length <= 3 && [count, depth, firstSeed].every((number) => Number.isSafeInteger(number) && number > 0)
    && firstSeed + count <= 2 ** 32 && depth <= (guardOnly ? 95 : 89) && depth % 5 === (guardOnly ? 0 : 4),
    "Usage: bun run tools/random-play/forge-economy.ts [seed-count] [start-floor] [first-seed] [--guard-only]");
  const throughDepth = guardOnly ? depth : depth + 6;
  const level = guardOnly ? MAX_LEVEL : Math.round(levelAt(throughDepth)) + 12;
  const expectedVisits = guardOnly ? [depth] : [depth + 1, throughDepth];
  for (let seed = firstSeed; seed < firstSeed + count; seed++) {
    const team = TEAMS[(seed - 1) % TEAMS.length]!;
    for (const payment of ["skip", "coins", "artifact"] as const) {
      const run = await playRun({ gameSeed: seed, botSeed: seed * 7919 + 1, maxSteps: 20_000, team,
        scenario: { name: "Forge economy", depth, level, roomArg: guardOnly ? "boss" : "entry",
          forgePayment: guardOnly ? (payment === "skip" ? "coins" : payment) : undefined,
          economy: { throughDepth, payment, maxCombatRounds: MAX_ROUNDS } } });
      if (!run.stats.forges) throw new Error("The run did not collect Forge visits");
      assert.equal(run.failures.length, 0, JSON.stringify(run.failures.map(({ type, detail }) => ({ type, detail }))));
      if (guardOnly) {
        assert.equal(run.stats.startDepth, depth);
        assert.equal(run.outcome, FLOOR_CLEARED);
        assert.equal(run.stats.forges[0]?.receipt?.payment.kind, payment === "skip" ? undefined : payment);
      }
      if (run.outcome === FLOOR_CLEARED) assert.deepEqual(run.stats.forges.map(({ depth }) => depth), expectedVisits);
      for (const { coinsBefore, coinsAfter, receipt, removed } of run.stats.forges) {
        assert.equal(coinsBefore - coinsAfter, receipt?.payment.kind === "coins" ? receipt.payment.amount : 0);
        const lost = [receipt?.payment.kind === "artifact" ? receipt.payment.instanceId : undefined, receipt?.outcome === "destroyed" ? receipt.targetInstanceId : undefined].filter(Boolean);
        assert.deepEqual(removed.map(({ instanceId }) => instanceId).sort(), lost.sort());
      }
      console.log(JSON.stringify({ seed, team: team.name, preferredPayment: payment, startDepth: depth, startLevel: level, outcome: run.outcome,
        rooms: run.stats.rooms, lastDepth: run.stats.lastDepth, guardsWon: run.stats.guards.filter((guard) => guard.won).length,
        merchantCoinsSpent: run.stats.merchantCoinsSpent, forges: run.stats.forges }));
    }
  }
} finally {
  rmSync(saveDir, { recursive: true, force: true });
}
