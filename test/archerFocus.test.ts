import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { applySkillEffects, clearCombatResources, queueAction, resolveRound, startCombat } from "../src/engine/combat";
import { getEffectiveSkill, getSkill } from "../src/data/classes";
import { spawnMonster } from "../src/data/monsters";
import { STATUS_EFFECTS } from "../src/data/statusEffects";
import { formatPassiveEffect } from "../src/ui/screens/characterInfo";
import { getClass, passiveRankDef } from "../src/data/classes";
import { makeCtx, spawnInto, withoutDamageRolls, pinData } from "./helpers";
import type { Character, SkillDefinition, SkillEffect } from "../src/types";
import { BALANCE } from "../src/data/balanceConfig";

pinData(
  [BALANCE.combat, { defaultCritMultiplierPercent: 150 }],
  [getClass("archer").passiveSkill, { focus: { aoeDamageScalePercent: 50, gainOnBasicAttackHit: 1, lostOnTotalMiss: 1 }, ranks: { 0: { focusDamagePercent: 10, focusMax: 1 }, 1: { focusDamagePercent: 12, focusMax: 2, focusPerOverwatchCast: 1 }, 2: { focusCritChancePercent: 8, focusCritMultiplierPercent: 170, focusDamagePercent: 15, focusMax: 3 }, 3: { focusCritChancePercent: 10, focusCritMultiplierPercent: 185, focusDamagePercent: 18, focusKeptOnKill: 1, focusMax: 3, focusPerOverwatchCast: 1 } } }],
);

const FOCUS = "archer-focus";
const BLIND = "fx-blind";

const hit = (over: Partial<SkillEffect> = {}): SkillEffect => ({ kind: "damage", amount: 100, offenseMultiplierPercent: 0, ...over });
/** An Archer-owned skill id so it counts as a class cast, with the numbers pinned. */
const paid = (effect: SkillEffect = hit(), target: SkillDefinition["target"] = "singleEnemy"): SkillDefinition => ({ ...getSkill("aimed-shot"), target, mpCost: 6, effects: [effect] });
const free = (effect: SkillEffect = hit()): SkillDefinition => ({ ...getSkill("quick-shot"), effects: [effect] });

function setup(level: number) {
  const { ctx } = makeCtx();
  const archer = ctx.party.find((c) => c.classId === "archer")!;
  archer.level = level;
  archer.attack = 0;
  return { ctx, archer, combat: startCombat("test-room", [], ctx, false) };
}

function dummy(hp = 100000) {
  const target = spawnMonster("goblin", 1);
  target.maxHp = 100000;
  target.hp = hp;
  target.defense = 0;
  return target;
}

const focusOf = (c: Character) => c.activeStatusEffects.find((s) => s.statusEffectId === FOCUS)?.stacks ?? (c.activeStatusEffects.some((s) => s.statusEffectId === FOCUS) ? 1 : 0);

function fill(s: ReturnType<typeof setup>, shots = 5) {
  for (let i = 0; i < shots; i++) applySkillEffects(free(), s.archer, [dummy()], s.combat, s.ctx, s.combat.log);
}

function dealt(s: ReturnType<typeof setup>, skill: SkillDefinition, targets = [dummy()]) {
  applySkillEffects(skill, s.archer, targets, s.combat, s.ctx, s.combat.log);
  return targets.map((t) => 100000 - t.hp);
}

beforeAll(() => {
  STATUS_EFFECTS.push({ id: BLIND, name: "Blind", description: "", perTurnEffects: [], endsWithCombat: true, accuracyPenaltyPercent: 50 });
});
afterAll(() => {
  STATUS_EFFECTS.splice(STATUS_EFFECTS.findIndex((s) => s.id === BLIND), 1);
});

/** Every crit roll of a chance below 99% fails. */
function noCrit(s: ReturnType<typeof setup>) {
  s.ctx.rng.next = () => 0.99;
}

/** Makes each accuracy roll follow `hits` in order. */
function scriptHits(s: ReturnType<typeof setup>, ...hits: boolean[]) {
  s.archer.activeStatusEffects.push({ statusEffectId: BLIND, turnsRemaining: 9 });
  s.ctx.rng.next = () => (hits.shift() === false ? 0.1 : 0.9);
}

