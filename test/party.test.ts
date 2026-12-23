import { describe, expect, test } from "bun:test";
import { getClass } from "../src/data/classes";
import { characterStatBreakdown, createCharacter, recomputeCharacterStats } from "../src/engine/party";
import { getStatusEffect, STATUS_EFFECTS } from "../src/data/statusEffects";
import { applyStatusEffectToActor, expireStatusEffect } from "../src/engine/statuses";
import { applyExhaustedMultiplier } from "../src/engine/survival";
import { MAX_LEVEL } from "../src/data/levelGrowth";
import { RELIGIONS } from "../src/data/religions";
import type { Summon, StatusEffectDefinition } from "../src/types";
import { pinData, spawnInto, makeCtx } from "./helpers";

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

describe("accuracy", () => {
  test("accuracy does not grow with level", () => {
    const cls = getClass("knight");
    for (const level of [1, MAX_LEVEL]) {
      expect(createCharacter("a", "A", cls, level).accuracy).toBe(cls.baseAccuracy);
    }
  });

  test("an exhausted party loses accuracy, a boon does not change it", () => {
    const cls = getClass("knight");
    const hero = createCharacter("a", "A", cls);
    expect(characterStatBreakdown(hero, 0, null).accuracy.total).toBe(applyExhaustedMultiplier(cls.baseAccuracy, 0));
    for (const religion of RELIGIONS) {
      expect(characterStatBreakdown(hero, 100, { religionId: religion.id, depth: 1 }).accuracy.boon).toBe(0);
    }
  });

  test("an accuracy status on a minion or a monster changes nothing", () => {
    const status: StatusEffectDefinition = { id: "fx-sharp-eye", name: "Fixture Sharp Eye", description: "x", perTurnEffects: [{ kind: "modifyCombatStat", combatStat: "accuracy", amount: 6 }] };
    STATUS_EFFECTS.push(status);
    try {
      const { ctx } = makeCtx();
      const monster = spawnInto(ctx, "goblin");
      const minion: Summon = { id: "s1", ownerId: "p1", archetypeId: "shadow-clone", name: "Clone", hp: 5, maxHp: 5, attack: 1, defense: 1, magicPower: 0, aggro: 1, speed: 1, activeStatusEffects: [], actionsTaken: 0, maxActions: 2 };
      for (const actor of [monster, minion]) {
        applyStatusEffectToActor(actor, status.id, 2, { log: [] });
        expect("accuracy" in actor).toBe(false);
        const active = actor.activeStatusEffects.find((s) => getStatusEffect(s.statusEffectId) === status)!;
        expireStatusEffect(actor, active, { log: [] });
        expect("accuracy" in actor).toBe(false);
      }
    } finally {
      STATUS_EFFECTS.splice(STATUS_EFFECTS.indexOf(status), 1);
    }
  });
});
