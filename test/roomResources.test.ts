import { describe, expect, test } from "bun:test";
import { getArtifact } from "../src/data/artifacts";
import { getClass, getSkill } from "../src/data/classes";
import { getStatusEffect } from "../src/data/statusEffects";
import { passiveRank, playRoom, skillEffect, type BetweenTurns, type Mock, type TurnStep } from "./roomScript";

const LEVEL = 35;
const rank = (classId: string) => passiveRank(classId, LEVEL);
const FORMULA = rank("plague-doctor").procChancePercent! / 100;
const BONUS_GEAR = rank("clockmaker").bonusRankTokenChancePercent! / 100;

const rat = { kind: "dungeon-rat", hp: 5000 };
const attack = (who: string, on: string, more: Partial<TurnStep> = {}): TurnStep => ({ who, uses: "attack", on, ...more });
type Round = (TurnStep | BetweenTurns)[];

/** The shot comes during the attacker's turn. */
const OVERWATCH_SHOT = { before: ["Archer fires from Overwatch at Rat"] };

describe("Focus, over a room", () => {
  const FOCUS = "archer-focus";
  const rules: Mock[] = [
    [getClass("archer").passiveSkill, { focus: { gainOnBasicAttackHit: 1, lostOnTotalMiss: 1 } }],
    [rank("archer"), { focusMax: 3, focusPerOverwatchCast: 1, focusKeptOnKill: 1 }],
  ];
  const swings = [attack("Rat", "archer"), attack("Small", "archer")];
  const focus = (stacks: number): BetweenTurns => ({ state: { archer: { [FOCUS]: stacks } } });

  test("hits and Overwatch build it to the cap, a miss costs 1, a hit spends it, a kill keeps 1", () => {
    playRoom({
      party: ["archer"],
      level: LEVEL,
      monsters: { Rat: rat, Small: { kind: "dungeon-rat", hp: 1 } },
      stats: { archer: { maxHp: 5000, speed: 10 }, Rat: { speed: 20 }, Small: { speed: 20 } },
      mocks: rules,
      statuses: { archer: { "smoke-pellets-haze": 20 } },
      rounds: [
        [...swings, { who: "archer", uses: "quick-shot", on: "Rat" }, focus(1)],
        [...swings, { who: "archer", uses: "quick-shot", on: "Rat", misses: true }, focus(1)],
        [{ who: "archer", uses: "overwatch" }, attack("Rat", "archer", OVERWATCH_SHOT), attack("Small", "archer"), focus(2)],
        [...swings, { who: "archer", uses: "quick-shot", on: "Rat" }, focus(3)],
        [...swings, { who: "archer", uses: "quick-shot", on: "Rat" }, focus(3)],
        [...swings, { who: "archer", uses: "aimed-shot", on: "Rat", misses: true }, focus(2)],
        [...swings, { who: "archer", uses: "aimed-shot", on: "Rat" }, focus(0)],
        [...swings, { who: "archer", uses: "quick-shot", on: "Rat" }, focus(1)],
        [...swings, { who: "archer", uses: "quick-shot", on: "Rat" }, focus(2)],
        [...swings, { who: "archer", uses: "aimed-shot", on: "Small" }, focus(1)],
      ],
    });
  });
});

test("Focus stops at the rank's own cap, below what the status can hold", () => {
  const level = 5;
  const cap = 2;
  const round = (stacks: number): Round => [
    { who: "archer", uses: "quick-shot", on: "Beetle" },
    attack("Beetle", "archer"),
    { state: { archer: { "archer-focus": stacks } } },
  ];
  playRoom({
    party: ["archer"],
    level,
    stats: { archer: { maxHp: 5000, speed: 20 }, Beetle: { speed: 10 } },
    mocks: [
      [getClass("archer").passiveSkill, { focus: { gainOnBasicAttackHit: 1 } }],
      [passiveRank("archer", level), { focusMax: cap }],
    ],
    monsters: { Beetle: { kind: "armored-beetle", hp: 5000 } }, rounds: [round(1), round(cap), round(cap)],
  });
});

