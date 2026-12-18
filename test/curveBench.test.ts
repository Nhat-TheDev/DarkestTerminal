import { describe, test, expect, spyOn } from "bun:test";
import { CONFIGURED_TEMPLE_CHANCE, withTempleChance } from "./setup";
import { Game } from "../src/engine/game";
import { benchRow, bossBandAt, compareToBaseline, findCurveIssues, findCurveWarnings, guardCases, guardFight, quantile, wilson, MAX_ROUNDS, BATCH_PER_TEAM, MIN_GUARD_WIN_RATE, BOSS_HP_LOST_TOLERANCE, FOUNDER_WIN_RATE_SLACK, type BenchRow, type TeamStats } from "../tools/curve/bench";
import { sampleIndices } from "../tools/curve/benchmark";
import { runRows, workerCount } from "../tools/curve/pool";
import { curveComment } from "../tools/curve/comment";
import { TEAMS, type Team } from "../tools/random-play/team";
import { BALANCE } from "../src/data/balanceConfig";
import { getClass } from "../src/data/classes";
import { FINAL_BOSS_ARCHETYPE, MONSTER_ARCHETYPES } from "../src/data/monsters";
import { BOSS_FLOOR_INTERVAL } from "../src/data/levelGrowth";
import { FOUNDER_FLOOR_DEPTH } from "../src/data/endings";
import { applyStatusEffectToActor } from "../src/engine/resolver";

test("the benchmark samples the final boss even when its position changes", async () => {
  const boss = { id: FINAL_BOSS_ARCHETYPE.id, tier: "boss" as const, depth: FOUNDER_FLOOR_DEPTH };
  const other = { ...boss, depth: boss.depth - 1 };
  const guards = Array.from({ length: 108 }, () => other);
  expect(await sampleIndices([...guards, boss, other])).toEqual([0, 25, 50, 75, 108]);
  expect(await sampleIndices([other, boss])).toEqual([0, 1]);
  expect(await sampleIndices([...guards.slice(0, 25), boss])).toEqual([0, 25]);
  expect(await sampleIndices([boss])).toEqual([0]);
  expect(await sampleIndices([])).toEqual([]);
});

describe("curve workers", () => {
  const options = { teams: TEAMS.slice(0, 1), level: "avg" as const, precision: 0.05, maxFights: BATCH_PER_TEAM };
  const cases = guardCases().slice(0, 3);

  test("caps the pool and rejects invalid counts", () => {
    expect(workerCount("auto", 1)).toBe(1);
    expect(workerCount("1", 4)).toBe(1);
    expect(workerCount("100", 2)).toBeLessThanOrEqual(2);
    for (const value of ["0", "-1", "1.5", "abc"]) expect(() => workerCount(value, 4)).toThrow("--workers");
  });

  test("worker reuse preserves row order, actions and team results", async () => {
    const collect = async (workers: number) => {
      const rows: { row: BenchRow; actions: string }[] = [];
      await runRows(cases, options, workers, true, ({ row, actions }) => rows.push({ row, actions }));
      return rows;
    };
    const serial = await withTempleChance(CONFIGURED_TEMPLE_CHANCE, () => collect(1));
    expect(await collect(2)).toEqual(serial);
  }, 20000);

  test("rejects duplicate cases and propagates worker errors with the guard name", async () => {
    await expect(runRows(cases, options, 0, false, () => {})).rejects.toThrow("pool size");
    await expect(runRows([cases[0]!, cases[0]!], options, 2, false, () => {})).rejects.toThrow("Duplicate");
    const invalid = { ...cases[0]!, id: "missing-guard" };
    await expect(runRows([invalid, { ...invalid, depth: invalid.depth + 1 }], options, 2, false, () => {})).rejects.toThrow("missing-guard");
  }, 20000);
});

