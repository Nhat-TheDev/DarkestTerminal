import { describe, test, expect } from "bun:test";
import { applySkillEffects, startCombat } from "../src/engine/combat";
import { getSkill, getEffectiveSkill, ownPassiveRank, getClass } from "../src/data/classes";
import { mitigatedOffense } from "../src/engine/resolver";
import { spawnMonster, getArchetype } from "../src/data/monsters";
import { makeCtx, withoutDamageRolls, pinData } from "./helpers";
import type { Character } from "../src/types";
import { BALANCE } from "../src/data/balanceConfig";

pinData(
  [BALANCE.combat, { defenseMitigationX: 60, defenseMitigationY: 10, ultimateMultiplierByFearTier: { 0: 1 } }],
  [getClass("knight"), { baseAttack: 12 }],
  [getSkill("slash"), { effects: { 0: { offenseMultiplierPercent: 95 } } }],
  [getSkill("aimed-shot"), { ranks: { 2: { effects: { 0: { critChance: 0.4 } } } } }],
  [getArchetype("goblin"), { baseDefense: 3 }],
);

/** Inflated hp, so no trial one-shots and clamps `dealt` to the same value whatever the crit roll (the clamp reads `hp`, not `maxHp`). */
function tankyTarget() {
  const target = spawnMonster("goblin", 1);
  target.hp = 1_000_000;
  return target;
}

function fillFocus(archer: Character) {
  archer.activeStatusEffects = [{ statusEffectId: "archer-focus", turnsRemaining: 9, stacks: 3 }];
}

describe("Archer passive: crit comes from Focus", () => {
  withoutDamageRolls();
  function critRate(skill: ReturnType<typeof getSkill>, primed = false) {
    const { ctx } = makeCtx();
    const archer = ctx.party.find((p) => p.classId === "archer")!;
    archer.level = 35;
    const combat = startCombat("test-room", [], ctx, false);
    const target = tankyTarget();
    const trials = 200;
    const dealtValues: number[] = [];
    for (let i = 0; i < trials; i++) {
      const before = target.hp;
      if (primed) fillFocus(archer);
      else archer.activeStatusEffects = [];
      applySkillEffects(skill, archer, [target], combat, ctx, []);
      dealtValues.push(before - target.hp);
    }
    const maxDealt = Math.max(...dealtValues);
    return dealtValues.filter((d) => d === maxDealt).length / trials;
  }

  test("volley-shot (no innate crit) has no passive crit without Focus", () => {
    expect(critRate(getEffectiveSkill(getSkill("volley-shot"), 35))).toBe(1);
  });

  test("volley-shot crits at 3 Focus worth of chance (30%)", () => {
    const rate = critRate(getEffectiveSkill(getSkill("volley-shot"), 35), true);
    expect(rate).toBeGreaterThan(0.22);
    expect(rate).toBeLessThan(0.38);
  });

  test("aimed-shot's own 40% crit chance adds Focus on top", () => {
    const rate = critRate(getEffectiveSkill(getSkill("aimed-shot"), 35), true);
    expect(rate).toBeGreaterThan(0.62);
    expect(rate).toBeLessThan(0.78);
  });

  test("deadeye-shot (already guaranteed 100%) drawing on Focus uses the passive's floor when it is higher than the skill's own", () => {
    const { ctx } = makeCtx();
    const archer = ctx.party.find((p) => p.classId === "archer")!;
    archer.level = 35;
    const skill = getEffectiveSkill(getSkill("deadeye-shot"), 35); // rank 1: no own critMultiplierPercent
    const combat = startCombat("test-room", [], ctx, false);
    const target = tankyTarget();
    fillFocus(archer);
    const before = target.hp;
    applySkillEffects(skill, archer, [target], combat, ctx, []);
    const dealt = before - target.hp;

    const effect = skill.effects![0]!;
    const base = (effect.amount ?? 0) + mitigatedOffense(archer.attack * ((effect.offenseMultiplierPercent ?? 100) / 100), target.defense);
    const expectedWithArcherMultiplier = Math.max(1, Math.round(base * ownPassiveRank(archer)!.focusCritMultiplierPercent! / 100 * (1 + 3 * ownPassiveRank(archer)!.focusDamagePercent! / 100)));
    expect(dealt).toBe(expectedWithArcherMultiplier);
  });

  test("a non-Archer character's basic attack is unaffected by this passive", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.level = 35;
    const skill = getSkill("slash");
    const combat = startCombat("test-room", [], ctx, false);
    const target = tankyTarget();
    const before = target.hp;
    applySkillEffects(skill, knight, [target], combat, ctx, []);
    const dealt = before - target.hp;

    const effect = skill.effects![0]!;
    const base = (effect.amount ?? 0) + mitigatedOffense(knight.attack * ((effect.offenseMultiplierPercent ?? 100) / 100), target.defense);
    expect(dealt).toBe(Math.max(1, Math.round(base)));
  });
});