describe("Gear, over a room", () => {
  const rules: Mock[] = [
    [getClass("clockmaker").passiveSkill, { rankTokens: { gainOnBasicAttackHit: 1, upgradeCostsBySlot: { 1: 3 } } }],
    [rank("clockmaker"), { rankTokenCostReduction: 2, rankTokensOnKill: 1, emergencyRepair: { belowHpPercent: 20, restorePercent: 30, tokenCost: 2, perRound: 1, perRoom: 2 } }],
  ];
  const clockmaker = { maxHp: 1000, defense: 0, speed: 10 };
  const small = { attack: 60, speed: 20 };
  const gear = (stacks: number): BetweenTurns => ({ state: { clockmaker: { gear: stacks } } });

  test("Emergency Repair spends 2 Gear, once a round and twice a room", () => {
    // The Brute's blow puts the Clockmaker back under the repair line right after each repair.
    const log = playRoom({
      party: ["clockmaker", "knight"],
      level: LEVEL,
      hpPercent: { clockmaker: 29 },
      stats: { clockmaker, knight: { maxHp: 5000, speed: 5 }, "Rat A": small, "Rat B": small, Brute: { attack: 300, speed: 20 } },
      mocks: rules,
      monsters: { "Rat A": rat, "Rat B": rat, Brute: rat },
      rounds: [
        [
          attack("Rat A", "knight"), attack("Rat B", "knight"), attack("Brute", "knight"),
          { who: "clockmaker", uses: "flung-cog", on: "Rat A", rolls: [[BONUS_GEAR, true]] },
          { who: "knight", uses: "slash", on: "Rat A" },
          gear(2),
        ],
        [
          attack("Rat A", "knight"), attack("Rat B", "knight"), attack("Brute", "knight"),
          { who: "clockmaker", uses: "flung-cog", on: "Rat A", rolls: [[BONUS_GEAR, true]] },
          { who: "knight", uses: "slash", on: "Rat A" },
          gear(4),
        ],
        [
          attack("Rat A", "clockmaker"),
          attack("Rat B", "clockmaker", { log: ["Clockmaker takes", "2 Gear, 1 left this room"] }),
          attack("Brute", "clockmaker"),
          { who: "clockmaker", uses: "flung-cog", on: "Rat A", rolls: [[BONUS_GEAR, true]] },
          { who: "knight", uses: "slash", on: "Rat A" },
          gear(4),
        ],
        [
          attack("Rat A", "clockmaker", { log: ["Clockmaker takes", "2 Gear, 0 left this room"] }),
          attack("Rat B", "knight"),
          attack("Brute", "clockmaker"),
          { who: "clockmaker", uses: "flung-cog", on: "Rat A", rolls: [[BONUS_GEAR, false]] },
          { who: "knight", uses: "slash", on: "Rat A" },
          gear(3),
        ],
        [
          attack("Rat A", "clockmaker"), attack("Rat B", "knight"), attack("Brute", "knight"),
          { who: "clockmaker", uses: "flung-cog", on: "Rat A", rolls: [[BONUS_GEAR, false]] },
          { who: "knight", uses: "slash", on: "Rat A" },
          gear(4),
        ],
      ],
    }).state.combat!.log.map((entry) => entry.text);
    expect(log.filter((line) => line.includes("gears catch"))).toHaveLength(2);
  });

  test("Gear held for an upgrade cannot repair, and is spent once when the upgrade goes off", () => {
    const rounds: Round[] = [
      [
        attack("Rat A", "archer"), attack("Rat B", "archer"),
        { who: "archer", uses: "quick-shot", on: "Rat A" },
        { who: "clockmaker", uses: "flung-cog", on: "Rat A", rolls: [[BONUS_GEAR, true]] },
        gear(2),
      ],
      [
        attack("Rat A", "clockmaker"), attack("Rat B", "clockmaker"),
        { who: "archer", uses: "quick-shot", on: "Rat A" },
        { who: "clockmaker", uses: "limpet-charge", on: "Rat A", upgraded: true, log: ["Rat A gains"] },
        gear(1),
      ],
      [
        attack("Rat A", "archer"), attack("Rat B", "archer"),
        { who: "archer", uses: "quick-shot", on: "Rat A" },
        { who: "clockmaker", uses: "flung-cog", on: "Rat A", rolls: [[BONUS_GEAR, false]] },
        gear(2),
      ],
      [
        attack("Rat A", "clockmaker", { log: ["Clockmaker's gears catch"] }), attack("Rat B", "archer"),
        { who: "archer", uses: "quick-shot", on: "Rat A" },
        { who: "clockmaker", uses: "flung-cog", on: "Rat A", rolls: [[BONUS_GEAR, false]] },
        gear(1),
      ],
    ];
    const log = playRoom({ party: ["clockmaker", "archer"], level: LEVEL, hpPercent: { clockmaker: 29 }, stats: { clockmaker, archer: { maxHp: 5000, speed: 15 }, "Rat A": small, "Rat B": small }, mocks: rules, monsters: { "Rat A": rat, "Rat B": rat }, rounds })
      .state.combat!.log.map((entry) => entry.text);
    expect(log.filter((line) => line.includes("gears catch"))).toHaveLength(1);
  });

  test("a kill adds Gear to the hit's own", () => {
    playRoom({
      party: ["clockmaker"],
      level: LEVEL,
      stats: { clockmaker, Rat: small, Small: small },
      mocks: rules,
      monsters: { Rat: rat, Small: { kind: "dungeon-rat", hp: 1 } },
      rounds: [[attack("Rat", "clockmaker"), attack("Small", "clockmaker"), { who: "clockmaker", uses: "flung-cog", on: "Small", rolls: [[BONUS_GEAR, false]] }, gear(2)]],
    });
  });
});

