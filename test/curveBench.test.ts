import { describe, test, expect } from "bun:test";
import { CONFIGURED_TEMPLE_CHANCE, withConfiguredAccuracy, withTempleChance } from "./setup";
import { benchRow, rowKey, FOUNDER_WIN_RATE_SLACK, BOSS_HP_LOST_TOLERANCE, findCurveIssues, findCurveWarnings, guardCases, bossBandAt, MIN_GUARD_WIN_RATE, type BenchRow } from "../tools/curve/bench";
import { sampleIndices } from "../tools/curve/benchmark";
import { curveComment } from "../tools/curve/comment";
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

  const cases = guardCases().slice(0, 3);
  const options = { teams: TEAMS.slice(0, 1), level: "avg" as const, precision: 0.05, batchPerTeam: 2, maxFights: 2 };

  test("benchRow rejects invalid batch sizes", () => {
    for (const batchPerTeam of [0, -1, 1.5, NaN, Infinity]) {
      expect(() => benchRow(cases[0]!, { ...options, batchPerTeam })).toThrow("batchPerTeam");
    }
  });

  test("workerCount caps the pool and rejects zero workers", () => {
    expect(workerCount("auto", 1)).toBe(1);
    expect(() => workerCount("0", 4)).toThrow("--workers");
  });

  test("runRows rejects duplicate guards", async () => {
    await expect(runRows([cases[0]!, cases[0]!], options, 2, false, () => {})).rejects.toThrow("Duplicate");
  });

  test("runRows returns the same ordered rows with one or two workers", async () => {
    const collect = async (workers: number) => {
      const rows: BenchRow[] = [];
      await runRows(cases, options, workers, false, ({ row }) => rows.push(row));
      return rows;
    };
    const serial = await withTempleChance(CONFIGURED_TEMPLE_CHANCE, () => withConfiguredAccuracy(() => collect(1)));
    expect(serial).toHaveLength(3);
    expect(serial.map(rowKey)).toEqual(cases.map(rowKey));
    for (const row of serial) expect(row.fights).toBe(2);
    expect(await collect(2)).toEqual(serial);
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

  test("final boss win rate above the allowance warns in the PR comment without failing", () => {
    const guards = [row("easy", "elite", 11), row("hard", "elite", 12, { winRate: 0.4 })];
    const limit = 0.4 + FOUNDER_WIN_RATE_SLACK;
    expect(findCurveWarnings([...guards, { ...founder, winRate: limit }])).not.toContainEqual(expect.stringContaining("hardest guard"));
    const rows = [...guards, { ...founder, winRate: limit + 0.01 }];
    const issues = findCurveIssues(rows);
    expect(issues).toEqual([]);
    expect(findCurveWarnings(rows)).toContainEqual(expect.stringContaining("hardest guard (hard elite 12"));
    const comment = curveComment({ label: "head", rows }, null, issues);
    expect(comment).toContain("Check: passed");
    expect(comment).toMatch(/Outside the expected win rate[\s\S]*hardest guard/);
  });

  test("boss HP loss may fall below the preceding elite only within tolerance", () => {
    const elite = row("a", "elite", 14);
    const limit = elite.hpLost - BOSS_HP_LOST_TOLERANCE;
    expect(findCurveIssues([elite, row("a", "boss", 15, { hpLost: limit })])).toEqual([]);
    expect(findCurveIssues([elite, row("a", "boss", 15, { hpLost: limit - 0.01 })])).toEqual([expect.stringContaining("less than its elite")]);
  });
});