describe("guard bench statistics", () => {
  test("tracing keeps seeded results and decisions repeatable", () => {
    const guard = guardCases()[0]!;
    const team = TEAMS[0]!;
    const capture = () => {
      const events: (readonly unknown[])[] = [];
      const result = guardFight(guard, team, 3, 5, undefined, {
        action(event) { events.push(event); },
        fight(name, rounds, counts) {
          expect(name).toBe(team.name);
          expect(rounds).toBeGreaterThan(0);
          expect(counts.decisions).toBeGreaterThan(0);
          expect(counts.repeats).toBeLessThanOrEqual(counts.forecasts);
        },
      });
      expect(events.length).toBeGreaterThan(0);
      return { result, events };
    };
    const first = capture();
    expect(first.result).toEqual(guardFight(guard, team, 3, 5));
    expect(capture()).toEqual(first);
  });

  test("the Wilson interval stays inside 0..1 and narrows with more fights", () => {
    expect(wilson(0, 0)).toEqual([0, 1]);
    const [low, high] = wilson(50, 100);
    expect(low).toBeCloseTo(0.404, 2);
    expect(high).toBeCloseTo(0.596, 2);
    const [allLow, allHigh] = wilson(100, 100);
    expect(allHigh).toBeCloseTo(1, 9);
    expect(allLow).toBeGreaterThan(0.95);
    const [wideLow, wideHigh] = wilson(5, 10);
    expect(wideHigh - wideLow).toBeGreaterThan(high - low);
  });

  test("quantiles use the nearest rank", () => {
    expect(quantile([], 0.5)).toBe(0);
    expect(quantile([5, 1, 3, 2, 4], 0.5)).toBe(3);
    expect(quantile([5, 1, 3, 2, 4], 0.1)).toBe(1);
    expect(quantile([5, 1, 3, 2, 4], 0.9)).toBe(5);
  });
});

