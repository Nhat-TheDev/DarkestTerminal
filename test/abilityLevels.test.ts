import { describe, test, expect, afterAll } from "bun:test";
import { ABILITIES, MAX_ABILITY_LEVEL, abilityName, formatAbilityEffect, getAbility, getAbilityAtLevel, nextUnlock, validateAbilities } from "../src/data/abilities";
import { getClass } from "../src/data/classes";
import { t } from "../src/data/strings";
import { amountWithFloor } from "../src/engine/abilityEffects";
import { Game } from "../src/engine/game";
import { characterBaseStats, createCharacter, recomputeCharacterStats } from "../src/engine/party";
import { isSaveStateValid } from "../src/engine/save";
import { partyPanelLines } from "../src/ui/panels";
import { renderMain } from "../src/ui/screens/characterInfo";
import type { UiState } from "../src/ui/state";
import type { AbilityDefinition, AbilityEffect, AbilityLevelEntry, Id } from "../src/types";
import { mockAll, withAbility } from "./helpers";

const lifestealLevels: AbilityLevelEntry[] = [9, 10, 11, 12, 13].map((percent) => ({ effects: { 0: { percent } } }));

const CATALOG = [...ABILITIES];

function made(overrides: Partial<AbilityDefinition> = {}): AbilityDefinition {
  return { id: "made-up", name: "Made Up", description: "", rarity: "rare", archetypeIds: ["skeleton-guard"], effects: [{ kind: "lifesteal", percent: 8 }], levels: structuredClone(lifestealLevels), ...overrides };
}

function addToCatalog(ability: AbilityDefinition): AbilityDefinition {
  ABILITIES.push(ability);
  afterAll(() => {
    ABILITIES.splice(ABILITIES.indexOf(ability), 1);
  });
  return ability;
}

describe("ability levels", () => {
  const leech = addToCatalog(made());
  const two = addToCatalog(
    made({
      id: "made-up-two",
      effects: [{ kind: "statBoost", stat: "attack", amount: 5, minPercent: 5 }],
      levels: [{ effects: { 0: { amount: 6 } } }, { effects: { 0: { minPercent: 7 } } }, { effects: { 0: { amount: 8 } } }, { effects: { 0: { amount: 9 } } }, { effects: { 0: { amount: 10 } } }],
    }),
  );

  test("each level builds on the one before", () => {
    const percentAt = (level: number) => (getAbilityAtLevel(leech.id, level).effects[0] as { percent: number }).percent;
    expect([0, 2, 5].map(percentAt)).toEqual([8, 10, 13]);
    expect(getAbilityAtLevel(two.id, 2).effects[0]).toEqual({ kind: "statBoost", stat: "attack", amount: 6, minPercent: 7 });
    expect(getAbilityAtLevel(two.id, 3).effects[0]).toEqual({ kind: "statBoost", stat: "attack", amount: 8, minPercent: 7 });
    expect(leech.effects[0]).toEqual({ kind: "lifesteal", percent: 8 });
  });

  test("a change to the data in place is seen", () => {
    expect(getAbilityAtLevel(leech.id, 2).effects[0]).toEqual({ kind: "lifesteal", percent: 10 });
    const restore = mockAll([[leech, { levels: { 1: { effects: { 0: { percent: 30 } } } } }]]);
    expect(getAbilityAtLevel(leech.id, 2).effects[0]).toEqual({ kind: "lifesteal", percent: 30 });
    restore();
    expect(getAbilityAtLevel(leech.id, 2).effects[0]).toEqual({ kind: "lifesteal", percent: 10 });
  });

  test("the name carries the level above 0", () => {
    expect(abilityName(leech.id, 0)).toBe(leech.name);
    expect(abilityName(leech.id, 2)).toBe(t("ability.nameAtLevel", { name: leech.name, level: 2 }));
  });

  test("rejects a bad level list", () => {
    const withEntry = (entry: AbilityLevelEntry) => made({ levels: [entry, ...lifestealLevels.slice(1)] });
    expect(() => validateAbilities([made()])).not.toThrow();
    expect(() => validateAbilities([made({ levels: lifestealLevels.slice(0, 4) })])).toThrow("made-up");
    expect(() => validateAbilities([withEntry({ effects: { 1: { percent: 9 } } })])).toThrow("made-up");
    expect(() => validateAbilities([withEntry({ effects: { 0: { chance: 9 } } })])).toThrow("made-up");
    expect(() => validateAbilities([withEntry({})])).toThrow("made-up");
    expect(() => validateAbilities([withEntry({ effects: { 0: { percent: 8 } } })])).toThrow("made-up");
  });

  test("rejects an override that repeats the current value", () => {
    const flat = (second: number) =>
      made({
        effects: [{ kind: "statBoost", stat: "attack", amount: 5, minPercent: 5 }],
        levels: [6, 7, 8, 9, 10].map((minPercent, i) => ({ effects: { 0: { minPercent, amount: i === 1 ? second : 6 + i } } })),
      });
    expect(() => validateAbilities([flat(7)])).not.toThrow();
    expect(() => validateAbilities([flat(6)])).toThrow("made-up");
  });

  test("a flat amount that levels touch rises at every level", () => {
    for (const { id, effects, levels } of CATALOG) {
      effects.forEach((effect, i) => {
        // What a counter gains per event is a count, not a flat amount.
        if (!("amount" in effect) || effect.kind === "counter") return;
        if (!levels.some((level) => level.effects?.[i] && "amount" in level.effects[i]!)) return;
        const amounts = Array.from({ length: MAX_ABILITY_LEVEL + 1 }, (_, level) => (getAbilityAtLevel(id, level).effects[i] as typeof effect).amount);
        for (let level = 1; level < amounts.length; level++) expect(amounts[level]!, `${id} +${level}`).toBeGreaterThan(amounts[level - 1]!);
      });
    }
  });

  test("every ability grows at every level", () => {
    for (const { id } of ABILITIES) {
      for (let level = 0; level < MAX_ABILITY_LEVEL; level++) {
        expect(formatAbilityEffect(getAbilityAtLevel(id, level + 1)), `${id} +${level + 1}`).not.toBe(formatAbilityEffect(getAbilityAtLevel(id, level)));
      }
    }
  });
});