describe("gaining Focus", () => {
  withoutDamageRolls();

  test.each([[1, 1], [4, 1], [5, 2], [20, 3], [35, 3]])("level %s caps Focus at %s", (level, cap) => {
    const s = setup(level);
    fill(s);
    expect(focusOf(s.archer)).toBe(cap);
  });

  test("a basic hit grants 1 and a miss none", () => {
    const s = setup(20);
    fill(s, 1);
    expect(focusOf(s.archer)).toBe(1);
    scriptHits(s, false);
    fill(s, 1);
    expect(focusOf(s.archer)).toBe(1);
  });

  test.each([[1, 0], [5, 1], [35, 1]])("at level %s an Overwatch cast grants %s", (level, gain) => {
    const s = setup(level);
    applySkillEffects(getEffectiveSkill(getSkill("overwatch"), level), s.archer, [s.archer], s.combat, s.ctx, s.combat.log);
    expect(focusOf(s.archer)).toBe(gain);
  });

  test("the reaction shot neither grants nor spends", () => {
    const { ctx } = makeCtx();
    const archer = ctx.party.find((c) => c.classId === "archer")!;
    archer.level = 35;
    const monster = spawnInto(ctx, "goblin");
    monster.hp = monster.maxHp = 100000;
    const combat = startCombat("r1", [monster.id], ctx, false);
    applySkillEffects(free(), archer, [monster], combat, ctx, combat.log);
    archer.activeStatusEffects.push({ statusEffectId: "overwatched-iii", turnsRemaining: 1 });
    resolveRound(combat, ctx);
    expect(archer.activeStatusEffects.some((a) => a.statusEffectId === "overwatched-iii")).toBe(false);
    expect(focusOf(archer)).toBe(1);
  });

  test("Focus is gone when the fight ends", () => {
    const s = setup(35);
    fill(s);
    clearCombatResources(s.ctx);
    expect(focusOf(s.archer)).toBe(0);
  });

  test("another class's basic hit grants nothing", () => {
    const s = setup(35);
    const knight = s.ctx.party.find((c) => c.classId === "knight")!;
    knight.level = 35;
    applySkillEffects(getSkill("slash"), knight, [dummy()], s.combat, s.ctx, s.combat.log);
    expect(focusOf(knight)).toBe(0);
  });
});

describe("what Focus adds", () => {
  withoutDamageRolls();

  test.each([[1, 1, 110], [5, 2, 124], [20, 3, 145], [35, 3, 154]])("level %s with %s Focus deals %s of 100", (level, stacks, expected) => {
    const s = setup(level);
    fill(s);
    expect(focusOf(s.archer)).toBe(stacks);
    noCrit(s);
    expect(dealt(s, paid())).toEqual([expected]);
  });

  test("an AoE gets half the damage bonus", () => {
    const s = setup(20);
    fill(s);
    noCrit(s);
    const targets = [dummy(), dummy()];
    expect(dealt(s, paid(hit({ amount: 200 }), "allEnemies"), targets)).toEqual([245, 245]);
  });

  test("a skill with no MP cost neither uses nor spends Focus", () => {
    const s = setup(20);
    fill(s);
    expect(dealt(s, free())).toEqual([100]);
    expect(focusOf(s.archer)).toBe(3);
  });

  test("every hit of a multi-hit uses the Focus held at the cast's start", () => {
    const s = setup(20);
    fill(s);
    noCrit(s);
    expect(dealt(s, paid(hit({ hitCount: 3 })))).toEqual([435]);
    expect(focusOf(s.archer)).toBe(0);
  });

  test.each([
    [20, 0.239, 170],
    [20, 0.241, 100],
    [35, 0.299, 185],
    [35, 0.301, 100],
  ])("level %s, roll %s: crit chance and floor (%s of 100 before the damage bonus)", (level, roll, percent) => {
    const s = setup(level);
    fill(s);
    s.ctx.rng.next = () => roll;
    const bonus = level === 20 ? 1.45 : 1.54;
    expect(dealt(s, paid())).toEqual([Math.round(percent * bonus)]);
  });

  test("Rank 0 Focus adds no crit", () => {
    const s = setup(1);
    fill(s);
    s.ctx.rng.next = () => 0;
    expect(dealt(s, paid())).toEqual([110]);
  });

  test("the floor never lowers a higher multiplier", () => {
    const s = setup(20);
    fill(s);
    expect(dealt(s, paid(hit({ critChance: 1, critMultiplierPercent: 200 })))).toEqual([290]);
  });

  test("without Focus there is no passive crit and no floor", () => {
    const s = setup(35);
    expect(dealt(s, paid(hit({ critChance: 1 })))).toEqual([150]);
    s.ctx.rng.next = () => 0.001;
    expect(dealt(s, paid())).toEqual([100]);
  });
});

