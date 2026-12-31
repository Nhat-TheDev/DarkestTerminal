import { describe, test, expect } from "bun:test";
import { CONFIGURED_TEMPLE_CHANCE, withConfiguredAccuracy, withTempleChance } from "./setup";
import { benchRow, rowKey, FOUNDER_WIN_RATE_SLACK, BOSS_HP_LOST_TOLERANCE, findCurveIssues, findCurveWarnings, guardCases, BOSS_WIN_RATE, bossWinRateAt, MIN_GUARD_WIN_RATE, findVeteranWarnings, VETERAN_EDGE, guardFight, pairCases, pairSummary, PAIR_DEPTHS, type BenchRow } from "../tools/curve/bench";
import { sampleIndices } from "../tools/curve/benchmark";
import { curveComment } from "../tools/curve/comment";
import { runRows, workerCount } from "../tools/curve/pool";
import { actionOutput, TEAMS } from "../tools/random-play/team";
import { spawnMonster, FINAL_BOSS_ARCHETYPE, GUARD_ROOM_ARCHETYPES } from "../src/data/monsters";
import { ENDING_CHECKPOINT_FLOOR_DEPTH, FOUNDER_FLOOR_DEPTH } from "../src/data/endings";
import { makeCtx, withFixture } from "./helpers";

describe("curve benchmark & workers", () => {
  test("the next release values only the king's own live soldiers without spending them", () => {
    const king = spawnMonster("lich", 100, { tier: "boss" });
    king.telegraphMeter = 3;
    const hero = makeCtx().ctx.party[0]!;
    const soldier = () => ({ ...spawnMonster("skeleton", 100), summonerId: king.id });
    const troops = [{ ...soldier(), hp: 0 }, { ...soldier(), summonerId: "other" }];
    const power = () => actionOutput(100, king, hero, [king, ...troops]);
    const zero = power();
    expect(zero).toBe(actionOutput(100, king, hero, [king]));
    troops.push(soldier());
    const one = power();
    troops.push(soldier());
    expect(one).toBeGreaterThan(zero);
    expect(power()).toBeGreaterThan(one);
    expect(actionOutput(100, king, hero, troops, 1)).toEqual(actionOutput(100, king, hero, [], 1));
    expect(troops.at(-1)!.hp).toBeGreaterThan(0);
  });

  test("sampleIndices always includes the final boss", async () => {
    const boss = { id: FINAL_BOSS_ARCHETYPE.id, tier: "boss" as const, depth: FOUNDER_FLOOR_DEPTH };
    const other = { ...boss, depth: boss.depth - 1 };
    const guards = Array.from({ length: 108 }, () => other);
    expect(await sampleIndices([...guards, boss, other])).toEqual([0, 25, 50, 75, 108]);
    expect(await sampleIndices([])).toEqual([]);
  });

  const cases = guardCases().slice(0, 3);
  const options = { teams: TEAMS.slice(0, 1), level: "avg" as const, precision: 0.05, batchPerTeam: 1, maxFights: 1 };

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
    for (const row of serial) expect(row.fights).toBe(options.maxFights);
    expect(await collect(2)).toEqual(serial);
  }, 20000);
});

