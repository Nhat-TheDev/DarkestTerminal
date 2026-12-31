import { describe, expect, test } from "bun:test";
import { BALANCE } from "../src/data/balanceConfig";
import { assertMonsterKitConsistent, getArchetype, MONSTER_ARCHETYPES, MONSTER_SKILLS, spawnMonster } from "../src/data/monsters";
import { getStatusEffect } from "../src/data/statusEffects";
import { livingCharacterRefs, queueAction, resolveRound, spawnAdditionalSummon, startCombat } from "../src/engine/combat";
import { endSummon } from "../src/engine/combatSummons";
import { breakShell, formShell } from "../src/engine/monsterShell";
import { applyStatusEffectToActor, resolveSkillEffect } from "../src/engine/resolver";
import type { MonsterTier } from "../src/types";
import { makeCtx, pickAnyAction, pinCombatBalance, pinData, sk, withFixture } from "./helpers";

const RAGE = BALANCE.combat.bossRage.statusEffectId;
pinCombatBalance({ bossRage: { everyRounds: 2, statusEffectId: RAGE }, stunResistPercentByTier: { normal: 0, elite: 0, boss: 40 } });
pinData([getStatusEffect(RAGE), { maxStacks: 3, perTurnEffects: { 0: { minPercent: 20 } } }]);

const idle = sk("fx-idle", { target: "self", effects: [] });

function fight(tier: MonsterTier, body: (f: { monster: ReturnType<typeof spawnMonster>; round: () => void; stacks: () => number; ctx: ReturnType<typeof makeCtx>["ctx"]; combat: ReturnType<typeof startCombat> }) => void): void {
  withFixture([idle], { actionWeights: { [tier]: { "fx-idle": 1 } }, roles: [tier], bossTelegraph: undefined }, () => {
    const { ctx } = makeCtx(1);
    const monster = spawnMonster("fixture-boss", 1, { tier });
    Object.assign(monster, { hp: 1e9, maxHp: 1e9, attack: 1000 });
    ctx.monsters.push(monster);
    const combat = startCombat("r1", [monster.id], ctx, true);
    const round = () => {
      for (const ref of livingCharacterRefs(combat, ctx)) {
        const { skillId, targets } = pickAnyAction(ctx, combat, ref);
        queueAction(combat, ref, skillId, targets, ctx);
      }
      resolveRound(combat, ctx);
    };
    body({ monster, round, ctx, combat, stacks: () => monster.activeStatusEffects.find((s) => s.statusEffectId === RAGE)?.stacks ?? 0 });
  });
}

const ragePart = (monster: ReturnType<typeof spawnMonster>) => monster.activeStatusEffects.find((s) => s.statusEffectId === RAGE)?.appliedAmounts?.attack ?? 0;

describe("boss rage", () => {
  test("a boss gains a stack at the end of every period, up to the cap, and keeps it", () => {
    fight("boss", ({ monster, round, stacks }) => {
      const seen = Array.from({ length: 10 }, () => (round(), stacks()));
      expect(seen).toEqual([0, 1, 1, 2, 2, 3, 3, 3, 3, 3]);
      expect(monster.activeStatusEffects.find((s) => s.statusEffectId === RAGE)!.turnsRemaining).toBeUndefined();
    });
  });

  test("each stack adds the same share of the boss's own attack, whatever else moves it", () => {
    fight("boss", ({ monster, round }) => {
      round();
      round();
      expect(ragePart(monster)).toBe(200);
      applyStatusEffectToActor(monster, "empower", null, { log: [] }, { amount: 500, minPercent: 0 });
      round();
      round();
      expect(ragePart(monster)).toBe(400);
    });
  });

  test("an elite never gains it", () => {
    fight("elite", ({ round, stacks }) => {
      for (let i = 0; i < 4; i++) round();
      expect(stacks()).toBe(0);
    });
  });
});

