import { describe, expect, test } from "bun:test";
import { spawnMonster, MONSTER_ARCHETYPES, MONSTER_SKILLS, MONSTER_TYPE_MULTIPLIER, archetypeGrowthWeights, assertMonsterKitConsistent, assertMonsterDataConsistent } from "../src/data/monsters";
import { monsterGrowthBonus, monsterDepthBuffPercent, MONSTER_DEPTH_BUFF_STAT_COEFFICIENTS } from "../src/data/levelGrowth";
import { resolveRaceProfile } from "../src/data/monsterRaces";
import { GROWTH_WEIGHTS, validateMonsterGrowth } from "../src/data/growthWeights";

describe("spawnMonster applies race statBuff", () => {
  test("spawned monsters carry their archetype's race/subRace/traitIds", () => {
    for (const id of ["slime", "dragon"]) {
      const archetype = MONSTER_ARCHETYPES.find((a) => a.id === id)!;
      const spawned = spawnMonster(id, 1, { tier: archetype.roles[0] });
      expect(spawned.race).toBe(archetype.race);
      expect(spawned.subRace).toBe(archetype.subRace);
      expect(spawned.traitIds).toEqual(archetype.traitIds);
    }
  });

  test("ancient-golem and lesser-golem never spawn with speed <= 0 (negative-speed regression)", () => {
    const ancientGolem = spawnMonster("ancient-golem", 1, { tier: "boss" });
    const lesserGolem = spawnMonster("lesser-golem", 1);
    expect(ancientGolem.speed).toBeGreaterThanOrEqual(1);
    expect(lesserGolem.speed).toBeGreaterThanOrEqual(1);
  });
});

describe("minFloor validation", () => {
  test("every non-finalBoss archetype has a minFloor that is a non-negative multiple of 10", () => {
    for (const a of MONSTER_ARCHETYPES) {
      if (a.finalBoss) continue;
      expect(a.minFloor).toBeDefined();
      expect(a.minFloor).toBeGreaterThanOrEqual(0);
      expect(a.minFloor! % 10).toBe(0);
    }
  });

  test("the finalBoss archetype has no minFloor", () => {
    const founder = MONSTER_ARCHETYPES.find((a) => a.finalBoss)!;
    expect(founder.minFloor).toBeUndefined();
  });

  test("crash-safety invariant: weak tier has at least 1 archetype at minFloor 0", () => {
    const weakAtZero = MONSTER_ARCHETYPES.filter((a) => a.powerTier === "weak" && (a.minFloor ?? 0) === 0);
    expect(weakAtZero.length).toBeGreaterThanOrEqual(1);
  });

  test("crash-safety invariant: medium tier has at least 1 archetype at minFloor 0", () => {
    const mediumAtZero = MONSTER_ARCHETYPES.filter((a) => a.powerTier === "medium" && (a.minFloor ?? 0) === 0);
    expect(mediumAtZero.length).toBeGreaterThanOrEqual(1);
  });

  test("crash-safety invariant: the guard-room pool has at least 1 archetype at minFloor 0", () => {
    const guardEligible = MONSTER_ARCHETYPES.filter((a) => a.roles.includes("elite") && a.roles.includes("boss"));
    const guardAtZero = guardEligible.filter((a) => (a.minFloor ?? 0) === 0);
    expect(guardAtZero.length).toBeGreaterThanOrEqual(1);
  });
});

describe("guard strength", () => {
  const isGuard = (a: (typeof MONSTER_ARCHETYPES)[number]) => a.roles.includes("elite") && a.roles.includes("boss") && !a.finalBoss;
  const changed = (id: string, over: object) => MONSTER_ARCHETYPES.map((a) => (a.id === id ? { ...a, ...over } : a));

  test("every guard needs a whole strength from 1 to 10", () => {
    const guard = MONSTER_ARCHETYPES.find(isGuard)!.id;
    for (const strength of [1, 10]) expect(() => assertMonsterDataConsistent(changed(guard, { strength }))).not.toThrow();
    for (const strength of [undefined, 0, 11, 2.5]) expect(() => assertMonsterDataConsistent(changed(guard, { strength }))).toThrow("strength");
  });

  test("no other archetype may set one", () => {
    for (const other of [MONSTER_ARCHETYPES.find((a) => a.finalBoss)!, MONSTER_ARCHETYPES.find((a) => !a.roles.includes("boss"))!]) {
      expect(() => assertMonsterDataConsistent(changed(other.id, { strength: 3 }))).toThrow("strength");
    }
  });
});