describe("guard bench cases", () => {
  const cases = guardCases();

  test("every case is a guard at or below its own floor's tier, and the final boss is on its floor", () => {
    expect(new Set(cases.map((c) => `${c.id}/${c.tier}/${c.depth}`)).size).toBe(cases.length);
    for (const c of cases) {
      const archetype = MONSTER_ARCHETYPES.find((a) => a.id === c.id)!;
      expect(archetype.roles).toContain(c.tier);
      expect(c.depth).toBeGreaterThanOrEqual(archetype.minFloor ?? 0);
      expect(c.tier).toBe(c.depth % BOSS_FLOOR_INTERVAL === 0 ? "boss" : "elite");
    }
    expect(cases).toContainEqual({ id: FINAL_BOSS_ARCHETYPE.id, tier: "boss", depth: FOUNDER_FLOOR_DEPTH });
  });

  test("a fight ends, stays in range, and replays the same from the same seed", () => {
    const guard = cases[0]!;
    const result = guardFight(guard, TEAMS[0]!, 3, 5);
    expect(result.rounds).toBeGreaterThan(0);
    expect(result.rounds).toBeLessThanOrEqual(MAX_ROUNDS);
    expect(result.hpLost).toBeGreaterThanOrEqual(0);
    expect(result.hpLost).toBeLessThanOrEqual(1);
    expect(result.won && result.timedOut).toBe(false);
    expect(guardFight(guard, TEAMS[0]!, 3, 5)).toEqual(result);
  });

  test.each([
    ["Chorus", "bard", "long-march", "breakChannel"],
    ["Tempo", "paladin", "vigil-channel", "holdChannel"],
  ] as const)("the guard executor handles urgent healing while %s channels", (teamName, classId, statusId, method) => {
    const original = Game.prototype.livingCharactersNeedingAction;
    let channelActorId: string | undefined;
    const actions = spyOn(Game.prototype, "livingCharactersNeedingAction").mockImplementation(function (this: Game) {
      if (!channelActorId) {
        const actor = this.state.party.find((c) => c.classId === classId)!;
        channelActorId = actor.id;
        for (const ally of this.state.party) ally.hp = Math.max(1, Math.round(ally.maxHp * 0.2));
        applyStatusEffectToActor(actor, statusId, 2, { log: [] });
      }
      return original.call(this);
    });
    const decision = spyOn(Game.prototype, method);
    try {
      guardFight(cases[0]!, TEAMS.find((t) => t.name === teamName)!, 3, 35);
      expect(decision.mock.calls.some(([ref]) => ref.id === channelActorId)).toBe(true);
    } finally {
      actions.mockRestore();
      decision.mockRestore();
    }
  });

  test("the Grove team's planned guard actions are accepted", () => {
    const grove = TEAMS.find((t) => t.name === "Grove")!;
    const guard = cases.find((c) => c.tier === "boss" && c.depth === 35)!;
    const queue = spyOn(Game.prototype, "queue");
    try {
      guardFight(guard, grove, 1, 38);
      expect(queue.mock.calls.length).toBeGreaterThan(0);
      expect(queue.mock.results.every((result) => result.value === null)).toBe(true);
    } finally {
      queue.mockRestore();
    }
  });

  test("the guard executor queues empty basics while every enemy is airborne", () => {
    const needing = Game.prototype.livingCharactersNeedingAction;
    let applied = false;
    const actions = spyOn(Game.prototype, "livingCharactersNeedingAction").mockImplementation(function (this: Game) {
      if (!applied) {
        applied = true;
        for (const monster of this.ctx.monsters) if (this.state.combat?.combatants.some((c) => c.ref.id === monster.id)) applyStatusEffectToActor(monster, "airborne", 1, { log: [] });
        for (const actor of this.state.party) actor.mp = 0;
        this.state.inventory = {};
      }
      return needing.call(this);
    });
    const queue = spyOn(Game.prototype, "queue");
    try {
      const result = guardFight(cases[0]!, TEAMS[0]!, 3, 5);
      expect(queue.mock.calls.slice(0, 4).every(([, , targets]) => targets.length === 0)).toBe(true);
      expect(queue.mock.results.every((result) => result.value === null)).toBe(true);
      expect(result.rounds).toBeGreaterThan(1);
      expect(result.timedOut).toBe(false);
    } finally {
      queue.mockRestore();
      actions.mockRestore();
    }
  });

  test("a fight takes a Faith: the party ends with more fear at 0 than at 100, and the default is the configured typical level", () => {
    const guard = cases.find((c) => c.id === "skeleton-guard" && c.depth === 15)!;
    const team = TEAMS[0]!;
    const fearAt = (faith: number) => guardFight(guard, team, 3, 10, faith).fear;
    expect(fearAt(0)).toBeGreaterThan(fearAt(100));
    expect(guardFight(guard, team, 3, 10)).toEqual(guardFight(guard, team, 3, 10, BALANCE.faith.typicalLevel));
  });

  test("a wiped party counts as a loss, not as a fight that ran out of rounds", () => {
    const result = guardFight({ id: FINAL_BOSS_ARCHETYPE.id, tier: "boss", depth: FOUNDER_FLOOR_DEPTH }, TEAMS[0]!, 1, 1);
    expect(result.won).toBe(false);
    expect(result.timedOut).toBe(false);
    expect(result.deaths).toBe(TEAMS[0]!.members.length);
  });

  test("a row stops after one batch once precise enough, and at the fight cap otherwise", () => {
    const guard = cases[0]!;
    const teams = TEAMS.slice(0, 1);
    expect(benchRow(guard, { teams, level: "avg", precision: 1, maxFights: 1000 }).fights).toBe(BATCH_PER_TEAM);
    const capped = benchRow(guard, { teams, level: "avg", precision: 0, maxFights: 2 * BATCH_PER_TEAM });
    expect(capped.fights).toBe(2 * BATCH_PER_TEAM);
    expect(capped.teams).toEqual([
      { team: TEAMS[0]!.name, fights: 2 * BATCH_PER_TEAM, winRate: capped.winRate, hpLost: capped.hpLost, deaths: capped.deaths, roundsMedian: capped.roundsMedian },
    ]);
  });

  test("a baseline comparison flags a win rate that moved over 5 points, and a guard only one side holds", () => {
    const row = (id: string, winRate: number): BenchRow => ({
      id, tier: "boss", depth: 5, level: 6, fights: 100, winRate, winLow: 0, winHigh: 1, timedOut: 0,
      roundsP10: 1, roundsMedian: 2, roundsP90: 3, hpLost: 0.1, deaths: 0, mpUsed: 0, itemsUsed: 0, teams: [],
    });
    const changes = compareToBaseline([row("a", 0.9), row("b", 0.5), row("c", 1)], [row("a", 0.88), row("b", 0.6), row("d", 1)]);
    const notable = Object.fromEntries(changes.map((c) => [c.key.split(" ")[0], c.notable]));
    expect(notable).toEqual({ a: false, b: true, c: true, d: true });
    expect(changes.find((c) => c.key.startsWith("b"))!.winRate).toBeCloseTo(-0.1);
  });
});