describe("stun resistance", () => {
  const stun = { kind: "applyStatusEffect", statusEffectId: "stunned", durationTurns: 1 } as const;
  const stunWithRoll = (tier: MonsterTier, roll: number) => {
    let stunned = false;
    const log: { text: string }[] = [];
    fight(tier, ({ monster, ctx }) => {
      resolveSkillEffect(stun, ctx.party[0]!, monster, { log: log as never, rollDamage: () => roll });
      stunned = monster.activeStatusEffects.some((s) => s.statusEffectId === "stunned");
    });
    return { stunned, log };
  };

  test("a boss throws a stun off below its chance and takes it from there up", () => {
    const resisted = stunWithRoll("boss", 0.39);
    expect(resisted.stunned).toBe(false);
    expect(resisted.log.at(-1)!.text).toContain("throws off Stunned");
    expect(stunWithRoll("boss", 0.4).stunned).toBe(true);
  });

  test("an elite has no such chance, and other debuffs always land on a boss", () => {
    expect(stunWithRoll("elite", 0).stunned).toBe(true);
    fight("boss", ({ monster, ctx }) => {
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "weakened", durationTurns: 1 }, ctx.party[0]!, monster, { log: [], rollDamage: () => 0 });
      expect(monster.activeStatusEffects.map((s) => s.statusEffectId)).toContain("weakened");
    });
  });

  test("the stun of a dying summon's burst is resisted too", () => {
    fight("boss", ({ monster, ctx, combat }) => {
      const ninja = ctx.party.find((c) => c.classId === "ninja")!;
      const summon = spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, ninja, combat, ctx, [])!;
      summon.deathBurst = { amount: 0, offenseMultiplierPercent: 0, offensiveStatOverride: 0, target: "all", statusEffectId: "stunned", statusEffectChance: 1, durationTurns: 1 };
      ctx.rng.chance = () => true;
      ctx.rng.next = () => 0;
      endSummon(summon, combat, ctx, combat.log);
      expect(monster.activeStatusEffects.map((s) => s.statusEffectId)).not.toContain("stunned");
      expect(combat.log.map((l) => l.text).join()).toContain("throws off Stunned");
    });
  });

  test("a breaking shell always stuns its bearer", () => {
    const golem = spawnMonster("ancient-golem", 80, { tier: "boss" });
    formShell(golem, null as never);
    breakShell(golem, { log: [], rollDamage: () => 0 });
    expect(golem.activeStatusEffects.map((s) => s.statusEffectId)).toContain(getArchetype("ancient-golem").shell!.breakStatusId);
  });
});

describe("bossHp", () => {
  const hpAt = (bossHp: object | undefined, depth: number, tier: MonsterTier, bossGrowthExponent = 1) => {
    let hp = 0;
    withFixture([idle], { actionWeights: { elite: { "fx-idle": 1 }, boss: { "fx-idle": 1 } }, minFloor: 20, bossTelegraph: undefined, bossHp, bossGrowthExponent }, () => {
      hp = spawnMonster("fixture-boss", depth, { tier }).maxHp;
    });
    return hp;
  };

  test("scales a boss's max HP, and grows for every ten floors past its first", () => {
    const bossHp = { percent: 150, percentPerTenFloors: 10 };
    expect(hpAt(bossHp, 20, "boss") / hpAt(undefined, 20, "boss")).toBeCloseTo(1.5, 1);
    expect(hpAt(bossHp, 70, "boss") / hpAt(undefined, 70, "boss")).toBeCloseTo(2, 1);
    expect(hpAt(bossHp, 70, "elite")).toBe(hpAt(undefined, 70, "elite"));
  });

  test("quadratic growth reaches a quarter of the gain halfway and stops at the checkpoint", () => {
    const curve = { percent: 100, percentPerTenFloors: 10 };
    for (const [depth, ratio] of [[20, 1], [60, 1.2], [100, 1.8], [115, 1.8]] as const) {
      expect(hpAt(curve, depth, "boss", 2) / hpAt(undefined, depth, "boss")).toBeCloseTo(ratio, 1);
    }
  });

  test("a percent of 0 fails at load", () => {
    const broken = MONSTER_ARCHETYPES.map((a) => (a.id === "lich" ? { ...a, bossHp: { percent: 0 } } : a));
    expect(() => assertMonsterKitConsistent(broken, MONSTER_SKILLS)).toThrow("bossHp");
  });
});
