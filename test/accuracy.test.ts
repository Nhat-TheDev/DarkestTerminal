import { describe, expect, test } from "bun:test";
import { accuracyConfigError, type AccuracyConfig } from "../src/data/balanceConfig";
import { getClass } from "../src/data/classes";
import { getArchetype } from "../src/data/monsters";
import { getStatusEffect } from "../src/data/statusEffects";
import { getSummonArchetype } from "../src/data/summons";
import { applySkillEffects, queueAction, resolveRound, spawnAdditionalSummon, startCombat } from "../src/engine/combat";
import { endSummon } from "../src/engine/combatSummons";
import { runSummonTurn } from "../src/engine/combatTurns";
import { attackAccuracy, gapHitChance, raisedDebuffChance } from "../src/engine/damageMath";
import { resolveEchoes } from "../src/engine/echo";
import { runMonsterTurn } from "../src/engine/monsterAI";
import { getFearAccuracyPenalty, getFearTier, rollHits } from "../src/engine/resolver";
import type { Character, SkillDefinition, SkillEffect, Summon } from "../src/types";
import { makeCtx, pinAccuracy, pinData, spawnInto } from "./helpers";
import { CONFIGURED_ACCURACY } from "./setup";

pinAccuracy();
pinData(
  [getArchetype("ghost"), { baseAccuracy: 18 }],
  [getStatusEffect("absolved-ii"), { debuffResistPercent: 50 }],
);

const FEARFUL = 100;

function skill(partial: Partial<SkillDefinition> = {}): SkillDefinition {
  return { id: "t-skill", name: "Test", description: "", mpCost: 0, slot: 1, unlockLevel: 1, isUltimate: false, target: "singleEnemy", effects: [{ kind: "damage", amount: 1 }], ...partial };
}

function setup() {
  const { ctx } = makeCtx(3);
  const ghost = spawnInto(ctx, "ghost");
  const combat = startCombat("r1", [ghost.id], ctx, false);
  const archer = ctx.party.find((c) => c.classId === "archer")!;
  ghost.hp = ghost.maxHp = 100000;
  ghost.speed = archer.accuracy + 20;
  return { ctx, combat, ghost, archer };
}

test.each([
  [-50, 1], [-8, 1], [-3, 0.99], [0, 0.99], [3, 0.99], [11.5, 0.9675], [20, 0.9], [60, 0.9],
])("a gap of %p hits with chance %p", (gap, chance) => {
  expect(gapHitChance(gap)).toBeCloseTo(chance, 10);
});

describe("rollHits", () => {
  test("Fear and Blinded cut below the floor", () => {
    const { ctx, ghost, archer } = setup();
    archer.survival.fear = FEARFUL;
    const penalty = getFearAccuracyPenalty(getFearTier(FEARFUL));
    expect(penalty).toBeGreaterThan(0);
    const threshold = 1 - gapHitChance(20) * (1 - penalty);
    expect(rollHits(archer, ghost, ctx.party, () => threshold - 1e-9)).toBe(false);
    expect(rollHits(archer, ghost, ctx.party, () => threshold)).toBe(true);
  });

  test("a target with negative speed is always hit", () => {
    const { ctx, ghost, archer } = setup();
    ghost.speed = -20;
    expect(rollHits(archer, ghost, ctx.party, () => 0)).toBe(true);
  });

  test("a minion uses its owner's accuracy, even after the owner fell", () => {
    const { ctx, archer } = setup();
    archer.accuracy += 5;
    archer.isAlive = false;
    expect(attackAccuracy({ id: "s1", ownerId: archer.id } as Summon, ctx.party)).toBe(archer.accuracy);
  });

  test("a monster uses its archetype's accuracy", () => {
    const { ctx, ghost } = setup();
    expect(attackAccuracy(ghost, ctx.party)).toBe(getArchetype("ghost").baseAccuracy);
  });
});