describe("curve check", () => {
  const row = (id: string, tier: "elite" | "boss", depth: number, fields: Partial<BenchRow> = {}): BenchRow => ({
    id, tier, depth, level: 1, fights: 100, winRate: 0.9, winLow: 0.85, winHigh: 0.95, timedOut: 0,
    roundsP10: 1, roundsMedian: 2, roundsP90: 3, hpLost: 0.3, deaths: 0, mpUsed: 0, itemsUsed: 0, teams: [], ...fields,
  });
  const founder = row(FINAL_BOSS_ARCHETYPE.id, "boss", FOUNDER_FLOOR_DEPTH, { winRate: 0.3, winLow: 0.25, winHigh: 0.35, hpLost: 0.8 });
  const passing = () => [row("a", "elite", 11), row("a", "boss", 15, { hpLost: 0.4 }), founder];

  test("rows that keep every rule pass", () => {
    expect(findCurveIssues(passing())).toEqual([]);
  });

  test("a guard whose whole interval sits below the minimum win rate fails, one that only reaches into it does not", () => {
    const rows = passing();
    rows[0] = { ...rows[0]!, winRate: MIN_GUARD_WIN_RATE - 0.01, winLow: 0.2, winHigh: MIN_GUARD_WIN_RATE + 0.02 };
    rows[2] = { ...founder, winRate: 0.2 };
    expect(findCurveIssues(rows)).toEqual([]);
    rows[0] = { ...rows[0]!, winHigh: MIN_GUARD_WIN_RATE - 0.01 };
    expect(findCurveIssues(rows)).toEqual([expect.stringContaining("a elite 11 wins")]);
  });

  test("a final boss won far more often than the hardest guard fails, one just above it does not", () => {
    const rows = passing();
    rows[1] = { ...rows[1]!, winRate: 0.3 - FOUNDER_WIN_RATE_SLACK / 2 };
    expect(findCurveIssues(rows)).toEqual([]);
    rows[1] = { ...rows[1]!, winRate: 0.3 - 2 * FOUNDER_WIN_RATE_SLACK };
    expect(findCurveIssues(rows)).toEqual([expect.stringContaining("the final boss wins 30%")]);
  });

  describe("expected win rate of a deep boss", () => {
    const lowFounder = { ...founder, winRate: 0.02, winLow: 0, winHigh: 0.04 };
    const deep = (fields: Partial<BenchRow>) => [row("a", "boss", 95, fields), lowFounder];

    test("a boss inside its floor's band passes, even far below the guard minimum", () => {
      const band = bossBandAt(95)!;
      const winRate = (band.min + band.max) / 2;
      expect(winRate).toBeLessThan(MIN_GUARD_WIN_RATE);
      const rows = deep({ winRate, winLow: band.min, winHigh: band.max });
      expect(findCurveIssues(rows)).toEqual([]);
      expect(findCurveWarnings(rows)).toEqual([]);
    });

    test("a boss whose whole interval sits outside its band only warns", () => {
      const band = bossBandAt(95)!;
      const easy = deep({ winRate: band.max + 0.2, winLow: band.max + 0.1, winHigh: band.max + 0.3 });
      expect(findCurveIssues(easy)).toEqual([]);
      expect(findCurveWarnings(easy)).toEqual([expect.stringContaining("a boss 95 wins")]);
      expect(findCurveWarnings(easy)[0]).toContain("above");
      const hard = deep({ winRate: 0, winLow: 0, winHigh: band.min - 0.005 });
      expect(findCurveIssues(hard)).toEqual([]);
      expect(findCurveWarnings(hard)[0]).toContain("below");
    });

    test("a boss whose interval only reaches into the band does not warn", () => {
      const band = bossBandAt(95)!;
      expect(findCurveWarnings(deep({ winRate: band.max + 0.02, winLow: band.max - 0.01, winHigh: band.max + 0.05 }))).toEqual([]);
    });

    test("a floor on a band's lower bound belongs to that band, and floors below the first band have none", () => {
      expect(bossBandAt(100)).not.toBe(bossBandAt(99));
      expect(bossBandAt(FOUNDER_FLOOR_DEPTH)).toBe(bossBandAt(100));
      expect(bossBandAt(15)).toBeUndefined();
    });

    test("a boss on a floor without a band and an elite on any floor still fail below the guard minimum", () => {
      const rows = passing();
      rows[1] = { ...rows[1]!, winRate: 0.1, winLow: 0.05, winHigh: MIN_GUARD_WIN_RATE - 0.01 };
      rows[2] = { ...founder, winRate: 0.1, winLow: 0.05, winHigh: 0.15 };
      expect(findCurveIssues(rows)).toEqual([expect.stringContaining("a boss 15 wins")]);
      expect(findCurveWarnings(rows)).toEqual([]);
    });
  });

  test("a boss taking clearly less HP than its elite on the floors before it fails", () => {
    const rows = passing();
    rows[1] = { ...rows[1]!, hpLost: 0.3 - BOSS_HP_LOST_TOLERANCE / 2 };
    expect(findCurveIssues(rows)).toEqual([]);
    rows[1] = { ...rows[1]!, hpLost: 0.3 - 2 * BOSS_HP_LOST_TOLERANCE };
    expect(findCurveIssues(rows)).toEqual([expect.stringContaining("less than its elite on floor 11")]);
  });
});