describe("a hero with a levelled ability", () => {
  const isAttack = (e: AbilityDefinition["effects"][number]) => e.kind === "statBoost" && e.stat === "attack";
  const levels = [6, 7, 8, 9, 10].map((amount) => ({ effects: { 0: { amount } } }));
  const withAttack = (body: (attack: { id: Id }) => void) =>
    withAbility([{ kind: "statBoost", stat: "attack", amount: 5, minPercent: 5 }], (id) => body({ id }), levels);

  test("has the stats of that level", () => {
    withAttack((attack) => {
      const knight = createCharacter("p1", "Knight", getClass("knight"), 100);
      const base = characterBaseStats(knight).attack;
      knight.equippedAbilityId = attack.id;
      knight.equippedAbilityLevel = MAX_ABILITY_LEVEL;
      recomputeCharacterStats(knight, 100, null);
      const effect = getAbilityAtLevel(attack.id, MAX_ABILITY_LEVEL).effects.find(isAttack) as { amount: number; minPercent?: number };
      expect(knight.attack).toBe(base + amountWithFloor(base, effect));
      expect(amountWithFloor(base, effect)).toBeGreaterThan(amountWithFloor(base, getAbility(attack.id).effects.find(isAttack) as typeof effect));
    });
  });

  test("shows the level in the party panel and on the character screen", () => {
    withAttack((attack) => {
      const game = new Game(7);
      const hero = game.state.party[0]!;
      hero.equippedAbilityId = attack.id;
      hero.equippedAbilityLevel = 2;
      const panel = partyPanelLines(game, { combat: null, snapshots: null, focus: null } as never, 0, 200);
      expect(panel.map((line) => line.map((chunk) => chunk.text).join("")).join("\n")).toContain(abilityName(attack.id, 2));
      const out = renderMain(game, { kind: "characterInfo", characterIndex: 0, previousUi: { kind: "room" } as UiState });
      const screen = typeof out === "string" ? out : out.chunks.map((chunk) => chunk.text).join("");
      expect(screen).toContain(abilityName(attack.id, 2));
      expect(screen.replace(/\s+/g, " ")).toContain(formatAbilityEffect(getAbilityAtLevel(attack.id, 2)));
    });
  });

  test("an ability level outside 0..max is not a valid save", () => {
    withAttack((attack) => {
      const game = new Game(7, ["knight", "mage", "rogue", "acolyte"]);
      const hero = game.state.party[0]!;
      hero.equippedAbilityId = attack.id;
      for (const level of [undefined, 0, MAX_ABILITY_LEVEL]) {
        hero.equippedAbilityLevel = level;
        expect(isSaveStateValid(game.state), String(level)).toBe(true);
      }
      for (const level of [-1, MAX_ABILITY_LEVEL + 1, 1.5]) {
        hero.equippedAbilityLevel = level;
        expect(isSaveStateValid(game.state), String(level)).toBe(false);
      }
    });
  });
});

