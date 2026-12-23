import { describe, expect, test } from "bun:test";
import { BALANCE } from "../src/data/balanceConfig";
import { getSkill } from "../src/data/classes";
import { getStatusEffect } from "../src/data/statusEffects";
import { getSubRace } from "../src/data/monsterRaces";
import { getMonsterSkill } from "../src/data/monsters";
import { getSummonArchetype, getSummonCast } from "../src/data/summons";
import { getRoom } from "../src/engine/dungeon";
import { passiveRank, playRoom, skillEffect, type RoomScript, type TurnStep } from "./roomScript";

const PARTY = ["knight", "rogue", "mage", "acolyte"];

const LEVEL = 5;

const BURN = skillEffect("fireball", LEVEL, "burning").chance!;
const STUN = skillEffect("lightning-bolt", LEVEL, "stunned").chance!;
const ENFEEBLE = getMonsterSkill("shield-bash").effects!.find((e) => e.statusEffectId === "enfeebled")!.chance!;
const WATCHFUL = passiveRank("knight", LEVEL).interceptWeakestChancePercent! / 100;

const HP = 5000;
/** More than anything in these rooms can survive. */
const DEADLY = 100_000;

const guardRoom: RoomScript = {
  party: PARTY,
  level: LEVEL,
  hpPercent: { mage: 50 },
  stats: {
    rogue: { maxHp: HP, speed: 25 },
    Rat: { speed: 20 },
    mage: { maxHp: HP, speed: 15 },
    acolyte: { maxHp: HP, speed: 10 },
    knight: { maxHp: HP, speed: 8 },
    Guard: { speed: 4 },
  },
  mocks: [
    [skillEffect("interpose", LEVEL, "interposed"), { durationTurns: 2 }],
    [skillEffect("poison-coat", LEVEL, "poison-coated"), { durationTurns: 3, onHitDurationTurns: 3 }],
    [skillEffect("lightning-bolt", LEVEL, "stunned"), { durationTurns: 1 }],
    [getStatusEffect("burning"), { perTurnEffects: { 0: { amount: DEADLY } } }],
    [skillEffect("knife-throw", LEVEL), { amount: DEADLY }],
  ],
  monsters: {
    Rat: { kind: "dungeon-rat", hp: HP },
    Guard: { kind: "skeleton-guard", tier: "elite", hp: HP },
  },
  rounds: [
    [
      { who: "rogue", uses: "poison-coat", log: ["Rogue gains the Poison-Coated effect."] },
      { who: "knight", uses: "interpose", on: "rogue", log: ["Rogue gains the Interposed effect."] },
      { who: "Rat", uses: "bite", on: "rogue", landsOn: "knight", log: ["Knight takes"] },
      { who: "mage", uses: "fireball", on: "Rat", rolls: [[BURN, true]], log: ["Rat takes", "Rat gains the Burning effect."] },
      { who: "acolyte", uses: "heal", on: "knight", log: ["Knight recovers", "Knight gains the Grace effect."] },
      { who: "Guard", uses: "shield-bash", on: "mage", rolls: [[ENFEEBLE, false]], log: ["Mage takes"] },
    ],
    [
      { log: ["from Burning.", "Rat is defeated."] },
      { who: "rogue", uses: "stab", on: "Guard", log: ["Guard takes", "Rogue's quick edge leaves venom in Guard.", "Guard gains the Poisoned effect."] },
      { who: "mage", uses: "lightning-bolt", on: "Guard", rolls: [[STUN, true]], log: ["Guard takes", "Guard gains the Stunned effect."] },
      { who: "acolyte", uses: "prayer", on: "mage", log: ["Mage gains the Fortify effect."] },
      { who: "knight", uses: "slash", on: "Guard", log: ["Guard takes"] },
      { who: "Guard", log: ["Guard is stunned, too dazed to act."] },
    ],
    [
      { log: ["from Poisoned."] },
      { who: "rogue", uses: "stab", on: "Guard" },
      { who: "mage", uses: "arcane-bolt", on: "Guard" },
      { who: "acolyte", uses: "heal", on: "mage" },
      { who: "knight", uses: "slash", on: "Guard" },
      { who: "Guard", uses: "attack", on: "mage", landsOn: "knight", rolls: [[WATCHFUL, true]], log: ["Knight takes"] },
    ],
    [
      { log: ["from Poisoned."] },
      { who: "rogue", uses: "knife-throw", on: "Guard", log: ["Guard is defeated."] },
      { who: "mage", uses: "fireball", on: "Guard", cutShort: true },
      { who: "acolyte", uses: "smite", on: "Guard", cutShort: true },
      { who: "knight", uses: "slash", on: "Guard", cutShort: true },
      { log: ["Every monster in the room has been defeated.", "The party gains"] },
    ],
  ],
  ends: "victory",
};