describe("Toxicity, over a room", () => {
  const bite = attack("Rat", "plague-doctor");
  const rules: Mock[] = [
    [getClass("plague-doctor").passiveSkill, { toxicity: { holdTurns: 2, decayPerTurn: 1 } }],
    [rank("plague-doctor"), { toxicityMax: 5 }],
    [getSkill("vial-toss"), { toxicity: { build: 1, spend: 2 } }],
    [getSkill("fire-vial"), { toxicity: { build: 2, spend: 3 } }],
    [getSkill("blinding-vial"), { toxicity: { build: 2, spend: 4 }, cooldownTurns: 2 }],
    [getSkill("spreading-toxic-fog"), { toxicity: { spend: 4 } }],
    [getSkill("total-plague"), { toxicity: { spend: 5 } }],
    [skillEffect("blinding-vial", LEVEL, "blinded-ii"), { durationTurns: 2 }],
  ];
  const stats = { "plague-doctor": { maxHp: 5000, speed: 10 }, Rat: { speed: 20 } };
  const toxicity = (value: number): BetweenTurns => ({ state: { Rat: { toxicity: value } } });
  const vial = (uses: string, more: Partial<TurnStep> = {}): TurnStep => ({ who: "plague-doctor", uses, on: "Rat", ...more });
  const rest: TurnStep = { who: "plague-doctor", uses: "healing-draught", on: "plague-doctor" };

  test("Metabolism waits two turns, then takes 1 a turn; a new vial starts the wait again", () => {
    playRoom({
      party: ["plague-doctor"],
      level: LEVEL,
      stats,
      mocks: rules,
      monsters: { Rat: rat },
      rounds: [
        [bite, vial("fire-vial"), toxicity(2)],
        [bite, vial("vial-toss"), toxicity(3)],
        [bite, rest, toxicity(3)],
        [bite, rest, toxicity(3)],
        [bite, rest, toxicity(2)],
        [bite, vial("vial-toss"), toxicity(2)],
        [bite, rest, toxicity(2)],
        [bite, rest, toxicity(2)],
        [bite, rest, toxicity(1)],
        [bite, rest, toxicity(0)],
      ],
    });
  });

  test("each vial at 5 spends its own share and brings its own reaction", () => {
    const blind: TurnStep = attack("Rat", "plague-doctor", { misses: true });
    const { procChanceBonusPercent } = getSkill("vial-toss").toxicity!.reaction;
    const CATALYSIS = FORMULA + procChanceBonusPercent! / 100;
    playRoom({
      party: ["plague-doctor"],
      level: LEVEL,
      stats,
      mocks: rules,
      monsters: { Rat: rat },
      rounds: [
        [bite, vial("fire-vial"), toxicity(2)],
        [bite, vial("blinding-vial"), toxicity(4)],
        [bite, vial("vial-toss"), toxicity(5)],
        [bite, vial("fire-vial", { log: ["Rat reacts: Combustion.", "Rat gains the Flammable effect.", "Rat takes"] }), { state: { Rat: { toxicity: 2, flammable: 1 } } }],
        [bite, vial("fire-vial"), toxicity(4)],
        [bite, vial("vial-toss"), toxicity(5)],
        [bite, vial("vial-toss", { rolls: [[CATALYSIS, false], [CATALYSIS, false]], log: ["Rat reacts: Catalysis."] }), toxicity(3)],
        [bite, vial("fire-vial"), toxicity(5)],
        [bite, vial("blinding-vial", { log: ["Rat reacts: Neurotoxin.", "Rat gains the Blinded"] }), toxicity(1)],
        [blind, vial("fire-vial"), toxicity(3)],
        [blind, vial("fire-vial"), toxicity(5)],
        [bite, { who: "plague-doctor", uses: "spreading-toxic-fog", draws: [3], log: ["Rat reacts: Toxic Saturation.", "Rat gains the Poisoned III effect."] }, toxicity(1)],
      ],
    });
    playRoom({
      party: ["plague-doctor"],
      level: LEVEL,
      stats,
      mocks: rules,
      monsters: { Rat: rat },
      rounds: [
        [bite, vial("fire-vial"), toxicity(2)],
        [bite, vial("fire-vial"), toxicity(4)],
        [bite, vial("vial-toss"), toxicity(5)],
        [bite, { who: "plague-doctor", uses: "total-plague", log: ["Rat reacts: Systemic Collapse."] }, { state: { Rat: { toxicity: 0, "systemic-collapse": 1 } } }],
      ],
    });
  });
});

