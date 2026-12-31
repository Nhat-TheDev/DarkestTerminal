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
import { loopBreakKey, playRun, stateSignature, type RunStats } from "../tools/random-play/bot";
import { counterLimit } from "../src/engine/abilityCounters";
import { BUFF_GAP_ROUNDS, MAX_FORECAST_TURNS, planTurn, skillPower, skillValue, TeamPolicy, TEAMS } from "../tools/random-play/team";
import { ABILITIES, MAX_ABILITY_LEVEL } from "../src/data/abilities";
import { ARTIFACTS } from "../src/data/artifacts";
import { BALANCE } from "../src/data/balanceConfig";
import { emptyMemory } from "../src/engine/memory";
import { Rng } from "../src/engine/rng";
import { applyDump } from "../tools/dev-save-dump/applyDump";
import { CLASSES, getClass, getEffectiveSkill, getSkill } from "../src/data/classes";
import { MAX_LEVEL } from "../src/data/levelGrowth";
import { MONSTER_ARCHETYPES, spawnMonster } from "../src/data/monsters";
import { STATUS_EFFECTS } from "../src/data/statusEffects";
import { enterRoom } from "../src/engine/dungeon";
import { createCharacter } from "../src/engine/party";
import { counterValue } from "../src/engine/abilityCounters";
import { startCombat } from "../src/engine/combat";
import { forecastDamage } from "../src/engine/resolver";
import type { AbilityEffect, AbilityFightState, Character, Monster, SkillDefinition } from "../src/types";
import { sk, withAbility } from "./helpers";

const FOOTER = "[1-2] Action   │   [b] Party   [l] Log   [q] Save   [s] Quicksave   [Ctrl+C] Quit";