describe("curve check rules", () => {
  const row = (id: string, tier: "elite" | "boss", depth: number, fields: Partial<BenchRow> = {}): BenchRow => ({
    id, tier, depth, level: 1, fights: 100, winRate: 0.9, winLow: 0.85, winHigh: 0.95, timedOut: 0,
    roundsP10: 1, roundsMedian: 2, roundsP90: 3, hpLost: 0.3, deaths: 0, mpUsed: 0, itemsUsed: 0, teams: [], ...fields,
  });
  const founder = row(FINAL_BOSS_ARCHETYPE.id, "boss", FOUNDER_FLOOR_DEPTH, { winRate: BOSS_WIN_RATE.final, winLow: 0, winHigh: BOSS_WIN_RATE.final + 0.05, hpLost: 0.8 });

  test("flags guards below minimum win rate and warns when a boss sits too far from the target line", () => {
    const passing = [row("a", "elite", 11), row("a", "boss", 15, { hpLost: 0.4 }), founder];
    expect(findCurveIssues(passing)).toEqual([]);

    const lowGuard = [row("a", "elite", 11, { winRate: 0.1, winLow: 0.05, winHigh: MIN_GUARD_WIN_RATE - 0.01 }), passing[1]!, founder];
    expect(findCurveIssues(lowGuard)).toEqual([expect.stringContaining("a elite 11 wins")]);

    const at = (rate: number) => ({ winRate: rate, winLow: rate - 0.01, winHigh: rate + 0.01 });
    const edge = bossWinRateAt(95) + BOSS_WIN_RATE.tolerance;
    expect(findCurveWarnings([row("a", "boss", 95, at(edge)), founder])).toEqual([]);
    const offLine = [row("a", "boss", 95, at(edge + 0.05)), row("b", "boss", 95, at(edge - 2 * BOSS_WIN_RATE.tolerance - 0.012)), founder];
    expect(findCurveIssues(offLine)).toEqual([]);
    expect(findCurveWarnings(offLine)).toEqual([expect.stringMatching(/^a boss 95 wins.*above/), expect.stringMatching(/^b boss 95 wins.*below/)]);
  });

  test("the target falls to 10% at the checkpoint and stays there until the Founder", () => {
    expect(bossWinRateAt(ENDING_CHECKPOINT_FLOOR_DEPTH)).toBeCloseTo(0.1);
    expect(bossWinRateAt(FOUNDER_FLOOR_DEPTH - 5)).toBeCloseTo(0.1);
    expect(bossWinRateAt(FOUNDER_FLOOR_DEPTH)).toBeLessThan(0.05);
    expect(guardCases().filter(c => c.depth === ENDING_CHECKPOINT_FLOOR_DEPTH)).toHaveLength(GUARD_ROOM_ARCHETYPES.length);
    expect(bossWinRateAt(5)).toBe(BOSS_WIN_RATE.first);
    expect(bossWinRateAt(FOUNDER_FLOOR_DEPTH)).toBeCloseTo(BOSS_WIN_RATE.final);
    expect(bossWinRateAt((5 + ENDING_CHECKPOINT_FLOOR_DEPTH) / 2)).toBeCloseTo((BOSS_WIN_RATE.first + BOSS_WIN_RATE.checkpoint) / 2);
  });

  test("the checkpoint samples each boss equally and the Founder has a strict ceiling", () => {
    const rows = GUARD_ROOM_ARCHETYPES.map(a => row(a.id, "boss", ENDING_CHECKPOINT_FLOOR_DEPTH, { winRate: 0.1, winLow: 0.06, winHigh: 0.16 }));
    expect(findCurveIssues(rows)).toEqual([]);
    expect(findCurveIssues(rows.map(r => ({ ...r, winRate: 0.25, winLow: 0.2, winHigh: 0.3 })))).toHaveLength(1);
    expect(findCurveIssues([{ ...founder, winRate: 0.05 }])).toHaveLength(1);
  });

  test("a final boss above the ceiling fails and reports the hardest guard in the PR comment", () => {
    const guards = [row("easy", "elite", 11), row("hard", "elite", 12, { winRate: 0.4 })];
    const limit = 0.4 + FOUNDER_WIN_RATE_SLACK;
    expect(findCurveWarnings([...guards, { ...founder, winRate: limit }])).not.toContainEqual(expect.stringContaining("hardest guard"));
    const rows = [...guards, { ...founder, winRate: limit + 0.01 }];
    const issues = findCurveIssues(rows);
    expect(issues).toHaveLength(1);
    expect(findCurveWarnings(rows)).toContainEqual(expect.stringContaining("hardest guard (hard elite 12"));
    const comment = curveComment({ label: "head", rows }, null, issues);
    expect(comment).toContain("Check: 1 failure");
    expect(comment).toMatch(/Outside the expected win rate[\s\S]*hardest guard/);
  });

  test("warns when a veteran has it too easy", () => {
    const first = row("a", "elite", 11, { winRate: 0.6, hpLost: 0.5 });
    const veteran = (fields: Partial<BenchRow>) => findVeteranWarnings([first], [{ ...first, ...fields }]);
    expect(veteran({ winRate: first.winRate + VETERAN_EDGE, hpLost: first.hpLost - VETERAN_EDGE })).toEqual([]);
    expect(veteran({ winRate: first.winRate + VETERAN_EDGE + 0.01 })).toEqual([expect.stringContaining("a elite 11 wins")]);
    expect(veteran({ hpLost: first.hpLost - VETERAN_EDGE - 0.01 })).toEqual([expect.stringContaining("a elite 11 takes")]);
  });

  test("the pull request comment lists veteran warnings, and takes a run without a veteran party", () => {
    const rows = [row("a", "elite", 11, { winRate: 0.6, hpLost: 0.5 })];
    const veteran = [{ ...rows[0]!, winRate: rows[0]!.winRate + VETERAN_EDGE + 0.01 }];
    const [warning] = findVeteranWarnings(rows, veteran);
    expect(curveComment({ label: "head", rows, veteran }, null, [])).toContain(`**Too easy for a veteran party (1, not a failure)**\n\n- ${warning}`);
    expect(curveComment({ label: "head", rows }, { label: "base", rows }, [])).not.toContain("veteran party");
  });

  test("boss HP loss may fall below the preceding elite only within tolerance", () => {
    const elite = row("a", "elite", 14);
    const limit = elite.hpLost - BOSS_HP_LOST_TOLERANCE;
    expect(findCurveIssues([elite, row("a", "boss", 15, { hpLost: limit })])).toEqual([]);
    expect(findCurveIssues([elite, row("a", "boss", 15, { hpLost: limit - 0.01 })])).toEqual([expect.stringContaining("less than its elite")]);
  });
});