describe("Grace, over a room", () => {
  test("lasts its turns through damage over time, starts again when renewed, and runs out unused", () => {
    playRoom({
      party: ["acolyte", "paladin"],
      level: LEVEL,
      hpPercent: { paladin: 60 },
      stats: { acolyte: { maxHp: 5000, speed: 10 }, paladin: { maxHp: 5000, speed: 5 }, Rat: { speed: 20 } },
      mocks: [[rank("acolyte"), { woundGrace: { durationTurns: 3 } }]],
      statuses: { paladin: { poisoned: 3 } },
      monsters: { Rat: rat },
      rounds: [
        [
          attack("Rat", "acolyte"),
          { who: "acolyte", uses: "heal", on: "paladin", log: ["Paladin gains the Grace effect."] },
          { who: "paladin", uses: "mace-strike", on: "Rat" },
          { turnsLeft: { paladin: { grace: 2 } } },
        ],
        [
          { log: ["Paladin takes"] },
          attack("Rat", "acolyte"),
          { who: "acolyte", uses: "smite", on: "Rat" },
          { who: "paladin", uses: "mace-strike", on: "Rat" },
          { turnsLeft: { paladin: { grace: 1 } } },
        ],
        [
          attack("Rat", "acolyte"),
          { who: "acolyte", uses: "heal", on: "paladin" },
          { who: "paladin", uses: "mace-strike", on: "Rat" },
          { turnsLeft: { paladin: { grace: 2 } }, state: { paladin: { grace: 1 } } },
        ],
        [attack("Rat", "acolyte"), { who: "acolyte", uses: "smite", on: "Rat" }, { who: "paladin", uses: "mace-strike", on: "Rat" }, { turnsLeft: { paladin: { grace: 1 } } }],
        [attack("Rat", "acolyte"), { who: "acolyte", uses: "smite", on: "Rat" }, { who: "paladin", uses: "mace-strike", on: "Rat", log: ["Paladin's Grace effect expires."] }, { state: { paladin: { grace: 0 } } }],
      ],
    });
  });

  test("an attack a shield stops whole leaves it; the first to break through takes it", () => {
    playRoom({
      party: ["acolyte", "druid"],
      level: LEVEL,
      stats: { acolyte: { maxHp: 5000, defense: 0, speed: 5 }, druid: { maxHp: 5000, speed: 10 }, Rat: { attack: 50, speed: 20 }, Brute: { attack: 500, speed: 15 } },
      mocks: [
        [getStatusEffect("bark-ward"), { shield: { amount: 100, percent: 0 } }],
        [skillEffect("bark-ward", LEVEL, "bark-ward"), { durationTurns: 3 }],
        [rank("acolyte"), { woundGrace: { durationTurns: 3 } }],
      ],
      monsters: { Rat: rat, Brute: rat },
      rounds: [
        [
          { who: "druid", uses: "bark-ward" },
          attack("Rat", "druid"),
          attack("Brute", "druid"),
          { who: "acolyte", uses: "heal", on: "acolyte" },
          { state: { acolyte: { grace: 1 } } },
        ],
        [
          attack("Rat", "acolyte", { log: ["Bark Ward absorbs"] }),
          attack("Brute", "acolyte", { log: ["Bark Ward absorbs", "Acolyte takes", "Grace closes Acolyte's wound"] }),
          { who: "druid", uses: "thorn-lash", on: "Rat" },
          { who: "acolyte", uses: "smite", on: "Rat" },
          { state: { acolyte: { grace: 0 } } },
        ],
      ],
    });
  });
});

