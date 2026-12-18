import { describe, test, expect } from "bun:test";
import { CONFIGURED_TEMPLE_CHANCE, withTempleChance } from "./setup";
import { findCurveIssues, findCurveWarnings, guardCases, bossBandAt, MIN_GUARD_WIN_RATE, type BenchRow } from "../tools/curve/bench";
import { sampleIndices } from "../tools/curve/benchmark";
import { runRows, workerCount } from "../tools/curve/pool";
import { TEAMS } from "../tools/random-play/team";
import { FINAL_BOSS_ARCHETYPE } from "../src/data/monsters";
import { FOUNDER_FLOOR_DEPTH } from "../src/data/endings";

describe("curve benchmark & workers", () => {
  test("sampleIndices always includes the final boss", async () => {
    const boss = { id: FINAL_BOSS_ARCHETYPE.id, tier: "boss" as const, depth: FOUNDER_FLOOR_DEPTH };
    const other = { ...boss, depth: boss.depth - 1 };
    const guards = Array.from({ length: 108 }, () => other);
    expect(await sampleIndices([...guards, boss, other])).toEqual([0, 25, 50, 75, 108]);
    expect(await sampleIndices([])).toEqual([]);
  });

  test("workerCount and runRows preserve order and reject invalid inputs", async () => {
    expect(workerCount("auto", 1)).toBe(1);
    expect(() => workerCount("0", 4)).toThrow("--workers");
    const cases = guardCases().slice(0, 2);
    const options = { teams: TEAMS.slice(0, 1), level: "avg" as const, precision: 0.05, maxFights: 4 };
    const collect = async (workers: number) => {
      const rows: BenchRow[] = [];
      await runRows(cases, options, workers, true, ({ row }) => rows.push(row));
      return rows;
    };
    const serial = await withTempleChance(CONFIGURED_TEMPLE_CHANCE, () => collect(1));
    expect(await collect(2)).toEqual(serial);
    await expect(runRows([cases[0]!, cases[0]!], options, 2, false, () => {})).rejects.toThrow("Duplicate");
  }, 20000);
});

describe("curve check rules", () => {
  const row = (id: string, tier: "elite" | "boss", depth: number, fields: Partial<BenchRow> = {}): BenchRow => ({
    id, tier, depth, level: 1, fights: 100, winRate: 0.9, winLow: 0.85, winHigh: 0.95, timedOut: 0,
    roundsP10: 1, roundsMedian: 2, roundsP90: 3, hpLost: 0.3, deaths: 0, mpUsed: 0, itemsUsed: 0, teams: [], ...fields,
  });
  const founder = row(FINAL_BOSS_ARCHETYPE.id, "boss", FOUNDER_FLOOR_DEPTH, { winRate: 0.3, winLow: 0.25, winHigh: 0.35, hpLost: 0.8 });

  test("flags guards below minimum win rate and warns when deep bosses sit outside their band", () => {
    const passing = [row("a", "elite", 11), row("a", "boss", 15, { hpLost: 0.4 }), founder];
    expect(findCurveIssues(passing)).toEqual([]);

    const lowGuard = [row("a", "elite", 11, { winRate: 0.1, winLow: 0.05, winHigh: MIN_GUARD_WIN_RATE - 0.01 }), passing[1]!, founder];
    expect(findCurveIssues(lowGuard)).toEqual([expect.stringContaining("a elite 11 wins")]);

    const band = bossBandAt(95)!;
    const outOfBand = [row("a", "boss", 95, { winRate: band.max + 0.2, winLow: band.max + 0.1, winHigh: band.max + 0.3 }), { ...founder, winRate: 0.02, winLow: 0, winHigh: 0.04 }];
    expect(findCurveIssues(outOfBand)).toEqual([]);
    expect(findCurveWarnings(outOfBand)).toEqual([expect.stringContaining("a boss 95 wins")]);
  });
});