const lifesteal: AbilityEffect = { kind: "lifesteal", percent: 5 };
const dodge: AbilityEffect = { kind: "dodgeChance", chance: 4 };
const expBoost: AbilityEffect = { kind: "expBoost", percent: 10 };
const addingLevels: AbilityLevelEntry[] = [
  { effects: { 0: { percent: 6 } } },
  { effects: { 0: { percent: 7 } } },
  { adds: [dodge] },
  { effects: { 1: { chance: 6 } } },
  { adds: [expBoost] },
];

describe("a level that adds an effect", () => {
  const kindsAt = (id: Id, level: number) => getAbilityAtLevel(id, level).effects.map((effect) => effect.kind);

  test("a level adds an effect, and only from that level on", () => {
    withAbility(
      [lifesteal],
      (id) => {
        expect(() => validateAbilities([getAbility(id)])).not.toThrow();
        expect(kindsAt(id, 2)).toEqual(["lifesteal"]);
        expect(kindsAt(id, 3)).toEqual(["lifesteal", "dodgeChance"]);
        expect(getAbilityAtLevel(id, 4).effects[1]).toEqual({ kind: "dodgeChance", chance: 6 });
        expect(kindsAt(id, 5)).toEqual(["lifesteal", "dodgeChance", "expBoost"]);
        expect(getAbility(id).effects).toEqual([lifesteal]);
        expect(dodge).toEqual({ kind: "dodgeChance", chance: 4 });
      },
      addingLevels,
    );
  });

  test("the text of +2 and +4 names nothing that is not unlocked", () => {
    const textOf = (effect: AbilityEffect) => formatAbilityEffect(made({ effects: [effect] })).slice(0, -1);
    withAbility(
      [lifesteal],
      (id) => {
        const at = (level: number) => formatAbilityEffect(getAbilityAtLevel(id, level));
        expect(at(2)).toBe(`${textOf({ kind: "lifesteal", percent: 7 })}.`);
        expect(at(3)).toContain(textOf(dodge));
        expect(at(4)).toBe(`${textOf({ kind: "lifesteal", percent: 7 })}. ${textOf({ kind: "dodgeChance", chance: 6 })}.`);
        expect(at(5)).toContain(textOf(expBoost));
      },
      addingLevels,
    );
  });

  const counted: AbilityEffect = { kind: "countedStrike", percent: 25, every: 4 };
  const poisoning: AbilityEffect = { kind: "poisonOnHit", chance: 25, statusEffectId: "poisoned", durationTurns: 2 };
  const over = (override: object) => ({ effects: { 0: override } }) as AbilityLevelEntry;
  const percentStep = (percent: number) => over({ percent });
  const unlocking = (third: AbilityLevelEntry, fifth: AbilityLevelEntry) =>
    made({ effects: [counted], levels: [percentStep(26), percentStep(27), third, percentStep(29), fifth] });
  const lasting = (third: AbilityLevelEntry, fifth: AbilityLevelEntry) => {
    const chance = (value: number) => over({ chance: value });
    return made({ effects: [poisoning], levels: [chance(26), chance(27), third, chance(29), fifth] });
  };

  test("the loader refuses a level that makes the ability worse", () => {
    const lowered = made({ levels: [percentStep(7), ...lifestealLevels.slice(1)] });
    expect(() => validateAbilities([lowered])).toThrow("made-up");
    const signed = (amounts: number[]) =>
      made({ effects: [{ kind: "statBoost", stat: "aggro", amount: -5 }], levels: amounts.map((amount) => over({ amount })) });
    expect(() => validateAbilities([signed([-6, -7, -8, -9, -10])])).not.toThrow();
    expect(() => validateAbilities([signed([-4, -7, -8, -9, -10])])).toThrow("made-up");
    expect(() => validateAbilities([signed([6, 7, 8, 9, 10])])).toThrow("made-up");
    expect(() => validateAbilities([unlocking(over({ every: 3 }), over({ every: 2 }))])).not.toThrow();
    expect(() => validateAbilities([unlocking(over({ every: 5 }), over({ every: 2 }))])).toThrow("made-up");
    expect(() => validateAbilities([lasting(over({ durationTurns: 3 }), over({ durationTurns: 4 }))])).not.toThrow();
    expect(() => validateAbilities([lasting(over({ durationTurns: 1 }), over({ durationTurns: 4 }))])).toThrow("made-up");
  });

  test("the loader refuses adds on level 1, 2 or 4, and an unlock at only one of +3 and +5", () => {
    const withUnlocksAt = (unlocks: number[], entry: (level: number) => AbilityLevelEntry) =>
      made({ levels: lifestealLevels.map((plain, i) => (unlocks.includes(i + 1) ? entry(i + 1) : plain)) });
    const adding = () => ({ adds: [dodge] });
    expect(() => validateAbilities([withUnlocksAt([3, 5], adding)])).not.toThrow();
    for (const extra of [1, 2, 4]) expect(() => validateAbilities([withUnlocksAt([extra, 3, 5], adding)]), `+${extra}`).toThrow("made-up");
    expect(() => validateAbilities([withUnlocksAt([3], adding)])).toThrow("made-up");
    expect(() => validateAbilities([withUnlocksAt([5], adding)])).toThrow("made-up");
    expect(() => validateAbilities([unlocking(over({ every: 3 }), percentStep(30))])).toThrow("made-up");
    expect(() => validateAbilities([lasting(over({ chance: 28 }), over({ durationTurns: 3 }))])).toThrow("made-up");
    const early = made({ effects: [counted], levels: [over({ every: 3 }), percentStep(27), over({ every: 2 }), percentStep(29), over({ every: 1 })] });
    expect(() => validateAbilities([early])).toThrow("made-up");
  });

  test("nextUnlock is 3 below +3, 5 from +3, null at +5, and null without unlocks", () => {
    withAbility(
      [lifesteal],
      (id) => expect([0, 1, 2, 3, 4, 5].map((level) => nextUnlock(id, level))).toEqual([3, 3, 3, 5, 5, null]),
      addingLevels,
    );
    withAbility([lifesteal], (id) => expect(nextUnlock(id, 0)).toBeNull());
  });
});