describe("Sacred Flame, over a room", () => {
  const flame = "sacred-flame-iii";

  test("burns two turns, starts again on the next share, and only the Paladin's hit bursts it", () => {
    const rest: TurnStep = { who: "paladin", uses: "lay-on-hands", on: "paladin" };
    const ninja: TurnStep = { who: "ninja", uses: "kunai-strike", on: "Rat" };
    const log = playRoom({
      party: ["paladin", "ninja"],
      level: LEVEL,
      hpPercent: { ninja: 40 },
      stats: { ninja: { maxHp: 5000, speed: 15 }, paladin: { maxHp: 5000, speed: 5 }, Rat: { attack: 200, speed: 20 } },
      mocks: [[rank("paladin"), { shareAttackerStatusTurns: 2 }]],
      monsters: { Rat: rat },
      rounds: [
        [attack("Rat", "ninja", { log: ["Paladin takes", "A white flame takes hold of Rat."] }), ninja, rest, { turnsLeft: { Rat: { [flame]: 2 } } }],
        [{ log: ["damage from Sacred Flame III."] }, attack("Rat", "paladin"), ninja, rest, { turnsLeft: { Rat: { [flame]: 1 } } }],
        [{ log: ["damage from Sacred Flame III."] }, attack("Rat", "paladin"), ninja, rest, { state: { Rat: { [flame]: 0 } } }],
        [attack("Rat", "ninja"), ninja, rest, { turnsLeft: { Rat: { [flame]: 2 } } }],
        [{ log: ["damage from Sacred Flame III."] }, attack("Rat", "ninja"), ninja, rest, { state: { Rat: { [flame]: 1 } }, turnsLeft: { Rat: { [flame]: 2 } } }],
        [
          { log: ["damage from Sacred Flame III."] },
          attack("Rat", "paladin"),
          ninja,
          { who: "paladin", uses: "mace-strike", on: "Rat", log: ["Paladin's Mace Strike.", "The flame on Rat bursts"] },
          { state: { Rat: { [flame]: 0 } } },
        ],
      ],
    }).state.combat!.log.map((entry) => entry.text);
    expect(log.filter((line) => line.includes("bursts"))).toHaveLength(1);
    expect(log.filter((line) => line.includes("from Sacred Flame"))).toHaveLength(4);
  });
});