describe("random-play loop breaker", () => {
  /** An Rng that hands out `rolls` in order and fails on any draw past them. */
  const rolls = (...values: number[]) => {
    const rng = new Rng(1);
    rng.next = () => {
      const value = values.shift();
      if (value === undefined) throw new Error("unexpected roll");
      return value;
    };
    return rng;
  };
  const skills = parseFooter("[1-7] Skill   [Esc] Back");
  const cont = parseFooter("[l] Log   [Enter] Continue");

  test("backs out of a screen that offers Esc", () => {
    expect(loopBreakKey(rolls(0), skills)).toBe("ESCAPE");
  });

  test("else presses the first digit of the list half the time", () => {
    expect(loopBreakKey(rolls(0.99, 0, 0), skills)).toBe("1");
  });

  test("and the last digit the other half", () => {
    expect(loopBreakKey(rolls(0.99, 0, 0.99), skills)).toBe("7");
  });

  test("presses Enter where the footer has no digit", () => {
    expect(loopBreakKey(rolls(0), cont)).toBe("RETURN");
  });

  test("else draws among every footer key", () => {
    expect(loopBreakKey(rolls(0.99, 0.99, 0.99), skills)).toBe(skills.keys.at(-1)!);
    expect(loopBreakKey(rolls(0.99, 0.99), cont)).toBe(cont.keys.at(-1)!);
  });
});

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

  test("checks flag a broken Memory", () => {
    const [first, second] = ABILITIES;
    const game = new Game(7, undefined, undefined, [first!.id]);
    const memory = { ...emptyMemory(), held: { [first!.id]: { level: 0, spares: 0 } } };
    const details = () => findInvariantViolations(game.state, game.ctx, memory).map((f) => f.detail);
    expect(details()).toEqual([]);
    memory.stardust = -1;
    memory.held[second!.id] = { level: MAX_ABILITY_LEVEL + 1, spares: -1 };
    game.state.party[0]!.equippedAbilityLevel = 2;
    expect(details()).toEqual([
      `${second!.id} level ${MAX_ABILITY_LEVEL + 1} outside 0..${MAX_ABILITY_LEVEL}`,
      `${second!.id} spares -1 is not a whole number >= 0`,
      "Stardust -1 is not a whole number >= 0",
      `hero carries ${first!.id} at level 2, Memory holds level 0`,
    ]);
    delete memory.held[first!.id];
    expect(details()).toContain(`hero carries ${first!.id}, which Memory does not hold`);
  });

  /** A team policy at a game's screens, its rolls taken from `rolls` in order and failing on any draw past them. */
  const atStop = (game: Game, rolls: number[] = []) => {
    const rng = new Rng(1);
    rng.next = () => {
      const value = rolls.shift();
      if (value === undefined) throw new Error("unexpected roll");
      return value;
    };
    const policy = new TeamPolicy(TEAMS[0]!, rng);
    const press = (debugUiState: object, footer = "[Enter] Leave") =>
      policy.chooseKey({ debugUiState, debugGame: game, getListPage: () => 0 } as unknown as App, parseFooter(footer));
    return { press, rolls };
  };
  const NO_ERRAND = 0.25;
  const ERRAND = 0.2499;
  const EXCHANGE = 0;
  const CHANGE = 0.5;

  test("the bot merges what it can at the rest stop, then goes on", () => {
    const [first] = ABILITIES;
    const game = new Game(7);
    const stardust = BALANCE.abilities.mergeCost[first!.rarity][0]!;
    game.memory = { ...emptyMemory(), stardust, held: { [first!.id]: { level: 0, spares: 1 } } };
    const { press } = atStop(game, [NO_ERRAND]);
    expect(press({ kind: "restStop" })).toBe("2");
    expect(press({ kind: "abilityStore" })).toBe("1");
    expect(press({ kind: "abilityDetail", abilityId: first!.id })).toBe("1");
    game.memory.stardust = 0;
    for (const ui of [{ kind: "abilityDetail", abilityId: first!.id }, { kind: "abilityStore" }, { kind: "restStop" }]) {
      expect(press(ui), ui.kind).toBe("RETURN");
    }
  });

  test("one visit in four changes an ability once, and the next floor draws again", () => {
    const [first, second] = ABILITIES;
    const game = new Game(7);
    game.memory = { ...emptyMemory(), stardust: 1000, held: { [first!.id]: { level: 0, spares: 0 }, [second!.id]: { level: 0, spares: 0 } } };
    const { press, rolls } = atStop(game, [ERRAND, CHANGE]);
    expect(press({ kind: "restStop" })).toBe("2");
    rolls.push(0.999999);
    expect(press({ kind: "abilityStore" })).toBe("2");
    expect(press({ kind: "abilityDetail", abilityId: second!.id })).toBe("3");
    rolls.push(0.999999);
    expect(press({ kind: "abilityHero", abilityId: second!.id }, "[1-4] Choose   [Enter] Back")).toBe("4");
    for (const kind of ["abilityStore", "restStop"]) expect(press({ kind }), kind).toBe("RETURN");
    expect(rolls).toEqual([]);
    game.state.floor.depth += 1;
    rolls.push(NO_ERRAND);
    expect(press({ kind: "restStop" })).toBe("RETURN");
    expect(rolls).toEqual([]);
  });

  test("one visit in four hands on an Artifact once, never a Cursed one", () => {
    const game = new Game(7);
    const [giver, taker] = game.state.party;
    const cursed = ARTIFACTS.find((a) => a.isCursed)!;
    const plain = ARTIFACTS.find((a) => !a.isCursed)!;
    giver!.equippedArtifacts = [cursed, plain].map((a, i) => ({ instanceId: `g${i}`, artifactId: a.id, grade: 0 as const }));
    const { press, rolls } = atStop(game, [ERRAND, EXCHANGE]);
    expect(press({ kind: "restStop" })).toBe("1");
    rolls.push(0);
    expect(press({ kind: "exchangeArtifact" })).toBe("2");
    rolls.push(0);
    expect(press({ kind: "exchangeHero", instanceId: "g1" })).toBe("1");
    for (const kind of ["exchangeArtifact", "restStop"]) expect(press({ kind }), kind).toBe("RETURN");

    // A taker with something to give back is asked which, and that answer ends the errand.
    taker!.equippedArtifacts = [{ instanceId: "t0", artifactId: plain.id, grade: 0 }];
    game.state.floor.depth += 1;
    rolls.push(ERRAND, EXCHANGE);
    expect(press({ kind: "restStop" })).toBe("1");
    rolls.push(0);
    expect(press({ kind: "exchangeHero", instanceId: "g1" })).toBe("1");
    rolls.push(0);
    expect(press({ kind: "exchangeReturn", instanceId: "g1", characterId: taker!.id }, "[1-2] Choose   [Enter] Back")).toBe("1");
    expect(press({ kind: "restStop" })).toBe("RETURN");
  });

  test("the bot stays at no rest stop screen with nothing to do, and lets go of a listed row", () => {
    const [first] = ABILITIES;
    const game = new Game(7);
    game.memory = { ...emptyMemory(), held: { [first!.id]: { level: 0, spares: 1 } } };
    const { press, rolls } = atStop(game, [ERRAND, CHANGE]);
    for (const kind of ["restStop", "exchangeArtifact", "exchangeHero", "exchangeReturn", "abilityStore", "abilityHero"]) {
      expect(press({ kind }), kind).toBe("RETURN");
    }
    expect(press({ kind: "abilityDetail", abilityId: first!.id })).toBe("RETURN");
    const rows = [0, 0.5, 0.999999].map((roll) => {
      rolls.push(roll);
      return press({ kind: "memoryFull" }, "[1-3] Choose");
    });
    expect(rows).toEqual(["1", "2", "3"]);
  });

  test("the bot takes on the elite pair unless it needs rest", () => {
    const game = new Game(7);
    game.state.satiety = 100;
    const { press } = atStop(game);
    const atPair = () => press({ kind: "eventGuardPair" }, "[1-2] Choose");
    expect(atPair()).toBe("1");
    game.state.party[0]!.hp = 1;
    expect(atPair()).toBe("2");
  });

  test("a change to Memory alone counts as a change to the run", () => {
    const game = new Game(7);
    const before = stateSignature(game);
    game.memory.stardust += 1;
    expect(stateSignature(game)).not.toBe(before);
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

  test("the bot starts from a Memory that holds what its heroes carry", async () => {
    const result = await playRun({ gameSeed: 1, botSeed: 7920, maxSteps: 1, team: TEAMS[0]! });
    expect(result.failures.filter((f) => f.type === "invariant")).toEqual([]);
  });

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

const BOLT = "arcane-bolt";
const REVIVES = STATUS_EFFECTS.find((status) => status.reviveHpPercent)!.id;
const BARRED = MONSTER_ARCHETYPES.find((monster) => monster.bars && monster.bars.length > 1)!.id;

/** A Mage carrying a made-up ability in a fight with enemies too tough to finish, holding no items. */
function fight(effects: AbilityEffect[], body: (f: { game: Game; hero: Character; foes: Monster[]; state: () => AbilityFightState; plan: () => [string, string | undefined] }) => void, { enemies = 1, level = 1, guardRoom = true, lead = "mage" } = {}): void {
  withAbility(effects, (id) => {
    const game = new Game(1, [...new Set([lead, "knight", "rogue", "acolyte", "mage"])].slice(0, 4), undefined, [id]);
    if (level > 1) applyDump(game, { level, floorDepth: 1, roomArg: "entry" });
    const hero = game.state.party[0]!;
    const foes = Array.from({ length: enemies }, () => spawnMonster("dungeon-rat", 1));
    for (const foe of foes) foe.hp = foe.maxHp = 100_000;
    game.ctx.monsters.push(...foes);
    game.state.inventory = {};
    game.state.combat = startCombat(game.state.currentRoomId, foes.map((f) => f.id), game.ctx, false);
    // A guard fight spends MP freely.
    game.state.floor.rooms.find((r) => r.id === game.state.currentRoomId)!.type = guardRoom ? "boss" : "combat";
    body({
      game,
      hero,
      foes,
      state: () => ((game.state.combat!.abilityFight ??= {})[hero.id] ??= { damagingActions: 0 }),
      plan: () => {
        const turn = planTurn(game, hero, ["striker"]);
        return turn.kind === "skill" ? [turn.skill.id, turn.target?.id] : [turn.item.id, turn.target?.id];
      },
    });
  });
}

/** The least the Mage's basic attack can deal to `foe` with nothing added. */
const leastBolt = (hero: Character, foe: Monster) =>
  forecastDamage(getSkill(BOLT).effects![0]!, hero, foe, { isCrit: false, isMagic: true, ownStrike: true, rollDamage: () => 0 });

describe("the bot playing an ability", () => {
  const STANCE: AbilityEffect[] = [{ kind: "counter", on: "hitTaken", counter: "stance", amount: 1, limit: 1 }, { kind: "counterDamage", counter: "stance", percent: 50 }];

  test.each([
    ["a stored counter", STANCE, (state: AbilityFightState) => (state.counters = { stance: 1 })],
    ["output banked for the cast", [{ kind: "expBoost", percent: 1 }], (state: AbilityFightState) => (state.readyOutput = 50)],
    ["the pack's bonus", [{ kind: "packHunt", percent: 50 }], (state: AbilityFightState, foe: Monster) => (state.hitByOthers = { [foe.id]: ["an-ally"] })],
  ] as const)("finishes with the basic attack once %s makes it enough", (_, effects, give) => {
    fight([...effects], ({ hero, foes: [foe], state, plan }) => {
      foe!.hp = leastBolt(hero, foe!) + 1;
      expect(plan()[0]).not.toBe(BOLT);
      give(state(), foe!);
      expect(plan()[0]).toBe(BOLT);
    });
  });

  test("counts the strikes a basic attack adds", () => {
    for (const [effects, expected] of [[[{ kind: "expBoost", percent: 1 }], false], [[{ kind: "extraStrike", percent: 100 }], true]] as const) {
      fight([...effects], ({ hero, foes: [foe], plan }) => {
        foe!.hp = leastBolt(hero, foe!) + 1;
        expect(plan()[0] === BOLT).toBe(expected);
      });
    }
  });

  test("trusts a hit on the watched enemy, however poor its aim", () => {
    fight([{ kind: "alwaysHit", chance: 100, on: "watched" }], ({ hero, foes: [foe], state, plan }) => {
      hero.activeStatusEffects.push({ statusEffectId: "blinded", turnsRemaining: 3 });
      foe!.hp = leastBolt(hero, foe!);
      expect(plan()[0]).not.toBe(BOLT);
      state().watched = { targetId: foe!.id, streak: 1 };
      expect(plan()[0]).toBe(BOLT);
    });
  });

  const WELL: AbilityEffect[] = [{ kind: "counter", on: "mpPaid", counter: "wellspring", amount: 100, limit: 10 }, { kind: "counterMp", counter: "wellspring" }];

  test("draws a full Wellspring, not one still filling", () => {
    fight(WELL, ({ hero, state, plan }) => {
      hero.mp = hero.maxMp - 20;
      state().counters = { wellspring: 9 };
      expect(plan()[0]).not.toBe(BOLT);
      state().counters = { wellspring: 10 };
      expect(plan()[0]).toBe(BOLT);
    });
  });

  test("draws whatever it holds when the best skill is out of reach", () => {
    fight(WELL, ({ game, hero, state, plan }) => {
      // Against one enemy the pillar is the strongest thing this Mage knows, and Fireball is what is left.
      const price = (id: string) => getEffectiveSkill(getSkill(id), hero.level).mpCost;
      hero.mp = price("fire-pillar") - 1;
      expect(hero.mp).toBeGreaterThanOrEqual(price("fireball"));
      expect(plan()[0]).not.toBe(BOLT);
      state().counters = { wellspring: 1 };
      expect(counterValue(hero, "wellspring", game.state.combat!)).toBe(1);
      expect(plan()[0]).toBe(BOLT);
    }, { level: 25 });
  });

  test("in an ordinary room, draws nothing to reach a skill it would not cast there", () => {
    for (const guardRoom of [true, false]) {
      fight(WELL, ({ hero, state, plan }) => {
        const price = (id: string) => getEffectiveSkill(getSkill(id), hero.level).mpCost;
        // The pillar is then the dearest skill in reach of the MP, which an ordinary fight does not spend on.
        hero.cooldownsRemaining = { "frost-lance": 2, "lightning-storm": 2 };
        hero.maxMp = 100;
        hero.mp = price("fire-pillar") - 1;
        state().counters = { wellspring: 1 };
        expect(plan()[0] === BOLT).toBe(guardRoom);
      }, { level: 25, guardRoom });
    }
  });

  test("forecasts each added strike with its own weaker offense against defense", () => {
    fight([{ kind: "extraStrike", percent: 50 }], ({ hero, foes: [foe], plan }) => {
      hero.magicPower = 100;
      foe!.defense = 40;
      const whole = leastBolt(hero, foe!);
      const bolt = getSkill(BOLT).effects![0]!;
      const strike = forecastDamage({ ...bolt, offenseMultiplierPercent: Math.round(bolt.offenseMultiplierPercent! / 2) }, hero, foe!, { isCrit: false, isMagic: true, ownStrike: true, rollDamage: () => 0 });
      expect(whole + strike).toBeLessThan(Math.floor(whole * 1.5));
      foe!.hp = whole + strike + 1;
      expect(plan()[0]).not.toBe(BOLT);
      foe!.hp = whole + strike;
      expect(plan()[0]).toBe(BOLT);
    });
  });

  test("counts the share that comes back to a lone enemy", () => {
    for (const [effects, expected] of [[[{ kind: "expBoost", percent: 1 }], false], [[{ kind: "spread", percent: 50, durationTurns: 1 }], true]] as const) {
      fight([...effects], ({ hero, foes: [foe], plan }) => {
        const least = leastBolt(hero, foe!);
        foe!.hp = least + Math.round(least / 2);
        expect(plan()[0] === BOLT).toBe(expected);
      });
    }
  });

  test("values a single-target attack at what its share does to the others too", () => {
    const share: AbilityEffect = { kind: "spread", percent: 50, durationTurns: 1 };
    const worth = (effects: AbilityEffect[]) => {
      let value = 0;
      fight(effects, ({ game, hero, foes }) => {
        value = skillPower(getSkill(BOLT), hero, foes.length, foes, { party: game.state.party, combat: game.state.combat! });
      }, { enemies: 3 });
      return value;
    };
    const plain = worth([{ kind: "expBoost", percent: 1 }]);
    expect(worth([share])).toBeCloseTo(plain + Math.round(plain / 2));
    expect(worth([share, { kind: "spreadToAll" }])).toBeCloseTo(plain + 2 * Math.round(plain / 2));
  });

  test("counts a harmful status on the watched enemy as certain", () => {
    const curse = (chance: number | undefined, rider: boolean) => sk("made-curse", { target: "singleEnemy", effects: [rider
      ? { kind: "damage", amount: 10, onHitStatus: { statusEffectId: "poisoned", durationTurns: 3, chance } }
      : { kind: "applyStatusEffect", statusEffectId: "poisoned", durationTurns: 3, chance }] }) as unknown as SkillDefinition;
    fight([{ kind: "alwaysHit", chance: 100, on: "watched" }], ({ game, hero, foes, state }) => {
      const value = (skill: SkillDefinition) => skillPower(skill, hero, 1, foes, { party: game.state.party, combat: game.state.combat! });
      const [sure, sureRider] = [value(curse(undefined, false)), value(curse(undefined, true))];
      expect(value(curse(0.5, false))).toBeLessThan(sure);
      expect(value(curse(0.5, true))).toBeLessThan(sureRider);
      state().watched = { targetId: foes[0]!.id, streak: 1 };
      expect(value(curse(0.5, false))).toBeCloseTo(sure);
      expect(value(curse(0.5, true))).toBeCloseTo(sureRider);
    });
  });

  test("keeps the pack's own bonus for a skill that also puts a status on its caster", () => {
    const braced = sk("made-braced", { target: "singleEnemy", effects: [{ kind: "damage", amount: 40 }, { kind: "applyStatusEffect", statusEffectId: "braced", target: "self", durationTurns: 2 }] }) as unknown as SkillDefinition;
    fight([{ kind: "packHunt", percent: 50 }, { kind: "packCall", percent: 30 }], ({ game, hero, foes, state }) => {
      const value = () => skillPower(braced, hero, 1, foes, { party: game.state.party, combat: game.state.combat! });
      const plain = value();
      // Its own call is for the others.
      state().called = { [foes[0]!.id]: "allyAndSummons" };
      expect(value()).toBe(plain);
      state().hitByOthers = { [foes[0]!.id]: ["an-ally"] };
      expect(value()).toBeGreaterThan(plain);
    });
  });

  test("adds strikes that are not the Stealth critical", () => {
    const hit = (effects: AbilityEffect[], hidden: boolean) => {
      let value = 0;
      fight(effects, ({ game, hero, foes }) => {
        if (hidden) hero.activeStatusEffects.push({ statusEffectId: "stealthed", turnsRemaining: 2 });
        value = skillPower(getSkill(BOLT), hero, 1, foes, { party: game.state.party, combat: game.state.combat! });
      });
      return value;
    };
    const none: AbilityEffect[] = [{ kind: "expBoost", percent: 1 }];
    expect(hit(none, true)).toBeGreaterThan(hit(none, false));
    expect(hit([{ kind: "extraStrike", percent: 100 }], true)).toBeCloseTo(hit(none, true) + hit(none, false));
  });

  test("weighs a buff against the strongest attack while a draw is planned", () => {
    fight(WELL, ({ game, hero, foes: [foe], state, plan }) => {
      const [basic, buff] = [getClass("warlock").skills[0]!.id, "blood-pact"];
      const value = (id: string) => skillValue(getSkill(id), hero, 1, [foe!], { party: game.state.party, combat: game.state.combat! });
      // An opening lowers the bar a buff has to clear.
      foe!.defense = 40;
      foe!.activeStatusEffects.push({ statusEffectId: "weakened", turnsRemaining: 3, appliedAmounts: { defense: -6 } });
      game.state.combat!.roundNumber = 2 * BUFF_GAP_ROUNDS;
      hero.mp = hero.maxMp / 2;
      state().counters = { wellspring: 10 };
      expect(value(buff!)).toBeGreaterThan(value(basic!) / 2);
      expect(plan()[0]).toBe(basic!);
    }, { lead: "warlock", level: 25 });
  });

  test("stays on the watched enemy until another can be finished", () => {
    fight([{ kind: "alwaysHit", chance: 100, on: "watched" }], ({ hero, foes: [weak, watched], state, plan }) => {
      weak!.hp = 90_000;
      expect(plan()[1]).toBe(weak!.id);
      state().watched = { targetId: watched!.id, streak: 1 };
      expect(plan()[1]).toBe(watched!.id);
      weak!.hp = leastBolt(hero, weak!);
      expect(plan()).toEqual([BOLT, weak!.id]);
    }, { enemies: 2 });
  });
});

describe("the bot playing a Unique", () => {
  /** Runs `body` with made-up damaging skills, at these offense percents, as the only skills beside the basic attack. */
  function withSkills(hero: Character, percents: number[], body: (ids: string[]) => void, over: Partial<SkillDefinition>[] = []): void {
    const own = getClass(hero.classId).skills;
    const made = percents.map((percent, i) =>
      ({ ...sk(`made-${i}`, { slot: i + 1, isMagic: true, effects: [{ kind: "damage", offenseMultiplierPercent: percent, damageType: "magic" }] }), ...over[i] }) as unknown as SkillDefinition);
    own.push(...made);
    const unlocked = hero.unlockedSkillIds;
    hero.unlockedSkillIds = [BOLT, ...made.map((s) => s.id)];
    try {
      body(made.map((s) => s.id));
    } finally {
      hero.unlockedSkillIds = unlocked;
      for (const skill of made) own.splice(own.indexOf(skill), 1);
    }
  }

  test.each([
    ["the counter's output", [{ kind: "counter", on: "newAction", counter: "insight", amount: 1, limit: 1 }, { kind: "counterOutput", counter: "insight", percent: 100 }], (state: AbilityFightState): void => { state.counters = { insight: 1 }; }],
    ["the bonus for each harmful status", [{ kind: "afflictedDamage", percent: 100 }], (_: AbilityFightState, foe: Monster): void => { foe.activeStatusEffects.push({ statusEffectId: "slowed", turnsRemaining: 3 }); }],
    ["the bonus for lost HP", [{ kind: "targetMissingHp", percent: 100 }], (_: AbilityFightState, foe: Monster): void => { foe.maxHp = 100_000; }],
  ] as const)("finishes with the basic attack once %s makes it enough", (_, effects, give) => {
    fight([...effects], ({ hero, foes: [foe], state, plan }) => {
      foe!.hp = foe!.maxHp = leastBolt(hero, foe!) + 1;
      // Its action is not new to the hero, so no Insight is left to learn from it.
      state().usedActions = [BOLT];
      expect(plan()[0]).not.toBe(BOLT);
      give(state(), foe!);
      expect(plan()[0]).toBe(BOLT);
    });
  });

  test("finishes with the basic attack once an ally's shared output makes it enough", () => {
    const effects: AbilityEffect[] = [{ kind: "counter", on: "newAction", counter: "insight", amount: 1, limit: 1 }, { kind: "shareCounterOutput", counter: "insight", percent: 100 }, { kind: "counterOutput", counter: "insight", percent: 100 }];
    fight(effects, ({ game, hero, foes: [foe], state, plan }) => {
      const ally = game.state.party[1]!;
      ally.equippedAbilityId = hero.equippedAbilityId;
      foe!.hp = leastBolt(hero, foe!) + 1;
      state().usedActions = [BOLT];
      expect(plan()[0]).not.toBe(BOLT);
      (game.state.combat!.abilityFight ??= {})[ally.id] = { damagingActions: 0, counters: { insight: 1 } };
      expect(plan()[0]).toBe(BOLT);
    });
  });

  const charge = (percent: number): AbilityEffect[] => [{ kind: "counter", on: "partyAction", counter: "charge", amount: 1, limit: 8 }, { kind: "counterBlast", counter: "charge", percent, reach: "target", animation: "storm" }];

  test("holds Charge until it is full", () => {
    fight(charge(100), ({ hero, state, plan }) => {
      withSkills(hero, [400], ([skill]) => {
        // Seven points already deal more than the skill does.
        state().counters = { charge: 7 };
        expect(plan()[0]).toBe(skill!);
        state().counters = { charge: 8 };
        expect(plan()[0]).toBe(BOLT);
      });
    });
  });

  test("lets Charge go early when the blast would kill", () => {
    fight(charge(100), ({ hero, foes, state, plan }) => {
      const [first, second] = foes;
      state().counters = { charge: 4 };
      expect(plan()[0]).not.toBe(BOLT);
      // Out of reach of the bolt alone, within reach of the bolt and its lightning.
      second!.hp = leastBolt(hero, second!) * 3;
      expect(plan()).toEqual([BOLT, second!.id]);
      expect(first!.hp).toBeGreaterThan(second!.hp);
    }, { enemies: 2 });
  });

  const marrow = (output: number, blast: number): AbilityEffect[] => [
    { kind: "counter", on: "partyHitOrAfflicted", counter: "marrow", amount: 1, limit: 5 },
    { kind: "counterOutput", counter: "marrow", percent: output },
    { kind: "counterBlast", counter: "marrow", percent: blast, reach: "all", needsFull: true, animation: "impact" },
  ];

  test("spends full Marrow only when the blast is worth the output it gives up", () => {
    for (const [output, spends] of [[1, true], [100, false]] as const) {
      fight(marrow(output, 20), ({ hero, state, plan }) => {
        withSkills(hero, [200], () => {
          state().counters = { marrow: 5 };
          expect(plan()[0] === BOLT, String(output)).toBe(spends);
        });
      }, { enemies: 3 });
    }
  });

  const BLOOD: AbilityEffect[] = [{ kind: "counter", on: "overheal", counter: "blood", amount: 100, limit: 1000 }, { kind: "counterHeal", counter: "blood" }];

  test("counts the heal a basic attack pours, as far as the ally needs it", () => {
    fight(BLOOD, ({ game, hero, state, plan }) => {
      const ally = game.state.party[1]!;
      ally.maxHp = 10_000;
      withSkills(hero, [150], ([skill]) => {
        state().counters = { blood: 1000 };
        ally.hp = ally.maxHp;
        expect(plan()[0]).toBe(skill!);
        // Wounded, yet not so much that a healer would drop everything.
        ally.hp = ally.maxHp - 1000;
        expect(plan()[0]).toBe(BOLT);
      });
    });
  });

  const shell = (shards: number): AbilityEffect[] => [
    { kind: "stoneShell", percent: 15, regrowRounds: 2, outputPercent: 0 },
    { kind: "shellShards", percent: shards },
    { kind: "shellRelease", percent: 0 },
  ];

  test("counts a broken shell's shards, less the shield it gives up", () => {
    for (const [shards, worth] of [[1000, true], [0.01, false]] as const) {
      fight(shell(shards), ({ game, hero, foes, plan }) => {
        const power = () => skillPower(getSkill(BOLT), hero, foes.length, foes, { party: game.state.party, combat: game.state.combat! });
        const held = power();
        const shield = hero.artifactShields!;
        expect(shield.length).toBeGreaterThan(0);
        hero.artifactShields = undefined;
        const bare = power();
        hero.artifactShields = shield;
        expect(held > bare, String(shards)).toBe(worth);
        withSkills(hero, [200], () => expect(plan()[0] === BOLT, String(shards)).toBe(worth));
      }, { enemies: 3 });
    }
  });

  const PULSE: AbilityEffect[] = [{ kind: "repeatAction", every: 4, percent: 100 }];

  test("gives an action that happens twice to the strongest skill that can", () => {
    fight(PULSE, ({ hero, state, plan }) => {
      // The stronger one calls something up too, which is not done twice: a basic attack follows it instead.
      withSkills(hero, [200, 180], ([once, twice]) => {
        expect(plan()[0]).toBe(once!);
        state().actionsTaken = 3;
        expect(plan()[0]).toBe(twice!);
      }, [{ effects: [{ kind: "damage", offenseMultiplierPercent: 200, damageType: "magic" }, { kind: "summon" }] } as Partial<SkillDefinition>]);
    });
  });

  const LEARNING: AbilityEffect[] = [{ kind: "counter", on: "newAction", counter: "insight", amount: 1, limit: 6 }, { kind: "counterOutput", counter: "insight", percent: 20 }];

  test("tries a skill not used yet, early in a fight", () => {
    fight(LEARNING, ({ game, hero, state, plan }) => {
      withSkills(hero, [210, 200], ([used, fresh]) => {
        state().usedActions = [BOLT, used!];
        expect(plan()[0]).toBe(fresh!);
        game.state.combat!.roundNumber = 20;
        expect(plan()[0]).toBe(used!);
      });
    });
  });

  test.each([
    ["at +3 it aims at the fastest of two alike", [{ kind: "answer", percent: 50 }, { kind: "answerAimed", percent: 60 }], 1],
    ["before +3 speed does not matter", [{ kind: "answer", percent: 50 }], 0],
  ] as const)("with Answered Blow, %s", (_, effects, aimed) => {
    fight([...effects], ({ foes, plan }) => {
      foes[0]!.speed = 5;
      foes[1]!.speed = 50;
      expect(plan()[1]).toBe(foes[aimed]!.id);
    }, { enemies: 2 });
  });

  const marrowUnit: AbilityEffect[] = marrow(100, 20);

  test.each([
    ["cooling down past next round", { cooldownTurns: 3 }, (hero: Character, id: string) => { hero.cooldownsRemaining[id] = 3; }],
    ["out of uses", { usesPerCombat: 1 }, (hero: Character, id: string) => { hero.usesRemainingThisCombat[id] = 0; }],
    ["beyond the MP held", { mpCost: 50 }, (hero: Character) => { hero.mp = 10; }],
  ] as const)("does not count a skill %s as output a blast would give up", (_, over, deny) => {
    fight(marrowUnit, ({ game, hero, foes, state }) => {
      withSkills(hero, [1000], ([skill]) => {
        state().counters = { marrow: 5 };
        hero.mp = hero.maxMp;
        const power = () => skillPower(getSkill(BOLT), hero, foes.length, foes, { party: game.state.party, combat: game.state.combat! });
        const castable = power();
        deny(hero, skill!);
        expect(power()).toBeGreaterThan(castable);
      }, [over]);
    }, { enemies: 3 });
  });

  test("counts a skill that is back next round as output a blast would give up", () => {
    fight(marrowUnit, ({ game, hero, foes, state }) => {
      withSkills(hero, [1000], ([skill]) => {
        state().counters = { marrow: 5 };
        const power = () => skillPower(getSkill(BOLT), hero, foes.length, foes, { party: game.state.party, combat: game.state.combat! });
        const castable = power();
        hero.cooldownsRemaining[skill!] = 1;
        expect(power()).toBe(castable);
      }, [{ cooldownTurns: 3 }]);
    }, { enemies: 3 });
  });

  /** What the wound of an ally adds to the basic attack's worth: the Blood it would pour, less what that costs. */
  const pourWorth = (game: Game, hero: Character, foes: Monster[]) => {
    const ally = game.state.party[1]!;
    ally.maxHp = 10_000;
    const power = () => skillPower(getSkill(BOLT), hero, foes.length, foes, { party: game.state.party, combat: game.state.combat! });
    ally.hp = ally.maxHp;
    const whole = power();
    ally.hp = ally.maxHp - 10;
    return power() - whole;
  };

  test("charges a pour of Blood for the output it gives up", () => {
    const small: AbilityEffect[] = [{ kind: "counter", on: "overheal", counter: "blood", amount: 100, limit: 100 }, { kind: "counterHeal", counter: "blood" }];
    for (const [effects, worth] of [[small, true], [[...small, { kind: "counterOutput", counter: "blood", percent: 1000, atFull: true }], false]] as const) {
      fight([...effects], ({ game, hero, foes, state }) => {
        withSkills(hero, [1000], () => {
          state().counters = { blood: 100 };
          expect(pourWorth(game, hero, foes) > 0, String(worth)).toBe(worth);
        });
      });
    }
  });

  test("counts a pour only as far as the attack is likely to land", () => {
    fight(BLOOD, ({ game, hero, foes, state }) => {
      state().counters = { blood: 1000 };
      const sure = pourWorth(game, hero, foes);
      hero.activeStatusEffects.push({ statusEffectId: "blinded", turnsRemaining: 3 });
      expect(pourWorth(game, hero, foes)).toBeLessThan(sure);
    });
  });

  test.each([
    ["a status shield holds it up", (foe: Monster) => { foe.activeStatusEffects.push({ statusEffectId: "slowed", turnsRemaining: 3, shieldRemaining: 1_000_000 }); }],
    ["it would rise again", (foe: Monster) => { foe.activeStatusEffects.push({ statusEffectId: REVIVES, turnsRemaining: 3 }); }],
    ["it has another bar", (foe: Monster) => { Object.assign(foe, { archetypeId: BARRED, tier: "boss", barBaseHp: foe.maxHp, barIndex: 0 }); }],
  ] as const)("keeps Charge when %s", (_, hold) => {
    fight(charge(100), ({ hero, foes, state, plan }) => {
      const [, second] = foes;
      state().counters = { charge: 4 };
      second!.hp = leastBolt(hero, second!) * 3;
      expect(plan()).toEqual([BOLT, second!.id]);
      hold(second!);
      expect(plan()[0]).not.toBe(BOLT);
    }, { enemies: 2 });
  });

  test("adds the hero's output to a blast", () => {
    const learned: AbilityEffect[] = [...charge(100), { kind: "counterOutput", counter: "insight", percent: 100 }];
    fight(learned, ({ game, hero, foes, state }) => {
      const blast = () => {
        const power = () => skillPower(getSkill(BOLT), hero, foes.length, foes, { party: game.state.party, combat: game.state.combat! });
        state().counters!.charge = 0;
        const bare = power();
        state().counters!.charge = 8;
        return power() - bare;
      };
      state().counters = { insight: 0 };
      const plain = blast();
      state().counters = { insight: 1 };
      expect(blast()).toBeGreaterThan(plain * 1.5);
    });
  });

  test("learns nothing more at full Insight", () => {
    fight(LEARNING, ({ hero, state, plan }) => {
      withSkills(hero, [210, 200], ([used, fresh]) => {
        state().usedActions = [BOLT, used!];
        expect(plan()[0]).toBe(fresh!);
        state().counters = { insight: 6 };
        expect(plan()[0]).toBe(used!);
      });
    });
  });

  test("with Answered Blow at +3, a stunned enemy is not one still to act", () => {
    fight([{ kind: "answer", percent: 50 }, { kind: "answerAimed", percent: 60 }], ({ foes, plan }) => {
      foes[0]!.speed = 5;
      foes[1]!.speed = 50;
      expect(plan()[1]).toBe(foes[1]!.id);
      foes[1]!.activeStatusEffects.push({ statusEffectId: "stunned", turnsRemaining: 2 });
      expect(plan()[1]).toBe(foes[0]!.id);
    }, { enemies: 2 });
  });
});

describe("the bot playing an Epic", () => {
  /** Runs `body` with made-up skills as the only ones beside the basic attack; a plain number is a free magic hit at that offense percent. */
  function withKit(hero: Character, kit: (number | Partial<SkillDefinition>)[], body: (ids: string[]) => void): void {
    const own = getClass(hero.classId).skills;
    const made = kit.map((entry, i) => {
      const over = typeof entry === "number" ? { effects: [{ kind: "damage", offenseMultiplierPercent: entry, damageType: "magic" }] } : entry;
      return { ...sk(`epic-${i}`, { slot: i + 1, isMagic: true }), ...over } as unknown as SkillDefinition;
    });
    own.push(...made);
    const unlocked = hero.unlockedSkillIds;
    hero.unlockedSkillIds = [BOLT, ...made.map((skill) => skill.id)];
    try {
      body(made.map((skill) => skill.id));
    } finally {
      hero.unlockedSkillIds = unlocked;
      for (const skill of made) own.splice(own.indexOf(skill), 1);
    }
  }
  const hit = (percent: number, over: Partial<SkillDefinition> = {}): Partial<SkillDefinition> => ({ effects: [{ kind: "damage", offenseMultiplierPercent: percent, damageType: "magic" }], ...over });
  const DRILL: AbilityEffect[] = [{ kind: "drillStep", step: "strike", percent: 100 }, { kind: "drillStep", step: "guard", percent: 20 }, { kind: "drillStep", step: "mend", percent: 6 }];

  type Give = (game: Game, hero: Character, foe: Monster, state: AbilityFightState) => void;
  const MAKES_IT_ENOUGH: [string, AbilityEffect[], Give, ((state: AbilityFightState) => void)?][] = [
    ["the drill's Strike", DRILL, (_game, _hero, _foe, state) => { state.drillTurn = 0; }, (state) => { state.drillTurn = 1; }],
    ["a waiting order", [{ kind: "order", percent: 100 }], (game, hero) => {
      const ally = game.state.party[1]!;
      ally.equippedAbilityId = hero.equippedAbilityId;
      hero.equippedAbilityId = undefined;
      game.state.combat!.abilityFight = { [ally.id]: { damagingActions: 0, order: "nextAlly" } };
    }, undefined],
    ["Form against its opponent", [{ kind: "opponent", limit: 3 }, { kind: "opponentDamage", percent: 100 }], (_game, _hero, foe, state) => { state.opponent = { targetId: foe.id, form: 1 }; }, undefined],
    ["a web's extra damage", [{ kind: "web", count: 3, percent: 1, statusEffectId: "bound", durationTurns: 1, guardStatusEffectId: "tangled", guardDurationTurns: 2 }, { kind: "webExposure", percent: 100 }], (_game, _hero, foe) => { foe.activeStatusEffects.push({ statusEffectId: "tangled", turnsRemaining: 2 }); }, undefined],
  ];
  test.each(MAKES_IT_ENOUGH)("finishes with the basic attack once %s makes it enough", (_, effects, give, without) => {
    fight([...effects], ({ game, hero, foes: [foe], state, plan }) => {
      foe!.hp = leastBolt(hero, foe!) + 1;
      without?.(state());
      expect(plan()[0]).not.toBe(BOLT);
      give(game, hero, foe!, state());
      expect(plan()[0]).toBe(BOLT);
    });
  });

  const blast = (counter: "thorns" | "heat" | "souls", percent: number, limit: number, over: object): AbilityEffect[] => [
    { kind: "counter", on: "action", counter, amount: 1, limit },
    { kind: "counterBlast", counter, percent, reach: "all", animation: "impact", ...over } as AbilityEffect,
  ];

  test.each([
    ["a full burst of Thorns", blast("thorns", 100, 4, { needsFull: true }), { thorns: 4 }],
    ["a breath", blast("heat", 100, 4, { needsFull: true }), { heat: 4 }],
    ["five Souls", blast("souls", 100, 10, { spends: 5 }), { souls: 5 }],
  ] as const)("spends a basic attack on %s", (_, effects, held) => {
    fight([...effects], ({ hero, state, plan }) => {
      withKit(hero, [150], () => {
        expect(plan()[0]).not.toBe(BOLT);
        state().counters = { ...held };
        expect(plan()[0]).toBe(BOLT);
      });
    });
  });

  test("keeps the Souls for a save while an ally is low", () => {
    const souls: AbilityEffect[] = [...blast("souls", 40, 10, { spends: 5 }), { kind: "counterSave", counter: "souls", amount: 5, step: 3 }];
    fight(souls, ({ game, hero, state, plan }) => {
      const ally = game.state.party[1]!;
      withKit(hero, [150], ([skill]) => {
        state().counters = { souls: 5 };
        expect(plan()[0]).toBe(BOLT);
        ally.hp = Math.round(ally.maxHp / 10);
        expect(plan()[0]).toBe(skill!);
        // Enough for the save and the cut both.
        state().counters = { souls: 10 };
        expect(plan()[0]).toBe(BOLT);
      });
    });
  });

  const font = (...more: AbilityEffect[]): AbilityEffect[] => [{ kind: "counter", on: "partyMpPaid", counter: "font", amount: 100, limit: 50, limitOf: "maxMp" }, { kind: "fullCounterFree", counter: "font", percent: 40 }, ...more];
  const DEAR_AND_GOOD = [hit(200, { mpCost: 30 }), hit(190)];

  test("gives a full Font to its most expensive skill worth casting", () => {
    fight(font(), ({ hero, state, plan }) => {
      withKit(hero, DEAR_AND_GOOD, ([dear, free]) => {
        expect(plan()[0]).toBe(free!);
        state().counters = { font: counterLimit(hero, "font") };
        expect(plan()[0]).toBe(dear!);
      });
    });
  });

  test("spends one fill of a Font that takes two rather than wait for the second", () => {
    fight(font({ kind: "counterFills", counter: "font", count: 2 }), ({ hero, state, plan }) => {
      withKit(hero, [hit(500, { mpCost: 30 })], ([dear]) => {
        const both = counterLimit(hero, "font");
        hero.mp = 0;
        state().counters = { font: both / 2 - 1 };
        expect(plan()[0]).toBe(BOLT);
        state().counters = { font: both / 2 };
        expect(plan()[0]).toBe(dear!);
      });
    });
  });

  test.each([
    ["its opponent", [{ kind: "opponent", limit: 3 }, { kind: "opponentDamage", percent: 1 }], (state: AbilityFightState, foe: Monster): void => void (state.opponent = { targetId: foe.id, form: 0 })],
    ["the enemy one Thread short", [{ kind: "web", count: 3, percent: 1, statusEffectId: "bound", durationTurns: 1, guardStatusEffectId: "tangled", guardDurationTurns: 2 }], (state: AbilityFightState, foe: Monster): void => void (state.threads = { [foe.id]: { held: 2, closed: 0 } })],
  ] as const)("between two enemies alike, stays on %s", (_, effects, mark) => {
    fight([...effects], ({ foes: [first, second], state, plan }) => {
      expect(plan()[1]).toBe(first!.id);
      mark(state(), second!);
      expect(plan()[1]).toBe(second!.id);
      // A weaker enemy still comes first.
      first!.hp -= 1;
      expect(plan()[1]).toBe(first!.id);
    }, { enemies: 2 });
  });

  test("places its strongest attack on Strike", () => {
    fight(DRILL, ({ hero, state, plan }) => {
      withKit(hero, [hit(400, { cooldownTurns: 3 }), 300], ([strong, other]) => {
        state().drillTurn = 1;
        expect(plan()[0]).toBe(other!);
        state().drillTurn = 0;
        expect(plan()[0]).toBe(strong!);
      });
    });
  });

  test("spends an attack that is back in time for the next Strike", () => {
    for (const [effects, drillTurn] of [[DRILL, 1], [[...DRILL, { kind: "drillFinale" }], 1]] as [AbilityEffect[], number][]) {
      for (const [cooldownTurns, spent] of [[2, true], [3, false]] as const) {
        fight(effects, ({ hero, state, plan }) => {
          withKit(hero, [hit(400, { cooldownTurns }), 300], ([strong, other]) => {
            state().drillTurn = drillTurn;
            expect(plan()[0]).toBe(spent ? strong! : other!);
          });
        });
      }
    }
  });

  test("heals on Guard or Mend, and on Strike only an ally in danger", () => {
    fight(DRILL, ({ game, hero, state }) => {
      const ally = game.state.party[1]!;
      withKit(hero, [{ target: "singleAlly", effects: [{ kind: "heal", amount: 50 }] }], ([heal]) => {
        const chosen = () => {
          const turn = planTurn(game, hero, ["healer"]);
          return turn.kind === "skill" ? turn.skill.id : turn.item.id;
        };
        ally.hp = Math.round(ally.maxHp * 0.45);
        state().drillTurn = 1;
        expect(chosen()).toBe(heal!);
        state().drillTurn = 0;
        expect(chosen()).toBe(BOLT);
        ally.hp = Math.round(ally.maxHp * 0.2);
        expect(chosen()).toBe(heal!);
      });
    });
  });

  test("gives its order, and not an item, before a strong ally acts", () => {
    fight([{ kind: "order", percent: 20 }], ({ game, hero, plan }) => {
      const ally = game.state.party[1]!;
      game.state.inventory = { "small-mana-potion": 1 };
      hero.mp = 0;
      ally.speed = hero.speed + 1;
      ally.attack = hero.magicPower + 100;
      for (const other of game.state.party.slice(2)) other.speed = hero.speed + 1;
      expect(plan()[0]).toBe("small-mana-potion");
      ally.speed = hero.speed - 1;
      expect(plan()[0]).toBe(BOLT);
    });
  });
});
