import { describe, expect, test } from "bun:test";
import { applySkillEffects, startCombat } from "../src/engine/combat";
import { absorbFearGain } from "../src/engine/partyResource";
import { getClass, ownPassiveRank, passiveRankDef } from "../src/data/classes";
import { spawnMonster } from "../src/data/monsters";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import { makeCtx, withoutDamageRolls, pinData } from "./helpers";
import type { SkillDefinition } from "../src/types";
import { getStatusEffect } from "../src/data/statusEffects";

pinData(
  [getClass("knight").passiveSkill, { ranks: { 0: { interceptWeakestChancePercent: 15 } } }],
  [getClass("mage").passiveSkill, { ranks: { 0: { durationTurns: 2 } } }],
  [getClass("viking").passiveSkill, { ranks: { 0: { selfDamagePerHitMaxHPPercent: 1 }, 1: { selfDamagePerHitMaxHPPercent: 3 } } }],
  [getClass("summoner").passiveSkill, { ranks: { 0: { minionMaxHpPercent: 10 } } }],
  [getClass("warlock").passiveSkill, { ranks: { 0: { stackBurstPowerPercent: 40 } } }],
  [getClass("bard").passiveSkill, { ranks: { 0: { partyResourcePowerPercentPerPoint: 0.5 } } }],
  [getClass("druid").passiveSkill, { ranks: { 0: { formBonuses: { 0: { healBoostPercent: 5 }, 1: { maxHpPercent: 7 } } } } }],
  [getStatusEffect("shredded-0"), { maxStacks: 1, perTurnEffects: { 0: { amount: -2 } } }],
);

const strike: SkillDefinition = { id: "test-strike", name: "Test", description: "", target: "singleEnemy", effects: [{ kind: "damage", amount: 5 }], slot: 1, unlockLevel: 1, mpCost: 0 };

function setup(classId: string, level: number) {
  const { ctx } = makeCtx();
  const hero = ctx.party.find((c) => c.classId === classId)!;
  hero.level = level;
  return { ctx, hero, combat: startCombat("test-room", [], ctx, false) };
}

const rankZero = (classId: string) => passiveRankDef(getClass(classId).passiveSkill, 1)!;

describe("Rank 0 of the seven unreworked classes", () => {
  withoutDamageRolls();

  test("Knight intercepts at 15% with no stat bonus", () => {
    expect(rankZero("knight")).toEqual({ rank: 0, unlockLevel: 1, interceptWeakestChancePercent: 15 });
  });

  test("Summoner keeps one minion with +10% HP and no attack bonus", () => {
    expect(rankZero("summoner")).toEqual({ rank: 0, unlockLevel: 1, minionMaxHpPercent: 10, maxActiveMinions: 1 });
  });

  test("Warlock's free Hex is at 40% with no spread on death", () => {
    expect(rankZero("warlock")).toEqual({ rank: 0, unlockLevel: 1, stackBurstPowerPercent: 40 });
  });

  test("Mage hits shred one weak stack that refreshes", () => {
    const { ctx, hero, combat } = setup("mage", 1);
    const target = spawnMonster("goblin", 20);
    target.hp = target.maxHp = 10000;
    const before = target.defense;
    applySkillEffects(strike, hero, [target], combat, ctx, []);
    applySkillEffects(strike, hero, [target], combat, ctx, []);
    const shred = target.activeStatusEffects.filter((s) => s.statusEffectId === "shredded-0");
    expect(shred).toHaveLength(1);
    expect(shred[0]!.turnsRemaining).toBe(2);
    expect(before - target.defense).toBe(Math.max(2, Math.round(before * 0.03)));
  });

  test.each([
    [1, "bloodrage-0", 1],
    [5, "bloodrage", 3],
  ])("Viking at level %s gains %s and pays %s%% max HP per damaging cast", (level, statusId, cost) => {
    const { ctx, hero, combat } = setup("viking", level);
    hero.hp = Math.floor(hero.maxHp * 0.25);
    const before = hero.hp;
    applySkillEffects(strike, hero, [spawnMonster("goblin", 1)], combat, ctx, []);
    expect(hero.activeStatusEffects.map((s) => s.statusEffectId)).toContain(statusId);
    expect(before - hero.hp).toBe(Math.round(hero.maxHp * cost / 100));
  });

  test("Viking at level 4 gains nothing above 30% HP", () => {
    const { ctx, hero, combat } = setup("viking", 4);
    hero.hp = Math.ceil(hero.maxHp * 0.35);
    applySkillEffects(strike, hero, [spawnMonster("goblin", 1)], combat, ctx, []);
    expect(hero.activeStatusEffects).toHaveLength(0);
  });

  test("Bard Fervor starts at 5 of 15 and absorbs no Fear", () => {
    const { ctx, hero, combat } = setup("bard", 1);
    expect(combat.partyResource).toEqual({ ownerId: hero.id, value: 5 });
    expect(absorbFearGain(hero, 6, combat, ctx)).toBe(6);
    expect(combat.partyResource!.value).toBe(5);
    expect(ownPassiveRank(hero)!.partyResourcePowerPercentPerPoint).toBe(0.5);
  });

  test("Druid's forms give the small bonus", () => {
    expect(rankZero("druid").formBonuses!.map(({ formId, name, ...bonus }) => bonus)).toEqual([{ healBoostPercent: 5 }, { maxHpPercent: 7 }, { critChancePercent: 2 }]);
  });

  test("the passive text states only what Rank 0 gives", () => {
    const text = (classId: string) => formatPassiveEffect(getClass(classId).passiveSkill, rankZero(classId));
    expect(text("knight")).toBe("15% chance to take a hit aimed at the weakest ally.");
    expect(text("summoner")).toBe("Minions get +10% HP. Can keep 1 minion active at once.");
    expect(text("mage")).toContain("up to 1 stack.");
    expect(text("bard")).not.toContain("fear");
    expect(text("warlock")).not.toContain("falls");
  });
});