describe("spawnMonster applies the floor-depth buff", () => {
  test("floor 10 vs floor 11: attack/defense/maxHp jump at the bracket boundary", () => {
    const atFloor10 = spawnMonster("goblin", 10);
    const atFloor11 = spawnMonster("goblin", 11);
    expect(atFloor11.attack).toBeGreaterThan(atFloor10.attack);
    expect(atFloor11.defense).toBeGreaterThan(atFloor10.defense);
    expect(atFloor11.maxHp).toBeGreaterThan(atFloor10.maxHp);
  });

  test("floor 100 vs floor 101: still increases (not yet at the 111 plateau)", () => {
    const atFloor100 = spawnMonster("goblin", 100);
    const atFloor101 = spawnMonster("goblin", 101);
    expect(atFloor101.attack).toBeGreaterThanOrEqual(atFloor100.attack);
  });

  test("the depth-buff term alone (isolated from base growth/race) contributes more to maxHp than attack, and more to attack than defense", () => {
    // Isolates the depth-bonus multiplier: raw stat ratios blow up on small bases (goblin's baseDefense is 1).
    const depthBonus = monsterDepthBuffPercent(20);
    const hpMultiplier = 1 + (depthBonus * MONSTER_DEPTH_BUFF_STAT_COEFFICIENTS.maxHp) / 100;
    const attackMultiplier = 1 + (depthBonus * MONSTER_DEPTH_BUFF_STAT_COEFFICIENTS.attack) / 100;
    const defenseMultiplier = 1 + (depthBonus * MONSTER_DEPTH_BUFF_STAT_COEFFICIENTS.defense) / 100;
    expect(hpMultiplier).toBeGreaterThan(attackMultiplier);
    expect(attackMultiplier).toBeGreaterThan(defenseMultiplier);
  });

  test("spawnMonster's maxHp/attack/defense match the full formula exactly at a specific floor", () => {
    const archetype = MONSTER_ARCHETYPES.find((a) => a.id === "goblin")!;
    const depth = 25;
    const depthBonus = monsterDepthBuffPercent(depth);
    const typeMultiplier = archetypeGrowthWeights(archetype);
    const race = resolveRaceProfile(archetype.race, archetype.subRace, archetype.traitIds ?? []);
    // The growth weights scale only the growth term; baseX is added back unscaled before tier/depth-buff/race.
    const weightedGrowthMaxHp = monsterGrowthBonus("maxHp", depth, typeMultiplier.maxHp);
    const weightedGrowthAttack = monsterGrowthBonus("attack", depth, typeMultiplier.attack);
    const weightedGrowthDefense = monsterGrowthBonus("defense", depth, typeMultiplier.defense);

    const expectedMaxHp = Math.round(
      (archetype.baseHp + weightedGrowthMaxHp) * (1 + (depthBonus * MONSTER_DEPTH_BUFF_STAT_COEFFICIENTS.maxHp) / 100) * (1 + race.statBuff.maxHpPercent / 100)
    );
    const expectedAttack = Math.round(
      (archetype.baseAttack + weightedGrowthAttack) * (1 + (depthBonus * MONSTER_DEPTH_BUFF_STAT_COEFFICIENTS.attack) / 100) * (1 + race.statBuff.attackPercent / 100)
    );
    const expectedDefense = Math.round(
      (archetype.baseDefense + weightedGrowthDefense) * (1 + (depthBonus * MONSTER_DEPTH_BUFF_STAT_COEFFICIENTS.defense) / 100) * (1 + race.statBuff.defensePercent / 100)
    );

    const goblin = spawnMonster("goblin", depth);
    expect(goblin.maxHp).toBe(expectedMaxHp);
    expect(goblin.attack).toBe(expectedAttack);
    expect(goblin.defense).toBe(expectedDefense);
  });
});