describe("guard pairs", () => {
  const guard = { id: GUARD_ROOM_ARCHETYPES[0]!.id, tier: "elite" as const, depth: 1 };

  test("a pair fight is won only when both guards fall", () => {
    const other = GUARD_ROOM_ARCHETYPES[1]!.id;
    const fight = (id: string, withId?: string) => guardFight({ ...guard, id, withId }, TEAMS[0]!, 1, 100).won;
    expect(fight(guard.id, other)).toBe(true);
    withFixture([], { baseHp: 1e12, baseAttack: 1e9, baseSpeed: 1e6 }, () => {
      expect(fight(guard.id)).toBe(true);
      expect(fight(guard.id, "fixture-boss")).toBe(false);
      expect(fight("fixture-boss", guard.id)).toBe(false);
    });
  }, 20000);

  test("a pair fight reads the HP lost before any level-up heals it", () => {
    withFixture([], { expReward: 1e9 }, () => {
      const result = guardFight({ ...guard, withId: "fixture-boss" }, TEAMS[0]!, 1, 10);
      expect(result.won).toBe(true);
      expect(result.hpLost).toBeGreaterThan(0);
    });
  });

  test("every two guards are paired once on each floor, whatever their minFloor", () => {
    const cases = pairCases();
    const count = GUARD_ROOM_ARCHETYPES.length;
    expect(cases).toHaveLength((PAIR_DEPTHS.length * count * (count - 1)) / 2);
    expect(new Set(cases.map((c) => `${c.depth} ${[c.id, c.withId].sort()}`)).size).toBe(cases.length);
    expect(cases.every((c) => c.tier === "elite" && c.id !== c.withId)).toBe(true);
    expect(new Set(cases.map(rowKey)).size).toBe(cases.length);
  });

  test("strength runs in a straight line from the least HP lost to the most", () => {
    const row = (id: string, withId: string, depth: number, hpLost: number, winRate: number) =>
      ({ id, withId, depth, tier: "elite", hpLost, winRate }) as BenchRow;
    // Guard averages: a 0.2, b 0.35, c 0.45 on the first floor, and 0.2 more on the second.
    const rows = [0, 0.2].flatMap((more, i) => [
      row("a", "b", i, 0.1 + more, 1), row("a", "c", i, 0.3 + more, 0.5), row("b", "c", i, 0.6 + more, i),
    ]);
    const { guards, winRates } = pairSummary(rows);
    expect(guards.map((g) => [g.id, g.strength])).toEqual([["a", 1], ["b", 6], ["c", 10]]);
    expect(guards[0]!.floors.map((f) => f.hpLost)).toEqual([expect.closeTo(0.2), expect.closeTo(0.4)]);
    expect(guards[0]!.hpLost).toBeCloseTo(0.3);
    expect(guards[0]!.floors.map((f) => f.winRate)).toEqual([0.75, 0.75]);
    expect(winRates).toEqual([{ depth: 0, winRate: 0.5 }, { depth: 1, winRate: expect.closeTo(2.5 / 3) }]);
  });
});