const afterimage = passiveRank("ninja", LEVEL);
const SECOND_CLONE = afterimage.secondCloneChancePercent! / 100;
const SUBSTITUTION = afterimage.substitutionSelfPercent! / 100;
const CLONE_BLEED = getSummonArchetype("shadow-clone").basicAttackOnHit!.chance;
const BURST_BLEED = [getSummonCast("shadow-clone").onDeath!.statusEffectChance].flat()[0]!;

const cloneRoom: RoomScript = {
  party: ["ninja", "knight", "mage", "acolyte"],
  level: LEVEL,
  stats: {
    Rat: { speed: 20 },
    ninja: { maxHp: HP, speed: 16 },
    mage: { maxHp: HP, speed: 12 },
    acolyte: { maxHp: HP, speed: 10 },
    knight: { maxHp: HP, speed: 8 },
    Guard: { attack: 1000, speed: 4 },
  },
  mocks: [
    [afterimage, { maxClones: 2 }],
    [getSummonCast("shadow-clone"), { maxActions: 2 }],
    [BALANCE.combat.resistance, { maxPercent: 100 }],
    [getSubRace("undead", "skeletal"), { profile: { resistPercent: { bleed: 100 } } }],
  ],
  monsters: {
    Rat: { kind: "dungeon-rat", hp: HP },
    Guard: { kind: "skeleton-guard", tier: "elite", hp: HP },
  },
  rounds: [
    [
      { who: "Rat", uses: "bite", on: "mage" },
      { who: "ninja", uses: "shadow-strike", on: "Rat", rolls: [[SECOND_CLONE, true]], log: ["Ninja summons Shadow Clone.", "Rat takes", "Another shadow stands up behind Ninja: Shadow Clone II."] },
      { who: "Shadow Clone", uses: "attack", on: "Rat", rolls: [[CLONE_BLEED, true]], log: ["Rat gains the Bleeding effect."] },
      { who: "mage", uses: "arcane-bolt", on: "Rat" },
      { who: "acolyte", uses: "heal", on: "mage" },
      { who: "knight", uses: "slash", on: "Rat" },
      {
        who: "Guard",
        uses: "attack",
        on: "ninja",
        landsOn: "Shadow Clone",
        rolls: [[SUBSTITUTION, true], [BURST_BLEED, false], [BURST_BLEED, true]],
        log: ["Shadow Clone is defeated.", "Shadow Clone detonates as it fades", "Rat takes", "Guard takes", "Guard is immune to Bleeding."],
      },
    ],
    [
      { log: ["from Bleeding."] },
      { who: "Rat", uses: "bite", on: "acolyte" },
      // Shadow Clone II echoes here, so it has no turn of its own this round.
      { who: "ninja", uses: "kunai-strike", on: "Rat", log: ["Rat takes", "Shadow Clone II repeats Kunai Strike.", "Rat takes"] },
      { who: "mage", uses: "arcane-bolt", on: "Rat" },
      { who: "acolyte", uses: "smite", on: "Rat" },
      { who: "knight", uses: "slash", on: "Rat" },
      { who: "Guard", uses: "attack", on: "knight" },
    ],
  ],
};

const minionRoom: RoomScript = {
  party: ["summoner", "clockmaker", "knight", "acolyte"],
  level: 25,
  stats: {
    Rat: { attack: 1, speed: 40 },
    clockmaker: { maxHp: HP, speed: 14 },
    summoner: { maxHp: HP, speed: 12 },
    acolyte: { maxHp: HP, speed: 10 },
    knight: { maxHp: HP, speed: 8 },
    Guard: { speed: 4 },
  },
  mocks: [
    [getSummonArchetype("goblin-thrower"), { speed: 18 }],
    [getSummonArchetype("anvil"), { speed: 6 }],
    [getSummonCast("summon-goblin"), { maxActions: 3 }],
    [getSummonCast("anvil"), { maxActions: 3, lifeTurns: 3 }],
    // The Summoner outruns the Clockmaker and the goblin while this lasts.
    [getStatusEffect("skittish"), { perTurnEffects: { 0: { amount: 10 } } }],
    [skillEffect("summon-goblin", 25, "skittish"), { durationTurns: 2 }],
  ],
  monsters: {
    Rat: { kind: "dungeon-rat", hp: HP },
    Guard: { kind: "skeleton-guard", tier: "elite", hp: HP },
  },
  rounds: [
    [
      { who: "Rat", uses: "bite", on: "knight" },
      { who: "clockmaker", uses: "key-wound-automaton", calls: "anvil", log: ["Clockmaker summons Anvil."] },
      { who: "Anvil", uses: "attack", on: "Rat" },
      { who: "summoner", uses: "summon-goblin", log: ["Summoner summons Goblin Thrower."] },
      { who: "Goblin Thrower", uses: "rock-throw", on: "Guard", log: ["Guard takes"] },
      { who: "acolyte", uses: "smite", on: "Rat" },
      { who: "knight", uses: "slash", on: "Rat" },
      { who: "Guard", uses: "hold-the-line" },
    ],
    [
      { who: "Rat", uses: "bite", on: "Anvil", log: ["Anvil takes"] },
      { who: "summoner", uses: "command", orders: { summon: "Goblin Thrower", skill: "rock-throw" }, on: "Rat", log: ["Rat takes"] },
      { who: "Goblin Thrower", log: ["Goblin Thrower holds still, waiting on Summoner's command."] },
      { who: "clockmaker", uses: "flung-cog", on: "Rat", log: ["Clockmaker gains the Gear effect."] },
      { who: "acolyte", uses: "smite", on: "Rat" },
      { who: "knight", uses: "slash", on: "Rat" },
      { who: "Anvil", uses: "attack", on: "Rat" },
      { who: "Guard", uses: "attack", on: "knight" },
    ],
  ],
};

