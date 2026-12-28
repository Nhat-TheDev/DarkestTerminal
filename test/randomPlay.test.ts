import { describe, test, expect, spyOn } from "bun:test";
import { Game } from "../src/engine/game";
import { App } from "../src/ui/app";
import {
  findTextLeaks,
  findLongDecimals,
  findInvariantViolations,
  findShownAnswerIssues,
  footerText,
  parseFooter,
  classifyKeyEffect,
  findFooterIssues,
  findLayoutIssues,
} from "../tools/random-play/checks";
import { summarizeRuns } from "../tools/random-play/report";
import { playRun, type RunStats } from "../tools/random-play/bot";
import { MAX_FORECAST_TURNS, planTurn, skillPower, TEAMS } from "../tools/random-play/team";
import { applyDump } from "../tools/dev-save-dump/applyDump";
import { CLASSES, getClass } from "../src/data/classes";
import { MAX_LEVEL } from "../src/data/levelGrowth";
import { spawnMonster } from "../src/data/monsters";
import { enterRoom } from "../src/engine/dungeon";
import { createCharacter } from "../src/engine/party";
import type { SkillDefinition } from "../src/types";
import { sk } from "./helpers";

const FOOTER = "[1-2] Action   │   [b] Party   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit";

describe("random-play checks", () => {
  test("text leaks catch raw ANSI, NaN and unfilled templates, not ordinary text", () => {
    expect(findTextLeaks("│HP 40/40  Fear 2.5│")).toEqual([]);
    expect(findTextLeaks("│Knight [31mLv.1[0m│").map((f) => f.detail)).toEqual([expect.stringContaining("raw ANSI color code")]);
    expect(findTextLeaks("│HP NaN/40│")[0]!.detail).toContain("NaN");
    expect(findTextLeaks("│Entered {{room}}│")[0]!.detail).toContain("template");
  });

  test("long decimals are flagged, one-decimal fear is not", () => {
    expect(findLongDecimals("Fear 12.5")).toEqual([]);
    expect(findLongDecimals("Fear 12.300000001")).toHaveLength(1);
  });

  test("invariants catch duplicate summon ids, an open combat after defeat, NaN stats, and invalid Faith", () => {
    const game = new Game(7);
    expect(findInvariantViolations(game.state, game.ctx)).toEqual([]);
    const summon = { id: "s1", hp: 10, maxHp: 10, attack: 1, defense: 1, magicPower: 1, speed: 1 };
    game.ctx.summons.push({ ...summon } as never, { ...summon } as never);
    game.state.gameOver = "defeat";
    game.state.party[0]!.attack = Number.NaN;
    game.state.faith = 101;
    const details = findInvariantViolations(game.state, game.ctx).map((f) => f.detail);
    expect(details).toContain("two summons share an id");
    expect(details).toContain("character.attack is NaN");
    expect(details).toContain("run is over but a combat is still open");
    expect(details).toContain("faith 101 outside 0..100");
  });

  test("shown reflection answers whose requires fail are flagged", () => {
    const game = new Game(7);
    const answers = [{ requires: [{ lastGambleOutcome: "won" }] }, {}] as never[];
    game.state.lastGamblingDenOutcome = "lost" as never;
    expect(findShownAnswerIssues(game.state, answers).map((f) => f.detail)).toEqual(["a shown answer's requirements do not hold"]);
    expect(findShownAnswerIssues(game.state, answers.slice(1))).toEqual([]);
  });

  test("footer parsing, truncation, dead/hidden keys, and layout checks work", () => {
    const frame = ["┌─Log──┐", "│ x    │", "└──────┘", FOOTER, "", ""].join("\n");
    expect(footerText(frame)).toBe(FOOTER);
    const footer = parseFooter(FOOTER);
    expect([...footer.digits]).toEqual([1, 2]);
    expect(footer.keys).toEqual(expect.arrayContaining(["1", "2", "b", "l", "q", "s"]));
    expect(footer.keys).not.toContain("Ctrl+C");
    expect(findFooterIssues(parseFooter(""))[0]!.type).toBe("missingFooter");
    expect(findFooterIssues(parseFooter("[1-2] Action   │   [b] Party   [l] Lo")).map((f) => f.type)).toEqual(["footerTruncated"]);
    expect(findFooterIssues(footer)).toEqual([]);

    const still = { frameChanged: false, uiChanged: false, stateChanged: false, saveWritten: false };
    expect(classifyKeyEffect({ key: "l", advertised: true, ...still }, footer).failures.map((f) => f.type)).toEqual(["deadKey"]);
    expect(classifyKeyEffect({ key: "3", advertised: false, ...still, stateChanged: true }, footer).failures.map((f) => f.type)).toEqual(["hiddenKey"]);

    const req = { panelTitles: ["Path", "Dungeon"], mainPanelTitle: "Dungeon", minMainRows: 1 };
    expect(findLayoutIssues("┌─Path──┐\n└───────┘", req).failures.map((f) => f.detail)).toEqual(['panel "Dungeon" is not on screen']);
    expect(findLayoutIssues("┌─Path──┐┌─Dungeon──┐\n│       ││ [1] Fight│\n└───────┘└──────────┘", req).failures).toEqual([]);
  });
});

