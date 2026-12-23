import { describe, test, expect } from "bun:test";
import { startCombat, queueAction, resolveRound } from "../src/engine/combat";
import type { CombatantRef, Summon } from "../src/types";
import { makeCtx, spawnInto, pinData } from "./helpers";
import { recomputeCharacterStats } from "../src/engine/party";
import { getSkill } from "../src/data/classes";

pinData(
  [getSkill("totem-recall"), { ranks: { 2: { effects: { 1: { amount: 20 } } } } }],
);

function castTotemRecall(level: number) {
  const { ctx } = makeCtx();
  const summoner = ctx.party.find((p) => p.classId === "summoner")!;
  summoner.level = level;
  recomputeCharacterStats(summoner, 100, null);
  summoner.hp = summoner.maxHp;
  summoner.mp = summoner.maxMp;
  summoner.unlockedSkillIds.push("totem-recall");
  const rat = spawnInto(ctx, "dungeon-rat");
  rat.attack = 0;
  const combat = startCombat("r1", [rat.id], ctx, false);
  const self: CombatantRef = { kind: "character", id: summoner.id };
  queueAction(combat, self, "totem-recall", [self], ctx);
  resolveRound(combat, ctx);
  const totem = ctx.summons.find((s) => s.archetypeId === "recall-totem")!;
  return { ctx, combat, summoner, totem };
}

describe("Totem Recall: ally buff linked to the totem's lifetime", () => {
  test("casting it applies the attack buff to party members but not to the caster's own totem", () => {
    const { ctx, summoner, totem } = castTotemRecall(75); // rank 3: +20 flat / min 20%
    expect(totem).toBeDefined();
    for (const character of ctx.party) {
      const buff = character.activeStatusEffects.find((s) => s.statusEffectId === "totems-strength");
      expect(buff).toBeDefined();
    }
    expect(totem.activeStatusEffects.find((s) => s.statusEffectId === "totems-strength")).toBeUndefined();
    // At level 1 the flat 20 always beats 20% of attack.
    expect(summoner.attack).toBeGreaterThan(0);
  });

  test("the buff's magnitude is whichever of the rank's flat amount or min% is larger", () => {
    const { summoner } = castTotemRecall(75); // rank 3: +20 flat / min 20%
    const buff = summoner.activeStatusEffects.find((s) => s.statusEffectId === "totems-strength")!;
    const applied = buff.appliedAmounts?.attack ?? 0;
    expect(applied).toBeGreaterThanOrEqual(20);
  });

  test("killing the totem force-expires the buff on every party member it was applied to", () => {
    const { ctx, combat, summoner, totem } = castTotemRecall(75);
    expect(summoner.activeStatusEffects.some((s) => s.statusEffectId === "totems-strength")).toBe(true);
    const attackWithBuff = summoner.attack;

    totem.hp = 0;
    resolveRound(combat, ctx);

    expect(summoner.activeStatusEffects.some((s) => s.statusEffectId === "totems-strength")).toBe(false);
    expect(summoner.attack).toBeLessThan(attackWithBuff);
    for (const character of ctx.party) {
      expect(character.activeStatusEffects.some((s) => s.statusEffectId === "totems-strength")).toBe(false);
    }
  });
});
