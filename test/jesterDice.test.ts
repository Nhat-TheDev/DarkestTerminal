import { describe, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { makeCtx, spawnInto, withoutDamageRolls, pinData } from "./helpers";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { getRoom, moveToRoom } from "../src/engine/dungeon";
import { spawnMonster } from "../src/data/monsters";
import { applySkillEffects, checkSkillUsable, clearCombatResources, queueAction, resolveRound, startCombat } from "../src/engine/combat";
import { diceCap, diceCommandBlocked } from "../src/engine/dice";
import { statsForLevel, recomputeCharacterStats } from "../src/engine/party";
import { applyStatusEffectToActor } from "../src/engine/resolver";
import { getClass, getEffectiveSkill, getSkill, ownPassiveRank } from "../src/data/classes";
import { isSaveStateValid } from "../src/engine/save";
import { migrateGameState } from "../src/engine/migration";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import { skillMechanicLines } from "../src/ui/screens/combat";
import { skillEntries } from "../src/ui/state";
import { validateDice } from "../src/data/classes";
import { artifactFixtures } from "./helpers";
import { SKILL_RULES } from "../tools/game-editor/skillRules";
import type { Character, CombatantRef, DiceCommand, LogEntry, Monster, SkillDefinition } from "../src/types";
import { getStatusEffect } from "../src/data/statusEffects";

pinData(
  [getClass("jester"), { dice: { commands: { break: { capLoss: 4, cost: 4, minCap: 4, perRoom: 1 }, press: { chancePercent: 50, cost: 3 }, switch: { cost: 6 } }, maxCount: 12, maxPerTarget: 6, startCount: 3 } }],
  [getClass("jester").passiveSkill, { ranks: { 0: { faceWeights: { high: 1.6, low: 0.4 } }, 1: { faceWeights: { high: 1.65, low: 0.45 } }, 2: { faceWeights: { high: 1.7, low: 0.5 } }, 3: { faceWeights: { high: 1.8, low: 0.6 } } } }],
  [getSkill("knife-flick"), { effects: { 0: { offenseMultiplierPercent: 85 } } }],
  [getSkill("loaded-dice"), { grantsDice: 1 }],
  [getSkill("jeer"), { die: { preferredFaceBonus: 10 }, grantsDice: 1, ranks: { 0: { effects: { 1: { chance: 0.75 }, 2: { chance: 0.4 } } } } }],
  [getSkill("battle-ballad"), { allyInitiativeBonus: 10, die: { potencyPercents: { 0: 75, 1: 85, 2: 95, 3: 105, 4: 115, 5: 125 }, preferredFaceBonus: 10 }, ranks: { 0: { effects: { 0: { durationTurns: 1 } } } } }],
  [getSkill("rigged-game"), { ranks: { 0: { effects: { 1: { chance: 0.65 } } } } }],
  [getSkill("double-or-nothing"), { grantsDice: 2 }],
  [getSkill("finale"), { ranks: { 0: { effects: { 0: { amount: 12, offenseMultiplierPercent: 50 } } } } }],
  [getStatusEffect("ballad"), { perTurnEffects: { 0: { amount: 8, minPercent: 9 } } }],
);

const ref = (c: Character): CombatantRef => ({ kind: "character", id: c.id });
const foe = (m: Monster): CombatantRef => ({ kind: "monster", id: m.id });
const FACES = ["attack", "magicPower"] as const;
type Face = (typeof FACES)[number];
const HIGH = [1.6, 1.65, 1.7, 1.8];
const LOW = [0.4, 0.45, 0.5, 0.6];

function fight(level: number, ratCount = 1) {
  const { ctx } = makeCtx();
  const jester = ctx.party.find((c) => c.classId === "jester")!;
  jester.level = level;
  jester.unlockedSkillIds = getClass("jester").skills.filter((s) => s.unlockLevel <= level).map((s) => s.id);
  recomputeCharacterStats(jester, 100, null);
  jester.hp = jester.maxHp;
  jester.mp = jester.maxMp = 1000;
  const rats = Array.from({ length: ratCount }, () => {
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 1e7;
    rat.defense = 0;
    return rat;
  });
  const combat = startCombat("r1", rats.map((r) => r.id), ctx, false);
  const skill = (id: string) => getEffectiveSkill(getSkill(id), jester.level);
  return { ctx, jester, rats, combat, skill, base: statsForLevel(getClass("jester"), level) };
}

type Fight = ReturnType<typeof fight>;

/** Pins the face, the D6 and every other chance roll, recording the rolls made. */
function pin(f: Fight, face: Face, die: number | number[], lift = false) {
  const dice = Array.isArray(die) ? [...die] : null;
  const chances: number[] = [];
  const ints: [number, number][] = [];
  let faceRolled = false;
  f.ctx.rng.chance = (p: number) => {
    chances.push(p);
    if (!faceRolled && p === 0.5) {
      faceRolled = true;
      return face === "attack";
    }
    return p === 0.5 ? lift : false;
  };
  f.ctx.rng.int = (min: number, max: number) => {
    ints.push([min, max]);
    const next = dice ? dice.shift()! : (die as number);
    return Math.min(max, Math.max(min, next));
  };
  return { chances, ints };
}

function cast(f: Fight, id: string, options: { diceCommand?: DiceCommand; targets?: Monster[] } = {}) {
  const targets = options.targets ?? [f.rats[0]!];
  const before = targets.map((t) => t.hp);
  const log: LogEntry[] = [];
  applySkillEffects(f.skill(id), f.jester, targets, f.combat, f.ctx, log, { diceCommand: options.diceCommand });
  return { damage: targets.map((t, i) => before[i]! - t.hp), log, text: log.map((l) => l.text).join("\n") };
}

/** A queued cast performed by a whole round, so fees and gains are paid as in play. */
function perform(f: Fight, id: string, diceCommand?: DiceCommand) {
  const skill = f.skill(id);
  const targets = skill.target === "singleEnemy" ? [foe(f.rats[0]!)] : skill.target === "allEnemies" ? f.rats.map(foe) : f.ctx.party.map(ref);
  const from = f.combat.log.length;
  f.jester.cooldownsRemaining = {};
  const error = queueAction(f.combat, ref(f.jester), id, targets, f.ctx, { diceCommand });
  if (!error) resolveRound(f.combat, f.ctx);
  return { error, text: f.combat.log.slice(from).map((l) => l.text).join("\n") };
}

const faced = (base: number, rank: number, high: boolean) => Math.round(base * (high ? HIGH[rank]! : LOW[rank]!));

describe("Face", () => {
  withoutDamageRolls();

  for (const [rank, level] of [1, 5, 20, 35].entries()) {
    test(`rank ${rank} turns one stat High and the other Low on base plus growth, for that cast only`, () => {
      for (const face of FACES) {
        const f = fight(level);
        const before = { attack: f.jester.attack, magicPower: f.jester.magicPower };
        f.jester.attack += 20;
        pin(f, face, 3);
        const { damage, text } = cast(f, "knife-flick");
        const attack = faced(f.base.attack, rank, face === "attack") + 20;
        expect(damage[0]).toBe(Math.round((attack * Math.round(85 * 0.95)) / 100));
        expect(text).toContain(face === "attack" ? "turns the mask: ATK High." : "turns the mask: MAG High.");
        expect({ attack: f.jester.attack - 20, magicPower: f.jester.magicPower }).toEqual(before);
      }
    });
  }

  test("consecutive casts never compound, and growthless base is what the Face multiplies", () => {
    const f = fight(1);
    f.jester.attack = 100;
    f.jester.magicPower = 100;
    for (let i = 0; i < 4; i++) {
      pin(f, "magicPower", 3);
      cast(f, "knife-flick");
    }
    expect([f.jester.attack, f.jester.magicPower]).toEqual([100, 100]);
    expect(f.jester.activeStatusEffects).toEqual([]);
  });

  test("one face and one die per cast, rolled independently", () => {
    const f = fight(15, 3);
    const rolls = pin(f, "attack", 4);
    const { text } = cast(f, "rigged-game", { targets: f.rats });
    expect(rolls.chances.filter((p) => p === 0.5)).toHaveLength(1);
    expect(rolls.ints).toEqual([[1, 6]]);
    expect(text.match(/turns the mask/g)).toHaveLength(1);
    expect(text.match(/rolls a 4/g)).toHaveLength(1);
  });

  test("items and another class's skills turn no face", () => {
    const f = fight(35);
    const rolls = pin(f, "attack", 3);
    applySkillEffects(getSkill("slash"), f.jester, [f.rats[0]!], f.combat, f.ctx, []);
    expect(rolls.chances).not.toContain(0.5);
    expect(rolls.ints).toEqual([]);
  });
});

describe("D6 by skill", () => {
  withoutDamageRolls();

  const damageTables: [string, number[], number][] = [
    ["knife-flick", [80, 90, 95, 105, 110, 120], 0],
    ["loaded-dice", [30, 60, 90, 120, 150, 180], 1],
  ];
  for (const [id, percents, gained] of damageTables) {
    test(`${id}: six factors of base damage on either face, +${gained} Dice`, () => {
      for (const face of FACES) {
        for (let die = 1; die <= 6; die++) {
          const f = fight(5);
          pin(f, face, die);
          const effect = f.skill(id).effects![0]!;
          const pct = percents[die - 1]! / 100;
          const attack = faced(f.base.attack, 1, face === "attack");
          const expected = Math.round(effect.amount! * pct) + (attack * Math.round(effect.offenseMultiplierPercent! * pct)) / 100;
          expect(cast(f, id).damage[0]).toBe(Math.round(expected));
          pin(f, face, die);
          perform(f, id);
          expect(f.jester.dice).toBe(3 + gained);
        }
      }
    });
  }

  const shifts = [-15, -10, -5, 5, 10, 15];

  test("Jeer: the die shifts Confused, Face M adds 10 points, Weakened and Provoked stay", () => {
    for (const face of FACES) {
      for (let die = 1; die <= 6; die++) {
        const f = fight(5);
        const rolls = pin(f, face, die);
        cast(f, "jeer");
        const expected = 0.4 + (shifts[die - 1]! + (face === "magicPower" ? 10 : 0)) / 100;
        expect(rolls.chances.some((p) => Math.abs(p - expected) < 1e-9)).toBe(true);
        expect(rolls.chances).toContain(0.75);
        expect(f.rats[0]!.activeStatusEffects.map((s) => s.statusEffectId)).toContain("weakened");
        pin(f, face, die);
        perform(f, "jeer");
        expect(f.jester.dice).toBe(4);
      }
    }
  });

  test("Confused chance is clamped to 0-100%", () => {
    for (const [chance, die, expected] of [[0.04, 1, 0], [0.95, 6, 1]] as const) {
      const f = fight(5);
      const rolls = pin(f, "magicPower", die);
      const jeer = f.skill("jeer");
      const skill: SkillDefinition = { ...jeer, effects: jeer.effects!.map((e) => (e.statusEffectId === "confused" ? { ...e, chance } : e)) };
      applySkillEffects(skill, f.jester, [f.rats[0]!], f.combat, f.ctx, []);
      expect(rolls.chances).toContain(expected);
    }
  });

  test("Rigged Game shares one die and rolls the shifted chance per enemy", () => {
    for (const face of FACES) {
      for (let die = 1; die <= 6; die++) {
        const f = fight(15, 3);
        const rolls = pin(f, face, die);
        cast(f, "rigged-game", { targets: f.rats });
        const expected = 0.65 + shifts[die - 1]! / 100;
        // The first chance roll is the face.
        expect(rolls.chances.slice(1).filter((p) => Math.abs(p - expected) < 1e-9)).toHaveLength(3);
      }
    }
  });

  test("Battle Ballad: the die sets both the flat bonus and the minimum, Face M ten points higher", () => {
    const percents = [75, 85, 95, 105, 115, 125];
    for (const face of FACES) {
      for (let die = 1; die <= 6; die++) {
        const f = fight(10);
        const [flat, floor] = f.ctx.party.filter((c) => c !== f.jester);
        flat!.attack = 10;
        floor!.attack = 1000;
        pin(f, face, die);
        cast(f, "battle-ballad", { targets: f.ctx.party as unknown as Monster[] });
        const pct = percents[die - 1]! + (face === "magicPower" ? 10 : 0);
        expect(flat!.attack).toBe(10 + Math.round((8 * pct) / 100));
        expect(floor!.attack).toBe(1000 + Math.round((90 * pct) / 100));
        expect(flat!.activeStatusEffects.find((s) => s.statusEffectId === "ballad")!.turnsRemaining).toBe(1);
        pin(f, face, die);
        perform(f, "battle-ballad");
        expect(f.jester.dice).toBe(3);
      }
    }
    expect(getSkill("battle-ballad").allyInitiativeBonus).toBe(10);
  });

  test("Double or Nothing: 1-3 lose with the penalty and cooldown reset, 4-6 win, +2 Dice either way", () => {
    for (const face of FACES) {
      for (let die = 1; die <= 6; die++) {
        const f = fight(25);
        pin(f, face, die);
        const hp = f.rats[0]!.hp;
        perform(f, "double-or-nothing");
        const won = die >= 4;
        expect(f.rats[0]!.hp < hp).toBe(won);
        expect(f.jester.activeStatusEffects.some((s) => s.statusEffectId === "rigged")).toBe(!won);
        if (!won) expect(f.jester.cooldownsRemaining["double-or-nothing"]).toBe(0);
        expect(f.jester.dice).toBe(5);
      }
    }
  });

  test("Rigged guarantees a win", () => {
    const f = fight(25);
    applyStatusEffectToActor(f.jester, "rigged", 1, { log: [] });
    const rolls = pin(f, "attack", 1);
    expect(cast(f, "double-or-nothing").damage[0]).toBeGreaterThan(0);
    expect(rolls.ints).toEqual([[4, 6]]);
  });

  test("Finale starts with the High stat, alternates, and rolls a die per die, at most 6 per enemy", () => {
    for (const face of FACES) {
      const f = fight(35, 2);
      f.jester.attack = 4000;
      f.jester.magicPower = 0;
      f.jester.dice = 12;
      const rolls = pin(f, face, [1, 2, 3, 4, 5, 6, 1, 2, 3, 4, 5, 6]);
      // Target picks use the same generator, so they are pinned apart from the die.
      f.ctx.rng.pick = <T>(arr: readonly T[]): T => arr[0]!;
      const { log } = cast(f, "finale", { targets: f.rats });
      const hits = log.flatMap((l) => (l.hit ? [l.hit.amount] : []));
      expect(hits).toHaveLength(12);
      expect(rolls.ints).toHaveLength(12);
      const big = hits.map((amount) => amount > 300);
      expect(big).toEqual(hits.map((_, i) => (face === "attack" ? i % 2 === 0 : i % 2 === 1)));
      expect(f.jester.dice).toBe(0);
    }
  });

  test("Finale's six die factors scale the whole die", () => {
    const percents = [50, 75, 100, 125, 150, 175];
    for (let die = 1; die <= 6; die++) {
      const f = fight(35);
      f.jester.dice = 1;
      pin(f, "attack", die);
      const pct = percents[die - 1]! / 100;
      const attack = faced(f.base.attack, 3, true);
      expect(cast(f, "finale").damage[0]).toBe(Math.round(Math.round(12 * pct) + (attack * Math.round(50 * pct)) / 100));
    }
  });
});

describe("Dice hand", () => {
  withoutDamageRolls();

  test("rank 0 keeps the die but has no hand, commands or grant", () => {
    const f = fight(4);
    expect(f.jester.dice).toBeUndefined();
    const rolls = pin(f, "attack", 3);
    perform(f, "loaded-dice");
    expect(rolls.ints).toEqual([[1, 6]]);
    expect(f.jester.dice).toBeUndefined();
    for (const command of ["press", "switch", "break"] as const) {
      expect(diceCommandBlocked(f.jester, f.skill("loaded-dice"), command)).not.toBeNull();
      expect(queueAction(f.combat, ref(f.jester), "loaded-dice", [foe(f.rats[0]!)], f.ctx, { diceCommand: command })).not.toBeNull();
    }
    expect(skillMechanicLines(f.skill("loaded-dice"), f.jester).join("\n")).not.toContain("to your hand");
    expect(skillMechanicLines(f.skill("loaded-dice"), fight(5).jester).join("\n")).toContain("to your hand");
  });

  test("starts each fight at 3, never passes the cap, gains only after a performed cast", () => {
    const f = fight(25);
    expect(f.jester.dice).toBe(3);
    f.jester.dice = 11;
    pin(f, "attack", 2);
    perform(f, "double-or-nothing");
    expect(f.jester.dice).toBe(12);
    clearCombatResources(f.ctx);
    startCombat("r1", f.rats.map((r) => r.id), f.ctx, false);
    expect(f.jester.dice).toBe(3);
  });

  test("a cancelled cast pays and gains nothing", () => {
    const f = fight(25);
    f.jester.dice = 6;
    expect(queueAction(f.combat, ref(f.jester), "loaded-dice", [foe(f.rats[0]!)], f.ctx, { diceCommand: "switch" })).toBeNull();
    expect(f.jester.dice).toBe(6);
    applyStatusEffectToActor(f.jester, "stunned", 2, { log: [] });
    const mp = f.jester.mp;
    resolveRound(f.combat, f.ctx);
    expect([f.jester.dice, f.jester.mp]).toEqual([6, mp]);
  });

  test("a miss still gains, and a command costs no MP beyond the skill's", () => {
    const f = fight(25);
    f.jester.dice = 6;
    pin(f, "attack", 2);
    f.jester.survival.fear = 0;
    applyStatusEffectToActor(f.jester, "terrified", 3, { log: [] });
    f.ctx.rng.next = () => 0.1;
    const mp = f.jester.mp;
    const { text } = perform(f, "loaded-dice", "switch");
    expect(text).toContain("misses");
    expect(f.rats[0]!.hp).toBe(f.rats[0]!.maxHp);
    expect(f.jester.dice).toBe(1);
    expect(mp - f.jester.mp).toBe(f.skill("loaded-dice").mpCost);
  });

  test("short of the fee, the command is refused before anything is paid", () => {
    const f = fight(25);
    for (const [command, short] of [["press", 2], ["switch", 5], ["break", 3]] as const) {
      f.jester.dice = short;
      expect(queueAction(f.combat, ref(f.jester), "loaded-dice", [foe(f.rats[0]!)], f.ctx, { diceCommand: command })?.reason).toContain("Dice");
      expect(f.jester.dice).toBe(short);
    }
    expect(f.combat.queuedActions).toEqual([]);
  });

  test("Finale needs at least 1 die left after fees", () => {
    const f = fight(35);
    f.jester.dice = 0;
    const mp = f.jester.mp;
    expect(checkSkillUsable(f.jester, f.skill("finale"), f.ctx)).not.toBeNull();
    expect(perform(f, "finale").error).not.toBeNull();
    f.jester.dice = 3;
    expect(diceCommandBlocked(f.jester, f.skill("finale"), "press")).not.toBeNull();
    expect(perform(f, "finale", "press").error).not.toBeNull();
    expect([f.jester.dice, f.jester.mp]).toEqual([3, mp]);
    f.jester.dice = 4;
    expect(diceCommandBlocked(f.jester, f.skill("finale"), "press")).toBeNull();
  });
});

describe("Press Your Luck", () => {
  withoutDamageRolls();

  test("a 1-3 has a 50% chance to become the matching 4-6", () => {
    for (let die = 1; die <= 6; die++) {
      for (const lift of [true, false]) {
        const f = fight(5);
        const rolls = pin(f, "attack", die, lift);
        const { text } = cast(f, "knife-flick", { diceCommand: "press" });
        const low = die <= 3;
        expect(text).toContain(low && lift ? `presses their luck: ${die} becomes ${die + 3}.` : `presses their luck: ${die} holds.`);
        expect(rolls.chances.filter((p) => p === 0.5)).toHaveLength(low ? 2 : 1);
      }
    }
  });

  test("costs 3, turns a lost Double or Nothing into a won one", () => {
    const f = fight(25);
    f.jester.dice = 3;
    pin(f, "attack", 1, true);
    const hp = f.rats[0]!.hp;
    perform(f, "double-or-nothing", "press");
    expect(f.rats[0]!.hp).toBeLessThan(hp);
    expect(f.jester.dice).toBe(2);
  });

  test("checks each of Finale's dice", () => {
    const f = fight(35);
    f.jester.dice = 3;
    pin(f, "attack", [1, 5, 2], true);
    f.ctx.rng.pick = <T>(arr: readonly T[]): T => arr[0]!;
    const { text } = cast(f, "finale", { diceCommand: "press" });
    expect(text).toContain("1 becomes 4.");
    expect(text).toContain("2 becomes 5.");
    expect(text).not.toContain("5 holds");
  });

  test("is refused during Break, and when Rigged already guarantees Double or Nothing", () => {
    const f = fight(25);
    f.jester.dice = 12;
    f.jester.diceBreak = { capLoss: 4, roomUses: 1 };
    expect(diceCommandBlocked(f.jester, f.skill("loaded-dice"), "press")).not.toBeNull();
    delete f.jester.diceBreak;
    expect(diceCommandBlocked(f.jester, f.skill("double-or-nothing"), "press")).toBeNull();
    applyStatusEffectToActor(f.jester, "rigged", 1, { log: [] });
    expect(diceCommandBlocked(f.jester, f.skill("double-or-nothing"), "press")).not.toBeNull();
    expect(diceCommandBlocked(f.jester, f.skill("loaded-dice"), "press")).toBeNull();
  });
});

describe("Switch Faces", () => {
  withoutDamageRolls();

  test("forces each skill's preferred face for 6 Dice without fixing the die", () => {
    const preferred: [string, string][] = [
      ["knife-flick", "ATK High"],
      ["loaded-dice", "ATK High"],
      ["jeer", "MAG High"],
      ["battle-ballad", "MAG High"],
      ["rigged-game", "MAG High"],
      ["double-or-nothing", "ATK High"],
    ];
    for (const [id, face] of preferred) {
      const f = fight(25);
      f.jester.dice = 6;
      const rolls = pin(f, face === "ATK High" ? "magicPower" : "attack", 2);
      const skill = f.skill(id);
      const { text } = perform(f, id, "switch");
      expect(text).toContain(`turns the mask: ${face}.`);
      expect(rolls.ints).toEqual([[1, 6]]);
      expect(f.jester.dice).toBe(skill.grantsDice ?? 0);
    }
  });

  test("is not available for Finale", () => {
    const f = fight(35);
    f.jester.dice = 12;
    expect(diceCommandBlocked(f.jester, f.skill("finale"), "switch")).not.toBeNull();
  });
});

describe("Break the Dice", () => {
  withoutDamageRolls();

  test("takes effect at once: 8/12 becomes 4/8, only 4-6 for the rest of the room", () => {
    const f = fight(5);
    f.jester.dice = 8;
    const rolls = pin(f, "attack", 1);
    const { text } = perform(f, "loaded-dice", "break");
    expect(text).toContain("breaks the dice: only high faces, 8 Dice at most.");
    expect(diceCap(f.jester)).toBe(8);
    expect(f.jester.dice).toBe(5);
    expect(rolls.ints).toEqual([[4, 6]]);
    expect(diceCommandBlocked(f.jester, f.skill("loaded-dice"), "break")).not.toBeNull();
    clearCombatResources(f.ctx);
    startCombat("r1", f.rats.map((r) => r.id), f.ctx, false);
    expect(f.jester.dice).toBe(3);
    const next = pin(f, "attack", 1);
    cast(f, "loaded-dice");
    expect(next.ints).toEqual([[4, 6]]);
  });

  test("Double or Nothing always wins under Break", () => {
    const f = fight(25);
    f.jester.diceBreak = { capLoss: 4, roomUses: 1 };
    pin(f, "attack", 1);
    expect(cast(f, "double-or-nothing").damage[0]).toBeGreaterThan(0);
  });

  test("a new room restores the faces, a second Break lowers the cap to 4, a third is refused, a new floor restores it", () => {
    const game = new Game(1, ["jester", "knight", "mage", "rogue"]);
    const jester = game.state.party[0]!;
    jester.level = 5;
    jester.dice = 12;
    jester.diceBreak = { capLoss: 4, roomUses: 1 };
    moveToRoom(game.state, getRoom(game.state.floor, game.state.currentRoomId).connectedRoomIds[0]!, game.ctx);
    expect(jester.diceBreak).toEqual({ capLoss: 4, roomUses: 0 });
    jester.dice = 8;
    expect(diceCommandBlocked(jester, getSkill("loaded-dice"), "break")).toBeNull();
    jester.diceBreak = { capLoss: 8, roomUses: 0 };
    expect(diceCap(jester)).toBe(4);
    expect(diceCommandBlocked(jester, getSkill("loaded-dice"), "break")).not.toBeNull();
    game.state.combat = null;
    game.state.postBoss = null;
    game.advanceToNextFloor();
    expect(jester.diceBreak).toBeUndefined();
    expect(diceCap(jester)).toBe(12);
  });
});

describe("saves", () => {
  function savedFight(level: number) {
    const game = new Game(1, ["jester", "knight", "mage", "rogue"]);
    const jester = game.state.party[0]!;
    jester.level = level;
    jester.unlockedSkillIds = getClass("jester").skills.filter((s) => s.unlockLevel <= level).map((s) => s.id);
    jester.mp = jester.maxMp = 500;
    const rat = spawnMonster("dungeon-rat", 1);
    game.ctx.monsters.push(rat);
    game.state.combat = startCombat(game.state.currentRoomId, [rat.id], game.ctx, false);
    return { game, jester, rat };
  }

  test("Break and a queued command survive a save", () => {
    const { game, jester, rat } = savedFight(5);
    jester.dice = 8;
    jester.diceBreak = { capLoss: 4, roomUses: 1 };
    expect(game.queue(ref(jester), "loaded-dice", [foe(rat)], { diceCommand: "switch" })).toBeNull();
    const state = migrateGameState(structuredClone(game.state));
    expect(isSaveStateValid(state)).toBe(true);
    expect(state.party[0]!.diceBreak).toEqual({ capLoss: 4, roomUses: 1 });
    expect(state.combat!.queuedActions[0]!.diceCommand).toBe("switch");
    (state.combat!.queuedActions[0] as { diceCommand: string }).diceCommand = "shuffle";
    expect(isSaveStateValid(state)).toBe(false);
    delete state.combat!.queuedActions[0]!.diceCommand;
    state.party[0]!.diceBreak = { capLoss: -1, roomUses: 0 };
    expect(isSaveStateValid(state)).toBe(false);
  });

  test("a hand saved by a Jester who has no Dice yet is dropped on load", () => {
    const { game, jester } = savedFight(4);
    jester.dice = 3;
    expect(migrateGameState(structuredClone(game.state)).party[0]!.dice).toBeUndefined();
    jester.level = 5;
    expect(migrateGameState(structuredClone(game.state)).party[0]!.dice).toBe(3);
  });
});

describe("screens", () => {
  async function screen(level: number, dice: number, skillId = "loaded-dice") {
    const harness = await createTestRenderer({ width: 150, height: 45 });
    const game = new Game(3, ["jester", "knight", "mage", "rogue"]);
    const jester = game.state.party[0]!;
    jester.level = level;
    jester.unlockedSkillIds = getClass("jester").skills.filter((s) => s.unlockLevel <= level).map((s) => s.id);
    jester.mp = jester.maxMp = 500;
    const rat = spawnMonster("dungeon-rat", 1);
    rat.maxHp = rat.hp = 1e5;
    game.ctx.monsters.push(rat);
    const room = getRoom(game.state.floor, game.state.currentRoomId);
    room.monsterIds = [rat.id];
    room.cleared = false;
    game.state.combat = startCombat(room.id, [rat.id], game.ctx, false);
    if (jester.dice !== undefined) jester.dice = dice;
    const app = new App(harness.renderer, game, { autoReveal: false });
    await harness.renderOnce();
    const press = async (key: string) => {
      harness.mockInput.pressKey(key);
      await harness.renderOnce();
    };
    await press("1");
    await press(String(skillEntries(jester).findIndex((s) => s.id === skillId) + 1));
    expect(app.debugUiState.kind).toBe("skillDetail");
    return { app, game, jester, press, frame: () => harness.captureCharFrame(), renderer: harness.renderer };
  }

  test("the skill screen lists the three commands, one switched on at a time, and queues the pick", async () => {
    const s = await screen(5, 12);
    expect(s.frame()).toContain("  [y] Press Your Luck (3 Dice)");
    expect(s.frame()).toContain("  [f] Switch Faces (6 Dice)");
    expect(s.frame()).toContain("  [d] Break the Dice (4 Dice, max -4 this floor)");
    await s.press("y");
    expect(s.frame()).toContain("Press Your Luck (3 Dice) *");
    await s.press("f");
    expect(s.frame()).toContain("Switch Faces (6 Dice) *");
    expect(s.frame()).not.toContain("Press Your Luck (3 Dice) *");
    await s.press("f");
    expect(s.frame()).not.toContain("*");
    await s.press("d");
    await s.press("RETURN");
    await s.press("1");
    expect(s.game.state.combat!.queuedActions[0]!.diceCommand).toBe("break");
    s.renderer.destroy();
  });

  for (const { id } of getClass("jester").skills) {
    test(`${id}: the commands and Use are on screen at 150x45 without scrolling`, async () => {
      const s = await screen(100, 12, id);
      for (const shown of ["[Enter] Use", "[y] Press Your Luck", "[f] Switch Faces", "[d] Break the Dice"]) {
        expect(s.frame()).toContain(shown === "[Enter] Use" ? "│  [Enter] Use" : shown);
      }
      s.renderer.destroy();
    });
  }

  test("switching a command on Double or Nothing marks it on screen", async () => {
    const s = await screen(100, 12, "double-or-nothing");
    await s.press("y");
    expect(s.frame()).toContain("Press Your Luck (3 Dice) *");
    s.renderer.destroy();
  });

  test("a command that cannot be used shows why and stays off", async () => {
    const s = await screen(5, 2);
    expect(s.frame()).toContain("Press Your Luck (3 Dice) — Not enough Dice.");
    await s.press("y");
    expect(s.app.debugUiState).not.toHaveProperty("diceCommand", "press");
    s.renderer.destroy();
  });

  test("at rank 0 no command shows and the keys do nothing", async () => {
    const s = await screen(4, 0);
    expect(s.frame()).not.toContain("[y]");
    await s.press("y");
    expect(s.app.debugUiState).not.toHaveProperty("diceCommand", "press");
    s.renderer.destroy();
  });

  test("the profile gives each rank's Face values and Dice from rank I", () => {
    const passive = getClass("jester").passiveSkill;
    const rank0 = formatPassiveEffect(passive, ownPassiveRank({ classId: "jester", level: 1 })!);
    expect(rank0).toContain("by 1.6");
    expect(rank0).not.toContain("Dice");
    const rank1 = formatPassiveEffect(passive, ownPassiveRank({ classId: "jester", level: 5 })!);
    expect(rank1).toContain("by 1.65");
    expect(rank1).toContain("3 Dice");
  });
});

describe("Jester data validation", () => {
  const broken = (change: (cls: any) => void) => {
    const cls = structuredClone(getClass("jester")) as any;
    change(cls);
    return () => validateDice(cls);
  };

  test("the shipped class passes", () => {
    expect(broken(() => {})).not.toThrow();
  });

  test.each<[string, (cls: any) => void]>([
    ["lowestFace above the die", (cls) => { cls.dice.commands.break.lowestFace = 7; }],
    ["press chance below 0", (cls) => { cls.dice.commands.press.chancePercent = -1; }],
    ["press chance above 100", (cls) => { cls.dice.commands.press.chancePercent = 101; }],
    ["an unknown preferredFace", (cls) => { cls.skills[0].preferredFace = "luck"; }],
    ["an unknown chance shift status", (cls) => { cls.skills.find((s: any) => s.die?.chanceShift).die.chanceShift.statusEffectId = "no-such-status"; }],
    ["a rank without faceWeights", (cls) => { delete cls.passiveSkill.ranks[1].faceWeights; }],
  ])("rejects %s", (_, change) => {
    expect(broken(change)).toThrow();
  });
});

describe("Finale's class for artifacts", () => {
  withoutDamageRolls();

  for (const face of FACES) {
    test(`one die on the ${face} face is ${face === "magicPower" ? "magic" : "not magic"}`, () => {
      const game = new Game(3, ["jester", "knight", "mage", "rogue"]);
      const jester = game.state.party[0]!;
      jester.level = 100;
      jester.unlockedSkillIds = getClass("jester").skills.map((s) => s.id);
      jester.equippedArtifacts = artifactFixtures("soot-stained-lens");
      recomputeCharacterStats(jester, 100, null);
      jester.mp = jester.maxMp = 500;
      jester.speed = 10000;
      const rat = spawnInto(game.ctx, "dungeon-rat");
      rat.maxHp = rat.hp = 1e7;
      const combat = startCombat(game.state.currentRoomId, [rat.id], game.ctx, false);
      game.state.combat = combat;
      jester.dice = 1;
      pin({ ctx: game.ctx } as Fight, face, 3);
      expect(queueAction(combat, ref(jester), "finale", [foe(rat)], game.ctx)).toBeNull();
      game.resolve();
      expect(rat.hp).toBeLessThan(rat.maxHp);
      expect(combat.log.filter((l) => l.text.includes("turns the mask"))).toHaveLength(1);
      expect(JSON.stringify(game.state).includes("clean-magic")).toBe(face === "magicPower");
    });
  }
});

test("the skill editor bounds the press chance and keeps no rule for the removed win chance", () => {
  expect(SKILL_RULES.percentChanceFields).toContain("chancePercent");
  expect(SKILL_RULES.probabilityFields).not.toContain("winChance");
});