describe("spending Focus", () => {
  withoutDamageRolls();

  test("a total miss loses 1", () => {
    const s = setup(20);
    fill(s);
    scriptHits(s, false, false);
    dealt(s, paid(hit(), "allEnemies"), [dummy(), dummy()]);
    expect(focusOf(s.archer)).toBe(2);
  });

  test("any hit spends it all", () => {
    const s = setup(20);
    fill(s);
    scriptHits(s, false, true);
    const damage = dealt(s, paid(hit(), "allEnemies"), [dummy(), dummy()]);
    expect(damage[0]).toBe(0);
    expect(damage[1]).toBeGreaterThan(0);
    expect(focusOf(s.archer)).toBe(0);
  });

  test.each([1, 2])("a Rank III empowered attack killing %s keeps exactly 1", (kills) => {
    const s = setup(35);
    fill(s);
    dealt(s, paid(hit(), "allEnemies"), Array.from({ length: kills }, () => dummy(5)));
    expect(focusOf(s.archer)).toBe(1);
  });

  test("below Rank III a kill keeps nothing", () => {
    const s = setup(20);
    fill(s);
    dealt(s, paid(), [dummy(5)]);
    expect(focusOf(s.archer)).toBe(0);
  });

  test("an unempowered kill keeps nothing and grants nothing", () => {
    const s = setup(35);
    dealt(s, paid(), [dummy(5)]);
    expect(focusOf(s.archer)).toBe(0);
  });
});

describe("a free cast of a skill with an MP cost", () => {
  withoutDamageRolls();

  test("uses and spends Focus", () => {
    const { ctx } = makeCtx();
    const archer = ctx.party.find((c) => c.classId === "archer")!;
    archer.level = 20;
    archer.unlockedSkillIds = ["quick-shot", "aimed-shot"];
    const monster = spawnInto(ctx, "goblin");
    monster.hp = monster.maxHp = 100000;
    const combat = startCombat("r1", [monster.id], ctx, false);
    applySkillEffects(free(), archer, [monster], combat, ctx, combat.log);
    archer.mp = 0;
    ctx.artifactPayment = () => ({ mp: 0 }) as ReturnType<NonNullable<typeof ctx.artifactPayment>>;
    expect(queueAction(combat, { kind: "character", id: archer.id }, "aimed-shot", [{ kind: "monster", id: monster.id }], ctx)).toBeNull();
    resolveRound(combat, ctx);
    expect(focusOf(archer)).toBe(0);
  });
});

describe("Deadly Precision text", () => {
  const text = (level: number) => formatPassiveEffect(getClass("archer").passiveSkill, passiveRankDef(getClass("archer").passiveSkill, level)!);

  test("Rank 0 states only the damage bonus", () => {
    expect(text(1)).toBe("A basic attack hit grants 1 Focus, up to 1. Each Focus adds +10% damage (50% of that on all foes) to the next skill that costs MP. It is spent when that skill hits; a skill that misses every target loses 1.");
  });

  test("Rank III states every part in effect", () => {
    expect(text(35)).toBe("A basic attack hit grants 1 Focus, up to 3. Each Focus adds +18% damage (50% of that on all foes) to the next skill that costs MP. Each also adds +10% crit chance, and crits drawn on Focus deal at least 185%. Casting Overwatch grants 1 Focus. It is spent when that skill hits; a skill that misses every target loses 1. A kill keeps 1 Focus.");
  });
});