describe("casting", () => {
  test("an area skill rolls against each target's own speed", () => {
    const { ctx, combat, ghost, archer } = setup();
    const slow = spawnInto(ctx, "ghost");
    slow.hp = slow.maxHp = 100000;
    slow.speed = 0;
    ctx.rng.next = () => 0.05;
    applySkillEffects(skill({ target: "allEnemies" }), archer, [ghost, slow], combat, ctx, combat.log);
    expect(ghost.hp).toBe(ghost.maxHp);
    expect(slow.hp).toBeLessThan(slow.maxHp);
  });

  test.each([{ isUltimate: true }, { alwaysHits: true }])("%p ignores the gap", (flags) => {
    const { ctx, combat, ghost, archer } = setup();
    ctx.rng.next = () => 0.05;
    applySkillEffects(skill(flags), archer, [ghost], combat, ctx, combat.log);
    expect(ghost.hp).toBeLessThan(ghost.maxHp);
  });

  test("the miss line blames Fear only when Fear lowers accuracy", () => {
    const { ctx, combat, ghost, archer } = setup();
    ctx.rng.next = () => 0;
    const missLine = (source: typeof archer | typeof ghost, target: typeof archer | typeof ghost) => {
      const log: typeof combat.log = [];
      applySkillEffects(skill(), source, [target], combat, ctx, log);
      return log.at(-1)!.text;
    };
    expect(missLine(archer, ghost)).toBe(`${archer.name} misses ${ghost.name}.`);
    archer.survival.fear = FEARFUL;
    expect(missLine(archer, ghost)).toBe(`${archer.name} misses its attack on ${ghost.name} from fear.`);
    ghost.activeStatusEffects.push({ statusEffectId: "blinded", turnsRemaining: 2 });
    archer.survival.fear = 0;
    expect(missLine(ghost, archer)).toBe(`${ghost.name} misses ${archer.name}.`);
  });
});

// Draw 0.05 misses at the floor gap and hits a target far slower than the attacker.
describe.each([["a fast", true], ["a slow", false]] as const)("the hit roll reads %s target's speed", (_, fast) => {
  const speedFor = (accuracy: number) => (fast ? accuracy + 20 : 0);

  test("for an effect with its own targets", () => {
    const { ctx, combat, ghost, archer } = setup();
    const other = spawnInto(ctx, "ghost");
    ghost.speed = speedFor(archer.accuracy);
    ctx.rng.next = () => 0.05;
    applySkillEffects(skill({ effects: [{ kind: "damage", amount: 1, target: "allEnemies" }] }), archer, [other], combat, ctx, combat.log);
    expect(ghost.hp < ghost.maxHp).toBe(!fast);
  });

  test("for an Overwatch shot", () => {
    const { ctx, combat, ghost, archer } = setup();
    for (const c of ctx.party) c.isAlive = c === archer;
    ghost.speed = speedFor(archer.accuracy);
    archer.activeStatusEffects.push({ statusEffectId: "overwatched", turnsRemaining: 1 });
    ctx.rng.next = () => 0.05;
    resolveRound(combat, ctx);
    expect(ghost.hp < ghost.maxHp).toBe(!fast);
  });

  test("for a minion's basic attack", () => {
    const { ctx, combat, ghost, ninja, clone } = withClone();
    ghost.speed = speedFor(ninja.accuracy);
    ctx.rng.next = () => 0.05;
    runSummonTurn({ kind: "summon", id: clone.id }, combat, ctx);
    expect(ghost.hp < ghost.maxHp).toBe(!fast);
  });

  test("for a monster's basic attack", () => {
    const { ctx, combat, ghost, archer } = setup();
    for (const c of ctx.party) c.isAlive = c === archer;
    archer.speed = speedFor(getArchetype("ghost").baseAccuracy);
    archer.hp = archer.maxHp = 100000;
    ghost.activeStatusEffects.push({ statusEffectId: "silenced", turnsRemaining: 2 });
    ctx.rng.next = () => 0.05;
    runMonsterTurn({ kind: "monster", id: ghost.id }, combat, ctx);
    expect(archer.hp < archer.maxHp).toBe(!fast);
  });
});

function withClone() {
  const scene = setup();
  const ninja = scene.ctx.party.find((c) => c.classId === "ninja")!;
  ninja.level = 100;
  ninja.accuracy = 18;
  const clone = spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, ninja, scene.combat, scene.ctx, [])!;
  return { ...scene, ninja, clone };
}