/** The first round of `room` with one turn changed. */
const altered = (who: string, change: Partial<TurnStep>, room = guardRoom): RoomScript => ({
  ...room,
  ends: undefined,
  rounds: [room.rounds[0]!.map((step) => ("who" in step && step.who === who ? { ...step, ...change } : step))],
});

describe("a room played from a script", () => {
  test("poison, a burn, a stun and two guarded blows clear the Skeleton Guard's room", () => {
    const game = playRoom(guardRoom);
    expect(getRoom(game.state.floor, game.state.currentRoomId).cleared).toBe(true);
    expect(game.state.party.every((hero) => hero.isAlive)).toBe(true);
  });

  test("turns out of order are refused", () => {
    const [rogue, knight, ...rest] = guardRoom.rounds[0]!;
    expect(() => playRoom({ ...guardRoom, ends: undefined, rounds: [[knight!, rogue!, ...rest]] })).toThrow("turns went rogue > knight");
  });

  test.each<[string, string, Partial<TurnStep>, string]>([
    ["a skill the monster cannot choose", "Guard", { uses: "riposte-stance" }, 'Guard cannot use "riposte-stance"'],
    ["a skill the hero has not unlocked", "mage", { uses: "fire-pillar", on: undefined }, 'mage cannot use "fire-pillar"'],
    ["a redirect the script leaves out", "Rat", { landsOn: undefined }, 'does not show "Rat uses Bite on Rogue."'],
    ["a chance the turn never rolls", "mage", { rolls: [[0.123, true]] }, "never rolled 0.123"],
    ["log lines in the wrong order", "mage", { log: ["Rat gains the Burning effect.", "Rat takes"] }, 'does not show "Rat takes" in this order'],
    ["a trigger that was forced to fail", "mage", { rolls: [[BURN, false]] }, 'does not show "Rat gains the Burning effect."'],
  ])("%s is refused", (_, who, change, message) => {
    expect(() => playRoom(altered(who, change))).toThrow(message);
  });

  test("mocked data is put back, after a refused script too", () => {
    const shot = skillEffect("knife-throw", LEVEL);
    const before = structuredClone(shot);
    playRoom(guardRoom);
    expect(shot).toEqual(before);
    expect(() => playRoom(altered("mage", { rolls: [[BURN, false]] }))).toThrow();
    expect(shot).toEqual(before);
  });

  test("a mock for a field the data does not have is refused", () => {
    expect(() => playRoom({ ...guardRoom, mocks: [[getSkill("interpose"), { cooldown: 3 }]] })).toThrow('No "cooldown" to mock');
  });

  test("a clone takes the blow meant for the Ninja and bursts, and the one left echoes", () => {
    playRoom(cloneRoom);
  });

  test("minions strike when called, take hits, and spend a turn on a Command", () => {
    const { ctx } = playRoom(minionRoom);
    expect(ctx.summons.filter((summon) => summon.hp > 0).map((summon) => summon.name)).toEqual(["Anvil", "Goblin Thrower"]);
  });

  test.each<[string, RoomScript, string]>([
    ["a clone's turn left out", { ...cloneRoom, rounds: [cloneRoom.rounds[0]!.filter((step) => !("who" in step && step.who === "Shadow Clone"))] }, "turns went Rat > ninja > Shadow Clone"],
    ["a clone aimed elsewhere", altered("Shadow Clone", { on: "Guard" }, cloneRoom), "Rat gains the Bleeding effect."],
    ["the wrong clone in the way", altered("Guard", { landsOn: "Shadow Clone II" }, cloneRoom), 'does not show "Shadow Clone II steps in front of Ninja."'],
    ["a skill the minion does not have", altered("Goblin Thrower", { uses: "stomp" }, minionRoom), 'Goblin Thrower cannot use "stomp"'],
    ["a machine outside the pool", altered("clockmaker", { calls: "shadow-clone" }, minionRoom), 'cannot call "shadow-clone"'],
    ["a machine other than the one called", altered("clockmaker", { calls: "cog-brawler" }, minionRoom), "turns went Rat > clockmaker > Cog Brawler"],
  ])("%s is refused", (_, script, message) => {
    expect(() => playRoom(script)).toThrow(message);
  });
});
