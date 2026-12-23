import { describe, expect, test } from "bun:test";
import { BALANCE } from "../src/data/balanceConfig";
import { getClass, getSkill } from "../src/data/classes";
import { getSubRace } from "../src/data/monsterRaces";
import { getSummonCast } from "../src/data/summons";
import type { Game } from "../src/engine/game";
import { passiveRank, playRoom, skillEffect, type BetweenTurns, type Mock, type TurnStep } from "./roomScript";

const LEVEL = 35;
const rank = (classId: string) => passiveRank(classId, LEVEL);
const effect = (skillId: string, statusEffectId?: string) => skillEffect(skillId, LEVEL, statusEffectId);
const statusChance = (skillId: string, statusEffectId: string) => effect(skillId, statusEffectId).chance!;

const SWIFT = rank("rogue").swiftVenomChancePercent! / 100;
const FORMULA = rank("plague-doctor").procChancePercent! / 100;
const WATCHFUL = rank("knight").interceptWeakestChancePercent! / 100;
const SUBSTITUTE_SELF = rank("ninja").substitutionSelfPercent! / 100;
const PRESS = getClass("jester").dice!.commands.press.chancePercent / 100;
/** Whether the cast shows the attack face. */
const FACE = 0.5;

const rat = { kind: "dungeon-rat", hp: 5000 };
const lines = (game: Game) => game.state.combat!.log.filter((entry) => !entry.hidden).map((entry) => entry.text);
const attack = (who: string, on: string, more: Partial<TurnStep> = {}): TurnStep => ({ who, uses: "attack", on, ...more });
type Round = (TurnStep | BetweenTurns)[];

const venomTurns: Mock = [getClass("rogue").passiveSkill, { swiftVenom: { durationTurns: 2, exposureDurationTurns: 2 } }];
/** A minion that lasts exactly two actions. */
const twoCloneActions: Mock = [getSummonCast("shadow-clone"), { maxActions: 2 }];

