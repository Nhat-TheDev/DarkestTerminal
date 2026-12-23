import { describe, expect, test } from "bun:test";
import { getClass } from "../src/data/classes";
import { createCharacter, recomputeCharacterStats } from "../src/engine/party";
import { pinData } from "./helpers";

pinData(
  [getClass("knight").passiveSkill, { ranks: { 1: { maxHpPercent: 5 }, 2: { defensePercent: 10, maxHpPercent: 10 }, 3: { defensePercent: 14, maxHpPercent: 15 } } }],
);

describe("Knight passive: permanent stat buff", () => {
  test("the passive adds no aggro at any rank", () => {
    const cls = getClass("knight");
    for (const level of [4, 5, 20, 35]) {
      const knight = createCharacter(`v${level}`, "Knight", cls, level);
      recomputeCharacterStats(knight, 100, null);
      expect(knight.aggro).toBe(cls.baseAggro);
    }
  });

  test("rank 1/2/3 grant +5%/+10%/+15% maxHp and +7%/+10%/+14% defense over the same level with the passive artificially removed", () => {
    const cls = getClass("knight");
    for (const [level, hpPercent, defPercent] of [
      [5, 5, 7],
      [20, 10, 10],
      [35, 15, 14],
    ] as const) {
      const withPassive = createCharacter(`v-${level}`, "Knight", cls, level);
      recomputeCharacterStats(withPassive, 100, null);
      const noPassive = createCharacter(`v-${level}-base`, "Knight", cls, level);
      // createCharacter never runs recomputeCharacterStats, so this is the passive-free base.
      expect(withPassive.maxHp).toBe(Math.round(noPassive.maxHp * (1 + hpPercent / 100)));
      expect(withPassive.defense).toBe(Math.round(noPassive.defense * (1 + defPercent / 100)));
    }
  });
});