describe("assertMonsterKitConsistent", () => {
  const base = () => structuredClone(MONSTER_ARCHETYPES.find((a) => a.id === "skeleton-guard")!);
  const skill = (over: object) => ({ id: "x-skill", name: "X", description: "x", mpCost: 0, target: "singleEnemy", effects: [{ kind: "damage", amount: 1 }], slot: 0, unlockLevel: 1, ...over });
  const kitOf = (over: object = {}) => ({ ...base(), skillIds: ["x-skill"], actionWeights: { normal: { basicAttack: 5 }, elite: { "x-skill": 5 }, boss: { "x-skill": 5 } }, ...over });

  test("the shipped catalog passes", () => {
    expect(() => assertMonsterKitConsistent(MONSTER_ARCHETYPES, MONSTER_SKILLS)).not.toThrow();
  });
  test("rejects a predicate naming an unknown status", () => {
    const s = skill({ aiCondition: { selfHasStatusId: "no-such-status" } });
    expect(() => assertMonsterKitConsistent([kitOf() as any], [s as any])).toThrow(/no-such-status/);
  });
  test("rejects targetCount on a non-singleEnemy skill or with min > max", () => {
    expect(() => assertMonsterKitConsistent([kitOf() as any], [skill({ target: "allEnemies", targetCount: { min: 2, max: 3 } }) as any])).toThrow(/targetCount/);
    expect(() => assertMonsterKitConsistent([kitOf() as any], [skill({ targetCount: { min: 3, max: 2 } }) as any])).toThrow(/targetCount/);
  });
  test("rejects a summon of a non-normal archetype", () => {
    const s = skill({ target: "self", effects: [{ kind: "summonMonster", monsterArchetypeId: "dragon", count: 1 }] });
    expect(() => assertMonsterKitConsistent(MONSTER_ARCHETYPES, [s as any])).toThrow(/dragon/);
  });
  // The rest of the catalog stays in the list: shipped skills summon archetypes that must resolve.
  const withReplaced = (replacement: { id: string }) => MONSTER_ARCHETYPES.map((x) => (x.id === replacement.id ? (replacement as any) : x));

  test("rejects a weight off the 0 to 100 scale, in a tier, a phase, a bar or a rule", () => {
    const at = (weight: number) => [
      { actionWeights: { ...base().actionWeights, boss: { basicAttack: weight } }, weightRules: undefined },
      { phases: [{ tier: "boss", hpBelowPercent: 50, weights: { basicAttack: weight } }] },
      { bars: [{ hpMultiplier: 1 }, { hpMultiplier: 1, weights: { basicAttack: weight } }] },
      { weightRules: { boss: [{ if: {}, weights: { basicAttack: weight } }] } },
    ];
    for (const weight of [-5, 3, 12.5, 105]) {
      for (const over of at(weight)) expect(() => assertMonsterKitConsistent(withReplaced({ ...base(), ...over }), MONSTER_SKILLS)).toThrow(/multiple of 5/);
    }
    for (const over of [...at(0), ...at(100)]) expect(() => assertMonsterKitConsistent(withReplaced({ ...base(), ...over }), MONSTER_SKILLS)).not.toThrow();
  });
  test("rejects a weight rule that names an action outside its table or an unknown status", () => {
    const rules = (rule: object) => withReplaced({ ...base(), weightRules: { boss: [rule] } } as any);
    expect(() => assertMonsterKitConsistent(rules({ if: {}, weights: { nope: 5 } }), MONSTER_SKILLS)).toThrow(/nope/);
    expect(() => assertMonsterKitConsistent(rules({ if: { selfHasStatusId: "no-such-status" }, weights: { basicAttack: 5 } }), MONSTER_SKILLS)).toThrow(/no-such-status/);
  });
  test("rejects a phase weight key or onEnterSkillId outside skillIds, and a phase on a tier the archetype lacks", () => {
    const a = { ...base(), phases: [{ tier: "boss", hpBelowPercent: 50, weights: { nope: 5 } }] };
    expect(() => assertMonsterKitConsistent(withReplaced(a), MONSTER_SKILLS)).toThrow(/nope/);
    const b = { ...base(), phases: [{ tier: "boss", hpBelowPercent: 50, weights: { basicAttack: 5 }, onEnterSkillId: "nope" }] };
    expect(() => assertMonsterKitConsistent(withReplaced(b), MONSTER_SKILLS)).toThrow(/nope/);
    const c = { ...structuredClone(MONSTER_ARCHETYPES.find((x) => x.id === "dungeon-rat")!), phases: [{ tier: "boss", hpBelowPercent: 50, weights: { basicAttack: 5 } }] };
    expect(() => assertMonsterKitConsistent(withReplaced(c), MONSTER_SKILLS)).toThrow(/phase/);
  });
  test("rejects a shell with an invalid shield or an unknown break status", () => {
    const a = { ...base(), shell: { shieldStatusId: "stunned", brokenStatusId: "exposed-stone", breakStatusId: "stunned", breakDurationTurns: 1, reformAfterOwnTurns: 2 } };
    expect(() => assertMonsterKitConsistent(withReplaced(a), MONSTER_SKILLS)).toThrow(/shell/);
    const b = { ...base(), shell: { shieldStatusId: "stone-shell", brokenStatusId: "exposed-stone", breakStatusId: "nope", breakDurationTurns: 1, reformAfterOwnTurns: 2 } };
    expect(() => assertMonsterKitConsistent(withReplaced(b), MONSTER_SKILLS)).toThrow(/nope/);
  });
  test("rejects shell turn counts below 1 and an unknown broken status", () => {
    const shell = { shieldStatusId: "stone-shell", brokenStatusId: "exposed-stone", breakStatusId: "stunned", breakDurationTurns: 1, reformAfterOwnTurns: 2 };
    for (const over of [{ reformAfterOwnTurns: 0 }, { breakDurationTurns: 1.5 }, { brokenStatusId: "missing" }]) {
      const a = { ...base(), shell: { ...shell, ...over } };
      expect(() => assertMonsterKitConsistent(withReplaced(a), MONSTER_SKILLS)).toThrow(/shell/);
    }
  });
  test("rejects cooldowns and uses that would not save as counts", () => {
    for (const over of [{ cooldownTurns: 1.5 }, { initialCooldownTurns: -1 }, { usesPerCombat: 0 }]) {
      expect(() => assertMonsterKitConsistent([kitOf() as any], [skill(over) as any])).toThrow(/cooldownTurns|initialCooldownTurns|usesPerCombat/);
    }
  });
  test("rejects damage in chargeEffects and an unknown status in effects or chargeEffects", () => {
    expect(() => assertMonsterKitConsistent([kitOf() as any], [skill({ telegraph: true, chargeEffects: [{ kind: "damage", amount: 1 }] }) as any])).toThrow(/chargeEffects/);
    expect(() => assertMonsterKitConsistent([kitOf() as any], [skill({ effects: [{ kind: "applyStatusEffect", statusEffectId: "nope", durationTurns: 1 }] }) as any])).toThrow(/nope/);
    const charge = [{ kind: "applyStatusEffect", statusEffectId: "guard", durationTurns: 1, alsoApplyStatusEffectIds: ["nope-too"] }];
    expect(() => assertMonsterKitConsistent([kitOf() as any], [skill({ telegraph: true, chargeEffects: charge }) as any])).toThrow(/nope-too/);
  });
  test("rejects phases out of range or out of order", () => {
    for (const hpBelowPercent of [0, 120]) {
      const a = { ...base(), phases: [{ tier: "boss", hpBelowPercent, weights: { basicAttack: 5 } }] };
      expect(() => assertMonsterKitConsistent(withReplaced(a), MONSTER_SKILLS)).toThrow(/hpBelowPercent/);
    }
    const unordered = { ...base(), phases: [25, 60].map((hpBelowPercent) => ({ tier: "boss", hpBelowPercent, weights: { basicAttack: 5 } })) };
    expect(() => assertMonsterKitConsistent(withReplaced(unordered), MONSTER_SKILLS)).toThrow(/lower hpBelowPercent/);
  });
  test("rejects a telegraph at elite tier or as a phase's entry skill", () => {
    const telegraph = skill({ telegraph: true });
    expect(() => assertMonsterKitConsistent([kitOf() as any], [telegraph as any])).toThrow(/elite weights/);
    const onEnter = kitOf({ actionWeights: { normal: { basicAttack: 5 }, elite: { basicAttack: 5 }, boss: { "x-skill": 5 } }, phases: [{ tier: "boss", hpBelowPercent: 50, weights: { basicAttack: 5 }, onEnterSkillId: "x-skill" }] });
    expect(() => assertMonsterKitConsistent([onEnter as any], [telegraph as any])).toThrow(/onEnterSkillId/);
  });
});