test.each([[0.5, 8, 0.5], [0.5, 10, 0.5], [0.5, 13, 0.512], [0.5, 18, 0.532], [0.98, 18, 1]])(
  "a %p chance with accuracy %p lands at %p", (chance, accuracy, raised) => {
    expect(raisedDebuffChance(chance, accuracy)).toBeCloseTo(raised, 10);
  });

describe("debuff chance", () => {
  const status = (statusEffectId = "bleeding", over: Partial<SkillEffect> = {}): SkillEffect => ({ kind: "applyStatusEffect", statusEffectId, durationTurns: 2, chance: 0.5, ...over });

  /** Every attack lands, and each chance asked for is recorded and fails. */
  function scene() {
    const made = withClone();
    const asked: number[] = [];
    made.ctx.rng.next = () => 0.99;
    made.ctx.rng.chance = (p) => (asked.push(p), false);
    made.archer.accuracy = 18;
    return { ...made, asked };
  }

  const raised = () => raisedDebuffChance(0.5, 18);

  test.each([{}, { isUltimate: true }])("a character's skill status rolls the raised chance %p", (flags) => {
    const { ctx, combat, ghost, archer, asked } = scene();
    applySkillEffects(skill({ ...flags, effects: [status()] }), archer, [ghost], combat, ctx, combat.log);
    expect(asked).toContain(raised());
  });

  test("so does an effect with its own targets", () => {
    const { ctx, combat, ghost, archer, asked } = scene();
    applySkillEffects(skill({ effects: [status("bleeding", { target: "allEnemies" })] }), archer, [ghost], combat, ctx, combat.log);
    expect(asked).toContain(raised());
  });

  test("a status carried by a hit rolls the raised chance", () => {
    const { ctx, combat, ghost, archer, asked } = scene();
    const onHitStatus = { statusEffectId: "bleeding", chance: 0.5, durationTurns: 2 };
    applySkillEffects(skill({ effects: [{ kind: "damage", amount: 1, onHitStatus }] }), archer, [ghost], combat, ctx, combat.log);
    expect(asked).toContain(raised());
  });

  test("a reaction's chance is raised", () => {
    const { ctx, combat, ghost, asked } = scene();
    const doctor = ctx.party.find((c) => c.classId === "plague-doctor")!;
    doctor.level = 100;
    doctor.accuracy = 18;
    ghost.toxicity = { value: 999, idleTurns: 0 };
    const toxicity = { build: 0, spend: 1, reaction: { name: "Test" } };
    applySkillEffects(skill({ toxicity, effects: [status("bleeding", { chance: 0.3, onReaction: { chance: 0.5 } })] }), doctor, [ghost], combat, ctx, combat.log);
    expect(asked).toContain(raised());
    expect(asked).not.toContain(0.3);
  });

  test("a clone's echo raises its scaled chance", () => {
    const { ctx, combat, ghost, ninja, asked } = scene();
    resolveEchoes(ninja, skill(), { target: ghost, damage: 1, hits: 1 }, [status()], combat, ctx, combat.log);
    expect(asked).toContain(raisedDebuffChance((0.5 * getClass("ninja").passiveSkill.echo!.statusChanceScalePercent) / 100, 18));
  });

  test("a minion's skill and basic attack use its owner's accuracy", () => {
    const { ctx, combat, ghost, clone, asked } = scene();
    applySkillEffects(skill({ effects: [status()] }), clone, [ghost], combat, ctx, combat.log);
    expect(asked).toContain(raised());
    asked.length = 0;
    runSummonTurn({ kind: "summon", id: clone.id }, combat, ctx);
    expect(asked).toContain(raisedDebuffChance(getSummonArchetype("shadow-clone").basicAttackOnHit!.chance, 18));
  });

  test("a monster's skill status rolls the raised chance", () => {
    const { ctx, combat, ghost, archer, asked } = scene();
    applySkillEffects(skill({ effects: [status()] }), ghost, [archer], combat, ctx, combat.log);
    expect(asked).toContain(raised());
  });

  test.each([[0.265, true], [0.267, false]])("debuff resistance cuts the raised chance: a draw of %p lands %p", (draw, lands) => {
    const { ctx, combat, ghost, archer } = scene();
    archer.activeStatusEffects.push({ statusEffectId: "absolved-ii", turnsRemaining: 2 });
    ctx.rng.next = () => draw;
    applySkillEffects(skill({ alwaysHits: true, effects: [status()] }), ghost, [archer], combat, ctx, combat.log);
    expect(archer.activeStatusEffects.some((s) => s.statusEffectId === "bleeding")).toBe(lands);
  });

  test.each([[0.265, true], [0.267, false]])("resistance cuts it for an effect with its own targets too: a draw of %p lands %p", (draw, lands) => {
    const { ctx, combat, ghost, archer } = scene();
    archer.activeStatusEffects.push({ statusEffectId: "absolved-ii", turnsRemaining: 2 });
    ctx.rng.next = () => draw;
    applySkillEffects(skill({ alwaysHits: true, effects: [status("bleeding", { target: "allEnemies" })] }), ghost, [archer], combat, ctx, combat.log);
    expect(archer.activeStatusEffects.some((s) => s.statusEffectId === "bleeding")).toBe(lands);
  });

  test("a die shifts the chance before the accuracy bonus", () => {
    const { ctx, combat, ghost, archer, asked } = scene();
    ctx.rng.int = () => 1;
    const die = { chanceShift: { statusEffectId: "bleeding", points: [10, 0] } };
    applySkillEffects(skill({ die, effects: [status()] }), archer, [ghost], combat, ctx, combat.log);
    expect(asked).toContain(raisedDebuffChance(0.6, 18));
  });

  test.each<[string, (s: ReturnType<typeof scene>) => [SkillDefinition, Character | ReturnType<typeof scene>["ghost"]]]>([
    ["a buff", (s) => [skill({ effects: [status("absolved-ii")] }), s.ghost]],
    ["a status on the caster", (s) => [skill({ target: "self", effects: [status()] }), s.archer]],
    ["an item's status", (s) => [skill({ fromItem: true, effects: [status()] }), s.ghost]],
  ])("%s rolls the authored chance", (_, make) => {
    const s = scene();
    const [cast, target] = make(s);
    applySkillEffects(cast, s.archer, [target], s.combat, s.ctx, s.combat.log);
    expect(s.asked).toContain(0.5);
    expect(s.asked).not.toContain(raised());
  });

  test("a minion's death burst rolls the authored chance", () => {
    const { ctx, combat, clone, asked } = scene();
    clone.deathBurst = { amount: 1, offenseMultiplierPercent: 0, offensiveStatOverride: 0, statusEffectId: "bleeding", statusEffectChance: 0.5, durationTurns: 2 };
    endSummon(clone, combat, ctx, combat.log);
    expect(asked).toContain(0.5);
    expect(asked).not.toContain(raised());
  });
});

describe("accuracyConfigError", () => {
  test("accepts the configured section", () => {
    expect(accuracyConfigError(CONFIGURED_ACCURACY)).toBeNull();
  });

  const { floorGap: _, ...incomplete } = CONFIGURED_ACCURACY;
  const bad: [string, Partial<AccuracyConfig>][] = [
    ["floor above base", { floorHitPercent: 100, baseHitPercent: 99 }],
    ["base above 100", { baseHitPercent: 101 }],
    ["floorGap inside the band", { floorGap: CONFIGURED_ACCURACY.neutralBand }],
    ["certainHitGap inside the band", { certainHitGap: CONFIGURED_ACCURACY.neutralBand }],
    ["a negative band", { neutralBand: -1 }],
    ["a negative debuff rate", { debuffPercentPerPoint: -1 }],
  ];
  test.each(bad)("rejects %s", (_, patch) => {
    expect(accuracyConfigError({ ...CONFIGURED_ACCURACY, ...patch })).toContain("combat.accuracy");
  });

  test("rejects a missing field", () => {
    expect(accuracyConfigError(incomplete as AccuracyConfig)).toContain("floorGap");
  });
});