describe("curve pull request comment", () => {
  const row = (id: string, winRate: number, team: number = winRate): BenchRow => ({
    id, tier: "boss", depth: 15, level: 1, fights: 100, winRate, winLow: winRate - 0.05, winHigh: winRate + 0.05, timedOut: 0,
    roundsP10: 1, roundsMedian: 10, roundsP90: 20, hpLost: 0.3, deaths: 0, mpUsed: 0, itemsUsed: 0, teams: [{ team: "Bulwark", fights: 100, winRate: team, hpLost: 0.3, deaths: 0, roundsMedian: 10 }],
  });

  test("against a base, it shows each team's figures, every guard that moved, and the check passing", () => {
    const text = curveComment({ label: "`head`", rows: [row("a", 0.9), row("b", 0.5)] }, { label: "`base`", rows: [row("a", 0.88), row("b", 0.7)] }, []);
    expect(text).toContain("**Check: passed** · 2 guards · 200 fights · this PR `head` vs base `base`");
    expect(text).toContain("| All guards | 79.0% → 70.0% (−9.0) | 30% → 30% (±0) | 0.00 → 0.00 (±0.00) | 10 → 10 (±0) | b boss 15 (50%) |");
    expect(text).toContain("| Bulwark | 79.0% → 70.0% (−9.0) | 30% → 30% (±0) | 0.00 → 0.00 (±0.00) | 10 → 10 (±0) | b boss 15 (50%) |");
    expect(text).toContain("### Guards whose win rate moved more than 5 points (1)");
    expect(text).toContain("| b boss 15 | 70% → 50% (−20) | 30% → 30% (±0) | 10 → 10 (±0) |");
  });

  test("without a base, it says so and still lists the failures and the hardest guards", () => {
    const text = curveComment({ label: "`head`", rows: [row("a", 0.9), row("b", 0.2)] }, null, ["b boss 15 wins 20%"]);
    expect(text).toContain("**Check: 1 failure**");
    expect(text).toContain("- b boss 15 wins 20%");
    expect(text).toContain("The base curve is unavailable");
    expect(curveComment({ label: "head", rows: [row("a", 0.9)] }, null, [], TEAMS, true)).toContain("nothing to compare against");
    expect(text.indexOf("| b boss 15 | 20%")).toBeLessThan(text.indexOf("| a boss 15 | 90%"));
  });

  test("it names each team's members and roles, and shows only the PR's figures a base run did not record", () => {
    const old = (r: BenchRow): BenchRow => ({ ...r, teams: r.teams.map((t) => ({ team: t.team, fights: t.fights, winRate: t.winRate }) as TeamStats) });
    const team: Team = { name: "Bulwark", members: [{ classId: TEAMS[0]!.members[0]!.classId, roles: ["tank", "healer"] }] };
    const text = curveComment({ label: "", rows: [row("a", 0.9)] }, { label: "", rows: [old(row("a", 0.8))] }, [], [team]);
    expect(text).toContain("| Bulwark | 80.0% → 90.0% (+10.0) | 30% | 0.00 | 10 | a boss 15 (90%) |");
    expect(text).toContain(`- **Bulwark**: ${getClass(team.members[0]!.classId).name} (tank, healer)`);
  });
});