describe("growth weights of a monster", () => {
  const sum = (weights: { attack: number; defense: number; maxHp: number }) => weights.attack + weights.defense + weights.maxHp;

  test("speed and accuracy take their share of the total and the type splits the rest", () => {
    const { monsterGrowthTotal, fixedStatRates } = GROWTH_WEIGHTS;
    for (const a of MONSTER_ARCHETYPES) {
      const weights = archetypeGrowthWeights(a);
      const rest = monsterGrowthTotal - a.baseSpeed / fixedStatRates.speed - a.baseAccuracy / fixedStatRates.accuracy;
      const type = MONSTER_TYPE_MULTIPLIER[a.monsterType];
      expect(sum(weights), a.id).toBeCloseTo(rest, 6);
      for (const stat of ["attack", "defense", "maxHp"] as const) expect(weights[stat], `${a.id} ${stat}`).toBeCloseTo((type[stat] * rest) / 3, 6);
    }
  });

  test("a faster or more accurate monster of the same type grows less", () => {
    const base = structuredClone(MONSTER_ARCHETYPES[0]!);
    for (const stat of ["baseSpeed", "baseAccuracy"] as const) {
      expect(sum(archetypeGrowthWeights({ ...base, [stat]: base[stat] + 1 }))).toBeLessThan(sum(archetypeGrowthWeights(base)));
    }
  });

  test("speed and accuracy that use up the whole total are refused", () => {
    const baseAccuracy = Math.ceil(GROWTH_WEIGHTS.monsterGrowthTotal * GROWTH_WEIGHTS.fixedStatRates.accuracy);
    expect(() => assertMonsterDataConsistent([{ ...structuredClone(MONSTER_ARCHETYPES[0]!), baseAccuracy }])).toThrow("monsterGrowthTotal");
  });

  test("a total, rate or type weights the formula cannot use are refused", () => {
    expect(() => validateMonsterGrowth(GROWTH_WEIGHTS)).not.toThrow();
    expect(() => validateMonsterGrowth({ ...GROWTH_WEIGHTS, monsterGrowthTotal: 0 })).toThrow("monsterGrowthTotal");
    expect(() => validateMonsterGrowth({ ...GROWTH_WEIGHTS, fixedStatRates: { speed: 0, accuracy: 1 } })).toThrow("fixedStatRates.speed");
    const { monsterGrowthWeights } = GROWTH_WEIGHTS;
    const heavy = { ...monsterGrowthWeights, glass: { ...monsterGrowthWeights.glass, attack: monsterGrowthWeights.glass.attack + 1 } };
    expect(() => validateMonsterGrowth({ ...GROWTH_WEIGHTS, monsterGrowthWeights: heavy })).toThrow("glass");
  });
});

describe("base stats of every monster", () => {
  test("a monster without a whole, non-negative baseAccuracy is refused", () => {
    for (const baseAccuracy of [undefined, -1, 1.5, "12"]) {
      expect(() => assertMonsterDataConsistent([{ ...structuredClone(MONSTER_ARCHETYPES[0]!), baseAccuracy } as never])).toThrow("baseAccuracy");
    }
  });

  test("base HP of every monster is a multiple of 5", () => {
    for (const a of MONSTER_ARCHETYPES) expect([a.id, a.baseHp % 5]).toEqual([a.id, 0]);
  });
});