describe("Dice, over a room", () => {
  const swing = attack("Rat", "jester");
  const dice = (count: number): BetweenTurns => ({ state: { jester: { dice: count } } });
  const cast = (uses: string, more: Partial<TurnStep> = {}): TurnStep => ({ who: "jester", uses, on: "Rat", rolls: [[0.5, false]], draws: [6], ...more });
  const rules: Mock[] = [
    [getClass("jester").dice!, { startCount: 3, maxCount: 12, commands: { press: { cost: 3 }, switch: { cost: 6 }, break: { cost: 4, capLoss: 4, minCap: 4, lowestFace: 4, perRoom: 1 } } }],
    [getSkill("loaded-dice"), { grantsDice: 1 }],
    [getSkill("double-or-nothing"), { grantsDice: 2, cooldownTurns: 3 }],
  ];
  const jester = { party: ["jester"], level: LEVEL, stats: { jester: { maxHp: 5000, speed: 20 }, Rat: { speed: 10 } }, mocks: rules, monsters: { Rat: rat } };

  test("Break the Dice drops the limit to 8 and leaves only high faces, once a room", () => {
    const play = (brokenFace: number, last: Partial<TurnStep> = {}) => playRoom({
      ...jester,
      rounds: [
        [cast("loaded-dice", { draws: [1], log: ["rolls a 1", "(4 in hand)"] }), swing, dice(4)],
        [cast("loaded-dice", { dice: "break", draws: [brokenFace], before: ["Jester breaks the dice: only high faces, 8 Dice at most."], log: [`rolls a ${brokenFace}`] }), swing, dice(1)],
        [cast("double-or-nothing"), swing, dice(3)],
        [cast("loaded-dice"), swing, dice(4)],
        [cast("loaded-dice"), swing, dice(5)],
        [cast("double-or-nothing"), swing, dice(7)],
        [cast("loaded-dice"), swing, dice(8)],
        [cast("loaded-dice", last), swing, dice(8)],
      ],
    });
    expect(() => play(3)).toThrow("jester cannot draw 3 in round 2");
    expect(() => play(4, { dice: "break" })).toThrow("Already broken in this room.");
    expect(() => play(4, { dice: "press" })).toThrow("The broken dice only show high faces.");
    play(4);
  });

  test("Switch Faces turns the skill's own face for 6 Dice, and is refused without them or without a face", () => {
    const play = (third: TurnStep, last: Partial<TurnStep> = {}) => playRoom({
      ...jester,
      rounds: [
        [cast("loaded-dice", { log: ["MAG High"] }), swing, dice(4)],
        [cast("loaded-dice"), swing, dice(5)],
        [cast("double-or-nothing"), swing, dice(7)],
        [third, swing, dice(2)],
        [cast("loaded-dice", last), swing, dice(3)],
      ],
    });
    const switched = cast("loaded-dice", { dice: "switch", rolls: [], draws: [1], log: ["ATK High", "rolls a 1"] });
    play(switched);
    expect(() => play(switched, { dice: "switch" })).toThrow("Not enough Dice.");
    expect(() => play({ who: "jester", uses: "finale", dice: "switch" })).toThrow("This skill favours neither face.");
  });

  test("a command cannot spend the last die a Finale needs", () => {
    expect(() => playRoom({ ...jester, rounds: [[{ who: "jester", uses: "finale", dice: "press" }, swing]] })).toThrow("Keep at least 1 die to throw.");
  });
});

