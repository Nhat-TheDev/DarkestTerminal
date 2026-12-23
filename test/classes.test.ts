import { describe, expect, test } from "bun:test";
import { CLASSES, getClass, getUnlockedPassiveRank, passiveRankDef, validateClass, validatePassiveStatusIds } from "../src/data/classes";
import type { PassiveSkillDefinition } from "../src/types";

describe("getUnlockedPassiveRank", () => {
  const passive: PassiveSkillDefinition = {
    id: "test-passive",
    name: "Test",
    description: "test",
    ranks: [
      { rank: 0, unlockLevel: 1 },
      { rank: 1, unlockLevel: 5 },
      { rank: 2, unlockLevel: 20 },
      { rank: 3, unlockLevel: 35 },
    ],
  };

  test("below level 5 is rank 0", () => {
    expect(getUnlockedPassiveRank(passive, 1)).toBe(0);
    expect(getUnlockedPassiveRank(passive, 4)).toBe(0);
  });
  test("a passive with no row for the level is not rank 0", () => {
    const later = { ...passive, ranks: passive.ranks.slice(1) };
    expect(getUnlockedPassiveRank(later, 4)).toBeNull();
    expect(passiveRankDef(later, 4)).toBeNull();
  });
  test("level 5-19 is rank 1", () => {
    expect(getUnlockedPassiveRank(passive, 5)).toBe(1);
    expect(getUnlockedPassiveRank(passive, 19)).toBe(1);
  });
  test("level 20-34 is rank 2", () => {
    expect(getUnlockedPassiveRank(passive, 20)).toBe(2);
    expect(getUnlockedPassiveRank(passive, 34)).toBe(2);
  });
  test("level 35+ is rank 3", () => {
    expect(getUnlockedPassiveRank(passive, 35)).toBe(3);
    expect(getUnlockedPassiveRank(passive, 100)).toBe(3);
  });
});

describe("passive ranks of the shipped classes", () => {
  test("every class has ranks 0 to III, and each level resolves to the highest unlocked one", () => {
    expect(CLASSES.length).toBe(15);
    for (const cls of CLASSES) {
      expect([1, 4, 5, 19, 20, 34, 35].map((level) => passiveRankDef(cls.passiveSkill, level)?.rank)).toEqual([0, 0, 1, 1, 2, 2, 3]);
    }
  });

  test("refuses a duplicate, missing or misplaced rank", () => {
    const knight = getClass("knight");
    const withRanks = (ranks: PassiveSkillDefinition["ranks"]) => ({ ...knight, passiveSkill: { ...knight.passiveSkill, ranks } });
    const [zero, one, two, three] = knight.passiveSkill.ranks;
    expect(() => validateClass(withRanks([one!, two!, three!]))).toThrow(/ranks 0, 1, 2 and 3/);
    expect(() => validateClass(withRanks([zero!, one!, one!, three!]))).toThrow(/ranks 0, 1, 2 and 3/);
    expect(() => validateClass(withRanks([{ ...zero!, unlockLevel: 2 }, one!, two!, three!]))).toThrow(/rank 0 must unlock at level 1/);
    expect(() => validateClass(withRanks([zero!, { ...one!, unlockLevel: 25 }, two!, three!]))).toThrow(/unlock levels must rise/);
  });
});

describe("validatePassiveStatusIds", () => {
  test("accepts every class as loaded, and refuses a rank naming a status that does not exist", () => {
    const viking = getClass("viking");
    expect(() => validatePassiveStatusIds(viking.id, viking.passiveSkill)).not.toThrow();
    const typo: PassiveSkillDefinition = {
      ...viking.passiveSkill,
      ranks: viking.passiveSkill.ranks.map((r) => (r.rank === 2 ? { ...r, thresholdStatusEffectId: "bloodrgae-ii" } : r)),
    };
    expect(() => validatePassiveStatusIds(viking.id, typo)).toThrow(/viking.*bloodrgae-ii/);
  });

  test("checks the status a Mage rank stacks, and the ones a Rogue or Plague Doctor passive names", () => {
    const mage = getClass("mage");
    const typo: PassiveSkillDefinition = { ...mage.passiveSkill, ranks: mage.passiveSkill.ranks.map((r) => ({ ...r, onHitStatusEffectId: "shreded" })) };
    expect(() => validatePassiveStatusIds(mage.id, typo)).toThrow(/mage.*onHitStatusEffectId "shreded"/);
    const rogue = getClass("rogue");
    expect(() => validatePassiveStatusIds(rogue.id, { ...rogue.passiveSkill, requiresTargetStatusId: "poisonned" })).toThrow(/requiresTargetStatusId "poisonned"/);
    const ninja = getClass("ninja");
    expect(ninja.passiveSkill.cloneSummonCastId).toBe("shadow-clone");
    expect(() => validatePassiveStatusIds(ninja.id, { ...ninja.passiveSkill, cloneSummonCastId: "shadow-clon" })).toThrow(/cloneSummonCastId "shadow-clon"/);
    const doctor = getClass("plague-doctor");
    expect(() => validatePassiveStatusIds(doctor.id, { ...doctor.passiveSkill, debuffPool: ["burning", "not-a-status"] })).toThrow(/debuffPool "not-a-status"/);
  });
});