describe("class combos, played as rooms", () => {
  test("Flurry without Poison Coat: Swift Venom opens on the first hit, and every hit after feeds on it", () => {
    const rounds: Round[] = [
      [
        { who: "rogue", uses: "stab", on: "Rat", rolls: [[SWIFT, false]] },
        attack("Rat", "rogue"),
        { state: { Rat: { poisoned: 0, "venom-exposure-iii": 0 } } },
      ],
      [
        {
          who: "rogue",
          uses: "flurry-assault",
          on: "Rat",
          rolls: [[SWIFT, true]],
          log: [
            "Rogue's Flurry Assault.",
            "Rogue's quick edge leaves venom in Rat.",
            "Rat gains the Venom Exposure III effect.",
            "Rat gains the Poisoned effect.",
            "damage from Rogue.",
            "Rogue's Flurry Assault.",
            "damage from Rogue.",
            "Rogue's Flurry Assault.",
            "damage from Rogue.",
          ],
        },
        attack("Rat", "rogue"),
        { state: { Rat: { poisoned: 1 } } },
      ],
      [
        { log: ["damage from Poisoned."] },
        { who: "rogue", uses: "stab", on: "Rat", rolls: [[SWIFT, false]], log: ["Rogue's Stab.", "damage from Rogue."] },
        attack("Rat", "rogue"),
      ],
    ];
    const log = lines(playRoom({ party: ["rogue"], level: LEVEL, stats: { rogue: { speed: 20 }, Rat: { speed: 10 } }, mocks: [venomTurns], monsters: { Rat: rat }, rounds }));
    expect(log.filter((line) => line.includes("quick edge"))).toHaveLength(1);
    expect(log.filter((line) => line.endsWith("damage from Rogue."))).toHaveLength(4);
  });

  test("Flurry with Poison Coat: Swift Venom needs no roll and the coat's Poison is the one left", () => {
    playRoom({
      party: ["rogue"],
      level: LEVEL,
      stats: { rogue: { speed: 20 }, Rat: { speed: 10 } },
      mocks: [venomTurns, [effect("poison-coat", "poison-coated-iii"), { durationTurns: 3, onHitDurationTurns: 3 }]],
      monsters: { Rat: rat },
      rounds: [
        [{ who: "rogue", uses: "poison-coat", log: ["Poison-Coated III", "Venom Edge II"] }, attack("Rat", "rogue")],
        [
          {
            who: "rogue",
            uses: "flurry-assault",
            on: "Rat",
            log: ["Rogue's Flurry Assault.", "quick edge", "Venom Exposure III", "Rat gains the Poisoned III effect.", "damage from Rogue."],
          },
          attack("Rat", "rogue"),
          { state: { Rat: { "poisoned-iii": 1, poisoned: 0, "venom-exposure-iii": 1 } } },
        ],
        [{ log: ["damage from Poisoned III."] }, { who: "rogue", uses: "stab", on: "Rat" }, attack("Rat", "rogue")],
      ],
    });
  });

  test("Fog, Total Plague, Flask: Toxicity fills to 5, then the Flask spends it for two more hits", () => {
    const POISON = statusChance("spreading-toxic-fog", "poisoned");
    const WEAKEN = statusChance("spreading-toxic-fog", "weakened");
    const bites = [attack("Rat A", "plague-doctor"), attack("Rat B", "plague-doctor")];
    const log = lines(playRoom({
      party: ["plague-doctor"],
      level: LEVEL,
      stats: { "plague-doctor": { maxHp: 1000, speed: 10 }, "Rat A": { speed: 20 }, "Rat B": { speed: 20 } },
      mocks: [
        [getSkill("spreading-toxic-fog"), { toxicity: { build: 2 } }],
        [getSkill("total-plague"), { toxicity: { build: 3 } }],
        [getSkill("volatile-flask"), { toxicity: { spend: 5 } }],
        [rank("plague-doctor"), { toxicityMax: 5 }],
        [effect("spreading-toxic-fog", "poisoned"), { durationTurns: 3 }],
        [effect("spreading-toxic-fog", "weakened"), { durationTurns: 2 }],
      ],
      monsters: { "Rat A": rat, "Rat B": rat },
      rounds: [
        [
          ...bites,
          {
            who: "plague-doctor",
            uses: "spreading-toxic-fog",
            rolls: [[POISON, true], [WEAKEN, true], [POISON, false], [WEAKEN, false], [FORMULA, false], [FORMULA, false], [FORMULA, false], [FORMULA, false]],
            draws: [2, 1],
            log: ["Rat A takes", "Rat A gains the Poisoned II effect.", "Rat A gains the Weakened effect.", "Rat B takes"],
          },
          { state: { "Rat A": { toxicity: 2, "poisoned-ii": 1, weakened: 1 }, "Rat B": { toxicity: 2, "poisoned-ii": 0 } } },
        ],
        [
          { log: ["Rat A takes"] },
          ...bites,
          { who: "plague-doctor", uses: "total-plague", log: ["Plague Doctor recovers", "Rat A takes", "Rat B takes"] },
          { state: { "Rat A": { toxicity: 5 }, "Rat B": { toxicity: 5 } } },
        ],
        [
          ...bites,
          {
            who: "plague-doctor",
            uses: "volatile-flask",
            draws: [4, 8],
            log: ["Rat A reacts: Chain Reaction.", "Rat A takes", "Rat B reacts: Chain Reaction.", "Rat B takes"],
          },
          { state: { "Rat A": { toxicity: 0 }, "Rat B": { toxicity: 0 } } },
        ],
      ],
    }));
    const flask = (target: string) => log.filter((line) => line.startsWith(`${target} takes`) && line.endsWith("Volatile Flask."));
    expect([flask("Rat A").length, flask("Rat B").length]).toEqual([4, 8]);
  });

  test("full Fire and Poison resistance: nothing lands until the Rogue's Exposure opens the way", () => {
    playRoom({
      party: ["plague-doctor", "rogue"],
      level: LEVEL,
      stats: { rogue: { maxHp: 5000, speed: 30 }, Fire: { speed: 20 }, "plague-doctor": { speed: 15 }, Swamp: { speed: 10 }, Lava: { speed: 5 } },
      mocks: [
        venomTurns,
        [BALANCE.combat.resistance, { maxPercent: 100 }],
        [getSubRace("elemental", "fire"), { profile: { resistPercent: { fire: 100 } } }],
        [getSubRace("slime", "toxic-ooze"), { profile: { resistPercent: { poison: 100 } } }],
        [getSkill("fire-vial"), { toxicity: { build: 2 } }],
        [effect("poison-coat", "poison-coated-iii"), { durationTurns: 3, onHitDurationTurns: 3 }],
      ],
      monsters: { Fire: { kind: "fire-elemental", hp: 5000 }, Swamp: { kind: "swamp-slime", hp: 5000 }, Lava: { kind: "lava-slime", hp: 5000 } },
      rounds: [
        [
          { who: "rogue", uses: "poison-coat" },
          attack("Fire", "rogue"),
          { who: "plague-doctor", uses: "fire-vial", on: "Fire", rolls: [[statusChance("fire-vial", "burning"), true]], log: ["Fire takes 0 damage", "Fire is immune to Burning."] },
          attack("Swamp", "rogue"),
          attack("Lava", "rogue"),
          { state: { Fire: { burning: 0, toxicity: 2 } } },
        ],
        [
          { who: "rogue", uses: "backstab", on: "Lava", log: ["Lava gains the Venom Exposure III effect."] },
          attack("Fire", "rogue"),
          {
            who: "plague-doctor",
            uses: "spreading-toxic-fog",
            rolls: Array.from({ length: 3 }, (): [number, boolean] => [statusChance("spreading-toxic-fog", "poisoned"), true]),
            draws: [1, 1, 1],
            log: ["Fire takes", "Swamp takes 0 damage", "Swamp is immune to Poisoned.", "Lava takes"],
          },
          attack("Swamp", "rogue"),
          attack("Lava", "rogue"),
          { state: { Swamp: { poisoned: 0, "poisoned-iii": 0 }, Fire: { poisoned: 1 } } },
        ],
        [
          { who: "rogue", uses: "knife-throw", on: "Swamp", log: ["Swamp gains the Venom Exposure III effect.", "Swamp gains the Poisoned III effect.", "damage from Rogue."] },
          attack("Fire", "rogue"),
          { who: "plague-doctor", uses: "vial-toss", on: "Swamp" },
          attack("Swamp", "rogue"),
          attack("Lava", "rogue"),
          { state: { Swamp: { "poisoned-iii": 1 } } },
        ],
      ],
    });
  });

  test("Echo against high defense: the Clone repeats the Ninja's hits, spends its last action and bursts", () => {
    const BLEED = statusChance("throwing-knives", "bleeding");
    const EXTRA_KNIFE = effect("throwing-knives").extraHitChance!;
    const CLONE_BLEED = (BLEED * getClass("ninja").passiveSkill.echo!.statusChanceScalePercent) / 100;
    const log = lines(playRoom({
      party: ["ninja"],
      level: LEVEL,
      stats: { ninja: { maxHp: 5000, speed: 20 }, Beetle: { speed: 10 } },
      mocks: [twoCloneActions, [effect("throwing-knives", "bleeding"), { durationTurns: 3 }]],
      monsters: { Beetle: { kind: "armored-beetle", hp: 5000 } },
      rounds: [
        [
          { who: "ninja", uses: "shadow-strike", on: "Beetle", log: ["Ninja summons Shadow Clone."] },
          attack("Shadow Clone", "Beetle"),
          attack("Beetle", "ninja"),
        ],
        [
          {
            who: "ninja",
            uses: "throwing-knives",
            on: "Beetle",
            rolls: [[EXTRA_KNIFE, true], [BLEED, true], [CLONE_BLEED, true]],
            log: ["Ninja's Throwing Knives.", "Shadow Clone repeats Throwing Knives.", "damage from Shadow Clone.", "damage from Shadow Clone.", "Shadow Clone detonates as it fades"],
          },
          attack("Beetle", "ninja"),
          { state: { Beetle: { bleeding: 2 } } },
        ],
        [{ log: ["damage from Bleeding."] }, { who: "ninja", uses: "kunai-strike", on: "Beetle" }, attack("Beetle", "ninja")],
      ],
    }));
    expect(log.filter((line) => line.endsWith("Ninja's Throwing Knives."))).toHaveLength(2);
    expect(log.filter((line) => line.includes("repeats"))).toHaveLength(1);
  });

  test("overlapping protection: Interpose first, then passives by speed, one share a round, Grace last", () => {
    const play = (interposedRolls: TurnStep["rolls"]) => playRoom({
      party: ["knight", "paladin", "ninja", "acolyte"],
      level: LEVEL,
      hpPercent: { ninja: 30 },
      stats: {
        knight: { maxHp: 5000, speed: 8 },
        paladin: { maxHp: 5000, speed: 5 },
        ninja: { maxHp: 5000, speed: 16 },
        acolyte: { maxHp: 5000, speed: 10 },
        "Rat A": { attack: 200, speed: 20 },
        "Rat B": { attack: 200, speed: 20 },
        "Rat C": { attack: 200, speed: 20 },
      },
      mocks: [
        twoCloneActions,
        [getSkill("interpose"), { cooldownTurns: 3 }],
        [effect("interpose", "interposed"), { durationTurns: 4 }],
        [rank("paladin"), { shareAttackerStatusTurns: 2 }],
        [rank("acolyte"), { woundGrace: { durationTurns: 3 } }],
      ],
      monsters: { "Rat A": rat, "Rat B": rat, "Rat C": rat },
      rounds: [
        [
          { who: "knight", uses: "interpose", on: "acolyte" },
          attack("Rat A", "acolyte", { landsOn: "knight" }),
          attack("Rat B", "ninja", { rolls: [[WATCHFUL, false]], log: ["Paladin takes", "A white flame takes hold of Rat B.", "Ninja takes"] }),
          attack("Rat C", "ninja", { rolls: [[WATCHFUL, false]], log: ["Ninja takes"] }),
          { who: "ninja", uses: "shadow-strike", on: "Rat A" },
          attack("Shadow Clone", "Rat A"),
          { who: "acolyte", uses: "prayer", on: "ninja", log: ["Ninja gains the Grace effect."] },
          { who: "paladin", uses: "mace-strike", on: "Rat C" },
          { state: { "Rat B": { "sacred-flame-iii": 1 }, "Rat C": { "sacred-flame-iii": 0 } } },
        ],
        [
          { log: ["Rat B takes"] },
          attack("Rat A", "ninja", { landsOn: "knight", rolls: [[SUBSTITUTE_SELF, false], [WATCHFUL, true]] }),
          attack("Rat B", "ninja", { landsOn: "Shadow Clone", rolls: [[SUBSTITUTE_SELF, true]] }),
          attack("Rat C", "ninja", { log: ["Paladin takes", "A white flame takes hold of Rat C.", "Ninja takes", "Grace closes Ninja's wound"] }),
          { who: "ninja", uses: "kunai-strike", on: "Rat A" },
          { who: "acolyte", uses: "smite", on: "Rat A" },
          { who: "knight", uses: "slash", on: "Rat A" },
          { who: "paladin", uses: "mace-strike", on: "Rat B", log: ["The flame on Rat B bursts"] },
          { state: { "Rat B": { "sacred-flame-iii": 0 }, "Rat C": { "sacred-flame-iii": 1 }, ninja: { grace: 0 } } },
        ],
        // A quiet round while Interpose recovers.
        [
          attack("Rat A", "knight"),
          attack("Rat B", "knight"),
          attack("Rat C", "knight"),
          { who: "ninja", uses: "kunai-strike", on: "Rat A" },
          { who: "acolyte", uses: "smite", on: "Rat A" },
          { who: "knight", uses: "slash", on: "Rat A" },
          { who: "paladin", uses: "mace-strike", on: "Rat A" },
        ],
        [
          { who: "knight", uses: "interpose", on: "ninja" },
          attack("Rat A", "ninja", { landsOn: "knight", rolls: interposedRolls }),
          attack("Rat B", "ninja", { landsOn: "knight" }),
          attack("Rat C", "ninja", { landsOn: "knight" }),
          { who: "ninja", uses: "kunai-strike", on: "Rat A" },
          { who: "acolyte", uses: "smite", on: "Rat A" },
          { who: "paladin", uses: "mace-strike", on: "Rat A" },
        ],
      ],
    });
    expect(() => play([[WATCHFUL, true]])).toThrow(`Rat A's turn never rolled ${WATCHFUL}`);
    const log = lines(play([]));
    // Two blows in the first round and one in the second were open to sharing; each round shares one.
    expect(log.filter((line) => line.includes("of the blow meant for Ninja"))).toHaveLength(2);
  });

  test("Jester odds: a lost gamble rigs the next, and Finale throws every die", () => {
    const swings = [attack("Rat A", "jester"), attack("Rat B", "jester")];
    const play = (riggedFace: number) => playRoom({
      party: ["jester"],
      level: LEVEL,
      stats: { jester: { maxHp: 5000, speed: 12 }, "Rat A": { speed: 11 }, "Rat B": { speed: 11 } },
      mocks: [
        [getClass("jester").dice!, { startCount: 3, commands: { press: { cost: 3, upToFace: 3, lift: 3 } } }],
        [getSkill("loaded-dice"), { grantsDice: 1 }],
        [getSkill("double-or-nothing"), { grantsDice: 2, cooldownTurns: 3, coinFlip: { loseSelfStatuses: { 0: { durationTurns: 2 }, 1: { durationTurns: 1 } } } }],
        [getSkill("rigged-game"), { grantsDice: 1 }],
      ],
      monsters: { "Rat A": rat, "Rat B": rat },
      rounds: [
        [
          { who: "jester", uses: "loaded-dice", on: "Rat A", rolls: [[FACE, true]], draws: [6], log: ["ATK High", "rolls a 6", "Rat A takes", "pockets 1 die"] },
          ...swings,
          { state: { jester: { dice: 4 } } },
        ],
        [
          {
            who: "jester",
            uses: "double-or-nothing",
            on: "Rat A",
            rolls: [[FACE, false]],
            draws: [1],
            log: ["MAG High", "rolls a 1", "comes up short", "Jester gains the Slowed effect.", "Jester gains the Rigged effect.", "pockets 2 dice"],
          },
          ...swings,
          { state: { jester: { dice: 6, rigged: 1 } } },
        ],
        [
          // Slowed by the loss, the Jester goes last.
          ...swings,
          { who: "jester", uses: "double-or-nothing", on: "Rat A", rolls: [[FACE, true]], draws: [riggedFace], log: [`rolls a ${riggedFace}`, "Rat A takes", "pockets 2 dice"] },
          { state: { jester: { dice: 8, rigged: 0 } } },
        ],
        [
          {
            who: "jester",
            uses: "rigged-game",
            dice: "press",
            rolls: [[FACE, false], [PRESS, true]],
            draws: [2],
            log: ["rolls a 2", "presses their luck: 2 becomes 5", "Rat A takes", "Rat B takes", "pockets 1 die"],
          },
          ...swings,
          { state: { jester: { dice: 6 } } },
        ],
        [
          { who: "jester", uses: "finale", rolls: [[FACE, true]], draws: [1, 2, 3, 4, 5, 6], log: ["Jester throws 6 dice."] },
          ...swings,
          { state: { jester: { dice: 0 } } },
        ],
      ],
    });
    expect(() => play(3)).toThrow("jester cannot draw 3 in round 3");
    const log = lines(play(4));
    expect(log.filter((line) => line.endsWith("Jester's Finale."))).toHaveLength(6);
  });
});