describe("accuracy gear, over a room", () => {
  const HAZE = { archer: { "smoke-pellets-haze": 20 } };
  const stats = { archer: { maxHp: 5000, attack: 100, speed: 30 }, A: { speed: 10, defense: 0 }, B: { speed: 10, defense: 0 }, C: { speed: 10, defense: 0 } };
  const monsters = { A: rat, B: rat, C: rat };
  const rats = [attack("A", "archer"), attack("B", "archer"), attack("C", "archer")];
  const shot = (on: string, more: Partial<TurnStep> = {}): Round => [{ who: "archer", uses: "quick-shot", on, ...more }, ...rats];

  test("Split Thumb Ring adds damage on a full-HP target until its uses run out, and a miss spends none", () => {
    const rule = getArtifact("split-thumb-ring").rules![0]!;
    const operation = rule.operations[0]!;
    if (operation.kind !== "targetOffense") throw new Error("Unexpected Split Thumb Ring rule");
    const game = playRoom({
      party: ["archer"],
      level: LEVEL,
      artifacts: { archer: ["split-thumb-ring"] },
      monsters,
      stats,
      mocks: [[rule.limit, { uses: 2 }]],
      statuses: HAZE,
      rounds: [shot("A", { misses: true }), shot("A"), shot("A"), shot("B"), shot("C")],
    });
    const [a, b, c] = game.ctx.monsters.slice(-3).map((monster) => monster.maxHp - monster.hp) as [number, number, number];
    const plain = c;
    expect(Math.abs(b - plain * (1 + operation.percent / 100))).toBeLessThanOrEqual(1);
    expect(b).toBeGreaterThan(plain);
    expect(a).toBe(b + plain);
  });

  test("Fowler's Cord slows the first damaged survivor, a miss spends no cooldown, and the cooldown blocks the next turn", () => {
    const rule = getArtifact("fowlers-cord").rules![0]!;
    const operation = rule.operations[0]!;
    if (operation.kind !== "applyStatusAfterDirectHit") throw new Error("Unexpected Fowler's Cord rule");
    const slowed = (a: number, b: number, c: number): BetweenTurns => ({
      state: { A: { [operation.statusEffectId]: a }, B: { [operation.statusEffectId]: b }, C: { [operation.statusEffectId]: c } },
    });
    playRoom({
      party: ["archer"],
      level: LEVEL,
      artifacts: { archer: ["fowlers-cord"] },
      monsters: { Weak: { kind: "dungeon-rat", hp: 1 }, ...monsters },
      stats: { ...stats, Weak: { speed: 10, defense: 0, maxHp: 1 } },
      mocks: [[rule.limit, { turns: 2 }], [operation, { turns: 5, chance: 100 }]],
      statuses: HAZE,
      rounds: [
        [{ who: "archer", uses: "quick-shot", on: "A", misses: true }, attack("Weak", "archer"), ...rats, slowed(0, 0, 0)],
        [{ who: "archer", uses: "volley-shot" }, ...rats, slowed(1, 0, 0)],
        // A is slowed, so it acts last.
        [{ who: "archer", uses: "quick-shot", on: "B" }, attack("B", "archer"), attack("C", "archer"), attack("A", "archer"), slowed(1, 0, 0)],
        [{ who: "archer", uses: "quick-shot", on: "C" }, attack("B", "archer"), attack("C", "archer"), attack("A", "archer"), slowed(1, 0, 1)],
      ],
    });
  });
});