describe("random-play bot and summary", () => {

  test("an economy comparison reports timed-out combat separately from defeat", async () => {
    const result = await playRun({ gameSeed: 1, botSeed: 7920, maxSteps: 5, team: TEAMS[0]!,
      scenario: { name: "Forge timeout", depth: 5, level: 25, roomArg: "boss",
        economy: { throughDepth: 10, payment: "skip", maxCombatRounds: 0 } } });
    expect(result.outcome).toBe("combat timeout");
    expect(result.stats.lastDepth).toBe(5);
    expect(result.stats.forges).toEqual([]);
  });

  test("every team is four different classes, and together they field all of them", () => {
    for (const team of TEAMS) {
      expect(team.members).toHaveLength(4);
      expect(new Set(team.members.map((m) => m.classId)).size).toBe(4);
    }
    expect(new Set(TEAMS.flatMap((t) => t.members.map((m) => m.classId)))).toEqual(new Set(CLASSES.map((c) => c.id)));
  });

  test("the last hero standing never plans a skill that only other allies can take", () => {
    const allyOnly = CLASSES.filter((c) => c.skills.some((s) => s.targetsOtherAlliesOnly));
    expect(allyOnly.length).toBeGreaterThan(0);
    for (const { id, skills } of allyOnly) {
      const team = TEAMS.find((t) => t.members.some((m) => m.classId === id))!;
      const game = new Game(1, team.members.map((m) => m.classId));
      applyDump(game, { level: MAX_LEVEL, floorDepth: 10, roomArg: "entry" });
      const room = game.state.floor.rooms.find((r) => r.type === "boss")!;
      const boss = spawnMonster("skeleton-guard", 10, { tier: "boss" });
      boss.hp = boss.maxHp = 1e9;
      game.ctx.monsters.push(boss);
      room.monsterIds = [boss.id];
      game.state.currentRoomId = room.id;
      enterRoom(game.state, room, game.ctx);
      const hero = game.state.party.find((c) => c.classId === id)!;
      for (const skill of skills) if (skill.slot !== 0 && !skill.targetsOtherAlliesOnly) hero.cooldownsRemaining[skill.id] = 1;
      const planned = () => {
        const turn = planTurn(game, hero, ["tank"]);
        return turn.kind === "skill" && !!turn.skill.targetsOtherAlliesOnly;
      };
      expect([id, planned()]).toEqual([id, true]);
      for (const other of game.state.party) if (other !== hero) Object.assign(other, { hp: 0, isAlive: false });
      expect([id, planned()]).toEqual([id, false]);
    }
  });

  test("runs add up by team, tier and floor", () => {
    const run = (team: string, won: boolean): RunStats => ({ team, startDepth: 1, rooms: 3, guards: [{ depth: 5, tier: "boss", won }], samples: [{ fear: 10, satiety: 80 }], itemsUsed: 1, starvedTurns: 2 });
    const summary = summarizeRuns([run("A", true), run("A", false), run("B", true)]);
    expect(summary.guards.boss).toEqual({ fights: 3, wins: 2 });
    expect(summary.floors).toEqual([{ depth: 5, tier: "boss", wins: 2, fights: 3 }]);
    expect(summary.teams.find((t) => t.team === "A")).toMatchObject({ runs: 2, rooms: 6, fights: 2, wins: 1, fear: 10, satiety: 80 });
  });

  test("plays a short run end to end without the combat animation and collects a gallery", async () => {
    const ticks = spyOn(App.prototype, "tickReveal");
    const result = await playRun({ gameSeed: 1, botSeed: 7920, maxSteps: 40, team: TEAMS[0]! });
    const played = ticks.mock.calls.length;
    ticks.mockRestore();
    expect(played).toBe(0);
    expect(result.steps).toBe(40);
    expect(result.gallery.map((shot) => shot.uiKind)).toEqual(
      expect.arrayContaining(["pickAction", "pickSkill", "skillDetail", "pickTarget"]),
    );
    expect(result.outcome).toBe("max steps");
    expect(result.failures).toEqual([expect.objectContaining({ type: "stepLimit" })]);
  }, 120000);
});

describe("the bot's status forecast", () => {
  test("grows with a status's duration only up to the limit", () => {
    const actor = createCharacter("p1", "Mage", getClass("mage"));
    const target = { ...spawnMonster("dungeon-rat", 1), hp: 100_000, maxHp: 100_000 };
    const poison = (durationTurns: number) => sk("test-poison", { effects: [{ kind: "applyStatusEffect", statusEffectId: "poisoned", durationTurns }] }) as unknown as SkillDefinition;
    const value = (turns: number) => skillPower(poison(turns), actor, 1, [target]);
    expect(value(MAX_FORECAST_TURNS)).toBeGreaterThan(value(MAX_FORECAST_TURNS - 1));
    expect(value(MAX_FORECAST_TURNS + 1)).toBe(value(MAX_FORECAST_TURNS));
  });
});