describe("withAbility", () => {
  test("its ability is carried by a hero like any other", () => {
    withAbility(
      [{ kind: "statBoost", stat: "attack", amount: 3 }],
      (id) => {
        const knight = createCharacter("p1", "Knight", getClass("knight"), 100);
        const base = characterBaseStats(knight).attack;
        knight.equippedAbilityId = id;
        knight.equippedAbilityLevel = 3;
        recomputeCharacterStats(knight, 100, null);
        expect(knight.attack).toBe(base + 3 + 7);
      },
      [{}, {}, { adds: [{ kind: "statBoost", stat: "attack", amount: 7 }] }, {}, {}],
    );
  });

  test("leaves the catalog as it was, even when the body throws", () => {
    const before = [...ABILITIES];
    let made: Id = "";
    expect(() =>
      withAbility([lifesteal], (id) => {
        made = id;
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(() => getAbility(made)).toThrow(made);
    expect(ABILITIES).toEqual(before);
  });
});

describe("an ability effect the engine cannot use", () => {
  const refused = (effect: object, reason: string) => {
    expect(() => validateAbilities([made({ effects: [effect as AbilityEffect] })])).toThrow(`Ability made-up: ${reason}`);
  };
  const poison = { kind: "poisonOnHit", chance: 10, statusEffectId: "poisoned", durationTurns: 2 };
  const bolt = { kind: "autoDamage", amount: 5 };

  test.each([
    ["an unknown kind", { kind: "dogeChance", chance: 4 }, 'unknown kind "dogeChance"'],
    ["a kind that is only an Object property", { kind: "toString" }, 'unknown kind "toString"'],
    ["an unknown field", { kind: "dodgeChance", chance: 4, percent: 4 }, 'dodgeChance has no field "percent"'],
    ["a missing number", { kind: "dodgeChance" }, 'dodgeChance needs "chance" to be a number'],
    ["a number written as text", { kind: "dodgeChance", chance: "4" }, 'dodgeChance needs "chance" to be a number'],
    ["a number that is not finite", { kind: "dodgeChance", chance: Infinity }, 'dodgeChance needs "chance" to be a number'],
    ["a bad optional number", { kind: "healOnKill", amount: 4, minPercent: "4" }, 'healOnKill needs "minPercent" to be a number'],
    ["an unknown stat", { kind: "statBoost", stat: "luck", amount: 4 }, 'statBoost needs "stat" to be one of'],
    ["an unknown status", { ...poison, statusEffectId: "not-a-status" }, 'poisonOnHit needs "statusEffectId" to be a status effect'],
    ["a duration of 0", { ...poison, durationTurns: 0 }, 'poisonOnHit needs "durationTurns" to be a whole number of at least 1'],
    ["half a turn", { kind: "cooldownReduction", turns: 1.5 }, 'cooldownReduction needs "turns" to be a whole number of at least 1'],
    ["a count of 0", { kind: "countedStrike", percent: 4, every: 0 }, 'countedStrike needs "every" to be a whole number of at least 1'],
    ["a flag set to false", { kind: "output", percent: 4, paidSkillOnly: false }, 'output needs "paidSkillOnly" to be true or left out'],
    ["an unknown thing to wait for", { kind: "output", percent: 4, after: "crit" }, 'output needs "after" to be one of basicAttack, dodge'],
    ["no turns", { kind: "statusTurns" }, 'statusTurns needs "turns" to be a whole number of at least 1'],
    ["turns that wait for an unknown thing", { kind: "statusTurns", turns: 1, after: "crit" }, 'statusTurns needs "after" to be one of basicAttack, dodge'],
    ["a flag that is not true or false", { ...bolt, isMagic: "yes" }, 'autoDamage needs "isMagic" to be true or false'],
    ["an animation that is not a name", { ...bolt, animation: 4 }, 'autoDamage needs "animation" to be a name or null'],
  ])("%s is refused", (_, effect, reason) => refused(effect, `effect 0: ${reason}`));

  test("an added effect is checked", () => {
    const levels = [...lifestealLevels];
    for (const level of [3, 5]) levels[level - 1] = { adds: [{ kind: "dodgeChance" } as AbilityEffect] };
    expect(() => validateAbilities([made({ levels })])).toThrow('Ability made-up: level 3 adds: dodgeChance needs "chance"');
  });

  test.each([0, -3, 1.5])("a level may not leave `every` at %p", (every) => {
    const effect: AbilityEffect = { kind: "countedStrike", every: 4, percent: 8 };
    const entry = (override: object) => ({ effects: { 0: override } });
    const levels = [entry({ percent: 9 }), entry({ percent: 10 }), entry({ every: 3 }), entry({ percent: 11 }), entry({ every })];
    expect(() => validateAbilities([made({ effects: [effect], levels })])).toThrow(
      'Ability made-up: level 5, effect 0: countedStrike needs "every" to be a whole number of at least 1',
    );
  });
});
